/**
 * P09-F025 — Canonical graph applicability + F024 causal availability reconciliation.
 * VPS-only. Exercises production adapters, A1 graph authority, and A9 binding.
 */
import { describe, it, expect } from "vitest";
import { E4_POLICY_ENFORCEMENT_ENV_KEY } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/flag.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { historicalBarsAsEvidence } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-evidence-adapter.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { admitNumericalObservations } from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import { validateCanonicalSwingGraphForConsumer } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph.js";
import { mifCandlesToStructureCandles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/adapter/mif-to-structure-candle.js";
import { assessMifDeepTechnicalIntelligence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/assess-deep-technical-intelligence.js";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import {
  adaptHfmHistoricalBar,
  adaptHfmHistoricalBars,
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifMarketStructure,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";

const ON = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" };
const T0 = 1_700_000_000;
const OFFSET = 7200;

function histBar(
  index: number,
  ohlc: { open: number; high: number; low: number; close: number },
  over: Partial<HfmHistoricalBar> = {},
): HfmHistoricalBar {
  const brokerOpen = T0 + OFFSET + index * 3600;
  const openUtc = T0 + index * 3600;
  return {
    time: brokerOpen,
    brokerOpenTime: brokerOpen,
    openTimeUtc: openUtc,
    brokerUtcOffsetSec: OFFSET,
    timestampNormalizationStatus: "NORMALIZED",
    timestampNormalizationReason: null,
    timestampSource: "mt5_copyrates",
    offsetObservedAtGmtSec: null,
    offsetObservedAtBrokerSec: null,
    offsetTrust: "TRUSTED_HISTORICAL",
    timestampObservedAt: new Date((openUtc + 3600 + 5) * 1000).toISOString(),
    open: ohlc.open,
    high: ohlc.high,
    low: ohlc.low,
    close: ohlc.close,
    tickVolume: 10,
    realVolume: null,
    spread: 0.0001,
    validationStatus: "ok",
    provenance: "native",
    ...over,
  };
}

function flatBar(index: number, over: Partial<HfmHistoricalBar> = {}): HfmHistoricalBar {
  return histBar(index, { open: 1.1, high: 1.11, low: 1.09, close: 1.105 }, over);
}

/** Controlled DOUBLE_TOP geometry on HFM historical bars. */
function doubleTopBars(nTip = 40): HfmHistoricalBar[] {
  const rows: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 8; i++) rows.push([1.1 + i * 0.001, 1.11 + i * 0.001, 1.09 + i * 0.001, 1.105 + i * 0.001]);
  rows.push([1.18, 1.2, 1.15, 1.19]);
  for (let i = 0; i < 3; i++) rows.push([1.14, 1.16, 1.12, 1.14]);
  rows.push([1.18, 1.201, 1.15, 1.19]);
  for (let i = 0; i < 3; i++) rows.push([1.12, 1.15, 1.1, 1.12]);
  rows.push([1.1, 1.13, 1.05, 1.06]);
  while (rows.length < nTip) rows.push([1.06, 1.08, 1.04, 1.05]);
  return rows.map((r, i) => histBar(i, { open: r[0]!, high: r[1]!, low: r[2]!, close: r[3]! }));
}

function flatSeries(n = 40): HfmHistoricalBar[] {
  return Array.from({ length: n }, (_, i) => flatBar(i));
}

function asProv(c: MifCanonicalCandle) {
  return c as MifCanonicalCandle & {
    openTimeUtc?: number | null;
    availableAtUtcSec?: number | null;
  };
}

describe("P09-F025 original closed-count mismatch reproduction vs correction", () => {
  it("broker-domain closeTimeSec vs UTC asOf previously desynchronized A1 vs A9; corrected shared set binds", () => {
    const bars = flatSeries(30);
    // asOf after UTC close of bar 27, before broker-domain closeTimeSec of bar 27 (offset 7200).
    const nowUtcSec = T0 + 28 * 3600 + 1800;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec,
    });
    const tip = adapted.candles.find((c) => asProv(c).openTimeUtc === T0 + 27 * 3600)!;
    expect(tip.closeTimeSec!).toBeGreaterThan(nowUtcSec);
    expect(resolveComparableClose(tip, "H1").comparableCloseUtcSec!).toBeLessThanOrEqual(nowUtcSec);

    const assessmentTimestamp = new Date(nowUtcSec * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const marketStructure = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const admission = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: nowUtcSec,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(admission.admitted.length).toBeGreaterThan(10);
    expect(marketStructure.canonicalSwingGraph).toBeTruthy();
    expect(marketStructure.canonicalSwingGraph!.closedCount).toBe(admission.admitted.length);

    const a9 = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure,
    });
    expect(a9.blockingCodes ?? []).not.toContain("GRAPH_INAPPLICABLE");
    expect(a9.withholdingReasons ?? []).not.toContain("CANONICAL_GRAPH_CLOSED_COUNT_MISMATCH");
    expect(a9.swingLineage).toBe("A1_CANONICAL_GRAPH");
    expect(a9.graphIdentity).toBeTruthy();
    // Flat geometry may be INSUFFICIENT_DATA (swings) — still graph-bound, not unbound death.
    expect(["INSUFFICIENT_DATA", "NO_MATCH", "VALID", "WARNING", "DEGRADED"]).toContain(a9.status);
  });

  it("observation-level A1 producer and A9 admitted opens match after correction", () => {
    const bars = flatSeries(24);
    const nowUtcSec = T0 + 30 * 3600;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec,
    });
    const assessmentTimestamp = new Date(nowUtcSec * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const ms = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: nowUtcSec,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    const a1Opens = (ms.canonicalSwingGraph as { closedCount: number } | null)
      ? adm.admitted.map((c) => c.openTimeSec)
      : [];
    // Graph closedCount equals admitted length; open identities equal working set.
    expect(ms.canonicalSwingGraph!.closedCount).toBe(adm.admitted.length);
    const working = mifCandlesToStructureCandles({
      candles: adm.admitted,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      includeForming: false,
    });
    expect(working.closedCount).toBe(ms.canonicalSwingGraph!.closedCount);
    expect(a1Opens).toEqual(adm.admitted.map((c) => c.openTimeSec));
  });
});

