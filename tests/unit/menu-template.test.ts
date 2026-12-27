import { describe, expect, it, vi } from "vitest";
import type { MenuItemConstructorOptions } from "electron";
import { buildMenuTemplate } from "../../src/main/menu-template";

function findMenu(
  template: MenuItemConstructorOptions[],
  label: string,
): MenuItemConstructorOptions {
  const menu = template.find((item) => item.label === label);
  if (menu === undefined) {
    throw new Error(`missing menu ${label}`);
  }
  return menu;
}

function findItem(
  template: MenuItemConstructorOptions[],
  menuLabel: string,
  itemLabel: string,
): MenuItemConstructorOptions {
  const menu = findMenu(template, menuLabel);
  if (!Array.isArray(menu.submenu)) {
    throw new Error(`menu ${menuLabel} has no items`);
  }
  const item = menu.submenu.find((entry) => entry.label === itemLabel);
  if (item === undefined) {
    throw new Error(`missing item ${menuLabel} > ${itemLabel}`);
  }
  return item;
}

function clickItem(item: MenuItemConstructorOptions): void {
  if (item.click === undefined) {
    throw new Error(`item ${item.label ?? ""} has no click handler`);
  }
  (item.click as () => void)();
}

describe("buildMenuTemplate", () => {
  it("exposes the File, Edit, View, Window and Help menus", () => {
    const template = buildMenuTemplate({ isMac: false, send: () => undefined });
    const labels = template.map((item) => item.label ?? item.role);

    expect(labels).toEqual(["File", "Edit", "View", "windowMenu", "Help"]);
    expect(template[0]?.role).toBeUndefined();
  });

  it("adds the macOS app menu first", () => {
    const template = buildMenuTemplate({ isMac: true, send: () => undefined });
    expect(template[0]?.role).toBe("appMenu");
  });

  it("routes every shell command with its accelerator", () => {
    const send = vi.fn();
    const template = buildMenuTemplate({ isMac: false, send });

    const commands = [
      ["File", "Search…", "CmdOrCtrl+K", "search"],
      ["File", "New Session", "CmdOrCtrl+N", "new-session"],
      ["File", "Open Codebase…", "CmdOrCtrl+O", "open-codebase"],
      ["File", "Settings…", "CmdOrCtrl+,", "open-settings"],
      ["View", "Back", "Alt+Left", "back"],
      ["View", "Forward", "Alt+Right", "forward"],
      ["View", "Toggle Sidebar", "CmdOrCtrl+B", "toggle-rail"],
      ["View", "Toggle Environment Panel", "CmdOrCtrl+Shift+E", "toggle-panel"],
      ["Help", "Keyboard Shortcuts", "CmdOrCtrl+/", "show-shortcuts"],
    ] as const;

    for (const [menu, label, accelerator, command] of commands) {
      const item = findItem(template, menu, label);
      expect(item.accelerator).toBe(accelerator);
      clickItem(item);
      expect(send).toHaveBeenLastCalledWith(command);
    }
    expect(send).toHaveBeenCalledTimes(commands.length);
  });
});
