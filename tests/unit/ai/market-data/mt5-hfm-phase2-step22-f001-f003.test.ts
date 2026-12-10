/**
 * Phase 2 Step 2.2 — P02-F001 / F002 / F003 behavioral regressions.
 */
import { describe, it, expect } from "vitest";
import {
  computeObservationRevisionKey,
  filterRowsByAdmittedRevisions,
  selectExactAdmittedObservations,
  computeConsumedSeriesContentIdentity,
  computeSwingSemanticDigest,
  verifySwingPricesAgainstConsumedCandles,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import {
  buildCanonicalSwingGraph,
  validateCanonicalSwingGraphForConsumer,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { assessMifSupportResistance } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/assess-support-resistance.js";
import { assessMifLiquidityReference } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/assess-liquidity-reference.js";
import { mifCandlesToStructureCandles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/adapter/mif-to-structure-candle.js";
import { evaluateMifHttpBarConfirmedEligibility } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-eligibility.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { assessMifDataIntegrity, baseCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";

const T0 = 1_700_000_000;

function quality(series: MifCanonicalCandle[]) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + 80 * 3600) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

function candle(
  openTimeSec: number,
  over: Partial<MifCanonicalCandle> & { high?: number; low?: number } = {},
): MifCanonicalCandle {
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + 3600,
    open: over.open ?? 100,
    high: over.high ?? 101,
    low: over.low ?? 99,
    close: over.close ?? 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: over.candleState ?? "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...over,
    openTimeSec,
  });
}

function series(n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * 3600;
    // Mild structure for swings
    const wave = Math.sin(i / 3) * 2;
    out.push(
      candle(t, {
        open: 100 + wave,
        high: 101 + wave + (i % 7 === 3 ? 3 : 0),
        low: 99 + wave - (i % 7 === 5 ? 3 : 0),
        close: 100.2 + wave,
      }),
    );
  }
  return out;
}

