/**
 * Backend-owned Economic Calendar auto-refresh (ShowMyTrades).
 * SMT docs: one request every 15 minutes is sufficient; responses cached ~15m;
 * If-None-Match is free while unchanged. Limit 600 req/min/IP — we stay far below.
 * Single timer. No per-browser polling. Manual refresh remains available.
 */
import {
  HFM_ECONOMIC_CALENDAR_ENABLED_ENV,
  HFM_ECONOMIC_CALENDAR_LICENSING_ENV,
  HFM_FUNDAMENTALS_REFRESH_MIN_INTERVAL_MS,
} from "./contracts.js";
import { isEconomicCalendarLiveAllowed } from "./gate.js";
import {
  getBackgroundRefreshEnabled,
  refreshHfmEconomicCalendar,
  setBackgroundRefreshEnabled,
} from "./refresh.js";

/** SMT-documented robot cadence. */
export const HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS = 15 * 60 * 1000;
/** Never poll faster than this even if misconfigured. */
export const HFM_CALENDAR_AUTO_MIN_INTERVAL_MS = 15 * 60 * 1000;
export const HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV =
  "KWIZERA_HFM_ECONOMIC_CALENDAR_AUTO_REFRESH";
export const HFM_ECONOMIC_CALENDAR_AUTO_INTERVAL_ENV =
  "KWIZERA_HFM_ECONOMIC_CALENDAR_AUTO_INTERVAL_MS";

export type HfmCalendarSchedulerRecovery =
  | "DISABLED"
  | "RESTORED"
  | "IDLE"
  | "WAITING_GATES"
  | "FAILED";

export interface HfmCalendarSchedulerStatus {
  enabled: boolean;
  running: boolean;
  intervalMs: number;
  lastStartedAt: string | null;
  lastCompletedAt: string | null;
  lastStatus: string | null;
  lastError: string | null;
  lastEventCount: number | null;
  nextRunAt: string | null;
  recoveryStatus: HfmCalendarSchedulerRecovery;
  backgroundRefreshEnabled: boolean;
  providerDocsNote: string;
  placesOrders: false;
  mutatesBroker: false;
  acceptsForExecution: false;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let stopped = true;
let bootstrapped = false;
let enabled = false;
let intervalMs = HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS;
let nextDelayMs: number | null = null;
let status: HfmCalendarSchedulerStatus = emptyStatus();

function emptyStatus(): HfmCalendarSchedulerStatus {
  return {
    enabled: false,
    running: false,
    intervalMs: HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS,
    lastStartedAt: null,
    lastCompletedAt: null,
    lastStatus: null,
    lastError: null,
    lastEventCount: null,
    nextRunAt: null,
    recoveryStatus: "DISABLED",
    backgroundRefreshEnabled: false,
    providerDocsNote:
      "ShowMyTrades: one request / 15 minutes recommended; ETag/If-None-Match supported.",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
}

function clearTimer(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function readAutoEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env[HFM_ECONOMIC_CALENDAR_AUTO_REFRESH_ENV] ?? "").trim() === "1";
}

function readIntervalMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env[HFM_ECONOMIC_CALENDAR_AUTO_INTERVAL_ENV] ?? "");
  if (Number.isFinite(raw) && raw >= HFM_CALENDAR_AUTO_MIN_INTERVAL_MS) {
    return Math.floor(raw);
  }
  return HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS;
}

