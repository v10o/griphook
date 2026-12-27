import { existsSync } from "node:fs";
import { join } from "node:path";
import { app, BrowserWindow, shell } from "electron";
import { isAppUrl } from "./ipc-guard";
import { installApplicationMenu } from "./menu";
import { BrowserController } from "./browser/browser-controller";
import { registerBrowserIpc } from "./browser/ipc";
import { InMemoryEngine } from "./engine/fake/in-memory-engine";
import { OpencodeEngine } from "./engine/opencode/opencode-engine";
import {
  FakeCredentialGateway,
  OpenCodeCredentialGateway,
} from "./credentials/gateway";
import { registerCredentialIpc } from "./credentials/ipc";
import { CredentialService } from "./credentials/service";
import {
  FakeOnboardingGateway,
  OpenCodeOnboardingGateway,
} from "./onboarding/gateway";
import { registerOnboardingIpc } from "./onboarding/ipc";
import { OnboardingService } from "./onboarding/service";
import { registerProjectIpc } from "./project/ipc";
import { registerSettingsIpc } from "./settings/ipc";
import { SettingsService } from "./settings/service";
import { registerSystemIpc } from "./system/ipc";
import { startNotificationService } from "./system/notifications";
import type { NotificationService } from "./system/notifications";
import { OPEN_SESSION_CHANNEL } from "../shared/system-types";
import { createRuntimeServiceManager } from "./service/runtime";
import type { OpencodeServiceManager } from "./service/service";
import { registerSessionIpc } from "./session/ipc";
import { SessionController } from "./session/session-controller";
import { registerTerminalIpc } from "./terminal/ipc";
import { SecurityService } from "./security/service";
import { registerSecurityIpc } from "./security/ipc";
import { registerFanoutIpc } from "./fanout/ipc";
import { FanoutService } from "./fanout/service";

const APP_NAME = "Griphook";
const APP_ID = "com.griphook.app";

/**
 * The renderer draws its own titlebar. On macOS keep the native traffic lights
 * in a hidden-inset titlebar; elsewhere the frame is removed entirely.
 */
const WINDOW_CHROME: Electron.BrowserWindowConstructorOptions =
  process.platform === "darwin"
    ? { titleBarStyle: "hiddenInset" }
    : { frame: false };

app.setName(APP_NAME);
if (process.platform === "win32") {
  app.setAppUserModelId(APP_ID);
}

let engineService: OpencodeServiceManager | null = null;
let sessionController: SessionController | null = null;
let notificationService: NotificationService | null = null;
let browserController: BrowserController | null = null;
let securityService: SecurityService | null = null;
let quitting = false;

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    ...WINDOW_CHROME,
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    backgroundColor: "#060607",
    title: APP_NAME,
    icon: join(__dirname, "../../resources/icon.png"),
    webPreferences: {
      preload: join(__dirname, "../preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  // Never let the renderer navigate away from the app, and never open a second
  // Electron window. External links go to the OS browser instead.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/iu.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAppUrl(url)) {
      event.preventDefault();
    }
  });

  const rendererUrl = process.env["ELECTRON_RENDERER_URL"];
  if (rendererUrl) {
    void mainWindow.loadURL(rendererUrl);
  } else {
    void mainWindow.loadFile(join(__dirname, "../renderer/index.html"));
  }
}

app
  .whenReady()
  .then(() => {
    registerProjectIpc(join(app.getPath("userData"), "recent-projects.json"));
    const settingsService = new SettingsService({
      filePath: join(app.getPath("userData"), "settings.json"),
    });
    registerSettingsIpc(settingsService);
    registerSystemIpc();

    browserController = new BrowserController({
      getWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
    });
    registerBrowserIpc(browserController);

    engineService = createRuntimeServiceManager();
    const useFakeEngine = process.env["GRIPHOOK_FAKE_ENGINE"] === "1";
    const credentialGateway = useFakeEngine
      ? new FakeCredentialGateway()
      : new OpenCodeCredentialGateway(engineService);
    registerCredentialIpc(new CredentialService({ gateway: credentialGateway }));
    const onboardingGateway = useFakeEngine
      ? new FakeOnboardingGateway()
      : new OpenCodeOnboardingGateway(credentialGateway);
    registerOnboardingIpc(
      new OnboardingService({
        stateFile: join(app.getPath("userData"), "onboarding.json"),
        gateway: onboardingGateway,
      }),
    );

    const engine = useFakeEngine
      ? new InMemoryEngine()
      : new OpencodeEngine({ service: engineService });
    const controller = new SessionController(engine);
    sessionController = controller;
    registerSessionIpc(controller);
    registerTerminalIpc(controller);
    const fanoutService = new FanoutService({
      controller,
      filePath: join(app.getPath("userData"), "fanouts.json"),
      readFanoutDefaults: async () => (await settingsService.read()).fanout,
    });
    registerFanoutIpc(fanoutService);
    securityService = new SecurityService();
    registerSecurityIpc(securityService);

    createWindow();
    installApplicationMenu();
    notificationService = startNotificationService({
      controller,
      getWindow: () => BrowserWindow.getAllWindows()[0] ?? null,
      readMutedProjects: async () => (await settingsService.read()).mutedProjectPaths,
      openSession: (sessionId) => {
        BrowserWindow.getAllWindows()[0]?.webContents.send(OPEN_SESSION_CHANNEL, sessionId);
      },
      isFanoutSession: (sessionId) => fanoutService.isLaneSession(sessionId),
    });

    if (!useFakeEngine && existsSync(engineService.binaryPath)) {
      void engineService.start().catch((error: unknown) => {
        console.warn("engine service is not available", error);
      });
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  })
  .catch((error: unknown) => {
    console.error("failed to start Griphook", error);
    app.quit();
  });

app.on("before-quit", (event) => {
  if (quitting || engineService === null) {
    return;
  }

  event.preventDefault();
  quitting = true;
  void (async () => {
    notificationService?.dispose();
    notificationService = null;
    securityService?.stop();
    securityService = null;
    browserController?.dispose();
    browserController = null;
    try {
      await sessionController?.dispose();
    } catch (error) {
      console.warn("failed to dispose session controller", error);
    }
    try {
      await engineService?.stop();
    } catch (error) {
      console.warn("failed to stop engine service", error);
    }
    app.quit();
  })();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
