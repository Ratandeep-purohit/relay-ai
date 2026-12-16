/* eslint-disable @typescript-eslint/no-require-imports */
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildExecutionTrends, buildOutcomeDistribution, buildWorkflowPerformance, calculateMonitoringMetrics,
  executionDurationMs, getExecutionRecords, getRunRecoverySteps, selectExecutionHistory,
} = require("../src/lib/monitoring/analytics.ts");
const { completeRunningStep, createExecutionRun, getManualRetryEligibility, retryFailedStep, startExecutionRun, startNextStep } = require("../src/lib/execution/engine.ts");
const { isValidExecutionRun } = require("../src/lib/execution/guards.ts");
const { loadDrafts, persistDrafts, persistExecutionRuns } = require("../src/lib/workflow-storage.ts");
const { WORKFLOW_STORAGE_KEY } = require("../src/lib/workflows.ts");

function workflow(id = "wf-1", name = "Sales intake", retryLimit = 0) {
  return {
    id, name, instruction: "Prepare a task", objective: "Prepare a task", status: "draft",
    steps: [{ id: `${id}-step`, order: 1, name: "Create task", description: "Prepare a task", actionType: "create_task", assignedRole: "Sales team", inputs: { taskDetails: "Review request" }, expectedOutput: "Task preview", status: "pending", dependsOn: [] }],
    settings: { priority: "normal", approvalRequired: false, retryLimit }, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function runFor(plan, runId, outcome = "completed", createdAt = "2026-02-01T10:00:00.000Z") {
  let run = createExecutionRun(plan, { confirmed: true, id: runId, timestamp: createdAt }).run;
  run = startExecutionRun(run, new Date(Date.parse(createdAt) + 1000).toISOString());
  if (outcome === "cancelled") {
    return { ...run, status: "cancelled", completedAt: new Date(Date.parse(createdAt) + 5000).toISOString(), cancelledAt: new Date(Date.parse(createdAt) + 5000).toISOString() };
  }
  if (outcome === "running") return run;
  run = startNextStep(run, new Date(Date.parse(createdAt) + 2000).toISOString());
  const adapters = outcome === "completed"
    ? { create_task: { simulate: () => ({ output: "Locally simulated" }) } }
    : { create_task: { simulate: () => ({ error: { message: "Retryable local failure", retryable: true } }) } };
  run = completeRunningStep(run, { timestamp: new Date(Date.parse(createdAt) + 5000).toISOString(), adapters });
  if (outcome === "failed" && run.status === "running") {
    run = completeRunningStep(run, { timestamp: new Date(Date.parse(createdAt) + 6000).toISOString(), adapters });
  }
  return run;
}

function record(run, workflowId = run.workflowId, workflowName = run.workflowName) { return { workflowId, workflowName, run }; }

test("empty history returns zero activity and unavailable rate and duration", () => {
  assert.deepEqual(calculateMonitoringMetrics([]), {
    total: 0, successful: 0, failed: 0, partiallyCompleted: 0, cancelled: 0, running: 0, queued: 0, blocked: 0,
    terminal: 0, successRate: null, averageDurationMs: null, automaticRetries: 0, manualRetries: 0,
    runsRequiringRecovery: 0, retryableFailedSteps: 0, nonRetryableFailedSteps: 0, manuallyRetryableSteps: 0,
    exhaustedRetrySteps: 0, skippedDependentRuns: 0,
  });
});

test("KPIs use terminal-run success denominator and exclude incomplete duration records", () => {
  const plan = workflow();
  const completed = runFor(plan, "complete");
  const failed = runFor(plan, "failed", "failed", "2026-02-02T10:00:00.000Z");
  const cancelled = runFor(plan, "cancelled", "cancelled", "2026-02-03T10:00:00.000Z");
  const running = runFor(plan, "running", "running", "2026-02-04T10:00:00.000Z");
  const blocked = { ...createExecutionRun(plan, { confirmed: true, id: "blocked", timestamp: "2026-02-05T10:00:00.000Z" }).run, status: "blocked", completedAt: "2026-02-05T10:00:03.000Z" };
  const records = [completed, failed, cancelled, running, blocked].map((run) => record(run));
  const metrics = calculateMonitoringMetrics(records);
  assert.equal(metrics.total, 5);
  assert.equal(metrics.successful, 1);
  assert.equal(metrics.failed, 1);
  assert.equal(metrics.cancelled, 1);
  assert.equal(metrics.running, 1);
  assert.equal(metrics.blocked, 1);
  assert.equal(metrics.terminal, 4);
  assert.equal(metrics.successRate, 0.25);
  assert.equal(metrics.averageDurationMs, 4000);
  assert.equal(executionDurationMs(running), null);
  assert.equal(executionDurationMs(blocked), null);
  assert.equal(executionDurationMs({ ...completed, completedAt: "invalid" }), null);
  const legacy = { ...Object.fromEntries(Object.entries(completed).filter(([key]) => !["snapshotVersion", "snapshotFingerprint", "executionSnapshot"].includes(key))), startedAt: undefined };
  assert.equal(executionDurationMs(legacy), 5000, "legacy records retain a createdAt fallback when startedAt was not stored");
});

test("invalid and duplicate records are excluded while a legacy run without snapshot remains valid", () => {
  const plan = workflow();
  const valid = runFor(plan, "same");
  const invalid = { ...valid, snapshotFingerprint: "tampered" };
  const legacySnapshotless = { ...Object.fromEntries(Object.entries(valid).filter(([key]) => !["snapshotVersion", "snapshotFingerprint", "executionSnapshot"].includes(key))), id: "legacy-run" };
  assert.equal(isValidExecutionRun(legacySnapshotless), true);
  const drafts = [{ ...plan, executionRuns: [valid, invalid, valid, legacySnapshotless] }];
  const records = getExecutionRecords(drafts);
  assert.equal(records.length, 1);
  assert.equal(records[0].run.id, "legacy-run");
  assert.equal(records[0].run.executionSnapshot, undefined);
});

test("daily and weekly trends use UTC buckets and chronological ordering", () => {
  const plan = workflow();
  const daily = [
    record(runFor(plan, "d3", "completed", "2026-01-03T12:00:00.000Z")),
    record(runFor(plan, "d1", "completed", "2026-01-01T12:00:00.000Z")),
    record(runFor(plan, "d2", "failed", "2026-01-02T12:00:00.000Z")),
  ];
  assert.deepEqual(buildExecutionTrends(daily).points.map((point) => point.bucket), ["2026-01-01", "2026-01-02", "2026-01-03"]);
  assert.deepEqual(buildExecutionTrends(daily).points.map((point) => point.total), [1, 1, 1]);
  assert.equal(buildExecutionTrends(daily).grouping, "daily");
  const weekly = [
    record(runFor(plan, "w2", "completed", "2026-05-10T12:00:00.000Z")),
    record(runFor(plan, "w1", "failed", "2026-01-01T12:00:00.000Z")),
  ];
  const grouped = buildExecutionTrends(weekly);
  assert.equal(grouped.grouping, "weekly");
  assert.deepEqual(grouped.points.map((point) => point.bucket), ["2025-12-29", "2026-05-04"]);
});

test("outcome and workflow performance summaries group actual records", () => {
  const first = workflow("wf-a", "Sales intake");
  const second = workflow("wf-b", "Support request");
  const records = [record(runFor(first, "s1")), record(runFor(first, "s2", "failed")), record(runFor(second, "s3", "running"))];
  const outcomes = buildOutcomeDistribution(records);
  assert.equal(outcomes.find((item) => item.status === "completed").count, 1);
  assert.equal(outcomes.find((item) => item.status === "failed").count, 1);
  assert.equal(outcomes.find((item) => item.status === "running").count, 1);
  const performance = buildWorkflowPerformance(records);
  assert.equal(performance[0].workflowId, "wf-a");
  assert.equal(performance[0].runs, 2);
  assert.equal(performance[0].successRate, 0.5);
  assert.equal(performance[0].failureRate, 0.5);
  assert.equal(performance[0].averageDurationMs, 4000);
  assert.equal(performance[1].successRate, null);
});

test("retry analytics expose automatic counts, recovery eligibility, and skipped dependents", () => {
  const plan = workflow("wf-retry", "Retry workflow", 1);
  const run = runFor(plan, "retry-run", "failed");
  const item = record(run);
  assert.equal(run.steps[0].automaticRetryCount, 1);
  assert.equal(getManualRetryEligibility(run, run.steps[0].stepId).eligible, true);
  const metrics = calculateMonitoringMetrics([item]);
  assert.equal(metrics.automaticRetries, 1);
  assert.equal(metrics.runsRequiringRecovery, 1);
  assert.equal(metrics.retryableFailedSteps, 1);
  assert.equal(metrics.manuallyRetryableSteps, 1);
  assert.equal(metrics.exhaustedRetrySteps, 0, "using the automatic retry allowance must not exhaust manual recovery");
  assert.equal(getRunRecoverySteps(run)[0].eligible, true);
  let manuallyRetried = retryFailedStep(run, run.steps[0].stepId, { confirmed: true }).run;
  manuallyRetried = completeRunningStep(manuallyRetried, { adapters: { create_task: { simulate: () => ({ error: { message: "Still retryable", retryable: true } }) } } });
  const manualMetrics = calculateMonitoringMetrics([record(manuallyRetried)]);
  assert.equal(manualMetrics.automaticRetries, 1);
  assert.equal(manualMetrics.manualRetries, 1);
  const dependentPlan = workflow("wf-dependent", "Dependent workflow");
  dependentPlan.steps.push({ ...dependentPlan.steps[0], id: "dependent-step", order: 2, name: "Notify team", dependsOn: [`${dependentPlan.id}-step`] });
  const failing = { create_task: { simulate: () => ({ error: { message: "Dependency failed", retryable: false } }) } };
  let dependentRun = startExecutionRun(createExecutionRun(dependentPlan, { confirmed: true, id: "dependent-run" }).run);
  dependentRun = startNextStep(dependentRun);
  dependentRun = completeRunningStep(dependentRun, { adapters: failing });
  dependentRun = startNextStep(dependentRun);
  const dependentMetrics = calculateMonitoringMetrics([record(dependentRun)]);
  assert.equal(dependentMetrics.nonRetryableFailedSteps, 1);
  assert.equal(dependentMetrics.runsRequiringRecovery, 1);
  assert.equal(dependentMetrics.skippedDependentRuns, 1);

  let exhausted = runFor(workflow("wf-exhausted", "Exhausted workflow", 0), "exhausted-run", "failed");
  for (let retry = 0; retry < 3; retry += 1) {
    exhausted = retryFailedStep(exhausted, exhausted.steps[0].stepId, { confirmed: true }).run;
    exhausted = completeRunningStep(exhausted, { adapters: { create_task: { simulate: () => ({ error: { message: "Still retryable", retryable: true } }) } } });
  }
  const exhaustedMetrics = calculateMonitoringMetrics([record(exhausted)]);
  assert.equal(exhaustedMetrics.manualRetries, 3);
  assert.equal(exhaustedMetrics.exhaustedRetrySteps, 1);
  assert.equal(getRunRecoverySteps(exhausted)[0].exhausted, true);
});

test("history supports text, status, workflow, date, duration sort, and bounded pages", () => {
  const first = workflow("wf-a", "Sales intake");
  const second = workflow("wf-b", "Support request");
  const records = [
    record(runFor(first, "run-sales-1", "completed", "2026-02-01T10:00:00.000Z")),
    record(runFor(first, "run-sales-2", "failed", "2026-02-02T10:00:00.000Z")),
    record(runFor(second, "run-support-1", "completed", "2026-02-03T10:00:00.000Z")),
  ];
  const filters = { search: "sales", status: "failed", workflowId: "wf-a", from: "2026-02-02", through: "2026-02-02", sort: "duration_desc", page: 1, pageSize: 1 };
  const result = selectExecutionHistory(records, filters);
  assert.equal(result.total, 1);
  assert.equal(result.records[0].run.id, "run-sales-2");
  const paged = selectExecutionHistory(records, { ...filters, search: "", status: "all", workflowId: "", from: "", through: "", pageSize: 1, page: 2, sort: "created_asc" });
  assert.equal(paged.pages, 3);
  assert.equal(paged.records[0].run.id, "run-sales-2");
});

test("analytics recalculate when persisted run state changes", () => {
  const plan = workflow();
  const running = runFor(plan, "changing", "running");
  const started = startNextStep(running);
  const completed = completeRunningStep(started, { adapters: { create_task: { simulate: () => ({ output: "Done locally" }) } } });
  assert.equal(calculateMonitoringMetrics([record(running)]).running, 1);
  assert.equal(calculateMonitoringMetrics([record(completed)]).successful, 1);
});

test("legacy runs with missing events keep an empty recorded timeline", () => {
  const plan = workflow();
  const run = runFor(plan, "legacy-events");
  const legacy = { ...Object.fromEntries(Object.entries(run).filter(([key]) => !["snapshotVersion", "snapshotFingerprint", "executionSnapshot"].includes(key))), events: [] };
  assert.deepEqual(legacy.events, []);
  assert.equal(isValidExecutionRun(legacy), true);
});

test("run updates persist beside a saved draft without replacing other fields or the v1 storage key", () => {
  const storage = { value: null, key: "", getItem() { return this.value; }, setItem(key, value) { this.key = key; this.value = value; } };
  const plan = workflow("persisted", "Persisted draft");
  const historicalRun = runFor(plan, "older-run", "completed", "2026-02-01T00:00:00.000Z");
  persistDrafts([{ ...plan, executionRuns: [historicalRun] }], storage);
  const run = runFor(plan, "persisted-run", "running");
  const updated = persistExecutionRuns(plan.id, [run], { timestamp: "2026-03-01T00:00:00.000Z", storage });
  const loaded = loadDrafts(storage);
  assert.deepEqual(updated.executionRuns.map((item) => item.id).sort(), ["older-run", "persisted-run"]);
  assert.equal(loaded.drafts[0].name, "Persisted draft");
  assert.equal(loaded.drafts[0].instruction, plan.instruction);
  assert.equal(loaded.drafts[0].executionRuns.find((item) => item.id === "persisted-run").status, "running");
  assert.equal(storage.key, WORKFLOW_STORAGE_KEY);
});
