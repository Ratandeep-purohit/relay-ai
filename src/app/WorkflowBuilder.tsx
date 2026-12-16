"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, ArrowDown, ArrowRight, ArrowUp, Check, ChevronDown, CircleHelp,
  Copy, FilePlus2, FileText, LoaderCircle, Plus, Save, ShieldCheck, Trash2,
  Workflow, X,
} from "lucide-react";
import {
  ACTION_LABELS, createId, duplicateWorkflowDraft, EXAMPLE_INSTRUCTIONS,
  isKnownActionType, isValidInputKey, normalizeStepOrder, validateWorkflow,
  type WorkflowActionType, type WorkflowPlan, type WorkflowStep, type WorkflowValidationIssue,
} from "@/lib/workflows";
import { loadDrafts, persistDrafts, WorkflowStorageError } from "@/lib/workflow-storage";
import { deleteWorkflow as deleteRemoteWorkflow, loadWorkspace, saveExecutionRuns, saveWorkflow as saveRemoteWorkflow } from "@/lib/api";
import { deleteWorkflowStep, resolveExecutionOrder } from "@/lib/dependencies";
import { localPlanningEngine } from "@/lib/planning";
import { invalidateChangedApprovalRequests, reconcileApprovalRequests } from "@/lib/approvals";
import { DEFAULT_VALIDATION_POLICY, validateWorkflowPlan } from "@/lib/validation";
import WorkflowValidationPanel from "./WorkflowValidationPanel";
import BusinessPolicyEditor from "./BusinessPolicyEditor";
import WorkflowApprovalPanel from "./WorkflowApprovalPanel";
import WorkflowExecutionPanel from "./WorkflowExecutionPanel";

const actionTypes = Object.keys(ACTION_LABELS) as WorkflowActionType[];
const lifecycle = ["Understand", "Plan", "Validate", "Approve", "Execute", "Monitor"] as const;
type StageState = "Not started" | "In progress" | "Needs attention" | "Completed" | "Blocked" | "Planned";

function newStep(order: number): WorkflowStep {
  return {
    id: createId(), order, name: "New workflow step", description: "Describe what this step should accomplish.",
    actionType: "generic_action", assignedRole: "Workflow owner", inputs: {}, expectedOutput: "Output to be reviewed",
    status: "pending", dependsOn: [], plannerIdentity: `manual:${createId()}`, userEdited: true, informationSource: "user_confirmed", roleSource: "confirmed",
  };
}

function formatUpdatedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function inputValueText(value: unknown): string {
  if (typeof value === "string") return value;
  try { return JSON.stringify(value, null, 2) ?? ""; } catch { return String(value); }
}

function readInputValue(value: string): unknown {
  try { return JSON.parse(value) as unknown; } catch { return value; }
}

function draftContentForConflict(plan: WorkflowPlan): string {
  return JSON.stringify(Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "executionRuns" && key !== "updatedAt")));
}

function draftContentForDirtyCheck(plan: WorkflowPlan): string {
  return JSON.stringify(Object.fromEntries(Object.entries(plan).filter(([key]) => key !== "updatedAt")));
}

