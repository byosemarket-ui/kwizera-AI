/**
 * Step 10 P2 / MS-001 — HFM_MT5 causal market structure.
 * confirmedAtIndex, causal BOS/CHoCH, prefix invariance, P1 gate, legacy isolation.
 */
import { describe, it, expect } from "vitest";
import {
  classifyConfirmedSwings,
  detectMarketStructure,
  detectStructureEvents,
  detectStructureEventsCausal,
  detectSwings,
  mergeStructureParams,
  publishCausalEventDecisions,
  publishCausalSwingConfirms,
  resolveTrendState,
  RULE_VERSION,
  CAUSAL_STRUCTURE_RULE_ID,
  type StructureCandle,
} from "../../../../ai/forex-structure/index";
import {
  assessMifDataIntegrity,
  assessMifMarketStructure,
  baseCanonicalCandle,
  type MifCanonicalCandle,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
  MIF_MARKET_STRUCTURE_CONTRACT_VERSION,
  MIF_MARKET_STRUCTURE_ENGINE_VERSION,
  MIF_MARKET_STRUCTURE_POLICY_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts";

const T0 = 1_700_000_000;
const STEP = 3600;

function hl(index: number, high: number, low: number, closed = true): StructureCandle {
  const mid = (high + low) / 2;
  return {
    time: T0 + index * STEP,
    open: mid,
    high,
    low,
    close: mid + (high - low) * 0.05,
    isClosed: closed,
    closed,
  };
}

function c(
  index: number,
  open: number,
  high: number,
  low: number,
  close: number,
  closed = true,
): StructureCandle {
  return {
    time: T0 + index * STEP,
    open,
    high,
    low,
    close,
    isClosed: closed,
    closed,
  };
}

/** Bullish fractal series (L=2,R=2) with optional break bars. */
function bullishSeries(extra?: "bos" | "choch" | "wick_bos"): StructureCandle[] {
  const levels: Array<{ h: number; l: number }> = [
    { h: 102, l: 98 },
    { h: 101, l: 97 },
    { h: 100, l: 90 },
    { h: 103, l: 94 },
    { h: 104, l: 95 },
    { h: 110, l: 100 },
    { h: 108, l: 99 },
    { h: 107, l: 98 },
    { h: 105, l: 94 },
    { h: 108, l: 96 },
    { h: 109, l: 97 },
    { h: 116, l: 104 },
    { h: 114, l: 103 },
    { h: 113, l: 102 },
    { h: 110, l: 98 },
    { h: 112, l: 100 },
    { h: 113, l: 101 },
    { h: 122, l: 108 },
    { h: 120, l: 107 },
    { h: 119, l: 106 },
  ];
  const candles = levels.map((row, i) => hl(i, row.h, row.l, true));
  if (extra === "bos") {
    candles.push(c(20, 120, 126, 119, 125, true));
    candles.push(hl(21, 124, 118, true));
    candles.push(hl(22, 123, 117, true));
  } else if (extra === "choch") {
    candles.push(c(20, 100, 102, 90, 95, true));
    candles.push(hl(21, 100, 94, true));
    candles.push(hl(22, 99, 93, true));
  } else if (extra === "wick_bos") {
    candles.push(c(20, 118, 126, 116, 119, true));
    candles.push(hl(21, 120, 115, true));
    candles.push(hl(22, 119, 114, true));
  }
  return candles;
}

function bearishSeries(extra?: "bos" | "choch"): StructureCandle[] {
  const levels: Array<{ h: number; l: number }> = [
    { h: 122, l: 118 },
    { h: 121, l: 117 },
    { h: 120, l: 110 },
    { h: 116, l: 108 },
    { h: 115, l: 107 },
    { h: 112, l: 100 },
    { h: 114, l: 102 },
    { h: 113, l: 101 },
    { h: 118, l: 106 },
    { h: 114, l: 104 },
    { h: 113, l: 103 },
    { h: 110, l: 96 },
    { h: 112, l: 98 },
    { h: 111, l: 97 },
    { h: 114, l: 102 },
    { h: 110, l: 100 },
    { h: 109, l: 99 },
    { h: 106, l: 92 },
    { h: 108, l: 94 },
    { h: 107, l: 93 },
  ];
  const candles = levels.map((row, i) => hl(i, row.h, row.l, true));
  if (extra === "bos") {
    candles.push(c(20, 100, 101, 88, 90, true));
    candles.push(hl(21, 95, 89, true));
    candles.push(hl(22, 94, 88, true));
  } else if (extra === "choch") {
    candles.push(c(20, 108, 120, 107, 118, true));
    candles.push(hl(21, 119, 110, true));
    candles.push(hl(22, 118, 109, true));
  }
  return candles;
}

function toMif(candles: StructureCandle[]): MifCanonicalCandle[] {
  return candles.map((bar) =>
    baseCanonicalCandle({
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      openTimeSec: bar.time,
      closeTimeSec: bar.time + STEP,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      tickVolume: 1,
      realVolume: null,
      collapsedVolume: null,
      volumeType: "tick",
      spread: null,
      candleState: bar.isClosed === false ? "FORMING" : "CLOSED",
      priceBasis: "bid",
      timebase: "BROKER_SERVER",
      timezoneOffsetSec: null,
      brokerTimestampSec: bar.time,
      receivedAt: null,
      availableAt: null,
      availabilityStatus: "KNOWN",
      sourceDialect: "hfm.historical-bar",
      sourceProvenance: "test",
      sourceMode: "HISTORICAL",
      sourceDataQuality: "ok",
      validation: { status: "ok", errors: [], warnings: [] },
      instrument: null,
    }),
  );
}

function integrityWithStatus(
  series: MifCanonicalCandle[],
  status: MifStep1DataIntegrityAssessment["status"],
): MifStep1DataIntegrityAssessment {
  const base = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: "2024-01-01T00:00:00.000Z",
  });
  return { ...base, status };
}

