import { describe, expect, it } from "vitest";
import type { EngineMessage, EngineSession } from "../../src/shared/engine-types";
import { conversationMarkdown, exportFileName } from "../../src/renderer/session-export";

const at = (hour: number, minute: number): number =>
  new Date(2026, 11, 11, hour, minute, 0).getTime();

const session: EngineSession = {
  id: "session-abc12345",
  projectID: "project-1",
  directory: "/work/app",
  createdAt: at(18, 0),
  updatedAt: at(18, 25),
  title: "Fix login redirect",
  archived: false,
  busySince: null,
  outcome: null,
  model: null,
  agent: null,
};

const messages: readonly EngineMessage[] = [
  {
    id: "m1",
    role: "user",
    text: "Add a route for health checks.",
    reasoning: "",
    tools: [],
    createdAt: at(18, 20),
  },
  {
    id: "m2",
    role: "assistant",
    text: "Done. The route is registered.",
    reasoning: "Check the router before editing.",
    tools: [
      {
        toolCallId: "t1",
        tool: "shell",
        input: { command: "git status" },
        status: "ok",
        output: "clean",
        error: null,
      },
      {
        toolCallId: "t2",
        tool: "edit",
        input: { path: "src/routes.ts" },
        status: "error",
        output: null,
        error: "permission denied",
      },
    ],
    createdAt: at(18, 24),
  },
  {
    // Assistant placeholders with nothing in them stay out of the file.
    id: "m3",
    role: "assistant",
    text: "   ",
    reasoning: "",
    tools: [],
    createdAt: at(18, 25),
  },
];

describe("conversationMarkdown", () => {
  it("writes the title, where it came from and each turn", () => {
    const markdown = conversationMarkdown({ session, messages, exportedAt: at(18, 30) });

    expect(markdown.startsWith("# Fix login redirect\n\n_/work/app · exported 2026-12-11 18:30_")).toBe(
      true,
    );
    expect(markdown).toContain("## You · 2026-12-11 18:20\n\nAdd a route for health checks.");
    expect(markdown).toContain(
      "## Griphook · 2026-12-11 18:24\n\nDone. The route is registered.",
    );
    expect(markdown.endsWith("\n")).toBe(true);
  });

  it("keeps reasoning and one line per tool run", () => {
    const markdown = conversationMarkdown({ session, messages, exportedAt: at(18, 30) });

    expect(markdown).toContain("<summary>Reasoning</summary>\n\nCheck the router before editing.");
    expect(markdown).toContain("**Tools**\n\n- `SHELL` git status · Done\n- `EDIT` src/routes.ts · Failed");
  });

  it("skips messages with no text, reasoning or tools", () => {
    const markdown = conversationMarkdown({ session, messages, exportedAt: at(18, 30) });

    expect(markdown.match(/^## /gmu)).toHaveLength(2);
  });

  it("falls back to an untitled heading", () => {
    const untitled = conversationMarkdown({
      session: { ...session, title: null },
      messages: [],
      exportedAt: at(18, 30),
    });

    expect(untitled.startsWith("# Untitled chat\n")).toBe(true);
  });
});

describe("exportFileName", () => {
  it("slugs the chat title", () => {
    expect(exportFileName(session)).toBe("fix-login-redirect.md");
    expect(exportFileName({ ...session, title: "  Release: v2 / cut  " })).toBe(
      "release-v2-cut.md",
    );
  });

  it("falls back to the session id when there is no usable title", () => {
    expect(exportFileName({ ...session, title: null })).toBe("chat-sessiona.md");
    expect(exportFileName({ ...session, title: "***" })).toBe("chat-sessiona.md");
  });
});
