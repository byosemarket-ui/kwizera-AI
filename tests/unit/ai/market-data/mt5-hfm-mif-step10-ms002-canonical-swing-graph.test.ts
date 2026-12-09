/**
 * Step 10 / MS-002 — Canonical HFM Market Structure Swing Graph.
 * Full uncapped internal swings; S/R + Liquidity reuse; fail-closed validation.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";
import * as swingsMod from "../../../../ai/forex-structure/swings.js";
import { detectSwings, mergeStructureParams } from "../../../../ai/forex-structure/index";
import * as srMod from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/assess-support-resistance.js";
import * as lrMod from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  assessMifSupportResistance,
  baseCanonicalCandle,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts";
import {
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph-contracts";
import {
  validateCanonicalSwingGraphForConsumer,
  type MifMarketStructureSwingGraph,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph";
import { mifCandlesToStructureCandles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/adapter/mif-to-structure-candle";

const T0 = 1_700_000_000;
const STEP = 3600;
const TS = "2024-01-01T00:00:00.000Z";

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
  symbol = "XAUUSD",
  timeframe = "H1",
): MifCanonicalCandle {
  const openTimeSec = T0 + index * STEP;
  const mid = (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: symbol,
    timeframe,
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open: mid,
    high,
    low,
    close: close ?? mid,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "UTC",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + STEP) * 1000).toISOString(),
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    timestampNormalizationStatus: "NORMALIZED",
    brokerUtcOffsetSec: 0,
    openTimeUtc: openTimeSec,
    availableAtUtcSec: openTimeSec + STEP,
  });
}

/** Zigzag series that yields many confirmed swings (L=2,R=2). */
function zigzagSeries(n = 220): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const wave = Math.floor(i / 5);
    const phase = i % 5;
    const base = 2000 + wave * 4;
    let high: number;
    let low: number;
    if (phase === 0) {
      high = base + 1;
      low = base - 3;
    } else if (phase === 1) {
      high = base + 2;
      low = base - 2;
    } else if (phase === 2) {
      // pivot extreme
      high = base + (wave % 2 === 0 ? 8 : 2);
      low = base - (wave % 2 === 0 ? 2 : 8);
    } else if (phase === 3) {
      high = base + 2;
      low = base - 2;
    } else {
      high = base + 1;
      low = base - 3;
    }
    const close = (high + low) / 2;
    out.push(candle(i, high, low, close));
  }
  return out;
}

function upTrendSeries(n = 60): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 2000 + i * 0.9;
    const bump = i % 5 === 2 ? 3.5 : i % 5 === 4 ? -1.5 : 0;
    const close = base + bump;
    out.push(candle(i, close + 1.2, close - 1.2, close));
  }
  return out;
}

function integrityWithStatus(
  series: MifCanonicalCandle[],
  status: MifStep1DataIntegrityAssessment["status"],
): MifStep1DataIntegrityAssessment {
  const base = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: TS,
  });
  return { ...base, status };
}

