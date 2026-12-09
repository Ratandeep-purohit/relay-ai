import type { WorkflowActionType, WorkflowStep } from "../workflows";

export interface SimulationAdapter {
  simulate(step: WorkflowStep): { output: string } | { error: { message: string; retryable: boolean } };
}

/** All built-in adapters are pure local descriptions. None call tools or external systems. */
const supported: Exclude<WorkflowActionType, "generic_action">[] = [
  "capture_information", "extract_data", "create_task", "assign_owner", "request_approval",
  "send_notification", "schedule_follow_up", "update_record",
];

export const LOCAL_SIMULATION_ADAPTERS: Readonly<Record<string, SimulationAdapter>> = Object.freeze(
  Object.fromEntries(supported.map((actionType) => [actionType, {
    simulate: (step: WorkflowStep) => ({
      output: `Simulated ${actionType.replaceAll("_", " ")} for “${step.name}”. Expected result: ${step.expectedOutput}. No external action was performed.`,
    }),
  } satisfies SimulationAdapter])),
);

export function getSimulationAdapter(actionType: WorkflowActionType, overrides?: Readonly<Record<string, SimulationAdapter>>): SimulationAdapter | undefined {
  if (actionType === "generic_action") return undefined;
  return overrides?.[actionType] ?? LOCAL_SIMULATION_ADAPTERS[actionType];
}
