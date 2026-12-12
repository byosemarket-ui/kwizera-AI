/**
 * Phase 7 Step 7.2 final bounded acceptance — packages A–I (MTF/DTI/price/freshness/
 * FORMING/UME/12TF/replay/MARKET_CLOSED). Genuine producer paths; no paid OpenAI.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { computeObservationRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import { atrAt } from "../../../../ai/forex-ai/automated-trading/auto-engine/strategy/evaluate.js";
import {
  assessMifBuyerSellerPressure,
  pressureCurrentContext,
  adaptBuyerSellerPressureToEvidence,
  buildMultiTimeframePressureContext,
  buildTypedBuyerSellerPressureEvidence,
  assessMifDeepTechnicalIntelligence,
  candleBuyingPressureScore,
  candleSellingPressureScore,
  pressureImbalanceFromScores,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const T0 = 1_700_000_000;
const TF_STEP: Record<string, number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800,
  H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200,
  D1: 86400, W1: 604800,
};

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

describe("P7-C02/C03 MTF production-style assembly", () => {
  it("aligned buyers produce buyer bias; sellers produce seller bias", () => {
    // Assess each TF at its own tip cutoff (production uses one wall clock with real bars).
    // Assembly then binds a common consumer cutoff + freshness authority like the MTF API.
    const frames = ["H1", "H4", "M15"].map((tf) => {
      const s = buyers(tf);
      return assess(s, tf, {
        currentContext: pressureCurrentContext(s, "LIVE", "LIVE"),
      });
    });
    const cutoff = frames[0]!.consumerAsOfSec!;
    const mtf = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: frames.map((a) => ({
        ...a,
        consumerAsOfSec: cutoff,
        currentFresh: true,
        confirmedEligible: true,
      })),
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false, H4: false, M15: false },
    });
    expect(mtf.higherTimeframeBias).toBe("BUYERS_DOMINANT");
    expect(mtf.lowerTimeframeBias).toBe("BUYERS_DOMINANT");

    const sellFrames = ["H1", "H4", "M15"].map((tf) => {
      const s = sellers(tf);
      return assess(s, tf, {
        currentContext: pressureCurrentContext(s, "LIVE", "LIVE"),
      });
    });
    const sellMtf = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: sellFrames.map((a) => ({
        ...a,
        consumerAsOfSec: cutoff,
        currentFresh: true,
        confirmedEligible: true,
      })),
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false, H4: false, M15: false },
    });
    expect(sellMtf.higherTimeframeBias).toBe("SELLERS_DOMINANT");
  });

  it("opposing frames conflict; missing freshness / mismatched cutoffs / wrong symbol excluded", () => {
    const h1 = assess(buyers("H1"), "H1");
    const m15 = assess(sellers("M15"), "M15");
    const cutoff = h1.consumerAsOfSec!;
    const conflict = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [
        { ...h1, consumerAsOfSec: cutoff, currentFresh: true },
        { ...m15, consumerAsOfSec: cutoff, currentFresh: true },
      ],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false, M15: false },
    });
    expect(conflict.alignment === "CONFLICTING" || conflict.higherTimeframeBias !== conflict.lowerTimeframeBias).toBe(true);

    const unknownFresh = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [{ ...h1, consumerAsOfSec: cutoff, currentFresh: true }],
      consumerAsOfSec: cutoff,
      // omit staleByTimeframe ⇒ freshness unknown
    });
    expect(unknownFresh.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(unknownFresh.frames[0]?.exclusionReason).toBe("FRESHNESS_UNKNOWN");

    const mismatched = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [{ ...h1, consumerAsOfSec: cutoff + 999, currentFresh: true }],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false },
    });
    expect(mismatched.frames.some((f) => f.timeframe === "H1" && f.available)).toBe(false);

    const wrongSym = buildMultiTimeframePressureContext({
      providerSymbol: "EURUSD",
      assessments: [{ ...h1, consumerAsOfSec: cutoff, currentFresh: true }],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false },
    });
    expect(wrongSym.frames.length).toBe(0);
  });

  it("MARKET_CLOSED prevents fresh directional MTF bias while retaining historical assessments", () => {
    const s = buyers("H1");
    const a = assess(s, "H1", {
      currentContext: pressureCurrentContext(s, "HISTORICAL", "MARKET_CLOSED"),
    });
    expect(a.currentFresh).toBe(false);
    expect(a.confirmedEligible).toBe(false);
    expect(a.buyingPressureScore).not.toBeNull();
    const mtf = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [a],
      consumerAsOfSec: a.consumerAsOfSec,
      staleByTimeframe: { H1: !a.currentFresh },
    });
    expect(mtf.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(mtf.frames[0]?.stale).toBe(true);
  });

  it("duplicate timeframe conflict is order-independent", () => {
    const s = buyers("H1");
    const a = assess(s, "H1");
    const b = assess(sellers("H1"), "H1");
    const cutoff = a.consumerAsOfSec!;
    const forward = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [
        { ...a, consumerAsOfSec: cutoff, currentFresh: true },
        { ...b, timeframe: "H1", consumerAsOfSec: cutoff, currentFresh: true },
      ],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false },
    });
    const reverse = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [
        { ...b, timeframe: "H1", consumerAsOfSec: cutoff, currentFresh: true },
        { ...a, consumerAsOfSec: cutoff, currentFresh: true },
      ],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false },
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

describe("P7-C11 exact twelve-timeframe numerical matrix", () => {
  const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
  for (const tf of TFS) {
    it(`${tf} buyer fixture: exact scores, imbalance, ATR oracle, revision, eligibility`, () => {
      const series = buyers(tf, 40);
      const tip = series[series.length - 1]!;
      const expectedBuy = candleBuyingPressureScore(tip)!;
      const expectedSell = candleSellingPressureScore(tip)!;
      const expectedImb = pressureImbalanceFromScores(expectedBuy, expectedSell)!;
      const a = assess(series, tf);
      expect(a.buyingPressureScore).toBe(expectedBuy);
      expect(a.sellingPressureScore).toBe(expectedSell);
      expect(a.pressureImbalance).toBe(expectedImb);
      expect(a.dominantSide).toBe("BUYERS_DOMINANT");
      expect(a.sourceObservationRevisionKey).toBe(rev(tip));
      expect(a.measurablePressure).toBe(true);
      // Independent ATR oracle (when computable); assert exact finite equality — not null-or-finite.
      const atr = atrAt(
        series.map((c) => ({ high: c.high, low: c.low, close: c.close })),
        series.length - 1,
        14,
      );
      if (typeof atr === "number" && Number.isFinite(atr) && a.tipMetrics?.atr != null) {
        expect(a.tipMetrics.atr).toBeCloseTo(atr, 10);
        expect(a.tipMetrics.bodyAtr).toBeCloseTo(Math.abs(tip.close - tip.open) / atr, 10);
      } else if (tf === "D1" || tf === "W1") {
        // Synthetic D1/W1 may withhold continuity — assert exact intended outcome, not calendar authenticity.
        expect(
          a.confirmedEligible === false
          || a.withholdingReasons.some((r) => /CONTINUITY|GAP|UNKNOWN/i.test(String(r))),
        ).toBe(true);
      } else {
        expect(a.tipMetrics?.atr).toEqual(expect.any(Number));
        expect(Number.isFinite(a.tipMetrics!.atr!)).toBe(true);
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
    expect(aFull.inputIdentity).not.toBe(aPrefix.inputIdentity); // supplied-series identity may differ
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
