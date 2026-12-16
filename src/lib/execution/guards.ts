import type { ExecutionRun, ExecutionSnapshotStep, ExecutionWorkflowSnapshot, StepExecution } from "./types";
import { fingerprintExecutionSnapshot, stableSerializeExecutionSnapshot } from "./snapshot";

const actions = ["capture_information", "extract_data", "create_task", "assign_owner", "request_approval", "send_notification", "schedule_follow_up", "update_record"];
const runStatuses = ["queued", "running", "completed", "partially_completed", "failed", "cancelled", "blocked"];
const stepStatuses: StepExecution["status"][] = ["queued", "running", "succeeded", "failed", "skipped", "cancelled"];
const eventTypes = ["run_queued", "run_started", "step_started", "step_succeeded", "step_failed", "step_skipped", "step_retried", "step_manual_retry", "run_cancelled", "run_completed", "run_blocked"];
const attemptStatuses = ["running", "succeeded", "failed", "cancelled"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && Number.isFinite(Date.parse(value));
}

function isError(value: unknown): boolean {
  return isRecord(value) && typeof value.message === "string" && typeof value.retryable === "boolean";
}

function isWorkflowSnapshot(value: unknown): value is ExecutionWorkflowSnapshot {
  if (!isRecord(value) || typeof value.workflowId !== "string" || typeof value.workflowName !== "string" ||
      typeof value.instruction !== "string" || typeof value.objective !== "string" || !isRecord(value.settings) ||
      !Array.isArray(value.steps) || !Array.isArray(value.businessPolicies) || !isRecord(value.planningContext) || !isRecord(value.approvalContext)) return false;
  const settings = value.settings;
  if (!(settings.priority === "low" || settings.priority === "normal" || settings.priority === "high") ||
      typeof settings.approvalRequired !== "boolean" || !Number.isInteger(settings.retryLimit) || Number(settings.retryLimit) < 0 || Number(settings.retryLimit) > 3) return false;
  const steps = value.steps;
  const stepIds = new Set(steps.flatMap((step) => isRecord(step) && typeof step.id === "string" ? [step.id] : []));
  if (stepIds.size !== steps.length || steps.some((step) => isRecord(step) && Array.isArray(step.dependsOn) && new Set(step.dependsOn).size !== step.dependsOn.length)) return false;
  const validSteps = steps.every((step) => isRecord(step) && typeof step.id === "string" && typeof step.order === "number" &&
    typeof step.name === "string" && typeof step.description === "string" && actions.includes(String(step.actionType)) &&
    typeof step.assignedRole === "string" && isRecord(step.inputs) && typeof step.expectedOutput === "string" &&
    Array.isArray(step.dependsOn) && step.dependsOn.every((id) => typeof id === "string" && id !== step.id && stepIds.has(id)) &&
    (step.condition === undefined || typeof step.condition === "string"));
  const validPolicies = value.businessPolicies.every((policy) => isRecord(policy) && typeof policy.id === "string" &&
    typeof policy.name === "string" && typeof policy.description === "string" && actions.includes(String(policy.actionType)) &&
    policy.actionType !== "generic_action" && typeof policy.inputKey === "string" &&
    (policy.operator === "greater_than" || policy.operator === "greater_than_or_equal") && typeof policy.threshold === "number" && Number.isFinite(policy.threshold) &&
    (policy.outcome === "require_approval" || policy.outcome === "block") && typeof policy.enabled === "boolean");
  const planning = value.planningContext;
  const validPlanning = Array.isArray(planning.assumptions) && planning.assumptions.every((item) => typeof item === "string") &&
    Array.isArray(planning.warnings) && planning.warnings.every((item) => typeof item === "string") &&
    Array.isArray(planning.clarifications) && planning.clarifications.every((item) => isRecord(item) && typeof item.id === "string" &&
      typeof item.question === "string" && typeof item.reason === "string" && typeof item.blocking === "boolean" &&
      Array.isArray(item.relatedStepIds) && item.relatedStepIds.every((id) => typeof id === "string") &&
      (item.answer === undefined || typeof item.answer === "string")) &&
    Array.isArray(planning.confirmedInformation) && planning.confirmedInformation.every((item) => isRecord(item) &&
      typeof item.questionId === "string" && typeof item.question === "string" && typeof item.answer === "string");
  const approval = value.approvalContext;
  const validApproval = typeof approval.required === "boolean" && Array.isArray(approval.approvedRequirementIds) &&
    approval.approvedRequirementIds.every((id) => typeof id === "string") &&
    (approval.requestId === undefined || typeof approval.requestId === "string") &&
    (approval.requestFingerprint === undefined || typeof approval.requestFingerprint === "string");
  const policyIds = new Set(value.businessPolicies.flatMap((policy) => isRecord(policy) && typeof policy.id === "string" ? [policy.id] : []));
  const clarificationIds = new Set((value.planningContext.clarifications as unknown[]).flatMap((item) => isRecord(item) && typeof item.id === "string" ? [item.id] : []));
  const confirmedIds = new Set((value.planningContext.confirmedInformation as unknown[]).flatMap((item) => isRecord(item) && typeof item.questionId === "string" ? [item.questionId] : []));
  return validSteps && validPolicies && policyIds.size === value.businessPolicies.length && validPlanning &&
    clarificationIds.size === (value.planningContext.clarifications as unknown[]).length &&
    confirmedIds.size === (value.planningContext.confirmedInformation as unknown[]).length && validApproval &&
    (!approval.required || typeof approval.requestId === "string" && typeof approval.requestFingerprint === "string");
}

