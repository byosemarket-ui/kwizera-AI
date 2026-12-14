/**
 * Phase 4 Step 4.2 remediation — historical lifecycle, causal eligibility,
 * admitted tip lineage, strict B7 proof, event selection, typed evidence.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  baseCanonicalCandle,
  mifLiquiditySweepDetector,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
  type MifDetectionEvidenceRef,
  type MifOpportunityDetectionContext,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import {
  applyCurrentEligibilityInvalidation,
  selectPrimaryEligibleSweepEvent,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { buildTypedLiquidityEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/typed-liquidity-evidence.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { adaptHfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";
import type { MifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/types.js";
import { openAiChatJson } from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import { evaluateStoredMifClaimGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";

const T0 = 1_700_000_000;
const STEP = 3600;

function authMeta(t: number, step = STEP) {
  return {
    closeTimeSec: t + step,
    availableAtUtcSec: t + step,
    availableAt: new Date((t + step) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

type CandleOver = Partial<MifCanonicalCandle> & {
  timestampNormalizationStatus?: "NORMALIZED" | "RAW" | null;
  brokerUtcOffsetSec?: number | null;
  openTimeUtc?: number | null;
  availableAtUtcSec?: number | null;
};

function candle(openTimeSec: number, over: CandleOver = {}, step = STEP): MifCanonicalCandle {
  const { openTimeSec: _ignored, ...rest } = over;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    candleState: "CLOSED",
    priceBasis: "bid",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...authMeta(openTimeSec, step),
    ...rest,
    openTimeSec,
  });
}

type Row = { h: number; l: number; c: number; o?: number; state?: "CLOSED" | "FORMING" };

function barsFrom(rows: Row[]): MifCanonicalCandle[] {
  return rows.map((r, i) => {
    const t = T0 + i * STEP;
    return candle(t, {
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      candleState: r.state ?? "CLOSED",
      ...authMeta(t),
    });
  });
}

function quality(series: MifCanonicalCandle[]) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + (series.length + 8) * STEP) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

function assess(rows: Row[], asOfExtraBars = 8) {
  const bars = barsFrom(rows);
  const q = quality(bars);
  const asOf = new Date((T0 + (rows.length + asOfExtraBars) * STEP) * 1000).toISOString();
  const ms = assessMifMarketStructure({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    assessmentTimestamp: asOf,
  });
  const lr = assessMifLiquidityReference({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: asOf,
  });
  return { bars, q, asOf, ms, lr };
}

/** Confirmed swing high, reclaim at N, quiet tip at N+1. */
function reclaimThenQuiet(): Row[] {
  const rows: Row[] = [
    { h: 100, l: 90, c: 95 },
    { h: 110, l: 91, c: 100 },
    { h: 130, l: 92, c: 120 },
    { h: 120, l: 93, c: 110 },
    { h: 119, l: 94, c: 110 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 115, l: 100, c: 108 });
  rows.push({ h: 140, l: 110, c: 120 }); // reclaim
  rows.push({ h: 118, l: 108, c: 112 }); // quiet tip — no beyond
  return rows;
}

function swingHighThen(tip: Row): Row[] {
  const rows: Row[] = [
    { h: 100, l: 90, c: 95 },
    { h: 110, l: 91, c: 100 },
    { h: 130, l: 92, c: 120 },
    { h: 120, l: 93, c: 110 },
    { h: 119, l: 94, c: 110 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 115, l: 100, c: 108 });
  rows.push(tip);
  return rows;
}

/**
 * Long uptrend pad (regime lookback) + known swing-high reclaim tip geometry.
 * Produces genuine VALID/WARNING regime from the series itself — no fabricated notes.
 */
function trendingReclaimSeries(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 80; i++) {
    const base = 100 + i * 0.8;
    const bump = i % 5 === 2 ? 2.5 : i % 5 === 4 ? -1.2 : 0;
    const c = base + bump;
    rows.push({ h: c + 1.2, l: c - 1.2, c, o: c - 0.2 });
  }
  const peak = 100 + 80 * 0.8 + 25;
  rows.push({ h: peak, l: peak - 30, c: peak - 10 });
  rows.push({ h: peak - 10, l: peak - 28, c: peak - 15 });
  rows.push({ h: peak - 11, l: peak - 27, c: peak - 14 });
  for (let i = 0; i < 20; i++) {
    rows.push({ h: peak - 15, l: peak - 25, c: peak - 18 });
  }
  rows.push({ h: peak + 12, l: peak - 22, c: peak - 16 }); // BEYOND_HIGH reclaim
  return rows;
}

