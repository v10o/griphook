import { describe, expect, it } from "vitest";
import type { EngineContextUsage } from "../../src/shared/engine-types";
import { CONTEXT_SEGMENTS, contextMeter } from "../../src/renderer/context";

function usage(overrides: Partial<EngineContextUsage> = {}): EngineContextUsage {
  return {
    estimatedTotal: 31_000,
    limit: 128_000,
    measured: 0,
    lastOutput: 0,
    lastReasoning: 0,
    compacted: false,
    compactionCount: 0,
    buckets: [],
    ...overrides,
  };
}

describe("contextMeter", () => {
  it("fills one segment per tenth and shows the share", () => {
    const meter = contextMeter(usage());
    expect(meter.label).toBe("31k of 128k");
    expect(meter.share).toBe("24%");
    expect(meter.filled).toBe(3);
    expect(meter.nearLimit).toBe(false);
    expect(meter.available).toBe(true);
  });

  it("warns at 80% of the window", () => {
    const meter = contextMeter(usage({ estimatedTotal: 102_400 }));
    expect(meter.share).toBe("80%");
    expect(meter.filled).toBe(8);
    expect(meter.nearLimit).toBe(true);
  });

  it("stays at ten segments past the window limit", () => {
    const meter = contextMeter(usage({ estimatedTotal: 140_000 }));
    expect(meter.share).toBe("109%");
    expect(meter.filled).toBe(CONTEXT_SEGMENTS);
    expect(meter.nearLimit).toBe(true);
  });

  it("prefers the provider's measured count over the estimate", () => {
    const meter = contextMeter(usage({ estimatedTotal: 5_000, measured: 9_000 }));
    expect(meter.tokens).toBe(9_000);
    expect(meter.label).toBe("9k of 128k");
  });

  it("reports an unknown window without a bar", () => {
    const meter = contextMeter(usage({ estimatedTotal: 7_189, limit: 0 }));
    expect(meter.available).toBe(false);
    expect(meter.share).toBeNull();
    expect(meter.filled).toBe(0);
    expect(meter.label).toBe("7.2k tokens · window unknown");
  });

  it("draws no segment for an empty conversation", () => {
    const meter = contextMeter(usage({ estimatedTotal: 0 }));
    expect(meter.filled).toBe(0);
    expect(meter.share).toBe("0%");
  });
});
