/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const { createApprovalRequest, createWorkflowApprovalSnapshot, decideApprovalItem, getWorkflowApprovalFingerprint, invalidateChangedApprovalRequests, reconcileApprovalRequests } = require("../src/lib/approvals/engine.ts");
const { duplicateWorkflowDraft, isWorkflow } = require("../src/lib/workflows.ts");
const { loadDrafts, persistDrafts } = require("../src/lib/workflow-storage.ts");
const { validateWorkflowPlan, DEFAULT_VALIDATION_POLICY } = require("../src/lib/validation/engine.ts");

function step(overrides = {}) {
  return { id: "approval-step", order: 1, name: "Review request", description: "Review customer request", actionType: "request_approval", assignedRole: "Manager", inputs: { decisionItem: "Customer request" }, expectedOutput: "Review decision recorded locally", status: "pending", dependsOn: [], ...overrides };
}

function workflow(steps = [step()], overrides = {}) {
  return { id: "workflow-1", name: "Customer request review", instruction: "Review the customer request", objective: "Decide whether the request can proceed", status: "draft", steps, settings: { priority: "normal", approvalRequired: false, retryLimit: 1 }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...overrides };
}

function validation(plan) {
  return validateWorkflowPlan(plan, { ...DEFAULT_VALIDATION_POLICY, businessRules: plan.businessPolicies ?? [] });
}

function requestFor(plan, options = {}) {
  return createApprovalRequest(plan, validation(plan), { timestamp: "2026-02-01T12:00:00.000Z", ...options });
}

function memoryStorage() {
  return { value: null, getItem() { return this.value; }, setItem(_key, value) { this.value = value; } };
}

test("creates a review request with the current workflow snapshot and explicit required and optional items", () => {
  const approval = step();
  const update = { id: "update-step", order: 2, name: "Update quotation", description: "Prepare a sensitive record update", actionType: "update_record", assignedRole: "Sales team", inputs: { record: "Quotation", requestedChanges: "Discount" }, expectedOutput: "Proposed update", status: "pending", dependsOn: [approval.id] };
  const plan = workflow([approval, update]);
  const result = requestFor(plan, { id: "request-1" });
  assert.equal(result.error, undefined);
  assert.equal(result.request.status, "pending");
  assert.equal(result.request.workflowId, plan.id);
  assert.equal(result.request.snapshotFingerprint, getWorkflowApprovalFingerprint(plan));
  assert.deepEqual(result.request.workflowSnapshot.steps.map((item) => item.id), [approval.id, update.id]);
  assert.equal(result.request.items.some((item) => item.required), true);
  assert.equal(result.request.items.some((item) => !item.required), true);
  assert.equal(result.request.auditEvents[0].type, "request_created");
});

test("prevents review requests when blocking validation errors exist", () => {
  const plan = workflow([step({ inputs: {} })]);
  const result = requestFor(plan);
  assert.match(result.error, /blocking validation errors/);
  assert.equal(result.request, undefined);
});

test("creates an explicitly optional review when no approval requirement exists", () => {
  const plan = workflow([{ ...step(), id: "capture", actionType: "capture_information", assignedRole: "Sales", inputs: { informationRequested: "Contact details" } }]);
  const result = requestFor(plan);
  assert.equal(result.error, undefined);
  assert.equal(result.request.items.length, 1);
  assert.equal(result.request.items[0].required, false);
  assert.match(result.request.items[0].reason, /optional human review/);
});

test("prevents duplicate pending or approved requests for the same exact workflow version", () => {
  const plan = workflow();
  const first = requestFor(plan, { id: "request-1" }).request;
  assert.match(requestFor({ ...plan, approvalRequests: [first] }).error, /already exists/);
  const approved = decideApprovalItem(plan, first, first.items[0].id, "approved", "Reviewer One", "", "2026-02-01T12:01:00.000Z").request;
  assert.match(requestFor({ ...plan, approvalRequests: [approved] }).error, /already exists/);
  assert.match(requestFor({ ...plan, instruction: "Changed instruction", approvalRequests: [first] }, { id: "request-1" }).error, /IDs must be unique/);
});

test("requires a reviewer display name and a rejection reason", () => {
  const plan = workflow(); const request = requestFor(plan).request; const item = request.items[0];
  assert.match(decideApprovalItem(plan, request, item.id, "approved", "  ", "").error, /display name/);
  assert.match(decideApprovalItem(plan, request, item.id, "rejected", "Reviewer", "  ", "2026-02-01T12:02:00.000Z").error, /reason/);
});

