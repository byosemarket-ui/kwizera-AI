/**
 * Candle geometry helpers — body, wicks, range ratios.
 * Pure functions; never mutate or fabricate OHLC.
 * v1.2: reject invalid envelopes and non-finite derived geometry.
 */

import type { PatternCandle, PatternRuleParams } from "./types.js";

export interface CandleGeometry {
  open: number;
  high: number;
  low: number;
  close: number;
  time: number;
  body: number;
  range: number;
  signedBody: number;
  upperWick: number;
  lowerWick: number;
  bodyTop: number;
  bodyBottom: number;
  bodyToRange: number | null;
  closeLocation: number | null;
  isBullish: boolean;
  isBearish: boolean;
  isDojiLike: boolean;
  /** False when endpoints were finite but derived geometry is unavailable/invalid. */
  measurable: boolean;
}

export type GeometryRejection =
  | "MISSING_OHLC"
  | "NON_FINITE_ENDPOINT"
  | "INVALID_ENVELOPE"
  | "NON_FINITE_DERIVED"
  | "NEGATIVE_WICK"
  | "PARTITION_FAIL"
  | "ZERO_RANGE";

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isCandleClosed(candle: PatternCandle): boolean {
  if (typeof candle.isClosed === "boolean") return candle.isClosed;
  if (typeof candle.closed === "boolean") return candle.closed;
  return true;
}

export function priceScale(candle: Pick<PatternCandle, "open" | "high" | "low" | "close">): number {
  return Math.max(
    Math.abs(candle.open),
    Math.abs(candle.high),
    Math.abs(candle.low),
    Math.abs(candle.close),
    1,
  );
}

/** True when high-low is effectively zero relative to price scale. */
export function isZeroRange(candle: PatternCandle, params: PatternRuleParams): boolean {
  if (!isFiniteNumber(candle.high) || !isFiniteNumber(candle.low)) return true;
  const range = candle.high - candle.low;
  if (!Number.isFinite(range)) return true;
  return range <= params.minRangeEpsilon * priceScale(candle);
}

export function bodySize(candle: PatternCandle): number {
  return Math.abs(candle.close - candle.open);
}

export function rangeSize(candle: PatternCandle): number {
  return candle.high - candle.low;
}

export function upperWick(candle: PatternCandle): number {
  return candle.high - Math.max(candle.open, candle.close);
}

export function lowerWick(candle: PatternCandle): number {
  return Math.min(candle.open, candle.close) - candle.low;
}

/**
 * Validate OHLC envelope and finite derived partition.
 * Finite endpoints alone are insufficient (overflowing differences rejected).
 */
