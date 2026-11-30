/**
 * Engine 4 — Phase 4B.5 Engine 1 quote/freshness adapter (pure).
 * Does not mutate Engine 1 sources or invent quoteVersionId/snapshotHash.
 */
import {
  classifyEmptyFeedQuality,
  mapLegacyIssueToE4Finding,
  mapOperationalStateToE4FeedProcess,
  mapQuoteDataQualityStatusToE4,
} from "../map-legacy.js";
import type { E4AdapterResult, E4FeedProcessState, E4QualityFinding } from "../types.js";
import { adapterFail, defaultFreshness, defaultIntegrity, finalizeAdapter, requireIdentity } from "./common.js";

export const E4_ADAPTER_ENGINE1_ID = "engine4.adapter.engine1.quote.v1" as const;

/** Duck-typed Engine 1 quote surface — preserves legacy fields without importing runtime services. */
export interface E4Engine1QuoteLike {
  symbol?: string | null;
  quoteVersionId?: string | null;
  snapshotAgeSec?: number | null;
  tickAgeSec?: number | null;
  receiptAgeSec?: number | null;
  quoteFreshnessStatus?: string | null;
  dataQualityStatus?: string | null;
  freshnessReason?: string | null;
  marketSessionState?: string | null;
  quoteProvenance?: "LIVE_ACCEPTED" | "LKG_CACHED" | "NO_QUOTE" | string | null;
  timestampNormalizationStatus?: string | null;
  status?: string | null;
  validation?: {
    verdict?: string | null;
    errors?: readonly string[] | null;
    warnings?: readonly string[] | null;
  } | null;
  receivedAt?: string | null;
  placesOrders?: boolean;
  acceptsForExecution?: boolean;
}

export interface E4Engine1AgeLike {
  snapshotAgeSec?: number | null;
  tickAgeSec?: number | null;
  receiptAgeSec?: number | null;
  quoteFreshnessStatus?: string | null;
  dataQualityStatus?: string | null;
  freshnessReason?: string | null;
  tickAgeTrusted?: boolean | null;
}

export interface AdaptEngine1QuoteInput {
  symbol: string;
  sourceId: string;
  quote?: E4Engine1QuoteLike | null;
  ages?: E4Engine1AgeLike | null;
  /** When false with process up → UNAVAILABLE (OD-5), not INVALID. */
  usableObservation?: boolean | null;
  mt5ProcessUp?: boolean | null;
  snapshotHash?: string | null;
  snapshotId?: string | null;
  evaluatedAtMs?: number;
}

export type E4Engine1AdapterLegacy = {
  dataQualityStatus: string | null;
  quoteFreshnessStatus: string | null;
  freshnessReason: string | null;
  quoteVersionId: string | null;
  quoteProvenance: string | null;
  validationVerdict: string | null;
  marketSessionState: string | null;
  snapshotAgeSec: number | null;
  tickAgeSec: number | null;
  receiptAgeSec: number | null;
};

function statusFinding(status: string | null | undefined): E4QualityFinding | null {
  const mapped = mapQuoteDataQualityStatusToE4(status);
  if (mapped === "VALID") return null;
  const code =
    mapped === "STALE"
      ? "STALE_QUOTE"
      : mapped === "UNAVAILABLE"
        ? "FEED_UNAVAILABLE"
        : mapped === "INVALID"
          ? "INVALID_BID_ASK"
          : "HIGH_GAP_RATIO";
  // DEGRADED without specific evidence uses a non-blocking degraded placeholder via unknown legacy
  // only when status alone is supplied — prefer validation issues when present.
  if (mapped === "DEGRADED" && String(status ?? "").toUpperCase() === "DEGRADED") {
    return mapLegacyIssueToE4Finding({
      code: "E4_UNKNOWN_LEGACY",
      severity: "degraded",
      message: "Engine 1 dataQualityStatus=DEGRADED (status-only; no fabricated price evidence)",
    }, { forceStatusContribution: "DEGRADED" });
  }
  return mapLegacyIssueToE4Finding({
    code,
    severity: mapped === "DEGRADED" ? "degraded" : "blocking",
    message: `Engine 1 dataQualityStatus=${String(status)} → ${mapped}`,
  });
}

/**
 * Adapt Engine 1 quote quality / freshness into a canonical E4QualityResult.
 */
