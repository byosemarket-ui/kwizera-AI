/**
 * Phase 12 Step 12.2 closure (P12-F017) — bounded source diagnostics for the Unified join.
 *
 * A generic AUTHORITY_UNAVAILABLE reason hid which source and which predicate refused. This module
 * explains the outcome without changing it: it reads the already-produced A9 / A10 assessments and
 * the join result and reports enumerated, bounded facts. It never relaxes admission, never feeds
 * identity, grade or eligibility, and never copies free text from a source.
 */
import type { MifFibonacciAssessment } from "../fibonacci/types.js";
import { verifiedPatternAuthority } from "../patterns/authority.js";
import type { MifChartPatternAssessment } from "../patterns/types.js";
import type { SourceJoinResult } from "./authority-join.js";
import type {
  MifUnifiedExclusionClass,
  MifUnifiedFibonacciSourceOutcome,
  MifUnifiedPatternSourceOutcome,
  MifUnifiedRelationshipExclusionSummary,
  MifUnifiedSourceDiagnostics,
} from "./types.js";

const MAX_ITEMS = 8;
const MAX_MESSAGE = 120;

const codes = (values: readonly unknown[] | null | undefined): string[] =>
  [...new Set((values ?? []).filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 80))]
    .sort()
    .slice(0, MAX_ITEMS);

const boundedCounts = (counts: Map<string, number>): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const key of [...counts.keys()].sort().slice(0, MAX_ITEMS)) out[key] = counts.get(key)!;
  return out;
};

/**
 * P12-F022 — explain a joined analysis that produced no eligible relationship. Counts of the unique
 * relationships by source lifecycle and by exclusion reason; enumerated codes only, bounded.
 */
export function summarizeRelationshipExclusions(
  relationships: readonly { eligible: boolean; sourceLifecycle: unknown; exclusionReasons: readonly string[] }[],
): MifUnifiedRelationshipExclusionSummary {
  const lifecycles = new Map<string, number>();
  const reasons = new Map<string, number>();
  let eligible = 0;
  for (const r of relationships) {
    const life = typeof r.sourceLifecycle === "string" && r.sourceLifecycle.length <= 80 ? r.sourceLifecycle : "UNKNOWN";
    lifecycles.set(life, (lifecycles.get(life) ?? 0) + 1);
    if (r.eligible) {
      eligible++;
      continue;
    }
    for (const code of new Set(r.exclusionReasons ?? [])) {
      if (typeof code !== "string" || code.length === 0 || code.length > 80) continue;
      reasons.set(code, (reasons.get(code) ?? 0) + 1);
    }
  }
  return {
    uniqueCount: relationships.length,
    eligibleCount: eligible,
    excludedCount: relationships.length - eligible,
    lifecycleCounts: boundedCounts(lifecycles),
    exclusionReasonCounts: boundedCounts(reasons),
  };
}

