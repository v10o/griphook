import type { CredentialEntry, ModelInfo } from "@opencode/client/promise";
import type { CredentialTestResult } from "../../shared/credentials-types";
import type { OpencodeServiceManager } from "../service/service";

export interface ProviderRecord {
  readonly id: string;
  readonly name: string;
  readonly integrationID: string | null;
}

/** Credential data stays in main; only the masked summary crosses IPC. */
export interface StoredCredential {
  readonly id: string;
  readonly integrationID: string;
  readonly label: string;
  readonly active: boolean;
  readonly kind: "key" | "oauth" | "external";
  readonly key: string | null;
  readonly fromGriphook: boolean;
}

export interface CredentialGateway {
  listProviders(): Promise<readonly ProviderRecord[]>;
  listCredentials(): Promise<readonly StoredCredential[]>;
  createKey(providerID: string, key: string): Promise<string>;
  test(providerID: string): Promise<CredentialTestResult>;
  remove(credentialID: string): Promise<void>;
}

type Client = NonNullable<ReturnType<OpencodeServiceManager["createClient"]>>;

function storedCredential(entry: CredentialEntry): StoredCredential {
  const metadata = entry.value.metadata;
  return {
    id: entry.id,
    integrationID: entry.integrationID,
    label: entry.label,
    active: entry.active,
    kind: entry.value.type,
    key: entry.value.type === "key" ? entry.value.key : null,
    fromGriphook: metadata?.["source"] === "griphook" || entry.label === "Griphook",
  };
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = error.status;
    if (typeof status === "number") {
      return status === 401 || status === 403
        ? `Rejected (${String(status)}) · ${message}`
        : `${message} (${String(status)})`;
    }
  }
  return message;
}

export class OpenCodeCredentialGateway implements CredentialGateway {
  private readonly service: OpencodeServiceManager;

  constructor(service: OpencodeServiceManager) {
    this.service = service;
  }

  async listProviders(): Promise<readonly ProviderRecord[]> {
    const client = await this.client();
    const result = await client.provider.list();
    return result.data.map((provider) => ({
      id: provider.id,
      name: provider.name,
      integrationID: provider.integrationID ?? null,
    }));
  }

  async listCredentials(): Promise<readonly StoredCredential[]> {
    const client = await this.client();
    return (await client.credential.list()).map(storedCredential);
  }

  async createKey(providerID: string, key: string): Promise<string> {
    const client = await this.client();
    const providers = await client.provider.list();
    const provider = providers.data.find((item) => item.id === providerID);
    if (provider === undefined) {
      throw new Error(`Unknown provider: ${providerID}`);
    }
    if (provider.integrationID === undefined) {
      throw new Error(
        `${provider.name} is configured through the engine config; use the provider setup instead.`,
      );
    }
    const created = await client.credential.create({
      integrationID: provider.integrationID,
      label: "Griphook",
      value: {
        type: "key",
        key,
        metadata: { source: "griphook" },
      },
      activate: true,
    });
    return created.id;
  }

  async test(providerID: string): Promise<CredentialTestResult> {
    const client = await this.client();
    const models = await client.model.list();
    const candidates = models.data.filter((model) => model.providerID === providerID);
    const model =
      candidates.find((item: ModelInfo) => item.type === "chat") ?? candidates[0];
    if (model === undefined) {
      return {
        ok: false,
        detail: "No models are available for this provider yet.",
      };
    }

    try {
      await client.experimental.generate.text(
        {
          prompt: "Reply with OK.",
          model: { id: model.modelID, providerID: model.providerID },
        },
        { signal: AbortSignal.timeout(20_000) },
      );
      return {
        ok: true,
        detail: `Verified · ${model.name} answered.`,
      };
    } catch (error) {
      return { ok: false, detail: describeError(error) };
    }
  }

  async remove(credentialID: string): Promise<void> {
    const client = await this.client();
    await client.credential.remove({ credentialID });
  }

  private async client(): Promise<Client> {
    const status = await this.service.start();
    if (status.state !== "ready") {
      throw new Error(status.error ?? "The engine service did not become ready.");
    }
    const client = this.service.createClient();
    if (client === null) {
      throw new Error("Could not create an authenticated engine client.");
    }
    return client;
  }
}

/** In-memory credentials for the fake engine. */
export class FakeCredentialGateway implements CredentialGateway {
  private nextID = 1;
  private readonly providers: readonly ProviderRecord[] = [
    { id: "anthropic", name: "Anthropic", integrationID: "anthropic" },
    { id: "openai", name: "OpenAI", integrationID: "openai" },
    { id: "openrouter", name: "OpenRouter", integrationID: "openrouter" },
    { id: "ollama", name: "Ollama", integrationID: null },
  ];
  private readonly credentials: StoredCredential[] = [
    {
      id: "cred-config",
      integrationID: "openai",
      label: "Imported account",
      active: true,
      kind: "key",
      key: "sk-config-example-1234",
      fromGriphook: false,
    },
  ];

  async listProviders(): Promise<readonly ProviderRecord[]> {
    return this.providers;
  }

  async listCredentials(): Promise<readonly StoredCredential[]> {
    return [...this.credentials];
  }

  async createKey(providerID: string, key: string): Promise<string> {
    const provider = this.providers.find((item) => item.id === providerID);
    if (provider === undefined || provider.integrationID === null) {
      throw new Error("This provider does not accept a key.");
    }
    const id = `cred-fake-${String(++this.nextID)}`;
    this.credentials.push({
      id,
      integrationID: provider.integrationID,
      label: "Griphook",
      active: true,
      kind: "key",
      key,
      fromGriphook: true,
    });
    return id;
  }

  async test(_providerID: string): Promise<CredentialTestResult> {
    if (process.env["GRIPHOOK_FAKE_KEY_FAIL"] === "1") {
      return { ok: false, detail: "Rejected (401) · The provider rejected this key." };
    }
    return { ok: true, detail: "Verified · fake provider answered." };
  }

  async remove(credentialID: string): Promise<void> {
    const index = this.credentials.findIndex((item) => item.id === credentialID);
    if (index >= 0) {
      this.credentials.splice(index, 1);
    }
  }
}
