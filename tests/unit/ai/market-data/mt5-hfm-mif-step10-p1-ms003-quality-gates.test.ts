/**
 * Step 10 P1 / MS-003 — quality-aware confirmed-anchor gating for
 * Market Structure, Support/Resistance, and Liquidity Reference (HFM_MT5).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  assessMifSupportResistance,
  baseCanonicalCandle,
  type MifCanonicalCandle,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;
const STEP = 3600;

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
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
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "UTC",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + STEP) * 1000).toISOString(),
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    timestampNormalizationStatus: "NORMALIZED",
    brokerUtcOffsetSec: 0,
    openTimeUtc: openTimeSec,
    availableAtUtcSec: openTimeSec + STEP,
  });
}

function upTrendSeries(n = 60): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 2000 + i * 0.9;
    const bump = i % 5 === 2 ? 3.5 : i % 5 === 4 ? -1.5 : 0;
    const close = base + bump;
    out.push(candle(i, close + 1.2, close - 1.2, close));
  }
  return out;
}

function integrityWithStatus(
  series: MifCanonicalCandle[],
  status: MifStep1DataIntegrityAssessment["status"],
): MifStep1DataIntegrityAssessment {
  const base = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: "2024-01-01T00:00:00.000Z",
  });
  return { ...base, status };
}

describe("Step10 P1 MS-003 — structure quality gates", () => {
  const series = upTrendSeries(60);
  const ts = "2024-01-01T00:00:00.000Z";

  it("VALID preserves confirmed MS / S/R / Liquidity tip anchors when data allows", () => {
    const q = { kind: "step1-data-integrity" as const, assessment: integrityWithStatus(series, "VALID") };
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      assessmentTimestamp: ts,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      assessmentTimestamp: ts,
    });

    expect(["VALID", "WARNING", "INSUFFICIENT_DATA"]).toContain(ms.status);
    expect(ms.placesOrders).toBe(false);
    expect(ms.acceptsForExecution).toBe(false);
    expect(ms.doesNotApproveAiReasoning).toBe(true);
    if (ms.status !== "INSUFFICIENT_DATA") {
      expect(ms.primaryRef).not.toBeNull();
      expect(ms.confirmedSwingCount).toBeGreaterThan(0);
    }
    if (sr.status !== "INSUFFICIENT_DATA" && sr.status !== "BLOCKED") {
      // Phase 3 analytical/display split: primaryBoundary tracks analytical eligibility.
      expect(sr.boundaries.length).toBeGreaterThan(0);
      expect(sr.displayPrimaryBoundary).not.toBeNull();
      expect(sr.analyticalPrimaryBoundary ?? sr.primaryBoundary).not.toBeNull();
    }
    if (lr.status !== "INSUFFICIENT_DATA" && lr.status !== "BLOCKED") {
      expect(lr.primaryReference).not.toBeNull();
      expect(lr.references.length).toBeGreaterThan(0);
      expect(lr.primaryReference?.confirmed).toBe(true);
    }
  });

  it("WARNING retains confirmed path without upgrading to VALID", () => {
    const q = {
      kind: "step1-data-integrity" as const,
      assessment: integrityWithStatus(series, "WARNING"),
    };
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });

    expect(ms.status).not.toBe("VALID");
    expect(["WARNING", "INSUFFICIENT_DATA", "DEGRADED"]).toContain(ms.status);
    if (ms.primaryRef) {
      expect(ms.primaryRef.confirmed).toBe(true);
    }
    if (sr.primaryBoundary) {
      expect(sr.status).toBe("WARNING");
    }
    if (lr.primaryReference) {
      expect(["WARNING", "VALID"]).toContain(lr.status);
      // WARNING quality must not be upgraded away from WARNING when refs exist
      // (STALE tip may also force WARNING — either way not VALID from quality alone)
      expect(lr.status).not.toBe("VALID");
    }
    expect(ms.qualityRef.status).toBe("WARNING");
    expect(sr.qualityRef.status).toBe("WARNING");
    expect(lr.qualityRef.status).toBe("WARNING");
  });

  it("DEGRADED withholds confirmed MS / S/R / Liquidity anchors and events", () => {
    const q = {
      kind: "step1-data-integrity" as const,
      assessment: integrityWithStatus(series, "DEGRADED"),
    };
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      assessmentTimestamp: ts,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      assessmentTimestamp: ts,
    });

    expect(ms.status).toBe("DEGRADED");
    expect(ms.primaryRef).toBeNull();
    expect(ms.swings).toEqual([]);
    expect(ms.events).toEqual([]);
    expect(ms.confirmedSwingCount).toBe(0);
    expect(ms.diagnosticsSummary).toMatch(/DEGRADED|withheld/i);

    expect(sr.status).toBe("DEGRADED");
    expect(sr.primaryBoundary).toBeNull();
    expect(sr.boundaries).toEqual([]);
    expect(sr.diagnosticsSummary).toMatch(/DEGRADED|withheld/i);

    expect(lr.status).toBe("DEGRADED");
    expect(lr.primaryReference).toBeNull();
    expect(lr.references).toEqual([]);
    expect(lr.tipObservation).toBeNull();
    expect(lr.diagnosticsSummary).toMatch(/DEGRADED|withheld/i);

    // OD primary-presence checks (build-evidence) cannot fire without primaries.
    expect(!!ms.primaryRef).toBe(false);
    expect(!!sr.primaryBoundary).toBe(false);
    expect(!!lr.primaryReference).toBe(false);
  });

  it("BLOCKED / MISSING / null quality remain fail-closed empty", () => {
    const seriesLocal = upTrendSeries(40);
    const blockedQ = {
      kind: "step1-data-integrity" as const,
      assessment: integrityWithStatus(seriesLocal, "BLOCKED"),
    };
    for (const assess of [
      () =>
        assessMifMarketStructure({
          candles: seriesLocal,
          providerSymbol: "XAUUSD",
          timeframe: "H1",
          quality: blockedQ,
          assessmentTimestamp: ts,
        }),
      () =>
        assessMifSupportResistance({
          candles: seriesLocal,
          providerSymbol: "XAUUSD",
          timeframe: "H1",
          quality: blockedQ,
          assessmentTimestamp: ts,
        }),
      () =>
        assessMifLiquidityReference({
          candles: seriesLocal,
          providerSymbol: "XAUUSD",
          timeframe: "H1",
          quality: blockedQ,
          assessmentTimestamp: ts,
        }),
    ]) {
      const r = assess();
      expect(r.status).toBe("BLOCKED");
      expect((r as { primaryRef?: unknown }).primaryRef ?? null).toBeNull();
      expect((r as { primaryBoundary?: unknown }).primaryBoundary ?? null).toBeNull();
      expect((r as { primaryReference?: unknown }).primaryReference ?? null).toBeNull();
      expect((r as { swings?: unknown[] }).swings ?? []).toEqual([]);
      expect((r as { events?: unknown[] }).events ?? []).toEqual([]);
      expect((r as { boundaries?: unknown[] }).boundaries ?? []).toEqual([]);
      expect((r as { references?: unknown[] }).references ?? []).toEqual([]);
      expect(r.placesOrders).toBe(false);
      expect(r.acceptsForExecution).toBe(false);
      expect(r.doesNotApproveAiReasoning).toBe(true);
    }

    const missingMs = assessMifMarketStructure({
      candles: seriesLocal,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: null,
      assessmentTimestamp: ts,
    });
    expect(missingMs.status).toBe("BLOCKED");
    expect(missingMs.primaryRef).toBeNull();
    expect(missingMs.events).toEqual([]);

    const missingSr = assessMifSupportResistance({
      candles: seriesLocal,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: null,
      assessmentTimestamp: ts,
    });
    expect(missingSr.status).toBe("BLOCKED");
    expect(missingSr.primaryBoundary).toBeNull();
    expect(missingSr.boundaries).toEqual([]);

    const missingLr = assessMifLiquidityReference({
      candles: seriesLocal,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: null,
      assessmentTimestamp: ts,
    });
    expect(missingLr.status).toBe("BLOCKED");
    expect(missingLr.primaryReference).toBeNull();
    expect(missingLr.references).toEqual([]);
  });
});
