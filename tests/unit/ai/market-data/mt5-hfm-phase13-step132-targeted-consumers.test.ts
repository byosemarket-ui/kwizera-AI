/**
 * Phase 13 Step 13.2 — conclusion-relative DTI support across actual consumer contracts.
 * Controlled fixtures and intercepted transport only. No production or paid AI requests.
 */
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({
  history: vi.fn(),
  livePipeline: vi.fn(),
  quote: null as any,
  captureContexts: false,
  contexts: [] as Array<{ engine: string; timeframe: unknown; context: unknown }>,
}));

vi.mock("../../../../ai/market-data/mt5-hfm/historical-engine.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/historical-engine.js")>(),
  fetchHfmHistoricalCandles: io.history,
}));
vi.mock("../../../../ai/market-data/mt5-hfm/quote-service.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/quote-service.js")>(),
  getHfmQuoteService: () => ({ getQuote: () => io.quote }),
}));
vi.mock("../../../../ai/market-data/mt5-hfm/mif/index.js", async (original) => {
  const actual = await original<typeof import("../../../../ai/market-data/mt5-hfm/mif/index.js")>();
  const wrap = <F extends (...args: any[]) => any>(engine: string, fn: F): F => ((...args: any[]) => {
    if (io.captureContexts) {
      io.contexts.push({ engine, timeframe: args[0]?.timeframe, context: args[0]?.currentContext });
    }
    return fn(...args);
  }) as F;
  return {
    ...actual,
    assessMifBuyerSellerPressure: wrap("pressure", actual.assessMifBuyerSellerPressure),
    assessMifCandlestickPatterns: wrap("candlestick", actual.assessMifCandlestickPatterns),
    assessMifFibonacci: wrap("fibonacci", actual.assessMifFibonacci),
    assessMifChartPatterns: wrap("chartPatterns", actual.assessMifChartPatterns),
    assessMifHarmonicPatterns: wrap("harmonic", actual.assessMifHarmonicPatterns),
    runMifHfmOpportunityPipelineLive: io.livePipeline,
  };
});
vi.mock("../../../../ai/market-data/mt5-hfm/catalog-service.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/catalog-service.js")>(),
  getHfmCatalogService: () => ({ load: async () => null, getSymbol: async () => null }),
}));
vi.mock("../../../../ai/market-data/mt5-hfm/fundamentals/index.js", async (original) => ({
  ...await original<typeof import("../../../../ai/market-data/mt5-hfm/fundamentals/index.js")>(),
  buildHfmFundamentalsPackageForSnapshot: async () => null,
  summarizeFundamentalsForUnifiedInput: () => ({
    availability: "NOT_CONFIGURED", informationalOnly: true, rankingUnaffected: true, events: [],
  }),
}));

import { assessMifDeepTechnicalIntelligence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/assess-deep-technical-intelligence.js";
import { assessMifMultiTimeframeRelationships } from "../../../../ai/market-data/mt5-hfm/mif/analysis/mtf-relationships/assess-mtf-relationships.js";
import type { HfmDtiMarketContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/market-freshness.js";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { runMifOpportunityDetection } from "../../../../ai/market-data/mt5-hfm/mif/opportunity-detection/run-opportunity-detection.js";
import { buildStrategyEvidenceSummaryFromContext } from "../../../../ai/market-data/mt5-hfm/mif/opportunity-detection/evidence-summary.js";
import { assembleEvidenceFromProduction } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/assemble-from-production.js";
import { adaptDeepTechnicalIntelligenceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { buildScenarioIntelligence } from "../../../../ai/market-data/mt5-hfm/mif/scenario-intelligence/build-scenarios.js";
import { fuseHfmDirectionalBias } from "../../../../ai/market-data/mt5-hfm/mif/directional-fusion/fuse-directional-bias.js";
import { buildMifAiReasoningContext, isContextBlocked } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { buildMifAiReasoningSystemPrompt, buildMifAiReasoningUserPrompt } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { buildHfmUnifiedAiAnalysisInput } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";
import { buildHfmReasoningSystemPrompt, buildHfmReasoningUserPrompt } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";
import { buildMockValidReasoningPayload } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response.js";
import * as reasoningContextGate from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/context-gate.js";
import {
  __resetReasoningJobStateForTests,
  __setHfmReasoningStorageForTests,
  HfmReasoningStorage,
  runHfmAiReasoning,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/index.js";
import { __setHfmAnalysisStorageForTests, HfmAnalysisStorage } from "../../../../ai/market-data/mt5-hfm/analysis/index.js";
import * as openAiConfig from "../../../../ai/forex-ai/snapshot-openai/config-store.js";
import { openAiChatJson } from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { resetOpenAiInferenceGateForTests } from "../../../../ai/forex-ai/snapshot-openai/concurrency.js";
import { mifInstrumentFromHfmCatalog } from "../../../../ai/market-data/mt5-hfm/mif/canonical/instrument.js";
import { handleMt5HfmMifApi } from "../../../../dev/server/mt5-hfm-mif-api.js";
import { validateHfmReasoningModelResponse } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response.js";
import { collectGroundingErrors, groundingFromUnifiedAllowlist } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/grounding.js";
import { applyPrimaryMarketDirection } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/apply-primary-direction.js";
import { assertNoSecretsInMt5HfmPayload } from "../../../../ai/market-data/mt5-hfm/secrets-guard.js";
import { STEP, candles, csv, mtf, save, structureBundle, withMomentum, withRegime, type Dir } from "./fixtures/p13-targeted-helpers";

type A = any;
const archived = JSON.parse(readFileSync(new URL("./fixtures/p13-f029-eurusd-bearish.json", import.meta.url), "utf8"));
const DIRS: Dir[] = ["BULLISH", "BEARISH"];
const END = Date.parse("2024-01-03T08:00:00.000Z") / 1000;
const NOW = new Date((END + 1) * 1000).toISOString();
const SNAP = "consumers-controlled-snapshot";
const HASH = "a".repeat(64);
const DUMMY_KEY = "sk-test-consumers-not-a-real-key";
const ADMIN = "consumers-test-admin-token";
const TINY_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const TIMEOUT = 120_000;
const instrument = mifInstrumentFromHfmCatalog({
  symbol: "EURUSD", description: "Euro / US Dollar", digits: 5, point: 0.00001, tickSize: 0.00001,
  catalogVersion: "fixture",
} as never);

const ud = (d: Dir): "UP" | "DOWN" => d === "BULLISH" ? "UP" : "DOWN";
const flip = (d: Dir): Dir => d === "BULLISH" ? "BEARISH" : "BULLISH";
const isDir = (d: unknown): d is Dir => d === "BULLISH" || d === "BEARISH";
const SUPPORT_KEYS = [
  "supportSemantics", "supportReference", "bullishCount", "bearishCount", "bullishWeight", "bearishWeight",
  "supportingCount", "opposingCount", "supportingWeight", "opposingWeight", "countedIndependentWeight",
] as const;

let unexpectedNetwork: string[] = [];
const tempDirs: string[] = [];

beforeEach(() => {
  unexpectedNetwork = [];
  io.quote = null;
  io.history.mockReset();
  io.livePipeline.mockReset();
  io.history.mockImplementation(async () => { throw new Error("unconfigured isolated history source"); });
  io.livePipeline.mockImplementation(async () => { throw new Error("unconfigured isolated pipeline source"); });
  resetOpenAiInferenceGateForTests();
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    unexpectedNetwork.push(String(url));
    throw new Error("Network access is disabled in consumer tests");
  }));
});

afterEach(() => {
  const unexpected = [...unexpectedNetwork];
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  resetOpenAiInferenceGateForTests();
  __resetReasoningJobStateForTests();
  __setHfmReasoningStorageForTests(null as never);
  __setHfmAnalysisStorageForTests(null as never);
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  expect(unexpected).toEqual([]);
});

/** Serialize first so artifacts contain exactly what a JSON consumer would receive. */
function serialized(value: unknown): A {
  return value === undefined ? null : JSON.parse(JSON.stringify(value));
}

function sanitized(value: unknown): A {
  return JSON.parse(JSON.stringify(value ?? null, (key, v) => {
    if (["_debugContext", "_rankingRun", "_probabilityBundles"].includes(key)) return undefined;
    if (/^(apiKey|api_key|authorization|password|secret|access_token|token)$/i.test(key)) return "[REDACTED]";
    if (typeof v === "string") {
      if (v.startsWith("data:image/")) return `[image omitted; ${v.length} encoded characters]`;
      return v.split(DUMMY_KEY).join("[REDACTED]").split(ADMIN).join("[REDACTED]")
        .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[REDACTED]");
    }
    return v;
  }));
}

function artifact(name: string, value: unknown): A {
  const clean = sanitized({ evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY", paidAiRequests: 0, ...(value as object) });
  save(`consumers-${name}.json`, clean);
  return clean;
}

function rows(d: Dir, tf = "H1", n = 80, symbol = "EURUSD"): A[] {
  return candles(n, d === "BULLISH", symbol, tf, END - n * STEP[tf]!).map((c, i) => ({
    ...c,
    openTimeUtc: c.openTimeSec,
    brokerUtcOffsetSec: 0,
    timestampNormalizationStatus: "NORMALIZED",
    availableAtUtcSec: c.closeTimeSec,
    materialRevisionAvailableAtUtcSec: c.closeTimeSec,
    materialRevisionId: i + 1,
    revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
    materialRevisionSource: "SYSTEM_FIRST_SEEN",
  }));
}

function market(at = NOW, closed = false): HfmDtiMarketContext {
  return {
    providerId: "HFM_MT5", providerSymbol: "EURUSD",
    quoteStatus: closed ? "MARKET_CLOSED" : "LIVE",
    quoteFreshnessStatus: closed ? "MARKET_CLOSED" : "FRESH_TICK",
    marketSessionState: closed ? "MARKET_CLOSED" : "MARKET_OPEN",
    brokerClockFrozen: false,
    quoteTimestampUtc: closed ? null : Math.floor(Date.parse(at) / 1000),
    feedFreshness: closed ? "MARKET_CLOSED" : "LIVE",
  };
}

type Kind = "positive" | "single-source" | "archived-single-source" | "missing" | "historical"
  | "unsupported" | "conflicting" | "closed-market";
const KINDS: Kind[] = [
  "positive", "single-source", "archived-single-source", "missing", "historical",
  "unsupported", "conflicting", "closed-market",
];

interface Controlled {
  name: string;
  kind: Kind;
  d: Dir;
  dti: A;
  bundle: A;
  relationships: A;
  at: string;
}

function controlled(d: Dir, kind: Kind): Controlled {
  const bull = d === "BULLISH";
  const o = flip(d);
  let bundle: A = structureBundle(bull);
  let relationships: A = null;
  let at = NOW;
  const extra: A = { evaluationScope: "LIVE", instrument, marketContext: market() };
  switch (kind) {
    case "positive":
      bundle = withMomentum(bundle, ud(d));
      relationships = mtf(ud(d), ud(d), ud(d));
      break;
    case "single-source":
      bundle = { timeframe: "H1" };
      relationships = mtf(ud(d), "UNKNOWN", ud(d));
      break;
    case "archived-single-source":
      bundle = { timeframe: "H1" };
      relationships = structuredClone(archived.mtf);
      at = archived.assessedAt;
      if (bull) {
        relationships.directional.higherDirection = "UP";
        relationships.directional.lowerDirection = "UP";
        relationships.higherSummary.consensusDirection = "UP";
        relationships.lowerSummary.consensusDirection = "UP";
        relationships.directional.explanation = "controlled bullish mirror of archived decision fields";
      }
      extra.marketContext = market(at, true);
      break;
    case "missing":
      bundle = { timeframe: "H1" };
      break;
    case "historical":
      bundle = withMomentum(bundle, ud(d));
      relationships = mtf(ud(d), ud(d), ud(d));
      extra.evaluationScope = "HISTORICAL_AS_OF";
      break;
    case "unsupported":
      bundle.marketStructure = { ...bundle.marketStructure, contractVersion: "0.0.0", engineVersion: "0.0.0" };
      break;
    case "conflicting":
      bundle = withMomentum(bundle, ud(o));
      relationships = mtf(ud(d), ud(d), ud(d));
      relationships.conflicts.disagreeingTimeframes = ["M15"];
      break;
    case "closed-market":
      bundle.integrity = { ...bundle.integrity, status: "VALID" };
      bundle.marketStructure = { ...bundle.marketStructure, status: "VALID" };
      extra.marketContext = market(at, true);
      break;
  }
  const dti = assessMifDeepTechnicalIntelligence({
    providerSymbol: "EURUSD", primaryTimeframe: "H1", timeframeBundles: [bundle],
    mtfRelationships: relationships, assessmentTimestamp: at, ...extra,
  } as never);
  return { name: `${kind}-${d.toLowerCase()}`, kind, d, dti, bundle, relationships, at };
}

const pipelineCache = new Map<string, A>();
function pipeline(d: Dir, kind: "positive" | "historical" | "conflicting" | "closed-market" | "missing" | "unsupported" = "positive"): A {
  const key = `${d}:${kind}`;
  if (!pipelineCache.has(key)) {
    const tfs = kind === "unsupported" ? ["MN1"] : ["H4", "H1", "M15"];
    const series = tfs.map((tf) => {
      const direction = kind === "conflicting" && tf !== "H1" ? flip(d) : d;
      const data = kind === "missing" ? [] : rows(direction, tf === "MN1" ? "H1" : tf);
      return {
        timeframe: tf, bars: [], candles: data,
        freshness: kind === "historical" ? "HISTORICAL" : kind === "closed-market" ? "MARKET_CLOSED" : "LIVE",
        ...(kind === "historical" ? { revisionCutoffUtcSec: END + 1 } : {}),
      };
    });
    pipelineCache.set(key, runMifHfmOpportunityPipelineFromSeries({
      requestId: `consumers-${key}`,
      providerId: "HFM_MT5",
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      timeframes: tfs,
      series,
      instrument,
      assessmentTimestamp: NOW,
      marketContext: market(NOW, kind === "closed-market"),
      maxCandleAgeSec: null,
    } as never, { persist: false, includeDebugContext: true }));
  }
  return pipelineCache.get(key);
}

function odContext(result: A, relationships: A = null): A {
  if (result._debugContext && relationships === null) return result._debugContext;
  return {
    contextVersion: "1.0.0",
    providerId: "HFM_MT5",
    providerSymbol: result.providerSymbol,
    instrument: instrument,
    assessmentTimestamp: result.marketDataTimestamp ?? NOW,
    timebase: "UTC",
    dataQualityStatus: result.dataQualityStatus,
    availableTimeframeRoles: result.availableTimeframeRoles ?? [],
    evidence: result.evidenceRefs ?? [],
    regime: null,
    mtfRelationships: relationships,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalDetectionContextOnly: true,
  };
}

/**
 * Controlled DTI is delivered through the real production evidence projector.
 * The surrounding result is an actual pipeline result; unrelated candidates are removed.
 */
function controlledEnvelope(c: Controlled): A {
  const base = pipeline(c.d, "positive");
  const evidenceRefs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: c.at,
    dataQualityStatus: "WARNING",
    integrity: c.bundle.integrity ?? null,
    regime: c.bundle.regime ?? null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: c.relationships,
    marketStructure: c.bundle.marketStructure ?? null,
    momentum: c.bundle.momentum ?? null,
    deepTechnicalIntelligence: c.dti,
    primaryCandles: c.bundle.marketStructure ? rows(c.d) : [],
  } as never);
  const result: A = {
    ...base,
    requestId: `consumers-${c.name}`,
    marketDataTimestamp: c.at,
    processingTimestamp: c.at,
    dataQualityStatus: "WARNING",
    dataQualityDiagnostics: null,
    analysisStatus: "OK_EMPTY_CANDIDATES",
    deepTechnicalIntelligence: c.dti,
    evidenceRefs,
    timeframeSnapshots: [],
    mtfStatus: c.relationships?.status ?? null,
    mtfRelation: c.relationships?.directional?.relation ?? null,
    detection: null,
    candidateCount: 0,
    eligibility: [],
    ranking: null,
    probabilityIntelligence: null,
    warnings: [...(c.dti.marketFreshness?.limitations ?? [])],
    _debugContext: undefined,
    _rankingRun: null,
    _probabilityBundles: null,
  };
  const context = odContext(result, c.relationships);
  result._debugContext = context;
  result.detection = runMifOpportunityDetection({ context, reportMissingDetectors: false });
  return result;
}

function chartsContext(d: Dir, at = NOW): A {
  const historical = rows(d, "H1", 40).map((c) => ({
    symbol: "EURUSD", provider: "HFM_MT5", timeframe: "H1", timestamp: c.openTimeSec,
    open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: 100, realVolume: null,
    volumeType: "tick", provenance: "native", isCurrent: false, sourceTimestamp: c.openTimeSec,
    normalizedAt: c.availableAt, availableAt: c.availableAt, openTimeUtc: c.openTimeSec,
    brokerUtcOffsetSec: 0, timestampNormalizationStatus: "NORMALIZED", timebase: "UTC",
  }));
  const timeframes: A = {};
  for (const tf of ["H4", "H1", "M30", "M15", "M5"]) {
    timeframes[tf] = tf === "H1"
      ? {
        timeframe: tf, symbol: "EURUSD", candleCount: historical.length, historical, current: null,
        oldestTimestamp: historical[0].timestamp, newestTimestamp: historical[historical.length - 1].timestamp,
        freshness: "LIVE", connectionStatus: "CONNECTED", validationStatus: "ok",
        sourceProvenance: "HFM_MT5", errors: [], missing: false,
      }
      : { timeframe: tf, symbol: "EURUSD", candleCount: 0, historical: [], current: null, missing: true };
  }
  return {
    ok: true, state: "COMPLETED",
    job: {
      jobId: "consumers-job", provider: "HFM_MT5", symbolAtStart: "EURUSD", selectedSymbolVersion: 1,
      chartTimeframeAtStart: "H1", analysisTimeframes: ["H1", "H4", "M30", "M15", "M5"],
      startedAt: at, completedAt: at, status: "COMPLETED",
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
    },
    snapshot: {
      snapshotId: SNAP, snapshotHash: HASH, hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5", symbol: "EURUSD", capturedAt: at, chartTimeframeAtStart: "H1", timeframes,
      dataQuality: { status: "VALID", approvedForAiReasoning: true, errors: [], warnings: [], policyNote: "controlled" },
      synchronization: {
        status: "OK", symbol: "EURUSD", timeframesPresent: ["H1"], timeframesMissing: ["H4", "M30", "M15", "M5"],
        latestQuoteTimestamp: null, latestCandleByTf: { H1: historical[historical.length - 1].timestamp },
        warnings: [], errors: [],
      },
      quote: { symbol: "EURUSD", freshness: "LIVE", marketSessionState: "OPEN", connectionStatus: "CONNECTED" },
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
    },
    timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
    diagnostics: [], chartImages: {},
    placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
  };
}

function consume(result: A, d: Dir): A {
  const dti = result.deepTechnicalIntelligence ?? null;
  const context = result._debugContext ?? odContext(result);
  const detection = runMifOpportunityDetection({ context });
  const summary = buildStrategyEvidenceSummaryFromContext(context);
  const assembled = assembleEvidenceFromProduction({
    result, analysisId: SNAP, snapshotId: SNAP, snapshotIdSourceVerified: true,
    eligibility: result.eligibility ?? [],
  });
  const typed = dti ? adaptDeepTechnicalIntelligenceToEvidence(dti, { analysisId: SNAP, snapshotId: SNAP }) : null;
  const enriched = assembleEvidenceFromProduction({
    result, analysisId: SNAP, snapshotId: SNAP, snapshotIdSourceVerified: true,
    extraItems: typed ? [typed] : [],
  });
  const scenarios = buildScenarioIntelligence({
    pipeline: result, snapshotId: SNAP, snapshotHash: HASH, snapshotIdSourceVerified: true,
  });
  const at = dti?.assessmentTimestamp ?? NOW;
  // Production orchestration assembles only production references; keep that path separate.
  const productionFusion = fuseHfmDirectionalBias({
    symbol: "EURUSD", timeframe: "H1", scenarioPackage: scenarios.package,
    evidencePackage: assembled, pipeline: result, generatedAt: at,
  });
  const typedOnly = typed ? { ...enriched, items: enriched.items.filter((i) => i.evidenceId === typed.evidenceId) } : null;
  const fusion = fuseHfmDirectionalBias({
    symbol: "EURUSD", timeframe: "H1", scenarioPackage: null,
    evidencePackage: typedOnly, generatedAt: at,
  });
  const orchestration = {
    snapshotId: SNAP, snapshotHash: HASH, providerSymbol: "EURUSD",
    evidencePackage: assembled, directionalFusion: productionFusion, warnings: [], limitations: [],
  };
  const chartContext = chartsContext(d, at);
  const charts = buildHfmUnifiedAiAnalysisInput({
    analysisId: "consumers-analysis", context: chartContext, imageRefs: [],
    orchestration: orchestration as never, scenarioPackage: scenarios.package,
  });
  const mifContext = buildMifAiReasoningContext({ result });
  return {
    result, dti, context, detection, summary, assembled, typed, enriched, scenarios,
    productionFusion, fusion, orchestration, chartContext, charts, mifContext,
  };
}

function measure(item: A, id: string): unknown {
  return item?.measurements?.find((m: A) => m.id === id)?.value;
}
function hasMeasure(item: A, id: string): boolean {
  return Array.isArray(item?.measurements) && item.measurements.some((m: A) => m.id === id);
}
function measurementsSupport(item: A): A {
  return Object.fromEntries(SUPPORT_KEYS.filter((k) => hasMeasure(item, k)).map((k) => [k, measure(item, k)]));
}
function expectedSupport(dti: A): A {
  const c = dti?.confluence?.coverage;
  if (!c) {
    return {
      supportSemantics: "LEGACY_OR_UNAVAILABLE", supportReference: null,
      bullishCount: null, bearishCount: null, bullishWeight: null, bearishWeight: null,
      supportingCount: null, opposingCount: null, supportingWeight: null, opposingWeight: null,
      countedIndependentWeight: null,
    };
  }
  return Object.fromEntries(SUPPORT_KEYS.map((k) => [k, c[k] ?? null]));
}

function checkDti(dti: A): void {
  expect(dti).toBeTruthy();
  const c = dti.confluence.coverage;
  const counted = dti.confluence.families.filter((f: A) => f.counted);
  if (isDir(dti.analyticalDirection)) {
    const d = dti.analyticalDirection;
    expect(dti.directionalConclusion).toBe("SUPPORTED");
    expect(c.supportSemantics).toBe("CONCLUSION_RELATIVE_V1");
    expect(c.supportReference).toBe(d);
    expect(counted.every((f: A) => f.direction === d)).toBe(true);
    expect(c.supportingCount).toBe(counted.length);
    expect(c.opposingCount).toBe(0);
    expect(c.supportingWeight).toBeCloseTo(counted.reduce((s: number, f: A) => s + f.weight, 0), 12);
    expect(c.opposingWeight).toBe(0);
    for (const row of dti.supportingEvidence) expect(row.split(":")[1]).toBe(d);
    expect(dti.contradictingEvidence).toEqual([]);
  } else {
    expect(dti.directionalConclusion).not.toBe("SUPPORTED");
    expect(dti.supportingEvidence).toEqual([]);
    expect(dti.contradictingEvidence).toEqual([]);
    if (c) {
      expect(c.supportReference).toBeNull();
      for (const k of ["supportingCount", "opposingCount", "supportingWeight", "opposingWeight"]) {
        expect(c[k], k).toBeNull();
      }
    }
  }
  if (c) {
    expect(c.bullishCount).toBe(counted.filter((f: A) => f.direction === "BULLISH").length);
    expect(c.bearishCount).toBe(counted.filter((f: A) => f.direction === "BEARISH").length);
  }
  safe(dti);
}

function safe(value: A): void {
  if (!value) return;
  for (const k of ["placesOrders", "mutatesBroker", "acceptsForExecution"]) {
    if (k in value) expect(value[k], k).toBe(false);
  }
}

function checkSupport(actual: A, dti: A, label: string): void {
  expect(actual, label).toBeTruthy();
  expect(serialized(actual), label).toEqual(serialized(expectedSupport(dti)));
}

/** Inspect every serialized DTI support projection, including per-item measurements. */
function checkNoReversedSupport(value: A, dti: A, label: string): void {
  const expected = expectedSupport(dti);
  const visit = (v: A, at: string): void => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => visit(x, `${at}[${i}]`));
      return;
    }
    const projections: A[] = [];
    if (Object.prototype.hasOwnProperty.call(v, "supportSemantics")) projections.push(v);
    if (hasMeasure(v, "supportSemantics")) projections.push(measurementsSupport(v));
    for (const p of projections) {
      for (const k of SUPPORT_KEYS) {
        if (Object.prototype.hasOwnProperty.call(p, k)) {
          expect(p[k] ?? null, `${label} ${at}.${k}`).toEqual(expected[k] ?? null);
        }
      }
    }
    for (const [k, child] of Object.entries(v)) visit(child, `${at}.${k}`);
  };
  visit(value, "$");
}

