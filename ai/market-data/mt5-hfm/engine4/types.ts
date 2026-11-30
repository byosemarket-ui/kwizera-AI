/**
 * Engine 4 — Phase 4B.1 canonical quality contract types.
 * Findings are the primary diagnostic truth; qualityStatus is a derived rollup.
 */
import type { E4ProviderId } from "./contracts.js";

/** Canonical data-quality statuses (Phase 4A finalized). */
export const E4_QUALITY_STATUSES = [
  "VALID",
  "DEGRADED",
  "STALE",
  "INCOMPLETE",
  "INVALID",
  "UNAVAILABLE",
] as const;
export type E4QualityStatus = (typeof E4_QUALITY_STATUSES)[number];

/**
 * Feed/process / session states — NOT canonical quality statuses.
 * Kept separate so MARKET_CLOSED is never confused with INVALID/UNAVAILABLE alone.
 */
/**
 * Operational / session / feed-process states — NOT canonical quality statuses.
 * Includes Phase 4B.2 required labels plus Engine 1 process markers.
 */
export const E4_FEED_PROCESS_STATES = [
  "LIVE",
  "DISCONNECTED",
  "MARKET_OPEN",
  "MARKET_CLOSED",
  "TRADING_BREAK",
  "MARKET_HOLIDAY",
  "FEED_AVAILABLE",
  "FEED_UNAVAILABLE",
  "MT5_DISCONNECTED",
  "MT5_PROCESS_UP",
  "MT5_PROCESS_DOWN",
  "SESSION_UNKNOWN",
] as const;
export type E4FeedProcessState = (typeof E4_FEED_PROCESS_STATES)[number];

export const E4_SEVERITIES = ["info", "warning", "degraded", "blocking"] as const;
export type E4Severity = (typeof E4_SEVERITIES)[number];

export const E4_DATA_KINDS = [
  "quote",
  "candle",
  "candle_series",
  "mtf_snapshot",
  "market_snapshot",
  "analysis_context",
] as const;
export type E4DataKind = (typeof E4_DATA_KINDS)[number];

export const E4_RECOVERY_STATES = [
  "NONE",
  "RECOVERING",
  "RECOVERED",
  "LKG_SERVING",
  "UNKNOWN",
] as const;
export type E4RecoveryState = (typeof E4_RECOVERY_STATES)[number];

export const E4_CONSUMER_MODES = [
  "NORMAL",
  "RESTRICTED",
  "DISPLAY_ONLY",
  "BLOCKED",
] as const;
export type E4ConsumerMode = (typeof E4_CONSUMER_MODES)[number];

export const E4_CONSUMER_IDS = [
  "openai",
  "charts_intelligence",
  "mif_orchestration",
  "scenarios",
  "od_persistence",
  "market_watch",
  "historical_charts",
] as const;
export type E4ConsumerId = (typeof E4_CONSUMER_IDS)[number];

/**
 * Rollup precedence (Phase 4A):
 * INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED > VALID
 */
export const E4_STATUS_PRECEDENCE: readonly E4QualityStatus[] = [
  "INVALID",
  "UNAVAILABLE",
  "INCOMPLETE",
  "STALE",
  "DEGRADED",
  "VALID",
] as const;

export interface E4QualityFinding {
  code: string;
  severity: E4Severity;
  /** Explicit status contribution for rollup (not inferred from severity alone). */
  statusContribution: E4QualityStatus;
  message: string;
  affectedFields: string[];
  evidenceRefs: Record<string, string | number | boolean | null>;
  /** Registry default; consumer policy may escalate later (Phase 4B.4). */
  blockingDefault: boolean;
}

export interface E4FreshnessFacet {
  snapshotAgeSec: number | null;
  tickAgeSec: number | null;
  receiptAgeSec: number | null;
  tipAgeSec: number | null;
  /** Preserve Engine 1 detail labels without elevating them to qualityStatus. */
  quoteFreshnessStatus: string | null;
  marketSessionState: string | null;
  feedAvailability: "AVAILABLE" | "UNAVAILABLE" | "UNKNOWN";
  /** Orthogonal process/feed labels (may be empty). */
  feedProcessStates: E4FeedProcessState[];
}

export interface E4CompletenessFacet {
  requiredTimeframesPresent: string[];
  requiredTimeframesMissing: string[];
  candleCountByTf: Record<string, number>;
  missingBarRatioByTf: Record<string, number | null>;
  partialSnapshot: boolean;
}

export interface E4IntegrityFacet {
  ohlcValid: boolean | null;
  duplicatesDetected: boolean;
  conflictingRevision: boolean;
  utcProvenanceTrusted: boolean | null;
  sourceIdPreserved: boolean;
  /** Populated when C7 recovery-triggered reconcile runs (not periodic). */
  c7Verdict: string | null;
}

export interface E4CandleIdentity {
  symbol: string;
  timeframe: string;
  brokerOpenTimeSec: number;
  revisionId?: string | null;
}

