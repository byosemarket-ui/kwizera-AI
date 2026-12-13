/**
 * ASCENDING / DESCENDING / SYMMETRICAL triangle matchers.
 * Pivot-only boundary fit (OLS on swing highs / lows). Never silent full-close regression.
 */
import {
  boundaryFromFit,
  confirmedOnly,
  fitPivotLine,
  priceMid,
  swingsForMatching,
} from "../geometry.js";
import type { PatternMatcherContext, RawPatternCandidate } from "./types.js";
import { maxGeometryAvailableAtSec, swingToPivot } from "./types.js";

function classifyTriangle(input: {
  upperSlope: number;
  lowerSlope: number;
  flatTolPerSec: number;
  minConvergencePerSec: number;
}): "ASCENDING_TRIANGLE" | "DESCENDING_TRIANGLE" | "SYMMETRICAL_TRIANGLE" | null {
  const { upperSlope, lowerSlope, flatTolPerSec, minConvergencePerSec } = input;
  const converging = upperSlope < lowerSlope - minConvergencePerSec
    || (upperSlope < -minConvergencePerSec && lowerSlope > minConvergencePerSec);
  // Expanding if boundaries diverge.
  if (upperSlope > lowerSlope + minConvergencePerSec && upperSlope > 0 && lowerSlope < 0) {
    return null;
  }
  if (!(upperSlope < lowerSlope) && Math.abs(upperSlope - lowerSlope) < minConvergencePerSec) {
    // Nearly parallel — reject unless one is flat enough for classic triangle.
  }

  const upperFlat = Math.abs(upperSlope) <= flatTolPerSec;
  const lowerFlat = Math.abs(lowerSlope) <= flatTolPerSec;

  if (upperFlat && lowerSlope > flatTolPerSec) {
    return "ASCENDING_TRIANGLE";
  }
  if (lowerFlat && upperSlope < -flatTolPerSec) {
    return "DESCENDING_TRIANGLE";
  }
  if (upperSlope < -flatTolPerSec && lowerSlope > flatTolPerSec && converging) {
    return "SYMMETRICAL_TRIANGLE";
  }
  // Also accept converging when upper declining and lower rising without flat.
  if (upperSlope < lowerSlope - minConvergencePerSec && upperSlope < 0 && lowerSlope > 0) {
    return "SYMMETRICAL_TRIANGLE";
  }
  return null;
}

