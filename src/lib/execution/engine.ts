import { resolveExecutionOrder } from "../dependencies";
import { createId, validateWorkflow, type WorkflowPlan } from "../workflows";
import { DEFAULT_VALIDATION_POLICY, validateWorkflowPlan } from "../validation";
import type { ValidationResult } from "../validation/types";
import { getWorkflowApprovalFingerprint } from "../approvals/engine";
import type { ApprovalRequest } from "../approvals/types";
import { getSimulationAdapter, type SimulationAdapter } from "./adapters";
import { createExecutionSnapshot, fingerprintExecutionSnapshot } from "./snapshot";
import { isValidExecutionRun } from "./guards";
import type { DryRunPreview, ExecutionEligibility, ExecutionRun, ExecutionRunEvent, ExecutionRunStatus, ExecutionSnapshotStep, ManualRetryEligibility, StepExecution, StepExecutionAttempt } from "./types";

function jsonClone<T>(value: T): T | undefined {
  try { return JSON.parse(JSON.stringify(value)) as T; } catch { return undefined; }
}

function effectiveValidation(workflow: WorkflowPlan): ValidationResult {
  return validateWorkflowPlan(workflow, {
    ...DEFAULT_VALIDATION_POLICY,
    businessRules: [...DEFAULT_VALIDATION_POLICY.businessRules, ...(workflow.businessPolicies ?? [])],
  });
}

function currentRequiredApproval(workflow: WorkflowPlan, validation: ValidationResult): ApprovalRequest | undefined {
  const required = validation.approvalRequirements.filter((item) => item.kind === "required");
  if (!workflow.settings.approvalRequired && required.length === 0) return undefined;
  const fingerprint = getWorkflowApprovalFingerprint(workflow);
  return (workflow.approvalRequests ?? []).find((request) => request.workflowId === workflow.id &&
    request.status === "approved" && request.snapshotFingerprint === fingerprint &&
    required.every((requirement) => request.items.some((item) => item.required && item.requirementId === requirement.id && item.decisionStatus === "approved")) &&
    request.items.filter((item) => item.required).every((item) => item.decisionStatus === "approved"));
}

export function checkExecutionEligibility(workflow: WorkflowPlan): ExecutionEligibility {
  const validation = effectiveValidation(workflow);
  const reasons: string[] = [];
  const structural = validateWorkflow(workflow);
  if (!structural.valid) reasons.push(...structural.errors.map((issue) => issue.message));
  if (validation.findings.some((finding) => finding.blocksReadiness)) reasons.push("Resolve all blocking local validation findings before simulation.");
  const order = resolveExecutionOrder(workflow.steps);
  if (!order.valid) reasons.push(...order.errors);
  if (!Number.isInteger(workflow.settings.retryLimit) || workflow.settings.retryLimit < 0 || workflow.settings.retryLimit > 3) {
    reasons.push("Retry limit must be a whole number from 0 through 3.");
  }
  if (workflow.planning?.clarifications.some((item) => item.blocking && !item.answer?.trim())) reasons.push("Answer all blocking clarification questions before simulation.");
  if (workflow.steps.some((step) => step.actionType === "generic_action")) reasons.push("Replace unresolved general actions with supported action types before simulation.");
  if ((workflow.settings.approvalRequired || validation.approvalRequirements.some((item) => item.kind === "required")) && !currentRequiredApproval(workflow, validation)) reasons.push("A current approval for this exact workflow version is required before simulation.");
  for (const step of workflow.steps) if (!jsonClone(step.inputs)) reasons.push(`Inputs for “${step.name}” cannot be safely snapshotted.`);
  return { eligible: reasons.length === 0, reasons: [...new Set(reasons)], order: order.valid ? order.steps.map((step) => step.id) : [] };
}

export function createDryRunPreview(workflow: WorkflowPlan): DryRunPreview {
  const eligibility = checkExecutionEligibility(workflow);
  const byId = new Map(workflow.steps.map((step) => [step.id, step]));
  return {
    workflowId: workflow.id,
    workflowName: workflow.name,
    steps: eligibility.order.flatMap((stepId) => {
      const step = byId.get(stepId);
      const inputs = step ? jsonClone(step.inputs) : undefined;
      return step && inputs ? [{ stepId, name: step.name, actionType: step.actionType, dependsOn: [...(step.dependsOn ?? [])], inputs, expectedOutput: step.expectedOutput }] : [];
    }),
    notice: "Preview only. No external systems or real business actions will be used.",
  };
}

function event(type: ExecutionRunEvent["type"], timestamp: string, message: string, stepId?: string): ExecutionRunEvent {
  return { id: createId(), type, timestamp, message, ...(stepId ? { stepId } : {}) };
}