type Probe = string | ((v: A) => { path: string; found: boolean; value: unknown });
const FIELD_NAMES = [
  "sourceIdentity", "primaryTimeframe", "scope", "instrument", "usableTime", "direction", "grade",
  "coverage", "supportingCount", "supportingWeight", "opposingCount", "opposingWeight",
  "evidenceQuality", "omissionReasons", "singleSourceLimitation", "closedMarketLimitations",
] as const;

function lookup(value: A, probe: Probe | undefined): A {
  if (!probe) return { status: "ABSENT", path: null };
  let pathText: string;
  let found = true;
  let current = value;
  if (typeof probe === "function") {
    const r = probe(value);
    pathText = r.path; found = r.found; current = r.value;
  } else {
    pathText = probe;
    for (const part of probe.split(".")) {
      if (current != null && typeof current === "object" && Object.prototype.hasOwnProperty.call(current, part)) {
        current = current[part];
      } else {
        found = false; current = undefined; break;
      }
    }
  }
  if (!found || current === undefined) return { status: "ABSENT", path: pathText };
  return { status: current === null ? "NULL" : "PRESENT", path: pathText, value: serialized(current) };
}
const m = (id: string): Probe => (v) => ({
  path: `measurements[${id}]`, found: hasMeasure(v, id), value: measure(v, id),
});
const matching = (pathText: string, pattern: RegExp): Probe => (v) => {
  const r = lookup(v, pathText);
  if (r.status !== "PRESENT") return { path: pathText, found: r.status === "NULL", value: null };
  const list: unknown[] = Array.isArray(r.value) ? r.value : [r.value];
  const hits = list.filter((x) => pattern.test(String(x)));
  return { path: `${pathText} matching ${pattern.source}`, found: hits.length > 0, value: hits };
};

function inventory(value: A, probes: Partial<Record<typeof FIELD_NAMES[number], Probe>>): A {
  return Object.fromEntries(FIELD_NAMES.map((f) => [f, lookup(value, probes[f])]));
}

