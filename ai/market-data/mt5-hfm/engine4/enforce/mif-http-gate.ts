/**
 * Engine 4E — quality and capability gate for direct MIF HTTP analytical work.
 * Uses requireE4Capability (the canonical consumer policy). Does not invent a second matrix.
 *
 * Evidence is the candle series the handler is about to analyze. Live routes drop a
 * still-open tip before quality is judged, so a forming bar is never scored as closed.
 * Historical routes judge the supplied bars, not the current live quote.
 */
import { createHash } from "node:crypto";
import { createE4QualityResult } from "../create-quality-result.js";
import { mapLegacyIssueToE4Finding } from "../map-legacy.js";
import type { E4CandleFormationState, E4QualityResult, E4QualityStatus } from "../types.js";
import { toE4QualityWireRest } from "../propagation/serialize.js";
import type { E4QualityWireRest } from "../propagation/types.js";
import { requireE4Capability } from "./require-capability.js";
import type { E4EnforceOutcome } from "./types.js";
import {
  type MifHttpBarEvidence,
  comparableBarCloseUtcSec,
  evaluateMifHttpBarConfirmedEligibility,
  mifHttpBarIncludedInClosedSeries,
  mifHttpSessionAuthorityForTimeframe,
} from "./mif-http-bar-eligibility.js";

export type { MifHttpBarEvidence } from "./mif-http-bar-eligibility.js";

const TF_SECONDS: Record<string, number> = {
  M1: 60,
  M2: 120,
  M3: 180,
  M4: 240,
  M5: 300,
  M6: 360,
  M10: 600,
  M12: 720,
  M15: 900,
  M20: 1200,
  M30: 1800,
  H1: 3600,
  H2: 7200,
  H3: 10800,
  H4: 14400,
  H6: 21600,
  H8: 28800,
  H12: 43200,
  D1: 86400,
  W1: 604800,
  MN: 2592000,
};

const STATUS_CODE: Record<Exclude<E4QualityStatus, "VALID">, string> = {
  DEGRADED: "HIGH_GAP_RATIO",
  STALE: "STALE_QUOTE",
  INCOMPLETE: "MISSING_TIMEFRAME",
  INVALID: "INVALID_OHLC",
  UNAVAILABLE: "FEED_UNAVAILABLE",
};

export interface MifHttpSeriesEvidence {
  timeframe: string;
  bars: readonly MifHttpBarEvidence[];
  freshness?: string | null;
}

export interface MifHttpClosedSeries {
  timeframe: string;
  bars: MifHttpBarEvidence[];
}

export interface MifHttpAnalyticalGate {
  outcome: E4EnforceOutcome;
  quality: E4QualityResult | null;
  qualityWire: E4QualityWireRest | null;
  candleFormation: E4CandleFormationState;
  /** Bars the caller may analyze. Forming tips are omitted when enforcement is active. */
  closedSeries: MifHttpClosedSeries[];
  formingTipExcluded: boolean;
  /** Per-timeframe admission status. Aggregate quality remains bound to the primary timeframe. */
  timeframeQualities: readonly { timeframe: string; status: E4QualityStatus; primary: boolean }[];
  /** Worst required-timeframe status, attributed separately from the primary quality identity. */
  aggregateQuality: {
    status: E4QualityStatus;
    offendingTimeframes: readonly string[];
  };
}

function statusRank(status: E4QualityStatus): number {
  const order: E4QualityStatus[] = [
    "INVALID",
    "UNAVAILABLE",
    "INCOMPLETE",
    "STALE",
    "DEGRADED",
    "VALID",
  ];
  const idx = order.indexOf(status);
  return idx < 0 ? 0 : idx;
}

function worse(a: E4QualityStatus, b: E4QualityStatus): E4QualityStatus {
  return statusRank(a) <= statusRank(b) ? a : b;
}

function findingsFor(status: E4QualityStatus) {
  if (status === "VALID") return [];
  return [
    mapLegacyIssueToE4Finding(
      {
        code: STATUS_CODE[status],
        severity: status === "DEGRADED" ? "warning" : "blocking",
        message: `MIF HTTP evidence ${status}`,
      },
      { forceStatusContribution: status },
    ),
  ];
}

