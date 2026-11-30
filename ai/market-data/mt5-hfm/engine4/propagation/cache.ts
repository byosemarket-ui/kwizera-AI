/**
 * Engine 4D — process-local quote quality cache keyed by quoteVersionId.
 * Reuse requires strict identity + freshness checks (checkE4QualityReusable).
 */
import { checkE4QualityIdentity, checkE4QualityReusable } from "../quality-reuse.js";
import type { E4QualityResult } from "../types.js";

const DEFAULT_MAX_AGE_MS = 30_000;
const DEFAULT_CAPACITY = 256;

type CacheEntry = {
  quality: E4QualityResult;
  storedAtMs: number;
};

const byQuoteVersionId = new Map<string, CacheEntry>();

export function __resetE4QuoteQualityCacheForTests(): void {
  byQuoteVersionId.clear();
}

export function getE4QuoteQualityCacheStats(): { size: number; capacity: number } {
  return { size: byQuoteVersionId.size, capacity: DEFAULT_CAPACITY };
}

export function putE4QuoteQualityCache(quality: E4QualityResult, nowMs = Date.now()): void {
  const qvid = quality.lineage.quoteVersionId;
  if (!qvid) return;
  byQuoteVersionId.set(qvid, { quality, storedAtMs: nowMs });
  while (byQuoteVersionId.size > DEFAULT_CAPACITY) {
    const oldest = byQuoteVersionId.keys().next().value;
    if (oldest == null) break;
    byQuoteVersionId.delete(oldest);
  }
}

/**
 * Lookup cached quality for a quoteVersionId.
 * Returns null when missing, identity mismatch, or freshness failed.
 */
export function getReusableE4QuoteQuality(input: {
  quoteVersionId: string;
  symbol: string;
  sourceId: string;
  nowMs?: number;
  maxQualityAgeMs?: number;
  snapshotHash?: string | null;
}): E4QualityResult | null {
  const qvid = String(input.quoteVersionId || "").trim();
  if (!qvid) return null;
  const entry = byQuoteVersionId.get(qvid);
  if (!entry) return null;

  const nowMs = input.nowMs ?? Date.now();
  const maxAge = input.maxQualityAgeMs ?? DEFAULT_MAX_AGE_MS;

  const id = checkE4QualityIdentity({
    quality: entry.quality,
    expectedSymbol: input.symbol,
    expectedSourceId: input.sourceId,
    expectedDataKind: "quote",
    expectedQuoteVersionId: qvid,
    expectedSnapshotHash: input.snapshotHash ?? null,
  });
  if (!id.reusable) return null;

  const reuse = checkE4QualityReusable({
    quality: entry.quality,
    nowMs,
    maxQualityAgeMs: maxAge,
    expectedSymbol: input.symbol,
    expectedSourceId: input.sourceId,
    expectedDataKind: "quote",
    expectedQuoteVersionId: qvid,
    expectedSnapshotHash: input.snapshotHash ?? null,
    requireLineageIdentities: true,
  });
  if (!reuse.reusable) {
    byQuoteVersionId.delete(qvid);
    return null;
  }
  return entry.quality;
}
