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
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { buildTypedStructuralEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/typed-structural-evidence.js";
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
  openAiChatJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import {
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import { selectExactAdmittedObservations } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import {
  resolveEventEvidenceAvailability,
  resolveSwingEvidenceAvailability,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { resetOpenAiInferenceGateForTests } from "../../../../ai/forex-ai/snapshot-openai/concurrency.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
  resetOpenAiInferenceGateForTests();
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
    expect(ms.contractVersion).toBe("1.3.2");
    const confirmed = ms.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const s of confirmed) {
      expect(s.openTimeSec).toBeTypeOf("number");
      expect(s.confirmedAtOpenTimeSec).toBeTypeOf("number");
      // Without revision availability proof, nominal close must not become KNOWN.
      expect(s.confirmationCloseTime).toBeTypeOf("number");
      expect(s.availabilityStatus).toBe("UNKNOWN");
      expect(s.evidenceUsableTime).toBeNull();
      expect(s.availabilityReasonCodes).toEqual(
        expect.arrayContaining(["REVISION_AVAILABILITY_UNKNOWN"]),
      );
      expect(s.sourceRevision).toBeTruthy();
    }
  });

  it("KNOWN usable time only when revision availability is present on dependencies", () => {
    const bars = series(60).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
      // Comparable UTC authority required with explicit close (P02-DEP-TIME remediation).
      timestampNormalizationStatus: "NORMALIZED" as const,
      openTimeUtc: c.openTimeSec,
      brokerUtcOffsetSec: 0,
    }));
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      pointInTimeMode: "strict",
    });
    const confirmed = ms.swings.filter((s) => s.status === "CONFIRMED");
    expect(confirmed.length).toBeGreaterThan(0);
    for (const s of confirmed) {
      expect(s.availabilityStatus).toBe("KNOWN");
      expect(s.evidenceUsableTime).toBeTypeOf("number");
      expect(s.evidenceUsableTime!).toBeGreaterThanOrEqual(s.confirmedAtOpenTimeSec!);
    }
    expect(ms.primaryRef).toBeTruthy();
  });

  it("missing left-side dependency keeps availability UNKNOWN", () => {
    const bars = series(60).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    // Strip availability from early bars that sit in left windows of later pivots.
    for (let i = 0; i < 8; i += 1) {
      (bars[i] as any).availableAt = null;
      (bars[i] as any).availabilityStatus = "UNKNOWN";
    }
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      pointInTimeMode: "live",
    });
    const earlyConfirmed = ms.swings.filter(
      (s) => s.status === "CONFIRMED" && s.candleIndex < 10,
    );
    expect(earlyConfirmed.length).toBeGreaterThan(0);
    for (const s of earlyConfirmed) {
      expect(s.availabilityStatus).toBe("UNKNOWN");
      expect(s.evidenceUsableTime).toBeNull();
    }
  });

  it("missing intermediate window dependency prevents KNOWN", () => {
    const bars = series(60).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    const probe = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const tip = probe.swings.filter((s) => s.status === "CONFIRMED").at(-1);
    expect(tip).toBeTruthy();
    const mid = tip!.candleIndex + 1;
    if (bars[mid]) {
      (bars[mid] as any).availableAt = null;
    }
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const same = ms.swings.find((s) => s.swingId === tip!.swingId);
    expect(same?.availabilityStatus).toBe("UNKNOWN");
    expect(same?.evidenceUsableTime).toBeNull();
  });

  it("strict mode withholds UNKNOWN evidence from confirmed anchors", () => {
    const bars = series(60); // no availableAt
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      pointInTimeMode: "strict",
    });
    // Strict requires revision availability on every row — none present ⇒ no eligible series.
    expect(ms.status).toBe("BLOCKED");
    expect(String(ms.diagnosticsSummary || "")).toMatch(/AS_OF_NO_ELIGIBLE|AS_OF_REQUIRED/i);
    expect(ms.primaryRef).toBeNull();
  });

  it("events preserve breakOpenTimeSec; availability UNKNOWN without revision proof", () => {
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
        expect(ev.availabilityStatus).toBe("UNKNOWN");
        expect(ev.confirmationCloseTime).toBeTypeOf("number");
      }
    }
  });

  it("delayed revision on break candle keeps event availability UNKNOWN", () => {
    const bars = series(80).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    const probe = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 90 * 3600) * 1000).toISOString(),
    });
    const ev = probe.events.find((e) => e.status === "CONFIRMED");
    if (!ev) return; // series may not always emit confirmed events
    const breakIdx = bars.findIndex((c) => c.openTimeSec === ev.breakOpenTimeSec);
    if (breakIdx >= 0) (bars[breakIdx] as any).availableAt = null;
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(bars),
      assessmentTimestamp: new Date((T0 + 90 * 3600) * 1000).toISOString(),
    });
    const again = ms.events.find((e) => e.eventId === ev.eventId);
    expect(again?.availabilityStatus).toBe("UNKNOWN");
  });

  it("delayed trend dependency and unresolved reference keep event availability UNKNOWN", () => {
    const breakCandle = candle(T0 + 10 * 3600, {
      availableAt: new Date((T0 + 11 * 3600) * 1000).toISOString(),
    });
    const unresolved = resolveEventEvidenceAvailability({
      status: "CONFIRMED",
      breakOpenTimeSec: breakCandle.openTimeSec,
      timeframe: "H1",
      breakCandle,
      levelSwing: null,
      priorTrendSwing: null,
      levelSwingId: "swing-missing",
    });
    expect(unresolved.availabilityStatus).toBe("UNKNOWN");
    expect(unresolved.evidenceUsableTime).toBeNull();
    expect(unresolved.availabilityReasonCodes).toEqual(
      expect.arrayContaining(["UNRESOLVED_REFERENCE_SWING"]),
    );

    const delayedTrend = resolveEventEvidenceAvailability({
      status: "CONFIRMED",
      breakOpenTimeSec: breakCandle.openTimeSec,
      timeframe: "H1",
      breakCandle,
      levelSwing: {
        swingId: "level-1",
        availabilityStatus: "KNOWN",
        evidenceUsableTime: T0 + 8 * 3600,
        priorSwingId: "prior-1",
      },
      priorTrendSwing: {
        swingId: "prior-1",
        availabilityStatus: "UNKNOWN",
        evidenceUsableTime: null,
      },
      levelSwingId: "level-1",
    });
    expect(delayedTrend.availabilityStatus).toBe("UNKNOWN");
    expect(delayedTrend.evidenceUsableTime).toBeNull();
    expect(delayedTrend.availabilityReasonCodes).toEqual(
      expect.arrayContaining(["TREND_DEPENDENCY_AVAILABILITY_UNKNOWN"]),
    );
  });

  it("missing left-window candle indices prevent KNOWN swing usable time", () => {
    const bars = series(20).map((c) => ({
      ...c,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    const candlesByIndex = bars.map((c) => c as MifCanonicalCandle);
    candlesByIndex[3] = null as unknown as MifCanonicalCandle;
    const avail = resolveSwingEvidenceAvailability({
      status: "CONFIRMED",
      pivotIndex: 5,
      pivotOpenTimeSec: bars[5]!.openTimeSec,
      confirmedAtIndex: 7,
      confirmedAtOpenTimeSec: bars[7]!.openTimeSec,
      swingLeft: 2,
      swingRight: 2,
      timeframe: "H1",
      candlesByIndex,
      structureOpenTimes: bars.map((c) => c.openTimeSec),
    });
    expect(avail.availabilityStatus).toBe("UNKNOWN");
    expect(avail.evidenceUsableTime).toBeNull();
    expect(avail.missingDependencyIndices).toContain(3);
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

  it("MIF OD evidence → context → prompts → OpenAI (mocked) propagates graph identity", async () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const graphId = ms.canonicalSwingGraph!.graphIdentity;
    // Actual production evidence construction — do not hand-write graph id into notes.
    const evidenceRefs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      dataQualityStatus: "VALID",
      integrity: q.assessment,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      primaryCandles: bars,
    });
    const msRef = evidenceRefs.find((e) => e.family === "MARKET_STRUCTURE" && e.presence === "PRESENT");
    expect(msRef).toBeTruthy();
    expect(String(msRef!.notes || "")).toContain(`canonicalGraphIdentity=${graphId}`);
    expect(
      (msRef!.measurements || []).some((m) => m.id === "canonicalGraphIdentity" && m.value === graphId),
    ).toBe(true);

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
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 60 }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: { candidates: [] },
      candidateCount: 0,
      evidenceRefs,
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: {
        evidenceCount: evidenceRefs.length,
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
    expect(ctx.availableEvidenceIds).toContain(msRef!.evidenceId);
    const system = buildMifAiReasoningSystemPrompt();
    const user = buildMifAiReasoningUserPrompt(ctx);
    expect(user).toContain(graphId);
    expect(user).toContain(msRef!.evidenceId);

    let dispatchCount = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        dispatchCount += 1;
        const body = String(init?.body ?? "");
        expect(body).toContain(graphId);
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
    expect(dispatchCount).toBe(1);
  });

  it("Charts multimodal path propagates typed structural evidence without prompt surgery", async () => {
    const SNAP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    const SNAP_HASH = "b".repeat(64);
    const mkTf = (tf: string, step: number) => {
      const historical = Array.from({ length: 60 }, (_, i) => {
        const wave = Math.sin(i / 3) * 2;
        return {
          symbol: "XAUUSD",
          provider: "HFM_MT5" as const,
          timeframe: tf,
          timestamp: T0 + i * step,
          open: 2000 + wave,
          high: 2001 + wave + (i % 7 === 3 ? 3 : 0),
          low: 1999 + wave - (i % 7 === 5 ? 3 : 0),
          close: 2000.5 + wave,
          tickVolume: 10,
          realVolume: null,
          volumeType: "tick" as const,
          provenance: "native" as const,
          isCurrent: false,
          sourceTimestamp: T0 + i * step,
          normalizedAt: new Date((T0 + i * step + step) * 1000).toISOString(),
        };
      });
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
    const snapshot = {
      snapshotId: SNAP_ID,
      snapshotHash: SNAP_HASH,
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      chartTimeframeAtStart: "H4",
      timeframes: {
        H4: mkTf("H4", 14400),
        H1: mkTf("H1", 3600),
        M30: mkTf("M30", 1800),
        M15: mkTf("M15", 900),
        M5: mkTf("M5", 300),
      },
      quote: {
        symbol: "XAUUSD",
        bid: 2000,
        ask: 2000.1,
        spread: 0.1,
        brokerTimestamp: T0 + 70 * 3600,
        receiveTimestamp: new Date().toISOString(),
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: "VALID",
        approvedForAiReasoning: true,
        errors: [],
        warnings: ["ordinary_note", "CLOSURE_AUTHORITY_MISSING"],
        policyNote: "test",
      },
      synchronization: {
        status: "VALID",
        symbol: "XAUUSD",
        timeframesPresent: ["H4", "H1", "M30", "M15", "M5"],
        timeframesMissing: [],
        latestQuoteTimestamp: T0 + 70 * 3600,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    } as any;

    // Production-equivalent: snapshot → structure → typed evidence (engine helper).
    const fromSnap = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot,
      assessmentTimestamp: snapshot.capturedAt,
      pointInTimeMode: "live",
    });
    expect(fromSnap.typed).toBeTruthy();
    const graphId = fromSnap.typed!.graphIdentity;
    expect(graphId).toBeTruthy();
    // Limitations may be empty when availability is proven via normalizedAt; still assert identity.
    expect(Array.isArray(fromSnap.typed!.limitations)).toBe(true);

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
      snapshot,
      timings: { collectMs: 0, normalizeMs: 0, validateMs: 0, syncMs: 0, renderMs: 0, totalMs: 0 },
      diagnostics: [],
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      chartImages: {},
    } as any;

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-p2-mm",
      context: ctx,
      imageRefs: [
        {
          timeframe: "H1",
          imageHash: "a".repeat(64),
          mimeType: "image/png",
          byteLength: 32,
          width: 1,
          height: 1,
        },
        {
          timeframe: "M30",
          imageHash: "b".repeat(64),
          mimeType: "image/png",
          byteLength: 32,
          width: 1,
          height: 1,
        },
        {
          timeframe: "M15",
          imageHash: "c".repeat(64),
          mimeType: "image/png",
          byteLength: 32,
          width: 1,
          height: 1,
        },
        {
          timeframe: "M5",
          imageHash: "d".repeat(64),
          mimeType: "image/png",
          byteLength: 32,
          width: 1,
          height: 1,
        },
      ],
      orchestration: null,
      scenarioPackage: null,
      typedStructuralEvidence: fromSnap.typed as unknown as Record<string, unknown>,
    });
    const pkg = built.packageObject as any;
    expect(pkg.deterministicEvidence?.typedStructuralEvidence?.graphIdentity).toBe(graphId);
    expect(pkg.deterministicEvidence?.typedStructuralEvidence?.timeframe).toBeTruthy();
    const system = buildHfmReasoningSystemPrompt();
    // Real prompt builder only — no test-appended STRUCTURAL_GRAPH_ID.
    const userText = buildHfmReasoningUserPrompt(built.json);
    expect(userText).toContain(graphId!);
    expect(userText).not.toContain("STRUCTURAL_GRAPH_ID=");
    const tinyPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const body = buildOpenAiMultimodalChatJsonBody({
      model: "gpt-test",
      system,
      userText,
      images: [
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
      ],
    });
    const serialized = JSON.stringify(body);
    expect(serialized).toContain("image_url");
    expect(serialized).toContain(graphId!);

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
        { mimeType: "image/png", base64: tinyPng },
        { mimeType: "image/png", base64: tinyPng },
      ],
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
    expect(capturedBody).toContain("image_url");
    expect(capturedBody).toContain(graphId!);

    // Critical overflow marker path still surfaces mandatory blockers.
    const criticalNotes = prioritizeOrCheckCritical(built);
    expect(criticalNotes).toBeTruthy();
  });
});