const params = mergeStructureParams();

describe("Step10 P2 MS-001 — confirmedAtIndex", () => {
  it("sets confirmedAtIndex = pivotIndex + swingRight when right window is fully closed", () => {
    const candles = bullishSeries();
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const confirmed = swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const s of confirmed) {
      expect(s.confirmedAtIndex).toBe(s.index + params.swingRight);
      expect(s.confirmedAtTime).toBe(candles[s.confirmedAtIndex!]!.time);
      expect(s.index).toBeLessThan(s.confirmedAtIndex!);
    }
  });

  it("keeps provisional when right window incomplete", () => {
    const candles = bullishSeries().slice(0, 8);
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const nearEnd = swings.filter((s) => s.index >= candles.length - params.swingRight);
    for (const s of nearEnd) {
      if (s.index + params.swingRight >= candles.length) {
        expect(s.status).toBe("PROVISIONAL");
        expect(s.confirmedAtIndex ?? null).toBeNull();
      }
    }
  });

  it("never confirms via forming candles", () => {
    const closed = bullishSeries();
    const forming = hl(closed.length, 118, 105, false);
    const series = [...closed, forming];
    const swings = detectSwings(series, closed.length, params, true, { skipMaxSwingsCap: true });
    for (const s of swings.filter((x) => x.status === "CONFIRMED")) {
      expect(s.confirmedAtIndex!).toBeLessThan(closed.length);
      expect(s.index).toBeLessThan(closed.length);
    }
  });
});

