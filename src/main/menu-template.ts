import type { MenuItemConstructorOptions } from "electron";
import type { AppCommand } from "../shared/system-types";

export interface MenuTemplateContext {
  readonly isMac: boolean;
  readonly send: (command: AppCommand) => void;
}

/**
 * The application menu. It stays a native menu because the window keeps its
 * native frame; commands route to the renderer over `COMMAND_CHANNEL`.
 */
export function buildMenuTemplate(context: MenuTemplateContext): MenuItemConstructorOptions[] {
  const { isMac, send } = context;
  const template: MenuItemConstructorOptions[] = [];

  if (isMac) {
    template.push({ role: "appMenu" });
  }

  template.push({
    label: "File",
    submenu: [
      {
        label: "Search…",
        accelerator: "CmdOrCtrl+K",
        click: () => send("search"),
      },
      { type: "separator" },
      {
        label: "New Session",
        accelerator: "CmdOrCtrl+N",
        click: () => send("new-session"),
      },
      {
        label: "Open Codebase…",
        accelerator: "CmdOrCtrl+O",
        click: () => send("open-codebase"),
      },
      { type: "separator" },
      {
        label: "Settings…",
        accelerator: "CmdOrCtrl+,",
        click: () => send("open-settings"),
      },
      { type: "separator" },
      isMac ? { role: "close" } : { role: "quit" },
    ],
  });

  template.push({
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
    ],
  });

  template.push({
    label: "View",
    submenu: [
      {
        label: "Back",
        accelerator: "Alt+Left",
        click: () => send("back"),
      },
      {
        label: "Forward",
        accelerator: "Alt+Right",
        click: () => send("forward"),
      },
      { type: "separator" },
      {
        label: "Toggle Sidebar",
        accelerator: "CmdOrCtrl+B",
        click: () => send("toggle-rail"),
      },
      {
        label: "Toggle Environment Panel",
        accelerator: "CmdOrCtrl+Shift+E",
        click: () => send("toggle-panel"),
      },
      { type: "separator" },
      { role: "reload" },
      { role: "toggleDevTools" },
      { type: "separator" },
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      { type: "separator" },
      { role: "togglefullscreen" },
    ],
  });

  template.push({ role: "windowMenu" });

  template.push({
    label: "Help",
    submenu: [
      {
        label: "Keyboard Shortcuts",
        accelerator: "CmdOrCtrl+/",
        click: () => send("show-shortcuts"),
      },
    ],
  });

  return template;
}
