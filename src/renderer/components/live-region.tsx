import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import type { JSX } from "solid-js";

export interface LiveRegionProps {
  readonly text: () => string;
  readonly streaming: () => boolean;
}

/**
 * Announces the streaming reply in polite chunks. Only text that arrived since
 * the previous tick is placed in the region, so a screen reader reads roughly
 * every two seconds instead of every delta.
 */
export function LiveRegion(props: LiveRegionProps): JSX.Element {
  const [chunk, setChunk] = createSignal("");
  // A memo keeps the effect from restarting on every text flush; the inner
  // signal changes constantly, but the boolean only flips at turn boundaries.
  const streaming = createMemo(() => props.streaming());
  let announced = 0;

  createEffect(() => {
    if (!streaming()) {
      untrack(() => {
        announced = props.text().length;
      });
      setChunk("");
      return;
    }
    const timer = window.setInterval(() => {
      const full = props.text();
      if (full.length <= announced) {
        return;
      }
      setChunk(full.slice(announced));
      announced = full.length;
    }, 2_000);
    onCleanup(() => window.clearInterval(timer));
  });

  return (
    <div class="visually-hidden" aria-live="polite" aria-atomic="true">
      {chunk()}
    </div>
  );
}