export function adaptEngine1QuoteQuality(
  input: AdaptEngine1QuoteInput,
): E4AdapterResult<E4Engine1AdapterLegacy> {
  const idFail = requireIdentity(E4_ADAPTER_ENGINE1_ID, input);
  if (idFail) return idFail;
  if (!input || typeof input !== "object") {
    return adapterFail(E4_ADAPTER_ENGINE1_ID, [{ path: "$", message: "input required" }]);
  }

  const quote = input.quote ?? null;
  const ages = input.ages ?? null;
  const symbol = String(input.symbol).trim().toUpperCase();
  const sourceId = String(input.sourceId).trim();

  const snapshotAgeSec = ages?.snapshotAgeSec ?? quote?.snapshotAgeSec ?? null;
  const tickAgeSec = ages?.tickAgeSec ?? quote?.tickAgeSec ?? null;
  const receiptAgeSec = ages?.receiptAgeSec ?? quote?.receiptAgeSec ?? null;
  const quoteFreshnessStatus =
    ages?.quoteFreshnessStatus ?? quote?.quoteFreshnessStatus ?? null;
  const dataQualityStatus = ages?.dataQualityStatus ?? quote?.dataQualityStatus ?? null;
  const freshnessReason = ages?.freshnessReason ?? quote?.freshnessReason ?? null;
  const marketSessionState = quote?.marketSessionState ?? null;
  const quoteVersionId = quote?.quoteVersionId ?? null;
  const quoteProvenance = quote?.quoteProvenance ?? null;

  const findings: E4QualityFinding[] = [];
  const feedProcessStates: E4FeedProcessState[] = [];

  const sessionOp = mapOperationalStateToE4FeedProcess(marketSessionState);
  if (sessionOp) feedProcessStates.push(sessionOp);
  const freshnessOp = mapOperationalStateToE4FeedProcess(quoteFreshnessStatus);
  if (freshnessOp && !feedProcessStates.includes(freshnessOp)) {
    feedProcessStates.push(freshnessOp);
  }

  const usable =
    input.usableObservation != null
      ? Boolean(input.usableObservation)
      : quoteProvenance === "NO_QUOTE"
        ? false
        : quote != null;
  const mt5Up = input.mt5ProcessUp != null ? Boolean(input.mt5ProcessUp) : true;

  if (!usable) {
    const empty = classifyEmptyFeedQuality({
      mt5ProcessUp: mt5Up,
      usableObservation: false,
      marketSessionState,
    });
    if (empty.finding) findings.push(empty.finding);
    for (const s of empty.feedProcessStates) {
      if (!feedProcessStates.includes(s)) feedProcessStates.push(s);
    }
  } else {
    feedProcessStates.push(mt5Up ? "MT5_PROCESS_UP" : "MT5_PROCESS_DOWN");
    feedProcessStates.push("FEED_AVAILABLE");
    feedProcessStates.push("LIVE");
  }

  for (const err of quote?.validation?.errors ?? []) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: String(err),
        severity: "blocking",
        message: `Engine 1 validation error: ${err}`,
        symbol,
      }),
    );
  }
  for (const warn of quote?.validation?.warnings ?? []) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: String(warn),
        severity: "warning",
        message: `Engine 1 validation warning: ${warn}`,
        symbol,
      }),
    );
  }

  // Status-only mapping when no validation findings yet (do not invent failures for OK/VALID).
  if (findings.length === 0 && usable) {
    const sf = statusFinding(dataQualityStatus);
    if (sf) findings.push(sf);
  }

  // Untrusted timestamp freshness label — quality finding, not process rewrite.
  if (
    String(quoteFreshnessStatus ?? "").toUpperCase() === "UNTRUSTED_TIMESTAMP" ||
    String(quote?.timestampNormalizationStatus ?? "").toUpperCase() === "UNTRUSTED"
  ) {
    findings.push(
      mapLegacyIssueToE4Finding({
        code: "UNTRUSTED_TIMESTAMP",
        severity: "degraded",
        message: "Engine 1 UTC tick provenance untrusted",
        symbol,
      }),
    );
  }

  const recoveryState =
    quoteProvenance === "LKG_CACHED"
      ? ("LKG_SERVING" as const)
      : ("NONE" as const);

  const feedAvailability =
    !usable
      ? ("UNAVAILABLE" as const)
      : String(dataQualityStatus ?? "").toUpperCase() === "UNAVAILABLE"
        ? ("UNAVAILABLE" as const)
        : ("AVAILABLE" as const);

  const legacy: E4Engine1AdapterLegacy = {
    dataQualityStatus: dataQualityStatus != null ? String(dataQualityStatus) : null,
    quoteFreshnessStatus: quoteFreshnessStatus != null ? String(quoteFreshnessStatus) : null,
    freshnessReason: freshnessReason != null ? String(freshnessReason) : null,
    quoteVersionId,
    quoteProvenance: quoteProvenance != null ? String(quoteProvenance) : null,
    validationVerdict: quote?.validation?.verdict != null ? String(quote.validation.verdict) : null,
    marketSessionState: marketSessionState != null ? String(marketSessionState) : null,
    snapshotAgeSec,
    tickAgeSec,
    receiptAgeSec,
  };

  return finalizeAdapter({
    adapterId: E4_ADAPTER_ENGINE1_ID,
    dataKind: "quote",
    symbol,
    timeframe: null,
    sourceId,
    evaluatedAtMs: input.evaluatedAtMs,
    findings,
    freshness: defaultFreshness({
      snapshotAgeSec,
      tickAgeSec,
      receiptAgeSec,
      quoteFreshnessStatus: quoteFreshnessStatus != null ? String(quoteFreshnessStatus) : null,
      marketSessionState: marketSessionState != null ? String(marketSessionState) : null,
      feedAvailability,
      feedProcessStates,
    }),
    integrity: defaultIntegrity({
      utcProvenanceTrusted:
        ages?.tickAgeTrusted != null
          ? Boolean(ages.tickAgeTrusted)
          : quote?.timestampNormalizationStatus
            ? String(quote.timestampNormalizationStatus).toUpperCase() === "NORMALIZED" ||
              String(quote.timestampNormalizationStatus).toUpperCase() === "PARTIAL"
            : null,
      sourceIdPreserved: true,
    }),
    lineage: {
      providerId: "HFM_MT5",
      sourceId,
      quoteVersionId,
      snapshotHash: input.snapshotHash ?? null,
      snapshotId: input.snapshotId ?? null,
    },
    recoveryState,
    legacy,
    engineVersionTag: "engine1",
  });
}