export interface E4Lineage {
  providerId: E4ProviderId;
  sourceId: string;
  quoteVersionId?: string | null;
  candleIdentity?: E4CandleIdentity | null;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  evaluatedAgainstVersions: {
    engine1?: string;
    engine2?: string;
    engine3?: string;
    engine4RuleVersion: string;
  };
  parentQualityId?: string | null;
}

export interface E4ConsumerDecision {
  consumerId: E4ConsumerId | string;
  policyId: string;
  policyVersion: string;
  mode: E4ConsumerMode;
  accepted: boolean;
  blockingFindings: string[];
  warningFindings: string[];
  userExplanation: string;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

/**
 * Canonical attachable Engine 4 quality result.
 * Immutable after emission (see createE4QualityResult).
 */
export interface E4QualityResult {
  contractId: "kwizera.hfm.engine4.quality.v1";
  schemaVersion: string;
  ruleVersion: string;
  qualityId: string;
  dataKind: E4DataKind;
  symbol: string;
  timeframe: string | null;
  sourceId: string;
  evaluatedAt: string;
  evaluatedAtMs: number;
  qualityStatus: E4QualityStatus;
  severity: E4Severity;
  findings: readonly E4QualityFinding[];
  freshness: E4FreshnessFacet;
  completeness: E4CompletenessFacet | null;
  integrity: E4IntegrityFacet;
  lineage: E4Lineage;
  recoveryState: E4RecoveryState;
  consumerDecisions?: Readonly<Record<string, E4ConsumerDecision>>;
  placesOrders: false;
  acceptsForExecution: false;
  analyticalConfidenceIsNotWinProbability: true;
}

/** Input for creating a new immutable quality result (qualityId derived). */
export interface E4QualityResultInput {
  dataKind: E4DataKind;
  symbol: string;
  timeframe?: string | null;
  sourceId: string;
  evaluatedAt?: string;
  evaluatedAtMs?: number;
  findings: E4QualityFinding[];
  freshness: E4FreshnessFacet;
  completeness?: E4CompletenessFacet | null;
  integrity: E4IntegrityFacet;
  lineage: Omit<E4Lineage, "evaluatedAgainstVersions"> & {
    evaluatedAgainstVersions?: Partial<E4Lineage["evaluatedAgainstVersions"]>;
  };
  recoveryState?: E4RecoveryState;
  consumerDecisions?: Record<string, E4ConsumerDecision>;
  ruleVersion?: string;
  schemaVersion?: string;
}

export interface E4ContractValidationIssue {
  path: string;
  message: string;
}

export interface E4ContractValidationResult {
  ok: boolean;
  issues: E4ContractValidationIssue[];
}

/** Gate for reusing a prior quality result against current market-data identity. */
export interface E4QualityReuseCheckInput {
  quality: E4QualityResult;
  nowMs: number;
  maxQualityAgeMs: number;
  expectedQuoteVersionId?: string | null;
  expectedSnapshotHash?: string | null;
  expectedSourceId?: string | null;
  expectedSymbol?: string | null;
  expectedTimeframe?: string | null;
  expectedDataKind?: E4DataKind | null;
  /** When true, missing expected identity fields that the quality also lacks still fail closed. */
  requireLineageIdentities?: boolean;
}

export interface E4QualityReuseCheckResult {
  reusable: boolean;
  reasons: string[];
}

/** Aggregation input fragment — findings and/or prior quality results. */
export interface E4AggregationSource {
  /** Stable label for provenance (e.g. phase2, mif, engine1). */
  sourceLabel: string;
  findings?: readonly E4QualityFinding[];
  /** Optional prior result; findings are extracted; identity must match scope. */
  quality?: E4QualityResult;
}

export interface E4AggregateQualityInput {
  dataKind: E4DataKind;
  symbol: string;
  timeframe?: string | null;
  sourceId: string;
  evaluatedAt?: string;
  evaluatedAtMs?: number;
  sources: readonly E4AggregationSource[];
  freshness: E4FreshnessFacet;
  completeness?: E4CompletenessFacet | null;
  integrity: E4IntegrityFacet;
  lineage: Omit<E4Lineage, "evaluatedAgainstVersions"> & {
    evaluatedAgainstVersions?: Partial<E4Lineage["evaluatedAgainstVersions"]>;
  };
  recoveryState?: E4RecoveryState;
  /** Optional prior quality to validate against this scope before aggregating. */
  priorQuality?: E4QualityResult | null;
  priorReuse?: {
    nowMs: number;
    maxQualityAgeMs: number;
  };
}

export interface E4AggregateQualitySuccess {
  ok: true;
  result: E4QualityResult;
  findingCount: number;
  deduplicatedCount: number;
  sourceLabels: string[];
}

export interface E4AggregateQualityFailure {
  ok: false;
  errors: Array<{ path: string; message: string }>;
}

export type E4AggregateQualityResult = E4AggregateQualitySuccess | E4AggregateQualityFailure;
