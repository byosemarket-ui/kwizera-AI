/**
 * P13-F035 — DTI_PRESSURE_INDEPENDENCE_V1. A6 and A7 come from the production engines.
 * Expected scores are derived from the approved weights: momentum 0.10, pressure 0.10.
 */
import { afterAll, describe, expect, it } from "vitest";
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index";
import { save } from "./fixtures/p13-targeted-helpers";
import { bind, iso } from "./fixtures/p13-decision-time-fixtures";
import { dti, engines, fam, gate, measure, pressureRows, strict, type A } from "./fixtures/p13-final-fixtures";

const records: A[] = [];
afterAll(() => save("p13-final-pressure.json", { evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records }));

const e = engines(pressureRows("BUY"));
const sell = engines(pressureRows("SELL"));
const mild = engines(pressureRows("BUY_MILD"));
type E = typeof e;
const a6Of = (x: E, over: A): A => mif.assessMifPriceDisplacement({ ...x.input, ...strict, ...over });
const momOf = (x: E): A => mif.assessMifMomentum({ ...x.input, ...strict });

function binding(x: E, a6: A = x.a6, over: A = {}): A {
  return mif.buildDtiCandleBodyBinding({
    providerSymbol: "XAUUSD", timeframe: "H1", server: "fixture", evaluationScope: "LIVE", assessmentTimestamp: iso(x.at),
    sourceObservationDigest: x.bundle.sourceObservationDigest, displacement: a6, pressure: x.a7, ...over,
  });
}
function claim(x: E, owner: A, over: A = {}): A {
  return {
    contract: "DTI_CANDLE_BODY_DEPENDENCY_V1", dependencyGroup: "candle_body_proxy", rule: "COUNTED_DUPLICATE",
    ownerFamily: "MOMENTUM", ownerAssessmentId: owner.assessmentId, sharedEvidence: "PRICE_DISPLACEMENT",
    sharedInputIdentity: x.a6.inputIdentity, providerId: "HFM_MT5", server: "fixture", providerSymbol: "XAUUSD",
    timeframe: "H1", evaluationScope: "LIVE", cutoffSec: x.at, qualityInputIdentity: x.a7.qualityRef.inputIdentity,
    consumedSeriesContentIdentity: x.a7.consumedSeriesContentIdentity, admissionLineageIdentity: x.a7.admissionLineageIdentity,
    observationRevisionKey: x.a7.lastConfirmedClosedRevisionKey, sourceObservationDigest: x.bundle.sourceObservationDigest, ...over,
  };
}
function rec(name: string, a: A): A {
  const f = fam(a);
  const c = a.confluence.coverage;
  records.push({
    case: name, direction: a.analyticalDirection, score: a.confluence.directionalScore, agreement: a.agreementState,
    counted: f.counted, skipReason: f.skipReason, independent: c.independentDependencyGroupCount, coverage: c.configuredCoverage,
    supporting: c.supportingCount, opposing: c.opposingCount, decisionUsableTimeSec: a.decisionUsableTimeSec,
    assessmentId: a.assessmentId, decision: a.pressureIndependence,
  });
  expect(a.pressureIndependenceSemantics, name).toBe("DTI_PRESSURE_INDEPENDENCE_V1");
  expect(a.pressureIndependence, name).toMatchObject({ evidenceNature: "MATHEMATICAL_PRESSURE_PROXY", isAggressorSideVolume: false });
  expect(a.pressureIndependence.displacement.ownsCountedVote, name).toBe(false);
  expect(a.confluence.families, name).toHaveLength(7);
  expect(f.weight, name).toBe(0.1);
  return a.pressureIndependence;
}
function counted(name: string, a: A, dir = "BULLISH"): A {
  const p = rec(name, a);
  expect(p, name).toMatchObject({ outcome: "COUNTED", reasonCode: "PRESSURE_COUNTED_INDEPENDENT", countedOwner: null });
  expect(fam(a), name).toMatchObject({ counted: true, direction: dir, skipReason: null });
  return p;
}
function withheld(name: string, a: A, code: string): A {
  const p = rec(name, a);
  expect(p, name).toMatchObject({ outcome: "WITHHELD", reasonCode: code });
  expect(fam(a).counted, name).toBe(false);
  return p;
}

