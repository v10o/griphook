import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join } from "node:path";

export interface EditorCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export type EditorEnv = Readonly<Record<string, string | undefined>>;

/**
 * Editors that need a terminal. Launching one from a GUI with no TTY leaves no
 * visible window, so `$EDITOR=nano` must not win over a real desktop editor.
 */
const TERMINAL_EDITORS = new Set([
  "ed",
  "emacs",
  "helix",
  "hx",
  "joe",
  "kak",
  "less",
  "mcedit",
  "micro",
  "more",
  "nano",
  "nvim",
  "pico",
  "vi",
  "vim",
]);

/**
 * Split `$VISUAL` or `$EDITOR` into a command and its arguments. Whitespace
 * inside quotes, or in a path that exists on this machine, does not separate
 * arguments: editors often live at paths with spaces in them.
 */
export function splitEditorCommand(configured: string | undefined): string[] {
  const value = configured?.trim() ?? "";
  if (value.length === 0) {
    return [];
  }
  if (!value.includes(" ") || existsSync(value)) {
    return [value];
  }
  const parts = value.match(/"[^"]*"|'[^']*'|\S+/gu) ?? [];
  return parts.map((part) => {
    const quoted =
      (part.startsWith('"') && part.endsWith('"')) ||
      (part.startsWith("'") && part.endsWith("'"));
    return quoted ? part.slice(1, -1) : part;
  });
}

function baseName(command: string): string {
  return (command.split(/[\\/]/u).pop() ?? command).toLowerCase();
}

function isTerminalEditor(parts: readonly string[]): boolean {
  const command = parts[0];
  return command === undefined || TERMINAL_EDITORS.has(baseName(command));
}

function isVsCode(command: string): boolean {
  const base = baseName(command);
  return base === "code" || base === "code-insiders" || base === "codium";
}

/** True when a command can be spawned from this process's PATH. */
export function commandOnPath(command: string, env: EditorEnv): boolean {
  if (command.includes("/") || command.includes("\\")) {
    return existsSync(command);
  }

  const path = env["PATH"] ?? "";
  if (path.length === 0) {
    return false;
  }

  const extensions =
    process.platform === "win32"
      ? (env["PATHEXT"] ?? ".EXE;.CMD;.BAT;.COM")
          .split(";")
          .map((extension) => extension.toLowerCase())
      : [""];

  for (const directory of path.split(delimiter)) {
    if (directory.length === 0) {
      continue;
    }
    for (const extension of extensions) {
      try {
        accessSync(join(directory, `${command}${extension}`), constants.X_OK);
        return true;
      } catch {
        // Keep looking.
      }
    }
  }
  return false;
}

function withTarget(
  parts: readonly string[],
  file: string,
  line: number,
): EditorCommand | null {
  const [command, ...args] = parts;
  if (command === undefined || command.length === 0) {
    return null;
  }
  if (isVsCode(command)) {
    return { command, args: [...args, "-g", `${file}:${String(line)}`] };
  }
  return { command, args: [...args, file] };
}

export interface EditorCommandOptions {
  readonly env: EditorEnv;
  readonly platform?: NodeJS.Platform;
  readonly file: string;
  readonly line?: number;
  /** Injectable for tests; defaults to a real PATH lookup. */
  readonly hasCommand?: (command: string) => boolean;
}

/**
 * Pick the process to run for "open this file in the editor".
 *
 * Order: `GRIPHOOK_EDITOR` (explicit app override), `$VISUAL`, VS Code, a
 * GUI-capable `$EDITOR`, then the OS's default opener. A terminal `$EDITOR`
 * such as nano or vim is skipped because it cannot show a window when spawned
 * from the desktop app.
 */
export function editorCommand(options: EditorCommandOptions): EditorCommand {
  const { env, file } = options;
  const line = options.line ?? 1;
  const hasCommand = options.hasCommand ?? ((command: string) => commandOnPath(command, env));

  const override = splitEditorCommand(env["GRIPHOOK_EDITOR"]);
  if (override.length > 0) {
    const invocation = withTarget(override, file, line);
    if (invocation !== null) {
      return invocation;
    }
  }

  const visual = splitEditorCommand(env["VISUAL"]);
  if (
    visual.length > 0 &&
    !isTerminalEditor(visual) &&
    (visual[0] === undefined || hasCommand(visual[0]))
  ) {
    const invocation = withTarget(visual, file, line);
    if (invocation !== null) {
      return invocation;
    }
  }

  if (hasCommand("code")) {
    return { command: "code", args: ["-g", `${file}:${String(line)}`] };
  }

  const editor = splitEditorCommand(env["EDITOR"]);
  if (
    editor.length > 0 &&
    !isTerminalEditor(editor) &&
    (editor[0] === undefined || hasCommand(editor[0]))
  ) {
    const invocation = withTarget(editor, file, line);
    if (invocation !== null) {
      return invocation;
    }
  }

  switch (options.platform ?? process.platform) {
    case "darwin":
      return { command: "open", args: [file] };
    case "win32":
      return { command: "explorer", args: [file] };
    default:
      return { command: "xdg-open", args: [file] };
  }
}
