import { existsSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface BrowserTarget {
  /** Absolute http(s) or file URL to hand to Chromium. */
  readonly url: string;
  /** Project root for local files; null for web pages. */
  readonly localRoot: string | null;
}

const FILE_EXTENSION =
  /\.(?:7z|bash|c|cc|cfg|cjs|conf|cpp|cs|css|csv|cts|cxx|diff|env|go|gql|graphql|h|hpp|htm|html|ico|ini|java|jpeg|jpg|js|json|jsonc|jsx|less|lock|log|lua|md|mdx|mjs|mts|pdf|php|pl|png|properties|ps1|py|rb|rs|scss|sh|sql|svelte|svg|swift|toml|ts|tsx|txt|vue|webp|xml|yaml|yml|zig|zip)$/iu;

function isWithin(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function localTarget(file: string, root: string): BrowserTarget {
  const absolute = resolve(file);
  if (!isWithin(root, absolute)) {
    throw new Error("That file is outside this project.");
  }

  let stats;
  try {
    stats = statSync(absolute);
  } catch {
    throw new Error(`File not found: ${file}`);
  }
  if (!stats.isFile()) {
    throw new Error("Choose a file, not a folder.");
  }

  return { url: pathToFileURL(absolute).href, localRoot: root };
}

function looksLikeHost(text: string): boolean {
  const host = text.split(/[/?#]/u, 1)[0] ?? "";
  if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?$/iu.test(host)) {
    return false;
  }
  // A bare name such as README.md matches the shape of a host but is much
  // more likely a project file; only accept a single label when it is not a
  // known file name.
  return text.includes("/") || !FILE_EXTENSION.test(host);
}

/**
 * Turn address-bar input into something Chromium can load.
 *
 * Accepted: http(s) URLs, file URLs inside the project, and project-relative
 * or absolute file paths (also inside the project). A bare host such as
 * `example.com` becomes `https://example.com`. Anything else is rejected so
 * the embedded browser cannot reach arbitrary local files.
 */
export function resolveBrowserTarget(input: string, root: string): BrowserTarget {
  const text = input.trim();
  if (text.length === 0) {
    throw new Error("Enter a URL or a project file path.");
  }

  const rootDir = resolve(root);

  // Loopback addresses are handy for local dev servers; `new URL` would parse
  // `localhost:3000` as a scheme instead of an http URL.
  if (/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/iu.test(text)) {
    return { url: new URL(`http://${text}`).href, localRoot: null };
  }

  let parsed: URL | null = null;
  try {
    parsed = new URL(text);
  } catch {
    parsed = null;
  }

  if (parsed !== null) {
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return { url: parsed.href, localRoot: null };
    }
    if (parsed.protocol === "file:") {
      let file: string;
      try {
        file = fileURLToPath(parsed);
      } catch {
        throw new Error("Invalid file URL.");
      }
      return localTarget(file, rootDir);
    }
    throw new Error(`Cannot open ${parsed.protocol} pages in the browser.`);
  }

  const absolute = isAbsolute(text) ? resolve(text) : resolve(rootDir, text);
  if (!isWithin(rootDir, absolute)) {
    throw new Error("That file is outside this project.");
  }
  if (existsSync(absolute)) {
    return localTarget(absolute, rootDir);
  }

  if (looksLikeHost(text)) {
    return { url: new URL(`https://${text}`).href, localRoot: null };
  }

  throw new Error(`File not found: ${text}`);
}

/** True when a navigation target may replace the current page. */
export function isAllowedBrowserUrl(url: string, localRoot: string | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol === "http:" || parsed.protocol === "https:") {
    return true;
  }
  if (parsed.protocol !== "file:" || localRoot === null) {
    return false;
  }

  try {
    return isWithin(localRoot, resolve(fileURLToPath(parsed)));
  } catch {
    return false;
  }
}
