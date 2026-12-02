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

/**
 * Authoritative Phase 2 gate decision for OD attribution.
 * Missing / null / unknown values normalize to NOT_EVALUATED (never inferred as denial).
 */
export const MIF_PHASE2_GATE_DECISIONS = [
  "ALLOWED",
  "DENIED",
  "NOT_EVALUATED",
] as const;

export type MifPhase2GateDecision = (typeof MIF_PHASE2_GATE_DECISIONS)[number];

/**
 * Structured dual-gate facts for API/worker. Preserves simultaneous rejection without
 * relying on a single outcome enum value to carry both meanings.
 *
 * Primary outcome precedence when both gates independently deny:
 * `REFUSED_PHASE2` (Phase 2 is the mandatory upstream gate). `e4PolicyDenied` remains
 * true so Engine 4E denial is not concealed.
 */
export interface MifOdGateAttribution {
  phase2GateDecision: MifPhase2GateDecision;
  e4PolicyDenied: boolean;
  simultaneousDenial: boolean;
  primaryOutcomePrecedence: "phase2_over_e4_when_both_denied";
}

export function resolveMifPhase2GateDecision(
  value: MifPhase2GateDecision | null | undefined,
): MifPhase2GateDecision {
  if (value === "ALLOWED" || value === "DENIED" || value === "NOT_EVALUATED") {
    return value;
  }
  return "NOT_EVALUATED";
}

export function buildMifOdGateAttribution(input: {
  phase2GateDecision?: MifPhase2GateDecision | null;
  e4PolicyDenied?: boolean | null;
}): MifOdGateAttribution {
  const phase2GateDecision = resolveMifPhase2GateDecision(input.phase2GateDecision);
  const e4PolicyDenied = input.e4PolicyDenied === true;
  return {
    phase2GateDecision,
    e4PolicyDenied,
    simultaneousDenial: phase2GateDecision === "DENIED" && e4PolicyDenied,
    primaryOutcomePrecedence: "phase2_over_e4_when_both_denied",
  };
}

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

/**
 * Deterministic OD outcome from an actual pipeline result.
 * Precedence: authoritative Phase2/E4 refusal → insufficient → quality refusal → empty → candidates.
 * SOURCE_HISTORY_UNAVAILABLE is diagnostic-only and never independently refuses OD.
 *
 * REFUSED_PHASE2 requires phase2GateDecision === "DENIED". Textual mentions of Phase 2,
 * phase2Approved=false, or approvedForAiReasoning=false never influence attribution.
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
    | "phase2GateDecision"
  >,
): MifOdOutcomeCode {
  const phase2 = resolveMifPhase2GateDecision(result.phase2GateDecision);
  const e4Denied = result.e4PolicyDenied === true;
  const phase2Denied = phase2 === "DENIED";

  if (phase2Denied) {
    // Simultaneous denial: primary REFUSED_PHASE2; e4PolicyDenied stays true on the result.
    return "REFUSED_PHASE2";
  }
  if (e4Denied) {
    // Phase 2 ALLOWED or NOT_EVALUATED — never invent REFUSED_PHASE2 from E4 text.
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
    // Failed validation with e4/phase2 already handled; remaining validation/upstream failures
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