function quality(series: MifCanonicalCandle[], status: MifStep1DataIntegrityAssessment["status"] = "VALID") {
  return {
    kind: "step1-data-integrity" as const,
    assessment: integrityWithStatus(series, status),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Step10 MS-002 — canonical swing graph production", () => {
  it("produces graph from the same uncapped internal swing set used by MS", () => {
    const series = zigzagSeries(220);
    const params = mergeStructureParams();
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(adapted.ok).toBe(true);
    const uncapped = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
      { skipMaxSwingsCap: true },
    );
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const graph = ms.canonicalSwingGraph!;
    expect(graph.contractId).toBe(MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID);
    expect(graph.contractVersion).toBe(MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION);
    expect(graph.swings.length).toBe(uncapped.length);
    expect(graph.swings.map((s) => s.swingId)).toEqual(uncapped.map((s) => s.id));
    expect(ms.swings.length).toBeLessThanOrEqual(params.maxSwings);
    expect(ms.swings.length).toBeLessThanOrEqual(40);
    expect(ms.contractVersion).toBe(MIF_MARKET_STRUCTURE_CONTRACT_VERSION);
  });

  it("graph identity is deterministic across identical inputs", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const a = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const b = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: "2099-01-01T00:00:00.000Z",
    });
    expect(a.canonicalSwingGraph?.graphIdentity).toBe(b.canonicalSwingGraph?.graphIdentity);
    expect(a.canonicalSwingGraph?.inputIdentity).toBe(b.canonicalSwingGraph?.inputIdentity);
    // Assessment inputIdentity may differ from graph inputIdentity (includes published swingIds/events/bias).
    expect(a.canonicalSwingGraph?.inputIdentity).not.toBe(a.inputIdentity);
  });

  it("null classification remains legitimate on first same-kind confirmed swing", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const graph = ms.canonicalSwingGraph!;
    const confirmed = graph.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.some((s) => s.classification === null)).toBe(true);
  });

  it("preserves confirmed vs provisional eligibility on graph swings", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const graph = ms.canonicalSwingGraph!;
    for (const s of graph.swings) {
      if (s.status === "CONFIRMED") {
        expect(typeof s.confirmedAtIndex).toBe("number");
        expect(typeof s.confirmedAtOpenTimeSec).toBe("number");
      } else {
        expect(s.confirmedAtIndex).toBeNull();
        expect(s.confirmedAtOpenTimeSec).toBeNull();
      }
    }
  });

  it("old serialized assessments without canonicalSwingGraph remain readable", () => {
    const series = upTrendSeries(60);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const legacy = { ...ms };
    delete (legacy as { canonicalSwingGraph?: unknown }).canonicalSwingGraph;
    expect(legacy.swings).toBeDefined();
    expect(legacy.events).toBeDefined();
    expect(legacy.assessmentId).toBeTruthy();
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      marketStructure: legacy,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    expect(sr.status).toBe("BLOCKED");
    expect(sr.diagnosticsSummary).toContain("CANONICAL_GRAPH_REQUIRED");
  });
});

describe("Step10 MS-002 — S/R and Liquidity canonical reuse", () => {
  it("S/R reuses canonical graph without silent analytical fallback", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    // Trusted semantic graph verification may invoke detectSwings; analytical fallback must not.
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(sr.derivationMode).not.toBe("RECOMPUTED_FALLBACK");
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    expect(sr.canonicalGraphRef?.graphIdentity).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(sr.canonicalGraphRef?.assessmentId).toBe(ms.assessmentId);
    expect(["VALID", "WARNING", "INSUFFICIENT_DATA"]).toContain(sr.status);
  });

  it("Liquidity reuses canonical graph without silent analytical fallback", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    // Trusted semantic graph verification may invoke detectSwings; analytical fallback must not.
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.derivationMode).not.toBe("RECOMPUTED_FALLBACK");
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
    expect(lr.canonicalGraphRef?.graphIdentity).toBe(ms.canonicalSwingGraph!.graphIdentity);
  });

  it("standalone S/R without graph reports RECOMPUTED_FALLBACK", () => {
    const series = upTrendSeries(80);
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(sr.derivationMode).toBe("RECOMPUTED_FALLBACK");
    expect(sr.canonicalGraphRef).toBeNull();
  });

  it("standalone Liquidity without graph reports RECOMPUTED_FALLBACK", () => {
    const series = upTrendSeries(80);
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(lr.derivationMode).toBe("RECOMPUTED_FALLBACK");
    expect(lr.canonicalGraphRef).toBeNull();
  });

  it("invalid graph does not trigger silent fallback", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const bad = {
      ...ms,
      canonicalSwingGraph: {
        ...ms.canonicalSwingGraph!,
        providerSymbol: "EURUSD",
      },
    };
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: bad,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: bad,
      assessmentTimestamp: TS,
    });
    expect(spy).not.toHaveBeenCalled();
    expect(sr.status).toBe("BLOCKED");
    expect(lr.status).toBe("BLOCKED");
    expect(sr.diagnosticsSummary).toContain("CANONICAL_GRAPH_SYMBOL_MISMATCH");
    expect(lr.diagnosticsSummary).toContain("CANONICAL_GRAPH_SYMBOL_MISMATCH");
  });

  it(">40 internal swings preserve full graph and published cap; S/R uses full set", () => {
    const series = zigzagSeries(220);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    expect(ms.canonicalSwingGraph!.swings.length).toBeGreaterThan(40);
    expect(ms.swings.length).toBeLessThanOrEqual(40);
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    // Semantic verification may call detectSwings once per consumer; no analytical fallback.
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(sr.derivationMode).not.toBe("RECOMPUTED_FALLBACK");
    expect(lr.derivationMode).not.toBe("RECOMPUTED_FALLBACK");
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    // Liquidity refs come only from confirmed graph swings (may exceed publish cap).
    const confirmedGraph = ms.canonicalSwingGraph!.swings.filter((s) => s.status === "CONFIRMED");
    if (lr.status !== "INSUFFICIENT_DATA") {
      expect(lr.references.length).toBe(confirmedGraph.length);
    }
  });
});

