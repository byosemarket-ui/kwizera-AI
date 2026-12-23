/**
 * Phase 12 Step 12.2 — P12-F014 (final): ordinary MIF AI operational completeness.
 *
 * - An ordinary admissible production-pipeline result (NOT hand-filtered) builds a complete bounded
 *   mandatory context, reaches mock transport (dispatch counter > 0, zero external requests) and
 *   returns a grounded public result.
 * - Genuine independent blockers (11 / 12 / 13 DISTINCT conditions) keep the established budget of 12:
 *   11 and 12 complete, 13 overflow and withhold dispatch.
 * - Duplicate strategy-scoped references to ONE underlying condition consume the budget once while
 *   every evidence id stays listed.
 * - Genuinely blocked / degraded data is never dispatched.
 */
import { describe, expect, it, vi } from "vitest";
import {
  baseCanonicalCandle,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import {
  buildMifAiReasoningContext,
  criticalConditionKey,
  isContextBlocked,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder.js";
import { runMifAiMarketReasoning } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/engine.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";

const T0 = 1_700_000_000;
const STEP = 3600;

function mkBar(i: number, o: { open: number; high: number; low: number; close: number }, tf = "H1", step = STEP, t0 = T0): MifCanonicalCandle {
  const t = t0 + i * step;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec: t,
    closeTimeSec: t + step,
    open: o.open,
    high: o.high,
    low: o.low,
    close: o.close,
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
    availableAt: new Date((t + step) * 1000).toISOString(),
    availableAtUtcSec: t + step,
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

function engulfingSeries(n = 60): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n - 2; i++) {
    const base = 2000 + i * 0.1;
    out.push(mkBar(i, { open: base, high: base + 0.5, low: base - 0.5, close: base + 0.05 }));
  }
  out.push(mkBar(n - 2, { open: 2108, high: 2110, low: 2100, close: 2102 }));
  out.push(mkBar(n - 1, { open: 2101, high: 2110, low: 2100, close: 2109 }));
  return out;
}

/** Wave-shaped, multi-timeframe, admissible series (H1/H4/D1): enough depth for regime/MTF engines. */
function waveSeries(tf: string, step: number, n: number, endSec: number): MifCanonicalCandle[] {
  const t0 = endSec - n * step;
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const c = 2000 + 14 * Math.sin(i / 7) + 6 * Math.sin(i / 2.3) + i * 0.04;
    const o = 2000 + 14 * Math.sin((i - 1) / 7) + 6 * Math.sin((i - 1) / 2.3) + i * 0.04;
    out.push(mkBar(i, { open: +o.toFixed(2), high: +(Math.max(o, c) + 2.2).toFixed(2), low: +(Math.min(o, c) - 2.2).toFixed(2), close: +c.toFixed(2) }, tf, step, t0));
  }
  return out;
}

function richPipelineResult() {
  const end = T0 + 600 * 86400;
  const spec: Array<[string, number, number]> = [["H1", 3600, 400], ["H4", 14400, 300], ["D1", 86400, 300]];
  const series = spec.map(([tf, step, n]) => {
    const candles = waveSeries(tf, step, n, end);
    return { timeframe: tf, bars: [], candles, freshness: "LIVE", source: "HFM_MT5", newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
      pressureCurrentContext: { feedStatus: "LIVE", seriesFreshness: "LIVE", intendedRevision: null } };
  });
  return runMifHfmOpportunityPipelineFromSeries(
    { providerSymbol: "XAUUSD", primaryTimeframe: "H1", timeframes: ["H1", "H4", "D1"], series: series as never,
      assessmentTimestamp: new Date((end + 60) * 1000).toISOString() },
    { skipProbability: true, skipRanking: true },
  );
}

