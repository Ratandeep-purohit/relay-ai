"use client";

import { useState } from "react";
import { Check, Pencil, Plus, ShieldCheck, Trash2, X } from "lucide-react";
import { ACTION_LABELS, createId, isKnownActionType, type WorkflowActionType, type WorkflowBusinessPolicy } from "@/lib/workflows";
import { deleteBusinessPolicy, saveBusinessPolicy, setBusinessPolicyEnabled } from "@/lib/validation/policy-config";

interface PolicyForm {
  id: string;
  name: string;
  description: string;
  actionType: string;
  inputKey: string;
  operator: string;
  threshold: string;
  outcome: string;
  enabled: boolean;
}

interface BusinessPolicyEditorProps {
  policies: WorkflowBusinessPolicy[];
  onChange: (policies: WorkflowBusinessPolicy[]) => void;
}

const actionTypes = (Object.keys(ACTION_LABELS) as WorkflowActionType[]).filter((action) => action !== "generic_action");

function blankPolicy(): PolicyForm {
  return { id: createId(), name: "", description: "", actionType: "update_record", inputKey: "", operator: "greater_than", threshold: "", outcome: "require_approval", enabled: true };
}

function toForm(policy: WorkflowBusinessPolicy): PolicyForm {
  return { ...policy, threshold: String(policy.threshold) };
}