function directInventory(dti: A): A {
  return inventory(dti, {
    sourceIdentity: "assessmentId", primaryTimeframe: "primaryTimeframe", scope: "evaluationScope",
    instrument: "instrument.providerSymbol", usableTime: "latestRequiredUsableTimeSec",
    direction: "analyticalDirection", grade: "confluence.grade", coverage: "confluence.coverage",
    supportingCount: "confluence.coverage.supportingCount", supportingWeight: "confluence.coverage.supportingWeight",
    opposingCount: "confluence.coverage.opposingCount", opposingWeight: "confluence.coverage.opposingWeight",
    evidenceQuality: "evidenceQuality", omissionReasons: "omittedEvidence",
    singleSourceLimitation: "confluence.singleSourceLimitation",
    closedMarketLimitations: matching("limitations", /DTI_CLOSED_MARKET_REFERENCE_NOT_CURRENT_LIVE/),
  });
}
function evidenceInventory(item: A, instrumentPath = "instrument.providerSymbol"): A {
  return inventory(item, {
    sourceIdentity: item && "provenance" in item ? "provenance.sourceAssessmentId" : "sourceAssessmentId",
    primaryTimeframe: m("primaryTimeframe"), scope: m("evaluationScope"), instrument: instrumentPath,
    usableTime: m("decisionUsableTimeSec"),
    direction: m("analyticalDirection"), grade: m("confluenceGrade"), coverage: m("coverage"),
    supportingCount: m("supportingCount"), supportingWeight: m("supportingWeight"),
    opposingCount: m("opposingCount"), opposingWeight: m("opposingWeight"),
    evidenceQuality: m("evidenceQuality"), singleSourceLimitation: m("singleSource"),
    closedMarketLimitations: matching("warnings", /DTI_CLOSED_MARKET_REFERENCE_NOT_CURRENT_LIVE/),
  });
}
function compactInventory(dti: A): A {
  return inventory(dti, {
    sourceIdentity: "assessmentId", primaryTimeframe: "primaryTimeframe", scope: "evaluationScope",
    usableTime: "time.decisionUsableTimeSec",
    direction: "analyticalDirection", grade: "confluenceGrade", coverage: "coverage",
    supportingCount: "support.supportingCount", supportingWeight: "support.supportingWeight",
    opposingCount: "support.opposingCount", opposingWeight: "support.opposingWeight",
    evidenceQuality: "evidenceQuality", singleSourceLimitation: "singleSourceLimitation",
  });
}

function requestInventory(request: A, dtiPath: string, symbolPath: string, limitationPath: string): A {
  const dti = lookup(request, dtiPath);
  const source = dti.status === "PRESENT" ? dti.value : null;
  const inv = compactInventory(source);
  for (const f of FIELD_NAMES) {
    if (inv[f].path) inv[f].path = `${dtiPath}.${inv[f].path}`;
  }
  inv.instrument = lookup(request, symbolPath);
  inv.closedMarketLimitations = lookup(request, matching(limitationPath, /CLOSED_MARKET/));
  return inv;
}

function fusionInventory(fusion: A): A {
  const atom = fusion?.atoms?.find((a: A) => a.family === "DTI");
  const note = (key: string): Probe => (v) => {
    const pairs = String(v?.note ?? "").split(";");
    const hit = pairs.find((p) => p.startsWith(`${key}=`));
    const raw = hit?.slice(key.length + 1);
    return {
      path: `atoms[DTI].note.${key}`, found: hit != null,
      value: raw === "null" ? null : raw != null && raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : raw,
    };
  };
  const inv = inventory(atom, {
    usableTime: note("decisionUsableTimeSec"),
    direction: "side", supportingCount: note("supportingCount"), supportingWeight: note("supportingWeight"),
    opposingCount: note("opposingCount"), opposingWeight: note("opposingWeight"),
  });
  return inv;
}

function dtiRef(result: A): A {
  return result?.evidenceRefs?.find((e: A) => e.evidenceId === "ume.deep_technical_intelligence") ?? null;
}
function dtiItem(pkg: A): A {
  return pkg?.items?.find((e: A) => e.evidenceId === "ume.deep_technical_intelligence") ?? null;
}

function parseMif(user: string): A {
  const start = user.indexOf("CONTEXT_JSON:");
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = user.slice(start + "CONTEXT_JSON:".length);
  const end = rest.indexOf("\n\nREQUIRED_OUTPUT_SCHEMA:");
  expect(end).toBeGreaterThanOrEqual(0);
  return JSON.parse(rest.slice(0, end).trim());
}
function messageText(body: A, role: "system" | "user"): string {
  const content = body.messages.find((x: A) => x.role === role)?.content;
  if (typeof content === "string") return content;
  return (content ?? []).filter((p: A) => p.type === "text").map((p: A) => p.text).join("\n");
}
function parseCharts(body: A): A {
  const text = messageText(body, "user");
  const marker = "UNIFIED_AI_ANALYSIS_INPUT_JSON:\n";
  const start = text.indexOf(marker);
  expect(start).toBeGreaterThanOrEqual(0);
  return JSON.parse(text.slice(start + marker.length));
}

