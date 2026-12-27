import { basename, resolve } from "node:path";

/**
 * Text and filtering for OS notifications. Kept free of Electron so the
 * wording and the per-project mute rule can be tested directly.
 */

export interface NotificationContentInput {
  readonly projectName: string;
  readonly sessionTitle: string;
  readonly action: string;
}

export interface NotificationContent {
  readonly title: string;
  readonly body: string;
}

export function notificationContent(input: NotificationContentInput): NotificationContent {
  const project = input.projectName.trim().length > 0 ? input.projectName.trim() : "Project";
  const session =
    input.sessionTitle.trim().length > 0 ? input.sessionTitle.trim() : "Untitled chat";
  const action = input.action.trim().length > 0 ? input.action.trim() : "Permission requested";
  return {
    title: `Approval needed · ${project}`,
    body: `${session}\n${action}`,
  };
}

/** The project label a notification shows: the folder's own name. */
export function projectLabelFor(directory: string): string {
  return basename(resolve(directory));
}

/** True when the project holding `directory` is muted in Settings. */
export function isProjectMuted(
  mutedPaths: readonly string[],
  directory: string,
): boolean {
  const target = resolve(directory);
  return mutedPaths.some((path) => resolve(path) === target);
}
