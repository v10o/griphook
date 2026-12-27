import { describe, expect, it } from "vitest";
import type { EngineFileDiff } from "../../src/shared/engine-types";
import { parsePatch } from "../../src/renderer/diff-lines";
import {
  buildDiffChunks,
  defaultDiffFile,
  diffLanguage,
  diffNotice,
  groupDiffFiles,
  hunkHeader,
  isGeneratedFile,
  moveDiffSelection,
  normalizeDiffView,
  splitDiffLines,
} from "../../src/renderer/changes";

function diff(file: string, overrides: Partial<EngineFileDiff> = {}): EngineFileDiff {
  return {
    file,
    patch:
      "--- a/file\n+++ b/file\n@@ -1,3 +1,3 @@\n-one\n+two\n context\n context\n context\n",
    additions: 1,
    deletions: 1,
    status: "modified",
    more: false,
    ...overrides,
  };
}

describe("changes helpers", () => {
  it("classifies generated files", () => {
    expect(isGeneratedFile("pnpm-lock.yaml")).toBe(true);
    expect(isGeneratedFile("package-lock.json")).toBe(true);
    expect(isGeneratedFile("dist/app.js")).toBe(true);
    expect(isGeneratedFile("src/dist/app.js")).toBe(true);
    expect(isGeneratedFile("assets/app.min.js")).toBe(true);
    expect(isGeneratedFile("src/app.ts")).toBe(false);
    expect(isGeneratedFile("README.md")).toBe(false);
  });

  it("groups source before generated and keeps engine order", () => {
    const diffs = [diff("dist/app.js"), diff("src/a.ts"), diff("pnpm-lock.yaml"), diff("src/b.ts")];
    const groups = groupDiffFiles(diffs);
    expect(groups.source.map((file) => file.file)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(groups.generated.map((file) => file.file)).toEqual(["dist/app.js", "pnpm-lock.yaml"]);
    expect(defaultDiffFile(diffs)).toBe("src/a.ts");
    expect(defaultDiffFile([diff("dist/app.js")])).toBe("dist/app.js");
    expect(defaultDiffFile([])).toBeNull();
  });

  it("honours gitattributes-marked generated paths", () => {
    const diffs = [diff("src/api.generated.ts"), diff("src/app.ts")];
    const attributes = new Set(["src/api.generated.ts"]);
    const groups = groupDiffFiles(diffs, attributes);
    expect(groups.generated.map((file) => file.file)).toEqual(["src/api.generated.ts"]);
    expect(defaultDiffFile(diffs, attributes)).toBe("src/app.ts");
    expect(moveDiffSelection(diffs, "src/app.ts", 1, attributes)).toBe("src/api.generated.ts");
    expect(moveDiffSelection(diffs, "src/app.ts", 1)).toBe("src/app.ts");
  });

  it("moves selection through source and generated files", () => {
    const diffs = [diff("dist/app.js"), diff("src/a.ts"), diff("pnpm-lock.yaml"), diff("src/b.ts")];
    expect(moveDiffSelection(diffs, "src/a.ts", 1)).toBe("src/b.ts");
    expect(moveDiffSelection(diffs, "src/b.ts", 1)).toBe("dist/app.js");
    expect(moveDiffSelection(diffs, "dist/app.js", 1)).toBe("pnpm-lock.yaml");
    expect(moveDiffSelection(diffs, "src/a.ts", -1)).toBe("src/a.ts");
    expect(moveDiffSelection(diffs, "missing", 1)).toBe("src/a.ts");
    expect(moveDiffSelection([], null, 1)).toBeNull();
  });

  it("normalises the remembered view", () => {
    expect(normalizeDiffView("split")).toBe("split");
    expect(normalizeDiffView("unified")).toBe("unified");
    expect(normalizeDiffView("nonsense")).toBe("unified");
    expect(normalizeDiffView(null)).toBe("unified");
  });

  it("pairs removed and added lines for the split view", () => {
    const lines = parsePatch(
      "--- a/x\n+++ b/x\n@@ -1,3 +1,4 @@\n-old\n+new\n+extra\n same\n tail\n",
    );
    const rows = splitDiffLines(lines);
    const changes = rows.filter((row) => row.kind === "change");
    expect(changes[0]).toMatchObject({
      old: { text: "old", kind: "del", line: 1 },
      new: { text: "new", kind: "add", line: 1 },
    });
    expect(changes[1]).toMatchObject({
      old: null,
      new: { text: "extra", kind: "add", line: 2 },
    });
    expect(changes[2]).toMatchObject({
      old: { text: "same", kind: "context" },
      new: { text: "same", kind: "context" },
    });
  });

  it("formats hunk headers with a range and label", () => {
    const [hunk] = parsePatch("@@ -120,7 +120,9 @@ function run() {\n");
    expect(hunk).toBeDefined();
    if (hunk !== undefined) {
      expect(hunkHeader(hunk)).toEqual({ range: "-120,7 +120,9", label: "function run() {" });
    }
  });

  it("folds long unchanged runs and long new files", () => {
    const context = Array.from({ length: 12 }, (_, index) => ({
      kind: "context" as const,
      text: `line ${String(index)}`,
      oldLine: index + 1,
      newLine: index + 1,
    }));
    const chunks = buildDiffChunks(context, { newFile: false });
    expect(chunks.map((chunk) => chunk.kind)).toEqual(["lines", "collapsed", "lines"]);
    const collapsed = chunks[1];
    if (collapsed?.kind === "collapsed") {
      expect(collapsed.hidden).toHaveLength(6);
    }

    const added = Array.from({ length: 45 }, (_, index) => ({
      kind: "add" as const,
      text: `row ${String(index)}`,
      oldLine: null,
      newLine: index + 1,
    }));
    const newFileChunks = buildDiffChunks(added, { newFile: true });
    expect(newFileChunks).toHaveLength(2);
    expect(newFileChunks[0]?.kind === "lines" && newFileChunks[0].lines).toHaveLength(40);
    expect(newFileChunks[1]).toMatchObject({ kind: "collapsed" });
  });

  it("recognises diff languages and summaries", () => {
    expect(diffLanguage("a.ts")).toBe("typescript");
    expect(diffLanguage("a.py")).toBe("python");
    expect(diffLanguage("a.yml")).toBe("yaml");
    expect(diffLanguage("a.txt")).toBe("plain");

    expect(diffNotice(diff("a.bin", { patch: "Binary files a/a.bin and b/a.bin differ\n" }))).toMatchObject({
      kind: "binary",
    });
    expect(diffNotice(diff("a.ts", { patch: "x".repeat(1_000_001), additions: 1, deletions: 0 }))).toMatchObject({
      kind: "large",
    });
    expect(diffNotice(diff("a.ts"))).toBeNull();
  });
});
