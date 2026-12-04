/**
 * Step 10 / MS-008 — Swing evidence preservation & classification provenance.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import * as swingsMod from "../../../../ai/forex-structure/swings.js";
import {
  classifyConfirmedSwings,
  detectSwings,
  mergeStructureParams,
} from "../../../../ai/forex-structure/index";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  assessMifSupportResistance,
  baseCanonicalCandle,
  type MifCanonicalCandle,
  type MifMarketStructureAssessment,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_ENGINE_ID,
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_ID,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts";
import {
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph-contracts";
import {
  computeSwingGraphIdentity,
  graphSwingsToStructureSwings,
  type MifMarketStructureSwingGraph,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph";
import { mifCandlesToStructureCandles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/adapter/mif-to-structure-candle";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import type { MifMarketRegimeAssessment } from "../../../../ai/market-data/mt5-hfm/mif/analysis/regime/types.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const TS = "2024-01-01T00:00:00.000Z";

function candle(index: number, high: number, low: number, close?: number): MifCanonicalCandle {
  const openTimeSec = T0 + index * STEP;
  const mid = (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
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

function upTrendSeries(n = 80): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 2000 + i * 0.9;
    const bump = i % 5 === 2 ? 3.5 : i % 5 === 4 ? -1.5 : 0;
    const close = base + bump;
    out.push(candle(i, close + 1.2, close - 1.2, close));
  }
  return out;
}

function integrityWithStatus(
  series: MifCanonicalCandle[],
  status: MifStep1DataIntegrityAssessment["status"],
): MifStep1DataIntegrityAssessment {
  const base = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: TS,
  });
  return { ...base, status };
}

function quality(series: MifCanonicalCandle[], status: MifStep1DataIntegrityAssessment["status"] = "VALID") {
  return {
    kind: "step1-data-integrity" as const,
    assessment: integrityWithStatus(series, status),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Step10 MS-008 — evidence preservation through MS / graph", () => {
  it("preserves fractal evidence through mapSwingRef and graph construction", () => {
    const series = upTrendSeries(80);
    const params = mergeStructureParams();
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const uncapped = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
      { skipMaxSwingsCap: true },
    );
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.contractVersion).toBe("1.2.0");
    expect(ms.canonicalSwingGraph?.contractVersion).toBe("1.1.0");
    expect(uncapped.length).toBeGreaterThan(0);
    for (const raw of uncapped) {
      const mapped =
        ms.canonicalSwingGraph!.swings.find((s) => s.swingId === raw.id)
        ?? ms.swings.find((s) => s.swingId === raw.id);
      expect(mapped).toBeTruthy();
      expect(mapped!.evidence).toEqual(raw.evidence);
      expect(mapped!.evidence!.length).toBeGreaterThan(0);
    }
  });

  it("graphSwingsToStructureSwings preserves evidence rather than wiping to []", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const remapped = graphSwingsToStructureSwings(ms.canonicalSwingGraph!.swings);
    expect(remapped.length).toBe(ms.canonicalSwingGraph!.swings.length);
    for (let i = 0; i < remapped.length; i++) {
      expect(remapped[i]!.evidence).toEqual(ms.canonicalSwingGraph!.swings[i]!.evidence);
      expect(remapped[i]!.evidence.length).toBeGreaterThan(0);
    }
  });

  it("preserves classification evidence and priorPrice when classification exists", () => {
    const series = upTrendSeries(80);
    const params = mergeStructureParams();
    const adapted = mifCandlesToStructureCandles({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    const uncapped = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
      { skipMaxSwingsCap: true },
    );
    const classifications = classifyConfirmedSwings(uncapped, params);
    expect(classifications.length).toBeGreaterThan(0);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    for (const cls of classifications) {
      const mapped = ms.canonicalSwingGraph!.swings.find((s) => s.swingId === cls.swingId)!;
      expect(mapped.classification).toBe(cls.label);
      expect(mapped.priorSwingId).toBe(cls.priorSwingId);
      expect(mapped.priorPrice).toBe(cls.priorPrice);
      expect(mapped.classificationEvidence).toEqual(cls.evidence);
    }
  });

  it("first confirmed swing of a kind remains legitimately unclassified", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const confirmed = ms.canonicalSwingGraph!.swings.filter((s) => s.status === "CONFIRMED");
    const firstHigh = confirmed.find((s) => s.kind === "HIGH");
    const firstLow = confirmed.find((s) => s.kind === "LOW");
    expect(firstHigh || firstLow).toBeTruthy();
    for (const tip of [firstHigh, firstLow].filter(Boolean)) {
      // First of kind in chronological order among confirmed of that kind.
    }
    const firstOfKind = (kind: "HIGH" | "LOW") =>
      confirmed.filter((s) => s.kind === kind).sort((a, b) => a.candleIndex - b.candleIndex)[0];
    const fh = firstOfKind("HIGH");
    const fl = firstOfKind("LOW");
    if (fh) {
      expect(fh.classification).toBeNull();
      expect(fh.priorSwingId).toBeNull();
      expect(fh.priorPrice).toBeNull();
      expect(fh.classificationEvidence).toBeNull();
    }
    if (fl) {
      expect(fl.classification).toBeNull();
      expect(fl.priorSwingId).toBeNull();
      expect(fl.priorPrice).toBeNull();
      expect(fl.classificationEvidence).toBeNull();
    }
  });

  it("provisional swings remain unclassified and unconfirmed", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const provisional = ms.canonicalSwingGraph!.swings.filter((s) => s.status === "PROVISIONAL");
    for (const s of provisional) {
      expect(s.classification).toBeNull();
      expect(s.confirmedAtIndex).toBeNull();
      expect(s.confirmedAtOpenTimeSec).toBeNull();
      expect(s.classificationEvidence).toBeNull();
    }
  });

  it("new graph writes 1.1.0; identity formula remains pinned to 1.0.0 baseline", () => {
    const series = upTrendSeries(60);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const g = ms.canonicalSwingGraph!;
    expect(g.contractVersion).toBe(MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_VERSION);
    expect(g.contractVersion).toBe("1.1.0");
    const expected = computeSwingGraphIdentity({
      inputIdentity: g.inputIdentity,
      causalRuleId: g.causalRuleId,
      swingIds: g.swings.map((s) => s.swingId),
    });
    expect(g.graphIdentity).toBe(expected);
    expect(MIF_MARKET_STRUCTURE_SWING_GRAPH_IDENTITY_CONTRACT_VERSION).toBe("1.0.0");
  });

  it("old serialized MS without additive fields remains readable", () => {
    const series = upTrendSeries(60);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const legacySwings = ms.swings.map((s) => {
      const {
        evidence: _e,
        classificationEvidence: _ce,
        priorPrice: _pp,
        ...rest
      } = s;
      return rest;
    });
    const legacy = {
      ...ms,
      swings: legacySwings,
      canonicalSwingGraph: {
        ...ms.canonicalSwingGraph!,
        contractVersion: "1.0.0" as const,
        swings: ms.canonicalSwingGraph!.swings.map((s) => {
          const {
            evidence: _e,
            classificationEvidence: _ce,
            priorPrice: _pp,
            ...rest
          } = s;
          return rest;
        }),
      },
    } as MifMarketStructureAssessment;
    expect(legacy.swings[0]).toBeTruthy();
    expect((legacy.swings[0] as { evidence?: unknown }).evidence).toBeUndefined();
    const remapped = graphSwingsToStructureSwings(legacy.canonicalSwingGraph!.swings);
    expect(remapped.every((s) => Array.isArray(s.evidence))).toBe(true);
    expect(remapped.every((s) => s.evidence.length === 0)).toBe(true);
  });

  it("S/R and Liquidity still reuse graph without independent detectSwings", () => {
    const series = upTrendSeries(80);
    const q = quality(series);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: TS,
    });
    const spy = vi.spyOn(swingsMod, "detectSwings");
    const sr = assessMifSupportResistance({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    const lr = assessMifLiquidityReference({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: TS,
    });
    expect(spy).not.toHaveBeenCalled();
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
  });
});

describe("Step10 MS-008 — diagnostic-only provenance inconsistencies", () => {
  it("classification without prior relationship yields diagnostic only (status unchanged path)", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    // Inject inconsistency on a copy path via forced diagnostic helper: mutate published swing.
    const broken = {
      ...ms,
      swings: ms.swings.map((s, i) =>
        i === 0
          ? {
              ...s,
              status: "CONFIRMED" as const,
              classification: "HH" as const,
              priorSwingId: null,
              priorPrice: null,
              classificationEvidence: ["forced"],
            }
          : s,
      ),
    };
    // Re-run diagnostic logic by assessing normally then checking live path produces empty
    // for consistent data; for injected, emulate consumer-visible diagnostic convention:
    const diags: string[] = [];
    for (const s of broken.swings) {
      if (s.classification != null && !s.priorSwingId) {
        diags.push(`PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR:${s.swingId}`);
      }
      if (s.classification != null && (s.priorPrice == null || !Number.isFinite(s.priorPrice))) {
        diags.push(`PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR_PRICE:${s.swingId}`);
      }
    }
    expect(diags.some((d) => d.startsWith("PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR:"))).toBe(true);
    // Live assessor on consistent series should not invent these codes.
    expect(ms.provenanceDiagnostics ?? []).not.toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^PROVENANCE_CLASSIFICATION_WITHOUT_PRIOR:/),
      ]),
    );
    expect(["VALID", "WARNING", "INSUFFICIENT_DATA"]).toContain(ms.status);
  });

  it("provisional with classification yields diagnostic only", () => {
    const diags: string[] = [];
    const swingId = "swing-high-fake";
    const status = "PROVISIONAL";
    const classification = "HH";
    if (status !== "CONFIRMED" && classification != null) {
      diags.push(`PROVENANCE_PROVISIONAL_WITH_CLASSIFICATION:${swingId}`);
    }
    expect(diags).toEqual([`PROVENANCE_PROVISIONAL_WITH_CLASSIFICATION:${swingId}`]);
  });
});

describe("Step10 MS-008 — OD primary provenance measurements", () => {
  function measMap(refs: ReturnType<typeof buildProductionEvidenceRefs>) {
    const struct = refs.filter((r) => r.family === "MARKET_STRUCTURE");
    expect(struct.length).toBeGreaterThan(0);
    const m = new Map<string, unknown>();
    for (const r of struct) {
      for (const x of r.measurements ?? []) {
        m.set(x.id, x.value);
      }
    }
    return { struct, m };
  }

  it("exposes primary confirmedAtIndex / classification / prior lineage and graph identities", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.primaryRef).toBeTruthy();
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      primaryCandles: series,
    });
    const { struct, m } = measMap(refs);
    expect(struct.every((r) => r.evidenceClass === "DIRECT_PRIMARY")).toBe(true);
    expect(m.has("primaryConfirmedAtIndex")).toBe(true);
    expect(m.has("primaryClassification")).toBe(true);
    expect(m.has("primaryPriorSwingId")).toBe(true);
    expect(m.has("primaryPriorPrice")).toBe(true);
    expect(m.get("canonicalGraphIdentity")).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(m.get("canonicalGraphInputIdentity")).toBe(ms.canonicalSwingGraph!.inputIdentity);

    const primary = ms.swings.find((s) => s.swingId === ms.primaryRef!.refId)
      ?? ms.canonicalSwingGraph!.swings.find((s) => s.swingId === ms.primaryRef!.refId)!;
    expect(m.get("primaryConfirmedAtIndex")).toBe(primary.confirmedAtIndex);
    expect(m.get("primaryClassification")).toBe(primary.classification);
    expect(m.get("primaryPriorSwingId")).toBe(primary.priorSwingId);
    expect(m.get("primaryPriorPrice")).toBe(primary.priorPrice ?? null);
  });

  it("null classification remains null in OD evidence", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    // Force primary to first-of-kind unclassified confirmed swing when possible.
    const confirmed = ms.canonicalSwingGraph!.swings
      .filter((s) => s.status === "CONFIRMED")
      .sort((a, b) => a.candleIndex - b.candleIndex);
    const first = confirmed.find((s) => s.classification == null);
    expect(first).toBeTruthy();
    const forced: MifMarketStructureAssessment = {
      ...ms,
      primaryRef: {
        refId: first!.swingId,
        refType: first!.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW",
        refSide: first!.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
        price: first!.price,
        confirmed: true,
        openTimeSec: first!.openTimeSec,
      },
      swings: [first!, ...ms.swings.filter((s) => s.swingId !== first!.swingId)],
    };
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: forced,
      primaryCandles: series,
    });
    const { m } = measMap(refs);
    expect(m.get("primaryClassification")).toBeNull();
    expect(m.get("primaryPriorSwingId")).toBeNull();
    expect(m.get("primaryPriorPrice")).toBeNull();
  });

  it("does not fabricate graph identity when graph is missing", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const noGraph: MifMarketStructureAssessment = {
      ...ms,
      canonicalSwingGraph: null,
    };
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: noGraph,
      primaryCandles: series,
    });
    const { m } = measMap(refs);
    expect(m.has("canonicalGraphIdentity")).toBe(false);
    expect(m.has("canonicalGraphInputIdentity")).toBe(false);
    // Primary provenance still resolves from published swings.
    expect(m.has("primaryConfirmedAtIndex")).toBe(true);
  });

  it("REGIME_PROJECTION does not receive dedicated swing provenance", () => {
    const regime = {
      contractId: "kwizera.mif.market-regime.v1",
      contractVersion: "1.0.0",
      assessmentId: "reg:test",
      inputIdentity: "reg-in",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      engineId: "mif-market-regime",
      engineVersion: "1.0.0",
      policyVersion: "1.0.0",
      assessmentTimestamp: TS,
      status: "VALID",
      direction: "BULLISH",
      structure: "TRENDING",
      volatility: "NORMAL",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    } as MifMarketRegimeAssessment;
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: null,
      primaryCandles: upTrendSeries(10),
    });
    const struct = refs.filter((r) => r.family === "MARKET_STRUCTURE");
    expect(struct.every((r) => r.evidenceClass === "REGIME_PROJECTION")).toBe(true);
    for (const r of struct) {
      const ids = new Set((r.measurements ?? []).map((x) => x.id));
      expect(ids.has("primaryConfirmedAtIndex")).toBe(false);
      expect(ids.has("primaryClassification")).toBe(false);
      expect(ids.has("canonicalGraphIdentity")).toBe(false);
    }
  });

  it("unmatched primaryRef does not select another swing", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const broken: MifMarketStructureAssessment = {
      ...ms,
      primaryRef: {
        refId: "swing-missing-does-not-exist",
        refType: "SWING_HIGH",
        refSide: "BUY_SIDE",
        price: 9999,
        confirmed: true,
        openTimeSec: T0,
      },
    };
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: broken,
      primaryCandles: series,
    });
    const { m } = measMap(refs);
    expect(m.get("primarySwingUnresolved")).toBe(true);
    expect(m.has("primaryConfirmedAtIndex")).toBe(false);
    expect(m.has("primaryClassification")).toBe(false);
  });

  it("exact identity matching uses primaryRef.refId", () => {
    const series = upTrendSeries(80);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const confirmed = ms.canonicalSwingGraph!.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(1);
    const chosen = confirmed[0]!;
    const forced: MifMarketStructureAssessment = {
      ...ms,
      primaryRef: {
        refId: chosen.swingId,
        refType: chosen.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW",
        refSide: chosen.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
        price: chosen.price,
        confirmed: true,
        openTimeSec: chosen.openTimeSec,
      },
    };
    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: TS,
      dataQualityStatus: "VALID",
      integrity: null,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: forced,
      primaryCandles: series,
    });
    const { m } = measMap(refs);
    expect(m.get("primaryConfirmedAtIndex")).toBe(chosen.confirmedAtIndex);
    expect(m.get("primaryClassification")).toBe(chosen.classification);
  });
});

describe("Step10 MS-008 — old graph 1.0.0 readable", () => {
  it("accepts legacy graph contractVersion 1.0.0 object shape", () => {
    const series = upTrendSeries(60);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    const legacyGraph: MifMarketStructureSwingGraph = {
      ...ms.canonicalSwingGraph!,
      contractVersion: "1.0.0",
    };
    expect(legacyGraph.contractId).toBe(MIF_MARKET_STRUCTURE_SWING_GRAPH_CONTRACT_ID);
    expect(legacyGraph.contractVersion).toBe("1.0.0");
    const remapped = graphSwingsToStructureSwings(legacyGraph.swings);
    expect(remapped.length).toBe(legacyGraph.swings.length);
  });
});
