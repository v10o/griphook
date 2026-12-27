#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

interface Offender {
  readonly file: string;
  readonly line: number;
  readonly specifier: string;
  readonly reason: string;
}

interface CliOptions {
  readonly help: boolean;
  readonly targets: readonly string[];
}

interface RawSpecifier {
  readonly specifier: string;
  readonly line: number;
}

class UsageError extends Error {}

const DEFAULT_TARGETS = ["src/renderer", "src/shared"] as const;
const SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "out", "dist", "coverage"]);

function printUsage(): void {
  console.log(
    [
      "Usage: node scripts/check-boundaries.ts [--target <path>]...",
      "",
      "Scans renderer/shared code for imports of src/main/** or anything named",
      '"opencode". Defaults to src/renderer and src/shared.',
      "",
      "Exit codes: 0 clean, 1 violations, 2 usage or configuration error.",
    ].join("\n"),
  );
}

function parseArgs(args: readonly string[]): CliOptions {
  const targets: string[] = [];
  let help = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) {
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      help = true;
      continue;
    }

    if (arg === "--target") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new UsageError("--target requires a path");
      }
      targets.push(value);
      index += 1;
      continue;
    }

    if (arg.startsWith("--target=")) {
      const value = arg.slice("--target=".length);
      if (value.length === 0) {
        throw new UsageError("--target requires a path");
      }
      targets.push(value);
      continue;
    }

    throw new UsageError(`unknown argument: ${arg}`);
  }

  return {
    help,
    targets: targets.length > 0 ? targets : [...DEFAULT_TARGETS],
  };
}

function repoRootFromArgv(): string {
  const scriptPath = process.argv[1];
  return scriptPath === undefined ? process.cwd() : resolve(dirname(scriptPath), "..");
}

function collectFiles(target: string, files: string[]): void {
  const info = statSync(target);

  if (info.isFile()) {
    if (SOURCE_EXTENSIONS.has(extname(target).toLowerCase())) {
      files.push(target);
    }
    return;
  }

  if (!info.isDirectory()) {
    return;
  }

  for (const entry of readdirSync(target, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) {
        collectFiles(join(target, entry.name), files);
      }
      continue;
    }

    if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
      files.push(join(target, entry.name));
    }
  }
}

function displayPath(file: string, repoRoot: string): string {
  return relative(repoRoot, file).split(sep).join("/");
}

function scriptKindFor(file: string): ts.ScriptKind {
  switch (extname(file).toLowerCase()) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

function readSpecifiers(file: string): RawSpecifier[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(file),
  );
  const found: RawSpecifier[] = [];

  const record = (literal: ts.StringLiteralLike): void => {
    const { line } = source.getLineAndCharacterOfPosition(literal.getStart(source));
    found.push({ specifier: literal.text, line: line + 1 });
  };

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      record(node.moduleSpecifier);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      record(node.moduleSpecifier);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression !== undefined &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      record(node.moduleReference.expression);
    } else if (ts.isCallExpression(node)) {
      const [firstArgument] = node.arguments;
      const isRequire = ts.isIdentifier(node.expression) && node.expression.text === "require";
      const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
      if (
        (isRequire || isDynamicImport) &&
        firstArgument !== undefined &&
        ts.isStringLiteralLike(firstArgument)
      ) {
        record(firstArgument);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  return found;
}

function classifyImport(specifier: string, containingFile: string, mainRoot: string): string | null {
  if (specifier.toLowerCase().includes("opencode")) {
    return 'imports the external "opencode" engine';
  }

  if (specifier.startsWith(".")) {
    const cleanSpecifier = specifier.split(/[?#]/u, 1)[0] ?? specifier;
    const resolvedTarget = resolve(dirname(containingFile), cleanSpecifier);
    if (resolvedTarget === mainRoot || resolvedTarget.startsWith(`${mainRoot}${sep}`)) {
      return "relative import reaches into src/main";
    }
  }

  return null;
}

function printOffenders(offenders: readonly Offender[]): void {
  const fileWidth = Math.max("FILE".length, ...offenders.map((item) => item.file.length));
  const specifierWidth = Math.max(
    "SPECIFIER".length,
    ...offenders.map((item) => item.specifier.length),
  );

  console.error(`\nBoundary check failed: ${offenders.length} violation(s).\n`);
  console.error(
    `${"FILE".padEnd(fileWidth)}  ${"LINE".padStart(4)}  ${"SPECIFIER".padEnd(specifierWidth)}  REASON`,
  );
  console.error(
    `${"-".repeat(fileWidth)}  ${"-".repeat(4)}  ${"-".repeat(specifierWidth)}  ${"-".repeat(6)}`,
  );

  for (const offender of offenders) {
    console.error(
      `${offender.file.padEnd(fileWidth)}  ${String(offender.line).padStart(4)}  ${offender.specifier.padEnd(specifierWidth)}  ${offender.reason}`,
    );
  }

  console.error(
    '\nRenderer/shared code may not import src/main/** or any specifier containing "opencode".',
  );
}

function main(): number {
  let options: CliOptions;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`error: ${error.message}\n`);
      printUsage();
      return 2;
    }
    throw error;
  }

  if (options.help) {
    printUsage();
    return 0;
  }

  const repoRoot = repoRootFromArgv();
  const mainRoot = resolve(repoRoot, "src/main");
  const files: string[] = [];
  const targetLabels: string[] = [];

  for (const target of options.targets) {
    const absoluteTarget = resolve(repoRoot, target);
    if (!existsSync(absoluteTarget)) {
      console.error(`Boundary check failed: target does not exist: ${target}`);
      return 2;
    }

    const before = files.length;
    collectFiles(absoluteTarget, files);
    targetLabels.push(displayPath(absoluteTarget, repoRoot));

    if (files.length === before) {
      console.error(`Boundary check failed: no supported source files found in ${target}`);
      return 2;
    }
  }

  const uniqueFiles = [...new Set(files)].sort();
  const offenders: Offender[] = [];

  for (const file of uniqueFiles) {
    for (const raw of readSpecifiers(file)) {
      const reason = classifyImport(raw.specifier, file, mainRoot);
      if (reason !== null) {
        offenders.push({
          file: displayPath(file, repoRoot),
          line: raw.line,
          specifier: raw.specifier,
          reason,
        });
      }
    }
  }

  if (offenders.length > 0) {
    offenders.sort(
      (left, right) =>
        left.file.localeCompare(right.file) ||
        left.line - right.line ||
        left.specifier.localeCompare(right.specifier),
    );
    printOffenders(offenders);
    return 1;
  }

  console.log(
    `Boundary check passed: ${uniqueFiles.length} file(s) scanned under ${targetLabels.join(", ")}.`,
  );
  console.log('No "opencode" imports. No relative imports into src/main.');
  return 0;
}

process.exitCode = main();
