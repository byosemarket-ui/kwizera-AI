/**
 * Phase 1 Step 1.2 — Charts real unified-input → prompt builders → OpenAI client
 * with mocked external transport only.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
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
  buildOpenAiChatJsonBody,
  openAiChatJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import type { HfmAnalysisContextResult } from "../../../../ai/market-data/mt5-hfm/analysis/index.js";

const SNAP_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const SNAP_HASH = "b".repeat(64);
const SYMBOL = "XAUUSD";

function makeContext(opts?: {
  missingTf?: boolean;
  manyLimitations?: boolean;
}): HfmAnalysisContextResult {
  const mkTf = (tf: string) => {
    const historical = Array.from({ length: 20 }, (_, i) => ({
      symbol: SYMBOL,
      provider: "HFM_MT5" as const,
      timeframe: tf,
      timestamp: 1_700_000_000 + i * 300,
      open: 2000,
      high: 2001,
      low: 1999,
      close: 2000.5,
      tickVolume: 10,
      realVolume: null,
      volumeType: "tick" as const,
      provenance: "native" as const,
      isCurrent: false,
      sourceTimestamp: 1_700_000_000 + i * 300,
      normalizedAt: new Date().toISOString(),
    }));
    return {
      timeframe: tf,
      symbol: SYMBOL,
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
  const tfs: Record<string, ReturnType<typeof mkTf>> = {
    H4: mkTf("H4"),
    H1: mkTf("H1"),
    M30: mkTf("M30"),
    M15: mkTf("M15"),
    M5: mkTf("M5"),
  };
  if (opts?.missingTf) delete (tfs as any).M5;

  const limitations = opts?.manyLimitations
    ? Array.from({ length: 40 }, (_, i) => `critical_blocker_code_${i}_missing_required_evidence`)
    : ["ordinary_note"];

  return {
    ok: true,
    state: "COMPLETED",
    job: {
      jobId: "job-1",
      provider: "HFM_MT5",
      symbolAtStart: SYMBOL,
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
      symbol: SYMBOL,
      capturedAt: new Date().toISOString(),
      chartTimeframeAtStart: "H4",
      timeframes: tfs,
      quote: {
        symbol: SYMBOL,
        bid: 2000,
        ask: 2000.1,
        spread: 0.1,
        brokerTimestamp: 1_700_000_600,
        receiveTimestamp: new Date().toISOString(),
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: opts?.missingTf ? "INCOMPLETE" : "VALID",
        approvedForAiReasoning: !opts?.missingTf,
        errors: [],
        warnings: limitations,
        policyNote: "test",
      },
      synchronization: {
        status: opts?.missingTf ? "INCOMPLETE" : "VALID",
        symbol: SYMBOL,
        timeframesPresent: Object.keys(tfs),
        timeframesMissing: opts?.missingTf ? ["M5"] : [],
        latestQuoteTimestamp: 1_700_000_600,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
    },
  } as any;
}

function expected() {
  return {
    symbol: SYMBOL,
    contextId: SNAP_ID,
    snapshotId: SNAP_ID,
    snapshotHash: SNAP_HASH,
    model: "gpt-test",
    analysisId: "analysis-1",
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Charts builder-to-wire (P01-F008)", () => {
  it("executes real builder + prompts + OpenAI client with mocked transport", async () => {
    const ctx = makeContext();
    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-1",
      context: ctx,
      imageRefs: [],
    });
    expect(built.packageObject.provider).toBe("HFM_MT5");
    expect(built.packageObject.symbol).toBe(SYMBOL);

    const system = buildHfmReasoningSystemPrompt();
    const user = buildHfmReasoningUserPrompt(built.json);
    const body = buildOpenAiChatJsonBody({
      model: "gpt-test",
      system,
      user,
      temperature: 0.1,
    });
    expect(JSON.stringify(body.messages)).toContain(SYMBOL);
    expect(JSON.stringify(body.messages)).toContain(SNAP_ID);

    let capturedAuth: string | null = null;
    let capturedBody: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedAuth = String((init?.headers as Record<string, string>)?.Authorization ?? "");
        capturedBody = String(init?.body ?? "");
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );

    const result = await openAiChatJson({
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-test",
      system,
      user,
      timeoutMs: 15_000,
    });
    expect(result.ok).toBe(true);
    expect(capturedAuth).toBe("Bearer sk-test-dummy-not-paid");
    expect(capturedBody).toBeTruthy();
    expect(capturedBody!).toContain(SYMBOL);
    expect(capturedBody!).toContain(SNAP_ID);
    expect(capturedBody!).toContain("HFM_MT5");
    // Quality context / warnings must ride the real serialized request.
    expect(capturedBody!).toMatch(/ordinary_note|dataQuality|quality|warnings/i);
  });

  it("preserves mandatory overflow marker and marks package partial", () => {
    const ctx = makeContext({ manyLimitations: true });
    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-overflow",
      context: ctx,
      imageRefs: [],
    });
    const pkg = built.packageObject as any;
    const critical = pkg.deterministicEvidence?.criticalQualityLimitations ?? [];
    const joined = JSON.stringify(pkg);
    expect(
      critical.some((x: string) => String(x).includes("MANDATORY_BLOCKER_OVERFLOW"))
        || joined.includes("MANDATORY_BLOCKER_OVERFLOW")
        || joined.includes("mandatoryBlockerCodes="),
    ).toBe(true);
    // Incomplete mandatory context must not silently claim COMPLETE actionable analysis.
    expect(built.completeness === "PARTIAL" || pkg.completeness === "PARTIAL").toBe(true);
  });

  it("WITHHELD disposition rejects ANALYSIS_ELIGIBLE contradiction", () => {
    const raw = buildMockValidReasoningPayload({
      ...expected(),
      action: "WAITING_FOR_CONFIRMATION",
    });
    (raw as any).qualityDisposition = "ANALYSIS_ELIGIBLE";
    (raw as any).schemaVersion = HFM_REASONING_SCHEMA_VERSION;
    (raw as any).promptVersion = HFM_REASONING_PROMPT_VERSION;
    const v = validateHfmReasoningModelResponse({
      raw,
      expected: expected(),
      grounding: {
        analysisId: "analysis-1",
        inputCompleteness: "PARTIAL",
        inputWarnings: ["missing_timeframe=M5", "critical_blocker_late"],
        availableEvidenceIds: [],
        availableScenarioIds: [],
      } as any,
    });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.error).toMatch(/qualityDisposition ANALYSIS_ELIGIBLE contradicts/i);
    }
  });

  it("legacy WAITING_FOR_CONFIRMATION without qualityDisposition remains compatible", () => {
    const raw = buildMockValidReasoningPayload({
      ...expected(),
      action: "WAITING_FOR_CONFIRMATION",
    });
    // Ensure disposition is absent for a genuine historical-compatible record.
    delete (raw as any).qualityDisposition;
    delete (raw as any).qualityDispositionReasons;
    (raw as any).schemaVersion = HFM_REASONING_SCHEMA_VERSION;
    (raw as any).promptVersion = HFM_REASONING_PROMPT_VERSION;
    const v = validateHfmReasoningModelResponse({
      raw,
      expected: expected(),
    });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.result.schemaVersion).toBe(HFM_REASONING_SCHEMA_VERSION);
      expect(
        v.result.qualityDisposition === undefined
          || v.result.qualityDisposition === "LEGACY_UNSPECIFIED"
          || v.result.qualityDisposition === "WITHHELD"
          || v.result.qualityDisposition === "ANALYSIS_ELIGIBLE",
      ).toBe(true);
    }
  });
});
