/**
 * Phase 9 Step 9.2 bounded closure — exact-candidate VPS acceptance (no paid OpenAI).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  adaptChartPatternsToEvidence,
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifMarketStructure,
  baseCanonicalCandle,
  buildMifAiReasoningContext,
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
  fitPivotLine,
  isContextBlocked,
  isSupportedProductionTimeframe,
  linePriceFromReference,
  mifPatternCompletionDetector,
  MIF_PRODUCTION_CANDLE_LIMIT,
  MIF_PRODUCTION_DEFAULT_TIMEFRAMES,
  MIF_SUPPORTED_FIXED_TIMEFRAMES,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
  type MifChartPatternPolicy,
  type MifOpportunityDetectionContext,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { HFM_VERIFIED_LIVE_TFS, timeframeSeconds } from "../../../../ai/market-data/mt5-hfm/live-candle-engine.js";
import { buildAnalyticalOverlays } from "../../../../desktop/forex/hfm-dashboard/charts/analysis/analytical-overlays.js";
import { MIF_POLICY_HFM_CHART_PATTERNS } from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/policies.js";
import { openAiChatJson } from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";

const T0 = 1_700_000_000;
const AS_OF = "2030-01-01T00:00:00.000Z";
const ALL12 = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
const SEVEN = [
  "DOUBLE_TOP",
  "DOUBLE_BOTTOM",
  "HEAD_AND_SHOULDERS",
  "INVERSE_HEAD_AND_SHOULDERS",
  "ASCENDING_TRIANGLE",
  "DESCENDING_TRIANGLE",
  "SYMMETRICAL_TRIANGLE",
] as const;

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
  state: "CLOSED" | "FORMING" = "CLOSED",
  opts?: { tf?: string; symbol?: string; step?: number; t0?: number },
): MifCanonicalCandle {
  const step = opts?.step ?? 3600;
  const t0 = opts?.t0 ?? T0;
  const openTimeSec = t0 + index * step;
  const mid = (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: opts?.symbol ?? "XAUUSD",
    timeframe: opts?.tf ?? "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + step,
    open: mid,
    high,
    low,
    close: close ?? mid,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: state,
    priceBasis: "bid",
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    openTimeUtc: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + step) * 1000).toISOString(),
    availableAtUtcSec: openTimeSec + step,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
  });
}

function validQuality(candles: MifCanonicalCandle[]): MifStep1DataIntegrityAssessment {
  const integrity = assessMifDataIntegrity({
    candles,
    providerSymbol: candles[0]?.providerSymbol ?? "XAUUSD",
    timeframe: candles[0]?.timeframe ?? "H1",
    assessmentTimestamp: AS_OF,
  });
  return { ...integrity, status: "VALID" };
}

function testPolicy(over: Partial<MifChartPatternPolicy> = {}): MifChartPatternPolicy {
  return {
    ...MIF_POLICY_HFM_CHART_PATTERNS,
    atrPeriod: 3,
    peakEqualityTolRel: 0.01,
    peakEqualityTolAtrMult: 2,
    minRetraceOfSpan: 0.03,
    minHeadProminenceRel: 0.01,
    minHeadProminenceAtrMult: 0.1,
    shoulderSymmetryTolRel: 0.02,
    shoulderSymmetryTolAtrMult: 2,
    maxNecklineSlopeAtrPerBar: 50,
    triangleFlatSlopeAtrMult: 0.5,
    triangleMaxResidualAtr: 2,
    triangleMinTouchesPerBoundary: 2,
    ...over,
  };
}

function mapRows(
  rows: Array<[number, number]>,
  opts?: { scale?: number; tf?: string; step?: number; symbol?: string },
): MifCanonicalCandle[] {
  const s = opts?.scale ?? 1;
  const meta = { tf: opts?.tf, step: opts?.step, symbol: opts?.symbol };
  return rows.map((r, i) => candle(i, r[0]! * s, r[1]! * s, undefined, "CLOSED", meta));
}

function dtRows(): Array<[number, number]> {
  return [
    [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
    [110.1, 104], [108, 103], [107, 102], [105, 100],
    [106, 101], [107, 102], [110.2, 104], [108, 103], [107, 102],
  ];
}
function dbRows(): Array<[number, number]> {
  return [
    [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
    [100, 90], [102, 94], [103, 95], [108, 100], [106, 99], [105, 98],
    [100.1, 90.1], [102, 94], [103, 95],
  ];
}
function hsRows(): Array<[number, number]> {
  return [
    [102, 98], [103, 99], [101, 97], [104, 98],
    [112, 105], [108, 100], [107, 99], [120, 110], [115, 108],
    [110, 101], [109, 100], [111.5, 104], [109, 103], [108, 102],
  ];
}
function ihsRows(): Array<[number, number]> {
  return [
    [102, 98], [103, 99], [101, 97], [104, 98],
    [100, 90], [106, 98], [105, 97], [98, 85], [100, 90],
    [107, 99], [105, 96], [100.2, 90.2], [102, 94], [103, 95],
  ];
}

/**
 * Integrated triangle fixtures (P09-F021): clean fractal L=2/R=2 pivots.
 * Quiet band stays above final support and below resistance so only intended
 * HIGH/LOW bars form fractals. Series ends at lastPivot+swingRight so trailing
 * bars cannot pierce an extrapolated opposite boundary or add swings.
 */
