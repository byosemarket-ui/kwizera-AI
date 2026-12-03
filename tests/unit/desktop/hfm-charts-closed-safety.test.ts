import { describe, expect, it } from "vitest";
import {
  normalizeHfmChartBars,
  resolveHfmChartBarClosed,
} from "../../../desktop/forex/hfm-dashboard/charts/api";

function baseBar(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    time: 1_700_000_060,
    open: 1.1,
    high: 1.2,
    low: 1.0,
    close: 1.15,
    ...overrides,
  };
}

describe("S5-010 chart candle closed-state safety", () => {
  it("keeps explicit closed:true as true", () => {
    expect(resolveHfmChartBarClosed(true)).toBe(true);
    const [bar] = normalizeHfmChartBars([baseBar({ closed: true })]);
    expect(bar?.closed).toBe(true);
  });

  it("keeps explicit closed:false as false", () => {
    expect(resolveHfmChartBarClosed(false)).toBe(false);
    const [bar] = normalizeHfmChartBars([baseBar({ closed: false })]);
    expect(bar?.closed).toBe(false);
  });

  it("does not convert missing closed to true", () => {
    expect(resolveHfmChartBarClosed(undefined)).toBeUndefined();
    const [bar] = normalizeHfmChartBars([baseBar()]);
    expect(bar).toBeDefined();
    expect(Object.prototype.hasOwnProperty.call(bar, "closed")).toBe(false);
    expect(bar?.closed).toBeUndefined();
  });

  it("does not convert closed:null to true", () => {
    expect(resolveHfmChartBarClosed(null)).toBeUndefined();
    const [bar] = normalizeHfmChartBars([baseBar({ closed: null })]);
    expect(bar?.closed).toBeUndefined();
  });

  it("treats invalid closure input as unconfirmed (not closed)", () => {
    for (const invalid of ["true", "false", 1, 0, {}, []]) {
      expect(resolveHfmChartBarClosed(invalid)).toBeUndefined();
    }
    const [bar] = normalizeHfmChartBars([baseBar({ closed: "true" })]);
    expect(bar?.closed).toBeUndefined();
  });

  it("keeps a forming-candle response unclosed through normalization", () => {
    const [bar] = normalizeHfmChartBars([
      baseBar({
        closed: false,
        tickVolume: 12,
        provenance: "live_aggregate",
      }),
    ]);
    expect(bar?.closed).toBe(false);
  });

  it("keeps an explicitly finalized/historical bar closed when source marks closed", () => {
    const [bar] = normalizeHfmChartBars([
      baseBar({
        closed: true,
        tickVolume: 40,
      }),
    ]);
    expect(bar?.closed).toBe(true);
  });
});
