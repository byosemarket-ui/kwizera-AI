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
  family?: string;
  unifiedEvidence?: MifTypedUnifiedEvidence;
  fibonacciEvidence?: {
    timeframe?: string;
    levels?: readonly { ratio?: number | null; price?: number | null }[];
    anchors?: readonly { price?: number | null }[];
  };
  notes?: string;
}

/** Standard Fibonacci ratios. A decimal equal to one of these (<= 3 dp) is a ratio, not a quote. */
const STANDARD_RATIOS: readonly number[] = [
  0.236, 0.382, 0.5, 0.618, 0.65, 0.707, 0.786, 0.886, 1, 1.13, 1.27, 1.272, 1.414, 1.5, 1.618, 2, 2.236, 2.618, 3.618, 4.236,
];
const TIMEFRAME_RE = /\b(M1|M5|M15|M30|H1|H4|D1|W1|MN1)\b/g;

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

/**
 * P12-F018 — typed price authority. Only prices carried by typed evidence may ground a Fibonacci
 * price claim: Unified relationship prices, eligible Fibonacci level and anchor prices, and (for a
 * Fibonacci-family summary only) the anchor prices in its own producer notes, plus the structured
 * candidate levels. Numbers in unrelated notes, warnings or identifiers never authorise a price.
 * Prices are kept per timeframe so a price belonging to another timeframe is not accepted when the
 * sentence names a timeframe.
 */
const ratioKey = (r: number): number => Number(r.toFixed(6));

interface PriceAuthority {
  all: number[];
  byTimeframe: Map<string, number[]>;
  ratioPrices: Map<number, number[]>;
  ratios: number[];
}

function priceAuthority(ctx: MifAiReasoningContext): PriceAuthority {
  const all: number[] = [];
  const byTimeframe = new Map<string, number[]>();
  const ratioPrices = new Map<number, number[]>();
  const ratios: number[] = [];
  const push = (v: unknown, tf?: string | null, ratio?: number | null) => {
    if (typeof v !== "number" || !Number.isFinite(v)) return;
    all.push(v);
    if (tf) {
      const key = String(tf).toUpperCase();
      byTimeframe.set(key, [...(byTimeframe.get(key) ?? []), v]);
    }
    if (typeof ratio === "number" && Number.isFinite(ratio)) {
      const key = ratioKey(ratio);
      ratioPrices.set(key, [...(ratioPrices.get(key) ?? []), v]);
    }
  };
  for (const s of summaries(ctx)) {
    for (const r of s.unifiedEvidence?.relationships ?? []) {
      const tf = s.unifiedEvidence?.timeframe ?? null;
      push(r.patternPrice, tf);
      push(r.fibonacciPrice, tf, r.fibonacciRatio);
      if (typeof r.fibonacciRatio === "number" && Number.isFinite(r.fibonacciRatio)) ratios.push(r.fibonacciRatio);
    }
    const tf = s.fibonacciEvidence?.timeframe ?? s.unifiedEvidence?.timeframe ?? null;
    for (const l of s.fibonacciEvidence?.levels ?? []) {
      push(l.price, tf, l.ratio ?? null);
      if (typeof l.ratio === "number" && Number.isFinite(l.ratio)) ratios.push(l.ratio);
    }
    for (const a of s.fibonacciEvidence?.anchors ?? []) push(a.price, tf);
    if (String(s.family ?? "").toUpperCase() === "FIBONACCI") {
      for (const m of String(s.notes ?? "").matchAll(/\banchor[AB]=(-?\d+(?:\.\d+)?)@/g)) push(Number(m[1]), tf);
    }
  }
  push(ctx.structuredLevels?.entryPrice);
  push(ctx.structuredLevels?.targetPrice);
  push(ctx.structuredLevels?.invalidationPrice);
  return { all, byTimeframe, ratioPrices, ratios };
}

/** A quoted number matches a supported price when it is that price rounded to the quoted precision. */
const matchesPrice = (supported: number, quoted: number, decimals: number): boolean =>
  Math.abs(supported - quoted) <= 0.5 * 10 ** -decimals + 1e-12;

const decimalsOf = (token: string): number => {
  const mantissa = token.split(/e/i)[0]!;
  const dot = mantissa.indexOf(".");
  return dot < 0 ? 0 : mantissa.length - dot - 1;
};

