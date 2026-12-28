/**
 * Phase 13 Step 13.2 — permanent DTI regression controls.
 * Controlled fixtures only. Not live market verification.
 */
import fs, { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  adaptDeepTechnicalIntelligenceToEvidence,
  assessMifBuyerSellerPressure,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifHarmonicPatterns,
  assessMifMarketRegime,
  assessMifMarketStructure,
  assessMifMomentum,
  assessMifMultiTimeframeRelationships,
  baseCanonicalCandle,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
  resolveValidatedDeepTechnicalIntelligencePolicy,
  runMifHfmOpportunityPipelineFromSeries,
  sourceObservationDigest,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { classifyRegimeDtiStructureConflict } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/engine-conflict.js";
import { applicableHarmonic, verifiedHarmonicProof } from "../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/authority.js";
import { resolvePointInTimeFibCatalog } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";

const T0 = 1_700_000_000;

function candle(index: number, high: number, low: number, close: number, symbol = "XAUUSD", tf = "H1"): MifCanonicalCandle {
  const step = tf === "H4" ? 14400 : tf === "M15" ? 900 : 3600;
  const openTimeSec = T0 + index * step;
  return baseCanonicalCandle({
    providerSymbol: symbol,
    timeframe: tf,
    openTimeSec,
    closeTimeSec: openTimeSec + step,
    open: (high + low) / 2,
    high,
    low,
    close,
    tickVolume: 100,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "fixture",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
  });
}

function series(n: number, bull: boolean, symbol = "XAUUSD", tf = "H1"): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = bull ? 2000 + i * 0.4 : 2100 - i * 0.4;
    out.push(candle(i, base + 1.2, base - 1.1, bull ? base + 0.6 : base - 0.6, symbol, tf));
  }
  return out;
}

function bundle(tf: string, rows: MifCanonicalCandle[], symbol = "XAUUSD") {
  const quality = {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({ candles: rows, providerSymbol: symbol, timeframe: tf }),
  };
  return {
    timeframe: tf,
    sourceObservationDigest: sourceObservationDigest(rows),
    tipCandleState: rows[rows.length - 1]!.candleState,
    integrity: quality.assessment,
    marketStructure: assessMifMarketStructure({ candles: rows, providerSymbol: symbol, timeframe: tf, quality }),
    momentum: assessMifMomentum({ candles: rows, providerSymbol: symbol, timeframe: tf, quality }),
    regime: assessMifMarketRegime({ candles: rows, providerSymbol: symbol, timeframe: tf, quality }),
    buyerSellerPressure: assessMifBuyerSellerPressure({ candles: rows, providerSymbol: symbol, timeframe: tf, quality }),
  };
}

describe("Phase 13 DTI applicability and identity", () => {
  it("P13-F001 rejects presence-only and mismatched sources", () => {
    const rows = series(60, true);
    const good = bundle("H1", rows);
    const empty = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{ timeframe: "H1", marketStructure: {} as never }],
    });
    expect(empty.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    const wrong = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [good],
    });
    expect(wrong.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    const ok = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [good],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(ok.capabilityReasons?.marketStructure).toBeDefined();
    expect(ok.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    const positive = JSON.parse(readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"));
    const candles = positive.candles;
    const tip = candles[candles.length - 1];
    const cutoffSec = tip.closeTimeSec + 1;
    const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
    const pit = resolvePointInTimeFibCatalog({
      brokerServer: "fixture", catalogVersion: "fixture", ingestedAt: "2024-01-01T00:00:00.000Z", freshness: "COMPLETE",
      symbols: [{ symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions }],
    }, "XAUUSD", cutoffSec, "fixture");
    expect(pit.ok).toBe(true);
    if (!pit.ok) return;
    const positiveRun = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [],
        candles,
        freshness: "HISTORICAL",
        openSchedule: {
          ...positive.openSchedule,
          expectedOpens: (positive.openSchedule.expectedOpens as number[]).filter((open: number) => open <= tip.openTimeSec),
          coverageEndSec: tip.closeTimeSec,
        },
        revisionCutoffUtcSec: cutoffSec,
      }],
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      instrument: pit.instrument,
      fibCatalog: pit.catalog,
      expectedIntervalAuthority: { authorityId: "fixture", authorityVersion: "1", isExpectedOpen: () => "unknown", listExpectedOpensBetween: () => "unsupported" },
      maxCandleAgeSec: null,
    } as never, { persist: false });
    expect(positiveRun.deepTechnicalIntelligence?.capabilityMatrix.marketStructure).toBe("REUSED_AND_VERIFIED");
    expect(positiveRun.deepTechnicalIntelligence?.capabilityReasons?.marketStructure ?? []).toEqual([]);
    const wrongQuality = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...good,
        marketStructure: {
          ...good.marketStructure,
          qualityRef: { ...good.marketStructure.qualityRef, inputIdentity: "unrelated-quality" },
        },
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(wrongQuality.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    expect(wrongQuality.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
    const wrongContract = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...good,
        marketStructure: { ...good.marketStructure, contractVersion: "0.0.0", engineVersion: "0.0.0" },
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(wrongContract.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    expect(wrongContract.capabilityReasons?.marketStructure).toContain("INCOMPATIBLE_CONTRACT");
    expect(wrongContract.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
    const stale = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{ ...good, tipCandleState: "STALE" }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(stale.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    expect(stale.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
  });

  it("P13-F003/F020 identity ignores caller labels and changes with decision content", () => {
    const rows = series(60, true);
    const shared = bundle("H1", rows);
    const a = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [shared],
      assessmentId: "caller-a",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const b = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [shared],
      assessmentId: "caller-b",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(a.assessmentId).toBe(b.assessmentId);
    expect(a.inputIdentity).toBe(b.inputIdentity);
    expect(a.requestCorrelationId).toBe("caller-a");
    expect(b.requestCorrelationId).toBe("caller-b");
    expect(a.assessmentId.startsWith("dti:")).toBe(true);
    expect(a.assessmentId).not.toBe("caller-a");
    const bear = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(60, false))],
      assessmentId: "caller-a",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(bear.assessmentId).not.toBe(a.assessmentId);
    const stableBundle = bundle("H1", rows);
    const laterWallClock = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [stableBundle],
      assessmentId: "caller-a",
    });
    const laterWallClockAgain = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [stableBundle],
      assessmentId: "caller-z",
    });
    expect(laterWallClock.assessmentId).toBe(laterWallClockAgain.assessmentId);
  });

  it("P13-F004 rejects cross-instrument bundles and instrument mismatch", () => {
    const foreign = bundle("H1", series(60, true, "GBPUSD"), "GBPUSD");
    const swapped = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [foreign],
    });
    expect(swapped.capabilityMatrix.marketStructure).not.toBe("REUSED_AND_VERIFIED");
    expect(swapped.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
    const mismatch = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(40, true, "EURUSD"), "EURUSD")],
      instrument: { providerSymbol: "USDJPY" } as never,
    });
    expect(mismatch.status).toBe("BLOCKED");
    for (const [requested, foreign] of [["EURUSD", "GBPUSD"], ["GBPUSD", "USDJPY"], ["USDJPY", "XAUUSD"], ["XAUUSD", "EURUSD"]] as const) {
      const swappedPair = assessMifDeepTechnicalIntelligence({
        providerSymbol: requested,
        primaryTimeframe: "H1",
        timeframeBundles: [bundle("H1", series(40, true, foreign), foreign)],
        assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      });
      expect(swappedPair.status).toBe("BLOCKED");
      expect(swappedPair.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
    }
  });

  it("P13-F010 refuses a missing mandatory primary timeframe", () => {
    const h4 = bundle("H4", series(40, true, "XAUUSD", "H4"));
    const a = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h4],
    });
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.primaryTimeframe).toBe("H1");
    expect(a.withholdingReasons?.join(" ")).toContain("mandatory_primary_timeframe_missing");
    const h1 = bundle("H1", series(40, true));
    const ordered = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h4, h1],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const reverse = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1, h4],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(ordered.primarySnapshot?.timeframe).toBe("H1");
    expect(reverse.primarySnapshot?.timeframe).toBe("H1");
    expect(ordered.inputIdentity).toBe(reverse.inputIdentity);
  });
});

