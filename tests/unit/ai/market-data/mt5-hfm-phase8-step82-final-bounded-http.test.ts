/**
 * Phase 8 Step 8.2 final bounded — genuine mocked MIF + Charts HTTP for A8.
 * No paid OpenAI. Assert A8 identities/geometry/eligibility in intercepted payloads.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assessMifCandlestickPatterns,
  assessMifDataIntegrity,
  baseCanonicalCandle,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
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

const DUMMY_KEY = "sk-test-phase8-step82-not-a-real-key";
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

function parseMifContextFromChatUser(user: string): MifAiReasoningContext {
  const marker = "CONTEXT_JSON:";
  const i = user.indexOf(marker);
  expect(i).toBeGreaterThanOrEqual(0);
  const rest = user.slice(i + marker.length).trim();
  const schemaIdx = rest.indexOf("REQUIRED_OUTPUT_SCHEMA:");
  const jsonText = (schemaIdx >= 0 ? rest.slice(0, schemaIdx) : rest).trim();
  return JSON.parse(jsonText) as MifAiReasoningContext;
}

function mkBar(
  i: number,
  ohlc: { open: number; high: number; low: number; close: number },
): MifCanonicalCandle {
  const t = T0 + i * STEP;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec: t,
    closeTimeSec: t + STEP,
    open: ohlc.open,
    high: ohlc.high,
    low: ohlc.low,
    close: ohlc.close,
    tickVolume: 100,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "UTC",
    timezoneOffsetSec: 0,
    brokerTimestampSec: t,
    receivedAt: null,
    availableAt: new Date((t + STEP) * 1000).toISOString(),
    availableAtUtcSec: t + STEP,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "fixture",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
    timestampNormalizationStatus: "NORMALIZED",
  });
}

function seriesWithHammerTip(n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const isTip = i === n - 1;
    const base = 2000 + i * 0.1;
    out.push(
      mkBar(i, {
        open: base,
        high: isTip ? base + 0.6 : base + 0.5,
        low: isTip ? base - 2 : base - 0.5,
        close: isTip ? base + 0.5 : base + 0.05,
      }),
    );
  }
  return out;
}

/** Genuine two-candle bullish engulfing tip for multi-dependency HTTP proof. */
function seriesWithEngulfingTip(n = 40): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 2; i++) {
    const base = 2000 + i * 0.1;
    out.push(mkBar(i, { open: base, high: base + 0.5, low: base - 0.5, close: base + 0.05 }));
  }
  const prior = n - 2;
  const tip = n - 1;
  out.push(mkBar(prior, { open: 2108, high: 2110, low: 2100, close: 2102 }));
  out.push(mkBar(tip, { open: 2101, high: 2110, low: 2100, close: 2109 }));
  return out;
}

