/**
 * Phase 5 Step 5.2 — deterministic regime classifiers (direction / structure / volatility).
 * C28 accumulated same-kind pairs (not uninterrupted streaks).
 * C29 descriptive envelope; containment not used for analytical ranging qualification.
 * C30 causal prior ATR freeze.
 * C31 ATR-ratio volatility (not percentiles); tip included in baseline.
 */
import { createHash } from "node:crypto";
import type { StructureCandle, StructureSwing } from "../../../../../forex-structure/types.js";
import { atrAt } from "../../../../../forex-ai/automated-trading/auto-engine/strategy/evaluate.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import {
  authoritativeComparableCloseSec,
  parseRevisionAvailableAtSec,
} from "../market-structure/evidence-availability.js";
import { confirmedOnly, isClosedCandle } from "../patterns/geometry.js";
import type {
  MifBreakoutEvidence,
  MifMarketRegimePolicy,
  MifRangeEvidence,
  MifRegimeCompositeLabel,
  MifRegimeDirection,
  MifRegimeStructure,
  MifRegimeVolatility,
  MifTrendEvidence,
  MifVolatilityEvidence,
} from "./types.js";

/** Confirmation usable time = max(authoritative close, revision availability). */
export function resolveBreakoutConfirmationUsableTime(
  confirmationCandle: StructureCandle | null | undefined,
  timeframe: string,
): {
  confirmationOccurrenceOpenTimeSec: number | null;
  authoritativeComparableCloseSec: number | null;
  revisionAvailableAtSec: number | null;
  confirmationUsableTime: number | null;
} {
  if (!confirmationCandle) {
    return {
      confirmationOccurrenceOpenTimeSec: null,
      authoritativeComparableCloseSec: null,
      revisionAvailableAtSec: null,
      confirmationUsableTime: null,
    };
  }
  const open = confirmationCandle.time;
  // Prefer adapter-stamped authoritative comparable close. Do not re-resolve via a
  // StructureCandle→MifCanonicalCandle cast (structure uses `.time`, not openTimeSec).
  let closeAuth: number | null = null;
  if (
    confirmationCandle.comparableCloseKind === "AUTHORITATIVE_CLOSE"
    && typeof confirmationCandle.comparableCloseSec === "number"
    && Number.isFinite(confirmationCandle.comparableCloseSec)
  ) {
    closeAuth = confirmationCandle.comparableCloseSec;
  } else {
    const reconstructed = {
      openTimeSec: confirmationCandle.time,
      closeTimeSec: confirmationCandle.closeTimeSec ?? null,
      timebase: confirmationCandle.timebase ?? null,
      timestampNormalizationStatus: confirmationCandle.timestampNormalizationStatus ?? null,
      brokerUtcOffsetSec: confirmationCandle.brokerUtcOffsetSec ?? null,
      openTimeUtc: confirmationCandle.openTimeUtc ?? null,
      availableAt: confirmationCandle.availableAt ?? null,
      availableAtUtcSec: confirmationCandle.availableAtUtcSec ?? null,
    } as MifCanonicalCandle;
    closeAuth = authoritativeComparableCloseSec(reconstructed, timeframe);
  }
  const avail = parseRevisionAvailableAtSec(confirmationCandle);
  const usable =
    closeAuth != null && avail != null && Number.isFinite(closeAuth) && Number.isFinite(avail)
      ? Math.max(closeAuth, avail)
      : null;
  return {
    confirmationOccurrenceOpenTimeSec: open,
    authoritativeComparableCloseSec: closeAuth,
    revisionAvailableAtSec: avail,
    confirmationUsableTime: usable,
  };
}

function closedOnly(candles: readonly StructureCandle[]): StructureCandle[] {
  return candles.filter((c) => isClosedCandle(c));
}

function swingsInLookbackWindow(
  swings: readonly StructureSwing[],
  lookbackStartTime: number,
): StructureSwing[] {
  // Include one prior same-kind anchor before the window when needed for the first in-window comparison.
  const confirmed = confirmedOnly(swings);
  const inWindow = confirmed.filter((s) => s.time >= lookbackStartTime);
  if (inWindow.length === 0) return [];
  const highs = confirmed.filter((s) => s.kind === "HIGH");
  const lows = confirmed.filter((s) => s.kind === "LOW");
  const firstIn = inWindow[0]!;
  const priorHigh = [...highs].reverse().find((s) => s.time < firstIn.time);
  const priorLow = [...lows].reverse().find((s) => s.time < firstIn.time);
  const extras: StructureSwing[] = [];
  if (priorHigh && !inWindow.some((s) => s.time === priorHigh.time && s.kind === "HIGH")) {
    extras.push(priorHigh);
  }
  if (priorLow && !inWindow.some((s) => s.time === priorLow.time && s.kind === "LOW")) {
    extras.push(priorLow);
  }
  return [...extras, ...inWindow].sort((a, b) => a.time - b.time || a.index - b.index);
}