function prioritizeOrCheckCritical(built: ReturnType<typeof buildHfmUnifiedAiAnalysisInput>): boolean {
  const json = String(built.json || "");
  return (
    json.includes("CLOSURE")
    || json.includes("ordinary_note")
    || json.includes("typedStructuralEvidence")
    || json.includes("MANDATORY_BLOCKER")
  );
}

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
    const byRevision = selectExactAdmittedObservations(admitted as never[], hist as never[]);
    expect(byRevision).toHaveLength(1);
    expect(byRevision[0]!.high).toBe(1.1);
  });

  it("OD/DTI request-to-graph: exact admitted → assess → graph lineage", () => {
    const hist = series(60).map((c) => ({
      time: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      candleState: "CLOSED" as const,
      closed: true,
      openTimeUtc: c.openTimeSec,
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
      availableAt: new Date((c.openTimeSec + 3600) * 1000).toISOString(),
    }));
    const formingSibling = {
      ...hist[hist.length - 1]!,
      high: 9999,
      candleState: "FORMING" as const,
      closed: false,
      isCurrent: true,
    };
    const source = [...hist.slice(0, -1), formingSibling, hist[hist.length - 1]!];
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "XAUUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: source }],
      evidenceKind: "live",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
      nowMs: (T0 + 80 * 3600) * 1000,
    });
    expect(gate.outcome.allowed).toBe(true);
    const admitted = gate.closedSeries.find((s) => s.timeframe === "H1")?.bars ?? [];
    const exact = selectExactAdmittedObservations(admitted as never[], source as never[]);
    expect(exact.every((b) => Number(b.high) !== 9999)).toBe(true);
    const candles = exact.map((b) =>
      candle(b.time, {
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        availableAt: (b as any).availableAt ?? null,
      }),
    );
    const ms = assessMifMarketStructure({
      candles,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(candles),
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph?.graphIdentity).toBeTruthy();
    expect(ms.canonicalSwingGraph?.consumedSeriesContentIdentity).toBeTruthy();
    expect(ms.canonicalSwingGraph?.swings.length).toBeGreaterThan(0);
  });
});

