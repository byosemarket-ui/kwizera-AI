import { randomUUID } from "node:crypto";
import { validClock } from "./authority.js";
/**
 * Calendar refresh — manual admin POST and optional backend auto-scheduler.
 * Browser reads never trigger provider HTTP; only this module does.
 */
import {
  HFM_FUNDAMENTALS_CURRENCIES,
  HFM_FUNDAMENTALS_DEFAULT_DAYS,
  HFM_FUNDAMENTALS_REFRESH_MIN_INTERVAL_MS,
  HFM_FUNDAMENTALS_PROVIDER_ID,
} from "./contracts.js";
import { economicCalendarGateAvailability, isEconomicCalendarLiveAllowed } from "./gate.js";
import { normalizeSmtCalendarPayload } from "./normalize.js";
import { fetchShowMyTradesCalendar } from "./showmytrades-client.js";
import { getHfmFundamentalsStorage } from "./storage.js";
import type { HfmFundamentalsProviderState } from "./types.js";

let lastRefreshAtMs = 0;
let inFlight: Promise<HfmFundamentalsRefreshResult> | null = null;
let backgroundRefreshEnabled = false;

export interface HfmFundamentalsRefreshResult {
  ok: boolean;
  code: string;
  message: string;
  availability: ReturnType<typeof economicCalendarGateAvailability> | "OK" | "PARTIAL" | "UNAVAILABLE";
  notModified?: boolean;
  eventCount?: number;
  dropped?: number;
  elapsedMs?: number;
  placesOrders: false;
  mutatesBroker: false;
  backgroundRefreshEnabled: boolean;
}

export function getBackgroundRefreshEnabled(): boolean {
  return backgroundRefreshEnabled;
}

export function setBackgroundRefreshEnabled(enabled: boolean): void {
  backgroundRefreshEnabled = enabled === true;
}

function bgFlag(): boolean {
  return backgroundRefreshEnabled;
}

