import type { WorkflowPlan } from "../workflows";
import type { ValidationResult } from "../validation/types";
import type { ApprovalRequest } from "../approvals/types";
import type { ExecutionSnapshotStep, ExecutionWorkflowSnapshot } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function stableSerializeExecutionSnapshot(snapshot: ExecutionWorkflowSnapshot): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (isRecord(value)) return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sort(value[key])]));
    return value;
  };
  return JSON.stringify(sort(snapshot));
}

/** Deterministic local integrity identifier, not a cryptographic signature. */
export function fingerprintExecutionSnapshot(snapshot: ExecutionWorkflowSnapshot): string {
  const serialized = stableSerializeExecutionSnapshot(snapshot);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < serialized.length; index += 1) {
    const code = serialized.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ (code + index), 0x85ebca6b);
  }
  return `exec-v1-${(first >>> 0).toString(16).padStart(8, "0")}${(second >>> 0).toString(16).padStart(8, "0")}`;
}

export function createExecutionSnapshot(
  workflow: WorkflowPlan,
  orderedSteps: ExecutionSnapshotStep[],
  validation: ValidationResult,
  matchingRequest?: ApprovalRequest,
): ExecutionWorkflowSnapshot {
  const required = validation.approvalRequirements.filter((item) => item.kind === "required");
  const snapshot: ExecutionWorkflowSnapshot = {
    workflowId: workflow.id,
    workflowName: workflow.name,
    instruction: workflow.instruction,
    objective: workflow.objective ?? workflow.planning?.objective ?? "",
    settings: { ...workflow.settings },
    steps: orderedSteps.map((step) => ({ ...step, inputs: JSON.parse(JSON.stringify(step.inputs)) as Record<string, unknown>, dependsOn: [...step.dependsOn] })),
    businessPolicies: (workflow.businessPolicies ?? []).map((policy) => ({ ...policy })).sort((left, right) => left.id.localeCompare(right.id)),
    planningContext: {
      assumptions: [...(workflow.planning?.assumptions ?? [])],
      warnings: [...(workflow.planning?.warnings ?? [])],
      clarifications: (workflow.planning?.clarifications ?? []).map((item) => ({ ...item, relatedStepIds: [...item.relatedStepIds].sort() })).sort((left, right) => left.id.localeCompare(right.id)),
      confirmedInformation: (workflow.planning?.confirmedInformation ?? []).map((item) => ({ ...item })).sort((left, right) => left.questionId.localeCompare(right.questionId)),
    },
    approvalContext: {
      required: workflow.settings.approvalRequired || required.length > 0,
      ...(matchingRequest ? { requestId: matchingRequest.id, requestFingerprint: matchingRequest.snapshotFingerprint } : {}),
      approvedRequirementIds: matchingRequest ? matchingRequest.items.filter((item) => item.required && item.decisionStatus === "approved").map((item) => item.requirementId).sort() : [],
    },
  };
  return JSON.parse(stableSerializeExecutionSnapshot(snapshot)) as ExecutionWorkflowSnapshot;
}
