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

function isCriticalLimitation(text: string): boolean {
  return /block|missing|stale|insufficient|conflict|provider|closure|coverage|quality/i.test(
    text,
  );
}

function prioritizeLimitations(items: readonly string[], max = MAX_CRITICAL_LIMITATIONS): string[] {
  const critical: string[] = [];
  const rest: string[] = [];
  for (const item of items) {
    if (isCriticalLimitation(item)) critical.push(item);
    else rest.push(item);
  }
  return [...critical, ...rest].slice(0, max);
}

function clip(s: string, n = MAX_NOTE): string {
  const t = String(s ?? "");
  return t.length <= n ? t : `${t.slice(0, n)}…`;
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
  // Preserve critical / late evidence markers before ordinary first-N truncation.
  const evidenceRefs = r.evidenceRefs ?? [];
  const criticalTail = evidenceRefs
    .filter((e) => {
      const quality = String(e.qualityStatus || "").toUpperCase();
      const notes = String(e.notes || "");
      return (
        quality === "BLOCKED"
        || quality === "MISSING"
        || quality === "DEGRADED"
        || /block|missing|stale|critical/i.test(notes)
      );
    })
    .slice(-12);
  const head = evidenceRefs.slice(0, Math.max(0, MAX_EVIDENCE - criticalTail.length));
  const merged = new Map<string, (typeof evidenceRefs)[number]>();
  for (const item of [...head, ...criticalTail]) merged.set(item.evidenceId, item);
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
  const evidenceSummaries = evidence.map((e: MifDetectionEvidenceRef) => ({
    evidenceId: e.evidenceId,
    family: String(e.family),
    presence: String(e.presence),
    qualityStatus: String(e.qualityStatus),
    candleState: e.candleState ?? null,
    notes: clip(e.notes ?? ""),
  }));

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
    for (const code of dq.primaryFindingCodes.slice(0, 12)) {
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
  const knownLimitations = prioritizeLimitations(knownLimitationsRaw);

  const contextBase = {
    providerId: providerIdentity.providerId,
    providerSymbol: r.providerSymbol,
    analysisTimestamp: r.processingTimestamp,
    analysisRunId: r.requestId,
    primaryTimeframe: r.primaryTimeframe,
    dataQualityStatus: r.dataQualityStatus,
    analysisStatus: r.analysisStatus,
    mtfRelation: r.mtfRelation,
    timeframeSnapshots: (r.timeframeSnapshots ?? []).map((s) => ({
      timeframe: s.timeframe,
      barCount: s.barCount,
      regimeDirection: s.regimeDirection,
      regimeStructure: s.regimeStructure,
      tipCandleState: s.tipCandleState,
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

export function isContextBlocked(ctx: MifAiReasoningContext): boolean {
  return (
    ctx.dataQualityStatus === "BLOCKED"
    || ctx.dataQualityStatus === "MISSING"
    || String(ctx.analysisStatus).startsWith("FAILED")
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
