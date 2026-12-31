import {getEconomicDecision} from "../analysis/external-market-intelligence/economic-decision.js";
/**
 * Phase 5E Step 3 — canonical bounded reasoning context from MIF production outputs.
 * Deterministic. Does not invent evidence, prices, or probabilities.
 */
import { createHash } from "node:crypto";
import { stableSerialize } from "../quality/stable-identity.js";
import type { MifProductionIntegrationResult } from "../production-integration/types.js";
import type { MifOpportunityCandidate, MifDetectionEvidenceRef } from "../opportunity-detection/types.js";
import type { MifOpportunityRankingRun } from "../opportunity-ranking/types.js";
import { extractLevelsFromCandidateNotes } from "../production-integration/outcome-evaluation.js";
import type { MifProbabilityBundle } from "../probability-intelligence/types.js";
import { MIF_AI_MARKET_REASONING_CONTEXT_VERSION } from "./contracts.js";
import { evaluateHfmMt5ProviderIdentity } from "./provider-identity.js";
import type { MifAiReasoningContext } from "./types.js";
import { rescopeHarmonicEvidence } from "../analysis/harmonics/consumer-applicability.js";
import { deepTechnicalReuseClass, projectDeepTechnicalPressure, projectDeepTechnicalSupport, projectDeepTechnicalTime } from "../analysis/deep-technical-intelligence/support-projection.js";

const MAX_EVIDENCE = 80;
const MAX_CANDIDATES = 20;
const MAX_NOTE = 240;
const MAX_CRITICAL_LIMITATIONS = 24;
const MAX_CRITICAL_EVIDENCE_DETAIL = 12;

const STRUCTURED_CRITICAL_STATUSES = new Set([
  "BLOCKED",
  "MISSING",
  "DEGRADED",
  "INVALID",
  "UNAVAILABLE",
  "INSUFFICIENT",
]);

function clip(s: string, n = MAX_NOTE): string {
  const t = String(s ?? "");
  return t.length <= n ? t : `${t.slice(0, n)}…`;
}

/**
 * P12-F014 — benign status annotations (`dataQualityStatus=VALID`, `hasConflict=false`,
 * `conflictKind=none`, ...) name a risk word but report a healthy value. They are neutralized
 * before the critical-keyword test so they never consume the mandatory critical-evidence budget.
 * A genuine blocker (`dataQualityStatus=BLOCKED`, `hasConflict=true`, `relation=CONFLICT`) still matches.
 */
const BENIGN_ANNOTATION =
  /\b[A-Za-z_]*(?:quality|conflict|coverage|stale|missing|blocked?|provider|closure|insufficient)[A-Za-z_]*\s*[=:]\s*(?:VALID|OK|PASS|PASSED|PRESENT|COMPLETE|COMPLETED|CURRENT|FRESH|NONE|NO|FALSE|0)\b/gi;

/**
 * P12-F014 (final) — positive boolean attributes (`lifecycleCoverageComplete=true`,
 * `providerAvailable=true`) report a healthy value for a name that merely contains a risk word.
 * Names that themselves denote a defect (missing/stale/blocked/insufficient/conflict/gap/incomplete/
 * unavailable/not/no) are excluded, so `missingCoverage=true` or `incompleteClosure=true` still match.
 */
const BENIGN_POSITIVE_TRUE =
  /\b(?![A-Za-z_]*(?:missing|stale|blocked?|insufficient|conflict|gap|incomplete|unavailable|not|no[A-Z_]))[A-Za-z_]*(?:coverage|closure|complete|provider|quality|available|usable)[A-Za-z_]*\s*[=:]\s*(?:TRUE|YES|1)\b/gi;

function isCriticalLimitation(text: string): boolean {
  const effective = String(text ?? "").replace(BENIGN_ANNOTATION, " ").replace(BENIGN_POSITIVE_TRUE, " ");
  return /block|missing|stale|insufficient|conflict|provider|closure|coverage|quality/i.test(
    effective,
  );
}

