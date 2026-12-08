/**
 * Phase 5D.6 — Market Structure Assessment types (HFM_MT5).
 * Wraps forex-structure swings/events without look-ahead or fabrication.
 * P2 MS-001: additive confirmedAtIndex + causal event metadata.
 * MS-008: additive swing evidence / classification provenance fields.
 */
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifProviderId, MifSafetyFlags } from "../../canonical/types.js";
import type {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
} from "./contracts.js";
import type { MifMarketStructureSwingGraph } from "./swing-graph.js";

export type MifMarketStructureStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA";

export type MifStructureBias =
  | "BULLISH"
  | "BEARISH"
  | "RANGING"
  | "TRANSITION"
  | "UNKNOWN";

export interface MifStructureSwingRef {
  swingId: string;
  kind: "HIGH" | "LOW";
  status: "CONFIRMED" | "PROVISIONAL" | "UNCONFIRMED";
  price: number;
  openTimeSec: number;
  /** Pivot index in the adapted structure candle array. */
  candleIndex: number;
  /**
   * Index at which the swing became knowable (pivotIndex + swingRight when CONFIRMED).
   * Null when provisional / unconfirmed.
   */
  confirmedAtIndex: number | null;
  /** openTimeSec of the confirming candle; null when not confirmed. */
  confirmedAtOpenTimeSec: number | null;
  classification: "HH" | "HL" | "LH" | "LL" | "EQUAL_HIGH" | "EQUAL_LOW" | null;
  priorSwingId: string | null;
  /**
   * MS-008 — verbatim fractal evidence from StructureSwing.evidence.
   * Absent on pre-MS-008 serialized assessments (backward compatible).
   */
  evidence?: readonly string[];
  /**
   * MS-008 — verbatim SwingClassification.evidence when classification exists.
   * Null when classification is null. Absent on pre-MS-008 assessments.
   */
  classificationEvidence?: readonly string[] | null;
  /**
   * MS-008 — prior same-kind confirmed swing price from classification.
   * Null when no valid prior classification relationship.
   */
  priorPrice?: number | null;
  /**
   * P02-F004 — additive availability (does not redefine pivot/confirmation open fields).
   * comparableEventTime: pivot open (broker/comparable domain of the series).
   * confirmationCloseTime: exclusive close of confirming candle when known.
   * evidenceUsableTime: earliest defensible usable time (latest of dependency closes).
   * availabilityStatus: KNOWN | UNKNOWN.
   */
  comparableEventTime?: number | null;
  confirmationCloseTime?: number | null;
  availableTime?: number | null;
  evidenceUsableTime?: number | null;
  timebaseAuthority?: string | null;
  sourceRevision?: string | null;
  availabilityStatus?: "KNOWN" | "UNKNOWN" | null;
  availabilityReasonCodes?: readonly string[] | null;
}

export interface MifStructureEventRef {
  eventId: string;
  eventKey: string;
  type: "BOS" | "CHOCH";
  direction: "BULLISH" | "BEARISH";
  status: "CONFIRMED" | "CANDIDATE";
  priceLevel: number;
  priorLevelSwingId: string | null;
  breakOpenTimeSec: number;
  breakCandleIndex: number;
  /** Causal trend used at the event boundary. */
  trendStateAtEvent: "BULLISH" | "BEARISH" | "RANGE" | "UNKNOWN" | null;
  /** Pivot index of the level swing. */
  levelSwingPivotIndex: number | null;
  /** Confirmation index of the level swing. */
  levelSwingConfirmedAtIndex: number | null;
  /** Causal rule identity. */
  causalRuleId: typeof MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID | string | null;
  /** P02-F004 additive availability (legacy breakOpenTimeSec meaning preserved). */
  comparableEventTime?: number | null;
  confirmationCloseTime?: number | null;
  availableTime?: number | null;
  evidenceUsableTime?: number | null;
  timebaseAuthority?: string | null;
  sourceRevision?: string | null;
  availabilityStatus?: "KNOWN" | "UNKNOWN" | null;
  availabilityReasonCodes?: readonly string[] | null;
}

export interface MifMarketStructureAssessment extends MifSafetyFlags {
  contractId: typeof MIF_MARKET_STRUCTURE_CONTRACT_ID;
  contractVersion: typeof MIF_MARKET_STRUCTURE_CONTRACT_VERSION;
  scope: "phase5d6-market-structure";
  assessmentId: string;
  inputIdentity: string;
  providerId: MifProviderId;
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policyId: string;
  policyVersion: string;
  engineId: string;
  engineVersion: string;
  assessmentTimestamp: string;
  status: MifMarketStructureStatus;
  bias: MifStructureBias;
  /** HFM causal rule id when causal analysis ran; null on empty/gate paths. */
  causalRuleId: typeof MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID | string | null;
  confirmedSwingCount: number;
  provisionalSwingCount: number;
  swings: readonly MifStructureSwingRef[];
  events: readonly MifStructureEventRef[];
  /**
   * MS-002 — full internal uncapped swing graph for S/R and Liquidity reuse.
   * Null on gate/empty paths. Does not replace published `swings` (maxSwings retention).
   * Absent on pre-MS-002 serialized assessments (backward compatible).
   */
  canonicalSwingGraph?: MifMarketStructureSwingGraph | null;
  /** Primary structure reference for detectors (latest confirmed swing). */
  primaryRef: {
    refId: string;
    refType: "SWING_HIGH" | "SWING_LOW";
    refSide: "BUY_SIDE" | "SELL_SIDE";
    price: number;
    confirmed: true;
    openTimeSec: number;
  } | null;
  qualityRef: {
    sourceKind: "step1-data-integrity" | "step3-unified-quality" | null;
    status: string;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
  diagnosticsSummary: string;
  /**
   * MS-008 — diagnostic-only provenance inconsistency codes.
   * Does not change assessment status or quality gates.
   * Absent/empty on clean or pre-MS-008 assessments.
   */
  provenanceDiagnostics?: readonly string[];
  doesNotApproveAiReasoning: true;
  analyticalStructureInformationOnly: true;
}
