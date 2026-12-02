/**
 * Stable OD outcome reason codes (API/worker diagnostics only).
 * Additive — does not invent candidates or change Engine 4 statuses.
 */
import type { MifProductionIntegrationResult } from "./types.js";

export const MIF_OD_OUTCOME_CODES = [
  "EMPTY_NO_SETUP",
  "EMPTY_QUALITY_WARNING",
  "REFUSED_QUALITY_DEGRADED",
  "REFUSED_CONFIRMED_MISSING",
  "REFUSED_E4_POLICY",
  "REFUSED_PHASE2",
  "INSUFFICIENT_EVIDENCE",
  "SOURCE_HISTORY_UNAVAILABLE",
  "WORKER_FAILED",
  "OK_WITH_CANDIDATES",
] as const;

export type MifOdOutcomeCode = (typeof MIF_OD_OUTCOME_CODES)[number];

function findingCodesOf(
  result: Pick<MifProductionIntegrationResult, "dataQualityDiagnostics" | "warnings">,
): string[] {
  const diag = result.dataQualityDiagnostics;
  const fromDiag = [
    ...(diag?.primaryFindingCodes ?? []),
    ...((diag?.perTimeframe ?? []).flatMap((t) => [...(t.findingCodes ?? [])])),
  ];
  const fromWarn = (result.warnings ?? []).map(String);
  return [...new Set([...fromDiag, ...fromWarn])];
}

function mentionsPhase2(result: Pick<MifProductionIntegrationResult, "e4Policy" | "warnings" | "errors">): boolean {
  const parts = [
    ...(result.e4Policy?.reasonCodes ?? []),
    ...(result.warnings ?? []),
    ...(result.errors ?? []),
    result.e4Policy?.userExplanation ?? "",
  ]
    .map((x) => String(x))
    .join("|");
  return /PHASE[_\s-]?2|phase2Approved=false|approvedForAiReasoning=false/i.test(parts);
}

/**
 * Deterministic OD outcome from an actual pipeline result.
 * Precedence: E4/Phase2 refusal → insufficient → quality refusal → empty → candidates.
 * SOURCE_HISTORY_UNAVAILABLE is diagnostic-only and never independently refuses OD.
 */
export function deriveMifOdOutcomeCode(
  result: Pick<
    MifProductionIntegrationResult,
    | "analysisStatus"
    | "dataQualityStatus"
    | "candidateCount"
    | "dataQualityDiagnostics"
    | "e4PolicyDenied"
    | "e4Policy"
    | "warnings"
    | "errors"
  >,
): MifOdOutcomeCode {
  if (result.e4PolicyDenied === true) {
    if (mentionsPhase2(result)) return "REFUSED_PHASE2";
    return "REFUSED_E4_POLICY";
  }

  const quality = result.dataQualityStatus;
  const empty = (result.candidateCount ?? 0) === 0;
  const codes = findingCodesOf(result);
  const confirmedMissing = codes.includes("CONFIRMED_MISSING");
  const sourceHistoryDiag = codes.some(
    (c) => c === "SOURCE_HISTORY_UNAVAILABLE" || /SOURCE_HISTORY_UNAVAILABLE/.test(c),
  );

  if (result.analysisStatus === "INSUFFICIENT_EVIDENCE") {
    return "INSUFFICIENT_EVIDENCE";
  }

  if (
    empty
    && (quality === "DEGRADED" || quality === "BLOCKED" || quality === "MISSING")
  ) {
    if (confirmedMissing) return "REFUSED_CONFIRMED_MISSING";
    return "REFUSED_QUALITY_DEGRADED";
  }

  if (
    result.analysisStatus === "FAILED_UPSTREAM_DATA"
    || result.analysisStatus === "FAILED_PROVIDER"
    || result.analysisStatus === "FAILED_VALIDATION"
    || result.analysisStatus === "FAILED_ASSESSMENT"
    || result.analysisStatus === "FAILED_ORCHESTRATOR"
    || result.analysisStatus === "FAILED_SERIALIZATION"
  ) {
    // Failed validation with e4 already handled; remaining validation/upstream failures
    // map to quality/upstream refusal rather than worker crash.
    if (confirmedMissing) return "REFUSED_CONFIRMED_MISSING";
    return "REFUSED_QUALITY_DEGRADED";
  }

  if (!empty) {
    return "OK_WITH_CANDIDATES";
  }

  // Healthy / warning empties — source-history note is diagnostic only.
  if (quality === "WARNING") {
    return "EMPTY_QUALITY_WARNING";
  }
  if (sourceHistoryDiag && quality === "VALID") {
    // Diagnostic annotation only; still a successful empty analytical run.
    return "EMPTY_NO_SETUP";
  }
  return "EMPTY_NO_SETUP";
}
