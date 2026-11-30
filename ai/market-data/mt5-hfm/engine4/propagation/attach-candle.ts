/**
 * Engine 4D — candle quality attachment (Engine 2 + Engine 3 aggregate).
 */
import { adaptEngine2CandleQuality } from "../adapters/engine2-candle.js";
import { adaptEngine3TimeProvenance } from "../adapters/engine3-time.js";
import { aggregateE4Quality } from "../aggregate.js";
import { checkE4QualityIdentity } from "../quality-reuse.js";
import type { E4CompletenessFacet, E4FreshnessFacet, E4IntegrityFacet } from "../types.js";
import { isE4QualityWireEnabled } from "./flag.js";
import { attachmentFailureRest, attachmentSuccessRest } from "./serialize.js";
import type { E4QualityAttachmentRest } from "./types.js";

export const E4_CANDLE_PROP_SOURCE_ID = "hfm-historical-candles" as const;

export type E4CandleState = "forming" | "closed" | "unknown";

export interface AttachE4CandleQualityInput {
  symbol: string;
  timeframe: string;
  sourceId?: string;
  candleCount?: number | null;
  requiredMinCandles?: number | null;
  missingBarRatio?: number | null;
  /** Mandatory: forming must never become closed confirmation. */
  candleState: E4CandleState;
  c7Verdict?: string | null;
  tipAgeSec?: number | null;
  brokerOpenTimeSec?: number | null;
  openTimeUtcSec?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  timestampNormalizationReason?: string | null;
  timestampSource?: string | null;
  offsetTrust?: string | null;
  offsetObservedAtGmtSec?: number | null;
  offsetObservedAtBrokerSec?: number | null;
  incompatibleTimeDomains?: boolean | null;
  claimedTimeDomain?: "broker" | "utc" | "mixed" | "unknown" | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  partialSnapshot?: boolean | null;
  completenessIssues?: readonly { code?: string; message?: string; severity?: string }[] | null;
  reconciliationIssues?: readonly { code?: string; message?: string; severity?: string }[] | null;
  evaluatedAtMs?: number;
  wireEnabled?: boolean;
}

function mergeFreshness(
  a: E4FreshnessFacet,
  b: E4FreshnessFacet,
): E4FreshnessFacet {
  return {
    snapshotAgeSec: a.snapshotAgeSec ?? b.snapshotAgeSec,
    tickAgeSec: a.tickAgeSec ?? b.tickAgeSec,
    receiptAgeSec: a.receiptAgeSec ?? b.receiptAgeSec,
    tipAgeSec: a.tipAgeSec ?? b.tipAgeSec,
    quoteFreshnessStatus: a.quoteFreshnessStatus ?? b.quoteFreshnessStatus,
    marketSessionState: a.marketSessionState ?? b.marketSessionState,
    feedAvailability:
      a.feedAvailability !== "UNKNOWN" ? a.feedAvailability : b.feedAvailability,
    feedProcessStates: [
      ...new Set([...(a.feedProcessStates ?? []), ...(b.feedProcessStates ?? [])]),
    ],
  };
}

function mergeIntegrity(a: E4IntegrityFacet, b: E4IntegrityFacet): E4IntegrityFacet {
  return {
    ohlcValid: a.ohlcValid ?? b.ohlcValid,
    duplicatesDetected: a.duplicatesDetected || b.duplicatesDetected,
    conflictingRevision: a.conflictingRevision || b.conflictingRevision,
    utcProvenanceTrusted:
      a.utcProvenanceTrusted === false || b.utcProvenanceTrusted === false
        ? false
        : a.utcProvenanceTrusted ?? b.utcProvenanceTrusted,
    sourceIdPreserved: a.sourceIdPreserved && b.sourceIdPreserved,
    c7Verdict: a.c7Verdict ?? b.c7Verdict,
  };
}

