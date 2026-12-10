/**
 * Phase 5 Step 5.2 — causal breakout ATR frozen at prior-window end (P05-F004).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  baseCanonicalCandle,
  classifyBreakout,
  classifyRange,
  classifyTrend,
  mifCandlesToStructureCandles,
  MIF_POLICY_HFM_MARKET_REGIME,
  resolvePatternAtr,
  type MifCanonicalCandle,
  type MifMarketRegimePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;
const STEP = 3600;

function candle(index: number, high: number, low: number, close?: number): MifCanonicalCandle {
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

/** Calm range body then break + follow-through. */
function breakoutPair(laterVolSpike: boolean): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < 30; i++) {
    const close = 100 + Math.sin(i / 3) * 0.3;
    out.push(candle(i, close + 0.4, close - 0.4, close));
  }
  // Break up
  out.push(candle(30, 103.5, 100.2, 103.2));
  out.push(candle(31, 103.8, 102.8, 103.5));
  if (laterVolSpike) {
    // Later tip spike must not change atrAnchor / occurrence of earlier break.
    out.push(candle(32, 120, 103, 118));
    out.push(candle(33, 125, 115, 122));
  } else {
    out.push(candle(32, 104, 103, 103.7));
    out.push(candle(33, 104.2, 103.2, 103.9));
  }
  return out;
}

function classifyPair(series: MifCanonicalCandle[]) {
  const p = policy();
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
  expect(atrRes.atr).toBeTruthy();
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
  });
}

describe("Phase 5 Step 5.2 — causal breakout", () => {
  it("keeps atrAnchor / occurrenceIdentity stable when only later tip bars change", () => {
    const a = classifyPair(breakoutPair(false));
    const b = classifyPair(breakoutPair(true));
    expect(a.state).not.toBe("NONE");
    expect(b.state).not.toBe("NONE");
    expect(a.insufficientPrior).not.toBe(true);
    expect(a.direction).toBe("UP");
    expect(b.direction).toBe("UP");
    expect(a.breakCandleOpenTimeSec).toBe(b.breakCandleOpenTimeSec);
    expect(a.boundary).toBe(b.boundary);
    expect(a.atrAnchor).toBe(b.atrAnchor);
    expect(a.buffer).toBe(b.buffer);
    expect(a.occurrenceIdentity).toBe(b.occurrenceIdentity);
    expect(a.occurrenceIdentity).toBeTruthy();
    expect(a.atrAnchor).not.toBeNull();
  });

  it("marks insufficientPrior when prior window is shorter than lookbackBars", () => {
    const short = breakoutPair(false).slice(0, 22);
    const p = policy({ lookbackBars: 20 });
    const adapted = mifCandlesToStructureCandles({
      candles: short,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      includeForming: false,
    });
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
    const bo = classifyBreakout({
      candles: adapted.structureCandles,
      atr: atrRes.atr!,
      atrPeriod: p.atrPeriod,
      policy: p,
      range,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(bo.insufficientPrior).toBe(true);
    expect(bo.state).toBe("NONE");
  });
});
