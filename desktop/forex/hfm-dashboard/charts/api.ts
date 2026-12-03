/**
 * HFM Charts REST client — STEP 2 market APIs only (HFM_MT5).
 */
import {
  buildForexAdminHeaders,
  getForexAdminToken,
} from "../../admin-access/forex-admin-token";
import { HfmMwApiError } from "../market-watch/api";
import type { HfmChartCandle, HfmChartTemplate, HfmDrawing } from "./types";

const CANDLES = "/api/forex/providers/mt5-hfm/market/candles";
const TICKS = "/api/forex/providers/mt5-hfm/market/ticks";
const LIVE_CANDLE = "/api/forex/providers/mt5-hfm/market/live-candle";
const QUOTE_WATCH = "/api/forex/providers/mt5-hfm/market/quote-watch";
const QUOTE = "/api/forex/providers/mt5-hfm/quotes";
const DRAWINGS = "/api/forex/providers/mt5-hfm/charts/drawings";
const TEMPLATES = "/api/forex/providers/mt5-hfm/charts/templates";
const PREFERENCES = "/api/forex/providers/mt5-hfm/charts/preferences";

export interface HfmChartPreferencesPayload {
  chartType: "candlestick" | "ohlc" | "line" | "area";
  showGrid: boolean;
  defaultTimeframe: string;
  lastSymbol: string | null;
  indicators: Array<Record<string, unknown>>;
  updatedAt?: string;
  revision?: number;
}

async function requestJson<T>(
  path: string,
  init?: { method?: string; body?: unknown; signal?: AbortSignal },
): Promise<{ status: number; body: T }> {
  if (!getForexAdminToken()) {
    throw new HfmMwApiError("AUTH_REQUIRED", "Admin API token required for HFM Charts.");
  }
  const method = init?.method ?? "GET";
  const headers = buildForexAdminHeaders(path, {
    includeJsonContentType: init?.body !== undefined,
  });
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      cache: "no-store",
      signal: init?.signal,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (err) {
    if (init?.signal?.aborted) throw err;
    throw new HfmMwApiError(
      "NETWORK",
      err instanceof Error ? err.message : "Network error contacting HFM Charts API",
    );
  }
  let body: T;
  try {
    body = (await res.json()) as T;
  } catch {
    throw new HfmMwApiError("HTTP_ERROR", `Invalid JSON (${res.status})`, res.status);
  }
  if (res.status === 401 || res.status === 403) {
    throw new HfmMwApiError("AUTH_REJECTED", "HFM Charts admin authorization rejected.", res.status);
  }
  return { status: res.status, body };
}

/**
 * S5-010 — Only an explicit boolean is authoritative closure state.
 * Missing / null / invalid values stay unconfirmed (never default to closed).
 */
export function resolveHfmChartBarClosed(value: unknown): boolean | undefined {
  if (value === true) return true;
  if (value === false) return false;
  return undefined;
}

/** Normalize REST/SSE candle rows for chart consumers (fail-safe closed semantics). */
export function normalizeHfmChartBars(raw: unknown[]): HfmChartCandle[] {
  const out: HfmChartCandle[] = [];
  let last = -1;
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    const time = typeof r.time === "number" ? r.time : Number(r.time);
    const open = Number(r.open);
    const high = Number(r.high);
    const low = Number(r.low);
    const close = Number(r.close);
    if (![time, open, high, low, close].every((n) => Number.isFinite(n) && n > 0)) continue;
    if (high < Math.max(open, close) || low > Math.min(open, close) || high < low) continue;
    if (time <= last) continue;
    last = time;
    const closed = resolveHfmChartBarClosed(r.closed);
    const bar: HfmChartCandle = {
      time,
      open,
      high,
      low,
      close,
      tickVolume: typeof r.tickVolume === "number" ? r.tickVolume : null,
      realVolume: typeof r.realVolume === "number" ? r.realVolume : null,
      spread: typeof r.spread === "number" ? r.spread : null,
      brokerOpenTime:
        typeof r.brokerOpenTime === "number" ? r.brokerOpenTime : time,
      openTimeUtc: typeof r.openTimeUtc === "number" ? r.openTimeUtc : null,
      brokerUtcOffsetSec:
        typeof r.brokerUtcOffsetSec === "number" ? r.brokerUtcOffsetSec : null,
      timestampNormalizationStatus:
        typeof r.timestampNormalizationStatus === "string"
          ? r.timestampNormalizationStatus
          : null,
      timestampNormalizationReason:
        typeof r.timestampNormalizationReason === "string"
          ? r.timestampNormalizationReason
          : null,
      timestampSource:
        typeof r.timestampSource === "string" ? r.timestampSource : null,
      receiveTimestamp:
        typeof r.receiveTimestamp === "string" ? r.receiveTimestamp : null,
      lastTickTime: typeof r.lastTickTime === "number" ? r.lastTickTime : null,
    };
    if (closed !== undefined) bar.closed = closed;
    out.push(bar);
  }
  return out;
}