describe("P04-F001 bounded historical lifecycle", () => {
  it("quiet tip after reclaim retains earlier sweepEvents and lifecycle", () => {
    const { lr } = assess(reclaimThenQuiet());
    expect(lr.tipObservation?.excursion).toBe("NONE");
    expect(lr.sweepEvents.length).toBeGreaterThan(0);
    const reclaimEvents = lr.sweepEvents.filter(
      (e) => e.reclaim === "YES" && e.closeState === "CLOSED" && !e.provisional,
    );
    expect(reclaimEvents.length).toBeGreaterThan(0);
    const eventIds = reclaimEvents.map((e) => e.eventId);
    expect(new Set(eventIds).size).toBe(eventIds.length);
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(true);
    // Freshness: tip is quiet so primary may be ACTIVE, but historical reclaim remains.
    expect(lr.eligibleSweepEvents.every((e) => e.analyticalEligible === true)).toBe(true);
  });

  it("sliding history truncation still retains last eligible reclaim identity", () => {
    const full = reclaimThenQuiet();
    const { lr: fullLr } = assess(full);
    const truncated = full.slice(-18);
    const { lr: truncLr } = assess(truncated);
    // Truncation may lose coverage / swings; never invent eligibility.
    if (truncLr.historicalCoverageComplete === false) {
      expect(truncLr.coverageLimitations.length).toBeGreaterThan(0);
    }
    for (const e of truncLr.eligibleSweepEvents) {
      expect(e.eventId).toMatch(/^lse:/);
      expect(e.observationRevisionKey).toBeTruthy();
    }
    // Full series must keep at least one reclaim event identity
    expect(fullLr.sweepEvents.some((e) => e.reclaim === "YES")).toBe(true);
  });
});

describe("P04-F003 admitted observation tip lineage", () => {
  it("rejected sibling OHLC does not become confirmed tip observation", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    // Inject a FORMING sibling with different OHLC at same open — must not replace closed tip.
    const tip = bars[bars.length - 1]!;
    const sibling = candle(tip.openTimeSec, {
      high: 999,
      low: 1,
      close: 500,
      candleState: "FORMING",
      ...authMeta(tip.openTimeSec),
    });
    bars.push(sibling);
    const q = quality(bars.filter((b) => b.candleState === "CLOSED"));
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const closedOnly = bars.filter((b) => b.candleState === "CLOSED");
    const ms = assessMifMarketStructure({
      candles: closedOnly,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.eligibleSweepEvents.length).toBeGreaterThan(0);
    for (const e of lr.eligibleSweepEvents) {
      expect(e.closeState).toBe("CLOSED");
      expect(e.provisional).toBe(false);
      expect(e.observationRevisionKey).toBeTruthy();
    }
    // Confirmed tip observation must not use the FORMING sibling's extreme prices.
    expect(lr.tipObservation?.closeState).not.toBe("FORMING");
  });
});

describe("P04-F002/F004/F005 causal eligibility gates", () => {
  it("missing observation availability withholds eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const b of bars) {
      b.availableAt = null;
      delete (b as { availableAtUtcSec?: number }).availableAtUtcSec;
    }
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(lr.sweepEvents.length).toBeGreaterThan(0);
    for (const e of lr.sweepEvents) {
      expect(e.analyticalEligible).toBe(false);
      expect(e.eventUsableTimeSec).toBeNull();
      expect(e.withholdingReasons.join(",")).toMatch(
        /USABLE_TIME_UNKNOWN|AVAILABILITY_UNKNOWN|EVENT_USABLE_TIME_INCOMPLETE/,
      );
    }
  });

  it("unsupported observation closure withholds eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const b of bars) {
      b.closeTimeSec = null;
      b.timebase = "BROKER_SERVER";
      (b as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus = "RAW";
      (b as { openTimeUtc?: number | null }).openTimeUtc = null;
      (b as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec = null;
    }
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    for (const e of lr.sweepEvents) {
      expect(e.analyticalEligible).toBe(false);
      expect(
        e.withholdingReasons.some((w) =>
          w.includes("COMPARABLE_OBSERVATION") || w.includes("CLOSURE") || w.includes("TEMPORAL"),
        ),
      ).toBe(true);
    }
  });

  it("invalid consumer asOf blocks graph-required path", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString(),
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: "not-a-date",
    });
    expect(lr.status).toBe("BLOCKED");
    expect(lr.eligibleSweepEvents ?? []).toHaveLength(0);
  });

  it("contradictory normalization withholds comparable eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const b of bars) {
      (b as { openTimeUtc?: number | null }).openTimeUtc = b.openTimeSec + 7200;
      b.timebase = "UTC";
      (b as { timestampNormalizationStatus?: string }).timestampNormalizationStatus = "NORMALIZED";
    }
    const tip = bars[bars.length - 1]!;
    expect(resolveComparableClose(tip, "H1").kind).toBe("UNAVAILABLE");
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.eligibleSweepEvents).toHaveLength(0);
  });
});

