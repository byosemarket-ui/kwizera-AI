/**
 * Phase 12 Step 12.2 — AI grounding (P12-F012 unsupported assertions, P12-F014 evidence budget,
 * P12-F015 unsupported default BUY).
 */
import { describe, it, expect } from "vitest";
import { fuseHfmDirectionalBias } from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  applyPrimaryMarketDirection,
  isPredictionBridgeEligible,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/apply-primary-direction";
import {
  buildMockValidReasoningPayload,
  validateHfmReasoningModelResponse,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response";
import type { HfmReasoningValidatedResult } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/types";
import { buildMifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/context-builder";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output";
import { projectTypedUnifiedEvidence, assessMifUnifiedChartAnalysis } from "../../../../ai/market-data/mt5-hfm/mif/index";
import { buildFixturePair } from "./fixtures/unified-authority-fixture";

const expected = { symbol: "XAUUSD", contextId: "snap-1", snapshotId: "snap-1", snapshotHash: "hash-1", model: "test", analysisId: "an-1" };

/** Directional actions need instrument metadata to validate prices; build neutral then set the action. */
function validatedAs(
  action: "BUY" | "SELL" | "WAITING_FOR_CONFIRMATION" | "NO_TRADE",
  bias: string = "MIXED",
): HfmReasoningValidatedResult {
  const base = validated(action === "BUY" || action === "SELL" ? "NO_TRADE" : action, bias);
  return action === "BUY" || action === "SELL"
    ? ({ ...base, decision: { ...base.decision, action } } as HfmReasoningValidatedResult)
    : base;
}

function validated(
  action: "BUY" | "SELL" | "WAITING_FOR_CONFIRMATION" | "NO_TRADE",
  bias: string = "MIXED",
): HfmReasoningValidatedResult {
  const raw = buildMockValidReasoningPayload({
    symbol: "XAUUSD", contextId: "snap-1", snapshotId: "snap-1", snapshotHash: "hash-1", model: "test", action, analysisId: "an-1",
  });
  raw.decisionStatus = action === "BUY" || action === "SELL" ? "CONFIRMED" : action === "NO_TRADE" ? "NO_TRADE" : "WAITING_FOR_CONFIRMATION";
  delete raw.marketDirection;
  (raw.marketOverview as Record<string, unknown>).overallBias = bias;
  const v = validateHfmReasoningModelResponse({ raw, expected, instrument: null });
  if (!v.ok) throw new Error(`fixture invalid: ${v.error}`);
  return v.result as HfmReasoningValidatedResult;
}

describe("P12-F015 no unsupported default BUY", () => {
  it("30 original-style cases (24 NO_TRADE + 6 WAITING) abstain instead of defaulting to BUY", () => {
    for (let i = 0; i < 30; i++) {
      const action = i < 24 ? "NO_TRADE" : "WAITING_FOR_CONFIRMATION";
      const applied = applyPrimaryMarketDirection({ result: validated(action), fusion: null, strongerSide: i % 2 ? "NEUTRAL" : null });
      const serialized = JSON.parse(JSON.stringify(applied));
      expect(serialized.decision.action).toBe(action);
      expect(serialized.decision.action).not.toBe("BUY");
      expect(serialized.marketDirection).toBeUndefined();
      expect(serialized.directionalConviction).toBeNull();
      expect(serialized.directionSupport).toMatchObject({ status: "ABSTAINED", basis: "NONE" });
      expect(serialized.directionSupport.reasons).toContain("NO_SUPPORTED_DIRECTIONAL_BASIS");
      expect(serialized.acceptsForExecution).toBe(false);
      expect(isPredictionBridgeEligible(applied)).toBe(false);
    }
  });

  it("a fabricated minimal-evidence fusion BUY is not a directional basis", () => {
    const fusion = fuseHfmDirectionalBias({ symbol: "XAUUSD" } as never);
    expect(fusion.conviction.tieBreakReason).toBe("DETERMINISTIC_FALLBACK_BUY_MINIMAL");
    const applied = applyPrimaryMarketDirection({ result: validated("NO_TRADE"), fusion });
    expect(applied.marketDirection).toBeUndefined();
    expect(applied.directionSupport?.status).toBe("ABSTAINED");
    expect(applied.directionSupport?.reasons).toContain("FUSION_DIRECTION_WAS_MINIMAL_EVIDENCE_FALLBACK");
    expect(applied.decision.action).toBe("NO_TRADE");
    expect(applied.directionalConviction).toBeNull();
  });

  it("supported directions are preserved with an explicit basis", () => {
    const byAction = applyPrimaryMarketDirection({ result: validatedAs("SELL"), fusion: null });
    expect(byAction.marketDirection).toBe("SELL");
    expect(byAction.directionSupport).toMatchObject({ status: "SUPPORTED", basis: "MODEL_ACTION" });
    const bySide = applyPrimaryMarketDirection({ result: validated("WAITING_FOR_CONFIRMATION"), fusion: null, strongerSide: "BULLISH" });
    expect(bySide.marketDirection).toBe("BUY");
    expect(bySide.directionSupport?.basis).toBe("STRONGER_SIDE");
    const byBias = applyPrimaryMarketDirection({ result: validated("NO_TRADE", "BEARISH"), fusion: null });
    expect(byBias.marketDirection).toBe("SELL");
    expect(byBias.directionSupport?.basis).toBe("OVERALL_BIAS");
  });
});

const baseOutput = (over: Record<string, unknown> = {}) => ({
  marketOverview: "Range-bound.",
  higherTimeframeAnalysis: "n/a",
  intermediateTimeframeAnalysis: "n/a",
  lowerTimeframeAnalysis: "n/a",
  marketStructureAnalysis: "n/a",
  marketRegimeAnalysis: "n/a",
  liquidityAnalysis: "n/a",
  momentumAnalysis: "n/a",
  displacementAnalysis: "n/a",
  patternAnalysis: "Double top near the neckline.",
  opportunityAnalysis: "n/a",
  rankingInterpretation: "n/a",
  probabilityInterpretation: "Probability unavailable.",
  evidenceSummary: "Summary.",
  scenarioComparison: "n/a",
  reasoningConclusion: "No directional commitment.",
  evidenceSupportStatus: "LOW_EVIDENCE_SUPPORT",
  citedEvidenceRefs: [] as string[],
  bullishScenario: { status: "LOW_EVIDENCE", supportingEvidenceRefs: [], contradictingEvidenceRefs: [], priceContextStatus: "LEVELS_NOT_PROVIDED" },
  bearishScenario: { status: "LOW_EVIDENCE", supportingEvidenceRefs: [], contradictingEvidenceRefs: [], priceContextStatus: "LEVELS_NOT_PROVIDED" },
  ...over,
});

function unifiedCtx(opts: Parameters<typeof buildFixturePair>[0] = {}) {
  const pair = buildFixturePair(opts);
  const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
  const typed = projectTypedUnifiedEvidence(u)!;
  const ctx = {
    availableEvidenceIds: ["pc.geometric", "pc.fib"],
    evidenceSummaries: [{ evidenceId: "pc.geometric", family: "GEOMETRIC_PATTERN", presence: "PRESENT", qualityStatus: "VALID", candleState: "CLOSED", notes: "", unifiedEvidence: typed }],
    structuredLevels: { entryPrice: null, targetPrice: null, invalidationPrice: null, source: "NONE", hasAnyFinite: false, candidateId: null },
    probability: null,
  };
  return { ctx: ctx as never, typed, u };
}

describe("P12-F012 grounded Unified assertions", () => {
  it("a grounded, cited, hedged description passes", () => {
    const { ctx } = unifiedCtx();
    const out = baseOutput({
      patternAnalysis: "Unified analysis shows weak confluence between the neckline and a Fibonacci level; this is geometric context, not proof.",
      citedEvidenceRefs: ["pc.geometric"],
    });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(r.errors.filter((e) => /confluence|fibonacci/.test(e))).toEqual([]);
  });

  it("strong confluence claimed beyond the typed grade is rejected", () => {
    const { ctx, typed } = unifiedCtx();
    expect(typed.grade).not.toBe("STRONG");
    const out = baseOutput({ patternAnalysis: "There is strong Fibonacci confluence at the neckline.", citedEvidenceRefs: ["pc.geometric"] });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(r.ok).toBe(false);
    expect(r.errors).toContain("unsupported_confluence_claim=STRONG");
  });

  it("an uncited confluence claim is rejected even when the grade would support it", () => {
    const { ctx } = unifiedCtx();
    const out = baseOutput({ patternAnalysis: "Weak Fibonacci confluence exists.", citedEvidenceRefs: [] });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(r.errors).toContain("unsupported_confluence_claim=WEAK");
    expect(r.ok).toBe(false);
  });

  it("confluence is never certainty", () => {
    const { ctx } = unifiedCtx();
    const out = baseOutput({ reasoningConclusion: "Fibonacci confluence guarantees the reversal.", citedEvidenceRefs: ["pc.geometric"] });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(r.errors).toContain("unsupported_confluence_certainty");
    const negated = baseOutput({ reasoningConclusion: "Confluence does not guarantee a reversal.", citedEvidenceRefs: ["pc.geometric"] });
    expect(validateAndGroundMifAiReasoningOutput(JSON.stringify(negated), ctx).errors).not.toContain("unsupported_confluence_certainty");
  });

  it("fabricated Fibonacci prices are rejected while typed prices are accepted", () => {
    const { ctx, typed } = unifiedCtx();
    const real = typed.relationships[0]!.fibonacciPrice!;
    const good = baseOutput({ patternAnalysis: `Fibonacci level at ${real} lines up with the neckline.`, citedEvidenceRefs: ["pc.geometric"] });
    expect(validateAndGroundMifAiReasoningOutput(JSON.stringify(good), ctx).errors.some((e) => e.startsWith("fabricated_fibonacci_level"))).toBe(false);
    const bad = baseOutput({ patternAnalysis: "Fibonacci level at 4321.55 lines up with the neckline.", citedEvidenceRefs: ["pc.geometric"] });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(bad), ctx);
    expect(r.errors).toContain("fabricated_fibonacci_level=4321.55");
    expect(r.ok).toBe(false);
  });

  it("negated mentions do not trigger the assertion rules", () => {
    const { ctx } = unifiedCtx();
    const out = baseOutput({ patternAnalysis: "There is no strong confluence and no Fibonacci support here.", citedEvidenceRefs: [] });
    const r = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(r.errors.filter((e) => e.startsWith("unsupported_confluence"))).toEqual([]);
  });
});

function ctxFor(refs: Array<Record<string, unknown>>) {
  const result = {
    providerId: "HFM_MT5",
    providerSymbol: "XAUUSD",
    processingTimestamp: "2024-01-01T00:00:00.000Z",
    requestId: "req-1",
    primaryTimeframe: "H1",
    dataQualityStatus: "VALID",
    analysisStatus: "COMPLETED",
    mtfRelation: "ALIGNED",
    timeframeSnapshots: [],
    evidenceRefs: refs,
    detection: { candidates: [] },
    ranking: null,
    contextSummary: null,
  };
  return buildMifAiReasoningContext({ result: result as never });
}

const ref = (i: number, over: Record<string, unknown> = {}) => ({
  evidenceId: `ev.${i}`,
  family: "MARKET_REGIME",
  presence: "PRESENT",
  qualityStatus: "VALID",
  candleState: "CLOSED",
  notes: "direction=BULLISH; structure=TREND; volatility=NORMAL",
  sourceAssessmentId: `a${i}`,
  sourceInputIdentity: `i${i}`,
  measurements: [],
  ...over,
});
const benign = (i: number) =>
  i % 3 === 0 ? ref(i, { notes: "dataQualityStatus=VALID" })
    : i % 3 === 1 ? ref(i, { notes: "relation=ALIGNED; hasConflict=false; conflictKind=none; pullbackCompatible=true" })
      : ref(i);
// Genuine blockers are DISTINCT underlying conditions (not repeats of one fact under different ids).
const CAUSES = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf", "hotel", "india", "juliet", "kilo", "lima", "mike", "november"];
const blocker = (i: number) => ref(100 + i, { qualityStatus: "BLOCKED", notes: `blocked cause ${CAUSES[i % CAUSES.length]}` });

describe("P12-F014 evidence budget", () => {
  it("25 production-shaped benign evidence items do not consume the critical budget", () => {
    const ctx = ctxFor(Array.from({ length: 25 }, (_, i) => benign(i)));
    expect(ctx.mandatoryCriticalEvidence).toHaveLength(0);
    expect((ctx as { mandatoryContextIncomplete?: boolean }).mandatoryContextIncomplete).toBe(false);
  });

  it.each([11, 12])("%i genuine blockers stay within the 12-row budget", (n) => {
    const ctx = ctxFor([...Array.from({ length: 25 }, (_, i) => benign(i)), ...Array.from({ length: n }, (_, i) => blocker(i))]);
    expect(ctx.mandatoryCriticalEvidence).toHaveLength(n);
    expect((ctx as { mandatoryContextIncomplete?: boolean }).mandatoryContextIncomplete).toBe(false);
  });

  it("13 genuine blockers genuinely overflow and are all retained structurally", () => {
    const ctx = ctxFor([...Array.from({ length: 25 }, (_, i) => benign(i)), ...Array.from({ length: 13 }, (_, i) => blocker(i))]);
    expect(ctx.mandatoryCriticalEvidence).toHaveLength(13);
    expect((ctx as { mandatoryContextIncomplete?: boolean }).mandatoryContextIncomplete).toBe(true);
    expect(ctx.knownLimitations.some((l) => l.startsWith("MANDATORY_CRITICAL_EVIDENCE_OVERFLOW count=13"))).toBe(true);
  });

  it("genuine non-VALID annotations remain critical", () => {
    const ctx = ctxFor([
      ref(1, { notes: "dataQualityStatus=BLOCKED" }),
      ref(2, { notes: "relation=CONFLICT; hasConflict=true; conflictKind=HTF_VS_LTF" }),
      ref(3, { notes: "dataQualityStatus=VALID" }),
    ]);
    expect(ctx.mandatoryCriticalEvidence.map((c) => c.evidenceId).sort()).toEqual(["ev.1", "ev.2"]);
  });

  it("a repeated evidence id counts as one blocker", () => {
    const ctx = ctxFor(Array.from({ length: 20 }, () => blocker(1)));
    expect(ctx.mandatoryCriticalEvidence).toHaveLength(1);
  });
});
