/**
 * Bounded typed A8 Candlestick Patterns evidence (Phase 8 Step 8.2 — 1.2.2).
 * Rejects unsupported producer metadata — never fills with defaults.
 */
import { RULE_VERSION } from "../../../../../forex-patterns/index.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type {
  MifCandlestickGeometryMeasurements,
  MifCandlestickPatternsAssessment,
  MifCandlestickPublicationRole,
} from "./assess-candlestick-patterns.js";
import {
  MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
  MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
  MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
  MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
} from "./contracts.js";

export const MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID =
  "kwizera.mif.typed-candlestick-patterns-evidence.v1" as const;
export const MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION = "1.2.2" as const;

export type MifTypedCandlestickPatternsPresence =
  | "PRESENT_CONFIRMED"
  | "PRESENT_HISTORICAL"
  | "PRESENT_PROVISIONAL"
  | "NO_MATCH"
  | "WITHHELD"
  | "ABSENT";

export interface MifTypedCandlestickPatternEvent {
  patternId: string;
  patternName: string;
  geometryDirection: "BULLISH" | "BEARISH" | "NEUTRAL";
  publicationRole: MifCandlestickPublicationRole;
  logicalOccurrenceIdentity: string;
  patternEventIdentity: string;
  /** Ordered exact dependency revision keys (one per required candle). */
  dependencyRevisionKeys: string[];
  candleTimes: number[];
  /** Comparable occurrence start (first required dependency). */
  occurrenceOpenUtcSec: number | null;
  /** Comparable occurrence end when closure authority is established; else null. */
  occurrenceCloseUtcSec: number | null;
  /** True only when every dependency establishes revision availability. */
  availabilityComplete: boolean;
  maxDependencyAvailableAtUtcSec: number | null;
  /** One numerical geometry record per dependency revision (ordered). */
  dependencyGeometries: MifCandlestickGeometryMeasurements[];
  /** Ending-candle geometry (also last of dependencyGeometries when complete). */
  geometry: MifCandlestickGeometryMeasurements | null;
  formationHint: string | null;
}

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
  patternEvents: MifTypedCandlestickPatternEvent[];
  sourceObservationRevisionKey: string | null;
  lastConfirmedClosedRevisionKey: string | null;
  tipAvailableAtUtcSec: number | null;
  currentFresh: boolean | null;
  geometryInterpretation: "GEOMETRY_ONLY";
  confirmedEligible: boolean;
  provisional: boolean;
  analyticalEligible: boolean;
  currentEligible: boolean;
  withholdingReasons: string[];
  limitations: string[];
  unsupportedProducer: boolean;
}

function supportedProducer(a: MifCandlestickPatternsAssessment): boolean {
  return a.providerId === MIF_PROVIDER_ID
    && a.engineId === MIF_CANDLESTICK_PATTERNS_ENGINE_ID
    && a.engineVersion === MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION
    && a.contractId === MIF_CANDLESTICK_PATTERNS_CONTRACT_ID
    && a.contractVersion === MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION
    && a.ruleVersion === RULE_VERSION;
}

function absent(
  extras?: Partial<MifTypedCandlestickPatternsEvidence>,
): MifTypedCandlestickPatternsEvidence {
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
    patternEvents: [],
    sourceObservationRevisionKey: null,
    lastConfirmedClosedRevisionKey: null,
    tipAvailableAtUtcSec: null,
    currentFresh: null,
    geometryInterpretation: "GEOMETRY_ONLY",
    confirmedEligible: false,
    provisional: false,
    analyticalEligible: false,
    currentEligible: false,
    withholdingReasons: ["assessment_absent"],
    limitations: ["Candlestick geometry — not a trade signal"],
    unsupportedProducer: false,
    ...extras,
  };
}

