/**
 * P02-F004 — structural evidence availability from exact revision dependencies.
 * Separates nominal confirmation close from known revision availability.
 * Shared by the Market Structure assessor and trusted graph validation.
 */
import {
  deriveCloseTimeSec,
  resolveTimeframeDurationSec,
  type MifCanonicalCandle,
} from "../../canonical/candle.js";
import { computeObservationRevisionKey } from "../observation-identity.js";

export function parseRevisionAvailableAtSec(
  c: { availableAt?: unknown; availableAtUtcSec?: unknown } | null | undefined,
): number | null {
  if (!c) return null;
  const utc = (c as { availableAtUtcSec?: unknown }).availableAtUtcSec;
  if (typeof utc === "number" && Number.isFinite(utc) && utc > 0) {
    return utc > 1_000_000_000_000 ? Math.floor(utc / 1000) : Math.trunc(utc);
  }
  const raw = (c as { availableAt?: unknown }).availableAt;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 1_000_000_000_000 ? Math.floor(raw / 1000) : Math.trunc(raw);
  }
  if (typeof raw === "string" && raw.trim()) {
    const ms = Date.parse(raw);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  return null;
}

export type ComparableCloseKind =
  | "AUTHORITATIVE_CLOSE"
  | "NOMINAL_DURATION_ESTIMATE"
  | "UNAVAILABLE";

export interface ComparableCloseResult {
  /**
   * Comparable close used by strict consumers.
   * Under AUTHORITATIVE_CLOSE this is the verified comparable UTC close when authority exists.
   */
  closeSec: number | null;
  kind: ComparableCloseKind;
  timebaseAuthority: string;
  reasonCodes: string[];
  /** Additive Phase 4 — verified comparable UTC open when authority exists. */
  comparableOpenUtcSec?: number | null;
  /** Additive Phase 4 — verified comparable UTC close (same domain as comparableOpenUtcSec). */
  comparableCloseUtcSec?: number | null;
}

/**
 * Resolve a comparable close time with explicit authority classification.
 * Finite closeTimeSec alone is not proof of comparable UTC without timebase evidence.
 */
