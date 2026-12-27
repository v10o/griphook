import { READ_ONLY_PERMISSIONS } from "../../shared/engine-types";
import type {
  CreateSessionOptions,
  EngineEvent,
  EngineSession,
} from "../../shared/engine-types";
import type {
  FanoutCreateInput,
  FanoutPlan,
  FanoutPlanningPhase,
} from "../../shared/fanout-types";
import type { SessionController } from "../session/session-controller";
import { toolTag, toolTarget } from "../../shared/fanout-run";
import {
  FANOUT_PLAN_MARKER,
  buildPlanningPrompt,
  localLeadPlan,
  planFromLead,
  planFromParsed,
} from "./plan";

export interface PlannedFanout {
  readonly sessionId: string | null;
  readonly projectID: string | null;
  readonly model: string | null;
  readonly readCount: number;
  readonly plan: FanoutPlan;
  readonly warning: string | null;
}

export interface FanoutPlanningProgress {
  readonly phase: FanoutPlanningPhase;
  readonly message: string;
  readonly readCount: number;
  readonly currentTool: string | null;
}

export interface FanoutPlanner {
  plan(
    input: FanoutCreateInput,
    onProgress?: (progress: FanoutPlanningProgress) => void,
  ): Promise<PlannedFanout>;
}

const PLANNING_TIMEOUT_MS = 180_000;
const REPAIR_TIMEOUT_MS = 90_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function readCountFor(messages: readonly { role: string; tools: readonly { tool: string }[] }[]): number {
  let count = 0;
  for (const message of messages) {
    if (message.role !== "assistant") {
      continue;
    }
    for (const tool of message.tools) {
      if (/read|list|glob|grep/iu.test(tool.tool)) {
        count += 1;
      }
    }
  }
  return count;
}

/**
 * The lead is an ordinary engine session. It is asked for a strict JSON plan;
 * permissions are narrowed to reads, and any permission or form request is
 * declined so a planning turn cannot block forever.
 */
export class EngineFanoutPlanner implements FanoutPlanner {
  private readonly controller: SessionController;

  constructor(controller: SessionController) {
    this.controller = controller;
  }

  async plan(
    input: FanoutCreateInput,
    onProgress?: (progress: FanoutPlanningProgress) => void,
  ): Promise<PlannedFanout> {
    const goal = input.goal.trim();
    if (goal.length === 0) {
      throw new Error("Describe what the fanout should accomplish.");
    }

    let reads = 0;
    const report = (
      phase: FanoutPlanningPhase,
      message: string,
      currentTool: string | null = null,
    ): void => {
      onProgress?.({
        phase,
        message,
        readCount: reads,
        currentTool,
      });
    };
    const onTool = (tool: string, toolInput: unknown): void => {
      if (/read|list|glob|grep/iu.test(tool)) {
        reads += 1;
      }
      const target = toolTarget(toolInput);
      report(
        "reading",
        target.length === 0 ? `Lead is using ${tool}.` : `Lead is reading ${target}.`,
        `${toolTag(tool)} ${target}`.trim(),
      );
    };

    let session: EngineSession | null = null;
    try {
      const options: CreateSessionOptions = {
        title: `Fanout: ${goal.slice(0, 48)}`,
        ...(input.model === undefined || input.model === null || input.model.length === 0
          ? {}
          : { model: input.model }),
      };
      session = await this.controller.create(input.directory, options);
      await this.controller
        .updateSession({ sessionId: session.id, permissions: READ_ONLY_PERMISSIONS })
        .catch(() => undefined);

      const prompt = buildPlanningPrompt(goal, input.directory, input.context ?? null);
      report("reading", "The lead is reading the repository.", null);
      let text = await this.ask(session.id, prompt, PLANNING_TIMEOUT_MS, onTool);
      report("drafting", "The lead is drafting the task breakdown.", null);
      let plan: FanoutPlan;
      try {
        plan = planFromParsed(planFromLead(text, goal));
      } catch {
        // One repair round: models sometimes wrap or preface the JSON.
        report("repairing", "The lead's first response was not a valid plan; asking for a repair.", null);
        text = await this.ask(
          session.id,
          `${FANOUT_PLAN_MARKER}\nYour previous response was not a valid plan. Return ONLY the fenced json plan for this goal, with no prose before or after:\n${goal}`,
          REPAIR_TIMEOUT_MS,
          onTool,
        );
        plan = planFromParsed(planFromLead(text, goal));
      }

      const messages = await this.controller.history(session.id);
      const readCount = readCountFor(messages);
      reads = readCount;
      await this.controller
        .updateSession({ sessionId: session.id, archived: true })
        .catch(() => undefined);
      report("ready", "Plan ready.", null);

      return {
        sessionId: session.id,
        projectID: session.projectID,
        model: session.model ?? input.model ?? null,
        readCount,
        plan,
        warning: null,
      };
    } catch (error) {
      const fallback = localLeadPlan(goal);
      report("ready", "The lead could not finish; a local draft plan is ready.");
      if (session !== null) {
        await this.controller
          .updateSession({ sessionId: session.id, archived: true })
          .catch(() => undefined);
      }
      return {
        sessionId: session?.id ?? null,
        projectID: session?.projectID ?? null,
        model: session?.model ?? input.model ?? null,
        readCount: 0,
        plan: planFromParsed(fallback),
        warning: `The lead could not finish planning (${errorMessage(error)}). A local draft is shown.`,
      };
    }
  }

  private ask(
    sessionId: string,
    prompt: string,
    timeoutMs: number,
    onTool?: (tool: string, input: unknown) => void,
  ): Promise<string> {
    const turn = this.waitForTurn(sessionId, timeoutMs, onTool);
    return this.controller
      .sendPrompt(sessionId, { text: prompt })
      .then(() => turn)
      .then(async (outcome) => {
        if (!outcome.ok) {
          throw new Error(outcome.error ?? "the lead did not complete the plan");
        }
        const messages = await this.controller.history(sessionId);
        const assistant = [...messages].reverse().find((message) => message.role === "assistant");
        if (assistant === undefined || assistant.text.trim().length === 0) {
          throw new Error("the lead returned an empty plan");
        }
        return assistant.text;
      });
  }

  private waitForTurn(
    sessionId: string,
    timeoutMs: number,
    onTool?: (tool: string, input: unknown) => void,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    return new Promise((resolve) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;

      const finish = (result: { readonly ok: boolean; readonly error?: string }): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        off();
        resolve(result);
      };

      const off = this.controller.subscribeEvents(sessionId, (event: EngineEvent) => {
        if (event.type === "tool-start") {
          onTool?.(event.tool, event.input);
          return;
        }
        if (event.type === "permission-request") {
          void this.controller
            .replyPermission(
              event.requestId,
              "reject",
              "Planning is read-only. Return the plan and questions as JSON.",
            )
            .catch(() => undefined);
          return;
        }
        if (event.type === "form-request") {
          void this.controller
            .cancelForm(event.form.id, "Return the plan and questions as JSON.")
            .catch(() => undefined);
          return;
        }
        if (event.type === "step-end") {
          finish({
            ok: event.reason === "complete",
            ...(event.reason === "complete"
              ? {}
              : { error: `the lead stopped planning (${event.reason})` }),
          });
          return;
        }
        if (event.type === "error" && event.endsTurn !== false) {
          finish({ ok: false, error: event.message });
        }
      });

      timer = setTimeout(() => {
        finish({ ok: false, error: "the lead took too long to plan" });
      }, timeoutMs);
      timer.unref();
    });
  }
}
