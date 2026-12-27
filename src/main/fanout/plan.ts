import type {
  FanoutPlan,
  FanoutQuestion,
  FanoutQuestionOption,
  FanoutTask,
  FanoutTaskAutonomy,
} from "../../shared/fanout-types";
import { MAX_QUESTIONS, MAX_TASKS, slugify } from "../../shared/fanout-plan";

export { slugify, validateFanoutPlan } from "../../shared/fanout-plan";

/** The lead prompt is marked so the fake engine can answer it deterministically. */
export const FANOUT_PLAN_MARKER = "[[GRIPHOOK_FANOUT_PLAN]]";

export interface ParsedLeadPlan {
  readonly summary: string;
  readonly targetBranch: string;
  readonly maxParallel: number;
  readonly questions: readonly FanoutQuestion[];
  readonly tasks: readonly FanoutTask[];
}

const AUTONOMY = new Set<FanoutTaskAutonomy>(["low", "medium", "high"]);

const FAKE_LEAD_PLAN_JSON = `{
  "summary": "I inspected the relevant parts of the repository and split the work into three tracks followed by an integration pass.",
  "targetBranch": "feat/fanout-plan",
  "maxParallel": 2,
  "questions": [
    {
      "question": "When the existing behaviour is ambiguous, what should the sub-agents do?",
      "options": [
        "Ask before changing it",
        "Prefer the existing pattern and note the choice",
        "Choose the safest option"
      ],
      "default": "Prefer the existing pattern and note the choice"
    },
    {
      "question": "How much verification should the integration run?",
      "options": ["Typecheck and tests", "Full lint, typecheck and tests"],
      "default": "Typecheck and tests"
    }
  ],
  "tasks": [
    {
      "key": "W1",
      "title": "Inspect and design",
      "description": "Read the relevant code and write down the approach before editing.",
      "brief": "Inspect the files named in the goal, identify the interfaces involved, and write a short implementation plan. Do not edit files yet.",
      "scope": ["src/**"],
      "model": null,
      "autonomy": "medium",
      "dependsOn": [],
      "estimate": "~8 min",
      "doneWhen": "The approach and the affected interfaces are written down."
    },
    {
      "key": "W2",
      "title": "Implement the core change",
      "description": "Make the main code change inside the agreed file scope.",
      "brief": "Implement the core change using the approach from W1. Keep the edit inside the listed scope and run the closest existing test.",
      "scope": ["src/**"],
      "model": null,
      "autonomy": "medium",
      "dependsOn": ["W1"],
      "estimate": "~14 min",
      "doneWhen": "The change is implemented and the relevant tests pass."
    },
    {
      "key": "W3",
      "title": "Update docs and tests",
      "description": "Cover the new behaviour with tests and update the user-facing docs.",
      "brief": "Add focused tests for the new behaviour and update the project documentation. Do not change unrelated code.",
      "scope": ["tests/**", "docs/**"],
      "model": null,
      "autonomy": "medium",
      "dependsOn": ["W2"],
      "estimate": "~10 min",
      "doneWhen": "Tests cover the change and the docs describe it."
    }
  ]
}`;

export function buildPlanningPrompt(
  goal: string,
  directory: string,
  context?: string | null,
): string {
  const carried =
    context === undefined || context === null || context.trim().length === 0
      ? ""
      : `\nThe developer continued this fanout from a conversation. Treat it as context:\n${context.trim()}\n`;
  return `${FANOUT_PLAN_MARKER}
You are the lead engineer for a multi-agent Fanout. The developer wants:
${goal}

Repository: ${directory}
${carried}

Inspect the repository using READ-ONLY tools. Do not edit files, do not run commands that write, and do not ask the developer questions through the question tool. Put every clarifying question in the JSON instead.

Return ONLY a fenced json block with this shape:
{
  "summary": "one short paragraph for the developer",
  "targetBranch": "feat/<short-slug>",
  "maxParallel": 1-8,
  "questions": [
    { "question": "...", "options": ["..."], "default": "..." }
  ],
  "tasks": [
    {
      "key": "W1",
      "title": "...",
      "description": "one sentence",
      "brief": "instructions for the sub-agent",
      "scope": ["src/**"],
      "model": null,
      "autonomy": "low" | "medium" | "high",
      "dependsOn": ["W1"],
      "estimate": "~8 min",
      "doneWhen": "testable definition of done"
    }
  ]
}

Rules:
- 1 to ${String(MAX_TASKS)} tasks. Do not include the LEAD integration task; the app adds it last.
- dependsOn contains keys of earlier tasks only.
- Scope globs are project-relative. Reads are unrestricted at run time.
- Ask at most ${String(MAX_QUESTIONS)} questions that genuinely change the plan.
- Do not put anything outside the json block.`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function extractJson(text: string): string {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/iu.exec(text);
  if (fenced?.[1] !== undefined) {
    return fenced[1].trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("the lead did not return a JSON object");
  }
  return text.slice(start, end + 1);
}

function optionList(value: unknown): readonly FanoutQuestionOption[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const options: FanoutQuestionOption[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim().length > 0) {
      options.push({ label: entry.trim(), recommended: false });
    } else if (isRecord(entry)) {
      const label = stringValue(entry["label"]);
      if (label !== null) {
        options.push({ label, recommended: entry["recommended"] === true });
      }
    }
  }
  return options.slice(0, 6);
}