test("records approval decisions, blocks duplicates, and completes only after every required item is approved", () => {
  const first = step();
  const second = step({ id: "approval-step-2", order: 2, name: "Finance review", assignedRole: "Finance team", inputs: { decisionItem: "Financial request" } });
  const optional = step({ id: "record-update", order: 3, actionType: "update_record", name: "Update quotation", description: "Prepare financial change", assignedRole: "Sales team", inputs: { record: "Quotation", requestedChanges: "Discount" }, dependsOn: [second.id] });
  const plan = workflow([first, second, optional]);
  const request = requestFor(plan).request;
  const required = request.items.filter((item) => item.required);
  const optionalItem = request.items.find((item) => !item.required);
  assert.equal(required.length, 2);
  let next = decideApprovalItem(plan, request, required[0].id, "approved", "Reviewer", "Checked first item", "2026-02-01T12:01:00.000Z").request;
  assert.equal(next.status, "pending");
  assert.match(decideApprovalItem(plan, next, required[0].id, "approved", "Reviewer", "Duplicate").error, /already has/);
  next = decideApprovalItem(plan, next, required[1].id, "approved", "Second reviewer", "Checked second item", "2026-02-01T12:02:00.000Z").request;
  assert.equal(next.status, "approved");
  assert.equal(next.items.find((item) => item.id === optionalItem.id).decisionStatus, "pending");
  assert.equal(next.auditEvents.at(-1).type, "request_approved");
});

test("a required rejection rejects the request and preserves the reviewer's explanation", () => {
  const plan = workflow(); const request = requestFor(plan).request; const item = request.items[0];
  const result = decideApprovalItem(plan, request, item.id, "rejected", "Reviewer Name", "The request exceeds the approved limit.", "2026-02-01T12:03:00.000Z");
  assert.equal(result.request.status, "rejected");
  assert.equal(result.request.items[0].reviewerDisplayName, "Reviewer Name");
  assert.equal(result.request.items[0].reviewerComment, "The request exceeds the approved limit.");
  assert.equal(result.request.items[0].decidedAt, "2026-02-01T12:03:00.000Z");
  assert.ok(result.request.auditEvents.some((event) => event.type === "request_rejected"));
  assert.match(decideApprovalItem(plan, result.request, item.id, "approved", "Reviewer", "Second try").error, /pending review/);
});

test("optional-only review completes without making an optional rejection a required rejection", () => {
  const plan = workflow([{ ...step(), id: "capture", actionType: "capture_information", assignedRole: "Sales", inputs: { informationRequested: "Contact details" } }]);
  const request = requestFor(plan).request;
  const result = decideApprovalItem(plan, request, request.items[0].id, "rejected", "Reviewer", "No mandatory approval applies.", "2026-02-01T12:04:00.000Z");
  assert.equal(result.request.status, "approved");
  assert.equal(result.request.items[0].decisionStatus, "rejected");
  assert.match(result.request.auditEvents.at(-1).comment, /no mandatory approval/);
});

test("material edits stale submitted and approved requests but preserve decisions and audit history", () => {
  const plan = workflow(); const request = requestFor(plan).request;
  const approved = decideApprovalItem(plan, request, request.items[0].id, "approved", "Reviewer", "Approved", "2026-02-01T12:05:00.000Z").request;
  const changed = { ...plan, instruction: "Updated instruction", approvalRequests: [approved] };
  const result = invalidateChangedApprovalRequests(changed, "2026-02-01T12:06:00.000Z");
  assert.equal(result.approvalRequests[0].status, "stale");
  assert.equal(result.approvalRequests[0].items[0].decisionStatus, "approved");
  assert.ok(result.approvalRequests[0].auditEvents.some((event) => event.type === "request_invalidated"));
  assert.match(result.approvalRequests[0].staleReason, /changed after/);
});

