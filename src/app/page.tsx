
"use client";

import {
  Activity,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  CirclePlay,
  Clock3,
  GitBranch,
  LayoutDashboard,
  ListTodo,
  Plus,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Workflow,
  Zap,
} from "lucide-react";

const stats = [
  { label: "Active Workflows", value: "12", change: "+3 this week", icon: Workflow },
  { label: "Tasks Completed", value: "284", change: "+18.6%", icon: CheckCircle2 },
  { label: "Pending Approvals", value: "08", change: "Needs attention", icon: ShieldCheck },
  { label: "Success Rate", value: "98.4%", change: "+2.4%", icon: TrendingUp },
];

const activities = [
  { title: "Quotation workflow completed", detail: "Customer: Acme Industries", time: "2 minutes ago", status: "Completed" },
  { title: "Sales assignment awaiting approval", detail: "Workflow: New customer inquiry", time: "14 minutes ago", status: "Approval" },
  { title: "Follow-up reminder scheduled", detail: "Customer: Northstar Glass", time: "32 minutes ago", status: "Scheduled" },
  { title: "Customer request analyzed", detail: "Workflow: Lead qualification", time: "1 hour ago", status: "Completed" },
];

const workflows = [
  { name: "Customer Inquiry Processing", category: "Sales Operations", runs: 48, status: "Active" },
  { name: "Quotation Follow-up", category: "Customer Success", runs: 32, status: "Active" },
  { name: "Task Assignment", category: "Operations", runs: 21, status: "Active" },
];