export function createExecutionRun(
  workflow: WorkflowPlan,
  options: { confirmed: boolean; timestamp?: string; id?: string } = { confirmed: false },
): { run?: ExecutionRun; error?: string } {
  if (!options.confirmed) return { error: "Confirm the dry-run preview before starting local simulation." };
  const eligibility = checkExecutionEligibility(workflow);
  if (!eligibility.eligible) return { error: eligibility.reasons.join(" ") };
  const runId = options.id ?? createId();
  if ((workflow.executionRuns ?? []).some((run) => run.id === runId)) return { error: "Execution run IDs must be unique within this workflow." };
  const timestamp = options.timestamp ?? new Date().toISOString();
  const validation = effectiveValidation(workflow);
  const stepById = new Map(workflow.steps.map((step) => [step.id, step]));
  const steps: StepExecution[] = eligibility.order.flatMap((stepId, index) => {
    const source = stepById.get(stepId);
    const inputs = source ? jsonClone(source.inputs) : undefined;
    return source && inputs ? [{
      // Execution order is the resolved topological order. Keep the source
      // workflow's own displayed ordering untouched.
      stepId, order: index + 1, stepName: source.name, description: source.description, actionType: source.actionType,
      assignedRole: source.assignedRole, condition: source.condition, dependsOn: [...(source.dependsOn ?? [])], status: "queued", attemptCount: 0,
      automaticRetryCount: 0, manualRetryCount: 0, inputSnapshot: inputs, expectedOutput: source.expectedOutput,
      attempts: [], queuedAt: timestamp,
    }] : [];
  });
  const snapshotSteps: ExecutionSnapshotStep[] = steps.map((step) => ({
    id: step.stepId, order: step.order ?? 0, name: step.stepName, description: step.description ?? "", actionType: step.actionType,
    assignedRole: step.assignedRole ?? "", inputs: step.inputSnapshot, expectedOutput: step.expectedOutput,
    dependsOn: [...step.dependsOn], ...(step.condition !== undefined ? { condition: step.condition } : {}),
  }));
  const approval = currentRequiredApproval(workflow, validation);
  const executionSnapshot = createExecutionSnapshot(workflow, snapshotSteps, validation, approval);
  const run: ExecutionRun = {
    id: runId, workflowId: workflow.id, workflowName: workflow.name, status: "queued", dryRun: true,
    snapshotVersion: 1, snapshotFingerprint: fingerprintExecutionSnapshot(executionSnapshot), executionSnapshot,
    simulationLabel: "Local simulation — no external actions", createdAt: timestamp, updatedAt: timestamp,
    blockedReasons: [], steps, events: [event("run_queued", timestamp, "Dry-run confirmed. All steps are queued for local simulation.")],
  };
  return { run };
}

function terminal(status: StepExecution["status"]): boolean {
  return status === "succeeded" || status === "failed" || status === "skipped" || status === "cancelled";
}

function finalize(run: ExecutionRun, timestamp: string): ExecutionRun {
  if (!run.steps.every((step) => terminal(step.status))) return run;
  const succeeded = run.steps.some((step) => step.status === "succeeded");
  const failed = run.steps.some((step) => step.status === "failed");
  const cancelled = run.steps.some((step) => step.status === "cancelled");
  const status: ExecutionRunStatus = cancelled ? "cancelled" : failed && succeeded || run.steps.some((step) => step.status === "skipped") && succeeded ? "partially_completed" : failed ? "failed" : "completed";
  return { ...run, status, completedAt: timestamp, updatedAt: timestamp, events: [...run.events, event("run_completed", timestamp, `Local simulation finished with status: ${status}.`)] };
}

export function startExecutionRun(run: ExecutionRun, timestamp = new Date().toISOString()): ExecutionRun {
  if (!isValidExecutionRun(run) || run.status !== "queued") return run;
  return { ...run, status: "running", startedAt: timestamp, updatedAt: timestamp, events: [...run.events, event("run_started", timestamp, "Local simulation started.")] };
}

