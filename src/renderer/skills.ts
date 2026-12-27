/**
 * Skill picker helpers. Skills come from the engine's `skill.list`; the
 * renderer only decides their scope and filters the list.
 */

import type { EngineSkill } from "../shared/engine-types";

export type SkillScope = "builtin" | "global" | "project";

function normalizePath(path: string): string {
  return path.replace(/\\/gu, "/").replace(/\/+$/u, "");
}

/** Built-in skills use a `skill://` URI; a path under the project is project. */
export function skillScope(skill: EngineSkill, root: string | null): SkillScope {
  if (skill.path.startsWith("skill://")) {
    return "builtin";
  }
  const path = normalizePath(skill.path);
  const directory = root === null ? "" : normalizePath(root);
  if (
    directory.length > 0 &&
    (path === directory || path.startsWith(`${directory}/`))
  ) {
    return "project";
  }
  return "global";
}

export function skillScopeLabel(scope: SkillScope): string {
  switch (scope) {
    case "builtin":
      return "Built-in";
    case "project":
      return "Project";
    default:
      return "Global";
  }
}

/**
 * Every query token must appear in the name, description or path. Name-prefix
 * matches rank first, then name matches, then description/path matches.
 */
export function filterSkills(
  skills: readonly EngineSkill[],
  query: string,
): readonly EngineSkill[] {
  const tokens = query.trim().toLowerCase().split(/\s+/u).filter((token) => token.length > 0);
  if (tokens.length === 0) {
    return skills;
  }
  const first = tokens[0] ?? "";

  return skills
    .map((skill, index) => {
      const name = skill.name.toLowerCase();
      const haystack = [name, skill.description ?? "", skill.path].join(" ").toLowerCase();
      if (!tokens.every((token) => haystack.includes(token))) {
        return null;
      }
      const rank = name.startsWith(first) ? 0 : name.includes(first) ? 1 : 2;
      return { skill, rank, index };
    })
    .filter(
      (entry): entry is { readonly skill: EngineSkill; readonly rank: number; readonly index: number } =>
        entry !== null,
    )
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.skill);
}
