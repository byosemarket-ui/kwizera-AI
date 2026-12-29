/**
 * P13-F037 — consumer-specific harmonic applicability.
 *
 * `projectTypedHarmonicEvidence` reports the source assessment in its own scope.
 * A consumer that evaluates that source inside another analytical context publishes
 * this projection instead: `eligible` (assessment and detections) is the EFFECTIVE
 * eligibility for that consumer, and `applicability.sourceEligible` retains the
 * original source eligibility for audit. The upstream assessment is never mutated.
 * Source lifecycle, geometry and causal times are retained unchanged.
 */
import { parseConsumerAsOfSec } from "../numerical-admission.js";
import { applicableHarmonicAssessment, harmonicDetectionEligible, harmonicDigest, verifiedHarmonicProof } from "./authority.js";
import { projectTypedHarmonicEvidence, type MifTypedHarmonicEvidence } from "./typed-harmonic-evidence.js";
import type { MifHarmonicAssessment, MifHarmonicDetection } from "./types.js";

export const MIF_HARMONIC_APPLICABILITY_CONTRACT = "HARMONIC_CONSUMER_APPLICABILITY_V1" as const;

export type HarmonicConsumer = "DTI" | "PRODUCTION_PIPELINE" | "MTF" | "OPPORTUNITY_DETECTION" | "UME" | "AI_CONTEXT";
type Scope = "LIVE" | "HISTORICAL_AS_OF";

export interface HarmonicConsumerContext {
  consumer: HarmonicConsumer;
  /** Omitted only by standalone adapters, which then evaluate the source in its own scope. */
  evaluationScope?: Scope;
  symbol?: string;
  timeframe?: string;
  assessmentTimestamp?: string;
  /** `undefined` means this consumer has no graph to compare; `null` means the graph is missing. */
  graphIdentity?: string | null;
  qualityInputIdentity?: string | null;
  qualityStatus?: string | null;
  stale?: boolean;
  /** Opportunity consumers act only on LIVE evidence. */
  liveOnly?: boolean;
  extraReasons?: readonly string[];
}

export interface MifHarmonicConsumerApplicability {
  contract: typeof MIF_HARMONIC_APPLICABILITY_CONTRACT;
  consumer: HarmonicConsumer;
  sourceAssessmentId: string | null;
  /** Eligibility published by the source engine in its own scope. Audit only. */
  sourceEligible: boolean;
  sourceLifecycle: string | null;
  sourceEvaluation: string | null;
  sourceCutoff: number | null;
  consumerEvaluation: Scope | null;
  decisionCutoff: number | null;
  graphBinding: "BOUND" | "MISSING" | "MISMATCH" | "NOT_EVALUATED";
  qualityBinding: "BOUND" | "MISSING" | "MISMATCH" | "NOT_APPLICABLE" | "NOT_EVALUATED";
  qualityInputIdentity: string | null;
  /** The source is authentic and belongs to this consumer's context. */
  applicable: boolean;
  effectiveEligible: boolean;
  directionalUse: "BULLISH" | "BEARISH" | "CONFLICT" | "NONE";
  /** Retained for audit or context only. Never a confirmed current harmonic. */
  referenceOnly: boolean;
  withholdingReasons: string[];
}

const norm = (v: unknown) => String(v ?? "").trim().toUpperCase();
const sec = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const dets = (a: MifHarmonicAssessment): MifHarmonicDetection[] => (Array.isArray(a.detections) ? a.detections : []);
const usable = (d: MifHarmonicDetection | undefined) => !!d && harmonicDetectionEligible(d);

function safely<T>(f: () => T, fallback: T): T {
  try { return f(); } catch { return fallback; }
}

/** Authenticity of the assessment against its proof, including non-eligible proofs. */
export function harmonicProofConsistent(a: MifHarmonicAssessment): boolean {
  return safely(() => {
    const e = a.evidence;
    if (!e || !verifiedHarmonicProof(e) || !Array.isArray(a.detections)) return false;
    if (a.contractId !== "kwizera.mif.harmonic-patterns.v2" || a.contractVersion !== "2.0.0"
      || a.engineId !== "mif-harmonic-patterns" || a.engineVersion !== "2.0.0") return false;
    if (e.assessmentId !== a.assessmentId || e.assessmentId !== "har:" + a.inputIdentity) return false;
    if (e.symbol !== a.providerSymbol || e.timeframe !== a.timeframe || e.status !== a.status) return false;
    if (harmonicDigest(e.quality) !== harmonicDigest(a.qualityRef)) return false;
    if (e.detectionCount !== a.detections.length) return false;
    const chosen = a.detections.filter(usable);
    if (e.eligible) return applicableHarmonicAssessment(a, e.evaluation as Scope, a.providerSymbol, a.timeframe, a.assessmentTimestamp);
    return chosen.length === 0
      && harmonicDigest(e.omittedDetectionIds) === harmonicDigest(a.detections.map((d) => d.detectionIdentity));
  }, false);
}