/** Starts exactly one topologically-ready step; callers complete it separately. */
export function startNextStep(run: ExecutionRun, timestamp = new Date().toISOString()): ExecutionRun {
  if (!isValidExecutionRun(run) || run.status !== "running" || run.steps.some((step) => step.status === "running")) return run;
  const byId = new Map(run.steps.map((step) => [step.stepId, step]));
  const skippedId = run.steps.find((step) => step.status === "queued" && step.dependsOn.some((id) => {
    const dependency = byId.get(id);
    return dependency && ["failed", "skipped", "cancelled"].includes(dependency.status);
  }))?.stepId;
  if (skippedId) {
    const steps = run.steps.map((step) => step.stepId === skippedId ? { ...step, status: "skipped" as const, completedAt: timestamp, error: { message: "A required dependency did not succeed.", retryable: false } } : step);
    const next = { ...run, steps, updatedAt: timestamp, events: [...run.events, event("step_skipped", timestamp, "Skipped because a dependency did not succeed.", skippedId)] };
    return finalize(next, timestamp);
  }
  const candidate = run.steps.find((step) => step.status === "queued" && step.dependsOn.every((id) => byId.get(id)?.status === "succeeded"));
  if (!candidate) return finalize(run, timestamp);
  const attemptNumber = candidate.attempts.length + 1;
  const attempt: StepExecutionAttempt = {
    id: createId(), idempotencyKey: `${run.id}:${candidate.stepId}:attempt-${attemptNumber}`, attemptNumber, status: "running", retryType: "initial", startedAt: timestamp,
  };
  return {
    ...run, updatedAt: timestamp,
    steps: run.steps.map((step) => step.stepId === candidate.stepId ? { ...step, status: "running", startedAt: step.startedAt ?? timestamp, attemptCount: step.attemptCount + 1, attempts: [...step.attempts, attempt] } : step),
    events: [...run.events, event("step_started", timestamp, `Starting local simulation attempt ${attemptNumber}.`, candidate.stepId)],
  };
}

export function completeRunningStep(
  run: ExecutionRun,
  options: { timestamp?: string; adapters?: Readonly<Record<string, SimulationAdapter>> } = {},
): ExecutionRun {
  if (!isValidExecutionRun(run) || run.status !== "running") return run;
  const timestamp = options.timestamp ?? new Date().toISOString();
  const active = run.steps.find((step) => step.status === "running");
  if (!active) return run;
  const source = {
    id: active.stepId, order: active.order ?? run.steps.findIndex((step) => step.stepId === active.stepId) + 1,
    name: active.stepName, description: active.description ?? "", actionType: active.actionType,
    assignedRole: active.assignedRole ?? "", inputs: active.inputSnapshot, expectedOutput: active.expectedOutput,
    dependsOn: [...active.dependsOn], ...(active.condition !== undefined ? { condition: active.condition } : {}),
  };
  const adapter = source ? getSimulationAdapter(source.actionType, options.adapters) : undefined;
  let result: ReturnType<SimulationAdapter["simulate"]>;
  try {
    result = source && adapter ? adapter.simulate(source) : { error: { message: "No local simulation adapter supports this action.", retryable: false } };
  } catch {
    result = { error: { message: "The local simulation adapter failed safely. No external action was performed.", retryable: false } };
  }
  let simulatedOutput: string | undefined;
  let simulationError: { message: string; retryable: boolean } | undefined;
  if ("output" in result) simulatedOutput = result.output;
  else simulationError = result.error;
  const succeeded = simulationError === undefined;
  const attempt = active.attempts.at(-1);
  const updatedAttempts = attempt ? active.attempts.map((item) => item.id === attempt.id ? {
    ...item, status: succeeded ? "succeeded" as const : "failed" as const, completedAt: timestamp,
    ...(succeeded ? { simulatedOutput } : { error: simulationError }),
  } : item) : active.attempts;
  const retryLimit = run.executionSnapshot?.settings.retryLimit ?? 0;
  const automaticRetryCount = active.automaticRetryCount ?? active.attempts.filter((item) => item.retryType === "automatic").length;
  if (simulationError?.retryable && automaticRetryCount < retryLimit) {
    const attemptNumber = updatedAttempts.length + 1;
    const retry: StepExecutionAttempt = {
      id: createId(), idempotencyKey: `${run.id}:${active.stepId}:attempt-${attemptNumber}`,
      attemptNumber, status: "running", retryType: "automatic", startedAt: timestamp,
    };
    return {
      ...run, updatedAt: timestamp,
      steps: run.steps.map((step) => step.stepId === active.stepId ? { ...step, status: "running", attemptCount: step.attemptCount + 1, automaticRetryCount: automaticRetryCount + 1, attempts: [...updatedAttempts, retry] } : step),
      events: [...run.events, event("step_retried", timestamp, `Retrying a retryable local simulation error (attempt ${attemptNumber}).`, active.stepId)],
    };
  }
  const steps = run.steps.map((step) => step.stepId === active.stepId ? {
    ...step, status: succeeded ? "succeeded" as const : "failed" as const, completedAt: timestamp,
    attempts: updatedAttempts, ...(succeeded ? { simulatedOutput, error: undefined } : { error: simulationError }),
  } : step);
  const next: ExecutionRun = {
    ...run, steps, updatedAt: timestamp,
    events: [...run.events, event(succeeded ? "step_succeeded" : "step_failed", timestamp,
      succeeded ? "Local simulation completed. No external action was performed." : simulationError?.message ?? "Simulation failed.", active.stepId)],
  };
  return finalize(next, timestamp);
}