describe("Phase 13 DTI votes, coverage, and publication", () => {
  it("P13-F024/F025 blocked or missing structure cannot vote", () => {
    const rows = series(60, true);
    const base = bundle("H1", rows);
    const blocked = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...base,
        marketStructure: { ...base.marketStructure, status: "BLOCKED" },
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(blocked.capabilityMatrix.marketStructure).toBe("BLOCKED");
    expect(blocked.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted).toBe(false);
    const missing = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{ timeframe: "H1", regime: base.regime, momentum: base.momentum }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(missing.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
    expect(missing.sourceRefs.primaryStructureId).toBeNull();
  });

  it("P13-F006/F007 levels do not inherit structure and insufficient regime cannot vote", () => {
    const rows = series(60, true);
    const base = bundle("H1", rows);
    const a = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [base],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const levels = a.confluence.families.find((f) => f.family === "SUPPORT_RESISTANCE_LIQUIDITY");
    expect(levels?.counted).toBe(false);
    const regime = a.confluence.families.find((f) => f.family === "REGIME_TREND");
    if (a.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted && regime?.direction === a.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.direction) {
      expect(regime?.counted).toBe(false);
      expect(regime?.skipReason).toBe("shared_structure_direction");
    }
    const insufficient = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...base,
        regime: { ...base.regime, status: "INSUFFICIENT_DATA" },
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(insufficient.capabilityMatrix.trendRegime).not.toBe("REUSED_AND_VERIFIED");
    expect(insufficient.confluence.families.find((f) => f.family === "REGIME_TREND")?.counted).toBe(false);
  });

  it("P13-F005/F014/F019 withhold non-directional conclusions and classify opposition", () => {
    const policy = resolveDeepTechnicalIntelligencePolicy();
    const conflict = computeDeepTechnicalConfluence({
      policy,
      structureDirection: "BULLISH",
      structureIds: ["s"],
      regimeDirection: "BEARISH",
      regimeIds: ["r"],
      mtfDirection: "UNKNOWN",
      mtfIds: [],
      levelsDirection: "UNKNOWN",
      levelsIds: [],
      patternsDirection: "UNKNOWN",
      patternsIds: [],
      momentumDirection: "UNKNOWN",
      momentumIds: [],
      pressureDirection: "UNKNOWN",
      pressureIds: [],
    });
    expect(conflict.grade).toBe("CONFLICTING");
    expect(conflict.coverage?.agreementClassification).toBe("CONFLICT");
    expect(conflict.isWinProbability).toBe(false);
    const single = computeDeepTechnicalConfluence({
      policy,
      structureDirection: "BULLISH",
      structureIds: ["s"],
      regimeDirection: "UNKNOWN",
      regimeIds: [],
      mtfDirection: "UNKNOWN",
      mtfIds: [],
      levelsDirection: "UNKNOWN",
      levelsIds: [],
      patternsDirection: "UNKNOWN",
      patternsIds: [],
      momentumDirection: "UNKNOWN",
      momentumIds: [],
      pressureDirection: "UNKNOWN",
      pressureIds: [],
    });
    expect(single.singleSourceLimitation).toBe(true);
    expect(single.coverage?.fullIndependentConfluence).toBe(false);
    expect(single.coverage?.limitationReasons).toContain("SINGLE_INDEPENDENT_SOURCE");
    const a = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(60, true))],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(a.contradictingEvidence.every((row) => !row.includes(":skipped:"))).toBe(true);
    if (a.directionalConclusion !== "SUPPORTED") {
      expect(a.evidenceQuality).not.toBe("HIGH");
    }
  });

  it("P13-F011/F026 reject negative, non-finite, and inverted policy values", () => {
    const negative = resolveValidatedDeepTechnicalIntelligencePolicy({ weightStructure: -0.22, weightRegime: 0.16 });
    expect(negative.ok).toBe(false);
    const blocked = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(40, true))],
      policy: { weightStructure: -0.22 },
    });
    expect(blocked.status).toBe("BLOCKED");
    expect(blocked.confluence.directionalScore).toBeNull();
    expect(resolveValidatedDeepTechnicalIntelligencePolicy({ weightMomentum: Number.NaN }).ok).toBe(false);
    expect(resolveValidatedDeepTechnicalIntelligencePolicy({ confluenceStrongMin: 0.1, confluenceModerateMin: 0.4 }).ok).toBe(false);
    expect(resolveValidatedDeepTechnicalIntelligencePolicy({ weightRegime: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(resolveValidatedDeepTechnicalIntelligencePolicy({ weightMtf: 0 }).ok).toBe(false);
    const frozen = resolveDeepTechnicalIntelligencePolicy();
    expect(Object.isFrozen(frozen)).toBe(true);
  });
});

