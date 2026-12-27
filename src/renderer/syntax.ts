/**
 * Line-local syntax tokenising for diff rows. This is not a parser: it colours
 * keywords, strings, comments, numbers and type-like names so a diff reads
 * faster. Multi-line comments and template interpolation stay plain.
 */
export type CodeTokenKind = "plain" | "keyword" | "string" | "comment" | "number" | "type";

export interface CodeToken {
  readonly text: string;
  readonly kind: CodeTokenKind;
}

const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  typescript: [
    "abstract", "as", "async", "await", "break", "case", "catch", "class", "const",
    "continue", "declare", "default", "delete", "do", "else", "enum", "export",
    "extends", "false", "finally", "for", "from", "function", "if", "implements",
    "import", "in", "instanceof", "interface", "keyof", "let", "namespace", "new",
    "null", "of", "private", "protected", "public", "readonly", "return", "satisfies",
    "static", "super", "switch", "this", "throw", "true", "try", "type", "typeof",
    "undefined", "var", "void", "while", "yield",
  ],
  javascript: [
    "async", "await", "break", "case", "catch", "class", "const", "continue",
    "debugger", "default", "delete", "do", "else", "export", "extends", "false",
    "finally", "for", "from", "function", "if", "import", "in", "instanceof",
    "let", "new", "null", "of", "return", "static", "super", "switch", "this",
    "throw", "true", "try", "typeof", "undefined", "var", "void", "while", "yield",
  ],
  python: [
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def",
    "del", "elif", "else", "except", "False", "finally", "for", "from", "global",
    "if", "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass",
    "raise", "return", "True", "try", "while", "with", "yield",
  ],
  go: [
    "break", "case", "chan", "const", "continue", "default", "defer", "else",
    "fallthrough", "false", "for", "func", "go", "goto", "if", "import", "interface",
    "map", "nil", "package", "range", "return", "select", "struct", "switch", "true",
    "type", "var",
  ],
  java: [
    "abstract", "boolean", "break", "case", "catch", "char", "class", "continue",
    "default", "do", "double", "else", "enum", "extends", "false", "final", "finally",
    "float", "for", "if", "implements", "import", "instanceof", "int", "interface",
    "long", "new", "null", "package", "private", "protected", "public", "return",
    "short", "static", "super", "switch", "this", "throw", "throws", "true", "try",
    "void", "while",
  ],
  yaml: ["false", "null", "true"],
  json: ["false", "null", "true"],
};

const IDENTIFIER_START = /[A-Za-z_$]/u;
const IDENTIFIER_PART = /[A-Za-z0-9_$]/u;
const DIGIT = /[0-9]/u;

function push(tokens: CodeToken[], text: string, kind: CodeTokenKind): void {
  if (text.length === 0) {
    return;
  }
  const last = tokens.at(-1);
  if (last !== undefined && last.kind === kind) {
    tokens[tokens.length - 1] = { text: last.text + text, kind };
    return;
  }
  tokens.push({ text, kind });
}

function tokenizeMarkdown(text: string): CodeToken[] {
  const heading = /^#{1,6}\s.*$/u.exec(text);
  if (heading !== null) {
    return [{ text, kind: "keyword" }];
  }
  const tokens: CodeToken[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index] ?? "";
    if (char === "`") {
      const end = text.indexOf("`", index + 1);
      if (end !== -1) {
        push(tokens, text.slice(index, end + 1), "string");
        index = end + 1;
        continue;
      }
    }
    if (text.startsWith("**", index)) {
      const end = text.indexOf("**", index + 2);
      if (end !== -1) {
        push(tokens, text.slice(index, end + 2), "type");
        index = end + 2;
        continue;
      }
    }
    const nextSpecial = text.slice(index + 1).search(/[`*]/u);
    const end = nextSpecial === -1 ? text.length : index + 1 + nextSpecial;
    push(tokens, text.slice(index, end), "plain");
    index = end;
  }
  return tokens;
}

export function tokenizeCode(text: string, language: string): readonly CodeToken[] {
  if (language === "plain" || text.length === 0) {
    return [{ text, kind: "plain" }];
  }
  if (language === "markdown") {
    return tokenizeMarkdown(text);
  }

  const keywords = new Set(KEYWORDS[language] ?? []);
  const tokens: CodeToken[] = [];
  let index = 0;

  while (index < text.length) {
    const char = text[index] ?? "";
    const rest = text.slice(index);

    if (language !== "python" && language !== "yaml" && rest.startsWith("//")) {
      push(tokens, rest, "comment");
      break;
    }
    if (language !== "python" && language !== "yaml" && rest.startsWith("/*")) {
      const end = text.indexOf("*/", index + 2);
      push(tokens, end === -1 ? rest : text.slice(index, end + 2), "comment");
      index = end === -1 ? text.length : end + 2;
      continue;
    }
    if ((language === "python" || language === "yaml") && char === "#") {
      push(tokens, rest, "comment");
      break;
    }
    if (char === '"' || char === "'" || char === "`") {
      let cursor = index + 1;
      while (cursor < text.length) {
        const current = text[cursor];
        if (current === "\\") {
          cursor += 2;
          continue;
        }
        if (current === char) {
          cursor += 1;
          break;
        }
        cursor += 1;
      }
      push(tokens, text.slice(index, cursor), "string");
      index = cursor;
      continue;
    }
    if (DIGIT.test(char)) {
      let cursor = index + 1;
      while (cursor < text.length && /[0-9._xXa-fA-F]/u.test(text[cursor] ?? "")) {
        cursor += 1;
      }
      push(tokens, text.slice(index, cursor), "number");
      index = cursor;
      continue;
    }
    if (IDENTIFIER_START.test(char)) {
      let cursor = index + 1;
      while (cursor < text.length && IDENTIFIER_PART.test(text[cursor] ?? "")) {
        cursor += 1;
      }
      const word = text.slice(index, cursor);
      const kind: CodeTokenKind = keywords.has(word)
        ? "keyword"
        : /^[A-Z]/u.test(word)
          ? "type"
          : "plain";
      push(tokens, word, kind);
      index = cursor;
      continue;
    }
    push(tokens, char, "plain");
    index += 1;
  }

  return tokens;
}
