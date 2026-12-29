/** Controlled fixtures for the Step 13.2 final bounded remediation. Not broker observations. */
import * as mif from "../../../../../ai/market-data/mt5-hfm/mif/index";
import { resolvePointInTimeFibCatalog } from "../../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog";
import { buildHfmUnifiedAiAnalysisInput } from "../../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input";
import { bind, iso, trendRows } from "./p13-decision-time-fixtures";
import { STEP } from "./p13-targeted-helpers";

export type A = any;
export const T = 1_704_067_200;
export const gate = (assessment: A) => ({ kind: "step1-data-integrity" as const, assessment });
export const strict = { requireAsOfApplicability: true, admissionMode: "strict" as const };
export const fam = (a: A, f = "BUYER_SELLER_PRESSURE"): A => a.confluence.families.find((x: A) => x.family === f);
export const measure = (item: A, id: string): A => item?.measurements?.find((m: A) => m.id === id)?.value ?? null;

export function dti(b: A, at: number, extra: A = {}): A {
  return mif.assessMifDeepTechnicalIntelligence({
    providerSymbol: "XAUUSD", primaryTimeframe: "H1", timeframeBundles: Array.isArray(b) ? b : [b],
    assessmentTimestamp: iso(at), evaluationScope: "LIVE", ...extra,
  });
}

export function goldBar(i: number, open: number, high: number, low: number, close: number, extra: A = {}, start = T): A {
  const o = start + i * 3600;
  const t = o + 3600;
  const r = (v: number) => Number(v.toFixed(2));
  return {
    ...mif.baseCanonicalCandle({
      providerSymbol: "XAUUSD", timeframe: "H1", openTimeSec: o, closeTimeSec: t,
      open: r(open), high: r(high), low: r(low), close: r(close), tickVolume: 100, realVolume: null,
      collapsedVolume: null, volumeType: "tick", spread: 2, candleState: "CLOSED", priceBasis: "bid", timebase: "UTC",
      timezoneOffsetSec: null, brokerTimestampSec: o, receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN",
      sourceDialect: "hfm.historical-bar", sourceProvenance: "controlled", sourceMode: "HISTORICAL", sourceDataQuality: "ok",
      validation: { status: "ok", errors: [], warnings: [] }, instrument: null,
    }),
    openTimeUtc: o, availableAtUtcSec: t, materialRevisionAvailableAtUtcSec: t, materialRevisionId: i + 1,
    revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN", materialRevisionSource: "SYSTEM_FIRST_SEEN",
    ...extra,
  };
}

export type Shape = "BUY" | "SELL" | "BUY_MILD" | "SELL_MILD" | "NEUTRAL";
/** 40 bars. BUY/SELL end on a displacement candle; *_MILD end on an ordinary directional candle. */
export function pressureRows(shape: Shape = "BUY", start = T): A[] {
  const s = shape.startsWith("SELL") ? -1 : 1;
  return Array.from({ length: 40 }, (_, i) => {
    const o = 2000 + s * Math.min(i, 38) * 0.05;
    const bar = (up: number, down: number, c: number) => s > 0
      ? goldBar(i, o, o + up, o - down, o + c, {}, start)
      : goldBar(i, o, o + down, o - up, o - c, {}, start);
    if (shape === "NEUTRAL") return goldBar(i, 2000, 2000.4, 1999.6, 2000, {}, start);
    if (i < 39) return bar(0.4, 0.4, 0.05);
    return shape.endsWith("MILD") ? bar(0.45, 0.1, 0.4) : bar(8, 0.2, 7.6);
  });
}

