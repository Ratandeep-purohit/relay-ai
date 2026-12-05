/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { localPlanningEngine } = require("../src/lib/planning/local-engine.ts");
const { extractEntities, extractRoles, identifyActions } = require("../src/lib/planning/extraction.ts");
const { resolveExecutionOrder, validateDependencyGraph } = require("../src/lib/dependencies.ts");
const { isWorkflow, validateWorkflow, WORKFLOW_STORAGE_KEY } = require("../src/lib/workflows.ts");
const { loadDrafts, persistDrafts } = require("../src/lib/workflow-storage.ts");

function makeStorage(initial = null) {
  return {
    value: initial,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; },
  };
}

test("normalizes a simple information-capture request without inventing its owner", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer contact details." });
  assert.equal(plan.steps.length, 1);
  assert.equal(plan.steps[0].actionType, "capture_information");
  assert.equal(plan.steps[0].assignedRole, "Unassigned");
  assert.ok(plan.planning.clarifications.some((item) => item.id === "responsible-roles" && item.blocking));
  assert.ok(plan.planning.objective.toLowerCase().includes("customer"));
  assert.equal(plan.planning.engine, "local_rules_v1");
});

test("finds multiple actions, entities, explicit roles, and a natural dependency sequence", () => {
  const instruction = "When a customer requests a quotation, collect their contact details, understand their glass requirements, assign the request to the sales team, get manager approval for discounts, and schedule a follow-up.";
  const plan = localPlanningEngine.plan({ instruction });
  assert.deepEqual(plan.steps.map((step) => step.actionType), [
    "capture_information", "extract_data", "assign_owner", "request_approval", "schedule_follow_up",
  ]);
  assert.deepEqual(plan.steps.map((step) => step.order), [1, 2, 3, 4, 5]);
  assert.deepEqual(plan.steps.slice(1).map((step) => step.dependsOn), plan.steps.slice(0, -1).map((step) => [step.id]));
  assert.equal(plan.steps[2].assignedRole, "Sales team");
  assert.equal(plan.steps[2].roleSource, "user");
  assert.equal(plan.steps[3].assignedRole, "Manager");
  assert.ok(extractEntities(instruction).some((entity) => entity.type === "quotation"));
  assert.ok(extractRoles(instruction).some((role) => role.label === "Sales team"));
  assert.ok(plan.steps.every((step) => step.explanation && step.expectedOutput));
});

test("handles a different sentence structure and employee onboarding vocabulary", () => {
  const plan = localPlanningEngine.plan({ instruction: "After collecting employee details, the people operations team creates onboarding tasks. It assigns the task to the team and then requests manager approval." });
  assert.ok(plan.steps.some((step) => step.actionType === "capture_information"));
  assert.ok(plan.steps.some((step) => step.actionType === "create_task"));
  assert.ok(plan.steps.some((step) => step.actionType === "assign_owner"));
  assert.ok(plan.steps.some((step) => step.actionType === "request_approval"));
  assert.ok(plan.steps.every((step) => step.assignedRole !== "Unassigned"));
});

test("extracts supported actions for sales, support, purchase orders, quotations, and onboarding", () => {
  const cases = [
    ["Collect customer contact details and create a sales task", ["capture_information", "create_task"]],
    ["Classify the customer issue, notify the support team, and schedule a check-in", ["extract_data", "send_notification", "schedule_follow_up"]],
    ["Capture the purchase order details, request manager approval, and update the order record", ["capture_information", "request_approval", "update_record"]],
    ["Record quotation requirements and create a task", ["capture_information", "create_task"]],
    ["Gather new hire details then assign onboarding tasks to people operations", ["capture_information", "assign_owner"]],
  ];
  for (const [instruction, expected] of cases) {
    const actions = identifyActions(instruction).filter((action) => !action.unresolved);
    assert.deepEqual(actions.map((action) => action.actionType), expected, instruction);
  }
});

test("asks a blocking assignment question when the request says to choose the right person", () => {
  const plan = localPlanningEngine.plan({ instruction: "Assign the customer request to the right person." });
  const question = plan.planning.clarifications.find((item) => item.id === "assignment-owner");
  assert.ok(question);
  assert.equal(question.blocking, true);
  assert.equal(plan.steps[0].assignedRole, "Unassigned");
});

test("allows optional clarification to remain unanswered and applies confirmed assignment answers", () => {
  const request = { instruction: "Assign the customer request to the right person and schedule a follow-up." };
  const initial = localPlanningEngine.plan(request);
  const followUp = initial.planning.clarifications.find((item) => item.id === "follow-up-timing");
  assert.ok(followUp && !followUp.blocking);
  const revised = localPlanningEngine.replan(request, initial, { "assignment-owner": "Sales team" });
  const assignment = revised.steps.find((step) => step.actionType === "assign_owner");
  assert.equal(assignment.assignedRole, "Sales team");
  assert.equal(assignment.roleSource, "confirmed");
  assert.ok(revised.planning.confirmedInformation.some((item) => item.questionId === "assignment-owner"));
});

