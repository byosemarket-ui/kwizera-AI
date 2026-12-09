/**
 * Phase 4 Step 4.2 — genuine A3 → buildProductionEvidenceRefs → liquidity sweep detector.
 * Favorable sweep notes come from the builder, not from handwritten evidence strings.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  baseCanonicalCandle,
  mifLiquiditySweepDetector,
  type MifCanonicalCandle,
  type MifDetectionEvidenceRef,
  type MifOpportunityDetectionContext,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifLiquidityReferenceAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";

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

function sellSideReclaimRows(): Row[] {
  const rows: Row[] = [
    { h: 110, l: 100, c: 105 },
    { h: 109, l: 99, c: 104 },
    { h: 108, l: 80, c: 90 },
    { h: 107, l: 95, c: 100 },
    { h: 106, l: 96, c: 101 },
    { h: 105, l: 97, c: 102 },
    { h: 105, l: 98, c: 102 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 104, l: 100, c: 102 });
  rows.push({ h: 103, l: 70, c: 95 });
  return rows;
}

function chain(rows: Row[]) {
  const bars = barsFrom(rows);
  const assessment = assessMifDataIntegrity({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString(),
  });
  const q = {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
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
  const refs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: asOf,
    dataQualityStatus: "VALID",
    integrity: q.assessment,
    regime: null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: ms,
    liquidityReference: lr,
    primaryCandles: bars,
  });
  const ctx: MifOpportunityDetectionContext = {
    contextVersion: "1.0.0",
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    instrument: null,
    assessmentTimestamp: asOf,
    timebase: "UTC",
    dataQualityStatus: "VALID",
    availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
    evidence: refs,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalDetectionContextOnly: true,
  };
  return { lr, refs, result: mifLiquiditySweepDetector.evaluate(ctx) };
}

function family(refs: MifDetectionEvidenceRef[], evidenceId: string) {
  return refs.find((e) => e.evidenceId === evidenceId);
}

function withContradictoryAcceptance(
  lr: MifLiquidityReferenceAssessment,
): MifLiquidityReferenceAssessment {
  const mark = <T extends { accepted: boolean; reclaim: string }>(event: T): T =>
    event.reclaim === "YES" ? { ...event, accepted: true } : event;
  return {
    ...lr,
    sweepEvents: lr.sweepEvents.map(mark),
    eligibleSweepEvents: lr.eligibleSweepEvents.map(mark),
  };
}

describe("Phase 4 Step 4.2 genuine A3 sweep detector", () => {
  it("BUY_SIDE BEYOND_HIGH reclaim becomes SELL from builder notes", () => {
    const { lr, refs, result } = chain(swingHighThen({ h: 140, l: 110, c: 120 }));
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.eligibleSweepEvents).toHaveLength(1);
    const event = lr.eligibleSweepEvents[0]!;
    expect(event.refSide).toBe("BUY_SIDE");
    expect(event.excursion).toBe("BEYOND_HIGH");
    expect(event.reclaim).toBe("YES");
    expect(event.accepted).toBe(false);
    expect(event.analyticalEligible).toBe(true);

    const candleNotes = String(family(refs, "ls.candle")?.notes ?? "");
    const liqNotes = String(family(refs, "ls.liquidity_ref")?.notes ?? "");
    expect(candleNotes).toContain("excursion=BEYOND_HIGH");
    expect(candleNotes).toContain(`againstReferenceId=${event.referenceId}`);
    expect(candleNotes).toContain("reclaim=TRUE");
    expect(candleNotes).toContain("closeState=CLOSED");
    expect(liqNotes).toContain(`refId=${event.referenceId}`);
    expect(liqNotes).toContain("refSide=BUY_SIDE");
    expect(liqNotes).toContain("temporalOrder=BEFORE_SWEEP");
    expect(liqNotes).toContain("analyticalEligible=TRUE");
    expect(`${candleNotes}\n${liqNotes}`).toContain("BEYOND_HIGH");
    expect(`${candleNotes}\n${liqNotes}`).toContain("againstReferenceId=");

    expect(result.candidate).toBeTruthy();
    expect(result.candidate!.direction).toBe("SELL");
    expect(result.candidate!.status).toBe("DETECTED");
    expect(result.candidate!.strategyId).toBe("LIQUIDITY_SWEEP");
    expect(result.candidate!.acceptsForExecution).toBe(false);
    expect(result.candidate!.placesOrders).toBe(false);
  });

  it("SELL_SIDE BEYOND_LOW reclaim becomes BUY from builder notes", () => {
    const { lr, refs, result } = chain(sellSideReclaimRows());
    expect(lr.eligibleSweepEvents).toHaveLength(1);
    const event = lr.eligibleSweepEvents[0]!;
    expect(event.refSide).toBe("SELL_SIDE");
    expect(event.excursion).toBe("BEYOND_LOW");
    expect(event.reclaim).toBe("YES");
    expect(event.accepted).toBe(false);

    const candleNotes = String(family(refs, "ls.candle")?.notes ?? "");
    const liqNotes = String(family(refs, "ls.liquidity_ref")?.notes ?? "");
    expect(candleNotes).toContain("excursion=BEYOND_LOW");
    expect(candleNotes).toContain(`againstReferenceId=${event.referenceId}`);
    expect(liqNotes).toContain(`refId=${event.referenceId}`);
    expect(liqNotes).toContain("refSide=SELL_SIDE");
    expect(liqNotes).toContain("temporalOrder=BEFORE_SWEEP");
    expect(`${candleNotes}\n${liqNotes}`).toContain("BEYOND_LOW");
    expect(`${candleNotes}\n${liqNotes}`).toContain("againstReferenceId=");

    expect(result.candidate).toBeTruthy();
    expect(result.candidate!.direction).toBe("BUY");
    expect(result.candidate!.status).toBe("DETECTED");
    expect(result.candidate!.acceptsForExecution).toBe(false);
  });

  it("TOUCH does not emit a beyond excursion or a sweep candidate", () => {
    const { lr, refs, result } = chain(swingHighThen({ h: 130, l: 110, c: 120 }));
    expect(lr.sweepEvents).toHaveLength(0);
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(lr.tipObservation?.excursion).toBe("TOUCH");
    expect(lr.primaryReference?.lifecycle).toBe("ACTIVE");

    const candleNotes = String(family(refs, "ls.candle")?.notes ?? "");
    expect(candleNotes).toContain("excursion=TOUCH");
    expect(candleNotes).not.toMatch(/excursion=BEYOND_(HIGH|LOW)/);
    expect(result.candidate).toBeNull();
  });

  it("FORMING reclaim is withheld by the builder and the detector", () => {
    const { lr, refs, result } = chain(
      swingHighThen({ h: 140, l: 110, c: 120, state: "FORMING" }),
    );
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
    expect(lr.references.some((r) => r.provisionalLifecycle === "RECLAIMED")).toBe(true);
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(lr.sweepEvents.some((e) => e.confirmationStatus === "PROVISIONAL")).toBe(true);

    const candleEv = family(refs, "ls.candle");
    const liqNotes = String(family(refs, "ls.liquidity_ref")?.notes ?? "");
    expect(candleEv?.candleState).toBe("FORMING");
    expect(String(candleEv?.notes ?? "")).toContain("confirmationStatus=PROVISIONAL");
    expect(liqNotes).not.toContain("analyticalEligible=TRUE");
    expect(result.candidate).toBeNull();
  });

  it("accepted-through beyond the reference is not a sweep", () => {
    const { lr, refs, result } = chain(swingHighThen({ h: 140, l: 131, c: 135 }));
    // Accepted-through is retained for display but never analytically eligible.
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    const event = lr.sweepEvents.find((e) => e.accepted && e.reclaim === "NO");
    expect(event).toBeTruthy();
    expect(event!.excursion).toBe("BEYOND_HIGH");
    expect(event!.analyticalEligible).toBe(false);
    expect(lr.references.some((r) => r.lifecycle === "ACCEPTED_THROUGH")).toBe(true);

    const candleNotes = String(family(refs, "ls.candle")?.notes ?? "");
    expect(candleNotes).toContain("excursion=BEYOND_HIGH");
    expect(candleNotes).toContain(`againstReferenceId=${event!.referenceId}`);
    expect(candleNotes).toContain("accepted=TRUE");
    expect(candleNotes).toContain("reclaim=FALSE");
    expect(result.candidate).toBeNull();
    // Accepted-through is non-eligible; builder notes lack analyticalEligible=TRUE /
    // temporal eligibility tokens required for A3 qualification.
    expect(result.candidate).toBeNull();
    expect(
      String(result.diagnostics ?? "") + " " + String((result.warnings ?? []).join(" ")),
    ).toMatch(/temporal|eligible|accepted|reclaim|analytical/i);
  });

  it("contradictory accepted and reclaim from a real event is withheld", () => {
    const genuine = chain(swingHighThen({ h: 140, l: 110, c: 120 }));
    expect(genuine.result.candidate?.direction).toBe("SELL");
    const contradicted = withContradictoryAcceptance(genuine.lr);
    const bars = barsFrom(swingHighThen({ h: 140, l: 110, c: 120 }));
    const asOf = new Date((T0 + (bars.length + 8) * STEP) * 1000).toISOString();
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
      liquidityReference: contradicted,
      primaryCandles: bars,
    });
    const candleNotes = String(family(refs, "ls.candle")?.notes ?? "");
    expect(candleNotes).toContain("excursion=BEYOND_HIGH");
    expect(candleNotes).toContain("reclaim=TRUE");
    expect(candleNotes).toContain("accepted=TRUE");
    expect(candleNotes).toContain(`againstReferenceId=${genuine.lr.eligibleSweepEvents[0]!.referenceId}`);
    const result = mifLiquiditySweepDetector.evaluate({
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: asOf,
      timebase: "UTC",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
      evidence: refs,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    });
    expect(result.candidate).toBeNull();
    expect(String(result.diagnostics ?? "")).toMatch(/contradictory/i);
  });
});
