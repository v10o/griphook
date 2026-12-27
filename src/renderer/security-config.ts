import type { SecurityConfig } from "../shared/security-types";

export { isCloudModel, isLocalServer } from "../shared/security-policy";

export const SECURITY_CONFIG_KEY = "griphook.securityConfig";

const OLLAMA_URL = "http://localhost:11434";
const FALLBACK_MODEL = "qwen2.5-coder:7b";

/**
 * Start from the chat's current model when it is an Ollama model (ai-sast
 * speaks Ollama natively), otherwise a local code model. Cloud consent is off.
 */
export function defaultSecurityConfig(model: string | null): SecurityConfig {
  const reference = model?.trim() ?? "";
  const separator = reference.indexOf("/");
  const providerID = separator > 0 ? reference.slice(0, separator) : "";
  const modelID = separator > 0 ? reference.slice(separator + 1) : reference;
  return {
    provider: "ollama",
    base_url: OLLAMA_URL,
    model: providerID === "ollama" && modelID.length > 0 ? modelID : FALLBACK_MODEL,
    allow_remote: false,
    redact: true,
    triage: true,
    review: true,
    use_semgrep: true,
    workers: 1,
  };
}

export function readSecurityConfig(storage: Storage): SecurityConfig | null {
  try {
    const text = storage.getItem(SECURITY_CONFIG_KEY);
    if (text === null || text.trim().length === 0) {
      return null;
    }
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const raw = parsed as Record<string, unknown>;
    if (
      (raw["provider"] !== "ollama" && raw["provider"] !== "openai") ||
      typeof raw["base_url"] !== "string" ||
      typeof raw["model"] !== "string" ||
      raw["base_url"].trim().length === 0 ||
      raw["model"].trim().length === 0
    ) {
      return null;
    }
    return {
      provider: raw["provider"],
      base_url: raw["base_url"],
      model: raw["model"],
      allow_remote: raw["allow_remote"] === true,
      redact: raw["redact"] !== false,
      triage: raw["triage"] !== false,
      review: raw["review"] !== false,
      use_semgrep: raw["use_semgrep"] !== false,
      ...(typeof raw["workers"] === "number" ? { workers: raw["workers"] } : {}),
      ...(typeof raw["num_ctx"] === "number" ? { num_ctx: raw["num_ctx"] } : {}),
      ...(raw["think"] === true ? { think: true } : {}),
      ...(raw["include_tests"] === true ? { include_tests: true } : {}),
    };
  } catch {
    return null;
  }
}

export function writeSecurityConfig(storage: Storage, config: SecurityConfig): void {
  try {
    storage.setItem(SECURITY_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Storage can be unavailable; the scan still uses the in-memory config.
  }
}