export default function BusinessPolicyEditor({ policies, onChange }: BusinessPolicyEditorProps) {
  const [form, setForm] = useState<PolicyForm | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const enabledCount = policies.filter((policy) => policy.enabled).length;

  function savePolicy(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!form) return;
    const editingId = policies.some((policy) => policy.id === form.id) ? form.id : null;
    const nextErrors = !form.threshold.trim() ? ["Enter a finite numeric threshold."] : [];
    if (nextErrors.length) { setErrors(nextErrors); return; }
    if (!isKnownActionType(form.actionType) || form.actionType === "generic_action" ||
        (form.operator !== "greater_than" && form.operator !== "greater_than_or_equal") ||
        (form.outcome !== "require_approval" && form.outcome !== "block")) return;

    const rule: WorkflowBusinessPolicy = {
      id: form.id, name: form.name.trim(), description: form.description.trim(), actionType: form.actionType,
      inputKey: form.inputKey.trim(), operator: form.operator, threshold: Number(form.threshold), outcome: form.outcome, enabled: form.enabled,
    };
    const saved = saveBusinessPolicy(policies, rule, editingId ?? undefined);
    if (saved.errors.length) { setErrors(saved.errors); return; }
    onChange(saved.policies);
    setForm(null);
    setErrors([]);
  }

  return <details className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white" onToggle={() => { if (!form) setErrors([]); }}>
    <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-4 py-3.5 marker:hidden sm:px-5">
      <span className="flex items-center gap-2"><ShieldCheck size={15} className="text-[#557181]" /><span><span className="block text-[12px] font-semibold text-[#34434b]">Business policy configuration</span><span className="mt-0.5 block text-[9px] text-[#87939b]">Local numeric rules saved with this workflow</span></span></span>
      <span className="rounded border border-[#e3e8ea] bg-[#fafbfb] px-2 py-1 text-[9px] font-medium text-[#61747f]">{policies.length} configured · {enabledCount} enabled</span>
    </summary>

    <div className="space-y-3 border-t border-[#edf0f1] p-4 sm:p-5">
      {policies.length === 0 ? <p className="text-[10px] leading-4 text-[#87939b]">No company thresholds are assumed. Add a rule to evaluate a numeric step input against a threshold.</p> : <ul className="space-y-2">{policies.map((policy) => <li key={policy.id} className="rounded border border-[#e5e9eb] p-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="text-[10px] font-semibold text-[#43545e]">{policy.name}</h3><span className={`rounded px-1.5 py-0.5 text-[8px] font-medium ${policy.enabled ? "bg-[#edf5f0] text-[#58715f]" : "bg-[#f1f2f3] text-[#7e898f]"}`}>{policy.enabled ? "Enabled" : "Disabled"}</span></div>
            <p className="mt-1 text-[9px] leading-4 text-[#74838b]">{policy.description}</p>
            <p className="mt-1 text-[8px] text-[#87939b]">{ACTION_LABELS[policy.actionType]} · {policy.inputKey} {policy.operator === "greater_than" ? ">" : "≥"} {policy.threshold} · {policy.outcome === "require_approval" ? "Require approval" : "Block"}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" onClick={() => onChange(setBusinessPolicyEnabled(policies, policy.id, !policy.enabled))} className="rounded border border-[#e2e7e9] px-2 py-1 text-[9px] font-medium text-[#5c707a] hover:bg-[#f7f9fa]">{policy.enabled ? "Disable" : "Enable"}</button>
            <button type="button" onClick={() => { setForm(toForm(policy)); setErrors([]); }} aria-label={`Edit policy ${policy.name}`} className="flex h-7 w-7 items-center justify-center rounded border border-[#e2e7e9] text-[#61747f] hover:bg-[#f7f9fa]"><Pencil size={12} /></button>
            <button type="button" onClick={() => { if (window.confirm(`Delete policy “${policy.name}”?`)) { onChange(deleteBusinessPolicy(policies, policy.id)); if (form?.id === policy.id) setForm(null); } }} aria-label={`Delete policy ${policy.name}`} className="flex h-7 w-7 items-center justify-center rounded border border-[#eadcda] text-[#9b6861] hover:bg-[#fbf3f2]"><Trash2 size={12} /></button>
          </div>
        </div>
      </li>)}</ul>}

      {form ? <form onSubmit={savePolicy} className="space-y-3 rounded border border-[#dce4e7] bg-[#fbfcfc] p-3" noValidate>
        <div className="flex items-center justify-between"><h3 className="text-[10px] font-semibold text-[#40525c]">{policies.some((policy) => policy.id === form.id) ? "Edit policy" : "New policy"}</h3><button type="button" onClick={() => { setForm(null); setErrors([]); }} aria-label="Cancel policy editing" className="flex h-6 w-6 items-center justify-center rounded text-[#829097] hover:bg-[#eef1f2]"><X size={13} /></button></div>
        <div className="grid gap-2.5 md:grid-cols-2">
          <div><label htmlFor="policy-name" className="mb-1 block text-[9px] font-medium text-[#718089]">Rule name</label><input id="policy-name" autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="h-8 w-full rounded border border-[#e3e8ea] px-2 text-[10px] text-[#465761]" /></div>
          <div><label htmlFor="policy-action" className="mb-1 block text-[9px] font-medium text-[#718089]">Applicable action</label><select id="policy-action" value={form.actionType} onChange={(event) => setForm({ ...form, actionType: event.target.value })} className="h-8 w-full rounded border border-[#e3e8ea] bg-white px-2 text-[10px] text-[#465761]">{actionTypes.map((action) => <option key={action} value={action}>{ACTION_LABELS[action]}</option>)}</select></div>
        </div>
        <div><label htmlFor="policy-description" className="mb-1 block text-[9px] font-medium text-[#718089]">Description</label><textarea id="policy-description" rows={2} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} className="w-full rounded border border-[#e3e8ea] px-2 py-1.5 text-[10px] leading-4 text-[#465761]" /></div>
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <div><label htmlFor="policy-input" className="mb-1 block text-[9px] font-medium text-[#718089]">Input field key</label><input id="policy-input" value={form.inputKey} onChange={(event) => setForm({ ...form, inputKey: event.target.value })} placeholder="discountPercent" className="h-8 w-full rounded border border-[#e3e8ea] px-2 text-[10px] text-[#465761]" /></div>
          <div><label htmlFor="policy-operator" className="mb-1 block text-[9px] font-medium text-[#718089]">Comparison</label><select id="policy-operator" value={form.operator} onChange={(event) => setForm({ ...form, operator: event.target.value })} className="h-8 w-full rounded border border-[#e3e8ea] bg-white px-2 text-[10px] text-[#465761]"><option value="greater_than">Greater than</option><option value="greater_than_or_equal">Greater than or equal</option></select></div>
          <div><label htmlFor="policy-threshold" className="mb-1 block text-[9px] font-medium text-[#718089]">Numeric threshold</label><input id="policy-threshold" type="number" step="any" value={form.threshold} onChange={(event) => setForm({ ...form, threshold: event.target.value })} className="h-8 w-full rounded border border-[#e3e8ea] px-2 text-[10px] text-[#465761]" /></div>
          <div><label htmlFor="policy-outcome" className="mb-1 block text-[9px] font-medium text-[#718089]">Outcome</label><select id="policy-outcome" value={form.outcome} onChange={(event) => setForm({ ...form, outcome: event.target.value })} className="h-8 w-full rounded border border-[#e3e8ea] bg-white px-2 text-[10px] text-[#465761]"><option value="require_approval">Require approval</option><option value="block">Block workflow</option></select></div>
        </div>
        {errors.length > 0 && <div role="alert" className="rounded border border-[#edd8d4] bg-[#fcf5f4] px-2.5 py-2 text-[9px] text-[#925c55]"><p className="font-semibold">Fix these policy fields before saving:</p><ul className="mt-1 list-disc pl-4">{errors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
        <div className="flex justify-end"><button type="submit" className="inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[9px] font-semibold text-white hover:bg-[#294d61]"><Check size={12} /> Save policy</button></div>
      </form> : <button type="button" onClick={() => { setForm(blankPolicy()); setErrors([]); }} className="inline-flex h-8 items-center gap-1.5 rounded border border-[#dfe5e8] px-3 text-[9px] font-semibold text-[#496373] hover:bg-[#f7f9fa]"><Plus size={12} /> Add threshold policy</button>}
      <p className="text-[8px] leading-3.5 text-[#89959c]">Rules evaluate numeric values in the selected step input. They describe local workflow checks only; they do not authorize or execute business actions.</p>
    </div>
  </details>;
}
