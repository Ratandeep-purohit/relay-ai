import { validateDependencyGraph } from "./dependencies";
import type { ApprovalRequest } from "./approvals/types";
import { isValidExecutionRun } from "./execution/guards";

export type WorkflowStatus =
  | "draft"
  | "ready_for_validation"
  | "pending_approval"
  | "approved"
  | "executing"
  | "completed"
  | "failed";

export type WorkflowStepStatus =
  | "pending"
  | "configured"
  | "validated"
  | "approved"
  | "executing"
  | "completed"
  | "failed";

export type WorkflowActionType =
  | "capture_information"
  | "extract_data"
  | "create_task"
  | "assign_owner"
  | "request_approval"
  | "send_notification"
  | "schedule_follow_up"
  | "update_record"
  | "generic_action";

export type InformationSource = "user" | "inferred" | "missing" | "confirmed";
export type PlanningConfidence = "high" | "medium" | "low";

export interface WorkflowClarification {
  id: string;
  question: string;
  reason: string;
  blocking: boolean;
  relatedStepIds: string[];
  answer?: string;
}

export interface ConfirmedPlanningInformation {
  questionId: string;
  question: string;
  answer: string;
}

export interface WorkflowPlanningMetadata {
  engine: "local_rules_v1";
  objective: string;
  confidence: PlanningConfidence;
  confidenceExplanation: string;
  assumptions: string[];
  warnings: string[];
  clarifications: WorkflowClarification[];
  confirmedInformation: ConfirmedPlanningInformation[];
}

export interface WorkflowStep {
  id: string;
  order: number;
  name: string;
  description: string;
  actionType: WorkflowActionType;
  assignedRole: string;
  inputs: Record<string, unknown>;
  expectedOutput: string;
  status: WorkflowStepStatus;
  /** Optional so drafts created before Phase 2 remain loadable. */
  dependsOn?: string[];
  /** Stable planner identity; manual steps use a manual:<step id> identity. */
  plannerIdentity?: string;
  explanation?: string;
  condition?: string;
  requiredInputs?: string[];
  informationSource?: "user_provided" | "inferred" | "unresolved" | "user_confirmed";
  roleSource?: InformationSource;
  userEdited?: boolean;
}

export interface WorkflowSettings {
  priority: "low" | "normal" | "high";
  approvalRequired: boolean;
  retryLimit: number;
}

/** Local, workflow-scoped business rule. Optional on older saved drafts. */
export interface WorkflowBusinessPolicy {
  id: string;
  name: string;
  description: string;
  actionType: Exclude<WorkflowActionType, "generic_action">;
  inputKey: string;
  operator: "greater_than" | "greater_than_or_equal";
  threshold: number;
  outcome: "require_approval" | "block";
  enabled: boolean;
}

export interface WorkflowPlan {
  id: string;
  name: string;
  instruction: string;
  status: WorkflowStatus;
  steps: WorkflowStep[];
  settings: WorkflowSettings;
  createdAt: string;
  updatedAt: string;
  /** Optional for backward compatibility with v1 browser drafts. */
  objective?: string;
  planning?: WorkflowPlanningMetadata;
  /** Optional so existing v1 drafts without custom local policies remain loadable. */
  businessPolicies?: WorkflowBusinessPolicy[];
  /** Optional so drafts predating the local approval prototype remain loadable. */
  approvalRequests?: ApprovalRequest[];
  /** Optional so drafts predating local simulation remain loadable. */
  executionRuns?: import("./execution/types").ExecutionRun[];
}

export interface WorkflowValidation {
  valid: boolean;
  errors: WorkflowValidationIssue[];
  summary: string;
}

export interface WorkflowValidationIssue {
  message: string;
  field?: "name" | "instruction" | "steps" | "settings" | "dependencies";
  stepId?: string;
  inputKey?: string;
}

export const WORKFLOW_STORAGE_KEY = "relay-ai.workflow-drafts.v1";