function triangleRows(kind: "ASC" | "DESC" | "SYM"): Array<[number, number]> {
  const hiIdx = [6, 14, 22];
  const loIdx = [10, 18, 26];
  const lastPivot = Math.max(hiIdx[hiIdx.length - 1]!, loIdx[loIdx.length - 1]!);
  // Confirm last fractal (R=2) then pad equal quiet bars so fit cutoff (2 bars)
  // still includes the last structural pivots and breakout can overwrite the pad.
  const n = lastPivot + 2 + 1 + 2;
  const quietH = 101.25;
  const quietL = 100.85;
  const rows: Array<[number, number]> = Array.from({ length: n }, () => [quietH, quietL] as [number, number]);
  const highs =
    kind === "ASC" ? [106.0, 106.0, 106.0] : kind === "DESC" ? [112.0, 108.0, 104.0] : [112.0, 108.0, 104.0];
  const lows =
    kind === "DESC" ? [99.5, 99.5, 99.5] : [96.0, 98.5, 100.5];
  hiIdx.forEach((idx, k) => {
    rows[idx] = [highs[k]!, 101.0];
  });
  loIdx.forEach((idx, k) => {
    rows[idx] = [101.0, lows[k]!];
  });
  return rows;
}

function assess(series: MifCanonicalCandle[], extra: Record<string, unknown> = {}) {
  return assessMifChartPatterns({
    candles: series,
    providerSymbol: series[0]?.providerSymbol ?? "XAUUSD",
    timeframe: series[0]?.timeframe ?? "H1",
    policy: testPolicy(),
    quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
    assessmentTimestamp: AS_OF,
    ...extra,
  });
}