function finite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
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

function ohlcValid(bar: MifHttpBarEvidence): boolean {
  if (!finite(bar.time) || bar.time <= 0) return false;
  if (!finite(bar.open) || !finite(bar.high) || !finite(bar.low) || !finite(bar.close)) return false;
  if (bar.high < bar.low) return false;
  if (bar.high < Math.max(bar.open, bar.close)) return false;
  if (bar.low > Math.min(bar.open, bar.close)) return false;
  return true;
}

function splitSeries(
  series: MifHttpSeriesEvidence,
  evidenceKind: "live" | "historical",
  nowSec: number,
): { closed: MifHttpBarEvidence[]; invalid: number; formation: E4CandleFormationState; tipExcluded: boolean } {
  const tf = series.timeframe.trim().toUpperCase();
  const bars = series.bars.filter((b) => b && typeof b === "object");
  if (!bars.length) {
    return { closed: [], invalid: 0, formation: "unknown", tipExcluded: false };
  }
  const sessionAuthority = mifHttpSessionAuthorityForTimeframe(tf);
  const last = bars[bars.length - 1]!;
  let tipForming = barExplicitlyForming(last);
  if (!tipForming && !barExplicitlyClosed(last) && evidenceKind === "live") {
    const closeUtc = comparableBarCloseUtcSec(last, tf);
    if (closeUtc != null) tipForming = closeUtc > nowSec;
    else tipForming = true;
  }
  if (
    !tipForming &&
    !barExplicitlyClosed(last) &&
    evidenceKind === "live" &&
    sessionAuthority === "unsupported_timeframe"
  ) {
    return { closed: [], invalid: bars.filter((b) => !ohlcValid(b)).length, formation: "unknown", tipExcluded: false };
  }
  const invalid = bars.filter((b) => !ohlcValid(b)).length;
  const eligibleClosed: MifHttpBarEvidence[] = [];
  let withheldUnproven = 0;
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i]!;
    if (!ohlcValid(bar)) continue;
    const isLiveTip = evidenceKind === "live" && i === bars.length - 1 && tipForming;
    if (isLiveTip) continue;
    const eligibility = evaluateMifHttpBarConfirmedEligibility({
      bar,
      timeframe: tf,
      nowUtcSec: nowSec,
      evidenceKind,
      // P02-F002 — historical (and explicit strict) paths require revision availability proof.
      requireRevisionAvailability: evidenceKind === "historical",
    });
    if (mifHttpBarIncludedInClosedSeries(eligibility)) eligibleClosed.push(bar);
    else if (
      eligibility === "unknown_provenance"
      || eligibility === "future_unconfirmed"
      || eligibility === "revision_unavailable"
    ) {
      withheldUnproven += 1;
    }
  }
  if (evidenceKind === "live" && sessionAuthority === "unsupported_timeframe" && !barExplicitlyClosed(last) && !tipForming) {
    return { closed: [], invalid, formation: "unknown", tipExcluded: false };
  }
  if (tipForming && eligibleClosed.length === 0) {
    return { closed: [], invalid, formation: "forming", tipExcluded: true };
  }
  if (tipForming) {
    return { closed: eligibleClosed, invalid, formation: eligibleClosed.length ? "closed" : "forming", tipExcluded: true };
  }
  if (withheldUnproven > 0 && eligibleClosed.length === 0) {
    return { closed: [], invalid, formation: "unknown", tipExcluded: false };
  }
  return {
    closed: eligibleClosed,
    invalid,
    formation: eligibleClosed.length ? "closed" : "unknown",
    tipExcluded: false,
  };
}

function seriesStatus(input: {
  present: boolean;
  closedCount: number;
  invalid: number;
  freshness?: string | null;
}): E4QualityStatus {
  if (!input.present) return "UNAVAILABLE";
  if (input.invalid > 0 && input.closedCount === 0) return "INVALID";
  if (input.closedCount === 0) return "INCOMPLETE";
  const fresh = String(input.freshness || "");
  if (/stale/i.test(fresh)) return "STALE";
  if (/degrad|gap/i.test(fresh)) return "DEGRADED";
  if (input.invalid > 0) return "DEGRADED";
  return "VALID";
}

