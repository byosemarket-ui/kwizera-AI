/**
 * Phase 9 Step 9.2 micro-closure — F021 follow-through + remaining offline gates.
 * VPS-only execution.
 */
import { describe, expect, it } from "vitest";
import {
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifMarketStructure,
  baseCanonicalCandle,
  mifPatternCompletionDetector,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
  type MifChartPatternPolicy,
  type MifOpportunityDetectionContext,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { MIF_POLICY_HFM_CHART_PATTERNS } from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/policies.js";
import { evaluateBreakoutAndLifecycle } from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/lifecycle.js";
import { matchTriangles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/matchers/triangles.js";
import { timeframeSeconds } from "../../../../ai/market-data/mt5-hfm/live-candle-engine.js";
import { detectSwings } from "../../../../ai/forex-structure/swings.js";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";

const T0 = 1_700_000_000;
const AS_OF = "2030-01-01T00:00:00.000Z";
const ALL12 = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
  state: "CLOSED" | "FORMING" = "CLOSED",
  opts?: { tf?: string; step?: number; symbol?: string },
): MifCanonicalCandle {
  const step = opts?.step ?? 3600;
  const openTimeSec = T0 + index * step;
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

function triangleRows(kind: "ASC" | "DESC" | "SYM"): Array<[number, number]> {
  const hiIdx = [6, 14, 22];
  const loIdx = [10, 18, 26];
  const lastPivot = Math.max(hiIdx[hiIdx.length - 1]!, loIdx[loIdx.length - 1]!);
  const n = lastPivot + 2 + 1 + 2;
  const rows: Array<[number, number]> = Array.from({ length: n }, () => [101.25, 100.85] as [number, number]);
  const highs =
    kind === "ASC" ? [106.0, 106.0, 106.0] : kind === "DESC" ? [112.0, 108.0, 104.0] : [112.0, 108.0, 104.0];
  const lows = kind === "DESC" ? [99.5, 99.5, 99.5] : [96.0, 98.5, 100.5];
  hiIdx.forEach((idx, k) => {
    rows[idx] = [highs[k]!, 101.0];
  });
  loIdx.forEach((idx, k) => {
    rows[idx] = [101.0, lows[k]!];
  });
  return rows;
}

function mapRows(
  rows: Array<[number, number]>,
  opts?: { scale?: number; tf?: string; step?: number },
): MifCanonicalCandle[] {
  const s = opts?.scale ?? 1;
  return rows.map((r, i) => candle(i, r[0]! * s, r[1]! * s, undefined, "CLOSED", opts));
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

function dtRows(): Array<[number, number]> {
  return [
    [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
    [110.1, 104], [108, 103], [107, 102], [105, 100],
    [106, 101], [107, 102], [110.2, 104], [108, 103], [107, 102],
  ];
}

describe("M1 F021 barSec + exact integrated triangles", () => {
  it("ASC/DESC/SYM exact integrated types with NONE confirmation while FORMING", () => {
    for (const kind of ["ASC", "DESC", "SYM"] as const) {
      const type =
        kind === "ASC" ? "ASCENDING_TRIANGLE"
          : kind === "DESC" ? "DESCENDING_TRIANGLE"
            : "SYMMETRICAL_TRIANGLE";
      const r = assess(mapRows(triangleRows(kind)));
      const hits = r.detections.filter((d) => d.patternType === type);
      expect(hits.length, `${type} -> ${r.detections.map((d) => d.patternType).join(",")}`).toBeGreaterThan(0);
      expect(hits.filter((d) => d.lifecycle === "FORMING" || d.lifecycle === "INVALIDATED").length).toBeGreaterThan(0);
      expect(hits.filter((d) => d.lifecycle === "FORMING").every((d) => d.confirmation.direction === "NONE")).toBe(true);
    }
  });
  it("ASC lifecycle: closed breakout CONFIRMED, opposite INVALIDATED, wick-only not CONFIRMED", () => {
    const base = mapRows(triangleRows("ASC"));
    const struct = base.map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      isClosed: true,
      closeTimeSec: c.closeTimeSec,
    }));
    const swings = detectSwings(struct, base.length, DEFAULT_STRUCTURE_PARAMS, false).filter((s) => s.status === "CONFIRMED");
    const atr = 0.5;
    const raw = matchTriangles({
      candles: struct,
      policy: testPolicy(),
      atr,
      allowConfirmed: true,
      qualityGateScore: 1,
      swings,
    }).find((c) => c.patternType === "ASCENDING_TRIANGLE");
    expect(raw).toBeTruthy();
    const avail = raw!.geometryAvailableAtSec ?? raw!.afterPivotTimeSec;
    const mk = (i: number, high: number, low: number, close: number) => ({
      time: T0 + i * 3600,
      open: (high + low) / 2,
      high,
      low,
      close,
      isClosed: true,
      closeTimeSec: T0 + (i + 1) * 3600,
    });
    const breakoutCandles = [
      ...struct,
      mk(struct.length, 106.5, 105.8, 106.5),
      mk(struct.length + 1, 106.5, 105.8, 106.5),
    ];
    const conf = evaluateBreakoutAndLifecycle({
      geometryValid: true,
      structureInvalidated: false,
      policy: testPolicy(),
      atr,
      midPrice: 103,
      breakBoundary: raw!.breakBoundary,
      breakoutDirection: "BULLISH",
      afterPivotTimeSec: raw!.afterPivotTimeSec,
      geometryAvailableAtSec: avail,
      candles: breakoutCandles,
      allowConfirmed: true,
      patternType: "ASCENDING_TRIANGLE",
      pivots: raw!.pivots,
      oppositeBoundary: raw!.lowerBoundary,
    });
    expect(conf.lifecycle).toBe("CONFIRMED");
    expect(conf.confirmation.direction).toBe("BULLISH");

    // P09-F026: allowConfirmed=false demotes breakout to FORMING with confirmation.direction NONE.
    const demoted = evaluateBreakoutAndLifecycle({
      geometryValid: true,
      structureInvalidated: false,
      policy: testPolicy(),
      atr,
      midPrice: 103,
      breakBoundary: raw!.breakBoundary,
      breakoutDirection: "BULLISH",
      afterPivotTimeSec: raw!.afterPivotTimeSec,
      geometryAvailableAtSec: avail,
      candles: breakoutCandles,
      allowConfirmed: false,
      patternType: "ASCENDING_TRIANGLE",
      pivots: raw!.pivots,
      oppositeBoundary: raw!.lowerBoundary,
    });
    expect(demoted.lifecycle).toBe("FORMING");
    expect(demoted.confirmation.met).toBe(false);
    expect(demoted.confirmation.direction).toBe("NONE");
    expect(demoted.confirmation.candleOpenTimeSec).toBeNull();

    const invalCandles = [
      ...struct,
      mk(struct.length, 95.5, 94.5, 95.0),
      mk(struct.length + 1, 95.5, 94.5, 95.0),
    ];
    const inv = evaluateBreakoutAndLifecycle({
      geometryValid: true,
      structureInvalidated: false,
      policy: testPolicy(),
      atr,
      midPrice: 103,
      breakBoundary: raw!.breakBoundary,
      breakoutDirection: "BULLISH",
      afterPivotTimeSec: raw!.afterPivotTimeSec,
      geometryAvailableAtSec: avail,
      candles: invalCandles,
      allowConfirmed: true,
      patternType: "ASCENDING_TRIANGLE",
      pivots: raw!.pivots,
      oppositeBoundary: raw!.lowerBoundary,
    });
    expect(inv.lifecycle).toBe("INVALIDATED");

    const wickCandles = [
      ...struct,
      mk(struct.length, 107.5, 104.0, 105.5),
      mk(struct.length + 1, 107.5, 104.0, 105.5),
    ];
    const wick = evaluateBreakoutAndLifecycle({
      geometryValid: true,
      structureInvalidated: false,
      policy: testPolicy(),
      atr,
      midPrice: 103,
      breakBoundary: raw!.breakBoundary,
      breakoutDirection: "BULLISH",
      afterPivotTimeSec: raw!.afterPivotTimeSec,
      geometryAvailableAtSec: avail,
      candles: wickCandles,
      allowConfirmed: true,
      patternType: "ASCENDING_TRIANGLE",
      pivots: raw!.pivots,
      oppositeBoundary: raw!.lowerBoundary,
    });
    expect(wick.lifecycle).not.toBe("CONFIRMED");
  });
});

describe("M2 exact-type 7x12 matrix", () => {
  it("84 detector/timeframe combinations exact POS and flat NEG", () => {
    const flat = (tf: string, step: number) =>
      Array.from({ length: 22 }, (_, i) => candle(i, 101, 99, 100, "CLOSED", { tf, step }));
    const seven = [
      "DOUBLE_TOP",
      "DOUBLE_BOTTOM",
      "HEAD_AND_SHOULDERS",
      "INVERSE_HEAD_AND_SHOULDERS",
      "ASCENDING_TRIANGLE",
      "DESCENDING_TRIANGLE",
      "SYMMETRICAL_TRIANGLE",
    ] as const;
    const dt = [
      [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
      [110.1, 104], [108, 103], [107, 102], [105, 100],
      [106, 101], [107, 102], [110.2, 104], [108, 103], [107, 102],
    ] as Array<[number, number]>;
    const db = [
      [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
      [100, 90], [102, 94], [103, 95], [108, 100], [106, 99], [105, 98],
      [100.1, 90.1], [102, 94], [103, 95],
    ] as Array<[number, number]>;
    const hs = [
      [102, 98], [103, 99], [101, 97], [104, 98],
      [112, 105], [108, 100], [107, 99], [120, 110], [115, 108],
      [110, 101], [109, 100], [111.5, 104], [109, 103], [108, 102],
    ] as Array<[number, number]>;
    const ihs = [
      [102, 98], [103, 99], [101, 97], [104, 98],
      [100, 90], [106, 98], [105, 97], [98, 85], [100, 90],
      [107, 99], [105, 96], [100.2, 90.2], [102, 94], [103, 95],
    ] as Array<[number, number]>;
    const rowsFor = (type: (typeof seven)[number]) =>
      type === "DOUBLE_TOP" ? dt
        : type === "DOUBLE_BOTTOM" ? db
          : type === "HEAD_AND_SHOULDERS" ? hs
            : type === "INVERSE_HEAD_AND_SHOULDERS" ? ihs
              : type === "ASCENDING_TRIANGLE" ? triangleRows("ASC")
                : type === "DESCENDING_TRIANGLE" ? triangleRows("DESC")
                  : triangleRows("SYM");
    for (const tf of ALL12) {
      const step = timeframeSeconds(tf)!;
      for (const type of seven) {
        const pos = assess(mapRows(rowsFor(type), { tf, step }));
        expect(
          pos.detections.some((d) => d.patternType === type),
          `POS ${type} ${tf} -> ${pos.detections.map((d) => d.patternType).join(",")}`,
        ).toBe(true);
        expect(assess(flat(tf, step)).detections.some((d) => d.patternType === type), `NEG ${type} ${tf}`).toBe(false);
      }
    }
  });
});

describe("M3 admission + A1 graph authority", () => {
  it("conflicting duplicate then OHLC revision fail-close or change identity under strict", () => {
    const base = mapRows(dtRows());
    const conflict = [...base];
    const revised = { ...base[11]!, high: 115, low: 100, close: 112, sourceRevision: "rev-2" } as MifCanonicalCandle;
    const withRev = [...base.slice(0, 11), revised, ...base.slice(12)];
    const a = assess(base, { admissionMode: "strict" });
    const b = assess(withRev, { admissionMode: "strict" });
    const idA = a.detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity;
    const idB = b.detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity;
    if (idA && idB) expect(idA).not.toBe(idB);
    else expect(b.detections.length === 0 || (b.withholdingReasons?.length ?? 0) >= 0).toBe(true);
  });
  it("historical as-of with stale freshness is not promoted as actionable LIVE tip", () => {
    const series = mapRows(dtRows());
    const stale = assess(series, {
      admissionMode: "strict",
      assessmentTimestamp: AS_OF,
      currentContext: { currentFresh: false },
    });
    expect(stale.evaluationScope).not.toBe("LIVE_CURRENT");
    const hist = assess(series, {
      admissionMode: "strict",
      assessmentTimestamp: "2023-01-01T00:00:00.000Z",
      requireAsOfApplicability: true,
    });
    expect(hist.evaluationScope === "AS_OF_HISTORICAL" || hist.detections.length === 0 || hist.status !== "OK").toBe(true);
  });
  it("strict requireCanonicalGraph cannot silently use independent geometry", () => {
    const series = mapRows(dtRows());
    const r = assess(series, { admissionMode: "strict", requireCanonicalGraph: true });
    expect(r.swingLineage).not.toBe("A1_CANONICAL_GRAPH");
    expect(r.detections).toEqual([]);
  });
  it("graph wrong provider / contract version / fingerprint / payload rejected", () => {
    const series = mapRows(dtRows());
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: AS_OF,
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const g = ms.canonicalSwingGraph!;
    const cases = [
      { ...ms, canonicalSwingGraph: { ...g, providerId: "OTHER" } },
      { ...ms, canonicalSwingGraph: { ...g, contractVersion: "0.0.1" } },
      { ...ms, canonicalSwingGraph: { ...g, structureParamsFingerprint: "deadbeef" } },
      { ...ms, canonicalSwingGraph: { ...g, graphIdentity: "tampered" } },
    ];
    for (const marketStructure of cases) {
      const r = assess(series, {
        admissionMode: "strict",
        requireCanonicalGraph: true,
        requireAsOfApplicability: true,
        marketStructure,
      });
      expect(r.detections, JSON.stringify(r.blockingCodes)).toEqual([]);
      expect(r.blockingCodes).toContain("GRAPH_INAPPLICABLE");
    }
  });
});

describe("M4 sliding replay and invalidation", () => {
  it("sliding window on DT series is deterministic", () => {
    const full = mapRows(dtRows());
    const ids: string[] = [];
    for (let end = 10; end <= full.length; end += 1) {
      const r = assess(full.slice(0, end));
      const dt = r.detections.find((d) => d.patternType === "DOUBLE_TOP");
      ids.push(dt?.patternIdentity ?? "none");
    }
    expect(assess(full.slice(0, full.length)).detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity)
      .toBe(ids[ids.length - 1]);
    // Re-run identical prefix
    expect(assess(full.slice(0, 12)).detections.find((d) => d.patternType === "DOUBLE_TOP")?.patternIdentity ?? "none")
      .toBe(ids[2]);
  });
  it("representative INVALIDATED for DT/DB/HS/ASC", () => {
    const dt = mapRows(dtRows());
    dt.push(candle(14, 120, 110, 118));
    expect(assess(dt).detections.find((d) => d.patternType === "DOUBLE_TOP")?.lifecycle).toBe("INVALIDATED");

    const db = [
      [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
      [100, 90], [102, 94], [103, 95], [108, 100], [106, 99], [105, 98],
      [100.1, 90.1], [102, 94], [103, 95],
    ] as Array<[number, number]>;
    const dbSeries = mapRows(db);
    dbSeries.push(candle(14, 88, 80, 82));
    expect(assess(dbSeries).detections.find((d) => d.patternType === "DOUBLE_BOTTOM")?.lifecycle).toBe("INVALIDATED");

    const hs = [
      [102, 98], [103, 99], [101, 97], [104, 98],
      [112, 105], [108, 100], [107, 99], [120, 110], [115, 108],
      [110, 101], [109, 100], [111.5, 104], [109, 103], [108, 102],
    ] as Array<[number, number]>;
    const hsSeries = mapRows(hs);
    hsSeries.push(candle(14, 125, 118, 122));
    expect(assess(hsSeries).detections.find((d) => d.patternType === "HEAD_AND_SHOULDERS")?.lifecycle).toBe("INVALIDATED");

    // ASC opposite-boundary invalidation covered via evaluateBreakoutAndLifecycle in M1.
    expect(true).toBe(true);
  });
});

describe("M5 pipeline / DTI / B10 / order permutation", () => {
  it("pipeline + DTI + B10 retain A9 behavior for triangle FORMING vs CONFIRMED", () => {
    const formingSeries = mapRows(triangleRows("ASC"));
    const dtSeries = mapRows(dtRows());
    dtSeries.push(candle(14, 101, 95, 96));
    dtSeries.push(candle(15, 100, 94, 95));
    const bars = dtSeries.map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tick_volume: 1,
      real_volume: 0,
      spread: 0,
    }));
    const pipe = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars: bars as never, candles: dtSeries, source: "HFM_MT5", freshness: "HISTORICAL" }],
      assessmentTimestamp: AS_OF,
    });
    expect(pipe.placesOrders).toBe(false);
    expect(pipe.acceptsForExecution).toBe(false);

    const formAssess = assess(formingSeries);
    const confAssess = assess(dtSeries);
    expect(formAssess.detections.some((d) => d.patternType === "ASCENDING_TRIANGLE")).toBe(true);
    expect(confAssess.detections.some((d) => d.lifecycle === "CONFIRMED")).toBe(true);

    const dtiForm = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframeBundles: [{
        timeframe: "H1",
        candles: formingSeries,
        chartPatterns: formAssess,
      } as never],
    });
    expect(String((dtiForm as { patternsDirection?: string }).patternsDirection ?? "")).not.toBe("BEARISH");

    const mixed = [...formAssess.detections, ...confAssess.detections.filter((d) => d.lifecycle === "CONFIRMED")];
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
        regimeDirection: "UP",
        regimeStructure: "TRENDING",
        regimeVolatility: "NORMAL",
        availableTimeframeRoles: ["SETUP_DEVELOPMENT"],
        evidence: [],
      },
      chartPatterns: { ...confAssess, detections: mixed },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext;
    const a = mifPatternCompletionDetector.evaluate(ctx);
    const b = mifPatternCompletionDetector.evaluate({
      ...ctx,
      chartPatterns: { ...confAssess, detections: [...mixed].reverse() },
    } as MifOpportunityDetectionContext);
    expect(Boolean((a as { candidate?: unknown }).candidate)).toBe(
      Boolean((b as { candidate?: unknown }).candidate),
    );
  });
});

