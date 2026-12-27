import type { EngineSession } from "../shared/engine-types";

/** Chats whose selected model belongs to the provider. */
export function sessionsUsingProvider(
  sessions: readonly EngineSession[],
  providerID: string,
): readonly EngineSession[] {
  return sessions.filter((session) => session.model?.split("/")[0] === providerID);
}

/** One sentence naming the chats a removed key would affect. */
export function credentialImpact(
  sessions: readonly EngineSession[],
  providerID: string,
): string {
  const used = sessionsUsingProvider(sessions, providerID);
  if (used.length === 0) {
    return "No chats use this provider.";
  }
  const titles = used.slice(0, 3).map((session) => session.title?.trim() || "New chat");
  const rest = used.length > 3 ? ` and ${String(used.length - 3)} more` : "";
  return `${String(used.length)} chat${used.length === 1 ? "" : "s"} use${
    used.length === 1 ? "s" : ""
  } this provider: ${titles.join(", ")}${rest}.`;
}
