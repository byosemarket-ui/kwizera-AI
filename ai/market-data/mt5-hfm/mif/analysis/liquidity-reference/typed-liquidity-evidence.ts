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
  /** Consumed closed-series identity when graph-backed. */
  consumedSeriesIdentity: string | null;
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
    sourceRevisionKey: string | null;
    structuralAnchorLineage: readonly string[];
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
    observationRevisionKey: string | null;
    observationOpenTimeSec: number | null;
    observationCloseTimeSec: number | null;
    observationAvailabilityStatus: string | null;
    referenceUsableTimeSec: number | null;
    eventUsableTimeSec: number | null;
    confirmationStatus: string | null;
    provisional: boolean;
    coverageComplete: boolean | null;
    withholdingReasons: readonly string[];
    /** True only for reclaim-qualified events (not accepted-through). */
    reclaimQualified: boolean;
  }[];
  /** Accepted-through observations retained for display — not current B7 eligibility. */
  acceptedThroughEvents: readonly {
    eventId: string;
    referenceId: string;
    excursion: string;
    observationOpenTimeSec: number | null;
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
  const allEvents = assessment.sweepEvents ?? [];
  for (const e of allEvents) {
    for (const w of e.withholdingReasons ?? []) {
      if (
        w === "INCOMPLETE_HISTORICAL_COVERAGE"
        || w === "TEMPORAL_ORDER_UNPROVEN"
        || w === "EVENT_USABLE_TIME_INCOMPLETE"
        || w === "COMPARABLE_OBSERVATION_CLOSURE_UNAVAILABLE"
        || w === "REFERENCE_STALE"
        || w === "CONTRADICTORY_ACCEPTED_AND_RECLAIM"
      ) {
        limitations.push(w);
      }
    }
  }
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
    observationRevisionKey: e.observationRevisionKey ?? null,
    observationOpenTimeSec: e.observationOpenTimeSec ?? null,
    observationCloseTimeSec: e.observationCloseTimeSec ?? null,
    observationAvailabilityStatus: e.referenceAvailabilityStatus ?? null,
    referenceUsableTimeSec: e.referenceUsableTimeSec ?? null,
    eventUsableTimeSec: e.eventUsableTimeSec ?? null,
    confirmationStatus: e.confirmationStatus ?? null,
    provisional: e.provisional === true,
    coverageComplete:
      assessment.historicalCoverageComplete === true
        ? true
        : assessment.historicalCoverageComplete === false
          ? false
          : null,
    withholdingReasons: [...(e.withholdingReasons ?? [])],
    reclaimQualified:
      e.analyticalEligible === true && e.reclaim === "YES" && !e.accepted,
  });
  const primary = assessment.primaryReference;
  const acceptedThrough = allEvents
    .filter((e) => e.accepted && e.reclaim !== "YES")
    .map((e) => ({
      eventId: e.eventId,
      referenceId: e.referenceId,
      excursion: e.excursion,
      observationOpenTimeSec: e.observationOpenTimeSec ?? null,
    }));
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
    consumedSeriesIdentity: assessment.inputIdentity ?? null,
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
          sourceRevisionKey: primary.sourceRevisionKey ?? null,
          structuralAnchorLineage: [...(primary.sourceSwingIds ?? [])],
        }
      : null,
    eligibleSweepEvents: eligible.map(mapEvent),
    acceptedThroughEvents: acceptedThrough,
    tipObservation: assessment.tipObservation,
    limitations: [...new Set(limitations)],
    doesNotClaimRestingOrders: true,
    inferredStructuralReferenceOnly: true,
  };
}
