import { DEFAULT_MT5_HFM_FRESHNESS_POLICY } from "../../../freshness.js";
import { isTrustedHfmTimestampNormalization } from "../../../quote-freshness.js";
import type { HfmCanonicalQuote } from "../../../quote-types.js";

export interface HfmDtiMarketContext {
  providerId: string;
  providerSymbol: string;
  quoteStatus: string | null;
  quoteFreshnessStatus: string | null;
  marketSessionState: string | null;
  brokerClockFrozen: boolean;
  quoteTimestampUtc: number | null;
  feedFreshness: string | null;
}

export type HfmDtiMarketClassification =
  | "CURRENT_FRESH_MARKET"
  | "CLOSED_MARKET_REFERENCE"
  | "HISTORICAL_REFERENCE"
  | "STALE_REFERENCE"
  | "CURRENT_FRESHNESS_UNCONFIRMED"
  | "UNSUPPORTED";

export interface HfmDtiMarketFreshness {
  classification: HfmDtiMarketClassification;
  quoteStatus: string | null;
  marketSessionState: string | null;
  feedFreshness: string | null;
  quoteTimestampAvailable: boolean;
  /** Only classifies market availability. It never authorizes execution. */
  currentLiveEvidenceEligible: boolean;
  limitations: string[];
}

export function deepTechnicalMarketContext(
  symbol: string,
  quote: HfmCanonicalQuote | null | undefined,
  feedFreshness: string | null | undefined,
): HfmDtiMarketContext {
  return {
    providerId: quote?.provider ?? "HFM_MT5",
    providerSymbol: quote?.symbol ?? symbol,
    quoteStatus: quote?.status ?? null,
    quoteFreshnessStatus: quote?.quoteFreshnessStatus ?? null,
    marketSessionState: quote?.marketSessionState ?? null,
    brokerClockFrozen: quote?.brokerClockFrozen === true,
    quoteTimestampUtc: quote && isTrustedHfmTimestampNormalization(quote.timestampNormalizationStatus, quote.quoteTimestampUtc)
      ? quote.quoteTimestampUtc
      : null,
    feedFreshness: feedFreshness ?? null,
  };
}

export function classifyDeepTechnicalMarketFreshness(input: {
  scope: "LIVE" | "HISTORICAL_AS_OF";
  symbol: string;
  assessmentTimestamp: string;
  context?: HfmDtiMarketContext | null;
  candleStale?: boolean;
  unsupported?: boolean;
}): HfmDtiMarketFreshness {
  const c = input.context ?? null;
  const result = (
    classification: HfmDtiMarketClassification,
    limitations: string[],
    useContext = true,
  ): HfmDtiMarketFreshness => ({
    classification,
    quoteStatus: useContext ? c?.quoteStatus ?? null : null,
    marketSessionState: useContext ? c?.marketSessionState ?? null : null,
    feedFreshness: useContext ? c?.feedFreshness ?? null : null,
    quoteTimestampAvailable: useContext && c?.quoteTimestampUtc != null
      && Number.isFinite(c.quoteTimestampUtc) && c.quoteTimestampUtc > 0,
    currentLiveEvidenceEligible: classification === "CURRENT_FRESH_MARKET",
    limitations,
  });

  if (input.unsupported) return result("UNSUPPORTED", ["DTI_UNSUPPORTED_ANALYTICAL_REQUEST"], false);
  // Current market observations are not historical knowledge.
  if (input.scope === "HISTORICAL_AS_OF") {
    return result("HISTORICAL_REFERENCE", ["DTI_HISTORICAL_REFERENCE_NOT_CURRENT_LIVE"], false);
  }
  if (!c) {
    return input.candleStale
      ? result("STALE_REFERENCE", ["DTI_STALE_NOT_CURRENT_LIVE"])
      : result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_CURRENT_FRESHNESS_UNCONFIRMED"]);
  }
  if (
    String(c.providerId || "").toUpperCase() !== "HFM_MT5"
    || String(c.providerSymbol || "").trim().toUpperCase() !== input.symbol
  ) {
    return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_MARKET_CONTEXT_IDENTITY_MISMATCH"], false);
  }

  const states = [c.quoteStatus, c.quoteFreshnessStatus, c.marketSessionState, c.feedFreshness]
    .map((s) => String(s || "").toUpperCase());
  const timestamp = c.quoteTimestampUtc;
  const hasTimestamp = typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0;
  const missing = hasTimestamp ? [] : ["DTI_TRUSTED_QUOTE_TIMESTAMP_UNAVAILABLE"];

  if (states.some((s) => s === "MARKET_CLOSED" || s === "TRADING_BREAK")) {
    return result("CLOSED_MARKET_REFERENCE", ["DTI_CLOSED_MARKET_REFERENCE_NOT_CURRENT_LIVE", ...missing]);
  }
  if (input.candleStale || states.some((s) => s === "STALE" || s === "STALE_TICK")) {
    return result("STALE_REFERENCE", ["DTI_STALE_NOT_CURRENT_LIVE", ...missing]);
  }
  if (c.brokerClockFrozen) {
    return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_BROKER_CLOCK_FROZEN", ...missing]);
  }
  if (!hasTimestamp) {
    return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_CURRENT_FRESHNESS_UNCONFIRMED", ...missing]);
  }
  const at = Date.parse(input.assessmentTimestamp) / 1000;
  if (!Number.isFinite(at)) {
    return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_CURRENT_FRESHNESS_UNCONFIRMED"]);
  }
  const age = at - (timestamp as number);
  if (age < -1) {
    return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_QUOTE_TIMESTAMP_AFTER_ASSESSMENT"]);
  }
  if (age > DEFAULT_MT5_HFM_FRESHNESS_POLICY.staleMaxAgeSec) {
    return result("STALE_REFERENCE", ["DTI_STALE_NOT_CURRENT_LIVE"]);
  }
  const feed = String(c.feedFreshness || "").toUpperCase();
  // Same series-freshness requirement used by existing current-evidence authority.
  const feedAdverse = feed !== "LIVE" && feed !== "FRESH";
  const sessionAdverse = ["MT5_DISCONNECTED", "FEED_UNAVAILABLE"].includes(String(c.marketSessionState || "").toUpperCase());
  if (
    c.quoteStatus === "LIVE"
    && (c.quoteFreshnessStatus == null || c.quoteFreshnessStatus === "FRESH_TICK")
    && age <= DEFAULT_MT5_HFM_FRESHNESS_POLICY.liveMaxAgeSec
    && !feedAdverse
    && !sessionAdverse
  ) {
    return result("CURRENT_FRESH_MARKET", []);
  }
  return result("CURRENT_FRESHNESS_UNCONFIRMED", ["DTI_CURRENT_FRESHNESS_UNCONFIRMED"]);
}