export function evaluateHarmonicConsumerApplicability(
  a: MifHarmonicAssessment,
  ctx: HarmonicConsumerContext,
): MifHarmonicConsumerApplicability {
  const e = a.evidence;
  const r: string[] = [];
  const sourceScope = e?.evaluation === "LIVE" || e?.evaluation === "HISTORICAL_AS_OF" ? e.evaluation : null;
  const scope = ctx.evaluationScope ?? sourceScope;
  const cutoff = ctx.assessmentTimestamp !== undefined ? parseConsumerAsOfSec(ctx.assessmentTimestamp) : e?.cutoff ?? null;

  if (a.providerId !== "HFM_MT5" || (e && e.provider !== "HFM_MT5")) r.push("WRONG_PROVIDER");
  if (ctx.symbol !== undefined && (norm(a.providerSymbol) !== norm(ctx.symbol) || (e && norm(e.symbol) !== norm(ctx.symbol)))) r.push("WRONG_SYMBOL");
  if (ctx.timeframe !== undefined && (norm(a.timeframe) !== norm(ctx.timeframe) || (e && norm(e.timeframe) !== norm(ctx.timeframe)))) r.push("WRONG_TIMEFRAME");
  if (!e) r.push("PROOF_MISSING");
  else {
    if (!safely(() => verifiedHarmonicProof(e), false)) r.push("PROOF_UNVERIFIED");
    else if (!harmonicProofConsistent(a)) r.push("PROOF_ASSESSMENT_MISMATCH");
    if (!sourceScope) r.push("SCOPE_NOT_STRICT");
    else if (scope !== sourceScope) r.push("SCOPE_MISMATCH");
    if (!sec(cutoff) || e.cutoff !== cutoff) r.push("CUTOFF_MISMATCH");
    if (e.lifecycle === "WITHHELD") r.push("SOURCE_WITHHELD");
  }
  if (ctx.liveOnly && sourceScope !== "LIVE") r.push("LIVE_EVIDENCE_REQUIRED");
  if (a.status === "BLOCKED" || a.status === "DEGRADED") r.push(`SOURCE_${a.status}`);

  let graphBinding: MifHarmonicConsumerApplicability["graphBinding"] = "NOT_EVALUATED";
  if (ctx.graphIdentity !== undefined) {
    graphBinding = !ctx.graphIdentity || !e?.graphIdentity ? "MISSING" : ctx.graphIdentity === e.graphIdentity ? "BOUND" : "MISMATCH";
    if (graphBinding !== "BOUND") r.push(`GRAPH_${graphBinding}`);
  }
  let qualityBinding: MifHarmonicConsumerApplicability["qualityBinding"] = "NOT_EVALUATED";
  if (ctx.qualityInputIdentity !== undefined) {
    const own = a.qualityRef?.inputIdentity;
    qualityBinding = !ctx.qualityInputIdentity || !own ? "MISSING"
      : own !== ctx.qualityInputIdentity ? "MISMATCH"
      : ctx.qualityStatus != null && !["VALID", "WARNING"].includes(ctx.qualityStatus) ? "NOT_APPLICABLE" : "BOUND";
    if (qualityBinding !== "BOUND") r.push(`QUALITY_${qualityBinding}`);
  }
  if (ctx.stale) r.push("STALE");
  const chosen = dets(a).filter(usable);
  if (chosen.some((d) => !sec(d.usableUtc) || (sec(e?.cutoff) && d.usableUtc > e!.cutoff!))) r.push("CAUSAL_AVAILABILITY_MISSING");
  r.push(...(ctx.extraReasons ?? []));

  const applicable = r.length === 0;
  const effectiveEligible = applicable && e?.eligible === true && chosen.length > 0;
  if (applicable && !effectiveEligible) {
    const all = dets(a);
    if (!all.length) r.push("NO_MATCH");
    for (const d of all) {
      if (d.lifecycle !== "CONFIRMED") r.push(`LIFECYCLE_${d.lifecycle}`);
      if (d.prz?.convergenceOk !== true) r.push("PRZ_NOT_CONVERGENT");
    }
    if (!r.length) r.push("NO_DIRECTIONAL_HARMONIC");
  }
  const sides = new Set(chosen.map((d) => d.orientation));
  return {
    contract: MIF_HARMONIC_APPLICABILITY_CONTRACT,
    consumer: ctx.consumer,
    sourceAssessmentId: a.assessmentId ?? null,
    sourceEligible: e?.eligible === true,
    sourceLifecycle: e?.lifecycle ?? null,
    sourceEvaluation: e?.evaluation ?? null,
    sourceCutoff: e?.cutoff ?? null,
    consumerEvaluation: scope,
    decisionCutoff: sec(cutoff) ? cutoff : null,
    graphBinding,
    qualityBinding,
    qualityInputIdentity: e?.quality?.inputIdentity ?? a.qualityRef?.inputIdentity ?? null,
    applicable,
    effectiveEligible,
    directionalUse: !effectiveEligible ? "NONE" : sides.size > 1 ? "CONFLICT" : sides.has("BULLISH") ? "BULLISH" : sides.has("BEARISH") ? "BEARISH" : "NONE",
    referenceOnly: !effectiveEligible,
    withholdingReasons: [...new Set(r)],
  };
}

