/**
 * Phase 3 Step 3.2 final targeted remediation — causal usable-time, exact revision,
 * OD/regime provenance, MIF + Charts provider wire (mocked transport only).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import { buildStructureZones } from "../../../../ai/forex-structure/zones.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { assessMifSupportResistance } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/assess-support-resistance.js";
import { buildTypedSrEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/typed-sr-evidence.js";
import { adaptSupportResistanceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { assessMifDataIntegrity, baseCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import {
  buildMifAiReasoningSystemPrompt,
  buildMifAiReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/prompts.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import {
  buildOpenAiChatJsonBody,
  buildOpenAiMultimodalChatJsonBody,
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../ai/forex-ai/snapshot-openai/openai-client.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import { buildHfmUnifiedAiAnalysisInput } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";
import {
  buildHfmReasoningSystemPrompt,
  buildHfmReasoningUserPrompt,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/prompts.js";

const T0 = 1_700_000_000;

function authMeta(t: number) {
  return {
    closeTimeSec: t + 3600,
    availableAtUtcSec: t + 3600,
    availableAt: new Date((t + 3600) * 1000).toISOString(),
    timebase: "UTC" as const,
    timestampNormalizationStatus: "NORMALIZED" as const,
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function candle(
  openTimeSec: number,
  over: Partial<MifCanonicalCandle> & { high?: number; low?: number } = {},
): MifCanonicalCandle {
  const { openTimeSec: _i, ...rest } = over as Partial<MifCanonicalCandle> & { openTimeSec?: number };
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + 3600,
    open: rest.open ?? 100,
    high: rest.high ?? 101,
    low: rest.low ?? 99,
    close: rest.close ?? 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: rest.candleState ?? "CLOSED",
    priceBasis: "bid",
    timebase: rest.timebase ?? "UTC",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: rest.availableAt ?? new Date((openTimeSec + 3600) * 1000).toISOString(),
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    timestampNormalizationStatus: "NORMALIZED",
    brokerUtcOffsetSec: 0,
    openTimeUtc: openTimeSec,
    ...rest,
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

function quality(bars: MifCanonicalCandle[]) {
  return {
    kind: "step1-data-integrity" as const,
    assessment: {
      ...assessMifDataIntegrity({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        assessmentTimestamp: new Date((T0 + 80 * 3600) * 1000).toISOString(),
      }),
      status: "VALID" as const,
    },
  };
}

describe("P03-F001 usable-time causal lifecycle remediation", () => {
  it("formation-establishing candle contact is not a post-formation reaction", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 16 }, (_, i) => {
      const t = T0 + i * 3600;
      return {
        time: t,
        open: 100,
        high: 100.2,
        low: 99.8,
        close: 100,
        isClosed: true as const,
        ...authMeta(t),
      };
    });
    const swings = [
      {
        id: "a",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 2 * 3600,
        index: 2,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 4,
        confirmedAtTime: T0 + 4 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "a",
      },
      {
        id: "b",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 3 * 3600,
        index: 3,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 5,
        confirmedAtTime: T0 + 5 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "b",
      },
    ];
    const z = buildStructureZones(bars, 16, swings, DEFAULT_STRUCTURE_PARAMS, { mode: "causal" });
    // Bars 6..15 = 10 eligible; formation index 5 excluded even though it intersects.
    expect(z[0]?.rawOverlapCount).toBe(10);
    expect(z[0]?.formationIndex).toBe(5);
  });

  it("valid later support break after usable time records break provenance", () => {
    const usable = T0 + 8 * 3600;
    const bars = Array.from({ length: 20 }, (_, i) => {
      const t = T0 + i * 3600;
      return {
        time: t,
        open: 100,
        high: 101,
        low: 99,
        close: i === 12 ? 98 : 100.5,
        isClosed: true as const,
        ...authMeta(t),
      };
    });
    const swings = [
      {
        id: "a",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 2 * 3600,
        index: 2,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 4,
        confirmedAtTime: T0 + 4 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "a",
      },
      {
        id: "b",
        kind: "LOW" as const,
        price: 100.05,
        time: T0 + 5 * 3600,
        index: 5,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 7,
        confirmedAtTime: T0 + 7 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "b",
      },
    ];
    const z = buildStructureZones(bars, 20, swings, DEFAULT_STRUCTURE_PARAMS, { mode: "causal" });
    expect(z[0]?.status).toBe("BROKEN");
    expect(z[0]?.firstBreakIndex).toBe(12);
    expect(z[0]?.firstBreakOpenTimeSec).toBe(T0 + 12 * 3600);
  });

  it("internal observation gap marks coverage incomplete", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 16 }, (_, i) => {
      const t = T0 + i * 3600;
      return {
        time: t,
        open: 100,
        high: 100.2,
        low: 99.8,
        close: 100,
        isClosed: true as const,
        ...authMeta(t),
        observationGapAfter: i === 10,
      };
    });
    const swings = [
      {
        id: "a",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 2 * 3600,
        index: 2,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 4,
        confirmedAtTime: T0 + 4 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "a",
      },
      {
        id: "b",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 3 * 3600,
        index: 3,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 5,
        confirmedAtTime: T0 + 5 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "b",
      },
    ];
    const z = buildStructureZones(bars, 16, swings, DEFAULT_STRUCTURE_PARAMS, { mode: "causal" });
    expect(z[0]?.lifecycleCoverageComplete).toBe(false);
    expect(z[0]?.status).toBe("UNKNOWN");
  });
});

describe("P02-DEP-TIME authority remediation", () => {
  it("trusted negative offset with openTimeUtc yields AUTHORITATIVE_CLOSE", () => {
    const c = candle(T0, {
      timebase: "BROKER_SERVER" as never,
      timestampNormalizationStatus: "RAW" as never,
      brokerUtcOffsetSec: -3600,
      openTimeUtc: T0 + 3600,
      closeTimeSec: T0 + 3600,
    });
    expect(resolveComparableClose(c, "H1").kind).toBe("AUTHORITATIVE_CLOSE");
  });
});

describe("P03-F003 OD regime provenance remediation", () => {
  it("withheld dedicated S/R + regime fallback retains dedicated withholding", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const withheld = {
      ...sr,
      analyticalPrimaryBoundary: null,
      primaryBoundary: null,
      displayPrimaryBoundary: sr.displayPrimaryBoundary
        ? { ...sr.displayPrimaryBoundary, lifecycle: "BROKEN" as const, analyticalEligible: false }
        : null,
      boundaries: sr.boundaries.map((b) => ({
        ...b,
        lifecycle: "BROKEN" as const,
        analyticalEligible: false,
      })),
    };
    const ume = adaptSupportResistanceToEvidence(withheld as never);
    expect(ume.direction).toBe("NEUTRAL");

    const regime = {
      engineId: "mif-regime",
      assessmentId: "regime-1",
      contractId: "kwizera.mif.regime.v1",
      contractVersion: "1",
      policyVersion: "1",
      inputIdentity: "regime-in",
      status: "VALID",
      structure: "RANGING",
      rangeEvidence: { high: 110, low: 90 },
      breakoutEvidence: { boundary: "range-high" },
    } as never;

    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      dataQualityStatus: "VALID",
      integrity: q.assessment,
      regime,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      supportResistance: withheld as never,
      primaryCandles: bars,
    });
    const srRef = refs.find((e) => e.family === "SUPPORT_RESISTANCE");
    expect(srRef?.presence).toBe("PRESENT");
    expect(srRef?.sourceEngine).toBe("mif-regime");
    expect(String(srRef?.notes || "")).toMatch(/NOT_CANONICAL_A2_ZONE/);
    expect(String(srRef?.notes || "")).toMatch(/DEDICATED_SR/);
  });
});

describe("Actual OD/DTI-equivalent producer path", () => {
  it("admission → MS → A2 → evidence refs expose zone revision and eligibility", () => {
    const bars = series(60);
    const q = quality(bars);
    const asOf = new Date((T0 + 70 * 3600) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    expect(ms.canonicalSwingGraph?.graphIdentity).toBeTruthy();
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: asOf,
    });
    expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    const typed = buildTypedSrEvidence(sr);
    expect(typed.contractVersion).toBe("1.1.0");
    expect(typed.graphIdentity).toBe(ms.canonicalSwingGraph!.graphIdentity);
    expect(typed.inputIdentity).toBe(sr.inputIdentity);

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
      supportResistance: sr,
      primaryCandles: bars,
    });
    const srRef = refs.find((e) => e.family === "SUPPORT_RESISTANCE");
    if (sr.analyticalPrimaryBoundary) {
      expect(srRef?.presence).toBe("PRESENT");
      expect(String(srRef?.notes || "")).toContain(sr.analyticalPrimaryBoundary.boundaryId);
      expect(sr.analyticalPrimaryBoundary.zoneRevisionId).toBeTruthy();
    } else {
      expect(srRef?.presence).toBe("ABSENT");
    }
  });
});

describe("Actual MIF S/R provider wire", () => {
  it("eligible context with S/R evidence → exactly one engine chatJson dispatch", async () => {
    const bars = series(60);
    const q = quality(bars);
    const asOf = new Date((T0 + 70 * 3600) * 1000).toISOString();
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOf,
    });
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: asOf,
    });
    expect(sr.analyticalPrimaryBoundary).toBeTruthy();
    expect(sr.analyticalPrimaryBoundary!.analyticalEligible).toBe(true);
    const zoneRev = sr.analyticalPrimaryBoundary!.zoneRevisionId!;
    const low = sr.analyticalPrimaryBoundary!.low;
    const high = sr.analyticalPrimaryBoundary!.high;
    expect(zoneRev).toBeTruthy();
    expect(zoneRev).not.toBe("zone-missing");
    expect(typeof low).toBe("number");
    expect(typeof high).toBe("number");

    // Genuine production evidence builder — no fabricated zone notes.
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
      supportResistance: sr,
      primaryCandles: bars,
    });
    const srRef = refs.find((e) => e.family === "SUPPORT_RESISTANCE")!;
    expect(srRef.presence).toBe("PRESENT");
    expect(String(srRef.notes || "")).toContain(zoneRev);
    expect(String(srRef.notes || "")).toContain(`low=${low}`);
    expect(String(srRef.notes || "")).toContain(`high=${high}`);
    expect(String(srRef.notes || "")).toContain("analyticalEligible=true");

    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "run-p3-sr-wire",
      providerId: "HFM_MT5" as const,
      providerSymbol: "XAUUSD",
      requestedTimeframes: ["H1"],
      resolvedTimeframes: ["H1"],
      primaryTimeframe: "H1",
      marketDataTimestamp: asOf,
      candleTimestampSec: T0 + 59 * 3600,
      candleLifecycle: "closed",
      dataFreshness: "LIVE",
      processingTimestamp: asOf,
      analysisStatus: "COMPLETED",
      dataQualityStatus: "VALID",
      dataQualityDiagnostics: null,
      availableTimeframeRoles: [],
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 60 }],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: {
        candidates: [
          {
            candidateId: "cand-sr",
            strategyId: "s-sr",
            direction: "BUY",
            status: "ACTIVE",
            // Candidate notes come from genuine builder output, not hand-injected IDs.
            notes: [String(srRef.notes || "")],
          },
        ],
      },
      candidateCount: 1,
      evidenceRefs: [srRef],
      warnings: [],
      errors: [],
      failureCodes: [],
      contextSummary: {
        evidenceCount: 1,
        assessmentTimestamp: asOf,
        hasRegime: false,
        hasMtf: false,
        hasFibonacci: false,
        hasChartPatterns: false,
        hasHarmonic: false,
        hasUnified: false,
        hasMarketStructure: true,
        hasSupportResistance: true,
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
      approvedForAiReasoning: true,
      phase2Quality: { status: "VALID", approvedForAiReasoning: true },
    } as any;

    const ctx = buildMifAiReasoningContext({ result });
    const system = buildMifAiReasoningSystemPrompt();
    const user = buildMifAiReasoningUserPrompt(ctx);
    expect(user).toContain(String(zoneRev));
    expect(user).toContain(String(low));
    expect(user).toContain(String(high));
    expect(user).not.toContain("zone-missing");

    const grounded = {
      marketRegimeAnalysis: "n/a",
      liquidityAnalysis: "n/a",
      momentumAnalysis: "n/a",
      displacementAnalysis: "n/a",
      patternAnalysis: "n/a",
      opportunityAnalysis: "n/a",
      rankingInterpretation: "quality only",
      probabilityInterpretation: "null",
      evidenceSummary: String(srRef.notes || ""),
      bullishScenario: {
        side: "BULLISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "wait",
        supportingEvidenceRefs: [srRef.evidenceId],
        contradictingEvidenceRefs: [],
        missingEvidence: [],
        confirmationConditions: ["CLOSED"],
        invalidationConditions: ["break"],
        claimKinds: ["ENGINE_DERIVED"],
        priceContextStatus: "LEVELS_PROVIDED",
        priceContextNotes: [`low=${low}`, `high=${high}`],
      },
      bearishScenario: {
        side: "BEARISH",
        status: "WAITING_FOR_CONFIRMATION",
        summary: "wait",
        supportingEvidenceRefs: [],
        contradictingEvidenceRefs: [srRef.evidenceId],
        missingEvidence: [],
        confirmationConditions: ["CLOSED"],
        invalidationConditions: ["break"],
        claimKinds: ["ENGINE_DERIVED"],
        priceContextStatus: "LEVELS_PROVIDED",
        priceContextNotes: [],
      },
      scenarioComparison: "neutral",
      confirmationConditions: ["CLOSED"],
      invalidationConditions: ["break"],
      missingInformation: [],
      contradictions: [],
      reasoningConclusion: "analytical only",
      reasoningLimitations: ["test"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [srRef.evidenceId],
    };

    let dispatchCount = 0;
    const chatJson = vi.fn(async (input: { system: string; user: string }) => {
      dispatchCount += 1;
      expect(input.user).toContain(String(zoneRev));
      expect(input.user).toContain(String(low));
      return {
        ok: true,
        model: "fixture",
        latencyMs: 1,
        data: grounded,
        error: null,
        requestId: "r1",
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
    expect(dispatchCount).toBe(1);
    expect(run.placesOrders).toBe(false);
    expect(run.status).not.toBe("BLOCKED_BY_DATA_QUALITY");

    // Real OpenAI client serialization (mocked fetch) also carries S/R markers.
    let httpDispatches = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        httpDispatches += 1;
        expect(String(init?.body ?? "")).toContain(String(zoneRev));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const body = buildOpenAiChatJsonBody({ model: "gpt-test", system, user });
    expect(JSON.stringify(body)).toContain(String(zoneRev));
    const chat = await openAiChatJson({
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-test",
      system,
      user,
      timeoutMs: 15_000,
    });
    expect(chat.ok).toBe(true);
    expect(httpDispatches).toBe(1);
  });

  it("BLOCKED data quality → zero chatJson dispatches through engine path", async () => {
    const chatJson = vi.fn(async () => ({ ok: true, data: {}, rawText: "{}" }));
    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "deny-p3",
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
      evidenceRefs: [
        {
          evidenceId: "e-sr",
          family: "SUPPORT_RESISTANCE",
          presence: "PRESENT",
          qualityStatus: "BLOCKED",
          candleState: "CLOSED",
          notes: "zoneRevisionId=should-not-dispatch",
        },
      ],
      warnings: [],
      errors: [],
      failureCodes: [],
      detection: { candidates: [{ candidateId: "c1", strategyId: "s", direction: "BUY", status: "ACTIVE", notes: [] }] },
      candidateCount: 1,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalIntegrationOnly: true,
      notExecutable: true,
      contextSummary: { evidenceCount: 1, assessmentTimestamp: new Date().toISOString() },
    } as any;
    const run = await runMifAiMarketReasoning({
      result,
      chatJson: chatJson as any,
    });
    expect(run.status).toBe("BLOCKED_BY_DATA_QUALITY");
    expect(chatJson).toHaveBeenCalledTimes(0);
  });
});

describe("Actual Charts multimodal S/R wire", () => {
  it("snapshot → A2 typedSr → unified input → multimodal intercept", async () => {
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
      snapshotId: "snap-p3-rem",
      snapshotHash: "c".repeat(64),
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      chartTimeframeAtStart: "H1",
      timeframes: {
        H1: mkTf("H1", 3600),
        H4: mkTf("H4", 14400),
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
        warnings: [],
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
    } as never;

    const fromSnap = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot,
      assessmentTimestamp: snapshot.capturedAt,
    });
    expect(fromSnap.typedSr).toBeTruthy();
    expect(fromSnap.typedSr!.contractVersion).toBe("1.1.0");
    const zoneRev =
      fromSnap.typedSr!.analyticalPrimary?.zoneRevisionId
      ?? fromSnap.typedSr!.boundaries[0]?.zoneRevisionId;
    expect(zoneRev).toBeTruthy();

    const ctx = {
      ok: true,
      state: "COMPLETED",
      job: {
        jobId: "job-p3",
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
    } as any;

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-p3-mm",
      context: ctx,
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
    });
    const pkg = built.packageObject as any;
    expect(pkg.deterministicEvidence?.typedSrEvidence?.zoneRevisionId
      ?? pkg.deterministicEvidence?.typedSrEvidence?.analyticalPrimary?.zoneRevisionId
      ?? pkg.deterministicEvidence?.typedSrEvidence?.boundaries?.[0]?.zoneRevisionId).toBeTruthy();

    const system = buildHfmReasoningSystemPrompt();
    const userText = buildHfmReasoningUserPrompt(built.json);
    expect(userText).toContain(String(zoneRev));
    expect(userText).not.toContain("MANUAL_ZONE_ID=");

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
    expect(JSON.stringify(body)).toContain("image_url");
    expect(JSON.stringify(body)).toContain(String(zoneRev));

    let captured: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        captured = String(init?.body ?? "");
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
    expect(captured).toContain("image_url");
    expect(captured).toContain(String(zoneRev));
  });
});
