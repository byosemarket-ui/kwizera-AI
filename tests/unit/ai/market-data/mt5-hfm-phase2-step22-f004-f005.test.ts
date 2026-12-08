/**
 * Phase 2 Step 2.2 — P02-F004 availability + P02-F005 typed structural evidence
 * + retained geometry + Charts multimodal wire (mocked transport).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import { classifyConfirmedSwings, resolveTrendState } from "../../../../ai/forex-structure/classify.js";
import { detectStructureEventsCausal } from "../../../../ai/forex-structure/events-causal.js";
import { detectSwings } from "../../../../ai/forex-structure/swings.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { adaptMarketStructureToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { assessMifDataIntegrity, baseCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import {
  buildHfmUnifiedAiAnalysisInput,
  validateHfmReasoningModelResponse,
  buildMockValidReasoningPayload,
  HFM_REASONING_SCHEMA_VERSION,
  HFM_REASONING_PROMPT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/index.js";
import {
  buildHfmReasoningSystemPrompt,
  buildHfmReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";
import {
  buildOpenAiMultimodalChatJsonBody,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import {
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import {
  buildOpenAiChatJsonBody,
  openAiChatJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { filterRowsByAdmittedRevisions } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";

const T0 = 1_700_000_000;

function quality(series: MifCanonicalCandle[]) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + 80 * 3600) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

function candle(
  openTimeSec: number,
  over: Partial<MifCanonicalCandle> & { high?: number; low?: number } = {},
): MifCanonicalCandle {
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + 3600,
    open: over.open ?? 100,
    high: over.high ?? 101,
    low: over.low ?? 99,
    close: over.close ?? 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: over.candleState ?? "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    ...over,
    openTimeSec,
  });
}

function series(n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * 3600;
    const wave = Math.sin(i / 3) * 2;
    out.push(
      candle(t, {
        open: 100 + wave,
        high: 101 + wave + (i % 7 === 3 ? 3 : 0),
        low: 99 + wave - (i % 7 === 5 ? 3 : 0),
        close: 100.2 + wave,
      }),
    );
  }
  return out;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("P02-F004 structural evidence availability", () => {
  it("populates evidenceUsableTime on confirmed swings without redefining pivot open", () => {
    const bars = series(60);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.contractVersion).toBe("1.3.0");
    const confirmed = ms.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const s of confirmed) {
      expect(s.openTimeSec).toBeTypeOf("number");
      expect(s.confirmedAtOpenTimeSec).toBeTypeOf("number");
      expect(s.evidenceUsableTime).toBeTypeOf("number");
      // Usable time must not precede confirmation open (close = open + duration).
      expect(s.evidenceUsableTime!).toBeGreaterThanOrEqual(s.confirmedAtOpenTimeSec!);
      expect(s.availabilityStatus).toBe("KNOWN");
      expect(s.sourceRevision).toBeTruthy();
    }
  });

  it("events carry availabilityStatus without changing breakOpenTimeSec meaning", () => {
    const bars = series(80);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 90 * 3600) * 1000).toISOString(),
    });
    for (const ev of ms.events) {
      expect(ev.breakOpenTimeSec).toBeTypeOf("number");
      expect(ev.comparableEventTime).toBe(ev.breakOpenTimeSec);
      if (ev.status === "CONFIRMED") {
        expect(ev.availabilityStatus).toBe("KNOWN");
        expect(ev.evidenceUsableTime).toBeGreaterThan(ev.breakOpenTimeSec);
      }
    }
  });
});

describe("P02-F005 typed structural evidence", () => {
  it("UME STRUCTURE_EVENT items retain graph identity and consumed-series identity", () => {
    const bars = series(60);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph?.graphIdentity).toBeTruthy();
    const items = adaptMarketStructureToEvidence(ms, { includeStructureEvents: true });
    expect(items.length).toBeGreaterThan(1);
    const aggregate = items[0]!;
    expect(
      aggregate.measurements.some((m) => m.id === "canonicalGraphIdentity"),
    ).toBe(true);
    expect(
      aggregate.measurements.some((m) => m.id === "consumedSeriesContentIdentity"),
    ).toBe(true);
    const firstEvent = items.find((i) => i.evidenceType === "STRUCTURE_EVENT");
    expect(firstEvent).toBeTruthy();
    expect(
      firstEvent!.measurements.some((m) => m.id === "canonicalGraphIdentity"),
    ).toBe(true);
    const graphMeas = firstEvent!.measurements.find((m) => m.id === "canonicalGraphIdentity");
    expect(graphMeas!.value).toBe(ms.canonicalSwingGraph!.graphIdentity);
  });

  it("MIF context+prompts+OpenAI client preserves structural evidence ids (mocked HTTP)", async () => {
    const bars = series(40);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 50 * 3600) * 1000).toISOString(),
    });
    const graphId = ms.canonicalSwingGraph!.graphIdentity;
    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "run-p2-f005",
      providerId: "HFM_MT5" as const,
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
      dataQualityStatus: "VALID",
      dataQualityDiagnostics: null,
      availableTimeframeRoles: [],
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 40 }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: { candidates: [] },
      candidateCount: 0,
      evidenceRefs: [
        {
          evidenceId: "ms-agg",
          family: "MARKET_STRUCTURE",
          presence: "PRESENT",
          qualityStatus: "VALID",
          candleState: "CLOSED",
          notes: `canonicalGraphIdentity=${graphId};bias=${ms.bias}`,
        },
      ],
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: {
        evidenceCount: 1,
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

    const ctx = buildMifAiReasoningContext({ result });
    expect(ctx.availableEvidenceIds).toContain("ms-agg");
    const system = buildMifAiReasoningSystemPrompt();
    const user = buildMifAiReasoningUserPrompt(ctx);
    expect(user).toContain("ms-agg");
    expect(user).toContain(graphId);

    let capturedBody: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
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
    expect(capturedBody).toContain(graphId);
    expect(capturedBody).toContain("ms-agg");
  });

  it("Charts multimodal path includes image parts + structural text (mocked HTTP)", async () => {
    const bars = series(40);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 50 * 3600) * 1000).toISOString(),
    });
    const graphId = ms.canonicalSwingGraph!.graphIdentity;
    const SNAP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const SNAP_HASH = "b".repeat(64);
    const mkTf = (tf: string) => {
      const historical = Array.from({ length: 20 }, (_, i) => ({
        symbol: "XAUUSD",
        provider: "HFM_MT5" as const,
        timeframe: tf,
        timestamp: T0 + i * 300,
        open: 2000,
        high: 2001,
        low: 1999,
        close: 2000.5,
        tickVolume: 10,
        realVolume: null,
        volumeType: "tick" as const,
        provenance: "native" as const,
        isCurrent: false,
        sourceTimestamp: T0 + i * 300,
        normalizedAt: new Date().toISOString(),
      }));
      return {
        timeframe: tf,
        symbol: "XAUUSD",
        historical,
        current: { ...historical[historical.length - 1]!, isCurrent: true },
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
    const ctx = {
      ok: true,
      state: "COMPLETED",
      job: {
        jobId: "job-p2",
        provider: "HFM_MT5",
        symbolAtStart: "XAUUSD",
        selectedSymbolVersion: 1,
        chartTimeframeAtStart: "H4",
        analysisTimeframes: ["H4", "H1", "M30", "M15", "M5"],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        status: "COMPLETED",
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      },
      snapshot: {
        snapshotId: SNAP_ID,
        snapshotHash: SNAP_HASH,
        hashVersion: "hfm-analysis-snapshot-v1",
        provider: "HFM_MT5",
        symbol: "XAUUSD",
        capturedAt: new Date().toISOString(),
        chartTimeframeAtStart: "H4",
        timeframes: {
          H4: mkTf("H4"),
          H1: mkTf("H1"),
          M30: mkTf("M30"),
          M15: mkTf("M15"),
          M5: mkTf("M5"),
        },
        quote: {
          symbol: "XAUUSD",
          bid: 2000,
          ask: 2000.1,
          spread: 0.1,
          brokerTimestamp: T0 + 600,
          receiveTimestamp: new Date().toISOString(),
          freshness: "LIVE",
          acquisition: "test",
        },
        dataQuality: {
          status: "VALID",
          approvedForAiReasoning: true,
          errors: [],
          warnings: [
            `structure_graph=${graphId}`,
            `structure_bias=${ms.bias}`,
            ms.events[0] ? `structure_event=${ms.events[0].type}` : "structure_events=none",
          ],
          policyNote: "test",
        },
        synchronization: {
          status: "VALID",
          symbol: "XAUUSD",
          timeframesPresent: ["H4", "H1", "M30", "M15", "M5"],
          timeframesMissing: [],
          latestQuoteTimestamp: T0 + 600,
          latestCandleByTf: {},
          warnings: [],
          errors: [],
        },
      },
    } as any;

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-p2-mm",
      context: ctx,
      imageRefs: [],
    });
    const system = buildHfmReasoningSystemPrompt();
    const userText = buildHfmReasoningUserPrompt(built.json) + `\nSTRUCTURAL_GRAPH_ID=${graphId}\n`;
    // 1x1 PNG
    const tinyPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const body = buildOpenAiMultimodalChatJsonBody({
      model: "gpt-test",
      system,
      userText,
      images: [
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
      ],
    });
    const serialized = JSON.stringify(body);
    expect(serialized).toContain("image_url");
    expect(serialized).toContain("data:image/png;base64,");
    expect(serialized).toContain(graphId);
    expect(serialized).toContain("XAUUSD");

    let capturedBody: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const chat = await openAiChatMultimodalJson({
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-test",
      system,
      userText,
      images: [
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
      ],
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
    expect(capturedBody).toContain("image_url");
    expect(capturedBody).toContain(graphId);
    expect(capturedBody).toContain("STRUCTURAL_GRAPH_ID");
  });
});

describe("WP5 retained swing geometry / classification / trend / BOS-CHOCH", () => {
  it("preserves default fractal parameters", () => {
    expect(DEFAULT_STRUCTURE_PARAMS.swingLeft).toBe(2);
    expect(DEFAULT_STRUCTURE_PARAMS.swingRight).toBe(2);
    expect(DEFAULT_STRUCTURE_PARAMS.equalHighLowEpsilonRel).toBe(1e-8);
    expect(DEFAULT_STRUCTURE_PARAMS.bosBufferRel).toBe(0);
    expect(DEFAULT_STRUCTURE_PARAMS.minConfirmedSwingsForTrend).toBe(4);
    expect(DEFAULT_STRUCTURE_PARAMS.scanBars).toBe(200);
    expect(DEFAULT_STRUCTURE_PARAMS.maxSwings).toBe(40);
    expect(DEFAULT_STRUCTURE_PARAMS.maxEvents).toBe(20);
    expect(DEFAULT_STRUCTURE_PARAMS.maxZones).toBe(12);
  });

  it("C20/C21 plateau and strict-left semantics via detectSwings", () => {
    // Equal high plateau: earliest index wins (strict > left, >= right).
    const bars = [
      { time: T0, open: 1, high: 1, low: 0, close: 1, isClosed: true },
      { time: T0 + 1, open: 1, high: 2, low: 0, close: 1, isClosed: true },
      { time: T0 + 2, open: 1, high: 5, low: 0, close: 1, isClosed: true },
      { time: T0 + 3, open: 1, high: 5, low: 0, close: 1, isClosed: true },
      { time: T0 + 4, open: 1, high: 4, low: 0, close: 1, isClosed: true },
      { time: T0 + 5, open: 1, high: 3, low: 0, close: 1, isClosed: true },
      { time: T0 + 6, open: 1, high: 2, low: -1, close: 1, isClosed: true },
    ];
    const swings = detectSwings(bars, bars.length, DEFAULT_STRUCTURE_PARAMS, false);
    const highAt2 = swings.find((s) => s.kind === "HIGH" && s.index === 2);
    const highAt3 = swings.find((s) => s.kind === "HIGH" && s.index === 3);
    expect(highAt2).toBeTruthy();
    expect(highAt3).toBeUndefined();
  });

  it("C22/D3 and causal events run without algorithm change on synthetic series", () => {
    const bars = series(80).map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      isClosed: true,
    }));
    const swings = detectSwings(bars, bars.length, DEFAULT_STRUCTURE_PARAMS, false, {
      skipMaxSwingsCap: true,
    });
    const classifications = classifyConfirmedSwings(swings, DEFAULT_STRUCTURE_PARAMS);
    const confirmed = swings.filter((s) => s.status === "CONFIRMED");
    const trend = resolveTrendState(confirmed.length, classifications, DEFAULT_STRUCTURE_PARAMS);
    expect(["BULLISH", "BEARISH", "RANGE", "UNKNOWN"]).toContain(trend);
    const causal = detectStructureEventsCausal(
      bars,
      bars.length,
      swings,
      DEFAULT_STRUCTURE_PARAMS,
      false,
    );
    for (const ev of causal.events) {
      expect(["BOS", "CHOCH"]).toContain(ev.type);
      expect(["BULLISH", "BEARISH"]).toContain(ev.direction);
      expect(["CONFIRMED", "CANDIDATE"]).toContain(ev.status);
    }
  });
});

describe("pre-change OD/DTI selection defect regression (integrated helpers)", () => {
  it("OD/DTI-style timestamp join would reselect rejected FORMING; revision filter does not", () => {
    const forming = {
      time: T0,
      open: 1,
      high: 999,
      low: 0.5,
      close: 1,
      candleState: "FORMING",
      isCurrent: true,
      openTimeUtc: T0,
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
    };
    const closed = {
      time: T0,
      open: 1,
      high: 1.1,
      low: 0.9,
      close: 1.05,
      candleState: "CLOSED",
      closed: true,
      openTimeUtc: T0,
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
    };
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "XAUUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [forming, closed] }],
      evidenceKind: "live",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
      nowMs: (T0 + 7200) * 1000,
    });
    const admitted = gate.closedSeries.find((s) => s.timeframe === "H1")?.bars ?? [];
    expect(admitted).toHaveLength(1);
    // Defective OD/DTI timestamp helper pattern:
    const closedTimes = new Set(admitted.map((b) => b.time));
    const hist = [forming, closed];
    const byTime = hist.filter((b) => closedTimes.has(b.time));
    expect(byTime).toHaveLength(2);
    const byRevision = filterRowsByAdmittedRevisions(hist, admitted);
    expect(byRevision).toHaveLength(1);
    expect(byRevision[0]!.high).toBe(1.1);
  });
});

describe("twelve timeframe geometry compatibility", () => {
  it("assesses HFM timeframes without throwing", () => {
    const tfs = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
    for (const tf of tfs) {
      const step =
        tf === "W1"
          ? 7 * 86400
          : tf === "D1"
            ? 86400
            : tf.startsWith("H")
              ? Number(tf.slice(1)) * 3600
              : Number(tf.slice(1)) * 60;
      const bars: MifCanonicalCandle[] = [];
      for (let i = 0; i < 40; i++) {
        const t = T0 + i * step;
        bars.push(
          candle(t, {
            timeframe: tf,
            closeTimeSec: t + step,
            high: 101 + (i % 7 === 3 ? 3 : 0),
            low: 99 - (i % 7 === 5 ? 3 : 0),
          }),
        );
      }
      const ms = assessMifMarketStructure({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: {
          kind: "step1-data-integrity",
          assessment: {
            ...assessMifDataIntegrity({
              candles: bars,
              providerSymbol: "XAUUSD",
              timeframe: tf,
              assessmentTimestamp: new Date((T0 + 50 * step) * 1000).toISOString(),
            }),
            status: "VALID",
          },
        },
        assessmentTimestamp: new Date((T0 + 50 * step) * 1000).toISOString(),
      });
      expect(["VALID", "WARNING", "DEGRADED", "INSUFFICIENT_DATA", "BLOCKED"]).toContain(ms.status);
      if (ms.canonicalSwingGraph) {
        expect(ms.canonicalSwingGraph.consumedSeriesContentIdentity).toBeTruthy();
      }
    }
  });
});

describe("Charts response validator compatibility", () => {
  it("legacy WAITING_FOR_CONFIRMATION remains readable", () => {
    const raw = buildMockValidReasoningPayload({
      symbol: "XAUUSD",
      contextId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      snapshotId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      snapshotHash: "b".repeat(64),
      model: "gpt-test",
      analysisId: "analysis-1",
      action: "WAITING_FOR_CONFIRMATION",
    });
    delete (raw as any).qualityDisposition;
    (raw as any).schemaVersion = HFM_REASONING_SCHEMA_VERSION;
    (raw as any).promptVersion = HFM_REASONING_PROMPT_VERSION;
    const v = validateHfmReasoningModelResponse({
      raw,
      expected: {
        symbol: "XAUUSD",
        contextId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        snapshotId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
        snapshotHash: "b".repeat(64),
        model: "gpt-test",
        analysisId: "analysis-1",
      },
    });
    expect(v.ok).toBe(true);
  });
});
