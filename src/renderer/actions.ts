import type { BrowserApi } from "../shared/browser-types";
import type { CredentialsApi } from "../shared/credentials-types";
import type { EngineEvent, SessionsApi } from "../shared/engine-types";
import type { FanoutApi } from "../shared/fanout-types";
import type { OnboardingApi } from "../shared/onboarding-types";
import type { ProjectsApi } from "../shared/project-types";
import type { SettingsApi } from "../shared/settings-types";
import type { SystemApi } from "../shared/system-types";
import type { TerminalApi } from "../shared/terminal-types";
import type { SecurityApi } from "../shared/security-types";

/** The renderer bridge exposed by preload. */
export interface AppBridge {
  readonly projects: ProjectsApi;
  readonly sessions: SessionsApi;
  readonly settings: SettingsApi;
  readonly system: SystemApi;
  readonly credentials: CredentialsApi;
  readonly onboarding: OnboardingApi;
  readonly browser: BrowserApi;
  readonly fanout: FanoutApi;
  readonly terminal: TerminalApi;
  readonly security: SecurityApi;
}

/**
 * Single seam over the preload bridge. App code never touches
 * `window.griphook`; tests can build actions over a fake bridge and drive the
 * store without IPC.
 */
export interface AppActions extends AppBridge {
  /** False when preload did not expose the bridge at all. */
  readonly available: boolean;
  subscribeToSessionEvents(listener: (event: EngineEvent) => void): () => void;
}

function unavailableApi<T extends object>(name: string): T {
  const fail = (): never => {
    throw new Error(`The ${name} bridge is unavailable. Restart the app.`);
  };
  return new Proxy({} as T, { get: () => fail });
}

export function createActions(bridge: AppBridge | undefined): AppActions {
  if (bridge === undefined) {
    return {
      projects: unavailableApi<ProjectsApi>("project"),
      sessions: unavailableApi<SessionsApi>("session"),
      settings: unavailableApi<SettingsApi>("settings"),
      system: unavailableApi<SystemApi>("system"),
      credentials: unavailableApi<CredentialsApi>("credential"),
      onboarding: unavailableApi<OnboardingApi>("onboarding"),
      browser: unavailableApi<BrowserApi>("browser"),
      fanout: unavailableApi<FanoutApi>("fanout"),
      terminal: unavailableApi<TerminalApi>("terminal"),
      security: unavailableApi<SecurityApi>("security"),
      available: false,
      subscribeToSessionEvents: () => () => undefined,
    };
  }

  return {
    ...bridge,
    available: true,
    subscribeToSessionEvents: (listener) => bridge.sessions.onEvent(listener),
  };
}