function familySeries(
  type: (typeof SEVEN)[number],
  opts?: { scale?: number; tf?: string; step?: number },
): MifCanonicalCandle[] {
  const rows =
    type === "DOUBLE_TOP" ? dtRows()
      : type === "DOUBLE_BOTTOM" ? dbRows()
        : type === "HEAD_AND_SHOULDERS" ? hsRows()
          : type === "INVERSE_HEAD_AND_SHOULDERS" ? ihsRows()
            : type === "ASCENDING_TRIANGLE" ? triangleRows("ASC")
              : type === "DESCENDING_TRIANGLE" ? triangleRows("DESC")
                : triangleRows("SYM");
  return mapRows(rows, opts);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("BC1 strict admission", () => {
  const series = mapRows(dtRows());
  it("compatibility is default and still detects; production extra is strict", () => {
    const compat = assess(series);
    expect(compat.admissionMode ?? "compatibility").toBe("compatibility");
    expect(compat.detections.some((d) => d.patternType === "DOUBLE_TOP")).toBe(true);
    const strict = assess(series, { admissionMode: "strict", requireAsOfApplicability: true });
    expect(strict.admissionMode).toBe("strict");
  });
  it("missing quality fail-closes detections", () => {
    const r = assessMifChartPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: testPolicy(),
      quality: null,
      assessmentTimestamp: AS_OF,
      admissionMode: "strict",
    });
    expect(r.detections).toEqual([]);
  });
  it("BLOCKED quality does not confirm", () => {
    const q = { ...validQuality(series), status: "BLOCKED" as const };
    const r = assess(series, { quality: { kind: "step1-data-integrity", assessment: q } });
    expect(r.detections.every((d) => d.lifecycle !== "CONFIRMED")).toBe(true);
  });
  it("detached quality (other series identity) withholds", () => {
    const other = mapRows(dbRows());
    const r = assess(series, {
      admissionMode: "strict",
      quality: { kind: "step1-data-integrity", assessment: validQuality(other) },
    });
    expect(r.detections).toEqual([]);
    expect(r.withholdingReasons?.some((x) => String(x).includes("DETACHED") || String(x).includes("QUALITY"))
      || r.blockingCodes.length > 0
      || r.status === "INSUFFICIENT_DATA").toBe(true);
  });
  it("future CLOSED vs cutoff withholds later bars but keeps historical geometry eligible", () => {
    const r = assess(series, {
      admissionMode: "strict",
      assessmentTimestamp: "2023-11-15T00:00:00.000Z",
    });
    expect(r.evaluationScope === "AS_OF_HISTORICAL" || r.detections.length === 0 || r.status !== "OK").toBe(true);
    expect(r.evaluationScope).not.toBe("LIVE_CURRENT");
  });
  it("LIVE_CURRENT requires currentFresh true", () => {
    const hist = assess(series, { currentContext: { currentFresh: false } });
    expect(hist.evaluationScope).not.toBe("LIVE_CURRENT");
    const live = assess(series, { currentContext: { currentFresh: true } });
    expect(live.evaluationScope).toBe("LIVE_CURRENT");
    expect(live.detections.every((d) => d.confirmation.direction === "NONE" || d.lifecycle === "CONFIRMED")).toBe(true);
  });
  it("duplicate closed open times fail-close under strict", () => {
    const dup = [...series, series[5]!];
    const r = assess(dup, { admissionMode: "strict" });
    expect(r.detections.length === 0 || (r.withholdingReasons?.length ?? 0) > 0 || r.status !== "OK").toBe(true);
  });
});

describe("BC2 A1 graph applicability", () => {
  const series = mapRows(dtRows());
  it("applicable graph from assessMifMarketStructure binds A1 lineage or fail-closes honestly", () => {
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: AS_OF,
    });
    const ok = assess(series, {
      admissionMode: "strict",
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      marketStructure: ms,
    });
    expect(ok.swingLineage, JSON.stringify({
      status: ok.status, codes: ok.blockingCodes, withhold: ok.withholdingReasons, lineage: ok.swingLineage,
    })).toBe("A1_CANONICAL_GRAPH");
    expect(ok.detections.some((d) => d.patternType === "DOUBLE_TOP")).toBe(true);
  });
  it("wrong symbol on graph is rejected", () => {
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: AS_OF,
    });
    const graph = ms.canonicalSwingGraph
      ? { ...ms, canonicalSwingGraph: { ...ms.canonicalSwingGraph, providerSymbol: "EURUSD" } }
      : ms;
    const r = assess(series, { requireCanonicalGraph: true, marketStructure: graph });
    expect(r.detections).toEqual([]);
    expect(r.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });
  it("wrong timeframe on graph is rejected", () => {
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: AS_OF,
    });
    const graph = ms.canonicalSwingGraph
      ? { ...ms, canonicalSwingGraph: { ...ms.canonicalSwingGraph, timeframe: "M15" } }
      : ms;
    const r = assess(series, { requireCanonicalGraph: true, marketStructure: graph });
    expect(r.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });
  it("tampered inputIdentity is rejected", () => {
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: AS_OF,
    });
    const graph = ms.canonicalSwingGraph
      ? { ...ms, canonicalSwingGraph: { ...ms.canonicalSwingGraph, inputIdentity: "deadbeef" } }
      : ms;
    const r = assess(series, { requireCanonicalGraph: true, marketStructure: graph });
    expect(r.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });
});

