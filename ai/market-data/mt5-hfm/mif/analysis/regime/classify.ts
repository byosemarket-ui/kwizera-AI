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

export function classifyBreakout(input: {
  candles: readonly StructureCandle[];
  /** Tip ATR (diagnostics only); occurrence threshold uses prior-end ATR. */
  atr: number;
  atrPeriod: number;
  policy: MifMarketRegimePolicy;
  range: MifRangeEvidence;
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
  };
  if (input.range.high == null || input.range.low == null) return empty;

  const closed = closedOnly(input.candles);
  if (closed.length < input.policy.lookbackBars + input.policy.breakoutConfirmBars) {
    return empty;
  }

  const tipCount = input.policy.breakoutConfirmBars + input.policy.breakoutFailBars;
  const bodyEnd = Math.max(0, closed.length - tipCount);
  const body = closed.slice(0, bodyEnd);
  const prior = body.slice(-input.policy.lookbackBars);
  if (prior.length < 5) return empty;

  const priorHigh = Math.max(...prior.map((c) => c.high));
  const priorLow = Math.min(...prior.map((c) => c.low));
  const priorEndIndex = bodyEnd - 1;
  if (priorEndIndex < input.atrPeriod) return empty;

  const highs = closed.map((c) => c.high);
  const lows = closed.map((c) => c.low);
  const closes = closed.map((c) => c.close);
  const atrAnchor = atrAt(highs, lows, closes, input.atrPeriod, priorEndIndex);
  if (atrAnchor == null || !(atrAnchor > 0)) return empty;

  const priorDisp = prior[prior.length - 1]!.close - prior[0]!.close;
  if (Math.abs(priorDisp) / atrAnchor > input.policy.minTrendDisplacementAtr) {
    return empty;
  }

  const buf = input.policy.breakoutBufferAtr * atrAnchor;
  const priorEndTime = prior[prior.length - 1]!.time;
  const afterStart = closed.findIndex((c) => c.time > priorEndTime);
  const after = afterStart >= 0 ? closed.slice(afterStart) : [];

  let breakCandle: StructureCandle | null = null;
  let direction: MifRegimeDirection = "NEUTRAL";
  let boundary: number | null = null;

  for (const c of after) {
    if (c.close > priorHigh + buf) {
      breakCandle = c;
      direction = "UP";
      boundary = priorHigh;
      break;
    }
    if (c.close < priorLow - buf) {
      breakCandle = c;
      direction = "DOWN";
      boundary = priorLow;
      break;
    }
  }
  if (!breakCandle || boundary == null) return empty;

  const post = after.filter((c) => c.time > breakCandle!.time);
  let follow = 0;
  let failed = false;
  for (const c of post.slice(0, input.policy.breakoutFailBars)) {
    if (direction === "UP") {
      if (c.close > boundary + buf) follow++;
      if (c.close < boundary - buf) {
        failed = true;
        break;
      }
    } else {
      if (c.close < boundary - buf) follow++;
      if (c.close > boundary + buf) {
        failed = true;
        break;
      }
    }
  }

  const disp =
    atrAnchor > 0
      ? (direction === "UP"
        ? (breakCandle.close - boundary) / atrAnchor
        : (boundary - breakCandle.close) / atrAnchor)
      : null;

  const occurrenceIdentity = createHash("sha256")
    .update(
      JSON.stringify({
        boundary,
        direction,
        breakCandleOpenTimeSec: breakCandle.time,
        atrAnchor,
        buffer: buf,
        priorEndTime,
      }),
      "utf8",
    )
    .digest("hex");

  const base = {
    direction,
    boundary,
    breakCandleOpenTimeSec: breakCandle.time,
    displacementAtr: disp,
    followThroughBars: follow,
    atrAnchor,
    buffer: buf,
    occurrenceIdentity,
  };

  if (failed) {
    return { ...base, state: "FAILED" };
  }
  if (follow >= input.policy.breakoutConfirmBars) {
    return { ...base, state: "CONFIRMED" };
  }
  return { ...base, state: "POTENTIAL" };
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
  const atrRatio =
    atrBaseline != null && atrBaseline > 0 ? input.atr / atrBaseline : null;

  // Minimum baseline depth: atrPeriod warm-up implies at least 1 tip sample;
  // independentlyApplicable requires atrPeriod samples in baseline lookback (explicit sufficiency).
  const minSamples = Math.min(input.atrPeriod, input.policy.atrBaselineLookback);
  const independentlyApplicable =
    atrRatio != null
    && baselineSamples.length >= Math.max(1, Math.min(3, minSamples));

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

  // Analytical ranging: width + displacement only (no tautological containment).
  // Directional UP/DOWN excluded so ranging does not compete with confirmed trend.
  // UNKNOWN hint is insufficient trend evidence — may range if width/disp ok (not auto-favor).
  const rangeGeometryOk =
    range.widthAtr != null
    && range.widthAtr >= policy.minRangeWidthAtr
    && range.widthAtr <= policy.maxRangeWidthAtr
    && range.displacementAtr != null
    && Math.abs(range.displacementAtr) <= policy.maxRangeDisplacementAtr;

  const ranging =
    rangeGeometryOk
    && trend.directionHint !== "UP"
    && trend.directionHint !== "DOWN";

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
}): { structure: MifRegimeStructure; hysteresisHeld: boolean; candidateStructure: MifRegimeStructure } {
  const candidate = input.candidate;
  if (!input.previous || input.previous === candidate) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  if (input.sameCandidateStreak >= input.persistBars) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  // Do not publish held BREAKOUT as current when breakout evidence is absent.
  if (
    input.previous === "BREAKOUT"
    && (input.currentBreakoutState == null || input.currentBreakoutState === "NONE")
  ) {
    return { structure: candidate, hysteresisHeld: false, candidateStructure: candidate };
  }
  return {
    structure: input.previous,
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