export function classifyTrend(input: {
  swings: readonly StructureSwing[];
  candles: readonly StructureCandle[];
  atr: number;
  policy: MifMarketRegimePolicy;
}): MifTrendEvidence {
  const closed = closedOnly(input.candles);
  const look = closed.slice(-input.policy.lookbackBars);
  const lookbackStart = look.length > 0 ? look[0]!.time : Number.POSITIVE_INFINITY;
  const swings = swingsInLookbackWindow(input.swings, lookbackStart);
  const highs = swings.filter((s) => s.kind === "HIGH");
  const lows = swings.filter((s) => s.kind === "LOW");

  let higherHighs = 0;
  let lowerHighs = 0;
  for (let i = 1; i < highs.length; i++) {
    if (highs[i]!.price > highs[i - 1]!.price) higherHighs++;
    else if (highs[i]!.price < highs[i - 1]!.price) lowerHighs++;
  }
  let higherLows = 0;
  let lowerLows = 0;
  for (let i = 1; i < lows.length; i++) {
    if (lows[i]!.price > lows[i - 1]!.price) higherLows++;
    else if (lows[i]!.price < lows[i - 1]!.price) lowerLows++;
  }

  let displacement: number | null = null;
  let displacementAtr: number | null = null;
  if (look.length >= 2) {
    displacement = look[look.length - 1]!.close - look[0]!.close;
    displacementAtr = input.atr > 0 ? displacement / input.atr : null;
  }

  const upPairs = Math.min(higherHighs, higherLows);
  const downPairs = Math.min(lowerHighs, lowerLows);
  const upOk =
    upPairs >= input.policy.minTrendSwingPairs
    && displacementAtr != null
    && displacementAtr >= input.policy.minTrendDisplacementAtr;
  const downOk =
    downPairs >= input.policy.minTrendSwingPairs
    && displacementAtr != null
    && displacementAtr <= -input.policy.minTrendDisplacementAtr;

  let directionHint: MifRegimeDirection = "NEUTRAL";
  // Evaluate both-side conflict before directional certainty (P05-F002/C28).
  if (upOk && downOk) {
    directionHint = "UNKNOWN";
  } else if (
    upPairs >= input.policy.minTrendSwingPairs
    && downPairs >= input.policy.minTrendSwingPairs
    && Math.abs(upPairs - downPairs) <= 1
  ) {
    directionHint = "UNKNOWN";
  } else if (upOk) {
    directionHint = "UP";
  } else if (downOk) {
    directionHint = "DOWN";
  } else if (upPairs > 0 && downPairs > 0 && Math.abs(upPairs - downPairs) <= 1) {
    directionHint = "UNKNOWN";
  }

  return {
    higherHighs,
    higherLows,
    lowerHighs,
    lowerLows,
    displacement,
    displacementAtr,
    persistenceBars: look.length,
    directionHint,
  };
}

export function classifyRange(input: {
  candles: readonly StructureCandle[];
  atr: number;
  policy: MifMarketRegimePolicy;
  trend: MifTrendEvidence;
}): MifRangeEvidence {
  const closed = closedOnly(input.candles).slice(-input.policy.lookbackBars);
  if (closed.length < 5) {
    return {
      high: null,
      low: null,
      width: null,
      widthAtr: null,
      containmentRatio: null,
      displacementAtr: input.trend.displacementAtr,
    };
  }
  const high = Math.max(...closed.map((c) => c.high));
  const low = Math.min(...closed.map((c) => c.low));
  const width = high - low;
  const widthAtr = input.atr > 0 ? width / input.atr : null;
  // Descriptive envelope containment (tautological for closes in same window).
  // Retained for readback only — NOT used for analytical ranging qualification (P05-F001 Approach A).
  const midBand = (high + low) / 2;
  const half = width / 2;
  let inside = 0;
  for (const c of closed) {
    if (c.close >= midBand - half && c.close <= midBand + half) inside++;
  }
  const containmentRatio = inside / closed.length;
  return {
    high,
    low,
    width,
    widthAtr,
    containmentRatio,
    displacementAtr: input.trend.displacementAtr,
  };
}

