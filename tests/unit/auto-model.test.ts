import { describe, expect, it } from "vitest";
import type { EngineModel } from "../../src/shared/engine-types";
import {
  classifyWorkload,
  parseAutoModelState,
  pickAutoModel,
  readAutoModelState,
  writeAutoModelState,
} from "../../src/renderer/auto-model";

const FLASH: EngineModel = {
  providerID: "acme",
  id: "flash",
  name: "Flash",
  status: "active",
  enabled: true,
  contextLimit: 100_000,
  outputLimit: 8_000,
  variants: [],
};
const PRO: EngineModel = { ...FLASH, id: "pro", name: "Pro", contextLimit: 400_000 };
const MODELS = [FLASH, PRO];

function workload(text: string, extra: Partial<Parameters<typeof classifyWorkload>[0]> = {}) {
  return classifyWorkload({ text, files: [], usedTokens: null, lightContextLimit: null, ...extra });
}

describe("classifyWorkload", () => {
  it("sends questions, reviews and plans to the light model", () => {
    expect(workload("what does the auth middleware do?")).toBe("light");
    expect(workload("Explain how the build cache works")).toBe("light");
    expect(workload("review this codebase and get a plan to make changes")).toBe("light");
    expect(workload("Could you summarise the open pull requests?")).toBe("light");
    expect(workload("fix nothing, just plan the migration and do not change any files")).toBe("light");
    expect(workload("hi")).toBe("light");
  });

  it("sends changes to the strong model", () => {
    expect(workload("implement rate limiting for the login route")).toBe("strong");
    expect(workload("Please add a unit test for the parser")).toBe("strong");
    expect(workload("can you fix the flaky checkout test")).toBe("strong");
    expect(workload("the build is broken on main, fix it")).toBe("strong");
    expect(workload("I want you to refactor the session store")).toBe("strong");
    expect(workload("explain the parser, then write a new one")).toBe("strong");
  });

  it("treats files, a long brief or a crowded context as strong", () => {
    expect(workload("what is this file?", { files: ["src/app.ts"] })).toBe("strong");
    expect(workload(`what about ${"detail ".repeat(110)}`)).toBe("strong");
    expect(
      workload("why is it slow?", { usedTokens: 70_000, lightContextLimit: 100_000 }),
    ).toBe("strong");
    expect(workload("why is it slow?", { usedTokens: 70_000, lightContextLimit: 400_000 })).toBe(
      "light",
    );
    expect(workload("why is it slow?", { usedTokens: null, lightContextLimit: 100_000 })).toBe(
      "light",
    );
  });
});

describe("pickAutoModel", () => {
  it("uses the model chosen for the workload", () => {
    expect(pickAutoModel({ light: "acme/flash", strong: "acme/pro" }, MODELS, "light")).toBe(
      "acme/flash",
    );
    expect(pickAutoModel({ light: "acme/flash", strong: "acme/pro" }, MODELS, "strong")).toBe(
      "acme/pro",
    );
  });

  it("falls back to the other model, then to none", () => {
    expect(pickAutoModel({ light: null, strong: "acme/pro" }, MODELS, "light")).toBe("acme/pro");
    expect(pickAutoModel({ light: "acme/flash", strong: "gone/model" }, MODELS, "strong")).toBe(
      "acme/flash",
    );
    expect(pickAutoModel({ light: "gone/a", strong: "gone/b" }, MODELS, "light")).toBeNull();
    const disabled = [FLASH, { ...PRO, enabled: false }];
    expect(pickAutoModel({ light: null, strong: "acme/pro" }, disabled, "strong")).toBeNull();
  });
});

describe("automatic model storage", () => {
  it("remembers both slots and which chats are automatic", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string): string | null => store.get(key) ?? null,
      setItem: (key: string, value: string): void => void store.set(key, value),
    };
    expect(readAutoModelState(storage)).toEqual({
      light: null,
      strong: null,
      defaultOn: false,
      bySession: {},
    });

    writeAutoModelState(storage, {
      light: "acme/flash",
      strong: "acme/pro",
      defaultOn: true,
      bySession: { "s-1": true, "s-2": false },
    });
    expect(readAutoModelState(storage).bySession).toEqual({ "s-1": true, "s-2": false });

    expect(
      parseAutoModelState(JSON.stringify({ light: 7, defaultOn: "yes", bySession: { s: true } })),
    ).toEqual({ light: null, strong: null, defaultOn: false, bySession: { s: true } });
    expect(parseAutoModelState("{not json").light).toBeNull();
  });
});
