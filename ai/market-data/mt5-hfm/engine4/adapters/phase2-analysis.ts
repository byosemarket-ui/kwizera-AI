/**
 * Engine 4 — Phase 4B.5 Phase 2 analysis-quality adapter (pure).
 * Does not replace evaluateAnalysisDataQuality.
 * Preserves approvedForAiReasoning / approvedForAiReason; missing approval ≠ approval.
 */
import {
  mapLegacyIssueToE4Finding,
  mapPhase2QualityStatusToE4,
  mapPhase2ReportToE4Findings,
  type E4LegacyIssueLike,
} from "../map-legacy.js";
import type { E4AdapterResult, E4QualityFinding } from "../types.js";
import {
  adapterFail,
  defaultFreshness,
  defaultIntegrity,
  finalizeAdapter,
  requireIdentity,
} from "./common.js";

export const E4_ADAPTER_PHASE2_ID = "engine4.adapter.phase2.analysis.v1" as const;

export interface AdaptPhase2AnalysisInput {
  symbol: string;
  sourceId: string;
  timeframe?: string | null;
  status?: string | null;
  errors?: readonly E4LegacyIssueLike[] | null;
  warnings?: readonly E4LegacyIssueLike[] | null;
  /** Existing Phase 2 gate — preserved; never inferred from Engine 4 VALID. */
  approvedForAiReasoning?: boolean | null;
  approvedForAiReason?: string | null;
  policyNote?: string | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
  requiredTimeframesPresent?: string[] | null;
  requiredTimeframesMissing?: string[] | null;
}

export type E4Phase2AdapterLegacy = {
  phase2Status: string | null;
  approvedForAiReasoning: boolean;
  approvedForAiReason: string | null;
  policyNote: string | null;
  /** Explicit: Engine 4 VALID does not grant Phase 2 approval. */
  e4ValidDoesNotImplyPhase2Approval: true;
  phase2EvaluatorNotReplaced: true;
};

/**
 * Adapt Phase 2 analysis data-quality report into E4QualityResult + preserved approval fields.
 */
export function adaptPhase2AnalysisQuality(
  input: AdaptPhase2AnalysisInput,
): E4AdapterResult<E4Phase2AdapterLegacy> {
  const idFail = requireIdentity(E4_ADAPTER_PHASE2_ID, input);
  if (idFail) return idFail;
  if (!input || typeof input !== "object") {
    return adapterFail(E4_ADAPTER_PHASE2_ID, [{ path: "$", message: "input required" }]);
  }

  const symbol = String(input.symbol).trim().toUpperCase();
  const sourceId = String(input.sourceId).trim();

  const mapped = mapPhase2ReportToE4Findings({
    status: input.status,
    errors: input.errors,
    warnings: input.warnings,
  });

  // Fail-closed interpretation of approval: missing/undefined ⇒ false (not approved).
  const approvedForAiReasoning = input.approvedForAiReasoning === true;
  const approvedForAiReason =
    input.approvedForAiReason != null && String(input.approvedForAiReason).trim()
      ? String(input.approvedForAiReason)
      : input.policyNote != null
        ? String(input.policyNote)
        : null;

  let findings: E4QualityFinding[] = mapped.findings.map((f) => ({
    ...f,
    evidenceRefs: {
      ...f.evidenceRefs,
      phase2Status: input.status != null ? String(input.status) : null,
      phase2ApprovedForAiReasoning: approvedForAiReasoning,
      e4ValidDoesNotImplyPhase2Approval: true,
    },
  }));

  // Status-only Phase 2 reports: findings are primary for createE4QualityResult rollup.
  if (findings.length === 0) {
    const statusMapped = mapPhase2QualityStatusToE4(input.status);
    if (statusMapped !== "VALID") {
      const code =
        statusMapped === "STALE"
          ? "STALE_QUOTE"
          : statusMapped === "INCOMPLETE"
            ? "MISSING_TIMEFRAME"
            : statusMapped === "INVALID"
              ? "INVALID_OHLC"
              : statusMapped === "UNAVAILABLE"
                ? "FEED_UNAVAILABLE"
                : "E4_UNKNOWN_LEGACY";
      findings = [
        {
          ...mapLegacyIssueToE4Finding({
            code,
            severity: statusMapped === "DEGRADED" ? "degraded" : "blocking",
            message: `Phase 2 status-only ${String(input.status)} → ${statusMapped}`,
            symbol,
          }),
          evidenceRefs: {
            phase2Status: input.status != null ? String(input.status) : null,
            statusOnlyFallback: true,
            phase2ApprovedForAiReasoning: approvedForAiReasoning,
            e4ValidDoesNotImplyPhase2Approval: true,
          },
        },
      ];
      if (statusMapped === "DEGRADED") {
        findings[0] = {
          ...findings[0]!,
          statusContribution: "DEGRADED",
          blockingDefault: false,
        };
      }
    }
  }

  const legacy: E4Phase2AdapterLegacy = {
    phase2Status: input.status != null ? String(input.status) : null,
    approvedForAiReasoning,
    approvedForAiReason,
    policyNote: input.policyNote != null ? String(input.policyNote) : null,
    e4ValidDoesNotImplyPhase2Approval: true,
    phase2EvaluatorNotReplaced: true,
  };

  return finalizeAdapter({
    adapterId: E4_ADAPTER_PHASE2_ID,
    dataKind: "analysis_context",
    symbol,
    timeframe: input.timeframe ?? null,
    sourceId,
    evaluatedAtMs: input.evaluatedAtMs,
    findings,
    freshness: defaultFreshness({
      feedAvailability: "AVAILABLE",
      feedProcessStates: ["LIVE"],
    }),
    completeness: {
      requiredTimeframesPresent: [...(input.requiredTimeframesPresent ?? [])],
      requiredTimeframesMissing: [...(input.requiredTimeframesMissing ?? [])],
      candleCountByTf: {},
      missingBarRatioByTf: {},
      partialSnapshot: (input.requiredTimeframesMissing ?? []).length > 0,
    },
    integrity: defaultIntegrity({ sourceIdPreserved: true }),
    lineage: {
      providerId: "HFM_MT5",
      sourceId,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
    },
    legacy,
  });
}
