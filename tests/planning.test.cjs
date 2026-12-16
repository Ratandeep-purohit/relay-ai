/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { localPlanningEngine } = require("../src/lib/planning/local-engine.ts");
const { extractEntities, extractRoles, identifyActions } = require("../src/lib/planning/extraction.ts");
const { deleteWorkflowStep, removeWorkflowStep, resolveExecutionOrder, validateDependencyGraph } = require("../src/lib/dependencies.ts");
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
  assert.equal(plan.steps.find((step) => step.actionType === "create_task").assignedRole, "People operations");
  assert.equal(plan.steps.find((step) => step.actionType === "request_approval").assignedRole, "Manager");
  assert.equal(plan.steps.find((step) => step.actionType === "assign_owner").assignedRole, "Unassigned");
  assert.ok(plan.planning.clarifications.some((item) => item.id === "assignment-owner"));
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

test("preserves a matching legacy edited step when its older schema has no edit marker", () => {
  const request = { instruction: "Collect customer contact details." };
  const original = localPlanningEngine.plan(request);
  delete original.steps[0].userEdited;
  original.steps[0].description = "Reviewed in an earlier saved workflow.";
  const revised = localPlanningEngine.replan(request, original, {});
  assert.equal(revised.steps[0].description, "Reviewed in an earlier saved workflow.");
  assert.equal(revised.steps[0].id, original.steps[0].id);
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

test("replanning matches same-type actions by target and preserves each edited step identity", () => {
  const request = { instruction: "Create a sales task for the quotation and create a support ticket for the customer issue." };
  const original = localPlanningEngine.plan(request);
  const [sales, support] = original.steps;
  sales.name = "Reviewed quotation task";
  sales.description = "Sales reviewed this task.";
  sales.userEdited = true;
  support.name = "Reviewed support ticket";
  support.description = "Support reviewed this ticket.";
  support.userEdited = true;

  const revised = localPlanningEngine.replan(request, original, {});
  const revisedSales = revised.steps.find((step) => step.plannerIdentity === sales.plannerIdentity);
  const revisedSupport = revised.steps.find((step) => step.plannerIdentity === support.plannerIdentity);
  assert.equal(revised.id, original.id);
  assert.equal(revised.createdAt, original.createdAt);
  assert.equal(revisedSales.id, sales.id);
  assert.equal(revisedSupport.id, support.id);
  assert.equal(revisedSales.name, "Reviewed quotation task");
  assert.equal(revisedSupport.name, "Reviewed support ticket");
  assert.notEqual(revisedSales.description, revisedSupport.description);
});

test("does not carry edits into a different target or preserve unmatched generated steps", () => {
  const original = localPlanningEngine.plan({ instruction: "Collect customer contact details." });
  original.steps[0].name = "Customer-specific reviewed step";
  original.steps[0].userEdited = true;
  const revised = localPlanningEngine.replan({ instruction: "Collect vendor banking requirements and create a vendor task." }, original, {});
  assert.equal(revised.id, original.id);
  assert.ok(revised.steps.every((step) => !step.name.includes("Customer-specific")));
  assert.ok(revised.steps.every((step) => step.id !== original.steps[0].id));
});

test("ambiguous legacy step identities do not silently receive either edit", () => {
  const original = localPlanningEngine.plan({ instruction: "Collect customer contact details." });
  const edited = { ...original.steps[0], name: "Ambiguous edit one", userEdited: true };
  const duplicate = { ...original.steps[0], id: "legacy-duplicate", order: 2, name: "Ambiguous edit two", userEdited: true };
  original.steps = [edited, duplicate];
  const revised = localPlanningEngine.replan({ instruction: original.instruction }, original, {});
  assert.equal(revised.steps.length, 1);
  assert.notEqual(revised.steps[0].name, "Ambiguous edit one");
  assert.notEqual(revised.steps[0].name, "Ambiguous edit two");
});

test("keeps manual steps while removing stale dependency references from replanned steps", () => {
  const request = { instruction: "Collect customer details and create a sales task." };
  const original = localPlanningEngine.plan(request);
  const removedId = original.steps[0].id;
  const task = original.steps[1];
  task.userEdited = true;
  const manual = {
    ...task, id: "manual-step", order: 3, plannerIdentity: "manual:manual-step", name: "Manual review",
    dependsOn: [task.id], userEdited: true,
  };
  original.steps.push(manual);

  const revised = localPlanningEngine.replan({ instruction: "Create a sales task." }, original, {});
  const revisedTask = revised.steps.find((step) => step.plannerIdentity === task.plannerIdentity);
  const revisedManual = revised.steps.find((step) => step.id === "manual-step");
  assert.ok(revisedManual);
  assert.deepEqual(revisedTask.dependsOn, []);
  assert.deepEqual(revisedManual.dependsOn, [revisedTask.id]);
  assert.ok(revised.steps.every((step) => !(step.dependsOn ?? []).includes(removedId)));
  assert.equal(validateDependencyGraph(revised.steps).valid, true);
});

test("step removal deletes inbound dependency edges and duplicate dependencies are rejected", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  const [first, second] = plan.steps;
  second.dependsOn = [first.id, first.id];
  assert.ok(validateDependencyGraph(plan.steps).errors.some((error) => error.includes("more than once")));
  const remaining = removeWorkflowStep(plan.steps, first.id);
  assert.equal(remaining[0].order, 1);
  assert.deepEqual(remaining[0].dependsOn, []);
  assert.equal(validateDependencyGraph(remaining).valid, true);
});

test("deleting the only step associated with a clarification removes that clarification", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  const [first] = plan.steps;
  plan.planning.clarifications = [{
    id: "capture-detail", question: "Which details?", reason: "The requested details are unclear.",
    blocking: true, relatedStepIds: [first.id],
  }];

  const updated = deleteWorkflowStep(plan, first.id);
  assert.equal(updated.planning.clarifications.length, 0);
  assert.equal(updated.steps.some((step) => step.id === first.id), false);
});

