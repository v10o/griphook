import { BrowserWindow } from "electron";
import { handleIpc } from "../ipc-guard";
import {
  FANOUT_CHANNELS,
  type FanoutCreateInput,
  type FanoutPlan,
} from "../../shared/fanout-types";
import type { FanoutService } from "./service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function parsePlan(value: unknown): FanoutPlan {
  if (!isRecord(value)) {
    throw new TypeError("plan must be an object");
  }
  if (
    typeof value["draft"] !== "number" ||
    typeof value["summary"] !== "string" ||
    typeof value["targetBranch"] !== "string" ||
    typeof value["maxParallel"] !== "number" ||
    !Array.isArray(value["tasks"]) ||
    !Array.isArray(value["questions"])
  ) {
    throw new TypeError("plan is missing required fields");
  }
  for (const task of value["tasks"]) {
    if (
      !isRecord(task) ||
      typeof task["id"] !== "string" ||
      typeof task["role"] !== "string" ||
      typeof task["title"] !== "string" ||
      !Array.isArray(task["scope"]) ||
      !Array.isArray(task["dependsOn"])
    ) {
      throw new TypeError("plan contains an invalid task");
    }
  }
  for (const question of value["questions"]) {
    if (
      !isRecord(question) ||
      typeof question["id"] !== "string" ||
      typeof question["question"] !== "string"
    ) {
      throw new TypeError("plan contains an invalid question");
    }
  }
  return value as unknown as FanoutPlan;
}

function parseCreate(value: unknown): FanoutCreateInput {
  if (!isRecord(value)) {
    throw new TypeError("fanout input must be an object");
  }
  const goal = requireString(value["goal"], "goal");
  const directory = requireString(value["directory"], "directory");
  const model = value["model"];
  if (model !== undefined && model !== null && typeof model !== "string") {
    throw new TypeError("model must be a string or null");
  }
  const context = value["context"];
  if (context !== undefined && context !== null && typeof context !== "string") {
    throw new TypeError("context must be a string or null");
  }
  return {
    goal,
    directory,
    model: typeof model === "string" ? model : null,
    ...(typeof context === "string" && context.trim().length > 0
      ? { context: context.trim() }
      : {}),
  };
}

function parseTarget(value: unknown): string {
  return requireString(value, "target branch");
}

function parseAutonomy(value: unknown): "low" | "medium" | "high" {
  if (value !== "low" && value !== "medium" && value !== "high") {
    throw new TypeError("autonomy must be low, medium or high");
  }
  return value;
}

function parseParallel(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 8) {
    throw new TypeError("maxParallel must be a whole number from 1 to 8");
  }
  return value;
}

