/**
 * Pure helpers for the Changes tab: file grouping, default selection,
 * keyboard order, diff chunking and split rows. Nothing here touches the DOM.
 */
import type { EngineFileDiff } from "../shared/engine-types";
import type { DiffLine } from "./diff-lines";

export type DiffView = "unified" | "split";

export function normalizeDiffView(value: unknown): DiffView {
  return value === "split" ? "split" : "unified";
}

const LOCKFILES = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lockb",
  "cargo.lock",
  "poetry.lock",
  "composer.lock",
  "gemfile.lock",
]);

/** Lockfiles, `dist/`, minified bundles and generated assets count as noise. */
export function isGeneratedFile(path: string): boolean {
  const normalized = path.replace(/\\/gu, "/").toLowerCase();
  const base = normalized.split("/").at(-1) ?? normalized;
  if (LOCKFILES.has(base)) {
    return true;
  }
  if (base.endsWith(".min.js") || base.endsWith(".min.css") || base.endsWith(".map")) {
    return true;
  }
  const segments = normalized.split("/");
  if (segments.includes("dist") || segments.includes("build") || segments.includes("coverage")) {
    return true;
  }
  return false;
}

/** Directory and file name, so the directory can be dimmed in a row. */
export function splitFilePath(path: string): { dir: string; base: string } {
  const index = path.lastIndexOf("/");
  if (index === -1) {
    return { dir: "", base: path };
  }
  return { dir: path.slice(0, index + 1), base: path.slice(index + 1) };
}

export interface DiffGroups {
  readonly source: readonly EngineFileDiff[];
  readonly generated: readonly EngineFileDiff[];
}

export function groupDiffFiles(
  diffs: readonly EngineFileDiff[],
  attributes: ReadonlySet<string> = new Set<string>(),
): DiffGroups {
  const source: EngineFileDiff[] = [];
  const generated: EngineFileDiff[] = [];
  for (const diff of diffs) {
    if (isGeneratedFile(diff.file) || attributes.has(diff.file)) {
      generated.push(diff);
    } else {
      source.push(diff);
    }
  }
  return { source, generated };
}

/** Keyboard order: Source files first, then generated files, engine order kept. */
export function orderedDiffFiles(
  diffs: readonly EngineFileDiff[],
  attributes: ReadonlySet<string> = new Set<string>(),
): readonly EngineFileDiff[] {
  const groups = groupDiffFiles(diffs, attributes);
  return [...groups.source, ...groups.generated];
}

/** The first Source file, falling back to the first file of any kind. */
export function defaultDiffFile(
  diffs: readonly EngineFileDiff[],
  attributes: ReadonlySet<string> = new Set<string>(),
): string | null {
  const groups = groupDiffFiles(diffs, attributes);
  return groups.source[0]?.file ?? groups.generated[0]?.file ?? null;
}

export function moveDiffSelection(
  diffs: readonly EngineFileDiff[],
  current: string | null,
  delta: number,
  attributes: ReadonlySet<string> = new Set<string>(),
): string | null {
  const files = orderedDiffFiles(diffs, attributes);
  if (files.length === 0) {
    return null;
  }
  const index = files.findIndex((file) => file.file === current);
  if (index === -1) {
    return files[0]?.file ?? null;
  }
  const next = Math.min(files.length - 1, Math.max(0, index + delta));
  return files[next]?.file ?? null;
}

export function diffLanguage(path: string): string {
  const extension = (path.split(".").at(-1) ?? "").toLowerCase();
  switch (extension) {
    case "ts":
    case "tsx":
    case "mts":
    case "cts":
      return "typescript";
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "javascript";
    case "py":
      return "python";
    case "go":
      return "go";
    case "java":
      return "java";
    case "md":
    case "mdx":
      return "markdown";
    case "yaml":
    case "yml":
      return "yaml";
    case "json":
      return "json";
    default:
      return "plain";
  }
}

export interface SplitCell {
  readonly text: string;
  readonly line: number | null;
  readonly kind: "context" | "add" | "del";
}

export interface SplitRow {
  /** Header rows span both columns; "change" rows carry cells. */
  readonly kind: "change" | DiffLine["kind"];
  readonly old: SplitCell | null;
  readonly new: SplitCell | null;
  readonly text?: string;
}

