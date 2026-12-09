import type { WorkflowActionType, WorkflowBusinessPolicy, WorkflowSettings } from "../workflows";

export type ExecutionRunStatus = "queued" | "running" | "completed" | "partially_completed" | "failed" | "cancelled" | "blocked";
export type StepExecutionStatus = "queued" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
export type ExecutionEventType = "run_queued" | "run_started" | "step_started" | "step_succeeded" | "step_failed" | "step_skipped" | "step_retried" | "step_manual_retry" | "run_cancelled" | "run_completed" | "run_blocked";

export interface ExecutionSnapshotStep {
  id: string;
  order: number;
  name: string;
  description: string;
  actionType: WorkflowActionType;
  assignedRole: string;
  inputs: Record<string, unknown>;
  expectedOutput: string;
  dependsOn: string[];
  condition?: string;
}

export interface ExecutionWorkflowSnapshot {
  workflowId: string;
  workflowName: string;
  instruction: string;
  objective: string;
  settings: WorkflowSettings;
  steps: ExecutionSnapshotStep[];
  businessPolicies: WorkflowBusinessPolicy[];
  planningContext: {
    assumptions: string[];
    warnings: string[];
    clarifications: Array<{ id: string; question: string; reason: string; blocking: boolean; relatedStepIds: string[]; answer?: string }>;
    confirmedInformation: Array<{ questionId: string; question: string; answer: string }>;
  };
  approvalContext: {
    required: boolean;
    requestId?: string;
    requestFingerprint?: string;
    approvedRequirementIds: string[];
  };
}

export interface StepExecutionAttempt {
  id: string;
  idempotencyKey: string;
  attemptNumber: number;
  status: "running" | "succeeded" | "failed" | "cancelled";
  retryType?: "initial" | "automatic" | "manual";
  startedAt: string;
  completedAt?: string;
  simulatedOutput?: string;
  error?: { message: string; retryable: boolean };
}

export interface StepExecution {
  stepId: string;
  order?: number;
  stepName: string;
  description?: string;
  actionType: WorkflowActionType;
  assignedRole?: string;
  condition?: string;
  dependsOn: string[];
  status: StepExecutionStatus;
  attemptCount: number;
  automaticRetryCount?: number;
  manualRetryCount?: number;
  inputSnapshot: Record<string, unknown>;
  expectedOutput: string;
  attempts: StepExecutionAttempt[];
  simulatedOutput?: string;
  error?: { message: string; retryable: boolean };
  queuedAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface ExecutionRunEvent {
  id: string;
  type: ExecutionEventType;
  timestamp: string;
  stepId?: string;
  message: string;
}

export interface ExecutionRun {
  id: string;
  workflowId: string;
  workflowName: string;
  /** Added in execution snapshot schema v1; absent on Phase 5 legacy runs. */
  snapshotVersion?: 1;
  snapshotFingerprint?: string;
  executionSnapshot?: ExecutionWorkflowSnapshot;
  status: ExecutionRunStatus;
  dryRun: true;
  simulationLabel: "Local simulation — no external actions";
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  blockedReasons: string[];
  steps: StepExecution[];
  events: ExecutionRunEvent[];
}

export interface ExecutionEligibility {
  eligible: boolean;
  reasons: string[];
  order: string[];
}

export interface DryRunPreview {
  workflowId: string;
  workflowName: string;
  steps: Array<{ stepId: string; name: string; actionType: WorkflowActionType; dependsOn: string[]; inputs: Record<string, unknown>; expectedOutput: string }>;
  notice: "Preview only. No external systems or real business actions will be used.";
}

export interface ManualRetryEligibility {
  eligible: boolean;
  reason: string;
  remaining: number;
}
