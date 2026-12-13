/**
 * Shared matcher candidate shape before lifecycle / identity finalization.
 */
import type { StructureCandle, StructureSwing } from "../../../../../../forex-structure/types.js";
import type {
  MifChartPatternBoundary,
  MifChartPatternBreakoutDirection,
  MifChartPatternPivotRef,
  MifChartPatternPolicy,
  MifChartPatternType,
} from "../types.js";

export interface PatternMatcherContext {
  swings: readonly StructureSwing[];
  candles: readonly StructureCandle[];
  policy: MifChartPatternPolicy;
  atr: number;
  allowConfirmed: boolean;
  qualityGateScore: number;
}

export interface RawPatternCandidate {
  patternType: MifChartPatternType;
  pivots: MifChartPatternPivotRef[];
  neckline: MifChartPatternBoundary | null;
  upperBoundary: MifChartPatternBoundary | null;
  lowerBoundary: MifChartPatternBoundary | null;
  breakBoundary: MifChartPatternBoundary;
  breakoutDirection: MifChartPatternBreakoutDirection;
  afterPivotTimeSec: number;
  geometryAvailableAtSec?: number | null;
  midPrice: number;
  geometryValid: boolean;
  structureInvalidated: boolean;
  measurements: Record<string, number | boolean | string | null>;
  geometryFit: number;
  depthOrProminence: number;
  symmetryOrTouches: number;
}

export function swingToPivot(
  role: string,
  s: StructureSwing,
): MifChartPatternPivotRef {
  return {
    role,
    swingId: s.id,
    kind: s.kind,
    price: s.price,
    timeSec: s.time,
    index: s.index,
    status: s.status === "CONFIRMED" ? "CONFIRMED" : "PROVISIONAL",
    confirmedAtIndex: s.confirmedAtIndex ?? null,
    confirmedAtOpenTimeSec: s.confirmedAtTime ?? null,
  };
}

export function swingGeometryAvailableAtSec(
  s: StructureSwing,
  candles?: readonly StructureCandle[],
): number {
  if (s.status === "CONFIRMED" && s.confirmedAtIndex != null && candles) {
    const confirmBar = candles[s.confirmedAtIndex];
    const close =
      confirmBar?.closeTimeSec
      ?? confirmBar?.comparableCloseSec
      ?? null;
    if (typeof close === "number" && Number.isFinite(close)) return close;
  }
  if (s.status === "CONFIRMED" && typeof s.confirmedAtTime === "number" && Number.isFinite(s.confirmedAtTime)) {
    return s.confirmedAtTime;
  }
  if (typeof s.evidenceUsableTime === "number" && Number.isFinite(s.evidenceUsableTime)) {
    return s.evidenceUsableTime;
  }
  return s.time;
}

export function maxGeometryAvailableAtSec(
  swings: readonly StructureSwing[],
  candles?: readonly StructureCandle[],
): number {
  return swings.reduce((m, s) => Math.max(m, swingGeometryAvailableAtSec(s, candles)), 0);
}
