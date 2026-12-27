import { describe, expect, it } from "vitest";
import type { EngineSkill } from "../../src/shared/engine-types";
import { filterSkills, skillScope, skillScopeLabel } from "../../src/renderer/skills";

const skill = (id: string, name: string, path: string, description = ""): EngineSkill => ({
  id,
  name,
  description,
  autoinvoke: false,
  path,
});

describe("skillScope", () => {
  it("marks skill URIs as built-in", () => {
    expect(skillScope(skill("a", "OpenCode", "skill://opencode/SKILL.md"), "/repo")).toBe(
      "builtin",
    );
  });

  it("marks skills under the project root as project", () => {
    expect(
      skillScope(skill("a", "demo", "/repo/.opencode/skills/demo/SKILL.md"), "/repo"),
    ).toBe("project");
    expect(
      skillScope(skill("a", "demo", "/repo/.opencode/skills/demo/SKILL.md"), "/repo/"),
    ).toBe("project");
  });

  it("marks everything else as global", () => {
    expect(
      skillScope(
        skill("a", "demo", "/home/me/.config/opencode/skills/demo/SKILL.md"),
        "/repo",
      ),
    ).toBe("global");
    expect(skillScope(skill("a", "demo", "/repo-other/x/SKILL.md"), "/repo")).toBe(
      "global",
    );
    expect(skillScope(skill("a", "demo", "/home/me/.agents/skills/x/SKILL.md"), null)).toBe(
      "global",
    );
  });

  it("labels each scope in words", () => {
    expect(skillScopeLabel("builtin")).toBe("Built-in");
    expect(skillScopeLabel("global")).toBe("Global");
    expect(skillScopeLabel("project")).toBe("Project");
  });
});

describe("filterSkills", () => {
  const list = [
    skill("1", "menuhost-next-story", "/home/me/.config/opencode/skills/menuhost/SKILL.md", "Implement the next story"),
    skill("2", "cavecrew", "/home/me/.agents/skills/cavecrew/SKILL.md", "Delegate to subagents"),
    skill("3", "safe-refactor", "/repo/.opencode/skills/safe/SKILL.md", "Preserve behavior"),
  ];

  it("returns everything for an empty query", () => {
    expect(filterSkills(list, "   ")).toEqual(list);
  });

  it("requires every token to match across name, description and path", () => {
    expect(filterSkills(list, "next story").map((item) => item.id)).toEqual(["1"]);
    expect(filterSkills(list, "subagents").map((item) => item.id)).toEqual(["2"]);
    expect(filterSkills(list, "repo safe").map((item) => item.id)).toEqual(["3"]);
    expect(filterSkills(list, "missing")).toEqual([]);
  });

  it("ranks name-prefix matches first", () => {
    const ranked = [
      skill("1", "other", "/x/other/SKILL.md", "safe refactor"),
      skill("2", "safe-refactor", "/x/safe/SKILL.md", ""),
    ];
    expect(filterSkills(ranked, "safe").map((item) => item.id)).toEqual(["2", "1"]);
  });
});
