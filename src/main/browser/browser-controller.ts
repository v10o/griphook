import { BrowserWindow, WebContentsView } from "electron";
import type { WebContents } from "electron";
import type { BrowserBounds, BrowserState } from "../../shared/browser-types";
import { toNativeViewBounds } from "./bounds";
import { isAllowedBrowserUrl, resolveBrowserTarget } from "./navigation";

const EMPTY_STATE: BrowserState = {
  url: null,
  title: "",
  canGoBack: false,
  canGoForward: false,
  loading: false,
  error: null,
};

export type BrowserStateListener = (state: BrowserState) => void;

export interface BrowserControllerOptions {
  /** The window the native view attaches to; may change after macOS activate. */
  readonly getWindow: () => BrowserWindow | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Owns the Chromium view embedded in the right panel.
 *
 * The renderer never touches webContents: it sends an address/bounds over
 * typed IPC and receives a small state object back. Local previews are limited
 * to files under the project root, while http(s) pages behave like a browser.
 */
export class BrowserController {
  private readonly getWindow: () => BrowserWindow | null;
  private readonly listeners = new Set<BrowserStateListener>();

  private view: WebContentsView | null = null;
  private host: BrowserWindow | null = null;
  private localRoot: string | null = null;
  private state: BrowserState = { ...EMPTY_STATE };

  constructor(options: BrowserControllerOptions) {
    this.getWindow = options.getWindow;
  }

  onState(listener: BrowserStateListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getState(): BrowserState {
    return { ...this.state };
  }

  /** Position the native view over the renderer slot; null hides it. */
  setBounds(bounds: BrowserBounds | null): void {
    if (bounds === null || bounds.width <= 0 || bounds.height <= 0) {
      this.hide();
      return;
    }

    const window = this.getWindow();
    if (window === null || window.isDestroyed()) {
      return;
    }
    const view = this.ensureView(window);
    if (view === null) {
      return;
    }

    const [contentWidth = 0, contentHeight = 0] = window.getContentSize();
    // The renderer rect is in CSS pixels; View.setBounds wants DIP. At the
    // default zoom those match, but a zoomed app makes the CSS rect smaller
    // than its on-screen size, so apply the host renderer's zoom factor.
    const native = toNativeViewBounds(
      bounds,
      window.webContents.getZoomFactor(),
      contentWidth,
      contentHeight,
    );
    if (native.width === 0 || native.height === 0) {
      this.hide();
      return;
    }

    view.setBounds(native);
    view.webContents.setAudioMuted(false);
    view.setVisible(true);
  }

  async navigate(input: string, root: string): Promise<void> {
    const target = resolveBrowserTarget(input, root);
    const window = this.getWindow();
    if (window === null || window.isDestroyed()) {
      throw new Error("The app window is not available.");
    }

    const view = this.ensureView(window);
    if (view === null) {
      throw new Error("The browser surface is not available.");
    }

    this.localRoot = target.localRoot;
    this.emit({ url: target.url, error: null, loading: true });
    try {
      await view.webContents.loadURL(target.url);
    } catch (error) {
      // A quick second navigation aborts the first with ERR_ABORTED; that is
      // not a failure the user should see. Chromium also emits did-fail-load
      // for real failures, so keep this message for the cases only loadURL
      // reports.
      if (!/ERR_ABORTED/u.test(errorMessage(error))) {
        this.fail(error);
      }
    }
  }

  back(): void {
    this.callContents((contents) => {
      if (contents.navigationHistory.canGoBack()) {
        contents.navigationHistory.goBack();
      }
    });
  }

  forward(): void {
    this.callContents((contents) => {
      if (contents.navigationHistory.canGoForward()) {
        contents.navigationHistory.goForward();
      }
    });
  }

  reload(): void {
    this.callContents((contents) => contents.reload());
  }

  stop(): void {
    this.callContents((contents) => contents.stop());
  }

  dispose(): void {
    this.destroyView();
    this.listeners.clear();
  }

  private callContents(action: (contents: WebContents) => void): void {
    const contents = this.liveContents();
    if (contents === null) {
      return;
    }
    action(contents);
    this.emit();
  }

  private liveContents(): WebContents | null {
    if (this.view === null) {
      return null;
    }
    const contents = this.view.webContents;
    return contents.isDestroyed() ? null : contents;
  }

  private ensureView(window: BrowserWindow): WebContentsView | null {
    if (
      this.view !== null &&
      this.host === window &&
      !this.view.webContents.isDestroyed()
    ) {
      return this.view;
    }

    this.destroyView();

    const view = new WebContentsView({
      webPreferences: {
        // A persistent partition keeps logins/cookies between restarts while
        // remaining separate from the app's own renderer.
        partition: "persist:griphook-browser",
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    });
    view.setBackgroundColor("#09090b");
    view.setVisible(false);
    window.contentView.addChildView(view);

    this.view = view;
    this.host = window;
    this.configure(view);

    return view;
  }

  private configure(view: WebContentsView): void {
    const contents = view.webContents;

    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedBrowserUrl(url, this.localRoot)) {
        this.emit({ url, error: null, loading: true });
        void contents.loadURL(url).catch((error: unknown) => this.fail(error));
      } else {
        this.fail(new Error("Only project files and http(s) pages can open here."));
      }
      return { action: "deny" };
    });

