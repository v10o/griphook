#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";

interface LockTarget {
  readonly file: string;
  readonly sha256: string;
}

interface EngineLock {
  readonly channel: string;
  readonly version: string;
  readonly targets: Record<string, LockTarget>;
}

interface ManifestFile {
  readonly url: string;
  readonly sha256: string;
  readonly size: number | null;
}

interface UpdateManifest {
  readonly version: string;
  readonly files: Record<string, ManifestFile>;
}

interface CliOptions {
  readonly help: boolean;
  readonly target: string;
  readonly dryRun: boolean;
  readonly lockPath: string | null;
}

class UsageError extends Error {}

const UPDATE_API = "https://opencode.ai/update/api";
const ENGINE_REPOSITORY = "https://raw.githubusercontent.com/anomalyco/opencode";
const DEFAULT_TARGET = "linux-x64";
const DEFAULT_LOCK_PATH = "src/main/engine/opencode/engine.lock.json";
const USER_AGENT = "griphook-fetch-engine/0.0.1";
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const CHANNEL_PATTERN = /^[a-z0-9][a-z0-9._-]*$/iu;
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:[-+][0-9a-z.-]+)?$/iu;

function printUsage(): void {
  console.log(
    [
      "Usage: node scripts/fetch-engine.ts [--target <target>] [--dry-run] [--lock <path>]",
      "",
      "Downloads the pinned opencode CLI archive, verifies its sha256, then installs",
      "the binary under resources/bin/ and its LICENSE under resources/licenses/.",
      "",
      "  --target <name>  Lock target (default: linux-x64)",
      "  --dry-run        Resolve and print the plan without downloading",
      "  --lock <path>    Lockfile override (default: src/main/engine/opencode/engine.lock.json)",
      "",
      "Exit codes: 0 success, 1 refusal or verification failure, 2 usage error.",
    ].join("\n"),
  );
}

function parseCli(args: readonly string[]): CliOptions {
  let target = DEFAULT_TARGET;
  let dryRun = false;
  let lockPath: string | null = null;
  let help = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }

    if (arg === "--dry-run") {
      dryRun = true;
      continue;
    }

    if (arg === "--target" || arg === "--lock") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new UsageError(`${arg} requires a value`);
      }
      if (arg === "--target") {
        target = value;
      } else {
        lockPath = value;
      }
      index += 1;
      continue;
    }

    if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (value.length === 0) {
        throw new UsageError("--target requires a value");
      }
      target = value;
      continue;
    }

    if (arg.startsWith("--lock=")) {
      const value = arg.slice("--lock=".length);
      if (value.length === 0) {
        throw new UsageError("--lock requires a value");
      }
      lockPath = value;
      continue;
    }

    throw new UsageError(`unknown argument: ${arg}`);
  }

  return { help, target, dryRun, lockPath };
}

