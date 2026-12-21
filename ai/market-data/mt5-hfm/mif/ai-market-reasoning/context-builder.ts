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

function isCriticalLimitation(text: string): boolean {
  const effective = String(text ?? "").replace(BENIGN_ANNOTATION, " ");
  return /block|missing|stale|insufficient|conflict|provider|closure|coverage|quality/i.test(
    effective,
  );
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
  const criticalEvidenceOverflow = criticalEvidence.length > MAX_CRITICAL_EVIDENCE_DETAIL;
  const criticalDetail = criticalEvidence.slice(0, MAX_CRITICAL_EVIDENCE_DETAIL);
  const criticalIdSummary = criticalEvidence.map((e) => ({
    evidenceId: e.evidenceId,
    qualityStatus: String(e.qualityStatus || ""),
    family: String(e.family || ""),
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
        && projectedHar.add(e.harmonicEvidence.assessmentId) ? {harmonicEvidence:e.harmonicEvidence} : {}),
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
  if (!hasAnyFiniteLevel) {
    knownLimitationsRaw.push("structuredLevels=LEVELS_NOT_PROVIDED");
  }
  const limitationPack = prioritizeLimitations(knownLimitationsRaw);
  const knownLimitations = limitationPack.selected;
  if (criticalEvidenceOverflow) {
    knownLimitations.unshift(
      `MANDATORY_CRITICAL_EVIDENCE_OVERFLOW count=${criticalEvidence.length} detailBudget=${MAX_CRITICAL_EVIDENCE_DETAIL}`,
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

  const contextBase = {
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
