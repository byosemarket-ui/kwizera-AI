/**
 * Phase 13 Step 13.2 required pair, A1-A11 harmonic and A6-A7 guard reconciliation.
 * Controlled fixtures. No new directional vote is introduced.
 */
import { readFileSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index";
import { computeDeepTechnicalConfluence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/compute-technical-confluence";
import { resolveDeepTechnicalIntelligencePolicy } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/policies";
import { resolvePointInTimeFibCatalog } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog";
import {
  applicableHarmonic, applicableHarmonicAssessment, evaluateHarmonicCandidate,
  MIF_POLICY_HFM_HARMONIC_PATTERNS, verifiedHarmonicProof,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/index";
import { normalizeTimeframeContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/mtf-relationships/normalize-context";
import { MIF_POLICY_HFM_MTF_RELATIONSHIPS } from "../../../../ai/market-data/mt5-hfm/mif/analysis/mtf-relationships/policies";
import { adaptDeepTechnicalIntelligenceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure";
import { adaptHarmonicsToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-technical";
import { save } from "./fixtures/p13-targeted-helpers";
import { bind, chartFixture, engineBundle, iso, pressureFixture, trendRows } from "./fixtures/p13-decision-time-fixtures";
import { buildFixturePair, type FixtureOptions } from "./fixtures/unified-authority-fixture";

type A = any;
const END = Date.parse("2024-02-01T00:00:00.000Z") / 1000;
const AT = END + 600;
const T = 1_704_067_200;
const GUARD = "shared_candle_body_inputs_with_displacement";
const records: A[] = [];
afterAll(() => save("p13-pair-reconciliation.json", { evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records }));

const dti = (b: A, extra: A = {}): A => mif.assessMifDeepTechnicalIntelligence({
  providerSymbol: "EURUSD", primaryTimeframe: "H1", timeframeBundles: [b],
  assessmentTimestamp: iso(AT), evaluationScope: "LIVE", ...extra,
});
const fam = (a: A, f: string): A => a.confluence.families.find((x: A) => x.family === f);
const votes = (a: A) => a.confluence.families.map((f: A) => [f.family, f.direction, f.counted, f.weight]);
const measure = (a: A, id: string) => adaptDeepTechnicalIntelligenceToEvidence(a).measurements.find((m) => m.id === id)?.value ?? null;
const gate = (assessment: A) => ({ kind: "step1-data-integrity" as const, assessment });
const strict = { requireAsOfApplicability: true, admissionMode: "strict" as const };
function rec(pair: string, name: string, a: A, family: string, extra: A = {}) {
  const f = fam(a, family);
  records.push({
    pair, case: name, family, direction: f.direction, counted: f.counted, skipReason: f.skipReason,
    weight: f.weight, countedWeight: a.confluence.coverage.countedIndependentWeight, ...extra,
  });
  return f;
}

function eur(use: A = { structure: true, momentum: true, regime: true }) {
  const rows = trendRows("H1", END) as A[];
  const b: A = engineBundle(rows, AT, use);
  const args: A = { candles: rows, providerSymbol: "EURUSD", timeframe: "H1", assessmentTimestamp: iso(AT), quality: gate(b.integrity) };
  return { rows, b, args };
}
function gold(f = pressureFixture()) {
  const args: A = { ...f.args, quality: f.quality };
  const opts = { providerSymbol: "XAUUSD", assessmentTimestamp: f.args.assessmentTimestamp };
  const a6: A = mif.assessMifPriceDisplacement({ ...args, ...strict });
  return { f, b: f.bundle as A, args, opts, a6, run: (over: A = {}, more: A = {}) => dti({ ...f.bundle, ...over }, { ...opts, ...more }) };
}

describe("P13 required engine pairs", () => {
  it.each([
    ["A1-A2", "supportResistance", "supportResistance", "supportResistanceAssessmentId", (x: A) => mif.assessMifSupportResistance(x)],
    ["A1-A3", "liquidityReference", "liquidity", "liquidityAssessmentId", (x: A) => mif.assessMifLiquidityReference({ ...x, requireAsOfApplicability: true })],
  ] as const)("%s consumes the A1 graph and stays context-only", (pair, key, cap, ref, engine) => {
    const { b, args } = eur({ structure: true });
    const src: A = engine({ ...args, marketStructure: b.marketStructure, requireCanonicalGraph: true });
    expect(src.canonicalGraphRef.graphIdentity).toBe(b.marketStructure.canonicalSwingGraph.graphIdentity);
    const base = dti(b);
    const a = dti({ ...b, [key]: src });
    const f = rec(pair, "bound-graph", a, "SUPPORT_RESISTANCE_LIQUIDITY", { capability: a.capabilityMatrix[cap], reasons: a.capabilityReasons[cap] });
    expect(a.capabilityMatrix[cap]).toBe("REUSED_AND_VERIFIED");
    expect(a.capabilityReasons[cap]).toEqual(["CONTEXT_ONLY_NOT_INDEPENDENT_DIRECTION"]);
    expect(a.primarySnapshot[ref]).toBe(src.assessmentId);
    expect(f).toMatchObject({ counted: false, direction: "UNKNOWN" });
    expect(f.sourceAssessmentIds).toContain(src.assessmentId);
    expect(votes(a)).toEqual(votes(base));
    const orphan = dti({ ...b, marketStructure: null, [key]: src });
    expect(rec(pair, "without-structure", orphan, "SUPPORT_RESISTANCE_LIQUIDITY").counted).toBe(false);
    const detached = dti({ ...b, [key]: { ...src, qualityRef: { ...src.qualityRef, inputIdentity: "other" } } });
    expect(detached.capabilityMatrix[cap]).not.toBe("REUSED_AND_VERIFIED");
  });

  it("A1-A7 are independent engines composed only inside DTI", () => {
    const g = gold();
    const ms: A = mif.assessMifMarketStructure(g.args);
    const alone = g.run();
    const both = g.run({ marketStructure: ms });
    expect(rec("A1-A7", "pressure-alone", alone, "BUYER_SELLER_PRESSURE")).toMatchObject({ counted: true, direction: "BULLISH" });
    expect(rec("A1-A7", "with-structure", both, "BUYER_SELLER_PRESSURE")).toEqual(fam(alone, "BUYER_SELLER_PRESSURE"));
    const blocked = g.run({ marketStructure: { ...ms, status: "BLOCKED" } });
    expect(fam(blocked, "BUYER_SELLER_PRESSURE").counted).toBe(true);
    const { b } = eur({ structure: true });
    expect(fam(dti(b), "MARKET_STRUCTURE").counted).toBe(true);
    expect(fam(dti(b), "BUYER_SELLER_PRESSURE").counted).toBe(false);
  });

  it("A4-A5 keep separate eligibility and dependency groups", () => {
    const { b } = eur();
    const free = { ...b, marketStructure: null };
    const a = dti(free);
    expect(rec("A4-A5", "both", a, "REGIME_TREND")).toMatchObject({ counted: true, inputDependencyGroup: "regime_family" });
    expect(rec("A4-A5", "both", a, "MOMENTUM")).toMatchObject({ counted: true, inputDependencyGroup: "momentum_family" });
    const noRegime = dti({ ...free, regime: { ...b.regime, status: "INSUFFICIENT_DATA" } });
    expect(rec("A4-A5", "regime-insufficient", noRegime, "REGIME_TREND").counted).toBe(false);
    expect(fam(noRegime, "MOMENTUM").counted).toBe(true);
    const noMom = dti({ ...free, momentum: { ...b.momentum, status: "BLOCKED" } });
    expect(rec("A4-A5", "momentum-blocked", noMom, "MOMENTUM").counted).toBe(false);
    expect(fam(noMom, "REGIME_TREND").counted).toBe(true);
    const opposed = dti({ ...free, momentum: { ...b.momentum, direction: "DOWN" } });
    expect(rec("A4-A5", "opposed", opposed, "MOMENTUM")).toMatchObject({ counted: true, direction: "BEARISH" });
    expect(opposed.analyticalDirection).toBe("MIXED");
  });

  it("A5-A6 displacement adds no momentum vote", () => {
    const { b, args } = eur({ structure: true, momentum: true });
    const a6: A = mif.assessMifPriceDisplacement({ ...args, ...strict, marketStructure: b.marketStructure });
    expect(["VALID", "WARNING"]).toContain(a6.status);
    const base = dti(b);
    const a = dti({ ...b, priceDisplacement: a6 });
    expect(rec("A5-A6", "with-displacement", a, "MOMENTUM")).toEqual(fam(base, "MOMENTUM"));
    expect(a.confluence.families).toHaveLength(7);
    expect(a.confluence.coverage.countedIndependentWeight).toBe(base.confluence.coverage.countedIndependentWeight);
    const only = dti({ ...b, momentum: null, priceDisplacement: a6 });
    expect(rec("A5-A6", "displacement-without-momentum", only, "MOMENTUM").counted).toBe(false);
  });
});

describe("P13 A6-A7 duplicate suppression", () => {
  it("A6 presence alone never suppresses eligible A7 (DTI_PRESSURE_INDEPENDENCE_V1)", () => {
    const g = gold();
    expect(["VALID", "WARNING"]).toContain(g.a6.status);
    const open: Array<[string, A]> = [
      ["missing-a6", null],
      ["empty-a6", {}],
      ["blocked-a6", { ...g.a6, status: "BLOCKED" }],
      ["insufficient-a6", { ...g.a6, status: "INSUFFICIENT_DATA" }],
      ["foreign-symbol-a6", { ...g.a6, providerSymbol: "EURUSD" }],
      ["foreign-timeframe-a6", { ...g.a6, timeframe: "H4" }],
    ];
    for (const [name, priceDisplacement] of open) {
      expect(rec("A6-A7", name, g.run({ priceDisplacement }), "BUYER_SELLER_PRESSURE"), name).toMatchObject({ counted: true, direction: "BULLISH" });
    }
    // P13-F035 owner policy: A6 owns no counted vote, so nothing is duplicated and A7 counts once.
    for (const [name, priceDisplacement] of [
      ["genuine-a6", g.a6],
      ["genuine-a6-no-displacement", { ...g.a6, displacementKind: "NO_DISPLACEMENT", confirmed: false }],
      ["degraded-a6", { ...g.a6, status: "DEGRADED" }],
      ["provisional-a6", { ...g.a6, status: "PROVISIONAL" }],
    ] as Array<[string, A]>) {
      const a = g.run({ priceDisplacement });
      expect(rec("A6-A7", name, a, "BUYER_SELLER_PRESSURE", { a6Kind: priceDisplacement.displacementKind }), name)
        .toMatchObject({ counted: true, skipReason: null, weight: 0.1 });
      expect(a.confluence.families.filter((f: A) => f.counted)).toHaveLength(1);
      expect(a.pressureIndependence.reasonCode).toBe("PRESSURE_COUNTED_INDEPENDENT");
    }
  });

  it("A7 eligibility, conflict and proxy semantics", () => {
    const g = gold();
    const a = g.run();
    const cls = g.b.buyerSellerPressure.dataClassification;
    expect(cls).not.toBe("DIRECTLY_MEASURED");
    expect(a.omittedEvidence).toContain(`pressure_classification=${cls}`);
    expect(a.primarySnapshot.pressureDataClassification).toBe(cls);
    rec("A6-A7", "eligible-a7", a, "BUYER_SELLER_PRESSURE", { classification: cls });
    expect(rec("A6-A7", "missing-a7", g.run({ buyerSellerPressure: null }), "BUYER_SELLER_PRESSURE").counted).toBe(false);
    const stale = g.run({}, { assessmentTimestamp: iso(g.f.atSec + 30 * 86400) });
    expect(rec("A6-A7", "stale-a7", stale, "BUYER_SELLER_PRESSURE").counted).toBe(false);
    expect(stale.capabilityReasons.buyerSellerPressure).toEqual(["PRESSURE_NOT_CURRENT"]);
    expect(rec("A6-A7", "closed-a7", g.run({ buyerSellerPressure: g.f.closed() }), "BUYER_SELLER_PRESSURE").counted).toBe(false);
    const mom: A = mif.assessMifMomentum({ ...g.args, ...strict });
    const conflict = g.run({ momentum: { ...mom, direction: "DOWN" } });
    expect(rec("A6-A7", "conflicting-a7", conflict, "BUYER_SELLER_PRESSURE", { agreement: conflict.agreementState }).counted).toBe(true);
    expect(conflict.analyticalDirection).toBe("MIXED");
    expect(conflict.confluence.coverage.supportingCount).toBeNull();
  });

  it("confluence group guard", () => {
    const input: A = { policy: resolveDeepTechnicalIntelligencePolicy({}), pressureSharesCandleBodyGroup: true };
    for (const k of ["structure", "regime", "mtf", "levels", "patterns", "momentum"]) Object.assign(input, { [`${k}Direction`]: "UNKNOWN", [`${k}Ids`]: [] });
    Object.assign(input, { pressureDirection: "BULLISH", pressureIds: ["p"] });
    const one = (x: boolean): A => computeDeepTechnicalConfluence({ ...input, displacementCountedInCandleBody: x });
    expect(one(false).families[6]).toMatchObject({ counted: true, inputDependencyGroup: "candle_body_proxy" });
    expect(one(true).families[6]).toMatchObject({ counted: false, skipReason: GUARD });
  });
});

function trio(opts: FixtureOptions = {}) {
  const { b } = eur({ structure: true });
  const q = b.integrity.inputIdentity;
  const pair = buildFixturePair({
    evaluation: "HISTORICAL_AS_OF", cutoffIso: iso(AT), symbol: "EURUSD",
    graphIdentity: b.marketStructure.canonicalSwingGraph.graphIdentity, patternQualityInput: q, fibQualityInput: q, ...opts,
  });
  const unified: A = mif.assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
  const run = (over: A, scope = "HISTORICAL_AS_OF") => dti({ ...b, ...over }, { evaluationScope: scope });
  return { pair, unified, run };
}

describe("P13 A9 A10 A12", () => {
  it("A9-A10 direction comes only from confirmed A9", () => {
    const { pair, run } = trio();
    const fibOnly = run({ fibonacci: pair.fibonacci });
    expect(fibOnly.capabilityMatrix.fibonacci).toBe("REUSED_AND_VERIFIED");
    expect(rec("A9-A10", "fib-only", fibOnly, "PATTERNS_FIB_HARMONIC")).toMatchObject({ counted: false, direction: "UNKNOWN" });
    const both = run({ fibonacci: pair.fibonacci, chartPatterns: pair.pattern });
    // Fibonacci orientation is BULLISH; the confirmed A9 detection is BEARISH.
    const f = rec("A9-A10", "both", both, "PATTERNS_FIB_HARMONIC");
    expect(f).toMatchObject({ counted: true, direction: "BEARISH", weight: 0.1 });
    expect(f.sourceAssessmentIds).toEqual([pair.pattern.assessmentId, pair.fibonacci.assessmentId]);
    const c = chartFixture();
    const real = dti(c.bundle, { providerSymbol: "XAUUSD", assessmentTimestamp: c.at });
    expect(rec("A9-A10", "engine-a9", real, "PATTERNS_FIB_HARMONIC")).toMatchObject({ counted: true, direction: "BEARISH" });
  });

  it("A9-A12 unified relationship is not counted again", () => {
    const { pair, unified, run } = trio();
    const base = run({ chartPatterns: pair.pattern });
    const a = run({ chartPatterns: pair.pattern, unified });
    expect(a.capabilityMatrix.unifiedChartAnalysis).toBe("REUSED_AND_VERIFIED");
    expect(a.sourceRefs.primaryUnifiedId).toBe(unified.assessmentId);
    expect(rec("A9-A12", "a9-plus-a12", a, "PATTERNS_FIB_HARMONIC").sourceAssessmentIds).toContain(unified.assessmentId);
    expect(votes(a)).toEqual(votes(base));
    expect(rec("A9-A12", "a12-only", run({ unified }), "PATTERNS_FIB_HARMONIC").counted).toBe(false);
    const forged = run({ chartPatterns: pair.pattern, unified: { ...unified, assessmentId: "uca:forged" } });
    expect(forged.capabilityMatrix.unifiedChartAnalysis).toBe("BLOCKED");
    expect(forged.sourceRefs.primaryUnifiedId).toBeNull();
  });

  it("A10-A12 Fibonacci scope is evaluated separately from the unified listing", () => {
    const { pair, unified, run } = trio();
    const hist = run({ fibonacci: pair.fibonacci, unified });
    expect(hist.capabilityMatrix.fibonacci).toBe("REUSED_AND_VERIFIED");
    expect(hist.sourceRefs.primaryUnifiedId).toBe(unified.assessmentId);
    expect(rec("A10-A12", "historical", hist, "PATTERNS_FIB_HARMONIC").counted).toBe(false);
    const live = run({ fibonacci: pair.fibonacci, unified }, "LIVE");
    rec("A10-A12", "historical-fib-in-live", live, "PATTERNS_FIB_HARMONIC", { fib: live.capabilityReasons.fibonacci, unified: live.capabilityMatrix.unifiedChartAnalysis });
    expect(live.capabilityReasons.fibonacci).toEqual(["FIBONACCI_NOT_APPLICABLE"]);
    expect(live.sourceRefs.primaryUnifiedId).toBe(unified.assessmentId);
    const mixed = trio({ fibCutoffIso: iso(AT - 3600) });
    const m = mixed.run({ fibonacci: mixed.pair.fibonacci, unified: mixed.unified });
    expect(m.capabilityMatrix.unifiedChartAnalysis).not.toBe("REUSED_AND_VERIFIED");
  });

  it("A9-A10-A12 production pipeline on the positive fixture", () => {
    const positive = JSON.parse(readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"));
    const candles = positive.candles;
    const tip = candles[candles.length - 1];
    const cutoff = tip.closeTimeSec + 1;
    const pit = catalog(cutoff);
    const r: A = mif.runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD", primaryTimeframe: "H1", timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [], candles, freshness: "HISTORICAL", revisionCutoffUtcSec: cutoff,
        openSchedule: { ...positive.openSchedule, coverageEndSec: tip.closeTimeSec, expectedOpens: positive.openSchedule.expectedOpens.filter((o: number) => o <= tip.openTimeSec) } }],
      assessmentTimestamp: iso(cutoff), instrument: pit.instrument, fibCatalog: pit.catalog,
      expectedIntervalAuthority: authority, maxCandleAgeSec: null,
    } as never, { persist: false });
    const a = r.deepTechnicalIntelligence;
    expect(a.capabilityMatrix.fibonacci).toBe("REUSED_AND_VERIFIED");
    const f = rec("A9-A10-A12", "pipeline", a, "PATTERNS_FIB_HARMONIC", { unified: a.capabilityMatrix.unifiedChartAnalysis, authority: a.decisionTimeAuthority });
    expect(f.sourceAssessmentIds).toContain(a.primarySnapshot.fibonacciAssessmentId);
    expect(a.decisionTimeAuthority).toBe("KNOWN");
    expect(a.decisionUsableTimeSec).toBeLessThanOrEqual(cutoff);
  }, 60_000);
});

const authority = { authorityId: "fixture", authorityVersion: "1", isExpectedOpen: () => "unknown" as const, listExpectedOpensBetween: () => "unsupported" as const };
function catalog(cutoff: number): A {
  const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [String(d), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 }]));
  const pit: A = resolvePointInTimeFibCatalog({
    brokerServer: "fixture", catalogVersion: "fixture", ingestedAt: "2024-01-01T00:00:00.000Z", freshness: "COMPLETE",
    symbols: [{ symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture", catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions }],
  } as never, "XAUUSD", cutoff, "fixture");
  if (!pit.ok) throw new Error(pit.reason);
  return pit;
}

type Bar = { open: number; high: number; low: number; close: number };
/** Phase 11 controlled XAUUSD fractal path. */
function fractal(norms: number[], reactionNorm: number): Bar[] {
  const px = (v: number) => Number((2400 + (v - 100)).toFixed(2));
  const pivots = norms.map(px);
  const idx = [10, 18, 26, 34, 42];
  const path = [{ i: 0, p: pivots[0]! + 2.5 }, ...idx.map((i, k) => ({ i, p: pivots[k]! })), { i: 57, p: px(reactionNorm) }];
  const bars = Array.from({ length: 58 }, (_, i) => {
    let k = 0;
    while (k + 1 < path.length && path[k + 1]!.i < i) k++;
    const a = path[k]!, b = path[k + 1]!;
    const m = a.p + (b.p - a.p) * ((i - a.i) / (b.i - a.i));
    return { open: m, close: m, high: m + 0.5, low: m - 0.5 };
  });
  idx.forEach((i, k) => {
    const p = pivots[k]!, low = k % 2 === 0;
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
const GARTLEY = () => fractal([100, 110, 103.82, 106.91, 102.14], 103.2);
const after = (price: number) => GARTLEY().map((b, i) => {
  if (i <= 42) return b;
  const p = i < 46 ? 2402.14 : price;
  return { open: p, close: p, high: p + 1, low: p };
});

function harmonicCase(bars: Bar[], evaluation: "LIVE" | "HISTORICAL_AS_OF" = "LIVE", graphless = false) {
  const r2 = (v: number) => Number(v.toFixed(2));
  const cutoff = T + bars.length * 3600 + 1;
  const at = iso(cutoff);
  const pit = catalog(cutoff);
  const instrument = evaluation === "LIVE"
    ? mif.mifInstrumentFromHfmCatalog({ symbol: "XAUUSD", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, catalogVersion: "fixture" } as never)
    : pit.instrument;
  const candles: A[] = bars.map((b, i) => {
    const o = T + i * 3600, t = o + 3600;
    return {
      ...mif.baseCanonicalCandle({
        providerSymbol: "XAUUSD", timeframe: "H1", openTimeSec: o, closeTimeSec: t,
        open: r2(b.open), close: r2(b.close), high: r2(b.high), low: r2(b.low), tickVolume: 100, realVolume: null,
        collapsedVolume: null, volumeType: "tick", spread: 2, candleState: "CLOSED", priceBasis: "bid", timebase: "UTC",
        timezoneOffsetSec: null, brokerTimestampSec: o, receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar", sourceProvenance: "controlled", sourceMode: "HISTORICAL", sourceDataQuality: "ok",
        validation: { status: "ok", errors: [], warnings: [] }, instrument,
      }),
      openTimeUtc: o, availableAtUtcSec: t, materialRevisionAvailableAtUtcSec: t, materialRevisionId: i + 1,
      revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN", materialRevisionSource: "SYSTEM_FIRST_SEEN",
    };
  });
  const base: A = { candles, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: at };
  const quality = gate(mif.assessMifDataIntegrity({ ...base, expectedIntervalAuthority: authority }));
  const ms: A = mif.assessMifMarketStructure({ ...base, quality });
  const h: A = mif.assessMifHarmonicPatterns({
    ...base, quality, instrument, evaluation, graph: graphless ? null : ms.canonicalSwingGraph,
    catalog: evaluation === "LIVE" ? { server: "fixture", version: "fixture", knownAt: iso(T), historical: false } : pit.catalog,
    openSchedule: { providerId: "HFM_MT5", providerSymbol: "XAUUSD", timeframe: "H1", sourceRecordId: "controlled", timeDomain: "BROKER_SERVER",
      coverageStartSec: T, coverageEndSec: cutoff - 1, knownAtUtcSec: T, expectedOpens: candles.map((c) => c.openTimeSec) },
    expectedIntervalAuthority: authority,
    currentContext: evaluation === "LIVE" ? mif.pressureCurrentContext(candles as never, "LIVE", "LIVE") : undefined,
  });
  const b: A = { timeframe: "H1", tipCandleState: "CLOSED", ...bind(candles, "XAUUSD"), integrity: quality.assessment, marketStructure: ms };
  const run = (harmonic: A = h, over: A = {}, scope: string = evaluation) =>
    dti({ ...b, harmonic, ...over }, { providerSymbol: "XAUUSD", assessmentTimestamp: at, evaluationScope: scope });
  return { h, b, at, run, base: run(null) };
}

/** Every harmonic case: DTI votes and timing are unchanged and consumers see the same outcome. */
function observe(name: string, c: ReturnType<typeof harmonicCase>, h: A = c.h, a: A = c.run(h), base: A = c.base) {
  // Consumers evaluate inside the same analytical context as DTI (P13-F037).
  const applicability = a.primarySnapshot.harmonicEvidence.applicability;
  const standaloneUme = adaptHarmonicsToEvidence(h).map((e) => e.direction);
  const ume = adaptHarmonicsToEvidence(h, { applicability }).map((e) => e.direction);
  const ctx = normalizeTimeframeContext({ timeframe: "H1", providerSymbol: "XAUUSD", harmonic: h, harmonicApplicability: applicability }, MIF_POLICY_HFM_MTF_RELATIONSHIPS);
  const f = rec("A1-A11", name, a, "PATTERNS_FIB_HARMONIC", {
    engineStatus: h.status, detections: h.detections.map((d: A) => `${d.patternType}:${d.lifecycle}:conv=${d.prz.convergenceOk}:eligible=${d.eligible}`),
    outcome: a.harmonicOutcome, capability: a.capabilityMatrix.harmonicPatterns, reasons: a.capabilityReasons.harmonicPatterns,
    umeDtiOutcome: measure(a, "harmonicOutcome"), umeHarmonicDirections: ume,
    mtfWithoutRegime: { direction: ctx.direction, evidenceKind: ctx.evidenceKind },
    typedEligible: a.primarySnapshot.harmonicEvidence?.eligible ?? null,
    sourceEligible: applicability.sourceEligible, withholdingReasons: applicability.withholdingReasons,
    standaloneUmeInOwnScope: standaloneUme,
  });
  const why = JSON.stringify(records[records.length - 1]);
  expect(a.primarySnapshot.harmonicEvidence.eligible, why).toBe(a.harmonicOutcome === "CONFIRMED");
  if (a.harmonicOutcome !== "CONFIRMED") {
    expect(ume.every((x) => x === "NEUTRAL"), why).toBe(true);
    expect(ctx.direction, why).toBe("UNKNOWN");
  }
  expect(f, why).toMatchObject({ counted: false, direction: "UNKNOWN" });
  expect(votes(a), why).toEqual(votes(base));
  expect(a.decisionUsableTimeSec, why).toBe(base.decisionUsableTimeSec);
  expect(measure(a, "harmonicOutcome"), why).toBe(a.harmonicOutcome);
  return { a, ume, ctx, why };
}

describe("P13 A1-A11 harmonic contract", () => {
  it("valid confirmed harmonic is published context, not a DTI pattern vote", () => {
    const c = harmonicCase(GARTLEY());
    expect(c.h.evidence.graphIdentity).toBe(c.b.marketStructure.canonicalSwingGraph.graphIdentity);
    expect(applicableHarmonic(c.h, "XAUUSD", "H1", c.at)).toBe(true);
    const o = observe("confirmed", c);
    expect(o.a.harmonicOutcome, o.why).toBe("CONFIRMED");
    expect(o.a.capabilityMatrix.harmonicPatterns).toBe("REUSED_AND_VERIFIED");
    expect(o.ume).toContain("BULLISH");
    expect(o.ctx).toMatchObject({ direction: "UP", evidenceKind: "DERIVED" });
  });

  it("valid no-match", () => {
    const wave = [0, -10, -40, -12, 10, 40, 20, -10, -35, -5, 15, 50, 16, 0, -28, 0, 22, 54, 20, 1];
    const c = harmonicCase(Array.from({ length: 48 }, (_, i) => {
      const close = 2000 + wave[i % 20]! * 0.4;
      return { open: close - 0.2, high: close + 1.4, low: close - 1.4, close };
    }), "HISTORICAL_AS_OF");
    const o = observe("no-match", c);
    expect(o.a.harmonicOutcome, o.why).toBe("NO_MATCH");
    expect(o.ume).toEqual([]);
    expect(o.ctx.direction).toBe("UNKNOWN");
  });

  it.each([
    ["FORMING", () => after(2402.14), "GARTLEY"],
    ["FAILED", () => after(2400), "GARTLEY"],
    ["NON_CONVERGENT", () => fractal([100, 110, 97, 120.4, 99.66], 101), "SHARK"],
  ] as const)("%s is withheld", (state, bars, type) => {
    const c = harmonicCase(bars());
    const o = observe(state, c);
    const d = c.h.detections.find((x: A) => x.patternType === type);
    expect(d, o.why).toBeTruthy();
    expect(d.eligible).toBe(false);
    if (state === "NON_CONVERGENT") expect(d.prz.convergenceOk).toBe(false);
    else expect(d.lifecycle, o.why).toBe(state);
    expect(o.a.harmonicOutcome, o.why).toBe("WITHHELD");
    expect(o.ume.every((x) => x === "NEUTRAL")).toBe(true);
    expect(o.ctx.direction).toBe("UNKNOWN");
  });

  it("INVALIDATED is withheld (candidate evaluator; the assessor never sets structureInvalidated)", () => {
    const c = harmonicCase(GARTLEY());
    const src = c.h.detections.find((x: A) => x.eligible);
    const [d] = evaluateHarmonicCandidate({
      pivots: src.pivots, orientation: src.orientation, policy: MIF_POLICY_HFM_HARMONIC_PATTERNS, atr: 1,
      candles: [], allowConfirmed: true, structureInvalidated: true, authorityBound: true,
    }).filter((x) => x.patternType === src.patternType);
    expect(d).toMatchObject({ lifecycle: "INVALIDATED", eligible: false });
    const o = observe("INVALIDATED", c, { ...c.h, detections: [d] });
    expect(o.a.harmonicOutcome, o.why).toBe("WITHHELD");
    expect(o.ume).toEqual(["NEUTRAL"]);
    expect(o.ctx.direction).toBe("UNKNOWN");
  });

  it("missing graph", () => {
    const c = harmonicCase(GARTLEY(), "LIVE", true);
    expect(c.h.evidence?.eligible ?? false).toBe(false);
    const o = observe("missing-graph-engine", c);
    expect(o.a.harmonicOutcome, o.why).toBe("WITHHELD");
    const ok = harmonicCase(GARTLEY());
    const m = observe("missing-graph-bundle", ok, ok.h, ok.run(ok.h, { marketStructure: null }), ok.run(null, { marketStructure: null }));
    expect(m.a.capabilityReasons.harmonicPatterns).toEqual(["HARMONIC_AUTHORITY_UNVERIFIED"]);
  });

  it("detached quality", () => {
    const c = harmonicCase(GARTLEY());
    const o = observe("detached-quality", c, { ...c.h, qualityRef: { ...c.h.qualityRef, inputIdentity: "other" } });
    expect(o.a.harmonicOutcome).toBe("WITHHELD");
    expect(o.a.capabilityReasons.harmonicPatterns).toEqual(["HARMONIC_AUTHORITY_UNVERIFIED"]);
  });

  it("historical applicability is scope-bound", () => {
    const c = harmonicCase(GARTLEY(), "HISTORICAL_AS_OF");
    expect(verifiedHarmonicProof(c.h.evidence)).toBe(true);
    expect(applicableHarmonicAssessment(c.h, "HISTORICAL_AS_OF", "XAUUSD", "H1", c.at)).toBe(true);
    expect(applicableHarmonic(c.h, "XAUUSD", "H1", c.at)).toBe(false);
    const o = observe("historical", c);
    expect(o.a.harmonicOutcome, o.why).toBe("CONFIRMED");
    const x = observe("historical-in-live", c, c.h, c.run(c.h, {}, "LIVE"), c.run(null, {}, "LIVE"));
    expect(x.a.harmonicOutcome).toBe("WITHHELD");
  });
});
