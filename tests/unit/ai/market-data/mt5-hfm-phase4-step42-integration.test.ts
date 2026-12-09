/**
 * Phase 4 Step 4.2 — twelve-timeframe A3 outcomes, UME neutrality, Charts typed liquidity.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  baseCanonicalCandle,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { adaptLiquidityReferenceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import type { MifLiquidityReferenceAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";

const T0 = 1_700_000_000;

function authMeta(t: number, step: number) {
  return {
    closeTimeSec: t + step,
    availableAtUtcSec: t + step,
    availableAt: new Date((t + step) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

type CandleOver = Partial<MifCanonicalCandle> & {
  timestampNormalizationStatus?: "NORMALIZED" | "RAW" | null;
  brokerUtcOffsetSec?: number | null;
  openTimeUtc?: number | null;
  availableAtUtcSec?: number | null;
};

function candle(openTimeSec: number, over: CandleOver = {}, step = 3600): MifCanonicalCandle {
  const { openTimeSec: _ignored, ...rest } = over;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    candleState: "CLOSED",
    priceBasis: "bid",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...authMeta(openTimeSec, step),
    ...rest,
    openTimeSec,
  });
}

type Row = { h: number; l: number; c: number; o?: number; state?: "CLOSED" | "FORMING" };

function barsFrom(rows: Row[], step = 3600, tf = "H1"): MifCanonicalCandle[] {
  return rows.map((r, i) => {
    const t = T0 + i * step;
    return candle(t, {
      timeframe: tf,
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      candleState: r.state ?? "CLOSED",
      ...authMeta(t, step),
    }, step);
  });
}

function quality(series: MifCanonicalCandle[], timeframe: string, step: number) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe,
    assessmentTimestamp: new Date((T0 + (series.length + 8) * step) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

function assessRows(rows: Row[], tf = "H1", step = 3600): MifLiquidityReferenceAssessment {
  const bars = barsFrom(rows, step, tf);
  const q = quality(bars, tf, step);
  const asOf = new Date((T0 + (rows.length + 8) * step) * 1000).toISOString();
  const ms = assessMifMarketStructure({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    quality: q,
    assessmentTimestamp: asOf,
  });
  return assessMifLiquidityReference({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    quality: q,
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: asOf,
  });
}

function swingHighThen(tip: Row): Row[] {
  const rows: Row[] = [
    { h: 100, l: 90, c: 95 },
    { h: 110, l: 91, c: 100 },
    { h: 130, l: 92, c: 120 },
    { h: 120, l: 93, c: 110 },
    { h: 119, l: 94, c: 110 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 115, l: 100, c: 108 });
  rows.push(tip);
  return rows;
}

function sellSideReclaimRows(): Row[] {
  const rows: Row[] = [
    { h: 110, l: 100, c: 105 },
    { h: 109, l: 99, c: 104 },
    { h: 108, l: 80, c: 90 },
    { h: 107, l: 95, c: 100 },
    { h: 106, l: 96, c: 101 },
    { h: 105, l: 97, c: 102 },
    { h: 105, l: 98, c: 102 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 104, l: 100, c: 102 });
  rows.push({ h: 103, l: 70, c: 95 });
  return rows;
}

describe("Twelve HFM timeframes A3 path", () => {
  const TF_STEP: Record<string, number> = {
    M1: 60,
    M3: 180,
    M5: 300,
    M15: 900,
    M30: 1800,
    H1: 3600,
    H2: 7200,
    H4: 14400,
    H6: 21600,
    H12: 43200,
    D1: 86400,
    W1: 604800,
  };
  const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;

  for (const tf of TFS) {
    it(`${tf}: exact A3 authority outcome`, () => {
      const step = TF_STEP[tf]!;
      const bars: MifCanonicalCandle[] = [];
      for (let i = 0; i < 48; i++) {
        const t = T0 + i * step;
        const wave = Math.sin(i / 3) * 2;
        bars.push(candle(t, {
          timeframe: tf,
          open: 100 + wave,
          high: 101 + wave + (i % 7 === 3 ? 3 : 0),
          low: 99 + wave - (i % 7 === 5 ? 3 : 0),
          close: 100.2 + wave,
          ...authMeta(t, step),
        }, step));
      }
      const q = quality(bars, tf, step);
      const asOf = new Date((T0 + 70 * step) * 1000).toISOString();
      const ms = assessMifMarketStructure({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: q,
        assessmentTimestamp: asOf,
      });
      const lr = assessMifLiquidityReference({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: q,
        marketStructure: ms,
        requireCanonicalGraph: true,
        assessmentTimestamp: asOf,
      });
      const primaryPrice = 101 + Math.sin(45 / 3) * 2 + 3;
      expect(ms.status).toBe("VALID");
      expect(lr.status).toBe("VALID");
      expect(lr.contractVersion).toBe("1.2.2");
      expect(lr.engineVersion).toBe("1.2.2");
      expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
      expect(lr.historicalCoverageComplete).toBe(true);
      expect(lr.coverageLimitations).toEqual([]);
      expect(lr.references).toHaveLength(14);
      // Historical causal scan retains interactions across the window (not tip-only).
      const reclaimed = lr.references.filter((r) => r.lifecycle === "RECLAIMED");
      expect(reclaimed.length).toBeGreaterThanOrEqual(4);
      expect(lr.references.filter((r) => r.lifecycle === "ACTIVE").length).toBeGreaterThan(0);
      expect(lr.sweepEvents.length).toBeGreaterThanOrEqual(4);
      expect(lr.eligibleSweepEvents.length).toBeGreaterThanOrEqual(4);
      expect(lr.eligibleSweepEvents.every((e) =>
        e.analyticalEligible === true
        && e.reclaim === "YES"
        && e.accepted === false
        && e.temporalOrder === "BEFORE_SWEEP"
        && e.closeState === "CLOSED"
        && e.confirmationStatus === "CONFIRMED"
        && e.provisional === false
        && (e.excursion === "BEYOND_HIGH" || e.excursion === "BEYOND_LOW"),
      )).toBe(true);
      expect(lr.tipObservation).toMatchObject({
        excursion: "NONE",
        reclaim: "UNKNOWN",
        accepted: false,
        closeState: "CLOSED",
        confirmationStatus: "CONFIRMED",
        provisional: false,
      });
      expect(lr.primaryReference).toMatchObject({
        referenceId: `swing-high-${T0 + 45 * step}-45`,
        refSide: "BUY_SIDE",
        refType: "SWING_HIGH",
        lifecycle: "ACTIVE",
        availabilityStatus: "KNOWN",
        provisionalLifecycle: null,
      });
      expect(lr.primaryReference!.price).toBeCloseTo(primaryPrice, 8);
      expect(lr.primaryReference!.earliestUsableTimeSec).toEqual(expect.any(Number));
      expect(lr.doesNotClaimRestingOrders).toBe(true);
      expect(lr.placesOrders).toBe(false);
    });
  }
});

describe("UME directional neutrality", () => {
  it("reference side alone and accepted-through stay NEUTRAL; eligible reclaim sets direction", () => {
    const touch = assessRows(swingHighThen({ h: 130, l: 110, c: 120 }));
    expect(touch.primaryReference?.refSide).toBe("BUY_SIDE");
    expect(touch.eligibleSweepEvents).toHaveLength(0);
    expect(adaptLiquidityReferenceToEvidence(touch).direction).toBe("NEUTRAL");

    const accepted = assessRows(swingHighThen({ h: 140, l: 131, c: 135 }));
    // Accepted-through is retained but never analytically eligible (UME stays NEUTRAL).
    expect(accepted.eligibleSweepEvents).toHaveLength(0);
    const acceptedEvent = accepted.sweepEvents.find((e) => e.accepted && e.reclaim === "NO");
    expect(acceptedEvent?.accepted).toBe(true);
    expect(adaptLiquidityReferenceToEvidence(accepted).direction).toBe("NEUTRAL");

    const buySide = assessRows(swingHighThen({ h: 140, l: 110, c: 120 }));
    expect(buySide.eligibleSweepEvents[0]).toMatchObject({
      refSide: "BUY_SIDE",
      excursion: "BEYOND_HIGH",
      reclaim: "YES",
    });
    expect(adaptLiquidityReferenceToEvidence(buySide).direction).toBe("BEARISH");

    const sellSide = assessRows(sellSideReclaimRows());
    expect(sellSide.eligibleSweepEvents[0]).toMatchObject({
      refSide: "SELL_SIDE",
      excursion: "BEYOND_LOW",
      reclaim: "YES",
    });
    expect(adaptLiquidityReferenceToEvidence(sellSide).direction).toBe("BULLISH");
  });
});

describe("Charts typed liquidity", () => {
  it("structural-evidence-from-snapshot attaches typedLiquidity", () => {
    const mkTf = (tf: string, step: number) => {
      const historical = Array.from({ length: 60 }, (_, i) => {
        const wave = Math.sin(i / 3) * 2;
        return {
          symbol: "XAUUSD",
          provider: "HFM_MT5" as const,
          timeframe: tf,
          timestamp: T0 + i * step,
          open: 2000 + wave,
          high: 2001 + wave + (i % 7 === 3 ? 3 : 0),
          low: 1999 + wave - (i % 7 === 5 ? 3 : 0),
          close: 2000.5 + wave,
          tickVolume: 10,
          realVolume: null,
          volumeType: "tick" as const,
          provenance: "native" as const,
          isCurrent: false,
          sourceTimestamp: T0 + i * step,
          normalizedAt: new Date((T0 + i * step + step) * 1000).toISOString(),
        };
      });
      return {
        timeframe: tf,
        symbol: "XAUUSD",
        historical,
        current: null,
        candleCount: historical.length,
        oldestTimestamp: historical[0]!.timestamp,
        newestTimestamp: historical[historical.length - 1]!.timestamp,
        freshness: "LIVE" as const,
        connectionStatus: "CONNECTED",
        validationStatus: "ok" as const,
        sourceProvenance: "HFM_MT5",
        errors: [],
      };
    };
    const snapshot = {
      snapshotId: "snap-p4",
      snapshotHash: "hash-p4",
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      chartTimeframeAtStart: "H1",
      timeframes: {
        H1: mkTf("H1", 3600),
        H4: mkTf("H4", 14400),
        M30: mkTf("M30", 1800),
        M15: mkTf("M15", 900),
        M5: mkTf("M5", 300),
      },
      quote: {
        symbol: "XAUUSD",
        bid: 2000,
        ask: 2000.1,
        spread: 0.1,
        brokerTimestamp: T0 + 70 * 3600,
        receiveTimestamp: new Date().toISOString(),
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: "VALID",
        approvedForAiReasoning: true,
        errors: [],
        warnings: [],
        policyNote: "test",
      },
      synchronization: {
        status: "VALID",
        symbol: "XAUUSD",
        timeframesPresent: ["H4", "H1", "M30", "M15", "M5"],
        timeframesMissing: [],
        latestQuoteTimestamp: T0 + 70 * 3600,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    } as never;
    const out = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(out.typed).toBeTruthy();
    expect(out.typedLiquidity).toBeTruthy();
    expect(out.typedLiquidity!.contractVersion).toBe("1.2.2");
    expect(out.typedLiquidity!.doesNotClaimRestingOrders).toBe(true);
    expect(out.typedLiquidity!.inferredStructuralReferenceOnly).toBe(true);
    expect(out.typedLiquidity).toHaveProperty("analyticalEligible");
    expect(out.typedLiquidity).toHaveProperty("eligibleSweepEvents");
    expect(out.typedLiquidity).toHaveProperty("primaryReference");
    expect(out.typedLiquidity!.consumedSeriesIdentity).not.toBe(out.typedLiquidity!.inputIdentity);
    expect(out.typedLiquidity!.limitations.join(" ")).toMatch(/doesNotClaimRestingOrders|resting/i);
  });
});

describe("Production series path", () => {
  it("runMifHfmOpportunityPipelineFromSeries keeps A3 sweep evidence and does not trade", () => {
    const rows = sellSideReclaimRows();
    const bars = barsFrom(rows);
    const asOf = new Date((T0 + (rows.length + 8) * 3600) * 1000).toISOString();
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: [],
          candles: bars,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: bars[bars.length - 1]!.openTimeSec,
        }],
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );
    expect(result.placesOrders).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
    expect(result.mutatesBroker).toBe(false);
    expect(result.contextSummary?.hasLiquidityReference).toBe(true);
    const liq = (result.evidenceRefs ?? []).find((e) => e.family === "LIQUIDITY_REFERENCE");
    const candle = (result.evidenceRefs ?? []).find((e) => e.evidenceId === "ls.candle");
    expect(liq?.presence).toBe("PRESENT");
    expect(String(liq?.notes ?? "")).toContain("refSide=SELL_SIDE");
    expect(String(liq?.notes ?? "")).toContain("temporalOrder=BEFORE_SWEEP");
    expect(String(candle?.notes ?? "")).toContain("excursion=BEYOND_LOW");
    expect(String(candle?.notes ?? "")).toContain("againstReferenceId=");
    // One-swing series cannot establish a regime. Evidence still carries the
    // sweep; the production detector withholds the candidate.
    const regimeEv = (result.evidenceRefs ?? []).find((e) => e.evidenceId === "ls.regime");
    expect(result.dataQualityStatus).toBe("WARNING");
    expect(result.analysisStatus).toBe("OK_EMPTY_CANDIDATES");
    expect(regimeEv?.presence).toBe("INVALID");
    expect(regimeEv?.notes).toBe("regime present but unusable status=INSUFFICIENT_DATA");
    expect(result.detection?.candidates ?? []).toEqual([]);
    expect(result.candidateCount).toBe(0);
  });
});
