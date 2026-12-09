import { createId, type WorkflowPlan } from "../workflows";
import type { ValidationResult } from "../validation/types";
import type { ApprovalAuditEvent, ApprovalItem, ApprovalRequest, ApprovalWorkflowSnapshot } from "./types";

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue((value as Record<string, unknown>)[key])]));
  }
  return value;
}

function stableSerialize(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function createWorkflowApprovalSnapshot(workflow: WorkflowPlan): ApprovalWorkflowSnapshot {
  const snapshot: ApprovalWorkflowSnapshot = {
    snapshotVersion: 2,
    name: workflow.name,
    instruction: workflow.instruction,
    objective: workflow.objective ?? workflow.planning?.objective ?? "",
    settings: { ...workflow.settings },
    steps: workflow.steps.map((step) => ({
      id: step.id,
      order: step.order,
      name: step.name,
      description: step.description,
      actionType: step.actionType,
      assignedRole: step.assignedRole,
      inputs: step.inputs,
      expectedOutput: step.expectedOutput,
      dependsOn: [...(step.dependsOn ?? [])].sort(),
      ...(step.condition !== undefined ? { condition: step.condition } : {}),
    })),
    businessPolicies: (workflow.businessPolicies ?? []).map((policy) => ({ ...policy })).sort((left, right) => left.id.localeCompare(right.id)),
    clarifications: (workflow.planning?.clarifications ?? []).map((item) => ({
      id: item.id, question: item.question, answer: item.answer ?? "", reason: item.reason,
      blocking: item.blocking, relatedStepIds: [...item.relatedStepIds].sort(),
    })).sort((left, right) => left.id.localeCompare(right.id)),
    confirmedInformation: (workflow.planning?.confirmedInformation ?? []).map((item) => ({ ...item }))
      .sort((left, right) => left.questionId.localeCompare(right.questionId)),
    assumptions: [...(workflow.planning?.assumptions ?? [])],
    warnings: [...(workflow.planning?.warnings ?? [])],
  };
  return JSON.parse(stableSerialize(snapshot)) as ApprovalWorkflowSnapshot;
}

export function getWorkflowApprovalFingerprint(workflow: WorkflowPlan): string {
  // The canonical snapshot itself is used as the fingerprint, avoiding hash collisions.
  return stableSerialize(createWorkflowApprovalSnapshot(workflow));
}

function event(type: ApprovalAuditEvent["type"], timestamp: string, actorDisplayLabel: string, comment?: string, approvalItemId?: string): ApprovalAuditEvent {
  return {
    id: createId(), type, timestamp, actorDisplayLabel,
    ...(approvalItemId ? { approvalItemId } : {}), ...(comment ? { comment } : {}),
  };
}

export function createApprovalRequest(
  workflow: WorkflowPlan,
  validation: ValidationResult,
  options: { timestamp?: string; id?: string } = {},
): { request?: ApprovalRequest; error?: string } {
  if (validation.findings.some((finding) => finding.blocksReadiness)) return { error: "Resolve blocking validation errors before requesting review." };
  const workflowSnapshot = createWorkflowApprovalSnapshot(workflow);
  const snapshotFingerprint = stableSerialize(workflowSnapshot);
  const priorRequests = workflow.approvalRequests ?? [];
  const requestId = options.id ?? createId();
  if (priorRequests.some((request) => request.id === requestId)) return { error: "Approval request IDs must be unique within this workflow." };
  if (priorRequests.some((request) => request.snapshotFingerprint === snapshotFingerprint && (request.status === "pending" || request.status === "approved"))) {
    return { error: "A pending or approved review already exists for this exact workflow version." };
  }

  const timestamp = options.timestamp ?? new Date().toISOString();
  const requirements = validation.approvalRequirements;
  const items: ApprovalItem[] = requirements.length
    ? requirements.map((requirement) => ({
      id: createId(), requirementId: requirement.id, title: requirement.title, reason: requirement.reason,
      relatedStepIds: [...requirement.relatedStepIds], source: requirement.source,
      required: requirement.kind === "required", decisionStatus: "pending",
    }))
    : [{
      id: createId(), requirementId: "optional-review", title: "Optional workflow review",
      reason: "No approval requirement applies. This request is an optional human review and does not make approval mandatory for the workflow.",
      relatedStepIds: [], source: "default_safety", required: false, decisionStatus: "pending",
    }];
  const hasInvalidatedHistory = priorRequests.some((request) => request.status === "stale");
  const auditEvents = [event(
    hasInvalidatedHistory ? "request_created_after_invalidation" : "request_created",
    timestamp,
    "Workflow owner",
    hasInvalidatedHistory ? "A new review was opened after an earlier request became stale." : "A review request was created for this workflow version.",
  )];

  return {
    request: {
      id: requestId, workflowId: workflow.id, snapshotFingerprint, workflowSnapshot, status: "pending",
      createdAt: timestamp, updatedAt: timestamp, items, auditEvents,
    },
  };
}

export function decideApprovalItem(
  workflow: WorkflowPlan,
  request: ApprovalRequest,
  itemId: string,
  decision: "approved" | "rejected",
  reviewerDisplayName: string,
  reviewerComment: string,
  timestamp = new Date().toISOString(),
): { request?: ApprovalRequest; error?: string } {
  const reviewer = reviewerDisplayName.trim();
  const comment = reviewerComment.trim();
  if (request.status !== "pending") return { error: "Only a pending review request can accept a decision." };
  if (request.workflowId !== workflow.id || request.snapshotFingerprint !== getWorkflowApprovalFingerprint(workflow)) {
    const staleReason = "The workflow changed after this review was opened. Reopen a review request for the current version.";
    const invalidated: ApprovalRequest = {
      ...request, status: "stale", staleReason, updatedAt: timestamp,
      auditEvents: [...request.auditEvents, event("request_invalidated", timestamp, "Workflow owner", staleReason)],
    };
    return { request: invalidated, error: staleReason };
  }
  if (!reviewer) return { error: "Enter the reviewer's display name." };
  if (decision === "rejected" && !comment) return { error: "Add a reason before rejecting this item." };
  const item = request.items.find((candidate) => candidate.id === itemId);
  if (!item) return { error: "This approval item no longer exists." };
  if (item.decisionStatus !== "pending") return { error: "This approval item already has a recorded decision." };

  const items = request.items.map((candidate) => candidate.id === itemId ? {
    ...candidate, decisionStatus: decision, reviewerDisplayName: reviewer,
    ...(comment ? { reviewerComment: comment } : {}), decidedAt: timestamp,
  } : candidate);
  const required = items.filter((candidate) => candidate.required);
  let status: ApprovalRequest["status"] = "pending";
  if (required.some((candidate) => candidate.decisionStatus === "rejected")) status = "rejected";
  else if (required.length > 0 && required.every((candidate) => candidate.decisionStatus === "approved")) status = "approved";
  else if (required.length === 0 && items.every((candidate) => candidate.decisionStatus !== "pending")) status = "approved";

  const auditEvents = [...request.auditEvents, event(decision === "approved" ? "item_approved" : "item_rejected", timestamp, reviewer, comment || undefined, itemId)];
  if (status === "approved") {
    auditEvents.push(event("request_approved", timestamp, reviewer,
      required.length ? "All required approval items were approved." : "Optional review is complete; no mandatory approval requirement applied."));
  }
  if (status === "rejected") {
    auditEvents.push(event("request_rejected", timestamp, reviewer, "A required approval item was rejected.", itemId));
  }
  return { request: { ...request, items, status, updatedAt: timestamp, auditEvents } };
}

export function invalidateChangedApprovalRequests(workflow: WorkflowPlan, timestamp = new Date().toISOString()): WorkflowPlan {
  const requests = workflow.approvalRequests ?? [];
  if (requests.length === 0) return workflow;
  const fingerprint = getWorkflowApprovalFingerprint(workflow);
  let changed = false;
  const approvalRequests = requests.map((request) => {
    if (request.status === "stale" || request.snapshotFingerprint === fingerprint) return request;
    changed = true;
    const staleReason = "The workflow or its policy configuration changed after this review request was created. Recorded decisions remain in history and no longer apply.";
    return {
      ...request, status: "stale" as const, updatedAt: timestamp, staleReason,
      auditEvents: [...request.auditEvents, {
        id: `${request.id}:invalidated`, type: "request_invalidated" as const, timestamp,
        actorDisplayLabel: "Workflow owner", comment: staleReason,
      }],
    };
  });
  return changed ? { ...workflow, approvalRequests } : workflow;
}

export function reconcileApprovalRequests(workflow: WorkflowPlan, timestamp = new Date().toISOString()): WorkflowPlan {
  return invalidateChangedApprovalRequests(workflow, timestamp);
}
