import { isKnownActionType, isValidInputKey, type WorkflowBusinessPolicy } from "../workflows";

export interface PolicyUpdateResult {
  policies: WorkflowBusinessPolicy[];
  errors: string[];
}

export function validateBusinessPolicy(value: unknown): string[] {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) return ["Policy data must be an object."];
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== "string" || !candidate.id.trim()) errors.push("Policy ID is required.");
  if (typeof candidate.name !== "string" || !candidate.name.trim()) errors.push("Enter a policy name.");
  if (typeof candidate.description !== "string" || !candidate.description.trim()) errors.push("Enter a description of what this rule checks.");
  if (!isKnownActionType(candidate.actionType) || candidate.actionType === "generic_action") errors.push("Choose a supported workflow action.");
  if (typeof candidate.inputKey !== "string" || !candidate.inputKey.trim() || !isValidInputKey(candidate.inputKey.trim())) errors.push("Enter a valid input field key.");
  if (candidate.operator !== "greater_than" && candidate.operator !== "greater_than_or_equal") errors.push("Choose a supported comparison.");
  if (typeof candidate.threshold !== "number" || !Number.isFinite(candidate.threshold)) errors.push("Enter a finite numeric threshold.");
  if (candidate.outcome !== "require_approval" && candidate.outcome !== "block") errors.push("Choose whether the rule requires approval or blocks the workflow.");
  if (typeof candidate.enabled !== "boolean") errors.push("Choose whether the policy is enabled.");
  return errors;
}

export function validateBusinessPolicies(value: unknown): string[] {
  if (!Array.isArray(value)) return ["Policy configuration must be a list."];
  const errors: string[] = [];
  const ids = new Set<string>();
  value.forEach((policy, index) => {
    const ruleErrors = validateBusinessPolicy(policy);
    if (ruleErrors.length) errors.push(...ruleErrors.map((error) => `Policy ${index + 1}: ${error}`));
    if (typeof policy === "object" && policy !== null && "id" in policy && typeof policy.id === "string") {
      if (ids.has(policy.id)) errors.push(`Policy ${index + 1}: policy ID “${policy.id}” is duplicated.`);
      ids.add(policy.id);
    }
  });
  return errors;
}

export function saveBusinessPolicy(
  policies: WorkflowBusinessPolicy[],
  policy: WorkflowBusinessPolicy,
  editingId?: string,
): PolicyUpdateResult {
  const errors = validateBusinessPolicy(policy);
  const existing = editingId ? policies.find((item) => item.id === editingId) : undefined;
  if (editingId && !existing) errors.push("The policy being edited no longer exists. Reload the workflow before saving.");
  if (editingId && policy.id !== editingId) errors.push("A policy ID cannot be changed while editing.");
  if (!editingId && policies.some((item) => item.id === policy.id)) errors.push(`Policy ID “${policy.id}” is already in use.`);
  if (errors.length) return { policies, errors };
  return {
    policies: editingId
      ? policies.map((item) => item.id === editingId ? { ...policy } : item)
      : [...policies, { ...policy }],
    errors: [],
  };
}

export function deleteBusinessPolicy(policies: WorkflowBusinessPolicy[], id: string): WorkflowBusinessPolicy[] {
  return policies.filter((policy) => policy.id !== id);
}

export function setBusinessPolicyEnabled(policies: WorkflowBusinessPolicy[], id: string, enabled: boolean): WorkflowBusinessPolicy[] {
  return policies.map((policy) => policy.id === id ? { ...policy, enabled } : policy);
}
