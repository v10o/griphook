/** Contracts for the right-panel terminal. The PTY lives in the engine. */

export interface TerminalEnsureInput {
  readonly directory: string;
  readonly cols: number;
  readonly rows: number;
  readonly title?: string;
}

export interface TerminalSessionInfo {
  readonly id: string;
  readonly title: string;
  readonly cwd: string;
  /** Output produced before this attach, replayed into the terminal. */
  readonly replay: string;
}

export type TerminalEvent =
  | { readonly type: "output"; readonly id: string; readonly data: string }
  | { readonly type: "exit"; readonly id: string; readonly code: number | null }
  | { readonly type: "title"; readonly id: string; readonly title: string };

export const TERMINAL_CHANNELS = {
  ensure: "terminal:ensure",
  write: "terminal:write",
  resize: "terminal:resize",
  close: "terminal:close",
  /** Pushed to every window with terminal output and lifecycle events. */
  event: "terminal:event",
} as const;

export interface TerminalApi {
  /** Attach to the terminal for this directory, creating it on first use. */
  ensure(input: TerminalEnsureInput): Promise<TerminalSessionInfo>;
  write(id: string, data: string): Promise<void>;
  resize(id: string, cols: number, rows: number): Promise<void>;
  close(id: string): Promise<void>;
  onEvent(listener: (event: TerminalEvent) => void): () => void;
}