export function buildTypedCandlestickPatternsEvidence(
  assessment: MifCandlestickPatternsAssessment | null | undefined,
): MifTypedCandlestickPatternsEvidence {
  if (!assessment) return absent();

  if (!supportedProducer(assessment)) {
    return absent({
      presence: "WITHHELD",
      assessmentId: assessment.assessmentId ?? null,
      inputIdentity: assessment.inputIdentity ?? null,
      producerEngineId: assessment.engineId ?? null,
      producerEngineVersion: assessment.engineVersion ?? null,
      producerContractId: assessment.contractId ?? null,
      producerContractVersion: assessment.contractVersion ?? null,
      ruleVersion: assessment.ruleVersion ?? null,
      providerId: assessment.providerId ?? null,
      providerSymbol: assessment.providerSymbol ?? null,
      timeframe: assessment.timeframe ?? null,
      withholdingReasons: ["UNSUPPORTED_PRODUCER_METADATA"],
      limitations: [
        "Candlestick geometry — not a trade signal",
        `UNSUPPORTED_PRODUCER_METADATA: provider=${assessment.providerId ?? "null"} `
          + `engine=${assessment.engineId ?? "null"}@${assessment.engineVersion ?? "null"} `
          + `contract=${assessment.contractId ?? "null"}@${assessment.contractVersion ?? "null"} `
          + `rule=${assessment.ruleVersion ?? "null"} expectedRule=${RULE_VERSION}`,
      ],
      unsupportedProducer: true,
    });
  }

  let presence: MifTypedCandlestickPatternsPresence;
  if (
    assessment.tipPublicationRole === "WITHHELD"
    || assessment.status === "DEGRADED"
    || assessment.status === "BLOCKED"
    || assessment.currentFresh === false
  ) {
    presence = assessment.historicalPatternIds.length > 0
      ? "PRESENT_HISTORICAL"
      : "WITHHELD";
    // When current is withheld but historical exists, prefer HISTORICAL presence for analytical use.
    if (assessment.tipPublicationRole === "WITHHELD" && assessment.historicalPatternIds.length > 0) {
      presence = "PRESENT_HISTORICAL";
    }
  } else if (assessment.tipPublicationRole === "CURRENT_PROVISIONAL" || assessment.provisional) {
    presence = "PRESENT_PROVISIONAL";
  } else if (assessment.currentPatternIds.length > 0 && assessment.confirmedEligible) {
    presence = "PRESENT_CONFIRMED";
  } else if (assessment.currentPatternIds.length > 0) {
    presence = "PRESENT_PROVISIONAL";
  } else if (assessment.historicalPatternIds.length > 0) {
    presence = "PRESENT_HISTORICAL";
  } else if (assessment.status === "NO_MATCH" || assessment.tipPublicationRole === "NO_MATCH") {
    presence = "NO_MATCH";
  } else {
    presence = "WITHHELD";
  }

  const analyticalEligible =
    presence === "PRESENT_CONFIRMED"
    || presence === "PRESENT_HISTORICAL"
    || presence === "PRESENT_PROVISIONAL"
    || presence === "NO_MATCH";

  const currentEligible =
    assessment.confirmedEligible === true
    && assessment.currentFresh === true
    && (presence === "PRESENT_CONFIRMED" || presence === "PRESENT_PROVISIONAL");

  const patternEvents: MifTypedCandlestickPatternEvent[] = (assessment.detections ?? []).map((d) => ({
    patternId: d.patternId,
    patternName: d.patternName,
    geometryDirection: d.geometryDirection,
    publicationRole: d.publicationRole,
    logicalOccurrenceIdentity: d.logicalOccurrenceIdentity,
    patternEventIdentity: d.patternEventIdentity,
    dependencyRevisionKeys: [...d.dependencyRevisionKeys],
    candleTimes: [...d.candleTimes],
    occurrenceOpenUtcSec: d.occurrenceOpenUtcSec,
    occurrenceCloseUtcSec: d.occurrenceCloseUtcSec,
    availabilityComplete: d.availabilityComplete === true,
    maxDependencyAvailableAtUtcSec: d.availabilityComplete === true
      ? d.maxDependencyAvailableAtUtcSec
      : null,
    dependencyGeometries: (d.dependencyGeometries ?? []).map((g) => ({ ...g })),
    geometry: d.geometry,
    formationHint: d.publicationRole === "CURRENT_PROVISIONAL" ? "FORMING_OR_CANDIDATE" : null,
  }));

  return {
    contractId: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION,
    presence,
    producerEngineId: assessment.engineId,
    producerEngineVersion: assessment.engineVersion,
    producerContractId: assessment.contractId,
    producerContractVersion: assessment.contractVersion,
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
    patternEvents,
    sourceObservationRevisionKey: assessment.sourceObservationRevisionKey,
    lastConfirmedClosedRevisionKey: assessment.lastConfirmedClosedRevisionKey,
    tipAvailableAtUtcSec: assessment.tipAvailableAtUtcSec,
    currentFresh: assessment.currentFresh ?? null,
    geometryInterpretation: "GEOMETRY_ONLY",
    confirmedEligible: assessment.confirmedEligible,
    provisional: assessment.provisional,
    analyticalEligible,
    currentEligible,
    withholdingReasons: [...assessment.withholdingReasons],
    limitations: [...assessment.limitations],
    unsupportedProducer: false,
  };
}