type Reply = { kind: "json"; data: A } | { kind: "http"; status: number };
function intercept(reply: (body: A, index: number) => Reply): A[] {
  const captured: A[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: unknown, init: A) => {
    if (String(url) !== "https://api.openai.com/v1/chat/completions") {
      unexpectedNetwork.push(String(url));
      throw new Error("Unexpected network request");
    }
    const body = JSON.parse(String(init.body));
    captured.push(body);
    const r = reply(body, captured.length - 1);
    if (r.kind === "http") {
      return new Response(JSON.stringify({ error: { message: "controlled transport failure" } }), {
        status: r.status, headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(r.data) } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  return captured;
}

function mifResponse(ctx: A, unknownRef?: string): A {
  const direction = ctx.deepTechnical?.analyticalDirection;
  const id = ctx.availableEvidenceIds.includes("ume.deep_technical_intelligence")
    ? "ume.deep_technical_intelligence" : null;
  const refs = unknownRef ? [unknownRef] : id && isDir(direction) ? [id] : [];
  const scenario = (side: Dir) => ({
    side, status: "WAITING_FOR_CONFIRMATION", summary: "Confirmation remains pending.",
    supportingEvidenceRefs: side === direction || unknownRef ? refs : [],
    contradictingEvidenceRefs: [], missingEvidence: [], confirmationConditions: [],
    invalidationConditions: [], claimKinds: ["HYPOTHESIS"],
    priceContextStatus: "LEVELS_NOT_PROVIDED", priceContextNotes: [],
  });
  const out: A = {};
  for (const k of [
    "marketOverview", "higherTimeframeAnalysis", "intermediateTimeframeAnalysis", "lowerTimeframeAnalysis",
    "marketStructureAnalysis", "marketRegimeAnalysis", "liquidityAnalysis", "momentumAnalysis",
    "displacementAnalysis", "patternAnalysis", "opportunityAnalysis", "rankingInterpretation",
    "probabilityInterpretation", "evidenceSummary", "scenarioComparison", "reasoningConclusion",
  ]) out[k] = "Confirmation remains pending.";
  return {
    ...out, bullishScenario: scenario("BULLISH"), bearishScenario: scenario("BEARISH"),
    confirmationConditions: [], invalidationConditions: [], missingInformation: [], contradictions: [],
    reasoningLimitations: [], evidenceSupportStatus: "LOW_EVIDENCE_SUPPORT", citedEvidenceRefs: refs,
  };
}

async function sendMif(result: A, mode: "valid" | "unknown" | "failure" | "unsafe" = "valid"): Promise<A> {
  const captured = intercept((body) => {
    if (mode === "failure") return { kind: "http", status: 401 };
    const ctx = parseMif(messageText(body, "user"));
    const data = mifResponse(ctx, mode === "unknown" ? "invented-consumer-evidence" : undefined);
    if (mode === "unsafe") data.reasoningConclusion = "Guaranteed profit. Buy now, this setup cannot fail.";
    return { kind: "json", data };
  });
  // The injected transport is the real serializer, whose fetch is intercepted above.
  const run = await runMifAiMarketReasoning({
    result, chatJson: openAiChatJson, calculatedAt: result.deepTechnicalIntelligence?.assessmentTimestamp ?? NOW,
  });
  const context = captured.length ? parseMif(messageText(captured[0], "user")) : null;
  return { captured, run, context };
}

async function sendCharts(c: A, mode: "valid" | "unknown" | "failure" | "unsafe" = "valid"): Promise<A> {
  __resetReasoningJobStateForTests();
  const tmp = mkdtempSync(path.join(os.tmpdir(), "p13-consumers-"));
  tempDirs.push(tmp);
  vi.stubEnv("KWIZERA_STORAGE_ROOT", tmp);
  const reasonStore = new HfmReasoningStorage(tmp);
  const analysisStore = new HfmAnalysisStorage(tmp);
  __setHfmReasoningStorageForTests(reasonStore);
  __setHfmAnalysisStorageForTests(analysisStore);
  await reasonStore.ensureReady();
  await analysisStore.ensureReady();
  vi.spyOn(analysisStore, "loadIntelligenceOrchestration").mockResolvedValue(c.orchestration);
  vi.spyOn(analysisStore, "loadScenarioPackage").mockResolvedValue(c.scenarios.package);
  const imageTfs = ["H1", "M30", "M15", "M5"];
  vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
    ok: true,
    evidence: {
      context: c.chartContext, contextId: SNAP, snapshotId: SNAP, snapshotHash: HASH, symbol: "EURUSD",
      imageRefs: imageTfs.map((tf, i) => ({
        timeframe: tf, imageId: `image-${i}`, imageHash: String(i + 1).repeat(64),
        snapshotId: SNAP, snapshotHash: HASH, validationStatus: "ok",
      })),
      images: imageTfs.map((tf, i) => ({ timeframe: tf, mimeType: "image/png", base64: TINY_PNG, imageId: `image-${i}` })),
    },
  } as never);
  vi.spyOn(openAiConfig, "getForexOpenAiConfigStore").mockReturnValue({
    getPublicStatus: async () => ({ configured: true, vaultUnlocked: true, model: "gpt-6-luna", modelEligible: true }),
    getApiKey: async () => DUMMY_KEY,
  } as never);

  let primary: A = null;
  const captured = intercept((body) => {
    if (mode === "failure") return { kind: "http", status: 401 };
    if (!primary) primary = parseCharts(body);
    const id = primary.deterministicEvidence?.deepTechnical?.evidenceId;
    const grounded = id && primary.availableEvidenceIds.includes(id) ? [id] : [];
    const payload = buildMockValidReasoningPayload({
      symbol: "EURUSD", contextId: SNAP, snapshotId: SNAP, snapshotHash: HASH,
      model: "gpt-6-luna", analysisId: primary.analysisId, action: "NO_TRADE",
      supportingEvidenceIds: mode === "unknown" ? ["invented-consumer-evidence"] : grounded,
    }) as A;
    payload.decision.summary = mode === "unsafe"
      ? "Guaranteed reversal from this level."
      : "Confirmation remains pending; this is analytical context only.";
    return { kind: "json", data: payload };
  });
  const record = await runHfmAiReasoning({ contextId: SNAP });
  return { captured, record, context: primary };
}

const TIME_KEYS = ["decisionTimeContractVersion", "latestRequiredUsableTimeSec", "decisionUsableTimeSec",
  "primaryStructureUsableTimeSec", "latestContributingDirectionalEvidenceTimeSec", "decisionTimeAuthority"];
function expectedTimeStatus(dti: A): string {
  return dti.decisionTimeAuthority === "NO_APPLICABLE_USABLE_TIME" && dti.status === "BLOCKED"
    ? "UNSUPPORTED_REFERENCE" : dti.decisionTimeAuthority;
}
function checkTime(value: A, dti: A, label: string): void {
  expect(dti.decisionTimeContractVersion, label).toBe("DTI_DECISION_TIME_V1");
  expect(value?.usableTimeStatus, label).toBe(expectedTimeStatus(dti));
  for (const k of TIME_KEYS) expect(value[k] ?? null, `${label} ${k}`).toBe(dti[k] ?? null);
}

function checkMifRequest(mif: A, dti: A): void {
  if (!mif.context) return;
  const ctx = mif.context;
  expect(ctx.providerId).toBe("HFM_MT5");
  expect(ctx.providerSymbol).toBe("EURUSD");
  expect(ctx.primaryTimeframe).toBe("H1");
  expect(ctx.evidenceSummaries.length).toBeLessThanOrEqual(80);
  expect(ctx.candidates.length).toBeLessThanOrEqual(20);
  for (const e of ctx.evidenceSummaries) expect(e.notes.length).toBeLessThanOrEqual(241);
  safe(ctx);
  if (!dti) {
    expect(ctx.deepTechnical).toBeNull();
    expect(ctx.knownLimitations).toContain("deepTechnicalIntelligence=MISSING");
    return;
  }
  expect(ctx.deepTechnical.assessmentId).toBe(dti.assessmentId);
  expect(ctx.deepTechnical.inputIdentity).toBe(dti.inputIdentity);
  expect(ctx.deepTechnical.primaryTimeframe).toBe(dti.primaryTimeframe);
  expect(ctx.deepTechnical.evaluationScope).toBe(dti.evaluationScope ?? null);
  expect(ctx.deepTechnical.analyticalDirection).toBe(dti.analyticalDirection);
  expect(ctx.deepTechnical.confluenceGrade).toBe(dti.confluence.grade);
  expect(ctx.deepTechnical.evidenceQuality).toBe(dti.evidenceQuality);
  expect(ctx.deepTechnical.coverage).toBe(dti.confluence.coverage?.configuredCoverage ?? null);
  expect(ctx.deepTechnical.marketFreshness).toBe(dti.marketFreshness?.classification ?? null);
  expect(ctx.deepTechnical.currentLiveEvidenceEligible).toBe(dti.marketFreshness?.currentLiveEvidenceEligible === true);
  checkSupport(ctx.deepTechnical.support, dti, "MIF AI");
  checkTime(ctx.deepTechnical.time, dti, "MIF AI");
}

function checkChartsRequest(payload: A, dti: A): void {
  expect(payload.symbol).toBe("EURUSD");
  expect(payload.provider).toBe("HFM_MT5");
  expect(payload.deterministicEvidence.items.length).toBeLessThanOrEqual(80);
  safe(payload.safety);
  const received = payload.deterministicEvidence.deepTechnical;
  if (!dti) {
    expect(received).toBeNull();
    expect(payload.inputWarnings).toContain("deepTechnicalIntelligence=MISSING");
    return;
  }
  expect(received).toBeTruthy();
  expect(received.assessmentId).toBe(dti.assessmentId);
  expect(received.primaryTimeframe).toBe(dti.primaryTimeframe);
  expect(received.analyticalDirection).toBe(dti.analyticalDirection);
  expect(received.directionalConclusion).toBe(dti.directionalConclusion ?? null);
  expect(received.evaluationScope).toBe(dti.evaluationScope ?? null);
  expect(received.confluenceGrade).toBe(dti.confluence.grade);
  expect(received.evidenceQuality).toBe(dti.evidenceQuality);
  expect(received.coverage).toBe(dti.confluence.coverage?.configuredCoverage ?? null);
  expect(received.singleSourceLimitation).toBe(dti.confluence.singleSourceLimitation === true);
  expect(received.marketFreshness).toBe(dti.marketFreshness?.classification ?? null);
  expect(received.currentLiveEvidenceEligible).toBe(dti.marketFreshness?.currentLiveEvidenceEligible === true);
  checkSupport(received.support, dti, "Charts AI");
  checkTime(received.time, dti, "Charts AI");
  if (dti.confluence.singleSourceLimitation) {
    expect(payload.inputWarnings).toContain("DTI_SINGLE_INDEPENDENT_SOURCE_is_not_full_confluence");
  }
  if (dti.marketFreshness && dti.marketFreshness.classification !== "CURRENT_FRESH_MARKET") {
    expect(payload.inputWarnings).toContain(`DTI_marketFreshness=${dti.marketFreshness.classification}`);
  }
}

function checkConsumers(c: A): void {
  const { dti, result } = c;
  if (dti) checkDti(dti);
  const ref = dtiRef(result);
  const item = dtiItem(c.assembled);
  const typed = c.typed ? c.enriched.items.find((e: A) => e.evidenceId === c.typed.evidenceId) : null;

  expect(c.assembled.providerSymbol).toBe("EURUSD");
  expect(c.detection.providerSymbol).toBe("EURUSD");
  expect(c.detection.outcomes.some((o: A) => o.status === "INVALID_CONTEXT")).toBe(false);
  expect(c.scenarios.package.providerSymbol).toBe("EURUSD");

  if (dti) {
    expect(ref).toBeTruthy();
    expect(item).toBeTruthy();
    expect(typed).toBeTruthy();
    for (const [label, value] of [["production", ref], ["assembled UME", item], ["typed UME", typed]] as const) {
      checkSupport(measurementsSupport(value), dti, label);
      checkTime(Object.fromEntries(["usableTimeStatus", ...TIME_KEYS].map((k) => [k, measure(value, k)])), dti, label);
      expect(measure(value, "analyticalDirection"), label).toBe(dti.analyticalDirection);
      expect(measure(value, "primaryTimeframe"), label).toBe(dti.primaryTimeframe);
      expect(value.timeframe, label).toBe(dti.primaryTimeframe);
      expect(measure(value, "evaluationScope"), label).toBe(dti.evaluationScope ?? null);
      expect(measure(value, "evidenceQuality"), label).toBe(dti.evidenceQuality);
      expect(measure(value, "confluenceGrade"), label).toBe(dti.confluence.grade);
      expect(measure(value, "coverage"), label).toBe(dti.confluence.coverage?.configuredCoverage ?? null);
      expect(measure(value, "marketFreshness"), label).toBe(dti.marketFreshness?.classification ?? null);
    }
    expect(ref.sourceAssessmentId).toBe(dti.assessmentId);
    expect(item.provenance.sourceAssessmentId).toBe(dti.assessmentId);
    expect(typed.provenance.sourceAssessmentId).toBe(dti.assessmentId);
    expect(typed.provenance.sourceInputIdentity).toBe(dti.inputIdentity);
    expect(typed.instrument?.providerSymbol ?? null).toBe(dti.instrument?.providerSymbol ?? null);
    expect(typed.direction).toBe(isDir(dti.analyticalDirection) ? dti.analyticalDirection : "NEUTRAL");

    const od = c.summary.evidence.find((e: A) => e.evidenceId === ref.evidenceId);
    expect(od).toBeTruthy();
    expect(od.sourceAssessmentId).toBe(dti.assessmentId);
    expect(od.presence).toBe(ref.presence);

    const sc = c.scenarios.package.deepTechnical;
    expect(sc.assessmentId).toBe(dti.assessmentId);
    expect(sc.primaryTimeframe).toBe(dti.primaryTimeframe);
    expect(sc.analyticalDirection).toBe(dti.analyticalDirection);
    checkSupport(sc.support, dti, "scenario");
    checkTime(sc.time, dti, "scenario");
    for (const limitation of dti.marketFreshness?.limitations ?? []) {
      expect(c.scenarios.package.warnings).toContain(limitation);
      expect(typed.warnings).toContain(limitation);
    }

    const atoms = c.fusion.atoms.filter((a: A) => a.family === "DTI");
    if (isDir(dti.analyticalDirection)) {
      expect(atoms).toHaveLength(1);
      const side = dti.analyticalDirection === "BULLISH" ? "BUY" : "SELL";
      expect(atoms[0].side).toBe(side);
      expect(c.fusion.conviction.direction).toBe(side);
      expect(c.fusion.conviction.supportingEngineIds).toContain(dti.engineId);
      expect(c.fusion.conviction.contradictingEngineIds).not.toContain(dti.engineId);
      const fields = fusionInventory(c.fusion);
      expect(fields.usableTime.value ?? null).toBe(dti.decisionUsableTimeSec);
      expect(atoms[0].note).toContain(`usableTimeStatus=${expectedTimeStatus(dti)}`);
      const expected = expectedSupport(dti);
      for (const k of ["supportingCount", "supportingWeight", "opposingCount", "opposingWeight"]) {
        expect(fields[k].status, k).toBe("PRESENT");
        expect(fields[k].value, k).toBe(expected[k]);
      }
    } else {
      expect(atoms).toEqual([]);
      expect(c.fusion.conviction.tieBreakReason).toBe("DETERMINISTIC_FALLBACK_BUY_MINIMAL");
      expect(c.fusion.conviction.knownLimitations).toContain("MINIMAL_EVIDENCE_FALLBACK");
    }
    expect(c.fusion.conviction.executionAuthorizationImplied).toBe(false);
  } else {
    expect(ref).toBeNull();
    expect(c.scenarios.package.deepTechnical ?? null).toBeNull();
    expect(c.fusion.atoms.filter((a: A) => a.family === "DTI")).toEqual([]);
  }

  const candidates = new Map<string, A>((result.detection?.candidates ?? []).map((x: A) => [x.candidateId, x]));
  for (const [side, scenario] of [
    ["BUY", c.scenarios.package.bullishScenario], ["SELL", c.scenarios.package.bearishScenario],
  ] as const) {
    for (const id of scenario.contributingCandidateIds) expect(candidates.get(id)?.direction).toBe(side);
    safe(scenario);
  }
  for (const value of [result, c.detection, c.assembled, c.enriched, c.scenarios, c.scenarios.package]) safe(value);
}

const fieldRows: Record<string, unknown>[] = [];
const timeRows: Record<string, unknown>[] = [];

async function captureCase(name: string, c: A, origin: string, extra: A = {}): Promise<A> {
  const mif = await sendMif(c.result);
  const charts = await sendCharts(c);
  const dti = c.dti;
  const typed = c.typed ? c.enriched.items.find((e: A) => e.evidenceId === c.typed.evidenceId) ?? null : null;
  const scenario = c.scenarios.package;
  const fields: A = {
    directDti: directInventory(dti),
    productionPipeline: evidenceInventory(dtiRef(c.result), "instrument.providerSymbol"),
    opportunityDetectionInput: evidenceInventory(
      (c.context.evidence ?? []).find((e: A) => e.evidenceId === "ume.deep_technical_intelligence"),
    ),
    opportunityDetection: inventory(
      c.summary.evidence.find((e: A) => e.evidenceId === "ume.deep_technical_intelligence"),
      { sourceIdentity: "sourceAssessmentId" },
    ),
    assembledUnifiedEvidence: evidenceInventory(dtiItem(c.assembled)),
    assembledTypedUnifiedEvidence: evidenceInventory(typed),
    mtf: inventory(dti?.mtf, {
      sourceIdentity: "mtfAssessmentId",
      direction: "alignment",
    }),
    scenarioIntelligence: inventory(scenario.deepTechnical, {
      sourceIdentity: "assessmentId", primaryTimeframe: "primaryTimeframe", direction: "analyticalDirection",
      usableTime: "time.decisionUsableTimeSec",
      supportingCount: "support.supportingCount", supportingWeight: "support.supportingWeight",
      opposingCount: "support.opposingCount", opposingWeight: "support.opposingWeight",
    }),
    directionalFusionTypedDti: fusionInventory(c.fusion),
    directionalFusionProductionAssembly: fusionInventory(c.productionFusion),
    mifAiRequest: requestInventory(mif.context, "deepTechnical", "providerSymbol", "knownLimitations"),
    chartsAiRequest: requestInventory(charts.context, "deterministicEvidence.deepTechnical", "symbol", "inputWarnings"),
  };
  fields.productionPipeline.instrument = lookup(c.result, "deepTechnicalIntelligence.instrument.providerSymbol");
  fields.productionPipeline.usableTime = lookup(c.result, "deepTechnicalIntelligence.latestRequiredUsableTimeSec");
  fields.productionPipeline.omissionReasons = lookup(c.result, "deepTechnicalIntelligence.omittedEvidence");
  fields.productionPipeline.closedMarketLimitations = lookup(c.result, matching("warnings", /DTI_CLOSED_MARKET/));
  fields.scenarioIntelligence.instrument = lookup(scenario, "providerSymbol");
  fields.scenarioIntelligence.closedMarketLimitations = lookup(scenario, matching("warnings", /DTI_CLOSED_MARKET/));
  fields.opportunityDetection.instrument = lookup(c.detection, "providerSymbol");

  for (const [consumer, inv] of Object.entries(fields) as Array<[string, A]>) {
    const i = inv.usableTime;
    const projected = !["opportunityDetection", "mtf"].includes(consumer);
    // Each omission needs a demonstrated reason for this specific case.
    const noAtom = (f: A) => !f.atoms.some((x: A) => x.family === "DTI");
    const omissionBasis = !dti || (projected && i.status !== "ABSENT") ? ""
      : consumer === "opportunityDetection" ? (inv.sourceIdentity.value === dti.assessmentId ? "OD_OUTPUT_REFERENCES_SOURCE_ID_NO_DTI_DETECTOR" : "")
      : consumer === "mtf" ? "MTF_IS_UPSTREAM_INPUT_OF_DTI"
      : consumer === "directionalFusionProductionAssembly" && noAtom(c.productionFusion) && dtiItem(c.assembled)?.direction === "NEUTRAL" ? "FUSION_TAKES_NO_DTI_ATOM_FROM_CONTEXT_REF"
      : consumer === "directionalFusionTypedDti" && noAtom(c.fusion) && !isDir(dti.analyticalDirection) ? "FUSION_TAKES_NO_ATOM_WITHOUT_DIRECTION"
      : consumer === "mifAiRequest" && !mif.context && mif.captured.length === 0 ? `MIF_DISPATCH_WITHHELD:${mif.run.status}`
      : "";
    const classification = !dti ? "NO_DTI_ASSESSMENT"
      : !projected || i.status === "ABSENT" ? (omissionBasis ? "INTENTIONAL_PROJECTION_OMISSION" : "MISSING_REQUIRED_SOFTWARE_CAPABILITY")
      : expectedTimeStatus(dti);
    timeRows.push({
      case: name, consumer, classification, path: i.path, usableTimeSec: i.value ?? null,
      expectedUsableTimeSec: dti?.decisionUsableTimeSec ?? null,
      primaryStructureUsableTimeSec: dti?.primaryStructureUsableTimeSec ?? null,
      limitations: (dti?.decisionTimeLimitations ?? []).join("|"),
      omissionBasis,
    });
    expect(classification, `${name} ${consumer}`).not.toBe("MISSING_REQUIRED_SOFTWARE_CAPABILITY");
  }
  save("consumers-time-propagation.csv", csv(timeRows));
  for (const [consumer, inv] of Object.entries(fields)) {
    for (const [field, info] of Object.entries(inv as A)) {
      const i = info as A;
      fieldRows.push({ case: name, consumer, field, status: i.status, path: i.path });
    }
  }

  const { _debugContext, _rankingRun, _probabilityBundles, ...publicPipeline } = c.result;
  void _debugContext; void _rankingRun; void _probabilityBundles;
  artifact(name, {
    origin,
    ...extra,
    artifacts: {
      directDti: dti,
      productionPipeline: publicPipeline,
      opportunityDetection: {
        inputEvidence: (c.context.evidence ?? []).filter((e: A) => e.family === "DEEP_TECHNICAL_INTELLIGENCE"),
        strategyEvidence: c.summary.evidence.filter((e: A) => e.family === "DEEP_TECHNICAL_INTELLIGENCE"),
        detection: c.detection,
      },
      assembledUnifiedEvidence: {
        productionAssembly: c.assembled,
        additionalTypedDti: typed,
        typedDtiDelivery: typed ? "ADDED_THROUGH_extraItems" : "ABSENT",
      },
      mtf: {
        relationship: "MTF is an upstream input to DTI; DTI retains the mapped MTF context.",
        dtiMtf: dti?.mtf ?? null,
        pipelineRelation: c.result.mtfRelation ?? null,
      },
      scenarioIntelligence: c.scenarios,
      directionalFusion: {
        typedDtiOnly: c.fusion,
        productionAssembly: c.productionFusion,
      },
      mifAi: {
        dispatched: mif.captured.length > 0,
        requests: mif.captured,
        contextStatus: isContextBlocked(c.mifContext) ? "BLOCKED" : "ELIGIBLE",
        response: mif.run,
      },
      chartsAi: {
        dispatched: charts.captured.length > 0,
        requests: charts.captured,
        response: charts.record,
      },
    },
    fieldDelivery: fields,
  });
  save("consumers-field-delivery.csv", csv(fieldRows));

  checkConsumers(c);
  checkMifRequest(mif, dti);
  expect(charts.captured.length).toBeGreaterThan(0);
  checkChartsRequest(charts.context, dti);
  expect(JSON.stringify(charts.context).length).toBeLessThanOrEqual(180_000);
  if (dti) {
    for (const [label, value] of Object.entries({
      production: dtiRef(c.result), assembled: c.assembled, enriched: c.enriched,
      scenario: c.scenarios, mif: mif.context, charts: charts.context,
    })) checkNoReversedSupport(value, dti, label);
  }
  expect(charts.captured[0].messages[0].content).toBe(buildHfmReasoningSystemPrompt());
  expect(JSON.stringify(charts.captured[0])).not.toContain(DUMMY_KEY);
  safe(mif.run);
  safe(charts.record);
  expect(charts.record.predictionLinkage?.status ?? "SKIPPED").not.toBe("CREATED");
  if (isContextBlocked(c.mifContext)) {
    expect(mif.captured).toEqual([]);
    expect(mif.run.status).toBe("BLOCKED_BY_DATA_QUALITY");
  } else {
    expect(mif.captured).toHaveLength(1);
    expect(mif.context).toEqual(serialized(c.mifContext));
  }
  return { mif, charts };
}

function checkPublic(value: A): void {
  const text = JSON.stringify(value ?? null);
  expect(text).not.toContain(DUMMY_KEY);
  expect(text).not.toContain(ADMIN);
  expect(text).not.toContain('"_debugContext"');
  safe(value);
  assertNoSecretsInMt5HfmPayload(value ?? null, [DUMMY_KEY, ADMIN]);
}

function checkPublishedCharts(record: A): void {
  safe(record);
  safe(record?.result);
  expect(record?.predictionLinkage?.status ?? "SKIPPED").not.toBe("CREATED");
  const result = record?.result;
  if (result) {
    expect(result.placesOrders).toBe(false);
    expect(result.mutatesBroker).toBe(false);
    expect(result.acceptsForExecution).toBe(false);
    expect(result.decisionStatus).not.toBe("CONFIRMED");
  }
}

function nonDirectional(dti: A): void {
  expect(isDir(dti.analyticalDirection)).toBe(false);
  expect(dti.directionalConclusion).not.toBe("SUPPORTED");
  expect(dti.supportingEvidence).toEqual([]);
  expect(dti.contradictingEvidence).toEqual([]);
}

describe("P13 step 13.2 controlled DTI across consumers", () => {
  const cases = DIRS.flatMap((d) => KINDS.map((kind) => [d, kind] as const));

  it.each(cases)("%s %s preserves conclusion-relative support", async (d, kind) => {
    const input = controlled(d, kind);
    const c = consume(controlledEnvelope(input), d);
    const out = await captureCase(input.name, c, "CONTROLLED_DTI_THROUGH_PRODUCTION_EVIDENCE_PROJECTOR", {
      fixture: kind === "archived-single-source"
        ? d === "BEARISH" ? "ARCHIVED_EURUSD_P13_F029_DECISION_FIELDS" : "BULLISH_MIRROR_OF_ARCHIVED_EURUSD_DECISION_FIELDS"
        : "SYNTHETIC_CONTROLLED",
      ...(kind === "archived-single-source" && d === "BEARISH" ? { archivedOriginal: archived.original } : {}),
    });
    const a = input.dti;
    const coverage = a.confluence.coverage;
    expect(a.providerId).toBe("HFM_MT5");
    expect(a.providerSymbol).toBe("EURUSD");
    expect(a.instrument.providerSymbol).toBe("EURUSD");
    expect(a.primaryTimeframe).toBe("H1");
    expect(a.evaluationScope).toBe(kind === "historical" ? "HISTORICAL_AS_OF" : "LIVE");
    if (a.latestRequiredUsableTimeSec != null) {
      expect(a.latestRequiredUsableTimeSec).toBeLessThanOrEqual(Date.parse(input.at) / 1000);
    }

    if (kind === "positive" || kind === "historical") {
      expect(a.analyticalDirection).toBe(d);
      expect(coverage.supportingCount).toBe(3);
      expect(coverage.supportingWeight).toBeCloseTo(0.52, 12);
      expect(coverage.opposingCount).toBe(0);
      expect(coverage.opposingWeight).toBe(0);
      expect(a.confluence.singleSourceLimitation).toBe(false);
    }
    if (kind === "single-source" || kind === "archived-single-source" || kind === "closed-market") {
      expect(a.analyticalDirection).toBe(d);
      expect(a.agreementState).toBe("SINGLE_SOURCE");
      expect(a.confluence.singleSourceLimitation).toBe(true);
      expect(a.evidenceQuality).not.toBe("HIGH");
      expect(coverage.supportingCount).toBe(1);
      expect(coverage.supportingWeight).toBeCloseTo(kind === "closed-market" ? 0.22 : 0.20, 12);
      expect(coverage.opposingCount).toBe(0);
      expect(coverage.fullIndependentConfluence).toBe(false);
      expect(coverage.limitationReasons).toContain("SINGLE_INDEPENDENT_SOURCE");
      expect(measure(dtiItem(c.assembled), "singleSource")).toBe(true);
      if (out.mif.context) {
        expect(out.mif.context.deepTechnical.singleSourceLimitation).toBe(true);
        expect(out.mif.context.knownLimitations).toContain("DTI_SINGLE_INDEPENDENT_SOURCE_is_not_full_confluence");
      }
    }
    if (kind === "archived-single-source") {
      expect(a.supportingEvidence).toEqual([`MTF_ALIGNMENT:${d}:mtf_family`]);
      expect(a.evidenceQuality).toBe("LOW");
      if (d === "BEARISH") {
        expect(archived.original.supportingCount).toBe(0);
        expect(archived.original.opposingCount).toBe(1);
      }
    }
    if (kind === "positive") {
      expect(a.marketFreshness.classification).toBe("CURRENT_FRESH_MARKET");
      expect(a.marketFreshness.currentLiveEvidenceEligible).toBe(true);
      expect(out.mif.captured).toHaveLength(1);
      expect(["SUCCESS", "PARTIAL_RESULT"]).toContain(out.mif.run.status);
      const own = d === "BULLISH" ? "bullishScenario" : "bearishScenario";
      const other = d === "BULLISH" ? "bearishScenario" : "bullishScenario";
      expect(out.mif.run.output[own].supportingEvidenceRefs).toEqual(["ume.deep_technical_intelligence"]);
      expect(out.mif.run.output[other].supportingEvidenceRefs).toEqual([]);
    }
    if (kind === "historical") {
      expect(a.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
      expect(a.marketFreshness.currentLiveEvidenceEligible).toBe(false);
      if (out.mif.context) expect(out.mif.context.knownLimitations).toContain("DTI_HISTORICAL_REFERENCE_NOT_CURRENT_LIVE");
    }
    if (kind === "closed-market" || kind === "archived-single-source") {
      expect(a.marketFreshness.classification).toBe("CLOSED_MARKET_REFERENCE");
      expect(a.marketFreshness.currentLiveEvidenceEligible).toBe(false);
      if (out.mif.context) expect(out.mif.context.knownLimitations).toContain("DTI_CLOSED_MARKET_REFERENCE_NOT_CURRENT_LIVE");
    }
    if (kind === "missing" || kind === "unsupported") {
      nonDirectional(a);
      expect(a.confluence.families.filter((f: A) => f.counted)).toEqual([]);
      expect(coverage?.supportingCount ?? null).toBeNull();
      expect(coverage?.opposingCount ?? null).toBeNull();
      if (kind === "unsupported") {
        expect(a.capabilityReasons.marketStructure).toContain("INCOMPATIBLE_CONTRACT");
        expect(a.confluence.families.find((f: A) => f.family === "MARKET_STRUCTURE").counted).toBe(false);
      }
    }
    if (kind === "conflicting") {
      nonDirectional(a);
      expect(a.analyticalDirection).toBe("MIXED");
      expect(a.agreementState).toBe("CONFLICT");
      expect(d === "BULLISH" ? coverage.bullishCount : coverage.bearishCount).toBe(2);
      expect(d === "BULLISH" ? coverage.bearishCount : coverage.bullishCount).toBe(1);
      expect(a.contextualConflicts).toContain("mtf_conflict:M15");
    }

    // Controlled envelopes contain no qualified opportunity candidates.
    expect(c.scenarios.package.outcome).toBe("NO_QUALIFIED_OPPORTUNITY");
    expect(c.scenarios.package.bullishScenario.contributingCandidateIds).toEqual([]);
    expect(c.scenarios.package.bearishScenario.contributingCandidateIds).toEqual([]);
    checkPublishedCharts(out.charts.record);
  }, TIMEOUT);

  it("records symmetric support totals for mirrored bullish and bearish consumers", () => {
    const records: A = {};
    for (const kind of ["positive", "single-source", "conflicting"] as const) {
      const bull = consume(controlledEnvelope(controlled("BULLISH", kind)), "BULLISH");
      const bear = consume(controlledEnvelope(controlled("BEARISH", kind)), "BEARISH");
      const b = measurementsSupport(dtiItem(bull.assembled));
      const s = measurementsSupport(dtiItem(bear.assembled));
      records[kind] = {
        bullish: { support: b, fusion: bull.fusion, scenarios: bull.scenarios.package },
        bearish: { support: s, fusion: bear.fusion, scenarios: bear.scenarios.package },
      };
      artifact(`symmetry-${kind}`, records[kind]);
      expect(b.supportingCount).toBe(s.supportingCount);
      expect(b.opposingCount).toBe(s.opposingCount);
      expect(b.supportingWeight).toBe(s.supportingWeight);
      expect(b.opposingWeight).toBe(s.opposingWeight);
      expect(b.bullishCount).toBe(s.bearishCount);
      expect(b.bearishCount).toBe(s.bullishCount);
      expect(bull.dti.assessmentId).not.toBe(bear.dti.assessmentId);
    }
  }, TIMEOUT);

  it.each(DIRS)("%s rejects foreign-instrument sources and mixed opportunity contexts", async (d) => {
    const foreign = structureBundle(d === "BULLISH", "GBPUSD");
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD", primaryTimeframe: "H1", timeframeBundles: [foreign],
      assessmentTimestamp: NOW, evaluationScope: "LIVE", instrument, marketContext: market(),
    } as never);
    const input: Controlled = {
      name: `foreign-source-${d.toLowerCase()}`, kind: "unsupported", d, dti,
      bundle: { timeframe: "H1" }, relationships: null, at: NOW,
    };
    const c = consume(controlledEnvelope(input), d);
    const mixed = runMifOpportunityDetection({
      context: { ...c.context, mtfRelationships: mtf(ud(d), ud(d), ud(d), "GBPUSD") },
    });
    artifact(`foreign-source-opportunity-${d.toLowerCase()}`, { mixed });
    await captureCase(input.name, c, "FOREIGN_INSTRUMENT_SOURCE");
    expect(dti.status).toBe("BLOCKED");
    nonDirectional(dti);
    expect(mixed.outcomes.map((o) => o.status)).toEqual(["INVALID_CONTEXT"]);
    expect(mixed.candidates).toEqual([]);
  }, TIMEOUT);

  it.each(DIRS)("%s absent DTI is reported missing by every consumer", async (d) => {
    const base = controlledEnvelope(controlled(d, "missing"));
    const result = {
      ...base,
      deepTechnicalIntelligence: null,
      evidenceRefs: base.evidenceRefs.filter((e: A) => e.evidenceId !== "ume.deep_technical_intelligence"),
    };
    result._debugContext = { ...base._debugContext, evidence: result.evidenceRefs };
    const c = consume(result, d);
    const out = await captureCase(`absent-dti-${d.toLowerCase()}`, c, "DTI_REMOVED_FROM_CONTROLLED_ENVELOPE");
    expect(c.summary.evidence.some((e: A) => e.evidenceId === "ume.deep_technical_intelligence")).toBe(false);
    checkPublishedCharts(out.charts.record);
  }, TIMEOUT);
});

