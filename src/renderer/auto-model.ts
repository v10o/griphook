/**
 * Automatic model choice.
 *
 * The engine runs one model per turn and does not pick one by task. Automatic
 * mode keeps two models chosen by the user, a light one and a strong one, and
 * picks between them for each new turn from the work the prompt asks for.
 * The rules read the prompt's own words, so they are cheap and run before the
 * prompt is sent, with no extra model call.
 */
import type { EngineModel } from "../shared/engine-types";

/** Model reference shown in the picker while a chat is in automatic mode. */
export const AUTOMATIC_MODEL = "auto";

export type Workload = "light" | "strong";

export type ModelRole = Workload;

export interface AutoModelChoice {
  readonly light: string | null;
  readonly strong: string | null;
}

/** What one prompt asks for, as far as the rules can tell. */
export interface WorkloadInput {
  readonly text: string;
  /** Files attached to the prompt. */
  readonly files: readonly string[];
  /** Tokens the chat already uses, when the app knows it. */
  readonly usedTokens: number | null;
  /** Context window of the light model, when it is chosen. */
  readonly lightContextLimit: number | null;
}

/** Prompts longer than this read as a brief, not a question. */
const LONG_PROMPT_CHARS = 600;
/** A light model is the wrong choice once its window is this full. */
const CROWDED_CONTEXT = 0.6;

