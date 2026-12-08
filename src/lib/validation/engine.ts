import { isKnownActionType, validateWorkflow, type WorkflowPlan, type WorkflowStep, type WorkflowValidationIssue } from "../workflows";
import { isMeaningfulRequiredValue, REQUIRED_INPUTS } from "./required-inputs";
import { DEFAULT_VALIDATION_POLICY } from "./policy";
import type {
  ApprovalRequirement, ThresholdBusinessRule, ValidationCategory, ValidationFinding,
  ValidationPolicy, ValidationResult, WorkflowReadiness,
} from "./types";

const workflowStatuses = new Set(["draft", "ready_for_validation", "pending_approval", "approved", "executing", "completed", "failed"]);
const stepStatuses = new Set(["pending", "configured", "validated", "approved", "executing", "completed", "failed"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeWorkflowShape(value: unknown): value is WorkflowPlan {
  if (!isRecord(value) || typeof value.name !== "string" || typeof value.instruction !== "string" ||
      !Array.isArray(value.steps) || !isRecord(value.settings)) return false;
  const safeSteps = value.steps.every((step) => isRecord(step) && typeof step.id === "string" && typeof step.name === "string" &&
    typeof step.description === "string" && typeof step.assignedRole === "string" && isRecord(step.inputs) &&
    typeof step.expectedOutput === "string" && (step.dependsOn === undefined || Array.isArray(step.dependsOn)));
  if (!safeSteps) return false;
  if (value.planning !== undefined) {
    if (!isRecord(value.planning) || !Array.isArray(value.planning.clarifications) || !Array.isArray(value.planning.confirmedInformation)) return false;
    if (!value.planning.clarifications.every((item) => isRecord(item) && typeof item.id === "string" &&
        typeof item.question === "string" && typeof item.reason === "string" && typeof item.blocking === "boolean" &&
        Array.isArray(item.relatedStepIds) && item.relatedStepIds.every((id) => typeof id === "string") &&
        (item.answer === undefined || typeof item.answer === "string"))) return false;
  }
  return true;
}

function makeFinding(
  finding: Omit<ValidationFinding, "blocksReadiness"> & { blocksReadiness?: boolean },
): ValidationFinding {
  return { ...finding, blocksReadiness: finding.blocksReadiness ?? finding.severity === "error" };
}

function structuralFinding(issue: WorkflowValidationIssue, index: number): ValidationFinding {
  const category: ValidationCategory = issue.field === "dependencies" ? "dependencies" : "structural";
  const relatedStepIds = issue.stepId ? [issue.stepId] : [];
  const fieldPath = issue.stepId
    ? issue.inputKey !== undefined ? `steps.${issue.stepId}.inputs.${issue.inputKey}` : `steps.${issue.stepId}`
    : issue.field ? `workflow.${issue.field}` : undefined;
  return makeFinding({
    id: `structure.${category}.${issue.stepId ?? "workflow"}.${index}`,
    ruleId: category === "dependencies" ? "dependency.structure" : "workflow.structure",
    severity: "error", category,
    title: category === "dependencies" ? "Dependency structure needs attention" : "Workflow structure needs attention",
    explanation: issue.message,
    reason: "This local structural check failed, so the workflow cannot be considered ready for review.",
    relatedStepIds, ...(fieldPath ? { fieldPath } : {}),
  });
}

function malformedWorkflowFinding(): ValidationFinding {
  return makeFinding({
    id: "workflow.malformed", ruleId: "workflow.malformed", severity: "error", category: "structural",
    title: "Workflow data is incomplete", explanation: "The workflow or one of its steps is missing fields required for safe validation.",
    reason: "The validator cannot reliably inspect malformed workflow data.", relatedStepIds: [], fieldPath: "workflow",
  });
}

function isMissingRole(step: WorkflowStep): boolean {
  const role = step.assignedRole.trim().toLocaleLowerCase("en-US");
  return step.roleSource === "missing" || ["", "unassigned", "unresolved", "needs clarification", "unknown", "not specified", "tbd"].includes(role);
}

function isValidBusinessRule(rule: unknown): rule is ThresholdBusinessRule {
  if (!isRecord(rule)) return false;
  return typeof rule.id === "string" && rule.id.trim().length > 0 && typeof rule.name === "string" &&
    typeof rule.description === "string" && typeof rule.actionType === "string" && isKnownActionType(rule.actionType) &&
    rule.actionType !== "generic_action" && typeof rule.inputKey === "string" && rule.inputKey.trim().length > 0 &&
    (rule.operator === "greater_than" || rule.operator === "greater_than_or_equal") &&
    (rule.threshold === undefined || (typeof rule.threshold === "number" && Number.isFinite(rule.threshold))) &&
    (rule.outcome === "require_approval" || rule.outcome === "block") &&
    (rule.enabled === undefined || typeof rule.enabled === "boolean");
}

function dependenciesInclude(stepsById: Map<string, WorkflowStep>, stepId: string, requiredId: string): boolean {
  const visiting = new Set<string>();
  function visit(currentId: string): boolean {
    if (currentId === requiredId) return true;
    if (visiting.has(currentId)) return false;
    visiting.add(currentId);
    const step = stepsById.get(currentId);
    return (step?.dependsOn ?? []).some((dependencyId) => visit(dependencyId));
  }
  return visit(stepId);
}

function approvalStepFor(step: WorkflowStep, steps: WorkflowStep[]): WorkflowStep | undefined {
  const stepsById = new Map(steps.map((candidate) => [candidate.id, candidate]));
  return steps.find((candidate) => candidate.actionType === "request_approval" && candidate.order < step.order &&
    dependenciesInclude(stepsById, step.id, candidate.id));
}

function stableKey(value: string): string {
  return value.toLocaleLowerCase("en-US").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unspecified";
}

function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function validateWorkflowPlan(workflow: WorkflowPlan, policy: ValidationPolicy): ValidationResult {
  const findings: ValidationFinding[] = [];
  const approvalRequirements: ApprovalRequirement[] = [];

  if (!isSafeWorkflowShape(workflow)) {
    findings.push(malformedWorkflowFinding());
    return summarize(findings, approvalRequirements);
  }

  const structural = validateWorkflow(workflow);
  structural.errors.forEach((issue, index) => findings.push(structuralFinding(issue, index)));

  const steps = workflow.steps;
  const stepIds = new Set(steps.map((step) => step.id));
  const requiredRoleActions = Array.isArray(policy?.requiredRoleActions) ? policy.requiredRoleActions : [];
  const recommendedApprovalActions = Array.isArray(policy?.recommendedApprovalActions) ? policy.recommendedApprovalActions : [];
  const rawBusinessRules: unknown = policy?.businessRules;
  const businessRules = Array.isArray(rawBusinessRules) ? rawBusinessRules.filter(isValidBusinessRule) : [];

  if (!Array.isArray(policy?.requiredRoleActions) || !Array.isArray(policy?.recommendedApprovalActions) || !Array.isArray(rawBusinessRules)) {
    findings.push(makeFinding({
      id: "policy.configuration.invalid", ruleId: "policy.configuration.invalid", severity: "error", category: "business_policy",
      title: "Validation policy configuration is invalid", explanation: "One or more policy lists are missing or malformed.",
      reason: "Policy evaluation must be explicit and deterministic; invalid policy configuration cannot be treated as satisfied.",
      relatedStepIds: [], fieldPath: "policy", blocksReadiness: true,
    }));
  }
  if (Array.isArray(rawBusinessRules) && businessRules.length !== rawBusinessRules.length) {
    findings.push(makeFinding({
      id: "policy.configuration.rule-invalid", ruleId: "policy.configuration.rule-invalid", severity: "error", category: "business_policy",
      title: "A business rule is incomplete", explanation: "Each configured threshold rule needs an ID, action, input field, comparison, outcome, and a valid threshold when provided.",
      reason: "An invalid rule is not applied and must not be mistaken for a passing policy check.", relatedStepIds: [], fieldPath: "policy.businessRules", blocksReadiness: true,
    }));
  }

  if (!workflowStatuses.has(workflow.status)) {
    findings.push(makeFinding({
      id: "workflow.status.invalid", ruleId: "workflow.status.invalid", severity: "error", category: "structural",
      title: "Workflow status is not recognized", explanation: "Choose a supported workflow status before review.",
      reason: "The workflow status is not part of the structured workflow schema.", relatedStepIds: [], fieldPath: "workflow.status",
    }));
  }

  for (const step of steps) {
    if (!stepStatuses.has(step.status)) {
      findings.push(makeFinding({
        id: `step.status.invalid.${step.id}`, ruleId: "step.status.invalid", severity: "error", category: "structural",
        title: "Step status is not recognized", explanation: `Step “${step.name}” has an unsupported status value.`,
        reason: "The step status is not part of the structured workflow schema.", relatedStepIds: [step.id], fieldPath: `steps.${step.id}.status`,
      }));
    }
    if (isKnownActionType(step.actionType)) {
      for (const definition of REQUIRED_INPUTS[step.actionType]) {
        if (isMeaningfulRequiredValue(step.inputs[definition.key])) continue;
        findings.push(makeFinding({
          id: `input.missing.${step.id}.${definition.key}`, ruleId: "required_input.missing", severity: "error", category: "required_inputs",
          title: `Missing ${definition.label.toLocaleLowerCase("en-US")}`,
          explanation: definition.explanation,
          reason: `Step “${step.name}” needs this information before it can be considered review-ready.`,
          relatedStepIds: [step.id], fieldPath: `steps.${step.id}.inputs.${definition.key}`,
        }));
      }
    }

    if (step.actionType === "generic_action") {
      findings.push(makeFinding({
        id: `action.unsupported.${step.id}`, ruleId: "action.unsupported", severity: "error", category: "structural",
        title: "Requested action is unresolved", explanation: "This operation is not supported by the local workflow action set.",
        reason: "The validator will not convert an unsupported operation into a supported action.", relatedStepIds: [step.id],
        fieldPath: `steps.${step.id}.actionType`,
      }));
    }

    if (isMissingRole(step)) {
      const required = requiredRoleActions.includes(step.actionType);
      findings.push(makeFinding({
        id: `role.missing.${step.id}`, ruleId: "role.assignment.missing", severity: required ? "error" : "warning", category: "roles",
        title: step.actionType === "request_approval" ? "Approver is not identified" : step.actionType === "assign_owner" ? "Owner is not identified" : "Responsible role is not identified",
        explanation: required ? "Add a descriptive role or owner for this step." : "A responsible role may help a reviewer understand who should handle this step.",
        reason: "Role labels are descriptive only; RELAY AI does not verify a person, permission, or authorization.",
        relatedStepIds: [step.id], fieldPath: `steps.${step.id}.assignedRole`, blocksReadiness: required,
      }));
    }

    if (step.actionType === "request_approval" && !isMissingRole(step)) {
      const approverInput = step.inputs.approver;
      if (approverInput !== undefined && !isMeaningfulRequiredValue(approverInput)) {
        findings.push(makeFinding({
          id: `approval.approver-input.${step.id}`, ruleId: "approval.approver.missing", severity: "error", category: "approvals",
          title: "Approval step has no usable approver", explanation: "Identify the descriptive role that should review this decision.",
          reason: "A named role is a label only and is not verified as an authorized user.", relatedStepIds: [step.id],
          fieldPath: `steps.${step.id}.inputs.approver`,
        }));
      }
    }
  }

  const roleGroups = new Map<string, { label: string; stepIds: string[] }>();
  for (const step of steps) {
    if (isMissingRole(step) || step.actionType === "generic_action") continue;
    const key = step.assignedRole.trim().toLocaleLowerCase("en-US");
    const group = roleGroups.get(key) ?? { label: step.assignedRole.trim(), stepIds: [] };
    group.stepIds.push(step.id);
    roleGroups.set(key, group);
  }
  for (const [key, group] of roleGroups) {
    findings.push(makeFinding({
      id: `role.descriptive.${stableKey(key)}`, ruleId: "role.descriptive_only", severity: "info", category: "roles",
      title: `Role label: ${group.label}`, explanation: `“${group.label}” is a descriptive role label in this draft.`,
      reason: "No user identity, department membership, permission, or authorization has been checked.", relatedStepIds: group.stepIds,
      fieldPath: `steps.${group.stepIds[0]}.assignedRole`, blocksReadiness: false,
    }));
  }

  for (const clarification of workflow.planning?.clarifications ?? []) {
    const validReferences = clarification.relatedStepIds.filter((id) => stepIds.has(id));
    const hasStaleReferences = validReferences.length !== clarification.relatedStepIds.length;
    if (hasStaleReferences || (clarification.blocking && validReferences.length === 0)) {
      findings.push(makeFinding({
        id: `clarification.reference.${stableKey(clarification.id)}`, ruleId: "clarification.step_reference.invalid", severity: clarification.blocking ? "error" : "warning",
        category: "required_inputs", title: "Clarification refers to a missing step",
        explanation: "Replan or remove the clarification reference before relying on this workflow.",
        reason: "Clarification references must point to existing workflow steps.", relatedStepIds: validReferences,
        fieldPath: `planning.clarifications.${clarification.id}.relatedStepIds`, blocksReadiness: clarification.blocking,
      }));
    }
    if (clarification.blocking && !clarification.answer?.trim()) {
      findings.push(makeFinding({
        id: `clarification.unanswered.${stableKey(clarification.id)}`, ruleId: "clarification.blocking.unanswered", severity: "error", category: "required_inputs",
        title: "Blocking clarification is unanswered", explanation: clarification.question,
        reason: clarification.reason, relatedStepIds: validReferences, fieldPath: `planning.clarifications.${clarification.id}.answer`,
      }));
    } else if (!clarification.blocking && !clarification.answer?.trim()) {
      findings.push(makeFinding({
        id: `clarification.optional.${stableKey(clarification.id)}`, ruleId: "clarification.optional.open", severity: "info", category: "required_inputs",
        title: "Optional clarification remains open", explanation: clarification.question,
        reason: clarification.reason, relatedStepIds: validReferences, fieldPath: `planning.clarifications.${clarification.id}.answer`, blocksReadiness: false,
      }));
    }
  }

  if (workflow.settings.approvalRequired === true) {
    approvalRequirements.push({
      id: "approval.workflow-setting", kind: "required", source: "workflow_setting", title: "Human review is configured for this workflow",
      reason: "The workflow setting says human approval is required before any future execution. No approval system is connected.",
      relatedStepIds: [], configured: true,
    });
    findings.push(makeFinding({
      id: "approval.workflow-setting", ruleId: "approval.workflow_setting", severity: "info", category: "approvals",
      title: "Human approval is configured", explanation: "This draft is marked to require human approval before any future execution.",
      reason: "This is a local workflow setting only; no approval was requested or recorded.", relatedStepIds: [], fieldPath: "workflow.settings.approvalRequired", blocksReadiness: false,
    }));
  }

  const approvalSteps = steps.filter((step) => step.actionType === "request_approval");
  for (const step of approvalSteps) {
    approvalRequirements.push({
      id: `approval.instruction.${step.id}`, kind: "required", source: "instruction", title: "Workflow includes a human approval step",
      reason: "The plan contains a step to prepare an approval request. No approval request has been sent.",
      relatedStepIds: [step.id], configured: true, approvalStepId: step.id,
    });
  }

  const businessRuleIds = new Set<string>();
  for (const rule of businessRules) {
    if (businessRuleIds.has(rule.id)) {
      findings.push(makeFinding({
        id: `policy.configuration.duplicate.${stableKey(rule.id)}`, ruleId: "policy.configuration.duplicate", severity: "error", category: "business_policy",
        title: "Business rule identifier is duplicated", explanation: `The configured policy ID “${rule.id}” appears more than once.`,
        reason: "Each local rule must have a unique ID for its result to be traceable.", relatedStepIds: [], fieldPath: "policy.businessRules", blocksReadiness: true,
      }));
      continue;
    }
    businessRuleIds.add(rule.id);
    if (rule.enabled === false) continue;
    for (const step of steps.filter((candidate) => candidate.actionType === rule.actionType)) {
      if (rule.threshold === undefined) {
        findings.push(makeFinding({
          id: `policy.threshold.missing.${stableKey(rule.id)}.${step.id}`, ruleId: "business_policy.threshold.missing", severity: "error", category: "business_policy",
          title: `Policy “${rule.name}” has no threshold`, explanation: "Configure the comparison value before this rule can be evaluated.",
          reason: "No company threshold is assumed by the local engine.", relatedStepIds: [step.id], fieldPath: "policy.businessRules.threshold",
        }));
        continue;
      }

      const value = finiteNumber(step.inputs[rule.inputKey]);
      if (value === undefined) {
        findings.push(makeFinding({
          id: `policy.input.missing.${stableKey(rule.id)}.${step.id}`, ruleId: "business_policy.input.missing", severity: "error", category: "business_policy",
          title: `Cannot evaluate “${rule.name}”`, explanation: `Provide a numeric value in “${rule.inputKey}” to evaluate this configured policy.`,
          reason: rule.description, relatedStepIds: [step.id], fieldPath: `steps.${step.id}.inputs.${rule.inputKey}`,
        }));
        continue;
      }

      const triggered = rule.operator === "greater_than" ? value > rule.threshold : value >= rule.threshold;
      if (!triggered) {
        findings.push(makeFinding({
          id: `policy.satisfied.${stableKey(rule.id)}.${step.id}`, ruleId: "business_policy.threshold.satisfied", severity: "info", category: "business_policy",
          title: `Policy “${rule.name}” is satisfied`, explanation: `${rule.inputKey} does not cross the configured threshold of ${rule.threshold}.`,
          reason: rule.description, relatedStepIds: [step.id], fieldPath: `steps.${step.id}.inputs.${rule.inputKey}`, blocksReadiness: false,
        }));
        continue;
      }

      if (rule.outcome === "block") {
        findings.push(makeFinding({
          id: `policy.blocked.${stableKey(rule.id)}.${step.id}`, ruleId: "business_policy.threshold.exceeded", severity: "error", category: "business_policy",
          title: `Policy “${rule.name}” is not satisfied`, explanation: `${rule.inputKey} is ${value}, above the configured threshold of ${rule.threshold}.`,
          reason: rule.description, relatedStepIds: [step.id], fieldPath: `steps.${step.id}.inputs.${rule.inputKey}`,
        }));
        continue;
      }

      const approvalStep = approvalStepFor(step, steps);
      approvalRequirements.push({
        id: `approval.policy.${stableKey(rule.id)}.${step.id}`, kind: "required", source: "configured_policy",
        title: `Approval required by “${rule.name}”`, reason: rule.description, relatedStepIds: [step.id],
        configured: true, policyId: rule.id, ...(approvalStep ? { approvalStepId: approvalStep.id } : {}),
      });
      if (!approvalStep) {
        findings.push(makeFinding({
          id: `approval.missing.${stableKey(rule.id)}.${step.id}`, ruleId: "approval.required_step.missing", severity: "error", category: "approvals",
          title: "Required approval step is missing or out of order",
          explanation: `Add a “Request approval” step before “${step.name}” and make this step depend on that approval step.`,
          reason: rule.description, relatedStepIds: [step.id], fieldPath: `steps.${step.id}.dependsOn`,
        }));
      } else {
        findings.push(makeFinding({
          id: `approval.prepared.${stableKey(rule.id)}.${step.id}`, ruleId: "approval.required_step.present", severity: "info", category: "approvals",
          title: "Approval preparation is included", explanation: `Step “${approvalStep.name}” is ordered as a dependency before this change.`,
          reason: "This confirms only that the draft contains a step; no approval has been requested or granted.",
          relatedStepIds: [step.id, approvalStep.id], blocksReadiness: false,
        }));
      }
    }
  }

  for (const step of steps) {
    if (step.actionType === "update_record" && !businessRules.some((rule) => rule.actionType === step.actionType)) {
      const context = [step.name, step.description, ...Object.values(step.inputs).filter((value): value is string => typeof value === "string")].join(" ");
      if (/\b(discount|price|financial|payroll|refund|delete|erase|cancel)\b/i.test(context)) {
        findings.push(makeFinding({
          id: `policy.unconfigured.${step.id}`, ruleId: "business_policy.not_configured", severity: "info", category: "business_policy",
          title: "No specific local policy is configured", explanation: "This record change appears potentially sensitive, but no applicable company threshold or rule was provided.",
          reason: "The validator does not invent company policy or thresholds.", relatedStepIds: [step.id], fieldPath: `steps.${step.id}.inputs.requestedChanges`, blocksReadiness: false,
        }));
      }
    }
  }

  for (const actionType of recommendedApprovalActions) {
    if (!isKnownActionType(actionType)) continue;
    for (const step of steps.filter((candidate) => candidate.actionType === actionType)) {
      const alreadyRequired = approvalRequirements.some((requirement) => requirement.relatedStepIds.includes(step.id) && requirement.kind === "required");
      if (alreadyRequired) continue;
      approvalRequirements.push({
        id: `approval.recommendation.${step.id}`, kind: "recommended", source: "default_safety",
        title: "Human review is recommended", reason: `“${step.name}” may affect a business record. Review it before any future execution.`,
        relatedStepIds: [step.id], configured: false,
      });
      findings.push(makeFinding({
        id: `approval.recommendation.${step.id}`, ruleId: "approval.safety.recommended", severity: "warning", category: "approvals",
        title: "Consider human review", explanation: `A review is recommended for “${step.name}”.`,
        reason: "This is a default safety recommendation, not a configured company policy.", relatedStepIds: [step.id], blocksReadiness: false,
      }));
    }
  }

  return summarize(findings, approvalRequirements);
}

function summarize(findings: ValidationFinding[], approvalRequirements: ApprovalRequirement[]): ValidationResult {
  const errorCount = findings.filter((finding) => finding.severity === "error").length;
  const warningCount = findings.filter((finding) => finding.severity === "warning").length;
  const informationCount = findings.filter((finding) => finding.severity === "info").length;
  const findingsByStep = new Map<string, string[]>();
  for (const finding of findings) {
    if (finding.severity === "info") continue;
    for (const stepId of finding.relatedStepIds) {
      const ids = findingsByStep.get(stepId) ?? [];
      ids.push(finding.id);
      findingsByStep.set(stepId, ids);
    }
  }
  const status: WorkflowReadiness = findings.some((finding) => finding.blocksReadiness)
    ? "blocked"
    : warningCount > 0 ? "needs_attention" : "ready_for_review";
  return {
    status, errorCount, warningCount, informationCount, findings,
    stepsRequiringAttention: [...findingsByStep].map(([stepId, findingIds]) => ({ stepId, findingIds })),
    approvalRequirements,
  };
}

export { DEFAULT_VALIDATION_POLICY };
