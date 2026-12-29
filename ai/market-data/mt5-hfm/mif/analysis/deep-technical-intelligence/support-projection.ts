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

/** Time authority for consumers that make time-sensitive DTI decisions. */
export function projectDeepTechnicalTime(a: MifDeepTechnicalIntelligenceAssessment) {
  if (!a.decisionTimeAuthority) {
    return {
      usableTimeStatus: "LEGACY_OR_UNAVAILABLE" as const,
      decisionTimeContractVersion: null as string | null,
      latestRequiredUsableTimeSec: null,
      decisionUsableTimeSec: null,
      // Before DTI_DECISION_TIME_V1 this field carried only primary structure time.
      primaryStructureUsableTimeSec: a.latestRequiredUsableTimeSec ?? null,
      latestContributingDirectionalEvidenceTimeSec: null,
      decisionTimeAuthority: "LEGACY_OR_UNAVAILABLE" as const,
    };
  }
  return {
    usableTimeStatus: a.decisionTimeAuthority === "NO_APPLICABLE_USABLE_TIME" && a.status === "BLOCKED"
      ? "UNSUPPORTED_REFERENCE" as const
      : a.decisionTimeAuthority,
    decisionTimeContractVersion: a.decisionTimeContractVersion ?? null,
    latestRequiredUsableTimeSec: a.latestRequiredUsableTimeSec ?? null,
    decisionUsableTimeSec: a.decisionUsableTimeSec ?? null,
    primaryStructureUsableTimeSec: a.primaryStructureUsableTimeSec ?? null,
    latestContributingDirectionalEvidenceTimeSec: a.latestContributingDirectionalEvidenceTimeSec ?? null,
    decisionTimeAuthority: a.decisionTimeAuthority,
  };
}
