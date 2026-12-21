/**
 * Explainable confluence assessment (kwizera.mif.chart-analysis.v2).
 * Grades are policy-threshold labels over INDEPENDENT eligible support — never win/reversal
 * probabilities (P12-F002 / P12-F005 / P12-F006).
 */
import type { MifAnalyticalQualityStatus } from "../quality/assessment-quality-gate.js";
import { isSupportingHit } from "./independence.js";
import type {
  MifConfluenceAssessment,
  MifConfluenceComponents,
  MifConfluenceGrade,
  MifPatternFibRelationship,
  MifUnifiedChartAnalysisPolicy,
  MifUnifiedConflict,
  MifUnifiedDependencyGroup,
} from "./types.js";

export type ConfluenceWithholdKind =
  | "INCOMPATIBLE"
  | "INSUFFICIENT_DATA"
  | "WITHHELD"
  | null;

function emptyComponents(quality: MifAnalyticalQualityStatus): MifConfluenceComponents {
  return {
    comparisonCount: 0,
    withinToleranceCount: 0,
    unavailableReferenceCount: 0,
    alignmentRatio: null,
    meanNormalizedDistanceAmongHits: null,
    qualityStatus: quality,
    precisionOkRatio: null,
    tickAlignedRatio: null,
    rawComparisonCount: 0,
    uniqueRelationshipCount: 0,
    excludedRelationshipCount: 0,
    diagnosticHitCount: 0,
    independentSupportGroupCount: 0,
    sharedDependencyGroupCount: 0,
    bullishSupportGroupCount: 0,
    bearishSupportGroupCount: 0,
    neutralSupportGroupCount: 0,
  };
}

export function calculateConfluence(input: {
  /** Unique (de-duplicated) relationships; independence groups already assigned. */
  relationships: readonly MifPatternFibRelationship[];
  groups?: readonly MifUnifiedDependencyGroup[];
  conflicts?: readonly MifUnifiedConflict[];
  policy: MifUnifiedChartAnalysisPolicy;
  qualityStatus: MifAnalyticalQualityStatus;
  rawComparisonCount?: number;
  /** Forced outcome when the source join / bounds / numerics do not allow a complete grade. */
  forced?: ConfluenceWithholdKind;
  forcedReason?: string;
  /** Legacy alias for forced === "INCOMPATIBLE". */
  incompatible?: boolean;
}): MifConfluenceAssessment {
  const forced: ConfluenceWithholdKind = input.forced ?? (input.incompatible ? "INCOMPATIBLE" : null);
  const base = emptyComponents(input.qualityStatus);
  if (forced) {
    const grade: MifConfluenceGrade = forced;
    return {
      grade,
      components: { ...base, rawComparisonCount: input.rawComparisonCount ?? 0 },
      explanation: input.forcedReason
        ?? (forced === "INCOMPATIBLE"
          ? "Sources incompatible — confluence not evaluated"
          : forced === "WITHHELD"
            ? "Calculation incomplete or unsupported — confluence withheld"
            : "Sources missing or not eligible — insufficient data for confluence"),
      analyticalReferenceOnly: true,
    };
  }

  const groups = input.groups ?? [];
  const rels = input.relationships;
  const eligible = rels.filter((r) => r.eligible);
  const comparable = eligible.filter((r) => r.patternReference.available);
  const unavailableAll = rels.filter((r) => !r.patternReference.available);
  // Unavailable only because the boundary could not be projected (detection itself eligible).
  const unavailable = unavailableAll.filter((r) => r.exclusionReasons.every((x) => x === "BOUNDARY_UNAVAILABLE"));
  const excluded = rels.filter((r) => !r.eligible);
  const diagnosticHits = excluded.filter((r) => r.patternReference.available && r.withinTolerance);
  const hits = rels.filter(isSupportingHit);

  const groupCount = groups.length;
  const bullish = groups.filter((g) => g.direction === "BULLISH").length;
  const bearish = groups.filter((g) => g.direction === "BEARISH").length;
  const neutral = groups.filter((g) => g.direction === "NONE").length;
  const shared = groups.filter((g) => g.memberRelationshipIds.length > 1).length;
  const conflicted = (input.conflicts?.length ?? 0) > 0;

  const alignmentRatio = comparable.length > 0 ? groupCount / comparable.length : null;

  let mean: number | null = null;
  let n = 0;
  for (const h of hits) {
    if (typeof h.normalizedDistance === "number" && Number.isFinite(h.normalizedDistance)) {
      n += 1;
      mean = (mean ?? 0) + (h.normalizedDistance - (mean ?? 0)) / n;
    }
  }
  const precisionVals = comparable.map((r) => r.precisionOk).filter((x): x is boolean => typeof x === "boolean");
  const tickVals = comparable.map((r) => r.tickAligned).filter((x): x is boolean => typeof x === "boolean");

  let grade: MifConfluenceGrade;
  if (comparable.length === 0) {
    grade = unavailable.length > 0 ? "UNSCORED" : "INSUFFICIENT_DATA";
  } else if (conflicted) {
    grade = "CONFLICTED";
  } else if (groupCount >= input.policy.strongMinHits && (alignmentRatio ?? 0) >= input.policy.strongMinAlignmentRatio) {
    grade = "STRONG";
  } else if (groupCount >= input.policy.moderateMinHits) {
    grade = "MODERATE";
  } else if (groupCount > 0) {
    grade = "WEAK";
  } else {
    grade = "NONE";
  }

  const explanation =
    `grade=${grade}; independentSupportGroups=${groupCount}; supportingRelationships=${hits.length}; `
    + `eligibleComparisons=${comparable.length}; excludedRelationships=${excluded.length}; `
    + `diagnosticOnlyHits=${diagnosticHits.length}; unavailableRefs=${unavailable.length}; `
    + `tolRel=${input.policy.confluenceTolRel}; tolAtrMult=${input.policy.confluenceTolAtrMult}; `
    + (conflicted ? "opposing confirmed directions unresolved; " : "")
    + "analytical reference only — not a trade probability";

  return {
    grade,
    components: {
      comparisonCount: comparable.length,
      withinToleranceCount: groupCount,
      unavailableReferenceCount: unavailableAll.length,
      alignmentRatio,
      meanNormalizedDistanceAmongHits: mean,
      qualityStatus: input.qualityStatus,
      precisionOkRatio: precisionVals.length > 0 ? precisionVals.filter(Boolean).length / precisionVals.length : null,
      tickAlignedRatio: tickVals.length > 0 ? tickVals.filter(Boolean).length / tickVals.length : null,
      rawComparisonCount: input.rawComparisonCount ?? rels.length,
      uniqueRelationshipCount: rels.length,
      excludedRelationshipCount: excluded.length,
      diagnosticHitCount: diagnosticHits.length,
      independentSupportGroupCount: groupCount,
      sharedDependencyGroupCount: shared,
      bullishSupportGroupCount: bullish,
      bearishSupportGroupCount: bearish,
      neutralSupportGroupCount: neutral,
    },
    explanation,
    analyticalReferenceOnly: true,
  };
}
