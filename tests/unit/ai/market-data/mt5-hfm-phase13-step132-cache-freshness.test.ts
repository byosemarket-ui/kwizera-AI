import { afterEach, expect, it, vi } from "vitest";
import { fetchHfmHistoricalCandles, resetHfmHistoricalEngineForTests } from "../../../../ai/market-data/mt5-hfm/historical-engine";
import { callMt5HfmAgent } from "../../../../ai/market-data/mt5-hfm/agent-client";

vi.mock("../../../../ai/market-data/mt5-hfm/agent-client.js", () => ({ callMt5HfmAgent: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
  resetHfmHistoricalEngineForTests();
});

it("P13-F042 ages LIVE history hits from the source clock, then reacquires", async () => {
  vi.useFakeTimers();
  const now = 1798634100;
  vi.setSystemTime(now * 1000);
  const opts = { symbol: "EURUSD", timeframe: "M15", limit: 60 };
  const agent = vi.mocked(callMt5HfmAgent);
  agent.mockImplementation(async () => ({
    ok: true, result: {
      available: true, source: "mql5_ondemand_copyrates", freshness: "LIVE",
      gmtTime: Date.now() / 1000 - 5,
      candles: [{ time: now - 900, open: 1, high: 2, low: 1, close: 2, tickVolume: 10 }],
    },
  } as Awaited<ReturnType<typeof callMt5HfmAgent>>));
  expect((await fetchHfmHistoricalCandles({ ...opts, refresh: true })).available).toBe(true);
  vi.setSystemTime((now + 9) * 1000);
  const cached = await fetchHfmHistoricalCandles(opts);
  expect(agent).toHaveBeenCalledTimes(1);
  vi.setSystemTime((now + 11) * 1000);
  const fresh = await fetchHfmHistoricalCandles(opts);
  expect(agent).toHaveBeenCalledTimes(2);
  expect(cached.ageSec).toBe(14);
  expect(fresh.gmtTime).toBe(now + 6);
});

it("expires age-only observations without inventing a UTC clock", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1798634100000);
  const agent = vi.mocked(callMt5HfmAgent);
  agent.mockImplementation(async () => ({
    ok: true, result: {
      available: true, freshness: "LIVE", ageSec: 3.5,
      candles: [{ time: 1798633200, open: 1, high: 2, low: 1, close: 2, tickVolume: 10 }],
    },
  } as Awaited<ReturnType<typeof callMt5HfmAgent>>));
  const opts = { symbol: "EURUSD", timeframe: "M15", limit: 60 };
  await fetchHfmHistoricalCandles(opts);
  vi.advanceTimersByTime(11500);
  const edge = await fetchHfmHistoricalCandles(opts);
  expect(edge.gmtTime).toBeNull();
  expect(edge.ageSec).toBe(15);
  expect(agent).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  await fetchHfmHistoricalCandles(opts);
  expect(agent).toHaveBeenCalledTimes(2);
});
