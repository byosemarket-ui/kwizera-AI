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
  /** Assessment input identity — distinct from consumedSeriesIdentity. */
  inputIdentity: string;
  providerSymbol: string;
  timeframe: string;
  status: string;
  derivationMode: string | null;
  graphIdentity: string | null;
  /** Exact admitted consumed closed-series identity when known. */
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
    referenceRevisionKey: string | null;
    refSide: string;
    price: number;
    excursion: string;
    reclaim: string;
    accepted: boolean;
    temporalOrder: string;
    analyticalEligible: boolean;
    causallyConfirmed: boolean;
    observationRevisionKey: string | null;
    observationOpenTimeSec: number | null;
    /** Comparable/authoritative observation close when known. */
    observationCloseTimeSec: number | null;
    observationAvailabilityStatus: string | null;
    referenceAvailabilityStatus: string | null;
    referenceUsableTimeSec: number | null;
    eventUsableTimeSec: number | null;
    referenceFreshnessBars: number | null;
    eventFreshnessBars: number | null;
    confirmationStatus: string | null;
    provisional: boolean;
    coverageComplete: boolean | null;
    withholdingReasons: readonly string[];
    /** True only for reclaim-qualified current B7 events (not accepted-through). */
    reclaimQualified: boolean;
  }[];
  /** Accepted-through observations retained for display — not current B7 eligibility. */
  acceptedThroughEvents: readonly {
    eventId: string;
    referenceId: string;
    excursion: string;
    observationOpenTimeSec: number | null;
    causallyConfirmed: boolean;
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
        || w === "EVENT_STALE"
        || w === "CONTRADICTORY_ACCEPTED_AND_RECLAIM"
        || w === "CURRENT_INVALIDATED_BY_LATER_ACCEPTED_THROUGH"
        || w === "CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION"
        || w === "REFERENCE_FORMED_WITHIN_SWEEP_INTERVAL"
        || w === "OBSERVATION_REVISION_AVAILABILITY_UNKNOWN"
      ) {
        limitations.push(w);
      }
    }
  }
  const mapEvent = (e: MifLiquiditySweepEvent) => ({
    eventId: e.eventId,
    referenceId: e.referenceId,
    referenceRevisionKey: e.referenceRevisionKey ?? null,
    refSide: e.refSide,
    price: e.price,
    excursion: e.excursion,
    reclaim: e.reclaim,
    accepted: e.accepted,
    temporalOrder: e.temporalOrder,
    analyticalEligible: e.analyticalEligible === true,
    causallyConfirmed: e.causallyConfirmed === true,
    observationRevisionKey: e.observationRevisionKey ?? null,
    observationOpenTimeSec: e.observationOpenTimeSec ?? null,
    observationCloseTimeSec: e.observationCloseTimeSec ?? null,
    observationAvailabilityStatus: e.observationAvailabilityStatus ?? null,
    referenceAvailabilityStatus: e.referenceAvailabilityStatus ?? null,
    referenceUsableTimeSec: e.referenceUsableTimeSec ?? null,
    eventUsableTimeSec: e.eventUsableTimeSec ?? null,
    referenceFreshnessBars: e.referenceFreshnessBars ?? null,
    eventFreshnessBars: e.eventFreshnessBars ?? null,
    confirmationStatus: e.confirmationStatus ?? null,
    // Serialization must not promote withheld/provisional into confirmed.
    provisional: e.provisional === true || e.causallyConfirmed !== true,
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
      causallyConfirmed: e.causallyConfirmed === true,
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
    consumedSeriesIdentity: assessment.consumedSeriesIdentity ?? null,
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