function repoRootFromArgv(): string {
  const scriptPath = process.argv[1];
  return scriptPath === undefined ? process.cwd() : resolve(dirname(scriptPath), "..");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(source: Record<string, unknown>, key: string, context: string): string {
  const value = source[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${context}: expected a non-empty string at "${key}"`);
  }
  return value;
}

function normalizeSha256(raw: string, context: string): string {
  const value = raw.trim().toLowerCase();
  if (!SHA256_PATTERN.test(value)) {
    throw new Error(`${context}: expected a 64-character hex sha256 digest`);
  }
  return value;
}

function isSafeFileName(name: string): boolean {
  return (
    name.length > 0 &&
    name === basename(name) &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\")
  );
}

function parseLock(value: unknown): EngineLock {
  if (!isRecord(value)) {
    throw new Error("engine.lock.json must contain a JSON object");
  }

  const channel = requiredString(value, "channel", "engine.lock.json");
  const version = requiredString(value, "version", "engine.lock.json");

  if (!CHANNEL_PATTERN.test(channel)) {
    throw new Error(`engine.lock.json: invalid channel "${channel}"`);
  }
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`engine.lock.json: invalid version "${version}"`);
  }

  const rawTargets = value["targets"];
  if (!isRecord(rawTargets)) {
    throw new Error('engine.lock.json: expected an object at "targets"');
  }

  const targets: Record<string, LockTarget> = {};

  for (const [targetName, rawTarget] of Object.entries(rawTargets)) {
    if (!isRecord(rawTarget)) {
      throw new Error(`engine.lock.json: target "${targetName}" must be an object`);
    }

    const file = requiredString(rawTarget, "file", `engine.lock.json target "${targetName}"`);
    const rawSha = rawTarget["sha256"];
    if (typeof rawSha !== "string") {
      throw new Error(`engine.lock.json target "${targetName}": "sha256" must be a string`);
    }
    if (!isSafeFileName(file)) {
      throw new Error(`engine.lock.json target "${targetName}": unsafe archive filename "${file}"`);
    }

    const sha256 = rawSha.trim().toLowerCase();
    if (sha256.length > 0 && !SHA256_PATTERN.test(sha256)) {
      throw new Error(
        `engine.lock.json target "${targetName}": sha256 must be empty or a 64-character hex digest`,
      );
    }

    targets[targetName] = { file, sha256 };
  }

  if (Object.keys(targets).length === 0) {
    throw new Error('engine.lock.json: "targets" must declare at least one target');
  }

  return { channel, version, targets };
}

function parseManifest(value: unknown): UpdateManifest {
  if (!isRecord(value)) {
    throw new Error("update manifest must contain a JSON object");
  }

  const version = requiredString(value, "version", "update manifest");
  if (!VERSION_PATTERN.test(version)) {
    throw new Error(`update manifest: invalid version "${version}"`);
  }

  const metadata = value["metadata"];
  if (!isRecord(metadata)) {
    throw new Error('update manifest: expected an object at "metadata"');
  }

  const rawFiles = metadata["files"];
  if (!isRecord(rawFiles)) {
    throw new Error('update manifest: expected an object at "metadata.files"');
  }

  const files: Record<string, ManifestFile> = {};

  for (const [name, rawFile] of Object.entries(rawFiles)) {
    if (!isRecord(rawFile)) {
      throw new Error(`update manifest: file "${name}" must be an object`);
    }

    const url = requiredString(rawFile, "url", `update manifest file "${name}"`);
    const sha256 = normalizeSha256(
      requiredString(rawFile, "sha256", `update manifest file "${name}"`),
      `update manifest file "${name}"`,
    );
    const rawSize = rawFile["size"];

    if (rawSize !== undefined && typeof rawSize !== "number") {
      throw new Error(`update manifest file "${name}": "size" must be a number`);
    }

    files[name] = {
      url,
      sha256,
      size: typeof rawSize === "number" ? rawSize : null,
    };
  }

  return { version, files };
}

async function readLock(lockPath: string): Promise<EngineLock> {
  let raw: string;
  try {
    raw = await readFile(lockPath, "utf8");
  } catch (error) {
    throw new Error(`cannot read lockfile ${lockPath}: ${formatUnknown(error)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`lockfile ${lockPath} is not valid JSON: ${formatUnknown(error)}`);
  }

  return parseLock(parsed);
}

async function fetchManifest(channel: string): Promise<UpdateManifest> {
  const url = `${UPDATE_API}/${encodeURIComponent(channel)}/cli/opencode/`;
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      "user-agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(`manifest request failed: HTTP ${response.status} ${response.statusText} (${url})`);
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch (error) {
    throw new Error(`manifest response is not valid JSON: ${formatUnknown(error)}`);
  }

  return parseManifest(parsed);
}

function assertHttpsUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`manifest supplied an invalid download URL: ${raw}`);
  }

  if (url.protocol !== "https:" || url.username.length > 0 || url.password.length > 0) {
    throw new Error(`refusing non-HTTPS or credentialed download URL: ${raw}`);
  }

  return url;
}

async function downloadVerified(
  url: URL,
  destination: string,
  expectedSha256: string,
  expectedSize: number | null,
): Promise<void> {
  const response = await fetch(url, {
    headers: {
      accept: "application/octet-stream",
      "user-agent": USER_AGENT,
    },
    redirect: "follow",
    signal: AbortSignal.timeout(15 * 60_000),
  });

  if (!response.ok) {
    throw new Error(`download failed: HTTP ${response.status} ${response.statusText} (${url.href})`);
  }
  if (response.body === null) {
    throw new Error(`download failed: empty response body (${url.href})`);
  }

  const hash = createHash("sha256");
  let bytes = 0;
  const meter = new Transform({
    transform(chunk, _encoding, callback) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      hash.update(buffer);
      bytes += buffer.byteLength;
      callback(null, buffer);
    },
  });

  const body = Readable.fromWeb(response.body as WebReadableStream<Uint8Array>);
  await pipeline(
    body,
    meter,
    createWriteStream(destination, { flags: "wx", mode: 0o600 }),
  );

  if (expectedSize !== null && bytes !== expectedSize) {
    throw new Error(
      `size mismatch for ${basename(destination)}: expected ${expectedSize}, received ${bytes}`,
    );
  }

  const actualSha256 = hash.digest("hex");
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `sha256 mismatch for ${basename(destination)}: expected ${expectedSha256}, received ${actualSha256}`,
    );
  }

  console.log(`Downloaded ${formatBytes(bytes)} and verified sha256.`);
}

