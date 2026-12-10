/**
 * Phase 5 Step 5.2 — mocked HTTP / AI surface wiring (no live OpenAI).
 * Engine-wire boundary tests are retained; genuine pipeline→MIF and
 * snapshot→Charts engine paths are added separately (not Phase 29/30 cert).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assessMifDataIntegrity,
  assessMifMarketRegime,
  assessMifMarketStructure,
  baseCanonicalCandle,
  buildTypedRegimeEvidence,
  MIF_POLICY_HFM_MARKET_REGIME,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  buildMifAiReasoningContext,
  isContextBlocked,
  isContextInsufficient,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";
import type { MifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/types.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import { buildHfmUnifiedAiAnalysisInput } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";
import {
  buildHfmReasoningSystemPrompt,
  buildHfmReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";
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
import {
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { resetOpenAiInferenceGateForTests } from "../../../../ai/forex-ai/snapshot-openai/concurrency.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const DUMMY_KEY = "sk-test-dummy-not-paid";
const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const prevStorageRoot = process.env.KWIZERA_STORAGE_ROOT;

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

function upSeries(n = 55): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * STEP;
    // Swing-bearing ramp (same geometry as integration fixtures) for graph-backed A4.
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
        tickVolume: 1,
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
  return out;
}

describe("Phase 5 Step 5.2 — AI / HTTP wiring", () => {
  it("unified input accepts typedRegimeEvidence", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/unified-input.ts"),
      "utf8",
    );
    expect(src).toContain("typedRegimeEvidence");
  });

  it("reasoning engine propagates typedRegimeEvidence from charts snapshot", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/analysis/reasoning/engine.ts"),
      "utf8",
    );
    expect(src).toContain("typedRegimeEvidence");
    expect(src).toContain("built.typedRegime");
  });

  it("MIF context-builder surfaces dimensional regime fields", () => {
    const src = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.ts"),
      "utf8",
    );
    expect(src).toContain("regimeVolatility");
    expect(src).toContain("regimeBreakoutState");
    expect(src).toContain("regimeLimitations");
  });

  it("Charts serialization boundary: typedRegimeEvidence reaches multimodal fetch body (not full Charts engine)", async () => {
    // Boundary only — empty historical arrays + direct multimodal helper; not Charts engine certification.
    const candles = upSeries(58);
    const asOf = new Date((T0 + 65 * STEP) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: asOf,
    });
    const quality = {
      kind: "step1-data-integrity" as const,
      assessment: { ...integrity, status: "VALID" as const },
    };
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    const regime = assessMifMarketRegime({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: MIF_POLICY_HFM_MARKET_REGIME,
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: asOf,
    });
    const typedRegime = buildTypedRegimeEvidence(regime);
    expect(typedRegime).toBeTruthy();
    expect(typedRegime!.overallEligibility).toBeTruthy();

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-p5-regime",
      context: {
        ok: true,
        state: "COMPLETED",
        job: {
          jobId: "j",
          provider: "HFM_MT5",
          symbolAtStart: "XAUUSD",
          selectedSymbolVersion: 1,
          chartTimeframeAtStart: "H1",
          analysisTimeframes: ["H1"],
          startedAt: asOf,
          completedAt: asOf,
          status: "COMPLETED",
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        },
        snapshot: {
          capturedAt: asOf,
          symbol: "XAUUSD",
          snapshotId: "snap-p5-regime",
          snapshotHash: "e".repeat(64),
          timeframes: {
            H4: { timeframe: "H4", candleCount: 1, historical: [], missing: false },
            H1: { timeframe: "H1", candleCount: candles.length, historical: [], missing: false },
            M30: { timeframe: "M30", candleCount: 1, historical: [], missing: false },
            M15: { timeframe: "M15", candleCount: 1, historical: [], missing: false },
            M5: { timeframe: "M5", candleCount: 1, historical: [], missing: false },
          },
        },
        timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
        diagnostics: [],
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        chartImages: {},
      } as any,
      imageRefs: [],
      orchestration: null,
      scenarioPackage: null,
      typedRegimeEvidence: typedRegime as unknown as Record<string, unknown>,
    });
    const userText = buildHfmReasoningUserPrompt(built.json);
    expect(userText).toContain(regime.structure);
    expect(userText).toContain(regime.inputIdentity);

    let captured: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "{}" } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    await openAiChatMultimodalJson({
      apiKey: DUMMY_KEY,
      model: "gpt-test",
      system: buildHfmReasoningSystemPrompt(),
      userText,
      images: [],
      timeoutMs: 15_000,
    });
    expect(captured).toBeTruthy();
    expect(captured!).toContain(regime.structure);
    expect(captured!).toContain("typedRegimeEvidence");
  });

  it("Charts snapshot→engine: genuine typed regime via numerical observations + image fixture (not Phase 30)", async () => {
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
    const snapshotId = "snap-p5-regime-engine";
    const snapshotHash = "f".repeat(64);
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

    // Producer path — no manually inserted favorable regime marker.
    const prepared = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: asOf,
      pointInTimeMode: "live",
    });
    expect(prepared.typedRegime).toBeTruthy();
    const typed = prepared.typedRegime!;
    expect(typed.assessmentId).toBeTruthy();
    expect(typed.structure).toBeTruthy();
    expect(typed.direction).toBeTruthy();
    expect(typed.volatility).toBeTruthy();

    const synthetic = buildMockValidReasoningPayload({
      symbol: "XAUUSD",
      contextId: snapshotId,
      snapshotId,
      snapshotHash,
      model: "gpt-6-luna",
      analysisId: snapshotId,
      action: "NO_TRADE",
    });
    (synthetic as { evidence?: { observedFacts?: string[]; uncertainties?: string[] } }).evidence = {
      observedFacts: [
        `regimeAssessmentId=${typed.assessmentId}`,
        `regimeStructure=${typed.structure}`,
        `regimeDirection=${typed.direction}`,
        `regimeVolatility=${typed.volatility}`,
        `regimeBreakout=${typed.breakout.state}`,
      ],
      uncertainties: typed.limitations.slice(0, 3),
    };
    const validated = validateHfmReasoningModelResponse({
      raw: synthetic,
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
    expect(validated.ok).toBe(true);

    const invalid = validateHfmReasoningModelResponse({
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
    expect(invalid.ok).toBe(false);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p5-regime-"));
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
        } as any,
        contextId: snapshotId,
        snapshotId,
        snapshotHash,
        symbol: "XAUUSD",
        imageRefs: [
          { timeframe: "H1", imageId: "i1", imageHash: "a".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
          { timeframe: "M30", imageId: "i2", imageHash: "b".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
          { timeframe: "M15", imageId: "i3", imageHash: "c".repeat(64), snapshotId, snapshotHash, validationStatus: "ok" },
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
        expect(body).toContain(typed.assessmentId);
        expect(body).toContain(typed.structure);
        expect(body).toContain(typed.direction);
        expect(body).toContain("typedRegimeEvidence");
        const idMatch = body.match(/analysisId["\s:=]+([a-f0-9-]{8,})/i);
        const dynamic = buildMockValidReasoningPayload({
          symbol: "XAUUSD",
          contextId: snapshotId,
          snapshotId,
          snapshotHash,
          model: "gpt-6-luna",
          analysisId: idMatch?.[1] ?? snapshotId,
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
    expect(["COMPLETED", "COMPLETED_WITH_GAPS"]).toContain(record.status);
    expect(record.placesOrders).toBe(false);
    expect(engineHttp).toBe(1);

    // Denied admission → zero Charts HTTP (gate rejects before OpenAI dispatch).
    __resetReasoningJobStateForTests();
    engineHttp = 0;
    vi.spyOn(reasoningContextGate, "loadAndValidateHfmReasoningContext").mockResolvedValue({
      ok: false,
      code: "AI_NOT_APPROVED",
      message: "dataQuality BLOCKED / approvedForAiReasoning=false",
    } as never);
    const denied = await runHfmAiReasoning({ contextId: "snap-p5-regime-deny" });
    expect(denied.status).toBe("REJECTED");
    expect(denied.errorCode).toBe("AI_NOT_APPROVED");
    expect(engineHttp).toBe(0);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("MIF engine wire boundary: controlled admission + regime identity (not full pipeline qualification)", async () => {
    // Engine-wire + claim-gate scope only — not full server-route/persistence certification (Phase 29).
    // Genuine A4 assessment (graph+as-of) supplies dimensional identity; pipeline supplies OD shell.
    const candles = upSeries(60);
    const asOf = new Date((T0 + 70 * STEP) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: asOf,
    });
    const quality = {
      kind: "step1-data-integrity" as const,
      assessment: { ...integrity, status: "VALID" as const },
    };
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp: asOf,
    });
    const regime = assessMifMarketRegime({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      policy: MIF_POLICY_HFM_MARKET_REGIME,
      quality,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: asOf,
    });
    expect(regime.status).not.toBe("INSUFFICIENT_DATA");
    expect(regime.assessmentId).toBeTruthy();
    expect(regime.structure).toBeTruthy();

    const pipeline = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: [],
          candles,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        }],
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );

    const eligibleResult = {
      ...pipeline,
      providerId: "HFM_MT5",
      analysisStatus: "COMPLETED",
      dataQualityStatus: "VALID",
      approvedForAiReasoning: true,
      phase2Quality: { status: "VALID", approvedForAiReasoning: true },
      requestId: "step52-mif-regime-http",
      processingTimestamp: asOf,
      marketDataTimestamp: asOf,
      timeframeSnapshots: [{
        timeframe: "H1",
        barCount: candles.length,
        candleCount: candles.length,
        adapterFailures: 0,
        dataIntegrityStatus: "VALID",
        integrityFindingCodes: [],
        regimeStatus: regime.status,
        regimeDirection: regime.direction,
        regimeStructure: regime.structure,
        regimeVolatility: regime.volatility,
        regimeBreakoutState: regime.breakoutEvidence?.state ?? null,
        regimeLimitations: [
          `assessmentId=${regime.assessmentId}`,
          `inputIdentity=${regime.inputIdentity}`,
          ...(regime.diagnostics?.coverageLimitations ?? []),
        ],
        fibonacciStatus: null,
        chartPatternsStatus: null,
        harmonicStatus: null,
        unifiedStatus: null,
        tipCandleState: "CLOSED",
        tipOpenTimeSec: candles[candles.length - 1]!.openTimeSec,
        newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        freshness: "HISTORICAL",
        warnings: [],
        errors: [],
      }],
      // Controlled evidence only — do not inherit pipeline critical-quality refs
      // that would set mandatoryContextIncomplete / BLOCKED_BY_DATA_QUALITY.
      evidenceRefs: [
        {
          evidenceId: "regime.primary",
          family: "MARKET_REGIME",
          presence: "PRESENT",
          sourceEngine: "mif-market-regime",
          sourceContractId: null,
          sourceContractVersion: null,
          sourcePolicyVersion: null,
          sourceAssessmentId: regime.assessmentId,
          sourceInputIdentity: regime.inputIdentity,
          timeframe: "H1",
          timeframeRole: "PRIMARY",
          assessmentTimestamp: asOf,
          qualityStatus: "VALID",
          candleState: "CLOSED",
          notes: `assessmentId=${regime.assessmentId};structure=${regime.structure};direction=${regime.direction};volatility=${regime.volatility}`,
        },
      ],
      detection: {
        candidates: [{
          candidateId: "cand.regime.fixture",
          strategyId: "TREND_CONTINUATION",
          direction: regime.direction === "DOWN" ? "SELL" : "BUY",
          status: "DETECTED",
          thesis: `Regime ${regime.structure} ${regime.direction}`,
          supportingEvidenceIds: ["regime.primary"],
          conflictingEvidenceIds: [],
          invalidationConditions: [],
          requiredConfirmations: [],
          knownLimitations: [],
          notes: [`assessmentId=${regime.assessmentId}`, `structure=${regime.structure}`],
        }],
      },
      candidateCount: 1,
      warnings: [],
      errors: [],
      failureCodes: [],
      dataQualityDiagnostics: undefined,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
    };
    const ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    expect(ctx.dataQualityStatus).toBe("VALID");
    expect(String(ctx.analysisStatus).startsWith("FAILED")).toBe(false);
    expect(isContextBlocked(ctx)).toBe(false);
    expect(isContextInsufficient(ctx)).toBe(false);
    const snapCtx = ctx.timeframeSnapshots.find((s) => s.timeframe === "H1") ?? ctx.timeframeSnapshots[0];
    expect(snapCtx).toBeTruthy();
    const direction = String(snapCtx!.regimeDirection ?? "");
    const structure = String(snapCtx!.regimeStructure ?? "");
    const volatility = String(snapCtx!.regimeVolatility ?? "");
    expect(structure).toBe(regime.structure);
    expect(structure.length).toBeGreaterThan(0);

    expect(ctx.availableEvidenceIds.length).toBeGreaterThan(0);
    const eid = ctx.availableEvidenceIds.includes("regime.primary")
      ? "regime.primary"
      : ctx.availableEvidenceIds[0]!;
    const payload = {
      marketOverview: "HFM_MT5 XAUUSD analytical overview from supplied regime context.",
      higherTimeframeAnalysis: "Higher timeframe context is not independently asserted.",
      intermediateTimeframeAnalysis: "Intermediate regime reference is engine-derived.",
      lowerTimeframeAnalysis: "Lower timeframe confirmation is not separately supplied.",
      marketStructureAnalysis: "Structure is only what the supplied evidence states.",
      marketRegimeAnalysis: `Regime structure=${structure} direction=${direction} assessmentId=${regime.assessmentId}.`,
      liquidityAnalysis: "Liquidity notes are not invented.",
      momentumAnalysis: "Momentum is not invented.",
      displacementAnalysis: "Displacement is not claimed beyond supplied notes.",
      patternAnalysis: "No additional pattern is claimed.",
      opportunityAnalysis: "Opportunity remains analytical and non-executable.",
      rankingInterpretation:
        "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
      probabilityInterpretation: "Probability unavailable (null); null is not zero.",
      evidenceSummary: "Evidence summarized from supplied regime and candle refs.",
      bullishScenario: {
        side: "BULLISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "Bullish path stays conditional on the supplied evidence.",
        supportingEvidenceRefs: [eid],
        contradictingEvidenceRefs: [],
        missingEvidence: ["levels"],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Opposite structure"],
        claimKinds: ["ENGINE_DERIVED"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: ["No structured execution prices"],
      },
      bearishScenario: {
        side: "BEARISH",
        status: "DEVELOPING",
        summary: "Bearish path is also considered.",
        supportingEvidenceRefs: [],
        contradictingEvidenceRefs: [eid],
        missingEvidence: [],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Reclaim holds"],
        claimKinds: ["HYPOTHESIS"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: [],
      },
      scenarioComparison: "Neither side is an execution instruction.",
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Opposite structure"],
      missingInformation: ["Structured levels are not provided"],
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
        expect(body).toContain(structure);
        expect(body).toContain(regime.assessmentId);
        if (volatility && volatility !== "null" && volatility !== "UNKNOWN") {
          expect(body).toContain(volatility);
        }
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
      expect(input.user).toContain(structure);
      expect(input.user).toContain(regime.assessmentId);
      return openAiChatJson({
        apiKey: DUMMY_KEY,
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({
      result: eligibleResult as never,
      chatJson: chatJson as never,
    });
    expect({
      status: run.status,
      validationErrors: run.validationErrors,
      chatCalls: chatJson.mock.calls.length,
      http,
    }).toEqual(expect.objectContaining({
      status: "SUCCESS",
      chatCalls: 1,
      http: 1,
    }));
    expect(run.placesOrders).toBe(false);

    http = 0;
    chatJson.mockClear();
    const denied = await runMifAiMarketReasoning({
      result: {
        ...eligibleResult,
        dataQualityStatus: "BLOCKED",
        approvedForAiReasoning: false,
        phase2Quality: { status: "BLOCKED", approvedForAiReasoning: false },
      } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(denied.status).toBe("BLOCKED_BY_DATA_QUALITY");

    const invalid = validateAndGroundMifAiReasoningOutput(
      JSON.stringify({ status: "SUCCESS", placesOrders: true }),
      ctx as MifAiReasoningContext,
    );
    expect(invalid.ok).toBe(false);
  });

  it("MIF genuine pipeline→engine: producer regime identity in HTTP; denied zero; invalid rejected", async () => {
    // Genuine pipeline output + producer regime evidence. Full OD critical-evidence set
    // overflows the MIF context critical budget (Phase 29 admission budget) — eligible
    // path uses producer MARKET_REGIME refs + genuine detection candidate only.
    // Does not replace analysisStatus/dataQualityStatus/timeframeSnapshots.
    const candles = upSeries(60);
    const asOf = new Date((T0 + 70 * STEP) * 1000).toISOString();
    const pipeline = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: [],
          candles,
          freshness: "HISTORICAL",
          source: "HFM_MT5",
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
        }],
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true },
    );

    const snap = pipeline.timeframeSnapshots.find((s) => s.timeframe === "H1");
    expect(snap).toBeTruthy();
    expect(snap!.regimeStatus).toBeTruthy();
    expect(snap!.regimeStructure).toBeTruthy();
    expect(snap!.regimeDirection).toBeTruthy();
    expect(snap!.regimeVolatility).toBeTruthy();
    expect(["OK", "OK_EMPTY_CANDIDATES", "PARTIAL_DEGRADED", "INSUFFICIENT_EVIDENCE"]).toContain(
      pipeline.analysisStatus,
    );
    expect(["VALID", "WARNING"]).toContain(pipeline.dataQualityStatus);

    const regimeRefs = (pipeline.evidenceRefs ?? []).filter((e) => e.family === "MARKET_REGIME");
    expect(regimeRefs.length).toBeGreaterThan(0);
    const assessmentId = String(regimeRefs[0]!.sourceAssessmentId ?? "");
    expect(assessmentId.startsWith("mif-regime:")).toBe(true);
    const structure = String(snap!.regimeStructure);
    const direction = String(snap!.regimeDirection);
    const volatility = String(snap!.regimeVolatility ?? "");
    const genuineCandidate = (pipeline.detection?.candidates ?? [])[0];
    expect(genuineCandidate).toBeTruthy();
    expect(genuineCandidate!.candidateId).not.toBe("cand.regime.fixture");

    const eligibleResult = {
      ...pipeline,
      providerId: "HFM_MT5" as const,
      // Producer quality/admission preserved — do not overwrite to COMPLETED/VALID.
      evidenceRefs: regimeRefs,
      detection: {
        ...pipeline.detection,
        candidates: [genuineCandidate!],
      },
      candidateCount: 1,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true as const,
    };

    const ctx = buildMifAiReasoningContext({ result: eligibleResult as never });
    expect(isContextBlocked(ctx)).toBe(false);
    expect(isContextInsufficient(ctx)).toBe(false);
    const snapCtx = ctx.timeframeSnapshots.find((s) => s.timeframe === "H1") ?? ctx.timeframeSnapshots[0];
    expect(snapCtx?.regimeStructure).toBe(structure);
    expect(snapCtx?.regimeDirection).toBe(direction);
    expect(snapCtx?.regimeVolatility).toBe(volatility);

    const eid = ctx.availableEvidenceIds.find((id) => id.includes("regime"))
      ?? ctx.availableEvidenceIds[0]!;
    const levels = ctx.structuredLevels;
    const priceStatus = levels.hasAnyFinite ? "AVAILABLE_FROM_SOURCE" : "LEVELS_NOT_PROVIDED";
    const priceNotes = levels.hasAnyFinite
      ? [
          `entryPrice=${levels.entryPrice}`,
          `targetPrice=${levels.targetPrice}`,
          `invalidationPrice=${levels.invalidationPrice}`,
        ]
      : ["No structured execution prices"];
    const payload = {
      marketOverview: "HFM_MT5 XAUUSD analytical overview from genuine pipeline regime context.",
      higherTimeframeAnalysis: "Higher timeframe context is not independently asserted.",
      intermediateTimeframeAnalysis: "Intermediate regime reference is engine-derived.",
      lowerTimeframeAnalysis: "Lower timeframe confirmation is not separately supplied.",
      marketStructureAnalysis: "Structure is only what the supplied evidence states.",
      marketRegimeAnalysis: `Regime structure=${structure} direction=${direction} assessmentId=${assessmentId}.`,
      liquidityAnalysis: "Liquidity notes are not invented.",
      momentumAnalysis: "Momentum is not invented.",
      displacementAnalysis: "Displacement is not claimed beyond supplied notes.",
      patternAnalysis: "No additional pattern is claimed.",
      opportunityAnalysis: "Opportunity remains analytical and non-executable.",
      rankingInterpretation:
        "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
      probabilityInterpretation: "Probability unavailable (null); null is not zero.",
      evidenceSummary: "Evidence summarized from producer regime refs.",
      bullishScenario: {
        side: "BULLISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "Bullish path stays conditional on the supplied evidence.",
        supportingEvidenceRefs: [eid],
        contradictingEvidenceRefs: [],
        missingEvidence: levels.hasAnyFinite ? [] : ["levels"],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Opposite structure"],
        claimKinds: ["ENGINE_DERIVED"],
        priceContextStatus: priceStatus,
        priceContextNotes: priceNotes,
      },
      bearishScenario: {
        side: "BEARISH",
        status: "DEVELOPING",
        summary: "Bearish path is also considered.",
        supportingEvidenceRefs: [],
        contradictingEvidenceRefs: [eid],
        missingEvidence: [],
        confirmationConditions: ["CLOSED confirmation"],
        invalidationConditions: ["Reclaim holds"],
        claimKinds: ["HYPOTHESIS"],
        priceContextStatus: priceStatus,
        priceContextNotes: priceNotes,
      },
      scenarioComparison: "Neither side is an execution instruction.",
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Opposite structure"],
      missingInformation: levels.hasAnyFinite ? [] : ["Structured levels are not provided"],
      contradictions: [],
      reasoningConclusion: "Analytical only.",
      reasoningLimitations: ["doesNotClaimRestingOrders", ...(snap!.regimeLimitations ?? []).slice(0, 2)],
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
        expect(body).toContain(structure);
        expect(body).toContain(direction);
        expect(body).toContain(assessmentId);
        if (volatility && volatility !== "UNKNOWN") expect(body).toContain(volatility);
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
      expect(input.user).toContain(structure);
      expect(input.user).toContain(assessmentId);
      expect(input.user).toContain(direction);
      return openAiChatJson({
        apiKey: DUMMY_KEY,
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({
      result: eligibleResult as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);
    expect(run.status).toBe("SUCCESS");
    expect(run.placesOrders).toBe(false);

    http = 0;
    chatJson.mockClear();
    const denied = await runMifAiMarketReasoning({
      result: {
        ...eligibleResult,
        dataQualityStatus: "BLOCKED",
      } as never,
      chatJson: chatJson as never,
    });
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
    expect(denied.status).toBe("BLOCKED_BY_DATA_QUALITY");

    const invalid = validateAndGroundMifAiReasoningOutput(
      JSON.stringify({ status: "SUCCESS", placesOrders: true }),
      ctx as MifAiReasoningContext,
    );
    expect(invalid.ok).toBe(false);
  });
});