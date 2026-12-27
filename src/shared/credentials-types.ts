/** A model provider key managed through the local engine. */
export type CredentialSource = "griphook" | "config";

export interface ProviderCredential {
  readonly id: string;
  readonly providerID: string;
  readonly providerName: string;
  readonly integrationID: string;
  readonly label: string;
  readonly active: boolean;
  readonly kind: "key" | "oauth" | "external";
  /** Never the raw secret: `••••abcd` for keys, or a kind label. */
  readonly maskedKey: string;
  readonly source: CredentialSource;
}

/** A provider that can accept a key through Settings. */
export interface CredentialProvider {
  readonly id: string;
  readonly name: string;
  readonly integrationID: string;
}

export interface CredentialTestResult {
  readonly ok: boolean;
  readonly detail: string;
}

export interface CredentialsApi {
  list(): Promise<readonly ProviderCredential[]>;
  providers(): Promise<readonly CredentialProvider[]>;
  add(providerID: string, key: string): Promise<CredentialTestResult>;
  remove(credentialID: string): Promise<void>;
}

export const CREDENTIAL_CHANNELS = {
  list: "credentials:list",
  providers: "credentials:providers",
  add: "credentials:add",
  remove: "credentials:remove",
} as const;
