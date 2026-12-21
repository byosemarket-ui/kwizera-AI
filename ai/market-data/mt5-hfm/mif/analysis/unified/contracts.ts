/**
 * Unified chart-analysis contract / engine / policy identifiers.
 *
 * Phase 12 Step 12.2 evolves the eligibility and provenance contract to v2 (semantic change:
 * causal source authority, lifecycle eligibility, independent evidence accounting, conflict
 * representation, content-derived identity). v1 records remain readable as DESCRIPTIVE ONLY:
 * they carry no join proof and can never become eligible under v2 (see compatibility.ts).
 */

export const MIF_CHART_ANALYSIS_CONTRACT_ID = "kwizera.mif.chart-analysis.v2" as const;
export const MIF_CHART_ANALYSIS_CONTRACT_VERSION = "2.0.0" as const;

export const MIF_CHART_ANALYSIS_ENGINE_ID = "mif-unified-chart-analysis" as const;
export const MIF_CHART_ANALYSIS_ENGINE_VERSION = "2.0.0" as const;

export const MIF_CHART_ANALYSIS_POLICY_ID = "mif-hfm-unified-chart-analysis" as const;
export const MIF_CHART_ANALYSIS_POLICY_VERSION = "2.0.0" as const;

/** Correlation method version embedded in identity. */
export const MIF_CHART_ANALYSIS_CORRELATION_METHOD_ID = "pattern-fib-boundary-v2" as const;
export const MIF_CHART_ANALYSIS_CORRELATION_METHOD_VERSION = "2.0.0" as const;

/** Legacy v1 identifiers — readable as descriptive history only. */
export const MIF_CHART_ANALYSIS_LEGACY_CONTRACT_ID = "kwizera.mif.chart-analysis.v1" as const;
export const MIF_CHART_ANALYSIS_LEGACY_CONTRACT_VERSION = "1.0.0" as const;
export const MIF_CHART_ANALYSIS_LEGACY_POLICY_VERSION = "1.0.0" as const;
