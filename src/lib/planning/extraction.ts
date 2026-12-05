import type { WorkflowActionType } from "../workflows";
import { cleanPhrase, normalizeForMatching } from "./normalize";

export interface DetectedEntity {
  type: string;
  label: string;
  source: "user" | "confirmed";
}

export interface DetectedRole {
  label: string;
  source: "user" | "confirmed";
  team: boolean;
}

export interface ActionIntent {
  actionType: WorkflowActionType;
  phrase: string;
  target: string;
  source: "user" | "confirmed";
  unresolved?: boolean;
}

interface ActionRule {
  actionType: WorkflowActionType;
  pattern: RegExp;
}

const actionRules: ActionRule[] = [
  { actionType: "capture_information", pattern: /\b(captur(?:e|es|ed|ing)|collect(?:s|ed|ing)?|gather(?:s|ed|ing)?|obtain(?:s|ed|ing)?|(?<!order )record(?:s|ed|ing)?)\b/i },
  { actionType: "schedule_follow_up", pattern: /\b(schedul\w*|arrang\w*|book\w*|plan\w*)\b(?=.{0,100}\b(follow[- ]?up|check[- ]?in|call|meeting|reminder)\b)|\bfollow[- ]?up\b/i },
  { actionType: "create_task", pattern: /\b(creat\w*|open\w*|rais\w*|log\w*)\s+(?:(?:a|an|the)\s+)?(?:(?:sales|support|follow[- ]up|onboarding)\s+)?(tasks?|tickets?|cases?|work items?)\b/i },
  { actionType: "extract_data", pattern: /\b(extract\w*|understand\w*|classif\w*|categor\w*|analys\w*|analyz\w*|review\w*|check\w*(?!-)|verif\w*)\b/i },
  { actionType: "assign_owner", pattern: /\b(assign\w*|rout\w*|allocat\w*|delegat\w*)\b/i },
  { actionType: "request_approval", pattern: /\b(?:request\w*|ask\w*|seek\w*|get\w*|obtain\w*|secur\w*)\s+(?:(?:the|a|an)\s+)?(?:(?:manager|lead|owner)(?:['’]s)?\s+)?approval\b|\bapproval\s+(?:from|for)\b/i },
  { actionType: "send_notification", pattern: /\b(notif\w*|inform\w*)\b|\bsend\w*\s+(?:(?:a|an|the)\s+)?(?:notification|message|email|acknowledg(?:e)?ment|update)\b/i },
  { actionType: "update_record", pattern: /\b(updat\w*|chang\w*|modif\w*|edit\w*)\b(?=.{0,100}\b(record|profile|order|account|details|crm)\b)/i },
];

const actionStarts = "captur\\w*|collect\\w*|gather\\w*|obtain\\w*|record\\w*|extract\\w*|understand\\w*|classif\\w*|categor\\w*|analys\\w*|analyz\\w*|review\\w*|check\\w*|verif\\w*|creat\\w*|open\\w*|rais\\w*|log\\w*|assign\\w*|rout\\w*|allocat\\w*|delegat\\w*|request\\w*|ask\\w*|get\\w*|seek\\w*|secur\\w*|notif\\w*|inform\\w*|send\\w*|schedul\\w*|arrang\\w*|book\\w*|plan\\w*|updat\\w*|chang\\w*|modif\\w*|edit\\w*|ship\\w*|deliver\\w*|refund\\w*|cancel\\w*|delet\\w*|pay\\w*|purchas\\w*|print\\w*|sign\\w*|export\\w*|transfer\\w*|archiv\\w*";
const splitActions = new RegExp(`[.;,\\n]+|\\bthen\\b|\\band\\s+(?=(?:${actionStarts})\\b)`, "gi");

const entityRules: Array<{ type: string; label: string; pattern: RegExp }> = [
  { type: "customer", label: "Customer", pattern: /\b(customer|client|buyer)\b/i },
  { type: "employee", label: "Employee", pattern: /\b(employee|new hire|new employee|staff member)\b/i },
  { type: "vendor", label: "Vendor or supplier", pattern: /\b(vendor|supplier)\b/i },
  { type: "order", label: "Order", pattern: /\b(purchase order|purchase request|order|po)\b/i },
  { type: "quotation", label: "Quotation", pattern: /\b(quotation|quote|estimate|sales proposal)\b/i },
  { type: "manager", label: "Manager", pattern: /\b(manager|approver|team lead)\b/i },
  { type: "requirements", label: "Requirements or specifications", pattern: /\b(requirements?|specifications?|needs?)\b/i },
  { type: "discount", label: "Discount", pattern: /\b(discount|price reduction|concession)\b/i },
];

const roleRules: Array<{ label: string; team: boolean; pattern: RegExp }> = [
  { label: "Sales team", team: true, pattern: /\b(?:sales team|sales operations|sales department)\b/i },
  { label: "Sales representative", team: false, pattern: /\b(?:sales representative|sales rep)\b/i },
  { label: "Sales manager", team: false, pattern: /\bsales manager\b/i },
  { label: "Support team", team: true, pattern: /\b(?:support team|support operations|customer support)\b/i },
  { label: "Support representative", team: false, pattern: /\bsupport representative\b/i },
  { label: "Procurement team", team: true, pattern: /\b(?:procurement team|procurement|purchasing team)\b/i },
  { label: "People operations", team: true, pattern: /\b(?:people operations|human resources|hr)\b/i },
  { label: "Finance team", team: true, pattern: /\bfinance team\b/i },
  { label: "Account manager", team: false, pattern: /\baccount manager\b/i },
  { label: "Manager", team: false, pattern: /\b(manager|approver|team lead)\b/i },
];

const unsupportedRules: Array<{ label: string; pattern: RegExp }> = [
  { label: "shipping or delivery", pattern: /\b(ship|deliver|dispatch)\b/i },
  { label: "refund", pattern: /\b(refund|reimburse)\b/i },
  { label: "payment or purchase", pattern: /\b(pay|purchase|buy)\b/i },
  { label: "cancellation", pattern: /\b(cancel|terminate)\b/i },
  { label: "deletion", pattern: /\b(delete|remove|erase)\b/i },
  { label: "document signing", pattern: /\b(sign|execute a contract)\b/i },
  { label: "printing or export", pattern: /\b(print|export|download)\b/i },
  { label: "record transfer", pattern: /\b(transfer|archive)\b/i },
];

function subjectAfter(clause: string, match: RegExpExecArray): string {
  const remainder = clause.slice(match.index + match[0].length);
  const nextAction = new RegExp(`\\b(?:${actionStarts})\\b`, "i").exec(remainder);
  const tail = nextAction ? remainder.slice(0, nextAction.index) : remainder;
  return cleanPhrase(tail.replace(/^(?:to|for|about|that|it)\s+/i, ""));
}

function extractSupportedActions(text: string, source: ActionIntent["source"]): ActionIntent[] {
  const found: ActionIntent[] = [];
  for (const clause of text.split(splitActions).map((part) => part.trim()).filter(Boolean)) {
    const match = actionRules
      .map((rule) => ({ rule, match: rule.pattern.exec(clause) }))
      .filter((entry): entry is { rule: ActionRule; match: RegExpExecArray } => entry.match !== null)
      .sort((left, right) => left.match.index - right.match.index)[0];
    if (!match) continue;
    const phrase = cleanPhrase(clause.slice(match.match.index));
    const target = subjectAfter(clause, match.match) || cleanPhrase(phrase.replace(/^(capture|collect|gather|obtain|record|extract|understand|classify|categorize|analyse|analyze|review|check|verify|create|open|raise|log|assign|route|allocate|delegate|request|get|seek|secure|notify|inform|send|schedule|arrange|book|plan|update|change|modify|edit)\b/i, ""));
    found.push({ actionType: match.rule.actionType, phrase: phrase || match.rule.actionType, target, source });
  }
  return found;
}

function extractUnsupportedActions(text: string): ActionIntent[] {
  const unresolved: ActionIntent[] = [];
  for (const clause of text.split(splitActions).map((part) => part.trim()).filter(Boolean)) {
    if (actionRules.some((rule) => rule.pattern.test(clause))) continue;
    const unsupported = unsupportedRules.find((rule) => rule.pattern.test(clause));
    if (unsupported) unresolved.push({ actionType: "generic_action", phrase: cleanPhrase(clause), target: unsupported.label, source: "user", unresolved: true });
  }
  return unresolved;
}

export function identifyActions(instruction: string, clarificationAnswers: Record<string, string> = {}): ActionIntent[] {
  const originalActions = extractSupportedActions(instruction, "user");
  const clarificationActions = Object.entries(clarificationAnswers)
    .filter(([id, answer]) => id === "unresolved-action" && answer.trim())
    .flatMap(([, answer]) => extractSupportedActions(answer, "confirmed"));
  const unsupported = clarificationActions.length ? [] : extractUnsupportedActions(instruction);
  return [...originalActions, ...clarificationActions, ...unsupported];
}

export function duplicateActionWarnings(actions: ActionIntent[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const action of actions) {
    const key = `${action.actionType}:${normalizeForMatching(action.target || action.phrase).replace(/\b(the|a|an|their|customer)\b/g, "").trim()}`;
    if (seen.has(key)) duplicates.add(action.target || action.phrase);
    seen.add(key);
  }
  return [...duplicates].map((duplicate) => `A repeated request for “${duplicate}” was merged into one step.`);
}

export function extractEntities(text: string, confirmedText = ""): DetectedEntity[] {
  const entities: DetectedEntity[] = [];
  for (const [source, content] of [["user", text], ["confirmed", confirmedText]] as const) {
    for (const rule of entityRules) {
      if (rule.pattern.test(content) && !entities.some((entity) => entity.type === rule.type)) entities.push({ type: rule.type, label: rule.label, source });
    }
  }
  return entities;
}

export function extractRoles(text: string, confirmedText = ""): DetectedRole[] {
  const roles: DetectedRole[] = [];
  for (const [source, content] of [["user", text], ["confirmed", confirmedText]] as const) {
    for (const rule of roleRules) {
      if (rule.pattern.test(content) && !roles.some((role) => role.label === rule.label)) roles.push({ label: rule.label, source, team: rule.team });
    }
  }
  return roles;
}

export function extractBusinessObjective(instruction: string, entities: DetectedEntity[], actions: ActionIntent[]): string {
  const entityNames = entities.filter((entity) => entity.type !== "manager" && entity.type !== "requirements").map((entity) => entity.label.toLowerCase());
  if (entityNames.length) return `Process ${[...new Set(entityNames)].join(" and ")} request`;
  const firstAction = actions.find((action) => !action.unresolved);
  if (firstAction) return `Complete the requested ${firstAction.target || firstAction.phrase}`;
  return instruction.trim() ? `Clarify: ${instruction.trim().slice(0, 110)}` : "Clarify the requested business outcome";
}

export function detectedRoleInPhrase(phrase: string, roles: DetectedRole[]): DetectedRole | undefined {
  return roles.find((role) => new RegExp(role.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(phrase));
}
