/** MS-002 / MS-008 — HFM canonical Market Structure swing-graph contract. */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID =
  "kwizera.mif.market-structure-swing-graph.v1" as const;
/**
 * Written graph version (MS-008 additive swing evidence fields).
 * New writes use 1.1.0; 1.0.0 remains readable.
 */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION = "1.1.0" as const;
/**
 * Identity-hash contract version pinned to MS-002 baseline so additive field
 * bumps do not churn graphIdentity (approved: identity formulas unchanged).
 */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION = "1.0.0" as const;
/** Consumer-accepted graph contract versions (backward compatible). */
export const MIF_MARKET_STRUCTURE_SWING_GRAPH_SUPPORTED_CONTRACT_VERSIONS = [
  "1.0.0",
  "1.1.0",
] as const;
