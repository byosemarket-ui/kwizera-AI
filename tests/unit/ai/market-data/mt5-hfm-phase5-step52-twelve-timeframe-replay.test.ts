/**
 * Phase 5 Step 5.2 — twelve-timeframe A4 regime + fixed-start / sliding replay.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  baseCanonicalCandle,
  buildTypedRegimeEvidence,
  runMifHistoricalReplay,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;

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

function candle(openTimeSec: number, tf: string, step: number, i: number): MifCanonicalCandle {
  const wave = Math.sin(i / 4) * 1.5;
  const close = 100 + wave + i * 0.04;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    open: close - 0.2,
    high: close + 0.8,
    low: close - 0.8,
    close,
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
  });
}

function seriesFor(tf: string, n = 55): MifCanonicalCandle[] {
  const step = TF_STEP[tf]!;
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    out.push(candle(T0 + i * step, tf, step, i));
  }
  return out;
}

describe("Phase 5 Step 5.2 — twelve timeframe regime", () => {
  for (const tf of TFS) {
    it(`${tf}: A4 graph-backed assessment is analytical-eligible`, () => {
      const candles = seriesFor(tf);
      const step = TF_STEP[tf]!;
      const asOf = new Date((T0 + 60 * step) * 1000).toISOString();
      const integrity = assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        assessmentTimestamp: asOf,
      });
      const quality = {
        kind: "step1-data-integrity" as const,
        assessment: { ...integrity, status: "VALID" as const },
      };
      const ms = assessMifMarketStructure({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
      });
      const regime = assessMifMarketRegime({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        marketStructure: ms,
        requireCanonicalGraph: true,
        requireAsOfApplicability: true,
        assessmentTimestamp: asOf,
      });
      const typed = buildTypedRegimeEvidence(regime);
      expect(regime.contractVersion).toBe("1.1.0");
      expect(regime.structureMode).toBe("GRAPH");
      expect(typed?.analyticalEligible).toBe(true);
      expect(typed?.policyId).toBeTruthy();
      // Controlled sine+ramp series: exact dimensional expectations (all 12 TFs).
      expect(regime.status).toBe("WARNING");
      expect(regime.structure).toBe("TRANSITION");
      expect(regime.direction).toBe("NEUTRAL");
      expect(regime.volatility).toBe("NORMAL");
      expect(regime.dimensionAvailability).toEqual({
        trend: "AVAILABLE",
        range: "AVAILABLE",
        breakout: "AVAILABLE",
        volatility: "AVAILABLE",
      });
      expect(regime.breakoutEvidence?.state ?? "NONE").toBe("NONE");
      expect(regime.consumedSeriesIdentity).toBeTruthy();
      expect(regime.inputIdentity).toBeTruthy();
      expect(typed?.volatilityEvidence?.independentlyApplicable).toBe(true);
    });
  }
});

function barsForPipeline(tf: string, n = 80) {
  const step = TF_STEP[tf] ?? 3600;
  const bars = [];
  for (let i = 0; i < n; i++) {
    const c = 2000 + i * 0.35;
    const close = c + (i % 7 === 3 ? 1.8 : 0);
    const open = close - 0.15;
    bars.push({
      time: T0 + i * step,
      open,
      high: Math.max(open, close) + 0.4,
      low: Math.min(open, close) - 0.4,
      close,
      tickVolume: 10 + i,
      realVolume: null,
      spread: 2,
      validationStatus: "ok" as const,
      provenance: "native" as const,
    });
  }
  return bars;
}

describe("Phase 5 Step 5.2 — sliding replay", () => {
  it("fixed-start replay advances deterministically on H1", () => {
    const bars = barsForPipeline("H1", 70);
    const replay = runMifHistoricalReplay({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars }],
      warmupBars: 40,
      maxSteps: 4,
      stepBars: 5,
    });
    expect(replay.steps.length).toBeGreaterThan(0);
    const idsA = replay.steps.map((s) => s.requestId);
    const replayB = runMifHistoricalReplay({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars }],
      warmupBars: 40,
      maxSteps: 4,
      stepBars: 5,
    });
    expect(replayB.steps.map((s) => s.requestId)).toEqual(idsA);
  });
});