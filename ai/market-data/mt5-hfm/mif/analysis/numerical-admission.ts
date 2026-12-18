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
  | "EMPTY_ADMITTED_SERIES"
  | "CURRENT_OBSERVATION_WITHHELD"
  | "CONFLICTING_REVISION_AUTHORITY";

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

export function timeframeStepSec(timeframe: string): number | null {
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

/** Complete, dated broker schedule. Times use the broker candle-open domain. */
export interface HfmDatedOpenSchedule {
  providerId: "HFM_MT5";
  providerSymbol: string;
  timeframe: string;
  sourceRecordId: string;
  timeDomain: "BROKER_SERVER";
  coverageStartSec: number;
  coverageEndSec: number;
  knownAtUtcSec: number;
  expectedOpens: readonly number[];
}

interface ContinuityContext {
  schedule?: HfmDatedOpenSchedule;
  providerId?: string | null;
  providerSymbol?: string | null;
  timeDomain: "BROKER_SERVER" | "UTC";
  asOfUtcSec: number | null;
}

/**
 * Exact open-time adjacency for a multi-candle pattern dependency window.
 * Each entry in `opensAscending` may be comparable UTC seconds (openTimeUtc) or
 * broker openTimeSec — callers must use one consistent domain for the whole window.
 * D1/W1: UNKNOWN_CONTINUITY (no invented broker calendars).
 * Single-candle windows always ok.
 */
export function patternDependencyOpensContinuous(
  opensAscending: readonly number[],
  timeframe: string,
  context?: ContinuityContext,
): { ok: boolean; reason: string | null } {
  const tf = String(timeframe || "").trim().toUpperCase();
  const schedule = context?.schedule;
  if (schedule && context) {
    const unknown = { ok: false, reason: "UNKNOWN_CONTINUITY" };
    if (context.providerId !== "HFM_MT5" || schedule.providerId !== context.providerId ||
        !context.providerSymbol || schedule.providerSymbol !== context.providerSymbol ||
        schedule.timeframe !== tf || schedule.timeDomain !== "BROKER_SERVER" ||
        schedule.timeDomain !== context.timeDomain || typeof schedule.sourceRecordId !== "string" ||
        schedule.knownAtUtcSec <= 0 || schedule.coverageStartSec <= 0 ||
        !schedule.sourceRecordId?.trim() || !Number.isSafeInteger(schedule.knownAtUtcSec) ||
        !Number.isFinite(context.asOfUtcSec) || context.asOfUtcSec == null ||
        schedule.knownAtUtcSec > context.asOfUtcSec ||
        !Number.isSafeInteger(schedule.coverageStartSec) || !Number.isSafeInteger(schedule.coverageEndSec) ||
        schedule.coverageStartSec > schedule.coverageEndSec || !opensAscending.length) return unknown;
    const first = opensAscending[0]!;
    const last = opensAscending[opensAscending.length - 1]!;
    if (first < schedule.coverageStartSec || last > schedule.coverageEndSec) return unknown;
    const expected = schedule.expectedOpens;
    if (!Array.isArray(expected) || expected.some((t, i) => !Number.isSafeInteger(t) ||
        t < schedule.coverageStartSec || t > schedule.coverageEndSec || (i > 0 && t <= expected[i - 1]!))) return unknown;
    const start = expected.indexOf(first);
    if (start < 0 || !expected.includes(last)) return unknown;
    const consecutive = opensAscending.every((t, i) => t === expected[start + i]);
    return consecutive ? { ok: true, reason: null } : { ok: false, reason: "GAP_IN_PATTERN_DEPENDENCY_WINDOW" };
  }
  if (opensAscending.length <= 1) return { ok: true, reason: null };
  if (tf === "D1" || tf === "W1") {
    return { ok: false, reason: "UNKNOWN_CONTINUITY" };
  }
  const step = timeframeStepSec(timeframe);
  if (step == null) return { ok: false, reason: "UNKNOWN_CONTINUITY" };
  for (let i = 1; i < opensAscending.length; i++) {
    const prev = opensAscending[i - 1]!;
    const cur = opensAscending[i]!;
    if (!(Number.isFinite(prev) && Number.isFinite(cur)) || cur - prev !== step) {
      return { ok: false, reason: "GAP_IN_PATTERN_DEPENDENCY_WINDOW" };
    }
  }
  return { ok: true, reason: null };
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
  openSchedule?: HfmDatedOpenSchedule;
  /**
   * Trailing CLOSED bars that must be contiguous for the actual numerical dependencies
   * (ROC/RSI/ATR/minClosed). Defaults to 32; callers should pass the real dependency depth.
   */
  requiredClosedDepth?: number;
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
  const requiredClosedDepth =
    typeof input.requiredClosedDepth === "number"
    && Number.isFinite(input.requiredClosedDepth)
    && input.requiredClosedDepth >= 2
      ? Math.floor(input.requiredClosedDepth)
      : 32;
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
  const seenClosedByRevision = new Map<string, MifCanonicalCandle>();
  let lastOpenTime: number | null = null;
  let seenForming = false;
  /**
   * Latest CLOSED open among rows actually closed at/before cutoff
   * (openUtc <= cutoff AND comparableClose <= cutoff). Future opens/closes relative
   * to a historical as-of must not become the intended current tip.
   */
  let intendedCurrentOpenSec: number | null = null;
  let intendedCurrentWithheld = false;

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
      const priorKey = computeObservationRevisionKey(toObsSlice(prior));
      const curKey = computeObservationRevisionKey(toObsSlice(c));
      const revisionConflict =
        !!priorKey && !!curKey && priorKey !== curKey;
      if (!sameOhlc) {
        reasons.push("CONFLICTING_CLOSED_REVISION");
        if (strict || enforceSeriesIntegrity) {
          return emptyResult(mode, consumerAsOfSec, [...new Set(reasons)], meta);
        }
      } else if (revisionConflict) {
        // Same open/OHLC but different availability or timestamp authority lineage.
        reasons.push("CONFLICTING_REVISION_AUTHORITY");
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
        // Without UTC authority a CLOSED row cannot be the confirmed current tip.
        if (closed) {
          intendedCurrentOpenSec = c.openTimeSec;
          intendedCurrentWithheld = true;
        }
        continue;
      }
      if (openUtc > consumerAsOfSec) {
        // Legitimate historical cutoff exclusion — do not mark current tip withheld.
        excludedCount++;
        reasons.push("FUTURE_OPEN");
        continue;
      }

      const comparable = resolveComparableClose(c, input.timeframe);
      if (comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))) {
        excludedCount++;
        reasons.push("CONTRADICTORY_NORMALIZATION");
        if (closed) {
          intendedCurrentOpenSec = c.openTimeSec;
          intendedCurrentWithheld = true;
        }
        continue;
      }
      if (
        comparable.kind !== "AUTHORITATIVE_CLOSE"
        || comparable.closeSec == null
      ) {
        excludedCount++;
        reasons.push("NON_AUTHORITATIVE_CLOSE");
        if (closed) {
          intendedCurrentOpenSec = c.openTimeSec;
          intendedCurrentWithheld = true;
        }
        continue;
      }
      const closeSec = comparable.comparableCloseUtcSec ?? comparable.closeSec;
      if (closeSec > consumerAsOfSec) {
        // Not yet closed at historical as-of — exclude without poisoning earlier tip eligibility.
        excludedCount++;
        reasons.push("FUTURE_CLOSE");
        continue;
      }

      // Intended current = latest CLOSED that was actually closed at/before cutoff.
      // Late revision on that tip withholds current confirmation; older survivors stay
      // historical/descriptive and must not become fresh current confirmed eligibility.
      const isIntendedCurrentCandidate =
        closed
        && (intendedCurrentOpenSec == null || c.openTimeSec >= intendedCurrentOpenSec);
      if (isIntendedCurrentCandidate) {
        intendedCurrentOpenSec = c.openTimeSec;
        intendedCurrentWithheld = false;
      }

      const avail = parseRevisionAvailableAtSec(c);
      if (avail == null) {
        excludedCount++;
        reasons.push("MISSING_REVISION_AVAILABILITY");
        if (isIntendedCurrentCandidate) intendedCurrentWithheld = true;
        continue;
      }
      if (avail > consumerAsOfSec) {
        // Closed at cutoff but revision available only after cutoff — withhold current tip.
        excludedCount++;
        reasons.push("FUTURE_AVAILABILITY");
        if (isIntendedCurrentCandidate) intendedCurrentWithheld = true;
        continue;
      }
      if (forming) seenForming = true;
      if (closed) {
        seenClosedByOpen.set(c.openTimeSec, c);
        const revKey = computeObservationRevisionKey(toObsSlice(c));
        if (revKey) seenClosedByRevision.set(revKey, c);
        if (isIntendedCurrentCandidate) intendedCurrentWithheld = false;
      }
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

  // Continuity on the trailing CLOSED numerical dependency window (strict default).
  // Earlier session gaps do not silently poison tip eligibility when the tip window is contiguous.
  // Do not invent D1/W1 broker-session calendars — withhold unknown continuity.
  if (requireContinuity) {
    const closed = admitted.filter(c => c.candleState === "CLOSED");
    const trailing = closed.slice(-Math.max(2, requiredClosedDepth));
    const result = patternDependencyOpensContinuous(trailing.map(c => c.openTimeSec), input.timeframe, {
      schedule: input.openSchedule,
      timeDomain: "BROKER_SERVER",
      providerId: input.providerId,
      providerSymbol: expectedSymbol,
      asOfUtcSec: consumerAsOfSec,
    });
    if (!result.ok) reasons.push(result.reason === "UNKNOWN_CONTINUITY" ? "UNKNOWN_CONTINUITY" : "GAP_IN_REQUIRED_WINDOW");
    else if (!input.openSchedule && trailing.length <= 1 &&
      (expectedTf === "D1" || expectedTf === "W1" || timeframeStepSec(input.timeframe) == null)) reasons.push("UNKNOWN_CONTINUITY");
  }

  // Current-observation applicability: a withheld latest required CLOSED tip must not
  // leave an older surviving impulse strictly eligible as a fresh current opportunity.
  if (strict && intendedCurrentWithheld && intendedCurrentOpenSec != null) {
    const tipAdmitted = admitted.some(
      (c) => c.candleState === "CLOSED" && c.openTimeSec === intendedCurrentOpenSec,
    );
    if (!tipAdmitted) {
      reasons.push("CURRENT_OBSERVATION_WITHHELD");
    }
  }

  // CLOSED-only content identity — FORMING tip must not masquerade as consumed closed change.
  const closedOnly = admitted.filter((c) => c.candleState === "CLOSED");
  // A10 consumes the entire graph window. Preserve first-match semantics
  // without hashing every source observation for each selected revision.
  const byKey = new Map<string,MifCanonicalCandle>();
  for (const row of raw) {
    const key = computeObservationRevisionKey(toObsSlice(row));
    if (key && !byKey.has(key)) byKey.set(key,row);
  }
  const exactAdmitted = selectExactAdmittedObservations(
    admitted.map(toObsSlice),
    raw.map(toObsSlice),
  ).map((slice, idx) => {
    // Map back to original candle objects by revision key when possible.
    const key = computeObservationRevisionKey(slice);
    if (!key) return admitted[idx]!;
    const match = byKey.get(key);
    return match ?? admitted[idx]!;
  });

  const uniqueReasons = [...new Set(reasons)];
  const continuityBlocked =
    uniqueReasons.includes("GAP_IN_REQUIRED_WINDOW")
    || uniqueReasons.includes("UNKNOWN_CONTINUITY");
  const currentTipBlocked = uniqueReasons.includes("CURRENT_OBSERVATION_WITHHELD");
  const authorityConflictBlocked =
    uniqueReasons.includes("CONFLICTING_CLOSED_REVISION")
    || uniqueReasons.includes("CONFLICTING_REVISION_AUTHORITY")
    || uniqueReasons.includes("OUT_OF_ORDER")
    || uniqueReasons.includes("CLOSED_AFTER_FORMING")
    || uniqueReasons.includes("SYMBOL_MISMATCH")
    || uniqueReasons.includes("TIMEFRAME_MISMATCH")
    || uniqueReasons.includes("PROVIDER_MISMATCH");
  const strictConfirmedEligible =
    mode === "strict"
    && !continuityBlocked
    && !currentTipBlocked
    && closedOnly.length > 0
    && !authorityConflictBlocked;

  return {
    admitted: exactAdmitted.length ? exactAdmitted : admitted,
    exactAdmitted: exactAdmitted.length ? exactAdmitted : admitted,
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
      (exactAdmitted.length ? exactAdmitted : closedOnly).filter((c) => c.candleState === "CLOSED").map(toObsSlice),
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

function validOhlcGeometry(c: MifCanonicalCandle): boolean {
  if (
    !Number.isFinite(c.open)
    || !Number.isFinite(c.high)
    || !Number.isFinite(c.low)
    || !Number.isFinite(c.close)
  ) {
    return false;
  }
  if (c.high < c.low) return false;
  if (c.open < c.low || c.open > c.high) return false;
  if (c.close < c.low || c.close > c.high) return false;
  return true;
}

function sameOhlc(a: MifCanonicalCandle, b: MifCanonicalCandle): boolean {
  return a.open === b.open
    && a.high === b.high
    && a.low === b.low
    && a.close === b.close;
}

/**
 * Admit a raw FORMING tip candidate after the last admitted CLOSED tip (P8-CLOSE-01).
 * Does not invent OHLC — rejects on authority, cutoff, revision, or conflict grounds.
 */
export function admitFormingTipCandidate(input: {
  candidate: MifCanonicalCandle;
  tipClosed: MifCanonicalCandle;
  admittedClosed: readonly MifCanonicalCandle[];
  /** Full supplied series — checked for same-open CLOSED/FORMING OHLC conflicts. */
  allObservations?: readonly MifCanonicalCandle[];
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  consumerAsOfSec: number;
}): { ok: true; candle: MifCanonicalCandle } | { ok: false; reason: string } {
  const {
    candidate,
    tipClosed,
    admittedClosed,
    providerId,
    providerSymbol,
    timeframe,
    consumerAsOfSec,
  } = input;

  if (candidate.candleState !== "FORMING") {
    return { ok: false, reason: "NOT_FORMING" };
  }

  const expectedSymbol = String(providerSymbol || "").trim().toUpperCase();
  const sym = String(candidate.providerSymbol || "").trim().toUpperCase();
  if (!sym || sym !== expectedSymbol) {
    return { ok: false, reason: "SYMBOL_MISMATCH" };
  }
  const expectedTf = String(timeframe || "").trim().toUpperCase();
  const tf = String(candidate.timeframe || "").trim().toUpperCase();
  if (!tf || tf !== expectedTf) {
    return { ok: false, reason: "TIMEFRAME_MISMATCH" };
  }
  const candProvider = String(candidate.providerId || "").trim();
  if (!candProvider || candProvider !== providerId) {
    return { ok: false, reason: "PROVIDER_MISMATCH" };
  }

  // Established comparable normalization — finite openTimeUtc alone is insufficient.
  const candResolved = resolveComparableClose(candidate, timeframe);
  if (
    candResolved.comparableOpenUtcSec == null
    || !Number.isFinite(candResolved.comparableOpenUtcSec)
  ) {
    return { ok: false, reason: "MISSING_COMPARABLE_OPEN_AUTHORITY" };
  }
  if (
    candResolved.reasonCodes.includes("CONTRADICTORY_RAW_AND_NORMALIZED_TIME")
    || candResolved.reasonCodes.includes("CONTRADICTORY_NORMALIZATION")
  ) {
    return { ok: false, reason: "CONTRADICTORY_NORMALIZATION" };
  }
  const openUtc = candResolved.comparableOpenUtcSec;
  if (!(consumerAsOfSec > 0) || !Number.isFinite(consumerAsOfSec)) {
    return { ok: false, reason: "INVALID_CUTOFF" };
  }
  if (openUtc > consumerAsOfSec) {
    return { ok: false, reason: "FUTURE_OPEN" };
  }

  const tipClosedResolved = resolveComparableClose(tipClosed, timeframe);
  const tipClosedOpenUtc = tipClosedResolved.comparableOpenUtcSec;
  if (tipClosedOpenUtc == null || !Number.isFinite(tipClosedOpenUtc)) {
    return { ok: false, reason: "CLOSED_TIP_MISSING_COMPARABLE_OPEN" };
  }
  if (!(openUtc > tipClosedOpenUtc)) {
    return { ok: false, reason: "TIP_NOT_AFTER_CLOSED" };
  }
  if (!(candidate.openTimeSec > tipClosed.openTimeSec)) {
    return { ok: false, reason: "TIP_BROKER_OPEN_NOT_AFTER_CLOSED" };
  }

  // Applicable dependency continuity between last CLOSED tip and FORMING tip.
  const cont = patternDependencyOpensContinuous([tipClosedOpenUtc, openUtc], timeframe);
  if (!cont.ok) {
    return { ok: false, reason: `DEPENDENCY_CONTINUITY_${cont.reason}` };
  }

  const avail = parseRevisionAvailableAtSec(candidate);
  if (avail == null) {
    return { ok: false, reason: "MISSING_REVISION_AVAILABILITY" };
  }
  if (avail > consumerAsOfSec) {
    return { ok: false, reason: "FUTURE_AVAILABILITY" };
  }

  const revKey = computeObservationRevisionKey(toObsSlice(candidate));
  if (!revKey) {
    return { ok: false, reason: "MISSING_REVISION_KEY" };
  }

  if (!validOhlcGeometry(candidate)) {
    return { ok: false, reason: "INVALID_OHLC_GEOMETRY" };
  }

  const conflictAtOpen = (
    peers: readonly MifCanonicalCandle[],
  ): { conflict: boolean; reason: string } => {
    for (const p of peers) {
      if (p.openTimeSec !== candidate.openTimeSec) continue;
      if (p === candidate) continue;
      // Contradictory CLOSED vs FORMING authority at the same open.
      if (p.candleState === "CLOSED" && candidate.candleState === "FORMING") {
        return { conflict: true, reason: "CONTRADICTORY_CLOSED_FORMING_SAME_OPEN" };
      }
      if (!sameOhlc(p, candidate)) {
        return { conflict: true, reason: "CONFLICTING_SAME_OPEN_OHLC" };
      }
      const peerKey = computeObservationRevisionKey(toObsSlice(p));
      if (peerKey && peerKey !== revKey) {
        // Identical OHLC with conflicting availability or normalization lineage.
        return { conflict: true, reason: "CONFLICTING_REVISION_AUTHORITY" };
      }
    }
    return { conflict: false, reason: "" };
  };
  const admittedConflict = conflictAtOpen(admittedClosed);
  if (admittedConflict.conflict) {
    return { ok: false, reason: admittedConflict.reason };
  }

  const inputPeers = input.allObservations ?? admittedClosed;
  const seenAtOpen = new Map<number, MifCanonicalCandle>();
  for (const p of inputPeers) {
    const prior = seenAtOpen.get(p.openTimeSec);
    if (prior && prior !== p) {
      if (
        (prior.candleState === "CLOSED" || prior.candleState === "FORMING")
        && (p.candleState === "CLOSED" || p.candleState === "FORMING")
      ) {
        if (!sameOhlc(prior, p)) {
          return { ok: false, reason: "CONFLICTING_SAME_OPEN_IN_INPUT" };
        }
        const priorKey = computeObservationRevisionKey(toObsSlice(prior));
        const curKey = computeObservationRevisionKey(toObsSlice(p));
        if (priorKey && curKey && priorKey !== curKey) {
          return { ok: false, reason: "CONFLICTING_REVISION_AUTHORITY" };
        }
        if (
          prior.candleState !== p.candleState
          && (prior.candleState === "CLOSED" || p.candleState === "CLOSED")
        ) {
          return { ok: false, reason: "CONTRADICTORY_CLOSED_FORMING_SAME_OPEN" };
        }
      }
    }
    seenAtOpen.set(p.openTimeSec, p);
  }

  return { ok: true, candle: candidate };
}
