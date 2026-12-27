import { describe, expect, it } from "vitest";
import {
  RUN_CHOICES_KEY,
  filterBranches,
  parseRunChoices,
  readRunChoices,
  runChoiceFor,
  withRunChoice,
  worktreeName,
  writeRunChoices,
} from "../../src/renderer/run-context";

function fakeStorage(initial: Record<string, string> = {}): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  values: Record<string, string>;
} {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
      values[key] = value;
    },
  };
}

describe("run context", () => {
  it("round-trips per-project choices and ignores malformed entries", () => {
    const storage = fakeStorage();
    writeRunChoices(storage, {
      "/repo": { branch: "feature/login", worktree: true },
      "/other": { branch: null, worktree: false },
    });

    expect(readRunChoices(storage)).toEqual({
      "/repo": { branch: "feature/login", worktree: true },
      "/other": { branch: null, worktree: false },
    });
    expect(storage.values[RUN_CHOICES_KEY]).toContain("feature/login");
  });

  it("treats missing or corrupt storage as empty choices", () => {
    expect(readRunChoices(fakeStorage())).toEqual({});
    expect(readRunChoices(fakeStorage({ [RUN_CHOICES_KEY]: "not json" }))).toEqual({});
    expect(parseRunChoices('{"repo":{"branch":3,"worktree":true}}')).toEqual({});
    expect(parseRunChoices('{"repo":{"branch":"main"}}')).toEqual({});
  });

  it("falls back to the checked-out branch and keeps updates immutable", () => {
    const choices = withRunChoice({}, "/repo", { branch: "dev", worktree: true });
    expect(runChoiceFor(choices, "/repo", "main")).toEqual({
      branch: "dev",
      worktree: true,
    });
    expect(runChoiceFor(choices, "/new", "main")).toEqual({
      branch: "main",
      worktree: false,
    });
    expect(choices["/repo"]?.branch).toBe("dev");
  });

  it("filters branches case-insensitively with prefix matches first", () => {
    const branches = ["feature/login", "main", "login-fix"];
    expect(filterBranches(branches, "log")).toEqual(["login-fix", "feature/login"]);
    expect(filterBranches(["Feature/Login", "main"], "FEATURE")).toEqual(["Feature/Login"]);
    expect(filterBranches(branches, "  ")).toBe(branches);
    expect(filterBranches(branches, "missing")).toEqual([]);
  });

  it("derives a safe worktree name from the prompt", () => {
    expect(worktreeName("Fix the Login redirect!")).toBe("fix-the-login-redirect");
    expect(worktreeName("  ")).toBe("chat");
    expect(worktreeName("A".repeat(80))).toHaveLength(32);
  });
});
