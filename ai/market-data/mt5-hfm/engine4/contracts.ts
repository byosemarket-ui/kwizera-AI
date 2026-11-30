/**
 * Engine 4 — Phase 4B.1 canonical contract identifiers (HFM_MT5 Forex).
 * Additive; does not replace Engine 1–3, Phase 2, or MIF quality contracts.
 */

export const E4_QUALITY_CONTRACT_ID = "kwizera.hfm.engine4.quality.v1" as const;
export const E4_QUALITY_SCHEMA_VERSION = "1.0.0" as const;
/** Bumps when registry / rollup rules change (Phase 4B.2+). */
export const E4_QUALITY_RULE_VERSION = "1.0.0" as const;

/** Consumer policy evaluation contract (Phase 4B.4). */
export const E4_POLICY_CONTRACT_ID = "kwizera.hfm.engine4.policy.v1" as const;
export const E4_POLICY_SCHEMA_VERSION = "1.0.0" as const;
/** Bumps when consumer policy matrices change. */
export const E4_POLICY_VERSION = "1.0.0" as const;

/** Backward-compatible source adapters (Phase 4B.5). */
export const E4_ADAPTER_VERSION = "1.0.0" as const;

/** Shadow evaluation contract (Phase 4B.6) — observational only. */
export const E4_SHADOW_CONTRACT_ID = "kwizera.hfm.engine4.shadow.v1" as const;
export const E4_SHADOW_SCHEMA_VERSION = "1.0.0" as const;
/** Max retained shadow records in the process-local ring buffer. */
export const E4_SHADOW_STORE_CAPACITY = 200 as const;

export const E4_PROVIDER_ID = "HFM_MT5" as const;
export type E4ProviderId = typeof E4_PROVIDER_ID;

/** Global safety invariants — never configurable. */
export const E4_SAFETY = {
  placesOrders: false as const,
  acceptsForExecution: false as const,
  analyticalConfidenceIsNotWinProbability: true as const,
  shadowModeDefault: true as const,
} as const;
