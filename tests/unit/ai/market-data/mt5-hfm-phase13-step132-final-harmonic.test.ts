/**
 * P13-F037 — consumer-specific harmonic effective eligibility.
 * Pipeline cases substitute the harmonic engine output inside the real orchestrator.
 */
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({ swap: null as null | ((h: any, input: any, real: (i: any) => any) => any) }));
vi.mock("../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/assess-harmonic-patterns.js", async (original) => {
  const actual = await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/assess-harmonic-patterns.js")>();
  const real = actual.assessMifHarmonicPatterns as (i: any) => any;
  return { ...actual, assessMifHarmonicPatterns: (i: any) => (hook.swap ? hook.swap(real(i), i, real) : real(i)) };
});
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index";
import { save } from "./fixtures/p13-targeted-helpers";
import { bind, clone, iso } from "./fixtures/p13-decision-time-fixtures";
import * as F from "./fixtures/p13-final-fixtures";

type A = any;
const records: A[] = [];
afterAll(() => save("p13-final-harmonic.json", { evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records }));
afterEach(() => { hook.swap = null; });

const live = F.harmonicCase();
const hist = F.harmonicCase(F.GARTLEY(), "HISTORICAL_AS_OF");
const bear = F.harmonicCase(F.GARTLEY_BEAR());

/** Resealed proof for states the engine itself never publishes. */
function reseal(h: A, edit: (x: A) => void): A {
  const x = clone(h);
  edit(x);
  const { assessmentId: _id, ...body } = x.evidence;
  const eligible = x.detections.filter((d: A) => mif.harmonicDetectionEligible(d));
  Object.assign(body, { detections: eligible, detectionCount: x.detections.length, eligible: eligible.length > 0,
    omittedDetectionIds: eligible.length ? [] : x.detections.map((d: A) => d.detectionIdentity) });
  x.inputIdentity = mif.harmonicDigest(body);
  x.assessmentId = `har:${x.inputIdentity}`;
  x.evidence = { ...clone(body), assessmentId: x.assessmentId };
  return x;
}
const mtfCtx = (harmonic: A, harmonicApplicability?: A): A =>
  mif.normalizeTimeframeContext({ timeframe: "H1", providerSymbol: "XAUUSD", harmonic, harmonicApplicability }, mif.MIF_POLICY_HFM_MTF_RELATIONSHIPS);
const dirs = (items: A[]) => items.map((i) => i.direction);

function expectRefused(t: A, label: string) {
  expect(t.eligible, label).toBe(false);
  expect(t.applicability, label).toMatchObject({ contract: "HARMONIC_CONSUMER_APPLICABILITY_V1", effectiveEligible: false, directionalUse: "NONE", referenceOnly: true });
  expect(t.applicability.withholdingReasons.length, label).toBeGreaterThan(0);
  for (const d of t.detections) expect(d, label).toMatchObject({ eligible: false, referenceOnly: true });
}

function refused(name: string, h: A, a: A, reason: string, before = JSON.stringify(h)) {
  const t = a.primarySnapshot.harmonicEvidence;
  const app = t.applicability;
  const ume = mif.adaptHarmonicsToEvidence(h, { applicability: app });
  const ctx = mtfCtx(h, app);
  records.push({ path: "DTI", case: name, outcome: a.harmonicOutcome, capability: a.capabilityMatrix.harmonicPatterns, applicability: app,
    ume: dirs(ume), mtf: ctx.harmonicOrientations });
  expect(a.harmonicOutcome, name).toBe("WITHHELD");
  expectRefused(t, name);
  expect(app.withholdingReasons, name).toContain(reason);
  expect(app.sourceEligible, name).toBe(h.evidence?.eligible === true);
  expect(t.detections.map((d: A) => d.lifecycle)).toEqual(h.detections.map((d: A) => d.lifecycle));
  expect(F.fam(a, "PATTERNS_FIB_HARMONIC").counted, name).toBe(false);
  if (!app.applicable) {
    expect(a.capabilityMatrix.harmonicPatterns, name).not.toBe("REUSED_AND_VERIFIED");
    expect(F.fam(a, "PATTERNS_FIB_HARMONIC").sourceAssessmentIds, name).not.toContain(h.assessmentId);
  }
  expect(dirs(ume).every((d) => d === "NEUTRAL"), name).toBe(true);
  expect(ctx.harmonicOrientations, name).toEqual([]);
  expect(ctx.direction, name).toBe("UNKNOWN");
  expect(JSON.stringify(h), name).toBe(before);
}

