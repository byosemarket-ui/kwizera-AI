/**
 * STEP 2 — HFM MT5 historical candle engine (CopyRates via agent).
 * Engine 3 — attaches candle time provenance without altering OHLC.
 */
import { callMt5HfmAgent } from "./agent-client.js";
import { DEFAULT_MT5_HFM_FRESHNESS_POLICY, isValidOhlcCandle } from "./freshness.js";
import {
  enrichBarsWithCandleTimeProvenance,
  type HfmCandleTimeProvenance,
} from "./candle-timestamp.js";
import { ensureHfmOffsetArchiveLoadedSync } from "./offset-archive.js";
import { timeframeSeconds } from "./live-candle-engine.js";

export const HFM_HISTORY_PROVIDER = "HFM_MT5" as const;

const NORMALIZATION_DIAGNOSTIC_MAX = 8;

export interface HfmHistoricalBar extends HfmCandleTimeProvenance {
  /** Legacy broker-domain candle-open seconds (compatibility). */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  materialRevisionAvailableAtUtcSec?: number;
  materialRevisionSource?: "SYSTEM_FIRST_SEEN";
  materialRevisionId?: number;
  availableAtUtcSec?: number;
  tickVolume: number | null;
  realVolume: number | null;
  spread: number | null;
  validationStatus: "ok" | "rejected";
  provenance: "native" | "cached";
}

export interface HfmHistoricalBarNormalizationDiagnostics {
  rejected: number;
  exactDuplicateCount: number;
  conflictingDuplicateCount: number;
  volumeOnlyDuplicateCount: number;
  chronologyAnomalyCount: number;
  nanOrInfRejected: number;
  chronologyAnomalies: string[];
  duplicateNotes: string[];
}

export interface HfmHistoricalResult {
  provider: typeof HFM_HISTORY_PROVIDER;
  environment: "demo";
  symbol: string;
  timeframe: string;
  available: boolean;
  bars: HfmHistoricalBar[];
  count: number;
  requestedCount: number;
  hasMore: boolean;
  source: string | null;
  freshness: string | null;
  /** Agent/cache age in seconds when supplied. */
  ageSec: number | null;
  oldestTimestamp: number | null;
  newestTimestamp: number | null;
  completeness: string | null;
  errors: string[];
  normalizationDiagnostics: HfmHistoricalBarNormalizationDiagnostics | null;
  /** Snapshot clocks from agent/Expert when present (E3-005 / E3-R3). */
  brokerTime: number | null;
  gmtTime: number | null;
  retrievedAt: string | null;
  /** Provenance of series clocks (dump/cache/snapshot) — not a later unrelated poll. */
  clockSource: string | null;
  clockSeq: number | null;
  placesOrders: false;
  mutatesBroker: false;
  acceptsForExecution: false;
}

const memCache = new Map<string, { at: number; result: HfmHistoricalResult }>();
const MEM_CACHE_TTL_MS = 60_000;
const MEM_CACHE_MAX = 64;

export function buildHfmHistoricalMemoryCacheKey(input: {
  symbol: string;
  timeframe: string;
  startPos: number;
  limit: number;
}): string {
  const symbol = String(input.symbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim();
  const startPos = Math.max(0, Math.trunc(Number(input.startPos) || 0));
  const limit = Math.max(1, Math.trunc(Number(input.limit) || 1));
  return `HFM_MT5:${symbol}:${timeframe}:${startPos}:L${limit}`;
}

function cacheKey(symbol: string, timeframe: string, startPos: number, limit: number): string {
  return buildHfmHistoricalMemoryCacheKey({ symbol, timeframe, startPos, limit });
}

function pruneCache(): void {
  if (memCache.size <= MEM_CACHE_MAX) return;
  const entries = [...memCache.entries()].sort((a, b) => a[1].at - b[1].at);
  for (const [k] of entries.slice(0, entries.length - MEM_CACHE_MAX)) {
    memCache.delete(k);
  }
}

function asFiniteSec(v: unknown): number | null {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v > 1e11) return null;
  return Math.trunc(v);
}

function emptyNormalizationDiagnostics(): HfmHistoricalBarNormalizationDiagnostics {
  return {
    rejected: 0,
    exactDuplicateCount: 0,
    conflictingDuplicateCount: 0,
    volumeOnlyDuplicateCount: 0,
    chronologyAnomalyCount: 0,
    nanOrInfRejected: 0,
    chronologyAnomalies: [],
    duplicateNotes: [],
  };
}

