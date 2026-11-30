/**
 * Engine 4 — Phase 4B.5 Engine 2 candle/completeness/reconciliation adapter (pure).
 * C7 findings are mapped when supplied; no C7 scheduling.
 */
import {
  mapC7VerdictToE4Finding,
  mapLegacyIssueToE4Finding,
  mapLegacyIssuesToE4Findings,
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

export const E4_ADAPTER_ENGINE2_ID = "engine4.adapter.engine2.candle.v1" as const;

export interface AdaptEngine2CandleInput {
  symbol: string;
  timeframe: string;
  sourceId: string;
  /** Observed closed (or total) candle count. */
  candleCount?: number | null;
  requiredMinCandles?: number | null;
  missingBarRatio?: number | null;
  /** Forming tip must never be treated as closed confirmation. */
  candleState?: "forming" | "closed" | "unknown" | null;
  treatFormingAsClosed?: boolean | null;
  c7Verdict?: string | null;
  reconciliationIssues?: readonly E4LegacyIssueLike[] | null;
  completenessIssues?: readonly E4LegacyIssueLike[] | null;
  tipAgeSec?: number | null;
  brokerOpenTimeSec?: number | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
  partialSnapshot?: boolean | null;
}

export type E4Engine2AdapterLegacy = {
  candleCount: number | null;
  requiredMinCandles: number | null;
  missingBarRatio: number | null;
  candleState: string | null;
  c7Verdict: string | null;
  timeframe: string;
  treatFormingAsClosed: boolean;
};

/**
 * Adapt Engine 2 candle completeness / reconciliation into E4QualityResult.
 */
export function adaptEngine2CandleQuality(
  input: AdaptEngine2CandleInput,
): E4AdapterResult<E4Engine2AdapterLegacy> {
  const idFail = requireIdentity(E4_ADAPTER_ENGINE2_ID, input);
  if (idFail) return idFail;
  if (!input || typeof input !== "object") {
    return adapterFail(E4_ADAPTER_ENGINE2_ID, [{ path: "$", message: "input required" }]);
  }
  const timeframe = String(input.timeframe ?? "").trim();
  if (!timeframe) {
    return adapterFail(E4_ADAPTER_ENGINE2_ID, [
      { path: "timeframe", message: "timeframe required (fail-closed)" },
    ]);
  }

  const symbol = String(input.symbol).trim().toUpperCase();
  const sourceId = String(input.sourceId).trim();
  const candleCount =
    input.candleCount != null && Number.isFinite(input.candleCount)
      ? Number(input.candleCount)
      : null;
  const requiredMin =
    input.requiredMinCandles != null && Number.isFinite(input.requiredMinCandles)
      ? Number(input.requiredMinCandles)
      : null;
  const missingBarRatio =
    input.missingBarRatio != null && Number.isFinite(input.missingBarRatio)
      ? Number(input.missingBarRatio)
      : null;
  const candleState = input.candleState ?? null;
  const treatFormingAsClosed = Boolean(input.treatFormingAsClosed);

  const findings: E4QualityFinding[] = [];

  if (candleCount != null && requiredMin != null && candleCount < requiredMin) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "INSUFFICIENT_CANDLES",
        severity: "blocking",
        message: `candleCount ${candleCount} < requiredMin ${requiredMin}`,
        symbol,
        timeframe,
      }),
    );
  }

  // HIGH_GAP_RATIO 0.15 = warning only (non-blocking) — registry enforces severity.
  if (missingBarRatio != null && missingBarRatio >= 0.15) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "HIGH_GAP_RATIO",
        severity: "warning",
        message: `missingBarRatio=${missingBarRatio}`,
        symbol,
        timeframe,
      }),
    );
  }

  if (input.partialSnapshot) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "PARTIAL_SNAPSHOT",
        severity: "degraded",
        message: "Engine 2 partial snapshot",
        symbol,
        timeframe,
      }),
    );
  }

  findings.push(...mapLegacyIssuesToE4Findings(input.completenessIssues ?? []));
  findings.push(...mapLegacyIssuesToE4Findings(input.reconciliationIssues ?? []));

  const c7 = mapC7VerdictToE4Finding(input.c7Verdict);
  if (c7) {
    findings.push({
      ...c7,
      evidenceRefs: {
        ...c7.evidenceRefs,
        c7RecoveryTriggeredOnly: true,
        noPeriodicC7Scheduling: true,
      },
    });
  }

  if (treatFormingAsClosed || (candleState === "forming" && treatFormingAsClosed)) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "FORMING_AS_CLOSED",
        severity: "blocking",
        message: "Forming candle must not be treated as closed confirmation",
        symbol,
        timeframe,
      }),
    );
  } else if (candleState === "forming") {
    // Informational marker — does not alone invalidate completeness.
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "E4_UNKNOWN_LEGACY",
        severity: "info",
        message: "Forming candle present; not closed confirmation",
        symbol,
        timeframe,
      }, { forceStatusContribution: "VALID" }),
    );
  }

  const tipAgeSec =
    input.tipAgeSec != null && Number.isFinite(input.tipAgeSec) ? Number(input.tipAgeSec) : null;

  const legacy: E4Engine2AdapterLegacy = {
    candleCount,
    requiredMinCandles: requiredMin,
    missingBarRatio,
    candleState,
    c7Verdict: input.c7Verdict != null ? String(input.c7Verdict) : null,
    timeframe,
    treatFormingAsClosed,
  };

  return finalizeAdapter({
    adapterId: E4_ADAPTER_ENGINE2_ID,
    dataKind: "candle_series",
    symbol,
    timeframe,
    sourceId,
    evaluatedAtMs: input.evaluatedAtMs,
    findings,
    freshness: defaultFreshness({
      tipAgeSec,
      feedAvailability: "AVAILABLE",
      feedProcessStates: ["LIVE"],
    }),
    completeness: {
      requiredTimeframesPresent: [timeframe],
      requiredTimeframesMissing:
        candleCount != null && requiredMin != null && candleCount < requiredMin
          ? []
          : [],
      candleCountByTf: candleCount != null ? { [timeframe]: candleCount } : {},
      missingBarRatioByTf: missingBarRatio != null ? { [timeframe]: missingBarRatio } : {},
      partialSnapshot: Boolean(input.partialSnapshot),
    },
    integrity: defaultIntegrity({
      c7Verdict: input.c7Verdict != null ? String(input.c7Verdict) : null,
      ohlcValid: c7 == null ? null : false,
      sourceIdPreserved: true,
    }),
    lineage: {
      providerId: "HFM_MT5",
      sourceId,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      candleIdentity:
        input.brokerOpenTimeSec != null &&
        Number.isFinite(input.brokerOpenTimeSec) &&
        Number(input.brokerOpenTimeSec) > 0
          ? {
              symbol,
              timeframe,
              brokerOpenTimeSec: Number(input.brokerOpenTimeSec),
              revisionId: null,
            }
          : null,
    },
    recoveryState:
      input.c7Verdict && String(input.c7Verdict).trim() && String(input.c7Verdict).toUpperCase() !== "EXACT_MATCH"
        ? "RECOVERING"
        : "NONE",
    legacy,
    engineVersionTag: "engine2",
  });
}