export interface HfmChartsHistoryResult {
  ok: boolean;
  available: boolean;
  symbol: string;
  timeframe: string;
  bars: HfmChartCandle[];
  count: number;
  hasMore: boolean;
  source: string | null;
  freshness: string | null;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
  errors: string[];
  currentCandle: HfmChartCandle | null;
}

export async function fetchHfmChartsCandles(opts: {
  symbol: string;
  timeframe: string;
  limit?: number;
  startPos?: number;
  refresh?: boolean;
  signal?: AbortSignal;
}): Promise<HfmChartsHistoryResult> {
  const { status, body } = await requestJson<Record<string, unknown>>(CANDLES, {
    method: "POST",
    signal: opts.signal,
    body: {
      environment: "demo",
      symbol: opts.symbol,
      timeframe: opts.timeframe,
      limit: opts.limit ?? 200,
      startPos: opts.startPos ?? 0,
      refresh: Boolean(opts.refresh),
    },
  });
  if (body.provider != null && body.provider !== "HFM_MT5") {
    throw new HfmMwApiError("PROVIDER_MISMATCH", `Unexpected provider: ${String(body.provider)}`);
  }
  const rawBars = Array.isArray(body.bars) ? body.bars : [];
  const bars = normalizeHfmChartBars(rawBars);
  const forming = body.currentCandle && typeof body.currentCandle === "object"
    ? normalizeHfmChartBars([body.currentCandle])[0] ?? null
    : null;
  if (forming) forming.closed = false;
  return {
    ok: Boolean(body.ok) && status < 500,
    available: Boolean(body.available) && bars.length > 0,
    symbol: String(body.symbol ?? opts.symbol).toUpperCase(),
    timeframe: String(body.timeframe ?? opts.timeframe),
    bars,
    count: bars.length,
    hasMore: Boolean(body.hasMore),
    source: typeof body.source === "string" ? body.source : null,
    freshness: typeof body.freshness === "string" ? body.freshness : null,
    oldestTimestamp: typeof body.oldestTimestamp === "number" ? body.oldestTimestamp : bars[0]?.time ?? null,
    newestTimestamp: typeof body.newestTimestamp === "number" ? body.newestTimestamp : bars[bars.length - 1]?.time ?? null,
    errors: Array.isArray(body.errors) ? body.errors.map(String) : [],
    currentCandle: forming,
  };
}

export async function setHfmChartsQuoteWatch(symbols: string[], signal?: AbortSignal): Promise<boolean> {
  const { body } = await requestJson<Record<string, unknown>>(QUOTE_WATCH, {
    method: "POST",
    signal,
    body: { symbols: symbols.slice(0, 8) },
  });
  return Boolean(body.ok || body.requested);
}

export async function fetchHfmChartsQuote(
  symbol: string,
  signal?: AbortSignal,
): Promise<{ bid: number | null; ask: number | null; spread: number | null; digits: number | null; tickTime: number | null; receivedAt: string | null } | null> {
  const path = `${QUOTE}/${encodeURIComponent(symbol.toUpperCase())}`;
  try {
    const { status, body } = await requestJson<Record<string, unknown>>(path, { signal });
    if (status >= 400) return null;
    const q = (body.quote ?? body) as Record<string, unknown>;
    return {
      bid: typeof q.bid === "number" ? q.bid : null,
      ask: typeof q.ask === "number" ? q.ask : null,
      spread: typeof q.spread === "number" ? q.spread : null,
      digits: typeof q.digits === "number" ? q.digits : null,
      tickTime: typeof q.quoteTimestamp === "number" ? q.quoteTimestamp : typeof q.tickTime === "number" ? q.tickTime : null,
      receivedAt: typeof q.receivedAt === "string" ? q.receivedAt : null,
    };
  } catch {
    return null;
  }
}