test("deleting one of several associated steps keeps the clarification for remaining steps", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  const [first, second] = plan.steps;
  plan.planning.clarifications = [{
    id: "responsible-roles", question: "Who owns this work?", reason: "The instruction does not name an owner.",
    blocking: true, relatedStepIds: [first.id, second.id],
  }];

  const updated = deleteWorkflowStep(plan, first.id);
  assert.equal(updated.planning.clarifications.length, 1);
  assert.deepEqual(updated.planning.clarifications[0].relatedStepIds, [second.id]);
});

test("deleting a step without its own clarification preserves unrelated clarification answers", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  const [first, second] = plan.steps;
  plan.planning.clarifications = [{
    id: "task-owner", question: "Who owns the task?", reason: "No task owner was named.",
    blocking: true, relatedStepIds: [second.id], answer: "Sales team",
  }];
  plan.planning.confirmedInformation = [{ questionId: "task-owner", question: "Who owns the task?", answer: "Sales team" }];

  const updated = deleteWorkflowStep(plan, first.id);
  assert.equal(updated.planning.clarifications.length, 1);
  assert.equal(updated.planning.clarifications[0].answer, "Sales team");
  assert.deepEqual(updated.planning.confirmedInformation, plan.planning.confirmedInformation);
});

test("deleting a step when there are no clarification entries leaves confirmation data intact", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details." });
  const stepId = plan.steps[0].id;
  plan.planning.clarifications = [];
  plan.planning.confirmedInformation = [{ questionId: "historical", question: "Confirmed detail", answer: "Keep me" }];

  const updated = deleteWorkflowStep(plan, stepId);
  assert.deepEqual(updated.planning.clarifications, []);
  assert.deepEqual(updated.planning.confirmedInformation, plan.planning.confirmedInformation);
});

test("deletion removes all stale clarification step IDs and retains valid references", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details and create a task." });
  const [first, second] = plan.steps;
  plan.planning.clarifications = [
    { id: "mixed", question: "Mixed refs?", reason: "Test.", blocking: false, relatedStepIds: [first.id, second.id, "stale-id"] },
    { id: "stale-only", question: "Stale?", reason: "Test.", blocking: false, relatedStepIds: ["missing-id"] },
  ];

  const updated = deleteWorkflowStep(plan, first.id);
  const existingIds = new Set(updated.steps.map((step) => step.id));
  assert.deepEqual(updated.planning.clarifications.map((item) => item.id), ["mixed"]);
  assert.deepEqual(updated.planning.clarifications[0].relatedStepIds, [second.id]);
  assert.ok(updated.planning.clarifications.every((item) => item.relatedStepIds.every((id) => existingIds.has(id))));
});

test("explicit roles stay on the action they describe instead of spreading to other steps", () => {
  const plan = localPlanningEngine.plan({ instruction: "Collect customer details. Assign the request to the sales team. Notify the support team." });
  const byAction = (type) => plan.steps.find((step) => step.actionType === type);
  assert.equal(byAction("assign_owner").assignedRole, "Sales team");
  assert.equal(byAction("assign_owner").roleSource, "user");
  assert.equal(byAction("send_notification").assignedRole, "Support team");
  assert.equal(byAction("capture_information").assignedRole, "Unassigned");
});

