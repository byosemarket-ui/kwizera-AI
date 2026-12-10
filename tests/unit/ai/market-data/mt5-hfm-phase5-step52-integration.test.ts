/**
 * Phase 5 Step 5.2 — pipeline wiring requireCanonicalGraph + typed regime evidence.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  baseCanonicalCandle,
  buildTypedRegimeEvidence,
  MIF_TYPED_REGIME_EVIDENCE_VERSION,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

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

function upSeries(n = 60): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 100 + i * 0.8;
    const bump = i % 5 === 2 ? 2.5 : i % 5 === 4 ? -1.2 : 0;
    const c = base + bump;
    const t = T0 + i * STEP;
    out.push(
      baseCanonicalCandle({
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        openTimeSec: t,
        open: c - 0.2,
        high: c + 1.2,
        low: c - 1.2,
        close: c,
        tickVolume: 1,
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
  return out;
}

describe("Phase 5 Step 5.2 — integration wiring", () => {
  it("pipeline passes marketStructure + requireCanonicalGraph into A4", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.ts"),
      "utf8",
    );
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?requireCanonicalGraph:\s*true/);
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?marketStructure/);
    expect(src).toContain("UNKNOWN_FRESHNESS");
    expect(src).toContain("resolveComparableClose");
  });

  it("API passes marketStructure + requireCanonicalGraph into A4", () => {
    const src = readFileSync(
      path.join(process.cwd(), "dev/server/mt5-hfm-mif-api.ts"),
      "utf8",
    );
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?requireCanonicalGraph:\s*true/);
    expect(src).toMatch(/assessMifMarketRegime\(\{[\s\S]*?marketStructure/);
  });

  it("Charts snapshot builder wires typed regime evidence", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.ts"),
      "utf8",
    );
    expect(src).toContain("buildTypedRegimeEvidence");
    expect(src).toContain("assessMifMarketRegime");
    expect(src).toContain("typedRegime");
  });

  it("typed regime evidence null-safe builder", () => {
    expect(buildTypedRegimeEvidence(null)).toBeNull();
    expect(MIF_TYPED_REGIME_EVIDENCE_VERSION).toBe("1.1.0");
  });

  it("applicable A1 graph validates against MIF candle series (not StructureCandle fingerprint)", () => {
    const candles = upSeries(55);
    const asOf = new Date((T0 + 70 * STEP) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: asOf,
    });
    const quality = {
      kind: "step1-data-integrity" as const,
      assessment: { ...integrity, status: "VALID" as const },
    };
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const regime = assessMifMarketRegime({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: asOf,
    });
    expect(regime.status).not.toBe("INSUFFICIENT_DATA");
    expect(regime.structureMode).toBe("GRAPH");
    expect(regime.blockingCodes).not.toContain("GRAPH_INAPPLICABLE");
    expect(["TRENDING", "TRANSITION", "RANGING", "BREAKOUT", "UNSTABLE"]).toContain(regime.structure);
  });

  it("production pipeline keeps Phase-4 OD path open when A4 graph authority succeeds", () => {
    const candles = upSeries(80);
    // Tip: buy-side excursion then reclaim (liquidity-friendly geometry)
    const peak = 100 + 80 * 0.8 + 25;
    const tipRows = [
      { h: peak, l: peak - 30, c: peak - 10 },
      { h: peak - 10, l: peak - 28, c: peak - 15 },
      { h: peak - 11, l: peak - 27, c: peak - 14 },
      ...Array.from({ length: 20 }, () => ({ h: peak - 15, l: peak - 25, c: peak - 18 })),
      { h: peak + 12, l: peak - 22, c: peak - 16 },
    ];
    for (const r of tipRows) {
      const i = candles.length;
      const t = T0 + i * STEP;
      candles.push(
        baseCanonicalCandle({
          providerSymbol: "XAUUSD",
          timeframe: "H1",
          openTimeSec: t,
          open: r.c,
          high: r.h,
          low: r.l,
          close: r.c,
          tickVolume: 1,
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
    const asOf = new Date((T0 + (candles.length + 8) * STEP) * 1000).toISOString();
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [
          {
            timeframe: "H1",
            bars: [],
            candles,
            freshness: "HISTORICAL",
            source: "HFM_MT5",
            newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
          },
        ],
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );
    // Public pipeline exposes regime via timeframeSnapshots (not a top-level regime object).
    const snap = result.timeframeSnapshots.find((s) => s.timeframe === "H1");
    expect(snap).toBeTruthy();
    expect(snap!.regimeStatus).not.toBe("INSUFFICIENT_DATA");
    expect(snap!.regimeStatus).not.toBeNull();
    expect(["VALID", "WARNING", "DEGRADED"]).toContain(snap!.regimeStatus);
    const limitations = snap!.regimeLimitations ?? [];
    expect(limitations.join(";")).not.toMatch(/GRAPH_INAPPLICABLE/);
    expect(result.contextSummary?.hasRegime).toBe(true);
    // Regime must not hard-block OD evaluation solely due to false graph fingerprint mismatch.
    expect(result.failureCodes).not.toContain("GRAPH_INAPPLICABLE");
    expect(["OK", "OK_EMPTY_CANDIDATES", "PARTIAL_DEGRADED"]).toContain(result.analysisStatus);
  });

  it("stale gate withholds TF assessment but still records snapshot failures", () => {
    const candles = upSeries(40);
    const asOf = "2099-06-01T00:00:00.000Z";
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [
          {
            timeframe: "H1",
            bars: [],
            candles,
            freshness: "HISTORICAL",
            source: "HFM_MT5",
            newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
          },
        ],
        assessmentTimestamp: asOf,
        maxCandleAgeSec: 3600,
      },
      { skipProbability: true, skipRanking: true },
    );
    expect(result.failureCodes).toContain("STALE_CANDLES");
    expect(result.resolvedTimeframes).not.toContain("H1");
    const snap = result.timeframeSnapshots.find((s) => s.timeframe === "H1");
    expect(snap?.errors?.length).toBeGreaterThan(0);
    expect(snap?.regimeStatus).toBeNull();
    expect(result.candidateCount).toBe(0);
  });

  it("recent availableAt does not bypass stale authoritative close age", () => {
    const candles = upSeries(30);
    const tip = candles[candles.length - 1]!;
    const freshAvail = {
      ...tip,
      availableAtUtcSec: Math.floor(Date.parse("2099-06-01T00:00:00.000Z") / 1000),
      availableAt: "2099-06-01T00:00:00.000Z",
    };
    candles[candles.length - 1] = freshAvail;
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: [],
          candles,
          freshness: "LIVE",
          source: "HFM_MT5",
          newestTimestampSec: tip.openTimeSec,
        }],
        assessmentTimestamp: "2099-06-01T00:00:00.000Z",
        maxCandleAgeSec: 3600,
      },
      { skipProbability: true, skipRanking: true },
    );
    expect(result.failureCodes).toContain("STALE_CANDLES");
    expect(result.failureCodes).not.toContain("UNKNOWN_FRESHNESS");
  });
});
