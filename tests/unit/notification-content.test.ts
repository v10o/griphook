import { describe, expect, it } from "vitest";
import {
  isProjectMuted,
  notificationContent,
  projectLabelFor,
} from "../../src/main/system/notification-content";

describe("notificationContent", () => {
  it("names the project, chat and action", () => {
    expect(
      notificationContent({
        projectName: "griphook-v2",
        sessionTitle: "Add a health check",
        action: "Run `pnpm test`",
      }),
    ).toEqual({
      title: "Approval needed · griphook-v2",
      body: "Add a health check\nRun `pnpm test`",
    });
  });

  it("falls back when the engine has no title or description", () => {
    expect(notificationContent({ projectName: "", sessionTitle: " ", action: "" })).toEqual({
      title: "Approval needed · Project",
      body: "Untitled chat\nPermission requested",
    });
  });

  it("labels a project by its folder name", () => {
    expect(projectLabelFor("/home/arch_btw/workspace/projects/griphook-v2/")).toBe(
      "griphook-v2",
    );
  });

  it("mutes only the project folder it names", () => {
    const muted = ["/home/analyst/ledger"];
    expect(isProjectMuted(muted, "/home/analyst/ledger")).toBe(true);
    expect(isProjectMuted(muted, "/home/analyst/ledger/")).toBe(true);
    expect(isProjectMuted(muted, "/home/analyst/other")).toBe(false);
    expect(isProjectMuted([], "/home/analyst/ledger")).toBe(false);
  });
});
