import type { EngineMessage, EngineSession } from "../shared/engine-types";
import { toolStateLabel, toolSummary } from "./format";
import { toolTag } from "./tool-activity";

/**
 * A chat as a Markdown file, for handing work to someone else without cloud
 * sync. Everything comes from the engine's own export payload, so the file
 * matches what the engine kept, not what the window happened to render.
 */

export interface ExportInput {
  readonly session: EngineSession;
  readonly messages: readonly EngineMessage[];
  readonly exportedAt: number;
}

const MAX_FILE_NAME = 60;

function stamp(at: number): string {
  const date = new Date(at);
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function title(input: ExportInput): string {
  const stored = input.session.title?.trim() ?? "";
  return stored.length > 0 ? stored : "Untitled chat";
}

/** Safe file name from the chat title, falling back to the session id. */
export function exportFileName(session: EngineSession): string {
  const slug = (session.title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, MAX_FILE_NAME);
  if (slug.length > 0) {
    return `${slug}.md`;
  }
  const suffix = session.id.replace(/[^a-zA-Z0-9]/gu, "").slice(0, 8);
  return `chat-${suffix.length > 0 ? suffix : "export"}.md`;
}

function messageBlock(message: EngineMessage): string | null {
  const parts: string[] = [];
  const body = message.text.trim();
  if (body.length > 0) {
    parts.push(body);
  }
  const reasoning = message.reasoning.trim();
  if (reasoning.length > 0) {
    parts.push(`<details>\n<summary>Reasoning</summary>\n\n${reasoning}\n\n</details>`);
  }
  if (message.tools.length > 0) {
    const rows = message.tools.map((tool) => {
      const summary = toolSummary(tool.input).replace(/\s+/gu, " ").trim();
      const detail = summary.length > 0 ? ` ${summary}` : "";
      return `- \`${toolTag(tool.tool)}\`${detail} · ${toolStateLabel(tool.status)}`;
    });
    parts.push(`**Tools**\n\n${rows.join("\n")}`);
  }
  if (parts.length === 0) {
    return null;
  }
  const who = message.role === "user" ? "You" : "Griphook";
  return `## ${who} · ${stamp(message.createdAt)}\n\n${parts.join("\n\n")}`;
}

export function conversationMarkdown(input: ExportInput): string {
  const lines: string[] = [
    `# ${title(input)}`,
    "",
    `_${input.session.directory} · exported ${stamp(input.exportedAt)}_`,
  ];
  for (const message of input.messages) {
    const block = messageBlock(message);
    if (block !== null) {
      lines.push("", block);
    }
  }
  return `${lines.join("\n")}\n`;
}
