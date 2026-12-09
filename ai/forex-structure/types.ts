/**
 * Deterministic market structure engine — Phase 38D.
 * Rule-based swings / BOS / CHoCH / zones. No LLM. Not a trade signal.
 */

export const STRUCTURE_SCHEMA_VERSION = "forex-market-structure-v1" as const;

export type StructureProviderId = "BINANCE" | "FXCM" | "FOREXCONNECT";
export type SwingKind = "HIGH" | "LOW";
export type SwingStatus = "PROVISIONAL" | "CONFIRMED";
export type ClassificationLabel = "HH" | "HL" | "LH" | "LL" | "EQUAL_HIGH" | "EQUAL_LOW";
export type TrendState = "BULLISH" | "BEARISH" | "RANGE" | "UNKNOWN";
export type StructureEventType = "BOS" | "CHOCH";
export type StructureEventDirection = "BULLISH" | "BEARISH";
export type StructureEventStatus = "CANDIDATE" | "CONFIRMED";
export type ZoneKind = "SUPPORT" | "RESISTANCE" | "PIVOT";
/** UNKNOWN = incomplete lifecycle coverage / unavailable authority (HFM causal zones). */
export type ZoneStatus = "ACTIVE" | "BROKEN" | "STALE" | "UNKNOWN";

/** Raw OHLC candle — same shape as PatternCandle (provider-agnostic). */
export interface StructureCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Prefer isClosed; closed is accepted as alias. */
  isClosed?: boolean;
  closed?: boolean;
  /**
   * Additive HFM observation lineage — optional; absent on legacy / non-HFM callers.
   * Required for causal post-formation eligibility when zone usable time is KNOWN.
   */
  closeTimeSec?: number | null;
  availableAt?: string | number | null;
  availableAtUtcSec?: number | null;
  sourceRevision?: string | null;
  sourceInputIndex?: number | null;
  timebase?: string | null;
  timestampNormalizationStatus?: string | null;
  brokerUtcOffsetSec?: number | null;
  openTimeUtc?: number | null;
  /** Explicit gap / missing-interval marker for coverage (causal). */
  observationGapAfter?: boolean;
  /**
   * D1/W1 (or similar) interval jump where session calendars are unavailable.
   * Does not invent an observation gap for contact counting, but prevents
   * claiming proven-complete lifecycle coverage.
   */
  coverageContinuityUnverifiedAfter?: boolean;
  /**
   * Optional precomputed comparable-close authority from HFM adapter
   * (AUTHORITATIVE_CLOSE | NOMINAL_DURATION_ESTIMATE | UNAVAILABLE).
   */
  comparableCloseKind?: string | null;
  comparableCloseSec?: number | null;
}

export interface StructureRuleParams {
  swingLeft: number;
  /** Confirmation window — swing at i confirmed only when candles i+1..i+right have CLOSED. */
  swingRight: number;
  /** Relative to price scale for equal high/low ties. */
  equalHighLowEpsilonRel: number;
  /** Break requires close beyond level by this relative buffer (0 = exact). */
  bosBufferRel: number;
  /** When true, wick-only beyond level → CANDIDATE; close beyond → CONFIRMED. */
  requireCloseBeyond: boolean;
  /** Relative tolerance of mid price for grouping swings into zones. */
  zoneToleranceRel: number;
  maxSwings: number;
  maxEvents: number;
  maxZones: number;
  scanBars: number;
  /** Zone unused/broken → STALE after this many bars from last touch. */
  staleZoneBars: number;
  minConfirmedSwingsForTrend: number;
}

export interface StructureDetectionInput {
  provider: StructureProviderId;
  environment?: string | null;
  symbol: string;
  timeframe: string;
  candles: StructureCandle[];
  /** If true, last forming candle may yield PROVISIONAL swings / CANDIDATE events. */
  includeForming?: boolean;
  params?: Partial<StructureRuleParams>;
  priceBasis?: string | null;
}

