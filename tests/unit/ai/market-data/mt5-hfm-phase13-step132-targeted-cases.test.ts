/** Controlled Phase 13 targeted cases. These fixtures are not broker observations. */
import { describe, expect, it } from "vitest";
import {
  assessMifDeepTechnicalIntelligence,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
  sourceObservationDigest,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { adaptDeepTechnicalIntelligenceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure";
import type { HfmDtiMarketContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/market-freshness";
import { AT, STEP, bundleFrom, candles, csv, mtf, save, structureBundle, withMomentum, withRegime, type Dir } from "./fixtures/p13-targeted-helpers";

const ud = (d: Dir): "UP" | "DOWN" => d === "BULLISH" ? "UP" : "DOWN";
const flip = (d: Dir): Dir => d === "BULLISH" ? "BEARISH" : "BULLISH";
const records: Record<string, unknown> = {};

function assess(bundles: any[], relationships: any = null, extra: Record<string, unknown> = {}) {
  return assessMifDeepTechnicalIntelligence({
    providerSymbol: "EURUSD", primaryTimeframe: "H1", timeframeBundles: bundles,
    mtfRelationships: relationships, assessmentTimestamp: AT, ...extra,
  } as never);
}
function record(name: string, value: any) {
  records[name] = value;
  save("targeted-cases.json", records);
  return value;
}
function nonDirectional(a: ReturnType<typeof assess>) {
  const c = a.confluence.coverage;
  expect(["BULLISH", "BEARISH"]).not.toContain(a.analyticalDirection);
  expect(a.directionalConclusion).not.toBe("SUPPORTED");
  expect(a.supportingEvidence).toEqual([]);
  expect(a.contradictingEvidence).toEqual([]);
  if (c) {
    expect(c.supportReference).toBeNull();
    expect(c.supportingCount).toBeNull();
    expect(c.opposingCount).toBeNull();
    expect(c.supportingWeight).toBeNull();
    expect(c.opposingWeight).toBeNull();
  }
  expect(a.placesOrders).toBe(false);
  expect(a.acceptsForExecution).toBe(false);
}
function market(extra: Partial<HfmDtiMarketContext> = {}): HfmDtiMarketContext {
  return {
    providerId: "HFM_MT5", providerSymbol: "EURUSD", quoteStatus: "LIVE",
    quoteFreshnessStatus: "FRESH_TICK", marketSessionState: "MARKET_OPEN",
    brokerClockFrozen: false, quoteTimestampUtc: Math.floor(Date.parse(AT) / 1000),
    feedFreshness: "LIVE", ...extra,
  };
}
function validControl(bull: boolean, symbol = "EURUSD", tf = "H1") {
  const b: any = structureBundle(bull, symbol, tf);
  // Controlled quality input; does not assert broker authority.
  b.integrity = { ...b.integrity, status: "VALID" };
  b.marketStructure = { ...b.marketStructure, status: "VALID" };
  return b;
}

describe("P13 targeted support, opposition and applicability cases", () => {
  it.each(["BEARISH", "BULLISH"] as Dir[])("9-10 dominant %s with opposition remains mixed and preserves both sides", (d) => {
    const o = flip(d);
    const b = withMomentum(structureBundle(d === "BULLISH"), ud(o));
    const a = record(`dominant-${d}`, assess([b], mtf(ud(d), ud(d), ud(d))));
    nonDirectional(a);
    expect(a.analyticalDirection).toBe("MIXED");
    expect(a.agreementState).toBe("CONFLICT");
    const c = a.confluence.coverage!;
    expect(d === "BULLISH" ? c.bullishCount : c.bearishCount).toBe(2);
    expect(d === "BULLISH" ? c.bearishCount : c.bullishCount).toBe(1);
    expect(d === "BULLISH" ? c.bullishWeight : c.bearishWeight).toBeCloseTo(0.42, 12);
    expect(d === "BULLISH" ? c.bearishWeight : c.bullishWeight).toBeCloseTo(0.10, 12);
    expect(a.confluence.directionalScore).toBeCloseTo((d === "BULLISH" ? 1 : -1) * 0.32 / 0.52, 12);
    expect(a.bullishEvidence).toHaveLength(c.bullishCount!);
    expect(a.bearishEvidence).toHaveLength(c.bearishCount!);
  });

  it("11-12 equal opposing weights and mixed evidence declare no winner", () => {
    const equal = computeDeepTechnicalConfluence({
      policy: resolveDeepTechnicalIntelligencePolicy(),
      structureDirection: "UNKNOWN", structureIds: [],
      regimeDirection: "UNKNOWN", regimeIds: [],
      mtfDirection: "UNKNOWN", mtfIds: [],
      levelsDirection: "UNKNOWN", levelsIds: [],
      patternsDirection: "BULLISH", patternsIds: ["controlled-pattern"],
      momentumDirection: "BEARISH", momentumIds: ["controlled-momentum"],
      pressureDirection: "UNKNOWN", pressureIds: [],
    });
    expect(equal.directionalScore).toBe(0);
    expect(equal.coverage?.bullishWeight).toBeCloseTo(0.10, 12);
    expect(equal.coverage?.bearishWeight).toBeCloseTo(0.10, 12);
    expect(equal.coverage?.supportingCount).toBeNull();
    expect(equal.coverage?.opposingCount).toBeNull();
    expect(equal.coverage?.agreementClassification).toBe("CONFLICT");
    record("equal-opposing-weights", equal);
    const m = withMomentum(structureBundle(true), "UP");
    const mixed = record("mixed", assess([m], mtf("DOWN", "DOWN", "DOWN")));
    nonDirectional(mixed);
    expect(mixed.agreementState).toBe("CONFLICT");
  });

  it("13 neutral evidence is omitted rather than counted as opposition", () => {
    const b: any = withRegime(structureBundle(true), "NEUTRAL");
    b.marketStructure = { ...b.marketStructure, bias: "RANGING" };
    const a = record("neutral", assess([withMomentum(b, "FLAT")]));
    nonDirectional(a);
    expect(a.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.direction).toBe("NEUTRAL");
    expect(a.confluence.families.filter((f) => f.counted)).toEqual([]);
  });

  it("14-16 unknown, withheld and zero eligible sources", () => {
    const unknown = record("unknown", assess([{ timeframe: "H1" }]));
    nonDirectional(unknown);
    expect(unknown.analyticalDirection).toBe("WITHHELD");
    expect(unknown.confluence.coverage?.countedFamilyCount).toBe(0);
    const blocked = record("withheld", assess([]));
    nonDirectional(blocked);
    expect(blocked.marketFreshness?.classification).toBe("UNSUPPORTED");
  });

  it("17-18 missing and blocked structure cannot vote", () => {
    const missing = record("missing-structure", assess([{ timeframe: "H1" }], mtf("DOWN", "DOWN", "UNKNOWN")));
    expect(missing.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted).toBe(false);
    expect(missing.supportingEvidence).toEqual(["MTF_ALIGNMENT:BEARISH:mtf_family"]);
    const b: any = structureBundle(false);
    b.marketStructure.status = "BLOCKED";
    const blocked = record("blocked-structure", assess([b]));
    nonDirectional(blocked);
    expect(blocked.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted).toBe(false);
  });

  it.each(["INSUFFICIENT_DATA", "BLOCKED"])("19 %s regime cannot vote", (status) => {
    const b: any = withRegime(structureBundle(false), "UP");
    b.regime.status = status;
    const a = record(`regime-${status}`, assess([b]));
    expect(a.confluence.families.find((f) => f.family === "REGIME_TREND")?.counted).toBe(false);
    expect(a.analyticalDirection).toBe("BEARISH");
    expect(a.confluence.coverage?.supportingCount).toBe(1);
  });

  it("20-21 one MTF band is suppressed and two distinct bands vote", () => {
    for (const d of ["BULLISH", "BEARISH"] as Dir[]) {
      const one = record(`one-band-${d}`, assess([structureBundle(d === "BULLISH")], mtf(ud(d), "UNKNOWN", "UNKNOWN")));
      expect(one.confluence.families.find((f) => f.family === "MTF_ALIGNMENT")?.counted).toBe(false);
      const two = record(`two-bands-${d}`, assess([structureBundle(d === "BULLISH")], mtf(ud(d), "UNKNOWN", ud(d))));
      expect(two.confluence.families.find((f) => f.family === "MTF_ALIGNMENT")?.counted).toBe(true);
      expect(two.confluence.coverage?.supportingCount).toBe(2);
    }
  });

  it("22-23 shared dependencies and identical duplicate primary bundles do not add votes", () => {
    for (const d of ["BULLISH", "BEARISH"] as Dir[]) {
      const b = withRegime(structureBundle(d === "BULLISH"), ud(d));
      const a = record(`shared-${d}`, assess([b, structuredClone(b)]));
      expect(a.confluence.families.find((f) => f.family === "REGIME_TREND")?.skipReason).toBe("shared_structure_direction");
      expect(a.confluence.coverage?.countedFamilyCount).toBe(1);
      expect(a.confluence.coverage?.supportingCount).toBe(1);
      expect(a.contradictingEvidence).toEqual([]);
    }
  });

  it("24 stale structure is excluded", () => {
    const b = structureBundle(false);
    b.tipCandleState = "STALE";
    const a = record("stale", assess([b]));
    nonDirectional(a);
    expect(a.marketFreshness?.classification).toBe("STALE_REFERENCE");
  });

  it("25 historical eligible evidence retains bearish support and historical classification", () => {
    const a = record("historical", assess([structureBundle(false)], null, {
      evaluationScope: "HISTORICAL_AS_OF", marketContext: market(),
    }));
    expect(a.analyticalDirection).toBe("BEARISH");
    expect(a.confluence.coverage?.supportingCount).toBe(1);
    expect(a.marketFreshness?.classification).toBe("HISTORICAL_REFERENCE");
    expect(a.marketFreshness?.currentLiveEvidenceEligible).toBe(false);
    expect(a.marketFreshness?.quoteStatus).toBeNull();
  });

  it("26 reversed request order preserves identity and support", () => {
    const bundles = [structureBundle(false), structureBundle(false, "EURUSD", "H4")];
    const m = mtf("DOWN", "DOWN", "UNKNOWN");
    const a = assess(bundles, m);
    const b = assess([...bundles].reverse(), m);
    expect(b.assessmentId).toBe(a.assessmentId);
    expect(b.confluence.coverage).toEqual(a.confluence.coverage);
    record("reversed-order", { first: a.assessmentId, second: b.assessmentId, coverage: a.confluence.coverage });
  });

  it.each(["single", "multiple", "conflict"])("direction reversal preserves support semantics: %s", (kind) => {
    const make = (d: Dir) => {
      let b = structureBundle(d === "BULLISH");
      if (kind === "multiple") b = withMomentum(b, ud(d));
      if (kind === "conflict") b = withMomentum(b, ud(flip(d)));
      return assess([b], kind === "single" ? null : mtf(ud(d), ud(d), ud(d)));
    };
    const bull = make("BULLISH"), bear = make("BEARISH");
    const x = bull.confluence.coverage!, y = bear.confluence.coverage!;
    expect(bear.confluence.directionalScore).toBeCloseTo(-bull.confluence.directionalScore!, 12);
    expect(x.bullishCount).toBe(y.bearishCount);
    expect(x.bearishCount).toBe(y.bullishCount);
    expect(x.bullishWeight).toBeCloseTo(y.bearishWeight!, 12);
    expect(x.bearishWeight).toBeCloseTo(y.bullishWeight!, 12);
    expect(x.supportingCount).toBe(y.supportingCount);
    expect(x.opposingCount).toBe(y.opposingCount);
    expect(x.supportingWeight).toBe(y.supportingWeight);
    expect(x.opposingWeight).toBe(y.opposingWeight);
    expect(x.configuredCoverage).toBe(y.configuredCoverage);
    expect(bull.confluence.families.map((f) => [f.family, f.counted, f.inputDependencyGroup, f.skipReason]))
      .toEqual(bear.confluence.families.map((f) => [f.family, f.counted, f.inputDependencyGroup, f.skipReason]));
    record(`reversal-${kind}`, { bullish: x, bearish: y });
  });

  it("contextual MTF conflicts remain visible without becoming counted opposing votes", () => {
    const m = mtf("DOWN", "DOWN", "UNKNOWN");
    m.conflicts.disagreeingTimeframes = ["M15"];
    const a = record("contextual-conflict", assess([structureBundle(false)], m));
    expect(a.contextualConflicts).toEqual(["mtf_conflict:M15"]);
    expect(a.limitations).toContain("mtf_conflict:M15");
    expect(a.contradictingEvidence).toEqual([]);
    expect(a.confluence.coverage?.opposingCount).toBe(0);
  });
});

describe("P13-F027 and P13-F028 MTF identity and independence", () => {
  it("ignores request labels while retaining provenance", () => {
    const b = structureBundle(false);
    const m1 = mtf("DOWN", "DOWN", "UNKNOWN");
    const m2 = structuredClone(m1);
    m2.assessmentId = "mtf:another-request";
    m2.inputIdentity = "another-request-input";
    m2.assessmentTimestamp = "2024-01-03T10:00:05.000Z";
    const a = assess([b], m1);
    const c = assess([b], m2, { assessmentTimestamp: "2024-01-03T10:00:05.000Z" });
    expect(c.assessmentId).toBe(a.assessmentId);
    expect(a.sourceRefs.mtfAssessmentId).toBe(m1.assessmentId);
    expect(c.sourceRefs.mtfAssessmentId).toBe(m2.assessmentId);
    record("identity-request-labels", { first: a.assessmentId, second: c.assessmentId, firstRef: a.sourceRefs, secondRef: c.sourceRefs });
  });

  it("changes identity for material MTF, source, quality and support changes", () => {
    const base = structureBundle(false);
    const m = mtf("DOWN", "DOWN", "UNKNOWN");
    const initial = assess([base], m);
    const mutations: Array<[string, (b: any, m: any) => void]> = [
      ["direction", (_b, x) => { x.directional.higherDirection = "UP"; x.directional.intermediateDirection = "UP"; }],
      ["alignment", (_b, x) => { x.directional.relation = "PARTIAL_ALIGNMENT"; }],
      ["known-bands", (_b, x) => { x.directional.lowerDirection = "DOWN"; }],
      ["contributing-timeframe", (_b, x) => { x.higherSummary.timeframesPresent = ["D1"]; }],
      ["graph", (b) => { b.marketStructure.canonicalSwingGraph.graphIdentity = "controlled-changed-graph"; }],
      ["revision", (b) => { b.sourceObservationDigest = "controlled-changed-revision"; }],
      ["availability", (_b, x) => { x.status = "BLOCKED"; }],
      ["quality", (_b, x) => { x.status = "WARNING"; }],
      ["conflict", (_b, x) => { x.conflicts.disagreeingTimeframes = ["M15"]; }],
      ["support", (b) => { Object.assign(b, withMomentum(b, "UP")); }],
    ];
    const rows = mutations.map(([name, mutate]) => {
      const b = structuredClone(base), x = structuredClone(m);
      mutate(b, x);
      const a = assess([b], x);
      return { name, before: initial.assessmentId, after: a.assessmentId, changed: a.assessmentId !== initial.assessmentId };
    });
    const weighted = assess([base], m, { policy: { weightMtf: 0.21 } });
    record("identity-mutations", { rows, weightMutation: { status: weighted.status, assessmentId: weighted.assessmentId, diagnostics: weighted.diagnosticsSummary } });
    for (const row of rows) expect(row.changed, row.name).toBe(true);
    expect(weighted.assessmentId).not.toBe(initial.assessmentId);
  });

  it("distinguishes missing, duplicate, conflicting and independent MTF bands", () => {
    const b = structureBundle(false);
    const vote = (a: ReturnType<typeof assess>) => a.confluence.families.find((f) => f.family === "MTF_ALIGNMENT")!;
    const cases: Record<string, any> = {};
    cases.missing = mtf("UNKNOWN", "UNKNOWN", "UNKNOWN");
    cases.one = mtf("DOWN", "UNKNOWN", "UNKNOWN");
    cases.two = mtf("DOWN", "UNKNOWN", "DOWN");
    cases.all = mtf("DOWN", "DOWN", "DOWN");
    cases.repeatedPrimary = mtf("DOWN", "DOWN", "UNKNOWN");
    cases.repeatedPrimary.higherSummary.timeframesPresent = ["H1"];
    cases.repeatedPrimary.lowerSummary.timeframesPresent = [];
    cases.duplicateSources = mtf("DOWN", "DOWN", "UNKNOWN");
    cases.duplicateSources.contexts = [
      { timeframe: "H4", band: "HIGHER", available: true, direction: "DOWN", sourceRefs: { regimeAssessmentId: "same" } },
      { timeframe: "H1", band: "INTERMEDIATE", available: true, direction: "DOWN", sourceRefs: { regimeAssessmentId: "same" } },
    ];
    cases.conflicting = mtf("UP", "DOWN", "DOWN");
    const out: Record<string, unknown> = {};
    for (const [name, m] of Object.entries(cases)) {
      const a = assess([b], m);
      out[name] = { vote: vote(a), limitations: a.limitations, direction: a.analyticalDirection };
      expect(vote(a).counted, name).toBe(name === "two" || name === "all");
    }
    const noPrimary = assess([{ timeframe: "H1" }], cases.two);
    expect(vote(noPrimary).counted).toBe(true);
    record("mtf-independence", { ...out, noPrimary: vote(noPrimary) });
  });

  it("rejects MTF context that closes after a historical cutoff", () => {
    const cutoff = Date.parse(AT) / 1000;
    const m = mtf("DOWN", "DOWN", "UNKNOWN");
    m.contexts = [
      { timeframe: "H4", band: "HIGHER", available: true, direction: "DOWN", tipTimebase: "UTC", tipCandleState: "CLOSED", tipOpenTimeSec: cutoff - 3600, sourceRefs: {} },
      { timeframe: "H1", band: "INTERMEDIATE", available: true, direction: "DOWN", tipTimebase: "UTC", tipCandleState: "CLOSED", tipOpenTimeSec: cutoff - 3601, sourceRefs: {} },
    ];
    const before = assess([structureBundle(false)], m, { evaluationScope: "HISTORICAL_AS_OF" });
    expect(before.confluence.families.find((f) => f.family === "MTF_ALIGNMENT")?.counted).toBe(false);
    expect(before.limitations).toContain("MTF_AFTER_HISTORICAL_CUTOFF:HIGHER:H4");
    const after = assess([structureBundle(false)], m, {
      evaluationScope: "HISTORICAL_AS_OF", assessmentTimestamp: new Date((cutoff + 3 * 3600) * 1000).toISOString(),
    });
    expect(after.confluence.families.find((f) => f.family === "MTF_ALIGNMENT")?.counted).toBe(true);
    record("mtf-historical-cutoff", { before: before.assessmentId, after: after.assessmentId, beforeLimitations: before.limitations });
  });
});

describe("P13 closed-market classification and recovery", () => {
  it("separates valid closed candles from current live market evidence and recovers", () => {
    const b = validControl(false);
    const closed = market({ quoteStatus: "MARKET_CLOSED", quoteFreshnessStatus: "MARKET_CLOSED", marketSessionState: "MARKET_CLOSED", quoteTimestampUtc: null });
    const open = assess([b], null, { marketContext: market() });
    const c1 = assess([b], null, { marketContext: closed });
    const c2 = assess([b], null, { marketContext: closed, assessmentTimestamp: "2024-01-03T10:05:01.000Z" });
    const later = "2024-01-03T10:06:01.000Z";
    const reopened = assess([b], null, {
      assessmentTimestamp: later,
      marketContext: market({ quoteTimestampUtc: Math.floor(Date.parse(later) / 1000) }),
    });
    expect(open.marketFreshness?.classification).toBe("CURRENT_FRESH_MARKET");
    expect(c1.status).toBe("VALID");
    expect(c1.analyticalDirection).toBe("BEARISH");
    expect(c1.marketFreshness?.classification).toBe("CLOSED_MARKET_REFERENCE");
    expect(c1.marketFreshness?.currentLiveEvidenceEligible).toBe(false);
    expect(c1.marketFreshness?.quoteTimestampAvailable).toBe(false);
    expect(c2.assessmentId).toBe(c1.assessmentId);
    expect(c1.assessmentId).not.toBe(open.assessmentId);
    expect(reopened.marketFreshness?.classification).toBe("CURRENT_FRESH_MARKET");
    expect(reopened.assessmentId).toBe(open.assessmentId);
    const evidence = adaptDeepTechnicalIntelligenceToEvidence(c1);
    expect(evidence.measurements.find((m) => m.id === "marketFreshness")?.value).toBe("CLOSED_MARKET_REFERENCE");
    expect(evidence.measurements.find((m) => m.id === "supportingCount")?.value).toBe(1);
    record("market-recovery", {
      open: open.marketFreshness, closed: c1.marketFreshness, repeatedClosed: c2.marketFreshness,
      reopened: reopened.marketFreshness, evidence,
    });
  });

  it.each([
    ["missing timestamp", { quoteTimestampUtc: null }, "CURRENT_FRESHNESS_UNCONFIRMED"],
    ["stale quote", { quoteStatus: "STALE", quoteFreshnessStatus: "STALE_TICK" }, "STALE_REFERENCE"],
    ["expired timestamp", { quoteTimestampUtc: Math.floor(Date.parse(AT) / 1000) - 181 }, "STALE_REFERENCE"],
    ["frozen clock", { brokerClockFrozen: true }, "CURRENT_FRESHNESS_UNCONFIRMED"],
    ["wrong symbol", { providerSymbol: "GBPUSD" }, "CURRENT_FRESHNESS_UNCONFIRMED"],
    ["future quote", { quoteTimestampUtc: Math.floor(Date.parse(AT) / 1000) + 60 }, "CURRENT_FRESHNESS_UNCONFIRMED"],
    ["unknown series freshness", { feedFreshness: null }, "CURRENT_FRESHNESS_UNCONFIRMED"],
  ] as Array<[string, Partial<HfmDtiMarketContext>, string]>)("%s does not establish current freshness", (name, patch, expected) => {
    const a = assess([structureBundle(true)], null, { marketContext: market(patch) });
    expect(a.marketFreshness?.classification).toBe(expected);
    expect(a.marketFreshness?.currentLiveEvidenceEligible).toBe(false);
    record(`freshness-${name}`, a.marketFreshness);
  });
});

describe("P13 separate controlled directional matrices", () => {
  it("covers representative instruments and timeframes across quality and evidence conditions", () => {
    const symbols = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD"];
    const tfs = Object.keys(STEP);
    const conditions = [
      "MULTIPLE_INDEPENDENT", "CONTROLLED_VALID", "CONTROLLED_WARNING", "BLOCKED",
      "CONFLICTING", "NEUTRAL", "MISSING", "INAPPLICABLE_QUALITY", "WRONG_SOURCE",
      "STALE", "HISTORICAL_CUTOFF", "PARTIAL_MTF",
    ];
    const rows: Record<string, unknown>[] = [];
    let index = 0;
    for (const condition of conditions) {
      for (let k = 0; k < 4; k++) {
        const symbol = symbols[k]!;
        const tf = tfs[index++ % tfs.length]!;
        for (const bull of [true, false]) {
          const d: Dir = bull ? "BULLISH" : "BEARISH";
          const o = flip(d);
          let b: any = structureBundle(bull, symbol, tf);
          let m: any = null;
          const extra: Record<string, unknown> = { providerSymbol: symbol, primaryTimeframe: tf };
          let expected: string = d;
          switch (condition) {
            case "MULTIPLE_INDEPENDENT":
              b = withMomentum(b, ud(d), symbol);
              m = mtf(ud(d), ud(d), ud(d), symbol);
              break;
            case "CONTROLLED_VALID":
              b = validControl(bull, symbol, tf);
              break;
            case "CONTROLLED_WARNING":
              b.integrity = { ...b.integrity, status: "WARNING" };
              break;
            case "BLOCKED":
              b.marketStructure.status = "BLOCKED";
              expected = "WITHHELD";
              break;
            case "CONFLICTING":
              b = withMomentum(b, ud(o), symbol);
              expected = "MIXED";
              break;
            case "NEUTRAL":
              b.marketStructure.bias = "RANGING";
              expected = "WITHHELD";
              break;
            case "MISSING":
              b = { timeframe: tf };
              expected = "WITHHELD";
              break;
            case "INAPPLICABLE_QUALITY":
              b.integrity = { ...b.integrity, status: "DEGRADED" };
              expected = "WITHHELD";
              break;
            case "WRONG_SOURCE":
              b.marketStructure.providerSymbol = symbol === "EURUSD" ? "GBPUSD" : "EURUSD";
              expected = "WITHHELD";
              break;
            case "STALE":
              b.tipCandleState = "STALE";
              expected = "WITHHELD";
              break;
            case "HISTORICAL_CUTOFF": {
              const series = candles(80, bull, symbol, tf);
              b = bundleFrom(series, symbol, tf);
              extra.evaluationScope = "HISTORICAL_AS_OF";
              extra.assessmentTimestamp = new Date(series[79]!.closeTimeSec * 1000).toISOString();
              expect(b.sourceObservationDigest).toBe(sourceObservationDigest(series));
              break;
            }
            case "PARTIAL_MTF":
              m = mtf(ud(d), "UNKNOWN", "UNKNOWN", symbol);
              break;
          }
          const a = JSON.parse(JSON.stringify(assess([b], m, extra)));
          const c = a.confluence.coverage;
          const counted = a.confluence.families.filter((f: any) => f.counted);
          const label = `${condition}/${symbol}/${tf}/${d}`;
          expect(a.analyticalDirection, label).toBe(expected);
          if (expected === d) {
            const expectedCount = condition === "MULTIPLE_INDEPENDENT" ? 3 : 1;
            expect(c.supportingCount, label).toBe(expectedCount);
            expect(c.opposingCount, label).toBe(0);
            expect(c.supportingWeight, label).toBeCloseTo(condition === "MULTIPLE_INDEPENDENT" ? 0.52 : 0.22, 12);
            expect(c.opposingWeight, label).toBe(0);
          } else {
            expect(a.supportingEvidence, label).toEqual([]);
            expect(c?.supportingCount ?? null, label).toBeNull();
            expect(c?.opposingCount ?? null, label).toBeNull();
          }
          if (condition === "CONTROLLED_VALID") expect(a.status, label).toBe("VALID");
          if (condition === "CONTROLLED_WARNING") expect(a.status, label).toBe("WARNING");
          if (condition === "WRONG_SOURCE") expect(a.status, label).toBe("BLOCKED");
          if (condition === "HISTORICAL_CUTOFF") {
            expect(a.marketFreshness.classification, label).toBe("HISTORICAL_REFERENCE");
            expect(a.latestRequiredUsableTimeSec, label).toBeLessThanOrEqual(Date.parse(String(extra.assessmentTimestamp)) / 1000);
          }
          expect(a.placesOrders).toBe(false);
          rows.push({
            evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY",
            condition, symbol, timeframe: tf, orientation: d,
            direction: a.analyticalDirection, conclusion: a.directionalConclusion,
            status: a.status, score: a.confluence.directionalScore, grade: a.confluence.grade,
            countedFamilies: counted.map((f: any) => ({ family: f.family, direction: f.direction, group: f.inputDependencyGroup })),
            supportingCount: c?.supportingCount ?? null, opposingCount: c?.opposingCount ?? null,
            supportingWeight: c?.supportingWeight ?? null, opposingWeight: c?.opposingWeight ?? null,
            coverage: c?.configuredCoverage ?? null,
            marketFreshness: a.marketFreshness?.classification ?? null,
            supportingEvidence: a.supportingEvidence, contradictingEvidence: a.contradictingEvidence,
            omittedEvidence: a.omittedEvidence ?? [], assertion: "PASS",
          });
        }
      }
    }
    save("controlled-matrices.json", rows);
    save("controlled-matrices.csv", csv(rows));
    expect(rows).toHaveLength(96);
    expect(new Set(rows.map((r) => r.timeframe)).size).toBe(12);
  });
});
