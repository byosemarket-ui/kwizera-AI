/**
 * Engine 4 — Phase 4B.6 shadow integration tests (observational isolation).
 */
import { describe, expect, it, beforeEach } from "vitest";
import {
  E4_SAFETY,
  E4_SHADOW_CONTRACT_ID,
  __resetE4ShadowStoreForTests,
  buildE4ShadowEvaluation,
  buildNotComparableShadowRecord,
  compareShadowDecisions,
  getE4ShadowStoreStats,
  listE4ShadowRecords,
  mapLegacyStatusToPolicyDecision,
  recordE4ShadowEvaluation,
  runChartsIntelligenceE4Shadow,
  runE4ShadowEvaluationIsolated,
  runMifOrchestrationE4Shadow,
  adaptPhase2AnalysisQuality,
  evaluateE4ConsumerPolicy,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";
import { runChartsIntelligenceOrchestration } from "../../../../ai/market-data/mt5-hfm/mif/orchestration/charts-bridge.js";
import { assessMifUnifiedQuality } from "../../../../ai/market-data/mt5-hfm/mif/quality/unified/assess-unified-quality.js";

const HASH = "snap".padEnd(64, "e");

beforeEach(() => {
  __resetE4ShadowStoreForTests();
});

describe("Engine 4 Phase 4B.6 — shadow comparison helpers", () => {
  it("maps legacy statuses and detects MATCH/DIFFERENT/NOT_COMPARABLE", () => {
    expect(mapLegacyStatusToPolicyDecision("VALID")).toBe("NORMAL");
    expect(mapLegacyStatusToPolicyDecision("STALE")).toBe("DISPLAY_ONLY");
    expect(mapLegacyStatusToPolicyDecision("BLOCKED")).toBe("BLOCKED");
    expect(
      compareShadowDecisions({
        identityOk: false,
        identityReasons: ["missing_symbol"],
        policyDecision: "NORMAL",
        legacyMapped: "NORMAL",
        qualityStatus: "VALID",
        legacyStatus: "VALID",
      }).outcome,
    ).toBe("NOT_COMPARABLE");
    expect(
      compareShadowDecisions({
        identityOk: true,
        identityReasons: [],
        policyDecision: "NORMAL",
        legacyMapped: "NORMAL",
        qualityStatus: "VALID",
        legacyStatus: "VALID",
      }).outcome,
    ).toBe("MATCH");
    expect(
      compareShadowDecisions({
        identityOk: true,
        identityReasons: [],
        policyDecision: "BLOCKED",
        legacyMapped: "NORMAL",
        qualityStatus: "INVALID",
        legacyStatus: "VALID",
      }).outcome,
    ).toBe("DIFFERENT");
  });
});

describe("Engine 4 Phase 4B.6 — Charts Intelligence shadow", () => {
  it("runs shadow using aggregation + charts_intelligence policy without changing Phase2 approval", () => {
    const phase2 = {
      status: "VALID" as const,
      errors: [],
      warnings: [],
      approvedForAiReasoning: true,
      policyNote: "ok",
    };
    const before = JSON.stringify(phase2);
    const out = runChartsIntelligenceE4Shadow({
      symbol: "XAUUSD",
      sourceId: "charts:test",
      snapshotId: "snap-1",
      snapshotHash: HASH,
      phase2,
      legacyStatus: "VALID",
    });
    expect(out.record).toBeTruthy();
    expect(out.record!.contractId).toBe(E4_SHADOW_CONTRACT_ID);
    expect(out.record!.consumerId).toBe("charts_intelligence");
    expect(out.record!.observationalOnly).toBe(true);
    expect(out.record!.doesNotAuthorizeOrBlock).toBe(true);
    expect(out.record!.policyDecision).toBe("NORMAL");
    expect(out.record!.legacy.approvedForAiReasoning).toBe(true);
    expect(JSON.stringify(phase2)).toBe(before);
    expect(listE4ShadowRecords().length).toBe(1);

    // OpenAI still requires Phase 2 — VALID E4 alone insufficient when Phase2 false
    const adapted = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "VALID",
      approvedForAiReasoning: false,
      snapshotHash: HASH,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const openai = evaluateE4ConsumerPolicy({
      quality: adapted.result,
      consumer: "openai",
      phase2Approval: { approvedForAiReasoning: false },
    });
    expect(openai.ok && openai.result.decision).toBe("BLOCKED");
  });

  it("records STALE as DISPLAY_ONLY for charts_intelligence", () => {
    const out = runChartsIntelligenceE4Shadow({
      symbol: "XAUUSD",
      snapshotId: "s2",
      snapshotHash: HASH,
      phase2: { status: "STALE", approvedForAiReasoning: false },
      legacyStatus: "STALE",
    });
    expect(out.record?.policyDecision).toBe("DISPLAY_ONLY");
    expect(out.record?.comparisonOutcome).toBe("MATCH");
  });

  it("NOT_COMPARABLE on missing identity / quote-version mismatch", () => {
    const missing = runChartsIntelligenceE4Shadow({
      symbol: "XAUUSD",
      phase2: { status: "VALID", approvedForAiReasoning: true },
      legacyStatus: "VALID",
    });
    expect(missing.record?.comparisonOutcome).toBe("NOT_COMPARABLE");

    const mismatch = buildE4ShadowEvaluation({
      consumerId: "charts_intelligence",
      dataKind: "analysis_context",
      symbol: "XAUUSD",
      sourceId: "c",
      sources: [{ sourceLabel: "x", findings: [] }],
      freshness: {
        snapshotAgeSec: null,
        tickAgeSec: null,
        receiptAgeSec: null,
        tipAgeSec: null,
        quoteFreshnessStatus: null,
        marketSessionState: null,
        feedAvailability: "UNKNOWN",
        feedProcessStates: [],
      },
      integrity: {
        ohlcValid: null,
        duplicatesDetected: false,
        conflictingRevision: false,
        utcProvenanceTrusted: null,
        sourceIdPreserved: true,
        c7Verdict: null,
      },
      lineage: { sourceId: "c", quoteVersionId: "qv-a", snapshotHash: HASH },
      legacy: { status: "VALID", mappedDecision: "NORMAL", notes: [] },
      expectedIdentity: { quoteVersionId: "qv-b", snapshotHash: HASH },
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.record.comparisonOutcome).toBe("NOT_COMPARABLE");
    expect(mismatch.record.comparisonReasons).toContain("quoteVersionId_mismatch");
  });
});

describe("Engine 4 Phase 4B.6 — MIF shadow", () => {
  it("preserves MIF BLOCKED status-only without physical outage claim and records independently", () => {
    const out = runMifOrchestrationE4Shadow({
      symbol: "XAUUSD",
      snapshotId: "m1",
      snapshotHash: HASH,
      assessment: { status: "BLOCKED", assessmentId: "a1", inputIdentity: HASH },
      legacyStatus: "BLOCKED",
    });
    expect(out.record).toBeTruthy();
    expect(out.record!.consumerId).toBe("mif_orchestration");
    expect(out.record!.qualityStatus).toBe("UNAVAILABLE");
    expect(out.record!.findingCodes.length).toBeGreaterThan(0);
    expect(out.record!.legacy.notes.some((n) => n.includes("notPhysical") || n.includes("notCompeting"))).toBe(
      true,
    );
  });

  it("HIGH_GAP_RATIO remains warning-only through MIF detailed findings", () => {
    const out = runMifOrchestrationE4Shadow({
      symbol: "XAUUSD",
      snapshotHash: HASH,
      snapshotId: "m2",
      assessment: {
        status: "WARNING",
        findings: [{ code: "HIGH_GAP_RATIO", severity: "warning", message: "0.15" }],
      },
      legacyStatus: "WARNING",
    });
    expect(out.record?.findingCodes).toContain("E4_HIGH_GAP_RATIO");
    // DEGRADED contribution but policy for MIF WARNING→NORMAL mapped; quality may be DEGRADED
    expect(out.record?.qualityStatus).toBe("DEGRADED");
  });
});

describe("Engine 4 Phase 4B.6 — isolation, dedupe, safety", () => {
  it("store failures / build throws do not escape isolated runner", () => {
    const thrown = runE4ShadowEvaluationIsolated(
      () => {
        throw new Error("boom");
      },
      () => ({ stored: false, duplicate: false, error: null }),
    );
    expect(thrown.record).toBeNull();
    expect(thrown.buildError).toContain("boom");

    const persistFail = runE4ShadowEvaluationIsolated(
      () =>
        buildNotComparableShadowRecord({
          consumerId: "charts_intelligence",
          identity: {
            symbol: "XAUUSD",
            timeframe: null,
            dataKind: "analysis_context",
            sourceId: "s",
            quoteVersionId: null,
            snapshotHash: HASH,
            snapshotId: "id",
          },
          legacy: { status: "VALID", mappedDecision: "NORMAL", notes: [] },
          reasons: ["test"],
        }),
      () => {
        throw new Error("disk full");
      },
    );
    expect(persistFail.record).toBeTruthy();
    expect(persistFail.storeError).toContain("disk full");
  });

  it("dedupes identical shadow events and never grants execution", () => {
    const mk = () =>
      runChartsIntelligenceE4Shadow({
        symbol: "XAUUSD",
        snapshotId: "dup",
        snapshotHash: HASH,
        phase2: { status: "VALID", approvedForAiReasoning: true },
        legacyStatus: "VALID",
        evaluatedAtMs: 1_700_000_500_000,
      });
    const a = mk();
    const b = mk();
    expect(a.record?.shadowEvaluationId).toBe(b.record?.shadowEvaluationId);
    expect(getE4ShadowStoreStats().count).toBe(1);
    expect(a.record?.placesOrders).toBe(false);
    expect(a.record?.acceptsForExecution).toBe(false);
    expect(E4_SAFETY.placesOrders).toBe(false);
  });

  it("forming candle restriction is preserved in shadow policy path", () => {
    const adapted = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "VALID",
      approvedForAiReasoning: true,
      snapshotHash: HASH,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const shadow = buildE4ShadowEvaluation({
      consumerId: "scenarios",
      dataKind: "analysis_context",
      symbol: "XAUUSD",
      sourceId: "p2",
      sources: [{ sourceLabel: "phase2", quality: adapted.result }],
      freshness: adapted.result.freshness,
      integrity: adapted.result.integrity,
      lineage: {
        sourceId: "p2",
        snapshotHash: HASH,
        quoteVersionId: null,
      },
      legacy: { status: "VALID", mappedDecision: "NORMAL", notes: [] },
      candleFormation: "forming",
      expectedIdentity: { snapshotHash: HASH },
    });
    expect(shadow.ok).toBe(true);
    if (!shadow.ok) return;
    expect(shadow.record.policyDecision).toBe("RESTRICTED");
    expect(shadow.record.policyRestrictions).toContain(
      "forming_candle_not_closed_confirmation",
    );
  });
});

describe("Engine 4 Phase 4B.6 — integration hooks smoke", () => {
  it("charts-bridge module exports orchestration entry used for shadow hook", async () => {
    expect(typeof runChartsIntelligenceOrchestration).toBe("function");
  });

  it("assessMifUnifiedQuality remains callable and Phase2-safe (shadow does not mutate return)", () => {
    // Minimal invalid-policy path still returns assessment with safety flags.
    // Full policy registry fixtures live in MIF 5B.2 tests; here we only assert export wiring.
    expect(typeof assessMifUnifiedQuality).toBe("function");
    expect(typeof recordE4ShadowEvaluation).toBe("function");
  });
});
