export type MarkdownBlock =
  | { readonly type: "heading"; readonly level: number; readonly text: string }
  | { readonly type: "paragraph"; readonly text: string }
  | { readonly type: "code"; readonly language: string | null; readonly code: string }
  | { readonly type: "list"; readonly ordered: boolean; readonly items: readonly string[] }
  | { readonly type: "blockquote"; readonly text: string }
  | { readonly type: "hr" };

export type InlineToken =
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "code"; readonly text: string }
  | { readonly type: "strong"; readonly text: string }
  | { readonly type: "em"; readonly text: string }
  | { readonly type: "link"; readonly text: string; readonly href: string }
  | { readonly type: "image"; readonly alt: string; readonly href: string };

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/u;
const HEADING = /^(#{1,6})\s+(.+)$/u;
const HR = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u;
const LIST = /^\s*(?:([-*+])|(\d+)\.)\s+(.+)$/u;
const QUOTE = /^\s*>\s?(.*)$/u;
const INLINE =
  /(`([^`\n]+)`|!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_)/gu;
const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * An emphasis match only counts when it sits on word boundaries, so identifiers,
 * paths, and arithmetic such as `read_config_file()`, `/tmp/a_b/c.txt`, `2*3*4`,
 * and `*args`/`**kwargs` stay literal.
 */
function isValidEmphasis(
  input: string,
  match: RegExpExecArray,
  delimiter: string,
  width: number,
): boolean {
  const start = match.index;
  const end = start + match[0].length;
  const before = input.charAt(start - 1);
  const after = input.charAt(end);

  if (WORD_CHAR.test(before) || WORD_CHAR.test(after)) {
    return false;
  }
  // A delimiter that is part of a longer run (e.g. the first `*` of `**`) must
  // not be treated as a single-delimiter boundary.
  if (before === delimiter || after === delimiter) {
    return false;
  }

  const inner = match[0].slice(width, match[0].length - width);
  return inner.length > 0 && !/^\s|\s$/u.test(inner);
}

function blockStart(line: string): boolean {
  return FENCE.test(line) || HEADING.test(line) || HR.test(line) || LIST.test(line) || QUOTE.test(line);
}

export function parseMarkdown(input: string): MarkdownBlock[] {
  const lines = input.replace(/\r\n?/gu, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? "";

    if (line.trim().length === 0) {
      index += 1;
      continue;
    }

    const fence = line.match(FENCE);
    if (fence !== null) {
      const marker = fence[1] ?? "```";
      const info = (fence[2] ?? "").trim();
      const language = info.length === 0 ? null : (info.split(/\s+/u)[0] ?? null);
      const close = new RegExp(`^\\s*${marker[0]}{${String(marker.length)},}\\s*$`, "u");
      index += 1;
      const code: string[] = [];
      while (index < lines.length && !close.test(lines[index] ?? "")) {
        code.push(lines[index] ?? "");
        index += 1;
      }
      if (index < lines.length) {
        index += 1;
      }
      blocks.push({ type: "code", language, code: code.join("\n") });
      continue;
    }

    const heading = line.match(HEADING);
    if (heading !== null) {
      blocks.push({
        type: "heading",
        level: heading[1]?.length ?? 1,
        text: (heading[2] ?? "").trim(),
      });
      index += 1;
      continue;
    }

    if (HR.test(line)) {
      blocks.push({ type: "hr" });
      index += 1;
      continue;
    }

    if (QUOTE.test(line)) {
      const quote: string[] = [];
      while (index < lines.length) {
        const match = (lines[index] ?? "").match(QUOTE);
        if (match === null) {
          break;
        }
        quote.push(match[1] ?? "");
        index += 1;
      }
      blocks.push({ type: "blockquote", text: quote.join("\n") });
      continue;
    }

    const list = line.match(LIST);
    if (list !== null) {
      const ordered = list[2] !== undefined;
      const items: string[] = [];
      while (index < lines.length) {
        const match = (lines[index] ?? "").match(LIST);
        if (match === null || (match[2] !== undefined) !== ordered) {
          break;
        }
        items.push((match[3] ?? "").trim());
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length) {
      const current = lines[index] ?? "";
      if (current.trim().length === 0 || (paragraph.length > 0 && blockStart(current))) {
        break;
      }
      paragraph.push(current);
      index += 1;
    }
    blocks.push({ type: "paragraph", text: paragraph.join("\n").trim() });
  }

  return blocks;
}

export function parseInline(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  INLINE.lastIndex = 0;
  while ((match = INLINE.exec(input)) !== null) {
    const code = match[2];
    const imageAlt = match[3];
    const imageHref = match[4];
    const linkText = match[5];
    const linkHref = match[6];
    const strongStar = match[7];
    const strongUnderscore = match[8];
    const emStar = match[9];
    const emUnderscore = match[10];
    const isStrong = strongStar !== undefined || strongUnderscore !== undefined;
    const isEm = emStar !== undefined || emUnderscore !== undefined;

    if (isStrong || isEm) {
      const delimiter = strongStar !== undefined || emStar !== undefined ? "*" : "_";
      const width = isStrong ? 2 : 1;
      if (!isValidEmphasis(input, match, delimiter, width)) {
        // Resume one character later so a usable delimiter inside this match is
        // still considered, and leave the rejected run as plain text.
        INLINE.lastIndex = match.index + 1;
        continue;
      }
    }

    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: input.slice(lastIndex, match.index) });
    }

    if (code !== undefined) {
      tokens.push({ type: "code", text: code });
    } else if (imageAlt !== undefined && imageHref !== undefined) {
      tokens.push({ type: "image", alt: imageAlt, href: imageHref });
    } else if (linkText !== undefined && linkHref !== undefined) {
      tokens.push({ type: "link", text: linkText, href: linkHref });
    } else if (strongStar !== undefined || strongUnderscore !== undefined) {
      tokens.push({ type: "strong", text: strongStar ?? strongUnderscore ?? "" });
    } else if (emStar !== undefined || emUnderscore !== undefined) {
      tokens.push({ type: "em", text: emStar ?? emUnderscore ?? "" });
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", text: input.slice(lastIndex) });
  }

  return tokens;
}

export function safeExternalHref(href: string): string | null {
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
