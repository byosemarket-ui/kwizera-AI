/** P13-F038 — fail-closed DTI reuse and stored readback. */
import { Readable } from "node:stream";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ run: null as any, dispatched: [] as any[] }));
vi.mock("../../../../ai/market-data/mt5-hfm/mif/production-integration/persistence/storage.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/production-integration/persistence/storage.js")>(),
  getMifOpportunityStorage: () => ({
    getRun: async () => io.run, getRankingRun: async () => null, listProbabilityAssessments: async () => ({ items: [] }),
    listAiMarketReasoning: async () => ({ items: [] }), persistAiMarketReasoning: async () => undefined,
  }),
}));
vi.mock("../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js")>(),
  runMifAiMarketReasoning: async (input: any) => {
    io.dispatched.push(input.result);
    return { reasoningRunId: "rr", status: "SUCCESS", candidateId: null, doesNotApproveAiReasoning: true };
  },
}));
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index";
import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";
import { save } from "./fixtures/p13-targeted-helpers";
import { bind, engineBundle, iso } from "./fixtures/p13-decision-time-fixtures";
import { dti, pipeline, trend, type A } from "./fixtures/p13-final-fixtures";

const records: A[] = [];
afterAll(() => save("p13-final-reuse.json", { evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records }));
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

const END = Date.parse("2024-02-01T00:00:00.000Z") / 1000;
const AT = END + 600;
const rows = trend("H1", END, true, 80);
const b: A = engineBundle(rows, AT);
const H = { providerSymbol: "EURUSD", evaluationScope: "HISTORICAL_AS_OF" };
const h = dti(b, AT, H);
const l = dti(b, AT, { providerSymbol: "EURUSD" });
const fbRows = rows.map((c) => ({ ...c, revisionAvailabilityAuthority: "COMPARABLE_UTC_CLOSE_FALLBACK" }));
const fb = dti({ ...b, ...bind(fbRows) }, AT, H);
const revs = [...new Set(h.decisionTimeDependencies.flatMap((d: A) => d.materialRevisionIds))] as string[];

function decide(name: string, a: A, at: A, reason: string, expected?: A) {
  const r = mif.deepTechnicalReuseDecision(a, at, expected);
  records.push({ case: name, ...r });
  expect(r, name).toEqual({ reusable: reason === "DECISION_AVAILABLE", reason });
}
const OK = "DECISION_AVAILABLE";