export interface StructureValidationInfo {
  ok: boolean;
  skippedInvalid: number;
  skippedDuplicates: number;
  warnings: string[];
  insufficientHistory: boolean;
}

export interface StructureSwing {
  id: string;
  kind: SwingKind;
  price: number;
  time: number;
  /** Pivot index — where the swing HIGH/LOW printed (0-based structure array). */
  index: number;
  status: SwingStatus;
  /**
   * First structure-array index at which the swing became knowable.
   * Set only when status=CONFIRMED: pivotIndex + swingRight with a fully closed right window.
   * Null/undefined when provisional or unconfirmed.
   */
  confirmedAtIndex?: number | null;
  /** candles[confirmedAtIndex].time when confirmed; otherwise null/undefined. */
  confirmedAtTime?: number | null;
  evidence: string[];
  /** Additive HFM lineage — optional; absent on legacy / non-HFM callers. */
  sourceRevision?: string | null;
  confirmationCloseTime?: number | null;
  availableTime?: number | null;
  evidenceUsableTime?: number | null;
  availabilityStatus?: "KNOWN" | "UNKNOWN" | null;
  timebaseAuthority?: string | null;
  availabilityReasonCodes?: readonly string[] | null;
}

export interface SwingClassification {
  swingId: string;
  kind: SwingKind;
  label: ClassificationLabel;
  price: number;
  time: number;
  priorSwingId: string;
  priorPrice: number;
  evidence: string[];
}

export interface StructureEvent {
  id: string;
  type: StructureEventType;
  direction: StructureEventDirection;
  status: StructureEventStatus;
  level: number;
  levelTime: number;
  levelSwingId: string;
  breakCandleTime: number;
  breakCandleIndex: number;
  evidence: string[];
  /** Dedup key: `${type}:${direction}:${levelTime}:${breakCandleTime}` */
  eventKey: string;
  /** Present on HFM causal events only — trend used at the event boundary. */
  trendStateAtEvent?: TrendState;
  /** Present on HFM causal events only — pivot index of the level swing. */
  levelSwingPivotIndex?: number;
  /** Present on HFM causal events only — confirmation index of the level swing. */
  levelSwingConfirmedAtIndex?: number | null;
  /** Present on HFM causal events only — causal rule identity. */
  causalRuleId?: string;
}

export interface StructureZone {
  id: string;
  kind: ZoneKind;
  low: number;
  high: number;
  mid: number;
  sourceSwingIds: string[];
  /** Legacy full-window raw intersection count (compat). */
  touchCount: number;
  lastTouchIndex: number;
  status: ZoneStatus;
  evidence: string[];
  /** Additive HFM causal fields — optional. */
  logicalZoneId?: string;
  zoneRevisionId?: string;
  formationIndex?: number | null;
  zoneUsableTimeSec?: number | null;
  availabilityStatus?: "KNOWN" | "UNKNOWN" | null;
  rawOverlapCount?: number;
  contactEpisodeCount?: number;
  uniqueAnchorCount?: number;
  lifecycleCoverageComplete?: boolean;
  firstBreakIndex?: number | null;
  firstBreakOpenTimeSec?: number | null;
}

export interface MarketStructureAnalysisResult {
  schemaVersion: typeof STRUCTURE_SCHEMA_VERSION;
  ruleVersion: string;
  provider: string;
  environment?: string | null;
  symbol: string;
  timeframe: string;
  analyzedAt: number;
  analyzedClosedCount: number;
  formingExcluded: boolean;
  swings: StructureSwing[];
  classifications: SwingClassification[];
  trendState: TrendState;
  events: StructureEvent[];
  zones: StructureZone[];
  validation: StructureValidationInfo;
  warnings: string[];
  note: string;
  parameters: Record<string, number>;
  priceBasis?: string | null;
}

/** Minimal UnifiedCandle-compatible shape for fromUnifiedCandles. */
export interface UnifiedCandleLike {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  isClosed?: boolean;
  closed?: boolean;
}
