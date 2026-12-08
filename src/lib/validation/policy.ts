import type { ValidationPolicy } from "./types";

/** No company thresholds are assumed. Record updates receive only a default review recommendation. */
export const DEFAULT_VALIDATION_POLICY: ValidationPolicy = {
  requiredRoleActions: ["assign_owner", "request_approval"],
  recommendedApprovalActions: ["update_record"],
  businessRules: [],
};
