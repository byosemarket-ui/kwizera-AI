/**
 * Both production entry points and every downstream consumer.
 * Expected: structure 0.22 + MTF 0.20 + momentum 0.10 + pressure 0.10 = 0.62.
 */
import { Readable } from "node:stream";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ history: vi.fn(), quote: null as any, catalog: null as any }));
vi.mock("../../../../ai/market-data/mt5-hfm/historical-engine.js", async (o) => ({
  ...await o<typeof import("../../../../ai/market-data/mt5-hfm/historical-engine.js")>(), fetchHfmHistoricalCandles: io.history }));
vi.mock("../../../../ai/market-data/mt5-hfm/quote-service.js", async (o) => ({
  ...await o<typeof import("../../../../ai/market-data/mt5-hfm/quote-service.js")>(), getHfmQuoteService: () => ({ getQuote: () => io.quote }) }));
vi.mock("../../../../ai/market-data/mt5-hfm/catalog-service.js", async (o) => ({
  ...await o<typeof import("../../../../ai/market-data/mt5-hfm/catalog-service.js")>(), getHfmCatalogService: () => ({ load: async () => io.catalog, getSymbol: async () => null }) }));
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index";
import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";
import { save } from "./fixtures/p13-targeted-helpers";
import { iso } from "./fixtures/p13-decision-time-fixtures";
import * as F from "./fixtures/p13-final-fixtures";

