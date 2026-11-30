/**
 * Engine 4D — analysis context quality attachment (Phase 2 adapter).
 * Does not authorize OpenAI; Phase 2 approvedForAiReasoning remains authoritative.
 */
import { adaptPhase2AnalysisQuality } from "../adapters/phase2-analysis.js";
import { checkE4QualityIdentity } from "../quality-reuse.js";
import type { E4LegacyIssueLike } from "../map-legacy.js";
import { isE4QualityWireEnabled } from "./flag.js";
import { attachmentFailureRest, attachmentSuccessRest } from "./serialize.js";
import type { E4QualityAttachmentRest } from "./types.js";

export const E4_ANALYSIS_PROP_SOURCE_ID = "hfm-analysis-context" as const;

export interface AttachE4AnalysisQualityInput {
  symbol: string;
  sourceId?: string;
  timeframe?: string | null;
  status?: string | null;
  errors?: readonly E4LegacyIssueLike[] | null;
  warnings?: readonly E4LegacyIssueLike[] | null;
  approvedForAiReasoning?: boolean | null;
  approvedForAiReason?: string | null;
  policyNote?: string | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  requiredTimeframesPresent?: string[] | null;
  requiredTimeframesMissing?: string[] | null;
  evaluatedAtMs?: number;
  wireEnabled?: boolean;
}

export function attachE4AnalysisQualityRest(
  input: AttachE4AnalysisQualityInput,
): E4QualityAttachmentRest | null {
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;

  try {
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const sourceId = String(input.sourceId || E4_ANALYSIS_PROP_SOURCE_ID).trim();
    if (!symbol) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY",
        "symbol required for analysis quality",
      );
    }

    const adapted = adaptPhase2AnalysisQuality({
      symbol,
      sourceId,
      timeframe: input.timeframe ?? null,
      status: input.status,
      errors: input.errors,
      warnings: input.warnings,
      approvedForAiReasoning: input.approvedForAiReasoning,
      approvedForAiReason: input.approvedForAiReason,
      policyNote: input.policyNote,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      requiredTimeframesPresent: input.requiredTimeframesPresent,
      requiredTimeframesMissing: input.requiredTimeframesMissing,
      evaluatedAtMs: input.evaluatedAtMs,
    });

    if (!adapted.ok) {
      return attachmentFailureRest(
        "E4_ADAPTER_FAILED",
        "phase2 analysis adapter failed",
        adapted.errors.map((e) => e.path),
      );
    }

    // Explicit: Phase 2 approval is never granted by Engine 4 alone.
    if (
      adapted.legacy.approvedForAiReasoning === true &&
      input.approvedForAiReasoning !== true
    ) {
      return attachmentFailureRest(
        "E4_PHASE2_GATE_INTEGRITY",
        "adapter must not invent Phase 2 approval",
      );
    }

    const id = checkE4QualityIdentity({
      quality: adapted.result,
      expectedSymbol: symbol,
      expectedSourceId: sourceId,
      expectedDataKind: "analysis_context",
      expectedQuoteVersionId: input.quoteVersionId ?? null,
      expectedSnapshotHash: input.snapshotHash ?? null,
    });
    if (!id.reusable) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY_MISMATCH",
        id.reasons.join(";") || "analysis quality identity mismatch",
        id.reasons,
      );
    }

    return attachmentSuccessRest(adapted.result);
  } catch (err) {
    return attachmentFailureRest(
      "E4_QUALITY_ATTACH_FAILED",
      err instanceof Error ? err.message : "analysis quality attach failed",
    );
  }
}
