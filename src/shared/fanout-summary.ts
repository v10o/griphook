import type { Fanout } from "./fanout-types";

function unique(values: readonly string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter((value) => value.length > 0))];
}

/** Drop fenced handoff JSON so the human summary is prose, not the payload. */
export function cleanHandoffText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/gu, " ")
    .replace(/`{3,}/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * Markdown handover for the person testing a fanout: what each agent built,
 * which files changed, what to test, and the commands that already ran.
 */
export function fanoutQaHandoverMarkdown(fanout: Fanout): string {
  const tasks = fanout.plan.tasks.filter((task) => !task.lead);
  const lanes = new Map(fanout.run.lanes.map((lane) => [lane.taskId, lane]));
  const done = tasks.filter((task) => lanes.get(task.id)?.state === "done").length;
  const lines: string[] = [
    `# QA handover: ${fanout.goal}`,
    "",
    `- Status: **${fanout.status}**`,
    `- Target branch: \`${fanout.plan.targetBranch}\``,
    `- Agents: ${String(done)}/${String(tasks.length)} done`,
    `- Approved: ${
      fanout.approvedAt === null ? "not approved" : new Date(fanout.approvedAt).toLocaleString()
    }`,
    "",
    "## What was implemented",
    "",
  ];

  for (const task of tasks) {
    const lane = lanes.get(task.id);
    lines.push(`### ${task.role} · ${task.title}`, "");
    lines.push(`- Status: **${lane?.state ?? "queued"}**`);
    if (lane !== undefined && lane.branch.length > 0) {
      lines.push(`- Branch: \`${lane.branch}\``);
    }
    const summary = cleanHandoffText(lane?.handoffData?.summary ?? "");
    const handoffText =
      summary.length > 0 ? summary : cleanHandoffText(lane?.handoff ?? "");
    if (handoffText.length > 0) {
      lines.push("", handoffText);
    } else {
      lines.push("", "No handoff summary yet.");
    }
    const files = unique(lane?.handoffData?.files ?? []);
    if (files.length > 0) {
      lines.push("", `Files: ${files.map((file) => `\`${file}\``).join(", ")}`);
    }
    if (lane?.handoffData !== null && lane?.handoffData !== undefined) {
      const interfaces = unique(lane.handoffData.interfaces);
      if (interfaces.length > 0) {
        lines.push("", `Interfaces: ${interfaces.join("; ")}`);
      }
    }
    lines.push("");
  }

  const testItems = unique([
    ...tasks
      .filter((task) => task.doneWhen.trim().length > 0)
      .map((task) => `${task.role}: ${task.doneWhen.trim()}`),
    ...fanout.run.lanes.flatMap((lane) =>
      (lane.handoffData?.tests ?? []).map((test) => `${lane.role} ran: ${test}`),
    ),
  ]);
  lines.push("## What to test", "");
  if (testItems.length > 0) {
    for (const item of testItems) {
      lines.push(`- ${item}`);
    }
  } else {
    lines.push("- No done-when criteria or test notes were recorded.");
  }
  lines.push("");

  const checks = fanout.run.integration.checks;
  if (checks.length > 0) {
    lines.push("## Verification commands", "");
    for (const check of checks) {
      lines.push(
        `- **${check.name}** — \`${check.command}\` (${check.status}): ${check.summary}`,
      );
    }
    lines.push("");
  }

  const files = unique(
    tasks.flatMap((task) => lanes.get(task.id)?.handoffData?.files ?? []),
  );
  if (files.length > 0) {
    lines.push("## Files to review", "");
    for (const file of files) {
      lines.push(`- \`${file}\``);
    }
    lines.push("");
  }

  const issues = unique(
    fanout.run.lanes.flatMap((lane) => [
      ...(lane.handoffData?.issues ?? []),
      ...(lane.handoffData?.followUps ?? []),
    ]),
  );
  if (issues.length > 0) {
    lines.push("## Known issues and follow-ups", "");
    for (const issue of issues) {
      lines.push(`- ${issue}`);
    }
    lines.push("");
  }
  if (fanout.run.decisions.length > 0) {
    lines.push("## Decisions", "");
    for (const decision of fanout.run.decisions) {
      lines.push(`- ${decision.question} → **${decision.answer}**`);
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
          `| ${row.role} | \`${row.branch}\` | ${row.result}${
            row.error === null ? "" : ` (${row.error})`
          } | +${String(row.additions)}/−${String(row.deletions)} |`,
        );
      }
      lines.push("");
    }
    if (integration.overlaps.length > 0) {
      lines.push("### Overlaps", "");
      for (const overlap of integration.overlaps) {
        lines.push(
          `- \`${overlap.file}\` — ${overlap.status}: ${overlap.summary}${
            overlap.kept.length === 0 ? "" : ` (kept ${overlap.kept})`
          }`,
        );
      }
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd();
}
