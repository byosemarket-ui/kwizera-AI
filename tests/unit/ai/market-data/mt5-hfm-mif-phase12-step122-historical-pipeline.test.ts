/**
 * P12-F009 — historical production-pipeline causality.
 * Controlled catalog fixture only. No live catalog, no injected A9/A10 assessments,
 * no forced VALID quality, and no always-allow Engine 4 mock.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import { resolvePointInTimeFibCatalog } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js";

const positive = JSON.parse(
  readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"),
);
const authority = {
  authorityId: "fixture",
  authorityVersion: "1",
  isExpectedOpen: () => "unknown",
  listExpectedOpensBetween: () => "unsupported",
};

/** Controlled catalog sessions only. Not a genuine HFM calendar. */
const controlledSessions = Object.fromEntries(
  [0, 1, 2, 3, 4, 5, 6].map((day) => [String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]),
);

const snap = (over: Record<string, unknown> = {}) => ({
  brokerServer: "fixture",
  catalogVersion: "fixture",
  ingestedAt: "2024-01-01T00:00:00.000Z",
  freshness: "COMPLETE",
  symbols: [{
    symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
    catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01,
    sessions: controlledSessions,
  }],
  ...over,
});

type Candle = (typeof positive.candles)[number];

function tipOf(candles: Candle[], k: number): Candle {
  return candles[k - 1]!;
}

function scheduleAt(tip: Candle) {
  const sched = positive.openSchedule;
  return {
    ...sched,
    expectedOpens: (sched.expectedOpens as number[]).filter((o) => o <= tip.openTimeSec),
    coverageEndSec: tip.closeTimeSec,
  };
}

function appendLater(candles: Candle[], n: number): Candle[] {
  const last = candles[candles.length - 1]!;
  const step = last.closeTimeSec - last.openTimeSec;
  const extra: Candle[] = [];
  for (let i = 1; i <= n; i++) {
    const openTimeSec = last.openTimeSec + i * step;
    const closeTimeSec = openTimeSec + step;
    const iso = new Date(closeTimeSec * 1000).toISOString();
    extra.push({
      ...last,
      openTimeSec,
      closeTimeSec,
      openTimeUtc: openTimeSec,
      open: last.close,
      close: last.close,
      high: last.close + 0.4,
      low: last.close - 0.4,
      receivedAt: iso,
      availableAt: iso,
      availableAtUtcSec: closeTimeSec,
      materialRevisionAvailableAtUtcSec: closeTimeSec,
      materialRevisionId: (last.materialRevisionId ?? candles.length) + i,
    });
  }
  return [...candles, ...extra];
}

function historicalRun(candles: Candle[], k: number, snapshot: unknown, expectedServer: string | null = "fixture") {
  const tip = tipOf(positive.candles, k);
  const cutoffSec = tip.closeTimeSec + 1;
  const pit = resolvePointInTimeFibCatalog(snapshot as never, positive.providerSymbol, cutoffSec, expectedServer);
  const result = runMifHfmOpportunityPipelineFromSeries({
    providerSymbol: positive.providerSymbol,
    primaryTimeframe: "H1",
    timeframes: ["H1"],
    series: [{
      timeframe: "H1",
      bars: [],
      candles,
      freshness: "HISTORICAL",
      openSchedule: scheduleAt(tip),
      revisionCutoffUtcSec: cutoffSec,
      // A live freshness context must not pull a historical catalog run back to LIVE.
      pressureCurrentContext: positive.currentContext,
    }],
    assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
    instrument: pit.ok ? pit.instrument : undefined,
    fibCatalog: pit.ok ? pit.catalog : undefined,
    expectedIntervalAuthority: authority,
    maxCandleAgeSec: null,
  } as never, { persist: false });
  const u = (result.timeframeSnapshots?.[0] as { unifiedEvidence?: Record<string, unknown> } | undefined)?.unifiedEvidence ?? {};
  const fib = (result.timeframeSnapshots?.[0] as { fibonacciEvidence?: { eligible?: boolean; reasons?: string[]; evaluation?: string } } | undefined)?.fibonacciEvidence;
  return { pit, cutoffSec, result, u, fib };
}

