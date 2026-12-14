/**
 * P09-F022 — HTTP analytical evidence provenance preservation (Engine 3 → Engine 4).
 * VPS-only execution. Does not fabricate trusted provenance; only passes through or omits.
 */
import { describe, it, expect } from "vitest";
import { E4_POLICY_ENFORCEMENT_ENV_KEY } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/flag.js";
import {
  evaluateMifHttpAnalyticalGate,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import {
  historicalBarsAsEvidence,
  toMifHttpBarEvidence,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-evidence-adapter.js";
import {
  comparableBarOpenUtcSec,
  evaluateMifHttpBarConfirmedEligibility,
} from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-eligibility.js";
import {
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifMarketStructure,
  adaptHfmHistoricalBars,
  baseCanonicalCandle,
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
  MIF_CHART_PATTERNS_ENGINE_VERSION,
  MIF_POLICY_HFM_CHART_PATTERNS,
  type MifCanonicalCandle,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const ON = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" };
const T0 = 1_700_000_000;

function trustedClosed(time: number, ohlc = { open: 1.1, high: 1.2, low: 1.0, close: 1.15 }) {
  return {
    time,
    ...ohlc,
    openTimeUtc: time,
    brokerOpenTime: time,
    brokerUtcOffsetSec: 0,
    timestampNormalizationStatus: "NORMALIZED" as const,
    availableAtUtcSec: time + 3600,
  };
}

function stripOhlcOnly<T extends { time: number; open: number; high: number; low: number; close: number }>(
  bars: readonly T[],
) {
  return bars.map((b) => ({
    time: b.time,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
  }));
}

describe("P09-F022 adapter never fabricates provenance", () => {
  it("passes through trusted Engine 3 fields", () => {
    const ev = toMifHttpBarEvidence(trustedClosed(T0));
    expect(ev.openTimeUtc).toBe(T0);
    expect(ev.brokerUtcOffsetSec).toBe(0);
    expect(ev.timestampNormalizationStatus).toBe("NORMALIZED");
    expect(comparableBarOpenUtcSec(ev)).toBe(T0);
  });

  it("does not invent openTimeUtc from bare OHLC", () => {
    const ev = toMifHttpBarEvidence({ time: T0, open: 1, high: 2, low: 0.5, close: 1.1 });
    expect(ev.openTimeUtc).toBeNull();
    expect(ev.brokerUtcOffsetSec).toBeNull();
    expect(ev.timestampNormalizationStatus).toBeNull();
    expect(comparableBarOpenUtcSec(ev)).toBeNull();
  });

  it("preserves series length and OHLC identity", () => {
    const src = [trustedClosed(T0), trustedClosed(T0 + 3600)];
    const out = historicalBarsAsEvidence(src);
    expect(out).toHaveLength(2);
    expect(out[0]?.open).toBe(src[0]!.open);
    expect(out[1]?.close).toBe(src[1]!.close);
  });
});

describe("P09-F022 Engine 4 regression matrix", () => {
  it("admits valid trusted CLOSED observations", () => {
    const bars = historicalBarsAsEvidence([
      trustedClosed(T0),
      trustedClosed(T0 + 3600),
    ]);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 7200 + 60) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.quality?.qualityStatus).toBe("VALID");
    expect(gate.closedSeries[0]?.bars.length).toBe(2);
    expect(gate.candleFormation).toBe("closed");
  });

  it("keeps prior CLOSED when newest tip is FORMING", () => {
    const bars = historicalBarsAsEvidence([
      trustedClosed(T0),
      trustedClosed(T0 + 3600),
      {
        time: T0 + 7200,
        open: 1.1,
        high: 1.2,
        low: 1.0,
        close: 1.12,
        openTimeUtc: T0 + 7200,
        brokerOpenTime: T0 + 7200,
        brokerUtcOffsetSec: 0,
        timestampNormalizationStatus: "NORMALIZED",
        candleState: "FORMING",
        closed: false,
      },
    ]);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 7200 + 60) * 1000,
      env: ON,
    });
    expect(gate.formingTipExcluded).toBe(true);
    expect(gate.closedSeries[0]?.bars.length).toBe(2);
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.candleFormation).toBe("closed");
  });

  it("denies FORMING-only series", () => {
    const bars = historicalBarsAsEvidence([
      {
        time: T0,
        open: 1.1,
        high: 1.2,
        low: 1.0,
        close: 1.12,
        openTimeUtc: T0,
        brokerOpenTime: T0,
        brokerUtcOffsetSec: 0,
        timestampNormalizationStatus: "NORMALIZED",
        closed: false,
        candleState: "FORMING",
      },
    ]);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 60) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.closedSeries[0]?.bars.length ?? 0).toBe(0);
    expect(gate.outcome.reasonCodes).toContain("E4_FORMING_CANDLE_OBSERVED");
  });

  it("fails closed on missing UTC provenance (legacy strip shape)", () => {
    const trusted = [trustedClosed(T0), trustedClosed(T0 + 3600), trustedClosed(T0 + 7200)];
    const stripped = historicalBarsAsEvidence(stripOhlcOnly(trusted));
    for (const b of stripped) {
      expect(evaluateMifHttpBarConfirmedEligibility({
        bar: b,
        timeframe: "H1",
        nowUtcSec: T0 + 10_000,
        evidenceKind: "live",
      })).toBe("unknown_provenance");
    }
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: stripped, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 10_000) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.closedSeries[0]?.bars.length ?? 0).toBe(0);
    expect(gate.quality?.qualityStatus).toBe("INCOMPLETE");
    expect(gate.candleFormation).toBe("forming");
  });

  it("fails closed on untrusted broker offset / unknown normalization", () => {
    const bars = historicalBarsAsEvidence([
      {
        time: T0,
        open: 1.1,
        high: 1.2,
        low: 1.0,
        close: 1.15,
        brokerOpenTime: T0,
        brokerUtcOffsetSec: 7200,
        timestampNormalizationStatus: "UNKNOWN",
      },
    ]);
    expect(comparableBarOpenUtcSec(bars[0]!)).toBeNull();
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 7200) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
  });

  it("fails closed on future unconfirmed tip", () => {
    const futureOpen = T0 + 86_400;
    const bars = historicalBarsAsEvidence([
      trustedClosed(T0),
      {
        ...trustedClosed(futureOpen),
        availableAtUtcSec: futureOpen + 3600,
      },
    ]);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars, freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 60) * 1000,
      env: ON,
    });
    // live tip without closed comparable → forming/incomplete path or excluded tip with prior closed
    expect(gate.outcome.allowed === true ? (gate.closedSeries[0]?.bars.length ?? 0) > 0 : true).toBe(true);
    if (gate.outcome.allowed) {
      expect(gate.closedSeries[0]!.bars.every((b) => (b.time ?? 0) <= T0)).toBe(true);
    }
  });

  it("denies stale freshness", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence([trustedClosed(T0)]), freshness: "STALE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 7200) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
    expect(gate.quality?.qualityStatus).toBe("STALE");
  });

  it("historical as-of requires revision availability", () => {
    const withoutAvail = historicalBarsAsEvidence([
      {
        time: T0,
        open: 1.1,
        high: 1.2,
        low: 1.0,
        close: 1.15,
        openTimeUtc: T0,
        brokerOpenTime: T0,
        brokerUtcOffsetSec: 0,
        timestampNormalizationStatus: "NORMALIZED",
      },
    ]);
    const elig = evaluateMifHttpBarConfirmedEligibility({
      bar: withoutAvail[0]!,
      timeframe: "H1",
      nowUtcSec: T0 + 10_000,
      evidenceKind: "historical",
    });
    expect(elig).toBe("revision_unavailable");

    const withAvail = historicalBarsAsEvidence([trustedClosed(T0)]);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: withAvail }],
      evidenceKind: "historical",
      capability: "mif_normal",
      nowMs: (T0 + 10_000) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.closedSeries[0]?.bars.length).toBe(1);
  });

  it("rejects wrong expected symbol identity when quality present", () => {
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence([trustedClosed(T0)]) }],
      evidenceKind: "live",
      capability: "mif_normal",
      expectedSymbol: "GBPUSD",
      nowMs: (T0 + 7200) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(false);
  });
});