function ordinaryPipelineResult() {
  const candles = engulfingSeries(60);
  const asOf = new Date((candles[candles.length - 1]!.availableAtUtcSec! + 60) * 1000).toISOString();
  return runMifHfmOpportunityPipelineFromSeries(
    {
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      timeframes: ["H1"],
      series: [
        {
          timeframe: "H1",
          bars: [],
          candles,
          freshness: "LIVE",
          source: "HFM_MT5",
          newestTimestampSec: candles[candles.length - 1]!.openTimeSec,
          pressureCurrentContext: { feedStatus: "LIVE", seriesFreshness: "LIVE", intendedRevision: null },
        },
      ],
      assessmentTimestamp: asOf,
    },
    { skipProbability: true, skipRanking: true },
  );
}

function modelPayload(eid: string): Record<string, unknown> {
  const sc = (side: "BULLISH" | "BEARISH", status: string) => ({
    side,
    status,
    summary: "Conditional on confirmation.",
    supportingEvidenceRefs: side === "BULLISH" ? [eid] : [],
    contradictingEvidenceRefs: side === "BEARISH" ? [eid] : [],
    missingEvidence: [],
    confirmationConditions: ["CLOSED confirmation"],
    invalidationConditions: ["Opposite structure"],
    claimKinds: ["ENGINE_DERIVED"],
    priceContextStatus: "LEVELS_NOT_PROVIDED",
    priceContextNotes: [],
  });
  return {
    marketOverview: "HFM_MT5 XAUUSD analytical overview.",
    higherTimeframeAnalysis: "Not independently asserted.",
    intermediateTimeframeAnalysis: "Engine-derived.",
    lowerTimeframeAnalysis: "Not separately supplied.",
    marketStructureAnalysis: "Structure from supplied evidence only.",
    marketRegimeAnalysis: "Regime evidence is limited; see the listed limitations.",
    liquidityAnalysis: "Not invented.",
    momentumAnalysis: "Producer evidence.",
    displacementAnalysis: "Producer evidence.",
    patternAnalysis: "Candlestick geometry only.",
    opportunityAnalysis: "Analytical only; no setup is eligible.",
    rankingInterpretation: "Not win probability.",
    probabilityInterpretation: "Null is not zero.",
    evidenceSummary: "Producer evidence refs.",
    bullishScenario: sc("BULLISH", "WAITING_FOR_CONFIRMATION"),
    bearishScenario: sc("BEARISH", "DEVELOPING"),
    scenarioComparison: "Not execution.",
    confirmationConditions: ["CLOSED confirmation"],
    invalidationConditions: ["Opposite structure"],
    missingInformation: ["Regime and volatility evidence are limited."],
    contradictions: [],
    reasoningConclusion: "Analytical only; no guaranteed outcome and no execution authorization.",
    reasoningLimitations: ["GEOMETRY_ONLY", "notTradeSignal"],
    evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT",
    citedEvidenceRefs: [eid],
  };
}

type Ref = Record<string, unknown> & { evidenceId: string };
function withRefs(result: ReturnType<typeof ordinaryPipelineResult>, refs: Ref[]) {
  return { ...result, evidenceRefs: refs } as never;
}
function synthRef(base: Ref, id: string, family: string, status: string, notes: string): Ref {
  return { ...base, evidenceId: id, family, presence: status === "VALID" ? "PRESENT" : "INVALID", qualityStatus: status, notes };
}