type BreakoutAttempt = {
  direction: MifRegimeDirection;
  boundary: number;
  breakCandle: StructureCandle;
  confirmationCandle: StructureCandle | null;
  atrAnchor: number;
  buffer: number;
  priorEndTime: number;
  breakIndex: number;
  follow: number;
  failed: boolean;
  confirmationOccurrenceOpenTimeSec: number | null;
  confirmationUsableTime: number | null;
  historicallyConfirmed: boolean;
};

function evaluateBreakoutAttempt(input: {
  closed: StructureCandle[];
  prior: StructureCandle[];
  priorHigh: number;
  priorLow: number;
  atrPeriod: number;
  policy: MifMarketRegimePolicy;
  /** Candidate break bar — evaluated only at this tip (O(1) break check). */
  breakIndex: number;
  timeframe: string;
  consumerAsOfSec?: number | null;
}): BreakoutAttempt | null {
  const priorEndIndex = input.breakIndex - 1;
  if (priorEndIndex < input.atrPeriod) return null;
  const breakCandle = input.closed[input.breakIndex];
  if (!breakCandle) return null;

  const highs = input.closed.map((c) => c.high);
  const lows = input.closed.map((c) => c.low);
  const closes = input.closed.map((c) => c.close);
  const atrAnchor = atrAt(highs, lows, closes, input.atrPeriod, priorEndIndex);
  if (atrAnchor == null || !(atrAnchor > 0) || !Number.isFinite(atrAnchor)) return null;

  const priorDisp = input.prior[input.prior.length - 1]!.close - input.prior[0]!.close;
  if (Math.abs(priorDisp) / atrAnchor > input.policy.minTrendDisplacementAtr) {
    return null;
  }

  const buf = input.policy.breakoutBufferAtr * atrAnchor;
  let direction: MifRegimeDirection = "NEUTRAL";
  let boundary: number | null = null;
  if (breakCandle.close > input.priorHigh + buf) {
    direction = "UP";
    boundary = input.priorHigh;
  } else if (breakCandle.close < input.priorLow - buf) {
    direction = "DOWN";
    boundary = input.priorLow;
  } else {
    return null;
  }

  const post = input.closed.slice(input.breakIndex + 1);
  let follow = 0;
  let failed = false;
  let confirmationCandle: StructureCandle | null = null;
  let historicallyConfirmed = false;
  for (const c of post.slice(0, input.policy.breakoutFailBars)) {
    if (direction === "UP") {
      if (c.close > boundary + buf) {
        follow++;
        if (follow >= input.policy.breakoutConfirmBars && confirmationCandle == null) {
          confirmationCandle = c;
          historicallyConfirmed = true;
        }
      }
      if (c.close < boundary - buf) {
        failed = true;
        break;
      }
    } else {
      if (c.close < boundary - buf) {
        follow++;
        if (follow >= input.policy.breakoutConfirmBars && confirmationCandle == null) {
          confirmationCandle = c;
          historicallyConfirmed = true;
        }
      }
      if (c.close > boundary + buf) {
        failed = true;
        break;
      }
    }
  }

  const usable = resolveBreakoutConfirmationUsableTime(confirmationCandle, input.timeframe);
  let confirmationUsableTime = usable.confirmationUsableTime;
  // Consumer cutoff: usable time after as-of cannot establish confirmed usable time.
  if (
    confirmationUsableTime != null
    && input.consumerAsOfSec != null
    && Number.isFinite(input.consumerAsOfSec)
    && confirmationUsableTime > input.consumerAsOfSec
  ) {
    confirmationUsableTime = null;
  }

  return {
    direction,
    boundary,
    breakCandle,
    confirmationCandle,
    atrAnchor,
    buffer: buf,
    priorEndTime: input.prior[input.prior.length - 1]!.time,
    breakIndex: input.breakIndex,
    follow,
    failed,
    confirmationOccurrenceOpenTimeSec: usable.confirmationOccurrenceOpenTimeSec,
    confirmationUsableTime,
    // Retain historical confirmation when a later failure changes current state.
    historicallyConfirmed,
  };
}

/** Current applicability uses the justified confirm/fail observation window only. */
function isBreakoutCurrentlyApplicable(
  attempt: BreakoutAttempt,
  tipIndex: number,
  policy: MifMarketRegimePolicy,
): boolean {
  return tipIndex <= attempt.breakIndex + policy.breakoutFailBars;
}