export function engines(rows: A[], at = rows[rows.length - 1].closeTimeSec + 60, over: A = {}) {
  const symbol = rows[0].providerSymbol;
  const tf = rows[0].timeframe;
  const args: A = { candles: rows, providerSymbol: symbol, timeframe: tf, assessmentTimestamp: iso(at), ...over };
  const quality = args.quality ?? gate(mif.assessMifDataIntegrity(args));
  const input = { ...args, quality };
  const a6: A = mif.assessMifPriceDisplacement({ ...input, ...strict });
  const a7With = (feed = "LIVE", quote = "LIVE"): A => mif.assessMifBuyerSellerPressure({
    ...input, ...strict, currentContext: mif.pressureCurrentContext(rows as never, feed, quote),
  });
  const a7 = a7With();
  const bundle: A = { timeframe: tf, tipCandleState: "CLOSED", ...bind(rows, symbol, tf), integrity: quality.assessment, buyerSellerPressure: a7 };
  const run = (o: A = {}, extra: A = {}) => dti({ ...bundle, ...o }, at, { providerSymbol: symbol, primaryTimeframe: tf, ...extra });
  return { rows, at, input, quality, a6, a7, a7With, bundle, run };
}

export function formingRows(rows: A[]): A[] {
  const last = rows[rows.length - 1];
  const o = last.closeTimeSec;
  return [...rows, {
    ...last, openTimeSec: o, openTimeUtc: o, brokerTimestampSec: o, closeTimeSec: o + 3600, candleState: "FORMING",
    open: last.close, close: last.close + 0.2, high: last.close + 0.3, low: last.close - 0.1,
    availableAt: iso(o + 30), receivedAt: iso(o + 30), availableAtUtcSec: o + 30, materialRevisionAvailableAtUtcSec: null,
  }];
}

export const authority = { authorityId: "fixture", authorityVersion: "1", isExpectedOpen: () => "unknown" as const, listExpectedOpensBetween: () => "unsupported" as const };
export function catalogSnapshot(): A {
  const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
  return {
    brokerServer: "fixture", catalogVersion: "fixture", ingestedAt: "2024-01-01T00:00:00.000Z", freshness: "COMPLETE",
    symbols: [{ symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions }],
  };
}
export function catalog(cutoff: number): A {
  const pit: A = resolvePointInTimeFibCatalog(catalogSnapshot(), "XAUUSD", cutoff, "fixture");
  if (!pit.ok) throw new Error(pit.reason);
  return pit;
}

type Bar = { open: number; high: number; low: number; close: number };
/** Phase 11 controlled XAUUSD fractal path. */
export function fractal(norms: number[], reactionNorm: number, bear = false): Bar[] {
  const px = (v: number) => Number((2400 + (v - 100)).toFixed(2));
  const pivots = norms.map(px);
  const idx = [10, 18, 26, 34, 42];
  const path = [{ i: 0, p: pivots[0]! + (bear ? -2.5 : 2.5) }, ...idx.map((i, k) => ({ i, p: pivots[k]! })), { i: 57, p: px(reactionNorm) }];
  const bars = Array.from({ length: 58 }, (_, i) => {
    let k = 0;
    while (k + 1 < path.length && path[k + 1]!.i < i) k++;
    const a = path[k]!, b = path[k + 1]!;
    const m = a.p + (b.p - a.p) * ((i - a.i) / (b.i - a.i));
    return { open: m, close: m, high: m + 0.5, low: m - 0.5 };
  });
  idx.forEach((i, k) => {
    const p = pivots[k]!, low = (k % 2 === 0) !== bear;
    bars[i] = low ? { open: p + 0.5, close: p + 0.5, high: p + 1, low: p } : { open: p - 0.5, close: p - 0.5, high: p, low: p - 1 };
    for (const j of [i - 2, i - 1, i + 1, i + 2]) {
      const c = bars[j]!;
      if (low) {
        c.low = Math.max(c.low, p + 0.01); c.close = Math.max(c.close, c.low); c.open = Math.max(c.open, c.low);
        if (c.high <= c.low) c.high = c.low + 0.5;
      } else {
        c.high = Math.min(c.high, p - 0.01); c.close = Math.min(c.close, c.high); c.open = Math.min(c.open, c.high);
        if (c.low >= c.high) c.low = c.high - 0.5;
      }
    }
  });
  return bars;
}
export const GARTLEY = () => fractal([100, 110, 103.82, 106.91, 102.14], 103.2);
export const GARTLEY_BEAR = () => fractal([110, 100, 106.18, 103.09, 107.86], 106.8, true);
export const SHARK = () => fractal([100, 110, 97, 120.4, 99.66], 101);
export const afterD = (price: number) => GARTLEY().map((b, i) => {
  if (i <= 42) return b;
  const p = i < 46 ? 2402.14 : price;
  return { open: p, close: p, high: p + 1, low: p };
});
export const WAVE = () => {
  const wave = [0, -10, -40, -12, 10, 40, 20, -10, -35, -5, 15, 50, 16, 0, -28, 0, 22, 54, 20, 1];
  return Array.from({ length: 48 }, (_, i) => {
    const close = 2000 + wave[i % 20]! * 0.4;
    return { open: close - 0.2, high: close + 1.4, low: close - 1.4, close };
  });
};