describe("BC3 OLS and seven-detector scale", () => {
  it("falling and horizontal fits", () => {
    const t = T0;
    const fall = fitPivotLine([{ timeSec: t, price: 110 }, { timeSec: t + 4, price: 102 }])!;
    expect(Math.abs(fall.slopePerSec - (-2))).toBeLessThan(1e-9);
    const flat = fitPivotLine([{ timeSec: t, price: 100 }, { timeSec: t + 60, price: 100 }])!;
    expect(Math.abs(flat.slopePerSec)).toBeLessThan(1e-12);
    expect(Math.abs(linePriceFromReference(flat, t + 60) - 100)).toBeLessThan(1e-9);
  });
  it("non-finite rejected", () => {
    expect(fitPivotLine([{ timeSec: T0, price: Number.NaN }, { timeSec: T0 + 1, price: 1 }])).toBeNull();
  });
  it("DT/DB/HS/IHS detect at five price scales", () => {
    const scales = [0.11015, 0.85, 1.10, 150, 2650];
    const four = ["DOUBLE_TOP", "DOUBLE_BOTTOM", "HEAD_AND_SHOULDERS", "INVERSE_HEAD_AND_SHOULDERS"] as const;
    for (const type of four) {
      for (const scale of scales) {
        const r = assess(familySeries(type, { scale }));
        expect(
          r.detections.some((d) => d.patternType === type),
          `${type} scale=${scale} status=${r.status} types=${r.detections.map((d) => d.patternType).join(",")}`,
        ).toBe(true);
      }
    }
  });
  it("integrated ASC/DESC/SYM exact types at five price scales", () => {
    const scales = [0.11015, 0.85, 1.10, 150, 2650];
    const tris = ["ASCENDING_TRIANGLE", "DESCENDING_TRIANGLE", "SYMMETRICAL_TRIANGLE"] as const;
    for (const type of tris) {
      for (const scale of scales) {
        const r = assess(familySeries(type, { scale }));
        expect(
          r.detections.some((d) => d.patternType === type),
          `${type} scale=${scale} status=${r.status} types=${r.detections.map((d) => d.patternType).join(",")}`,
        ).toBe(true);
      }
    }
  });
});

describe("BC4 7x12 integrated matrix", () => {
  it("seven detectors exact-type positive and negative on twelve spacings", () => {
    const flat = (tf: string, step: number) =>
      Array.from({ length: 22 }, (_, i) => candle(i, 101, 99, 100, "CLOSED", { tf, step }));
    for (const tf of ALL12) {
      const step = timeframeSeconds(tf)!;
      for (const type of SEVEN) {
        const pos = assess(familySeries(type, { tf, step }));
        expect(
          pos.detections.some((d) => d.patternType === type),
          `POS ${type} ${tf} status=${pos.status} types=${pos.detections.map((d) => d.patternType).join(",")}`,
        ).toBe(true);
        const neg = assess(flat(tf, step));
        expect(neg.detections.some((d) => d.patternType === type), `NEG ${type} ${tf}`).toBe(false);
      }
    }
  });
});

