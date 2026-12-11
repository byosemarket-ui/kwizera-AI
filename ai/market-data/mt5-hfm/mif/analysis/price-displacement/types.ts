import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifProviderId, MifSafetyFlags } from "../../canonical/types.js";
import type {
  MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
  MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
} from "./contracts.js";

/**
 * Assessment-level status (data/quality gate).
 * Distinct from displacementKind (analytical conclusion).
 */
export type MifPriceDisplacementStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA"
  | "PROVISIONAL";

/**
 * Explicit displacement conclusion.
 * FORMING is provisional and must never be treated as confirmed.
 */
export type MifPriceDisplacementKind =
  | "BULLISH_DISPLACEMENT"
  | "BEARISH_DISPLACEMENT"
  | "NO_DISPLACEMENT"
  | "FORMING"
  | "INSUFFICIENT_DATA"
  | "BLOCKED_BY_QUALITY"
  | "INVALID";

export type MifDisplacementDirection = "UP" | "DOWN" | "NONE" | "UNKNOWN";

export interface MifPriceDisplacementPolicy {
  policyId: string;
  policyVersion: string;
  atrMethodId: string;
  atrPeriod: number;
  minClosedCandles: number;
  minBodyAtr: number;
  minTrueRangeAtr: number;
  minCloseLocation: number;
  structuralBreakBufferAtr: number;
  /** Documented rationale strings for auditability. */
  thresholdRationale: {
    minBodyAtr: string;
    minTrueRangeAtr: string;
    minCloseLocation: string;
    structuralBreakBufferAtr: string;
  };
}

export interface MifPriceDisplacementMetrics {
  openTimeSec: number;
  closeTimeSec: number;
  candleState: "CLOSED" | "FORMING" | "UNKNOWN";
  open: number;
  high: number;
  low: number;
  close: number;
  body: number;
  /** Signed body (close - open). Additive 1.1.0. */
  signedBody?: number;
  trueRange: number;
  /** Current tip-inclusive ATR (includes TR[tip]). */
  atr: number | null;
  /** Causal prior ATR excluding TR[tip]; null when unavailable. */
  priorAtr?: number | null;
  bodyAtr: number | null;
  trueRangeAtr: number | null;
  /** Body / prior ATR when prior ATR available. */
  bodyPriorAtr?: number | null;
  /** TR / prior ATR when prior ATR available. */
  trueRangePriorAtr?: number | null;
  /** Explicit prior-baseline method id. */
  atrBaselineMethod?: string | null;
  /** Close location in [0,1]; null if range is zero. */
  closeLocation: number | null;
  direction: MifDisplacementDirection;
  /** Tip candle meets body+TR+close-location magnitude gates (not structural alone). */
  strongCandle: boolean;
  /** Close beyond a validated structural boundary by buffer (requires structure ref). */
  structuralBreak: boolean;
  structuralBoundaryPrice: number | null;
  structuralBoundarySide: "SUPPORT" | "RESISTANCE" | "UNKNOWN" | null;
  structuralBoundaryRefId: string | null;
  lookbackBars: number;
  atrPeriod: number;
  atrMethodId: string;
}

export interface MifPriceDisplacementAssessment extends MifSafetyFlags {
  contractId: typeof MIF_PRICE_DISPLACEMENT_CONTRACT_ID;
  contractVersion: typeof MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION;
  scope: "phase5d7-price-displacement";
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
  status: MifPriceDisplacementStatus;
  displacementKind: MifPriceDisplacementKind;
  /** True only for CLOSED tip with confirmed BULLISH/BEARISH displacement. */
  confirmed: boolean;
  /**
   * True when quality allow-list + series bind permit confirmed analytical eligibility.
   * Descriptive DEGRADED calculations may still populate metrics with confirmed=false.
   */
  confirmedEligible: boolean;
  /** True when tip is FORMING — observations are provisional. */
  provisional: boolean;
  /**
   * Genuine structural displacement = strongCandle AND structuralBreak.
   * A large candle alone never implies structural breakout.
   */
  structuralDisplacement: boolean;
  metrics: MifPriceDisplacementMetrics | null;
  /** Exact tip observation revision key (never tipOpen alias alone). */
  sourceObservationRevisionKey?: string | null;
  consumedSeriesContentIdentity?: string | null;
  admissionLineageIdentity?: string | null;
  consumerAsOfSec?: number | null;
  withholdingReasons?: readonly string[];
  qualityRef: {
    sourceKind: string | null;
    status: string;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
  calculationParameters: {
    atrPeriod: number;
    atrMethodId: string;
    minBodyAtr: number;
    minTrueRangeAtr: number;
    minCloseLocation: number;
    structuralBreakBufferAtr: number;
  };
  diagnosticsSummary: string;
  doesNotApproveAiReasoning: true;
  analyticalDisplacementInformationOnly: true;
  /** Explicit: candle OHLC alone cannot prove institutional order flow. */
  doesNotClaimInstitutionalOrderFlow: true;
}