export function harmonicInputs(bars: Bar[], evaluation: "LIVE" | "HISTORICAL_AS_OF" = "LIVE") {
  const cutoff = T + bars.length * 3600 + 1;
  const pit = catalog(cutoff);
  const instrument = evaluation === "LIVE"
    ? mif.mifInstrumentFromHfmCatalog({ symbol: "XAUUSD", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, catalogVersion: "fixture" } as never)
    : pit.instrument;
  const candles = bars.map((b, i) => goldBar(i, b.open, b.high, b.low, b.close, { instrument }));
  const cat = evaluation === "LIVE" ? { server: "fixture", version: "fixture", knownAt: iso(T), historical: false } : pit.catalog;
  const openSchedule = { providerId: "HFM_MT5", providerSymbol: "XAUUSD", timeframe: "H1", sourceRecordId: "controlled", timeDomain: "BROKER_SERVER",
    coverageStartSec: T, coverageEndSec: cutoff - 1, knownAtUtcSec: T, expectedOpens: candles.map((c) => c.openTimeSec) };
  return { cutoff, at: iso(cutoff), instrument, candles, cat, openSchedule };
}

export function harmonicCase(bars: Bar[] = GARTLEY(), evaluation: "LIVE" | "HISTORICAL_AS_OF" = "LIVE") {
  const x = harmonicInputs(bars, evaluation);
  const base: A = { candles: x.candles, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: x.at };
  const quality = gate(mif.assessMifDataIntegrity({ ...base, expectedIntervalAuthority: authority }));
  const ms: A = mif.assessMifMarketStructure({ ...base, quality });
  const input: A = {
    ...base, quality, instrument: x.instrument, evaluation, graph: ms.canonicalSwingGraph, catalog: x.cat,
    openSchedule: x.openSchedule, expectedIntervalAuthority: authority,
    currentContext: evaluation === "LIVE" ? mif.pressureCurrentContext(x.candles as never, "LIVE", "LIVE") : undefined,
  };
  const h: A = mif.assessMifHarmonicPatterns(input);
  const b: A = { timeframe: "H1", tipCandleState: "CLOSED", ...bind(x.candles, "XAUUSD"), integrity: quality.assessment, marketStructure: ms };
  const run = (harmonic: A = h, over: A = {}, extra: A = {}) => dti({ ...b, harmonic, ...over }, x.cutoff, { evaluationScope: evaluation, ...extra });
  return { ...x, h, b, input, run };
}

export function pipeline(series: Record<string, A[]>, cutoff: number, opts: A = {}): A {
  const tfs = Object.keys(series);
  const hist = opts.historical === true;
  const symbol = series[tfs[0]!]![0].providerSymbol;
  return mif.runMifHfmOpportunityPipelineFromSeries({
    requestId: "p13-final", providerId: "HFM_MT5", providerSymbol: symbol, primaryTimeframe: tfs[0], timeframes: tfs,
    series: tfs.map((tf) => ({
      timeframe: tf, bars: [], candles: series[tf], freshness: hist ? "HISTORICAL" : opts.closed ? "MARKET_CLOSED" : "LIVE",
      ...(hist ? { revisionCutoffUtcSec: cutoff } : {
        pressureCurrentContext: mif.pressureCurrentContext(series[tf] as never, opts.closed ? "MARKET_CLOSED" : "LIVE", opts.closed ? "MARKET_CLOSED" : "LIVE"),
      }),
      ...(opts.schedule ? { openSchedule: opts.schedule[tf] } : {}),
    })),
    assessmentTimestamp: iso(cutoff), maxCandleAgeSec: null, ...(opts.extra ?? {}),
  } as never, { persist: false, includeDebugContext: true, skipRanking: true, skipProbability: true });
}

