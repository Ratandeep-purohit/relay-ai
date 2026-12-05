import { isWorkflow, WORKFLOW_STORAGE_KEY, type WorkflowPlan } from "@/lib/workflows";

type StoragePort = Pick<Storage, "getItem" | "setItem">;

function validDraftEntries(entries: unknown[]): { drafts: WorkflowPlan[]; preservedEntries: unknown[] } {
  const drafts: WorkflowPlan[] = [];
  const preservedEntries: unknown[] = [];
  const seenIds = new Set<string>();
  for (const entry of entries) {
    if (!isWorkflow(entry) || seenIds.has(entry.id)) {
      preservedEntries.push(entry);
      continue;
    }
    seenIds.add(entry.id);
    drafts.push(entry);
  }
  return { drafts, preservedEntries };
}

export interface DraftLoadResult {
  drafts: WorkflowPlan[];
  preservedEntries: unknown[];
  issue: string | null;
  canWrite: boolean;
}

export class WorkflowStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowStorageError";
  }
}

function browserStorage(): StoragePort {
  if (typeof window === "undefined") throw new WorkflowStorageError("Browser storage is available only in the browser.");
  try {
    return window.localStorage;
  } catch {
    throw new WorkflowStorageError("Browser storage is blocked or unavailable.");
  }
}

export function loadDrafts(storage?: StoragePort): DraftLoadResult {
  let target: StoragePort;
  try {
    target = storage ?? browserStorage();
    const raw = target.getItem(WORKFLOW_STORAGE_KEY);
    if (!raw) return { drafts: [], preservedEntries: [], issue: null, canWrite: true };

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { drafts: [], preservedEntries: [], issue: "Saved draft data is malformed. It has been left untouched; exporting or repairing it is needed before saving again.", canWrite: false };
    }
    if (!Array.isArray(parsed)) {
      return { drafts: [], preservedEntries: [], issue: "Saved draft data has an unexpected format. It has been left untouched; saving is paused to protect it.", canWrite: false };
    }

    const { drafts, preservedEntries } = validDraftEntries(parsed);
    drafts.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return {
      drafts,
      preservedEntries,
      issue: preservedEntries.length ? `${preservedEntries.length} partially invalid stored item${preservedEntries.length === 1 ? " was" : "s were"} preserved. Valid drafts remain available.` : null,
      canWrite: true,
    };
  } catch (error) {
    return {
      drafts: [],
      preservedEntries: [],
      issue: error instanceof WorkflowStorageError ? error.message : "Could not read saved drafts from browser storage.",
      canWrite: false,
    };
  }
}

export function persistDrafts(drafts: WorkflowPlan[], storage?: StoragePort): void {
  const target = storage ?? browserStorage();
  let invalidEntries: unknown[] = [];
  let raw: string | null;
  try {
    raw = target.getItem(WORKFLOW_STORAGE_KEY);
  } catch (error) {
    throw new WorkflowStorageError(error instanceof WorkflowStorageError ? error.message : "Browser storage could not be read. No changes were made.");
  }
  if (raw) {
    let current: unknown;
    try {
      current = JSON.parse(raw);
    } catch {
      throw new WorkflowStorageError("Saved draft data is malformed. No changes were made, to avoid overwriting it.");
    }
    if (!Array.isArray(current)) throw new WorkflowStorageError("Saved draft data has an unexpected format. No changes were made.");
    invalidEntries = validDraftEntries(current).preservedEntries;
  }

  try {
    target.setItem(WORKFLOW_STORAGE_KEY, JSON.stringify([...drafts, ...invalidEntries]));
  } catch {
    throw new WorkflowStorageError("Browser storage could not save the draft. Check available storage and try again.");
  }
}