function apply(t: MifTypedHarmonicEvidence, app: MifHarmonicConsumerApplicability): MifTypedHarmonicEvidence {
  const ok = app.effectiveEligible;
  return {
    ...t,
    eligible: ok,
    detections: (t.detections ?? []).map((d) => {
      const eligible = ok && harmonicDetectionEligible(d as Parameters<typeof harmonicDetectionEligible>[0]);
      return { ...d, eligible, referenceOnly: eligible ? d.referenceOnly : true };
    }),
    limitations: ok || !app.sourceEligible ? t.limitations
      : [...t.limitations, `Not effectively eligible for ${app.consumer}: ${app.withholdingReasons.join(",")} — reference only, not a confirmed current harmonic`],
    applicability: app,
  };
}

export function projectHarmonicEvidenceForConsumer(
  a: MifHarmonicAssessment | null | undefined,
  ctx: HarmonicConsumerContext | MifHarmonicConsumerApplicability,
): MifTypedHarmonicEvidence | null {
  if (!a) return null;
  const t = projectTypedHarmonicEvidence(a)!;
  if ("contract" in ctx) {
    return apply(t, ctx.sourceAssessmentId === a.assessmentId ? ctx : refuse(ctx, ctx.consumer, "DECISION_SOURCE_MISMATCH"));
  }
  return apply(t, evaluateHarmonicConsumerApplicability(a, ctx));
}

function refuse(app: MifHarmonicConsumerApplicability, consumer: HarmonicConsumer, reason: string): MifHarmonicConsumerApplicability {
  return {
    ...app, consumer, applicable: false, effectiveEligible: false, directionalUse: "NONE", referenceOnly: true,
    withholdingReasons: [...new Set([reason, ...app.withholdingReasons])],
  };
}

/** Narrow an existing decision for a downstream consumer. Never widens it. */
export function narrowHarmonicApplicability(
  app: MifHarmonicConsumerApplicability,
  consumer: HarmonicConsumer,
  opts: { liveOnly?: boolean } = {},
): MifHarmonicConsumerApplicability {
  if (opts.liveOnly && (app.sourceEvaluation !== "LIVE" || app.consumerEvaluation !== "LIVE")) {
    return refuse(app, consumer, "LIVE_EVIDENCE_REQUIRED");
  }
  return { ...app, consumer };
}

/** Re-scope an already projected payload for a downstream consumer. */
export function rescopeHarmonicEvidence(
  t: MifTypedHarmonicEvidence,
  consumer: HarmonicConsumer,
  reason?: string | null,
): MifTypedHarmonicEvidence {
  const app = t.applicability;
  if (!reason && app?.contract === MIF_HARMONIC_APPLICABILITY_CONTRACT) {
    return t.eligible === app.effectiveEligible ? t : apply(t, refuse(app, consumer, "PROJECTION_INCONSISTENT"));
  }
  const base: MifHarmonicConsumerApplicability = app ?? {
    contract: MIF_HARMONIC_APPLICABILITY_CONTRACT, consumer, sourceAssessmentId: t.assessmentId ?? null,
    sourceEligible: t.eligible === true, sourceLifecycle: null, sourceEvaluation: t.evaluation ?? null,
    sourceCutoff: t.cutoff ?? null, consumerEvaluation: null, decisionCutoff: null,
    graphBinding: "NOT_EVALUATED", qualityBinding: "NOT_EVALUATED", qualityInputIdentity: t.qualityInputIdentity ?? null,
    applicable: false, effectiveEligible: false, directionalUse: "NONE", referenceOnly: true, withholdingReasons: [],
  };
  return apply({ ...t, limitations: t.limitations ?? [] }, refuse(base, consumer, reason ?? "APPLICABILITY_UNPROVEN"));
}

/**
 * Effective harmonic eligibility inside an opportunity context.
 * Production attaches a decision. A published v2 proof without one is still held to
 * the LIVE authority contract. Only pre-contract stubs without a proof version keep
 * the legacy detector-level reading.
 */
export function opportunityHarmonicEligible(ctx: {
  harmonic?: MifHarmonicAssessment | null;
  harmonicApplicability?: MifHarmonicConsumerApplicability | null;
  providerSymbol?: string;
  assessmentTimestamp?: string;
}): boolean {
  const h = ctx.harmonic;
  if (h?.evidence?.eligible !== true) return false;
  const app = ctx.harmonicApplicability;
  if (app === undefined && h.evidence.version === undefined) return true;
  if (app !== undefined && (app?.contract !== MIF_HARMONIC_APPLICABILITY_CONTRACT || app.consumer !== "OPPORTUNITY_DETECTION"
    || app.effectiveEligible !== true || app.sourceAssessmentId !== h.assessmentId)) return false;
  return evaluateHarmonicConsumerApplicability(h, {
    consumer: "OPPORTUNITY_DETECTION", evaluationScope: "LIVE", liveOnly: true,
    symbol: ctx.providerSymbol, assessmentTimestamp: ctx.assessmentTimestamp ?? "",
  }).effectiveEligible;
}
