/**
 * Phase 12 Step 12.2 (P12-F010 / P12-F011) — verification and bounded typed projection of the
 * Unified Chart Analysis assessment for DTI / MTF / OD / UME / AI builders.
 *
 * One immutable typed reference is shared by every consumer. It is derived once from the verified
 * assessment, carries identities and digests (never the unbounded relationship list), and keeps
 * computed / verified / eligible / excluded states separate so a consumer can never present a
 * blocked, detached, historical-as-current or re-keyed assessment as verified current evidence.
 */
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { parseConsumerAsOfSec } from "../numerical-admission.js";
import {
  MIF_CHART_ANALYSIS_CONTRACT_ID,
  MIF_CHART_ANALYSIS_CONTRACT_VERSION,
  MIF_CHART_ANALYSIS_ENGINE_ID,
  MIF_CHART_ANALYSIS_ENGINE_VERSION,
} from "./contracts.js";
import { deepFreeze } from "./policies.js";
import { computeUnifiedChartAnalysisInputIdentity } from "./stable-identity.js";
import type {
  MifConfluenceGrade,
  MifUnifiedChartAnalysisAssessment,
  MifUnifiedChartAnalysisStatus,
  MifUnifiedEvaluationScope,
  MifUnifiedSourceDiagnostics,
} from "./types.js";

export const MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_ID = "kwizera.mif.typed-unified-evidence.v1" as const;
export const MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_VERSION = "1.0.0" as const;
const MAX_TYPED_RELATIONSHIPS = 8;
const MAX_TYPED_GROUPS = 8;

export interface MifUnifiedVerification {
  /** An assessment object was produced (any contract). */
  computed: boolean;
  /** v2 contract + provider + self-consistent identity + (optional) symbol/timeframe/cutoff binding. */
  verified: boolean;
  /** verified && authority join succeeded && usable status && gradeable outcome. */
  eligible: boolean;
  /** Descriptive-only / refused with explicit reasons. */
  excluded: boolean;
  reasons: string[];
}

const UNGRADED: ReadonlySet<MifConfluenceGrade> = new Set([
  "INCOMPATIBLE",
  "INSUFFICIENT_DATA",
  "WITHHELD",
  "UNSCORED",
]);

export function verifyUnifiedAssessment(
  u: MifUnifiedChartAnalysisAssessment | null | undefined,
  bind?: { symbol?: string; timeframe?: string; at?: string },
): MifUnifiedVerification {
  if (!u || typeof u !== "object") {
    return { computed: false, verified: false, eligible: false, excluded: true, reasons: ["ASSESSMENT_ABSENT"] };
  }
  const reasons: string[] = [];
  if (u.contractId !== MIF_CHART_ANALYSIS_CONTRACT_ID || u.contractVersion !== MIF_CHART_ANALYSIS_CONTRACT_VERSION) {
    reasons.push("LEGACY_OR_UNKNOWN_CONTRACT");
  }
  if (u.providerId !== MIF_PROVIDER_ID) reasons.push("PROVIDER_NOT_HFM_MT5");
  if (u.engineId !== MIF_CHART_ANALYSIS_ENGINE_ID || u.engineVersion !== MIF_CHART_ANALYSIS_ENGINE_VERSION) {
    reasons.push("ENGINE_VERSION_MISMATCH");
  }
  if (!reasons.length) {
    try {
      const recomputed = computeUnifiedChartAnalysisInputIdentity({
        contractId: u.contractId,
        contractVersion: u.contractVersion,
        engineId: u.engineId,
        engineVersion: u.engineVersion,
        policyId: u.policyId,
        policyVersion: u.policyVersion,
        policyDigest: u.policyDigest,
        providerSymbol: u.providerSymbol,
        timeframe: u.timeframe,
        parts: u.identityParts,
        status: u.status,
        grade: u.confluence?.grade,
        coverage: u.coverage,
        conflicts: u.conflicts,
        findingCodes: (u.findings ?? []).map((f) => `${f.severity}:${f.code}`),
      });
      if (recomputed !== u.inputIdentity || u.assessmentId !== `uca:${u.inputIdentity}`) {
        reasons.push("IDENTITY_NOT_SELF_CONSISTENT");
      }
    } catch {
      reasons.push("IDENTITY_NOT_VERIFIABLE");
    }
  }
  if (bind?.symbol != null && String(bind.symbol).trim().toUpperCase() !== u.providerSymbol) reasons.push("SYMBOL_BINDING_MISMATCH");
  if (bind?.timeframe != null && String(bind.timeframe).trim().toUpperCase() !== String(u.timeframe).toUpperCase()) {
    reasons.push("TIMEFRAME_BINDING_MISMATCH");
  }
  if (bind?.at != null) {
    const cutoff = parseConsumerAsOfSec(bind.at);
    if (cutoff == null || cutoff !== (u.authority?.cutoffUtcSec ?? null)) reasons.push("CUTOFF_BINDING_MISMATCH");
  }
  const verified = reasons.length === 0;
  const usableStatus = u.status === "VALID" || u.status === "WARNING";
  const eligible = verified
    && u.authority?.eligible === true
    && usableStatus
    && !UNGRADED.has(u.confluence?.grade);
  const excluded = !eligible;
  if (verified && !u.authority?.eligible) reasons.push(...(u.authority?.reasons ?? ["AUTHORITY_NOT_ELIGIBLE"]));
  if (verified && !usableStatus) reasons.push(`STATUS_${u.status}`);
  if (verified && UNGRADED.has(u.confluence?.grade)) reasons.push(`GRADE_${u.confluence.grade}`);
  return { computed: true, verified, eligible, excluded, reasons: [...new Set(reasons)] };
}