test("all material workflow fields invalidate approval, while timestamps and UI lifecycle flags do not", () => {
  const base = workflow([{ ...step(), actionType: "capture_information", assignedRole: "Sales", inputs: { informationRequested: "Customer details" } }]);
  const cases = [
    (plan) => ({ ...plan, instruction: "Changed instruction" }),
    (plan) => ({ ...plan, name: "Changed name" }),
    (plan) => ({ ...plan, objective: "Changed objective" }),
    (plan) => ({ ...plan, steps: [...plan.steps, { ...plan.steps[0], id: "new-step", order: 2 }] }),
    (plan) => ({ ...plan, steps: [] }),
    (plan) => ({ ...plan, steps: [{ ...plan.steps[0], description: "Changed description" }] }),
    (plan) => ({ ...plan, steps: [{ ...plan.steps[0], actionType: "create_task", inputs: { taskDetails: "Work item" } }] }),
    (plan) => ({ ...plan, steps: [{ ...plan.steps[0], inputs: { informationRequested: "Changed input" } }] }),
    (plan) => ({ ...plan, steps: [{ ...plan.steps[0], assignedRole: "Support team" }] }),
    (plan) => ({ ...plan, steps: [{ ...plan.steps[0], dependsOn: ["another-step"] }] }),
    (plan) => ({ ...plan, businessPolicies: [{ id: "p", name: "P", description: "Policy", actionType: "update_record", inputKey: "amount", operator: "greater_than", threshold: 5, outcome: "block", enabled: true }] }),
    (plan) => ({ ...plan, settings: { ...plan.settings, approvalRequired: true } }),
    (plan) => ({ ...plan, planning: { engine: "local_rules_v1", objective: "Objective", confidence: "medium", confidenceExplanation: "Rules", assumptions: [], warnings: [], confirmedInformation: [], clarifications: [{ id: "q", question: "Who?", reason: "Need a role", blocking: true, relatedStepIds: ["approval-step"], answer: "Changed answer" }] } }),
  ];
  for (const change of cases) {
    const request = requestFor(base).request;
    const edited = change({ ...base, approvalRequests: [request] });
    assert.equal(invalidateChangedApprovalRequests(edited).approvalRequests[0].status, "stale");
  }
  const request = requestFor(base).request;
  const cosmetic = { ...base, updatedAt: "2026-03-02T00:00:00.000Z", status: "draft", approvalRequests: [request] };
  assert.equal(invalidateChangedApprovalRequests(cosmetic).approvalRequests[0].status, "pending");
  assert.equal(getWorkflowApprovalFingerprint(base), getWorkflowApprovalFingerprint(cosmetic));
});

test("decision is rejected and the request becomes stale if a material edit bypassed the Builder", () => {
  const plan = workflow(); const request = requestFor(plan).request;
  const changed = { ...plan, instruction: "Changed outside the normal editor" };
  const result = decideApprovalItem(changed, request, request.items[0].id, "approved", "Reviewer", "", "2026-02-01T12:07:00.000Z");
  assert.match(result.error, /changed after this review/);
  assert.equal(result.request.status, "stale");
  assert.equal(result.request.items[0].decisionStatus, "pending");
});

test("new review after invalidation is separately audited and reconciliation marks mismatched persisted records stale", () => {
  const original = workflow(); const request = requestFor(original).request;
  const changed = invalidateChangedApprovalRequests({ ...original, instruction: "New version", approvalRequests: [request] }, "2026-02-01T12:08:00.000Z");
  const newRequest = requestFor(changed, { id: "request-2" }).request;
  assert.equal(newRequest.auditEvents[0].type, "request_created_after_invalidation");
  const notReconciled = { ...changed, approvalRequests: [{ ...request, status: "pending" }] };
  assert.equal(reconcileApprovalRequests(notReconciled, "2026-02-01T12:09:00.000Z").approvalRequests[0].status, "stale");
});

test("review snapshots are detached copies and ignore object key order", () => {
  const plan = workflow([{ ...step(), actionType: "capture_information", assignedRole: "Sales", inputs: { nested: { first: 1, second: 2 } } }]);
  const snapshot = createWorkflowApprovalSnapshot(plan);
  const fingerprint = getWorkflowApprovalFingerprint(plan);
  plan.steps[0].inputs.nested.first = 42;
  assert.equal(snapshot.steps[0].inputs.nested.first, 1);
  const reordered = workflow([{ ...step(), actionType: "capture_information", assignedRole: "Sales", inputs: { nested: { second: 2, first: 1 } } }]);
  assert.equal(getWorkflowApprovalFingerprint(reordered), fingerprint);
});

