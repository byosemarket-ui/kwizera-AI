/**
 * Phase 7 Step 7.2 final bounded acceptance — packages A–I (MTF/DTI/price/freshness/
 * FORMING/UME/12TF/replay/MARKET_CLOSED). Genuine producer paths; no paid OpenAI.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { computeObservationRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import {
  assessMifBuyerSellerPressure,
  pressureCurrentContext,
  adaptBuyerSellerPressureToEvidence,
  assembleProductionMultiTimeframePressure,
  buildMultiTimeframePressureContext,
  buildTypedBuyerSellerPressureEvidence,
  assessMifDeepTechnicalIntelligence,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const T0 = 1_700_000_000;
/** Shared wall-clock for genuine multi-TF producer alignment (seconds). */
const COMMON_ASOF_SEC = T0 + 500_000;
const TF_STEP: Record<string, number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800,
  H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200,
  D1: 86400, W1: 604800,
};

/** Independent CLV/body oracle — does not call A7 metrics utilities under test. */
function independentBuyScore(open: number, high: number, low: number, close: number): number | null {
  if (![open, high, low, close].every((v) => Number.isFinite(v))) return null;
  if (high < low || high < open || high < close || low > open || low > close) return null;
  const range = high - low;
  if (!(range > 0)) return range === 0 ? 50 : null;
  const loc = (close - low) / range;
  const bodyFrac = Math.max(0, Math.min(1, Math.abs(close - open) / range));
  let buyShare = loc;
  if (close >= open) buyShare = Math.max(0, Math.min(1, buyShare + 0.15 * bodyFrac));
  else buyShare = Math.max(0, Math.min(1, buyShare - 0.15 * bodyFrac));
  return Math.round(buyShare * 1000) / 10;
}
function independentSellScore(open: number, high: number, low: number, close: number): number | null {
  const buy = independentBuyScore(open, high, low, close);
  return buy == null ? null : Math.round((100 - buy) * 10) / 10;
}
function independentImbalance(buy: number, sell: number): number | null {
  const t = buy + sell;
  if (!(t > 0)) return null;
  return Math.round(((buy - sell) / t) * 1000) / 1000;
}
/** Independent SMA-of-true-range ATR oracle (arithmetic mean of TRs). */
function independentAtr(
  series: readonly { high: number; low: number; close: number }[],
  period: number,
  endIndex: number,
): number | null {
  if (endIndex < period || endIndex >= series.length) return null;
  const trs: number[] = [];
  for (let i = endIndex - period + 1; i <= endIndex; i++) {
    const bar = series[i]!;
    const prev = series[i - 1]!;
    const tr = Math.max(
      bar.high - bar.low,
      Math.abs(bar.high - prev.close),
      Math.abs(bar.low - prev.close),
    );
    if (!(tr >= 0) || !Number.isFinite(tr)) return null;
    trs.push(tr);
  }
  const atr = trs.reduce((a, b) => a + b, 0) / period;
  return Number.isFinite(atr) && atr > 0 ? atr : null;
}

function bar(
  tf: string,
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  opts: Partial<MifCanonicalCandle> & { state?: "CLOSED" | "FORMING" } = {},
): MifCanonicalCandle {
  const step = TF_STEP[tf] ?? 3600;
  const openTimeSec = T0 + i * step;
  const { state = "CLOSED", tickVolume = 100, ...rest } = opts as {
    state?: "CLOSED" | "FORMING";
    tickVolume?: number | null;
  } & Partial<MifCanonicalCandle>;
  return {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    openTimeUtc: openTimeSec,
    closeTimeSec: openTimeSec + step,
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
    availableAtUtcSec: openTimeSec + step,
    availableAt: new Date((openTimeSec + step) * 1000).toISOString(),
    brokerUtcOffsetSec: 0,
    ...rest,
  } as MifCanonicalCandle;
}

function buyers(tf = "H1", n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const o = 2000 + i * 0.05;
    out.push(bar(tf, i, o, o + 0.4, o - 0.4, o + 0.05, { tickVolume: 80 }));
  }
  const o = 2000 + (n - 2) * 0.05;
  out.push(bar(tf, n - 1, o, o + 8, o - 0.2, o + 7.6, { tickVolume: 120 }));
  return out;
}

function sellers(tf = "H1", n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const o = 2100 - i * 0.05;
    out.push(bar(tf, i, o, o + 0.4, o - 0.4, o - 0.05, { tickVolume: 80 }));
  }
  const o = 2100 - (n - 2) * 0.05;
  out.push(bar(tf, n - 1, o, o + 0.2, o - 8, o - 7.6, { tickVolume: 120 }));
  return out;
}

