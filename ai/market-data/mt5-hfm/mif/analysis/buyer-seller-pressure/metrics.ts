/**
 * Phase 05 / Phase 7 Step 7.2 — candle-structure pressure proxies (HFM_MT5).
 * Uses close location + body direction. Tick volume is activity only — not aggressor side.
 * Invalid OHLC must not produce directional or artificial balanced scores.
 */
import { atrAt, ATR_METHOD_V1 } from "../../../../../forex-ai/automated-trading/auto-engine/strategy/evaluate.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { HfmCandlePressureBarMetrics, HfmPressureGeometryClass } from "./types.js";

export type PressureOhlcGeometryClass = HfmPressureGeometryClass;

export function classifyPressureOhlcGeometry(input: {
  open: number;
  high: number;
  low: number;
  close: number;
}): PressureOhlcGeometryClass {
  const { open, high, low, close } = input;
  if (
    ![open, high, low, close].every((v) => typeof v === "number" && Number.isFinite(v))
  ) {
    return "INVALID";
  }
  if (high < low) return "INVALID";
  if (high < open || high < close) return "INVALID";
  if (low > open || low > close) return "INVALID";
  const range = high - low;
  if (!(range > 0)) return "ZERO_RANGE";
  return "VALID_MEASURABLE";
}

export function closeLocation(high: number, low: number, close: number): number | null {
  const range = high - low;
  if (!(range > 0) || !Number.isFinite(range)) return null;
  if (![high, low, close].every((v) => Number.isFinite(v))) return null;
  return (close - low) / range;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * Buying pressure proxy in [0, 100] for VALID_MEASURABLE geometry.
 * Returns null for INVALID geometry (never favorable/neutral from bad OHLC).
 * ZERO_RANGE returns 50 as explicit no-measurable sentinel (callers must classify).
 */
export function candleBuyingPressureScore(input: {
  open: number;
  high: number;
  low: number;
  close: number;
}): number | null {
  const geom = classifyPressureOhlcGeometry(input);
  if (geom === "INVALID") return null;
  if (geom === "ZERO_RANGE") return 50;
  const loc = closeLocation(input.high, input.low, input.close);
  const range = input.high - input.low;
  if (loc == null || !(range > 0)) return null;
  const body = Math.abs(input.close - input.open);
  const bodyFrac = clamp01(body / range);
  const bull = input.close >= input.open;
  let buyShare = loc;
  if (bull) buyShare = clamp01(buyShare + 0.15 * bodyFrac);
  else buyShare = clamp01(buyShare - 0.15 * bodyFrac);
  return Math.round(buyShare * 1000) / 10;
}

export function candleSellingPressureScore(input: {
  open: number;
  high: number;
  low: number;
  close: number;
}): number | null {
  const buy = candleBuyingPressureScore(input);
  if (buy == null) return null;
  return Math.round((100 - buy) * 10) / 10;
}

export function pressureImbalanceFromScores(buy: number, sell: number): number | null {
  if (![buy, sell].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  if (buy < 0 || sell < 0 || buy > 100 || sell > 100) return null;
  const t = buy + sell;
  // Zero denominator is invalid — never invent balanced pressure from empty scores.
  if (!(t > 0) || !Number.isFinite(t)) return null;
  const imb = (buy - sell) / t;
  if (!Number.isFinite(imb)) return null;
  return Math.round(imb * 1000) / 1000;
}

export function computeAtrSmaOfTr(
  closed: readonly MifCanonicalCandle[],
  period: number,
  endIndex: number,
): number | null {
  if (!Number.isInteger(period) || period <= 0) return null;
  if (closed.length < period + 1) return null;
  if (endIndex < period) return null;
  const highs = closed.map((c) => c.high);
  const lows = closed.map((c) => c.low);
  const closes = closed.map((c) => c.close);
  return atrAt(highs, lows, closes, period, endIndex);
}

export function computeBarPressureMetrics(input: {
  candles: readonly MifCanonicalCandle[];
  index: number;
  atrPeriod: number;
}): HfmCandlePressureBarMetrics | null {
  const tip = input.candles[input.index];
  if (!tip) return null;
  const geom = classifyPressureOhlcGeometry(tip);
  if (geom === "INVALID") return null;
  const range = tip.high - tip.low;
  const body = Math.abs(tip.close - tip.open);
  const loc = closeLocation(tip.high, tip.low, tip.close);
  const buy = candleBuyingPressureScore(tip);
  const sell = candleSellingPressureScore(tip);
  if (buy == null || sell == null) return null;
  const imb = pressureImbalanceFromScores(buy, sell);
  if (imb == null) return null;
  const atr = computeAtrSmaOfTr(input.candles, input.atrPeriod, input.index);
  const bodyAtr = atr != null && atr > 0 ? body / atr : null;
  const state =
    tip.candleState === "CLOSED" || tip.candleState === "FORMING"
      ? tip.candleState
      : "UNKNOWN";
  return {
    openTimeSec: tip.openTimeSec,
    candleState: state,
    body,
    range: range > 0 ? range : 0,
    closeLocation: loc,
    buyingPressureScore: buy,
    sellingPressureScore: sell,
    pressureImbalance: imb,
    tickVolume:
      tip.tickVolume != null && Number.isFinite(tip.tickVolume) && tip.tickVolume >= 0
        ? tip.tickVolume
        : null,
    atr,
    bodyAtr,
    geometryClass: geom,
    measurablePressure: geom === "VALID_MEASURABLE",
  };
}

export function meanTickVolume(
  bars: readonly HfmCandlePressureBarMetrics[],
): number | null {
  const vals = bars
    .map((b) => b.tickVolume)
    .filter((v): v is number => v != null && Number.isFinite(v) && v >= 0);
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

export function countValidTickVolumes(
  bars: readonly HfmCandlePressureBarMetrics[],
): number {
  return bars.filter(
    (b) => b.tickVolume != null && Number.isFinite(b.tickVolume) && b.tickVolume >= 0,
  ).length;
}

/** Re-export ATR method id for diagnostics. */
export const BSP_ATR_METHOD = ATR_METHOD_V1;