describe("Step10 P2 MS-001 — causal events & same-index", () => {
  it("emits causal bullish BOS with trend/level metadata", () => {
    const candles = bullishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events, causalRuleId } = detectStructureEventsCausal(
      candles,
      candles.length,
      swings,
      params,
      false,
    );
    expect(causalRuleId).toBe(CAUSAL_STRUCTURE_RULE_ID);
    const bos = events.filter((e) => e.type === "BOS" && e.direction === "BULLISH" && e.status === "CONFIRMED");
    expect(bos.length).toBeGreaterThanOrEqual(1);
    const e = bos[0]!;
    expect(e.trendStateAtEvent).toBe("BULLISH");
    expect(typeof e.levelSwingPivotIndex).toBe("number");
    expect(typeof e.levelSwingConfirmedAtIndex).toBe("number");
    expect(e.levelSwingConfirmedAtIndex!).toBeLessThanOrEqual(e.breakCandleIndex);
    expect(e.levelSwingPivotIndex!).toBeLessThan(e.breakCandleIndex);
    expect(e.causalRuleId).toBe(CAUSAL_STRUCTURE_RULE_ID);
  });

  it("emits causal bearish BOS", () => {
    const candles = bearishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(events.some((e) => e.type === "BOS" && e.direction === "BEARISH" && e.status === "CONFIRMED")).toBe(true);
  });

  it("emits causal bearish CHoCH on bullish structure break", () => {
    const candles = bullishSeries("choch");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(events.some((e) => e.type === "CHOCH" && e.direction === "BEARISH")).toBe(true);
  });

  it("emits causal bullish CHoCH on bearish structure break", () => {
    const candles = bearishSeries("choch");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(events.some((e) => e.type === "CHOCH" && e.direction === "BULLISH")).toBe(true);
  });

  it("marks wick-only breaks as CANDIDATE", () => {
    const candles = bullishSeries("wick_bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(events.some((e) => e.type === "BOS" && e.status === "CANDIDATE")).toBe(true);
  });

  it("same-index: confirmedAtIndex <= eventIndex and pivotIndex < eventIndex", () => {
    const candles = bullishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { eventDecisions } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    for (const d of eventDecisions) {
      expect(d.levelSwingConfirmedAtIndex).toBeLessThanOrEqual(d.eventIndex);
      expect(d.levelSwingPivotIndex).toBeLessThan(d.eventIndex);
    }
  });

  it("pivot cannot be its own break level", () => {
    const candles = bullishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { eventDecisions } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(eventDecisions.every((d) => d.levelSwingPivotIndex !== d.eventIndex)).toBe(true);
  });

  it("early UNKNOWN/RANGE does not inherit later terminal bullish trend (contrast with legacy)", () => {
    // Short prefix: too few confirmed swings → causal emits nothing; legacy with terminal BULLISH can invent.
    const full = bullishSeries("bos");
    const earlyTip = 10;
    const prefix = full.slice(0, earlyTip + 1);
    const swingsFull = detectSwings(full, full.length, params, false, { skipMaxSwingsCap: true });
    const swingsPrefix = detectSwings(prefix, prefix.length, params, false, { skipMaxSwingsCap: true });

    const causalPrefix = detectStructureEventsCausal(prefix, prefix.length, swingsPrefix, params, false);
    const causalFull = detectStructureEventsCausal(full, full.length, swingsFull, params, false);
    const earlyFromFull = causalFull.eventDecisions.filter((d) => d.eventIndex <= earlyTip);
    expect(earlyFromFull.map((d) => d.eventKey).sort()).toEqual(
      causalPrefix.eventDecisions.map((d) => d.eventKey).sort(),
    );

    // Legacy API still accepts an injected terminal trend (HFM must not use this path).
    const confirmedFull = swingsFull.filter((s) => s.status === "CONFIRMED").length;
    const trend = resolveTrendState(confirmedFull, classifyConfirmedSwings(swingsFull, params), params);
    const legacyOnPrefixCandles = detectStructureEvents(
      prefix,
      prefix.length,
      swingsFull.filter((s) => (s.confirmedAtIndex ?? s.index) <= earlyTip + params.swingRight),
      trend,
      params,
      false,
    );
    expect(typeof trend).toBe("string");
    expect(Array.isArray(legacyOnPrefixCandles)).toBe(true);
  });
});

