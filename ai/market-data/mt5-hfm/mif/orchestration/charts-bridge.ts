/**
 * Charts-facing Phase 3 interface.
 * Charts must not import individual MIF engines — use this bridge only.
 */
import type { HfmAnalysisMultiTfSnapshot } from "../../analysis/types.js";
import { runChartsIntelligenceE4Shadow } from "../../engine4/shadow/charts-intelligence.js";
import {
  MIF_ORCHESTRATION_DEADLINE_MS,
  MIF_ORCHESTRATION_TF_PACK,
} from "./contracts.js";
import { runHfmIntelligenceOrchestration } from "./run-orchestration.js";
import type { MifOrchestrationResult } from "./types.js";

export interface HfmChartsIntelligenceRequest {
  snapshot: HfmAnalysisMultiTfSnapshot;
  correlationId?: string | null;
  deadlineMs?: number;
}

/**
 * Clean Charts → MIF orchestration entry.
 * Fail-open: returns FAILED/SKIPPED/PARTIAL without throwing on ordinary errors.
 * Persists OD run/candidates linked to the Charts snapshot (async).
 *
 * STEP 4B.6 — Engine 4 shadow evaluation is observational only and cannot
 * authorize/block the legacy Charts Intelligence path.
 */
export async function runChartsIntelligenceOrchestration(
  input: HfmChartsIntelligenceRequest,
): Promise<MifOrchestrationResult> {
  const result = await runHfmIntelligenceOrchestration({
    snapshot: input.snapshot,
    correlationId: input.correlationId,
    timeframePack: MIF_ORCHESTRATION_TF_PACK,
    deadlineMs: input.deadlineMs ?? MIF_ORCHESTRATION_DEADLINE_MS,
  });

  // Shadow-only: isolated store; additive diagnostic warning only (never changes status/actions).
  let shadowDiagnostic: string | null = null;
  try {
    const snap = input.snapshot;
    const dq = snap.dataQuality;
    const shadow = runChartsIntelligenceE4Shadow({
      symbol: snap.symbol,
      sourceId: `charts:${snap.snapshotId}`,
      timeframe: snap.chartTimeframeAtStart ?? null,
      snapshotId: snap.snapshotId,
      snapshotHash: snap.snapshotHash,
      phase2: {
        status: dq?.status ?? null,
        errors: dq?.errors ?? [],
        warnings: dq?.warnings ?? [],
        approvedForAiReasoning: dq?.approvedForAiReasoning ?? false,
        policyNote: dq?.policyNote ?? null,
      },
      legacyStatus: dq?.status ?? result.orchestrationStatus,
      legacyNotes: [
        `orchestrationStatus=${result.orchestrationStatus}`,
        `phase2Approved=${dq?.approvedForAiReasoning === true}`,
        "shadowDoesNotAuthorizeOrBlock=true",
      ],
    });
    shadowDiagnostic = shadow.diagnostic;
  } catch {
    // Intentionally swallow — shadow must not affect legacy orchestration.
  }

  if (!shadowDiagnostic) return result;
  return {
    ...result,
    warnings: [...result.warnings, shadowDiagnostic],
  };
}
