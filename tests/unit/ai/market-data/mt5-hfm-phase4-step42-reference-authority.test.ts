/**
 * Phase 4 Step 4.2 — comparable UTC authority and A3 reference lifecycle.
 */
import { describe, it, expect } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  baseCanonicalCandle,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import {
  observeTip,
  type MifLiquidityReferenceAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";

const T0 = 1_700_000_000;
const STEP = 3600;

/** Stamp comparable UTC authority fields onto structure-candle fixtures. */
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

function candle(
  openTimeSec: number,
  over: CandleOver = {},
  step = STEP,
): MifCanonicalCandle {
  const { openTimeSec: _ignored, ...rest } = over;
  const stamped = authMeta(openTimeSec, step);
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
    ...stamped,
    ...rest,
    openTimeSec,
  });
}

function quality(series: MifCanonicalCandle[], timeframe = "H1", step = STEP) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe,
    assessmentTimestamp: new Date((T0 + (series.length + 8) * step) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

type Row = { h: number; l: number; c: number; o?: number; state?: "CLOSED" | "FORMING" };

function barsFrom(rows: Row[], step = STEP, tf = "H1"): MifCanonicalCandle[] {
  return rows.map((r, i) => {
    const t = T0 + i * step;
    return candle(t, {
      timeframe: tf,
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      candleState: r.state ?? "CLOSED",
      ...authMeta(t, step),
    }, step);
  });
}

function assess(rows: Row[]): MifLiquidityReferenceAssessment {
  const bars = barsFrom(rows);
  const q = quality(bars);
  const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
  const ms = assessMifMarketStructure({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    assessmentTimestamp: asOf,
  });
  return assessMifLiquidityReference({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: asOf,
  });
}

/** One confirmed swing high at 130. Later equal bars do not add swings. */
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

describe("Phase 4 Step 4.2 comparable UTC authority", () => {
  it("maps positive and negative broker offsets into comparable UTC without double-applying", () => {
    const pos = candle(T0, {
      timebase: "BROKER_SERVER",
      timestampNormalizationStatus: "RAW",
      brokerUtcOffsetSec: 3600,
      openTimeUtc: T0 - 3600,
      closeTimeSec: T0 + STEP,
    });
    const posClose = resolveComparableClose(pos, "H1");
    expect(posClose.kind).toBe("AUTHORITATIVE_CLOSE");
    expect(posClose.comparableOpenUtcSec).toBe(T0 - 3600);
    expect(posClose.comparableCloseUtcSec).toBe(T0);
    expect(posClose.closeSec).toBe(T0);

    const neg = candle(T0, {
      timebase: "BROKER_SERVER",
      timestampNormalizationStatus: "RAW",
      brokerUtcOffsetSec: -3600,
      openTimeUtc: T0 + 3600,
      closeTimeSec: T0 + STEP,
    });
    const negClose = resolveComparableClose(neg, "H1");
    expect(negClose.kind).toBe("AUTHORITATIVE_CLOSE");
    expect(negClose.comparableOpenUtcSec).toBe(T0 + 3600);
    expect(negClose.comparableCloseUtcSec).toBe(T0 + 7200);
    expect(negClose.closeSec).toBe(T0 + 7200);
  });

  it("contradictory raw and normalized time is UNAVAILABLE", () => {
    const c = candle(T0, {
      timebase: "UTC",
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
      openTimeUtc: T0 + 7200,
      closeTimeSec: T0 + STEP,
    });
    const r = resolveComparableClose(c, "H1");
    expect(r.kind).toBe("UNAVAILABLE");
    expect(r.closeSec).toBeNull();
    expect(r.comparableOpenUtcSec).toBeNull();
    expect(r.comparableCloseUtcSec).toBeNull();
    expect(r.reasonCodes).toContain("CONTRADICTORY_RAW_AND_NORMALIZED_TIME");
  });

  it("explicit close without comparable UTC authority is UNAVAILABLE", () => {
    const c = candle(T0, {
      timebase: "BROKER_SERVER",
      timestampNormalizationStatus: "RAW",
      brokerUtcOffsetSec: null,
      openTimeUtc: null,
      closeTimeSec: T0 + STEP,
    });
    const r = resolveComparableClose(c, "H1");
    expect(r.kind).toBe("UNAVAILABLE");
    expect(r.closeSec).toBeNull();
    expect(r.reasonCodes.join(",")).toMatch(/WITHOUT_COMPARABLE_UTC_AUTHORITY/);

    const bareOffset = candle(T0, {
      timebase: "BROKER_SERVER",
      timestampNormalizationStatus: "RAW",
      brokerUtcOffsetSec: 7200,
      openTimeUtc: null,
      closeTimeSec: T0 + STEP,
    });
    expect(resolveComparableClose(bareOffset, "H1").kind).toBe("UNAVAILABLE");
  });
});

describe("Phase 4 Step 4.2 reference lifecycle", () => {
  it("FORMING reclaim stays provisional and is not confirmed RECLAIMED", () => {
    const forming = candle(T0, {
      high: 140,
      low: 110,
      close: 120,
      candleState: "FORMING",
    });
    const obs = observeTip(forming, {
      referenceId: "swing-high",
      refSide: "BUY_SIDE",
      price: 130,
    });
    expect(obs.excursion).toBe("BEYOND_HIGH");
    expect(obs.reclaim).toBe("YES");
    expect(obs.confirmationStatus).toBe("PROVISIONAL");
    expect(obs.provisional).toBe(true);
    expect(obs.closeState).toBe("FORMING");

    const lr = assess(swingHighThen({ h: 140, l: 110, c: 120, state: "FORMING" }));
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    const swept = lr.references.filter((r) => r.provisionalLifecycle === "RECLAIMED");
    expect(swept.length).toBeGreaterThan(0);
    for (const ref of swept) {
      expect(ref.lifecycle).toBe("ACTIVE");
      expect(ref.lifecycle).not.toBe("RECLAIMED");
    }
    expect(lr.references.some((r) => r.lifecycle === "RECLAIMED")).toBe(false);
    const provisionalEvents = lr.sweepEvents.filter((e) => e.provisional);
    expect(provisionalEvents.length).toBeGreaterThan(0);
    for (const event of provisionalEvents) {
      expect(event.confirmationStatus).toBe("PROVISIONAL");
      expect(event.closeState).toBe("FORMING");
      expect(event.analyticalEligible).toBe(false);
      expect(event.withholdingReasons).toContain("PROVISIONAL_OBSERVATION");
    }
    expect(lr.eligibleSweepEvents).toHaveLength(0);
  });

  it("tip NONE against the newest reference still keeps older sweep events", () => {
    const rows: Row[] = [
      { h: 102, l: 100, c: 101 },
      { h: 103, l: 99, c: 101 },
      { h: 120, l: 98, c: 110 },
      { h: 104, l: 97, c: 100 },
      { h: 103, l: 96, c: 99 },
      { h: 108, l: 95, c: 100 },
      { h: 107, l: 94, c: 100 },
      { h: 106, l: 80, c: 90 },
      { h: 105, l: 96, c: 100 },
      { h: 105, l: 97, c: 101 },
    ];
    for (let i = 0; i < 16; i++) rows.push({ h: 104, l: 100, c: 102 });
    rows.push({ h: 125, l: 95, c: 100 });

    const lr = assess(rows);
    expect(lr.status).toBe("VALID");
    expect(lr.tipObservation?.excursion).toBe("NONE");
    expect(lr.tipObservation?.againstReferenceId).toBe(lr.primaryReference?.referenceId);
    expect(lr.primaryReference?.lifecycle).toBe("ACTIVE");
    expect(lr.sweepEvents.length).toBeGreaterThan(0);
    for (const event of lr.sweepEvents) {
      expect(event.referenceId).not.toBe(lr.primaryReference?.referenceId);
      const ref = lr.references.find((r) => r.referenceId === event.referenceId);
      expect(ref).toBeTruthy();
      expect(ref!.detectionOpenTimeSec).toBeLessThan(lr.primaryReference!.detectionOpenTimeSec);
      expect(event.excursion === "BEYOND_HIGH" || event.excursion === "BEYOND_LOW").toBe(true);
    }
  });

  it("missing availableAt withholds reference usable time and analytical eligibility", () => {
    const rows = swingHighThen({ h: 140, l: 110, c: 120 });
    const bars = barsFrom(rows);
    for (const bar of bars) {
      bar.availableAt = null;
      delete (bar as { availableAtUtcSec?: number }).availableAtUtcSec;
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
    const confirmed = (ms.canonicalSwingGraph?.swings ?? []).filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const swing of confirmed) {
      expect(swing.availabilityStatus).toBe("UNKNOWN");
      expect(swing.evidenceUsableTime).toBeNull();
    }
    const lr = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.references.length).toBeGreaterThan(0);
    for (const ref of lr.references) {
      expect(ref.availabilityStatus).toBe("UNKNOWN");
      expect(ref.earliestUsableTimeSec).toBeNull();
    }
    expect(lr.eligibleSweepEvents).toHaveLength(0);
    expect(lr.sweepEvents.length).toBeGreaterThan(0);
    for (const event of lr.sweepEvents) {
      expect(event.referenceUsableTimeSec).toBeNull();
      expect(event.referenceAvailabilityStatus).toBe("UNKNOWN");
      expect(event.analyticalEligible).toBe(false);
      expect(event.withholdingReasons.join(",")).toMatch(/USABLE_TIME_UNKNOWN|AVAILABILITY_UNKNOWN/);
    }
  });
});
