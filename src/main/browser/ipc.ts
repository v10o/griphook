import { BrowserWindow } from "electron";
import { handleIpc } from "../ipc-guard";
import { BROWSER_CHANNELS, type BrowserBounds } from "../../shared/browser-types";
import type { BrowserController } from "./browser-controller";

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`browser bounds.${key} must be a number`);
  }
  return Math.round(value);
}

function parseBounds(value: unknown): BrowserBounds | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("browser bounds must be an object or null");
  }
  const record = value as Record<string, unknown>;
  return {
    left: readNumber(record, "left"),
    top: readNumber(record, "top"),
    width: Math.max(0, readNumber(record, "width")),
    height: Math.max(0, readNumber(record, "height")),
  };
}

export function registerBrowserIpc(controller: BrowserController): void {
  controller.onState((state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send(BROWSER_CHANNELS.event, state);
      }
    }
  });

  handleIpc(BROWSER_CHANNELS.navigate, (_event, input: unknown, root: unknown) => {
    return controller.navigate(requireString(input, "url"), requireString(root, "project root"));
  });

  handleIpc(BROWSER_CHANNELS.back, () => {
    controller.back();
  });

  handleIpc(BROWSER_CHANNELS.forward, () => {
    controller.forward();
  });

  handleIpc(BROWSER_CHANNELS.reload, () => {
    controller.reload();
  });

  handleIpc(BROWSER_CHANNELS.stop, () => {
    controller.stop();
  });

  handleIpc(BROWSER_CHANNELS.setBounds, (_event, bounds: unknown) => {
    controller.setBounds(parseBounds(bounds));
  });

  handleIpc(BROWSER_CHANNELS.state, () => controller.getState());
}
