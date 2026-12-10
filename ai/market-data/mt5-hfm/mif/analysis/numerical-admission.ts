/**
 * Phase 6 Step 6.2 — shared numerical observation admission for A5/A6 (P06-F009/F019).
 * Reuses Phase 1–5 comparable-close and revision-availability facilities.
 */
import type { MifCanonicalCandle } from "../canonical/candle.js";
import {
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "./market-structure/evidence-availability.js";
import {
  computeAdmissionLineageIdentity,
  computeConsumedSeriesContentIdentity,
  computeObservationRevisionKey,
  selectExactAdmittedObservations,
  type ObservationOhlcSlice,
} from "./observation-identity.js";

export type NumericalAdmissionMode = "strict" | "compatibility";

export type NumericalAdmissionWithholdingReason =
  | "MISSING_CUTOFF"
  | "INVALID_CUTOFF"
  | "STRICT_REQUIRES_EXPLICIT_CUTOFF"
  | "MISSING_OPEN_TIME_UTC"
  | "MISSING_REVISION_AVAILABILITY"
  | "NON_AUTHORITATIVE_CLOSE"
  | "CONTRADICTORY_NORMALIZATION"
  | "FUTURE_OPEN"
  | "FUTURE_CLOSE"
  | "FUTURE_AVAILABILITY"
  | "CONFLICTING_CLOSED_REVISION"
  | "OUT_OF_ORDER"
  | "CLOSED_AFTER_FORMING"
  | "PROVIDER_MISMATCH"
  | "SYMBOL_MISMATCH"
  | "TIMEFRAME_MISMATCH"
  | "GAP_IN_REQUIRED_WINDOW"
  | "UNKNOWN_CONTINUITY"
  | "EMPTY_ADMITTED_SERIES";

export interface NumericalAdmissionResult {
  admitted: MifCanonicalCandle[];
  /** Exact source-mapped admitted objects (revision-preserving). */
  exactAdmitted: MifCanonicalCandle[];
  excludedCount: number;
  consumerAsOfSec: number | null;
  mode: NumericalAdmissionMode;
  /** Content digest of CLOSED admitted observations only. */
  consumedSeriesContentIdentity: string;
  admissionLineageIdentity: string;
  withholdingReasons: NumericalAdmissionWithholdingReason[];
  blocking: boolean;
  /** True only when strict mode admitted a usable CLOSED series under explicit cutoff. */
  strictConfirmedEligible: boolean;
}

function finitePositiveInteger(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && Number.isInteger(n) && n >= 1;
}

/** Finite positive integer period gate for ROC/RSI/ATR policy inputs. */
export function isFinitePositiveIntegerPeriod(period: unknown): boolean {
  return finitePositiveInteger(period);
}

function toObsSlice(c: MifCanonicalCandle): ObservationOhlcSlice {
  return {
    time: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    candleState: c.candleState,
    availableAtUtcSec: (c as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
    availableAt: c.availableAt ?? null,
    openTimeUtc: (c as { openTimeUtc?: number | null }).openTimeUtc ?? null,
    brokerUtcOffsetSec: (c as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec ?? null,
    timestampNormalizationStatus:
      (c as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus ?? null,
    timebase: c.timebase ?? null,
    providerSymbol: c.providerSymbol ?? null,
    timeframe: c.timeframe ?? null,
  };
}

function timeframeStepSec(timeframe: string): number | null {
  const tf = String(timeframe || "").trim().toUpperCase();
  const map: Record<string, number> = {
    M1: 60,
    M3: 180,
    M5: 300,
    M15: 900,
    M30: 1800,
    H1: 3600,
    H2: 7200,
    H4: 14400,
    H6: 21600,
    H12: 43200,
    D1: 86400,
    W1: 604800,
  };
  return map[tf] ?? null;
}

function emptyResult(
  mode: NumericalAdmissionMode,
  consumerAsOfSec: number | null,
  reasons: NumericalAdmissionWithholdingReason[],
  meta: {
    providerId?: string | null;
    providerSymbol?: string | null;
    timeframe: string;
  },
): NumericalAdmissionResult {
  return {
    admitted: [],
    exactAdmitted: [],
    excludedCount: 0,
    consumerAsOfSec,
    mode,
    consumedSeriesContentIdentity: computeConsumedSeriesContentIdentity([], meta),
    admissionLineageIdentity: computeAdmissionLineageIdentity([], {
      ...meta,
      asOfSec: consumerAsOfSec,
    }),
    withholdingReasons: reasons,
    blocking: true,
    strictConfirmedEligible: false,
  };
}

/**
 * Admit candles applicable at consumer cutoff.
 * Strict mode requires authoritative close + known revision availability + openTimeUtc
 * and fails closed when cutoff is missing/invalid.
 * Compatibility mode excludes future opens/closes/availability when known, without inventing authority.
 * Compatibility never yields strictConfirmedEligible.
 */
export function admitNumericalObservations(input: {
  candles: readonly MifCanonicalCandle[];
  timeframe: string;
  consumerAsOfSec: number | null;
  mode?: NumericalAdmissionMode;
  providerId?: string | null;
  providerSymbol?: string | null;
  /** When true (default in strict), reject conflicting CLOSED siblings / reorder / CLOSED-after-FORMING. */
  enforceSeriesIntegrity?: boolean;
  /** When set, require contiguous open times by timeframe step inside the admitted CLOSED window. */
  requireContinuity?: boolean;
}): NumericalAdmissionResult {
  const mode: NumericalAdmissionMode = input.mode ?? "compatibility";
  const consumerAsOfSec = input.consumerAsOfSec;
  const raw = input.candles ?? [];
  const meta = {
    providerId: input.providerId ?? null,
    providerSymbol: input.providerSymbol ?? null,
    timeframe: input.timeframe,
  };
  const enforceSeriesIntegrity = input.enforceSeriesIntegrity !== false;
  const requireContinuity = input.requireContinuity === true || mode === "strict";
  const reasons: NumericalAdmissionWithholdingReason[] = [];

  if (consumerAsOfSec == null || !Number.isFinite(consumerAsOfSec)) {
    // P06-F009/F019 — never return raw series as admitted under missing cutoff.
    if (mode === "strict") {
      return emptyResult(mode, consumerAsOfSec, ["STRICT_REQUIRES_EXPLICIT_CUTOFF", "MISSING_CUTOFF"], meta);
    }
    return emptyResult(mode, consumerAsOfSec, ["MISSING_CUTOFF"], meta);
  }
  if (!(consumerAsOfSec > 0)) {
    return emptyResult(
      mode,
      consumerAsOfSec,
      mode === "strict"
        ? ["STRICT_REQUIRES_EXPLICIT_CUTOFF", "INVALID_CUTOFF"]
        : ["INVALID_CUTOFF"],
      meta,
    );
  }

  const expectedSymbol = String(input.providerSymbol || "").trim().toUpperCase() || null;
  const expectedTf = String(input.timeframe || "").trim().toUpperCase() || null;
  const admitted: MifCanonicalCandle[] = [];
  let excludedCount = 0;
  const strict = mode === "strict";
  const seenClosedByOpen = new Map<number, MifCanonicalCandle>();
  let lastOpenTime: number | null = null;
  let seenForming = false;

  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;

    if (expectedSymbol) {
      const sym = String(c.providerSymbol || "").trim().toUpperCase();
      if (sym && sym !== expectedSymbol) {
        excludedCount++;
        reasons.push("SYMBOL_MISMATCH");
        if (strict) {
          return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
        }
        continue;
      }
    }
    if (expectedTf) {
      const tf = String(c.timeframe || "").trim().toUpperCase();
      if (tf && tf !== expectedTf) {
        excludedCount++;
        reasons.push("TIMEFRAME_MISMATCH");
        if (strict) {
          return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
        }
        continue;
      }
    }

    const closed = c.candleState === "CLOSED";
    const forming = c.candleState === "FORMING";

    if (enforceSeriesIntegrity && lastOpenTime != null && c.openTimeSec < lastOpenTime) {
      reasons.push("OUT_OF_ORDER");
      if (strict) {
        return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
      }
      excludedCount++;
      continue;
    }
    if (enforceSeriesIntegrity && closed && seenForming) {
      reasons.push("CLOSED_AFTER_FORMING");
      if (strict) {
        return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
      }
      excludedCount++;
      continue;
    }

    if (closed && seenClosedByOpen.has(c.openTimeSec)) {
      const prior = seenClosedByOpen.get(c.openTimeSec)!;
      const sameOhlc =
        prior.open === c.open
        && prior.high === c.high
        && prior.low === c.low
        && prior.close === c.close;
      if (!sameOhlc) {
        reasons.push("CONFLICTING_CLOSED_REVISION");
        if (strict || enforceSeriesIntegrity) {
          return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
        }
      }
      excludedCount++;
      continue;
    }

    if (strict) {
      const openUtc = (c as { openTimeUtc?: number | null }).openTimeUtc;
      if (typeof openUtc !== "number" || !Number.isFinite(openUtc)) {
        excludedCount++;
        reasons.push("MISSING_OPEN_TIME_UTC");
        continue;
      }
      const avail = parseRevisionAvailableAtSec(c);
      if (avail == null) {
        excludedCount++;
        reasons.push("MISSING_REVISION_AVAILABILITY");
        continue;
      }
      const comparable = resolveComparableClose(c, input.timeframe);
      if (comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))) {
        excludedCount++;
        reasons.push("CONTRADICTORY_NORMALIZATION");
        continue;
      }
      if (
        comparable.kind !== "AUTHORITATIVE_CLOSE"
        || comparable.closeSec == null
      ) {
        excludedCount++;
        reasons.push("NON_AUTHORITATIVE_CLOSE");
        continue;
      }
      const closeSec = comparable.comparableCloseUtcSec ?? comparable.closeSec;
      if (openUtc > consumerAsOfSec) {
        excludedCount++;
        reasons.push("FUTURE_OPEN");
        continue;
      }
      if (avail > consumerAsOfSec) {
        excludedCount++;
        reasons.push("FUTURE_AVAILABILITY");
        continue;
      }
      if (closeSec > consumerAsOfSec) {
        excludedCount++;
        reasons.push("FUTURE_CLOSE");
        continue;
      }
      if (forming) seenForming = true;
      if (closed) seenClosedByOpen.set(c.openTimeSec, c);
      lastOpenTime = c.openTimeSec;
      admitted.push(c);
      continue;
    }

    // Compatibility: exclude known futures without inventing authority.
    const open =
      typeof (c as { openTimeUtc?: number | null }).openTimeUtc === "number"
      && Number.isFinite((c as { openTimeUtc?: number }).openTimeUtc)
        ? (c as { openTimeUtc: number }).openTimeUtc
        : c.openTimeSec;
    const avail = parseRevisionAvailableAtSec(c);
    const comparable = resolveComparableClose(c, input.timeframe);
    const closeSec =
      comparable.kind === "AUTHORITATIVE_CLOSE" && comparable.closeSec != null
        ? (comparable.comparableCloseUtcSec ?? comparable.closeSec)
        : typeof c.closeTimeSec === "number" && Number.isFinite(c.closeTimeSec)
          ? c.closeTimeSec
          : null;
    if (open > consumerAsOfSec) {
      excludedCount++;
      reasons.push("FUTURE_OPEN");
      continue;
    }
    if (avail != null && avail > consumerAsOfSec) {
      excludedCount++;
      reasons.push("FUTURE_AVAILABILITY");
      continue;
    }
    if (closeSec != null && closeSec > consumerAsOfSec) {
      excludedCount++;
      reasons.push("FUTURE_CLOSE");
      continue;
    }
    if (comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))) {
      excludedCount++;
      reasons.push("CONTRADICTORY_NORMALIZATION");
      continue;
    }
    if (forming) seenForming = true;
    if (closed) seenClosedByOpen.set(c.openTimeSec, c);
    lastOpenTime = c.openTimeSec;
    admitted.push(c);
  }

  if (!admitted.length) {
    reasons.push("EMPTY_ADMITTED_SERIES");
    return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
  }

  // Continuity on the trailing CLOSED numerical window (strict default).
  // Earlier session gaps do not silently poison tip eligibility when the tip window is contiguous.
  // Do not invent D1/W1 broker-session calendars — withhold unknown continuity.
  if (requireContinuity) {
    const closed = admitted.filter((c) => c.candleState === "CLOSED");
    if (expectedTf === "D1" || expectedTf === "W1") {
      reasons.push("UNKNOWN_CONTINUITY");
    } else {
      const step = timeframeStepSec(input.timeframe);
      if (step == null) {
        reasons.push("UNKNOWN_CONTINUITY");
      } else if (closed.length >= 2) {
        // Required trailing window for A5/A6 warm-up (ROC14 + RSI14 + ATR14 + minClosed≈30).
        const window = Math.min(closed.length, 32);
        const trailing = closed.slice(closed.length - window);
        for (let i = 1; i < trailing.length; i++) {
          const prev = trailing[i - 1]!;
          const cur = trailing[i]!;
          const delta = cur.openTimeSec - prev.openTimeSec;
          if (delta !== step) {
            reasons.push("GAP_IN_REQUIRED_WINDOW");
            break;
          }
        }
      }
    }
  }

  // CLOSED-only content identity — FORMING tip must not masquerade as consumed closed change.
  const closedOnly = admitted.filter((c) => c.candleState === "CLOSED");
  const exactAdmitted = selectExactAdmittedObservations(
    admitted.map(toObsSlice),
    raw.map(toObsSlice),
  ).map((slice, idx) => {
    // Map back to original candle objects by revision key when possible.
    const key = computeObservationRevisionKey(slice);
    if (!key) return admitted[idx]!;
    const match = raw.find((c) => computeObservationRevisionKey(toObsSlice(c)) === key);
    return match ?? admitted[idx]!;
  });

  const uniqueReasons = [...new Set(reasons)];
  const continuityBlocked =
    uniqueReasons.includes("GAP_IN_REQUIRED_WINDOW")
    || uniqueReasons.includes("UNKNOWN_CONTINUITY");
  const strictConfirmedEligible =
    mode === "strict"
    && !continuityBlocked
    && closedOnly.length > 0
    && !uniqueReasons.some((r) =>
      r === "CONFLICTING_CLOSED_REVISION"
      || r === "OUT_OF_ORDER"
      || r === "CLOSED_AFTER_FORMING"
      || r === "SYMBOL_MISMATCH"
      || r === "TIMEFRAME_MISMATCH"
      || r === "PROVIDER_MISMATCH"
    );

  return {
    admitted,
    exactAdmitted,
    excludedCount,
    consumerAsOfSec,
    mode,
    consumedSeriesContentIdentity: computeConsumedSeriesContentIdentity(
      closedOnly.map((c) => ({
        openTimeSec: c.openTimeSec,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        // Bind revision authority into content digest via open/OHLC only for content;
        // lineage carries full revision keys separately.
      })),
      meta,
    ),
    admissionLineageIdentity: computeAdmissionLineageIdentity(
      closedOnly.map(toObsSlice),
      { ...meta, asOfSec: consumerAsOfSec },
    ),
    withholdingReasons: uniqueReasons,
    blocking: false,
    strictConfirmedEligible,
  };
}

export function parseConsumerAsOfSec(assessmentTimestamp: string | undefined | null): number | null {
  if (!assessmentTimestamp) return null;
  const ms = Date.parse(assessmentTimestamp);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
