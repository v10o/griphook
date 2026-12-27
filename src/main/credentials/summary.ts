import type { ProviderCredential } from "../../shared/credentials-types";
import type { ProviderRecord, StoredCredential } from "./gateway";

/** Hide all but the last four characters; short keys stay fully hidden. */
export function maskKey(key: string | null): string {
  if (key === null || key.length <= 4) {
    return "••••";
  }
  return `••••${key.slice(-4)}`;
}

function titleCase(value: string): string {
  return value
    .split(/[._-]/)
    .filter((part) => part.length > 0)
    .map((part) => `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`)
    .join(" ");
}

/** Join an engine credential with the provider catalog for display. */
export function summarizeCredential(
  credential: StoredCredential,
  providers: readonly ProviderRecord[],
): ProviderCredential {
  const provider = providers.find(
    (item) => item.integrationID !== null && item.integrationID === credential.integrationID,
  );
  return {
    id: credential.id,
    providerID: provider?.id ?? credential.integrationID,
    providerName: provider?.name ?? titleCase(credential.integrationID),
    integrationID: credential.integrationID,
    label: credential.label.length > 0 ? credential.label : "Saved account",
    active: credential.active,
    kind: credential.kind,
    maskedKey:
      credential.kind === "key"
        ? maskKey(credential.key)
        : credential.kind === "oauth"
          ? "OAuth token"
          : "External credential",
    source: credential.fromGriphook ? "griphook" : "config",
  };
}
