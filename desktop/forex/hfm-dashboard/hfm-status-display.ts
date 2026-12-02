/**
 * R2-UI-1 — distinguishable HFM status labels for Charts / dashboard panes.
 * Terminal ≠ agent auth ≠ browser admin token ≠ quote feed ≠ market-data readiness.
 * Never paint "Not authenticated" for a missing field, an SSE reconnect, or a
 * torn snapshot read. Those are Reconnecting / Auth unknown.
 */
import type { HfmConnectionState, HfmFreshness, HfmSseStatus } from "./types";

/** How long a confirmed agent session survives an unconfirmed poll gap. */
export const HFM_AGENT_AUTH_HOLD_MS = 30_000;

export type HfmAgentAuthObservation = "confirmed" | "unconfirmed" | "omitted";

export type HfmStatusTone = "ok" | "warn" | "bad" | "neutral";

export interface HfmStatusLabel {
  text: string;
  tone: HfmStatusTone;
}

export function labelTerminalProcess(terminalRunning: boolean | null): HfmStatusLabel {
  if (terminalRunning === true) return { text: "Online", tone: "ok" };
  if (terminalRunning === false) return { text: "Offline", tone: "bad" };
  return { text: "Unknown", tone: "warn" };
}

/**
 * Classify an SSE data object before it touches agent-auth state.
 * Browser admin-token failures never arrive here; they are sseStatus only.
 */
export function classifyHfmAgentAuthEvent(data: Record<string, unknown>): {
  incoming: boolean | null | undefined;
  observation: HfmAgentAuthObservation;
} {
  if (data.authObservation === "unconfirmed") {
    return { incoming: null, observation: "unconfirmed" };
  }
  if (data.authObservation === "confirmed") {
    if (data.authenticated === true) return { incoming: true, observation: "confirmed" };
    if (data.authenticated === false) return { incoming: false, observation: "confirmed" };
    return { incoming: null, observation: "unconfirmed" };
  }
  if (!Object.prototype.hasOwnProperty.call(data, "authenticated")) {
    return { incoming: undefined, observation: "omitted" };
  }
  if (data.authenticated === true) return { incoming: true, observation: "confirmed" };
  if (data.authenticated === false) return { incoming: false, observation: "confirmed" };
  return { incoming: null, observation: "unconfirmed" };
}

/**
 * Apply one auth observation.
 * Confirmed true/false replace the previous value.
 * Unconfirmed (torn snapshot, poll gap) holds a recent true, then drops to
 * unknown. It never invents false. A confirmed false stays until a confirmed true.
 */
export function applyHfmAgentAuthUpdate(input: {
  previous: boolean | null;
  confirmedAtMs: number | null;
  incoming: boolean | null | undefined;
  observation: HfmAgentAuthObservation;
  nowMs: number;
  holdMs?: number;
}): { authenticated: boolean | null; confirmedAtMs: number | null } {
  const holdMs = input.holdMs ?? HFM_AGENT_AUTH_HOLD_MS;
  if (input.observation === "omitted") {
    return { authenticated: input.previous, confirmedAtMs: input.confirmedAtMs };
  }
  if (input.observation === "confirmed" && input.incoming === true) {
    return { authenticated: true, confirmedAtMs: input.nowMs };
  }
  if (input.observation === "confirmed" && input.incoming === false) {
    return { authenticated: false, confirmedAtMs: input.nowMs };
  }
  if (
    input.previous === true
    && input.confirmedAtMs != null
    && input.nowMs - input.confirmedAtMs < holdMs
  ) {
    return { authenticated: true, confirmedAtMs: input.confirmedAtMs };
  }
  if (input.previous === false) {
    return { authenticated: false, confirmedAtMs: input.confirmedAtMs };
  }
  return { authenticated: null, confirmedAtMs: input.confirmedAtMs };
}

export function labelMt5AgentAuth(
  authenticated: boolean | null,
  terminalRunning: boolean | null,
  sseStatus?: HfmSseStatus | null,
): HfmStatusLabel {
  // Confirmed agent session is independent of the browser SSE socket.
  if (authenticated === true) return { text: "Authenticated", tone: "ok" };
  // No observation yet, and the browser stream is still coming up.
  // auth_required is the admin token, not this row.
  if (
    authenticated == null
    && (sseStatus === "connecting" || sseStatus === "reconnecting")
  ) {
    return { text: "Reconnecting", tone: "warn" };
  }
  if (authenticated === false && terminalRunning === true) {
    return { text: "Not authenticated", tone: "bad" };
  }
  if (terminalRunning === true) {
    return { text: "Auth unknown", tone: "warn" };
  }
  // Terminal down/unknown — do not claim Unauthenticated.
  return { text: "Auth unknown (terminal not confirmed)", tone: "warn" };
}

