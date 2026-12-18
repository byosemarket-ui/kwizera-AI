/**
 * Phase 11 — harmonic lifecycle.
 * FORMING / CONFIRMED / FAILED / INVALIDATED — never conflated.
 *
 * CONFIRMED means an admissible CLOSED reaction beyond D toward A.
 * It is not proven PRZ reversal and does not require a PRZ touch.
 * CONFIRMED eligibility additionally requires convergent PRZ.
 * FORMING candles never confirm or fail. No future candles. Wick-only is not confirmation.
 */
import type { StructureCandle } from "../../../../../forex-structure/types.js";
import { closedCandlesAfter, isClosedCandle } from "../patterns/geometry.js";
import type {
  MifHarmonicLifecycle,
  MifHarmonicOrientation,
  MifHarmonicPivotRef,
  MifHarmonicPrz,
  MifHarmonicReactionBasis,
} from "./types.js";

export interface HarmonicLifecycleInput {
  ratiosValid: boolean;
  structureInvalidated: boolean;
  orientation: MifHarmonicOrientation;
  pivots: MifHarmonicPivotRef[];
  prz: MifHarmonicPrz;
  atr: number;
  candles: readonly StructureCandle[];
  allowConfirmed: boolean;
  failureBufferAtrMult?: number;
}

export interface HarmonicLifecycleResult {
  lifecycle: MifHarmonicLifecycle;
  confirmationCandleOpenTimeSec: number | null;
  failureCandleOpenTimeSec: number | null;
  reactionBasis: MifHarmonicReactionBasis;
  przReversalConfirmed: false;
  przInteractionObserved: false;
}

export function evaluateHarmonicLifecycle(input: HarmonicLifecycleInput): HarmonicLifecycleResult {
  const base = {
    przReversalConfirmed: false as const,
    przInteractionObserved: false as const,
    reactionBasis: "NONE" as const,
  };
  if (input.structureInvalidated || !input.ratiosValid) {
    return {
      ...base,
      lifecycle: "INVALIDATED",
      confirmationCandleOpenTimeSec: null,
      failureCandleOpenTimeSec: null,
    };
  }

  const d = input.pivots.find((p) => p.role === "D");
  if (!d || !Number.isFinite(d.price) || !Number.isFinite(d.timeSec)) {
    return {
      ...base,
      lifecycle: "INVALIDATED",
      confirmationCandleOpenTimeSec: null,
      failureCandleOpenTimeSec: null,
    };
  }

  const buf = (input.failureBufferAtrMult ?? 0) * (Number.isFinite(input.atr) ? input.atr : 0);
  const after = closedCandlesAfter(input.candles, d.timeSec).filter((c) => isClosedCandle(c));

  const przLow = input.prz.low;
  const przHigh = input.prz.high;

  let failureCandle: StructureCandle | null = null;
  let confirmCandle: StructureCandle | null = null;

  for (const c of after) {
    if (!Number.isFinite(c.close)) continue;
    if (przLow != null && przHigh != null && Number.isFinite(przLow) && Number.isFinite(przHigh)) {
      const bearFail =
        input.orientation === "BEARISH" && c.close > przHigh + buf;
      const bullFail =
        input.orientation === "BULLISH" && c.close < przLow - buf;
      if (bearFail || bullFail) {
        failureCandle = c;
        break;
      }
    }
    const bullOk = input.orientation === "BULLISH" && c.close > d.price;
    const bearOk = input.orientation === "BEARISH" && c.close < d.price;
    if (bullOk || bearOk) {
      confirmCandle = c;
      break;
    }
  }

  if (failureCandle) {
    return {
      ...base,
      lifecycle: "FAILED",
      confirmationCandleOpenTimeSec: null,
      failureCandleOpenTimeSec: failureCandle.time,
    };
  }

  const allConfirmed = input.pivots.every((p) => p.status === "CONFIRMED");
  if (confirmCandle && allConfirmed && input.allowConfirmed && input.prz.convergenceOk) {
    return {
      ...base,
      lifecycle: "CONFIRMED",
      confirmationCandleOpenTimeSec: confirmCandle.time,
      failureCandleOpenTimeSec: null,
      reactionBasis: "CLOSED_REACTION_BEYOND_D_TOWARD_A",
    };
  }

  return {
    ...base,
    lifecycle: "FORMING",
    confirmationCandleOpenTimeSec: null,
    failureCandleOpenTimeSec: null,
    reactionBasis: confirmCandle ? "CLOSED_REACTION_BEYOND_D_TOWARD_A" : "NONE",
  };
}
