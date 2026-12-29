/**
 * P13-F033 — decision-wide evidence usable time.
 * Expected timestamps come from fixture observation rows or archived constants,
 * never from the DTI field under test.
 */
import { adaptDeepTechnicalIntelligenceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  assessMifDeepTechnicalIntelligence,
  assessMifMomentum,
  assessMifPriceDisplacement,
  deepTechnicalReuseDecision,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline";
import { resolvePointInTimeFibCatalog, type HfmPointInTimeCatalogSnapshot } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog";
import { projectDeepTechnicalTime } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/support-projection";
import type { HfmDeepTechnicalTimeframeBundle as B } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/types";
import { STEP, csv, mtf, save } from "./fixtures/p13-targeted-helpers";
import {
  bind, chartFixture, clone, engineBundle, iso, observed, oracleStructure, oracleUsable,
  pressureFixture, trendRows, withBrokerOffset, type Row,
} from "./fixtures/p13-decision-time-fixtures";
import { buildFixturePair, type FixtureDetection } from "./fixtures/unified-authority-fixture";

vi.mock("../../../../ai/market-data/mt5-hfm/agent-client.js", () => ({
  callMt5HfmAgent: async () => { throw new Error("External agent access is disabled"); },
  ensureMt5HfmAgentToken: async () => { throw new Error("External agent access is disabled"); },
  rotateMt5HfmAgentToken: async () => { throw new Error("External agent access is disabled"); },
  resetMt5HfmAgentClientForTests: () => {},
}));
vi.mock("../../../../ai/market-data/mt5-hfm/catalog-service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../ai/market-data/mt5-hfm/catalog-service.js")>();
  return { ...actual, getHfmCatalogService: () => { throw new Error("Current catalog access is disabled"); } };
});

type Data = Record<string, Row[]>;
type Pair = [string, string];
type A = any;

const SYMBOL = "EURUSD";
const END = Date.parse("2024-02-01T00:00:00.000Z") / 1000;
const N = 80;
const FUTURE = 30;
const round = (v: number) => Math.round(v * 100000) / 100000;
const records: A[] = [];

function startOf(tf: string): number {
  return END - N * STEP[tf]!;
}

function append(prefix: Row[], count: number, bull: boolean): Row[] {
  const out = clone(prefix);
  for (let j = 0; j < count; j++) {
    const prev = out[out.length - 1]!;
    const step = STEP[prev.timeframe]!;
    const open = prev.close;
    const move = (bull ? 1 : -1) * (j % 10 < 6 ? 0.0012 : -0.0003);
    const close = round(open + move);
    const openTimeSec = prev.openTimeSec + step;
    const closeTimeSec = openTimeSec + step;
    out.push(observed({
      ...clone(prev),
      openTimeSec,
      closeTimeSec,
      openTimeUtc: openTimeSec,
      closeTimeUtc: closeTimeSec,
      brokerTimestampSec: openTimeSec,
      open,
      close,
      high: round(Math.max(open, close) + 0.0001),
      low: round(Math.min(open, close) - 0.0001),
    }, closeTimeSec, out.length + 1));
  }
  return out;
}

function laterOf([, higher]: Pair): number {
  return END + FUTURE * STEP[higher]! + 300;
}

function catalogSnapshot(): HfmPointInTimeCatalogSnapshot {
  const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [
    String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 },
  ]));
  return {
    brokerServer: "fixture",
    catalogVersion: "historical-fixture",
    ingestedAt: "2024-01-01T00:00:00.000Z",
    freshness: "COMPLETE",
    symbols: [{
      symbol: SYMBOL, provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
      catalogVersion: "historical-fixture", description: SYMBOL, digits: 5, point: 0.00001, tickSize: 0.00001, sessions,
    }],
  };
}


function prefixSeries(tf: string, bull = true): Row[] {
  return trendRows(tf, END, bull, N);
}

function schedule(tf: string, offset = 0) {
  const step = STEP[tf]!;
  const start = startOf(tf);
  const count = N + FUTURE * (14400 / step) + 2;
  const expectedOpens = Array.from({ length: count }, (_, i) => start + i * step + offset);
  return {
    providerId: "HFM_MT5" as const, providerSymbol: SYMBOL, timeframe: tf,
    sourceRecordId: `controlled-calendar-${tf}`, timeDomain: "BROKER_SERVER" as const,
    coverageStartSec: expectedOpens[0]!, coverageEndSec: expectedOpens[expectedOpens.length - 1]! + step,
    knownAtUtcSec: Date.parse("2024-01-01T00:00:00.000Z") / 1000, expectedOpens,
  };
}

