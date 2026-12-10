/**
 * Bounded typed A6 Price Displacement evidence for OD / MIF / Charts (Phase 6 Step 6.2).
 */
import type { MifPriceDisplacementAssessment } from "./types.js";
import {
  MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
  MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
  MIF_PRICE_DISPLACEMENT_ENGINE_ID,
  MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
} from "./contracts.js";

export const MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-price-displacement-evidence.v1" as const;
export const MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_VERSION = "1.1.0" as const;

export interface MifTypedPriceDisplacementEvidence {
  contractId: typeof MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_VERSION;
  producerEngineId: typeof MIF_PRICE_DISPLACEMENT_ENGINE_ID | string;
  producerEngineVersion: string;
  producerContractId: typeof MIF_PRICE_DISPLACEMENT_CONTRACT_ID | string;
  producerContractVersion: typeof MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION | string;
  assessmentId: string;
  inputIdentity: string;
  consumedSeriesContentIdentity: string | null;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  observationOpenTimeSec: number | null;
  observationCloseTimeSec: number | null;
  observationRevisionKey: string | null;
  consumerAsOfSec: number | null;
  qualityStatus: string | null;
  displacementKind: string;
  direction: string;
  confirmed: boolean;
  confirmedEligible: boolean;
  provisional: boolean;
  structuralDisplacement: boolean;
  atr: number | null;
  priorAtr: number | null;
  bodyAtr: number | null;
  trueRangeAtr: number | null;
  magnitudeUnit: "body_atr";
  structuralRefId: string | null;
  structuralUsableTimeSec: number | null;
  structuralGraphIdentity: string | null;
  analyticalEligible: boolean;
  limitations: string[];
}

export function buildTypedPriceDisplacementEvidence(
  assessment: MifPriceDisplacementAssessment,
  opts?: {
    observationRevisionKey?: string | null;
    structuralUsableTimeSec?: number | null;
    structuralGraphIdentity?: string | null;
  },
): MifTypedPriceDisplacementEvidence {
  const m = assessment.metrics;
  const direction =
    assessment.displacementKind === "BULLISH_DISPLACEMENT"
      ? "UP"
      : assessment.displacementKind === "BEARISH_DISPLACEMENT"
        ? "DOWN"
        : m?.direction === "UP" || m?.direction === "DOWN"
          ? m.direction
          : "NONE";
  const limitations: string[] = [
    "Displacement — does not claim institutional order flow",
  ];
  if (!assessment.confirmedEligible) limitations.push("CONFIRMED_ELIGIBILITY_WITHHELD");
  if (assessment.provisional) limitations.push("PROVISIONAL_TIP");
  if (!assessment.confirmed) limitations.push("UNCONFIRMED_DISPLACEMENT");
  return {
    contractId: MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_PRICE_DISPLACEMENT_EVIDENCE_CONTRACT_VERSION,
    producerEngineId: assessment.engineId || MIF_PRICE_DISPLACEMENT_ENGINE_ID,
    producerEngineVersion: assessment.engineVersion || MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
    producerContractId: assessment.contractId || MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
    producerContractVersion:
      assessment.contractVersion || MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity ?? null,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    observationOpenTimeSec: m?.openTimeSec ?? null,
    observationCloseTimeSec: m?.closeTimeSec ?? null,
    observationRevisionKey: opts?.observationRevisionKey ?? null,
    consumerAsOfSec: assessment.consumerAsOfSec ?? null,
    qualityStatus: assessment.qualityRef?.status ?? null,
    displacementKind: assessment.displacementKind,
    direction,
    confirmed: assessment.confirmed === true,
    confirmedEligible: assessment.confirmedEligible === true,
    provisional: assessment.provisional === true,
    structuralDisplacement: assessment.structuralDisplacement === true,
    atr: m?.atr ?? null,
    priorAtr: m?.priorAtr ?? null,
    bodyAtr: m?.bodyAtr ?? null,
    trueRangeAtr: m?.trueRangeAtr ?? null,
    magnitudeUnit: "body_atr",
    structuralRefId: m?.structuralBoundaryRefId ?? null,
    structuralUsableTimeSec: opts?.structuralUsableTimeSec ?? null,
    structuralGraphIdentity: opts?.structuralGraphIdentity ?? null,
    analyticalEligible:
      assessment.confirmedEligible === true
      && assessment.confirmed === true
      && (assessment.displacementKind === "BULLISH_DISPLACEMENT"
        || assessment.displacementKind === "BEARISH_DISPLACEMENT"),
    limitations,
  };
}