describe("P12-F009 historical production pipeline", () => {
  it("the prior k=46/50/54/58 fixture outcomes are explained and the corrected historical path joins", () => {
    const all = positive.candles as Candle[];
    const explained: Record<number, string> = {
      46: "PATTERN_AUTHORITY_FAILED",
      50: "NONE",
      54: "NONE",
      58: "NONE",
    };
    for (const k of [46, 50, 54, 58]) {
      const prefix = historicalRun(all.slice(0, k), k, snap());
      expect(prefix.pit.ok).toBe(true);
      expect(prefix.u.scope === "HISTORICAL_AS_OF" || prefix.u.scope === "NOT_ELIGIBLE").toBe(true);
      if (k === 46) {
        expect(prefix.u.eligible).not.toBe(true);
        expect((prefix.u.sourceDiagnostics as { exclusionClass?: string } | undefined)?.exclusionClass).toBe(explained[k]);
      } else if (k < 58) {
        // Sources join historically; this fixture has no qualifying relationship before the confirming tip.
        expect((prefix.u.sourceDiagnostics as { joinKind?: string } | undefined)?.joinKind).toBe("OK");
        expect(prefix.u.scope).toBe("HISTORICAL_AS_OF");
        expect(((prefix.u.relationships as unknown[]) ?? []).length).toBe(0);
      }
    }
  });

  it("an eligible historical Unified relationship exists at a cutoff strictly before the full-series tip", () => {
    const causal = positive.candles as Candle[];
    const full = appendLater(causal, 4);
    const k = causal.length; // 58: confirming tip of the controlled series, before the appended later tip
    expect(full.length).toBeGreaterThan(k);
    const prefix = historicalRun(causal, k, snap());
    const later = historicalRun(full, k, snap());
    expect(prefix.pit.ok).toBe(true);
    expect(prefix.u.eligible).toBe(true);
    expect(prefix.u.scope).toBe("HISTORICAL_AS_OF");
    expect(prefix.u.grade).toBe("MODERATE");
    expect(((prefix.u.relationships as Array<{ direction?: string }>) ?? []).length).toBeGreaterThan(0);
    expect(later.u.eligible).toBe(true);
    expect(later.u.assessmentId).toBe(prefix.u.assessmentId);
    expect(later.fib?.eligible).toBe(true);
    expect(later.fib?.evaluation).toBe("HISTORICAL_AS_OF");
    expect(later.result.timeframeSnapshots?.[0]?.candleCount).toBe(k);
  });

  it("changed future candles and a later revision do not change the earlier historical assessment", () => {
    const causal = positive.candles as Candle[];
    const k = causal.length;
    const base = historicalRun(causal, k, snap());
    const mutated = appendLater(causal, 3).map((c, i) => i < k ? c : { ...c, close: c.close + 25, high: c.high + 25, materialRevisionId: 900 + i });
    const revisedTip = causal.map((c, i) => i === k - 1 ? c : c);
    const futureRevision = appendLater(revisedTip, 2).map((c, i) => i === k ? { ...c, materialRevisionId: 77, close: c.close + 3 } : c);
    const changed = historicalRun(mutated, k, snap());
    const revised = historicalRun(futureRevision, k, snap());
    expect(changed.u.assessmentId).toBe(base.u.assessmentId);
    expect(revised.u.assessmentId).toBe(base.u.assessmentId);
    expect(changed.u.eligible).toBe(true);
  });

  it("missing, future, partial and wrong-server catalogs withhold and never become eligible", () => {
    const causal = positive.candles as Candle[];
    const k = causal.length;
    const cases: Array<[string, unknown, string | null]> = [
      ["missing", null, "fixture"],
      ["future", snap({ ingestedAt: "2999-01-01T00:00:00.000Z" }), "fixture"],
      ["partial", snap({ freshness: "PARTIAL" }), "fixture"],
      ["server", snap(), "OTHER"],
      ["symbol", snap({ symbols: [{ symbol: "EURUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "EURUSD", digits: 5, point: 0.00001, tickSize: 0.00001 }] }), "fixture"],
      ["provider", snap({ symbols: [{ symbol: "XAUUSD", provider: "OTHER", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01 }] }), "fixture"],
    ];
    for (const [, snapshot, server] of cases) {
      const run = historicalRun(causal, k, snapshot, server);
      expect(run.pit.ok).toBe(false);
      expect(run.u.eligible).not.toBe(true);
      expect(run.fib?.eligible).not.toBe(true);
      // A historical cutoff stays HISTORICAL_AS_OF even when the catalog cannot be resolved.
      // Live freshness is not the withholding authority for that request.
      expect(run.fib?.evaluation).toBe("HISTORICAL_AS_OF");
      expect(run.fib?.reasons ?? []).not.toContain("CURRENT_NOT_FRESH");
      expect(run.u.reasons ?? []).not.toContain("MIXED_EVALUATION_SCOPE");
    }
  });

  it("future close, missing revision authority and an invalid cutoff withhold", () => {
    const causal = positive.candles as Candle[];
    const k = causal.length;
    const tip = tipOf(causal, k);
    const cutoffSec = tip.closeTimeSec + 1;
    const pit = resolvePointInTimeFibCatalog(snap() as never, positive.providerSymbol, cutoffSec, "fixture");
    const base = {
      providerSymbol: positive.providerSymbol,
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      assessmentTimestamp: new Date(cutoffSec * 1000).toISOString(),
      instrument: pit.ok ? pit.instrument : undefined,
      fibCatalog: pit.ok ? pit.catalog : undefined,
      expectedIntervalAuthority: authority,
      maxCandleAgeSec: null,
    };
    // Comparable close is derived from openTimeUtc, not a rewritten closeTimeSec field.
    // Bar 58 closes after the bar-57 cutoff and must be excluded rather than confirm a relationship.
    const earlier = tipOf(causal, k - 1);
    const earlierCutoff = earlier.closeTimeSec + 1;
    const futureClose = historicalRun(causal, k - 1, snap());
    const leaked = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: positive.providerSymbol,
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [],
        candles: causal,
        freshness: "HISTORICAL",
        openSchedule: scheduleAt(earlier),
        revisionCutoffUtcSec: earlierCutoff,
      }],
      assessmentTimestamp: new Date(earlierCutoff * 1000).toISOString(),
      instrument: futureClose.pit.ok ? futureClose.pit.instrument : undefined,
      fibCatalog: futureClose.pit.ok ? futureClose.pit.catalog : undefined,
      expectedIntervalAuthority: authority,
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const leakedSnap = leaked.timeframeSnapshots?.[0] as { candleCount?: number; unifiedEvidence?: { eligible?: boolean; relationships?: unknown[] } } | undefined;
    expect(leakedSnap?.candleCount).toBe(k - 1);
    expect(((leakedSnap?.unifiedEvidence?.relationships as unknown[]) ?? []).length).toBe(0);
    expect(futureClose.result.timeframeSnapshots?.[0]?.candleCount).toBe(k - 1);
    const missingRevision = runMifHfmOpportunityPipelineFromSeries({
      ...base,
      series: [{
        timeframe: "H1",
        bars: [],
        candles: causal.map((c) => ({
          ...c,
          materialRevisionAvailableAtUtcSec: null,
          availableAtUtcSec: null,
          availableAt: null,
          revisionAvailabilityAuthority: null,
        })),
        freshness: "HISTORICAL",
        openSchedule: scheduleAt(tip),
        revisionCutoffUtcSec: cutoffSec,
      }],
    } as never, { persist: false });
    const missingU = (missingRevision.timeframeSnapshots?.[0] as { unifiedEvidence?: { eligible?: boolean } } | undefined)?.unifiedEvidence;
    expect(missingU?.eligible).not.toBe(true);
    const invalid = runMifHfmOpportunityPipelineFromSeries({
      ...base,
      assessmentTimestamp: "not-a-cutoff",
      series: [{
        timeframe: "H1",
        bars: [],
        candles: causal,
        freshness: "HISTORICAL",
        openSchedule: scheduleAt(tip),
        revisionCutoffUtcSec: cutoffSec,
      }],
    } as never, { persist: false });
    expect(invalid.warnings.some((w) => w.includes("HISTORICAL_CUTOFF_INVALID"))).toBe(true);
    const invalidU = (invalid.timeframeSnapshots?.[0] as { unifiedEvidence?: { eligible?: boolean } } | undefined)?.unifiedEvidence;
    expect(invalidU?.eligible).not.toBe(true);
  });

  it("a delayed live quote keeps A9 and A10 on the same LIVE scope and withholds freshness", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: positive.providerSymbol,
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: [],
        candles: positive.candles,
        freshness: "LIVE",
        openSchedule: positive.openSchedule,
        pressureCurrentContext: { feedStatus: "DELAYED", seriesFreshness: "LIVE", intendedRevision: positive.currentContext.intendedRevision },
      }],
      assessmentTimestamp: positive.assessmentTimestamp,
      instrument: positive.instrument,
      fibCatalog: positive.catalog,
      expectedIntervalAuthority: authority,
      maxCandleAgeSec: null,
    } as never, { persist: false });
    const snap = result.timeframeSnapshots?.[0] as {
      unifiedEvidence?: { scope?: string; eligible?: boolean; reasons?: string[]; sourceDiagnostics?: { pattern?: { evaluationScope?: string }; fibonacci?: { evaluation?: string }; joinKind?: string } };
      fibonacciEvidence?: { evaluation?: string; reasons?: string[] };
    } | undefined;
    expect(snap?.fibonacciEvidence?.evaluation).toBe("LIVE");
    expect(snap?.unifiedEvidence?.sourceDiagnostics?.pattern?.evaluationScope).toBe("LIVE_CURRENT");
    expect(snap?.unifiedEvidence?.sourceDiagnostics?.fibonacci?.evaluation).toBe("LIVE");
    expect(snap?.unifiedEvidence?.reasons ?? []).not.toContain("MIXED_EVALUATION_SCOPE");
    expect(snap?.unifiedEvidence?.eligible).not.toBe(true);
  });

  it("a live freshness context on a historical catalog does not keep A9 LIVE", () => {
    const causal = positive.candles as Candle[];
    const run = historicalRun(causal, causal.length, snap());
    // Public snapshots do not repeat the A9 authority object. A HISTORICAL_AS_OF join is only
    // possible when A9 and A10 evaluated the same historical scope.
    expect(run.fib?.evaluation).toBe("HISTORICAL_AS_OF");
    expect(run.u.scope).toBe("HISTORICAL_AS_OF");
    expect(run.u.eligible).toBe(true);
    expect((run.u.sourceDiagnostics as { joinKind?: string } | undefined)?.joinKind).toBe("OK");
  });
});

