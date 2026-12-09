/** Phase 5D.6 / MP4 Phase 4 — Liquidity Reference Assessment contracts. */
export const MIF_LIQUIDITY_REFERENCE_CONTRACT_ID = "kwizera.mif.liquidity-reference.v1" as const;
/**
 * 1.2.2 — Causal confirmed-lifecycle authority, distinct reference/event freshness,
 * current eligibility invalidation after later accepted-through, typed provenance.
 */
export const MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION = "1.2.2" as const;
export const MIF_LIQUIDITY_REFERENCE_ENGINE_ID = "mif-liquidity-reference" as const;
export const MIF_LIQUIDITY_REFERENCE_ENGINE_VERSION = "1.2.2" as const;
export const MIF_LIQUIDITY_REFERENCE_POLICY_ID = "mif-hfm-liquidity-reference" as const;
export const MIF_LIQUIDITY_REFERENCE_POLICY_VERSION = "1.2.2" as const;

/** Shared side-specific excursion vocabulary (P04-F006). */
export const MIF_LIQUIDITY_EXCURSION_NONE = "NONE" as const;
export const MIF_LIQUIDITY_EXCURSION_TOUCH = "TOUCH" as const;
export const MIF_LIQUIDITY_EXCURSION_BEYOND_HIGH = "BEYOND_HIGH" as const;
export const MIF_LIQUIDITY_EXCURSION_BEYOND_LOW = "BEYOND_LOW" as const;
/** Legacy descriptive only — not sufficient for side-specific B7 eligibility alone. */
export const MIF_LIQUIDITY_EXCURSION_BEYOND_LEGACY = "BEYOND" as const;
