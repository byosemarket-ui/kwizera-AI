import { MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS } from "./pressure-independence.js";
import type { MifDeepTechnicalIntelligenceAssessment } from "./types.js";

/**
 * Compact A6/A7 decision. Records without the current marker keep their stored
 * outcome and are labelled legacy; they are never reinterpreted.
 */
export function projectDeepTechnicalPressure(a: MifDeepTechnicalIntelligenceAssessment) {
  const p = a.pressureIndependence;
  if (a.pressureIndependenceSemantics !== MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS) {
    return {
      semantics: "LEGACY_OR_UNAVAILABLE" as string,
      outcome: "LEGACY_OR_UNAVAILABLE" as string,
      reasonCode: "LEGACY_OR_UNAVAILABLE",
      displacementBinding: null as string | null,
      evidenceNature: "MATHEMATICAL_PRESSURE_PROXY" as const,
    };
  }
  return {
    semantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS as string,
    outcome: (p?.outcome ?? "WITHHELD") as string,
    reasonCode: p?.reasonCode ?? "PRESSURE_WITHHELD_NO_DECISION",
    displacementBinding: (p?.displacement?.binding ?? null) as string | null,
    evidenceNature: "MATHEMATICAL_PRESSURE_PROXY" as const,
  };
}

/** Bounded measurement form. The semantics marker travels in the measurement note. */
export function deepTechnicalPressureMeasurements(a: MifDeepTechnicalIntelligenceAssessment) {
  const p = projectDeepTechnicalPressure(a);
  const note = `${p.semantics};mathematical_pressure_proxy_not_aggressor_volume`;
  return [
    { id: "pressureDecision", value: p.reasonCode as string | number | null, note },
    { id: "independentSourceCount", value: (a.confluence?.coverage?.independentDependencyGroupCount ?? null) as string | number | null, note: "counted_independent_dependency_groups" },
    { id: "decisionTimeReuse", value: deepTechnicalReuseClass(a) as string | number | null, note: "point_in_time_reuse_class" },
  ];
}

/** Note form for the production ref, whose assembled projection is at the measurement cap. */
export function deepTechnicalDecisionNotes(a: MifDeepTechnicalIntelligenceAssessment): string[] {
  return [`pressureSemantics=${projectDeepTechnicalPressure(a).semantics}`,
    ...deepTechnicalPressureMeasurements(a).map((m) => `${m.id}=${m.value ?? "null"}`)];
}

/** Read the bounded decision fields from either evidence carrier. */
export function readDeepTechnicalDecision(item: {
  measurements?: readonly { id: string; value: unknown; note?: string | null }[];
  warnings?: readonly string[];
  notes?: string | null;
}) {
  const notes = [item.notes ?? "", ...(item.warnings ?? [])].join("; ").split(/;\s*/);
  const note = (k: string) => {
    const v = notes.find((n) => n.startsWith(`${k}=`))?.slice(k.length + 1) ?? null;
    return v === "null" ? null : v;
  };
  const m = (k: string) => item.measurements?.find((x) => x.id === k);
  const get = (k: string) => m(k)?.value ?? note(k);
  const count = get("independentSourceCount");
  return {
    pressure: {
      semantics: String(m("pressureDecision")?.note ?? "").split(";")[0] || note("pressureSemantics") || "LEGACY_OR_UNAVAILABLE",
      reasonCode: String(get("pressureDecision") ?? "LEGACY_OR_UNAVAILABLE"),
      evidenceNature: "MATHEMATICAL_PRESSURE_PROXY" as const,
    },
    independentSourceCount: count == null ? null : Number(count),
    decisionTimeReuse: String(get("decisionTimeReuse") ?? "LEGACY_OR_UNAVAILABLE"),
  };
}

/** Whether the published decision time can support authoritative reuse. */
export function deepTechnicalReuseClass(a: MifDeepTechnicalIntelligenceAssessment): string {
  if (!a.decisionTimeAuthority) return "LEGACY_OR_UNAVAILABLE";
  if (a.decisionTimeAuthority !== "KNOWN") return "NOT_REUSABLE";
  if (a.pressureIndependenceSemantics !== MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS) return "LEGACY_POLICY_NOT_REUSABLE";
  if (a.evaluationScope === "HISTORICAL_AS_OF"
    && (a.decisionTimeQualifications ?? []).includes("HISTORICAL_RETROSPECTIVE_CLOSE_FALLBACK_NOT_POINT_IN_TIME")) {
    return "RETROSPECTIVE_ONLY";
  }
  return "REUSABLE_AT_OR_AFTER_BOUNDARY";
}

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
