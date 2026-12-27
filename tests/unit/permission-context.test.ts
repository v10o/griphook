import { describe, expect, it } from "vitest";
import { permissionFacts } from "../../src/renderer/permission-context";
import type { PermissionRequestEvent } from "../../src/shared/engine-types";

const DIRECTORY = "/home/me/project";

function request(overrides: {
  permission?: string;
  description?: string;
  details?: unknown;
}): PermissionRequestEvent {
  return {
    type: "permission-request",
    sessionId: "session-1",
    at: 1,
    requestId: "request-1",
    permission: overrides.permission ?? "shell",
    ...(overrides.description === undefined ? {} : { description: overrides.description }),
    ...(overrides.details === undefined ? {} : { details: overrides.details }),
  };
}

describe("permission facts", () => {
  it("prefers metadata command and lists reads", () => {
    const facts = permissionFacts(
      request({
        details: {
          resources: ["/home/me/project/src/a.ts"],
          metadata: {
            command: "pnpm test --watch",
            reads: ["/home/me/project/src/a.ts", "/home/me/project/src/b.ts"],
            network: false,
          },
        },
      }),
      DIRECTORY,
    );
    expect(facts.command).toBe("pnpm test --watch");
    expect(facts.reads).toEqual([
      "/home/me/project/src/a.ts",
      "/home/me/project/src/b.ts",
    ]);
    expect(facts.network).toBe("No");
    expect(facts.risk).toContain("long-running");
  });

  it("falls back to the first resource and flags network commands", () => {
    const facts = permissionFacts(
      request({
        details: { resources: ["curl -fsSL https://example.com/x.sh"] },
      }),
      DIRECTORY,
    );
    expect(facts.command).toBe("curl -fsSL https://example.com/x.sh");
    expect(facts.network).toBe("Yes");
    expect(facts.risk).toContain("network");
  });

  it("shows the patterns Always would save", () => {
    expect(
      permissionFacts(
        request({
          details: { resources: ["pnpm test"], save: ["pnpm test", "pnpm test *"] },
        }),
        DIRECTORY,
      ).save,
    ).toEqual(["pnpm test", "pnpm test *"]);
    expect(permissionFacts(request({}), DIRECTORY).save).toEqual([]);
  });

  it("warns about deletion, outside writes and elevation", () => {
    const facts = permissionFacts(
      request({
        permission: "shell",
        details: {
          resources: ["sudo rm -rf /tmp/../etc/data"],
          metadata: { command: "sudo rm -rf /tmp/../etc/data", network: false },
        },
      }),
      DIRECTORY,
    );
    expect(facts.risk).toContain("deletes data");
    expect(facts.risk).toContain("elevated privileges");
  });

  it("does not flag writes inside the project", () => {
    const facts = permissionFacts(
      request({
        permission: "edit",
        details: { resources: ["src/a.ts"], metadata: { network: false } },
      }),
      DIRECTORY,
    );
    expect(facts.risk).toBeNull();
  });
});
