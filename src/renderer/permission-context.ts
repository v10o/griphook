/**
 * Turns a raw permission request into the facts the approval dialog shows:
 * the exact command, the files it reads, its network reach, what "Always"
 * would save, and a plain-language risk note.
 *
 * The engine payload is deliberately loose, so every field has a documented
 * fallback. Heuristics are used only where the payload is silent, and the
 * dialog says "No network access" only when neither metadata nor the command
 * mentions one.
 */
import type { PermissionRequestEvent } from "../shared/engine-types";

export interface PermissionFacts {
  readonly command: string;
  readonly reads: readonly string[];
  readonly network: string;
  readonly save: readonly string[];
  readonly risk: string | null;
}

const NETWORK_COMMAND =
  /(?:^|[\s;&|])(?:curl|wget|ssh|scp|sftp|telnet|nc|ncat|dig|nslookup|gh|git\s+(?:clone|fetch|pull|push)|npm\s+(?:publish|install)|pnpm\s+(?:publish|install|add)|yarn\s+(?:add|install)|pip\s+install)\b|https?:\/\//iu;
const DELETE_COMMAND =
  /(?:^|[\s;&|])(?:rm|rmdir|truncate|shred)\b|--delete\b|git\s+clean\b|drop\s+table\b/iu;
const LONG_RUNNING =
  /(?:^|[\s;&|])(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|start|serve|watch)\b|--watch\b|\buvicorn\b|\bflask\s+run\b|\bdocker\s+compose\s+up\b/iu;
const ELEVATED = /(?:^|[\s;&|])(?:sudo|doas|su)\b/iu;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((entry): entry is string => typeof entry === "string" && entry.length > 0);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function metadataOf(permission: PermissionRequestEvent): Record<string, unknown> | null {
  return isRecord(permission.details) && isRecord(permission.details["metadata"])
    ? permission.details["metadata"]
    : null;
}

function resourcesOf(permission: PermissionRequestEvent): readonly string[] {
  return isRecord(permission.details) ? stringList(permission.details["resources"]) : [];
}

function saveOf(permission: PermissionRequestEvent): readonly string[] {
  return isRecord(permission.details) ? stringList(permission.details["save"]) : [];
}

function looksLikePath(value: string): boolean {
  return value.includes("/") || /\.[a-z0-9]{1,8}$/iu.test(value);
}

function insideDirectory(path: string, directory: string | null): boolean {
  if (directory === null || !path.startsWith("/")) {
    return true;
  }
  const base = directory.endsWith("/") ? directory : `${directory}/`;
  return path === directory || path.startsWith(base);
}

function networkFacts(
  permission: PermissionRequestEvent,
  metadata: Record<string, unknown> | null,
  command: string,
): string {
  const explicit = metadata?.["network"];
  if (explicit === true) {
    return "Yes";
  }
  if (explicit === false) {
    return "No";
  }
  if (typeof explicit === "string" && explicit.trim().length > 0) {
    return explicit.trim();
  }
  const hosts = [
    ...stringList(metadata?.["urls"]),
    ...stringList(metadata?.["hosts"]),
    stringValue(metadata?.["url"]) ?? "",
    stringValue(metadata?.["host"]) ?? "",
  ].filter((entry) => entry.length > 0);
  if (hosts.length > 0) {
    return hosts.join(", ");
  }
  if (permission.permission.toLowerCase() === "fetch" || permission.permission.toLowerCase() === "webfetch") {
    return "Yes";
  }
  return NETWORK_COMMAND.test(command) ? "Yes" : "No";
}

export function permissionFacts(
  permission: PermissionRequestEvent,
  directory: string | undefined,
): PermissionFacts {
  const metadata = metadataOf(permission);
  const resources = resourcesOf(permission);
  const command =
    stringValue(metadata?.["command"]) ??
    stringValue(metadata?.["cmd"]) ??
    resources[0] ??
    permission.permission;

  const readCandidates = [
    ...stringList(metadata?.["reads"]),
    ...resources.filter((resource) => resource !== command && looksLikePath(resource)),
  ];
  const reads = [...new Set(readCandidates)];

  const network = networkFacts(permission, metadata, command);

  const risks: string[] = [];
  if (DELETE_COMMAND.test(command)) {
    risks.push("This deletes data.");
  }
  const outside = resources.filter((resource) => !insideDirectory(resource, directory ?? null));
  if (outside.length > 0) {
    risks.push("It writes outside the project folder.");
  }
  if (network !== "No") {
    risks.push("It reaches the network.");
  }
  if (LONG_RUNNING.test(command)) {
    risks.push("It starts a long-running process.");
  }
  if (ELEVATED.test(command)) {
    risks.push("It runs with elevated privileges.");
  }

  return {
    command,
    reads,
    network,
    save: saveOf(permission),
    risk: risks.length === 0 ? null : risks.join(" "),
  };
}
