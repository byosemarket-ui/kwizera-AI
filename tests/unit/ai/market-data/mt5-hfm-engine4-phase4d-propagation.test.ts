/**
 * Engine 4D — REST/SSE quality propagation tests (additive; observational).
 */
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  E4_QUALITY_WIRE_ENV_KEY,
  E4_SAFETY,
  E4_SSE_FINDINGS_SUMMARY_MAX_CODES,
  __resetE4QuoteQualityCacheForTests,
  attachE4AnalysisQualityRest,
  attachE4CandleQualityRest,
  attachE4MifQualityRest,
  attachE4QuoteQualityRest,
  attachE4QuoteQualitySse,
  buildFindingsSummary,
  getReusableE4QuoteQuality,
  isE4QualityWireEnabled,
  mergeE4QualityAttachment,
  putE4QuoteQualityCache,
  toE4QualityWireRest,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";
import type { HfmCanonicalQuote } from "../../../../ai/market-data/mt5-hfm/quote-types.js";

const QVID = "qvid-test-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function baseQuote(over: Partial<HfmCanonicalQuote> = {}): HfmCanonicalQuote {
  return {
    provider: "HFM_MT5",
    environment: "demo",
    server: "demo",
    symbol: "XAUUSD",
    bid: 2000,
    ask: 2000.5,
    last: null,
    spread: 0.5,
    spreadPoints: 50,
    brokerSpreadPoints: null,
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    quoteTimestamp: 1_700_000_000,
    quoteTimestampMs: 1_700_000_000_000,
    quoteTimestampUtc: "2023-11-14T22:13:20.000Z",
    quoteTimestampUtcMs: 1_700_000_000_000,
    brokerUtcOffsetSec: 0,
    measuredDeltaSec: null,
    receivedAtUtc: "2023-11-14T22:13:21.000Z",
    clockSkewSec: null,
    timestampSource: "TimeCurrent",
    timestampNormalizationStatus: "OK",
    timestampNormalizationReason: null,
    marketSessionState: "MARKET_OPEN",
    marketSessionReason: null,
    brokerClockFrozen: false,
    snapshotAgeSec: 1,
    tickAgeSec: 1,
    receiptAgeSec: 1,
    quoteFreshnessStatus: "FRESH_TICK",
    dataQualityStatus: "OK",
    freshnessReason: null,
    quoteVersionId: QVID,
    quoteProvenance: "LIVE_ACCEPTED",
    receivedAt: "2023-11-14T22:13:21.000Z",
    sequence: 1,
    status: "LIVE",
    validation: { verdict: "ACCEPT", errors: [], warnings: [] },
    source: "HFM_MT5",
    acquisitionMethod: "SymbolInfoTick",
    previousStatus: null,
    statusReason: null,
    statusChangedAt: null,
    mutatesBroker: false,
    placesOrders: false,
    acceptsForExecution: false,
    tickVolume: null,
    realVolume: null,
    ...over,
  } as HfmCanonicalQuote;
}

beforeEach(() => {
  __resetE4QuoteQualityCacheForTests();
  delete process.env[E4_QUALITY_WIRE_ENV_KEY];
});

afterEach(() => {
  delete process.env[E4_QUALITY_WIRE_ENV_KEY];
});

describe("Engine 4D — wire flag", () => {
  it("defaults enabled when unset; disables on 0/false/off", () => {
    expect(isE4QualityWireEnabled({})).toBe(true);
    expect(isE4QualityWireEnabled({ [E4_QUALITY_WIRE_ENV_KEY]: "0" })).toBe(false);
    expect(isE4QualityWireEnabled({ [E4_QUALITY_WIRE_ENV_KEY]: "false" })).toBe(false);
    expect(isE4QualityWireEnabled({ [E4_QUALITY_WIRE_ENV_KEY]: "1" })).toBe(true);
  });

  it("kill-switch suppresses attachment (null merge)", () => {
    process.env[E4_QUALITY_WIRE_ENV_KEY] = "0";
    const att = attachE4QuoteQualityRest({
      symbol: "XAUUSD",
      quote: baseQuote(),
    });
    expect(att).toBeNull();
    const row = mergeE4QualityAttachment({ dataQualityStatus: "OK" }, att);
    expect(row.dataQualityStatus).toBe("OK");
    expect("e4Quality" in row).toBe(false);
  });
});

