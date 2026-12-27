import type {
  ConnectionTestResult,
  OnboardingProvider,
} from "../../shared/onboarding-types";
import type { CredentialGateway } from "../credentials/gateway";

export interface OnboardingGateway {
  listProviders(): Promise<readonly OnboardingProvider[]>;
  /** Store a key and return the id of the stored credential. */
  saveKey(providerID: string, key: string): Promise<string>;
  removeKey(credentialID: string): Promise<void>;
  testConnection(providerID: string): Promise<ConnectionTestResult>;
}

export class OpenCodeOnboardingGateway implements OnboardingGateway {
  private readonly credentials: CredentialGateway;

  constructor(credentials: CredentialGateway) {
    this.credentials = credentials;
  }

  async listProviders(): Promise<readonly OnboardingProvider[]> {
    const providers = await this.credentials.listProviders();
    return providers.map((provider) => ({
      id: provider.id,
      name: provider.name,
      integrationID: provider.integrationID,
    }));
  }

  async saveKey(providerID: string, key: string): Promise<string> {
    return this.credentials.createKey(providerID, key);
  }

  async removeKey(credentialID: string): Promise<void> {
    await this.credentials.remove(credentialID);
  }

  testConnection(providerID: string): Promise<ConnectionTestResult> {
    return this.credentials.test(providerID);
  }
}

export class FakeOnboardingGateway implements OnboardingGateway {
  async listProviders(): Promise<readonly OnboardingProvider[]> {
    return [
      { id: "anthropic", name: "Anthropic", integrationID: "anthropic" },
      { id: "openai", name: "OpenAI", integrationID: "openai" },
      { id: "openrouter", name: "OpenRouter", integrationID: "openrouter" },
      { id: "ollama", name: "Ollama (local, no key)", integrationID: null },
    ];
  }

  async saveKey(_providerID: string, _key: string): Promise<string> {
    return "fake-credential";
  }

  async removeKey(_credentialID: string): Promise<void> {
    return;
  }

  async testConnection(providerID: string): Promise<ConnectionTestResult> {
    return {
      ok: true,
      detail: `Engine sees 3 models for ${providerID}.`,
    };
  }
}