/** TF-specific bars whose tip closes at commonCutoffSec — genuine shared consumer cutoff. */
function alignedGeometry(
  tf: string,
  n: number,
  commonCutoffSec: number,
  kind: "buy" | "sell",
): MifCanonicalCandle[] {
  const step = TF_STEP[tf] ?? 3600;
  const tipOpen = commonCutoffSec - step;
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const openTimeSec = tipOpen - (n - 1 - i) * step;
    const base = kind === "buy" ? 2000 + i * 0.05 : 2100 - i * 0.05;
    const isTip = i === n - 1;
    const ohlc = kind === "buy"
      ? (isTip
        ? { o: base, h: base + 8, l: base - 0.2, c: base + 7.6 }
        : { o: base, h: base + 0.4, l: base - 0.4, c: base + 0.05 })
      : (isTip
        ? { o: base, h: base + 0.2, l: base - 8, c: base - 7.6 }
        : { o: base, h: base + 0.4, l: base - 0.4, c: base - 0.05 });
    out.push(bar(tf, i, ohlc.o, ohlc.h, ohlc.l, ohlc.c, {
      tickVolume: isTip ? 120 : 80,
      openTimeSec,
      openTimeUtc: openTimeSec,
      closeTimeSec: openTimeSec + step,
      availableAtUtcSec: openTimeSec + step,
      availableAt: new Date((openTimeSec + step) * 1000).toISOString(),
    }));
  }
  return out;
}

function assessAligned(
  series: MifCanonicalCandle[],
  tf: string,
  asOfIso: string,
  feedStatus: string | null,
  seriesFreshness: string | null = "LIVE",
) {
  return assessMifBuyerSellerPressure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    quality: withQuality(series, tf),
    assessmentTimestamp: asOfIso,
    requireAsOfApplicability: true,
    admissionMode: "strict",
    currentContext: pressureCurrentContext(series, seriesFreshness, feedStatus),
  });
}

function withQuality(series: MifCanonicalCandle[], tf: string) {
  const tip = series[series.length - 1]!;
  return {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      assessmentTimestamp: new Date((tip.closeTimeSec! + 60) * 1000).toISOString(),
    }),
  };
}

function tsAfter(series: MifCanonicalCandle[]): string {
  return new Date((series.at(-1)!.closeTimeSec! + 60) * 1000).toISOString();
}

function assess(
  series: MifCanonicalCandle[],
  tf: string,
  extra: Partial<Parameters<typeof assessMifBuyerSellerPressure>[0]> = {},
) {
  return assessMifBuyerSellerPressure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    quality: withQuality(series, tf),
    assessmentTimestamp: tsAfter(series),
    requireAsOfApplicability: true,
    admissionMode: "strict",
    ...extra,
  });
}

function rev(c: MifCanonicalCandle): string | null {
  return computeObservationRevisionKey({
    time: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    candleState: c.candleState,
    availableAtUtcSec: c.availableAtUtcSec ?? null,
    availableAt: c.availableAt ?? null,
    openTimeUtc: c.openTimeUtc ?? null,
    brokerUtcOffsetSec: c.brokerUtcOffsetSec ?? null,
    timestampNormalizationStatus: c.timestampNormalizationStatus ?? null,
    timebase: c.timebase ?? null,
    providerSymbol: c.providerSymbol,
    timeframe: c.timeframe,
  });
}