export function buildUnifiedSourceDiagnostics(
  pattern: MifChartPatternAssessment,
  fibonacci: MifFibonacciAssessment,
  join: SourceJoinResult,
): MifUnifiedSourceDiagnostics {
  const pa = pattern.causalAuthority ?? null;
  const verified = !!pa && verifiedPatternAuthority(pa);
  const patternFindingCodes = new Set((pattern.findings ?? []).map((f) => String(f?.code)));
  const authorityReasons = codes(pa?.reasons);
  const detectionCount = Array.isArray(pattern.detections) ? pattern.detections.length : 0;
  const eligibleDetectionCount = verified && pa!.eligible
    ? (pa!.detections ?? []).filter((d) => d.usableUtc != null && !d.structureInvalidated).length
    : 0;

  let patternOutcome: MifUnifiedPatternSourceOutcome;
  if (verified && pa!.eligible) {
    patternOutcome = "ELIGIBLE";
  } else if (!pa || !verified) {
    // Early A9 returns (insufficient swings, blocked quality, denied admission) publish no authority.
    patternOutcome = patternFindingCodes.has("INSUFFICIENT_SWINGS") && pattern.blockingCodes?.length
      ? "INSUFFICIENT_CONFIRMED_SWINGS"
      : "AUTHORITY_MISSING_OR_UNVERIFIED";
  } else if (authorityReasons.length === 0 && patternFindingCodes.has("NO_CANDIDATES") && detectionCount === 0) {
    // A9 completed under a verified strict authority and found no geometric candidate.
    patternOutcome = "VALID_NO_PATTERN_CANDIDATE";
  } else {
    patternOutcome = "AUTHORITY_INELIGIBLE";
  }

  const fe = fibonacci.evidence ?? null;
  const fibReasons = codes(fe?.reasons);
  const levelCount = (fibonacci.retracements?.length ?? 0) + (fibonacci.extensions?.length ?? 0);
  let fibOutcome: MifUnifiedFibonacciSourceOutcome;
  if (!fe) fibOutcome = "EVIDENCE_MISSING";
  else if (fe.eligible) fibOutcome = "ELIGIBLE";
  else if (fe.lifecycle === "INSUFFICIENT") {
    // The strict proof raised no authority failure (WITHHELD would), but the analysis found no
    // eligible impulse / level set to publish; `reasons` then carries the analytical blocking codes.
    fibOutcome = "NO_ELIGIBLE_IMPULSE";
  } else fibOutcome = "AUTHORITY_INELIGIBLE";

  const patternOk = patternOutcome === "ELIGIBLE";
  const fibOk = fibOutcome === "ELIGIBLE";
  let exclusionClass: MifUnifiedExclusionClass;
  if (join.kind === "OK") exclusionClass = "NONE";
  else if (join.kind === "MISMATCH") exclusionClass = "SOURCE_SCOPE_OR_IDENTITY_MISMATCH";
  else if (patternOutcome === "VALID_NO_PATTERN_CANDIDATE" && fibOutcome === "NO_ELIGIBLE_IMPULSE") {
    exclusionClass = "NO_PATTERN_CANDIDATE_AND_NO_IMPULSE";
  } else if (patternOutcome === "VALID_NO_PATTERN_CANDIDATE" && fibOk) exclusionClass = "VALID_NO_PATTERN_CANDIDATE";
  else if (fibOutcome === "NO_ELIGIBLE_IMPULSE" && patternOk) exclusionClass = "NO_ELIGIBLE_FIBONACCI_IMPULSE";
  else if (!patternOk && !fibOk) exclusionClass = "BOTH_SOURCE_AUTHORITIES_FAILED";
  else if (!patternOk) exclusionClass = "PATTERN_AUTHORITY_FAILED";
  else if (!fibOk) exclusionClass = "FIBONACCI_AUTHORITY_FAILED";
  else exclusionClass = "SOURCE_JOIN_PREDICATE_FAILED";

  return {
    exclusionClass,
    joinKind: join.kind,
    pattern: {
      outcome: patternOutcome,
      assessmentStatus: String(pattern.status),
      evaluationScope: pattern.evaluationScope ?? null,
      authorityPresent: !!pa,
      authorityVerified: verified,
      authorityEligible: verified && pa!.eligible === true,
      authorityStatus: pa ? String(pa.status) : null,
      authorityReasons,
      blockingCodes: codes(pattern.blockingCodes),
      withholdingReasons: codes(pattern.withholdingReasons),
      detectionCount,
      eligibleDetectionCount,
    },
    fibonacci: {
      outcome: fibOutcome,
      assessmentStatus: String(fibonacci.status),
      evidencePresent: !!fe,
      evidenceEligible: fe?.eligible === true,
      lifecycle: fe?.lifecycle ?? null,
      evaluation: fe?.evaluation ?? null,
      reasons: fibReasons,
      blockingCodes: codes(fibonacci.blockingCodes),
      impulsePresent: !!fe?.impulseId,
      levelCount,
    },
    joinFindings: join.findings
      .filter((f) => f.severity === "blocking")
      .slice(0, MAX_ITEMS)
      .map((f) => ({ code: String(f.code), message: String(f.message).slice(0, MAX_MESSAGE) })),
  };
}