const runs = new Map<string, A>();
function pipeline(data: Data, cutoff: number, offset = 0): A {
  const key = JSON.stringify([data, cutoff, offset]);
  if (runs.has(key)) return runs.get(key);
  const timeframes = Object.keys(data);
  const pit = resolvePointInTimeFibCatalog(catalogSnapshot(), SYMBOL, cutoff, "fixture");
  if (!pit.ok) throw new Error(`Fixture catalog rejected: ${pit.reason}`);
  const result = runMifHfmOpportunityPipelineFromSeries({
    providerId: "HFM_MT5", providerSymbol: SYMBOL, primaryTimeframe: timeframes[0], timeframes,
    series: timeframes.map((tf) => ({
      timeframe: tf, bars: [], candles: clone(data[tf]!), freshness: "HISTORICAL",
      openSchedule: schedule(tf, offset), revisionCutoffUtcSec: cutoff,
    })),
    assessmentTimestamp: iso(cutoff), instrument: pit.instrument, fibCatalog: pit.catalog,
    expectedIntervalAuthority: pit.session, maxCandleAgeSec: null,
  } as never, { persist: false, includeDebugContext: true, skipRanking: true, skipProbability: true }) as A;
  expect(result.placesOrders).toBe(false);
  expect(result.deepTechnicalIntelligence, JSON.stringify(result.errors)).toBeTruthy();
  runs.set(key, result);
  return result;
}
const hist = (data: Data, cutoff: number, offset = 0): A => pipeline(data, cutoff, offset).deepTechnicalIntelligence;

function opposing([lower, higher]: Pair) {
  const arrival = laterOf([lower, higher]);
  const data = {
    [lower]: prefixSeries(lower, true),
    [higher]: append(prefixSeries(higher, true), FUTURE, false).map((c, i) => (i < N ? c : observed(c, arrival))),
  };
  return { data, arrival };
}

const assess = (bundles: B[], relationships: A = null, extra: Row = {}): A => assessMifDeepTechnicalIntelligence({
  providerSymbol: SYMBOL, primaryTimeframe: "H1", timeframeBundles: bundles,
  mtfRelationships: relationships, assessmentTimestamp: iso(END + 600), evaluationScope: "LIVE", ...extra,
} as never);
const fam = (a: A, f: string) => a.confluence.families.find((x: A) => x.family === f);
const dep = (a: A, f: string, tf = "H1") => (a.decisionTimeDependencies ?? []).find((d: A) => d.family === f && d.timeframe === tf);

function check(id: number | string, name: string, expected: number | null, a: A, extra: Row = {}) {
  records.push({
    case: id, name, expected, actual: a.latestRequiredUsableTimeSec ?? null,
    authority: a.decisionTimeAuthority ?? null,
    primaryStructureUsableTimeSec: a.primaryStructureUsableTimeSec ?? null,
    latestContributingDirectionalEvidenceTimeSec: a.latestContributingDirectionalEvidenceTimeSec ?? null,
    direction: a.analyticalDirection, agreement: a.agreementState, mtf: a.mtf.alignment,
    weight: a.confluence.coverage?.countedIndependentWeight ?? null,
    withholdingReasons: a.withholdingReasons, assessmentId: a.assessmentId,
    limitations: a.decisionTimeLimitations ?? [], qualifications: a.decisionTimeQualifications ?? [],
    dependencies: a.decisionTimeDependencies ?? [], ...extra,
  });
  expect(a.latestRequiredUsableTimeSec, name).toBe(expected);
  expect(a.decisionUsableTimeSec, name).toBe(expected);
  if (expected != null) expect(a.decisionTimeAuthority, name).toBe("KNOWN");
}

afterAll(() => {
  save("p13-f033-decision-time.json", { finding: "P13-F033", evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records });
  save("p13-f033-decision-time.csv", csv(records.map(({ dependencies, ...r }) => ({
    ...r, dependencies: dependencies.map((d: A) => `${d.family}@${d.timeframe}:${d.role}:${d.usableTimeSec}:${d.reason}`).join("|"),
  }))));
});

