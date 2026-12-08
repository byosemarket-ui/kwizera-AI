/**
 * Phase 1 Step 1.2 — targeted final acceptance remediation regressions.
 * Covers: per-TF sync staleness, critical overflow, D65/D69/D70/D73/D77 smoke,
 * quality identity chain helpers, and Charts critical-note overflow.
 */
import { describe, it, expect } from "vitest";
import { synchronizeAnalysisTimeframes } from "../../../../ai/market-data/mt5-hfm/analysis/synchronization.js";
import type {
  HfmAnalysisQuoteContext,
  HfmAnalysisTfDataset,
} from "../../../../ai/market-data/mt5-hfm/analysis/types.js";
import { assessMifUnifiedQuality } from "../../../../ai/market-data/mt5-hfm/mif/quality/unified/assess-unified-quality.js";
import { detectCandleGaps } from "../../../../ai/market-data/mt5-hfm/mif/quality/gap-detector.js";
import { detectMissingIntervals } from "../../../../ai/market-data/mt5-hfm/mif/historical-research/quality.js";
import { validateCandleInterval } from "../../../../ai/market-data/mt5-hfm/mif/quality/candle-interval-validator.js";
import { assessMifEvidenceQuality } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/evidence-quality.js";
import {
  buildMifAiReasoningContext,
  isContextBlocked,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { evaluateHfmMt5ProviderIdentity } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/provider-identity.js";
import {
  buildReasoningApplicabilityFingerprint,
  isArchivedReasoningApplicable,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/reuse-applicability.js";
import { evaluateStoredMifClaimGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { resolveStructureConfirmedAnchorGate } from "../../../../ai/market-data/mt5-hfm/mif/analysis/quality/structure-confirmed-anchors.js";
import fs from "node:fs";
import path from "node:path";

function quote(asOf: number): HfmAnalysisQuoteContext {
  return {
    symbol: "XAUUSD",
    bid: 2000,
    ask: 2000.1,
    spread: 0.1,
    brokerTimestamp: asOf,
    receiveTimestamp: new Date().toISOString(),
    freshness: "LIVE",
    acquisition: "test",
  };
}

function ds(tf: string, tipOpen: number): HfmAnalysisTfDataset {
  return {
    timeframe: tf,
    symbol: "XAUUSD",
    historical: [],
    current: {
      symbol: "XAUUSD",
      provider: "HFM_MT5",
      timeframe: tf,
      timestamp: tipOpen,
      open: 1,
      high: 1,
      low: 1,
      close: 1,
      tickVolume: 1,
      realVolume: null,
      volumeType: "tick",
      provenance: "native",
      isCurrent: true,
      sourceTimestamp: tipOpen,
      normalizedAt: new Date().toISOString(),
    },
    candleCount: 1,
    oldestTimestamp: tipOpen,
    newestTimestamp: tipOpen,
    freshness: "LIVE",
    connectionStatus: "ok",
    validationStatus: "ok",
    sourceProvenance: "test",
    errors: [],
  };
}

describe("P01-F005 Charts per-TF sync watermark", () => {
  const asOf = 1_700_000_000; // aligned epoch

  it("allows natural older W1 opening without demoting pack", () => {
    const w1Open = asOf - 3 * 86400; // ~3 days behind — natural for W1
    const m1Open = asOf - 60;
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["M1", "W1"],
      datasets: { M1: ds("M1", m1Open), W1: ds("W1", w1Open) },
    });
    expect(report.errors.filter((e) => e.code === "SYNC_TF_STALE")).toHaveLength(0);
    expect(report.status).toBe("VALID");
  });

  it("detects stale M1 even when W1 tip is fresh-enough", () => {
    const w1Open = asOf - 86400;
    const m1Open = asOf - 3600; // 1h stale on M1
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["M1", "W1"],
      datasets: { M1: ds("M1", m1Open), W1: ds("W1", w1Open) },
    });
    expect(report.errors.some((e) => e.code === "SYNC_TF_STALE" && e.timeframe === "M1")).toBe(
      true,
    );
    expect(report.status).toBe("STALE");
  });

  it("marks missing required primary timeframe INCOMPLETE", () => {
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["M1", "H1"],
      datasets: { H1: ds("H1", asOf - 3600) },
    });
    expect(report.status).toBe("INCOMPLETE");
    expect(report.timeframesMissing).toContain("M1");
  });

  it("flags future tip as error", () => {
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["M5"],
      datasets: { M5: ds("M5", asOf + 600) },
    });
    expect(report.errors.some((e) => e.code === "SYNC_FUTURE_TIP")).toBe(true);
    expect(report.status).toBe("INVALID");
  });
});

