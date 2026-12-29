/**
 * Phase 13 Step 13.2 — HFM_MT5 historical DTI causality through the production series pipeline.
 * Controlled fixtures only; SYSTEM_FIRST_SEEN denotes collector observation, never broker publication.
 */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline";
import { resolvePointInTimeFibCatalog, type HfmPointInTimeCatalogSnapshot } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog";
import { assessMifMarketRegime } from "../../../../ai/market-data/mt5-hfm/mif/analysis/regime/assess-market-regime";
import { assessMifDataIntegrity } from "../../../../ai/market-data/mt5-hfm/mif/quality/assess-data-integrity";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure";
import { validateCanonicalSwingGraphForConsumer } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph";
import { adaptHfmHistoricalBars } from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter";
import { sourceObservationDigest } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/source-applicability";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params";
import { STEP, candles, save } from "./fixtures/p13-targeted-helpers";

const transport = vi.hoisted(() => ({
  handler: null as null | ((method: string, args: any) => any),
  calls: [] as Array<{ method: string; args: any }>,
  catalogCalls: 0,
}));

vi.mock("../../../../ai/market-data/mt5-hfm/agent-client.js", () => ({
  callMt5HfmAgent: async (method: string, args: any) => {
    transport.calls.push({ method, args });
    if (!transport.handler) throw new Error("External agent access is disabled in historical causality tests");
    return transport.handler(method, args);
  },
  ensureMt5HfmAgentToken: async () => { throw new Error("External agent access is disabled"); },
  rotateMt5HfmAgentToken: async () => { throw new Error("External agent access is disabled"); },
  resetMt5HfmAgentClientForTests: () => {},
}));

vi.mock("../../../../ai/market-data/mt5-hfm/catalog-service.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../ai/market-data/mt5-hfm/catalog-service.js")>();
  return {
    ...actual,
    getHfmCatalogService: () => {
      transport.catalogCalls++;
      throw new Error("Current catalog access is disabled in historical causality tests");
    },
  };
});

type Row = Record<string, any>;
type Data = Record<string, Row[]>;
type Pair = [string, string];

const SYMBOL = "EURUSD";
const END = Date.parse("2024-02-01T00:00:00.000Z") / 1000;
const EARLY = END + 300;
// Enough closed candles for the regime engine's 50-bar volatility baseline.
const N = 80;
const FUTURE = 30;
const PAIRS: Pair[] = [["H1", "H4"], ["M15", "H1"]];
const iso = (sec: number) => new Date(sec * 1000).toISOString();
const clone = <T,>(v: T): T => structuredClone(v);
const json = <T = any,>(v: T): any => JSON.parse(JSON.stringify(v));
const round = (v: number) => Math.round(v * 100000) / 100000;
const ohlc = (c: Row) => [c.open, c.high, c.low, c.close];
const records: Record<string, unknown> = {};

afterAll(() => {
  save("historical-causality.json", {
    evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY",
    providerId: "HFM_MT5",
    availabilityMeaning: "SYSTEM_FIRST_SEEN is the collector's first observation time; broker publication time is unknown.",
    currentCatalogCalls: transport.catalogCalls,
    records,
  });
});

function observed(c: Row, at: number, revision = c.materialRevisionId): Row {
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

function startOf(tf: string): number {
  return END - N * STEP[tf]!;
}

/** Generate a prefix directly, without filtering a previously generated full series. */
function prefixSeries(tf: string, bull = true, count = N): Row[] {
  return candles(count, bull, SYMBOL, tf, startOf(tf)).map((c, i) => observed({
    ...c,
    openTimeUtc: c.openTimeSec,
    closeTimeUtc: c.closeTimeSec,
    timestampNormalizationStatus: "NORMALIZED",
    brokerUtcOffsetSec: 0,
  }, c.closeTimeSec!, i + 1));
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

function basePair([lower, higher]: Pair): Data {
  return { [lower]: prefixSeries(lower, true), [higher]: prefixSeries(higher, true) };
}

function fullPair(pair: Pair, futureHigherBull = false, futureLowerBull = false): Data {
  const [lower, higher] = pair;
  const ratio = STEP[higher]! / STEP[lower]!;
  return {
    [lower]: append(prefixSeries(lower, true), FUTURE * ratio, futureLowerBull),
    [higher]: append(prefixSeries(higher, true), FUTURE, futureHigherBull),
  };
}

function laterOf([, higher]: Pair): number {
  return END + FUTURE * STEP[higher]! + 300;
}

function catalogSnapshot(
  ingestedAt: string | null = "2024-01-01T00:00:00.000Z",
  version = "historical-fixture",
): HfmPointInTimeCatalogSnapshot {
  const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [
    String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 },
  ]));
  return {
    brokerServer: "fixture",
    catalogVersion: version,
    ingestedAt,
    freshness: "COMPLETE",
    symbols: [{
      symbol: SYMBOL, provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
      catalogVersion: version, description: SYMBOL, digits: 5, point: 0.00001, tickSize: 0.00001, sessions,
    }],
  };
}

function authority(cutoff: number) {
  const pit = resolvePointInTimeFibCatalog(catalogSnapshot(), SYMBOL, cutoff, "fixture");
  if (!pit.ok) throw new Error(`Fixture catalog rejected: ${pit.reason}`);
  return pit;
}

/** A calendar declared before the evaluated period, independent of the supplied observations. */
function schedule(tf: string, offset = 0) {
  const step = STEP[tf]!;
  const start = startOf(tf);
  const count = N + FUTURE * (14400 / step) + 2;
  const expectedOpens = Array.from({ length: count }, (_, i) => start + i * step + offset);
  return {
    providerId: "HFM_MT5" as const,
    providerSymbol: SYMBOL,
    timeframe: tf,
    sourceRecordId: `controlled-calendar-${tf}`,
    timeDomain: "BROKER_SERVER" as const,
    coverageStartSec: expectedOpens[0]!,
    coverageEndSec: expectedOpens[expectedOpens.length - 1]! + step,
    knownAtUtcSec: Date.parse("2024-01-01T00:00:00.000Z") / 1000,
    expectedOpens,
  };
}

interface RunOptions {
  catalog?: HfmPointInTimeCatalogSnapshot | null;
  override?: Record<string, unknown>;
  raw?: boolean;
  offset?: number;
  pipeline?: typeof runMifHfmOpportunityPipelineFromSeries;
  assessmentTimestamp?: string;
}

