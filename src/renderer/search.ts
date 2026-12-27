/**
 * Pure search ranking for the command palette. Entries arrive already
 * assembled from projects, sessions, files and settings; this module only
 * scores and truncates, so 5,000 sessions stay a linear pass.
 */
import { splitFilePath } from "./changes";

export type SearchGroupKey = "projects" | "sessions" | "files" | "settings";

export interface SearchEntry {
  readonly id: string;
  readonly label: string;
  readonly detail: string;
}

export interface SearchGroup {
  readonly key: SearchGroupKey;
  readonly label: string;
  readonly entries: readonly SearchEntry[];
}

export const SEARCH_LIMIT = 5;

function normalize(value: string): string {
  return value.toLocaleLowerCase();
}

/**
 * Score one query token against a label and its detail. Label matches always
 * beat detail matches, and a word start beats a mid-word substring.
 */
function tokenScore(label: string, detail: string, token: string): number {
  if (label === token) {
    return 100;
  }
  if (label.startsWith(token)) {
    return 80;
  }
  const words = label.split(/[\s/\\._-]+/u).filter((word) => word.length > 0);
  if (words.some((word) => word.startsWith(token))) {
    return 60;
  }
  if (label.includes(token)) {
    return 40;
  }
  if (detail.includes(token)) {
    return 20;
  }
  return 0;
}

/** Every whitespace-separated token must match somewhere; order does not matter. */
export function searchScore(label: string, detail: string, query: string): number {
  const trimmed = normalize(query.trim());
  if (trimmed.length === 0) {
    return 1;
  }
  const tokens = trimmed.split(/\s+/u).filter((token) => token.length > 0);
  const labelText = normalize(label);
  const detailText = normalize(detail);
  let score = 0;
  for (const token of tokens) {
    const current = tokenScore(labelText, detailText, token);
    if (current === 0) {
      return 0;
    }
    score += current;
  }
  // A whole-phrase label match should outrank scattered token matches.
  if (tokens.length > 1 && labelText.includes(trimmed)) {
    score += 200;
  }
  return score;
}

/**
 * Best `limit` entries for a query, keeping the caller's order for ties and
 * for an empty query.
 */
export function rankSearchEntries(
  entries: readonly SearchEntry[],
  query: string,
  limit = SEARCH_LIMIT,
): readonly SearchEntry[] {
  if (query.trim().length === 0) {
    return entries.slice(0, limit);
  }
  const scored: { entry: SearchEntry; score: number; index: number }[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) {
      continue;
    }
    const score = searchScore(entry.label, entry.detail, query);
    if (score > 0) {
      scored.push({ entry, score, index });
    }
  }
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored.slice(0, limit).map(({ entry }) => entry);
}

/** A file result shows the base name with its directory as the detail. */
export function fileSearchEntry(path: string): SearchEntry {
  const { dir, base } = splitFilePath(path);
  return { id: path, label: base.length > 0 ? base : path, detail: dir.replace(/\/$/u, "") };
}
