import type {
  FanoutPlan,
  FanoutQuestion,
  FanoutTask,
  FanoutTaskAutonomy,
} from "../shared/fanout-types";
import { validateFanoutPlan } from "../shared/fanout-plan";
import type { PlanValidation } from "../shared/fanout-plan";

export interface FanoutStats {
  readonly tasks: number;
  readonly subAgents: number;
  readonly maxParallel: number;
  readonly estimate: string;
  readonly unanswered: number;
}

export interface FanoutTaskPatch {
  readonly title?: string;
  readonly description?: string;
  readonly brief?: string;
  readonly scope?: readonly string[];
  readonly model?: string | null;
  readonly autonomy?: FanoutTaskAutonomy;
  readonly dependsOn?: readonly string[];
  readonly estimate?: string;
  readonly doneWhen?: string;
}

function cloneTask(task: FanoutTask): FanoutTask {
  return {
    ...task,
    scope: [...task.scope],
    dependsOn: [...task.dependsOn],
    edited: task.edited,
    changed: task.changed,
  };
}

function cloneQuestion(question: FanoutQuestion): FanoutQuestion {
  return {
    ...question,
    options: question.options.map((option) => ({ ...option })),
  };
}

export function clonePlan(plan: FanoutPlan): FanoutPlan {
  return {
    ...plan,
    tasks: plan.tasks.map(cloneTask),
    questions: plan.questions.map(cloneQuestion),
  };
}

function renumber(tasks: readonly FanoutTask[]): readonly FanoutTask[] {
  let worker = 0;
  return tasks.map((task) =>
    task.lead
      ? { ...task, role: "LEAD" }
      : { ...task, role: `W${String(++worker)}` },
  );
}

export function blankTask(plan: FanoutPlan): FanoutTask {
  const workers = plan.tasks.filter((task) => !task.lead).length;
  return {
    id: `task-${crypto.randomUUID()}`,
    role: `W${String(workers + 1)}`,
    title: "New task",
    description: "",
    brief: "",
    scope: [],
    model: null,
    autonomy: "medium",
    dependsOn: [],
    estimate: "est. unknown",
    doneWhen: "",
    edited: true,
    changed: false,
    lead: false,
  };
}

export function addTask(plan: FanoutPlan): FanoutPlan {
  const task = blankTask(plan);
  const leadIndex = plan.tasks.findIndex((entry) => entry.lead);
  const tasks =
    leadIndex < 0
      ? [...plan.tasks, task]
      : [...plan.tasks.slice(0, leadIndex), task, ...plan.tasks.slice(leadIndex)];
  return {
    ...plan,
    tasks: renumber(
      tasks.map((entry) =>
        entry.lead
          ? { ...entry, dependsOn: [...new Set([...entry.dependsOn, task.id])] }
          : entry,
      ),
    ),
  };
}

/** Remove a task and every task that depends on it, directly or transitively. */
export function removeTaskAndDependants(plan: FanoutPlan, id: string): FanoutPlan {
  const target = plan.tasks.find((task) => task.id === id);
  if (target === undefined || target.lead) {
    return plan;
  }
  const doomed = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const task of plan.tasks) {
      if (task.lead || doomed.has(task.id)) {
        continue;
      }
      if (task.dependsOn.some((dependency) => doomed.has(dependency))) {
        doomed.add(task.id);
        changed = true;
      }
    }
  }
  const tasks = plan.tasks
    .filter((task) => !doomed.has(task.id))
    .map((task) => {
      const dependsOn = task.dependsOn.filter((dependency) => !doomed.has(dependency));
      return dependsOn.length === task.dependsOn.length
        ? task
        : { ...cloneTask(task), dependsOn };
    });
  return { ...plan, tasks: renumber(tasks) };
}

export function updateTask(
  plan: FanoutPlan,
  id: string,
  patch: FanoutTaskPatch,
): FanoutPlan {
  const tasks = plan.tasks.map((task) =>
    task.id === id
      ? {
          ...cloneTask(task),
          ...patch,
          ...(patch.scope === undefined ? {} : { scope: [...patch.scope] }),
          ...(patch.dependsOn === undefined ? {} : { dependsOn: [...patch.dependsOn] }),
          edited: true,
          changed: false,
        }
      : task,
  );
  return { ...plan, tasks };
}