function run(name: string, data: Data, cutoff: number, options: RunOptions = {}): any {
  const timeframes = Object.keys(data);
  const snapshot = options.catalog === undefined ? catalogSnapshot() : options.catalog;
  const pit = resolvePointInTimeFibCatalog(snapshot, SYMBOL, cutoff, "fixture");
  const input = {
    providerId: "HFM_MT5",
    providerSymbol: SYMBOL,
    primaryTimeframe: timeframes[0],
    timeframes,
    series: timeframes.map((tf) => ({
      timeframe: tf,
      bars: options.raw ? clone(data[tf]!) : [],
      ...(options.raw ? {} : { candles: clone(data[tf]!) }),
      freshness: "HISTORICAL",
      openSchedule: schedule(tf, options.offset ?? 0),
      revisionCutoffUtcSec: cutoff,
    })),
    assessmentTimestamp: options.assessmentTimestamp ?? iso(cutoff),
    instrument: pit.ok ? pit.instrument : null,
    fibCatalog: pit.ok ? pit.catalog : null,
    expectedIntervalAuthority: pit.ok ? pit.session : null,
    maxCandleAgeSec: null,
    ...options.override,
  };
  const before = json(input);
  const result: any = (options.pipeline ?? runMifHfmOpportunityPipelineFromSeries)(
    input as never,
    { persist: false, includeDebugContext: true, skipRanking: true, skipProbability: true },
  );
  expect(json(input), `${name}: pipeline mutated its input`).toEqual(before);
  const ctx = result._debugContext;
  const trace = result.analysisTrace ? { ...result.analysisTrace } : null;
  if (trace) delete trace.assessmentId; // Random correlation identifier for this execution.
  const serialized = json({
    cutoff,
    primaryTimeframe: timeframes[0],
    analysisStatus: result.analysisStatus,
    dataQualityStatus: result.dataQualityStatus,
    resolvedTimeframes: result.resolvedTimeframes,
    failureCodes: result.failureCodes,
    errors: result.errors,
    catalogResolution: pit.ok ? { ok: true, catalog: pit.catalog } : pit,
    admitted: result.timeframeSnapshots.map((s: any) => ({
      timeframe: s.timeframe,
      candleCount: s.candleCount,
      tipOpenTimeSec: s.tipOpenTimeSec,
      integrity: s.dataIntegrityStatus,
      integrityFindingCodes: s.integrityFindingCodes ?? [],
      regimeStatus: s.regimeStatus,
      regimeDirection: s.regimeDirection,
      fibonacciStatus: s.fibonacciStatus,
      harmonicStatus: s.harmonicStatus,
    })),
    dti: result.deepTechnicalIntelligence ?? null,
    mtf: ctx?.mtfRelationships ?? null,
    fibonacci: ctx?.fibonacci?.evidence ?? null,
    harmonic: ctx?.harmonic?.evidence ?? null,
    chartAuthority: ctx?.chartPatterns?.causalAuthority ?? null,
    trace,
    safety: {
      placesOrders: result.placesOrders,
      mutatesBroker: result.mutatesBroker,
      acceptsForExecution: result.acceptsForExecution,
    },
  });
  records[name] = serialized;
  expect(serialized.safety).toEqual({ placesOrders: false, mutatesBroker: false, acceptsForExecution: false });
  return serialized;
}

function analytical(r: any) {
  const d = r.dti;
  return {
    direction: d?.analyticalDirection ?? null,
    conclusion: d?.directionalConclusion ?? null,
    score: d?.confluence.directionalScore ?? null,
    grade: d?.confluence.grade ?? null,
    agreement: d?.agreementState ?? null,
    supportingEvidence: d?.supportingEvidence ?? null,
    opposingEvidence: d?.contradictingEvidence ?? null,
    bullishEvidence: d?.bullishEvidence ?? null,
    bearishEvidence: d?.bearishEvidence ?? null,
    contextualConflicts: d?.contextualConflicts ?? null,
    countedFamilies: d?.confluence.families.filter((f: any) => f.counted) ?? null,
    allFamilies: d?.confluence.families ?? null,
    coverage: d?.confluence.coverage ?? null,
    omittedEvidence: d?.omittedEvidence ?? null,
    capabilities: d?.capabilityMatrix ?? null,
    capabilityReasons: d?.capabilityReasons ?? null,
    graphApplicability: {
      primaryGraph: r.trace?.structureGraph ?? null,
      fibonacci: r.fibonacci,
      harmonic: r.harmonic,
      chart: r.chartAuthority,
      timeframes: d?.timeframeSnapshots.map((s: any) => ({
        timeframe: s.timeframe,
        fibonacci: s.fibonacciEvidence ?? null,
        harmonic: s.harmonicEvidence ?? null,
        unified: s.unifiedEvidence ?? null,
      })) ?? null,
    },
    usableTimes: {
      latestRequiredUsableTimeSec: d?.latestRequiredUsableTimeSec ?? null,
      chart: r.chartAuthority?.usableUtc ?? null,
      fibonacci: r.fibonacci?.anchors?.map((a: any) => a.usableUtc) ?? null,
    },
    identities: {
      assessmentId: d?.assessmentId ?? null,
      inputIdentity: d?.inputIdentity ?? null,
      decisionIdentity: d?.decisionIdentity ?? null,
      sourceObservationDigest: d?.sourceObservationDigest ?? null,
      sourceRefs: d?.sourceRefs ?? null,
      trace: r.trace,
    },
    admitted: r.admitted,
    mtf: r.mtf,
  };
}

function expectEquivalent(actual: any, expected: any) {
  expect(expected.dti).toBeTruthy();
  expect(actual.dti).toBeTruthy();
  expect(expected.dti.confluence.families.length).toBeGreaterThan(0);
  expect(expected.dti.confluence.coverage).toBeTruthy();
  expect(Array.isArray(expected.dti.omittedEvidence)).toBe(true);
  expect(analytical(actual)).toEqual(analytical(expected));
  expect(actual.dti).toEqual(expected.dti);
  expect(actual.resolvedTimeframes).toEqual(expected.resolvedTimeframes);
  expect(actual.dataQualityStatus).toEqual(expected.dataQualityStatus);
  expect(actual.failureCodes).toEqual(expected.failureCodes);
}

function frame(r: any, tf: string) {
  const f = r.admitted.find((s: any) => s.timeframe === tf);
  expect(f, `missing timeframe ${tf}`).toBeTruthy();
  return f;
}

function tfSnapshot(r: any, tf: string) {
  const s = r.dti?.timeframeSnapshots.find((x: any) => x.timeframe === tf);
  expect(s, `missing DTI timeframe ${tf}`).toBeTruthy();
  return s;
}

function mtfContext(r: any, tf: string) {
  const c = r.mtf?.contexts.find((x: any) => x.timeframe === tf);
  expect(c, `missing MTF context ${tf}`).toBeTruthy();
  return c;
}

