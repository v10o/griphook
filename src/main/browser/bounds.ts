import type { BrowserBounds } from "../../shared/browser-types";

export interface NativeViewBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

/**
 * Convert a renderer rectangle into the DIP coordinates `View.setBounds`
 * expects.
 *
 * `getBoundingClientRect()` is in CSS pixels. At the default zoom those equal
 * DIP, but after Ctrl+Plus the page is zoomed and the whole renderer rect is
 * smaller than its on-screen size. Multiplying by the host webContents' zoom
 * factor keeps the native view aligned; otherwise a zoomed app places the view
 * too far left and too small.
 */
export function toNativeViewBounds(
  bounds: BrowserBounds,
  zoom: number,
  contentWidth: number,
  contentHeight: number,
): NativeViewBounds {
  const factor = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const x = clamp(Math.round(bounds.left * factor), 0, contentWidth);
  const y = clamp(Math.round(bounds.top * factor), 0, contentHeight);
  const width = clamp(Math.round(bounds.width * factor), 0, contentWidth - x);
  const height = clamp(Math.round(bounds.height * factor), 0, contentHeight - y);
  return { x, y, width, height };
}