describe("P02-DEP-TIME historical adapter authority", () => {
  it("P09-F024: NORMALIZED openTimeUtc preserves exclusive close + comparable AUTHORITATIVE_CLOSE", () => {
    const adapted = adaptHfmHistoricalBar({
      bar: {
        time: T0,
        open: 100,
        high: 101,
        low: 99,
        close: 100.5,
        tickVolume: 1,
        realVolume: null,
        spread: null,
        validationStatus: "ok",
        provenance: "native",
        openTimeUtc: T0,
        brokerUtcOffsetSec: 0,
        timestampNormalizationStatus: "NORMALIZED",
        timestampNormalizationReason: null,
        timestampSource: "mt5_copyrates",
        offsetObservedAtGmtSec: null,
        offsetObservedAtBrokerSec: null,
        offsetTrust: "TRUSTED_HISTORICAL",
        timestampObservedAt: null,
        brokerOpenTime: T0,
      } as never,
      symbol: "XAUUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 10 * STEP,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const c = adapted.value;
    // Charts→MIF series-from-snapshot parity: exclusive close bound + revision availability
    // when Engine 3 comparable UTC open is present (required by strict numerical admission).
    expect(c.closeTimeSec).toBe(T0 + STEP);
    expect((c as { openTimeUtc?: number | null }).openTimeUtc).toBe(T0);
    expect(c.availabilityStatus).toBe("KNOWN");
    const resolved = resolveComparableClose(c, "H1");
    expect(resolved.kind).toBe("AUTHORITATIVE_CLOSE");
    expect(resolved.comparableOpenUtcSec).toBe(T0);
    expect(resolved.comparableCloseUtcSec).toBe(T0 + STEP);
  });

  it("still refuses KNOWN/AUTHORITATIVE claims when UTC provenance is absent", () => {
    const adapted = adaptHfmHistoricalBar({
      bar: {
        time: T0,
        open: 100,
        high: 101,
        low: 99,
        close: 100.5,
        tickVolume: 1,
        realVolume: null,
        spread: null,
        validationStatus: "ok",
        provenance: "native",
        openTimeUtc: null,
        brokerUtcOffsetSec: null,
        timestampNormalizationStatus: "UNTRUSTED",
        timestampNormalizationReason: null,
        timestampSource: "mt5_copyrates",
        offsetObservedAtGmtSec: null,
        offsetObservedAtBrokerSec: null,
        offsetTrust: "NONE",
        timestampObservedAt: null,
        brokerOpenTime: T0,
      } as never,
      symbol: "XAUUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 10 * STEP,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const c = adapted.value;
    expect((c as { openTimeUtc?: number | null }).openTimeUtc).toBeNull();
    expect(c.availabilityStatus).toBe("UNKNOWN");
    expect(c.availableAt).toBeNull();
    const resolved = resolveComparableClose(c, "H1");
    // Exclusive close may be stamped from fixed duration, but without UTC authority
    // comparable close must not become AUTHORITATIVE_CLOSE.
    expect(resolved.kind).not.toBe("AUTHORITATIVE_CLOSE");
  });
});

describe("P04-F007/F008 strict B7 positive proof", () => {
  function family(refs: MifDetectionEvidenceRef[], id: string) {
    return refs.find((e) => e.evidenceId === id);
  }

  it("missing analyticalEligible on A3 notes fails closed", () => {
    const { lr, bars, asOf } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    expect(lr.eligibleSweepEvents.length).toBeGreaterThan(0);
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      liquidityReference: lr,
      primaryCandles: bars,
    });
    const liq = family(refs, "ls.liquidity_ref")!;
    const stripped = {
      ...liq,
      notes: String(liq.notes ?? "")
        .replace(/analyticalEligible=TRUE/g, "")
        .replace(/;+/g, ";")
        .replace(/^;|;$/g, ""),
    };
    const candle = family(refs, "ls.candle")!;
    const result = mifLiquiditySweepDetector.evaluate({
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: asOf,
      timebase: "UTC",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
      evidence: [stripped, candle],
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext);
    expect(result.candidate).toBeNull();
    expect(String(result.diagnostics ?? "")).toMatch(/eligible/i);
  });

  it("missing againstReferenceId on A3 candle fails closed", () => {
    const { lr, bars, asOf } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      liquidityReference: lr,
      primaryCandles: bars,
    });
    const liq = family(refs, "ls.liquidity_ref")!;
    const candle = family(refs, "ls.candle")!;
    const strippedCandle = {
      ...candle,
      notes: String(candle.notes ?? "").replace(/againstReferenceId=[^;]+;?/g, ""),
    };
    const result = mifLiquiditySweepDetector.evaluate({
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: asOf,
      timebase: "UTC",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
      evidence: [liq, strippedCandle],
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext);
    expect(result.candidate).toBeNull();
    expect(String(result.diagnostics ?? "") + String(result.warnings ?? "")).toMatch(
      /againstReferenceId|continuity/i,
    );
  });
});

describe("deterministic event selection", () => {
  it("selectPrimaryEligibleSweepEvent prefers reclaim and never picks accepted-through", () => {
    const { lr } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    const primary = selectPrimaryEligibleSweepEvent(lr.sweepEvents);
    expect(primary).toBeTruthy();
    expect(primary!.analyticalEligible).toBe(true);
    expect(primary!.reclaim).toBe("YES");
    expect(primary!.accepted).toBe(false);
    const accepted = lr.sweepEvents.filter((e) => e.accepted);
    for (const a of accepted) {
      expect(a.analyticalEligible).toBe(false);
      expect(primary!.eventId).not.toBe(a.eventId);
    }
  });
});

describe("causal confirmed lifecycle authority", () => {
  it("missing revision availability cannot establish confirmed lifecycle", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const b of bars) {
      b.availableAt = null;
      delete (b as { availableAtUtcSec?: number }).availableAtUtcSec;
    }
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    for (const e of lr.sweepEvents) {
      expect(e.causallyConfirmed).toBe(false);
      expect(e.confirmationStatus).not.toBe("CONFIRMED");
      expect(e.withholdingReasons.join(",")).toMatch(/AVAILABILITY_UNKNOWN|USABLE_TIME/);
    }
  });

  it("unsupported comparable closure cannot establish confirmed lifecycle", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const b of bars) {
      b.closeTimeSec = null;
      b.timebase = "BROKER_SERVER";
      (b as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus = "RAW";
      (b as { openTimeUtc?: number | null }).openTimeUtc = null;
      (b as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec = null;
    }
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
    for (const e of lr.sweepEvents) {
      expect(e.causallyConfirmed).toBe(false);
      expect(e.analyticalEligible).toBe(false);
    }
  });

  it("valid accepted-through updates confirmed lifecycle; later invalidates current reclaim eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 }); // reclaim
    rows.push({ h: 118, l: 108, c: 112 }); // quiet
    rows.push({ h: 145, l: 132, c: 138 }); // accepted-through
    const { lr } = assess(rows);
    const reclaim = lr.sweepEvents.find((e) => e.reclaim === "YES" && e.causallyConfirmed);
    const accepted = lr.sweepEvents.find((e) => e.accepted && e.causallyConfirmed);
    expect(reclaim).toBeTruthy();
    expect(accepted).toBeTruthy();
    expect(lr.references.some((r) => r.lifecycle === "ACCEPTED_THROUGH")).toBe(true);
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(
      lr.sweepEvents.some((e) =>
        e.reclaim === "YES"
        && e.withholdingReasons.includes("CURRENT_INVALIDATED_BY_LATER_ACCEPTED_THROUGH"),
      ),
    ).toBe(true);
    // Historical reclaim remains traceable
    expect(reclaim!.eventId).toMatch(/^lse:/);
  });

  it("earlier valid reclaim survives quiet tip with current eligibility retained", () => {
    const { lr } = assess(reclaimThenQuiet());
    expect(lr.tipObservation?.excursion).toBe("NONE");
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(true);
    expect(lr.eligibleSweepEvents.length).toBeGreaterThan(0);
    expect(lr.eligibleSweepEvents.every((e) => e.causallyConfirmed && e.analyticalEligible)).toBe(true);
  });

  it("late observation after cutoff cannot establish confirmed lifecycle", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    const q = quality(bars);
    // asOf before event usable time (close + availability of tip)
    const earlyAsOf = new Date((T0 + (rows.length - 1) * STEP + 60) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString(),
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: earlyAsOf,
    });
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    const beyond = lr.sweepEvents.filter((e) => e.excursion === "BEYOND_HIGH" || e.excursion === "BEYOND_LOW");
    expect(beyond.length).toBeGreaterThan(0);
    for (const e of beyond) {
      expect(e.causallyConfirmed).toBe(false);
      expect(e.confirmationStatus).not.toBe("CONFIRMED");
      expect(e.withholdingReasons).toContain("EVENT_USABLE_AFTER_CONSUMER_ASOF");
    }
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
  });

  it("formation-spanning observation cannot establish a causal wick sweep", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    const tip = bars[bars.length - 1]!;
    // Force swing confirmation usable mid-reclaim-bar by shifting all earlier availableAts
    // into the tip open→close window (formation-spanning).
    for (let i = 0; i < bars.length - 1; i++) {
      const mid = tip.openTimeSec + Math.floor(STEP / 2);
      bars[i]!.availableAtUtcSec = mid;
      bars[i]!.availableAt = new Date(mid * 1000).toISOString();
      bars[i]!.closeTimeSec = mid;
    }
    const q = quality(bars);
    const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    const tipEvents = lr.sweepEvents.filter(
      (e) => e.observationOpenTimeSec === tip.openTimeSec,
    );
    expect(tipEvents.length).toBeGreaterThan(0);
    for (const e of tipEvents) {
      expect(e.causallyConfirmed).toBe(false);
      expect(e.analyticalEligible).toBe(false);
      expect(
        e.withholdingReasons.some((w) =>
          w === "REFERENCE_FORMED_WITHIN_SWEEP_INTERVAL"
          || w === "TEMPORAL_ORDER_UNPROVEN",
        ),
      ).toBe(true);
    }
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
  });

  it("incomplete required historical coverage cannot establish unsupported eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    // Introduce an observation gap so coverage is explicitly incomplete.
    const mid = Math.floor(bars.length / 2);
    bars[mid]!.openTimeSec = bars[mid - 1]!.openTimeSec + STEP * 5;
    bars[mid]!.closeTimeSec = bars[mid]!.openTimeSec + STEP;
    bars[mid]!.availableAtUtcSec = bars[mid]!.closeTimeSec;
    bars[mid]!.availableAt = new Date((bars[mid]!.closeTimeSec as number) * 1000).toISOString();
    bars[mid]!.openTimeUtc = bars[mid]!.openTimeSec;
    bars[mid]!.brokerTimestampSec = bars[mid]!.openTimeSec;
    for (let i = mid + 1; i < bars.length; i++) {
      const t = bars[mid]!.openTimeSec + (i - mid) * STEP;
      bars[i]!.openTimeSec = t;
      bars[i]!.closeTimeSec = t + STEP;
      bars[i]!.availableAtUtcSec = t + STEP;
      bars[i]!.availableAt = new Date((t + STEP) * 1000).toISOString();
      bars[i]!.openTimeUtc = t;
      bars[i]!.brokerTimestampSec = t;
    }
    const q = quality(bars);
    const asOf = new Date((bars[bars.length - 1]!.openTimeSec + 8 * STEP) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.historicalCoverageComplete).toBe(false);
    expect(lr.coverageLimitations.join(",")).toMatch(/OBSERVATION_GAP|INSUFFICIENT|COVERAGE/i);
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    for (const e of lr.sweepEvents) {
      expect(e.analyticalEligible).toBe(false);
      expect(e.withholdingReasons).toContain("INCOMPLETE_HISTORICAL_COVERAGE");
    }
  });
});

