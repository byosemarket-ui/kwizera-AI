/**
 * Phase 5C Step 1C — unified identity determinism (v2 contract, Phase 12 Step 12.2).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair } from "./fixtures/unified-authority-fixture";

describe("Phase 5C Step1C — determinism", () => {
  it("repeats identity independent of wall-clock/trace; no source mutation", () => {
    const pair = buildFixturePair();
    const pSnap = JSON.stringify(pair.pattern);
    const fSnap = JSON.stringify(pair.fibonacci);
    const a = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
      assessmentId: "trace-A",
    });
    const realNow = Date.now;
    Date.now = () => realNow() + 10 * 365 * 86_400_000;
    let b;
    try {
      b = assessMifUnifiedChartAnalysis({
        pattern: pair.pattern,
        fibonacci: pair.fibonacci,
        assessmentTimestamp: pair.timestamp,
        assessmentId: "trace-B",
      });
    } finally {
      Date.now = realNow;
    }
    expect(a.inputIdentity).toBe(b.inputIdentity);
    expect(a.assessmentId).toBe(b.assessmentId);
    expect(a.traceId).toBe("trace-A");
    expect(b.traceId).toBe("trace-B");
    expect(a.relationships.map((r) => r.relationshipId)).toEqual(b.relationships.map((r) => r.relationshipId));
    expect(JSON.stringify(pair.pattern)).toBe(pSnap);
    expect(JSON.stringify(pair.fibonacci)).toBe(fSnap);
    expect(a.doesNotApproveAiReasoning).toBe(true);
    expect(a.placesOrders).toBe(false);
  });

  it("changes identity when pattern, fibonacci, or policy changes", () => {
    const base = buildFixturePair();
    const baseline = assessMifUnifiedChartAnalysis({
      pattern: base.pattern,
      fibonacci: base.fibonacci,
      assessmentTimestamp: base.timestamp,
    });
    const patDifferent = buildFixturePair({ detections: [{ id: "other-det", necklinePrice: 100 }] });
    const patChanged = assessMifUnifiedChartAnalysis({
      pattern: patDifferent.pattern,
      fibonacci: base.fibonacci,
      assessmentTimestamp: base.timestamp,
    });
    const fibDifferent = buildFixturePair({ levels: [{ ratio: 0.5, price: 100.0001, kind: "retracement" }] });
    const fibChanged = assessMifUnifiedChartAnalysis({
      pattern: base.pattern,
      fibonacci: fibDifferent.fibonacci,
      assessmentTimestamp: base.timestamp,
    });
    const policyChanged = assessMifUnifiedChartAnalysis({
      pattern: base.pattern,
      fibonacci: base.fibonacci,
      policy: { ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, policyVersion: "2.0.1-test", confluenceTolRel: 0.01 },
      assessmentTimestamp: base.timestamp,
    });
    expect(patChanged.inputIdentity).not.toBe(baseline.inputIdentity);
    expect(fibChanged.inputIdentity).not.toBe(baseline.inputIdentity);
    expect(policyChanged.inputIdentity).not.toBe(baseline.inputIdentity);
    expect(policyChanged.policyDigest).not.toBe(baseline.policyDigest);
  });
});
