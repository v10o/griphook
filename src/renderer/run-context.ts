/**
 * Per-project choices for where a new chat runs. Pure: storage is injected so
 * tests can exercise the format without a DOM.
 */
export interface RunChoice {
  readonly branch: string | null;
  readonly worktree: boolean;
}

export type RunChoices = Readonly<Record<string, RunChoice>>;

export interface RunChoiceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const RUN_CHOICES_KEY = "griphook.runChoices";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseChoice(value: unknown): RunChoice | null {
  if (!isRecord(value)) {
    return null;
  }
  const branch = value["branch"];
  const worktree = value["worktree"];
  if (branch !== null && typeof branch !== "string") {
    return null;
  }
  if (typeof worktree !== "boolean") {
    return null;
  }
  return { branch: branch === null ? null : branch.trim() || null, worktree };
}

export function parseRunChoices(raw: string | null): RunChoices {
  if (raw === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const choices: Record<string, RunChoice> = {};
  for (const [path, value] of Object.entries(parsed)) {
    const choice = parseChoice(value);
    if (choice !== null && path.length > 0) {
      choices[path] = choice;
    }
  }
  return choices;
}

export function readRunChoices(storage: RunChoiceStorage): RunChoices {
  try {
    return parseRunChoices(storage.getItem(RUN_CHOICES_KEY));
  } catch {
    return {};
  }
}

export function writeRunChoices(storage: RunChoiceStorage, choices: RunChoices): void {
  try {
    storage.setItem(RUN_CHOICES_KEY, JSON.stringify(choices));
  } catch {
    // Remembering the choice is best-effort; the current project falls back to
    // its checked-out branch.
  }
}

export function runChoiceFor(
  choices: RunChoices,
  path: string,
  currentBranch: string | null,
): RunChoice {
  return choices[path] ?? { branch: currentBranch, worktree: false };
}

export function withRunChoice(
  choices: RunChoices,
  path: string,
  choice: RunChoice,
): RunChoices {
  return { ...choices, [path]: choice };
}

/** Case-insensitive branch search. Prefix matches come first. */
export function filterBranches(
  branches: readonly string[],
  query: string,
): readonly string[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) {
    return branches;
  }
  return branches
    .filter((branch) => branch.toLowerCase().includes(needle))
    .sort((left, right) => {
      const leftPrefix = left.toLowerCase().startsWith(needle) ? 0 : 1;
      const rightPrefix = right.toLowerCase().startsWith(needle) ? 0 : 1;
      return leftPrefix - rightPrefix || left.localeCompare(right);
    });
}

/** A stable, path-safe name for the worktree, derived from the first prompt. */
export function worktreeName(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 32)
    .replace(/-+$/u, "");
  return slug.length === 0 ? "chat" : slug;
}
