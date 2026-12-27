import type { FanoutPlan, FanoutTask } from "./fanout-types";

export const MAX_TASKS = 8;
export const MAX_QUESTIONS = 5;

export interface PlanValidation {
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function slugify(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 40);
  return slug.length === 0 ? "fanout" : slug;
}

function taskById(plan: FanoutPlan, id: string): FanoutTask | undefined {
  return plan.tasks.find((task) => task.id === id);
}

function isAncestor(plan: FanoutPlan, ancestor: string, task: string): boolean {
  const seen = new Set<string>();
  const queue = [...(taskById(plan, task)?.dependsOn ?? [])];
  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined) {
      continue;
    }
    if (current === ancestor) {
      return true;
    }
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    queue.push(...(taskById(plan, current)?.dependsOn ?? []));
  }
  return false;
}

/** Two tasks can run at the same time when neither depends on the other. */
export function canRunConcurrently(
  plan: FanoutPlan,
  left: FanoutTask,
  right: FanoutTask,
): boolean {
  return (
    !isAncestor(plan, left.id, right.id) &&
    !isAncestor(plan, right.id, left.id)
  );
}

function globPrefix(glob: string): string {
  const normalized = glob.replace(/\\/gu, "/").replace(/^\.\//u, "");
  const wildcard = normalized.search(/[*?]/u);
  return wildcard < 0 ? normalized : normalized.slice(0, wildcard).replace(/\/+$/u, "");
}

/** Conservative overlap test: exact matches and shared concrete prefixes. */
export function scopeOverlaps(left: readonly string[], right: readonly string[]): boolean {
  for (const a of left) {
    for (const b of right) {
      if (a === b) {
        return true;
      }
      const prefixA = globPrefix(a);
      const prefixB = globPrefix(b);
      if (prefixA.length === 0 || prefixB.length === 0) {
        return true;
      }
      if (
        prefixA === prefixB ||
        prefixA.startsWith(`${prefixB}/`) ||
        prefixB.startsWith(`${prefixA}/`)
      ) {
        return true;
      }
    }
  }
  return false;
}

export function validateFanoutPlan(plan: FanoutPlan): PlanValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const ids = new Set<string>();
  const roles = new Set<string>();

  for (const task of plan.tasks) {
    if (ids.has(task.id)) {
      errors.push(`Duplicate task id ${task.id}.`);
    }
    ids.add(task.id);
    if (roles.has(task.role)) {
      errors.push(`Duplicate role ${task.role}.`);
    }
    roles.add(task.role);
  }

  const leads = plan.tasks.filter((task) => task.lead);
  if (leads.length !== 1) {
    errors.push("The plan needs exactly one LEAD integration task.");
  }
  const last = plan.tasks[plan.tasks.length - 1];
  if (last === undefined || !last.lead) {
    errors.push("The LEAD integration task must be last.");
  }

  const byId = new Map(plan.tasks.map((task) => [task.id, task]));
  for (const task of plan.tasks) {
    for (const dependency of task.dependsOn) {
      if (dependency === task.id) {
        errors.push(`${task.role} depends on itself.`);
      } else if (!byId.has(dependency)) {
        errors.push(`${task.role} depends on a missing task.`);
      }
    }
  }

  const visiting = new Set<string>();
  const stack: string[] = [];
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) {
      const start = stack.indexOf(id);
      const roles = (start < 0 ? [id] : stack.slice(start))
        .map((entry) => byId.get(entry)?.role ?? entry)
        .filter((role): role is string => role !== undefined);
      errors.push(
        roles.length === 2
          ? `${roles[0] ?? "Tasks"} and ${roles[1] ?? "another task"} depend on each other.`
          : `Dependency cycle: ${roles.join(" → ")}.`,
      );
      return;
    }
    if (visited.has(id)) {
      return;
    }
    visiting.add(id);
    stack.push(id);
    for (const dependency of byId.get(id)?.dependsOn ?? []) {
      if (byId.has(dependency)) {
        visit(dependency);
      }
    }
    stack.pop();
    visiting.delete(id);
    visited.add(id);
  };
  for (const task of plan.tasks) {
    visit(task.id);
  }

  if (plan.tasks.length > MAX_TASKS + 1) {
    warnings.push("More than eight sub-agents is costly to coordinate.");
  }
  if (plan.maxParallel < 1 || plan.maxParallel > 8) {
    errors.push("Maximum parallel must be between 1 and 8.");
  }

  for (const left of plan.tasks) {
    if (left.lead) {
      continue;
    }
    for (const right of plan.tasks) {
      if (right === left || right.lead || left.id >= right.id) {
        continue;
      }
      if (
        canRunConcurrently(plan, left, right) &&
        left.scope.length > 0 &&
        right.scope.length > 0 &&
        scopeOverlaps(left.scope, right.scope)
      ) {
        warnings.push(
          `${left.role} and ${right.role} can run together and have overlapping file scopes.`,
        );
      }
    }
  }

  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}
