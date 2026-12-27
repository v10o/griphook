import { describe, expect, it } from "vitest";
import { createNavigationHistory } from "../../src/renderer/navigation-history";

describe("createNavigationHistory", () => {
  it("walks back and forward over screens and sessions", () => {
    const history = createNavigationHistory();
    history.push({ sessionId: "session-1" });
    history.push({ sessionId: "session-2" });
    history.push({ sessionId: "session-3" });

    expect(history.back()).toEqual({ sessionId: "session-2" });
    expect(history.canGoBack()).toBe(true);
    expect(history.back()).toEqual({ sessionId: "session-1" });
    expect(history.canGoBack()).toBe(false);
    expect(history.back()).toBeNull();

    expect(history.canGoForward()).toBe(true);
    expect(history.forward()).toEqual({ sessionId: "session-2" });
    expect(history.forward()).toEqual({ sessionId: "session-3" });
    expect(history.forward()).toBeNull();
  });

  it("drops forward entries when a new screen is pushed", () => {
    const history = createNavigationHistory();
    history.push({ sessionId: null });
    history.push({ sessionId: "session-1" });
    history.push({ sessionId: "session-2" });
    expect(history.back()).toEqual({ sessionId: "session-1" });

    history.push({ sessionId: null });
    expect(history.canGoForward()).toBe(false);
    expect(history.forward()).toBeNull();
    expect(history.back()).toEqual({ sessionId: "session-1" });
  });

  it("ignores a repeated entry and caps the stored list", () => {
    const history = createNavigationHistory(3);
    history.push({ sessionId: "session-1" });
    history.push({ sessionId: "session-1" });
    expect(history.canGoBack()).toBe(false);

    history.push({ sessionId: "session-2" });
    history.push({ sessionId: "session-3" });
    history.push({ sessionId: "session-4" });

    expect(history.back()).toEqual({ sessionId: "session-3" });
    expect(history.back()).toEqual({ sessionId: "session-2" });
    expect(history.back()).toBeNull();
  });
});
