/**
 * Phase 5D.5 — HFM_MT5 → MIF → Opportunity Detection production integration contracts.
 * Analytical / read-only only. Does not approve AI reasoning or execution.
 */

export const MIF_PRODUCTION_INTEGRATION_CONTRACT_ID =
  "kwizera.mif.production-integration.v1" as const;
export const MIF_PRODUCTION_INTEGRATION_CONTRACT_VERSION = "1.0.0" as const;

export const MIF_PRODUCTION_INTEGRATION_ENGINE_ID =
  "mif-hfm-opportunity-production-pipeline" as const;
export const MIF_PRODUCTION_INTEGRATION_ENGINE_VERSION = "1.0.0" as const;

/**
 * Default TF pack covering MTF required H4/H1/M15 plus intermediate/setup.
 *
 * Eligibility ladder (do not broaden without owner approval):
 * - Display: Market Watch / charts with quality labels
 * - Analysis: MIF/Pressure/DTI when Engine 4E permits
 * - Closed-candle confirmation: CLOSED only (forming never confirms)
 * - OD: strategy min VALID|WARNING; E4 mif_normal / persistence stricter
 * - Execution: permanently disabled (placesOrders=false, acceptsForExecution=false)
 *
 * Aggregate MIF step-1 precedence: BLOCKED > DEGRADED > WARNING > VALID.
 * Engine 4 precedence: INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED > VALID.
 * MIF WARNING maps to Engine 4 VALID with warning findings (not DEGRADED).
 */
export const MIF_PRODUCTION_DEFAULT_TIMEFRAMES = [
  "H4",
  "H1",
  "M30",
  "M15",
  "M5",
] as const;

/** Primary TF for single-series assessments attached to OD context. */
export const MIF_PRODUCTION_PRIMARY_TIMEFRAME = "H1" as const;

/** Bounded candle limit for VPS-safe retrieval. */
export const MIF_PRODUCTION_CANDLE_LIMIT = 120 as const;
