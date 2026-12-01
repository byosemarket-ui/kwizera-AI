/**
 * Engine 4 — Phase 4B.1/4B.3 quality reuse and identity gates.
 * A stale or identity-mismatched quality result must not be treated as current.
 */
import type {
  E4DataKind,
  E4QualityReuseCheckInput,
  E4QualityReuseCheckResult,
  E4QualityResult,
} from "./types.js";
import { validateE4QualityResult } from "./validate-contract.js";

function normSymbol(s: string): string {
  return String(s || "").trim().toUpperCase();
}

function normTf(tf: string | null | undefined): string | null {
  if (tf == null || tf === "") return null;
  return String(tf).trim();
}

/**
 * Identity-only comparison (no age). Fail-closed on mismatches.
 * Missing expected fields that are also missing on quality do not fail unless
 * requireLineageIdentities is set for quoteVersionId/snapshotHash when expected is provided.
 */
export function checkE4QualityIdentity(input: {
  quality: E4QualityResult;
  expectedSymbol?: string | null;
  expectedSourceId?: string | null;
  expectedTimeframe?: string | null;
  expectedDataKind?: E4DataKind | null;
  expectedQuoteVersionId?: string | null;
  expectedSnapshotHash?: string | null;
  /** Closed-candle revision. Checked only when the caller supplies one. */
  expectedCandleRevisionId?: string | null;
}): E4QualityReuseCheckResult {
  const reasons: string[] = [];
  const shape = validateE4QualityResult(input.quality);
  if (!shape.ok) {
    return {
      reusable: false,
      reasons: shape.issues.map((i) => `malformed:${i.path}:${i.message}`),
    };
  }
  const q = input.quality;

  if (input.expectedSourceId != null && input.expectedSourceId !== "") {
    if (q.sourceId !== input.expectedSourceId || q.lineage.sourceId !== input.expectedSourceId) {
      reasons.push("sourceId_mismatch");
    }
  }

  if (input.expectedSymbol != null && input.expectedSymbol !== "") {
    if (normSymbol(q.symbol) !== normSymbol(input.expectedSymbol)) {
      reasons.push("symbol_mismatch");
    }
  }

  if (input.expectedDataKind != null) {
    if (q.dataKind !== input.expectedDataKind) {
      reasons.push("dataKind_mismatch");
    }
  }

  if (input.expectedTimeframe !== undefined) {
    if (normTf(q.timeframe) !== normTf(input.expectedTimeframe)) {
      reasons.push("timeframe_mismatch");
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

  if (input.expectedCandleRevisionId != null && input.expectedCandleRevisionId !== "") {
    const actual = q.lineage.candleIdentity?.revisionId ?? null;
    if (actual !== input.expectedCandleRevisionId) {
      reasons.push("candleRevisionId_mismatch");
    }
  }

  return { reusable: reasons.length === 0, reasons };
}

/**
 * Validate whether a prior E4QualityResult may be reused against current market-data identity.
 * Fail-closed: any mismatch or age breach ⇒ not reusable.
 */
export function checkE4QualityReusable(
  input: E4QualityReuseCheckInput,
): E4QualityReuseCheckResult {
  const id = checkE4QualityIdentity({
    quality: input.quality,
    expectedSymbol: input.expectedSymbol,
    expectedSourceId: input.expectedSourceId,
    expectedTimeframe: input.expectedTimeframe,
    expectedDataKind: input.expectedDataKind,
    expectedQuoteVersionId: input.expectedQuoteVersionId,
    expectedSnapshotHash: input.expectedSnapshotHash,
  });
  const reasons = [...id.reasons];

  if (!Number.isFinite(input.nowMs) || !Number.isFinite(input.maxQualityAgeMs) || input.maxQualityAgeMs < 0) {
    return { reusable: false, reasons: [...reasons, "invalid_reuse_window"] };
  }

  const q = input.quality;
  const age = input.nowMs - q.evaluatedAtMs;
  if (!Number.isFinite(age) || age < 0) {
    reasons.push("evaluatedAtMs_in_future_or_invalid");
  } else if (age > input.maxQualityAgeMs) {
    reasons.push(`quality_age_exceeded:${age}>${input.maxQualityAgeMs}`);
  }

  if (input.requireLineageIdentities) {
    if (!q.lineage.sourceId) reasons.push("missing_lineage_sourceId");
    if (input.expectedQuoteVersionId != null && input.expectedQuoteVersionId !== "" && !q.lineage.quoteVersionId) {
      reasons.push("missing_quoteVersionId");
    }
    if (input.expectedSnapshotHash != null && input.expectedSnapshotHash !== "" && !q.lineage.snapshotHash) {
      reasons.push("missing_snapshotHash");
    }
  }

  return { reusable: reasons.length === 0, reasons };
}
