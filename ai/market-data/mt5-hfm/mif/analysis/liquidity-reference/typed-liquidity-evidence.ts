/**
 * Phase 4 — bounded typed liquidity evidence for Charts / AI packaging.
 * Inferred structural references only — never claims resting orders.
 */
import type { MifLiquidityReferenceAssessment, MifLiquiditySweepEvent } from "./types.js";

export interface MifTypedLiquidityEvidence {
  contractId: string;
  contractVersion: string;
  engineId: string;
  engineVersion: string;
  assessmentId: string;
  inputIdentity: string;
  providerSymbol: string;
  timeframe: string;
  status: string;
  derivationMode: string | null;
  graphIdentity: string | null;
  historicalCoverageComplete: boolean | null;
  analyticalEligible: boolean;
  primaryReference: {
    referenceId: string;
    refSide: string;
    refType: string;
    price: number;
    lifecycle: string;
    earliestUsableTimeSec: number | null;
    availabilityStatus: string | null;
  } | null;
  eligibleSweepEvents: readonly {
    eventId: string;
    referenceId: string;
    refSide: string;
    price: number;
    excursion: string;
    reclaim: string;
    accepted: boolean;
    temporalOrder: string;
    analyticalEligible: boolean;
  }[];
  tipObservation: MifLiquidityReferenceAssessment["tipObservation"];
  limitations: string[];
  doesNotClaimRestingOrders: true;
  inferredStructuralReferenceOnly: true;
}

export function buildTypedLiquidityEvidence(
  assessment: MifLiquidityReferenceAssessment | null | undefined,
): MifTypedLiquidityEvidence | null {
  if (!assessment) return null;
  const limitations: string[] = [
    "Inferred structural liquidity reference — not order-book liquidity",
    "doesNotClaimRestingOrders",
  ];
  if (assessment.historicalCoverageComplete === false) {
    limitations.push("INCOMPLETE_HISTORICAL_COVERAGE");
  }
  for (const c of assessment.coverageLimitations ?? []) limitations.push(c);
  if (assessment.tipObservation?.provisional || assessment.tipObservation?.closeState === "FORMING") {
    limitations.push("PROVISIONAL_TIP_OBSERVATION");
  }
  const eligible = assessment.eligibleSweepEvents ?? [];
  const mapEvent = (e: MifLiquiditySweepEvent) => ({
    eventId: e.eventId,
    referenceId: e.referenceId,
    refSide: e.refSide,
    price: e.price,
    excursion: e.excursion,
    reclaim: e.reclaim,
    accepted: e.accepted,
    temporalOrder: e.temporalOrder,
    analyticalEligible: e.analyticalEligible,
  });
  const primary = assessment.primaryReference;
  return {
    contractId: assessment.contractId,
    contractVersion: assessment.contractVersion,
    engineId: assessment.engineId,
    engineVersion: assessment.engineVersion,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    status: assessment.status,
    derivationMode: assessment.derivationMode,
    graphIdentity: assessment.canonicalGraphRef?.graphIdentity ?? null,
    historicalCoverageComplete: assessment.historicalCoverageComplete ?? null,
    analyticalEligible: eligible.length > 0,
    primaryReference: primary
      ? {
          referenceId: primary.referenceId,
          refSide: primary.refSide,
          refType: primary.refType,
          price: primary.price,
          lifecycle: primary.lifecycle,
          earliestUsableTimeSec: primary.earliestUsableTimeSec ?? null,
          availabilityStatus: primary.availabilityStatus ?? null,
        }
      : null,
    eligibleSweepEvents: eligible.map(mapEvent),
    tipObservation: assessment.tipObservation,
    limitations: [...new Set(limitations)],
    doesNotClaimRestingOrders: true,
    inferredStructuralReferenceOnly: true,
  };
}
