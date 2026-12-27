/**
 * Shell policy for fanout sub-agents. The developer's rule is narrow: only
 * secret access and destructive/publishing commands need a human. Everything
 * else (tests, builds, searches, git reads) runs without an approval.
 */

export interface ShellRisk {
  readonly risky: boolean;
  readonly reason: string | null;
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /(?:^|[\s"'`/=])\.env(?:\.[\w.-]+)?(?:$|[\s"'`/])/iu,
  /\bid_(?:rsa|ed25519|ecdsa)\b/iu,
  /(?:^|[\s"'`/])\.ssh\//iu,
  /(?:^|[\s"'`/])\.gnupg\//iu,
  /(?:^|[\s"'`/])\.aws\//iu,
  /(?:^|[\s"'`/])\.npmrc\b/iu,
  /(?:^|[\s"'`/])\.pypirc\b/iu,
  /(?:^|[\s"'`/])\.netrc\b/iu,
  /(?:^|[\s"'`/])\.docker\/config\.json\b/iu,
  /(?:^|[\s"'`/])\.kube\/config\b/iu,
  /(?:^|[\s"'`/])gcloud\//iu,
  /\bauth\.json\b/iu,
  /\bopencode\s+auth\b/iu,
  /\/etc\/(?:shadow|passwd)\b/iu,
];

const ENV_SECRET = /\b(?:[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*)\b/u;
const ENV_READ = /\b(?:printenv|env)\b/iu;
const ENV_ECHO = /\becho\b[^\n]*\$\{?[A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Z0-9_]*\}?/iu;

const DELETE_PATTERNS: readonly RegExp[] = [
  /\brm\b/iu,
  /\brmdir\b/iu,
  /\bunlink\b/iu,
  /\bshred\b/iu,
  /\btruncate\b/iu,
  /\bgit\s+clean\b/iu,
  /\bgit\s+reset\s+--hard\b/iu,
  /\bgit\s+(?:checkout|restore)\s+--\b/iu,
  /\bfind\b[^|;&]*-delete\b/iu,
  /\bdocker\s+(?:system\s+prune|rm|rmi|volume\s+rm)\b/iu,
  /\bkubectl\s+delete\b/iu,
  /\bterraform\s+destroy\b/iu,
  /\bdropdb\b/iu,
  /\bdrop\s+table\b/iu,
  /\bredis-cli\s+flushall\b/iu,
  /\bdel\s/iu,
  /\bremove-item\b/iu,
];

const PUBLISH_PATTERNS: readonly RegExp[] = [
  /\bgit\s+push\b/iu,
  /\b(?:npm|pnpm|yarn)\s+publish\b/iu,
  /\bgh\s+(?:pr|release)\b/iu,
];

export function shellRisk(command: string): ShellRisk {
  const text = command.trim();
  if (text.length === 0) {
    return { risky: true, reason: "The shell command could not be inspected." };
  }
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.test(text)) {
      return { risky: true, reason: "May read a secret or credential." };
    }
  }
  if ((ENV_READ.test(text) && ENV_SECRET.test(text)) || ENV_ECHO.test(text)) {
    return { risky: true, reason: "May print a secret from the environment." };
  }
  for (const pattern of DELETE_PATTERNS) {
    if (pattern.test(text)) {
      return { risky: true, reason: "May delete or discard files." };
    }
  }
  for (const pattern of PUBLISH_PATTERNS) {
    if (pattern.test(text)) {
      return { risky: true, reason: "Pushes or publishes changes." };
    }
  }
  return { risky: false, reason: null };
}