describe("Step10 MS-002 — graph validation mismatches", () => {
  function baseGraph(series: MifCanonicalCandle[]): {
    ms: ReturnType<typeof assessMifMarketStructure>;
    graph: MifMarketStructureSwingGraph;
    params: ReturnType<typeof mergeStructureParams>;
    q: ReturnType<typeof quality>;
  } {
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    return {
      ms,
      graph: ms.canonicalSwingGraph!,
      params: mergeStructureParams(),
      q,
    };
  }

  it("accepts matching graph identity", () => {
    const series = upTrendSeries(80);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects provider mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph: { ...graph, providerId: "NOT_HFM" as typeof graph.providerId },
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("CANONICAL_GRAPH_PROVIDER_MISMATCH");
  });

  it("rejects symbol mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("CANONICAL_GRAPH_SYMBOL_MISMATCH");
  });

  it("rejects timeframe mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol: "XAUUSD",
      timeframe: "H4",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("CANONICAL_GRAPH_TIMEFRAME_MISMATCH");
  });

  it("rejects input identity mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph: { ...graph, inputIdentity: "deadbeef".repeat(8) },
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("CANONICAL_GRAPH_INPUT_IDENTITY_MISMATCH");
  });

  it("rejects causal rule / version mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const badRule = validateCanonicalSwingGraphForConsumer({
      graph: {
        ...graph,
        causalRuleId: "legacy-rule" as typeof MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
      },
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(badRule.ok).toBe(false);
    if (!badRule.ok) expect(badRule.reason).toBe("CANONICAL_GRAPH_CAUSAL_RULE_MISMATCH");

    const badVer = validateCanonicalSwingGraphForConsumer({
      graph: {
        ...graph,
        contractVersion: "9.9.9" as typeof graph.contractVersion,
      },
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(badVer.ok).toBe(false);
    if (!badVer.ok) expect(badVer.reason).toBe("CANONICAL_GRAPH_CONTRACT_VERSION_MISMATCH");
  });

  it("rejects parameter fingerprint mismatch", () => {
    const series = upTrendSeries(60);
    const { graph, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: mergeStructureParams({ swingLeft: 5 }),
      qualityInputIdentity: q.assessment.inputIdentity,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("CANONICAL_GRAPH_PARAMS_FINGERPRINT_MISMATCH");
  });

  it("rejects quality-ineligible graph", () => {
    const series = upTrendSeries(60);
    const { graph, params, q } = baseGraph(series);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const result = validateCanonicalSwingGraphForConsumer({
      graph: {
        ...graph,
        qualityRef: { ...graph.qualityRef, status: "DEGRADED" },
      },
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: series,
      structureParams: params,
      qualityInputIdentity: q.assessment.inputIdentity,
      requireQualityEligible: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("CANONICAL_GRAPH_QUALITY_INELIGIBLE");
  });
});

describe("Step10 MS-002 — production orchestrators", () => {
  it("run-pipeline propagates one MS graph into S/R and Liquidity as CANONICAL_GRAPH", () => {
    const series = upTrendSeries(80);
    const bars: HfmHistoricalBar[] = series.map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: 1,
      realVolume: null,
      spread: 2,
      validationStatus: "ok",
      provenance: "native",
    })) as HfmHistoricalBar[];

    const srSpy = vi.spyOn(srMod, "assessMifSupportResistance");
    const lrSpy = vi.spyOn(lrMod, "assessMifLiquidityReference");

    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars,
          candles: series,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: series[series.length - 1]!.openTimeSec,
        }],
        assessmentTimestamp: TS,
      },
      { skipProbability: true, skipRanking: true },
    );

    expect(result.contextSummary?.hasMarketStructure).toBe(true);
    expect(result.contextSummary?.hasSupportResistance).toBe(true);
    expect(result.contextSummary?.hasLiquidityReference).toBe(true);
    expect(srSpy).toHaveBeenCalled();
    expect(lrSpy).toHaveBeenCalled();
    const srArg = srSpy.mock.calls[0]![0];
    const lrArg = lrSpy.mock.calls[0]![0];
    expect(srArg.requireCanonicalGraph).toBe(true);
    expect(lrArg.requireCanonicalGraph).toBe(true);
    expect(srArg.marketStructure?.canonicalSwingGraph).toBeTruthy();
    expect(lrArg.marketStructure?.canonicalSwingGraph).toBeTruthy();
    expect(srArg.marketStructure?.assessmentId).toBe(lrArg.marketStructure?.assessmentId);
    const srOut = srSpy.mock.results[0]!.value;
    const lrOut = lrSpy.mock.results[0]!.value;
    expect(srOut.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lrOut.derivationMode).toBe("CANONICAL_GRAPH");
    expect(srOut.canonicalGraphRef?.graphIdentity).toBe(
      srArg.marketStructure!.canonicalSwingGraph!.graphIdentity,
    );
    expect(lrOut.canonicalGraphRef?.graphIdentity).toBe(
      lrArg.marketStructure!.canonicalSwingGraph!.graphIdentity,
    );
  });

  it("DTI technical-bundle call pattern uses requireCanonicalGraph (source contract)", async () => {
    // Static source assertion — DTI path mirrors assessor production contract.
    const fs = await import("node:fs");
    const path = await import("node:path");
    const apiPath = path.resolve(
      process.cwd(),
      "dev/server/mt5-hfm-mif-api.ts",
    );
    const src = fs.readFileSync(apiPath, "utf8");
    // Ensure both S/R and Liquidity DTI calls require the canonical graph.
    const srIdx = src.indexOf("assessMifSupportResistance({");
    const lrIdx = src.indexOf("assessMifLiquidityReference({");
    expect(srIdx).toBeGreaterThan(-1);
    expect(lrIdx).toBeGreaterThan(-1);
    const srBlock = src.slice(srIdx, srIdx + 280);
    const lrBlock = src.slice(lrIdx, lrIdx + 280);
    expect(srBlock).toContain("requireCanonicalGraph: true");
    expect(lrBlock).toContain("requireCanonicalGraph: true");
    expect(srBlock).toContain("marketStructure");
    expect(lrBlock).toContain("marketStructure");
  });

  it("production S/R/Liquidity paths stay on CANONICAL_GRAPH when graph present", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    // Trusted semantic verification may invoke detectSwings; silent RECOMPUTED_FALLBACK is forbidden.
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
    expect(sr.canonicalGraphRef?.graphIdentity).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(lr.canonicalGraphRef?.graphIdentity).toBe(ms.canonicalSwingGraph!.graphIdentity);
  });
});

