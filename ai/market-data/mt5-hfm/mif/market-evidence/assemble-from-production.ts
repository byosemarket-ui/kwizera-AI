import {getEconomicDecision} from "../analysis/external-market-intelligence/economic-decision.js";
/**
 * Phase 2 — assemble a bounded Market Evidence Package from production pipeline outputs.
 * Does not re-run engines. Does not call OpenAI. Analytical packaging only.
 */
import type { MifOpportunityRankingRun } from "../opportunity-ranking/types.js";
import type { MifProbabilityBundle } from "../probability-intelligence/types.js";
import type { MifProductionIntegrationResult } from "../production-integration/types.js";
import type { MifStrategyEligibilityResult } from "../strategy-intelligence/types.js";
import { narrowHarmonicApplicability, rescopeHarmonicEvidence, type MifTypedHarmonicEvidence } from "../analysis/harmonics/index.js";
import { MIF_MARKET_EVIDENCE_MAX_ITEMS } from "./contracts.js";
import { assembleMarketEvidencePackage } from "./package.js";
import type { MifMarketEvidencePackage, MifUnifiedMarketEvidence } from "./types.js";
import {
  adaptDetectionEvidenceRefToEvidence,
  adaptOpportunityCandidateToEvidence,
  adaptProbabilityBundleToEvidence,
  adaptProductionResultToEvidence,
  adaptRankingRunToEvidence,
  adaptStrategyEligibilityToEvidence,
} from "./adapters/index.js";

export interface AssembleFromProductionInput {
  result: MifProductionIntegrationResult;
  rankingRun?: MifOpportunityRankingRun | null;
  probabilityBundles?: readonly MifProbabilityBundle[] | null;
  eligibility?: readonly MifStrategyEligibilityResult[] | null;
  analysisId?: string | null;
  snapshotId?: string | null;
  snapshotIdSourceVerified?: boolean;
  /** Extra pre-adapted items (e.g. structure/fib from callers). */
  extraItems?: readonly MifUnifiedMarketEvidence[];
}

/**
 * Package production + optional ranking/probability/eligibility into validated evidence.
 * Caps at MIF_MARKET_EVIDENCE_MAX_ITEMS after dedupe.
 */
export function assembleEvidenceFromProduction(
  input: AssembleFromProductionInput,
): MifMarketEvidencePackage {
  const analysisId = input.analysisId ?? input.result.requestId ?? null;
  const runId = input.result.persistence?.runId ?? null;
  const snapshotId = input.snapshotId ?? null;
  const opts = {
    analysisId,
    runId,
    snapshotId,
  };

  // Phase 01: catalog evidence refs first so truncation preserves groundable IDs
  // (tc.regime, etc.) and ABSENT presence remains visible to Charts AI.
  const items: MifUnifiedMarketEvidence[] = [];
  const projected = new Set<string>();
  const projectedUnified = new Set<string>();
  for (const ref of input.result.evidenceRefs ?? []) {
    const proof = ref.family === "FIBONACCI" ? input.result.timeframeSnapshots?.find(s =>
      s.fibonacciEvidence?.assessmentId === ref.sourceAssessmentId && s.timeframe === ref.timeframe)?.fibonacciEvidence : undefined;
    const harProof = ref.family === "HARMONIC_PATTERN" ? input.result.timeframeSnapshots?.find(s =>
      s.harmonicEvidence?.assessmentId === ref.sourceAssessmentId && s.timeframe === ref.timeframe)?.harmonicEvidence : undefined;
    if (proof && projected.has(proof.assessmentId)) continue;
    if (proof) projected.add(proof.assessmentId);
    if (harProof && projected.has(harProof.assessmentId)) continue;
    if (harProof) projected.add(harProof.assessmentId);
    items.push(
      adaptDetectionEvidenceRefToEvidence(ref, {
        providerSymbol: input.result.providerSymbol,
        observedAt: input.result.processingTimestamp,
        analysisId,
        runId,
        snapshotId,
      }),
    );
    if (proof) items[items.length-1]!.fibonacciEvidence = proof;
    // P13-F037: the ref's narrower decision wins over the snapshot projection.
    const har = harProof ? ref.harmonicEvidence ?? harProof : ref.harmonicEvidence;
    if (har) {
      items[items.length-1]!.harmonicEvidence = rescopeHarmonicEvidence(har, "UME",
        !har.eligible ? null : !harProof ? "NOT_EFFECTIVE_IN_PRODUCTION_CONTEXT" : ref.presence !== "PRESENT" ? "EVIDENCE_NOT_PRESENT" : null);
    }
    // P12-F010: one typed Unified reference per assessment — a repeated ref never re-counts it.
    if (ref.unifiedEvidence && !projectedUnified.has(ref.unifiedEvidence.assessmentId)) {
      projectedUnified.add(ref.unifiedEvidence.assessmentId);
      items[items.length-1]!.unifiedEvidence = ref.unifiedEvidence;
    }
  }

  items.push(adaptProductionResultToEvidence(input.result, opts));

  for (const cand of input.result.detection?.candidates ?? []) {
    items.push(adaptOpportunityCandidateToEvidence(cand, opts));
  }

  if (input.rankingRun) {
    items.push(...adaptRankingRunToEvidence(input.rankingRun, opts));
  }

  for (const bundle of input.probabilityBundles ?? []) {
    items.push(adaptProbabilityBundleToEvidence(bundle, opts));
  }

  for (const el of input.eligibility ?? []) {
    items.push(
      adaptStrategyEligibilityToEvidence(el, {
        providerSymbol: input.result.providerSymbol,
        observedAt: input.result.processingTimestamp,
        analysisId,
        runId,
        snapshotId,
        timeframe: input.result.primaryTimeframe,
      }),
    );
  }

  if (input.extraItems?.length) {
    items.push(...input.extraItems.map((extra) => {
      const h: MifTypedHarmonicEvidence | undefined = extra.harmonicEvidence;
      if (!h) return extra;
      // Caller-supplied harmonic items must match the decision made for this run.
      const own = input.result.timeframeSnapshots?.find((s) => s.timeframe === h.timeframe)?.harmonicEvidence?.applicability;
      const bound = own && h.eligible === true && own.sourceAssessmentId === h.assessmentId && own.effectiveEligible
        ? narrowHarmonicApplicability(own, "UME") : null;
      if (bound) return { ...extra, harmonicEvidence: rescopeHarmonicEvidence({ ...h, applicability: bound }, "UME") };
      return { ...extra, direction: "NEUTRAL" as const, harmonicEvidence: rescopeHarmonicEvidence(h, "UME", "NOT_EFFECTIVE_IN_PRODUCTION_CONTEXT") };
    }));
  }

  const economic=getEconomicDecision(input.result);
  if(economic && !items.some(item=>item.evidenceId===economic.evidence.evidenceId))items.push(economic.evidence);
  const refCount = input.result.evidenceRefs?.length ?? 0;
  return assembleMarketEvidencePackage({
    items: items.slice(0, MIF_MARKET_EVIDENCE_MAX_ITEMS * 2),
    analysisId,
    runId,
    snapshotId,
    snapshotIdSourceVerified: input.snapshotIdSourceVerified === true,
    providerSymbol: input.result.providerSymbol,
    limitations: [
      "Charts Analyze Now packages production evidenceRefs with stable catalog evidenceIds",
      "ABSENT presence means missing/insufficient — not directional opposition",
      ...(refCount === 0
        ? ["Per-TF technical assessments must be supplied via evidenceRefs or extraItems when needed"]
        : [`productionEvidenceRefsIncluded=${refCount}`]),
    ],
  });
}