export function attachE4CandleQualityRest(
  input: AttachE4CandleQualityInput,
): E4QualityAttachmentRest | null {
  if (!(input.wireEnabled ?? isE4QualityWireEnabled())) return null;

  try {
    const symbol = String(input.symbol || "").trim().toUpperCase();
    const timeframe = String(input.timeframe || "").trim();
    const sourceId = String(input.sourceId || E4_CANDLE_PROP_SOURCE_ID).trim();
    if (!symbol || !timeframe) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY",
        "symbol and timeframe required for candle quality",
      );
    }

    // Hard rule: never treat forming as closed.
    const candleState = input.candleState ?? "unknown";
    const treatFormingAsClosed = false;

    const e2 = adaptEngine2CandleQuality({
      symbol,
      timeframe,
      sourceId,
      candleCount: input.candleCount,
      requiredMinCandles: input.requiredMinCandles,
      missingBarRatio: input.missingBarRatio,
      candleState,
      treatFormingAsClosed,
      c7Verdict: input.c7Verdict ?? null,
      tipAgeSec: input.tipAgeSec,
      brokerOpenTimeSec: input.brokerOpenTimeSec,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      partialSnapshot: input.partialSnapshot,
      completenessIssues: input.completenessIssues,
      reconciliationIssues: input.reconciliationIssues,
      evaluatedAtMs: input.evaluatedAtMs,
    });
    if (!e2.ok) {
      return attachmentFailureRest(
        "E4_ADAPTER_FAILED",
        "engine2 candle adapter failed",
        e2.errors.map((e) => e.path),
      );
    }

    const e3 = adaptEngine3TimeProvenance({
      symbol,
      sourceId,
      timeframe,
      brokerOpenTimeSec: input.brokerOpenTimeSec,
      openTimeUtcSec: input.openTimeUtcSec,
      brokerUtcOffsetSec: input.brokerUtcOffsetSec,
      timestampNormalizationStatus: input.timestampNormalizationStatus,
      timestampNormalizationReason: input.timestampNormalizationReason,
      timestampSource: input.timestampSource,
      offsetTrust: input.offsetTrust,
      offsetObservedAtGmtSec: input.offsetObservedAtGmtSec,
      offsetObservedAtBrokerSec: input.offsetObservedAtBrokerSec,
      incompatibleTimeDomains: input.incompatibleTimeDomains,
      claimedTimeDomain: input.claimedTimeDomain,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      evaluatedAtMs: input.evaluatedAtMs,
      dataKind: "candle_series",
    });
    if (!e3.ok) {
      return attachmentFailureRest(
        "E4_ADAPTER_FAILED",
        "engine3 time adapter failed",
        e3.errors.map((e) => e.path),
      );
    }

    const completeness: E4CompletenessFacet | null =
      e2.result.completeness ?? e3.result.completeness ?? null;
    const freshness = mergeFreshness(e2.result.freshness, e3.result.freshness);
    const integrity = mergeIntegrity(e2.result.integrity, e3.result.integrity);

    const agg = aggregateE4Quality({
      dataKind: "candle_series",
      symbol,
      timeframe,
      sourceId,
      evaluatedAtMs: input.evaluatedAtMs,
      sources: [
        { sourceLabel: "engine2", quality: e2.result },
        { sourceLabel: "engine3", quality: e3.result },
      ],
      freshness,
      completeness,
      integrity,
      lineage: {
        providerId: "HFM_MT5",
        sourceId,
        quoteVersionId: input.quoteVersionId ?? null,
        snapshotHash: input.snapshotHash ?? null,
        snapshotId: input.snapshotId ?? null,
        candleIdentity:
          input.brokerOpenTimeSec != null &&
          Number.isFinite(Number(input.brokerOpenTimeSec)) &&
          Number(input.brokerOpenTimeSec) > 0
            ? {
                symbol,
                timeframe,
                brokerOpenTimeSec: Number(input.brokerOpenTimeSec),
              }
            : null,
        evaluatedAgainstVersions: {
          engine2: e2.result.ruleVersion,
          engine3: e3.result.ruleVersion,
        },
      },
      recoveryState: e2.result.recoveryState,
    });

    if (!agg.ok) {
      return attachmentFailureRest(
        "E4_AGGREGATE_FAILED",
        "candle quality aggregation failed",
        agg.errors.map((e) => e.path),
      );
    }

    const id = checkE4QualityIdentity({
      quality: agg.result,
      expectedSymbol: symbol,
      expectedSourceId: sourceId,
      expectedTimeframe: timeframe,
      expectedDataKind: "candle_series",
      expectedQuoteVersionId: input.quoteVersionId ?? null,
      expectedSnapshotHash: input.snapshotHash ?? null,
    });
    if (!id.reusable) {
      return attachmentFailureRest(
        "E4_QUALITY_IDENTITY_MISMATCH",
        id.reasons.join(";") || "candle quality identity mismatch",
        id.reasons,
      );
    }

    return attachmentSuccessRest(agg.result);
  } catch (err) {
    return attachmentFailureRest(
      "E4_QUALITY_ATTACH_FAILED",
      err instanceof Error ? err.message : "candle quality attach failed",
    );
  }
}