type A = any;
const records: A[] = [];
afterAll(() => save("p13-final-consumers.json", { evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", records }));
beforeEach(() => { io.catalog = null; io.quote = null; io.history.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const END = Date.parse("2024-02-01T00:00:00.000Z") / 1000;
const ID = "ume.deep_technical_intelligence";
const SEM = "DTI_PRESSURE_INDEPENDENCE_V1";
const COUNTED = "PRESSURE_COUNTED_INDEPENDENT";
const series = (bull: boolean, n: number) => Object.fromEntries(["H1", "H4", "M15"].map((tf) => [tf, F.trend(tf, END, bull, n)]));

function expectDecision(a: A, bull: boolean, agree: boolean) {
  const side = bull ? "BULLISH" : "BEARISH";
  const sign = bull ? 1 : -1;
  expect(a.pressureIndependence).toMatchObject({ semantics: SEM, outcome: "COUNTED", reasonCode: COUNTED });
  expect(a.pressureIndependence.displacement).toMatchObject({ binding: "BOUND", ownsCountedVote: false });
  expect(a.pressureIndependence.binding.materialRevisionBinding).toBe("ORCHESTRATOR_BOUND");
  expect(F.fam(a)).toMatchObject({ counted: true, weight: 0.1, direction: agree ? side : bull ? "BEARISH" : "BULLISH" });
  expect(a.analyticalDirection).toBe(agree ? side : "MIXED");
  expect(a.agreementState).toBe(agree ? "AGREEMENT" : "CONFLICT");
  expect(a.confluence.directionalScore).toBeCloseTo(sign * (agree ? 1 : 0.42 / 0.62), 10);
  expect(a.confluence.coverage.configuredCoverage).toBeCloseTo(0.62, 10);
  expect(a.confluence.coverage).toMatchObject({ independentDependencyGroupCount: 4, supportingCount: agree ? 4 : null, opposingCount: agree ? 0 : null });
  expect(a.decisionUsableTimeSec).toBe(END);
}
function expectWithheld(a: A, scope: string) {
  expect(a.evaluationScope).toBe(scope);
  expect(a.pressureIndependence.outcome).toBe("WITHHELD");
  expect(a.pressureIndependence.binding.evaluationScope).toBe(scope);
  expect(F.fam(a).counted).toBe(false);
}

function expectDelivered(name: string, r: A) {
  const c = F.consumers(r);
  const d = c.dti;
  const code = d.pressureIndependence.reasonCode;
  const count = d.confluence.coverage.independentDependencyGroupCount;
  const reuse = mif.deepTechnicalReuseClass(d);
  const carriers: Record<string, A> = { productionPipeline: c.ref(ID), opportunityDetectionInput: r._debugContext.evidence.find((e: A) => e.evidenceId === ID), assembledUme: c.item(ID), typedUme: c.typed };
  for (const [k, v] of Object.entries(carriers)) {
    const got = mif.readDeepTechnicalDecision(JSON.parse(JSON.stringify(v)));
    expect(got, k).toMatchObject({ pressure: { semantics: SEM, reasonCode: code }, independentSourceCount: count, decisionTimeReuse: reuse });
    expect(F.measure(v, "analyticalDirection"), k).toBe(d.analyticalDirection);
    expect(F.measure(v, "evaluationScope"), k).toBe(d.evaluationScope);
    expect(F.measure(v, "decisionUsableTimeSec"), k).toBe(d.decisionUsableTimeSec);
    expect(v.sourceAssessmentId ?? v.provenance.sourceAssessmentId, k).toBe(d.assessmentId);
    records.push({ case: name, consumer: k, direction: F.measure(v, "analyticalDirection"), ...got });
  }
  expect(c.typed.measurements.length).toBeLessThanOrEqual(40);
  const charts = c.charts.packageObject.deterministicEvidence.deepTechnical;
  for (const [k, v] of Object.entries({ scenario: c.scenarios.package.deepTechnical, mifAi: c.mifAi.deepTechnical, chartsAi: charts }) as Array<[string, A]>) {
    expect(v, k).toMatchObject({ assessmentId: d.assessmentId, analyticalDirection: d.analyticalDirection, evaluationScope: d.evaluationScope,
      independentSourceCount: count, decisionTimeReuse: reuse, pressure: { semantics: SEM, reasonCode: code, evidenceNature: "MATHEMATICAL_PRESSURE_PROXY" } });
    expect(v.time.decisionUsableTimeSec, k).toBe(d.decisionUsableTimeSec);
    expect(JSON.stringify(v)).not.toContain("decisionTimeDependencies");
    records.push({ case: name, consumer: k, direction: v.analyticalDirection, pressure: v.pressure });
  }
  const atoms = c.typedFusion.atoms.filter((x: A) => x.family === "DTI");
  if (d.analyticalDirection === "BULLISH" || d.analyticalDirection === "BEARISH") {
    expect(atoms).toHaveLength(1);
    for (const s of [`sourceAssessmentId=${d.assessmentId}`, `pressureDecision=${code}`, `evaluationScope=${d.evaluationScope}`]) expect(atoms[0].note).toContain(s);
  } else expect(atoms).toEqual([]);
  // The production assembly carries DTI as context only.
  expect(c.fusion.atoms.filter((x: A) => x.family === "DTI")).toEqual([]);
  records.push({ case: name, consumer: "fusion", atoms: atoms.map((x: A) => x.note), production: c.fusion.conviction.direction });
  return c;
}

describe("production pipeline entry point", () => {
  it.each([[true, 86], [false, 86], [true, 80], [false, 80]] as const)("bull=%s n=%s", (bull, n) => {
    const r = F.pipeline(series(bull, n), END + 60);
    expectDecision(r.deepTechnicalIntelligence, bull, n === 86);
    expectDelivered(`pipeline-${bull ? "bull" : "bear"}-${n}`, r);
  }, 60_000);
  it("closed and historical runs withhold pressure", () => {
    const closed = F.pipeline(series(true, 86), END + 60, { closed: true });
    expectWithheld(closed.deepTechnicalIntelligence, "LIVE");
    expectDelivered("pipeline-closed", closed);
    const hist = F.pipeline(series(true, 86), END + 60, { historical: true });
    expectWithheld(hist.deepTechnicalIntelligence, "HISTORICAL_AS_OF");
    expectDelivered("pipeline-historical", hist);
  }, 60_000);
});

async function http(body?: A, suffix = ""): Promise<A> {
  vi.stubEnv("KWIZERA_ADMIN_AUTH_MODE", "require-admin-token");
  vi.stubEnv("KWIZERA_ADMIN_API_TOKEN", "final-admin");
  vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "0");
  const url = new URL(`http://localhost/api/forex/providers/mt5-hfm/mif/deep-technical-intelligence${suffix}`);
  const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), { method: body ? "POST" : "GET", url: url.pathname,
    headers: { "content-type": "application/json", "x-kwizera-admin-token": "final-admin", authorization: "Bearer final-admin" }, socket: { remoteAddress: "127.0.0.1" } });
  const send = vi.fn();
  await handleMt5HfmMifApi(req as never, {} as never, url, send as never);
  return JSON.parse(JSON.stringify(send.mock.calls[0]![2]));
}
const clock = (t: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(t * 1000); };
const req = (n: number, more: A = {}) => ({ symbol: "EURUSD", primaryTimeframe: "H1", timeframes: ["H4", "H1", "M15"], candleLimit: n, refresh: false, ...more });

describe("public HTTP entry point", () => {
  it("advertises the policy", async () => {
    expect(JSON.stringify(await http(undefined, "/capability"))).toContain(SEM);
  });
  it.each([[true, 86], [false, 86], [true, 80], [false, 80]] as const)("bull=%s n=%s", async (bull, n) => {
    clock(END + 60);
    io.quote = F.quote("EURUSD", END + 60);
    io.history.mockImplementation(async (i: A) => F.historyResult(i, F.trend(i.timeframe, END, bull, n)));
    const b = await http(req(n));
    expectDecision(b.assessment, bull, n === 86);
    expect(F.measure(b.evidence, "pressureDecision")).toBe(COUNTED);
    expect(b).toMatchObject({ placesOrders: false, acceptsForExecution: false, callsOpenAi: false, persisted: false });
    records.push({ case: `http-${bull ? "bull" : "bear"}-${n}`, consumer: "http", direction: b.assessment.analyticalDirection, pressure: b.assessment.pressureIndependence });
  }, 60_000);
  it("closed and historical requests withhold pressure", async () => {
    clock(END + 60);
    io.quote = F.quote("EURUSD", END + 60, true);
    io.history.mockImplementation(async (i: A) => F.historyResult(i, F.trend(i.timeframe, END, true, 86)));
    expectWithheld((await http(req(86))).assessment, "LIVE");
    expectWithheld((await http(req(86, { assessmentTimestamp: iso(END + 30) }))).assessment, "HISTORICAL_AS_OF");
  }, 60_000);
  it("serializes effective harmonic eligibility", async () => {
    const x = F.harmonicInputs(F.GARTLEY());
    clock(x.cutoff);
    io.catalog = F.catalogSnapshot();
    io.history.mockImplementation(async (i: A) => F.historyResult(i, x.candles));
    const q = { symbol: "XAUUSD", primaryTimeframe: "H1", timeframes: ["H1"], candleLimit: 58, refresh: false };
    io.quote = F.quote("XAUUSD", x.cutoff);
    const ok = await http(q);
    expect(ok.assessment.harmonicOutcome).toBe("CONFIRMED");
    expect(ok.assessment.primarySnapshot.harmonicEvidence.applicability).toMatchObject({ consumer: "DTI", effectiveEligible: true });
    expect(ok.mtfRelationships.contexts[0].harmonicEvidence.applicability).toMatchObject({ consumer: "MTF", effectiveEligible: true });
    io.quote = F.quote("XAUUSD", x.cutoff, true);
    const no = await http(q);
    expect(no.assessment.harmonicOutcome).toBe("WITHHELD");
    for (const t of [no.assessment.primarySnapshot.harmonicEvidence, no.mtfRelationships.contexts[0].harmonicEvidence]) {
      expect(t.eligible).toBe(false);
      expect(t.applicability.effectiveEligible).toBe(false);
    }
  }, 60_000);
});