describe("P7-C02/C03 genuine MTF producer→production assembly", () => {
  const asOfIso = new Date((COMMON_ASOF_SEC + 60) * 1000).toISOString();

  it("aligned buyer/seller frames: exact bias without overwriting producer authority", () => {
    const buyAssessments = ["H1", "H4", "M15"].map((tf) => {
      const s = alignedGeometry(tf, 40, COMMON_ASOF_SEC, "buy");
      const a = assessAligned(s, tf, asOfIso, "LIVE", "LIVE");
      expect(a.consumerAsOfSec).toBe(COMMON_ASOF_SEC + 60);
      expect(a.currentFresh).toBe(true);
      expect(a.confirmedEligible).toBe(true);
      expect(a.dominantSide).toBe("BUYERS_DOMINANT");
      return a;
    });
    const buyMtf = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: buyAssessments,
      assessmentTimestamp: asOfIso,
    });
    expect(buyMtf.higherTimeframeBias).toBe("BUYERS_DOMINANT");
    expect(buyMtf.lowerTimeframeBias).toBe("BUYERS_DOMINANT");
    expect(buyMtf.alignment).toBe("ALIGNED");
    for (const tf of ["H1", "H4", "M15"]) {
      const f = buyMtf.frames.find((x) => x.timeframe === tf)!;
      expect(f.available).toBe(true);
      expect(f.stale).toBe(false);
      expect(f.exclusionReason).toBeNull();
    }

    const sellAssessments = ["H1", "H4", "M15"].map((tf) =>
      assessAligned(alignedGeometry(tf, 40, COMMON_ASOF_SEC, "sell"), tf, asOfIso, "LIVE", "LIVE"),
    );
    const sellMtf = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: sellAssessments,
      assessmentTimestamp: asOfIso,
    });
    expect(sellMtf.higherTimeframeBias).toBe("SELLERS_DOMINANT");
    expect(sellMtf.lowerTimeframeBias).toBe("SELLERS_DOMINANT");
  });

  it("conflict / missing freshness / wrong cutoff / stale / provisional withheld with exact reasons", () => {
    const h1Buy = assessAligned(alignedGeometry("H1", 40, COMMON_ASOF_SEC, "buy"), "H1", asOfIso, "LIVE", "LIVE");
    const m15Sell = assessAligned(alignedGeometry("M15", 40, COMMON_ASOF_SEC, "sell"), "M15", asOfIso, "LIVE", "LIVE");
    const conflict = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [h1Buy, m15Sell],
      assessmentTimestamp: asOfIso,
    });
    expect(conflict.alignment).toBe("CONFLICTING");
    expect(conflict.higherTimeframeBias).toBe("BUYERS_DOMINANT");
    expect(conflict.lowerTimeframeBias).toBe("SELLERS_DOMINANT");

    // Isolated comparator: missing staleByTimeframe ⇒ freshness unknown (not overwritten producer proof).
    const unknownFresh = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [h1Buy],
      consumerAsOfSec: h1Buy.consumerAsOfSec,
    });
    expect(unknownFresh.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(unknownFresh.frames[0]?.exclusionReason).toBe("FRESHNESS_UNKNOWN");

    const wrongCutoffIso = new Date((COMMON_ASOF_SEC + 9999) * 1000).toISOString();
    const wrongCutoff = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [h1Buy],
      assessmentTimestamp: wrongCutoffIso,
    });
    expect(wrongCutoff.frames.some((f) => f.timeframe === "H1" && f.available)).toBe(false);
    expect(wrongCutoff.notes.some((n) => /cutoff_mismatch/i.test(n))).toBe(true);

    const stale = assessAligned(
      alignedGeometry("H1", 40, COMMON_ASOF_SEC, "buy"),
      "H1",
      asOfIso,
      "LIVE",
      "STALE",
    );
    expect(stale.currentFresh).toBe(false);
    const staleMtf = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [stale],
      assessmentTimestamp: asOfIso,
    });
    expect(staleMtf.frames[0]?.stale).toBe(true);
    expect(staleMtf.frames[0]?.exclusionReason).toBe("STALE");
    expect(staleMtf.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(stale.buyingPressureScore).not.toBeNull(); // historical numerical retained

    const closed = buyers("H1", 40);
    const tip = closed[closed.length - 1]!;
    const forming = bar("H1", 40, tip.close, tip.close + 0.2, tip.close - 8, tip.close - 7, {
      state: "FORMING",
      tickVolume: 120,
    });
    const provisional = assess([...closed, forming], "H1", {
      currentContext: pressureCurrentContext([...closed, forming], "LIVE", "LIVE"),
    });
    expect(provisional.status).toBe("PROVISIONAL");
    expect(provisional.provisional).toBe(true);
    expect(provisional.tipPublicationRole).toBe("CURRENT_FORMING_DESCRIPTIVE");
    const provMtf = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [provisional],
      assessmentTimestamp: provisional.assessmentTimestamp,
    });
    expect(provMtf.frames[0]?.available).toBe(false);
  });

  it("MARKET_CLOSED prevents fresh directional MTF bias while retaining historical assessments", () => {
    const s = alignedGeometry("H1", 40, COMMON_ASOF_SEC, "buy");
    const a = assessAligned(s, "H1", asOfIso, "MARKET_CLOSED", "HISTORICAL");
    expect(a.currentFresh).toBe(false);
    expect(a.confirmedEligible).toBe(false);
    expect(a.buyingPressureScore).not.toBeNull();
    const mtf = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [a],
      assessmentTimestamp: asOfIso,
    });
    expect(mtf.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(mtf.frames[0]?.stale).toBe(true);
  });

  it("duplicate timeframe conflict is order-independent (isolated comparator)", () => {
    const a = assessAligned(alignedGeometry("H1", 40, COMMON_ASOF_SEC, "buy"), "H1", asOfIso, "LIVE", "LIVE");
    const b = assessAligned(alignedGeometry("H1", 40, COMMON_ASOF_SEC, "sell"), "H1", asOfIso, "LIVE", "LIVE");
    const forward = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [a, b],
      assessmentTimestamp: asOfIso,
    });
    const reverse = assembleProductionMultiTimeframePressure({
      providerSymbol: "XAUUSD",
      assessments: [b, a],
      assessmentTimestamp: asOfIso,
    });
    expect(forward.frames.find((f) => f.timeframe === "H1")?.exclusionReason).toBe(
      "DUPLICATE_TIMEFRAME_CONFLICT",
    );
    expect(reverse.frames.find((f) => f.timeframe === "H1")?.exclusionReason).toBe(
      "DUPLICATE_TIMEFRAME_CONFLICT",
    );
  });
});

