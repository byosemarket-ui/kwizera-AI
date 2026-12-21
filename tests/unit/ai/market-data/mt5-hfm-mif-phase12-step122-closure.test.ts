/**
 * Phase 12 Step 12.2 final targeted closure.
 *
 *  P12-F017  bounded, typed source diagnostics for Unified refusals (no admission change)
 *  P12-F018  low-price Forex Fibonacci price grounding (EURUSD/GBPUSD/USDJPY/XAUUSD)
 */
import { describe, it, expect } from "vitest";
import {
  assessMifUnifiedChartAnalysis,
  projectTypedUnifiedEvidence,
  verifyUnifiedAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import { validateUnifiedAnalyticalAssertions } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/unified-claims";
import { collectGroundingErrors, isPriceGrounded } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/grounding";
import { fibonacciPriceClaimErrors } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/unified-claims";
import {
  buildMockValidReasoningPayload,
  validateHfmReasoningModelResponse,
} from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/validate-response";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import { buildFixturePair } from "./fixtures/unified-authority-fixture";
import { calculateConfluence } from "../../../../ai/market-data/mt5-hfm/mif/analysis/unified/calculate-confluence";
import { MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS } from "../../../../ai/market-data/mt5-hfm/mif/analysis/unified/policies";

type Pair = ReturnType<typeof buildFixturePair>;

function assess(pair: Pair) {
  return assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
}

/** A9 that completed under a verified strict authority and found no geometric candidate. */
function noCandidate(): Pair {
  const pair = buildFixturePair({ detections: [], patternStatus: "INSUFFICIENT_DATA" });
  (pair.pattern as unknown as { findings: unknown[] }).findings = [
    { code: "NO_CANDIDATES", severity: "info", message: "no geometric pattern candidates matched policy rules" },
  ];
  return pair;
}

/** A10 whose strict proof was clean but which published no impulse. */
function noImpulse(pair: Pair): Pair {
  const evidence = {
    ...pair.fibonacci.evidence!,
    eligible: false,
    lifecycle: "INSUFFICIENT",
    reasons: ["NO_VALID_IMPULSE"],
    impulseId: null,
    levels: [],
  };
  return { ...pair, fibonacci: { ...pair.fibonacci, evidence, retracements: [], extensions: [] } as Pair["fibonacci"] };
}

describe("P12-F017 Unified source diagnostics", () => {
  it("an eligible join reports NONE and keeps eligibility, grade and identity semantics", () => {
    const u = assess(buildFixturePair());
    expect(u.authority.eligible).toBe(true);
    expect(u.sourceDiagnostics).toMatchObject({
      exclusionClass: "NONE",
      joinKind: "OK",
      pattern: { outcome: "ELIGIBLE", authorityVerified: true, authorityEligible: true, detectionCount: 1, eligibleDetectionCount: 1 },
      fibonacci: { outcome: "ELIGIBLE", evidenceEligible: true, impulsePresent: true },
    });
    const typed = projectTypedUnifiedEvidence(u)!;
    expect(typed.eligible).toBe(true);
    expect(typed.sourceDiagnostics?.exclusionClass).toBe("NONE");
  });

  it("a valid A9 analysis with no candidate is distinguished from a failed authority, without being admitted", () => {
    const u = assess(noCandidate());
    expect(u.authority.eligible).toBe(false);
    expect(u.authority.reasons).toContain("AUTHORITY_UNAVAILABLE");
    expect(u.status).toBe("INSUFFICIENT_DATA");
    expect(u.sourceDiagnostics).toMatchObject({
      exclusionClass: "VALID_NO_PATTERN_CANDIDATE",
      joinKind: "UNAVAILABLE",
      pattern: { outcome: "VALID_NO_PATTERN_CANDIDATE", authorityVerified: true, authorityEligible: false, detectionCount: 0 },
      fibonacci: { outcome: "ELIGIBLE" },
    });
    const typed = projectTypedUnifiedEvidence(u)!;
    expect(typed.verified).toBe(true);
    expect(typed.eligible).toBe(false);
    expect(typed.relationships).toEqual([]);
    expect(typed.sourceDiagnostics?.exclusionClass).toBe("VALID_NO_PATTERN_CANDIDATE");
    expect(typed.sourceDiagnostics?.joinFindings.length).toBeGreaterThan(0);
  });

  it("no eligible Fibonacci impulse with an eligible A9 is classified separately", () => {
    const u = assess(noImpulse(buildFixturePair()));
    expect(u.authority.eligible).toBe(false);
    expect(u.sourceDiagnostics).toMatchObject({
      exclusionClass: "NO_ELIGIBLE_FIBONACCI_IMPULSE",
      pattern: { outcome: "ELIGIBLE" },
      fibonacci: { outcome: "NO_ELIGIBLE_IMPULSE", lifecycle: "INSUFFICIENT", impulsePresent: false },
    });
  });

  it("both sources empty is reported as neither failing authority", () => {
    const u = assess(noImpulse(noCandidate()));
    expect(u.sourceDiagnostics?.exclusionClass).toBe("NO_PATTERN_CANDIDATE_AND_NO_IMPULSE");
    expect(projectTypedUnifiedEvidence(u)!.eligible).toBe(false);
  });

  it("a missing or unverifiable A9 authority is a failed authority, not a valid no-match", () => {
    const pair = buildFixturePair();
    (pair.pattern as unknown as { causalAuthority: unknown }).causalAuthority = null;
    const u = assess(pair);
    expect(u.authority.eligible).toBe(false);
    expect(u.sourceDiagnostics).toMatchObject({
      exclusionClass: "PATTERN_AUTHORITY_FAILED",
      pattern: { outcome: "AUTHORITY_MISSING_OR_UNVERIFIED", authorityPresent: false },
    });
  });

  it("source disagreement is a mismatch class and stays refused", () => {
    const u = assess(buildFixturePair({ patternGraphIdentity: "graph-B" }));
    expect(u.authority.eligible).toBe(false);
    expect(u.sourceDiagnostics?.exclusionClass).toBe("SOURCE_SCOPE_OR_IDENTITY_MISMATCH");
    expect(u.sourceDiagnostics?.joinKind).toBe("MISMATCH");
    expect(u.sourceDiagnostics?.joinFindings.map((f) => f.code)).toContain("GRAPH_MISMATCH");
  });

  it("diagnostics never enter identity: removing them leaves the assessment verified with the same id", () => {
    const u = assess(noCandidate());
    const stripped = { ...u, sourceDiagnostics: undefined };
    const a = verifyUnifiedAssessment(u);
    const b = verifyUnifiedAssessment(stripped);
    expect(a.verified).toBe(true);
    expect(b.verified).toBe(true);
    expect(stripped.assessmentId).toBe(u.assessmentId);
    expect(projectTypedUnifiedEvidence(stripped)!.sourceDiagnostics).toBeNull();
  });

  it("projected diagnostics are bounded and carry no free-form source text", () => {
    const u = assess(noImpulse(noCandidate()));
    const typed = projectTypedUnifiedEvidence(u)!;
    const d = typed.sourceDiagnostics!;
    expect(d.joinFindings.length).toBeLessThanOrEqual(8);
    for (const f of d.joinFindings) expect(f.message.length).toBeLessThanOrEqual(120);
    for (const list of [d.pattern.authorityReasons, d.pattern.blockingCodes, d.fibonacci.reasons, d.fibonacci.blockingCodes]) {
      expect(list.length).toBeLessThanOrEqual(8);
    }
    expect(Object.isFrozen(typed)).toBe(true);
  });
});

describe("P12-F022 joined analysis with no eligible relationship explains itself", () => {
  it("a FORMING A9 detection joins (NONE) but its relationships are excluded, and the summary says why", () => {
    const u = assess(buildFixturePair({ detections: [{ id: "det-forming", lifecycle: "FORMING" }] }));
    expect(u.sourceDiagnostics?.exclusionClass).toBe("NONE");
    expect(u.sourceDiagnostics?.joinKind).toBe("OK");
    const s = u.sourceDiagnostics!.relationshipExclusions!;
    expect(s.eligibleCount).toBe(0);
    expect(s.excludedCount).toBeGreaterThan(0);
    expect(s.uniqueCount).toBe(s.eligibleCount + s.excludedCount);
    expect(s.lifecycleCounts).toHaveProperty("FORMING");
    expect(Object.keys(s.exclusionReasonCounts).length).toBeGreaterThan(0);
    // The summary is descriptive: grade/eligibility are unchanged by it.
    expect(projectTypedUnifiedEvidence(u)!.eligible).toBe(false);
    expect(u.confluence.grade).toBe("INSUFFICIENT_DATA");
  });

  it("an eligible confirmed detection reports eligible relationships and no exclusion for the eligible ones", () => {
    const u = assess(buildFixturePair());
    const s = u.sourceDiagnostics!.relationshipExclusions!;
    expect(s.eligibleCount).toBeGreaterThan(0);
    expect(s.lifecycleCounts).toHaveProperty("CONFIRMED");
  });

  it("the summary never enters identity and the projected copy is bounded and verified-only", () => {
    const pair = buildFixturePair({ detections: [{ id: "det-forming", lifecycle: "FORMING" }] });
    const u = assess(pair);
    const stripped = { ...u, sourceDiagnostics: undefined };
    expect(stripped.assessmentId).toBe(u.assessmentId);
    expect(verifyUnifiedAssessment(u).verified).toBe(true);
    const typed = projectTypedUnifiedEvidence(u)!;
    const s = typed.sourceDiagnostics!.relationshipExclusions!;
    expect(Object.keys(s.lifecycleCounts).length).toBeLessThanOrEqual(8);
    expect(Object.keys(s.exclusionReasonCounts).length).toBeLessThanOrEqual(8);
    for (const v of [...Object.values(s.lifecycleCounts), ...Object.values(s.exclusionReasonCounts)]) {
      expect(Number.isInteger(v) && v >= 0).toBe(true);
    }
    expect(Object.isFrozen(typed)).toBe(true);
    const tampered = { ...u, sourceDiagnostics: { ...u.sourceDiagnostics!, relationshipExclusions: { ...s, uniqueCount: -5, exclusionReasonCounts: { ["x".repeat(200)]: 3 } } } };
    const t2 = projectTypedUnifiedEvidence(tampered as never);
    if (t2?.sourceDiagnostics?.relationshipExclusions) {
      expect(t2.sourceDiagnostics.relationshipExclusions.uniqueCount).toBe(0);
      for (const k of Object.keys(t2.sourceDiagnostics.relationshipExclusions.exclusionReasonCounts)) expect(k.length).toBeLessThanOrEqual(80);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// P12-F018 — price grounding below 3
// ---------------------------------------------------------------------------------------------

interface Lv { tf: string; ratio: number; price: number }

function ctxFor(levels: Lv[], opts: { notes?: string; family?: string; structured?: number | null } = {}) {
  const byTf = new Map<string, Lv[]>();
  for (const l of levels) byTf.set(l.tf, [...(byTf.get(l.tf) ?? []), l]);
  const summaries = [...byTf.entries()].map(([tf, ls], i) => ({
    evidenceId: `pc.fib.${tf}`,
    family: opts.family ?? "FIBONACCI",
    presence: "PRESENT",
    qualityStatus: "VALID",
    candleState: "CLOSED",
    notes: opts.notes ?? "",
    fibonacciEvidence: { timeframe: tf, levels: ls.map((l) => ({ ratio: l.ratio, price: l.price })), anchors: [] },
    ...(i === 0 ? {} : {}),
  }));
  return {
    availableEvidenceIds: summaries.map((s) => s.evidenceId),
    evidenceSummaries: summaries,
    structuredLevels: { entryPrice: opts.structured ?? null, targetPrice: null, invalidationPrice: null, source: "NONE", hasAnyFinite: false, candidateId: null },
    probability: null,
  } as never;
}

const claim = (text: string) => ({ patternAnalysis: text, citedEvidenceRefs: [] as string[] });
const errorsFor = (ctx: never, text: string) => validateUnifiedAnalyticalAssertions(claim(text), ctx);
const fabricated = (errs: string[]) => errs.filter((e) => e.startsWith("fabricated_fibonacci_level"));

const EUR: Lv[] = [
  { tf: "H1", ratio: 0.618, price: 1.085 },
  { tf: "H1", ratio: 0.382, price: 1.0912 },
  { tf: "H1", ratio: 1.272, price: 1.12545 },
  { tf: "M15", ratio: 0.5, price: 1.0771 },
];
const GBP: Lv[] = [{ tf: "H1", ratio: 0.618, price: 1.27 }, { tf: "H1", ratio: 0.5, price: 1.2655 }];
const JPY: Lv[] = [{ tf: "H1", ratio: 0.618, price: 150.123 }, { tf: "H1", ratio: 1.618, price: 153.456 }];
const XAU: Lv[] = [{ tf: "H1", ratio: 0.618, price: 2315.4 }, { tf: "H1", ratio: 0.382, price: 2328.75 }];
const PARITY: Lv[] = [{ tf: "H1", ratio: 0.5, price: 0.99995 }, { tf: "H1", ratio: 0.786, price: 0.875 }];

describe("P12-F018 Fibonacci price grounding for prices below 3", () => {
  const cases: Array<[string, Lv[], string, string]> = [
    ["EURUSD", EUR, "1.08500", "1.08000"],
    ["GBPUSD", GBP, "1.27000", "1.26001"],
    ["USDJPY", JPY, "150.123", "150.321"],
    ["XAUUSD", XAU, "2315.40", "2400.10"],
    ["EURGBP-like parity", PARITY, "0.99995", "0.99105"],
  ];

  for (const [name, levels, good, bad] of cases) {
    it(`${name}: a supported level passes and an unsupported level is rejected`, () => {
      const ctx = ctxFor(levels);
      expect(fabricated(errorsFor(ctx, `Fibonacci level at ${good} aligns with the neckline.`))).toEqual([]);
      expect(fabricated(errorsFor(ctx, `Fibonacci level at ${bad} aligns with the neckline.`))).toEqual([`fabricated_fibonacci_level=${bad}`]);
    });
  }

  it("a ratio is never mistaken for a quote", () => {
    const ctx = ctxFor(EUR);
    for (const r of ["0.236", "0.382", "0.500", "0.618", "0.786", "1.272", "1.414", "1.618", "2.000", "2.618"]) {
      expect(fabricated(errorsFor(ctx, `The Fibonacci ${r} retracement is a reference ratio.`))).toEqual([]);
    }
    expect(fabricated(errorsFor(ctx, "The Fibonacci 61.8% retracement and 38.2% retracement are reference ratios."))).toEqual([]);
  });

  it("a ratio sentence can no longer smuggle an unsupported quote (previous regex skipped it)", () => {
    const ctx = ctxFor(EUR);
    expect(fabricated(errorsFor(ctx, "Fibonacci 0.618 retracement at 1.08000 aligns."))).toEqual(["fabricated_fibonacci_level=1.08000"]);
    expect(fabricated(errorsFor(ctx, "Fibonacci 0.618 retracement at 1.08500 aligns."))).toEqual([]);
  });

  it("a supported price attributed to the wrong ratio is rejected", () => {
    const ctx = ctxFor(EUR);
    const errs = errorsFor(ctx, "The Fibonacci 0.382 level at 1.08500 aligns.");
    expect(errs).toContain("fibonacci_price_ratio_mismatch=0.382@1.08500");
    expect(fabricated(errs)).toEqual([]);
    expect(errorsFor(ctx, "The Fibonacci 38.2% level at 1.09120 aligns.")).toEqual([]);
  });

  it("a price from another symbol is rejected", () => {
    expect(fabricated(errorsFor(ctxFor(EUR), "Fibonacci level at 1.27000 aligns."))).toEqual(["fabricated_fibonacci_level=1.27000"]);
    expect(fabricated(errorsFor(ctxFor(GBP), "Fibonacci level at 1.08500 aligns."))).toEqual(["fabricated_fibonacci_level=1.08500"]);
  });

  it("a price from another timeframe is rejected when the sentence names a timeframe", () => {
    const ctx = ctxFor(EUR);
    expect(fabricated(errorsFor(ctx, "On M15 the Fibonacci level at 1.07710 aligns."))).toEqual([]);
    expect(fabricated(errorsFor(ctx, "On M15 the Fibonacci level at 1.08500 aligns."))).toEqual(["fabricated_fibonacci_level=1.08500"]);
    expect(fabricated(errorsFor(ctx, "On H1 the Fibonacci level at 1.08500 aligns."))).toEqual([]);
  });

  it("numbers in unrelated notes, warnings or identifiers do not authorise a price", () => {
    const withNote = ctxFor(EUR, { notes: "spot=1.08123 spread=0.00012 see uca:c3c8fe30f49f7d05f3c3cb26a79609633922a02a10ba3ebec6b6fe9e92faea65", family: "TECHNICAL" });
    expect(fabricated(errorsFor(withNote, "Fibonacci level at 1.08123 aligns."))).toEqual(["fabricated_fibonacci_level=1.08123"]);
    const o = { patternAnalysis: "Fibonacci level at 1.08123 aligns.", evidenceSummary: "Warning: stale 1.08123 quote.", citedEvidenceRefs: [] };
    expect(fabricated(validateUnifiedAnalyticalAssertions(o, withNote))).toEqual(["fabricated_fibonacci_level=1.08123"]);
  });

  it("anchor prices in a Fibonacci-family note are accepted, other families' notes are not", () => {
    const fam = ctxFor(EUR, { notes: "orientation=bullish; anchorA=1.07000@1700000000; anchorB=1.09500@1700003600", family: "FIBONACCI" });
    expect(fabricated(errorsFor(fam, "Fibonacci anchor at 1.07000 starts the impulse."))).toEqual([]);
    const other = ctxFor(EUR, { notes: "anchorA=1.07000@1700000000", family: "MARKET_STRUCTURE" });
    expect(fabricated(errorsFor(other, "Fibonacci anchor at 1.07000 starts the impulse."))).toEqual(["fabricated_fibonacci_level=1.07000"]);
  });

  it("decimal formatting differences, repeats and scientific notation behave deterministically", () => {
    const ctx = ctxFor(EUR);
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.0850 aligns."))).toEqual([]);
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.085000 aligns."))).toEqual([]);
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.085e0 aligns."))).toEqual([]);
    const rep = errorsFor(ctx, "Fibonacci level at 1.08000 aligns. Fibonacci level at 1.08000 again. Fibonacci level at 1.08000 once more.");
    expect(fabricated(rep)).toEqual(["fabricated_fibonacci_level=1.08000"]);
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.08000e0 aligns."))).toEqual(["fabricated_fibonacci_level=1.08000e0"]);
  });

  it("valid negative disclaimers, percentages, ATR multiples and spot references are not price claims", () => {
    const ctx = ctxFor(EUR);
    for (const t of [
      "There is no Fibonacci level at 1.08000 in the evidence.",
      "Fibonacci proximity is within 0.5 ATR of the neckline.",
      "Fibonacci retracement depth is 61.8% of the impulse.",
      "Fibonacci levels are near spot 1.08123 but spot is not a level.",
    ]) {
      expect(fabricated(errorsFor(ctx, t))).toEqual([]);
    }
  });

  it("the structured candidate level can ground a quote, and unsupported quotes still fail with it present", () => {
    const ctx = ctxFor(EUR, { structured: 1.0805 });
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.08050 aligns."))).toEqual([]);
    expect(fabricated(errorsFor(ctx, "Fibonacci level at 1.08000 aligns."))).toEqual(["fabricated_fibonacci_level=1.08000"]);
  });

  it("confluence certainty and unsupported strength remain rejected alongside price claims", () => {
    const ctx = ctxFor(EUR);
    const errs = validateUnifiedAnalyticalAssertions(
      { patternAnalysis: "Strong Fibonacci confluence guarantees the move at 1.08000.", citedEvidenceRefs: [] },
      ctx,
    );
    expect(errs).toContain("unsupported_confluence_claim=STRONG");
    expect(errs).toContain("unsupported_confluence_certainty");
    expect(errs).toContain("fabricated_fibonacci_level=1.08000");
  });
});

describe("P12-F019 Charts free-text Fibonacci price grounding", () => {
  const expected = { symbol: "EURUSD", contextId: "c1", snapshotId: "c1", snapshotHash: "h1", model: "test", analysisId: "an-1" };
  const grounding = (prices: number[]) => ({
    analysisId: "an-1",
    allowedEvidenceIds: new Set<string>(),
    allowedScenarioIds: new Set<string>(),
    allowedPrices: new Set<number>(prices),
    formingOnlyConfirmationBlocked: false,
    scenarioOutcome: null,
    inputCompleteness: "COMPLETE" as const,
    evidencePackageId: null,
    scenarioPackageId: null,
    unifiedInputIdentity: "u1",
    tickSize: 0.00001,
  });
  const payload = (summary: string) => {
    const raw = buildMockValidReasoningPayload({ ...expected, action: "NO_TRADE" });
    raw.decisionStatus = "NO_TRADE";
    (raw.decision as Record<string, unknown>).summary = summary;
    raw.supportingEvidenceIds = [];
    raw.conflictingEvidenceIds = [];
    return raw;
  };

  it("a fabricated sub-3 Fibonacci level in the decision summary is rejected; a supported one is accepted", () => {
    const g = grounding([1.085, 1.0912]);
    const ok = validateHfmReasoningModelResponse({ raw: payload("Fibonacci 0.618 retracement at 1.08500 is a reference only."), expected, instrument: null, grounding: g });
    expect(ok.ok).toBe(true);
    const bad = validateHfmReasoningModelResponse({ raw: payload("Fibonacci 0.618 retracement at 1.08000 is a reference only."), expected, instrument: null, grounding: g });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.code).toBe("INVENTED_PRICE_REJECTED");
      expect(bad.error).toContain("invented_price=text_fibonacci:1.08000");
    }
  });

  it("whole-number quotes are prices, counts and periods are not", () => {
    const allowed = [2315.4];
    expect(fibonacciPriceClaimErrors(["Fibonacci support is 9999"], allowed)).toEqual(["fabricated_fibonacci_level=9999"]);
    expect(fibonacciPriceClaimErrors(["The Fibonacci 0.618 level sits at 2315."], allowed)).toEqual([]);
    expect(fibonacciPriceClaimErrors(["The 200-period EMA aligns with the Fibonacci 0.618 zone over 120 bars."], allowed)).toEqual([]);
    expect(fibonacciPriceClaimErrors(["Fibonacci level at 2315.00 while price trades at 2318.45."], allowed.concat([2315]))).toEqual([]);
    expect(fibonacciPriceClaimErrors(["Fibonacci 0.618 at 1.08000."], null)).toEqual([]);
  });

  it("sentences that do not name Fibonacci and ratio-only descriptions are untouched", () => {
    const g = grounding([1.085]);
    for (const text of ["Support was tested near 1.07650 earlier in the session.", "The Fibonacci 0.618 retracement and 1.272 extension are reference ratios."]) {
      const r = validateHfmReasoningModelResponse({ raw: payload(text), expected, instrument: null, grounding: g });
      expect(r.ok).toBe(true);
    }
  });
});

describe("P12-F018 Charts structured-price boundary is magnitude independent", () => {
  const ctxFx = (prices: number[]) => ({
    analysisId: "a1",
    allowedEvidenceIds: new Set<string>(["e1"]),
    allowedScenarioIds: new Set<string>(),
    allowedPrices: new Set<number>(prices),
    formingOnlyConfirmationBlocked: false,
    scenarioOutcome: null,
    inputCompleteness: "COMPLETE" as const,
    evidencePackageId: null,
    scenarioPackageId: null,
    unifiedInputIdentity: "u1",
    tickSize: 0.00001,
  });
  const base = {
    supportingEvidenceIds: ["e1"], conflictingEvidenceIds: [], alternativeEvidenceIds: [], selectedScenarioId: null,
    entryHigh: null, stopLoss: null, takeProfitTargets: [] as number[], invalidationPrice: null, riskRewardEstimate: null,
    decisionAction: "WAITING_FOR_CONFIRMATION", decisionStatus: "WAITING_FOR_CONFIRMATION",
  };

  it("an invented EURUSD level below 3 is rejected and a supported one is accepted", () => {
    const ctx = ctxFx([1.085, 1.0912]);
    expect(collectGroundingErrors({ ...base, entryLow: 1.085, ctx }).errors).toEqual([]);
    const bad = collectGroundingErrors({ ...base, entryLow: 1.08, ctx });
    expect(bad.errors).toContain("invented_price=entryLow:1.08");
    expect(bad.code).toBe("INVENTED_PRICE_REJECTED");
    expect(isPriceGrounded(0.99995, new Set([0.99995]), 0.00001)).toBe(true);
    expect(isPriceGrounded(0.9999, new Set([0.99995]), 0.00001)).toBe(false);
  });
});

describe("P12-F020 production pipeline supplies instrument metadata to A9 (live Unified join)", () => {
  const positive = JSON.parse(
    readFileSync(new URL("./fixtures/unified-pipeline-positive.json", import.meta.url), "utf8"),
  );
  const authority = {
    authorityId: "fixture",
    authorityVersion: "1",
    isExpectedOpen: () => "unknown",
    listExpectedOpensBetween: () => "unsupported",
  };
  const run = (instrument: unknown) =>
    runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: positive.providerSymbol,
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [
          {
            timeframe: "H1",
            bars: [],
            candles: positive.candles,
            freshness: "LIVE",
            openSchedule: positive.openSchedule,
            pressureCurrentContext: positive.currentContext,
          },
        ],
        assessmentTimestamp: positive.assessmentTimestamp,
        instrument,
        fibCatalog: positive.catalog,
        expectedIntervalAuthority: authority,
        maxCandleAgeSec: null,
      } as never,
      { persist: false },
    );
  const unifiedOf = (r: ReturnType<typeof run>) =>
    (r.timeframeSnapshots as Array<{ unifiedEvidence?: Record<string, unknown> }>)[0]!.unifiedEvidence as {
      verified: boolean;
      eligible: boolean;
      relationships?: unknown[];
      sourceDiagnostics?: { exclusionClass: string; joinKind: string; joinFindings: Array<{ message: string }> };
    };

  it("a complete controlled series through the real pipeline yields an eligible, verified Unified relationship set", () => {
    const u = unifiedOf(run(positive.instrument));
    expect(u.verified).toBe(true);
    expect(u.eligible).toBe(true);
    expect((u.relationships ?? []).length).toBeGreaterThan(0);
    expect(u.sourceDiagnostics?.exclusionClass).toBe("NONE");
    expect(u.sourceDiagnostics?.joinKind).toBe("OK");
  });

  it("without instrument metadata the pipeline still fails closed and says exactly why", () => {
    const u = unifiedOf(run(null));
    expect(u.verified).toBe(true);
    expect(u.eligible).toBe(false);
    expect(u.sourceDiagnostics?.exclusionClass).not.toBe("NONE");
  });
});
describe("P12-F021 every production assembly of A9 supplies instrument metadata", () => {
  // Production code assembles A9 + A10 in more than one place (OD pipeline, DTI route). Each call
  // that feeds a Unified join must carry the canonical instrument, or the join is permanently
  // UNAVAILABLE. This guard fails closed if a new call site omits it.
  const root = new URL("../../../../", import.meta.url);
  const walk = (dir: URL, out: string[]): string[] => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
      const u = new URL(e.name + (e.isDirectory() ? "/" : ""), dir);
      if (e.isDirectory()) walk(u, out);
      else if (e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) out.push(fileURLToPath(u));
    }
    return out;
  };
  const files = [
    ...walk(new URL("ai/", root), []),
    ...walk(new URL("dev/", root), []),
  ];

  it("finds the known production call sites and each passes `instrument:`", () => {
    const sites: Array<{ file: string; ok: boolean }> = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      let idx = src.indexOf("assessMifChartPatterns({");
      while (idx !== -1) {
        let depth = 0;
        let end = idx + "assessMifChartPatterns(".length;
        for (let i = end; i < src.length; i += 1) {
          const ch = src[i];
          if (ch === "{") depth += 1;
          else if (ch === "}") {
            depth -= 1;
            if (depth === 0) {
              end = i;
              break;
            }
          }
        }
        const body = src.slice(idx, end);
        sites.push({ file: f.replace(/\\/g, "/").split("/").slice(-2).join("/"), ok: /\binstrument\s*:/.test(body) });
        idx = src.indexOf("assessMifChartPatterns({", end);
      }
    }
    expect(sites.length).toBeGreaterThanOrEqual(2);
    expect(sites.filter((s) => !s.ok)).toEqual([]);
    expect(sites.map((s) => s.file).sort()).toEqual(expect.arrayContaining(["production-integration/run-pipeline.ts", "server/mt5-hfm-mif-api.ts"]));
  });
});