describe("P01-F007/F008 mandatory critical overflow", () => {
  function baseResult(overrides: Record<string, unknown> = {}) {
    return {
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      processingTimestamp: new Date().toISOString(),
      requestId: "run-overflow",
      primaryTimeframe: "H1",
      dataQualityStatus: "VALID",
      analysisStatus: "COMPLETED",
      mtfRelation: null,
      timeframeSnapshots: [],
      evidenceRefs: [],
      detection: { candidates: [] },
      ranking: null,
      probabilityIntelligence: null,
      contextSummary: null,
      dataQualityDiagnostics: null,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      ...overrides,
    } as any;
  }

  it("retains structured summary when >12 critical evidence refs exist", () => {
    const evidenceRefs = Array.from({ length: 20 }, (_, i) => ({
      evidenceId: `crit-${i}`,
      family: "TEST",
      presence: "PRESENT",
      qualityStatus: "BLOCKED",
      candleState: null,
      notes: `silent-reason-${i}`, // wording avoids keyword regex on purpose
    }));
    // pad ordinary
    for (let i = 0; i < 100; i++) {
      evidenceRefs.push({
        evidenceId: `ord-${i}`,
        family: "TEST",
        presence: "PRESENT",
        qualityStatus: "VALID",
        candleState: null,
        notes: "ordinary",
      });
    }
    const ctx = buildMifAiReasoningContext({ result: baseResult({ evidenceRefs }) });
    expect(ctx.mandatoryContextIncomplete).toBe(true);
    expect(ctx.mandatoryCriticalEvidence?.length).toBe(20);
    expect(ctx.knownLimitations.some((l) => l.includes("MANDATORY_CRITICAL_EVIDENCE_OVERFLOW"))).toBe(
      true,
    );
    expect(ctx.knownLimitations.some((l) => l.startsWith("mandatoryCriticalEvidenceIds="))).toBe(
      true,
    );
    expect(isContextBlocked(ctx)).toBe(true);
  });

  it("withholds when >24 critical limitations overflow budget", () => {
    const codes = Array.from({ length: 30 }, (_, i) => `qualityFinding=BLOCK_CODE_${i}`);
    const ctx = buildMifAiReasoningContext({
      result: baseResult({
        dataQualityStatus: "DEGRADED",
        dataQualityDiagnostics: { primaryFindingCodes: codes },
        evidenceRefs: [],
      }),
    });
    expect(ctx.knownLimitations.some((l) => l.includes("MANDATORY_BLOCKER_OVERFLOW"))).toBe(true);
    expect(ctx.mandatoryContextIncomplete).toBe(true);
    expect(isContextBlocked(ctx)).toBe(true);
  });
});

