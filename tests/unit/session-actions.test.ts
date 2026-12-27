import { describe, expect, it } from "vitest";
import type { EngineMessage } from "../../src/shared/engine-types";
import { forkBoundary } from "../../src/renderer/session-actions";

function message(id: string, role: "user" | "assistant", text: string): EngineMessage {
  return { id, role, text, reasoning: "", tools: [], createdAt: 1 };
}

describe("forkBoundary", () => {
  it("uses the engine id when the transcript already carries it", () => {
    const engine = [message("msg-1", "user", "first"), message("msg-2", "assistant", "done")];
    expect(forkBoundary(engine, engine, "msg-1")).toBe("msg-1");
  });

  it("aligns a locally sent prompt with the engine's own id by text and turn", () => {
    const display = [
      message("local-1", "user", "first"),
      message("local-2", "assistant", "done"),
      message("local-3", "user", "second"),
    ];
    const engine = [
      message("msg-1", "user", "first"),
      message("msg-2", "assistant", "done"),
      message("msg-3", "user", "second"),
    ];

    expect(forkBoundary(display, engine, "local-3")).toBe("msg-3");
  });

  it("picks the matching occurrence when the same prompt repeats", () => {
    const display = [
      message("local-1", "user", "run the tests"),
      message("local-2", "user", "run the tests"),
    ];
    const engine = [message("msg-1", "user", "run the tests"), message("msg-2", "user", "run the tests")];

    expect(forkBoundary(display, engine, "local-2")).toBe("msg-2");
  });

  it("returns null when the transcript has no such message", () => {
    expect(forkBoundary([], [message("msg-1", "user", "first")], "local-9")).toBeNull();
  });

  it("returns null when the engine has no matching prompt", () => {
    const display = [message("local-1", "user", "never sent")];
    expect(forkBoundary(display, [], "local-1")).toBeNull();
  });
});
