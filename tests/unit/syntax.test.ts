import { describe, expect, it } from "vitest";
import { tokenizeCode } from "../../src/renderer/syntax";

function kinds(text: string, language: string): { text: string; kind: string }[] {
  return tokenizeCode(text, language).map((token) => ({ text: token.text, kind: token.kind }));
}

describe("syntax tokenizer", () => {
  it("colours TypeScript keywords, strings, numbers and comments", () => {
    const tokens = kinds(
      'const port = 8080; const url = "http://x"; const server = new Server(); // note',
      "typescript",
    );
    expect(tokens).toContainEqual({ text: "const", kind: "keyword" });
    expect(tokens).toContainEqual({ text: "8080", kind: "number" });
    expect(tokens).toContainEqual({ text: '"http://x"', kind: "string" });
    expect(tokens).toContainEqual({ text: "// note", kind: "comment" });
    expect(tokens).toContainEqual({ text: "Server", kind: "type" });
  });

  it("colours type-like names and Python comments", () => {
    const tokens = kinds("def run(Server):  # start", "python");
    expect(tokens).toContainEqual({ text: "def", kind: "keyword" });
    expect(tokens).toContainEqual({ text: "Server", kind: "type" });
    expect(tokens).toContainEqual({ text: "# start", kind: "comment" });
  });

  it("handles JSON literals and YAML comments", () => {
    expect(kinds('{"ok": true, "n": 3}', "json")).toContainEqual({ text: "true", kind: "keyword" });
    expect(kinds('key: "value" # note', "yaml")).toContainEqual({ text: "# note", kind: "comment" });
  });

  it("marks markdown headings and inline code", () => {
    expect(kinds("## Summary", "markdown")).toEqual([{ text: "## Summary", kind: "keyword" }]);
    expect(kinds("Run `pnpm test` now", "markdown")).toContainEqual({
      text: "`pnpm test`",
      kind: "string",
    });
  });

  it("covers every language the diff view advertises", () => {
    const samples: ReadonlyArray<readonly [string, string]> = [
      ["typescript", "const port = 8080;"],
      ["javascript", "const port = 8080;"],
      ["python", "def run(port):"],
      ["go", "func main() {"],
      ["java", "public class Main {"],
      ["markdown", "## Summary"],
      ["yaml", "enabled: true"],
      ["json", '{"port": 8080}'],
    ];
    for (const [language, sample] of samples) {
      const coloured = kinds(sample, language).filter((token) => token.kind !== "plain");
      expect(coloured.length, language).toBeGreaterThan(0);
      expect(
        coloured.some((token) => token.kind === "keyword" || token.kind === "number"),
        language,
      ).toBe(true);
    }
  });

  it("falls back to plain text and survives unterminated strings", () => {
    expect(kinds("anything at all", "plain")).toEqual([{ text: "anything at all", kind: "plain" }]);
    expect(kinds('const x = "unterminated', "typescript")).toContainEqual({
      text: '"unterminated',
      kind: "string",
    });
  });
});
