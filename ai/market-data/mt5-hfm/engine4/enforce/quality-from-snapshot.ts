/**
 * Engine 4E — build enforcement quality from Charts/MIF snapshot evidence.
 * Uses Phase 2 adapter + required-TF worst-status rollup. Never invents VALID.
 */
import type { HfmAnalysisMultiTfSnapshot } from "../../analysis/types.js";
import { adaptPhase2AnalysisQuality } from "../adapters/phase2-analysis.js";
import { createE4QualityResult } from "../create-quality-result.js";
import { statusRank } from "../derive-rollup.js";
import { mapLegacyIssueToE4Finding } from "../map-legacy.js";
import type {
  E4CandleFormationState,
  E4QualityFinding,
  E4QualityResult,
  E4QualityStatus,
} from "../types.js";
import { rollupRequiredTimeframeQuality } from "./multi-tf.js";

const CODE_BY_STATUS: Record<Exclude<E4QualityStatus, "VALID">, string> = {
  DEGRADED: "HIGH_GAP_RATIO",
  STALE: "STALE_QUOTE",
  INCOMPLETE: "MISSING_TIMEFRAME",
  INVALID: "INVALID_OHLC",
  UNAVAILABLE: "FEED_UNAVAILABLE",
};

function findingsForStatus(status: E4QualityStatus): E4QualityFinding[] {
  if (status === "VALID") return [];
  return [
    mapLegacyIssueToE4Finding(
      {
        code: CODE_BY_STATUS[status],
        severity: status === "DEGRADED" ? "warning" : "blocking",
        message: `enforcement rollup ${status}`,
      },
      { forceStatusContribution: status },
    ),
  ];
}

function inferTfStatus(input: {
  present: boolean;
  freshness?: string | null;
  validationStatus?: string | null;
  candleCount?: number;
}): E4QualityStatus {
  if (!input.present) return "UNAVAILABLE";
  const vs = String(input.validationStatus || "").toUpperCase();
  if (vs === "INVALID" || vs === "FAILED" || vs === "REJECTED") return "INVALID";
  if (vs === "UNAVAILABLE") return "UNAVAILABLE";
  // Charts validation uses "partial" for historical gaps. Do not treat that as VALID.
  if (vs === "INCOMPLETE" || vs === "PARTIAL") return "INCOMPLETE";
  const fresh = String(input.freshness || "");
  if (/stale/i.test(fresh)) return "STALE";
  if (/degrad/i.test(fresh) || /gap/i.test(fresh)) return "DEGRADED";
  if ((input.candleCount ?? 0) <= 0) return "INCOMPLETE";
  return "VALID";
}

export function inferCandleFormationFromTipStates(
  tipStates: Readonly<Record<string, string>> | null | undefined,
  primaryTimeframe: string | null | undefined,
): E4CandleFormationState {
  const primary = primaryTimeframe ? String(primaryTimeframe).trim().toUpperCase() : "";
  if (!tipStates || typeof tipStates !== "object") return "unknown";
  const tip = primary
    ? tipStates[primary] ?? tipStates[primaryTimeframe!]
    : Object.values(tipStates)[0];
  const t = String(tip || "").toUpperCase();
  if (t === "FORMING") return "forming";
  if (t === "CLOSED") return "closed";
  // Chart TF may sit outside the reasoning pack (e.g. M1 chart + H4–M5 pack).
  // Do not force unknown when required-pack tips already carry closed/forming evidence.
  const pack = Object.values(tipStates).map((v) => String(v || "").toUpperCase());
  if (pack.includes("CLOSED")) return "closed";
  if (pack.includes("FORMING")) return "forming";
  if (t === "MISSING" || t === "STALE" || !t) return "unknown";
  return "unknown";
}

export interface EnforcementQualityFromSnapshot {
  ok: true;
  quality: E4QualityResult;
  rolledStatus: E4QualityStatus;
  primaryTimeframe: string | null;
  candleFormation: E4CandleFormationState;
  perTimeframe: Array<{
    timeframe: string;
    required: boolean;
    qualityStatus: E4QualityStatus;
    qualityId: string | null;
  }>;
  adapterSourceId: string;
}

export interface EnforcementQualityFromSnapshotFailure {
  ok: false;
  errors: Array<{ path: string; message: string }>;
}

/**
 * Adapt Phase 2 snapshot quality and apply required-TF worst-status rollup.
 */
