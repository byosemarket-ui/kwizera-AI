/**
 * Phase 6 Step 6.2 final closure — A1/A6 refSide + structural authority.
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import { baseCanonicalCandle, type MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index";
import type { MifMarketStructureAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/types.js";

const T0 = 1_700_000_000;
const STEP = 3600;

function auth(t: number) {
  return {
    closeTimeSec: t + STEP,
    availableAtUtcSec: t + STEP,
    availableAt: new Date((t + STEP) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

function swingSeries(n = 60): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * STEP;
    const base = 100 + i * 0.9;
    const bump = i % 5 === 2 ? 2.5 : i % 5 === 4 ? -1.2 : 0;
    const c = base + bump;
    out.push(
      baseCanonicalCandle({
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        openTimeSec: t,
        open: c - 0.2,
        high: c + 1.2,
        low: c - 1.2,
        close: c,
        tickVolume: 10 + i,
        realVolume: null,
        collapsedVolume: null,
        volumeType: "tick",
        candleState: "CLOSED",
        priceBasis: "bid",
        timezoneOffsetSec: null,
        brokerTimestampSec: t,
        receivedAt: null,
        availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar",
        sourceProvenance: "test",
        sourceMode: "HISTORICAL",
        sourceDataQuality: "ok",
        validation: { status: "ok", errors: [], warnings: [] },
        instrument: null,
        ...auth(t),
      }),
    );
  }
  const i = out.length - 1;
  const prior = out[i - 1]!;
  const t = prior.openTimeSec + STEP;
  out[i] = baseCanonicalCandle({
    ...out[i]!,
    openTimeSec: t,
    open: prior.close,
    high: prior.close + 8,
    low: prior.close - 0.2,
    close: prior.close + 7.5,
    ...auth(t),
  });
  return out;
}

function qualityFor(candles: MifCanonicalCandle[], asOf: string) {
  const q = assessMifDataIntegrity({
    candles,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: asOf,
  });
  return { kind: "step1-data-integrity" as const, assessment: { ...q, status: "VALID" as const } };
}

describe("P6-S62 final — A1 refSide maps to RESISTANCE for SWING_HIGH/BUY_SIDE", () => {
  it("genuine assessMifMarketStructure primaryRef → A6 structuralBoundarySide RESISTANCE", () => {
    const candles = swingSeries(62);
    const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + 3600) * 1000).toISOString();
    const quality = qualityFor(candles, asOf);
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    expect(ms.canonicalSwingGraph?.graphIdentity).toBeTruthy();
    const highSwing = ms.swings.find((s) => s.kind === "HIGH" && s.status === "CONFIRMED");
    expect(highSwing).toBeTruthy();
    const msHigh: MifMarketStructureAssessment = {
      ...ms,
      primaryRef: {
        refId: highSwing!.swingId,
        refType: "SWING_HIGH",
        refSide: "BUY_SIDE",
        price: highSwing!.price,
        confirmed: true,
        openTimeSec: highSwing!.openTimeSec,
      },
    };

    const pd = assessMifPriceDisplacement({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      marketStructure: msHigh,
      assessmentTimestamp: asOf,
      requireAsOfApplicability: true,
    });
    expect(pd.metrics?.structuralBoundarySide).toBe("RESISTANCE");
    expect(pd.metrics?.structuralBoundarySide).not.toBe("UNKNOWN");
  });

  it("hand-authored A1 ref preserves BUY_SIDE→RESISTANCE (not UNKNOWN inversion)", () => {
    const candles = swingSeries(40);
    const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + 3600) * 1000).toISOString();
    const quality = qualityFor(candles, asOf);
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    const synthetic: MifMarketStructureAssessment = {
      ...ms,
      primaryRef: {
        refId: ms.primaryRef?.refId ?? "swing-high-test",
        refType: "SWING_HIGH",
        refSide: "BUY_SIDE",
        price: ms.primaryRef?.price ?? candles[30]!.high,
        confirmed: true,
        openTimeSec: candles[10]!.openTimeSec,
      },
      swings: ms.swings.map((s) =>
        s.swingId === ms.primaryRef?.refId
          ? { ...s, evidenceUsableTime: candles[12]!.openTimeSec, sourceRevision: "rev-1" }
          : s,
      ),
    };
    const pd = assessMifPriceDisplacement({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      marketStructure: synthetic,
      assessmentTimestamp: asOf,
      requireAsOfApplicability: true,
    });
    expect(pd.metrics?.structuralBoundarySide).toBe("RESISTANCE");
  });
});

describe("P6-S62 final — structural authority withholds displacement", () => {
  it("missing usable time → no structuralDisplacement", () => {
    const candles = swingSeries(62);
    const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + 3600) * 1000).toISOString();
    const quality = qualityFor(candles, asOf);
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    const noUsable: MifMarketStructureAssessment = {
      ...ms,
      swings: ms.swings.map((s) => ({ ...s, evidenceUsableTime: undefined })),
      canonicalSwingGraph: ms.canonicalSwingGraph
        ? {
            ...ms.canonicalSwingGraph,
            swings: ms.canonicalSwingGraph.swings.map((s) => ({
              ...s,
              evidenceUsableTime: undefined,
            })),
          }
        : ms.canonicalSwingGraph,
    };
    const pd = assessMifPriceDisplacement({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      marketStructure: noUsable,
      assessmentTimestamp: asOf,
      requireAsOfApplicability: true,
    });
    expect(pd.structuralDisplacement).toBe(false);
    expect(pd.metrics?.structuralBreak).toBe(false);
  });
});