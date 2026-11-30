/**
 * Engine 4 — Phase 4B.3 central quality aggregation (pure).
 * No network, DB, scheduling, or consumer-policy side effects.
 */
import { createE4QualityResult } from "./create-quality-result.js";
import { checkE4QualityIdentity, checkE4QualityReusable } from "./quality-reuse.js";
import type {
  E4AggregateQualityInput,
  E4AggregateQualityResult,
  E4AggregationSource,
  E4QualityFinding,
  E4QualityResult,
} from "./types.js";
import { assertFindingShape } from "./validate-contract.js";

function stableSerialize(value: unknown): string {
  return JSON.stringify(value, (_key, v) => {
    if (v === undefined) return undefined;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const obj = v as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) sorted[k] = obj[k];
      return sorted;
    }
    return v;
  });
}

function findingDedupeKey(f: E4QualityFinding): string {
  return stableSerialize({
    code: f.code,
    severity: f.severity,
    statusContribution: f.statusContribution,
    message: f.message,
    affectedFields: [...f.affectedFields].sort(),
    evidenceRefs: f.evidenceRefs,
    blockingDefault: f.blockingDefault,
  });
}

/** Deterministic sort for stable aggregation across input order variants of duplicates. */
function compareFindings(a: E4QualityFinding, b: E4QualityFinding): number {
  return findingDedupeKey(a).localeCompare(findingDedupeKey(b));
}

function cloneFinding(f: E4QualityFinding): E4QualityFinding {
  return {
    code: f.code,
    severity: f.severity,
    statusContribution: f.statusContribution,
    message: f.message,
    affectedFields: [...f.affectedFields],
    evidenceRefs: { ...f.evidenceRefs },
    blockingDefault: f.blockingDefault,
  };
}

function normalizeSymbol(s: string): string {
  return String(s || "").trim().toUpperCase();
}

function normalizeTf(tf: string | null | undefined): string | null {
  if (tf == null || tf === "") return null;
  return String(tf).trim();
}

function validateSourceIdentity(
  scope: E4AggregateQualityInput,
  q: E4QualityResult,
  path: string,
  errors: Array<{ path: string; message: string }>,
): void {
  if (normalizeSymbol(q.symbol) !== normalizeSymbol(scope.symbol)) {
    errors.push({ path, message: `symbol mismatch ${q.symbol} != ${scope.symbol}` });
  }
  if (q.sourceId !== scope.sourceId || q.lineage.sourceId !== scope.sourceId) {
    errors.push({ path, message: `sourceId mismatch ${q.sourceId}` });
  }
  if (q.dataKind !== scope.dataKind) {
    errors.push({ path, message: `dataKind mismatch ${q.dataKind} != ${scope.dataKind}` });
  }
  const scopeTf = normalizeTf(scope.timeframe);
  const qTf = normalizeTf(q.timeframe);
  if (scopeTf !== qTf) {
    errors.push({ path, message: `timeframe mismatch ${String(q.timeframe)} != ${String(scope.timeframe)}` });
  }
  const scopeQv = scope.lineage.quoteVersionId ?? null;
  const qQv = q.lineage.quoteVersionId ?? null;
  if (scopeQv != null && scopeQv !== "" && qQv != null && qQv !== "" && scopeQv !== qQv) {
    errors.push({ path, message: `quoteVersionId mismatch ${qQv} != ${scopeQv}` });
  }
  const scopeHash = scope.lineage.snapshotHash ?? null;
  const qHash = q.lineage.snapshotHash ?? null;
  if (scopeHash != null && scopeHash !== "" && qHash != null && qHash !== "" && scopeHash !== qHash) {
    errors.push({ path, message: `snapshotHash mismatch` });
  }
}

function collectFindingsFromSource(
  source: E4AggregationSource,
  scope: E4AggregateQualityInput,
  path: string,
  errors: Array<{ path: string; message: string }>,
): E4QualityFinding[] {
  const out: E4QualityFinding[] = [];
  if (!source.sourceLabel || !String(source.sourceLabel).trim()) {
    errors.push({ path: `${path}.sourceLabel`, message: "sourceLabel required" });
  }
  if (source.quality) {
    validateSourceIdentity(scope, source.quality, `${path}.quality`, errors);
    for (let i = 0; i < source.quality.findings.length; i++) {
      const f = source.quality.findings[i]!;
      const shape = assertFindingShape(f);
      if (!shape.ok) {
        for (const issue of shape.issues) {
          errors.push({ path: `${path}.quality.findings[${i}].${issue.path}`, message: issue.message });
        }
        continue;
      }
      const cloned = cloneFinding(f);
      cloned.evidenceRefs = {
        ...cloned.evidenceRefs,
        aggregationSourceLabel: source.sourceLabel,
        parentQualityId: source.quality.qualityId,
      };
      out.push(cloned);
    }
  }
  if (source.findings) {
    for (let i = 0; i < source.findings.length; i++) {
      const f = source.findings[i]!;
      const shape = assertFindingShape(f);
      if (!shape.ok) {
        for (const issue of shape.issues) {
          errors.push({ path: `${path}.findings[${i}].${issue.path}`, message: issue.message });
        }
        continue;
      }
      const cloned = cloneFinding(f);
      cloned.evidenceRefs = {
        ...cloned.evidenceRefs,
        aggregationSourceLabel: source.sourceLabel,
      };
      out.push(cloned);
    }
  }
  return out;
}

