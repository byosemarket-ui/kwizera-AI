/**
 * Phase 11 — bounded typed harmonic evidence projection for DTI/OD/AI.
 */
import type { MifHarmonicAssessment, MifHarmonicDetection } from "./types.js";

export const MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_ID = "kwizera.mif.typed-harmonic-evidence.v1" as const;
export const MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_VERSION = "1.0.0" as const;
const MAX_TYPED_DETECTIONS = 8;

export interface MifTypedHarmonicDetection {
  family: string;
  orientation: string;
  lifecycle: string;
  eligible: boolean;
  referenceOnly: boolean;
  reactionBasis: string;
  przReversalConfirmed: false;
  przInteractionObserved: false;
  geometryId: string;
  detectionIdentity: string;
  usableUtc: number | null;
  pivots: MifHarmonicDetection["pivots"];
  ratios: MifHarmonicDetection["ratios"];
  prz: MifHarmonicDetection["prz"];
}

export interface MifTypedHarmonicEvidence {
  contractId: typeof MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_VERSION;
  policyId: string | null;
  policyVersion: string | null;
  assessmentId: string;
  inputIdentity: string;
  sourceContractId: string;
  sourceContractVersion: string;
  providerSymbol: string;
  timeframe: string;
  status: string;
  eligible: boolean;
  evaluation: string | null;
  cutoff: number | null;
  graphIdentity: string | null;
  qualityInputIdentity: string | null;
  geometryId: string | null;
  setId: string | null;
  detectionCount: number;
  omittedDetectionIds: string[];
  detections: MifTypedHarmonicDetection[];
  anchors: MifHarmonicDetection["pivots"];
  limitations: string[];
  reasons: string[];
  /**
   * Present when a consumer evaluated this evidence in its own context. `eligible`
   * is then the effective eligibility; applicability.sourceEligible keeps the original.
   */
  applicability?: import("./consumer-applicability.js").MifHarmonicConsumerApplicability;
}

export function projectTypedHarmonicEvidence(
  assessment: MifHarmonicAssessment | null | undefined,
): MifTypedHarmonicEvidence | null {
  if (!assessment) return null;
  const publishedAnchors = assessment.evidence?.anchors ?? [];
  const detections = (assessment.detections ?? []).slice(0, MAX_TYPED_DETECTIONS).map((d) => {
    const pivots = (d.pivots ?? []).map((pivot) => {
      const enriched = publishedAnchors.find((a) => a.swingId === pivot.swingId && a.role === pivot.role);
      return enriched ? { ...pivot, ...enriched } : pivot;
    });
    return {
      family: d.patternType,
      orientation: d.orientation,
      lifecycle: d.lifecycle,
      eligible: d.eligible === true,
      referenceOnly: d.referenceOnly !== false,
      reactionBasis: d.reactionBasis ?? "NONE",
      przReversalConfirmed: false as const,
      przInteractionObserved: false as const,
      geometryId: d.geometryId,
      detectionIdentity: d.detectionIdentity,
      usableUtc: d.usableUtc ?? pivots.find((p) => p.role === "D")?.usableUtc ?? null,
      pivots,
      ratios: d.ratios,
      prz: d.prz,
    };
  });
  const omitted = (assessment.detections ?? []).slice(MAX_TYPED_DETECTIONS).map((d) => d.detectionIdentity);
  return {
    contractId: MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_HARMONIC_EVIDENCE_CONTRACT_VERSION,
    policyId: assessment.policyId,
    policyVersion: assessment.policyVersion,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    status: assessment.status,
    eligible: assessment.evidence?.eligible === true,
    evaluation: assessment.evidence?.evaluation ?? null,
    cutoff: assessment.evidence?.cutoff ?? null,
    graphIdentity: assessment.evidence?.graphIdentity ?? null,
    qualityInputIdentity: assessment.qualityRef?.inputIdentity ?? null,
    geometryId: assessment.evidence?.geometryId ?? null,
    setId: assessment.evidence?.setId ?? null,
    detectionCount: assessment.detections?.length ?? 0,
    omittedDetectionIds: omitted,
    detections,
    anchors: publishedAnchors,
    limitations: [
      "Analytical harmonic geometry only — not a trade, win probability, or proven PRZ reversal",
      "CONFIRMED means CLOSED reaction beyond D toward A, not PRZ-touch reversal",
    ],
    reasons: [...(assessment.evidence?.reasons ?? []), ...(assessment.blockingCodes ?? []), ...(assessment.warningCodes ?? [])],
  };
}