function mergeExecutionRuns(saved: WorkflowPlan["executionRuns"], local: WorkflowPlan["executionRuns"]): WorkflowPlan["executionRuns"] {
  const merged = new Map((saved ?? []).map((run) => [run.id, run]));
  for (const run of local ?? []) {
    const persisted = merged.get(run.id);
    if (!persisted || run.updatedAt >= persisted.updatedAt) merged.set(run.id, run);
  }
  return [...merged.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

interface InputEditorProps {
  inputs: Record<string, unknown>;
  onChange: (inputs: Record<string, unknown>) => void;
}

function StepInputsEditor({ inputs, onChange }: InputEditorProps) {
  const entries = Object.entries(inputs);
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({});
  const [keyErrors, setKeyErrors] = useState<Record<string, string>>({});

  function addInput() {
    let index = 1;
    while (Object.hasOwn(inputs, `input_${index}`)) index += 1;
    onChange({ ...inputs, [`input_${index}`]: "" });
  }

  function commitKey(oldKey: string, proposedKey: string) {
    const key = proposedKey.trim();
    if (!isValidInputKey(key)) {
      setKeyErrors((current) => ({ ...current, [oldKey]: "Use a letter or underscore first, then letters, numbers, dots, underscores, or hyphens." }));
      setKeyDrafts((current) => ({ ...current, [oldKey]: oldKey }));
      return;
    }
    if (key !== oldKey && Object.hasOwn(inputs, key)) {
      setKeyErrors((current) => ({ ...current, [oldKey]: "An input with this key already exists." }));
      setKeyDrafts((current) => ({ ...current, [oldKey]: oldKey }));
      return;
    }
    setKeyErrors((current) => { const next = { ...current }; delete next[oldKey]; return next; });
    setKeyDrafts((current) => { const next = { ...current }; delete next[oldKey]; return next; });
    if (key === oldKey) return;
    const next: Record<string, unknown> = {};
    for (const [existingKey, value] of Object.entries(inputs)) next[existingKey === oldKey ? key : existingKey] = value;
    onChange(next);
  }

  return <div className="space-y-2">
    {entries.length === 0 && <p className="text-[10px] text-[#89959c]">No inputs defined for this step.</p>}
    {entries.map(([key, value]) => <div key={key} className="grid gap-2 sm:grid-cols-[minmax(110px,0.8fr)_minmax(0,1.4fr)_34px]">
      <div><label htmlFor={`input-key-${key}`} className="sr-only">Input key</label><input id={`input-key-${key}`} value={keyDrafts[key] ?? key} onChange={(event) => setKeyDrafts((current) => ({ ...current, [key]: event.target.value }))} onBlur={(event) => commitKey(key, event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} aria-invalid={Boolean(keyErrors[key])} className="h-8 w-full rounded border border-[#e3e8ea] px-2 text-[10px] font-medium text-[#465761] outline-none focus:border-[#8ca0aa] aria-[invalid=true]:border-[#c98278]" placeholder="Input key" />{keyErrors[key] && <p role="alert" className="mt-1 text-[9px] leading-3 text-[#a25e56]">{keyErrors[key]}</p>}</div>
      <div><label htmlFor={`input-value-${key}`} className="sr-only">Value for {key}</label><textarea id={`input-value-${key}`} rows={1} value={inputValueText(value)} onChange={(event) => onChange({ ...inputs, [key]: readInputValue(event.target.value) })} className="min-h-8 w-full resize-y rounded border border-[#e3e8ea] px-2 py-1.5 text-[10px] leading-4 text-[#596a73] outline-none focus:border-[#8ca0aa]" placeholder="Input value (text or JSON)" /></div>
      <button type="button" onClick={() => { const next = { ...inputs }; delete next[key]; onChange(next); }} aria-label={`Delete input ${key}`} className="flex h-8 items-center justify-center rounded border border-[#e5e9eb] text-[#9b7370] hover:bg-[#f8efee]"><Trash2 size={13} /></button>
    </div>)}
    <button type="button" onClick={addInput} className="inline-flex h-7 items-center gap-1 rounded border border-[#e2e7e9] px-2.5 text-[10px] font-medium text-[#61747f] hover:bg-[#f7f9fa]"><Plus size={12} /> Add input</button>
  </div>;
}

function issueFor(issues: WorkflowValidationIssue[], field: WorkflowValidationIssue["field"], stepId?: string) {
  return issues.filter((issue) => issue.field === field && issue.stepId === stepId);
}

interface FocusRunRequest { workflowId: string; runId: string; nonce: string }

export default function WorkflowBuilder({ visible = true, focusRun, onFocusRunHandled }: {
  visible?: boolean;
  focusRun?: FocusRunRequest | null;
  onFocusRunHandled?: () => void;
}) {
  const [plan, setPlan] = useState<WorkflowPlan | null>(null);
  const [drafts, setDrafts] = useState<WorkflowPlan[]>([]);
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
  const [plannerState, setPlannerState] = useState<"idle" | "planning" | "ready">("idle");
  const [message, setMessage] = useState("");
  const [storageError, setStorageError] = useState("");
  const [canWriteStorage, setCanWriteStorage] = useState(false);
  const [isStorageReady, setIsStorageReady] = useState(false);
  const [showDrafts, setShowDrafts] = useState(false);
  const [focusedRunId, setFocusedRunId] = useState("");
  const [focusedRunToken, setFocusedRunToken] = useState("");
  const handledFocusNonce = useRef("");

  useEffect(() => {
    let active = true;
    loadWorkspace().then(({ drafts: remoteDrafts, migrated }) => {
      if (!active) return;
      setDrafts(remoteDrafts);
      setCanWriteStorage(true);
      setStorageError(migrated ? "Imported " + migrated + " existing browser draft(s) into SQLite. Original browser data was left intact." : "");
      setIsStorageReady(true);
    }).catch((error: unknown) => {
      if (!active) return;
      const local = loadDrafts();
      setDrafts(local.drafts);
      setCanWriteStorage(false);
      setStorageError(error instanceof Error ? error.message + " Showing the untouched browser-local recovery copy; reconnect the backend before saving." : "Backend unavailable. Browser-local recovery copy is read-only.");
      setIsStorageReady(true);
    });
    return () => { active = false; };
  }, []);

  const validation = useMemo(() => plan ? validateWorkflow(plan) : null, [plan]);
  const policyValidation = useMemo(() => plan ? validateWorkflowPlan(plan, {
    ...DEFAULT_VALIDATION_POLICY,
    businessRules: [...DEFAULT_VALIDATION_POLICY.businessRules, ...(plan.businessPolicies ?? [])],
  }) : null, [plan]);
  const confirmedAnswers = Object.fromEntries((plan?.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer]));
  const changedAnswerDrafts = JSON.stringify(answerDrafts) !== JSON.stringify(confirmedAnswers);
  const isDirty = plan ? !savedSnapshot || draftContentForDirtyCheck(plan) !== draftContentForDirtyCheck(JSON.parse(savedSnapshot) as WorkflowPlan) || changedAnswerDrafts : Boolean(name.trim() || instruction.trim() || Object.values(answerDrafts).some(Boolean));
  function updatePlan(updater: (current: WorkflowPlan) => WorkflowPlan) {
    setPlan((current) => {
      if (!current) return current;
      const updatedAt = new Date().toISOString();
      return invalidateChangedApprovalRequests({ ...updater(current), updatedAt }, updatedAt);
    });
    setMessage("");
  }

  function changeName(value: string) {
    setName(value);
    updatePlan((current) => ({ ...current, name: value }));
  }

  function changeInstruction(value: string) {
    setInstruction(value);
    updatePlan((current) => ({ ...current, instruction: value }));
  }

  function confirmDiscard(action: string): boolean {
    return !isDirty || window.confirm(`Discard unsaved changes before ${action}?`);
  }

  function generatePlan() {
    setMessage("");
    if (plan && isDirty && !window.confirm("Regenerate this plan? Edited step details will be carried forward when the same actions are still present.")) return;
    setPlannerState("planning");
    window.setTimeout(() => {
      const generated = plan
        ? localPlanningEngine.replan({ name, instruction }, plan, answerDrafts)
        : localPlanningEngine.plan({ name, instruction });
      const generatedAt = new Date().toISOString();
      const generatedWithHistory = plan ? { ...generated, approvalRequests: plan.approvalRequests, executionRuns: plan.executionRuns, updatedAt: generatedAt } : { ...generated, updatedAt: generatedAt };
      setPlan(invalidateChangedApprovalRequests(generatedWithHistory, generatedAt));
      setName(generatedWithHistory.name);
      if (!plan) setSavedSnapshot(null);
      setPlannerState("ready");
      setAnswerDrafts(Object.fromEntries((generatedWithHistory.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer])));
      setMessage("Plan prepared by the deterministic local rule-based engine. Review inferred details and open questions before saving.");
    }, 250);
  }

  function applyClarifications() {
    if (!plan) return;
    const answers = Object.fromEntries(Object.entries(answerDrafts).filter(([, answer]) => answer.trim()));
    if (Object.keys(answers).length === 0) {
      setMessage("Enter at least one clarification answer before replanning.");
      return;
    }
    const regenerated = localPlanningEngine.replan({ name, instruction }, plan, answers);
    const regeneratedWithHistory = { ...regenerated, approvalRequests: plan.approvalRequests, executionRuns: plan.executionRuns, updatedAt: new Date().toISOString() };
    setPlan(invalidateChangedApprovalRequests(regeneratedWithHistory, regeneratedWithHistory.updatedAt));
    setName(regeneratedWithHistory.name);
    setAnswerDrafts(Object.fromEntries((regeneratedWithHistory.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer])));
    setPlannerState("ready");
    setMessage("Plan updated with your clarification. Matching step edits were preserved.");
  }

  function updateStep(stepId: string, changes: Partial<WorkflowStep>) {
    updatePlan((current) => ({ ...current, steps: current.steps.map((step) => step.id === stepId ? {
      ...step, ...changes, userEdited: true, informationSource: "user_confirmed",
      ...(changes.assignedRole !== undefined ? { roleSource: "confirmed" as const } : {}),
    } : step) }));
  }

  function deleteStep(stepId: string) {
    updatePlan((current) => deleteWorkflowStep(current, stepId));
  }

  function moveStep(index: number, offset: -1 | 1) {
    if (!plan) return;
    const target = index + offset;
    if (target < 0 || target >= plan.steps.length) return;
    const steps = [...plan.steps];
    [steps[index], steps[target]] = [steps[target], steps[index]];
    const ordered = resolveExecutionOrder(normalizeStepOrder(steps));
    if (!ordered.valid) {
      setMessage(ordered.errors[0] ?? "The step order conflicts with its dependencies.");
      return;
    }
    updatePlan((current) => ({ ...current, steps: ordered.steps }));
  }

  async function commitDrafts(next: WorkflowPlan[], success: string): Promise<boolean> {
    if (!canWriteStorage) {
      setStorageError("Backend is not connected. Your recovery copy is read-only until SQLite is available.");
      return false;
    }
    try {
      const nextIds = new Set(next.map((draft) => draft.id));
      for (const draft of next) {
        const previous = drafts.find((item) => item.id === draft.id);
        if (!previous || draftContentForConflict(previous) !== draftContentForConflict(draft)) {
          await saveRemoteWorkflow(draft);
        }
      }
      for (const previous of drafts) if (!nextIds.has(previous.id)) await deleteRemoteWorkflow(previous.id);
      setStorageError("");
      try { persistDrafts(next); } catch (error) {
        if (!(error instanceof WorkflowStorageError)) throw error;
        setStorageError("Saved to SQLite. The browser recovery copy could not be refreshed; its existing data was left untouched.");
      }
      setDrafts(next);
      setMessage(success);
      return true;
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Could not save to the SQLite backend.");
      return false;
    }
  }

  async function saveDraft() {
    if (!plan) return;
    if (!canWriteStorage) {
      setStorageError("Backend is not connected. Reconnect SQLite before saving; your local recovery data remains untouched.");
      return;
    }
    const existing = drafts.find((draft) => draft.id === plan.id);
    const baseline = savedSnapshot ? JSON.parse(savedSnapshot) as WorkflowPlan : null;
    if (existing && (!baseline || draftContentForConflict(existing) !== draftContentForConflict(baseline))) {
      setStorageError("A saved workflow with this ID changed since it was loaded. Reload it before saving to avoid overwriting newer edits.");
      return;
    }
    if (!existing && baseline) {
      setStorageError("This workflow was removed from saved drafts while you were editing. Save a duplicate with a new ID to keep your changes.");
      return;
    }
    const updated = {
      ...plan, executionRuns: mergeExecutionRuns(existing?.executionRuns, plan.executionRuns),
      status: "draft" as const, updatedAt: new Date().toISOString(),
    };
    const next = existing ? drafts.map((draft) => draft.id === updated.id ? updated : draft) : [updated, ...drafts];
    if (await commitDrafts(next, "Workflow draft saved to SQLite.")) {
      setPlan(updated);
      setName(updated.name);
      setSavedSnapshot(JSON.stringify(updated));
    }
  }

  function loadDraft(draft: WorkflowPlan) {
    if (!confirmDiscard("loading another workflow")) return;
    const recovered = reconcileApprovalRequests(draft);
    setPlan(recovered);
    setName(recovered.name);
    setInstruction(recovered.instruction);
    setAnswerDrafts(Object.fromEntries((recovered.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer])));
    setSavedSnapshot(JSON.stringify(draft));
    setPlannerState("ready");
    setShowDrafts(false);
    setFocusedRunId("");
    setFocusedRunToken("");
    setMessage(`Loaded “${draft.name}”.`);
  }

  function duplicateDraft(draft: WorkflowPlan) {
    if (!confirmDiscard("duplicating this workflow")) return;
    const now = new Date().toISOString();
    const duplicate = duplicateWorkflowDraft(draft, now);
    setPlan(duplicate);
    setName(duplicate.name);
    setInstruction(duplicate.instruction);
    setAnswerDrafts(Object.fromEntries((duplicate.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer])));
    setSavedSnapshot(null);
    setPlannerState("ready");
    setShowDrafts(false);
    setFocusedRunId("");
    setFocusedRunToken("");
    setMessage("Duplicate created as a new unsaved draft. Save it to add it to the list.");
  }

  async function deleteDraft(draft: WorkflowPlan) {
    if (plan?.id === draft.id && !confirmDiscard("deleting this workflow")) return;
    if (!window.confirm(`Delete the saved draft “${draft.name}”? This cannot be undone.`)) return;
    if (!drafts.some((item) => item.id === draft.id)) {
      setMessage("This workflow was already removed from SQLite.");
      return;
    }
    if (await commitDrafts(drafts.filter((item) => item.id !== draft.id), `Deleted “${draft.name}” from SQLite.`)) {
      if (plan?.id === draft.id) {
        setPlan(null); setName(""); setInstruction(""); setAnswerDrafts({}); setSavedSnapshot(null); setPlannerState("idle");
        setFocusedRunId(""); setFocusedRunToken("");
      }
    }
  }

  function startNew() {
    if (!confirmDiscard("starting a new workflow")) return;
    setPlan(null); setName(""); setInstruction(""); setAnswerDrafts({}); setSavedSnapshot(null); setPlannerState("idle"); setMessage(""); setShowDrafts(false); setFocusedRunId(""); setFocusedRunToken("");
  }

  const inputErrors = (step: WorkflowStep) => validation?.errors.filter((issue) => issue.stepId === step.id && issue.inputKey !== undefined) ?? [];

  async function changeExecutionRuns(executionRuns: NonNullable<WorkflowPlan["executionRuns"]>) {
    updatePlan((current) => ({ ...current, executionRuns }));
    if (!plan) return;
    try {
      const updated = { ...plan, executionRuns, updatedAt: new Date().toISOString() };
      await saveExecutionRuns(updated);
      const next = drafts.map((draft) => draft.id === updated.id ? updated : draft);
      setDrafts(next);
      setPlan((current) => current?.id === updated.id ? updated : current);
      setSavedSnapshot((current) => {
        if (!current) return current;
        try {
          const baseline = JSON.parse(current) as WorkflowPlan;
          return baseline.id === updated.id ? JSON.stringify({ ...baseline, executionRuns, updatedAt: updated.updatedAt }) : current;
        } catch { return current; }
      });
      try { persistDrafts(next); } catch { /* SQLite is authoritative; preserve the old recovery copy. */ }
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : "Execution history could not be saved to SQLite.");
    }
  }

  useEffect(() => {
    if (!visible || !isStorageReady || !focusRun || handledFocusNonce.current === focusRun.nonce) return;
    const timer = window.setTimeout(() => {
      if (handledFocusNonce.current === focusRun.nonce) return;
      handledFocusNonce.current = focusRun.nonce;
      const target = drafts.find((draft) => draft.id === focusRun.workflowId && draft.executionRuns?.some((run) => run.id === focusRun.runId));
      if (!target) {
        setMessage("That saved execution run is no longer available in this browser.");
        onFocusRunHandled?.();
        return;
      }
      if (isDirty && !window.confirm("Discard unsaved changes before opening a saved execution run?")) {
        onFocusRunHandled?.();
        return;
      }
      const recovered = reconcileApprovalRequests(target);
      setPlan(recovered);
      setName(recovered.name);
      setInstruction(recovered.instruction);
      setAnswerDrafts(Object.fromEntries((recovered.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer])));
      setSavedSnapshot(JSON.stringify(target));
      setPlannerState("ready");
      setShowDrafts(false);
      setFocusedRunId(focusRun.runId);
      setFocusedRunToken(focusRun.nonce);
      setMessage(`Opened saved run from “${target.name}”. Use the existing local simulation controls to inspect or recover it.`);
      onFocusRunHandled?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [visible, isStorageReady, focusRun, drafts, isDirty, onFocusRunHandled]);

  return <div className={visible ? "mx-auto max-w-[1440px] space-y-5 px-5 py-6 sm:px-8 lg:px-10" : "hidden"}>
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">Build and review</p><h1 className="mt-1.5 text-[25px] font-semibold tracking-[-0.04em] text-[#1d2b34]">Workflow builder</h1><p className="mt-1 text-[12px] text-[#78858d]">Translate an instruction into an editable, structured workflow draft.</p></div>
      <div className="flex gap-2">
        <div className="relative"><button onClick={() => setShowDrafts((open) => !open)} aria-expanded={showDrafts} className="inline-flex h-9 items-center gap-2 rounded-md border border-[#dfe5e8] bg-white px-3 text-[11px] font-medium text-[#53646e] hover:bg-[#f8f9fa]"><FileText size={14} /> Saved workflows <span className="rounded bg-[#f1f4f5] px-1.5 py-0.5 text-[10px]">{drafts.length}</span><ChevronDown size={13} /></button>
          {showDrafts && <div className="absolute right-0 z-30 mt-2 w-[min(410px,calc(100vw-2rem))] rounded-lg border border-[#e1e6e8] bg-white p-2 shadow-lg"><div className="flex items-center justify-between px-2 py-1.5"><p className="text-[11px] font-semibold text-[#53616a]">Saved in SQLite</p><button aria-label="Close saved workflows" onClick={() => setShowDrafts(false)} className="rounded p-1 text-[#86939a] hover:bg-[#f3f5f6]"><X size={14} /></button></div>
            {!isStorageReady ? <p className="p-3 text-xs text-[#87939b]">Loading saved workflows…</p> : drafts.length === 0 ? <p className="p-3 text-xs text-[#87939b]">No saved workflows yet. Generate a plan and save it to get started.</p> : <div className="max-h-80 overflow-y-auto">{drafts.map((draft) => <div key={draft.id} className="flex items-center gap-2 rounded-md px-2 py-2 hover:bg-[#f7f9fa]"><button onClick={() => loadDraft(draft)} className="min-w-0 flex-1 text-left"><span className="block truncate text-xs font-medium text-[#35444d]">{draft.name}</span><span className="mt-1 flex flex-wrap items-center gap-x-2 text-[9px] text-[#929da4]"><span className="rounded bg-[#f1f4f5] px-1.5 py-0.5">Draft</span><span>{draft.steps.length} steps</span><span>Updated {formatUpdatedAt(draft.updatedAt)}</span></span></button><button onClick={() => duplicateDraft(draft)} aria-label={`Duplicate ${draft.name}`} title="Duplicate" className="rounded p-1.5 text-[#71828b] hover:bg-[#edf2f4]"><Copy size={13} /></button><button onClick={() => deleteDraft(draft)} aria-label={`Delete ${draft.name}`} title="Delete" className="rounded p-1.5 text-[#9b7370] hover:bg-[#f8efee]"><Trash2 size={13} /></button></div>)}</div>}
          </div>}
        </div>
        <button onClick={startNew} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#203d4e] px-3.5 text-[11px] font-semibold text-white hover:bg-[#294d61]"><FilePlus2 size={14} /> New workflow</button>
      </div>
    </div>

    <section aria-label="Workflow lifecycle" className="overflow-x-auto rounded-md border border-[#e2e7e9] bg-white px-3 py-3"><ol className="flex min-w-[650px] items-center">{lifecycle.map((stage, index) => {
      let state: StageState = "Planned";
      if (index === 0) state = instruction.trim() ? "Completed" : "Not started";
      if (index === 1) state = plan ? "Completed" : instruction.trim() ? "In progress" : "Not started";
      if (index === 2) state = !plan ? "Not started" : policyValidation?.status === "ready_for_review" ? "Completed" : policyValidation?.status === "needs_attention" ? "Needs attention" : "Blocked";
      return <li key={stage} className="flex min-w-0 flex-1 items-center gap-2"><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[9px] font-semibold ${state === "Completed" ? "border-[#b9cbd3] bg-[#eef3f5] text-[#365466]" : state === "In progress" || state === "Needs attention" ? "border-[#d8c59f] bg-[#faf5e9] text-[#8c713c]" : state === "Blocked" ? "border-[#e5c3be] bg-[#fcf2f0] text-[#a25e56]" : "border-[#e3e7e9] bg-[#fafbfb] text-[#9aa4aa]"}`}>{state === "Completed" ? <Check size={12} /> : `0${index + 1}`}</span><span className="min-w-0"><span className="block text-[10px] font-semibold text-[#465760]">{stage}</span><span className={`block text-[9px] ${state === "Planned" ? "text-[#98a2a8]" : state === "Blocked" ? "text-[#a25e56]" : state === "Needs attention" ? "text-[#8c713c]" : "text-[#87939b]"}`}>{state === "Planned" ? "Planned capability" : state}</span></span>{index < lifecycle.length - 1 && <span className="mx-1 h-px flex-1 bg-[#e8ecee]" />}</li>;
    })}</ol></section>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_310px]">
      <div className="space-y-4">
        <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3.5 sm:px-5"><div><h2 className="flex items-center gap-2 text-[12px] font-semibold text-[#263640]"><Workflow size={14} className="text-[#557181]" /> Workflow request</h2><p className="mt-1 text-[10px] text-[#87939b]">Describe the desired outcome and choose a name.</p></div><span className="rounded border border-[#e7ebed] bg-[#fafbfb] px-2 py-1 text-[9px] text-[#87939b]">Deterministic local planner</span></div>
          <div className="space-y-3.5 p-4 sm:p-5"><div><label htmlFor="workflow-name" className="mb-1 block text-[10px] font-semibold text-[#4b5b65]">Workflow name</label><input id="workflow-name" value={name} onChange={(event) => changeName(event.target.value)} aria-invalid={Boolean(validation && issueFor(validation.errors, "name").length)} aria-describedby="workflow-name-error" placeholder="e.g. Customer quotation request" className="h-9 w-full rounded border border-[#e0e5e7] px-3 text-[12px] text-[#34434c] outline-none placeholder:text-[#a2acb2] focus:border-[#8199a5]" />{validation && issueFor(validation.errors, "name").map((issue) => <p id="workflow-name-error" key={issue.message} className="mt-1 text-[10px] text-[#a25e56]">{issue.message}</p>)}</div>
            <div><label htmlFor="workflow-instruction" className="mb-1 block text-[10px] font-semibold text-[#4b5b65]">Business instruction</label><textarea id="workflow-instruction" value={instruction} onChange={(event) => changeInstruction(event.target.value)} rows={3} aria-invalid={Boolean(validation && issueFor(validation.errors, "instruction").length)} placeholder="Describe the request, work to be done, and desired outcome…" className="w-full resize-y rounded border border-[#e0e5e7] px-3 py-2 text-[12px] leading-5 text-[#34434c] outline-none placeholder:text-[#a2acb2] focus:border-[#8199a5]" />{validation && issueFor(validation.errors, "instruction").map((issue) => <p key={issue.message} className="mt-1 text-[10px] text-[#a25e56]">{issue.message}</p>)}</div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf0f1] pt-3"><p className="max-w-xl text-[10px] leading-4 text-[#87939b]">Local rule-based planning matches common action phrases. It is not an LLM and does not connect to external systems.</p><button onClick={generatePlan} disabled={plannerState === "planning"} className="inline-flex h-8 items-center gap-2 rounded bg-[#203d4e] px-3.5 text-[11px] font-semibold text-white hover:bg-[#294d61] disabled:opacity-60">{plannerState === "planning" ? <LoaderCircle size={13} className="animate-spin" /> : <ArrowRight size={13} />}{plannerState === "planning" ? "Planning…" : plan ? "Regenerate plan" : "Generate workflow plan"}</button></div>
            <div className="border-t border-[#f0f2f3] pt-3"><p className="mb-2 text-[9px] font-semibold uppercase tracking-[0.1em] text-[#97a1a7]">Example instructions</p><div className="flex flex-wrap gap-1.5">{EXAMPLE_INSTRUCTIONS.map((example, index) => <button key={example} onClick={() => { if (plan && isDirty) { if (!confirmDiscard("choosing an example")) return; setPlan(null); setSavedSnapshot(null); setPlannerState("idle"); } changeInstruction(example); if (!name.trim()) changeName(["Customer quotation request", "Customer support request", "Employee onboarding", "Purchase order approval", "Sales follow-up"][index]); }} className="rounded border border-[#e4e9eb] bg-[#fbfcfc] px-2 py-1.5 text-left text-[9px] text-[#61717a] hover:border-[#cbd7dc] hover:bg-[#f5f8f9]">{["Quotation", "Customer support", "Employee onboarding", "Purchase order", "Sales follow-up"][index]}</button>)}</div></div>
          </div>
        </section>

        {message && <div role="status" className="flex items-start gap-2 rounded border border-[#dce7e3] bg-[#f5faf7] px-3 py-2 text-[10px] leading-4 text-[#49665a]"><Check size={13} className="mt-0.5 shrink-0" />{message}</div>}
        {storageError && <div role="alert" className="flex items-start gap-2 rounded border border-[#edd8d4] bg-[#fcf5f4] px-3 py-2.5 text-[10px] leading-4 text-[#925c55]"><AlertCircle size={13} className="mt-0.5 shrink-0" />{storageError}</div>}

        {plan?.planning && <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3 sm:px-5"><div><h2 className="text-[12px] font-semibold text-[#34434b]">Planning result</h2><p className="mt-1 text-[9px] text-[#87939b]">Local rule-based engine · No model or external service</p></div><span className={`rounded border px-2 py-1 text-[9px] font-medium ${plan.planning.confidence === "high" ? "border-[#dce7e3] bg-[#f5faf7] text-[#49665a]" : plan.planning.confidence === "medium" ? "border-[#e9e0cc] bg-[#faf7ef] text-[#8b7447]" : "border-[#edd8d4] bg-[#fcf5f4] text-[#925c55]"}`}>{plan.planning.confidence} rule-match confidence</span></div>
          <div className="grid gap-4 p-4 sm:p-5 md:grid-cols-2">
            <div className="space-y-3">
              <div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Objective</p><p className="mt-1 text-[11px] font-medium text-[#43525b]">{plan.objective ?? plan.planning.objective}</p></div>
              <div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">User-provided instruction</p><p className="mt-1 rounded bg-[#fafbfb] p-2 text-[10px] leading-4 text-[#596a73]">{plan.instruction || "No instruction provided."}</p></div>
              <p className="text-[9px] leading-4 text-[#89959c]">{plan.planning.confidenceExplanation}</p>
              <p className="text-[9px] leading-4 text-[#89959c]">Confidence describes local rule matches and open details. It is not an AI probability or a guarantee of correctness.</p>
            </div>
            <div className="space-y-3">
              <div>
                <h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Clarification and missing information</h3>
                {plan.planning.clarifications.length === 0 ? <p className="mt-1 text-[10px] text-[#5d8068]">No clarification questions were raised by the local rules.</p> : <div className="mt-1.5 space-y-2">{plan.planning.clarifications.map((question) => <div key={question.id} className="rounded border border-[#e6eaec] bg-[#fcfdfd] p-2.5"><div className="flex flex-wrap items-center gap-1.5"><span className={`rounded px-1.5 py-0.5 text-[8px] font-semibold ${question.blocking ? "bg-[#fcf2f0] text-[#9a625a]" : "bg-[#f2f4f5] text-[#77868e]"}`}>{question.blocking ? "Blocking detail" : "Optional suggestion"}</span>{question.answer && <span className="rounded bg-[#edf6f0] px-1.5 py-0.5 text-[8px] font-semibold text-[#568066]">Confirmed</span>}</div><p className="mt-1.5 text-[10px] font-medium text-[#465760]">{question.question}</p><p className="mt-0.5 text-[9px] leading-3.5 text-[#89959c]">{question.reason}</p>{!question.answer && <label className="mt-2 block"><span className="sr-only">Answer: {question.question}</span><input value={answerDrafts[question.id] ?? ""} onChange={(event) => setAnswerDrafts((current) => ({ ...current, [question.id]: event.target.value }))} placeholder="Your answer (optional details may be left blank)" className="h-8 w-full rounded border border-[#e3e8ea] px-2.5 text-[10px] text-[#53636d] outline-none focus:border-[#8ca0aa]" /></label>}{question.answer && <p className="mt-1 text-[10px] text-[#49665a]">{question.answer}</p>}</div>)}</div>}
                {plan.planning.clarifications.some((item) => !item.answer) && <button onClick={applyClarifications} disabled={!Object.entries(answerDrafts).some(([id, answer]) => answer.trim() && plan.planning?.clarifications.some((item) => item.id === id && !item.answer))} className="mt-2 inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[9px] font-semibold text-white hover:bg-[#294d61] disabled:cursor-not-allowed disabled:opacity-40"><Workflow size={12} /> Apply answers &amp; replan</button>}
              </div>
              <div><h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Planner assumptions</h3>{plan.planning.assumptions.length ? <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[9px] leading-4 text-[#75858e]">{plan.planning.assumptions.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-1 text-[9px] text-[#89959c]">No additional assumptions.</p>}</div>
              <div><h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Unresolved items and warnings</h3>{plan.planning.warnings.length ? <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[9px] leading-4 text-[#75858e]">{plan.planning.warnings.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="mt-1 text-[9px] text-[#89959c]">No unresolved items.</p>}</div>
            </div>
            {plan.planning.confirmedInformation.length > 0 && <div className="md:col-span-2"><h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">User-confirmed information</h3><ul className="mt-1 flex flex-wrap gap-1.5">{plan.planning.confirmedInformation.map((item) => <li key={item.questionId} className="rounded border border-[#dce7e3] bg-[#f5faf7] px-2 py-1 text-[9px] text-[#49665a]"><strong>{item.questionId.replaceAll("-", " ")}:</strong> {item.answer}</li>)}</ul></div>}
          </div>
        </section>}

        {plan && <BusinessPolicyEditor policies={plan.businessPolicies ?? []} onChange={(businessPolicies) => updatePlan((current) => ({ ...current, businessPolicies }))} />}

        {plan && policyValidation && <WorkflowApprovalPanel workflow={plan} validation={policyValidation} onRequestsChange={(approvalRequests) => updatePlan((current) => ({ ...current, approvalRequests }))} />}
        {plan && <WorkflowExecutionPanel key={focusedRunToken || plan.id} workflow={plan} focusRunId={focusedRunId} onChange={changeExecutionRuns} />}

        {plan && policyValidation && <WorkflowValidationPanel workflow={plan} result={policyValidation} />}

        {!plan && <section className="rounded-md border border-dashed border-[#d9e0e3] bg-white px-5 py-8 text-center"><div className="mx-auto flex h-9 w-9 items-center justify-center rounded bg-[#eef3f5] text-[#496575]"><Workflow size={17} /></div><h2 className="mt-3 text-[12px] font-semibold text-[#44545d]">Your plan will appear here</h2><p className="mx-auto mt-1 max-w-md text-[10px] leading-4 text-[#87939b]">Enter an instruction or choose an example, then generate a rule-based plan to configure its steps.</p></section>}

        {plan && <section className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3 sm:px-5"><div><h2 className="text-[12px] font-semibold text-[#293943]">Plan editor <span className="ml-1.5 rounded border border-[#e7ebed] bg-[#fafbfb] px-1.5 py-0.5 text-[8px] font-medium uppercase tracking-wide text-[#87939b]">Draft</span></h2><p className="mt-1 text-[10px] text-[#87939b]">{plan.steps.length} step{plan.steps.length === 1 ? "" : "s"} · Edit configuration before saving.</p></div><button onClick={() => updatePlan((current) => ({ ...current, steps: normalizeStepOrder([...current.steps, newStep(current.steps.length + 1)]) }))} className="inline-flex h-7 items-center gap-1 rounded border border-[#dfe5e8] px-2.5 text-[10px] font-semibold text-[#496373] hover:bg-[#f7f9fa]"><Plus size={12} /> Add step</button></div>
          {plan.steps.length === 0 ? <div className="px-5 py-8 text-center"><p className="text-[11px] font-medium text-[#586972]">No steps in this draft.</p><p className="mt-1 text-[10px] text-[#96a0a6]">Add a step to continue.</p></div> : <ol className="divide-y divide-[#edf0f1]">{plan.steps.map((step, index) => {
            const errors = validation?.errors.filter((issue) => issue.stepId === step.id) ?? [];
            return <li key={step.id} id={`workflow-step-${step.id}`} tabIndex={-1} className="p-3.5 sm:p-4"><div className="flex items-start gap-2.5"><span className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded bg-[#eef3f5] text-[9px] font-semibold text-[#496575]">{String(index + 1).padStart(2, "0")}</span><div className="min-w-0 flex-1 space-y-3">
              <div className="grid gap-2.5 md:grid-cols-2"><div><label htmlFor={`step-name-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Step name</label><input id={`step-name-${step.id}`} value={step.name} onChange={(event) => updateStep(step.id, { name: event.target.value })} aria-invalid={errors.some((issue) => issue.message.includes("needs a name"))} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[11px] font-medium text-[#35444d] outline-none focus:border-[#8ca0aa]" /></div><div><label htmlFor={`step-action-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Action type</label><select id={`step-action-${step.id}`} value={step.actionType} onChange={(event) => { const actionType = event.target.value; if (isKnownActionType(actionType)) updateStep(step.id, { actionType, status: "configured" }); }} className="h-8 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[10px] text-[#52636d] outline-none focus:border-[#8ca0aa]">{actionTypes.map((type) => <option key={type} value={type}>{ACTION_LABELS[type]}</option>)}</select></div></div>
              <div className="grid gap-2.5 md:grid-cols-2"><div><label htmlFor={`step-description-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Description</label><textarea id={`step-description-${step.id}`} value={step.description} onChange={(event) => updateStep(step.id, { description: event.target.value })} rows={2} aria-invalid={errors.some((issue) => issue.message.includes("needs a description"))} className="w-full resize-y rounded border border-[#e5e9eb] px-2.5 py-2 text-[10px] leading-4 text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div><div className="space-y-2.5"><div><label htmlFor={`step-role-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Responsible role</label><input id={`step-role-${step.id}`} value={step.assignedRole} onChange={(event) => updateStep(step.id, { assignedRole: event.target.value })} aria-invalid={errors.some((issue) => issue.message.includes("responsible role"))} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[10px] text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div><div><label htmlFor={`step-output-${step.id}`} className="mb-1 block text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Expected output</label><input id={`step-output-${step.id}`} value={step.expectedOutput} onChange={(event) => updateStep(step.id, { expectedOutput: event.target.value })} className="h-8 w-full rounded border border-[#e5e9eb] px-2.5 text-[10px] text-[#53636c] outline-none focus:border-[#8ca0aa]" /></div></div></div>
              <div><div className="mb-1.5 flex items-center justify-between"><span className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Inputs</span><span className="text-[9px] text-[#9aa4aa]">Text or JSON values · planner-generated outline</span></div><StepInputsEditor inputs={step.inputs} onChange={(inputs) => updateStep(step.id, { inputs })} />{inputErrors(step).map((issue) => <p key={issue.message} role="alert" className="mt-1 text-[9px] text-[#a25e56]">{issue.message}</p>)}</div>
              <details className="rounded border border-[#edf0f1] px-2.5 py-2"><summary className="cursor-pointer text-[9px] font-semibold text-[#657780]">Dependencies ({(step.dependsOn ?? []).length})</summary><p className="mt-1 text-[9px] leading-3.5 text-[#89959c]">Choose preceding steps that must be reviewed first. The editor prevents self and forward references.</p><div className="mt-2 space-y-1">{plan.steps.slice(0, index).map((previous) => <label key={previous.id} className="flex items-center gap-2 text-[9px] text-[#566770]"><input type="checkbox" checked={(step.dependsOn ?? []).includes(previous.id)} onChange={(event) => { const dependencies = new Set(step.dependsOn ?? []); if (event.target.checked) dependencies.add(previous.id); else dependencies.delete(previous.id); updateStep(step.id, { dependsOn: [...dependencies] }); }} className="accent-[#36586a]" />{previous.order}. {previous.name}</label>)}{index === 0 && <p className="text-[9px] text-[#9aa4aa]">No preceding steps are available.</p>}</div>{(step.dependsOn ?? []).filter((id) => !plan.steps.some((candidate) => candidate.id === id)).map((id) => <div key={id} className="mt-1 flex items-center justify-between gap-2 text-[9px] text-[#a25e56]"><span>Missing dependency reference: {id}</span><button onClick={() => updateStep(step.id, { dependsOn: (step.dependsOn ?? []).filter((dependencyId) => dependencyId !== id) })} className="underline">Remove</button></div>)}</details>
              <details className="rounded border border-[#edf0f1] px-2.5 py-2"><summary className="cursor-pointer text-[9px] font-semibold text-[#657780]">Why this step?</summary><p className="mt-1 text-[9px] leading-4 text-[#75858e]">{step.explanation ?? "This step was saved before the local planning explanation feature was available."}</p>{step.condition && <p className="mt-1 text-[9px] text-[#8b7447]"><strong>Condition from instruction:</strong> {step.condition}</p>}{step.requiredInputs && <p className="mt-1 text-[9px] text-[#75858e]"><strong>Information needed:</strong> {step.requiredInputs.join(", ") || "None specified"}</p>}</details>
              {errors.length > 0 && <div className="space-y-0.5">{errors.map((issue) => <p key={issue.message} className="text-[9px] text-[#a25e56]">{issue.message}</p>)}</div>}
              <div className="flex flex-wrap items-center gap-2 text-[9px] text-[#89959c]"><span><strong className="font-medium text-[#667780]">Step status:</strong> {step.status.replaceAll("_", " ")}</span><span><strong className="font-medium text-[#667780]">Position:</strong> {step.order}</span><span className="rounded bg-[#f2f4f5] px-1.5 py-0.5">{step.userEdited ? "User-edited" : step.informationSource === "unresolved" ? "Unresolved request" : step.informationSource === "user_confirmed" ? "User-confirmed" : step.informationSource === "user_provided" ? "User-provided" : step.informationSource === "inferred" ? "Planner-derived" : "Existing saved step"}</span><span className="rounded bg-[#f2f4f5] px-1.5 py-0.5">Responsible role: {step.roleSource === "user" ? "user-provided" : step.roleSource === "confirmed" ? "user-confirmed" : step.roleSource === "inferred" ? "rule-inferred" : step.roleSource === "missing" ? "missing" : "existing"}</span><span>Depends on: {(step.dependsOn ?? []).map((id) => plan.steps.find((candidate) => candidate.id === id)?.name ?? "Missing step").join(", ") || "none"}</span></div>
            </div><div className="flex shrink-0 flex-col gap-1"><button aria-label={`Move ${step.name} up`} disabled={index === 0} onClick={() => moveStep(index, -1)} className="rounded p-1.5 text-[#75858e] hover:bg-[#f1f4f5] disabled:opacity-30"><ArrowUp size={13} /></button><button aria-label={`Move ${step.name} down`} disabled={index === plan.steps.length - 1} onClick={() => moveStep(index, 1)} className="rounded p-1.5 text-[#75858e] hover:bg-[#f1f4f5] disabled:opacity-30"><ArrowDown size={13} /></button><button aria-label={`Delete ${step.name}`} onClick={() => deleteStep(step.id)} className="rounded p-1.5 text-[#9b7370] hover:bg-[#f8efee]"><Trash2 size={13} /></button></div></div></li>;
          })}</ol>}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#edf0f1] bg-[#fbfcfc] px-4 py-3 sm:px-5"><span className="text-[9px] text-[#929da4]">Draft · Created {formatUpdatedAt(plan.createdAt)} · Updated {formatUpdatedAt(plan.updatedAt)}{isDirty ? " · Unsaved changes" : ""}</span><button onClick={saveDraft} disabled={!isStorageReady || !canWriteStorage} className="inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[10px] font-semibold text-white hover:bg-[#294d61] disabled:opacity-50"><Save size={12} /> {savedSnapshot ? "Update workflow" : "Save workflow"}</button></div>
        </section>}
      </div>

      <aside className="space-y-3 xl:sticky xl:top-4">
        <section className="rounded-md border border-[#dfe5e8] bg-white p-3.5"><div className="flex items-center gap-2"><Workflow size={14} className="text-[#557181]" /><h2 className="text-[11px] font-semibold text-[#35444d]">Workflow summary</h2></div>{plan ? <div className="mt-3 space-y-2.5"><div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Name</p><p className="mt-0.5 break-words text-[10px] font-medium text-[#43525b]">{plan.name || "Untitled workflow"}</p></div><div className="grid grid-cols-2 gap-2"><div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Steps</p><p className="mt-0.5 text-[10px] text-[#43525b]">{plan.steps.length}</p></div><div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Status</p><p className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-[#907445]"><span className="h-1.5 w-1.5 rounded-full bg-[#c29354]" />Draft</p></div></div><div><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Planning mode</p><p className="mt-0.5 text-[10px] text-[#596a73]">{plan.planning?.engine === "local_rules_v1" ? "Local rule-based engine" : "Legacy saved plan"}</p></div><div className="border-t border-[#edf0f1] pt-2.5"><p className="text-[8px] font-semibold uppercase tracking-wide text-[#97a1a7]">Local structural validation</p>{validation ? <><p className={`mt-1 text-[10px] font-medium ${validation.valid ? "text-[#5d8068]" : "text-[#a25e56]"}`}>{validation.summary}</p>{validation.errors.filter((issue) => issue.field !== undefined).map((issue) => <p key={issue.message} className="mt-1 flex items-start gap-1 text-[9px] leading-3.5 text-[#9b655e]"><AlertCircle size={10} className="mt-0.5 shrink-0" />{issue.message}</p>)}</> : <p className="mt-1 text-[9px] text-[#89959c]">Generate a plan to validate its structure.</p>}<p className="mt-2 text-[8px] leading-3 text-[#9aa4aa]">Includes configured local rules. Role labels are descriptive and do not verify permissions.</p></div></div> : <p className="mt-2 text-[10px] leading-4 text-[#929da4]">Enter a request and generate a local rule-based plan.</p>}</section>
        {plan && <section className="rounded-md border border-[#dfe5e8] bg-white p-3.5"><div className="flex items-center gap-2"><ShieldCheck size={14} className="text-[#788b94]" /><h2 className="text-[11px] font-semibold text-[#35444d]">Execution properties</h2><span className="ml-auto text-[8px] text-[#99a3a9]">Draft settings</span></div><div className="mt-3 space-y-2.5"><div><label htmlFor="workflow-priority" className="mb-1 block text-[9px] font-medium text-[#718089]">Priority</label><select id="workflow-priority" value={plan.settings.priority} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, priority: event.target.value as WorkflowPlan["settings"]["priority"] } }))} className="h-7 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[10px] text-[#53636d]"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></div><label className="flex cursor-pointer items-start gap-2 text-[9px] leading-3.5 text-[#596a73]"><input type="checkbox" checked={plan.settings.approvalRequired} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, approvalRequired: event.target.checked } }))} className="mt-0.5 accent-[#36586a]" />Human approval is required before any future execution</label><div><label htmlFor="workflow-retries" className="mb-1 block text-[9px] font-medium text-[#718089]">Retry limit</label><select id="workflow-retries" value={plan.settings.retryLimit} onChange={(event) => updatePlan((current) => ({ ...current, settings: { ...current.settings, retryLimit: Number(event.target.value) } }))} className="h-7 w-full rounded border border-[#e5e9eb] bg-white px-2 text-[10px] text-[#53636d]">{[0, 1, 2, 3].map((value) => <option key={value} value={value}>{value} {value === 1 ? "retry" : "retries"}</option>)}</select>{validation && issueFor(validation.errors, "settings").map((issue) => <p key={issue.message} className="mt-1 text-[9px] text-[#a25e56]">{issue.message}</p>)}</div></div></section>}
        <div className="flex items-start gap-2 rounded border border-[#e5e9eb] bg-[#fafbfb] p-2.5"><CircleHelp size={13} className="mt-0.5 shrink-0 text-[#8b989f]" /><p className="text-[9px] leading-3.5 text-[#87939b]">Approve, execute, and monitor are planned capabilities. No external actions run in this prototype.</p></div>
      </aside>
    </div>
  </div>;
}
