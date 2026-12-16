"use client";

import { useState } from "react";
import {
  Activity, Bell, CheckCircle2, CircleHelp, Command, FileCheck2, GitBranch,
  LayoutDashboard, ListChecks, Menu, Search, Settings2, ShieldCheck, Workflow, X,
} from "lucide-react";
import WorkflowBuilder from "./WorkflowBuilder";
import ExecutionMonitoring from "./ExecutionMonitoring";
import { createId } from "@/lib/workflows";

type AppSection = "Overview" | "Workflows" | "Monitoring" | "Tasks" | "Approvals" | "Activity" | "Settings";
interface FocusRunRequest { workflowId: string; runId: string; nonce: string }

const navigation = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Workflows", icon: Workflow },
  { label: "Monitoring", icon: Activity },
  { label: "Tasks", icon: ListChecks },
  { label: "Approvals", icon: ShieldCheck },
  { label: "Activity", icon: Activity },
  { label: "Settings", icon: Settings2 },
] as const;

const lifecycle = [
  { label: "Understand", detail: "Capture the requested outcome", icon: Search },
  { label: "Plan", detail: "Prepare an editable sequence", icon: GitBranch },
  { label: "Validate", detail: "Check required structure", icon: FileCheck2 },
  { label: "Approve", detail: "Human review (planned)", icon: ShieldCheck },
  { label: "Execute", detail: "Run local simulation only", icon: CheckCircle2 },
  { label: "Monitor", detail: "Review saved run outcomes", icon: Activity },
];

function ComingSoon({ section, onOpenWorkflows }: { section: Exclude<AppSection, "Overview" | "Workflows" | "Monitoring">; onOpenWorkflows: () => void }) {
  const Icon = navigation.find((item) => item.label === section)?.icon ?? CircleHelp;
  const details: Record<Exclude<AppSection, "Overview" | "Workflows" | "Monitoring">, string> = {
    Tasks: "Task assignment and task tracking will be available when workflow execution is connected.",
    Approvals: "Human approval handling is planned. No approval requests can be reviewed in this prototype.",
    Activity: "A general workspace activity feed is not available. Saved execution records are shown in Monitoring.",
    Settings: "Workspace and account settings are not configured in this local prototype.",
  };
  return <div className="mx-auto max-w-[1100px] px-5 py-8 sm:px-8 lg:px-10"><div className="rounded-md border border-[#dfe5e8] bg-white p-6 sm:p-8"><div className="flex h-9 w-9 items-center justify-center rounded bg-[#eef3f5] text-[#496575]"><Icon size={18} /></div><p className="mt-5 text-[9px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">Workspace</p><h1 className="mt-1.5 text-[24px] font-semibold tracking-[-0.04em] text-[#1d2b34]">{section}</h1><p className="mt-2 max-w-xl text-[12px] leading-5 text-[#78858d]">{details[section]}</p><span className="mt-5 inline-flex rounded border border-[#e5e9eb] bg-[#fafbfb] px-2 py-1 text-[9px] font-medium text-[#7d8b92]">Coming soon</span><div className="mt-6"><button onClick={onOpenWorkflows} className="inline-flex h-8 items-center gap-2 rounded bg-[#203d4e] px-3 text-[10px] font-semibold text-white hover:bg-[#294d61]"><Workflow size={13} /> Go to workflow builder</button></div></div></div>;
}

