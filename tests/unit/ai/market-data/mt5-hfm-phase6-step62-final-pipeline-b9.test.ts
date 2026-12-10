/**
 * Phase 6 Step 6.2 final closure — genuine pipeline → MOMENTUM_EXPANSION B9.
 */
import { describe, expect, it } from "vitest";
import {
  baseCanonicalCandle,
  MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const T0 = 1_700_000_000;
const PIPELINE_TFS = ["H4", "H1", "M15", "M5"] as const;

function tfSec(tf: string): number {
  if (tf === "H4") return 14400;
  if (tf === "H1") return 3600;
  if (tf === "M15") return 900;
  return 300;
}

function auth(t: number, step: number) {
  return {
    closeTimeSec: t + step,
    availableAtUtcSec: t + step,
    availableAt: new Date((t + step) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

function trendSeries(tf: string, n: number, sign: 1 | -1): MifCanonicalCandle[] {
  const step = tfSec(tf);
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * step;
    const base = sign > 0 ? 100 + i * 0.35 : 220 - i * 0.35;
    const bump =
      sign > 0
        ? i % 7 === 3
          ? 1.8
          : i % 7 === 6
            ? -0.9
            : 0
        : i % 7 === 3
          ? -1.8
          : i % 7 === 6
            ? 0.9
            : 0;
    const c = base + bump;
    out.push(
      baseCanonicalCandle({
        providerSymbol: "XAUUSD",
        timeframe: tf,
        openTimeSec: t,
        open: c - 0.15 * sign,
        high: c + 0.4,
        low: c - 0.4,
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
        ...auth(t, step),
      }),
    );
  }
  return out;
}

function upH1Impulse(n = 85): MifCanonicalCandle[] {
  const candles = trendSeries("H1", n, 1);
  const i = candles.length - 1;
  const prior = candles[i - 1]!;
  const t = prior.openTimeSec + tfSec("H1");
  candles[i] = baseCanonicalCandle({
    ...candles[i]!,
    openTimeSec: t,
    open: prior.close,
    high: prior.close + 8,
    low: prior.close - 0.2,
    close: prior.close + 7.5,
    ...auth(t, tfSec("H1")),
  });
  return candles;
}

function downH1Impulse(n = 85): MifCanonicalCandle[] {
  const candles = trendSeries("H1", n, -1);
  const i = candles.length - 1;
  const prior = candles[i - 1]!;
  const t = prior.openTimeSec + tfSec("H1");
  candles[i] = baseCanonicalCandle({
    ...candles[i]!,
    openTimeSec: t,
    open: prior.close,
    high: prior.close + 0.2,
    low: prior.close - 8,
    close: prior.close - 7.5,
    ...auth(t, tfSec("H1")),
  });
  return candles;
}

function flatH1WeakBodyTr(n = 50): MifCanonicalCandle[] {
  const candles = trendSeries("H1", n - 1, 1);
  const i = candles.length;
  const prior = candles[i - 1]!;
  const t = prior.openTimeSec + tfSec("H1");
  const c = prior.close;
  candles.push(
    baseCanonicalCandle({
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      openTimeSec: t,
      open: c,
      high: c + 12,
      low: c - 12,
      close: c + 0.02,
      tickVolume: 20,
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
      ...auth(t, tfSec("H1")),
    }),
  );
  return candles;
}

function runPipelineSigned(h1: MifCanonicalCandle[], sign: 1 | -1) {
  const asOf = new Date((h1[h1.length - 1]!.closeTimeSec! + tfSec("H1")) * 1000).toISOString();
  return runMifHfmOpportunityPipelineFromSeries(
    {
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: [...PIPELINE_TFS],
      series: PIPELINE_TFS.map((tf) => {
        const candles = tf === "H1" ? h1 : trendSeries(tf, tf === "H4" ? 60 : 80, sign);
        return {
          timeframe: tf,
          bars: [],
          candles,
          freshness: "HISTORICAL" as const,
          source: "HFM_MT5" as const,
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        };
      }),
      assessmentTimestamp: asOf,
    },
    { skipProbability: true, skipRanking: true, includeDebugContext: true },
  );
}

function momentumExpansionOutcome(pipe: ReturnType<typeof runMifHfmOpportunityPipelineFromSeries>) {
  const candidate = pipe.detection?.candidates?.find(
    (c) => c.detectorId === MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
  );
  const outcome = pipe.detection?.outcomes?.find(
    (o) => o.detectorId === MIF_MOMENTUM_EXPANSION_DETECTOR_ID,
  );
  return { candidate, outcome, debug: (pipe as { _debugContext?: unknown })._debugContext };
}

describe("P6-S62 final — genuine pipeline MOMENTUM_EXPANSION", () => {
  it("produces BUY candidate when dedicated A5 EXPANDING + A6 bullish displacement qualify", () => {
    const pipe = runPipelineSigned(upH1Impulse(), 1);
    const { candidate, outcome } = momentumExpansionOutcome(pipe);
    if (!candidate) {
      expect(outcome?.diagnostics).toBeTruthy();
      throw new Error(
        `Expected MOMENTUM_EXPANSION BUY; blocking diagnostic: ${outcome?.diagnostics ?? "no outcome"}`,
      );
    }
    expect(candidate.detectorId).toBe("mif.detector.momentum-expansion");
    expect(candidate.direction).toBe("BUY");
    expect(["DETECTED", "NEEDS_CONFIRMATION"]).toContain(candidate.status);
    expect(outcome?.diagnostics).toMatch(/momentum-expansion candidate/i);
  });

  it("produces SELL candidate on bearish impulse + down regime geometry", () => {
    const pipe = runPipelineSigned(downH1Impulse(), -1);
    const { candidate, outcome } = momentumExpansionOutcome(pipe);
    if (!candidate) {
      expect(outcome?.diagnostics).toBeTruthy();
      throw new Error(
        `Expected MOMENTUM_EXPANSION SELL; blocking diagnostic: ${outcome?.diagnostics ?? "no outcome"}`,
      );
    }
    expect(candidate.detectorId).toBe("mif.detector.momentum-expansion");
    expect(candidate.direction).toBe("SELL");
  });

  it("weak body + large TR does not emit MOMENTUM_EXPANSION candidate", () => {
    const pipe = runPipelineSigned(flatH1WeakBodyTr(), 1);
    const { candidate, outcome } = momentumExpansionOutcome(pipe);
    expect(candidate).toBeUndefined();
    expect(outcome?.status).not.toBe("CANDIDATE_PRODUCED");
    expect(outcome?.diagnostics).toBeTruthy();
  });

  it("missing expansion (stable ramp only) does not emit MOMENTUM_EXPANSION candidate", () => {
    const pipe = runPipelineSigned(trendSeries("H1", 70, 1), 1);
    const { candidate, outcome } = momentumExpansionOutcome(pipe);
    expect(candidate).toBeUndefined();
    expect(outcome?.diagnostics).toMatch(
      /not EXPANDING|unconfirmed|volatility alone|A5|A6|opposing|momentum expansion/i,
    );
  });
});