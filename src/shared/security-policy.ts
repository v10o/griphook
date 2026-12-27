import type { SecurityConfig } from "./security-types";

/** Ollama marks cloud models with `:cloud` or `-cloud`; those send source code off-machine. */
export function isCloudModel(model: string): boolean {
  return /(?:^|[-_:])cloud(?:$|[-_:])/iu.test(model);
}

/** True when a model server URL stays on this machine. */
export function isLocalServer(value: string): boolean {
  try {
    const host = new URL(value).hostname;
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "0.0.0.0" ||
      host.endsWith(".localhost")
    );
  } catch {
    return false;
  }
}

/**
 * A scan may run without explicit consent only when both the model and the
 * server are local. Cloud models reach the internet through a localhost Ollama.
 */
export function securityConsentRequired(
  config: Pick<SecurityConfig, "model" | "base_url" | "allow_remote">,
): boolean {
  if (config.allow_remote === true) {
    return false;
  }
  return isCloudModel(config.model) || !isLocalServer(config.base_url);
}
