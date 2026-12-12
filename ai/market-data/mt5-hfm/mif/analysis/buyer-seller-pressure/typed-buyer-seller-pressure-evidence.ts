/**
 * Bounded typed A7 Buyer/Seller Pressure evidence for OD / MIF / Charts
 * (Phase 7 Step 7.2 remediation 1.1.2).
 */
import type { MifBuyerSellerPressureAssessment } from "./types.js";
import {
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
} from "./contracts.js";

export const MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-buyer-seller-pressure-evidence.v1" as const;
export const MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION = "1.1.2" as const;

export type MifTypedBuyerSellerPressurePresence =
  | "PRESENT_CONFIRMED"
  | "PRESENT_DESCRIPTIVE"
  | "ABSENT"
  | "WITHHELD";

export interface MifTypedBuyerSellerPressureEvidence {
  contractId: typeof MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION;
  presence: MifTypedBuyerSellerPressurePresence;
  producerEngineId: string | null;
  producerEngineVersion: string | null;
  producerContractId: string | null;
  producerContractVersion: string | null;
  assessmentId: string | null;
  inputIdentity: string | null;
  consumedSeriesContentIdentity: string | null;
  admissionLineageIdentity: string | null;
  providerId: string | null;
  providerSymbol: string | null;
  timeframe: string | null;
  observationOpenTimeSec: number | null;
  observationEndSec: number | null;
  observationRevisionKey: string | null;
  lastConfirmedClosedRevisionKey: string | null;
  formingObservationRevisionKey: string | null;
  tipAvailableAtUtcSec: number | null;
  consumerAsOfSec: number | null;
  qualityStatus: string | null;
  status: string | null;
  tipPublicationRole: string | null;
  measurablePressure: boolean;
  dominantSide: string | null;
  dominanceStrength: string | null;
  buyingPressureScore: number | null;
  sellingPressureScore: number | null;
  pressureImbalance: number | null;
  persistence: string | null;
  pressureTrend: string | null;
  absorptionAssessment: string | null;
  absorptionDependencySufficient: boolean | null;
  exhaustionAssessment: string | null;
  pricePressureRelationship: string | null;
  priceMovementProvenanceSource: string | null;
  confirmedEligible: boolean;
  provisional: boolean;
  analyticalEligible: boolean;
  aggressorSideAvailable: false;
  orderBookAvailable: false;
  withholdingReasons: string[];
  limitations: string[];
}