export async function fetchHfmLiveCandle(
  symbol: string,
  timeframe: string,
  signal?: AbortSignal,
): Promise<HfmChartCandle | null> {
  const path = `${LIVE_CANDLE}?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}`;
  try {
    const { status, body } = await requestJson<Record<string, unknown>>(path, { signal });
    if (status >= 400 || !body.currentCandle) return null;
    const bars = normalizeHfmChartBars([body.currentCandle]);
    if (!bars[0]) return null;
    bars[0].closed = false;
    return bars[0];
  } catch {
    return null;
  }
}

export async function fetchHfmChartDrawings(
  symbol: string,
  timeframe: string,
  signal?: AbortSignal,
): Promise<{ drawings: HfmDrawing[]; revision: number }> {
  const path = `${DRAWINGS}?symbol=${encodeURIComponent(symbol)}&timeframe=${encodeURIComponent(timeframe)}`;
  try {
    const { status, body } = await requestJson<{ drawings?: HfmDrawing[]; revision?: number }>(path, { signal });
    if (status >= 400 || !Array.isArray(body.drawings)) return { drawings: [], revision: 0 };
    return { drawings: body.drawings, revision: typeof body.revision === "number" ? body.revision : 0 };
  } catch {
    return { drawings: [], revision: 0 };
  }
}

export async function saveHfmChartDrawings(
  symbol: string,
  timeframe: string,
  drawings: HfmDrawing[],
  expectedRevision?: number | null,
  signal?: AbortSignal,
): Promise<{ drawings: HfmDrawing[]; revision: number; conflict: boolean }> {
  const { status, body } = await requestJson<{
    drawings?: HfmDrawing[];
    revision?: number;
    conflict?: boolean;
  }>(DRAWINGS, {
    method: "PUT",
    signal,
    body: { symbol, timeframe, drawings, expectedRevision: expectedRevision ?? undefined },
  });
  return {
    drawings: Array.isArray(body.drawings) ? body.drawings : drawings,
    revision: typeof body.revision === "number" ? body.revision : expectedRevision ?? 0,
    conflict: status === 409 || Boolean(body.conflict),
  };
}

export async function fetchHfmChartPreferences(
  signal?: AbortSignal,
): Promise<HfmChartPreferencesPayload | null> {
  try {
    const { status, body } = await requestJson<{ preferences?: HfmChartPreferencesPayload | null }>(
      PREFERENCES,
      { signal },
    );
    if (status >= 400) return null;
    return body.preferences ?? null;
  } catch {
    return null;
  }
}

export async function saveHfmChartPreferences(
  preferences: HfmChartPreferencesPayload,
  expectedRevision?: number | null,
  signal?: AbortSignal,
): Promise<{ preferences: HfmChartPreferencesPayload | null; conflict: boolean }> {
  try {
    const { status, body } = await requestJson<{
      preferences?: HfmChartPreferencesPayload;
      conflict?: boolean;
    }>(PREFERENCES, {
      method: "PUT",
      signal,
      body: { preferences, expectedRevision: expectedRevision ?? undefined },
    });
    return {
      preferences: body.preferences ?? null,
      conflict: status === 409 || Boolean(body.conflict),
    };
  } catch {
    return { preferences: null, conflict: false };
  }
}

export async function clearHfmChartDrawings(
  symbol: string,
  timeframe: string,
  signal?: AbortSignal,
): Promise<void> {
  await requestJson(DRAWINGS, {
    method: "DELETE",
    signal,
    body: { symbol, timeframe },
  });
}

export async function fetchHfmChartTemplates(signal?: AbortSignal): Promise<{
  templates: HfmChartTemplate[];
  defaultTemplateId: string | null;
}> {
  try {
    const { body } = await requestJson<{
      templates?: HfmChartTemplate[];
      defaultTemplateId?: string | null;
    }>(TEMPLATES, { signal });
    return {
      templates: Array.isArray(body.templates) ? body.templates : [],
      defaultTemplateId: body.defaultTemplateId ?? null,
    };
  } catch {
    return { templates: [], defaultTemplateId: null };
  }
}