function sameJson(left: unknown, right: unknown): boolean {
  const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize) : isRecord(value)
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalize(value[key])])) : value;
  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function matchesSnapshotStep(step: StepExecution, snapshot: ExecutionSnapshotStep): boolean {
  return step.stepId === snapshot.id && step.order === snapshot.order && step.stepName === snapshot.name && step.description === snapshot.description &&
    step.actionType === snapshot.actionType && step.assignedRole === snapshot.assignedRole &&
    sameJson(step.inputSnapshot, snapshot.inputs) && step.expectedOutput === snapshot.expectedOutput && sameJson(step.dependsOn, snapshot.dependsOn) && step.condition === snapshot.condition;
}

export function isValidExecutionRun(value: unknown): value is ExecutionRun {
  if (!isRecord(value) || typeof value.id !== "string" || !value.id.trim() || typeof value.workflowId !== "string" ||
      typeof value.workflowName !== "string" || !runStatuses.includes(String(value.status)) || value.dryRun !== true ||
      value.simulationLabel !== "Local simulation — no external actions" || !isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt) ||
      !Array.isArray(value.steps) || !Array.isArray(value.events) || !Array.isArray(value.blockedReasons) || !value.blockedReasons.every((reason) => typeof reason === "string") ||
      (value.startedAt !== undefined && !isTimestamp(value.startedAt)) || (value.completedAt !== undefined && !isTimestamp(value.completedAt)) ||
      (value.cancelledAt !== undefined && !isTimestamp(value.cancelledAt))) return false;

  const snapshotFields = value.snapshotVersion !== undefined || value.snapshotFingerprint !== undefined || value.executionSnapshot !== undefined;
  if (snapshotFields) {
    if (value.snapshotVersion !== 1 || typeof value.snapshotFingerprint !== "string" || !isWorkflowSnapshot(value.executionSnapshot)) return false;
    if (value.executionSnapshot.workflowId !== value.workflowId || value.executionSnapshot.workflowName !== value.workflowName ||
        value.snapshotFingerprint !== fingerprintExecutionSnapshot(value.executionSnapshot)) return false;
  }

  const steps = value.steps;
  const stepIds = new Set(steps.flatMap((step) => isRecord(step) && typeof step.stepId === "string" ? [step.stepId] : []));
  if (stepIds.size !== steps.length) return false;
  const eventIds = new Set(value.events.flatMap((item) => isRecord(item) && typeof item.id === "string" ? [item.id] : []));
  const attemptIds = new Set<string>();
  const idempotencyKeys = new Set<string>();
  const validSteps = steps.every((rawStep, index) => {
    if (!isRecord(rawStep)) return false;
    const step = rawStep as Partial<StepExecution>;
    if (typeof step.stepId !== "string" || typeof step.stepName !== "string" || !actions.includes(String(step.actionType)) ||
        !stepStatuses.includes(step.status as StepExecution["status"]) || !Array.isArray(step.dependsOn) ||
        !step.dependsOn.every((id) => typeof id === "string" && id !== step.stepId && stepIds.has(id)) ||
        !isRecord(step.inputSnapshot) || typeof step.expectedOutput !== "string" || !Number.isInteger(step.attemptCount) ||
        step.attemptCount! < 0 || !isTimestamp(step.queuedAt) || !Array.isArray(step.attempts) || step.attemptCount !== step.attempts.length ||
        (step.startedAt !== undefined && !isTimestamp(step.startedAt)) || (step.completedAt !== undefined && !isTimestamp(step.completedAt)) ||
        (step.error !== undefined && !isError(step.error)) || (step.simulatedOutput !== undefined && typeof step.simulatedOutput !== "string")) return false;
    if (snapshotFields && (!Number.isInteger(step.order) || typeof step.description !== "string" || typeof step.assignedRole !== "string" ||
        (step.condition !== undefined && typeof step.condition !== "string") ||
        !Number.isInteger(step.automaticRetryCount) || step.automaticRetryCount! < 0 || !Number.isInteger(step.manualRetryCount) || step.manualRetryCount! < 0 || step.manualRetryCount! > 3 ||
        step.attempts.some((attempt) => !attempt || typeof attempt.retryType !== "string"))) return false;
    let automaticRetryCount = 0;
    let manualRetryCount = 0;
    const validAttempts = step.attempts.every((rawAttempt, attemptIndex) => {
      if (!isRecord(rawAttempt) || typeof rawAttempt.id !== "string" || !rawAttempt.id.trim() || typeof rawAttempt.idempotencyKey !== "string" || !rawAttempt.idempotencyKey.trim() ||
          !Number.isInteger(rawAttempt.attemptNumber) || rawAttempt.attemptNumber !== attemptIndex + 1 || !attemptStatuses.includes(String(rawAttempt.status)) ||
          !isTimestamp(rawAttempt.startedAt) || (rawAttempt.completedAt !== undefined && !isTimestamp(rawAttempt.completedAt)) ||
          (rawAttempt.simulatedOutput !== undefined && typeof rawAttempt.simulatedOutput !== "string") ||
          (rawAttempt.error !== undefined && !isError(rawAttempt.error)) || attemptIds.has(rawAttempt.id) || idempotencyKeys.has(rawAttempt.idempotencyKey) ||
          (rawAttempt.retryType !== undefined && !["initial", "automatic", "manual"].includes(String(rawAttempt.retryType)))) return false;
      attemptIds.add(rawAttempt.id); idempotencyKeys.add(rawAttempt.idempotencyKey);
      if (rawAttempt.retryType === "automatic") automaticRetryCount += 1;
      if (rawAttempt.retryType === "manual") manualRetryCount += 1;
      return true;
    });
    if (!validAttempts) return false;
    const attempts = step.attempts ?? [];
    if (attempts.some((attempt, attemptIndex) => attemptIndex < attempts.length - 1 && attempt.status === "running")) return false;
    const latestAttempt = attempts.at(-1);
    if (step.status === "running" && latestAttempt?.status !== "running") return false;
    if (step.status === "succeeded" && latestAttempt?.status !== "succeeded") return false;
    if (step.status === "failed" && latestAttempt?.status !== "failed") return false;
    if (step.status === "cancelled" && latestAttempt?.status === "running") return false;
    if (snapshotFields && (automaticRetryCount !== step.automaticRetryCount || manualRetryCount !== step.manualRetryCount)) return false;
    const snapshotStep = (value.executionSnapshot as ExecutionWorkflowSnapshot | undefined)?.steps[index];
    return !snapshotFields || Boolean(snapshotStep && matchesSnapshotStep(step as StepExecution, snapshotStep));
  });
  const validEvents = value.events.every((rawEvent) => isRecord(rawEvent) && typeof rawEvent.id === "string" && rawEvent.id.trim() &&
    eventTypes.includes(String(rawEvent.type)) && isTimestamp(rawEvent.timestamp) && typeof rawEvent.message === "string" &&
    (rawEvent.stepId === undefined || (typeof rawEvent.stepId === "string" && stepIds.has(rawEvent.stepId))));
  const snapshotSteps = snapshotFields ? (value.executionSnapshot as ExecutionWorkflowSnapshot).steps : [];
  const runningSteps = steps.filter((step) => isRecord(step) && step.status === "running").length;
  const runningAttempts = steps.reduce((count, step) => count + (isRecord(step) && Array.isArray(step.attempts)
    ? step.attempts.filter((attempt) => isRecord(attempt) && attempt.status === "running").length : 0), 0);
  const status = String(value.status);
  const runStateValid = (status === "queued" && value.startedAt === undefined && value.completedAt === undefined && runningSteps === 0) ||
    (status === "running" && isTimestamp(value.startedAt) && value.completedAt === undefined && value.cancelledAt === undefined) ||
    (["completed", "partially_completed", "failed", "cancelled", "blocked"].includes(status) && isTimestamp(value.completedAt) && runningSteps === 0);
  const stepStatesValid = steps.every((rawStep) => {
    if (!isRecord(rawStep)) return false;
    const attempts = Array.isArray(rawStep.attempts) ? rawStep.attempts : [];
    if (rawStep.status === "running") return isTimestamp(rawStep.startedAt) && rawStep.completedAt === undefined && attempts.at(-1)?.status === "running";
    if (rawStep.status === "queued") return rawStep.startedAt === undefined && rawStep.completedAt === undefined && !attempts.some((attempt) => isRecord(attempt) && attempt.status === "running");
    return isTimestamp(rawStep.completedAt);
  });
  const snapshotOrderValid = !snapshotFields || snapshotSteps.length === steps.length && snapshotSteps.every((step, index) => step.order === index + 1);
  const dependencyValid = !snapshotFields || snapshotSteps.every((step) => step.dependsOn.every((dependencyId) => snapshotSteps.findIndex((candidate) => candidate.id === dependencyId) < snapshotSteps.findIndex((candidate) => candidate.id === step.id)));
  return validSteps && validEvents && eventIds.size === value.events.length && runningSteps <= 1 && runningAttempts <= 1 && runStateValid && stepStatesValid && snapshotOrderValid && dependencyValid &&
    (!snapshotFields || stableSerializeExecutionSnapshot(value.executionSnapshot as ExecutionWorkflowSnapshot).length > 0);
}
