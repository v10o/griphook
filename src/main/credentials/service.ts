import type {
  CredentialProvider,
  CredentialTestResult,
  ProviderCredential,
} from "../../shared/credentials-types";
import type { CredentialGateway } from "./gateway";
import { summarizeCredential } from "./summary";

export interface CredentialServiceOptions {
  readonly gateway: CredentialGateway;
}

export class CredentialService {
  private readonly gateway: CredentialGateway;

  constructor(options: CredentialServiceOptions) {
    this.gateway = options.gateway;
  }

  async list(): Promise<readonly ProviderCredential[]> {
    const [credentials, providers] = await Promise.all([
      this.gateway.listCredentials(),
      this.gateway.listProviders(),
    ]);
    return credentials.map((credential) => summarizeCredential(credential, providers));
  }

  async providers(): Promise<readonly CredentialProvider[]> {
    const providers = await this.gateway.listProviders();
    return providers
      .filter(
        (provider): provider is CredentialProvider =>
          provider.integrationID !== null && provider.integrationID.length > 0,
      )
      .map((provider) => ({
        id: provider.id,
        name: provider.name,
        integrationID: provider.integrationID,
      }));
  }

  async add(providerID: string, key: string): Promise<CredentialTestResult> {
    const trimmed = key.trim();
    if (trimmed.length === 0) {
      throw new Error("Enter an API key.");
    }

    const credentialID = await this.gateway.createKey(providerID, trimmed);
    let result: CredentialTestResult;
    try {
      result = await this.gateway.test(providerID);
    } catch (cause) {
      await this.gateway.remove(credentialID).catch(() => undefined);
      throw cause;
    }

    if (!result.ok) {
      await this.gateway.remove(credentialID).catch(() => undefined);
      return {
        ok: false,
        detail: `${result.detail} The key was not saved.`,
      };
    }
    return {
      ok: true,
      detail: result.detail.length > 0 ? result.detail : "Verified",
    };
  }

  async remove(credentialID: string): Promise<void> {
    await this.gateway.remove(credentialID);
  }
}
