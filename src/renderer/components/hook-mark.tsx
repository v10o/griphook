import type { JSX } from "solid-js";

export interface HookMarkProps {
  readonly size?: number;
  /** The mark turns while an agent is working. */
  readonly spinning?: boolean;
  /** Alert state: stops and turns red when the run fails. */
  readonly failed?: boolean;
  readonly title?: string;
}

/**
 * Griphook's three-hook mark. The shape is a transparent alpha mask so the
 * CSS `currentColor` decides lime (idle/working) or red (failed); the whole
 * mark rotates while an agent works and pulses under reduced motion.
 */
export function HookMark(props: HookMarkProps): JSX.Element {
  const size = (): number => props.size ?? 16;
  return (
    <span
      class="gh-mark"
      classList={{ "is-working": props.spinning === true, "is-failed": props.failed === true }}
      style={{ width: `${String(size())}px`, height: `${String(size())}px` }}
      role={props.title === undefined ? undefined : "img"}
      aria-label={props.title}
      aria-hidden={props.title === undefined ? "true" : undefined}
    />
  );
}