describe("P13-F035 A6 alone never suppresses A7", () => {
  it("fixtures are genuine engine output", () => {
    expect(e.a6).toMatchObject({ displacementKind: "BULLISH_DISPLACEMENT", confirmed: true });
    expect(sell.a6).toMatchObject({ displacementKind: "BEARISH_DISPLACEMENT", confirmed: true });
    expect(mild.a6.displacementKind).toBe("NO_DISPLACEMENT");
  });

  it.each([
    ["bullish", e, "BULLISH", 1], ["bearish", sell, "BEARISH", -1],
  ] as const)("genuine confirmed displacement with eligible %s A7", (name, x, dir, sign) => {
    const a = x.run({ priceDisplacement: x.a6, candleBodyBinding: binding(x) });
    const p = counted(`confirmed-${name}`, a, dir);
    expect(p.displacement).toMatchObject({ binding: "BOUND", reasons: ["A6_BOUND_NO_COUNTED_VOTE"] });
    expect(p.binding).toMatchObject({ providerId: "HFM_MT5", server: "fixture", providerSymbol: "XAUUSD", timeframe: "H1",
      evaluationScope: "LIVE", cutoffSec: x.at, materialRevisionBinding: "ORCHESTRATOR_BOUND" });
    expect(a.analyticalDirection).toBe(dir);
    expect(a.confluence.directionalScore).toBe(sign);
    expect(a.confluence.coverage).toMatchObject({ independentDependencyGroupCount: 1, supportingCount: 1, opposingCount: 0, supportReference: dir });
    expect(a.confluence.coverage.configuredCoverage).toBeCloseTo(0.1, 10);
    expect(a.confluence.singleSourceLimitation).toBe(true);
    expect(a.confluence.isWinProbability).toBe(false);
    expect(a.capabilityMatrix.buyerSellerPressure).toBe("REUSED_AND_VERIFIED");
    expect(a.decisionUsableTimeSec).toBe(x.rows[39].closeTimeSec);
    expect(a.confluence).toEqual(x.run().confluence);
  });

  it("genuine NO_DISPLACEMENT", () => {
    expect(counted("no-displacement", mild.run({ priceDisplacement: mild.a6 })).displacement.reasons).toEqual(["A6_NO_DISPLACEMENT_NO_COUNTED_VOTE"]);
  });

  it("genuine PROVISIONAL", () => {
    const rows = e.rows.map((c, i) => (i === 39 ? { ...c, candleState: "FORMING" } : c));
    const args = { ...e.input, candles: rows };
    const a6: A = mif.assessMifPriceDisplacement({ ...args, quality: gate(mif.assessMifDataIntegrity(args)) });
    expect(a6).toMatchObject({ status: "PROVISIONAL", provisional: true });
    expect(counted("provisional", e.run({ priceDisplacement: a6 })).displacement).toMatchObject({ binding: "REJECTED", reasons: ["A6_PROVISIONAL"] });
  });

  it("genuine DEGRADED", () => {
    const a6 = a6Of(e, { quality: gate({ ...e.quality.assessment, status: "DEGRADED" }) });
    expect(a6.status).toBe("DEGRADED");
    expect(counted("degraded", e.run({ priceDisplacement: a6 })).displacement).toMatchObject({ binding: "REJECTED", reasons: ["A6_DEGRADED"] });
  });

  const other = engines(e.rows.map((c, i) => (i === 3 ? { ...c, high: c.high + 0.1 } : c)));
  const revised = engines(e.rows.map((c, i) => (i === 39
    ? { ...c, availableAtUtcSec: c.availableAtUtcSec + 5, availableAt: iso(c.availableAtUtcSec + 5), materialRevisionAvailableAtUtcSec: c.availableAtUtcSec + 5 } : c)));
  const short = e.rows.slice(-2);
  const shortArgs = { ...e.input, candles: short };
  it.each<[string, () => A, string]>([
    ["missing", () => null, "A6_ABSENT"],
    ["empty", () => ({}), "A6_MALFORMED"],
    ["blocked", () => a6Of(e, { quality: null }), "A6_BLOCKED"],
    ["insufficient", () => a6Of(e, { candles: short, quality: gate(mif.assessMifDataIntegrity(shortArgs)) }), "A6_INSUFFICIENT_DATA"],
    ["wrong-provider", () => ({ ...e.a6, providerId: "FXCM" }), "A6_WRONG_PROVIDER"],
    ["wrong-symbol", () => ({ ...e.a6, providerSymbol: "EURUSD" }), "A6_WRONG_SYMBOL"],
    ["wrong-timeframe", () => ({ ...e.a6, timeframe: "H4" }), "A6_WRONG_TIMEFRAME"],
    ["wrong-contract", () => ({ ...e.a6, contractVersion: "0.0.1" }), "A6_INCOMPATIBLE_CONTRACT"],
    ["malformed-kind", () => ({ ...e.a6, displacementKind: "??" }), "A6_MALFORMED"],
    ["other-series", () => other.a6, "A6_WRONG_SOURCE_SERIES"],
    ["other-revision", () => revised.a6, "A6_WRONG_REVISION"],
    ["other-cutoff", () => engines(e.rows, e.at - 30).a6, "A6_WRONG_CUTOFF"],
    ["other-quality", () => ({ ...e.a6, qualityRef: { ...e.a6.qualityRef, inputIdentity: "other" } }), "A6_WRONG_QUALITY"],
    ["detached-quality", () => ({ ...e.a6, qualityRef: null }), "A6_DETACHED_QUALITY"],
    ["detached-source", () => ({ ...e.a6, consumedSeriesContentIdentity: null }), "A6_DETACHED_SOURCE"],
    ["stale", () => engines(pressureRows("BUY", e.rows[0].openTimeSec - 3600), e.at).a6, "A6_STALE"],
  ])("%s A6 has no authority", (name, make, reason) => {
    const a6 = make();
    expect(counted(name, e.run({ priceDisplacement: a6 })).displacement.reasons).toContain(reason);
    // Even a counted vote carrying that identity cannot deduplicate through rejected A6.
    if (a6?.assessmentId && a6.assessmentId !== e.a6.assessmentId || name.startsWith("wrong") || name.includes("quality") || name.startsWith("detached")) {
      const momentum = { ...momOf(e), assessmentId: a6.assessmentId };
      const a = e.run({ priceDisplacement: a6, momentum });
      expect(fam(a, "MOMENTUM").counted).toBe(true);
      counted(`${name}-shared-id`, a);
    }
  });

  it("A6 from another orchestrated snapshot", () => {
    const b = { ...binding(e), displacementInputIdentity: "other" };
    expect(counted("other-snapshot", e.run({ priceDisplacement: e.a6, candleBodyBinding: b })).displacement.reasons).toEqual(["A6_WRONG_SNAPSHOT"]);
  });
});