export function buildTypedBuyerSellerPressureEvidence(
  assessment: MifBuyerSellerPressureAssessment | null | undefined,
  opts?: { observationRevisionKey?: string | null },
): MifTypedBuyerSellerPressureEvidence {
  if (!assessment) {
    return {
      contractId: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID,
      contractVersion: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION,
      presence: "ABSENT",
      producerEngineId: null,
      producerEngineVersion: null,
      producerContractId: null,
      producerContractVersion: null,
      assessmentId: null,
      inputIdentity: null,
      consumedSeriesContentIdentity: null,
      admissionLineageIdentity: null,
      providerId: null,
      providerSymbol: null,
      timeframe: null,
      observationOpenTimeSec: null,
      observationEndSec: null,
      observationRevisionKey: null,
      lastConfirmedClosedRevisionKey: null,
      formingObservationRevisionKey: null,
      tipAvailableAtUtcSec: null,
      consumerAsOfSec: null,
      qualityStatus: null,
      status: null,
      tipPublicationRole: null,
      measurablePressure: false,
      dominantSide: null,
      dominanceStrength: null,
      buyingPressureScore: null,
      sellingPressureScore: null,
      pressureImbalance: null,
      persistence: null,
      pressureTrend: null,
      absorptionAssessment: null,
      absorptionDependencySufficient: null,
      exhaustionAssessment: null,
      pricePressureRelationship: null,
      priceMovementProvenanceSource: null,
      confirmedEligible: false,
      provisional: false,
      analyticalEligible: false,
      aggressorSideAvailable: false,
      orderBookAvailable: false,
      withholdingReasons: ["assessment_absent"],
      limitations: [
        "Candle-structure / tick-activity PROXY — not aggressor volume",
        "ABSENT_PRODUCER_EVIDENCE",
      ],
    };
  }

  // Do not fabricate producer contract metadata through current-version defaults.
  const producerEngineId = assessment.engineId || null;
  const producerEngineVersion = assessment.engineVersion || null;
  const producerContractId = assessment.contractId || null;
  const producerContractVersion = assessment.contractVersion || null;
  const producerTrusted =
    producerEngineId === MIF_BUYER_SELLER_PRESSURE_ENGINE_ID
    && producerContractId === MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID
    && producerEngineVersion === MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION
    && producerContractVersion === MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION;

  const measurable = assessment.measurablePressure === true;
  const confirmed =
    producerTrusted
    && assessment.confirmedEligible === true
    && measurable
    && assessment.sourceObservationRevisionKey != null;

  const presence: MifTypedBuyerSellerPressurePresence = !producerTrusted
    ? "WITHHELD"
    : confirmed
      ? "PRESENT_CONFIRMED"
      : assessment.status === "BLOCKED" || assessment.status === "INSUFFICIENT_DATA"
        ? "WITHHELD"
        : "PRESENT_DESCRIPTIVE";

  const limitations: string[] = [
    "Candle-structure / tick-activity PROXY — not aggressor volume",
    "Not institutional order-flow or calibrated probability",
    ...assessment.limitations.filter(
      (l) =>
        /aggressor|order.book|probability|CONFIRMED|FORMING|ZERO_RANGE|PROXY|WITHHELD/i.test(l),
    ),
  ];
  if (!confirmed) limitations.push("CONFIRMED_ELIGIBILITY_WITHHELD");
  if (assessment.provisional) limitations.push("PROVISIONAL_FORMING_CONTEXT");
  if (assessment.dominantSide === "MIXED") limitations.push("MIXED_CONFLICTING_PRESSURE");
  if (!measurable) limitations.push("NO_MEASURABLE_PRESSURE");

  const tip = assessment.tipMetrics ?? assessment.lastConfirmedClosedMetrics;
  return {
    contractId: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION,
    presence,
    producerEngineId,
    producerEngineVersion,
    producerContractId,
    producerContractVersion,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity ?? null,
    admissionLineageIdentity: assessment.admissionLineageIdentity ?? null,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    observationOpenTimeSec: tip?.openTimeSec ?? null,
    observationEndSec: assessment.observationEndSec ?? tip?.openTimeSec ?? null,
    observationRevisionKey:
      assessment.sourceObservationRevisionKey ?? null,
    lastConfirmedClosedRevisionKey: assessment.lastConfirmedClosedRevisionKey ?? null,
    formingObservationRevisionKey: assessment.formingObservationRevisionKey ?? null,
    tipAvailableAtUtcSec: assessment.tipAvailableAtUtcSec ?? null,
    consumerAsOfSec: assessment.consumerAsOfSec ?? null,
    qualityStatus: assessment.qualityRef?.status ?? null,
    status: assessment.status,
    tipPublicationRole: assessment.tipPublicationRole,
    measurablePressure: measurable,
    dominantSide: assessment.dominantSide,
    dominanceStrength: assessment.dominanceStrength,
    buyingPressureScore: measurable ? assessment.buyingPressureScore : null,
    sellingPressureScore: measurable ? assessment.sellingPressureScore : null,
    pressureImbalance: measurable ? assessment.pressureImbalance : null,
    persistence: assessment.persistence,
    pressureTrend: assessment.pressureTrend,
    absorptionAssessment: assessment.absorptionAssessment,
    absorptionDependencySufficient:
      assessment.absorptionDiagnostics?.dependencySufficient ?? null,
    exhaustionAssessment: assessment.exhaustionAssessment,
    pricePressureRelationship: assessment.pricePressureRelationship,
    priceMovementProvenanceSource: assessment.recentPriceChangeProvenance?.source ?? null,
    confirmedEligible: confirmed,
    provisional: assessment.provisional === true,
    analyticalEligible:
      confirmed
      && (assessment.dominantSide === "BUYERS_DOMINANT"
        || assessment.dominantSide === "SELLERS_DOMINANT"
        || assessment.dominantSide === "BALANCED"
        || assessment.dominantSide === "MIXED"),
    aggressorSideAvailable: false,
    orderBookAvailable: false,
    withholdingReasons: [...assessment.withholdingReasons],
    limitations: [...new Set(limitations)],
  };
}
