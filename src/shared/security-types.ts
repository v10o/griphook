/** Contracts for the integrated ai-sast security scanner. */

export type SecuritySeverity = "critical" | "high" | "medium" | "low" | "info";
export type SecurityProvider = "ollama" | "openai";

export interface SecurityFinding {
  readonly rule_id: string;
  readonly title: string;
  readonly severity: SecuritySeverity;
  readonly confidence: number;
  readonly cwe: string;
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly explanation: string;
  readonly data_flow: string;
  readonly fix: string;
  readonly source: string;
  readonly verdict: string;
  readonly fingerprint: string;
  readonly code: readonly (readonly [number, string])[];
}

export interface SecurityTokenStats {
  readonly prompt?: number;
  readonly completion?: number;
  readonly total: number;
  readonly calls: number;
  readonly limit: number;
  readonly estimated?: number;
  readonly deferred?: number;
  readonly limit_reached?: boolean;
  readonly fraction_of_limit?: number;
  readonly triage_share?: number;
}

export interface SecurityScannedFile {
  readonly path: string;
  readonly language: string;
  readonly findings: number;
  readonly reviewed: boolean;
}

export interface SecurityStats {
  readonly model: string;
  readonly root?: string;
  readonly files: number;
  readonly files_with_findings?: number;
  readonly candidates: number;
  readonly reviewed: number;
  readonly seconds: number;
  readonly finished_at?: string;
  readonly hidden_in_tests?: number;
  readonly hidden_untriaged?: number;
  readonly focus?: string;
  /** Project-relative target when the scan was scoped to a directory or file. */
  readonly scope?: string;
  readonly tokens?: SecurityTokenStats;
  readonly scanned?: readonly SecurityScannedFile[];
}

export interface SecurityConfig {
  readonly provider: SecurityProvider;
  readonly base_url: string;
  readonly model: string;
  readonly num_ctx?: number;
  readonly workers?: number;
  /** Consent to use a non-local model/server. Source code leaves the machine. */
  readonly allow_remote?: boolean;
  readonly think?: boolean;
  readonly redact?: boolean;
  readonly triage?: boolean;
  readonly review?: boolean;
  readonly max_review_files?: number;
  readonly min_confidence?: number;
  readonly context_lines?: number;
  readonly use_semgrep?: boolean;
  readonly semgrep_config?: string;
  readonly include_false_positives?: boolean;
  readonly include_tests?: boolean;
  readonly include_untriaged?: boolean;
}

export interface SecurityScanOptions {
  readonly token_limit?: number;
  readonly focus?: string;
  readonly diff_base?: string | null;
  readonly include_tests?: boolean;
  readonly include_untriaged?: boolean;
  /** Project-relative file or directory to scan; empty scans the whole project. */
  readonly scope?: string;
}

export interface SecurityScanRequest {
  readonly path: string;
  readonly config: SecurityConfig;
  readonly options?: SecurityScanOptions;
}

export interface SecurityScanResult {
  readonly findings: readonly SecurityFinding[];
  readonly stats: SecurityStats;
  /** Stored report id, used by history and the report view. */
  readonly reportId?: string;
}

export interface SecurityHistoryEntry {
  readonly id: string;
  readonly at: number;
  readonly root: string;
  readonly model: string;
  readonly findings: number;
  readonly critical: number;
  readonly high: number;
  readonly files: number;
  readonly seconds: number;
  readonly stats: SecurityStats;
}

export interface SecurityStatus {
  readonly available: boolean;
  readonly binary: string | null;
  readonly version: string | null;
  /** Semgrep version, or null when it is not on PATH (plain-English rules cannot compile). */
  readonly semgrep: string | null;
  readonly error: string | null;
  readonly platform: string;
}

export type SecurityExportFormat = "md" | "json" | "sarif";

/** One plain-English rule and whether its Semgrep translation is ready. */
export interface SecurityRuleStatus {
  readonly title: string;
  readonly state: "ready" | "failed" | "pending";
  readonly error?: string;
}

export interface SecurityRulesFile {
  readonly file: string;
  readonly text: string;
  readonly generated: string;
  readonly status: readonly SecurityRuleStatus[];
}

/** Compilation failures are expected (missing Semgrep, model offline), so they return a value. */
export interface SecurityRulesCompileResult {
  readonly rules: SecurityRulesFile | null;
  readonly error: string | null;
}

export type SecurityEvent =
  | { readonly type: "status"; readonly message: string }
  | {
      readonly type: "progress";
      readonly stage: "triage" | "review";
      readonly done: number;
      readonly total: number;
    }
  | { readonly type: "tokens"; readonly tokens: SecurityTokenStats }
  | { readonly type: "finding"; readonly finding: SecurityFinding }
  | { readonly type: "review-queue"; readonly files: readonly string[]; readonly total: number }
  | { readonly type: "log"; readonly message: string }
  | {
      readonly type: "sidecar";
      readonly status: "started" | "exited" | "error";
      readonly message?: string;
    }
  | { readonly type: "interrupted"; readonly message: string };

export const SECURITY_CHANNELS = {
  status: "security:status",
  check: "security:check",
  scan: "security:scan",
  cancel: "security:cancel",
  history: "security:history",
  readReport: "security:read-report",
  export: "security:export",
  serveReport: "security:serve-report",
  models: "security:models",
  rulesRead: "security:rules-read",
  rulesWrite: "security:rules-write",
  rulesInit: "security:rules-init",
  rulesCompile: "security:rules-compile",
  event: "security:event",
} as const;

export interface SecurityApi {
  status(): Promise<SecurityStatus>;
  check(config: SecurityConfig): Promise<{ readonly status: string }>;
  scan(request: SecurityScanRequest): Promise<SecurityScanResult>;
  cancel(): Promise<void>;
  history(): Promise<readonly SecurityHistoryEntry[]>;
  readReport(id: string): Promise<SecurityScanResult | null>;
  export(
    format: SecurityExportFormat,
    findings: readonly SecurityFinding[],
    stats: SecurityStats,
  ): Promise<string>;
  /** Serve a stored report on localhost and return its URL for the embedded browser. */
  serveReport(id: string): Promise<string>;
  /** Model names the configured server reports. Only local servers without consent. */
  models(
    provider: SecurityProvider,
    baseUrl: string,
    allowRemote: boolean,
  ): Promise<readonly string[]>;
  /** Read a project's plain-English rules file and its translation status. */
  rulesRead(file: string): Promise<SecurityRulesFile>;
  rulesWrite(file: string, text: string): Promise<SecurityRulesFile>;
  /** Create the rules file from ai-sast's template; fails when it already exists. */
  rulesInit(file: string): Promise<SecurityRulesFile>;
  /** Translate the rules to Semgrep YAML (needs the model and Semgrep). */
  rulesCompile(file: string, config: SecurityConfig): Promise<SecurityRulesCompileResult>;
  onEvent(listener: (event: SecurityEvent) => void): () => void;
}