describe("P12-F009 outer production wrapper historical catalog propagation", () => {
  it("runMifHfmOpportunityPipelineLive resolves the supplied historical catalog and does not load the live catalog", async () => {
    const causal = positive.candles as Candle[];
    const tip = causal[causal.length - 1]!;
    const cutoffSec = tip.closeTimeSec + 1;
    const toBar = (c: Candle) => ({
      symbol: c.providerSymbol,
      timeframe: c.timeframe,
      time: c.openTimeSec,
      brokerOpenTime: c.openTimeSec,
      openTimeUtc: c.openTimeUtc,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
      timestampNormalizationReason: null,
      timestampSource: "BROKER_UTC",
      offsetObservedAtGmtSec: null,
      offsetObservedAtBrokerSec: null,
      offsetTrust: "TRUSTED",
      timestampObservedAt: c.availableAt,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: c.tickVolume,
      spread: 0,
      realVolume: 0,
      validationStatus: "ok",
      provenance: "cached",
      materialRevisionAvailableAtUtcSec: c.materialRevisionAvailableAtUtcSec,
      materialRevisionSource: "SYSTEM_FIRST_SEEN",
      materialRevisionId: c.materialRevisionId,
      availableAtUtcSec: c.availableAtUtcSec,
    });
    const holder = { bars: causal.map(toBar) };
    vi.resetModules();
    vi.doMock("../../../../ai/market-data/mt5-hfm/historical-engine.js", () => ({
      fetchHfmHistoricalCandles: async () => ({
        provider: "HFM_MT5",
        available: true,
        bars: holder.bars,
        freshness: "HISTORICAL",
        timeframe: "H1",
        newestTimestamp: tip.openTimeSec,
        errors: [],
        source: "controlled-fixture",
      }),
    }));
    const loadFib = vi.fn(async () => {
      throw new Error("live catalog must not be loaded for a historical cutoff");
    });
    vi.doMock("../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js", async () => {
      const actual = await vi.importActual<typeof import("../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js")>(
        "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js",
      );
      return { ...actual, loadFibCatalog: loadFib };
    });
    const mod = await import("../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js");
    const result = await mod.runMifHfmOpportunityPipelineLive({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      revisionCutoffUtcSec: cutoffSec,
      historicalCatalogSnapshot: snap() as never,
      historicalExpectedServer: "fixture",
      refresh: false,
      persist: false,
      datedSchedules: new Map([["H1", scheduleAt(tip)]]),
    });
    expect(loadFib).not.toHaveBeenCalled();
    expect(result.warnings.some((w) => w.startsWith("HISTORICAL_CATALOG_UNAVAILABLE"))).toBe(false);
    const outerSnap = result.timeframeSnapshots?.[0] as {
      candleCount?: number;
      dataIntegrityStatus?: string;
      unifiedEvidence?: { eligible?: boolean; scope?: string; assessmentId?: string; relationships?: unknown[]; graphIdentity?: string };
      fibonacciEvidence?: { eligible?: boolean; evaluation?: string; sourceDigest?: string; graphIdentity?: string };
    } | undefined;
    const outerUnified = outerSnap?.unifiedEvidence;
    expect(result.analysisStatus.startsWith("FAILED")).toBe(false);
    expect(outerSnap?.dataIntegrityStatus).toBe("VALID");
    expect(outerSnap?.fibonacciEvidence?.evaluation).toBe("HISTORICAL_AS_OF");
    expect(outerUnified?.scope).toBe("HISTORICAL_AS_OF");
    expect(outerUnified?.eligible).toBe(true);
    expect((outerUnified?.relationships ?? []).length).toBeGreaterThan(0);
    expect(outerSnap?.candleCount).toBe(causal.length);
    const laterCandles = appendLater(causal, 3);
    holder.bars = laterCandles.map(toBar);
    const later = await mod.runMifHfmOpportunityPipelineLive({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      revisionCutoffUtcSec: cutoffSec,
      historicalCatalogSnapshot: snap() as never,
      historicalExpectedServer: "fixture",
      refresh: false,
      persist: false,
      datedSchedules: new Map([["H1", scheduleAt(tip)]]),
    });
    const laterSnap = later.timeframeSnapshots?.[0] as {
      candleCount?: number;
      unifiedEvidence?: { eligible?: boolean; assessmentId?: string };
      fibonacciEvidence?: { sourceDigest?: string; graphIdentity?: string };
    } | undefined;
    expect(laterSnap?.candleCount).toBe(causal.length);
    expect(laterSnap?.unifiedEvidence?.eligible).toBe(true);
    expect(laterSnap?.unifiedEvidence?.assessmentId).toBe(outerUnified?.assessmentId);
    expect(laterSnap?.fibonacciEvidence?.sourceDigest).toBe(outerSnap?.fibonacciEvidence?.sourceDigest);
    expect(laterSnap?.fibonacciEvidence?.graphIdentity).toBe(outerSnap?.fibonacciEvidence?.graphIdentity);
    const missing = await mod.runMifHfmOpportunityPipelineLive({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      revisionCutoffUtcSec: cutoffSec,
      historicalCatalogSnapshot: null,
      historicalExpectedServer: "fixture",
      refresh: false,
      persist: false,
    });
    expect(missing.warnings.some((w) => w.startsWith("HISTORICAL_CATALOG_UNAVAILABLE:CATALOG_MISSING"))).toBe(true);
    const u = (missing.timeframeSnapshots?.[0] as { unifiedEvidence?: { eligible?: boolean } } | undefined)?.unifiedEvidence;
    expect(u?.eligible).not.toBe(true);
    vi.doUnmock("../../../../ai/market-data/mt5-hfm/historical-engine.js");
    vi.doUnmock("../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js");
    vi.resetModules();
  });
});
