import { resolveExecutionOrder } from "../dependencies";
import {
  createId, type WorkflowActionType, type WorkflowClarification, type WorkflowPlan,
  type WorkflowPlanningMetadata, type WorkflowStep,
} from "../workflows";
import {
  detectedRoleInPhrase, duplicateActionWarnings, extractBusinessObjective, extractEntities,
  extractRoles, identifyActions, type ActionIntent, type DetectedRole,
} from "./extraction";
import { normalizeInstruction, titleCase } from "./normalize";

export interface PlanningRequest {
  name?: string;
  instruction: string;
  answers?: Record<string, string>;
  now?: string;
}

export interface WorkflowPlanningEngine {
  readonly id: string;
  plan(request: PlanningRequest): WorkflowPlan;
  replan(request: PlanningRequest, previous: WorkflowPlan, answers: Record<string, string>): WorkflowPlan;
}

interface ActionConfiguration {
  name: string;
  description: (intent: ActionIntent, entities: string[], assignedRole: string) => string;
  requiredInputs: (intent: ActionIntent, entities: string[], assignedRole: string, answers: Record<string, string>) => Record<string, unknown>;
  output: string;
}

const actionConfiguration: Record<WorkflowActionType, ActionConfiguration> = {
  capture_information: {
    name: "Capture information",
    description: (intent) => `Capture ${intent.target || "the information requested in the instruction"}. No external record is changed.`,
    requiredInputs: (intent) => ({ informationRequested: intent.target || "Needs clarification" }),
    output: "Information prepared for review",
  },
  extract_data: {
    name: "Review and extract information",
    description: (intent) => `Review or extract ${intent.target || "the information described in the instruction"}.`,
    requiredInputs: (intent, entities) => ({ sourceContext: entities.join(", ") || "Needs clarification", informationRequested: intent.target || "Needs clarification" }),
    output: "Structured information summary",
  },
  create_task: {
    name: "Prepare work item",
    description: (intent) => `Prepare a task or work item for ${intent.target || "the requested work"}. No external task is created.`,
    requiredInputs: (intent) => ({ taskDetails: intent.target || "Needs clarification" }),
    output: "Task draft for review",
  },
  assign_owner: {
    name: "Identify responsible owner",
    description: (intent, _entities, role) => role === "Unassigned" ? `Identify who should own ${intent.target || "the request"}; the instruction does not specify an assignment rule.` : `Record ${role} as the requested destination for ${intent.target || "the work"}. Nothing is assigned externally.`,
    requiredInputs: (intent, _entities, assignedRole, answers) => ({ workItem: intent.target || "Needs clarification", owner: assignedRole === "Unassigned" ? answers["assignment-owner"] ?? answers["responsible-roles"] ?? "Needs clarification" : assignedRole }),
    output: "Owner and assignment rule for review",
  },
  request_approval: {
    name: "Prepare approval request",
    description: (intent, _entities, role) => `Prepare an approval request for ${intent.target || "the requested decision"}${role !== "Unassigned" ? ` with ${role}` : ""}. No approval is sent.`,
    requiredInputs: (intent, _entities, assignedRole, answers) => ({ decisionItem: intent.target || "Needs clarification", approver: assignedRole === "Unassigned" ? answers["responsible-roles"] ?? "Needs clarification" : assignedRole }),
    output: "Approval request draft for human review",
  },
  send_notification: {
    name: "Prepare notification",
    description: (intent) => `Prepare a message about ${intent.target || "the requested update"}. No notification is sent.`,
    requiredInputs: (intent, entities) => ({ recipientOrContext: entities.join(", ") || intent.target || "Needs clarification", messageContent: intent.target || "Needs clarification" }),
    output: "Notification draft for review",
  },
  schedule_follow_up: {
    name: "Record follow-up details",
    description: (intent) => `Record the requested follow-up for ${intent.target || "the relevant request"}. No calendar event or reminder is created.`,
    requiredInputs: (intent, entities, _role, answers) => ({ contactOrContext: entities.join(", ") || "Needs clarification", timing: answers["follow-up-timing"] ?? "Needs clarification" }),
    output: "Follow-up details for review",
  },
  update_record: {
    name: "Prepare record update",
    description: (intent) => `Prepare a proposed update for ${intent.target || "the referenced record"}. No system record is changed.`,
    requiredInputs: (intent, entities) => ({ record: entities.join(", ") || intent.target || "Needs clarification", requestedChanges: intent.target || "Needs clarification" }),
    output: "Proposed record changes for review",
  },
  generic_action: {
    name: "Unresolved requested action",
    description: (intent) => `The local rules could not map “${intent.phrase || "the request"}” to a supported action. Confirm a supported action before relying on this step.`,
    requiredInputs: (intent) => ({ unresolvedRequest: intent.phrase || "Needs clarification" }),
    output: "Unresolved action requiring clarification",
  },
};

