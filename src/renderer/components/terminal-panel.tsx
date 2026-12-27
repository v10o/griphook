import { createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { TerminalApi, TerminalEvent } from "../../shared/terminal-types";

export interface TerminalPanelProps {
  readonly directory: string;
  readonly terminal: TerminalApi;
  readonly active: boolean;
}

/**
 * xterm.js view over an engine-hosted PTY. The PTY lives in the main process
 * and outlives this component, so hiding the panel or switching tabs keeps the
 * shell running and reattaches with its replay buffer.
 */
export function TerminalPanel(props: TerminalPanelProps): JSX.Element {
  let host: HTMLDivElement | undefined;
  let term: Terminal | undefined;
  let fitAddon: FitAddon | undefined;
  let observer: ResizeObserver | undefined;
  let unsubscribe: (() => void) | undefined;
  let dataDisposable: { dispose(): void } | undefined;
  let terminalId: string | null = null;
  let request = 0;
  const [exited, setExited] = createSignal(false);

  const fit = (): void => {
    if (host === undefined || fitAddon === undefined || term === undefined) {
      return;
    }
    if (host.clientWidth === 0 || host.clientHeight === 0) {
      return;
    }
    try {
      fitAddon.fit();
    } catch {
      // A hidden or mid-layout host cannot be measured; the next resize fixes it.
    }
  };

  const resize = (): void => {
    if (terminalId === null || term === undefined) {
      return;
    }
    void props.terminal.resize(terminalId, term.cols, term.rows).catch(() => undefined);
  };

  const handle = (event: TerminalEvent): void => {
    if (event.id !== terminalId) {
      return;
    }
    if (event.type === "output") {
      term?.write(event.data);
    } else if (event.type === "exit") {
      setExited(true);
      term?.write("\r\n\x1b[38;5;244m[process exited]\x1b[0m\r\n");
    }
  };

  const connect = async (directory: string): Promise<void> => {
    if (term === undefined) {
      return;
    }
    const ticket = ++request;
    setExited(false);
    term.reset();
    terminalId = null;
    fit();
    const info = await props.terminal
      .ensure({
        directory,
        cols: term.cols,
        rows: term.rows,
        title: `Terminal · ${directory.split(/[\\/]/u).pop() ?? directory}`,
      })
      .catch((error: unknown) => {
        term?.write(`\x1b[31mCould not open a terminal: ${String(error)}\x1b[0m\r\n`);
        return null;
      });
    if (info === null || ticket !== request || term === undefined) {
      return;
    }
    terminalId = info.id;
    if (info.replay.length > 0) {
      term.write(info.replay);
    }
    fit();
    resize();
    if (props.active) {
      term.focus();
    }
  };

  onMount(() => {
    term = new Terminal({
      cursorBlink: true,
      fontFamily:
        'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
      fontSize: 12,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: {
        background: "#030304",
        foreground: "#cfcfd6",
        cursor: "#38e0c8",
        cursorAccent: "#030304",
        selectionBackground: "#243a38",
        black: "#030304",
        red: "#e07a45",
        green: "#8fbf87",
        yellow: "#e0af64",
        blue: "#7aa7d6",
        magenta: "#c792ea",
        cyan: "#38e0c8",
        white: "#e4e4ea",
        brightBlack: "#5c5c66",
        brightRed: "#f0956a",
        brightGreen: "#a8e6ac",
        brightYellow: "#e8c98a",
        brightBlue: "#9cc0e8",
        brightMagenta: "#d9a8f0",
        brightCyan: "#6ff0dd",
        brightWhite: "#f7f7fa",
      },
    });
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    if (host !== undefined) {
      term.open(host);
    }
    fit();

    unsubscribe = props.terminal.onEvent(handle);
    dataDisposable = term.onData((data) => {
      if (terminalId !== null) {
        void props.terminal.write(terminalId, data).catch(() => undefined);
      }
    });
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== "keydown") {
        return true;
      }
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.shiftKey && event.key.toLowerCase() === "v") {
        void navigator.clipboard
          .readText()
          .then((text) => {
            if (terminalId !== null && text.length > 0) {
              void props.terminal.write(terminalId, text);
            }
          })
          .catch(() => undefined);
        return false;
      }
      if (
        modifier &&
        event.shiftKey &&
        event.key.toLowerCase() === "c" &&
        term !== undefined &&
        term.hasSelection()
      ) {
        void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
        return false;
      }
      return true;
    });

    observer = new ResizeObserver(() => {
      fit();
      resize();
    });
    if (host !== undefined) {
      observer.observe(host);
    }
    void document.fonts.ready.then(() => {
      fit();
      resize();
    });

    onCleanup(() => {
      request += 1;
      observer?.disconnect();
      dataDisposable?.dispose();
      unsubscribe?.();
      term?.dispose();
      term = undefined;
      fitAddon = undefined;
    });
  });

  createEffect(() => {
    const directory = props.directory;
    if (term !== undefined) {
      void connect(directory);
    }
  });

  createEffect(() => {
    if (!props.active) {
      return;
    }
    window.requestAnimationFrame(() => {
      fit();
      resize();
      term?.focus();
    });
  });

  return (
    <div class="panel-terminal">
      <div
        class="panel-terminal-host"
        ref={(element) => {
          host = element;
        }}
      />
      {exited() ? (
        <p class="panel-terminal-note">
          This shell exited. Close and reopen the Terminal tab to start a new one.
        </p>
      ) : null}
    </div>
  );
}
