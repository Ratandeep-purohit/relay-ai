"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { Activity, AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Clock3, RotateCcw, Search } from "lucide-react";
import type { ExecutionRunStatus } from "@/lib/execution/types";
import { loadDrafts } from "@/lib/workflow-storage";
import { loadWorkspace } from "@/lib/api";
import {
  buildExecutionTrends, buildOutcomeDistribution, buildWorkflowPerformance, calculateMonitoringMetrics,
  executionDurationMs, formatDuration, getExecutionRecords, getRunRecoverySteps, selectExecutionHistory,
  type ExecutionRecord, type HistoryFilters,
} from "@/lib/monitoring/analytics";

const statuses: Array<"all" | ExecutionRunStatus> = ["all", "queued", "running", "completed", "partially_completed", "failed", "cancelled", "blocked"];
const statusNames: Record<ExecutionRunStatus, string> = {
  queued: "Queued", running: "Running", completed: "Successful", partially_completed: "Partial", failed: "Failed", cancelled: "Cancelled", blocked: "Blocked",
};
const chartColors = ["#38596c", "#b5665b", "#bf9852", "#8c989d", "#5c8b6d", "#8ba2ac", "#9a8b79"];

function timestamp(value?: string): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "—";
  return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function shortId(value: string): string { return value.length > 16 ? `${value.slice(0, 8)}…${value.slice(-5)}` : value; }

function MetricCard({ label, value, note, icon: Icon }: { label: string; value: string; note: string; icon: typeof Activity }) {
  return <article className="rounded-md border border-[#dfe5e8] bg-white p-3.5 sm:p-4">
    <div className="flex items-center justify-between gap-2"><p className="text-[10px] font-medium text-[#75838b]">{label}</p><Icon size={14} className="text-[#8798a0]" /></div>
    <p className="mt-2 text-[22px] font-semibold tracking-[-0.04em] text-[#243640]">{value}</p>
    <p className="mt-0.5 text-[9px] text-[#919da3]">{note}</p>
  </article>;
}

function ChartCard({ title, detail, children }: { title: string; detail: string; children: ReactNode }) {
  return <section className="rounded-md border border-[#dfe5e8] bg-white p-4 sm:p-5"><div><h2 className="text-[12px] font-semibold text-[#34434b]">{title}</h2><p className="mt-1 text-[9px] text-[#87939b]">{detail}</p></div><div className="mt-4 h-[230px]">{children}</div></section>;
}

const initialFilters: HistoryFilters = { search: "", status: "all", workflowId: "", from: "", through: "", sort: "created_desc", page: 1, pageSize: 10 };

