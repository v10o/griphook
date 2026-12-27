import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Fanout, FanoutLane, FanoutPlan, FanoutRun } from "../../shared/fanout-types";
import { emptyFanoutIntegration, emptyFanoutRun } from "../../shared/fanout-types";

interface StoredFile {
  readonly version: 1;
  readonly fanouts: readonly Fanout[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseFanout(value: unknown): Fanout | null {
  if (!isRecord(value) || typeof value["id"] !== "string") {
    return null;
  }
  const plan = value["plan"];
  if (!isRecord(plan) || !Array.isArray(plan["tasks"])) {
    return null;
  }
  const rawRun = value["run"];
  const rawIntegration = isRecord(rawRun) ? rawRun["integration"] : undefined;
  const integration = isRecord(rawIntegration)
    ? {
        ...emptyFanoutIntegration(),
        ...rawIntegration,
        merges: Array.isArray(rawIntegration["merges"]) ? rawIntegration["merges"] : [],
        checks: Array.isArray(rawIntegration["checks"]) ? rawIntegration["checks"] : [],
        overlaps: Array.isArray(rawIntegration["overlaps"]) ? rawIntegration["overlaps"] : [],
      }
    : emptyFanoutIntegration();
  const lanes: FanoutLane[] = isRecord(rawRun) && Array.isArray(rawRun["lanes"])
    ? (rawRun["lanes"] as FanoutLane[]).map((lane) => ({
        ...lane,
        attempts: typeof lane.attempts === "number" ? lane.attempts : 1,
        autonomy: lane.autonomy === "low" || lane.autonomy === "high" ? lane.autonomy : "medium",
        handoffData: isRecord(lane.handoffData) ? lane.handoffData : null,
        returnedReason: typeof lane.returnedReason === "string" ? lane.returnedReason : null,
        activity: typeof lane.activity === "string" ? lane.activity : null,
        lastEventAt: typeof lane.lastEventAt === "number" ? lane.lastEventAt : null,
      }))
    : [];
  const run: FanoutRun = isRecord(rawRun)
    ? {
        ...emptyFanoutRun(),
        ...rawRun,
        lanes,
        inbox: Array.isArray(rawRun["inbox"]) ? (rawRun["inbox"] as FanoutRun["inbox"]) : [],
        feed: Array.isArray(rawRun["feed"]) ? (rawRun["feed"] as FanoutRun["feed"]) : [],
        decisions: Array.isArray(rawRun["decisions"])
          ? (rawRun["decisions"] as FanoutRun["decisions"])
          : [],
        integration,
      }
    : emptyFanoutRun();
  const normalizedPlan: FanoutPlan = {
    ...(plan as unknown as FanoutPlan),
    budgetTokens:
      typeof plan["budgetTokens"] === "number" && plan["budgetTokens"] > 0
        ? plan["budgetTokens"]
        : null,
  };
  const rawPlanning = value["planning"];
  const planning =
    isRecord(rawPlanning) && typeof rawPlanning["phase"] === "string"
      ? {
          phase: rawPlanning["phase"] as NonNullable<Fanout["planning"]>["phase"],
          message: typeof rawPlanning["message"] === "string" ? rawPlanning["message"] : "",
          readCount: typeof rawPlanning["readCount"] === "number" ? rawPlanning["readCount"] : 0,
          currentTool:
            typeof rawPlanning["currentTool"] === "string" ? rawPlanning["currentTool"] : null,
          startedAt: typeof rawPlanning["startedAt"] === "number" ? rawPlanning["startedAt"] : 0,
          updatedAt: typeof rawPlanning["updatedAt"] === "number" ? rawPlanning["updatedAt"] : 0,
        }
      : null;
  return { ...(value as unknown as Fanout), plan: normalizedPlan, planning, run };
}

/** Durable fanout snapshots. Plans are saved frequently while editing. */
export class FanoutStore {
  private readonly filePath: string;
  private readonly items = new Map<string, Fanout>();
  private loaded = false;
  private writeSequence = 0;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  async load(): Promise<void> {
    if (this.loaded) {
      return;
    }
    this.loaded = true;
    try {
      const parsed = JSON.parse(await readFile(this.filePath, "utf8")) as unknown;
      const fanouts = isRecord(parsed) && Array.isArray(parsed["fanouts"]) ? parsed["fanouts"] : [];
      for (const entry of fanouts) {
        const fanout = parseFanout(entry);
        if (fanout !== null) {
          this.items.set(fanout.id, fanout);
        }
      }
    } catch {
      // A missing or corrupt file starts with no fanouts.
    }
  }

  list(): readonly Fanout[] {
    return [...this.items.values()].sort((left, right) => right.updatedAt - left.updatedAt);
  }

  get(id: string): Fanout | null {
    return this.items.get(id) ?? null;
  }

  async put(fanout: Fanout): Promise<void> {
    this.items.set(fanout.id, fanout);
    await this.save();
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const file: StoredFile = { version: 1, fanouts: this.list() };
    const temporary = `${this.filePath}.${String(process.pid)}.${String(++this.writeSequence)}.tmp`;
    await writeFile(temporary, `${JSON.stringify(file, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporary, this.filePath);
  }
}
