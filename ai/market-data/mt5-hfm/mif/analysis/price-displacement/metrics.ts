/**
 * Phase 5D.7 / Phase 6 Step 6.2 — ATR-normalized displacement metrics (no look-ahead).
 * ATR uses SMA_OF_TR via shared atrAt helper — same method as regime/patterns.
 *
 * Current ATR at tipIndex includes TR[tip] (descriptive tip-inclusive normalization).
 * Prior ATR is computed at tipIndex-1 and excludes TR[tip] (causal baseline).
 */
import {
  atrAt,
  ATR_METHOD_V1,
} from "../../../../../forex-ai/automated-trading/auto-engine/strategy/evaluate.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { MIF_PRICE_DISPLACEMENT_ATR_METHOD_ID } from "./contracts.js";
import type { MifDisplacementDirection, MifPriceDisplacementMetrics } from "./types.js";

export function trueRangeAt(
  candles: readonly MifCanonicalCandle[],
  index: number,
): number | null {
  const c = candles[index];
  if (!c) return null;
  const prev = index > 0 ? candles[index - 1] : null;
  const hl = c.high - c.low;
  if (prev == null) return hl;
  return Math.max(hl, Math.abs(c.high - prev.close), Math.abs(c.low - prev.close));
}

export function closeLocation(high: number, low: number, close: number): number | null {
  const range = high - low;
  if (!(range > 0) || !Number.isFinite(range)) return null;
  return (close - low) / range;
}

export function computeAtrSmaOfTr(
  closed: readonly MifCanonicalCandle[],
  period: number,
  endIndex: number,
): number | null {
  if (
    !(typeof period === "number")
    || !Number.isFinite(period)
    || !Number.isInteger(period)
    || period < 1
  ) {
    return null;
  }
  if (closed.length < period + 1) return null;
  if (endIndex < period) return null;
  const highs = closed.map((c) => c.high);
  const lows = closed.map((c) => c.low);
  const closes = closed.map((c) => c.close);
  return atrAt(highs, lows, closes, period, endIndex);
}

export interface StructuralBoundaryInput {
  price: number;
  side: "SUPPORT" | "RESISTANCE" | "UNKNOWN";
  refId: string | null;
  /** Reference formation open time; must precede tip for causal structural use. */
  formedOpenTimeSec?: number | null;
  /** Known usable time when available from Phase 2 authority. */
  usableTimeSec?: number | null;
  /** Structural assessment / graph identity when available. */
  structureAssessmentId?: string | null;
  graphIdentity?: string | null;
  providerSymbol?: string | null;
  timeframe?: string | null;
  structureStatus?: string | null;
}

/**
 * Compute tip displacement metrics.
 * - tipIndex must address a candle already in `candles` (closed subset for confirmed).
 * - Current ATR at tipIndex includes TR[tip] (tip-inclusive descriptive normalization).
 * - Prior ATR at tipIndex-1 excludes TR[tip] (causal pre-impulse baseline).
 */