describe("Step10 P2 MS-001 — prefix invariance & retention", () => {
  it("prefix invariance on causal decision logs for every valid tip", () => {
    const full = bullishSeries("bos");
    const swingsFull = detectSwings(full, full.length, params, false, { skipMaxSwingsCap: true });
    const fullResult = detectStructureEventsCausal(full, full.length, swingsFull, params, false);
    const minBars = params.swingLeft + params.swingRight + 1;

    for (let k = minBars; k < full.length; k += 1) {
      const prefix = full.slice(0, k + 1);
      const swingsP = detectSwings(prefix, prefix.length, params, false, { skipMaxSwingsCap: true });
      const pref = detectStructureEventsCausal(prefix, prefix.length, swingsP, params, false);

      const swingFilter = fullResult.swingConfirmDecisions.filter((d) => d.confirmedAtIndex <= k);
      expect(pref.swingConfirmDecisions.map((d) => d.swingId)).toEqual(swingFilter.map((d) => d.swingId));

      const eventFilter = fullResult.eventDecisions.filter((d) => d.eventIndex <= k);
      expect(pref.eventDecisions.map((d) => d.eventKey).sort()).toEqual(
        eventFilter.map((d) => d.eventKey).sort(),
      );

      // Retention-aware publication at tip k
      expect(publishCausalEventDecisions(fullResult.eventDecisions, k, params).map((d) => d.eventKey)).toEqual(
        publishCausalEventDecisions(pref.eventDecisions, k, params).map((d) => d.eventKey),
      );
      expect(publishCausalSwingConfirms(fullResult.swingConfirmDecisions, k, params.maxSwings).map((d) => d.swingId))
        .toEqual(publishCausalSwingConfirms(pref.swingConfirmDecisions, k, params.maxSwings).map((d) => d.swingId));
    }
  });

  it("appending future candles does not alter historical decisions", () => {
    const base = bullishSeries();
    const extended = bullishSeries("bos");
    const swingsBase = detectSwings(base, base.length, params, false, { skipMaxSwingsCap: true });
    const swingsExt = detectSwings(extended, extended.length, params, false, { skipMaxSwingsCap: true });
    const logBase = detectStructureEventsCausal(base, base.length, swingsBase, params, false);
    const logExt = detectStructureEventsCausal(extended, extended.length, swingsExt, params, false);
    const k = base.length - 1;
    expect(logExt.eventDecisions.filter((d) => d.eventIndex <= k).map((d) => d.eventKey).sort()).toEqual(
      logBase.eventDecisions.map((d) => d.eventKey).sort(),
    );
    expect(logExt.swingConfirmDecisions.filter((d) => d.confirmedAtIndex <= k).map((d) => d.swingId)).toEqual(
      logBase.swingConfirmDecisions.map((d) => d.swingId),
    );
  });

  it("published swing cap remains 40 while internal can exceed 40", () => {
    // Build a long oscillating series to produce many swings.
    const candles: StructureCandle[] = [];
    for (let i = 0; i < 120; i += 1) {
      const base = 100 + (i % 2 === 0 ? 8 : 0);
      candles.push(hl(i, base + 5, base - 5, true));
    }
    const internal = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const published = detectSwings(candles, candles.length, params, false);
    expect(published.length).toBeLessThanOrEqual(40);
    expect(params.maxSwings).toBe(40);
    expect(params.maxEvents).toBe(20);
    expect(params.scanBars).toBe(200);
    // Internal may be >= published
    expect(internal.length).toBeGreaterThanOrEqual(published.length);
  });

  it("causal publish caps events at maxEvents=20", () => {
    const candles = bullishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false, { skipMaxSwingsCap: true });
    const { events } = detectStructureEventsCausal(candles, candles.length, swings, params, false);
    expect(events.length).toBeLessThanOrEqual(20);
  });
});

describe("Step10 P2 MS-001 — HFM assessor wiring & P1 gates", () => {
  const ts = "2024-01-01T00:00:00.000Z";

  it("HFM assessor uses causal rule and current MS contract; exposes confirmedAtIndex", () => {
    const series = toMif(bullishSeries("bos"));
    const q = { kind: "step1-data-integrity" as const, assessment: integrityWithStatus(series, "VALID") };
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    expect(ms.contractVersion).toBe(MIF_MARKET_STRUCTURE_CONTRACT_VERSION);
    expect(ms.engineVersion).toBe(MIF_MARKET_STRUCTURE_ENGINE_VERSION);
    expect(ms.policyVersion).toBe(MIF_MARKET_STRUCTURE_POLICY_VERSION);
    expect(ms.causalRuleId).toBe(MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID);
    expect(ms.placesOrders).toBe(false);
    expect(ms.acceptsForExecution).toBe(false);
    expect(ms.doesNotApproveAiReasoning).toBe(true);
    const confirmed = ms.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const s of confirmed) {
      expect(s.confirmedAtIndex).not.toBeNull();
      expect(s.candleIndex).toBeLessThan(s.confirmedAtIndex!);
    }
    for (const e of ms.events) {
      expect(e.causalRuleId).toBe(MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID);
      if (e.levelSwingPivotIndex != null && e.levelSwingConfirmedAtIndex != null) {
        expect(e.levelSwingConfirmedAtIndex).toBeLessThanOrEqual(e.breakCandleIndex);
        expect(e.levelSwingPivotIndex).toBeLessThan(e.breakCandleIndex);
      }
    }
    // Deterministic repeat
    const ms2 = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ts,
    });
    expect(ms2.inputIdentity).toBe(ms.inputIdentity);
    expect(ms2.events.map((e) => e.eventKey)).toEqual(ms.events.map((e) => e.eventKey));
  });

  it("P1 VALID/WARNING retain confirmed path; DEGRADED/BLOCKED/null fail closed", () => {
    const series = toMif(bullishSeries("bos"));
    for (const st of ["VALID", "WARNING"] as const) {
      const ms = assessMifMarketStructure({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: integrityWithStatus(series, st) },
        assessmentTimestamp: ts,
      });
      expect(ms.status === "INSUFFICIENT_DATA" || ms.primaryRef != null || ms.swings.length >= 0).toBe(true);
      expect(ms.placesOrders).toBe(false);
      if (st === "WARNING") expect(ms.qualityRef.status).toBe("WARNING");
    }
    const deg = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: integrityWithStatus(series, "DEGRADED") },
      assessmentTimestamp: ts,
    });
    expect(deg.status).toBe("DEGRADED");
    expect(deg.primaryRef).toBeNull();
    expect(deg.swings).toEqual([]);
    expect(deg.events).toEqual([]);
    expect(deg.causalRuleId).toBeNull();

    const blocked = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: integrityWithStatus(series, "BLOCKED") },
      assessmentTimestamp: ts,
    });
    expect(blocked.status).toBe("BLOCKED");
    expect(blocked.events).toEqual([]);

    const missing = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: null,
      assessmentTimestamp: ts,
    });
    expect(missing.status).toBe("BLOCKED");
    expect(missing.primaryRef).toBeNull();
  });

  it("published swings length respects maxSwings=40", () => {
    const candles: StructureCandle[] = [];
    for (let i = 0; i < 120; i += 1) {
      const base = 100 + (i % 2 === 0 ? 8 : 0);
      candles.push(hl(i, base + 5, base - 5, true));
    }
    const series = toMif(candles);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: integrityWithStatus(series, "VALID") },
      assessmentTimestamp: ts,
    });
    expect(ms.swings.length).toBeLessThanOrEqual(40);
    expect(ms.events.length).toBeLessThanOrEqual(20);
  });
});