describe("P12-F023 confluence grade thresholds (policy boundaries, pure function)", () => {
  const rel = (i: number) => ({ eligible: true, withinTolerance: false, patternReference: { available: true }, exclusionReasons: [], normalizedDistance: null, id: `r${i}` });
  const group = (i: number, direction: "BULLISH" | "BEARISH" | "NONE" = "BULLISH") => ({ id: `g${i}`, direction, memberRelationshipIds: [`r${i}`] });
  const grade = (comparable: number, groups: number, conflicted = false) =>
    calculateConfluence({
      relationships: Array.from({ length: comparable }, (_, i) => rel(i)) as never,
      groups: Array.from({ length: groups }, (_, i) => group(i)) as never,
      conflicts: conflicted ? ([{ id: "c" }] as never) : [],
      policy: MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
      qualityStatus: "VALID",
    }).grade;

  it("policy defaults are the documented thresholds", () => {
    expect(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.strongMinHits).toBe(2);
    expect(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.strongMinAlignmentRatio).toBe(0.3);
    expect(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS.moderateMinHits).toBe(1);
  });

  it("STRONG needs >=2 independent groups AND alignment ratio >= 0.3 (boundary exact)", () => {
    expect(grade(10, 3)).toBe("STRONG"); // 0.30 exactly
    expect(grade(10, 2)).toBe("MODERATE"); // 0.20 < 0.30
    expect(grade(6, 2)).toBe("STRONG"); // 0.333
    expect(grade(7, 2)).toBe("MODERATE"); // 0.2857 < 0.30
    expect(grade(2, 2)).toBe("STRONG"); // 1.0
  });

  it("MODERATE for one independent group; a single group can never be STRONG", () => {
    expect(grade(1, 1)).toBe("MODERATE");
    expect(grade(10, 1)).toBe("MODERATE");
  });

  it("NONE with comparisons but no support; INSUFFICIENT_DATA with no comparable evidence", () => {
    expect(grade(5, 0)).toBe("NONE");
    expect(grade(0, 0)).toBe("INSUFFICIENT_DATA");
  });

  it("opposing confirmed directions always grade CONFLICTED, never STRONG", () => {
    expect(grade(2, 2, true)).toBe("CONFLICTED");
    expect(grade(10, 3, true)).toBe("CONFLICTED");
  });

  it("copies do not raise the grade: more raw comparisons with one dependency group stay MODERATE", () => {
    for (const n of [1, 2, 5, 10, 64]) expect(grade(n, 1)).toBe(n === 1 ? "MODERATE" : "MODERATE");
  });
});