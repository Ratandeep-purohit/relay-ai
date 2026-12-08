/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { validateWorkflowPlan, DEFAULT_VALIDATION_POLICY } = require("../src/lib/validation/engine.ts");
const { WORKFLOW_STORAGE_KEY } = require("../src/lib/workflows.ts");
const { deleteBusinessPolicy, saveBusinessPolicy, setBusinessPolicyEnabled, validateBusinessPolicies } = require("../src/lib/validation/policy-config.ts");
const { loadDrafts, persistDrafts } = require("../src/lib/workflow-storage.ts");

function workflow(steps = [step()]) {
  return {
    id: "workflow-1", name: "Review request", instruction: "Collect customer information",
    status: "draft", createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-01T00:00:00.000Z",
    settings: { priority: "normal", approvalRequired: false, retryLimit: 1 }, steps,
  };
}

function step(overrides = {}) {
  return {
    id: "step-1", order: 1, name: "Collect customer details", description: "Collect contact information",
    actionType: "capture_information", assignedRole: "Sales team", roleSource: "user",
    inputs: { informationRequested: "name, email, and phone" }, expectedOutput: "Customer details captured",
    status: "pending", ...overrides,
  };
}

function finding(result, ruleId) { return result.findings.find((item) => item.ruleId === ruleId); }
function validate(plan, policy = DEFAULT_VALIDATION_POLICY) { return validateWorkflowPlan(plan, policy); }

test("a complete local workflow passes structural and required-input validation", () => {
  assert.equal(validate(workflow()).status, "ready_for_review");
});

test("empty workflows and malformed workflow objects are blocked safely", () => {
  assert.equal(validate(workflow([])).status, "blocked");
  assert.equal(finding(validate({}), "workflow.malformed").severity, "error");
});

test("invalid dependency references and cycles are reported", () => {
  const first = step({ dependsOn: ["missing"] });
  assert.equal(validate(workflow([first])).findings.some((item) => item.category === "dependencies"), true);
  const a = step({ dependsOn: ["step-2"] });
  const b = step({ id: "step-2", order: 2, name: "Create task", actionType: "create_task", inputs: { taskDetails: "Call customer" }, dependsOn: ["step-1"] });
  assert.equal(validate(workflow([a, b])).findings.some((item) => item.category === "dependencies"), true);
});

test("unsupported action types stay unsupported", () => {
  const result = validate(workflow([step({ actionType: "send_money" })]));
  assert.ok(result.findings.some((item) => item.explanation.includes("unsupported action type")));
});

test("required inputs reject missing, empty, and whitespace values but accept meaningful values", () => {
  for (const value of [undefined, "", "   "]) {
    const inputs = value === undefined ? {} : { informationRequested: value };
    assert.ok(finding(validate(workflow([step({ inputs })])), "required_input.missing"));
  }
  assert.equal(finding(validate(workflow([step({ inputs: { informationRequested: "email address" } })])), "required_input.missing"), undefined);
});

test("optional empty values do not create errors", () => {
  const result = validate(workflow([step({ inputs: { informationRequested: "contact details", optionalNotes: "   " } })]));
  assert.equal(result.status, "ready_for_review");
});

test("unanswered blocking clarifications remain blockers; optional questions are informational", () => {
  const plan = workflow();
  plan.planning = { engine: "local_rules_v1", objective: "Collect details", confidence: "medium", confidenceExplanation: "Rule match", assumptions: [], warnings: [], confirmedInformation: [], clarifications: [
    { id: "q1", question: "Which owner?", reason: "Assignment needs an owner", blocking: true, relatedStepIds: ["step-1"] },
    { id: "q2", question: "Any timing preference?", reason: "Optional detail", blocking: false, relatedStepIds: ["step-1"] },
  ] };
  const result = validate(plan);
  assert.ok(finding(result, "clarification.blocking.unanswered"));
  assert.equal(finding(result, "clarification.optional.open").severity, "info");
});

test("named roles are descriptive, while unresolved required ownership blocks", () => {
  const named = validate(workflow());
  assert.ok(finding(named, "role.descriptive_only"));
  assert.equal(named.findings.some((item) => /authorized|permission verified/i.test(item.explanation)), false);
  const unresolved = validate(workflow([step({ actionType: "assign_owner", assignedRole: "Unassigned", roleSource: "missing", inputs: { workItem: "Customer request" } })]));
  assert.ok(finding(unresolved, "role.assignment.missing"));
});

test("approval steps without an approver are flagged", () => {
  const result = validate(workflow([step({ actionType: "request_approval", assignedRole: "", inputs: { decisionItem: "Discount exception" } })]));
  assert.ok(result.findings.some((item) => item.category === "roles" && item.relatedStepIds.includes("step-1")));
});