describe("P13-F037 DTI context", () => {
  it.each([["BULLISH", live, "UP"], ["BEARISH", bear, "DOWN"]] as const)("valid %s CONFIRMED", (dir, c, ud) => {
    const a = c.run();
    const t = a.primarySnapshot.harmonicEvidence;
    records.push({ path: "DTI", case: `valid-${dir}`, outcome: a.harmonicOutcome, applicability: t.applicability });
    expect(a.harmonicOutcome).toBe("CONFIRMED");
    expect(a.capabilityMatrix.harmonicPatterns).toBe("REUSED_AND_VERIFIED");
    expect(t.eligible).toBe(true);
    expect(t.applicability).toMatchObject({ consumer: "DTI", sourceEligible: true, applicable: true, effectiveEligible: true,
      directionalUse: dir, referenceOnly: false, graphBinding: "BOUND", qualityBinding: "BOUND", withholdingReasons: [] });
    expect(dirs(mif.adaptHarmonicsToEvidence(c.h, { applicability: t.applicability }))).toEqual([dir]);
    expect(mtfCtx(c.h, t.applicability).direction).toBe(ud);
    expect(F.fam(a, "PATTERNS_FIB_HARMONIC").counted).toBe(false);
  });

  it("valid NO_MATCH stays applicable without direction", () => {
    const c = F.harmonicCase(F.WAVE(), "HISTORICAL_AS_OF");
    const a = c.run();
    records.push({ path: "DTI", case: "no-match", outcome: a.harmonicOutcome, applicability: a.primarySnapshot.harmonicEvidence.applicability });
    expect(a.harmonicOutcome).toBe("NO_MATCH");
    expect(a.primarySnapshot.harmonicEvidence.applicability).toMatchObject({ applicable: true, effectiveEligible: false, withholdingReasons: ["NO_MATCH"] });
  });

  const ms = live.b.marketStructure;
  const tamper = (edit: (x: A) => void) => { const x = clone(live.h); edit(x); return x; };
  it.each<[string, () => [A, A], string]>([
    ["missing-graph", () => [live.h, live.run(live.h, { marketStructure: null })], "GRAPH_MISSING"],
    ["wrong-graph", () => [live.h, live.run(live.h, { marketStructure: { ...ms, canonicalSwingGraph: { ...ms.canonicalSwingGraph, graphIdentity: "other" } } })], "GRAPH_MISMATCH"],
    ["detached-quality", () => { const h = tamper((x) => { x.qualityRef.inputIdentity = "other"; }); return [h, live.run(h)]; }, "QUALITY_MISMATCH"],
    ["missing-quality", () => [live.h, live.run(live.h, { integrity: null })], "QUALITY_MISSING"],
    ["wrong-snapshot", () => [live.h, live.run(live.h, bind(live.candles.map((c) => ({ ...c, materialRevisionId: c.materialRevisionId + 1000 })), "XAUUSD"))], "SOURCE_SNAPSHOT_MISMATCH"],
    ["different-cutoff", () => [live.h, live.run(live.h, {}, { assessmentTimestamp: iso(live.cutoff + 5) })], "CUTOFF_MISMATCH"],
    ["historical-in-live", () => [hist.h, hist.run(hist.h, {}, { evaluationScope: "LIVE" })], "SCOPE_MISMATCH"],
    ["live-in-historical", () => [live.h, live.run(live.h, {}, { evaluationScope: "HISTORICAL_AS_OF" })], "SCOPE_MISMATCH"],
    ["stale", () => [live.h, live.run(live.h, { tipCandleState: "STALE" })], "STALE"],
    ["forged-detection", () => { const h = tamper((x) => { x.detections[0].orientation = "BEARISH"; }); return [h, live.run(h)]; }, "PROOF_ASSESSMENT_MISMATCH"],
    ["missing-causal-availability", () => { const h = reseal(live.h, (x) => { x.detections[0].usableUtc = null; }); return [h, live.run(h)]; }, "CAUSAL_AVAILABILITY_MISSING"],
    ["invalidated", () => { const h = reseal(live.h, (x) => { Object.assign(x.detections[0], { lifecycle: "INVALIDATED", eligible: false }); }); return [h, live.run(h)]; }, "LIFECYCLE_INVALIDATED"],
    ["forming", () => { const c = F.harmonicCase(F.afterD(2402.14)); return [c.h, c.run()]; }, "LIFECYCLE_FORMING"],
    ["failed", () => { const c = F.harmonicCase(F.afterD(2400)); return [c.h, c.run()]; }, "LIFECYCLE_FAILED"],
    ["non-convergent", () => { const c = F.harmonicCase(F.SHARK()); return [c.h, c.run()]; }, "PRZ_NOT_CONVERGENT"],
  ])("%s", (name, make, reason) => {
    const [h, a] = make();
    refused(name, h, a, reason);
  });

  it.each<[A, string, string, string]>([
    [{ ...live.h, providerId: "FXCM" }, "XAUUSD", "H1", "WRONG_PROVIDER"],
    [live.h, "EURUSD", "H1", "WRONG_SYMBOL"],
    [live.h, "XAUUSD", "H4", "WRONG_TIMEFRAME"],
  ])("identity mismatch %#", (h, symbol, tf, reason) => {
    const bundle = { ...live.b, timeframe: tf, harmonic: h };
    const a = live.run(h, { timeframe: tf }, { providerSymbol: symbol, primaryTimeframe: tf });
    expect(a.primarySnapshot ?? null).toBeNull();
    expect(a.harmonicOutcome).not.toBe("CONFIRMED");
    const app = mif.harmonicApplicability(bundle, symbol, live.at, "LIVE").consumer!;
    records.push({ path: "DTI", case: reason, status: a.status, applicability: app });
    expect(app.withholdingReasons).toContain(reason);
    expectRefused(mif.projectHarmonicEvidenceForConsumer(h, app), reason);
    expect(dirs(mif.adaptHarmonicsToEvidence(h, { applicability: app }))).toEqual(["NEUTRAL"]);
    expect(mtfCtx(h, app).harmonicOrientations).toEqual([]);
  });

  it("source stays valid in its own scope", () => {
    hist.run(hist.h, {}, { evaluationScope: "LIVE" });
    expect(hist.h.evidence.eligible).toBe(true);
    expect(mif.projectTypedHarmonicEvidence(hist.h)!.eligible).toBe(true);
    expect(hist.run().harmonicOutcome).toBe("CONFIRMED");
    expect(dirs(mif.adaptHarmonicsToEvidence(hist.h))).toEqual(["BULLISH"]);
    expect(dirs(mif.adaptHarmonicsToEvidence(hist.h, { applicability: { evaluationScope: "LIVE" } }))).toEqual(["NEUTRAL"]);
  });

  it("conflicting evidence is preserved as conflict", () => {
    const h = reseal(live.h, (x) => { x.detections.push({ ...clone(x.detections[0]), orientation: "BEARISH", detectionIdentity: "opposed" }); });
    const a = live.run(h);
    const app = a.primarySnapshot.harmonicEvidence.applicability;
    records.push({ path: "DTI", case: "conflict", outcome: a.harmonicOutcome, applicability: app });
    expect(app.directionalUse).toBe("CONFLICT");
    const ctx = mtfCtx(h, app);
    expect(ctx.direction).toBe("UNKNOWN");
    expect(ctx.harmonicOrientations.sort()).toEqual(["DOWN", "UP"]);
    expect(ctx.limitations.join()).toContain("conflicting pattern/harmonic");
    expect(F.fam(a, "PATTERNS_FIB_HARMONIC").counted).toBe(false);
  });

  it("a decision for another source is refused and narrowing never widens", () => {
    const app = live.run().primarySnapshot.harmonicEvidence.applicability;
    expectRefused(mif.projectHarmonicEvidenceForConsumer(bear.h, app), "other-source");
    const no = live.run(live.h, { marketStructure: null }).primarySnapshot.harmonicEvidence.applicability;
    expect(mif.narrowHarmonicApplicability(no, "UME").effectiveEligible).toBe(false);
    expectRefused(mif.rescopeHarmonicEvidence(mif.projectTypedHarmonicEvidence(live.h)!, "AI_CONTEXT"), "unproven");
  });
});