function run(command: string, args: readonly string[]): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, [...args], { stdio: "ignore" });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        reject(new Error(`${command} exited with code ${code === null ? "null" : String(code)}`));
      }
    });
  });
}

async function extractArchive(archivePath: string, destination: string): Promise<void> {
  const lowerName = archivePath.toLowerCase();

  if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz")) {
    await run("tar", ["-xzf", archivePath, "-C", destination]);
    return;
  }

  if (lowerName.endsWith(".zip")) {
    if (process.platform === "win32") {
      await run("tar", ["-xf", archivePath, "-C", destination]);
    } else {
      await run("unzip", ["-q", archivePath, "-d", destination]);
    }
    return;
  }

  throw new Error(`unsupported archive type: ${basename(archivePath)}`);
}

async function listFiles(root: string): Promise<string[]> {
  const files: string[] = [];

  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) {
        throw new Error("refusing to install from an archive that contains symbolic links");
      }

      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(fullPath);
      } else if (entry.isFile()) {
        files.push(fullPath);
      }
    }
  };

  await visit(root);
  return files;
}

function singleFile(files: readonly string[], description: string): string {
  const [only] = files;
  if (files.length !== 1 || only === undefined) {
    throw new Error(`expected exactly one ${description}, found ${files.length}`);
  }
  return only;
}

function pickEngineBinary(files: readonly string[], target: string): string {
  const expectedName = target.startsWith("windows-") ? "opencode.exe" : "opencode";
  const exact = files.filter((file) => basename(file).toLowerCase() === expectedName);

  if (exact.length === 1) {
    return singleFile(exact, `${expectedName} binary`);
  }
  if (exact.length > 1) {
    throw new Error(`archive contains multiple ${expectedName} files`);
  }

  const candidates = files.filter((file) => /^opencode(?:\.exe)?$/iu.test(basename(file)));
  if (candidates.length === 1) {
    return singleFile(candidates, "opencode binary");
  }
  if (files.length === 1) {
    return singleFile(files, "engine binary");
  }

  throw new Error("could not identify the opencode binary in the archive");
}

function pickLicense(files: readonly string[]): string | null {
  const candidates = files
    .filter((file) => /^(?:license|licence|copying)(?:\.(?:md|txt))?$/iu.test(basename(file)))
    .sort((left, right) => left.length - right.length);
  const [license] = candidates;

  return license ?? null;
}

