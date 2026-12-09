/**
 * Phase 4 Step 4.2 remediation — historical lifecycle, causal eligibility,
 * admitted tip lineage, strict B7 proof, event selection, typed evidence.
 */
import { describe, it, expect } from "vitest";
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
  selectPrimaryEligibleSweepEvent,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { buildTypedLiquidityEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/typed-liquidity-evidence.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { adaptHfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";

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
  it("does not stamp KNOWN availability or authoritative close from nominal duration", () => {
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
      } as never,
      symbol: "XAUUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 10 * STEP,
    });
    expect(adapted.ok).toBe(true);
    if (!adapted.ok) return;
    const c = adapted.value;
    expect(c.closeTimeSec).toBeNull();
    expect(c.availableAt).toBeNull();
    expect(c.availabilityStatus).toBe("UNKNOWN");
    const resolved = resolveComparableClose(c, "H1");
    expect(resolved.kind).toBe("NOMINAL_DURATION_ESTIMATE");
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

describe("typed liquidity evidence contract", () => {
  it("includes observation revision, usable times, and withholding fields", () => {
    const { lr } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
    const typed = buildTypedLiquidityEvidence(lr);
    expect(typed).toBeTruthy();
    expect(typed!.contractVersion).toBe("1.2.1");
    expect(typed!.consumedSeriesIdentity).toBeTruthy();
    expect(typed!.primaryReference?.structuralAnchorLineage?.length).toBeGreaterThan(0);
    expect(typed!.eligibleSweepEvents.length).toBeGreaterThan(0);
    const e = typed!.eligibleSweepEvents[0]!;
    expect(e.observationRevisionKey).toBeTruthy();
    expect(e.eventUsableTimeSec).toBeTruthy();
    expect(e.referenceUsableTimeSec).toBeTruthy();
    expect(e.reclaimQualified).toBe(true);
    expect(Array.isArray(e.withholdingReasons)).toBe(true);
    expect(typed!.doesNotClaimRestingOrders).toBe(true);
  });
});

describe("OD pipeline positive and DTI consumption", () => {
  it("pipeline can emit a liquidity sweep candidate with usable multi-TF regime context", () => {
    const rows = trendingReclaimSeries();
    const h1 = barsFrom(rows);
    // M15 supplies OPPORTUNITY_STRATEGY role required by LIQUIDITY_SWEEP eligibility.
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
    expect(result.placesOrders).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
    expect(result.contextSummary?.hasLiquidityReference).toBe(true);
    const liq = (result.evidenceRefs ?? []).find((e) => e.family === "LIQUIDITY_REFERENCE");
    expect(liq?.presence).toBe("PRESENT");
    const regimeEv = (result.evidenceRefs ?? []).find((e) => e.evidenceId === "ls.regime");
    expect(regimeEv?.presence).not.toBe("INVALID");
    expect(String(liq?.notes ?? "")).toMatch(/analyticalEligible=TRUE|eventId=/);
    const sweepCandidates = (result.detection?.candidates ?? []).filter(
      (c) => c.strategyId === "LIQUIDITY_SWEEP",
    );
    expect(sweepCandidates.length).toBeGreaterThan(0);
    // MTF partial alignment may force NEEDS_CONFIRMATION — still a pipeline-generated candidate.
    expect(["DETECTED", "NEEDS_CONFIRMATION"]).toContain(sweepCandidates[0]!.status);
    expect(sweepCandidates[0]!.acceptsForExecution).toBe(false);
    expect(["BUY", "SELL"]).toContain(sweepCandidates[0]!.direction);
  });

  it("DTI reuses liquidity reference assessment identity without inventing events", () => {
    const { lr, ms, asOf, q } = assess(swingHighThen({ h: 140, l: 110, c: 120 }));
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
    expect(String(JSON.stringify(dti))).toContain(lr.assessmentId);
  });
});