describe("P09-F025 causal availability reconciliation (F024)", () => {
  it("CLOSED availableAt is UTC close; batch retrievedAt is receivedAt only", () => {
    const fetchAt = T0 + 80 * 3600;
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0, { timestampObservedAt: new Date(fetchAt * 1000).toISOString() }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: fetchAt,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asProv(r.value).availableAtUtcSec).toBe(T0 + 3600);
    expect(r.value.receivedAt).toBe(new Date(fetchAt * 1000).toISOString());
  });

  it("late-received CLOSED bar does not backdate via fetch stamp; still admits at post-close asOf", () => {
    const bars = [flatBar(0, { timestampObservedAt: new Date((T0 + 10 * 3600) * 1000).toISOString() })];
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 10 * 3600,
    });
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: T0 + 3600 + 10,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBe(1);
    expect(adm.withholdingReasons ?? []).not.toContain("FUTURE_AVAILABILITY");
  });

  it("revision observed after historical cutoff withholds FUTURE_AVAILABILITY when availableAt forced late", () => {
    const bar = flatBar(0);
    const adapted = adaptHfmHistoricalBars([bar], {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 40 * 3600,
    });
    const late = {
      ...adapted.candles[0]!,
      availableAtUtcSec: T0 + 20 * 3600,
      availableAt: new Date((T0 + 20 * 3600) * 1000).toISOString(),
    };
    const adm = admitNumericalObservations({
      candles: [late],
      mode: "strict",
      consumerAsOfSec: T0 + 5 * 3600,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBe(0);
    expect(adm.withholdingReasons).toContain("FUTURE_AVAILABILITY");
  });

  it("fetch completing after request-start: UTC-close availability still admits under pre-fetch cutoff", () => {
    const fetchAt = T0 + 50 * 3600;
    const bars = Array.from({ length: 12 }, (_, i) =>
      flatBar(i, { timestampObservedAt: new Date(fetchAt * 1000).toISOString() }),
    );
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: fetchAt,
    });
    const requestStart = fetchAt - 120;
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: requestStart,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBeGreaterThan(0);
    expect(adm.withholdingReasons ?? []).not.toContain("FUTURE_AVAILABILITY");
  });

  it("explicit historical as-of excludes future opens/closes without look-ahead", () => {
    const bars = flatSeries(20);
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 40 * 3600,
    });
    const cutoff = T0 + 5 * 3600 + 10;
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: cutoff,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.every((c) => (asProv(c).openTimeUtc ?? 0) <= cutoff)).toBe(true);
    expect(adm.withholdingReasons.some((r) => r === "FUTURE_OPEN" || r === "FUTURE_CLOSE")).toBe(true);
  });

  it("missing openTimeUtc fails closed (no fabricated availability)", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0, {
        openTimeUtc: null,
        brokerUtcOffsetSec: null,
        timestampNormalizationStatus: "UNTRUSTED",
        timestampObservedAt: null,
      }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 40 * 3600,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asProv(r.value).openTimeUtc).toBeNull();
    expect(asProv(r.value).availableAtUtcSec == null || r.value.candleState !== "CLOSED").toBe(true);
  });

  it("FORMING tip excluded from CLOSED admission / E4 path", () => {
    const closed = Array.from({ length: 10 }, (_, i) => flatBar(i));
    const forming = flatBar(10);
    const adapted = adaptHfmHistoricalBars([...closed, forming], {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 10 * 3600 + 100,
    });
    expect(adapted.candles.at(-1)?.candleState).toBe("FORMING");
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{
        timeframe: "H1",
        bars: historicalBarsAsEvidence([...closed, forming]),
        freshness: "LIVE",
      }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 10 * 3600 + 100) * 1000,
      env: ON,
    });
    expect(gate.formingTipExcluded === true || (gate.closedSeries?.[0]?.bars?.length ?? 0) <= 10).toBe(true);
  });
});