function formatStepName(intent: ActionIntent): string {
  const label = actionConfiguration[intent.actionType].name;
  if (intent.unresolved) return `Unresolved: ${titleCase(intent.target || intent.phrase)}`;
  const target = intent.target.trim();
  return target ? `${label}: ${titleCase(target)}` : label;
}

function answerFor(answers: Record<string, string>, id: string): string | undefined {
  const answer = answers[id]?.trim();
  return answer || undefined;
}

function roleForAction(
  action: ActionIntent,
  explicitRoles: DetectedRole[],
  teamRole: DetectedRole | undefined,
  answers: Record<string, string>,
): { label: string; source: WorkflowStep["informationSource"] } {
  const phraseRole = detectedRoleInPhrase(action.phrase, explicitRoles);
  const assignmentAnswer = answerFor(answers, "assignment-owner");
  const generalAnswer = answerFor(answers, "responsible-roles");

  if (action.actionType === "assign_owner") {
    if (phraseRole) return { label: phraseRole.label, source: "user_provided" };
    if (assignmentAnswer) return { label: assignmentAnswer, source: "user_confirmed" };
    if (generalAnswer) return { label: generalAnswer, source: "user_confirmed" };
    if (teamRole) return { label: teamRole.label, source: "inferred" };
    return { label: "Unassigned", source: "unresolved" };
  }

  if (action.actionType === "request_approval") {
    const manager = explicitRoles.find((role) => /manager|approver|lead/i.test(role.label));
    if (manager) return { label: manager.label, source: manager.source === "confirmed" ? "user_confirmed" : "user_provided" };
    if (generalAnswer) return { label: generalAnswer, source: "user_confirmed" };
  }
  if (phraseRole) return { label: phraseRole.label, source: phraseRole.source === "confirmed" ? "user_confirmed" : "user_provided" };
  if (generalAnswer) return { label: generalAnswer, source: "user_confirmed" };
  if (teamRole) return { label: teamRole.label, source: "inferred" };
  return { label: "Unassigned", source: "unresolved" };
}

function clarification(
  id: string,
  question: string,
  reason: string,
  blocking: boolean,
  relatedStepIds: string[],
  answers: Record<string, string>,
): WorkflowClarification {
  const answer = answerFor(answers, id);
  return { id, question, reason, blocking, relatedStepIds, ...(answer ? { answer } : {}) };
}