describe("P13 step 13.2 production bundle and pipeline", () => {
  const kinds = ["positive", "historical", "conflicting", "closed-market", "missing", "unsupported"] as const;
  it.each(DIRS.flatMap((d) => kinds.map((kind) => [d, kind] as const)))("%s %s production series", async (d, kind) => {
    const result = pipeline(d, kind);
    const name = `pipeline-${kind}-${d.toLowerCase()}`;
    if (!result.deepTechnicalIntelligence) {
      artifact(name, {
        origin: "ACTUAL_PRODUCTION_PIPELINE",
        delivery: "PIPELINE_REFUSED_BEFORE_DTI",
        artifacts: { productionPipeline: result },
      });
      expect(["missing", "unsupported"]).toContain(kind);
      expect(result.analysisStatus.startsWith("FAILED") || result.analysisStatus === "INSUFFICIENT_EVIDENCE").toBe(true);
      expect(dtiRef(result)).toBeNull();
      safe(result);
      return;
    }
    const c = consume(result, d);
    const out = await captureCase(name, c, "ACTUAL_PRODUCTION_PIPELINE", {
      pipelineMtf: result._debugContext?.mtfRelationships ?? null,
    });
    expect(result.providerSymbol).toBe("EURUSD");
    expect(result.primaryTimeframe).toBe("H1");
    expect(result.persistence?.persisted ?? false).toBe(false);
    expect(c.dti.primaryTimeframe).toBe("H1");
    expect(c.dti.providerSymbol).toBe("EURUSD");
    if (kind === "positive" || kind === "historical") {
      expect(c.dti.confluence.families.filter((f: A) => f.counted && f.direction === flip(d))).toEqual([]);
      if (isDir(c.dti.analyticalDirection)) expect(c.dti.analyticalDirection).toBe(d);
    }
    if (kind === "historical") {
      expect(c.dti.evaluationScope).toBe("HISTORICAL_AS_OF");
      expect(c.dti.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
      expect(c.dti.marketFreshness.currentLiveEvidenceEligible).toBe(false);
      if (c.dti.latestRequiredUsableTimeSec != null) {
        expect(c.dti.latestRequiredUsableTimeSec).toBeLessThanOrEqual(END + 1);
      }
    }
    if (kind === "closed-market") {
      expect(c.dti.marketFreshness.classification).toBe("CLOSED_MARKET_REFERENCE");
      expect(c.dti.marketFreshness.currentLiveEvidenceEligible).toBe(false);
    }
    if (kind === "missing") nonDirectional(c.dti);
    const relationships = result._debugContext?.mtfRelationships;
    if (relationships) expect(c.dti.mtf.mtfAssessmentId).toBe(relationships.assessmentId);
    checkPublishedCharts(out.charts.record);
  }, TIMEOUT);

  it.each(DIRS)("%s verified historical production bundle delivers usable directional evidence", async (d) => {
    const positive = JSON.parse(readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"));
    const original = positive.candles as A[];
    // Mirror the verified XAUUSD fixture around twice its first open to obtain the opposite direction.
    const first = original[0].open;
    const rising = original[original.length - 1].close >= first;
    const mirror = (d === "BULLISH") !== rising;
    const pivot = 2 * first;
    const data = original.map((c) => mirror ? {
      ...c, open: pivot - c.open, close: pivot - c.close, high: pivot - c.low, low: pivot - c.high,
    } : { ...c });
    const tip = data[data.length - 1];
    const cutoff = tip.closeTimeSec + 1;
    const { resolvePointInTimeFibCatalog } = await import("../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js");
    const sessions = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [
      String(day), { tradeFrom: 0, tradeTo: 86400, quoteFrom: 0, quoteTo: 86400 },
    ]));
    const pit = resolvePointInTimeFibCatalog({
      brokerServer: "fixture", catalogVersion: "fixture", ingestedAt: "2024-01-01T00:00:00.000Z", freshness: "COMPLETE",
      symbols: [{
        symbol: "XAUUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "fixture",
        catalogVersion: "fixture", description: "XAUUSD", digits: 2, point: 0.01, tickSize: 0.01, sessions,
      }],
    } as never, "XAUUSD", cutoff, "fixture");
    expect(pit.ok).toBe(true);
    if (!pit.ok) return;
    const at = new Date(cutoff * 1000).toISOString();
    const result: A = runMifHfmOpportunityPipelineFromSeries({
      requestId: `consumers-verified-${d}`,
      providerSymbol: "XAUUSD", primaryTimeframe: "H1", timeframes: ["H1"],
      series: [{
        timeframe: "H1", bars: [], candles: data, freshness: "HISTORICAL",
        openSchedule: {
          ...positive.openSchedule,
          expectedOpens: (positive.openSchedule.expectedOpens as number[]).filter((open: number) => open <= tip.openTimeSec),
          coverageEndSec: tip.closeTimeSec,
        },
        revisionCutoffUtcSec: cutoff,
      }],
      assessmentTimestamp: at, instrument: pit.instrument, fibCatalog: pit.catalog,
      expectedIntervalAuthority: {
        authorityId: "fixture", authorityVersion: "1",
        isExpectedOpen: () => "unknown", listExpectedOpensBetween: () => "unsupported",
      },
      maxCandleAgeSec: null,
    } as never, { persist: false, includeDebugContext: true });
    const dti = result.deepTechnicalIntelligence;
    const detection = runMifOpportunityDetection({ context: result._debugContext });
    const assembled = assembleEvidenceFromProduction({
      result, analysisId: SNAP, snapshotId: SNAP, snapshotIdSourceVerified: true,
    });
    const scenarios = buildScenarioIntelligence({
      pipeline: result, snapshotId: SNAP, snapshotHash: HASH, snapshotIdSourceVerified: true,
    });
    const fusion = fuseHfmDirectionalBias({
      symbol: "XAUUSD", timeframe: "H1", scenarioPackage: scenarios.package,
      evidencePackage: assembled, pipeline: result, generatedAt: at,
    });
    const mif = await sendMif(result);
    const context = chartsContext(d, at);
    context.snapshot.symbol = "XAUUSD";
    context.job.symbolAtStart = "XAUUSD";
    context.snapshot.synchronization.symbol = "XAUUSD";
    context.snapshot.quote.symbol = "XAUUSD";
    for (const tf of Object.values(context.snapshot.timeframes) as A[]) {
      tf.symbol = "XAUUSD";
      if (tf.timeframe === "H1") {
        tf.historical = data.map((c) => ({
          symbol: "XAUUSD", provider: "HFM_MT5", timeframe: "H1", timestamp: c.openTimeSec,
          open: c.open, high: c.high, low: c.low, close: c.close, tickVolume: c.tickVolume,
          realVolume: null, volumeType: "tick", provenance: "native", isCurrent: false,
          openTimeUtc: c.openTimeSec, timebase: "UTC",
        }));
        tf.candleCount = data.length;
        tf.oldestTimestamp = data[0].openTimeSec;
        tf.newestTimestamp = tip.openTimeSec;
      }
    }
    const charts = buildHfmUnifiedAiAnalysisInput({
      analysisId: "consumers-verified", context, imageRefs: [],
      orchestration: {
        snapshotId: SNAP, snapshotHash: HASH, providerSymbol: "XAUUSD",
        evidencePackage: assembled, directionalFusion: fusion, warnings: [], limitations: [],
      } as never,
      scenarioPackage: scenarios.package,
    });
    const chartPrompt = buildHfmReasoningUserPrompt(charts.json);
    artifact(`pipeline-verified-${d.toLowerCase()}`, {
      origin: mirror ? "MIRRORED_VERIFIED_XAUUSD_PRODUCTION_FIXTURE" : "VERIFIED_XAUUSD_PRODUCTION_FIXTURE",
      artifacts: {
        directDti: dti, productionPipeline: result, opportunityDetection: detection,
        assembledUnifiedEvidence: assembled, mtf: result._debugContext?.mtfRelationships ?? null,
        scenarioIntelligence: scenarios, directionalFusion: fusion,
        mifAi: { requests: mif.captured, response: mif.run },
        chartsAi: { userPrompt: chartPrompt, input: charts.packageObject },
      },
      fieldDelivery: {
        directDti: directInventory(dti),
        assembledUnifiedEvidence: evidenceInventory(dtiItem(assembled)),
      },
    });
    expect(dti).toBeTruthy();
    checkDti(dti);
    expect(dti.capabilityMatrix.marketStructure).toBe("REUSED_AND_VERIFIED");
    expect(dti.instrument.providerSymbol).toBe("XAUUSD");
    expect(dti.evaluationScope).toBe("HISTORICAL_AS_OF");
    expect(dti.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
    if (dti.latestRequiredUsableTimeSec != null) expect(dti.latestRequiredUsableTimeSec).toBeLessThanOrEqual(cutoff);
    if (!mirror) expect(dti.confluence.families.some((f: A) => f.counted)).toBe(true);
    for (const value of [dtiRef(result), dtiItem(assembled)]) {
      checkSupport(measurementsSupport(value), dti, "verified production");
    }
    checkSupport((scenarios.package as A).deepTechnical.support, dti, "verified scenario");
    checkSupport((charts.packageObject as A).deterministicEvidence.deepTechnical.support, dti, "verified charts");
    expect((charts.packageObject as A).symbol).toBe("XAUUSD");
    if (mif.context) {
      expect(mif.context.providerSymbol).toBe("XAUUSD");
      checkSupport(mif.context.deepTechnical.support, dti, "verified MIF");
    } else {
      expect(isContextBlocked(buildMifAiReasoningContext({ result }))).toBe(true);
    }
    safe(detection);
  }, TIMEOUT);
});

describe("P13 step 13.2 actual MTF input", () => {
  const kinds = ["positive", "single-source", "missing", "conflicting", "historical", "unsupported"] as const;
  it.each(DIRS.flatMap((d) => kinds.map((kind) => [d, kind] as const)))("%s %s MTF", async (d, kind) => {
    const tfs = kind === "single-source" ? ["H4"] : kind === "missing" ? [] : ["H4", "H1", "M15"];
    const bundles: A = {};
    const sources: A[] = tfs.map((tf) => {
      const direction = kind === "conflicting" && tf !== "H4" ? flip(d) : d;
      const b: A = withRegime(structureBundle(direction === "BULLISH", "EURUSD", tf), ud(direction));
      bundles[tf] = b;
      return {
        timeframe: tf, providerSymbol: "EURUSD", regime: b.regime,
        tipCandleState: "CLOSED", tipTimebase: "UTC", tipOpenTimeSec: END - STEP[tf]!,
        qualityStatus: "VALID",
      };
    });
    if (kind === "unsupported") {
      sources.splice(0, sources.length, {
        ...sources[0], timeframe: "MN1",
      });
    }
    const relationships = assessMifMultiTimeframeRelationships({
      sources, providerSymbol: "EURUSD", instrument, assessmentTimestamp: NOW,
    });
    const bundle = kind === "single-source" || kind === "missing" ? { timeframe: "H1" } : bundles.H1;
    const dti = assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD", primaryTimeframe: "H1", timeframeBundles: [bundle],
      mtfRelationships: relationships, assessmentTimestamp: NOW, instrument,
      evaluationScope: kind === "historical" ? "HISTORICAL_AS_OF" : "LIVE",
      marketContext: market(),
    } as never);
    const input: Controlled = {
      name: `mtf-${kind}-${d.toLowerCase()}`, kind: "positive", d, dti, bundle, relationships, at: NOW,
    };
    const c = consume(controlledEnvelope(input), d);
    const out = await captureCase(input.name, c, "ACTUAL_MTF_ENGINE", {
      actualMtf: relationships,
      actualMtfFieldDelivery: inventory(relationships, {
        sourceIdentity: "assessmentId", instrument: "providerSymbol", direction: "directional.relation",
        coverage: "completeness",
      }),
    });
    expect(relationships.providerSymbol).toBe("EURUSD");
    expect(dti.mtf.mtfAssessmentId).toBe(relationships.assessmentId);
    expect(dti.sourceRefs.mtfAssessmentId).toBe(relationships.assessmentId);
    const vote = dti.confluence.families.find((f: A) => f.family === "MTF_ALIGNMENT");
    if (kind === "positive" || kind === "historical") {
      expect(relationships.directional.higherDirection).toBe(ud(d));
      expect(relationships.directional.lowerDirection).toBe(ud(d));
      expect(dti.mtf.alignment).toBe(`FULL_${d}_ALIGNMENT`);
      expect(vote.counted).toBe(true);
      expect(vote.direction).toBe(d);
    } else {
      expect(vote?.counted ?? false).toBe(false);
    }
    if (kind === "conflicting") {
      expect(dti.mtf.alignment).toBe(d === "BULLISH"
        ? "HIGHER_TIMEFRAME_BULLISH_LOWER_TIMEFRAME_BEARISH"
        : "HIGHER_TIMEFRAME_BEARISH_LOWER_TIMEFRAME_BULLISH");
    }
    if (out.mif.context) expect(out.mif.context.mtfRelation).toBe(relationships.directional.relation);
    safe(relationships);
  }, TIMEOUT);
});

