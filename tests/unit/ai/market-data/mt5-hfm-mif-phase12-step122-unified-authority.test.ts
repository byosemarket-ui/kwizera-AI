/**
 * Phase 12 Step 12.2 — Unified Chart Analysis: source authority, scope, quality, cutoff,
 * identity and policy governance (P12-F001, F003, F004, F009).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  createDefaultMifUnifiedChartAnalysisPolicyRegistry,
  MIF_CHART_ANALYSIS_CONTRACT_ID,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
  MifUnifiedChartAnalysisPolicyRegistry,
  unifiedPolicyDigest,
  validateMifUnifiedChartAnalysisPolicy,
  type MifUnifiedChartAnalysisAssessment,
  type MifUnifiedChartAnalysisPolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair, type FixtureOptions } from "./fixtures/unified-authority-fixture";

const assess = (opts: FixtureOptions = {}, extra: Record<string, unknown> = {}) => {
  const pair = buildFixturePair(opts);
  const u = assessMifUnifiedChartAnalysis({
    pattern: pair.pattern,
    fibonacci: pair.fibonacci,
    assessmentTimestamp: pair.timestamp,
    ...extra,
  });
  return { pair, u };
};
const eligibleCount = (u: MifUnifiedChartAnalysisAssessment) => u.relationships.filter((r) => r.eligible).length;

describe("P12-F001 source authority join", () => {
  it("eligible HISTORICAL_AS_OF pair joins and is never current-publication eligible", () => {
    const { u } = assess({ evaluation: "HISTORICAL_AS_OF" });
    expect(u.contractId).toBe(MIF_CHART_ANALYSIS_CONTRACT_ID);
    expect(u.authority.eligible).toBe(true);
    expect(u.authority.scope).toBe("HISTORICAL_AS_OF");
    expect(u.authority.currentPublicationEligible).toBe(false);
    expect(u.authority.usableUtc).not.toBeNull();
    expect(eligibleCount(u)).toBeGreaterThan(0);
  });

  it("eligible LIVE pair joins as LIVE_CURRENT", () => {
    const { u } = assess({ evaluation: "LIVE" });
    expect(u.authority.scope).toBe("LIVE_CURRENT");
    expect(u.authority.currentPublicationEligible).toBe(true);
    expect(u.status).toBe("VALID");
  });

  it("mixed LIVE pattern + HISTORICAL Fibonacci is refused with no eligible evidence", () => {
    const live = buildFixturePair({ evaluation: "LIVE" });
    const hist = buildFixturePair({ evaluation: "HISTORICAL_AS_OF" });
    const u = assessMifUnifiedChartAnalysis({
      pattern: live.pattern,
      fibonacci: hist.fibonacci,
      assessmentTimestamp: live.timestamp,
    });
    expect(u.status).toBe("BLOCKED");
    expect(u.confluence.grade).toBe("INCOMPATIBLE");
    expect(u.blockingCodes).toContain("MIXED_EVALUATION_SCOPE");
    expect(u.relationships).toHaveLength(0);
    expect(u.authority.eligible).toBe(false);
    expect(u.authority.scope).toBe("NOT_ELIGIBLE");
  });

  it("different cutoffs are refused", () => {
    const { u } = assess({ patternCutoffSec: 1_704_067_200 - 3600 });
    expect(u.status).toBe("BLOCKED");
    expect(u.blockingCodes).toContain("CUTOFF_MISMATCH");
    expect(u.confluence.components.independentSupportGroupCount).toBe(0);
  });

  it("different canonical graph identities are refused", () => {
    const { u } = assess({ patternGraphIdentity: "graph-B" });
    expect(u.blockingCodes).toContain("GRAPH_MISMATCH");
    expect(u.status).toBe("BLOCKED");
  });

  it("different quality input identities are refused", () => {
    const { u } = assess({ fibQualityInput: "quality-OTHER" });
    expect(u.blockingCodes).toContain("QUALITY_BINDING_MISMATCH");
    expect(u.status).toBe("BLOCKED");
  });

  it("server expectation mismatch is refused; matching server is accepted", () => {
    expect(assess({}, { expectedServer: "OTHER-Server" }).u.blockingCodes).toContain("SERVER_MISMATCH");
    expect(assess({}, { expectedServer: "HFMarketsGlobal-Live" }).u.authority.eligible).toBe(true);
  });

  it("instrument metadata mismatch is refused; missing instrument is unavailable", () => {
    const mism = assess({ fibInstrumentOverride: { ...(buildFixturePair().pattern.instrument as object), digits: 3 } });
    expect(mism.u.blockingCodes).toContain("INSTRUMENT_MISMATCH");
    const missing = assess({ instrumentOverride: null });
    expect(missing.u.authority.eligible).toBe(false);
    expect(missing.u.status).not.toBe("VALID");
  });

  it("legacy / missing authority is descriptive only and contributes nothing", () => {
    const pair = buildFixturePair();
    const stripped = { ...pair.pattern, causalAuthority: undefined };
    const u = assessMifUnifiedChartAnalysis({
      pattern: stripped as typeof pair.pattern,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
    });
    expect(u.authority.eligible).toBe(false);
    expect(u.confluence.grade).toBe("INSUFFICIENT_DATA");
    expect(u.relationships).toHaveLength(0);
    expect(u.status).not.toBe("VALID");
  });

  it("tampered A9 authority fails self-verification", () => {
    const pair = buildFixturePair();
    const forged = structuredClone(pair.pattern);
    forged.causalAuthority!.detections[0]!.usableUtc = 1;
    const u = assessMifUnifiedChartAnalysis({
      pattern: forged,
      fibonacci: pair.fibonacci,
      assessmentTimestamp: pair.timestamp,
    });
    expect(u.authority.eligible).toBe(false);
    expect(u.relationships).toHaveLength(0);
  });

  it("tampered Fibonacci evidence fails applicability proof", () => {
    const pair = buildFixturePair();
    const forged = structuredClone(pair.fibonacci);
    forged.retracements[0]!.price = 100.5;
    const u = assessMifUnifiedChartAnalysis({
      pattern: pair.pattern,
      fibonacci: forged,
      assessmentTimestamp: pair.timestamp,
    });
    expect(u.authority.eligible).toBe(false);
    expect(u.relationships).toHaveLength(0);
  });

  it("requires an explicit cutoff when sources disagree; never reads the wall clock", () => {
    const a = buildFixturePair();
    const b = buildFixturePair({ cutoffIso: "2024-02-01T00:00:00.000Z" });
    const u = assessMifUnifiedChartAnalysis({ pattern: a.pattern, fibonacci: b.fibonacci });
    expect(u.blockingCodes).toContain("STRICT_CUTOFF_REQUIRED");
    expect(u.authority.eligible).toBe(false);
    const inferred = assessMifUnifiedChartAnalysis({ pattern: a.pattern, fibonacci: a.fibonacci });
    expect(inferred.authority.eligible).toBe(true);
    expect(inferred.assessmentTimestamp).toBe(a.timestamp);
  });

  it("dependency after the cutoff is refused (future usable time)", () => {
    const { u } = assess({ detections: [{ id: "late", usableUtc: 1_704_067_200 + 10 }] });
    expect(eligibleCount(u)).toBe(0);
    expect(u.relationships.every((r) => r.exclusionReasons.includes("FUTURE_DEPENDENCY"))).toBe(true);
  });
});

describe("P12-F009 historical-as-of qualification", () => {
  it("HISTORICAL_AS_OF evidence is reproducible and distinct from LIVE", () => {
    const h1 = assess({ evaluation: "HISTORICAL_AS_OF" }).u;
    const h2 = assess({ evaluation: "HISTORICAL_AS_OF" }).u;
    const live = assess({ evaluation: "LIVE" }).u;
    expect(h1.inputIdentity).toBe(h2.inputIdentity);
    expect(h1.inputIdentity).not.toBe(live.inputIdentity);
    expect(h1.authority.currentPublicationEligible).toBe(false);
    expect(live.authority.currentPublicationEligible).toBe(true);
    expect(h1.confluence.grade).toBe(live.confluence.grade);
  });
});

describe("P12-F003 identity", () => {
  it("assessmentId is a full content digest; distinct outcomes never alias", () => {
    const ok = assess({ patternStatus: "WARNING", patternQualityStatus: "WARNING" }).u;
    const blocked = assess({ patternQualityStatus: "BLOCKED" }).u;
    expect(ok.assessmentId).toMatch(/^uca:[0-9a-f]{64}$/);
    expect(blocked.assessmentId).toMatch(/^uca:[0-9a-f]{64}$/);
    expect(ok.assessmentId).not.toBe(blocked.assessmentId);
    expect(ok.status).not.toBe(blocked.status);
    expect(ok.displayAlias).toBe(ok.assessmentId.slice(0, 20));
  });

  it("caller labels are trace-only and never alter identity", () => {
    const a = assess({}, { assessmentId: "uca:7b03b13759e5ed45" }).u;
    const b = assess({}, { assessmentId: "different" }).u;
    expect(a.assessmentId).toBe(b.assessmentId);
    expect(a.assessmentId).not.toBe("uca:7b03b13759e5ed45");
    expect(a.traceId).toBe("uca:7b03b13759e5ed45");
  });

  it("a partial replacement of one detection changes the relationship-set identity", () => {
    const base = assess({ detections: [{ id: "d1" }, { id: "d2", necklinePrice: 97.64 }] }).u;
    const repl = assess({ detections: [{ id: "d1" }, { id: "d2", necklinePrice: 122.36 }] }).u;
    expect(base.identityParts.relationshipSetIdentity).not.toBe(repl.identityParts.relationshipSetIdentity);
    expect(base.inputIdentity).not.toBe(repl.inputIdentity);
  });

  it("identity components are individually exposed and stable", () => {
    const a = assess().u;
    const b = assess().u;
    expect(a.identityParts).toEqual(b.identityParts);
    for (const v of Object.values(a.identityParts)) expect(v === null || /^[0-9a-f]{64}$|^graph-/.test(String(v))).toBe(true);
  });
});

describe("P12-F004 policy governance", () => {
  it("default policy is deep-frozen and cannot be mutated", () => {
    expect(Object.isFrozen(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS)).toBe(true);
    expect(() => {
      (MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS as { confluenceTolRel: number }).confluenceTolRel = 99;
    }).toThrow();
    expect(() => {
      (MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.allowedQualityStatusesForValid as string[]).push("WARNING");
    }).toThrow();
    expect(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.confluenceTolRel).toBe(0.0015);
  });

  it("rejects unknown fields, extreme tolerances, disabled quality binding, elevated statuses", () => {
    const base = MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS;
    const bad: Array<Record<string, unknown>> = [
      { ...base, surprise: 1 },
      { ...base, confluenceTolRel: 99 },
      { ...base, confluenceTolRel: -1 },
      { ...base, confluenceTolRel: Number.NaN },
      { ...base, confluenceTolAtrMult: 50 },
      { ...base, requireMatchingQualityInputIdentity: false },
      { ...base, allowedQualityStatusesForValid: ["VALID", "WARNING"] },
      { ...base, allowedQualityStatusesForValid: [] },
      { ...base, moderateMinHits: 9, strongMinHits: 2 },
      { ...base, strongMinAlignmentRatio: 2 },
      { ...base, maxComparisons: 1_000_000 },
      { ...base, strongMinHits: 1.5 },
      { ...base, providerId: "FXCM" },
      { ...base, confluenceNormalizationMethod: "other" },
    ];
    for (const p of bad) {
      expect(validateMifUnifiedChartAnalysisPolicy(p as unknown as MifUnifiedChartAnalysisPolicy).ok).toBe(false);
    }
    const missing = { ...base } as Record<string, unknown>;
    delete missing.maxComparisons;
    expect(validateMifUnifiedChartAnalysisPolicy(missing as unknown as MifUnifiedChartAnalysisPolicy).ok).toBe(false);
    expect(validateMifUnifiedChartAnalysisPolicy(base).ok).toBe(true);
    expect(validateMifUnifiedChartAnalysisPolicy(null).ok).toBe(false);
  });

  it("invalid policy refuses assessment (BLOCKED / POLICY_INVALID) instead of publishing", () => {
    const { u } = assess({}, { policy: { ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, confluenceTolRel: 99 } });
    expect(u.status).toBe("BLOCKED");
    expect(u.blockingCodes).toContain("POLICY_INVALID");
    expect(u.relationships).toHaveLength(0);
  });

  it("registry stores frozen defensive copies and refuses duplicate/overwrite", () => {
    const registry = new MifUnifiedChartAnalysisPolicyRegistry();
    const mutable: MifUnifiedChartAnalysisPolicy = {
      ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
      policyId: "custom",
      policyVersion: "1.0.0",
      allowedQualityStatusesForValid: ["VALID"],
    };
    registry.register(mutable);
    mutable.confluenceTolRel = 0.04;
    const got = registry.get("custom", "1.0.0")!;
    expect(got.confluenceTolRel).toBe(0.0015);
    expect(Object.isFrozen(got)).toBe(true);
    expect(() => registry.register(mutable)).toThrow();
    const def = createDefaultMifUnifiedChartAnalysisPolicyRegistry().get(
      MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.policyId,
      MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.policyVersion,
    )!;
    expect(unifiedPolicyDigest(def)).toBe(unifiedPolicyDigest(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS));
  });

  it("effective policy digest participates in identity and is reported", () => {
    const a = assess().u;
    const custom = assess({}, { policy: { ...MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, strongMinHits: 3 } }).u;
    expect(a.policyDigest).toBe(unifiedPolicyDigest(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS));
    expect(custom.policyDigest).not.toBe(a.policyDigest);
    expect(custom.inputIdentity).not.toBe(a.inputIdentity);
  });

  it("quality can never be elevated by policy: WARNING sources stay WARNING", () => {
    const { u } = assess({ patternStatus: "WARNING", patternQualityStatus: "WARNING" });
    expect(u.status).toBe("WARNING");
  });
});