export function classifyBreakout(input: {
  candles: readonly StructureCandle[];
  /** Tip ATR (diagnostics only); occurrence threshold uses prior-end ATR. */
  atr: number;
  atrPeriod: number;
  policy: MifMarketRegimePolicy;
  range: MifRangeEvidence;
  providerSymbol?: string;
  timeframe?: string;
  consumerAsOfSec?: number | null;
}): MifBreakoutEvidence {
  const empty: MifBreakoutEvidence = {
    state: "NONE",
    direction: "NEUTRAL",
    boundary: null,
    breakCandleOpenTimeSec: null,
    displacementAtr: null,
    followThroughBars: 0,
    atrAnchor: null,
    buffer: null,
    occurrenceIdentity: null,
    confirmationUsableTime: null,
    historicallyConfirmed: false,
    insufficientPrior: false,
  };
  if (input.range.high == null || input.range.low == null) return empty;

  const closed = closedOnly(input.candles);
  const lookback = input.policy.lookbackBars;
  if (closed.length < lookback + 1) {
    return { ...empty, insufficientPrior: true };
  }

  const timeframe = input.timeframe ?? "H1";
  // Bounded causal scan: O(n) break checks; ATR only at candidate break indices.
  // Do not stop at the first historical non-failed attempt — current applicability
  // is decided against the tip using the justified confirm/fail window.
  const attempts: BreakoutAttempt[] = [];
  for (let i = lookback; i < closed.length; i++) {
    if (i - 1 < input.atrPeriod) continue;
    const prior = closed.slice(i - lookback, i);
    if (prior.length < lookback) continue;
    const priorHigh = Math.max(...prior.map((c) => c.high));
    const priorLow = Math.min(...prior.map((c) => c.low));
    const attempt = evaluateBreakoutAttempt({
      closed,
      prior,
      priorHigh,
      priorLow,
      atrPeriod: input.atrPeriod,
      policy: input.policy,
      breakIndex: i,
      timeframe,
      consumerAsOfSec: input.consumerAsOfSec,
    });
    if (!attempt) continue;
    attempts.push(attempt);
  }

  if (!attempts.length) return empty;

  const tipIndex = closed.length - 1;
  const anyHistoricalConfirm = attempts.some((a) => a.historicallyConfirmed);
  const currentAttempts = attempts.filter((a) =>
    isBreakoutCurrentlyApplicable(a, tipIndex, input.policy),
  );
  // Prefer progressed current attempts (confirm/fail/follow) so a tip-as-break
  // against an inflated prior does not eclipse a still-applicable confirmed occurrence.
  const progressed = currentAttempts.filter(
    (a) => a.historicallyConfirmed || a.failed || a.follow > 0,
  );
  const selected =
    progressed.length > 0
      ? progressed[progressed.length - 1]!
      : currentAttempts.length > 0
        ? currentAttempts[currentAttempts.length - 1]!
        : null;

  if (!selected) {
    // Expired historical confirmation is retained without remaining current CONFIRMED.
    const last = attempts[attempts.length - 1]!;
    const occurrenceIdentity = createHash("sha256")
      .update(
        JSON.stringify({
          providerSymbol: input.providerSymbol ?? null,
          timeframe,
          boundary: last.boundary,
          direction: last.direction,
          breakCandleOpenTimeSec: last.breakCandle.time,
          atrAnchor: last.atrAnchor,
          buffer: last.buffer,
          priorEndTime: last.priorEndTime,
          // Occurrence identity binds break observation revision + prior deps only.
          // Confirmation is state evolution of the same occurrence.
          sourceRevision: last.breakCandle.sourceRevision ?? null,
        }),
        "utf8",
      )
      .digest("hex");
    return {
      ...empty,
      historicallyConfirmed: anyHistoricalConfirm,
      occurrenceIdentity: anyHistoricalConfirm ? occurrenceIdentity : null,
      confirmationUsableTime: null,
    };
  }

  const disp =
    selected.atrAnchor > 0
      ? (selected.direction === "UP"
        ? (selected.breakCandle.close - selected.boundary) / selected.atrAnchor
        : (selected.boundary - selected.breakCandle.close) / selected.atrAnchor)
      : null;

  const occurrenceIdentity = createHash("sha256")
    .update(
      JSON.stringify({
        providerSymbol: input.providerSymbol ?? null,
        timeframe,
        boundary: selected.boundary,
        direction: selected.direction,
        breakCandleOpenTimeSec: selected.breakCandle.time,
        atrAnchor: selected.atrAnchor,
        buffer: selected.buffer,
        priorEndTime: selected.priorEndTime,
        sourceRevision: selected.breakCandle.sourceRevision ?? null,
      }),
      "utf8",
    )
    .digest("hex");

  const confirmedNow =
    selected.historicallyConfirmed && selected.confirmationUsableTime != null;

  const base = {
    direction: selected.direction,
    boundary: selected.boundary,
    breakCandleOpenTimeSec: selected.breakCandle.time,
    displacementAtr: disp,
    followThroughBars: selected.follow,
    atrAnchor: selected.atrAnchor,
    buffer: selected.buffer,
    occurrenceIdentity,
    confirmationUsableTime: selected.confirmationUsableTime,
    historicallyConfirmed: selected.historicallyConfirmed || anyHistoricalConfirm,
    insufficientPrior: false,
  };

  if (selected.failed) {
    return { ...base, state: "FAILED" };
  }
  if (confirmedNow) {
    return { ...base, state: "CONFIRMED" };
  }
  if (selected.historicallyConfirmed && selected.confirmationUsableTime == null) {
    // Price follow-through without usable-time authority → not confirmed current.
    return { ...base, state: "POTENTIAL" };
  }
  if (selected.follow > 0 || selected.breakCandle) {
    return { ...base, state: "POTENTIAL" };
  }
  return { ...base, state: "NONE" };
}