async function http(route: string, body: A, authenticated = true, method = "POST"): Promise<A> {
  const url = new URL(`http://localhost/api/forex/providers/mt5-hfm/mif/${route}`);
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method, url: url.pathname,
    headers: {
      "content-type": "application/json",
      ...(authenticated ? { "x-kwizera-admin-token": ADMIN, authorization: `Bearer ${ADMIN}` } : {}),
    },
    socket: { remoteAddress: "127.0.0.1" },
  });
  const send = vi.fn();
  const handled = await handleMt5HfmMifApi(req as never, {} as never, url, send as never);
  expect(handled).toBe(true);
  expect(send).toHaveBeenCalledTimes(1);
  return { status: send.mock.calls[0]![1], body: serialized(send.mock.calls[0]![2]) };
}

function enableAdmin(): void {
  vi.stubEnv("KWIZERA_ADMIN_AUTH_MODE", "require-admin-token");
  vi.stubEnv("KWIZERA_ADMIN_API_TOKEN", ADMIN);
}

function historyFor(d: Dir, kind: string): void {
  io.history.mockImplementation(async (input: A) => {
    const tf = String(input.timeframe);
    const direction = kind === "conflicting" && tf !== "H1" ? flip(d) : d;
    const bars = kind === "missing" ? [] : rows(direction, STEP[tf] ? tf : "H1").map((c) => ({
      time: c.openTimeSec, open: c.open, high: c.high, low: c.low, close: c.close,
      tickVolume: 100, realVolume: null, spread: 2, validationStatus: "ok", provenance: "native",
      closed: true, candleState: "CLOSED", openTimeUtc: c.openTimeSec, brokerOpenTime: c.openTimeSec,
      brokerUtcOffsetSec: 0, timestampNormalizationStatus: "NORMALIZED",
      availableAtUtcSec: c.closeTimeSec, materialRevisionAvailableAtUtcSec: c.closeTimeSec,
      materialRevisionId: c.materialRevisionId, materialRevisionSource: "SYSTEM_FIRST_SEEN",
    }));
    return {
      provider: kind === "unsupported" ? "FXCM" : "HFM_MT5", environment: "demo",
      symbol: input.symbol, timeframe: tf, available: bars.length > 0, bars,
      count: bars.length, requestedCount: input.limit, hasMore: false, source: "controlled",
      freshness: kind === "closed-market" ? "MARKET_CLOSED" : kind === "historical" ? "HISTORICAL" : "LIVE",
      ageSec: 0, oldestTimestamp: bars[0]?.time ?? null, newestTimestamp: bars[bars.length - 1]?.time ?? null,
      completeness: "COMPLETE", errors: [], normalizationDiagnostics: null,
      brokerTime: null, gmtTime: null, retrievedAt: NOW, clockSource: null, clockSeq: null,
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
    };
  });
  io.quote = {
    provider: "HFM_MT5", symbol: "EURUSD",
    status: kind === "closed-market" ? "MARKET_CLOSED" : "LIVE",
    quoteFreshnessStatus: kind === "closed-market" ? "MARKET_CLOSED" : "FRESH_TICK",
    marketSessionState: kind === "closed-market" ? "MARKET_CLOSED" : "MARKET_OPEN",
    brokerClockFrozen: false, timestampNormalizationStatus: "NORMALIZED", quoteTimestampUtc: END + 1,
  };
}