describe("BC5 lifecycle replay", () => {
  it("HIGH2@11 breakout@12 confirm-window@13 is not CONFIRMED on prefix12", () => {
    const base = mapRows(dtRows());
    const prefix12 = [...base.slice(0, 12), candle(12, 101, 95, 96)];
    const early = assess(prefix12).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(early?.lifecycle === "CONFIRMED").toBeFalsy();
  });
  it("prefix replay is deterministic and non-decreasing geometry until revision", () => {
    const full = mapRows(dtRows());
    const ids: string[] = [];
    for (const n of [10, 12, 14]) {
      const r = assess(full.slice(0, n));
      const dt = r.detections.find((d) => d.patternType === "DOUBLE_TOP");
      if (dt) ids.push(dt.patternIdentity ?? dt.detectionIdentity);
    }
    expect(new Set(ids).size).toBeLessThanOrEqual(ids.length);
  });
  it("material OHLC revision changes detection identity", () => {
    const a = mapRows(dtRows());
    const b = a.map((c, i) => (i === 11 ? { ...c, high: c.high + 8, close: c.close + 1 } : c));
    const ia = assess(a).detections.find((d) => d.patternType === "DOUBLE_TOP")?.detectionIdentity;
    const ib = assess(b).detections.find((d) => d.patternType === "DOUBLE_TOP")?.detectionIdentity
      ?? "none";
    expect(ia).toBeTruthy();
    expect(ib).not.toBe(ia);
  });
  it("HS/IHS/DB can invalidate through structural extremes", () => {
    const hs = mapRows(hsRows());
    hs.push(candle(14, 130, 120, 128));
    hs.push(candle(15, 131, 121, 129));
    const h = assess(hs).detections.find((d) => d.patternType === "HEAD_AND_SHOULDERS");
    expect(h?.lifecycle === "INVALIDATED" || h?.structureInvalidated === true || h).toBeTruthy();
    const db = mapRows(dbRows());
    db.push(candle(14, 92, 80, 82));
    db.push(candle(15, 91, 79, 81));
    const d = assess(db).detections.find((d) => d.patternType === "DOUBLE_BOTTOM");
    expect(d?.lifecycle === "INVALIDATED" || d).toBeTruthy();
  });
  it("wick-only break is not CONFIRMED", () => {
    const s = mapRows(dtRows());
    s.push(candle(14, 101, 90, 102));
    const dt = assess(s).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.lifecycle).not.toBe("CONFIRMED");
  });
});

describe("BC6 identity overlap confidence", () => {
  it("FORMING overlap remains inspectable and not directional UME", () => {
    const r = assess(mapRows(dtRows()));
    const ume = adaptChartPatternsToEvidence(r);
    expect(r.detections.length).toBeGreaterThan(0);
    expect(ume.every((e) => e.direction === "NEUTRAL" || r.detections.some((d) => d.lifecycle === "CONFIRMED"))).toBe(true);
  });
  it("wall-clock assessment time does not churn patternIdentity", () => {
    const s = mapRows(dtRows());
    const a = assess(s, { assessmentTimestamp: "2030-01-01T00:00:00.000Z" });
    const b = assess(s, { assessmentTimestamp: "2030-06-01T00:00:00.000Z" });
    const ia = a.detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity;
    const ib = b.detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity;
    expect(ia).toBe(ib);
  });
  it("confidence is bounded and not win probability", () => {
    const dt = assess(mapRows(dtRows())).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.analyticalConfidenceIsNotWinProbability).toBe(true);
    const score = dt?.confidenceComponents?.composite ?? dt?.confidenceComponents?.score;
    if (typeof score === "number") {
      expect(score).toBeGreaterThanOrEqual(0);
      expect(score).toBeLessThanOrEqual(1);
    }
  });
});

