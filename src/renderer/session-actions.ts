import type { EngineMessage } from "../shared/engine-types";

/**
 * The engine message id to fork before, given a message the reader picked in
 * the transcript.
 *
 * Messages loaded from history already carry engine ids, so those match
 * directly. A prompt sent from this window uses a local id until the chat is
 * reloaded, so the fallback aligns the chosen turn with the engine's own user
 * messages by text and position.
 */
export function forkBoundary(
  display: readonly EngineMessage[],
  engine: readonly EngineMessage[],
  messageId: string,
): string | null {
  const engineUsers = engine.filter((message) => message.role === "user");
  const direct = engineUsers.find((message) => message.id === messageId);
  if (direct !== undefined) {
    return direct.id;
  }

  const target = display.find((message) => message.id === messageId);
  if (target === undefined || target.role !== "user") {
    return null;
  }

  const text = target.text.trim();
  const sameText = engineUsers.filter((message) => message.text.trim() === text);
  if (sameText.length === 0) {
    return null;
  }

  const displayUsers = display.filter((message) => message.role === "user");
  const position = displayUsers.findIndex((message) => message.id === messageId);
  const earlier = displayUsers
    .slice(0, Math.max(0, position))
    .filter((message) => message.text.trim() === text).length;

  const chosen = sameText[earlier] ?? sameText[sameText.length - 1];
  return chosen?.id ?? null;
}
