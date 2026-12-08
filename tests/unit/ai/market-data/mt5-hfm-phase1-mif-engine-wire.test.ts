/**
 * Phase 1 Step 1.2 — production-equivalent MIF engine + prompt builders + OpenAI client
 * with mocked external transport only (no paid requests).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import {
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import {
  buildOpenAiChatJsonBody,
  openAiChatJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";

function eligibleResult() {
  return {
    contractId: "kwizera.mif.production-integration.v1",
    contractVersion: "1",
    engineId: "mif-prod",
    engineVersion: "1",
    requestId: "run-wire-1",
    providerId: "HFM_MT5" as const,
    providerSymbol: "XAUUSD",
    requestedTimeframes: ["H1"],
    resolvedTimeframes: ["H1"],
    primaryTimeframe: "H1",
    marketDataTimestamp: new Date().toISOString(),
    candleTimestampSec: 1_700_000_000,
    candleLifecycle: "closed",
    dataFreshness: "LIVE",
    processingTimestamp: new Date().toISOString(),
    analysisStatus: "COMPLETED",
    dataQualityStatus: "VALID",
    dataQualityDiagnostics: null,
    availableTimeframeRoles: [],
    timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 64 }],
    mtfStatus: null,
    mtfRelation: null,
    eligibility: [],
    detection: {
      candidates: [
        {
          candidateId: "cand-1",
          strategyId: "s1",
          direction: "BUY",
          status: "ACTIVE",
          notes: ["structure_ok"],
        },
      ],
    },
    candidateCount: 1,
    evidenceRefs: [
      {
        evidenceId: "e1",
        family: "MARKET_STRUCTURE",
        presence: "PRESENT",
        qualityStatus: "VALID",
        candleState: "CLOSED",
        notes: "ok",
      },
      {
        evidenceId: "e-blocked",
        family: "MOMENTUM",
        presence: "PRESENT",
        qualityStatus: "BLOCKED",
        candleState: "CLOSED",
        notes: "critical_blocker_missing_required_assessment",
      },
    ],
    warnings: ["critical_blocker_missing_required_assessment"],
    errors: [],
    failureCodes: [],
    contextSummary: {
      evidenceCount: 2,
      assessmentTimestamp: new Date().toISOString(),
      hasRegime: false,
      hasMtf: false,
      hasFibonacci: false,
      hasChartPatterns: false,
      hasHarmonic: false,
      hasUnified: false,
      hasMarketStructure: true,
      hasSupportResistance: false,
      hasLiquidityReference: false,
      hasMomentum: false,
      hasPriceDisplacement: false,
    },
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalIntegrationOnly: true,
    notExecutable: true,
  } as any;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("MIF engine + provider serialization (P01-F007/F008)", () => {
  it("serializes real prompts through OpenAI client with mocked transport", async () => {
    const result = eligibleResult();
    const ctx = buildMifAiReasoningContext({ result });
    expect(ctx.providerId).toBe("HFM_MT5");
    expect(ctx.contextIdentity.length).toBeGreaterThan(16);

    const system = buildMifAiReasoningSystemPrompt();
    const user = buildMifAiReasoningUserPrompt(ctx);
    const body = buildOpenAiChatJsonBody({
      model: "gpt-test",
      system,
      user,
    });
    const serialized = JSON.stringify(body);
    expect(serialized).toContain("XAUUSD");
    expect(serialized).toContain("HFM_MT5");
    expect(serialized).toMatch(/critical_blocker|BLOCKED|e-blocked/i);

    let captured: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    status: "SUCCESS",
                    summary: "test",
                    directionalBias: "NEUTRAL",
                    confidence: 0,
                    citedEvidenceIds: ["e1"],
                    citedCandidateIds: ["cand-1"],
                    limitations: ["analytical_only"],
                    placesOrders: false,
                    mutatesBroker: false,
                    acceptsForExecution: false,
                    isWinProbability: false,
                    executionReadiness: false,
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 11, completion_tokens: 7 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const chat = await openAiChatJson({
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-test",
      system,
      user,
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
    expect(captured).toBeTruthy();
    expect(captured!).toContain("XAUUSD");
    expect(captured!).toMatch(/critical_blocker|BLOCKED|e-blocked/i);
  });

  it("engine injects chatJson and preserves critical quality context", async () => {
    const result = eligibleResult();
    const preview = buildMifAiReasoningContext({ result });
    const eid = preview.availableEvidenceIds[0] ?? "e1";
    const grounded = {
      marketOverview: "HFM_MT5 XAUUSD analytical overview from context.",
      higherTimeframeAnalysis: "Higher TF regime from snapshots.",
      intermediateTimeframeAnalysis: "Intermediate structure noted.",
      lowerTimeframeAnalysis: "Lower TF development noted.",
      marketStructureAnalysis: "Structure derived from engines.",
      marketRegimeAnalysis: "Regime from context summaries.",
      liquidityAnalysis: "Liquidity refs only as candle-derived.",
      momentumAnalysis: "Momentum from engine notes.",
      displacementAnalysis: "Displacement CLOSED vs FORMING respected.",
      patternAnalysis: "Patterns only if present in evidence.",
      opportunityAnalysis: "Candidates listed in context.",
      rankingInterpretation:
        "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
      probabilityInterpretation: "Probability unavailable (null); null is not zero.",
      evidenceSummary: "Evidence summarized from supplied refs.",
      bullishScenario: {
        side: "BULLISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "Bullish path needs confirmation.",
        supportingEvidenceRefs: [eid],
        contradictingEvidenceRefs: [],
        missingEvidence: ["levels"],
        confirmationConditions: ["CLOSED bullish confirmation"],
        invalidationConditions: ["Bearish structure break"],
        claimKinds: ["ENGINE_DERIVED", "AI_INTERPRETATION"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: ["No inventing prices"],
      },
      bearishScenario: {
        side: "BEARISH",
        status: "DEVELOPING",
        summary: "Bearish path also considered.",
        supportingEvidenceRefs: [],
        contradictingEvidenceRefs: [eid],
        missingEvidence: [],
        confirmationConditions: ["CLOSED bearish confirmation"],
        invalidationConditions: ["Bullish reclaim"],
        claimKinds: ["HYPOTHESIS"],
        priceContextStatus: "LEVELS_NOT_PROVIDED",
        priceContextNotes: [],
      },
      scenarioComparison: "Neither forced; waiting for confirmation.",
      confirmationConditions: ["CLOSED confirmation"],
      invalidationConditions: ["Opposite structure break"],
      missingInformation: ["Exact levels not provided"],
      contradictions: ["Possible MTF conflict preserved"],
      reasoningConclusion: "Analytical only; no execution.",
      reasoningLimitations: ["AI interpretation bounded by context"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [eid],
    };

    const chatJson = vi.fn(async (input: { system: string; user: string }) => {
      expect(input.user).toContain("XAUUSD");
      expect(input.user).toMatch(/critical_blocker|BLOCKED|e-blocked/i);
      return {
        ok: true,
        code: undefined,
        model: "fixture-model",
        latencyMs: 1,
        data: grounded,
        error: null,
        requestId: "req-1",
        attempts: 1,
        retryable: false,
        usage: { prompt_tokens: 1, completion_tokens: 1 },
        rawText: JSON.stringify(grounded),
      };
    });

    const run = await runMifAiMarketReasoning({
      result,
      chatJson: chatJson as any,
    });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(run.contextIdentity.length).toBeGreaterThan(16);
    expect(run.doesNotApproveAiReasoning).toBe(true);
    expect(run.placesOrders).toBe(false);
    expect(["SUCCESS", "PARTIAL_RESULT"]).toContain(run.status);
  });
});