export function removeTask(plan: FanoutPlan, id: string): FanoutPlan {
  const target = plan.tasks.find((task) => task.id === id);
  if (target === undefined || target.lead) {
    return plan;
  }
  const tasks = plan.tasks
    .filter((task) => task.id !== id)
    .map((task) =>
      task.dependsOn.includes(id)
        ? { ...cloneTask(task), dependsOn: task.dependsOn.filter((entry) => entry !== id) }
        : task,
    );
  return { ...plan, tasks: renumber(tasks) };
}

export function moveTask(plan: FanoutPlan, id: string, delta: number): FanoutPlan {
  const index = plan.tasks.findIndex((task) => task.id === id);
  const target = plan.tasks[index];
  if (index < 0 || target === undefined || target.lead) {
    return plan;
  }
  const workers = plan.tasks.filter((task) => !task.lead);
  const workerIndex = workers.findIndex((task) => task.id === id);
  const nextIndex = workerIndex + delta;
  if (nextIndex < 0 || nextIndex >= workers.length) {
    return plan;
  }
  const reordered = [...workers];
  const [moved] = reordered.splice(workerIndex, 1);
  if (moved === undefined) {
    return plan;
  }
  reordered.splice(nextIndex, 0, moved);
  const lead = plan.tasks.find((task) => task.lead);
  return { ...plan, tasks: renumber(lead === undefined ? reordered : [...reordered, lead]) };
}

export function splitTask(plan: FanoutPlan, id: string): FanoutPlan {
  const index = plan.tasks.findIndex((task) => task.id === id);
  const original = plan.tasks[index];
  if (original === undefined || original.lead) {
    return plan;
  }

  const partTwo: FanoutTask = {
    ...cloneTask(original),
    id: `task-${crypto.randomUUID()}`,
    title: `${original.title} (part 2)`,
    description: original.description,
    dependsOn: [original.id],
    edited: true,
    changed: false,
  };
  const partOne: FanoutTask = {
    ...cloneTask(original),
    title: `${original.title} (part 1)`,
    edited: true,
    changed: false,
  };

  const tasks = plan.tasks.map((task) => {
    if (task.id === original.id) {
      return partOne;
    }
    if (task.lead) {
      // The lead waits for both halves, while ordinary dependants wait for
      // the completing half.
      return {
        ...cloneTask(task),
        dependsOn: [...new Set([...task.dependsOn, partOne.id, partTwo.id])],
      };
    }
    if (task.dependsOn.includes(original.id)) {
      return {
        ...cloneTask(task),
        dependsOn: task.dependsOn.map((dependency) =>
          dependency === original.id ? partTwo.id : dependency,
        ),
      };
    }
    return task;
  });
  const lead = tasks.find((task) => task.lead);
  const workers = tasks.filter((task) => !task.lead);
  const partOneIndex = workers.findIndex((task) => task.id === partOne.id);
  workers.splice(partOneIndex + 1, 0, partTwo);
  return { ...plan, tasks: renumber(lead === undefined ? workers : [...workers, lead]) };
}

function dependsOnTask(plan: FanoutPlan, id: string, ancestor: string): boolean {
  const seen = new Set<string>();
  const queue = [...(plan.tasks.find((task) => task.id === id)?.dependsOn ?? [])];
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
    queue.push(...(plan.tasks.find((task) => task.id === current)?.dependsOn ?? []));
  }
  return false;
}

