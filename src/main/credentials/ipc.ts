import { CREDENTIAL_CHANNELS } from "../../shared/credentials-types";
import { handleIpc } from "../ipc-guard";
import type { CredentialService } from "./service";

export function registerCredentialIpc(service: CredentialService): void {
  handleIpc(CREDENTIAL_CHANNELS.list, () => service.list());
  handleIpc(CREDENTIAL_CHANNELS.providers, () => service.providers());
  handleIpc(CREDENTIAL_CHANNELS.add, (_event, providerID: unknown, key: unknown) => {
    if (typeof providerID !== "string" || typeof key !== "string") {
      throw new Error("invalid provider key request");
    }
    return service.add(providerID, key);
  });
  handleIpc(CREDENTIAL_CHANNELS.remove, (_event, credentialID: unknown) => {
    if (typeof credentialID !== "string") {
      throw new Error("invalid credential removal request");
    }
    return service.remove(credentialID);
  });
}
