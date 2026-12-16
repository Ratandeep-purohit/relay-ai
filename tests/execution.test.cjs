/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  cancelExecutionRun, checkExecutionEligibility, completeRunningStep, createDryRunPreview,
  createExecutionRun, getManualRetryEligibility, retryFailedStep, startExecutionRun, startNextStep,
} = require("../src/lib/execution/engine.ts");
const { validateWorkflowPlan, DEFAULT_VALIDATION_POLICY } = require("../src/lib/validation/engine.ts");
const { createApprovalRequest, decideApprovalItem } = require("../src/lib/approvals/engine.ts");
const { duplicateWorkflowDraft, isWorkflow } = require("../src/lib/workflows.ts");
const { loadDrafts, persistDrafts } = require("../src/lib/workflow-storage.ts");
const { LOCAL_SIMULATION_ADAPTERS } = require("../src/lib/execution/adapters.ts");
const { fingerprintExecutionSnapshot } = require("../src/lib/execution/snapshot.ts");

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

test("execution run and snapshot share canonical topological order without changing displayed workflow order", () => {
  const plan = workflow([
    step("a", 1, { dependsOn: ["b"] }),
    step("b", 2),
    step("independent-c", 3),
    step("independent-d", 4),
  ]);
  const run = queued(plan);

  assert.deepEqual(plan.steps.map((item) => [item.id, item.order]), [["a", 1], ["b", 2], ["independent-c", 3], ["independent-d", 4]]);
  assert.deepEqual(run.steps.map((item) => [item.stepId, item.order]), [
    ["b", 1], ["a", 2], ["independent-c", 3], ["independent-d", 4],
  ]);
  assert.deepEqual(run.executionSnapshot.steps.map((item) => [item.id, item.order]), [
    ["b", 1], ["a", 2], ["independent-c", 3], ["independent-d", 4],
  ]);
  assert.equal(isWorkflow({ ...plan, executionRuns: [run] }), true);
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
  const runningBeforeDuplicateAdvance = run;
  assert.equal(startNextStep(run), runningBeforeDuplicateAdvance, "an active step prevents duplicate concurrent work");
  assert.equal(run.steps[0].status, "running");
  assert.equal(run.steps[1].status, "queued");
  run = completeRunningStep(run, { timestamp: "2026-02-01T00:00:03.000Z" });
  assert.equal(run.steps[0].status, "succeeded");
  assert.match(run.steps[0].simulatedOutput, /No external action was performed/);
  run = startNextStep(run, "2026-02-01T00:00:04.000Z");
  run = completeRunningStep(run, { timestamp: "2026-02-01T00:00:05.000Z" });
  assert.equal(run.status, "completed");
  assert.equal(run.steps[1].status, "succeeded");
  assert.equal(new Set(run.steps.flatMap((item) => item.attempts.map((attempt) => attempt.idempotencyKey))).size, 2);
});

test("failed steps cause dependent steps to skip while independent steps can finish", () => {
  const plan = workflow([step("broken", 1), step("blocked", 2, { dependsOn: ["broken"] }), step("independent", 3)]);
  let run = startExecutionRun(queued(plan));
  const failing = { create_task: { simulate: () => ({ error: { message: "Illustrative retryable adapter error", retryable: true } }) } };
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: failing });
  assert.equal(run.steps[0].attempts.length, 2);
  assert.equal(run.steps[0].status, "running");
  run = completeRunningStep(run, { adapters: failing });
  assert.equal(run.steps[0].status, "failed");
  run = startNextStep(run);
  assert.equal(run.steps.find((item) => item.stepId === "blocked").status, "skipped");
  run = startNextStep(run);
  run = completeRunningStep(run);
  assert.equal(run.steps.find((item) => item.stepId === "independent").status, "succeeded");
  assert.equal(run.status, "partially_completed");
});

test("automatic retries are limited by workflow settings and never retry non-retryable errors", () => {
  const plan = workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 0 } });
  const retryable = { create_task: { simulate: () => ({ error: { message: "Temporary local adapter error", retryable: true } }) } };
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: retryable });
  assert.equal(run.steps[0].status, "failed");
  assert.equal(run.steps[0].attemptCount, 1);
  const nonRetryable = { create_task: { simulate: () => ({ error: { message: "Unsupported local operation", retryable: false } }) } };
  const secondPlan = workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 3 } });
  run = startExecutionRun(queued(secondPlan));
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: nonRetryable });
  assert.equal(run.steps[0].status, "failed");
  assert.equal(run.steps[0].attemptCount, 1);
});

