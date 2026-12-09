import type { WorkflowActionType } from "../workflows";

export type ExecutionRunStatus = "queued" | "running" | "completed" | "partially_completed" | "failed" | "cancelled" | "blocked";
export type StepExecutionStatus = "queued" | "running" | "succeeded" | "failed" | "skipped" | "cancelled";
export type ExecutionEventType = "run_queued" | "run_started" | "step_started" | "step_succeeded" | "step_failed" | "step_skipped" | "step_retried" | "run_cancelled" | "run_completed" | "run_blocked";

export interface StepExecutionAttempt {
  id: string;
  idempotencyKey: string;
  attemptNumber: number;
  status: "running" | "succeeded" | "failed" | "cancelled";
  startedAt: string;
  completedAt?: string;
  simulatedOutput?: string;
  error?: { message: string; retryable: boolean };
}

export interface StepExecution {
  stepId: string;
  stepName: string;
  actionType: WorkflowActionType;
  dependsOn: string[];
  status: StepExecutionStatus;
  attemptCount: number;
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
