import { BrowserWindow, Menu } from "electron";
import { COMMAND_CHANNEL, type AppCommand } from "../shared/system-types";
import { buildMenuTemplate } from "./menu-template";

/** Install the native application menu once the app is ready. */
export function installApplicationMenu(): void {
  const send = (command: AppCommand): void => {
    const target = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    target?.webContents.send(COMMAND_CHANNEL, command);
  };

  Menu.setApplicationMenu(
    Menu.buildFromTemplate(buildMenuTemplate({ isMac: process.platform === "darwin", send })),
  );
}
