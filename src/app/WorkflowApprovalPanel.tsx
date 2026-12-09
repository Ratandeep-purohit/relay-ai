"use client";

import { useMemo, useState } from "react";
import { Check, CircleHelp, Clock3, FileCheck2, RotateCcw, ShieldCheck, X } from "lucide-react";
import type { WorkflowPlan } from "@/lib/workflows";
import { createApprovalRequest, decideApprovalItem, getWorkflowApprovalFingerprint } from "@/lib/approvals";
import type { ApprovalRequest } from "@/lib/approvals/types";
import type { ValidationResult } from "@/lib/validation/types";

interface WorkflowApprovalPanelProps {
  workflow: WorkflowPlan;
  validation: ValidationResult;
  onRequestsChange: (requests: ApprovalRequest[]) => void;
}

const requestLabels = {
  pending: "Pending review",
  approved: "Approved for this workflow version",
  rejected: "Rejected",
  stale: "Stale · workflow changed",
} as const;

const eventLabels = {
  request_created: "Review request created",
  request_created_after_invalidation: "New request created after an earlier review became stale",
  item_approved: "Approval item approved",
  item_rejected: "Approval item rejected",
  request_approved: "Review request approved",
  request_rejected: "Review request rejected",
  request_invalidated: "Review invalidated after workflow changes",
} as const;

function requestStatusLabel(request: ApprovalRequest): string {
  if (request.status === "approved" && request.items.every((item) => !item.required)) return "Optional review complete · no required approval";
  return requestLabels[request.status];
}

function formatTimestamp(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown time" : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function inputSummary(inputs: Record<string, unknown>): string {
  try { return JSON.stringify(inputs, null, 2) ?? "{}"; } catch { return "Input snapshot unavailable."; }
}

function SnapshotStep({ request, stepId }: { request: ApprovalRequest; stepId: string }) {
  const step = request.workflowSnapshot.steps.find((candidate) => candidate.id === stepId);
  if (!step) return <span className="text-[8px] text-[#9a7772]">Referenced step is not in the saved review snapshot.</span>;
  return <div className="mt-1.5 rounded border border-[#e9edef] bg-white p-2">
    <p className="text-[9px] font-semibold text-[#4a5b64]">Step {step.order}: {step.name} · {step.actionType}</p>
    <p className="mt-0.5 text-[8px] leading-3.5 text-[#71818a]">{step.description}</p>
    <p className="mt-0.5 text-[8px] text-[#71818a]">Responsible role: {step.assignedRole || "Unassigned"}</p>
    <pre className="mt-1 max-h-28 overflow-auto whitespace-pre-wrap break-words rounded bg-[#f8f9fa] p-1.5 text-[8px] text-[#6f7d85]">{inputSummary(step.inputs)}</pre>
  </div>;
}