export const ACTION_LABELS: Record<WorkflowActionType, string> = {
  capture_information: "Capture information",
  extract_data: "Extract data",
  create_task: "Create task",
  assign_owner: "Assign owner",
  request_approval: "Request approval",
  send_notification: "Send notification",
  schedule_follow_up: "Schedule follow-up",
  update_record: "Update record",
  generic_action: "General action",
};

export const EXAMPLE_INSTRUCTIONS = [
  "When a customer requests a quotation, capture their requirements, create a sales task, assign it to the sales team, request manager approval, and schedule a follow-up.",
  "When a customer submits a support request, capture the issue, classify its urgency, assign it to the support team, notify the customer, and schedule a check-in.",
  "When a new employee joins, collect their details, create onboarding tasks, assign an onboarding owner, request manager approval, and schedule a first-week check-in.",
  "When a purchase order is submitted, capture the order details, check the requested amount, request manager approval, notify procurement, and update the order record.",
  "When a sales lead needs attention, update the customer record, create a follow-up task, assign it to sales, and schedule a customer check-in.",
];

export function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `relay-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function duplicateWorkflowDraft(plan: WorkflowPlan, timestamp = new Date().toISOString()): WorkflowPlan {
  const id = createId();
  const stepIds = new Map(plan.steps.map((step) => [step.id, createId()]));
  const steps = plan.steps.map((step) => {
    const nextId = stepIds.get(step.id) ?? createId();
    return {
      ...step,
      id: nextId,
      inputs: { ...step.inputs },
      dependsOn: (step.dependsOn ?? []).flatMap((dependencyId) => stepIds.has(dependencyId) ? [stepIds.get(dependencyId) as string] : []),
      ...(step.plannerIdentity?.startsWith("manual:") ? { plannerIdentity: `manual:${nextId}` } : {}),
    };
  });
  const planning = plan.planning ? {
    ...plan.planning,
    assumptions: [...plan.planning.assumptions],
    warnings: [...plan.planning.warnings],
    confirmedInformation: plan.planning.confirmedInformation.map((item) => ({ ...item })),
    clarifications: plan.planning.clarifications.map((item) => ({
      ...item,
      relatedStepIds: item.relatedStepIds.flatMap((stepId) => stepIds.has(stepId) ? [stepIds.get(stepId) as string] : []),
    })),
  } : undefined;
  return {
    ...plan,
    id,
    name: `${plan.name} copy`,
    status: "draft",
    steps,
    settings: { ...plan.settings },
    ...(planning ? { planning } : {}),
    businessPolicies: plan.businessPolicies?.map((policy) => ({ ...policy })),
    approvalRequests: [],
    executionRuns: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function isKnownActionType(value: unknown): value is WorkflowActionType {
  return typeof value === "string" && Object.hasOwn(ACTION_LABELS, value);
}

export function isValidInputKey(key: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key) && !["__proto__", "prototype", "constructor"].includes(key);
}

export function validateWorkflow(plan: WorkflowPlan): WorkflowValidation {
  const errors: WorkflowValidationIssue[] = [];
  if (!plan.name.trim()) errors.push({ field: "name", message: "Add a workflow name." });
  if (!plan.instruction.trim()) errors.push({ field: "instruction", message: "Add an instruction describing the requested outcome." });
  if (plan.steps.length === 0) errors.push({ field: "steps", message: "Add at least one workflow step." });
  const ids = new Set<string>();
  plan.steps.forEach((step, index) => {
    if (ids.has(step.id)) errors.push({ stepId: step.id, message: `Step ${index + 1} has a duplicate ID.` });
    ids.add(step.id);
    if (!isKnownActionType(step.actionType)) errors.push({ stepId: step.id, message: `Step ${index + 1} has an unsupported action type.` });
    if (step.order !== index + 1) errors.push({ stepId: step.id, message: `Step ${index + 1} must have order ${index + 1}.` });
    if (!step.name.trim()) errors.push({ stepId: step.id, message: `Step ${index + 1} needs a name.` });
    if (!step.description.trim()) errors.push({ stepId: step.id, message: `Step ${index + 1} needs a description.` });
    if (!step.assignedRole.trim()) errors.push({ stepId: step.id, message: `Step ${index + 1} needs a responsible role.` });
    const inputKeys = Object.keys(step.inputs);
    const seenKeys = new Set<string>();
    inputKeys.forEach((key) => {
      if (!isValidInputKey(key)) errors.push({ stepId: step.id, inputKey: key, message: `“${key || "(empty)"}” is not a valid input key. Use a letter or underscore first, then letters, numbers, dots, underscores, or hyphens.` });
      if (seenKeys.has(key)) errors.push({ stepId: step.id, inputKey: key, message: `Input key “${key}” is duplicated.` });
      seenKeys.add(key);
    });
  });
  const dependencyResult = validateDependencyGraph(plan.steps);
  dependencyResult.errors.forEach((message) => errors.push({ field: "dependencies", message }));
  const orderById = new Map(plan.steps.map((step) => [step.id, step.order]));
  for (const step of plan.steps) {
    for (const dependencyId of step.dependsOn ?? []) {
      const dependencyOrder = orderById.get(dependencyId);
      if (dependencyOrder !== undefined && dependencyOrder >= step.order) {
        errors.push({ stepId: step.id, field: "dependencies", message: `Step “${step.name}” must be ordered after its dependency.` });
      }
    }
  }
  if (!(plan.settings.priority === "low" || plan.settings.priority === "normal" || plan.settings.priority === "high")) errors.push({ field: "settings", message: "Choose a valid workflow priority." });
  if (typeof plan.settings.approvalRequired !== "boolean") errors.push({ field: "settings", message: "Set whether future execution requires human approval." });
  if (!Number.isInteger(plan.settings.retryLimit) || plan.settings.retryLimit < 0 || plan.settings.retryLimit > 3) errors.push({ field: "settings", message: "Retry limit must be a whole number between 0 and 3." });
  return { valid: errors.length === 0, errors, summary: errors.length ? `${errors.length} item${errors.length === 1 ? "" : "s"} need attention.` : "All local structural checks passed." };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkflowPlanningMetadata(value: unknown): value is WorkflowPlanningMetadata {
  if (!isRecord(value) || !Array.isArray(value.assumptions) || !Array.isArray(value.warnings) ||
      !Array.isArray(value.clarifications) || !Array.isArray(value.confirmedInformation)) return false;
  return value.engine === "local_rules_v1" && typeof value.objective === "string" &&
    (value.confidence === "high" || value.confidence === "medium" || value.confidence === "low") &&
    typeof value.confidenceExplanation === "string" && value.assumptions.every((item) => typeof item === "string") &&
    value.warnings.every((item) => typeof item === "string") &&
    value.clarifications.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.question === "string" &&
      typeof item.reason === "string" && typeof item.blocking === "boolean" && Array.isArray(item.relatedStepIds) &&
      item.relatedStepIds.every((id) => typeof id === "string")) &&
    value.confirmedInformation.every((item) => isRecord(item) && typeof item.questionId === "string" &&
      typeof item.question === "string" && typeof item.answer === "string");
}

const stepStatuses = new Set<WorkflowStepStatus>(["pending", "configured", "validated", "approved", "executing", "completed", "failed"]);

function isWorkflowBusinessPolicies(value: unknown): value is WorkflowBusinessPolicy[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((rule) => {
    if (!isRecord(rule) || typeof rule.id !== "string" || !rule.id.trim() || ids.has(rule.id) ||
        typeof rule.name !== "string" || !rule.name.trim() || typeof rule.description !== "string" || !rule.description.trim() ||
        !isKnownActionType(rule.actionType) || rule.actionType === "generic_action" || typeof rule.inputKey !== "string" || !isValidInputKey(rule.inputKey) ||
        (rule.operator !== "greater_than" && rule.operator !== "greater_than_or_equal") || typeof rule.threshold !== "number" || !Number.isFinite(rule.threshold) ||
        (rule.outcome !== "require_approval" && rule.outcome !== "block") || typeof rule.enabled !== "boolean") return false;
    ids.add(rule.id);
    return true;
  });
}

const approvalRequestStatuses = new Set(["pending", "approved", "rejected", "stale"]);
const approvalDecisionStatuses = new Set(["pending", "approved", "rejected"]);
const approvalSources = new Set(["workflow_setting", "configured_policy", "default_safety", "instruction"]);
const approvalEventTypes = new Set([
  "request_created", "request_created_after_invalidation", "item_approved", "item_rejected",
  "request_approved", "request_rejected", "request_invalidated",
]);

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function stableJson(value: unknown): string {
  const sortValues = (current: unknown): unknown => {
    if (Array.isArray(current)) return current.map(sortValues);
    if (isRecord(current)) return Object.fromEntries(Object.keys(current).sort().map((key) => [key, sortValues(current[key])]));
    return current;
  };
  return JSON.stringify(sortValues(value));
}

function isApprovalSnapshot(value: unknown): boolean {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.instruction !== "string" || typeof value.objective !== "string" ||
      !isRecord(value.settings) || !Array.isArray(value.steps) || !Array.isArray(value.clarifications) || !Array.isArray(value.confirmedInformation) ||
      !isWorkflowBusinessPolicies(value.businessPolicies)) return false;
  const settings = value.settings;
  if (!(settings.priority === "low" || settings.priority === "normal" || settings.priority === "high") ||
      typeof settings.approvalRequired !== "boolean" || !Number.isInteger(settings.retryLimit)) return false;
  const validSteps = value.steps.every((step) => isRecord(step) && typeof step.id === "string" && typeof step.order === "number" &&
    typeof step.name === "string" && typeof step.description === "string" && isKnownActionType(step.actionType) &&
    typeof step.assignedRole === "string" && isRecord(step.inputs) && typeof step.expectedOutput === "string" && isStringList(step.dependsOn) &&
    (step.condition === undefined || typeof step.condition === "string"));
  const validClarifications = value.clarifications.every((item) => isRecord(item) && typeof item.id === "string" &&
    typeof item.question === "string" && typeof item.answer === "string" &&
    (item.reason === undefined || typeof item.reason === "string") &&
    (item.blocking === undefined || typeof item.blocking === "boolean") &&
    (item.relatedStepIds === undefined || isStringList(item.relatedStepIds)));
  const validConfirmed = value.confirmedInformation.every((item) => isRecord(item) && typeof item.questionId === "string" &&
    typeof item.question === "string" && typeof item.answer === "string");
  return validSteps && validClarifications && validConfirmed &&
    (value.snapshotVersion === undefined || value.snapshotVersion === 2) &&
    (value.assumptions === undefined || isStringList(value.assumptions)) &&
    (value.warnings === undefined || isStringList(value.warnings));
}

function isApprovalRequest(value: unknown): value is ApprovalRequest {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.workflowId !== "string" ||
      typeof value.snapshotFingerprint !== "string" || !approvalRequestStatuses.has(String(value.status)) ||
      typeof value.createdAt !== "string" || typeof value.updatedAt !== "string" || !isApprovalSnapshot(value.workflowSnapshot) ||
      !Array.isArray(value.items) || !Array.isArray(value.auditEvents) ||
      (value.staleReason !== undefined && typeof value.staleReason !== "string")) return false;
  const validItems = value.items.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.requirementId === "string" &&
    typeof item.title === "string" && typeof item.reason === "string" && isStringList(item.relatedStepIds) && approvalSources.has(String(item.source)) &&
    typeof item.required === "boolean" && approvalDecisionStatuses.has(String(item.decisionStatus)) &&
    (item.reviewerDisplayName === undefined || typeof item.reviewerDisplayName === "string") &&
    (item.reviewerComment === undefined || typeof item.reviewerComment === "string") &&
    (item.decidedAt === undefined || typeof item.decidedAt === "string"));
  const validEvents = value.auditEvents.every((event) => isRecord(event) && typeof event.id === "string" && approvalEventTypes.has(String(event.type)) &&
    typeof event.timestamp === "string" && typeof event.actorDisplayLabel === "string" &&
    (event.approvalItemId === undefined || typeof event.approvalItemId === "string") && (event.comment === undefined || typeof event.comment === "string"));
  const itemIds = new Set(value.items.filter(isRecord).map((item) => item.id));
  const eventIds = new Set(value.auditEvents.filter(isRecord).map((event) => event.id));
  return validItems && validEvents && itemIds.size === value.items.length && eventIds.size === value.auditEvents.length &&
    stableJson(value.workflowSnapshot) === value.snapshotFingerprint;
}

function isApprovalRequests(value: unknown): value is ApprovalRequest[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  return value.every((request) => {
    if (!isApprovalRequest(request) || ids.has(request.id)) return false;
    ids.add(request.id);
    return true;
  });
}

function isWorkflow(value: unknown): value is WorkflowPlan {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.name === "string" && typeof value.instruction === "string" &&
    value.status === "draft" && Array.isArray(value.steps) && typeof value.createdAt === "string" && typeof value.updatedAt === "string" &&
    isRecord(value.settings) && (value.settings.priority === "low" || value.settings.priority === "normal" || value.settings.priority === "high") &&
    typeof value.settings.approvalRequired === "boolean" && Number.isInteger(value.settings.retryLimit) && Number(value.settings.retryLimit) >= 0 && Number(value.settings.retryLimit) <= 3 &&
    value.steps.every((step) => isRecord(step) && typeof step.id === "string" && typeof step.name === "string" &&
      typeof step.description === "string" && typeof step.assignedRole === "string" && isKnownActionType(step.actionType) &&
      typeof step.order === "number" && isRecord(step.inputs) &&
      typeof step.expectedOutput === "string" && typeof step.status === "string" && stepStatuses.has(step.status as WorkflowStepStatus) &&
      (!("dependsOn" in step) || (Array.isArray(step.dependsOn) && step.dependsOn.every((id) => typeof id === "string"))) &&
      (!("plannerIdentity" in step) || typeof step.plannerIdentity === "string") &&
      (!("explanation" in step) || typeof step.explanation === "string") &&
      (!("condition" in step) || typeof step.condition === "string") &&
      (!("requiredInputs" in step) || (Array.isArray(step.requiredInputs) && step.requiredInputs.every((input) => typeof input === "string"))) &&
      (!("informationSource" in step) || ["user_provided", "inferred", "unresolved", "user_confirmed"].includes(String(step.informationSource))) &&
      (!("roleSource" in step) || ["user", "inferred", "missing", "confirmed"].includes(String(step.roleSource))) &&
      (!("userEdited" in step) || typeof step.userEdited === "boolean")) &&
    new Set(value.steps.map((step) => (step as Record<string, unknown>).id)).size === value.steps.length &&
    (!("objective" in value) || typeof value.objective === "string") &&
    (!("businessPolicies" in value) || isWorkflowBusinessPolicies(value.businessPolicies)) &&
    (!("approvalRequests" in value) || (isApprovalRequests(value.approvalRequests) && value.approvalRequests.every((request) => request.workflowId === value.id))) &&
    (!("executionRuns" in value) || (Array.isArray(value.executionRuns) && value.executionRuns.every(isValidExecutionRun) &&
      new Set(value.executionRuns.map((run) => run.id)).size === value.executionRuns.length && value.executionRuns.every((run) => run.workflowId === value.id))) &&
    (!("planning" in value) || isWorkflowPlanningMetadata(value.planning));
}

export { isWorkflow };

export function normalizeStepOrder(steps: WorkflowStep[]): WorkflowStep[] {
  return steps.map((step, index) => ({ ...step, order: index + 1 }));
}
