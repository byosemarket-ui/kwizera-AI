/**
 * P12-F003 — deterministic unified chart-analysis identity.
 *
 * The identity is a full SHA-256 digest of the canonical (tag-preserving) serialization of the
 * authoritative content: source evaluation identities, graph, geometry, relationship set,
 * dependency groups, eligibility/authority, outcome (status, grade, coverage, conflicts) and the
 * effective policy digest. Wall-clock time and caller trace labels never participate; no
 * truncation is used for authority. Distinct outcomes cannot alias.
 */
import { contentDigest } from "./numeric.js";
import type {
  MifPatternFibRelationship,
  MifUnifiedAuthority,
  MifUnifiedChartAnalysisPolicy,
  MifUnifiedConflict,
  MifUnifiedCoverage,
  MifUnifiedDependencyGroup,
  MifUnifiedIdentityParts,
} from "./types.js";

const sortedBy = <T>(items: readonly T[], key: (t: T) => string): T[] =>
  [...items].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });

export function computeIdentityParts(input: {
  policy: MifUnifiedChartAnalysisPolicy;
  policyDigest: string;
  patternAssessmentId: string | null;
  patternInputIdentity: string | null;
  fibonacciAssessmentId: string | null;
  fibonacciInputIdentity: string | null;
  authority: MifUnifiedAuthority;
  relationships: readonly MifPatternFibRelationship[];
  groups: readonly MifUnifiedDependencyGroup[];
}): MifUnifiedIdentityParts {
  const rels = sortedBy(input.relationships, (r) => r.canonicalKey);
  return {
    sourceEvaluationIdentity: contentDigest({
      pattern: [input.patternAssessmentId, input.patternInputIdentity],
      fibonacci: [input.fibonacciAssessmentId, input.fibonacciInputIdentity],
    }),
    graphIdentity: input.authority.graphIdentity,
    geometryIdentity: contentDigest(
      rels.map((r) => [
        r.canonicalKey,
        r.patternReference.price,
        r.patternReference.evaluatedAtTimeSec,
        r.fibonacciPrice,
        r.fibonacciRatio,
        r.absoluteDistance,
        r.effectiveTolerance,
      ]),
    ),
    relationshipSetIdentity: contentDigest(
      rels.map((r) => [r.canonicalKey, r.eligible, r.withinTolerance, r.exclusionReasons, r.direction, r.duplicateCount]),
    ),
    dependencyGroupIdentity: contentDigest(sortedBy(input.groups, (g) => g.dependencyGroupId)),
    eligibilityIdentity: contentDigest({
      eligible: input.authority.eligible,
      scope: input.authority.scope,
      cutoff: input.authority.cutoffUtcSec,
      reasons: input.authority.reasons,
      qualityInput: input.authority.qualityInputIdentity,
      qualityAssessment: input.authority.qualityAssessmentId,
      server: input.authority.server,
      usableUtc: input.authority.usableUtc,
    }),
    policyDigest: input.policyDigest,
  };
}

export function computeUnifiedChartAnalysisInputIdentity(input: {
  contractId: string;
  contractVersion: string;
  engineId: string;
  engineVersion: string;
  policyId: string | null;
  policyVersion: string | null;
  policyDigest: string | null;
  providerSymbol: string;
  timeframe: string;
  parts: MifUnifiedIdentityParts;
  status: string;
  grade: string;
  coverage: MifUnifiedCoverage;
  conflicts: readonly MifUnifiedConflict[];
  findingCodes: readonly string[];
}): string {
  return contentDigest({
    contractId: input.contractId,
    contractVersion: input.contractVersion,
    engineId: input.engineId,
    engineVersion: input.engineVersion,
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    policyDigest: input.policyDigest,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    parts: input.parts,
    status: input.status,
    grade: input.grade,
    coverage: input.coverage,
    conflicts: input.conflicts,
    findingCodes: [...input.findingCodes].sort(),
  });
}

export function relationshipIdsOf(relationships: readonly MifPatternFibRelationship[]): string[] {
  return relationships.map((r) => r.relationshipId);
}