describe("Engine 4D — quote attachment", () => {
  it("attaches validated e4Quality without mutating legacy fields", () => {
    const legacy = { dataQualityStatus: "OK", quoteVersionId: QVID, bid: 1 };
    const att = attachE4QuoteQualityRest({
      symbol: "XAUUSD",
      quote: baseQuote(),
    });
    expect(att?.e4QualityError).toBeNull();
    expect(att?.e4Quality?.contractId).toBe("kwizera.hfm.engine4.quality.v1");
    expect(att?.e4Quality?.lineage.quoteVersionId).toBe(QVID);
    expect(att?.e4Quality?.placesOrders).toBe(false);
    expect(att?.e4Quality?.acceptsForExecution).toBe(false);
    expect((att?.e4Quality as { consumerDecisions?: unknown })?.consumerDecisions).toBeUndefined();
    const merged = mergeE4QualityAttachment(legacy, att);
    expect(merged.dataQualityStatus).toBe("OK");
    expect(merged.quoteVersionId).toBe(QVID);
    expect(merged.bid).toBe(1);
    expect(merged.e4Quality?.qualityId).toBeTruthy();
  });

  it("SSE compact projection bounds findings and matches quoteVersionId", () => {
    const q = baseQuote();
    const sse = attachE4QuoteQualitySse({ symbol: q.symbol, quote: q });
    expect(sse?.e4Quality?.findingsSummary.count).toBeGreaterThanOrEqual(0);
    expect(sse?.e4Quality?.findingsSummary.codes.length).toBeLessThanOrEqual(
      E4_SSE_FINDINGS_SUMMARY_MAX_CODES,
    );
    expect(sse?.e4Quality?.lineage.quoteVersionId).toBe(QVID);
    expect((sse?.e4Quality as { findings?: unknown })?.findings).toBeUndefined();
    // quotePayloadForSse uses the same attachE4QuoteQualitySse mapper (parity covered below).
  });

  it("REST/SSE share identity for same quoteVersionId", () => {
    const q = baseQuote();
    const rest = attachE4QuoteQualityRest({ symbol: q.symbol, quote: q });
    const sse = attachE4QuoteQualitySse({ symbol: q.symbol, quote: q });
    expect(rest?.e4Quality?.qualityId).toBe(sse?.e4Quality?.qualityId);
    expect(rest?.e4Quality?.lineage.quoteVersionId).toBe(
      sse?.e4Quality?.lineage.quoteVersionId,
    );
  });

  it("identity mismatch prevents cross-quote attachment via cache", () => {
    const q = baseQuote();
    const first = attachE4QuoteQualityRest({ symbol: "XAUUSD", quote: q });
    expect(first?.e4Quality).toBeTruthy();
    const reused = getReusableE4QuoteQuality({
      quoteVersionId: QVID,
      symbol: "EURUSD",
      sourceId: "hfm-quote-service",
    });
    expect(reused).toBeNull();
  });

  it("stale cache entry is rejected", () => {
    const q = baseQuote();
    const att = attachE4QuoteQualityRest({ symbol: "XAUUSD", quote: q });
    expect(att?.e4Quality).toBeTruthy();
    putE4QuoteQualityCache(att!.e4Quality as never, Date.now() - 120_000);
    // Force store older entry by putting with old timestamp already done;
    // reusable check with max age 1000ms should reject.
    const hit = getReusableE4QuoteQuality({
      quoteVersionId: QVID,
      symbol: "XAUUSD",
      sourceId: "hfm-quote-service",
      nowMs: Date.now(),
      maxQualityAgeMs: 1_000,
    });
    // After put with old storedAt — getReusable uses quality.evaluatedAtMs from result,
    // which is recent from attach. Re-put the quality object with age via evaluatedAt:
    const aged = {
      ...att!.e4Quality!,
      evaluatedAtMs: Date.now() - 60_000,
      evaluatedAt: new Date(Date.now() - 60_000).toISOString(),
    };
    putE4QuoteQualityCache(aged as never, Date.now());
    const stale = getReusableE4QuoteQuality({
      quoteVersionId: QVID,
      symbol: "XAUUSD",
      sourceId: "hfm-quote-service",
      nowMs: Date.now(),
      maxQualityAgeMs: 5_000,
    });
    expect(stale).toBeNull();
    void hit;
  });
});

