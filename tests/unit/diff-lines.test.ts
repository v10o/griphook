import { describe, expect, it } from "vitest";
import { diffSign, parsePatch } from "../../src/renderer/diff-lines";

const PATCH = [
  "--- a/apps/runner/src/auth.ts",
  "+++ b/apps/runner/src/auth.ts",
  "@@ -44,4 +44,4 @@ apps/runner/src/auth.ts",
  "   const session = await verify(token);",
  "-  log.debug(\"session ok\", { token, session });",
  "+  log.debug(\"session ok\", { sessionId: session.id });",
  "   return session;",
].join("\n");

describe("parsePatch", () => {
  it("tracks old and new line numbers across a hunk", () => {
    const lines = parsePatch(PATCH);
    const body = lines.filter((line) => line.kind !== "meta" && line.kind !== "hunk");

    expect(body.map((line) => [line.kind, line.oldLine, line.newLine])).toEqual([
      ["context", 44, 44],
      ["del", 45, null],
      ["add", null, 45],
      ["context", 46, 46],
    ]);
  });

  it("strips the diff marker from added and removed lines", () => {
    const lines = parsePatch(PATCH);
    expect(lines.find((line) => line.kind === "del")?.text).toBe(
      '  log.debug("session ok", { token, session });',
    );
    expect(lines.find((line) => line.kind === "add")?.text).toBe(
      '  log.debug("session ok", { sessionId: session.id });',
    );
  });

  it("keeps file headers and hunk headers as meta rows", () => {
    const lines = parsePatch(PATCH);
    expect(lines[0]?.kind).toBe("meta");
    expect(lines[1]?.kind).toBe("meta");
    expect(lines[2]?.kind).toBe("hunk");
    expect(lines[2]?.oldLine).toBeNull();
  });

  it("restarts numbering for a second hunk", () => {
    const lines = parsePatch(
      ["@@ -1,1 +1,1 @@", "-old", "+new", "@@ -10,1 +20,1 @@", "-older", "+newer"].join("\n"),
    );
    const removals = lines.filter((line) => line.kind === "del");

    expect(removals.map((line) => line.oldLine)).toEqual([1, 10]);
    expect(lines.filter((line) => line.kind === "add").map((line) => line.newLine)).toEqual([
      1, 20,
    ]);
  });

  it("labels rows for the renderer", () => {
    expect(diffSign("add")).toBe("+");
    expect(diffSign("del")).toBe("−");
    expect(diffSign("context")).toBe(" ");
    expect(diffSign("hunk")).toBe("");
  });

  it("does not add a row for the newline a patch ends with", () => {
    const terminated = parsePatch(`${PATCH}\n`);
    const unterminated = parsePatch(PATCH);

    expect(terminated).toEqual(unterminated);
    expect(terminated.at(-1)?.kind).toBe("context");
  });
});