/** Combine two tasks; the earlier one keeps its position and role tag. */
export function mergeTasks(plan: FanoutPlan, leftId: string, rightId: string): FanoutPlan {
  const leftIndex = plan.tasks.findIndex((task) => task.id === leftId);
  const rightIndex = plan.tasks.findIndex((task) => task.id === rightId);
  const left = plan.tasks[leftIndex];
  const right = plan.tasks[rightIndex];
  if (
    left === undefined ||
    right === undefined ||
    left.id === right.id ||
    left.lead ||
    right.lead
  ) {
    return plan;
  }
  const keep = leftIndex < rightIndex ? left : right;
  const drop = leftIndex < rightIndex ? right : left;

  const merged: FanoutTask = {
    ...cloneTask(keep),
    title: keep.title === drop.title ? keep.title : `${keep.title} + ${drop.title}`,
    description: [keep.description, drop.description].filter(Boolean).join("\n\n"),
    brief: [keep.brief, drop.brief].filter(Boolean).join("\n\n"),
    scope: [...new Set([...keep.scope, ...drop.scope])],
    dependsOn: [...new Set([...keep.dependsOn, ...drop.dependsOn])].filter(
      (dependency) =>
        dependency !== drop.id &&
        dependency !== keep.id &&
        // A dependency of the dropped task may already wait on the kept task;
        // keeping it would make the merged task depend on itself.
        !dependsOnTask(plan, dependency, keep.id),
    ),
    estimate: keep.estimate,
    doneWhen: [keep.doneWhen, drop.doneWhen].filter(Boolean).join(" · "),
    edited: true,
    changed: false,
  };

  const lead = plan.tasks.find((task) => task.lead);
  const nextLead =
    lead === undefined
      ? undefined
      : {
          ...cloneTask(lead),
          dependsOn: [
            ...new Set(
              lead.dependsOn.map((dependency) =>
                dependency === drop.id ? keep.id : dependency,
              ),
            ),
          ],
        };
  const workers = plan.tasks
    .filter((task) => !task.lead && task.id !== drop.id)
    .map((task) => {
      if (task.id === keep.id) {
        return merged;
      }
      if (task.dependsOn.includes(drop.id)) {
        return {
          ...cloneTask(task),
          dependsOn: task.dependsOn.map((dependency) =>
            dependency === drop.id ? keep.id : dependency,
          ),
        };
      }
      return task;
    });

  return {
    ...plan,
    tasks: renumber(nextLead === undefined ? workers : [...workers, nextLead]),
  };
}

export function mergeTaskWithNext(plan: FanoutPlan, id: string): FanoutPlan {
  const index = plan.tasks.findIndex((task) => task.id === id);
  const nextTask = plan.tasks.slice(index + 1).find((task) => !task.lead);
  if (index < 0 || nextTask === undefined) {
    return plan;
  }
  return mergeTasks(plan, id, nextTask.id);
}

export function answerQuestion(
  plan: FanoutPlan,
  questionId: string,
  answer: string,
): FanoutPlan {
  const next = answer.trim();
  if (next.length === 0) {
    return plan;
  }
  return {
    ...plan,
    draft: plan.draft + 1,
    questions: plan.questions.map((question) =>
      question.id === questionId ? { ...cloneQuestion(question), answer: next } : question,
    ),
  };
}

function estimateMinutes(task: FanoutTask): number {
  const match = /(\d+(?:\.\d+)?)\s*(h|hr|hour|hours|m|min|mins|minute|minutes)/iu.exec(
    task.estimate,
  );
  if (match === null) {
    return 0;
  }
  const value = Number(match[1]);
  if (!Number.isFinite(value)) {
    return 0;
  }
  return /^h/iu.test(match[2] ?? "") ? value * 60 : value;
}

export function formatEstimate(minutes: number): string {
  if (minutes <= 0) {
    return "est. unknown";
  }
  const rounded = Math.round(minutes);
  if (rounded < 60) {
    return `~${String(rounded)} min`;
  }
  const hours = Math.floor(rounded / 60);
  const rest = rounded % 60;
  return rest === 0
    ? `~${String(hours)} h`
    : `~${String(hours)} h ${String(rest)} min`;
}

export function planStats(plan: FanoutPlan): FanoutStats {
  const workers = plan.tasks.filter((task) => !task.lead);
  const lead = plan.tasks.find((task) => task.lead);
  const work = workers.reduce((total, task) => total + estimateMinutes(task), 0);
  const parallel = Math.max(1, Math.min(8, plan.maxParallel));
  const minutes = Math.ceil(work / parallel) + (lead === undefined ? 0 : estimateMinutes(lead));
  return {
    tasks: plan.tasks.length,
    subAgents: workers.length,
    maxParallel: parallel,
    estimate: formatEstimate(minutes),
    unanswered: plan.questions.filter((question) => question.answer === null).length,
  };
}

export function planValidation(plan: FanoutPlan): PlanValidation {
  return validateFanoutPlan(plan);
}
