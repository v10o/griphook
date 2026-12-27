import type { BrowserApi } from "../shared/browser-types";
import type { CredentialsApi } from "../shared/credentials-types";
import type { SessionsApi } from "../shared/engine-types";
import type { FanoutApi } from "../shared/fanout-types";
import type { OnboardingApi } from "../shared/onboarding-types";
import type { ProjectsApi } from "../shared/project-types";
import type { SettingsApi } from "../shared/settings-types";
import type { SystemApi } from "../shared/system-types";
import type { TerminalApi } from "../shared/terminal-types";
import type { SecurityApi } from "../shared/security-types";

declare global {
  interface Window {
    readonly griphook: {
      readonly projects: ProjectsApi;
      readonly sessions: SessionsApi;
      readonly system: SystemApi;
      readonly credentials: CredentialsApi;
      readonly onboarding: OnboardingApi;
      readonly settings: SettingsApi;
      readonly browser: BrowserApi;
      readonly fanout: FanoutApi;
      readonly terminal: TerminalApi;
      readonly security: SecurityApi;
    };
  }
}

export {};
