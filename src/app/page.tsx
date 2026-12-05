"use client";

import { useState } from "react";
import WorkflowBuilder from "./WorkflowBuilder";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock3,
  Command,
  FileCheck2,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  Search,
  Settings2,
  ShieldCheck,
  Workflow,
  X,
} from "lucide-react";

const navigation = [
  { label: "Overview", icon: LayoutDashboard, active: true },
  { label: "Workflows", icon: Workflow, count: "04" },
  { label: "Tasks", icon: ListChecks, count: "12" },
  { label: "Approvals", icon: ShieldCheck, count: "03" },
  { label: "Activity", icon: Activity },
];

const runs = [
  { name: "New customer inquiry", detail: "Sales operations · Run #RL-2048", time: "09:42", state: "Waiting for approval", tone: "amber" },
  { name: "Quotation follow-up", detail: "Customer success · Run #RL-2047", time: "09:18", state: "Completed", tone: "green" },
  { name: "Assign site inspection", detail: "Field operations · Run #RL-2046", time: "08:56", state: "In progress", tone: "blue" },
  { name: "Update customer record", detail: "CRM operations · Run #RL-2045", time: "Yesterday", state: "Needs review", tone: "red" },
];

const approvals = [
  { title: "Assign lead to field sales", detail: "New inquiry · Acme Industries", age: "12 min ago", initials: "AI" },
  { title: "Send quotation reminder", detail: "Follow-up · Northstar Glass", age: "28 min ago", initials: "NG" },
  { title: "Create site visit task", detail: "Site inspection · Project 018", age: "1 hr ago", initials: "P" },
];

const stages = [
  { label: "Understand", detail: "Interpret the request", icon: Search },
  { label: "Plan", detail: "Build an action plan", icon: GitBranch },
  { label: "Validate", detail: "Check rules & access", icon: FileCheck2 },
  { label: "Approve", detail: "Keep a human in control", icon: ShieldCheck },
  { label: "Execute", detail: "Run approved actions", icon: CheckCircle2 },
];