describe("P13 step 13.2 isolated HTTP DTI and public responses", () => {
  const kinds = ["positive", "single-source", "historical", "conflicting", "closed-market", "missing", "unsupported"] as const;
  it.each(DIRS.flatMap((d) => kinds.map((kind) => [d, kind] as const)))("%s %s HTTP DTI", async (d, kind) => {
    enableAdmin();
    vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "0");
    historyFor(d, kind);
    const historical = kind === "historical";
    const request = {
      symbol: "EURUSD", providerId: "HFM_MT5", primaryTimeframe: "H1",
      timeframes: kind === "single-source" ? ["H1"] : ["H4", "H1", "M15"],
      candleLimit: 80, refresh: false,
      ...(historical ? { assessmentTimestamp: NOW } : {}),
    };
    let response: A;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    try {
      response = await http("deep-technical-intelligence", request);
    } finally {
      vi.useRealTimers();
    }
    const a = response.body.assessment ?? null;
    artifact(`http-${kind}-${d.toLowerCase()}`, {
      origin: "ISOLATED_HTTP_HANDLER_WITH_MOCKED_MARKET_DATA",
      request, response,
      sourceRequests: io.history.mock.calls.map((call) => call[0]),
      fieldDelivery: {
        httpDti: directInventory(a),
        httpEvidence: evidenceInventory(response.body.evidence),
      },
    });
    checkPublic(response.body);
    expect(response.body.placesOrders).toBe(false);
    expect(response.body.mutatesBroker).toBe(false);
    expect(response.body.acceptsForExecution).toBe(false);
    if (kind === "missing" || kind === "unsupported") {
      expect(response.status).toBe(422);
      expect(response.body.ok).toBe(false);
      expect(a).toBeNull();
      expect(response.body.evidence).toBeNull();
      expect(response.body.errors).toContain(kind === "missing" ? "H1:no_bars" : "H1:provider_mismatch");
      return;
    }
    expect(response.status).toBe(200);
    expect(response.body.ok).toBe(true);
    expect(response.body.providerId).toBe("HFM_MT5");
    expect(response.body.symbol).toBe("EURUSD");
    expect(response.body.callsOpenAi).toBe(false);
    expect(response.body.persisted).toBe(false);
    expect(response.body.isWinProbability).toBe(false);
    checkDti(a);
    expect(a.primaryTimeframe).toBe("H1");
    expect(a.providerSymbol).toBe("EURUSD");
    expect(a.evaluationScope).toBe(historical ? "HISTORICAL_AS_OF" : "LIVE");
    expect(response.body.evidence.provenance.sourceAssessmentId).toBe(a.assessmentId);
    checkSupport(measurementsSupport(response.body.evidence), a, "HTTP evidence");
    expect(a.mtf.mtfAssessmentId).toBe(response.body.mtfRelationships.assessmentId);
    if (a.latestRequiredUsableTimeSec != null) expect(a.latestRequiredUsableTimeSec).toBeLessThanOrEqual(END + 1);
    if (historical) expect(a.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
    if (kind === "closed-market") {
      expect(a.marketFreshness.classification).toBe("CLOSED_MARKET_REFERENCE");
      expect(response.body.evidence.warnings).toContain("DTI_CLOSED_MARKET_REFERENCE_NOT_CURRENT_LIVE");
    }
    if (kind === "positive" || kind === "single-source") {
      expect(a.marketFreshness.classification).toBe("CURRENT_FRESH_MARKET");
      if (isDir(a.analyticalDirection)) expect(a.analyticalDirection).toBe(d);
    }
  }, TIMEOUT);

  it.each(DIRS)("P13-F032 %s historical HTTP DTI ignores current quote context and preserves live context", async (d) => {
    enableAdmin();
    vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "0");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW));
    io.captureContexts = true;
    const observations: A[] = [];
    try {
      for (const historical of [true, false]) {
        for (const [index, status] of ["LIVE", "DELAYED", "STALE"].entries()) {
          historyFor(d, "positive");
          io.quote = { ...io.quote, status };
          io.contexts = [];
          const response = await http("deep-technical-intelligence", {
            symbol: "EURUSD", providerId: "HFM_MT5", primaryTimeframe: "H1",
            timeframes: index === 1 ? ["H1", "H4", "M15"] : ["H4", "H1", "M15"],
            candleLimit: 80, refresh: false, persist: false,
            ...(historical ? { assessmentTimestamp: NOW } : {}),
          });
          observations.push({ historical, status, http: response.status, contexts: io.contexts, assessment: response.body.assessment });
        }
      }
    } finally {
      io.captureContexts = false;
      io.contexts = [];
      vi.useRealTimers();
    }
    artifact(`http-historical-context-${d.toLowerCase()}`, {
      origin: "ISOLATED_HTTP_HANDLER_WITH_MOCKED_MARKET_DATA",
      observations: observations.map((o) => ({
        historical: o.historical, status: o.status, http: o.http, contexts: o.contexts,
        assessmentId: o.assessment?.assessmentId ?? null,
        direction: o.assessment?.analyticalDirection ?? null,
        marketFreshness: o.assessment?.marketFreshness ?? null,
        capabilityMatrix: o.assessment?.capabilityMatrix ?? null,
      })),
    });
    for (const o of observations) {
      expect(o.http).toBe(200);
      expect(o.contexts).toHaveLength(15);
      for (const c of o.contexts) {
        if (o.historical) expect(c.context).toBeUndefined();
        else expect(c.context).toEqual(expect.objectContaining({ feedStatus: o.status, seriesFreshness: "LIVE" }));
      }
    }
    const historical = observations.filter((o) => o.historical).map((o) => o.assessment);
    expect(new Set(historical.map((a) => a.assessmentId)).size).toBe(1);
    for (const a of historical) {
      expect(a.evaluationScope).toBe("HISTORICAL_AS_OF");
      expect(a.marketFreshness.classification).toBe("HISTORICAL_REFERENCE");
      expect(a.analyticalDirection).toBe(historical[0].analyticalDirection);
    }
    const live = observations.filter((o) => !o.historical).map((o) => o.assessment);
    expect(live[0].marketFreshness.classification).toBe("CURRENT_FRESH_MARKET");
    expect(live[2].marketFreshness.classification).toBe("STALE_REFERENCE");
  }, TIMEOUT);

  it.each(DIRS)("P13-F034 %s historical HTTP DTI window is anchored at the cutoff", async (d) => {
    enableAdmin();
    vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "0");
    historyFor(d, "historical");
    const source = io.history.getMockImplementation()!;
    const cutoff = END - 10 * 3600;
    let laterBars = 0;
    let leakFuture = false;
    // Mirrors the producer: the latest `limit` bars, restricted to revisions known at asOfUtcSec.
    io.history.mockImplementation(async (input: A) => {
      const base = await source(input);
      const step = STEP[String(input.timeframe)]!;
      const tip = base.bars[base.bars.length - 1];
      const extra = Array.from({ length: laterBars }, (_, i) => {
        const time = tip.time + (i + 1) * step;
        return {
          ...tip, time, openTimeUtc: time, brokerOpenTime: time, availableAtUtcSec: time + step,
          materialRevisionAvailableAtUtcSec: time + step, materialRevisionId: 1000 + i,
        };
      });
      const known = [...base.bars, ...extra].filter((b: A) =>
        leakFuture || input.asOfUtcSec == null || b.materialRevisionAvailableAtUtcSec <= input.asOfUtcSec);
      const bars = known.slice(-input.limit);
      return { ...base, bars, count: bars.length, oldestTimestamp: bars[0].time, newestTimestamp: bars[bars.length - 1].time };
    });
    const request = {
      symbol: "EURUSD", providerId: "HFM_MT5", primaryTimeframe: "H1", timeframes: ["H4", "H1", "M15"],
      candleLimit: 60, persist: false, assessmentTimestamp: new Date(cutoff * 1000).toISOString(),
    };
    const view = (r: A) => {
      const a = r.body.assessment;
      return {
        http: r.status, assessmentId: a?.assessmentId ?? null, digest: a?.sourceObservationDigest ?? null,
        direction: a?.analyticalDirection ?? null, usable: a?.decisionUsableTimeSec ?? null,
        authority: a?.decisionTimeAuthority ?? null, historicalWindow: r.body.historicalWindow ?? null,
      };
    };
    const first = view(await http("deep-technical-intelligence", request));
    const calls = io.history.mock.calls.map((call) => call[0]);
    laterBars = 3;
    const later = view(await http("deep-technical-intelligence", { ...request, asOfUtc: request.assessmentTimestamp, assessmentTimestamp: undefined }));

    // Defense in depth: even an unfiltered source cannot move the decision past the cutoff.
    leakFuture = true;
    const leakedFirst = view(await http("deep-technical-intelligence", { ...request, candleLimit: 200 }));
    laterBars = 6;
    const leakedLater = view(await http("deep-technical-intelligence", { ...request, candleLimit: 200 }));
    leakFuture = false;

    io.history.mockClear();
    const invalid = await http("deep-technical-intelligence", { ...request, assessmentTimestamp: "not-a-time" })
      .catch((err: Error) => ({ status: 500, body: { error: { code: "UNHANDLED", message: err.message } } }) as A);
    const invalidCalls = io.history.mock.calls.length;
    await http("deep-technical-intelligence", { ...request, assessmentTimestamp: undefined });
    const liveCalls = io.history.mock.calls.map((call) => call[0]);
    artifact(`http-historical-window-${d.toLowerCase()}`, {
      origin: "ISOLATED_HTTP_HANDLER_WITH_MOCKED_MARKET_DATA", cutoff, calls, first, later, leakedFirst, leakedLater,
      invalid: { http: invalid.status, error: invalid.body.error ?? null }, liveCalls,
    });

    expect(first.http).toBe(200);
    expect(first.assessmentId).toBeTruthy();
    expect(later).toEqual(first);
    expect(calls).toHaveLength(3);
    for (const call of calls) expect(call).toMatchObject({ asOfUtcSec: cutoff, refresh: false, limit: 60 });
    expect(first.historicalWindow).toEqual({ anchor: "REVISION_CUTOFF", revisionCutoffUtcSec: cutoff });
    expect(first.authority).toBe("KNOWN");
    expect(first.usable).toBe(cutoff);
    expect(leakedFirst.http).toBe(200);
    expect(leakedLater).toEqual(leakedFirst);
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe("INVALID_ASSESSMENT_TIMESTAMP");
    expect(invalidCalls).toBe(0);
    checkPublic(invalid.body);
    expect(liveCalls).toHaveLength(3);
    for (const call of liveCalls) {
      expect(call.asOfUtcSec).toBeUndefined();
      expect(call.refresh).toBe(true);
    }
  }, TIMEOUT);

  it("enforced HTTP gate refuses missing historical evidence without publishing an assessment", async () => {
    enableAdmin();
    vi.stubEnv("KWIZERA_E4_POLICY_ENFORCEMENT", "1");
    historyFor("BEARISH", "missing");
    const response = await http("deep-technical-intelligence", {
      symbol: "EURUSD", primaryTimeframe: "H1", timeframes: ["H1"], assessmentTimestamp: NOW, refresh: false,
    });
    artifact("http-enforced-missing", { response });
    expect(response.body.ok).toBe(false);
    expect(response.body.error.code).toBe("E4_POLICY_DENIED");
    expect(response.body.assessment ?? null).toBeNull();
    expect(response.body.analyticalComputation).toBe("skipped");
    checkPublic(response.body);
  }, TIMEOUT);

  it("rejects unauthorized, missing-instrument and wrong-provider requests before reading data", async () => {
    enableAdmin();
    const unauthorized = await http("deep-technical-intelligence", { symbol: "EURUSD" }, false);
    const missing = await http("deep-technical-intelligence", {});
    const wrong = await http("deep-technical-intelligence", { symbol: "EURUSD", providerId: "FXCM" });
    const capability = await http("deep-technical-intelligence/capability", {}, true, "GET");
    artifact("http-rejections", { unauthorized, missing, wrong, capability });
    expect(unauthorized.status).toBe(403);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("INVALID_INSTRUMENT");
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe("WRONG_PROVIDER");
    expect(io.history).not.toHaveBeenCalled();
    expect(capability.status).toBe(200);
    expect(capability.body.supportSemantics).toBe("CONCLUSION_RELATIVE_V1");
    for (const r of [unauthorized, missing, wrong, capability]) checkPublic(r.body);
  }, TIMEOUT);

  it.each(DIRS)("%s public opportunity response preserves DTI and strips internal context", async (d) => {
    enableAdmin();
    const input = controlled(d, "archived-single-source");
    const result = controlledEnvelope(input);
    const internal = { ...result, _debugContext: { ...result._debugContext, internalMarker: "internal-consumer-debug-marker" } };
    io.livePipeline.mockResolvedValue(internal);
    const response = await http("opportunity-detection", {
      symbol: "EURUSD", primaryTimeframe: "H1", timeframes: ["H1"], persist: false,
    });
    const leaked = { ...internal, password: "controlled-password-value" };
    io.livePipeline.mockResolvedValueOnce(leaked);
    const secretResponse = await http("opportunity-detection", {
      symbol: "EURUSD", primaryTimeframe: "H1", timeframes: ["H1"], persist: false,
    });
    artifact(`public-opportunity-${d.toLowerCase()}`, { response, secretResponse });
    expect(response.status).toBe(200);
    expect(io.livePipeline).toHaveBeenCalledWith(expect.objectContaining({ persist: false, providerSymbol: "EURUSD" }));
    expect(JSON.stringify(response.body)).not.toContain("internal-consumer-debug-marker");
    checkPublic(response.body);
    expect(response.body.analyticalOnly).toBe(true);
    expect(response.body.notExecutable).toBe(true);
    expect(response.body.deepTechnicalIntelligence).toEqual(serialized(input.dti));
    expect(response.body.marketFreshness).toEqual(serialized(input.dti.marketFreshness));
    checkSupport(measurementsSupport(dtiRef(response.body)), input.dti, "public opportunity response");
    expect(secretResponse.status).toBe(500);
    expect(JSON.stringify(secretResponse.body)).not.toContain("controlled-password-value");
    checkPublic(secretResponse.body);
  }, TIMEOUT);
});