describe("P13-F038 reuse guard", () => {
  it("valid references and exact boundaries", () => {
    expect(h.decisionTimeAuthority).toBe("KNOWN");
    decide("valid-historical", h, AT + 1, OK);
    decide("valid-live", l, AT, OK);
    decide("on-cutoff", h, AT, OK);
    decide("on-availability", l, l.decisionUsableTimeSec, OK);
    decide("json-roundtrip", JSON.parse(JSON.stringify(h)), AT, OK);
    decide("matching-expectation", h, AT, OK, { providerSymbol: "EURUSD", primaryTimeframe: "H1", evaluationScope: "HISTORICAL_AS_OF",
      assessmentId: h.assessmentId, sourceObservationDigest: h.sourceObservationDigest, policyHash: h.policyHash, materialRevisionIds: revs });
  });

  const dep0 = (o: A) => ({ ...h, decisionTimeDependencies: [{ ...h.decisionTimeDependencies[0], ...o }, ...h.decisionTimeDependencies.slice(1)] });
  it.each<[string, A, A, string]>([
    ["null", null, AT, "LEGACY_OR_UNAVAILABLE"],
    ["undefined", undefined, AT, "LEGACY_OR_UNAVAILABLE"],
    ["legacy", { assessmentId: "dti:old", latestRequiredUsableTimeSec: END }, AT, "LEGACY_OR_UNAVAILABLE"],
    ["missing-contract", { ...h, decisionTimeContractVersion: undefined }, AT, "DECISION_TIME_CONTRACT_MISSING"],
    ["unknown-contract", { ...h, decisionTimeContractVersion: "DTI_DECISION_TIME_V9" }, AT, "DECISION_TIME_CONTRACT_UNSUPPORTED"],
    ["unknown-authority", { ...h, decisionTimeAuthority: "TRUST_ME" }, AT, "DECISION_TIME_AUTHORITY_UNSUPPORTED"],
    ["unknown-required", { ...h, decisionTimeAuthority: "UNKNOWN_REQUIRED_AUTHORITY" }, AT, "UNKNOWN_REQUIRED_AUTHORITY"],
    ["missing-time", { ...h, decisionUsableTimeSec: undefined }, AT, "DECISION_USABLE_TIME_INVALID"],
    ["nan-time", { ...h, decisionUsableTimeSec: NaN }, AT, "DECISION_USABLE_TIME_INVALID"],
    ["inf-time", { ...h, decisionUsableTimeSec: Infinity }, AT, "DECISION_USABLE_TIME_INVALID"],
    ["string-time", { ...h, decisionUsableTimeSec: String(END) }, AT, "DECISION_USABLE_TIME_INVALID"],
    ["inconsistent-time", { ...h, latestRequiredUsableTimeSec: 5 }, AT, "DECISION_TIME_INCONSISTENT"],
    ["invalid-ts", { ...h, assessmentTimestamp: "not-a-date" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["empty-ts", { ...h, assessmentTimestamp: "" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["missing-ts", { ...h, assessmentTimestamp: undefined }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["malformed-ts", { ...h, assessmentTimestamp: "1" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["impossible-date", { ...h, assessmentTimestamp: "2023-02-30T00:00:00Z" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["zoneless-ts", { ...h, assessmentTimestamp: "2024-01-01T00:00:00" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["invalid-live-ts", { ...l, assessmentTimestamp: "nope" }, AT, "ASSESSMENT_TIMESTAMP_INVALID"],
    ["invalid-scope", { ...h, evaluationScope: 7 }, AT, "EVALUATION_SCOPE_INVALID"],
    ["missing-scope", { ...h, evaluationScope: undefined }, AT, "EVALUATION_SCOPE_INVALID"],
    ["unsupported-scope", { ...h, evaluationScope: "RETROSPECTIVE" }, AT, "EVALUATION_SCOPE_UNSUPPORTED"],
    ["nan-boundary", h, NaN, "REUSE_BOUNDARY_INVALID"],
    ["inf-boundary", h, Infinity, "REUSE_BOUNDARY_INVALID"],
    ["missing-boundary", h, undefined, "REUSE_BOUNDARY_INVALID"],
    ["after-own-cutoff", { ...h, assessmentTimestamp: iso(END - 3600) }, AT, "DECISION_AFTER_OWN_CUTOFF"],
    ["before-availability", h, h.decisionUsableTimeSec - 1, "BEFORE_DECISION_AVAILABILITY"],
    ["before-cutoff", h, AT - 1, "BEFORE_EVALUATION_CUTOFF"],
    ["old-policy", { ...h, pressureIndependenceSemantics: undefined }, AT, "POLICY_SEMANTICS_MISMATCH"],
    ["old-dti-contract", { ...h, contractVersion: "1.0.0" }, AT, "DTI_CONTRACT_UNSUPPORTED"],
    ["foreign-provider", { ...h, providerId: "FXCM" }, AT, "SOURCE_IDENTITY_INVALID"],
    ["foreign-dependency", dep0({ providerSymbol: "GBPUSD" }), AT, "SOURCE_IDENTITY_MISMATCH"],
    ["no-dependencies", { ...h, decisionTimeDependencies: [] }, AT, "DECISION_TIME_INCONSISTENT"],
    ["retrospective", fb, AT, "RETROSPECTIVE_AVAILABILITY_NOT_POINT_IN_TIME"],
    ["retrospective-stripped", { ...fb, decisionTimeQualifications: [] }, AT, "RETROSPECTIVE_AVAILABILITY_NOT_POINT_IN_TIME"],
  ])("%s", (name, a, at, reason) => decide(name, a, at, reason));

  it.each<[A, string]>([
    [{ sourceObservationDigest: "changed" }, "REVISION_IDENTITY_MISMATCH"],
    [{ materialRevisionIds: ["changed"] }, "REVISION_IDENTITY_MISMATCH"],
    [{ policyHash: "changed" }, "POLICY_SEMANTICS_MISMATCH"],
    [{ providerSymbol: "GBPUSD" }, "SOURCE_IDENTITY_MISMATCH"],
    [{ primaryTimeframe: "H4" }, "SOURCE_IDENTITY_MISMATCH"],
    [{ evaluationScope: "LIVE" }, "SOURCE_IDENTITY_MISMATCH"],
    [{ assessmentId: "dti:other" }, "ASSESSMENT_IDENTITY_MISMATCH"],
  ])("expectation %o", (x, reason) => decide(Object.keys(x)[0]!, h, AT, reason, x));

  it("retrospective evidence is labelled and wall clock is never consulted", () => {
    expect(mif.deepTechnicalReuseClass(fb)).toBe("RETROSPECTIVE_ONLY");
    expect(mif.deepTechnicalReuseClass(h)).toBe("REUSABLE_AT_OR_AFTER_BOUNDARY");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2099-01-01"));
    decide("no-wall-clock", { ...h, assessmentTimestamp: undefined }, AT, "ASSESSMENT_TIMESTAMP_INVALID");
  });
});

describe("P13-F038 stored run readback", () => {
  const stored = (historical = false, series = rows): A => {
    const { _debugContext, ...r } = pipeline({ H1: series }, AT, { historical });
    return JSON.parse(JSON.stringify(r));
  };
  const run = stored();
  const edit = (o: A, r = run): A => ({ ...r, deepTechnicalIntelligence: { ...r.deepTechnicalIntelligence, ...o } });

  it("intact and honestly unproven records pass unchanged", () => {
    expect(run.deepTechnicalIntelligence.decisionTimeAuthority).toBe("KNOWN");
    for (const r of [run, stored(true), stored(true, fbRows), edit({ pressureIndependenceSemantics: undefined }),
      edit({ decisionTimeAuthority: "UNKNOWN_REQUIRED_AUTHORITY", decisionUsableTimeSec: null, latestRequiredUsableTimeSec: null })]) {
      expect(mif.guardStoredDeepTechnicalReadback(r)).toBe(r);
    }
  });

  it.each<[A, string]>([
    [{ assessmentId: "dti:other" }, "ASSESSMENT_IDENTITY_MISMATCH"],
    [{ assessmentTimestamp: "bad" }, "STORED_CUTOFF_MISMATCH"],
    [{ providerSymbol: "GBPUSD" }, "SOURCE_IDENTITY_MISMATCH"],
    [{ decisionTimeAuthority: "X" }, "DECISION_TIME_AUTHORITY_UNSUPPORTED"],
    [{ decisionUsableTimeSec: null }, "DECISION_USABLE_TIME_INVALID"],
    [{ decisionTimeContractVersion: "X" }, "DECISION_TIME_CONTRACT_UNSUPPORTED"],
  ])("refuses %o", (o, reason) => {
    const r = edit(o);
    const g: A = mif.guardStoredDeepTechnicalReadback(r);
    records.push({ case: `readback-${Object.keys(o)[0]}`, reusable: false, reason });
    expect(g.deepTechnicalIntelligence).toBeNull();
    expect(r.deepTechnicalIntelligence).not.toBeNull();
    const ctx = mif.buildMifAiReasoningContext({ result: g });
    expect(ctx.deepTechnical).toBeNull();
    expect(ctx.knownLimitations).toContain(`DTI_STORED_READBACK_REFUSED=${reason}`);
  });

  it("the ai-reasoning route applies the guard", async () => {
    vi.stubEnv("KWIZERA_ADMIN_AUTH_MODE", "require-admin-token");
    vi.stubEnv("KWIZERA_ADMIN_API_TOKEN", "final-admin");
    vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "1");
    const post = async (r: A) => {
      io.run = { providerSymbol: "EURUSD", resultSnapshot: { ...r, dataQualityStatus: "VALID", candleLifecycle: "closed", approvedForAiReasoning: true,
        phase2Quality: { status: "VALID", approvedForAiReasoning: true, errors: [], warnings: [], policyNote: "controlled" } } };
      const url = new URL("http://localhost/api/forex/providers/mt5-hfm/mif/ai-reasoning");
      const req = Object.assign(Readable.from([JSON.stringify({ analysisRunId: "run-1", reuseExisting: false })]), { method: "POST", url: url.pathname,
        headers: { "content-type": "application/json", authorization: "Bearer final-admin", "x-kwizera-admin-token": "final-admin" }, socket: { remoteAddress: "127.0.0.1" } });
      const send = vi.fn();
      await handleMt5HfmMifApi(req as never, { setHeader() {}, end() {} } as never, url, send as never);
      expect(io.dispatched.length, JSON.stringify(send.mock.calls[0]?.[2])).toBeGreaterThan(0);
      return io.dispatched.pop();
    };
    expect((await post(run)).deepTechnicalIntelligence.assessmentId).toBe(run.deepTechnicalIntelligence.assessmentId);
    expect((await post(edit({ decisionTimeAuthority: "X" }))).deepTechnicalIntelligence).toBeNull();
  });
});