/**
 * Deduplicate exact findings (same code+severity+status+message+evidence+fields).
 * Distinct evidence with the same reason code is preserved.
 */
export function dedupeE4Findings(
  findings: readonly E4QualityFinding[],
): { findings: E4QualityFinding[]; deduplicatedCount: number } {
  const sorted = [...findings].map(cloneFinding).sort(compareFindings);
  const out: E4QualityFinding[] = [];
  const seen = new Set<string>();
  let deduplicatedCount = 0;
  for (const f of sorted) {
    const key = findingDedupeKey(f);
    if (seen.has(key)) {
      deduplicatedCount += 1;
      continue;
    }
    seen.add(key);
    out.push(f);
  }
  return { findings: out, deduplicatedCount };
}

/**
 * Aggregate multiple validated finding sources into one immutable E4QualityResult.
 */
export function aggregateE4Quality(
  input: E4AggregateQualityInput,
): E4AggregateQualityResult {
  const errors: Array<{ path: string; message: string }> = [];

  if (!input || typeof input !== "object") {
    return { ok: false, errors: [{ path: "$", message: "aggregation input required" }] };
  }
  if (!Array.isArray(input.sources) || input.sources.length === 0) {
    errors.push({ path: "sources", message: "at least one source required" });
  }
  if (!String(input.symbol || "").trim()) {
    errors.push({ path: "symbol", message: "symbol required" });
  }
  if (!String(input.sourceId || "").trim()) {
    errors.push({ path: "sourceId", message: "sourceId required" });
  }
  if (!input.lineage || typeof input.lineage !== "object") {
    errors.push({ path: "lineage", message: "lineage required" });
  } else if (!String(input.lineage.sourceId || "").trim()) {
    errors.push({ path: "lineage.sourceId", message: "lineage.sourceId required" });
  } else if (input.lineage.sourceId !== input.sourceId) {
    errors.push({
      path: "lineage.sourceId",
      message: "lineage.sourceId must equal sourceId",
    });
  }

  if (input.priorQuality) {
    const idCheck = checkE4QualityIdentity({
      quality: input.priorQuality,
      expectedSymbol: input.symbol,
      expectedSourceId: input.sourceId,
      expectedTimeframe: input.timeframe ?? null,
      expectedDataKind: input.dataKind,
      expectedQuoteVersionId: input.lineage.quoteVersionId ?? null,
      expectedSnapshotHash: input.lineage.snapshotHash ?? null,
    });
    if (!idCheck.reusable) {
      for (const r of idCheck.reasons) {
        errors.push({ path: "priorQuality", message: r });
      }
    }
    if (input.priorReuse) {
      const reuse = checkE4QualityReusable({
        quality: input.priorQuality,
        nowMs: input.priorReuse.nowMs,
        maxQualityAgeMs: input.priorReuse.maxQualityAgeMs,
        expectedSymbol: input.symbol,
        expectedSourceId: input.sourceId,
        expectedTimeframe: input.timeframe ?? null,
        expectedDataKind: input.dataKind,
        expectedQuoteVersionId: input.lineage.quoteVersionId ?? null,
        expectedSnapshotHash: input.lineage.snapshotHash ?? null,
        requireLineageIdentities: true,
      });
      if (!reuse.reusable) {
        for (const r of reuse.reasons) {
          // Avoid duplicate identity reasons already recorded
          if (idCheck.reasons.includes(r)) continue;
          errors.push({ path: "priorQuality", message: r });
        }
      }
    }
  }

  const collected: E4QualityFinding[] = [];
  const sourceLabels: string[] = [];
  (input.sources ?? []).forEach((src, i) => {
    sourceLabels.push(String(src.sourceLabel || `source_${i}`));
    collected.push(...collectFindingsFromSource(src, input, `sources[${i}]`, errors));
  });

  if (errors.length) {
    return { ok: false, errors };
  }

  const { findings, deduplicatedCount } = dedupeE4Findings(collected);

  try {
    const result = createE4QualityResult({
      dataKind: input.dataKind,
      symbol: input.symbol,
      timeframe: input.timeframe ?? null,
      sourceId: input.sourceId,
      evaluatedAt: input.evaluatedAt,
      evaluatedAtMs: input.evaluatedAtMs,
      findings,
      freshness: input.freshness,
      completeness: input.completeness ?? null,
      integrity: input.integrity,
      lineage: {
        ...input.lineage,
        parentQualityId:
          input.lineage.parentQualityId ??
          input.sources.find((s) => s.quality)?.quality?.qualityId ??
          null,
      },
      recoveryState: input.recoveryState ?? "NONE",
    });

    return {
      ok: true,
      result,
      findingCount: findings.length,
      deduplicatedCount,
      sourceLabels,
    };
  } catch (err) {
    return {
      ok: false,
      errors: [
        {
          path: "create",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }
}
