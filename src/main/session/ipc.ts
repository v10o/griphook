import { BrowserWindow } from "electron";
import { handleIpc } from "../ipc-guard";
import {
  SESSION_CHANNELS,
  type CreateSessionOptions,
  type EnginePermissionEntry,
  type FormAnswers,
  type PermissionReply,
  type SavedPermissionPatch,
  type SessionListOptions,
  type UpdateSessionInput,
  type WorktreeCreateOptions,
} from "../../shared/engine-types";
import { SessionController } from "./session-controller";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePermissionEntries(value: unknown): readonly EnginePermissionEntry[] {
  if (!Array.isArray(value)) {
    throw new TypeError("permissions must be an array");
  }
  return value.map((entry) => {
    if (
      !isRecord(entry) ||
      typeof entry["action"] !== "string" ||
      typeof entry["resource"] !== "string"
    ) {
      throw new TypeError("each permission needs an action and a resource");
    }
    const effect = entry["effect"];
    if (effect !== "allow" && effect !== "deny" && effect !== "ask") {
      throw new TypeError("permission effect must be allow, deny, or ask");
    }
    return { action: entry["action"], resource: entry["resource"], effect };
  });
}

function parseUpdateSession(value: unknown): UpdateSessionInput {
  if (!isRecord(value) || typeof value["sessionId"] !== "string") {
    throw new TypeError("a sessionId is required");
  }
  const input: {
    sessionId: string;
    title?: string;
    archived?: boolean;
    permissions?: readonly EnginePermissionEntry[];
  } = { sessionId: value["sessionId"] };

  if (value["title"] !== undefined) {
    if (typeof value["title"] !== "string") {
      throw new TypeError("title must be a string");
    }
    input.title = value["title"];
  }
  if (value["archived"] !== undefined) {
    if (typeof value["archived"] !== "boolean") {
      throw new TypeError("archived must be a boolean");
    }
    input.archived = value["archived"];
  }
  if (value["permissions"] !== undefined) {
    input.permissions = parsePermissionEntries(value["permissions"]);
  }
  return input;
}

function parseSavedPermissionPatch(value: unknown): SavedPermissionPatch {
  if (!isRecord(value)) {
    throw new TypeError("a patch object is required");
  }
  const patch: { action?: string; resource?: string } = {};
  if (value["action"] !== undefined) {
    if (typeof value["action"] !== "string") {
      throw new TypeError("action must be a string");
    }
    patch.action = value["action"];
  }
  if (value["resource"] !== undefined) {
    if (typeof value["resource"] !== "string") {
      throw new TypeError("resource must be a string");
    }
    patch.resource = value["resource"];
  }
  return patch;
}

function parseWorktreeOptions(value: unknown): WorktreeCreateOptions | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!isRecord(value)) {
    throw new TypeError("worktree options must be an object");
  }
  const options: { name?: string; branch?: string; from?: string; directory?: string } = {};
  for (const key of ["name", "branch", "from", "directory"] as const) {
    const entry = value[key];
    if (entry !== undefined) {
      if (typeof entry !== "string") {
        throw new TypeError(`${key} must be a string`);
      }
      options[key] = entry;
    }
  }
  return options;
}

