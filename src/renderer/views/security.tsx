import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import type { JSX } from "solid-js";
import type {
  SecurityExportFormat,
  SecurityFinding,
  SecuritySeverity,
} from "../../shared/security-types";
import { HookMark } from "../components/hook-mark";
import { securityConsentRequired } from "../../shared/security-policy";
import { isCloudModel, isLocalServer } from "../security-config";
import type { AppStore } from "../store/app-store";
import { formatTokens } from "../usage";

export interface SecurityViewProps {
  readonly store: AppStore;
}

const SEVERITIES: readonly SecuritySeverity[] = ["critical", "high", "medium", "low", "info"];
const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

function severityClass(severity: SecuritySeverity): string {
  return `security-severity is-${severity}`;
}

function timeLabel(at: number): string {
  return new Date(at).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function SecurityView(props: SecurityViewProps): JSX.Element {
  const store = props.store;
  const [filter, setFilter] = createSignal<SecuritySeverity | "all">("all");
  const [rulesDraft, setRulesDraft] = createSignal("");

  createEffect(() => {
    const rules = store.securityRules();
    if (rules !== null) {
      setRulesDraft(rules.text);
    }
  });

  const config = (): ReturnType<AppStore["securityConfig"]> => store.securityConfig();
  const findings = (): readonly SecurityFinding[] => store.securityFindings();
  const scanning = (): boolean => store.securityScanning();
  const status = () => store.securityStatus();
  const project = () => store.currentProject();

  const sorted = createMemo(() =>
    [...findings()].sort(
      (left, right) =>
        SEVERITY_RANK[right.severity] - SEVERITY_RANK[left.severity] ||
        right.confidence - left.confidence ||
        left.file.localeCompare(right.file) ||
        left.start_line - right.start_line,
    ),
  );
  const counts = createMemo(() => {
    const result = new Map<SecuritySeverity, number>();
    for (const severity of SEVERITIES) {
      result.set(severity, findings().filter((finding) => finding.severity === severity).length);
    }
    return result;
  });
  const visibleFindings = createMemo(() =>
    filter() === "all"
      ? sorted()
      : sorted().filter((finding) => finding.severity === filter()),
  );
  const selected = createMemo(
    () => findings().find((finding) => finding.fingerprint === store.securitySelected()) ?? null,
  );
  const progress = createMemo(() => {
    const current = store.securityProgress();
    if (current === null || current.total <= 0) {
      return 0;
    }
    return Math.min(100, Math.round((current.done / current.total) * 100));
  });
  const cloudConsent = createMemo(
    () =>
      isCloudModel(config().model) ||
      !isLocalServer(config().base_url) ||
      config().allow_remote === true,
  );
  const consentBlocked = createMemo(() => securityConsentRequired(config()));
  const scanDisabled = createMemo(
    () =>
      scanning() ||
      status()?.available !== true ||
      project() === null ||
      consentBlocked(),
  );
  const modelOptions = createMemo(() => {
    const options = new Set<string>(store.securityModels());
    for (const model of store.models()) {
      if (!model.enabled) {
        continue;
      }
      const separator = model.id.indexOf("/");
      if (separator > 0) {
        const provider = model.id.slice(0, separator);
        const name = model.id.slice(separator + 1);
        if (provider === "ollama" || config().provider === "openai") {
          options.add(provider === "ollama" ? name : model.id);
        }
      } else {
        options.add(model.id);
      }
    }
    return [...options].sort((left, right) => left.localeCompare(right));
  });
  const ruleCounts = createMemo(() => {
    const rules = store.securityRules()?.status ?? [];
    return {
      total: rules.length,
      ready: rules.filter((rule) => rule.state === "ready").length,
      pending: rules.filter((rule) => rule.state === "pending").length,
      failed: rules.filter((rule) => rule.state === "failed").length,
    };
  });
  const log = (): readonly string[] => store.securityLog();
  const history = () => store.securityHistory();
  const stageLabel = (): string => {
    const current = store.securityProgress();
    if (current === null) {
      return "Starting";
    }
    if (current.stage === "triage") {
      return `Triaging rule hits · ${String(current.done)} / ${String(current.total)}`;
    }
    return `Reviewing files · ${String(current.done)} / ${String(current.total)}`;
  };
  const tokenSummary = (): string => {
    const tokens = store.securityTokens();
    if (tokens === null) {
      return "";
    }
    const limit = tokens.limit > 0 ? ` / ${formatTokens(tokens.limit)}` : "";
    return `${formatTokens(tokens.total)}${limit} tokens`;
  };

  const changeProvider = (provider: "ollama" | "openai"): void => {
    store.updateSecurityConfig({
      provider,
      base_url:
        provider === "ollama" ? "http://localhost:11434" : "http://localhost:8080/v1",
      allow_remote: false,
    });
  };

  const exportReport = (format: SecurityExportFormat): void => {
    void store.exportSecurity(format);
  };

  const copyFix = (finding: SecurityFinding): void => {
    void navigator.clipboard.writeText(finding.fix).catch(() => undefined);
  };

  return (
    <div class="security">
      <header class="security-head">
        <div class="security-head-title">
          <HookMark size={22} spinning={scanning()} />
          <div>
            <h1>Security</h1>
            <p class="muted">
              {project() === null
                ? "Open a project to scan."
                : `${project()?.name ?? ""} · ${project()?.path ?? ""}`}
            </p>
          </div>
        </div>
        <div class="security-head-actions">
          <Show when={status()?.available === true}>
            <button
              class="button button-small button-quiet"
              type="button"
              disabled={store.securityChecking() || scanning() || consentBlocked()}
              onClick={() => void store.checkSecurityModel()}
            >
              {store.securityChecking() ? "Testing…" : "Test model"}
            </button>
          </Show>
          <Show
            when={scanning()}
            fallback={
              <button
                class="button button-small button-primary"
                type="button"
                disabled={scanDisabled()}
                onClick={() => void store.startSecurityScan()}
              >
                {store.securityScope().trim().length > 0 ? "Scan scope" : "Scan project"}
              </button>
            }
          >
            <button
              class="button button-small button-danger"
              type="button"
              disabled={store.securityCancelling()}
              onClick={() => void store.cancelSecurityScan()}
            >
              {store.securityCancelling() ? "Cancelling…" : "Cancel scan"}
            </button>
          </Show>
          <button class="button button-small button-quiet" type="button" onClick={() => store.closeSecurity()}>
            Close
          </button>
        </div>
      </header>

      <Show when={store.securityError()}>
        {(message) => (
          <div class="notice notice-error security-notice" role="alert">
            <p>{message()}</p>
            <button
              class="button button-small button-quiet"
              type="button"
              onClick={() => store.dismissError()}
            >
              Dismiss
            </button>
          </div>
        )}
      </Show>
      <Show when={store.securityNotice()}>
        {(message) => <p class="security-notice is-ok">{message()}</p>}
      </Show>

      <Show when={store.securityReportUrl()}>
        {(url) => (
          <section class="security-report">
            <div class="security-report-bar">
              <div>
                <h2>Full report</h2>
                <p class="muted">Served on this machine from the saved scan.</p>
              </div>
              <button
                class="button button-small button-quiet"
                type="button"
                onClick={() => store.closeSecurityReport()}
              >
                Back to findings
              </button>
            </div>
            <iframe class="security-report-frame" src={url()} title="Security report" />
          </section>
        )}
      </Show>

      <Show when={store.securityReportUrl() === null}>
        <div class="security-body">
        <aside class="security-side">
          <section class="security-card">
            <div class="security-card-head">
              <h2>Scanner</h2>
              <Show when={status()?.available === true}>
                <span class="security-ok-dot" aria-hidden="true" />
              </Show>
            </div>
            <Show
              when={status() !== null && status()?.available === true}
              fallback={
                <div class="security-setup">
                  <p>
                    {status() === null
                      ? "Checking for ai-sast…"
                      : status()?.error ?? "The security scanner is not available."}
                  </p>
                  <pre class="security-command">uv tool install --editable /path/to/ai-sast</pre>
                  <p class="muted">
                    Griphook uses the installed ai-sast command. Set <span class="mono">AI_SAST_BIN</span>{" "}
                    to its path if it is not on PATH, then restart.
                  </p>
                  <Show when={status()?.binary}>
                    {(binary) => <p class="security-binary mono">{binary()}</p>}
                  </Show>
                </div>
              }
            >
              <p class="security-binary mono">
                {status()?.version} · {status()?.binary}
              </p>
              <p
                class={`security-binary mono${status()?.semgrep === null ? " is-missing" : ""}`}
                title={
                  status()?.semgrep === null
                    ? "Plain-English rules need Semgrep to compile. Install it with: uv tool install semgrep"
                    : undefined
                }
              >
                {status()?.semgrep === null
                  ? "Semgrep missing · rules can't compile"
                  : `Semgrep ${status()?.semgrep ?? ""}`}
              </p>
              <label class="security-field">
                <span>Provider</span>
                <select
                  class="security-input"
                  value={config().provider}
                  onChange={(event) =>
                    changeProvider(event.currentTarget.value === "openai" ? "openai" : "ollama")
                  }
                >
                  <option value="ollama">Ollama (local)</option>
                  <option value="openai">OpenAI-compatible server</option>
                </select>
              </label>
              <label class="security-field">
                <span>Model</span>
                <input
                  class="security-input"
                  list="security-model-options"
                  value={config().model}
                  onInput={(event) =>
                    store.updateSecurityConfig({
                      model: event.currentTarget.value,
                      allow_remote: false,
                    })
                  }
                />
                <datalist id="security-model-options">
                  <For each={modelOptions()}>{(name) => <option value={name} />}</For>
                </datalist>
                <div class="security-model-meta">
                  <span class="muted">
                    {store.securityModelsLoading()
                      ? "Reading models…"
                      : `${String(modelOptions().length)} available`}
                  </span>
                  <button
                    class="security-link"
                    type="button"
                    onClick={() => void store.loadSecurityModels()}
                  >
                    Refresh
                  </button>
                </div>
                <Show when={store.securityModelsError()}>
                  {(message) => <p class="security-field-hint is-error">{message()}</p>}
                </Show>
              </label>
              <label class="security-field">
                <span>Server URL</span>
                <input
                  class="security-input mono"
                  value={config().base_url}
                  onInput={(event) =>
                    store.updateSecurityConfig({
                      base_url: event.currentTarget.value,
                      allow_remote: false,
                    })
                  }
                />
              </label>
              <Show when={cloudConsent()}>
                <label class="security-consent">
                  <input
                    type="checkbox"
                    checked={config().allow_remote === true}
                    onChange={(event) =>
                      store.updateSecurityConfig({ allow_remote: event.currentTarget.checked })
                    }
                  />
                  <span>
                    Allow this scan to send source code to{" "}
                    <b>{config().model.length > 0 ? config().model : "this model"}</b> at{" "}
                    <span class="mono">{config().base_url}</span>. The code leaves this machine.
                  </span>
                </label>
              </Show>
              <label class="security-field">
                <span>Only scan (optional)</span>
                <input
                  class="security-input mono"
                  placeholder="e.g. src/api or src/config.ts"
                  value={store.securityScope()}
                  onInput={(event) => store.setSecurityScope(event.currentTarget.value)}
                />
                <p class="security-field-hint">
                  Relative to the project. A file scans its folder, then keeps only that file's
                  findings.
                </p>
              </label>
              <div class="security-field-row">
                <label class="security-field">
                  <span>Focus (optional)</span>
                  <input
                    class="security-input"
                    placeholder="e.g. SSRF and missing authorization"
                    value={store.securityFocus()}
                    onInput={(event) => store.setSecurityFocus(event.currentTarget.value)}
                  />
                </label>
              </div>
              <label class="security-field">
                <span>Changed in commits since (optional git ref)</span>
                <input
                  class="security-input mono"
                  placeholder="e.g. origin/main — empty scans everything"
                  value={store.securityDiffBase()}
                  onInput={(event) => store.setSecurityDiffBase(event.currentTarget.value)}
                />
                <p class="security-field-hint">
                  Only report findings on lines added since this ref. Uncommitted changes are not
                  included.
                </p>
              </label>
              <div class="security-field-row">
                <label class="security-field">
                  <span>Token limit</span>
                  <input
                    class="security-input"
                    type="number"
                    min="0"
                    placeholder="1,000,000"
                    value={store.securityTokenLimit() ?? ""}
                    onInput={(event) => {
                      const value = event.currentTarget.value.trim();
                      store.setSecurityTokenLimit(value.length === 0 ? null : Number(value));
                    }}
                  />
                </label>
                <label class="security-check">
                  <input
                    type="checkbox"
                    checked={config().include_tests === true}
                    onChange={(event) =>
                      store.updateSecurityConfig({ include_tests: event.currentTarget.checked })
                    }
                  />
                  <span>Include test code</span>
                </label>
              </div>
            </Show>
          </section>

          <section class="security-card">
            <div class="security-card-head">
              <h2>Project rules</h2>
              <Show when={store.securityRules() !== null}>
                <span class="security-running mono">{String(ruleCounts().total)}</span>
              </Show>
            </div>
            <Show
              when={project() !== null}
              fallback={<p class="muted">Open a project to add rules.</p>}
            >
              <Show
                when={store.securityRulesOpen()}
                fallback={
                  <Show
                    when={store.securityRules() !== null}
                    fallback={
                      <div class="security-rules-empty">
                        <p class="muted">
                          Add project-specific checks in plain English; ai-sast turns them into
                          Semgrep rules.
                        </p>
                        <button
                          class="button button-small"
                          type="button"
                          disabled={
                            store.securityRulesBusy() !== null || status()?.available !== true
                          }
                          onClick={() => void store.createSecurityRules()}
                        >
                          {store.securityRulesBusy() === "initializing"
                            ? "Creating…"
                            : "Create rules file"}
                        </button>
                      </div>
                    }
                  >
                    <p class="security-rules-summary">
                      {String(ruleCounts().ready)} ready · {String(ruleCounts().pending)} pending ·{" "}
                      {String(ruleCounts().failed)} failed
                    </p>
                    <Show when={store.securityRules()?.file}>
                      {(file) => <p class="security-binary mono">{file()}</p>}
                    </Show>
                    <div class="security-rules-actions">
                      <button
                        class="button button-small"
                        type="button"
                        onClick={() => store.openSecurityRules()}
                      >
                        Edit rules
                      </button>
                      <button
                        class="button button-small button-quiet"
                        type="button"
                        disabled={store.securityRulesBusy() !== null || status()?.semgrep === null}
                        onClick={() => void store.compileSecurityRules()}
                      >
                        {store.securityRulesBusy() === "compiling" ? "Compiling…" : "Compile"}
                      </button>
                    </div>
                    <p class="security-rules-hint muted">
                      Scans use this file automatically.{" "}
                      {status()?.semgrep === null
                        ? "Compile needs Semgrep: uv tool install semgrep."
                        : "Compile needs the model server and Semgrep."}
                    </p>
                  </Show>
                }
              >
                <div class="security-rules-editor">
                  <textarea
                    class="security-rules-text"
                    rows="12"
                    spellcheck={false}
                    value={rulesDraft()}
                    onInput={(event) => setRulesDraft(event.currentTarget.value)}
                  />
                  <Show when={(store.securityRules()?.status.length ?? 0) > 0}>
                    <ul class="security-rules-status">
                      <For each={store.securityRules()?.status ?? []}>
                        {(rule) => (
                          <li class={`is-${rule.state}`}>
                            <span>{rule.title}</span>
                            <span class="mono">{rule.state}</span>
                            <Show when={rule.error}>
                              {(error) => <span class="security-rule-error">{error()}</span>}
                            </Show>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                  <Show when={store.securityRulesBusy() === "compiling"}>
                    <p class="security-rules-hint muted">
                      Compiling with the model… progress appears in the log below.
                    </p>
                  </Show>
                  <div class="security-rules-actions">
                    <button
                      class="button button-small button-primary"
                      type="button"
                      disabled={store.securityRulesBusy() !== null}
                      onClick={() => void store.saveSecurityRules(rulesDraft())}
                    >
                      {store.securityRulesBusy() === "saving" ? "Saving…" : "Save"}
                    </button>
                    <button
                      class="button button-small"
                      type="button"
                      disabled={
                        store.securityRulesBusy() !== null ||
                        store.securityRules() === null ||
                        status()?.semgrep === null
                      }
                      onClick={() => void store.compileSecurityRules()}
                    >
                      {store.securityRulesBusy() === "compiling" ? "Compiling…" : "Compile"}
                    </button>
                    <button
                      class="button button-small button-quiet"
                      type="button"
                      onClick={() => store.closeSecurityRules()}
                    >
                      Done
                    </button>
                  </div>
                  <p class="security-rules-hint muted">
                    {status()?.semgrep === null
                      ? "Compile needs Semgrep: uv tool install semgrep."
                      : "Compile needs the model server and Semgrep."}
                  </p>
                </div>
              </Show>
            </Show>
          </section>

          <section class="security-card">
            <div class="security-card-head">
              <h2>{scanning() ? stageLabel() : "Last scan"}</h2>
              <Show when={scanning()}>
                <span class="security-running mono">{String(progress())}%</span>
              </Show>
            </div>
            <Show when={scanning()}>
              <div
                class="security-progress"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress()}
              >
                <span class="security-progress-fill" style={{ width: `${String(progress())}%` }} />
              </div>
              <p class="security-tokens mono">{tokenSummary()}</p>
              <Show when={store.securityTokens()?.limit_reached === true}>
                <p class="security-warning">
                  Token limit reached; the rest of the scan was skipped.
                </p>
              </Show>
              <div class="security-log mono">
                <For each={log().slice(-10)}>{(line) => <p>{line}</p>}</For>
              </div>
            </Show>
            <Show when={!scanning() && store.securityStats()}>
              {(stats) => (
                <div class="security-stats">
                  <p>
                    <strong>{findings().length}</strong> findings ·{" "}
                    {String(stats().files)} files scanned ·{" "}
                    {String(stats().files_with_findings ?? 0)} with findings
                  </p>
                  <p class="muted">
                    {String(stats().candidates)} rule hits · {String(stats().reviewed)} files reviewed ·{" "}
                    {String(Math.round(stats().seconds))}s · {stats().model}
                  </p>
                  <Show when={stats().scope}>
                    {(scope) => <p class="security-scope mono">scope: {scope()}</p>}
                  </Show>
                  <Show when={stats().tokens}>
                    {(tokens) => (
                      <p class="security-tokens mono">
                        {formatTokens(tokens().total)}
                        {tokens().limit > 0 ? ` / ${formatTokens(tokens().limit)}` : ""} tokens
                        {tokens().limit_reached === true ? " · limit reached" : ""}
                      </p>
                    )}
                  </Show>
                  <Show when={(stats().scanned?.length ?? 0) > 0}>
                    <details class="security-files">
                      <summary>
                        Files scanned · {String(stats().scanned?.length ?? 0)}
                      </summary>
                      <ul>
                        <For each={stats().scanned ?? []}>
                          {(file) => (
                            <li>
                              <span class="mono">{file.path}</span>
                              <span class="muted">
                                {file.findings > 0
                                  ? `${String(file.findings)} findings`
                                  : file.reviewed
                                    ? "reviewed"
                                    : "clean"}
                              </span>
                            </li>
                          )}
                        </For>
                      </ul>
                      <p class="security-files-note muted">
                        Only supported source files that git does not ignore are scanned.
                      </p>
                    </details>
                  </Show>
                  <div class="security-export">
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => exportReport("md")}
                    >
                      Export Markdown
                    </button>
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => exportReport("json")}
                    >
                      JSON
                    </button>
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => exportReport("sarif")}
                    >
                      SARIF
                    </button>
                    <Show when={store.securityReportId() !== null}>
                      <button
                        class="button button-small button-quiet"
                        type="button"
                        onClick={() => void store.openSecurityReport()}
                      >
                        Full report
                      </button>
                    </Show>
                  </div>
                </div>
              )}
            </Show>
            <Show when={!scanning() && store.securityStats() === null}>
              <p class="muted security-empty-small">
                Nothing scanned yet. Choose a model and scan this project.
              </p>
            </Show>
          </section>

          <Show when={history().length > 0}>
            <section class="security-card">
              <div class="security-card-head">
                <h2>History</h2>
              </div>
              <div class="security-history">
                <For each={history().slice(0, 6)}>
                  {(entry) => (
                    <button
                      class="security-history-row"
                      type="button"
                      onClick={() => void store.loadSecurityReport(entry.id)}
                    >
                      <span class="security-history-when">{timeLabel(entry.at)}</span>
                      <span class="security-history-count">
                        {entry.findings} finding{entry.findings === 1 ? "" : "s"}
                      </span>
                      <span class="security-history-model mono">{entry.model}</span>
                    </button>
                  )}
                </For>
              </div>
            </section>
          </Show>
        </aside>

        <section class="security-main">
          <section class="security-findings">
            <div class="security-findings-head">
              <h2>
                Findings <span class="muted">· {findings().length}</span>
              </h2>
              <div class="security-filters">
                <button
                  class="security-filter"
                  classList={{ "is-on": filter() === "all" }}
                  type="button"
                  onClick={() => setFilter("all")}
                >
                  All
                </button>
                <For each={SEVERITIES}>
                  {(severity) => (
                    <Show when={(counts().get(severity) ?? 0) > 0}>
                      <button
                        class={`security-filter is-${severity}`}
                        classList={{ "is-on": filter() === severity }}
                        type="button"
                        onClick={() => setFilter(severity)}
                      >
                        {severity} {counts().get(severity)}
                      </button>
                    </Show>
                  )}
                </For>
              </div>
            </div>
            <Show
              when={visibleFindings().length > 0}
              fallback={
                <div class="security-empty">
                  <HookMark size={34} spinning={scanning()} />
                  <p class="muted">
                    {scanning()
                      ? "The scanner is working. Findings appear here as they are confirmed."
                      : findings().length > 0
                        ? "No findings match this filter."
                        : "No findings yet. Scan this project to look for vulnerabilities."}
                  </p>
                </div>
              }
            >
              <div class="security-finding-list">
                <For each={visibleFindings()}>
                  {(finding) => (
                    <button
                      class="security-finding-row"
                      classList={{ "is-selected": finding.fingerprint === store.securitySelected() }}
                      type="button"
                      onClick={() => store.selectSecurityFinding(finding.fingerprint)}
                    >
                      <span class={severityClass(finding.severity)}>{finding.severity}</span>
                      <span class="security-finding-title">{finding.title}</span>
                      <span class="security-finding-meta mono">
                        {finding.file}:{String(finding.start_line)}
                        {finding.cwe.length > 0 ? ` · ${finding.cwe}` : ""} ·{" "}
                        {Math.round(finding.confidence * 100)}%
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </section>

          <Show
            when={selected()}
            fallback={
              <section class="security-detail security-detail-empty">
                <p class="muted">
                  Select a finding to see why it matters, where the data flows, and how to fix it.
                </p>
              </section>
            }
          >
            {(finding) => (
              <section class="security-detail">
                <header class="security-detail-head">
                  <span class={severityClass(finding().severity)}>{finding().severity}</span>
                  <h2>{finding().title}</h2>
                  <p class="security-detail-meta mono">
                    {finding().file}:{String(finding().start_line)}
                    {finding().end_line !== finding().start_line
                      ? `–${String(finding().end_line)}`
                      : ""}
                    {finding().cwe.length > 0 ? ` · ${finding().cwe}` : ""} ·{" "}
                    {Math.round(finding().confidence * 100)}% confidence · {finding().source}
                  </p>
                </header>
                <div class="security-detail-actions">
                  <button
                    class="button button-small button-primary"
                    type="button"
                    onClick={() => void store.fixSecurityFinding(finding())}
                  >
                    Fix in chat
                  </button>
                  <button
                    class="button button-small button-quiet"
                    type="button"
                    disabled={scanDisabled()}
                    title="Scan this file again to check whether the fix removed the finding"
                    onClick={() => void store.rescanSecurityFinding(finding())}
                  >
                    Rescan
                  </button>
                  <button
                    class="button button-small"
                    type="button"
                    onClick={() =>
                      void store.openFileInEditor(finding().file).catch(() => undefined)
                    }
                  >
                    Open file
                  </button>
                  <Show when={finding().fix.length > 0}>
                    <button
                      class="button button-small"
                      type="button"
                      onClick={() => copyFix(finding())}
                    >
                      Copy fix
                    </button>
                  </Show>
                </div>
                <Show when={finding().explanation.length > 0}>
                  <h3 class="security-detail-label">Why it matters</h3>
                  <p class="security-detail-text">{finding().explanation}</p>
                </Show>
                <Show when={finding().data_flow.length > 0}>
                  <h3 class="security-detail-label">Data flow</h3>
                  <p class="security-detail-text">{finding().data_flow}</p>
                </Show>
                <Show when={finding().fix.length > 0}>
                  <h3 class="security-detail-label">Suggested fix</h3>
                  <p class="security-detail-text">{finding().fix}</p>
                </Show>
                <Show when={finding().code.length > 0}>
                  <h3 class="security-detail-label">Code</h3>
                  <pre class="security-code mono">
                    <For each={finding().code}>
                      {([line, text]) => (
                        <span
                          class="security-code-line"
                          classList={{
                            "is-hit":
                              line >= finding().start_line && line <= finding().end_line,
                          }}
                        >
                          <span class="security-code-number">{String(line)}</span>
                          {text}
                          {"\n"}
                        </span>
                      )}
                    </For>
                  </pre>
                </Show>
              </section>
            )}
          </Show>
        </section>
        </div>
      </Show>
    </div>
  );
}