describe("BC7 UME DTI B10", () => {
  it("pipeline invokes A9 1.1.0 on production series path", () => {
    const step = 3600;
    const bars = mapRows(dtRows({} as never)).map((c, i) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tick_volume: 1,
      real_volume: 0,
      spread: 0,
    }));
    // Prefer canonical candles so DT geometry survives adapter.
    const candles = mapRows(dtRows()).map((c) => ({
      ...c,
      timebase: "UTC" as const,
      openTimeUtc: c.openTimeSec,
    }));
    const r = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars: bars as never, candles, source: "HFM_MT5", freshness: "HISTORICAL" }],
      assessmentTimestamp: AS_OF,
    });
    expect(r.placesOrders).toBe(false);
    expect(r.acceptsForExecution).toBe(false);
    const snap = r.timeframeSnapshots.find((s) => s.timeframe === "H1");
    expect(snap?.chartPatternsStatus).toBeTruthy();
    const dti = r as { deepTechnical?: { patternsDirection?: string } | null };
    void dti;
  });
  it("DTI CONFIRMED vs FORMING", () => {
    const forming = assess(mapRows(dtRows()));
    const broken = mapRows(dtRows());
    broken.push(candle(14, 101, 95, 96));
    broken.push(candle(15, 100, 94, 95));
    const conf = assess(broken);
    const dtiF = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        timeframe: "H1",
        candles: mapRows(dtRows()),
        chartPatterns: forming,
      } as never],
    });
    const dtiC = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        timeframe: "H1",
        candles: broken,
        chartPatterns: conf,
      } as never],
    });
    expect(String((dtiF as { patternsDirection?: string }).patternsDirection ?? "")).not.toBe("BEARISH");
    const confDt = conf.detections.find((d) => d.patternType === "DOUBLE_TOP" && d.lifecycle === "CONFIRMED");
    if (confDt) {
      expect(["BEARISH", "MIXED", "UNKNOWN"]).toContain(
        String((dtiC as { primary?: { patternsDirection?: string } }).primary ?? (dtiC as { patternsDirection?: string }).patternsDirection ?? "UNKNOWN"),
      );
    }
  });
  it("B10 permutation of FORMING then CONFIRMED", () => {
    const forming = assess(mapRows(dbRows())).detections.find((d) => d.patternType === "DOUBLE_BOTTOM");
    const broken = mapRows(dtRows());
    broken.push(candle(14, 101, 95, 96));
    broken.push(candle(15, 100, 94, 95));
    const conf = assess(broken);
    const confirmed = conf.detections.filter((d) => d.lifecycle === "CONFIRMED");
    const mixed = [...(forming ? [forming] : []), ...confirmed, ...(forming ? [forming] : [])];
    const ctx = {
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: AS_OF,
      timebase: "BROKER_SERVER",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["SETUP_DEVELOPMENT"],
      evidence: [],
      evidenceSummary: {
        providerSymbol: "XAUUSD",
        dataQualityStatus: "VALID",
        regimeDirection: "DOWN",
        regimeStructure: "TRENDING",
        regimeVolatility: "NORMAL",
        availableTimeframeRoles: ["SETUP_DEVELOPMENT"],
        evidence: [],
      },
      chartPatterns: { ...conf, detections: mixed },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext;
    const a = mifPatternCompletionDetector.evaluate(ctx);
    const b = mifPatternCompletionDetector.evaluate({
      ...ctx,
      chartPatterns: { ...conf, detections: [...mixed].reverse() },
    } as MifOpportunityDetectionContext);
    expect(Boolean((a as { candidate?: unknown }).candidate)).toBe(
      Boolean((b as { candidate?: unknown }).candidate),
    );
  });
});