function createSteps(
  actions: ActionIntent[],
  roles: DetectedRole[],
  entities: string[],
  teamRole: DetectedRole | undefined,
  answers: Record<string, string>,
): WorkflowStep[] {
  const usableActions = actions.length ? actions : [{ actionType: "generic_action" as const, phrase: "Clarify the requested business actions", target: "", source: "user" as const, unresolved: true }];
  const seen = new Set<string>();
  const distinctActions = usableActions.filter((action) => {
    const key = `${action.actionType}:${action.target.toLowerCase().replace(/\b(the|a|an|their|customer)\b/g, "").trim() || action.phrase.toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return distinctActions.map((action, index) => {
    const role = action.unresolved ? { label: "Unresolved", source: "unresolved" as const } : roleForAction(action, roles, teamRole, answers);
    const config = actionConfiguration[action.actionType];
    const previousAction = distinctActions[index - 1];
    const step: WorkflowStep = {
      id: createId(), order: index + 1, name: formatStepName(action),
      description: config.description(action, entities, role.label), actionType: action.actionType,
      assignedRole: role.label, inputs: config.requiredInputs(action, entities, role.label, answers),
      requiredInputs: Object.keys(config.requiredInputs(action, entities, role.label, answers)),
      expectedOutput: config.output, status: "pending", informationSource: action.unresolved ? "unresolved" : action.source === "confirmed" ? "user_confirmed" : "inferred",
      roleSource: role.source === "user_provided" ? "user" : role.source === "user_confirmed" ? "confirmed" : role.source === "unresolved" ? "missing" : "inferred",
      userEdited: false, dependsOn: [],
      explanation: action.unresolved
        ? "This step keeps the requested action visible while asking for clarification; no unsupported operation was invented."
        : index === 0
          ? `Included because the instruction asks to “${action.phrase}”. It is first because no earlier action was identified.`
          : `Included because the instruction asks to “${action.phrase}”. It follows “${previousAction?.phrase ?? "the prior step"}” to preserve the order stated in the request.`,
    };
    if (role.source === "inferred") step.explanation += ` The explicitly named ${role.label} was applied to this related step by a local routing rule.`;
    if (role.source === "user_confirmed") step.explanation += ` The responsible role uses the clarification you confirmed.`;
    return step;
  }).map((step, index, steps) => {
    if (index > 0) step.dependsOn = [steps[index - 1].id];
    return step;
  });
}

function preserveUserEdits(previous: WorkflowPlan, next: WorkflowPlan): WorkflowPlan {
  const used = new Set<string>();
  const matched: Array<{ oldStep: WorkflowStep; newStep: WorkflowStep }> = [];
  for (const newStep of next.steps) {
    const previousStep = previous.steps.find((step) => !used.has(step.id) && step.actionType === newStep.actionType &&
      normalizeInstruction(step.name).toLocaleLowerCase("en-US") === normalizeInstruction(newStep.name).toLocaleLowerCase("en-US"))
      ?? previous.steps.find((step) => !used.has(step.id) && step.actionType === newStep.actionType);
    if (previousStep) {
      used.add(previousStep.id);
      matched.push({ oldStep: previousStep, newStep });
    }
  }
  const idMap = new Map(matched.map(({ oldStep, newStep }) => [oldStep.id, newStep.id]));
  const steps = next.steps.map((newStep) => {
    const pair = matched.find((item) => item.newStep.id === newStep.id);
    if (!pair || pair.oldStep.userEdited === false) return newStep;
    const oldStep = pair.oldStep;
    return {
      ...newStep,
      name: oldStep.name,
      description: oldStep.description,
      actionType: oldStep.actionType,
      assignedRole: oldStep.assignedRole,
      inputs: { ...oldStep.inputs },
      expectedOutput: oldStep.expectedOutput,
      dependsOn: (oldStep.dependsOn ?? newStep.dependsOn ?? []).map((id) => idMap.get(id)).filter((id): id is string => Boolean(id)),
      userEdited: oldStep.userEdited,
      informationSource: "user_confirmed" as const,
      roleSource: "confirmed" as const,
    };
  });
  const preservedManualSteps = previous.steps.filter((step) => step.userEdited === true && !used.has(step.id)).map((step) => ({
    ...step, id: createId(), dependsOn: (step.dependsOn ?? []).map((id) => idMap.get(id)).filter((id): id is string => Boolean(id)),
  }));
  const ordered = resolveExecutionOrder([...steps, ...preservedManualSteps]);
  return { ...next, steps: ordered.valid ? ordered.steps : [...steps, ...preservedManualSteps].map((step, index) => ({ ...step, order: index + 1 })) };
}

class LocalRulePlanningEngine implements WorkflowPlanningEngine {
  readonly id = "local_rules_v1";

  plan(request: PlanningRequest): WorkflowPlan {
    const normalizedInstruction = normalizeInstruction(request.instruction);
    const answers = request.answers ?? {};
    const confirmedText = Object.values(answers).filter(Boolean).join("; ");
    const actions = identifyActions(normalizedInstruction, answers);
    const duplicateWarnings = duplicateActionWarnings(actions);
    const seenActionKeys = new Set<string>();
    const actionsWithoutDuplicates = actions.filter((action) => {
      const key = `${action.actionType}:${action.target.toLocaleLowerCase("en-US").replace(/\b(the|a|an|their|customer)\b/g, "").trim() || action.phrase.toLocaleLowerCase("en-US")}`;
      if (seenActionKeys.has(key)) return false;
      seenActionKeys.add(key);
      return true;
    });
    const entities = extractEntities(normalizedInstruction, confirmedText);
    const roles = extractRoles(normalizedInstruction, confirmedText);
    const teamRoles = roles.filter((role) => role.team && role.source === "user");
    const teamRole = teamRoles.length === 1 ? teamRoles[0] : undefined;
    const entityLabels = entities.map((entity) => entity.label);
    const customerAnswer = answerFor(answers, "customer-context");
    if (customerAnswer) entityLabels.push(customerAnswer);
    const steps = createSteps(actionsWithoutDuplicates, roles, entityLabels, teamRole, answers);
    const unresolvedSteps = steps.filter((step) => step.actionType === "generic_action" && step.informationSource === "unresolved");
    const ownerSteps = steps.filter((step) => step.actionType === "assign_owner" && step.assignedRole === "Unassigned");
    const otherUnassigned = steps.filter((step) => step.assignedRole === "Unassigned" && step.actionType !== "assign_owner");
    const clarifications: WorkflowClarification[] = [];

    if (unresolvedSteps.length) clarifications.push(clarification("unresolved-action", "What supported action should replace the unresolved request?", "The local rules do not recognize this operation, so the planner will not invent a workflow action.", true, unresolvedSteps.map((step) => step.id), answers));
    if (ownerSteps.length) clarifications.push(clarification("assignment-owner", "Which role or assignment rule should choose the right person?", "The instruction asks for an owner but does not name a team or explain how the person should be selected.", true, ownerSteps.map((step) => step.id), answers));
    if (otherUnassigned.length) clarifications.push(clarification("responsible-roles", "Which role or team should perform these steps?", "No responsible party is stated and no single explicit team can be safely applied.", true, otherUnassigned.map((step) => step.id), answers));

    const captureSteps = steps.filter((step) => step.actionType === "capture_information");
    if (captureSteps.length && !entities.some((entity) => ["customer", "employee", "vendor", "order"].includes(entity.type)) && !answerFor(answers, "customer-context")) {
      clarifications.push(clarification("customer-context", "Which customer, employee, vendor, or record does this request concern?", "Identifying the subject can make the captured information more useful. This is optional for a draft.", false, captureSteps.map((step) => step.id), answers));
    }
    const followUpSteps = steps.filter((step) => step.actionType === "schedule_follow_up");
    if (followUpSteps.length && !answerFor(answers, "follow-up-timing") && !/\b(today|tomorrow|next week|\d+\s+(?:day|week|hour)|on\s+\w+day)\b/i.test(normalizedInstruction)) {
      clarifications.push(clarification("follow-up-timing", "When should the follow-up happen?", "A timing detail was not included. The draft can be saved without it.", false, followUpSteps.map((step) => step.id), answers));
    }
    const approvalSteps = steps.filter((step) => step.actionType === "request_approval");
    if (approvalSteps.length && !/\b(?:discount|threshold|criteria|amount|limit|price)\b/i.test(normalizedInstruction) && !answerFor(answers, "approval-criteria")) {
      clarifications.push(clarification("approval-criteria", "What decision criteria should the approver consider?", "The instruction does not state what the approver should check. This is optional for a draft.", false, approvalSteps.map((step) => step.id), answers));
    }

    const objective = extractBusinessObjective(normalizedInstruction, entities, actionsWithoutDuplicates);
    const assumptions = ["Action order follows the order of recognized phrases in the instruction."];
    if (teamRole) assumptions.push(`The explicitly named ${teamRole.label} is applied to related steps by a simple local routing rule.`);
    if (actionsWithoutDuplicates.some((action) => action.source === "confirmed")) assumptions.push("Clarification answers may add a supported action or supply missing role information.");
    const blockingCount = clarifications.filter((item) => item.blocking && !item.answer).length;
    const hasUnresolved = unresolvedSteps.length > 0;
    const confidence = !actionsWithoutDuplicates.some((action) => !action.unresolved) || hasUnresolved ? "low" : blockingCount ? "medium" : clarifications.length ? "medium" : "high";
    const confidenceExplanation = confidence === "high"
      ? "The local rules matched the requested actions and found no blocking details missing. This is a rule-match indicator, not an AI probability."
      : confidence === "medium"
        ? "Some actions matched, but optional details or required ownership still need human confirmation. This is a rule-match indicator, not an AI probability."
        : "The instruction contains an unsupported or unclear action. Review the unresolved step before relying on the plan. This is a rule-match indicator, not an AI probability.";
    const warnings = ["Local rule-based plan only. No LLM, external integration, approval, notification, or execution is connected.", ...duplicateWarnings];
    if (hasUnresolved) warnings.push("At least one requested operation is unresolved and must be clarified.");
    const confirmedInformation = Object.entries(answers).filter(([, answer]) => answer.trim()).map(([questionId, answer]) => ({
      questionId, question: clarifications.find((item) => item.id === questionId)?.question ?? "Confirmed planning detail", answer: answer.trim(),
    }));
    const planning: WorkflowPlanningMetadata = { engine: "local_rules_v1", objective, confidence, confidenceExplanation, assumptions, warnings, clarifications, confirmedInformation };
    const ordered = resolveExecutionOrder(steps);
    const now = request.now ?? new Date().toISOString();
    return {
      id: createId(), name: request.name?.trim() || titleCase(objective), instruction: request.instruction,
      status: "draft", steps: ordered.steps, settings: { priority: "normal", approvalRequired: true, retryLimit: 1 },
      createdAt: now, updatedAt: now, objective, planning,
    };
  }

  replan(request: PlanningRequest, previous: WorkflowPlan, answers: Record<string, string>): WorkflowPlan {
    const allAnswers = Object.fromEntries([
      ...(previous.planning?.confirmedInformation ?? []).map((item) => [item.questionId, item.answer] as const),
      ...Object.entries(answers),
    ]);
    const regenerated = this.plan({ ...request, answers: allAnswers, name: request.name ?? previous.name });
    return preserveUserEdits(previous, regenerated);
  }
}

export const localPlanningEngine: WorkflowPlanningEngine = new LocalRulePlanningEngine();
