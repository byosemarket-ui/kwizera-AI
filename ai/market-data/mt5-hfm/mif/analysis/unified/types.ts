/**
 * Unified chart-analysis types (kwizera.mif.chart-analysis.v2).
 */
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifProviderId, MifSafetyFlags } from "../../canonical/types.js";
import type { MifAnalyticalQualityStatus } from "../quality/assessment-quality-gate.js";
import type { MifFibonacciAssessment } from "../fibonacci/types.js";
import type {
  MifChartPatternAssessment,
  MifChartPatternLifecycle,
  MifChartPatternType,
} from "../patterns/types.js";
import type { MifUnifiedChartAnalysisReasonCode } from "./codes.js";
import type {
  MIF_CHART_ANALYSIS_CONTRACT_ID,
  MIF_CHART_ANALYSIS_CONTRACT_VERSION,
} from "./contracts.js";

export type MifUnifiedChartAnalysisStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA";

/**
 * Status aggregation precedence (strictest wins):
 * BLOCKED > DEGRADED > INSUFFICIENT_DATA > WARNING > VALID
 */
export const MIF_UCA_STATUS_PRECEDENCE: readonly MifUnifiedChartAnalysisStatus[] = [
  "BLOCKED",
  "DEGRADED",
  "INSUFFICIENT_DATA",
  "WARNING",
  "VALID",
] as const;

export type MifConfluenceNormalizationMethod = "atr_or_mid_price";

/**
 * Confluence grades are descriptive threshold labels — never calibrated probabilities.
 *  NONE              eligible independent comparisons exist, zero independent supporting groups
 *  WEAK              0 < independent supporting groups < moderateMinHits
 *  MODERATE          groups >= moderateMinHits
 *  STRONG            groups >= strongMinHits and groups / unique eligible comparisons >= ratio
 *  UNSCORED          eligible sources, but every reference boundary was unavailable
 *  INCOMPATIBLE      source join failed (scope, graph, cutoff, quality, server, identity)
 *  INSUFFICIENT_DATA sources missing / not eligible / zero eligible denominator
 *  CONFLICTED        independent supporting groups with opposing directions (unresolved)
 *  WITHHELD          bounded or numerically unsupported calculation — completeness not provable
 */
export type MifConfluenceGrade =
  | "NONE"
  | "WEAK"
  | "MODERATE"
  | "STRONG"
  | "UNSCORED"
  | "INCOMPATIBLE"
  | "INSUFFICIENT_DATA"
  | "CONFLICTED"
  | "WITHHELD";

export interface MifUnifiedChartAnalysisPolicy {
  policyId: string;
  policyVersion: string;
  providerId: MifProviderId;
  acceptedPatternContractId: string;
  acceptedPatternContractVersion: string;
  acceptedFibonacciContractId: string;
  acceptedFibonacciContractVersion: string;
  /** Must be exactly true — quality-identity matching cannot be disabled. */
  requireMatchingQualityInputIdentity: boolean;
  confluenceNormalizationMethod: MifConfluenceNormalizationMethod;
  /**
   * Alignment when abs(patternPrice - fibPrice) <=
   * max(confluenceTolRel * mid, confluenceTolAtrMult * atrWhenAvailable).
   * Versioned initial values — not universal market laws.
   */
  confluenceTolRel: number;
  confluenceTolAtrMult: number;
  /** Grade thresholds (independent groups / ratios) — explainable, not trade probabilities. */
  strongMinHits: number;
  strongMinAlignmentRatio: number;
  moderateMinHits: number;
  /** Exactly ["VALID"] — a policy can never elevate WARNING/DEGRADED/BLOCKED/MISSING evidence. */
  allowedQualityStatusesForValid: readonly MifAnalyticalQualityStatus[];
  correlationMethodId: string;
  correlationMethodVersion: string;
  /** Bounds (P12-F008). */
  maxSourceDetections: number;
  maxFibonacciLevels: number;
  maxComparisons: number;
  maxRetainedRelationships: number;
}

export interface MifUnifiedChartAnalysisPolicyValidation {
  ok: boolean;
  errors: string[];
}

