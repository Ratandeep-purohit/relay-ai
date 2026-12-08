import type { WorkflowPlan, WorkflowStep } from "./workflows";

export interface DependencyResult {
  valid: boolean;
  errors: string[];
}

export interface ExecutionOrderResult extends DependencyResult {
  steps: WorkflowStep[];
}

export function removeWorkflowStep(steps: WorkflowStep[], stepId: string): WorkflowStep[] {
  return steps.filter((step) => step.id !== stepId).map((step, index) => ({
    ...step,
    order: index + 1,
    dependsOn: (step.dependsOn ?? []).filter((dependencyId) => dependencyId !== stepId),
  }));
}

export function deleteWorkflowStep(plan: WorkflowPlan, stepId: string): WorkflowPlan {
  const steps = removeWorkflowStep(plan.steps, stepId);
  const remainingStepIds = new Set(steps.map((step) => step.id));
  if (!plan.planning) return { ...plan, steps };

  return {
    ...plan,
    steps,
    planning: {
      ...plan.planning,
      clarifications: plan.planning.clarifications
        .map((item) => ({
          ...item,
          relatedStepIds: item.relatedStepIds.filter((id) => id !== stepId && remainingStepIds.has(id)),
        }))
        .filter((item) => item.relatedStepIds.length > 0),
    },
  };
}

export function validateDependencyGraph(steps: WorkflowStep[]): DependencyResult {
  const errors: string[] = [];
  const stepIds = new Set(steps.map((step) => step.id));
  const adjacency = new Map(steps.map((step) => [step.id, step.dependsOn ?? []]));

  for (const step of steps) {
    const seen = new Set<string>();
    for (const dependencyId of step.dependsOn ?? []) {
      if (dependencyId === step.id) errors.push(`Step “${step.name}” cannot depend on itself.`);
      else if (!stepIds.has(dependencyId)) errors.push(`Step “${step.name}” references a missing dependency.`);
      else if (seen.has(dependencyId)) errors.push(`Step “${step.name}” lists the same dependency more than once.`);
      seen.add(dependencyId);
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(stepId: string): void {
    if (visiting.has(stepId)) {
      errors.push("Workflow dependencies contain a circular reference.");
      return;
    }
    if (visited.has(stepId)) return;
    visiting.add(stepId);
    for (const dependencyId of adjacency.get(stepId) ?? []) {
      if (stepIds.has(dependencyId)) visit(dependencyId);
    }
    visiting.delete(stepId);
    visited.add(stepId);
  }
  for (const step of steps) visit(step.id);

  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

export function resolveExecutionOrder(steps: WorkflowStep[]): ExecutionOrderResult {
  const dependencyValidation = validateDependencyGraph(steps);
  if (!dependencyValidation.valid) return { ...dependencyValidation, steps };

  const indexById = new Map(steps.map((step, index) => [step.id, index]));
  const remainingDependencies = new Map(steps.map((step) => [step.id, (step.dependsOn ?? []).length]));
  const dependents = new Map(steps.map((step) => [step.id, [] as string[]]));
  for (const step of steps) {
    for (const dependencyId of step.dependsOn ?? []) dependents.get(dependencyId)?.push(step.id);
  }

  const ready = steps.filter((step) => remainingDependencies.get(step.id) === 0);
  const ordered: WorkflowStep[] = [];
  const sortReady = () => ready.sort((left, right) => left.order - right.order || (indexById.get(left.id) ?? 0) - (indexById.get(right.id) ?? 0));

  while (ready.length) {
    sortReady();
    const step = ready.shift();
    if (!step) break;
    ordered.push(step);
    for (const dependentId of dependents.get(step.id) ?? []) {
      const count = (remainingDependencies.get(dependentId) ?? 1) - 1;
      remainingDependencies.set(dependentId, count);
      if (count === 0) {
        const dependent = steps.find((candidate) => candidate.id === dependentId);
        if (dependent) ready.push(dependent);
      }
    }
  }

  if (ordered.length !== steps.length) return { valid: false, errors: ["Workflow dependencies contain a circular reference."], steps };
  return { valid: true, errors: [], steps: ordered.map((step, index) => ({ ...step, order: index + 1 })) };
}
