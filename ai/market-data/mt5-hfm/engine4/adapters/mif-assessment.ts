/**
 * Engine 4 — Phase 4B.5 MIF 5B.2 assessment adapter (pure).
 * Prefers detailed findings; status-only BLOCKED is not physical feed outage proof.
 * Does not create a competing MIF AI approval gate.
 */
import { mapMifAssessmentToE4Findings, type E4MifAssessmentLike } from "../map-legacy.js";
import type { E4AdapterResult } from "../types.js";
import {
  adapterFail,
  defaultFreshness,
  defaultIntegrity,
  finalizeAdapter,
  requireIdentity,
} from "./common.js";

export const E4_ADAPTER_MIF_ID = "engine4.adapter.mif.assessment.v1" as const;

export interface AdaptMifAssessmentInput {
  symbol: string;
  sourceId: string;
  timeframe?: string | null;
  assessment?: E4MifAssessmentLike | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
}

export type E4MifAdapterLegacy = {
  mifStatusPreserved: string | null;
  usedStatusOnlyFallback: boolean;
  assessmentId: string | null;
  inputIdentity: string | null;
  providerSymbol: string | null;
  notPhysicalFeedUnavailableClaim: true;
  notCompetingAiApprovalGate: true;
  doesNotApproveAiReasoning: true;
};

/**
 * Adapt MIF 5B.2 assessment (step1/unified-like) into E4QualityResult.
 */
export function adaptMifAssessmentQuality(
  input: AdaptMifAssessmentInput,
): E4AdapterResult<E4MifAdapterLegacy> {
  const idFail = requireIdentity(E4_ADAPTER_MIF_ID, input);
  if (idFail) return idFail;
  if (!input || typeof input !== "object") {
    return adapterFail(E4_ADAPTER_MIF_ID, [{ path: "$", message: "input required" }]);
  }
  if (input.assessment == null || typeof input.assessment !== "object") {
    return adapterFail(E4_ADAPTER_MIF_ID, [
      { path: "assessment", message: "assessment required (fail-closed)" },
    ]);
  }

  const symbol = String(input.symbol).trim().toUpperCase();
  const sourceId = String(input.sourceId).trim();
  const mapped = mapMifAssessmentToE4Findings(input.assessment);

  const findings = mapped.findings.map((f) => ({
    ...f,
    evidenceRefs: {
      ...f.evidenceRefs,
      notCompetingAiApprovalGate: true,
      engine4IsCanonicalAggregationOwner: true,
    },
  }));

  const legacy: E4MifAdapterLegacy = {
    mifStatusPreserved: mapped.mifStatusPreserved,
    usedStatusOnlyFallback: mapped.usedStatusOnlyFallback,
    assessmentId:
      input.assessment.assessmentId != null ? String(input.assessment.assessmentId) : null,
    inputIdentity:
      input.assessment.inputIdentity != null ? String(input.assessment.inputIdentity) : null,
    providerSymbol:
      input.assessment.providerSymbol != null
        ? String(input.assessment.providerSymbol)
        : null,
    notPhysicalFeedUnavailableClaim: true,
    notCompetingAiApprovalGate: true,
    doesNotApproveAiReasoning: true,
  };

  return finalizeAdapter({
    adapterId: E4_ADAPTER_MIF_ID,
    dataKind: "mtf_snapshot",
    symbol,
    timeframe: input.timeframe ?? null,
    sourceId,
    evaluatedAtMs: input.evaluatedAtMs,
    findings,
    freshness: defaultFreshness({
      feedAvailability:
        mapped.derivedStatus === "UNAVAILABLE" && mapped.usedStatusOnlyFallback
          ? "UNKNOWN"
          : mapped.derivedStatus === "UNAVAILABLE"
            ? "UNAVAILABLE"
            : "AVAILABLE",
      feedProcessStates: ["LIVE"],
    }),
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