function deliver(name: string, r: A, extra: A[] = []) {
  const c = F.consumers(r, extra);
  const ctx = r._debugContext;
  const refs = r.evidenceRefs.filter((x: A) => x.family === "HARMONIC_PATTERN");
  const ume = c.ume.items.filter((x: A) => x.harmonicEvidence);
  const mifAi = F.findAll(c.mifAi, "harmonicEvidence");
  const charts = F.findAll(c.charts.packageObject, "harmonicEvidence");
  const pc: A = mif.mifPatternCompletionDetector.evaluate(ctx);
  const rv: A = mif.mifReversalDetector.evaluate(ctx);
  const mtf = ctx.mtfRelationships.contexts[0];
  records.push({ path: "PIPELINE", case: name, outcome: c.dti.harmonicOutcome, snapshot: r.timeframeSnapshots[0].harmonicEvidence.applicability,
    opportunity: ctx.harmonicApplicability, refs: refs.map((x: A) => x.presence), ume: ume.map((x: A) => [x.direction, x.harmonicEvidence.eligible]),
    mtf: mtf.harmonicOrientations, patternCompletion: pc.candidate?.direction ?? null, reversal: rv.candidate?.direction ?? null,
    candidates: r.detection?.candidates?.length ?? 0, mifAi: mifAi.map((x) => x.eligible), charts: charts.map((x) => x.eligible) });
  expect(refs.length).toBeGreaterThan(0);
  expect(ume.length).toBeGreaterThan(0);
  expect(mifAi.length).toBeGreaterThan(0);
  expect(charts.length).toBeGreaterThan(0);
  return { r, c, ctx, refs, ume, mifAi, charts, pc, rv, mtf };
}
function expectNoOpportunity(d: ReturnType<typeof deliver>, name: string) {
  expect(d.ctx.harmonicApplicability.effectiveEligible, name).toBe(false);
  for (const x of d.refs) { expect(x.presence, name).toBe("ABSENT"); expectRefused(x.harmonicEvidence, name); }
  for (const x of d.ume) { expect(x.direction, name).toBe("NEUTRAL"); expectRefused(x.harmonicEvidence, name); }
  for (const x of [...d.mifAi, ...d.charts]) expectRefused(x, name);
  expect(d.pc.candidate ?? null, name).toBeNull();
  expect(d.rv.candidate ?? null, name).toBeNull();
  expect(d.c.fusion.atoms.filter((x: A) => x.family === "PATTERNS"), name).toEqual([]);
}

