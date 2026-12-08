/**
 * Engine 4E — per-bar confirmed-closed eligibility using comparable UTC only.
 * Never compares raw broker open time to UTC "now".
 */
import { resolveTimeframeDurationSec } from "../../mif/canonical/candle.js";

export interface MifHttpBarEvidence {
  time?: number | null;
  open?: number | null;
  high?: number | null;
  low?: number | null;
  close?: number | null;
  isCurrent?: boolean | null;
  closed?: boolean | null;
  candleState?: string | null;
  /** Trusted UTC open when Engine 3 normalization succeeded. */
  openTimeUtc?: number | null;
  brokerOpenTime?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  /**
   * P02-F002 — earliest comparable UTC when this exact OHLC revision was knowable.
   * Distinct from interval close. Absent → revision availability UNKNOWN for strict PIT.
   */
  availableAtUtcSec?: number | null;
  /** Alias used by some adapters (acquisition/receipt). */
  availableAt?: string | number | null;
  receivedAt?: string | number | null;
}

export type MifHttpBarConfirmedEligibility =
  | "confirmed_closed"
  | "forming_or_open"
  | "future_unconfirmed"
  | "unknown_provenance"
  | "invalid_ohlc"
  /** Exact revision not knowable by as-of (P02-F002). */
  | "revision_unavailable";

export type MifHttpSessionAuthority = "known_duration" | "unsupported_timeframe" | "unknown";

const TRUSTED_NORMALIZATION = new Set(["NORMALIZED", "PARTIAL", "TRUSTED"]);

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

export function mifHttpSessionAuthorityForTimeframe(timeframe: string): MifHttpSessionAuthority {
  const tf = String(timeframe || "").trim().toUpperCase();
  if (!tf) return "unknown";
  // Weekly bars: no reliable session calendar authority in Phase 1 — do not infer closes.
  if (tf === "W1") return "unsupported_timeframe";
  return resolveTimeframeDurationSec(tf) != null ? "known_duration" : "unknown";
}

export function comparableBarOpenUtcSec(bar: MifHttpBarEvidence): number | null {
  if (finite(bar.openTimeUtc) && bar.openTimeUtc > 0) return Math.trunc(bar.openTimeUtc);
  const broker =
    finite(bar.brokerOpenTime) && bar.brokerOpenTime > 0
      ? Math.trunc(bar.brokerOpenTime)
      : finite(bar.time) && bar.time > 0
        ? Math.trunc(bar.time)
        : null;
  const offset = finite(bar.brokerUtcOffsetSec) ? Math.trunc(bar.brokerUtcOffsetSec) : null;
  const status = String(bar.timestampNormalizationStatus ?? "").trim().toUpperCase();
  if (broker == null || offset == null || !TRUSTED_NORMALIZATION.has(status)) return null;
  return broker - offset;
}

export function comparableBarCloseUtcSec(
  bar: MifHttpBarEvidence,
  timeframe: string,
): number | null {
  const openUtc = comparableBarOpenUtcSec(bar);
  if (openUtc == null) return null;
  if (mifHttpSessionAuthorityForTimeframe(timeframe) !== "known_duration") return null;
  const duration = resolveTimeframeDurationSec(timeframe);
  if (duration == null || duration <= 0) return null;
  return openUtc + duration;
}

function barExplicitlyForming(bar: MifHttpBarEvidence): boolean {
  if (bar.isCurrent === true || bar.closed === false) return true;
  const state = String(bar.candleState || "").trim().toUpperCase();
  return state === "FORMING" || state === "CURRENT";
}

function barExplicitlyClosed(bar: MifHttpBarEvidence): boolean {
  if (barExplicitlyForming(bar)) return false;
  if (bar.closed === true) return true;
  const state = String(bar.candleState || "").trim().toUpperCase();
  return state === "CLOSED";
}

function parseAvailableAtUtcSec(bar: MifHttpBarEvidence): number | null {
  if (finite(bar.availableAtUtcSec) && bar.availableAtUtcSec > 0) {
    return Math.trunc(bar.availableAtUtcSec);
  }
  for (const raw of [bar.availableAt, bar.receivedAt]) {
    if (finite(raw) && raw > 1_000_000_000_000) return Math.floor(raw / 1000);
    if (finite(raw) && raw > 0) return Math.trunc(raw);
    if (typeof raw === "string" && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms)) return Math.floor(ms / 1000);
    }
  }
  return null;
}

export function evaluateMifHttpBarConfirmedEligibility(input: {
  bar: MifHttpBarEvidence;
  timeframe: string;
  nowUtcSec: number;
  evidenceKind: "live" | "historical";
  /**
   * P02-F002 — when true (strict historical), require availableAt evidence ≤ as-of.
   * Live-current analysis leaves this false: receipt evidence may be contemporaneous.
   */
  requireRevisionAvailability?: boolean;
}): MifHttpBarConfirmedEligibility {
  const bar = input.bar;
  if (barExplicitlyForming(bar)) return "forming_or_open";
  const openUtc = comparableBarOpenUtcSec(bar);
  const closeUtc = comparableBarCloseUtcSec(bar, input.timeframe);
  // CLOSED / historical labels alone are not sufficient without comparable UTC closure.
  if (openUtc == null || closeUtc == null) return "unknown_provenance";
  if (closeUtc > input.nowUtcSec) return "future_unconfirmed";
  if (input.requireRevisionAvailability === true || input.evidenceKind === "historical") {
    const availableAt = parseAvailableAtUtcSec(bar);
    if (availableAt == null) {
      // Strict PIT: unknown revision availability is not confirmed_closed.
      // Live path (requireRevisionAvailability unset/false) may still confirm by close.
      if (input.requireRevisionAvailability === true) return "revision_unavailable";
    } else if (availableAt > input.nowUtcSec) {
      return "revision_unavailable";
    }
  }
  if (barExplicitlyClosed(bar) || closeUtc <= input.nowUtcSec) return "confirmed_closed";
  return "unknown_provenance";
}

export function mifHttpBarIncludedInClosedSeries(eligibility: MifHttpBarConfirmedEligibility): boolean {
  return eligibility === "confirmed_closed";
}