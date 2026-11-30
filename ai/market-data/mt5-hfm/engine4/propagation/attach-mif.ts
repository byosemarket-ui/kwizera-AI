/**
 * Engine 4D — MIF assessment quality attachment.
 * Does not change MIF decision authority (VALID/WARNING/DEGRADED/BLOCKED/MISSING).
 */
import { adaptMifAssessmentQuality } from "../adapters/mif-assessment.js";
import { checkE4QualityIdentity } from "../quality-reuse.js";
import type { E4MifAssessmentLike } from "../map-legacy.js";
import { isE4QualityWireEnabled } from "./flag.js";
import { attachmentFailureRest, attachmentSuccessRest } from "./serialize.js";
import type { E4QualityAttachmentRest } from "./types.js";

export const E4_MIF_PROP_SOURCE_ID = "hfm-mif-assessment" as const;

export interface AttachE4MifQualityInput {
  symbol: string;
  sourceId?: string;
  timeframe?: string | null;
  assessment?: E4MifAssessmentLike | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
  wireEnabled?: boolean;
}

export function attachE4MifQualityRest(
  input: AttachE4MifQualityInput,
): E4QualityAttachmentRest | null {
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;

  try {
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const sourceId = String(input.sourceId || E4_MIF_PROP_SOURCE_ID).trim();
    if (!symbol) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY",
        "symbol required for MIF quality",
      );
    }
    if (!input.assessment || typeof input.assessment !== "object") {
      return attachmentFailureRest(
        "E4_QUALITY_UNAVAILABLE",
        "MIF assessment evidence missing — quality not invented",
      );
    }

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
      return attachmentFailureRest(
        "E4_ADAPTER_FAILED",
        "mif assessment adapter failed",
        adapted.errors.map((e) => e.path),
      );
    }

    const id = checkE4QualityIdentity({
      quality: adapted.result,
      expectedSymbol: symbol,
      expectedSourceId: sourceId,
      expectedQuoteVersionId: input.quoteVersionId ?? null,
      expectedSnapshotHash: input.snapshotHash ?? null,
    });
    if (!id.reusable) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY_MISMATCH",
        id.reasons.join(";") || "mif quality identity mismatch",
        id.reasons,
      );
    }

    return attachmentSuccessRest(adapted.result);
  } catch (err) {
    return attachmentFailureRest(
      "E4_QUALITY_ATTACH_FAILED",
      err instanceof Error ? err.message : "mif quality attach failed",
    );
  }
}
