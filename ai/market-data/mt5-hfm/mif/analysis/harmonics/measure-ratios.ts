/**
 * Phase 5C Step 2 — pattern-specific Fibonacci ratio measurement.
 * Measured values are never silently rounded to force a match.
 * Distinct legs: XA=|A−X|, AD=|D−A|, CD=|D−C|, XC=|C−X|.
 */
import { harmonicRatioReconstructionSlack, legLength, legRatio, ratioPasses } from "./ratios.js";
import type {
  MifHarmonicPatternRatioPolicy,
  MifHarmonicPatternType,
  MifHarmonicPolicy,
  MifHarmonicRatioMeasurement,
} from "./types.js";

export interface PivotPrices {
  x: number;
  a: number;
  b: number;
  c: number;
  d: number;
}

export function measureHarmonicRatios(
  prices: PivotPrices,
  ratioPolicy: MifHarmonicPatternRatioPolicy,
): MifHarmonicRatioMeasurement[] {
  const ab = legLength(prices.a, prices.b);
  const xa = legLength(prices.x, prices.a);
  const bc = legLength(prices.b, prices.c);
  const cd = legLength(prices.c, prices.d);
  const ad = legLength(prices.a, prices.d);
  const xc = legLength(prices.x, prices.c);
  const abOfXa = legRatio(prices.a, prices.b, prices.x, prices.a);
  const bcOfAb = legRatio(prices.b, prices.c, prices.a, prices.b);
  const cdOfBc = legRatio(prices.c, prices.d, prices.b, prices.c);
  const adOfXa = legRatio(prices.a, prices.d, prices.x, prices.a);
  const cdOfXc = legRatio(prices.c, prices.d, prices.x, prices.c);

  const specs: Array<{
    id: MifHarmonicRatioMeasurement["id"];
    measured: number | null;
    numerator: number | null;
    denominator: number | null;
    range: typeof ratioPolicy.abOfXa;
    required: boolean;
  }> = [
    { id: "AB_XA", measured: abOfXa, numerator: ab, denominator: xa, range: ratioPolicy.abOfXa, required: true },
    { id: "BC_AB", measured: bcOfAb, numerator: bc, denominator: ab, range: ratioPolicy.bcOfAb, required: true },
    { id: "CD_BC", measured: cdOfBc, numerator: cd, denominator: bc, range: ratioPolicy.cdOfBc, required: true },
    { id: "AD_XA", measured: adOfXa, numerator: ad, denominator: xa, range: ratioPolicy.adOfXa, required: true },
  ];
  if (ratioPolicy.cdOfXc) {
    specs.push({
      id: "CD_XC",
      measured: cdOfXc,
      numerator: cd,
      denominator: xc,
      range: ratioPolicy.cdOfXc,
      required: true,
    });
  }

  return specs.map((s) => {
    if (s.measured == null || !Number.isFinite(s.measured)) {
      return {
        id: s.id,
        measured: null,
        numerator: s.numerator,
        denominator: s.denominator,
        expectedMin: s.range.min,
        expectedMax: s.range.max,
        expectedExact: s.range.exact,
        exactTol: s.range.exactTol,
        deviation: null,
        passed: false,
      };
    }
    const bound = s.range.exact ?? s.range.max ?? s.range.min ?? 0;
    const slack = harmonicRatioReconstructionSlack(
      [prices.x, prices.a, prices.b, prices.c, prices.d],
      s.denominator,
      s.measured,
      bound,
    );
    const { passed, deviation } = ratioPasses(s.measured, s.range, slack);
    return {
      id: s.id,
      measured: s.measured,
      numerator: s.numerator,
      denominator: s.denominator,
      expectedMin: s.range.min,
      expectedMax: s.range.max,
      expectedExact: s.range.exact,
      exactTol: s.range.exactTol,
      deviation,
      passed: s.required ? passed : true,
    };
  });
}

export function geometryFitFromRatios(ratios: readonly MifHarmonicRatioMeasurement[]): number {
  if (ratios.length === 0) return 0;
  let score = 0;
  for (const r of ratios) {
    if (!r.passed) {
      score += 0;
      continue;
    }
    if (r.deviation == null) {
      score += 1;
      continue;
    }
    const tol = r.expectedExact != null
      ? Math.max(r.expectedExact * 0.05, 0.02)
      : r.expectedMax != null && r.expectedMin != null
        ? Math.max((r.expectedMax - r.expectedMin) / 2, 0.02)
        : 0.05;
    score += Math.max(0, 1 - r.deviation / tol);
  }
  return Math.max(0, Math.min(1, score / ratios.length));
}

export function findMatchingPatternTypes(
  prices: PivotPrices,
  policy: MifHarmonicPolicy,
): Array<{
  patternType: MifHarmonicPatternType;
  ratios: MifHarmonicRatioMeasurement[];
  allRequiredRatiosPassed: boolean;
  geometryFit: number;
  ratioPolicy: MifHarmonicPatternRatioPolicy;
}> {
  if (![prices.x, prices.a, prices.b, prices.c, prices.d].every(Number.isFinite)) return [];
  const out: Array<{
    patternType: MifHarmonicPatternType;
    ratios: MifHarmonicRatioMeasurement[];
    allRequiredRatiosPassed: boolean;
    geometryFit: number;
    ratioPolicy: MifHarmonicPatternRatioPolicy;
  }> = [];
  for (const ratioPolicy of policy.patternRatios) {
    const ratios = measureHarmonicRatios(prices, ratioPolicy);
    const allRequiredRatiosPassed = ratios.every((r) => r.passed);
    if (!allRequiredRatiosPassed) continue;
    out.push({
      patternType: ratioPolicy.patternType,
      ratios,
      allRequiredRatiosPassed,
      geometryFit: geometryFitFromRatios(ratios),
      ratioPolicy,
    });
  }
  return out;
}
