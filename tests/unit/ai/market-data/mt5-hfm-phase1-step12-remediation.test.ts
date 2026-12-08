/**
 * Phase 1 Step 1.2 — targeted final acceptance remediation regressions.
 * Covers: per-TF sync staleness, critical overflow, substantive D65/D69/D70/D73/D77,
 * quality identity chain, and E4 OpenAI approval semantics.
 */
import { describe, it, expect } from "vitest";
import { synchronizeAnalysisTimeframes } from "../../../../ai/market-data/mt5-hfm/analysis/synchronization.js";
import type {
  HfmAnalysisQuoteContext,
  HfmAnalysisTfDataset,
} from "../../../../ai/market-data/mt5-hfm/analysis/types.js";
import {
  assessMifUnifiedQuality,
  createDefaultMifQualityPolicyRegistry,
  MIF_POLICY_OBSERVATIONAL_HFM,
  MIF_POLICY_HFM_ANALYSIS_SHADOW,
  assessMifDataIntegrity,
  baseCanonicalCandle,
  MIF_QI_POLICY_UNAVAILABLE,
  MIF_QI_REQUIRED_ASSESSMENT_MISSING,
  MIF_QI_POLICY_SUBSYSTEM_BLOCKED,
  MIF_QI_CONFIRMED_MISSING,
  MIF_QI_UNKNOWN_SESSION_GAP,
  MIF_QI_NO_AUTHORITATIVE_SESSION_CALENDAR,
  MIF_QI_INVALID_INTERVAL,
  MIF_QI_UNEXPECTED_DURATION,
  MIF_QI_DURATION_UNSUPPORTED,
  type MifCanonicalCandle,
  type MifExpectedIntervalAuthority,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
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

function candle(openTimeSec: number, tf = "H1", over: Partial<MifCanonicalCandle> = {}): MifCanonicalCandle {
  const step = tf === "M15" ? 900 : tf === "D1" ? 86_400 : tf === "W1" ? 604_800 : 3600;
  const { closeTimeSec, candleState, timebase, ...rest } = over;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    closeTimeSec: closeTimeSec !== undefined ? closeTimeSec : openTimeSec + step,
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: candleState ?? "CLOSED",
    priceBasis: "bid",
    timebase: timebase ?? "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...rest,
  });
}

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

  it("treats D1 natural lag within one period as non-stale heuristic watermark", () => {
    const d1Open = asOf - 20 * 3600; // same D1 period lag, not multi-day stale
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["H1", "D1"],
      datasets: { H1: ds("H1", asOf - 3600), D1: ds("D1", d1Open) },
    });
    expect(report.errors.filter((e) => e.code === "SYNC_TF_STALE" && e.timeframe === "D1")).toHaveLength(
      0,
    );
  });

  it("does not invent confirmed calendar closure from sync heuristics alone", () => {
    const report = synchronizeAnalysisTimeframes({
      symbol: "XAUUSD",
      quote: quote(asOf),
      requiredTimeframes: ["H1", "W1"],
      datasets: {
        H1: ds("H1", asOf - 3600),
        W1: ds("W1", asOf - 3 * 86400),
      },
    });
    // Heuristic watermark may warn/allow; must not fabricate broker-calendar CONFIRMED codes.
    expect(report.errors.every((e) => !/CONFIRMED_MISSING|SESSION_CALENDAR/i.test(e.code))).toBe(
      true,
    );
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

describe("P01-F007 E4 OpenAI approval semantics (VALID ≠ approval)", () => {
  it("admits openai only when explicit phase2Approved=true accompanies VALID", () => {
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
    expect(gate.outcome.reasonCodes).not.toContain("E4_POLICY_OPENAI_PHASE2_NOT_APPROVED");
  });

  it("blocks openai when VALID but phase2Approved=false under enforcement", () => {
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

  it("route source must not equate dataQualityStatus===VALID with phase2Approved", () => {
    const src = fs.readFileSync(
      path.join(process.cwd(), "dev/server/mt5-hfm-mif-api.ts"),
      "utf8",
    );
    expect(src).not.toMatch(/phase2ApprovedFromQuality\s*=\s*dqStatus\s*===\s*"VALID"/);
    expect(src).toMatch(/approvedForAiReasoning/);
    expect(src).toMatch(/VALID alone is NOT sufficient|fail closed/i);
  });
});

describe("D65 assessMifUnifiedQuality behavioral coverage", () => {
  const registry = createDefaultMifQualityPolicyRegistry();

  it("blocks on missing required assessments and preserves reason codes", () => {
    const u = assessMifUnifiedQuality({
      providerSymbol: "XAUUSD",
      consumerId: MIF_POLICY_HFM_ANALYSIS_SHADOW.consumerId,
      policyId: MIF_POLICY_HFM_ANALYSIS_SHADOW.policyId,
      policyVersion: MIF_POLICY_HFM_ANALYSIS_SHADOW.policyVersion,
      policyRegistry: registry,
      dataIntegrity: null,
      quote: null,
      instrument: null,
      multiTimeframe: null,
    });
    expect(u.status).toBe("BLOCKED");
    expect(u.findings.some((f) => f.code === MIF_QI_REQUIRED_ASSESSMENT_MISSING)).toBe(true);
    expect(u.doesNotApproveAiReasoning).toBe(true);
  });

  it("blocks on unavailable policy and preserves blocker findings", () => {
    const u = assessMifUnifiedQuality({
      providerSymbol: "XAUUSD",
      consumerId: "mif-observational",
      policyId: "does-not-exist",
      policyVersion: "9.9.9",
      policyRegistry: registry,
      dataIntegrity: assessMifDataIntegrity({
        candles: [candle(1_700_000_000)],
        providerSymbol: "XAUUSD",
        timeframe: "H1",
      }),
    });
    expect(u.status).toBe("BLOCKED");
    expect(u.findings.some((f) => f.code === MIF_QI_POLICY_UNAVAILABLE)).toBe(true);
  });

  it("preserves conflicting/blocked subsystem outcomes without approving AI", () => {
    const integrity = assessMifDataIntegrity({
      candles: [candle(1_700_003_600), candle(1_700_000_000)],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(integrity.status).toBe("BLOCKED");
    const u = assessMifUnifiedQuality({
      providerSymbol: "XAUUSD",
      consumerId: MIF_POLICY_OBSERVATIONAL_HFM.consumerId,
      policyId: MIF_POLICY_OBSERVATIONAL_HFM.policyId,
      policyVersion: MIF_POLICY_OBSERVATIONAL_HFM.policyVersion,
      policyRegistry: registry,
      dataIntegrity: integrity,
    });
    expect(u.status).toBe("BLOCKED");
    expect(u.subsystems.dataIntegrity?.status).toBe("BLOCKED");
    expect(u.findings.some((f) => f.code === MIF_QI_POLICY_SUBSYSTEM_BLOCKED)).toBe(true);
    expect(u.doesNotApproveAiReasoning).toBe(true);
  });
});

describe("D69 detectCandleGaps behavioral coverage", () => {
  it("classifies large gaps as unknown session authority without inventing calendar", () => {
    const gaps = detectCandleGaps({
      candles: [candle(1_700_000_000), candle(1_700_000_000 + 86_400)],
      timeframe: "H1",
      providerSymbol: "XAUUSD",
    });
    expect(gaps.counters.confirmedMissingCount).toBe(0);
    expect(gaps.counters.unknownSessionGapCount).toBeGreaterThan(0);
    expect(gaps.findings.some((f) => f.code === MIF_QI_UNKNOWN_SESSION_GAP)).toBe(true);
  });

  it("confirms gaps only with attached expected-interval authority", () => {
    const base = Date.UTC(2024, 0, 2, 12, 0, 0) / 1000;
    const authority: MifExpectedIntervalAuthority = {
      authorityId: "test-schedule",
      authorityVersion: "1",
      isExpectedOpen: (_s, _tf, open) => open === base + 3600,
    };
    const gaps = detectCandleGaps({
      candles: [candle(base), candle(base + 7200)],
      timeframe: "H1",
      providerSymbol: "XAUUSD",
      authority,
    });
    expect(gaps.counters.confirmedMissingCount).toBe(1);
    expect(gaps.findings.some((f) => f.code === MIF_QI_CONFIRMED_MISSING)).toBe(true);
  });

  it("integrity path records no authoritative session calendar without authority", () => {
    const r = assessMifDataIntegrity({
      candles: [candle(1_700_000_000), candle(1_700_000_000 + 86_400)],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(r.uncertaintyCodes).toContain(MIF_QI_NO_AUTHORITATIVE_SESSION_CALENDAR);
    expect(r.gapCounters.confirmedMissingCount).toBe(0);
  });
});

describe("D70 detectMissingIntervals behavioral coverage", () => {
  it("records expected missing intervals without filling bars", () => {
    const bars = [
      { time: 1_700_000_000, open: 1, high: 1, low: 1, close: 1, tickVolume: 1, realVolume: null, spread: null, validationStatus: "ok" as const, provenance: "native" as const, timebase: "BROKER_SERVER" as const },
      { time: 1_700_000_000 + 3600 * 5, open: 1, high: 1, low: 1, close: 1, tickVolume: 1, realVolume: null, spread: null, validationStatus: "ok" as const, provenance: "native" as const, timebase: "BROKER_SERVER" as const },
    ];
    const missing = detectMissingIntervals(bars, "H1");
    expect(missing.length).toBeGreaterThan(0);
    expect(bars.length).toBe(2);
    expect(missing.every((m) => m.classification !== "CONFIRMED_MISSING")).toBe(true);
  });

  it("marks large research gaps as UNKNOWN_SESSION_GAP without calendar authority", () => {
    const bars = [
      { time: 1_700_000_000, open: 1, high: 1, low: 1, close: 1, tickVolume: 1, realVolume: null, spread: null, validationStatus: "ok" as const, provenance: "native" as const, timebase: "BROKER_SERVER" as const },
      { time: 1_700_000_000 + 3600 * 48, open: 1, high: 1, low: 1, close: 1, tickVolume: 1, realVolume: null, spread: null, validationStatus: "ok" as const, provenance: "native" as const, timebase: "BROKER_SERVER" as const },
    ];
    const missing = detectMissingIntervals(bars, "H1");
    expect(missing.some((m) => m.classification === "UNKNOWN_SESSION_GAP")).toBe(true);
  });
});

describe("D73 validateCandleInterval behavioral coverage", () => {
  it("flags inverted / non-positive intervals", () => {
    const findings = validateCandleInterval(
      candle(1_700_000_000, "H1", { closeTimeSec: 1_700_000_000 }),
      0,
      "H1",
    );
    expect(findings.some((f) => f.code === MIF_QI_INVALID_INTERVAL)).toBe(true);
  });

  it("flags unexpected duration when close is present", () => {
    const findings = validateCandleInterval(
      candle(1_700_000_000, "H1", { closeTimeSec: 1_700_000_000 + 1800 }),
      0,
      "H1",
    );
    expect(findings.some((f) => f.code === MIF_QI_UNEXPECTED_DURATION)).toBe(true);
  });

  it("reports D1/W1/MN1 duration uncertainty conservatively", () => {
    const mn1 = validateCandleInterval(
      candle(1_700_000_000, "MN1", { closeTimeSec: null }),
      0,
      "MN1",
    );
    expect(mn1.some((f) => f.code === MIF_QI_DURATION_UNSUPPORTED)).toBe(true);
  });
});

describe("D77 assessMifEvidenceQuality behavioral coverage", () => {
  it("separates evidence bands, provenance, consumer eligibility from execution readiness", () => {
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
          {
            evidenceId: "e2",
            family: "MOMENTUM",
            presence: "PRESENT",
            qualityStatus: "DEGRADED",
            candleState: "CLOSED",
            notes: "partial",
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
    expect(typeof eq.overallBand).toBe("string");
    expect(eq.overallBand.length).toBeGreaterThan(0);
    expect(eq.notWinProbability).toBe(true);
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

describe("P01-F006 / F007 full quality identity chain", () => {
  it("observation → integrity → unified quality → policy → consumed series → AI context", () => {
    const observed = [candle(1_700_000_000), candle(1_700_003_600), candle(1_700_007_200)];
    const integrity = assessMifDataIntegrity({
      candles: observed,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(integrity.status === "VALID" || integrity.status === "WARNING").toBe(true);

    const registry = createDefaultMifQualityPolicyRegistry();
    const unified = assessMifUnifiedQuality({
      providerSymbol: "XAUUSD",
      consumerId: MIF_POLICY_OBSERVATIONAL_HFM.consumerId,
      policyId: MIF_POLICY_OBSERVATIONAL_HFM.policyId,
      policyVersion: MIF_POLICY_OBSERVATIONAL_HFM.policyVersion,
      policyRegistry: registry,
      dataIntegrity: integrity,
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(unified.doesNotApproveAiReasoning).toBe(true);
    expect(unified.subsystems.dataIntegrity?.status).toBe(integrity.status);

    const provider = evaluateHfmMt5ProviderIdentity([{ providerId: "HFM_MT5" }]);
    expect(provider.ok).toBe(true);

    const productionLike = {
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      processingTimestamp: "2024-01-01T00:00:00.000Z",
      requestId: "run-chain",
      primaryTimeframe: "H1",
      dataQualityStatus: unified.status === "VALID" || unified.status === "WARNING" ? "VALID" : unified.status,
      analysisStatus: "COMPLETED",
      mtfRelation: null,
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: observed.length }],
      evidenceRefs: [
        {
          evidenceId: "e-integrity",
          family: "DATA_INTEGRITY",
          presence: "PRESENT",
          qualityStatus: integrity.status,
          candleState: "CLOSED",
          notes: `candles=${observed.length};status=${integrity.status}`,
        },
      ],
      detection: { candidates: [{ candidateId: "c1", strategyId: "s1", direction: "BUY", status: "ACTIVE", notes: [] }] },
      ranking: null,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
    } as any;

    const aiCtx = buildMifAiReasoningContext({ result: productionLike });
    expect(aiCtx.contextIdentity.length).toBeGreaterThan(16);
    expect(aiCtx.providerId).toBe("HFM_MT5");
    expect(aiCtx.evidenceSummaries.some((e) => e.evidenceId === "e-integrity")).toBe(true);
    expect(aiCtx.doesNotApproveAiReasoning).toBe(true);

    const fp = buildReasoningApplicabilityFingerprint({
      providerId: "HFM_MT5",
      analysisRunId: "run-chain",
      candidateId: "c1",
      contextIdentity: aiCtx.contextIdentity,
      dataQualityStatus: productionLike.dataQualityStatus,
      policyVersion: null,
      schemaVersion: "1",
      promptVersion: "p1",
      contextVersion: "c1",
    });
    expect(
      isArchivedReasoningApplicable({
        archived: {
          status: "SUCCESS",
          candidateId: "c1",
          contextIdentity: aiCtx.contextIdentity,
          applicabilityFingerprint: fp,
        },
        required: {
          providerId: "HFM_MT5",
          analysisRunId: "run-chain",
          candidateId: "c1",
          contextIdentity: aiCtx.contextIdentity,
          dataQualityStatus: productionLike.dataQualityStatus,
          policyVersion: null,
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

describe("Python mixed-version / recovery evidence (no agent restart)", () => {
  it("identifies retained Python predecessor integrity suite and Node consumer contracts", () => {
    const py = fs.readFileSync(
      path.join(process.cwd(), "services/mt5-hfm-agent/tests/test_phase1_raw_integrity.py"),
      "utf8",
    );
    expect(py).toMatch(/_normalize_mql_candle_bars/);
    expect(py).toMatch(/nanOrInfRejected|exactDuplicateCount/);
    const control = fs.readFileSync(
      path.join(process.cwd(), "services/mt5-hfm-agent/mt5_control.py"),
      "utf8",
    );
    expect(control).toMatch(/_normalize_mql_candle_bars/);
    // Node historical engine / adapter remain the consumers of agent candle maps.
    const engine = fs.readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/historical-engine.ts"),
      "utf8",
    );
    expect(engine.length).toBeGreaterThan(100);
    expect(engine).toMatch(/HFM_MT5|historical|candle/i);
  });
});
