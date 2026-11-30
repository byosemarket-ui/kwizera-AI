/**
 * Engine 4 — Phase 4B.6 Charts Intelligence shadow hook (observational).
 * Must not alter legacy Charts / Phase 2 decisions.
 */
import { adaptPhase2AnalysisQuality } from "../adapters/phase2-analysis.js";
import type { E4ShadowRecord } from "./types.js";
import {
  buildE4ShadowEvaluation,
  buildNotComparableShadowRecord,
  mapLegacyStatusToPolicyDecision,
  runE4ShadowEvaluationIsolated,
} from "./evaluate.js";
import { recordE4ShadowEvaluation } from "./store.js";

export interface ChartsIntelligenceShadowInput {
  symbol: string;
  sourceId?: string;
  timeframe?: string | null;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  quoteVersionId?: string | null;
  phase2: {
    status?: string | null;
    errors?: readonly { code?: string; message?: string; severity?: string }[] | null;
    warnings?: readonly { code?: string; message?: string; severity?: string }[] | null;
    approvedForAiReasoning?: boolean | null;
    approvedForAiReason?: string | null;
    policyNote?: string | null;
  };
  /** Legacy Charts / prep / orchestration status label. */
  legacyStatus: string | null;
  legacyNotes?: string[];
  candleFormation?: "forming" | "closed" | "unknown" | null;
  evaluatedAtMs?: number;
}

/**
 * Run Engine 4 shadow evaluation for Charts Intelligence.
 * Never throws; never authorizes/blocks the legacy path.
 */
export function runChartsIntelligenceE4Shadow(
  input: ChartsIntelligenceShadowInput,
): { record: E4ShadowRecord | null; diagnostic: string } {
  const isolated = runE4ShadowEvaluationIsolated(() => {
    const sourceId = String(input.sourceId || "charts-intelligence").trim() || "charts-intelligence";
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const adapted = adaptPhase2AnalysisQuality({
      symbol,
      sourceId,
      timeframe: input.timeframe ?? null,
      status: input.phase2.status,
      errors: input.phase2.errors,
      warnings: input.phase2.warnings,
      approvedForAiReasoning: input.phase2.approvedForAiReasoning,
      approvedForAiReason: input.phase2.approvedForAiReason,
      policyNote: input.phase2.policyNote,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      evaluatedAtMs: input.evaluatedAtMs,
    });

    if (!adapted.ok) {
      return buildNotComparableShadowRecord({
        consumerId: "charts_intelligence",
        identity: {
          symbol: symbol || null,
          timeframe: input.timeframe ?? null,
          dataKind: "analysis_context",
          sourceId,
          quoteVersionId: input.quoteVersionId ?? null,
          snapshotHash: input.snapshotHash ?? null,
          snapshotId: input.snapshotId ?? null,
        },
        legacy: {
          status: input.legacyStatus,
          mappedDecision: mapLegacyStatusToPolicyDecision(input.legacyStatus),
          notes: [
            ...(input.legacyNotes ?? []),
            ...adapted.errors.map((e) => `adapter:${e.path}:${e.message}`),
          ],
          approvedForAiReasoning: input.phase2.approvedForAiReasoning ?? null,
        },
        reasons: adapted.errors.map((e) => `${e.path}:${e.message}`),
        evaluatedAtMs: input.evaluatedAtMs,
      });
    }

    return buildE4ShadowEvaluation({
      consumerId: "charts_intelligence",
      dataKind: "analysis_context",
      symbol,
      timeframe: input.timeframe ?? null,
      sourceId,
      sources: [
        {
          sourceLabel: "phase2",
          quality: adapted.result,
        },
      ],
      freshness: adapted.result.freshness,
      integrity: adapted.result.integrity,
      completeness: adapted.result.completeness,
      lineage: {
        sourceId,
        quoteVersionId: adapted.result.lineage.quoteVersionId ?? input.quoteVersionId ?? null,
        snapshotHash: adapted.result.lineage.snapshotHash ?? input.snapshotHash ?? null,
        snapshotId: adapted.result.lineage.snapshotId ?? input.snapshotId ?? null,
      },
      legacy: {
        status: input.legacyStatus,
        mappedDecision: mapLegacyStatusToPolicyDecision(input.legacyStatus),
        notes: [
          ...(input.legacyNotes ?? []),
          `phase2Approval=${adapted.legacy.approvedForAiReasoning}`,
        ],
        approvedForAiReasoning: adapted.legacy.approvedForAiReasoning,
      },
      expectedIdentity: {
        quoteVersionId: input.quoteVersionId ?? null,
        snapshotHash: input.snapshotHash ?? null,
      },
      phase2Approval: {
        approvedForAiReasoning: adapted.legacy.approvedForAiReasoning,
        approvedForAiReason: adapted.legacy.approvedForAiReason,
      },
      candleFormation: input.candleFormation,
      evaluatedAtMs: input.evaluatedAtMs,
    });
  }, recordE4ShadowEvaluation);

  if (!isolated.record) {
    return {
      record: null,
      diagnostic: `e4shadow:ERROR:${isolated.buildError ?? "unknown"}`,
    };
  }
  const r = isolated.record;
  return {
    record: r,
    diagnostic: `e4shadow:${r.comparisonOutcome}:policy=${r.policyDecision}:legacy=${r.legacy.status}:qid=${r.qualityId ?? "none"}`,
  };
}
