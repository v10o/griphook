import { describe, expect, it } from "vitest";
import {
  connectedProviderIDs,
  visibleModels,
} from "../../src/main/engine/model-visibility";

const provider = (
  id: string,
  integrationID: string | null,
  activation: "auto" | "enabled" | "disabled" = "enabled",
) => ({ id, integrationID, activation });

describe("connected providers", () => {
  it("keeps providers with an active credential", () => {
    const connected = connectedProviderIDs({
      providers: [provider("anthropic", "anthropic"), provider("openai", "openai")],
      activeIntegrationIDs: ["anthropic"],
      configuredProviderIDs: [],
    });
    expect([...connected]).toEqual(["anthropic"]);
  });

  it("ignores credentials that are no longer active", () => {
    const connected = connectedProviderIDs({
      providers: [provider("anthropic", "anthropic")],
      activeIntegrationIDs: [],
      configuredProviderIDs: [],
    });
    expect([...connected]).toEqual([]);
  });

  it("keeps providers named in the engine config", () => {
    const connected = connectedProviderIDs({
      providers: [provider("ollama", null), provider("custom", "custom")],
      activeIntegrationIDs: [],
      configuredProviderIDs: ["custom"],
    });
    expect([...connected].sort()).toEqual(["custom", "ollama"]);
  });

  it("keeps local providers that need no credential", () => {
    const connected = connectedProviderIDs({
      providers: [provider("ollama", null), provider("opencode", "opencode")],
      activeIntegrationIDs: [],
      configuredProviderIDs: [],
    });
    expect([...connected]).toEqual(["ollama"]);
  });

  it("drops disabled providers even when configured", () => {
    const connected = connectedProviderIDs({
      providers: [provider("opencode", "opencode", "disabled")],
      activeIntegrationIDs: ["opencode"],
      configuredProviderIDs: ["opencode"],
    });
    expect([...connected]).toEqual([]);
  });
});

describe("visible models", () => {
  const models = [
    { providerID: "anthropic", id: "claude" },
    { providerID: "opencode", id: "zen" },
    { providerID: "ollama", id: "llama" },
  ];

  it("keeps only models from connected providers", () => {
    const visible = visibleModels(models, new Set(["anthropic"]));
    expect(visible.map((model) => model.id)).toEqual(["claude"]);
  });

  it("is empty when nothing is connected", () => {
    expect(visibleModels(models, new Set())).toEqual([]);
  });
});