export function registerFanoutIpc(service: FanoutService): void {
  service.onChange((fanout) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(FANOUT_CHANNELS.event, fanout);
    }
  });

  handleIpc(FANOUT_CHANNELS.list, () => service.list());

  handleIpc(FANOUT_CHANNELS.create, (_event, input: unknown) => {
    return service.create(parseCreate(input));
  });

  handleIpc(FANOUT_CHANNELS.get, (_event, id: unknown) => {
    return service.get(requireString(id, "fanout id"));
  });

  handleIpc(FANOUT_CHANNELS.savePlan, (_event, id: unknown, plan: unknown) => {
    return service.savePlan(requireString(id, "fanout id"), parsePlan(plan));
  });

  handleIpc(
    FANOUT_CHANNELS.preflight,
    (_event, id: unknown, plan: unknown, target: unknown, parallel: unknown) => {
      return service.preflight(
        requireString(id, "fanout id"),
        parsePlan(plan),
        parseTarget(target),
        parseParallel(parallel),
      );
    },
  );

  handleIpc(
    FANOUT_CHANNELS.approve,
    (_event, id: unknown, plan: unknown, target: unknown, parallel: unknown) => {
      return service.approve(
        requireString(id, "fanout id"),
        parsePlan(plan),
        parseTarget(target),
        parseParallel(parallel),
      );
    },
  );

  handleIpc(
    FANOUT_CHANNELS.answer,
    (_event, id: unknown, itemId: unknown, answer: unknown) => {
      return service.answer(
        requireString(id, "fanout id"),
        requireString(itemId, "inbox item id"),
        requireString(answer, "answer"),
      );
    },
  );

  handleIpc(FANOUT_CHANNELS.startEarly, (_event, id: unknown, taskId: unknown) => {
    return service.startEarly(
      requireString(id, "fanout id"),
      requireString(taskId, "task id"),
    );
  });

  handleIpc(
    FANOUT_CHANNELS.retry,
    (_event, id: unknown, taskId: unknown, notes: unknown) => {
      if (notes !== undefined && notes !== null && typeof notes !== "string") {
        throw new TypeError("notes must be a string");
      }
      return service.retry(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
        typeof notes === "string" ? notes : null,
      );
    },
  );

  handleIpc(
    FANOUT_CHANNELS.recoverTask,
    (_event, id: unknown, taskId: unknown, notes: unknown) => {
      if (notes !== undefined && notes !== null && typeof notes !== "string") {
        throw new TypeError("notes must be a string");
      }
      return service.recoverTask(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
        typeof notes === "string" ? notes : null,
      );
    },
  );

  handleIpc(FANOUT_CHANNELS.pause, (_event, id: unknown) =>
    service.pause(requireString(id, "fanout id")),
  );

  handleIpc(FANOUT_CHANNELS.resume, (_event, id: unknown) =>
    service.resume(requireString(id, "fanout id")),
  );

  handleIpc(FANOUT_CHANNELS.recoverRun, (_event, id: unknown) =>
    service.recoverRun(requireString(id, "fanout id")),
  );

  handleIpc(FANOUT_CHANNELS.stop, (_event, id: unknown) =>
    service.stop(requireString(id, "fanout id")),
  );

  handleIpc(
    FANOUT_CHANNELS.message,
    (_event, id: unknown, taskId: unknown, text: unknown) =>
      service.message(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
        requireString(text, "message"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.stopTask,
    (_event, id: unknown, taskId: unknown) =>
      service.stopTask(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.setModel,
    (_event, id: unknown, taskId: unknown, model: unknown) =>
      service.setModel(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
        requireString(model, "model"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.skipTask,
    (_event, id: unknown, taskId: unknown) =>
      service.skipTask(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.setAutonomy,
    (_event, id: unknown, taskId: unknown, autonomy: unknown) =>
      service.setAutonomy(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
        parseAutonomy(autonomy),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.laneHistory,
    (_event, id: unknown, taskId: unknown) =>
      service.laneHistory(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.laneDiff,
    (_event, id: unknown, taskId: unknown) =>
      service.laneDiff(
        requireString(id, "fanout id"),
        requireString(taskId, "task id"),
      ),
  );

  handleIpc(FANOUT_CHANNELS.rerunChecks, (_event, id: unknown) =>
    service.rerunChecks(requireString(id, "fanout id")),
  );

  handleIpc(
    FANOUT_CHANNELS.acceptOverlap,
    (_event, id: unknown, overlapId: unknown) =>
      service.acceptOverlap(
        requireString(id, "fanout id"),
        requireString(overlapId, "overlap id"),
      ),
  );

  handleIpc(
    FANOUT_CHANNELS.rejectOverlap,
    (_event, id: unknown, overlapId: unknown, note: unknown) =>
      service.rejectOverlap(
        requireString(id, "fanout id"),
        requireString(overlapId, "overlap id"),
        requireString(note, "note"),
      ),
  );

  handleIpc(FANOUT_CHANNELS.finalize, (_event, id: unknown) =>
    service.finalize(requireString(id, "fanout id")),
  );

  handleIpc(FANOUT_CHANNELS.reuse, (_event, id: unknown) =>
    service.reuse(requireString(id, "fanout id")),
  );
}