const late = (rows: Row[], at: number, i = rows.length - 1, rev?: number) =>
  rows.map((c, k) => (k === i ? observed(c, at, rev ?? c.materialRevisionId) : c));
const steer = (b: B, direction: string): B => ({ ...b, momentum: { ...b.momentum!, direction } as never });
const withChart = (b: B, detections: FixtureDetection[], at = END + 600): B => ({
  ...b,
  chartPatterns: buildFixturePair({
    evaluation: "LIVE", cutoffIso: iso(at), symbol: SYMBOL, detections,
    graphIdentity: b.marketStructure!.canonicalSwingGraph!.graphIdentity,
    patternQualityInput: b.integrity!.inputIdentity,
  }).pattern,
});
const market = (at: number, over: Row = {}) => ({
  providerId: "HFM_MT5", providerSymbol: SYMBOL, quoteStatus: "LIVE", quoteFreshnessStatus: "FRESH_TICK",
  marketSessionState: "MARKET_OPEN", brokerClockFrozen: false, quoteTimestampUtc: at, feedFreshness: "LIVE", ...over,
});

const ARCHIVED = [
  { id: 1, pair: ["H1", "H4"] as Pair, after: false, cutoff: 1707177899, original: 1706738400, expected: 1706745600, mtf: "FULL_BULLISH_ALIGNMENT", weight: 0.52 },
  { id: 2, pair: ["H1", "H4"] as Pair, after: true, cutoff: 1707177900, original: 1706738400, expected: 1707177900, mtf: "MIXED_TIMEFRAME_EVIDENCE", weight: 0.32 },
  { id: 3, pair: ["M15", "H1"] as Pair, after: false, cutoff: 1706853899, original: 1706743800, expected: 1706745600, mtf: "PARTIAL_BULLISH_ALIGNMENT", weight: 0.52 },
  { id: 4, pair: ["M15", "H1"] as Pair, after: true, cutoff: 1706853900, original: 1706743800, expected: 1706853900, mtf: "MIXED_TIMEFRAME_EVIDENCE", weight: 0.32 },
];

