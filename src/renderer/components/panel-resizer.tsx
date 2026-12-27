import type { JSX } from "solid-js";
import {
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_MIN,
  clampPanelWidth,
  panelWidthMax,
} from "../panel-width";

export interface PanelResizerProps {
  readonly width: number;
  /** Called continuously while dragging, already clamped. */
  readonly onChange: (width: number) => void;
  /** Persist the current width (pointer up, keyboard step, double click). */
  readonly onCommit: () => void;
  /** Begin/end the drag; the browser view hides while this is true. */
  readonly onResizeStart: () => void;
  readonly onResizeEnd: () => void;
}

/**
 * The vertical divider between the conversation and the right panel. Dragging
 * left widens the panel. Keyboard users can focus it and use the arrow keys,
 * Home/End, and Shift for larger steps; double-click restores the default.
 */
export function PanelResizer(props: PanelResizerProps): JSX.Element {
  let frame = 0;

  function begin(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();

    const startX = event.clientX;
    const startWidth = props.width;
    let latestX = startX;
    props.onResizeStart();
    document.body.classList.add("is-resizing-panel");

    const handle = event.currentTarget;
    if (handle instanceof HTMLElement) {
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort; the window listeners still work.
      }
    }

    const onMove = (move: PointerEvent): void => {
      latestX = move.clientX;
      if (frame !== 0) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        props.onChange(
          clampPanelWidth(startWidth + (startX - latestX), window.innerWidth),
        );
      });
    };

    const finish = (): void => {
      if (frame !== 0) {
        window.cancelAnimationFrame(frame);
        frame = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      document.body.classList.remove("is-resizing-panel");
      props.onResizeEnd();
      props.onCommit();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function step(event: KeyboardEvent): void {
    const size = event.shiftKey ? 64 : 16;
    let next = props.width;
    switch (event.key) {
      case "ArrowLeft":
        next += size;
        break;
      case "ArrowRight":
        next -= size;
        break;
      case "Home":
        next = PANEL_WIDTH_MIN;
        break;
      case "End":
        next = panelWidthMax(window.innerWidth);
        break;
      default:
        return;
    }
    event.preventDefault();
    props.onChange(clampPanelWidth(next, window.innerWidth));
    props.onCommit();
  }

  return (
    <div
      class="panel-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the right panel"
      aria-valuemin={PANEL_WIDTH_MIN}
      aria-valuemax={panelWidthMax(typeof window === "undefined" ? 1280 : window.innerWidth)}
      aria-valuenow={props.width}
      tabIndex={0}
      title="Drag to resize · double-click to reset"
      onPointerDown={(event) => begin(event)}
      onKeyDown={(event) => step(event)}
      onDblClick={() => {
        props.onChange(PANEL_WIDTH_DEFAULT);
        props.onCommit();
      }}
    />
  );
}