test("a role preceding an action belongs to that action, and manager approval is scoped", () => {
  const plan = localPlanningEngine.plan({ instruction: "The people operations team creates onboarding tasks, then requests manager approval." });
  assert.equal(plan.steps.find((step) => step.actionType === "create_task").assignedRole, "People operations");
  assert.equal(plan.steps.find((step) => step.actionType === "request_approval").assignedRole, "Manager");

  const explicitManager = localPlanningEngine.plan({ instruction: "Request manager approval.", answers: { "responsible-roles": "Sales team" } });
  assert.equal(explicitManager.steps[0].assignedRole, "Manager");
});

test("one explicit role does not resolve a separate ambiguous assignment", () => {
  const plan = localPlanningEngine.plan({ instruction: "Create a sales task, then assign the customer request to the right person." });
  const assignment = plan.steps.find((step) => step.actionType === "assign_owner");
  assert.equal(assignment.assignedRole, "Unassigned");
  assert.equal(assignment.roleSource, "missing");
  assert.ok(plan.planning.clarifications.some((item) => item.id === "assignment-owner" && item.blocking));
});

test("multiple candidate teams in one assignment are left unresolved", () => {
  const plan = localPlanningEngine.plan({ instruction: "Assign the request to the sales team or the support team." });
  assert.equal(plan.steps.find((step) => step.actionType === "assign_owner").assignedRole, "Unassigned");
  assert.equal(plan.steps.find((step) => step.actionType === "assign_owner").roleSource, "missing");
  assert.ok(plan.planning.clarifications.some((item) => item.id === "assignment-owner" && item.blocking));
});

test("confirmed role answers survive later replanning without assigning unrelated action roles", () => {
  const request = { instruction: "Assign the request to the right person and capture customer details." };
  const first = localPlanningEngine.plan(request);
  const answered = localPlanningEngine.replan(request, first, { "assignment-owner": "Regional sales team" });
  const repeated = localPlanningEngine.replan(request, answered, {});
  assert.equal(repeated.steps.find((step) => step.actionType === "assign_owner").assignedRole, "Regional sales team");
  assert.equal(repeated.steps.find((step) => step.actionType === "capture_information").assignedRole, "Unassigned");
  assert.ok(repeated.planning.confirmedInformation.some((item) => item.questionId === "assignment-owner" && item.answer === "Regional sales team"));
});

test("answering clarification preserves other answers and does not duplicate questions", () => {
  const request = { instruction: "Assign the customer request to the right person, schedule a follow-up, and request approval." };
  const first = localPlanningEngine.plan(request);
  const second = localPlanningEngine.replan(request, first, { "assignment-owner": "Sales team", "follow-up-timing": "Next Tuesday" });
  const third = localPlanningEngine.replan(request, second, {});
  assert.deepEqual(third.planning.confirmedInformation.map((item) => item.questionId).sort(), ["assignment-owner", "follow-up-timing"]);
  assert.equal(new Set(third.planning.clarifications.map((item) => item.id)).size, third.planning.clarifications.length);
  assert.ok(!third.planning.clarifications.some((item) => item.id === "follow-up-timing"));
  assert.ok(third.planning.clarifications.some((item) => item.id === "approval-criteria" && !item.blocking));
});

test("negated operations are omitted and conditional operations are represented with a limitation warning", () => {
  const negated = localPlanningEngine.plan({ instruction: "Do not send a notification to the customer." });
  assert.ok(!negated.steps.some((step) => step.actionType === "send_notification"));
  assert.ok(negated.planning.warnings.some((warning) => warning.includes("negated operation")));

  const conditional = localPlanningEngine.plan({ instruction: "Collect customer details. If approved, notify the customer." });
  const capture = conditional.steps.find((step) => step.actionType === "capture_information");
  const conditionalNotification = conditional.steps.find((step) => step.actionType === "send_notification");
  assert.equal(capture.condition, undefined);
  assert.equal(conditionalNotification.condition, "if approved");
  assert.ok(conditionalNotification.description.includes("does not evaluate this condition"));
  assert.ok(conditional.planning.warnings.some((warning) => warning.includes("does not evaluate conditions")));
});

test("similar noun phrases do not accidentally trigger operation rules", () => {
  const actions = identifyActions("The customer record is ready. Do not pay attention to the purchase order label.");
  assert.deepEqual(actions, []);
  assert.deepEqual(identifyActions("The notification policy mentions the order."), []);
  assert.deepEqual(identifyActions("Creative task templates are ready."), []);
  assert.deepEqual(identifyActions("Do not refund the customer order."), []);
});

