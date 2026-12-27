/**
 * The three cards on the empty screen.
 *
 * Pure: the caller supplies what it knows about the repo, so the same rules
 * decide in tests and in the app. A card only fills the composer; nothing here
 * sends a prompt.
 */
export interface StarterFacts {
  readonly projectName: string | null;
  /** Command discovered in the project, or null when it has no test script. */
  readonly testCommand: string | null;
}

export interface StarterCard {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
}

export function homeStarters(facts: StarterFacts): readonly StarterCard[] {
  const name = facts.projectName;
  const where = name === null ? "this codebase" : name;
  const cards: StarterCard[] = [
    {
      id: "explain",
      title: "Explain the codebase",
      prompt: `Walk me through ${where} and point out the main entry points.`,
    },
    {
      id: "review",
      title: "Review my changes",
      prompt: "Review my uncommitted changes and flag anything risky before I commit.",
    },
  ];
  if (facts.testCommand !== null) {
    cards.push({
      id: "tests",
      title: "Fix failing tests",
      prompt: `Run ${facts.testCommand} and fix whatever fails.`,
    });
  } else {
    cards.push({
      id: "first-test",
      title: "Add a first test",
      prompt: "Find the least-tested module here and add a focused test for it.",
    });
  }
  return cards;
}
