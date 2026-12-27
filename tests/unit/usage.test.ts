import { describe, expect, it } from "vitest";
import {
  countedTokens,
  dayKey,
  emptyLedger,
  formatTokens,
  parseTokenLimit,
  readUsageLedger,
  recordUsage,
  usageMeter,
  usageToday,
  writeUsageLedger,
} from "../../src/renderer/usage";
import type { UsageStorage } from "../../src/renderer/usage";
import type { EngineTokenUsage } from "../../src/shared/engine-types";

const MORNING = new Date(2026, 5, 9, 10, 0, 0).getTime();
const AFTERNOON = new Date(2026, 5, 9, 15, 30, 0).getTime();
const NEXT_DAY = new Date(2026, 5, 10, 0, 30, 0).getTime();

function usage(input: number, output: number, reasoning = 0): EngineTokenUsage {
  return { input, output, reasoning, cacheRead: 9_000, cacheWrite: 700 };
}

class MemoryStorage implements UsageStorage {
  readonly values = new Map<string, string>();

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value);
  }
}

const throwingStorage: UsageStorage = {
  getItem: () => {
    throw new Error("storage unavailable");
  },
  setItem: () => {
    throw new Error("storage unavailable");
  },
};

describe("countedTokens", () => {
  it("counts input, output and reasoning but not cached tokens", () => {
    expect(countedTokens(usage(1_000, 200, 50))).toBe(1_250);
  });
});

describe("dayKey", () => {
  it("uses the local calendar day", () => {
    expect(dayKey(MORNING)).toBe("2026-06-09");
    expect(dayKey(NEXT_DAY)).toBe("2026-06-10");
  });
});

describe("recordUsage", () => {
  it("counts a session created today from zero", () => {
    let ledger = emptyLedger(MORNING);
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(2_000, 300),
      createdAt: new Date(2026, 5, 9, 9, 0, 0).getTime(),
      now: MORNING,
    });

    expect(usageToday(ledger, MORNING)).toBe(2_300);
  });

  it("counts only new tokens for a session that started before today", () => {
    let ledger = emptyLedger(MORNING);
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(5_000, 800),
      createdAt: new Date(2026, 5, 8, 16, 0, 0).getTime(),
      now: MORNING,
    });
    expect(usageToday(ledger, MORNING)).toBe(0);

    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(6_000, 950),
      createdAt: new Date(2026, 5, 8, 16, 0, 0).getTime(),
      now: AFTERNOON,
    });
    expect(usageToday(ledger, AFTERNOON)).toBe(1_150);
  });

  it("adds up every session seen today", () => {
    let ledger = emptyLedger(MORNING);
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(1_000, 100),
      createdAt: MORNING,
      now: MORNING,
    });
    ledger = recordUsage(ledger, {
      sessionId: "session-2",
      tokens: usage(500, 50),
      createdAt: MORNING,
      now: MORNING,
    });

    expect(usageToday(ledger, MORNING)).toBe(1_650);
  });

  it("ignores a lower cumulative total from a restarted engine", () => {
    let ledger = emptyLedger(MORNING);
    const createdAt = MORNING;
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(4_000, 400),
      createdAt,
      now: MORNING,
    });
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(100, 10),
      createdAt,
      now: AFTERNOON,
    });

    expect(usageToday(ledger, AFTERNOON)).toBe(4_400);
  });

  it("drops yesterday's sessions and starts a fresh day", () => {
    let ledger = emptyLedger(MORNING);
    ledger = recordUsage(ledger, {
      sessionId: "session-1",
      tokens: usage(2_000, 200),
      createdAt: MORNING,
      now: MORNING,
    });
    expect(usageToday(ledger, NEXT_DAY)).toBe(0);

    ledger = recordUsage(ledger, {
      sessionId: "session-2",
      tokens: usage(700, 70),
      createdAt: NEXT_DAY,
      now: NEXT_DAY,
    });

    expect(ledger.day).toBe("2026-06-10");
    expect(Object.keys(ledger.sessions)).toEqual(["session-2"]);
    expect(usageToday(ledger, NEXT_DAY)).toBe(770);
  });
});