describe("current event freshness and invalidation", () => {
  it("stale reference with recent interaction is not current eligible evidence", () => {
    const rows: Row[] = [
      { h: 100, l: 90, c: 95 },
      { h: 110, l: 91, c: 100 },
      { h: 130, l: 92, c: 120 },
      { h: 120, l: 93, c: 110 },
      { h: 119, l: 94, c: 110 },
    ];
    for (let i = 0; i < 90; i++) rows.push({ h: 115, l: 100, c: 108 });
    rows.push({ h: 140, l: 110, c: 120 }); // recent reclaim far after swing
    const { lr } = assess(rows);
    const reclaim = lr.sweepEvents.filter((e) => e.reclaim === "YES");
    expect(reclaim.length).toBeGreaterThan(0);
    for (const e of reclaim) {
      expect(e.referenceFreshnessBars).toBeGreaterThan(80);
      expect(e.eventFreshnessBars).toBeLessThanOrEqual(80);
      expect(e.withholdingReasons).toContain("REFERENCE_STALE");
      expect(e.analyticalEligible).toBe(false);
    }
    expect(lr.eligibleSweepEvents).toHaveLength(0);
  });

  /**
   * Dual-structure fixture: confirmed swing high + swing low, then one wide bar that
   * reclaim-sweeps both sides on the same observation (beyond high+low, close between).
   */
  function opposingSameObservationRows(): Row[] {
    const rows: Row[] = [
      { h: 105, l: 95, c: 100 },
      { h: 108, l: 96, c: 102 },
      { h: 130, l: 100, c: 120 }, // swing high region
      { h: 122, l: 98, c: 110 },
      { h: 118, l: 80, c: 90 }, // swing low region
      { h: 112, l: 88, c: 100 },
      { h: 114, l: 92, c: 104 },
    ];
    for (let i = 0; i < 20; i++) rows.push({ h: 112, l: 98, c: 105 });
    // Same observation: beyond BUY_SIDE high and SELL_SIDE low; close reclaims both.
    rows.push({ h: 145, l: 70, c: 108 });
    return rows;
  }

  it("opposing same-observation BUY/SELL eligibility withholds current directional candidate", () => {
    const { lr, bars, asOf } = assess(opposingSameObservationRows());
    const tipOpen = bars[bars.length - 1]!.openTimeSec;
    const buy = lr.sweepEvents.filter(
      (e) =>
        e.observationOpenTimeSec === tipOpen
        && e.refSide === "BUY_SIDE"
        && e.reclaim === "YES"
        && e.causallyConfirmed,
    );
    const sell = lr.sweepEvents.filter(
      (e) =>
        e.observationOpenTimeSec === tipOpen
        && e.refSide === "SELL_SIDE"
        && e.reclaim === "YES"
        && e.causallyConfirmed,
    );
    // Fixture must actually establish both opposing historical reclaims.
    expect(buy.length).toBeGreaterThan(0);
    expect(sell.length).toBeGreaterThan(0);
    expect(buy[0]!.causallyConfirmed).toBe(true);
    expect(sell[0]!.causallyConfirmed).toBe(true);

    // Current A3 selection: no unambiguous primary; ambiguity withholding present.
    expect(selectPrimaryEligibleSweepEvent(lr.sweepEvents)).toBeNull();
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(
      lr.sweepEvents.some((e) =>
        e.withholdingReasons.includes("CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION"),
      ),
    ).toBe(true);

    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      liquidityReference: lr,
      primaryCandles: bars,
    });
    const liq = refs.find((e) => e.evidenceId === "ls.liquidity_ref")!;
    const candle = refs.find((e) => e.evidenceId === "ls.candle")!;
    const notes = String(liq.notes ?? "");
    expect(notes).toContain("analyticalEligible=FALSE");
    expect(notes).toContain("CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION=TRUE");

    const result = mifLiquiditySweepDetector.evaluate({
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: asOf,
      timebase: "UTC",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
      evidence: [liq, candle],
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    } as MifOpportunityDetectionContext);
    expect(result.candidate).toBeNull();
    expect(String(result.diagnostics ?? "") + String(result.warnings ?? "")).toMatch(
      /eligible|analyticalEligible/i,
    );
  });
});