function parseOhlcField(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function volumeFingerprint(tick: number | null, real: number | null, spread: number | null): string {
  return `${tick ?? "n"}|${real ?? "n"}|${spread ?? "n"}`;
}

function ohlcFingerprint(open: number, high: number, low: number, close: number): string {
  return `${open}|${high}|${low}|${close}`;
}

function pushBounded(list: string[], note: string): void {
  if (list.length >= NORMALIZATION_DIAGNOSTIC_MAX) return;
  list.push(note);
}

function materializeHistoricalResultForRequest(
  cached: HfmHistoricalResult,
  limit: number,
): HfmHistoricalResult {
  const bars =
    cached.bars.length > limit ? cached.bars.slice(cached.bars.length - limit) : [...cached.bars];
  return {
    ...cached,
    bars,
    count: bars.length,
    requestedCount: limit,
    oldestTimestamp: bars[0]?.time ?? null,
    newestTimestamp: bars[bars.length - 1]?.time ?? null,
    source: cached.source ?? "node_mem_cache",
    completeness: "cached",
    ageSec: cached.ageSec,
    normalizationDiagnostics: cached.normalizationDiagnostics,
  };
}

export function validateAndNormalizeBars(
  raw: unknown[],
  opts?: {
    provenance?: "native" | "cached";
    timestampObservedAt?: string | null;
    brokerTime?: number | null;
    gmtTime?: number | null;
  },
): { bars: HfmHistoricalBar[]; rejected: number; diagnostics: HfmHistoricalBarNormalizationDiagnostics } {
  const provenance = opts?.provenance ?? "native";
  const diagnostics = emptyNormalizationDiagnostics();
  type ParsedRow = {
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    materialRevisionAvailableAtUtcSec?: number;
    materialRevisionSource?: "SYSTEM_FIRST_SEEN";
    materialRevisionId?: number;
    availableAtUtcSec?: number;
    tickVolume: number | null;
    realVolume: number | null;
    spread: number | null;
    validationStatus: "ok" | "rejected";
    provenance: "native" | "cached";
  };

  const inputTimes: number[] = [];
  const byTime = new Map<number, ParsedRow>();

  for (const row of raw) {
    if (!row || typeof row !== "object") {
      diagnostics.rejected += 1;
      continue;
    }
    const r = row as Record<string, unknown>;
    const timeCandidate =
      typeof r.brokerOpenTime === "number"
        ? r.brokerOpenTime
        : typeof r.time === "number"
          ? r.time
          : parseOhlcField(r.time);
    const open = parseOhlcField(r.open);
    const high = parseOhlcField(r.high);
    const low = parseOhlcField(r.low);
    const close = parseOhlcField(r.close);
    if (
      timeCandidate == null ||
      open == null ||
      high == null ||
      low == null ||
      close == null
    ) {
      diagnostics.rejected += 1;
      diagnostics.nanOrInfRejected += 1;
      continue;
    }
    const timeRaw = Math.trunc(timeCandidate);
    if (!isValidOhlcCandle({ time: timeRaw, open, high, low, close })) {
      diagnostics.rejected += 1;
      continue;
    }
    inputTimes.push(timeRaw);
    const tickVolume =
      typeof r.tickVolume === "number" && Number.isFinite(r.tickVolume) ? r.tickVolume : null;
    const realVolume =
      typeof r.realVolume === "number" && Number.isFinite(r.realVolume) ? r.realVolume : null;
    const spread = typeof r.spread === "number" && Number.isFinite(r.spread) ? r.spread : null;
    const parsed: ParsedRow = {
      time: timeRaw,
      open,
      high,
      low,
      close,
      ...(r.materialRevisionSource === "SYSTEM_FIRST_SEEN" &&
        typeof r.materialRevisionAvailableAtUtcSec === "number" &&
        Number.isSafeInteger(r.materialRevisionAvailableAtUtcSec) &&
        r.materialRevisionAvailableAtUtcSec > 0
        ? {
            ...(typeof r.materialRevisionId === "number" && Number.isSafeInteger(r.materialRevisionId) && r.materialRevisionId > 0 ? { materialRevisionId: r.materialRevisionId } : {}),
            materialRevisionSource: "SYSTEM_FIRST_SEEN" as const,
            availableAtUtcSec: r.materialRevisionAvailableAtUtcSec,
            materialRevisionAvailableAtUtcSec: r.materialRevisionAvailableAtUtcSec,
          }
        : {}),
      tickVolume,
      realVolume,
      spread,
      validationStatus: "ok",
      provenance,
    };
    const prior = byTime.get(timeRaw);
    if (!prior) {
      byTime.set(timeRaw, parsed);
      continue;
    }
    const sameOhlc =
      ohlcFingerprint(prior.open, prior.high, prior.low, prior.close) ===
      ohlcFingerprint(parsed.open, parsed.high, parsed.low, parsed.close);
    const sameVolume =
      volumeFingerprint(prior.tickVolume, prior.realVolume, prior.spread) ===
      volumeFingerprint(parsed.tickVolume, parsed.realVolume, parsed.spread);
    if (sameOhlc && sameVolume) {
      diagnostics.exactDuplicateCount += 1;
      pushBounded(
        diagnostics.duplicateNotes,
        `exact_duplicate:${timeRaw}`,
      );
      // Exact duplicate — keep first accepted observation.
      continue;
    }
    if (sameOhlc) {
      diagnostics.volumeOnlyDuplicateCount += 1;
      pushBounded(diagnostics.duplicateNotes, `volume_only_duplicate:${timeRaw}`);
      // Volume-only refresh may update forming/live volume fields.
      byTime.set(timeRaw, parsed);
      continue;
    }
    diagnostics.conflictingDuplicateCount += 1;
    pushBounded(diagnostics.duplicateNotes, `conflicting_duplicate:${timeRaw}`);
    // Conflicting OHLC at same interval — retain first; do not last-win silently.
    diagnostics.rejected += 1;
  }

  for (let i = 1; i < inputTimes.length; i += 1) {
    if (inputTimes[i]! < inputTimes[i - 1]!) {
      diagnostics.chronologyAnomalyCount += 1;
      pushBounded(
        diagnostics.chronologyAnomalies,
        `out_of_order:${inputTimes[i - 1]}->${inputTimes[i]}`,
      );
    }
  }

  const bare = [...byTime.values()].sort((a, b) => a.time - b.time);

  const enriched = enrichBarsWithCandleTimeProvenance(bare, {
    timestampSource: "mt5_copyrates",
    timestampObservedAt: opts?.timestampObservedAt ?? null,
    preferLiveOffset: false,
    clock:
      opts?.brokerTime != null || opts?.gmtTime != null
        ? { brokerTime: opts.brokerTime ?? null, gmtTime: opts.gmtTime ?? null }
        : null,
  });
  return { bars: enriched as HfmHistoricalBar[], rejected: diagnostics.rejected, diagnostics };
}

export async function fetchHfmHistoricalCandles(opts: {
  symbol: string;
  timeframe: string;
  limit?: number;
  startPos?: number;
  refresh?: boolean;
  asOfUtcSec?: number;
}): Promise<HfmHistoricalResult> {
  ensureHfmOffsetArchiveLoadedSync();
  const symbol = String(opts.symbol || "").trim().toUpperCase();
  const timeframe = String(opts.timeframe || "").trim();
  const limit = Math.min(300, Math.max(1, Number(opts.limit ?? 100) || 100));
  const startPos = Math.min(50000, Math.max(0, Number(opts.startPos ?? 0) || 0));
  const cutoff = opts.asOfUtcSec;
  if (cutoff != null && (!Number.isSafeInteger(cutoff) || cutoff <= 0 || cutoff > 9223372036)) throw new RangeError("Invalid revision cutoff");
  const key = cacheKey(symbol, timeframe, startPos, limit) + (cutoff == null ? "" : "|asof=" + cutoff);
  if (!opts.refresh) {
    const hit = memCache.get(key);
    const now = Date.now();
    if (hit && now >= hit.at && now - hit.at < MEM_CACHE_TTL_MS) {
      if (cutoff != null || hit.result.freshness !== "LIVE") {
        return materializeHistoricalResultForRequest(hit.result, limit);
      }
      // Cache insertion never resets the producer observation clock.
      const { gmtTime, ageSec } = hit.result;
      const elapsed = (now - hit.at) / 1000;
      const sourceAge = gmtTime == null ? null : now / 1000 - gmtTime;
      // Some agents report only a measured age. Expire at full precision,
      // preserving the supplied reading until another whole second elapses.
      const measured = ageSec != null && ageSec >= 0;
      const age = Math.max(sourceAge ?? 0, (measured ? ageSec : 0) + elapsed);
      if ((sourceAge == null ? measured : sourceAge >= 0) &&
          age <= DEFAULT_MT5_HFM_FRESHNESS_POLICY.liveMaxAgeSec) {
        const reported = sourceAge == null && elapsed < 1 ? ageSec : age;
        return { ...materializeHistoricalResultForRequest(hit.result, limit), ageSec: reported };
      }
    }
  }

  const agentRes = await callMt5HfmAgent("demo.candles", {
    symbol,
    timeframe,
    limit,
    startPos,
    ...(cutoff == null ? {} : { asOfUtcSec: cutoff }),
    forceOndemand: Boolean(opts.refresh || startPos > 0),
  });
  const result = (agentRes.result ?? {}) as Record<string, unknown>;
  const applicable = cutoff == null || (
    result.asOfUtcSec === cutoff && result.source === "system_observed_history" &&
    result.contract === "hfm-observed-v1" && result.provider === "HFM_MT5" &&
    result.symbol === symbol && result.timeframe === timeframe &&
    Array.isArray(result.candles) && result.candles.every((row) =>
      row?.materialRevisionSource === "SYSTEM_FIRST_SEEN" &&
      Number.isSafeInteger(row.materialRevisionId) && row.materialRevisionId > 0 &&
      Number.isSafeInteger(row.materialRevisionAvailableAtUtcSec) &&
      row.materialRevisionAvailableAtUtcSec > 0 && row.materialRevisionAvailableAtUtcSec <= cutoff)
  );
  const rawBars = applicable && Array.isArray(result.candles) ? result.candles : [];
  const brokerTime = asFiniteSec(result.brokerTime);
  const gmtTime = asFiniteSec(result.gmtTime);
  const ageSec =
    typeof result.ageSec === "number" && Number.isFinite(result.ageSec) ? result.ageSec : null;
  const retrievedAt =
    typeof result.retrievedAt === "string"
      ? result.retrievedAt
      : typeof result.cachedAt === "string"
        ? result.cachedAt
        : null;
  const clockSource =
    typeof result.clockSource === "string" ? result.clockSource : null;
  const clockSeq =
    typeof result.clockSeq === "number" && Number.isFinite(result.clockSeq)
      ? Math.trunc(result.clockSeq)
      : typeof result.seq === "number" && Number.isFinite(result.seq)
        ? Math.trunc(result.seq)
        : null;
  const { bars: normalized, rejected, diagnostics } = validateAndNormalizeBars(rawBars, {
    provenance: "native",
    timestampObservedAt: retrievedAt,
    brokerTime,
    gmtTime,
  });
  // P13-F036: a revision first seen before its candle closed is a forming snapshot.
  // The store keeps no later confirmation of identical material, so as-of reads withhold it.
  const duration = cutoff == null ? null : timeframeSeconds(timeframe);
  const bars = duration == null ? normalized : normalized.filter((bar) =>
    bar.openTimeUtc == null || bar.materialRevisionAvailableAtUtcSec == null
    || bar.materialRevisionAvailableAtUtcSec >= bar.openTimeUtc + duration);
  const preClose = normalized.length - bars.length;
  const available = Boolean(agentRes.ok && result.available === true && bars.length > 0);
  const errors: string[] = [];
  if (!agentRes.ok && agentRes.code) errors.push(String(agentRes.code));
  if (typeof result.unavailableReason === "string" && result.unavailableReason) {
    errors.push(result.unavailableReason);
  }
  if (rejected > 0) errors.push(`REJECTED_BARS:${rejected}`);
  if (preClose > 0) errors.push(`PRE_CLOSE_REVISIONS_WITHHELD:${preClose}`);
  if (diagnostics.conflictingDuplicateCount > 0) {
    errors.push(`CONFLICTING_DUPLICATES:${diagnostics.conflictingDuplicateCount}`);
  }

  const out: HfmHistoricalResult = {
    provider: HFM_HISTORY_PROVIDER,
    environment: "demo",
    symbol,
    timeframe: typeof result.timeframe === "string" ? result.timeframe : timeframe,
    available,
    bars,
    count: bars.length,
    requestedCount: limit,
    hasMore: Boolean(result.hasMore),
    source: typeof result.source === "string" ? result.source : null,
    freshness: typeof result.freshness === "string" ? result.freshness : null,
    ageSec,
    oldestTimestamp: bars.length ? bars[0]!.time : null,
    newestTimestamp: bars.length ? bars[bars.length - 1]!.time : null,
    completeness:
      typeof result.completeness === "string"
        ? result.completeness
        : available
          ? "broker"
          : "unavailable",
    errors,
    normalizationDiagnostics: diagnostics,
    brokerTime,
    gmtTime,
    retrievedAt,
    clockSource,
    clockSeq,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
  if (available) {
    memCache.set(key, { at: Date.now(), result: out });
    pruneCache();
  }
  return out;
}

export function resetHfmHistoricalEngineForTests(): void {
  memCache.clear();
}