export interface MifPatternReferencePrice {
  detectionIdentity: string;
  patternType: MifChartPatternType;
  lifecycle: MifChartPatternLifecycle;
  referenceKind:
    | "NECKLINE"
    | "UPPER_BOUNDARY"
    | "LOWER_BOUNDARY";
  price: number | null;
  evaluatedAtTimeSec: number | null;
  available: boolean;
  unavailableReason: string | null;
}

export type MifRelationshipDirection = "BULLISH" | "BEARISH" | "NONE";

export interface MifPatternFibRelationship {
  /** Content-derived (includes lifecycle, direction and measured geometry). */
  relationshipId: string;
  /** Lifecycle-free evidence identity used for exact-duplicate suppression. */
  canonicalKey: string;
  patternReference: MifPatternReferencePrice;
  /** null only when the reference boundary was unavailable (never NaN). */
  fibonacciRatio: number | null;
  fibonacciLevelKind: "retracement" | "extension" | null;
  fibonacciPrice: number | null;
  fibonacciLevelId: string | null;
  absoluteDistance: number | null;
  effectiveTolerance: number | null;
  toleranceBranch: "relative" | "atr" | null;
  normalizedDistance: number | null;
  normalizationBasis: "atr" | "mid_price" | "unavailable";
  withinTolerance: boolean;
  /** Set when arithmetic was unsupported (non-finite / non-positive input); never silently null. */
  numericReason: string | null;
  precisionOk: boolean | null;
  tickAligned: boolean | null;
  patternAssessmentIdentity: string;
  fibonacciAssessmentIdentity: string;
  /** P12-F002 — eligibility is separate from geometric measurement. */
  sourceLifecycle: MifChartPatternLifecycle;
  direction: MifRelationshipDirection;
  eligible: boolean;
  exclusionReasons: string[];
  patternPivotSwingIds: string[];
  /** Causal usable UTC: max(pattern detection, Fibonacci anchors). null when not established. */
  usableUtc: number | null;
  /** Assigned only to eligible within-tolerance relationships. */
  dependencyGroupId: string | null;
  /** Number of exact duplicates folded into this unique relationship. */
  duplicateCount: number;
}

export interface MifConfluenceComponents {
  /** Unique eligible comparisons with an available reference (the confluence denominator). */
  comparisonCount: number;
  /** Independent supporting groups (the confluence numerator). */
  withinToleranceCount: number;
  unavailableReferenceCount: number;
  alignmentRatio: number | null;
  meanNormalizedDistanceAmongHits: number | null;
  qualityStatus: MifAnalyticalQualityStatus;
  precisionOkRatio: number | null;
  tickAlignedRatio: number | null;
  /** Raw pair evaluations before duplicate suppression / eligibility. */
  rawComparisonCount: number;
  uniqueRelationshipCount: number;
  excludedRelationshipCount: number;
  /** Within-tolerance relationships that are NOT eligible (diagnostic only). */
  diagnosticHitCount: number;
  independentSupportGroupCount: number;
  sharedDependencyGroupCount: number;
  bullishSupportGroupCount: number;
  bearishSupportGroupCount: number;
  neutralSupportGroupCount: number;
}

export interface MifConfluenceAssessment {
  grade: MifConfluenceGrade;
  components: MifConfluenceComponents;
  /** Explicit policy-driven explanation — not a win probability. */
  explanation: string;
  analyticalReferenceOnly: true;
}

export interface MifUnifiedConflict {
  kind: "OPPOSING_CONFIRMED_DIRECTION";
  bullishGroupIds: string[];
  bearishGroupIds: string[];
  /** Intrabar / cross-source order is never inferred. */
  resolution: "UNRESOLVED_NO_ORDER_AUTHORITY";
  sameUsableInstant: boolean;
  affectsGrade: true;
}

export interface MifUnifiedCoverage {
  sourceDetectionCount: number;
  sourceLevelCount: number;
  rawComparisonCount: number;
  uniqueRelationshipCount: number;
  eligibleUniqueCount: number;
  excludedUniqueCount: number;
  retainedRelationshipCount: number;
  omittedRelationshipCount: number;
  omittedByReason: Record<string, number>;
  /** false when a bound, numeric limit or unavailable reference prevents a complete grade. */
  complete: boolean;
  limitations: string[];
}

