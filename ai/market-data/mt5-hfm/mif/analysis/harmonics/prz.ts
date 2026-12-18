/**
 * Phase 11 — Potential Reversal Zone from Fibonacci projections.
 * Preserves midpoint-projection min/max union (AD/CD, plus Shark XC).
 * Convergence is a mandatory eligibility gate. Analytical reference only.
 */
import type { MifHarmonicOrientation, MifHarmonicPatternRatioPolicy, MifHarmonicPrz } from "./types.js";
import type { PivotPrices } from "./measure-ratios.js";

function projectAd(prices: PivotPrices, ratio: number, orientation: MifHarmonicOrientation): number {
  const xa = Math.abs(prices.a - prices.x);
  return orientation === "BULLISH" ? prices.a - ratio * xa : prices.a + ratio * xa;
}

function projectCd(prices: PivotPrices, ratio: number, orientation: MifHarmonicOrientation): number {
  const bc = Math.abs(prices.c - prices.b);
  return orientation === "BULLISH" ? prices.c - ratio * bc : prices.c + ratio * bc;
}

function midOrExact(range: { min: number | null; max: number | null; exact: number | null }): number | null {
  if (range.exact != null) return Number.isFinite(range.exact) ? range.exact : null;
  if (range.min != null && range.max != null && Number.isFinite(range.min) && Number.isFinite(range.max)) {
    return (range.min + range.max) / 2;
  }
  return null;
}

const EMPTY: MifHarmonicPrz = {
  low: null,
  high: null,
  width: null,
  widthAtr: null,
  contributingProjections: [],
  convergenceOk: false,
  analyticalReferenceOnly: true,
};

/**
 * PRZ from AD and CD (and CD/XC for Shark) target projections.
 * Convergence = projections fall within maxPrzWidthAtr * atr.
 */
export function computePrz(input: {
  prices: PivotPrices;
  orientation: MifHarmonicOrientation;
  ratioPolicy: MifHarmonicPatternRatioPolicy;
  atr: number;
  maxPrzWidthAtr: number;
  minPrzProjections: number;
}): MifHarmonicPrz {
  if (![input.prices.x, input.prices.a, input.prices.b, input.prices.c, input.prices.d].every(Number.isFinite)) {
    return EMPTY;
  }
  if (!(input.atr > 0) || !Number.isFinite(input.atr) || !(input.maxPrzWidthAtr > 0) || !Number.isFinite(input.maxPrzWidthAtr)) {
    return EMPTY;
  }
  const projections: Array<{ id: string; price: number }> = [];
  const adTarget = midOrExact(input.ratioPolicy.adOfXa);
  const cdTarget = midOrExact(input.ratioPolicy.cdOfBc);

  if (adTarget != null) {
    const price = projectAd(input.prices, adTarget, input.orientation);
    if (Number.isFinite(price)) projections.push({ id: "AD_XA_PROJ", price });
  }
  if (cdTarget != null) {
    const price = projectCd(input.prices, cdTarget, input.orientation);
    if (Number.isFinite(price)) projections.push({ id: "CD_BC_PROJ", price });
  }
  if (input.ratioPolicy.cdOfXc) {
    const xcTarget = midOrExact(input.ratioPolicy.cdOfXc);
    if (xcTarget != null) {
      const xc = Math.abs(input.prices.c - input.prices.x);
      const price =
        input.orientation === "BULLISH"
          ? input.prices.c - xcTarget * xc
          : input.prices.c + xcTarget * xc;
      if (Number.isFinite(price)) projections.push({ id: "CD_XC_PROJ", price });
    }
  }

  if (projections.length < input.minPrzProjections) {
    return { ...EMPTY, contributingProjections: projections };
  }

  const prices = projections.map((p) => p.price);
  if (prices.some((p) => !Number.isFinite(p))) {
    return { ...EMPTY, contributingProjections: projections };
  }
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const width = high - low;
  if (![low, high, width].every(Number.isFinite) || width < 0) {
    return { ...EMPTY, contributingProjections: projections };
  }
  const widthAtr = width / input.atr;
  const convergenceOk =
    Number.isFinite(widthAtr) && widthAtr <= input.maxPrzWidthAtr && projections.length >= input.minPrzProjections;

  return {
    low,
    high,
    width,
    widthAtr: Number.isFinite(widthAtr) ? widthAtr : null,
    contributingProjections: projections,
    convergenceOk,
    analyticalReferenceOnly: true,
  };
}