/** Pair removed and added lines so the split view reads side by side. */
export function splitDiffLines(lines: readonly DiffLine[]): readonly SplitRow[] {
  const rows: SplitRow[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    if (line.kind === "del" || line.kind === "add") {
      const removed: DiffLine[] = [];
      const added: DiffLine[] = [];
      while (index < lines.length) {
        const candidate = lines[index];
        if (candidate === undefined || candidate.kind !== "del") {
          break;
        }
        removed.push(candidate);
        index += 1;
      }
      while (index < lines.length) {
        const candidate = lines[index];
        if (candidate === undefined || candidate.kind !== "add") {
          break;
        }
        added.push(candidate);
        index += 1;
      }
      const length = Math.max(removed.length, added.length);
      for (let offset = 0; offset < length; offset += 1) {
        const before = removed[offset];
        const after = added[offset];
        rows.push({
          kind: "change",
          old:
            before === undefined
              ? null
              : { text: before.text, line: before.oldLine, kind: "del" },
          new:
            after === undefined
              ? null
              : { text: after.text, line: after.newLine, kind: "add" },
        });
      }
      continue;
    }
    if (line.kind === "context") {
      rows.push({
        kind: "change",
        old: { text: line.text, line: line.oldLine, kind: "context" },
        new: { text: line.text, line: line.newLine, kind: "context" },
      });
      index += 1;
      continue;
    }
    rows.push({ kind: line.kind, old: null, new: null, text: line.text });
    index += 1;
  }
  return rows;
}

export function hunkHeader(line: DiffLine): { range: string; label: string } {
  const match = /^@@ -(\d+(?:,\d+)?) \+(\d+(?:,\d+)?) @@(.*)$/u.exec(line.text);
  if (match === null) {
    return { range: line.text, label: "" };
  }
  return {
    range: `-${match[1] ?? ""} +${match[2] ?? ""}`,
    label: (match[3] ?? "").trim(),
  };
}

const CONTEXT_LINES = 3;
const NEW_FILE_LINES = 40;

export type DiffChunk =
  | {
      readonly kind: "lines";
      readonly key: number;
      readonly lines: readonly DiffLine[];
    }
  | {
      readonly kind: "collapsed";
      readonly key: number;
      readonly hidden: readonly DiffLine[];
    };

/**
 * Fold long unchanged runs to three lines on each side. New files over 40
 * lines keep their first 40 and collapse the rest.
 */
export function buildDiffChunks(
  lines: readonly DiffLine[],
  options: { readonly newFile: boolean },
): readonly DiffChunk[] {
  if (options.newFile && lines.length > NEW_FILE_LINES) {
    return [
      { kind: "lines", key: 0, lines: lines.slice(0, NEW_FILE_LINES) },
      { kind: "collapsed", key: NEW_FILE_LINES, hidden: lines.slice(NEW_FILE_LINES) },
    ];
  }

  const chunks: DiffChunk[] = [];
  let nextKey = 0;

  const pushLines = (group: readonly DiffLine[]): void => {
    if (group.length === 0) {
      return;
    }
    const last = chunks.at(-1);
    if (last?.kind === "lines") {
      chunks[chunks.length - 1] = {
        kind: "lines",
        key: last.key,
        lines: [...last.lines, ...group],
      };
      return;
    }
    chunks.push({ kind: "lines", key: nextKey, lines: group });
    nextKey += group.length;
  };

  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) {
      break;
    }
    if (line.kind !== "context") {
      pushLines([line]);
      index += 1;
      continue;
    }
    const start = index;
    while (index < lines.length && lines[index]?.kind === "context") {
      index += 1;
    }
    const run = lines.slice(start, index);
    if (run.length <= CONTEXT_LINES * 2 + 1) {
      pushLines(run);
      continue;
    }
    pushLines(run.slice(0, CONTEXT_LINES));
    chunks.push({
      kind: "collapsed",
      key: nextKey,
      hidden: run.slice(CONTEXT_LINES, run.length - CONTEXT_LINES),
    });
    nextKey += run.length - CONTEXT_LINES * 2;
    pushLines(run.slice(-CONTEXT_LINES));
  }
  return chunks;
}

export interface DiffNotice {
  readonly kind: "binary" | "large";
  readonly message: string;
}

/**
 * The engine returns patches, not file bodies, so size and binary detection
 * can only use what the patch itself says.
 */
export function diffNotice(diff: EngineFileDiff): DiffNotice | null {
  if (/^Binary files? .* differ$/mu.test(diff.patch)) {
    return { kind: "binary", message: "Binary file — no text diff to show." };
  }
  if (diff.patch.length > 1_000_000) {
    return {
      kind: "large",
      message: "This diff is larger than 1 MB — open it in the editor to review it.",
    };
  }
  if (diff.patch.trim().length === 0 && diff.additions + diff.deletions === 0) {
    return { kind: "binary", message: "No text diff available for this file." };
  }
  return null;
}