export default function WorkflowApprovalPanel({ workflow, validation, onRequestsChange }: WorkflowApprovalPanelProps) {
  const [reviewerName, setReviewerName] = useState("");
  const [comments, setComments] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const fingerprint = useMemo(() => getWorkflowApprovalFingerprint(workflow), [workflow]);
  const requests = workflow.approvalRequests ?? [];
  const latest = requests.at(-1);
  const currentRequest = [...requests].reverse().find((request) => request.snapshotFingerprint === fingerprint && (request.status === "pending" || request.status === "approved"));
  const requiredCount = validation.approvalRequirements.filter((item) => item.kind === "required").length;
  const optionalCount = validation.approvalRequirements.filter((item) => item.kind === "recommended").length;
  const blocked = validation.findings.some((finding) => finding.blocksReadiness);

  function requestReview() {
    setError("");
    if (blocked) { setError("Resolve blocking validation errors before requesting review."); return; }
    const confirmation = requiredCount
      ? `Create a local review request with ${requiredCount} required approval item${requiredCount === 1 ? "" : "s"}${optionalCount ? ` and ${optionalCount} optional recommendation${optionalCount === 1 ? "" : "s"}` : ""}? This does not send a notification.`
      : "No approval requirement applies. Create an optional human review only? This does not make approval mandatory or send a notification.";
    if (!window.confirm(confirmation)) return;
    const result = createApprovalRequest(workflow, validation);
    if (!result.request) { setError(result.error ?? "Could not create a review request."); return; }
    onRequestsChange([...requests, result.request]);
  }

  function decide(request: ApprovalRequest, itemId: string, decision: "approved" | "rejected") {
    setError("");
    const result = decideApprovalItem(workflow, request, itemId, decision, reviewerName, comments[itemId] ?? "");
    if (result.request) onRequestsChange(requests.map((item) => item.id === request.id ? result.request! : item));
    if (result.error) setError(result.error);
  }

  return <section aria-labelledby="workflow-approval-heading" className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-2"><FileCheck2 size={15} className="text-[#557181]" /><div><h2 id="workflow-approval-heading" className="text-[12px] font-semibold text-[#34434b]">Human review</h2><p className="mt-0.5 text-[9px] text-[#87939b]">Local approval records · no identity or permission verification</p></div></div>
      <span className={`rounded border px-2 py-1 text-[9px] font-semibold ${currentRequest?.status === "approved" ? "border-[#dce7e3] bg-[#f5faf7] text-[#49665a]" : currentRequest || latest?.status === "stale" ? "border-[#e9e0cc] bg-[#faf7ef] text-[#8b7447]" : "border-[#e3e8ea] bg-[#fafbfb] text-[#718089]"}`}>{currentRequest ? requestStatusLabel(currentRequest) : latest ? requestStatusLabel(latest) : "Not submitted for review"}</span>
    </div>

    <div className="space-y-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[9px] leading-4 text-[#75858e]">{requiredCount ? `${requiredCount} required approval item${requiredCount === 1 ? "" : "s"}` : "No mandatory approval requirements"}{optionalCount ? ` · ${optionalCount} optional recommendation${optionalCount === 1 ? "" : "s"}` : ""}. Requesting review requires a structurally valid draft.</p>
        <button type="button" onClick={requestReview} disabled={blocked || Boolean(currentRequest)} className="inline-flex h-8 items-center gap-1.5 rounded bg-[#203d4e] px-3 text-[9px] font-semibold text-white hover:bg-[#294d61] disabled:cursor-not-allowed disabled:opacity-40">{latest?.status === "stale" ? <RotateCcw size={12} /> : <ShieldCheck size={12} />}{latest?.status === "stale" ? "Start new review" : "Request review"}</button>
      </div>
      {blocked && <p className="rounded border border-[#edd8d4] bg-[#fcf5f4] px-2.5 py-2 text-[9px] text-[#925c55]">Resolve blocking validation errors before opening a review request.</p>}
      {currentRequest?.status === "pending" && <p className="flex items-start gap-1.5 rounded border border-[#e9e0cc] bg-[#faf7ef] px-2.5 py-2 text-[9px] leading-4 text-[#806f4d]"><Clock3 size={12} className="mt-0.5 shrink-0" />Pending decisions apply only to the exact workflow version shown in this request. Any material edit will mark it stale.</p>}
      {error && <p role="alert" className="rounded border border-[#edd8d4] bg-[#fcf5f4] px-2.5 py-2 text-[9px] text-[#925c55]">{error}</p>}

      {requests.length === 0 ? <p className="rounded border border-dashed border-[#e0e6e8] bg-[#fbfcfc] px-3 py-3 text-[9px] leading-4 text-[#87939b]">No review requests have been created for this workflow.</p> : <div className="space-y-2">
        <h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Review history ({requests.length})</h3>
        {[...requests].reverse().map((request) => <details key={request.id} open={request.id === currentRequest?.id} className="rounded border border-[#e4e9eb] bg-[#fbfcfc]">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <span className="flex items-center gap-1.5 text-[9px] font-semibold text-[#4a5b64]"><CircleHelp size={12} />{requestStatusLabel(request)} · {formatTimestamp(request.createdAt)}</span>
            <span className="text-[8px] text-[#89959c]">{request.items.filter((item) => item.required).length} required · {request.items.filter((item) => !item.required).length} optional</span>
          </summary>
          <div className="space-y-3 border-t border-[#e9edef] p-3">
            <div className="rounded border border-[#e6eaec] bg-white p-2.5"><p className="text-[9px] font-semibold text-[#465761]">Workflow snapshot: {request.workflowSnapshot.name}</p><p className="mt-1 text-[8px] leading-3.5 text-[#75858e]">{request.workflowSnapshot.objective || request.workflowSnapshot.instruction}</p><p className="mt-1 text-[8px] text-[#87939b]">{request.workflowSnapshot.steps.length} steps · fingerprint captured at {formatTimestamp(request.createdAt)}</p></div>
            <details className="rounded border border-[#e6eaec] bg-white"><summary className="cursor-pointer px-2.5 py-2 text-[8px] font-semibold text-[#61747f]">Inspect all {request.workflowSnapshot.steps.length} steps in the submitted snapshot</summary><div className="space-y-1 border-t border-[#edf0f1] p-2">{request.workflowSnapshot.steps.map((step) => <SnapshotStep key={step.id} request={request} stepId={step.id} />)}</div></details>
            {request.staleReason && <p className="rounded border border-[#eadcda] bg-[#fbf3f2] px-2.5 py-2 text-[9px] leading-4 text-[#925c55]">Invalidation: {request.staleReason}</p>}
            {request.items.map((item) => <div key={item.id} className="rounded border border-[#e5e9eb] bg-white p-2.5">
              <div className="flex flex-wrap items-center gap-1.5"><h4 className="text-[9px] font-semibold text-[#465761]">{item.title}</h4><span className={`rounded px-1.5 py-0.5 text-[8px] ${item.required ? "bg-[#f7eeeb] text-[#8d625c]" : "bg-[#f1f3f4] text-[#718089]"}`}>{item.required ? "Required" : "Optional"}</span><span className="ml-auto text-[8px] font-medium text-[#75858e]">{item.decisionStatus}</span></div>
              <p className="mt-1 text-[8px] leading-3.5 text-[#75858e]">{item.reason}</p>
              {item.relatedStepIds.map((stepId) => <SnapshotStep key={stepId} request={request} stepId={stepId} />)}
              {item.reviewerDisplayName && <div className="mt-2 border-t border-[#edf0f1] pt-2 text-[8px] leading-4 text-[#75858e]"><p>Reviewer display name: <strong>{item.reviewerDisplayName}</strong> · {item.decidedAt ? formatTimestamp(item.decidedAt) : "Time unavailable"}</p>{item.reviewerComment && <p>Comment: {item.reviewerComment}</p>}</div>}
              {request.status === "pending" && item.decisionStatus === "pending" && <div className="mt-2 grid gap-2 md:grid-cols-[minmax(150px,0.7fr)_minmax(0,1.3fr)]">
                <div><label htmlFor={`reviewer-${item.id}`} className="mb-1 block text-[8px] font-medium text-[#718089]">Reviewer display name</label><input id={`reviewer-${item.id}`} value={reviewerName} onChange={(event) => setReviewerName(event.target.value)} className="h-8 w-full rounded border border-[#e3e8ea] px-2 text-[9px] text-[#465761]" placeholder="Enter your name" /></div>
                <div><label htmlFor={`review-comment-${item.id}`} className="mb-1 block text-[8px] font-medium text-[#718089]">Comment {"(required when rejecting)"}</label><textarea id={`review-comment-${item.id}`} rows={1} value={comments[item.id] ?? ""} onChange={(event) => setComments((current) => ({ ...current, [item.id]: event.target.value }))} className="w-full rounded border border-[#e3e8ea] px-2 py-1.5 text-[9px] leading-4 text-[#465761]" /></div>
                <div className="flex gap-1.5 md:col-span-2"><button type="button" onClick={() => decide(request, item.id, "approved")} className="inline-flex h-7 items-center gap-1 rounded border border-[#dce7e3] bg-[#f5faf7] px-2.5 text-[8px] font-semibold text-[#49665a]"><Check size={11} /> Approve</button><button type="button" onClick={() => decide(request, item.id, "rejected")} className="inline-flex h-7 items-center gap-1 rounded border border-[#eadcda] bg-[#fbf3f2] px-2.5 text-[8px] font-semibold text-[#925c55]"><X size={11} /> Reject</button></div>
              </div>}
            </div>)}
            {request.auditEvents.length > 0 && <div className="border-t border-[#e9edef] pt-2"><h4 className="text-[8px] font-semibold uppercase tracking-wide text-[#8b979e]">Local audit trail</h4><ol className="mt-1 space-y-1">{request.auditEvents.map((event) => <li key={event.id} className="text-[8px] leading-3.5 text-[#75858e]">{formatTimestamp(event.timestamp)} · <strong>{eventLabels[event.type]}</strong> · {event.actorDisplayLabel}{event.approvalItemId ? ` · item ${event.approvalItemId}` : ""}{event.comment ? ` · ${event.comment}` : ""}</li>)}</ol></div>}
          </div>
        </details>)}
      </div>}
      <p className="border-t border-[#edf0f1] pt-2.5 text-[8px] leading-3.5 text-[#89959c]">Reviewer names are manually entered display labels, not authenticated identities. This local history is editable browser data, not a tamper-proof compliance record. Approval does not execute the workflow.</p>
    </div>
  </section>;
}