export default function Home() {
  const [section, setSection] = useState<AppSection>("Workflows");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [focusRun, setFocusRun] = useState<FocusRunRequest | null>(null);

  function navigateTo(next: AppSection) {
    setSection(next);
    setMobileMenuOpen(false);
  }

  function openRunInBuilder(workflowId: string, runId: string) {
    setFocusRun({ workflowId, runId, nonce: createId() });
    navigateTo("Workflows");
  }

  const navigationList = <nav aria-label="Workspace navigation" className="space-y-1">{navigation.map((item) => {
    const active = item.label === section;
    return <button key={item.label} onClick={() => navigateTo(item.label)} aria-current={active ? "page" : undefined} className={`flex h-9 w-full items-center gap-3 rounded px-3 text-left text-[12px] transition ${active ? "bg-[#edf2f4] font-semibold text-[#203c4d]" : "text-[#64717a] hover:bg-[#f5f7f8] hover:text-[#26343d]"}`}><item.icon size={16} strokeWidth={1.8} /><span>{item.label}</span>{item.label === "Workflows" && <span className="ml-auto rounded bg-white px-1.5 py-0.5 text-[9px] text-[#84919a]">Builder</span>}</button>;
  })}</nav>;

  return <main className="min-h-screen bg-[#f6f7f8] text-[#17212b]"><div className="flex min-h-screen">
    <aside className="hidden w-[230px] shrink-0 flex-col border-r border-[#e7e9eb] bg-white lg:flex"><div className="flex h-[68px] items-center gap-3 border-b border-[#edf0f1] px-5"><div className="flex h-8 w-8 items-center justify-center rounded bg-[#142b3b] text-white"><Workflow size={17} strokeWidth={1.8} /></div><div><div className="text-[14px] font-semibold tracking-[-0.03em] text-[#17212b]">RELAY<span className="text-[#587181]">.</span></div><div className="text-[9px] font-medium uppercase tracking-[0.14em] text-[#87929a]">Workflow operations</div></div></div><div className="px-3 pt-5"><p className="mb-2 px-2 text-[9px] font-semibold uppercase tracking-[0.13em] text-[#9aa3a9]">Workspace</p>{navigationList}</div><div className="mt-auto border-t border-[#edf0f1] p-4"><div className="flex items-center gap-2.5"><div className="flex h-7 w-7 items-center justify-center rounded-full bg-[#e8edf0] text-[9px] font-semibold text-[#405967]">RP</div><div><p className="text-[10px] font-semibold text-[#34424b]">Local workspace</p><p className="mt-0.5 text-[9px] text-[#929ca3]">Prototype environment</p></div></div></div></aside>

    <section className="min-w-0 flex-1"><header className="relative z-20 flex min-h-[64px] items-center justify-between border-b border-[#e7e9eb] bg-white px-4 sm:px-6"><div className="flex items-center gap-3"><button onClick={() => setMobileMenuOpen((open) => !open)} aria-label={mobileMenuOpen ? "Close navigation" : "Open navigation"} aria-expanded={mobileMenuOpen} className="rounded p-2 text-[#53646e] hover:bg-[#f3f5f6] lg:hidden">{mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}</button><div className="flex items-center gap-2 text-[11px] text-[#8b969d]"><span className="font-medium text-[#43525c]">Workspace</span><span>/</span><span>{section}</span></div></div><div className="flex items-center gap-2"><button disabled title="Search is not available in this prototype" aria-label="Search unavailable in prototype" className="inline-flex h-8 items-center gap-2 rounded border border-[#e8ebed] px-2.5 text-[10px] text-[#9aa4aa] disabled:cursor-not-allowed"><Command size={12} /><span className="hidden sm:inline">Search unavailable</span></button><button disabled title="Notifications are not available in this prototype" aria-label="Notifications unavailable in prototype" className="inline-flex h-8 items-center gap-2 rounded border border-[#e8ebed] px-2.5 text-[10px] text-[#9aa4aa] disabled:cursor-not-allowed"><Bell size={13} /><span className="hidden sm:inline">Unavailable</span></button></div>
      {mobileMenuOpen && <div className="absolute left-0 right-0 top-full border-b border-[#e7e9eb] bg-white p-3 shadow-md lg:hidden"><p className="mb-2 px-2 text-[9px] font-semibold uppercase tracking-[0.13em] text-[#9aa3a9]">Workspace navigation</p>{navigationList}</div>}
    </header>

      <div className={section === "Overview" ? "block" : "hidden"}><div className="mx-auto max-w-[1100px] space-y-5 px-5 py-7 sm:px-8 lg:px-10"><div><p className="text-[10px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">From Instructions to Execution</p><h1 className="mt-1.5 text-[25px] font-semibold tracking-[-0.04em] text-[#1d2b34]">Overview</h1><p className="mt-1 text-[12px] text-[#78858d]">Build and review structured workflow drafts in a local prototype.</p></div><section className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-[#dfe5e8] bg-white p-4 sm:p-5"><div><h2 className="text-[12px] font-semibold text-[#34434b]">Workflow design is available</h2><p className="mt-1 text-[10px] text-[#87939b]">Create deterministic example plans and save them in local SQLite.</p></div><button onClick={() => navigateTo("Workflows")} className="inline-flex h-8 items-center gap-2 rounded bg-[#203d4e] px-3 text-[10px] font-semibold text-white hover:bg-[#294d61]"><Workflow size={13} /> Open workflow builder</button></section><section><h2 className="mb-2 text-[11px] font-semibold text-[#35444d]">Workflow lifecycle</h2><div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{lifecycle.map((stage, index) => <div key={stage.label} className="flex items-center gap-3 rounded-md border border-[#e5e9eb] bg-white p-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-[#eff3f5] text-[#496575]"><stage.icon size={14} /></span><div><p className="text-[10px] font-semibold text-[#35444d]">{String(index + 1).padStart(2, "0")} · {stage.label}</p><p className="mt-0.5 text-[9px] text-[#89959c]">{stage.detail}</p></div></div>)}</div></section><p className="flex items-center gap-2 border-t border-[#e6eaec] pt-3 text-[9px] text-[#98a2a8]"><CircleHelp size={12} /> Local prototype · Simulations have no external effects; monitoring reads saved local runs from SQLite.</p></div></div>
      <WorkflowBuilder visible={section === "Workflows"} focusRun={focusRun} onFocusRunHandled={() => setFocusRun(null)} />
      {section === "Monitoring" && <ExecutionMonitoring onOpenRun={openRunInBuilder} />}
      {section !== "Overview" && section !== "Workflows" && section !== "Monitoring" && <ComingSoon section={section} onOpenWorkflows={() => navigateTo("Workflows")} />}
    </section>
  </div></main>;
}