function publishStatus(patch: Partial<HfmCalendarSchedulerStatus>): void {
  status = {
    ...status,
    ...patch,
    enabled,
    intervalMs,
    backgroundRefreshEnabled: getBackgroundRefreshEnabled(),
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
}

function schedule(delayMs?: number): void {
  if (stopped || !enabled) return;
  clearTimer();
  const wait =
    typeof delayMs === "number" && Number.isFinite(delayMs)
      ? Math.max(HFM_FUNDAMENTALS_REFRESH_MIN_INTERVAL_MS, Math.floor(delayMs))
      : Math.max(HFM_CALENDAR_AUTO_MIN_INTERVAL_MS, intervalMs);
  nextDelayMs = wait;
  const nextRunAt = new Date(Date.now() + wait).toISOString();
  publishStatus({ nextRunAt });
  timer = setTimeout(() => {
    void tick();
  }, wait);
}

async function tick(): Promise<void> {
  if (stopped || !enabled) return;
  if (inFlight) {
    schedule(30_000);
    return;
  }
  if (!isEconomicCalendarLiveAllowed()) {
    publishStatus({
      recoveryStatus: "WAITING_GATES",
      lastStatus: "GATES_CLOSED",
      lastError: `Require ${HFM_ECONOMIC_CALENDAR_LICENSING_ENV}=1 and ${HFM_ECONOMIC_CALENDAR_ENABLED_ENV}=1`,
      nextRunAt: null,
    });
    schedule(Math.min(intervalMs, 5 * 60_000));
    return;
  }

  inFlight = true;
  publishStatus({
    running: true,
    lastStartedAt: new Date().toISOString(),
    lastError: null,
  });
  try {
    const result = await refreshHfmEconomicCalendar({ force: false });
    publishStatus({
      running: false,
      lastCompletedAt: new Date().toISOString(),
      lastStatus: result.code,
      lastError: result.ok ? null : result.message,
      lastEventCount: result.eventCount ?? status.lastEventCount,
      recoveryStatus: result.ok ? "IDLE" : "FAILED",
    });
  } catch (err) {
    publishStatus({
      running: false,
      lastCompletedAt: new Date().toISOString(),
      lastStatus: "FAILED",
      lastError: err instanceof Error ? err.message : String(err),
      recoveryStatus: "FAILED",
    });
  } finally {
    inFlight = false;
    // Jitter ±5% of interval to avoid synchronized storms across restarts.
    const jitter = Math.floor(intervalMs * 0.05 * (Math.random() * 2 - 1));
    schedule(Math.max(HFM_CALENDAR_AUTO_MIN_INTERVAL_MS, intervalMs + jitter));
  }
}

export function getHfmCalendarSchedulerStatus(): HfmCalendarSchedulerStatus {
  return {
    ...status,
    enabled,
    intervalMs,
    backgroundRefreshEnabled: getBackgroundRefreshEnabled(),
  };
}

/**
 * Idempotent Core boot. Enables only when AUTO_REFRESH=1 and live gates allow
 * (or waits until gates open).
 */
export async function bootstrapHfmCalendarScheduler(
  env: NodeJS.ProcessEnv = process.env,
): Promise<HfmCalendarSchedulerStatus> {
  if (bootstrapped) return getHfmCalendarSchedulerStatus();
  bootstrapped = true;

  enabled = readAutoEnabled(env);
  intervalMs = readIntervalMs(env);
  setBackgroundRefreshEnabled(enabled);
  stopped = !enabled;

  if (!enabled) {
    clearTimer();
    publishStatus({
      recoveryStatus: "DISABLED",
      nextRunAt: null,
      lastStatus: "DISABLED",
    });
    return getHfmCalendarSchedulerStatus();
  }

  stopped = false;
  publishStatus({ recoveryStatus: "RESTORED" });
  // First tick soon after Core restore (bounded), then settle on 15m cadence.
  schedule(Math.min(60_000, intervalMs));
  return getHfmCalendarSchedulerStatus();
}

export function stopHfmCalendarScheduler(): void {
  stopped = true;
  enabled = false;
  clearTimer();
  setBackgroundRefreshEnabled(false);
  publishStatus({
    recoveryStatus: "DISABLED",
    running: false,
    nextRunAt: null,
  });
}

export function __resetHfmCalendarSchedulerForTests(): void {
  clearTimer();
  inFlight = false;
  stopped = true;
  bootstrapped = false;
  enabled = false;
  intervalMs = HFM_CALENDAR_AUTO_DEFAULT_INTERVAL_MS;
  nextDelayMs = null;
  setBackgroundRefreshEnabled(false);
  status = emptyStatus();
}

export function __getHfmCalendarSchedulerNextDelayForTests(): number | null {
  return nextDelayMs;
}
