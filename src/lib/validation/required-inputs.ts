import type { WorkflowActionType } from "../workflows";

export interface RequiredInputDefinition {
  key: string;
  label: string;
  explanation: string;
}

export const REQUIRED_INPUTS: Record<WorkflowActionType, readonly RequiredInputDefinition[]> = {
  capture_information: [
    { key: "informationRequested", label: "Information to collect", explanation: "Specify which information this step must collect." },
  ],
  extract_data: [
    { key: "sourceContext", label: "Source context", explanation: "Identify the source or record from which information will be reviewed." },
    { key: "informationRequested", label: "Information to extract", explanation: "Specify which information this step must extract." },
  ],
  create_task: [
    { key: "taskDetails", label: "Task details", explanation: "Describe the work item this step prepares." },
  ],
  assign_owner: [
    { key: "workItem", label: "Work item", explanation: "Identify which request or work item needs an owner." },
  ],
  request_approval: [
    { key: "decisionItem", label: "Decision item", explanation: "Identify the decision or change that needs human review." },
  ],
  send_notification: [
    { key: "recipientOrContext", label: "Recipient or context", explanation: "Identify who the proposed message concerns or who should receive it." },
    { key: "messageContent", label: "Message context", explanation: "Describe what the proposed message should communicate." },
  ],
  schedule_follow_up: [
    { key: "contactOrContext", label: "Follow-up context", explanation: "Identify the customer, request, or record the follow-up concerns." },
    { key: "timing", label: "Follow-up timing", explanation: "Provide a date, time, or clear scheduling window." },
  ],
  update_record: [
    { key: "record", label: "Target record", explanation: "Identify which record the proposed change concerns." },
    { key: "requestedChanges", label: "Requested changes", explanation: "Describe the information that should be changed." },
  ],
  generic_action: [
    { key: "unresolvedRequest", label: "Supported action", explanation: "Clarify the requested operation before relying on this step." },
  ],
};

const placeholderValues = new Set([
  "needs clarification", "unassigned", "unresolved", "unknown", "not specified", "not provided", "none specified", "tbd",
]);

export function isMeaningfulRequiredValue(value: unknown): boolean {
  if (typeof value === "string") {
    const normalized = value.trim().toLocaleLowerCase("en-US");
    return normalized.length > 0 && !placeholderValues.has(normalized);
  }
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.length > 0 && value.some(isMeaningfulRequiredValue);
  if (typeof value === "object" && value !== null) return Object.keys(value).length > 0;
  return false;
}
