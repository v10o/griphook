import { app, BrowserWindow, Notification } from "electron";
import type { EngineEvent, EngineSession, PermissionRequestEvent } from "../../shared/engine-types";
import type { SessionController } from "../session/session-controller";
import { AttentionTracker } from "./attention";
import { isProjectMuted, notificationContent, projectLabelFor } from "./notification-content";

export interface NotificationService {
  dispose(): void;
}

export interface NotificationServiceOptions {
  readonly controller: SessionController;
  readonly getWindow: () => BrowserWindow | null;
  /** Project folders muted in Settings. */
  readonly readMutedProjects: () => Promise<readonly string[]>;
  /** Ask the window to open the chat behind a notification. */
  readonly openSession: (sessionId: string) => void;
  /** Fanout lanes have their own inbox; do not notify once per sub-agent tool. */
  readonly isFanoutSession?: (sessionId: string) => Promise<boolean>;
}

/**
 * Mirrors engine attention state into the OS: a badge with the number of
 * sessions waiting for approval, and a notification naming the project, chat
 * and action when one appears while the window is not focused. Clicking it
 * opens that chat, where the approval dialog is waiting. Notifications are
 * skipped for muted projects and on platforms without notification support
 * (common under Xvfb).
 */
export function startNotificationService(options: NotificationServiceOptions): NotificationService {
  const tracker = new AttentionTracker();

  const updateBadge = (): void => {
    try {
      app.setBadgeCount(tracker.count());
    } catch {
      // Badges are best effort; some Linux desktops do not implement them.
    }
  };

  const focusWindow = (): void => {
    const window = options.getWindow();
    if (window === null) {
      return;
    }
    if (window.isMinimized()) {
      window.restore();
    }
    window.show();
    window.focus();
  };

  const sessionFor = async (sessionId: string): Promise<EngineSession | null> => {
    try {
      const sessions = await options.controller.listSessions();
      return sessions.find((entry) => entry.id === sessionId) ?? null;
    } catch {
      return null;
    }
  };

  const notify = async (event: PermissionRequestEvent): Promise<void> => {
    if (!Notification.isSupported()) {
      return;
    }
    if (
      options.isFanoutSession !== undefined &&
      (await options.isFanoutSession(event.sessionId).catch(() => false))
    ) {
      return;
    }
    const session = await sessionFor(event.sessionId);
    const directory = session?.directory ?? "";
    if (directory.length > 0) {
      let muted: readonly string[] = [];
      try {
        muted = await options.readMutedProjects();
      } catch {
        muted = [];
      }
      if (isProjectMuted(muted, directory)) {
        return;
      }
    }

    const content = notificationContent({
      projectName: directory.length > 0 ? projectLabelFor(directory) : "",
      sessionTitle: session?.title ?? "",
      action: event.description ?? event.permission,
    });
    const notification = new Notification({ title: content.title, body: content.body });
    notification.on("click", () => {
      options.openSession(event.sessionId);
      focusWindow();
    });
    notification.show();
  };

  const handle = (event: EngineEvent): void => {
    tracker.handle(event);
    updateBadge();

    if (event.type !== "permission-request") {
      return;
    }
    const window = options.getWindow();
    if (window !== null && window.isFocused()) {
      return;
    }
    void notify(event);
  };

  const off = options.controller.onEvent(handle);

  return {
    dispose: () => {
      off();
      tracker.clear();
      updateBadge();
    },
  };
}
