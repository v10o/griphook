import { constants } from "node:fs";
import { access, mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { editorCommand } from "./editor";
import { app, BrowserWindow, dialog, shell } from "electron";
import { handleIpc } from "../ipc-guard";
import engineLock from "../engine/opencode/engine.lock.json";
import {
  EDIT_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  OPEN_IN_EDITOR_CHANNEL,
  PICK_DIRECTORY_CHANNEL,
  PICK_FILES_CHANNEL,
  PICK_PREVIEW_FILE_CHANNEL,
  SAVE_PASTED_IMAGE_CHANNEL,
  SAVE_TEXT_CHANNEL,
  SYSTEM_INFO_CHANNEL,
  WINDOW_CLOSE_CHANNEL,
  WINDOW_MINIMIZE_CHANNEL,
  WINDOW_QUIT_CHANNEL,
  type EditAction,
  type SystemInfo,
} from "../../shared/system-types";

/** One exported chat is a few hundred KB at most; refuse anything absurd. */
const MAX_SAVE_LENGTH = 5_000_000;

const MAX_PASTED_IMAGE_BYTES = 20_000_000;
const PASTED_IMAGE_EXTENSIONS = new Map<string, string>([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
  ["image/webp", "webp"],
  ["image/bmp", "bmp"],
]);

function parseEditAction(value: unknown): EditAction {
  switch (value) {
    case "undo":
    case "redo":
    case "cut":
    case "copy":
    case "paste":
    case "select-all":
      return value;
    default:
      throw new TypeError("invalid edit action");
  }
}

export function registerSystemIpc(): void {
  handleIpc(SYSTEM_INFO_CHANNEL, (): SystemInfo => {
    return {
      appVersion: app.getVersion(),
      engineVersion: engineLock.version,
      electronVersion: process.versions.electron ?? "unknown",
      platform: process.platform,
    };
  });

  handleIpc(WINDOW_MINIMIZE_CHANNEL, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });

  handleIpc(WINDOW_CLOSE_CHANNEL, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  handleIpc(WINDOW_QUIT_CHANNEL, () => {
    app.quit();
  });

  handleIpc(EDIT_CHANNEL, (event, action: unknown) => {
    switch (parseEditAction(action)) {
      case "undo":
        event.sender.undo();
        break;
      case "redo":
        event.sender.redo();
        break;
      case "cut":
        event.sender.cut();
        break;
      case "copy":
        event.sender.copy();
        break;
      case "paste":
        event.sender.paste();
        break;
      case "select-all":
        event.sender.selectAll();
        break;
    }
  });

  handleIpc(OPEN_EXTERNAL_CHANNEL, async (_event, rawUrl: unknown) => {
    if (typeof rawUrl !== "string") {
      throw new Error("external URL must be a string");
    }

    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new Error("invalid external URL");
    }

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      throw new Error("only http(s) links can be opened externally");
    }

    await shell.openExternal(url.href);
  });

  handleIpc(PICK_DIRECTORY_CHANNEL, async () => {
    const result = await dialog.showOpenDialog({
      title: "Choose a codebase folder",
      buttonLabel: "Use this folder",
      properties: ["openDirectory"],
    });
    if (result.canceled) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });

  handleIpc(PICK_FILES_CHANNEL, async () => {
    const result = await dialog.showOpenDialog({
      title: "Attach files to this session",
      buttonLabel: "Attach",
      properties: ["openFile", "multiSelections"],
    });
    return result.canceled ? [] : result.filePaths;
  });

  handleIpc(PICK_PREVIEW_FILE_CHANNEL, async () => {
    const result = await dialog.showOpenDialog({
      title: "Open a file in the browser",
      buttonLabel: "Open",
      properties: ["openFile"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  handleIpc(SAVE_TEXT_CHANNEL, async (_event, rawName: unknown, rawText: unknown) => {
    if (typeof rawName !== "string" || rawName.trim().length === 0) {
      throw new Error("file name must be a non-empty string");
    }
    if (rawName.includes("/") || rawName.includes("\\")) {
      throw new Error("file name must not contain a path");
    }
    if (typeof rawText !== "string") {
      throw new Error("file contents must be a string");
    }
    if (rawText.length > MAX_SAVE_LENGTH) {
      throw new Error("that chat is too large to export as one file");
    }

    const result = await dialog.showSaveDialog({
      title: "Export chat as Markdown",
      buttonLabel: "Export",
      defaultPath: join(app.getPath("documents"), rawName),
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (result.canceled || result.filePath === undefined) {
      return null;
    }
    await writeFile(result.filePath, rawText, { encoding: "utf8" });
    return result.filePath;
  });

  handleIpc(
    SAVE_PASTED_IMAGE_CHANNEL,
    async (_event, rawData: unknown, rawMime: unknown) => {
      if (!(rawData instanceof Uint8Array)) {
        throw new Error("pasted image data must be bytes");
      }
      if (rawData.byteLength === 0) {
        throw new Error("the pasted image is empty");
      }
      if (rawData.byteLength > MAX_PASTED_IMAGE_BYTES) {
        throw new Error("that image is too large to attach");
      }
      if (typeof rawMime !== "string" || !PASTED_IMAGE_EXTENSIONS.has(rawMime)) {
        throw new Error("only PNG, JPEG, GIF, WebP and BMP images can be pasted");
      }
      const directory = join(app.getPath("userData"), "pasted");
      await mkdir(directory, { recursive: true });
      const path = join(
        directory,
        `pasted-${String(Date.now())}-${randomUUID().slice(0, 8)}.${PASTED_IMAGE_EXTENSIONS.get(
          rawMime,
        )}`,
      );
      await writeFile(path, rawData, { mode: 0o600 });
      return path;
    },
  );

  handleIpc(
    OPEN_IN_EDITOR_CHANNEL,
    async (_event, rawDirectory: unknown, rawFile: unknown) => {
      if (typeof rawDirectory !== "string" || typeof rawFile !== "string") {
        throw new Error("directory and file must be strings");
      }

      const root = resolve(rawDirectory);
      const target = resolve(root, rawFile);
      const rel = relative(root, target);
      // Only a parent step escapes. A file whose own name starts with two
      // dots, such as `..notes.md`, sits in the project like any other.
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
        throw new Error("file is outside the project directory");
      }

      await access(target, constants.F_OK).catch(() => {
        throw new Error(`file does not exist: ${rawFile}`);
      });

      // `$EDITOR` is often a terminal editor (nano, vim) that cannot show a
      // window when spawned from the desktop app, so `editorCommand` prefers
      // VS Code before falling back to a GUI-capable `$EDITOR`.
      const invocation = editorCommand({ env: process.env, file: target });

      await new Promise<void>((resolvePromise, reject) => {
        const child = spawn(invocation.command, [...invocation.args], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        });
        child.once("error", reject);
        child.once("spawn", () => {
          child.unref();
          resolvePromise();
        });
      });
    },
  );
}