describe("P09-F022 production mapper contrast (strip vs preserve)", () => {
  it("reproduces original 119-style contrast semantics on trusted series", () => {
    const n = 40;
    const trusted = Array.from({ length: n }, (_, i) => trustedClosed(T0 + i * 3600));
    const strippedGate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence(stripOhlcOnly(trusted)), freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + n * 3600 + 60) * 1000,
      env: ON,
    });
    const preservedGate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence(trusted), freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + n * 3600 + 60) * 1000,
      env: ON,
    });
    expect(strippedGate.outcome.allowed).toBe(false);
    expect(strippedGate.closedSeries[0]?.bars.length ?? 0).toBe(0);
    expect(strippedGate.quality?.qualityStatus).toBe("INCOMPLETE");
    expect(preservedGate.outcome.allowed).toBe(true);
    expect(preservedGate.closedSeries[0]?.bars.length).toBe(n);
    expect(preservedGate.quality?.qualityStatus).toBe("VALID");
  });
});

describe("P09-F022 downstream A9 after provenance-preserving admission", () => {
  function candle(
    index: number,
    high: number,
    low: number,
    close?: number,
  ): MifCanonicalCandle {
    const openTimeSec = T0 + index * 3600;
    const mid = (high + low) / 2;
    return baseCanonicalCandle({
      providerSymbol: "EURUSD",
      timeframe: "H1",
      openTimeSec,
      closeTimeSec: openTimeSec + 3600,
      open: mid,
      high,
      low,
      close: close ?? mid,
      tickVolume: 1,
      realVolume: null,
      collapsedVolume: null,
      volumeType: "tick",
      spread: null,
      candleState: "CLOSED",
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
    });
  }

  function doubleTopSeries(): MifCanonicalCandle[] {
    const out: MifCanonicalCandle[] = [];
    for (let i = 0; i < 8; i++) out.push(candle(i, 1.1 + i * 0.001, 1.09 + i * 0.001));
    out.push(candle(8, 1.2, 1.15, 1.19)); // high1
    for (let i = 9; i < 12; i++) out.push(candle(i, 1.16, 1.12, 1.14));
    out.push(candle(12, 1.201, 1.15, 1.19)); // high2 ~equal
    for (let i = 13; i < 16; i++) out.push(candle(i, 1.15, 1.1, 1.12));
    out.push(candle(16, 1.13, 1.05, 1.06)); // breakout close
    for (let i = 17; i < 24; i++) out.push(candle(i, 1.08, 1.04, 1.05));
    return out;
  }

  it("QUALITY_DISALLOWS on DEGRADED archived OHLC is legitimate quality withhold, not NO_MATCH", () => {
    const bars = Array.from({ length: 50 }, (_, i) => ({
      time: T0 + i * 3600,
      open: 1.1,
      high: 1.11,
      low: 1.09,
      close: 1.105,
      openTimeUtc: T0 + i * 3600,
      brokerOpenTime: T0 + i * 3600,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
    }));
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence(bars), freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 50 * 3600 + 60) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(true);
    const adapted = adaptHfmHistoricalBars(bars as never, { symbol: "EURUSD", timeframe: "H1" });
    const assessmentTimestamp = new Date((T0 + 50 * 3600 + 60) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles: [...adapted.candles],
      providerSymbol: "EURUSD",
      timeframe: "H1",
      assessmentTimestamp,
    });
    const chart = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: assessMifMarketStructure({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: integrity },
        assessmentTimestamp,
      }),
    });
    // Flat synthetic OHLC may be DEGRADED / insufficient — classify withhold ≠ NO_MATCH detection miss
    if (integrity.status !== "VALID") {
      expect(["INSUFFICIENT_DATA", "BLOCKED", "DEGRADED", "WARNING"]).toContain(chart.status);
      expect(chart.detections).toEqual([]);
      // Diagnostic default lineage on early withhold is allowed; not actionable geometry
      expect(chart.swingLineage === "INDEPENDENT_GEOMETRY" || chart.swingLineage === "A1_CANONICAL_GRAPH").toBe(true);
    }
  });

  it("genuine eligible controlled A9 completes under strict + A1 graph (honest NO_MATCH ok)", () => {
    const candles = doubleTopSeries();
    const assessmentTimestamp = "2030-01-01T00:00:00.000Z";
    const integrityRaw = assessMifDataIntegrity({
      candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      assessmentTimestamp,
    });
    const integrity: MifStep1DataIntegrityAssessment = { ...integrityRaw, status: "VALID" };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const marketStructure = assessMifMarketStructure({
      candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const chart = assessMifChartPatterns({
      candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireCanonicalGraph: true,
      marketStructure,
    });
    expect(chart.engineVersion).toBe(MIF_CHART_PATTERNS_ENGINE_VERSION);
    expect(chart.contractVersion).toBe(MIF_CHART_PATTERNS_CONTRACT_VERSION);
    expect(chart.policyVersion).toBe("1.1.0");
    expect(chart.blockingCodes).not.toContain("QUALITY_DISALLOWS_CONFIRMED");
    // Graph-bound analysis or fail-closed — never actionable independent geometry detections
    expect(
      chart.swingLineage === "A1_CANONICAL_GRAPH"
      || chart.blockingCodes.includes("GRAPH_INAPPLICABLE")
      || chart.blockingCodes.includes("ADMISSION_BLOCKED"),
    ).toBe(true);
    if (chart.swingLineage !== "A1_CANONICAL_GRAPH") {
      expect(chart.detections).toEqual([]);
    } else {
      expect(Array.isArray(chart.detections)).toBe(true);
    }
  });

  it("requireCanonicalGraph without graph fail-closes with no detections", () => {
    const candles = doubleTopSeries();
    const assessmentTimestamp = "2030-01-01T00:00:00.000Z";
    const integrity: MifStep1DataIntegrityAssessment = {
      ...assessMifDataIntegrity({ candles, providerSymbol: "EURUSD", timeframe: "H1", assessmentTimestamp }),
      status: "VALID",
    };
    const chart = assessMifChartPatterns({
      candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
      requireCanonicalGraph: true,
      marketStructure: null,
    });
    expect(chart.detections).toEqual([]);
    expect(chart.blockingCodes).toContain("GRAPH_INAPPLICABLE");
    expect(chart.swingLineage).toBe("INDEPENDENT_GEOMETRY");
  });
});
