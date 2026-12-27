import type { EngineContextUsage } from "../shared/engine-types";
import { formatTokens } from "./usage";

/**
 * How full the model's context window is. The engine reports both an estimate
 * for the next turn and, once a provider answers, the tokens it measured for
 * the last one; the meter shows the measured figure when there is one.
 */

export const CONTEXT_SEGMENTS = 10;
export const CONTEXT_WARN_RATIO = 0.8;

export interface ContextMeter {
  readonly tokens: number;
  readonly limit: number;
  readonly label: string;
  readonly share: string | null;
  readonly filled: number;
  readonly nearLimit: boolean;
  readonly available: boolean;
}

export function contextTokens(usage: EngineContextUsage): number {
  return usage.measured > 0 ? usage.measured : usage.estimatedTotal;
}

export function contextMeter(usage: EngineContextUsage): ContextMeter {
  const tokens = Math.max(0, contextTokens(usage));
  if (usage.limit <= 0) {
    return {
      tokens,
      limit: 0,
      label: `${formatTokens(tokens)} tokens · window unknown`,
      share: null,
      filled: 0,
      nearLimit: false,
      available: false,
    };
  }

  const ratio = tokens / usage.limit;
  const percent = Math.round(ratio * 100);
  return {
    tokens,
    limit: usage.limit,
    label: `${formatTokens(tokens)} of ${formatTokens(usage.limit)}`,
    share: `${String(percent)}%`,
    filled: Math.min(CONTEXT_SEGMENTS, Math.max(0, Math.ceil(ratio * CONTEXT_SEGMENTS))),
    nearLimit: ratio >= CONTEXT_WARN_RATIO,
    available: true,
  };
}