export async function saveHfmChartTemplate(
  template: HfmChartTemplate,
  signal?: AbortSignal,
): Promise<HfmChartTemplate | null> {
  try {
    const { body } = await requestJson<{ template?: HfmChartTemplate }>(TEMPLATES, {
      method: "POST",
      signal,
      body: { template },
    });
    return body.template ?? null;
  } catch {
    return null;
  }
}

export async function renameHfmChartTemplate(
  id: string,
  name: string,
  signal?: AbortSignal,
): Promise<HfmChartTemplate | null> {
  try {
    const { body } = await requestJson<{ template?: HfmChartTemplate }>(TEMPLATES, {
      method: "PATCH",
      signal,
      body: { id, name },
    });
    return body.template ?? null;
  } catch {
    return null;
  }
}

export async function deleteHfmChartTemplate(id: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const { body } = await requestJson<{ ok?: boolean }>(TEMPLATES, {
      method: "DELETE",
      signal,
      body: { id },
    });
    return Boolean(body.ok);
  } catch {
    return false;
  }
}

export async function setDefaultHfmChartTemplate(
  id: string | null,
  signal?: AbortSignal,
): Promise<boolean> {
  try {
    const { body } = await requestJson<{ ok?: boolean }>(TEMPLATES, {
      method: "PATCH",
      signal,
      body: { id, setDefault: true },
    });
    return Boolean(body.ok);
  } catch {
    return false;
  }
}

const ANALYSIS_CONTEXT = "/api/forex/providers/mt5-hfm/analysis/context";
const ANALYSIS_STATUS = "/api/forex/providers/mt5-hfm/analysis/status";
const ANALYSIS_REASON = "/api/forex/providers/mt5-hfm/analysis/reason";
const ANALYSIS_ANALYZE_NOW = "/api/forex/providers/mt5-hfm/analysis/analyze-now";
const ANALYSIS_AUTO = "/api/forex/providers/mt5-hfm/analysis/auto-analysis";
const ANALYSIS_INTELLIGENCE = "/api/forex/providers/mt5-hfm/analysis/intelligence";
const ANALYSIS_SCENARIO = "/api/forex/providers/mt5-hfm/analysis/scenario";
const FUNDAMENTALS_STATUS = "/api/forex/providers/mt5-hfm/fundamentals/status";
const FUNDAMENTALS_CALENDAR = "/api/forex/providers/mt5-hfm/fundamentals/calendar";
const ANALYSIS_FUNDAMENTALS = "/api/forex/providers/mt5-hfm/analysis/fundamentals";