describe("Phase 13 delivery, consumers, and Engine 4 primary authority", () => {
  it("P13-F008/F012 pipeline delivers DTI and consumers read primaryTimeframe", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      requestId: "p13-dti",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H4", "H1"],
      series: [
        { timeframe: "H4", bars: series(40, true, "XAUUSD", "H4").map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })) },
        { timeframe: "H1", bars: series(40, true).map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })) },
      ],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    });
    expect(result.deepTechnicalIntelligence).toBeTruthy();
    expect(result.deepTechnicalIntelligence?.primaryTimeframe).toBe("H1");
    expect(result.primaryTimeframe).toBe("H1");
    const conflict = classifyRegimeDtiStructureConflict({
      regime: null,
      marketStructure: null,
      deepTechnical: result.deepTechnicalIntelligence ?? null,
    });
    const dtiConclusion = conflict.conclusions.find((c) => c.engine.includes("deep-technical"));
    expect(dtiConclusion).toBeTruthy();
    expect(dtiConclusion?.timeframe).toBe("H1");
  });

  it("P13-F009 preserves MIXED and UNKNOWN beside the compatible UME direction", () => {
    const mixed = adaptDeepTechnicalIntelligenceToEvidence({
      ...assessMifDeepTechnicalIntelligence({
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframeBundles: [bundle("H1", series(40, true))],
      }),
      overallTrendDirection: "MIXED",
      analyticalDirection: "MIXED",
    });
    expect(mixed.measurements.find((m) => m.id === "originalAnalyticalDirection")?.value).toBe("MIXED");
    expect(mixed.direction).toBe("NEUTRAL");
    const unknown = adaptDeepTechnicalIntelligenceToEvidence({
      ...assessMifDeepTechnicalIntelligence({
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframeBundles: [],
      }),
      overallTrendDirection: "UNKNOWN",
      analyticalDirection: "UNKNOWN",
    });
    expect(unknown.measurements.find((m) => m.id === "originalAnalyticalDirection")?.value).toBe("UNKNOWN");
  });

  it("P13-F023 binds Engine 4 quality identity to the requested primary timeframe", () => {
    const bars = (tf: string) => series(30, true, "EURUSD", tf).map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    const first = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H4", "H1", "M15"],
      primaryTimeframe: "H1",
      series: [
        { timeframe: "H4", bars: bars("H4"), freshness: "FRESH" },
        { timeframe: "H1", bars: bars("H1"), freshness: "FRESH" },
        { timeframe: "M15", bars: bars("M15"), freshness: "FRESH" },
      ],
      evidenceKind: "historical",
      capability: "mif_normal",
      nowMs: (T0 + 40 * 3600) * 1000,
    });
    const second = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15", "H1", "H4"],
      primaryTimeframe: "H1",
      series: [
        { timeframe: "M15", bars: bars("M15"), freshness: "FRESH" },
        { timeframe: "H1", bars: bars("H1"), freshness: "FRESH" },
        { timeframe: "H4", bars: bars("H4"), freshness: "FRESH" },
      ],
      evidenceKind: "historical",
      capability: "mif_normal",
      nowMs: (T0 + 40 * 3600) * 1000,
    });
    expect(first.quality?.timeframe).toBe("H1");
    expect(second.quality?.timeframe).toBe("H1");
  });

  it("pipeline withholds when the requested primary timeframe is absent", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      requestId: "p13-missing-primary",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H4"],
      series: [{
        timeframe: "H4",
        bars: series(40, true, "XAUUSD", "H4").map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })),
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    });
    expect(result.analysisStatus.startsWith("FAILED") || result.deepTechnicalIntelligence == null).toBe(true);
    expect(result.primaryTimeframe).toBe("H1");
  });
});

