import { isValidExecutionRun } from "../execution/guards";
import { getManualRetryEligibility } from "../execution/engine";
import type { ExecutionRun, ExecutionRunStatus, StepExecution } from "../execution/types";
import type { WorkflowPlan } from "../workflows";

export interface ExecutionRecord {
  workflowId: string;
  workflowName: string;
  run: ExecutionRun;
}

export interface MonitoringMetrics {
  total: number;
  successful: number;
  failed: number;
  partiallyCompleted: number;
  cancelled: number;
  running: number;
  queued: number;
  blocked: number;
  terminal: number;
  successRate: number | null;
  averageDurationMs: number | null;
  automaticRetries: number;
  manualRetries: number;
  runsRequiringRecovery: number;
  retryableFailedSteps: number;
  nonRetryableFailedSteps: number;
  manuallyRetryableSteps: number;
  exhaustedRetrySteps: number;
  skippedDependentRuns: number;
}

export interface TrendPoint { bucket: string; label: string; total: number; completed: number; failed: number; partial: number }
export interface OutcomePoint { status: ExecutionRunStatus; label: string; count: number }
export interface WorkflowPerformance {
  workflowId: string;
  workflowName: string;
  runs: number;
  completed: number;
  failed: number;
  partial: number;
  successRate: number | null;
  failureRate: number | null;
  averageDurationMs: number | null;
}

export interface HistoryFilters {
  search: string;
  status: "all" | ExecutionRunStatus;
  workflowId: string;
  from: string;
  through: string;
  sort: "created_desc" | "created_asc" | "duration_desc" | "duration_asc";
  page: number;
  pageSize: number;
}

const terminalStatuses = new Set<ExecutionRunStatus>(["completed", "failed", "partially_completed", "cancelled", "blocked"]);
const outcomeLabels: Record<ExecutionRunStatus, string> = {
  completed: "Successful", failed: "Failed", partially_completed: "Partial", cancelled: "Cancelled",
  running: "Running", queued: "Queued", blocked: "Blocked",
};

function uniqueValidRuns(drafts: WorkflowPlan[]): ExecutionRecord[] {
  const candidates = drafts.flatMap((draft) => (draft.executionRuns ?? [])
    .filter(isValidExecutionRun)
    .map((run) => ({ workflowId: draft.id, workflowName: run.workflowName, run })));
  const idCounts = new Map<string, number>();
  for (const record of candidates) idCounts.set(record.run.id, (idCounts.get(record.run.id) ?? 0) + 1);
  return candidates.filter((record) => idCounts.get(record.run.id) === 1 && record.run.workflowId === record.workflowId);
}

export function executionDurationMs(run: ExecutionRun): number | null {
  if (!terminalStatuses.has(run.status) || !run.completedAt) return null;
  // New snapshot-backed runs measure actual execution time, not time spent queued.
  // Older records did not consistently persist startedAt, so retain a creation-time fallback for them.
  const startValue = run.startedAt ?? (run.snapshotVersion === undefined ? run.createdAt : undefined);
  if (!startValue) return null;
  const started = Date.parse(startValue);
  const completed = Date.parse(run.completedAt);
  return Number.isFinite(started) && Number.isFinite(completed) && completed >= started ? completed - started : null;
}

function retryCounts(step: StepExecution): { automatic: number; manual: number } {
  return {
    automatic: step.automaticRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "automatic").length,
    manual: step.manualRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "manual").length,
  };
}

