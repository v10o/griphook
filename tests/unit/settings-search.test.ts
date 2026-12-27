import { describe, expect, it } from "vitest";
import {
  filterSettingsEntries,
  highlightMatches,
  searchSettings,
} from "../../src/renderer/settings-search";
import { SETTINGS_ENTRIES } from "../../src/renderer/settings-meta";

describe("settings search", () => {
  it("matches labels, details and section names across groups", () => {
    expect(searchSettings("default codebase").map((entry) => entry.id)).toEqual([
      "general-default-codebase",
    ]);
    expect(searchSettings("appearance").map((entry) => entry.id)).toEqual(
      expect.arrayContaining([
        "appearance-theme",
        "appearance-density",
        "appearance-code-size",
        "appearance-texture",
      ]),
    );
    expect(searchSettings("density")[0]?.id).toBe("appearance-density");
    expect(searchSettings("permissions").map((entry) => entry.section)).toContain(
      "permissions",
    );
    expect(searchSettings("api keys").map((entry) => entry.section)).toContain("keys");
  });

  it("requires every query token and ignores an empty query", () => {
    expect(filterSettingsEntries(SETTINGS_ENTRIES, "billing invoice")).toHaveLength(0);
    expect(
      filterSettingsEntries(SETTINGS_ENTRIES, "engine config").map((entry) => entry.id),
    ).toEqual(
      expect.arrayContaining(["keys-opencode-config", "keys-provider-setup"]),
    );
    expect(filterSettingsEntries(SETTINGS_ENTRIES, "   ")).toEqual([]);
  });

  it("ranks stronger label matches first", () => {
    expect(searchSettings("theme")[0]?.id).toBe("appearance-theme");
    expect(searchSettings("worktree")[0]?.id).toBe("worktrees-folders");
  });

  it("highlights every token case-insensitively, including regex characters", () => {
    expect(highlightMatches("Your API keys", "api keys")).toEqual([
      { text: "Your ", match: false },
      { text: "API", match: true },
      { text: " ", match: false },
      { text: "keys", match: true },
    ]);
    expect(highlightMatches("Ctrl+Enter queues", "ctrl+enter")).toEqual([
      { text: "Ctrl+Enter", match: true },
      { text: " queues", match: false },
    ]);
    expect(highlightMatches("plain text", "missing")).toEqual([
      { text: "plain text", match: false },
    ]);
    expect(highlightMatches("", "settings")).toEqual([]);
  });
});