export function resolveComparableClose(
  c: MifCanonicalCandle | null | undefined,
  timeframe: string,
): ComparableCloseResult {
  if (!c) {
    return {
      closeSec: null,
      kind: "UNAVAILABLE",
      timebaseAuthority: "UNKNOWN",
      reasonCodes: ["CANDLE_ABSENT"],
      comparableOpenUtcSec: null,
      comparableCloseUtcSec: null,
    };
  }
  const reasons: string[] = [];
  const norm = String(
    (c as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus || "",
  ).toUpperCase();
  const timebase = String(c.timebase || "").toUpperCase();
  const offset = (c as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec;
  const openUtc = (c as { openTimeUtc?: number | null }).openTimeUtc;
  // Comparable UTC authority requires normalized/UTC timebase, or trusted offset
  // together with an actual openTimeUtc — a bare offset field is not enough.
  const hasTrustedOffset = typeof offset === "number" && Number.isFinite(offset);
  const hasOpenUtc = typeof openUtc === "number" && Number.isFinite(openUtc);
  const hasUtcAuthority =
    timebase === "UTC"
    || norm === "NORMALIZED"
    || (hasTrustedOffset && hasOpenUtc);

  // Raw-versus-normalized consistency must fail closed before AUTHORITATIVE_CLOSE.
  // Adapter stamps this result; consumers must not receive a contradictory stamp.
  const openSec =
    typeof c.openTimeSec === "number" && Number.isFinite(c.openTimeSec)
      ? c.openTimeSec
      : null;
  if (hasOpenUtc && openSec != null) {
    const reconciled = hasTrustedOffset
      ? Math.abs((openSec - (offset as number)) - (openUtc as number)) <= 1
        || Math.abs(openSec - (openUtc as number)) <= 1
      : Math.abs(openSec - (openUtc as number)) <= 1;
    if (!reconciled && (timebase === "UTC" || norm === "NORMALIZED" || hasTrustedOffset)) {
      return {
        closeSec: null,
        kind: "UNAVAILABLE",
        timebaseAuthority: "UNKNOWN",
        reasonCodes: [
          "CONTRADICTORY_RAW_AND_NORMALIZED_TIME",
          "COMPARABLE_CLOSE_UNAVAILABLE",
        ],
        comparableOpenUtcSec: null,
        comparableCloseUtcSec: null,
      };
    }
  }

  const explicit =
    typeof c.closeTimeSec === "number" && Number.isFinite(c.closeTimeSec)
      ? c.closeTimeSec
      : null;
  if (explicit != null) {
    if (openSec != null && explicit < openSec) {
      return {
        closeSec: null,
        kind: "UNAVAILABLE",
        timebaseAuthority: "UNKNOWN",
        reasonCodes: ["EXPLICIT_CLOSE_BEFORE_OPEN", "COMPARABLE_CLOSE_UNAVAILABLE"],
        comparableOpenUtcSec: null,
        comparableCloseUtcSec: null,
      };
    }
    // Finite closeTimeSec alone does not prove comparable UTC closure.
    if (!hasUtcAuthority) {
      return {
        closeSec: null,
        kind: "UNAVAILABLE",
        timebaseAuthority: "UNKNOWN",
        reasonCodes: [
          "EXPLICIT_CLOSE_WITHOUT_COMPARABLE_UTC_AUTHORITY",
          "COMPARABLE_CLOSE_UNAVAILABLE",
        ],
        comparableOpenUtcSec: null,
        comparableCloseUtcSec: null,
      };
    }

    // Map explicit close into comparable UTC without double-applying offset.
    // Prefer openTimeUtc + (close - open) duration when openTimeUtc is trusted.
    let comparableOpenUtc: number | null = null;
    let comparableCloseUtc: number | null = null;
    if (hasOpenUtc) {
      comparableOpenUtc = openUtc as number;
      if (openSec != null) {
        comparableCloseUtc = (openUtc as number) + (explicit - openSec);
      }
    } else if (timebase === "UTC" || norm === "NORMALIZED") {
      comparableOpenUtc = openSec;
      comparableCloseUtc = explicit;
    } else if (hasTrustedOffset && openSec != null) {
      comparableOpenUtc = openSec - (offset as number);
      comparableCloseUtc = explicit - (offset as number);
    }

    return {
      closeSec: comparableCloseUtc,
      kind: "AUTHORITATIVE_CLOSE",
      timebaseAuthority: timebase || norm || "NORMALIZED_OR_OFFSET",
      reasonCodes: [
        "EXPLICIT_CLOSE_WITH_TIMEBASE_AUTHORITY",
        "COMPARABLE_UTC_CLOSE_DERIVED",
      ],
      comparableOpenUtcSec: comparableOpenUtc,
      comparableCloseUtcSec: comparableCloseUtc,
    };
  }

  const derived = deriveCloseTimeSec(c.openTimeSec, timeframe);
  if (derived == null) {
    return {
      closeSec: null,
      kind: "UNAVAILABLE",
      timebaseAuthority: "UNKNOWN",
      reasonCodes: ["TIMEFRAME_DURATION_UNSUPPORTED", "CLOSE_UNAVAILABLE"],
      comparableOpenUtcSec: null,
      comparableCloseUtcSec: null,
    };
  }
  reasons.push("CLOSE_DERIVED_FROM_OPEN_PLUS_NOMINAL_DURATION");
  if (!hasUtcAuthority) reasons.push("NO_UTC_AUTHORITY");
  let nominalOpenUtc: number | null = null;
  let nominalCloseUtc: number | null = null;
  if (hasUtcAuthority) {
    if (hasOpenUtc) {
      nominalOpenUtc = openUtc as number;
      if (openSec != null) nominalCloseUtc = (openUtc as number) + (derived - openSec);
    } else if (timebase === "UTC" || norm === "NORMALIZED") {
      nominalOpenUtc = openSec;
      nominalCloseUtc = derived;
    } else if (hasTrustedOffset && openSec != null) {
      nominalOpenUtc = openSec - (offset as number);
      nominalCloseUtc = derived - (offset as number);
    }
  }
  return {
    closeSec: derived,
    kind: "NOMINAL_DURATION_ESTIMATE",
    timebaseAuthority: hasUtcAuthority ? (timebase || "NORMALIZED_OPEN_PLUS_DURATION") : "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY",
    reasonCodes: reasons,
    comparableOpenUtcSec: nominalOpenUtc,
    comparableCloseUtcSec: nominalCloseUtc,
  };
}

/**
 * Backward-compatible numeric helper.
 * Prefer resolveComparableClose when authority classification is required.
 * Returns nominal or authoritative closeSec when available (may be non-authoritative).
 */
export function comparableCloseSec(
  c: MifCanonicalCandle | null | undefined,
  timeframe: string,
): number | null {
  return resolveComparableClose(c, timeframe).closeSec;
}

/** Strict consumers: only AUTHORITATIVE_CLOSE may establish KNOWN comparable closure. */
export function authoritativeComparableCloseSec(
  c: MifCanonicalCandle | null | undefined,
  timeframe: string,
): number | null {
  const r = resolveComparableClose(c, timeframe);
  return r.kind === "AUTHORITATIVE_CLOSE" ? r.closeSec : null;
}

/** Inclusive pivot-window indices: [pivot-left .. max(pivot+right, confirmedAt)]. */
export function swingDependencyIndexRange(input: {
  pivotIndex: number;
  confirmedAtIndex: number | null;
  swingLeft: number;
  swingRight: number;
}): { from: number; to: number } | null {
  const { pivotIndex, confirmedAtIndex, swingLeft, swingRight } = input;
  if (!Number.isInteger(pivotIndex) || pivotIndex < 0) return null;
  const left = Math.max(0, pivotIndex - Math.max(0, swingLeft));
  const rightEdge = pivotIndex + Math.max(0, swingRight);
  const confirmEdge =
    typeof confirmedAtIndex === "number" && Number.isFinite(confirmedAtIndex)
      ? confirmedAtIndex
      : rightEdge;
  return { from: left, to: Math.max(rightEdge, confirmEdge) };
}

export interface SwingEvidenceAvailabilityResult {
  confirmationCloseTime: number | null;
  availableTime: number | null;
  evidenceUsableTime: number | null;
  availabilityStatus: "KNOWN" | "UNKNOWN";
  timebaseAuthority: string;
  sourceRevision: string | null;
  availabilityReasonCodes: string[];
  missingDependencyIndices: number[];
}

/**
 * Compute swing evidence availability from the exact admitted candle series.
 * KNOWN only when every required pivot-window dependency has comparable close
 * and revision availability proof.
 */
export function resolveSwingEvidenceAvailability(input: {
  status: "CONFIRMED" | "PROVISIONAL" | "UNCONFIRMED";
  pivotIndex: number;
  pivotOpenTimeSec: number;
  confirmedAtIndex: number | null;
  confirmedAtOpenTimeSec: number | null;
  swingLeft: number;
  swingRight: number;
  timeframe: string;
  /** Exact admitted / as-of-bound candles aligned to structure indices. */
  candlesByIndex: readonly (MifCanonicalCandle | null | undefined)[];
  structureOpenTimes: readonly number[];
}): SwingEvidenceAvailabilityResult {
  const stepSec = resolveTimeframeDurationSec(input.timeframe);
  const confirmationCloseTime =
    input.status === "CONFIRMED"
    && input.confirmedAtOpenTimeSec != null
    && stepSec != null
      ? input.confirmedAtOpenTimeSec + stepSec
      : null;

  const pivotCandle =
    input.candlesByIndex[input.pivotIndex]
    ?? null;
  const sourceRevision = pivotCandle
    ? computeObservationRevisionKey({
        time: pivotCandle.openTimeSec,
        open: pivotCandle.open,
        high: pivotCandle.high,
        low: pivotCandle.low,
        close: pivotCandle.close,
        candleState: pivotCandle.candleState,
        availableAt: (pivotCandle as { availableAt?: string | number | null }).availableAt,
        availableAtUtcSec: (pivotCandle as { availableAtUtcSec?: number | null }).availableAtUtcSec,
        timebase: pivotCandle.timebase,
        timestampNormalizationStatus:
          (pivotCandle as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus,
        brokerUtcOffsetSec:
          (pivotCandle as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec,
        openTimeUtc: (pivotCandle as { openTimeUtc?: number | null }).openTimeUtc,
      })
    : null;

  const reasons: string[] = [];
  if (confirmationCloseTime != null) {
    reasons.push("CONFIRMATION_CLOSE_ESTIMATED_NOMINAL");
  }
  if (stepSec == null) reasons.push("TIMEFRAME_DURATION_UNSUPPORTED");

  if (input.status !== "CONFIRMED") {
    reasons.push("REVISION_AVAILABILITY_UNKNOWN");
    return {
      confirmationCloseTime,
      availableTime: null,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority: stepSec != null ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY" : "UNKNOWN",
      sourceRevision,
      availabilityReasonCodes: reasons,
      missingDependencyIndices: [],
    };
  }

  const range = swingDependencyIndexRange({
    pivotIndex: input.pivotIndex,
    confirmedAtIndex: input.confirmedAtIndex,
    swingLeft: input.swingLeft,
    swingRight: input.swingRight,
  });
  if (!range) {
    reasons.push("REVISION_AVAILABILITY_UNKNOWN");
    reasons.push("PIVOT_WINDOW_UNRESOLVED");
    return {
      confirmationCloseTime,
      availableTime: null,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority: "UNKNOWN",
      sourceRevision,
      availabilityReasonCodes: reasons,
      missingDependencyIndices: [],
    };
  }

  const closeTimes: number[] = [];
  const availTimes: number[] = [];
  const missing: number[] = [];
  let allPresent = true;

  for (let i = range.from; i <= range.to; i += 1) {
    const expectedTime = input.structureOpenTimes[i];
    const dep = input.candlesByIndex[i] ?? null;
    if (!dep || (expectedTime != null && dep.openTimeSec !== expectedTime)) {
      allPresent = false;
      missing.push(i);
      continue;
    }
    // P02-DEP-TIME: KNOWN usable time requires authoritative comparable close,
    // not merely a finite nominal duration estimate without UTC/timebase proof.
    const closeResolved = resolveComparableClose(dep, input.timeframe);
    const avail = parseRevisionAvailableAtSec(dep);
    if (closeResolved.kind !== "AUTHORITATIVE_CLOSE" || closeResolved.closeSec == null || avail == null) {
      allPresent = false;
      missing.push(i);
      continue;
    }
    closeTimes.push(closeResolved.closeSec);
    availTimes.push(avail);
  }

  if (!allPresent || !closeTimes.length || !availTimes.length) {
    reasons.push("REVISION_AVAILABILITY_UNKNOWN");
    if (missing.length) reasons.push(`MISSING_DEPENDENCY_INDICES:${missing.join(",")}`);
    return {
      confirmationCloseTime,
      availableTime: availTimes.length ? Math.max(...availTimes) : null,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority:
        stepSec != null ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY" : "UNKNOWN",
      sourceRevision,
      availabilityReasonCodes: reasons,
      missingDependencyIndices: missing,
    };
  }

  const availableTime = Math.max(...availTimes);
  const evidenceUsableTime = Math.max(
    ...closeTimes,
    ...availTimes,
    ...(confirmationCloseTime != null ? [confirmationCloseTime] : []),
  );
  reasons.push("USABLE_TIME_FROM_DEPENDENCY_MAX");
  return {
    confirmationCloseTime,
    availableTime,
    evidenceUsableTime,
    availabilityStatus: "KNOWN",
    timebaseAuthority: "REVISION_AND_NOMINAL_CLOSE",
    sourceRevision,
    availabilityReasonCodes: reasons,
    missingDependencyIndices: [],
  };
}

export interface EventEvidenceAvailabilityResult {
  confirmationCloseTime: number | null;
  availableTime: number | null;
  evidenceUsableTime: number | null;
  availabilityStatus: "KNOWN" | "UNKNOWN";
  timebaseAuthority: string;
  availabilityReasonCodes: string[];
}

/**
 * Event usable time requires break revision availability, a resolved reference
 * swing with KNOWN availability, and KNOWN trend-supporting prior-swing deps.
 */
export function resolveEventEvidenceAvailability(input: {
  status: "CONFIRMED" | "CANDIDATE";
  breakOpenTimeSec: number;
  timeframe: string;
  breakCandle: MifCanonicalCandle | null;
  levelSwing: {
    swingId: string;
    availabilityStatus?: string | null;
    evidenceUsableTime?: number | null;
    priorSwingId?: string | null;
  } | null;
  /** Required when levelSwing.priorSwingId is set — unresolved ⇒ UNKNOWN. */
  priorTrendSwing: {
    swingId: string;
    availabilityStatus?: string | null;
    evidenceUsableTime?: number | null;
  } | null;
  levelSwingId: string | null;
}): EventEvidenceAvailabilityResult {
  const stepSec = resolveTimeframeDurationSec(input.timeframe);
  const confirmationCloseTime =
    input.status === "CONFIRMED" && stepSec != null
      ? input.breakOpenTimeSec + stepSec
      : null;
  const breakAvail = parseRevisionAvailableAtSec(input.breakCandle);
  const reasons: string[] = [];
  if (confirmationCloseTime != null) reasons.push("BREAK_CLOSE_ESTIMATED_NOMINAL");

  if (input.status !== "CONFIRMED") {
    reasons.push("REVISION_OR_REFERENCE_AVAILABILITY_UNKNOWN");
    return {
      confirmationCloseTime,
      availableTime: breakAvail,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority: stepSec != null ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY" : "UNKNOWN",
      availabilityReasonCodes: reasons,
    };
  }

  if (input.levelSwingId && !input.levelSwing) {
    reasons.push("REVISION_OR_REFERENCE_AVAILABILITY_UNKNOWN");
    reasons.push("UNRESOLVED_REFERENCE_SWING");
    return {
      confirmationCloseTime,
      availableTime: breakAvail,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority: stepSec != null ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY" : "UNKNOWN",
      availabilityReasonCodes: reasons,
    };
  }

  const levelKnown =
    input.levelSwing != null
    && input.levelSwing.availabilityStatus === "KNOWN"
    && typeof input.levelSwing.evidenceUsableTime === "number";

  let trendKnown = true;
  if (input.levelSwing?.priorSwingId) {
    if (
      !input.priorTrendSwing
      || input.priorTrendSwing.swingId !== input.levelSwing.priorSwingId
      || input.priorTrendSwing.availabilityStatus !== "KNOWN"
      || typeof input.priorTrendSwing.evidenceUsableTime !== "number"
    ) {
      trendKnown = false;
      reasons.push("TREND_DEPENDENCY_AVAILABILITY_UNKNOWN");
    }
  }

  const hasRevisionProof = breakAvail != null && levelKnown && trendKnown;
  if (!hasRevisionProof) {
    reasons.push("REVISION_OR_REFERENCE_AVAILABILITY_UNKNOWN");
    return {
      confirmationCloseTime,
      availableTime: breakAvail,
      evidenceUsableTime: null,
      availabilityStatus: "UNKNOWN",
      timebaseAuthority: stepSec != null ? "SERIES_NOMINAL_DURATION_ESTIMATE_ONLY" : "UNKNOWN",
      availabilityReasonCodes: reasons,
    };
  }

  const parts = [
    confirmationCloseTime,
    breakAvail,
    input.levelSwing!.evidenceUsableTime!,
    input.priorTrendSwing?.evidenceUsableTime ?? null,
  ].filter((n): n is number => typeof n === "number");
  const evidenceUsableTime = Math.max(...parts);
  reasons.push("USABLE_TIME_FROM_DEPENDENCY_MAX");
  return {
    confirmationCloseTime,
    availableTime: breakAvail,
    evidenceUsableTime,
    availabilityStatus: "KNOWN",
    timebaseAuthority: "REVISION_AND_NOMINAL_CLOSE",
    availabilityReasonCodes: reasons,
  };
}
