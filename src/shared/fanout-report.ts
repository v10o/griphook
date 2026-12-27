import type { Fanout } from "./fanout-types";

function time(at: number): string {
  return new Date(at).toLocaleString();
}

/** Readable Markdown report for a finished fanout. */
export function fanoutReportMarkdown(fanout: Fanout): string {
  const lines: string[] = [
    `# Fanout report: ${fanout.goal}`,
    "",
    `- Status: **${fanout.status}**`,
    `- Project: \`${fanout.directory}\``,
    `- Target branch: \`${fanout.plan.targetBranch}\``,
    `- Created: ${time(fanout.createdAt)}`,
    `- Approved: ${fanout.approvedAt === null ? "not approved" : time(fanout.approvedAt)}`,
    "",
    "## Approved plan",
    "",
    `Draft ${String(fanout.plan.draft)} · max ${String(fanout.plan.maxParallel)} parallel · budget ${
      fanout.plan.budgetTokens === null ? "unlimited" : `${String(fanout.plan.budgetTokens)} tokens`
    }`,
    "",
    "| Role | Task | Depends on | Estimate | Model |",
    "| --- | --- | --- | --- | --- |",
  ];
  const byId = new Map(fanout.plan.tasks.map((task) => [task.id, task]));
  for (const task of fanout.plan.tasks) {
    const dependencies = task.dependsOn
      .map((id) => byId.get(id)?.role)
      .filter((role): role is string => role !== undefined)
      .join(", ");
    lines.push(
      `| ${task.role} | ${task.title.replace(/\|/gu, "\\|")} | ${dependencies || "—"} | ${task.estimate} | ${task.model ?? "engine default"} |`,
    );
  }
  lines.push("", "## Agent outcomes", "");
  for (const lane of fanout.run.lanes) {
    const task = byId.get(lane.taskId);
    lines.push(`### ${lane.role} · ${lane.title}`);
    lines.push("");
    lines.push(`- State: **${lane.state}**`);
    lines.push(`- Branch: \`${lane.branch}\``);
    lines.push(`- Tokens: ${String(lane.tokens)} · Changes: +${String(lane.additions)}/−${String(lane.deletions)}`);
    if (lane.error !== null) {
      lines.push(`- Error: ${lane.error}`);
    }
    if (lane.handoff !== null) {
      lines.push("", `> ${lane.handoff.replace(/\n/gu, "\n> ")}`);
    }
    if (lane.handoffData !== null) {
      if (lane.handoffData.files.length > 0) {
        lines.push("", `Files: ${lane.handoffData.files.map((file) => `\`${file}\``).join(", ")}`);
      }
      if (lane.handoffData.interfaces.length > 0) {
        lines.push("", `Interfaces: ${lane.handoffData.interfaces.join("; ")}`);
      }
      if (lane.handoffData.tests.length > 0) {
        lines.push("", `Tests: ${lane.handoffData.tests.join("; ")}`);
      }
      if (lane.handoffData.issues.length > 0) {
        lines.push("", `Known issues: ${lane.handoffData.issues.join("; ")}`);
      }
    }
    if (task?.doneWhen !== undefined && task.doneWhen.length > 0) {
      lines.push("", `Done when: ${task.doneWhen}`);
    }
    lines.push("");
  }
  const integration = fanout.run.integration;
  if (integration.state !== "pending") {
    lines.push("## Integration", "", integration.report || "No integration report.", "");
    if (integration.merges.length > 0) {
      lines.push("| Role | Branch | Result | +/− |", "| --- | --- | --- | --- |");
      for (const row of integration.merges) {
        lines.push(
          `| ${row.role} | \`${row.branch}\` | ${row.result}${row.error === null ? "" : ` (${row.error})`} | +${String(row.additions)}/−${String(row.deletions)} |`,
        );
      }
      lines.push("");
    }
    if (integration.checks.length > 0) {
      lines.push("### Checks", "");
      for (const check of integration.checks) {
        lines.push(`- **${check.name}** — ${check.status}: ${check.summary}`);
      }
      lines.push("");
    }
    if (integration.overlaps.length > 0) {
      lines.push("### Overlaps", "");
      for (const overlap of integration.overlaps) {
        lines.push(
          `- \`${overlap.file}\` — ${overlap.status}: ${overlap.summary}${overlap.kept.length === 0 ? "" : ` (kept ${overlap.kept})`}`,
        );
      }
      lines.push("");
    }
  }
  if (fanout.run.decisions.length > 0) {
    lines.push("## Decisions", "");
    for (const decision of fanout.run.decisions) {
      lines.push(`- ${decision.question} → **${decision.answer}** (${time(decision.at)})`);
    }
    lines.push("");
  }
  if (fanout.run.feed.length > 0) {
    lines.push("## Lead activity", "");
    for (const entry of [...fanout.run.feed].reverse()) {
      lines.push(`- ${time(entry.at)}${entry.role === null ? "" : ` · ${entry.role}`}: ${entry.text}`);
    }
    lines.push("");
  }
  const tokens = fanout.run.lanes.reduce((total, lane) => total + lane.tokens, 0);
  lines.push("## Cost", "", `- Total tokens: ${String(tokens)}`, `- Agents: ${String(fanout.run.lanes.filter((lane) => lane.role !== "LEAD").length)}`);
  if (fanout.plan.budgetTokens !== null) {
    lines.push(`- Budget: ${String(fanout.plan.budgetTokens)} tokens`);
  }
  lines.push("");
  return lines.join("\n");
}
