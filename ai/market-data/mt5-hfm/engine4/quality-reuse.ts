/**
 * Engine 4 — Phase 4B.1 quality reuse gate.
 * A stale or identity-mismatched quality result must not be treated as current.
 */
import type {
  E4QualityReuseCheckInput,
  E4QualityReuseCheckResult,
} from "./types.js";
import { validateE4QualityResult } from "./validate-contract.js";

/**
 * Validate whether a prior E4QualityResult may be reused against current market-data identity.
 * Fail-closed: any mismatch or age breach ⇒ not reusable.
 */
export function checkE4QualityReusable(
  input: E4QualityReuseCheckInput,
): E4QualityReuseCheckResult {
  const reasons: string[] = [];
  const shape = validateE4QualityResult(input.quality);
  if (!shape.ok) {
    return {
      reusable: false,
      reasons: shape.issues.map((i) => `malformed:${i.path}:${i.message}`),
    };
  }

  const q = input.quality;
  if (!Number.isFinite(input.nowMs) || !Number.isFinite(input.maxQualityAgeMs) || input.maxQualityAgeMs < 0) {
    return { reusable: false, reasons: ["invalid_reuse_window"] };
  }

  const age = input.nowMs - q.evaluatedAtMs;
  if (!Number.isFinite(age) || age < 0) {
    reasons.push("evaluatedAtMs_in_future_or_invalid");
  } else if (age > input.maxQualityAgeMs) {
    reasons.push(`quality_age_exceeded:${age}>${input.maxQualityAgeMs}`);
  }

  if (input.expectedSourceId != null && input.expectedSourceId !== "") {
    if (q.sourceId !== input.expectedSourceId || q.lineage.sourceId !== input.expectedSourceId) {
      reasons.push("sourceId_mismatch");
    }
  }

  if (input.expectedSymbol != null && input.expectedSymbol !== "") {
    if (q.symbol !== String(input.expectedSymbol).trim().toUpperCase()) {
      reasons.push("symbol_mismatch");
    }
  }

  if (input.expectedQuoteVersionId != null && input.expectedQuoteVersionId !== "") {
    if ((q.lineage.quoteVersionId ?? null) !== input.expectedQuoteVersionId) {
      reasons.push("quoteVersionId_mismatch");
    }
  }

  if (input.expectedSnapshotHash != null && input.expectedSnapshotHash !== "") {
    if ((q.lineage.snapshotHash ?? null) !== input.expectedSnapshotHash) {
      reasons.push("snapshotHash_mismatch");
    }
  }

  return { reusable: reasons.length === 0, reasons };
}