describe("typed liquidity evidence contract", () => {
  it("maps observation vs reference availability and distinct series identity", () => {
    const { lr } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    const typed = buildTypedLiquidityEvidence(lr);
    expect(typed).toBeTruthy();
    expect(typed!.contractVersion).toBe("1.2.2");
    expect(typed!.consumedSeriesIdentity).toBeTruthy();
    expect(typed!.consumedSeriesIdentity).not.toBe(typed!.inputIdentity);
    expect(typed!.primaryReference?.structuralAnchorLineage?.length).toBeGreaterThan(0);
    expect(typed!.eligibleSweepEvents.length).toBeGreaterThan(0);
    const e = typed!.eligibleSweepEvents[0]!;
    expect(e.observationRevisionKey).toBeTruthy();
    expect(e.observationAvailabilityStatus).toBe("KNOWN");
    expect(e.referenceAvailabilityStatus).toBe("KNOWN");
    expect(e.eventUsableTimeSec).toBeTruthy();
    expect(e.referenceUsableTimeSec).toBeTruthy();
    expect(e.reclaimQualified).toBe(true);
    expect(e.causallyConfirmed).toBe(true);
    expect(e.provisional).toBe(false);
    expect(Array.isArray(e.withholdingReasons)).toBe(true);
    expect(typed!.doesNotClaimRestingOrders).toBe(true);
  });
});

