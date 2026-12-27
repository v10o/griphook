import { describe, expect, it } from "vitest";
import {
  fileSearchEntry,
  rankSearchEntries,
  searchScore,
  type SearchEntry,
} from "../../src/renderer/search";

function entry(id: string, label: string, detail = ""): SearchEntry {
  return { id, label, detail };
}

describe("search ranking", () => {
  it("ranks exact labels, prefixes and word starts above substring matches", () => {
    const entries = [
      entry("contains", "Redesign handbook"),
      entry("word", "API design"),
      entry("prefix", "Design tokens"),
      entry("exact", "design"),
      entry("detail", "Colour work", "design references"),
    ];
    expect(rankSearchEntries(entries, "design").map((item) => item.id)).toEqual([
      "exact",
      "prefix",
      "word",
      "contains",
      "detail",
    ]);
  });

  it("matches every token in any order and prefers phrase matches", () => {
    expect(searchScore("Design API", "", "api design")).toBeGreaterThan(0);
    expect(searchScore("Design API", "", "design api")).toBeGreaterThan(
      searchScore("Design API", "", "design"),
    );
    expect(searchScore("Design API", "", "missing")).toBe(0);
  });

  it("matches directories and keeps engine order for ties and empty queries", () => {
    const entries = [
      entry("a", "index.ts", "src/renderer"),
      entry("b", "index.ts", "src/main"),
      entry("c", "README.md", ""),
    ];
    expect(rankSearchEntries(entries, "renderer").map((item) => item.id)).toEqual([
      "a",
    ]);
    expect(rankSearchEntries(entries, "index").map((item) => item.id)).toEqual(["a", "b"]);
    expect(rankSearchEntries(entries, "").map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("returns at most five results per group", () => {
    const entries = Array.from({ length: 12 }, (_, index) =>
      entry(String(index), `Session ${String(index)}`),
    );
    expect(rankSearchEntries(entries, "session")).toHaveLength(5);
    expect(rankSearchEntries(entries, "session", 3)).toHaveLength(3);
  });

  it("ranks 5,000 sessions within the 100 ms interaction budget", () => {
    const entries = Array.from({ length: 5_000 }, (_, index) =>
      entry(
        String(index),
        `Refactor the ${String(index)} module`,
        index % 2 === 0 ? "src/renderer" : "src/main",
      ),
    );
    const started = performance.now();
    const results = rankSearchEntries(entries, "refactor renderer");
    const duration = performance.now() - started;
    expect(results).toHaveLength(5);
    expect(duration).toBeLessThan(100);
  });

  it("derives file labels and dimmed directories", () => {
    expect(fileSearchEntry("src/renderer/search.ts")).toEqual({
      id: "src/renderer/search.ts",
      label: "search.ts",
      detail: "src/renderer",
    });
    expect(fileSearchEntry("README.md")).toEqual({
      id: "README.md",
      label: "README.md",
      detail: "",
    });
  });
});
