import { describe, expect, it } from "vitest";
import { toNativeViewBounds } from "../../src/main/browser/bounds";

describe("toNativeViewBounds", () => {
  it("keeps the rect unchanged at 100% zoom", () => {
    expect(
      toNativeViewBounds({ left: 100, top: 50, width: 400, height: 600 }, 1, 1280, 800),
    ).toEqual({ x: 100, y: 50, width: 400, height: 600 });
  });

  it("scales CSS pixels to DIP when the app is zoomed", () => {
    expect(
      toNativeViewBounds(
        { left: 896.72, top: 122.21, width: 487.3, height: 712.4 },
        1.2,
        1700,
        1100,
      ),
    ).toEqual({ x: 1076, y: 147, width: 585, height: 855 });
  });

  it("clamps the view to the window content area", () => {
    expect(
      toNativeViewBounds({ left: 1200, top: 700, width: 400, height: 400 }, 1, 1280, 800),
    ).toEqual({ x: 1200, y: 700, width: 80, height: 100 });
    expect(
      toNativeViewBounds({ left: -20, top: -5, width: 400, height: 400 }, 1, 1280, 800),
    ).toEqual({ x: 0, y: 0, width: 400, height: 400 });
  });

  it("falls back to 1 for an invalid zoom factor", () => {
    for (const zoom of [0, Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      expect(
        toNativeViewBounds({ left: 10, top: 20, width: 30, height: 40 }, zoom, 100, 100),
      ).toEqual({ x: 10, y: 20, width: 30, height: 40 });
    }
  });

  it("returns a zero-sized view when the slot is outside the window", () => {
    expect(
      toNativeViewBounds({ left: 200, top: 0, width: 50, height: 50 }, 1, 200, 100),
    ).toEqual({ x: 200, y: 0, width: 0, height: 50 });
  });
});
