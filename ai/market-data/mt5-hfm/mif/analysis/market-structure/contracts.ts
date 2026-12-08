/**
 * Phase 5D.6 — dedicated Market Structure Assessment contracts (HFM_MT5).
 *
 * Policy notes (Step 10 Design V2):
 * - MS-006: MIF vs Charts are dual-purpose products; equality requires equalized
 *   closed window + params + includeForming (see forex-structure/params.ts).
 * - MS-007: events remain an occurrence ledger (CONFIRMED|CANDIDATE) with
 *   newest-first maxEvents retention — no supersession FSM fields.
 */
export const MIF_MARKET_STRUCTURE_CONTRACT_ID = "kwizera.mif.market-structure.v1" as const;
/**
 * 1.3.2 — strict PIT requires explicit as-of + revision availability; full pivot-window deps.
 * 1.3.1 — F004 availability UNKNOWN unless revision proof; F001/F002/F003 closure.
 * 1.3.0 — additive evidence usable-time / availability (P02-F004) + typed structural evidence (P02-F005).
 * 1.2.0 — additive swing evidence / classification provenance (MS-008).
 * 1.1.0 — additive confirmedAtIndex + causal event semantics (P2 MS-001).
 */
export const MIF_MARKET_STRUCTURE_CONTRACT_VERSION = "1.3.2" as const;
export const MIF_MARKET_STRUCTURE_ENGINE_ID = "mif-market-structure" as const;
export const MIF_MARKET_STRUCTURE_ENGINE_VERSION = "1.3.2" as const;
export const MIF_MARKET_STRUCTURE_POLICY_ID = "mif-hfm-market-structure" as const;
export const MIF_MARKET_STRUCTURE_POLICY_VERSION = "1.3.2" as const;
/** HFM-only causal BOS/CHoCH rule id (does not change shared legacy RULE_VERSION). */
export const MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID = "market-structure-causal-v1" as const;
