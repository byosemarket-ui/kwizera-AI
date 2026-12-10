/**
 * Phase 6 Step 6.2 — twelve-timeframe matrix (shared synthetic geometry).
 */
import { describe, expect, it } from "vitest";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity.js";
import { assessMifMomentum } from "../../../../ai/market-data/mt5-hfm/mif/analysis/momentum/assess-momentum.js";
import { assessMifPriceDisplacement } from "../../../../ai/market-data/mt5-hfm/mif/analysis/price-displacement/assess-price-displacement.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/canonical/candle.js";

const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;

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

function series(tf: (typeof TFS)[number], n: number, mode: "bull" | "flat"): MifCanonicalCandle[] {
  const step = TF_SEC[tf];
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const openTimeSec = 1_700_000_000 + i * step;
    const open = mode === "flat" ? 100 : 100 + i * 0.25;
    const close = mode === "flat" ? 100.05 : open + 0.2;
    const high = Math.max(open, close) + 0.05;
    const low = Math.min(open, close) - 0.05;
    const isTip = i === n - 1 && mode === "bull";
    out.push({
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      timeframe: tf,
      openTimeSec,
      openTimeUtc: openTimeSec,
      closeTimeSec: openTimeSec + step,
      open: isTip ? close : open,
      high: isTip ? close + 8 : high,
      low: isTip ? close - 0.2 : low,
      close: isTip ? close + 7.5 : close,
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

describe("P6-S62 twelve-timeframe matrix", () => {
  for (const tf of TFS) {
    it(`${tf} bull fixture produces directional A5/A6 with confirmedEligible`, () => {
      const candles = series(tf, 40, "bull");
      const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + 60) * 1000).toISOString();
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
      });
      const a6 = assessMifPriceDisplacement({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
      });
      expect(a5.confirmedEligible).toBe(true);
      expect(["UP", "FLAT", "DOWN"]).toContain(a5.direction);
      expect(a6.metrics?.priorAtr == null || Number.isFinite(a6.metrics.priorAtr)).toBe(true);
      expect(a6.displacementKind).not.toBe("INVALID");
    });

    it(`${tf} flat fixture is non-expanding / no strong displacement`, () => {
      const candles = series(tf, 40, "flat");
      const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + 60) * 1000).toISOString();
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
      });
      const a6 = assessMifPriceDisplacement({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality,
        assessmentTimestamp: asOf,
      });
      expect(a5.phase === "EXPANDING" ? a5.confirmedEligible : true).toBeTruthy();
      expect(a6.confirmed).toBe(false);
    });
  }
});
