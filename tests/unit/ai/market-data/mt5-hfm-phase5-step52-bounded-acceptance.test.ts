/**
 * Phase 5 Step 5.2 — final bounded acceptance check.
 * Confirmation usable time, current breakout applicability, admitted identity,
 * invalid freshness config, exact replay/sliding assertions.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  baseCanonicalCandle,
  classifyBreakout,
  classifyRange,
  classifyTrend,
  computeAdmittedConsumedSeriesIdentity,
  computeRegimeAuthorityBindDigest,
  mifCandlesToStructureCandles,
  MIF_POLICY_HFM_MARKET_REGIME,
  resolveBreakoutConfirmationUsableTime,
  resolvePatternAtr,
  runMifHfmOpportunityPipelineFromSeries,
  runMifHistoricalReplay,
  type MifCanonicalCandle,
  type MifMarketRegimePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;
const STEP = 3600;

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
  over: Partial<MifCanonicalCandle> = {},
): MifCanonicalCandle {
  const openTimeSec = T0 + index * STEP;
  const mid = (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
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
    timestampNormalizationStatus: "NORMALIZED",
    openTimeUtc: openTimeSec,
    brokerUtcOffsetSec: 0,
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + STEP) * 1000).toISOString(),
    availableAtUtcSec: openTimeSec + STEP,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...over,
  });
}

function policy(over: Partial<MifMarketRegimePolicy> = {}): MifMarketRegimePolicy {
  return {
    ...MIF_POLICY_HFM_MARKET_REGIME,
    atrPeriod: 5,
    lookbackBars: 20,
    minConfirmedSwings: 3,
    minTrendSwingPairs: 1,
    minTrendDisplacementAtr: 2.5,
    maxRangeDisplacementAtr: 0.8,
    minRangeWidthAtr: 0.5,
    maxRangeWidthAtr: 20,
    breakoutBufferAtr: 0.05,
    breakoutConfirmBars: 1,
    breakoutFailBars: 3,
    atrBaselineLookback: 25,
    structurePersistBars: 2,
    ...over,
  };
}

function calmRange(n = 30): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const close = 100 + Math.sin(i / 3) * 0.3;
    out.push(candle(i, close + 0.4, close - 0.4, close));
  }
  return out;
}

function classifySeries(series: MifCanonicalCandle[], p = policy(), consumerAsOfSec?: number | null) {
  const adapted = mifCandlesToStructureCandles({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    includeForming: false,
  });
  expect(adapted.ok).toBe(true);
  const atrRes = resolvePatternAtr({
    candles: adapted.structureCandles,
    period: p.atrPeriod,
    methodId: p.atrMethodId,
  });
  const trend = classifyTrend({
    swings: [],
    candles: adapted.structureCandles,
    atr: atrRes.atr!,
    policy: p,
  });
  const range = classifyRange({
    candles: adapted.structureCandles,
    atr: atrRes.atr!,
    policy: p,
    trend,
  });
  return classifyBreakout({
    candles: adapted.structureCandles,
    atr: atrRes.atr!,
    atrPeriod: p.atrPeriod,
    policy: p,
    range,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    consumerAsOfSec,
  });
}

describe("bounded acceptance — breakout usable time", () => {
  it("known closure + later availability → usable = max(close, avail)", () => {
    const prior = calmRange(30);
    const closeAuth = T0 + 31 * STEP;
    const availLater = closeAuth + 1800;
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5, {
        closeTimeSec: closeAuth,
        availableAtUtcSec: availLater,
        availableAt: new Date(availLater * 1000).toISOString(),
      }),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("CONFIRMED");
    expect(bo.confirmationUsableTime).toBe(availLater);
    expect(bo.confirmationUsableTime).not.toBe(T0 + 31 * STEP);
  });

  it("positive broker offset still yields authoritative usable time", () => {
    const prior = calmRange(30);
    const open = T0 + 31 * STEP;
    const offset = 7200;
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5, {
        brokerUtcOffsetSec: offset,
        openTimeUtc: open,
        closeTimeSec: open + STEP,
        availableAtUtcSec: open + STEP + offset,
        availableAt: new Date((open + STEP + offset) * 1000).toISOString(),
      }),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("CONFIRMED");
    expect(bo.confirmationUsableTime).toBeGreaterThan(open);
  });

  it("negative broker offset still yields authoritative usable time", () => {
    const prior = calmRange(30);
    const open = T0 + 31 * STEP;
    const offset = -3600;
    const closeAuth = open + STEP;
    const avail = closeAuth + offset;
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5, {
        brokerUtcOffsetSec: offset,
        openTimeUtc: open,
        closeTimeSec: closeAuth,
        availableAtUtcSec: avail,
        availableAt: new Date(avail * 1000).toISOString(),
      }),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("CONFIRMED");
    // Usable = max(authoritative close, availability); close dominates when avail is earlier.
    expect(bo.confirmationUsableTime).toBe(Math.max(closeAuth, avail));
  });

  it("missing availability withholds confirmationUsableTime", () => {
    const prior = calmRange(30);
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5, {
        availableAt: null,
        availableAtUtcSec: null,
        availabilityStatus: "UNKNOWN",
      }),
    ];
    const bo = classifySeries(series);
    expect(bo.historicallyConfirmed).toBe(true);
    expect(bo.confirmationUsableTime).toBeNull();
    expect(bo.state).toBe("POTENTIAL");
  });

  it("unsupported closure withholds confirmationUsableTime", () => {
    const prior = calmRange(30);
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5, {
        closeTimeSec: null,
        timebase: "BROKER_SERVER" as never,
        timestampNormalizationStatus: "RAW" as never,
        openTimeUtc: null as unknown as number,
        brokerUtcOffsetSec: null as unknown as number,
        availableAtUtcSec: T0 + 31 * STEP + STEP,
      }),
    ];
    const bo = classifySeries(series);
    expect(bo.confirmationUsableTime).toBeNull();
    expect(bo.state).not.toBe("CONFIRMED");
  });

  it("confirmation after consumer cutoff withholds usable time", () => {
    const prior = calmRange(30);
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5),
    ];
    const cutoff = T0 + 30 * STEP + 100;
    const bo = classifySeries(series, policy(), cutoff);
    expect(bo.historicallyConfirmed).toBe(true);
    expect(bo.confirmationUsableTime).toBeNull();
    expect(bo.state).toBe("POTENTIAL");
  });

  it("historical confirmation then failure retains historicallyConfirmed", () => {
    const series = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5),
      candle(32, 101.0, 99.0, 99.5),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("FAILED");
    expect(bo.historicallyConfirmed).toBe(true);
    expect(bo.confirmationUsableTime).toBeTruthy();
  });

  it("resolveBreakoutConfirmationUsableTime separates open/close/avail/usable", () => {
    const c = candle(10, 101, 99, 100.5, {
      closeTimeSec: T0 + 10 * STEP + STEP,
      availableAtUtcSec: T0 + 10 * STEP + STEP + 600,
    });
    const adapted = mifCandlesToStructureCandles({
      candles: [c],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      includeForming: false,
    });
    const sc = adapted.structureCandles[0]!;
    const r = resolveBreakoutConfirmationUsableTime(sc, "H1");
    expect(r.confirmationOccurrenceOpenTimeSec).toBe(c.openTimeSec);
    expect(r.authoritativeComparableCloseSec).toBe(c.closeTimeSec);
    expect(r.revisionAvailableAtSec).toBe(c.availableAtUtcSec);
    expect(r.confirmationUsableTime).toBe(Math.max(c.closeTimeSec!, c.availableAtUtcSec!));
  });
});

describe("bounded acceptance — current vs historical breakout", () => {
  it("old potential does not block a later independent valid attempt", () => {
    const series = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2), // potential break
      // expire fail window (failBars=3) then rebuild calm and break again
      candle(31, 100.5, 99.7, 100.1),
      candle(32, 100.5, 99.7, 100.1),
      candle(33, 100.5, 99.7, 100.1),
      candle(34, 100.5, 99.7, 100.1),
      ...Array.from({ length: 20 }, (_, k) => {
        const i = 35 + k;
        const close = 100 + Math.sin(k / 3) * 0.3;
        return candle(i, close + 0.4, close - 0.4, close);
      }),
      candle(55, 103.9, 100.2, 103.5),
      candle(56, 104.1, 103.1, 103.8),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("CONFIRMED");
    expect(bo.breakCandleOpenTimeSec).toBe(T0 + 55 * STEP);
  });

  it("expired confirmation window is not current CONFIRMED", () => {
    const series = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5),
      candle(32, 104.0, 103.0, 103.7),
      candle(33, 104.1, 103.1, 103.8),
      candle(34, 104.2, 103.2, 103.9),
      candle(35, 104.3, 103.3, 104.0),
    ];
    const bo = classifySeries(series);
    expect(bo.state).toBe("NONE");
    expect(bo.historicallyConfirmed).toBe(true);
  });
});

describe("bounded acceptance — identity and freshness", () => {
  it("ISO-only availability change alters authority bind digest", () => {
    const a = [candle(0, 101, 99, 100)];
    const b = [
      candle(0, 101, 99, 100, {
        availableAt: "2024-01-01T12:00:00.000Z",
        availableAtUtcSec: null as unknown as number,
      }),
    ];
    expect(computeRegimeAuthorityBindDigest(a)).not.toBe(computeRegimeAuthorityBindDigest(b));
  });

  it("identical admitted series share consumed identity; revision change differs", () => {
    const a = [candle(0, 101, 99, 100), candle(1, 102, 100, 101)];
    const b = [...a];
    const c = [
      candle(0, 101, 99, 100),
      candle(1, 102, 100, 101, { availableAtUtcSec: T0 + 1 * STEP + STEP + 999 }),
    ];
    expect(computeAdmittedConsumedSeriesIdentity(a)).toBe(computeAdmittedConsumedSeriesIdentity(b));
    expect(computeAdmittedConsumedSeriesIdentity(a)).not.toBe(computeAdmittedConsumedSeriesIdentity(c));
  });

  it("strict graph + STANDALONE selection is blocked", () => {
    const candles = calmRange(40).map((c, i) =>
      candle(i, c.high + i * 0.2, c.low + i * 0.2, c.close + i * 0.2),
    );
    const asOf = new Date((T0 + 50 * STEP) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: asOf,
    });
    const quality = {
      kind: "step1-data-integrity" as const,
      assessment: { ...integrity, status: "VALID" as const },
    };
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    const regime = assessMifMarketRegime({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      structureMode: "STANDALONE",
      requireAsOfApplicability: true,
      assessmentTimestamp: asOf,
    });
    expect(regime.status).toBe("INSUFFICIENT_DATA");
    expect(regime.structureMode).toBe("NONE");
    expect(regime.blockingCodes.length).toBeGreaterThan(0);
  });

  it("NaN, Infinity, and negative maxCandleAgeSec are invalid freshness", () => {
    const candles = calmRange(20);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      const result = runMifHfmOpportunityPipelineFromSeries(
        {
          providerSymbol: "XAUUSD",
          primaryTimeframe: "H1",
          timeframes: ["H1"],
          series: [{
            timeframe: "H1",
            bars: [],
            candles,
            freshness: "HISTORICAL",
            source: "HFM_MT5",
            newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
          }],
          assessmentTimestamp: new Date((T0 + 30 * STEP) * 1000).toISOString(),
          maxCandleAgeSec: bad,
        },
        { skipProbability: true, skipRanking: true },
      );
      expect(result.failureCodes).toContain("UNKNOWN_FRESHNESS");
      expect(result.resolvedTimeframes).not.toContain("H1");
      expect(result.candidateCount).toBe(0);
    }
  });

  it("omitted maxCandleAgeSec remains distinct from invalid supplied config", () => {
    const candles = calmRange(40).map((c, i) =>
      candle(i, 100 + i * 0.5 + 0.4, 100 + i * 0.5 - 0.4, 100 + i * 0.5),
    );
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: [],
          candles,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        }],
        assessmentTimestamp: new Date((T0 + 50 * STEP) * 1000).toISOString(),
      },
      { skipProbability: true, skipRanking: true },
    );
    expect(result.failureCodes).not.toContain("UNKNOWN_FRESHNESS");
  });
});

describe("bounded acceptance — sliding identity exactness", () => {
  it("sliding window that preserves lookback dependencies keeps occurrence identity", () => {
    const full = [
      ...calmRange(40),
      candle(40, 103.5, 100.2, 103.2),
      candle(41, 103.8, 102.8, 103.5),
    ];
    const slid = full.slice(10);
    const a = classifySeries(full);
    const b = classifySeries(slid);
    expect(a.state).not.toBe("NONE");
    expect(b.state).not.toBe("NONE");
    expect(a.boundary).toBe(b.boundary);
    expect(b.occurrenceIdentity).toBe(a.occurrenceIdentity);
  });

  it("sliding window that removes lookback-required bars drops the attempt", () => {
    const full = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5),
    ];
    const slid = full.slice(15);
    const a = classifySeries(full);
    const b = classifySeries(slid);
    expect(a.state).not.toBe("NONE");
    expect(b.state).toBe("NONE");
    expect(b.insufficientPrior || b.occurrenceIdentity == null).toBe(true);
  });
});

describe("bounded acceptance — replay examines analytical state", () => {
  it("fixed-start replay steps expose regime snapshot fields, not only requestIds", () => {
    const bars = [];
    for (let i = 0; i < 70; i++) {
      const c = 2000 + i * 0.35;
      bars.push({
        time: T0 + i * STEP,
        open: c,
        high: c + 0.5,
        low: c - 0.5,
        close: c + (i % 7 === 3 ? 1.5 : 0),
        tickVolume: 10,
        realVolume: null,
        spread: 2,
        validationStatus: "ok" as const,
        provenance: "native" as const,
      });
    }
    const replay = runMifHistoricalReplay({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars }],
      warmupBars: 40,
      maxSteps: 3,
      stepBars: 5,
    });
    expect(replay.steps.length).toBeGreaterThan(0);
    for (const step of replay.steps) {
      expect(step.requestId).toBeTruthy();
      // Analytical state — not requestId-only proof.
      expect(typeof step.analysisStatus).toBe("string");
      expect(step.analysisStatus.length).toBeGreaterThan(0);
      expect(typeof step.candidateCount).toBe("number");
      expect(Array.isArray(step.failureCodes)).toBe(true);
      expect(step.tipOpenTimeSec).toBeGreaterThan(0);
    }
    // Successive tip advances must change tip time (state progression).
    const tips = replay.steps.map((s) => s.tipOpenTimeSec);
    expect(new Set(tips).size).toBe(tips.length);
  });
});