export default function ExecutionMonitoring({ onOpenRun }: { onOpenRun: (workflowId: string, runId: string) => void }) {
  const [drafts, setDrafts] = useState<ReturnType<typeof loadDrafts>["drafts"]>([]);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [storageMessage, setStorageMessage] = useState("");
  const [filters, setFilters] = useState<HistoryFilters>(initialFilters);
  const [selectedRunId, setSelectedRunId] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const result = await loadWorkspace();
        if (!active) return;
        setDrafts(result.drafts);
        setAvailable(true);
        setStorageMessage(result.migrated ? "Imported " + result.migrated + " legacy workflow(s) into SQLite." : "");
      } catch (error) {
        if (!active) return;
        const local = loadDrafts();
        setDrafts(local.drafts);
        setAvailable(false);
        setStorageMessage(error instanceof Error ? error.message : "SQLite backend is unavailable. Showing the browser recovery copy.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, []);

  const records = useMemo(() => available ? getExecutionRecords(drafts) : [], [available, drafts]);
  const metrics = useMemo(() => calculateMonitoringMetrics(records), [records]);
  const trends = useMemo(() => buildExecutionTrends(records), [records]);
  const outcomes = useMemo(() => buildOutcomeDistribution(records).filter((item) => item.count > 0), [records]);
  const workflows = useMemo(() => buildWorkflowPerformance(records), [records]);
  const history = useMemo(() => selectExecutionHistory(records, filters), [records, filters]);
  const selectedRecord = records.find((record) => record.run.id === selectedRunId) ?? null;
  const workflowOptions = useMemo(() => [...new Map(records.map((record) => [record.workflowId, record.workflowName])).entries()], [records]);

  function changeFilter<K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value, ...(key === "page" ? {} : { page: 1 }) }));
  }

  const kpis = [
    ["Total runs", metrics.total.toLocaleString(), "Valid unique saved records", Activity],
    ["Successful", metrics.successful.toLocaleString(), "Completed runs", CheckCircle2],
    ["Failed", metrics.failed.toLocaleString(), "Runs ending in failure", AlertCircle],
    ["Partially completed", metrics.partiallyCompleted.toLocaleString(), "At least one step did not finish", AlertCircle],
    ["Cancelled", metrics.cancelled.toLocaleString(), "Cancelled runs", Activity],
    ["Running", metrics.running.toLocaleString(), "Active persisted runs", RotateCcw],
    ["Success rate", metrics.successRate === null ? "—" : `${(metrics.successRate * 100).toFixed(1)}%`, "Completed ÷ all terminal runs", CheckCircle2],
    ["Average duration", formatDuration(metrics.averageDurationMs), "Started-to-completed time; legacy fallback where needed", Clock3],
  ] as const;

  return <div className="mx-auto max-w-[1500px] space-y-5 px-4 py-6 sm:px-7 lg:px-9">
    <header className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">Workflow operations</p><h1 className="mt-1.5 text-[25px] font-semibold tracking-[-0.04em] text-[#1d2b34]">Execution monitoring</h1><p className="mt-1 text-[11px] text-[#78858d]">SQLite-backed view of saved local simulation runs and their recorded outcomes.</p></div><span className="inline-flex items-center gap-1.5 rounded border border-[#e1e7e8] bg-white px-2.5 py-1.5 text-[9px] font-medium text-[#63757e]"><span className="h-1.5 w-1.5 rounded-full bg-[#7c9b85]" /> SQLite backend</span></header>
    {storageMessage && <div role="status" className={`rounded border px-3 py-2 text-[10px] leading-4 ${available ? "border-[#e8dfc9] bg-[#fcfaf5] text-[#7f704f]" : "border-[#ead8d5] bg-[#fcf7f6] text-[#925f58]"}`}>{storageMessage}{available ? " Invalid records are excluded from metrics." : " Stored metrics are unavailable until browser storage can be read."}</div>}
    {loading ? <section className="rounded-md border border-[#dfe5e8] bg-white p-8 text-center text-[11px] text-[#839098]">Loading saved execution records…</section> : !available ? <section className="rounded-md border border-[#dfe5e8] bg-white p-8 text-center"><AlertCircle size={20} className="mx-auto text-[#a16a61]" /><h2 className="mt-3 text-[12px] font-semibold text-[#43535c]">Monitoring data is unavailable</h2><p className="mt-1 text-[10px] text-[#87939b]">Browser storage could not be read safely. No metrics are shown.</p></section> : <>
      <section aria-label="Execution metrics" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-8">{kpis.map(([label, value, note, icon]) => <MetricCard key={label} label={label} value={value} note={note} icon={icon} />)}</section>
      <div className="rounded border border-[#e1e6e8] bg-[#fbfcfc] px-3 py-2 text-[9px] leading-4 text-[#78868e]">Success rate denominator: terminal runs only (successful, failed, partial, cancelled, and blocked); queued and running records are excluded. Average duration uses started-to-completed time for snapshot-backed runs (legacy records fall back to createdAt); invalid or negative durations are excluded. No saved runs means zero activity; “—” means a metric has no eligible denominator.</div>
      {records.length === 0 ? <section className="rounded-md border border-dashed border-[#d6dfe2] bg-white p-8 text-center"><Activity size={21} className="mx-auto text-[#91a0a7]" /><h2 className="mt-3 text-[12px] font-semibold text-[#43535c]">No saved execution activity</h2><p className="mt-1 text-[10px] text-[#87939b]">Once a local simulation run is saved with a workflow draft, its records will appear here.</p></section> : <>
        <section className="grid gap-4 xl:grid-cols-[1.55fr_1fr]">
          <ChartCard title="Execution trends" detail={`Runs grouped ${trends.grouping === "daily" ? "by day" : "by week (Monday start)"} from recorded creation times.`}>
            <ResponsiveContainer width="100%" height="100%"><LineChart data={trends.points} margin={{ top: 8, right: 12, left: -20, bottom: 4 }}><CartesianGrid stroke="#edf0f1" vertical={false} /><XAxis dataKey="bucket" tick={{ fontSize: 9, fill: "#849199" }} tickLine={false} axisLine={{ stroke: "#e4e9eb" }} minTickGap={24} /><YAxis allowDecimals={false} tick={{ fontSize: 9, fill: "#849199" }} tickLine={false} axisLine={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 9 }} /><Line type="monotone" dataKey="total" name="All runs" stroke="#38596c" strokeWidth={2} dot={false} /><Line type="monotone" dataKey="completed" name="Successful" stroke="#5c8b6d" strokeWidth={2} dot={false} /><Line type="monotone" dataKey="failed" name="Failed" stroke="#b5665b" strokeWidth={2} dot={false} /><Line type="monotone" dataKey="partial" name="Partial" stroke="#bf9852" strokeWidth={2} dot={false} /></LineChart></ResponsiveContainer>
          </ChartCard>
          <ChartCard title="Execution outcomes" detail="Distribution across saved valid run records.">
            {outcomes.length ? <ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={outcomes} dataKey="count" nameKey="label" innerRadius={52} outerRadius={82} paddingAngle={2} label={({ name, value }) => `${name}: ${value}`} labelLine={false}>{outcomes.map((item, index) => <Cell key={item.status} fill={chartColors[index % chartColors.length]} />)}</Pie><Tooltip /><Legend wrapperStyle={{ fontSize: 9 }} /></PieChart></ResponsiveContainer> : <div className="flex h-full items-center justify-center text-[10px] text-[#89959c]">No outcome records yet.</div>}
          </ChartCard>
        </section>
        <section className="grid gap-4 xl:grid-cols-[1fr_1.2fr]">
          <ChartCard title="Retry and recovery" detail="Counts from recorded step attempts and failure states.">
            <div className="grid h-full grid-cols-2 content-center gap-2.5 sm:grid-cols-3">{[
              ["Automatic retries", metrics.automaticRetries], ["Manual retries", metrics.manualRetries], ["Runs needing recovery", metrics.runsRequiringRecovery],
              ["Retryable failed steps", metrics.retryableFailedSteps], ["Non-retryable failed steps", metrics.nonRetryableFailedSteps], ["Manual retry eligible", metrics.manuallyRetryableSteps],
              ["Manual retry allowance exhausted", metrics.exhaustedRetrySteps], ["Runs with skipped dependents", metrics.skippedDependentRuns],
            ].map(([label, count]) => <div key={label} className="rounded border border-[#e8ecee] bg-[#fbfcfc] p-3"><p className="text-[19px] font-semibold text-[#334953]">{count}</p><p className="mt-1 text-[9px] leading-3.5 text-[#849199]">{label}</p></div>)}</div>
          </ChartCard>
          <ChartCard title="Workflow performance" detail="Run count and terminal outcome rate per workflow; success rate uses the terminal-run denominator above.">
            {workflows.length ? <ResponsiveContainer width="100%" height="100%"><BarChart data={workflows.slice(0, 8).map((item) => ({ ...item, label: item.workflowName.length > 22 ? `${item.workflowName.slice(0, 22)}…` : item.workflowName }))} layout="vertical" margin={{ top: 4, right: 12, left: 8, bottom: 4 }}><CartesianGrid stroke="#edf0f1" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 9, fill: "#849199" }} axisLine={false} tickLine={false} /><YAxis type="category" dataKey="label" width={110} tick={{ fontSize: 9, fill: "#667780" }} axisLine={false} tickLine={false} /><Tooltip /><Legend wrapperStyle={{ fontSize: 9 }} /><Bar dataKey="completed" name="Successful" stackId="runs" fill="#5c8b6d" /><Bar dataKey="failed" name="Failed" stackId="runs" fill="#b5665b" /><Bar dataKey="partial" name="Partial" stackId="runs" fill="#bf9852" /></BarChart></ResponsiveContainer> : <div className="flex h-full items-center justify-center text-[10px] text-[#89959c]">No workflow statistics.</div>}
          </ChartCard>
        </section>
        <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white"><div className="border-b border-[#edf0f1] px-4 py-3 sm:px-5"><h2 className="text-[12px] font-semibold text-[#34434b]">Workflow performance detail</h2><p className="mt-1 text-[9px] text-[#87939b]">Failure rate is the share of terminal runs that did not complete successfully.</p></div><div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left"><thead className="bg-[#fafbfb]"><tr>{["Workflow", "Runs", "Success rate", "Failure rate", "Average duration"].map((label) => <th key={label} className="border-b border-[#edf0f1] px-3 py-2 text-[9px] font-semibold text-[#7d8b92]">{label}</th>)}</tr></thead><tbody>{workflows.map((workflow) => <tr key={workflow.workflowId} className="border-b border-[#f0f2f3] last:border-0"><td className="px-3 py-2.5 text-[10px] font-medium text-[#44545d]">{workflow.workflowName}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{workflow.runs}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{workflow.successRate === null ? "—" : `${(workflow.successRate * 100).toFixed(1)}%`}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{workflow.failureRate === null ? "—" : `${(workflow.failureRate * 100).toFixed(1)}%`}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{formatDuration(workflow.averageDurationMs)}</td></tr>)}</tbody></table></div></section>
        <Recovery records={records} onSelect={setSelectedRunId} onOpenRun={onOpenRun} />
        <History records={history.records} allCount={records.length} total={history.total} pages={history.pages} filters={filters} changeFilter={changeFilter} workflowOptions={workflowOptions} selectedRunId={selectedRunId} onSelect={setSelectedRunId} />
        {selectedRecord && <RunDetail record={selectedRecord} onOpenRun={onOpenRun} />}
      </>}
    </>}
  </div>;
}

