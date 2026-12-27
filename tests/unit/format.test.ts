import { describe, expect, it } from "vitest";
import { formatDuration } from "../../src/renderer/format";

describe("formatDuration", () => {
  it("renders seconds under a minute", () => {
    expect(formatDuration(0)).toBe("0s");
    expect(formatDuration(1_400)).toBe("1s");
    expect(formatDuration(59_999)).toBe("59s");
  });

  it("pads seconds once minutes are shown", () => {
    expect(formatDuration(60_000)).toBe("1m 00s");
    expect(formatDuration(72_000)).toBe("1m 12s");
    expect(formatDuration(243_000)).toBe("4m 03s");
  });

  it("never renders a negative duration", () => {
    expect(formatDuration(-5_000)).toBe("0s");
  });
});