test("a clarification cannot add multiple or unrelated actions without resolving the requested operation", () => {
  const request = { instruction: "Refund the customer order." };
  const first = localPlanningEngine.plan(request);
  const unrelated = localPlanningEngine.replan(request, first, { "unresolved-action": "Create a task for a marketing campaign." });
  assert.ok(unrelated.steps.some((step) => step.actionType === "generic_action" && step.informationSource === "unresolved"));
  assert.ok(!unrelated.steps.some((step) => step.actionType === "create_task"));
  assert.ok(!unrelated.planning.confirmedInformation.some((item) => item.questionId === "unresolved-action"));

  const related = localPlanningEngine.replan(request, first, { "unresolved-action": "Create a task for the customer order." });
  assert.ok(related.steps.some((step) => step.actionType === "create_task" && step.informationSource === "user_confirmed"));
  assert.ok(!related.steps.some((step) => step.actionType === "generic_action"));

  const multiple = localPlanningEngine.replan(request, first, { "unresolved-action": "Create a task for the order and notify the customer." });
  assert.ok(multiple.steps.some((step) => step.actionType === "generic_action" && step.informationSource === "unresolved"));
  assert.ok(!multiple.steps.some((step) => step.actionType === "send_notification"));
});

test("preserves quotation workflow action coverage and flags unsupported calculation and preparation", () => {
  const instruction = "Receive a customer quotation request, validate the customer details, calculate the quotation amount, and prepare a quotation for customer review.";
  const actions = identifyActions(instruction);
  assert.deepEqual(actions.map((action) => action.actionType), [
    "capture_information", "extract_data", "generic_action", "generic_action",
  ]);
  assert.ok(actions[2].unresolved);
  assert.ok(actions[3].unresolved);

  const plan = localPlanningEngine.plan({ instruction });
  assert.equal(plan.steps.length, 4);
  assert.deepEqual(plan.steps.map((step) => step.actionType), [
    "capture_information", "extract_data", "generic_action", "generic_action",
  ]);
  assert.equal(plan.planning.confidence, "low");
  assert.ok(plan.planning.warnings.some((warning) => warning.includes("requested operation is unresolved")));
  assert.ok(plan.planning.clarifications.some((item) => item.id === "unresolved-action" && item.blocking));
  assert.deepEqual(plan.steps.slice(1).map((step) => step.dependsOn), [
    [plan.steps[0].id], [plan.steps[1].id], [plan.steps[2].id],
  ]);
});


test("parses customer support receipt, review, and request recording without inventing a follow-up schedule", () => {
  const instruction = "Receive a customer support request, review the customer information, and record the support request for follow-up.";
  const actions = identifyActions(instruction);
  assert.deepEqual(actions.map((action) => action.actionType), [
    "capture_information", "extract_data", "capture_information",
  ]);
  assert.ok(actions[0].target.toLowerCase().includes("customer support request"));
  assert.ok(actions[1].target.toLowerCase().includes("customer information"));
  assert.ok(actions[2].target.toLowerCase().includes("support request"));
  assert.ok(!actions.some((action) => action.actionType === "schedule_follow_up"));

  const plan = localPlanningEngine.plan({ instruction });
  assert.deepEqual(plan.steps.map((step) => step.actionType), [
    "capture_information", "extract_data", "capture_information",
  ]);
  assert.equal(plan.steps.length, 3);
});

test("parses customer quotation workflow without duplicate capture or truncated task and approval targets", () => {
  const instruction = "Receive a customer quotation request, capture the customer information, extract and organize customer details, create a task for the Sales Executive to calculate the quotation amount, assign the task to the Sales Executive, and request approval for the prepared quotation before customer communication.";
  const plan = localPlanningEngine.plan({ instruction, answers: { "responsible-roles": "Sales Executive" } });
  const captures = plan.steps.filter((step) => step.actionType === "capture_information");
  assert.equal(captures.length, 1);
  assert.match(captures[0].inputs.informationRequested, /customer quotation request/i);
  assert.match(captures[0].inputs.informationRequested, /customer information/i);

  const task = plan.steps.find((step) => step.actionType === "create_task");
  assert.ok(task);
  assert.match(task.inputs.taskDetails, /Sales Executive/i);
  assert.doesNotMatch(task.inputs.taskDetails, /calculate/i);

  const calculation = plan.steps.find((step) => step.actionType === "generic_action" && /calculat/i.test(String(step.inputs.unresolvedRequest)));
  assert.ok(calculation, "quotation calculation must remain explicitly unresolved");
  const approval = plan.steps.find((step) => step.actionType === "request_approval");
  assert.ok(approval);
  assert.match(approval.inputs.decisionItem, /prepared quotation/i);
  assert.doesNotMatch(approval.inputs.decisionItem, /^for the$/i);
  assert.ok(plan.steps.findIndex((step) => step.id === calculation.id) < plan.steps.findIndex((step) => step.id === approval.id));
  assert.ok(plan.planning.clarifications.some((item) => item.id === "unresolved-action" && item.blocking));
});