export interface MifUnifiedDependencyGroup {
  dependencyGroupId: string;
  memberRelationshipIds: string[];
  direction: "BULLISH" | "BEARISH" | "NONE" | "CONFLICTED";
  usableUtc: number | null;
}

export type MifUnifiedEvaluationScope =
  | "LIVE_CURRENT"
  | "HISTORICAL_AS_OF"
  | "NOT_ELIGIBLE";

export interface MifUnifiedAuthority {
  /** True only when the full source join succeeded under one evaluation scope. */
  eligible: boolean;
  scope: MifUnifiedEvaluationScope;
  cutoffUtcSec: number | null;
  /** Historical evidence can never be republished as current directional evidence. */
  currentPublicationEligible: boolean;
  reasons: string[];
  graphIdentity: string | null;
  qualityInputIdentity: string | null;
  qualityAssessmentId: string | null;
  server: string | null;
  patternAuthorityId: string | null;
  fibonacciEvidenceId: string | null;
  fibonacciImpulseId: string | null;
  usableUtc: number | null;
}

export interface MifUnifiedSourceRefs {
  pattern: {
    assessmentId: string;
    inputIdentity: string;
    status: MifChartPatternAssessment["status"];
    contractId: string;
    contractVersion: string;
    evaluationScope?: string | null;
    causalAuthorityId?: string | null;
    graphIdentity?: string | null;
  } | null;
  fibonacci: {
    evidence?: MifFibonacciAssessment["evidence"];
    assessmentId: string;
    inputIdentity: string;
    status: MifFibonacciAssessment["status"];
    contractId: string;
    contractVersion: string;
    evaluation?: string | null;
    impulseId?: string | null;
  } | null;
  quality: {
    sourceKind: "step1-data-integrity" | "step3-unified-quality" | "derived" | null;
    status: MifAnalyticalQualityStatus;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
}

export interface MifUnifiedChartAnalysisFinding {
  code: MifUnifiedChartAnalysisReasonCode;
  severity: "blocking" | "degraded" | "warning" | "info";
  message: string;
  evidence?: Record<string, string | number | boolean | null>;
}

export interface MifUnifiedChartAnalysisDiagnostics {
  overallStatusReason: string;
  compatible: boolean;
  relationshipCount: number;
  withinToleranceCount: number;
  atrUsed: number | null;
  referenceTimeSec: number | null;
  statusPrecedenceApplied: string;
}

export interface MifUnifiedIdentityParts {
  sourceEvaluationIdentity: string;
  graphIdentity: string | null;
  geometryIdentity: string;
  relationshipSetIdentity: string;
  dependencyGroupIdentity: string;
  eligibilityIdentity: string;
  policyDigest: string;
}

/**
 * P12-F017 — bounded, typed explanation of WHY a source did or did not join. It distinguishes a
 * valid analysis that found nothing (no geometric candidate / no impulse) from a source whose
 * authority failed, so a generic AUTHORITY_UNAVAILABLE no longer hides the failing predicate.
 * Diagnostics are descriptive only: they never relax admission, never alter the identity, grade
 * or eligibility, and carry enumerated codes only (no free text from a source).
 */
export type MifUnifiedPatternSourceOutcome =
  | "ELIGIBLE"
  | "VALID_NO_PATTERN_CANDIDATE"
  | "INSUFFICIENT_CONFIRMED_SWINGS"
  | "AUTHORITY_INELIGIBLE"
  | "AUTHORITY_MISSING_OR_UNVERIFIED";

export type MifUnifiedFibonacciSourceOutcome =
  | "ELIGIBLE"
  | "NO_ELIGIBLE_IMPULSE"
  | "AUTHORITY_INELIGIBLE"
  | "EVIDENCE_MISSING";

export type MifUnifiedExclusionClass =
  | "NONE"
  | "SOURCE_SCOPE_OR_IDENTITY_MISMATCH"
  | "NO_PATTERN_CANDIDATE_AND_NO_IMPULSE"
  | "VALID_NO_PATTERN_CANDIDATE"
  | "NO_ELIGIBLE_FIBONACCI_IMPULSE"
  | "PATTERN_AUTHORITY_FAILED"
  | "FIBONACCI_AUTHORITY_FAILED"
  | "BOTH_SOURCE_AUTHORITIES_FAILED"
  | "SOURCE_JOIN_PREDICATE_FAILED";

export interface MifUnifiedSourceDiagnostics {
  exclusionClass: MifUnifiedExclusionClass;
  joinKind: "OK" | "UNAVAILABLE" | "MISMATCH";
  pattern: {
    outcome: MifUnifiedPatternSourceOutcome;
    assessmentStatus: string;
    evaluationScope: string | null;
    authorityPresent: boolean;
    authorityVerified: boolean;
    authorityEligible: boolean;
    authorityStatus: string | null;
    authorityReasons: string[];
    blockingCodes: string[];
    withholdingReasons: string[];
    detectionCount: number;
    eligibleDetectionCount: number;
  };
  fibonacci: {
    outcome: MifUnifiedFibonacciSourceOutcome;
    assessmentStatus: string;
    evidencePresent: boolean;
    evidenceEligible: boolean;
    lifecycle: string | null;
    evaluation: string | null;
    reasons: string[];
    blockingCodes: string[];
    impulsePresent: boolean;
    levelCount: number;
  };
  joinFindings: Array<{ code: string; message: string }>;
  /**
   * P12-F022 — when the join succeeded but no relationship is eligible, say why. Counts only,
   * enumerated codes only, at most 8 keys per map. Descriptive: never identity, grade or eligibility.
   */
  relationshipExclusions?: MifUnifiedRelationshipExclusionSummary;
}

export interface MifUnifiedRelationshipExclusionSummary {
  uniqueCount: number;
  eligibleCount: number;
  excludedCount: number;
  /** Source lifecycle of the unique relationships (e.g. CONFIRMED, FORMING). */
  lifecycleCounts: Record<string, number>;
  /** `exclusionReasons` of the excluded unique relationships. */
  exclusionReasonCounts: Record<string, number>;
}

export interface MifUnifiedChartAnalysisAssessment extends MifSafetyFlags {
  contractId: typeof MIF_CHART_ANALYSIS_CONTRACT_ID;
  contractVersion: typeof MIF_CHART_ANALYSIS_CONTRACT_VERSION;
  scope: "step1c-unified-chart-analysis";
  /** `uca:` + full content digest (legacy short alias in identityParts/displayAlias). */
  assessmentId: string;
  displayAlias: string;
  /** Request / trace label supplied by the caller. Never participates in identity. */
  traceId: string | null;
  inputIdentity: string;
  identityParts: MifUnifiedIdentityParts;
  providerId: MifProviderId;
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policyId: string | null;
  policyVersion: string | null;
  policyDigest: string | null;
  engineId: string;
  engineVersion: string;
  assessmentTimestamp: string;
  status: MifUnifiedChartAnalysisStatus;
  authority: MifUnifiedAuthority;
  /** References only — original assessments are not copied or mutated. */
  sourceRefs: MifUnifiedSourceRefs;
  /** Bounded, deterministic retained detail (see coverage.omittedRelationshipCount). */
  relationships: MifPatternFibRelationship[];
  dependencyGroups: MifUnifiedDependencyGroup[];
  conflicts: MifUnifiedConflict[];
  coverage: MifUnifiedCoverage;
  confluence: MifConfluenceAssessment;
  /** Pattern lifecycles preserved from source detections (not rewritten). */
  preservedPatternLifecycles: Array<{
    detectionIdentity: string;
    patternType: MifChartPatternType;
    lifecycle: MifChartPatternLifecycle;
  }>;
  findings: MifUnifiedChartAnalysisFinding[];
  warningCodes: MifUnifiedChartAnalysisReasonCode[];
  blockingCodes: MifUnifiedChartAnalysisReasonCode[];
  diagnostics: MifUnifiedChartAnalysisDiagnostics;
  diagnosticsSummary: string;
  /**
   * P12-F017 — source-level explanation of the join outcome. Additive and descriptive: not part of
   * the identity, never used for eligibility. Null when the sources were never examined
   * (policy/shape/missing-source shells).
   */
  sourceDiagnostics?: MifUnifiedSourceDiagnostics | null;
  doesNotApproveAiReasoning: true;
  analyticalIntegrationOnly: true;
}
