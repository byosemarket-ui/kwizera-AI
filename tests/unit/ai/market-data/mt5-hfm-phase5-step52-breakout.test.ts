/**
 * Phase 5 Step 5.2 — causal breakout ATR + occurrence identity (P05-F004).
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

function candle(index: number, high: number, low: number, close?: number, over: Partial<MifCanonicalCandle> = {}): MifCanonicalCandle {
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

/** Calm range then UP break + follow-through (+ optional tip extension). */
function breakoutUp(opts: { tipExtra?: number; laterVolSpike?: boolean } = {}): MifCanonicalCandle[] {
  const out = calmRange(30);
  out.push(candle(30, 103.5, 100.2, 103.2));
  out.push(candle(31, 103.8, 102.8, 103.5));
  if (opts.laterVolSpike) {
    out.push(candle(32, 120, 103, 118));
    out.push(candle(33, 125, 115, 122));
  } else {
    out.push(candle(32, 104, 103, 103.7));
    out.push(candle(33, 104.2, 103.2, 103.9));
  }
  for (let k = 0; k < (opts.tipExtra ?? 0); k++) {
    const i = 34 + k;
    out.push(candle(i, 104.5 + k * 0.1, 103.5 + k * 0.1, 104 + k * 0.1));
  }
  return out;
}

/** Mirrored DOWN breakout. */
function breakoutDown(): MifCanonicalCandle[] {
  const out = calmRange(30);
  out.push(candle(30, 99.8, 96.5, 96.8));
  out.push(candle(31, 97.2, 96.2, 96.5));
  out.push(candle(32, 97, 96, 96.3));
  out.push(candle(33, 96.8, 95.8, 96.1));
  return out;
}