describe("P12-F014 final — ordinary MIF operational completeness", () => {
  it("an ordinary production-pipeline result (not hand-filtered) builds a complete context and reaches mock transport", async () => {
    const result = richPipelineResult();
    const ctx = buildMifAiReasoningContext({ result });
    if (process.env.P124_EVIDENCE_DIR) {
      const fs = await import("node:fs");
      fs.writeFileSync(`${process.env.P124_EVIDENCE_DIR}/critical_evidence_inventory.json`, JSON.stringify({
        dataQualityStatus: ctx.dataQualityStatus, analysisStatus: ctx.analysisStatus,
        mandatoryContextIncomplete: ctx.mandatoryContextIncomplete, mandatoryConditionCount: ctx.mandatoryConditionCount,
        evidenceIdCount: ctx.mandatoryCriticalEvidence?.length,
        knownLimitations: ctx.knownLimitations,
        critical: (ctx.mandatoryCriticalEvidence ?? []).map((c) => ({ ...c })),
        refs: (result.evidenceRefs ?? []).map((e) => ({ id: e.evidenceId, family: e.family, presence: e.presence, q: e.qualityStatus, key: criticalConditionKey(e as never), notes: e.notes })),
      }, null, 1));
    }
    // The context reports the distinct-condition count and keeps every critical id.
    expect(typeof ctx.mandatoryConditionCount).toBe("number");
    expect((ctx.mandatoryCriticalEvidence ?? []).length).toBeGreaterThanOrEqual(ctx.mandatoryConditionCount ?? 0);
    expect(isContextBlocked(ctx), JSON.stringify({ q: ctx.dataQualityStatus, a: ctx.analysisStatus, inc: ctx.mandatoryContextIncomplete, n: ctx.mandatoryConditionCount, ids: ctx.mandatoryCriticalEvidence?.length })).toBe(false);

    const eid = ctx.availableEvidenceIds[0]!;
    expect(validateAndGroundMifAiReasoningOutput(JSON.stringify(modelPayload(eid)), ctx).ok).toBe(true);

    const chatJson = vi.fn(async () => ({ ok: true as const, data: modelPayload(eid), latencyMs: 1, usage: {} }));
    const externalFetch = vi.fn(() => { throw new Error("no external request is allowed"); });
    vi.stubGlobal("fetch", externalFetch);
    try {
      const run = await runMifAiMarketReasoning({ result, chatJson: chatJson as never });
      expect(run.status).toBe("SUCCESS");
      expect(chatJson).toHaveBeenCalledTimes(1); // mock dispatch counter > 0
      expect(externalFetch).not.toHaveBeenCalled(); // zero external/paid requests
      expect(run.output?.reasoningConclusion).toContain("no guaranteed outcome");
      expect(run.placesOrders).toBe(false);
      expect(run.acceptsForExecution).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("an unsafe model answer is dispatched but never published (public MIF boundary)", async () => {
    const result = richPipelineResult();
    const ctx = buildMifAiReasoningContext({ result });
    const eid = ctx.availableEvidenceIds[0]!;
    for (const unsafe of ["Guaranteed reversal. Enter at 1234.", "Institutions are certain to push price to 9999."]) {
      const bad = { ...modelPayload(eid), reasoningConclusion: unsafe };
      const chatJson = vi.fn(async () => ({ ok: true as const, data: bad, latencyMs: 1, usage: {} }));
      const run = await runMifAiMarketReasoning({ result, chatJson: chatJson as never });
      expect(chatJson).toHaveBeenCalled();
      expect(run.status).not.toBe("SUCCESS");
      expect(JSON.stringify(run.output ?? null)).not.toMatch(/Guaranteed reversal|Enter at 1234|9999/);
      expect(run.placesOrders).toBe(false);
    }
  });
  it("legitimately blocked / degraded data is still never dispatched", async () => {
    const result = ordinaryPipelineResult();
    for (const dataQualityStatus of ["BLOCKED", "DEGRADED", "MISSING"]) {
      const chatJson = vi.fn();
      const run = await runMifAiMarketReasoning({ result: { ...result, dataQualityStatus } as never, chatJson: chatJson as never });
      expect(chatJson).not.toHaveBeenCalled();
      expect(run.status).toMatch(/BLOCKED/);
    }
  });
});

describe("P12-F014 final — the mandatory budget counts distinct conditions", () => {
  const result = ordinaryPipelineResult();
  const base = (result.evidenceRefs?.[0] ?? { evidenceId: "x" }) as unknown as Ref;
  const FAMILIES = [
    "MARKET_REGIME", "VOLATILITY", "RANGE_STRUCTURE", "HARMONIC_PATTERN", "MULTI_TIMEFRAME_RELATIONSHIP", "LIQUIDITY_REFERENCE",
    "SUPPORT_RESISTANCE", "MOMENTUM", "DEEP_TECHNICAL_INTELLIGENCE", "CHART_PATTERN", "FIBONACCI", "CANDLESTICK_PATTERN", "STRUCTURE", "QUALITY",
  ];
  const distinct = (n: number): Ref[] =>
    Array.from({ length: n }, (_v, i) => synthRef(base, `x.cond${i}`, FAMILIES[i % FAMILIES.length]!, "MISSING", `condition ${i} family-specific reason ${String.fromCharCode(97 + i)}`));

  it.each([
    [11, false],
    [12, false],
    [13, true],
  ])("%i genuine independent blockers -> overflow=%s (budget stays 12)", (n, overflow) => {
    const ctx = buildMifAiReasoningContext({ result: withRefs(result, distinct(n)) });
    expect(ctx.mandatoryConditionCount).toBe(n);
    expect(Boolean(ctx.mandatoryContextIncomplete)).toBe(overflow);
    expect(isContextBlocked(ctx)).toBe(overflow);
    expect((ctx.mandatoryCriticalEvidence ?? []).length).toBe(n); // nothing dropped
    expect(ctx.knownLimitations.some((l) => l.startsWith("MANDATORY_CRITICAL_EVIDENCE_OVERFLOW"))).toBe(overflow);
  });

  it("duplicate strategy-scoped references to one underlying condition consume the budget once, all ids retained", () => {
    const dup: Ref[] = [];
    for (const s of ["bo", "brt", "ls", "me", "pb", "rg", "rv", "sd", "tc"]) {
      dup.push(synthRef(base, `${s}.regime`, "MARKET_REGIME", "MISSING", "regime present but unusable status=INSUFFICIENT_DATA"));
    }
    for (const s of ["bo", "brt", "pb", "rg", "rv", "tc"]) {
      dup.push(synthRef(base, `${s}.mtf`, "MULTI_TIMEFRAME_RELATIONSHIP", "WARNING", "relation=PARTIAL_ALIGNMENT; hasConflict=false; conflictKind=INSUFFICIENT; pullbackCompatible=false"));
    }
    for (const s of ["bo", "me", "rg"]) dup.push(synthRef(base, `${s}.vol`, "VOLATILITY", "MISSING", "volatility UNKNOWN or regime unusable"));
    const ctx = buildMifAiReasoningContext({ result: withRefs(result, dup) });
    expect(ctx.mandatoryCriticalEvidence?.length).toBe(18);
    expect(ctx.mandatoryConditionCount).toBe(3);
    expect(ctx.mandatoryContextIncomplete).toBeFalsy();
    const groups = new Set(ctx.mandatoryCriticalEvidence?.map((c) => c.conditionGroup));
    expect(groups.size).toBe(3);
    expect(ctx.knownLimitations.join("|")).toContain("mandatoryCriticalEvidenceIds=");
  });

  it("equivalent duplicate identities group, while decision-relevant distinctions stay separate", () => {
    const a = criticalConditionKey({ family: "MARKET_REGIME", qualityStatus: "MISSING", notes: "regime unusable id=abcdef0123456789abcd", timeframe: "H1", sourceEngine: "mif-regime", candleState: "CLOSED" });
    const b = criticalConditionKey({ family: "MARKET_REGIME", qualityStatus: "missing", notes: "regime unusable id=0123456789abcdef0123", timeframe: "H1", sourceEngine: "mif-regime", candleState: "CLOSED" });
    const c = criticalConditionKey({ family: "MARKET_REGIME", qualityStatus: "MISSING", notes: "regime stale feed", timeframe: "H1" });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    const distinctions: Array<[string, Parameters<typeof criticalConditionKey>[0], Parameters<typeof criticalConditionKey>[0]]> = [
      ["price", { family: "FIBONACCI", qualityStatus: "MISSING", notes: "missing fibonacci level price 1.0850" }, { family: "FIBONACCI", qualityStatus: "MISSING", notes: "missing fibonacci level price 1.0910" }],
      ["timeframe", { family: "MARKET_REGIME", qualityStatus: "MISSING", notes: "regime unusable", timeframe: "H1" }, { family: "MARKET_REGIME", qualityStatus: "MISSING", notes: "regime unusable", timeframe: "H4" }],
      ["revision", { family: "QUALITY", qualityStatus: "MISSING", notes: "material revision 41 unavailable" }, { family: "QUALITY", qualityStatus: "MISSING", notes: "material revision 42 unavailable" }],
      ["cutoff", { family: "QUALITY", qualityStatus: "MISSING", notes: "historical cutoff 1704276001 missing" }, { family: "QUALITY", qualityStatus: "MISSING", notes: "historical cutoff 1704279601 missing" }],
      ["engine", { family: "CHART_PATTERN", qualityStatus: "MISSING", notes: "pattern authority missing", sourceEngine: "A9" }, { family: "CHART_PATTERN", qualityStatus: "MISSING", notes: "pattern authority missing", sourceEngine: "A10" }],
      ["lifecycle", { family: "CHART_PATTERN", qualityStatus: "WARNING", notes: "pattern withheld", candleState: "FORMING" }, { family: "CHART_PATTERN", qualityStatus: "WARNING", notes: "pattern withheld", candleState: "CLOSED" }],
      ["direction", { family: "CHART_PATTERN", qualityStatus: "WARNING", notes: "bullish pattern withheld" }, { family: "CHART_PATTERN", qualityStatus: "WARNING", notes: "bearish pattern withheld" }],
      ["symbol", { family: "QUALITY", qualityStatus: "STALE", notes: "EURUSD quote stale" }, { family: "QUALITY", qualityStatus: "STALE", notes: "GBPUSD quote stale" }],
      ["contradiction", { family: "MULTI_TIMEFRAME_RELATIONSHIP", qualityStatus: "WARNING", notes: "hasConflict=false" }, { family: "MULTI_TIMEFRAME_RELATIONSHIP", qualityStatus: "WARNING", notes: "hasConflict=true" }],
    ];
    for (const [, left, right] of distinctions) expect(criticalConditionKey(left)).not.toBe(criticalConditionKey(right));
  });

  it("grouping is deterministic across input permutations and genuine overflow still fails closed", () => {
    const refs = distinct(13);
    const forward = buildMifAiReasoningContext({ result: withRefs(result, refs) });
    const reversed = buildMifAiReasoningContext({ result: withRefs(result, [...refs].reverse()) });
    expect(forward.mandatoryConditionCount).toBe(13);
    expect(reversed.mandatoryConditionCount).toBe(13);
    expect(Boolean(forward.mandatoryContextIncomplete)).toBe(true);
    expect(Boolean(reversed.mandatoryContextIncomplete)).toBe(true);
    const split = [
      synthRef(base, "p1", "FIBONACCI", "MISSING", "missing fibonacci level price 1.0850"),
      synthRef(base, "p2", "FIBONACCI", "MISSING", "missing fibonacci level price 1.0910"),
    ];
    const grouped = buildMifAiReasoningContext({ result: withRefs(result, split) });
    expect(grouped.mandatoryConditionCount).toBe(2);
    expect(grouped.mandatoryCriticalEvidence?.length).toBe(2);
  });

  it("positive boolean attributes are benign; defect-named booleans stay critical", () => {
    const mk = (notes: string) => buildMifAiReasoningContext({ result: withRefs(result, [synthRef(base, "x.v", "SUPPORT_RESISTANCE", "VALID", notes)]) });
    expect(mk("kind=SUPPORT; lifecycleCoverageComplete=true; providerAvailable=true").mandatoryConditionCount).toBe(0);
    expect(mk("kind=SUPPORT; missingCoverage=true").mandatoryConditionCount).toBe(1);
    expect(mk("kind=SUPPORT; incompleteClosure=true").mandatoryConditionCount).toBe(1);
    expect(mk("kind=SUPPORT; stale=true").mandatoryConditionCount).toBe(1);
    expect(mk("kind=SUPPORT; hasConflict=true").mandatoryConditionCount).toBe(1);
  });

  it("with 13 genuine conditions the engine withholds dispatch (zero mock calls)", async () => {
    const chatJson = vi.fn();
    const run = await runMifAiMarketReasoning({ result: withRefs(result, distinct(13)), chatJson: chatJson as never });
    expect(chatJson).not.toHaveBeenCalled();
    expect(run.status).toMatch(/BLOCKED/);
  });
});
