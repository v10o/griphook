import { For, Show, createMemo, createSignal, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import {
  parseInline,
  parseMarkdown,
  safeExternalHref,
  type InlineToken,
  type MarkdownBlock,
} from "./markdown";
import { fileReferenceFromCode } from "./file-links";

function openExternal(href: string): void {
  const safe = safeExternalHref(href);
  if (safe === null) {
    return;
  }
  void window.griphook?.system?.openExternal(safe).catch(() => undefined);
}

interface InlineProps {
  readonly text: string;
  readonly onOpenFile: (file: string) => void;
}

function Inline(props: InlineProps): JSX.Element {
  const tokens = createMemo(() => parseInline(props.text));

  function tokenView(token: InlineToken): JSX.Element {
    switch (token.type) {
      case "text":
        return <>{token.text}</>;
      case "code": {
        const reference = fileReferenceFromCode(token.text);
        if (reference === null) {
          return <code>{token.text}</code>;
        }
        return (
          <button
            class="file-link"
            type="button"
            title={`Open ${reference.file} in the editor`}
            onClick={() => props.onOpenFile(reference.file)}
          >
            <code>{token.text}</code>
          </button>
        );
      }
      case "strong":
        return <strong>{token.text}</strong>;
      case "em":
        return <em>{token.text}</em>;
      case "image":
        return (
          <span class="md-image" title={token.href}>
            [Image: {token.alt || token.href}]
          </span>
        );
      case "link": {
        const href = safeExternalHref(token.href);
        if (href === null) {
          return (
            <span class="md-link" title={token.href}>
              {token.text}
            </span>
          );
        }
        return (
          <a
            href={href}
            rel="noreferrer"
            onClick={(event) => {
              event.preventDefault();
              openExternal(href);
            }}
          >
            {token.text}
          </a>
        );
      }
    }
  }

  return <For each={tokens()}>{(token) => tokenView(token)}</For>;
}

function CodeBlock(props: { readonly language: string | null; readonly code: string }): JSX.Element {
  const [copied, setCopied] = createSignal(false);
  let timer: number | undefined;

  onCleanup(() => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
    }
  });

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(props.code);
      setCopied(true);
      if (timer !== undefined) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(() => {
        timer = undefined;
        setCopied(false);
      }, 1_500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div class="code-block">
      <div class="code-head">
        <span>{props.language ?? "text"}</span>
        <button
          class="code-copy"
          type="button"
          onClick={() => {
            void copy();
          }}
        >
          {copied() ? "Copied" : "Copy"}
        </button>
      </div>
      <pre>
        <code>{props.code}</code>
      </pre>
    </div>
  );
}

interface BlockViewProps {
  readonly block: MarkdownBlock;
  readonly onOpenFile: (file: string) => void;
}

function BlockView(props: BlockViewProps): JSX.Element {
  const block = props.block;

  switch (block.type) {
    case "heading":
      return (
        <div
          class={`md-heading md-h${String(Math.min(block.level, 4))}`}
          role="heading"
          aria-level={block.level}
        >
          <Inline text={block.text} onOpenFile={props.onOpenFile} />
        </div>
      );
    case "paragraph":
      return (
        <p>
          <Inline text={block.text} onOpenFile={props.onOpenFile} />
        </p>
      );
    case "code":
      return <CodeBlock language={block.language} code={block.code} />;
    case "blockquote":
      return (
        <blockquote>
          <Inline text={block.text} onOpenFile={props.onOpenFile} />
        </blockquote>
      );
    case "hr":
      return <hr />;
    case "list": {
      const items = (
        <For each={block.items}>
          {(item) => (
            <li>
              <Inline text={item} onOpenFile={props.onOpenFile} />
            </li>
          )}
        </For>
      );
      return (
        <Show when={block.ordered} fallback={<ul>{items}</ul>}>
          <ol>{items}</ol>
        </Show>
      );
    }
  }
}

export default function Markdown(props: {
  readonly text: string;
  readonly onOpenFile: (file: string) => void;
}): JSX.Element {
  const blocks = createMemo(() => parseMarkdown(props.text));
  return (
    <div class="markdown">
      <For each={blocks()}>
        {(block) => <BlockView block={block} onOpenFile={props.onOpenFile} />}
      </For>
    </div>
  );
}