function thresholdPolicy(threshold = 10) {
  return { ...DEFAULT_VALIDATION_POLICY, businessRules: [{ id: "discount-cap", name: "Discount limit", description: "Discounts above the configured limit need manager approval.", actionType: "update_record", inputKey: "discountPercent", operator: "greater_than", threshold, outcome: "require_approval" }] };
}
function financialStep(value = 8) {
  return step({ actionType: "update_record", name: "Update discount", description: "Update the financial discount on the quotation", inputs: { record: "Quotation", requestedChanges: "Apply discount", discountPercent: value } });
}

function businessPolicy(overrides = {}) {
  return { id: "discount-cap", name: "Discount limit", description: "Require review for discounts above the local limit.", actionType: "update_record", inputKey: "discountPercent", operator: "greater_than", threshold: 10, outcome: "require_approval", enabled: true, ...overrides };
}

test("policy configuration helpers create, edit, delete, and toggle rules", () => {
  const created = saveBusinessPolicy([], businessPolicy());
  assert.equal(created.errors.length, 0);
  const edited = saveBusinessPolicy(created.policies, businessPolicy({ name: "Updated discount limit", threshold: 12 }), "discount-cap");
  assert.equal(edited.policies[0].name, "Updated discount limit");
  assert.equal(edited.policies[0].threshold, 12);
  const disabled = setBusinessPolicyEnabled(edited.policies, "discount-cap", false);
  assert.equal(disabled[0].enabled, false);
  assert.deepEqual(deleteBusinessPolicy(disabled, "discount-cap"), []);
});

test("invalid policy fields, thresholds, outcomes, and duplicate IDs are rejected", () => {
  for (const threshold of [NaN, Infinity, -Infinity]) {
    assert.ok(validateBusinessPolicies([businessPolicy({ threshold })]).some((error) => error.includes("finite numeric threshold")));
  }
  const invalid = businessPolicy({ name: " ", description: "", inputKey: "bad key", actionType: "generic_action", outcome: "notify" });
  assert.ok(validateBusinessPolicies([invalid]).length >= 5);
  assert.ok(validateBusinessPolicies([businessPolicy(), businessPolicy()]).some((error) => error.includes("duplicated")));
  assert.ok(saveBusinessPolicy([businessPolicy()], businessPolicy()).errors.some((error) => error.includes("already in use")));
});

test("disabled business policies are preserved but ignored by readiness evaluation", () => {
  const plan = workflow([financialStep(15)]);
  plan.businessPolicies = [businessPolicy({ enabled: false })];
  const result = validate(plan, { ...DEFAULT_VALIDATION_POLICY, businessRules: plan.businessPolicies });
  assert.equal(finding(result, "approval.required_step.missing"), undefined);
  assert.equal(plan.businessPolicies[0].enabled, false);
});

test("enabled custom policies affect readiness and multiple rules are all evaluated", () => {
  const plan = workflow([financialStep(15)]);
  plan.businessPolicies = [businessPolicy(), businessPolicy({ id: "hard-cap", name: "Hard cap", threshold: 14, outcome: "block" })];
  const result = validate(plan, { ...DEFAULT_VALIDATION_POLICY, businessRules: plan.businessPolicies });
  assert.ok(finding(result, "approval.required_step.missing"));
  assert.ok(finding(result, "business_policy.threshold.exceeded"));
});