/**
 * Quote-feed label used by the dashboard banner.
 * Envelope freshness is the hub snapshot age. Quote rows carry their own status.
 * A live row is a live feed. It is not analytical permission.
 * DISCONNECTED and DATA_UNAVAILABLE stay in force so a dead transport is not painted live.
 */
export function resolveDisplayedQuoteFeed(input: {
  envelopeFreshness: HfmFreshness;
  quoteStatuses: readonly (string | null | undefined)[];
}): HfmFreshness {
  const envelope = input.envelopeFreshness;
  if (envelope === "DISCONNECTED" || envelope === "DATA_UNAVAILABLE") return envelope;
  const statuses = input.quoteStatuses
    .map((s) => String(s || "").trim().toUpperCase())
    .filter(Boolean);
  if (statuses.some((s) => s === "LIVE")) return "LIVE";
  if (statuses.some((s) => s === "STALE" || s === "DELAYED")) return "STALE";
  if (statuses.length > 0 && statuses.every((s) => s === "MARKET_CLOSED")) return "MARKET_CLOSED";
  return envelope;
}

export function labelQuoteFeed(freshness: HfmFreshness | null | undefined): HfmStatusLabel {
  switch (freshness) {
    case "LIVE":
      return { text: "LIVE", tone: "ok" };
    case "MARKET_CLOSED":
      return { text: "MARKET_CLOSED", tone: "warn" };
    case "STALE":
      return { text: "STALE", tone: "warn" };
    case "WAITING_FOR_DATA":
      return { text: "WAITING_FOR_DATA", tone: "warn" };
    case "DISCONNECTED":
      return { text: "DISCONNECTED", tone: "bad" };
    case "DATA_UNAVAILABLE":
      return { text: "DATA_UNAVAILABLE", tone: "bad" };
    default:
      return { text: "Unknown", tone: "warn" };
  }
}

export function labelCandleFeed(input: {
  candleBarCount: number;
  quoteFeed: HfmFreshness | null | undefined;
}): HfmStatusLabel {
  if (input.candleBarCount > 0) {
    return { text: `Series available (${input.candleBarCount} bars)`, tone: "ok" };
  }
  if (input.quoteFeed === "LIVE" || input.quoteFeed === "STALE" || input.quoteFeed === "MARKET_CLOSED") {
    return { text: "Missing / not loaded", tone: "warn" };
  }
  if (input.quoteFeed === "DISCONNECTED" || input.quoteFeed === "DATA_UNAVAILABLE") {
    return { text: "Unavailable", tone: "bad" };
  }
  return { text: "Unknown", tone: "warn" };
}

/**
 * Market-data readiness for badge/pill — based on feed + SSE/connection.
 * Does NOT require terminalRunning; terminal is a separate row.
 */
export function labelMarketDataReadiness(input: {
  sseStatus: HfmSseStatus;
  connectionState: HfmConnectionState;
  freshness: HfmFreshness;
}): HfmStatusLabel {
  if (input.sseStatus === "auth_required") {
    return { text: "Auth required", tone: "warn" };
  }
  if (input.sseStatus === "error") {
    return { text: "Feed error", tone: "bad" };
  }
  if (input.freshness === "LIVE") {
    return { text: "Quote feed ready", tone: "ok" };
  }
  if (input.freshness === "STALE" || input.connectionState === "degraded") {
    return { text: "Degraded", tone: "warn" };
  }
  if (input.freshness === "MARKET_CLOSED") {
    return { text: "Market closed", tone: "warn" };
  }
  if (
    input.freshness === "DISCONNECTED"
    || input.connectionState === "disconnected"
    || input.freshness === "DATA_UNAVAILABLE"
  ) {
    return { text: "Feed offline", tone: "bad" };
  }
  if (
    input.sseStatus === "connecting"
    || input.sseStatus === "reconnecting"
    || input.freshness === "WAITING_FOR_DATA"
    || input.connectionState === "waiting"
  ) {
    return { text: "Waiting for data", tone: "warn" };
  }
  return { text: "Unknown", tone: "warn" };
}

export function statusToneClass(tone: HfmStatusTone): string {
  if (tone === "ok") return "hfm-ok";
  if (tone === "bad") return "hfm-bad";
  if (tone === "warn") return "hfm-warn";
  return "hfm-warn";
}