test("approval records persist, survive legacy loading, and malformed records are preserved", () => {
  const storage = memoryStorage();
  const plan = workflow(); const request = requestFor(plan).request;
  const historical = {
    ...request, id: "request-historical", status: "stale", staleReason: "Superseded by a later review.",
    items: request.items.map((item) => ({ ...item, id: `${item.id}-historical` })),
    auditEvents: request.auditEvents.map((event) => ({ ...event, id: `${event.id}-historical` })),
  };
  plan.approvalRequests = [historical, request];
  persistDrafts([plan], storage);
  assert.deepEqual(loadDrafts(storage).drafts[0].approvalRequests, [historical, request]);
  const legacy = { ...workflow(), id: "legacy-workflow" }; delete legacy.approvalRequests;
  persistDrafts([plan, legacy], storage);
  assert.equal(loadDrafts(storage).drafts.length, 2);

  const malformed = { ...plan, id: "malformed", approvalRequests: [{ ...request, status: "unknown" }] };
  storage.value = JSON.stringify([malformed]);
  const recovery = loadDrafts(storage);
  assert.equal(recovery.drafts.length, 0);
  assert.equal(recovery.preservedEntries.length, 1);
  persistDrafts([legacy], storage);
  assert.equal(JSON.parse(storage.value).length, 2);
});

test("duplicated drafts get independent approval metadata and no inherited approval", () => {
  const plan = workflow(); plan.approvalRequests = [requestFor(plan).request];
  const duplicate = duplicateWorkflowDraft(plan, "2026-02-02T00:00:00.000Z");
  assert.notEqual(duplicate.id, plan.id);
  assert.deepEqual(duplicate.approvalRequests, []);
  assert.equal(duplicate.steps[0].id === plan.steps[0].id, false);
});

test("approval snapshot covers clarification context, related steps, assumptions, and warnings", () => {
  const plan = workflow([step("one", 1)], {
    planning: {
      engine: "local_rules_v1", objective: "Review request", confidence: "medium", confidenceExplanation: "Rule match.",
      assumptions: ["A local draft assumption"], warnings: ["A local planner warning"],
      clarifications: [{ id: "q1", question: "Who owns this?", reason: "The instruction did not identify an owner.", blocking: true, relatedStepIds: ["one"] }],
      confirmedInformation: [],
    },
  });
  const original = getWorkflowApprovalFingerprint(plan);
  assert.notEqual(getWorkflowApprovalFingerprint({ ...plan, planning: { ...plan.planning, assumptions: ["Changed assumption"] } }), original);
  assert.notEqual(getWorkflowApprovalFingerprint({ ...plan, planning: { ...plan.planning, warnings: ["Changed warning"] } }), original);
  assert.notEqual(getWorkflowApprovalFingerprint({ ...plan, planning: { ...plan.planning, clarifications: [{ ...plan.planning.clarifications[0], reason: "Changed reason" }] } }), original);
  assert.notEqual(getWorkflowApprovalFingerprint({ ...plan, planning: { ...plan.planning, clarifications: [{ ...plan.planning.clarifications[0], relatedStepIds: [] }] } }), original);
});

test("legacy Phase 4 snapshots remain loadable and are marked stale against the richer snapshot", () => {
  const plan = workflow();
  const current = createWorkflowApprovalSnapshot(plan);
  const legacySnapshot = Object.fromEntries(Object.entries(current)
    .filter(([key]) => !["snapshotVersion", "assumptions", "warnings"].includes(key)));
  legacySnapshot.clarifications = legacySnapshot.clarifications.map(({ id, question, answer, blocking }) => ({ id, question, answer, blocking }));
  const stable = (value) => JSON.stringify((function sort(item) {
    if (Array.isArray(item)) return item.map(sort);
    if (item && typeof item === "object") return Object.fromEntries(Object.keys(item).sort().map((key) => [key, sort(item[key])]));
    return item;
  })(value));
  const legacyRequest = {
    id: "legacy-request", workflowId: plan.id, snapshotFingerprint: stable(legacySnapshot), workflowSnapshot: legacySnapshot,
    status: "approved", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    items: [{ id: "legacy-item", requirementId: "legacy", title: "Review", reason: "Legacy review", relatedStepIds: [], source: "default_safety", required: false, decisionStatus: "approved" }],
    auditEvents: [{ id: "legacy-event", type: "request_created", timestamp: "2026-01-01T00:00:00.000Z", actorDisplayLabel: "Workflow owner" }],
  };
  const legacyPlan = { ...plan, approvalRequests: [legacyRequest] };
  assert.equal(isWorkflow(legacyPlan), true);
  const recovered = reconcileApprovalRequests(legacyPlan, "2026-02-01T00:00:00.000Z");
  assert.equal(recovered.approvalRequests[0].status, "stale");
  assert.match(recovered.approvalRequests[0].staleReason, /changed/);
  assert.equal(recovered.approvalRequests[0].items[0].decisionStatus, "approved");
});