export function evaluateMifHttpAnalyticalGate(input: {
  symbol: string;
  timeframes: readonly string[];
  series: readonly MifHttpSeriesEvidence[];
  capability?: string;
  mifNativeStatus?: string | null;
  evidenceKind: "live" | "historical";
  sourceId?: string;
  expectedSymbol?: string | null;
  expectedSnapshotHash?: string | null;
  nowMs?: number;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
  /** When set, quality identity binds to this primary timeframe rather than request order. */
  primaryTimeframe?: string | null;
}): MifHttpAnalyticalGate {
  const symbol = String(input.symbol || "").trim().toUpperCase();
  const required = (input.timeframes.length ? input.timeframes : input.series.map((s) => s.timeframe))
    .map((tf) => String(tf || "").trim().toUpperCase())
    .filter(Boolean);
  const nowMs = input.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const byTf = new Map<string, MifHttpSeriesEvidence>();
  for (const row of input.series) {
    const tf = String(row.timeframe || "").trim().toUpperCase();
    if (tf) byTf.set(tf, row);
  }

  let rolled: E4QualityStatus = required.length ? "VALID" : "UNAVAILABLE";
  let formation: E4CandleFormationState = "closed";
  let tipExcluded = false;
  const closedSeries: MifHttpClosedSeries[] = [];
  const timeframeQualities: { timeframe: string; status: E4QualityStatus; primary: boolean }[] = [];

  const tfs = required.length ? required : [...byTf.keys()];
  if (!tfs.length) {
    rolled = "UNAVAILABLE";
    formation = "unknown";
  }

  for (const tf of tfs) {
    const row = byTf.get(tf);
    if (!row) {
      rolled = worse(rolled, "UNAVAILABLE");
      formation = "unknown";
      timeframeQualities.push({ timeframe: tf, status: "UNAVAILABLE", primary: false });
      continue;
    }
    const split = splitSeries(row, input.evidenceKind, nowSec);
    if (split.tipExcluded) tipExcluded = true;
    if (split.formation === "unknown") formation = "unknown";
    else if (split.formation === "forming" && formation !== "unknown") formation = "forming";
    const status = seriesStatus({
      present: true,
      closedCount: split.closed.length,
      invalid: split.invalid,
      freshness: row.freshness,
    });
    rolled = worse(rolled, status);
    closedSeries.push({ timeframe: tf, bars: split.closed });
    timeframeQualities.push({ timeframe: tf, status, primary: false });
  }

  const identityPayload = {
    symbol,
    tfs,
    bars: closedSeries.map((s) => ({
      tf: s.timeframe,
      n: s.bars.length,
      first: s.bars[0]?.time ?? null,
      last: s.bars[s.bars.length - 1]?.time ?? null,
    })),
    kind: input.evidenceKind,
  };
  const snapshotHash = createHash("sha256").update(JSON.stringify(identityPayload)).digest("hex");
  const sourceId = String(input.sourceId || `mif-http:${input.evidenceKind}:${symbol}`).trim();
  const requestedPrimary = String(input.primaryTimeframe || "").trim().toUpperCase();
  const primary = requestedPrimary || tfs[0] || null;
  if (requestedPrimary && !tfs.includes(requestedPrimary)) {
    rolled = worse(rolled, "UNAVAILABLE");
  }
  const primarySeries = closedSeries.find((s) => s.timeframe === primary) ?? null;
  const lastClosed = primarySeries?.bars[primarySeries.bars.length - 1];
  for (const row of timeframeQualities) row.primary = row.timeframe === primary;
  if (requestedPrimary && !timeframeQualities.some((row) => row.timeframe === requestedPrimary)) {
    timeframeQualities.push({ timeframe: requestedPrimary, status: "UNAVAILABLE", primary: true });
  }

  const primaryStatus: E4QualityStatus = timeframeQualities.find((row) => row.timeframe === primary)?.status
    ?? (primary ? "UNAVAILABLE" : rolled);

  const qualityFor = (
    timeframe: string | null,
    status: E4QualityStatus,
    lastBar: MifHttpBarEvidence | undefined,
  ): E4QualityResult | null => {
    if (!symbol || !sourceId) return null;
    try {
      return createE4QualityResult({
        dataKind: "candle_series",
        symbol,
        timeframe,
        sourceId,
        evaluatedAtMs: nowMs,
        findings: findingsFor(status),
        freshness: {
          snapshotAgeSec: null,
          tickAgeSec: null,
          receiptAgeSec: null,
          tipAgeSec: null,
          quoteFreshnessStatus: null,
          marketSessionState: null,
          feedAvailability: status === "UNAVAILABLE" ? "UNAVAILABLE" : "AVAILABLE",
          feedProcessStates: [],
        },
        integrity: {
          ohlcValid: status === "INVALID" ? false : status === "UNAVAILABLE" ? null : true,
          duplicatesDetected: false,
          conflictingRevision: false,
          utcProvenanceTrusted: null,
          sourceIdPreserved: true,
          c7Verdict: null,
        },
        lineage: {
          providerId: "HFM_MT5",
          sourceId,
          snapshotHash,
          candleIdentity:
            lastBar && finite(lastBar.time) && timeframe
              ? {
                  symbol,
                  timeframe,
                  brokerOpenTimeSec: lastBar.time,
                  revisionId: `${timeframe}:${lastBar.time}`,
                }
              : null,
        },
      });
    } catch {
      return null;
    }
  };

  const quality = !symbol
    ? null
    : qualityFor(primary, primaryStatus, lastClosed);

  const consumedFormation: E4CandleFormationState =
    formation === "forming" && closedSeries.some((s) => s.bars.length > 0) ? "closed" : formation;

  let outcome = requireE4Capability({
    quality,
    consumer: "mif_orchestration",
    capability: input.capability || "mif_normal",
    expectedSymbol: input.expectedSymbol ?? symbol,
    expectedSourceId: quality ? sourceId : symbol ? sourceId : null,
    expectedTimeframe: quality?.timeframe ?? null,
    expectedSnapshotHash: input.expectedSnapshotHash ?? null,
    candleFormation: quality ? consumedFormation : "unknown",
    mifNativeStatus: input.mifNativeStatus,
    nowMs,
    env: input.env,
  });

  const offendingTimeframes: string[] = [];
  for (const row of timeframeQualities) {
    if (!primary || row.timeframe === primary || row.status === "VALID") continue;
    offendingTimeframes.push(`${row.timeframe}:${row.status}`);
    if (!outcome.enforcementActive) continue;
    const secondarySeries = closedSeries.find((series) => series.timeframe === row.timeframe);
    const secondaryLast = secondarySeries?.bars[secondarySeries.bars.length - 1];
    const secondaryQuality = qualityFor(row.timeframe, row.status, secondaryLast);
    const secondaryOutcome = requireE4Capability({
      quality: secondaryQuality,
      consumer: "mif_orchestration",
      capability: input.capability || "mif_normal",
      expectedSymbol: input.expectedSymbol ?? symbol,
      expectedSourceId: secondaryQuality ? sourceId : null,
      expectedTimeframe: row.timeframe,
      expectedSnapshotHash: input.expectedSnapshotHash ?? null,
      candleFormation: secondaryQuality ? consumedFormation : "unknown",
      mifNativeStatus: input.mifNativeStatus,
      nowMs,
      env: input.env,
    });
    if (!secondaryOutcome.allowed && outcome.allowed) {
      outcome = {
        ...secondaryOutcome,
        reasonCodes: [
          ...secondaryOutcome.reasonCodes,
          `E4_SECONDARY_TIMEFRAME:${row.timeframe}:${row.status}`,
        ],
        userExplanation: `${secondaryOutcome.userExplanation} Offending timeframe ${row.timeframe} is ${row.status}.`,
      };
    } else if (!secondaryOutcome.allowed) {
      outcome = {
        ...outcome,
        reasonCodes: [
          ...outcome.reasonCodes,
          `E4_SECONDARY_TIMEFRAME:${row.timeframe}:${row.status}`,
        ],
      };
    }
  }

  const exposeClosed = outcome.enforcementActive ? closedSeries : input.series.map((s) => ({
    timeframe: String(s.timeframe || "").trim().toUpperCase(),
    bars: [...s.bars],
  }));

  return {
    outcome,
    quality,
    qualityWire: quality ? toE4QualityWireRest(quality) : null,
    candleFormation: consumedFormation,
    closedSeries: exposeClosed,
    formingTipExcluded: outcome.enforcementActive && tipExcluded,
    timeframeQualities,
    aggregateQuality: {
      status: rolled,
      offendingTimeframes,
    },
  };
}