const MAX_MANUAL_RETRIES_PER_STEP = 3;

export function getManualRetryEligibility(run: ExecutionRun, stepId: string): ManualRetryEligibility {
  if (!isValidExecutionRun(run)) return { eligible: false, reason: "The saved run failed its local integrity check and cannot be resumed safely.", remaining: 0 };
  const step = run.steps.find((item) => item.stepId === stepId);
  const manualRetryCount = step?.manualRetryCount ?? step?.attempts.filter((attempt) => attempt.retryType === "manual").length ?? 0;
  const remaining = Math.max(0, MAX_MANUAL_RETRIES_PER_STEP - manualRetryCount);
  if (!step) return { eligible: false, reason: "This step is not part of the run.", remaining };
  if (!["running", "failed", "partially_completed"].includes(run.status)) return { eligible: false, reason: "Only an active or recoverable failed run can be resumed.", remaining };
  if (run.steps.some((item) => item.status === "running")) return { eligible: false, reason: "Wait for the current local attempt to finish before retrying another step.", remaining };
  if (step.status !== "failed") return { eligible: false, reason: "Only a failed step can be retried.", remaining };
  if (step.error?.retryable !== true) return { eligible: false, reason: "The recorded error is not marked retryable by the local simulation adapter.", remaining };
  if (remaining === 0) return { eligible: false, reason: "This step has reached the maximum of three manual retries.", remaining };
  return { eligible: true, reason: "Eligible for an explicitly confirmed local simulation retry.", remaining };
}

export function retryFailedStep(
  run: ExecutionRun,
  stepId: string,
  options: { confirmed: boolean; timestamp?: string },
): { run?: ExecutionRun; error?: string } {
  if (!isValidExecutionRun(run)) return { error: "The saved run failed its local integrity check and cannot be resumed safely." };
  if (!options.confirmed) return { error: "Confirm the manual local retry before continuing." };
  const eligibility = getManualRetryEligibility(run, stepId);
  if (!eligibility.eligible) return { error: eligibility.reason };
  const timestamp = options.timestamp ?? new Date().toISOString();
  const failedStep = run.steps.find((step) => step.stepId === stepId);
  if (!failedStep) return { error: "This step is not part of the run." };

  const descendants = new Set<string>([stepId]);
  let foundDescendant = true;
  while (foundDescendant) {
    foundDescendant = false;
    for (const step of run.steps) {
      if (!descendants.has(step.stepId) && step.dependsOn.some((dependencyId) => descendants.has(dependencyId))) {
        descendants.add(step.stepId);
        foundDescendant = true;
      }
    }
  }
  const attemptNumber = failedStep.attemptCount + 1;
  const attempt: StepExecutionAttempt = {
    id: createId(), idempotencyKey: `${run.id}:${stepId}:attempt-${attemptNumber}:${createId()}`,
    attemptNumber, status: "running", retryType: "manual", startedAt: timestamp,
  };
  const steps = run.steps.map((step) => {
    if (step.stepId === stepId) return {
      ...step, status: "running" as const, error: undefined, completedAt: undefined, attemptCount: step.attemptCount + 1,
      manualRetryCount: (step.manualRetryCount ?? 0) + 1, attempts: [...step.attempts, attempt],
    };
    if (descendants.has(step.stepId) && step.status === "skipped") return { ...step, status: "queued" as const, error: undefined, completedAt: undefined };
    return step;
  });
  return {
    run: {
      ...run, status: "running", completedAt: undefined, updatedAt: timestamp, steps,
      events: [...run.events, event("step_manual_retry", timestamp, `User confirmed manual local retry for “${failedStep.stepName}”.`, stepId)],
    },
  };
}

export function cancelExecutionRun(run: ExecutionRun, timestamp = new Date().toISOString()): ExecutionRun {
  if (!isValidExecutionRun(run) || run.status !== "running" && run.status !== "queued") return run;
  const steps = run.steps.map((step) => {
    if (step.status !== "queued" && step.status !== "running") return step;
    const attempts = step.status === "running" ? step.attempts.map((attempt) => attempt.status === "running" ? { ...attempt, status: "cancelled" as const, completedAt: timestamp, error: { message: "Local simulation was cancelled before this attempt completed.", retryable: false } } : attempt) : step.attempts;
    return { ...step, status: "cancelled" as const, completedAt: timestamp, attempts };
  });
  return { ...run, status: "cancelled", cancelledAt: timestamp, completedAt: timestamp, updatedAt: timestamp, steps, events: [...run.events, event("run_cancelled", timestamp, "Local simulation cancelled; no external action was in progress.")] };
}
