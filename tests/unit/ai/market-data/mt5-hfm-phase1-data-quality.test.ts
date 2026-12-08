/**
 * Phase 1 Step 1.2 — P01-F001..F004 core data-quality regressions.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  buildHfmHistoricalMemoryCacheKey,
  fetchHfmHistoricalCandles,
  resetHfmHistoricalEngineForTests,
  validateAndNormalizeBars,
} from "../../../../ai/market-data/mt5-hfm/historical-engine.js";
import { deriveHistoricalBarCandleState } from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter.js";
import {
  evaluateMifHttpBarConfirmedEligibility,
  comparableBarCloseUtcSec,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-eligibility.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";

vi.mock("../../../../ai/market-data/mt5-hfm/agent-client.js", () => ({
  callMt5HfmAgent: vi.fn(),
}));

import { callMt5HfmAgent } from "../../../../ai/market-data/mt5-hfm/agent-client.js";

const mockedAgent = callMt5HfmAgent as unknown as ReturnType<typeof vi.fn>;

function bar(time: number, o = 100, h = 101, l = 99, c = 100.5) {
  return { time, open: o, high: h, low: l, close: c, tickVolume: 1, realVolume: null, spread: 0 };
}

describe("P01-F001 historical cache request identity", () => {
  beforeEach(() => {
    resetHfmHistoricalEngineForTests();
    mockedAgent.mockReset();
  });
  afterEach(() => {
    resetHfmHistoricalEngineForTests();
  });

  it("includes limit in memo key", () => {
    expect(buildHfmHistoricalMemoryCacheKey({ symbol: "XAUUSD", timeframe: "H1", startPos: 0, limit: 2 }))
      .not.toEqual(buildHfmHistoricalMemoryCacheKey({ symbol: "XAUUSD", timeframe: "H1", startPos: 0, limit: 4 }));
  });

  it("request 2 then 4 returns distinct counts (no limit collision)", async () => {
    mockedAgent
      .mockResolvedValueOnce({
        ok: true,
        result: {
          available: true,
          timeframe: "H1",
          candles: [bar(1_700_000_000), bar(1_700_003_600)],
          completeness: "broker",
          ageSec: 3,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          available: true,
          timeframe: "H1",
          candles: [bar(1_700_000_000), bar(1_700_003_600), bar(1_700_007_200), bar(1_700_010_800)],
          completeness: "broker",
          ageSec: 2,
        },
      });
    const first = await fetchHfmHistoricalCandles({ symbol: "XAUUSD", timeframe: "H1", limit: 2 });
    const second = await fetchHfmHistoricalCandles({ symbol: "XAUUSD", timeframe: "H1", limit: 4 });
    expect(first.count).toBe(2);
    expect(first.requestedCount).toBe(2);
    expect(second.count).toBe(4);
    expect(second.requestedCount).toBe(4);
    expect(second.ageSec).toBe(2);
  });

  it("request 8 then 3 does not return the larger prior window", async () => {
    mockedAgent
      .mockResolvedValueOnce({
        ok: true,
        result: {
          available: true,
          timeframe: "M15",
          candles: Array.from({ length: 8 }, (_, i) => bar(1_700_000_000 + i * 900)),
          completeness: "broker",
          ageSec: 1,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        result: {
          available: true,
          timeframe: "M15",
          candles: Array.from({ length: 3 }, (_, i) => bar(1_700_000_000 + i * 900)),
          completeness: "broker",
          ageSec: 1,
        },
      });
    const eight = await fetchHfmHistoricalCandles({ symbol: "XAUUSD", timeframe: "M15", limit: 8 });
    const three = await fetchHfmHistoricalCandles({ symbol: "XAUUSD", timeframe: "M15", limit: 3 });
    expect(eight.count).toBe(8);
    expect(three.count).toBe(3);
    expect(three.requestedCount).toBe(3);
  });
});

describe("P01-F003 raw integrity diagnostics", () => {
  it("rejects NaN/Inf and records diagnostics", () => {
    const { bars, diagnostics } = validateAndNormalizeBars([
      bar(100),
      { time: 200, open: 1, high: Number.NaN, low: 0.5, close: 0.8 },
      { time: 300, open: 1, high: Number.POSITIVE_INFINITY, low: 0.5, close: 0.8 },
    ]);
    expect(bars).toHaveLength(1);
    expect(diagnostics.nanOrInfRejected).toBeGreaterThanOrEqual(2);
  });

  it("preserves chronology anomaly before canonical sort", () => {
    const { bars, diagnostics } = validateAndNormalizeBars([
      bar(300),
      bar(100),
      bar(200),
    ]);
    expect(bars.map((b) => b.time)).toEqual([100, 200, 300]);
    expect(diagnostics.chronologyAnomalyCount).toBeGreaterThan(0);
  });

  it("distinguishes exact vs conflicting duplicates and does not last-win conflict", () => {
    const { bars, diagnostics } = validateAndNormalizeBars([
      bar(100, 10, 12, 9, 11),
      bar(100, 10, 12, 9, 11),
      bar(100, 10, 15, 9, 14),
    ]);
    expect(diagnostics.exactDuplicateCount).toBe(1);
    expect(diagnostics.conflictingDuplicateCount).toBe(1);
    expect(bars).toHaveLength(1);
    expect(bars[0]!.high).toBe(12);
  });

  it("keeps valid zero-range candles", () => {
    const { bars } = validateAndNormalizeBars([
      { time: 100, open: 50, high: 50, low: 50, close: 50, tickVolume: 0, realVolume: null, spread: 0 },
    ]);
    expect(bars).toHaveLength(1);
  });
});

describe("P01-F002 / F004 closure and comparable time", () => {
  it("does not promote unknown historical formation to CLOSED without comparable UTC", () => {
    const state = deriveHistoricalBarCandleState({
      bar: {
        time: 1_700_000_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        tickVolume: 1,
        realVolume: null,
        spread: 0,
        validationStatus: "ok",
        provenance: "native",
        openTimeUtc: null,
        brokerUtcOffsetSec: null,
        timestampNormalizationStatus: "UNKNOWN",
      } as any,
      timeframe: "H1",
      validationStatus: "ok",
      nowUtcSec: 1_800_000_000,
    });
    expect(state).toBe("UNKNOWN");
  });

  it("withholds CLOSED label with future comparable close from confirmed subset", () => {
    const eligibility = evaluateMifHttpBarConfirmedEligibility({
      bar: {
        time: 1_700_000_000,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        closed: true,
        candleState: "CLOSED",
        openTimeUtc: 1_700_000_000,
        brokerUtcOffsetSec: 0,
        timestampNormalizationStatus: "NORMALIZED",
      },
      timeframe: "H1",
      nowUtcSec: 1_700_000_000 + 100,
      evidenceKind: "live",
    });
    expect(eligibility).toBe("future_unconfirmed");
    expect(comparableBarCloseUtcSec({
      openTimeUtc: 1_700_000_000,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
      time: 1_700_000_000,
    }, "H1")).toBe(1_700_003_600);
  });

  it("excludes earlier FORMING row even when tip is CLOSED", () => {
    const now = 1_700_010_000;
    const formingBar = {
      time: 1_700_000_000,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.2,
      candleState: "FORMING",
      openTimeUtc: 1_700_000_000,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
    };
    const closedBar = {
      time: 1_700_003_600,
      open: 1.2,
      high: 2.1,
      low: 1.0,
      close: 1.8,
      candleState: "CLOSED",
      closed: true,
      openTimeUtc: 1_700_003_600,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
    };
    expect(
      evaluateMifHttpBarConfirmedEligibility({
        bar: formingBar,
        timeframe: "H1",
        nowUtcSec: now,
        evidenceKind: "live",
      }),
    ).toBe("forming_or_open");
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "XAUUSD",
      timeframes: ["H1"],
      evidenceKind: "live",
      nowMs: now * 1000,
      series: [
        {
          timeframe: "H1",
          present: true,
          freshness: "LIVE",
          bars: [formingBar, closedBar],
        },
      ],
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
    });
    const closed = gate.closedSeries.find((s) => s.timeframe === "H1")?.bars ?? [];
    expect(closed.every((b) => String(b.candleState || "").toUpperCase() !== "FORMING")).toBe(true);
    expect(closed.some((b) => b.time === closedBar.time)).toBe(true);
    expect(closed.some((b) => b.time === formingBar.time)).toBe(false);
  });

  it("positive offset uses comparable UTC (does not compare raw broker to UTC now)", () => {
    const openBroker = 1_700_000_000;
    const offset = 7200;
    const openUtc = openBroker - offset;
    const eligibility = evaluateMifHttpBarConfirmedEligibility({
      bar: {
        time: openBroker,
        open: 1,
        high: 2,
        low: 0.5,
        close: 1.5,
        openTimeUtc: openUtc,
        brokerOpenTime: openBroker,
        brokerUtcOffsetSec: offset,
        timestampNormalizationStatus: "NORMALIZED",
      },
      timeframe: "H1",
      nowUtcSec: openUtc + 3600 + 1,
      evidenceKind: "live",
    });
    expect(eligibility).toBe("confirmed_closed");
  });
});
