import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ipcMain } from "electron";
import type { IpcMainInvokeEvent } from "electron";

const devRendererUrl = process.env["ELECTRON_RENDERER_URL"];
const packagedRendererUrl = pathToFileURL(join(__dirname, "../renderer/index.html")).href;

/**
 * True for the renderer this app loaded, and for nothing else. In development
 * that is the Vite dev server origin; in a packaged build it is exactly the
 * bundled index.html (query and hash allowed).
 */
export function isAppUrl(url: string): boolean {
  if (devRendererUrl !== undefined) {
    try {
      return new URL(url).origin === new URL(devRendererUrl).origin;
    } catch {
      return false;
    }
  }
  return (
    url === packagedRendererUrl ||
    url.startsWith(`${packagedRendererUrl}?`) ||
    url.startsWith(`${packagedRendererUrl}#`)
  );
}

/**
 * Register an invoke handler that rejects calls from any frame that is not the
 * app renderer. Preload scripts expose these channels to the renderer only, but
 * a compromised or navigated frame must not be able to reach them.
 */
export function handleIpc<Args extends unknown[]>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => unknown,
): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    const senderUrl = event.senderFrame?.url;
    if (senderUrl === undefined || !isAppUrl(senderUrl)) {
      throw new Error(`blocked IPC call on ${channel} from an untrusted frame`);
    }
    return handler(event, ...(args as Args));
  });
}