export function calculateMonitoringMetrics(records: ExecutionRecord[]): MonitoringMetrics {
  const metrics: MonitoringMetrics = {
    total: records.length, successful: 0, failed: 0, partiallyCompleted: 0, cancelled: 0,
    running: 0, queued: 0, blocked: 0, terminal: 0, successRate: null, averageDurationMs: null,
    automaticRetries: 0, manualRetries: 0, runsRequiringRecovery: 0, retryableFailedSteps: 0,
    nonRetryableFailedSteps: 0, manuallyRetryableSteps: 0, exhaustedRetrySteps: 0, skippedDependentRuns: 0,
  };
  const durations: number[] = [];
  for (const { run } of records) {
    if (run.status === "completed") metrics.successful += 1;
    if (run.status === "failed") metrics.failed += 1;
    if (run.status === "partially_completed") metrics.partiallyCompleted += 1;
    if (run.status === "cancelled") metrics.cancelled += 1;
    if (run.status === "running") metrics.running += 1;
    if (run.status === "queued") metrics.queued += 1;
    if (run.status === "blocked") metrics.blocked += 1;
    if (terminalStatuses.has(run.status)) metrics.terminal += 1;
    const duration = executionDurationMs(run);
    if (duration !== null) durations.push(duration);
    let runNeedsRecovery = false;
    let hasSkipped = false;
    for (const step of run.steps) {
      const retries = retryCounts(step);
      metrics.automaticRetries += retries.automatic;
      metrics.manualRetries += retries.manual;
      hasSkipped ||= step.status === "skipped" && step.dependsOn.length > 0;
      if (step.status !== "failed") continue;
      runNeedsRecovery = true;
      if (step.error?.retryable) {
        metrics.retryableFailedSteps += 1;
        if (getManualRetryEligibility(run, step.stepId).eligible) metrics.manuallyRetryableSteps += 1;
        const automaticLimit = run.executionSnapshot?.settings.retryLimit ?? 0;
        if (retries.manual >= 3 || automaticLimit > 0 && retries.automatic >= automaticLimit) metrics.exhaustedRetrySteps += 1;
      } else {
        metrics.nonRetryableFailedSteps += 1;
      }
    }
    if (hasSkipped) metrics.skippedDependentRuns += 1;
    if (runNeedsRecovery || hasSkipped) metrics.runsRequiringRecovery += 1;
  }
  metrics.successRate = metrics.terminal === 0 ? null : metrics.successful / metrics.terminal;
  metrics.averageDurationMs = durations.length === 0 ? null : durations.reduce((sum, value) => sum + value, 0) / durations.length;
  return metrics;
}

function dateKey(date: Date, weekly: boolean): string {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (weekly) start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  return start.toISOString().slice(0, 10);
}

export function buildExecutionTrends(records: ExecutionRecord[]): { grouping: "daily" | "weekly"; points: TrendPoint[] } {
  if (records.length === 0) return { grouping: "daily", points: [] };
  const dates = records.map(({ run }) => Date.parse(run.createdAt)).filter(Number.isFinite);
  if (dates.length === 0) return { grouping: "daily", points: [] };
  const earliest = dates.reduce((minimum, current) => Math.min(minimum, current), Number.POSITIVE_INFINITY);
  const latest = dates.reduce((maximum, current) => Math.max(maximum, current), Number.NEGATIVE_INFINITY);
  const weekly = Math.floor((latest - earliest) / 86_400_000) > 60;
  const grouped = new Map<string, TrendPoint>();
  for (const record of records) {
    const date = new Date(record.run.createdAt);
    const bucket = dateKey(date, weekly);
    const point = grouped.get(bucket) ?? { bucket, label: weekly ? `Week of ${bucket}` : bucket, total: 0, completed: 0, failed: 0, partial: 0 };
    point.total += 1;
    if (record.run.status === "completed") point.completed += 1;
    if (record.run.status === "failed") point.failed += 1;
    if (record.run.status === "partially_completed") point.partial += 1;
    grouped.set(bucket, point);
  }
  return { grouping: weekly ? "weekly" : "daily", points: [...grouped.values()].sort((left, right) => left.bucket.localeCompare(right.bucket)) };
}

export function buildOutcomeDistribution(records: ExecutionRecord[]): OutcomePoint[] {
  const statuses: ExecutionRunStatus[] = ["completed", "failed", "partially_completed", "cancelled", "running", "queued", "blocked"];
  const counts = new Map(statuses.map((status) => [status, 0]));
  for (const { run } of records) counts.set(run.status, (counts.get(run.status) ?? 0) + 1);
  return statuses.map((status) => ({ status, label: outcomeLabels[status], count: counts.get(status) ?? 0 }));
}