/**
 * Stable identity of the underlying condition a critical evidence row reports.
 * Opaque hashes and identity assignments may be normalized so equivalent duplicate
 * references group. Decision-relevant prices, revisions, cutoffs, counts, timeframe,
 * engine, lifecycle and direction stay in the key.
 */
export function criticalConditionKey(e: {
  family?: string | null;
  qualityStatus?: string | null;
  notes?: string | null;
  timeframe?: string | null;
  sourceEngine?: string | null;
  candleState?: string | null;
  timeframeRole?: string | null;
  evidenceClass?: string | null;
}): string {
  const notes = String(e.notes ?? "")
    .toLowerCase()
    .replace(/\b[0-9a-f]{12,}\b/g, "#")
    .replace(/\b(?:id|assessmentid|inputidentity|observationrevisionkey|admissionlineageidentity|snapshotref|sourcerecordid)\s*[=:]\s*[^;\s]+/g, (match) => match.replace(/([=:]\s*)[^;\s]+$/, "$1#"))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  return [
    String(e.family ?? ""),
    String(e.qualityStatus ?? "").toUpperCase(),
    String(e.timeframe ?? "").toUpperCase(),
    String(e.sourceEngine ?? ""),
    String(e.candleState ?? "").toUpperCase(),
    String(e.timeframeRole ?? ""),
    String(e.evidenceClass ?? ""),
    notes,
  ].join("|");
}

function isStructuredCriticalEvidence(e: {
  qualityStatus?: string | null;
  notes?: string | null;
}): boolean {
  const quality = String(e.qualityStatus || "").toUpperCase();
  if (STRUCTURED_CRITICAL_STATUSES.has(quality)) return true;
  return isCriticalLimitation(String(e.notes || ""));
}

/**
 * Preserve every critical item ahead of ordinary ones. When critical count exceeds
 * `max`, keep a complete structured summary of all critical ids/codes and mark overflow.
 */
function prioritizeLimitations(
  items: readonly string[],
  max = MAX_CRITICAL_LIMITATIONS,
): { selected: string[]; overflow: boolean; mandatorySummary: string[] } {
  const critical: string[] = [];
  const rest: string[] = [];
  for (const item of items) {
    if (isCriticalLimitation(item)) critical.push(item);
    else rest.push(item);
  }
  const overflow = critical.length > max;
  const mandatorySummary = critical.map((c, i) => `CRITICAL[${i}]=${clip(c, 120)}`);
  if (overflow) {
    // Fit: overflow marker + as many critical lines as remain in budget (never drop the marker).
    const marker = `MANDATORY_BLOCKER_OVERFLOW count=${critical.length} budget=${max}`;
    const room = Math.max(0, max - 1);
    return {
      selected: [marker, ...critical.slice(0, room)],
      overflow: true,
      mandatorySummary,
    };
  }
  return {
    selected: [...critical, ...rest].slice(0, max),
    overflow: false,
    mandatorySummary,
  };
}

export interface BuildAiReasoningContextInput {
  result: MifProductionIntegrationResult;
  rankingRun?: MifOpportunityRankingRun | null;
  probabilityBundle?: MifProbabilityBundle | null;
  focusCandidateId?: string | null;
}