    contents.on("will-navigate", (event, url) => {
      if (!isAllowedBrowserUrl(url, this.localRoot)) {
        event.preventDefault();
        this.fail(new Error("Only project files and http(s) pages can open here."));
      }
    });

    contents.on("did-start-loading", () => {
      this.emit({ loading: true });
    });
    contents.on("did-stop-loading", () => {
      this.emit({ loading: false });
    });
    contents.on("did-navigate", (_event, url) => {
      if (!url.startsWith("file:")) {
        this.localRoot = null;
      }
      this.emit({ error: null });
    });
    contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
      if (isMainFrame) {
        this.emit();
      }
    });
    contents.on("page-title-updated", () => {
      this.emit();
    });
    contents.on(
      "did-fail-load",
      (_event, code, description, validatedUrl, isMainFrame) => {
        // -3 is ERR_ABORTED, which a superseded navigation triggers routinely.
        if (!isMainFrame || code === -3) {
          return;
        }
        this.emit({
          url: validatedUrl.length > 0 ? validatedUrl : this.state.url,
          error: `${description} (${String(code)})`,
          loading: false,
        });
      },
    );
    contents.on("render-process-gone", () => {
      this.fail(new Error("The browser page stopped unexpectedly."));
    });

    // A preview does not need camera, location, notifications, or clipboard
    // access; deny every permission rather than prompting inside a panel.
    contents.session.setPermissionRequestHandler((_contents, _permission, callback) => {
      callback(false);
    });
    contents.session.setPermissionCheckHandler(() => false);
  }

  private hide(): void {
    if (this.view === null || this.view.webContents.isDestroyed()) {
      return;
    }
    this.view.setVisible(false);
    this.view.webContents.setAudioMuted(true);
  }

  private destroyView(): void {
    const view = this.view;
    if (view !== null) {
      if (this.host !== null && !this.host.isDestroyed()) {
        try {
          this.host.contentView.removeChildView(view);
        } catch {
          // The window may already be tearing down.
        }
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.close();
      }
    }
    this.view = null;
    this.host = null;
  }

  private readNavigation(): Pick<
    BrowserState,
    "url" | "title" | "canGoBack" | "canGoForward" | "loading"
  > {
    const contents = this.liveContents();
    if (contents === null) {
      return {
        url: this.state.url,
        title: this.state.title,
        canGoBack: false,
        canGoForward: false,
        loading: false,
      };
    }
    const history = contents.navigationHistory;
    return {
      url: contents.getURL() || this.state.url,
      title: contents.getTitle() || this.state.title,
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      loading: contents.isLoading(),
    };
  }

  private emit(patch: Partial<BrowserState> = {}): void {
    this.state = { ...this.state, ...this.readNavigation(), ...patch };
    const snapshot = this.getState();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private fail(error: unknown): void {
    this.emit({ error: errorMessage(error), loading: false });
  }
}
