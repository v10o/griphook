import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface LockTarget {
  file: string;
  sha256: string;
}

interface EngineLock {
  channel: string;
  version: string;
  targets: Record<string, LockTarget>;
}

const lock = JSON.parse(
  readFileSync(new URL("../../src/main/engine/opencode/engine.lock.json", import.meta.url), "utf8"),
) as EngineLock;

const EXPECTED_SHA256: Record<string, string> = {
  "linux-x64": "44fb9fb3de611c98ea42a1f5b5fc016952044f69afafd392b86f867b64291def",
  "linux-arm64": "6afc1b953127381518082622e338aec53d4f11f4840d99c3123e3b8845f23372",
  "darwin-x64": "efc0f085c91830c1de26c9022b1e0f4e620695a66f0ff4dc6070afa0236d14a2",
  "darwin-arm64": "f24bb17c7176a9064827b5098d953583aed4df89b01432ae99abfe3e6068e5ca",
  "windows-x64": "0072544b2a8bc9c8abbd866c7989bf41e70e8ff003b077acec8edbe63e7fe430",
  "windows-arm64": "a541edc0d6fd12d8ce5c3c768edbbeb92810dc0bb7b56e44b7909a2f3b8f759c",
};

describe("engine.lock.json", () => {
  it("pins the reviewed channel and version", () => {
    expect(lock.channel).toBe("latest");
    expect(lock.version).toBe("2.5.1");
  });

  it("declares every supported desktop target", () => {
    expect(Object.keys(lock.targets).sort()).toEqual(Object.keys(EXPECTED_SHA256).sort());
  });

  it("uses the official v2.5.1 checksums", () => {
    for (const [target, expected] of Object.entries(EXPECTED_SHA256)) {
      const entry = lock.targets[target];
      expect(entry, target).toBeDefined();
      expect(entry?.sha256, target).toBe(expected);
      expect(entry?.sha256, target).toMatch(/^[a-f0-9]{64}$/);
    }
  });

  it("maps targets to archives the update manifest can resolve", () => {
    expect(lock.targets["linux-x64"]?.file).toBe("opencode-linux-x64.tar.gz");
    expect(lock.targets["linux-arm64"]?.file).toBe("opencode-linux-arm64.tar.gz");
    expect(lock.targets["windows-x64"]?.file).toBe("opencode-windows-x64.zip");
  });
});
