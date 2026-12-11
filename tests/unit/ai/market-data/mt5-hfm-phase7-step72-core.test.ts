/**
 * Phase 7 Step 7.2 — A7 core: admission, quality, OHLC, policy, oracles, FORMING, identity.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import {
  assessMifBuyerSellerPressure,
  buildTypedBuyerSellerPressureEvidence,
  candleBuyingPressureScore,
  candleSellingPressureScore,
  classifyPressureOhlcGeometry,
  pressureImbalanceFromScores,
  resolveBuyerSellerPressurePolicy,
  tryResolveBuyerSellerPressurePolicy,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
  MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION,
  adaptBuyerSellerPressureToEvidence,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const T0 = 1_700_000_000;
const STEP = 3600;

function bar(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  opts: Partial<MifCanonicalCandle> & { state?: "CLOSED" | "FORMING" } = {},
): MifCanonicalCandle {
  const openTimeSec = T0 + i * STEP;
  const { state = "CLOSED", tickVolume = 100, ...rest } = opts as {
    state?: "CLOSED" | "FORMING";
    tickVolume?: number | null;
  } & Partial<MifCanonicalCandle>;
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    openTimeUtc: openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open,
    high,
    low,
    close,
    tickVolume,
    realVolume: null,
    spread: 2,
    candleState: state,
    validationStatus: "ok",
    provenance: "fixture",
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: openTimeSec + STEP,
    brokerUtcOffsetSec: 0,
    ...rest,
  } as MifCanonicalCandle;
}

function risingQuiet(n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const o = 2000 + i * 0.05;
    out.push(bar(i, o, o + 0.4, o - 0.4, o + 0.05, { tickVolume: 80 }));
  }
  return out;
}

function seriesBuyers(n = 40): MifCanonicalCandle[] {
  const out = risingQuiet(n - 1);
  const o = 2000 + (n - 2) * 0.05;
  out.push(bar(n - 1, o, o + 8, o - 0.2, o + 7.6, { tickVolume: 90 }));
  return out;
}

function withQuality(series: MifCanonicalCandle[], tf = "H1") {
  const tip = series[series.length - 1]!;
  const q = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    assessmentTimestamp: new Date((tip.closeTimeSec + 60) * 1000).toISOString(),
  });
  return { kind: "step1-data-integrity" as const, assessment: q };
}

function tsAfter(series: MifCanonicalCandle[]): string {
  return new Date((series.at(-1)!.closeTimeSec + 60) * 1000).toISOString();
}

describe("P7-S72 contract versions", () => {
  it("publishes 1.1.1 engine/contract while preserving candle-proxy model id", () => {
    expect(MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION).toBe("1.1.1");
    expect(MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION).toBe("1.1.1");
    expect(MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION).toBe("phase05-candle-proxy-v1");
  });
});

describe("P7-S72 independent oracles", () => {
  it("matches hand CLV/body oracles for H=110 L=100", () => {
    const cases = [
      { open: 102, close: 108, buy: 89, sell: 11, imb: 0.78 },
      { open: 108, close: 102, buy: 11, sell: 89, imb: -0.78 },
      { open: 105, close: 105, buy: 50, sell: 50, imb: 0 },
      { open: 100, close: 110, buy: 100, sell: 0, imb: 1 },
      { open: 110, close: 100, buy: 0, sell: 100, imb: -1 },
    ];
    for (const c of cases) {
      const buy = candleBuyingPressureScore({ open: c.open, high: 110, low: 100, close: c.close });
      const sell = candleSellingPressureScore({ open: c.open, high: 110, low: 100, close: c.close });
      expect(buy).toBe(c.buy);
      expect(sell).toBe(c.sell);
      expect(pressureImbalanceFromScores(buy!, sell!)).toBe(c.imb);
    }
  });

  it("rejects invalid OHLC instead of favorable/neutral scores", () => {
    expect(classifyPressureOhlcGeometry({ open: 105, high: 100, low: 110, close: 105 })).toBe(
      "INVALID",
    );
    expect(candleBuyingPressureScore({ open: 100, high: 110, low: 100, close: 120 })).toBeNull();
    expect(candleBuyingPressureScore({ open: 100, high: 100, low: 100, close: 100 })).toBe(50);
    expect(classifyPressureOhlcGeometry({ open: 100, high: 100, low: 100, close: 100 })).toBe(
      "ZERO_RANGE",
    );
    expect(candleBuyingPressureScore({ open: NaN, high: 110, low: 100, close: 105 })).toBeNull();
    expect(pressureImbalanceFromScores(NaN, 50)).toBeNull();
    expect(pressureImbalanceFromScores(-1, 50)).toBeNull();
  });

  it("scale invariance and dominance thresholds", () => {
    expect(
      candleBuyingPressureScore({ open: 100, high: 110, low: 100, close: 105 }),
    ).toBe(candleBuyingPressureScore({ open: 1000, high: 1100, low: 1000, close: 1050 }));
    expect(pressureImbalanceFromScores(57.4, 42.6)).toBe(0.148);
    expect(pressureImbalanceFromScores(57.5, 42.5)).toBe(0.15);
    expect(pressureImbalanceFromScores(67.5, 32.5)).toBe(0.35);
  });
});

describe("P7-S72 policy validation", () => {
  it("rejects invalid policy overrides", () => {
    expect(tryResolveBuyerSellerPressurePolicy({ atrPeriod: NaN } as never).ok).toBe(false);
    expect(tryResolveBuyerSellerPressurePolicy({ atrPeriod: 1.5 } as never).ok).toBe(false);
    expect(tryResolveBuyerSellerPressurePolicy({ atrPeriod: -1 } as never).ok).toBe(false);
    expect(
      tryResolveBuyerSellerPressurePolicy({
        imbalanceDominanceMin: 0.4,
        imbalanceStrongMin: 0.2,
      } as never).ok,
    ).toBe(false);
    expect(
      tryResolveBuyerSellerPressurePolicy({
        sustainedAgreeMin: 10,
        persistenceBars: 5,
      } as never).ok,
    ).toBe(false);
    expect(tryResolveBuyerSellerPressurePolicy({ minClosedCandles: 2 } as never).ok).toBe(false);
    expect(() => resolveBuyerSellerPressurePolicy({ absorptionMinTickRatio: NaN } as never)).toThrow();
  });
});

describe("P7-S72 quality laundering and detached quality", () => {
  it("never promotes DEGRADED quality to VALID", () => {
    const series = seriesBuyers();
    const q = withQuality(series);
    q.assessment = { ...q.assessment, status: "DEGRADED" };
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.status).toBe("DEGRADED");
    expect(a.status).not.toBe("VALID");
    expect(a.confirmedEligible).toBe(false);
  });

  it("rejects detached quality series", () => {
    const buyers = seriesBuyers();
    const sellers = risingQuiet(40).map((c, i, arr) =>
      i === arr.length - 1
        ? bar(i, c.open, c.open + 0.2, c.open - 8, c.open - 7, { tickVolume: 90 })
        : c,
    );
    const a = assessMifBuyerSellerPressure({
      candles: buyers,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(sellers),
      assessmentTimestamp: tsAfter(buyers),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.confirmedEligible).toBe(false);
    expect(a.diagnosticsSummary).toMatch(/quality series mismatch|detached/i);
  });
});

describe("P7-S72 strict admission and FORMING", () => {
  it("requires explicit cutoff in strict mode", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.confirmedEligible).toBe(false);
  });

  it("does not treat future array tips as confirmed when cutoff excludes them", () => {
    const series = seriesBuyers();
    const earlyCutoff = new Date((series[20]!.closeTimeSec + 60) * 1000).toISOString();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series.slice(0, 21)),
      assessmentTimestamp: earlyCutoff,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    // Quality bind uses full series vs slice — expect fail-closed or admitted prefix only.
    // Prefer withheld confirmed when quality/series disagree.
    expect(a.confirmedEligible).toBe(false);
  });

  it("publishes FORMING descriptive metrics separately from historical CLOSED", () => {
    const closed = seriesBuyers();
    const tipOpen = closed.at(-1)!.open;
    const forming = [
      ...closed.slice(0, -1),
      bar(closed.length - 1, tipOpen, tipOpen + 0.2, tipOpen - 8, tipOpen - 7.5, {
        state: "FORMING",
        tickVolume: 90,
      }),
    ];
    const a = assessMifBuyerSellerPressure({
      candles: forming,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(forming),
      assessmentTimestamp: tsAfter(closed),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.status).toBe("PROVISIONAL");
    expect(a.provisional).toBe(true);
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipPublicationRole).toBe("CURRENT_FORMING_DESCRIPTIVE");
    expect(a.formingTipMetrics).not.toBeNull();
    expect(a.lastConfirmedClosedMetrics).not.toBeNull();
    expect(a.formingTipMetrics!.buyingPressureScore).not.toBe(
      a.lastConfirmedClosedMetrics!.buyingPressureScore,
    );
    expect(a.limitations.some((l) => /FORMING_DESCRIPTIVE|historical_context/i.test(l))).toBe(
      true,
    );
  });
});

describe("P7-S72 identity collision closure", () => {
  it("changes identity when persistence history changes at same tip scores", () => {
    const tipOpen = 2000 + 38 * 0.05;
    const quiet = risingQuiet(39);
    quiet.push(bar(39, tipOpen, tipOpen + 8, tipOpen - 0.2, tipOpen + 7.6, { tickVolume: 90 }));
    const sustained: MifCanonicalCandle[] = [];
    for (let i = 0; i < 39; i++) {
      const o = 2000 + i;
      sustained.push(bar(i, o, o + 5, o - 0.1, o + 4.8, { tickVolume: 200 }));
    }
    sustained.push(
      bar(39, tipOpen, tipOpen + 8, tipOpen - 0.2, tipOpen + 7.6, {
        tickVolume: 90,
        openTimeSec: quiet[39]!.openTimeSec,
        openTimeUtc: quiet[39]!.openTimeUtc,
        closeTimeSec: quiet[39]!.closeTimeSec,
        availableAtUtcSec: quiet[39]!.availableAtUtcSec,
      } as never),
    );
    // Align tip identity fields explicitly
    sustained[39] = {
      ...sustained[39]!,
      openTimeSec: quiet[39]!.openTimeSec,
      openTimeUtc: quiet[39]!.openTimeUtc,
      closeTimeSec: quiet[39]!.closeTimeSec,
      availableAtUtcSec: quiet[39]!.availableAtUtcSec,
      open: quiet[39]!.open,
      high: quiet[39]!.high,
      low: quiet[39]!.low,
      close: quiet[39]!.close,
      tickVolume: quiet[39]!.tickVolume,
    };

    const ts = tsAfter(quiet);
    const aQ = assessMifBuyerSellerPressure({
      candles: quiet,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(quiet),
      assessmentTimestamp: ts,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const aS = assessMifBuyerSellerPressure({
      candles: sustained,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(sustained),
      assessmentTimestamp: ts,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(aQ.buyingPressureScore).toBe(aS.buyingPressureScore);
    expect(aQ.persistence).not.toBe(aS.persistence);
    expect(aQ.inputIdentity).not.toBe(aS.inputIdentity);
  });
});

describe("P7-S72 absorption tip-inclusive baseline", () => {
  it("uses tip-inclusive mean (100x4 + 400 → baseline 160, ratio 2.5)", () => {
    const series = risingQuiet(35);
    for (let i = 0; i < 4; i++) {
      const o = 2000 + (35 + i) * 0.05;
      series.push(bar(35 + i, o, o + 0.3, o - 0.3, o + 0.02, { tickVolume: 100 }));
    }
    const o = 2000 + 39 * 0.05;
    series.push(bar(39, o, o + 0.3, o - 0.3, o + 0.05, { tickVolume: 400 }));
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.absorptionDiagnostics?.baselineSemantics).toBe(
      "TIP_INCLUSIVE_PERSISTENCE_WINDOW_MEAN",
    );
    expect(a.absorptionDiagnostics?.baselineMean).toBeCloseTo(160, 5);
    expect(a.absorptionDiagnostics?.tickActivityRatio).toBeCloseTo(2.5, 5);
    expect(a.absorptionAssessment).toBe("POSSIBLE_ABSORPTION");
  });

  it("exact 1.4 boundary with tip-inclusive baseline 10", () => {
    const series = risingQuiet(35);
    for (let i = 0; i < 4; i++) {
      const o = 2000 + (35 + i) * 0.05;
      series.push(bar(35 + i, o, o + 0.3, o - 0.3, o + 0.02, { tickVolume: 9 }));
    }
    const o = 2000 + 39 * 0.05;
    series.push(bar(39, o, o + 0.3, o - 0.3, o + 0.05, { tickVolume: 14 }));
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.absorptionDiagnostics?.baselineMean).toBeCloseTo(10, 8);
    expect(a.absorptionDiagnostics?.tickActivityRatio).toBeCloseTo(1.4, 8);
  });

  it("missing ATR/volume is INSUFFICIENT_EVIDENCE not NO_ABSORPTION_SIGNAL", () => {
    const series = seriesBuyers().map((c) => ({
      ...c,
      tickVolume: null,
    }));
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.absorptionAssessment).toBe("INSUFFICIENT_EVIDENCE");
  });
});

describe("P7-S72 UME authority", () => {
  it("does not mark blocked assessment CLOSED", () => {
    const series = seriesBuyers();
    const blocked = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: null,
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const ev = adaptBuyerSellerPressureToEvidence(blocked);
    expect(ev.candleStatus).toBeNull();
    expect(ev.direction).toBe("NEUTRAL");
  });

  it("typed evidence withholds unconfirmed pressure", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
    });
    const typed = buildTypedBuyerSellerPressureEvidence(a);
    expect(typed.confirmedEligible).toBe(false);
    expect(typed.limitations).toContain("CONFIRMED_ELIGIBILITY_WITHHELD");
    expect(typed.aggressorSideAvailable).toBe(false);
  });
});
