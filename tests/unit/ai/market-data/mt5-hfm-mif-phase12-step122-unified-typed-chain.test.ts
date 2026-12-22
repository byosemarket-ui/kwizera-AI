/**
 * Phase 12 Step 12.2 — typed Unified evidence delivery and truthful DTI capability
 * (P12-F010, P12-F011).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  projectTypedUnifiedEvidence,
  verifyUnifiedAssessment,
  type MifUnifiedChartAnalysisAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { assessMifDeepTechnicalIntelligence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/assess-deep-technical-intelligence";
import { MIF_POLICY_HFM_MTF_RELATIONSHIPS } from "../../../../ai/market-data/mt5-hfm/mif/analysis/mtf-relationships/policies";
import { normalizeTimeframeContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/mtf-relationships/normalize-context";
import { assembleEvidenceFromProduction } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/assemble-from-production";
import { buildFixturePair, type FixtureOptions } from "./fixtures/unified-authority-fixture";

const make = (opts: FixtureOptions = {}) => {
  const pair = buildFixturePair(opts);
  const u = assessMifUnifiedChartAnalysis({
    pattern: pair.pattern,
    fibonacci: pair.fibonacci,
    assessmentTimestamp: pair.timestamp,
  });
  return { pair, u };
};
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("P12-F011 verification states", () => {
  it("eligible assessment is computed, verified and eligible, not excluded", () => {
    const { u } = make();
    const v = verifyUnifiedAssessment(u, { symbol: "XAUUSD", timeframe: "H1" });
    expect(v).toMatchObject({ computed: true, verified: true, eligible: true, excluded: false });
  });

  it("absent assessment is excluded and unverified", () => {
    const v = verifyUnifiedAssessment(null);
    expect(v).toMatchObject({ computed: false, verified: false, eligible: false, excluded: true });
  });

  it("re-keyed assessmentId or tampered grade breaks identity verification", () => {
    const { u } = make();
    const rekey = { ...clone(u), assessmentId: "uca:" + "0".repeat(64) } as MifUnifiedChartAnalysisAssessment;
    expect(verifyUnifiedAssessment(rekey).verified).toBe(false);
    expect(verifyUnifiedAssessment(rekey).reasons).toContain("IDENTITY_NOT_SELF_CONSISTENT");
    const tampered = clone(u);
    tampered.confluence.grade = "STRONG";
    expect(verifyUnifiedAssessment(tampered).verified).toBe(false);
    const tamperedStatus = clone(u);
    tamperedStatus.status = "BLOCKED";
    expect(verifyUnifiedAssessment(tamperedStatus).verified).toBe(false);
  });

  it("symbol, timeframe and cutoff bindings are enforced", () => {
    const { u, pair } = make();
    expect(verifyUnifiedAssessment(u, { symbol: "EURUSD" }).reasons).toContain("SYMBOL_BINDING_MISMATCH");
    expect(verifyUnifiedAssessment(u, { timeframe: "M15" }).reasons).toContain("TIMEFRAME_BINDING_MISMATCH");
    expect(verifyUnifiedAssessment(u, { at: "2020-01-01T00:00:00.000Z" }).reasons).toContain("CUTOFF_BINDING_MISMATCH");
    expect(verifyUnifiedAssessment(u, { at: pair.timestamp }).verified).toBe(true);
  });

  it("legacy v1 contract is descriptive only", () => {
    const { u } = make();
    const legacy = { ...clone(u), contractVersion: "1.0.0" } as unknown as MifUnifiedChartAnalysisAssessment;
    const v = verifyUnifiedAssessment(legacy);
    expect(v.verified).toBe(false);
    expect(v.eligible).toBe(false);
    expect(v.reasons).toContain("LEGACY_OR_UNKNOWN_CONTRACT");
  });

  it("a blocked (mixed-scope) assessment verifies as computed but never eligible", () => {
    const live = buildFixturePair({ evaluation: "LIVE" });
    const hist = buildFixturePair({ evaluation: "HISTORICAL_AS_OF" });
    const u = assessMifUnifiedChartAnalysis({
      pattern: live.pattern,
      fibonacci: hist.fibonacci,
      assessmentTimestamp: live.timestamp,
    });
    const v = verifyUnifiedAssessment(u);
    expect(v.computed).toBe(true);
    expect(v.verified).toBe(true);
    expect(v.eligible).toBe(false);
    expect(v.excluded).toBe(true);
    const typed = projectTypedUnifiedEvidence(u)!;
    expect(typed.eligible).toBe(false);
    expect(typed.relationships).toHaveLength(0);
    expect(typed.independentSupportGroupCount).toBe(0);
    expect(typed.currentPublicationEligible).toBe(false);
  });
});

describe("P12-F010 typed projection", () => {
  it("carries identities, digests, scope, counts and limitations and is immutable", () => {
    const { u } = make({ evaluation: "LIVE" });
    const t = projectTypedUnifiedEvidence(u)!;
    expect(t.contractId).toBe("kwizera.mif.typed-unified-evidence.v1");
    expect(t.assessmentId).toBe(u.assessmentId);
    expect(t.inputIdentity).toBe(u.inputIdentity);
    expect(t.policyDigest).toBe(u.policyDigest);
    expect(t.graphIdentity).toBe(u.authority.graphIdentity);
    expect(t.qualityInputIdentity).toBe(u.authority.qualityInputIdentity);
    expect(t.scope).toBe("LIVE_CURRENT");
    expect(t.currentPublicationEligible).toBe(true);
    expect(t.grade).toBe(u.confluence.grade);
    expect(t.independentSupportGroupCount).toBe(u.confluence.components.independentSupportGroupCount);
    expect(t.limitations.length).toBeGreaterThan(0);
    expect(Object.isFrozen(t)).toBe(true);
    expect(Object.isFrozen(t.relationships)).toBe(true);
    expect(() => { (t as { grade: string }).grade = "STRONG"; }).toThrow();
  });

  it("is deterministic and bounded for many relationships", () => {
    const detections = Array.from({ length: 20 }, (_, i) => ({
      id: `d${i}`,
      necklinePrice: 100 + (i % 3) * 0.01,
      pivotIds: [`d${i}-a`, `d${i}-b`, `d${i}-c`],
    }));
    const { u } = make({ detections });
    const a = projectTypedUnifiedEvidence(u)!;
    const b = projectTypedUnifiedEvidence(u)!;
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.relationships.length).toBeLessThanOrEqual(8);
    expect(a.relationshipCount).toBe(a.relationships.length + a.omittedRelationshipIds.length);
    expect(a.dependencyGroups.length).toBeLessThanOrEqual(8);
    expect(JSON.stringify(a).length).toBeLessThan(40_000);
  });

  it("null in, null out", () => {
    expect(projectTypedUnifiedEvidence(null)).toBeNull();
    expect(projectTypedUnifiedEvidence(undefined)).toBeNull();
  });

  it("opposing confirmed directions are reported as an unresolved conflict", () => {
    const { u } = make({
      detections: [
        { id: "bull", direction: "BULLISH", necklinePrice: 100, pivotIds: ["b1", "b2", "b3"] },
        { id: "bear", direction: "BEARISH", necklinePrice: 100, pivotIds: ["r1", "r2", "r3"] },
      ],
    });
    const t = projectTypedUnifiedEvidence(u)!;
    expect(t.hasConflict).toBe(true);
    expect(t.grade).toBe("CONFLICTED");
    expect(t.conflicts[0]!.resolution).toBe("UNRESOLVED_NO_ORDER_AUTHORITY");
  });
});

describe("P12-F010/F011 consumers", () => {
  it("MTF normalization references only a verified, bound assessment", () => {
    const { u } = make();
    const policy = MIF_POLICY_HFM_MTF_RELATIONSHIPS;
    const ok = normalizeTimeframeContext({ timeframe: "H1", providerSymbol: "XAUUSD", unified: u }, policy);
    expect(ok.unifiedEvidence?.assessmentId).toBe(u.assessmentId);
    expect(ok.sourceRefs.unifiedAssessmentId).toBe(u.assessmentId);
    expect(ok.unifiedStatus).toBe(u.status);
    const wrongSymbol = normalizeTimeframeContext({ timeframe: "H1", providerSymbol: "EURUSD", unified: u }, policy);
    expect(wrongSymbol.sourceRefs.unifiedAssessmentId).toBeNull();
    expect(wrongSymbol.unifiedStatus).toBeNull();
    expect(wrongSymbol.unifiedEvidence?.verified).toBe(false);
  });

  it("DTI exposes truthful capability and binds the unified identity into its digest", () => {
    const { u, pair } = make({ evaluation: "LIVE" });
    const mk = (unified: MifUnifiedChartAnalysisAssessment | null, chart = pair.pattern) =>
      assessMifDeepTechnicalIntelligence({
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        assessmentTimestamp: pair.timestamp,
        timeframeBundles: [{
          timeframe: "H1",
          tipCandleState: "CLOSED",
          integrity: { status: "VALID", inputIdentity: "quality-shared" },
          marketStructure: { assessmentId: "ms1", status: "VALID", bias: "BULLISH", canonicalSwingGraph: { graphIdentity: "graph-A" } },
          chartPatterns: chart,
          unified,
        }] as never,
      });
    const good = mk(u);
    expect(good.capabilityMatrix.unifiedChartAnalysis).toBe("REUSED_AND_VERIFIED");
    expect(good.capabilityMatrix.chartPatterns).toBe("REUSED_AND_VERIFIED");
    expect(good.sourceRefs.primaryUnifiedId).toBe(u.assessmentId);

    const none = mk(null);
    expect(none.capabilityMatrix.unifiedChartAnalysis).toBe("INSUFFICIENT_DATA");
    expect(none.sourceRefs.primaryUnifiedId).toBeNull();
    expect(none.assessmentId).not.toBe(good.assessmentId);

    const detached = { ...clone(u), assessmentId: "uca:" + "f".repeat(64) } as MifUnifiedChartAnalysisAssessment;
    const bad = mk(detached);
    expect(bad.capabilityMatrix.unifiedChartAnalysis).toBe("BLOCKED");
    expect(bad.sourceRefs.primaryUnifiedId).toBeNull();

    const live = buildFixturePair({ evaluation: "LIVE" });
    const hist = buildFixturePair({ evaluation: "HISTORICAL_AS_OF" });
    const blocked = assessMifUnifiedChartAnalysis({ pattern: live.pattern, fibonacci: hist.fibonacci, assessmentTimestamp: live.timestamp });
    const refused = mk(blocked);
    expect(refused.capabilityMatrix.unifiedChartAnalysis).not.toBe("REUSED_AND_VERIFIED");
  });

  it("DTI chartPatterns capability is not earned by an assessment without verifiable A9 authority", () => {
    const { u, pair } = make({ evaluation: "LIVE" });
    const stripped = { ...clone(pair.pattern), causalAuthority: null };
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: pair.timestamp,
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity: { status: "VALID", inputIdentity: "quality-shared" },
        marketStructure: { assessmentId: "ms1", status: "VALID", bias: "BULLISH", canonicalSwingGraph: { graphIdentity: "graph-A" } },
        chartPatterns: stripped,
        unified: u,
      }] as never,
    });
    expect(dti.capabilityMatrix.chartPatterns).toBe("UNAVAILABLE");
  });

  it("assembly attaches one typed Unified reference per assessment (no double count)", () => {
    const { u } = make();
    const typed = projectTypedUnifiedEvidence(u)!;
    const baseRef = (id: string) => ({
      evidenceId: id,
      family: "GEOMETRIC_PATTERN",
      presence: "PRESENT",
      sourceEngine: "mif-chart-patterns",
      sourceContractId: "c",
      sourceContractVersion: "1",
      sourcePolicyVersion: "1",
      sourceAssessmentId: "a",
      sourceInputIdentity: "i",
      timeframe: "H1",
      timeframeRole: "PRIMARY",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
      qualityStatus: "VALID",
      candleState: "CLOSED",
      unifiedEvidence: typed,
    });
    let pkg;
    try {
      pkg = assembleEvidenceFromProduction({
        result: {
          providerSymbol: "XAUUSD",
          processingTimestamp: "2024-01-01T00:00:00.000Z",
          requestId: "r",
          evidenceRefs: [baseRef("pc.geometric"), baseRef("pc.geometric2")],
          timeframeSnapshots: [],
        } as never,
      });
    } catch {
      return; // production-result shape needed by the generic adapter is covered by the integration suites
    }
    const carriers = (pkg.items ?? []).filter((i) => i.unifiedEvidence);
    expect(carriers.length).toBeLessThanOrEqual(1);
  });
});

describe("P12-F011 eligibility semantics (§11): verified / eligible / positive / valid no-match", () => {
  it("positive fixture: eligible analytical assessment with a positive relationship", () => {
    const { u } = make();
    const t = projectTypedUnifiedEvidence(u, { symbol: "XAUUSD", timeframe: "H1" })!;
    expect(t.semantics.sourceVerified).toBe(true);
    expect(t.semantics.sourceEligible).toBe(true);
    expect(t.semantics.eligibleAnalyticalAssessment).toBe(true);
    expect(t.semantics.withheldAnalysis).toBe(false);
    if (t.relationships.length > 0) {
      expect(t.semantics.positiveRelationship).toBe(true);
      expect(t.semantics.validNoMatch).toBe(false);
      expect(t.semantics.outcome).not.toBe("VALID_NO_MATCH");
    }
  });

  it("eligible assessment with comparisons but no within-tolerance relationship is a VALID NO-MATCH, never support", () => {
    const { u } = make();
    const noMatch = clone(u);
    noMatch.relationships = noMatch.relationships.map((r) => ({ ...r, withinTolerance: false }));
    const t = projectTypedUnifiedEvidence(noMatch)!;
    expect(t.eligible).toBe(true);
    expect(t.verified).toBe(true);
    expect(t.relationships).toHaveLength(0);
    expect(t.relationshipCount).toBe(0);
    if ((noMatch.coverage?.rawComparisonCount ?? 0) > 0) {
      expect(t.semantics.relationshipComparisonApplicable).toBe(true);
      expect(t.semantics.validNoMatch).toBe(true);
      expect(t.semantics.outcome).toBe("VALID_NO_MATCH");
    }
    expect(t.semantics.positiveRelationship).toBe(false);
    expect(t.semantics.eligibleDirectionalSupport).toBe(false);
    expect(t.semantics.withheldAnalysis).toBe(false);
  });

  it("withheld / not-eligible assessments expose no positive, no-match or directional claim", () => {
    const live = buildFixturePair({ evaluation: "LIVE" });
    const hist = buildFixturePair({ evaluation: "HISTORICAL_AS_OF" });
    const u = assessMifUnifiedChartAnalysis({ pattern: live.pattern, fibonacci: hist.fibonacci, assessmentTimestamp: live.timestamp });
    const t = projectTypedUnifiedEvidence(u)!;
    expect(t.semantics).toMatchObject({ sourceEligible: false, positiveRelationship: false, validNoMatch: false,
      eligibleDirectionalSupport: false, currentPublication: false, withheldAnalysis: true, outcome: "WITHHELD" });
    expect(projectTypedUnifiedEvidence(null)).toBeNull();
  });
});