export interface MifTypedUnifiedRelationship {
  relationshipId: string;
  dependencyGroupId: string | null;
  patternType: string;
  referenceKind: string;
  patternLifecycle: string;
  direction: string;
  fibonacciRatio: number | null;
  fibonacciLevelKind: string | null;
  patternPrice: number | null;
  fibonacciPrice: number | null;
  absoluteDistance: number | null;
  effectiveTolerance: number | null;
  usableUtc: number | null;
}

/**
 * P12-F011 / §11 — the distinct states a consumer must never conflate. `eligible` means the assessment itself
 * is a valid, usable analytical object; it does NOT mean a positive relationship exists.
 */
export interface MifTypedUnifiedSemantics {
  /** Identity / contract / binding checks passed. */
  sourceVerified: boolean;
  /** Verified + authority join + usable status + gradeable (an eligible analytical assessment). */
  sourceEligible: boolean;
  /** The pattern x Fibonacci authority join succeeded (it may still have found nothing). */
  sourceJoinValid: boolean;
  /** At least one pattern x Fibonacci comparison was actually performed on an eligible assessment. */
  relationshipComparisonApplicable: boolean;
  /** At least one eligible, within-tolerance relationship exists. */
  positiveRelationship: boolean;
  eligibleAnalyticalAssessment: boolean;
  /** Eligible, comparisons performed, nothing within tolerance: a VALID NEGATIVE, never confirming evidence. */
  validNoMatch: boolean;
  /** Positive relationship with independent support, no unresolved conflict and a supporting grade. */
  eligibleDirectionalSupport: boolean;
  currentPublication: boolean;
  /** The analysis is withheld/refused (not eligible). */
  withheldAnalysis: boolean;
  outcome: "POSITIVE_RELATIONSHIP" | "CONFLICT" | "VALID_NO_MATCH" | "ELIGIBLE_NO_COMPARISON" | "WITHHELD";
}

export interface MifTypedUnifiedEvidence {
  contractId: typeof MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_ID;
  contractVersion: typeof MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_VERSION;
  assessmentId: string;
  inputIdentity: string;
  sourceContractId: string;
  sourceContractVersion: string;
  policyId: string | null;
  policyVersion: string | null;
  policyDigest: string | null;
  providerSymbol: string;
  timeframe: string;
  status: MifUnifiedChartAnalysisStatus;
  /** computed / verified / eligible / excluded are distinct (P12-F011). */
  computed: boolean;
  verified: boolean;
  eligible: boolean;
  excluded: boolean;
  scope: MifUnifiedEvaluationScope;
  currentPublicationEligible: boolean;
  cutoffUtcSec: number | null;
  usableUtc: number | null;
  graphIdentity: string | null;
  qualityInputIdentity: string | null;
  server: string | null;
  patternAuthorityId: string | null;
  fibonacciEvidenceId: string | null;
  fibonacciImpulseId: string | null;
  grade: MifConfluenceGrade;
  independentSupportGroupCount: number;
  rawComparisonCount: number;
  uniqueRelationshipCount: number;
  eligibleUniqueCount: number;
  excludedUniqueCount: number;
  diagnosticHitCount: number;
  hasConflict: boolean;
  conflicts: Array<{ bullishGroupIds: string[]; bearishGroupIds: string[]; resolution: string; sameUsableInstant: boolean }>;
  dependencyGroups: Array<{ dependencyGroupId: string; direction: string; memberCount: number; usableUtc: number | null }>;
  omittedGroupCount: number;
  relationshipCount: number;
  omittedRelationshipIds: string[];
  relationships: MifTypedUnifiedRelationship[];
  coverageComplete: boolean;
  limitations: string[];
  reasons: string[];
  /**
   * P12-F017 — which source / predicate refused and whether a source simply found nothing.
   * Additive and descriptive: absent for legacy assessments, never used to decide eligibility.
   */
  sourceDiagnostics: MifUnifiedSourceDiagnostics | null;
  semantics: MifTypedUnifiedSemantics;
  analyticalReferenceOnly: true;
}

