/**
 * Economic Calendar auto-refresh scheduler — SMT 15m cadence, idempotent boot.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS,
  HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV,
  __getHfmCalendarSchedulerNextDelayForTests,
  __resetHfmCalendarSchedulerForTests,
  bootstrapHfmCalendarScheduler,
  getHfmCalendarSchedulerStatus,
  stopHfmCalendarScheduler,
} from "../../../../ai/market-data/mt5-hfm/fundamentals/scheduler";
import {
  HFM_ECONOMIC_CALENDAR_ENABLED_ENV,
  HFM_ECONOMIC_CALENDAR_LICENSING_ENV,
} from "../../../../ai/market-data/mt5-hfm/fundamentals/contracts";
import { getBackgroundRefreshEnabled } from "../../../../ai/market-data/mt5-hfm/fundamentals/refresh";

describe("HFM calendar auto-refresh scheduler", () => {
  beforeEach(() => {
    __resetHfmCalendarSchedulerForTests();
    delete process.env[HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV];
    delete process.env[HFM_ECONOMIC_CALENDAR_ENABLED_ENV];
    delete process.env[HFM_ECONOMIC_CALENDAR_LICENSING_ENV];
  });

  afterEach(() => {
    stopHfmCalendarScheduler();
    __resetHfmCalendarSchedulerForTests();
    vi.useRealTimers();
  });

  it("stays disabled by default (safe)", async () => {
    const st = await bootstrapHfmCalendarScheduler(process.env);
    expect(st.enabled).toBe(false);
    expect(st.recoveryStatus).toBe("DISABLED");
    expect(getBackgroundRefreshEnabled()).toBe(false);
    expect(__getHfmCalendarSchedulerNextDelayForTests()).toBeNull();
  });

  it("enables once when AUTO_REFRESH=1 and is idempotent", async () => {
    process.env[HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV] = "1";
    process.env[HFM_ECONOMIC_CALENDAR_LICENSING_ENV] = "1";
    process.env[HFM_ECONOMIC_CALENDAR_ENABLED_ENV] = "1";
    const first = await bootstrapHfmCalendarScheduler(process.env);
    expect(first.enabled).toBe(true);
    expect(first.recoveryStatus).toBe("RESTORED");
    expect(first.intervalMs).toBe(HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS);
    expect(getBackgroundRefreshEnabled()).toBe(true);
    const delay = __getHfmCalendarSchedulerNextDelayForTests();
    expect(delay).toBeTruthy();
    expect(delay!).toBeLessThanOrEqual(60_000);

    const again = await bootstrapHfmCalendarScheduler(process.env);
    expect(again.enabled).toBe(true);
    expect(getHfmCalendarSchedulerStatus().enabled).toBe(true);
  });

  it("does not enable for unrecognized AUTO_REFRESH values", async () => {
    process.env[HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV] = "true";
    const st = await bootstrapHfmCalendarScheduler(process.env);
    expect(st.enabled).toBe(false);
    expect(getBackgroundRefreshEnabled()).toBe(false);
  });
});
