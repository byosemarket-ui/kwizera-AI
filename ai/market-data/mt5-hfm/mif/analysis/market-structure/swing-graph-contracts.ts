/** MS-002 / MS-008 / P02-F003 — HFM canonical Market Structure swing-graph contract. */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID =
  "kwizera.mif.market-structure-swing-graph.v1" as const;
/**
 * Written graph version.
 * 1.3.1 — independent availability/lineage verification against trusted candles (acceptance closure).
 * 1.3.0 — semantic-v2 binds availability/usable-time; independent candle semantic verification (closure).
 * 1.2.0 — additive consumedSeriesContentIdentity + semanticDigest + trusted membership (P02-F001/F003).
 * 1.1.0 — MS-008 additive swing evidence fields.
 * 1.0.0 remains readable (historical display; not trusted current without lineage).
 */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION = "1.3.1" as const;
/**
 * Identity-hash contract version pinned to MS-002 baseline so additive field
 * bumps do not churn graphIdentity (approved: identity formulas unchanged).
 */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION = "1.0.0" as const;
/** Consumer-accepted graph contract versions (backward compatible). */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS = [
  "1.0.0",
  "1.1.0",
  "1.2.0",
  "1.3.0",
  "1.3.1",
] as const;
/** Versions that carry semantic digest + consumed-series binding for strict reuse. */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_TRUSTED_SEMANTIC_VERSIONS = [
  "1.2.0",
  "1.3.0",
  "1.3.1",
] as const;