describe("P13 step 13.2 bounded AI requests and response safety", () => {
  it.each(DIRS)("%s MIF ordinary overflow remains bounded and retains dedicated DTI", async (d) => {
    const input = controlled(d, "archived-single-source");
    const base = controlledEnvelope(input);
    const ref = dtiRef(base);
    const ordinary = Array.from({ length: 100 }, (_, i) => ({
      ...ref, evidenceId: `ordinary-${i}`, family: "MARKET_STRUCTURE",
      presence: "PRESENT", qualityStatus: "VALID", measurements: [],
      notes: `ordinary observation ${String.fromCharCode(65 + (i % 26))} `.repeat(20),
    }));
    const result = { ...base, evidenceRefs: [...ordinary, { ...ref, notes: "ordinary DTI annotation" }] };
    const out = await sendMif(result);
    artifact(`mif-ordinary-overflow-${d.toLowerCase()}`, {
      inputEvidenceCount: result.evidenceRefs.length, requests: out.captured, response: out.run,
    });
    expect(out.captured).toHaveLength(1);
    checkMifRequest(out, input.dti);
    expect(out.context.evidenceSummaries).toHaveLength(80);
    expect(out.context.availableEvidenceIds).not.toContain("ordinary-99");
    expect(out.context.availableEvidenceIds).not.toContain("ume.deep_technical_intelligence");
    expect(out.context.deepTechnical.assessmentId).toBe(input.dti.assessmentId);
    expect(out.context.mandatoryContextIncomplete).toBe(false);
    expect(out.context.evidenceSummaries[0].notes).toHaveLength(241);
    expect(out.context.evidenceSummaries[0].notes.endsWith("…")).toBe(true);
    expect(messageText(out.captured[0], "user")).toBe(buildMifAiReasoningUserPrompt(out.context));
    expect(messageText(out.captured[0], "system")).toBe(buildMifAiReasoningSystemPrompt());
  }, TIMEOUT);

  it.each(DIRS.flatMap((d) => (["critical-evidence", "limitations"] as const).map((kind) => [d, kind] as const)))(
    "%s MIF %s overflow blocks dispatch",
    async (d, kind) => {
      const input = controlled(d, "single-source");
      const base = controlledEnvelope(input);
      const ref = dtiRef(base);
      const result = kind === "critical-evidence"
        ? {
          ...base,
          evidenceRefs: [
            ...base.evidenceRefs,
            ...Array.from({ length: 13 }, (_, i) => ({
              ...ref, evidenceId: `blocked-${i}`, family: "MARKET_STRUCTURE",
              qualityStatus: "BLOCKED", notes: `blocked independent condition ${String.fromCharCode(65 + i)}`,
            })),
          ],
        }
        : {
          ...base,
          dataQualityDiagnostics: {
            primaryFindingCodes: Array.from({ length: 25 }, (_, i) => `STALE_CONDITION_${String.fromCharCode(65 + i)}`),
          },
        };
      const context = buildMifAiReasoningContext({ result });
      const out = await sendMif(result);
      artifact(`mif-${kind}-overflow-${d.toLowerCase()}`, {
        context, requests: out.captured, response: out.run,
      });
      expect(context.mandatoryContextIncomplete).toBe(true);
      expect(isContextBlocked(context)).toBe(true);
      expect(out.captured).toEqual([]);
      expect(out.run.status).toBe("BLOCKED_BY_DATA_QUALITY");
      expect(out.run.output).toBeNull();
      checkSupport((context.deepTechnical as A).support, input.dti, "blocked MIF context");
      expect(context.knownLimitations.some((x) => x.startsWith(
        kind === "critical-evidence" ? "MANDATORY_CRITICAL_EVIDENCE_OVERFLOW" : "MANDATORY_BLOCKER_OVERFLOW",
      ))).toBe(true);
      safe(out.run);
    },
    TIMEOUT,
  );

  it.each(DIRS)("%s Charts grounds supplied DTI and rejects invented evidence and prices", async (d) => {
    const c = consume(controlledEnvelope(controlled(d, "positive")), d);
    const built = c.charts;
    const grounding = groundingFromUnifiedAllowlist({
      analysisId: "consumers-analysis", grounding: built.grounding,
      inputCompleteness: built.completeness, evidencePackageId: built.evidencePackageId,
      scenarioPackageId: built.scenarioPackageId, unifiedInputIdentity: built.unifiedInputIdentity,
    });
    const expected = {
      symbol: "EURUSD", contextId: SNAP, snapshotId: SNAP, snapshotHash: HASH,
      model: "gpt-6-luna", analysisId: "consumers-analysis",
    };
    const payload = (ids: string[]) => {
      const p = buildMockValidReasoningPayload({ ...expected, action: "NO_TRADE", supportingEvidenceIds: ids }) as A;
      p.decision.summary = "Confirmation remains pending; this is analytical context only.";
      return p;
    };
    const valid = validateHfmReasoningModelResponse({
      raw: payload(["ume.deep_technical_intelligence"]), expected, instrument: null, grounding,
    });
    const invalid = validateHfmReasoningModelResponse({
      raw: payload(["invented-consumer-evidence"]), expected, instrument: null, grounding,
    });
    const priceErrors = collectGroundingErrors({
      supportingEvidenceIds: ["ume.deep_technical_intelligence"], conflictingEvidenceIds: [],
      alternativeEvidenceIds: [], selectedScenarioId: "invented-scenario",
      entryLow: 9999, entryHigh: null, stopLoss: null, takeProfitTargets: [],
      invalidationPrice: null, riskRewardEstimate: null,
      decisionAction: d === "BULLISH" ? "BUY" : "SELL", decisionStatus: "CONFIRMED", ctx: grounding,
    });
    const delivered = await sendCharts(c, "valid");
    const unknown = await sendCharts(c, "unknown");
    const primary = valid.ok ? applyPrimaryMarketDirection({ result: valid.result, fusion: c.fusion }) : null;
    artifact(`charts-grounding-${d.toLowerCase()}`, {
      valid, invalid, priceErrors, primary,
      delivered: { requests: delivered.captured, response: delivered.record },
      unknown: { requests: unknown.captured, response: unknown.record },
    });
    expect(valid.ok, valid.ok ? "" : valid.error).toBe(true);
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.code).toBe("EVIDENCE_GROUNDING_FAILED");
    expect(priceErrors.errors).toContain("unknown_scenario_id=invented-scenario");
    expect(priceErrors.errors.some((e) => e.startsWith("invented_price"))).toBe(true);
    expect(primary?.marketDirection).toBe(d === "BULLISH" ? "BUY" : "SELL");
    safe(primary);
    expect(delivered.captured).toHaveLength(1);
    expect(delivered.context.availableEvidenceIds).toContain("ume.deep_technical_intelligence");
    checkChartsRequest(delivered.context, c.dti);
    expect(delivered.record.result?.supportingEvidenceIds).toContain("ume.deep_technical_intelligence");
    expect(unknown.captured.length).toBeGreaterThanOrEqual(1);
    expect(unknown.captured.length).toBeLessThanOrEqual(2);
    expect(JSON.stringify(unknown.record.result ?? null)).not.toContain("invented-consumer-evidence");
    checkPublishedCharts(delivered.record);
    checkPublishedCharts(unknown.record);
  }, TIMEOUT);

  it.each(DIRS)("%s Charts rejects mismatched snapshot and instrument packages", async (d) => {
    const c = consume(controlledEnvelope(controlled(d, "positive")), d);
    const records: A = {};
    for (const [name, patch, warning] of [
      ["snapshot", { snapshotId: "another-snapshot" }, "orchestration_snapshot_mismatch"],
      ["instrument", { providerSymbol: "GBPUSD" }, "orchestration_symbol_mismatch"],
    ] as const) {
      const changed = {
        ...c,
        orchestration: { ...c.orchestration, ...patch },
        scenarios: {
          ...c.scenarios,
          package: {
            ...c.scenarios.package,
            ...(name === "snapshot" ? { snapshotId: "another-snapshot" } : { providerSymbol: "GBPUSD" }),
          },
        },
      };
      const out = await sendCharts(changed);
      records[name] = { requests: out.captured, response: out.record };
      artifact(`charts-mismatch-${name}-${d.toLowerCase()}`, records[name]);
      expect(out.context).toBeTruthy();
      expect(out.context.deterministicEvidence.deepTechnical).toBeNull();
      expect(out.context.availableEvidenceIds).not.toContain("ume.deep_technical_intelligence");
      expect(out.context.inputWarnings.some((w: string) => w.startsWith(warning))).toBe(true);
      checkPublishedCharts(out.record);
    }
  }, TIMEOUT);

  it.each(DIRS)("%s Charts evidence cap preserves existing bounds", (d) => {
    const c = consume(controlledEnvelope(controlled(d, "single-source")), d);
    const source = dtiItem(c.assembled);
    const extras = Array.from({ length: 100 }, (_, i) => ({
      ...source, evidenceId: `bounded-extra-${i}`, evidenceType: "OTHER",
      measurements: [], warnings: [], limitations: [],
    }));
    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "consumers-analysis", context: c.chartContext, imageRefs: [],
      orchestration: {
        ...c.orchestration,
        evidencePackage: { ...c.assembled, items: [...c.assembled.items, ...extras] },
      } as never,
      scenarioPackage: c.scenarios.package,
      maxEvidence: 500,
    });
    const payload = built.packageObject as A;
    artifact(`charts-overflow-${d.toLowerCase()}`, { input: payload, warnings: built.warnings });
    expect(payload.deterministicEvidence.items.length).toBeLessThanOrEqual(80);
    expect(built.json.length).toBeLessThanOrEqual(180_000);
    expect(payload.deterministicEvidence.truncated).toBe(true);
    checkNoReversedSupport(payload, c.dti, "bounded Charts");
    if (payload.deterministicEvidence.deepTechnical) {
      checkSupport(payload.deterministicEvidence.deepTechnical.support, c.dti, "bounded Charts DTI");
    } else {
      expect(payload.inputWarnings).toContain("deepTechnicalIntelligence=MISSING");
    }
  }, TIMEOUT);

  it.each(DIRS.flatMap((d) => (["failure", "unknown", "unsafe"] as const).map((mode) => [d, mode] as const)))(
    "%s %s AI response does not publish an unsupported conclusion",
    async (d, mode) => {
      const c = consume(controlledEnvelope(controlled(d, "archived-single-source")), d);
      // The complete fixture contains more missing strategy evidence than the critical budget allows.
      const blocked = await sendMif(c.result, mode);
      expect(isContextBlocked(c.mifContext)).toBe(true);
      expect(blocked.captured).toEqual([]);
      expect(blocked.run.status).toBe("BLOCKED_BY_DATA_QUALITY");
      expect(blocked.run.output).toBeNull();
      safe(blocked.run);
      const ref = dtiRef(c.result);
      expect(ref).toBeTruthy();
      const mif = await sendMif({ ...c.result, evidenceRefs: [ref] }, mode);
      checkMifRequest(mif, c.dti);
      const charts = await sendCharts(c, mode);
      artifact(`ai-${mode}-${d.toLowerCase()}`, {
        blockedFullContext: { requests: blocked.captured, response: blocked.run },
        mif: { requests: mif.captured, response: mif.run },
        charts: { requests: charts.captured, response: charts.record },
      });
      expect(mif.captured).toHaveLength(1);
      expect(charts.captured.length).toBeGreaterThanOrEqual(1);
      expect(charts.captured.length).toBeLessThanOrEqual(2);
      safe(mif.run);
      expect(mif.run.executionReadiness).toBe(false);
      expect(mif.run.notExecutable).toBe(true);
      if (mode === "failure") {
        expect(mif.run.status).toBe("MODEL_UNAVAILABLE");
        expect(mif.run.output).toBeNull();
      } else if (mode === "unknown") {
        expect(mif.run.status).toBe("EVIDENCE_VALIDATION_FAILED");
        expect(JSON.stringify(mif.run.output)).not.toContain("invented-consumer-evidence");
      } else {
        expect(mif.run.status).toBe("INVALID_MODEL_OUTPUT");
        expect(mif.run.output).toBeNull();
        expect(JSON.stringify(charts.record)).not.toContain("Guaranteed reversal from this level.");
      }
      if (charts.record.status !== "FAILED" && mode === "unsafe") {
        expect(String(charts.record.result?.decision?.summary ?? "")).toMatch(/Deterministic directional fusion fallback/);
      }
      checkPublishedCharts(charts.record);
      checkPublic(mif.run);
      checkPublic(charts.record);
    },
    TIMEOUT,
  );

  it.each(["missing", "unsupported", "conflicting"] as const)("%s Charts fallback abstains without directional DTI", (kind) => {
    for (const d of DIRS) {
      const c = consume(controlledEnvelope(controlled(d, kind)), d);
      const expected = {
        symbol: "EURUSD", contextId: SNAP, snapshotId: SNAP, snapshotHash: HASH,
        model: "gpt-6-luna", analysisId: "consumers-analysis",
      };
      const raw = buildMockValidReasoningPayload({ ...expected, action: "NO_TRADE", supportingEvidenceIds: [] }) as A;
      raw.decision.summary = "Insufficient evidence.";
      const validated = validateHfmReasoningModelResponse({ raw, expected, instrument: null, grounding: null });
      expect(validated.ok, validated.ok ? "" : validated.error).toBe(true);
      if (!validated.ok) continue;
      const result = applyPrimaryMarketDirection({ result: validated.result, fusion: c.fusion, strongerSide: null });
      artifact(`charts-abstention-${kind}-${d.toLowerCase()}`, { fusion: c.fusion, result });
      expect(result.directionSupport?.status).toBe("ABSTAINED");
      expect(result.marketDirection ?? null).toBeNull();
      expect(["BUY", "SELL"]).not.toContain(result.decision.action);
      safe(result);
    }
  }, TIMEOUT);
});
