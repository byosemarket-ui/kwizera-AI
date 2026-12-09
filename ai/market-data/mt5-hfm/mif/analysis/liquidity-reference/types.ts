import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifProviderId, MifSafetyFlags } from "../../canonical/types.js";
import type {
  MifCanonicalGraphRef,
  MifStructureDerivationMode,
} from "../market-structure/swing-graph.js";
import type {
  MIF_LIQUIDITY_REFERENCE_CONTRACT_ID,
  MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION,
} from "./contracts.js";

export type MifLiquidityReferenceStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA";

export type MifLiquidityRefType =
  | "SWING_HIGH"
  | "SWING_LOW"
  | "EQUAL_HIGH"
  | "EQUAL_LOW"
  | "CLUSTER";

export type MifLiquidityLifecycle =
  | "ACTIVE"
  | "SWEPT"
  | "RECLAIMED"
  | "ACCEPTED_THROUGH"
  | "STALE"
  | "INVALID"
  | "UNKNOWN";

/** Side-specific excursion (P04-F006). Legacy BEYOND may appear only as descriptive. */
export type MifLiquidityExcursion =
  | "NONE"
  | "TOUCH"
  | "BEYOND_HIGH"
  | "BEYOND_LOW"
  | "BEYOND";

export type MifLiquidityReclaim = "YES" | "NO" | "UNKNOWN";
export type MifLiquidityCloseState = "CLOSED" | "FORMING" | "UNKNOWN";
export type MifLiquidityAvailabilityStatus = "KNOWN" | "UNKNOWN";
export type MifLiquidityConfirmationStatus = "CONFIRMED" | "PROVISIONAL" | "UNKNOWN";

export interface MifLiquidityTipObservation {
  /** Side-specific preferred; legacy BEYOND retained only for descriptive compat. */
  excursion: MifLiquidityExcursion;
  reclaim: MifLiquidityReclaim;
  accepted: boolean;
  closeState: MifLiquidityCloseState;
  againstReferenceId: string | null;
  /** Additive Phase 4 confirmation — FORMING never CONFIRMED. */
  confirmationStatus?: MifLiquidityConfirmationStatus;
  provisional?: boolean;
}

export interface MifLiquiditySweepEvent {
  eventId: string;
  referenceId: string;
  /** Exact reference revision when known (not merely descriptive referenceId). */
  referenceRevisionKey: string | null;
  refSide: "BUY_SIDE" | "SELL_SIDE";
  refType: MifLiquidityRefType;
  price: number;
  observationOpenTimeSec: number;
  observationCloseTimeSec: number | null;
  observationRevisionKey: string | null;
  /** Observation revision availability — distinct from reference availability. */
  observationAvailabilityStatus: MifLiquidityAvailabilityStatus;
  excursion: MifLiquidityExcursion;
  reclaim: MifLiquidityReclaim;
  accepted: boolean;
  closeState: MifLiquidityCloseState;
  confirmationStatus: MifLiquidityConfirmationStatus;
  provisional: boolean;
  /** Earliest usable time of the binding reference. */
  referenceUsableTimeSec: number | null;
  referenceAvailabilityStatus: MifLiquidityAvailabilityStatus;
  /** Bars from supporting swing to tip (reference age). */
  referenceFreshnessBars: number;
  /** Bars from interaction observation to tip (event age). */
  eventFreshnessBars: number;
  /** Event usable time = max(reference usable, observation closure/availability). */
  eventUsableTimeSec: number | null;
  temporalOrder: "BEFORE_SWEEP" | "UNKNOWN" | "INVALID";
  /**
   * True when observation has complete causal deps for historical confirmation
   * (may be accepted-through; not the same as current B7 analyticalEligible).
   */
  causallyConfirmed: boolean;
  analyticalEligible: boolean;
  withholdingReasons: readonly string[];
}

export interface MifLiquidityReference {
  referenceId: string;
  refType: MifLiquidityRefType;
  refSide: "BUY_SIDE" | "SELL_SIDE";
  price: number;
  sourceSwingIds: readonly string[];
  confirmed: boolean;
  lifecycle: MifLiquidityLifecycle;
  /** Pivot open — occurrence time only; not usable-time substitute. */
  detectionOpenTimeSec: number;
  freshnessBars: number;
  /** Descriptive only — never claims resting stop orders. */
  notes: string;
  /** Additive Phase 4 formation / availability. */
  confirmationOpenTimeSec?: number | null;
  confirmationCloseTimeSec?: number | null;
  earliestUsableTimeSec?: number | null;
  availabilityStatus?: MifLiquidityAvailabilityStatus | null;
  lifecycleCoverageComplete?: boolean | null;
  provisionalLifecycle?: MifLiquidityLifecycle | null;
  sourceRevisionKey?: string | null;
}

export interface MifLiquidityReferenceAssessment extends MifSafetyFlags {
  contractId: typeof MIF_LIQUIDITY_REFERENCE_CONTRACT_ID;
  contractVersion: typeof MIF_LIQUIDITY_REFERENCE_CONTRACT_VERSION;
  scope: "phase5d6-liquidity-reference";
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
  status: MifLiquidityReferenceStatus;
  references: readonly MifLiquidityReference[];
  /** Descriptive ranking primary — may differ from event-bearing refs. */
  primaryReference: MifLiquidityReference | null;
  /** Tip observation against descriptive primary (may be NONE while sweepEvents present). */
  tipObservation: MifLiquidityTipObservation | null;
  /** Independent causal interaction events (P04-F001 / F006). */
  sweepEvents?: readonly MifLiquiditySweepEvent[];
  /** Confirmed eligible events only. */
  eligibleSweepEvents?: readonly MifLiquiditySweepEvent[];
  consumerAsOfSec?: number | null;
  historicalCoverageComplete?: boolean | null;
  coverageLimitations?: readonly string[];
  /** Identity of the exact admitted consumed closed series (distinct from inputIdentity). */
  consumedSeriesIdentity?: string | null;
  /** MS-002 — how swing inputs were obtained. Null on fail-closed empty paths. */
  derivationMode: MifStructureDerivationMode | null;
  /** MS-002 — provenance when derivationMode=CANONICAL_GRAPH. */
  canonicalGraphRef: MifCanonicalGraphRef | null;
  qualityRef: {
    sourceKind: string | null;
    status: string;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
  diagnosticsSummary: string;
  doesNotApproveAiReasoning: true;
  analyticalLiquidityInformationOnly: true;
  /** Explicit: does not claim institutional resting liquidity. */
  doesNotClaimRestingOrders: true;
}
