import { describe, expect, it } from "vitest";
import type { EngineSession } from "../../src/shared/engine-types";
import {
  ALL_SESSIONS,
  SESSION_STATE_LABELS,
  filterSessionRows,
  groupSessionRows,
  splitArchived,
} from "../../src/renderer/session-list";
import type { SessionRow, SessionState } from "../../src/renderer/session-list";

const now = new Date(2026, 11, 10, 12, 0, 0).getTime();
const day = 86_400_000;

function makeSession(id: string, createdAt: number, directory = "/work/ledger"): EngineSession {
  return {
    id,
    projectID: "project-1",
    directory,
    createdAt,
    updatedAt: createdAt,
    title: id,
    archived: false,
    busySince: null,
    outcome: null,
    model: null,
    agent: null,
  };
}

function row(id: string, createdAt: number, state: SessionState, directory = "/work/ledger"): SessionRow {
  return { session: makeSession(id, createdAt, directory), state };
}

describe("groupSessionRows", () => {
  it("buckets chats into Today, Last 3 days, Last 30 days and Older", () => {
    const rows = [
      row("today", now - 3_600_000, "idle"),
      row("three", now - 2 * day, "idle"),
      row("thirty", now - 10 * day, "idle"),
      row("older", now - 40 * day, "idle"),
    ];

    const groups = groupSessionRows(rows, now);

    expect(groups.map((group) => group.label)).toEqual([
      "Today",
      "Last 3 days",
      "Last 30 days",
      "Older",
    ]);
    expect(groups.map((group) => group.rows.map((item) => item.session.id))).toEqual([
      ["today"],
      ["three"],
      ["thirty"],
      ["older"],
    ]);
  });

  it("hides empty groups", () => {
    const groups = groupSessionRows([row("today", now - 60_000, "idle")], now);
    expect(groups.map((group) => group.label)).toEqual(["Today"]);
  });

  it("sorts approval rows first within a group, then newest first", () => {
    const rows = [
      row("newest", now - 60_000, "idle"),
      row("waiting", now - 3_600_000, "approval"),
      row("middle", now - 600_000, "done"),
    ];

    const [today] = groupSessionRows(rows, now);
    expect(today?.rows.map((item) => item.session.id)).toEqual(["waiting", "newest", "middle"]);
  });

  it("keeps approval ordering per group rather than across groups", () => {
    const rows = [
      row("today", now - 60_000, "idle"),
      row("old-waiting", now - 2 * day, "approval"),
    ];

    const groups = groupSessionRows(rows, now);
    expect(groups[0]?.rows.map((item) => item.session.id)).toEqual(["today"]);
    expect(groups[1]?.rows.map((item) => item.session.id)).toEqual(["old-waiting"]);
  });
});

describe("filterSessionRows", () => {
  const rows = [
    row("a", now - 1_000, "approval", "/work/ledger"),
    row("b", now - 2_000, "running", "/work/other"),
    row("c", now - 3_000, "done", "/work/ledger"),
  ];

  it("passes every row through the all filter", () => {
    expect(filterSessionRows(rows, ALL_SESSIONS)).toHaveLength(3);
  });

  it("filters by status", () => {
    const filtered = filterSessionRows(rows, { status: "approval", directory: null });
    expect(filtered.map((item) => item.session.id)).toEqual(["a"]);
  });

  it("filters by project directory", () => {
    const filtered = filterSessionRows(rows, { status: "all", directory: "/work/ledger" });
    expect(filtered.map((item) => item.session.id)).toEqual(["a", "c"]);
  });

  it("combines status and project filters", () => {
    const filtered = filterSessionRows(rows, { status: "done", directory: "/work/ledger" });
    expect(filtered.map((item) => item.session.id)).toEqual(["c"]);
  });
});

describe("SESSION_STATE_LABELS", () => {
  it("writes every state in words", () => {
    expect(SESSION_STATE_LABELS).toEqual({
      approval: "Needs approval",
      stopping: "Stopping",
      running: "Running",
      done: "Done",
      failed: "Failed",
      stopped: "Stopped",
      idle: "Idle",
    });
  });
});

describe("splitArchived", () => {
  it("keeps archived chats out of the rail and lists them newest first", () => {
    const active = makeSession("active", now - 5_000);
    const older = { ...makeSession("older", now - 60_000), archived: true, updatedAt: now - 40_000 };
    const newer = { ...makeSession("newer", now - 30_000), archived: true, updatedAt: now - 1_000 };

    const split = splitArchived([active, older, newer]);

    expect(split.active.map((item) => item.id)).toEqual(["active"]);
    expect(split.archived.map((item) => item.id)).toEqual(["newer", "older"]);
  });

  it("returns an empty archived list when nothing is archived", () => {
    expect(splitArchived([makeSession("only", now)]).archived).toEqual([]);
  });
});
