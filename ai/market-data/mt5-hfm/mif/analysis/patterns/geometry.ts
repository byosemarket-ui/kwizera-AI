/**
 * Phase 5C Step 1B — shared geometric helpers for pattern matchers.
 */
import type { StructureCandle, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifChartPatternBoundary, MifChartPatternPolicy } from "./types.js";

/** Numeric guard for relative percentages — not a price-unit floor and not tick size. */
export const RELATIVE_PRICE_EPS = 1e-12;

export function relativePriceScale(mid: number): number | null {
  if (!Number.isFinite(mid)) return null;
  const scale = Math.abs(mid);
  if (!(scale > 0) || scale < RELATIVE_PRICE_EPS) return null;
  return scale;
}

export function priceMid(a: number, b: number): number {
  return (a + b) / 2;
}

export function equalityTol(policy: MifChartPatternPolicy, mid: number, atr: number): number {
  const scale = relativePriceScale(mid) ?? RELATIVE_PRICE_EPS;
  return Math.max(policy.peakEqualityTolRel * scale, policy.peakEqualityTolAtrMult * atr);
}

export function prominenceTol(policy: MifChartPatternPolicy, mid: number, atr: number): number {
  const scale = relativePriceScale(mid) ?? RELATIVE_PRICE_EPS;
  return Math.max(
    policy.minHeadProminenceRel * scale,
    policy.minHeadProminenceAtrMult * atr,
  );
}

export function symmetryTol(policy: MifChartPatternPolicy, mid: number, atr: number): number {
  const scale = relativePriceScale(mid) ?? RELATIVE_PRICE_EPS;
  return Math.max(
    policy.shoulderSymmetryTolRel * scale,
    policy.shoulderSymmetryTolAtrMult * atr,
  );
}

export function breakoutBuffer(policy: MifChartPatternPolicy, mid: number, atr: number): number {
  const scale = relativePriceScale(mid) ?? RELATIVE_PRICE_EPS;
  return Math.max(
    policy.breakoutBufferRel * scale,
    policy.breakoutBufferAtrMult * atr,
  );
}

export function relativeDepth(numerator: number, mid: number): number | null {
  const scale = relativePriceScale(mid);
  if (scale == null || !Number.isFinite(numerator)) return null;
  return numerator / scale;
}

export function pricesEqualWithin(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

export function barsBetween(a: StructureSwing, b: StructureSwing): number {
  return Math.abs(b.index - a.index);
}

export function confirmedOnly(swings: readonly StructureSwing[]): StructureSwing[] {
  return swings.filter((s) => s.status === "CONFIRMED").slice().sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    if (a.index !== b.index) return a.index - b.index;
    return a.kind.localeCompare(b.kind);
  });
}

export function swingsForMatching(
  swings: readonly StructureSwing[],
  policy: MifChartPatternPolicy,
  forForming: boolean,
): StructureSwing[] {
  if (forForming && policy.allowProvisionalSwingsForForming) {
    return swings
      .filter((s) => s.status === "CONFIRMED" || s.status === "PROVISIONAL")
      .slice()
      .sort((a, b) => (a.time !== b.time ? a.time - b.time : a.index - b.index));
  }
  return confirmedOnly(swings);
}

export type PivotLineFitKind = "sloped" | "horizontal";

export interface PivotLineFit {
  slopePerSec: number;
  intercept: number;
  meanAbsResidual: number;
  referenceTime: number;
  referencePrice: number;
  fitKind: PivotLineFitKind;
}

const CENTERED_DENOM_EPS = 1e-18;
const HORIZONTAL_PRICE_EPS = 1e-12;

