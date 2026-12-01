import { describe, expect, it } from "vitest";
import { splitCandleSnapshot, slimCandleBar } from "../../../../ai/market-data/mt5-hfm/candle-sse-payload";
import { resolveHfmChartTimeDomain } from "../../../../desktop/forex/hfm-dashboard/charts/chart-time-domain";
import {
  applyBidToFormingCandle,
  seedFormingFromBar,
} from "../../../../desktop/forex/hfm-dashboard/charts/live-forming";
import { uniteSnapshotWithLiveTip } from "../../../../desktop/forex/hfm-dashboard/candle-series";
import type { HfmChartCandle } from "../../../../desktop/forex/hfm-dashboard/charts/types";
import type { HfmCandleBar } from "../../../../desktop/forex/hfm-dashboard/types";

function historyBar(time: number, close: number): HfmChartCandle {
  return {
    time,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    tickVolume: 1,
    realVolume: null,
    spread: 2,
    closed: true,
    brokerOpenTime: time,
    openTimeUtc: time - 7200,
    timestampNormalizationStatus: "NORMALIZED",
  };
}

describe("HFM candle SSE payload", () => {
  it("splits a multi-symbol snapshot into events that fit the byte cap", () => {
    const root: Record<string, Record<string, unknown[]>> = {};
    for (const sym of ["EURUSD", "GBPUSD", "XAUUSD"]) {
      root[sym] = {};
      for (const tf of ["M1", "M15", "H1"]) {
        root[sym][tf] = Array.from({ length: 64 }, (_, i) => ({
          time: 1_700_000_000 + i * 60,
          open: 1.1,
          high: 1.2,
          low: 1.0,
          close: 1.15,
          tickVolume: i,
          brokerOpenTime: 1_700_000_000 + i * 60,
          openTimeUtc: 1_700_000_000 + i * 60 - 7200,
          timestampNormalizationStatus: "NORMALIZED",
          extraProvenance: "x".repeat(400),
        }));
      }
    }
    const slices = splitCandleSnapshot(root, 40_000);
    expect(slices.length).toBe(9);
    for (const slice of slices) {
      expect(Buffer.byteLength(JSON.stringify({ symbols: slice }))).toBeLessThanOrEqual(40_000);
      const sym = Object.keys(slice)[0]!;
      expect(Object.keys(slice[sym]!).length).toBe(1);
      const bars = Object.values(slice[sym]!)[0]!;
      expect(bars.length).toBe(64);
      expect(bars[0]).not.toHaveProperty("extraProvenance");
      expect(bars[0]?.openTimeUtc).toBe(bars[0]!.time - 7200);
    }
  });

  it("drops oldest bars only when one series still exceeds the cap", () => {
    const fat = Array.from({ length: 10 }, (_, i) => ({
      time: 1_700_000_000 + i * 60,
      open: 1,
      high: 2,
      low: 1,
      close: 1.5,
      note: "n".repeat(8_000),
    }));
    const slices = splitCandleSnapshot({ EURUSD: { M1: fat } }, 450);
    expect(slices.length).toBe(1);
    const bars = slices[0]!.EURUSD!.M1!;
    expect(bars.length).toBeGreaterThan(0);
    expect(bars.length).toBeLessThan(10);
    expect(bars[bars.length - 1]!.time).toBe(1_700_000_000 + 9 * 60);
    expect(slimCandleBar(fat[0])).not.toHaveProperty("note");
  });
});

describe("candlestick domain stays stable across a live tick", () => {
  it("keeps trusted UTC on the forming candle so the series does not flip to broker time", () => {
    const closed = [historyBar(1_700_000_000, 1.1), historyBar(1_700_000_900, 1.2)];
    const seeded = seedFormingFromBar(closed[1]!);
    const ticked = applyBidToFormingCandle(seeded, 1.25, 1_700_000_950, "M15", {
      anchorTime: seeded.time,
    });
    expect(ticked?.openTimeUtc).toBe(seeded.openTimeUtc);
    expect(ticked?.timestampNormalizationStatus).toBe("NORMALIZED");
    expect(ticked?.closed).toBe(false);
    const domain = resolveHfmChartTimeDomain([closed[0]!, ticked!]);
    expect(domain).toBe("UTC");
  });
});

describe("dashboard history is not replaced by one live bar", () => {
  it("keeps the REST series and only overlays the forming close", () => {
    const history: HfmCandleBar[] = Array.from({ length: 8 }, (_, i) => ({
      time: 1_700_000_000 + i * 900,
      open: 1.1,
      high: 1.2,
      low: 1.0,
      close: 1.11,
    }));
    const live: HfmCandleBar[] = [
      {
        time: history[7]!.time,
        open: 9,
        high: 1.4,
        low: 1.05,
        close: 1.33,
        updatedFromLive: true,
        closed: false,
      },
    ];
    const merged = uniteSnapshotWithLiveTip(live, history);
    expect(merged).toHaveLength(8);
    expect(merged[7]?.open).toBe(1.1);
    expect(merged[7]?.close).toBe(1.33);
    expect(merged[7]?.closed).toBe(false);
  });
});