test("an adapter exception is contained as a non-retryable local failure", () => {
  const plan = workflow();
  const throwing = { create_task: { simulate: () => { throw new Error("unexpected adapter exception"); } } };
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: throwing });
  assert.equal(run.status, "failed");
  assert.equal(run.steps[0].error.retryable, false);
  assert.match(run.steps[0].error.message, /failed safely/);
});

test("cancellation preserves completed and failed steps and cancels queued work", () => {
  const plan = workflow([step("done", 1), step("next", 2), step("last", 3)]);
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run);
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

test("new runs capture a stable complete immutable snapshot independent of timestamps and UI status", () => {
  const plan = workflow([step("first", 1, { inputs: { taskDetails: "Review first", amount: 300 } }), step("second", 2, { inputs: { taskDetails: "Review second", amount: 300 }, dependsOn: ["first"] })], {
    businessPolicies: [{ id: "p1", name: "Review limit", description: "Review large tasks", actionType: "create_task", inputKey: "amount", operator: "greater_than", threshold: 500, outcome: "require_approval", enabled: true }],
    planning: { engine: "local_rules_v1", objective: "Create tasks", confidence: "medium", confidenceExplanation: "Local rule match", assumptions: ["A configured team will handle the work"], warnings: ["No integration is connected"], clarifications: [{ id: "q1", question: "Which team?", reason: "Ownership was not provided", blocking: false, relatedStepIds: ["first"], answer: "Sales" }], confirmedInformation: [] },
  });
  const run = queued(plan, { id: "snapshot-run" });
  const withDifferentTimes = queued({ ...plan, createdAt: "2026-03-01T00:00:00.000Z", updatedAt: "2026-03-02T00:00:00.000Z", steps: plan.steps.map((item) => ({ ...item, status: "completed" })) }, { id: "another-run", timestamp: "2026-03-03T00:00:00.000Z" });
  assert.equal(run.snapshotVersion, 1);
  assert.equal(run.snapshotFingerprint, withDifferentTimes.snapshotFingerprint);
  assert.equal(run.snapshotFingerprint, fingerprintExecutionSnapshot(run.executionSnapshot));
  assert.equal(run.executionSnapshot.settings.retryLimit, 1);
  assert.equal(run.executionSnapshot.businessPolicies[0].id, "p1");
  assert.equal(run.executionSnapshot.planningContext.clarifications[0].reason, "Ownership was not provided");
  assert.equal(run.executionSnapshot.steps[1].dependsOn[0], "first");
  assert.equal(run.executionSnapshot.steps[0].inputs.taskDetails, "Review first");
});

test("completion uses frozen run data even if the current workflow was renamed, edited, or deleted", () => {
  const original = workflow([step("original", 1)], { name: "Original workflow", settings: { priority: "normal", approvalRequired: false, retryLimit: 0 } });
  let run = startExecutionRun(queued(original));
  run = startNextStep(run);
  const changedDraft = workflow([], { name: "Renamed and deleted draft", settings: { priority: "high", approvalRequired: false, retryLimit: 3 } });
  run = completeRunningStep(run);
  assert.equal(run.workflowName, "Original workflow");
  assert.equal(run.executionSnapshot.workflowName, "Original workflow");
  assert.equal(run.steps[0].status, "succeeded");
  assert.match(run.steps[0].simulatedOutput, /Task original/);
  assert.equal(run.executionSnapshot.settings.retryLimit, 0);
  assert.equal(changedDraft.steps.length, 0);
});

function failedRetryableRun(plan, adapter = { create_task: { simulate: () => ({ error: { message: "Temporary simulation error", retryable: true } }) } }) {
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: adapter });
  return run;
}

test("manual retry requires confirmation, is bounded separately, preserves history, and resumes dependents", () => {
  const plan = workflow([step("failed", 1), step("dependent", 2, { dependsOn: ["failed"] })], { settings: { priority: "normal", approvalRequired: false, retryLimit: 1 } });
  const retryable = { create_task: { simulate: () => ({ error: { message: "Temporary adapter failure", retryable: true } }) } };
  let run = failedRetryableRun(plan, retryable);
  assert.equal(run.steps[0].automaticRetryCount, 1);
  assert.equal(run.steps[0].attemptCount, 2);
  run = completeRunningStep(run, { adapters: retryable });
  assert.equal(run.status, "running");
  run = startNextStep(run);
  assert.equal(run.steps[1].status, "skipped");
  assert.equal(run.status, "failed");
  assert.equal(getManualRetryEligibility(run, "failed").eligible, true);
  assert.match(retryFailedStep(run, "failed", { confirmed: false }).error, /Confirm/);

  const recoveredResult = retryFailedStep(run, "failed", { confirmed: true, timestamp: "2026-04-01T00:00:00.000Z" });
  assert.equal(recoveredResult.error, undefined);
  run = recoveredResult.run;
  assert.equal(run.status, "running");
  assert.equal(run.steps[0].manualRetryCount, 1);
  assert.equal(run.steps[0].attemptCount, 3);
  assert.equal(run.steps[0].attempts.length, 3);
  assert.equal(run.steps[0].attempts[2].retryType, "manual");
  assert.equal(new Set(run.steps[0].attempts.map((attempt) => attempt.idempotencyKey)).size, 3);
  assert.equal(run.steps[1].status, "queued");
  const succeeded = { create_task: { simulate: () => ({ output: "Locally recovered; no outside action" }) } };
  run = completeRunningStep(run, { adapters: succeeded });
  run = startNextStep(run);
  assert.equal(run.steps[1].status, "running");
  run = completeRunningStep(run);
  assert.equal(run.status, "completed");
  assert.equal(run.steps[0].automaticRetryCount, 1);
  assert.equal(run.steps[0].manualRetryCount, 1);
  assert.ok(run.events.some((event) => event.type === "step_manual_retry"));
});