function requireString(value: unknown, name: string): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a string`);
  }
  return value;
}

function optionalLimit(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("limit must be a number");
  }
  return value;
}

function parseSessionOptions(value: unknown): CreateSessionOptions | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const options: { title?: string; agent?: string; model?: string } = {};
  if (typeof value["title"] === "string") {
    options.title = value["title"];
  }
  if (typeof value["agent"] === "string") {
    options.agent = value["agent"];
  }
  if (typeof value["model"] === "string") {
    options.model = value["model"];
  }
  return options;
}

function parseSessionListOptions(value: unknown): SessionListOptions | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const options: {
    directory?: string;
    search?: string;
    archived?: boolean;
    limit?: number;
  } = {};
  if (typeof value["directory"] === "string") {
    options.directory = value["directory"];
  }
  if (typeof value["search"] === "string") {
    options.search = value["search"];
  }
  if (typeof value["archived"] === "boolean") {
    options.archived = value["archived"];
  }
  if (typeof value["limit"] === "number" && Number.isFinite(value["limit"])) {
    options.limit = value["limit"];
  }
  return options;
}

function parsePermissionReply(value: unknown): PermissionReply {
  if (value === "once" || value === "always" || value === "reject") {
    return value;
  }
  throw new Error("invalid permission reply");
}

function parsePermissionMessage(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error("permission message must be a string");
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, 2_000);
}

function parseFormAnswers(value: unknown): FormAnswers {
  if (!isRecord(value)) {
    throw new Error("form answers must be an object");
  }
  const answers: Record<string, string | readonly string[]> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") {
      answers[key] = entry;
      continue;
    }
    if (Array.isArray(entry) && entry.every((item) => typeof item === "string")) {
      answers[key] = entry;
      continue;
    }
    throw new Error(`invalid answer for ${key}`);
  }
  return answers;
}

export function registerSessionIpc(controller: SessionController): void {
  controller.onEvent((event) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(SESSION_CHANNELS.event, event);
    }
  });

  handleIpc(SESSION_CHANNELS.create, (_event, directory: unknown, opts: unknown) => {
    if (typeof directory !== "string") {
      throw new Error("directory must be a string");
    }
    return controller.create(directory, parseSessionOptions(opts));
  });

  handleIpc(SESSION_CHANNELS.move, (_event, sessionId: unknown, directory: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    if (typeof directory !== "string") {
      throw new Error("directory must be a string");
    }
    return controller.moveSession(sessionId, directory);
  });

  handleIpc(SESSION_CHANNELS.history, (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    return controller.history(sessionId);
  });

  handleIpc(SESSION_CHANNELS.list, (_event, options: unknown) => {
    return controller.listSessions(parseSessionListOptions(options));
  });

  handleIpc(SESSION_CHANNELS.rename, (_event, sessionId: unknown, title: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    if (typeof title !== "string") {
      throw new Error("title must be a string");
    }
    return controller.renameSession(sessionId, title);
  });

  handleIpc(SESSION_CHANNELS.active, () => controller.runningSessions());

  handleIpc(SESSION_CHANNELS.pendingPermissions, (_event, directory: unknown) => {
    if (directory !== undefined && typeof directory !== "string") {
      throw new Error("directory must be a string when provided");
    }
    return controller.pendingPermissions(typeof directory === "string" ? directory : undefined);
  });

  handleIpc(SESSION_CHANNELS.diff, (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    return controller.diff(sessionId);
  });

  handleIpc(
    SESSION_CHANNELS.revertChanges,
    (_event, sessionId: unknown, directory: unknown, files: unknown) => {
      if (typeof sessionId !== "string") {
        throw new Error("sessionId must be a string");
      }
      if (typeof directory !== "string") {
        throw new Error("directory must be a string");
      }
      // A malformed list must not fall through to "every file": reverting
      // all of a session's patches is the widest action there is.
      if (files !== undefined && !Array.isArray(files)) {
        throw new TypeError("files must be an array of paths");
      }
      const selected = Array.isArray(files)
        ? files.map((file) => {
            if (typeof file !== "string") {
              throw new TypeError("every file must be a string path");
            }
            return file;
          })
        : undefined;
      return controller.revertChanges(sessionId, directory, selected);
    },
  );

  handleIpc(SESSION_CHANNELS.undoRevert, (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    return controller.undoRevert(sessionId);
  });

  handleIpc(SESSION_CHANNELS.sendPrompt, (_event, sessionId: unknown, input: unknown) => {
    if (typeof sessionId !== "string" || !isRecord(input) || typeof input["text"] !== "string") {
      throw new Error("invalid prompt input");
    }
    const files =
      Array.isArray(input["files"]) && input["files"].every((file) => typeof file === "string")
        ? input["files"]
        : undefined;
    const prompt: {
      text: string;
      id?: string;
      files?: readonly string[];
      delivery?: "steer" | "queue";
    } = {
      text: input["text"],
    };
    if (typeof input["id"] === "string") {
      prompt.id = input["id"];
    }
    if (files !== undefined) {
      prompt.files = files;
    }
    if (input["delivery"] === "steer" || input["delivery"] === "queue") {
      prompt.delivery = input["delivery"];
    }
    return controller.sendPrompt(sessionId, prompt);
  });

  handleIpc(SESSION_CHANNELS.listCommands, (_event, directory: unknown) => {
    return controller.listCommands(requireString(directory, "directory"));
  });

  handleIpc(SESSION_CHANNELS.listSkills, (_event, directory: unknown) => {
    return controller.listSkills(requireString(directory, "directory"));
  });

  handleIpc(
    SESSION_CHANNELS.activateSkill,
    (_event, sessionId: unknown, skillId: unknown) => {
      const id = requireString(skillId, "skill id");
      if (id.length > 256) {
        throw new Error("skill id is too long");
      }
      return controller.activateSkill(requireString(sessionId, "sessionId"), id);
    },
  );

  handleIpc(
    SESSION_CHANNELS.runCommand,
    (
      _event,
      sessionId: unknown,
      name: unknown,
      text: unknown,
      files: unknown,
    ) => {
      const command = requireString(name, "command name").trim().replace(/^\//u, "");
      if (command.length === 0 || command.length > 128) {
        throw new Error("command name must be between 1 and 128 characters");
      }
      if (typeof text !== "string") {
        throw new TypeError("command text must be a string");
      }
      let selected: readonly string[] | undefined;
      if (files !== undefined) {
        if (!Array.isArray(files) || !files.every((file) => typeof file === "string")) {
          throw new TypeError("files must be an array of paths");
        }
        selected = files;
      }
      return controller.runCommand(
        requireString(sessionId, "sessionId"),
        command,
        text,
        selected,
      );
    },
  );

  handleIpc(SESSION_CHANNELS.cancelPrompt, (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    return controller.cancelPrompt(sessionId);
  });

  handleIpc(
    SESSION_CHANNELS.replyPermission,
    (_event, requestId: unknown, reply: unknown, message: unknown) => {
      if (typeof requestId !== "string") {
        throw new Error("requestId must be a string");
      }
      return controller.replyPermission(
        requestId,
        parsePermissionReply(reply),
        parsePermissionMessage(message),
      );
    },
  );

  handleIpc(SESSION_CHANNELS.listSavedPermissions, () => controller.listSavedPermissions());
  handleIpc(SESSION_CHANNELS.revokeSavedPermission, (_event, id: unknown) => {
    if (typeof id !== "string") {
      throw new Error("permission id must be a string");
    }
    return controller.revokeSavedPermission(id);
  });

  handleIpc(SESSION_CHANNELS.pendingForms, (_event, sessionId: unknown) => {
    if (typeof sessionId !== "string") {
      throw new Error("sessionId must be a string");
    }
    return controller.pendingForms(sessionId);
  });

  handleIpc(SESSION_CHANNELS.replyForm, (_event, formId: unknown, answer: unknown) => {
    if (typeof formId !== "string") {
      throw new Error("formId must be a string");
    }
    return controller.replyForm(formId, parseFormAnswers(answer));
  });

  handleIpc(SESSION_CHANNELS.cancelForm, (_event, formId: unknown, message: unknown) => {
    if (typeof formId !== "string") {
      throw new Error("formId must be a string");
    }
    if (message !== undefined && typeof message !== "string") {
      throw new TypeError("message must be a string");
    }
    const note = typeof message === "string" ? message.trim() : "";
    return controller.cancelForm(formId, note.length === 0 ? undefined : note);
  });

  handleIpc(SESSION_CHANNELS.updateSavedPermission, (_event, id: unknown, patch: unknown) => {
    return controller.updateSavedPermission(
      requireString(id, "permission id"),
      parseSavedPermissionPatch(patch),
    );
  });

  handleIpc(SESSION_CHANNELS.listModels, (_event, directory: unknown) => {
    return controller.listModels(requireString(directory, "directory"));
  });

  handleIpc(SESSION_CHANNELS.setSessionModel, (_event, sessionId: unknown, model: unknown) => {
    return controller.setSessionModel(
      requireString(sessionId, "sessionId"),
      requireString(model, "model"),
    );
  });

  handleIpc(SESSION_CHANNELS.updateSession, (_event, input: unknown) => {
    return controller.updateSession(parseUpdateSession(input));
  });

  handleIpc(SESSION_CHANNELS.forkSession, (_event, sessionId: unknown, before: unknown) => {
    return controller.forkSession(
      requireString(sessionId, "sessionId"),
      before === undefined ? undefined : requireString(before, "before"),
    );
  });

  handleIpc(SESSION_CHANNELS.exportSession, (_event, sessionId: unknown) => {
    return controller.exportSession(requireString(sessionId, "sessionId"));
  });

  handleIpc(SESSION_CHANNELS.compactSession, (_event, sessionId: unknown) => {
    return controller.compactSession(requireString(sessionId, "sessionId"));
  });

  handleIpc(SESSION_CHANNELS.contextUsage, (_event, sessionId: unknown) => {
    return controller.contextUsage(requireString(sessionId, "sessionId"));
  });

  handleIpc(SESSION_CHANNELS.usageLimits, (_event, directory: unknown) => {
    return controller.usageLimits(requireString(directory, "directory"));
  });

  handleIpc(SESSION_CHANNELS.listInbox, (_event, sessionId: unknown) => {
    return controller.listInbox(requireString(sessionId, "sessionId"));
  });

  handleIpc(SESSION_CHANNELS.cancelInbox, (_event, sessionId: unknown, itemId: unknown) => {
    return controller.cancelInbox(
      requireString(sessionId, "sessionId"),
      requireString(itemId, "itemId"),
    );
  });

  handleIpc(
    SESSION_CHANNELS.updateInbox,
    (_event, sessionId: unknown, itemId: unknown, delivery: unknown) => {
      if (delivery !== "steer" && delivery !== "queue") {
        throw new Error("delivery must be steer or queue");
      }
      return controller.updateInbox(
        requireString(sessionId, "sessionId"),
        requireString(itemId, "itemId"),
        delivery,
      );
    },
  );

  handleIpc(SESSION_CHANNELS.listWorktrees, (_event, projectId: unknown) => {
    return controller.listWorktrees(requireString(projectId, "projectId"));
  });

  handleIpc(SESSION_CHANNELS.createWorktree, (_event, projectId: unknown, options: unknown) => {
    return controller.createWorktree(
      requireString(projectId, "projectId"),
      parseWorktreeOptions(options),
    );
  });

  handleIpc(
    SESSION_CHANNELS.removeWorktree,
    (_event, projectId: unknown, directory: unknown, force: unknown) => {
      if (force !== undefined && typeof force !== "boolean") {
        throw new Error("force must be a boolean");
      }
      return controller.removeWorktree(
        requireString(projectId, "projectId"),
        requireString(directory, "directory"),
        force,
      );
    },
  );

  handleIpc(SESSION_CHANNELS.vcsStatus, (_event, directory: unknown) => {
    return controller.vcsStatus(requireString(directory, "directory"));
  });

  handleIpc(SESSION_CHANNELS.workingDiff, (_event, directory: unknown) => {
    return controller.workingDiff(requireString(directory, "directory"));
  });

  handleIpc(SESSION_CHANNELS.listBranches, (_event, directory: unknown, limit: unknown) => {
    return controller.listBranches(
      requireString(directory, "directory"),
      optionalLimit(limit),
    );
  });

  handleIpc(
    SESSION_CHANNELS.searchFiles,
    (_event, directory: unknown, query: unknown, limit: unknown) => {
      return controller.searchFiles(
        requireString(directory, "directory"),
        requireString(query, "query"),
        optionalLimit(limit),
      );
    },
  );
}
