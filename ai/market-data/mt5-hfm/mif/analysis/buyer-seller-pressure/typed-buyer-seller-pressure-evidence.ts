/**
 * Bounded typed A7 Buyer/Seller Pressure evidence for OD / MIF / Charts (Phase 7 Step 7.2).
 */
import type { MifBuyerSellerPressureAssessment } from "./types.js";
import {
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
} from "./contracts.js";

export const MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-buyer-seller-pressure-evidence.v1" as const;
export const MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION = "1.1.0" as const;

export interface MifTypedBuyerSellerPressureEvidence {
  contractId: typeof MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION;
  producerEngineId: typeof MIF_BUYER_SELLER_PRESSURE_ENGINE_ID | string;
  producerEngineVersion: string;
  producerContractId: typeof MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID | string;
  producerContractVersion: typeof MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION | string;
  assessmentId: string;
  inputIdentity: string;
  consumedSeriesContentIdentity: string | null;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  observationOpenTimeSec: number | null;
  observationRevisionKey: string | null;
  consumerAsOfSec: number | null;
  qualityStatus: string | null;
  status: string;
  tipPublicationRole: string;
  dominantSide: string;
  dominanceStrength: string;
  buyingPressureScore: number | null;
  sellingPressureScore: number | null;
  pressureImbalance: number | null;
  persistence: string;
  pressureTrend: string;
  absorptionAssessment: string;
  exhaustionAssessment: string;
  pricePressureRelationship: string;
  confirmedEligible: boolean;
  provisional: boolean;
  analyticalEligible: boolean;
  aggressorSideAvailable: false;
  orderBookAvailable: false;
  limitations: string[];
}

export function buildTypedBuyerSellerPressureEvidence(
  assessment: MifBuyerSellerPressureAssessment,
  opts?: { observationRevisionKey?: string | null },
): MifTypedBuyerSellerPressureEvidence {
  const limitations: string[] = [
    "Candle-structure / tick-activity PROXY — not aggressor volume",
    "Not institutional order-flow or calibrated probability",
    ...assessment.limitations.filter(
      (l) =>
        /aggressor|order.book|probability|CONFIRMED|FORMING|ZERO_RANGE|PROXY/i.test(l),
    ),
  ];
  if (!assessment.confirmedEligible) {
    limitations.push("CONFIRMED_ELIGIBILITY_WITHHELD");
  }
  if (assessment.provisional) {
    limitations.push("PROVISIONAL_FORMING_CONTEXT");
  }
  if (assessment.dominantSide === "MIXED") {
    limitations.push("MIXED_CONFLICTING_PRESSURE");
  }
  const tip = assessment.tipMetrics ?? assessment.lastConfirmedClosedMetrics;
  return {
    contractId: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_BUYER_SELLER_PRESSURE_EVIDENCE_CONTRACT_VERSION,
    producerEngineId: assessment.engineId || MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
    producerEngineVersion: assessment.engineVersion || MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
    producerContractId: assessment.contractId || MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
    producerContractVersion:
      assessment.contractVersion || MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity ?? null,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    observationOpenTimeSec: tip?.openTimeSec ?? null,
    observationRevisionKey:
      opts?.observationRevisionKey ?? assessment.sourceObservationRevisionKey ?? null,
    consumerAsOfSec: assessment.consumerAsOfSec ?? null,
    qualityStatus: assessment.qualityRef?.status ?? null,
    status: assessment.status,
    tipPublicationRole: assessment.tipPublicationRole,
    dominantSide: assessment.dominantSide,
    dominanceStrength: assessment.dominanceStrength,
    buyingPressureScore: assessment.buyingPressureScore,
    sellingPressureScore: assessment.sellingPressureScore,
    pressureImbalance: assessment.pressureImbalance,
    persistence: assessment.persistence,
    pressureTrend: assessment.pressureTrend,
    absorptionAssessment: assessment.absorptionAssessment,
    exhaustionAssessment: assessment.exhaustionAssessment,
    pricePressureRelationship: assessment.pricePressureRelationship,
    confirmedEligible: assessment.confirmedEligible === true,
    provisional: assessment.provisional === true,
    analyticalEligible:
      assessment.confirmedEligible === true
      && (assessment.dominantSide === "BUYERS_DOMINANT"
        || assessment.dominantSide === "SELLERS_DOMINANT"
        || assessment.dominantSide === "BALANCED"),
    aggressorSideAvailable: false,
    orderBookAvailable: false,
    limitations: [...new Set(limitations)],
  };
}