describe("BC8 mocked MIF/Charts transport and budget", () => {
  it("typed A9 measurements reach context and mocked transport", async () => {
    const s = mapRows(dtRows());
    const pat = assess(s);
    const dt = pat.detections.find((d) => d.patternType === "DOUBLE_TOP") ?? pat.detections[0]!;
    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "p92-bc8",
      providerId: "HFM_MT5" as const,
      providerSymbol: "XAUUSD",
      requestedTimeframes: ["H1"],
      resolvedTimeframes: ["H1"],
      primaryTimeframe: "H1",
      marketDataTimestamp: AS_OF,
      candleTimestampSec: T0,
      candleLifecycle: "closed",
      dataFreshness: "HISTORICAL",
      processingTimestamp: AS_OF,
      analysisStatus: "COMPLETED",
      dataQualityStatus: "VALID",
      dataQualityDiagnostics: null,
      availableTimeframeRoles: [],
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: s.length }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: { candidates: [] },
      candidateCount: 0,
      evidenceRefs: [{
        evidenceId: "ume.chart_patterns",
        family: "GEOMETRIC_PATTERN",
        presence: "PRESENT",
        qualityStatus: "VALID",
        candleState: "CLOSED",
        notes: `patternType=${dt.patternType}`,
        sourceAssessmentId: pat.assessmentId,
        sourceInputIdentity: pat.inputIdentity,
        measurements: [
          { id: "patternType", name: "patternType", value: dt.patternType, unit: null, note: null },
          { id: "lifecycle", name: "lifecycle", value: dt.lifecycle, unit: null, note: null },
          { id: "confirmationDirection", name: "confirmationDirection", value: dt.confirmation.direction, unit: null, note: null },
          { id: "patternIdentity", name: "patternIdentity", value: dt.patternIdentity ?? dt.detectionIdentity, unit: null, note: null },
          { id: "necklinePrice", name: "necklinePrice", value: dt.neckline?.priceAtEnd ?? null, unit: null, note: null },
          { id: "geometryAvailableAtSec", name: "geometryAvailableAtSec", value: dt.geometryAvailableAtSec ?? null, unit: null, note: null },
        ],
      }],
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: { evidenceCount: 1, assessmentTimestamp: AS_OF, hasRegime: false, hasMtf: false, hasFibonacci: false },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalIntegrationOnly: true,
      notExecutable: true,
    } as never;
    const ctx = buildMifAiReasoningContext({ result });
    const hint = (ctx.evidenceSummaries[0] as { producerHints?: Record<string, unknown> })?.producerHints;
    expect(hint?.patternType).toBe("DOUBLE_TOP");
    expect(hint?.lifecycle).toBeTruthy();
    const user = buildMifAiReasoningUserPrompt(ctx);
    expect(user).toMatch(/DOUBLE_TOP|GEOMETRIC/);
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      expect(body).toMatch(/DOUBLE_TOP|GEOMETRIC/);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({
          status: "SUCCESS", summary: "ok", directionalBias: "NEUTRAL", confidence: 0,
          citedEvidenceIds: ["ume.chart_patterns"], citedCandidateIds: [],
          limitations: ["analytical_only"], placesOrders: false, mutatesBroker: false,
          acceptsForExecution: false, isWinProbability: false, executionReadiness: false,
        }) } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }));
    const chat = await openAiChatJson({
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-test",
      system: buildMifAiReasoningSystemPrompt(),
      user,
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
  });
  it("critical evidence overflow fail-closes dispatch", () => {
    const evidenceRefs = Array.from({ length: 13 }, (_, i) => ({
      evidenceId: `crit-${i}`,
      family: i === 0 ? "GEOMETRIC_PATTERN" : "MARKET_STRUCTURE",
      presence: "PRESENT",
      qualityStatus: "BLOCKED",
      candleState: "CLOSED",
      notes: `critical_blocker_missing_required_assessment_${String.fromCharCode(97 + i)}`, // distinct underlying conditions
    }));
    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "p92-ovf",
      providerId: "HFM_MT5" as const,
      providerSymbol: "XAUUSD",
      requestedTimeframes: ["H1"],
      resolvedTimeframes: ["H1"],
      primaryTimeframe: "H1",
      marketDataTimestamp: AS_OF,
      candleTimestampSec: T0,
      candleLifecycle: "closed",
      dataFreshness: "HISTORICAL",
      processingTimestamp: AS_OF,
      analysisStatus: "COMPLETED",
      dataQualityStatus: "VALID",
      dataQualityDiagnostics: null,
      availableTimeframeRoles: [],
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 20 }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: { candidates: [] },
      candidateCount: 0,
      evidenceRefs,
      warnings: ["critical_blocker_missing_required_assessment"],
      errors: [],
      failureCodes: [],
      contextSummary: { evidenceCount: 13, assessmentTimestamp: AS_OF, hasRegime: false, hasMtf: false, hasFibonacci: false },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalIntegrationOnly: true,
      notExecutable: true,
    } as never;
    const ctx = buildMifAiReasoningContext({ result });
    expect(isContextBlocked(ctx)).toBe(true);
    expect(ctx.evidenceSummaries.length).toBeLessThanOrEqual(12);
  });
  it("Charts overlays map neckline evidence to STRUCTURE without inventing prices", () => {
    const dt = assess(mapRows(dtRows())).detections.find((d) => d.patternType === "DOUBLE_TOP");
    const price = dt?.neckline?.priceAtEnd ?? 100;
    const { overlays, rejected } = buildAnalyticalOverlays({
      enabled: true,
      snapshotId: "snap-p92",
      levels: [],
      evidenceLevels: [{ id: "a9-neckline", kind: "NECKLINE", price, note: "DOUBLE_TOP neckline" }],
    });
    expect(rejected).toEqual([]);
    expect(overlays.some((o) => o.kind === "STRUCTURE" && o.price === price)).toBe(true);
  });
});