export default function Home() {
  return (
    <main className="min-h-screen bg-[#0b1120] text-slate-100">
      <div className="flex min-h-screen">
        <aside className="hidden w-64 shrink-0 border-r border-white/[0.07] bg-[#0d1526] p-5 lg:flex lg:flex-col">
          <div className="flex items-center gap-3 px-2 py-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/15 text-blue-400">
              <Zap size={22} />
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-wide">RELAY AI</h1>
              <p className="text-xs text-slate-500">Workflow Intelligence</p>
            </div>
          </div>

          <div className="mt-10">
            <p className="mb-3 px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-500">Workspace</p>
            <nav className="space-y-1">
              {[
                { name: "Overview", icon: LayoutDashboard, active: true },
                { name: "Workflows", icon: Workflow },
                { name: "Tasks", icon: ListTodo },
                { name: "Approvals", icon: ShieldCheck },
                { name: "Activity Logs", icon: Activity },
              ].map((item) => (
                <div key={item.name} className={`flex cursor-pointer items-center gap-3 rounded-lg px-3 py-3 text-sm ${item.active ? "bg-blue-500/15 text-blue-400" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}>
                  <item.icon size={18} />
                  {item.name}
                  {item.name === "Approvals" && <span className="ml-auto rounded-md bg-amber-400/15 px-2 py-0.5 text-xs text-amber-300">8</span>}
                </div>
              ))}
            </nav>
          </div>

          <div className="mt-auto rounded-xl border border-blue-400/10 bg-blue-500/[0.07] p-4">
            <div className="flex items-center gap-2 text-sm font-medium text-blue-300">
              <Sparkles size={16} /> AI Assistant
            </div>
            <p className="mt-2 text-xs leading-5 text-slate-400">Your workflow intelligence engine is ready to help.</p>
            <div className="mt-3 flex items-center gap-2 text-xs text-emerald-400">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> System operational
            </div>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] px-6 py-5 lg:px-9">
            <div>
              <p className="text-xs text-slate-500">Workspace / Overview</p>
              <h2 className="mt-1 text-xl font-semibold">Command Center</h2>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/[0.07] px-3 py-2 text-xs text-emerald-400 sm:flex">
                <span className="h-2 w-2 rounded-full bg-emerald-400" /> All systems operational
              </div>
              <button className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-500">
                <Plus size={17} /> New Workflow
              </button>
            </div>
          </header>

          <div className="mx-auto max-w-[1500px] space-y-8 p-6 lg:p-9">
            <div>
              <div className="flex items-center gap-2 text-sm text-blue-400">
                <Sparkles size={16} /> Intelligence at work
              </div>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight">Good morning, Builder.</h1>
              <p className="mt-2 text-sm text-slate-400">Here&apos;s what&apos;s happening across your automated workflows.</p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {stats.map((stat) => (
                <div key={stat.label} className="rounded-xl border border-white/[0.07] bg-[#111c30] p-5">
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-slate-400">{stat.label}</p>
                    <stat.icon size={19} className="text-blue-400" />
                  </div>
                  <p className="mt-5 text-3xl font-semibold tracking-tight">{stat.value}</p>
                  <p className="mt-2 text-xs text-emerald-400">{stat.change}</p>
                </div>
              ))}
            </div>

            <div className="grid gap-6 xl:grid-cols-[1.5fr_1fr]">
              <div className="rounded-xl border border-white/[0.07] bg-[#111c30] p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">Workflow Activity</h3>
                    <p className="mt-1 text-xs text-slate-500">Execution overview · Last 7 days</p>
                  </div>
                  <button className="text-xs text-blue-400">This week</button>
                </div>
                <div className="mt-8 flex h-44 items-end justify-between gap-3">
                  {[42, 65, 48, 82, 58, 94, 72].map((height, i) => (
                    <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-3">
                      <div className="w-full rounded-t-md bg-gradient-to-t from-blue-700 to-blue-400 opacity-90" style={{ height: `${height}%` }} />
                      <span className="text-[11px] text-slate-500">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i]}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#111c30] p-6">
                <h3 className="font-semibold">AI Execution Health</h3>
                <p className="mt-1 text-xs text-slate-500">Current system performance</p>
                <div className="mt-7 flex items-center justify-center">
                  <div className="flex h-36 w-36 flex-col items-center justify-center rounded-full border-[10px] border-emerald-400/20 outline outline-2 outline-emerald-400/50">
                    <span className="text-3xl font-semibold">98.4%</span>
                    <span className="mt-1 text-xs text-slate-500">Success rate</span>
                  </div>
                </div>
                <div className="mt-6 flex justify-between border-t border-white/[0.07] pt-4 text-xs">
                  <span className="text-slate-400">Successful executions</span>
                  <span className="text-emerald-400">284</span>
                </div>
              </div>
            </div>

            <div className="grid gap-6 xl:grid-cols-2">
              <div className="rounded-xl border border-white/[0.07] bg-[#111c30] p-6">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Active Workflows</h3>
                  <button className="text-xs text-blue-400">View all</button>
                </div>
                <div className="mt-5 space-y-4">
                  {workflows.map((workflow) => (
                    <div key={workflow.name} className="flex items-center justify-between gap-3 border-b border-white/[0.06] pb-4 last:border-0 last:pb-0">
                      <div className="flex items-center gap-3">
                        <div className="rounded-lg bg-blue-500/10 p-2.5 text-blue-400"><GitBranch size={18} /></div>
                        <div>
                          <p className="text-sm font-medium">{workflow.name}</p>
                          <p className="mt-1 text-xs text-slate-500">{workflow.category}</p>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-medium">{workflow.runs} runs</p>
                        <p className="mt-1 text-xs text-emerald-400">{workflow.status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.07] bg-[#111c30] p-6">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">Recent Activity</h3>
                  <button className="text-xs text-blue-400">Activity log</button>
                </div>
                <div className="mt-5 space-y-5">
                  {activities.map((activity) => (
                    <div key={activity.title} className="flex gap-3">
                      <div className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${activity.status === "Completed" ? "bg-emerald-400" : activity.status === "Approval" ? "bg-amber-400" : "bg-blue-400"}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium">{activity.title}</p>
                        <p className="mt-1 text-xs text-slate-500">{activity.detail}</p>
                        <p className="mt-1 text-[11px] text-slate-600">{activity.time}</p>
                      </div>
                      <span className="text-[10px] text-slate-500">{activity.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-blue-400/15 bg-gradient-to-r from-blue-500/[0.10] to-transparent p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-blue-500/15 p-3 text-blue-400"><Bot size={24} /></div>
                  <div>
                    <h3 className="font-semibold">Ready to automate something?</h3>
                    <p className="mt-1 text-sm text-slate-400">Describe a task and let RELAY AI plan the workflow.</p>
                  </div>
                </div>
                <button className="flex items-center gap-2 rounded-lg border border-blue-400/20 bg-blue-500/10 px-4 py-2.5 text-sm text-blue-300 hover:bg-blue-500/20">
                  <CirclePlay size={17} /> Create automation <ArrowUpRight size={16} />
                </button>
              </div>
            </div>

            <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-5 text-xs text-slate-600">
              <span>RELAY AI · Workflow Intelligence Platform</span>
              <span className="flex items-center gap-2"><Clock3 size={13} /> Local development environment</span>
            </footer>
          </div>
        </section>
      </div>
    </main>
  );
}