export function classifyVolatility(input: {
  candles: readonly StructureCandle[];
  atr: number;
  atrPeriod: number;
  policy: MifMarketRegimePolicy;
}): MifVolatilityEvidence {
  const closed = closedOnly(input.candles);
  const highs = closed.map((c) => c.high);
  const lows = closed.map((c) => c.low);
  const closes = closed.map((c) => c.close);

  const baselineSamples: number[] = [];
  const start = Math.max(input.atrPeriod, closed.length - input.policy.atrBaselineLookback);
  for (let i = start; i < closed.length; i++) {
    const v = atrAt(highs, lows, closes, input.atrPeriod, i);
    if (v != null && v > 0) baselineSamples.push(v);
  }
  const atrBaseline =
    baselineSamples.length > 0
      ? baselineSamples.reduce((a, b) => a + b, 0) / baselineSamples.length
      : null;
  const atrFinite = Number.isFinite(input.atr) && input.atr > 0;
  const atrRatio =
    atrFinite && atrBaseline != null && atrBaseline > 0 ? input.atr / atrBaseline : null;

  const minSamples = Math.min(input.atrPeriod, input.policy.atrBaselineLookback);
  const independentlyApplicable =
    atrRatio != null
    && baselineSamples.length >= minSamples;

  let classification: MifRegimeVolatility = "UNKNOWN";
  if (atrRatio != null && independentlyApplicable) {
    if (atrRatio <= input.policy.volLowMax) classification = "LOW";
    else if (atrRatio <= input.policy.volNormalMax) classification = "NORMAL";
    else if (atrRatio <= input.policy.volHighMax) classification = "HIGH";
    else classification = "EXTREME";
  }

  return {
    atr: input.atr,
    atrBaseline,
    atrRatio,
    classification,
    baselineSampleCount: baselineSamples.length,
    independentlyApplicable,
  };
}