describe("usage ledger storage", () => {
  it("round-trips through storage", () => {
    const storage = new MemoryStorage();
    const ledger = recordUsage(emptyLedger(MORNING), {
      sessionId: "session-1",
      tokens: usage(1_200, 200),
      createdAt: MORNING,
      now: MORNING,
    });

    writeUsageLedger(storage, ledger);

    const restored = readUsageLedger(storage, AFTERNOON);
    expect(restored.day).toBe("2026-06-09");
    expect(usageToday(restored, AFTERNOON)).toBe(1_400);
  });

  it("starts empty when the stored ledger is from another day", () => {
    const storage = new MemoryStorage();
    writeUsageLedger(
      storage,
      recordUsage(emptyLedger(MORNING), {
        sessionId: "session-1",
        tokens: usage(1_200, 200),
        createdAt: MORNING,
        now: MORNING,
      }),
    );

    expect(usageToday(readUsageLedger(storage, NEXT_DAY), NEXT_DAY)).toBe(0);
  });

  it("survives corrupt values and unavailable storage", () => {
    const corrupt = new MemoryStorage();
    corrupt.setItem("griphook.usageToday", "{not json");
    expect(readUsageLedger(corrupt, MORNING)).toEqual(emptyLedger(MORNING));

    const partial = new MemoryStorage();
    partial.setItem(
      "griphook.usageToday",
      JSON.stringify({ day: "2026-06-09", sessions: { a: { baseline: "x" } } }),
    );
    expect(readUsageLedger(partial, MORNING).sessions).toEqual({});

    expect(readUsageLedger(throwingStorage, MORNING)).toEqual(emptyLedger(MORNING));
  });
});

describe("formatTokens", () => {
  it("keeps small counts exact and shortens large ones", () => {
    expect(formatTokens(0)).toBe("0");
    expect(formatTokens(940)).toBe("940");
    expect(formatTokens(1_250)).toBe("1.3k");
    expect(formatTokens(12_000)).toBe("12k");
    expect(formatTokens(2_400_000)).toBe("2.4M");
  });
});

describe("usageMeter", () => {
  it("shows the count without a meter when no limit is set", () => {
    const meter = usageMeter(12_340, null);

    expect(meter.limit).toBeNull();
    expect(meter.tone).toBe("quiet");
    expect(meter.width).toBe(0);
    expect(meter.label).toBe("No daily limit");
    expect(meter.detail).toBe("12k tokens today");
  });

  it("tracks the share of the limit below the warning threshold", () => {
    const meter = usageMeter(1_000, 5_000);

    expect(meter.tone).toBe("ok");
    expect(meter.percent).toBe(20);
    expect(meter.width).toBe(20);
    expect(meter.label).toBe("20% of daily limit");
    expect(meter.detail).toBe("1k of 5k tokens");
  });

  it("turns amber at 80% and says so in words", () => {
    const meter = usageMeter(4_000, 5_000);

    expect(meter.tone).toBe("warn");
    expect(meter.percent).toBe(80);
    expect(meter.label).toBe("80% of daily limit · near limit");
  });

  it("marks the limit reached and then leads with the over-limit state", () => {
    expect(usageMeter(5_000, 5_000).label).toBe("100% of daily limit · limit reached");

    const over = usageMeter(6_000, 5_000);
    expect(over.tone).toBe("warn");
    expect(over.percent).toBe(120);
    expect(over.width).toBe(100);
    expect(over.label).toBe("Over daily limit · 120%");
  });
});

describe("parseTokenLimit", () => {
  it("reads a whole number and treats an empty field as no limit", () => {
    expect(parseTokenLimit("50000")).toEqual({ limit: 50_000 });
    expect(parseTokenLimit(" 12 ")).toEqual({ limit: 12 });
    expect(parseTokenLimit("   ")).toEqual({ limit: null });
  });

  it("rejects zero, fractions and text", () => {
    for (const raw of ["0", "-5", "12.5", "many"]) {
      expect(parseTokenLimit(raw)).toEqual({
        error: "Enter a whole number of tokens, or clear the field for no limit.",
      });
    }
  });
});
