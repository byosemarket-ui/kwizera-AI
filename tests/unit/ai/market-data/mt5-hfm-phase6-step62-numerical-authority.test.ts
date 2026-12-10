/**
 * Phase 6 Step 6.2 — numerical validation, quality allow-list, prior ATR, structural coherence.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { rateOfChange, wilderRsi } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/indicators.js";
import { assessMifMomentum } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/assess-momentum.js";
import {
  computeAtrSmaOfTr,
  computeDisplacementMetrics,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/metrics.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import { validateMifPriceDisplacementPolicy } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/policies.js";
import { MIF_POLICY_HFM_PRICE_DISPLACEMENT } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/policies.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

function closedBar(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  tfSec = 3600,
): MifCanonicalCandle {
  const openTimeSec = 1_700_000_000 + i * tfSec;
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    openTimeUtc: openTimeSec,
    closeTimeSec: openTimeSec + tfSec,
    open,
    high,
    low,
    close,
    tickVolume: 10 + i,
    realVolume: null,
    spread: 2,
    candleState: "CLOSED",
    validationStatus: "ok",
    provenance: "native",
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: openTimeSec + tfSec,
    brokerUtcOffsetSec: 0,
  } as MifCanonicalCandle;
}

function risingSeries(n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const open = 100 + i * 0.2;
    const close = open + 0.15;
    out.push(closedBar(i, open, close + 0.05, open - 0.05, close));
  }
  return out;
}

function impulseSeries(): MifCanonicalCandle[] {
  const bars = risingSeries(20);
  // Replace tip with strong bullish impulse.
  const i = bars.length - 1;
  const prior = bars[i - 1]!;
  bars[i] = closedBar(i, prior.close, prior.close + 8, prior.close - 0.2, prior.close + 7.5);
  return bars;
}

describe("P6-S62 numerical utilities", () => {
  it("ROC oracles and invalid periods", () => {
    expect(rateOfChange([100, 105], 1).value).toBeCloseTo(5, 10);
    expect(rateOfChange([100, 95], 1).value).toBeCloseTo(-5, 10);
    expect(rateOfChange([100, 100], 1).value).toBe(0);
    expect(rateOfChange([100, 105], Number.NaN).warmUpComplete).toBe(false);
    expect(rateOfChange([100, 105], 1.5).value).toBeNull();
    expect(rateOfChange([100, 105], 1.5).warmUpComplete).toBe(false);
    expect(rateOfChange([100, 105], 0).warmUpComplete).toBe(false);
    expect(rateOfChange([100, 105], -1).warmUpComplete).toBe(false);
  });

  it("Wilder RSI rejects fractional period (P06-F015)", () => {
    const closes = Array.from({ length: 20 }, (_, i) => 100 + i);
    expect(wilderRsi(closes, 1.5).value).toBeNull();
    expect(wilderRsi(closes, 1.5).warmUpComplete).toBe(false);
    expect(wilderRsi(closes, 14).value).toBeGreaterThan(50);
    const flat = Array.from({ length: 20 }, () => 100);
    expect(wilderRsi(flat, 14).value).toBe(50);
  });

  it("policy rejects Infinity minClosedCandles (P06-F016)", () => {
    const v = validateMifPriceDisplacementPolicy({
      ...MIF_POLICY_HFM_PRICE_DISPLACEMENT,
      minClosedCandles: Number.POSITIVE_INFINITY,
    });
    expect(v.ok).toBe(false);
  });
});

describe("P6-S62 quality allow-list and detached quality", () => {
  it("DEGRADED quality yields non-confirmed A6 (P06-F013)", () => {
    const series = impulseSeries();
    const q = assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
    });
    // Force DEGRADED status while keeping identity bind.
    const degraded = {
      ...q,
      status: "DEGRADED" as const,
    };
    const pd = assessMifPriceDisplacement({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: degraded },
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
    });
    expect(pd.confirmedEligible).toBe(false);
    expect(pd.confirmed).toBe(false);
    expect(pd.status).toBe("DEGRADED");
  });

  it("detached VALID quality is rejected (P06-F014)", () => {
    const series = impulseSeries();
    const other = risingSeries(40);
    const q = assessMifDataIntegrity({
      candles: other,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
    });
    const mo = assessMifMomentum({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: q },
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
    });
    expect(mo.status).toBe("INSUFFICIENT_DATA");
    expect(mo.diagnosticsSummary).toMatch(/quality series mismatch/i);
  });
});

describe("P6-S62 prior ATR and structural coherence", () => {
  it("exposes distinct current and prior ATR (P06-F005)", () => {
    const series = impulseSeries();
    const tipIndex = series.length - 1;
    const m = computeDisplacementMetrics({
      candles: series,
      tipIndex,
      atrPeriod: 14,
      atrMethodId: "SMA_OF_TR",
      minBodyAtr: 1,
      minTrueRangeAtr: 1.2,
      minCloseLocation: 0.65,
      structuralBreakBufferAtr: 0.05,
    });
    expect(m).toBeTruthy();
    expect(m!.atr).not.toBeNull();
    expect(m!.priorAtr).not.toBeNull();
    expect(m!.atr).not.toEqual(m!.priorAtr);
    const atrPriorOracle = computeAtrSmaOfTr(series, 14, tipIndex - 1);
    expect(m!.priorAtr).toBeCloseTo(atrPriorOracle!, 8);
  });

  it("rejects bullish tip as SUPPORT structural break (P06-F017)", () => {
    const series = impulseSeries();
    const tipIndex = series.length - 1;
    const tip = series[tipIndex]!;
    const m = computeDisplacementMetrics({
      candles: series,
      tipIndex,
      atrPeriod: 14,
      atrMethodId: "SMA_OF_TR",
      minBodyAtr: 1,
      minTrueRangeAtr: 1.2,
      minCloseLocation: 0.65,
      structuralBreakBufferAtr: 0.05,
      structuralBoundary: {
        price: tip.close + 1,
        side: "SUPPORT",
        refId: "ref-support",
        formedOpenTimeSec: tip.openTimeSec - 7200,
      },
      tipOpenTimeSec: tip.openTimeSec,
      expectedProviderSymbol: "XAUUSD",
      expectedTimeframe: "H1",
    });
    expect(m!.strongCandle).toBe(true);
    expect(m!.structuralBreak).toBe(false);
  });

  it("identity includes structural refId (P06-F018)", () => {
    const series = impulseSeries();
    const q = assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
    });
    const quality = { kind: "step1-data-integrity" as const, assessment: q };
    const a = assessMifPriceDisplacement({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
      marketStructure: {
        assessmentId: "ms-a",
        status: "VALID",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        swings: [],
        primaryRef: {
          refId: "ref-A",
          refType: "SWING_HIGH",
          refSide: "SELL_SIDE",
          price: series[series.length - 1]!.close - 2,
          confirmed: true,
          openTimeSec: series[0]!.openTimeSec,
        },
      } as never,
    });
    const b = assessMifPriceDisplacement({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: "2024-01-02T00:00:00.000Z",
      marketStructure: {
        assessmentId: "ms-b",
        status: "VALID",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        swings: [],
        primaryRef: {
          refId: "ref-B",
          refType: "SWING_HIGH",
          refSide: "SELL_SIDE",
          price: series[series.length - 1]!.close - 2,
          confirmed: true,
          openTimeSec: series[0]!.openTimeSec,
        },
      } as never,
    });
    expect(a.inputIdentity).not.toEqual(b.inputIdentity);
  });
});
