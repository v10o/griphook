/**
 * Recognise a file reference inside inline code, so a message like
 * "Created `docs/backlog.html`" can open that file in the editor.
 *
 * Detection is deliberately conservative: a token must end in a known file
 * extension (or be a known extension-less file), must look like a relative
 * path, and must not contain whitespace or characters that belong to prose or
 * code. Missing a real path is better than turning an identifier into a link.
 */

export interface FileReference {
  /** Relative path, with any `:line` / `:line:column` suffix removed. */
  readonly file: string;
  readonly line: number | null;
}

const FILE_EXTENSIONS = new Set([
  "7z",
  "bash",
  "bz2",
  "c",
  "cc",
  "cfg",
  "cjs",
  "clj",
  "cljs",
  "cmake",
  "conf",
  "cpp",
  "cs",
  "css",
  "csv",
  "cts",
  "cxx",
  "dart",
  "diff",
  "env",
  "erl",
  "ex",
  "exs",
  "fish",
  "gif",
  "go",
  "gql",
  "graphql",
  "gz",
  "h",
  "hpp",
  "htm",
  "html",
  "ico",
  "ini",
  "java",
  "jpeg",
  "jpg",
  "js",
  "json",
  "jsonc",
  "jsx",
  "kt",
  "kts",
  "less",
  "lock",
  "log",
  "lua",
  "md",
  "mdx",
  "mjs",
  "mts",
  "pdf",
  "php",
  "pl",
  "png",
  "properties",
  "ps1",
  "py",
  "rar",
  "rb",
  "rs",
  "sass",
  "scala",
  "scss",
  "sh",
  "sql",
  "svelte",
  "svg",
  "swift",
  "tar",
  "tf",
  "toml",
  "ts",
  "tsx",
  "txt",
  "vue",
  "wasm",
  "webp",
  "xml",
  "xz",
  "yaml",
  "yml",
  "zig",
  "zip",
]);

const FILE_NAMES = new Set([
  "CHANGELOG",
  "Dockerfile",
  "Gemfile",
  "LICENSE",
  "Makefile",
  "NOTICE",
  "Procfile",
  "Rakefile",
]);

/** A hidden file such as `.gitignore` or `.env.local`, but not `.` / `..`. */
const DOTFILE = /^\.[A-Za-z0-9][A-Za-z0-9._-]*$/u;

/** Characters that mean the token is prose, a command, or code rather than a path. */
const INVALID_PATH_CHARACTERS = /[\s`"'<>|*?()[\]{},;=:]/u;

const LINE_AND_COLUMN_SUFFIX = /^(.*):(\d+):(\d+)$/u;
const LINE_SUFFIX = /^(.*):(\d+)$/u;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu;
const WINDOWS_DRIVE = /^[a-z]:/iu;

function isPlausibleFile(file: string): boolean {
  if (file.length === 0 || file.length > 512) {
    return false;
  }
  if (INVALID_PATH_CHARACTERS.test(file)) {
    return false;
  }
  // Absolute paths and Windows paths are outside the project-relative contract
  // of the engine, and the main process rejects anything outside the root.
  if (file.startsWith("/") || file.startsWith("~") || file.startsWith("\\")) {
    return false;
  }
  if (file.includes("\\") || WINDOWS_DRIVE.test(file)) {
    return false;
  }

  const segments = file.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    return false;
  }

  const base = segments[segments.length - 1] ?? "";
  if (FILE_NAMES.has(base) || DOTFILE.test(base)) {
    return true;
  }

  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) {
    return false;
  }
  return FILE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

export function fileReferenceFromCode(raw: string): FileReference | null {
  const text = raw.trim();
  if (text.length === 0 || SCHEME.test(text)) {
    return null;
  }

  let file = text;
  let line: number | null = null;
  const match = LINE_AND_COLUMN_SUFFIX.exec(text) ?? LINE_SUFFIX.exec(text);
  if (match !== null) {
    const candidate = match[1] ?? "";
    const parsed = Number(match[2]);
    if (candidate.length > 0 && Number.isSafeInteger(parsed) && parsed > 0) {
      file = candidate;
      line = parsed;
    }
  }

  return isPlausibleFile(file) ? { file, line } : null;
}
