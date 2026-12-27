import { Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { BrowserBounds, BrowserState } from "../../shared/browser-types";
import { browserAddressLabel } from "../browser";

export interface BrowserPanelProps {
  readonly state: BrowserState;
  /** The open session's directory, used to shorten file URLs. */
  readonly root: string | null;
  /** A full-window scrim (dialog, search, shortcuts) is covering the shell. */
  readonly obscured: boolean;
  readonly onNavigate: (input: string) => void;
  readonly onBack: () => void;
  readonly onForward: () => void;
  readonly onReload: () => void;
  readonly onStop: () => void;
  readonly onOpenFile: () => void;
  /** Position the native view over the slot; null hides it. */
  readonly onBounds: (bounds: BrowserBounds | null) => void;
}

function boundsKey(bounds: BrowserBounds | null): string {
  return bounds === null
    ? "hidden"
    : `${String(bounds.left)},${String(bounds.top)},${String(bounds.width)},${String(bounds.height)}`;
}

/**
 * The renderer side of the embedded browser. A transparent slot marks where
 * the main process should place its native Chromium view; the toolbar stays
 * in the DOM above it. The view is hidden whenever a modal scrim covers the
 * shell, because native views paint above the renderer.
 */
export function BrowserPanel(props: BrowserPanelProps): JSX.Element {
  const [draft, setDraft] = createSignal(browserAddressLabel(props.state.url, props.root));
  let slot: HTMLDivElement | undefined;
  let lastBounds = "";
  let shownUrl = props.state.url;

  const sync = (): void => {
    if (slot === undefined) {
      return;
    }
    const rect = slot.getBoundingClientRect();
    const visible =
      !props.obscured && props.state.url !== null && rect.width > 0 && rect.height > 0;
    const bounds: BrowserBounds | null = visible
      ? {
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
      : null;

    const key = boundsKey(bounds);
    if (key === lastBounds) {
      return;
    }
    lastBounds = key;
    props.onBounds(bounds);
  };

  // Do not overwrite what the user is typing when only loading or title state
  // changes; the address follows the page only after a real navigation.
  createEffect(() => {
    const url = props.state.url;
    if (url === shownUrl) {
      return;
    }
    shownUrl = url;
    setDraft(browserAddressLabel(url, props.root));
  });

  // Bounds depend on the slot's size and position, which change when the rail,
  // window, panel or a modal changes the layout.
  createEffect(() => {
    void props.state.url;
    void props.obscured;
    void props.root;
    sync();
  });

  onMount(() => {
    const onResize = (): void => sync();
    let timer: number | undefined;
    let observer: ResizeObserver | undefined;

    window.addEventListener("resize", onResize);
    timer = window.setInterval(sync, 250);
    if (typeof ResizeObserver !== "undefined" && slot !== undefined) {
      observer = new ResizeObserver(onResize);
      observer.observe(slot);
    }
    sync();

    onCleanup(() => {
      window.removeEventListener("resize", onResize);
      if (timer !== undefined) {
        window.clearInterval(timer);
      }
      observer?.disconnect();
      props.onBounds(null);
    });
  });

  function submit(): void {
    const value = draft().trim();
    if (value.length > 0) {
      props.onNavigate(value);
    }
  }

  return (
    <div class="browser-tab">
      <div class="browser-toolbar">
        <button
          class="browser-nav"
          type="button"
          title="Back"
          aria-label="Back"
          disabled={!props.state.canGoBack}
          onClick={() => props.onBack()}
        >
          ←
        </button>
        <button
          class="browser-nav"
          type="button"
          title="Forward"
          aria-label="Forward"
          disabled={!props.state.canGoForward}
          onClick={() => props.onForward()}
        >
          →
        </button>
        <Show
          when={props.state.loading}
          fallback={
            <button
              class="browser-nav"
              type="button"
              title="Reload"
              aria-label="Reload"
              onClick={() => props.onReload()}
            >
              ⟳
            </button>
          }
        >
          <button
            class="browser-nav"
            type="button"
            title="Stop loading"
            aria-label="Stop loading"
            onClick={() => props.onStop()}
          >
            ■
          </button>
        </Show>
        <form
          class="browser-address"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <input
            class="mono"
            value={draft()}
            title={props.state.title}
            aria-label="Browser address"
            placeholder="URL or project file"
            spellcheck={false}
            autocomplete="off"
            autocapitalize="off"
            onInput={(event) => setDraft(event.currentTarget.value)}
          />
        </form>
        <button
          class="browser-open"
          type="button"
          title="Open a project file"
          aria-label="Open a project file"
          onClick={() => props.onOpenFile()}
        >
          Open
        </button>
      </div>
      <Show when={props.state.error}>
        {(message) => (
          <p class="browser-error" role="alert">
            {message()}
          </p>
        )}
      </Show>
      <div
        class="browser-slot"
        ref={(element) => {
          slot = element;
        }}
      >
        <Show when={props.state.url === null}>
          <div class="browser-placeholder">
            <p>Preview a generated page, or type a URL.</p>
            <button
              class="button button-small button-quiet"
              type="button"
              onClick={() => props.onOpenFile()}
            >
              Open file…
            </button>
          </div>
        </Show>
      </div>
    </div>
  );
}
