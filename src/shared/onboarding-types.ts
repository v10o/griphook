export interface OnboardingProvider {
  readonly id: string;
  readonly name: string;
  readonly integrationID: string | null;
}

export interface OnboardingStatus {
  readonly completed: boolean;
  readonly configPath: string | null;
}

export interface ConnectionTestResult {
  readonly ok: boolean;
  readonly detail: string;
}

export interface OnboardingCompletion {
  readonly adopted: boolean;
}

export interface OnboardingApi {
  status(): Promise<OnboardingStatus>;
  providers(): Promise<readonly OnboardingProvider[]>;
  testConnection(providerID: string, key: string | null): Promise<ConnectionTestResult>;
  complete(options: OnboardingCompletion): Promise<void>;
  skip(): Promise<void>;
}

export const ONBOARDING_CHANNELS = {
  status: "onboarding:status",
  providers: "onboarding:providers",
  testConnection: "onboarding:test-connection",
  complete: "onboarding:complete",
  skip: "onboarding:skip",
} as const;