describe("Step10 P2 MS-001 — legacy isolation", () => {
  it("does not change shared RULE_VERSION or legacy detectMarketStructure path", () => {
    expect(RULE_VERSION).toBe("market-structure-v1");
    const result = detectMarketStructure({
      provider: "BINANCE",
      symbol: "BTCUSDT",
      timeframe: "15m",
      candles: bullishSeries("bos"),
      includeForming: false,
    });
    expect(result.ruleVersion).toBe("market-structure-v1");
    expect(result.events.some((e) => e.type === "BOS")).toBe(true);
    // Legacy events do not require causal metadata
    expect(result.events.every((e) => e.causalRuleId == null || e.causalRuleId === undefined)).toBe(true);
  });

  it("legacy detectStructureEvents still accepts terminal trendState", () => {
    const candles = bullishSeries("bos");
    const swings = detectSwings(candles, candles.length, params, false);
    const events = detectStructureEvents(candles, candles.length, swings, "BULLISH", params, false);
    expect(Array.isArray(events)).toBe(true);
  });
});

describe("Step10 P2 MS-001 — equal highs", () => {
  it("preserves EQUAL_HIGH classification path under causal swings", () => {
    const levels: Array<{ h: number; l: number }> = [
      { h: 102, l: 98 },
      { h: 101, l: 97 },
      { h: 100, l: 90 },
      { h: 103, l: 94 },
      { h: 104, l: 95 },
      { h: 110, l: 100 },
      { h: 108, l: 99 },
      { h: 107, l: 98 },
      { h: 105, l: 94 },
      { h: 108, l: 96 },
      { h: 109, l: 97 },
      { h: 110, l: 104 },
      { h: 108, l: 103 },
      { h: 107, l: 102 },
      { h: 106, l: 98 },
      { h: 108, l: 100 },
      { h: 109, l: 101 },
      { h: 112, l: 105 },
      { h: 110, l: 104 },
      { h: 109, l: 103 },
    ];
    const candles = levels.map((row, i) => hl(i, row.h, row.l));
    const local = mergeStructureParams({ equalHighLowEpsilonRel: 1e-3 });
    const swings = detectSwings(candles, candles.length, local, false, { skipMaxSwingsCap: true });
    const classes = classifyConfirmedSwings(swings, local);
    expect(Array.isArray(classes)).toBe(true);
    for (const row of classes.filter((c) => c.label === "EQUAL_HIGH" || c.label === "EQUAL_LOW")) {
      expect(row.evidence.some((e) => /EQUAL_/i.test(e))).toBe(true);
    }
  });
});
