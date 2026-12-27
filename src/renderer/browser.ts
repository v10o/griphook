/**
 * Renderer-side helpers for the right-panel browser. The page itself is a
 * native Chromium view in the main process; these functions only describe
 * which panel tab is open, which files are worth previewing, and how to show
 * a local file URL compactly in the address bar.
 */

export type PanelTab = "environment" | "browser" | "terminal";

export const PANEL_TAB_STORAGE_KEY = "griphook.panelTab";
export const BROWSER_TAB_STORAGE_KEY = "griphook.browserTabOpen";
export const TERMINAL_TAB_STORAGE_KEY = "griphook.terminalTabOpen";

export function readPanelTab(storage: Storage): PanelTab {
  try {
    const value = storage.getItem(PANEL_TAB_STORAGE_KEY);
    return value === "browser" || value === "terminal" ? value : "environment";
  } catch {
    return "environment";
  }
}

export function writePanelTab(storage: Storage, tab: PanelTab): void {
  try {
    storage.setItem(PANEL_TAB_STORAGE_KEY, tab);
  } catch {
    // Storage can be unavailable; the tab still works for this run.
  }
}

/** The Browser tab is optional; the Environment tab is always present. */
export function readBrowserTabOpen(storage: Storage): boolean {
  try {
    return storage.getItem(BROWSER_TAB_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeBrowserTabOpen(storage: Storage, open: boolean): void {
  try {
    storage.setItem(BROWSER_TAB_STORAGE_KEY, String(open));
  } catch {
    // Storage can be unavailable; the tab still opens and closes for this run.
  }
}

/** The Terminal tab is optional and remembers whether it was last open. */
export function readTerminalTabOpen(storage: Storage): boolean {
  try {
    return storage.getItem(TERMINAL_TAB_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeTerminalTabOpen(storage: Storage, open: boolean): void {
  try {
    storage.setItem(TERMINAL_TAB_STORAGE_KEY, String(open));
  } catch {
    // Storage can be unavailable; the tab still opens and closes for this run.
  }
}

const PREVIEW_EXTENSIONS = new Set([
  "csv",
  "css",
  "gif",
  "htm",
  "html",
  "ico",
  "jpeg",
  "jpg",
  "js",
  "json",
  "jsonc",
  "log",
  "md",
  "pdf",
  "png",
  "svg",
  "txt",
  "webp",
  "xml",
]);

/** True when Chromium can usefully display this file in the panel. */
export function browserPreviewable(file: string): boolean {
  const base = file.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return false;
  }
  return PREVIEW_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

/** Show project files as relative paths; leave web URLs untouched. */
export function browserAddressLabel(url: string | null, root: string | null): string {
  if (url === null) {
    return "";
  }
  if (root === null || !url.startsWith("file://")) {
    return url;
  }

  try {
    const decoded = decodeURIComponent(new URL(url).pathname);
    // Windows file URLs carry a leading slash before the drive letter.
    const path = /^\/[A-Za-z]:\//u.test(decoded) ? decoded.slice(1) : decoded;
    const normalizedRoot = root.replace(/\\/gu, "/").replace(/\/+$/u, "");
    if (path === normalizedRoot) {
      return ".";
    }
    if (path.startsWith(`${normalizedRoot}/`)) {
      return path.slice(normalizedRoot.length + 1);
    }
  } catch {
    // Fall through to the raw URL.
  }
  return url;
}