test("custom policies persist through draft save and load and are retained when duplicated", () => {
  const storage = { value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
  const plan = workflow(); plan.businessPolicies = [businessPolicy()];
  persistDrafts([plan], storage);
  const loaded = loadDrafts(storage).drafts[0];
  assert.deepEqual(loaded.businessPolicies, plan.businessPolicies);
  const copy = { ...loaded, id: "workflow-copy", name: "Review request copy", businessPolicies: loaded.businessPolicies.map((policy) => ({ ...policy })) };
  persistDrafts([loaded, copy], storage);
  const duplicated = loadDrafts(storage).drafts.find((draft) => draft.id === "workflow-copy");
  assert.deepEqual(duplicated.businessPolicies, plan.businessPolicies);
});

test("malformed saved policies are preserved and never silently overwritten", () => {
  const storage = { value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
  const malformed = workflow(); malformed.businessPolicies = [businessPolicy({ threshold: null })];
  storage.value = JSON.stringify([malformed]);
  const result = loadDrafts(storage);
  assert.equal(result.drafts.length, 0);
  assert.equal(result.preservedEntries.length, 1);
  assert.match(result.issue, /invalid stored item/);
  persistDrafts([workflow()], storage);
  assert.equal(JSON.parse(storage.value).length, 2);
  assert.equal(JSON.parse(storage.value)[1].businessPolicies[0].threshold, null);
});

test("configured threshold policies report satisfied and violated cases", () => {
  assert.ok(finding(validate(workflow([financialStep()]), thresholdPolicy()), "business_policy.threshold.satisfied"));
  const result = validate(workflow([financialStep(15)]), thresholdPolicy());
  assert.ok(finding(result, "approval.required_step.missing"));
  assert.equal(result.status, "blocked");
});

test("a configured approval requirement is satisfied only by a preceding dependency step", () => {
  const approval = step({ id: "approval", order: 1, name: "Manager approval", actionType: "request_approval", assignedRole: "Manager", inputs: { decisionItem: "Discount exception" } });
  const change = financialStep(15); change.id = "change"; change.order = 2; change.dependsOn = ["approval"];
  const result = validate(workflow([approval, change]), thresholdPolicy());
  assert.ok(finding(result, "approval.required_step.present"));
  assert.equal(finding(result, "approval.required_step.missing"), undefined);
  assert.equal(result.approvalRequirements.some((item) => item.approvalStepId === "approval"), true);
});

test("missing thresholds and values are explicit policy errors", () => {
  const unconfiguredThreshold = thresholdPolicy(); delete unconfiguredThreshold.businessRules[0].threshold;
  assert.ok(finding(validate(workflow([financialStep()]), unconfiguredThreshold), "business_policy.threshold.missing"));
  const incomplete = financialStep(); delete incomplete.inputs.discountPercent;
  assert.ok(finding(validate(workflow([incomplete]), thresholdPolicy()), "business_policy.input.missing"));
});

test("multiple configured business rules produce separate findings", () => {
  const policy = { ...thresholdPolicy(), businessRules: [
    ...thresholdPolicy().businessRules,
    { ...thresholdPolicy().businessRules[0], id: "financial-cap", name: "Financial cap", inputKey: "discountPercent", threshold: 5, outcome: "block" },
    { ...thresholdPolicy().businessRules[0], id: "missing-cap", name: "Missing cap", inputKey: "missingFinancialField", threshold: 5, outcome: "block" },
  ] };
  const update = financialStep(15); update.inputs.financialChange = 10;
  const result = validate(workflow([update]), policy);
  assert.ok(result.findings.some((item) => item.ruleId === "business_policy.threshold.exceeded"));
  assert.ok(result.findings.some((item) => item.ruleId === "business_policy.input.missing"));
});

test("sensitive changes without a configured rule are disclosed without invented thresholds", () => {
  const result = validate(workflow([financialStep(15)]));
  assert.ok(finding(result, "business_policy.not_configured"));
  assert.ok(result.approvalRequirements.some((item) => item.source === "default_safety" && item.kind === "recommended"));
});

test("ordinary actions need no approval; explicit workflow setting is represented without execution", () => {
  const ordinary = validate(workflow());
  assert.equal(ordinary.approvalRequirements.length, 0);
  const plan = workflow(); plan.settings.approvalRequired = true;
  const result = validate(plan);
  assert.ok(result.approvalRequirements.some((item) => item.source === "workflow_setting"));
  assert.equal(result.findings.some((item) => item.ruleId === "approval.workflow_setting"), true);
});

test("legacy Phase 1 draft shape remains valid without planning metadata", () => {
  const legacy = workflow();
  assert.equal(validate(legacy).status, "ready_for_review");
  assert.equal(WORKFLOW_STORAGE_KEY, "relay-ai.workflow-drafts.v1");
});

test("clarification references to deleted steps are detected without removing other confirmations", () => {
  const plan = workflow();
  plan.planning = { engine: "local_rules_v1", objective: "Collect details", confidence: "medium", confidenceExplanation: "Rule match", assumptions: [], warnings: [],
    confirmedInformation: [{ questionId: "q", question: "Who?", answer: "Sales team" }],
    clarifications: [{ id: "q", question: "Who?", reason: "Owner", blocking: false, relatedStepIds: ["deleted-step"] }],
  };
  const result = validate(plan);
  assert.ok(finding(result, "clarification.step_reference.invalid"));
  assert.equal(plan.planning.confirmedInformation[0].answer, "Sales team");
});

test("validation results remain deterministic for unchanged user-edited workflows", () => {
  const plan = workflow([step({ name: "User-edited capture step", description: "Keep supplied contact details", userEdited: true })]);
  assert.deepEqual(validate(plan), validate(plan));
  assert.equal(plan.steps[0].name, "User-edited capture step");
});
