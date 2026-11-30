/**
 * Engine 4D — MIF assessment quality attachment.
 * Engine 4E — additive e4Policy (MIF consumer; observational when flag OFF).
 * Does not change MIF decision authority (VALID/WARNING/DEGRADED/BLOCKED/MISSING).
 */
import { adaptMifAssessmentQuality } from "../adapters/mif-assessment.js";
import { checkE4QualityIdentity } from "../quality-reuse.js";
import type { E4MifAssessmentLike } from "../map-legacy.js";
import { attachE4PolicyWire } from "./attach-policy.js";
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

    const rest = attachmentSuccessRest(adapted.result);
    if (!rest.e4Quality) return rest;
    const e4Policy = attachE4PolicyWire({
      quality: adapted.result,
      consumer: "mif_orchestration",
      capability: "mif_display_existing",
      expectedSymbol: symbol,
      expectedSourceId: sourceId,
      expectedTimeframe: input.timeframe ?? null,
      expectedQuoteVersionId: input.quoteVersionId ?? null,
      expectedSnapshotHash: input.snapshotHash ?? null,
      mifNativeStatus:
        input.assessment && typeof input.assessment === "object"
          ? (input.assessment as { status?: string | null }).status ?? null
          : null,
      wireEnabled: input.wireEnabled,
    });
    return { ...rest, e4Policy };
  } catch (err) {
    return attachmentFailureRest(
      "E4_QUALITY_ATTACH_FAILED",
      err instanceof Error ? err.message : "mif quality attach failed",
    );
  }
}