export async function refreshHfmEconomicCalendar(input?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<HfmFundamentalsRefreshResult> {
  if (inFlight) {
    return inFlight;
  }
  inFlight = doRefresh(input).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

async function doRefresh(input?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<HfmFundamentalsRefreshResult> {
  const gate = economicCalendarGateAvailability();
  if (gate === "LICENSING_BLOCKED" || gate === "NOT_CONFIGURED") {
    return {
      ok: false,
      code: gate,
      message:
        gate === "LICENSING_BLOCKED"
          ? "Licensing gate not cleared — live calendar refresh blocked."
          : "Economic calendar provider not enabled.",
      availability: gate,
      placesOrders: false,
      mutatesBroker: false,
      backgroundRefreshEnabled: bgFlag(),
    };
  }
  if (!isEconomicCalendarLiveAllowed()) {
    return {
      ok: false,
      code: "NOT_CONFIGURED",
      message: "Live calendar not allowed.",
      availability: "NOT_CONFIGURED",
      placesOrders: false,
      mutatesBroker: false,
      backgroundRefreshEnabled: bgFlag(),
    };
  }

  const now = Date.now();
  if (!input?.force && now - lastRefreshAtMs < HFM_FUNDAMENTALS_REFRESH_MIN_INTERVAL_MS) {
    return {
      ok: false,
      code: "RATE_LIMITED",
      message: `Refresh limited to once per ${HFM_FUNDAMENTALS_REFRESH_MIN_INTERVAL_MS / 1000}s`,
      availability: "OK",
      placesOrders: false,
      mutatesBroker: false,
      backgroundRefreshEnabled: bgFlag(),
    };
  }

  const storage = getHfmFundamentalsStorage();
  const holder = randomUUID();
  const locked = await storage.tryAcquireRefreshLock(holder);
  if (!locked) {
    return {
      ok: false,
      code: "REFRESH_IN_FLIGHT",
      message: "Another refresh is in progress.",
      availability: "OK",
      placesOrders: false,
      mutatesBroker: false,
      backgroundRefreshEnabled: bgFlag(),
    };
  }

  const prev = (await storage.loadProviderState()) ?? null;
  const attemptAt = new Date().toISOString();
  try {
    const validator = storage.readGeneration(attemptAt)?.state?.etag ?? null;
  const result = await fetchShowMyTradesCalendar({
      currency: HFM_FUNDAMENTALS_CURRENCIES.join(","),
      impact: "high,medium,low",
      days: HFM_FUNDAMENTALS_DEFAULT_DAYS,
      etag: validator,
      signal: input?.signal,
      fetchImpl: input?.fetchImpl,
    });

    if (result.notModified && !validator) {
    return {ok:false,code:"INVALID_GENERATION",message:"No matching cached representation",
      availability:"UNAVAILABLE",placesOrders:false,mutatesBroker:false,backgroundRefreshEnabled:bgFlag()};
  }
  if (result.notModified) {
      lastRefreshAtMs = Date.now();
      const state: HfmFundamentalsProviderState = {
        providerId: HFM_FUNDAMENTALS_PROVIDER_ID,
        lastSuccessAtUtc: prev?.lastSuccessAtUtc ?? attemptAt,
        lastAttemptAtUtc: attemptAt,
        lastError: null,
        etag: result.etag ?? prev?.etag ?? null,
        lastServerTime: prev?.lastServerTime ?? null,
        lastCount: prev?.lastCount ?? null,
        attribution: prev?.attribution ?? null,
        backgroundRefreshEnabled: bgFlag(),
      };
      await storage.saveProviderState(state);
      return {
        ok: true,
        code: "NOT_MODIFIED",
        message: "Calendar unchanged (HTTP 304).",
        availability: "OK",
        notModified: true,
        eventCount: prev?.lastCount ?? 0,
        elapsedMs: result.elapsedMs,
        placesOrders: false,
        mutatesBroker: false,
        backgroundRefreshEnabled: bgFlag(),
      };
    }

    if (!result.ok || result.json == null) {
      const state: HfmFundamentalsProviderState = {
        providerId: HFM_FUNDAMENTALS_PROVIDER_ID,
        lastSuccessAtUtc: prev?.lastSuccessAtUtc ?? null,
        lastAttemptAtUtc: attemptAt,
        lastError: result.errorMessage ?? result.errorCode ?? "UNKNOWN",
        etag: prev?.etag ?? null,
        lastServerTime: prev?.lastServerTime ?? null,
        lastCount: prev?.lastCount ?? null,
        attribution: prev?.attribution ?? null,
        backgroundRefreshEnabled: bgFlag(),
      };
      await storage.saveProviderState(state);
      return {
        ok: false,
        code: result.errorCode ?? "UNAVAILABLE",
        message: result.errorMessage ?? "Provider fetch failed",
        availability: "UNAVAILABLE",
        elapsedMs: result.elapsedMs,
        placesOrders: false,
        mutatesBroker: false,
        backgroundRefreshEnabled: bgFlag(),
      };
    }

    const observed = new Date().toISOString();
    const normalized = normalizeSmtCalendarPayload(result.json, observed);
    const unique = new Set(normalized.events.map(e=>e.eventId));
    const envelope = result.json as Record<string,unknown>;
    if (envelope.has_more || envelope.next || envelope.truncated || envelope.error ||
        (envelope.count != null && envelope.count!==normalized.events.length) ||
        normalized.events.some(e=>!HFM_FUNDAMENTALS_CURRENCIES.some(c=>c===e.currency) ||
          !["high","medium","low"].includes(e.impact) || e.status==="unknown") ||
        !normalized.events.length || normalized.dropped || normalized.count!==normalized.events.length ||
        unique.size!==normalized.events.length || normalized.events.length>4096 ||
        normalized.events.some(e=>!validClock(e))) {
      if(prev) await storage.saveProviderState({...prev,lastError:"INVALID_GENERATION",lastAttemptAtUtc:attemptAt});
      return {ok:false,code:"INVALID_GENERATION",message:"Incomplete or ambiguous calendar response",
        availability:"UNAVAILABLE", placesOrders:false, mutatesBroker:false,backgroundRefreshEnabled:bgFlag()};
    }
    lastRefreshAtMs = Date.now();
    const state: HfmFundamentalsProviderState = {
      providerId: HFM_FUNDAMENTALS_PROVIDER_ID,
      lastSuccessAtUtc: observed,
      lastAttemptAtUtc: attemptAt,
      lastError: null,
      etag: result.etag,
      lastServerTime: normalized.serverTime,
      lastCount: normalized.events.length,
      attribution: normalized.attribution,
      backgroundRefreshEnabled: bgFlag(),
    };
    storage.ledger.publish(normalized.events,state,holder);
    await storage.saveProviderState(state);

    return {
      ok: true,
      code: "REFRESHED",
      message: "Calendar refreshed from ShowMyTrades.",
      availability: normalized.dropped > 0 ? "PARTIAL" : "OK",
      notModified: false,
      eventCount: normalized.events.length,
      dropped: normalized.dropped,
      elapsedMs: result.elapsedMs,
      placesOrders: false,
      mutatesBroker: false,
      backgroundRefreshEnabled: bgFlag(),
    };
  } finally {
    await storage.releaseRefreshLock(holder);
  }
}

/** Test helper */
export function __resetFundamentalsRefreshForTests(): void {
  lastRefreshAtMs = 0;
  inFlight = null;
  backgroundRefreshEnabled = false;
}
