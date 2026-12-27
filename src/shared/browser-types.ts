/**
 * Browser surface embedded in the right panel.
 *
 * The page itself is a Chromium `WebContentsView` owned by the main process,
 * positioned over a placeholder element in the renderer. Only this typed
 * state crosses the preload bridge; the view's webContents never does.
 */

export interface BrowserBounds {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface BrowserState {
  /** Absolute URL currently loaded, or null before the first page. */
  readonly url: string | null;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly loading: boolean;
  /** Main-frame load or navigation error, cleared on the next navigation. */
  readonly error: string | null;
}

export interface BrowserApi {
  /** Load a URL, or a project-relative/absolute file path under `root`. */
  navigate(input: string, root: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  stop(): Promise<void>;
  /** Position the native view over the renderer's slot; null hides it. */
  setBounds(bounds: BrowserBounds | null): Promise<void>;
  state(): Promise<BrowserState>;
  onState(listener: (state: BrowserState) => void): () => void;
}

export const BROWSER_CHANNELS = {
  navigate: "browser:navigate",
  back: "browser:back",
  forward: "browser:forward",
  reload: "browser:reload",
  stop: "browser:stop",
  setBounds: "browser:set-bounds",
  state: "browser:state",
  event: "browser:event",
} as const;
