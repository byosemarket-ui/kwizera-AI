/**
 * Phase 5C Step 1C — unified quality aggregation (v2 contract, Phase 12 Step 12.2).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  MIF_UCA_QUALITY_BLOCKED,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair, type FixtureOptions } from "./fixtures/unified-authority-fixture";

const run = (opts: FixtureOptions) => {
  const pair = buildFixturePair(opts);
  return {
    pair,
    u: assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
    }),
  };
};

describe("Phase 5C Step1C — unified quality", () => {
  it("VALID sources can yield VALID unified status", () => {
    const { u } = run({ detections: [{ id: "d1", lifecycle: "FORMING" }] });
    expect(u.status).toBe("VALID");
    expect(u.preservedPatternLifecycles[0]?.lifecycle).toBe("FORMING");
    expect(u.authority.eligible).toBe(true);
  });

  it("WARNING is not upgraded to VALID", () => {
    const { u } = run({ patternStatus: "WARNING", patternQualityStatus: "WARNING" });
    expect(u.status).toBe("WARNING");
    expect(u.status).not.toBe("VALID");
  });

  it("DEGRADED is not upgraded to VALID", () => {
    const { u } = run({ patternStatus: "DEGRADED", patternQualityStatus: "DEGRADED" });
    expect(u.status).toBe("DEGRADED");
  });

  it("BLOCKED quality blocks unified assessment", () => {
    const { u } = run({ patternQualityStatus: "BLOCKED" });
    expect(u.status).toBe("BLOCKED");
    expect(u.blockingCodes).toContain(MIF_UCA_QUALITY_BLOCKED);
  });

  it("CONFIRMED pattern with incompatible fibonacci does not fabricate confluence", () => {
    const pair = buildFixturePair();
    const f = { ...pair.fibonacci, providerSymbol: "EURUSD" };
    const u = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: f,
      assessmentTimestamp: pair.timestamp,
    });
    expect(u.diagnostics.compatible).toBe(false);
    expect(u.confluence.grade).toBe("INCOMPATIBLE");
    expect(u.preservedPatternLifecycles[0]?.lifecycle).toBe("CONFIRMED");
    expect(u.relationships).toHaveLength(0);
  });
});
