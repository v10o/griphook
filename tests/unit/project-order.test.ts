import { describe, expect, it } from "vitest";
import { moveProjectPath } from "../../src/renderer/project-order";

describe("moveProjectPath", () => {
  it("moves a project down to the target position", () => {
    expect(moveProjectPath(["a", "b", "c"], "a", "c")).toEqual(["b", "c", "a"]);
  });

  it("moves a project up to the target position", () => {
    expect(moveProjectPath(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
  });

  it("leaves the order alone for the same or an unknown path", () => {
    const order = ["a", "b"];
    expect(moveProjectPath(order, "a", "a")).toBe(order);
    expect(moveProjectPath(order, "missing", "a")).toBe(order);
    expect(moveProjectPath(order, "a", "missing")).toBe(order);
  });
});
