/**
 * Engine 4 — Phase 4B.2 centralized reason-code registry.
 * Stable identifiers; severity is default only — consumer policy decides later.
 */
import type { E4QualityStatus, E4Severity } from "./types.js";

export type E4QualityFacet =
  | "freshness"
  | "completeness"
  | "integrity"
  | "validity"
  | "lineage"
  | "recovery"
  | "operational"
  | "unknown";

export interface E4ReasonCodeDefinition {
  code: string;
  description: string;
  severity: E4Severity;
  /** Default rollup contribution (explicit classification, not severity alone). */
  statusContribution: E4QualityStatus;
  facet: E4QualityFacet;
  /** Registry default; consumer policy may escalate later — never silently. */
  blockingDefault: boolean;
  operationalMeaning: string;
  /** Legacy Phase 2 / Engine / MIF codes that map into this canonical code. */
  legacyAliases: readonly string[];
}

function def(
  partial: Omit<E4ReasonCodeDefinition, "legacyAliases"> & { legacyAliases?: readonly string[] },
): E4ReasonCodeDefinition {
  return { legacyAliases: partial.legacyAliases ?? [], ...partial };
}

/** Canonical Engine 4 reason codes (Phase 4A registry + Phase 2/MIF coverage). */
export const E4_REASON_CODE_DEFINITIONS: readonly E4ReasonCodeDefinition[] = [
  def({
    code: "E4_INVALID_BID_ASK",
    description: "Bid and/or ask violate hard quote invariants",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "validity",
    blockingDefault: true,
    operationalMeaning: "Reject quote observation; keep LKG if present",
    legacyAliases: ["INVALID_BID", "INVALID_ASK", "MISSING_BID", "MISSING_ASK", "CROSSED_QUOTE"],
  }),
  def({
    code: "E4_INVALID_SPREAD",
    description: "Ask < bid or spread is non-finite",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "validity",
    blockingDefault: true,
    operationalMeaning: "Reject crossed/invalid spread quote",
    legacyAliases: ["INVALID_SPREAD"],
  }),
  def({
    code: "E4_SPREAD_INCONSISTENT",
    description: "Broker spread disagrees with ask-bid beyond warn tolerance",
    severity: "warning",
    statusContribution: "DEGRADED",
    facet: "integrity",
    blockingDefault: false,
    operationalMeaning: "Accept with warning (1.5 point warn threshold unchanged)",
    legacyAliases: ["SPREAD_MISMATCH"],
  }),
  def({
    code: "E4_TICK_SIZE_INCONSISTENT",
    description: "Price digits/tick-size disagree with catalog metadata",
    severity: "warning",
    statusContribution: "DEGRADED",
    facet: "validity",
    blockingDefault: false,
    operationalMeaning: "Surface metadata inconsistency; do not invent precision",
    legacyAliases: [
      "PRICE_DIGITS_MISMATCH",
      "PRICE_TICK_MISMATCH",
      "MISSING_DIGITS",
      "MISSING_POINT",
      "MISSING_TICK_SIZE",
      "PRICE_PRECISION_UNAVAILABLE",
      "PRICE_INVALID",
      "INVALID_METADATA",
      "METADATA_INCOMPLETE",
    ],
  }),
  def({
    code: "E4_INVALID_OHLC",
    description: "Candle OHLC invariants violated",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "integrity",
    blockingDefault: true,
    operationalMeaning: "Reject bar; never treat as closed confirmation",
    legacyAliases: ["INVALID_OHLC"],
  }),
  def({
    code: "E4_INVALID_TIMESTAMP",
    description: "Candle/quote timestamp is missing or non-finite",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "validity",
    blockingDefault: true,
    operationalMeaning: "Reject observation with unusable timestamp",
    legacyAliases: ["INVALID_TIMESTAMP", "INVALID_INTERVAL"],
  }),
  def({
    code: "E4_DUPLICATE_CANDLE",
    description: "Duplicate candle identity in series",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "integrity",
    blockingDefault: true,
    operationalMeaning: "Series integrity failure until deduped",
    legacyAliases: ["DUPLICATE_CANDLE", "DUPLICATE_OPEN", "DUPLICATE_INTERVAL"],
  }),
  def({
    code: "E4_CONFLICTING_REVISION",
    description: "Conflicting revisions for the same candle identity",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "integrity",
    blockingDefault: true,
    operationalMeaning: "Do not silently merge conflicting OHLC revisions",
    legacyAliases: ["CONFLICTING_CANDLE", "OVERLAPPING_INTERVAL"],
  }),
  def({
    code: "E4_OUT_OF_ORDER",
    description: "Candle open times are not strictly increasing",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "integrity",
    blockingDefault: true,
    operationalMeaning: "Reject disordered series segment",
    legacyAliases: ["OUT_OF_ORDER"],
  }),
  def({
    code: "E4_MISSING_TIMEFRAME",
    description: "Required analysis timeframe is absent",
    severity: "blocking",
    statusContribution: "INCOMPLETE",
    facet: "completeness",
    blockingDefault: true,
    operationalMeaning: "Incomplete multi-timeframe scope",
    legacyAliases: ["MISSING_TIMEFRAME", "REQUIRED_TIMEFRAME_MISSING", "TIMEFRAME_EMPTY"],
  }),
  def({
    code: "E4_INSUFFICIENT_CANDLES",
    description: "Candle history below required minimum for scope",
    severity: "blocking",
    statusContribution: "INCOMPLETE",
    facet: "completeness",
    blockingDefault: true,
    operationalMeaning: "Incomplete history for consumer requirement",
    legacyAliases: ["INSUFFICIENT_CANDLES", "INSUFFICIENT_HISTORY", "COVERAGE_BELOW_REQUIREMENT", "EMPTY_SERIES"],
  }),
  def({
    code: "E4_HIGH_GAP_RATIO",
    description: "Approximate missing-bar ratio exceeds 0.15 warn threshold",
    severity: "warning",
    statusContribution: "DEGRADED",
    facet: "completeness",
    blockingDefault: false,
    operationalMeaning: "WARNING only — never auto-block or invalidate solely from 0.15 ratio",
    legacyAliases: ["HIGH_GAP_RATIO"],
  }),
  def({
    code: "E4_SESSION_GAP_INFORMATIONAL",
    description: "Possible session/weekend gap (informational)",
    severity: "info",
    statusContribution: "VALID",
    facet: "completeness",
    blockingDefault: false,
    operationalMeaning: "Do not alone block VALID",
    legacyAliases: ["POSSIBLE_SESSION_GAP", "UNKNOWN_GAP", "POSSIBLE_GAP", "UNKNOWN_SESSION_GAP"],
  }),
  def({
    code: "E4_STALE_QUOTE",
    description: "Trusted tick age exceeds stale freshness window",
    severity: "blocking",
    statusContribution: "STALE",
    facet: "freshness",
    blockingDefault: true,
    operationalMeaning: "Stale observation; OpenAI blocked by Phase 2; Charts Intel DISPLAY_ONLY later",
    legacyAliases: ["STALE_QUOTE", "QUOTE_STALE", "STALE_TICK"],
  }),
  def({
    code: "E4_STALE_CANDLE_TIP",
    description: "Forming/closed tip age exceeds tip-grace policy",
    severity: "degraded",
    statusContribution: "STALE",
    facet: "freshness",
    blockingDefault: false,
    operationalMeaning: "Tip stale relative to TF grace; not forming-as-closed",
    legacyAliases: ["STALE_TF_TIP"],
  }),
  def({
    code: "E4_UTC_PROVENANCE_UNTRUSTED",
    description: "UTC normalization is untrusted or incomplete",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "lineage",
    blockingDefault: false,
    operationalMeaning: "Never invent UTC; preserve broker domain",
    legacyAliases: ["UNTRUSTED_TIMESTAMP", "TIMEBASE_UNCERTAIN", "TIMEBASE_MIXED", "CLOCK_DOMAINS_INCOMPARABLE"],
  }),
  def({
    code: "E4_UTC_MISSING",
    description: "Trusted UTC open/tick time is absent",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "lineage",
    blockingDefault: false,
    operationalMeaning: "Missing UTC is not fabricated",
    legacyAliases: ["QUOTE_TIME_UNAVAILABLE", "TICK_AGE_UNAVAILABLE"],
  }),
  def({
    code: "E4_PARTIAL_SNAPSHOT",
    description: "Ingest snapshot is partial relative to expected symbol set",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "completeness",
    blockingDefault: false,
    operationalMeaning: "Recovery/partial ingest; do not invent missing symbols",
    legacyAliases: ["VALID_PARTIAL_SNAPSHOT"],
  }),
  def({
    code: "E4_FEED_UNAVAILABLE",
    description: "Expected market feed has no usable observation",
    severity: "blocking",
    statusContribution: "UNAVAILABLE",
    facet: "operational",
    blockingDefault: true,
    operationalMeaning: "UNAVAILABLE even if MT5 process is UP; not INVALID solely for emptiness",
    legacyAliases: ["FEED_UNAVAILABLE", "QUOTE_MISSING"],
  }),
  def({
    code: "E4_MT5_DISCONNECTED",
    description: "MT5 terminal/agent connection is down",
    severity: "blocking",
    statusContribution: "UNAVAILABLE",
    facet: "operational",
    blockingDefault: true,
    operationalMeaning: "Preserve process/feed labels separately from quality rollup",
    legacyAliases: ["MT5_DISCONNECTED", "DISCONNECTED"],
  }),
  def({
    code: "E4_RECOVERY_IN_PROGRESS",
    description: "Hub/quote recovery is in progress",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "recovery",
    blockingDefault: false,
    operationalMeaning: "LKG may still serve; mark recoveryState",
    legacyAliases: ["RECOVERING"],
  }),
  def({
    code: "E4_C7_MISMATCH",
    description: "Recovery-triggered C7 reconcile reported OHLC mismatch",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "integrity",
    blockingDefault: false,
    operationalMeaning: "C7 remains recovery-only; no periodic worker",
    legacyAliases: ["GENUINE_OHLC_MISMATCH", "C7_MISMATCH"],
  }),
  def({
    code: "E4_FORMING_AS_CLOSED",
    description: "Forming candle was treated as closed confirmation",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "integrity",
    blockingDefault: true,
    operationalMeaning: "Hard misuse — forming must never confirm as closed",
    legacyAliases: ["CANDLE_STATE_POLICY_VIOLATION", "FORMING_AS_CLOSED"],
  }),
  def({
    code: "E4_MISSING_SOURCE_LINEAGE",
    description: "Source identity / lineage is missing",
    severity: "degraded",
    statusContribution: "DEGRADED",
    facet: "lineage",
    blockingDefault: false,
    operationalMeaning: "Do not invent sourceId",
    legacyAliases: ["CATALOG_PROVENANCE_UNKNOWN", "MISSING_SOURCE_LINEAGE"],
  }),
  def({
    code: "E4_PROVIDER_MISMATCH",
    description: "Provider is not HFM_MT5 for Forex quality scope",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "lineage",
    blockingDefault: true,
    operationalMeaning: "Reject non-HFM Forex quality attribution",
    legacyAliases: ["PROVIDER_MISMATCH", "PROVIDER_SCOPE_MISMATCH"],
  }),
  def({
    code: "E4_SYMBOL_MISMATCH",
    description: "Symbol label disagrees with evaluation scope",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "validity",
    blockingDefault: true,
    operationalMeaning: "Scope integrity failure",
    legacyAliases: ["SYMBOL_MISMATCH", "SYMBOL_SCOPE_MISMATCH", "TIMEFRAME_MISMATCH"],
  }),
  def({
    code: "E4_TF_VALIDATION_FAILED",
    description: "Timeframe dataset validationStatus rejected/unavailable",
    severity: "blocking",
    statusContribution: "INVALID",
    facet: "validity",
    blockingDefault: true,
    operationalMeaning: "Dataset unusable for analysis scope",
    legacyAliases: ["TF_VALIDATION_FAILED", "UNSUPPORTED_CANDLE_STATE", "MALFORMED_FIELD"],
  }),
  def({
    code: "E4_MARKET_CLOSED_QUOTE",
    description: "Market closed / broker clock frozen quote context",
    severity: "info",
    statusContribution: "VALID",
    facet: "operational",
    blockingDefault: false,
    operationalMeaning: "Session label — not alone a quality INVALID/UNAVAILABLE",
    legacyAliases: ["MARKET_CLOSED_QUOTE", "MARKET_CLOSED"],
  }),
  def({
    code: "E4_TRADING_BREAK",
    description: "Symbol is in a trading break",
    severity: "info",
    statusContribution: "VALID",
    facet: "operational",
    blockingDefault: false,
    operationalMeaning: "Session label preserved separately from qualityStatus",
    legacyAliases: ["TRADING_BREAK"],
  }),
  def({
    code: "E4_UNKNOWN_LEGACY",
    description: "Legacy code/status was not recognized; preserved transparently",
    severity: "warning",
    statusContribution: "DEGRADED",
    facet: "unknown",
    blockingDefault: false,
    operationalMeaning: "Fail-soft unknown mapping — never invent evidence",
    legacyAliases: [],
  }),
] as const;