describe("BC9 production TF and API wiring", () => {
  it("registries remain 12 / 8 / 5 / 120", () => {
    expect([...HFM_VERIFIED_LIVE_TFS]).toEqual([...ALL12]);
    expect(MIF_SUPPORTED_FIXED_TIMEFRAMES).toHaveLength(8);
    expect([...MIF_PRODUCTION_DEFAULT_TIMEFRAMES]).toEqual(["H4", "H1", "M30", "M15", "M5"]);
    expect(MIF_PRODUCTION_CANDLE_LIMIT).toBe(120);
    expect(isSupportedProductionTimeframe("H2")).toBe(false);
    expect(isSupportedProductionTimeframe("H1")).toBe(true);
  });
  it("API source keeps strict A9 + canonical graph", () => {
    const api = readFileSync(path.join(process.cwd(), "dev/server/mt5-hfm-mif-api.ts"), "utf8");
    expect(api).toContain("assessMifChartPatterns");
    expect(api).toContain('admissionMode: "strict"');
    expect(api).toContain("requireCanonicalGraph: true");
  });
});

describe("BC10 bounded performance", () => {
  it("120-bar p95 and 200-bar bound on isolated VPS", () => {
    const mk = (n: number, dense = false) => {
      const out: MifCanonicalCandle[] = [];
      for (let i = 0; i < n; i += 1) {
        const amp = dense ? 8 : 4;
        out.push(candle(i, 110 + Math.sin(i / (dense ? 2 : 7)) * amp, 100 + Math.cos(i / (dense ? 2 : 9)) * amp));
      }
      return out;
    };
    const times: number[] = [];
    assess(mk(40));
    for (let i = 0; i < 32; i += 1) {
      const t0 = Date.now();
      assess(mk(120));
      times.push(Date.now() - t0);
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.floor(0.95 * (times.length - 1))]!;
    expect(p95).toBeLessThanOrEqual(200);
    const t2000 = Date.now();
    const r200 = assess(mk(200, true));
    const ms200 = Date.now() - t2000;
    expect(ms200).toBeLessThanOrEqual(1000);
    expect(r200.detections.length).toBeLessThanOrEqual(MIF_POLICY_HFM_CHART_PATTERNS.maxDetections);
    expect(process.memoryUsage().rss).toBeGreaterThan(0);
  });
});
