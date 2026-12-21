/**
 * Phase 12 Step 12.2 — Unified Chart Analysis: lifecycle eligibility, independent evidence
 * accounting, conflict representation, bounds and malformed-input safety
 * (P12-F002, F005, F006, F008).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
  type MifUnifiedChartAnalysisAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair, type FixtureDetection, type FixtureOptions } from "./fixtures/unified-authority-fixture";

const assess = (opts: FixtureOptions = {}, extra: Record<string, unknown> = {}) => {
  const pair = buildFixturePair(opts);
  return {
    pair,
    u: assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
      ...extra,
    }),
  };
};
const hits = (u: MifUnifiedChartAnalysisAssessment) =>
  u.relationships.filter((r) => r.eligible && r.withinTolerance).length;

describe("P12-F002 lifecycle and blocked-evidence eligibility", () => {
  const ineligible: Array<[string, FixtureDetection]> = [
    ["FORMING", { id: "x", lifecycle: "FORMING" }],
    ["FAILED", { id: "x", lifecycle: "FAILED", confirmationMet: true }],
    ["INVALIDATED", { id: "x", lifecycle: "INVALIDATED", confirmationMet: true }],
    ["structure invalidated", { id: "x", lifecycle: "CONFIRMED", structureInvalidated: true }],
    ["confirmation on FORMING bar", { id: "x", lifecycle: "CONFIRMED", candleState: "FORMING" }],
    ["unconfirmed CONFIRMED label", { id: "x", lifecycle: "CONFIRMED", confirmationMet: false }],
    ["unknown lifecycle", { id: "x", lifecycle: "SUPERSEDED" as unknown as "FORMING" }],
    ["unknown pattern type", { id: "x", patternType: "ELLIOTT_WAVE" }],
    ["no usable time", { id: "x", usableUtc: null }],
  ];
  for (const [label, det] of ineligible) {
    it(`${label}: zero eligible hits, diagnostics retained with reason codes`, () => {
      const { u } = assess({ detections: [det] });
      expect(hits(u)).toBe(0);
      expect(u.confluence.components.independentSupportGroupCount).toBe(0);
      expect(u.confluence.grade).toBe("INSUFFICIENT_DATA");
      expect(u.relationships.length).toBeGreaterThan(0);
      expect(u.relationships.every((r) => !r.eligible && r.exclusionReasons.length > 0)).toBe(true);
      // Descriptive geometry stays visible for display.
      expect(u.relationships.some((r) => r.absoluteDistance != null)).toBe(true);
      expect(u.preservedPatternLifecycles).toHaveLength(1);
    });
  }

  it("a diagnostic-only hit is counted separately and never contributes to the grade", () => {
    const { u } = assess({ detections: [{ id: "f", lifecycle: "FORMING" }] });
    expect(u.confluence.components.diagnosticHitCount).toBeGreaterThan(0);
    expect(u.confluence.components.withinToleranceCount).toBe(0);
  });

  it("CONFIRMED CLOSED-bar detection is eligible with an established usable time", () => {
    const { u } = assess();
    expect(hits(u)).toBe(1);
    const r = u.relationships.find((x) => x.eligible && x.withinTolerance)!;
    expect(r.usableUtc).not.toBeNull();
    expect(r.direction).toBe("BEARISH");
    expect(r.dependencyGroupId).toMatch(/^depgrp:/);
  });

  it("a BLOCKED pattern source retains BLOCKED/INSUFFICIENT status and zero eligible hits", () => {
    const { u } = assess({ patternStatus: "BLOCKED", patternQualityStatus: "BLOCKED" });
    expect(u.status).toBe("BLOCKED");
    expect(u.confluence.components.independentSupportGroupCount).toBe(0);
    expect(u.relationships).toHaveLength(0);
  });

  it("lifecycle labels are preserved, not rewritten", () => {
    const { u } = assess({
      detections: [{ id: "a", lifecycle: "FAILED", confirmationMet: true }, { id: "b" }],
    });
    expect(u.preservedPatternLifecycles.map((p) => p.lifecycle).sort()).toEqual(["CONFIRMED", "FAILED"]);
  });
});

describe("P12-F005 independent evidence accounting", () => {
  it("exact duplicate evidence is counted once", () => {
    const dets: FixtureDetection[] = Array.from({ length: 5 }, (_, i) => ({
      id: `copy-${i}`,
      patternIdentity: "same-pattern",
      pivotIds: ["s1", "s2", "s3"],
    }));
    const { u } = assess({ detections: dets });
    expect(u.coverage.rawComparisonCount).toBe(15);
    expect(u.coverage.uniqueRelationshipCount).toBe(3);
    expect(u.confluence.components.independentSupportGroupCount).toBe(1);
    expect(u.confluence.grade).toBe("MODERATE");
    expect(u.relationships.find((r) => r.withinTolerance)!.duplicateCount).toBe(5);
  });

  it("relationships sharing a pivot form one dependency group", () => {
    const { u } = assess({
      detections: [
        { id: "a", patternIdentity: "pa", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "b", patternIdentity: "pb", pivotIds: ["s3", "s4", "s5"], necklinePrice: 97.64 },
      ],
    });
    expect(hits(u)).toBe(2);
    expect(u.confluence.components.independentSupportGroupCount).toBe(1);
    expect(u.confluence.components.sharedDependencyGroupCount).toBe(1);
    expect(u.confluence.grade).toBe("MODERATE");
  });

  it("two relationships hitting the same Fibonacci level are one independent group", () => {
    const { u } = assess({
      detections: [
        { id: "a", patternIdentity: "pa", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "b", patternIdentity: "pb", pivotIds: ["s4", "s5", "s6"], necklinePrice: 100 },
      ],
    });
    expect(hits(u)).toBe(2);
    expect(u.confluence.components.independentSupportGroupCount).toBe(1);
  });

  it("fully independent evidence at different levels is counted separately", () => {
    const { u } = assess({
      detections: [
        { id: "a", patternIdentity: "pa", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "b", patternIdentity: "pb", pivotIds: ["s4", "s5", "s6"], necklinePrice: 97.64 },
      ],
    });
    expect(u.confluence.components.independentSupportGroupCount).toBe(2);
    expect(u.confluence.grade).toBe("STRONG");
    expect(new Set(u.dependencyGroups.map((g) => g.dependencyGroupId)).size).toBe(2);
  });

  it("grade thresholds count groups, so inflating raw pairs cannot manufacture STRONG", () => {
    const dets: FixtureDetection[] = Array.from({ length: 6 }, (_, i) => ({
      id: `d${i}`,
      patternIdentity: "same",
      pivotIds: ["s1", "s2"],
    }));
    const { u } = assess({ detections: dets });
    expect(u.confluence.grade).not.toBe("STRONG");
    expect(u.confluence.components.independentSupportGroupCount).toBe(1);
  });

  it("raw, unique and independent counts are all reported", () => {
    const { u } = assess({ detections: [{ id: "a" }, { id: "b", patternIdentity: "pid-a", pivotIds: ["x1", "x2", "x3"] }] });
    expect(u.coverage.rawComparisonCount).toBeGreaterThanOrEqual(u.coverage.uniqueRelationshipCount);
    expect(u.confluence.components.rawComparisonCount).toBe(u.coverage.rawComparisonCount);
    expect(u.confluence.components.independentSupportGroupCount).toBeLessThanOrEqual(hits(u));
  });
});

describe("P12-F006 opposition and conflict", () => {
  it("opposing confirmed directions from independent evidence are CONFLICTED and unresolved", () => {
    const { u } = assess({
      detections: [
        { id: "bear", patternIdentity: "pb", direction: "BEARISH", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "bull", patternIdentity: "pu", direction: "BULLISH", pivotIds: ["s4", "s5", "s6"], necklinePrice: 97.64 },
      ],
    });
    expect(u.confluence.grade).toBe("CONFLICTED");
    expect(u.conflicts).toHaveLength(1);
    expect(u.conflicts[0]!.resolution).toBe("UNRESOLVED_NO_ORDER_AUTHORITY");
    expect(u.conflicts[0]!.bullishGroupIds).toHaveLength(1);
    expect(u.conflicts[0]!.bearishGroupIds).toHaveLength(1);
    expect(u.status).toBe("WARNING");
    expect(u.warningCodes).toContain("OPPOSING_EVIDENCE");
    expect(u.confluence.components.bullishSupportGroupCount).toBe(1);
    expect(u.confluence.components.bearishSupportGroupCount).toBe(1);
  });

  it("opposing directions sharing a pivot form a CONFLICTED group, never a vote", () => {
    const { u } = assess({
      detections: [
        { id: "bear", patternIdentity: "pb", direction: "BEARISH", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "bull", patternIdentity: "pu", direction: "BULLISH", pivotIds: ["s3", "s4", "s5"], necklinePrice: 100 },
      ],
    });
    expect(u.confluence.grade).toBe("CONFLICTED");
    expect(u.dependencyGroups.some((g) => g.direction === "CONFLICTED")).toBe(true);
  });

  it("agreeing directions do not create conflict", () => {
    const { u } = assess({
      detections: [
        { id: "a", patternIdentity: "pa", direction: "BEARISH", pivotIds: ["s1", "s2", "s3"], necklinePrice: 100 },
        { id: "b", patternIdentity: "pb", direction: "BEARISH", pivotIds: ["s4", "s5", "s6"], necklinePrice: 97.64 },
      ],
    });
    expect(u.conflicts).toHaveLength(0);
    expect(u.confluence.grade).toBe("STRONG");
  });
});

describe("P12-F008 bounds and malformed input", () => {
  it("withholds (DEGRADED/WITHHELD) rather than expanding beyond policy bounds", () => {
    const dets: FixtureDetection[] = Array.from({ length: 65 }, (_, i) => ({ id: `d${i}` }));
    const t0 = Date.now();
    const { u } = assess({ detections: dets });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(u.confluence.grade).toBe("WITHHELD");
    expect(u.status).toBe("DEGRADED");
    expect(u.blockingCodes).toHaveLength(0);
    expect(u.findings.some((f) => f.code === "BOUNDS_EXCEEDED")).toBe(true);
    expect(u.relationships).toHaveLength(0);
    expect(u.coverage.complete).toBe(false);
  });

  it("level-count and comparison bounds are enforced before expansion (no 15,360-row output)", () => {
    const levels = Array.from({ length: 64 }, (_, i) => ({ ratio: 0.1 + i / 100, price: 90 + i, kind: "retracement" as const }));
    const dets: FixtureDetection[] = Array.from({ length: 64 }, (_, i) => ({ id: `d${i}`, upperPrice: 101, lowerPrice: 99 }));
    const { u } = assess({ detections: dets, levels });
    expect(u.relationships.length).toBeLessThanOrEqual(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.maxRetainedRelationships);
    expect(u.confluence.grade).toBe("WITHHELD");
  });

  it("bounded retained detail is deterministic and the grade is computed from the full unique set", () => {
    const dets: FixtureDetection[] = Array.from({ length: 12 }, (_, i) => ({
      id: `d${i}`,
      patternIdentity: `p${i}`,
      pivotIds: [`a${i}`, `b${i}`, `c${i}`],
      necklinePrice: 100,
      upperPrice: 100.01,
      lowerPrice: 97.64,
    }));
    const full = assess({ detections: dets }).u;
    const small = assess({ detections: dets }, { policy: { ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, maxRetainedRelationships: 10 } }).u;
    expect(full.coverage.omittedRelationshipCount).toBe(0);
    expect(small.relationships).toHaveLength(10);
    expect(small.coverage.omittedRelationshipCount).toBe(small.coverage.uniqueRelationshipCount - 10);
    expect(small.confluence.grade).toBe(full.confluence.grade);
    expect(small.confluence.components.independentSupportGroupCount).toBe(full.confluence.components.independentSupportGroupCount);
    const again = assess({ detections: dets }, { policy: { ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, maxRetainedRelationships: 10 } }).u;
    expect(again.relationships.map((r) => r.relationshipId)).toEqual(small.relationships.map((r) => r.relationshipId));
    // retained set keeps supporting hits first
    expect(small.relationships.filter((r) => r.eligible && r.withinTolerance).length).toBeGreaterThan(0);
  });

  it("never throws on malformed sources (null quality/detections/levels/entries)", () => {
    const base = buildFixturePair();
    const ts = base.timestamp;
    const cases: Array<[string, (p: typeof base) => { pattern: unknown; fibonacci: unknown }]> = [
      ["null pattern.qualityRef", (p) => ({ pattern: { ...p.pattern, qualityRef: null }, fibonacci: p.fibonacci })],
      ["null pattern.detections", (p) => ({ pattern: { ...p.pattern, detections: null }, fibonacci: p.fibonacci })],
      ["null fibonacci.qualityRef", (p) => ({ pattern: p.pattern, fibonacci: { ...p.fibonacci, qualityRef: null } })],
      ["null fib retracements", (p) => ({ pattern: p.pattern, fibonacci: { ...p.fibonacci, retracements: null } })],
      ["null detection entry", (p) => ({ pattern: { ...p.pattern, detections: [null] }, fibonacci: p.fibonacci })],
      ["null level entry", (p) => ({ pattern: p.pattern, fibonacci: { ...p.fibonacci, extensions: [null] } })],
      ["string pattern", (p) => ({ pattern: "oops", fibonacci: p.fibonacci })],
      ["array fibonacci", (p) => ({ pattern: p.pattern, fibonacci: [] })],
      ["null diagnostics", (p) => ({ pattern: { ...p.pattern, diagnostics: null }, fibonacci: p.fibonacci })],
    ];
    for (const [label, mk] of cases) {
      const { pattern, fibonacci } = mk(base);
      let u: MifUnifiedChartAnalysisAssessment | undefined;
      expect(() => {
        u = assessMifUnifiedChartAnalysis({
          pattern: pattern as never,
          fibonacci: fibonacci as never,
          assessmentTimestamp: ts,
        });
      }, label).not.toThrow();
      expect(u!.relationships, label).toHaveLength(0);
      expect(u!.status, label).not.toBe("VALID");
      expect(u!.confluence.grade, label).not.toMatch(/^(WEAK|MODERATE|STRONG)$/);
    }
    expect(() => assessMifUnifiedChartAnalysis(undefined as never)).not.toThrow();
    expect(() => assessMifUnifiedChartAnalysis({ pattern: null, fibonacci: null })).not.toThrow();
  });

  it("serializes cleanly (no NaN/Infinity-as-null ambiguity in published fields)", () => {
    const { u } = assess();
    expect(u.relationships.length).toBeGreaterThan(0);
    for (const r of u.relationships) {
      for (const v of [r.fibonacciRatio, r.fibonacciPrice, r.absoluteDistance, r.effectiveTolerance, r.normalizedDistance]) {
        expect(v === null || Number.isFinite(v)).toBe(true);
      }
    }
  });
});
