import { describe, expect, it } from "vitest";
import {
  SECURITY_CONFIG_KEY,
  defaultSecurityConfig,
  readSecurityConfig,
  writeSecurityConfig,
} from "../../src/renderer/security-config";

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(initial));
  return {
    get length() {
      return values.size;
    },
    clear: () => {
      values.clear();
    },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
}

describe("security config", () => {
  it("starts from the chat's Ollama model", () => {
    const config = defaultSecurityConfig("ollama/qwen3-coder:30b");
    expect(config).toMatchObject({
      provider: "ollama",
      base_url: "http://localhost:11434",
      model: "qwen3-coder:30b",
      allow_remote: false,
      redact: true,
      triage: true,
      review: true,
      use_semgrep: true,
    });
  });

  it("falls back to a local code model for non-Ollama chats", () => {
    expect(defaultSecurityConfig("anthropic/claude-sonnet-4-5").model).toBe("qwen2.5-coder:7b");
    expect(defaultSecurityConfig(null).model).toBe("qwen2.5-coder:7b");
  });

  it("round-trips a stored config", () => {
    const storage = memoryStorage();
    const config = {
      ...defaultSecurityConfig("ollama/qwen3-coder:30b"),
      allow_remote: true,
      include_tests: true,
      workers: 2,
    };
    writeSecurityConfig(storage, config);
    expect(readSecurityConfig(storage)).toEqual(config);
    expect(storage.getItem(SECURITY_CONFIG_KEY)).not.toBeNull();
  });

  it("ignores malformed or incomplete stored configs", () => {
    expect(readSecurityConfig(memoryStorage())).toBeNull();
    expect(readSecurityConfig(memoryStorage({ [SECURITY_CONFIG_KEY]: "{" }))).toBeNull();
    expect(
      readSecurityConfig(memoryStorage({ [SECURITY_CONFIG_KEY]: JSON.stringify({ model: "x" }) })),
    ).toBeNull();
    expect(
      readSecurityConfig(
        memoryStorage({
          [SECURITY_CONFIG_KEY]: JSON.stringify({
            provider: "ollama",
            base_url: "  ",
            model: "qwen2.5-coder:7b",
          }),
        }),
      ),
    ).toBeNull();
  });

  it("still defaults cloud consent off for an old saved config", () => {
    const storage = memoryStorage({
      [SECURITY_CONFIG_KEY]: JSON.stringify({
        provider: "ollama",
        base_url: "http://localhost:11434",
        model: "qwen2.5-coder:7b",
      }),
    });
    expect(readSecurityConfig(storage)?.allow_remote).toBe(false);
  });
});