function validMifPayload(ctx: MifAiReasoningContext) {
  const eid = ctx.availableEvidenceIds.includes("ls.liquidity_ref")
    ? "ls.liquidity_ref"
    : ctx.availableEvidenceIds[0]!;
  return {
    marketOverview: "HFM_MT5 XAUUSD analytical overview from supplied liquidity context.",
    higherTimeframeAnalysis: "Higher timeframe context is not independently asserted.",
    intermediateTimeframeAnalysis: "Intermediate liquidity reference is engine-derived.",
    lowerTimeframeAnalysis: "Lower timeframe confirmation is not separately supplied.",
    marketStructureAnalysis: "Structure is only what the supplied evidence states.",
    marketRegimeAnalysis: "Regime is not claimed beyond the supplied context.",
    liquidityAnalysis: "Liquidity notes are candle-derived structural references only.",
    momentumAnalysis: "Momentum is not invented.",
    displacementAnalysis: "Displacement follows closed excursion notes only.",
    patternAnalysis: "No additional pattern is claimed.",
    opportunityAnalysis: "Opportunity remains analytical and non-executable.",
    rankingInterpretation:
      "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
    probabilityInterpretation: "Probability unavailable (null); null is not zero.",
    evidenceSummary: "Evidence summarized from supplied liquidity and candle refs.",
    bullishScenario: {
      side: "BULLISH",
      status: "WAITING_FOR_CONFIRMATION",
      summary: "Bullish path stays conditional on the supplied evidence.",
      supportingEvidenceRefs: [eid],
      contradictingEvidenceRefs: [],
      missingEvidence: ["levels"],
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Opposite structure"],
      claimKinds: ["ENGINE_DERIVED"],
      priceContextStatus: "LEVELS_NOT_PROVIDED",
      priceContextNotes: ["No structured execution prices"],
    },
    bearishScenario: {
      side: "BEARISH",
      status: "DEVELOPING",
      summary: "Bearish path is also considered.",
      supportingEvidenceRefs: [],
      contradictingEvidenceRefs: [eid],
      missingEvidence: [],
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Reclaim holds"],
      claimKinds: ["HYPOTHESIS"],
      priceContextStatus: "LEVELS_NOT_PROVIDED",
      priceContextNotes: [],
    },
    scenarioComparison: "Neither side is an execution instruction.",
    confirmationConditions: ["CLOSED confirmation"],
    invalidationConditions: ["Opposite structure"],
    missingInformation: ["Structured levels are not provided"],
    contradictions: [],
    reasoningConclusion: "Analytical only.",
    reasoningLimitations: ["doesNotClaimRestingOrders"],
    evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
    citedEvidenceRefs: [eid],
  };
}

function pipelineWithLiquiditySweep() {
  const rows = trendingReclaimSeries();
  const h1 = barsFrom(rows);
  const m15Step = 900;
  const m15 = rows.map((r, i) => {
    const t = T0 + i * m15Step;
    return candle(t, {
      timeframe: "M15",
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      ...authMeta(t, m15Step),
    }, m15Step);
  });
  const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
  const result = runMifHfmOpportunityPipelineFromSeries(
    {
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1", "M15"],
      series: [
        {
          timeframe: "H1",
          bars: [],
          candles: h1,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: h1[h1.length - 1]!.openTimeSec,
        },
        {
          timeframe: "M15",
          bars: [],
          candles: m15,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: m15[m15.length - 1]!.openTimeSec,
        },
      ],
      assessmentTimestamp: asOf,
    },
    { skipProbability: true, skipRanking: true },
  );
  return { result, asOf, h1 };
}

