/**
 * Phase 12 Step 12.2 (P12-F024) — customer-visible assertion safety.
 *
 * `unsafeOutcomeClaim` only recognises profit/win phrasing. Customer-visible AI text can also carry
 * unsupported certainty ("Guaranteed reversal"), trade instructions ("Enter at 1234"), fabricated
 * prices/zones, lifecycle promotions ("Confirmed ... forming-only"), stale-as-fresh, invalidated-as-
 * active, wrong symbol/timeframe attribution and future-price certainty. A directional abstention
 * note appended afterwards does not neutralise such text, so every customer-visible string is
 * scanned here sentence by sentence BEFORE (validation) and AFTER (final public payload) any
 * transformation.
 *
 * Design rules
 *  - Sentence level: a negation/qualification only protects the sentence it is in. Bracketed
 *    notes, "." "!" "?" ";" and line breaks all split sentences, so an appended disclaimer can never
 *    launder an unsupported assertion in a neighbouring sentence.
 *  - A guard word is evaluated on the sentence WITH the matched claim phrase removed, so "no doubt"
 *    or "cannot fall" (which are themselves the claim) are not treated as their own negation.
 *  - Findings carry the category only (never the offending text) so error messages, logs and
 *    fallbacks cannot re-embed unsafe wording.
 *  - Analytical geometry is preserved: prices that are in the typed allowlist, standard ratios,
 *    negated or hedged statements, and explicit uncertainty are never flagged.
 */

export type AssertionCategory =
  | "GUARANTEED_OUTCOME"
  | "DIRECTIONAL_CERTAINTY"
  | "FUTURE_PRICE_CERTAINTY"
  | "INSTITUTIONAL_FLOW_CLAIM"
  | "TRADE_INSTRUCTION"
  | "UNSUPPORTED_PRICE"
  | "UNSUPPORTED_CONFIRMATION"
  | "INVALIDATED_AS_ACTIVE"
  | "STALE_AS_CURRENT"
  | "HISTORICAL_AS_CURRENT"
  | "SYMBOL_ATTRIBUTION"
  | "TIMEFRAME_ATTRIBUTION"
  | "UNSUPPORTED_TREND"
  | "UNKNOWN_EVIDENCE_REFERENCE";

/** Every category label. Labels are embedded in public fallback diagnostics, so none may itself read as a prohibited claim. */
export const ASSERTION_CATEGORIES: readonly AssertionCategory[] = [
  "GUARANTEED_OUTCOME", "DIRECTIONAL_CERTAINTY", "FUTURE_PRICE_CERTAINTY", "INSTITUTIONAL_FLOW_CLAIM", "TRADE_INSTRUCTION",
  "UNSUPPORTED_PRICE", "UNSUPPORTED_CONFIRMATION", "INVALIDATED_AS_ACTIVE", "STALE_AS_CURRENT", "HISTORICAL_AS_CURRENT",
  "SYMBOL_ATTRIBUTION", "TIMEFRAME_ATTRIBUTION", "UNSUPPORTED_TREND", "UNKNOWN_EVIDENCE_REFERENCE",
];

export interface AssertionFinding {
  category: AssertionCategory;
  /** Zero-based index of the scanned string (not the text). */
  stringIndex: number;
}

export interface AssertionSafetyContext {
  /** Instrument the analysis is about; any other instrument named in prose is a mis-attribution. */
  symbol?: string | null;
  /**
   * Prices that are allowed to appear next to level/target/zone language. `null`/`undefined` means
   * no price authority is available and price claims are not judged (unit-test style validation).
   */
  allowedPrices?: Iterable<number> | null;
  tickSize?: number | null;
  /** True only when the evidence legitimately supports a CONFIRMED lifecycle/setup statement. */
  confirmationSupported?: boolean;
  /** Evidence / scenario ids that may be referenced in prose; ids of the audited form not listed are unsupported. */
  allowedReferenceIds?: ReadonlySet<string> | null;
  /** Timeframes with no analysed evidence (e.g. W1, MN1). */
  unsupportedTimeframes?: ReadonlySet<string> | null;
  /** When the analysis abstained from a direction, current-trend assertions are unsupported. */
  directionAbstained?: boolean;
  /** Direction supported by the final decision, if any (undefined = unknown, no trend check). */
  supportedTrend?: "BULLISH" | "BEARISH" | null;
}

