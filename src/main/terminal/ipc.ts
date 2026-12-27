import { BrowserWindow } from "electron";
import { handleIpc } from "../ipc-guard";
import type { SessionController } from "../session/session-controller";
import type { TerminalEnsureInput } from "../../shared/terminal-types";
import { TERMINAL_CHANNELS } from "../../shared/terminal-types";

function requireString(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string`);
  }
  return value;
}

function requireSize(value: unknown, label: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label} must be an integer between ${String(min)} and ${String(max)}`);
  }
  return value;
}

function parseEnsure(input: unknown): TerminalEnsureInput {
  if (typeof input !== "object" || input === null) {
    throw new Error("terminal input must be an object");
  }
  const record = input as Record<string, unknown>;
  const directory = requireString(record["directory"], "directory");
  const cols = requireSize(record["cols"], "cols", 2, 500);
  const rows = requireSize(record["rows"], "rows", 1, 200);
  const title = record["title"];
  if (title !== undefined && typeof title !== "string") {
    throw new Error("title must be a string");
  }
  return {
    directory,
    cols,
    rows,
    ...(typeof title === "string" && title.trim().length > 0 ? { title: title.trim() } : {}),
  };
}

export function registerTerminalIpc(controller: SessionController): void {
  controller.onTerminalEvent((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(TERMINAL_CHANNELS.event, event);
      }
    }
  });

  handleIpc(TERMINAL_CHANNELS.ensure, (_event, input: unknown) =>
    controller.ensureTerminal(parseEnsure(input)),
  );

  handleIpc(TERMINAL_CHANNELS.write, (_event, id: unknown, data: unknown) => {
    if (typeof data !== "string") {
      throw new Error("terminal data must be a string");
    }
    return controller.writeTerminal(requireString(id, "terminal id"), data.slice(0, 100_000));
  });

  handleIpc(
    TERMINAL_CHANNELS.resize,
    (_event, id: unknown, cols: unknown, rows: unknown) =>
      controller.resizeTerminal(
        requireString(id, "terminal id"),
        requireSize(cols, "cols", 2, 500),
        requireSize(rows, "rows", 1, 200),
      ),
  );

  handleIpc(TERMINAL_CHANNELS.close, (_event, id: unknown) =>
    controller.closeTerminal(requireString(id, "terminal id")),
  );
}
