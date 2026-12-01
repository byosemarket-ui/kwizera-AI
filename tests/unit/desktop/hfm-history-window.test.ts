import { describe, expect, it } from "vitest";
import { uniteSnapshotWithLiveTip } from "../../../desktop/forex/hfm-dashboard/candle-series";
import {
  HFM_HISTORY_MAX_BARS,
  HFM_HISTORY_PAGE_BARS,
  canLoadOlderHistory,
  historyWindowCapped,
  mergeOlderBars,
  nextBrokerStartPos,
  shiftLogicalRange,
} from "../../../desktop/forex/hfm-dashboard/history-window";
import type { HfmCandleBar } from "../../../desktop/forex/hfm-dashboard/types";

describe("HFM history window", () => {
  it("keeps the page size at the Expert cap and pages by broker bars already loaded", () => {
    expect(HFM_HISTORY_PAGE_BARS).toBe(300);
    expect(nextBrokerStartPos(300)).toBe(300);
    expect(nextBrokerStartPos(600)).toBe(600);
    expect(nextBrokerStartPos(0)).toBe(0);
  });

  it("does not use the merged length, which would skip a page after live bars are added", () => {
    const existing = [
      { time: 300, close: 1.2 },
      { time: 400, close: 1.3 },
    ];
    const older = [
      { time: 100, close: 1.0 },
      { time: 300, close: 9 },
    ];
    const merged = mergeOlderBars(existing, older);
    expect(merged.map((b) => b.time)).toEqual([100, 300, 400]);
    expect(merged[1]?.close).toBe(1.2);
    expect(nextBrokerStartPos(older.length)).toBe(2);
    expect(nextBrokerStartPos(merged.length)).not.toBe(older.length);
  });

  it("stops at the memory cap while recording that the broker still has older bars", () => {
    expect(canLoadOlderHistory(300, true)).toBe(true);
    expect(canLoadOlderHistory(HFM_HISTORY_MAX_BARS, true)).toBe(false);
    expect(canLoadOlderHistory(300, false)).toBe(false);
    expect(historyWindowCapped(HFM_HISTORY_MAX_BARS, true)).toBe(true);
    expect(historyWindowCapped(300, true)).toBe(false);
  });

  it("keeps a paged REST series when the display merge is given the history cap", () => {
    const history: HfmCandleBar[] = Array.from({ length: 500 }, (_, i) => ({
      time: 1_700_000_000 + i * 60,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.1,
    }));
    expect(uniteSnapshotWithLiveTip(undefined, history)).toHaveLength(400);
    expect(uniteSnapshotWithLiveTip(undefined, history, HFM_HISTORY_MAX_BARS)).toHaveLength(500);
  });

  it("shifts the visible range by the number of prepended bars", () => {
    expect(shiftLogicalRange({ from: 2, to: 40 }, 300, 600)).toEqual({ from: 302, to: 340 });
    expect(shiftLogicalRange(null, 300, 600)).toBeNull();
  });
});
