/**
 * Phase 7 Step 7.2 — twelve-timeframe matrix, replay, MTF roles, DTI eligibility.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import {
  assessMifBuyerSellerPressure,
  buildMultiTimeframePressureContext,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
const STEP: Record<(typeof TFS)[number], number> = {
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
const T0 = 1_700_000_000;

function bar(
  tf: (typeof TFS)[number],
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  tick = 100,
  state: "CLOSED" | "FORMING" = "CLOSED",
): MifCanonicalCandle {
  const step = STEP[tf];
  const openTimeSec = T0 + i * step;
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
    tickVolume: tick,
    realVolume: null,
    spread: 2,
    candleState: state,
    validationStatus: "ok",
    provenance: "fixture",
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: openTimeSec + step,
    brokerUtcOffsetSec: 0,
  } as MifCanonicalCandle;
}

function buyers(tf: (typeof TFS)[number], n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const o = 2000 + i * 0.05;
    out.push(bar(tf, i, o, o + 0.4, o - 0.4, o + 0.05, 80));
  }
  const o = 2000 + (n - 2) * 0.05;
  out.push(bar(tf, n - 1, o, o + 8, o - 0.2, o + 7.6, 90));
  return out;
}
function sellers(tf: (typeof TFS)[number], n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const o = 2000 - i * 0.05;
    out.push(bar(tf, i, o, o + 0.4, o - 0.4, o - 0.05, 80));
  }
  const o = 2000 - (n - 2) * 0.05;
  out.push(bar(tf, n - 1, o, o + 0.2, o - 8, o - 7.6, 90));
  return out;
}
function balanced(tf: (typeof TFS)[number], n = 40): MifCanonicalCandle[] {
  return Array.from({ length: n }, (_, i) => bar(tf, i, 2000, 2001, 1999, 2000, 50));
}

function withQuality(series: MifCanonicalCandle[], tf: string) {
  const tip = series[series.length - 1]!;
  return {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      assessmentTimestamp: new Date((tip.closeTimeSec + 60) * 1000).toISOString(),
    }),
  };
}

function assess(
  series: MifCanonicalCandle[],
  tf: string,
  strict = true,
) {
  return assessMifBuyerSellerPressure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    quality: withQuality(series, tf),
    assessmentTimestamp: new Date((series.at(-1)!.closeTimeSec + 60) * 1000).toISOString(),
    ...(strict
      ? { requireAsOfApplicability: true, admissionMode: "strict" as const }
      : {}),
  });
}

describe("P7-S72 twelve-timeframe matrix", () => {
  for (const tf of TFS) {
    it(`${tf}: buyer / seller / balanced / insufficient`, () => {
      const b = assess(buyers(tf), tf);
      const s = assess(sellers(tf), tf);
      const bal = assess(balanced(tf), tf);
      const insuf = assess(buyers(tf, 5), tf);
      expect(b.dominantSide).toBe("BUYERS_DOMINANT");
      expect(s.dominantSide).toBe("SELLERS_DOMINANT");
      expect(bal.dominantSide).toBe("BALANCED");
      expect(insuf.status).toBe("INSUFFICIENT_DATA");
      expect(b.buyingPressureScore).toBe(100);
      expect(s.sellingPressureScore).toBe(100);
      expect(b.sourceObservationRevisionKey).toBeTruthy();
      expect(b.measurablePressure).toBe(true);
      expect(bal.measurablePressure).toBe(true);
      expect(b.persistenceStats?.windowSize).toBe(5);
      const expectedAtr = (13 * 0.8 + 8.2) / 14;
      expect(b.tipMetrics?.atr).toBeCloseTo(expectedAtr, 10);
      expect(b.tipMetrics?.bodyAtr).toBeCloseTo(7.6 / expectedAtr, 10);
      expect(s.tipMetrics?.atr).toBeCloseTo(expectedAtr, 10);
      expect(bal.tipMetrics?.atr).toBe(2);
      expect(bal.buyingPressureScore).toBe(50);
      expect(bal.sellingPressureScore).toBe(50);
      expect(bal.pressureImbalance).toBe(0);
      // D1/W1 may withhold continuity; still publish exact tip scores when admitted.
      if (tf !== "D1" && tf !== "W1") {
        expect(b.confirmedEligible).toBe(true);
      }
    });
  }
});

describe("P7-S72 MTF role coverage", () => {
  it("marks M3/H2/H6/H12 unassigned and W1 macro; bias uses confirmed frames only", () => {
    const h1 = assess(buyers("H1"), "H1");
    const cutoff = h1.consumerAsOfSec!;
    const m3 = {
      ...assess(buyers("M3"), "M3"),
      timeframe: "M3",
      consumerAsOfSec: cutoff,
      currentFresh: true,
      confirmedEligible: true,
    };
    const w1 = {
      ...assess(buyers("W1"), "W1"),
      timeframe: "W1",
      consumerAsOfSec: cutoff,
      currentFresh: true,
      confirmedEligible: true,
    };
    const mtf = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [{ ...h1, consumerAsOfSec: cutoff, currentFresh: true }, m3, w1],
      consumerAsOfSec: cutoff,
      staleByTimeframe: { H1: false, M3: false, W1: false },
    });
    expect(mtf.frames.find((f) => f.timeframe === "M3")?.roleClass).toBe("UNASSIGNED");
    expect(mtf.frames.find((f) => f.timeframe === "W1")?.roleClass).toBe("MACRO_CONTEXT");
    expect(mtf.higherTimeframeBias).toBe("BUYERS_DOMINANT");
    expect(mtf.notes.some((n) => /UNASSIGNED|MACRO_CONTEXT|freshness/i.test(n))).toBe(true);
  });
});

describe("P7-S72 sliding replay without look-ahead", () => {
  it("earlier cutoff with full array does not admit future tips", () => {
    const series = buyers("H1", 45);
    const mid = series[24]!;
    const cutoff = new Date((mid.closeTimeSec + 60) * 1000).toISOString();
    // Quality must bind the series actually assessed — use prefix quality for as-of prefix path.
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
    const aFullSameCutoff = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series, "H1"),
      assessmentTimestamp: cutoff,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(aPrefix.confirmedEligible).toBe(true);
    expect(aFullSameCutoff.confirmedEligible).toBe(true);
    expect(aFullSameCutoff.buyingPressureScore).toBe(aPrefix.buyingPressureScore);
    expect(aFullSameCutoff.sourceObservationRevisionKey).toBe(aPrefix.sourceObservationRevisionKey);
    expect(aFullSameCutoff.consumedSeriesContentIdentity).toBe(aPrefix.consumedSeriesContentIdentity);
    expect(aPrefix.tipMetrics?.openTimeSec).toBe(mid.openTimeSec);
  });
});

describe("P7-S72 DTI pressure eligibility", () => {
  it("skips unconfirmed / provisional pressure and preserves shared displacement skip", () => {
    const pol = resolveDeepTechnicalIntelligencePolicy({});
    const unconfirmed = computeDeepTechnicalConfluence({
      policy: pol,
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
      pressureDirection: "UNKNOWN",
      pressureIds: [],
      pressureSharesCandleBodyGroup: true,
      displacementCountedInCandleBody: false,
    });
    expect(
      unconfirmed.families.find((f) => f.family === "BUYER_SELLER_PRESSURE")?.counted,
    ).toBe(false);

    const skipped = computeDeepTechnicalConfluence({
      policy: pol,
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
      pressureIds: ["bsp:x"],
      pressureSharesCandleBodyGroup: true,
      displacementCountedInCandleBody: true,
    });
    const p = skipped.families.find((f) => f.family === "BUYER_SELLER_PRESSURE");
    expect(p?.counted).toBe(false);
    expect(p?.skipReason).toBe("shared_candle_body_inputs_with_displacement");
  });
});
