import { handleIpc } from "../ipc-guard";
import { ONBOARDING_CHANNELS } from "../../shared/onboarding-types";
import type { OnboardingService } from "./service";

export function registerOnboardingIpc(service: OnboardingService): void {
  handleIpc(ONBOARDING_CHANNELS.status, () => service.status());
  handleIpc(ONBOARDING_CHANNELS.providers, () => service.providers());
  handleIpc(
    ONBOARDING_CHANNELS.testConnection,
    (_event, providerID: unknown, key: unknown) => {
      if (typeof providerID !== "string" || (typeof key !== "string" && key !== null)) {
        throw new Error("invalid provider connection request");
      }
      return service.testConnection(providerID, key);
    },
  );
  handleIpc(ONBOARDING_CHANNELS.complete, (_event, options: unknown) => {
    if (typeof options !== "object" || options === null || !("adopted" in options)) {
      throw new Error("invalid onboarding completion");
    }
    return service.complete({ adopted: options.adopted === true });
  });
  handleIpc(ONBOARDING_CHANNELS.skip, () => service.skip());
}