function boundedSourceDiagnostics(d: MifUnifiedSourceDiagnostics | null | undefined): MifUnifiedSourceDiagnostics | null {
  if (!d || typeof d !== "object") return null;
  const cap = (v: readonly string[] | undefined) => (Array.isArray(v) ? v.slice(0, 8).map((x) => String(x).slice(0, 80)) : []);
  return {
    exclusionClass: d.exclusionClass,
    joinKind: d.joinKind,
    pattern: {
      ...d.pattern,
      authorityReasons: cap(d.pattern?.authorityReasons),
      blockingCodes: cap(d.pattern?.blockingCodes),
      withholdingReasons: cap(d.pattern?.withholdingReasons),
    },
    fibonacci: {
      ...d.fibonacci,
      reasons: cap(d.fibonacci?.reasons),
      blockingCodes: cap(d.fibonacci?.blockingCodes),
    },
    joinFindings: (Array.isArray(d.joinFindings) ? d.joinFindings : []).slice(0, 8).map((f) => ({
      code: String(f.code).slice(0, 80),
      message: String(f.message).slice(0, 120),
    })),
    ...(d.relationshipExclusions && typeof d.relationshipExclusions === "object"
      ? { relationshipExclusions: boundedExclusionSummary(d.relationshipExclusions) }
      : {}),
  };
}

function boundedExclusionSummary(s: NonNullable<MifUnifiedSourceDiagnostics["relationshipExclusions"]>) {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const map = (m: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (m && typeof m === "object") {
      for (const k of Object.keys(m as Record<string, unknown>).sort().slice(0, 8)) {
        out[k.slice(0, 80)] = n((m as Record<string, unknown>)[k]);
      }
    }
    return out;
  };
  return {
    uniqueCount: n(s.uniqueCount),
    eligibleCount: n(s.eligibleCount),
    excludedCount: n(s.excludedCount),
    lifecycleCounts: map(s.lifecycleCounts),
    exclusionReasonCounts: map(s.exclusionReasonCounts),
  };
}

