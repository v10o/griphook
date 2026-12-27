import { describe, expect, it } from "vitest";
import type {
  CredentialGateway,
  ProviderRecord,
  StoredCredential,
} from "../../src/main/credentials/gateway";
import { CredentialService } from "../../src/main/credentials/service";
import { maskKey, summarizeCredential } from "../../src/main/credentials/summary";
import {
  credentialImpact,
  sessionsUsingProvider,
} from "../../src/renderer/credentials";
import type { EngineSession } from "../../src/shared/engine-types";

const providers: readonly ProviderRecord[] = [
  { id: "anthropic", name: "Anthropic", integrationID: "anthropic" },
  { id: "ollama", name: "Ollama", integrationID: null },
];

function makeCredential(overrides: Partial<StoredCredential> = {}): StoredCredential {
  return {
    id: "cred-1",
    integrationID: "anthropic",
    label: "Griphook",
    active: true,
    kind: "key",
    key: "sk-ant-secret-1234",
    fromGriphook: true,
    ...overrides,
  };
}

interface Harness {
  readonly gateway: CredentialGateway;
  readonly state: {
    credentials: StoredCredential[];
    removed: string[];
    testResult: { ok: boolean; detail: string };
  };
}

function makeGateway(): Harness {
  const state: Harness["state"] = {
    credentials: [],
    removed: [],
    testResult: { ok: true, detail: "Verified · fake provider answered." },
  };
  let next = 1;
  const gateway: CredentialGateway = {
    async listProviders() {
      return providers;
    },
    async listCredentials() {
      return [...state.credentials];
    },
    async createKey(providerID, key) {
      const id = `cred-${String(next++)}`;
      state.credentials.push(
        makeCredential({ id, key, integrationID: providerID, fromGriphook: true }),
      );
      return id;
    },
    async test() {
      return state.testResult;
    },
    async remove(credentialID) {
      state.removed.push(credentialID);
      const index = state.credentials.findIndex((item) => item.id === credentialID);
      if (index >= 0) {
        state.credentials.splice(index, 1);
      }
    },
  };
  return { gateway, state };
}

describe("credential display", () => {
  it("masks all but the last four characters", () => {
    expect(maskKey(null)).toBe("••••");
    expect(maskKey("")).toBe("••••");
    expect(maskKey("1234")).toBe("••••");
    expect(maskKey("sk-ant-secret-1234")).toBe("••••1234");
  });

  it("joins a credential with its provider and marks adopted keys", () => {
    const summary = summarizeCredential(
      makeCredential({ fromGriphook: false, key: "sk-config-5678" }),
      providers,
    );

    expect(summary).toMatchObject({
      providerID: "anthropic",
      providerName: "Anthropic",
      maskedKey: "••••5678",
      source: "config",
    });
  });

  it("falls back to the integration id when the provider is not listed", () => {
    const summary = summarizeCredential(
      makeCredential({ integrationID: "openrouter" }),
      providers,
    );

    expect(summary.providerID).toBe("openrouter");
    expect(summary.providerName).toBe("Openrouter");
  });
});

describe("CredentialService", () => {
  it("lists only providers that accept a key", async () => {
    const service = new CredentialService({ gateway: makeGateway().gateway });

    await expect(service.providers()).resolves.toEqual([
      { id: "anthropic", name: "Anthropic", integrationID: "anthropic" },
    ]);
  });

  it("removes a key when the test call fails", async () => {
    const harness = makeGateway();
    harness.state.testResult = {
      ok: false,
      detail: "Rejected (401) · Invalid key",
    };
    const service = new CredentialService({ gateway: harness.gateway });

    await expect(service.add("anthropic", "sk-wrong")).resolves.toEqual({
      ok: false,
      detail: "Rejected (401) · Invalid key The key was not saved.",
    });
    expect(harness.state.credentials).toEqual([]);
    expect(harness.state.removed).toEqual(["cred-1"]);
  });

  it("keeps a key after a passing test call", async () => {
    const harness = makeGateway();
    const service = new CredentialService({ gateway: harness.gateway });

    await expect(service.add("anthropic", "sk-good")).resolves.toEqual({
      ok: true,
      detail: "Verified · fake provider answered.",
    });
    expect(harness.state.credentials).toHaveLength(1);
    expect(harness.state.removed).toEqual([]);
  });
});

function session(id: string, title: string | null, model: string | null): EngineSession {
  return {
    id,
    projectID: "project",
    directory: "/repo",
    createdAt: 0,
    updatedAt: 0,
    title,
    archived: false,
    busySince: null,
    outcome: null,
    model,
    agent: null,
  };
}

describe("credential impact", () => {
  it("names the chats that use the provider", () => {
    const sessions = [
      session("a", "Fix login", "anthropic/claude"),
      session("b", "Other", "openai/gpt"),
    ];

    expect(sessionsUsingProvider(sessions, "anthropic")).toHaveLength(1);
    expect(credentialImpact(sessions, "anthropic")).toBe(
      "1 chat uses this provider: Fix login.",
    );
  });

  it("summarizes more than three chats", () => {
    const sessions = [
      session("a", "One", "anthropic/claude"),
      session("b", "Two", "anthropic/claude"),
      session("c", "Three", "anthropic/claude"),
      session("d", "Four", "anthropic/claude"),
    ];

    expect(credentialImpact(sessions, "anthropic")).toBe(
      "4 chats use this provider: One, Two, Three and 1 more.",
    );
  });

  it("handles no affected chats and untitled chats", () => {
    expect(credentialImpact([], "anthropic")).toBe("No chats use this provider.");
    expect(
      credentialImpact([session("a", null, "anthropic/claude")], "anthropic"),
    ).toBe("1 chat uses this provider: New chat.");
  });
});