function Recovery({ records, onSelect, onOpenRun }: { records: ExecutionRecord[]; onSelect: (id: string) => void; onOpenRun: (workflowId: string, runId: string) => void }) {
  const recoveries = records.filter(({ run }) => run.status === "failed" || run.status === "partially_completed" || run.steps.some((step) => step.status === "skipped"));
  return <section className="rounded-md border border-[#dfe5e8] bg-white"><div className="border-b border-[#edf0f1] px-4 py-3 sm:px-5"><h2 className="text-[12px] font-semibold text-[#34434b]">Recovery overview</h2><p className="mt-1 text-[9px] text-[#87939b]">Failed runs, retryable errors, exhausted limits, and skipped dependent steps.</p></div>
    {recoveries.length === 0 ? <p className="px-4 py-5 text-[10px] text-[#87939b]">No saved runs currently need recovery.</p> : <div className="max-h-[440px] divide-y divide-[#edf0f1] overflow-y-auto">{recoveries.map(({ run, workflowId }) => {
      const failed = getRunRecoverySteps(run);
      const retryAvailable = failed.some((item) => item.eligible);
      const skipped = run.steps.filter((step) => step.status === "skipped" && step.dependsOn.length > 0).length;
      return <article key={run.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5"><span className="flex h-7 w-7 items-center justify-center rounded bg-[#fbf1ef] text-[#a4665d]"><AlertCircle size={14} /></span><div className="min-w-[180px] flex-1"><button type="button" onClick={() => onSelect(run.id)} className="text-left text-[10px] font-semibold text-[#40535e] hover:underline">{run.workflowName}</button><p className="mt-0.5 text-[9px] text-[#89959c]">{statusNames[run.status]} · {shortId(run.id)} · {failed.length} failed step{failed.length === 1 ? "" : "s"}{skipped ? ` · ${skipped} skipped dependent` : ""}</p><p className="mt-0.5 text-[9px] text-[#8a6f5d]">{failed.length ? failed.map((item) => `${item.step.stepName}: ${item.eligible ? "retry available" : item.exhausted ? "allowance exhausted" : item.retryable ? "retry unavailable" : "non-retryable"}`).join(" · ") : "Skipped dependent steps recorded"}</p></div><button type="button" onClick={() => onOpenRun(workflowId, run.id)} disabled={!retryAvailable} className="inline-flex h-7 items-center gap-1 rounded border border-[#dfe5e8] px-2.5 text-[9px] font-semibold text-[#53646e] hover:bg-[#f8f9fa] disabled:cursor-not-allowed disabled:opacity-40" title={retryAvailable ? "Open the existing workflow simulation controls" : "No failed step is eligible for manual retry"}><RotateCcw size={11} /> Open recovery</button></article>;
    })}</div>}
  </section>;
}

function History({ records, allCount, total, pages, filters, changeFilter, workflowOptions, selectedRunId, onSelect }: {
  records: ExecutionRecord[]; allCount: number; total: number; pages: number; filters: HistoryFilters;
  changeFilter: <K extends keyof HistoryFilters>(key: K, value: HistoryFilters[K]) => void;
  workflowOptions: Array<[string, string]>; selectedRunId: string; onSelect: (id: string) => void;
}) {
  return <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white"><div className="border-b border-[#edf0f1] px-4 py-3 sm:px-5"><div><h2 className="text-[12px] font-semibold text-[#34434b]">Execution history</h2><p className="mt-1 text-[9px] text-[#87939b]">Showing {total.toLocaleString()} filtered runs out of {allCount.toLocaleString()} valid records.</p></div>
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-6"><label className="relative sm:col-span-2"><span className="sr-only">Search by workflow or run ID</span><Search size={13} className="absolute left-2.5 top-2.5 text-[#95a0a6]" /><input value={filters.search} onChange={(event) => changeFilter("search", event.target.value)} placeholder="Search workflow or run ID" className="h-8 w-full rounded border border-[#e2e7e9] pl-8 pr-2 text-[10px] outline-none focus:border-[#8ca0aa]" /></label>
        <label className="sr-only" htmlFor="monitor-status">Status</label><select id="monitor-status" value={filters.status} onChange={(event) => changeFilter("status", event.target.value as HistoryFilters["status"])} className="h-8 rounded border border-[#e2e7e9] bg-white px-2 text-[10px]">{statuses.map((status) => <option key={status} value={status}>{status === "all" ? "All statuses" : statusNames[status]}</option>)}</select>
        <label className="sr-only" htmlFor="monitor-workflow">Workflow</label><select id="monitor-workflow" value={filters.workflowId} onChange={(event) => changeFilter("workflowId", event.target.value)} className="h-8 rounded border border-[#e2e7e9] bg-white px-2 text-[10px]"><option value="">All workflows</option>{workflowOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
        <label className="sr-only" htmlFor="monitor-from">From date</label><input id="monitor-from" type="date" aria-label="From date" value={filters.from} onChange={(event) => changeFilter("from", event.target.value)} className="h-8 rounded border border-[#e2e7e9] px-2 text-[10px]" />
        <label className="sr-only" htmlFor="monitor-through">Through date</label><input id="monitor-through" type="date" aria-label="Through date" value={filters.through} onChange={(event) => changeFilter("through", event.target.value)} className="h-8 rounded border border-[#e2e7e9] px-2 text-[10px]" />
        <label className="sr-only" htmlFor="monitor-sort">Sort</label><select id="monitor-sort" value={filters.sort} onChange={(event) => changeFilter("sort", event.target.value as HistoryFilters["sort"])} className="h-8 rounded border border-[#e2e7e9] bg-white px-2 text-[10px]"><option value="created_desc">Newest first</option><option value="created_asc">Oldest first</option><option value="duration_desc">Longest duration</option><option value="duration_asc">Shortest duration</option></select>
      </div></div>
    <div className="overflow-x-auto"><table className="w-full min-w-[1060px] border-collapse text-left"><thead className="bg-[#fafbfb]"><tr>{["Run ID", "Workflow", "Status", "Created", "Completed", "Duration", "Steps (ok / fail)", "Auto retries", "Manual retries"].map((label) => <th key={label} className="border-b border-[#edf0f1] px-3 py-2 text-[9px] font-semibold text-[#7d8b92]">{label}</th>)}<th className="border-b border-[#edf0f1] px-3 py-2"><span className="sr-only">Select</span></th></tr></thead><tbody>{records.map(({ run }) => {
      const successSteps = run.steps.filter((step) => step.status === "succeeded").length;
      const failedSteps = run.steps.filter((step) => step.status === "failed").length;
      const automatic = run.steps.reduce((sum, step) => sum + (step.automaticRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "automatic").length), 0);
      const manual = run.steps.reduce((sum, step) => sum + (step.manualRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "manual").length), 0);
      return <tr key={run.id} className={`border-b border-[#f0f2f3] last:border-0 ${selectedRunId === run.id ? "bg-[#f6f9fa]" : "hover:bg-[#fbfcfc]"}`}><td className="px-3 py-2.5 font-mono text-[9px] text-[#53656f]">{shortId(run.id)}</td><td className="max-w-[220px] truncate px-3 py-2.5 text-[10px] text-[#44545d]">{run.workflowName}</td><td className="px-3 py-2.5 text-[9px] text-[#697a83]">{statusNames[run.status]}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{timestamp(run.createdAt)}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{timestamp(run.completedAt)}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{formatDuration(executionDurationMs(run))}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{run.steps.length} ({successSteps} / {failedSteps})</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{automatic}</td><td className="px-3 py-2.5 text-[9px] text-[#77858d]">{manual}</td><td className="px-3 py-2.5"><button type="button" onClick={() => onSelect(run.id)} aria-label={`View details for run ${run.id}`} className="rounded border border-[#e1e6e8] px-2 py-1 text-[9px] font-medium text-[#526670] hover:bg-white">Details</button></td></tr>;
    })}{records.length === 0 && <tr><td colSpan={10} className="px-4 py-8 text-center text-[10px] text-[#89959c]">No runs match these filters.</td></tr>}</tbody></table></div>
    <div className="flex items-center justify-between border-t border-[#edf0f1] px-4 py-2.5"><p className="text-[9px] text-[#849199]">Page {Math.min(filters.page, pages)} of {pages}</p><div className="flex items-center gap-2"><button type="button" disabled={filters.page <= 1} onClick={() => changeFilter("page", filters.page - 1)} aria-label="Previous page" className="rounded border border-[#e1e6e8] p-1.5 text-[#677780] disabled:opacity-40"><ChevronLeft size={13} /></button><button type="button" disabled={filters.page >= pages} onClick={() => changeFilter("page", filters.page + 1)} aria-label="Next page" className="rounded border border-[#e1e6e8] p-1.5 text-[#677780] disabled:opacity-40"><ChevronRight size={13} /></button></div></div>
  </section>;
}

function RunDetail({ record, onOpenRun }: { record: ExecutionRecord; onOpenRun: (workflowId: string, runId: string) => void }) {
  const { run } = record;
  const recovery = getRunRecoverySteps(run);
  const hasEligibleRetry = recovery.some((item) => item.eligible);
  return <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white"><div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3 sm:px-5"><div><p className="text-[9px] uppercase tracking-[0.12em] text-[#89959c]">Execution detail</p><h2 className="mt-1 text-[12px] font-semibold text-[#34434b]">{run.workflowName}</h2><p className="mt-0.5 font-mono text-[9px] text-[#87939b]">Run {run.id} · {statusNames[run.status]}</p></div>{hasEligibleRetry && <button type="button" onClick={() => onOpenRun(record.workflowId, run.id)} className="inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[9px] font-semibold text-white hover:bg-[#294d61]"><RotateCcw size={12} /> Open in builder to retry</button>}</div>
    <div className="grid gap-4 p-4 lg:grid-cols-2 sm:p-5"><div><h3 className="text-[10px] font-semibold text-[#52626b]">Recorded execution timeline</h3>{run.events.length === 0 ? <p className="mt-2 text-[9px] text-[#8b969d]">This legacy run has no recorded events. No timeline events are inferred.</p> : <ol className="mt-2 space-y-0 border-l border-[#dfe6e8] pl-3">{run.events.map((event) => <li key={event.id} className="relative pb-3 last:pb-0"><span className="absolute -left-[17px] top-1 h-2 w-2 rounded-full border border-white bg-[#738c98] ring-1 ring-[#dbe3e6]" /><p className="text-[9px] font-medium text-[#52636c]">{event.type.replaceAll("_", " ")}{event.stepId ? ` · ${run.steps.find((step) => step.stepId === event.stepId)?.stepName ?? event.stepId}` : ""}</p><p className="mt-0.5 text-[8px] text-[#89959c]">{timestamp(event.timestamp)}</p><p className="mt-0.5 text-[9px] leading-4 text-[#78868e]">{event.message}</p></li>)}</ol>}</div>
      <div><h3 className="text-[10px] font-semibold text-[#52626b]">Step outcomes and recovery</h3><ol className="mt-2 space-y-1.5">{run.steps.map((step) => {
        const recoveryStep = recovery.find((item) => item.step.stepId === step.stepId);
        return <li key={step.stepId} className="rounded border border-[#e8ecee] bg-[#fcfdfd] p-2.5"><div className="flex items-center justify-between gap-2"><p className="text-[9px] font-medium text-[#53646e]">{step.order ?? "·"}. {step.stepName}</p><span className="text-[8px] uppercase text-[#829098]">{step.status}</span></div><p className="mt-1 text-[8px] text-[#8b969d]">{step.actionType.replaceAll("_", " ")} · {step.attemptCount} attempts · dependencies: {step.dependsOn.length ? step.dependsOn.join(", ") : "none"}</p>{step.simulatedOutput && <p className="mt-1 text-[8px] leading-3.5 text-[#567163]">{step.simulatedOutput}</p>}{step.error && <p className="mt-1 text-[8px] leading-3.5 text-[#9a625a]">{step.error.message}{step.status === "failed" && recoveryStep ? ` · ${recoveryStep.eligible ? "Manual retry available in workflow builder" : recoveryStep.reason}` : ""}</p>}</li>;
      })}</ol></div></div>
  </section>;
}