export function harmonicPipeline(bars: Bar[] = GARTLEY(), evaluation: "LIVE" | "HISTORICAL_AS_OF" = "LIVE", opts: A = {}): A {
  const x = harmonicInputs(bars, evaluation);
  return pipeline({ H1: opts.candles ?? x.candles }, opts.cutoff ?? x.cutoff, {
    historical: evaluation !== "LIVE", closed: opts.closed, schedule: { H1: x.openSchedule },
    extra: { instrument: x.instrument, fibCatalog: x.cat, expectedIntervalAuthority: authority },
  });
}

/** Trend fixture whose tail ends on an impulse (n % 10 in 4..6) or a pullback (n % 10 == 0). */
export function trend(tf: string, end: number, bull: boolean, n: number, symbol = "EURUSD"): A[] {
  return trendRows(tf, end, bull, n, symbol);
}

export function historyBars(rows: A[]): A[] {
  return rows.map((c) => ({
    time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close,
    tickVolume: 100, realVolume: null, spread: 2, validationStatus: "ok", provenance: "native",
    closed: true, candleState: "CLOSED", openTimeUtc: c.openTimeSec, brokerOpenTime: c.openTimeSec,
    brokerUtcOffsetSec: 0, timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: c.closeTimeSec, materialRevisionAvailableAtUtcSec: c.closeTimeSec,
    materialRevisionId: c.materialRevisionId, materialRevisionSource: "SYSTEM_FIRST_SEEN",
  }));
}
export function historyResult(input: A, rows: A[], freshness = "LIVE"): A {
  const bars = historyBars(rows);
  return {
    provider: "HFM_MT5", environment: "demo", symbol: input.symbol, timeframe: input.timeframe, available: bars.length > 0, bars,
    count: bars.length, requestedCount: input.limit, hasMore: false, source: "controlled", freshness,
    ageSec: 0, oldestTimestamp: bars[0]?.time ?? null, newestTimestamp: bars[bars.length - 1]?.time ?? null,
    completeness: "COMPLETE", errors: [], normalizationDiagnostics: null, brokerTime: null, gmtTime: null,
    retrievedAt: iso(bars[bars.length - 1]?.availableAtUtcSec ?? T), clockSource: null, clockSeq: null,
    placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
  };
}
export function quote(symbol: string, at: number, closed = false): A {
  return {
    provider: "HFM_MT5", symbol, status: closed ? "MARKET_CLOSED" : "LIVE",
    quoteFreshnessStatus: closed ? "MARKET_CLOSED" : "FRESH_TICK", marketSessionState: closed ? "MARKET_CLOSED" : "MARKET_OPEN",
    brokerClockFrozen: false, timestampNormalizationStatus: "NORMALIZED", quoteTimestampUtc: at,
  };
}

