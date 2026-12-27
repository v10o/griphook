import { describe, expect, it } from "vitest";
import {
  AUTOMATION_HINT_KEY,
  dismissAutomationHint,
  isAutomationHintDismissed,
} from "../../src/renderer/home-hint";

function makeStorage(initial: Record<string, string> = {}): {
  values: Record<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
} {
  const values = { ...initial };
  return {
    values,
    getItem: (key) => values[key] ?? null,
    setItem: (key, value) => {
      values[key] = value;
    },
  };
}

describe("automation hint", () => {
  it("is shown until it is dismissed", () => {
    const storage = makeStorage();
    expect(isAutomationHintDismissed(storage)).toBe(false);

    dismissAutomationHint(storage);
    expect(storage.values[AUTOMATION_HINT_KEY]).toBe("1");
    expect(isAutomationHintDismissed(storage)).toBe(true);
  });

  it("treats a missing or unrelated value as visible", () => {
    expect(isAutomationHintDismissed(makeStorage({ [AUTOMATION_HINT_KEY]: "0" }))).toBe(false);
    expect(isAutomationHintDismissed(makeStorage({ [AUTOMATION_HINT_KEY]: "true" }))).toBe(false);
  });

  it("survives storage that throws", () => {
    const broken = {
      getItem: (): string | null => {
        throw new Error("blocked");
      },
      setItem: (): void => {
        throw new Error("blocked");
      },
    };
    expect(isAutomationHintDismissed(broken)).toBe(false);
    expect(() => dismissAutomationHint(broken)).not.toThrow();
  });
});
