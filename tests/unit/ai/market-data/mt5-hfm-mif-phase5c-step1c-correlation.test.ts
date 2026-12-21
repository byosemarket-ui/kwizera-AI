/**
 * Phase 5C Step 1C — pattern/Fibonacci correlation & confluence (v2 contract, Phase 12 Step 12.2).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  calculateConfluence,
  correlatePatternFibonacci,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
  type MifUnifiedChartAnalysisPolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair, FIXTURE_REF_TIME_SEC } from "./fixtures/unified-authority-fixture";

type Pair = ReturnType<typeof buildFixturePair>;
const correlate = (pair: Pair, fibonacci = pair.fibonacci) =>
  correlatePatternFibonacci({
    pattern: pair.pattern,
    fibonacci,
    policy: MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
    cutoff: pair.cutoff,
    fibonacciUsableUtc: pair.cutoff - 1200,
    impulseId: pair.fibonacci.evidence?.impulseId ?? null,
  });

describe("Phase 5C Step1C — correlation", () => {
  it("aligns neckline with matching Fibonacci retracement without rounding", () => {
    const pair = buildFixturePair();
    const { relationships } = correlate(pair);
    const hit = relationships.find(
      (r) => r.patternReference.available && r.fibonacciRatio === 0.5 && r.withinTolerance,
    );
    expect(hit).toBeTruthy();
    expect(hit!.patternReference.price).toBe(100);
    expect(hit!.fibonacciPrice).toBe(100);
    expect(hit!.absoluteDistance).toBe(0);
    expect(hit!.eligible).toBe(true);
    const far = relationships.find((r) => r.fibonacciRatio === 0.618 && r.patternReference.available);
    expect(far!.fibonacciPrice).toBe(97.64);
    expect(far!.precisionOk).toBe(true);
  });

  it("reports unavailable for sloped boundary without reference timestamp", () => {
    const pair = buildFixturePair({
      detections: [{ id: "det-tri", patternType: "ASCENDING_TRIANGLE", necklinePrice: null, upperPrice: 110 }],
    });
    pair.pattern.detections[0]!.upperBoundary = {
      kind: "sloped",
      priceAtStart: 110,
      timeSecStart: 1_700_000_000,
      priceAtEnd: 108,
      timeSecEnd: 1_700_010_000,
      slopePerSec: -0.0002,
      label: "upper",
    };
    const fibonacci = { ...pair.fibonacci, anchorA: null, anchorB: null };
    const { relationships, referenceTimeSec } = correlate(pair, fibonacci);
    expect(referenceTimeSec).toBeNull();
    expect(relationships.some((r) => !r.patternReference.available)).toBe(true);
    expect(relationships.every((r) => !r.eligible)).toBe(true);
  });

  it("projects sloped triangle boundary at Fibonacci anchorB time", () => {
    const t0 = 1_700_000_000;
    const t1 = FIXTURE_REF_TIME_SEC;
    const slope = (108 - 110) / (t1 - t0);
    const projected = 110 + slope * (t1 - t0);
    const pair = buildFixturePair({
      detections: [{ id: "det-sym", patternType: "SYMMETRICAL_TRIANGLE", necklinePrice: null, upperPrice: 110, lowerPrice: 100 }],
      levels: [{ ratio: 0.5, price: projected, kind: "retracement" }],
    });
    pair.pattern.detections[0]!.upperBoundary = {
      kind: "sloped",
      priceAtStart: 110,
      timeSecStart: t0,
      priceAtEnd: 108,
      timeSecEnd: t1,
      slopePerSec: slope,
      label: "upper",
    };
    const { relationships } = correlate(pair);
    const upperHit = relationships.find(
      (r) => r.patternReference.referenceKind === "UPPER_BOUNDARY" && r.patternReference.available && r.withinTolerance,
    );
    expect(upperHit).toBeTruthy();
    expect(upperHit!.patternReference.price).toBeCloseTo(projected, 10);
  });

  it("grades confluence from policy thresholds without inventing trade probability", () => {
    const pair = buildFixturePair();
    const u = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
    });
    expect(u.confluence.analyticalReferenceOnly).toBe(true);
    expect(u.confluence.explanation).toContain("not a trade probability");
    expect(["MODERATE", "STRONG"]).toContain(u.confluence.grade);
    expect(u.confluence.components.comparisonCount).toBeGreaterThan(0);
    const direct = calculateConfluence({
      relationships: [],
      policy: MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
      qualityStatus: "VALID",
    });
    expect(direct.grade).toBe("INSUFFICIENT_DATA");
  });

  it("does not fabricate confluence when no detections exist", () => {
    const pair = buildFixturePair({ detections: [] });
    const unified = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
    });
    expect(unified.relationships).toHaveLength(0);
    expect(unified.confluence.components.withinToleranceCount).toBe(0);
    expect(unified.confluence.grade).toBe("INSUFFICIENT_DATA");
  });

  it("rejects invalid policy confluence settings", () => {
    const bad: MifUnifiedChartAnalysisPolicy = {
      ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
      moderateMinHits: 5,
      strongMinHits: 2,
    };
    const pair = buildFixturePair();
    const unified = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      policy: bad,
      assessmentTimestamp: pair.timestamp,
    });
    expect(unified.status).toBe("BLOCKED");
  });
});
