import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyLiveCandleBar,
  mergeCandleSnapshot,
  parseLiveCandleEvent,
} from "../../../desktop/forex/hfm-dashboard/candle-series";
import {
  integrateFormingTick,
  reconcileFormingWithServer,
} from "../../../desktop/forex/hfm-dashboard/charts/live-forming";
import type { HfmCandleBar } from "../../../desktop/forex/hfm-dashboard/types";
import type { HfmChartCandle } from "../../../desktop/forex/hfm-dashboard/charts/types";

const root = resolve(__dirname, "../../..");

function bar(time: number, close: number, extra: Partial<HfmCandleBar> = {}): HfmCandleBar {
  return {
    time,
    open: 100,
    high: Math.max(100, close),
    low: Math.min(100, close),
    close,
    ...extra,
  };
}

function chartBar(time: number, close: number, extra: Partial<HfmChartCandle> = {}): HfmChartCandle {
  return {
    time,
    open: 100,
    high: Math.max(100, close),
    low: Math.min(100, close),
    close,
    tickVolume: 1,
    realVolume: null,
    spread: null,
    closed: false,
    ...extra,
  };
}

describe("dashboard live candle series", () => {
  it("updates the forming tip in place and does not duplicate the bucket", () => {
    const first = applyLiveCandleBar([], bar(1_700_000_000, 101), false);
    const next = applyLiveCandleBar(first, bar(1_700_000_000, 102, { high: 103, low: 99 }), false);
    expect(next).toHaveLength(1);
    expect(next[0]?.close).toBe(102);
    expect(next[0]?.high).toBe(103);
    expect(next[0]?.low).toBe(99);
    expect(next[0]?.closed).toBe(false);
    expect(next[0]?.open).toBe(100);
  });

  it("commits the previous bar as closed when a new bucket opens", () => {
    const series = applyLiveCandleBar([bar(1_700_000_000, 101, { updatedFromLive: true })], bar(1_700_000_060, 102), false);
    expect(series.map((b) => b.time)).toEqual([1_700_000_000, 1_700_000_060]);
    expect(series[0]?.closed).toBe(true);
    expect(series[1]?.closed).toBe(false);
  });

  it("ignores an older live bucket", () => {
    const series = [bar(1_700_000_060, 102)];
    expect(applyLiveCandleBar(series, bar(1_700_000_000, 90), false)).toBe(series);
  });

  it("keeps a newer live close when the CopyRates snapshot refreshes the same bucket", () => {
    const current = {
      XAUUSD: {
        M1: [bar(1_700_000_000, 105, { updatedFromLive: true, closed: false, high: 106, low: 99 })],
      },
    };
    const merged = mergeCandleSnapshot(current, {
      XAUUSD: {
        M1: [bar(1_700_000_000, 101, { open: 100, high: 102, low: 100, openTimeUtc: 1_699_992_800, timestampNormalizationStatus: "NORMALIZED" })],
      },
    });
    const tip = merged.XAUUSD?.M1?.[0];
    expect(tip?.open).toBe(100);
    expect(tip?.close).toBe(105);
    expect(tip?.high).toBe(106);
    expect(tip?.low).toBe(99);
    expect(tip?.closed).toBe(false);
    expect(tip?.openTimeUtc).toBe(1_699_992_800);
  });

  it("does not invent bars from an empty snapshot", () => {
    const current = { EURUSD: { M1: [bar(1_700_000_000, 1.1)] } };
    expect(mergeCandleSnapshot(current, { EURUSD: { M1: [] } })).toEqual(current);
    expect(mergeCandleSnapshot(current, null)).toEqual(current);
  });

  it("parses hub candle_update envelopes and rejects a missing symbol", () => {
    const parsed = parseLiveCandleEvent({
      type: "candle_update",
      candle: { symbol: "xauusd", timeframe: "M1", time: 1_700_000_000, open: 1, high: 2, low: 1, close: 1.5, closed: false },
    });
    expect(parsed?.symbol).toBe("XAUUSD");
    expect(parsed?.timeframe).toBe("M1");
    expect(parsed?.bar.closed).toBe(false);
    expect(parseLiveCandleEvent({ candle: { timeframe: "M1", time: 1, open: 1, high: 1, low: 1, close: 1 } })).toBeNull();
  });

  it("dashboard store consumes candle_update and the chart does not refit every tick", () => {
    const store = readFileSync(resolve(root, "desktop/forex/hfm-dashboard/hfm-realtime-store.ts"), "utf8");
    const chart = readFileSync(resolve(root, "desktop/forex/hfm-dashboard/components/HfmCandlestickChart.tsx"), "utf8");
    const hub = readFileSync(resolve(root, "ai/market-data/mt5-hfm/realtime-hub.ts"), "utf8");
    expect(store).toContain('type === "candle_update"');
    expect(store).toContain('type === "candle_finalized"');
    expect(chart).toContain("fittedKeyRef");
    expect(chart).toContain("projectBarsToChartDomain");
    expect(hub).toContain("validateAndNormalizeBars");
  });
});

describe("chart analysis forming reconciliation", () => {
  it("commits the forming candle as closed when the next bucket opens", () => {
    const history = [chartBar(1_000, 100, { closed: true }), chartBar(1_060, 100.2, { closed: true })];
    const forming = chartBar(1_060, 101.5, { open: 100, high: 102, low: 99 });
    const next = chartBar(1_120, 103);
    const rolled = integrateFormingTick(history, forming, next);
    expect(rolled.bars).toHaveLength(2);
    expect(rolled.bars[1]).toMatchObject({ time: 1_060, closed: true, close: 101.5, high: 102, low: 99 });
    expect(rolled.forming?.time).toBe(1_120);
    expect(rolled.forming?.closed).toBe(false);
    expect(rolled.bars.filter((b) => b.time === 1_060)).toHaveLength(1);
  });

  it("keeps the newer tick close and never marks the reconciled bar closed", () => {
    const prev = chartBar(1_000, 101, { lastTickTime: 1_050, high: 102, low: 99 });
    const olderServer = chartBar(1_000, 100.2, { lastTickTime: 1_010, high: 101, low: 100 });
    const kept = reconcileFormingWithServer(prev, olderServer);
    expect(kept.close).toBe(101);
    expect(kept.high).toBe(102);
    expect(kept.low).toBe(99);
    expect(kept.closed).toBe(false);

    const newerServer = chartBar(1_000, 103, { lastTickTime: 1_080, high: 103, low: 98 });
    const taken = reconcileFormingWithServer(prev, newerServer);
    expect(taken.close).toBe(103);
    expect(taken.low).toBe(98);
    expect(taken.closed).toBe(false);
  });
});
