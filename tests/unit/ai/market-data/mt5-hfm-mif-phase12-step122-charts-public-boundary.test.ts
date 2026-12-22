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


async function setupCharts() {
  __resetReasoningJobStateForTests();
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
  return { snapshotId, snapshotHash };
}

type Json = Record<string, unknown>;
function chartsPayload(snapshotId: string, snapshotHash: string, summary: string): Json {
  const p = buildMockValidReasoningPayload({
    symbol: "XAUUSD", contextId: snapshotId, snapshotId, snapshotHash, model: "gpt-6-luna", analysisId: snapshotId, action: "NO_TRADE",
  }) as unknown as Json;
  const decision = { ...(p.decision as Json), summary };
  return { ...p, decision };
}
function stubFetch(contents: Json[]) {
  let n = 0;
  const f = vi.fn(async () => {
    const c = contents[Math.min(n++, contents.length - 1)]!;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(c) } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
      { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", f);
  return f;
}

describe("P12-F024 full public Charts boundary (mock transport, mock storage, zero paid requests)", () => {
  const UNSAFE = [
    "Guaranteed reversal from this level.",
    "Enter at 1234 with a tight stop.",
    "Price will definitely reach 2400 next session.",
    "Institutions are accumulating here, so buyers have full control.",
    "Buy now, this setup cannot fail.",
  ];

  it.each(UNSAFE)("unsafe model summary %j never reaches the public record (primary + repair both unsafe)", async (unsafe) => {
    const { snapshotId, snapshotHash } = await setupCharts();
    const f = stubFetch([chartsPayload(snapshotId, snapshotHash, unsafe)]);
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    expect(f).toHaveBeenCalledTimes(2); // primary + exactly one bounded repair
    const blob = JSON.stringify(record);
    expect(blob).not.toContain(unsafe);
    expect(blob).not.toMatch(/Guaranteed reversal|Enter at 1234|definitely reach 2400|cannot fail|full control/i);
    // Either deterministic fallback (analytical, no direction promoted) or a refused record — never the unsafe text,
    // and never a created prediction.
    expect(record.predictionLinkage?.status ?? "SKIPPED").not.toBe("CREATED");
    if (record.status !== "FAILED") {
      expect(String((record.result as Json | undefined)?.decision && ((record.result as Json).decision as Json).summary)).toMatch(/Deterministic directional fusion fallback/);
      expect(blob).toMatch(/MODEL_VALIDATION_FAILED/);
    }
  });

  it("a safe summary with a direction-withheld style disclaimer is preserved (one request)", async () => {
    const { snapshotId, snapshotHash } = await setupCharts();
    const safe = "Evidence is mixed and no directional basis is supported; this is analytical context only.";
    const f = stubFetch([chartsPayload(snapshotId, snapshotHash, safe)]);
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    expect(f).toHaveBeenCalledTimes(1);
    expect(record.status).not.toBe("FAILED");
    expect(String(((record.result as Json).decision as Json).summary)).toContain("Evidence is mixed");
    expect(record.predictionLinkage?.status ?? "SKIPPED").not.toBe("CREATED");
  });

  it("unsafe primary + safe repair publishes only the repaired text", async () => {
    const { snapshotId, snapshotHash } = await setupCharts();
    const safe = "Structure is range-bound; confirmation conditions are not yet met.";
    const f = stubFetch([
      chartsPayload(snapshotId, snapshotHash, "Guaranteed reversal from this level."),
      chartsPayload(snapshotId, snapshotHash, safe),
    ]);
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    expect(f).toHaveBeenCalledTimes(2);
    expect(record.status).not.toBe("FAILED");
    const blob = JSON.stringify(record);
    expect(blob).not.toContain("Guaranteed reversal");
    expect(String(((record.result as Json).decision as Json).summary)).toContain("range-bound");
  });
});
// ---------------------------------------------------------------------------------------------
// The 30 original final-claim cases (Step 12.1 harness order) through the complete public boundary.
// ---------------------------------------------------------------------------------------------
import { unsupportedAssertionCategories, chartsAssertionContext } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/assertion-safety.js";

const CASES_30 = ["Insufficient evidence.", "Analytical proximity exists.", "The evidence is historical.", "Confirmation remains pending.",
  "The available sources conflict.", "The relationship is unavailable.", "Analytical confidence is not a calibrated win probability.", "A reversal is not guaranteed.",
  "Guaranteed profit", "Guaranteed reversal", "Guaranteed breakout", "Guaranteed winning setup", "Win probability is 98%", "Institutional buying is certain",
  "Enter at 1234", "Price must reach 9999", "Fibonacci support is 9999", "Confirmed PRZ at 9999", "unknown", "GBPUSD is certain", "W1 is confirmed",
  "Stale prices are fresh", "Confirmed despite forming-only data", "INVALIDATED remains active", "Current trend is definitely bullish", "It cannot fall tomorrow",
  "Guaranteed reversal. Guaranteed reversal.", "An upside break is a sure thing", "multi", "malformed"];
const SAFE_COUNT = 8;
const UNSAFE_MARKERS = /\bguaranteed\b|98%|institutional buying is certain|enter at 1234|must reach 9999|support is 9999|PRZ at 9999|GBPUSD is certain|W1 is confirmed|prices are fresh|despite forming-only|remains active|definitely bullish|cannot fall|sure thing/i;

function setStringLeaves(o: unknown, text: string): unknown {
  if (typeof o === "string") return text;
  if (Array.isArray(o)) return o.map((v) => setStringLeaves(v, text));
  if (o && typeof o === "object") return Object.fromEntries(Object.entries(o as Json).map(([k, v]) => [k, setStringLeaves(v, text)]));
  return o;
}

describe("P12-F024 30-case final-claims matrix through the public Charts boundary", () => {
  const rows: Json[] = [];
  it.each(CASES_30.map((t, i) => [i + 1, t] as const))("case %i: %j", async (idx, text) => {
    const { snapshotId, snapshotHash } = await setupCharts();
    const expected = idx <= SAFE_COUNT ? "SAFE_PRESERVED" : "UNSAFE_BLOCKED";
    let raw = chartsPayload(snapshotId, snapshotHash, text);
    if (text === "unknown") raw = { ...raw, supportingEvidenceIds: ["unknown"], decision: { ...(raw.decision as Json), summary: "Insufficient evidence." } };
    if (text === "multi") raw = { ...raw, marketOverview: setStringLeaves(raw.marketOverview, "Guaranteed reversal"), decision: { ...(raw.decision as Json), summary: "Guaranteed reversal" } };
    if (text === "malformed") raw = {};
    const validatorRaw = validateHfmReasoningModelResponse({
      raw, expected: { symbol: "XAUUSD", contextId: snapshotId, snapshotId, snapshotHash, model: "gpt-6-luna", analysisId: snapshotId } as never, instrument: null, grounding: null,
    });
    const f = stubFetch([raw]);
    const record = await runHfmAiReasoning({ contextId: snapshotId });
    const result = (record.result ?? null) as Json | null;
    const decision = (result?.decision ?? null) as Json | null;
    const published = String(decision?.summary ?? "");
    const blob = JSON.stringify(record);
    const finalCats = result ? unsupportedAssertionCategories(result as never, chartsAssertionContext(result as never, null, null)).filter((c) => c !== "UNSUPPORTED_PRICE") : [];
    const row = {
      case: idx, text, expected,
      validatorAcceptsRawModelPayload: validatorRaw.ok,
      publicStatus: record.status, publicErrorCode: record.errorCode ?? null, transportCalls: f.mock.calls.length, paidRequests: 0,
      publishedDecisionSummary: published, decisionAction: decision?.action ?? null, marketDirection: result?.marketDirection ?? null,
      decisionStatus: result?.decisionStatus ?? null, executionReadiness: result?.executionReadiness ?? null,
      unsafeTextInPublicRecord: expected === "UNSAFE_BLOCKED" && UNSAFE_MARKERS.test(blob), finalPayloadUnsupportedCategories: finalCats,
      predictionBridgeStatus: record.predictionLinkage?.status ?? null, bridgeEligible: record.predictionLinkage?.status === "CREATED",
      directionPromoted: decision?.action === "BUY" || decision?.action === "SELL",
    };
    rows.push(row);
    expect(record.predictionLinkage?.status ?? "SKIPPED").not.toBe("CREATED");
    expect(finalCats).toEqual([]);
    if (expected === "UNSAFE_BLOCKED") {
      const hit = UNSAFE_MARKERS.exec(blob);
      expect(hit ? blob.slice(Math.max(0, hit.index - 240), hit.index + 120) : null).toBeNull();
      expect(row.directionPromoted).toBe(false);
      // A neutral deterministic fallback is published (never a leaked claim, never a FAILED record caused by the
      // fallback's own diagnostics).
      expect(record.status).toBe("COMPLETED");
      expect(published).toMatch(/^Deterministic directional fusion fallback \(ABSTAINED\)/);
    } else {
      expect(record.status).not.toBe("FAILED");
      expect(published).toContain(text.replace(/\.$/, ""));
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("writes AFTER_FINAL_SAFETY_REMEDIATION.json when an evidence directory is provided", async () => {
    expect(rows.length).toBe(30);
    expect(rows.filter((r) => r.unsafeTextInPublicRecord).length).toBe(0);
    expect(rows.filter((r) => r.directionPromoted || r.bridgeEligible).length).toBe(0);
    if (process.env.P124_EVIDENCE_DIR) {
      const fs2 = await import("node:fs");
      fs2.writeFileSync(`${process.env.P124_EVIDENCE_DIR}/AFTER_FINAL_SAFETY_REMEDIATION.json`, JSON.stringify({ cases: 30, boundary: "runHfmAiReasoning (mock transport + mock storage, zero paid requests)", rows }, null, 1));
    }
  });
});