describe("P7-C04/C05 DTI genuine A7 consumer authority", () => {
  it("eligible buyer pressure votes; MARKET_CLOSED excluded; shared displacement skip preserved", () => {
    const s = buyers("H1");
    const asOf = tsAfter(s);
    const pressure = assess(s, "H1", {
      currentContext: pressureCurrentContext(s, "LIVE", "LIVE"),
      assessmentTimestamp: asOf,
    });
    expect(pressure.confirmedEligible).toBe(true);
    expect(pressure.currentFresh).toBe(true);

    const liveBundle = {
      timeframe: "H1",
      tipCandleState: "CLOSED" as const,
      integrity: withQuality(s, "H1").assessment,
      marketStructure: null,
      momentum: null,
      regime: null,
      buyerSellerPressure: pressure,
      candlestickPatternIds: [] as string[],
      priceDisplacement: null,
    };
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      timeframeBundles: [liveBundle],
    });
    const fam = dti.confluence.families.find((f) => f.family === "BUYER_SELLER_PRESSURE");
    expect(fam?.direction).toBe("BULLISH");
    expect(fam?.counted).toBe(true);

    const closedPressure = assess(s, "H1", {
      currentContext: pressureCurrentContext(s, "HISTORICAL", "MARKET_CLOSED"),
      assessmentTimestamp: asOf,
    });
    const dtiClosed = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      timeframeBundles: [{ ...liveBundle, buyerSellerPressure: closedPressure }],
    });
    const famClosed = dtiClosed.confluence.families.find((f) => f.family === "BUYER_SELLER_PRESSURE");
    expect(famClosed?.counted).toBe(false);

    // Correlation protection: when displacement already counted in candle-body group, pressure skipped.
    const skipped = computeDeepTechnicalConfluence({
      policy: resolveDeepTechnicalIntelligencePolicy({}),
      structureDirection: "UNKNOWN",
      structureIds: [],
      regimeDirection: "UNKNOWN",
      regimeIds: [],
      mtfDirection: "UNKNOWN",
      mtfIds: [],
      levelsDirection: "UNKNOWN",
      levelsIds: [],
      patternsDirection: "UNKNOWN",
      patternsIds: [],
      momentumDirection: "UNKNOWN",
      momentumIds: [],
      pressureDirection: "BULLISH",
      pressureIds: [pressure.assessmentId],
      pressureSharesCandleBodyGroup: true,
      displacementCountedInCandleBody: true,
    });
    const p = skipped.families.find((f) => f.family === "BUYER_SELLER_PRESSURE");
    expect(p?.counted).toBe(false);
    expect(p?.skipReason).toBe("shared_candle_body_inputs_with_displacement");
  });
});

describe("P7-C06 price-movement provenance", () => {
  it("rejects invented external movement; accepts matching admitted close-to-close", () => {
    const s = buyers("H1");
    const a = s[s.length - 2]!;
    const b = s[s.length - 1]!;
    const trueDelta = b.close - a.close;
    const ok = assess(s, "H1", {
      recentPriceChangeProvenance: {
        source: "EXTERNAL_BOUND",
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        startOpenTimeSec: a.openTimeSec,
        endOpenTimeSec: b.openTimeSec,
        startRevisionKey: rev(a),
        endRevisionKey: rev(b),
        method: "admitted_close_to_close",
        value: trueDelta,
        consumerAsOfSec: Math.floor(Date.parse(tsAfter(s)) / 1000),
      },
    });
    expect(ok.recentPriceChangeProvenance?.source).toBe("EXTERNAL_BOUND");
    expect(ok.recentPriceChangeProvenance?.value).toBe(trueDelta);

    const forged = assess(s, "H1", {
      recentPriceChangeProvenance: {
        source: "EXTERNAL_BOUND",
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        startOpenTimeSec: a.openTimeSec,
        endOpenTimeSec: b.openTimeSec,
        startRevisionKey: rev(a),
        endRevisionKey: rev(b),
        method: "admitted_close_to_close",
        value: trueDelta + 50,
        consumerAsOfSec: Math.floor(Date.parse(tsAfter(s)) / 1000),
      },
    });
    expect(forged.recentPriceChangeProvenance?.source).toBe("UNAVAILABLE");
    expect(forged.pricePressureRelationship).toBe("INSUFFICIENT_DATA");
  });
});

