import { describe, expect, it } from "vitest";
import type { EngineCommand } from "../../src/shared/engine-types";
import {
  APP_SLASH_COMMANDS,
  mergeSlashCommands,
  parseSlashInput,
  slashInsertion,
  slashSuggestions,
} from "../../src/renderer/slash";

describe("parseSlashInput", () => {
  it("parses a bare command", () => {
    expect(parseSlashInput("/help")).toEqual({ name: "help", args: "" });
    expect(parseSlashInput("  /compact  ")).toEqual({ name: "compact", args: "" });
  });

  it("keeps the argument text after the command", () => {
    expect(parseSlashInput("/init AGENTS.md")).toEqual({
      name: "init",
      args: "AGENTS.md",
    });
    expect(parseSlashInput("/custom first line\nsecond line")).toEqual({
      name: "custom",
      args: "first line\nsecond line",
    });
  });

  it("rejects non-commands and malformed names", () => {
    expect(parseSlashInput("hello")).toBeNull();
    expect(parseSlashInput("hello /help")).toBeNull();
    expect(parseSlashInput("/")).toBeNull();
    expect(parseSlashInput("/two/parts")).toBeNull();
    expect(parseSlashInput(" / ")).toBeNull();
  });
});

describe("slashSuggestions", () => {
  it("lists every command for a bare slash", () => {
    expect(slashSuggestions("/", APP_SLASH_COMMANDS)).toHaveLength(
      APP_SLASH_COMMANDS.length,
    );
  });

  it("filters by name prefix", () => {
    const matches = slashSuggestions("/co", APP_SLASH_COMMANDS).map((item) => item.name);
    expect(matches).toContain("compact");
    expect(matches).toContain("context");
    expect(matches).toContain("connect");
    expect(matches).not.toContain("help");
  });

  it("closes when arguments begin or the text is not a command", () => {
    expect(slashSuggestions("/compact now", APP_SLASH_COMMANDS)).toEqual([]);
    expect(slashSuggestions("hello /co", APP_SLASH_COMMANDS)).toEqual([]);
    expect(slashSuggestions("/zzz", APP_SLASH_COMMANDS)).toEqual([]);
  });
});

describe("mergeSlashCommands", () => {
  const project: readonly EngineCommand[] = [
    { name: "review", description: "Review the current changes" },
    { name: "/summarize", description: null },
    { name: "help", description: "Shadowed by the app command" },
  ];

  it("puts app commands first and appends project commands", () => {
    const merged = mergeSlashCommands(project);
    expect(merged.slice(0, APP_SLASH_COMMANDS.length)).toEqual(APP_SLASH_COMMANDS);
    expect(merged.find((item) => item.name === "review")).toEqual({
      name: "review",
      description: "Review the current changes",
      source: "engine",
    });
  });

  it("strips a leading slash and supplies a fallback description", () => {
    const merged = mergeSlashCommands(project);
    expect(merged.find((item) => item.name === "summarize")).toEqual({
      name: "summarize",
      description: "Project command",
      source: "engine",
    });
  });

  it("does not let a project command shadow a built-in", () => {
    const helps = mergeSlashCommands(project).filter((item) => item.name === "help");
    expect(helps).toHaveLength(1);
    expect(helps[0]?.source).toBe("app");
  });
});

describe("slashInsertion", () => {
  it("inserts the command with a trailing space", () => {
    expect(slashInsertion("review")).toBe("/review ");
  });
});
