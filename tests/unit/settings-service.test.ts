import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SettingsService } from "../../src/main/settings/service";

let workspace = "";
let settingsFile = "";

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "griphook-settings-test-"));
  settingsFile = join(workspace, "settings.json");
});

afterEach(async () => {
  await rm(workspace, { recursive: true, force: true });
});

function makeService(): SettingsService {
  return new SettingsService({ filePath: settingsFile, now: () => 1_000 });
}

const FANOUT_DEFAULTS = {
  maxParallel: 3,
  autonomy: "medium",
  budgetTokens: null,
  worktreePath: ".lathe/wt",
  integrationRetentionDays: 7,
  leadModel: null,
  subagentModel: null,
};

const DEFAULTS = {
  version: 1,
  defaultCodebasePath: null,
  dailyTokenLimit: null,
  mutedProjectPaths: [],
  density: "comfortable",
  codeFontSize: 13,
  reduceTexture: false,
  fanout: FANOUT_DEFAULTS,
};

const APPEARANCE_DEFAULTS = {
  density: "comfortable",
  codeFontSize: 13,
  reduceTexture: false,
  fanout: FANOUT_DEFAULTS,
};

describe("SettingsService", () => {
  it("returns defaults when the settings file is missing", async () => {
    await expect(makeService().read()).resolves.toEqual(DEFAULTS);
  });

  it("round-trips a default codebase through set and read", async () => {
    const service = makeService();
    const saved = await service.setDefaultCodebase("/home/analyst/ledger");

    expect(saved).toEqual({
      version: 1,
      defaultCodebasePath: "/home/analyst/ledger",
      dailyTokenLimit: null,
      mutedProjectPaths: [],
      ...APPEARANCE_DEFAULTS,
    });
    await expect(service.read()).resolves.toEqual(saved);
  });

  it("clears the default codebase back to null", async () => {
    const service = makeService();
    await service.setDefaultCodebase("/home/analyst/ledger");

    const cleared = await service.setDefaultCodebase(null);
    expect(cleared).toEqual(DEFAULTS);
    await expect(service.read()).resolves.toEqual(cleared);
  });

  it("round-trips a daily token limit", async () => {
    const service = makeService();
    const saved = await service.setDailyTokenLimit(120_000);

    expect(saved).toEqual({
      version: 1,
      defaultCodebasePath: null,
      dailyTokenLimit: 120_000,
      mutedProjectPaths: [],
      ...APPEARANCE_DEFAULTS,
    });
    await expect(service.read()).resolves.toEqual(saved);
  });

  it("clears the daily token limit back to null", async () => {
    const service = makeService();
    await service.setDailyTokenLimit(120_000);

    await expect(service.setDailyTokenLimit(null)).resolves.toEqual(DEFAULTS);
  });

  it("keeps the other setting when one is saved", async () => {
    const service = makeService();
    await service.setDefaultCodebase("/home/analyst/ledger");
    await service.setDailyTokenLimit(50_000);

    const saved = await service.setDefaultCodebase("/home/analyst/other");
    expect(saved.dailyTokenLimit).toBe(50_000);

    const limited = await service.setDailyTokenLimit(10_000);
    expect(limited.defaultCodebasePath).toBe("/home/analyst/other");
  });

  it("rejects limits below one and fractional limits", async () => {
    const service = makeService();

    await expect(service.setDailyTokenLimit(0)).rejects.toThrow(TypeError);
    await expect(service.setDailyTokenLimit(-1)).rejects.toThrow(TypeError);
    await expect(service.setDailyTokenLimit(1.5)).rejects.toThrow(TypeError);
  });

  it("returns defaults for corrupt JSON", async () => {
    await writeFile(settingsFile, "not json");

    await expect(makeService().read()).resolves.toEqual(DEFAULTS);
  });

  it("returns defaults for a file with the wrong shape", async () => {
    await writeFile(
      settingsFile,
      `${JSON.stringify({ version: 2, defaultCodebasePath: 42 })}\n`,
    );

    await expect(makeService().read()).resolves.toEqual(DEFAULTS);
  });

  it("reads a file written before the daily limit existed", async () => {
    await writeFile(
      settingsFile,
      `${JSON.stringify({ version: 1, defaultCodebasePath: "/home/analyst/ledger" })}\n`,
    );

    await expect(makeService().read()).resolves.toEqual({
      version: 1,
      defaultCodebasePath: "/home/analyst/ledger",
      dailyTokenLimit: null,
      mutedProjectPaths: [],
      ...APPEARANCE_DEFAULTS,
    });
  });

  it("mutes and unmutes one project without dropping the others", async () => {
    const service = makeService();
    await service.setProjectNotifications("/home/analyst/ledger", true);
    const both = await service.setProjectNotifications("/home/analyst/other", true);
    expect(both.mutedProjectPaths).toEqual(["/home/analyst/ledger", "/home/analyst/other"]);

    const unmuted = await service.setProjectNotifications("/home/analyst/ledger", false);
    expect(unmuted.mutedProjectPaths).toEqual(["/home/analyst/other"]);
  });

  it("keeps the daily limit when a project is muted", async () => {
    const service = makeService();
    await service.setDailyTokenLimit(50_000);

    const saved = await service.setProjectNotifications("/home/analyst/ledger", true);
    expect(saved.dailyTokenLimit).toBe(50_000);
  });

  it("treats a non-list muted field as corrupt", async () => {
    await writeFile(
      settingsFile,
      `${JSON.stringify({ version: 1, defaultCodebasePath: null, mutedProjectPaths: "ledger" })}\n`,
    );

    await expect(makeService().read()).resolves.toEqual(DEFAULTS);
  });

  it("round-trips density, code font size and texture", async () => {
    const service = makeService();
    await service.setDailyTokenLimit(50_000);

    const saved = await service.setAppearance({
      density: "compact",
      codeFontSize: 15,
      reduceTexture: true,
    });
    expect(saved).toMatchObject({
      density: "compact",
      codeFontSize: 15,
      reduceTexture: true,
      dailyTokenLimit: 50_000,
    });
    await expect(service.read()).resolves.toEqual(saved);

    const comfortable = await service.setAppearance({ density: "comfortable" });
    expect(comfortable.density).toBe("comfortable");
    expect(comfortable.codeFontSize).toBe(15);
    expect(comfortable.reduceTexture).toBe(true);
  });

  it("rejects appearance values outside the supported range", async () => {
    const service = makeService();

    await expect(
      service.setAppearance({ density: "dense" as unknown as "compact" }),
    ).rejects.toThrow(TypeError);
    await expect(service.setAppearance({ codeFontSize: 10 })).rejects.toThrow(TypeError);
    await expect(service.setAppearance({ codeFontSize: 17 })).rejects.toThrow(TypeError);
    await expect(service.setAppearance({ codeFontSize: 12.5 })).rejects.toThrow(TypeError);
    await expect(
      service.setAppearance({ reduceTexture: "yes" as unknown as boolean }),
    ).rejects.toThrow(TypeError);

    await expect(service.read()).resolves.toEqual(DEFAULTS);
  });

  it("falls back to defaults for an appearance value a file cannot mean", async () => {
    await writeFile(
      settingsFile,
      `${JSON.stringify({ version: 1, defaultCodebasePath: null, codeFontSize: 42 })}\n`,
    );

    await expect(makeService().read()).resolves.toEqual(DEFAULTS);
  });

  it("accepts both ends of the code font range", async () => {
    const service = makeService();

    await expect(service.setAppearance({ codeFontSize: 11 })).resolves.toMatchObject({
      codeFontSize: 11,
    });
    await expect(service.setAppearance({ codeFontSize: 16 })).resolves.toMatchObject({
      codeFontSize: 16,
    });
  });

  it("keeps other settings when an appearance patch changes nothing", async () => {
    const service = makeService();
    const before = await service.setAppearance({ codeFontSize: 15 });

    const after = await service.setAppearance({});
    expect(after).toEqual(before);
    await expect(service.read()).resolves.toEqual(before);
  });

  it("rejects an empty project path", async () => {
    await expect(makeService().setProjectNotifications("  ", true)).rejects.toThrow(TypeError);
  });

  it("rewrites the settings file with only the stored shape", async () => {
    const service = makeService();
    await service.setDefaultCodebase("/home/analyst/ledger");

    const raw = await readFile(settingsFile, "utf8");
    expect(JSON.parse(raw)).toEqual({
      version: 1,
      defaultCodebasePath: "/home/analyst/ledger",
      dailyTokenLimit: null,
      mutedProjectPaths: [],
      ...APPEARANCE_DEFAULTS,
    });
    expect(raw.endsWith("\n")).toBe(true);
  });
});