function splitSentences(text: string): string[] {
  return text
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9])|[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const NUMBER_TOKEN = /(?<![\w.:\/-])(\d{1,6}(?:\.\d{1,8})?[eE][+-]?\d{1,3}|\d{1,6}\.\d{1,8}|\d{3,6})(?!\d|\.\d)(\s*(?:%|x\b|R\b|pips?\b|points?\b|ATR\b))?/gi;
/** A whole-number quote (e.g. gold "2315") is a price; counts/periods ("200-period", "20 bars") are not. */
const INTEGER_COUNT_CONTEXT = /^\s*-?\s*(?:period|days?|bars?|candles?|ema|sma|ma\b|ticks?|sessions?|weeks?|hours?|minutes?|swings?|touches|times)/i;
const NON_PRICE_CONTEXT = /\b(spot|current(?:ly)?|last|close[sd]?|bid|ask|entry|target|stop(?:[- ]?loss)?|invalidation|tp|sl|atr|spread|volume|score|confidence|probability|cutoff|trad(?:es|ing|ed)|quot(?:e|ed|ing)|now)\b[^\d]{0,14}$/i;
/** A different clause ("... while price trades at X") is not part of the Fibonacci statement. */
const CLAUSE_SPLIT = /\s+(?:while|whereas|but|although|though|however)\s+/i;

/** Returns Fibonacci / pattern price grounding errors for one sentence-bearing text. */
function priceErrors(text: string, authority: PriceAuthority, seen: Set<string>, errors: string[]): void {
  const ratioSet = [...STANDARD_RATIOS, ...authority.ratios];
  const isRatio = (n: number) => ratioSet.some((r) => Math.abs(r - n) < 1e-9);
  const push = (key: string) => {
    if (!seen.has(key)) { seen.add(key); errors.push(key); }
  };
  for (const sentence of splitSentences(text).flatMap((s) => s.split(CLAUSE_SPLIT))) {
    const mentionsFib = /\bfib(?:onacci)?\b/i.test(sentence);
    const mentionsConfluencePattern = /\bconfluence\b/i.test(sentence)
      && /\b(neckline|boundary|double (?:top|bottom)|triangle|head and shoulders|pattern)\b/i.test(sentence);
    if (!mentionsFib && !mentionsConfluencePattern) continue;
    const tfs = [...new Set([...sentence.matchAll(TIMEFRAME_RE)].map((m) => m[1]!.toUpperCase()))];
    const pool = tfs.length === 1 ? authority.byTimeframe.get(tfs[0]!) ?? [] : authority.all;
    const ratiosHere: number[] = [];
    const priceTokens: Array<{ raw: string; value: number; decimals: number }> = [];
    for (const m of sentence.matchAll(NUMBER_TOKEN)) {
      const raw = m[1]!;
      const unit = (m[2] ?? "").trim();
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      const decimals = decimalsOf(raw);
      const before = sentence.slice(Math.max(0, (m.index ?? 0) - 60), m.index ?? 0);
      if (NEGATION.test(before)) continue;
      if (unit === "%") {
        if (isRatio(value / 100)) ratiosHere.push(value / 100);
        continue;
      }
      if (unit) continue;
      if (!/[.eE]/.test(raw) && INTEGER_COUNT_CONTEXT.test(sentence.slice((m.index ?? 0) + m[0].length))) continue;
      if (decimals <= 3 && isRatio(value)) { ratiosHere.push(value); continue; }
      if (decimals <= 1 && isRatio(value / 100)) { ratiosHere.push(value / 100); continue; }
      if (NON_PRICE_CONTEXT.test(before)) continue;
      // A quote: >= 3, or carrying instrument precision (>= 3 decimals). Plain 1-2 dp values below 3
      // are neither ratios nor FX quotes (e.g. "0.5 ATR") and are left to other validators.
      if (value >= 3 || decimals >= 3) priceTokens.push({ raw, value, decimals });
    }
    for (const t of priceTokens) {
      if (!pool.some((p) => matchesPrice(p, t.value, t.decimals))) {
        push(`fabricated_fibonacci_level=${t.raw}`);
        continue;
      }
      if (mentionsFib && ratiosHere.length === 1) {
        const expected = authority.ratioPrices.get(ratioKey(ratiosHere[0]!));
        if (expected?.length && !expected.some((p) => matchesPrice(p, t.value, t.decimals))) {
          push(`fibonacci_price_ratio_mismatch=${ratiosHere[0]}@${t.raw}`);
        }
      }
    }
  }
}

/**
 * P12-F019 — the Charts final-response boundary validates structured prices only. This applies the
 * same Fibonacci price grounding to its free-text fields against the Charts allowlisted prices.
 * Returned keys are `fabricated_fibonacci_level=<quote>`.
 */
export function fibonacciPriceClaimErrors(texts: readonly string[], allowedPrices: Iterable<number> | null | undefined): string[] {
  // Without an allowlist there is no authority to compare against: no free-text price claim is judged.
  if (!allowedPrices || typeof (allowedPrices as Iterable<number>)[Symbol.iterator] !== "function") return [];
  const all = [...allowedPrices].filter((v) => typeof v === "number" && Number.isFinite(v));
  const authority: PriceAuthority = { all, byTimeframe: new Map(), ratioPrices: new Map(), ratios: [] };
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const t of texts) if (typeof t === "string" && t) priceErrors(t, authority, seen, errors);
  return errors;
}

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
  const authority = priceAuthority(ctx);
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
    priceErrors(text, authority, seen, errors);
  }
  return errors;
}