test("dependency-driven ordering preserves safe retry recovery of skipped dependents", () => {
  const plan = workflow([
    step("dependent", 1, { dependsOn: ["prerequisite"] }),
    step("prerequisite", 2),
  ], { settings: { priority: "normal", approvalRequired: false, retryLimit: 0 } });
  const failing = { create_task: { simulate: () => ({ error: { message: "Temporary prerequisite failure", retryable: true } }) } };
  let run = startExecutionRun(queued(plan));
  assert.deepEqual(run.steps.map((item) => item.stepId), ["prerequisite", "dependent"]);
  run = startNextStep(run);
  run = completeRunningStep(run, { adapters: failing });
  run = startNextStep(run);
  assert.equal(run.steps.find((item) => item.stepId === "dependent").status, "skipped");

  run = retryFailedStep(run, "prerequisite", { confirmed: true }).run;
  run = completeRunningStep(run, { adapters: { create_task: { simulate: () => ({ output: "Recovered locally" }) } } });
  assert.equal(run.steps.find((item) => item.stepId === "prerequisite").status, "succeeded");
  assert.equal(run.steps.find((item) => item.stepId === "dependent").status, "queued");
  run = startNextStep(run);
  assert.equal(run.steps.find((item) => item.stepId === "dependent").status, "running");
});

test("manual retry rejects non-retryable errors, active concurrent attempts, and limits beyond three", () => {
  const nonRetryable = { create_task: { simulate: () => ({ error: { message: "Not retryable", retryable: false } }) } };
  let run = failedRetryableRun(workflow(), nonRetryable);
  assert.equal(getManualRetryEligibility(run, "one").eligible, false);
  assert.match(retryFailedStep(run, "one", { confirmed: true }).error, /not marked retryable/);

  const plan = workflow([step("one", 1), step("two", 2, { dependsOn: ["one"] })]);
  const retryable = { create_task: { simulate: () => ({ error: { message: "Temporary retryable error", retryable: true } }) } };
  run = failedRetryableRun(plan, retryable);
  run = completeRunningStep(run, { adapters: retryable });
  run = startNextStep(run);
  run = retryFailedStep(run, "one", { confirmed: true }).run;
  assert.equal(getManualRetryEligibility(run, "one").eligible, false);
  assert.match(retryFailedStep(run, "one", { confirmed: true }).error, /current local attempt/);
  assert.equal(startNextStep(run), run, "a second step cannot start while another attempt is active");

  const noAutomaticRetries = workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 0 } });
  run = failedRetryableRun(noAutomaticRetries);
  for (let retry = 0; retry < 3; retry += 1) {
    const result = retryFailedStep(run, "only", { confirmed: true });
    assert.equal(result.error, undefined);
    run = completeRunningStep(result.run, { adapters: { create_task: { simulate: () => ({ error: { message: "Still temporary", retryable: true } }) } } });
  }
  assert.equal(run.steps[0].manualRetryCount, 3);
  assert.equal(run.steps[0].automaticRetryCount, 0);
  assert.equal(getManualRetryEligibility(run, "only").eligible, false);
  assert.match(getManualRetryEligibility(run, "only").reason, /maximum of three/);
});

