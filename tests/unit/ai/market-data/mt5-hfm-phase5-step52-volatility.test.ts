/**
 * Phase 5 Step 5.2 — independent volatility publication (P05-F005/F010).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  baseCanonicalCandle,
  classifyVolatility,
  MIF_POLICY_HFM_MARKET_REGIME,
  mifCandlesToStructureCandles,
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

function highVolSeries(): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < 45; i++) {
    const quiet = i < 35;
    const w = quiet ? 0.3 : 4.0;
    const close = 100 + (quiet ? i * 0.05 : 35 * 0.05 + (i - 35) * 0.2);
    out.push(candle(i, close + w, close - w, close));
  }
  return out;
}

function policy(over: Partial<MifMarketRegimePolicy> = {}): MifMarketRegimePolicy {
  return {
    ...MIF_POLICY_HFM_MARKET_REGIME,
    atrPeriod: 5,
    lookbackBars: 20,
    minConfirmedSwings: 50, // force structure insufficient
    atrBaselineLookback: 40,
    volLowMax: 0.5,
    volNormalMax: 0.8,
    volHighMax: 1.1,
    ...over,
  };
}

describe("Phase 5 Step 5.2 — volatility independence", () => {
  it("publishes volatility evidence when structure is insufficient", () => {
    const series = highVolSeries();
    const integrity = assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.structure).toBe("UNKNOWN");
    expect(r.volatilityEvidence.atr).not.toBeNull();
    expect(r.volatilityEvidence.baselineSampleCount).toBeGreaterThan(0);
    if (r.volatilityEvidence.independentlyApplicable) {
      expect(r.dimensionAvailability.volatility).toBe("AVAILABLE");
      expect(r.volatility).not.toBe("UNKNOWN");
    }
  });

  it("reports baselineSampleCount and treats ratio as ATR ratio not percentile", () => {
    const series = highVolSeries();
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      includeForming: false,
    });
    const atrRes = resolvePatternAtr({
      candles: adapted.structureCandles,
      period: 5,
      methodId: MIF_POLICY_HFM_MARKET_REGIME.atrMethodId,
    });
    const vol = classifyVolatility({
      candles: adapted.structureCandles,
      atr: atrRes.atr!,
      atrPeriod: 5,
      policy: policy({ minConfirmedSwings: 3 }),
    });
    expect(vol.baselineSampleCount).toBeGreaterThan(0);
    expect(vol.atrRatio).not.toBeNull();
    expect(vol.atrRatio!).toBeGreaterThan(0);
    // Ratio scale: not a 0–100 percentile.
    expect(vol.atrRatio!).toBeLessThan(50);
  });

  it("requires baselineSamples.length >= atrPeriod for independentlyApplicable", () => {
    const series = highVolSeries().slice(0, 12);
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      includeForming: false,
    });
    const atrPeriod = 5;
    const atrRes = resolvePatternAtr({
      candles: adapted.structureCandles,
      period: atrPeriod,
      methodId: MIF_POLICY_HFM_MARKET_REGIME.atrMethodId,
    });
    const vol = classifyVolatility({
      candles: adapted.structureCandles,
      atr: atrRes.atr!,
      atrPeriod,
      policy: policy({ minConfirmedSwings: 3, atrBaselineLookback: 40 }),
    });
    if (vol.baselineSampleCount < atrPeriod) {
      expect(vol.independentlyApplicable).toBe(false);
    } else {
      expect(vol.independentlyApplicable).toBe(true);
    }
  });
});
