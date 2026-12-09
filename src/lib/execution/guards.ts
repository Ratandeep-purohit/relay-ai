import type { ExecutionRun, StepExecution } from "./types";

export function isValidExecutionRun(value: unknown): value is ExecutionRun {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const run = value as Partial<ExecutionRun>;
  const runStatuses = ["queued", "running", "completed", "partially_completed", "failed", "cancelled", "blocked"];
  const stepStatuses: StepExecution["status"][] = ["queued", "running", "succeeded", "failed", "skipped", "cancelled"];
  const actions = ["capture_information", "extract_data", "create_task", "assign_owner", "request_approval", "send_notification", "schedule_follow_up", "update_record", "generic_action"];
  const attemptStatuses = ["running", "succeeded", "failed", "cancelled"];
  const eventTypes = ["run_queued", "run_started", "step_started", "step_succeeded", "step_failed", "step_skipped", "step_retried", "run_cancelled", "run_completed", "run_blocked"];
  const isError = (error: unknown) => !!error && typeof error === "object" && !Array.isArray(error) &&
    typeof (error as { message?: unknown }).message === "string" && typeof (error as { retryable?: unknown }).retryable === "boolean";
  if (!(typeof run.id === "string" && run.id.trim()) || !(typeof run.workflowId === "string" && run.workflowId.trim()) ||
      !(typeof run.workflowName === "string" && run.workflowName.trim()) || !runStatuses.includes(String(run.status)) || run.dryRun !== true ||
      run.simulationLabel !== "Local simulation — no external actions" || typeof run.createdAt !== "string" || typeof run.updatedAt !== "string" ||
      !Array.isArray(run.steps) || !Array.isArray(run.events) || !Array.isArray(run.blockedReasons) || !run.blockedReasons.every((reason) => typeof reason === "string")) return false;
  const steps = run.steps;
  const stepIds = new Set(steps.flatMap((step) => step && typeof step.stepId === "string" ? [step.stepId] : []));
  const eventIds = new Set(run.events.flatMap((event) => event && typeof event.id === "string" ? [event.id] : []));
  const idempotencyKeys = new Set<string>();
  const attemptIds = new Set<string>();
  const validSteps = steps.every((step) => {
    if (!step || typeof step !== "object") return false;
    const item = step as Partial<StepExecution>;
    if (!(typeof item.stepId === "string" && item.stepId.trim()) || typeof item.stepName !== "string" || !actions.includes(String(item.actionType)) ||
        !stepStatuses.includes(item.status as StepExecution["status"]) || !Array.isArray(item.dependsOn) ||
        !item.dependsOn.every((id) => typeof id === "string" && id !== item.stepId && stepIds.has(id)) ||
        item.inputSnapshot === null || typeof item.inputSnapshot !== "object" || Array.isArray(item.inputSnapshot) || typeof item.expectedOutput !== "string" ||
        !Number.isInteger(item.attemptCount) || item.attemptCount! < 0 || typeof item.queuedAt !== "string" || !Array.isArray(item.attempts) || item.attemptCount !== item.attempts.length) return false;
    return item.attempts.every((attempt) => {
      if (!attempt || typeof attempt !== "object" || typeof attempt.id !== "string" || typeof attempt.idempotencyKey !== "string" ||
          !Number.isInteger(attempt.attemptNumber) || attempt.attemptNumber < 1 || !attemptStatuses.includes(String(attempt.status)) || typeof attempt.startedAt !== "string" ||
          (attempt.completedAt !== undefined && typeof attempt.completedAt !== "string") ||
          (attempt.simulatedOutput !== undefined && typeof attempt.simulatedOutput !== "string") ||
          (attempt.error !== undefined && !isError(attempt.error)) || attemptIds.has(attempt.id) || idempotencyKeys.has(attempt.idempotencyKey)) return false;
      attemptIds.add(attempt.id); idempotencyKeys.add(attempt.idempotencyKey);
      return true;
    }) && (item.error === undefined || isError(item.error)) && (item.simulatedOutput === undefined || typeof item.simulatedOutput === "string");
  });
  const validEvents = run.events.every((event) => !!event && typeof event.id === "string" && eventTypes.includes(String(event.type)) &&
    typeof event.timestamp === "string" && typeof event.message === "string" && (event.stepId === undefined || stepIds.has(event.stepId)));
  return validSteps && validEvents && stepIds.size === steps.length && eventIds.size === run.events.length;
}