/** Bind reconstructed graph details to the graph and candle digest actually consumed by the pipeline. */
function expectConsumed(r: any, expected: Data) {
  const primary = r.primaryTimeframe;
  const rows = expected[primary]!;
  expect(r.dti, JSON.stringify(r.errors)).toBeTruthy();
  expect(r.dti.evaluationScope).toBe("HISTORICAL_AS_OF");
  expect(r.dti.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
  expect(r.dti.marketFreshness.currentLiveEvidenceEligible).toBe(false);
  expect(r.trace.snapshotDigest).toBe(createHash("sha256").update(JSON.stringify(rows)).digest("hex"));
  expect(r.dti.sourceObservationDigest).toBe(sourceObservationDigest(rows));
  expect(r.dti.assessmentId).toBeTruthy();

  for (const [tf, wanted] of Object.entries(expected)) {
    expect(frame(r, tf).candleCount, tf).toBe(wanted.length);
    expect(frame(r, tf).tipOpenTimeSec, tf).toBe(wanted[wanted.length - 1]!.openTimeSec);
    for (const c of wanted) {
      expect(c.openTimeUtc + STEP[tf]!).toBeLessThanOrEqual(r.cutoff);
      expect(c.materialRevisionAvailableAtUtcSec).toBeLessThanOrEqual(r.cutoff);
      expect(c.revisionAvailabilityAuthority).toBe("SYSTEM_FIRST_SEEN");
      expect(c.historicalEvidenceClass).toBe("SYSTEM_OBSERVED_REVISION");
    }
    const fib = tfSnapshot(r, tf).fibonacciEvidence;
    expect(fib, `${tf} fibonacci evidence`).toBeTruthy();
    expect(fib.evaluation).toBe("HISTORICAL_AS_OF");
    expect(fib.cutoff).toBe(r.cutoff);
    for (const anchor of fib.anchors ?? []) {
      expect(anchor.usableUtc).toBeLessThanOrEqual(r.cutoff);
      expect(anchor.dependencies.length).toBeGreaterThan(0);
      for (const dep of anchor.dependencies) {
        const source = wanted.find((c) => c.openTimeUtc === dep.openUtc);
        expect(source).toBeTruthy();
        expect(dep.authority).toBe("SYSTEM_FIRST_SEEN");
        expect(dep.revision).toBe(source!.materialRevisionId);
        expect(dep.available).toBe(source!.materialRevisionAvailableAtUtcSec);
      }
    }
  }

  const at = iso(r.cutoff);
  const pit = authority(r.cutoff);
  const integrity = assessMifDataIntegrity({
    candles: clone(rows) as never,
    providerSymbol: SYMBOL,
    timeframe: primary,
    assessmentTimestamp: at,
    expectedIntervalAuthority: pit.session,
  });
  const structure = assessMifMarketStructure({
    candles: clone(rows) as never,
    providerSymbol: SYMBOL,
    timeframe: primary,
    quality: { kind: "step1-data-integrity", assessment: integrity },
    assessmentTimestamp: at,
  });
  const graph = structure.canonicalSwingGraph;
  expect(graph).toBeTruthy();
  expect(r.trace.structureGraph).toBe(graph!.graphIdentity);
  expect(r.dti.sourceRefs.primaryStructureId).toBe(structure.assessmentId);
  const validation = validateCanonicalSwingGraphForConsumer({
    graph: graph!,
    providerSymbol: SYMBOL,
    timeframe: primary,
    closedCount: rows.length,
    candles: rows as never,
    qualityInputIdentity: integrity.inputIdentity,
    structureParams: DEFAULT_STRUCTURE_PARAMS,
    requireQualityEligible: true,
    requireAsOfApplicability: true,
    consumerAsOfSec: r.cutoff,
  });
  expect(validation.ok, JSON.stringify(validation.ok ? null : validation)).toBe(true);
  expect(graph!.closedCount).toBe(rows.length);
  const confirmed = graph!.swings.filter((s) => s.status === "CONFIRMED");
  expect(confirmed.length).toBeGreaterThan(0);
  for (const swing of confirmed) {
    expect(swing.availabilityStatus).toBe("KNOWN");
    expect(swing.evidenceUsableTime).toBeLessThanOrEqual(r.cutoff);
  }
  expect(typeof r.dti.latestRequiredUsableTimeSec).toBe("number");
  expect(r.dti.latestRequiredUsableTimeSec).toBeLessThanOrEqual(r.cutoff);
  return graph!;
}

function expectBullish(r: any, pair: Pair) {
  expect(r.dti, JSON.stringify(r.errors)).toBeTruthy();
  expect(r.resolvedTimeframes).toEqual(pair);
  expect(r.dti.analyticalDirection).toBe("BULLISH");
  expect(r.dti.directionalConclusion).toBe("SUPPORTED");
  expect(r.dti.confluence.directionalScore).toBeGreaterThan(0);
  expect(r.dti.supportingEvidence.length).toBeGreaterThan(0);
  expect(r.dti.confluence.coverage.countedFamilyCount).toBeGreaterThan(0);
  expect(r.dti.capabilityMatrix.marketStructure).toBe("REUSED_AND_VERIFIED");
  expect(r.dti.instrument.providerSymbol).toBe(SYMBOL);
  expect(r.dti.instrument.catalogVersion).toBe("historical-fixture");
}

function replace(data: Data, tf: string, index: number, row: Row): Data {
  const out = clone(data);
  out[tf]![index] = row;
  return out;
}

function revisedPrice(c: Row, at: number): Row {
  const close = round(c.close - 0.006);
  return observed({
    ...clone(c),
    close,
    low: round(Math.min(c.low, close) - 0.0005),
  }, at, 1000 + c.materialRevisionId);
}

function rawBars(rows: Row[], offset: number | null = 0): Row[] {
  return rows.map((c) => ({
    time: c.openTimeUtc + (offset ?? 7200),
    brokerOpenTime: c.openTimeUtc + (offset ?? 7200),
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    tickVolume: c.tickVolume,
    realVolume: null,
    spread: c.spread,
    validationStatus: "ok",
    provenance: "cached",
    openTimeUtc: offset == null ? null : c.openTimeUtc,
    brokerUtcOffsetSec: offset,
    timestampNormalizationStatus: offset == null ? "UNAVAILABLE" : "NORMALIZED",
    timestampNormalizationReason: offset == null ? "HISTORICAL_OFFSET_UNAVAILABLE" : "TRUSTED_ARCHIVE_OFFSET_OBSERVATION",
    timestampSource: "mt5_copyrates",
    offsetObservedAtGmtSec: null,
    offsetObservedAtBrokerSec: null,
    offsetTrust: offset == null ? "NONE" : "TRUSTED_HISTORICAL",
    timestampObservedAt: iso(END + 30 * 86400),
    materialRevisionAvailableAtUtcSec: c.materialRevisionAvailableAtUtcSec,
    materialRevisionSource: "SYSTEM_FIRST_SEEN",
    materialRevisionId: c.materialRevisionId,
    availableAtUtcSec: c.availableAtUtcSec,
  }));
}

function rawData(data: Data, offset: number | null = 0): Data {
  return Object.fromEntries(Object.entries(data).map(([tf, rows]) => [tf, rawBars(rows, offset)]));
}

describe("P13 step 13.2 historical DTI causality", () => {
  it("P13-F030 binds regime to authoritative calendar quality and rejects detached quality", () => {
    const pit = authority(EARLY);
    const rows = basePair(["H1", "H4"]).H1!;
    const integrity = assessMifDataIntegrity({
      candles: clone(rows) as never, providerSymbol: SYMBOL, timeframe: "H1", assessmentTimestamp: iso(EARLY),
      expectedIntervalAuthority: pit.session,
    });
    expect(integrity.status).toBe("VALID");
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const structure = assessMifMarketStructure({
      candles: clone(rows) as never, providerSymbol: SYMBOL, timeframe: "H1",
      quality, assessmentTimestamp: iso(EARLY),
    });
    const assess = (candles: Row[], q: typeof integrity, expected: typeof pit.session | null, symbol = SYMBOL) =>
      assessMifMarketRegime({
        candles: clone(candles) as never, providerSymbol: symbol, timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: q },
        expectedIntervalAuthority: expected,
        marketStructure: structure, requireCanonicalGraph: true, requireAsOfApplicability: true,
        assessmentTimestamp: iso(EARLY),
      });
    const positive = assess(rows, integrity, pit.session);
    const changed = clone(rows);
    changed[changed.length - 1]!.close = round(changed[changed.length - 1]!.close + 0.00001);
    const negatives = {
      changedSeries: assess(changed, integrity, pit.session),
      differentCalendar: assess(rows, integrity, { ...pit.session!, authorityVersion: "different-calendar" }),
      missingCalendar: assess(rows, integrity, null),
      alteredRecordedCalendar: assess(rows, { ...integrity, authorityVersionForIdentity: "different-calendar" }, pit.session),
      missingBindingDigest: assess(rows, { ...integrity, regimeAuthorityBindDigest: null } as never, pit.session),
      wrongSymbol: assess(rows, integrity, pit.session, "GBPUSD"),
    };
    records["regime/calendar-authority"] = json({
      evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY",
      integrity: { status: integrity.status, inputIdentity: integrity.inputIdentity, authorityId: integrity.authorityIdForIdentity, authorityVersion: integrity.authorityVersionForIdentity },
      positive: { status: positive.status, direction: positive.direction, findings: positive.findings },
      negatives: Object.fromEntries(Object.entries(negatives).map(([k, v]) => [k, { status: v.status, direction: v.direction, findings: v.findings }])),
    });
    expect(["VALID", "WARNING"]).toContain(positive.status);
    expect(positive.direction).toBe("UP");
    for (const [name, result] of Object.entries(negatives)) {
      expect(["INSUFFICIENT_DATA", "BLOCKED"], name).toContain(result.status);
      expect(result.direction, name).toBe("UNKNOWN");
    }
  });

  it.each(PAIRS)("%s/%s full input equals an independently constructed causal prefix", (lower, higher) => {
    const pair: Pair = [lower, higher];
    const key = `${lower}-${higher}`;
    const independent = basePair(pair);
    const full = fullPair(pair, true, true);
    expect(full[lower]!.length).toBeGreaterThan(independent[lower]!.length);
    expect(full[higher]![N]!.openTimeUtc).toBeLessThan(EARLY);
    expect(full[higher]![N]!.closeTimeUtc).toBeGreaterThan(EARLY);

    const prefix = run(`${key}/prefix`, independent, EARLY);
    const clipped = run(`${key}/full`, full, EARLY);
    expectBullish(prefix, pair);
    expectConsumed(prefix, independent);
    expectConsumed(clipped, independent);
    expectEquivalent(clipped, prefix);
    expect(mtfContext(prefix, higher).direction).toBe("UP");
    expect(mtfContext(prefix, lower).direction).toBe("UP");

    const later = laterOf(pair);
    const future = run(`${key}/later`, full, later);
    expectConsumed(future, full);
    expect(future.dti.inputIdentity).not.toBe(prefix.dti.inputIdentity);
    expect(future.trace.structureGraph).not.toBe(prefix.trace.structureGraph);
  }, 120_000);

  it.each(PAIRS)("%s/%s opposing higher timeframe appears only after its observations become usable", (lower, higher) => {
    const pair: Pair = [lower, higher];
    const key = `${lower}-${higher}/opposing`;
    const independent = basePair(pair);
    const higherFull = append(prefixSeries(higher, true), FUTURE, false);
    const arrival = laterOf(pair);
    // Delay the collector's observation of the entire reversal until one common instant.
    const delayed = higherFull.map((c, i) => i < N ? c : observed(c, arrival));
    const full = { [lower]: prefixSeries(lower, true), [higher]: delayed };

    const earlyPrefix = run(`${key}/early-prefix`, independent, EARLY);
    const earlyFull = run(`${key}/early-full`, full, EARLY);
    expectBullish(earlyPrefix, pair);
    expectEquivalent(earlyFull, earlyPrefix);

    const before = run(`${key}/before-arrival`, full, arrival - 1);
    const beforePrefix = run(`${key}/before-arrival-prefix`, basePair(pair), arrival - 1);
    expectEquivalent(before, beforePrefix);
    expect(mtfContext(before, higher).direction).toBe("UP");

    const after = run(`${key}/after-arrival`, full, arrival);
    expectConsumed(after, full);
    expect(mtfContext(after, lower).direction).toBe("UP");
    expect(mtfContext(after, higher).direction).toBe("DOWN");
    expect(tfSnapshot(after, higher).structureBias).toBe("BEARISH");
    expect(after.dti.inputIdentity).not.toBe(before.dti.inputIdentity);
    const opposition = [
      ...after.dti.contradictingEvidence,
      ...(after.dti.contextualConflicts ?? []),
      ...after.dti.mtf.conflictingTimeframes,
    ];
    expect(opposition.length).toBeGreaterThan(0);
    expect(after.mtf.conflicts.hasConflict).toBe(true);
    expect(after.mtf.directional.relation).toBe("CONFLICT");
    expect(after.dti.mtf.mtfEngineRelation).toBe("CONFLICT");
  }, 120_000);

  it.each(["H1", "H4"])("material revision of %s is usable only from its collector observation time", (tf) => {
    const original = basePair(["H1", "H4"]);
    const index = 35;
    const revisionAt = END + 120;
    const revisedRow = revisedPrice(original[tf]![index]!, revisionAt);
    const revised = replace(original, tf, index, revisedRow);
    expect(ohlc(revisedRow)).not.toEqual(ohlc(original[tf]![index]!));

    // The historical reader supplies the revision selected for each cutoff.
    const before = run(`revision/${tf}/before`, original, revisionAt - 1);
    const after = run(`revision/${tf}/after`, revised, revisionAt);
    const afterOriginal = run(`revision/${tf}/after-original-control`, original, revisionAt);
    expectConsumed(before, original);
    expectConsumed(after, revised);
    expect(after.dti.inputIdentity).not.toBe(afterOriginal.dti.inputIdentity);
    expect(tfSnapshot(after, tf).structureAssessmentId).not.toBe(tfSnapshot(afterOriginal, tf).structureAssessmentId);
    expect(tfSnapshot(after, tf).fibonacciEvidence.graphIdentity)
      .not.toBe(tfSnapshot(afterOriginal, tf).fibonacciEvidence.graphIdentity);

    // Supplying only the future revision before it exists must not admit that revision.
    const premature = run(`revision/${tf}/premature-revised-only`, revised, revisionAt - 1);
    const without = clone(original);
    without[tf] = without[tf]!.filter((_, i) => i !== index);
    const withheld = run(`revision/${tf}/premature-independent`, without, revisionAt - 1);
    expect(frame(premature, tf).candleCount).toBe(N - 1);
    expectEquivalent(premature, withheld);
    expect(premature.dti.inputIdentity).not.toBe(before.dti.inputIdentity);

    const back = run(`revision/${tf}/back`, original, revisionAt - 1);
    expectEquivalent(back, before);
  }, 120_000);

  it.each(["H1", "H4"])("%s observation is excluded before closure and before collector availability", (tf) => {
    const data = basePair(["H1", "H4"]);
    const availableAt = END + 180;
    data[tf]![N - 1] = observed(data[tf]![N - 1]!, availableAt);
    const without = clone(data);
    without[tf] = without[tf]!.slice(0, N - 1);

    const unclosed = run(`availability/${tf}/before-close`, data, END - 1);
    expect(frame(unclosed, tf).candleCount).toBe(N - 1);

    const atClose = run(`availability/${tf}/at-close`, data, END);
    expect(frame(atClose, tf).candleCount).toBe(N - 1);

    const before = run(`availability/${tf}/before`, data, availableAt - 1);
    const independent = run(`availability/${tf}/before-independent`, without, availableAt - 1);
    expectConsumed(before, without);
    expectEquivalent(before, independent);

    const after = run(`availability/${tf}/at-availability`, data, availableAt);
    expectConsumed(after, data);
    expect(frame(after, tf).candleCount).toBe(N);
    expect(after.dti.inputIdentity).not.toBe(before.dti.inputIdentity);
    expect(tfSnapshot(after, tf).fibonacciEvidence.graphIdentity)
      .not.toBe(tfSnapshot(before, tf).fibonacciEvidence.graphIdentity);

    const unknownData = clone(data);
    unknownData[tf]![N - 1] = {
      ...unknownData[tf]![N - 1],
      availableAt: null,
      availableAtUtcSec: null,
      materialRevisionAvailableAtUtcSec: null,
      availabilityStatus: "UNKNOWN",
      revisionAvailabilityAuthority: null,
      historicalEvidenceClass: null,
    };
    const unknown = run(`availability/${tf}/unknown`, unknownData, availableAt);
    const unknownControl = run(`availability/${tf}/unknown-independent`, without, availableAt);
    expect(frame(unknown, tf).candleCount).toBe(N - 1);
    expectEquivalent(unknown, unknownControl);
  }, 120_000);

  it.each(["H1", "H4"])("same OHLC with a different %s revision changes identity and preserves prices", (tf) => {
    const original = basePair(["H1", "H4"]);
    const index = N - 1;
    const changed = replace(original, tf, index, { ...clone(original[tf]![index]!), materialRevisionId: 9001 });
    expect(changed[tf]!.map(ohlc)).toEqual(original[tf]!.map(ohlc));

    const a = run(`same-ohlc/${tf}/original`, original, EARLY);
    const b = run(`same-ohlc/${tf}/revised`, changed, EARLY);
    const graphA = expectConsumed(a, original);
    const graphB = expectConsumed(b, changed);
    expectBullish(a, ["H1", "H4"]);
    expectBullish(b, ["H1", "H4"]);
    expect(b.dti.assessmentId).not.toBe(a.dti.assessmentId);
    expect(b.dti.inputIdentity).not.toBe(a.dti.inputIdentity);
    expect(b.dti.decisionIdentity).not.toBe(a.dti.decisionIdentity);
    expect(tfSnapshot(b, tf).fibonacciEvidence.sourceDigest)
      .not.toBe(tfSnapshot(a, tf).fibonacciEvidence.sourceDigest);
    expect(graphB.swings.map((s) => [s.kind, s.price, s.status]))
      .toEqual(graphA.swings.map((s) => [s.kind, s.price, s.status]));
    expect({
      direction: b.dti.analyticalDirection,
      score: b.dti.confluence.directionalScore,
      agreement: b.dti.agreementState,
      supporting: b.dti.supportingEvidence,
      opposing: b.dti.contradictingEvidence,
      coverage: b.dti.confluence.coverage,
    }).toEqual({
      direction: a.dti.analyticalDirection,
      score: a.dti.confluence.directionalScore,
      agreement: a.dti.agreementState,
      supporting: a.dti.supportingEvidence,
      opposing: a.dti.contradictingEvidence,
      coverage: a.dti.confluence.coverage,
    });
    if (tf === "H1") {
      expect(b.dti.sourceObservationDigest).not.toBe(a.dti.sourceObservationDigest);
    } else {
      expect(b.dti.sourceObservationDigest).toBe(a.dti.sourceObservationDigest);
    }
  }, 120_000);

  it("changing a confirmed swing dependency changes its graph, usable time and dependent analysis", () => {
    const original = basePair(["M15", "H1"]);
    const base = run("dependency/original", original, EARLY);
    const graph = expectConsumed(base, original);
    const swing = [...graph.swings].reverse().find((s) => s.status === "CONFIRMED" && s.kind === "HIGH");
    expect(swing).toBeTruthy();
    const index = swing!.candleIndex;
    const source = original.M15![index]!;
    const changedAt = END + 60;
    const changedRow = observed({
      ...clone(source),
      high: round(source.high + 0.004),
    }, changedAt, 7000);
    const changedData = replace(original, "M15", index, changedRow);

    const control = run("dependency/control-at-change", original, changedAt);
    const changed = run("dependency/changed", changedData, changedAt);
    const changedGraph = expectConsumed(changed, changedData);
    expect(changedGraph.graphIdentity).not.toBe(graph.graphIdentity);
    expect(changed.trace.structureGraph).not.toBe(control.trace.structureGraph);
    const changedSwing = changedGraph.swings.find((s) => s.kind === "HIGH" && s.candleIndex === index);
    expect(changedSwing).toBeTruthy();
    expect(changedSwing!.price).toBe(changedRow.high);
    expect(changedSwing!.evidenceUsableTime).toBe(changedAt);
    expect(changedSwing!.sourceRevision).not.toBe(swing!.sourceRevision);
    expect(changed.dti.latestRequiredUsableTimeSec).toBe(changedAt);
    expect(changed.dti.inputIdentity).not.toBe(control.dti.inputIdentity);

    const before = run("dependency/before", original, changedAt - 1);
    expect(before.dti.latestRequiredUsableTimeSec).toBeLessThan(changedAt);

    const staleGraph = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol: SYMBOL,
      timeframe: "M15",
      closedCount: changedData.M15!.length,
      candles: changedData.M15! as never,
      qualityInputIdentity: graph.qualityRef.inputIdentity,
      structureParams: DEFAULT_STRUCTURE_PARAMS,
      requireQualityEligible: true,
      requireAsOfApplicability: true,
      consumerAsOfSec: changedAt,
    });
    expect(staleGraph.ok).toBe(false);
    const futureGraph = validateCanonicalSwingGraphForConsumer({
      graph: changedGraph,
      providerSymbol: SYMBOL,
      timeframe: "M15",
      closedCount: changedData.M15!.length,
      candles: changedData.M15! as never,
      qualityInputIdentity: changedGraph.qualityRef.inputIdentity,
      structureParams: DEFAULT_STRUCTURE_PARAMS,
      requireQualityEligible: true,
      requireAsOfApplicability: true,
      consumerAsOfSec: changedAt - 1,
    });
    expect(futureGraph.ok).toBe(false);
    records["dependency/graph-validation"] = json({
      originalSwing: swing,
      changedSwing,
      staleGraph: staleGraph.ok ? "ok" : staleGraph.reason,
      futureGraph: futureGraph.ok ? "ok" : futureGraph.reason,
    });
  }, 120_000);

  it("missing or future historical instrument authority never becomes verified historical knowledge", () => {
    const data = basePair(["H1", "H4"]);
    const known = run("instrument/known", data, EARLY);
    expectBullish(known, ["H1", "H4"]);
    expect(known.fibonacci.reasons).not.toContain("INSTRUMENT_NOT_APPLICABLE");

    const current = catalogSnapshot(iso(END + 30 * 86400), "current-fixture");
    const cases: Array<[string, HcmCatalog | null, string]> = [
      ["missing", null, "CATALOG_MISSING"],
      ["future", current, "CATALOG_FUTURE_AT_CUTOFF"],
      ["unknown-time", catalogSnapshot(null), "CATALOG_KNOWLEDGE_TIME_MISSING"],
    ];
    const missingResults: any[] = [];
    for (const [name, catalog, reason] of cases) {
      const r = run(`instrument/${name}`, data, EARLY, { catalog });
      expect(r.catalogResolution).toEqual({ ok: false, reason });
      expect(r.dti, JSON.stringify(r.errors)).toBeTruthy();
      expect(r.dti.evaluationScope).toBe("HISTORICAL_AS_OF");
      expect(r.dti.instrument).toBeNull();
      expectInstrumentWithheld(r);
      expect(r.dti.inputIdentity).not.toBe(known.dti.inputIdentity);
      missingResults.push(r);
    }
    expectEquivalent(missingResults[1], missingResults[0]);
    expectEquivalent(missingResults[2], missingResults[0]);

    const laterCatalog = resolvePointInTimeFibCatalog(current, SYMBOL, END + 30 * 86400, "fixture");
    expect(laterCatalog.ok).toBe(true);
    if (!laterCatalog.ok) throw new Error("Later catalog control failed");
    const directFuture = run("instrument/direct-future", data, EARLY, {
      catalog: null,
      override: { instrument: laterCatalog.instrument, fibCatalog: laterCatalog.catalog },
    });
    expectInstrumentWithheld(directFuture);

    const historical = authority(EARLY);
    const directCurrent = run("instrument/direct-nonhistorical", data, EARLY, {
      catalog: null,
      override: {
        instrument: historical.instrument,
        fibCatalog: { ...historical.catalog, historical: false },
      },
    });
    expectInstrumentWithheld(directCurrent);

    const availableLater = run("instrument/later-catalog-available", data, END + 30 * 86400, { catalog: current });
    expect(availableLater.catalogResolution.ok).toBe(true);
    expect(availableLater.dti.instrument.catalogVersion).toBe("current-fixture");
    expect(availableLater.fibonacci.reasons).not.toContain("INSTRUMENT_NOT_APPLICABLE");
    expect(transport.catalogCalls).toBe(0);
  }, 120_000);

  it.each(["H1", "H4"])("missing broker offset on %s withholds that timeframe", (tf) => {
    const data = basePair(["H1", "H4"]);
    const control = run(`offset/${tf}/control`, rawData(data, 0), EARLY, { raw: true });
    expectBullish(control, ["H1", "H4"]);

    const raw = rawData(data, 0);
    raw[tf] = rawBars(data[tf]!, null);
    const adapted = adaptHfmHistoricalBars(raw[tf] as never, { symbol: SYMBOL, timeframe: tf, nowUtcSec: EARLY });
    expect(adapted.candles).toHaveLength(N);
    for (const c of adapted.candles as any[]) {
      expect(c.openTimeUtc).toBeNull();
      expect(c.brokerUtcOffsetSec).toBeNull();
      expect(c.closeTimeSec).toBeNull();
      expect(c.candleState).toBe("UNKNOWN");
      expect(c.availabilityStatus).toBe("UNKNOWN");
    }
    records[`offset/${tf}/adapted`] = json(adapted);

    const missing = run(`offset/${tf}/raw-missing`, raw, EARLY, { raw: true });
    expect(missing.resolvedTimeframes).not.toContain(tf);
    expect(missing.errors.join(" ")).toContain(`${tf}: HISTORICAL_ADMISSION_EMPTY`);
    expect(frame(missing, tf).candleCount).toBe(0);

    const canonical = clone(data);
    canonical[tf] = canonical[tf]!.map((c) => ({
      ...c,
      openTimeSec: c.openTimeUtc + 7200,
      closeTimeSec: c.closeTimeUtc + 7200,
      brokerTimestampSec: c.openTimeUtc + 7200,
      timebase: "BROKER_SERVER",
      openTimeUtc: null,
      closeTimeUtc: null,
      timezoneOffsetSec: null,
      brokerUtcOffsetSec: null,
      timestampNormalizationStatus: "UNAVAILABLE",
    }));
    const canonicalMissing = run(`offset/${tf}/canonical-missing`, canonical, EARLY);
    expect(canonicalMissing.resolvedTimeframes).not.toContain(tf);
    expect(canonicalMissing.errors.join(" ")).toContain(`${tf}: HISTORICAL_ADMISSION_EMPTY:MISSING_OPEN_TIME_UTC`);

    for (const r of [missing, canonicalMissing]) {
      if (tf === "H1") {
        expect(r.dti).toBeNull();
        expect(r.analysisStatus).toBe("FAILED_UPSTREAM_DATA");
      } else {
        expect(r.dti).toBeTruthy();
        expect(r.resolvedTimeframes).toEqual(["H1"]);
        expect(r.dti.timeframeSnapshots.map((s: any) => s.timeframe)).toEqual(["H1"]);
        expect(r.dti.inputIdentity).not.toBe(control.dti.inputIdentity);
        expect(r.dti.confluence.families.find((f: any) => f.family === "MTF_ALIGNMENT").counted).toBe(false);
      }
    }
  }, 120_000);

  it.each(PAIRS)("%s/%s earlier cutoff remains unchanged after later information arrives", (lower, higher) => {
    const pair: Pair = [lower, higher];
    const key = `${lower}-${higher}/return`;
    const data = basePair(pair);
    const first = run(`${key}/first`, data, EARLY);
    const frozen = json(first);
    expectBullish(first, pair);

    const full = fullPair(pair, false, false);
    const later = run(`${key}/later`, full, laterOf(pair));
    expect(later.dti).toBeTruthy();
    expect(later.dti.analyticalDirection).toBe("BEARISH");
    expect(later.dti.confluence.directionalScore).toBeLessThan(0);
    expect(later.dti.inputIdentity).not.toBe(first.dti.inputIdentity);

    const returned = run(`${key}/returned`, full, EARLY);
    expectEquivalent(returned, first);
    expectConsumed(returned, basePair(pair));
    expect(first).toEqual(frozen);

    const mismatched = run(`${key}/mismatched-cutoff`, full, EARLY, {
      assessmentTimestamp: iso(laterOf(pair)),
    });
    expect(mismatched.dti).toBeNull();
    expect(mismatched.errors.join(" ")).toContain("HISTORICAL_CUTOFF_INVALID");
  }, 120_000);

  it("cold historical reader loads an isolated offset archive and preserves collector authority", async () => {
    const temp = mkdtempSync(path.join(os.tmpdir(), "p13-historical-reader-"));
    const previousRoot = process.env.KWIZERA_STORAGE_ROOT;
    const offset = 7200;
    const pair: Pair = ["H1", "H4"];
    const original = basePair(pair);
    const revisionAt = END + 120;
    const revised = replace(original, "H1", 35, revisedPrice(original.H1![35]!, revisionAt));
    const versions: Data = {
      H1: [...original.H1!, revised.H1![35]!, ...fullPair(pair, false, false).H1!.slice(N)],
      H4: fullPair(pair, false, false).H4!,
    };
    const archivePath = path.join(temp, "mt5-hfm", "offset-archive", "broker-utc-offset.json");
    mkdirSync(path.dirname(archivePath), { recursive: true });
    const firstObserved = startOf("H4");
    writeFileSync(archivePath, JSON.stringify({
      schemaVersion: 1,
      provider: "HFM_MT5",
      updatedAt: iso(END),
      observations: [{
        offsetSec: offset,
        measuredDeltaSec: offset,
        firstObservedAtBrokerSec: firstObserved + offset,
        firstObservedAtGmtSec: firstObserved,
        observedAtBrokerSec: END + offset,
        observedAtGmtSec: END,
        status: "NORMALIZED",
        source: "open_session_observation",
        brokerIdentity: "controlled-fixture",
        sessionContext: null,
        reason: null,
      }],
    }));

    // Independent prefix: derive normalization metadata from the isolated archive fixture.
    const archivedBars = (rows: Row[]): Row[] => rawBars(rows, offset).map((bar) => ({
      ...bar,
      provenance: "native",
      offsetObservedAtGmtSec: END,
      offsetObservedAtBrokerSec: END + offset,
    }));

    transport.handler = (method, args) => {
      if (method !== "demo.candles") throw new Error(`Unexpected agent method ${method}`);
      const cutoff = args.asOfUtcSec as number;
      const selected = new Map<number, Row>();
      for (const row of versions[args.timeframe] ?? []) {
        if (row.materialRevisionAvailableAtUtcSec > cutoff) continue;
        const prior = selected.get(row.openTimeUtc);
        if (!prior || row.materialRevisionId > prior.materialRevisionId) selected.set(row.openTimeUtc, row);
      }
      const rows = [...selected.values()].sort((a, b) => a.openTimeUtc - b.openTimeUtc);
      return {
        ok: true,
        result: {
          asOfUtcSec: cutoff,
          source: "system_observed_history",
          contract: "hfm-observed-v1",
          provider: "HFM_MT5",
          symbol: SYMBOL,
          timeframe: args.timeframe,
          available: true,
          retrievedAt: iso(END + 30 * 86400),
          candles: rawBars(rows, offset).map((b) => ({
            time: b.time,
            brokerOpenTime: b.brokerOpenTime,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            tickVolume: b.tickVolume,
            realVolume: b.realVolume,
            spread: b.spread,
            materialRevisionAvailableAtUtcSec: b.materialRevisionAvailableAtUtcSec,
            materialRevisionSource: b.materialRevisionSource,
            materialRevisionId: b.materialRevisionId,
          })),
        },
      };
    };

    async function coldRead(name: string, cutoff: number) {
      vi.resetModules();
      const engine = await import("../../../../ai/market-data/mt5-hfm/historical-engine");
      const archive = await import("../../../../ai/market-data/mt5-hfm/offset-archive");
      const pipeline = await import("../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline");
      expect(pipeline.runMifHfmOpportunityPipelineFromSeries).not.toBe(runMifHfmOpportunityPipelineFromSeries);
      expect(archive.getHfmOffsetArchiveObservations()).toEqual([]);
      const callsBefore = transport.calls.length;
      const fetched: Data = {};
      for (const tf of pair) {
        const result = await engine.fetchHfmHistoricalCandles({
          symbol: SYMBOL, timeframe: tf, limit: 300, asOfUtcSec: cutoff, refresh: false,
        });
        expect(result.available, JSON.stringify(result.errors)).toBe(true);
        expect(result.source).toBe("system_observed_history");
        fetched[tf] = result.bars as any[];
      }
      expect(transport.calls.length - callsBefore).toBe(pair.length);
      expect(transport.calls.slice(callsBefore).every((c) =>
        c.method === "demo.candles" && c.args.asOfUtcSec === cutoff)).toBe(true);
      records[`${name}/reader`] = json({
        initialization: "ACTUAL_HISTORICAL_READER_COLD_MODULES_ISOLATED_ARCHIVE",
        transport: "CONTROLLED_IN_MEMORY_AGENT_RESPONSE",
        archive: archive.getHfmOffsetArchiveObservations(),
        bars: fetched,
      });
      const result = run(name, fetched, cutoff, {
        raw: true, offset, pipeline: pipeline.runMifHfmOpportunityPipelineFromSeries,
      });
      return { engine, archive, pipeline, fetched, result };
    }

    try {
      process.env.KWIZERA_STORAGE_ROOT = temp;
      const early = await coldRead("cold/early", EARLY);
      expectBullish(early.result, pair);
      expect(early.archive.getHfmOffsetArchiveObservations()).toHaveLength(1);

      const adaptedExpected: Data = {};
      for (const tf of pair) {
        expect(early.fetched[tf]).toHaveLength(N);
        for (let i = 0; i < N; i++) {
          const bar = early.fetched[tf]![i]!;
          expect(bar.openTimeUtc).toBe(original[tf]![i]!.openTimeUtc);
          expect(bar.brokerUtcOffsetSec).toBe(offset);
          expect(bar.offsetTrust).toBe("TRUSTED_HISTORICAL");
          expect(bar.materialRevisionSource).toBe("SYSTEM_FIRST_SEEN");
        }
        // The revision at END + 120 is already available at the early cutoff (END + 300).
        const eligible = tf === "H1" && revisionAt <= EARLY ? revised[tf]! : original[tf]!;
        expect(early.fetched[tf]).toEqual(archivedBars(eligible));
        const adapted = adaptHfmHistoricalBars(archivedBars(eligible) as never, {
          symbol: SYMBOL, timeframe: tf, nowUtcSec: EARLY,
        });
        expect(adapted.failures).toEqual([]);
        adaptedExpected[tf] = adapted.candles as any[];
        for (const [i, c] of adaptedExpected[tf]!.entries()) {
          expect(c.revisionAvailabilityAuthority).toBe("SYSTEM_FIRST_SEEN");
          expect(c.historicalEvidenceClass).toBe("SYSTEM_OBSERVED_REVISION");
          expect(c.receivedAt).toBe(iso(END + 30 * 86400));
          expect(c.availableAtUtcSec).toBe(eligible[i]!.availableAtUtcSec);
          // replace() clones the series, so identify the revision by its timeframe and index.
          const isRevision = tf === "H1" && i === 35 && revisionAt <= EARLY;
          if (!isRevision) {
            // Preserve broker candle times alongside the normalized UTC open.
            expect(c.openTimeUtc).toBe(original[tf]![i]!.openTimeUtc);
            expect(c.closeTimeSec).toBe(original[tf]![i]!.closeTimeUtc + offset);
            expect(c.brokerTimestampSec).toBe(original[tf]![i]!.openTimeUtc + offset);
            expect(c.availableAtUtcSec).toBe(c.closeTimeSec - offset);
          } else {
            expect(c.availableAtUtcSec).toBe(revisionAt);
          }
          expect(c.availableAtUtcSec).toBe(c.materialRevisionAvailableAtUtcSec);
        }
      }
      const independent = run("cold/early-independent", adaptedExpected, EARLY, { offset });
      expectEquivalent(early.result, independent);
      expect(early.result.trace.snapshotDigest)
        .toBe(createHash("sha256").update(JSON.stringify(adaptedExpected.H1)).digest("hex"));

      const callsBeforeWarm = transport.calls.length;
      const warm = await early.engine.fetchHfmHistoricalCandles({
        symbol: SYMBOL, timeframe: "H1", limit: 300, asOfUtcSec: EARLY, refresh: false,
      });
      expect(transport.calls.length).toBe(callsBeforeWarm);
      expect(warm.bars).toEqual(early.fetched.H1);

      const after = await coldRead("cold/after-revision", revisionAt);
      expect(after.fetched.H1![35]!.materialRevisionId).toBe(revised.H1![35]!.materialRevisionId);
      expect(ohlc(after.fetched.H1![35]!)).toEqual(ohlc(revised.H1![35]!));
      expect(after.fetched.H1![35]!.materialRevisionAvailableAtUtcSec).toBe(revisionAt);
      const revisedAdapted = Object.fromEntries(pair.map((tf) => [
        tf,
        adaptHfmHistoricalBars(archivedBars(revised[tf]!) as never, {
          symbol: SYMBOL, timeframe: tf, nowUtcSec: revisionAt,
        }).candles as any[],
      ]));
      const afterIndependent = run("cold/after-revision-independent", revisedAdapted, revisionAt, { offset });
      expectEquivalent(after.result, afterIndependent);
      expect(after.result.dti.inputIdentity).not.toBe(early.result.dti.inputIdentity);

      const again = await coldRead("cold/early-again", EARLY);
      expectEquivalent(again.result, early.result);

      rmSync(archivePath);
      const noOffset = await coldRead("cold/no-offset", EARLY);
      for (const tf of pair) {
        expect(noOffset.fetched[tf]!.length).toBeGreaterThan(0);
        expect(noOffset.fetched[tf]!.every((b) => b.openTimeUtc == null && b.brokerUtcOffsetSec == null)).toBe(true);
      }
      expect(noOffset.result.dti).toBeNull();
      expect(noOffset.result.analysisStatus).toBe("FAILED_UPSTREAM_DATA");
      expect(noOffset.result.errors.join(" ")).toContain("HISTORICAL_ADMISSION_EMPTY");

      // A reader response without collector authority must be rejected as a whole.
      const handler = transport.handler!;
      transport.handler = (method, args) => {
        const response = handler(method, args);
        delete response.result.candles[0].materialRevisionSource;
        return response;
      };
      vi.resetModules();
      const engine = await import("../../../../ai/market-data/mt5-hfm/historical-engine");
      const rejected = await engine.fetchHfmHistoricalCandles({
        symbol: SYMBOL, timeframe: "H1", limit: 300, asOfUtcSec: EARLY, refresh: false,
      });
      records["cold/rejected-authority"] = json(rejected);
      expect(rejected.available).toBe(false);
      expect(rejected.bars).toEqual([]);
      expect(transport.catalogCalls).toBe(0);
    } finally {
      transport.handler = null;
      vi.resetModules();
      if (previousRoot === undefined) delete process.env.KWIZERA_STORAGE_ROOT;
      else process.env.KWIZERA_STORAGE_ROOT = previousRoot;
      rmSync(temp, { recursive: true, force: true });
    }
  }, 120_000);

  it("P13-F036 as-of reader withholds revisions captured before the candle closed", async () => {
    const temp = mkdtempSync(path.join(os.tmpdir(), "p13-preclose-reader-"));
    const previousRoot = process.env.KWIZERA_STORAGE_ROOT;
    const offset = 7200;
    const archivePath = path.join(temp, "mt5-hfm", "offset-archive", "broker-utc-offset.json");
    mkdirSync(path.dirname(archivePath), { recursive: true });
    writeFileSync(archivePath, JSON.stringify({
      schemaVersion: 1, provider: "HFM_MT5", updatedAt: iso(END),
      observations: [{
        offsetSec: offset, measuredDeltaSec: offset,
        firstObservedAtBrokerSec: startOf("H1") + offset, firstObservedAtGmtSec: startOf("H1"),
        observedAtBrokerSec: END + offset, observedAtGmtSec: END,
        status: "NORMALIZED", source: "open_session_observation",
        brokerIdentity: "controlled-fixture", sessionContext: null, reason: null,
      }],
    }));
    const rows = prefixSeries("H1", true);
    const tip = rows[N - 1]!;
    const captured = observed(tip, END - 700);
    const final = observed(tip, END + 600, 500);
    const cutoff = END + 300;
    transport.handler = (_method, args) => {
      const selected = [...rows.slice(0, N - 1), args.asOfUtcSec == null || args.asOfUtcSec >= END + 600 ? final : captured];
      return {
        ok: true,
        result: {
          asOfUtcSec: args.asOfUtcSec, source: "system_observed_history", contract: "hfm-observed-v1",
          provider: "HFM_MT5", symbol: SYMBOL, timeframe: "H1", available: true,
          candles: rawBars(selected, offset).map((b) => ({
            time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, tickVolume: b.tickVolume,
            materialRevisionAvailableAtUtcSec: b.materialRevisionAvailableAtUtcSec,
            materialRevisionSource: b.materialRevisionSource, materialRevisionId: b.materialRevisionId,
          })),
        },
      };
    };
    try {
      process.env.KWIZERA_STORAGE_ROOT = temp;
      vi.resetModules();
      const engine = await import("../../../../ai/market-data/mt5-hfm/historical-engine");
      const read = (asOfUtcSec: number) => engine.fetchHfmHistoricalCandles({ symbol: SYMBOL, timeframe: "H1", limit: 300, asOfUtcSec });
      const before = await read(cutoff);
      const after = await read(END + 600);
      const view = (r: typeof before) => ({ count: r.count, newestTimestamp: r.newestTimestamp, errors: r.errors, tip: r.bars[r.bars.length - 1] });
      records["cold/pre-close-capture"] = json({ cutoff, before: view(before), after: view(after) });
      expect(before.available).toBe(true);
      expect(before.bars).toHaveLength(N - 1);
      expect(before.count).toBe(N - 1);
      expect(before.newestTimestamp).toBe(END - 7200 + offset);
      expect(before.errors).toContain("PRE_CLOSE_REVISIONS_WITHHELD:1");
      expect(after.bars).toHaveLength(N);
      expect(after.bars[N - 1]!.materialRevisionId).toBe(500);
      expect(after.errors).toEqual([]);
    } finally {
      transport.handler = null;
      vi.resetModules();
      if (previousRoot === undefined) delete process.env.KWIZERA_STORAGE_ROOT;
      else process.env.KWIZERA_STORAGE_ROOT = previousRoot;
      rmSync(temp, { recursive: true, force: true });
    }
  }, 120_000);
});

type HcmCatalog = HfmPointInTimeCatalogSnapshot;

function expectInstrumentWithheld(r: any) {
  expect(r.dti, JSON.stringify(r.errors)).toBeTruthy();
  expect(r.resolvedTimeframes).toEqual(["H1", "H4"]);
  for (const tf of ["H1", "H4"]) {
    const s = tfSnapshot(r, tf);
    expect(s.fibonacciEvidence.eligible, tf).toBe(false);
    expect(s.fibonacciEvidence.reasons, tf).toContain("INSTRUMENT_NOT_APPLICABLE");
    expect(s.fibonacciEvidence.levels, tf).toEqual([]);
    expect(s.harmonicEvidence.eligible, tf).toBe(false);
    expect(s.harmonicEvidence.reasons, tf).toContain("INSTRUMENT_NOT_APPLICABLE");
  }
  expect(r.dti.capabilityMatrix.fibonacci).not.toBe("REUSED_AND_VERIFIED");
  expect(r.dti.capabilityMatrix.harmonicPatterns).not.toBe("REUSED_AND_VERIFIED");
  expect(r.dti.missingInputs).toContain("H1:fibonacci");
}
