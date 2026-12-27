/**
 * The dismissible "Automate repeat work" hint.
 *
 * Pure: storage is injected, so tests can pass a fake and the renderer can
 * pass `window.localStorage`. Automations are not built, so the hint never
 * links to a surface that would be empty; dismissing it is remembered.
 */
export const AUTOMATION_HINT_KEY = "griphook.automationHintDismissed";

export interface HintStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function isAutomationHintDismissed(storage: HintStorage): boolean {
  try {
    return storage.getItem(AUTOMATION_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

/** Ignore storage failures; the hint comes back next launch, which is harmless. */
export function dismissAutomationHint(storage: HintStorage): void {
  try {
    storage.setItem(AUTOMATION_HINT_KEY, "1");
  } catch {
    // Ignore storage failures.
  }
}
