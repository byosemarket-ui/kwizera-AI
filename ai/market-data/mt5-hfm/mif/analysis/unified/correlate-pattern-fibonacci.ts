/**
 * Pattern boundary ↔ Fibonacci level correlation (kwizera.mif.chart-analysis.v2).
 *
 * Geometric measurement and evidentiary eligibility are separate (P12-F002):
 *  - every reference × level pair is measured with safe finite arithmetic (P12-F007);
 *  - eligibility requires a CONFIRMED, CLOSED-bar, non-invalidated detection whose causal
 *    authority entry matches, with an established usable time (P12-F001/F002);
 *  - exact repeats collapse to one unique relationship (P12-F005);
 *  - nothing is rounded, no tick/pip floors are invented.
 *
 * Reference timestamp: Fibonacci impulse end (anchorB.timeSec) — structure domain, same as
 * the pattern boundary time domain. Sloped boundaries are projected there; when projection
 * inputs are invalid the reference is unavailable (never invented).
 */
import type { MifFibonacciAssessment, MifFibonacciLevel } from "../fibonacci/types.js";
import type { PatternCausalDetection } from "../patterns/authority.js";
import type {
  MifChartPatternAssessment,
  MifChartPatternBoundary,
  MifChartPatternDetection,
} from "../patterns/types.js";
import { compareBoundaryToLevel, contentDigest } from "./numeric.js";
import type {
  MifPatternFibRelationship,
  MifPatternReferencePrice,
  MifRelationshipDirection,
  MifUnifiedChartAnalysisPolicy,
} from "./types.js";

const KNOWN_PATTERN_TYPES = new Set([
  "DOUBLE_TOP",
  "DOUBLE_BOTTOM",
  "HEAD_AND_SHOULDERS",
  "INVERSE_HEAD_AND_SHOULDERS",
  "ASCENDING_TRIANGLE",
  "DESCENDING_TRIANGLE",
  "SYMMETRICAL_TRIANGLE",
]);
const KNOWN_LIFECYCLES = new Set(["FORMING", "CONFIRMED", "FAILED", "INVALIDATED"]);

