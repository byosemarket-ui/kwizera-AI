/**
 * Compact typed Support & Resistance evidence for AI packaging (Phase 3 Step 3.2).
 */
import type { MifSupportResistanceAssessment } from "./types.js";

export const MIF_TYPED_SR_EVIDENCE_CONTRACT_ID = "kwizera.mif.typed-sr-evidence.v1" as const;
export const MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION = "1.0.0" as const;

export interface MifTypedSrEvidence {
  contractId: typeof MIF_TYPED_SR_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  assessmentId: string;
  assessmentTimestamp: string;
  status: string;
  derivationMode: string | null;
  graphIdentity: string | null;
  analyticalPrimary: {
    boundaryId: string;
    kind: string;
    low: number;
    high: number;
    mid: number;
    lifecycle: string;
    rawOverlapCount: number | null;
    contactEpisodeCount: number | null;
    zoneRevisionId: string | null;
    zoneUsableTimeSec: number | null;
    availabilityStatus: string | null;
  } | null;
  displayPrimary: {
    boundaryId: string;
    kind: string;
    lifecycle: string;
    zoneRevisionId: string | null;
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
    logicalZoneId: string | null;
    zoneRevisionId: string | null;
  }>;
  limitations: string[];
  analyticalEligible: boolean;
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
  }
  return {
    contractId: MIF_TYPED_SR_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_SR_EVIDENCE_CONTRACT_VERSION,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    assessmentId: assessment.assessmentId,
    assessmentTimestamp: assessment.assessmentTimestamp,
    status: assessment.status,
    derivationMode: assessment.derivationMode,
    graphIdentity: assessment.canonicalGraphRef?.graphIdentity ?? null,
    analyticalPrimary: analytical
      ? {
          boundaryId: analytical.boundaryId,
          kind: analytical.kind,
          low: analytical.low,
          high: analytical.high,
          mid: analytical.mid,
          lifecycle: analytical.lifecycle,
          rawOverlapCount: analytical.rawOverlapCount ?? analytical.touchCount,
          contactEpisodeCount: analytical.contactEpisodeCount ?? null,
          zoneRevisionId: analytical.zoneRevisionId ?? null,
          zoneUsableTimeSec: analytical.zoneUsableTimeSec ?? null,
          availabilityStatus: analytical.availabilityStatus ?? null,
        }
      : null,
    displayPrimary: display
      ? {
          boundaryId: display.boundaryId,
          kind: display.kind,
          lifecycle: display.lifecycle,
          zoneRevisionId: display.zoneRevisionId ?? null,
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
      rawOverlapCount: b.rawOverlapCount ?? b.touchCount,
      contactEpisodeCount: b.contactEpisodeCount ?? null,
      logicalZoneId: b.logicalZoneId ?? null,
      zoneRevisionId: b.zoneRevisionId ?? null,
    })),
    limitations,
    analyticalEligible: analytical != null,
  };
}