export function computeDisplacementMetrics(input: {
  candles: readonly MifCanonicalCandle[];
  tipIndex: number;
  atrPeriod: number;
  atrMethodId: string;
  minBodyAtr: number;
  minTrueRangeAtr: number;
  minCloseLocation: number;
  structuralBreakBufferAtr: number;
  structuralBoundary?: StructuralBoundaryInput | null;
  /** Tip open time for causal structural gates. */
  tipOpenTimeSec?: number | null;
  consumerAsOfSec?: number | null;
  expectedProviderSymbol?: string | null;
  expectedTimeframe?: string | null;
}): MifPriceDisplacementMetrics | null {
  const { candles, tipIndex, atrPeriod } = input;
  const tip = candles[tipIndex];
  if (!tip) return null;
  if (
    input.atrMethodId !== MIF_PRICE_DISPLACEMENT_ATR_METHOD_ID
    && input.atrMethodId !== ATR_METHOD_V1
  ) {
    return null;
  }

  const body = Math.abs(tip.close - tip.open);
  const signedBody = tip.close - tip.open;
  const tr = trueRangeAt(candles, tipIndex);
  if (tr == null) return null;

  // Current ATR includes tip TR (descriptive tip-inclusive normalization).
  const atr = computeAtrSmaOfTr(candles, atrPeriod, tipIndex);
  // Prior ATR excludes tip TR — causal baseline from observations before tip.
  const priorAtr =
    tipIndex >= 1 ? computeAtrSmaOfTr(candles, atrPeriod, tipIndex - 1) : null;
  const bodyAtr = atr != null && atr > 0 ? body / atr : null;
  const trueRangeAtr = atr != null && atr > 0 ? tr / atr : null;
  const bodyPriorAtr = priorAtr != null && priorAtr > 0 ? body / priorAtr : null;
  const trueRangePriorAtr = priorAtr != null && priorAtr > 0 ? tr / priorAtr : null;
  const loc = closeLocation(tip.high, tip.low, tip.close);

  let direction: MifDisplacementDirection = "NONE";
  if (tip.close > tip.open) direction = "UP";
  else if (tip.close < tip.open) direction = "DOWN";

  const strongBull =
    bodyAtr != null
    && trueRangeAtr != null
    && loc != null
    && bodyAtr >= input.minBodyAtr
    && trueRangeAtr >= input.minTrueRangeAtr
    && loc >= input.minCloseLocation
    && direction === "UP";

  const strongBear =
    bodyAtr != null
    && trueRangeAtr != null
    && loc != null
    && bodyAtr >= input.minBodyAtr
    && trueRangeAtr >= input.minTrueRangeAtr
    && loc <= 1 - input.minCloseLocation
    && direction === "DOWN";

  const strongCandle = strongBull || strongBear;

  let structuralBreak = false;
  let structuralBoundaryPrice: number | null = null;
  let structuralBoundarySide: StructuralBoundaryInput["side"] | null = null;
  let structuralBoundaryRefId: string | null = null;
  let structuralAuthorityOk = false;

  const boundary = input.structuralBoundary ?? null;
  const tipOpen = input.tipOpenTimeSec ?? tip.openTimeSec;
  if (boundary && atr != null && atr > 0 && Number.isFinite(boundary.price)) {
    structuralBoundaryPrice = boundary.price;
    structuralBoundarySide = boundary.side;
    structuralBoundaryRefId = boundary.refId;

    const symbolOk =
      !boundary.providerSymbol
      || !input.expectedProviderSymbol
      || boundary.providerSymbol.toUpperCase() === input.expectedProviderSymbol.toUpperCase();
    const tfOk =
      !boundary.timeframe
      || !input.expectedTimeframe
      || boundary.timeframe.toUpperCase() === input.expectedTimeframe.toUpperCase();
    const statusBlocked =
      boundary.structureStatus === "BLOCKED"
      || boundary.structureStatus === "INSUFFICIENT_DATA";
    const formedBefore =
      boundary.formedOpenTimeSec == null
      || (Number.isFinite(boundary.formedOpenTimeSec)
        && Number(boundary.formedOpenTimeSec) < tipOpen);
    const usableBefore =
      boundary.usableTimeSec == null
      || (Number.isFinite(boundary.usableTimeSec)
        && Number(boundary.usableTimeSec) <= tipOpen
        && (input.consumerAsOfSec == null
          || Number(boundary.usableTimeSec) <= input.consumerAsOfSec));
    const sideKnown = boundary.side === "SUPPORT" || boundary.side === "RESISTANCE";
    structuralAuthorityOk =
      !!boundary.refId
      && sideKnown
      && symbolOk
      && tfOk
      && !statusBlocked
      && formedBefore
      && usableBefore;

    if (structuralAuthorityOk) {
      const buffer = input.structuralBreakBufferAtr * atr;
      const prior = tipIndex > 0 ? candles[tipIndex - 1] : null;
      const priorClose = prior?.close;
      // New directional crossing: tip close beyond buffer AND prior close was not already beyond.
      if (boundary.side === "RESISTANCE" && strongBull) {
        const beyond = tip.close >= boundary.price + buffer;
        const priorAlreadyBeyond =
          typeof priorClose === "number"
          && Number.isFinite(priorClose)
          && priorClose >= boundary.price + buffer;
        structuralBreak = beyond && !priorAlreadyBeyond;
      } else if (boundary.side === "SUPPORT" && strongBear) {
        const beyond = tip.close <= boundary.price - buffer;
        const priorAlreadyBeyond =
          typeof priorClose === "number"
          && Number.isFinite(priorClose)
          && priorClose <= boundary.price - buffer;
        structuralBreak = beyond && !priorAlreadyBeyond;
      }
    }
  }

  const candleState =
    tip.candleState === "CLOSED"
      ? "CLOSED"
      : tip.candleState === "FORMING"
        ? "FORMING"
        : "UNKNOWN";

  return {
    openTimeSec: tip.openTimeSec,
    closeTimeSec: tip.closeTimeSec,
    candleState,
    open: tip.open,
    high: tip.high,
    low: tip.low,
    close: tip.close,
    body,
    signedBody,
    trueRange: tr,
    atr,
    priorAtr,
    bodyAtr,
    trueRangeAtr,
    bodyPriorAtr,
    trueRangePriorAtr,
    atrBaselineMethod: "SMA_OF_TR_PRIOR_TIP",
    closeLocation: loc,
    direction: strongBull ? "UP" : strongBear ? "DOWN" : direction,
    strongCandle,
    structuralBreak,
    structuralBoundaryPrice,
    structuralBoundarySide,
    structuralBoundaryRefId,
    lookbackBars: tipIndex + 1,
    atrPeriod,
    atrMethodId: MIF_PRICE_DISPLACEMENT_ATR_METHOD_ID,
  };
}
