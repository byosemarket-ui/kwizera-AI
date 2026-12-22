import { mifInstrumentFromHfmCatalog } from "../../canonical/instrument.js";
import { createHfmCatalogSessionAuthority } from "../../quality/hfm-session-authority.js";

export async function loadFibCatalog(symbol: string) {
  const { getHfmCatalogService } = await import("../../../catalog-service.js");
  const snap = await getHfmCatalogService().load();
  const row = snap?.symbols.find(s => s.symbol === symbol);
  if (!snap || !row || row.provider !== "HFM_MT5" || row.lifecycle !== "ACTIVE" ||
      !row.brokerServer || row.brokerServer !== snap.brokerServer ||
      row.catalogVersion !== snap.catalogVersion || snap.freshness !== "COMPLETE") return null;
  return {
    instrument: mifInstrumentFromHfmCatalog(row),
    catalog: {server:row.brokerServer, knownAt:snap.ingestedAt, version:snap.catalogVersion},
    session: row.sessions ? createHfmCatalogSessionAuthority({ providerSymbol:symbol,
      sessions:row.sessions as Record<string,unknown>, catalogVersion:row.catalogVersion }) : null,
  };
}

export interface HfmPointInTimeCatalogSnapshot {
  brokerServer?: string | null; catalogVersion?: string | null; ingestedAt?: string | null; freshness?: string | null;
  symbols?: readonly Record<string, any>[];
}

export type HfmPointInTimeCatalogReject =
  | "CATALOG_MISSING" | "CATALOG_KNOWLEDGE_TIME_MISSING" | "CATALOG_FUTURE_AT_CUTOFF" | "CATALOG_NOT_COMPLETE"
  | "CATALOG_SYMBOL_UNAVAILABLE" | "CATALOG_SERVER_MISMATCH" | "CATALOG_VERSION_MISMATCH" | "INVALID_CUTOFF";

/**
 * P12-F009: point-in-time catalog consumption for HISTORICAL_AS_OF replay.
 * The snapshot is a caller-supplied, previously-ingested catalog (same shape as the live catalog snapshot)
 * whose knowledge time (`ingestedAt`) must not be later than the replay cutoff. The live catalog is never
 * consulted, and nothing "current" can substitute for a missing historical snapshot.
 */
export function resolvePointInTimeFibCatalog(
  snap: HfmPointInTimeCatalogSnapshot | null | undefined,
  symbol: string,
  cutoffUtcSec: number,
  expectedServer?: string | null,
): { ok: true; instrument: ReturnType<typeof mifInstrumentFromHfmCatalog>;
    catalog: { server: string; knownAt: string; version: string; historical: true }; session: ReturnType<typeof createHfmCatalogSessionAuthority> | null }
  | { ok: false; reason: HfmPointInTimeCatalogReject } {
  if (!Number.isFinite(cutoffUtcSec) || cutoffUtcSec <= 0) return { ok: false, reason: "INVALID_CUTOFF" };
  if (!snap) return { ok: false, reason: "CATALOG_MISSING" };
  const knownMs = Date.parse(String(snap.ingestedAt ?? ""));
  if (!(knownMs > 0)) return { ok: false, reason: "CATALOG_KNOWLEDGE_TIME_MISSING" };
  if (knownMs > cutoffUtcSec * 1000 + 999) return { ok: false, reason: "CATALOG_FUTURE_AT_CUTOFF" };
  if (snap.freshness !== "COMPLETE") return { ok: false, reason: "CATALOG_NOT_COMPLETE" };
  const row = snap.symbols?.find(s => s.symbol === symbol);
  if (!row || row.provider !== "HFM_MT5" || row.lifecycle !== "ACTIVE") return { ok: false, reason: "CATALOG_SYMBOL_UNAVAILABLE" };
  if (!snap.brokerServer || row.brokerServer !== snap.brokerServer ||
      (expectedServer != null && expectedServer !== snap.brokerServer)) return { ok: false, reason: "CATALOG_SERVER_MISMATCH" };
  if (!snap.catalogVersion || row.catalogVersion !== snap.catalogVersion) return { ok: false, reason: "CATALOG_VERSION_MISMATCH" };
  return {
    ok: true,
    instrument: mifInstrumentFromHfmCatalog(row as never),
    catalog: { server: snap.brokerServer, knownAt: new Date(knownMs).toISOString(), version: snap.catalogVersion, historical: true },
    session: row.sessions ? createHfmCatalogSessionAuthority({ providerSymbol: symbol,
      sessions: row.sessions as Record<string, unknown>, catalogVersion: row.catalogVersion }) : null,
  };
}

// SYSTEM_FIRST_SEEN is serialized conservatively at the next whole second.
// Wait at most one real clock boundary, never advance or replace an explicit cutoff.
export async function awaitObservedSecond(series: readonly {bars?: readonly {
  materialRevisionSource?: string | null; materialRevisionAvailableAtUtcSec?: number | null;
}[]}[]) {
  const now = Date.now();
  const next = Math.floor(now/1000)+1;
  if (series.some(s=>s.bars?.some(b=>b.materialRevisionSource === "SYSTEM_FIRST_SEEN" &&
      b.materialRevisionAvailableAtUtcSec === next)))
    await new Promise(resolve=>setTimeout(resolve,next*1000-now));
}
