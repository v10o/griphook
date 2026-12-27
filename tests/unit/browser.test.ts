import { describe, expect, it } from "vitest";
import {
  BROWSER_TAB_STORAGE_KEY,
  PANEL_TAB_STORAGE_KEY,
  TERMINAL_TAB_STORAGE_KEY,
  browserAddressLabel,
  browserPreviewable,
  readBrowserTabOpen,
  readPanelTab,
  readTerminalTabOpen,
  writeBrowserTabOpen,
  writePanelTab,
  writeTerminalTabOpen,
} from "../../src/renderer/browser";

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

describe("panel tab", () => {
  it("defaults to the environment tab", () => {
    expect(readPanelTab(memoryStorage())).toBe("environment");
  });

  it("round-trips the browser tab", () => {
    const storage = memoryStorage();
    writePanelTab(storage, "browser");
    expect(storage.getItem(PANEL_TAB_STORAGE_KEY)).toBe("browser");
    expect(readPanelTab(storage)).toBe("browser");
  });

  it("round-trips the terminal tab", () => {
    const storage = memoryStorage();
    writePanelTab(storage, "terminal");
    expect(storage.getItem(PANEL_TAB_STORAGE_KEY)).toBe("terminal");
    expect(readPanelTab(storage)).toBe("terminal");
  });

  it("falls back when storage throws", () => {
    const storage = memoryStorage();
    storage.getItem = () => {
      throw new Error("blocked");
    };
    storage.setItem = () => {
      throw new Error("blocked");
    };
    expect(readPanelTab(storage)).toBe("environment");
    expect(() => writePanelTab(storage, "browser")).not.toThrow();
  });
});

describe("browser tab visibility", () => {
  it("starts closed", () => {
    expect(readBrowserTabOpen(memoryStorage())).toBe(false);
    expect(readTerminalTabOpen(memoryStorage())).toBe(false);
  });

  it("round-trips the terminal open state", () => {
    const storage = memoryStorage();
    writeTerminalTabOpen(storage, true);
    expect(storage.getItem(TERMINAL_TAB_STORAGE_KEY)).toBe("true");
    expect(readTerminalTabOpen(storage)).toBe(true);
    writeTerminalTabOpen(storage, false);
    expect(readTerminalTabOpen(storage)).toBe(false);
  });

  it("round-trips the open state", () => {
    const storage = memoryStorage();
    writeBrowserTabOpen(storage, true);
    expect(storage.getItem(BROWSER_TAB_STORAGE_KEY)).toBe("true");
    expect(readBrowserTabOpen(storage)).toBe(true);
    writeBrowserTabOpen(storage, false);
    expect(readBrowserTabOpen(storage)).toBe(false);
  });

  it("falls back when storage throws", () => {
    const storage = memoryStorage();
    storage.getItem = () => {
      throw new Error("blocked");
    };
    storage.setItem = () => {
      throw new Error("blocked");
    };
    expect(readBrowserTabOpen(storage)).toBe(false);
    expect(() => writeBrowserTabOpen(storage, true)).not.toThrow();
  });
});

describe("browserPreviewable", () => {
  it("accepts pages, images and text", () => {
    expect(browserPreviewable("docs/backlog.html")).toBe(true);
    expect(browserPreviewable("docs/diagram.svg")).toBe(true);
    expect(browserPreviewable("report.pdf")).toBe(true);
    expect(browserPreviewable("notes.md")).toBe(true);
  });

  it("rejects source code and extension-less paths", () => {
    expect(browserPreviewable("src/main/index.ts")).toBe(false);
    expect(browserPreviewable("Makefile")).toBe(false);
    expect(browserPreviewable("docs/backlog")).toBe(false);
  });
});

describe("browserAddressLabel", () => {
  it("shortens file URLs under the project root", () => {
    expect(
      browserAddressLabel("file:///home/me/repo/docs/backlog.html", "/home/me/repo"),
    ).toBe("docs/backlog.html");
  });

  it("handles encoded spaces and Windows drive letters", () => {
    expect(
      browserAddressLabel("file:///home/me/my%20repo/a.md", "/home/me/my repo"),
    ).toBe("a.md");
    expect(browserAddressLabel("file:///C:/repo/docs/a.html", "C:\\repo")).toBe(
      "docs/a.html",
    );
  });

  it("leaves web URLs untouched", () => {
    expect(browserAddressLabel("https://example.com/x", "/repo")).toBe(
      "https://example.com/x",
    );
    expect(browserAddressLabel(null, "/repo")).toBe("");
  });
});
