import { describe, expect, it } from "vitest";
import {
  AUTONOMY_LEVELS,
  AUTONOMY_PRESETS,
  autonomyPreset,
  isAutonomyLevel,
  parseAutonomyState,
  readAutonomyState,
  writeAutonomyState,
} from "../../src/renderer/autonomy";

describe("autonomy presets", () => {
  it("offers Low, Medium and High in order", () => {
    expect(AUTONOMY_LEVELS.map((level) => autonomyPreset(level).label)).toEqual([
      "Low",
      "Medium",
      "High",
    ]);
  });

  it("gives every level its own plain-language description", () => {
    const descriptions = AUTONOMY_LEVELS.map((level) => AUTONOMY_PRESETS[level].description);
    expect(new Set(descriptions).size).toBe(3);
    for (const description of descriptions) {
      expect(description.length).toBeGreaterThan(0);
    }
  });

  it("states what each level allows and what it still asks about", () => {
    for (const level of AUTONOMY_LEVELS) {
      const preset = AUTONOMY_PRESETS[level];
      const text = preset.description.toLowerCase();
      const asks = preset.permissions.some((rule) => rule.effect === "ask");
      const allows = preset.permissions.some((rule) => rule.effect === "allow");
      if (allows) {
        expect(text).toContain("allow");
      }
      if (asks) {
        expect(text).toContain("ask");
      } else {
        expect(text).not.toContain("asks before");
      }
      // One sentence, and the label is shown separately.
      expect(preset.description.includes(". ")).toBe(false);
      expect(text.startsWith(preset.label.toLowerCase())).toBe(false);
    }
  });

  it("maps levels onto engine permission presets", () => {
    expect(AUTONOMY_PRESETS.low.permissions).toEqual([
      { action: "shell", resource: "*", effect: "ask" },
      { action: "read", resource: "*", effect: "ask" },
      { action: "glob", resource: "*", effect: "ask" },
      { action: "grep", resource: "*", effect: "ask" },
      { action: "edit", resource: "*", effect: "ask" },
    ]);
    expect(AUTONOMY_PRESETS.medium.permissions).toEqual([
      { action: "shell", resource: "*", effect: "ask" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "glob", resource: "*", effect: "allow" },
      { action: "grep", resource: "*", effect: "allow" },
      { action: "edit", resource: "*", effect: "allow" },
    ]);
    expect(AUTONOMY_PRESETS.high.permissions).toEqual([
      { action: "shell", resource: "*", effect: "allow" },
      { action: "read", resource: "*", effect: "allow" },
      { action: "glob", resource: "*", effect: "allow" },
      { action: "grep", resource: "*", effect: "allow" },
      { action: "edit", resource: "*", effect: "allow" },
    ]);
  });

  it("allows file edits above Low so autonomy changes can reach the workspace", () => {
    const effect = (level: "low" | "medium" | "high", action: string): string | undefined =>
      autonomyPreset(level).permissions.find((rule) => rule.action === action)?.effect;
    expect(effect("low", "edit")).toBe("ask");
    expect(effect("medium", "edit")).toBe("allow");
    expect(effect("high", "edit")).toBe("allow");
    expect(effect("medium", "shell")).toBe("ask");
    expect(effect("high", "shell")).toBe("allow");
  });

  it("recognises only the three levels", () => {
    expect(isAutonomyLevel("low")).toBe(true);
    expect(isAutonomyLevel("high")).toBe(true);
    expect(isAutonomyLevel("medium ")).toBe(false);
    expect(isAutonomyLevel(null)).toBe(false);
  });
  it("remembers the chosen levels and ignores anything else", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null => store.get(key) ?? null,
      setItem: (key: string, value: string): void => void store.set(key, value),
    };

    expect(readAutonomyState(storage)).toEqual({ defaultLevel: "medium", bySession: {} });

    writeAutonomyState(storage, { defaultLevel: "low", bySession: { "s-1": "high" } });
    expect(readAutonomyState(storage)).toEqual({
      defaultLevel: "low",
      bySession: { "s-1": "high" },
    });

    expect(
      parseAutonomyState(
        JSON.stringify({ defaultLevel: "max", bySession: { "s-1": "high", "s-2": "yolo" } }),
      ),
    ).toEqual({ defaultLevel: "medium", bySession: { "s-1": "high" } });
    expect(parseAutonomyState("{not json")).toEqual({ defaultLevel: "medium", bySession: {} });
  });
});