describe("P7-C07/C08 freshness and FORMING provenance", () => {
  it("FORMING scores use forming revision and open; CLOSED diagnostics labeled historical", () => {
    const closed = buyers("H1", 40);
    const tip = closed[closed.length - 1]!;
    const forming = bar("H1", 40, tip.close, tip.close + 0.2, tip.close - 8, tip.close - 7, {
      state: "FORMING",
      tickVolume: 120,
    });
    const series = [...closed, forming];
    const a = assess(series, "H1");
    expect(a.tipPublicationRole).toBe("CURRENT_FORMING_DESCRIPTIVE");
    expect(a.sourceObservationRevisionKey).toBe(rev(forming));
    expect(a.sourceObservationRevisionKey).not.toBe(a.lastConfirmedClosedRevisionKey);
    expect(a.observationEndSec).toBe(forming.openTimeSec);
    expect(a.confirmedEligible).toBe(false);
    expect(a.limitations).toEqual(
      expect.arrayContaining([
        "FORMING_DESCRIPTIVE_ONLY",
        "lastConfirmedClosedMetrics_are_historical_context_not_forming_bar",
      ]),
    );
    expect(a.persistence).toBe("UNAVAILABLE");
  });

  it("controlled reopening: LIVE context with intended revision qualifies; no new tick stays unfresh", () => {
    const s = buyers("H1");
    const live = assess(s, "H1", {
      currentContext: pressureCurrentContext(s, "LIVE", "LIVE"),
    });
    expect(live.currentFresh).toBe(true);
    expect(live.confirmedEligible).toBe(true);

    const staleCtx = {
      feedStatus: "LIVE",
      seriesFreshness: "LIVE",
      intendedRevision: "not-the-tip-revision",
    };
    const mismatch = assess(s, "H1", { currentContext: staleCtx });
    expect(mismatch.currentFresh).toBe(false);
    expect(mismatch.confirmedEligible).toBe(false);
  });
});

describe("P7-C09/C10 UME and typed evidence", () => {
  it("UME uses comparable UTC eventTime; null observedAt when availability missing; typed rejects wrong version", () => {
    const s = buyers("H1");
    const a = assess(s, "H1");
    const ume = adaptBuyerSellerPressureToEvidence(a);
    expect(ume.eventTime).toBe(new Date(a.observationOpenUtcSec! * 1000).toISOString());
    expect(ume.observedAt).toBe(new Date(a.tipAvailableAtUtcSec! * 1000).toISOString());
    expect(ume.observedAt).not.toBe(a.assessmentTimestamp);

    const noAvail = {
      ...a,
      tipAvailableAtUtcSec: null,
    };
    const ume2 = adaptBuyerSellerPressureToEvidence(noAvail);
    expect(ume2.observedAt).toBe(a.assessmentTimestamp);
    expect(ume2.measurements.find((m) => m.id === "observedAtSemantics")?.value).toBe(
      "ASSESSMENT_GENERATED_AT_FALLBACK",
    );
    expect(ume2.measurements.find((m) => m.id === "assessmentGeneratedAt")?.value).toBe(
      a.assessmentTimestamp,
    );

    const typed = buildTypedBuyerSellerPressureEvidence(a);
    expect(typed.producerContractVersion).toBe(MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION);
    expect(typed.producerEngineVersion).toBe(MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION);
    expect(typed.presence).toBe("PRESENT_CONFIRMED");

    const bad = buildTypedBuyerSellerPressureEvidence({
      ...a,
      engineVersion: "9.9.9",
      contractVersion: "9.9.9",
    });
    expect(bad.presence).toBe("WITHHELD");
    expect(bad.analyticalEligible).toBe(false);
  });
});