/** Centered OLS: price = referencePrice + slope * (t − referenceTime). Intercept kept for price = intercept + slope * t. */
export function fitPivotLine(
  points: Array<{ timeSec: number; price: number }>,
): PivotLineFit | null {
  if (points.length < 2) return null;
  for (const p of points) {
    if (!Number.isFinite(p.timeSec) || !Number.isFinite(p.price)) return null;
  }
  const n = points.length;
  const meanT = points.reduce((a, p) => a + p.timeSec, 0) / n;
  const meanP = points.reduce((a, p) => a + p.price, 0) / n;
  let den = 0;
  let num = 0;
  for (const p of points) {
    const dt = p.timeSec - meanT;
    den += dt * dt;
    num += dt * (p.price - meanP);
  }
  const uniqueTimes = new Set(points.map((p) => p.timeSec)).size;
  if (uniqueTimes < 2 || den < CENTERED_DENOM_EPS) {
    const pricesEqual = points.every((p) => Math.abs(p.price - meanP) <= HORIZONTAL_PRICE_EPS);
    // Identical timestamps / near-zero spread: do not invent a valid horizontal from invalid slope geometry.
    if (!pricesEqual || uniqueTimes < 2) return null;
    return {
      slopePerSec: 0,
      intercept: meanP,
      meanAbsResidual: 0,
      referenceTime: meanT,
      referencePrice: meanP,
      fitKind: "horizontal",
    };
  }
  const slopePerSec = num / den;
  if (!Number.isFinite(slopePerSec)) return null;
  const intercept = meanP - slopePerSec * meanT;
  let resid = 0;
  for (const p of points) {
    resid += Math.abs(p.price - (meanP + slopePerSec * (p.timeSec - meanT)));
  }
  const fitKind: PivotLineFitKind =
    Math.abs(slopePerSec) < 1e-18 ? "horizontal" : "sloped";
  return {
    slopePerSec,
    intercept,
    meanAbsResidual: resid / n,
    referenceTime: meanT,
    referencePrice: meanP,
    fitKind,
  };
}

export function linePriceAt(
  slopePerSec: number,
  intercept: number,
  timeSec: number,
): number {
  return intercept + slopePerSec * timeSec;
}

export function linePriceFromReference(
  fit: Pick<PivotLineFit, "slopePerSec" | "referenceTime" | "referencePrice">,
  timeSec: number,
): number {
  return fit.referencePrice + fit.slopePerSec * (timeSec - fit.referenceTime);
}

export function boundaryFromFit(
  label: string,
  points: Array<{ timeSec: number; price: number }>,
  fit: { slopePerSec: number; intercept: number; referenceTime?: number; referencePrice?: number; fitKind?: PivotLineFitKind },
): MifChartPatternBoundary {
  const t0 = points[0]!.timeSec;
  const t1 = points[points.length - 1]!.timeSec;
  const p0 =
    fit.referenceTime != null && fit.referencePrice != null
      ? linePriceFromReference(
          {
            slopePerSec: fit.slopePerSec,
            referenceTime: fit.referenceTime,
            referencePrice: fit.referencePrice,
          },
          t0,
        )
      : linePriceAt(fit.slopePerSec, fit.intercept, t0);
  const p1 =
    fit.referenceTime != null && fit.referencePrice != null
      ? linePriceFromReference(
          {
            slopePerSec: fit.slopePerSec,
            referenceTime: fit.referenceTime,
            referencePrice: fit.referencePrice,
          },
          t1,
        )
      : linePriceAt(fit.slopePerSec, fit.intercept, t1);
  const horizontal = fit.fitKind === "horizontal" || Math.abs(fit.slopePerSec) < 1e-18;
  return {
    kind: horizontal ? "horizontal" : "sloped",
    priceAtStart: p0,
    timeSecStart: t0,
    priceAtEnd: p1,
    timeSecEnd: t1,
    slopePerSec: fit.slopePerSec,
    label,
  };
}

export function horizontalBoundary(
  label: string,
  price: number,
  timeSecStart: number,
  timeSecEnd: number,
): MifChartPatternBoundary {
  return {
    kind: "horizontal",
    priceAtStart: price,
    timeSecStart,
    priceAtEnd: price,
    timeSecEnd,
    slopePerSec: 0,
    label,
  };
}

export function closedCandlesAfter(
  candles: readonly StructureCandle[],
  afterTimeSec: number,
): StructureCandle[] {
  return candles.filter(
    (c) =>
      (c.isClosed === true || c.closed === true || (c.isClosed !== false && c.closed !== false))
      && c.time > afterTimeSec,
  );
}

export function isClosedCandle(c: StructureCandle): boolean {
  if (typeof c.isClosed === "boolean") return c.isClosed;
  if (typeof c.closed === "boolean") return c.closed;
  return true;
}
