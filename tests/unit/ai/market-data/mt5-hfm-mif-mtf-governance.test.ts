/**
 * Multi-timeframe evidence governance regressions (additive; no threshold weakening).
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  createHfmCatalogSessionAuthority,
  baseCanonicalCandle,
  MIF_QI_CONFIRMED_MISSING,
  MIF_QI_UNKNOWN_SESSION_GAP,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { mapMifScopedStatusToE4 } from "../../../../ai/market-data/mt5-hfm/engine4/map-legacy";

const STEP = 3600;
const XAU_SESSIONS = {
  "0": { tradeFrom: 0, tradeTo: 0, quoteFrom: 0, quoteTo: 0 },
  "1": { tradeFrom: 3900, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "2": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "3": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "4": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "5": { tradeFrom: 3720, tradeTo: 86280, quoteFrom: 3600, quoteTo: 86400 },
  "6": { tradeFrom: 0, tradeTo: 0, quoteFrom: 0, quoteTo: 0 },
  tradeSessionDays: 7,
  quoteSessionDays: 7,
};

function candle(openTimeSec: number, tf = "H1"): MifCanonicalCandle {
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000.5,
    tickVolume: null,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "none",
    spread: null,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
  });
}

function hoursBetween(start: number, end: number, skip: number[] = []): number[] {
  const out: number[] = [];
  for (let t = start; t <= end; t += STEP) {
    if (!skip.includes(t)) out.push(t);
  }
  return out;
}

function bar(openTimeSec: number) {
  return {
    time: openTimeSec,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000.5,
    tick_volume: 1,
  };
}

const auth = createHfmCatalogSessionAuthority({
  providerSymbol: "XAUUSD",
  sessions: XAU_SESSIONS,
  catalogVersion: "test",
});

describe("MTF evidence governance", () => {
  it("WARNING maps to Engine 4 VALID (not DEGRADED)", () => {
    expect(mapMifScopedStatusToE4("WARNING")).toBe("VALID");
    expect(mapMifScopedStatusToE4("DEGRADED")).toBe("DEGRADED");
    expect(mapMifScopedStatusToE4("VALID")).toBe("VALID");
  });

  it("H1 Thanksgiving WARNING alone does not CONFIRMED_MISSING; mid-session does", () => {
    const thu21 = Date.UTC(2026, 10, 26, 21, 0, 0) / 1000;
    const fri01 = Date.UTC(2026, 10, 27, 1, 0, 0) / 1000;
    const early = assessMifDataIntegrity({
      candles: [candle(thu21), candle(fri01)],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      expectedIntervalAuthority: auth,
    });
    expect(early.status).toBe("WARNING");
    expect(early.findings.some((f) => f.code === MIF_QI_CONFIRMED_MISSING)).toBe(false);
    expect(early.findings.some((f) => f.code === MIF_QI_UNKNOWN_SESSION_GAP)).toBe(true);

    const mon12 = Date.UTC(2024, 0, 1, 12, 0, 0) / 1000;
    const mid = assessMifDataIntegrity({
      candles: [candle(mon12), candle(mon12 + 2 * STEP)],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      expectedIntervalAuthority: auth,
    });
    expect(mid.status).toBe("DEGRADED");
    expect(mid.findings.some((f) => f.code === MIF_QI_CONFIRMED_MISSING)).toBe(true);
    expect(mid.findings.find((f) => f.code === MIF_QI_CONFIRMED_MISSING)?.evidence?.sessionGapClass)
      .toBe("MID_SESSION_CONFIRMED_MISSING");
  });

  it("H4 VALID + H1 WARNING → aggregate WARNING; odOutcome EMPTY_QUALITY_WARNING; safety flags", () => {
    const h1Start = Date.UTC(2026, 10, 26, 12, 0, 0) / 1000;
    const h1Opens = [
      ...hoursBetween(h1Start, Date.UTC(2026, 10, 26, 21, 0, 0) / 1000),
      Date.UTC(2026, 10, 27, 1, 0, 0) / 1000,
      ...hoursBetween(Date.UTC(2026, 10, 27, 2, 0, 0) / 1000, Date.UTC(2026, 10, 27, 12, 0, 0) / 1000),
    ];
    // Contiguous H4-like series (reuse H1 timestamps as synthetic bars for H4 slot — integrity only cares about spacing for H4 step)
    const h4Start = Date.UTC(2026, 10, 20, 0, 0, 0) / 1000;
    const h4Opens: number[] = [];
    for (let t = h4Start; t <= Date.UTC(2026, 10, 27, 12, 0, 0) / 1000; t += 14_400) {
      h4Opens.push(t);
    }

    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H4", "H1"],
        series: [
          {
            timeframe: "H4",
            bars: h4Opens.map(bar),
            freshness: "LIVE",
            source: "HFM_MT5",
            newestTimestampSec: h4Opens[h4Opens.length - 1]!,
          },
          {
            timeframe: "H1",
            bars: h1Opens.map(bar),
            freshness: "LIVE",
            source: "HFM_MT5",
            newestTimestampSec: h1Opens[h1Opens.length - 1]!,
          },
        ],
        assessmentTimestamp: "2026-11-27T12:30:00.000Z",
        expectedIntervalAuthority: auth,
      },
      { skipProbability: true, skipRanking: true },
    );

    expect(result.placesOrders).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
    expect(result.dataQualityStatus).toBe("WARNING");
    const h4 = result.timeframeSnapshots.find((s) => s.timeframe === "H4");
    const h1 = result.timeframeSnapshots.find((s) => s.timeframe === "H1");
    expect(h4?.dataIntegrityStatus).toBe("VALID");
    expect(h1?.dataIntegrityStatus).toBe("WARNING");
    expect(h1?.integrityFindingCodes).toContain("UNKNOWN_SESSION_GAP");
    expect(result.odOutcomeCode).toBe("EMPTY_QUALITY_WARNING");
    expect(mapMifScopedStatusToE4(result.dataQualityStatus)).toBe("VALID");
  });

  it("required TF CONFIRMED_MISSING → DEGRADED and REFUSED_CONFIRMED_MISSING", () => {
    const start = Date.UTC(2024, 0, 2, 2, 0, 0) / 1000;
    const end = Date.UTC(2024, 0, 3, 16, 0, 0) / 1000;
    const missing = Date.UTC(2024, 0, 3, 8, 0, 0) / 1000;
    const opens = hoursBetween(start, end, [missing]);
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: opens.map(bar),
          freshness: "LIVE",
          source: "HFM_MT5",
          newestTimestampSec: opens[opens.length - 1]!,
        }],
        assessmentTimestamp: "2024-01-03T16:30:00.000Z",
        expectedIntervalAuthority: auth,
      },
      { skipProbability: true, skipRanking: true },
    );
    expect(result.dataQualityStatus).toBe("DEGRADED");
    expect(result.analysisStatus).toBe("OK_EMPTY_CANDIDATES");
    expect(result.odOutcomeCode).toBe("REFUSED_CONFIRMED_MISSING");
    expect(result.candidateCount).toBe(0);
    expect(result.placesOrders).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
  });

  it("forming tip is not gap-chained as closed history", () => {
    const base = Date.UTC(2024, 0, 2, 10, 0, 0) / 1000;
    const r = assessMifDataIntegrity({
      candles: [
        candle(base),
        { ...candle(base + 7200), candleState: "FORMING" },
      ],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      expectedIntervalAuthority: auth,
    });
    expect(r.gapCounters.confirmedMissingCount).toBe(0);
  });
});

// Local helper mirror of pipeline aggregate for documentation (not exported).
function deriveDataQualityStatus(
  statuses: readonly string[],
): "VALID" | "WARNING" | "DEGRADED" | "BLOCKED" | "MISSING" {
  if (!statuses.length) return "MISSING";
  if (statuses.some((s) => s === "BLOCKED")) return "BLOCKED";
  if (statuses.some((s) => s === "DEGRADED")) return "DEGRADED";
  if (statuses.some((s) => s === "WARNING")) return "WARNING";
  if (statuses.every((s) => s === "VALID")) return "VALID";
  return "WARNING";
}

describe("MIF aggregate precedence (documented)", () => {
  it("BLOCKED > DEGRADED > WARNING > VALID", () => {
    expect(deriveDataQualityStatus(["VALID", "WARNING"])).toBe("WARNING");
    expect(deriveDataQualityStatus(["VALID", "DEGRADED", "WARNING"])).toBe("DEGRADED");
    expect(deriveDataQualityStatus(["WARNING", "BLOCKED"])).toBe("BLOCKED");
  });
});
