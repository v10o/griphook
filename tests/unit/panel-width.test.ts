import { describe, expect, it } from "vitest";
import {
  PANEL_WIDTH_DEFAULT,
  PANEL_WIDTH_KEY,
  PANEL_WIDTH_MIN,
  clampPanelWidth,
  panelWidthMax,
  readPanelWidth,
  writePanelWidth,
} from "../../src/renderer/panel-width";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: () => {
      values.clear();
    },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("panel width", () => {
  it("defaults to the design width", () => {
    expect(readPanelWidth(memoryStorage(), 1600)).toBe(PANEL_WIDTH_DEFAULT);
  });

  it("reads and clamps a stored width", () => {
    expect(readPanelWidth(memoryStorage({ [PANEL_WIDTH_KEY]: "500" }), 1600)).toBe(500);
    expect(readPanelWidth(memoryStorage({ [PANEL_WIDTH_KEY]: "100" }), 1600)).toBe(
      PANEL_WIDTH_MIN,
    );
    expect(readPanelWidth(memoryStorage({ [PANEL_WIDTH_KEY]: "900" }), 1600)).toBe(720);
    expect(readPanelWidth(memoryStorage({ [PANEL_WIDTH_KEY]: "600" }), 1200)).toBe(560);
  });

  it("ignores corrupt values and storage failures", () => {
    expect(readPanelWidth(memoryStorage({ [PANEL_WIDTH_KEY]: "wide" }), 1600)).toBe(
      PANEL_WIDTH_DEFAULT,
    );

    const storage = memoryStorage();
    storage.getItem = () => {
      throw new Error("blocked");
    };
    storage.setItem = () => {
      throw new Error("blocked");
    };
    expect(readPanelWidth(storage, 1600)).toBe(PANEL_WIDTH_DEFAULT);
    expect(() => writePanelWidth(storage, 400)).not.toThrow();
  });

  it("clamps against the viewport and the maximum", () => {
    expect(panelWidthMax(1600)).toBe(720);
    expect(panelWidthMax(1200)).toBe(560);
    expect(panelWidthMax(1000)).toBe(360);
    expect(panelWidthMax(300)).toBe(PANEL_WIDTH_MIN);

    expect(clampPanelWidth(Number.NaN, 1600)).toBe(PANEL_WIDTH_DEFAULT);
    expect(clampPanelWidth(400.6, 1600)).toBe(401);
  });

  it("writes a rounded value", () => {
    const storage = memoryStorage();
    writePanelWidth(storage, 412.4);
    expect(storage.getItem(PANEL_WIDTH_KEY)).toBe("412");
  });
});
