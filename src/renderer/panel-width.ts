/**
 * The right panel's width is a renderer preference, persisted like the other
 * `griphook.*` keys. The design default is 288px; the clamp keeps enough room
 * for the rail and conversation column on narrower windows.
 */

export const PANEL_WIDTH_KEY = "griphook.panelWidth";
export const PANEL_WIDTH_DEFAULT = 288;
export const PANEL_WIDTH_MIN = 240;
export const PANEL_WIDTH_MAX = 720;

/** Space the rail and main column need before the panel starts to give way. */
const RESERVED_WIDTH = 640;

export function panelWidthMax(viewportWidth: number): number {
  if (!Number.isFinite(viewportWidth)) {
    return PANEL_WIDTH_MAX;
  }
  return Math.max(
    PANEL_WIDTH_MIN,
    Math.min(PANEL_WIDTH_MAX, Math.round(viewportWidth - RESERVED_WIDTH)),
  );
}

export function clampPanelWidth(width: number, viewportWidth: number): number {
  const value = Number.isFinite(width) ? width : PANEL_WIDTH_DEFAULT;
  return Math.round(
    Math.min(Math.max(value, PANEL_WIDTH_MIN), panelWidthMax(viewportWidth)),
  );
}

function viewportWidth(): number {
  const value = (globalThis as { readonly innerWidth?: unknown }).innerWidth;
  return typeof value === "number" && Number.isFinite(value) ? value : 1280;
}

export function readPanelWidth(storage: Storage, viewport = viewportWidth()): number {
  try {
    const raw = storage.getItem(PANEL_WIDTH_KEY);
    if (raw === null) {
      return clampPanelWidth(PANEL_WIDTH_DEFAULT, viewport);
    }
    const value = Number(raw);
    return Number.isFinite(value) ? clampPanelWidth(value, viewport) : PANEL_WIDTH_DEFAULT;
  } catch {
    return PANEL_WIDTH_DEFAULT;
  }
}

export function writePanelWidth(storage: Storage, width: number): void {
  try {
    storage.setItem(PANEL_WIDTH_KEY, String(Math.round(width)));
  } catch {
    // Storage can be unavailable; the panel still resizes for this run.
  }
}
