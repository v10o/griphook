import type { EngineToolRun } from "../shared/engine-types";
import { diffSign, parsePatch } from "./diff-lines";
import type { DiffLine } from "./diff-lines";

/** Short text tags the timeline shows instead of raw engine tool names. */
const TOOL_TAGS: Readonly<Record<string, string>> = {
  read: "READ",
  view: "READ",
  list: "LIST",
  ls: "LIST",
  glob: "LIST",
  grep: "LIST",
  edit: "EDIT",
  write: "EDIT",
  patch: "EDIT",
  multiedit: "EDIT",
  bash: "SHELL",
  shell: "SHELL",
  command: "SHELL",
  terminal: "SHELL",
  fetch: "FETCH",
  webfetch: "FETCH",
  web: "FETCH",
  http: "FETCH",
  todo: "PLAN",
  todowrite: "PLAN",
  todoread: "PLAN",
};

export function toolTag(tool: string): string {
  const key = tool.trim().toLowerCase();
  return TOOL_TAGS[key] ?? key.toUpperCase().slice(0, 6);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The command, path or URL a row points at. */
export function toolTarget(input: unknown): string {
  if (typeof input === "string") {
    return input;
  }
  if (isRecord(input)) {
    for (const key of [
      "command",
      "path",
      "file",
      "filePath",
      "url",
      "pattern",
      "query",
      "description",
    ]) {
      const value = input[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim();
      }
    }
  }
  const text = JSON.stringify(input, null, 2) ?? String(input);
  return text.replace(/\s+/gu, " ").trim();
}

export interface TargetParts {
  readonly prefix: string;
  readonly rest: string;
}

/** Split a path into the project-root prefix and the part below it. */
export function splitToolTarget(target: string, root: string | null): TargetParts {
  if (root === null || root.length === 0) {
    return { prefix: "", rest: target };
  }
  const base = root.replace(/\/+$/u, "");
  if (target === base) {
    return { prefix: base, rest: "" };
  }
  if (target.startsWith(`${base}/`)) {
    return { prefix: base, rest: target.slice(base.length) };
  }
  return { prefix: "", rest: target };
}

function lineCount(output: string): number {
  let count = 0;
  for (const line of output.split("\n")) {
    if (line.trim().length > 0) {
      count += 1;
    }
  }
  return count;
}

function diffCounts(patch: string): { additions: number; deletions: number } | null {
  let additions = 0;
  let deletions = 0;
  let sawHunk = false;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@")) {
      sawHunk = true;
      continue;
    }
    if (line.startsWith("+++") || line.startsWith("---")) {
      continue;
    }
    if (line.startsWith("+")) {
      additions += 1;
    } else if (line.startsWith("-")) {
      deletions += 1;
    }
  }
  return sawHunk ? { additions, deletions } : null;
}

/** Parsed edit diff when the output looks like a unified patch. */
export function editDiff(tool: EngineToolRun): readonly DiffLine[] | null {
  if (toolTag(tool.tool) !== "EDIT" || tool.output === null) {
    return null;
  }
  return diffCounts(tool.output) === null ? null : parsePatch(tool.output);
}

/** Detail cells: duration, line count or +/- counts, whichever the run exposes. */
export function toolDetails(tool: EngineToolRun): string[] {
  const details: string[] = [];
  if (tool.startedAt !== undefined && tool.endedAt !== undefined) {
    const elapsed = Math.max(0, tool.endedAt - tool.startedAt);
    details.push(
      elapsed < 1_000 ? `${String(elapsed)}ms` : `${(elapsed / 1_000).toFixed(1)}s`,
    );
  }
  const tag = toolTag(tool.tool);
  if (tag === "EDIT" && tool.output !== null) {
    const counts = diffCounts(tool.output);
    if (counts !== null) {
      details.push(`+${String(counts.additions)} −${String(counts.deletions)}`);
    }
  }
  if ((tag === "READ" || tag === "LIST") && tool.output !== null) {
    const lines = lineCount(tool.output);
    if (lines > 0) {
      details.push(`${String(lines)} line${lines === 1 ? "" : "s"}`);
    }
  }
  return details;
}

/** Last `limit` lines of shell output, plus how many were hidden. */
export function shellTail(
  output: string,
  limit = 200,
): { readonly lines: readonly string[]; readonly hidden: number } {
  const all = output.split("\n");
  if (all.length <= limit) {
    return { lines: all, hidden: 0 };
  }
  return { lines: all.slice(-limit), hidden: all.length - limit };
}

/** "Lines 120–180" when the input names a read offset and limit. */
export function readRange(input: unknown): string | null {
  if (!isRecord(input)) {
    return null;
  }
  const offset = input["offset"];
  const limit = input["limit"];
  if (typeof offset === "number" && typeof limit === "number" && limit > 0) {
    return `Lines ${String(offset + 1)}–${String(offset + limit)}`;
  }
  return null;
}

export { diffSign };
