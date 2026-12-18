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