describe("P13-F033 decision-wide usable time", () => {
  it.each(ARCHIVED)("$id archived $pair opposing after=$after", (c) => {
    const { data, arrival } = opposing(c.pair);
    expect(c.cutoff).toBe(c.after ? arrival : arrival - 1);
    const r = pipeline(data, c.cutoff);
    const a = r.deepTechnicalIntelligence;
    const ctx = r._debugContext.mtfRelationships.contexts.find((x: A) => x.timeframe === c.pair[1]);
    check(c.id, `${c.pair.join("-")}/opposing/${c.after ? "after" : "before"}-arrival`, c.expected, a, {
      cutoff: c.cutoff, originalPublished: c.original,
      secondaryContext: { direction: ctx.direction, evidenceKind: ctx.evidenceKind, sourceRefs: ctx.sourceRefs },
    });
    expect(a.primaryStructureUsableTimeSec).toBe(c.original);
    expect(a.mtf.alignment).toBe(c.mtf);
    expect(a.confluence.coverage.countedIndependentWeight).toBeCloseTo(c.weight, 12);
    expect(a.analyticalDirection).toBe("BULLISH");
    const d = dep(a, "MTF_ALIGNMENT", c.pair[1]);
    expect(ctx.evidenceKind).toBe("OBSERVED");
    expect(d.sourceEngine).toBe("market-regime");
    expect(d.sourceAssessmentId).toBe(ctx.sourceRefs.regimeAssessmentId);
    expect(d.usableTimeSec).toBe(c.expected);
    expect(d.role).toBe(c.after ? "MTF_BAND" : "COUNTED_VOTE");
    expect(a.latestContributingDirectionalEvidenceTimeSec).toBe(END);
    expect(a.decisionTimeDependencies.some((x: A) => /fibonacci|harmonic/.test(x.sourceEngine))).toBe(false);
  }, 120_000);

  it("5 primary structure earlier than momentum", () => {
    const rows = trendRows("H1", END);
    const b = engineBundle(rows, END + 600);
    const s = oracleStructure(b, rows);
    expect(s).toBeLessThan(END);
    const a = assess([b]);
    check(5, "structure-before-momentum", END, a, { structure: s });
    expect(fam(a, "MOMENTUM").counted).toBe(true);
    expect(dep(a, "MARKET_STRUCTURE").usableTimeSec).toBe(s);
    expect(dep(a, "MOMENTUM")).toMatchObject({
      usableTimeSec: END, requiredCloseTimeSec: END, materialRevisionIds: ["80"],
      providerId: "HFM_MT5", providerSymbol: SYMBOL, evaluationScope: "LIVE",
      qualityInputIdentity: b.integrity!.inputIdentity,
    });
  });

  it("6 primary structure earlier than MTF", () => {
    const rows = trendRows("H1", END - 14400);
    const p = engineBundle(rows, END + 600, { structure: true });
    const h = engineBundle(trendRows("H4", END), END + 600, { structure: true, regime: true }, SYMBOL, "H4");
    const a = assess([p, h], mtf("UP", "UP", "UNKNOWN"));
    check(6, "structure-before-mtf", END, a);
    expect(fam(a, "MTF_ALIGNMENT").counted).toBe(true);
    expect(dep(a, "MTF_ALIGNMENT", "H4").usableTimeSec).toBe(END);
    expect(dep(a, "MARKET_STRUCTURE").usableTimeSec).toBe(oracleStructure(p, rows));
  });

  it("7 qualifying chart confirmation later than structure", () => {
    const f = chartFixture(7200);
    const det = f.bundle.chartPatterns!.detections.find((d) => d.patternType === "DOUBLE_TOP" && d.lifecycle === "CONFIRMED")!;
    expect(det).toBeTruthy();
    const expected = f.rows[14]!.closeTimeSec + 7200;
    const s = oracleStructure(f.bundle, f.rows.map((c) => ({ ...c, materialRevisionAvailableAtUtcSec: c.availableAtUtcSec })));
    // The real breakout bar is also a structural break, so both share its availability.
    expect(s).toBe(expected);
    const a = assess([f.bundle], null, { providerSymbol: "XAUUSD", assessmentTimestamp: f.at });
    check("7b", "chart-confirmation-engine", expected, a, { structure: s });
    expect(fam(a, "PATTERNS_FIB_HARMONIC")).toMatchObject({ counted: true, direction: "BEARISH" });
    expect(dep(a, "PATTERNS_FIB_HARMONIC").usableTimeSec).toBe(expected);

    // A later non-voting detection does not move the decision; a retired confirmation does.
    const rows = trendRows("H1", END - 7200);
    const b = engineBundle(rows, END + 600, { structure: true });
    const forming = assess([withChart(b, [{ id: "v", usableUtc: END }, { id: "f", lifecycle: "FORMING", usableUtc: END + 300 }])]);
    check(7, "chart-confirmation-after-structure", END, forming, { structure: oracleStructure(b, rows) });
    expect(oracleStructure(b, rows)).toBeLessThan(END);
    expect(fam(forming, "PATTERNS_FIB_HARMONIC").counted).toBe(true);
    expect(dep(forming, "MARKET_STRUCTURE").usableTimeSec).toBe(oracleStructure(b, rows));
    const retired = assess([withChart(b, [{ id: "x", lifecycle: "FAILED", confirmationMet: true, usableUtc: END + 300 }])]);
    expect(dep(retired, "PATTERNS_FIB_HARMONIC").role).toBe("MATERIAL_EXCLUSION");
    expect(retired.decisionUsableTimeSec).toBe(END + 300);
  });

  it("8 later pressure availability", () => {
    const f = pressureFixture("BUY", 30);
    const expected = f.rows[39]!.closeTimeSec + 30;
    const opts = { providerSymbol: "XAUUSD", assessmentTimestamp: f.args.assessmentTimestamp };
    const a = assess([f.bundle], null, opts);
    check(8, "pressure-availability", expected, a);
    expect(fam(a, "BUYER_SELLER_PRESSURE").counted).toBe(true);
    expect(dep(a, "BUYER_SELLER_PRESSURE").requiredCloseTimeSec).toBe(f.rows[39]!.closeTimeSec);
    const detached = assess([{ ...f.bundle, sourceObservationAuthority: null }], null, opts);
    expect(detached.decisionUsableTimeSec).toBe(expected);
    const priceDisplacement = assessMifPriceDisplacement({ ...f.args, quality: f.quality, requireAsOfApplicability: true, admissionMode: "strict" });
    const g = assess([{ ...f.bundle, priceDisplacement }], null, opts);
    // P13-F035: displacement presence no longer excludes pressure.
    check("8b", "pressure-counted-beside-displacement", expected, g);
    expect(dep(g, "BUYER_SELLER_PRESSURE")).toMatchObject({
      reason: "COUNTED_PRESSURE_VOTE", sourceAssessmentId: f.bundle.buyerSellerPressure!.assessmentId,
    });
    const momentum = { ...assessMifMomentum({ ...f.args, quality: f.quality, requireAsOfApplicability: true, admissionMode: "strict" }), assessmentId: priceDisplacement.assessmentId };
    const dup = assess([{ ...f.bundle, priceDisplacement, momentum }], null, opts);
    check("8c", "pressure-deduplicated", expected, dup);
    expect(dep(dup, "BUYER_SELLER_PRESSURE")).toMatchObject({
      role: "MATERIAL_EXCLUSION", exclusionReason: "counted_candle_body_duplicate",
      sourceAssessmentId: f.bundle.buyerSellerPressure!.assessmentId,
    });
  });

  it("9 revised secondary timeframe observation", () => {
    const base = { H1: prefixSeries("H1"), H4: prefixSeries("H4") };
    const at = END + 120;
    const c = base.H4[35]!;
    const close = round(c.close - 0.006);
    const revised = { ...base, H4: base.H4.map((x, i) => (i === 35 ? observed({ ...c, close, low: round(Math.min(c.low, close) - 0.0005) }, at, 1036) : x)) };
    check("9a", "secondary-revision-before", END, hist(base, at - 1));
    const a = hist(revised, at);
    check(9, "secondary-revision-after", at, a);
    expect(dep(a, "MTF_ALIGNMENT", "H4").materialRevisionIds).toContain("1036");
    expect(dep(a, "MOMENTUM").usableTimeSec).toBe(END);
  }, 120_000);

  it("10 same OHLC with a changed material revision", () => {
    const base = { H1: prefixSeries("H1"), H4: prefixSeries("H4") };
    const changed = { ...base, H1: late(base.H1, END, N - 1, 9001) };
    const a = hist(base, END + 300);
    const b = hist(changed, END + 300);
    check(10, "same-ohlc-new-revision", END, b, { originalId: a.assessmentId });
    expect(b.decisionIdentity).not.toBe(a.decisionIdentity);
    expect(b.confluence.coverage).toEqual(a.confluence.coverage);
    expect(dep(b, "MOMENTUM").materialRevisionIds).toEqual(["9001"]);
    // Revision identity alone changes identity even without a bundle-level digest difference elsewhere.
    const rows = trendRows("H1", END);
    const x = engineBundle(rows, END + 600);
    const y = clone(x);
    y.sourceObservationAuthority!.observations[79]!.revisionId = "9001";
    expect(assess([y]).decisionIdentity).not.toBe(assess([x]).decisionIdentity);
  }, 120_000);

  it("11 late required availability", () => {
    const data = { H1: late(prefixSeries("H1"), END + 180), H4: prefixSeries("H4") };
    check("11a", "late-availability-before", END, hist(data, END + 179));
    const a = hist(data, END + 180);
    check(11, "late-availability-after", END + 180, a);
    expect(dep(a, "MOMENTUM")).toMatchObject({ requiredCloseTimeSec: END, observationAvailableTimeSec: END + 180 });
  }, 120_000);

  it("12 future confirmation", () => {
    const b = engineBundle(trendRows("H1", END - 3600), END + 600, { structure: true });
    const withFuture = withChart(b, [{ id: "future", usableUtc: END + 60 }]);
    const a = assess([withFuture], null, { evaluationScope: "HISTORICAL_AS_OF", assessmentTimestamp: iso(END) });
    check(12, "future-confirmation", null, a);
    expect(a.decisionTimeAuthority).toBe("UNKNOWN_REQUIRED_AUTHORITY");
    expect(a.decisionTimeLimitations).toContain("DECISION_USABLE_TIME_AFTER_HISTORICAL_CUTOFF");
    const ok = assess([withFuture], null, { evaluationScope: "HISTORICAL_AS_OF", assessmentTimestamp: iso(END + 60) });
    expect(ok.decisionUsableTimeSec).toBe(END + 60);
  });

  it("13 later opposing evidence removing an earlier vote", () => {
    const { data, arrival } = opposing(["H1", "H4"]);
    const before = hist(data, arrival - 1);
    const after = hist(data, arrival);
    check(13, "opposition-removes-vote", arrival, after, { before: before.latestRequiredUsableTimeSec });
    expect(fam(before, "MTF_ALIGNMENT").counted).toBe(true);
    expect(fam(after, "MTF_ALIGNMENT").counted).toBe(false);
    expect(dep(after, "MTF_ALIGNMENT", "H4")).toMatchObject({
      reason: "MTF_SECONDARY_BAND_WITHHELD_VOTE", usableTimeSec: arrival, exclusionReason: "non_directional_UNKNOWN",
    });
  }, 120_000);

  it("14 later evidence changing coverage without changing direction", () => {
    const p = engineBundle(trendRows("H1", END - 3600), END + 600);
    const before = assess([p]);
    const h = engineBundle(trendRows("H4", END), END + 600, { structure: true }, SYMBOL, "H4");
    const after = assess([p, h], mtf("UP", "UP", "UNKNOWN"));
    check(14, "coverage-change", END, after, { before: before.latestRequiredUsableTimeSec });
    expect(before.decisionUsableTimeSec).toBe(END - 3600);
    expect(after.analyticalDirection).toBe(before.analyticalDirection);
    expect(after.confluence.coverage.configuredCoverage).toBeGreaterThan(before.confluence.coverage.configuredCoverage);
  });

  it("15 later evidence changing agreement", () => {
    const rows = late(trendRows("H1", END), END + 90);
    const before = assess([engineBundle(rows, END + 600, { structure: true })]);
    const after = assess([engineBundle(rows, END + 600)]);
    check(15, "agreement-change", END + 90, after, { beforeAgreement: before.agreementState });
    expect(before.agreementState).toBe("SINGLE_SOURCE");
    expect(after.agreementState).toBe("AGREEMENT");
    expect(before.decisionUsableTimeSec).toBeLessThan(END + 90);
  });

  it("16 later evidence changing a withholding reason", () => {
    const rows = late(trendRows("H1", END), END + 90);
    const before = assess([engineBundle(rows, END + 600, { structure: true })]);
    const after = assess([steer(engineBundle(rows, END + 600), "DOWN")]);
    check(16, "withholding-change", END + 90, after, { beforeReasons: before.withholdingReasons });
    expect(before.withholdingReasons).toEqual(["SINGLE_INDEPENDENT_SOURCE"]);
    expect(after.withholdingReasons).toContain("OPPOSING_COUNTED_EVIDENCE");
    const neutral = assess([steer(engineBundle(rows, END + 600), "FLAT")]);
    expect(dep(neutral, "MOMENTUM").role).toBe("APPLICABILITY");
    expect(neutral.decisionUsableTimeSec).toBe(END + 90);
  });

  it("17 missing structure with independently applicable evidence", () => {
    const a = assess([engineBundle(trendRows("H1", END), END + 600, { momentum: true })]);
    check(17, "missing-structure", END, a);
    expect(fam(a, "MOMENTUM").counted).toBe(true);
    expect(a.primaryStructureUsableTimeSec).toBeNull();
    expect(a.decisionTimeDependencies.map((d: A) => d.family)).toEqual(["MOMENTUM"]);
    const r = engineBundle(trendRows("H1", END), END + 600, { structure: true, regime: true });
    const regimeOnly = assess([{ ...r, marketStructure: null }]);
    expect(dep(regimeOnly, "REGIME_TREND").usableTimeSec).toBe(END);
  });

  it("18 missing required usable time", () => {
    const b = engineBundle(trendRows("H1", END), END + 600);
    const a = assess([{ ...b, momentum: { ...b.momentum!, sourceTipOpenTimeSec: null } }]);
    check(18, "missing-usable-time", null, a);
    expect(a.decisionTimeAuthority).toBe("UNKNOWN_REQUIRED_AUTHORITY");
    expect(a.decisionTimeLimitations).toContain("UNKNOWN_REQUIRED_AUTHORITY:MOMENTUM:H1:SOURCE_TIP_NOT_IN_OBSERVED_SERIES");
    expect(a.latestContributingDirectionalEvidenceTimeSec).toBeNull();
    const detached = assess([{ ...b, sourceObservationAuthority: null }]);
    expect(dep(detached, "MOMENTUM").timeBasis).toBe("SERIES_OBSERVATION_AUTHORITY_ABSENT");
    expect(detached.decisionUsableTimeSec).toBeNull();
    const none = assess([{ timeframe: "H1" }]);
    expect(none.decisionTimeAuthority).toBe("NO_APPLICABLE_USABLE_TIME");
  });

  it("19 unknown historical authority", () => {
    const rows = trendRows("H1", END);
    const b = engineBundle(rows, END + 600, { structure: true });
    const blind = rows.map((c, i) => (i === 10 ? { ...c, availableAt: null, availableAtUtcSec: null, materialRevisionAvailableAtUtcSec: null, availabilityStatus: "UNKNOWN" } : c));
    const m = engineBundle(rows, END + 600);
    const a = assess([{ ...m, ...bind(blind) }], null, { evaluationScope: "HISTORICAL_AS_OF" });
    check(19, "unknown-historical-authority", null, a);
    expect(a.decisionTimeAuthority).toBe("UNKNOWN_REQUIRED_AUTHORITY");
    expect(dep(a, "MOMENTUM").timeBasis).toBe("OBSERVATION_AVAILABILITY_UNAVAILABLE");
    const fallback = rows.map((c) => ({ ...c, revisionAvailabilityAuthority: "COMPARABLE_UTC_CLOSE_FALLBACK" }));
    const q = assess([{ ...b, ...bind(fallback) }], null, { evaluationScope: "HISTORICAL_AS_OF" });
    expect(q.decisionTimeQualifications).toContain("HISTORICAL_RETROSPECTIVE_CLOSE_FALLBACK_NOT_POINT_IN_TIME");
  });

  it("20 conflicting source identity", () => {
    const b = engineBundle(trendRows("H1", END), END + 600);
    const foreign = assess([b], null, { providerSymbol: "GBPUSD" });
    check(20, "conflicting-source", null, foreign);
    expect(foreign.status).toBe("BLOCKED");
    expect(projectDeepTechnicalTime(foreign).usableTimeStatus).toBe("UNSUPPORTED_REFERENCE");
    const swapped = assess([{ ...b, sourceObservationAuthority: { ...b.sourceObservationAuthority!, providerSymbol: "GBPUSD" } }]);
    expect(swapped.decisionUsableTimeSec).toBeNull();
    expect(dep(swapped, "MARKET_STRUCTURE").timeBasis).toBe("OBSERVATION_AUTHORITY_BINDING_MISMATCH");
    const r = engineBundle(trendRows("H1", END), END + 600, { structure: true, regime: true });
    const m = mtf("UP", "UP", "UNKNOWN");
    m.contexts = [{ timeframe: "H1", band: "INTERMEDIATE", available: true, direction: "UP", sourceRefs: { regimeInputIdentity: "other" } }];
    expect(dep(assess([r], m), "MTF_ALIGNMENT").timeBasis).toBe("MTF_SOURCE_IDENTITY_MISMATCH");
  });

  it("21 non-contributing context with later timestamps", () => {
    const rows = trendRows("H1", END);
    const b = engineBundle(rows, END + 600, { structure: true });
    const s = oracleStructure(b, rows);
    const fibonacci = { assessmentId: "fib:later", status: "VALID", evidence: { anchors: [{ usableUtc: END + 500 }] } } as never;
    const unrelated = engineBundle(late(trendRows("H4", END), END + 400), END + 600, { structure: true }, SYMBOL, "H4");
    const a = assess([{ ...b, fibonacci }, unrelated]);
    check(21, "non-contributing-context", s, a);
    expect(a.decisionTimeDependencies).toHaveLength(1);
  });

  it("22 stable historical cutoff replay", () => {
    const { data, arrival } = opposing(["H1", "H4"]);
    const first = hist(data, arrival - 1);
    hist(data, arrival);
    const prefix = hist({ H1: prefixSeries("H1"), H4: prefixSeries("H4") }, arrival - 1);
    check(22, "historical-replay", END, prefix);
    expect(prefix).toEqual(first);
  }, 120_000);

  it("23 stable live content with changed request time", () => {
    const b = engineBundle(trendRows("H1", END), END + 600, { structure: true, momentum: true, regime: true });
    const a = assess([b], null, { assessmentId: "one", marketContext: market(END + 600) });
    const c = assess([b], null, { assessmentId: "two", assessmentTimestamp: iso(END + 900), marketContext: market(END + 900) });
    check(23, "live-request-time", END, c);
    expect(c.decisionIdentity).toBe(a.decisionIdentity);
    expect(c.decisionTimeDependencies).toEqual(a.decisionTimeDependencies);
  });

  it("24 cache reuse before decision availability", () => {
    const { data, arrival } = opposing(["H1", "H4"]);
    const a = hist(data, arrival);
    const r = deepTechnicalReuseDecision(a, arrival - 1);
    check(24, "reuse-before", arrival, a, { reuse: r });
    expect(r).toEqual({ reusable: false, reason: "BEFORE_DECISION_AVAILABILITY" });
    expect(deepTechnicalReuseDecision({ ...a, decisionTimeAuthority: undefined }, arrival + 1).reusable).toBe(false);
  }, 120_000);

  it("25 cache reuse after decision availability", () => {
    const { data, arrival } = opposing(["H1", "H4"]);
    const a = hist(data, arrival);
    const r = deepTechnicalReuseDecision(a, arrival);
    check(25, "reuse-after", arrival, a, { reuse: r });
    expect(r).toEqual({ reusable: true, reason: "DECISION_AVAILABLE" });
  }, 120_000);

  it("26 changed market freshness", () => {
    const b = engineBundle(trendRows("H1", END), END + 600);
    const fresh = assess([b], null, { marketContext: market(END + 600) });
    const unconfirmed = assess([b], null, { marketContext: market(END + 600, { feedFreshness: null }) });
    const restored = assess([b], null, { marketContext: market(END + 600) });
    check(26, "freshness-change", END, unconfirmed, { freshId: fresh.assessmentId });
    expect(fresh.marketFreshness.classification).toBe("CURRENT_FRESH_MARKET");
    expect(unconfirmed.marketFreshness.classification).toBe("CURRENT_FRESHNESS_UNCONFIRMED");
    expect(unconfirmed.decisionIdentity).not.toBe(fresh.decisionIdentity);
    expect(restored.decisionIdentity).toBe(fresh.decisionIdentity);
    expect(fresh.decisionUsableTimeSec).toBe(END);
  });

  it("27 broker-offset series resolve in UTC and keep the historical MTF vote", () => {
    const data = { H1: withBrokerOffset(prefixSeries("H1"), 7200), H4: withBrokerOffset(prefixSeries("H4"), 7200) };
    const a = hist(data, END + 300, 7200);
    check(27, "broker-offset-utc", END, a);
    expect(a.limitations.some((l: string) => l.startsWith("MTF_AFTER_HISTORICAL_CUTOFF"))).toBe(false);
    expect(fam(a, "MTF_ALIGNMENT").counted).toBe(true);
    expect(dep(a, "MARKET_STRUCTURE").usableTimeSec).toBe(1706738400);
  }, 120_000);

  it("28 quality exclusion and consumer projection", () => {
    const rows = trendRows("H1", END);
    const b = engineBundle(rows, END + 600);
    const q = assess([{ ...b, integrity: { ...b.integrity!, status: "DEGRADED" } as never }]);
    check(28, "quality-exclusion", oracleUsable(rows), q);
    expect(dep(q, "DATA_QUALITY").role).toBe("MATERIAL_EXCLUSION");
    const a = assess([b]);
    const e = adaptDeepTechnicalIntelligenceToEvidence(a);
    expect(e.measurements.find((m) => m.id === "decisionUsableTimeSec")?.value).toBe(END);
    const legacy = projectDeepTechnicalTime({ ...a, decisionTimeAuthority: undefined, latestRequiredUsableTimeSec: 5 });
    expect(legacy).toMatchObject({ usableTimeStatus: "LEGACY_OR_UNAVAILABLE", decisionUsableTimeSec: null, latestRequiredUsableTimeSec: null, primaryStructureUsableTimeSec: 5 });
  });
});
