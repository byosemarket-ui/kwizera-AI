/**
 * Phase 5B.2 Step 1 — MIF quality contract identifiers (additive; HFM_MT5 only).
 * Separate from kwizera.mif.market-data.v1.
 *
 * Master Plan 3 Phase 2 Step 6 (data integrity) locked decisions:
 * - S6-001 KEEP: no universal price > 0 in Step 1; zero-price OHLC geometry WAD.
 * - S6-002 DOCUMENT: production `qualityGate` remains identity/pass-through;
 *   BLOCKED enforcement is downstream (analytical quality gate + OD aggregation).
 * - S6-004 CONDITIONAL: empty series + explicit coverage requirement → BLOCKED;
 *   empty series without explicit requirement → DEGRADED.
 */

export const MIF_QUALITY_CONTRACT_ID = "kwizera.mif.quality.v1" as const;
export const MIF_QUALITY_CONTRACT_VERSION = "1.0.0" as const;

/** Scoped Step 1 engine — data integrity, gaps, session uncertainty, coverage. */
export const MIF_QUALITY_STEP1_ENGINE_ID = "mif-quality-step1-integrity" as const;
export const MIF_QUALITY_STEP1_ENGINE_VERSION = "1.0.0" as const;

/** Default policy stamp for Step 1 (no universal missing-bar threshold). */
export const MIF_QUALITY_STEP1_POLICY_ID = "mif-quality-step1-hard-integrity" as const;
export const MIF_QUALITY_STEP1_POLICY_VERSION = "1.0.0" as const;

/** Step 2 engines — quote / instrument / multi-timeframe (additive). */
export const MIF_QUALITY_STEP2_QUOTE_ENGINE_ID = "mif-quality-step2-quote" as const;
export const MIF_QUALITY_STEP2_QUOTE_ENGINE_VERSION = "1.0.0" as const;
export const MIF_QUALITY_STEP2_INSTRUMENT_ENGINE_ID = "mif-quality-step2-instrument" as const;
export const MIF_QUALITY_STEP2_INSTRUMENT_ENGINE_VERSION = "1.0.0" as const;
export const MIF_QUALITY_STEP2_MTF_ENGINE_ID = "mif-quality-step2-multi-tf" as const;
export const MIF_QUALITY_STEP2_MTF_ENGINE_VERSION = "1.0.0" as const;

/** Named HFM analysis quote freshness profile (Phase 2 15s/180s semantics; not universal). */
export const MIF_QUOTE_FRESHNESS_PROFILE_HFM_ANALYSIS_ID = "hfm-analysis-quote" as const;
export const MIF_QUOTE_FRESHNESS_PROFILE_HFM_ANALYSIS_VERSION = "1.0.0" as const;

/** Step 3 — unified assessment + shadow bridge (additive; does not replace quality.v1). */
export const MIF_UNIFIED_QUALITY_CONTRACT_ID = "kwizera.mif.unified-quality.v1" as const;
export const MIF_UNIFIED_QUALITY_CONTRACT_VERSION = "1.0.0" as const;
export const MIF_QUALITY_STEP3_UNIFIED_ENGINE_ID = "mif-quality-step3-unified" as const;
export const MIF_QUALITY_STEP3_UNIFIED_ENGINE_VERSION = "1.0.0" as const;
export const MIF_QUALITY_STEP3_SHADOW_ENGINE_ID = "mif-quality-step3-phase2-shadow" as const;
export const MIF_QUALITY_STEP3_SHADOW_ENGINE_VERSION = "1.0.0" as const;
export const MIF_QUALITY_STEP3_POLICY_ENGINE_ID = "mif-quality-step3-policy" as const;
export const MIF_QUALITY_STEP3_POLICY_ENGINE_VERSION = "1.0.0" as const;

/** Built-in observational policy (no universal thresholds). */
export const MIF_POLICY_OBSERVATIONAL_HFM_ID = "mif-observational-hfm" as const;
export const MIF_POLICY_OBSERVATIONAL_HFM_VERSION = "1.0.0" as const;