export function buildWorkflowPerformance(records: ExecutionRecord[]): WorkflowPerformance[] {
  const grouped = new Map<string, ExecutionRecord[]>();
  for (const record of records) grouped.set(record.workflowId, [...(grouped.get(record.workflowId) ?? []), record]);
  return [...grouped.entries()].map(([workflowId, items]) => {
    const durations = items.map(({ run }) => executionDurationMs(run)).filter((value): value is number => value !== null);
    const completed = items.filter(({ run }) => run.status === "completed").length;
    const failed = items.filter(({ run }) => run.status === "failed").length;
    const partial = items.filter(({ run }) => run.status === "partially_completed").length;
    const denominator = items.filter(({ run }) => terminalStatuses.has(run.status)).length;
    return {
      workflowId, workflowName: [...items].sort((left, right) => right.run.createdAt.localeCompare(left.run.createdAt))[0]?.workflowName ?? "Workflow",
      runs: items.length, completed, failed, partial, successRate: denominator ? completed / denominator : null,
      failureRate: denominator ? (denominator - completed) / denominator : null,
      averageDurationMs: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
    };
  }).sort((left, right) => right.runs - left.runs || left.workflowName.localeCompare(right.workflowName));
}

export function getRunRecoverySteps(run: ExecutionRun): Array<{ step: StepExecution; retryable: boolean; eligible: boolean; reason: string; exhausted: boolean }> {
  return run.steps.filter((step) => step.status === "failed").map((step) => {
    const eligibility = getManualRetryEligibility(run, step.stepId);
    const retries = retryCounts(step);
    return {
      step, retryable: step.error?.retryable === true, eligible: eligibility.eligible, reason: eligibility.reason,
      exhausted: step.error?.retryable === true && (retries.manual >= 3 || (run.executionSnapshot?.settings.retryLimit ?? 0) > 0 && retries.automatic >= (run.executionSnapshot?.settings.retryLimit ?? 0)),
    };
  });
}

export function selectExecutionHistory(records: ExecutionRecord[], filters: HistoryFilters): { records: ExecutionRecord[]; total: number; pages: number } {
  const from = filters.from ? Date.parse(`${filters.from}T00:00:00.000Z`) : Number.NEGATIVE_INFINITY;
  const through = filters.through ? Date.parse(`${filters.through}T23:59:59.999Z`) : Number.POSITIVE_INFINITY;
  const search = filters.search.trim().toLocaleLowerCase("en-US");
  const filtered = records.filter(({ run, workflowId }) => {
    if (filters.status !== "all" && run.status !== filters.status) return false;
    if (filters.workflowId && workflowId !== filters.workflowId) return false;
    if (search && !`${run.workflowName} ${run.id}`.toLocaleLowerCase("en-US").includes(search)) return false;
    const createdAt = Date.parse(run.createdAt);
    return Number.isFinite(createdAt) && createdAt >= from && createdAt <= through;
  });
  const sorted = filtered.sort((left, right) => {
    if (filters.sort.startsWith("created")) {
      const direction = filters.sort === "created_desc" ? -1 : 1;
      return direction * (left.run.createdAt.localeCompare(right.run.createdAt) || left.run.id.localeCompare(right.run.id));
    }
    const leftDuration = executionDurationMs(left.run) ?? -1;
    const rightDuration = executionDurationMs(right.run) ?? -1;
    const direction = filters.sort === "duration_desc" ? -1 : 1;
    return direction * (leftDuration - rightDuration) || left.run.id.localeCompare(right.run.id);
  });
  const pageSize = Math.max(1, Math.floor(filters.pageSize));
  const pages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(filters.page)), pages);
  return { records: sorted.slice((page - 1) * pageSize, page * pageSize), total: sorted.length, pages };
}

export function getExecutionRecords(drafts: WorkflowPlan[]): ExecutionRecord[] {
  return uniqueValidRuns(drafts).sort((left, right) => right.run.createdAt.localeCompare(left.run.createdAt) || left.run.id.localeCompare(right.run.id));
}

export function formatDuration(durationMs: number | null): string {
  if (durationMs === null) return "—";
  const seconds = Math.floor(durationMs / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}