export function matchTriangles(ctx: PatternMatcherContext): RawPatternCandidate[] {
  const swings = swingsForMatching(ctx.swings, ctx.policy, !ctx.allowConfirmed);
  // Keep a short post-structure candle window free of fit pivots so a later
  // breakout extreme cannot rewrite the triangle boundary (ASC/DESC flatness).
  // Matcher-only contexts may pass candles=[] — do not apply an index cutoff then.
  const minPostBars = 2;
  const maxFitIndex = ctx.candles.length > 0
    ? Math.max(0, ctx.candles.length - 1 - minPostBars)
    : Number.POSITIVE_INFINITY;
  const highs = swings.filter((s) => s.kind === "HIGH" && s.index <= maxFitIndex);
  const lows = swings.filter((s) => s.kind === "LOW" && s.index <= maxFitIndex);
  const minT = ctx.policy.triangleMinTouchesPerBoundary;
  if (highs.length < minT || lows.length < minT) return [];

  // Flatness / convergence policy is defined per bar. Prefer the candle interval.
  // Do not use raw swing-time medians: co-temporal HIGH+LOW fractals yield delta=0 and
  // collapse barSec→1, which inflates flatTolPerSec and misclassifies ASC/DESC as SYM.
  let barSec = 3600;
  if (ctx.candles.length >= 2) {
    const candleDelta = ctx.candles[1]!.time - ctx.candles[0]!.time;
    if (Number.isFinite(candleDelta) && candleDelta > 0) {
      barSec = candleDelta;
    }
  } else {
    const uniqueTimes = [
      ...new Set(confirmedOnly(ctx.swings).map((s) => s.time)),
    ].sort((a, b) => a - b);
    if (uniqueTimes.length >= 2) {
      const deltas: number[] = [];
      for (let i = 1; i < uniqueTimes.length; i += 1) {
        const d = uniqueTimes[i]! - uniqueTimes[i - 1]!;
        if (d > 0) deltas.push(d);
      }
      deltas.sort((a, b) => a - b);
      if (deltas.length > 0) barSec = Math.max(deltas[Math.floor(deltas.length / 2)]!, 1);
    }
  }
  const flatTolPerSec = (ctx.policy.triangleFlatSlopeAtrMult * ctx.atr) / barSec;
  const minConvPerSec = ctx.policy.triangleMinConvergencePerBar / barSec;

  const out: RawPatternCandidate[] = [];
  const seen = new Set<string>();
  const maxTake = Math.min(6, highs.length, lows.length);
  for (let take = Math.max(minT, 2); take <= maxTake; take += 1) {
    const hi = highs.slice(-take);
    const lo = lows.slice(-take);
    const upperPts = hi.map((s) => ({ timeSec: s.time, price: s.price }));
    const lowerPts = lo.map((s) => ({ timeSec: s.time, price: s.price }));
    const upperFit = fitPivotLine(upperPts);
    const lowerFit = fitPivotLine(lowerPts);
    if (!upperFit || !lowerFit) continue;
    if (upperFit.meanAbsResidual / ctx.atr > ctx.policy.triangleMaxResidualAtr) continue;
    if (lowerFit.meanAbsResidual / ctx.atr > ctx.policy.triangleMaxResidualAtr) continue;
    if (upperFit.slopePerSec > flatTolPerSec && lowerFit.slopePerSec < -flatTolPerSec) continue;

    const kind = classifyTriangle({
      upperSlope: upperFit.slopePerSec,
      lowerSlope: lowerFit.slopePerSec,
      flatTolPerSec,
      minConvergencePerSec: minConvPerSec,
    });
    if (!kind) continue;

    const key = `${kind}:${hi.map((s) => s.id).join(",")}:${lo.map((s) => s.id).join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const upperBoundary = boundaryFromFit("triangle-upper", upperPts, upperFit);
    const lowerBoundary = boundaryFromFit("triangle-lower", lowerPts, lowerFit);
    const lastHi = hi[hi.length - 1]!;
    const lastLo = lo[lo.length - 1]!;
    const afterPivotTimeSec = Math.max(lastHi.time, lastLo.time);
    const geometryAvailableAtSec = maxGeometryAvailableAtSec([...hi, ...lo], ctx.candles);
    const mid = priceMid(lastHi.price, lastLo.price);
    const breakBoundary = kind === "DESCENDING_TRIANGLE" ? lowerBoundary : upperBoundary;
    const direction =
      kind === "ASCENDING_TRIANGLE"
        ? "BULLISH" as const
        : kind === "DESCENDING_TRIANGLE"
          ? "BEARISH" as const
          : "NONE" as const;
    const touchScore = Math.min(1, (hi.length + lo.length) / (2 * minT) / 2 + 0.5);
    const residScore = 1 - Math.min(
      1,
      Math.max(upperFit.meanAbsResidual, lowerFit.meanAbsResidual)
        / Math.max(ctx.policy.triangleMaxResidualAtr * ctx.atr, 1e-12),
    );
    const base = {
      pivots: [
        ...hi.map((s, i) => swingToPivot(`HIGH_${i + 1}`, s)),
        ...lo.map((s, i) => swingToPivot(`LOW_${i + 1}`, s)),
      ],
      neckline: null,
      upperBoundary,
      lowerBoundary,
      afterPivotTimeSec,
      geometryAvailableAtSec,
      midPrice: mid,
      geometryValid: true,
      structureInvalidated: false,
      measurements: {
        upperSlopePerSec: upperFit.slopePerSec,
        lowerSlopePerSec: lowerFit.slopePerSec,
        upperResidual: upperFit.meanAbsResidual,
        lowerResidual: lowerFit.meanAbsResidual,
        upperResidualAtr: upperFit.meanAbsResidual / ctx.atr,
        lowerResidualAtr: lowerFit.meanAbsResidual / ctx.atr,
        highTouches: hi.length,
        lowTouches: lo.length,
        atrMethodId: ctx.policy.atrMethodId,
        geometricHypothesisDirection: direction,
      },
      geometryFit: residScore,
      depthOrProminence: residScore,
      symmetryOrTouches: touchScore,
    };

    if (kind === "SYMMETRICAL_TRIANGLE") {
      out.push({
        ...base,
        patternType: kind,
        breakBoundary: upperBoundary,
        breakoutDirection: "BEARISH",
      });
      out.push({
        ...base,
        patternType: kind,
        breakBoundary: lowerBoundary,
        breakoutDirection: "BULLISH",
      });
    } else {
      out.push({
        ...base,
        patternType: kind,
        breakBoundary,
        breakoutDirection: direction === "NONE" ? "BEARISH" : direction,
      });
    }
  }
  return out;
}
