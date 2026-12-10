/**
 * Phase 5 Step 5.2 — bounded typed regime evidence for OD/MIF/Charts consumers.
 * Compact dimensional projection; does not transmit raw candle history.
 */
import {
  MIF_MARKET_REGIME_CONTRACT_ID,
  MIF_MARKET_REGIME_CONTRACT_VERSION,
  MIF_MARKET_REGIME_ENGINE_ID,
  MIF_MARKET_REGIME_ENGINE_VERSION,
} from "./contracts.js";
import type { MifMarketRegimeAssessment } from "./types.js";

export const MIF_TYPED_REGIME_EVIDENCE_VERSION = "1.1.0" as const;

export interface MifTypedRegimeEvidence {
  contractVersion: typeof MIF_TYPED_REGIME_EVIDENCE_VERSION;
  contractId: typeof MIF_MARKET_REGIME_CONTRACT_ID;
  engineContractVersion: typeof MIF_MARKET_REGIME_CONTRACT_VERSION;
  engineId: typeof MIF_MARKET_REGIME_ENGINE_ID;
  engineVersion: typeof MIF_MARKET_REGIME_ENGINE_VERSION;
  assessmentId: string;
  inputIdentity: string;
  consumedSeriesIdentity: string | null;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  status: string;
  direction: string;
  structure: string;
  volatility: string;
  compositeLabel: string;
  structureMode: string;
  graphIdentity: string | null;
  consumerAsOfSec: number | null;
  dimensionAvailability: {
    trend: string;
    range: string;
    breakout: string;
    volatility: string;
  };
  breakout: {
    state: string;
    direction: string;
    boundary: number | null;
    atrAnchor: number | null;
    occurrenceIdentity: string | null;
  };
  volatilityEvidence: {
    atr: number | null;
    atrRatio: number | null;
    classification: string;
    baselineSampleCount: number;
    independentlyApplicable: boolean;
  };
  transition: {
    changed: boolean;
    hysteresisHeld: boolean;
    candidateStructure: string | null;
    previousStructure: string | null;
  };
  limitations: string[];
  analyticalRegimeInformationOnly: true;
  doesNotApproveAiReasoning: true;
}

export function buildTypedRegimeEvidence(
  assessment: MifMarketRegimeAssessment | null | undefined,
): MifTypedRegimeEvidence | null {
  if (!assessment) return null;
  const limitations: string[] = [
    "analyticalRegimeInformationOnly",
    "doesNotApproveAiReasoning",
  ];
  if (assessment.structureMode === "STANDALONE") {
    limitations.push("STANDALONE_STRUCTURE_NOT_GRAPH_BACKED");
  }
  if (assessment.structureMode === "NONE") {
    limitations.push("STRUCTURE_MODE_NONE");
  }
  if (!assessment.diagnostics?.graphIdentity && assessment.structureMode === "GRAPH") {
    limitations.push("GRAPH_IDENTITY_ABSENT");
  }
  for (const c of assessment.diagnostics?.coverageLimitations ?? []) {
    limitations.push(c);
  }
  for (const f of assessment.findings ?? []) {
    if (f.severity === "blocking" || f.severity === "warning" || f.severity === "degraded") {
      limitations.push(`${f.code}:${f.message}`);
    }
  }
  if (assessment.dimensionAvailability?.volatility !== "AVAILABLE") {
    limitations.push("VOLATILITY_DIMENSION_WITHHELD");
  }
  if (assessment.structure === "UNKNOWN") {
    limitations.push("STRUCTURE_UNKNOWN");
  }

  return {
    contractVersion: MIF_TYPED_REGIME_EVIDENCE_VERSION,
    contractId: MIF_MARKET_REGIME_CONTRACT_ID,
    engineContractVersion: MIF_MARKET_REGIME_CONTRACT_VERSION,
    engineId: MIF_MARKET_REGIME_ENGINE_ID,
    engineVersion: MIF_MARKET_REGIME_ENGINE_VERSION,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesIdentity: assessment.consumedSeriesIdentity ?? null,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    status: assessment.status,
    direction: assessment.direction,
    structure: assessment.structure,
    volatility: assessment.volatility,
    compositeLabel: assessment.compositeLabel,
    structureMode: assessment.structureMode,
    graphIdentity: assessment.diagnostics?.graphIdentity ?? null,
    consumerAsOfSec: assessment.consumerAsOfSec ?? null,
    dimensionAvailability: {
      trend: assessment.dimensionAvailability?.trend ?? "UNKNOWN",
      range: assessment.dimensionAvailability?.range ?? "UNKNOWN",
      breakout: assessment.dimensionAvailability?.breakout ?? "UNKNOWN",
      volatility: assessment.dimensionAvailability?.volatility ?? "UNKNOWN",
    },
    breakout: {
      state: assessment.breakoutEvidence?.state ?? "NONE",
      direction: assessment.breakoutEvidence?.direction ?? "UNKNOWN",
      boundary: assessment.breakoutEvidence?.boundary ?? null,
      atrAnchor: assessment.breakoutEvidence?.atrAnchor ?? null,
      occurrenceIdentity: assessment.breakoutEvidence?.occurrenceIdentity ?? null,
    },
    volatilityEvidence: {
      atr: assessment.volatilityEvidence?.atr ?? null,
      atrRatio: assessment.volatilityEvidence?.atrRatio ?? null,
      classification: assessment.volatilityEvidence?.classification ?? "UNKNOWN",
      baselineSampleCount: assessment.volatilityEvidence?.baselineSampleCount ?? 0,
      independentlyApplicable: assessment.volatilityEvidence?.independentlyApplicable ?? false,
    },
    transition: {
      changed: assessment.transition?.changed ?? false,
      hysteresisHeld: assessment.transition?.hysteresisHeld ?? false,
      candidateStructure: assessment.transition?.candidateStructure ?? null,
      previousStructure: assessment.transition?.previousStructure ?? null,
    },
    limitations: [...new Set(limitations)],
    analyticalRegimeInformationOnly: true,
    doesNotApproveAiReasoning: true,
  };
}
