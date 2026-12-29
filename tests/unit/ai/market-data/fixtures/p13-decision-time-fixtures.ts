/** Controlled fixtures for P13-F033 and pair reconciliation. Not broker observations. */
import {
  assessMifBuyerSellerPressure,
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  assessMifMomentum,
  baseCanonicalCandle,
  buildDtiSourceObservationAuthority,
  MIF_POLICY_HFM_CHART_PATTERNS,
  pressureCurrentContext,
  sourceObservationDigest,
  type MifCanonicalCandle,
} from "../../../../../ai/market-data/mt5-hfm/mif/index";
import type { HfmDeepTechnicalTimeframeBundle } from "../../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/types";
import { STEP, candles } from "./p13-targeted-helpers";

export type Row = Record<string, any>;
export const iso = (sec: number) => new Date(sec * 1000).toISOString();
export const clone = <T,>(v: T): T => structuredClone(v);

export function observed(c: Row, at: number, revision: number = c.materialRevisionId): Row {
  return {
    ...clone(c),
    receivedAt: iso(at),
    availableAt: iso(at),
    availableAtUtcSec: at,
    materialRevisionAvailableAtUtcSec: at,
    materialRevisionId: revision,
    availabilityStatus: "KNOWN",
    revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
    materialRevisionSource: "SYSTEM_FIRST_SEEN",
    historicalEvidenceClass: "SYSTEM_OBSERVED_REVISION",
  };
}

/** Independent oracle: latest of UTC close and collector availability over fixture rows. */
export function oracleUsable(rows: Row[]): number {
  return Math.max(...rows.map((c) => Math.max(c.openTimeUtc + STEP[c.timeframe]!, c.materialRevisionAvailableAtUtcSec)));
}

export function trendRows(tf: string, end: number, bull = true, n = 80, symbol = "EURUSD"): Row[] {
  return candles(n, bull, symbol, tf, end - n * STEP[tf]!).map((c, i) => observed({
    ...c, openTimeUtc: c.openTimeSec, closeTimeUtc: c.closeTimeSec,
    timestampNormalizationStatus: "NORMALIZED", brokerUtcOffsetSec: 0,
  }, c.closeTimeSec!, i + 1));
}

/** Same representation as the production adapter: series-domain times carry the broker offset. */
export function withBrokerOffset(rows: Row[], offset: number): Row[] {
  return rows.map((c) => ({
    ...clone(c),
    openTimeSec: c.openTimeUtc + offset,
    closeTimeSec: c.closeTimeUtc + offset,
    brokerTimestampSec: c.openTimeUtc + offset,
    brokerUtcOffsetSec: offset,
    timezoneOffsetSec: offset,
  }));
}

export function bind(rows: Row[], symbol = "EURUSD", tf = "H1") {
  return {
    sourceObservationDigest: sourceObservationDigest(rows),
    sourceObservationAuthority: buildDtiSourceObservationAuthority(rows as MifCanonicalCandle[], symbol, tf),
  };
}

export function engineBundle(
  rows: Row[],
  at: number,
  use: { structure?: boolean; momentum?: boolean; regime?: boolean } = { structure: true, momentum: true },
  symbol = "EURUSD",
  tf = "H1",
): HfmDeepTechnicalTimeframeBundle {
  const args = { candles: rows as MifCanonicalCandle[], providerSymbol: symbol, timeframe: tf, assessmentTimestamp: iso(at) };
  const quality = { kind: "step1-data-integrity" as const, assessment: assessMifDataIntegrity(args) };
  const marketStructure = use.structure ? assessMifMarketStructure({ ...args, quality }) : null;
  return {
    timeframe: tf,
    tipCandleState: "CLOSED",
    ...bind(rows, symbol, tf),
    integrity: quality.assessment,
    marketStructure,
    momentum: use.momentum
      ? assessMifMomentum({ ...args, quality, requireAsOfApplicability: true, admissionMode: "strict" })
      : null,
    regime: use.regime ? assessMifMarketRegime({ ...args, quality, marketStructure: marketStructure ?? undefined }) : null,
  };
}

/** Independent structure oracle from upstream confirmation references and fixture rows. */
export function oracleStructure(b: HfmDeepTechnicalTimeframeBundle, rows: Row[]): number {
  const at = (open: number) => rows.findIndex((c) => c.openTimeSec === open);
  const times: number[] = [];
  for (const s of b.marketStructure!.canonicalSwingGraph!.swings) {
    if (s.status !== "CONFIRMED") continue;
    times.push(oracleUsable(rows.slice(Math.max(0, at(s.openTimeSec) - 2), at(s.confirmedAtOpenTimeSec!) + 1)));
  }
  for (const e of b.marketStructure!.events) {
    if (e.status === "CONFIRMED") times.push(oracleUsable([rows[at(e.breakOpenTimeSec)]!]));
  }
  return Math.max(...times);
}

const T0 = 1_700_000_000;

