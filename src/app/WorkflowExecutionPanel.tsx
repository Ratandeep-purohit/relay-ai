"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Ban, Check, CircleHelp, Play, RotateCcw } from "lucide-react";
import {
  cancelExecutionRun, checkExecutionEligibility, completeRunningStep, createDryRunPreview,
  createExecutionRun, getManualRetryEligibility, retryFailedStep, startExecutionRun, startNextStep,
  type ExecutionRun,
} from "@/lib/execution";
import type { WorkflowPlan } from "@/lib/workflows";

const statusLabel: Record<ExecutionRun["status"], string> = {
  queued: "Queued", running: "In progress", completed: "Completed locally", partially_completed: "Partially completed",
  failed: "Failed", cancelled: "Cancelled", blocked: "Blocked",
};

export default function WorkflowExecutionPanel({ workflow, onChange, focusRunId }: {
  workflow: WorkflowPlan;
  onChange: (runs: ExecutionRun[]) => void;
  focusRunId?: string;
}) {
  const runs = workflow.executionRuns ?? [];
  const [confirmPreview, setConfirmPreview] = useState(false);
  const [selectedRunId, setSelectedRunId] = useState(focusRunId ?? runs[0]?.id ?? "");
  const eligibility = useMemo(() => checkExecutionEligibility(workflow), [workflow]);
  const preview = useMemo(() => createDryRunPreview(workflow), [workflow]);
  const selectedRun = runs.find((run) => run.id === selectedRunId) ?? runs[0];

  function changeRun(runId: string, updater: (run: ExecutionRun) => ExecutionRun) {
    onChange(runs.map((run) => run.id === runId ? updater(run) : run));
  }

  useEffect(() => {
    if (!selectedRun || !selectedRun.steps.some((step) => step.status === "running")) return;
    const timer = window.setTimeout(() => {
      changeRun(selectedRun.id, (run) => completeRunningStep(run));
    }, 650);
    return () => window.clearTimeout(timer);
  // The pending running step is the only trigger; a changed workflow cannot alter its frozen run inputs.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRun?.id, selectedRun?.steps.map((step) => `${step.status}:${step.attempts.length}`).join("|")]);

  function beginSimulation() {
    const created = createExecutionRun(workflow, { confirmed: confirmPreview });
    if (!created.run) return;
    onChange([created.run, ...runs]);
    setSelectedRunId(created.run.id);
    setConfirmPreview(false);
  }

  function runNextStep() {
    if (!selectedRun) return;
    changeRun(selectedRun.id, (run) => {
      const started = run.status === "queued" ? startExecutionRun(run) : run;
      return startNextStep(started);
    });
  }

  function retryStep(stepId: string) {
    if (!selectedRun) return;
    const retry = getManualRetryEligibility(selectedRun, stepId);
    if (!retry.eligible) return;
    const step = selectedRun.steps.find((item) => item.stepId === stepId);
    if (!window.confirm(`Retry “${step?.stepName ?? "this step"}” as a local simulation? No external action will be performed. This uses one of the three manual retries.`)) return;
    const result = retryFailedStep(selectedRun, stepId, { confirmed: true });
    if (result.run) changeRun(selectedRun.id, () => result.run as ExecutionRun);
  }

  return <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
    <div className="border-b border-[#edf0f1] px-4 py-3 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-[12px] font-semibold text-[#34434b]">Local dry-run simulation</h2><p className="mt-1 text-[9px] text-[#87939b]">Deterministic adapters create illustrative outputs only. No integrations or real business actions are called.</p></div><span className="rounded border border-[#e7ebed] bg-[#fafbfb] px-2 py-1 text-[9px] text-[#77868e]">No external effects</span></div>
    </div>
    <div className="space-y-4 p-4 sm:p-5">
      <div className={`rounded border p-3 ${eligibility.eligible ? "border-[#dce7e3] bg-[#f7faf8]" : "border-[#edd8d4] bg-[#fcf7f6]"}`}>
        <div className="flex items-start gap-2">{eligibility.eligible ? <Check size={14} className="mt-0.5 text-[#568066]" /> : <AlertCircle size={14} className="mt-0.5 text-[#a25e56]" />}<div><p className="text-[10px] font-semibold text-[#465760]">{eligibility.eligible ? "Eligible for local simulation" : "Simulation blocked"}</p>{eligibility.reasons.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[9px] leading-4 text-[#925c55]">{eligibility.reasons.map((reason, index) => <li key={`${reason}-${index}`}>{reason}</li>)}</ul>}</div></div>
      </div>
      <details className="rounded border border-[#e4e9eb] bg-[#fcfdfd]">
        <summary className="cursor-pointer px-3 py-2 text-[10px] font-semibold text-[#53646e]">Review dry-run preview ({preview.steps.length} steps)</summary>
        <div className="border-t border-[#edf0f1] p-3"><p className="text-[9px] text-[#87939b]">{preview.notice}</p><ol className="mt-2 space-y-2">{preview.steps.map((step, index) => <li key={step.stepId} className="rounded border border-[#e8ecee] bg-white p-2"><p className="text-[10px] font-medium text-[#465760]">{index + 1}. {step.name} <span className="font-normal text-[#87939b]">· {step.actionType.replaceAll("_", " ")}</span></p><p className="mt-0.5 text-[9px] text-[#75858e]">Depends on: {step.dependsOn.length ? step.dependsOn.map((id) => workflow.steps.find((candidate) => candidate.id === id)?.name ?? "Missing step").join(", ") : "none"}</p><p className="mt-1 break-words text-[9px] text-[#87939b]">Expected output: {step.expectedOutput}</p></li>)}</ol></div>
      </details>
      <label className="flex cursor-pointer items-start gap-2 text-[9px] leading-4 text-[#65747d]"><input type="checkbox" checked={confirmPreview} onChange={(event) => setConfirmPreview(event.target.checked)} className="mt-0.5 accent-[#36586a]" /><span>I reviewed the preview and understand this is a local simulation. It will not contact services or perform real actions.</span></label>
      <button type="button" onClick={beginSimulation} disabled={!eligibility.eligible || !confirmPreview} className="inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[10px] font-semibold text-white hover:bg-[#294d61] disabled:cursor-not-allowed disabled:opacity-45"><Play size={12} /> Start local simulation</button>

      {runs.length > 0 && <div className="border-t border-[#edf0f1] pt-3">
        <div className="flex flex-wrap items-center gap-2"><label htmlFor="execution-run" className="text-[9px] font-semibold text-[#61717a]">Saved run history</label><select id="execution-run" value={selectedRun?.id ?? ""} onChange={(event) => setSelectedRunId(event.target.value)} className="h-7 min-w-0 flex-1 rounded border border-[#e3e8ea] bg-white px-2 text-[9px] text-[#53636d]">{runs.map((run) => <option key={run.id} value={run.id}>{run.workflowName} · {statusLabel[run.status]} · {new Date(run.createdAt).toLocaleString()}</option>)}</select></div>
        {selectedRun && <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2"><span className="text-[10px] font-semibold text-[#465760]">{statusLabel[selectedRun.status]}</span><span className="text-[9px] text-[#87939b]">{selectedRun.simulationLabel}</span>
            {selectedRun.status === "queued" || selectedRun.status === "running" ? <><button type="button" onClick={runNextStep} disabled={selectedRun.steps.some((step) => step.status === "running")} className="ml-auto inline-flex h-7 items-center gap-1 rounded border border-[#dfe5e8] px-2 text-[9px] font-semibold text-[#53646e] disabled:opacity-40"><Play size={11} /> Run next step</button><button type="button" onClick={() => changeRun(selectedRun.id, cancelExecutionRun)} className="inline-flex h-7 items-center gap-1 rounded border border-[#e8d8d5] px-2 text-[9px] font-semibold text-[#9b655e]"><Ban size={11} /> Cancel</button></> : null}
          </div>
          <div className="rounded border border-[#e8ecee] bg-[#fbfcfc] p-2.5"><p className="text-[10px] font-semibold text-[#465760]">Original workflow: {selectedRun.workflowName}</p><p className="mt-0.5 text-[9px] text-[#87939b]">Workflow ID {selectedRun.workflowId} · Run created {new Date(selectedRun.createdAt).toLocaleString()}</p>{selectedRun.snapshotVersion === 1 && selectedRun.executionSnapshot ? <><p className="mt-1 text-[9px] text-[#75858e]">Snapshot v{selectedRun.snapshotVersion} · Workflow fingerprint <span title={selectedRun.snapshotFingerprint}>{selectedRun.snapshotFingerprint?.slice(0, 24)}…</span></p><p className="mt-0.5 text-[9px] text-[#75858e]">Frozen retry limit: {selectedRun.executionSnapshot.settings.retryLimit} automatic retries · Approval required: {selectedRun.executionSnapshot.approvalContext.required ? "Yes" : "No"}</p><details className="mt-1"><summary className="cursor-pointer text-[9px] text-[#718089]">Frozen policy and planning context</summary><div className="mt-1 space-y-1 text-[9px] leading-4 text-[#75858e]"><p>Configured policies: {selectedRun.executionSnapshot.businessPolicies.length}</p><p>Assumptions: {selectedRun.executionSnapshot.planningContext.assumptions.join(" · ") || "None recorded"}</p><p>Warnings: {selectedRun.executionSnapshot.planningContext.warnings.join(" · ") || "None recorded"}</p><p>Clarifications: {selectedRun.executionSnapshot.planningContext.clarifications.length}</p></div></details></> : <p className="mt-1 text-[9px] text-[#8c7a59]">Legacy run · historical snapshot was not recorded. No snapshot has been fabricated.</p>}</div>
          <ol className="space-y-1.5">{selectedRun.steps.map((step, index) => {
            const retry = getManualRetryEligibility(selectedRun, step.stepId);
            const manualRetries = step.manualRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "manual").length;
            const automaticRetries = step.automaticRetryCount ?? step.attempts.filter((attempt) => attempt.retryType === "automatic").length;
            return <li key={`${selectedRun.id}-${step.stepId}`} className="rounded border border-[#e8ecee] p-2"><div className="flex flex-wrap items-center gap-2"><span className="text-[9px] font-semibold text-[#8c989f]">{index + 1}</span><span className="min-w-0 flex-1 text-[10px] font-medium text-[#465760]">{step.stepName}</span><span className={`rounded px-1.5 py-0.5 text-[8px] font-medium ${step.status === "succeeded" ? "bg-[#edf6f0] text-[#568066]" : step.status === "failed" ? "bg-[#fcf2f0] text-[#9a625a]" : "bg-[#f2f4f5] text-[#77868e]"}`}>{step.status}</span></div>
              <p className="mt-1 text-[9px] leading-4 text-[#75858e]">Attempts: {step.attemptCount} · Automatic retries: {automaticRetries} · Manual retries: {manualRetries}/3 ({Math.max(0, 3 - manualRetries)} remaining){step.dependsOn.length ? ` · Depends on ${step.dependsOn.join(", ")}` : " · No dependencies"}</p>
              {step.status === "failed" && <div className="mt-1 flex flex-wrap items-center gap-2"><p className={`flex-1 text-[9px] leading-4 ${retry.eligible ? "text-[#568066]" : "text-[#9a625a]"}`}>Manual retry {retry.eligible ? "eligible" : "unavailable"}: {retry.reason}</p><button type="button" onClick={() => retryStep(step.stepId)} disabled={!retry.eligible} className="inline-flex h-7 items-center gap-1 rounded border border-[#dfe5e8] px-2 text-[9px] font-semibold text-[#53646e] disabled:cursor-not-allowed disabled:opacity-40"><RotateCcw size={10} /> Retry locally</button></div>}
              <details className="mt-1"><summary className="cursor-pointer text-[9px] text-[#718089]">Frozen input snapshot</summary><pre className="mt-1 overflow-x-auto rounded bg-[#fafbfb] p-2 text-[8px] leading-3.5 text-[#75858e]">{JSON.stringify(step.inputSnapshot, null, 2)}</pre></details>
              {step.simulatedOutput && <p className="mt-1 text-[9px] leading-4 text-[#49665a]">{step.simulatedOutput}</p>}{step.error && <p className="mt-1 text-[9px] leading-4 text-[#9a625a]">{step.error.message}</p>}
              <details className="mt-1"><summary className="cursor-pointer text-[9px] text-[#718089]">Attempt history ({step.attempts.length})</summary><ol className="mt-1 space-y-1.5">{step.attempts.map((attempt) => <li key={attempt.id} className="rounded bg-[#fafbfb] p-2 text-[8px] leading-3.5 text-[#75858e]"><p className="font-medium text-[#596a73]">Attempt {attempt.attemptNumber} · {attempt.retryType ?? "legacy type not recorded"} · {attempt.status} · {new Date(attempt.startedAt).toLocaleString()}</p><p className="break-all">Idempotency key: {attempt.idempotencyKey}</p>{attempt.simulatedOutput && <p className="mt-0.5 text-[#49665a]">{attempt.simulatedOutput}</p>}{attempt.error && <p className="mt-0.5 text-[#9a625a]">{attempt.error.message} · {attempt.error.retryable ? "retryable" : "not retryable"}</p>}</li>)}</ol></details>
            </li>;
          })}</ol>
          <details><summary className="cursor-pointer text-[9px] font-medium text-[#718089]">Run event history ({selectedRun.events.length})</summary><ol className="mt-1 space-y-1 text-[9px] text-[#87939b]">{selectedRun.events.map((event) => <li key={event.id}>{new Date(event.timestamp).toLocaleTimeString()} · {event.message}</li>)}</ol></details>
          <p className="flex items-start gap-1.5 text-[8px] leading-3.5 text-[#98a2a8]"><CircleHelp size={10} className="mt-0.5 shrink-0" />Run records are stored with this local workflow when you save or update the draft. Retryable local errors may trigger additional attempts up to the configured limit, each with a new idempotency key.</p>
        </div>}
      </div>}
    </div>
  </section>;
}