describe("P13-F035 proven duplication counts once", () => {
  const mom = momOf(e);
  const run = (over: A = {}) => e.run({ priceDisplacement: e.a6, momentum: mom, candleBodyBinding: binding(e), ...over });

  it("agreeing momentum and pressure count as two sources", () => {
    const a = run();
    counted("agreeing", a);
    expect(a.confluence.coverage.independentDependencyGroupCount).toBe(2);
    expect(a.confluence.coverage.configuredCoverage).toBeCloseTo(0.2, 10);
  });

  it.each(["PRICE_DISPLACEMENT", "BUYER_SELLER_PRESSURE"])("verified claim via %s", (sharedEvidence) => {
    const c = claim(e, mom, { sharedEvidence, sharedInputIdentity: sharedEvidence === "PRICE_DISPLACEMENT" ? e.a6.inputIdentity : e.a7.inputIdentity });
    const a = run({ candleBodyDependencyClaims: [c] });
    expect(rec(`claim-${sharedEvidence}`, a)).toMatchObject({ outcome: "DEDUPLICATED", reasonCode: "PRESSURE_DEDUPLICATED_COUNTED_EVIDENCE",
      countedOwner: { family: "MOMENTUM", basis: "VERIFIED_CLAIM" } });
    expect(fam(a)).toMatchObject({ counted: false, skipReason: "counted_candle_body_duplicate" });
    expect(a.confluence.coverage).toMatchObject({ independentDependencyGroupCount: 1, duplicateExclusionCount: 1 });
    expect(a.decisionTimeDependencies.find((d: A) => d.family === "BUYER_SELLER_PRESSURE")).toMatchObject({ role: "MATERIAL_EXCLUSION" });
    expect(run({ candleBodyDependencyClaims: [c, { ...c }] }).assessmentId).toBe(a.assessmentId);
    expect(run().assessmentId).not.toBe(a.assessmentId);
  });

  it("shared source identity on a counted vote", () => {
    for (const id of [e.a6.assessmentId, e.a7.assessmentId]) {
      const a = run({ momentum: { ...mom, assessmentId: id } });
      expect(rec("shared-identity", a).countedOwner).toEqual({ family: "MOMENTUM", basis: "SHARED_SOURCE_IDENTITY" });
    }
    counted("shared-identity-uncounted", run({ momentum: { ...mom, assessmentId: e.a6.assessmentId, direction: "FLAT" } }));
  });

  it.each<[A, string]>([
    [{ providerId: "FXCM" }, "CLAIM_WRONG_PROVIDER"], [{ providerSymbol: "EURUSD" }, "CLAIM_WRONG_SYMBOL"],
    [{ timeframe: "H4" }, "CLAIM_WRONG_TIMEFRAME"], [{ evaluationScope: "HISTORICAL_AS_OF" }, "CLAIM_WRONG_SCOPE"],
    [{ cutoffSec: e.at - 1 }, "CLAIM_WRONG_CUTOFF"], [{ server: "other" }, "CLAIM_WRONG_SERVER"],
    [{ qualityInputIdentity: "x" }, "CLAIM_WRONG_QUALITY"], [{ consumedSeriesContentIdentity: "x" }, "CLAIM_WRONG_SOURCE_SERIES"],
    [{ sourceObservationDigest: "x" }, "CLAIM_WRONG_REVISION"], [{ observationRevisionKey: "x" }, "CLAIM_WRONG_REVISION"],
    [{ sharedInputIdentity: "x" }, "CLAIM_WRONG_SHARED_EVIDENCE"], [{ ownerAssessmentId: "x" }, "CLAIM_OWNER_NOT_COUNTED"],
  ])("unproven claim %o is rejected", (over, reason) => {
    expect(counted(reason, run({ candleBodyDependencyClaims: [claim(e, mom, over)] })).rejectedClaims).toEqual([reason]);
  });

  it("claims need an orchestrator binding and a confirmed bound A6", () => {
    expect(counted("claim-unbound", run({ candleBodyBinding: null, candleBodyDependencyClaims: [claim(e, mom)] })).rejectedClaims).toEqual(["CLAIM_BINDING_UNPROVEN"]);
    expect(counted("claim-no-a6", run({ priceDisplacement: null, candleBodyDependencyClaims: [claim(e, mom)] })).rejectedClaims).toEqual(["CLAIM_A6_NOT_BOUND"]);
    const m = momOf(mild);
    const a = mild.run({ priceDisplacement: mild.a6, momentum: m, candleBodyBinding: binding(mild), candleBodyDependencyClaims: [claim(mild, m)] });
    expect(counted("claim-no-displacement", a).rejectedClaims).toEqual(["CLAIM_A6_NO_CONFIRMED_DISPLACEMENT"]);
  });

  it.each<[string, A]>([
    ["not-array", { group: "x" }], ["null-entry", [null]], ["empty-entry", [{}]],
    ["unknown-group", [claim(e, mom, { dependencyGroup: "everything" })]],
    ["unapproved-rule", [claim(e, mom, { rule: "EXCLUSIVE_RESERVATION" })]],
    ["a6-owner", [claim(e, mom, { ownerFamily: "PRICE_DISPLACEMENT" })]],
  ])("malformed dependency metadata %s fails closed", (name, claims) => {
    withheld(`malformed-${name}`, run({ candleBodyDependencyClaims: claims }), "PRESSURE_WITHHELD_MALFORMED_DEPENDENCY");
  });

  it("reordered claims and bundles are order independent", () => {
    const c1 = claim(e, mom, { server: "x" }), c2 = claim(e, mom, { cutoffSec: 5 });
    expect(run({ candleBodyDependencyClaims: [c1, c2] }).assessmentId).toBe(run({ candleBodyDependencyClaims: [c2, c1] }).assessmentId);
    const b1 = { ...e.bundle, priceDisplacement: e.a6 };
    const b2 = { timeframe: "H4", tipCandleState: "CLOSED" };
    expect(dti([b1, b2], e.at).assessmentId).toBe(dti([b2, b1], e.at).assessmentId);
  });
});

