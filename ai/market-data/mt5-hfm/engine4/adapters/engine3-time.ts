/**
 * Engine 4 — Phase 4B.5 Engine 3 timestamp / UTC provenance adapter (pure).
 * Never invents historical offset observations or mixes time domains.
 */
import { mapLegacyIssueToE4Finding } from "../map-legacy.js";
import type { E4AdapterResult, E4QualityFinding } from "../types.js";
import {
  adapterFail,
  defaultFreshness,
  defaultIntegrity,
  finalizeAdapter,
  requireIdentity,
} from "./common.js";

export const E4_ADAPTER_ENGINE3_ID = "engine4.adapter.engine3.time.v1" as const;

export interface AdaptEngine3TimeInput {
  symbol: string;
  sourceId: string;
  timeframe?: string | null;
  /** Broker-domain open/tick seconds — never treated as UTC. */
  brokerOpenTimeSec?: number | null;
  openTimeUtcSec?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  timestampNormalizationReason?: string | null;
  timestampSource?: string | null;
  offsetTrust?: string | null;
  /** Explicit DST / historical offset observation evidence (never invented). */
  offsetObservedAtGmtSec?: number | null;
  offsetObservedAtBrokerSec?: number | null;
  /** True when caller detected incompatible domain mixing. */
  incompatibleTimeDomains?: boolean | null;
  claimedTimeDomain?: "broker" | "utc" | "mixed" | "unknown" | null;
  quoteVersionId?: string | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
  dataKind?: "candle" | "quote" | "candle_series";
}

export type E4Engine3AdapterLegacy = {
  brokerOpenTimeSec: number | null;
  openTimeUtcSec: number | null;
  brokerUtcOffsetSec: number | null;
  timestampNormalizationStatus: string | null;
  timestampNormalizationReason: string | null;
  timestampSource: string | null;
  offsetTrust: string | null;
  offsetObservedAtGmtSec: number | null;
  offsetObservedAtBrokerSec: number | null;
  claimedTimeDomain: string | null;
  incompatibleTimeDomains: boolean;
};

/**
 * Adapt Engine 3 timestamp provenance into E4QualityResult.
 */
export function adaptEngine3TimeProvenance(
  input: AdaptEngine3TimeInput,
): E4AdapterResult<E4Engine3AdapterLegacy> {
  const idFail = requireIdentity(E4_ADAPTER_ENGINE3_ID, input);
  if (idFail) return idFail;
  if (!input || typeof input !== "object") {
    return adapterFail(E4_ADAPTER_ENGINE3_ID, [{ path: "$", message: "input required" }]);
  }

  const symbol = String(input.symbol).trim().toUpperCase();
  const sourceId = String(input.sourceId).trim();
  const timeframe = input.timeframe != null && String(input.timeframe).trim()
    ? String(input.timeframe).trim()
    : null;

  const status = String(input.timestampNormalizationStatus ?? "").trim().toUpperCase();
  const offsetTrust = String(input.offsetTrust ?? "").trim().toUpperCase();
  const claimed = String(input.claimedTimeDomain ?? "unknown").toLowerCase();
  const incompatible = Boolean(input.incompatibleTimeDomains) || claimed === "mixed";

  const findings: E4QualityFinding[] = [];

  if (incompatible) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "TIMEBASE_MIXED",
        severity: "blocking",
        message: "Incompatible time domains must not be mixed",
        symbol,
        timeframe: timeframe ?? undefined,
      }),
    );
  }

  const utcMissing =
    input.openTimeUtcSec == null ||
    !Number.isFinite(input.openTimeUtcSec) ||
    Number(input.openTimeUtcSec) <= 0;
  const untrusted =
    status === "UNTRUSTED" ||
    status === "FAILED" ||
    offsetTrust === "UNTRUSTED" ||
    offsetTrust === "NONE";

  if (claimed === "utc" && utcMissing) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "UTC_MISSING",
        severity: "blocking",
        message: "UTC time claimed but openTimeUtcSec missing (fail-closed; not fabricated)",
        symbol,
        timeframe: timeframe ?? undefined,
      }),
    );
  } else if (untrusted || (claimed === "utc" && untrusted)) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "UNTRUSTED_TIMESTAMP",
        severity: "degraded",
        message: input.timestampNormalizationReason
          ? String(input.timestampNormalizationReason)
          : "UTC provenance untrusted",
        symbol,
        timeframe: timeframe ?? undefined,
      }),
    );
  }

  // Never invent historical offset observations — only preserve supplied evidence.
  const hasOffsetObservation =
    input.offsetObservedAtGmtSec != null &&
    Number.isFinite(input.offsetObservedAtGmtSec) &&
    input.offsetObservedAtBrokerSec != null &&
    Number.isFinite(input.offsetObservedAtBrokerSec);

  const utcTrusted =
    !untrusted &&
    !utcMissing &&
    (status === "NORMALIZED" || status === "PARTIAL") &&
    !incompatible;

  const legacy: E4Engine3AdapterLegacy = {
    brokerOpenTimeSec:
      input.brokerOpenTimeSec != null && Number.isFinite(input.brokerOpenTimeSec)
        ? Number(input.brokerOpenTimeSec)
        : null,
    openTimeUtcSec:
      input.openTimeUtcSec != null && Number.isFinite(input.openTimeUtcSec)
        ? Number(input.openTimeUtcSec)
        : null,
    brokerUtcOffsetSec:
      input.brokerUtcOffsetSec != null && Number.isFinite(input.brokerUtcOffsetSec)
        ? Number(input.brokerUtcOffsetSec)
        : null,
    timestampNormalizationStatus:
      input.timestampNormalizationStatus != null
        ? String(input.timestampNormalizationStatus)
        : null,
    timestampNormalizationReason:
      input.timestampNormalizationReason != null
        ? String(input.timestampNormalizationReason)
        : null,
    timestampSource: input.timestampSource != null ? String(input.timestampSource) : null,
    offsetTrust: input.offsetTrust != null ? String(input.offsetTrust) : null,
    offsetObservedAtGmtSec: hasOffsetObservation
      ? Number(input.offsetObservedAtGmtSec)
      : null,
    offsetObservedAtBrokerSec: hasOffsetObservation
      ? Number(input.offsetObservedAtBrokerSec)
      : null,
    claimedTimeDomain: claimed,
    incompatibleTimeDomains: incompatible,
  };

  return finalizeAdapter({
    adapterId: E4_ADAPTER_ENGINE3_ID,
    dataKind: input.dataKind ?? (timeframe ? "candle" : "quote"),
    symbol,
    timeframe,
    sourceId,
    evaluatedAtMs: input.evaluatedAtMs,
    findings,
    freshness: defaultFreshness({
      feedAvailability: "AVAILABLE",
      feedProcessStates: ["LIVE"],
    }),
    integrity: defaultIntegrity({
      utcProvenanceTrusted: utcTrusted,
      sourceIdPreserved: true,
    }),
    lineage: {
      providerId: "HFM_MT5",
      sourceId,
      quoteVersionId: input.quoteVersionId ?? null,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
      candleIdentity:
        timeframe &&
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
    legacy,
    engineVersionTag: "engine3",
  });
}
