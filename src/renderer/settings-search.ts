/**
 * Settings search is broader than the command palette: every matching row is
 * returned, not just the top five, and the view highlights the matched query
 * tokens in labels and descriptions.
 */
import { searchScore } from "./search";
import { SETTINGS_ENTRIES, settingsSectionLabel } from "./settings-meta";
import type { SettingsEntry } from "./settings-meta";

export interface HighlightPart {
  readonly text: string;
  readonly match: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function queryTokens(query: string): readonly string[] {
  return [...new Set(query.trim().split(/\s+/u).filter((token) => token.length > 0))].sort(
    (left, right) => right.length - left.length,
  );
}

/** All matching settings rows, best match first and catalog order for ties. */
export function filterSettingsEntries(
  entries: readonly SettingsEntry[],
  query: string,
): readonly SettingsEntry[] {
  const trimmed = query.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const scored: { entry: SettingsEntry; score: number; index: number }[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (entry === undefined) {
      continue;
    }
    const detail = `${entry.detail} ${settingsSectionLabel(entry.section)}`;
    const score = searchScore(entry.label, detail, trimmed);
    if (score > 0) {
      scored.push({ entry, score, index });
    }
  }
  scored.sort((left, right) => right.score - left.score || left.index - right.index);
  return scored.map(({ entry }) => entry);
}

/** Split text into plain and highlighted runs for the search results. */
export function highlightMatches(text: string, query: string): readonly HighlightPart[] {
  const tokens = queryTokens(query);
  if (text.length === 0 || tokens.length === 0) {
    return text.length === 0 ? [] : [{ text, match: false }];
  }
  const pattern = new RegExp(tokens.map(escapeRegExp).join("|"), "giu");
  const parts: HighlightPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index;
    if (index === undefined) {
      continue;
    }
    if (index > last) {
      parts.push({ text: text.slice(last, index), match: false });
    }
    parts.push({ text: match[0], match: true });
    last = index + match[0].length;
  }
  if (last < text.length) {
    parts.push({ text: text.slice(last), match: false });
  }
  return parts;
}

/** The default catalog is exported for the view and tests. */
export function searchSettings(query: string): readonly SettingsEntry[] {
  return filterSettingsEntries(SETTINGS_ENTRIES, query);
}