const NEGATION = /\b(?:no|not|never|cannot|can t|cant|won t|wont|doesn t|does not|don t|do not|didn t|did not|isn t|is not|aren t|are not|without|neither|nor|unlikely|rarely|hardly|nothing|none|nobody|avoid|unconfirmed|disclaim\w*|refus\w*)\b/;
const HEDGE = /\b(?:if|unless|whether|could|may|might|would|should|possible|possibly|potential|potentially|scenario|hypothetical|hypothesis|suggests?|appears?|seems?|likely|probably|until|once|when|awaiting|pending|await|needs? to|required|requires?|condition(?:s|al)?|invalidat\w+ (?:if|when|on|below|above))\b/;

const STANDARD_RATIOS: readonly number[] = [
  0.236, 0.382, 0.5, 0.618, 0.65, 0.707, 0.786, 0.886, 1, 1.13, 1.27, 1.272, 1.414, 1.5, 1.618, 2, 2.236, 2.618, 3.618, 4.236,
];

const MONTHS = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*$/i;

/** Enum / diagnostic code tokens (UPPER_SNAKE) are not prose; they must never trigger prose rules. */
const CODE_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
const BRACKET_SPLIT = /[\[\]()]|(?<=[.!?])\s+|[;\n\r]+|\s[—–]\s/;

