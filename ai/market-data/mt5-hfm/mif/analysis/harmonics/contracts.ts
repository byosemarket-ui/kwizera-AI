/**
 * Phase 11 Step 11.2 — harmonic pattern contract / engine / policy identifiers.
 * v2 binds causal A1/E4 authority. Ratio table remains MIF_HARMONIC_RATIO_TABLE_V1.
 */

export const MIF_HARMONIC_PATTERNS_CONTRACT_ID = "kwizera.mif.harmonic-patterns.v2" as const;
export const MIF_HARMONIC_PATTERNS_CONTRACT_VERSION = "2.0.0" as const;

export const MIF_HARMONIC_PATTERNS_ENGINE_ID = "mif-harmonic-patterns" as const;
export const MIF_HARMONIC_PATTERNS_ENGINE_VERSION = "2.0.0" as const;

export const MIF_HARMONIC_PATTERNS_POLICY_ID = "mif-hfm-harmonic-patterns" as const;
export const MIF_HARMONIC_PATTERNS_POLICY_VERSION = "2.0.0" as const;

/** ATR method for PRZ width normalization — same family as Step 1B patterns. */
export const MIF_HARMONIC_ATR_METHOD_ID = "SMA_OF_TR" as const;

/** Legacy v1 contract remains readable; v1 CONFIRMED is not v2 eligibility. */
export const MIF_HARMONIC_PATTERNS_V1_CONTRACT_ID = "kwizera.mif.harmonic-patterns.v1" as const;
