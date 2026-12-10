/**
 * Phase 5 Step 5.2 — quality-series bind, revision fail-closed, as-of, detached quality.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  baseCanonicalCandle,
  MIF_MARKET_REGIME_CONTRACT_VERSION,
  MIF_MARKET_REGIME_ENGINE_VERSION,
  MIF_POLICY_HFM_MARKET_REGIME,
  type MifCanonicalCandle,
  type MifMarketRegimePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;
const STEP = 3600;

function authMeta(t: number) {
  return {
    openTimeUtc: t,
    closeTimeSec: t + STEP,
    availableAtUtcSec: t + STEP,
    availableAt: new Date((t + STEP) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    brokerUtcOffsetSec: 0,
  };
}

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
  state: "CLOSED" | "FORMING" = "CLOSED",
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

function series(n = 50): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.8;
    const bump = i % 5 === 2 ? 2.5 : i % 5 === 4 ? -1.2 : 0;
    const close = base + bump;
    out.push(candle(i, close + 0.6, close - 0.6, close));
  }
  return out;
}

function policy(over: Partial<MifMarketRegimePolicy> = {}): MifMarketRegimePolicy {
  return {
    ...MIF_POLICY_HFM_MARKET_REGIME,
    atrPeriod: 5,
    lookbackBars: 20,
    minConfirmedSwings: 3,
    minTrendSwingPairs: 1,
    minTrendDisplacementAtr: 0.8,
    structurePersistBars: 2,
    atrBaselineLookback: 25,
    ...over,
  };
}

describe("Phase 5 Step 5.2 — authority / quality bind", () => {
  it("emits 1.1.0 contract/engine versions", () => {
    const s = series();
    const integrity = assessMifDataIntegrity({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.contractVersion).toBe(MIF_MARKET_REGIME_CONTRACT_VERSION);
    expect(r.engineVersion).toBe(MIF_MARKET_REGIME_ENGINE_VERSION);
    expect(r.contractVersion).toBe("1.1.0");
  });

  it("rejects detached VALID quality (series mismatch)", () => {
    const s = series();
    const other = series().map((c, i) => candle(i, c.high + 10, c.low + 10, c.close + 10));
    const integrityOther = assessMifDataIntegrity({
      candles: other,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: {
        kind: "step1-data-integrity",
        assessment: { ...integrityOther, status: "VALID" },
      },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.status).toBe("INSUFFICIENT_DATA");
    expect(r.blockingCodes).toContain("QUALITY_SERIES_MISMATCH");
  });

  it("fail-closes on conflicting CLOSED revisions", () => {
    const s = series(40);
    const conflict = [
      ...s,
      candle(10, 999, 998, 998.5), // same openTime as index 10, different OHLC
    ];
    const integrity = assessMifDataIntegrity({
      candles: conflict,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: conflict,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.status).toBe("INSUFFICIENT_DATA");
    expect(r.blockingCodes.some((c) => c === "REVISION_CONFLICT" || c === "ADAPTER_BLOCKED")).toBe(true);
  });

  it("requires as-of when requireCanonicalGraph / requireAsOfApplicability", () => {
    const s = series();
    const integrity = assessMifDataIntegrity({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "not-a-date",
    });
    const r = assessMifMarketRegime({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: "not-a-date",
    });
    expect(r.status).toBe("INSUFFICIENT_DATA");
    expect(r.blockingCodes).toContain("ASOF_REQUIRED");
  });

  it("blocks strict as-of when assessmentTimestamp omitted (no wall-clock default)", () => {
    const s = series().map((c, i) => {
      const t = T0 + i * STEP;
      return { ...c, ...authMeta(t) };
    });
    const integrity = assessMifDataIntegrity({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const r = assessMifMarketRegime({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
    });
    expect(r.blockingCodes).toContain("ASOF_REQUIRED");
  });

  it("rejects same OHLC with different availability under regime authority bind", () => {
    const s = series(45).map((c, i) => {
      const t = T0 + i * STEP;
      return { ...c, ...authMeta(t) };
    });
    const integrity = assessMifDataIntegrity({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-06-01T12:00:00.000Z",
    });
    const shifted = s.map((c) => ({
      ...c,
      availableAtUtcSec: (c.availableAtUtcSec ?? c.openTimeSec) + 7200,
      availableAt: new Date(((c.availableAtUtcSec ?? c.openTimeSec) + 7200) * 1000).toISOString(),
    }));
    const r = assessMifMarketRegime({
      candles: shifted,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      assessmentTimestamp: "2024-06-01T12:00:00.000Z",
    });
    expect(r.status).toBe("INSUFFICIENT_DATA");
    expect(r.blockingCodes).toContain("QUALITY_SERIES_MISMATCH");
  });

  it("strict as-of excludes candles with late revision availability", () => {
    const s = series(40).map((c, i) => {
      const t = T0 + i * STEP;
      return { ...c, ...authMeta(t) };
    });
    const asOfSec = Math.floor(Date.parse("2024-01-01T00:00:00.000Z") / 1000);
    const lateTip = s.length - 1;
    s[lateTip] = {
      ...s[lateTip]!,
      availableAtUtcSec: asOfSec + 7200,
      availableAt: new Date((asOfSec + 7200) * 1000).toISOString(),
    };
    const integrity = assessMifDataIntegrity({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: s,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      requireAsOfApplicability: true,
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.diagnostics?.closedBarCount ?? 0).toBeLessThan(s.length);
  });

  it("excludes FORMING siblings from admitted consumed identity", () => {
    const s = series(42);
    const forming = [
      ...s,
      {
        ...candle(s.length, 200, 198, 199, "FORMING"),
        ...authMeta(T0 + s.length * STEP),
      },
    ];
    const integrity = assessMifDataIntegrity({
      candles: forming,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    const r = assessMifMarketRegime({
      candles: forming,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: policy(),
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "VALID" } },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(r.consumedSeriesIdentity).toBeTruthy();
    expect(r.diagnostics?.closedBarCount).toBe(s.length);
  });
});
