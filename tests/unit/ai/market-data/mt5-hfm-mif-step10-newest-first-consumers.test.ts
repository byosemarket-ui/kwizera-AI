/**
 * Step 10 regression — newest-first event ledger consumers.
 * Fixes: tip CHOCH→TRANSITION bias; OD MS-004 tip event sample;
 * confirmationTime resolution via canonical graph when published swings omit the level.
 */
import { describe, expect, it } from "vitest";
import {
  assessMifDataIntegrity,
  assessMifMarketStructure,
  baseCanonicalCandle,
  type MifCanonicalCandle,
  type MifMarketStructureAssessment,
  type MifStep1DataIntegrityAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { adaptMarketStructureToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/contracts.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const TS = "2024-01-01T00:00:00.000Z";

function candle(
  index: number,
  high: number,
  low: number,
  close?: number,
): MifCanonicalCandle {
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

function quality(series: MifCanonicalCandle[]): {
  kind: "step1-data-integrity";
  assessment: MifStep1DataIntegrityAssessment;
} {
  return {
    kind: "step1-data-integrity",
    assessment: {
      ...assessMifDataIntegrity({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        assessmentTimestamp: TS,
      }),
      status: "VALID",
    },
  };
}

describe("Step10 newest-first event consumers", () => {
  it("tip CHOCH TRANSITION bias uses newest event (index 0), not oldest retained", () => {
    const series = upTrendSeries(90);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.events.length).toBeGreaterThan(0);
    // Events are newest-first: break times must be non-increasing.
    for (let i = 1; i < ms.events.length; i++) {
      expect(ms.events[i - 1]!.breakOpenTimeSec).toBeGreaterThanOrEqual(
        ms.events[i]!.breakOpenTimeSec,
      );
    }
    const tip = ms.events[0]!;
    const oldest = ms.events[ms.events.length - 1]!;
    if (tip.type === "CHOCH" && tip.status === "CONFIRMED") {
      expect(ms.bias).toBe("TRANSITION");
    }
    if (
      oldest.type === "CHOCH"
      && oldest.status === "CONFIRMED"
      && !(tip.type === "CHOCH" && tip.status === "CONFIRMED")
    ) {
      // Oldest CHOCH must not force TRANSITION when tip is not CHOCH.
      expect(ms.bias).not.toBe("TRANSITION");
    }
  });

  it("OD MS-004 provenance samples newest events (slice 0..4), not oldest", () => {
    const series = upTrendSeries(100);
    const ms = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(ms.primaryRef).toBeTruthy();
    expect(ms.events.length).toBeGreaterThan(0);
    const newestKeys = ms.events.slice(0, 4).map((e) => e.eventKey);
    const oldestKeys = ms.events.slice(-4).map((e) => e.eventKey);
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
    const struct = refs.filter((r) => r.family === "MARKET_STRUCTURE" && r.presence === "PRESENT");
    const ids = new Set<string>();
    for (const r of struct) {
      for (const m of r.measurements ?? []) ids.add(String(m.id));
    }
    for (const key of newestKeys) {
      expect(ids.has(`eventTime_${key}`) || ids.has(`confirmationTime_${key}`) || [...ids].some((id) => id.includes(key))).toBe(true);
    }
    // When newest and oldest sets differ, OD must not exclusively expose oldest-only keys.
    if (newestKeys.join("|") !== oldestKeys.join("|")) {
      const oldestOnly = oldestKeys.filter((k) => !newestKeys.includes(k));
      for (const key of oldestOnly) {
        expect(ids.has(`eventTime_${key}`)).toBe(false);
      }
    }
  });

  it("confirmationTime resolves via canonical graph when level swing is outside published swings", () => {
    const series = upTrendSeries(60);
    const live = assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    });
    expect(live.canonicalSwingGraph).toBeTruthy();
    const graphSwing = live.canonicalSwingGraph!.swings.find(
      (s) => s.status === "CONFIRMED" && typeof s.confirmedAtOpenTimeSec === "number",
    );
    expect(graphSwing).toBeTruthy();
    const CONFIRM_SEC = graphSwing!.confirmedAtOpenTimeSec!;
    const BREAK_SEC = CONFIRM_SEC + 7200;
    const eventKey = `BOS:BULLISH:${CONFIRM_SEC}:${BREAK_SEC}`;
    const forced: MifMarketStructureAssessment = {
      ...live,
      // Publish empty swings so only the graph can resolve confirmation.
      swings: [],
      events: [
        {
          eventId: `evt-${eventKey}`,
          eventKey,
          type: "BOS",
          direction: "BULLISH",
          status: "CONFIRMED",
          priceLevel: graphSwing!.price,
          priorLevelSwingId: graphSwing!.swingId,
          breakOpenTimeSec: BREAK_SEC,
          breakCandleIndex: 40,
          trendStateAtEvent: "BULLISH",
          levelSwingPivotIndex: graphSwing!.candleIndex,
          levelSwingConfirmedAtIndex: graphSwing!.confirmedAtIndex,
          causalRuleId: MIF_MARKET_STRUCTURE_CAUSAL_RULE_ID,
        },
      ],
      primaryRef: {
        refId: graphSwing!.swingId,
        refType: graphSwing!.kind === "HIGH" ? "SWING_HIGH" : "SWING_LOW",
        refSide: graphSwing!.kind === "HIGH" ? "BUY_SIDE" : "SELL_SIDE",
        price: graphSwing!.price,
        confirmed: true,
        openTimeSec: graphSwing!.openTimeSec,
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
    const m = new Map<string, unknown>();
    for (const r of refs.filter((x) => x.family === "MARKET_STRUCTURE")) {
      for (const x of r.measurements ?? []) m.set(x.id, x.value);
    }
    expect(m.get(`confirmationTime_${eventKey}`)).toBe(
      new Date(CONFIRM_SEC * 1000).toISOString(),
    );

    const ume = adaptMarketStructureToEvidence(forced, { includeStructureEvents: true });
    const evt = ume.find((i) => i.evidenceType === "STRUCTURE_EVENT");
    expect(evt).toBeTruthy();
    const conf = evt!.measurements.find((x) => x.id === "confirmationTime");
    expect(conf?.value).toBe(new Date(CONFIRM_SEC * 1000).toISOString());
  });
});