describe("Engine 4D — candles", () => {
  it("aggregates E2+E3; forming never treatFormingAsClosed", () => {
    const att = attachE4CandleQualityRest({
      symbol: "XAUUSD",
      timeframe: "H1",
      candleCount: 200,
      candleState: "forming",
      brokerOpenTimeSec: 1_700_000_000,
      openTimeUtcSec: 1_700_000_000,
      timestampNormalizationStatus: "OK",
      claimedTimeDomain: "broker",
    });
    expect(att?.e4QualityError).toBeNull();
    expect(att?.e4Quality?.dataKind).toBe("candle_series");
    expect(att?.e4Quality?.placesOrders).toBe(false);
    const codes = att?.e4Quality?.findings.map((f) => f.code) ?? [];
    expect(codes).not.toContain("FORMING_AS_CLOSED");
  });

  it("HIGH_GAP_RATIO remains warning-only when provided as missingBarRatio", () => {
    const att = attachE4CandleQualityRest({
      symbol: "XAUUSD",
      timeframe: "M15",
      candleCount: 100,
      missingBarRatio: 0.2,
      candleState: "closed",
      brokerOpenTimeSec: 1_700_000_000,
      claimedTimeDomain: "broker",
    });
    const gap = att?.e4Quality?.findings.find(
      (f) => f.code === "E4_HIGH_GAP_RATIO" || f.code === "HIGH_GAP_RATIO",
    );
    if (gap) {
      expect(gap.blockingDefault).toBe(false);
      expect(gap.statusContribution).not.toBe("INVALID");
    }
  });

  it("C7 mismatch maps without inventing provenance", () => {
    const att = attachE4CandleQualityRest({
      symbol: "XAUUSD",
      timeframe: "M5",
      candleCount: 50,
      candleState: "closed",
      c7Verdict: "GENUINE_OHLC_MISMATCH",
      claimedTimeDomain: "broker",
    });
    const c7 = att?.e4Quality?.findings.find((f) => f.code === "E4_C7_MISMATCH");
    expect(c7).toBeTruthy();
    expect(att?.e4Quality?.integrity.c7Verdict).toBe("GENUINE_OHLC_MISMATCH");
  });
});

describe("Engine 4D — analysis and MIF", () => {
  it("analysis attaches structured e4Quality; Phase2 approval not invented", () => {
    const att = attachE4AnalysisQualityRest({
      symbol: "XAUUSD",
      status: "VALID",
      approvedForAiReasoning: true,
      snapshotId: "snap-1",
      snapshotHash: "h".padEnd(64, "a"),
    });
    expect(att?.e4Quality?.dataKind).toBe("analysis_context");
    expect(att?.e4Quality?.qualityStatus).toBeTruthy();
    // Wire omits consumerDecisions
    expect(toE4QualityWireRest(att!.e4Quality as never).contractId).toBe(
      "kwizera.hfm.engine4.quality.v1",
    );
  });

  it("MIF attachment preserves status evidence and does not authorize", () => {
    const att = attachE4MifQualityRest({
      symbol: "XAUUSD",
      assessment: {
        status: "BLOCKED",
        assessmentId: "a1",
        inputIdentity: "id1",
        blockingCodes: ["INTEGRITY"],
      },
    });
    expect(att?.e4Quality).toBeTruthy();
    expect(att?.e4Quality?.placesOrders).toBe(E4_SAFETY.placesOrders);
    expect(att?.e4Quality?.acceptsForExecution).toBe(false);
  });

  it("MIF without assessment evidence fails closed (null quality + error)", () => {
    const att = attachE4MifQualityRest({ symbol: "XAUUSD", assessment: null });
    expect(att?.e4Quality).toBeNull();
    expect(att?.e4QualityError?.code).toBe("E4_QUALITY_UNAVAILABLE");
  });
});

describe("Engine 4D — safety negatives", () => {
  it("does not flip production policy or grant execution", () => {
    const att = attachE4QuoteQualityRest({
      symbol: "XAUUSD",
      quote: baseQuote({ dataQualityStatus: "STALE" }),
    });
    expect(att?.e4Quality?.placesOrders).toBe(false);
    expect(att?.e4Quality?.acceptsForExecution).toBe(false);
    expect(att?.e4Quality?.analyticalConfidenceIsNotWinProbability).toBe(true);
    expect((att?.e4Quality as { consumerDecisions?: unknown })?.consumerDecisions).toBeUndefined();
  });

  it("adapter exception path yields null quality + safe error", () => {
    // Force failure via empty symbol through merge path
    const att = attachE4QuoteQualityRest({
      symbol: "",
      quote: baseQuote({ symbol: "" }),
    });
    expect(att?.e4Quality).toBeNull();
    expect(att?.e4QualityError?.code).toBeTruthy();
    expect(att?.e4QualityError?.message).not.toMatch(/stack|Bearer|api_key/i);
  });

  it("buildFindingsSummary truncates codes", () => {
    const att = attachE4CandleQualityRest({
      symbol: "XAUUSD",
      timeframe: "H1",
      candleCount: 1,
      requiredMinCandles: 100,
      missingBarRatio: 0.5,
      candleState: "closed",
      c7Verdict: "GENUINE_OHLC_MISMATCH",
      incompatibleTimeDomains: true,
      claimedTimeDomain: "mixed",
    });
    expect(att?.e4Quality).toBeTruthy();
    const summary = buildFindingsSummary(att!.e4Quality as never, 2);
    expect(summary.codes.length).toBeLessThanOrEqual(2);
    expect(summary.count).toBeGreaterThanOrEqual(summary.codes.length);
  });
});
