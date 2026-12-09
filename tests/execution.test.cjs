/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cancelExecutionRun, checkExecutionEligibility, completeRunningStep, createDryRunPreview,
  createExecutionRun, startExecutionRun, startNextStep,
} = require("../src/lib/execution/engine.ts");
const { validateWorkflowPlan, DEFAULT_VALIDATION_POLICY } = require("../src/lib/validation/engine.ts");
const { createApprovalRequest, decideApprovalItem } = require("../src/lib/approvals/engine.ts");
const { duplicateWorkflowDraft, isWorkflow } = require("../src/lib/workflows.ts");
const { loadDrafts, persistDrafts } = require("../src/lib/workflow-storage.ts");
const { LOCAL_SIMULATION_ADAPTERS } = require("../src/lib/execution/adapters.ts");

function step(id, order, overrides = {}) {
  return { id, order, name: `Task ${id}`, description: "Prepare a task", actionType: "create_task", assignedRole: "Sales team", inputs: { taskDetails: `Review ${id}` }, expectedOutput: "Task preview", status: "pending", dependsOn: [], ...overrides };
}
function workflow(steps = [step("one", 1)], overrides = {}) {
  return { id: "workflow-1", name: "Local task workflow", instruction: "Prepare sales tasks", objective: "Prepare a task", status: "draft", steps, settings: { priority: "normal", approvalRequired: false, retryLimit: 1 }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...overrides };
}
function validation(plan) {
  return validateWorkflowPlan(plan, { ...DEFAULT_VALIDATION_POLICY, businessRules: [...DEFAULT_VALIDATION_POLICY.businessRules, ...(plan.businessPolicies ?? [])] });
}
function queued(plan = workflow(), options = {}) {
  const result = createExecutionRun(plan, { confirmed: true, timestamp: "2026-02-01T00:00:00.000Z", ...options });
  assert.equal(result.error, undefined);
  return result.run;
}

test("eligibility requires clean local validation, dependencies, supported actions, and current required approval", () => {
  const valid = workflow();
  assert.equal(checkExecutionEligibility(valid).eligible, true);
  const incomplete = workflow([step("missing", 1, { inputs: {} })]);
  assert.equal(checkExecutionEligibility(incomplete).eligible, false);
  assert.equal(checkExecutionEligibility(incomplete, validation(valid)).eligible, false);
  assert.match(createExecutionRun(incomplete, { confirmed: true }).error, /blocking local validation/);
  assert.equal(checkExecutionEligibility(workflow([step("generic", 1, { actionType: "generic_action" })])).eligible, false);
  const approvalRequired = workflow([step("one", 1)], { settings: { priority: "normal", approvalRequired: true, retryLimit: 0 } });
  assert.match(checkExecutionEligibility(approvalRequired).reasons.join(" "), /current approval/);
  let request = createApprovalRequest(approvalRequired, validation(approvalRequired)).request;
  request = decideApprovalItem(approvalRequired, request, request.items[0].id, "approved", "Reviewer", "").request;
  const approved = { ...approvalRequired, approvalRequests: [request] };
  assert.equal(checkExecutionEligibility(approved).eligible, true);
  assert.equal(checkExecutionEligibility({ ...approved, instruction: "changed" }).eligible, false);
});

test("dry-run preview is dependency ordered and explicitly describes simulation only", () => {
  const plan = workflow([step("later", 2, { dependsOn: ["first"] }), step("first", 1)]);
  const preview = createDryRunPreview(plan);
  assert.deepEqual(preview.steps.map((item) => item.stepId), ["first", "later"]);
  assert.match(preview.notice, /No external systems/);
  assert.match(createExecutionRun(plan, { confirmed: false }).error, /Confirm/);
});

test("every supported non-generic action has a deterministic local-only adapter", () => {
  assert.deepEqual(Object.keys(LOCAL_SIMULATION_ADAPTERS).sort(), ["assign_owner", "capture_information", "create_task", "extract_data", "request_approval", "schedule_follow_up", "send_notification", "update_record"].sort());
  const output = LOCAL_SIMULATION_ADAPTERS.create_task.simulate(step("one", 1));
  assert.match(output.output, /Simulated create task/);
  assert.match(output.output, /No external action was performed/);
});

