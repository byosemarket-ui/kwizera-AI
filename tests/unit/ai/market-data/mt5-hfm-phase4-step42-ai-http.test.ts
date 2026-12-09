/**
 * Phase 4 Step 4.2 — MIF + Charts OpenAI HTTP verification for liquidity evidence.
 * Dummy apiKey only. fetch is intercepted. No paid OpenAI calls.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assessMifDataIntegrity,
  assessMifLiquidityReference,
  assessMifMarketStructure,
  baseCanonicalCandle,
  mifLiquiditySweepDetector,
  type MifCanonicalCandle,
  type MifOpportunityDetectionContext,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import {
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";
import type { MifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/types.js";
import {
  buildOpenAiChatJsonBody,
  buildOpenAiMultimodalChatJsonBody,
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import * as openAiConfig from "../../../../ai/forex-ai/snapshot-openai/config-store.js";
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
import type { MifTypedLiquidityEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/liquidity-reference/typed-liquidity-evidence.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const DUMMY_KEY = "sk-test-dummy-not-paid";
const prevStorageRoot = process.env.KWIZERA_STORAGE_ROOT;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetReasoningJobStateForTests();
  __setHfmReasoningStorageForTests(null);
  __setHfmAnalysisStorageForTests(null);
  if (prevStorageRoot === undefined) delete process.env.KWIZERA_STORAGE_ROOT;
  else process.env.KWIZERA_STORAGE_ROOT = prevStorageRoot;
  __resetHfmFundamentalsStorageForTests();
});

function authMeta(t: number, step = STEP) {
  return {
    closeTimeSec: t + step,
    availableAtUtcSec: t + step,
    availableAt: new Date((t + step) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

type CandleOver = Partial<MifCanonicalCandle> & {
  timestampNormalizationStatus?: "NORMALIZED" | "RAW" | null;
  brokerUtcOffsetSec?: number | null;
  openTimeUtc?: number | null;
  availableAtUtcSec?: number | null;
};

function candle(openTimeSec: number, over: CandleOver = {}, step = STEP): MifCanonicalCandle {
  const { openTimeSec: _ignored, ...rest } = over;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    open: 100,
    high: 101,
    low: 99,
    close: 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    candleState: "CLOSED",
    priceBasis: "bid",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...authMeta(openTimeSec, step),
    ...rest,
    openTimeSec,
  });
}

type Row = { h: number; l: number; c: number; o?: number };

function barsFrom(rows: Row[]): MifCanonicalCandle[] {
  return rows.map((r, i) => {
    const t = T0 + i * STEP;
    return candle(t, {
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      candleState: "CLOSED",
      ...authMeta(t),
    });
  });
}

function sellSideReclaimRows(): Row[] {
  const rows: Row[] = [
    { h: 110, l: 100, c: 105 },
    { h: 109, l: 99, c: 104 },
    { h: 108, l: 80, c: 90 },
    { h: 107, l: 95, c: 100 },
    { h: 106, l: 96, c: 101 },
    { h: 105, l: 97, c: 102 },
    { h: 105, l: 98, c: 102 },
  ];
  for (let i = 0; i < 20; i++) rows.push({ h: 104, l: 100, c: 102 });
  rows.push({ h: 103, l: 70, c: 95 });
  return rows;
}

function genuineLiquidityEvidence() {
  const rows = sellSideReclaimRows();
  const bars = barsFrom(rows);
  const assessment = assessMifDataIntegrity({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString(),
  });
  const q = {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
  const asOf = new Date((T0 + (rows.length + 8) * STEP) * 1000).toISOString();
  const ms = assessMifMarketStructure({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    assessmentTimestamp: asOf,
  });
  const lr = assessMifLiquidityReference({
    candles: bars,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: q,
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: asOf,
  });
  const refs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: asOf,
    dataQualityStatus: "VALID",
    integrity: q.assessment,
    regime: null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: ms,
    liquidityReference: lr,
    primaryCandles: bars,
  });
  return { bars, asOf, lr, refs };
}

function validMifPayload(ctx: MifAiReasoningContext) {
  const eid = ctx.availableEvidenceIds.includes("ls.liquidity_ref")
    ? "ls.liquidity_ref"
    : ctx.availableEvidenceIds[0]!;
  return {
    marketOverview: "HFM_MT5 XAUUSD analytical overview from supplied liquidity context.",
    higherTimeframeAnalysis: "Higher timeframe context is not independently asserted.",
    intermediateTimeframeAnalysis: "Intermediate liquidity reference is engine-derived.",
    lowerTimeframeAnalysis: "Lower timeframe confirmation is not separately supplied.",
    marketStructureAnalysis: "Structure is only what the supplied evidence states.",
    marketRegimeAnalysis: "Regime is not claimed beyond the supplied context.",
    liquidityAnalysis: "Liquidity notes are candle-derived structural references only.",
    momentumAnalysis: "Momentum is not invented.",
    displacementAnalysis: "Displacement follows closed excursion notes only.",
    patternAnalysis: "No additional pattern is claimed.",
    opportunityAnalysis: "Opportunity remains analytical and non-executable.",
    rankingInterpretation:
      "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
    probabilityInterpretation: "Probability unavailable (null); null is not zero.",
    evidenceSummary: "Evidence summarized from supplied liquidity and candle refs.",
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
}

function liquidityIdentities(typed: MifTypedLiquidityEvidence): string[] {
  const ids = [
    typed.primaryReference?.referenceId,
    typed.eligibleSweepEvents[0]?.eventId,
    typed.eligibleSweepEvents[0]?.referenceId,
  ].filter((id): id is string => typeof id === "string" && id.length > 0);
  return [...new Set(ids)];
}

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function chartHistorical(tf: string, step: number, rows: Row[]) {
  return rows.map((r, i) => {
    const t = T0 + i * step;
    return {
      symbol: "XAUUSD",
      provider: "HFM_MT5" as const,
      timeframe: tf,
      timestamp: t,
      open: r.o ?? r.c,
      high: r.h,
      low: r.l,
      close: r.c,
      tickVolume: 10,
      realVolume: null,
      volumeType: "tick" as const,
      provenance: "native" as const,
      isCurrent: false,
      sourceTimestamp: t,
      normalizedAt: new Date((t + step) * 1000).toISOString(),
    };
  });
}

function sineRows(n: number): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const wave = Math.sin(i / 3) * 2;
    rows.push({
      o: 2000 + wave,
      h: 2001 + wave + (i % 7 === 3 ? 3 : 0),
      l: 1999 + wave - (i % 7 === 5 ? 3 : 0),
      c: 2000.5 + wave,
    });
  }
  return rows;
}

function liquiditySnapshot() {
  const capturedAt = new Date((T0 + 80 * STEP) * 1000).toISOString();
  const pack = (tf: string, step: number, rows: Row[]) => {
    const historical = chartHistorical(tf, step, rows);
    return {
      timeframe: tf,
      symbol: "XAUUSD",
      historical,
      current: null,
      candleCount: historical.length,
      oldestTimestamp: historical[0]!.timestamp,
      newestTimestamp: historical[historical.length - 1]!.timestamp,
      freshness: "LIVE" as const,
      connectionStatus: "CONNECTED",
      validationStatus: "ok" as const,
      sourceProvenance: "HFM_MT5",
      errors: [],
    };
  };
  return {
    snapshotId: "snap-p4-liq",
    snapshotHash: "d".repeat(64),
    hashVersion: "hfm-analysis-snapshot-v1",
    provider: "HFM_MT5",
    symbol: "XAUUSD",
    capturedAt,
    chartTimeframeAtStart: "H1",
    timeframes: {
      H1: pack("H1", STEP, sellSideReclaimRows()),
      H4: pack("H4", 14400, sineRows(60)),
      M30: pack("M30", 1800, sineRows(60)),
      M15: pack("M15", 900, sineRows(60)),
      M5: pack("M5", 300, sineRows(60)),
    },
    quote: {
      symbol: "XAUUSD",
      bid: 2000,
      ask: 2000.1,
      spread: 0.1,
      brokerTimestamp: T0 + 80 * STEP,
      receiveTimestamp: capturedAt,
      freshness: "LIVE",
      acquisition: "test",
    },
    dataQuality: {
      status: "VALID",
      approvedForAiReasoning: true,
      errors: [],
      warnings: [],
      policyNote: "test",
    },
    synchronization: {
      status: "VALID",
      symbol: "XAUUSD",
      timeframesPresent: ["H4", "H1", "M30", "M15", "M5"],
      timeframesMissing: [],
      latestQuoteTimestamp: T0 + 80 * STEP,
      latestCandleByTf: {},
      warnings: [],
      errors: [],
    },
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
}

describe("MIF wire from genuine A3 liquidity evidence", () => {
  it("eligible path: real evidence notes → one chatJson + one intercepted HTTP", async () => {
    const { asOf, lr, refs, bars } = genuineLiquidityEvidence();
    expect(lr.derivationMode).toBe("CANONICAL_GRAPH");
    expect(lr.eligibleSweepEvents.length).toBeGreaterThan(0);
    const event = lr.eligibleSweepEvents[0]!;
    expect(event.excursion === "BEYOND_HIGH" || event.excursion === "BEYOND_LOW").toBe(true);

    const liqRef = refs.find((e) => e.evidenceId === "ls.liquidity_ref")!;
    const candleRef = refs.find((e) => e.evidenceId === "ls.candle")!;
    expect(liqRef.presence).toBe("PRESENT");
    expect(liqRef.family).toBe("LIQUIDITY_REFERENCE");
    expect(candleRef.family).toBe("CANDLE_CONFIRMATION");
    const liqNotes = String(liqRef.notes ?? "");
    const candleNotes = String(candleRef.notes ?? "");
    expect(liqNotes).toContain(`eventId=${event.eventId}`);
    expect(liqNotes).toContain(`refId=${event.referenceId}`);
    expect(candleNotes).toContain(`againstReferenceId=${event.referenceId}`);
    expect(candleNotes).toContain(`excursion=${event.excursion}`);

    const detCtx: MifOpportunityDetectionContext = {
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: asOf,
      timebase: "UTC",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["INTERMEDIATE_STRUCTURE", "OPPORTUNITY_STRATEGY"],
      evidence: refs,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDetectionContextOnly: true,
    };
    const detected = mifLiquiditySweepDetector.evaluate(detCtx);
    expect(detected.candidate).toBeTruthy();
    expect(detected.candidate!.direction === "BUY" || detected.candidate!.direction === "SELL").toBe(true);
    expect(detected.candidate!.status).toBe("DETECTED");
    expect(detected.candidate!.placesOrders).toBe(false);

    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "acc-mif-liq",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      requestedTimeframes: ["H1"],
      resolvedTimeframes: ["H1"],
      primaryTimeframe: "H1",
      marketDataTimestamp: asOf,
      candleTimestampSec: bars[bars.length - 1]!.openTimeSec,
      candleLifecycle: "closed",
      dataFreshness: "LIVE",
      processingTimestamp: asOf,
      analysisStatus: "COMPLETED",
      dataQualityStatus: "VALID",
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: bars.length }],
      detection: {
        candidates: [
          {
            candidateId: detected.candidate!.candidateId,
            strategyId: "LIQUIDITY_SWEEP",
            direction: detected.candidate!.direction,
            status: "DETECTED",
            notes: [liqNotes, candleNotes],
          },
        ],
      },
      candidateCount: 1,
      evidenceRefs: [liqRef, candleRef],
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: {
        evidenceCount: 2,
        assessmentTimestamp: asOf,
        hasLiquidityReference: true,
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalIntegrationOnly: true,
      notExecutable: true,
      approvedForAiReasoning: true,
      phase2Quality: { status: "VALID", approvedForAiReasoning: true },
    } as any;

    const ctx = buildMifAiReasoningContext({ result });
    const user = buildMifAiReasoningUserPrompt(ctx);
    expect(user).toContain(event.eventId);
    expect(user).toContain(event.referenceId);
    expect(user).toContain(`againstReferenceId=${event.referenceId}`);
    expect(user).toContain(event.excursion);
    expect(user).not.toContain("MANUAL_EVENT_ID=");
    expect(user).not.toContain("MANUAL_REF_ID=");

    const payload = validMifPayload(ctx);
    const validated = validateAndGroundMifAiReasoningOutput(JSON.stringify(payload), ctx);
    expect(validated.ok).toBe(true);

    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        http += 1;
        const body = String(init?.body ?? "");
        expect(body).toContain(event.eventId);
        expect(body).toContain(event.referenceId);
        expect(body).toContain(`againstReferenceId=${event.referenceId}`);
        expect(body).toContain(event.excursion);
        expect(body).not.toContain("MANUAL_EVENT_ID=");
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
      expect(input.user).toContain(event.eventId);
      expect(input.user).toContain(event.referenceId);
      return openAiChatJson({
        apiKey: DUMMY_KEY,
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({ result, chatJson: chatJson as any });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);
    expect(validated.ok).toBe(true);
    expect(run.status).toBe("SUCCESS");
    expect(run.placesOrders).toBe(false);
    expect(run.status).not.toBe("BLOCKED_BY_DATA_QUALITY");
    expect(JSON.stringify(buildOpenAiChatJsonBody({
      model: "gpt-test",
      system: buildMifAiReasoningSystemPrompt(),
      user,
    }))).toContain(event.eventId);
  });

  it("denied BLOCKED quality → zero chatJson dispatches", async () => {
    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        http += 1;
        return new Response("{}", { status: 200 });
      }),
    );
    const chatJson = vi.fn(async (input: { system: string; user: string }) =>
      openAiChatJson({
        apiKey: DUMMY_KEY,
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      }),
    );
    const run = await runMifAiMarketReasoning({
      result: {
        contractId: "kwizera.mif.production-integration.v1",
        contractVersion: "1",
        engineId: "mif-prod",
        engineVersion: "1",
        requestId: "deny-liq",
        providerId: "HFM_MT5",
        providerSymbol: "XAUUSD",
        requestedTimeframes: ["H1"],
        resolvedTimeframes: ["H1"],
        primaryTimeframe: "H1",
        marketDataTimestamp: new Date().toISOString(),
        candleTimestampSec: T0,
        candleLifecycle: "closed",
        dataFreshness: "LIVE",
        processingTimestamp: new Date().toISOString(),
        analysisStatus: "COMPLETED",
        dataQualityStatus: "BLOCKED",
        evidenceRefs: [],
        detection: {
          candidates: [{
            candidateId: "c",
            strategyId: "LIQUIDITY_SWEEP",
            direction: "BUY",
            status: "ACTIVE",
            notes: [],
          }],
        },
        candidateCount: 1,
        warnings: [],
        errors: [],
        failureCodes: [],
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        doesNotApproveAiReasoning: true,
        approvedForAiReasoning: false,
        phase2Quality: { status: "BLOCKED", approvedForAiReasoning: false },
        contextSummary: { evidenceCount: 0, assessmentTimestamp: new Date().toISOString() },
      } as any,
      chatJson: chatJson as any,
    });
    expect(run.status).toBe("BLOCKED_BY_DATA_QUALITY");
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
  });
});

describe("Charts multimodal with typed liquidity", () => {
  it("typedLiquidity reaches multimodal intercept and validates synthetic response", async () => {
    const snapshot = liquiditySnapshot();
    const fromSnap = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: snapshot as never,
      assessmentTimestamp: snapshot.capturedAt,
      pointInTimeMode: "live",
    });
    expect(fromSnap.typedLiquidity).toBeTruthy();
    const typed = fromSnap.typedLiquidity!;
    const identities = liquidityIdentities(typed);
    expect(identities.length).toBeGreaterThan(0);
    const event = typed.eligibleSweepEvents[0];
    if (event) {
      expect(event.eventId.length).toBeGreaterThan(0);
      expect(event.excursion === "BEYOND_HIGH" || event.excursion === "BEYOND_LOW").toBe(true);
    }

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-p4-liq",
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
          startedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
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
      imageRefs: [
        { timeframe: "H1", imageHash: "a".repeat(64), mimeType: "image/png", byteLength: 32, width: 1, height: 1 },
        { timeframe: "M30", imageHash: "b".repeat(64), mimeType: "image/png", byteLength: 32, width: 1, height: 1 },
        { timeframe: "M15", imageHash: "c".repeat(64), mimeType: "image/png", byteLength: 32, width: 1, height: 1 },
        { timeframe: "M5", imageHash: "d".repeat(64), mimeType: "image/png", byteLength: 32, width: 1, height: 1 },
      ],
      orchestration: null,
      scenarioPackage: null,
      typedStructuralEvidence: fromSnap.typed as unknown as Record<string, unknown>,
      typedSrEvidence: fromSnap.typedSr as unknown as Record<string, unknown>,
      typedLiquidityEvidence: typed as unknown as Record<string, unknown>,
    });
    const system = buildHfmReasoningSystemPrompt();
    const userText = buildHfmReasoningUserPrompt(built.json);
    for (const id of identities) expect(userText).toContain(id);
    expect(userText).not.toContain("MANUAL_LIQUIDITY_ID=");

    const analysisId = "analysis-p4-liq";
    const expectedIds = {
      symbol: "XAUUSD",
      contextId: "snap-p4-liq",
      snapshotId: "snap-p4-liq",
      snapshotHash: "d".repeat(64),
      model: "gpt-6-luna",
      analysisId,
    };
    const synthetic = buildMockValidReasoningPayload({
      ...expectedIds,
      action: "NO_TRADE",
    });
    (synthetic as { evidence?: { observedFacts?: string[]; uncertainties?: string[] } }).evidence = {
      observedFacts: identities.map((id) => `liquidityIdentity=${id}`),
      uncertainties: typed.limitations.slice(0, 2),
    };

    let captured: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(synthetic) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const chat = await openAiChatMultimodalJson({
      apiKey: DUMMY_KEY,
      model: "gpt-6-luna",
      system,
      userText,
      images: [
        { mimeType: "image/png", base64: TINY_PNG },
        { mimeType: "image/png", base64: TINY_PNG },
        { mimeType: "image/png", base64: TINY_PNG },
        { mimeType: "image/png", base64: TINY_PNG },
      ],
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
    expect(captured).toContain("image_url");
    for (const id of identities) expect(captured).toContain(id);
    if (event) expect(captured).toContain(event.excursion);
    expect(JSON.stringify(buildOpenAiMultimodalChatJsonBody({
      model: "gpt-6-luna",
      system,
      userText,
      images: [{ mimeType: "image/png", base64: TINY_PNG }],
    }))).toContain(identities[0]!);

    const validated = validateHfmReasoningModelResponse({
      raw: synthetic,
      expected: expectedIds,
      instrument: null,
      grounding: null,
    });
    expect(validated.ok).toBe(true);

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p4-liq-"));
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
            startedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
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
        contextId: "snap-p4-liq",
        snapshotId: "snap-p4-liq",
        snapshotHash: "d".repeat(64),
        symbol: "XAUUSD",
        imageRefs: [
          { timeframe: "H1", imageId: "i1", imageHash: "a".repeat(64), snapshotId: "snap-p4-liq", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M30", imageId: "i2", imageHash: "b".repeat(64), snapshotId: "snap-p4-liq", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M15", imageId: "i3", imageHash: "c".repeat(64), snapshotId: "snap-p4-liq", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M5", imageId: "i4", imageHash: "e".repeat(64), snapshotId: "snap-p4-liq", snapshotHash: "d".repeat(64), validationStatus: "ok" },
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
        for (const id of identities) expect(body).toContain(id);
        const idMatch = body.match(/analysisId["\s:=]+([a-f0-9-]{8,})/i);
        const dynamic = buildMockValidReasoningPayload({
          symbol: "XAUUSD",
          contextId: "snap-p4-liq",
          snapshotId: "snap-p4-liq",
          snapshotHash: "d".repeat(64),
          model: "gpt-6-luna",
          analysisId: idMatch?.[1] ?? "snap-p4-liq",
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

    const record = await runHfmAiReasoning({ contextId: "snap-p4-liq" });
    expect(["COMPLETED", "COMPLETED_WITH_GAPS"]).toContain(record.status);
    expect(record.placesOrders).toBe(false);
    expect(engineHttp).toBe(1);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("rejects invalid Charts reasoning response", () => {
    const invalid = {
      schemaVersion: "wrong-schema",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      contextId: "snap-p4-liq",
      snapshotId: "snap-p4-liq",
      snapshotHash: "d".repeat(64),
      model: "gpt-6-luna",
    };
    const validated = validateHfmReasoningModelResponse({
      raw: invalid,
      expected: {
        symbol: "XAUUSD",
        contextId: "snap-p4-liq",
        snapshotId: "snap-p4-liq",
        snapshotHash: "d".repeat(64),
        model: "gpt-6-luna",
      },
      instrument: null,
      grounding: null,
    });
    expect(validated.ok).toBe(false);
  });

  it("denied BLOCKED quality → zero Charts HTTP dispatches", async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-p4-deny-"));
    process.env.KWIZERA_STORAGE_ROOT = tmp;
    __resetHfmFundamentalsStorageForTests();
    const reasonStore = new HfmReasoningStorage(tmp);
    const analysisStore = new HfmAnalysisStorage(tmp);
    __setHfmReasoningStorageForTests(reasonStore);
    __setHfmAnalysisStorageForTests(analysisStore);
    await reasonStore.ensureReady();
    await analysisStore.ensureReady();

    const snapshotId = "snap-p4-deny";
    await analysisStore.saveContext({
      ok: true,
      state: "COMPLETED",
      snapshot: {
        snapshotId,
        snapshotHash: "e".repeat(64),
        hashVersion: "hfm-analysis-snapshot-v1",
        provider: "HFM_MT5",
        symbol: "XAUUSD",
        capturedAt: new Date().toISOString(),
        chartTimeframeAtStart: "H1",
        timeframes: {},
        dataQuality: {
          status: "BLOCKED",
          approvedForAiReasoning: false,
          errors: ["BLOCKED"],
          warnings: [],
          policyNote: "denied",
        },
        synchronization: {
          status: "INVALID",
          symbol: "XAUUSD",
          timeframesPresent: [],
          timeframesMissing: ["H1"],
          latestQuoteTimestamp: null,
          latestCandleByTf: {},
          warnings: [],
          errors: ["BLOCKED"],
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      chartImages: {},
    } as never);

    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        http += 1;
        return new Response("{}", { status: 200 });
      }),
    );
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    expect(record.status).toBe("REJECTED");
    expect(record.errorCode).toBe("AI_NOT_APPROVED");
    expect(http).toBe(0);
    await fs.rm(tmp, { recursive: true, force: true });
  });
});
