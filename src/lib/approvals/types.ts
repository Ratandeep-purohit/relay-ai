import type { WorkflowBusinessPolicy, WorkflowSettings, WorkflowStep } from "../workflows";

export type ApprovalRequestStatus = "pending" | "approved" | "rejected" | "stale";
export type ApprovalDecisionStatus = "pending" | "approved" | "rejected";
export type ApprovalRequirementSource = "workflow_setting" | "configured_policy" | "default_safety" | "instruction";
export type ApprovalEventType =
  | "request_created"
  | "request_created_after_invalidation"
  | "item_approved"
  | "item_rejected"
  | "request_approved"
  | "request_rejected"
  | "request_invalidated";

export interface ApprovalSnapshotStep extends Pick<WorkflowStep,
  "id" | "order" | "name" | "description" | "actionType" | "assignedRole" | "inputs" | "expectedOutput"> {
  dependsOn: string[];
  condition?: string;
}

export interface ApprovalWorkflowSnapshot {
  /** Absent on Phase 4 snapshots; newer snapshots cover planning context as well. */
  snapshotVersion?: 2;
  name: string;
  instruction: string;
  objective: string;
  settings: WorkflowSettings;
  steps: ApprovalSnapshotStep[];
  businessPolicies: WorkflowBusinessPolicy[];
  clarifications: Array<{ id: string; question: string; answer: string; reason?: string; blocking: boolean; relatedStepIds?: string[] }>;
  confirmedInformation: Array<{ questionId: string; question: string; answer: string }>;
  assumptions?: string[];
  warnings?: string[];
}

export interface ApprovalItem {
  id: string;
  requirementId: string;
  title: string;
  reason: string;
  relatedStepIds: string[];
  source: ApprovalRequirementSource;
  required: boolean;
  decisionStatus: ApprovalDecisionStatus;
  reviewerDisplayName?: string;
  reviewerComment?: string;
  decidedAt?: string;
}

export interface ApprovalAuditEvent {
  id: string;
  type: ApprovalEventType;
  timestamp: string;
  actorDisplayLabel: string;
  approvalItemId?: string;
  comment?: string;
}

export interface ApprovalRequest {
  id: string;
  workflowId: string;
  snapshotFingerprint: string;
  workflowSnapshot: ApprovalWorkflowSnapshot;
  status: ApprovalRequestStatus;
  createdAt: string;
  updatedAt: string;
  items: ApprovalItem[];
  auditEvents: ApprovalAuditEvent[];
  staleReason?: string;
}
