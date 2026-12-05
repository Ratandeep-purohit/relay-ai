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
}

export interface WorkflowSettings {
  priority: "low" | "normal" | "high";
  approvalRequired: boolean;
  retryLimit: number;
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
}

export interface WorkflowValidation {
  valid: boolean;
  errors: WorkflowValidationIssue[];
  summary: string;
}

export interface WorkflowValidationIssue {
  message: string;
  field?: "name" | "instruction" | "steps" | "settings";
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

type StepTemplate = Omit<WorkflowStep, "id" | "order" | "status">;
interface Scenario {
  keywords: string[];
  name: string;
  steps: StepTemplate[];
}

const scenarios: Scenario[] = [
  {
    keywords: ["quotation", "quote", "sales proposal"],
    name: "Customer quotation request",
    steps: [
      { name: "Capture Customer Requirements", description: "Record the customer's needs, scope, and requested timeline.", actionType: "capture_information", assignedRole: "Sales operations", inputs: { customerRequest: "Customer message", requirements: "Product and service needs" }, expectedOutput: "Structured customer requirements" },
      { name: "Extract Quotation Details", description: "Organize the information needed to prepare a quotation.", actionType: "extract_data", assignedRole: "Sales operations", inputs: { requirements: "Captured customer requirements" }, expectedOutput: "Quotation details ready for review" },
      { name: "Create Sales Task", description: "Create a sales task with the quotation context and due date.", actionType: "create_task", assignedRole: "Sales team", inputs: { quotationDetails: "Extracted quotation details", dueDate: "To be determined" }, expectedOutput: "Sales task draft" },
      { name: "Assign Sales Representative", description: "Route the request to an available sales representative.", actionType: "assign_owner", assignedRole: "Sales manager", inputs: { salesTask: "Created sales task", team: "Sales team" }, expectedOutput: "Task assigned to a sales representative" },
      { name: "Request Manager Approval", description: "Send the quotation task for a manager's review.", actionType: "request_approval", assignedRole: "Sales manager", inputs: { salesTask: "Assigned sales task", quotationDetails: "Extracted quotation details" }, expectedOutput: "Approval request prepared for human review" },
      { name: "Schedule Customer Follow-up", description: "Plan a follow-up with the customer after the quotation is prepared.", actionType: "schedule_follow_up", assignedRole: "Sales representative", inputs: { customer: "Requesting customer", followUpDate: "To be determined" }, expectedOutput: "Follow-up reminder draft" },
    ],
  },
  {
    keywords: ["support", "support request", "customer issue", "customer complaint"],
    name: "Customer support request",
    steps: [
      { name: "Capture Support Request", description: "Record the customer's issue and contact details.", actionType: "capture_information", assignedRole: "Support operations", inputs: { request: "Customer message", contact: "Customer details" }, expectedOutput: "Support case details" },
      { name: "Classify Issue Urgency", description: "Label the request with an urgency for support review.", actionType: "extract_data", assignedRole: "Support team", inputs: { issue: "Captured request", urgency: "To be assessed" }, expectedOutput: "Classified support request" },
      { name: "Assign Support Owner", description: "Route the case to the appropriate support queue.", actionType: "assign_owner", assignedRole: "Support lead", inputs: { case: "Classified support request", queue: "Support team" }, expectedOutput: "Case assigned for human handling" },
      { name: "Notify Customer", description: "Prepare an acknowledgement for the customer.", actionType: "send_notification", assignedRole: "Support representative", inputs: { customer: "Requesting customer", case: "Support case details" }, expectedOutput: "Acknowledgement draft" },
      { name: "Schedule Customer Check-in", description: "Set a reminder to check progress with the customer.", actionType: "schedule_follow_up", assignedRole: "Support representative", inputs: { case: "Support case", followUpDate: "To be determined" }, expectedOutput: "Support check-in reminder draft" },
    ],
  },
  {
    keywords: ["onboard", "onboarding", "new employee", "new hire"],
    name: "Employee onboarding",
    steps: [
      { name: "Collect Employee Details", description: "Capture the new employee's role, start date, and required details.", actionType: "capture_information", assignedRole: "People operations", inputs: { employee: "New hire details", startDate: "Start date" }, expectedOutput: "Onboarding profile" },
      { name: "Create Onboarding Tasks", description: "Prepare the initial checklist for the employee's first days.", actionType: "create_task", assignedRole: "People operations", inputs: { profile: "Onboarding profile", checklist: "Role-specific tasks" }, expectedOutput: "Onboarding task list" },
      { name: "Assign Onboarding Owner", description: "Select an onboarding contact to coordinate the checklist.", actionType: "assign_owner", assignedRole: "People operations lead", inputs: { taskList: "Onboarding tasks", team: "People operations" }, expectedOutput: "Onboarding owner assigned" },
      { name: "Request Manager Approval", description: "Prepare the onboarding plan for manager review.", actionType: "request_approval", assignedRole: "Hiring manager", inputs: { taskList: "Onboarding tasks", employee: "New hire" }, expectedOutput: "Approval request prepared for human review" },
      { name: "Schedule First-week Check-in", description: "Plan an initial check-in with the new employee.", actionType: "schedule_follow_up", assignedRole: "Onboarding owner", inputs: { employee: "New hire", date: "First week" }, expectedOutput: "First-week check-in reminder draft" },
    ],
  },
  {
    keywords: ["purchase order", "purchase request", "procurement", "po approval"],
    name: "Purchase order approval",
    steps: [
      { name: "Capture Purchase Details", description: "Record the requested items, supplier, and order amount.", actionType: "capture_information", assignedRole: "Procurement operations", inputs: { request: "Purchase request", supplier: "Supplier details", amount: "Requested amount" }, expectedOutput: "Structured purchase request" },
      { name: "Review Order Information", description: "Organize the order details for an authorized reviewer.", actionType: "extract_data", assignedRole: "Procurement team", inputs: { request: "Structured purchase request", threshold: "Configured policy" }, expectedOutput: "Order review summary" },
      { name: "Request Manager Approval", description: "Prepare the purchase request for manager review.", actionType: "request_approval", assignedRole: "Department manager", inputs: { summary: "Order review summary", amount: "Requested amount" }, expectedOutput: "Approval request prepared for human review" },
      { name: "Notify Procurement", description: "Prepare a notification for procurement after the review.", actionType: "send_notification", assignedRole: "Procurement operations", inputs: { request: "Purchase request", decision: "Manager decision" }, expectedOutput: "Procurement update draft" },
      { name: "Update Order Record", description: "Prepare the order record with the current review status.", actionType: "update_record", assignedRole: "Procurement operations", inputs: { order: "Purchase request", status: "Review status" }, expectedOutput: "Updated order record draft" },
    ],
  },
  {
    keywords: ["sales follow-up", "sales follow up", "lead", "follow-up", "follow up"],
    name: "Sales follow-up",
    steps: [
      { name: "Review Customer Context", description: "Collect the latest customer record and conversation details.", actionType: "extract_data", assignedRole: "Sales operations", inputs: { customer: "Customer record", conversation: "Recent interaction" }, expectedOutput: "Sales context summary" },
      { name: "Update Customer Record", description: "Prepare the record with the latest sales interaction.", actionType: "update_record", assignedRole: "Sales operations", inputs: { record: "Customer record", summary: "Sales context summary" }, expectedOutput: "Updated customer record draft" },
      { name: "Create Follow-up Task", description: "Create a task to continue the sales conversation.", actionType: "create_task", assignedRole: "Sales team", inputs: { customer: "Customer record", nextAction: "To be determined" }, expectedOutput: "Sales follow-up task" },
      { name: "Assign Sales Owner", description: "Assign the follow-up to the responsible sales representative.", actionType: "assign_owner", assignedRole: "Sales manager", inputs: { task: "Sales follow-up task", team: "Sales team" }, expectedOutput: "Follow-up owner assigned" },
      { name: "Schedule Customer Check-in", description: "Set a date to reconnect with the customer.", actionType: "schedule_follow_up", assignedRole: "Sales representative", inputs: { customer: "Customer", date: "To be determined" }, expectedOutput: "Customer check-in reminder draft" },
    ],
  },
];

export function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `relay-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createPlan(name: string, instruction: string, now = new Date().toISOString()): WorkflowPlan {
  const normalized = instruction.toLowerCase();
  const scenario = scenarios.find((candidate) => candidate.keywords.some((keyword) => normalized.includes(keyword)));
  const templates = scenario?.steps ?? [
    { name: "Capture Request", description: "Record the request and the outcome described in the instruction.", actionType: "capture_information" as const, assignedRole: "Workflow owner", inputs: { instruction }, expectedOutput: "Request details for review" },
    { name: "Prepare Work Item", description: "Create a draft work item based on the captured request.", actionType: "create_task" as const, assignedRole: "Operations team", inputs: { request: "Captured request" }, expectedOutput: "Work item draft" },
    { name: "Review Next Action", description: "Prepare the proposed next action for a person to review.", actionType: "generic_action" as const, assignedRole: "Workflow owner", inputs: { outcome: "Requested outcome" }, expectedOutput: "Proposed action ready for review" },
  ];
  return {
    id: createId(), name: name.trim() || scenario?.name || "Untitled workflow", instruction,
    status: "draft", steps: templates.map((step, index) => ({ ...step, id: createId(), order: index + 1, status: "pending" })),
    settings: { priority: "normal", approvalRequired: true, retryLimit: 1 }, createdAt: now, updatedAt: now,
  };
}

export function isKnownActionType(value: unknown): value is WorkflowActionType {
  return typeof value === "string" && Object.hasOwn(ACTION_LABELS, value);
}

export function hasMatchingScenario(instruction: string): boolean {
  const normalized = instruction.toLowerCase();
  return scenarios.some((candidate) => candidate.keywords.some((keyword) => normalized.includes(keyword)));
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
  if (!(plan.settings.priority === "low" || plan.settings.priority === "normal" || plan.settings.priority === "high")) errors.push({ field: "settings", message: "Choose a valid workflow priority." });
  if (typeof plan.settings.approvalRequired !== "boolean") errors.push({ field: "settings", message: "Set whether future execution requires human approval." });
  if (!Number.isInteger(plan.settings.retryLimit) || plan.settings.retryLimit < 0 || plan.settings.retryLimit > 3) errors.push({ field: "settings", message: "Retry limit must be a whole number between 0 and 3." });
  return { valid: errors.length === 0, errors, summary: errors.length ? `${errors.length} item${errors.length === 1 ? "" : "s"} need attention.` : "All local structural checks passed." };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const stepStatuses = new Set<WorkflowStepStatus>(["pending", "configured", "validated", "approved", "executing", "completed", "failed"]);

function isWorkflow(value: unknown): value is WorkflowPlan {
  if (!isRecord(value)) return false;
  return typeof value.id === "string" && typeof value.name === "string" && typeof value.instruction === "string" &&
    value.status === "draft" && Array.isArray(value.steps) && typeof value.createdAt === "string" && typeof value.updatedAt === "string" &&
    isRecord(value.settings) && (value.settings.priority === "low" || value.settings.priority === "normal" || value.settings.priority === "high") &&
    typeof value.settings.approvalRequired === "boolean" && Number.isInteger(value.settings.retryLimit) && Number(value.settings.retryLimit) >= 0 && Number(value.settings.retryLimit) <= 3 &&
    value.steps.every((step) => isRecord(step) && typeof step.id === "string" && typeof step.name === "string" &&
      typeof step.description === "string" && typeof step.assignedRole === "string" && isKnownActionType(step.actionType) &&
      typeof step.order === "number" && isRecord(step.inputs) &&
      typeof step.expectedOutput === "string" && typeof step.status === "string" && stepStatuses.has(step.status as WorkflowStepStatus)) &&
    new Set(value.steps.map((step) => (step as Record<string, unknown>).id)).size === value.steps.length;
}

export { isWorkflow };

export function normalizeStepOrder(steps: WorkflowStep[]): WorkflowStep[] {
  return steps.map((step, index) => ({ ...step, order: index + 1 }));
}
