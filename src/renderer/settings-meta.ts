export type SettingsSection =
  | "general"
  | "connectors"
  | "limits"
  | "notifications"
  | "appearance"
  | "history"
  | "keys"
  | "profiles"
  | "cloud"
  | "secrets"
  | "fanout"
  | "worktrees"
  | "permissions"
  | "billing"
  | "about";

export interface SettingsGroup {
  readonly label: string;
  readonly items: readonly { readonly id: SettingsSection; readonly label: string }[];
}

export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    label: "Personal",
    items: [
      { id: "general", label: "General" },
      { id: "connectors", label: "Connectors" },
      { id: "limits", label: "Limits and usage" },
      { id: "notifications", label: "Notifications" },
      { id: "appearance", label: "Appearance" },
      { id: "history", label: "Session history" },
    ],
  },
  {
    label: "Models",
    items: [
      { id: "keys", label: "Your API keys" },
      { id: "profiles", label: "Agent profiles" },
    ],
  },
  {
    label: "Workspace",
    items: [
      { id: "cloud", label: "Cloud environments" },
      { id: "secrets", label: "Secrets" },
      { id: "fanout", label: "Fanout" },
      { id: "worktrees", label: "Worktrees" },
      { id: "permissions", label: "Permissions" },
      { id: "billing", label: "Billing" },
    ],
  },
];

export const SETTINGS_ABOUT = { id: "about", label: "About" } as const;

export const SETTINGS_SECTIONS = [
  ...SETTINGS_GROUPS.flatMap((group) => group.items),
  SETTINGS_ABOUT,
];

export const SETTINGS_LEDE: Record<SettingsSection, string> = {
  general:
    "How new chats open and how the composer and permission prompts respond to the keyboard.",
  connectors:
    "Code provider connections and their account state. The local engine exposes no GitHub, GitLab, Bitbucket or Azure DevOps connector.",
  limits:
    "A daily token limit for the sidebar usage meter. Account spending budgets stay with each provider.",
  notifications:
    "An OS notification appears when a chat needs approval while the window is in the background. Turn it off for a project here; its chats still show as waiting in the app.",
  appearance:
    "Theme, density, code size and the background texture. Griphook ships one dark theme; the rest applies instantly.",
  history:
    "Chats stay on disk. The last open chat returns on launch; retention controls are not built.",
  keys:
    "Add and remove model provider keys. The running engine holds them; Griphook never writes keys into project files.",
  profiles:
    "Agents and models come from the engine configuration. Sessions use the engine default until discovery lands.",
  cloud: "Sessions run on this machine. Cloud environments are not available yet.",
  secrets: "A shared secret store is not connected.",
  fanout:
    "Defaults for new fanouts: lead and sub-agent models, maximum parallel agents, autonomy, token budget, worktree folder and integration retention. Running fanouts keep the settings they started with.",
  worktrees:
    "Worktrees are created from the home composer and shown in each chat's Environment panel.",
  permissions: "Rules created with Always. Anything else asks each time.",
  billing: "Local builds use your own provider keys. Hosted billing is not applicable.",
  about: "Build versions and the licenses this app ships with.",
};

export interface SettingsEntry {
  readonly id: string;
  readonly section: SettingsSection;
  readonly label: string;
  readonly detail: string;
}

/**
 * Searchable settings rows. Each id matches a `data-setting-id` in the
 * settings view so a search result can scroll to and highlight its row.
 */
