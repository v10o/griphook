import { Show, createSignal, onCleanup, onMount } from "solid-js";
import type { JSX } from "solid-js";
import type { PermissionReply, PermissionRequestEvent } from "../../shared/engine-types";
import { matchesDisabled, trapTabKey } from "../focus";
import { permissionFacts } from "../permission-context";

export interface PermissionDialogProps {
  readonly permission: PermissionRequestEvent;
  readonly directory: string | undefined;
  /** "step 2 of 5" when the agent's plan is known. */
  readonly stepLabel: string | null;
  readonly onReply: (reply: PermissionReply, message?: string) => void;
}

export function PermissionDialog(props: PermissionDialogProps): JSX.Element {
  const facts = (): ReturnType<typeof permissionFacts> =>
    permissionFacts(props.permission, props.directory);
  const [rejecting, setRejecting] = createSignal(false);
  const [reason, setReason] = createSignal("");
  let panel: HTMLDivElement | undefined;
  let primaryAction: HTMLButtonElement | undefined;
  let reasonField: HTMLTextAreaElement | undefined;
  let restoreTarget: HTMLElement | null = null;

  onMount(() => {
    restoreTarget =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    primaryAction?.focus();
  });

  onCleanup(() => {
    const target = restoreTarget;
    restoreTarget = null;
    if (
      target !== null &&
      target !== document.body &&
      target.isConnected &&
      !matchesDisabled(target)
    ) {
      target.focus();
      return;
    }
    // The element that opened the dialog is gone or disabled (a send disables
    // the composer): fall back to the composer so the keyboard keeps working.
    document.querySelector<HTMLElement>(".composer textarea")?.focus();
  });

  function openReject(): void {
    setRejecting(true);
    queueMicrotask(() => reasonField?.focus());
  }

  function reject(withReason: boolean): void {
    const message = withReason ? reason().trim() : "";
    props.onReply("reject", message.length === 0 ? undefined : message);
  }

  return (
    <div
      class="modal-scrim"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          reject(false);
        }
      }}
    >
      <div
        class="permission-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="permission-title"
        aria-describedby="permission-description"
        ref={(element) => {
          panel = element;
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            reject(rejecting() && reason().trim().length > 0);
            return;
          }
          if (event.key === "Tab") {
            trapTabKey(event, panel);
          }
        }}
      >
        <div class="permission-modal-head">
          <div class="permission-eyebrow">
            <span class="dot dot-warn" aria-hidden="true" />
            Waiting for you
            <Show when={props.stepLabel}>
              {(label) => <span class="permission-step"> · {label()}</span>}
            </Show>
          </div>
          <h2 id="permission-title">Permission requested</h2>
          <p id="permission-description">
            {props.permission.description ?? "The agent is paused and waiting for your decision."}
          </p>
        </div>
        <div class="permission-modal-body">
          <div class="permission-command">
            <span class="prompt-sign">$ </span>
            {facts().command}
          </div>
          <dl class="permission-kv">
            <Show when={props.directory}>
              {(path) => (
                <>
                  <dt>Directory</dt>
                  <dd class="mono">{path()}</dd>
                </>
              )}
            </Show>
            <dt>Reads</dt>
            <dd class="mono">
              {facts().reads.length === 0 ? "No files" : facts().reads.join(", ")}
            </dd>
            <dt>Network</dt>
            <dd>{facts().network}</dd>
            <Show when={props.permission.description}>
              {(why) => (
                <>
                  <dt>Why</dt>
                  <dd class="plain">{why()}</dd>
                </>
              )}
            </Show>
          </dl>
          <Show when={facts().risk}>
            {(note) => (
              <p class="permission-risk">
                <span class="dot dot-warn" aria-hidden="true" />
                {note()}
              </p>
            )}
          </Show>
        </div>
        <p class="permission-scope">
          <Show
            when={facts().save.length > 0}
            fallback={
              <>
                Once allows this request only. Always saves a rule for{" "}
                <code>{props.permission.permission}</code> in this project; revoke it in Settings →
                Permissions.
              </>
            }
          >
            Always allow saves <code>{facts().save.join(", ")}</code> in this project; revoke it in
            Settings → Permissions.
          </Show>
        </p>
        <Show
          when={rejecting()}
          fallback={
            <div class="permission-modal-foot">
              <button
                class="button button-small button-danger"
                type="button"
                onClick={() => openReject()}
              >
                Reject <span class="kbd">Esc</span>
              </button>
              <span class="spacer" />
              <button
                class="button button-small"
                type="button"
                onClick={() => props.onReply("always")}
              >
                Always allow
              </button>
              <button
                class="button button-small button-primary"
                type="button"
                ref={(element) => {
                  primaryAction = element;
                }}
                onClick={() => props.onReply("once")}
              >
                Allow once <span class="kbd">Enter</span>
              </button>
            </div>
          }
        >
          <div class="permission-reject">
            <label class="permission-reject-label" for="permission-reason">
              Reject reason (optional) — it goes to the agent so it can try another approach.
            </label>
            <textarea
              id="permission-reason"
              class="permission-reason"
              rows={2}
              value={reason()}
              ref={(element) => {
                reasonField = element;
              }}
              onInput={(event) => setReason(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
                  event.preventDefault();
                  reject(true);
                }
              }}
            />
            <div class="permission-modal-foot">
              <button
                class="button button-small button-quiet"
                type="button"
                onClick={() => {
                  setRejecting(false);
                  primaryAction?.focus();
                }}
              >
                Cancel
              </button>
              <span class="spacer" />
              <button
                class="button button-small button-quiet"
                type="button"
                onClick={() => reject(false)}
              >
                Reject without reason
              </button>
              <button
                class="button button-small button-danger"
                type="button"
                disabled={reason().trim().length === 0}
                onClick={() => reject(true)}
              >
                Reject with reason <span class="kbd">Enter</span>
              </button>
            </div>
          </div>
        </Show>
      </div>
    </div>
  );
}