test("simulation advances one dependency-ready step at a time with explicit state transitions", () => {
  const plan = workflow([step("first", 1), step("second", 2, { dependsOn: ["first"] })]);
  let run = queued(plan);
  assert.equal(run.status, "queued");
  run = startExecutionRun(run, "2026-02-01T00:00:01.000Z");
  run = startNextStep(run, "2026-02-01T00:00:02.000Z");
  assert.equal(run.steps[0].status, "running");
  assert.equal(run.steps[1].status, "queued");
  run = completeRunningStep(run, plan, { timestamp: "2026-02-01T00:00:03.000Z" });
  assert.equal(run.steps[0].status, "succeeded");
  assert.match(run.steps[0].simulatedOutput, /No external action was performed/);
  run = startNextStep(run, "2026-02-01T00:00:04.000Z");
  run = completeRunningStep(run, plan, { timestamp: "2026-02-01T00:00:05.000Z" });
  assert.equal(run.status, "completed");
  assert.equal(run.steps[1].status, "succeeded");
  assert.equal(new Set(run.steps.flatMap((item) => item.attempts.map((attempt) => attempt.idempotencyKey))).size, 2);
});

test("failed steps cause dependent steps to skip while independent steps can finish", () => {
  const plan = workflow([step("broken", 1), step("blocked", 2, { dependsOn: ["broken"] }), step("independent", 3)]);
  let run = startExecutionRun(queued(plan));
  const failing = { create_task: { simulate: () => ({ error: { message: "Illustrative retryable adapter error", retryable: true } }) } };
  run = startNextStep(run);
  run = completeRunningStep(run, plan, { adapters: failing });
  assert.equal(run.steps[0].attempts.length, 2);
  assert.equal(run.steps[0].status, "running");
  run = completeRunningStep(run, plan, { adapters: failing });
  assert.equal(run.steps[0].status, "failed");
  run = startNextStep(run);
  assert.equal(run.steps.find((item) => item.stepId === "blocked").status, "skipped");
  run = startNextStep(run);
  run = completeRunningStep(run, plan);
  assert.equal(run.steps.find((item) => item.stepId === "independent").status, "succeeded");
  assert.equal(run.status, "partially_completed");
});

test("automatic retries are limited by workflow settings and never retry non-retryable errors", () => {
  const plan = workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 0 } });
  const retryable = { create_task: { simulate: () => ({ error: { message: "Temporary local adapter error", retryable: true } }) } };
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, plan, { adapters: retryable });
  assert.equal(run.steps[0].status, "failed");
  assert.equal(run.steps[0].attemptCount, 1);
  const nonRetryable = { create_task: { simulate: () => ({ error: { message: "Unsupported local operation", retryable: false } }) } };
  const secondPlan = workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 3 } });
  run = startExecutionRun(queued(secondPlan));
  run = startNextStep(run);
  run = completeRunningStep(run, secondPlan, { adapters: nonRetryable });
  assert.equal(run.steps[0].status, "failed");
  assert.equal(run.steps[0].attemptCount, 1);
});

test("an adapter exception is contained as a non-retryable local failure", () => {
  const plan = workflow();
  const throwing = { create_task: { simulate: () => { throw new Error("unexpected adapter exception"); } } };
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, plan, { adapters: throwing });
  assert.equal(run.status, "failed");
  assert.equal(run.steps[0].error.retryable, false);
  assert.match(run.steps[0].error.message, /failed safely/);
});

test("cancellation preserves completed and failed steps and cancels queued work", () => {
  const plan = workflow([step("done", 1), step("next", 2), step("last", 3)]);
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, plan);
  run = startNextStep(run);
  run = cancelExecutionRun(run, "2026-02-01T00:01:00.000Z");
  assert.equal(run.status, "cancelled");
  assert.equal(run.steps[0].status, "succeeded");
  assert.equal(run.steps[1].status, "cancelled");
  assert.equal(run.steps[2].status, "cancelled");
});

test("execution runs persist in the existing v1 draft storage and duplicates start without history", () => {
  const storage = { value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
  const plan = workflow();
  const withRun = { ...plan, executionRuns: [queued(plan, { id: "run-1" })] };
  persistDrafts([withRun], storage);
  const loaded = loadDrafts(storage);
  assert.equal(loaded.drafts[0].executionRuns[0].id, "run-1");
  assert.equal(isWorkflow({ ...plan, executionRuns: [{ id: "bad" }] }), false);
  assert.deepEqual(duplicateWorkflowDraft(withRun).executionRuns, []);
  const legacy = { ...plan };
  assert.equal(isWorkflow(legacy), true);
});