// Asking for an explanation, a review or a plan.
const ANALYSIS_START =
  /^(?:what|why|how|which|when|where|who|whom|whose|is|are|am|was|were|can|could|should|would|will|does|do|did|has|have|had|explain|describe|summarise|summarize|compare|contrast|review|analyse|analyze|plan|outline|list|show|tell|suggest|check|find|look|read|walk|walk me through|give me an? (?:overview|explanation|summary)|what's|what’s|where's|where’s|how's|how’s)\b/iu;

// Same words as `ACTION_WORD`, anywhere in the prompt.
const ACTION_WORD_SOURCE =
  /\b(?:implement|build|create|add|write|fix|refactor|migrate|remove|delete|replace|convert|rename|update|upgrade|change|modify|edit|generate|scaffold|install|run|test|introduce|extract|split|merge|bump|rewrite|restructure|apply)\b/iu;

// Asking for a change to the code.
const ACTION_WORD =
  /^(?:implement|build|create|add|write|make|fix|refactor|migrate|remove|delete|replace|convert|move|rename|update|upgrade|change|modify|edit|generate|scaffold|setup|set up|install|run|test|introduce|extract|split|merge|bump|port|rewrite|restructure|apply|clean up|fix up|finish|complete|continue|start|begin|write)\b/iu;

// Words before the request that say nothing about the work.
const LEAD_IN =
  /^(?:(?:please|pls|hi|hello|hey|okay|ok|yes|no|thanks|thank you|sure|now|then|also|so|first|next|and|but|well|um|note|note:|todo|task|request|prompt|q|a)[\s,:.!-]*|(?:can you|could you|would you|will you|can we|could we|would we|do you|did you|help me|i want you to|i need you to|i want you|i need you|i'd like you to|i would like you to|i want|i need|i'd like|i would like|let's|lets|let us|go ahead and|you should|you can|you may|would you please|kindly|try to|try|attempt to|remember to|make sure to|be sure to)[\s,:.!-]*)/iu;

// A change asked for after an explanation or review.
const CHANGE_AFTER_ANALYSIS =
  /\b(?:then|and also|after that|afterwards|and then|followed by)\b[^.!?]*\b(?:implement|build|create|add|write|make|fix|refactor|migrate|remove|delete|replace|convert|rename|update|upgrade|change|modify|edit|generate|apply)\b/iu;

// An analysis request that says not to touch anything.
const PLAN_ONLY =
  /\b(?:don't|dont|do not|never|without|no)\s+(?:change|changing|modify|modifying|edit|editing|touch|write|writing|implement|implementing|make|making|apply|applying)\b|\bplan only\b|\bjust (?:a |the )?plan\b|\bonly (?:a |the )?(?:plan|proposal)\b/iu;

const GREETING = /^(?:hi|hello|hey|yo|sup|thanks|thank you|ok|okay|good (?:morning|evening|afternoon))[\s!.]*$/iu;

function stripLeadIn(text: string): string {
  let rest = text.trim();
  for (let pass = 0; pass < 6; pass += 1) {
    const next = rest.replace(LEAD_IN, "").trimStart();
    if (next.length === rest.length) {
      break;
    }
    rest = next;
  }
  return rest;
}

/**
 * Decide the workload of one prompt. Reading and explaining is light work.
 * Changing code, a long brief, attached files or a crowded context is strong.
 */
export function classifyWorkload(input: WorkloadInput): Workload {
  const text = input.text.trim();
  if (input.files.length > 0 || text.length > LONG_PROMPT_CHARS) {
    return "strong";
  }
  if (
    input.usedTokens !== null &&
    input.lightContextLimit !== null &&
    input.lightContextLimit > 0 &&
    input.usedTokens > input.lightContextLimit * CROWDED_CONTEXT
  ) {
    return "strong";
  }
  if (PLAN_ONLY.test(text)) {
    return "light";
  }
  const request = stripLeadIn(text);
  if (request.length === 0) {
    return "light";
  }
  if (GREETING.test(text)) {
    return "light";
  }
  if (ACTION_WORD.test(request)) {
    return "strong";
  }
  // An explanation first and a change after it: both kinds of work.
  if (ANALYSIS_START.test(request) && CHANGE_AFTER_ANALYSIS.test(text)) {
    return "strong";
  }
  if (ANALYSIS_START.test(request)) {
    return "light";
  }
  // A change asked for in passing, such as "the build is broken, fix it".
  if (ACTION_WORD_SOURCE.test(text)) {
    return "strong";
  }
  if (text.endsWith("?") || text.split(/\s+/u).length <= 25) {
    return "light";
  }
  return "strong";
}

function isAvailable(model: EngineModel, reference: string): boolean {
  return model.enabled && `${model.providerID}/${model.id}` === reference;
}

/**
 * The model an automatic chat runs one workload on. The chosen model for the
 * workload comes first; when it is not set or its provider is gone, the other
 * model stands in. Null means neither is available and the chat keeps the
 * model it already runs on.
 */
export function pickAutoModel(
  choice: AutoModelChoice,
  models: readonly EngineModel[],
  workload: Workload,
): string | null {
  const other: Workload = workload === "light" ? "strong" : "light";
  for (const role of [workload, other]) {
    const reference = choice[role];
    if (reference !== null && models.some((model) => isAvailable(model, reference))) {
      return reference;
    }
  }
  return null;
}

/** The label the picker shows for a role's model. */
export function autoModelLabel(
  choice: AutoModelChoice,
  role: ModelRole,
  models: readonly EngineModel[],
  fallback: string,
): string {
  const reference = choice[role];
  if (reference === null) {
    return fallback;
  }
  return models.find((model) => `${model.providerID}/${model.id}` === reference)?.name ?? reference;
}

/** The two storage methods the automatic choice is remembered with. */
export interface AutoModelStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const AUTO_MODEL_STORAGE_KEY = "griphook.autoModel";

/** The remembered choice. A chat is automatic until a model is picked for it. */
export interface AutoModelState {
  readonly light: string | null;
  readonly strong: string | null;
  /** New chats start in automatic mode. */
  readonly defaultOn: boolean;
  /** Chats set to automatic mode by id. */
  readonly bySession: Readonly<Record<string, boolean>>;
}

const DEFAULT_STATE: AutoModelState = { light: null, strong: null, defaultOn: false, bySession: {} };

/**
 * Read the remembered choice. Fields that are not of their kind are left
 * out, so a damaged or old record falls back to the defaults.
 */
export function parseAutoModelState(raw: string | null): AutoModelState {
  if (raw === null) {
    return DEFAULT_STATE;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return DEFAULT_STATE;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return DEFAULT_STATE;
  }
  const record = parsed as Record<string, unknown>;
  const reference = (value: unknown): string | null => (typeof value === "string" ? value : null);
  const bySession: Record<string, boolean> = {};
  const sessions = record["bySession"];
  if (typeof sessions === "object" && sessions !== null) {
    for (const [sessionId, on] of Object.entries(sessions as Record<string, unknown>)) {
      if (on === true || on === false) {
        bySession[sessionId] = on;
      }
    }
  }
  return {
    light: reference(record["light"]),
    strong: reference(record["strong"]),
    defaultOn: record["defaultOn"] === true,
    bySession,
  };
}

export function readAutoModelState(storage: AutoModelStorage): AutoModelState {
  try {
    return parseAutoModelState(storage.getItem(AUTO_MODEL_STORAGE_KEY));
  } catch {
    return DEFAULT_STATE;
  }
}

export function writeAutoModelState(storage: AutoModelStorage, state: AutoModelState): void {
  try {
    storage.setItem(AUTO_MODEL_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Remembering the choice is best-effort. Without it a chat opens on the
    // model the engine last ran for it.
  }
}
