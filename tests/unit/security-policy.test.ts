import { describe, expect, it } from "vitest";
import {
  isCloudModel,
  isLocalServer,
  securityConsentRequired,
} from "../../src/shared/security-policy";

describe("security policy", () => {
  it("recognises cloud model names", () => {
    expect(isCloudModel("deepseek-v4.1-flash:cloud")).toBe(true);
    expect(isCloudModel("qwen3-coder-cloud")).toBe(true);
    expect(isCloudModel("cloud")).toBe(true);
    expect(isCloudModel("qwen2.5-coder:7b")).toBe(false);
    expect(isCloudModel("cloudy")).toBe(false);
  });

  it("recognises local model servers", () => {
    expect(isLocalServer("http://localhost:11434")).toBe(true);
    expect(isLocalServer("http://127.0.0.1:8000/v1")).toBe(true);
    expect(isLocalServer("http://[::1]:11434")).toBe(true);
    expect(isLocalServer("http://ollama.localhost:11434")).toBe(true);
    expect(isLocalServer("https://api.openai.com/v1")).toBe(false);
    expect(isLocalServer("not a url")).toBe(false);
  });

  it("requires consent for anything that leaves the machine", () => {
    expect(
      securityConsentRequired({
        model: "qwen2.5-coder:7b",
        base_url: "http://localhost:11434",
        allow_remote: false,
      }),
    ).toBe(false);
    expect(
      securityConsentRequired({
        model: "deepseek-v4.1-flash:cloud",
        base_url: "http://localhost:11434",
        allow_remote: false,
      }),
    ).toBe(true);
    expect(
      securityConsentRequired({
        model: "qwen2.5-coder:7b",
        base_url: "https://api.openai.com/v1",
        allow_remote: false,
      }),
    ).toBe(true);
  });

  it("accepts remote models and servers once consent is given", () => {
    expect(
      securityConsentRequired({
        model: "deepseek-v4.1-flash:cloud",
        base_url: "https://api.openai.com/v1",
        allow_remote: true,
      }),
    ).toBe(false);
  });
});