export function buildMifAiReasoningContext(
  input: BuildAiReasoningContextInput,
): MifAiReasoningContext {
  const r = input.result;
  const providerIdentity = evaluateHfmMt5ProviderIdentity([r, { providerId: r.providerId }]);
  if (!providerIdentity.ok) {
    throw new Error(`${providerIdentity.code}: ${providerIdentity.message}`);
  }
  // Preserve ALL structured-critical evidence ids; detail rows remain budgeted.
  const evidenceRefs = r.evidenceRefs ?? [];
  const seenCritical = new Set<string>();
  const criticalEvidence = evidenceRefs.filter((e) => {
    if (!isStructuredCriticalEvidence(e)) return false;
    // P12-F014: a repeated evidenceId is one blocker, not several.
    if (seenCritical.has(e.evidenceId)) return false;
    seenCritical.add(e.evidenceId);
    return true;
  });
  const ordinaryEvidence = evidenceRefs.filter((e) => !isStructuredCriticalEvidence(e));
  // P12-F014 (final): the mandatory budget counts DISTINCT blocking conditions, not evidence ids.
  // Strategy-scoped evidence (bo.regime, pb.regime, rg.regime, ...) that reports the same family,
  // status and note is ONE underlying missing fact; every id stays listed (nothing is dropped) but
  // it consumes the budget once. Different families/statuses/notes remain independent conditions.
  const conditionGroups = new Map<string, number>();
  const groupOf = (e: (typeof criticalEvidence)[number]): number => {
    const key = criticalConditionKey(e);
    let g = conditionGroups.get(key);
    if (g === undefined) { g = conditionGroups.size; conditionGroups.set(key, g); }
    return g;
  };
  const criticalGroupIndex = criticalEvidence.map((e) => groupOf(e));
  const criticalConditionCount = conditionGroups.size;
  const criticalEvidenceOverflow = criticalConditionCount > MAX_CRITICAL_EVIDENCE_DETAIL;
  const seenGroup = new Set<number>();
  const criticalDetail = criticalEvidence.filter((_e, i) => {
    const g = criticalGroupIndex[i]!;
    if (seenGroup.has(g) || g >= MAX_CRITICAL_EVIDENCE_DETAIL) return false;
    seenGroup.add(g);
    return true;
  });
  const criticalIdSummary = criticalEvidence.map((e, i) => ({
    evidenceId: e.evidenceId,
    qualityStatus: String(e.qualityStatus || ""),
    family: String(e.family || ""),
    conditionGroup: criticalGroupIndex[i]!,
  }));
  const detailBudget = Math.max(0, MAX_EVIDENCE - criticalDetail.length);
  const head = ordinaryEvidence.slice(0, detailBudget);
  const merged = new Map<string, (typeof evidenceRefs)[number]>();
  for (const item of [...criticalDetail, ...head]) merged.set(item.evidenceId, item);
  const evidence = [...merged.values()].slice(0, MAX_EVIDENCE);
  let candidates = (r.detection?.candidates ?? []) as MifOpportunityCandidate[];
  if (input.focusCandidateId) {
    candidates = candidates.filter((c) => c.candidateId === input.focusCandidateId);
  }
  candidates = candidates.slice(0, MAX_CANDIDATES);

  const focusCand = candidates[0] ?? null;
  const extractedLevels = focusCand
    ? extractLevelsFromCandidateNotes({
        invalidationConditions: focusCand.invalidationConditions,
        requiredConfirmations: focusCand.requiredConfirmations,
        thesis: focusCand.thesis,
        rationale: focusCand.rationale,
      })
    : { entryPrice: null, targetPrice: null, invalidationPrice: null };
  const hasAnyFiniteLevel = [extractedLevels.entryPrice, extractedLevels.targetPrice, extractedLevels.invalidationPrice]
    .some((v) => typeof v === "number" && Number.isFinite(v));
  const structuredLevels: MifAiReasoningContext["structuredLevels"] = {
    entryPrice: extractedLevels.entryPrice ?? null,
    targetPrice: extractedLevels.targetPrice ?? null,
    invalidationPrice: extractedLevels.invalidationPrice ?? null,
    source: hasAnyFiniteLevel ? "CANDIDATE_NOTES" : "NONE",
    hasAnyFinite: hasAnyFiniteLevel,
    candidateId: focusCand?.candidateId ?? null,
  };
  const projectedFib = new Set<string>();
  const projectedHar = new Set<string>();
  const projectedUni = new Set<string>();
  const evidenceSummaries = evidence.map((e: MifDetectionEvidenceRef) => {
    const measurements = Array.isArray(e.measurements) ? e.measurements : [];
    const graphIdentity =
      measurements.find((m) => m.id === "canonicalGraphIdentity")?.value
      ?? null;
    const consumedSeries =
      measurements.find((m) => m.id === "consumedSeriesContentIdentity")?.value
      ?? null;
    const availability =
      measurements.find((m) => m.id === "primaryAvailabilityStatus")?.value
      ?? null;
    const producerHints =
      candlestickProducerHints(String(e.family), measurements)
      ?? chartPatternProducerHints(String(e.family), measurements);
    return {
      evidenceId: e.evidenceId,
      family: String(e.family),
      presence: String(e.presence),
      qualityStatus: String(e.qualityStatus),
      candleState: e.candleState ?? null,
      notes: clip(e.notes ?? ""),
      // Producer assessment / input identity — required for regime/MIF HTTP grounding.
      sourceAssessmentId:
        typeof e.sourceAssessmentId === "string" && e.sourceAssessmentId
          ? e.sourceAssessmentId
          : null,
      sourceInputIdentity:
        typeof e.sourceInputIdentity === "string" && e.sourceInputIdentity
          ? e.sourceInputIdentity
          : null,
      // P02-F005 — retain typed structural identity from production measurements.
      canonicalGraphIdentity:
        graphIdentity != null ? String(graphIdentity) : null,
      consumedSeriesContentIdentity:
        consumedSeries != null ? String(consumedSeries) : null,
      primaryAvailabilityStatus:
        availability != null ? String(availability) : null,
      ...(e.fibonacciEvidence && !projectedFib.has(e.fibonacciEvidence.assessmentId)
        && projectedFib.add(e.fibonacciEvidence.assessmentId) ? {fibonacciEvidence:e.fibonacciEvidence} : {}),
      ...(e.harmonicEvidence && !projectedHar.has(e.harmonicEvidence.assessmentId)
        && projectedHar.add(e.harmonicEvidence.assessmentId) ? {harmonicEvidence:rescopeHarmonicEvidence(e.harmonicEvidence, "AI_CONTEXT",
          e.presence !== "PRESENT" && e.harmonicEvidence.eligible ? "EVIDENCE_NOT_PRESENT" : null)} : {}),
      ...(e.unifiedEvidence && !projectedUni.has(e.unifiedEvidence.assessmentId)
        && projectedUni.add(e.unifiedEvidence.assessmentId) ? {unifiedEvidence:e.unifiedEvidence} : {}),
      ...(producerHints ? { producerHints } : {}),
    };
  });

  const availableEvidenceIds = evidenceSummaries.map((e) => e.evidenceId).sort();

  const rankingTop =
    input.rankingRun?.rankings?.slice(0, 20).map((x) => ({
      candidateId: x.candidateId,
      strategyId: String(x.strategyId),
      rankPosition: x.rankPosition,
      overallScore: x.overallScore,
      scoreBand: x.scoreBand,
      rankingEligibility: x.rankingEligibility,
    }))
    ?? r.ranking?.top
    ?? [];

  const bundle = input.probabilityBundle;
  const probRow = r.probabilityIntelligence?.top?.find(
    (t) => !input.focusCandidateId || t.candidateId === input.focusCandidateId,
  );

  const knownLimitationsRaw: string[] = [];
  if (r.dataQualityStatus === "WARNING" || r.dataQualityStatus === "DEGRADED") {
    knownLimitationsRaw.push(`dataQualityStatus=${r.dataQualityStatus}`);
  }
  if (r.dataQualityStatus === "BLOCKED" || r.dataQualityStatus === "MISSING") {
    knownLimitationsRaw.push(`dataQualityBlocked=${r.dataQualityStatus}`);
  }
  const dq = r.dataQualityDiagnostics;
  if (dq?.primaryFindingCodes?.length) {
    // Do not pre-truncate before prioritizeLimitations — overflow must be detected.
    for (const code of dq.primaryFindingCodes) {
      knownLimitationsRaw.push(`qualityFinding=${code}`);
    }
  }
  if (bundle?.probability.probability == null) {
    knownLimitationsRaw.push(
      `probability=${bundle?.probability.sampleStatus ?? probRow?.sampleStatus ?? "null"} (null≠zero)`,
    );
  }
  knownLimitationsRaw.push("rankingScore≠probability");
  knownLimitationsRaw.push("AI_must_not_invent_prices_or_evidence_ids");
  if (!r.deepTechnicalIntelligence) {
    knownLimitationsRaw.push("deepTechnicalIntelligence=MISSING");
    knownLimitationsRaw.push(...(r.warnings ?? []).filter((w) => String(w).startsWith("DTI_STORED_READBACK_REFUSED=")));
  } else {
    knownLimitationsRaw.push("DTI_confluence_is_not_win_probability");
    knownLimitationsRaw.push(...(r.deepTechnicalIntelligence.marketFreshness?.limitations ?? []));
    if (r.deepTechnicalIntelligence.confluence.singleSourceLimitation === true) {
      knownLimitationsRaw.push("DTI_SINGLE_INDEPENDENT_SOURCE_is_not_full_confluence");
    }
    if (r.deepTechnicalIntelligence.directionalConclusion && r.deepTechnicalIntelligence.directionalConclusion !== "SUPPORTED") {
      knownLimitationsRaw.push(`DTI_directionalConclusion=${r.deepTechnicalIntelligence.directionalConclusion}`);
    }
    if (r.deepTechnicalIntelligence.harmonicOutcome === "NO_MATCH") {
      knownLimitationsRaw.push("DTI_harmonicOutcome=NO_MATCH_not_confirmed_directional");
    }
  }
  if (!hasAnyFiniteLevel) {
    knownLimitationsRaw.push("structuredLevels=LEVELS_NOT_PROVIDED");
  }
  // Identical limitation strings are one limitation.
  const limitationPack = prioritizeLimitations([...new Set(knownLimitationsRaw)]);
  const knownLimitations = limitationPack.selected;
  if (criticalEvidenceOverflow) {
    knownLimitations.unshift(
      `MANDATORY_CRITICAL_EVIDENCE_OVERFLOW count=${criticalConditionCount} evidenceIds=${criticalEvidence.length} detailBudget=${MAX_CRITICAL_EVIDENCE_DETAIL}`,
    );
  }
  // Always retain complete structured critical id list (bounded message size via clip).
  if (criticalIdSummary.length) {
    knownLimitations.push(
      `mandatoryCriticalEvidenceIds=${criticalIdSummary
        .map((c) => `${c.evidenceId}:${c.qualityStatus || "UNKNOWN"}`)
        .join(",")}`,
    );
  }
  if (limitationPack.overflow) {
    knownLimitations.push(
      `mandatoryBlockerSummary=${limitationPack.mandatorySummary.join("|")}`,
    );
  }

  for (const row of r.timeframeSnapshots ?? []) {
    const proof = row.fibonacciEvidence;
    if (proof && !projectedFib.has(proof.assessmentId)) knownLimitations.push(
      "Fibonacci omitted "+proof.assessmentId+" "+proof.lifecycle+" ratios="+proof.levels.map(l=>l.ratio).join(","));
  }
  const mandatoryContextIncomplete =
    limitationPack.overflow || criticalEvidenceOverflow;

  const economic=getEconomicDecision(r);
  const contextBase = {
    ...(economic?{economicContext:economic.projection}:{}),
    providerId: providerIdentity.providerId,
    providerSymbol: r.providerSymbol,
    analysisTimestamp: r.processingTimestamp,
    analysisRunId: r.requestId,
    primaryTimeframe: r.primaryTimeframe,
    dataQualityStatus: r.dataQualityStatus,
    analysisStatus: r.analysisStatus,
    mtfRelation: r.mtfRelation,
    mandatoryContextIncomplete,
    mandatoryCriticalEvidence: criticalIdSummary,
    mandatoryConditionCount: criticalConditionCount,
    timeframeSnapshots: (r.timeframeSnapshots ?? []).map((s) => ({
      timeframe: s.timeframe,
      barCount: s.barCount,
      regimeDirection: s.regimeDirection,
      regimeStructure: s.regimeStructure,
      tipCandleState: s.tipCandleState,
      // Dimensional regime fields when present on snapshot (explicit absence otherwise).
      regimeVolatility: (s as { regimeVolatility?: string | null }).regimeVolatility ?? null,
      regimeBreakoutState: (s as { regimeBreakoutState?: string | null }).regimeBreakoutState ?? null,
      regimeLimitations: (s as { regimeLimitations?: readonly string[] | null }).regimeLimitations ?? null,
    })),
    availableEvidenceIds,
    evidenceSummaries,
    candidates: candidates.map((c) => ({
      candidateId: c.candidateId,
      strategyId: String(c.strategyId),
      direction: String(c.direction),
      status: String(c.status),
      thesis: clip(c.thesis),
      supportingEvidenceIds: c.supportingEvidenceIds,
      conflictingEvidenceIds: c.conflictingEvidenceIds,
      invalidationConditions: c.invalidationConditions,
      knownLimitations: c.knownLimitations,
    })),
    structuredLevels,
    ranking: {
      rankingRunId: r.ranking?.rankingRunId ?? input.rankingRun?.rankingRunId ?? null,
      rankedCount: r.ranking?.rankedCount ?? input.rankingRun?.rankedCount ?? 0,
      top: rankingTop,
      isWinProbability: false as const,
    },
    probability: bundle
      ? {
          assessmentId: bundle.probability.assessmentId,
          candidateId: bundle.probability.candidateId,
          probability: bundle.probability.probability,
          rawEmpiricalFrequency: bundle.probability.rawEmpiricalFrequency,
          sampleStatus: bundle.probability.sampleStatus,
          calibrationStatus: bundle.probability.calibrationStatus,
          reliabilityStatus: bundle.probability.reliabilityStatus,
          targetEvent: bundle.probability.targetEvent,
          isWinProbability: bundle.probability.isWinProbability,
          limitations: bundle.probability.limitations,
        }
      : probRow
      ? {
          assessmentId: null,
          candidateId: probRow.candidateId,
          probability: probRow.probability,
          rawEmpiricalFrequency: null,
          sampleStatus: probRow.sampleStatus,
          calibrationStatus: probRow.calibrationStatus,
          reliabilityStatus: probRow.reliabilityStatus,
          targetEvent: null,
          isWinProbability: probRow.isWinProbability,
          limitations: [],
        }
      : null,
    evidenceIntelligence: bundle
      ? {
          assessmentId: bundle.evidence.assessmentId,
          supportingCount: bundle.evidence.supporting.length,
          contradictingCount: bundle.evidence.contradicting.length,
          missing: bundle.evidence.missing,
          explanation: clip(bundle.evidence.explanation, 400),
        }
      : null,
    contextSummary: (r.contextSummary as Record<string, unknown>) ?? null,
    deepTechnical: r.deepTechnicalIntelligence
      ? {
          assessmentId: r.deepTechnicalIntelligence.assessmentId,
          inputIdentity: r.deepTechnicalIntelligence.inputIdentity,
          primaryTimeframe: r.deepTechnicalIntelligence.primaryTimeframe,
          evaluationScope: r.deepTechnicalIntelligence.evaluationScope ?? null,
          analyticalDirection: r.deepTechnicalIntelligence.analyticalDirection ?? r.deepTechnicalIntelligence.overallTrendDirection,
          directionalConclusion: r.deepTechnicalIntelligence.directionalConclusion ?? null,
          agreementState: r.deepTechnicalIntelligence.agreementState ?? null,
          confluenceGrade: r.deepTechnicalIntelligence.confluence.grade,
          directionalScore: r.deepTechnicalIntelligence.confluence.directionalScore,
          coverage: r.deepTechnicalIntelligence.confluence.coverage?.configuredCoverage ?? null,
          singleSourceLimitation: r.deepTechnicalIntelligence.confluence.singleSourceLimitation === true,
          harmonicOutcome: r.deepTechnicalIntelligence.harmonicOutcome ?? null,
          evidenceQuality: r.deepTechnicalIntelligence.evidenceQuality,
          support: projectDeepTechnicalSupport(r.deepTechnicalIntelligence),
          time: projectDeepTechnicalTime(r.deepTechnicalIntelligence),
          pressure: projectDeepTechnicalPressure(r.deepTechnicalIntelligence),
          independentSourceCount: r.deepTechnicalIntelligence.confluence?.coverage?.independentDependencyGroupCount ?? null,
          decisionTimeReuse: deepTechnicalReuseClass(r.deepTechnicalIntelligence),
          marketFreshness: r.deepTechnicalIntelligence.marketFreshness?.classification ?? null,
          currentLiveEvidenceEligible: r.deepTechnicalIntelligence.marketFreshness?.currentLiveEvidenceEligible === true,
          withholdingReasons: r.deepTechnicalIntelligence.withholdingReasons ?? [],
          isWinProbability: false as const,
        }
      : null,
    knownLimitations,
  };

  const contextIdentity = createHash("sha256")
    .update(
      stableSerialize({
        ...contextBase,
        contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
      }),
    )
    .digest("hex");

  return {
    contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
    contextIdentity,
    ...contextBase,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
  };
}

