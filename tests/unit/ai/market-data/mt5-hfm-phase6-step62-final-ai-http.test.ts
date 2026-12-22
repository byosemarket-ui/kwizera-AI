/**
 * Phase 6 Step 6.2 final closure — mocked MIF + Charts HTTP (no paid OpenAI).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  baseCanonicalCandle,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  buildMifAiReasoningContext,
  isContextBlocked,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";
import type { MifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/types.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import {
  buildMockValidReasoningPayload,
  validateHfmReasoningModelResponse,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response.js";
import * as reasoningContextGate from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/context-gate.js";
import {
  __resetReasoningJobStateForTests,
  __setHfmReasoningStorageForTests,
  HfmReasoningStorage,
  runHfmAiReasoning,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/index.js";
import {
  __setHfmAnalysisStorageForTests,
  HfmAnalysisStorage,
} from "../../../../ai/market-data/mt5-hfm/analysis/index.js";
import { __resetHfmFundamentalsStorageForTests } from "../../../../ai/market-data/mt5-hfm/fundamentals/storage.js";
import * as openAiConfig from "../../../../ai/forex-ai/snapshot-openai/config-store.js";
import { resetOpenAiInferenceGateForTests } from "../../../../ai/forex-ai/snapshot-openai/concurrency.js";

vi.mock("../../../../ai/forex-ai/snapshot-openai/openai-client.js", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../../../ai/forex-ai/snapshot-openai/openai-client.js")
  >();
  return {
    ...actual,
    openAiChatJson: vi.fn(actual.openAiChatJson),
    openAiChatMultimodalJson: vi.fn(actual.openAiChatMultimodalJson),
  };
});

import {
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const DUMMY_KEY = "sk-test-dummy-not-paid";
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const prevStorageRoot = process.env.KWIZERA_STORAGE_ROOT;

function auth(t: number) {
  return {
    closeTimeSec: t + STEP,
    availableAtUtcSec: t + STEP,
    availableAt: new Date((t + STEP) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

function upSeries(n = 80): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * STEP;
    const base = 100 + i * 0.8;
    const bump = i % 5 === 2 ? 2.5 : i % 5 === 4 ? -1.2 : 0;
    const c = base + bump;
    out.push(
      baseCanonicalCandle({
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        openTimeSec: t,
        open: c - 0.2,
        high: c + 1.2,
        low: c - 1.2,
        close: c,
        tickVolume: 10 + i,
        realVolume: null,
        collapsedVolume: null,
        volumeType: "tick",
        candleState: "CLOSED",
        priceBasis: "bid",
        timezoneOffsetSec: null,
        brokerTimestampSec: t,
        receivedAt: null,
        availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar",
        sourceProvenance: "test",
        sourceMode: "HISTORICAL",
        sourceDataQuality: "ok",
        validation: { status: "ok", errors: [], warnings: [] },
        instrument: null,
        ...auth(t),
      }),
    );
  }
  const i = out.length - 1;
  const prior = out[i - 1]!;
  const t = prior.openTimeSec + STEP;
  out[i] = baseCanonicalCandle({
    ...out[i]!,
    openTimeSec: t,
    open: prior.close,
    high: prior.close + 8,
    low: prior.close - 0.2,
    close: prior.close + 7.5,
    ...auth(t),
  });
  return out;
}

beforeEach(() => {
  vi.mocked(openAiChatJson).mockClear();
  vi.mocked(openAiChatMultimodalJson).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetOpenAiInferenceGateForTests();
  __resetReasoningJobStateForTests();
  __setHfmReasoningStorageForTests(null);
  __setHfmAnalysisStorageForTests(null);
  if (prevStorageRoot === undefined) delete process.env.KWIZERA_STORAGE_ROOT;
  else process.env.KWIZERA_STORAGE_ROOT = prevStorageRoot;
  __resetHfmFundamentalsStorageForTests();
});

describe("Phase 6 Step 6.2 final — AI / HTTP", () => {
  it("MIF full-context overflow/denied: exact blocker and zero HTTP requests", async () => {
    const candles = upSeries(85);
    const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + STEP) * 1000).toISOString();
    const pipeline = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H4", "H1", "M15", "M5"],
        series: ["H4", "H1", "M15", "M5"].map((tf) => ({
          timeframe: tf,
          bars: [],
          candles:
            tf === "H1"
              ? candles
              : Array.from({ length: tf === "H4" ? 60 : 80 }, (_, i) => {
                  const step = tf === "H4" ? 14400 : tf === "M15" ? 900 : 300;
                  const t = T0 + i * step;
                  const c = 100 + i * 0.35;
                  return baseCanonicalCandle({
                    providerSymbol: "XAUUSD",
                    timeframe: tf,
                    openTimeSec: t,
                    open: c - 0.15,
                    high: c + 0.4,
                    low: c - 0.4,
                    close: c,
                    tickVolume: 10,
                    realVolume: null,
                    collapsedVolume: null,
                    volumeType: "tick",
                    candleState: "CLOSED",
                    priceBasis: "bid",
                    timezoneOffsetSec: null,
                    brokerTimestampSec: t,
                    receivedAt: null,
                    availabilityStatus: "KNOWN",
                    sourceDialect: "hfm.historical-bar",
                    sourceProvenance: "test",
                    sourceMode: "HISTORICAL",
                    sourceDataQuality: "ok",
                    validation: { status: "ok", errors: [], warnings: [] },
                    instrument: null,
                    closeTimeSec: t + step,
                    availableAtUtcSec: t + step,
                    availableAt: new Date((t + step) * 1000).toISOString(),
                    timebase: "UTC",
                    timestampNormalizationStatus: "NORMALIZED",
                    openTimeUtc: t,
                    brokerUtcOffsetSec: 0,
                  });
                }),
          freshness: "HISTORICAL" as const,
          source: "HFM_MT5" as const,
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        })),
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );
    // P12-F014: an ordinary production evidence set no longer overflows (duplicate strategy-scoped repeats of one
    // condition share a budget row), so genuine overflow is exercised with 13 DISTINCT blocking conditions.
    const words = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike"];
    const overflowing = {
      ...pipeline,
      evidenceRefs: [
        ...(pipeline as { evidenceRefs: unknown[] }).evidenceRefs,
        ...words.map((w, i) => ({ evidenceId: `genuine-blocker-${i}`, family: `BLOCKER_${w.toUpperCase()}`, presence: "PRESENT", qualityStatus: "BLOCKED", candleState: "CLOSED", notes: `blocked cause ${w}` })),
      ],
    };
    const fullCtx = buildMifAiReasoningContext({ result: overflowing as never });
    const overflow =
      fullCtx.mandatoryContextIncomplete === true
      || fullCtx.limitations?.some((l) => /MANDATORY_CRITICAL_EVIDENCE_OVERFLOW/i.test(l))
      || fullCtx.limitations?.some((l) => /MANDATORY_BLOCKER_OVERFLOW/i.test(l));
    // 13 distinct genuine blockers exceed the unchanged budget of 12 and fail closed.
    expect(overflow).toBe(true);
    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        http += 1;
        return new Response("{}", { status: 200 });
      }),
    );
    const blocked = await runMifAiMarketReasoning({
      result: overflowing as never,
      chatJson: openAiChatJson as never,
    });
    expect(blocked.status).toMatch(/BLOCKED|INSUFFICIENT/);
    expect(openAiChatJson).not.toHaveBeenCalled();
    expect(http).toBe(0);
  });

  it("MIF bounded producer serialization: one intercepted request with A5/A6 identities", async () => {
    const candles = upSeries(85);
    const asOf = new Date((candles[candles.length - 1]!.closeTimeSec! + STEP) * 1000).toISOString();
    const pipeline = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H4", "H1", "M15", "M5"],
        series: ["H4", "H1", "M15", "M5"].map((tf) => ({
          timeframe: tf,
          bars: [],
          candles:
            tf === "H1"
              ? candles
              : (() => {
                  const step = tf === "H4" ? 14400 : tf === "M15" ? 900 : 300;
                  return Array.from({ length: tf === "H4" ? 60 : 80 }, (_, i) => {
                    const t = T0 + i * step;
                    const c = 100 + i * 0.35;
                    return baseCanonicalCandle({
                      providerSymbol: "XAUUSD",
                      timeframe: tf,
                      openTimeSec: t,
                      open: c - 0.15,
                      high: c + 0.4,
                      low: c - 0.4,
                      close: c,
                      tickVolume: 10,
                      realVolume: null,
                      collapsedVolume: null,
                      volumeType: "tick",
                      candleState: "CLOSED",
                      priceBasis: "bid",
                      timezoneOffsetSec: null,
                      brokerTimestampSec: t,
                      receivedAt: null,
                      availabilityStatus: "KNOWN",
                      sourceDialect: "hfm.historical-bar",
                      sourceProvenance: "test",
                      sourceMode: "HISTORICAL",
                      sourceDataQuality: "ok",
                      validation: { status: "ok", errors: [], warnings: [] },
                      instrument: null,
                      closeTimeSec: t + step,
                      availableAtUtcSec: t + step,
                      availableAt: new Date((t + step) * 1000).toISOString(),
                      timebase: "UTC",
                      timestampNormalizationStatus: "NORMALIZED",
                      openTimeUtc: t,
                      brokerUtcOffsetSec: 0,
                    });
                  });
                })(),
          freshness: "HISTORICAL" as const,
          source: "HFM_MT5" as const,
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        })),
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );

    const momRef = pipeline.evidenceRefs?.find((e) => e.evidenceId === "me.momentum");
    const dispRef = pipeline.evidenceRefs?.find((e) => e.evidenceId === "me.displacement");
    expect(momRef?.notes).toMatch(/dedicatedA5=TRUE/);
    expect(dispRef?.notes).toMatch(/dedicatedA6=TRUE/);
    expect(momRef?.measurements?.some((m) => m.name === "observationRevisionKey" && !String(m.value).startsWith("tipOpen:"))).toBe(true);
    expect(dispRef?.measurements?.some((m) => m.name === "observationRevisionKey" && !String(m.value).startsWith("tipOpen:"))).toBe(true);

    // Explicitly bounded serialization: only A5/A6 + required companion refs (not full package).
    const a5a6Refs =
      pipeline.evidenceRefs?.filter((e) =>
        ["me.momentum", "me.displacement", "me.regime", "me.quality", "me.vol"].includes(e.evidenceId),
      ) ?? [];
    const eligibleResult = { ...pipeline, evidenceRefs: a5a6Refs };
    const ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    expect(isContextBlocked(ctx)).toBe(false);
    const snap = pipeline.timeframeSnapshots.find((s) => s.timeframe === "H1");
    const structure = String(snap?.regimeStructure ?? "TRENDING");
    const eid = ctx.availableEvidenceIds.find((id) => id.includes("momentum")) ?? ctx.availableEvidenceIds[0]!;
    const payload = {
      marketOverview: "HFM_MT5 XAUUSD analytical overview.",
      higherTimeframeAnalysis: "Not independently asserted.",
      intermediateTimeframeAnalysis: "Engine-derived.",
      lowerTimeframeAnalysis: "Not separately supplied.",
      marketStructureAnalysis: "Structure from supplied evidence only.",
      marketRegimeAnalysis: `Regime structure=${structure}.`,
      liquidityAnalysis: "Not invented.",
      momentumAnalysis: "Dedicated A5 momentum from producer evidence.",
      displacementAnalysis: "Dedicated A6 displacement from producer evidence.",
      patternAnalysis: "None added.",
      opportunityAnalysis: "Analytical only.",
      rankingInterpretation: "Not win probability.",
      probabilityInterpretation: "Null is not zero.",
      evidenceSummary: "Producer A5/A6 refs.",
      bullishScenario: {
        side: "BULLISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "Conditional.",
        supportingEvidenceRefs: [eid],
        contradictingEvidenceRefs: [],
        missingEvidence: [],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Opposite structure"],
        claimKinds: ["ENGINE_DERIVED"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: [],
      },
      bearishScenario: {
        side: "BEARISH",
        status: "DEVELOPING",
        summary: "Considered.",
        supportingEvidenceRefs: [],
        contradictingEvidenceRefs: [eid],
        missingEvidence: [],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Reclaim"],
        claimKinds: ["HYPOTHESIS"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: [],
      },
      scenarioComparison: "Not execution.",
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Opposite structure"],
      missingInformation: [],
      contradictions: [],
      reasoningConclusion: "Analytical only.",
      reasoningLimitations: ["doesNotClaimRestingOrders"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [eid],
    };
    const grounded = validateAndGroundMifAiReasoningOutput(JSON.stringify(payload), ctx as MifAiReasoningContext);
    expect(grounded.ok).toBe(true);

    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        http += 1;
        const body = String(init?.body ?? "");
        expect(body).toMatch(/dedicatedA5=TRUE|mif-momentum|me\.momentum/);
        expect(body).toMatch(/dedicatedA6=TRUE|mif-price-displacement|me\.displacement/);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const chatJson = vi.fn(async (input: { system: string; user: string }) => {
      expect(input.user).toMatch(/dedicatedA5=TRUE|mif-momentum|me\.momentum/);
      expect(input.user).toMatch(/dedicatedA6=TRUE|mif-price-displacement|me\.displacement/);
      return openAiChatJson({
        apiKey: DUMMY_KEY,
        model: "gpt-6-luna",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({
      result: eligibleResult as never,
      chatJson: chatJson as never,
    });
    expect(run.status).toBe("SUCCESS");
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);

    // Invalid model payload must not ground as production-acceptable output.
    const invalid = validateAndGroundMifAiReasoningOutput(
      JSON.stringify({ status: "SUCCESS", placesOrders: true }),
      ctx as MifAiReasoningContext,
    );
    expect(invalid.ok).toBe(false);

    http = 0;
    chatJson.mockClear();
    const denied = await runMifAiMarketReasoning({
      result: { ...eligibleResult, dataQualityStatus: "BLOCKED" } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(denied.status).toMatch(/BLOCKED/);
  });

  it("Charts path with TINY_PNG + runHfmAiReasoning uses mocked multimodal client", async () => {
    const candles = upSeries(58);
    const asOf = new Date((T0 + 65 * STEP) * 1000).toISOString();
    const historical = candles.map((c) => ({
      symbol: "XAUUSD",
      provider: "HFM_MT5" as const,
      timeframe: "H1",
      timestamp: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: 10,
      realVolume: null,
      volumeType: "tick" as const,
      provenance: "native" as const,
      isCurrent: false,
      sourceTimestamp: c.openTimeSec,
      normalizedAt: new Date((c.openTimeSec + STEP) * 1000).toISOString(),
    }));
    const snapshotId = "snap-p62-final";
    const snapshotHash = "a".repeat(64);
    const snapshot = {
      snapshotId,
      snapshotHash,
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: asOf,
      chartTimeframeAtStart: "H1",
      timeframes: {
        H4: { timeframe: "H4", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
        H1: {
          timeframe: "H1",
          symbol: "XAUUSD",
          candleCount: historical.length,
          historical,
          current: null,
          oldestTimestamp: historical[0]!.timestamp,
          newestTimestamp: historical[historical.length - 1]!.timestamp,
          freshness: "LIVE",
          connectionStatus: "CONNECTED",
          validationStatus: "ok",
          sourceProvenance: "HFM_MT5",
          errors: [],
          missing: false,
        },
        M30: { timeframe: "M30", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
        M15: { timeframe: "M15", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
        M5: { timeframe: "M5", symbol: "XAUUSD", candleCount: 0, historical: [], missing: true },
      },
      dataQuality: {
        status: "VALID",
        approvedForAiReasoning: true,
        errors: [],
        warnings: [],
        policyNote: "test",
      },
      synchronization: {
        status: "OK",
        symbol: "XAUUSD",
        timeframesPresent: ["H1"],
        timeframesMissing: ["H4", "M30", "M15", "M5"],
        latestQuoteTimestamp: null,
        latestCandleByTf: { H1: historical[historical.length - 1]!.timestamp },
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(prepared.typedRegime).toBeTruthy();
    expect(prepared.typedMomentum).toBeTruthy();
    expect(prepared.typedPriceDisplacement).toBeTruthy();
    expect(prepared.typedMomentum?.assessmentId).toBeTruthy();
    expect(prepared.typedPriceDisplacement?.assessmentId).toBeTruthy();
    expect(prepared.typedMomentum?.observationRevisionKey ?? "").not.toMatch(/^tipOpen:/);
    expect(prepared.typedPriceDisplacement?.observationRevisionKey ?? "").not.toMatch(/^tipOpen:/);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p62-final-"));
    process.env.KWIZERA_STORAGE_ROOT = tmp;
    __resetHfmFundamentalsStorageForTests();
    const reasonStore = new HfmReasoningStorage(tmp);
    const analysisStore = new HfmAnalysisStorage(tmp);
    __setHfmReasoningStorageForTests(reasonStore);
    __setHfmAnalysisStorageForTests(analysisStore);
    await reasonStore.ensureReady();
    await analysisStore.ensureReady();

    vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
      ok: true,
      evidence: {
        context: {
          ok: true,
          state: "COMPLETED",
          job: {
            jobId: "j",
            provider: "HFM_MT5",
            symbolAtStart: "XAUUSD",
            selectedSymbolVersion: 1,
            chartTimeframeAtStart: "H1",
            analysisTimeframes: ["H1", "H4", "M30", "M15", "M5"],
            startedAt: asOf,
            completedAt: asOf,
            status: "COMPLETED",
            placesOrders: false,
            mutatesBroker: false,
            acceptsForExecution: false,
          },
          snapshot,
          timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
          diagnostics: [],
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
          chartImages: {},
        } as never,
        contextId: snapshotId,
        snapshotId,
        snapshotHash,
        symbol: "XAUUSD",
        imageRefs: [
          { timeframe: "H1", imageId: "i1", imageHash: "b".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
          { timeframe: "M30", imageId: "i2", imageHash: "c".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
          { timeframe: "M15", imageId: "i3", imageHash: "d".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
          { timeframe: "M5", imageId: "i4", imageHash: "e".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
        ],
        images: [
          { timeframe: "H1", mimeType: "image/png", base64: TINY_PNG, imageId: "i1" },
          { timeframe: "M30", mimeType: "image/png", base64: TINY_PNG, imageId: "i2" },
          { timeframe: "M15", mimeType: "image/png", base64: TINY_PNG, imageId: "i3" },
          { timeframe: "M5", mimeType: "image/png", base64: TINY_PNG, imageId: "i4" },
        ],
      },
    });
    vi.spyOn(openAiConfig, "getForexOpenAiConfigStore").mockReturnValue({
      getPublicStatus: async () => ({
        configured: true,
        vaultUnlocked: true,
        model: "gpt-6-luna",
        modelEligible: true,
        updatedAt: null,
        lastValidatedAt: null,
        lastValidationStatus: "ok",
        verificationDisplay: "VERIFIED",
        lastVerificationNote: null,
        modelsDiscoveredAt: null,
        eligibleModelCount: 1,
        note: "test",
      }),
      getApiKey: async () => DUMMY_KEY,
    } as never);

    let engineHttp = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        engineHttp += 1;
        const body = String(init?.body ?? "");
        expect(body).toContain("image_url");
        expect(body).toContain(prepared.typedRegime!.assessmentId);
        expect(body).toContain(prepared.typedMomentum!.assessmentId);
        expect(body).toContain(prepared.typedPriceDisplacement!.assessmentId);
        expect(body).toMatch(/typed-momentum-evidence|typedMomentumEvidence|mif-momentum/);
        expect(body).toMatch(/typed-price-displacement-evidence|typedPriceDisplacementEvidence|mif-price-displacement/);
        const dynamic = buildMockValidReasoningPayload({
          symbol: "XAUUSD",
          contextId: snapshotId,
          snapshotId,
          snapshotHash,
          model: "gpt-6-luna",
          analysisId: snapshotId,
          action: "NO_TRADE",
        });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(dynamic) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    if (record.status === "FAILED") {
      throw new Error(
        `runHfmAiReasoning FAILED — ${record.errorCode ?? "no code"}: ${record.errorMessage ?? record.validationErrors?.join("; ") ?? "unknown"}`,
      );
    }
    expect(["COMPLETED", "COMPLETED_WITH_GAPS"]).toContain(record.status);
    expect(engineHttp).toBe(1);

    const invalidCharts = validateHfmReasoningModelResponse({
      raw: { schemaVersion: "wrong", placesOrders: true },
      expected: {
        symbol: "XAUUSD",
        contextId: snapshotId,
        snapshotId,
        snapshotHash,
        model: "gpt-6-luna",
      },
      instrument: null,
      grounding: null,
    });
    expect(invalidCharts.ok).toBe(false);

    // Denied Charts admission → zero multimodal HTTP.
    __resetReasoningJobStateForTests();
    engineHttp = 0;
    vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
      ok: false,
      code: "AI_NOT_APPROVED",
      message: "dataQuality BLOCKED / approvedForAiReasoning=false",
    } as never);
    const deniedCharts = await runHfmAiReasoning({ contextId: "snap-p62-deny" });
    expect(deniedCharts.status).toBe("REJECTED");
    expect(deniedCharts.errorCode).toBe("AI_NOT_APPROVED");
    expect(engineHttp).toBe(0);

    await fs.rm(tmp, { recursive: true, force: true });
  });
});
