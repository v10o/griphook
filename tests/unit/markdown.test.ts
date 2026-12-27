import { describe, expect, it } from "vitest";
import { parseInline, parseMarkdown, safeExternalHref } from "../../src/renderer/markdown";

describe("Markdown parser", () => {
  it("parses headings, lists, quotes, and fenced code", () => {
    const blocks = parseMarkdown(
      "## Summary\n\n- one\n- two\n\n> quoted\n\n```ts\nconst ok = true;\n```",
    );

    expect(blocks).toEqual([
      { type: "heading", level: 2, text: "Summary" },
      { type: "list", ordered: false, items: ["one", "two"] },
      { type: "blockquote", text: "quoted" },
      { type: "code", language: "ts", code: "const ok = true;" },
    ]);
  });

  it("keeps an unclosed fence as a code block (streaming-safe)", () => {
    const blocks = parseMarkdown("```ts\nconst ok = true;");
    expect(blocks).toEqual([{ type: "code", language: "ts", code: "const ok = true;" }]);
  });

  it("parses inline code, emphasis, links, and images", () => {
    expect(parseInline("**bold** _em_ `code` [site](https://example.com) ![alt](https://x.test/a.png)")).toEqual([
      { type: "strong", text: "bold" },
      { type: "text", text: " " },
      { type: "em", text: "em" },
      { type: "text", text: " " },
      { type: "code", text: "code" },
      { type: "text", text: " " },
      { type: "link", text: "site", href: "https://example.com" },
      { type: "text", text: " " },
      { type: "image", alt: "alt", href: "https://x.test/a.png" },
    ]);
  });

  it("keeps underscore identifiers, paths, and env-style names literal", () => {
    expect(parseInline("read_config_file()")).toEqual([
      { type: "text", text: "read_config_file()" },
    ]);
    expect(parseInline("snake_case_name")).toEqual([{ type: "text", text: "snake_case_name" }]);
    expect(parseInline("a_b_c")).toEqual([{ type: "text", text: "a_b_c" }]);
    expect(parseInline("/home/user/my_dir/file_name.txt")).toEqual([
      { type: "text", text: "/home/user/my_dir/file_name.txt" },
    ]);
  });

  it("keeps asterisks literal in arithmetic and argument lists", () => {
    expect(parseInline("2*3*4")).toEqual([{ type: "text", text: "2*3*4" }]);

    const tokens = parseInline("*args and **kwargs");
    expect(tokens.some((token) => token.type === "em" || token.type === "strong")).toBe(false);
    expect(tokens).toEqual([{ type: "text", text: "*args and **kwargs" }]);
  });

  it("still parses strong and emphasis at word boundaries", () => {
    expect(parseInline("_em_")).toEqual([{ type: "em", text: "em" }]);
    expect(parseInline("*em*")).toEqual([{ type: "em", text: "em" }]);
    expect(parseInline("**bold**")).toEqual([{ type: "strong", text: "bold" }]);
    expect(parseInline("__bold__")).toEqual([{ type: "strong", text: "bold" }]);
  });

  it("allows emphasis next to punctuation and inside brackets", () => {
    expect(parseInline("(*note*)")).toEqual([
      { type: "text", text: "(" },
      { type: "em", text: "note" },
      { type: "text", text: ")" },
    ]);
    expect(parseInline('"**bold**,"')).toEqual([
      { type: "text", text: '"' },
      { type: "strong", text: "bold" },
      { type: "text", text: ',"' },
    ]);
    expect(parseInline("[*em*]")).toEqual([
      { type: "text", text: "[" },
      { type: "em", text: "em" },
      { type: "text", text: "]" },
    ]);
  });

  it("keeps raw HTML as text and rejects non-http links", () => {
    expect(parseInline("<script>alert(1)</script>")).toEqual([
      { type: "text", text: "<script>alert(1)</script>" },
    ]);
    expect(safeExternalHref("javascript:alert(1)")).toBeNull();
    expect(safeExternalHref("file:///etc/passwd")).toBeNull();
    expect(safeExternalHref("https://example.com/a")).toBe("https://example.com/a");
  });
});
