/**
 * Phase 5 Step 5.2 — mocked HTTP / AI surface wiring (no live OpenAI).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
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
import { buildHfmUnifiedAiAnalysisInput } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";
import {
  buildHfmReasoningSystemPrompt,
  buildHfmReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";
import {
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { resetOpenAiInferenceGateForTests } from "../../../../ai/forex-ai/snapshot-openai/concurrency.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const DUMMY_KEY = "sk-test-dummy-not-paid";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  resetOpenAiInferenceGateForTests();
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

  it("typedRegimeEvidence reaches Charts multimodal fetch body (intercepted)", async () => {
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

  it("MIF engine wire: genuine regime identity in intercepted HTTP; denied admission zero requests", async () => {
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
});