/**
 * Slash commands for the composer. The engine owns project commands
 * (`command.list`); the app supplies the desktop commands that the OpenCode
 * TUI normally handles client-side.
 */

import type { EngineCommand } from "../shared/engine-types";

export type SlashCommandSource = "app" | "engine";

export interface SlashCommandItem {
  /** Name without the leading slash. */
  readonly name: string;
  readonly description: string;
  readonly source: SlashCommandSource;
}

export interface SlashInput {
  readonly name: string;
  /** Everything after the command name, trimmed. */
  readonly args: string;
}

export const APP_SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    name: "help",
    description: "Show keyboard shortcuts and the available commands",
    source: "app",
  },
  {
    name: "init",
    description: "Initialize AGENTS.md for this project",
    source: "app",
  },
  {
    name: "initialize",
    description: "Alias for /init",
    source: "app",
  },
  {
    name: "compact",
    description: "Compact the current conversation",
    source: "app",
  },
  {
    name: "new",
    description: "Start a new session",
    source: "app",
  },
  {
    name: "sessions",
    description: "Search and jump to a session, file or setting",
    source: "app",
  },
  {
    name: "skills",
    description: "Pick a global, built-in or project skill to activate",
    source: "app",
  },
  {
    name: "skill",
    description: "Alias for /skills; /skill <name> activates it directly",
    source: "app",
  },
  {
    name: "models",
    description: "Open the model picker",
    source: "app",
  },
  {
    name: "model",
    description: "Alias for /models",
    source: "app",
  },
  {
    name: "auto",
    description: "Toggle automatic model selection",
    source: "app",
  },
  {
    name: "context",
    description: "Show the environment panel and context usage",
    source: "app",
  },
  {
    name: "export",
    description: "Export this chat as Markdown",
    source: "app",
  },
  {
    name: "archive",
    description: "Archive this chat",
    source: "app",
  },
  {
    name: "permissions",
    description: "Review saved permission rules",
    source: "app",
  },
  {
    name: "settings",
    description: "Open Settings",
    source: "app",
  },
  {
    name: "security",
    description: "Scan this project for security issues",
    source: "app",
  },
  {
    name: "connect",
    description: "Open API key settings",
    source: "app",
  },
];

const COMMAND_NAME = /^\/([a-zA-Z0-9][a-zA-Z0-9._-]*)(?:\s+([\s\S]*))?$/u;

/** Parse a draft that starts with a slash command. */
export function parseSlashInput(text: string): SlashInput | null {
  const value = text.trim();
  if (!value.startsWith("/")) {
    return null;
  }
  const match = COMMAND_NAME.exec(value);
  if (match === null) {
    return null;
  }
  const name = match[1] ?? "";
  if (name.length === 0) {
    return null;
  }
  return { name, args: (match[2] ?? "").trim() };
}

/**
 * Commands to show while the composer contains `/<prefix>`. The menu closes
 * once the user types a space: the rest is an argument, not another command.
 */
export function slashSuggestions(
  text: string,
  commands: readonly SlashCommandItem[],
): readonly SlashCommandItem[] {
  if (!text.startsWith("/")) {
    return [];
  }
  const query = text.slice(1);
  if (/\s/u.test(query)) {
    return [];
  }
  const prefix = query.toLowerCase();
  if (prefix.length === 0) {
    return commands;
  }
  return commands
    .filter((command) => command.name.toLowerCase().startsWith(prefix))
    .slice(0, 14);
}

/**
 * App commands first. A project command may not shadow a built-in command with
 * the same name; project commands keep their own description otherwise.
 */
export function mergeSlashCommands(
  engineCommands: readonly EngineCommand[],
  appCommands: readonly SlashCommandItem[] = APP_SLASH_COMMANDS,
): readonly SlashCommandItem[] {
  const seen = new Set(appCommands.map((command) => command.name));
  const project: SlashCommandItem[] = [];
  for (const command of engineCommands) {
    const name = command.name.replace(/^\//u, "").trim();
    if (name.length === 0 || seen.has(name)) {
      continue;
    }
    seen.add(name);
    project.push({
      name,
      description: command.description ?? "Project command",
      source: "engine",
    });
  }
  return [...appCommands, ...project];
}

/** Text to insert when a command is chosen with Tab instead of run. */
export function slashInsertion(name: string): string {
  return `/${name} `;
}
