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
  roleHint?: DetectedRole;
  roleAmbiguous?: boolean;
  condition?: string;
  unresolved?: boolean;
}

interface ActionRule {
  actionType: WorkflowActionType;
  pattern: RegExp;
}

const actionRules: ActionRule[] = [
  { actionType: "capture_information", pattern: /\b(receiv\w*)\s+(?:(?:a|an|the)\s+)?(?:(?:customer|client|vendor|support|quotation|quote|purchase)\s+)*(?:request|details|information|requirements?)\b/i },
  { actionType: "extract_data", pattern: /\b(validat\w*)\b/i },
  { actionType: "capture_information", pattern: /\b(captur(?:e|es|ed|ing)|collect(?:s|ed|ing)?|gather(?:s|ed|ing)?|obtain(?:s|ed|ing)?)\b|\brecord(?:s|ed|ing)?\s+(?:(?:the|a|an|their|customer|employee|vendor|support|quotation|order)\s+)*(?:details|requirements|information|request|response|result|notes|preferences|contact data)\b/i },
  { actionType: "schedule_follow_up", pattern: /\b(schedul\w*|arrang\w*|book\w*|plan\w*)\b(?=.{0,100}\b(follow[- ]?up|check[- ]?in|call|meeting|reminder)\b)/i },
  { actionType: "create_task", pattern: /\b(creat(?:e|es|ed|ing)|open(?:s|ed|ing)?|rais(?:e|es|ed|ing)|log(?:s|ged|ging))\s+(?:(?:a|an|the)\s+)?(?:(?:sales|support|follow[- ]up|onboarding)\s+)?(tasks?|tickets?|cases?|work items?)\b/i },
  { actionType: "extract_data", pattern: /\b(extract\w*|understand\w*|classif\w*|categor\w*|analys\w*|analyz\w*|review\w*|check(?:s|ed|ing)?|verif\w*)\b/i },
  { actionType: "assign_owner", pattern: /\b(assign\w*|rout\w*|allocat\w*|delegat\w*)\b/i },
  { actionType: "request_approval", pattern: /\b(?:request\w*|ask\w*|seek\w*|get\w*|obtain\w*|secur\w*)\s+(?:(?:the|a|an)\s+)?(?:(?:manager|lead|owner)(?:['’]s)?\s+)?approval\b|\bapproval\s+(?:from|for)\b/i },
  { actionType: "send_notification", pattern: /\b(notif(?:y|ies|ied|ying)|inform(?:s|ed|ing)?)\b|\bsend\w*\s+(?:(?:a|an|the)\s+)?(?:notification|message|email|acknowledg(?:e)?ment|update)\b/i },
  { actionType: "update_record", pattern: /\b(updat\w*|chang\w*|modif\w*|edit\w*)\b(?=.{0,100}\b(record|profile|order|account|details|crm)\b)/i },
];

const actionStarts = "captur\\w*|collect\\w*|gather\\w*|obtain\\w*|receiv\\w*|validat\\w*|calculat\\w*|comput\\w*|estimat\\w*|prepar\\w*|draft\\w*|generat\\w*|record\\w*|extract\\w*|understand\\w*|classif\\w*|categor\\w*|analys\\w*|analyz\\w*|review\\w*|check\\w*|verif\\w*|creat\\w*|open\\w*|rais\\w*|log\\w*|assign\\w*|rout\\w*|allocat\\w*|delegat\\w*|request\\w*|ask\\w*|get\\w*|seek\\w*|secur\\w*|notif\\w*|inform\\w*|send\\w*|schedul\\w*|arrang\\w*|book\\w*|plan\\w*|updat\\w*|chang\\w*|modif\\w*|edit\\w*|ship\\w*|deliver\\w*|refund\\w*|cancel\\w*|delet\\w*|pay\\w*|purchas\\w*|print\\w*|sign\\w*|export\\w*|transfer\\w*|archiv\\w*";
const splitActions = new RegExp(`[.;,\\n]+|\\bthen\\b|\\bto\\s+(?=(?:${actionStarts})\\b)|\\bbut\\s+(?=(?:${actionStarts})\\b)|\\band\\s+(?=(?:${actionStarts})\\b)`, "gi");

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
  { label: "Support team", team: true, pattern: /\b(?:support team|support operations)\b/i },
  { label: "Support representative", team: false, pattern: /\bsupport representative\b/i },
  { label: "Procurement team", team: true, pattern: /\b(?:procurement team|procurement department|purchasing team)\b/i },
  { label: "People operations", team: true, pattern: /\b(?:people operations|human resources|hr)\b/i },
  { label: "Finance team", team: true, pattern: /\bfinance team\b/i },
  { label: "Account manager", team: false, pattern: /\baccount manager\b/i },
  { label: "Manager", team: false, pattern: /\b(manager|approver|team lead)\b/i },
];

const unsupportedRules: Array<{ label: string; pattern: RegExp }> = [
  { label: "quotation calculation", pattern: /\b(calculat\w*|comput\w*|estimat\w*)\b(?=.{0,100}\b(amount|total|price|cost|value|quotation|quote|estimate)\b)/i },
  { label: "quotation preparation", pattern: /\b(prepar\w*|draft\w*|generat\w*)\s+(?:(?:a|an|the)\s+)?(?:customer\s+)?(?:quotation|quote|estimate|sales proposal)\b/i },
  { label: "shipping or delivery", pattern: /\b(ship(?:s|ped|ping)?|deliver(?:s|ed|ing)?|dispatch(?:es|ed|ing)?)\s+(?:the|a|an|to|out)\b/i },
  { label: "refund", pattern: /\b(refund|reimburse)\s+(?:the|a|an|customer|vendor|order)\b/i },
  { label: "payment or purchase", pattern: /\bpay\s+(?:for|the|an invoice|an order|a deposit|the fee)\b|\b(?:purchase|buy)\s+(?:the|a|an)\s+(?:item|product|order|service)\b/i },
  { label: "cancellation", pattern: /\b(cancel|terminate)\b/i },
  { label: "deletion", pattern: /\b(delete|remove|erase)\b/i },
  { label: "document signing", pattern: /\b(sign|execute a contract)\b/i },
  { label: "printing or export", pattern: /\b(print|export|download)\b/i },
  { label: "record transfer", pattern: /\b(transfer|archive)\b/i },
];

function subjectAfter(clause: string, match: RegExpExecArray): string {
  const remainder = clause.slice(match.index + match[0].length);
  const nextActionPattern = new RegExp(`\\b(?:${actionStarts})\\b`, "gi");
  let nextAction: RegExpExecArray | null = null;
  for (const candidate of remainder.matchAll(nextActionPattern)) {
    // “prepared quotation” is a noun phrase, not a second preparation action.
    if (/^information$/i.test(candidate[0])) continue;
    if (/^prepar\w*$/i.test(candidate[0]) && /^\s+(?:(?:a|an|the)\s+)?(?:customer\s+)?(?:quotation|quote|estimate|sales proposal)\b/i.test(remainder.slice(candidate.index! + candidate[0].length))) continue;
    nextAction = candidate as RegExpExecArray;
    break;
  }
  const tail = nextAction ? remainder.slice(0, nextAction.index) : remainder;
  // Purpose phrases such as “for follow-up” explain why a request is recorded;
  // they are not the object being captured.
  const objectTail = tail.replace(/\b(?:for|to)\s+follow[- ]?up\b.*$/i, "");
  return cleanPhrase(objectTail.replace(/^(?:to|for|about|that|it)\s+/i, "").replace(/^and\s+organize\s+/i, ""));
}

function isNegated(clause: string, actionIndex: number): boolean {
  const leadIn = clause.slice(0, actionIndex).trim();
  return /(?:\b(?:do|does|did)\s+not|\bdon['’]t|\bdoesn['’]t|\bdidn['’]t|\bnever|\bnot|\bno\s+need\s+to|\bwithout)\s*$/i.test(leadIn);
}

function extractSupportedActions(text: string, source: ActionIntent["source"]): ActionIntent[] {
  const found: ActionIntent[] = [];
  for (const clause of text.split(splitActions).map((part) => part.trim()).filter(Boolean)) {
    const match = actionRules
      .map((rule) => ({ rule, match: rule.pattern.exec(clause) }))
      .filter((entry): entry is { rule: ActionRule; match: RegExpExecArray } => entry.match !== null)
      .sort((left, right) => left.match.index - right.match.index)[0];
    const unsupportedMatch = unsupportedRules
      .map((rule) => ({ rule, match: rule.pattern.exec(clause) }))
      .filter((entry): entry is { rule: (typeof unsupportedRules)[number]; match: RegExpExecArray } => entry.match !== null && !isNegated(clause, entry.match.index))
      .sort((left, right) => left.match.index - right.match.index)[0];
    if (unsupportedMatch && (!match || unsupportedMatch.match.index < match.match.index)) continue;
    if (!match) continue;
    if (isNegated(clause, match.match.index)) continue;
    const phrase = cleanPhrase(clause.slice(match.match.index));
    const target = subjectAfter(clause, match.match) || cleanPhrase(phrase
      .replace(/^(receive|capture|collect|gather|obtain|record|extract|understand|classify|categorize|analyse|analyze|review|check|verify|create|open|raise|log|assign|route|allocate|delegate|request|get|seek|secure|notify|inform|send|schedule|arrange|book|plan|update|change|modify|edit)\b/i, "")
      .replace(/\b(?:for|to)\s+follow[- ]?up\b.*$/i, ""));
    const rolePrefix = clause.slice(0, match.match.index);
    const roleBeforeMatches = roleRules.filter((rule) => rule.pattern.test(rolePrefix))
      .filter((rule) => !roleRules.some((other) => other.label !== rule.label && other.label.toLowerCase().includes(rule.label.toLowerCase()) && other.pattern.test(rolePrefix)));
    const roleBeforeAction = roleBeforeMatches.length === 1 ? roleBeforeMatches[0] : undefined;
    const rolesInActionPhrase = roleRules.filter((rule) => rule.pattern.test(phrase))
      .filter((rule) => !roleRules.some((other) => other.label !== rule.label && other.label.toLowerCase().includes(rule.label.toLowerCase()) && other.pattern.test(phrase)));
    const roleAmbiguous = roleBeforeMatches.length > 1 || (!roleBeforeAction && rolesInActionPhrase.length > 1);
    found.push({
      actionType: match.rule.actionType, phrase: phrase || match.rule.actionType, target, source,
      ...(roleBeforeAction ? { roleHint: { label: roleBeforeAction.label, team: roleBeforeAction.team, source } } : {}),
      ...(roleAmbiguous ? { roleAmbiguous: true } : {}),
    });
  }
  return found;
}

function extractUnsupportedActions(text: string): ActionIntent[] {
  const unresolved: ActionIntent[] = [];
  for (const clause of text.split(splitActions).map((part) => part.trim()).filter(Boolean)) {
    const supported = actionRules.map((rule) => rule.pattern.exec(clause)).filter((item): item is RegExpExecArray => item !== null)
      .sort((left, right) => left.index - right.index)[0];
    const unsupported = unsupportedRules
      .map((rule) => ({ rule, match: rule.pattern.exec(clause) }))
      .filter((entry): entry is { rule: (typeof unsupportedRules)[number]; match: RegExpExecArray } => entry.match !== null && !isNegated(clause, entry.match.index))
      .sort((left, right) => left.match.index - right.match.index)[0];
    if (unsupported && (!supported || unsupported.match.index < supported.index)) {
      unresolved.push({ actionType: "generic_action", phrase: cleanPhrase(clause), target: cleanPhrase(clause), source: "user", unresolved: true });
    }
  }
  return unresolved;
}

function coalesceRelatedCaptureActions(actions: ActionIntent[]): ActionIntent[] {
  const result: ActionIntent[] = [];
  for (const action of actions) {
    if (action.actionType !== "capture_information") {
      result.push(action);
      continue;
    }
    const target = normalizeForMatching(action.target || action.phrase);
    const relatedIndex = result.findIndex((existing) =>
      existing.actionType === "capture_information" &&
      /\b(customer|client|buyer)\b/.test(normalizeForMatching(existing.target || existing.phrase)) &&
      /\b(customer|client|buyer)\b/.test(target),
    );
    if (relatedIndex < 0) {
      result.push(action);
      continue;
    }
    const existing = result[relatedIndex];
    const combinedTarget = [existing.target, action.target]
      .map((value) => value.trim())
      .filter(Boolean)
      .filter((value, index, values) => values.findIndex((candidate) => normalizeForMatching(candidate) === normalizeForMatching(value)) === index)
      .join(" and ");
    result[relatedIndex] = { ...existing, target: combinedTarget, phrase: existing.phrase };
  }
  return result;
}

export function identifyActions(instruction: string, clarificationAnswers: Record<string, string> = {}): ActionIntent[] {
  const condition = /\b(only if|if|unless)\s+([^,.;]+)[,;]\s*[^.;]+/i.exec(instruction);
  const conditionText = condition ? `${condition[1].toLowerCase()} ${cleanPhrase(condition[2])}` : undefined;
  const conditionStart = condition?.index ?? -1;
  const conditionEnd = condition ? instruction.slice(conditionStart).search(/[.;]/) : -1;
  const conditionalBoundary = condition ? (conditionEnd < 0 ? instruction.length : conditionStart + conditionEnd) : -1;
  const supported = extractSupportedActions(instruction, "user").map((action) => {
    const actionIndex = instruction.indexOf(action.phrase);
    return conditionText && actionIndex >= conditionStart && actionIndex <= conditionalBoundary ? { ...action, condition: conditionText } : action;
  });
  const originalActions = coalesceRelatedCaptureActions(supported);
  const unsupported = extractUnsupportedActions(instruction);
  const answer = clarificationAnswers["unresolved-action"]?.trim();
  const answerActions = answer ? extractSupportedActions(answer, "confirmed") : [];
  const answerHasUnsupportedAction = answer ? extractUnsupportedActions(answer).length > 0 : false;
  const clarificationActions = unsupported.length === 1 && answerActions.length === 1 && !answerHasUnsupportedAction &&
    clarificationTargetsOverlap(unsupported[0].phrase, answerActions[0].target || answerActions[0].phrase) ? answerActions : [];
  const orderedOriginal = [...originalActions, ...(clarificationActions.length ? [] : unsupported)].sort((left, right) => {
    const leftIndex = instruction.indexOf(left.phrase);
    const rightIndex = instruction.indexOf(right.phrase);
    return (leftIndex < 0 ? Number.MAX_SAFE_INTEGER : leftIndex) - (rightIndex < 0 ? Number.MAX_SAFE_INTEGER : rightIndex);
  });
  return [...orderedOriginal, ...clarificationActions];
}

function clarificationTargetsOverlap(unresolvedPhrase: string, answerTarget: string): boolean {
  const ignore = new Set(["that", "this", "with", "from", "into", "then", "when", "customer", "request", "action", "operation", "details"]);
  const words = (value: string) => normalizeForMatching(value).match(/[a-z0-9]{3,}/g)?.filter((word) => !ignore.has(word)) ?? [];
  const unresolvedWords = new Set(words(unresolvedPhrase));
  return words(answerTarget).some((word) => unresolvedWords.has(word));
}

export function plannerActionIdentity(actionType: WorkflowActionType, target: string): string {
  const normalizedTarget = normalizeForMatching(target)
    .replace(/\b(?:the|a|an|their|his|her|its|this|that|to|for|about)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
  return `${actionType}:${normalizedTarget || "unspecified"}`;
}

export function containsNegatedSupportedAction(instruction: string): boolean {
  for (const clause of instruction.split(splitActions).map((part) => part.trim()).filter(Boolean)) {
    const match = actionRules.map((rule) => rule.pattern.exec(clause)).filter((item): item is RegExpExecArray => item !== null)
      .sort((left, right) => left.index - right.index)[0];
    if (match && isNegated(clause, match.index)) return true;
  }
  return false;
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
  const matches = roles.filter((role) => new RegExp(role.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(phrase));
  const specific = matches.filter((role) => !matches.some((other) => other.label !== role.label && other.label.toLowerCase().includes(role.label.toLowerCase())));
  return specific.length === 1 ? specific[0] : undefined;
}
