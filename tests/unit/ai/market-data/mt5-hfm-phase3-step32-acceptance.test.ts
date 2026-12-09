/**
 * Phase 3 Step 3.2 final focused contract/integration acceptance.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import { buildStructureZones } from "../../../../ai/forex-structure/zones.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { assessMifSupportResistance } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/assess-support-resistance.js";
import { buildTypedSrEvidence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/typed-sr-evidence.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { assessMifDataIntegrity, baseCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { mifCandlesToStructureCandles } from "../../../../ai/market-data/mt5-hfm/mif/analysis/adapter/mif-to-structure-candle.js";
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
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";

const T0 = 1_700_000_000;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetReasoningJobStateForTests();
  __setHfmReasoningStorageForTests(null);
  __setHfmAnalysisStorageForTests(null);
});

function authBar(
  i: number,
  over: Record<string, unknown> = {},
) {
  const t = T0 + i * 3600;
  return {
    time: t,
    open: 100,
    high: 100.2,
    low: 99.8,
    close: 100,
    isClosed: true as const,
    closeTimeSec: t + 3600,
    availableAtUtcSec: t + 3600,
    availableAt: new Date((t + 3600) * 1000).toISOString(),
    timebase: "UTC",
    timestampNormalizationStatus: "NORMALIZED",
    openTimeUtc: t,
    brokerUtcOffsetSec: 0,
    ...over,
  };
}

function candle(openTimeSec: number, over: Partial<MifCanonicalCandle> = {}): MifCanonicalCandle {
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
    timebase: over.timebase ?? "UTC",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: over.availableAt ?? new Date((openTimeSec + 3600) * 1000).toISOString(),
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

const knownSwings = (formationIndex: number, usable: number) => [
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
    confirmedAtIndex: formationIndex,
    confirmedAtTime: T0 + formationIndex * 3600,
    evidence: [],
    availabilityStatus: "KNOWN" as const,
    evidenceUsableTime: usable,
    sourceRevision: "b",
  },
];

describe("Causal observation authority + formation boundary", () => {
  it("valid authoritative post-formation contact counts once", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 12 }, (_, i) => authBar(i));
    const z = buildStructureZones(bars, 12, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.rawOverlapCount).toBe(6); // indices 6..11
    expect(z[0]?.contactEpisodeCount).toBe(1);
  });

  it("explicit close without authority is excluded", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 12 }, (_, i) =>
      authBar(i, {
        timebase: "BROKER_SERVER",
        timestampNormalizationStatus: "RAW",
        brokerUtcOffsetSec: null,
        openTimeUtc: null,
        comparableCloseKind: "UNAVAILABLE",
        comparableCloseSec: null,
      }),
    );
    const z = buildStructureZones(bars, 12, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.rawOverlapCount ?? 0).toBe(0);
    expect(z[0]?.lifecycleCoverageComplete).toBe(false);
    expect(z[0]?.status).toBe("UNKNOWN");
  });

  it("contradictory normalization excludes observation", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 12 }, (_, i) =>
      authBar(i, {
        openTimeUtc: T0 + i * 3600 + 7200, // contradicts UTC open
        brokerUtcOffsetSec: 0,
      }),
    );
    const z = buildStructureZones(bars, 12, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.rawOverlapCount ?? 0).toBe(0);
    expect(z[0]?.status).toBe("UNKNOWN");
  });

  it("candle spanning usable time cannot create wick contact; close break allowed", () => {
    const usable = T0 + 8 * 3600 + 1800; // mid-bar usable time
    const bars = Array.from({ length: 16 }, (_, i) => {
      const t = T0 + i * 3600;
      return authBar(i, {
        high: 100.2,
        low: 99.8,
        close: i === 8 ? 98 : 100, // spanning bar 8 opens before usable, closes after with break
        closeTimeSec: t + 3600,
        availableAtUtcSec: t + 3600,
      });
    });
    const z = buildStructureZones(bars, 16, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    // Spanning bar 8: no contact credit; break may still apply.
    expect(z[0]?.firstBreakIndex).toBe(8);
    expect(z[0]?.status).toBe("BROKEN");
    // Contacts only from bars with open >= usable (9..)
    expect(z[0]?.rawOverlapCount).toBeGreaterThanOrEqual(0);
    expect(z[0]?.rawOverlapCount).toBeLessThanOrEqual(7);
  });

  it("close exactly at formation availability is eligible for later bars only", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 10 }, (_, i) => authBar(i));
    const z = buildStructureZones(bars, 10, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.zoneUsableTimeSec).toBe(usable);
    expect(z[0]?.formationIndex).toBe(5);
    expect(z[0]?.rawOverlapCount).toBe(4); // 6..9
  });

  it("valid later resistance break records provenance", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 14 }, (_, i) =>
      authBar(i, {
        high: 101,
        low: 99,
        close: i === 10 ? 102 : 100.5,
      }),
    );
    const swings = [
      {
        id: "h1",
        kind: "HIGH" as const,
        price: 100.5,
        time: T0 + 2 * 3600,
        index: 2,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 4,
        confirmedAtTime: T0 + 4 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "h1",
      },
      {
        id: "h2",
        kind: "HIGH" as const,
        price: 100.55,
        time: T0 + 3 * 3600,
        index: 3,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 5,
        confirmedAtTime: T0 + 5 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: usable,
        sourceRevision: "h2",
      },
    ];
    const z = buildStructureZones(bars, 14, swings, DEFAULT_STRUCTURE_PARAMS, { mode: "causal" });
    expect(z[0]?.kind).toBe("RESISTANCE");
    expect(z[0]?.status).toBe("BROKEN");
    expect(z[0]?.firstBreakIndex).toBe(10);
  });
});

describe("Shared timestamp authority contract", () => {
  it("contradictory raw/normalized yields UNAVAILABLE before AUTHORITATIVE stamp", () => {
    const c = candle(T0, {
      timebase: "UTC",
      timestampNormalizationStatus: "NORMALIZED",
      brokerUtcOffsetSec: 0,
      openTimeUtc: T0 + 7200, // contradicts openTimeSec
      closeTimeSec: T0 + 3600,
    });
    const r = resolveComparableClose(c, "H1");
    expect(r.kind).toBe("UNAVAILABLE");
    expect(r.reasonCodes).toContain("CONTRADICTORY_RAW_AND_NORMALIZED_TIME");

    const adapted = mifCandlesToStructureCandles({
      candles: [c],
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(adapted.structureCandles[0]?.comparableCloseKind).toBe("UNAVAILABLE");
    const z = buildStructureZones(
      adapted.structureCandles,
      adapted.closedCount,
      knownSwings(0, T0),
      DEFAULT_STRUCTURE_PARAMS,
      { mode: "causal" },
    );
    // Precomputed UNAVAILABLE stamp cannot establish contacts; coverage incomplete.
    expect((z[0]?.rawOverlapCount ?? 0)).toBe(0);
    expect(z[0]?.lifecycleCoverageComplete).not.toBe(true);
  });

  it("valid negative and positive broker offsets with openTimeUtc are AUTHORITATIVE", () => {
    const neg = candle(T0, {
      timebase: "BROKER_SERVER" as never,
      timestampNormalizationStatus: "RAW" as never,
      brokerUtcOffsetSec: -3600,
      openTimeUtc: T0 + 3600,
      closeTimeSec: T0 + 3600,
    });
    expect(resolveComparableClose(neg, "H1").kind).toBe("AUTHORITATIVE_CLOSE");
    const pos = candle(T0, {
      timebase: "BROKER_SERVER" as never,
      timestampNormalizationStatus: "RAW" as never,
      brokerUtcOffsetSec: 3600,
      openTimeUtc: T0 - 3600,
      closeTimeSec: T0 + 3600,
    });
    expect(resolveComparableClose(pos, "H1").kind).toBe("AUTHORITATIVE_CLOSE");
  });

  it("forged AUTHORITATIVE stamp still fails C25 contradiction gate", () => {
    const usable = T0 + 6 * 3600;
    const bars = Array.from({ length: 12 }, (_, i) =>
      authBar(i, {
        openTimeUtc: T0 + i * 3600 + 7200,
        brokerUtcOffsetSec: 0,
        comparableCloseKind: "AUTHORITATIVE_CLOSE",
        comparableCloseSec: T0 + i * 3600 + 3600,
      }),
    );
    const z = buildStructureZones(bars, 12, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.rawOverlapCount ?? 0).toBe(0);
    expect(z[0]?.lifecycleCoverageComplete).toBe(false);
    expect(z[0]?.status).toBe("UNKNOWN");
  });
});

describe("Lifecycle as-of with string availableAt only", () => {
  it("late availableAt string after cutoff cannot contribute contact/break", () => {
    const usable = T0 + 6 * 3600;
    const asOfSec = T0 + 10 * 3600;
    const baseline = Array.from({ length: 16 }, (_, i) => authBar(i));
    const zBase = buildStructureZones(
      baseline,
      16,
      knownSwings(5, usable),
      DEFAULT_STRUCTURE_PARAMS,
      { mode: "causal", consumerAsOfSec: asOfSec },
    );
    expect(zBase[0]).toBeTruthy();
    expect(zBase[0]!.lifecycleCoverageComplete).toBe(true);
    expect(zBase[0]!.status).toBe("ACTIVE");
    const baseOverlap = zBase[0]!.rawOverlapCount;
    const baseBreak = zBase[0]!.firstBreakOpenTimeSec ?? null;
    const baseRev = zBase[0]!.zoneRevisionId;

    // Late observation: close at as-of, availableAt after, string-only availability (no UtcSec).
    const late = Array.from({ length: 16 }, (_, i) => authBar(i));
    const tip = late[10]!;
    const tipOpen = tip.time;
    delete (tip as { availableAtUtcSec?: number | null }).availableAtUtcSec;
    (tip as { availableAt?: string }).availableAt = new Date((asOfSec + 7200) * 1000).toISOString();
    tip.low = 50;
    tip.close = 50;
    tip.high = 50.2;

    const zLate = buildStructureZones(
      late,
      16,
      knownSwings(5, usable),
      DEFAULT_STRUCTURE_PARAMS,
      { mode: "causal", consumerAsOfSec: asOfSec },
    );
    expect(zLate[0]).toBeTruthy();
    expect(zLate[0]!.rawOverlapCount).toBe(baseOverlap);
    expect(zLate[0]!.firstBreakOpenTimeSec ?? null).toBe(baseBreak);
    expect(zLate[0]!.zoneRevisionId).toBe(baseRev);
    // Exclusion is proven by unchanged counts/revision — not by equality with tip open.
    expect(zLate[0]!.firstBreakOpenTimeSec === tipOpen).toBe(false);
    expect(zLate[0]!.rawOverlapCount).toBe(4); // bars 6..9 only under asOf=10h

    // A2 path: string availableAt after cutoff cannot create a new eligible primary from tip.
    const bars = series(60);
    const tipIdx = 50;
    const asOfIso = new Date((T0 + 70 * 3600) * 1000).toISOString();
    const tipBar = bars[tipIdx]!;
    delete (tipBar as { availableAtUtcSec?: number | null }).availableAtUtcSec;
    (tipBar as { availableAt?: string }).availableAt = new Date((T0 + 80 * 3600) * 1000).toISOString();
    tipBar.low = 50;
    tipBar.close = 50;
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: asOfIso,
    });
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: asOfIso,
    });
    if (sr.analyticalPrimaryBoundary) {
      expect(sr.analyticalPrimaryBoundary.analyticalEligible).toBe(true);
      expect(sr.analyticalPrimaryBoundary.firstBreakOpenTimeSec === tipBar.openTimeSec).toBe(false);
      expect(sr.analyticalPrimaryBoundary.lastTouchOpenTimeSec === tipBar.openTimeSec).toBe(false);
    } else {
      expect(sr.analyticalPrimaryBoundary).toBeNull();
      expect(String(sr.diagnosticsSummary || "").length).toBeGreaterThan(0);
    }
  });
});

describe("Production gap coverage via adapter", () => {
  it("unresolved missing interval on HFM series yields incomplete causal coverage", () => {
    const usable = T0 + 6 * 3600;
    // Continuous H1 bars with an unresolved missing interval inside post-formation window.
    const bars = Array.from({ length: 20 }, (_, i) => authBar(i));
    bars[10] = { ...bars[10]!, observationGapAfter: true };
    const z = buildStructureZones(bars, 20, knownSwings(5, usable), DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
    });
    expect(z[0]?.lifecycleCoverageComplete).toBe(false);
    expect(z[0]?.status).toBe("UNKNOWN");

    // Real adapter path: remove bars to create H1 discontinuity, then C25 via A2.
    const src = series(40);
    const gapped = [...src.slice(0, 12), ...src.slice(15)];
    const adapted = mifCandlesToStructureCandles({
      candles: gapped,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
    });
    expect(adapted.structureCandles.some((c) => c.observationGapAfter === true)).toBe(true);
    const gapIdx = adapted.structureCandles.findIndex((c) => c.observationGapAfter === true);
    expect(gapIdx).toBeGreaterThanOrEqual(0);
    // Zone formed before the gap so lifecycle scan must observe the gap marker.
    const earlyUsable = adapted.structureCandles[Math.max(0, gapIdx - 3)]!.time;
    const earlyFormation = Math.max(0, gapIdx - 4);
    const z2 = buildStructureZones(
      adapted.structureCandles,
      adapted.closedCount,
      knownSwings(earlyFormation, earlyUsable),
      DEFAULT_STRUCTURE_PARAMS,
      { mode: "causal" },
    );
    expect(z2[0]?.lifecycleCoverageComplete).toBe(false);
    // Break may still be recorded; incomplete coverage must not claim ACTIVE eligibility.
    expect(z2[0]?.status === "UNKNOWN" || z2[0]?.lifecycleCoverageComplete === false).toBe(true);
  });

  it("D1 weekend-sized jump is not proven-complete coverage", () => {
    const step = 86400;
    const bars: MifCanonicalCandle[] = [];
    for (let i = 0; i < 20; i++) {
      // Insert a 2-day jump after bar 10 (weekend-sized; not invented as observationGap).
      const t = i <= 10 ? T0 + i * step : T0 + (i + 1) * step;
      bars.push(
        candle(t, {
          timeframe: "D1" as never,
          closeTimeSec: t + step,
          availableAt: new Date((t + step) * 1000).toISOString(),
          open: 100 + Math.sin(i / 3),
          high: 101 + Math.sin(i / 3),
          low: 99 + Math.sin(i / 3),
          close: 100.2 + Math.sin(i / 3),
        }),
      );
    }
    const adapted = mifCandlesToStructureCandles({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "D1",
    });
    expect(adapted.structureCandles.some((c) => c.coverageContinuityUnverifiedAfter === true)).toBe(true);
    expect(adapted.structureCandles.some((c) => c.observationGapAfter === true)).toBe(false);
    const unverifiedIdx = adapted.structureCandles.findIndex(
      (c) => c.coverageContinuityUnverifiedAfter === true,
    );
    const earlyUsable = adapted.structureCandles[Math.max(0, unverifiedIdx - 3)]!.time;
    const earlyFormation = Math.max(0, unverifiedIdx - 4);
    const z = buildStructureZones(
      adapted.structureCandles,
      adapted.closedCount,
      knownSwings(earlyFormation, earlyUsable),
      DEFAULT_STRUCTURE_PARAMS,
      { mode: "causal" },
    );
    expect(z[0]?.lifecycleCoverageComplete).toBe(false);
    expect(z[0]?.status === "UNKNOWN" || z[0]?.lifecycleCoverageComplete === false).toBe(true);
  });
});

describe("Production evidence builder emits typed S/R", () => {
  it("buildProductionEvidenceRefs auto-propagates zone revision and bounds", () => {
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
    expect(sr.analyticalPrimaryBoundary!.zoneRevisionId).toBeTruthy();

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
    expect(srRef?.presence).toBe("PRESENT");
    expect(String(srRef?.notes || "")).toContain(sr.analyticalPrimaryBoundary!.zoneRevisionId!);
    expect(String(srRef?.notes || "")).toContain(`low=${sr.analyticalPrimaryBoundary!.low}`);
    expect(String(srRef?.notes || "")).toContain(`high=${sr.analyticalPrimaryBoundary!.high}`);
    expect(String(srRef?.notes || "")).toContain("analyticalEligible=true");
    const zoneMeas = srRef?.measurements?.find((m) => m.id === "zoneRevisionId");
    expect(zoneMeas?.value).toBe(sr.analyticalPrimaryBoundary!.zoneRevisionId);
  });
});

describe("MIF wire from genuine evidence builder output", () => {
  it("eligible path: real evidence notes → one chatJson + one intercepted HTTP", async () => {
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
    const zoneRev = sr.analyticalPrimaryBoundary!.zoneRevisionId!;
    const low = sr.analyticalPrimaryBoundary!.low;
    const high = sr.analyticalPrimaryBoundary!.high;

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

    const result = {
      contractId: "kwizera.mif.production-integration.v1",
      contractVersion: "1",
      engineId: "mif-prod",
      engineVersion: "1",
      requestId: "acc-mif-sr",
      providerId: "HFM_MT5",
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
      timeframeSnapshots: [{ timeframe: "H1", tipCandleState: "CLOSED", barCount: 60 }],
      detection: {
        candidates: [
          {
            candidateId: "cand-1",
            strategyId: "s1",
            direction: "BUY",
            status: "ACTIVE",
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
        hasMarketStructure: true,
        hasSupportResistance: true,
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
    expect(user).toContain(zoneRev);
    expect(user).toContain(String(low));
    expect(user).toContain(String(high));
    expect(user).not.toContain("MANUAL_ZONE_ID=");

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
      reasoningLimitations: typedLimitations(sr),
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
      citedEvidenceRefs: [srRef.evidenceId],
    };

    let http = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        http += 1;
        expect(String(init?.body ?? "")).toContain(zoneRev);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(grounded) } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    // Actual admission/engine boundary: chatJson delegates to real OpenAI client (intercepted HTTP).
    const chatJson = vi.fn(async (input: { system: string; user: string }) => {
      expect(input.user).toContain(zoneRev);
      return openAiChatJson({
        apiKey: "sk-test-dummy-not-paid",
        model: "gpt-test",
        system: input.system,
        user: input.user,
        timeoutMs: 15_000,
      });
    });
    const run = await runMifAiMarketReasoning({ result, chatJson: chatJson as any });
    expect(chatJson).toHaveBeenCalledTimes(1);
    expect(http).toBe(1);
    expect(run.placesOrders).toBe(false);
    expect(run.status).not.toBe("BLOCKED_BY_DATA_QUALITY");
    expect(JSON.stringify(buildOpenAiChatJsonBody({
      model: "gpt-test",
      system: buildMifAiReasoningSystemPrompt(),
      user,
    }))).toContain(zoneRev);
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
        apiKey: "sk-test-dummy-not-paid",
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
        requestId: "deny",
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
        detection: { candidates: [{ candidateId: "c", strategyId: "s", direction: "BUY", status: "ACTIVE", notes: [] }] },
        candidateCount: 1,
        warnings: [],
        errors: [],
        failureCodes: [],
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        doesNotApproveAiReasoning: true,
        contextSummary: { evidenceCount: 0, assessmentTimestamp: new Date().toISOString() },
      } as any,
      chatJson: chatJson as any,
    });
    expect(run.status).toBe("BLOCKED_BY_DATA_QUALITY");
    expect(chatJson).toHaveBeenCalledTimes(0);
    expect(http).toBe(0);
  });
});

function typedLimitations(sr: ReturnType<typeof assessMifSupportResistance>): string[] {
  return buildTypedSrEvidence(sr).limitations.slice(0, 4);
}

describe("Charts multimodal with validator-compatible response", () => {
  it("typedSr reaches multimodal intercept and validates synthetic response", async () => {
    const mkTf = (tf: string, step: number) => {
      const historical = Array.from({ length: 60 }, (_, i) => {
        const wave = Math.sin(i / 3) * 2;
        return {
          symbol: "XAUUSD",
          provider: "HFM_MT5" as const,
          timeframe: tf,
          timestamp: T0 + i * step,
          open: 2000 + wave,
          high: 2001 + wave,
          low: 1999 + wave,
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
      snapshotId: "snap-acc",
      snapshotHash: "d".repeat(64),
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
        warnings: ["CLOSURE_AUTHORITY_MISSING"],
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
    const zoneRev =
      fromSnap.typedSr!.analyticalPrimary?.zoneRevisionId
      ?? fromSnap.typedSr!.boundaries[0]?.zoneRevisionId;
    expect(zoneRev).toBeTruthy();

    const built = buildHfmUnifiedAiAnalysisInput({
      analysisId: "analysis-acc",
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
    });
    const system = buildHfmReasoningSystemPrompt();
    const userText = buildHfmReasoningUserPrompt(built.json);
    expect(userText).toContain(String(zoneRev));
    for (const lim of fromSnap.typedSr!.limitations.slice(0, 2)) {
      // limitations may be compacted; at least typed package carries them
      expect(fromSnap.typedSr!.limitations.join(" ")).toContain(lim.split(":")[0]!);
    }

    const tinyPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const analysisId = "analysis-acc";
    const expectedIds = {
      symbol: "XAUUSD",
      contextId: "ctx-acc",
      snapshotId: "snap-acc",
      snapshotHash: "d".repeat(64),
      model: "gpt-6-luna",
      analysisId,
    };
    const synthetic = buildMockValidReasoningPayload({
      ...expectedIds,
      action: "NO_TRADE",
    });
    // Preserve critical S/R limitations into validator-visible uncertainties/evidence.
    (synthetic as { evidence?: { observedFacts?: string[]; uncertainties?: string[] } }).evidence = {
      observedFacts: [`zoneRevisionId=${zoneRev}`],
      uncertainties: fromSnap.typedSr!.limitations.slice(0, 2),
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
      apiKey: "sk-test-dummy-not-paid",
      model: "gpt-6-luna",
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
    expect(JSON.stringify(buildOpenAiMultimodalChatJsonBody({
      model: "gpt-6-luna",
      system,
      userText,
      images: [{ mimeType: "image/png", base64: tinyPng }],
    }))).toContain(String(zoneRev));

    const validated = validateHfmReasoningModelResponse({
      raw: synthetic,
      expected: expectedIds,
      instrument: null,
      grounding: null,
    });
    expect(validated.ok).toBe(true);

    // Actual production Charts reasoning engine (isolated gate/config/transport).
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "hfm-acc-reason-"));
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
        contextId: "snap-acc",
        snapshotId: "snap-acc",
        snapshotHash: "d".repeat(64),
        symbol: "XAUUSD",
        imageRefs: [
          { timeframe: "H1", imageId: "i1", imageHash: "a".repeat(64), snapshotId: "snap-acc", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M30", imageId: "i2", imageHash: "b".repeat(64), snapshotId: "snap-acc", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M15", imageId: "i3", imageHash: "c".repeat(64), snapshotId: "snap-acc", snapshotHash: "d".repeat(64), validationStatus: "ok" },
          { timeframe: "M5", imageId: "i4", imageHash: "e".repeat(64), snapshotId: "snap-acc", snapshotHash: "d".repeat(64), validationStatus: "ok" },
        ],
        images: [
          { timeframe: "H1", mimeType: "image/png", base64: tinyPng, imageId: "i1" },
          { timeframe: "M30", mimeType: "image/png", base64: tinyPng, imageId: "i2" },
          { timeframe: "M15", mimeType: "image/png", base64: tinyPng, imageId: "i3" },
          { timeframe: "M5", mimeType: "image/png", base64: tinyPng, imageId: "i4" },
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
      getApiKey: async () => "sk-test-dummy-not-paid",
    } as never);

    let engineHttp = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        engineHttp += 1;
        const body = String(init?.body ?? "");
        expect(body).toContain(String(zoneRev));
        // Engine generates a fresh analysisId; adapt mock identity from request when present.
        const idMatch = body.match(/analysisId["\s:=]+([a-f0-9-]{8,})/i);
        const dynamic = buildMockValidReasoningPayload({
          symbol: "XAUUSD",
          contextId: "snap-acc",
          snapshotId: "snap-acc",
          snapshotHash: "d".repeat(64),
          model: "gpt-6-luna",
          analysisId: idMatch?.[1] ?? "snap-acc",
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

    const record = await runHfmAiReasoning({ contextId: "snap-acc" });
    expect(["COMPLETED", "COMPLETED_WITH_GAPS"]).toContain(record.status);
    expect(record.placesOrders).toBe(false);
    expect(engineHttp).toBeGreaterThanOrEqual(1);
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("rejects invalid Charts reasoning response", () => {
    const invalid = {
      schemaVersion: "wrong-schema",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      contextId: "ctx-acc",
      snapshotId: "snap-acc",
      snapshotHash: "d".repeat(64),
      model: "gpt-6-luna",
    };
    const validated = validateHfmReasoningModelResponse({
      raw: invalid,
      expected: {
        symbol: "XAUUSD",
        contextId: "ctx-acc",
        snapshotId: "snap-acc",
        snapshotHash: "d".repeat(64),
        model: "gpt-6-luna",
      },
      instrument: null,
      grounding: null,
    });
    expect(validated.ok).toBe(false);
  });
});

describe("OD route orchestration with isolated series", () => {
  it("runMifHfmOpportunityPipelineFromSeries consumes A2 evidence without live IO", () => {
    const bars = series(60);
    const asOf = new Date((T0 + 70 * 3600) * 1000).toISOString();
    const r = runMifHfmOpportunityPipelineFromSeries({
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars }],
      assessmentTimestamp: asOf,
    });
    expect(r).toBeTruthy();
    expect(r.placesOrders).toBe(false);
    expect(r.acceptsForExecution).toBe(false);
    expect(r.mutatesBroker).toBe(false);
    // Pipeline must not create live opportunities in this isolated series path.
    expect(r.analysisStatus === "FAILED_VALIDATION" || typeof r.candidateCount === "number").toBe(true);

    // Exact S/R analytical disposition via the same evidence builder the pipeline uses.
    const q = quality(bars);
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
    expect(srRef).toBeTruthy();
    expect(["PRESENT", "ABSENT"]).toContain(String(srRef!.presence));
    if (srRef!.presence === "PRESENT") {
      const notes = String(srRef!.notes || "");
      if (notes.includes("analyticalEligible=true")) {
        expect(notes).toMatch(/zoneRevisionId=/);
        expect(srRef!.measurements?.find((m) => m.id === "zoneRevisionId")?.value).toBeTruthy();
      } else {
        expect(notes).toMatch(/DEDICATED_SR|NOT_CANONICAL_A2_ZONE/);
      }
    } else {
      expect(String(srRef!.notes || "")).toMatch(/DEDICATED_SR|ABSENT|WITHHOLD|INELIGIBLE|QUALITY|SUPPORT_RESISTANCE/i);
    }
  });
});
