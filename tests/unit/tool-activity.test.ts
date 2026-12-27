import { describe, expect, it } from "vitest";
import type { EngineToolRun } from "../../src/shared/engine-types";
import {
  editDiff,
  readRange,
  shellTail,
  splitToolTarget,
  toolDetails,
  toolTag,
  toolTarget,
} from "../../src/renderer/tool-activity";

function makeTool(overrides: Partial<EngineToolRun> = {}): EngineToolRun {
  return {
    toolCallId: "call-1",
    tool: "bash",
    input: { command: "pnpm test" },
    status: "ok",
    output: "Tests passed",
    error: null,
    ...overrides,
  };
}

describe("toolTag", () => {
  it("maps engine tool names onto the timeline tags", () => {
    expect(toolTag("bash")).toBe("SHELL");
    expect(toolTag("Read")).toBe("READ");
    expect(toolTag("glob")).toBe("LIST");
    expect(toolTag("multiedit")).toBe("EDIT");
    expect(toolTag("webfetch")).toBe("FETCH");
    expect(toolTag("todowrite")).toBe("PLAN");
  });

  it("falls back to an uppercased name for unknown tools", () => {
    expect(toolTag("somethingelse")).toBe("SOMETH");
  });
});

describe("toolTarget", () => {
  it("prefers the command, then the path and URL", () => {
    expect(toolTarget({ command: "git status", path: "src/app.ts" })).toBe("git status");
    expect(toolTarget({ path: "src/app.ts" })).toBe("src/app.ts");
    expect(toolTarget({ url: "https://example.com" })).toBe("https://example.com");
  });

  it("summarizes an input that has no known key", () => {
    expect(toolTarget({ lines: 4 })).toBe('{ "lines": 4 }');
  });
});

describe("splitToolTarget", () => {
  it("dims the project root prefix of a path", () => {
    expect(splitToolTarget("/work/ledger/src/app.ts", "/work/ledger")).toEqual({
      prefix: "/work/ledger",
      rest: "/src/app.ts",
    });
  });

  it("leaves paths outside the root whole", () => {
    expect(splitToolTarget("/other/src/app.ts", "/work/ledger")).toEqual({
      prefix: "",
      rest: "/other/src/app.ts",
    });
  });

  it("handles a missing root", () => {
    expect(splitToolTarget("pnpm test", null)).toEqual({ prefix: "", rest: "pnpm test" });
  });
});

describe("toolDetails", () => {
  it("shows a duration when the run has timestamps", () => {
    expect(toolDetails(makeTool({ startedAt: 1_000, endedAt: 2_400 }))).toEqual(["1.4s"]);
    expect(toolDetails(makeTool({ startedAt: 1_000, endedAt: 1_120 }))).toEqual(["120ms"]);
  });

  it("counts added and removed lines for an edit", () => {
    const patch = "--- a/app.ts\n+++ b/app.ts\n@@ -1,2 +1,2 @@\n-old\n+new\n+extra";
    expect(toolDetails(makeTool({ tool: "edit", output: patch }))).toEqual(["+2 −1"]);
  });

  it("counts non-empty output lines for reads and lists", () => {
    expect(toolDetails(makeTool({ tool: "read", output: "a\nb\n\nc\n" }))).toEqual([
      "3 lines",
    ]);
  });

  it("has nothing to add for a plain shell command", () => {
    expect(toolDetails(makeTool())).toEqual([]);
  });
});

describe("shellTail", () => {
  it("keeps the last 200 lines and reports the hidden count", () => {
    const output = Array.from({ length: 250 }, (_, index) => `line ${String(index)}`).join("\n");
    const tail = shellTail(output);
    expect(tail.lines).toHaveLength(200);
    expect(tail.lines[0]).toBe("line 50");
    expect(tail.hidden).toBe(50);
  });

  it("keeps short output intact", () => {
    expect(shellTail("a\nb")).toEqual({ lines: ["a", "b"], hidden: 0 });
  });
});

describe("readRange", () => {
  it("turns an offset and limit into a line range", () => {
    expect(readRange({ offset: 119, limit: 60 })).toBe("Lines 120–179");
  });

  it("returns null without a usable range", () => {
    expect(readRange({ offset: 3 })).toBeNull();
    expect(readRange("src/app.ts")).toBeNull();
  });
});

describe("editDiff", () => {
  it("parses a unified patch from an edit tool", () => {
    const patch = "@@ -1,1 +1,2 @@\n same\n+added";
    const lines = editDiff(makeTool({ tool: "edit", output: patch }));
    expect(lines?.map((line) => line.kind)).toEqual(["hunk", "context", "add"]);
  });

  it("returns null for non-edit output", () => {
    expect(editDiff(makeTool({ output: "@@ -1 +1 @@\n+x" }))).toBeNull();
    expect(editDiff(makeTool({ tool: "edit", output: "Wrote 3 files" }))).toBeNull();
  });
});