describe("P13-F037 integrated production pipeline", () => {
  const valid = F.harmonicPipeline();
  it("valid LIVE evidence reaches every consumer", () => {
    const d = deliver("valid", valid);
    expect(d.c.dti.harmonicOutcome).toBe("CONFIRMED");
    for (const x of [valid.timeframeSnapshots[0].harmonicEvidence, d.mtf.harmonicEvidence, ...d.refs.map((x: A) => x.harmonicEvidence),
      ...d.ume.map((x: A) => x.harmonicEvidence), ...d.mifAi, ...d.charts]) expect(x.eligible).toBe(true);
    expect(d.pc.candidate.direction).toBe("BUY");
    expect(d.rv.candidate.direction).toBe("BUY");
  });

  it("historical run keeps analysis and withholds opportunity use", () => {
    const d = deliver("historical", F.harmonicPipeline(F.GARTLEY(), "HISTORICAL_AS_OF"));
    expect(d.c.dti.harmonicOutcome).toBe("CONFIRMED");
    expect(d.r.timeframeSnapshots[0].harmonicEvidence.eligible).toBe(true);
    expect(d.ctx.harmonic.evidence.eligible).toBe(true);
    expect(d.ctx.harmonicApplicability.withholdingReasons).toContain("LIVE_EVIDENCE_REQUIRED");
    expectNoOpportunity(d, "historical");
  });

  it.each<[string, NonNullable<typeof hook.swap>, string]>([
    ["historical-in-live", () => hist.h, "SCOPE_MISMATCH"],
    ["different-cutoff", (_h, i, real) => real({ ...i, assessmentTimestamp: iso(live.cutoff + 5) }), "CUTOFF_MISMATCH"],
    ["wrong-graph", () => bear.h, "GRAPH_MISMATCH"],
    ["detached-quality", (h) => ({ ...h, qualityRef: { ...h.qualityRef, inputIdentity: "other" } }), "QUALITY_MISMATCH"],
    ["missing-graph", (_h, i, real) => real({ ...i, graph: null }), "GRAPH_MISSING"],
  ])("%s inside the orchestrator", (name, swap, reason) => {
    hook.swap = swap;
    const d = deliver(name, F.harmonicPipeline());
    expect(d.c.dti.harmonicOutcome).toBe("WITHHELD");
    expect(d.c.dti.capabilityMatrix.harmonicPatterns).not.toBe("REUSED_AND_VERIFIED");
    expectRefused(d.r.timeframeSnapshots[0].harmonicEvidence, name);
    expect(d.ctx.harmonicApplicability.withholdingReasons).toContain(reason);
    expect(d.mtf.harmonicOrientations).toEqual([]);
    expectNoOpportunity(d, name);
  }, 60_000);

  it("closed market and non-confirmed lifecycles", () => {
    expectNoOpportunity(deliver("closed", F.harmonicPipeline(F.GARTLEY(), "LIVE", { closed: true })), "closed");
    expectNoOpportunity(deliver("forming", F.harmonicPipeline(F.afterD(2402.14))), "forming");
    expectNoOpportunity(deliver("failed", F.harmonicPipeline(F.afterD(2400))), "failed");
  }, 60_000);

  it("caller-supplied items must match this run", () => {
    const ids = { analysisId: "final-snapshot", snapshotId: "final-snapshot" };
    const foreign = mif.adaptHarmonicsToEvidence(bear.h, ids);
    expect(dirs(foreign)).toEqual(["BEARISH"]);
    expectNoOpportunity(deliver("foreign-extra", F.harmonicPipeline(F.GARTLEY(), "HISTORICAL_AS_OF"), foreign), "foreign-extra");
    const own = mif.adaptHarmonicsToEvidence(valid._debugContext.harmonic, ids);
    const c = F.consumers(valid, own);
    expect(c.fusion.atoms.some((x: A) => x.family === "PATTERNS" && x.side === "BUY")).toBe(true);
    const raw = { ...own[0], harmonicEvidence: mif.projectTypedHarmonicEvidence(valid._debugContext.harmonic) };
    const f: A = mif.fuseHfmDirectionalBias({ symbol: "XAUUSD", timeframe: "H1", generatedAt: live.at, scenarioPackage: null,
      evidencePackage: { ...c.ume, items: [raw] } } as never);
    expect(f.atoms.filter((x: A) => x.family === "PATTERNS")).toEqual([]);
  });
});
