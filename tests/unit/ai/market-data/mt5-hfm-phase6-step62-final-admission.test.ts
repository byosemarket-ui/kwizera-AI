/**
 * Phase 6 Step 6.2 final closure — numerical admission + strict as-of gates.
 */
import { describe, expect, it } from "vitest";
import {
  admitNumericalObservations,
  parseConsumerAsOfSec,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import { assessMifMomentum } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/assess-momentum.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

function closedBar(
  i: number,
  open: number,
  high: number,
  low: number,
  close: number,
  tfSec = 3600,
  overrides: Partial<MifCanonicalCandle> = {},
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
    ...overrides,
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

describe("P6-S62 final — admitNumericalObservations strict mode", () => {
  it("missing cutoff → empty admitted + STRICT_REQUIRES_EXPLICIT_CUTOFF", () => {
    const series = risingSeries(8);
    const r = admitNumericalObservations({
      candles: series,
      timeframe: "H1",
      consumerAsOfSec: null,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    expect(r.admitted).toHaveLength(0);
    expect(r.blocking).toBe(true);
    expect(r.withholdingReasons).toContain("STRICT_REQUIRES_EXPLICIT_CUTOFF");
    expect(r.withholdingReasons).toContain("MISSING_CUTOFF");
    expect(r.strictConfirmedEligible).toBe(false);
  });

  it("conflicting CLOSED revisions → blocking empty admit", () => {
    const a = closedBar(0, 100, 101, 99, 100.5);
    const b = closedBar(0, 100, 102, 98, 101.5);
    const r = admitNumericalObservations({
      candles: [a, b],
      timeframe: "H1",
      consumerAsOfSec: a.closeTimeSec! + 60,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    expect(r.admitted).toHaveLength(0);
    expect(r.blocking).toBe(true);
    expect(r.withholdingReasons).toContain("CONFLICTING_CLOSED_REVISION");
  });

  it("future close withheld under strict cutoff", () => {
    const tip = closedBar(5, 105, 106, 104, 105.5);
    const consumer = tip.openTimeSec;
    const r = admitNumericalObservations({
      candles: risingSeries(6),
      timeframe: "H1",
      consumerAsOfSec: consumer,
      mode: "strict",
      providerSymbol: "XAUUSD",
    });
    const admittedOpens = r.admitted.map((c) => c.openTimeSec);
    expect(admittedOpens).not.toContain(tip.openTimeSec);
    expect(r.withholdingReasons.some((w) => w === "FUTURE_CLOSE" || w === "FUTURE_AVAILABILITY")).toBe(
      true,
    );
    expect(r.admitted.length).toBeLessThan(6);
  });

  it("compatibility mode never sets strictConfirmedEligible", () => {
    const series = risingSeries(40);
    const last = series[series.length - 1]!;
    const r = admitNumericalObservations({
      candles: series,
      timeframe: "H1",
      consumerAsOfSec: last.closeTimeSec! + 120,
      mode: "compatibility",
      providerSymbol: "XAUUSD",
    });
    expect(r.admitted.length).toBeGreaterThan(0);
    expect(r.strictConfirmedEligible).toBe(false);
  });
});

describe("P6-S62 final — requireAsOfApplicability on A5/A6", () => {
  const series = risingSeries(40);
  const quality = {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: "2024-01-02T12:00:00.000Z",
    }),
  };

  it("assessMifMomentum without assessmentTimestamp → INSUFFICIENT_DATA / not confirmedEligible", () => {
    const mo = assessMifMomentum({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      requireAsOfApplicability: true,
    });
    expect(mo.status).toBe("INSUFFICIENT_DATA");
    expect(mo.confirmedEligible).toBe(false);
    expect(mo.diagnosticsSummary).toMatch(/explicit assessmentTimestamp cutoff/i);
  });

  it("assessMifPriceDisplacement without assessmentTimestamp → INSUFFICIENT_DATA / not confirmedEligible", () => {
    const pd = assessMifPriceDisplacement({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      requireAsOfApplicability: true,
    });
    expect(pd.status).toBe("INSUFFICIENT_DATA");
    expect(pd.confirmedEligible).toBe(false);
    expect(pd.diagnosticsSummary).toMatch(/explicit assessmentTimestamp cutoff/i);
  });

  it("parseConsumerAsOfSec rejects missing cutoff", () => {
    expect(parseConsumerAsOfSec(undefined)).toBeNull();
    expect(parseConsumerAsOfSec("")).toBeNull();
  });
});