test("new execution snapshots and attempt references are checked, while legacy runs load without fabricated snapshots", () => {
  const plan = workflow();
  let run = startExecutionRun(queued(plan));
  run = startNextStep(run);
  run = completeRunningStep(run);
  assert.equal(isWorkflow({ ...plan, executionRuns: [run] }), true);
  assert.equal(isWorkflow({ ...plan, executionRuns: [run, { ...run }] }), false);

  const badFingerprint = { ...run, snapshotFingerprint: "exec-v1-invalid" };
  assert.equal(isWorkflow({ ...plan, executionRuns: [badFingerprint] }), false);
  assert.equal(isWorkflow({ ...plan, executionRuns: [run] }), true, "valid snapshot identities remain accepted");

  const mismatchedRunIdentity = {
    ...run,
    steps: run.steps.map((item, index) => index === 0 ? { ...item, stepId: "different-run-step" } : item),
  };
  assert.equal(isWorkflow({ ...plan, executionRuns: [mismatchedRunIdentity] }), false);
  const mismatchedSnapshotIdentity = { ...run.executionSnapshot, steps: run.executionSnapshot.steps.map((item, index) => index === 0 ? { ...item, id: "different-snapshot-step" } : item) };
  const mismatchedSnapshotRun = { ...run, executionSnapshot: mismatchedSnapshotIdentity, snapshotFingerprint: fingerprintExecutionSnapshot(mismatchedSnapshotIdentity) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [mismatchedSnapshotRun] }), false);
  const duplicateSnapshotIdentity = { ...run.executionSnapshot, steps: [...run.executionSnapshot.steps, { ...run.executionSnapshot.steps[0], order: 2 }] };
  const duplicateSnapshotRun = { ...run, executionSnapshot: duplicateSnapshotIdentity, snapshotFingerprint: fingerprintExecutionSnapshot(duplicateSnapshotIdentity) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [duplicateSnapshotRun] }), false);
  const duplicateRunStepIdentity = { ...run, steps: [...run.steps, { ...run.steps[0], order: 2 }] };
  assert.equal(isWorkflow({ ...plan, executionRuns: [duplicateRunStepIdentity] }), false);
  const changedSnapshot = { ...run.executionSnapshot, steps: [{ ...run.executionSnapshot.steps[0], dependsOn: ["missing"] }] };
  const badDependencySnapshot = { ...run, executionSnapshot: changedSnapshot, snapshotFingerprint: fingerprintExecutionSnapshot(changedSnapshot) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [badDependencySnapshot] }), false);

  const retryable = { create_task: { simulate: () => ({ error: { message: "Retryable", retryable: true } }) } };
  let attemptsRun = failedRetryableRun(workflow([step("only", 1)], { settings: { priority: "normal", approvalRequired: false, retryLimit: 1 } }), retryable);
  attemptsRun = completeRunningStep(attemptsRun, { adapters: retryable });
  const firstAttemptId = attemptsRun.steps[0].attempts[0].id;
  const duplicateAttempt = { ...attemptsRun, steps: attemptsRun.steps.map((item) => ({ ...item, attempts: item.attempts.map((attempt, index) => index ? { ...attempt, id: firstAttemptId } : attempt) })) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [duplicateAttempt] }), false);
  const duplicateKey = { ...attemptsRun, steps: attemptsRun.steps.map((item) => ({ ...item, attempts: item.attempts.map((attempt, index) => index ? { ...attempt, idempotencyKey: item.attempts[0].idempotencyKey } : attempt) })) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [duplicateKey] }), false);
  const invalidEventReference = { ...run, events: [...run.events, { id: "bad-reference", type: "step_failed", timestamp: "2026-03-01T00:00:00.000Z", stepId: "missing-step", message: "Invalid reference" }] };
  assert.equal(isWorkflow({ ...plan, executionRuns: [invalidEventReference] }), false);
  const invalidTimestamp = { ...run, updatedAt: "not-a-date" };
  assert.equal(isWorkflow({ ...plan, executionRuns: [invalidTimestamp] }), false);

  const legacyBase = Object.fromEntries(Object.entries(run).filter(([key]) => !["snapshotVersion", "snapshotFingerprint", "executionSnapshot"].includes(key)));
  const legacy = { ...legacyBase, steps: run.steps.map((item) => ({ ...Object.fromEntries(Object.entries(item).filter(([key]) => !["order", "description", "assignedRole", "automaticRetryCount", "manualRetryCount"].includes(key))), attempts: item.attempts.map((attempt) => Object.fromEntries(Object.entries(attempt).filter(([key]) => key !== "retryType"))) })) };
  assert.equal(isWorkflow({ ...plan, executionRuns: [legacy] }), true);
  assert.equal(legacy.executionSnapshot, undefined);
});

test("malformed run records are preserved by local storage rather than silently repaired", () => {
  const storage = { value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
  const plan = workflow();
  const run = queued(plan);
  storage.value = JSON.stringify([{ ...plan, executionRuns: [{ ...run, snapshotFingerprint: "tampered" }] }]);
  const loaded = loadDrafts(storage);
  assert.equal(loaded.drafts.length, 0);
  assert.equal(loaded.preservedEntries.length, 1);
  assert.match(loaded.issue, /partially invalid/);
});