export const SETTINGS_ENTRIES: readonly SettingsEntry[] = [
  {
    id: "general-default-codebase",
    section: "general",
    label: "Default codebase",
    detail: "Folder opened automatically when a new chat starts outside a project.",
  },
  {
    id: "general-keyboard",
    section: "general",
    label: "Keyboard shortcuts",
    detail:
      "Enter sends or steers, Ctrl+Enter queues, Shift+Enter adds a newline, Escape rejects permissions.",
  },
  {
    id: "fanout-defaults",
    section: "fanout",
    label: "Fanout defaults",
    detail:
      "Lead and sub-agent models, maximum parallel agents, autonomy, token budget and worktree folder.",
  },
  {
    id: "fanout-integration",
    section: "fanout",
    label: "Integration retention",
    detail: "How many days fo/integration is kept after a merge. Zero removes it immediately.",
  },
  {
    id: "connectors-code-providers",
    section: "connectors",
    label: "Code providers",
    detail: "Connect GitHub, GitLab, Bitbucket and Azure DevOps. Not available yet.",
  },
  {
    id: "limits-usage",
    section: "limits",
    label: "Daily token limit",
    detail: "Sets the meter in the sidebar footer and the amber warning at 80%.",
  },
  {
    id: "limits-account",
    section: "limits",
    label: "Account budgets",
    detail: "Not available: the engine reports no workspace budgets for local-only accounts.",
  },
  {
    id: "notifications-projects",
    section: "notifications",
    label: "Project notifications",
    detail:
      "Choose which projects can raise an OS notification when a chat needs approval.",
  },
  {
    id: "appearance-theme",
    section: "appearance",
    label: "Theme",
    detail: "Griphook ships one dark theme; a light or match-system theme is not built.",
  },
  {
    id: "appearance-density",
    section: "appearance",
    label: "Density",
    detail: "Comfortable or Compact, which trims four pixels from each list row.",
  },
  {
    id: "appearance-code-size",
    section: "appearance",
    label: "Code font size",
    detail: "From 11 to 16 pixels for code in the timeline, terminal output and diffs.",
  },
  {
    id: "appearance-texture",
    section: "appearance",
    label: "Background texture",
    detail: "Turns off the dot field behind the start screen.",
  },
  {
    id: "history-last-chat",
    section: "history",
    label: "Last chat",
    detail: "The last open chat reopens on launch. Retention and cleanup controls are not built.",
  },
  {
    id: "keys-provider-keys",
    section: "keys",
    label: "Provider keys",
    detail: "Add and test a model provider key. Saved keys stay with the local engine.",
  },
  {
    id: "keys-opencode-config",
    section: "keys",
    label: "Engine config",
    detail: "Providers, agents and permission rules are read from the engine config file.",
  },
  {
    id: "keys-provider-setup",
    section: "keys",
    label: "Provider setup",
    detail: "Adopt the existing engine config or add a provider key.",
  },
  {
    id: "profiles-engine-default",
    section: "profiles",
    label: "Engine default",
    detail: "Agent and model pickers are populated from engine discovery.",
  },
  {
    id: "cloud-environments",
    section: "cloud",
    label: "Cloud environments",
    detail: "Remote runtimes for sessions. Not available; sessions run on this machine.",
  },
  {
    id: "secrets-shared",
    section: "secrets",
    label: "Shared secrets",
    detail: "Credentials for cloud environments. No secret store is connected.",
  },
  {
    id: "worktrees-folders",
    section: "worktrees",
    label: "Worktree folders",
    detail:
      "Created from the home composer with Run in a worktree and shown in the Environment panel.",
  },
  {
    id: "permissions-saved-rules",
    section: "permissions",
    label: "Saved permission rules",
    detail: "Rules created with Always, with their scope, source and grant date.",
  },
  {
    id: "permissions-project-filter",
    section: "permissions",
    label: "This project only",
    detail: "Filter saved permission rules to the open project.",
  },
  {
    id: "permissions-revoke-all",
    section: "permissions",
    label: "Revoke all",
    detail: "Remove every visible saved permission rule after confirmation.",
  },
  {
    id: "billing-invoices",
    section: "billing",
    label: "Billing",
    detail: "Hosted billing is not applicable. Local builds use your own provider keys.",
  },
  {
    id: "about-version",
    section: "about",
    label: "App version",
    detail: "The installed Griphook version.",
  },
  {
    id: "about-engine",
    section: "about",
    label: "Engine version",
    detail: "Engine core version and the upstream MIT license.",
  },
  {
    id: "about-runtime",
    section: "about",
    label: "Runtime",
    detail: "Electron version and platform.",
  },
  {
    id: "about-license",
    section: "about",
    label: "License",
    detail: "Upstream MIT license shipped with the app.",
  },
];

export function settingsSectionLabel(section: SettingsSection): string {
  return SETTINGS_SECTIONS.find((item) => item.id === section)?.label ?? "Settings";
}