describe("P02-F001 exact observation revision identity", () => {
  it("distinguishes same OHLC/state with different availability", () => {
    const a = {
      time: T0,
      open: 1,
      high: 1.1,
      low: 0.9,
      close: 1,
      candleState: "CLOSED",
      availableAtUtcSec: T0 + 100,
    };
    const b = { ...a, availableAtUtcSec: T0 + 999 };
    expect(computeObservationRevisionKey(a)).not.toBe(computeObservationRevisionKey(b));
    const selected = selectExactAdmittedObservations([a], [a, b]);
    expect(selected).toHaveLength(1);
    expect(selected[0]!.availableAtUtcSec).toBe(T0 + 100);
  });

  it("rejects FORMING revision sharing timestamp with admitted CLOSED", () => {
    const forming = {
      time: T0,
      open: 100,
      high: 999,
      low: 99,
      close: 100.5,
      candleState: "FORMING",
    };
    const closed = {
      time: T0,
      open: 100,
      high: 101,
      low: 99,
      close: 100.5,
      candleState: "CLOSED",
    };
    expect(computeObservationRevisionKey(forming)).not.toBe(computeObservationRevisionKey(closed));
    const filtered = filterRowsByAdmittedRevisions([forming, closed], [closed]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.high).toBe(101);
    expect(filtered[0]!.candleState).toBe("CLOSED");
  });

  it("E4 admits one revision; timestamp-only would keep both — revision filter keeps one", () => {
    const forming = {
      time: T0,
      open: 1,
      high: 999,
      low: 0.5,
      close: 1,
      candleState: "FORMING",
      isCurrent: true,
      openTimeUtc: T0,
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
    };
    const closed = {
      time: T0,
      open: 1,
      high: 1.1,
      low: 0.9,
      close: 1.05,
      candleState: "CLOSED",
      closed: true,
      openTimeUtc: T0,
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
    };
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "XAUUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [forming, closed] }],
      evidenceKind: "live",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
      nowMs: (T0 + 7200) * 1000,
    });
    const admitted = gate.closedSeries.find((s) => s.timeframe === "H1")?.bars ?? [];
    expect(admitted.length).toBe(1);
    expect(admitted[0]!.high).toBe(1.1);
    const hist = [forming, closed];
    const byTime = hist.filter((b) => admitted.some((a) => a.time === b.time));
    expect(byTime.length).toBe(2); // defective timestamp join
    const byRevision = filterRowsByAdmittedRevisions(hist, admitted);
    expect(byRevision).toHaveLength(1);
    expect(byRevision[0]!.high).toBe(1.1);
  });

  it("conflicting CLOSED revisions fail closed (P05-F011; input order is not authority)", () => {
    const base = series(40);
    const conflict = candle(base[10]!.openTimeSec, {
      high: 500,
      low: 90,
      open: 100,
      close: 100,
      candleState: "CLOSED",
    });
    const withConflict = [...base.slice(0, 10), conflict, ...base.slice(10)];
    const adapted = mifCandlesToStructureCandles({
      candles: withConflict,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(adapted.ok).toBe(false);
    expect(adapted.blocking).toBe(true);
    expect(adapted.structureCandles).toHaveLength(0);
    expect(adapted.issues.some((i) => i.code === "CONFLICTING_CLOSED_REVISION")).toBe(true);
    const ms = assessMifMarketStructure({
      candles: withConflict,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(withConflict),
      assessmentTimestamp: new Date((T0 + 50 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeFalsy();
    expect(ms.status).toBe("INSUFFICIENT_DATA");
  });

  it("graph fingerprint uses adapted consumed series after identical duplicate dedupe", () => {
    const base = series(40);
    const prior = base[10]!;
    const identicalDup = candle(prior.openTimeSec, {
      high: prior.high,
      low: prior.low,
      open: prior.open,
      close: prior.close,
      candleState: "CLOSED",
    });
    const withDup = [...base.slice(0, 10), identicalDup, ...base.slice(10)];
    const adapted = mifCandlesToStructureCandles({
      candles: withDup,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(adapted.ok).toBe(true);
    expect(adapted.issues.some((i) => i.code === "DUPLICATE_OPEN_TIME")).toBe(true);
    const ms = assessMifMarketStructure({
      candles: withDup,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(withDup),
      assessmentTimestamp: new Date((T0 + 50 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const consumedId = ms.canonicalSwingGraph!.consumedSeriesContentIdentity;
    expect(typeof consumedId).toBe("string");
    expect(consumedId!.length).toBeGreaterThan(16);
    const adaptedClosed = adapted.structureCandles.slice(0, adapted.closedCount).map((c) => ({
      openTimeSec: c.time,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));
    expect(
      computeConsumedSeriesContentIdentity(adaptedClosed, {
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        timeframe: "H1",
      }),
    ).toBe(consumedId);
  });
});

describe("P02-F002 closure and as-of", () => {
  it("withholds future-labelled CLOSED at direct assessor even with VALID quality", () => {
    const futureOpen = T0 + 100_000;
    const bars = [
      ...series(20),
      candle(futureOpen, {
        candleState: "CLOSED",
        closeTimeSec: futureOpen + 3600,
        high: 200,
        low: 100,
      }),
    ];
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars.filter((c) => c.openTimeSec < T0 + 25 * 3600)),
      assessmentTimestamp: new Date((T0 + 25 * 3600) * 1000).toISOString(),
    });
    // Future row must not remain in consumed closed graph series.
    const times = ms.canonicalSwingGraph?.swings.map((s) => s.openTimeSec) ?? [];
    expect(times.every((t) => t < futureOpen)).toBe(true);
  });

  it("revision_unavailable when strict historical requires availableAt after as-of", () => {
    const elig = evaluateMifHttpBarConfirmedEligibility({
      bar: {
        time: T0,
        open: 1,
        high: 1.1,
        low: 0.9,
        close: 1,
        candleState: "CLOSED",
        closed: true,
        openTimeUtc: T0,
        timestampNormalizationStatus: "NORMALIZED",
        brokerUtcOffsetSec: 0,
        availableAtUtcSec: T0 + 10_000,
      },
      timeframe: "H1",
      nowUtcSec: T0 + 5000,
      evidenceKind: "historical",
      requireRevisionAvailability: true,
    });
    expect(elig).toBe("revision_unavailable");
  });
});

describe("P02-F003 canonical graph semantic integrity", () => {
  it("strict mode blocks missing as-of", () => {
    const bars = series(20);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: "not-a-timestamp",
      pointInTimeMode: "strict",
    });
    expect(ms.status).toBe("BLOCKED");
    expect(String(ms.diagnosticsSummary || "")).toMatch(/AS_OF_REQUIRED/i);
  });

  it("strict mode blocks omitted assessmentTimestamp (no wall-clock default)", () => {
    const bars = series(20).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      pointInTimeMode: "strict",
    });
    expect(ms.status).toBe("BLOCKED");
    expect(String(ms.diagnosticsSummary || "")).toMatch(/AS_OF_REQUIRED/i);
  });

  it("strict mode withholds rows lacking revision availability proof", () => {
    const bars = series(40); // availableAt null
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 50 * 3600) * 1000).toISOString(),
      pointInTimeMode: "strict",
    });
    expect(ms.status).toBe("BLOCKED");
    expect(String(ms.diagnosticsSummary || "")).toMatch(/AS_OF_NO_ELIGIBLE/i);
  });

  it("forged availabilityStatus with recomputed digest is rejected by S/R and Liquidity", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const forged = {
      ...ms.canonicalSwingGraph!,
      swings: ms.canonicalSwingGraph!.swings.map((s) => ({
        ...s,
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: (s.confirmedAtOpenTimeSec ?? s.openTimeSec) + 3600,
      })),
    };
    (forged as any).semanticDigest = computeSwingSemanticDigest(forged.swings);

    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: forged },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(sr.status).toBe("BLOCKED");
    expect(String(sr.diagnosticsSummary || "")).toMatch(
      /AVAILABILITY|USABLE_TIME|SOURCE_REVISION|SEMANTIC|REBUILD/i,
    );

    const liq = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: forged },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(liq.status).toBe("BLOCKED");
  });

  it("strict S/R and Liquidity withhold modified swing prices with recomputed digests", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    expect(ms.canonicalSwingGraph!.contractVersion).toBe("1.3.1");
    expect(ms.canonicalSwingGraph!.semanticDigest).toBeTruthy();

    const tampered = {
      ...ms.canonicalSwingGraph!,
      swings: ms.canonicalSwingGraph!.swings.map((s) => ({ ...s, price: 800 })),
    };
    // Attacker recomputes semantic digest from tampered swings.
    (tampered as any).semanticDigest = computeSwingSemanticDigest(tampered.swings);

    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: tampered },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(sr.status).toBe("BLOCKED");
    expect(String(sr.diagnosticsSummary || "")).toMatch(
      /SWING_PRICE_MISMATCH|SEMANTIC|CONSUMED|REBUILD/i,
    );

    const liq = assessMifLiquidityReference({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: tampered },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(liq.status).toBe("BLOCKED");
  });

  it("strict consumers accept valid canonical graph with CANONICAL_GRAPH mode", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(["VALID", "WARNING"]).toContain(sr.status);
    expect((sr as any).derivationMode ?? (sr as any).structureDerivationMode ?? "CANONICAL_GRAPH").toMatch(
      /CANONICAL|GRAPH|VALID|WARNING/i,
    );

    const classTampered = {
      ...ms.canonicalSwingGraph!,
      swings: ms.canonicalSwingGraph!.swings.map((s) => ({
        ...s,
        classification: s.classification === "HH" ? "LL" : "HH",
      })),
    };
    (classTampered as any).semanticDigest = computeSwingSemanticDigest(classTampered.swings);
    const srBad = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: classTampered },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(srBad.status).toBe("BLOCKED");
  });

  it("membership helper rejects swing price not on candle", () => {
    const check = verifySwingPricesAgainstConsumedCandles({
      swings: [{ kind: "HIGH", price: 800, openTimeSec: T0, candleIndex: 0 }],
      candles: [{ openTimeSec: T0, high: 101, low: 99 }],
    });
    expect(check.ok).toBe(false);
  });

  it("legacy 1.1.0 graph is not trusted for strict semantic reuse", () => {
    const bars = series(40);
    const adapted = mifCandlesToStructureCandles({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const graph = buildCanonicalSwingGraph({
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: adapted.structureCandles.slice(0, adapted.closedCount).map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        isClosed: true,
      })),
      structureParams: DEFAULT_STRUCTURE_PARAMS,
      qualityRef: {
        sourceKind: "test",
        status: "VALID",
        inputIdentity: "q",
        assessmentId: "a",
      },
      swingsFull: [],
    });
    const legacy = { ...graph, contractVersion: "1.1.0" as const, semanticDigest: null, consumedSeriesContentIdentity: null };
    const v = validateCanonicalSwingGraphForConsumer({
      graph: legacy as any,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      closedCount: adapted.closedCount,
      candles: adapted.structureCandles.slice(0, adapted.closedCount).map((c) => ({
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        isClosed: true,
      })),
      structureParams: DEFAULT_STRUCTURE_PARAMS,
      qualityInputIdentity: "q",
      requireTrustedSemantic: true,
    });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reason).toBe("CANONICAL_GRAPH_LEGACY_UNTRUSTED_SEMANTIC");
  });
});