describe("Phase 13 historical, revision, harmonic, and AI delivery", () => {
  it("P13-F003/F020 material revision changes identity even when OHLC is unchanged", () => {
    const rows = series(60, true);
    const base = bundle("H1", rows);
    const first = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [base],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const revised = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...base,
        integrity: { ...base.integrity, inputIdentity: `${base.integrity.inputIdentity}:revised` },
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(revised.inputIdentity).not.toBe(first.inputIdentity);
    expect(revised.assessmentId).not.toBe(first.assessmentId);
  });

  it("P13-F002 historical Fibonacci applicability is not treated as live evidence", () => {
    const positive = JSON.parse(readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"));
    const candles = positive.candles;
    const tip = candles[candles.length - 1];
    const cutoffSec = tip.closeTimeSec + 1;
    const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
    const pit = resolvePointInTimeFibCatalog({
      brokerServer: "fixture",
      catalogVersion: "fixture",
      ingestedAt: "2024-01-01T00:00:00.000Z",
      freshness: "COMPLETE",
      symbols: [{
        symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
        catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions,
      }],
    }, "XAUUSD", cutoffSec, "fixture");
    expect(pit.ok).toBe(true);
    if (!pit.ok) return;
    const result = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [],
        candles,
        freshness: "HISTORICAL",
        openSchedule: {
          ...positive.openSchedule,
          expectedOpens: (positive.openSchedule.expectedOpens as number[]).filter((open: number) => open <= tip.openTimeSec),
          coverageEndSec: tip.closeTimeSec,
        },
        revisionCutoffUtcSec: cutoffSec,
      }],
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      instrument: pit.instrument,
      fibCatalog: pit.catalog,
      expectedIntervalAuthority: {
        authorityId: "fixture",
        authorityVersion: "1",
        isExpectedOpen: () => "unknown",
        listExpectedOpensBetween: () => "unsupported",
      },
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const fib = result.timeframeSnapshots?.[0] as { fibonacciEvidence?: { eligible?: boolean; evaluation?: string } } | undefined;
    expect(result.deepTechnicalIntelligence).toBeTruthy();
    expect(result.deepTechnicalIntelligence?.evaluationScope).toBe("HISTORICAL_AS_OF");
    expect(fib?.fibonacciEvidence?.eligible).toBe(true);
    expect(fib?.fibonacciEvidence?.evaluation).toBe("HISTORICAL_AS_OF");
    expect(result.deepTechnicalIntelligence?.capabilityMatrix.fibonacci).toBe("REUSED_AND_VERIFIED");
    expect(result.deepTechnicalIntelligence?.primaryTimeframe).toBe("H1");
    const liveReuse = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(40, true))],
      evaluationScope: "LIVE",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(liveReuse.evaluationScope).toBe("LIVE");
  });

  it("P13-F018 verified harmonic no-match is not a confirmed directional harmonic", () => {
    const step = 3600;
    const start = 1_704_067_200;
    const wave = [0, -10, -40, -12, 10, 40, 20, -10, -35, -5, 15, 50, 16, 0, -28, 0, 22, 54, 20, 1];
    const candles = Array.from({ length: 48 }, (_, i) => {
      const openTimeSec = start + i * step;
      const closeTimeSec = openTimeSec + step;
      const close = 2000 + wave[i % wave.length]! * 0.4;
      const iso = new Date(closeTimeSec * 1000).toISOString();
      return {
        ...baseCanonicalCandle({
          providerSymbol: "XAUUSD", timeframe: "H1", openTimeSec, closeTimeSec,
          open: close - 0.2, high: close + 1.4, low: close - 1.4, close, tickVolume: 100, realVolume: null,
          collapsedVolume: null, volumeType: "tick", spread: 2, candleState: "CLOSED", priceBasis: "bid",
          timebase: "UTC", timezoneOffsetSec: null, brokerTimestampSec: openTimeSec, receivedAt: iso,
          availableAt: iso, availabilityStatus: "KNOWN", sourceDialect: "hfm.historical-bar", sourceProvenance: "fixture",
          sourceMode: "HISTORICAL", sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: null,
        }),
        openTimeUtc: openTimeSec,
        availableAtUtcSec: closeTimeSec,
        materialRevisionAvailableAtUtcSec: closeTimeSec,
        materialRevisionId: i + 1,
        revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
        materialRevisionSource: "SYSTEM_FIRST_SEEN",
      };
    });
    const tip = candles[candles.length - 1]!;
    const cutoffSec = tip.closeTimeSec + 1;
    const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
    const pit = resolvePointInTimeFibCatalog({
      brokerServer: "fixture", catalogVersion: "fixture", ingestedAt: "2024-01-01T00:00:00.000Z", freshness: "COMPLETE",
      symbols: [{ symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions }],
    }, "XAUUSD", cutoffSec, "fixture");
    expect(pit.ok).toBe(true);
    if (!pit.ok) return;
    const at = new Date(cutoffSec * 1000).toISOString();
    const authority = { authorityId: "fixture", authorityVersion: "1", isExpectedOpen: () => "unknown" as const, listExpectedOpensBetween: () => "unsupported" as const };
    const openSchedule = {
      providerId: "HFM_MT5" as const, providerSymbol: "XAUUSD", timeframe: "H1", sourceRecordId: "controlled",
      timeDomain: "BROKER_SERVER" as const, coverageStartSec: start, coverageEndSec: start + candles.length * step, knownAtUtcSec: start,
      expectedOpens: candles.map((c) => c.openTimeSec),
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: assessMifDataIntegrity({ candles, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: at, expectedIntervalAuthority: authority }) };
    const structure = assessMifMarketStructure({ candles, providerSymbol: "XAUUSD", timeframe: "H1", quality, assessmentTimestamp: at });
    const harmonic = assessMifHarmonicPatterns({
      candles, providerSymbol: "XAUUSD", timeframe: "H1", quality, graph: structure.canonicalSwingGraph,
      assessmentTimestamp: at, evaluation: "HISTORICAL_AS_OF", catalog: pit.catalog, instrument: pit.instrument,
      openSchedule, expectedIntervalAuthority: authority,
    });
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        timeframe: "H1",
        integrity: quality.assessment,
        marketStructure: structure,
        momentum: assessMifMomentum({ candles, providerSymbol: "XAUUSD", timeframe: "H1", quality, assessmentTimestamp: at }),
        regime: assessMifMarketRegime({ candles, providerSymbol: "XAUUSD", timeframe: "H1", quality, marketStructure: structure, assessmentTimestamp: at }),
        harmonic,
      }],
      assessmentTimestamp: at,
      evaluationScope: "HISTORICAL_AS_OF",
      instrument: pit.instrument,
    });
    expect(applicableHarmonic(harmonic, "XAUUSD", "H1", at)).toBe(false);
    expect(verifiedHarmonicProof(harmonic.evidence)).toBe(true);
    expect(harmonic.findings.some((f) => f.code === "NO_CANDIDATES")).toBe(true);
    expect((harmonic.detections ?? []).length).toBe(0);
    expect(dti.harmonicOutcome).toBe("NO_MATCH");
    expect(dti.capabilityMatrix.harmonicPatterns).toBe("REUSED_AND_VERIFIED");
    expect(dti.capabilityReasons?.harmonicPatterns).toContain("NO_MATCH");
    const forming = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        timeframe: "H1",
        integrity: quality.assessment,
        marketStructure: structure,
        harmonic: { ...harmonic, detections: [{ ...(harmonic.detections[0] ?? {}), lifecycle: "FORMING", eligible: false, prz: { convergenceOk: true } }] } as never,
      }],
      assessmentTimestamp: at,
      evaluationScope: "HISTORICAL_AS_OF",
    });
    expect(forming.harmonicOutcome).not.toBe("CONFIRMED");
  });

  it("P13-F013/F023 pipeline and AI context retain instrument, primary timeframe, and non-probability DTI fields", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      requestId: "p13-ai",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1", "H4"],
      series: [
        { timeframe: "H1", bars: series(40, true).map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })) },
        { timeframe: "H4", bars: series(40, true, "XAUUSD", "H4").map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })) },
      ],
      instrument: { providerSymbol: "XAUUSD", digits: 2 } as never,
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    });
    expect(result.deepTechnicalIntelligence?.primaryTimeframe).toBe("H1");
    expect(result.deepTechnicalIntelligence?.instrument?.providerSymbol).toBe("XAUUSD");
    const ctx = buildMifAiReasoningContext({ result });
    expect(ctx.primaryTimeframe).toBe("H1");
    expect(ctx.deepTechnical?.assessmentId).toBe(result.deepTechnicalIntelligence?.assessmentId);
    expect(ctx.deepTechnical?.isWinProbability).toBe(false);
    expect(ctx.knownLimitations.join(" ")).toContain("DTI_confluence_is_not_win_probability");
  });

  it("P13-F023 exposes per-timeframe Engine 4 quality without rebinding the primary identity", () => {
    const bars = (tf: string) => series(40, true, "EURUSD", tf).map((c) => ({
      time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close,
    }));
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H4", "H1"],
      primaryTimeframe: "H1",
      series: [
        { timeframe: "H4", bars: bars("H4"), freshness: "FRESH" },
        { timeframe: "H1", bars: bars("H1"), freshness: "STALE" },
      ],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 50 * 3600) * 1000,
    });
    expect(gate.quality?.timeframe).toBe("H1");
    expect(gate.timeframeQualities.find((row) => row.timeframe === "H1")?.primary).toBe(true);
    expect(gate.timeframeQualities.find((row) => row.timeframe === "H4")?.primary).toBe(false);
    expect(gate.timeframeQualities.some((row) => row.timeframe === "H1")).toBe(true);
    expect(gate.timeframeQualities.some((row) => row.timeframe === "H4")).toBe(true);
    expect(gate.quality?.timeframe).not.toBe("H4");
    expect(gate.timeframeQualities.find((row) => row.primary)?.timeframe).toBe("H1");
  });

  it("P13-F023 keeps primary quality identity when a secondary timeframe is the offender", () => {
    const closed = (time: number) => ({
      time,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
      closed: true as const,
      openTimeUtc: time,
      brokerOpenTime: time,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED" as const,
      availableAtUtcSec: time + 60,
    });
    const nowMs = (1_700_003_600 + 3600 + 60) * 1000;
    const healthyPrimary = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H4", "H1"],
      primaryTimeframe: "H1",
      series: [
        { timeframe: "H4", bars: [closed(1_699_985_600)], freshness: "STALE" },
        { timeframe: "H1", bars: [closed(1_700_000_000), closed(1_700_003_600)], freshness: "FRESH" },
      ],
      evidenceKind: "historical",
      capability: "mif_normal",
      nowMs,
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
    });
    expect(healthyPrimary.quality?.timeframe).toBe("H1");
    expect(healthyPrimary.quality?.qualityStatus).toBe("VALID");
    expect(healthyPrimary.timeframeQualities.find((row) => row.timeframe === "H4")?.status).toBe("STALE");
    expect(healthyPrimary.aggregateQuality.offendingTimeframes).toContain("H4:STALE");
    expect(healthyPrimary.outcome.allowed).toBe(false);
    expect(healthyPrimary.outcome.reasonCodes.join(" ")).toContain("H4:STALE");

    const stalePrimary = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1", "H4"],
      primaryTimeframe: "H1",
      series: [
        { timeframe: "H1", bars: [closed(1_700_000_000), closed(1_700_003_600)], freshness: "STALE" },
        { timeframe: "H4", bars: [closed(1_699_985_600)], freshness: "FRESH" },
      ],
      evidenceKind: "historical",
      capability: "mif_normal",
      nowMs,
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
    });
    expect(stalePrimary.quality?.timeframe).toBe("H1");
    expect(stalePrimary.quality?.qualityStatus).toBe("STALE");
    expect(stalePrimary.outcome.allowed).toBe(false);
  });

  it("P13-F021 omitted and explicit persist=false do not write, while isolated persist=true writes once", async () => {
    const { runMifHfmOpportunityPipelineFromSeriesPersisted } = await import("../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js");
    const { MifOpportunityStorage, __setMifOpportunityStorageForTests } = await import("../../../../ai/market-data/mt5-hfm/mif/production-integration/persistence/storage.js");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "p13-od-"));
    const previousRoot = process.env.KWIZERA_STORAGE_ROOT;
    process.env.KWIZERA_STORAGE_ROOT = tmp;
    __setMifOpportunityStorageForTests(new MifOpportunityStorage(tmp));
    const input = {
      requestId: "p13-persist-omit",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: series(40, true).map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })) }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    };
    try {
      const omitted = await runMifHfmOpportunityPipelineFromSeriesPersisted(input);
      expect(omitted.persistence?.persisted ?? false).toBe(false);
      expect(omitted.placesOrders).toBe(false);
      const store = new MifOpportunityStorage(tmp);
      expect(await store.getRun("p13-persist-omit")).toBeNull();

      const refused = await runMifHfmOpportunityPipelineFromSeriesPersisted(
        { ...input, requestId: "p13-persist-false" },
        { persist: false },
      );
      expect(refused.persistence?.persisted ?? false).toBe(false);
      expect(await store.getRun("p13-persist-false")).toBeNull();

      const written = await runMifHfmOpportunityPipelineFromSeriesPersisted(
        { ...input, requestId: "p13-persist-true" },
        { persist: true },
      );
      expect(written.persistence?.persisted).toBe(true);
      expect(written.persistence?.runId).toBe("p13-persist-true");
      const saved = await store.getRun("p13-persist-true");
      expect(saved).not.toBeNull();
      expect(saved?.runId).toBe("p13-persist-true");
      const again = await store.persistAnalysisResult(written, { runId: "p13-persist-true" });
      expect(again.created).toBe(false);
    } finally {
      __setMifOpportunityStorageForTests(null);
      if (previousRoot === undefined) delete process.env.KWIZERA_STORAGE_ROOT;
      else process.env.KWIZERA_STORAGE_ROOT = previousRoot;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("Phase 13 remaining causal, identity, and consumer controls", () => {
  it("P13-F004 rejects a foreign secondary timeframe source", () => {
    const primary = bundle("H1", series(40, true));
    const foreign = bundle("H4", series(20, false, "EURUSD", "H4"), "EURUSD");
    const assessment = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [primary, foreign],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(assessment.status).toBe("BLOCKED");
    expect(assessment.withholdingReasons?.join(" ")).toContain("cross_symbol_or_provider_source");
  });

  it("P13-F003/F020 a material source revision changes identity when OHLC and assessment labels stay put", () => {
    const rows = series(60, true);
    const base = bundle("H1", rows);
    const first = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [base],
      assessmentId: "same-label",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const revised = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...base,
        marketStructure: {
          ...base.marketStructure,
          inputIdentity: `${base.marketStructure.inputIdentity}:material-revision`,
        },
      }],
      assessmentId: "same-label",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(revised.assessmentId).not.toBe(first.assessmentId);
    expect(revised.requestCorrelationId).toBe("same-label");
  });

  it("P13-F010 omitted pipeline primary defaults to H1 and does not adopt the first available bundle", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      requestId: "p13-default-primary",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      timeframes: ["H4"],
      series: [{
        timeframe: "H4",
        bars: series(40, true, "XAUUSD", "H4").map((c) => ({ time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null })),
      }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    });
    expect(result.primaryTimeframe).toBe("H1");
    expect(result.analysisStatus.startsWith("FAILED") || result.deepTechnicalIntelligence == null).toBe(true);
  });

  it("opposing higher-timeframe alignment does not cast a one-sided MTF vote", () => {
    const h1 = bundle("H1", series(60, true));
    const h4 = bundle("H4", series(40, false, "XAUUSD", "H4"));
    const mtf = assessMifMultiTimeframeRelationships({
      providerSymbol: "XAUUSD",
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      sources: [
        { timeframe: "H4", providerSymbol: "XAUUSD", regime: h4.regime, tipCandleState: "CLOSED", qualityStatus: h4.integrity.status },
        { timeframe: "H1", providerSymbol: "XAUUSD", regime: h1.regime, tipCandleState: "CLOSED", qualityStatus: h1.integrity.status },
      ],
    });
    const assessment = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1, h4],
      mtfRelationships: mtf,
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const mtfVote = assessment.confluence.families.find((family) => family.family === "MTF_ALIGNMENT");
    if (assessment.mtf.alignment !== "FULL_BULLISH_ALIGNMENT" && assessment.mtf.alignment !== "PARTIAL_BULLISH_ALIGNMENT"
      && assessment.mtf.alignment !== "FULL_BEARISH_ALIGNMENT" && assessment.mtf.alignment !== "PARTIAL_BEARISH_ALIGNMENT") {
      expect(mtfVote?.counted ?? false).toBe(false);
    }
    expect(assessment.primaryTimeframe).toBe("H1");
  });

  it("P13-F009/F019 UME preserves analytical direction and single-source limitation", () => {
    const assessment = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [bundle("H1", series(40, true))],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const evidence = adaptDeepTechnicalIntelligenceToEvidence(assessment);
    expect(evidence.timeframe).toBe("H1");
    expect(evidence.measurements.find((row) => row.id === "analyticalDirection")?.value)
      .toBe(assessment.analyticalDirection ?? assessment.overallTrendDirection);
    expect(evidence.measurements.find((row) => row.id === "originalAnalyticalDirection")?.value)
      .toBe(assessment.analyticalDirection ?? assessment.overallTrendDirection);
    if (assessment.confluence.singleSourceLimitation) {
      expect(evidence.measurements.find((row) => row.id === "singleSource")?.value).toBe(true);
    }
  });

  it("same immutable snapshot is invariant to timeframe request order", () => {
    const h1 = bundle("H1", series(40, true));
    const h4 = bundle("H4", series(20, true, "XAUUSD", "H4"));
    const first = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h4, h1],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    const second = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1, h4],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
    });
    expect(first.assessmentId).toBe(second.assessmentId);
    expect(first.confluence.directionalScore).toBe(second.confluence.directionalScore);
    expect(first.analyticalDirection).toBe(second.analyticalDirection);
  });

  it("historical DTI decision content matches an independent causal prefix", () => {
    const positive = JSON.parse(readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"));
    const candles = positive.candles as Array<{ openTimeSec: number; closeTimeSec: number }>;
    const k = 40;
    const tip = candles[k - 1]!;
    const cutoffSec = tip.closeTimeSec + 1;
    const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
    const pit = resolvePointInTimeFibCatalog({
      brokerServer: "fixture",
      catalogVersion: "fixture",
      ingestedAt: "2024-01-01T00:00:00.000Z",
      freshness: "COMPLETE",
      symbols: [{
        symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
        catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions,
      }],
    }, "XAUUSD", cutoffSec, "fixture");
    expect(pit.ok).toBe(true);
    if (!pit.ok) return;
    const schedule = {
      ...positive.openSchedule,
      expectedOpens: (positive.openSchedule.expectedOpens as number[]).filter((open) => open <= tip.openTimeSec),
      coverageEndSec: tip.closeTimeSec,
    };
    const run = (rows: unknown[]) => runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [],
        candles: rows,
        freshness: "HISTORICAL",
        openSchedule: schedule,
        revisionCutoffUtcSec: cutoffSec,
      }],
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      instrument: pit.instrument,
      fibCatalog: pit.catalog,
      expectedIntervalAuthority: {
        authorityId: "fixture",
        authorityVersion: "1",
        isExpectedOpen: () => "unknown",
        listExpectedOpensBetween: () => "unsupported",
      },
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const prefix = run(candles.slice(0, k));
    const clipped = run(candles);
    const decision = (result: typeof prefix) => ({
      direction: result.deepTechnicalIntelligence?.analyticalDirection ?? null,
      score: result.deepTechnicalIntelligence?.confluence.directionalScore ?? null,
      grade: result.deepTechnicalIntelligence?.confluence.grade ?? null,
      agreement: result.deepTechnicalIntelligence?.agreementState ?? null,
      coverage: result.deepTechnicalIntelligence?.confluence.coverage?.configuredCoverage ?? null,
      conclusion: result.deepTechnicalIntelligence?.directionalConclusion ?? null,
      identity: result.deepTechnicalIntelligence?.inputIdentity ?? null,
      harmonic: result.deepTechnicalIntelligence?.harmonicOutcome ?? null,
    });
    expect(prefix.deepTechnicalIntelligence).toBeTruthy();
    expect(decision(clipped)).toEqual(decision(prefix));
    expect(clipped.deepTechnicalIntelligence?.evaluationScope).toBe("HISTORICAL_AS_OF");
  });

  it("P13-F003 same OHLC with a changed material revision changes DTI identity", () => {
    const rows = series(40, true).map((row, index) => ({
      ...row,
      materialRevisionId: index + 1,
      availableAtUtcSec: row.closeTimeSec,
      materialRevisionAvailableAtUtcSec: row.closeTimeSec,
      revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
      openTimeUtc: row.openTimeSec,
    }));
    const revised = rows.map((row, index) => index === rows.length - 1
      ? { ...row, materialRevisionId: 99 }
      : row);
    const available = rows.map((row, index) => index === rows.length - 1
      ? { ...row, availableAtUtcSec: (row.closeTimeSec ?? 0) + 30, materialRevisionAvailableAtUtcSec: (row.closeTimeSec ?? 0) + 30 }
      : row);
    const content = rows.map((row, index) => index === rows.length - 1
      ? { ...row, close: row.close + 0.2, high: row.high + 0.2 }
      : row);
    const run = (candles: typeof rows) => runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [], candles, freshness: "HISTORICAL" }],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const base = run(rows);
    const revisionChanged = run(revised);
    const availabilityChanged = run(available);
    const contentChanged = run(content);
    expect(base.deepTechnicalIntelligence?.sourceObservationDigest).toBeTruthy();
    expect(revisionChanged.deepTechnicalIntelligence?.assessmentId).not.toBe(base.deepTechnicalIntelligence?.assessmentId);
    expect(availabilityChanged.deepTechnicalIntelligence?.assessmentId).not.toBe(base.deepTechnicalIntelligence?.assessmentId);
    expect(contentChanged.deepTechnicalIntelligence?.assessmentId).not.toBe(base.deepTechnicalIntelligence?.assessmentId);
    expect(revisionChanged.deepTechnicalIntelligence?.sourceObservationDigest)
      .not.toBe(base.deepTechnicalIntelligence?.sourceObservationDigest);
    const again = run(rows);
    expect(again.deepTechnicalIntelligence?.assessmentId).toBe(base.deepTechnicalIntelligence?.assessmentId);
  });

  it("P13-F027 live wall-clock changes do not change analytical identity when source observations stay the same", () => {
    const h1 = bundle("H1", series(48, true));
    const first = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1],
      assessmentTimestamp: "2026-12-26T12:15:20.002Z",
      evaluationScope: "LIVE",
    });
    const second = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1],
      assessmentTimestamp: "2026-12-26T12:15:35.270Z",
      evaluationScope: "LIVE",
    });
    expect(first.sourceObservationDigest).toBe(second.sourceObservationDigest);
    expect(first.assessmentId).toBe(second.assessmentId);
    expect(first.analyticalDirection).toBe(second.analyticalDirection);
    expect(first.confluence.directionalScore).toBe(second.confluence.directionalScore);
    const liveShift = (suffix: string, cutoff: number, at: string) => assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...h1,
        fibonacci: {
          status: "BLOCKED",
          evidence: {
            levelSetId: null,
            impulseId: null,
            sourceDigest: `as-of-shifted-${suffix}`,
            graphIdentity: "graph-stable",
            cutoff,
            assessmentId: `fib-${suffix}`,
          },
        } as never,
        harmonic: {
          status: "BLOCKED",
          detections: [],
          evidence: {
            cutoff,
            assessmentId: `har-${suffix}`,
            graphIdentity: "graph-stable",
            geometryId: null,
          },
        } as never,
        chartPatterns: {
          status: "WARNING",
          causalAuthority: {
            assessmentId: `patauth-${suffix}`,
            cutoff,
            eligible: false,
            graphIdentity: "graph-stable",
            usableUtc: null,
            detections: [],
          },
        } as never,
        unified: {
          assessmentId: `uca-${suffix}`,
          inputIdentity: `unified-${suffix}`,
          status: "BLOCKED",
          authority: {
            cutoffUtcSec: cutoff,
            graphIdentity: "graph-stable",
            qualityInputIdentity: "quality-stable",
            usableUtc: null,
            fibonacciImpulseId: null,
            patternAuthorityId: `patauth-${suffix}`,
            fibonacciEvidenceId: `fib-${suffix}`,
          },
        } as never,
      }],
      assessmentTimestamp: at,
      evaluationScope: "LIVE",
    });
    const shifted = liveShift("a", 1_798_287_320, "2026-12-26T12:16:01.000Z");
    const shiftedAgain = liveShift("b", 1_798_287_399, "2026-12-26T12:16:40.000Z");
    expect(shifted.assessmentId).toBe(shiftedAgain.assessmentId);
    const revisedLevels = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...h1,
        fibonacci: {
          status: "VALID",
          evidence: {
            levelSetId: "levels-revised",
            impulseId: "impulse-revised",
            sourceDigest: "as-of-shifted-a",
            graphIdentity: "graph-stable",
          },
        } as never,
      }],
      assessmentTimestamp: "2026-12-26T12:16:01.000Z",
      evaluationScope: "LIVE",
    });
    expect(revisedLevels.assessmentId).not.toBe(shifted.assessmentId);
    const liveRows = series(48, true);
    const runLive = (assessmentTimestamp: string) => runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [], candles: liveRows, freshness: "FRESH" }],
      assessmentTimestamp,
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const earlier = runLive("2026-12-26T12:16:01.000Z");
    const later = runLive("2026-12-26T12:16:40.000Z");
    expect(earlier.deepTechnicalIntelligence).toBeTruthy();
    expect(later.deepTechnicalIntelligence?.evaluationScope).toBe("LIVE");
    expect(earlier.deepTechnicalIntelligence?.sourceObservationDigest).toBe(later.deepTechnicalIntelligence?.sourceObservationDigest);
    expect(earlier.deepTechnicalIntelligence?.assessmentId).toBe(later.deepTechnicalIntelligence?.assessmentId);
    expect(earlier.deepTechnicalIntelligence?.analyticalDirection).toBe(later.deepTechnicalIntelligence?.analyticalDirection);
    expect(earlier.deepTechnicalIntelligence?.confluence.directionalScore).toBe(later.deepTechnicalIntelligence?.confluence.directionalScore);
  });

  it("P13-F027 historical identity ignores volatile upstream request labels and still binds material changes", () => {
    const h1 = bundle("H1", series(48, true));
    const cutoff = "2026-12-24T15:00:00.000Z";
    const historicalShift = (suffix: string, graphIdentity: string, detectionIdentity: string | null) => assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        ...h1,
        fibonacci: {
          status: "BLOCKED",
          evidence: {
            levelSetId: null,
            impulseId: null,
            sourceDigest: `historical-request-${suffix}`,
            graphIdentity,
            cutoff: 1_798_124_400,
            assessmentId: `fib-${suffix}`,
          },
        } as never,
        harmonic: {
          status: "BLOCKED",
          detections: [],
          evidence: {
            cutoff: 1_798_124_400,
            assessmentId: `har-${suffix}`,
            graphIdentity,
            geometryId: null,
          },
        } as never,
        chartPatterns: {
          status: "WARNING",
          causalAuthority: {
            assessmentId: `patauth-${suffix}`,
            cutoff: 1_798_124_400,
            eligible: false,
            graphIdentity,
            usableUtc: null,
            detections: detectionIdentity ? [{
              detectionIdentity,
              patternType: "DOUBLE_TOP",
              lifecycle: "CONFIRMED",
              direction: "BEARISH",
            }] : [],
          },
        } as never,
        unified: {
          assessmentId: `uca-${suffix}`,
          inputIdentity: `unified-${suffix}`,
          status: "BLOCKED",
          verified: true,
          eligible: false,
          authority: {
            cutoffUtcSec: 1_798_124_400,
            graphIdentity,
            qualityInputIdentity: "quality-stable",
            usableUtc: null,
            fibonacciImpulseId: null,
            patternAuthorityId: `patauth-${suffix}`,
            fibonacciEvidenceId: `fib-${suffix}`,
          },
        } as never,
      }],
      assessmentTimestamp: cutoff,
      evaluationScope: "HISTORICAL_AS_OF",
    });
    const first = historicalShift("a", "graph-stable", null);
    const second = historicalShift("b", "graph-stable", null);
    expect(first.evaluationScope).toBe("HISTORICAL_AS_OF");
    expect(first.sourceObservationDigest).toBe(second.sourceObservationDigest);
    expect(first.analyticalDirection).toBe(second.analyticalDirection);
    expect(first.confluence.directionalScore).toBe(second.confluence.directionalScore);
    expect(first.assessmentId).toBe(second.assessmentId);
    const revisedGraph = historicalShift("c", "graph-revised", null);
    expect(revisedGraph.assessmentId).not.toBe(first.assessmentId);
    const revisedDetection = historicalShift("d", "graph-stable", "detection-revised");
    expect(revisedDetection.assessmentId).not.toBe(first.assessmentId);
    const laterCutoff = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1],
      assessmentTimestamp: "2026-12-24T16:00:00.000Z",
      evaluationScope: "HISTORICAL_AS_OF",
    });
    const earlierCutoff = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1],
      assessmentTimestamp: cutoff,
      evaluationScope: "HISTORICAL_AS_OF",
    });
    expect(laterCutoff.assessmentId).not.toBe(earlierCutoff.assessmentId);
  });

  it("P13-F028 a single known MTF band cannot become a second independent vote", () => {
    const h1 = bundle("H1", series(60, true));
    const assessment = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [h1],
      assessmentTimestamp: "2024-01-03T10:00:01.000Z",
      mtfRelationships: {
        status: "VALID",
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        assessmentId: "mtf:partial-one-band",
        inputIdentity: "mtf-input-partial-one-band",
        directional: {
          relation: "PARTIAL_ALIGNMENT",
          higherDirection: "UNKNOWN",
          intermediateDirection: "UP",
          lowerDirection: "UNKNOWN",
          opposingTimeframes: [],
          explanation: "only one band has known direction (UP)",
        },
        higherSummary: { timeframesPresent: ["H4"], timeframesMissing: [], consensusStructure: "UNKNOWN" },
        intermediateSummary: { timeframesPresent: ["H1"], timeframesMissing: [], consensusStructure: "BULLISH" },
        lowerSummary: { timeframesPresent: ["M15"], timeframesMissing: [], consensusStructure: "UNKNOWN" },
        conflicts: { disagreeingTimeframes: [] },
      } as never,
    });
    const mtfVote = assessment.confluence.families.find((family) => family.family === "MTF_ALIGNMENT");
    expect(assessment.mtf.alignment).toBe("PARTIAL_BULLISH_ALIGNMENT");
    expect(mtfVote?.counted).toBe(false);
    expect(assessment.confluence.coverage?.independentDependencyGroupCount ?? 0).toBeLessThanOrEqual(1);
    expect(assessment.evidenceQuality).not.toBe("HIGH");
    if ((assessment.confluence.coverage?.countedFamilyCount ?? 0) === 1) {
      expect(assessment.confluence.singleSourceLimitation).toBe(true);
      expect(assessment.withholdingReasons).toContain("SINGLE_INDEPENDENT_SOURCE");
    }
  });
});
