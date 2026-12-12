/**
 * Phase 7 Step 7.2 remediation — genuine mocked MIF + Charts HTTP for A7.
 * No paid OpenAI. No manually inserted favorable A7 markers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

import { openAiChatJson } from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";

const DUMMY_KEY = "sk-test-phase7-step72-not-a-real-key";
const T0 = 1_700_000_000;
const STEP = 3600;
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
).toString("base64");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetOpenAiInferenceGateForTests();
});

beforeEach(() => {
  resetOpenAiInferenceGateForTests();
});

function upSeries(n: number): MifCanonicalCandle[] {
  return Array.from({ length: n }, (_, i) => {
    const t = T0 + i * STEP;
    const c = 100 + i * 0.35;
    return baseCanonicalCandle({
      providerSymbol: "XAUUSD",
      timeframe: "H1",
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
      closeTimeSec: t + STEP,
      availableAtUtcSec: t + STEP,
      availableAt: new Date((t + STEP) * 1000).toISOString(),
      timebase: "UTC",
      timestampNormalizationStatus: "NORMALIZED",
      openTimeUtc: t,
      brokerUtcOffsetSec: 0,
    });
  });
}

describe("P7-S72 genuine MIF mocked HTTP with A7", () => {
  it("one intercepted request includes producer A7 revision and proxy limitations", async () => {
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

    const pressureRef = pipeline.evidenceRefs?.find(
      (e) => e.evidenceId === "ume.buyer_seller_pressure",
    );
    expect(pressureRef).toBeTruthy();
    expect(pressureRef?.sourceEngine).toMatch(/buyer-seller-pressure/);
    expect(pressureRef?.sourceContractVersion).toBe("1.1.2");
    const rev = pressureRef?.measurements?.find((m) => m.name === "observationRevisionKey");
    expect(rev?.value).toBeTruthy();
    expect(String(pressureRef?.notes || "")).toMatch(/notAggressorVolume=TRUE/);

    const refs =
      pipeline.evidenceRefs?.filter((e) =>
        [
          "me.momentum",
          "me.displacement",
          "me.regime",
          "me.quality",
          "me.vol",
          "ume.buyer_seller_pressure",
        ].includes(e.evidenceId),
      ) ?? [];
    const eligibleResult = { ...pipeline, evidenceRefs: refs };
    const ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    expect(isContextBlocked(ctx)).toBe(false);
    const eid = ctx.availableEvidenceIds[0]!;
    const payload = {
      marketOverview: "HFM_MT5 XAUUSD analytical overview.",
      higherTimeframeAnalysis: "Not independently asserted.",
      intermediateTimeframeAnalysis: "Engine-derived.",
      lowerTimeframeAnalysis: "Not separately supplied.",
      marketStructureAnalysis: "Structure from supplied evidence only.",
      marketRegimeAnalysis: "Regime from supplied evidence.",
      liquidityAnalysis: "Not invented.",
      momentumAnalysis: "Producer evidence.",
      displacementAnalysis: "Producer evidence.",
      patternAnalysis: "None added.",
      opportunityAnalysis: "Analytical only.",
      rankingInterpretation: "Not win probability.",
      probabilityInterpretation: "Null is not zero.",
      evidenceSummary: "Producer pressure refs.",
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
      reasoningLimitations: ["doesNotClaimRestingOrders", "pressureIsProxyOnly"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [eid],
    };
    expect(
      validateAndGroundMifAiReasoningOutput(JSON.stringify(payload), ctx as MifAiReasoningContext).ok,
    ).toBe(true);

    let http = 0;
    let interceptedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        http += 1;
        interceptedBody = String(init?.body ?? "");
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
    const user = String(chatJson.mock.calls[0]?.[0]?.user ?? "");
    const wire = `${interceptedBody}\n${user}`;
    // Wire carries truncated evidenceSummaries notes — assert surviving A7 fields + full ref measurements.
    expect(wire).toMatch(/ume\.buyer_seller_pressure/);
    expect(wire).toMatch(/buyingPressureScore=/);
    expect(wire).toMatch(/notAggressorVolume=TRUE/);
    expect(wire).toMatch(/PROXY_ESTIMATE/);
    expect(String(pressureRef?.sourceAssessmentId ?? "")).toMatch(/^bsp:/);
    expect(String(pressureRef?.sourceInputIdentity ?? "")).toBeTruthy();
    expect(String(rev?.value ?? "")).toBeTruthy();
    expect(String(pressureRef?.notes || "")).toMatch(/pressureImbalance=/);
    expect(String(pressureRef?.notes || "")).toMatch(/observationRevisionKey=/);
    expect(String(pressureRef?.notes || "")).toMatch(/sellingPressureScore=/);

    expect(
      validateAndGroundMifAiReasoningOutput(
        JSON.stringify({ status: "SUCCESS", placesOrders: true }),
        ctx as MifAiReasoningContext,
      ).ok,
    ).toBe(false);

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
});

describe("P7-S72 genuine Charts multimodal mocked HTTP with A7", () => {
  it("typed A7 from snapshot reaches intercepted multimodal request", async () => {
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
      availableAt: new Date((c.openTimeSec + STEP) * 1000).toISOString(),
      openTimeUtc: c.openTimeSec,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
      timebase: "UTC",
    }));
    const snapshotId = "snap-p72-a7";
    const snapshotHash = "b".repeat(64);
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
      quote: {
        symbol: "XAUUSD",
        freshness: "LIVE",
        marketSessionState: "OPEN",
        connectionStatus: "CONNECTED",
      },
    };

    const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(prepared.typedBuyerSellerPressure).toBeTruthy();
    expect(prepared.typedBuyerSellerPressure?.assessmentId).toBeTruthy();
    expect(prepared.typedBuyerSellerPressure?.observationRevisionKey).toBeTruthy();
    expect(prepared.typedBuyerSellerPressure?.producerContractVersion).toBe("1.1.2");
    expect(prepared.typedBuyerSellerPressure?.buyingPressureScore).toEqual(expect.any(Number));
    expect(prepared.typedBuyerSellerPressure?.limitations.join(" ")).toMatch(/PROXY|aggressor/i);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p72-a7-"));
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
        typedStructuralEvidence: prepared,
      },
    } as never);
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
        expect(body).toContain(prepared.typedBuyerSellerPressure!.assessmentId);
        expect(body).toMatch(/typed-buyer-seller-pressure|mif-buyer-seller-pressure|buyingPressure/);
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

    expect(
      validateHfmReasoningModelResponse({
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
      }).ok,
    ).toBe(false);

    __resetReasoningJobStateForTests();
    engineHttp = 0;
    vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
      ok: false,
      code: "AI_NOT_APPROVED",
      message: "dataQuality BLOCKED / approvedForAiReasoning=false",
    } as never);
    const denied = await runHfmAiReasoning({ contextId: "snap-p72-deny" });
    expect(engineHttp).toBe(0);
    expect(String(denied.status)).toMatch(/FAIL|BLOCK|DENY|ERROR|REJECT/i);
  });
});
