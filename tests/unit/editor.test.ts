import { describe, expect, it } from "vitest";
import {
  editorCommand,
  splitEditorCommand,
} from "../../src/main/system/editor";

describe("splitEditorCommand", () => {
  it("returns no command for an empty setting", () => {
    expect(splitEditorCommand(undefined)).toEqual([]);
    expect(splitEditorCommand("   ")).toEqual([]);
  });

  it("splits arguments and strips surrounding quotes", () => {
    expect(splitEditorCommand("code --wait")).toEqual(["code", "--wait"]);
    expect(splitEditorCommand('"/opt/My Editor/bin/edit" --wait')).toEqual([
      "/opt/My Editor/bin/edit",
      "--wait",
    ]);
  });
});

describe("editorCommand", () => {
  const file = "/repo/src/main.ts";

  it("prefers VS Code over a terminal $EDITOR", () => {
    expect(
      editorCommand({
        env: { EDITOR: "nano" },
        platform: "linux",
        file,
        hasCommand: (command) => command === "code",
      }),
    ).toEqual({ command: "code", args: ["-g", `${file}:1`] });
  });

  it("honours an explicit GRIPHOOK_EDITOR even for a terminal editor", () => {
    expect(
      editorCommand({
        env: { GRIPHOOK_EDITOR: "nano -w", EDITOR: "code" },
        platform: "linux",
        file,
        hasCommand: () => false,
      }),
    ).toEqual({ command: "nano", args: ["-w", file] });
  });

  it("honours a GUI $VISUAL", () => {
    expect(
      editorCommand({
        env: { VISUAL: "gedit" },
        platform: "linux",
        file,
        hasCommand: (command) => command === "gedit",
      }),
    ).toEqual({ command: "gedit", args: [file] });
  });

  it("skips terminal $VISUAL and $EDITOR and falls back to the OS opener", () => {
    expect(
      editorCommand({
        env: { VISUAL: "vim", EDITOR: "nano" },
        platform: "linux",
        file,
        hasCommand: () => false,
      }),
    ).toEqual({ command: "xdg-open", args: [file] });
  });

  it("uses a GUI-capable $EDITOR when VS Code is absent", () => {
    expect(
      editorCommand({
        env: { EDITOR: "kate" },
        platform: "linux",
        file,
        hasCommand: (command) => command === "kate",
      }),
    ).toEqual({ command: "kate", args: [file] });
  });

  it("uses the platform opener as the last resort", () => {
    expect(
      editorCommand({
        env: {},
        platform: "darwin",
        file,
        hasCommand: () => false,
      }),
    ).toEqual({ command: "open", args: [file] });
    expect(
      editorCommand({
        env: {},
        platform: "win32",
        file,
        hasCommand: () => false,
      }),
    ).toEqual({ command: "explorer", args: [file] });
  });
});