export function buildEnforcementQualityFromAnalysisSnapshot(input: {
  snapshot: HfmAnalysisMultiTfSnapshot;
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
  tipStates?: Readonly<Record<string, string>> | null;
  sourceIdPrefix?: string;
}): EnforcementQualityFromSnapshot | EnforcementQualityFromSnapshotFailure {
  const snap = input.snapshot;
  if (!snap || typeof snap !== "object") {
    return { ok: false, errors: [{ path: "snapshot", message: "snapshot required" }] };
  }
  const symbol = String(snap.symbol || "").trim().toUpperCase();
  if (!symbol) {
    return { ok: false, errors: [{ path: "symbol", message: "symbol required" }] };
  }
  const sourceId =
    `${input.sourceIdPrefix ?? "e4-enforce"}:${snap.snapshotId || symbol}`.slice(0, 160);
  const primary =
    (input.primaryTimeframe != null && String(input.primaryTimeframe).trim()) ||
    snap.chartTimeframeAtStart ||
    null;
  const dq = snap.dataQuality;
  const quote = snap.quote as { quoteVersionId?: string | null } | null | undefined;

  const adapted = adaptPhase2AnalysisQuality({
    symbol,
    sourceId,
    timeframe: primary,
    status: dq?.status ?? null,
    errors: dq?.errors ?? [],
    warnings: dq?.warnings ?? [],
    approvedForAiReasoning: dq?.approvedForAiReasoning ?? null,
    approvedForAiReason: dq?.policyNote ?? null,
    policyNote: dq?.policyNote ?? null,
    quoteVersionId: quote?.quoteVersionId ?? null,
    snapshotHash: snap.snapshotHash ?? null,
    snapshotId: snap.snapshotId ?? null,
    requiredTimeframesPresent: input.requiredTimeframes.filter(
      (tf) => Boolean(snap.timeframes?.[tf] || snap.timeframes?.[String(tf).toUpperCase()]),
    ),
    requiredTimeframesMissing: input.requiredTimeframes.filter(
      (tf) => !(snap.timeframes?.[tf] || snap.timeframes?.[String(tf).toUpperCase()]),
    ),
  });

  if (!adapted.ok) {
    return {
      ok: false,
      errors: adapted.errors.map((e) => ({ path: e.path, message: e.message })),
    };
  }

  const tfRefs = input.requiredTimeframes.map((tfRaw) => {
    const tf = String(tfRaw).trim().toUpperCase();
    const ds = snap.timeframes?.[tf] ?? snap.timeframes?.[tfRaw];
    const present = Boolean(ds && ((ds.historical?.length ?? 0) > 0 || ds.current));
    return {
      timeframe: tf,
      required: true,
      qualityStatus: inferTfStatus({
        present,
        freshness: ds?.freshness ?? null,
        validationStatus: ds?.validationStatus ?? null,
        candleCount: ds?.candleCount ?? ds?.historical?.length ?? 0,
      }),
    };
  });

  const rollup = rollupRequiredTimeframeQuality({
    timeframes: tfRefs,
    requiredTimeframes: input.requiredTimeframes.map((t) => String(t).trim().toUpperCase()),
    primaryTimeframe: primary,
  });
  if (!rollup.ok) {
    return { ok: false, errors: rollup.errors };
  }

  let quality = adapted.result;
  const adaptedRank = statusRank(quality.qualityStatus);
  const rolledRank = statusRank(rollup.rolledStatus);
  if (rolledRank < adaptedRank) {
    // More restrictive rollup wins — rebuild quality; never upgrade toward VALID.
    quality = createE4QualityResult({
      dataKind: adapted.result.dataKind,
      symbol: adapted.result.symbol,
      timeframe: adapted.result.timeframe,
      sourceId: adapted.result.sourceId,
      evaluatedAtMs: adapted.result.evaluatedAtMs,
      findings: [
        ...adapted.result.findings,
        ...findingsForStatus(rollup.rolledStatus),
      ],
      freshness: adapted.result.freshness,
      integrity: adapted.result.integrity,
      completeness: adapted.result.completeness,
      lineage: adapted.result.lineage,
      recoveryState: adapted.result.recoveryState,
    });
    // If createE4QualityResult derives a different status from findings, keep the
    // more restrictive of derived vs rolled.
    if (statusRank(quality.qualityStatus) > rolledRank) {
      quality = createE4QualityResult({
        dataKind: adapted.result.dataKind,
        symbol: adapted.result.symbol,
        timeframe: adapted.result.timeframe,
        sourceId: adapted.result.sourceId,
        evaluatedAtMs: adapted.result.evaluatedAtMs,
        findings: findingsForStatus(rollup.rolledStatus),
        freshness: adapted.result.freshness,
        integrity: adapted.result.integrity,
        completeness: adapted.result.completeness,
        lineage: adapted.result.lineage,
        recoveryState: adapted.result.recoveryState,
      });
    }
  }

  const candleFormation = inferCandleFormationFromTipStates(
    input.tipStates ?? null,
    primary,
  );

  return {
    ok: true,
    quality,
    rolledStatus: rollup.rolledStatus,
    primaryTimeframe: primary,
    candleFormation,
    perTimeframe: rollup.perTimeframe,
    adapterSourceId: sourceId,
  };
}