test("keeps unsupported operations visible as unresolved instead of inventing actions", () => {
  const plan = localPlanningEngine.plan({ instruction: "Refund the order and send a confirmation email." });
  assert.ok(plan.steps.some((step) => step.actionType === "generic_action" && step.informationSource === "unresolved"));
  assert.ok(plan.planning.clarifications.some((item) => item.id === "unresolved-action" && item.blocking));
  assert.equal(plan.planning.confidence, "low");
});

test("detects duplicate action requests and merges the duplicate step", () => {
  const plan = localPlanningEngine.plan({ instruction: "Create a task for the quote, then create a task for the quote." });
  assert.equal(plan.steps.filter((step) => step.actionType === "create_task").length, 1);
  assert.ok(plan.planning.warnings.some((warning) => warning.includes("repeated request")));
});

test("reports empty and malformed instructions for clarification rather than failing", () => {
  for (const instruction of ["", "   ", "Please help with the customer request."]) {
    const plan = localPlanningEngine.plan({ instruction });
    assert.ok(plan.steps.length >= 1);
    assert.ok(plan.planning.clarifications.length >= 1);
    assert.equal(plan.planning.confidence, "low");
  }
});

test("resolves a valid dependency order and detects self, missing, and circular references", () => {
  const steps = [
    { id: "a", order: 2, name: "A", dependsOn: ["b"] },
    { id: "b", order: 1, name: "B", dependsOn: [] },
  ];
  const resolved = resolveExecutionOrder(steps);
  assert.equal(resolved.valid, true);
  assert.deepEqual(resolved.steps.map((step) => step.id), ["b", "a"]);
  assert.deepEqual(resolved.steps.map((step) => step.order), [1, 2]);
  assert.ok(validateDependencyGraph([{ id: "a", order: 1, name: "A", dependsOn: ["a"] }]).errors.some((error) => error.includes("itself")));
  assert.ok(validateDependencyGraph([{ id: "a", order: 1, name: "A", dependsOn: ["missing"] }]).errors.some((error) => error.includes("missing")));
  const cycle = validateDependencyGraph([
    { id: "a", order: 1, name: "A", dependsOn: ["b"] },
    { id: "b", order: 2, name: "B", dependsOn: ["a"] },
  ]);
  assert.equal(cycle.valid, false);
  assert.ok(cycle.errors.some((error) => error.includes("circular")));
});

test("reports invalid dependency references and order during workflow validation", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  plan.steps[0].dependsOn = [plan.steps[1].id];
  const result = validateWorkflow(plan);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((issue) => issue.field === "dependencies"));
});

test("preserves user-edited step fields when clarification causes a replan", () => {
  const request = { instruction: "Collect customer details and create a sales task." };
  const initial = localPlanningEngine.plan(request);
  initial.steps[0].name = "My reviewed capture step";
  initial.steps[0].userEdited = true;
  const revised = localPlanningEngine.replan(request, initial, { "customer-context": "Acme Glass" });
  assert.ok(revised.steps.some((step) => step.name === "My reviewed capture step" && step.userEdited));
});

test("accepts Phase 1.1 localStorage drafts without Phase 2 fields and preserves the v1 key", () => {
  const legacy = {
    id: "old-workflow", name: "Legacy", instruction: "Collect details", status: "draft",
    steps: [{ id: "old-step", order: 1, name: "Capture", description: "Capture details", actionType: "capture_information", assignedRole: "Sales team", inputs: {}, expectedOutput: "Captured details", status: "pending" }],
    settings: { priority: "normal", approvalRequired: true, retryLimit: 1 }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
  assert.equal(isWorkflow(legacy), true);
  const storage = makeStorage(JSON.stringify([legacy]));
  assert.equal(loadDrafts(storage).drafts[0].id, "old-workflow");
  assert.equal(WORKFLOW_STORAGE_KEY, "relay-ai.workflow-drafts.v1");
  persistDrafts([legacy], storage);
  assert.equal(JSON.parse(storage.value)[0].id, "old-workflow");
});

test("retains partially invalid storage entries and refuses to overwrite malformed storage", () => {
  const plan = localPlanningEngine.plan({ instruction: "Create a sales task for a customer." });
  const storage = makeStorage(JSON.stringify([plan, { id: "partial" }]));
  assert.equal(loadDrafts(storage).drafts.length, 1);
  persistDrafts([{ ...plan, name: "Updated" }], storage);
  assert.equal(JSON.parse(storage.value).length, 2);
  storage.value = "not-json";
  assert.equal(loadDrafts(storage).canWrite, false);
  assert.throws(() => persistDrafts([plan], storage));
  assert.equal(storage.value, "not-json");
});