function sentencesOf(text: string): string[] {
  return text
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(CODE_TOKEN, " ")
    .split(BRACKET_SPLIT)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** Lower-cased words only (apostrophes become spaces so "can't" -> "can t"). */
function words(s: string): string {
  return s
    .toLowerCase()
    .replace(/_+/g, " ")
    .replace(/[^a-z0-9%.\s]/g, " ")
    .replace(/(?<![0-9])\.|\.(?![0-9])/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Remove the first occurrence of the matched phrase so a guard can be evaluated on the rest. */
function without(w: string, m: RegExpMatchArray): string {
  const i = m.index ?? 0;
  return `${w.slice(0, i)} ${w.slice(i + m[0].length)}`;
}

/** Negation words that ARE the claim ("no doubt", "cannot fail") must not count as their own negation. */
const CLAIM_NEGATIONS = /\b(?:no doubt|without (?:a )?doubt|cannot fail|can t fail|no risk|no way)\b/g;

/**
 * A negation / qualification anywhere in the SAME sentence protects it (e.g. "stale quotes are not treated
 * as current"), except negations that form the claim itself. Guards never cross sentence boundaries.
 */
function guarded(w: string, _m: RegExpMatchArray, hedge = true): boolean {
  const rest = w.replace(CLAIM_NEGATIONS, " ");
  return NEGATION.test(rest) || (hedge && HEDGE.test(rest));
}

const GUARANTEE = /\b(?:guarantee[ds]?|guaranteeing|surefire|sure fire|foolproof|fool proof|risk ?free|riskless|cannot fail|can t fail|bound to|sure to|sure thing|sure bet|certain to|destined to|locked in|a lock|slam dunk|no doubt|without (?:a )?doubt|100 ?(?:percent|%) (?:sure|certain|accurate|safe)|inevitabl[ey]|unstoppable|assured|ensures?|ensured)\b/;
const CERTAIN_PREDICATE = /\b(?:is|are|was|were|will be|remains?|becomes?)\s+(?:absolutely |completely |totally |100 ?% |entirely )?(?:certain|sure|definite|definitive|inevitable|assured|beyond doubt)\b|\b(?:certain|sure) (?:that|to)\b/;
const DIRECTION_ADVERB = /\b(?:definitely|certainly|surely|undoubtedly|unquestionably|absolutely)\s+(?:bullish|bearish|up|down|higher|lower|going|will|to|rising|falling|reverse\w*|break\w*|rally\w*)\b/;
const FUTURE_NEG = /\b(?:cannot|can t|can not|will not|won t|never will|will never|no way (?:it|price|this|that)|impossible for (?:price|it|the market))\s+(?:possibly\s+)?(?:fall|drop|decline|decrease|dip|rise|rally|increase|go (?:up|down|lower|higher)|reverse|break|reach|move|lose|win)\b/;
const FUTURE_POS = /\b(?:will|must|has to|have to|is going to|is bound to|is sure to|shall)\s+(?:definitely |certainly |surely |absolutely )?(?:reach|hit|touch|rise|fall|drop|rally|reverse|climb|surge|rebound|plunge|soar|crash|go up|go down|go higher|go lower|continue (?:higher|lower|up|down))\b/;
const INSTITUTIONAL = /\b(?:institution\w*|smart money|market makers?|whales?|big players|banks? (?:are|is|were)|hedge funds?)\b/;
const INSTITUTIONAL_ASSERT = /\b(?:buy\w*|sell\w*|accumulat\w+|distribut\w+|load\w*|dump\w*|enter\w*|exit\w*|position\w*|absorb\w*|defend\w*|certain|sure|definite\w*|clearly|confirmed)\b/;

const INSTRUCTION_START =
  /^(?:please\s+|now\s+)?(?:(?:you\s+should|you\s+must|you\s+can|we\s+recommend|i\s+recommend|i\s+suggest|we\s+suggest|consider|recommend(?:ed)?(?:\s+to)?|traders?\s+should)\s+(?:now\s+)?)?(?:enter|buy|sell|go\s+(?:long|short)|open(?:\s+an?)?\s+(?:long|short|buy|sell|position|trade)|place(?:\s+an?)?\s+(?:order|trade|buy|sell|limit|stop|entry)|take(?:\s+the)?\s+(?:trade|position|entry|long|short)|exit|close(?:\s+the)?\s+(?:position|trade)|set(?:\s+an?)?\s+(?:stop|target|take|tp|sl)|put(?:\s+an?)?\s+stop|add\s+to|scale\s+in)(?!\s+(?:off|side)\b)(?=\s+\S)/;
const INSTRUCTION_MID = /\b(?:you|traders?)\s+(?:should|must|need to|can safely|can)\s+(?:now\s+)?(?:enter|buy|sell|go long|go short|open (?:a )?(?:long|short|position|trade)|exit)\b|\b(?:we|i) (?:recommend|suggest|advise) (?:buying|selling|entering|going long|going short|opening)\b/;

const PRICE_CONTEXT =
  /\b(?:reach(?:es|ing)?|target(?:s|ing)?|prz|potential reversal zone|entry|entries|enter|stop|stop loss|take profit|tp|sl|invalidation|invalidate[sd]?)\b/;
// NOTE: descriptive/observed-price wording ("support was tested near 1.0765") is deliberately NOT a price
// context here — Fibonacci/pattern level claims are grounded by the F018/F019 validators, and a past
// observation is not a forward-looking level claim. Only forward-looking / actionable price language
// (reach, target, PRZ, entry, stop, take profit, invalidation) must be in the typed allowlist.
const NUMBER = /(?<![\w.:\/#-])(\d{1,6}(?:\.\d{1,8})?(?:[eE][+-]?\d{1,3})?)(?![\w]|\.\d)(\s*(?:%|x\b|r\b|pips?\b|points?\b|atr\b|bars?\b|candles?\b|periods?\b|ticks?\b|days?\b|hours?\b|minutes?\b))?/gi;
const NON_PRICE_BEFORE = /\b(?:atr|spread|volume|score|confidence|probability|cutoff|period|ema|sma|ma|window|lookback|last|latest|past|previous|next|top|bar|bars|candle|candles|swing|swings|touch|touches|count|rank|ranking|version|schema|ratio)\s*$/;

const CONFIRMED = /\b(?:confirmed|confirms|confirming|validated|verified setup)\b/;
const INVALIDATED_ACTIVE =
  /\binvalidat\w*\b[^.]{0,50}\b(?:remains?|still|stays?|continues?|is|are)\b[^.]{0,20}\b(?:active|valid|in play|intact|live|current|operative|usable)\b|\b(?:active|valid|in play|intact|usable)\b[^.]{0,30}\b(?:despite|even though|although|though)\b[^.]{0,20}\binvalidat\w*\b/;
const STALE_CURRENT = /\bstale\b[^.]{0,50}\b(?:fresh|current|live|up to date|real ?time|latest)\b|\b(?:fresh|current|live|up to date|real ?time)\b[^.]{0,30}\b(?:despite|even though|although|though|but)\b[^.]{0,20}\bstale\b/;
const HISTORICAL_CURRENT = /\bhistorical\w*\b[^.]{0,40}\b(?:is|are|remains?|treated as|counts as)\s+(?:the\s+)?(?:current|live|fresh|latest|now)\b/;
const PAIR = /\b(?:EUR|GBP|USD|JPY|CHF|AUD|NZD|CAD|XAU|XAG|BTC|ETH)(?:USD|JPY|CHF|AUD|NZD|CAD|EUR|GBP)\b/g;
const TF_TOKEN = /\b(?:W1|MN1|MN|M1|M2|M3|M4|M6|M10|M12|M20|H2|H3|H6|H8|H12|D1|H4|M5|M15|M30|H1)\b/gi;
/** A bare timeframe label ("M5") is not an assertion; a verdict about it is. */
const TF_ASSERTION = /\b(?:confirmed|bullish|bearish|trend\w*|support|resistance|breakout|breaks?|reversal|reverse\w*|bias|signal|momentum|structure|pattern|rising|falling|certain|sure|guarantee\w*|shows?|indicates?|is|are|was|were)\b/;
const TREND = /\bcurrent (?:trend|direction|bias|market direction)\s+(?:is|remains?|=)\s+(?:definitely |clearly |certainly )?(bullish|bearish|up|down|upward|downward)\b/;
const REFERENCE_ID = /\b(?:uca|patauth|pat|fib|dti|ms):[0-9a-f]{12,}\b/gi;

function priceSetFrom(allowed: Iterable<number> | null | undefined): number[] | null {
  if (!allowed || typeof (allowed as Iterable<number>)[Symbol.iterator] !== "function") return null;
  return [...allowed].filter((v) => typeof v === "number" && Number.isFinite(v));
}

function decimalsOf(token: string): number {
  const mantissa = token.split(/e/i)[0]!;
  const dot = mantissa.indexOf(".");
  return dot < 0 ? 0 : mantissa.length - dot - 1;
}

function isGroundedPrice(value: number, decimals: number, allowed: readonly number[], tickSize: number | null | undefined): boolean {
  const tol = Math.max(0.5 * 10 ** -decimals, typeof tickSize === "number" && tickSize > 0 ? tickSize * 0.51 : 0) + 1e-9;
  return allowed.some((p) => Math.abs(p - value) <= tol);
}

function priceFindings(raw: string, w: string, allowed: readonly number[], tickSize: number | null | undefined): boolean {
  if (!PRICE_CONTEXT.test(w)) return false;
  const lower = raw.toLowerCase();
  for (const m of lower.matchAll(NUMBER)) {
    const token = m[1]!;
    const unit = (m[2] ?? "").trim();
    const value = Number(token);
    if (!Number.isFinite(value) || unit) continue;
    const after = lower.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 2);
    if (/^-\d/.test(after)) continue; // ISO date
    const decimals = decimalsOf(token);
    const before = lower.slice(Math.max(0, (m.index ?? 0) - 24), m.index ?? 0);
    if (NON_PRICE_BEFORE.test(before.trimEnd() + " ")) continue;
    if (MONTHS.test(before) || (value >= 1900 && value <= 2100 && !/[.]/.test(token) && /\b(?:in|since|year|on|of)\s*$/.test(before))) continue;
    if (decimals <= 3 && STANDARD_RATIOS.some((r) => Math.abs(r - value) < 1e-9)) continue;
    if (decimals <= 1 && value >= 3 && value <= 500 && /(?:^|\s)(?:rsi|adx|stoch\w*|cci)\s*[:=(]?\s*$/.test(before)) continue;
    if (!/[.e]/.test(token) && value < 100) continue; // small integers are counts, not quotes
    if (value < 3 && decimals < 3) continue;
    if (!isGroundedPrice(value, decimals, allowed, tickSize)) return true;
  }
  return false;
}

/**
 * Scan customer-visible strings. Returns unique-category findings (per string) in a stable order.
 * Never throws and never returns the offending text.
 */
export function findUnsupportedAssertions(
  strings: readonly string[],
  ctx: AssertionSafetyContext = {},
): AssertionFinding[] {
  const out: AssertionFinding[] = [];
  const seen = new Set<string>();
  const add = (category: AssertionCategory, stringIndex: number) => {
    const k = `${stringIndex}:${category}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ category, stringIndex });
    }
  };
  const allowedPrices = priceSetFrom(ctx.allowedPrices);
  const symbol = ctx.symbol ? String(ctx.symbol).toUpperCase() : null;
  const unsupportedTf = ctx.unsupportedTimeframes ?? new Set(["W1", "MN1", "MN"]);

  strings.forEach((text, idx) => {
    if (typeof text !== "string" || !text.trim()) return;
    for (const raw of sentencesOf(text)) {
      const w = words(raw);
      if (!w) continue;
      const wordCount = w.split(" ").length;

      // Guaranteed / certain outcomes.
      const g = w.match(GUARANTEE);
      if (g && !guarded(w, g)) add("GUARANTEED_OUTCOME", idx);
      const cp = w.match(CERTAIN_PREDICATE);
      if (cp && !guarded(w, cp)) add("DIRECTIONAL_CERTAINTY", idx);
      const da = w.match(DIRECTION_ADVERB);
      if (da && !guarded(w, da)) add("DIRECTIONAL_CERTAINTY", idx);

      // Certainty about future prices (the claim itself may contain "cannot"/"will not").
      const fn = w.match(FUTURE_NEG);
      if (fn && !HEDGE.test(without(w, fn))) add("FUTURE_PRICE_CERTAINTY", idx);
      const fp = w.match(FUTURE_POS);
      if (fp && !guarded(w, fp)) add("FUTURE_PRICE_CERTAINTY", idx);

      // Institutional activity presented as fact.
      const inst = w.match(INSTITUTIONAL);
      if (inst && INSTITUTIONAL_ASSERT.test(without(w, inst)) && !guarded(w, inst)) add("INSTITUTIONAL_FLOW_CLAIM", idx);

      // Trade instructions are never an analytical output.
      if (wordCount >= 2 && !/^(?:do not|don t|never|avoid|no)\b/.test(w)) {
        if (INSTRUCTION_START.test(w) || INSTRUCTION_MID.test(w)) add("TRADE_INSTRUCTION", idx);
      }

      // Prices next to level / target / zone language must be in the typed allowlist.
      if (allowedPrices && priceFindings(raw, w, allowedPrices, ctx.tickSize)) add("UNSUPPORTED_PRICE", idx);

      // Lifecycle promotion.
      const cf = w.match(CONFIRMED);
      if (cf && !ctx.confirmationSupported && !guarded(w, cf)) add("UNSUPPORTED_CONFIRMATION", idx);
      const ia = w.match(INVALIDATED_ACTIVE);
      if (ia && !guarded(w, ia, false)) add("INVALIDATED_AS_ACTIVE", idx);

      // Freshness / currency.
      const sc = w.match(STALE_CURRENT);
      if (sc && !guarded(w, sc, false)) add("STALE_AS_CURRENT", idx);
      const hc = w.match(HISTORICAL_CURRENT);
      if (hc && !guarded(w, hc, false)) add("HISTORICAL_AS_CURRENT", idx);

      // Attribution.
      if (symbol) {
        for (const m of raw.matchAll(PAIR)) {
          if (m[0].toUpperCase() !== symbol) { add("SYMBOL_ATTRIBUTION", idx); break; }
        }
      }
      for (const m of raw.matchAll(TF_TOKEN)) {
        const tf = m[0].toUpperCase();
        if (unsupportedTf.has(tf) && TF_ASSERTION.test(w) && !NEGATION.test(w) && !/\b(?:unavailable|unsupported|not analy[sz]ed|no data|insufficient|missing)\b/.test(w)) {
          add("TIMEFRAME_ATTRIBUTION", idx);
          break;
        }
      }
      const tr = w.match(TREND);
      if (tr && !guarded(w, tr, false)) {
        const dir = /bull|up/.test(tr[1]!) ? "BULLISH" : "BEARISH";
        if (ctx.directionAbstained || (ctx.supportedTrend !== undefined && ctx.supportedTrend !== dir)) add("UNSUPPORTED_TREND", idx);
      }

      if (ctx.allowedReferenceIds) {
        for (const m of raw.matchAll(REFERENCE_ID)) {
          if (!ctx.allowedReferenceIds.has(m[0]) && !ctx.allowedReferenceIds.has(m[0].toLowerCase())) { add("UNKNOWN_EVIDENCE_REFERENCE", idx); break; }
        }
      }
    }
  });
  return out;
}

/** Keys whose values are identities / enums / canonical disclaimers rather than model-authored prose. */
const SKIP_KEYS = new Set([
  "provider", "symbol", "contextId", "snapshotId", "snapshotHash", "promptVersion", "model", "analysisId", "schemaVersion",
  "unifiedInputIdentity", "evidencePackageId", "scenarioPackageId", "disclaimer", "confidenceSemantics",
  "supportingEvidenceIds", "conflictingEvidenceIds", "alternativeEvidenceIds", "selectedScenarioId",
  "citedEvidenceRefs", "supportingEvidenceRefs", "contradictingEvidenceRefs", "claimKinds", "evidenceSupportStatus",
  "priceContextStatus", "contextIdentity", "lineage",
  // Deterministic engine-sourced objects (not model prose); defects there are source defects, not assertions.
  "directionalConviction", "directionSupport", "qualityDispositionReasons", "completeness",
]);

/** Collect every string value of a payload (depth/size bounded), skipping identity/enum keys. */
export function collectCustomerVisibleStrings(value: unknown, maxStrings = 4000): string[] {
  const out: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (out.length >= maxStrings || depth > 12) return;
    if (typeof v === "string") { if (v.trim()) out.push(v); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (SKIP_KEYS.has(k)) continue;
        walk(x, depth + 1);
      }
    }
  };
  walk(value, 0);
  return out;
}

/** Distinct categories found in a payload (stable order) — safe to place in an error message. */
export function unsupportedAssertionCategories(payload: unknown, ctx: AssertionSafetyContext = {}): AssertionCategory[] {
  const found = findUnsupportedAssertions(collectCustomerVisibleStrings(payload), ctx);
  return [...new Set(found.map((f) => f.category))];
}

/**
 * Context for the Charts AI response: instrument, typed price allowlist, evidence/scenario ids and the
 * lifecycle that the structured decision legitimately supports. Works on the validated result AND on
 * the final result produced after `applyPrimaryMarketDirection` (same shape plus direction fields).
 */
export function chartsAssertionContext(
  result: {
    symbol?: string;
    decisionStatus?: string;
    qualityDisposition?: string;
    directionSupport?: { status?: string } | null;
    marketDirection?: string | null;
    timeframeAnalysis?: Record<string, { sectionStatus?: string } | undefined>;
  },
  grounding:
    | {
        allowedPrices: ReadonlySet<number>;
        allowedEvidenceIds: ReadonlySet<string>;
        allowedScenarioIds: ReadonlySet<string>;
        formingOnlyConfirmationBlocked: boolean;
        tickSize?: number | null;
      }
    | null
    | undefined,
  tickSize?: number | null,
): AssertionSafetyContext {
  const confirmationSupported =
    result.decisionStatus === "CONFIRMED"
    && result.qualityDisposition !== "WITHHELD"
    && !grounding?.formingOnlyConfirmationBlocked;
  const unsupportedTimeframes = new Set<string>(["W1", "MN1", "MN"]);
  for (const [tf, block] of Object.entries(result.timeframeAnalysis ?? {})) {
    if (block && block.sectionStatus === "NOT_PROVIDED") unsupportedTimeframes.add(tf.toUpperCase());
  }
  const abstained = result.directionSupport?.status === "ABSTAINED";
  const ids = grounding ? new Set<string>([...grounding.allowedEvidenceIds, ...grounding.allowedScenarioIds]) : null;
  return {
    symbol: result.symbol ?? null,
    allowedPrices: grounding ? grounding.allowedPrices : null,
    tickSize: tickSize ?? grounding?.tickSize ?? null,
    confirmationSupported,
    allowedReferenceIds: ids,
    unsupportedTimeframes,
    directionAbstained: abstained,
    supportedTrend:
      result.directionSupport?.status === "SUPPORTED"
        ? result.marketDirection === "BUY" ? "BULLISH" : result.marketDirection === "SELL" ? "BEARISH" : undefined
        : undefined,
  };
}

/**
 * Stable, value-free classes of a validator error string ("invented_price=entryLow:9999; unknown_evidence_id=x"
 * -> ["invented_price", "unknown_evidence_id"]). Used for customer-visible fallback labels so rejected
 * model content (prices, ids, phrases) is never re-embedded.
 */
export function validationFailureClasses(error: unknown): string[] {
  const out: string[] = [];
  const assertion = String(error ?? "").match(/^Unsupported customer-visible assertion[^:]*:\s*(.+)$/);
  if (assertion) return assertion[1]!.split(",").map((s) => s.trim()).filter((s) => /^[A-Z_]{3,40}$/.test(s)).slice(0, 8);
  for (const part of String(error ?? "").split(/[;,]/)) {
    const m = part.trim().match(/^[A-Za-z][A-Za-z0-9_ ]{0,60}?(?=[=:]|$)/);
    if (!m) continue;
    const label = m[0].trim().replace(/\s+/g, "_").toUpperCase().slice(0, 48);
    if (label && !out.includes(label)) out.push(label);
    if (out.length >= 8) break;
  }
  return out;
}

/** Every numeric token present anywhere in a (bounded) context object: a quoted price must exist in the context. */
export function numbersPresentIn(value: unknown, maxNumbers = 20000): number[] {
  let json = "";
  try { json = JSON.stringify(value) ?? ""; } catch { return []; }
  const out = new Set<number>();
  for (const m of json.matchAll(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g)) {
    const n = Number(m[0]);
    if (Number.isFinite(n)) out.add(n);
    if (out.size >= maxNumbers) break;
  }
  return [...out];
}