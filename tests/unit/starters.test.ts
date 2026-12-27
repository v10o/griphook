import { describe, expect, it } from "vitest";
import { homeStarters } from "../../src/renderer/starters";

describe("home starters", () => {
  it("offers three cards that only prefill text", () => {
    const cards = homeStarters({ projectName: "ledger", testCommand: null });
    expect(cards).toHaveLength(3);
    expect(cards.map((card) => card.id)).toEqual(["explain", "review", "first-test"]);
    expect(new Set(cards.map((card) => card.id)).size).toBe(3);
    for (const card of cards) {
      expect(card.title.length).toBeGreaterThan(0);
      expect(card.prompt.length).toBeGreaterThan(0);
    }
  });

  it("names the open project in the explain prompt", () => {
    const [explain] = homeStarters({ projectName: "ledger", testCommand: null });
    expect(explain?.prompt).toContain("ledger");

    const generic = homeStarters({ projectName: null, testCommand: null })[0];
    expect(generic?.prompt).toContain("this codebase");
  });

  it("offers fix-failing-tests only when a test command was detected", () => {
    const without = homeStarters({ projectName: "ledger", testCommand: null });
    expect(without.map((card) => card.title)).not.toContain("Fix failing tests");

    const withTests = homeStarters({ projectName: "ledger", testCommand: "pnpm test" });
    const card = withTests.find((entry) => entry.id === "tests");
    expect(card?.title).toBe("Fix failing tests");
    expect(card?.prompt).toContain("pnpm test");
    expect(withTests).toHaveLength(3);
  });
});
