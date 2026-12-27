/**
 * Which providers may put models in front of the user.
 *
 * A provider counts as connected when it has an active credential, is named in
 * the engine config, or needs no credential at all (local runtimes such as
 * Ollama). Catalog-only providers, including the engine vendor's own built-in
 * models, stay hidden until the user connects them.
 */
export interface ProviderAvailability {
  readonly id: string;
  readonly integrationID: string | null;
  readonly activation: "auto" | "enabled" | "disabled";
}

export interface ConnectionFacts {
  readonly providers: readonly ProviderAvailability[];
  /** Integration IDs with an active stored credential. */
  readonly activeIntegrationIDs: readonly string[];
  /** Provider IDs named under `providers` in the engine config. */
  readonly configuredProviderIDs: readonly string[];
}

export function connectedProviderIDs(facts: ConnectionFacts): ReadonlySet<string> {
  const active = new Set(facts.activeIntegrationIDs);
  const configured = new Set(facts.configuredProviderIDs);
  const connected = new Set<string>();
  for (const provider of facts.providers) {
    if (provider.activation === "disabled") {
      continue;
    }
    if (
      configured.has(provider.id) ||
      (provider.integrationID !== null && active.has(provider.integrationID)) ||
      provider.integrationID === null
    ) {
      connected.add(provider.id);
    }
  }
  return connected;
}

export function visibleModels<T extends { readonly providerID: string }>(
  models: readonly T[],
  connected: ReadonlySet<string>,
): readonly T[] {
  return models.filter((model) => connected.has(model.providerID));
}
