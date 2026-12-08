import type { WorkflowActionType } from "../workflows";

export type ValidationSeverity = "error" | "warning" | "info";
export type ValidationCategory = "structural" | "required_inputs" | "roles" | "business_policy" | "approvals" | "dependencies";
export type WorkflowReadiness = "blocked" | "needs_attention" | "ready_for_review";

export interface ValidationFinding {
  id: string;
  ruleId: string;
  severity: ValidationSeverity;
  category: ValidationCategory;
  title: string;
  explanation: string;
  reason: string;
  relatedStepIds: string[];
  fieldPath?: string;
  blocksReadiness: boolean;
}

export interface ApprovalRequirement {
  id: string;
  kind: "required" | "recommended";
  source: "workflow_setting" | "configured_policy" | "default_safety" | "instruction";
  title: string;
  reason: string;
  relatedStepIds: string[];
  configured: boolean;
  policyId?: string;
  approvalStepId?: string;
}

export interface ThresholdBusinessRule {
  id: string;
  name: string;
  description: string;
  actionType: Exclude<WorkflowActionType, "generic_action">;
  inputKey: string;
  operator: "greater_than" | "greater_than_or_equal";
  threshold?: number;
  outcome: "require_approval" | "block";
  /** Absent means enabled for older callers; saved UI policies always store a value. */
  enabled?: boolean;
}

export interface ValidationPolicy {
  requiredRoleActions: readonly WorkflowActionType[];
  recommendedApprovalActions: readonly WorkflowActionType[];
  businessRules: readonly ThresholdBusinessRule[];
}

export interface ValidationResult {
  status: WorkflowReadiness;
  errorCount: number;
  warningCount: number;
  informationCount: number;
  findings: ValidationFinding[];
  stepsRequiringAttention: Array<{ stepId: string; findingIds: string[] }>;
  approvalRequirements: ApprovalRequirement[];
}