describe("Step10 MS-002 — payload size observation", () => {
  it("serializes full graph when internal swings exceed 40", () => {
    const series = zigzagSeries(220);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.canonicalSwingGraph!.swings.length).toBeGreaterThan(40);
    const json = JSON.stringify(ms);
    const parsed = JSON.parse(json) as typeof ms;
    expect(parsed.canonicalSwingGraph?.swings.length).toBe(ms.canonicalSwingGraph!.swings.length);
    expect(parsed.swings.length).toBe(ms.swings.length);
    expect(parsed.swings.length).toBeLessThanOrEqual(40);
    // Soft observation — graph must not be dropped; size reported via expect below.
    expect(Buffer.byteLength(json, "utf8")).toBeGreaterThan(0);
  });
});

describe("Step10 MS-002 — OD S/R and Liquidity graph lineage measurements", () => {
  function familyMeas(
    refs: ReturnType<typeof buildProductionEvidenceRefs>,
    family: "SUPPORT_RESISTANCE" | "LIQUIDITY_REFERENCE" | "MARKET_STRUCTURE",
  ) {
    const rows = refs.filter((r) => r.family === family && r.presence === "PRESENT");
    const m = new Map<string, unknown>();
    for (const r of rows) {
      for (const x of r.measurements ?? []) m.set(x.id, x.value);
    }
    return { rows, m };
  }

  it("exposes derivationMode + matching graph identities for dedicated S/R and Liquidity", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    // Analytical primary under Phase 3+ authority; display primary remains descriptive.
    expect(sr.analyticalPrimaryBoundary ?? sr.primaryBoundary).toBeTruthy();
    expect(sr.displayPrimaryBoundary).toBeTruthy();
    expect(lr.primaryReference).toBeTruthy();

    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      supportResistance: sr,
      liquidityReference: lr,
      primaryCandles: series,
    });

    const msMeas = familyMeas(refs, "MARKET_STRUCTURE");
    const srMeas = familyMeas(refs, "SUPPORT_RESISTANCE");
    const lrMeas = familyMeas(refs, "LIQUIDITY_REFERENCE");

    expect(srMeas.m.get("derivationMode")).toBe("CANONICAL_GRAPH");
    expect(lrMeas.m.get("derivationMode")).toBe("CANONICAL_GRAPH");
    expect(srMeas.m.get("canonicalGraphIdentity")).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(lrMeas.m.get("canonicalGraphIdentity")).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(srMeas.m.get("sourceMarketStructureAssessmentId")).toBe(ms.assessmentId);
    expect(lrMeas.m.get("sourceMarketStructureAssessmentId")).toBe(ms.assessmentId);
    expect(srMeas.m.get("graphMatchesMarketStructure")).toBe(true);
    expect(lrMeas.m.get("graphMatchesMarketStructure")).toBe(true);
    expect(srMeas.m.get("assessmentMatchesMarketStructure")).toBe(true);
    expect(lrMeas.m.get("assessmentMatchesMarketStructure")).toBe(true);
    // Cross-family: MS OD identity equals consumer identities (reuse proof on wire).
    expect(msMeas.m.get("canonicalGraphIdentity")).toBe(srMeas.m.get("canonicalGraphIdentity"));
    expect(msMeas.m.get("canonicalGraphIdentity")).toBe(lrMeas.m.get("canonicalGraphIdentity"));
    expect(String(srMeas.rows[0]?.notes ?? "")).toContain("derivationMode=CANONICAL_GRAPH");
    expect(String(lrMeas.rows[0]?.notes ?? "")).toContain("derivationMode=CANONICAL_GRAPH");
  });

  it("marks RECOMPUTED_FALLBACK on OD when standalone S/R/Liquidity allowed", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    expect(sr.derivationMode).toBe("RECOMPUTED_FALLBACK");
    expect(lr.derivationMode).toBe("RECOMPUTED_FALLBACK");
    if (!sr.primaryBoundary || !lr.primaryReference) return;

    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: null,
      supportResistance: sr,
      liquidityReference: lr,
      primaryCandles: series,
    });
    const srMeas = familyMeas(refs, "SUPPORT_RESISTANCE");
    const lrMeas = familyMeas(refs, "LIQUIDITY_REFERENCE");
    expect(srMeas.m.get("derivationMode")).toBe("RECOMPUTED_FALLBACK");
    expect(lrMeas.m.get("derivationMode")).toBe("RECOMPUTED_FALLBACK");
    expect(srMeas.m.has("canonicalGraphIdentity")).toBe(false);
    expect(lrMeas.m.has("canonicalGraphIdentity")).toBe(false);
    expect(srMeas.m.has("graphMatchesMarketStructure")).toBe(false);
  });
});