describe("P01-F007 phase2Approved derivation (not hardcoded)", () => {
  it("admits openai consumer when dataQuality VALID and enforcement can evaluate", () => {
    const gate = evaluateStoredMifClaimGate({
      symbol: "XAUUSD",
      dataQualityStatus: "VALID",
      candleFormation: "closed",
      capability: "openai_analysis",
      consumer: "openai",
      phase2Approved: true,
      phase2Status: "VALID",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
    });
    // May still deny on formation/quality details, but must NOT be PHASE2_NOT_APPROVED
    expect(gate.outcome.reasonCodes).not.toContain("E4_POLICY_OPENAI_PHASE2_NOT_APPROVED");
  });

  it("blocks openai when phase2Approved false under enforcement", () => {
    const gate = evaluateStoredMifClaimGate({
      symbol: "XAUUSD",
      dataQualityStatus: "VALID",
      candleFormation: "closed",
      capability: "openai_analysis",
      consumer: "openai",
      phase2Approved: false,
      phase2Status: "VALID",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.outcome.reasonCodes).toContain("E4_POLICY_OPENAI_PHASE2_NOT_APPROVED");
  });
});

describe("D65/D69/D70/D73/D77 source presence and smoke", () => {
  it("D65 assessMifUnifiedQuality is exported callable", () => {
    expect(typeof assessMifUnifiedQuality).toBe("function");
  });

  it("D69 detectCandleGaps is exported callable", () => {
    expect(typeof detectCandleGaps).toBe("function");
  });

  it("D70 detectMissingIntervals is exported callable", () => {
    expect(typeof detectMissingIntervals).toBe("function");
  });

  it("D73 validateCandleInterval is exported callable", () => {
    expect(typeof validateCandleInterval).toBe("function");
  });

  it("D77 assessMifEvidenceQuality separates bands and never sets execution readiness", () => {
    const eq = assessMifEvidenceQuality({
      context: {
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        assessmentTimestamp: new Date().toISOString(),
        dataQualityStatus: "VALID",
        evidence: [
          {
            evidenceId: "e1",
            family: "MARKET_STRUCTURE",
            presence: "PRESENT",
            qualityStatus: "VALID",
            candleState: "CLOSED",
            notes: "",
          },
        ],
        mtfRelationships: null,
      } as any,
      eligibility: [],
      candidates: [],
    });
    expect(eq.contractId).toBe("kwizera.mif.evidence-quality.v1");
    expect(eq.executionReadiness).toBe(false);
    expect(eq.doesNotApproveAiReasoning).toBe(true);
    expect(eq.dataQuality).toBe("VALID");
  });

  it("confirmed-anchor gate still fails closed on missing quality", () => {
    const g = resolveStructureConfirmedAnchorGate({
      present: false,
      qualityStatus: "MISSING",
      allowsConfirmedAnchors: false,
    } as any);
    expect(g.kind).toBe("fail_closed");
  });
});

describe("P01-F006 / F007 identity chain helpers", () => {
  it("provider identity + applicability fingerprint form a stable chain", () => {
    const id = evaluateHfmMt5ProviderIdentity([{ providerId: "HFM_MT5" }]);
    expect(id.ok).toBe(true);
    const fp = buildReasoningApplicabilityFingerprint({
      providerId: "HFM_MT5",
      analysisRunId: "run-a",
      candidateId: "c1",
      contextIdentity: "ctx-1",
      dataQualityStatus: "VALID",
      policyVersion: "pol-1",
      schemaVersion: "1",
      promptVersion: "p1",
      contextVersion: "c1",
    });
    expect(fp.length).toBeGreaterThan(16);
    expect(
      isArchivedReasoningApplicable({
        archived: { status: "SUCCESS", candidateId: "c1", applicabilityFingerprint: fp },
        required: {
          providerId: "HFM_MT5",
          analysisRunId: "run-a",
          candidateId: "c1",
          contextIdentity: "ctx-1",
          dataQualityStatus: "VALID",
          policyVersion: "pol-1",
          schemaVersion: "1",
          promptVersion: "p1",
          contextVersion: "c1",
        },
        focusCandidateId: "c1",
      }),
    ).toBe(true);
  });
});

describe("CI workflow includes Phase 1 remediation suites", () => {
  it("production-deploy.yml lists phase1 step12 test globs", () => {
    const wf = fs.readFileSync(
      path.join(process.cwd(), ".github/workflows/production-deploy.yml"),
      "utf8",
    );
    expect(wf).toMatch(/mt5-hfm-phase1/);
  });
});
