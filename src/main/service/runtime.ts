import { join } from "node:path";
import { app } from "electron";
import engineLock from "../engine/opencode/engine.lock.json";
import { OpencodeServiceManager } from "./service";

const BINARY_NAME = process.platform === "win32" ? "opencode.exe" : "opencode";

/**
 * Resolve the bundled engine and pinned version at runtime.
 *
 * The registry is intentionally the shared OpenCode service registry, matching
 * the official desktop's normal mode. Service state is not exposed to the
 * renderer; only main-process code may hold the auth secret.
 */
export function createRuntimeServiceManager(): OpencodeServiceManager {
  const binaryPath = app.isPackaged
    ? join(process.resourcesPath, "bin", BINARY_NAME)
    : join(app.getAppPath(), "resources", "bin", BINARY_NAME);

  return new OpencodeServiceManager({
    binaryPath,
    version: engineLock.version,
  });
}
