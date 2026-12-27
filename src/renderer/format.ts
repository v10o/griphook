import type { EngineFileDiff, EngineToolRun } from "../shared/engine-types";

export function displayError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  // Electron prefixes invoke errors with the channel name; keep the reason.
  return message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, "");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function prettyValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

export function toolSummary(input: unknown): string {
  if (isRecord(input)) {
    for (const key of ["command", "path", "pattern", "query", "url"]) {
      const value = input[key];
      if (typeof value === "string" && value.length > 0) {
        return value;
      }
    }
  }
  const value = prettyValue(input).replace(/\s+/gu, " ").trim();
  return value.length > 84 ? `${value.slice(0, 81)}…` : value;
}

export function toolStateLabel(status: EngineToolRun["status"]): string {
  switch (status) {
    case "running":
      return "Running";
    case "ok":
      return "Done";
    case "error":
      return "Failed";
    case "cancelled":
      return "Cancelled";
  }
}

const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function formatWhen(timestamp: number): string {
  const delta = timestamp - Date.now();
  const absolute = Math.abs(delta);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (absolute < minute) {
    return relativeTime.format(Math.round(delta / 1_000), "second");
  }
  if (absolute < hour) {
    return relativeTime.format(Math.round(delta / minute), "minute");
  }
  if (absolute < day) {
    return relativeTime.format(Math.round(delta / hour), "hour");
  }
  if (absolute < 7 * day) {
    return relativeTime.format(Math.round(delta / day), "day");
  }
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function shortSessionId(id: string): string {
  return id.length > 10 ? id.slice(0, 10) : id;
}

export function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function directoryName(directory: string): string {
  const trimmed = directory.replace(/[\\/]+$/u, "");
  return trimmed.split(/[\\/]/u).pop() ?? trimmed;
}

/** Turn length in the header chip's shape: "42s", "1m 12s", "4m 03s". */
export function formatDuration(milliseconds: number): string {
  const total = Math.max(0, Math.floor(milliseconds / 1_000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  if (minutes === 0) {
    return `${String(seconds)}s`;
  }
  return `${String(minutes)}m ${String(seconds).padStart(2, "0")}s`;
}

export function fileName(path: string): string {
  return path.split(/[\\/]/u).pop() ?? path;
}

export function diffStatusLabel(status: EngineFileDiff["status"]): string {
  switch (status) {
    case "added":
      return "A";
    case "deleted":
      return "D";
    case "modified":
      return "M";
  }
}