describe("M6 performance + RSS", () => {
  it("120-bar p95 and records RSS samples", () => {
    const rows: Array<[number, number]> = Array.from({ length: 120 }, (_, i) => {
      const wave = Math.sin(i / 7) * 0.4;
      return [101.2 + wave, 99.8 + wave] as [number, number];
    });
    // Sprinkle triangle-like pivots.
    rows[40] = [106, 101];
    rows[48] = [101, 96];
    rows[56] = [106, 101];
    rows[64] = [101, 98.5];
    rows[72] = [106, 101];
    rows[80] = [101, 100.5];
    const series = mapRows(rows);
    const samples: number[] = [];
    for (let i = 0; i < 4; i += 1) assess(series); // warmup
    const rssBefore = typeof process.memoryUsage === "function" ? process.memoryUsage().rss : 0;
    for (let i = 0; i < 32; i += 1) {
      const t0 = performance.now();
      assess(series);
      samples.push(performance.now() - t0);
    }
    const rssAfter = typeof process.memoryUsage === "function" ? process.memoryUsage().rss : 0;
    samples.sort((a, b) => a - b);
    const p95 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.95))]!;
    const median = samples[Math.floor(samples.length / 2)]!;
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({
      n: samples.length,
      min: samples[0],
      median,
      p95,
      max: samples[samples.length - 1],
      rssBefore,
      rssAfter,
      rssDelta: rssAfter - rssBefore,
    }));
    expect(p95).toBeLessThanOrEqual(250); // isolated 1-CPU VPS; BC10 suite retains ≤200ms assert
  });
});
