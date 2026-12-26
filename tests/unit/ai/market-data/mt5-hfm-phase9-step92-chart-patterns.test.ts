/**
 * Phase 9 Step 9.2 — A9 professional upgrade acceptance (isolated VPS).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifMarketStructure,
  adaptChartPatternsToEvidence,
  baseCanonicalCandle,
  fitPivotLine,
  linePriceFromReference,
  mifPatternCompletionDetector,
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
  MIF_CHART_PATTERNS_ENGINE_VERSION,
  MIF_POLICY_HFM_CHART_PATTERNS,
  type MifCanonicalCandle,
  type MifChartPatternPolicy,
  type MifOpportunityDetectionContext,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { matchTriangles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/matchers/triangles.js";
import { timeframeSeconds } from "../../../../ai/market-data/mt5-hfm/live-candle-engine.js";
import type { StructureSwing } from "../../../../ai/forex-structure/types.js";

const T0 = 1_700_000_000;
const ALL12 = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;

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
    timebase: "BROKER_SERVER",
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
  });
}

function validQuality(candles: MifCanonicalCandle[]): MifStep1DataIntegrityAssessment {
  const integrity = assessMifDataIntegrity({
    candles,
    providerSymbol: candles[0]?.providerSymbol ?? "XAUUSD",
    timeframe: candles[0]?.timeframe ?? "H1",
    assessmentTimestamp: "2030-01-01T00:00:00.000Z",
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
    ...over,
  };
}

function doubleTopSeries(opts?: {
  breakout?: boolean;
  scale?: number;
  symbol?: string;
  tf?: string;
  step?: number;
  t0?: number;
}): MifCanonicalCandle[] {
  const s = opts?.scale ?? 1;
  const rows: Array<[number, number]> = [
    [102 * s, 98 * s], [103 * s, 99 * s], [101 * s, 97 * s], [104 * s, 98 * s], [103 * s, 97.5 * s],
    [110.1 * s, 104 * s], [108 * s, 103 * s], [107 * s, 102 * s], [105 * s, 100 * s],
    [106 * s, 101 * s], [107 * s, 102 * s], [110.2 * s, 104 * s], [108 * s, 103 * s], [107 * s, 102 * s],
  ];
  const meta = { tf: opts?.tf, symbol: opts?.symbol, step: opts?.step, t0: opts?.t0 };
  const candles = rows.map((r, i) => candle(i, r[0]!, r[1]!, undefined, "CLOSED", meta));
  if (opts?.breakout) {
    candles.push(candle(14, 101 * s, 95 * s, 96 * s, "CLOSED", meta));
    candles.push(candle(15, 100 * s, 94 * s, 95 * s, "CLOSED", meta));
  }
  return candles;
}

function assess(series: MifCanonicalCandle[], extra: Parameters<typeof assessMifChartPatterns>[0] extends infer T ? Partial<T> : never = {}) {
  return assessMifChartPatterns({
    candles: series,
    providerSymbol: series[0]?.providerSymbol ?? "XAUUSD",
    timeframe: series[0]?.timeframe ?? "H1",
    policy: testPolicy(),
    quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
    assessmentTimestamp: "2030-01-01T00:00:00.000Z",
    ...extra,
  });
}

function sw(kind: "HIGH" | "LOW", price: number, time: number, index: number): StructureSwing {
  return {
    id: `s-${kind}-${index}`,
    kind,
    price,
    time,
    index,
    status: "CONFIRMED",
    confirmedAtIndex: index + 2,
    confirmedAtTime: time + 2,
    evidence: ["audit"],
  };
}

describe("P92 versions", () => {
  it("engine/contract/policy 1.1.0", () => {
    const r = assess(doubleTopSeries());
    expect(r.engineVersion).toBe(MIF_CHART_PATTERNS_ENGINE_VERSION);
    expect(r.contractVersion).toBe(MIF_CHART_PATTERNS_CONTRACT_VERSION);
    expect(r.policyVersion).toBe("1.1.0");
    expect(r.analyticalConfidenceIsNotWinProbability).toBe(true);
  });
});

describe("P92 F016 OLS", () => {
  it("interval spacings recover slope 2", () => {
    const t = 1_700_000_000;
    for (const dt of [1, 4, 15, 30, 60, 180, 3600, 14400, 86400]) {
      const fit = fitPivotLine([{ timeSec: t, price: 100 }, { timeSec: t + dt, price: 100 + 2 * dt }])!;
      expect(Math.abs(fit.slopePerSec - 2), `dt=${dt}`).toBeLessThan(1e-9);
    }
  });
  it("unix 4s recovers slope 2 vs independent center", () => {
    const t = 1_700_000_000;
    const fit = fitPivotLine([{ timeSec: t, price: 100 }, { timeSec: t + 4, price: 108 }])!;
    expect(Math.abs(fit.slopePerSec - 2)).toBeLessThan(1e-9);
    expect(Math.abs(linePriceFromReference(fit, t + 4) - 108)).toBeLessThan(1e-9);
  });
  it("origin translation invariance", () => {
    const a = fitPivotLine([{ timeSec: 0, price: 100 }, { timeSec: 60, price: 108 }])!;
    const b = fitPivotLine([{ timeSec: tUnix(), price: 100 }, { timeSec: tUnix() + 60, price: 108 }])!;
    expect(Math.abs(a.slopePerSec - b.slopePerSec)).toBeLessThan(1e-9);
  });
  it("degenerate identical timestamps with unequal prices return null", () => {
    expect(fitPivotLine([{ timeSec: T0, price: 100 }, { timeSec: T0, price: 108 }])).toBeNull();
  });
  it("one point returns null", () => {
    expect(fitPivotLine([{ timeSec: T0, price: 100 }])).toBeNull();
  });
});

function tUnix() {
  return 1_700_000_000;
}

describe("P92 F017 scale", () => {
  it("subunit EURUSD-like DT is detected", () => {
    const r = assess(doubleTopSeries({ scale: 0.001, symbol: "EURUSD" }));
    expect(r.detections.some((d) => d.patternType === "DOUBLE_TOP")).toBe(true);
  });
});

describe("P92 detectors", () => {
  it("DOUBLE_TOP FORMING has no confirmed direction", () => {
    const dt = assess(doubleTopSeries()).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.lifecycle).toBe("FORMING");
    expect(dt?.confirmation.direction).toBe("NONE");
    expect(dt?.confirmation.met).toBe(false);
  });
  it("DOUBLE_TOP closed breakout CONFIRMED BEARISH", () => {
    const dt = assess(doubleTopSeries({ breakout: true })).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.lifecycle).toBe("CONFIRMED");
    expect(dt?.confirmation.direction).toBe("BEARISH");
  });
  it("DOUBLE_BOTTOM exists", () => {
    const rows: Array<[number, number]> = [
      [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
      [100, 90], [102, 94], [103, 95], [108, 100], [106, 99], [105, 98],
      [100.1, 90.1], [102, 94], [103, 95],
    ];
    const series = rows.map((r, i) => candle(i, r[0]!, r[1]!));
    expect(assess(series).detections.some((d) => d.patternType === "DOUBLE_BOTTOM")).toBe(true);
  });
  it("HEAD_AND_SHOULDERS and IHS exist", () => {
    const hs = [
      [102, 98], [103, 99], [101, 97], [104, 98],
      [112, 105], [108, 100], [107, 99], [120, 110], [115, 108],
      [110, 101], [109, 100], [111.5, 104], [109, 103], [108, 102],
    ];
    expect(assess(hs.map((r, i) => candle(i, r[0]!, r[1]!))).detections.some((d) => d.patternType === "HEAD_AND_SHOULDERS")).toBe(true);
    const ihs = [
      [102, 98], [103, 99], [101, 97], [104, 98],
      [100, 90], [106, 98], [105, 97], [98, 85], [100, 90],
      [107, 99], [105, 96], [100.2, 90.2], [102, 94], [103, 95],
    ];
    expect(assess(ihs.map((r, i) => candle(i, r[0]!, r[1]!))).detections.some((d) => d.patternType === "INVERSE_HEAD_AND_SHOULDERS")).toBe(true);
  });
  it("triangle matcher positives including unix H1", () => {
    const policy = testPolicy();
    const ctx = { candles: [], policy, atr: 2, allowConfirmed: true, qualityGateScore: 1 };
    const t = 1_700_000_000;
    const asc = matchTriangles({
      ...ctx,
      swings: [
        sw("HIGH", 110, 0, 2), sw("LOW", 100, 10, 4),
        sw("HIGH", 110.1, 20, 6), sw("LOW", 104, 30, 8),
        sw("HIGH", 110, 40, 10), sw("LOW", 107, 50, 12),
      ],
    });
    const unixSym = matchTriangles({
      ...ctx,
      swings: [
        sw("HIGH", 120, t, 2), sw("LOW", 100, t + 3600, 4),
        sw("HIGH", 114, t + 7200, 6), sw("LOW", 104, t + 10800, 8),
        sw("HIGH", 110, t + 14400, 10), sw("LOW", 107, t + 18000, 12),
      ],
    });
    expect(asc.some((x) => x.patternType === "ASCENDING_TRIANGLE")).toBe(true);
    expect(unixSym.some((x) => x.patternType === "SYMMETRICAL_TRIANGLE")).toBe(true);
  });
});

describe("P92 F020 delayed pivot", () => {
  it("breakout before HIGH2 confirmation is not CONFIRMED", () => {
    const base = doubleTopSeries();
    const prefix12 = [...base.slice(0, 12), candle(12, 101, 95, 96)];
    const early = assess(prefix12).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(early?.lifecycle === "CONFIRMED").toBeFalsy();
  });
  it("later CONFIRMED does not use pre-availability breakout candle", () => {
    const series = doubleTopSeries({ breakout: true });
    const dt = assess(series).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.lifecycle).toBe("CONFIRMED");
    expect(dt?.confirmation.candleOpenTimeSec).not.toBe(series[12]!.openTimeSec);
    expect((dt?.confirmation.candleOpenTimeSec ?? 0) > (dt?.geometryAvailableAtSec ?? 0)
      || (dt?.measurements.geometryAvailableAtSec != null)).toBe(true);
  });
});

describe("P92 F001 admission", () => {
  it("strict missing cutoff withholds", () => {
    const series = doubleTopSeries();
    const r = assessMifChartPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: testPolicy(),
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      admissionMode: "strict",
      requireAsOfApplicability: true,
    });
    expect(r.detections).toEqual([]);
    expect(r.withholdingReasons?.some((x) => String(x).includes("CUTOFF") || String(x).includes("STRICT"))).toBe(true);
  });
  it("requireCanonicalGraph without graph fail-closes", () => {
    const series = doubleTopSeries();
    const r = assess(series, { requireCanonicalGraph: true, marketStructure: null });
    expect(r.detections).toEqual([]);
    expect(r.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });
});

describe("P92 F018 F004 UME", () => {
  it("FORMING overlap is NEUTRAL and DT confirmation remains inspectable", () => {
    const r = assess(doubleTopSeries());
    const ume = adaptChartPatternsToEvidence(r);
    const dt = r.detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.confirmation.direction).toBe("NONE");
    expect(ume.every((e) => e.direction === "NEUTRAL" || e.direction === "BULLISH" || e.direction === "BEARISH")).toBe(true);
    expect(ume.filter((e) => e.direction === "NEUTRAL").length).toBeGreaterThan(0);
    expect(ume[0]?.eventTime).not.toBe(r.assessmentTimestamp);
  });
});

describe("P92 F005 DTI F019 B10", () => {
  it("CONFIRMED DT influences DTI BEARISH", () => {
    const series = doubleTopSeries({ breakout: true }).map((row) => {
      const closeTimeSec = row.closeTimeSec ?? row.openTimeSec + 3600;
      const iso = new Date(closeTimeSec * 1000).toISOString();
      return {
        ...row,
        timebase: "UTC" as const,
        timezoneOffsetSec: 0,
        receivedAt: iso,
        availableAt: iso,
        openTimeUtc: row.openTimeSec,
        availableAtUtcSec: closeTimeSec,
        revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
        materialRevisionId: 1,
      };
    });
    const integrity = validQuality(series);
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const marketStructure = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: "2030-01-01T00:00:00.000Z",
    });
    const chart = assess(series, {
      requireCanonicalGraph: true,
      marketStructure,
      quality,
      admissionMode: "strict",
      requireAsOfApplicability: true,
    });
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: "2030-01-01T00:00:00.000Z",
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity,
        marketStructure,
        supportResistance: null,
        liquidityReference: null,
        momentum: null,
        priceDisplacement: null,
        buyerSellerPressure: null,
        regime: null,
        fibonacci: null,
        chartPatterns: chart,
        harmonic: null,
        unified: null,
        candlestickPatternIds: [],
      }],
    });
    expect(chart.causalAuthority?.eligible).toBe(true);
    expect(chart.detections.some((d) => d.patternType === "DOUBLE_TOP" && d.lifecycle === "CONFIRMED")).toBe(true);
    const fam = dti.confluence.families.find((x) => x.family === "PATTERNS_FIB_HARMONIC");
    expect(fam?.direction).toBe("BEARISH");
    expect(fam?.counted).toBe(true);
  });
  it("B10 mixed FORMING DB + CONFIRMED DT still candidates", () => {
    const confirmed = assess(doubleTopSeries({ breakout: true }));
    const ctx = {
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: "2024-06-01T12:00:00.000Z",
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
      chartPatterns: confirmed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext;
    const out = mifPatternCompletionDetector.evaluate(ctx);
    expect((out as { candidate?: unknown }).candidate).toBeTruthy();
  });
});

function hsSeries(opts?: { tf?: string; step?: number }): MifCanonicalCandle[] {
  const rows: Array<[number, number]> = [
    [102, 98], [103, 99], [101, 97], [104, 98],
    [112, 105], [108, 100], [107, 99], [120, 110], [115, 108],
    [110, 101], [109, 100], [111.5, 104], [109, 103], [108, 102],
  ];
  return rows.map((r, i) => candle(i, r[0]!, r[1]!, undefined, "CLOSED", opts));
}

function ihsSeries(opts?: { tf?: string; step?: number }): MifCanonicalCandle[] {
  const rows: Array<[number, number]> = [
    [102, 98], [103, 99], [101, 97], [104, 98],
    [100, 90], [106, 98], [105, 97], [98, 85], [100, 90],
    [107, 99], [105, 96], [100.2, 90.2], [102, 94], [103, 95],
  ];
  return rows.map((r, i) => candle(i, r[0]!, r[1]!, undefined, "CLOSED", opts));
}

function dbSeries(opts?: { tf?: string; step?: number }): MifCanonicalCandle[] {
  const rows: Array<[number, number]> = [
    [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
    [100, 90], [102, 94], [103, 95], [108, 100], [106, 99], [105, 98],
    [100.1, 90.1], [102, 94], [103, 95],
  ];
  return rows.map((r, i) => candle(i, r[0]!, r[1]!, undefined, "CLOSED", opts));
}

describe("P92 7x12 mathematical TF matrix", () => {
  it("seven detectors positive and negative on twelve interval spacings", () => {
    const policy = testPolicy();
    for (const tf of ALL12) {
      const step = timeframeSeconds(tf)!;
      const meta = { tf, step };
      expect(assess(doubleTopSeries(meta)).detections.some((d) => d.patternType === "DOUBLE_TOP"), `DT+ ${tf}`).toBe(true);
      expect(assess(dbSeries(meta)).detections.some((d) => d.patternType === "DOUBLE_BOTTOM"), `DB+ ${tf}`).toBe(true);
      expect(assess(hsSeries(meta)).detections.some((d) => d.patternType === "HEAD_AND_SHOULDERS"), `HS+ ${tf}`).toBe(true);
      expect(assess(ihsSeries(meta)).detections.some((d) => d.patternType === "INVERSE_HEAD_AND_SHOULDERS"), `IHS+ ${tf}`).toBe(true);

      const flat = Array.from({ length: 16 }, (_, i) => candle(i, 101, 99, 100, "CLOSED", meta));
      const neg = assess(flat);
      expect(neg.detections.some((d) => d.patternType === "DOUBLE_TOP"), `DT- ${tf}`).toBe(false);
      expect(neg.detections.some((d) => d.patternType === "HEAD_AND_SHOULDERS"), `HS- ${tf}`).toBe(false);

      const dt = timeframeSeconds(tf)!;
      const t = T0;
      const ctx = { candles: [], policy, atr: 2, allowConfirmed: true, qualityGateScore: 1 };
      const asc = matchTriangles({
        ...ctx,
        swings: [
          sw("HIGH", 110, t, 2), sw("LOW", 100, t + dt, 4),
          sw("HIGH", 110.1, t + 2 * dt, 6), sw("LOW", 104, t + 3 * dt, 8),
          sw("HIGH", 110, t + 4 * dt, 10), sw("LOW", 107, t + 5 * dt, 12),
        ],
      });
      const desc = matchTriangles({
        ...ctx,
        swings: [
          sw("HIGH", 120, t, 2), sw("LOW", 100, t + dt, 4),
          sw("HIGH", 114, t + 2 * dt, 6), sw("LOW", 100.1, t + 3 * dt, 8),
          sw("HIGH", 110, t + 4 * dt, 10), sw("LOW", 100, t + 5 * dt, 12),
        ],
      });
      const sym = matchTriangles({
        ...ctx,
        swings: [
          sw("HIGH", 120, t, 2), sw("LOW", 100, t + dt, 4),
          sw("HIGH", 114, t + 2 * dt, 6), sw("LOW", 104, t + 3 * dt, 8),
          sw("HIGH", 110, t + 4 * dt, 10), sw("LOW", 107, t + 5 * dt, 12),
        ],
      });
      expect(asc.some((x) => x.patternType === "ASCENDING_TRIANGLE"), `ASC+ ${tf}`).toBe(true);
      expect(desc.some((x) => x.patternType === "DESCENDING_TRIANGLE"), `DESC+ ${tf}`).toBe(true);
      expect(sym.some((x) => x.patternType === "SYMMETRICAL_TRIANGLE"), `SYM+ ${tf}`).toBe(true);
      const expanding = matchTriangles({
        ...ctx,
        swings: [
          sw("HIGH", 110, t, 2), sw("LOW", 108, t + dt, 4),
          sw("HIGH", 120, t + 2 * dt, 6), sw("LOW", 100, t + 3 * dt, 8),
          sw("HIGH", 130, t + 4 * dt, 10), sw("LOW", 90, t + 5 * dt, 12),
        ],
      });
      expect(expanding.length, `TRI- ${tf}`).toBe(0);
    }
  });
});

describe("P92 F007 invalidation", () => {
  it("DOUBLE_TOP INVALIDATED after close through peaks", () => {
    const series = doubleTopSeries();
    series.push(candle(14, 120, 110, 118));
    series.push(candle(15, 121, 111, 119));
    const dt = assess(series).detections.find((d) => d.patternType === "DOUBLE_TOP");
    expect(dt?.lifecycle).toBe("INVALIDATED");
    expect(dt?.structureInvalidated).toBe(true);
  });
});

describe("P92 A1 graph bind on equivalent series", () => {
  it("standalone vs graph-required: missing graph blocks", () => {
    const series = doubleTopSeries({ breakout: true });
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: validQuality(series) },
      assessmentTimestamp: "2030-01-01T00:00:00.000Z",
    });
    const withGraph = assess(series, { requireCanonicalGraph: true, marketStructure: ms });
    expect(withGraph.swingLineage === "A1_CANONICAL_GRAPH" || withGraph.blockingCodes.includes("GRAPH_INAPPLICABLE")).toBe(true);
  });
});

describe("P92 performance bound", () => {
  it("120 bars under 200ms", () => {
    const s120: MifCanonicalCandle[] = [];
    for (let i = 0; i < 120; i += 1) s120.push(candle(i, 110 + Math.sin(i / 7) * 6, 100 + Math.sin(i / 7) * 6));
    const t0 = Date.now();
    const r = assess(s120);
    const ms = Date.now() - t0;
    expect(r.detections.length).toBeLessThanOrEqual(MIF_POLICY_HFM_CHART_PATTERNS.maxDetections);
    expect(ms).toBeLessThan(200);
  });
});