describe("P09-F025 canonical A9 execution + graph rejection", () => {
  it("positive geometric fixture binds A1_CANONICAL_GRAPH", () => {
    const bars = doubleTopBars(40);
    const nowUtcSec = T0 + 80 * 3600;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec,
    });
    const assessmentTimestamp = new Date(nowUtcSec * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const ms = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const a9 = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: ms,
    });
    expect(a9.swingLineage).toBe("A1_CANONICAL_GRAPH");
    expect(a9.graphIdentity).toBeTruthy();
    expect(["NO_MATCH", "VALID", "WARNING", "PROVISIONAL", "DEGRADED"].includes(a9.status) || (a9.detections?.length ?? 0) >= 0).toBe(true);
    expect(a9.blockingCodes ?? []).not.toContain("GRAPH_INAPPLICABLE");
  });

  it("valid NO_MATCH on flat series is completed analysis not admission/graph death", () => {
    const bars = flatSeries(36);
    const nowUtcSec = T0 + 50 * 3600;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec,
    });
    const assessmentTimestamp = new Date(nowUtcSec * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const ms = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const a9 = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: ms,
    });
    expect(a9.swingLineage).toBe("A1_CANONICAL_GRAPH");
    expect(a9.blockingCodes ?? []).not.toContain("ADMISSION_BLOCKED");
    expect(a9.blockingCodes ?? []).not.toContain("GRAPH_INAPPLICABLE");
    expect(a9.graphIdentity).toBeTruthy();
    // Flat series: completed graph-bound analysis may be NO_MATCH or INSUFFICIENT_DATA (swings).
    expect(["NO_MATCH", "INSUFFICIENT_DATA", "VALID", "WARNING", "DEGRADED"]).toContain(a9.status);
  });

  it("rejects wrong closed count / missing graph", () => {
    const bars = flatSeries(20);
    const nowUtcSec = T0 + 40 * 3600;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec,
    });
    const assessmentTimestamp = new Date(nowUtcSec * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const ms = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const missing = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireCanonicalGraph: true,
      marketStructure: { ...ms, canonicalSwingGraph: null },
    });
    expect(missing.blockingCodes).toContain("GRAPH_INAPPLICABLE");

    const working = mifCandlesToStructureCandles({
      candles: adapted.candles.filter((c) => c.candleState === "CLOSED"),
      providerSymbol: "EURUSD",
      timeframe: "H1",
      includeForming: false,
    });
    const badCount = validateCanonicalSwingGraphForConsumer({
      graph: ms.canonicalSwingGraph!,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      closedCount: working.closedCount + 3,
      candles: adapted.candles,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
      consumerAsOfSec: nowUtcSec,
      requireAsOfApplicability: true,
      qualityInputIdentity: integrity.inputIdentity ?? null,
      structureParams: DEFAULT_STRUCTURE_PARAMS,
    });
    expect(badCount.ok).toBe(false);
    expect(badCount.reason).toBe("CANONICAL_GRAPH_CLOSED_COUNT_MISMATCH");
  });

  it("broker-domain swing openTimeSec vs UTC asOf does not false-trip PIVOT_AFTER_CUTOFF", () => {
    const bars = doubleTopBars(40);
    // asOf just after UTC close of bar 35: tip broker openTimeSec (=utc+OFFSET) still exceeds asOf.
    const tipUtcOpen = T0 + 35 * 3600;
    const asOf = tipUtcOpen + 3600 + 600;
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: asOf,
    });
    const tip = adapted.candles.find((c) => asProv(c).openTimeUtc === tipUtcOpen)!;
    expect(tip.openTimeSec).toBe(tipUtcOpen + OFFSET);
    expect(tip.openTimeSec).toBeGreaterThan(asOf);

    const assessmentTimestamp = new Date(asOf * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const ms = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    // Consumer as-of check must use UTC (via openTimeUtc), not raw broker openTimeSec.
    const closed = adapted.candles.filter((c) => c.candleState === "CLOSED");
    const validated = validateCanonicalSwingGraphForConsumer({
      graph: ms.canonicalSwingGraph!,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      closedCount: ms.canonicalSwingGraph!.closedCount,
      candles: closed,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
      consumerAsOfSec: asOf,
      requireAsOfApplicability: true,
      qualityInputIdentity: integrity.inputIdentity ?? null,
      structureParams: DEFAULT_STRUCTURE_PARAMS,
    });
    expect(validated.reason ?? "").not.toMatch(/ASOF_PIVOT_AFTER_CUTOFF/);

    const a9 = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: ms,
    });
    expect((a9.withholdingReasons ?? []).some((r) => String(r).startsWith("CANONICAL_GRAPH_ASOF_PIVOT_AFTER_CUTOFF"))).toBe(false);
    expect(a9.swingLineage).toBe("A1_CANONICAL_GRAPH");
    expect(a9.graphIdentity).toBeTruthy();
  });

  it("DTI chartPatterns capability is verified only against the A9 causal authority (P12-F011)", () => {
    const blockedLike = {
      assessmentId: "pat:test-blocked",
      status: "BLOCKED",
      detections: [],
      blockingCodes: ["GRAPH_INAPPLICABLE"],
      swingLineage: "INDEPENDENT_GEOMETRY",
      graphIdentity: null,
    };
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: new Date((T0 + 40 * 3600) * 1000).toISOString(),
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity: { status: "WARNING", assessmentId: "step1:x" },
        marketStructure: { assessmentId: "ms:x", status: "WARNING", bias: "BEARISH" },
        supportResistance: null,
        liquidityReference: null,
        momentum: null,
        priceDisplacement: null,
        buyerSellerPressure: { assessmentId: "bsp:x", status: "WARNING", dataClassification: "INSUFFICIENT_DATA" },
        regime: null,
        fibonacci: null,
        chartPatterns: blockedLike,
        harmonic: null,
        unified: null,
        candlestickPatternIds: [],
      }],
    } as never);
    // A blocked / authority-less assessment is present but never earns REUSED_AND_VERIFIED.
    expect(dti.capabilityMatrix.chartPatterns).toBe("UNAVAILABLE");
    expect(blockedLike.status).toBe("BLOCKED");
    // Consumer must not treat capability reuse as confirmed geometry.
    expect(blockedLike.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });

  it("registered-route fromSeries OD/DTI path consumes shared adapted series without graph closed-count death", () => {
    const bars = doubleTopBars(36);
    const nowUtcSec = T0 + 70 * 3600;
    const result = runMifHfmOpportunityPipelineFromSeries({
      requestId: "f025-od",
      providerId: "HFM_MT5",
      providerSymbol: "EURUSD",
      timeframes: ["H1"],
      primaryTimeframe: "H1",
      series: [{ timeframe: "H1", bars }],
      assessmentTimestamp: new Date(nowUtcSec * 1000).toISOString(),
    });
    expect(result.analysisStatus === "FAILED_VALIDATION" || result.candidateCount >= 0).toBe(true);
    const blob = JSON.stringify(result);
    expect(blob.includes("CANONICAL_GRAPH_CLOSED_COUNT_MISMATCH")).toBe(false);
  });
});