function parseQuestions(value: unknown): readonly FanoutQuestion[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const questions: FanoutQuestion[] = [];
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      continue;
    }
    const question = stringValue(entry["question"]);
    if (question === null) {
      continue;
    }
    const options = optionList(entry["options"]);
    const fallback = stringValue(entry["default"]);
    const recommended = options.find((option) => option.recommended)?.label ?? null;
    questions.push({
      id: `question-${String(index + 1)}`,
      question,
      options,
      defaultAnswer: fallback ?? recommended ?? options[0]?.label ?? null,
      answer: null,
    });
    if (questions.length >= MAX_QUESTIONS) {
      break;
    }
  }
  return questions;
}

function parseTasks(value: unknown): readonly FanoutTask[] {
  if (!Array.isArray(value)) {
    throw new Error("the lead returned no tasks");
  }

  const inputs = value
    .filter(isRecord)
    .filter((entry) => {
      const role = stringValue(entry["role"])?.toUpperCase();
      const key = stringValue(entry["key"])?.toUpperCase();
      return role !== "LEAD" && key !== "LEAD" && entry["lead"] !== true;
    })
    .slice(0, MAX_TASKS);
  if (inputs.length === 0) {
    throw new Error("the lead returned no tasks");
  }

  const keyed = inputs.map((entry, index) => {
    const key = stringValue(entry["key"]) ?? `W${String(index + 1)}`;
    const autonomy =
      typeof entry["autonomy"] === "string" && AUTONOMY.has(entry["autonomy"] as FanoutTaskAutonomy)
        ? (entry["autonomy"] as FanoutTaskAutonomy)
        : "medium";
    const model = stringValue(entry["model"]);
    return {
      key,
      entry,
      autonomy,
      model,
    };
  });

  const byKey = new Map(keyed.map((item) => [item.key, item]));
  const idFor = (key: string): string => `fanout-task-${slugify(key)}`;

  return keyed.map(({ key, entry, autonomy, model }, index) => {
    const dependsOn = stringList(entry["dependsOn"])
      .map((dependency) => byKey.get(dependency))
      .filter((item): item is (typeof keyed)[number] => item !== undefined)
      .map((item) => idFor(item.key));
    return {
      id: idFor(key),
      role: `W${String(index + 1)}`,
      title: stringValue(entry["title"]) ?? `Task ${String(index + 1)}`,
      description: stringValue(entry["description"]) ?? "",
      brief: stringValue(entry["brief"]) ?? "",
      scope: stringList(entry["scope"]),
      model,
      autonomy,
      dependsOn,
      estimate: stringValue(entry["estimate"]) ?? "est. unknown",
      doneWhen: stringValue(entry["doneWhen"]) ?? "",
      edited: false,
      changed: false,
      lead: false,
    } satisfies FanoutTask;
  });
}

export function addLeadTask(tasks: readonly FanoutTask[]): readonly FanoutTask[] {
  const subagents = tasks.filter((task) => !task.lead);
  const leadId = "fanout-task-lead";
  const lead: FanoutTask = {
    id: leadId,
    role: "LEAD",
    title: "Integrate and verify",
    description: "Merge the task branches, resolve overlaps and run verification.",
    brief:
      "Merge the finished task branches into fo/integration in dependency order, fix glue and docs, then run the project checks.",
    scope: [],
    model: null,
    autonomy: "high",
    dependsOn: subagents.map((task) => task.id),
    estimate: "~6 min",
    doneWhen: "Every task is merged and every verification check passes.",
    edited: false,
    changed: false,
    lead: true,
  };
  return [...subagents, lead];
}

export function planFromLead(text: string, goal: string): ParsedLeadPlan {
  const parsed = JSON.parse(extractJson(text)) as unknown;
  if (!isRecord(parsed)) {
    throw new Error("the lead plan is not an object");
  }

  const tasks = addLeadTask(parseTasks(parsed["tasks"]));
  const branch =
    stringValue(parsed["targetBranch"]) ?? `feat/${slugify(goal)}`;
  const parallel =
    typeof parsed["maxParallel"] === "number" && Number.isFinite(parsed["maxParallel"])
      ? Math.min(8, Math.max(1, Math.round(parsed["maxParallel"])))
      : 3;

  return {
    summary:
      stringValue(parsed["summary"]) ??
      "The lead drafted a plan for the requested work.",
    targetBranch: branch,
    maxParallel: parallel,
    questions: parseQuestions(parsed["questions"]),
    tasks,
  };
}

export function fakeLeadPlanText(): string {
  return `\`\`\`json\n${FAKE_LEAD_PLAN_JSON}\n\`\`\``;
}

export function localLeadPlan(goal: string): ParsedLeadPlan {
  return planFromLead(fakeLeadPlanText(), goal);
}

export function planFromParsed(parsed: ParsedLeadPlan): FanoutPlan {
  return {
    draft: 1,
    summary: parsed.summary,
    targetBranch: parsed.targetBranch,
    maxParallel: parsed.maxParallel,
    budgetTokens: null,
    tasks: parsed.tasks,
    questions: parsed.questions,
  };
}