const BY_CODE = new Map<string, E4ReasonCodeDefinition>();
const BY_LEGACY = new Map<string, E4ReasonCodeDefinition>();

function rebuildIndexes(): void {
  BY_CODE.clear();
  BY_LEGACY.clear();
  for (const d of E4_REASON_CODE_DEFINITIONS) {
    if (BY_CODE.has(d.code)) {
      throw new Error(`Duplicate Engine 4 reason code: ${d.code}`);
    }
    BY_CODE.set(d.code, d);
    for (const alias of d.legacyAliases) {
      const key = alias.trim().toUpperCase();
      if (!key) continue;
      const existing = BY_LEGACY.get(key);
      if (existing && existing.code !== d.code) {
        throw new Error(
          `Duplicate legacy alias ${alias}: ${existing.code} vs ${d.code}`,
        );
      }
      BY_LEGACY.set(key, d);
    }
  }
}

rebuildIndexes();

export function listE4ReasonCodes(): readonly E4ReasonCodeDefinition[] {
  return E4_REASON_CODE_DEFINITIONS;
}

export function getE4ReasonCode(code: string): E4ReasonCodeDefinition | null {
  return BY_CODE.get(code) ?? null;
}

export function assertE4ReasonRegistryIntegrity(): {
  ok: boolean;
  duplicateCodes: string[];
  duplicateLegacyAliases: string[];
  count: number;
} {
  const seenCodes = new Set<string>();
  const duplicateCodes: string[] = [];
  const seenLegacy = new Set<string>();
  const duplicateLegacyAliases: string[] = [];
  for (const d of E4_REASON_CODE_DEFINITIONS) {
    if (seenCodes.has(d.code)) duplicateCodes.push(d.code);
    seenCodes.add(d.code);
    for (const a of d.legacyAliases) {
      const k = a.trim().toUpperCase();
      if (!k) continue;
      if (seenLegacy.has(k)) duplicateLegacyAliases.push(k);
      seenLegacy.add(k);
    }
  }
  return {
    ok: duplicateCodes.length === 0 && duplicateLegacyAliases.length === 0,
    duplicateCodes,
    duplicateLegacyAliases,
    count: E4_REASON_CODE_DEFINITIONS.length,
  };
}

/**
 * Resolve a legacy or canonical code to a registry definition.
 * Unknown codes map to E4_UNKNOWN_LEGACY without inventing evidence.
 */
export function resolveE4ReasonCode(rawCode: string | null | undefined): {
  definition: E4ReasonCodeDefinition;
  matchedLegacy: string | null;
  unknown: boolean;
} {
  const raw = String(rawCode ?? "").trim();
  if (!raw) {
    return {
      definition: BY_CODE.get("E4_UNKNOWN_LEGACY")!,
      matchedLegacy: null,
      unknown: true,
    };
  }
  const direct = BY_CODE.get(raw);
  if (direct) return { definition: direct, matchedLegacy: null, unknown: false };
  const legacy = BY_LEGACY.get(raw.toUpperCase());
  if (legacy) return { definition: legacy, matchedLegacy: raw, unknown: false };
  return {
    definition: BY_CODE.get("E4_UNKNOWN_LEGACY")!,
    matchedLegacy: raw,
    unknown: true,
  };
}
