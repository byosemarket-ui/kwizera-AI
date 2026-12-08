/**
 * P02-F005 — bounded typed structural evidence for OD/MIF/Charts consumers.
 * Compact; does not transmit unbounded graphs or raw history.
 */
import type { MifMarketStructureAssessment } from "./types.js";

export const MIF_TYPED_STRUCTURAL_EVIDENCE_VERSION = "1.0.0" as const;

export interface MifTypedStructuralEvidence {
  contractVersion: typeof MIF_TYPED_STRUCTURAL_EVIDENCE_VERSION;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  assessmentId: string;
  inputIdentity: string;
  status: string;
  bias: string;
  graphIdentity: string | null;
  graphContractVersion: string | null;
  consumedSeriesContentIdentity: string | null;
  semanticDigest: string | null;
  confirmedSwingCount: number;
  eventSummaries: Array<{
    eventId: string;
    type: string;
    direction: string;
    status: string;
    priceLevel: number;
    availabilityStatus: string | null;
    evidenceUsableTime: number | null;
  }>;
  primarySwing: {
    swingId: string;
    classification: string | null;
    status: string;
    price: number;
    availabilityStatus: string | null;
    evidenceUsableTime: number | null;
    sourceRevision: string | null;
  } | null;
  limitations: string[];
}

export function buildTypedStructuralEvidence(
  assessment: MifMarketStructureAssessment,
): MifTypedStructuralEvidence {
  const graph = assessment.canonicalSwingGraph;
  const limitations: string[] = [];
  if (!graph?.graphIdentity) limitations.push("GRAPH_IDENTITY_ABSENT");
  const unknownAvail = assessment.swings.filter(
    (s) => s.status === "CONFIRMED" && s.availabilityStatus !== "KNOWN",
  );
  if (unknownAvail.length) {
    limitations.push(`CONFIRMED_SWING_AVAILABILITY_UNKNOWN count=${unknownAvail.length}`);
  }
  const primary = assessment.primaryRef
    ? assessment.swings.find((s) => s.swingId === assessment.primaryRef!.refId) ?? null
    : null;
  return {
    contractVersion: MIF_TYPED_STRUCTURAL_EVIDENCE_VERSION,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    status: assessment.status,
    bias: assessment.bias,
    graphIdentity: graph?.graphIdentity ?? null,
    graphContractVersion: graph?.contractVersion ?? null,
    consumedSeriesContentIdentity: graph?.consumedSeriesContentIdentity ?? null,
    semanticDigest: graph?.semanticDigest ?? null,
    confirmedSwingCount: assessment.confirmedSwingCount,
    eventSummaries: assessment.events.slice(0, 8).map((e) => ({
      eventId: e.eventId,
      type: e.type,
      direction: e.direction,
      status: e.status,
      priceLevel: e.priceLevel,
      availabilityStatus: e.availabilityStatus ?? null,
      evidenceUsableTime: e.evidenceUsableTime ?? null,
    })),
    primarySwing: primary
      ? {
          swingId: primary.swingId,
          classification: primary.classification,
          status: primary.status,
          price: primary.price,
          availabilityStatus: primary.availabilityStatus ?? null,
          evidenceUsableTime: primary.evidenceUsableTime ?? null,
          sourceRevision: primary.sourceRevision ?? null,
        }
      : null,
    limitations,
  };
}