export default function Home() {
  const [instruction, setInstruction] = useState("");
  const [showDraft, setShowDraft] = useState(false);
  const [showBuilder, setShowBuilder] = useState(true);

  function createDraft() {
    if (!instruction.trim()) return;
    setShowDraft(true);
  }

  return (
    <main className="min-h-screen bg-[#f6f7f8] text-[#17212b]">
      <div className="flex min-h-screen">
        <aside className="hidden w-[248px] shrink-0 flex-col border-r border-[#e7e9eb] bg-white lg:flex">
          <div className="flex h-[76px] items-center gap-3 border-b border-[#edf0f1] px-6">
            <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#142b3b] text-white">
              <Workflow size={19} strokeWidth={1.8} />
            </div>
            <div>
              <div className="text-[15px] font-semibold tracking-[-0.03em] text-[#17212b]">RELAY<span className="text-[#587181]">.</span></div>
              <div className="text-[10px] font-medium uppercase tracking-[0.14em] text-[#87929a]">Workflow operations</div>
            </div>
          </div>

          <div className="px-4 pt-6">
            <button className="flex w-full items-center justify-between rounded-lg border border-[#e7e9eb] px-3 py-2.5 text-left transition hover:bg-[#f8f9fa]">
              <span className="flex items-center gap-2.5">
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#eaf0f3] text-[11px] font-semibold text-[#294758]">DW</span>
                <span>
                  <span className="block text-xs font-semibold text-[#293640]">Demo workspace</span>
                  <span className="mt-0.5 block text-[10px] text-[#8a959d]">Personal environment</span>
                </span>
              </span>
              <ChevronDown size={14} className="text-[#8a959d]" />
            </button>
          </div>

          <nav className="mt-8 px-3">
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#9aa3a9]">Workspace</p>
            <div className="space-y-1">
              {navigation.map((item) => (
                <a key={item.label} href={item.label === "Overview" ? "#overview" : item.label === "Workflows" ? "#workflows" : item.label === "Activity" ? "#activity" : "#approvals"} onClick={(event) => { if (item.label === "Overview" || item.label === "Workflows") { event.preventDefault(); setShowBuilder(item.label === "Workflows"); } }} className={`group flex h-10 items-center gap-3 rounded-md px-3 text-[13px] transition ${(item.label === "Overview" ? !showBuilder : item.label === "Workflows" ? showBuilder : false) ? "bg-[#edf2f4] font-semibold text-[#203c4d]" : "text-[#64717a] hover:bg-[#f5f7f8] hover:text-[#26343d]"}`}>
                  <item.icon size={17} strokeWidth={1.8} />
                  <span>{item.label}</span>
                  {item.count && <span className="ml-auto rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#84919a]">{item.count}</span>}
                </a>
              ))}
            </div>
          </nav>

          <div className="mt-8 px-3">
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.13em] text-[#9aa3a9]">Manage</p>
            <a href="#settings" className="flex h-10 items-center gap-3 rounded-md px-3 text-[13px] text-[#64717a] transition hover:bg-[#f5f7f8]">
              <Settings2 size={17} strokeWidth={1.8} /> Settings
            </a>
          </div>

          <div className="mt-auto border-t border-[#edf0f1] p-4">
            <div className="flex items-center gap-3 rounded-lg px-2 py-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8edf0] text-[11px] font-semibold text-[#405967]">RP</div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-[#34424b]">Workspace owner</p>
                <p className="mt-0.5 text-[10px] text-[#929ca3]">Local prototype</p>
              </div>
              <ChevronDown size={14} className="text-[#929ca3]" />
            </div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="flex h-[76px] items-center justify-between border-b border-[#e7e9eb] bg-white px-5 sm:px-8">
            <div className="flex items-center gap-2 text-xs text-[#8b969d]">
              <span className="font-medium text-[#43525c]">Workspace</span>
              <span>/</span>
              <span>{showBuilder ? "Workflow builder" : "Overview"}</span>
            </div>
            <div className="flex items-center gap-2 sm:gap-4">
              <div className="hidden items-center gap-2 rounded-md border border-[#e8ebed] px-2.5 py-1.5 text-[11px] text-[#87939b] sm:flex">
                <Command size={12} /> <span>Search</span> <kbd className="rounded border border-[#e5e8ea] bg-[#f8f9fa] px-1 py-0.5 text-[9px]">⌘ K</kbd>
              </div>
              <button aria-label="Notifications" className="relative rounded-md p-2 text-[#71808a] hover:bg-[#f5f7f8]">
                <Bell size={17} strokeWidth={1.8} />
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#bd7841]" />
              </button>
              <div className="hidden h-6 w-px bg-[#e8ebed] sm:block" />
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8edf0] text-[11px] font-semibold text-[#405967]">RP</span>
            </div>
          </header>

          {showBuilder ? <div id="workflows"><WorkflowBuilder /></div> : <div id="overview" className="mx-auto max-w-[1440px] space-y-7 px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.13em] text-[#84919a]">Saturday, 5 December 2026</p>
                <h1 className="mt-2 text-[27px] font-semibold tracking-[-0.045em] text-[#1d2b34] sm:text-[30px]">Overview</h1>
                <p className="mt-1.5 text-[13px] text-[#78858d]">A clear view of the work moving through your operations.</p>
              </div>
              <div className="flex items-center gap-2 rounded-md border border-[#e3e7e9] bg-white px-3 py-2 text-[11px] text-[#697780]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#b88a50]" />
                Illustrative demo data
              </div>
            </div>

            <section className="overflow-hidden rounded-xl border border-[#dfe5e8] bg-white shadow-[0_1px_2px_rgba(20,35,45,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f1] px-5 py-4 sm:px-6">
                <div>
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#263640]">
                    <Command size={15} className="text-[#557181]" /> Start with an instruction
                  </div>
                  <p className="mt-1 text-[11px] text-[#87939b]">Describe the outcome. RELAY will turn it into a controlled workflow.</p>
                </div>
                <span className="rounded border border-[#e7ebed] bg-[#fafbfb] px-2 py-1 text-[10px] text-[#87939b]">Natural language</span>
              </div>
              <div className="p-5 sm:p-6">
                <label htmlFor="instruction" className="sr-only">Describe the task you want to automate</label>
                <textarea
                  id="instruction"
                  value={instruction}
                  onChange={(event) => { setInstruction(event.target.value); setShowDraft(false); }}
                  placeholder="Example: When a new customer asks for a quotation, capture the requirements, prepare a sales task and send it for approval before assigning it."
                  rows={3}
                  className="w-full resize-y border-0 bg-transparent p-0 text-[14px] leading-6 text-[#2c3a43] outline-none placeholder:text-[#a2acb2] focus:ring-0"
                />
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#edf0f1] pt-4">
                  <p className="text-[10px] text-[#98a2a8]">No actions are executed without validation and approval.</p>
                  <button onClick={createDraft} disabled={!instruction.trim()} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#203d4e] px-4 text-[12px] font-semibold text-white transition hover:bg-[#294d61] disabled:cursor-not-allowed disabled:opacity-40">
                    Build workflow plan <ArrowRight size={14} />
                  </button>
                </div>
                {showDraft && (
                  <div className="mt-4 flex items-start gap-2 rounded-md border border-[#dce7e3] bg-[#f5faf7] p-3 text-[12px] text-[#49665a]">
                    <Check size={15} className="mt-0.5 shrink-0" />
                    <span><strong>Instruction captured locally.</strong> The AI planning service is not connected yet; this prototype has not created or executed a workflow.</span>
                    <button aria-label="Dismiss message" onClick={() => setShowDraft(false)} className="ml-auto text-[#80968b]"><X size={14} /></button>
                  </div>
                )}
              </div>
            </section>

            <section>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#2b3942]">How RELAY handles work</h2>
                  <p className="mt-1 text-[11px] text-[#89959c]">A controlled path from request to outcome.</p>
                </div>
                <span className="hidden text-[10px] text-[#9aa4aa] sm:block">Core execution model</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
                {stages.map((stage, index) => (
                  <div key={stage.label} className="relative flex min-h-[88px] items-start gap-3 rounded-lg border border-[#e5e9eb] bg-white p-3.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#eff3f5] text-[#496575]">
                      <stage.icon size={16} strokeWidth={1.8} />
                    </div>
                    <div className="pt-0.5">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-[#a0a9ae]">0{index + 1}</span>
                        <p className="text-[12px] font-semibold text-[#35444d]">{stage.label}</p>
                      </div>
                      <p className="mt-1 text-[10px] leading-4 text-[#89959c]">{stage.detail}</p>
                    </div>
                    {index < stages.length - 1 && <ArrowRight size={13} className="absolute -right-2.5 top-1/2 z-10 hidden -translate-y-1/2 text-[#b0b9be] xl:block" />}
                  </div>
                ))}
              </div>
            </section>

            <div className="grid gap-6 xl:grid-cols-[1.45fr_1fr]">
              <section id="activity" className="overflow-hidden rounded-xl border border-[#e3e7e9] bg-white">
                <div className="flex items-center justify-between border-b border-[#edf0f1] px-5 py-4 sm:px-6">
                  <div>
                    <h2 className="text-[13px] font-semibold text-[#2b3942]">Recent executions</h2>
                    <p className="mt-1 text-[10px] text-[#929da4]">A sample of workflow activity</p>
                  </div>
                  <button className="inline-flex items-center gap-1 text-[11px] font-medium text-[#587485] hover:text-[#29495b]">View activity <ArrowUpRight size={13} /></button>
                </div>
                <div className="divide-y divide-[#f0f2f3]">
                  {runs.map((run) => (
                    <div key={run.name} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6">
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#f3f5f6] text-[#71818a]"><Workflow size={15} /></div>
                        <div className="min-w-0">
                          <p className="truncate text-[12px] font-semibold text-[#3b4850]">{run.name}</p>
                          <p className="mt-1 truncate text-[10px] text-[#929da4]">{run.detail}</p>
                        </div>
                      </div>
                      <div className="ml-11 flex items-center gap-4 sm:ml-0">
                        <span className={`inline-flex items-center gap-1.5 rounded px-2 py-1 text-[10px] font-medium ${run.tone === "green" ? "bg-[#edf6f0] text-[#568066]" : run.tone === "amber" ? "bg-[#faf3e9] text-[#a8793f]" : run.tone === "red" ? "bg-[#fbefed] text-[#ad665a]" : "bg-[#edf3f7] text-[#5b7d91]"}`}>
                          <span className={`h-1.5 w-1.5 rounded-full ${run.tone === "green" ? "bg-[#6b9c7b]" : run.tone === "amber" ? "bg-[#c29354]" : run.tone === "red" ? "bg-[#c47a6e]" : "bg-[#7296aa]"}`} />
                          {run.state}
                        </span>
                        <span className="w-14 text-right text-[10px] tabular-nums text-[#9aa4aa]">{run.time}</span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="border-t border-[#edf0f1] bg-[#fbfcfc] px-5 py-3 sm:px-6">
                  <p className="text-[10px] text-[#9aa4aa]">Sample records shown for interface preview. Live execution history will appear when connected.</p>
                </div>
              </section>

              <section id="approvals" className="overflow-hidden rounded-xl border border-[#e3e7e9] bg-white">
                <div className="flex items-center justify-between border-b border-[#edf0f1] px-5 py-4 sm:px-6">
                  <div>
                    <h2 className="text-[13px] font-semibold text-[#2b3942]">Approval inbox</h2>
                    <p className="mt-1 text-[10px] text-[#929da4]">Actions requiring a human decision</p>
                  </div>
                  <span className="rounded-md bg-[#faf3e9] px-2 py-1 text-[10px] font-semibold text-[#a8793f]">03 pending</span>
                </div>
                <div className="divide-y divide-[#f0f2f3]">
                  {approvals.map((item) => (
                    <div key={item.title} className="flex items-start gap-3 px-5 py-4 sm:px-6">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#f2f4f5] text-[10px] font-semibold text-[#62747f]">{item.initials}</div>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12px] font-semibold text-[#3b4850]">{item.title}</p>
                        <p className="mt-1 text-[10px] text-[#8e9aa1]">{item.detail}</p>
                        <div className="mt-2 flex items-center gap-1 text-[10px] text-[#a0a9ae]"><Clock3 size={11} /> {item.age}</div>
                      </div>
                      <button aria-label={`Review ${item.title}`} className="mt-1 rounded-md border border-[#e5e9eb] px-2.5 py-1.5 text-[10px] font-medium text-[#5e7481] hover:bg-[#f7f9fa]">Review</button>
                    </div>
                  ))}
                </div>
                <div className="border-t border-[#edf0f1] px-5 py-3 sm:px-6">
                  <button className="text-[11px] font-medium text-[#587485] hover:text-[#29495b]">Open approval inbox <ArrowUpRight size={12} className="ml-1 inline" /></button>
                </div>
              </section>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e6eaec] pt-4 text-[10px] text-[#9aa4aa]">
              <span>RELAY · From instructions to execution</span>
              <span className="flex items-center gap-1.5"><CircleAlert size={12} /> Prototype environment · No external actions enabled</span>
            </footer>
          </div>}
        </section>
      </div>
    </main>
  );
}
