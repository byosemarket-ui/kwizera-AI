/**
 * Phase 12 Step 12.2 (P12-F012) — grounding of AI analytical assertions about the Unified
 * A9 x A10 chart analysis.
 *
 * The model may only describe Fibonacci/pattern confluence to the degree that the typed, verified,
 * eligible Unified evidence supplied in the context supports it, and only when it cites that
 * evidence. It may not name Fibonacci prices that are not carried by the typed relationships /
 * Fibonacci evidence, and it may not present confluence as certainty.
 */
import type { MifTypedUnifiedEvidence } from "../analysis/unified/typed-unified-evidence.js";
import type { MifAiReasoningContext } from "./types.js";

type Strength = "STRONG" | "MODERATE" | "WEAK";

const NEGATION = /\b(no|not|without|lack(?:s|ing)?|absent|never|cannot|can't|isn't|aren't|nor|unavailable|insufficient)\b[^.;\n]{0,50}$/i;

interface Summary {
  evidenceId: string;
  unifiedEvidence?: MifTypedUnifiedEvidence;
  fibonacciEvidence?: { levels?: readonly { price?: number | null }[] };
  notes?: string;
}

function summaries(ctx: MifAiReasoningContext): Summary[] {
  return ctx.evidenceSummaries as unknown as Summary[];
}

function eligibleUnified(ctx: MifAiReasoningContext): Array<{ evidenceId: string; typed: MifTypedUnifiedEvidence }> {
  const out: Array<{ evidenceId: string; typed: MifTypedUnifiedEvidence }> = [];
  for (const s of summaries(ctx)) {
    const t = s.unifiedEvidence;
    if (t && t.verified && t.eligible && t.grade !== "CONFLICTED") out.push({ evidenceId: s.evidenceId, typed: t });
  }
  return out;
}

function allowedNumbers(ctx: MifAiReasoningContext): number[] {
  const nums: number[] = [];
  const push = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
  };
  for (const s of summaries(ctx)) {
    for (const r of s.unifiedEvidence?.relationships ?? []) {
      push(r.patternPrice);
      push(r.fibonacciPrice);
    }
    for (const l of s.fibonacciEvidence?.levels ?? []) push(l.price);
    for (const m of String(s.notes ?? "").matchAll(/-?\d+(?:\.\d+)?/g)) push(Number(m[0]));
  }
  push(ctx.structuredLevels?.entryPrice);
  push(ctx.structuredLevels?.targetPrice);
  push(ctx.structuredLevels?.invalidationPrice);
  return nums;
}

const near = (a: number, b: number): boolean =>
  Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-7);

function strengthRank(g: string): number {
  return g === "STRONG" ? 3 : g === "MODERATE" ? 2 : g === "WEAK" ? 1 : 0;
}

function textFields(o: Record<string, unknown>): string[] {
  const keys = ["patternAnalysis", "evidenceSummary", "reasoningConclusion", "scenarioComparison", "opportunityAnalysis", "marketOverview"];
  const out = keys.map((k) => (typeof o[k] === "string" ? (o[k] as string) : "")).filter(Boolean);
  for (const side of ["bullishScenario", "bearishScenario"]) {
    const sc = o[side];
    if (sc && typeof sc === "object" && typeof (sc as { summary?: unknown }).summary === "string") {
      out.push((sc as { summary: string }).summary);
    }
  }
  return out;
}

function citedIds(o: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  const add = (v: unknown) => {
    if (Array.isArray(v)) for (const x of v) ids.add(String(x));
  };
  add(o.citedEvidenceRefs);
  for (const side of ["bullishScenario", "bearishScenario"]) {
    const sc = o[side] as Record<string, unknown> | undefined;
    if (sc && typeof sc === "object") {
      add(sc.supportingEvidenceRefs);
      add(sc.contradictingEvidenceRefs);
    }
  }
  return ids;
}

/** Returns validation errors (empty when every Unified assertion is grounded). */
export function validateUnifiedAnalyticalAssertions(
  o: Record<string, unknown>,
  ctx: MifAiReasoningContext,
): string[] {
  const errors: string[] = [];
  const texts = textFields(o);
  if (!texts.length) return errors;
  const eligible = eligibleUnified(ctx);
  const cited = citedIds(o);
  const bestCitedRank = eligible
    .filter((e) => cited.has(e.evidenceId))
    .reduce((m, e) => Math.max(m, strengthRank(e.typed.grade)), 0);
  const strengthRe =
    /\b(strong|high|significant|powerful|moderate|weak)\s+(?:(?:fib(?:onacci)?|pattern)(?:\s*[\/-]\s*(?:fib(?:onacci)?|pattern))?\s+)?confluence\b|\bconfluence\s+(?:grade\s+)?(?:is|was|=|:)\s*(strong|moderate|weak|high)\b/gi;
  const certaintyRe = /\bconfluence\b[^.;\n]{0,30}\b(guarantee[sd]?|prove[sd]?|ensure[sd]?|confirm(?:s|ed)?\s+(?:the\s+)?(?:reversal|breakout|move|trade|entry))\b/gi;
  const priceRe = /\bfib(?:onacci)?\b[^.;\n]{0,40}?(?:at|=|:|@|near|level)\s*(\d{1,6}\.\d{1,6})\b/gi;
  const allowed = allowedNumbers(ctx);
  const seen = new Set<string>();

  for (const text of texts) {
    for (const m of text.matchAll(strengthRe)) {
      const before = text.slice(Math.max(0, (m.index ?? 0) - 60), m.index ?? 0);
      if (NEGATION.test(before)) continue;
      const word = String(m[1] ?? m[2] ?? "").toLowerCase();
      const need: Strength = word === "weak" ? "WEAK" : word === "moderate" ? "MODERATE" : "STRONG";
      if (bestCitedRank < strengthRank(need)) {
        const key = `unsupported_confluence_claim=${need}`;
        if (!seen.has(key)) { seen.add(key); errors.push(key); }
      }
    }
    for (const m of text.matchAll(certaintyRe)) {
      // Negation may precede "confluence" or sit between it and the certainty verb
      // ("Confluence does not guarantee ...").
      const end = (m.index ?? 0) + m[0].length - String(m[1] ?? "").length;
      const before = text.slice(Math.max(0, (m.index ?? 0) - 60), end);
      if (NEGATION.test(before)) continue;
      if (!seen.has("unsupported_confluence_certainty")) { seen.add("unsupported_confluence_certainty"); errors.push("unsupported_confluence_certainty"); }
    }
    for (const m of text.matchAll(priceRe)) {
      const n = Number(m[1]);
      if (!Number.isFinite(n) || n < 3) continue; // ratios / sub-3 FX quotes are not price-checked
      if (!allowed.some((a) => near(a, n))) {
        const key = `fabricated_fibonacci_level=${m[1]}`;
        if (!seen.has(key)) { seen.add(key); errors.push(key); }
      }
    }
  }
  return errors;
}