export function validateCandleGeometry(
  candle: PatternCandle,
  params: PatternRuleParams,
  opts?: { allowZeroRange?: boolean },
): { ok: true; geometry: CandleGeometry } | { ok: false; reason: GeometryRejection } {
  if (
    candle == null
    || !isFiniteNumber(candle.time)
    || candle.time <= 0
  ) {
    return { ok: false, reason: "MISSING_OHLC" };
  }
  if (
    !isFiniteNumber(candle.open)
    || !isFiniteNumber(candle.high)
    || !isFiniteNumber(candle.low)
    || !isFiniteNumber(candle.close)
  ) {
    return { ok: false, reason: "NON_FINITE_ENDPOINT" };
  }
  if (candle.high < candle.low) return { ok: false, reason: "INVALID_ENVELOPE" };
  if (candle.open > candle.high || candle.open < candle.low) {
    return { ok: false, reason: "INVALID_ENVELOPE" };
  }
  if (candle.close > candle.high || candle.close < candle.low) {
    return { ok: false, reason: "INVALID_ENVELOPE" };
  }

  const range = candle.high - candle.low;
  const signedBody = candle.close - candle.open;
  const body = Math.abs(signedBody);
  const bodyTop = Math.max(candle.open, candle.close);
  const bodyBottom = Math.min(candle.open, candle.close);
  const uw = candle.high - bodyTop;
  const lw = bodyBottom - candle.low;

  if (
    !Number.isFinite(range)
    || !Number.isFinite(signedBody)
    || !Number.isFinite(body)
    || !Number.isFinite(uw)
    || !Number.isFinite(lw)
  ) {
    return { ok: false, reason: "NON_FINITE_DERIVED" };
  }
  if (uw < 0 || lw < 0) return { ok: false, reason: "NEGATIVE_WICK" };

  // Partition identity with float tolerance.
  const partitionSum = body + uw + lw;
  const tol = Math.max(1e-12 * Math.max(Math.abs(range), priceScale(candle)), 1e-15);
  if (Math.abs(partitionSum - range) > tol) {
    return { ok: false, reason: "PARTITION_FAIL" };
  }

  const zero = range <= params.minRangeEpsilon * priceScale(candle);
  if (zero && !opts?.allowZeroRange) {
    return { ok: false, reason: "ZERO_RANGE" };
  }

  const bodyToRange = zero ? null : body / range;
  const closeLocation = zero ? null : (candle.close - candle.low) / range;
  if (
    (bodyToRange != null && !Number.isFinite(bodyToRange))
    || (closeLocation != null && !Number.isFinite(closeLocation))
  ) {
    return { ok: false, reason: "NON_FINITE_DERIVED" };
  }

  return {
    ok: true,
    geometry: {
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      time: candle.time,
      body,
      range,
      signedBody,
      upperWick: uw,
      lowerWick: lw,
      bodyTop,
      bodyBottom,
      bodyToRange,
      closeLocation,
      isBullish: candle.close > candle.open,
      isBearish: candle.close < candle.open,
      isDojiLike:
        !zero
        && bodyToRange != null
        && bodyToRange <= params.dojiBodyMaxRatio,
      measurable: true,
    },
  };
}

export function bodyRatio(candle: PatternCandle, params: PatternRuleParams): number | null {
  const measured = validateCandleGeometry(candle, params);
  if (!measured.ok) return null;
  return measured.geometry.bodyToRange;
}

export function measureCandle(candle: PatternCandle, params: PatternRuleParams): CandleGeometry {
  const measured = validateCandleGeometry(candle, params, { allowZeroRange: true });
  if (measured.ok) return measured.geometry;
  // Legacy callers expect a geometry object; prefer tryMeasureCandle for strict matching.
  return {
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
    time: candle.time,
    body: Number.NaN,
    range: Number.NaN,
    signedBody: Number.NaN,
    upperWick: Number.NaN,
    lowerWick: Number.NaN,
    bodyTop: Number.NaN,
    bodyBottom: Number.NaN,
    bodyToRange: null,
    closeLocation: null,
    isBullish: false,
    isBearish: false,
    isDojiLike: false,
    measurable: false,
  };
}

export function tryMeasureCandle(
  candle: PatternCandle,
  params: PatternRuleParams,
): CandleGeometry | null {
  const measured = validateCandleGeometry(candle, params);
  return measured.ok ? measured.geometry : null;
}

/** Classic body engulf: current open/close range fully covers prior body. */
export function bodyEngulfs(engulfing: PatternCandle, prior: PatternCandle): boolean {
  const priorTop = Math.max(prior.open, prior.close);
  const priorBottom = Math.min(prior.open, prior.close);
  const currTop = Math.max(engulfing.open, engulfing.close);
  const currBottom = Math.min(engulfing.open, engulfing.close);
  return currBottom <= priorBottom && currTop >= priorTop;
}

/** Midpoint of a candle's body (average of open and close). Null when non-finite. */
export function bodyMidpoint(candle: PatternCandle): number | null {
  if (!isFiniteNumber(candle.open) || !isFiniteNumber(candle.close)) return null;
  const mid = (candle.open + candle.close) / 2;
  return Number.isFinite(mid) ? mid : null;
}
