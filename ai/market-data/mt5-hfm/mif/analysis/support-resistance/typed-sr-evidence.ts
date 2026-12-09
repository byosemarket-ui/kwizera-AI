/**
 * Compact typed Support & Resistance evidence for AI packaging (Phase 3 Step 3.2).
 * 1.1.0 — complete bounded causal fields (graph/series, anchors, coverage, break provenance).
 */
import type { MifSupportResistanceAssessment } from "./types.js";

export const MIF_TYPED_SR_EVIDENCE_CONTRACT_ID = "kwizera.mif.typed-sr-evidence.v1" as const;
export const MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION = "1.1.0" as const;

export interface MifTypedSrEvidence {
  contractId: typeof MIF_TYPED_SR_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  analysisAsOf: string;
  assessmentId: string;
  assessmentTimestamp: string;
  status: string;
  derivationMode: string | null;
  graphIdentity: string | null;
  consumedSeriesIdentity: string | null;
  inputIdentity: string;
  qualityStatus: string | null;
  analyticalPrimary: {
    boundaryId: string;
    kind: string;
    low: number;
    high: number;
    mid: number;
    lifecycle: string;
    logicalZoneId: string | null;
    zoneRevisionId: string | null;
    formationIndex: number | null;
    zoneUsableTimeSec: number | null;
    availabilityStatus: string | null;
    lifecycleCoverageComplete: boolean | null;
    rawOverlapCount: number | null;
    contactEpisodeCount: number | null;
    uniqueAnchorCount: number | null;
    sourceSwingIds: string[];
    firstBreakOpenTimeSec: number | null;
    touchCountLegacyCompat: number;
    strengthInterpretation: string;
  } | null;
  displayPrimary: {
    boundaryId: string;
    kind: string;
    lifecycle: string;
    zoneRevisionId: string | null;
    displayOnly: true;
  } | null;
  boundaries: Array<{
    boundaryId: string;
    kind: string;
    low: number;
    high: number;
    mid: number;
    lifecycle: string;
    analyticalEligible: boolean;
    rawOverlapCount: number | null;
    contactEpisodeCount: number | null;
    uniqueAnchorCount: number | null;
    logicalZoneId: string | null;
    zoneRevisionId: string | null;
    formationIndex: number | null;
    zoneUsableTimeSec: number | null;
    availabilityStatus: string | null;
    lifecycleCoverageComplete: boolean | null;
    sourceSwingIds: string[];
    firstBreakOpenTimeSec: number | null;
  }>;
  limitations: string[];
  analyticalEligible: boolean;
  /** Descriptive FNV zone IDs are not cryptographic integrity proofs. */
  zoneIdentityIntegrity: "DESCRIPTIVE_FNV_NOT_TRUSTED_DIGEST";
}

export function buildTypedSrEvidence(
  assessment: MifSupportResistanceAssessment,
): MifTypedSrEvidence {
  const analytical = assessment.analyticalPrimaryBoundary;
  const display = assessment.displayPrimaryBoundary;
  const limitations: string[] = [];
  if (!analytical && display) {
    limitations.push(
      `ANALYTICAL_PRIMARY_ABSENT display=${display.boundaryId} lifecycle=${display.lifecycle}`,
    );
  }
  for (const b of assessment.boundaries) {
    if (b.lifecycle === "UNKNOWN") {
      limitations.push(`ZONE_LIFECYCLE_UNKNOWN:${b.boundaryId}`);
    }
    if (b.availabilityStatus === "UNKNOWN") {
      limitations.push(`ZONE_AVAILABILITY_UNKNOWN:${b.boundaryId}`);
    }
    if (b.lifecycleCoverageComplete === false) {
      limitations.push(`ZONE_LIFECYCLE_COVERAGE_INCOMPLETE:${b.boundaryId}`);
    }
  }
  if (assessment.qualityRef?.status && assessment.qualityRef.status !== "VALID") {
    limitations.push(`QUALITY_STATUS:${assessment.qualityRef.status}`);
  }

  const strengthInterpretation =
    "rawOverlapCount=eligible post-formation intersections; contactEpisodeCount=independent visits; not calibrated probability";

  return {
    contractId: MIF_TYPED_SR_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    analysisAsOf: assessment.assessmentTimestamp,
    assessmentId: assessment.assessmentId,
    assessmentTimestamp: assessment.assessmentTimestamp,
    status: assessment.status,
    derivationMode: assessment.derivationMode,
    graphIdentity: assessment.canonicalGraphRef?.graphIdentity ?? null,
    consumedSeriesIdentity: assessment.qualityRef?.inputIdentity ?? null,
    inputIdentity: assessment.inputIdentity,
    qualityStatus: assessment.qualityRef?.status ?? null,
    analyticalPrimary: analytical
      ? {
          boundaryId: analytical.boundaryId,
          kind: analytical.kind,
          low: analytical.low,
          high: analytical.high,
          mid: analytical.mid,
          lifecycle: analytical.lifecycle,
          logicalZoneId: analytical.logicalZoneId ?? null,
          zoneRevisionId: analytical.zoneRevisionId ?? null,
          formationIndex: analytical.formationIndex ?? null,
          zoneUsableTimeSec: analytical.zoneUsableTimeSec ?? null,
          availabilityStatus: analytical.availabilityStatus ?? null,
          lifecycleCoverageComplete: analytical.lifecycleCoverageComplete ?? null,
          rawOverlapCount: analytical.rawOverlapCount ?? null,
          contactEpisodeCount: analytical.contactEpisodeCount ?? null,
          uniqueAnchorCount: analytical.uniqueAnchorCount ?? null,
          sourceSwingIds: [...analytical.sourceSwingIds],
          firstBreakOpenTimeSec: analytical.firstBreakOpenTimeSec ?? null,
          touchCountLegacyCompat: analytical.touchCount,
          strengthInterpretation,
        }
      : null,
    displayPrimary: display
      ? {
          boundaryId: display.boundaryId,
          kind: display.kind,
          lifecycle: display.lifecycle,
          zoneRevisionId: display.zoneRevisionId ?? null,
          displayOnly: true,
        }
      : null,
    boundaries: assessment.boundaries.slice(0, 12).map((b) => ({
      boundaryId: b.boundaryId,
      kind: b.kind,
      low: b.low,
      high: b.high,
      mid: b.mid,
      lifecycle: b.lifecycle,
      analyticalEligible: b.analyticalEligible === true,
      rawOverlapCount: b.rawOverlapCount ?? null,
      contactEpisodeCount: b.contactEpisodeCount ?? null,
      uniqueAnchorCount: b.uniqueAnchorCount ?? null,
      logicalZoneId: b.logicalZoneId ?? null,
      zoneRevisionId: b.zoneRevisionId ?? null,
      formationIndex: b.formationIndex ?? null,
      zoneUsableTimeSec: b.zoneUsableTimeSec ?? null,
      availabilityStatus: b.availabilityStatus ?? null,
      lifecycleCoverageComplete: b.lifecycleCoverageComplete ?? null,
      sourceSwingIds: [...b.sourceSwingIds],
      firstBreakOpenTimeSec: b.firstBreakOpenTimeSec ?? null,
    })),
    limitations,
    analyticalEligible: analytical != null && analytical.analyticalEligible === true,
    zoneIdentityIntegrity: "DESCRIPTIVE_FNV_NOT_TRUSTED_DIGEST",
  };
}