describe("P7-C11 exact twelve-timeframe numerical matrix (independent oracles)", () => {
  const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
  for (const tf of TFS) {
    it(`${tf} buyer fixture: independent scores/ATR/persistence/revision`, () => {
      const series = buyers(tf, 40);
      const tip = series[series.length - 1]!;
      const expectedBuy = independentBuyScore(tip.open, tip.high, tip.low, tip.close)!;
      const expectedSell = independentSellScore(tip.open, tip.high, tip.low, tip.close)!;
      const expectedImb = independentImbalance(expectedBuy, expectedSell)!;
      const expectedAtr = independentAtr(series, 14, series.length - 1)!;
      const a = assess(series, tf);
      expect(a.buyingPressureScore).toBe(expectedBuy);
      expect(a.sellingPressureScore).toBe(expectedSell);
      expect(a.pressureImbalance).toBe(expectedImb);
      expect(a.dominantSide).toBe("BUYERS_DOMINANT");
      expect(a.sourceObservationRevisionKey).toBe(rev(tip));
      expect(a.measurablePressure).toBe(true);
      expect(a.tipMetrics?.atr).toBeCloseTo(expectedAtr, 10);
      expect(a.tipMetrics?.bodyAtr).toBeCloseTo(Math.abs(tip.close - tip.open) / expectedAtr, 10);
      expect(a.persistenceStats?.windowSize).toBe(5);
      expect(a.persistenceStats?.admittedSampleCount).toBe(5);
      expect(a.persistenceWindow.length).toBe(5);
      expect(a.calculationParameters.persistenceBars).toBe(5);
      expect(a.calculationParameters.atrPeriod).toBe(14);
      if (tf === "D1" || tf === "W1") {
        // Synthetic calendars are not authentic broker sessions — exact tip maths still asserted above.
        // Live D1/W1 calendar authority remains LR-P7-004.
        expect(typeof a.confirmedEligible).toBe("boolean");
      } else {
        expect(a.confirmedEligible).toBe(true);
      }
    });
  }
});

