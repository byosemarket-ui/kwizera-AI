/**
 * Engine 4 — Phase 4B.6 MIF orchestration shadow hook (observational).
 * Preserves original MIF status/findings; does not create a competing gate.
 */
import { adaptMifAssessmentQuality } from "../adapters/mif-assessment.js";
import type { E4MifAssessmentLike } from "../map-legacy.js";
import type { E4ShadowRecord } from "./types.js";
import {
  buildE4ShadowEvaluation,
  buildNotComparableShadowRecord,
  mapLegacyStatusToPolicyDecision,
  runE4ShadowEvaluationIsolated,
} from "./evaluate.js";
import { recordE4ShadowEvaluation } from "./store.js";

export interface MifOrchestrationShadowInput {
  symbol: string;
  sourceId?: string;
  timeframe?: string | null;
  snapshotId?: string | null;
  snapshotHash?: string | null;
  quoteVersionId?: string | null;
  assessment: E4MifAssessmentLike;
  /** Legacy MIF / orchestration status. */
  legacyStatus: string | null;
  legacyNotes?: string[];
  candleFormation?: "forming" | "closed" | "unknown" | null;
  evaluatedAtMs?: number;
}

/**
 * Run Engine 4 shadow evaluation for MIF orchestration.
 * Never throws; never authorizes/blocks the legacy MIF path.
 */
export function runMifOrchestrationE4Shadow(
  input: MifOrchestrationShadowInput,
): { record: E4ShadowRecord | null; diagnostic: string } {
  const isolated = runE4ShadowEvaluationIsolated(() => {
    const sourceId = String(input.sourceId || "mif-orchestration").trim() || "mif-orchestration";
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const adapted = adaptMifAssessmentQuality({
      symbol,
      sourceId,
      timeframe: input.timeframe ?? null,
      assessment: input.assessment,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      evaluatedAtMs: input.evaluatedAtMs,
    });

    if (!adapted.ok) {
      return buildNotComparableShadowRecord({
        consumerId: "mif_orchestration",
        identity: {
          symbol: symbol || null,
          timeframe: input.timeframe ?? null,
          dataKind: "mtf_snapshot",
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
        },
        reasons: adapted.errors.map((e) => `${e.path}:${e.message}`),
        evaluatedAtMs: input.evaluatedAtMs,
      });
    }

    return buildE4ShadowEvaluation({
      consumerId: "mif_orchestration",
      dataKind: "mtf_snapshot",
      symbol,
      timeframe: input.timeframe ?? null,
      sourceId,
      sources: [
        {
          sourceLabel: "mif",
          quality: adapted.result,
        },
      ],
      freshness: adapted.result.freshness,
      integrity: adapted.result.integrity,
      lineage: {
        sourceId,
        quoteVersionId: adapted.result.lineage.quoteVersionId ?? input.quoteVersionId ?? null,
        snapshotHash: adapted.result.lineage.snapshotHash ?? input.snapshotHash ?? null,
        snapshotId: adapted.result.lineage.snapshotId ?? input.snapshotId ?? null,
      },
      legacy: {
        status: input.legacyStatus ?? adapted.legacy.mifStatusPreserved,
        mappedDecision: mapLegacyStatusToPolicyDecision(
          input.legacyStatus ?? adapted.legacy.mifStatusPreserved,
        ),
        notes: [
          ...(input.legacyNotes ?? []),
          `mifStatusPreserved=${adapted.legacy.mifStatusPreserved}`,
          `statusOnlyFallback=${adapted.legacy.usedStatusOnlyFallback}`,
          "notPhysicalFeedUnavailableClaim=true",
          "notCompetingAiApprovalGate=true",
        ],
      },
      expectedIdentity: {
        quoteVersionId: input.quoteVersionId ?? null,
        snapshotHash: input.snapshotHash ?? null,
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
