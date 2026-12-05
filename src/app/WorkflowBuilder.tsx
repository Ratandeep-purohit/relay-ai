"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle, ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown, CircleHelp,
  FilePlus2, FileText, LoaderCircle, Plus, Save, ShieldCheck, Trash2, Workflow, X,
} from "lucide-react";
import {
  ACTION_LABELS, createId, createPlan, EXAMPLE_INSTRUCTIONS, normalizeStepOrder,
  readDrafts, validateWorkflow, writeDrafts,
  type WorkflowActionType, type WorkflowPlan, type WorkflowStep,
} from "@/lib/workflows";

const actionTypes = Object.keys(ACTION_LABELS) as WorkflowActionType[];
const lifecycle = ["Understand", "Plan", "Validate", "Approve", "Execute", "Monitor"];

function newStep(order: number): WorkflowStep {
  return {
    id: createId(), order, name: "New workflow step", description: "Describe what this step should accomplish.",
    actionType: "generic_action", assignedRole: "Workflow owner", inputs: {}, expectedOutput: "Output to be reviewed",
    status: "pending",
  };
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export default function WorkflowBuilder() {
  const [plan, setPlan] = useState<WorkflowPlan | null>(null);
  const [drafts, setDrafts] = useState<WorkflowPlan[]>([]);
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [plannerState, setPlannerState] = useState<"idle" | "planning" | "ready">("idle");
  const [message, setMessage] = useState("");
  const [storageError, setStorageError] = useState("");
  const [isStorageReady, setIsStorageReady] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        setDrafts(readDrafts());
      } catch {
        setStorageError("Browser storage is unavailable. You can still build and validate a workflow in this session.");
      } finally {
        setIsStorageReady(true);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const validation = useMemo(() => plan ? validateWorkflow(plan) : null, [plan]);

  function generatePlan() {
    setMessage("");
    if (!name.trim() || !instruction.trim()) {
      setPlan(createPlan(name, instruction));
      setPlannerState("ready");
      return;
    }
    setPlannerState("planning");
    window.setTimeout(() => {
      setPlan(createPlan(name, instruction));
      setPlannerState("ready");
      setMessage("Illustrative plan created by the local example planner.");
    }, 280);
  }

  function updatePlan(updater: (current: WorkflowPlan) => WorkflowPlan) {
    setPlan((current) => current ? { ...updater(current), updatedAt: new Date().toISOString() } : current);
    setMessage("");
  }

  function updateStep(stepId: string, changes: Partial<WorkflowStep>) {
    updatePlan((current) => ({ ...current, steps: current.steps.map((step) => step.id === stepId ? { ...step, ...changes } : step) }));
  }

  function moveStep(index: number, offset: -1 | 1) {
    if (!plan) return;
    const target = index + offset;
    if (target < 0 || target >= plan.steps.length) return;
    const steps = [...plan.steps];
    [steps[index], steps[target]] = [steps[target], steps[index]];
    updatePlan((current) => ({ ...current, steps: normalizeStepOrder(steps) }));
  }

  function saveDraft() {
    if (!plan) return;
    const errors = validateWorkflow(plan).errors;
    if (errors.length) {
      setMessage("Fix the validation items before saving this draft.");
      return;
    }
    const updated = { ...plan, status: "draft" as const, updatedAt: new Date().toISOString() };
    const next = [updated, ...drafts.filter((draft) => draft.id !== updated.id)];
    try {
      writeDrafts(next);
      setPlan(updated);
      setDrafts(next);
      setStorageError("");
      setMessage("Draft saved in this browser.");
    } catch {
      setStorageError("Could not save to browser storage. Check available storage and try again.");
    }
  }

  function loadDraft(draft: WorkflowPlan) {
    setPlan(draft);
    setName(draft.name);
    setInstruction(draft.instruction);
    setPlannerState("ready");
    setShowDrafts(false);
    setMessage(`Loaded “${draft.name}”.`);
  }

  function deleteDraft(draft: WorkflowPlan) {
    if (!window.confirm(`Delete the saved draft “${draft.name}”? This cannot be undone.`)) return;
    const next = drafts.filter((item) => item.id !== draft.id);
    try {
      writeDrafts(next);
      setDrafts(next);
      if (plan?.id === draft.id) setPlan(null);
      setMessage(`Deleted “${draft.name}”.`);
    } catch {
      setStorageError("Could not update browser storage. The saved draft was not deleted.");
    }
  }

  function startNew() {
    setPlan(null);
    setName("");
    setInstruction("");
    setPlannerState("idle");
    setMessage("");
    setShowDrafts(false);
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-5 py-7 sm:px-8 lg:px-10 lg:py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">Build and review</p>
          <h1 className="mt-2 text-[27px] font-semibold tracking-[-0.045em] text-[#1d2b34] sm:text-[30px]">Workflow builder</h1>
          <p className="mt-1.5 text-[13px] text-[#78858d]">Turn a business instruction into an editable, structured workflow draft.</p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <button onClick={() => setShowDrafts((value) => !value)} className="inline-flex h-9 items-center gap-2 rounded-md border border-[#dfe5e8] bg-white px-3 text-[12px] font-medium text-[#53646e] hover:bg-[#f8f9fa]">
              <FileText size={14} /> Saved drafts <span className="rounded bg-[#f1f4f5] px-1.5 py-0.5 text-[10px]">{drafts.length}</span><ChevronDown size={13} />
            </button>
            {showDrafts && <div className="absolute right-0 z-20 mt-2 w-[min(360px,calc(100vw-2.5rem))] rounded-lg border border-[#e1e6e8] bg-white p-2 shadow-lg">
              <div className="flex items-center justify-between px-2 py-1.5"><p className="text-[11px] font-semibold text-[#53616a]">Saved in this browser</p><button aria-label="Close saved drafts" onClick={() => setShowDrafts(false)} className="rounded p-1 text-[#86939a] hover:bg-[#f3f5f6]"><X size={14} /></button></div>
              {!isStorageReady ? <p className="p-3 text-xs text-[#87939b]">Loading drafts…</p> : drafts.length === 0 ? <p className="p-3 text-xs text-[#87939b]">No saved drafts yet.</p> : <div className="max-h-72 overflow-y-auto">{drafts.map((draft) => <div key={draft.id} className="flex items-center gap-2 rounded-md px-2 py-2 hover:bg-[#f7f9fa]"><button onClick={() => loadDraft(draft)} className="min-w-0 flex-1 text-left"><span className="block truncate text-xs font-medium text-[#35444d]">{draft.name}</span><span className="mt-1 block text-[10px] text-[#929da4]">{draft.steps.length} steps · Updated {formatUpdatedAt(draft.updatedAt)}</span></button><button aria-label={`Delete ${draft.name}`} onClick={() => deleteDraft(draft)} className="rounded p-1.5 text-[#9b7370] hover:bg-[#f8efee]"><Trash2 size={14} /></button></div>)}</div>}
            </div>}
          </div>
          <button onClick={startNew} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#203d4e] px-3.5 text-[12px] font-semibold text-white hover:bg-[#294d61]"><FilePlus2 size={14} /> New workflow</button>
        </div>
      </div>

      <div aria-label="Workflow lifecycle" className="overflow-x-auto rounded-lg border border-[#e2e7e9] bg-white px-4 py-3">
        <div className="flex min-w-[640px] items-center justify-between gap-2">{lifecycle.map((stage, index) => <div key={stage} className="flex flex-1 items-center gap-2"><div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold ${index < 2 ? "border-[#b9cbd3] bg-[#eef3f5] text-[#365466]" : "border-[#e3e7e9] bg-[#fafbfb] text-[#9aa4aa]"}`}>{index < 2 ? <Check size={13} /> : `0${index + 1}`}</div><div className="min-w-0"><p className={`text-[11px] font-semibold ${index < 2 ? "text-[#435c6a]" : "text-[#87939b]"}`}>{stage}</p>{index > 1 && <p className="text-[9px] text-[#a0a9ae]">Planned</p>}</div>{index < lifecycle.length - 1 && <div className="mx-1 h-px flex-1 bg-[#e8ecee]" />}</div>)}</div>
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_330px]">
        <div className="space-y-5">
          <section className="overflow-hidden rounded-lg border border-[#dfe5e8] bg-white shadow-[0_1px_2px_rgba(20,35,45,0.03)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-5 py-4 sm:px-6"><div><div className="flex items-center gap-2 text-[13px] font-semibold text-[#263640]"><Workflow size={15} className="text-[#557181]" /> Workflow request</div><p className="mt-1 text-[11px] text-[#87939b]">Describe the outcome and give this workflow a name.</p></div><span className="rounded border border-[#e7ebed] bg-[#fafbfb] px-2 py-1 text-[10px] text-[#87939b]">Local prototype planner</span></div>
            <div className="space-y-4 p-5 sm:p-6">
              <div><label htmlFor="workflow-name" className="mb-1.5 block text-[11px] font-semibold text-[#4b5b65]">Workflow name</label><input id="workflow-name" value={name} onChange={(event) => { setName(event.target.value); updatePlan((current) => ({ ...current, name: event.target.value })); }} placeholder="e.g. Customer quotation request" className="h-10 w-full rounded-md border border-[#e0e5e7] bg-white px-3 text-[13px] text-[#34434c] outline-none placeholder:text-[#a2acb2] focus:border-[#8199a5] focus:ring-2 focus:ring-[#e8eff2]" /></div>
              <div><div className="mb-1.5 flex items-center justify-between"><label htmlFor="workflow-instruction" className="text-[11px] font-semibold text-[#4b5b65]">Business instruction</label><span className="text-[10px] text-[#9aa4aa]">Natural language</span></div><textarea id="workflow-instruction" value={instruction} onChange={(event) => { setInstruction(event.target.value); updatePlan((current) => ({ ...current, instruction: event.target.value })); }} rows={4} placeholder="Describe the request, the work that should happen, and the desired outcome…" className="w-full resize-y rounded-md border border-[#e0e5e7] bg-white px-3 py-2.5 text-[13px] leading-5 text-[#34434c] outline-none placeholder:text-[#a2acb2] focus:border-[#8199a5] focus:ring-2 focus:ring-[#e8eff2]" /></div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf0f1] pt-4"><p className="max-w-lg text-[10px] leading-4 text-[#87939b]">Local example planner only. No AI model, backend, or external actions are connected.</p><button onClick={generatePlan} disabled={plannerState === "planning"} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#203d4e] px-4 text-[12px] font-semibold text-white transition hover:bg-[#294d61] disabled:opacity-60">{plannerState === "planning" ? <LoaderCircle size={14} className="animate-spin" /> : <ArrowRight size={14} />}{plannerState === "planning" ? "Building plan…" : "Generate workflow plan"}</button></div>
              <div className="border-t border-[#f0f2f3] pt-3"><p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.1em] text-[#97a1a7]">Start with an example</p><div className="flex flex-wrap gap-2">{EXAMPLE_INSTRUCTIONS.map((example, index) => <button key={example} onClick={() => { setInstruction(example); if (!name.trim()) setName(["Customer quotation request", "Customer support request", "Employee onboarding", "Purchase order approval", "Sales follow-up"][index]); updatePlan((current) => ({ ...current, instruction: example })); }} className="rounded border border-[#e4e9eb] bg-[#fbfcfc] px-2.5 py-1.5 text-left text-[10px] text-[#61717a] hover:border-[#cbd7dc] hover:bg-[#f5f8f9]">{["Quotation", "Customer support", "Employee onboarding", "Purchase order", "Sales follow-up"][index]}</button>)}</div></div>
            </div>
          </section>

          {message && <div role="status" className={`flex items-center gap-2 rounded-md border px-3 py-2.5 text-[11px] ${message.startsWith("Fix") ? "border-[#edd8d4] bg-[#fcf5f4] text-[#9a6058]" : "border-[#dce7e3] bg-[#f5faf7] text-[#49665a]"}`}><Check size={14} />{message}</div>}
          {storageError && <div role="alert" className="flex items-start gap-2 rounded-md border border-[#edd8d4] bg-[#fcf5f4] p-3 text-[11px] leading-4 text-[#925c55]"><AlertCircle size={14} className="mt-0.5 shrink-0" />{storageError}</div>}

          {plan && <section className="overflow-hidden rounded-lg border border-[#dfe5e8] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-5 py-4 sm:px-6"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-[14px] font-semibold text-[#293943]">Plan editor</h2><span className="rounded border border-[#e7ebed] bg-[#fafbfb] px-2 py-0.5 text-[9px] uppercase tracking-wide text-[#87939b]">Editable draft</span></div><p className="mt-1 text-[11px] text-[#87939b]">{plan.steps.length} steps · Reorder and edit each step before saving.</p></div><button onClick={() => updatePlan((current) => ({ ...current, steps: normalizeStepOrder([...current.steps, newStep(current.steps.length + 1)]) }))} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#dfe5e8] bg-white px-3 text-[11px] font-semibold text-[#496373] hover:bg-[#f7f9fa]"><Plus size={14} /> Add step</button></div>
            {plan.steps.length === 0 ? <div className="p-10 text-center"><p className="text-[13px] font-medium text-[#586972]">No steps in this plan</p><p className="mt-1 text-[11px] text-[#96a0a6]">Add a step to continue editing.</p></div> : <ol className="divide-y divide-[#edf0f1]">{plan.steps.map((step, index) => <li key={step.id} className="p-4 sm:p-5"><div className="flex items-start gap-3"><span className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#eef3f5] text-[11px] font-semibold text-[#496575]">{String(index + 1).padStart(2, "0")}</span><div className="min-w-0 flex-1 space-y-3"><div className="grid gap-3 md:grid-cols-2"><div><label htmlFor={`step-name-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Step name</label><input id={`step-name-${step.id}`} value={step.name} onChange={(event) => updateStep(step.id, { name: event.target.value })} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[12px] font-semibold text-[#35444d] outline-none focus:border-[#8ca0aa]" /></div><div><label htmlFor={`step-action-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Action type</label><select id={`step-action-${step.id}`} value={step.actionType} onChange={(event) => updateStep(step.id, { actionType: event.target.value as WorkflowActionType, status: "configured" })} className="h-8 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[11px] text-[#52636d] outline-none focus:border-[#8ca0aa]">{actionTypes.map((type) => <option key={type} value={type}>{ACTION_LABELS[type]}</option>)}</select></div></div><div className="grid gap-3 md:grid-cols-2"><div><label htmlFor={`step-description-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Description</label><textarea id={`step-description-${step.id}`} value={step.description} onChange={(event) => updateStep(step.id, { description: event.target.value, status: "configured" })} rows={2} className="w-full resize-y rounded border border-[#e5e9eb] px-2.5 py-2 text-[11px] leading-4 text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div><div className="space-y-3"><div><label htmlFor={`step-role-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Responsible role</label><input id={`step-role-${step.id}`} value={step.assignedRole} onChange={(event) => updateStep(step.id, { assignedRole: event.target.value, status: "configured" })} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[11px] text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div><div><label htmlFor={`step-output-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Expected output</label><input id={`step-output-${step.id}`} value={step.expectedOutput} onChange={(event) => updateStep(step.id, { expectedOutput: event.target.value, status: "configured" })} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[11px] text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div></div></div><div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[10px] text-[#89959c]"><span><strong className="font-medium text-[#667780]">Inputs:</strong> {Object.keys(step.inputs).length ? Object.entries(step.inputs).map(([key, value]) => `${key}: ${String(value)}`).join(" · ") : "None specified"}</span><span className="inline-flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-[#b3bec3]" />{step.status.replaceAll("_", " ")}</span></div></div><div className="flex shrink-0 flex-col gap-1"><button aria-label={`Move ${step.name} up`} disabled={index === 0} onClick={() => moveStep(index, -1)} className="rounded p-1.5 text-[#75858e] hover:bg-[#f1f4f5] disabled:opacity-30"><ArrowUp size={14} /></button><button aria-label={`Move ${step.name} down`} disabled={index === plan.steps.length - 1} onClick={() => moveStep(index, 1)} className="rounded p-1.5 text-[#75858e] hover:bg-[#f1f4f5] disabled:opacity-30"><ArrowDown size={14} /></button><button aria-label={`Delete ${step.name}`} onClick={() => updatePlan((current) => ({ ...current, steps: normalizeStepOrder(current.steps.filter((item) => item.id !== step.id)) }))} className="rounded p-1.5 text-[#9b7370] hover:bg-[#f8efee]"><Trash2 size={14} /></button></div></div></li>)}</ol>}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf0f1] bg-[#fbfcfc] px-5 py-3.5 sm:px-6"><span className="text-[10px] text-[#929da4]">Draft · {plan.steps.length} steps · Updated {formatUpdatedAt(plan.updatedAt)}</span><button onClick={saveDraft} disabled={!isStorageReady} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#203d4e] px-3 text-[11px] font-semibold text-white hover:bg-[#294d61] disabled:opacity-50"><Save size={13} /> Save draft</button></div>
          </section>}
        </div>

        <aside className="space-y-4 xl:sticky xl:top-5">
          <section className="rounded-lg border border-[#dfe5e8] bg-white p-4"><div className="flex items-center gap-2"><Workflow size={15} className="text-[#557181]" /><h2 className="text-[12px] font-semibold text-[#35444d]">Workflow summary</h2></div>{plan ? <div className="mt-4 space-y-3"><div><p className="text-[9px] font-semibold uppercase tracking-wide text-[#97a1a7]">Name</p><p className="mt-1 break-words text-[12px] font-medium text-[#43525b]">{plan.name || "Untitled workflow"}</p></div><div className="grid grid-cols-2 gap-3"><div><p className="text-[9px] font-semibold uppercase tracking-wide text-[#97a1a7]">Steps</p><p className="mt-1 text-[12px] font-medium text-[#43525b]">{plan.steps.length}</p></div><div><p className="text-[9px] font-semibold uppercase tracking-wide text-[#97a1a7]">Status</p><p className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9a7747]"><span className="h-1.5 w-1.5 rounded-full bg-[#c29354]" />Draft</p></div></div><div><p className="text-[9px] font-semibold uppercase tracking-wide text-[#97a1a7]">Planning mode</p><p className="mt-1 text-[11px] text-[#596a73]">Local example planner</p></div><div className="border-t border-[#edf0f1] pt-3"><p className="text-[9px] font-semibold uppercase tracking-wide text-[#97a1a7]">Local validation</p>{validation?.valid ? <p className="mt-1.5 inline-flex items-center gap-1.5 text-[10px] text-[#5d8068]"><Check size={13} /> Required fields complete</p> : <div className="mt-1.5 space-y-1">{(validation?.errors ?? ["Generate a plan to begin validation."]).map((error) => <p key={error} className="flex items-start gap-1.5 text-[10px] leading-4 text-[#9b655e]"><AlertCircle size={12} className="mt-0.5 shrink-0" />{error}</p>)}</div>}<p className="mt-2 text-[9px] leading-4 text-[#9aa4aa]">Checks required draft fields only. Permissions and business policies are not enforced.</p></div></div> : <p className="mt-3 text-[11px] leading-5 text-[#929da4]">Generate a plan to see its name, step count, draft status, and local validation.</p>}</section>
          {plan && <section className="rounded-lg border border-[#dfe5e8] bg-white p-4"><div className="flex items-center gap-2"><ShieldCheck size={15} className="text-[#788b94]" /><h2 className="text-[12px] font-semibold text-[#35444d]">Execution properties</h2><span className="ml-auto text-[9px] text-[#99a3a9]">Draft settings</span></div><div className="mt-4 space-y-3"><div><label htmlFor="workflow-priority" className="mb-1 block text-[10px] font-medium text-[#718089]">Priority</label><select id="workflow-priority" value={plan.settings.priority} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, priority: event.target.value as WorkflowPlan["settings"]["priority"] } }))} className="h-8 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[11px] text-[#53636d]"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></div><label className="flex cursor-pointer items-start gap-2 text-[10px] leading-4 text-[#596a73]"><input type="checkbox" checked={plan.settings.approvalRequired} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, approvalRequired: event.target.checked } }))} className="mt-0.5 accent-[#36586a]" />Human approval required before any future execution</label><div><label htmlFor="workflow-retries" className="mb-1 block text-[10px] font-medium text-[#718089]">Retry limit (planned)</label><select id="workflow-retries" value={plan.settings.retryLimit} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, retryLimit: Number(event.target.value) } }))} className="h-8 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[11px] text-[#53636d]"><option value={0}>0 retries</option><option value={1}>1 retry</option><option value={2}>2 retries</option><option value={3}>3 retries</option></select></div></div></section>}
          <div className="flex items-start gap-2 rounded-md border border-[#e5e9eb] bg-[#fafbfb] p-3"><CircleHelp size={14} className="mt-0.5 shrink-0 text-[#8b989f]" /><p className="text-[10px] leading-4 text-[#87939b]">Approve, execute, and monitor are planned stages. This prototype only creates, edits, validates, and saves local drafts.</p></div>
        </aside>
      </div>
    </div>
  );
}
