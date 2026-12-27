import type { EngineFileDiff } from "../shared/engine-types";

/**
 * The commit sheet starts with a message drafted from the chat: its title is
 * the subject, and the files follow when there is more than one.
 */

const MAX_SUBJECT = 72;
const MAX_LISTED_FILES = 20;

export function commitSubject(title: string | null, files: number): string {
  const trimmed = (title ?? "").replace(/\s+/gu, " ").trim();
  if (trimmed.length > 0) {
    return trimmed.length > MAX_SUBJECT ? `${trimmed.slice(0, MAX_SUBJECT - 1).trimEnd()}…` : trimmed;
  }
  return files === 1 ? "Update 1 file" : `Update ${String(files)} files`;
}

export function draftCommitMessage(
  title: string | null,
  diffs: readonly EngineFileDiff[],
): string {
  const subject = commitSubject(title, diffs.length);
  if (diffs.length < 2) {
    return subject;
  }
  const lines = diffs.slice(0, MAX_LISTED_FILES).map((diff) => `- ${diff.file}`);
  if (diffs.length > MAX_LISTED_FILES) {
    lines.push(`- and ${String(diffs.length - MAX_LISTED_FILES)} more`);
  }
  return `${subject}\n\n${lines.join("\n")}`;
}