async function downloadUpstreamLicense(version: string, destination: string): Promise<string> {
  const url = `${ENGINE_REPOSITORY}/v${encodeURIComponent(version)}/LICENSE`;
  const response = await fetch(url, {
    headers: {
      accept: "text/plain",
      "user-agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(30_000),
  });

  if (!response.ok) {
    throw new Error(
      `engine archive has no LICENSE and ${url} returned HTTP ${response.status} ${response.statusText}`,
    );
  }

  const text = await response.text();
  if (text.length === 0 || text.length > 64 * 1024) {
    throw new Error(`unexpected LICENSE payload from ${url}`);
  }
  if (!text.includes("MIT License") || !text.includes("Permission is hereby granted")) {
    throw new Error(`LICENSE at ${url} is not the expected MIT text; refusing to record it`);
  }

  await writeFile(destination, text, { encoding: "utf8", mode: 0o644 });
  console.log(`Archive has no LICENSE; fetched the upstream MIT license from ${url}`);
  return destination;
}

async function installExtracted(
  binaryPath: string,
  licensePath: string,
  target: string,
  repoRoot: string,
): Promise<void> {
  const binDirectory = join(repoRoot, "resources", "bin");
  const licenseDirectory = join(repoRoot, "resources", "licenses");
  const binaryName = target.startsWith("windows-") ? "opencode.exe" : "opencode";
  const installPath = join(binDirectory, binaryName);
  const temporaryPath = join(binDirectory, `.${binaryName}.${process.pid}.tmp`);

  await mkdir(binDirectory, { recursive: true });
  await mkdir(licenseDirectory, { recursive: true });

  const licenseName = `opencode-${basename(licensePath)}`;
  await copyFile(licensePath, join(licenseDirectory, licenseName));

  await rm(temporaryPath, { force: true });
  await copyFile(binaryPath, temporaryPath);
  if (process.platform !== "win32") {
    await chmod(temporaryPath, 0o755);
  }
  await rm(installPath, { force: true });
  await rename(temporaryPath, installPath);

  console.log(`Installed engine binary: ${relative(repoRoot, installPath)}`);
  console.log(`Installed engine license: ${relative(repoRoot, join(licenseDirectory, licenseName))}`);
}

function formatBytes(bytes: number): string {
  const mebibytes = bytes / (1024 * 1024);
  return `${mebibytes.toFixed(1)} MiB`;
}

function formatUnknown(error: unknown): string {
  if (error instanceof Error) {
    const cause = error.cause;
    if (cause instanceof Error && cause.message.length > 0) {
      return `${error.message}: ${cause.message}`;
    }
    return error.message;
  }
  return String(error);
}

function displayLockPath(lockPath: string, repoRoot: string): string {
  const relativePath = relative(repoRoot, lockPath);
  return relativePath.startsWith("..") ? lockPath : relativePath;
}

async function runFetch(options: CliOptions, repoRoot: string): Promise<number> {
  const lockPath = options.lockPath
    ? resolve(process.cwd(), options.lockPath)
    : join(repoRoot, DEFAULT_LOCK_PATH);
  const lock = await readLock(lockPath);
  const lockTarget = lock.targets[options.target];

  if (lockTarget === undefined) {
    const available = Object.keys(lock.targets).sort().join(", ");
    console.error(`Unknown target "${options.target}". Available targets: ${available}`);
    return 2;
  }

  const manifest = await fetchManifest(lock.channel);

  if (manifest.version !== lock.version) {
    console.error(
      `Refusing to fetch: lock pins ${lock.version}, but channel "${lock.channel}" serves ${manifest.version}.`,
    );
    console.error(
      `Review the new release, then update ${displayLockPath(lockPath, repoRoot)} deliberately.`,
    );
    return 1;
  }

  const manifestFile = manifest.files[lockTarget.file];
  if (manifestFile === undefined) {
    console.error(`Refusing to fetch: manifest has no entry for "${lockTarget.file}".`);
    console.error(`Available files: ${Object.keys(manifest.files).sort().join(", ")}`);
    return 1;
  }

  const manifestSha256 = normalizeSha256(manifestFile.sha256, `manifest file "${lockTarget.file}"`);

  if (lockTarget.sha256.length === 0) {
    console.error(
      `Refusing to fetch: ${options.target} has no pinned sha256 in ${displayLockPath(lockPath, repoRoot)}.`,
    );
    console.error(`Manifest sha256 for ${lockTarget.file}: ${manifestSha256}`);
    console.error(`URL: ${manifestFile.url}`);
    console.error("Add that digest to engine.lock.json only after verifying the release.");
    return 1;
  }

  if (lockTarget.sha256 !== manifestSha256) {
    console.error(`Refusing to fetch: sha256 mismatch for ${lockTarget.file}.`);
    console.error(`  lock:     ${lockTarget.sha256}`);
    console.error(`  manifest: ${manifestSha256}`);
    return 1;
  }

  const downloadUrl = assertHttpsUrl(manifestFile.url);
  const installPath = join(
    repoRoot,
    "resources",
    "bin",
    options.target.startsWith("windows-") ? "opencode.exe" : "opencode",
  );

  if (options.dryRun) {
    console.log("Engine fetch plan (dry run)");
    console.log(`  channel:  ${lock.channel}`);
    console.log(`  version:  ${lock.version}`);
    console.log(`  target:   ${options.target}`);
    console.log(`  archive:  ${lockTarget.file}`);
    console.log(`  url:      ${downloadUrl.href}`);
    console.log(`  sha256:   ${manifestSha256}`);
    console.log(`  size:     ${manifestFile.size === null ? "unknown" : formatBytes(manifestFile.size)}`);
    console.log(`  install:  ${relative(repoRoot, installPath)}`);
    console.log(`  license:  resources/licenses/`);
    console.log("No download performed.");
    return 0;
  }

  const temporaryRoot = await mkdtemp(join(tmpdir(), "griphook-engine-"));

  try {
    const archivePath = join(temporaryRoot, lockTarget.file);
    await downloadVerified(downloadUrl, archivePath, manifestSha256, manifestFile.size);

    const extractRoot = join(temporaryRoot, "extract");
    await mkdir(extractRoot, { recursive: true });
    await extractArchive(archivePath, extractRoot);

    const extractedFiles = await listFiles(extractRoot);
    const binaryPath = pickEngineBinary(extractedFiles, options.target);
    const archivedLicense = pickLicense(extractedFiles);
    const licensePath =
      archivedLicense ??
      (await downloadUpstreamLicense(manifest.version, join(temporaryRoot, "LICENSE")));

    await installExtracted(binaryPath, licensePath, options.target, repoRoot);
    return 0;
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function main(): Promise<number> {
  let options: CliOptions;

  try {
    options = parseCli(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`error: ${error.message}\n`);
      printUsage();
      return 2;
    }
    throw error;
  }

  if (options.help) {
    printUsage();
    return 0;
  }

  return runFetch(options, repoRootFromArgv());
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(`fetch-engine: ${formatUnknown(error)}`);
    process.exitCode = 1;
  },
);
