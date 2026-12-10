/**
 * Phase 6 Step 6.2 — twelve-timeframe matrix (shared synthetic geometry).
 */
import { describe, expect, it } from "vitest";
import {
  admitNumericalObservations,
  parseConsumerAsOfSec,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { assessMifMomentum } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/assess-momentum.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const INTRADAY_TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12"] as const;
const SESSION_TFS = ["D1", "W1"] as const;
const TFS = [...INTRADAY_TFS, ...SESSION_TFS] as const;

const TF_SEC: Record<(typeof TFS)[number], number> = {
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

function series(
  tf: (typeof TFS)[number],
  n: number,
  mode: "bull" | "bear" | "flat",
): MifCanonicalCandle[] {
  const step = TF_SEC[tf];
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const openTimeSec = 1_700_000_000 + i * step;
    const sign = mode === "bear" ? -1 : 1;
    const open =
      mode === "flat" ? 100 : mode === "bull" ? 100 + i * 0.35 : 220 - i * 0.35;
    const close =
      mode === "flat" ? 100.05 : mode === "bull" ? open + 0.28 : open - 0.28;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    const isBullTip = i === n - 1 && mode === "bull";
    const isBearTip = i === n - 1 && mode === "bear";
    out.push({
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      timeframe: tf,
      openTimeSec,
      openTimeUtc: openTimeSec,
      closeTimeSec: openTimeSec + step,
      open: isBullTip ? close : isBearTip ? close : open,
      high: isBullTip ? close + 8 * sign : isBearTip ? close + 0.2 : high,
      low: isBullTip ? close - 0.2 : isBearTip ? close - 8 : low,
      close: isBullTip ? close + 7.5 : isBearTip ? close - 7.5 : close,
      tickVolume: 10 + i,
      realVolume: null,
      spread: 2,
      candleState: "CLOSED",
      validationStatus: "ok",
      provenance: "native",
      timebase: "UTC",
      timestampNormalizationStatus: "NORMALIZED",
      availableAtUtcSec: openTimeSec + step,
      brokerUtcOffsetSec: 0,
    } as MifCanonicalCandle);
  }
  return out;
}

function asOfAfter(candles: MifCanonicalCandle[]) {
  return new Date((candles[candles.length - 1]!.closeTimeSec! + 60) * 1000).toISOString();
}

describe("P6-S62 twelve-timeframe matrix", () => {
  for (const tf of INTRADAY_TFS) {
    it(`${tf} bull fixture → UP direction, finite priorAtr when confirmedEligible`, () => {
      const candles = series(tf, 40, "bull");
      const asOf = asOfAfter(candles);
      const q = assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        assessmentTimestamp: asOf,
      });
      const quality = { kind: "step1-data-integrity" as const, assessment: q };
      const a5 = assessMifMomentum({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      const a6 = assessMifPriceDisplacement({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      expect(a5.direction).toBe("UP");
      if (a5.confirmedEligible) {
        expect(a6.metrics?.priorAtr).toBeTypeOf("number");
        expect(Number.isFinite(a6.metrics!.priorAtr)).toBe(true);
      }
      expect(a6.displacementKind).not.toBe("INVALID");
    });

    it(`${tf} bear fixture → DOWN direction when momentum eligible`, () => {
      const candles = series(tf, 40, "bear");
      const asOf = asOfAfter(candles);
      const q = assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        assessmentTimestamp: asOf,
      });
      const quality = { kind: "step1-data-integrity" as const, assessment: q };
      const a5 = assessMifMomentum({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      expect(a5.direction).toBe("DOWN");
    });

    it(`${tf} flat fixture is non-expanding / no strong displacement`, () => {
      const candles = series(tf, 40, "flat");
      const asOf = asOfAfter(candles);
      const q = assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        assessmentTimestamp: asOf,
      });
      const quality = { kind: "step1-data-integrity" as const, assessment: q };
      const a5 = assessMifMomentum({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      const a6 = assessMifPriceDisplacement({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      expect(a5.phase === "EXPANDING" ? a5.confirmedEligible : true).toBeTruthy();
      expect(a6.confirmed).toBe(false);
    });
  }

  for (const tf of SESSION_TFS) {
    it(`${tf} strict admission withholds confirmedEligible (UNKNOWN_CONTINUITY)`, () => {
      const candles = series(tf, 40, "bull");
      const asOf = asOfAfter(candles);
      const q = assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        assessmentTimestamp: asOf,
      });
      const quality = { kind: "step1-data-integrity" as const, assessment: q };
      const a5 = assessMifMomentum({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      const a6 = assessMifPriceDisplacement({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
        requireAsOfApplicability: true,
      });
      expect(a5.confirmedEligible).toBe(false);
      expect(a6.confirmedEligible).toBe(false);
      const consumerAsOfSec = parseConsumerAsOfSec(asOf);
      const admission = admitNumericalObservations({
        candles,
        timeframe: tf,
        consumerAsOfSec,
        mode: "strict",
        providerSymbol: "XAUUSD",
      });
      expect(admission.withholdingReasons).toContain("UNKNOWN_CONTINUITY");
    });
  }
});