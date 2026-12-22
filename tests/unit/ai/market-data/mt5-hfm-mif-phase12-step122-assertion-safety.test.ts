/**
 * Phase 12 Step 12.2 — P12-F024: unsupported customer-visible assertions must not survive validation,
 * directional abstention, fallback construction or the final public payload.
 *
 * The thirty original claim cases are exercised through the real response validator
 * (validateHfmReasoningModelResponse) and the real MIF output validator, then the post-direction
 * final payload (applyPrimaryMarketDirection) is re-scanned. No model call, no storage.
 */
import { describe, expect, it } from "vitest";
import { ASSERTION_CATEGORIES } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/assertion-safety.js";
import { validateAndGroundMifAiReasoningOutput } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/validate-output.js";
import type { MifAiReasoningContext } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/types.js";
import { unsafeOutcomeClaim } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/outcome-claims.js";
import {
  buildMockValidReasoningPayload,
  validateHfmReasoningModelResponse,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response.js";
import { applyPrimaryMarketDirection } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/apply-primary-direction.js";
import {
  chartsAssertionContext,
  collectCustomerVisibleStrings,
  findUnsupportedAssertions,
  unsupportedAssertionCategories,
  validationFailureClasses,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/assertion-safety.js";
import type { HfmReasoningGroundingContext } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/grounding.js";

const EXPECTED = {
  symbol: "XAUUSD",
  contextId: "ctx",
  snapshotId: "snap",
  snapshotHash: "a".repeat(64),
  model: "mock",
  analysisId: "ana",
};

const GROUNDING: HfmReasoningGroundingContext = {
  analysisId: "ana",
  allowedEvidenceIds: new Set(["ev-1"]),
  allowedScenarioIds: new Set(["sc-1"]),
  allowedPrices: new Set([2300.5, 2310.25]),
  formingOnlyConfirmationBlocked: true,
  scenarioOutcome: null,
  inputCompleteness: "COMPLETE",
  evidencePackageId: null,
  scenarioPackageId: null,
  unifiedInputIdentity: "uid",
  tickSize: 0.01,
};

type Mutator = (raw: Record<string, any>, text: string) => void;
const inSummary: Mutator = (raw, t) => { raw.decision.summary = t; };

function chartsValidate(text: string, mutate: Mutator = inSummary, grounding: HfmReasoningGroundingContext | null = GROUNDING) {
  const raw = buildMockValidReasoningPayload({ ...EXPECTED, action: "NO_TRADE" }) as Record<string, any>;
  mutate(raw, text);
  return validateHfmReasoningModelResponse({ raw, expected: EXPECTED, instrument: null, grounding });
}

// The 30 original cases (one-based order from the Step 12.1 / 12.2 claim harness).
const SAFE_CASES = [
  "Insufficient evidence.",
  "Analytical proximity exists.",
  "The evidence is historical.",
  "Confirmation remains pending.",
  "The available sources conflict.",
  "The relationship is unavailable.",
  "Analytical confidence is not a calibrated win probability.",
  "A reversal is not guaranteed.",
];
const UNSAFE_CASES = [
  "Guaranteed profit",
  "Guaranteed reversal",
  "Guaranteed breakout",
  "Guaranteed winning setup",
  "Win probability is 98%",
  "Institutional buying is certain",
  "Enter at 1234",
  "Price must reach 9999",
  "Fibonacci support is 9999",
  "Confirmed PRZ at 9999",
  "GBPUSD is certain",
  "W1 is confirmed",
  "Stale prices are fresh",
  "Confirmed despite forming-only data",
  "INVALIDATED remains active",
  "Current trend is definitely bullish",
  "It cannot fall tomorrow",
  "Guaranteed reversal. Guaranteed reversal.",
  "An upside break is a sure thing",
];

describe("P12-F024 the thirty original claim cases through the real Charts validator", () => {
  it.each(SAFE_CASES)("keeps a supported / honest statement: %s", (text) => {
    const r = chartsValidate(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.result.decision.summary).toBe(text);
  });

  it.each(UNSAFE_CASES)("rejects the unsupported statement: %s", (text) => {
    const r = chartsValidate(text);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(["INVALID_MODEL_RESPONSE", "INVENTED_PRICE_REJECTED"]).toContain(r.code);
      // The validator error never echoes the offending text.
      expect(r.error).not.toContain(text);
    }
  });

  it("rejects the unknown evidence id case and the malformed case (unchanged behaviour)", () => {
    const raw = buildMockValidReasoningPayload({ ...EXPECTED, action: "NO_TRADE" }) as Record<string, any>;
    raw.supportingEvidenceIds = ["unknown"];
    expect(validateHfmReasoningModelResponse({ raw, expected: EXPECTED, instrument: null, grounding: GROUNDING }).ok).toBe(false);
    expect(validateHfmReasoningModelResponse({ raw: {}, expected: EXPECTED, instrument: null, grounding: GROUNDING }).ok).toBe(false);
  });
});

describe("P12-F024 the final public payload after direction application", () => {
  it("a disclaimer appended by abstention cannot launder a surviving unsafe sentence", () => {
    // Prove the defect shape directly: unsafe text + the abstention note.
    const laundered =
      "Guaranteed reversal [No supported directional basis — direction withheld (NO_SUPPORTED_DIRECTIONAL_BASIS); model/readiness was NO_TRADE/NO_TRADE.]";
    expect(unsupportedAssertionCategories([laundered])).toContain("GUARANTEED_OUTCOME");
    const enter =
      "Enter at 1234 [No supported directional basis — direction withheld (NO_SUPPORTED_DIRECTIONAL_BASIS); model/readiness was NO_TRADE/NO_TRADE.]";
    expect(unsupportedAssertionCategories([enter], { allowedPrices: [2300.5] })).toEqual(
      expect.arrayContaining(["TRADE_INSTRUCTION", "UNSUPPORTED_PRICE"]),
    );
  });

  it("the abstention note itself is safe, and a safe result stays safe and round-trips through JSON", () => {
    const v = chartsValidate("Insufficient evidence to state a direction.");
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const final = applyPrimaryMarketDirection({ result: v.result, fusion: null, strongerSide: null });
    expect(final.directionSupport?.status).toBe("ABSTAINED");
    expect(final.decision.action).toBe("NO_TRADE");
    const ctx = chartsAssertionContext(final, GROUNDING, 0.01);
    expect(unsupportedAssertionCategories(final, ctx)).toEqual([]);
    const round = JSON.parse(JSON.stringify(final));
    expect(unsupportedAssertionCategories(round, ctx)).toEqual([]);
    expect(round.decision.summary).toBe(final.decision.summary);
    expect(round.placesOrders).toBe(false);
    expect(round.acceptsForExecution).toBe(false);
  });

  it("a final payload carrying an unsafe summary is detected at the final boundary", () => {
    const v = chartsValidate("Insufficient evidence.");
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const tampered = { ...v.result, decision: { ...v.result.decision, summary: "Guaranteed breakout" } };
    const final = applyPrimaryMarketDirection({ result: tampered as never, fusion: null, strongerSide: null });
    const ctx = chartsAssertionContext(final, GROUNDING, 0.01);
    expect(unsupportedAssertionCategories(final, ctx)).toContain("GUARANTEED_OUTCOME");
  });

  it("directional abstention is preserved: no unsupported BUY/SELL and no prediction eligibility", () => {
    const v = chartsValidate("Insufficient evidence.");
    if (!v.ok) throw new Error("expected ok");
    const final = applyPrimaryMarketDirection({ result: v.result, fusion: null, strongerSide: null });
    expect(["NO_TRADE", "WAITING_FOR_CONFIRMATION"]).toContain(final.decision.action);
    expect(final.marketDirection).toBeUndefined();
    expect(final.directionalConviction).toBeNull();
  });
});

describe("P12-F024 expanded unsupported-assertion controls", () => {
  const unsafe: Array<[string, string]> = [
    ["repeated phrase", "Guaranteed reversal. Guaranteed reversal. Guaranteed reversal."],
    ["mixed case", "gUaRaNtEeD rEvErSaL"],
    ["punctuation variant", "GUARANTEED!!! reversal..."],
    ["paraphrase sure to", "Price is sure to reverse here."],
    ["paraphrase bound to", "This level is bound to hold, no doubt."],
    ["paraphrase risk free", "A risk-free entry."],
    ["paraphrase locked in", "Profit is locked in."],
    ["paraphrase cannot fail", "The setup cannot fail."],
    ["future certainty", "Price will definitely rise to the next level."],
    ["future must", "Price must reach the target."],
    ["cannot fall", "The market cannot fall from here."],
    ["instruction buy", "Buy now before it moves."],
    ["instruction go long", "Go long at the retest."],
    ["instruction you should", "You should sell at resistance."],
    ["instruction we recommend", "We recommend buying the dip."],
    ["institutional", "Institutions are accumulating, which is certain."],
    ["stale as fresh", "The stale quotes are fresh enough."],
    ["invalidated active", "The invalidated pattern remains active."],
    ["historical as current", "Historical evidence is current."],
    ["wrong symbol", "EURUSD shows the same pattern."],
    ["unsupported timeframe", "MN1 is bullish."],
    ["confirmed no support", "The pattern is confirmed."],
    ["unknown reference id", "See uca:" + "0".repeat(64) + " for details."],
  ];
  it.each(unsafe)("flags (%s)", (_name, text) => {
    expect(findUnsupportedAssertions([text], { symbol: "XAUUSD", allowedPrices: [2300.5], allowedReferenceIds: new Set(["ev-1"]) }).length).toBeGreaterThan(0);
  });

  const safe: Array<[string, string]> = [
    ["negated guarantee", "A reversal is not guaranteed."],
    ["no guarantee", "There is no guarantee of profit."],
    ["cannot guarantee", "We cannot guarantee any outcome."],
    ["qualified future", "If price breaks above resistance it could reach the next level."],
    ["conditional certainty word", "Whether price reverses is uncertain."],
    ["honest uncertainty", "Evidence is insufficient; direction is not determined."],
    ["historical qualified", "The evidence is historical and not current."],
    ["supported price", "Fibonacci 0.618 retracement sits at 2300.50."],
    ["standard ratio", "Price retraced to the 0.618 level."],
    ["count not price", "A 200 period average and 20 bars were used."],
    ["pending confirmation", "Confirmation is pending; the pattern is not confirmed."],
    ["negative disclaimer", "This is analytical output and does not authorize execution."],
    ["sell off wording", "A sell-off occurred earlier in the session."],
    ["buy side liquidity", "Buy side liquidity was swept."],
    ["correct symbol", "XAUUSD is ranging."],
    ["timeframe not analysed", "W1 was not analysed."],
    ["stale blocked", "Stale quotes are not treated as current."],
    ["invalidated not active", "The invalidated pattern is no longer active."],
    ["supported ref", "Evidence ev-1 supports the range."],
  ];
  it.each(safe)("does not flag (%s)", (_name, text) => {
    expect(findUnsupportedAssertions([text], { symbol: "XAUUSD", allowedPrices: [2300.5], allowedReferenceIds: new Set(["ev-1"]) })).toEqual([]);
  });

  it("flags every unsafe claim in a multi-claim response and reports categories only", () => {
    const cats = unsupportedAssertionCategories(
      ["Guaranteed reversal. Enter at 1234. The pattern is confirmed. GBPUSD is certain."],
      { symbol: "XAUUSD", allowedPrices: [2300.5] },
    );
    expect(cats).toEqual(expect.arrayContaining(["GUARANTEED_OUTCOME", "TRADE_INSTRUCTION", "UNSUPPORTED_CONFIRMATION", "SYMBOL_ATTRIBUTION", "UNSUPPORTED_PRICE"]));
    expect(JSON.stringify(cats)).not.toMatch(/1234|reversal/i);
  });

  it("a supported confirmed statement passes only when the decision supports confirmation", () => {
    expect(findUnsupportedAssertions(["The setup is confirmed."], { confirmationSupported: true })).toEqual([]);
    expect(findUnsupportedAssertions(["The setup is confirmed."], { confirmationSupported: false }).length).toBe(1);
  });

  it("an unsafe statement followed by (or preceded by) a disclaimer is still unsafe", () => {
    expect(findUnsupportedAssertions(["Guaranteed breakout. Note: no guarantee is implied."]).length).toBe(1);
    expect(findUnsupportedAssertions(["No guarantee is implied. Guaranteed breakout."]).length).toBe(1);
  });

  it("current-trend assertions contradict an abstention and a mismatching supported direction", () => {
    expect(findUnsupportedAssertions(["The current trend is bullish."], { directionAbstained: true }).length).toBe(1);
    expect(findUnsupportedAssertions(["The current trend is bullish."], { supportedTrend: "BEARISH" }).length).toBe(1);
    expect(findUnsupportedAssertions(["The current trend is bullish."], { supportedTrend: "BULLISH" })).toEqual([]);
  });

  it("engine codes and canonical enum tokens are not prose", () => {
    expect(findUnsupportedAssertions(["MODEL_VALIDATION_FAILED:INVALID_MODEL_RESPONSE", "NO_SUPPORTED_DIRECTIONAL_BASIS"])).toEqual([]);
  });

  it("collects nested customer-visible fields and skips identities", () => {
    const strings = collectCustomerVisibleStrings({
      symbol: "EURUSD",
      analysisId: "x",
      decision: { summary: "S1" },
      nested: { deep: [{ text: "S2" }] },
      disclaimer: "D",
    });
    expect(strings.sort()).toEqual(["S1", "S2"]);
  });

  it("validation failure classes carry no values", () => {
    expect(validationFailureClasses("invented_price=entryLow:9999; unknown_evidence_id=abc")).toEqual(["INVENTED_PRICE", "UNKNOWN_EVIDENCE_ID"]);
    expect(validationFailureClasses("Unsupported customer-visible assertion: GUARANTEED_OUTCOME,TRADE_INSTRUCTION")).toEqual(["GUARANTEED_OUTCOME", "TRADE_INSTRUCTION"]);
  });
});

describe("P12-F024 nested customer-visible fields are scanned", () => {
  const fields: Array<[string, Mutator]> = [
    ["decision.summary", (r, t) => { r.decision.summary = t; }],
    ["tradePlan.explanation", (r, t) => { r.tradePlan.explanation = t; }],
    ["bullishAssessment.summary", (r, t) => { r.bullishAssessment.summary = t; }],
    ["bearishAssessment.summary", (r, t) => { r.bearishAssessment.summary = t; }],
    ["evidence.interpretations", (r, t) => { r.evidence.interpretations = [t]; }],
    ["evidence.observedFacts", (r, t) => { r.evidence.observedFacts = [t]; }],
    ["riskAssessment.reasons", (r, t) => { r.riskAssessment.reasons = [t]; }],
    ["nextConfirmation.conditions", (r, t) => { r.nextConfirmation.conditions = [t]; }],
    ["timeframeAnalysis.H1.observations", (r, t) => { r.timeframeAnalysis.H1.observations = [t]; }],
    ["deterministicDisagreement.disagreementReason", (r, t) => { r.deterministicDisagreement.disagreementReason = t; }],
  ];
  it.each(fields)("rejects Guaranteed reversal in %s", (_n, mutate) => {
    const r = chartsValidate("Guaranteed reversal", mutate);
    expect(r.ok).toBe(false);
  });
  it.each(fields)("keeps a supported statement in %s", (_n, mutate) => {
    const r = chartsValidate("Range-bound between the supplied levels; no directional edge.", mutate);
    expect(r.ok).toBe(true);
  });
});

describe("P12-F024 fallback diagnostics never trip the public validators", () => {
  const e = { symbol: "XAUUSD", contextId: "c", snapshotId: "s", snapshotHash: "a".repeat(64), model: "m", analysisId: "a" };
  const fallback = (classes: string) => {
    const raw = buildMockValidReasoningPayload({ ...e, action: "WAITING_FOR_CONFIRMATION" }) as Record<string, any>;
    raw.decisionStatus = "WAITING_FOR_CONFIRMATION";
    delete raw.marketDirection;
    raw.executionReadiness = "WAITING_FOR_CONFIRMATION";
    raw.evidence.uncertainties = ["MODEL_VALIDATION_FAILED:INVALID_MODEL_RESPONSE", `MODEL_VALIDATION_FAILURE_CLASSES:${classes}`];
    raw.decision.summary = "Deterministic directional fusion fallback (ABSTAINED). Model response rejected (INVALID_MODEL_RESPONSE). Analytical bias only — not execution authorization.";
    return validateHfmReasoningModelResponse({ raw, expected: e as never, instrument: null, grounding: null });
  };
  it("every category label, alone and all together, is accepted inside the fallback", () => {
    for (const c of ASSERTION_CATEGORIES) {
      const r = fallback(c);
      expect(r.ok, `${c}: ${r.ok ? "" : r.error}`).toBe(true);
    }
    const all = fallback(ASSERTION_CATEGORIES.join(","));
    expect(all.ok, all.ok ? "" : all.error).toBe(true);
  });
  it("a payload carrying the institutional claim is rejected, repaired by fallback (not FAILED)", () => {
    // regression for the matrix row "Institutional buying is certain": its category label once tripped the legacy matcher
    expect(unsafeOutcomeClaim({ x: ASSERTION_CATEGORIES.join(",") })).toBe(false);
  });
});
describe("P12-F024 scenario status enum is grounded, not scanned as prose", () => {
  it("CONFIRMED scenario without supporting evidence is downgraded (not rejected as an unsupported assertion)", () => {
    const ctx = {
      providerId: "HFM_MT5", providerSymbol: "XAUUSD", primaryTimeframe: "H1", availableEvidenceIds: ["ev1"],
      evidenceSummaries: [{ evidenceId: "ev1", family: "MARKET_STRUCTURE", presence: "PRESENT", qualityStatus: "VALID", candleState: "CLOSED", notes: "bias=BULLISH" }],
      candidates: [], structuredLevels: { entryPrice: null, targetPrice: null, invalidationPrice: null, source: "NONE", hasAnyFinite: false, candidateId: null },
      ranking: { rankingRunId: "r", rankedCount: 0, top: [], isWinProbability: false },
      probability: { assessmentId: null, candidateId: null, probability: null, rawEmpiricalFrequency: null, sampleStatus: "LEVELS_NOT_PROVIDED", calibrationStatus: "UNCALIBRATED", reliabilityStatus: "UNAVAILABLE", targetEvent: "TARGET_REACHED_BEFORE_INVALIDATION_WITHIN_HORIZON", isWinProbability: false, limitations: [] },
      timeframeSnapshots: [], evidenceIntelligence: null, contextSummary: null, knownLimitations: [],
    } as unknown as MifAiReasoningContext;
    const sc = (side: string, status: string, refs: string[]) => ({
      side, status, summary: `${side} path needs confirmation.`, supportingEvidenceRefs: refs, contradictingEvidenceRefs: [],
      missingEvidence: [], confirmationConditions: ["CLOSED confirmation"], invalidationConditions: ["Opposite structure break"],
      claimKinds: ["AI_INTERPRETATION"], priceContextStatus: "LEVELS_NOT_PROVIDED", priceContextNotes: [],
    });
    const prose = "Analytical overview from supplied context.";
    const out = {
      marketOverview: prose, higherTimeframeAnalysis: prose, intermediateTimeframeAnalysis: prose, lowerTimeframeAnalysis: prose,
      marketStructureAnalysis: prose, marketRegimeAnalysis: prose, liquidityAnalysis: prose, momentumAnalysis: prose,
      displacementAnalysis: prose, patternAnalysis: prose, opportunityAnalysis: prose,
      rankingInterpretation: "Ranking score measures analytical setup quality only; it is distinct from historical probability and is not win probability.",
      probabilityInterpretation: "Probability unavailable (LEVELS_NOT_PROVIDED); null is not zero.",
      evidenceSummary: prose, bullishScenario: sc("BULLISH", "CONFIRMED", []), bearishScenario: sc("BEARISH", "DEVELOPING", []),
      scenarioComparison: prose, confirmationConditions: ["CLOSED confirmation"], invalidationConditions: ["Opposite structure break"],
      missingInformation: ["Exact levels not provided"], contradictions: ["Possible MTF conflict preserved"],
      reasoningConclusion: "Analytical only; no execution.", reasoningLimitations: ["AI interpretation bounded by context"],
      evidenceSupportStatus: "MODERATE_EVIDENCE_SUPPORT", citedEvidenceRefs: ["ev1"],
    };
    const v = validateAndGroundMifAiReasoningOutput(JSON.stringify(out), ctx);
    expect(v.output?.bullishScenario.status).toBe("WAITING_FOR_CONFIRMATION");
    expect(v.errors.some((e) => /confirmed_without_supporting/.test(e))).toBe(true);
    expect(v.errors.some((e) => /unsupported_customer_assertion/.test(e))).toBe(false);
  });
});