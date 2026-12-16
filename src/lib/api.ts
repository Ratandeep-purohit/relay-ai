import type { WorkflowPlan } from "@/lib/workflows";
import type { ExecutionRun } from "@/lib/execution/types";

const API_BASE = (process.env.NEXT_PUBLIC_RELAY_API_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");

interface WorkflowRecord { id: string; version: number; workflow: WorkflowPlan }

// Preserve the version observed when the workspace was loaded. Saves must use
// that version instead of fetching the latest and silently overwriting edits.
const workflowVersions = new Map<string, number>();
interface RunRecord { id: string; workflow_id: string; updated_at: string; run: ExecutionRun }

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
      cache: "no-store",
    });
  } catch {
    throw new Error("RELAY AI backend is unreachable. Keep the FastAPI terminal running and try again.");
  }
  if (!response.ok) {
    let detail = "Backend request failed (" + response.status + ").";
    try {
      const body = await response.json() as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch { /* Keep the HTTP fallback message. */ }
    throw new Error(detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function listWorkflows(): Promise<WorkflowPlan[]> {
  const records: WorkflowRecord[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await request<WorkflowRecord[]>("/api/v1/workflows?limit=200&offset=" + offset);
    records.push(...page);
    if (page.length < 200) break;
  }
  for (const record of records) workflowVersions.set(record.id, record.version);
  return records.map((record) => record.workflow);
}

export async function saveWorkflow(workflow: WorkflowPlan): Promise<void> {
  let expectedVersion = workflowVersions.get(workflow.id);
  if (expectedVersion === undefined) {
    try {
      const current = await request<WorkflowRecord>("/api/v1/workflows/" + encodeURIComponent(workflow.id));
      expectedVersion = current.version;
      workflowVersions.set(workflow.id, current.version);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("Workflow not found")) throw error;
    }
  }

  if (expectedVersion === undefined) {
    const created = await request<WorkflowRecord>("/api/v1/workflows", { method: "POST", body: JSON.stringify({ workflow }) });
    workflowVersions.set(workflow.id, created.version);
  } else {
    const updated = await request<WorkflowRecord>("/api/v1/workflows/" + encodeURIComponent(workflow.id), {
      method: "PUT", body: JSON.stringify({ workflow, expected_version: expectedVersion }),
    });
    workflowVersions.set(workflow.id, updated.version);
  }
  await syncWorkflowRuns(workflow.id, workflow.executionRuns ?? []);
}

export async function deleteWorkflow(id: string): Promise<void> {
  await request<void>("/api/v1/workflows/" + encodeURIComponent(id), { method: "DELETE" });
  workflowVersions.delete(id);
}

export async function listRuns(): Promise<RunRecord[]> {
  const records: RunRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    const page = await request<RunRecord[]>("/api/v1/runs?limit=500&offset=" + offset);
    records.push(...page);
    if (page.length < 500) break;
  }
  return records;
}

async function syncWorkflowRuns(workflowId: string, runs: ExecutionRun[]): Promise<void> {
  const existing = await request<RunRecord[]>("/api/v1/workflows/" + encodeURIComponent(workflowId) + "/runs?limit=500");
  const byId = new Map(existing.map((record) => [record.id, record]));
  for (const run of runs) {
    const current = byId.get(run.id);
    if (!current) {
      await request<RunRecord>("/api/v1/workflows/" + encodeURIComponent(workflowId) + "/runs", {
        method: "POST", body: JSON.stringify({ run }),
      });
    } else if (run.updatedAt > current.updated_at) {
      await request<RunRecord>("/api/v1/workflows/" + encodeURIComponent(workflowId) + "/runs/" + encodeURIComponent(run.id), {
        method: "PUT", body: JSON.stringify({ run, expected_updated_at: current.updated_at }),
      });
    }
  }
}

export async function loadWorkspace(): Promise<{ drafts: WorkflowPlan[]; migrated: number }> {
  let remote = await listWorkflows();
  let migrated = 0;
  if (remote.length === 0) {
    const { loadDrafts } = await import("@/lib/workflow-storage");
    const legacy = loadDrafts();
    if (legacy.canWrite && legacy.drafts.length > 0) {
      for (const draft of legacy.drafts) {
        await saveWorkflow(draft);
        migrated += 1;
      }
      remote = await listWorkflows();
    }
  }
  const runs = await listRuns();
  const runsByWorkflow = new Map<string, ExecutionRun[]>();
  for (const record of runs) {
    const items = runsByWorkflow.get(record.workflow_id) ?? [];
    items.push(record.run);
    runsByWorkflow.set(record.workflow_id, items);
  }
  const drafts = remote.map((workflow) => {
    const merged = new Map((workflow.executionRuns ?? []).map((run) => [run.id, run]));
    for (const run of runsByWorkflow.get(workflow.id) ?? []) {
      const previous = merged.get(run.id);
      if (!previous || run.updatedAt >= previous.updatedAt) merged.set(run.id, run);
    }
    return { ...workflow, executionRuns: [...merged.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) };
  });
  return { drafts, migrated };
}

export async function saveExecutionRuns(workflow: WorkflowPlan): Promise<void> {
  await syncWorkflowRuns(workflow.id, workflow.executionRuns ?? []);
}