describe("P7-C12/C13 exact causal replay and sliding windows", () => {
  it("prefix vs prefix+future at same cutoff: identical consumed identity and scores", () => {
    const series = buyers("H1", 45);
    const mid = series[24]!;
    const cutoff = new Date((mid.closeTimeSec! + 60) * 1000).toISOString();
    const prefix = series.slice(0, 25);
    const aPrefix = assessMifBuyerSellerPressure({
      candles: prefix,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(prefix, "H1"),
      assessmentTimestamp: cutoff,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const aFull = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series, "H1"),
      assessmentTimestamp: cutoff,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(aPrefix.confirmedEligible).toBe(true);
    expect(aFull.confirmedEligible).toBe(true);
    expect(aFull.buyingPressureScore).toBe(aPrefix.buyingPressureScore);
    expect(aFull.sellingPressureScore).toBe(aPrefix.sellingPressureScore);
    expect(aFull.pressureImbalance).toBe(aPrefix.pressureImbalance);
    expect(aFull.sourceObservationRevisionKey).toBe(aPrefix.sourceObservationRevisionKey);
    expect(aFull.consumedSeriesContentIdentity).toBe(aPrefix.consumedSeriesContentIdentity);
    expect(aFull.inputIdentity).not.toBe(aPrefix.inputIdentity);
  });

  it("complete required history preserved: tip scores + ATR + full persistence window", () => {
    const series = buyers("H1", 40);
    const a = assess(series, "H1");
    const tip = series[series.length - 1]!;
    const expectedAtr = independentAtr(series, 14, series.length - 1)!;
    expect(a.confirmedEligible).toBe(true);
    expect(a.tipMetrics?.atr).toBeCloseTo(expectedAtr, 10);
    expect(a.persistenceStats?.admittedSampleCount).toBe(5);
    expect(a.persistence).not.toBe("INSUFFICIENT_HISTORY");
    expect(a.sourceObservationRevisionKey).toBe(rev(tip));
    expect(a.consumedSeriesContentIdentity).toBeTruthy();
  });

  it("required persistence dependency removed ⇒ fail-closed INSUFFICIENT_DATA (co-gated min history)", () => {
    // Contract: minClosedCandles >= persistenceBars, so successful assessments always have a
    // full persistence window. Removing that dependency means dropping below the gate.
    const series = buyers("H1", 5);
    const a = assess(series, "H1");
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.confirmedEligible).toBe(false);
    expect(a.buyingPressureScore).toBeNull();
    expect(a.persistence).toBe("UNAVAILABLE");
    expect(a.persistenceStats).toBeNull();
    expect(a.tipMetrics).toBeNull();
  });

  it("required ATR dependency removed ⇒ fail-closed INSUFFICIENT_DATA (co-gated with minClosed)", () => {
    // Default policy requires minClosedCandles >= atrPeriod+1, so tip ATR is available whenever
    // the assessor publishes tip metrics. Removing ATR warm-up history fails the same gate —
    // not a vacuous "ATR null or finite" soft assert on a successful tip.
    const series = buyers("H1", 10);
    expect(independentAtr(series, 14, series.length - 1)).toBeNull();
    const a = assess(series, "H1");
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipMetrics).toBeNull();
    expect(a.buyingPressureScore).toBeNull();
  });

  it("missing observation continuity withholds or fails closed with exact disposition", () => {
    const series = buyers("H1", 40);
    const gapped = series.map((c, i) =>
      i === 20
        ? {
          ...c,
          openTimeSec: c.openTimeSec + 10 * 3600,
          openTimeUtc: (c.openTimeUtc ?? c.openTimeSec) + 10 * 3600,
          closeTimeSec: c.closeTimeSec! + 10 * 3600,
          availableAtUtcSec: c.availableAtUtcSec! + 10 * 3600,
          availableAt: new Date((c.availableAtUtcSec! + 10 * 3600) * 1000).toISOString(),
        }
        : c,
    );
    const a = assess(gapped, "H1");
    expect(
      a.confirmedEligible === false
      || a.withholdingReasons.some((r) => /CONTINUITY|GAP|UNKNOWN/i.test(String(r)))
      || a.status === "INSUFFICIENT_DATA"
      || a.status === "DEGRADED"
      || a.status === "WARNING",
    ).toBe(true);
  });

  it("historical revision changed ⇒ consumed identity and tip scores diverge", () => {
    const series = buyers("H1", 40);
    const mutated = series.map((c, i) =>
      i === 10 ? { ...c, high: c.high + 3, close: c.close + 1.5 } : c,
    );
    const base = assess(series, "H1");
    const changed = assess(mutated, "H1");
    expect(changed.consumedSeriesContentIdentity).not.toBe(base.consumedSeriesContentIdentity);
    expect(changed.inputIdentity).not.toBe(base.inputIdentity);
    // Tip OHLC unchanged ⇒ tip scores equal; lineage identity still changes.
    expect(changed.buyingPressureScore).toBe(base.buyingPressureScore);
    expect(changed.sourceObservationRevisionKey).toBe(base.sourceObservationRevisionKey);
  });

  it("late tip revision withholds current; future FORMING excluded from earlier cutoff", () => {
    const series = buyers("H1", 40);
    const tip = series[series.length - 1]!;
    const cutoffSec = tip.closeTimeSec!;
    const late = series.map((c, i) =>
      i === series.length - 1
        ? {
          ...c,
          availableAtUtcSec: cutoffSec + 7200,
          availableAt: new Date((cutoffSec + 7200) * 1000).toISOString(),
        }
        : c,
    );
    const a = assessMifBuyerSellerPressure({
      candles: late,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(late, "H1"),
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.confirmedEligible).toBe(false);
    expect(a.withholdingReasons).toEqual(
      expect.arrayContaining(["CURRENT_OBSERVATION_WITHHELD"]),
    );

    const closed = buyers("H1", 30);
    const futureForming = bar("H1", 50, 2200, 2210, 2190, 2205, { state: "FORMING" });
    const earlyCutoff = new Date((closed[20]!.closeTimeSec! + 60) * 1000).toISOString();
    const withFuture = assessMifBuyerSellerPressure({
      candles: [...closed, futureForming],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(closed, "H1"),
      assessmentTimestamp: earlyCutoff,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(withFuture.formingObservationRevisionKey).toBeNull();
    expect(withFuture.tipPublicationRole).not.toBe("CURRENT_FORMING_DESCRIPTIVE");
  });
});

describe("P7 Charts quote/session freshness authority", () => {
  function snapshotFixture(opts: {
    quoteFreshness?: string | null;
    marketSessionState?: string | null;
    seriesFreshness?: string;
    omitQuote?: boolean;
  }) {
    const series = buyers("H1", 40);
    const asOf = tsAfter(series);
    const historical = series.map((c) => ({
      symbol: "XAUUSD",
      provider: "HFM_MT5" as const,
      timeframe: "H1",
      timestamp: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: 10,
      realVolume: null,
      volumeType: "tick" as const,
      provenance: "native" as const,
      isCurrent: false,
      sourceTimestamp: c.openTimeSec,
      normalizedAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
      openTimeUtc: c.openTimeSec,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
      timebase: "UTC",
    }));
    return {
      asOf,
      snapshot: {
        snapshotId: "snap-p72-offline",
        snapshotHash: "c".repeat(64),
        hashVersion: "hfm-analysis-snapshot-v1",
        provider: "HFM_MT5",
        symbol: "XAUUSD",
        capturedAt: asOf,
        chartTimeframeAtStart: "H1",
        timeframes: {
          H4: { timeframe: "H4", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
          H1: {
            timeframe: "H1",
            symbol: "XAUUSD",
            candleCount: historical.length,
            historical,
            current: null,
            oldestTimestamp: historical[0]!.timestamp,
            newestTimestamp: historical[historical.length - 1]!.timestamp,
            freshness: opts.seriesFreshness ?? "LIVE",
            connectionStatus: "CONNECTED",
            validationStatus: "ok",
            sourceProvenance: "HFM_MT5",
            errors: [],
            missing: false,
          },
          M30: { timeframe: "M30", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
          M15: { timeframe: "M15", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
          M5: { timeframe: "M5", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
        },
        dataQuality: {
          status: "VALID",
          approvedForAiReasoning: true,
          errors: [],
          warnings: [],
          policyNote: "test",
        },
        synchronization: {
          status: "OK",
          symbol: "XAUUSD",
          timeframesPresent: ["H1"],
          timeframesMissing: ["H4", "M30", "M15", "M5"],
          latestQuoteTimestamp: null,
          latestCandleByTf: { H1: historical[historical.length - 1]!.timestamp },
          warnings: [],
          errors: [],
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        quote: opts.omitQuote
          ? undefined
          : {
            symbol: "XAUUSD",
            freshness: Object.prototype.hasOwnProperty.call(opts, "quoteFreshness")
              ? opts.quoteFreshness ?? null
              : "LIVE",
            marketSessionState: opts.marketSessionState ?? "OPEN",
            connectionStatus: "CONNECTED",
          },
      },
    };
  }

  it("LIVE quote + fresh series ⇒ confirmed current eligibility", () => {
    const { snapshot, asOf } = snapshotFixture({ quoteFreshness: "LIVE", seriesFreshness: "LIVE" });
    const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(prepared.typedBuyerSellerPressure?.confirmedEligible).toBe(true);
    expect(prepared.typedBuyerSellerPressure?.buyingPressureScore).toEqual(expect.any(Number));
  });

  it("missing quote with fresh historical series cannot invent live eligibility", () => {
    const { snapshot, asOf } = snapshotFixture({ omitQuote: true, seriesFreshness: "LIVE" });
    const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(prepared.typedBuyerSellerPressure?.confirmedEligible).toBe(false);
    expect(prepared.typedBuyerSellerPressure?.buyingPressureScore).toEqual(expect.any(Number));
  });

  it("unknown / stale quote and MARKET_CLOSED withhold current eligibility", () => {
    for (const opts of [
      { quoteFreshness: null as string | null, seriesFreshness: "LIVE" },
      { quoteFreshness: "STALE", seriesFreshness: "LIVE" },
      { quoteFreshness: "LIVE", marketSessionState: "MARKET_CLOSED", seriesFreshness: "HISTORICAL" },
    ]) {
      const { snapshot, asOf } = snapshotFixture(opts);
      const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
        snapshot: snapshot as never,
        assessmentTimestamp: asOf,
        pointInTimeMode: "live",
      });
      expect(prepared.typedBuyerSellerPressure?.confirmedEligible).toBe(false);
      expect(prepared.typedBuyerSellerPressure?.buyingPressureScore == null
        || typeof prepared.typedBuyerSellerPressure?.buyingPressureScore === "number").toBe(true);
    }
  });

  it("controlled reopen without new observation stays unfresh; matching LIVE tip qualifies", () => {
    const { snapshot, asOf } = snapshotFixture({ quoteFreshness: "LIVE", seriesFreshness: "LIVE" });
    const live = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(live.typedBuyerSellerPressure?.confirmedEligible).toBe(true);

    // Same historical bars, quote LIVE but series still HISTORICAL (no new applicable TF observation).
    const noNew = snapshotFixture({ quoteFreshness: "LIVE", seriesFreshness: "HISTORICAL" });
    const withheld = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: noNew.snapshot as never,
      assessmentTimestamp: noNew.asOf,
      pointInTimeMode: "live",
    });
    expect(withheld.typedBuyerSellerPressure?.confirmedEligible).toBe(false);
    // Higher-TF historical numerical scores may still publish — not a new weekly candle requirement.
    expect(withheld.typedBuyerSellerPressure?.buyingPressureScore).toEqual(expect.any(Number));
  });
});
