import type { JSX } from "solid-js";

export interface StatusChipProps {
  readonly label: string;
  readonly dot: string;
  readonly tone: string;
}

export function StatusChip(props: StatusChipProps): JSX.Element {
  return (
    <span class={props.tone}>
      <span class={`dot ${props.dot}`} aria-hidden="true" />
      {props.label}
    </span>
  );
}