describe("P13-F035 A7 eligibility and conflict", () => {
  it("neutral A7 is excluded", () => {
    const n = engines(pressureRows("NEUTRAL"));
    expect(rec("neutral", n.run({ priceDisplacement: n.a6 }))).toMatchObject({ outcome: "EXCLUDED", reasonCode: "PRESSURE_EXCLUDED_NON_DIRECTIONAL" });
  });
  it("ineligible A7 stays withheld with or without A6", () => {
    for (const priceDisplacement of [null, e.a6]) {
      withheld("missing-a7", e.run({ priceDisplacement, buyerSellerPressure: null }), "PRESSURE_WITHHELD_MISSING");
      withheld("stale-a7", e.run({ priceDisplacement }, { assessmentTimestamp: iso(e.at + 86400) }), "PRESSURE_WITHHELD_NOT_CURRENT");
      withheld("closed-a7", e.run({ priceDisplacement, buyerSellerPressure: e.a7With("MARKET_CLOSED", "MARKET_CLOSED") }), "PRESSURE_WITHHELD_NOT_CURRENT");
      withheld("blocked-a7", e.run({ priceDisplacement, buyerSellerPressure: { ...e.a7, status: "BLOCKED" } }), "PRESSURE_WITHHELD_INELIGIBLE");
      withheld("detached-a7", e.run({ priceDisplacement, buyerSellerPressure: { ...e.a7, qualityRef: null } }), "PRESSURE_WITHHELD_INELIGIBLE");
    }
  });
  it("contradicting A7 produces honest conflict", () => {
    const a = e.run({ priceDisplacement: e.a6, momentum: { ...momOf(e), direction: "DOWN" } });
    counted("contradicting", a);
    expect(a.analyticalDirection).toBe("MIXED");
    expect(a.agreementState).toBe("CONFLICT");
    expect(a.confluence.directionalScore).toBeCloseTo(0, 10);
    expect(a.confluence.coverage).toMatchObject({ bullishCount: 1, bearishCount: 1, supportingCount: null, opposingCount: null });
  });
  it("repeated evidence counts once and conflicting repeats are blocked", () => {
    const b = { ...e.bundle, priceDisplacement: e.a6 };
    expect(dti([b, { ...b }], e.at).confluence.coverage.independentDependencyGroupCount).toBe(1);
    const c = { ...b, buyerSellerPressure: sell.a7 };
    for (const list of [[b, c], [c, b]]) expect(dti(list, e.at).status).toBe("BLOCKED");
  });
  it("historical-as-of evaluation", () => {
    const b = binding(e, e.a6, { evaluationScope: "HISTORICAL_AS_OF" });
    const a = e.run({ priceDisplacement: e.a6, candleBodyBinding: b }, { evaluationScope: "HISTORICAL_AS_OF" });
    expect(counted("historical", a).binding).toMatchObject({ evaluationScope: "HISTORICAL_AS_OF", materialRevisionBinding: "ORCHESTRATOR_BOUND" });
    expect(a.decisionUsableTimeSec).toBeLessThanOrEqual(e.at);
    const wrong = e.run({ priceDisplacement: e.a6, candleBodyBinding: binding(e) }, { evaluationScope: "HISTORICAL_AS_OF" });
    expect(counted("historical-live-binding", wrong).displacement.reasons).toEqual(["A6_WRONG_SNAPSHOT"]);
  });
  it("deterministic and stable across live request time", () => {
    const o = { priceDisplacement: e.a6, candleBodyBinding: binding(e) };
    expect(e.run(o)).toEqual(e.run(o));
    const later = engines(e.rows, e.at + 20);
    expect(later.run({ priceDisplacement: later.a6, candleBodyBinding: binding(later) }).assessmentId).toBe(e.run(o).assessmentId);
    expect(bind(e.rows, "XAUUSD").sourceObservationDigest).toBe(e.bundle.sourceObservationDigest);
  });
  it("legacy records stay readable and are not reinterpreted", () => {
    const a = e.run();
    const { pressureIndependence: _p, pressureIndependenceSemantics: _s, ...legacy } = a;
    expect(mif.projectDeepTechnicalPressure(legacy)).toMatchObject({ semantics: "LEGACY_OR_UNAVAILABLE", reasonCode: "LEGACY_OR_UNAVAILABLE" });
    const item = mif.adaptDeepTechnicalIntelligenceToEvidence(legacy);
    expect(measure(item, "pressureDecision")).toBe("LEGACY_OR_UNAVAILABLE");
    expect(mif.readDeepTechnicalDecision(item).pressure.semantics).toBe("LEGACY_OR_UNAVAILABLE");
    expect(mif.readDeepTechnicalDecision({}).pressure.reasonCode).toBe("LEGACY_OR_UNAVAILABLE");
    expect(item.direction).toBe("BULLISH");
  });
});
