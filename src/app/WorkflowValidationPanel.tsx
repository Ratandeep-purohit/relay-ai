import { AlertCircle, CheckCircle2, CircleHelp, Info, ShieldCheck } from "lucide-react";
import type { WorkflowPlan } from "@/lib/workflows";
import type { ValidationFinding, ValidationResult } from "@/lib/validation/types";

const severityPresentation = {
  error: { label: "Blocking error", icon: AlertCircle, classes: "border-[#edd8d4] bg-[#fcf5f4] text-[#925c55]" },
  warning: { label: "Warning", icon: CircleHelp, classes: "border-[#e9e0cc] bg-[#faf7ef] text-[#8b7447]" },
  info: { label: "Information", icon: Info, classes: "border-[#e3e8ea] bg-[#f8fafb] text-[#667780]" },
} as const;

const readinessPresentation = {
  blocked: { label: "Blocked", icon: AlertCircle, classes: "border-[#edd8d4] bg-[#fcf5f4] text-[#925c55]" },
  needs_attention: { label: "Needs attention", icon: CircleHelp, classes: "border-[#e9e0cc] bg-[#faf7ef] text-[#8b7447]" },
  ready_for_review: { label: "Ready for human review", icon: CheckCircle2, classes: "border-[#dce7e3] bg-[#f5faf7] text-[#49665a]" },
} as const;

function StepReferences({ finding, workflow }: { finding: ValidationFinding; workflow: WorkflowPlan }) {
  const related = finding.relatedStepIds.flatMap((stepId) => {
    const step = workflow.steps.find((candidate) => candidate.id === stepId);
    return step ? [{ id: stepId, name: step.name, order: step.order }] : [];
  });
  if (!related.length) return null;
  return <div className="mt-2 flex flex-wrap gap-1.5">{related.map((step) => <a key={step.id} href={`#workflow-step-${step.id}`} className="rounded border border-[#e2e7e9] bg-white px-2 py-1 text-[9px] font-medium text-[#496575] underline-offset-2 hover:underline">Step {step.order}: {step.name}</a>)}</div>;
}

export default function WorkflowValidationPanel({ workflow, result }: { workflow: WorkflowPlan; result: ValidationResult }) {
  const readiness = readinessPresentation[result.status];
  const ReadinessIcon = readiness.icon;

  return <section aria-labelledby="workflow-validation-heading" aria-live="polite" className="overflow-hidden rounded-md border border-[#dfe5e8] bg-white">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-4 py-3.5 sm:px-5">
      <div className="flex items-center gap-2"><ShieldCheck size={15} className="text-[#557181]" /><div><h2 id="workflow-validation-heading" className="text-[12px] font-semibold text-[#34434b]">Validation &amp; policy review</h2><p className="mt-0.5 text-[9px] text-[#87939b]">Local structural checks and explicitly configured rules</p></div></div>
      <span className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-[9px] font-semibold ${readiness.classes}`}><ReadinessIcon size={12} />{readiness.label}</span>
    </div>

    <div className="flex flex-wrap gap-2 border-b border-[#edf0f1] px-4 py-3 sm:px-5">
      <span className="rounded bg-[#fcf5f4] px-2 py-1 text-[9px] text-[#925c55]">{result.errorCount} blocking errors</span>
      <span className="rounded bg-[#faf7ef] px-2 py-1 text-[9px] text-[#8b7447]">{result.warningCount} warnings</span>
      <span className="rounded bg-[#f4f6f7] px-2 py-1 text-[9px] text-[#667780]">{result.informationCount} information</span>
    </div>

    <div className="grid gap-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(220px,0.7fr)]">
      <div>
        <h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Findings</h3>
        {result.findings.length === 0 ? <p className="mt-2 text-[10px] text-[#5d8068]">No validation findings. Local checks found no configured rule issues.</p> : <ul className="mt-2 space-y-2">{result.findings.map((finding) => {
          const presentation = severityPresentation[finding.severity];
          const FindingIcon = presentation.icon;
          return <li key={finding.id} className={`rounded border p-2.5 ${presentation.classes}`}>
            <div className="flex items-start gap-2"><FindingIcon size={13} className="mt-0.5 shrink-0" /><div className="min-w-0"><div className="flex flex-wrap items-center gap-1.5"><span className="text-[10px] font-semibold">{finding.title}</span><span className="rounded bg-white/70 px-1.5 py-0.5 text-[8px]">{presentation.label}</span></div>
              <p className="mt-1 text-[9px] leading-4">{finding.explanation}</p><p className="mt-0.5 text-[8px] leading-3.5 opacity-80">{finding.reason}</p>
              {finding.fieldPath && <p className="mt-1 break-all font-mono text-[8px] opacity-75">Field: {finding.fieldPath}</p>}
              <StepReferences finding={finding} workflow={workflow} />
            </div></div>
          </li>;
        })}</ul>}
      </div>

      <div>
        <h3 className="text-[9px] font-semibold uppercase tracking-wide text-[#8b979e]">Approval requirements</h3>
        {result.approvalRequirements.length === 0 ? <p className="mt-2 text-[9px] leading-4 text-[#89959c]">No configured approval requirement or default review recommendation applies to these steps.</p> : <ul className="mt-2 space-y-2">{result.approvalRequirements.map((requirement) => <li key={requirement.id} className="rounded border border-[#e5e9eb] bg-[#fafbfb] p-2.5">
          <div className="flex flex-wrap items-center gap-1.5"><span className="text-[10px] font-semibold text-[#475862]">{requirement.title}</span><span className={`rounded px-1.5 py-0.5 text-[8px] ${requirement.configured ? "bg-[#edf2f4] text-[#5c737f]" : "bg-[#f5f1e8] text-[#8b7447]"}`}>{requirement.configured ? "Configured" : "Default recommendation"}</span></div>
          <p className="mt-1 text-[9px] leading-4 text-[#74838b]">{requirement.reason}</p>
          {requirement.approvalStepId && (() => { const step = workflow.steps.find((candidate) => candidate.id === requirement.approvalStepId); return step ? <a href={`#workflow-step-${step.id}`} className="mt-1 inline-block text-[9px] font-medium text-[#496575] underline-offset-2 hover:underline">Review step {step.order}: {step.name}</a> : null; })()}
        </li>)}</ul>}
        <p className="mt-3 border-t border-[#edf0f1] pt-2.5 text-[8px] leading-3.5 text-[#89959c]">Role names are descriptive labels only. This local engine does not verify identities, permissions, or business authorization. It does not request approval or execute actions.</p>
      </div>
    </div>
  </section>;
}
