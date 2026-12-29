/**
 * P13-F038 — readback of a DTI assessment stored inside a persisted analysis run.
 *
 * The only knowledge boundary is the evaluation instant recorded by that same run.
 * Wall-clock time is never used. A current-policy record that claims decision-time
 * authority must pass deepTechnicalReuseDecision against the run's own evidence ref;
 * otherwise it is removed from the readback copy. Records that honestly carry no
 * authority, retrospective-only records and pre-policy legacy records stay readable
 * under their explicit projection labels. The stored object is never mutated.
 */
import { deepTechnicalReuseDecision, parseStrictDtiTimestampSec } from "./decision-time.js";
import { MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS } from "./pressure-independence.js";
import type { MifDeepTechnicalIntelligenceAssessment } from "./types.js";

interface StoredRun {
  providerSymbol: string;
  warnings?: readonly string[];
  deepTechnicalIntelligence?: MifDeepTechnicalIntelligenceAssessment | null;
  evidenceRefs?: readonly { evidenceId: string; sourceAssessmentId?: string | null; assessmentTimestamp?: string | null; timeframe?: string | null }[] | null;
}

const REF = "ume.deep_technical_intelligence";

export function guardStoredDeepTechnicalReadback<R extends StoredRun>(run: R): R {
  const a = run.deepTechnicalIntelligence;
  if (!a || a.pressureIndependenceSemantics !== MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS) return run;
  const ref = (run.evidenceRefs ?? []).find((e) => e.evidenceId === REF);
  const boundary = parseStrictDtiTimestampSec(ref?.assessmentTimestamp);
  const honestAbsence = (a.decisionTimeAuthority === "UNKNOWN_REQUIRED_AUTHORITY" || a.decisionTimeAuthority === "NO_APPLICABLE_USABLE_TIME")
    && a.decisionUsableTimeSec == null && a.latestRequiredUsableTimeSec == null;
  let reason: string | null = null;
  if (!ref || ref.sourceAssessmentId !== a.assessmentId) reason = "ASSESSMENT_IDENTITY_MISMATCH";
  else if (boundary == null) reason = "REUSE_BOUNDARY_INVALID";
  else if (parseStrictDtiTimestampSec(a.assessmentTimestamp) !== boundary) reason = "STORED_CUTOFF_MISMATCH";
  else if (!honestAbsence) {
    const d = deepTechnicalReuseDecision(a, boundary, {
      providerSymbol: run.providerSymbol, primaryTimeframe: ref.timeframe ?? "", assessmentId: ref.sourceAssessmentId,
    });
    if (!d.reusable && d.reason !== "RETROSPECTIVE_AVAILABILITY_NOT_POINT_IN_TIME") reason = d.reason;
  }
  if (!reason) return run;
  return {
    ...run,
    deepTechnicalIntelligence: null,
    evidenceRefs: (run.evidenceRefs ?? []).filter((e) => e.evidenceId !== REF),
    warnings: [...(run.warnings ?? []), `DTI_STORED_READBACK_REFUSED=${reason}`],
  };
}