function classifyPair(series: MifCanonicalCandle[], p = policy()) {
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
  it("positive paired UP fixtures exist before comparison and share occurrence identity", () => {
    const a = classifyPair(breakoutUp());
    const b = classifyPair(breakoutUp({ laterVolSpike: true }));
    expect(a.state).not.toBe("NONE");
    expect(b.state).not.toBe("NONE");
    expect(a.direction).toBe("UP");
    expect(b.direction).toBe("UP");
    expect(a.breakCandleOpenTimeSec).toBe(T0 + 30 * STEP);
    expect(b.breakCandleOpenTimeSec).toBe(T0 + 30 * STEP);
    expect(a.atrAnchor).not.toBeNull();
    expect(a.boundary).toBe(b.boundary);
    expect(a.atrAnchor).toBe(b.atrAnchor);
    expect(a.buffer).toBe(b.buffer);
    expect(a.occurrenceIdentity).toBeTruthy();
    expect(a.occurrenceIdentity).toBe(b.occurrenceIdentity);
  });

  it("mirrored DOWN breakout produces opposite direction with its own occurrence", () => {
    const up = classifyPair(breakoutUp());
    const down = classifyPair(breakoutDown());
    expect(up.state).not.toBe("NONE");
    expect(down.state).not.toBe("NONE");
    expect(up.direction).toBe("UP");
    expect(down.direction).toBe("DOWN");
    expect(up.occurrenceIdentity).not.toBe(down.occurrenceIdentity);
  });

  it("wick-only and equality closes do not qualify as breakout", () => {
    const prior = calmRange(30);
    const priorHigh = Math.max(...prior.map((c) => c.high));
    const wick = [...prior, candle(30, priorHigh + 2, 99.5, priorHigh)]; // close == priorHigh
    const eq = [...prior, candle(30, priorHigh, 99.5, priorHigh)];
    expect(classifyPair(wick).state).toBe("NONE");
    expect(classifyPair(eq).state).toBe("NONE");
  });

  it("POTENTIAL then CONFIRMED with confirmation usable time", () => {
    const base = calmRange(30);
    const potentialSeries = [...base, candle(30, 103.5, 100.2, 103.2)];
    const confirmedSeries = [
      ...potentialSeries,
      candle(31, 103.8, 102.8, 103.5),
    ];
    const pot = classifyPair(potentialSeries);
    const conf = classifyPair(confirmedSeries);
    expect(pot.state).toBe("POTENTIAL");
    expect(conf.state).toBe("CONFIRMED");
    expect(conf.historicallyConfirmed).toBe(true);
    // Usable time is max(authoritative close, availability), not open time.
    expect(conf.confirmationUsableTime).toBe(T0 + 31 * STEP + STEP);
    expect(pot.occurrenceIdentity).toBe(conf.occurrenceIdentity);
  });

  it("non-consecutive follow-through within fail window can confirm", () => {
    const prior = calmRange(30);
    const priorHigh = Math.max(...prior.map((c) => c.high));
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      // Between fail and confirm thresholds (close == priorHigh).
      candle(31, priorHigh + 0.1, priorHigh - 0.4, priorHigh),
      candle(32, 103.9, 102.5, 103.6),
    ];
    const bo = classifyPair(series);
    expect(bo.state).toBe("CONFIRMED");
    expect(bo.confirmationUsableTime).toBe(T0 + 32 * STEP + STEP);
  });

  it("confirmed then failed retains historicallyConfirmed with FAILED state", () => {
    const series = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5), // confirm
      candle(32, 101.0, 99.0, 99.5), // fail back through boundary
    ];
    const bo = classifyPair(series);
    expect(bo.state).toBe("FAILED");
    expect(bo.historicallyConfirmed).toBe(true);
    expect(bo.confirmationUsableTime).toBe(T0 + 31 * STEP + STEP);
  });

  it("first failed attempt then later valid attempt becomes current", () => {
    const series = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 101.0, 99.0, 99.5), // fail quickly
      // rebuild calm then later break
      candle(32, 100.4, 99.6, 100.0),
      candle(33, 100.5, 99.5, 100.1),
      candle(34, 100.4, 99.6, 100.0),
      candle(35, 100.5, 99.5, 100.0),
      candle(36, 100.4, 99.6, 100.0),
      candle(37, 100.5, 99.5, 100.0),
      candle(38, 100.4, 99.6, 100.0),
      candle(39, 100.5, 99.5, 100.0),
      candle(40, 100.4, 99.6, 100.0),
      candle(41, 100.5, 99.5, 100.0),
      candle(42, 100.4, 99.6, 100.0),
      candle(43, 100.5, 99.5, 100.0),
      candle(44, 100.4, 99.6, 100.0),
      candle(45, 100.5, 99.5, 100.0),
      candle(46, 100.4, 99.6, 100.0),
      candle(47, 100.5, 99.5, 100.0),
      candle(48, 100.4, 99.6, 100.0),
      candle(49, 100.5, 99.5, 100.0),
      candle(50, 100.4, 99.6, 100.0),
      candle(51, 103.8, 100.2, 103.4), // later break
      candle(52, 104.0, 103.0, 103.7),
    ];
    const bo = classifyPair(series);
    expect(bo.state).not.toBe("NONE");
    expect(bo.breakCandleOpenTimeSec).toBe(T0 + 51 * STEP);
    expect(bo.direction).toBe("UP");
  });

  it("quiet next observation after break stays POTENTIAL without inventing confirmation", () => {
    const prior = calmRange(30);
    const priorHigh = Math.max(...prior.map((c) => c.high));
    const series = [
      ...prior,
      candle(30, 103.5, 100.2, 103.2),
      candle(31, priorHigh + 0.1, priorHigh - 0.4, priorHigh),
    ];
    const bo = classifyPair(series);
    expect(bo.state).toBe("POTENTIAL");
    expect(bo.historicallyConfirmed).toBe(false);
    expect(bo.confirmationUsableTime).toBeNull();
  });

  it("fixed-start prefix replay keeps occurrence identity when tip grows within fail window", () => {
    // Base tip already at breakIndex+3 (failBars edge). Grow tip with larger failBars
    // so prior dependencies stay intact and current applicability is preserved.
    const p = policy({ breakoutFailBars: 8 });
    const base = breakoutUp();
    const extended = breakoutUp({ tipExtra: 3 });
    const a = classifyPair(base, p);
    const b = classifyPair(extended, p);
    expect(a.state).not.toBe("NONE");
    expect(b.state).not.toBe("NONE");
    expect(a.breakCandleOpenTimeSec).toBe(b.breakCandleOpenTimeSec);
    expect(a.atrAnchor).toBe(b.atrAnchor);
    expect(a.boundary).toBe(b.boundary);
    expect(a.occurrenceIdentity).toBe(b.occurrenceIdentity);
  });

  it("sliding-window that preserves lookback dependencies keeps occurrence identity", () => {
    // Bars outside the 20-bar lookback do not bind occurrence identity; dropping them
    // must preserve identity. (Removing lookback bars themselves yields insufficientPrior.)
    const full = [
      ...calmRange(40),
      candle(40, 103.5, 100.2, 103.2),
      candle(41, 103.8, 102.8, 103.5),
    ];
    const slid = full.slice(10); // drops bars outside lookback of break@40
    const a = classifyPair(full);
    const b = classifyPair(slid);
    expect(a.state).not.toBe("NONE");
    expect(b.state).not.toBe("NONE");
    expect(a.boundary).toBe(b.boundary);
    expect(a.breakCandleOpenTimeSec).toBe(b.breakCandleOpenTimeSec);
    expect(b.occurrenceIdentity).toBe(a.occurrenceIdentity);
  });

  it("sliding-window that removes lookback-required bars drops the attempt", () => {
    const full = [
      ...calmRange(30),
      candle(30, 103.5, 100.2, 103.2),
      candle(31, 103.8, 102.8, 103.5),
    ];
    const slid = full.slice(15); // leaves < lookbackBars before break
    const a = classifyPair(full);
    const b = classifyPair(slid);
    expect(a.state).not.toBe("NONE");
    expect(b.state).toBe("NONE");
    expect(b.insufficientPrior || b.occurrenceIdentity == null).toBe(true);
  });

  it("marks insufficientPrior / UNAVAILABLE when prior window is shorter than lookbackBars", () => {
    const short = breakoutUp().slice(0, 15);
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
    // Dimension contract: insufficient prior is UNAVAILABLE, not evaluated NONE/AVAILABLE.
    expect(bo.insufficientPrior ? "UNAVAILABLE" : "AVAILABLE").toBe("UNAVAILABLE");
  });

  it("FORMING tip does not create a new CLOSED breakout occurrence", () => {
    const closed = breakoutUp().slice(0, 31);
    const forming = candle(31, 104, 103, 103.7, { candleState: "FORMING" as never });
    const bo = classifyPair([...closed, forming]);
    expect(bo.breakCandleOpenTimeSec).toBe(T0 + 30 * STEP);
    expect(bo.state).toBe("POTENTIAL");
  });
});
