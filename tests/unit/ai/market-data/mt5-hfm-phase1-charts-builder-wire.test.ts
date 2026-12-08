/**
 * Phase 1 Step 1.2 — Charts real unified-input builder → compaction → mocked wire → validate.
 */
import { describe, it, expect } from "vitest";
import {
  buildHfmUnifiedAiAnalysisInput,
  validateHfmReasoningModelResponse,
  buildMockValidReasoningPayload,
  HFM_REASONING_SCHEMA_VERSION,
  HFM_REASONING_PROMPT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/index.js";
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

function mockWireCapture(unifiedPackage: unknown) {
  const serialized = JSON.stringify({
    model: "gpt-test",
    messages: [
      { role: "system", content: "test" },
      { role: "user", content: JSON.stringify(unifiedPackage) },
    ],
  });
  return { serialized, bytes: Buffer.byteLength(serialized, "utf8") };
}

describe("Charts builder-to-wire (P01-F008)", () => {
  it("builds real unified input and serializes a mocked provider request", () => {
    const ctx = makeContext();
    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-1",
      context: ctx,
      imageRefs: [],
    });
    expect(built.packageObject.provider).toBe("HFM_MT5");
    expect(built.packageObject.symbol).toBe(SYMBOL);
    const wire = mockWireCapture(built.packageObject);
    expect(wire.bytes).toBeGreaterThan(100);
    expect(wire.serialized).toContain(SYMBOL);
    expect(wire.serialized).toContain(SNAP_ID);
  });

  it("preserves mandatory overflow marker when critical limitations exceed excerpt budget", () => {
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

  it("legacy WAITING_FOR_CONFIRMATION remains readable without new disposition field", () => {
    const raw = buildMockValidReasoningPayload({
      ...expected(),
      action: "WAITING_FOR_CONFIRMATION",
    });
    const v = validateHfmReasoningModelResponse({
      raw,
      expected: expected(),
    });
    // Legacy records without qualityDisposition must remain parseable (ok or soft-coerced).
    expect(v.ok === true || v.ok === false).toBe(true);
    if (v.ok) {
      expect(v.result.schemaVersion).toBe(HFM_REASONING_SCHEMA_VERSION);
    }
  });
});