function goldBar(i: number, open: number, high: number, low: number, close: number, extra: Row = {}): Row {
  const openTimeSec = T0 + i * 3600;
  const t = openTimeSec + 3600;
  return {
    ...baseCanonicalCandle({
      providerSymbol: "XAUUSD", timeframe: "H1", openTimeSec, closeTimeSec: t, open, high, low, close,
      tickVolume: 1, realVolume: null, collapsedVolume: null, volumeType: "tick", spread: null,
      candleState: "CLOSED", priceBasis: "bid", timebase: "UTC", timezoneOffsetSec: 0,
      brokerTimestampSec: openTimeSec, receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN",
      sourceDialect: "hfm.historical-bar", sourceProvenance: "test", sourceMode: "HISTORICAL",
      sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: null,
    }),
    openTimeUtc: openTimeSec,
    availableAtUtcSec: t,
    revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
    materialRevisionId: 1,
    ...extra,
  };
}

/** Phase 9 double-top control. The breakout observation arrives `delay` seconds after its close. */
export function chartFixture(delay = 0) {
  const shape: Array<[number, number, number?]> = [
    [102, 98], [103, 99], [101, 97], [104, 98], [103, 97.5],
    [110.1, 104], [108, 103], [107, 102], [105, 100],
    [106, 101], [107, 102], [110.2, 104], [108, 103], [107, 102],
    [101, 95, 96], [100, 94, 95],
  ];
  const rows = shape.map(([h, l, c], i) => goldBar(i, (h + l) / 2, h, l, c ?? (h + l) / 2));
  if (delay) {
    const t = rows[14]!.closeTimeSec + delay;
    rows[14] = { ...rows[14], availableAtUtcSec: t, availableAt: iso(t), receivedAt: iso(t) };
  }
  const series = rows as MifCanonicalCandle[];
  const args = { candles: series, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: "2030-01-01T00:00:00.000Z" };
  const quality = { kind: "step1-data-integrity" as const, assessment: { ...assessMifDataIntegrity(args), status: "VALID" as const } };
  const marketStructure = assessMifMarketStructure({ ...args, quality });
  const chartPatterns = assessMifChartPatterns({
    ...args, quality, marketStructure, requireCanonicalGraph: true, admissionMode: "strict", requireAsOfApplicability: true,
    policy: {
      ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3, peakEqualityTolRel: 0.01, peakEqualityTolAtrMult: 2,
      minRetraceOfSpan: 0.03, minHeadProminenceRel: 0.01, minHeadProminenceAtrMult: 0.1,
      shoulderSymmetryTolRel: 0.02, shoulderSymmetryTolAtrMult: 2, maxNecklineSlopeAtrPerBar: 50,
      triangleFlatSlopeAtrMult: 0.5, triangleMaxResidualAtr: 2,
    },
  });
  const bundle: HfmDeepTechnicalTimeframeBundle = {
    timeframe: "H1", tipCandleState: "CLOSED", ...bind(rows, "XAUUSD"),
    integrity: quality.assessment, marketStructure, chartPatterns,
  };
  return { rows, bundle, at: args.assessmentTimestamp };
}

/** Phase 7 pressure control. */
export function pressureFixture(side: "BUY" | "SELL" = "BUY", delay = 0) {
  const rows: Row[] = [];
  for (let i = 0; i < 40; i++) {
    const tip = i === 39;
    const o = side === "BUY" ? 2000 + Math.min(i, 38) * 0.05 : 2100 - Math.min(i, 38) * 0.05;
    const [h, l, c] = !tip ? [o + 0.4, o - 0.4, side === "BUY" ? o + 0.05 : o - 0.05]
      : side === "BUY" ? [o + 8, o - 0.2, o + 7.6] : [o + 0.2, o - 8, o - 7.6];
    const bar = goldBar(i, o, h!, l!, c!, { tickVolume: tip ? 120 : 80, spread: 2, timestampNormalizationStatus: "NORMALIZED", brokerUtcOffsetSec: 0 });
    const t = bar.closeTimeSec + (tip ? delay : 0);
    rows.push({ ...bar, availableAtUtcSec: t, availableAt: iso(t), receivedAt: iso(t) });
  }
  const series = rows as MifCanonicalCandle[];
  const atSec = rows[39]!.closeTimeSec + 60;
  const args = { candles: series, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: iso(atSec) };
  const quality = { kind: "step1-data-integrity" as const, assessment: assessMifDataIntegrity(args) };
  const run = (feed: string, quote: string) => assessMifBuyerSellerPressure({
    ...args, quality, requireAsOfApplicability: true, admissionMode: "strict",
    currentContext: pressureCurrentContext(series, feed, quote),
  });
  const bundle: HfmDeepTechnicalTimeframeBundle = {
    timeframe: "H1", tipCandleState: "CLOSED", ...bind(rows, "XAUUSD"),
    integrity: quality.assessment, buyerSellerPressure: run("LIVE", "LIVE"),
  };
  return { rows, args, quality, bundle, atSec, closed: () => run("HISTORICAL", "MARKET_CLOSED") };
}