const CHART_PATTERN_WIRE_MEASUREMENT_IDS = new Set([
  "patternType",
  "lifecycle",
  "confirmationDirection",
  "evaluationScope",
  "swingLineage",
  "patternIdentity",
  "correlationGroupId",
  "geometryAvailableAtSec",
  "necklinePrice",
  "necklineTimeSec",
  "pivotRoles",
]);

const CSP_WIRE_MEASUREMENT_IDS = new Set([
  "geometryInterpretation",
  "confirmedEligible",
  "currentEligible",
  "currentFresh",
  "tipPublicationRole",
  "evaluationScope",
  "patternEventIdentities",
  "primaryDependencyRevisionKeys",
  "dependencyGeometriesJson",
  "occurrenceOpenUtcSec",
  "occurrenceCloseUtcSec",
  "availabilityComplete",
  "maxDependencyAvailableAtUtcSec",
  "tipBody",
  "tipRange",
  "tipLowerWick",
  "tipUpperWick",
]);

function chartPatternProducerHints(
  family: string,
  measurements: readonly { id: string; value: unknown }[],
): Record<string, unknown> | null {
  if (family !== "GEOMETRIC_PATTERN" && family !== "CHART_PATTERN") return null;
  if (!measurements.length) return null;
  const hints: Record<string, unknown> = {};
  for (const m of measurements) {
    if (CHART_PATTERN_WIRE_MEASUREMENT_IDS.has(m.id)) hints[m.id] = m.value;
  }
  return Object.keys(hints).length > 0 ? hints : null;
}

function candlestickProducerHints(
  family: string,
  measurements: readonly { id: string; value: unknown }[],
): Record<string, unknown> | null {
  if (family !== "CANDLESTICK_PATTERN" || !measurements.length) return null;
  const hints: Record<string, unknown> = {};
  for (const m of measurements) {
    if (CSP_WIRE_MEASUREMENT_IDS.has(m.id)) {
      hints[m.id] = m.value;
    }
  }
  return Object.keys(hints).length > 0 ? hints : null;
}

export function isContextBlocked(ctx: MifAiReasoningContext): boolean {
  return (
    ctx.dataQualityStatus === "BLOCKED"
    || ctx.dataQualityStatus === "DEGRADED"
    || ctx.dataQualityStatus === "MISSING"
    || String(ctx.analysisStatus).startsWith("FAILED")
    // Overflow of mandatory blockers / critical evidence → withhold dispatch.
    || Boolean((ctx as { mandatoryContextIncomplete?: boolean }).mandatoryContextIncomplete)
  );
}

export function isContextInsufficient(ctx: MifAiReasoningContext): boolean {
  return (
    ctx.evidenceSummaries.length === 0
    && ctx.candidates.length === 0
    && !ctx.ranking
    && !ctx.probability
  );
}
