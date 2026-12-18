/**
 * Phase 5C Step 2 / Phase 11 — versioned harmonic Fibonacci ratio tables.
 * Ranges are explicit policy inputs — not universal market laws.
 * Exact ratios use exactTol rather than silent rounding.
 *
 * Shark project convention (P11-F015, owner-preserved): XABCD labels plus
 * required CD/XC. This is not rewritten to 0-X-A-B-C and is not claimed
 * equivalent to every external Shark definition.
 */
import type { MifHarmonicPatternRatioPolicy, MifHarmonicRatioRange } from "./types.js";

function exact(target: number, tol = 0.04): MifHarmonicRatioRange {
  return { min: null, max: null, exact: target, exactTol: tol };
}

function band(min: number, max: number): MifHarmonicRatioRange {
  return { min, max, exact: null, exactTol: 0 };
}

/** Built-in ratio policies. Numerical bands remain MIF_HARMONIC_RATIO_TABLE_V1. */
export const MIF_HARMONIC_RATIO_TABLE_V1: readonly MifHarmonicPatternRatioPolicy[] = [
  {
    patternType: "GARTLEY",
    abOfXa: exact(0.618, 0.04),
    bcOfAb: band(0.382, 0.886),
    cdOfBc: band(1.272, 1.618),
    adOfXa: exact(0.786, 0.04),
  },
  {
    patternType: "BAT",
    abOfXa: band(0.382, 0.5),
    bcOfAb: band(0.382, 0.886),
    cdOfBc: band(1.618, 2.618),
    adOfXa: exact(0.886, 0.04),
  },
  {
    patternType: "BUTTERFLY",
    abOfXa: exact(0.786, 0.04),
    bcOfAb: band(0.382, 0.886),
    cdOfBc: band(1.618, 2.618),
    adOfXa: band(1.27, 1.618),
  },
  {
    patternType: "CRAB",
    abOfXa: band(0.382, 0.618),
    bcOfAb: band(0.382, 0.886),
    cdOfBc: band(2.24, 3.618),
    adOfXa: exact(1.618, 0.05),
  },
  {
    patternType: "SHARK",
    abOfXa: band(1.13, 1.618),
    bcOfAb: band(1.618, 2.24),
    cdOfBc: band(0.886, 1.618),
    adOfXa: band(0.886, 1.13),
    cdOfXc: band(0.886, 1.13),
  },
];

/**
 * Inclusive comparison slack tied to IEEE representable inputs.
 * This does not widen Carney/project bands; it only absorbs ulp error at exact endpoints.
 */
export function harmonicRatioCompareEpsilon(measured: number, bound: number): number {
  const scale = Math.max(1, Math.abs(measured), Math.abs(bound));
  return 64 * Number.EPSILON * scale;
}

/**
 * Reconstruction slack from admitted IEEE prices.
 * Bound is derived from price magnitude and the ratio denominator; it does not widen policy bands.
 */
export function harmonicRatioReconstructionSlack(
  prices: readonly number[],
  denominator: number | null,
  measured: number | null,
  bound: number,
): number {
  const base = harmonicRatioCompareEpsilon(measured ?? 0, bound);
  if (denominator == null || !(denominator > 0) || measured == null || !Number.isFinite(measured)) return base;
  const mag = Math.max(1, ...prices.filter((p) => Number.isFinite(p)).map((p) => Math.abs(p)));
  const recon = (32 * Number.EPSILON * mag * (1 + Math.abs(measured))) / denominator;
  return Math.max(base, recon);
}

export function ratioPasses(measured: number, range: MifHarmonicRatioRange, slack?: number): {
  passed: boolean;
  deviation: number | null;
} {
  if (!Number.isFinite(measured) || measured <= 0) {
    return { passed: false, deviation: null };
  }
  if (range.exact != null) {
    if (!Number.isFinite(range.exact) || !Number.isFinite(range.exactTol) || range.exactTol < 0) {
      return { passed: false, deviation: null };
    }
    const deviation = Math.abs(measured - range.exact);
    const eps = slack ?? harmonicRatioCompareEpsilon(measured, range.exact);
    return { passed: deviation <= range.exactTol + eps, deviation };
  }
  if (range.min != null && range.max != null) {
    if (!Number.isFinite(range.min) || !Number.isFinite(range.max) || range.min > range.max) {
      return { passed: false, deviation: null };
    }
    const epsLo = slack ?? harmonicRatioCompareEpsilon(measured, range.min);
    const epsHi = slack ?? harmonicRatioCompareEpsilon(measured, range.max);
    const passed = measured + epsLo >= range.min && measured - epsHi <= range.max;
    const deviation = passed
      ? 0
      : measured < range.min
        ? range.min - measured
        : measured - range.max;
    return { passed, deviation };
  }
  return { passed: false, deviation: null };
}

export function legRatio(from: number, to: number, baseFrom: number, baseTo: number): number | null {
  if (![from, to, baseFrom, baseTo].every(Number.isFinite)) return null;
  const leg = Math.abs(to - from);
  const base = Math.abs(baseTo - baseFrom);
  if (!(base > 0) || !Number.isFinite(leg) || !Number.isFinite(base)) return null;
  const ratio = leg / base;
  return Number.isFinite(ratio) ? ratio : null;
}

export function legLength(from: number, to: number): number | null {
  if (![from, to].every(Number.isFinite)) return null;
  const leg = Math.abs(to - from);
  return Number.isFinite(leg) ? leg : null;
}
