import { describe, expect, it } from "vitest";
import { shellRisk } from "../../src/shared/fanout-shell";

describe("fanout shell policy", () => {
  it("allows tests, builds, searches and read-only git commands", () => {
    for (const command of [
      "pnpm test",
      "npm run build",
      "node --test",
      "npx vitest run",
      "rg tenant src",
      "git status --short",
      "git diff --stat",
      "git log --oneline -5",
      "ls -la",
      "find src -name '*.ts'",
    ]) {
      expect(shellRisk(command)).toEqual({ risky: false, reason: null });
    }
  });

  it("requires approval for secrets and credentials", () => {
    for (const command of [
      "cat .env",
      "cat .env.local",
      "cat ~/.ssh/id_rsa",
      "grep api_key ~/.aws/credentials",
      "cat ~/.local/share/opencode/auth.json",
      "printenv | grep GITHUB_TOKEN",
      "echo $OPENAI_API_KEY",
      "cat /etc/shadow",
    ]) {
      expect(shellRisk(command).risky).toBe(true);
      expect(shellRisk(command).reason).toContain("secret");
    }
  });

  it("requires approval for deletion and discarding changes", () => {
    for (const command of [
      "rm -rf src",
      "git clean -fd",
      "git reset --hard HEAD",
      "find . -name '*.tmp' -delete",
      "docker system prune -f",
      "DROP TABLE users",
    ]) {
      expect(shellRisk(command).risky).toBe(true);
      expect(shellRisk(command).reason).toContain("delete");
    }
  });

  it("requires approval for pushing or publishing", () => {
    expect(shellRisk("git push origin main")).toEqual({
      risky: true,
      reason: "Pushes or publishes changes.",
    });
    expect(shellRisk("npm publish").risky).toBe(true);
    expect(shellRisk("gh pr create").risky).toBe(true);
  });

  it("fails safe when there is no command to inspect", () => {
    expect(shellRisk("   ")).toEqual({
      risky: true,
      reason: "The shell command could not be inspected.",
    });
  });
});
