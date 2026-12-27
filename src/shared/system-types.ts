export const OPEN_EXTERNAL_CHANNEL = "system:open-external";
export const OPEN_IN_EDITOR_CHANNEL = "system:open-in-editor";
export const PICK_DIRECTORY_CHANNEL = "system:pick-directory";
export const PICK_FILES_CHANNEL = "system:pick-files";
export const PICK_PREVIEW_FILE_CHANNEL = "system:pick-preview-file";
export const SAVE_TEXT_CHANNEL = "system:save-text";
export const SAVE_PASTED_IMAGE_CHANNEL = "system:save-pasted-image";
export const SYSTEM_INFO_CHANNEL = "system:info";
export const COMMAND_CHANNEL = "system:command";
export const OPEN_SESSION_CHANNEL = "system:open-session";
export const WINDOW_MINIMIZE_CHANNEL = "window:minimize";
export const WINDOW_CLOSE_CHANNEL = "window:close";
export const WINDOW_QUIT_CHANNEL = "window:quit";
export const EDIT_CHANNEL = "system:edit";

/** Edit operations routed to the focused webContents from the in-window menu. */
export type EditAction =
  | "undo"
  | "redo"
  | "cut"
  | "copy"
  | "paste"
  | "select-all";

/** Menu and accelerator commands sent from the main process. */
export type AppCommand =
  | "search"
  | "new-session"
  | "open-codebase"
  | "open-settings"
  | "toggle-panel"
  | "toggle-rail"
  | "back"
  | "forward"
  | "show-shortcuts";

export interface SystemInfo {
  readonly appVersion: string;
  readonly engineVersion: string;
  readonly electronVersion: string;
  readonly platform: string;
}

export interface SystemApi {
  openExternal(url: string): Promise<void>;
  openInEditor(directory: string, file: string): Promise<void>;
  pickDirectory(): Promise<string | null>;
  pickFiles(): Promise<readonly string[]>;
  /** Pick one project file to preview in the embedded browser; null when cancelled. */
  pickPreviewFile(): Promise<string | null>;
  /** Ask where to save a text file; resolves to the path, or null when cancelled. */
  saveText(defaultName: string, text: string): Promise<string | null>;
  /** Store an image pasted into the composer and return its absolute path. */
  savePastedImage(data: Uint8Array, mime: string): Promise<string>;
  getInfo(): Promise<SystemInfo>;
  minimizeWindow(): Promise<void>;
  closeWindow(): Promise<void>;
  quitApp(): Promise<void>;
  /** Undo, copy, paste and friends for the focused field in the renderer. */
  edit(action: EditAction): Promise<void>;
  onCommand(listener: (command: AppCommand) => void): () => void;
  /** The main process asks the window to open one chat, e.g. after a notification. */
  onOpenSession(listener: (sessionId: string) => void): () => void;
}
