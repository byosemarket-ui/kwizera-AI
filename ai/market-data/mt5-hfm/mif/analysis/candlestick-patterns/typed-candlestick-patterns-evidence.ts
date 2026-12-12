/**
 * Bounded typed A8 Candlestick Patterns evidence (Phase 8 Step 8.2 — 1.1.0).
 */
import type { MifCandlestickPatternsAssessment } from "./assess-candlestick-patterns.js";
import {
  MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
  MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
  MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
  MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
} from "./contracts.js";

export const MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-candlestick-patterns-evidence.v1" as const;
export const MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION = "1.1.0" as const;

export type MifTypedCandlestickPatternsPresence =
  | "PRESENT_CONFIRMED"
  | "PRESENT_HISTORICAL"
  | "PRESENT_PROVISIONAL"
  | "NO_MATCH"
  | "WITHHELD"
  | "ABSENT";

export interface MifTypedCandlestickPatternsEvidence {
  contractId: typeof MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION;
  presence: MifTypedCandlestickPatternsPresence;
  producerEngineId: string | null;
  producerEngineVersion: string | null;
  producerContractId: string | null;
  producerContractVersion: string | null;
  ruleVersion: string | null;
  assessmentId: string | null;
  inputIdentity: string | null;
  consumedSeriesContentIdentity: string | null;
  admissionLineageIdentity: string | null;
  providerId: string | null;
  providerSymbol: string | null;
  timeframe: string | null;
  consumerAsOfSec: number | null;
  qualityStatus: string | null;
  status: string | null;
  tipPublicationRole: string | null;
  currentPatternIds: string[];
  historicalPatternIds: string[];
  overlappingPatternIds: string[];
  sourceObservationRevisionKey: string | null;
  lastConfirmedClosedRevisionKey: string | null;
  tipAvailableAtUtcSec: number | null;
  geometryInterpretation: "GEOMETRY_ONLY";
  confirmedEligible: boolean;
  provisional: boolean;
  analyticalEligible: boolean;
  withholdingReasons: string[];
  limitations: string[];
}

export function buildTypedCandlestickPatternsEvidence(
  assessment: MifCandlestickPatternsAssessment | null | undefined,
): MifTypedCandlestickPatternsEvidence {
  if (!assessment) {
    return {
      contractId: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID,
      contractVersion: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION,
      presence: "ABSENT",
      producerEngineId: null,
      producerEngineVersion: null,
      producerContractId: null,
      producerContractVersion: null,
      ruleVersion: null,
      assessmentId: null,
      inputIdentity: null,
      consumedSeriesContentIdentity: null,
      admissionLineageIdentity: null,
      providerId: null,
      providerSymbol: null,
      timeframe: null,
      consumerAsOfSec: null,
      qualityStatus: null,
      status: null,
      tipPublicationRole: null,
      currentPatternIds: [],
      historicalPatternIds: [],
      overlappingPatternIds: [],
      sourceObservationRevisionKey: null,
      lastConfirmedClosedRevisionKey: null,
      tipAvailableAtUtcSec: null,
      geometryInterpretation: "GEOMETRY_ONLY",
      confirmedEligible: false,
      provisional: false,
      analyticalEligible: false,
      withholdingReasons: ["assessment_absent"],
      limitations: ["Candlestick geometry — not a trade signal"],
    };
  }

  let presence: MifTypedCandlestickPatternsPresence;
  if (assessment.tipPublicationRole === "WITHHELD" || assessment.status === "DEGRADED" || assessment.status === "BLOCKED") {
    presence = "WITHHELD";
  } else if (assessment.tipPublicationRole === "CURRENT_PROVISIONAL" || assessment.provisional) {
    presence = "PRESENT_PROVISIONAL";
  } else if (assessment.currentPatternIds.length > 0 && assessment.confirmedEligible) {
    presence = "PRESENT_CONFIRMED";
  } else if (assessment.currentPatternIds.length > 0) {
    presence = "PRESENT_PROVISIONAL";
  } else if (assessment.historicalPatternIds.length > 0) {
    presence = "PRESENT_HISTORICAL";
  } else if (assessment.status === "NO_MATCH") {
    presence = "NO_MATCH";
  } else {
    presence = "WITHHELD";
  }

  const analyticalEligible =
    presence === "PRESENT_CONFIRMED"
    || presence === "PRESENT_HISTORICAL"
    || presence === "PRESENT_PROVISIONAL"
    || presence === "NO_MATCH";

  return {
    contractId: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION,
    presence,
    producerEngineId: assessment.engineId || MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
    producerEngineVersion: assessment.engineVersion || MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
    producerContractId: assessment.contractId || MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
    producerContractVersion: assessment.contractVersion || MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
    ruleVersion: assessment.ruleVersion,
    assessmentId: assessment.assessmentId,
    inputIdentity: assessment.inputIdentity,
    consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity,
    admissionLineageIdentity: assessment.admissionLineageIdentity,
    providerId: assessment.providerId,
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    consumerAsOfSec: assessment.consumerAsOfSec,
    qualityStatus: assessment.qualityRef.status,
    status: assessment.status,
    tipPublicationRole: assessment.tipPublicationRole,
    currentPatternIds: [...assessment.currentPatternIds],
    historicalPatternIds: [...assessment.historicalPatternIds],
    overlappingPatternIds: [...assessment.overlappingPatternIds],
    sourceObservationRevisionKey: assessment.sourceObservationRevisionKey,
    lastConfirmedClosedRevisionKey: assessment.lastConfirmedClosedRevisionKey,
    tipAvailableAtUtcSec: assessment.tipAvailableAtUtcSec,
    geometryInterpretation: "GEOMETRY_ONLY",
    confirmedEligible: assessment.confirmedEligible,
    provisional: assessment.provisional,
    analyticalEligible,
    withholdingReasons: [...assessment.withholdingReasons],
    limitations: [...assessment.limitations],
  };
}
