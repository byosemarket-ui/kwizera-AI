/**
 * Phase 1 Step 1.2 — WP1–4 regressions (P01-F001–F004).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildHfmHistoricalMemoryCacheKey,
  fetchHfmHistoricalCandles,
  resetHfmHistoricalEngineForTests,
  validateAndNormalizeBars,
} from "../../../../ai/market-data/mt5-hfm/historical-engine";
import {
  adaptHfmHistoricalBar,
  deriveHistoricalBarCandleState,
} from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";
import { E4_POLICY_ENFORCEMENT_ENV_KEY } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/flag.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import {
  comparableBarCloseUtcSec,
  evaluateMifHttpBarConfirmedEligibility,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-eligibility.js";

vi.mock("../../../../ai/market-data/mt5-hfm/agent-client.js", () => ({
  callMt5HfmAgent: vi.fn(),
}));

import { callMt5HfmAgent } from "../../../../ai/market-data/mt5-hfm/agent-client.js";

const ON = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" };

function closedHistoricalBar(
  time: number,
  utcOffset = 7200,
): {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  closed: true;
  openTimeUtc: number;
  brokerUtcOffsetSec: number;
  timestampNormalizationStatus: string;
} {
  return {
    time,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    closed: true,
    openTimeUtc: time - utcOffset,
    brokerUtcOffsetSec: utcOffset,
    timestampNormalizationStatus: "NORMALIZED",
  };
}

describe("P01-F001 historical engine cache keys", () => {
  afterEach(() => {
    resetHfmHistoricalEngineForTests();
    vi.mocked(callMt5HfmAgent).mockReset();
  });

  it("includes limit in the memory cache key", () => {
    const a = buildHfmHistoricalMemoryCacheKey({
      symbol: "EURUSD",
      timeframe: "H1",
      startPos: 0,
      limit: 50,
    });
    const b = buildHfmHistoricalMemoryCacheKey({
      symbol: "EURUSD",
      timeframe: "H1",
      startPos: 0,
      limit: 100,
    });
    expect(a).not.toBe(b);
    expect(a).toContain(":L50");
    expect(b).toContain(":L100");
  });

  it("does not collapse different limits into one cached response", async () => {
    const mkBar = (t: number) => ({
      time: t,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.11,
      tickVolume: 1,
    });
    const candles100 = Array.from({ length: 100 }, (_, i) => mkBar(1_700_000_000 + i * 3600));
    vi.mocked(callMt5HfmAgent).mockImplementation(async (_method, body) => {
      const limit = Number((body as { limit?: number }).limit ?? 100);
      return {
        ok: true,
        result: {
          available: true,
          timeframe: "H1",
          candles: candles100.slice(-limit),
          ageSec: 3.5,
          freshness: "LIVE",
          source: "test_fixture",
        },
      };
    });

    const r50 = await fetchHfmHistoricalCandles({ symbol: "EURUSD", timeframe: "H1", limit: 50 });
    const r100 = await fetchHfmHistoricalCandles({ symbol: "EURUSD", timeframe: "H1", limit: 100 });
    expect(r50.requestedCount).toBe(50);
    expect(r100.requestedCount).toBe(100);
    expect(r50.count).toBe(50);
    expect(r100.count).toBe(100);
    expect(r50.ageSec).toBe(3.5);
    expect(callMt5HfmAgent).toHaveBeenCalledTimes(2);

    const cached = await fetchHfmHistoricalCandles({ symbol: "EURUSD", timeframe: "H1", limit: 50 });
    expect(cached.count).toBe(50);
    expect(cached.requestedCount).toBe(50);
    expect(cached.ageSec).toBe(3.5);
    expect(callMt5HfmAgent).toHaveBeenCalledTimes(2);
  });
});

describe("P01-F003 validateAndNormalizeBars", () => {
  it("rejects NaN and classifies duplicate kinds with chronology notes", () => {
    const { bars, diagnostics } = validateAndNormalizeBars([
      { time: 300, open: 1, high: 2, low: 0.5, close: 1.5 },
      { time: 100, open: 1, high: 2, low: 0.5, close: 1.5, tickVolume: 1 },
      { time: 100, open: 1, high: 2, low: 0.5, close: 1.5, tickVolume: 2 },
      { time: 200, open: Number.NaN, high: 2, low: 0.5, close: 1.5 },
      { time: 220, open: 1, high: 2, low: 0.5, close: 1.5 },
    ]);
    expect(bars.map((b) => b.time)).toEqual([100, 220, 300]);
    expect(diagnostics.nanOrInfRejected).toBeGreaterThan(0);
    expect(diagnostics.volumeOnlyDuplicateCount).toBe(1);
    expect(diagnostics.chronologyAnomalyCount).toBeGreaterThan(0);
  });
});

describe("P01-F002 historical adapter candle state", () => {
  const base: HfmHistoricalBar = {
    time: 1_700_000_000,
    brokerOpenTime: 1_700_000_000,
    open: 1,
    high: 2,
    low: 0.5,
    close: 1.5,
    tickVolume: null,
    realVolume: null,
    spread: null,
    validationStatus: "ok",
    provenance: "native",
    openTimeUtc: null,
    brokerUtcOffsetSec: null,
    timestampNormalizationStatus: "UNTRUSTED",
    timestampNormalizationReason: null,
    timestampSource: "mt5_copyrates",
    offsetObservedAtGmtSec: null,
    offsetObservedAtBrokerSec: null,
    offsetTrust: "NONE",
    timestampObservedAt: null,
  };

  it("does not promote unproven bars to CLOSED", () => {
    expect(
      deriveHistoricalBarCandleState({
        bar: base,
        timeframe: "H1",
        validationStatus: "ok",
        nowUtcSec: 1_800_000_000,
      }),
    ).toBe("UNKNOWN");
    const adapted = adaptHfmHistoricalBar({
      bar: base,
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: 1_800_000_000,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    expect(adapted.value.candleState).toBe("UNKNOWN");
  });

  it("marks CLOSED only with trusted UTC and elapsed close boundary", () => {
    const proven = {
      ...base,
      openTimeUtc: 1_699_990_000,
      brokerUtcOffsetSec: 7200,
      timestampNormalizationStatus: "NORMALIZED",
    };
    expect(
      deriveHistoricalBarCandleState({
        bar: proven,
        timeframe: "H1",
        validationStatus: "ok",
        nowUtcSec: 1_700_010_000,
      }),
    ).toBe("CLOSED");
  });
});

describe("P01-F004 MIF HTTP gate comparable UTC", () => {
  const nowSec = 1_700_000_500;

  it("never treats raw broker open + duration as UTC when offset missing (live)", () => {
    const brokerOpen = 1_700_000_000;
    const bar = {
      time: brokerOpen,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.15,
    };
    expect(comparableBarCloseUtcSec(bar, "M15")).toBeNull();
    expect(
      evaluateMifHttpBarConfirmedEligibility({
        bar,
        timeframe: "M15",
        nowUtcSec: nowSec,
        evidenceKind: "live",
      }),
    ).toBe("unknown_provenance");
  });

  it("withholds FORMING/unproven rows from closed series on live evidence", () => {
    const openUtc = 1_700_000_000;
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["M15"],
      series: [{
        timeframe: "M15",
        bars: [
          closedHistoricalBar(1_699_999_100),
          {
            time: openUtc + 7200,
            open: 1.1,
            high: 1.2,
            low: 1.0,
            close: 1.16,
            openTimeUtc: openUtc,
            brokerUtcOffsetSec: 7200,
            timestampNormalizationStatus: "NORMALIZED",
            candleState: "FORMING",
          },
        ],
      }],
      evidenceKind: "live",
      nowMs: nowSec * 1000,
      env: ON,
    });
    expect(gate.closedSeries[0]?.bars).toHaveLength(1);
    expect(gate.formingTipExcluded).toBe(true);
  });

  it("treats W1 live tips as unknown authority without comparable close UTC", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["W1"],
      series: [{
        timeframe: "W1",
        bars: [{
          time: 1_700_000_000,
          open: 1.1,
          high: 1.2,
          low: 1.0,
          close: 1.15,
        }],
      }],
      evidenceKind: "live",
      nowMs: (1_700_000_000 + 3600) * 1000,
      env: ON,
    });
    expect(gate.candleFormation).toBe("forming");
    expect(gate.closedSeries[0]?.bars ?? []).toHaveLength(0);
  });
});