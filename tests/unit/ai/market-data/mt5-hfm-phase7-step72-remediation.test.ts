/**
 * Phase 7 Step 7.2 final remediation — F004 revision, current/historical,
 * zero-range, FORMING provenance, absorption, price provenance, MTF, UME.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { computeObservationRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import {
  assessMifBuyerSellerPressure,
  adaptBuyerSellerPressureToEvidence,
  buildMultiTimeframePressureContext,
  buildTypedBuyerSellerPressureEvidence,
  pressureImbalanceFromScores,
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
    availableAt: new Date((openTimeSec + STEP) * 1000).toISOString(),
    brokerUtcOffsetSec: 0,
    ...rest,
  } as MifCanonicalCandle;
}

function seriesBuyers(n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 1; i++) {
    const o = 2000 + i * 0.05;
    out.push(bar(i, o, o + 0.4, o - 0.4, o + 0.05, { tickVolume: 80 }));
  }
  const o = 2000 + (n - 2) * 0.05;
  out.push(bar(n - 1, o, o + 8, o - 0.2, o + 7.6, { tickVolume: 90 }));
  return out;
}

function withQuality(series: MifCanonicalCandle[]) {
  const tip = series[series.length - 1]!;
  return {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: new Date((tip.closeTimeSec! + 60) * 1000).toISOString(),
    }),
  };
}

function tsAfter(series: MifCanonicalCandle[]): string {
  return new Date((series.at(-1)!.closeTimeSec! + 60) * 1000).toISOString();
}

function independentRevision(c: MifCanonicalCandle): string | null {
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

describe("P7-S72 remediation F004 exact observation revision", () => {
  it("publishes non-null repository revision equal to independent canonical key", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const tip = series[series.length - 1]!;
    const expected = independentRevision(tip);
    expect(expected).toBeTruthy();
    expect(a.sourceObservationRevisionKey).toBe(expected);
    expect(a.lastConfirmedClosedRevisionKey).toBe(expected);
    expect(a.confirmedEligible).toBe(true);
    expect(a.sourceObservationRevisionKey).not.toMatch(/^null/);
  });

  it("changes key on OHLC / availability / time authority and stays stable on repeat", () => {
    const base = seriesBuyers();
    const tip = base[base.length - 1]!;
    const ohlcChanged = base.map((c, i) =>
      i === base.length - 1 ? { ...c, close: c.close + 0.5, high: c.high + 0.5 } : c,
    );
    const availChanged = base.map((c, i) =>
      i === base.length - 1
        ? {
          ...c,
          availableAtUtcSec: (c.availableAtUtcSec ?? 0) + 120,
          availableAt: new Date(((c.availableAtUtcSec ?? 0) + 120) * 1000).toISOString(),
        }
        : c,
    );
    const a0 = assessMifBuyerSellerPressure({
      candles: base,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(base),
      assessmentTimestamp: tsAfter(base),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const a1 = assessMifBuyerSellerPressure({
      candles: ohlcChanged,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(ohlcChanged),
      assessmentTimestamp: tsAfter(ohlcChanged),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const a2 = assessMifBuyerSellerPressure({
      candles: availChanged,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(availChanged),
      assessmentTimestamp: tsAfter(availChanged),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const a0b = assessMifBuyerSellerPressure({
      candles: base,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(base),
      assessmentTimestamp: tsAfter(base),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a0.sourceObservationRevisionKey).not.toBe(a1.sourceObservationRevisionKey);
    expect(a0.sourceObservationRevisionKey).not.toBe(a2.sourceObservationRevisionKey);
    expect(a0.sourceObservationRevisionKey).toBe(a0b.sourceObservationRevisionKey);
    expect(a0.inputIdentity).toBe(a0b.inputIdentity);
    expect(independentRevision(tip)).toBe(a0.sourceObservationRevisionKey);
  });

  it("ISO-only availability is supported in revision key", () => {
    const series = seriesBuyers().map((c, i, arr) =>
      i === arr.length - 1
        ? {
          ...c,
          availableAtUtcSec: null,
          availableAt: new Date((c.closeTimeSec!) * 1000).toISOString(),
        }
        : c,
    );
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.sourceObservationRevisionKey).toBeTruthy();
    expect(a.sourceObservationRevisionKey).toBe(independentRevision(series.at(-1)!));
  });

  it("typed and UME preserve producer revision identity", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const typed = buildTypedBuyerSellerPressureEvidence(a);
    const ume = adaptBuyerSellerPressureToEvidence(a);
    expect(typed.observationRevisionKey).toBe(a.sourceObservationRevisionKey);
    expect(typed.confirmedEligible).toBe(true);
    const revMeas = ume.measurements.find(
      (m) => m.name === "sourceObservationRevisionKey" || m.id === "sourceObservationRevisionKey",
    );
    expect(revMeas?.value).toBe(a.sourceObservationRevisionKey);
    expect(ume.observedAt).toBeTruthy();
    expect(ume.observedAt).not.toBe(ume.eventTime);
    expect(ume.score.value).toBeNull();
  });
});

describe("P7-S72 remediation F001/F007 current late revision", () => {
  it("late tip availability withholds current confirmation; older tip stays historical", () => {
    const series = seriesBuyers();
    const tip = series[series.length - 1]!;
    const cutoffSec = tip.closeTimeSec!;
    const late = series.map((c, i) =>
      i === series.length - 1
        ? {
          ...c,
          availableAtUtcSec: cutoffSec + 3600,
          availableAt: new Date((cutoffSec + 3600) * 1000).toISOString(),
        }
        : c,
    );
    const a = assessMifBuyerSellerPressure({
      candles: late,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(late),
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.withholdingReasons).toEqual(
      expect.arrayContaining(["CURRENT_OBSERVATION_WITHHELD", "FUTURE_AVAILABILITY"]),
    );
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipPublicationRole).toBe("WITHHELD");
  });
});

describe("P7-S72 remediation F013 zero-range vs balanced", () => {
  it("zero-range is not measurable confirmed BALANCED", () => {
    const series = Array.from({ length: 40 }, (_, i) => {
      const o = 2000;
      return bar(i, o, o, o, o, { tickVolume: 50 });
    });
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.measurablePressure).toBe(false);
    expect(a.confirmedEligible).toBe(false);
    expect(a.dominantSide).toBe("INSUFFICIENT_EVIDENCE");
    const typed = buildTypedBuyerSellerPressureEvidence(a);
    expect(typed.analyticalEligible).toBe(false);
    expect(typed.measurablePressure).toBe(false);
  });

  it("valid measurable 50/50 remains BALANCED and confirmed when eligible", () => {
    const series = Array.from({ length: 40 }, (_, i) => bar(i, 2000, 2001, 1999, 2000, { tickVolume: 50 }));
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.measurablePressure).toBe(true);
    expect(a.dominantSide).toBe("BALANCED");
    expect(a.buyingPressureScore).toBe(50);
    expect(a.confirmedEligible).toBe(true);
  });

  it("zero imbalance denominator is null", () => {
    expect(pressureImbalanceFromScores(0, 0)).toBeNull();
  });
});

describe("P7-S72 remediation F008 FORMING provenance", () => {
  it("FORMING scores use forming revision; CLOSED context kept separate", () => {
    const closed = seriesBuyers(40);
    const tip = closed[closed.length - 1]!;
    const forming = {
      ...bar(40, tip.close, tip.close + 0.2, tip.close - 8, tip.close - 7, {
        state: "FORMING",
        tickVolume: 120,
      }),
    };
    const series = [...closed, forming];
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.provisional).toBe(true);
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipPublicationRole).toBe("CURRENT_FORMING_DESCRIPTIVE");
    expect(a.formingObservationRevisionKey).toBe(independentRevision(forming));
    expect(a.lastConfirmedClosedRevisionKey).toBe(independentRevision(tip));
    expect(a.sourceObservationRevisionKey).toBe(a.formingObservationRevisionKey);
    expect(a.sourceObservationRevisionKey).not.toBe(a.lastConfirmedClosedRevisionKey);
    expect(a.formingTipMetrics?.openTimeSec).toBe(forming.openTimeSec);
    expect(a.lastConfirmedClosedMetrics?.openTimeSec).toBe(tip.openTimeSec);
  });
});

describe("P7-S72 remediation F015 absorption full-window samples", () => {
  it("tip-inclusive baseline 160/2.5 and exact 1.4 boundary", () => {
    const series = seriesBuyers(40).map((c, i, arr) => {
      if (i >= arr.length - 5 && i < arr.length - 1) return { ...c, tickVolume: 100 };
      if (i === arr.length - 1) return { ...c, tickVolume: 400 };
      return c;
    });
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.absorptionDiagnostics?.requiredTickSampleCount).toBe(5);
    expect(a.absorptionDiagnostics?.baselineMean).toBe(160);
    expect(a.absorptionDiagnostics?.tickActivityRatio).toBe(2.5);

    const eq = seriesBuyers(40).map((c, i, arr) => {
      if (i >= arr.length - 5 && i < arr.length - 1) return { ...c, tickVolume: 9 };
      if (i === arr.length - 1) {
        // small body relative to ATR for absorption eligibility path
        const o = c.open;
        return { ...c, open: o, high: o + 0.05, low: o - 0.05, close: o + 0.01, tickVolume: 14 };
      }
      return c;
    });
    const b = assessMifBuyerSellerPressure({
      candles: eq,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(eq),
      assessmentTimestamp: tsAfter(eq),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(b.absorptionDiagnostics?.baselineMean).toBe(10);
    expect(b.absorptionDiagnostics?.tickActivityRatio).toBe(1.4);
  });

  it("missing tick history is INSUFFICIENT_EVIDENCE not NO_ABSORPTION_SIGNAL", () => {
    const series = seriesBuyers(40).map((c, i, arr) =>
      i === arr.length - 1 ? { ...c, tickVolume: null } : { ...c, tickVolume: null },
    );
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

describe("P7-S72 remediation F016 / F009 / UME", () => {
  it("rejects external price change without admitted revision membership", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
      recentPriceChangeProvenance: {
        value: 5,
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        startOpenTimeSec: series[series.length - 2]!.openTimeSec,
        endOpenTimeSec: series[series.length - 1]!.openTimeSec,
        // missing revision keys
      },
    });
    expect(a.recentPriceChangeProvenance?.source).toBe("UNAVAILABLE");
  });

  it("MTF missing freshness is not confirmed bias; duplicate conflict withheld", () => {
    const series = seriesBuyers();
    const buy = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const unknownFresh = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [buy],
    });
    expect(unknownFresh.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
    expect(unknownFresh.frames[0]?.freshnessKnown).toBe(false);

    const dupConflict = buildMultiTimeframePressureContext({
      providerSymbol: "XAUUSD",
      assessments: [
        buy,
        { ...buy, assessmentId: "other", dominantSide: "SELLERS_DOMINANT", confirmedEligible: true },
      ],
      staleByTimeframe: { H1: false },
    });
    expect(dupConflict.frames[0]?.exclusionReason).toBe("DUPLICATE_TIMEFRAME_CONFLICT");
    expect(dupConflict.higherTimeframeBias).toBe("INSUFFICIENT_EVIDENCE");
  });

  it("UME does not fabricate observedAt from open time", () => {
    const series = seriesBuyers();
    const a = assessMifBuyerSellerPressure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: tsAfter(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    const ume = adaptBuyerSellerPressureToEvidence(a);
    expect(a.tipAvailableAtUtcSec).toBeTruthy();
    expect(ume.observedAt).toBe(new Date(a.tipAvailableAtUtcSec! * 1000).toISOString());
    expect(ume.score.value).toBeNull();
  });
});