/** Phase 2 — prepare multi-TF context + backend chart images (no OpenAI reasoning). */
export async function prepareHfmAnalysisContextRequest(input: {
  symbol: string;
  chartTimeframe: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(ANALYSIS_CONTEXT, {
    method: "POST",
    signal: input.signal,
    body: {
      symbol: input.symbol,
      chartTimeframe: input.chartTimeframe,
      provider: "HFM_MT5",
    },
  });
  return { httpStatus: status, ...body };
}

export async function fetchHfmAnalysisPrepStatus(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { body } = await requestJson<Record<string, unknown>>(ANALYSIS_STATUS, { signal });
  return body;
}

/** Phase 3 — manual AI reasoning against an immutable Phase 2 context. */
export async function runHfmAiReasoningRequest(input: {
  contextId: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(ANALYSIS_REASON, {
    method: "POST",
    signal: input.signal,
    body: {
      contextId: input.contextId,
      provider: "HFM_MT5",
    },
  });
  return { httpStatus: status, ...body };
}

/** Phase 4 — one-shot Analyze Now (prepare + reason; does not enable Auto Analysis). */
export async function analyzeHfmNowRequest(input: {
  symbol: string;
  chartTimeframe: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(ANALYSIS_ANALYZE_NOW, {
    method: "POST",
    signal: input.signal,
    body: {
      symbol: input.symbol,
      chartTimeframe: input.chartTimeframe,
      provider: "HFM_MT5",
    },
  });
  return { httpStatus: status, ...body };
}

export async function fetchHfmAutoAnalysisStatus(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { body } = await requestJson<Record<string, unknown>>(ANALYSIS_AUTO, { signal });
  return body;
}

export async function enableHfmAutoAnalysisRequest(input: {
  symbol: string;
  chartTimeframe: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(`${ANALYSIS_AUTO}/enable`, {
    method: "POST",
    signal: input.signal,
    body: {
      symbol: input.symbol,
      chartTimeframe: input.chartTimeframe,
    },
  });
  return { httpStatus: status, ...body };
}

export async function disableHfmAutoAnalysisRequest(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(`${ANALYSIS_AUTO}/disable`, {
    method: "POST",
    signal,
    body: {},
  });
  return { httpStatus: status, ...body };
}

export async function updateHfmAutoAnalysisSymbolRequest(input: {
  symbol: string;
  chartTimeframe?: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(`${ANALYSIS_AUTO}/symbol`, {
    method: "POST",
    signal: input.signal,
    body: {
      symbol: input.symbol,
      chartTimeframe: input.chartTimeframe,
    },
  });
  return { httpStatus: status, ...body };
}

/** Phase 6 — read-only intelligence summary by exact snapshotId. */
export async function fetchHfmIntelligenceSummary(input: {
  snapshotId: string;
  symbol?: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  if (input.symbol) q.set("symbol", input.symbol);
  const qs = q.toString();
  const path = `${ANALYSIS_INTELLIGENCE}/${encodeURIComponent(input.snapshotId)}${qs ? `?${qs}` : ""}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal: input.signal });
  return { httpStatus: status, ...body };
}

/** Phase 6 — read-only scenario package summary by exact snapshotId. */
export async function fetchHfmScenarioSummary(input: {
  snapshotId: string;
  symbol?: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  if (input.symbol) q.set("symbol", input.symbol);
  const qs = q.toString();
  const path = `${ANALYSIS_SCENARIO}/${encodeURIComponent(input.snapshotId)}${qs ? `?${qs}` : ""}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal: input.signal });
  return { httpStatus: status, ...body };
}

export async function fetchHfmReasonHistory(input: {
  symbol?: string;
  limit?: number;
  offset?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  if (input.symbol) q.set("symbol", input.symbol);
  if (input.limit != null) q.set("limit", String(input.limit));
  if (input.offset != null) q.set("offset", String(input.offset));
  const qs = q.toString();
  const path = `${ANALYSIS_REASON}/history${qs ? `?${qs}` : ""}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal: input.signal });
  return { httpStatus: status, ...body };
}

export async function fetchHfmReasonById(
  analysisId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const path = `${ANALYSIS_REASON}/${encodeURIComponent(analysisId)}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal });
  return { httpStatus: status, ...body };
}

/** Phase 7 — economic calendar status (gated; may be LICENSING_BLOCKED). */
export async function fetchHfmFundamentalsStatus(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(FUNDAMENTALS_STATUS, {
    signal,
  });
  return { httpStatus: status, ...body };
}

/** Phase 7 — read-only calendar query (admin-auth; gated). */
export async function fetchHfmEconomicCalendar(input: {
  currency?: string;
  impact?: string;
  limit?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  if (input.currency) q.set("currency", input.currency);
  if (input.impact) q.set("impact", input.impact ?? "high,medium");
  if (input.limit != null) q.set("limit", String(input.limit));
  const qs = q.toString();
  const path = `${FUNDAMENTALS_CALENDAR}${qs ? `?${qs}` : ""}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal: input.signal });
  return { httpStatus: status, ...body };
}

/** Phase 7 — snapshot-joined fundamentals package. */
export async function fetchHfmFundamentalsSnapshot(input: {
  snapshotId: string;
  symbol?: string;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  if (input.symbol) q.set("symbol", input.symbol);
  const qs = q.toString();
  const path = `${ANALYSIS_FUNDAMENTALS}/${encodeURIComponent(input.snapshotId)}${qs ? `?${qs}` : ""}`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal: input.signal });
  return { httpStatus: status, ...body };
}

/** Phase 04 — list HFM MT5 opportunity lifecycle records (analytical). */
const MIF_CANDIDATES = "/api/forex/providers/mt5-hfm/mif/candidates";
const MIF_LIFECYCLE_MONITOR = "/api/forex/providers/mt5-hfm/mif/lifecycle-monitor";

export async function fetchHfmOpportunityLifecycleList(input: {
  symbol: string;
  lifecycleState?: string;
  monitorable?: boolean;
  limit?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const q = new URLSearchParams();
  q.set("symbol", input.symbol);
  if (input.lifecycleState) q.set("lifecycleState", input.lifecycleState);
  if (input.monitorable) q.set("monitorable", "1");
  if (input.limit != null) q.set("limit", String(input.limit));
  const { status, body } = await requestJson<Record<string, unknown>>(
    `${MIF_CANDIDATES}?${q.toString()}`,
    { signal: input.signal },
  );
  return { httpStatus: status, ...body };
}

export async function fetchHfmOpportunityLifecycleHistory(
  candidateId: string,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const path = `${MIF_CANDIDATES}/${encodeURIComponent(candidateId)}/history`;
  const { status, body } = await requestJson<Record<string, unknown>>(path, { signal });
  return { httpStatus: status, ...body };
}

export async function fetchHfmOpportunityLifecycleMonitorStatus(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    `${MIF_LIFECYCLE_MONITOR}/status`,
    { signal },
  );
  return { httpStatus: status, ...body };
}

/** Phase 05 — buyer/seller pressure (analytical proxy; not probability). */
const MIF_BUYER_SELLER_PRESSURE = "/api/forex/providers/mt5-hfm/mif/buyer-seller-pressure";

export async function fetchHfmBuyerSellerPressure(input: {
  symbol: string;
  timeframes?: string[];
  candleLimit?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    MIF_BUYER_SELLER_PRESSURE,
    {
      method: "POST",
      body: {
        symbol: input.symbol,
        providerId: "HFM_MT5",
        timeframes: input.timeframes ?? ["H1", "H4", "M15"],
        candleLimit: input.candleLimit ?? 120,
      },
      signal: input.signal,
    },
  );
  return { httpStatus: status, ...body };
}

export async function fetchHfmBuyerSellerPressureCapability(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    `${MIF_BUYER_SELLER_PRESSURE}/capability`,
    { signal },
  );
  return { httpStatus: status, ...body };
}

/** Phase 06 — deep technical intelligence (analytical; not probability). */
const MIF_DEEP_TECHNICAL = "/api/forex/providers/mt5-hfm/mif/deep-technical-intelligence";

export async function fetchHfmDeepTechnicalIntelligence(input: {
  symbol: string;
  timeframes?: string[];
  primaryTimeframe?: string;
  candleLimit?: number;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    MIF_DEEP_TECHNICAL,
    {
      method: "POST",
      body: {
        symbol: input.symbol,
        providerId: "HFM_MT5",
        timeframes: input.timeframes ?? ["H4", "H1", "M15"],
        primaryTimeframe: input.primaryTimeframe ?? "H1",
        candleLimit: input.candleLimit ?? 120,
      },
      signal: input.signal,
    },
  );
  return { httpStatus: status, ...body };
}

export async function fetchHfmDeepTechnicalIntelligenceCapability(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    `${MIF_DEEP_TECHNICAL}/capability`,
    { signal },
  );
  return { httpStatus: status, ...body };
}

/** Phase 07 — external market intelligence (analytical; not probability). */
const MIF_EXTERNAL_MARKET = "/api/forex/providers/mt5-hfm/mif/external-market-intelligence";

export async function fetchHfmExternalMarketIntelligence(input: {
  symbol: string;
  asOfUtc?: string;
  snapshotId?: string;
  fixtureEvents?: unknown[];
  technicalBias?: Record<string, unknown>;
  signal?: AbortSignal;
}): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    MIF_EXTERNAL_MARKET,
    {
      method: "POST",
      body: {
        symbol: input.symbol,
        providerId: "HFM_MT5",
        asOfUtc: input.asOfUtc,
        snapshotId: input.snapshotId,
        fixtureEvents: input.fixtureEvents,
        technicalBias: input.technicalBias,
      },
      signal: input.signal,
    },
  );
  return { httpStatus: status, ...body };
}

export async function fetchHfmExternalMarketIntelligenceCapability(
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const { status, body } = await requestJson<Record<string, unknown>>(
    `${MIF_EXTERNAL_MARKET}/capability`,
    { signal },
  );
  return { httpStatus: status, ...body };
}

export { TICKS };