export function mifAnalyticalRefusalBody(gate: MifHttpAnalyticalGate): Record<string, unknown> {
  return {
    ok: false,
    error: {
      code: "E4_POLICY_DENIED",
      message: gate.outcome.userExplanation,
    },
    e4Quality: gate.qualityWire,
    e4TimeframeQualities: gate.timeframeQualities,
    e4AggregateQuality: gate.aggregateQuality,
    e4Policy: gate.outcome.wire,
    decision: gate.outcome.decision,
    reasonCodes: gate.outcome.reasonCodes,
    candleFormation: gate.candleFormation,
    analyticalComputation: "skipped",
    persisted: false,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

/** Stored-run claims (ranking, probability, MIF model calls) with no fresh candle series. */
export function evaluateStoredMifClaimGate(input: {
  symbol: string;
  dataQualityStatus?: string | null;
  candleFormation?: E4CandleFormationState | null;
  capability?: string;
  consumer?: "mif_orchestration" | "openai";
  phase2Approved?: boolean | null;
  phase2Status?: string | null;
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>;
}): MifHttpAnalyticalGate {
  const symbol = String(input.symbol || "").trim().toUpperCase();
  const raw = String(input.dataQualityStatus || "").trim().toUpperCase();
  const mapped: E4QualityStatus | null =
    raw === "VALID"
      ? "VALID"
      : raw === "WARNING" || raw === "DEGRADED"
        ? "DEGRADED"
        : raw === "STALE"
          ? "STALE"
          : raw === "INCOMPLETE"
            ? "INCOMPLETE"
            : raw === "BLOCKED" || raw === "INVALID" || raw === "FAILED"
              ? "INVALID"
              : raw === "MISSING" || raw === "UNAVAILABLE"
                ? "UNAVAILABLE"
                : null;
  const sourceId = `mif-stored:${symbol || "unknown"}`;
  let quality: E4QualityResult | null = null;
  if (symbol && mapped) {
    try {
      quality = createE4QualityResult({
        dataKind: "analysis_context",
        symbol,
        timeframe: null,
        sourceId,
        evaluatedAtMs: Date.now(),
        findings: findingsFor(mapped),
        freshness: {
          snapshotAgeSec: null,
          tickAgeSec: null,
          receiptAgeSec: null,
          tipAgeSec: null,
          quoteFreshnessStatus: null,
          marketSessionState: null,
          feedAvailability: mapped === "UNAVAILABLE" ? "UNAVAILABLE" : "AVAILABLE",
          feedProcessStates: [],
        },
        integrity: {
          ohlcValid: mapped === "INVALID" ? false : null,
          duplicatesDetected: false,
          conflictingRevision: false,
          utcProvenanceTrusted: null,
          sourceIdPreserved: true,
          c7Verdict: null,
        },
        lineage: { providerId: "HFM_MT5", sourceId },
      });
    } catch {
      quality = null;
    }
  }
  const formation = input.candleFormation ?? "unknown";
  const consumer = input.consumer ?? "mif_orchestration";
  const outcome = requireE4Capability({
    quality,
    consumer,
    capability: input.capability || (consumer === "openai" ? "openai_analysis" : "mif_normal"),
    expectedSymbol: symbol || null,
    expectedSourceId: quality ? sourceId : null,
    candleFormation: formation,
    mifNativeStatus: raw || null,
    phase2Approval:
      consumer === "openai"
        ? {
            approvedForAiReasoning: input.phase2Approved === true,
            phase2Status: input.phase2Status ?? null,
          }
        : null,
    env: input.env,
  });
  return {
    outcome,
    quality,
    qualityWire: quality ? toE4QualityWireRest(quality) : null,
    candleFormation: formation,
    closedSeries: [],
    formingTipExcluded: false,
    timeframeQualities: [],
    aggregateQuality: {
      status: mapped ?? "UNAVAILABLE",
      offendingTimeframes: [],
    },
  };
}