function boundaryPriceAt(boundary: MifChartPatternBoundary, timeSec: number): number {
  if (boundary.kind === "horizontal" || Math.abs(boundary.slopePerSec) < 1e-18) {
    return boundary.priceAtStart;
  }
  const intercept = boundary.priceAtStart - boundary.slopePerSec * boundary.timeSecStart;
  return intercept + boundary.slopePerSec * timeSec;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function extractReferences(
  detection: MifChartPatternDetection,
  referenceTimeSec: number | null,
): MifPatternReferencePrice[] {
  const refs: MifPatternReferencePrice[] = [];
  const base = {
    detectionIdentity: detection.detectionIdentity,
    patternType: detection.patternType,
    lifecycle: detection.lifecycle,
  };
  const unavailable = (
    kind: MifPatternReferencePrice["referenceKind"],
    evaluatedAtTimeSec: number | null,
    unavailableReason: string,
  ) => refs.push({ ...base, referenceKind: kind, price: null, evaluatedAtTimeSec, available: false, unavailableReason });

  const pushBoundary = (
    kind: MifPatternReferencePrice["referenceKind"],
    boundary: MifChartPatternBoundary | null | undefined,
  ) => {
    if (boundary == null) return;
    if (referenceTimeSec == null || !Number.isFinite(referenceTimeSec)) {
      unavailable(kind, null, "reference timestamp unavailable for boundary projection");
      return;
    }
    if (
      !isObj(boundary)
      || (boundary.kind !== "horizontal" && boundary.kind !== "sloped")
      || typeof boundary.priceAtStart !== "number"
      || typeof boundary.slopePerSec !== "number"
      || typeof boundary.timeSecStart !== "number"
    ) {
      unavailable(kind, referenceTimeSec, "boundary geometry malformed");
      return;
    }
    if (
      boundary.kind === "sloped"
      && !(Number.isFinite(boundary.slopePerSec) && Number.isFinite(boundary.priceAtStart)
        && Number.isFinite(boundary.timeSecStart))
    ) {
      unavailable(kind, referenceTimeSec, "sloped boundary projection inputs invalid");
      return;
    }
    if (boundary.kind === "horizontal" && !Number.isFinite(boundary.priceAtStart)) {
      unavailable(kind, referenceTimeSec, "horizontal boundary price not finite");
      return;
    }
    const price = boundaryPriceAt(boundary, referenceTimeSec);
    if (!Number.isFinite(price)) {
      unavailable(kind, referenceTimeSec, "projected boundary price not finite");
      return;
    }
    refs.push({
      ...base,
      referenceKind: kind,
      price,
      evaluatedAtTimeSec: referenceTimeSec,
      available: true,
      unavailableReason: null,
    });
  };

  pushBoundary("NECKLINE", detection.neckline);
  pushBoundary("UPPER_BOUNDARY", detection.upperBoundary);
  pushBoundary("LOWER_BOUNDARY", detection.lowerBoundary);
  return refs;
}

interface DetectionEligibility {
  reasons: string[];
  direction: MifRelationshipDirection;
  usableUtc: number | null;
  pivotSwingIds: string[];
  patternKey: string;
}

function evaluateDetection(
  detection: MifChartPatternDetection,
  auth: PatternCausalDetection | undefined,
  cutoff: number | null,
): DetectionEligibility {
  const reasons: string[] = [];
  const pivotSwingIds = Array.isArray(detection.pivots)
    ? detection.pivots.map((p) => String(p?.swingId ?? "")).filter(Boolean).sort()
    : [];
  if (!KNOWN_PATTERN_TYPES.has(String(detection.patternType))) reasons.push("UNKNOWN_PATTERN_TYPE");
  if (!KNOWN_LIFECYCLES.has(String(detection.lifecycle))) reasons.push("UNKNOWN_LIFECYCLE");
  else if (detection.lifecycle !== "CONFIRMED") reasons.push(`LIFECYCLE_${detection.lifecycle}`);
  const conf = detection.confirmation;
  if (!isObj(conf) || conf.met !== true) reasons.push("CONFIRMATION_NOT_MET");
  else if (conf.candleState !== "CLOSED") reasons.push("CONFIRMATION_NOT_CLOSED");
  if (detection.structureInvalidated === true) reasons.push("STRUCTURE_INVALIDATED");
  if (
    !Array.isArray(detection.pivots) || detection.pivots.length === 0
    || detection.pivots.some((p) => !p || p.status !== "CONFIRMED")
  ) reasons.push("PIVOT_NOT_CONFIRMED");
  let usable: number | null = null;
  if (!auth) reasons.push("DETECTION_NOT_IN_AUTHORITY");
  else {
    if (
      auth.patternType !== detection.patternType || auth.lifecycle !== detection.lifecycle
      || contentDigest(auth.pivotSwingIds) !== contentDigest(
        Array.isArray(detection.pivots) ? detection.pivots.map((p) => p?.swingId) : [],
      )
      || (auth.patternIdentity ?? null) !== (detection.patternIdentity ?? null)
    ) reasons.push("DETECTION_AUTHORITY_MISMATCH");
    if (
      auth.usableUtc == null || !Number.isFinite(auth.usableUtc)
      || detection.usableUtc == null || detection.usableUtc !== auth.usableUtc
    ) reasons.push("USABLE_TIME_UNAVAILABLE");
    else if (cutoff == null || auth.usableUtc > cutoff) reasons.push("FUTURE_DEPENDENCY");
    else usable = auth.usableUtc;
  }
  const direction: MifRelationshipDirection = isObj(conf) && conf.met === true
    && (conf.direction === "BULLISH" || conf.direction === "BEARISH")
    ? conf.direction
    : "NONE";
  const patternKey = detection.patternIdentity
    ?? contentDigest({ t: detection.patternType, p: pivotSwingIds });
  return { reasons, direction, usableUtc: usable, pivotSwingIds, patternKey };
}

export interface CorrelationResult {
  /** Unique (de-duplicated) relationships — not yet truncated by retention bounds. */
  relationships: MifPatternFibRelationship[];
  rawComparisonCount: number;
  numericFailureCount: number;
  referenceTimeSec: number | null;
  atrUsed: number | null;
}

/**
 * Correlate pattern geometry references with Fibonacci levels.
 * Callers must have established the full source join (assess-unified-chart-analysis).
 * Does not mutate source assessments.
 */
export function correlatePatternFibonacci(input: {
  pattern: MifChartPatternAssessment;
  fibonacci: MifFibonacciAssessment;
  policy: MifUnifiedChartAnalysisPolicy;
  cutoff: number | null;
  fibonacciUsableUtc: number | null;
  impulseId: string | null;
}): CorrelationResult {
  const { pattern, fibonacci, policy } = input;
  const referenceTimeSec = fibonacci.anchorB?.timeSec ?? null;
  const rawAtr = pattern.diagnostics?.atrValue;
  const atrUsed = typeof rawAtr === "number" && Number.isFinite(rawAtr) && rawAtr > 0 ? rawAtr : null;
  const atrForMath: number | null = typeof rawAtr === "number" ? rawAtr : null;

  const levels: MifFibonacciLevel[] = [
    ...(Array.isArray(fibonacci.retracements) ? fibonacci.retracements : []),
    ...(Array.isArray(fibonacci.extensions) ? fibonacci.extensions : []),
  ];
  const authByDetection = new Map<string, PatternCausalDetection>();
  for (const d of pattern.causalAuthority?.detections ?? []) authByDetection.set(d.detectionIdentity, d);

  const patternIdentity = pattern.causalAuthority?.assessmentId ?? pattern.inputIdentity;
  const fibonacciIdentity = fibonacci.evidence?.assessmentId ?? fibonacci.inputIdentity;

  const unique = new Map<string, MifPatternFibRelationship>();
  let rawComparisonCount = 0;
  let numericFailureCount = 0;

  const insert = (rel: MifPatternFibRelationship) => {
    const prior = unique.get(rel.canonicalKey);
    if (prior) {
      prior.duplicateCount += 1;
      return;
    }
    unique.set(rel.canonicalKey, rel);
  };

  for (const detection of pattern.detections) {
    const ev = evaluateDetection(detection, authByDetection.get(detection.detectionIdentity), input.cutoff);
    const refs = extractReferences(detection, referenceTimeSec);
    for (const ref of refs) {
      const common = {
        patternReference: ref,
        patternAssessmentIdentity: patternIdentity,
        fibonacciAssessmentIdentity: fibonacciIdentity,
        sourceLifecycle: detection.lifecycle,
        direction: ev.direction,
        patternPivotSwingIds: ev.pivotSwingIds,
        duplicateCount: 1,
        dependencyGroupId: null as string | null,
      };
      if (!ref.available || ref.price == null) {
        rawComparisonCount += 1;
        const canonicalKey = contentDigest({
          p: ev.patternKey,
          lc: detection.lifecycle,
          d: ev.direction,
          ref: ref.referenceKind,
          unavailable: true,
        });
        const exclusionReasons = ["BOUNDARY_UNAVAILABLE", ...ev.reasons];
        insert({
          ...common,
          relationshipId: canonicalKey.slice(0, 32),
          canonicalKey,
          fibonacciRatio: null,
          fibonacciLevelKind: null,
          fibonacciPrice: null,
          fibonacciLevelId: null,
          absoluteDistance: null,
          effectiveTolerance: null,
          toleranceBranch: null,
          normalizedDistance: null,
          normalizationBasis: "unavailable",
          withinTolerance: false,
          numericReason: null,
          precisionOk: null,
          tickAligned: null,
          eligible: false,
          exclusionReasons,
          usableUtc: null,
        });
        continue;
      }
      for (const level of levels) {
        rawComparisonCount += 1;
        const levelKind = level?.kind === "retracement" || level?.kind === "extension" ? level.kind : null;
        const ratioOk = typeof level?.ratio === "number" && Number.isFinite(level.ratio);
        const fibonacciLevelId = levelKind && ratioOk
          ? `${input.impulseId ?? "impulse"}:${levelKind}:${String(level.ratio)}`
          : null;
        const cmp = levelKind && ratioOk
          ? compareBoundaryToLevel({
            boundaryPrice: ref.price,
            levelPrice: level.price,
            atr: atrForMath,
            tolRel: policy.confluenceTolRel,
            tolAtrMult: policy.confluenceTolAtrMult,
          })
          : ({ ok: false, reason: "PRICE_NOT_FINITE" } as const);
        const reasons = [...ev.reasons];
        let usableUtc: number | null = null;
        if (ev.usableUtc != null && input.fibonacciUsableUtc != null) {
          usableUtc = Math.max(ev.usableUtc, input.fibonacciUsableUtc);
          if (input.cutoff == null || usableUtc > input.cutoff) {
            reasons.push("FUTURE_DEPENDENCY");
            usableUtc = null;
          }
        } else if (ev.usableUtc != null) {
          reasons.push("FIBONACCI_USABLE_TIME_UNAVAILABLE");
        }
        if (!cmp.ok) {
          numericFailureCount += 1;
          reasons.push("NUMERIC_UNSUPPORTED");
        }
        const canonicalKey = contentDigest({
          p: ev.patternKey,
          lc: detection.lifecycle,
          d: ev.direction,
          ref: ref.referenceKind,
          lk: levelKind,
          r: level?.ratio,
          imp: input.impulseId,
        });
        const eligible = reasons.length === 0 && cmp.ok;
        const rel: MifPatternFibRelationship = {
          ...common,
          canonicalKey,
          relationshipId: "",
          fibonacciRatio: ratioOk ? level.ratio : null,
          fibonacciLevelKind: levelKind,
          fibonacciPrice: cmp.ok ? level.price : (Number.isFinite(level?.price) ? level.price : null),
          fibonacciLevelId,
          absoluteDistance: cmp.ok ? cmp.distance : null,
          effectiveTolerance: cmp.ok ? cmp.tolerance : null,
          toleranceBranch: cmp.ok ? cmp.toleranceBranch : null,
          normalizedDistance: cmp.ok ? cmp.normalizedDistance : null,
          normalizationBasis: cmp.ok ? cmp.normalizationBasis : "unavailable",
          withinTolerance: cmp.ok ? cmp.withinTolerance : false,
          numericReason: cmp.ok ? null : cmp.reason,
          precisionOk: typeof level?.precisionOk === "boolean" ? level.precisionOk : null,
          tickAligned: typeof level?.tickAligned === "boolean" ? level.tickAligned : null,
          eligible,
          exclusionReasons: [...new Set(reasons)].sort(),
          usableUtc: eligible ? usableUtc : null,
        };
        rel.relationshipId = contentDigest({
          k: canonicalKey,
          pp: ref.price,
          fp: rel.fibonacciPrice,
          w: rel.withinTolerance,
          e: rel.eligible,
          x: rel.exclusionReasons,
          u: rel.usableUtc,
        }).slice(0, 32);
        insert(rel);
      }
    }
  }

  const relationships = [...unique.values()].sort((a, b) =>
    a.relationshipId < b.relationshipId ? -1 : a.relationshipId > b.relationshipId ? 1 : 0
  );
  return { relationships, rawComparisonCount, numericFailureCount, referenceTimeSec, atrUsed };
}