describe("P8-S82 final bounded MIF mocked HTTP with A8", () => {
  it("one intercepted request includes A8 pattern event identity and geometry-only limits", async () => {
    const candles = seriesWithEngulfingTip(50);
    const asOf = new Date((candles[candles.length - 1]!.availableAtUtcSec! + 60) * 1000).toISOString();
    const tipRevCandidate = `HFM_MT5|XAUUSD|H1|${candles[candles.length - 1]!.openTimeSec}|CLOSED`;

    const runPipeline = (intendedRevision: string | null) =>
      runMifHfmOpportunityPipelineFromSeries(
        {
          providerSymbol: "XAUUSD",
          primaryTimeframe: "H1",
          timeframes: ["H1"],
          series: [
            {
              timeframe: "H1",
              bars: [],
              candles,
              freshness: "LIVE",
              source: "HFM_MT5",
              newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
              pressureCurrentContext: {
                feedStatus: "LIVE",
                seriesFreshness: "LIVE",
                intendedRevision,
              },
            },
          ],
          assessmentTimestamp: asOf,
        },
        { skipProbability: true, skipRanking: true },
      );

    const probeQuality = {
      kind: "step1-data-integrity" as const,
      assessment: assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        assessmentTimestamp: asOf,
      }),
    };
    const pipelineProbe = assessMifCandlestickPatterns({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: probeQuality,
      assessmentTimestamp: asOf,
      admissionMode: "strict",
    });
    const tipRev = pipelineProbe.lastConfirmedClosedRevisionKey ?? tipRevCandidate;
    const pipeline2 = runPipeline(tipRev);
    const wireQuality = {
      kind: "step1-data-integrity" as const,
      assessment: assessMifDataIntegrity({
        candles,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        assessmentTimestamp: asOf,
      }),
    };
    const cspAssess = assessMifCandlestickPatterns({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: wireQuality,
      assessmentTimestamp: asOf,
      admissionMode: "strict",
      currentContext: {
        feedStatus: "LIVE",
        seriesFreshness: "LIVE",
        intendedRevision: tipRev,
      },
    });
    expect(cspAssess?.currentPatternIds).toContain("bullish_engulfing");
    expect(cspAssess?.currentFresh).toBe(true);
    expect(cspAssess?.confirmedEligible).toBe(true);
    expect(cspAssess?.tipPublicationRole).toBe("CURRENT_CONFIRMED_CLOSED");
    expect(cspAssess?.evaluationScope).toBe("LIVE_CURRENT");
    const tipOpenSec = candles[candles.length - 1]!.openTimeSec;
    const tipDetection = cspAssess?.detections?.find(
      (d) =>
        d.patternId === "bullish_engulfing"
        && d.candleTimes[d.candleTimes.length - 1] === tipOpenSec,
    );
    expect(tipDetection?.patternEventIdentity).toBeTruthy();
    expect(tipDetection?.dependencyRevisionKeys.length).toBe(2);
    expect(tipDetection?.dependencyGeometries.length).toBe(2);
    expect(tipDetection?.availabilityComplete).toBe(true);
    expect(tipDetection?.geometry?.range).toEqual(expect.any(Number));
    expect(tipDetection?.geometry?.body).toEqual(expect.any(Number));

    const cspRef = pipeline2.evidenceRefs?.find((e) => e.evidenceId === "ume.candlestick_patterns");
    expect(cspRef).toBeTruthy();
    expect(cspRef?.sourceContractVersion).toBe("1.2.2");
    expect(String(cspRef?.notes || "")).toMatch(/geometryOnly=TRUE/);
    expect(String(cspRef?.notes || "")).toMatch(/notTradeSignal=TRUE/);

    const ume = pipeline2.umeCandlestickPatternsEvidence;
    expect(ume?.measurements?.find((m) => m.id === "geometryInterpretation")?.value).toBe(
      "GEOMETRY_ONLY",
    );

    let eligibleResult = {
      ...pipeline2,
      evidenceRefs:
        pipeline2.evidenceRefs?.filter((e) =>
          ["me.quality", "ume.candlestick_patterns", "me.momentum"].includes(e.evidenceId),
        ) ?? [],
    };
    let ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    if (isContextBlocked(ctx)) {
      eligibleResult = {
        ...pipeline2,
        evidenceRefs:
          pipeline2.evidenceRefs?.filter(
            (e) =>
              e.evidenceId === "ume.candlestick_patterns" || e.evidenceId === "me.quality",
          ) ?? [],
      };
      ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
      expect(isContextBlocked(ctx)).toBe(false);
    }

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
      patternAnalysis: "Candlestick geometry only.",
      opportunityAnalysis: "Analytical only.",
      rankingInterpretation: "Not win probability.",
      probabilityInterpretation: "Null is not zero.",
      evidenceSummary: "Producer candlestick refs.",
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
      reasoningLimitations: ["GEOMETRY_ONLY", "notTradeSignal"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [eid],
    };
    expect(
      validateAndGroundMifAiReasoningOutput(JSON.stringify(payload), ctx as MifAiReasoningContext)
        .ok,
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
    // Assert against intercepted serialized HTTP body alone (not local prompt concatenate).
    const httpPayload = JSON.parse(interceptedBody) as {
      messages?: Array<{ role?: string; content?: string }>;
    };
    expect(httpPayload.messages).toBeTruthy();
    const httpText = JSON.stringify(httpPayload);
    expect(httpText).toMatch(/ume\.candlestick_patterns/);
    expect(httpText).toMatch(/geometryOnly=TRUE|GEOMETRY_ONLY/);
    expect(String(cspRef?.sourceAssessmentId ?? "")).toMatch(/^csp:/);
    expect(String(cspRef?.sourceInputIdentity ?? "")).toBeTruthy();
    expect(httpText).toContain(tipDetection!.patternEventIdentity);
    expect(httpText).toContain(tipDetection!.dependencyRevisionKeys[0]!);
    expect(httpText).toContain(tipDetection!.dependencyRevisionKeys[1]!);
    expect(httpText).toMatch(/confirmedEligible[=:](true|TRUE)/);
    expect(httpText).toMatch(/currentFresh[=:](true|TRUE)/);
    expect(httpText).toContain(String(tipDetection!.dependencyGeometries[0]!.body));
    expect(httpText).toContain(String(tipDetection!.dependencyGeometries[1]!.body));

    const wireCtx = parseMifContextFromChatUser(user);
    const cspSummary = wireCtx.evidenceSummaries.find(
      (e) => e.evidenceId === "ume.candlestick_patterns",
    );
    expect(cspSummary?.sourceAssessmentId).toMatch(/^csp:/);
    expect(cspSummary?.producerHints?.geometryInterpretation).toBe("GEOMETRY_ONLY");
    expect(cspSummary?.producerHints?.confirmedEligible).toBe(true);
    expect(cspSummary?.producerHints?.currentEligible).toBe(true);
    expect(cspSummary?.producerHints?.currentFresh).toBe(true);
    expect(cspSummary?.producerHints?.tipPublicationRole).toBe("CURRENT_CONFIRMED_CLOSED");
    expect(cspSummary?.producerHints?.evaluationScope).toBe("LIVE_CURRENT");
    expect(cspSummary?.producerHints?.availabilityComplete).toBe(true);
    expect(cspSummary?.producerHints?.maxDependencyAvailableAtUtcSec).toBe(
      tipDetection!.maxDependencyAvailableAtUtcSec,
    );
    expect(cspSummary?.producerHints?.maxDependencyAvailableAtUtcSec).not.toBeNull();
    expect(cspSummary?.producerHints?.occurrenceOpenUtcSec).toBe(
      tipDetection!.occurrenceOpenUtcSec,
    );
    expect(cspSummary?.producerHints?.occurrenceCloseUtcSec).toBe(
      tipDetection!.occurrenceCloseUtcSec,
    );
    expect(String(cspSummary?.producerHints?.patternEventIdentities ?? "")).toBe(
      tipDetection!.patternEventIdentity,
    );
    expect(String(cspSummary?.producerHints?.primaryDependencyRevisionKeys ?? "")).toBe(
      tipDetection!.dependencyRevisionKeys.join(","),
    );
    const depGeomHints = JSON.parse(
      String(cspSummary?.producerHints?.dependencyGeometriesJson ?? "[]"),
    ) as Array<{ body: number; range: number }>;
    expect(depGeomHints.length).toBe(2);
    expect(depGeomHints[0]?.body).toBe(tipDetection!.dependencyGeometries[0]!.body);
    expect(depGeomHints[1]?.body).toBe(tipDetection!.dependencyGeometries[1]!.body);
    expect(cspSummary?.producerHints?.tipBody).toEqual(tipDetection!.geometry!.body);
    expect(cspSummary?.producerHints?.tipRange).toEqual(tipDetection!.geometry!.range);
    // Intercepted HTTP alone must carry exact selected-event availability + identities.
    expect(httpText).toContain(String(tipDetection!.maxDependencyAvailableAtUtcSec));
    expect(httpText).toContain(String(cspAssess!.assessmentId));
    expect(httpText).toContain(String(cspAssess!.inputIdentity));
    expect(httpText).toMatch(/CURRENT_CONFIRMED_CLOSED/);

    expect(
      validateAndGroundMifAiReasoningOutput(
        JSON.stringify({ status: "SUCCESS", placesOrders: true }),
        ctx as MifAiReasoningContext,
      ).ok,
    ).toBe(false);

    http = 0;
    chatJson.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        http += 1;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ placesOrders: true }) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const badModel = await runMifAiMarketReasoning({
      result: eligibleResult as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);
    expect(badModel.status).toBe("INVALID_MODEL_OUTPUT");

    http = 0;
    chatJson.mockClear();
    const denied = await runMifAiMarketReasoning({
      result: { ...eligibleResult, dataQualityStatus: "BLOCKED" } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(denied.status).toMatch(/BLOCKED/);

    chatJson.mockClear();
    const degraded = await runMifAiMarketReasoning({
      result: { ...eligibleResult, dataQualityStatus: "DEGRADED" } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(degraded.status).toMatch(/BLOCKED/);
  });
});

describe("P8-S82 final bounded Charts multimodal mocked HTTP with A8", () => {
  it("typed A8 from snapshot reaches intercepted multimodal request", async () => {
    const candles = seriesWithHammerTip(45);
    const asOf = new Date((candles[candles.length - 1]!.availableAtUtcSec! + 60) * 1000).toISOString();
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
    const snapshotId = "snap-p82-a8";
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
    expect(prepared.typedCandlestickPatterns).toBeTruthy();
    expect(prepared.typedCandlestickPatterns?.producerContractVersion).toBe("1.2.2");
    expect(prepared.typedCandlestickPatterns?.geometryInterpretation).toBe("GEOMETRY_ONLY");
    expect(prepared.typedCandlestickPatterns?.assessmentId).toBeTruthy();
    expect(prepared.typedCandlestickPatterns?.currentEligible).toBe(true);
    expect(prepared.typedCandlestickPatterns?.currentFresh).toBe(true);
    const tipEvt =
      prepared.typedCandlestickPatterns?.patternEvents.find(
        (e) => e.publicationRole === "CURRENT_CONFIRMED_CLOSED",
      ) ?? null;
    expect(tipEvt?.dependencyRevisionKeys.length).toBeGreaterThanOrEqual(1);
    expect(tipEvt?.dependencyGeometries?.length).toBe(tipEvt?.dependencyRevisionKeys.length);
    expect(tipEvt?.availabilityComplete).toBe(true);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p82-a8-"));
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
    let interceptedBody = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        engineHttp += 1;
        interceptedBody = String(init?.body ?? "");
        expect(interceptedBody).toContain("image_url");
        const assessmentId = prepared.typedCandlestickPatterns!.assessmentId;
        expect(interceptedBody).toContain(assessmentId);
        expect(interceptedBody).toMatch(
          /typedCandlestickPatternsEvidence|typed-candlestick|candlestick.patterns|GEOMETRY_ONLY|patternEventIdentity|1\.2\.2/i,
        );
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
    expect(interceptedBody).toMatch(/image_url/);
    expect(interceptedBody).toContain(prepared.typedCandlestickPatterns!.assessmentId!);
    const typedTip = prepared.typedCandlestickPatterns!.patternEvents.find(
      (e) => e.publicationRole === "CURRENT_CONFIRMED_CLOSED",
    );
    expect(typedTip, "positive fixture must expose CURRENT_CONFIRMED_CLOSED tip event").toBeTruthy();
    expect(typedTip!.patternEventIdentity).toBeTruthy();
    expect(typedTip!.dependencyGeometries.length).toBe(typedTip!.dependencyRevisionKeys.length);
    expect(typedTip!.availabilityComplete).toBe(true);
    expect(typedTip!.maxDependencyAvailableAtUtcSec).not.toBeNull();
    expect(interceptedBody).toContain(typedTip!.patternEventIdentity);
    for (const key of typedTip!.dependencyRevisionKeys) {
      expect(interceptedBody).toContain(key);
    }
    expect(interceptedBody).toContain(String(typedTip!.dependencyGeometries[0]!.body));
    expect(interceptedBody).toContain(String(typedTip!.maxDependencyAvailableAtUtcSec));
    expect(interceptedBody).toMatch(/GEOMETRY_ONLY/);
    expect(interceptedBody).toMatch(/1\.2\.2/);
    expect(interceptedBody).toMatch(/CURRENT_CONFIRMED_CLOSED/);

    // Invalid mocked provider response through actual reasoning-engine rejection path.
    // Engine may apply documented fusion fallback after schema rejection — prove lineage.
    const badRaw = { schemaVersion: "wrong", placesOrders: true };
    expect(
      validateHfmReasoningModelResponse({
        raw: badRaw,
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
    let invalidHttp = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        invalidHttp += 1;
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(badRaw) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const invalidRecord = await runHfmAiReasoning({ contextId: snapshotId });
    expect(invalidHttp).toBeGreaterThanOrEqual(1);
    const invalidBlob = JSON.stringify(invalidRecord);
    expect(invalidBlob).toMatch(
      /MODEL_VALIDATION_FAILED|FUSION_FALLBACK_AFTER_MODEL_VALIDATION_FAILURE/,
    );

    // Denied admission: dedicated spy must observe zero OpenAI dispatch calls.
    __resetReasoningJobStateForTests();
    let deniedHttp = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        deniedHttp += 1;
        return new Response("should_not_dispatch", { status: 500 });
      }),
    );
    vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
      ok: false,
      code: "AI_NOT_APPROVED",
      message: "dataQuality BLOCKED / approvedForAiReasoning=false",
    } as never);
    const denied = await runHfmAiReasoning({ contextId: "snap-p82-deny" });
    expect(deniedHttp).toBe(0);
    expect(String(denied.status)).toMatch(/FAIL|BLOCK|DENY|ERROR|REJECT/i);
  });
});
