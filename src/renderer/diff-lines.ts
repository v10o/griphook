/**
 * Pure helpers for the Changes view. The unified diff that the engine returns
 * is split into rows so the renderer can show old and new line numbers.
 */

export interface DiffLine {
  readonly kind: "add" | "del" | "hunk" | "meta" | "context";
  readonly text: string;
  readonly oldLine: number | null;
  readonly newLine: number | null;
}

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u;

export function parsePatch(patch: string): DiffLine[] {
  const lines: DiffLine[] = [];
  let oldLine = 0;
  let newLine = 0;

  // A patch ends with a newline. Splitting on it would add one empty numbered
  // row that no file contains.
  const rows = patch.endsWith("\n") ? patch.slice(0, -1).split("\n") : patch.split("\n");
  for (const raw of rows) {
    if (raw.startsWith("@@")) {
      const match = HUNK_HEADER.exec(raw);
      if (match !== null) {
        oldLine = Number(match[1]);
        newLine = Number(match[2]);
      }
      lines.push({ kind: "hunk", text: raw, oldLine: null, newLine: null });
      continue;
    }
    if (raw.startsWith("+++") || raw.startsWith("---") || raw.startsWith("\\")) {
      lines.push({ kind: "meta", text: raw, oldLine: null, newLine: null });
      continue;
    }
    if (raw.startsWith("+")) {
      lines.push({ kind: "add", text: raw.slice(1), oldLine: null, newLine });
      newLine += 1;
      continue;
    }
    if (raw.startsWith("-")) {
      lines.push({ kind: "del", text: raw.slice(1), oldLine, newLine: null });
      oldLine += 1;
      continue;
    }
    lines.push({
      kind: "context",
      text: raw.startsWith(" ") ? raw.slice(1) : raw,
      oldLine,
      newLine,
    });
    oldLine += 1;
    newLine += 1;
  }

  return lines;
}

export function diffSign(kind: DiffLine["kind"]): string {
  switch (kind) {
    case "add":
      return "+";
    case "del":
      return "−";
    case "context":
      return " ";
    case "hunk":
    case "meta":
      return "";
  }
}
