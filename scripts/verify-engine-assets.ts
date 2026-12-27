import { accessSync, constants, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

const BINARY_PATH = "resources/bin/opencode";
const LICENSE_PATH = "resources/licenses/opencode-LICENSE";

function repoRootFromArgv(): string {
  const scriptPath = process.argv[1];
  return scriptPath === undefined ? process.cwd() : resolve(dirname(scriptPath), "..");
}

function checkBinary(binaryPath: string): boolean {
  try {
    const info = statSync(binaryPath);
    if (!info.isFile()) {
      console.error(`Engine preflight failed: ${BINARY_PATH} is not a file.`);
      return false;
    }
  } catch {
    console.error(
      `Engine preflight failed: missing ${BINARY_PATH}. ` +
        "Run `pnpm fetch-engine --target linux-x64` first.",
    );
    return false;
  }

  try {
    accessSync(binaryPath, constants.X_OK);
  } catch {
    console.error(
      `Engine preflight failed: ${BINARY_PATH} is not executable. ` +
        "Restore its executable bit before packaging.",
    );
    return false;
  }

  return true;
}

function checkLicense(licensePath: string): boolean {
  try {
    const info = statSync(licensePath);
    if (!info.isFile() || info.size === 0) {
      console.error(
        `Engine preflight failed: ${LICENSE_PATH} is missing or empty. ` +
          "The upstream MIT license must ship with the packaged engine.",
      );
      return false;
    }
  } catch {
    console.error(
      `Engine preflight failed: missing ${LICENSE_PATH}. ` +
        "The upstream MIT license must ship with the packaged engine.",
    );
    return false;
  }

  return true;
}

function main(): number {
  const repoRoot = repoRootFromArgv();

  const binaryOk = checkBinary(resolve(repoRoot, BINARY_PATH));
  const licenseOk = checkLicense(resolve(repoRoot, LICENSE_PATH));
  if (!binaryOk || !licenseOk) {
    return 1;
  }

  console.log(
    `Engine preflight passed: ${BINARY_PATH} is executable, ${LICENSE_PATH} is present.`,
  );
  return 0;
}

process.exitCode = main();
