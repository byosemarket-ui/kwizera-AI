import type { MifDeepTechnicalIntelligenceAssessment } from "./types.js";

/**
 * Compact consumer projection of the authoritative DTI support classification.
 * Legacy records are not reinterpreted because their counters had directional semantics.
 */
export function projectDeepTechnicalSupport(a: MifDeepTechnicalIntelligenceAssessment) {
  const c = a.confluence?.coverage;
  const current = c?.supportSemantics === "CONCLUSION_RELATIVE_V1";
  return {
    supportSemantics: current ? "CONCLUSION_RELATIVE_V1" as const : "LEGACY_OR_UNAVAILABLE" as const,
    supportReference: current ? c!.supportReference ?? null : null,
    bullishCount: current ? c!.bullishCount ?? null : null,
    bearishCount: current ? c!.bearishCount ?? null : null,
    bullishWeight: current ? c!.bullishWeight ?? null : null,
    bearishWeight: current ? c!.bearishWeight ?? null : null,
    supportingCount: current ? c!.supportingCount : null,
    opposingCount: current ? c!.opposingCount : null,
    supportingWeight: current ? c!.supportingWeight : null,
    opposingWeight: current ? c!.opposingWeight : null,
    countedIndependentWeight: c?.countedIndependentWeight ?? null,
  };
}