export function projectTypedUnifiedEvidence(
  u: MifUnifiedChartAnalysisAssessment | null | undefined,
  bind?: { symbol?: string; timeframe?: string; at?: string },
): MifTypedUnifiedEvidence | null {
  if (!u || typeof u !== "object") return null;
  const v = verifyUnifiedAssessment(u, bind);
  // Only verified assessments carry relationship detail; refused/detached ones keep reasons only.
  const rels = v.eligible ? (u.relationships ?? []).filter((r) => r.eligible && r.withinTolerance) : [];
  const shown = rels.slice(0, MAX_TYPED_RELATIONSHIPS);
  const groups = v.eligible ? (u.dependencyGroups ?? []) : [];
  const grade = (u.confluence?.grade ?? "INSUFFICIENT_DATA") as MifConfluenceGrade;
  const hasConflictNow = v.eligible && (u.conflicts?.length ?? 0) > 0;
  const comparisonApplicable = v.eligible && (u.coverage?.rawComparisonCount ?? 0) > 0;
  const positive = v.eligible && rels.length > 0;
  const supportGroups = v.eligible ? u.confluence?.components?.independentSupportGroupCount ?? 0 : 0;
  const validNoMatch = v.eligible && comparisonApplicable && !positive && !hasConflictNow;
  const directional = positive && supportGroups > 0 && !hasConflictNow && grade !== "NONE";
  const semantics: MifTypedUnifiedSemantics = {
    sourceVerified: v.verified,
    sourceEligible: v.eligible,
    sourceJoinValid: v.verified && u.authority?.eligible === true,
    relationshipComparisonApplicable: comparisonApplicable,
    positiveRelationship: positive,
    eligibleAnalyticalAssessment: v.eligible,
    validNoMatch,
    eligibleDirectionalSupport: directional,
    currentPublication: v.eligible && u.authority?.currentPublicationEligible === true,
    withheldAnalysis: !v.eligible,
    outcome: !v.eligible ? "WITHHELD" : hasConflictNow ? "CONFLICT" : positive ? "POSITIVE_RELATIONSHIP"
      : validNoMatch ? "VALID_NO_MATCH" : "ELIGIBLE_NO_COMPARISON",
  };
  return deepFreeze({
    contractId: MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_ID,
    contractVersion: MIF_TYPED_UNIFIED_EVIDENCE_CONTRACT_VERSION,
    assessmentId: String(u.assessmentId ?? ""),
    inputIdentity: String(u.inputIdentity ?? ""),
    sourceContractId: String(u.contractId ?? ""),
    sourceContractVersion: String(u.contractVersion ?? ""),
    policyId: u.policyId ?? null,
    policyVersion: u.policyVersion ?? null,
    policyDigest: u.policyDigest ?? null,
    providerSymbol: String(u.providerSymbol ?? ""),
    timeframe: String(u.timeframe ?? ""),
    status: u.status,
    computed: v.computed,
    verified: v.verified,
    eligible: v.eligible,
    excluded: v.excluded,
    scope: u.authority?.scope ?? "NOT_ELIGIBLE",
    currentPublicationEligible: v.eligible && u.authority?.currentPublicationEligible === true,
    cutoffUtcSec: u.authority?.cutoffUtcSec ?? null,
    usableUtc: u.authority?.usableUtc ?? null,
    graphIdentity: u.authority?.graphIdentity ?? null,
    qualityInputIdentity: u.authority?.qualityInputIdentity ?? null,
    server: u.authority?.server ?? null,
    patternAuthorityId: u.authority?.patternAuthorityId ?? null,
    fibonacciEvidenceId: u.authority?.fibonacciEvidenceId ?? null,
    fibonacciImpulseId: u.authority?.fibonacciImpulseId ?? null,
    grade,
    independentSupportGroupCount: v.eligible ? u.confluence?.components?.independentSupportGroupCount ?? 0 : 0,
    rawComparisonCount: u.coverage?.rawComparisonCount ?? 0,
    uniqueRelationshipCount: u.coverage?.uniqueRelationshipCount ?? 0,
    eligibleUniqueCount: u.coverage?.eligibleUniqueCount ?? 0,
    excludedUniqueCount: u.coverage?.excludedUniqueCount ?? 0,
    diagnosticHitCount: u.confluence?.components?.diagnosticHitCount ?? 0,
    hasConflict: v.eligible && (u.conflicts?.length ?? 0) > 0,
    conflicts: v.eligible
      ? (u.conflicts ?? []).map((c) => ({
        bullishGroupIds: [...c.bullishGroupIds].slice(0, MAX_TYPED_GROUPS),
        bearishGroupIds: [...c.bearishGroupIds].slice(0, MAX_TYPED_GROUPS),
        resolution: c.resolution,
        sameUsableInstant: c.sameUsableInstant,
      }))
      : [],
    dependencyGroups: groups.slice(0, MAX_TYPED_GROUPS).map((g) => ({
      dependencyGroupId: g.dependencyGroupId,
      direction: g.direction,
      memberCount: g.memberRelationshipIds.length,
      usableUtc: g.usableUtc,
    })),
    omittedGroupCount: Math.max(0, groups.length - MAX_TYPED_GROUPS),
    relationshipCount: rels.length,
    omittedRelationshipIds: rels.slice(MAX_TYPED_RELATIONSHIPS).map((r) => r.relationshipId),
    relationships: shown.map((r) => ({
      relationshipId: r.relationshipId,
      dependencyGroupId: r.dependencyGroupId,
      patternType: r.patternReference.patternType,
      referenceKind: r.patternReference.referenceKind,
      patternLifecycle: r.sourceLifecycle,
      direction: r.direction,
      fibonacciRatio: r.fibonacciRatio,
      fibonacciLevelKind: r.fibonacciLevelKind,
      patternPrice: r.patternReference.price,
      fibonacciPrice: r.fibonacciPrice,
      absoluteDistance: r.absoluteDistance,
      effectiveTolerance: r.effectiveTolerance,
      usableUtc: r.usableUtc,
    })),
    coverageComplete: u.coverage?.complete === true,
    limitations: [
      "Analytical A9 pattern x A10 Fibonacci geometric association only — not a trade, win probability or directional vote",
      "Grade counts independent supporting groups; duplicate and shared-dependency evidence is counted once",
      "Opposing confirmed directions are reported as unresolved conflict — no ordering authority exists",
      ...(u.coverage?.limitations ?? []),
    ],
    reasons: [...new Set([...v.reasons, ...(u.blockingCodes ?? []), ...(u.warningCodes ?? [])])],
    sourceDiagnostics: v.verified ? boundedSourceDiagnostics(u.sourceDiagnostics) : null,
    semantics,
    analyticalReferenceOnly: true,
  } as MifTypedUnifiedEvidence);
}