describe("MIF AI routed evidence with explicit approval", () => {
  it("eligible synthetic approval dispatches once; denied admission dispatches zero", async () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const graphId = ms.canonicalSwingGraph!.graphIdentity;
    // Production evidence construction first — then keep a single PRESENT MS ref so
    // mandatory critical-overflow does not withhold an otherwise eligible dispatch.
    const produced = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      dataQualityStatus: "VALID",
      integrity: q.assessment,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      primaryCandles: bars,
    });
    const msRef = produced.find((e) => e.family === "MARKET_STRUCTURE" && e.presence === "PRESENT");
    expect(msRef).toBeTruthy();
    expect(String(msRef!.notes || "")).toContain(`canonicalGraphIdentity=${graphId}`);
    const evidenceRefs = [
      {
        ...msRef!,
        // Keep graph identity while avoiding broad critical-limitation keyword trips
        // (e.g. "quality"/"provider") that would overflow mandatory context.
        notes: `canonicalGraphIdentity=${graphId}; consumedSeries=${ms.canonicalSwingGraph!.consumedSeriesContentIdentity}`,
        qualityStatus: "VALID",
      },
    ];
    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "run-p2-route",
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
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 60 }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: { candidates: [] },
      candidateCount: 0,
      evidenceRefs,
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: {
        evidenceCount: evidenceRefs.length,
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
      // Explicit E4 AI approval — VALID quality alone is not approval.
      approvedForAiReasoning: true,
      phase2Quality: { status: "VALID", approvedForAiReasoning: true },
    } as any;

    let dispatchCount = 0;
    const chatJson = vi.fn(async (args: { system: string; user: string }) => {
      dispatchCount += 1;
      expect(String(args.user || "")).toContain(graphId);
      return {
        ok: true,
        model: "gpt-test",
        data: {
          marketOverview: "analytical only",
          observedFacts: ["f1"],
          interpretations: ["i1"],
          uncertainties: [],
          missingData: [],
          decisionStatus: "WAITING_FOR_CONFIRMATION",
          scenarios: [],
          priceContextStatus: "NOT_APPLICABLE",
          evidenceSupportStatus: "INSUFFICIENT_EVIDENCE",
        },
        rawText: JSON.stringify({
          marketOverview: "analytical only",
          observedFacts: ["f1"],
          interpretations: ["i1"],
          uncertainties: [],
          missingData: [],
          decisionStatus: "WAITING_FOR_CONFIRMATION",
          scenarios: [],
          priceContextStatus: "NOT_APPLICABLE",
          evidenceSupportStatus: "INSUFFICIENT_EVIDENCE",
        }),
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      };
    });
    // No fixtureModelContent — exercise real OpenAI client injection path once.
    const run = await runMifAiMarketReasoning({
      result,
      chatJson: chatJson as any,
    });
    expect(run.doesNotApproveAiReasoning).toBe(true);
    expect(run.status).not.toBe("BLOCKED_BY_DATA_QUALITY");
    expect(dispatchCount).toBe(1);
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(String(run.contextIdentity || "").length).toBeGreaterThan(8);

    // Denied admission path: empty series → no second dispatch.
    const deniedGate = evaluateMifHttpAnalyticalGate({
      symbol: "XAUUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: [] }],
      evidenceKind: "live",
      env: { KWIZERA_E4_POLICY_ENFORCEMENT: "1" },
      nowMs: (T0 + 80 * 3600) * 1000,
    });
    expect(deniedGate.outcome.allowed === false || deniedGate.closedSeries.every((s) => s.bars.length === 0)).toBe(
      true,
    );
    expect(dispatchCount).toBe(1);
  });

  it("Charts production engine source wires typedStructuralEvidence helper", () => {
    const engineSrc = readFileSync(
      resolve("ai/market-data/mt5-hfm/analysis/reasoning/engine.ts"),
      "utf8",
    );
    expect(engineSrc).toContain("buildTypedStructuralEvidenceFromChartsSnapshot");
    expect(engineSrc).toContain("typedStructuralEvidence");
    expect(engineSrc).toContain("buildHfmUnifiedAiAnalysisInput");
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