export function chartsContext(symbol: string, at: string): A {
  const end = Math.floor(Date.parse(at) / 1000 / 3600) * 3600;
  const historical = trendRows("H1", end, true, 40, symbol).map((c) => ({
    symbol, provider: "HFM_MT5", timeframe: "H1", timestamp: c.openTimeSec,
    open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null,
    volumeType: "tick", provenance: "native", isCurrent: false, sourceTimestamp: c.openTimeSec,
    normalizedAt: c.availableAt, availableAt: c.availableAt, openTimeUtc: c.openTimeSec,
    brokerUtcOffsetSec: 0, timestampNormalizationStatus: "NORMALIZED", timebase: "UTC",
  }));
  const timeframes: A = {};
  for (const tf of ["H4", "H1", "M30", "M15", "M5"]) {
    timeframes[tf] = tf === "H1"
      ? { timeframe: tf, symbol, candleCount: 40, historical, current: null, oldestTimestamp: historical[0]!.timestamp,
        newestTimestamp: end - STEP.H1!, freshness: "LIVE", connectionStatus: "CONNECTED", validationStatus: "ok",
        sourceProvenance: "HFM_MT5", errors: [], missing: false }
      : { timeframe: tf, symbol, candleCount: 0, historical: [], current: null, missing: true };
  }
  return {
    ok: true, state: "COMPLETED",
    job: { jobId: "final-job", provider: "HFM_MT5", symbolAtStart: symbol, selectedSymbolVersion: 1, chartTimeframeAtStart: "H1",
      analysisTimeframes: ["H1", "H4", "M30", "M15", "M5"], startedAt: at, completedAt: at, status: "COMPLETED",
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false },
    snapshot: {
      snapshotId: "final-snapshot", snapshotHash: "a".repeat(64), hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5", symbol, capturedAt: at, chartTimeframeAtStart: "H1", timeframes,
      dataQuality: { status: "VALID", approvedForAiReasoning: true, errors: [], warnings: [], policyNote: "controlled" },
      synchronization: { status: "OK", symbol, timeframesPresent: ["H1"], timeframesMissing: ["H4", "M30", "M15", "M5"],
        latestQuoteTimestamp: null, latestCandleByTf: { H1: end - 3600 }, warnings: [], errors: [] },
      quote: { symbol, freshness: "LIVE", marketSessionState: "OPEN", connectionStatus: "CONNECTED" },
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
    },
    timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
    diagnostics: [], chartImages: {}, placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
  };
}

/** Deliver one production pipeline result to every downstream consumer. */
export function consumers(result: A, extraItems: A[] = []): A {
  const d = result.deepTechnicalIntelligence;
  const ids = { analysisId: "final-snapshot", snapshotId: "final-snapshot", snapshotIdSourceVerified: true };
  const ume = mif.assembleEvidenceFromProduction({ result, ...ids, eligibility: result.eligibility ?? [], extraItems } as never);
  const typed = mif.adaptDeepTechnicalIntelligenceToEvidence(d, { analysisId: ids.analysisId, snapshotId: ids.snapshotId });
  const scenarios: A = mif.buildScenarioIntelligence({ pipeline: result, snapshotId: ids.snapshotId, snapshotHash: "a".repeat(64), snapshotIdSourceVerified: true } as never);
  const base = { symbol: result.providerSymbol, timeframe: "H1", generatedAt: d.assessmentTimestamp };
  const fusion = mif.fuseHfmDirectionalBias({ ...base, scenarioPackage: scenarios.package, evidencePackage: ume, pipeline: result } as never);
  const typedFusion = mif.fuseHfmDirectionalBias({ ...base, scenarioPackage: null, evidencePackage: { ...ume, items: [typed] } } as never);
  const charts = buildHfmUnifiedAiAnalysisInput({
    analysisId: "final-analysis", context: chartsContext(result.providerSymbol, d.assessmentTimestamp), imageRefs: [],
    orchestration: { snapshotId: ids.snapshotId, snapshotHash: "a".repeat(64), providerSymbol: result.providerSymbol,
      evidencePackage: ume, directionalFusion: fusion, warnings: [], limitations: [] } as never,
    scenarioPackage: scenarios.package,
  });
  const mifAi = mif.buildMifAiReasoningContext({ result });
  const ref = (id: string) => result.evidenceRefs.find((e: A) => e.evidenceId === id) ?? null;
  const item = (id: string) => ume.items.find((e: A) => e.evidenceId === id) ?? null;
  return { dti: d, ume, typed, scenarios, fusion, typedFusion, charts, mifAi, ref, item };
}

export function findAll(v: A, key: string, out: A[] = []): A[] {
  if (v && typeof v === "object") {
    if (!Array.isArray(v) && v[key]) out.push(v[key]);
    for (const c of Object.values(v)) findAll(c, key, out);
  }
  return out;
}
