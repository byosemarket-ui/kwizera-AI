/**
 * Bounded typed A5 Momentum evidence for OD / MIF / Charts consumers (Phase 6 Step 6.2).
 */
import type { MifMomentumAssessment } from "./types.js";
import {
  MIF_MOMENTUM_CONTRACT_ID,
  MIF_MOMENTUM_CONTRACT_VERSION,
  MIF_MOMENTUM_ENGINE_ID,
  MIF_MOMENTUM_ENGINE_VERSION,
} from "./contracts.js";

export const MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-momentum-evidence.v1" as const;
export const MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_VERSION = "1.1.0" as const;

export interface MifTypedMomentumEvidence {
  contractId: typeof MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_VERSION;
  producerEngineId: typeof MIF_MOMENTUM_ENGINE_ID | string;
  producerEngineVersion: string;
  producerContractId: typeof MIF_MOMENTUM_CONTRACT_ID | string;
  producerContractVersion: typeof MIF_MOMENTUM_CONTRACT_VERSION | string;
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
  direction: string;
  phase: string;
  conflictingIndicators: boolean;
  confirmedEligible: boolean;
  roc: number | null;
  priorRoc: number | null;
  rsi: number | null;
  rocMethod: "percent_change";
  rsiMethod: "Wilder";
  coverageClosedCount: number | null;
  analyticalEligible: boolean;
  limitations: string[];
}

export function buildTypedMomentumEvidence(
  assessment: MifMomentumAssessment,
  opts?: { observationRevisionKey?: string | null; coverageClosedCount?: number | null },
): MifTypedMomentumEvidence {
  const roc = assessment.indicators.find((i) => i.indicatorId === "ROC");
  const rsi = assessment.indicators.find((i) => i.indicatorId === "RSI");
  const limitations: string[] = [
    "Analytical momentum only — not a win probability",
    assessment.strengthScoreDefinition,
  ];
  if (!assessment.confirmedEligible) {
    limitations.push("CONFIRMED_ELIGIBILITY_WITHHELD");
  }
  if (assessment.conflictingIndicators) {
    limitations.push("CONFLICTING_ROC_RSI");
  }
  return {
    contractId: MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_MOMENTUM_EVIDENCE_CONTRACT_VERSION,
    producerEngineId: assessment.engineId || MIF_MOMENTUM_ENGINE_ID,
    producerEngineVersion: assessment.engineVersion || MIF_MOMENTUM_ENGINE_VERSION,
    producerContractId: assessment.contractId || MIF_MOMENTUM_CONTRACT_ID,
    producerContractVersion: assessment.contractVersion || MIF_MOMENTUM_CONTRACT_VERSION,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity ?? null,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    observationOpenTimeSec: assessment.sourceTipOpenTimeSec,
    observationCloseTimeSec: assessment.sourceTipCloseTimeSec,
    observationRevisionKey: opts?.observationRevisionKey ?? null,
    consumerAsOfSec: assessment.consumerAsOfSec ?? null,
    qualityStatus: assessment.qualityRef?.status ?? null,
    direction: assessment.direction,
    phase: assessment.phase,
    conflictingIndicators: assessment.conflictingIndicators === true,
    confirmedEligible: assessment.confirmedEligible === true,
    roc: roc?.value ?? null,
    priorRoc: assessment.priorRoc ?? null,
    rsi: rsi?.value ?? null,
    rocMethod: "percent_change",
    rsiMethod: "Wilder",
    coverageClosedCount: opts?.coverageClosedCount ?? null,
    analyticalEligible: assessment.confirmedEligible === true && assessment.phase === "EXPANDING",
    limitations,
  };
}
