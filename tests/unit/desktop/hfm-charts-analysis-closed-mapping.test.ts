import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { buildHfmChartsAnalysisSnapshot } from "../../../ai/market-data/mt5-hfm/charts-analysis-contract";
import type { HfmChartsAnalysisCandle } from "../../../ai/market-data/mt5-hfm/charts-analysis-contract";

/** Mirrors HfmChartsWorkspace analysis historical-candle closed mapping (S5-010 residual). */
function mapAnalysisSnapshotClosed(
  closed: unknown,
): boolean | undefined {
  return closed === true ? true : closed === false ? false : undefined;
}

function baseCandle(closed?: unknown): HfmChartsAnalysisCandle {
  const candle: HfmChartsAnalysisCandle = {
    time: 1_700_000_060,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    tickVolume: 10,
    realVolume: null,
    spread: 1,
  };
  if (arguments.length > 0) {
    candle.closed = mapAnalysisSnapshotClosed(closed);
  }
  return candle;
}

describe("S5-010 residual analysis snapshot closed mapping", () => {
  it("keeps explicit true as true", () => {
    expect(mapAnalysisSnapshotClosed(true)).toBe(true);
    const snap = buildHfmChartsAnalysisSnapshot({
      symbol: "EURUSD",
      timeframe: "M1",
      historicalCandles: [baseCandle(true)],
      freshness: "LIVE",
      validationStatus: "ok",
      sourceProvenance: "HFM_MT5",
    });
    expect(snap.historicalCandles[0]?.closed).toBe(true);
  });

  it("keeps explicit false as false", () => {
    expect(mapAnalysisSnapshotClosed(false)).toBe(false);
    const snap = buildHfmChartsAnalysisSnapshot({
      symbol: "EURUSD",
      timeframe: "M1",
      historicalCandles: [baseCandle(false)],
      freshness: "LIVE",
      validationStatus: "ok",
      sourceProvenance: "HFM_MT5",
    });
    expect(snap.historicalCandles[0]?.closed).toBe(false);
  });

  it("preserves missing closed as undefined (not true)", () => {
    expect(mapAnalysisSnapshotClosed(undefined)).toBeUndefined();
    const snap = buildHfmChartsAnalysisSnapshot({
      symbol: "EURUSD",
      timeframe: "M1",
      historicalCandles: [baseCandle()],
      freshness: "LIVE",
      validationStatus: "ok",
      sourceProvenance: "HFM_MT5",
    });
    expect(snap.historicalCandles[0]?.closed).toBeUndefined();
  });

  it("does not convert null or invalid values to true", () => {
    for (const invalid of [null, "true", "false", 1, 0, {}, []]) {
      expect(mapAnalysisSnapshotClosed(invalid)).toBeUndefined();
    }
    const snap = buildHfmChartsAnalysisSnapshot({
      symbol: "EURUSD",
      timeframe: "M1",
      historicalCandles: [baseCandle(null), baseCandle("true")],
      freshness: "LIVE",
      validationStatus: "ok",
      sourceProvenance: "HFM_MT5",
    });
    expect(snap.historicalCandles[0]?.closed).toBeUndefined();
    expect(snap.historicalCandles[1]?.closed).toBeUndefined();
  });

  it("keeps forming currentCandle explicitly closed: false", () => {
    const snap = buildHfmChartsAnalysisSnapshot({
      symbol: "EURUSD",
      timeframe: "M1",
      historicalCandles: [baseCandle(true)],
      currentCandle: {
        time: 1_700_000_120,
        open: 1.15,
        high: 1.16,
        low: 1.14,
        close: 1.155,
        tickVolume: 3,
        realVolume: null,
        spread: 1,
        closed: false,
        provenance: "live_aggregate",
      },
      freshness: "LIVE",
      validationStatus: "ok",
      sourceProvenance: "HFM_MT5",
    });
    expect(snap.currentCandle?.closed).toBe(false);
  });

  it("workspace analysis mapping preserves optional closed (no !== false coercion)", () => {
    const ws = readFileSync(
      resolve("desktop/forex/hfm-dashboard/charts/HfmChartsWorkspace.tsx"),
      "utf8",
    );
    expect(ws).not.toContain("closed: b.closed !== false");
    expect(ws).toContain(
      "closed: b.closed === true ? true : b.closed === false ? false : undefined",
    );
    expect(ws).toMatch(/currentCandle:\s*series\.forming[\s\S]*?closed:\s*false/);
    expect(ws).toContain(
      'provenance: b.closed === false ? "live_aggregate" : "native"',
    );
  });
});