export function resolveStructure(input: {
  trend: MifTrendEvidence;
  range: MifRangeEvidence;
  breakout: MifBreakoutEvidence;
  policy: MifMarketRegimePolicy;
  previousStructure?: MifRegimeStructure | null;
}): {
  structure: MifRegimeStructure;
  direction: MifRegimeDirection;
  conflicting: boolean;
} {
  const { trend, range, breakout, policy } = input;
  let conflicting = false;

  const trending =
    (trend.directionHint === "UP" || trend.directionHint === "DOWN")
    && trend.displacementAtr != null
    && Math.abs(trend.displacementAtr) >= policy.minTrendDisplacementAtr;

  const rangeGeometryOk =
    range.widthAtr != null
    && range.widthAtr >= policy.minRangeWidthAtr
    && range.widthAtr <= policy.maxRangeWidthAtr
    && range.displacementAtr != null
    && Math.abs(range.displacementAtr) <= policy.maxRangeDisplacementAtr;

  const ranging = rangeGeometryOk && trend.directionHint === "NEUTRAL";

  // Confirmed breakout wins only when not already a sustained trend.
  if (breakout.state === "CONFIRMED" && !trending) {
    return {
      structure: "BREAKOUT",
      direction: breakout.direction,
      conflicting: false,
    };
  }

  if (trending && rangeGeometryOk && (trend.directionHint === "UP" || trend.directionHint === "DOWN")) {
    // Reachable conflict: strong trend with range-like width/displacement geometry.
    conflicting = true;
    return { structure: "UNSTABLE", direction: "UNKNOWN", conflicting };
  }

  if (breakout.state === "FAILED") {
    return {
      structure: ranging ? "RANGING" : "TRANSITION",
      direction: ranging ? "NEUTRAL" : "UNKNOWN",
      conflicting: false,
    };
  }

  if (trending) {
    return {
      structure: "TRENDING",
      direction: trend.directionHint,
      conflicting: false,
    };
  }

  if (ranging) {
    return { structure: "RANGING", direction: "NEUTRAL", conflicting: false };
  }

  if (breakout.state === "POTENTIAL") {
    return {
      structure: "TRANSITION",
      direction: breakout.direction,
      conflicting: false,
    };
  }

  if (trend.directionHint === "UNKNOWN") {
    return { structure: "UNSTABLE", direction: "UNKNOWN", conflicting: true };
  }

  if (rangeGeometryOk && trend.directionHint === "NEUTRAL") {
    return { structure: "RANGING", direction: "NEUTRAL", conflicting: false };
  }

  return { structure: "TRANSITION", direction: trend.directionHint, conflicting: false };
}

/**
 * Optional compatibility hold. Stateless production should publish candidateStructure.
 * Held BREAKOUT without current breakout evidence is not treated as confirmed current breakout.
 */
export function applyHysteresis(input: {
  candidate: MifRegimeStructure;
  previous: MifRegimeStructure | null | undefined;
  persistBars: number;
  sameCandidateStreak: number;
  currentBreakoutState?: MifBreakoutEvidence["state"];
  currentDirection?: MifRegimeDirection;
  previousDirection?: MifRegimeDirection | null;
}): { structure: MifRegimeStructure; hysteresisHeld: boolean; candidateStructure: MifRegimeStructure } {
  const candidate = input.candidate;
  if (!input.previous || input.previous === candidate) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  if (input.sameCandidateStreak >= input.persistBars) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  const breakoutState = input.currentBreakoutState ?? "NONE";
  const heldBreakoutInvalid =
    input.previous === "BREAKOUT"
    && (breakoutState === "NONE" || breakoutState === "POTENTIAL" || breakoutState === "FAILED");
  const heldTrendOpposed =
    input.previous === "TRENDING"
    && candidate === "TRENDING"
    && input.currentDirection != null
    && input.previousDirection != null
    && input.currentDirection !== input.previousDirection
    && input.currentDirection !== "NEUTRAL"
    && input.previousDirection !== "NEUTRAL";
  const heldTrendNeutralConflict =
    input.previous === "TRENDING"
    && (input.currentDirection === "NEUTRAL" || input.currentDirection === "UNKNOWN");
  if (heldBreakoutInvalid || heldTrendOpposed || heldTrendNeutralConflict) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  return {
    structure: candidate,
    hysteresisHeld: true,
    candidateStructure: candidate,
  };
}

export function compositeLabel(input: {
  direction: MifRegimeDirection;
  structure: MifRegimeStructure;
  volatility: MifRegimeVolatility;
  status: "VALID" | "WARNING" | "DEGRADED" | "BLOCKED" | "INSUFFICIENT_DATA";
}): MifRegimeCompositeLabel {
  if (input.status === "INSUFFICIENT_DATA" || input.status === "BLOCKED") {
    return "INSUFFICIENT_DATA";
  }
  if (input.structure === "UNSTABLE") return "UNSTABLE";
  if (input.structure === "TRANSITION") return "TRANSITION";
  if (input.structure === "BREAKOUT") return "BREAKOUT";
  if (input.structure === "RANGING") return "RANGING";
  if (input.structure === "TRENDING" && input.direction === "UP") return "TRENDING_UP";
  if (input.structure === "TRENDING" && input.direction === "DOWN") return "TRENDING_DOWN";
  if (input.volatility === "HIGH" || input.volatility === "EXTREME") return "HIGH_VOLATILITY";
  if (input.volatility === "LOW") return "LOW_VOLATILITY";
  return "TRANSITION";
}