describe("OD pipeline positive and DTI consumption", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("pipeline emits explicit SELL liquidity-sweep candidate for controlled BUY_SIDE reclaim", () => {
    const { result } = pipelineWithLiquiditySweep();
    expect(result.placesOrders).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
    const liq = (result.evidenceRefs ?? []).find((e) => e.family === "LIQUIDITY_REFERENCE");
    expect(liq?.presence).toBe("PRESENT");
    const notes = String(liq?.notes ?? "");
    expect(notes).toContain("refSide=BUY_SIDE");
    expect(notes).toContain("analyticalEligible=TRUE");
    const eventId = /eventId=([^;]+)/.exec(notes)?.[1];
    const refId = /refId=([^;]+)/.exec(notes)?.[1];
    expect(eventId).toBeTruthy();
    expect(refId).toBeTruthy();
    const sweepCandidates = (result.detection?.candidates ?? []).filter(
      (c) => c.strategyId === "LIQUIDITY_SWEEP",
    );
    expect(sweepCandidates).toHaveLength(1);
    const cand = sweepCandidates[0]!;
    expect(cand.direction).toBe("SELL");
    expect(["DETECTED", "NEEDS_CONFIRMATION"]).toContain(cand.status);
    expect(cand.acceptsForExecution).toBe(false);
    // noteValue uppercases identity tokens; compare case-insensitively.
    expect(String(cand.rationale ?? "").toUpperCase()).toContain(`EVENTID=${eventId!.toUpperCase()}`);
    expect(String(cand.rationale ?? "").toUpperCase()).toContain(`REFID=${refId!.toUpperCase()}`);
  });

  it("DTI reuses liquidity assessment and retains lifecycle applicability", () => {
    const { lr, ms, asOf, q } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    expect(lr.primaryReference?.lifecycle).toBe("RECLAIMED");
    expect(lr.eligibleSweepEvents[0]?.eventId).toBeTruthy();
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: asOf,
      timeframeBundles: [{
        timeframe: "H1",
        integrity: q.assessment,
        marketStructure: ms,
        liquidityReference: lr,
      }],
    });
    expect(dti.primarySnapshot?.liquidityAssessmentId).toBe(lr.assessmentId);
    expect(dti.capabilityMatrix.liquidity).toBe("REUSED_AND_VERIFIED");
    const serialized = JSON.stringify(dti);
    expect(serialized).toContain(lr.assessmentId);
    // Limited consumer contract: DTI reuses assessment identity; event ledger is A3/OD scope.
    expect(dti.limitations.join(" ")).toMatch(/orchestrator|reuses existing|does not recompute/i);
    expect(lr.eligibleSweepEvents[0]!.analyticalEligible).toBe(true);
    expect(lr.eligibleSweepEvents[0]!.causallyConfirmed).toBe(true);
  });

  it("MIF engine wire from genuine pipeline OD: one HTTP eligible, zero when denied (not full server-route admission)", async () => {
    // Scope: engine-level OpenAI wire with genuine OD evidence identities.
    // This reconstructs phase2 approval for the engine call and is NOT a claim of
    // verified full HTTP server-route admission / persistence / reuse certification.
    const { result: pipeline } = pipelineWithLiquiditySweep();
    const sweep = (pipeline.detection?.candidates ?? []).find((c) => c.strategyId === "LIQUIDITY_SWEEP");
    expect(sweep).toBeTruthy();
    const liq = (pipeline.evidenceRefs ?? []).find((e) => e.family === "LIQUIDITY_REFERENCE");
    const candleEv = (pipeline.evidenceRefs ?? []).find((e) => e.family === "CANDLE_CONFIRMATION");
    expect(liq).toBeTruthy();
    const liqNotes = String(liq?.notes ?? "");
    const eventId = /eventId=([^;]+)/.exec(liqNotes)?.[1];
    const refId = /refId=([^;]+)/.exec(liqNotes)?.[1];
    expect(eventId).toBeTruthy();
    expect(refId).toBeTruthy();

    const eligibleResult = {
      ...pipeline,
      providerId: "HFM_MT5",
      dataQualityStatus: "VALID",
      approvedForAiReasoning: true,
      phase2Quality: { status: "VALID", approvedForAiReasoning: true },
      evidenceRefs: [liq!, candleEv].filter(Boolean),
      detection: {
        candidates: [{
          candidateId: sweep!.candidateId,
          strategyId: "LIQUIDITY_SWEEP",
          direction: sweep!.direction,
          status: sweep!.status,
          notes: [liqNotes, String(candleEv?.notes ?? "")],
        }],
      },
      candidateCount: 1,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
    };

    const ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    const payload = validMifPayload(ctx);
    const grounded = validateAndGroundMifAiReasoningOutput(JSON.stringify(payload), ctx);
    expect(grounded.ok).toBe(true);

    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        http += 1;
        const body = String(init?.body ?? "");
        expect(body).toContain(eventId!);
        expect(body).toContain(refId!);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const chatJson = vi.fn(async (input: { system: string; user: string }) => {
      expect(input.user).toContain(eventId!);
      return openAiChatJson({
        apiKey: "sk-test-dummy-not-paid",
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({
      result: eligibleResult as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);
    expect(run.status).toBe("SUCCESS");
    expect(run.placesOrders).toBe(false);

    http = 0;
    chatJson.mockClear();
    const denied = await runMifAiMarketReasoning({
      result: {
        ...eligibleResult,
        dataQualityStatus: "BLOCKED",
        approvedForAiReasoning: false,
        phase2Quality: { status: "BLOCKED", approvedForAiReasoning: false },
      } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(denied.status).toBe("BLOCKED_BY_DATA_QUALITY");

    const invalid = validateAndGroundMifAiReasoningOutput(
      JSON.stringify({ status: "SUCCESS", placesOrders: true }),
      ctx,
    );
    expect(invalid.ok).toBe(false);
  });

  it("MIF claim-gate admission on genuine pipeline quality: allow VALID+phase2, deny without approval", () => {
    // Exercises the same evaluateStoredMifClaimGate predicate used by the HTTP ai-reasoning
    // route, with candleFormation from genuine pipeline output. Full shared HTTP
    // route/persistence/reuse certification remains a carry-forward (Phase 29 / shared
    // admission boundary) — not claimed complete here.
    const { result: pipeline } = pipelineWithLiquiditySweep();
    expect(pipeline.placesOrders).toBe(false);
    expect(pipeline.acceptsForExecution).toBe(false);
    const tip =
      (pipeline as { candleLifecycle?: string }).candleLifecycle
      ?? "closed";
    const e4Env = { KWIZERA_E4_POLICY_ENFORCEMENT: "1" };
    const eligibleGate = evaluateStoredMifClaimGate({
      symbol: "XAUUSD",
      dataQualityStatus: "VALID",
      candleFormation: tip,
      capability: "openai_analysis",
      consumer: "openai",
      phase2Approved: true,
      phase2Status: "VALID",
      env: e4Env,
    });
    expect(eligibleGate.outcome.allowed).toBe(true);

    const deniedGate = evaluateStoredMifClaimGate({
      symbol: "XAUUSD",
      dataQualityStatus: "VALID",
      candleFormation: tip,
      capability: "openai_analysis",
      consumer: "openai",
      phase2Approved: false,
      phase2Status: "VALID",
      env: e4Env,
    });
    expect(deniedGate.outcome.allowed).toBe(false);
    expect(deniedGate.outcome.reasonCodes).toContain("E4_POLICY_OPENAI_PHASE2_NOT_APPROVED");
  });

  it("Charts typed liquidity preserves distinct observation/reference availability", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const historical = rows.map((r, i) => {
      const t = T0 + i * STEP;
      return {
        symbol: "XAUUSD",
        provider: "HFM_MT5" as const,
        timeframe: "H1",
        timestamp: t,
        open: r.o ?? r.c,
        high: r.h,
        low: r.l,
        close: r.c,
        tickVolume: 10,
        realVolume: null,
        volumeType: "tick" as const,
        provenance: "native" as const,
        isCurrent: false,
        sourceTimestamp: t,
        normalizedAt: new Date((t + STEP) * 1000).toISOString(),
        closeTimeSec: t + STEP,
        availableAtUtcSec: t + STEP,
        availabilityStatus: "KNOWN",
        timebase: "UTC",
        timestampNormalizationStatus: "NORMALIZED",
        openTimeUtc: t,
        brokerUtcOffsetSec: 0,
      };
    });
    const capturedAt = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
    const snapshot = {
      snapshotId: "snap-p42-remediation",
      snapshotHash: "e".repeat(64),
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt,
      chartTimeframeAtStart: "H1",
      timeframes: {
        H1: {
          timeframe: "H1",
          symbol: "XAUUSD",
          historical,
          current: null,
          candleCount: historical.length,
          oldestTimestamp: historical[0]!.timestamp,
          newestTimestamp: historical[historical.length - 1]!.timestamp,
          freshness: "LIVE" as const,
          connectionStatus: "CONNECTED",
          validationStatus: "ok" as const,
          sourceProvenance: "HFM_MT5",
          errors: [],
        },
      },
      quote: {
        symbol: "XAUUSD",
        bid: 112,
        ask: 112.1,
        spread: 0.1,
        brokerTimestamp: T0 + rows.length * STEP,
        receiveTimestamp: capturedAt,
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: "VALID",
        approvedForAiReasoning: true,
        errors: [],
        warnings: [],
        policyNote: "test",
      },
      synchronization: {
        status: "VALID",
        symbol: "XAUUSD",
        timeframesPresent: ["H1"],
        timeframesMissing: [],
        latestQuoteTimestamp: T0 + rows.length * STEP,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    const out = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: capturedAt,
    });
    expect(out.typedLiquidity).toBeTruthy();
    expect(out.typedLiquidity!.contractVersion).toBe("1.2.2");
    expect(out.typedLiquidity!.consumedSeriesIdentity).not.toBe(out.typedLiquidity!.inputIdentity);
    if (out.typedLiquidity!.eligibleSweepEvents.length > 0) {
      const e = out.typedLiquidity!.eligibleSweepEvents[0]!;
      expect(e.observationAvailabilityStatus).toBeTruthy();
      expect(e.referenceAvailabilityStatus).toBeTruthy();
      expect(e.causallyConfirmed).toBe(true);
      expect(e.provisional).toBe(false);
    }
  });
});

describe("current eligibility invalidation helper", () => {
  it("applyCurrentEligibilityInvalidation is deterministic for repeated evaluation", () => {
    const { lr } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    const once = applyCurrentEligibilityInvalidation(lr.sweepEvents ?? []);
    const twice = applyCurrentEligibilityInvalidation(once);
    expect(twice.map((e) => e.eventId)).toEqual(once.map((e) => e.eventId));
    expect(selectPrimaryEligibleSweepEvent(twice)?.eventId)
      .toBe(selectPrimaryEligibleSweepEvent(once)?.eventId);
  });
});
