/**
 * P13-F033 — decision-wide evidence usable time.
 *
 * The complete decision usable time is the latest authoritative availability of
 * every input that determined the DTI decision, including inputs that removed a
 * vote. Request time, generatedAt, quote time, Fibonacci anchors and other
 * context-only payload content are never decision-time authority.
 */
import { resolveTimeframeDurationSec, type MifCanonicalCandle } from "../../canonical/candle.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { parseRevisionAvailableAtSec, resolveComparableClose } from "../market-structure/evidence-availability.js";
import type { MifMtfNormalizedContext, MifMtfRelationshipsAssessment } from "../mtf-relationships/types.js";
import {
  MIF_DEEP_TECHNICAL_CONTRACT_ID,
  MIF_DEEP_TECHNICAL_CONTRACT_VERSION,
  MIF_DEEP_TECHNICAL_ENGINE_ID,
  MIF_DEEP_TECHNICAL_ENGINE_VERSION,
} from "./contracts.js";
import { MIF_DTI_PRESSURE_DUPLICATE_SKIP, MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS } from "./pressure-independence.js";
import { sourceObservationDigest, type DtiEvaluationScope } from "./source-applicability.js";
import type {
  HfmDeepTechnicalTimeframeBundle,
  HfmTechnicalConfluenceFamilyVote,
  MifDeepTechnicalIntelligenceAssessment,
} from "./types.js";

export const MIF_DTI_DECISION_TIME_CONTRACT_VERSION = "DTI_DECISION_TIME_V1" as const;

export type DecisionTimeAuthority =
  | "KNOWN"
  | "UNKNOWN_REQUIRED_AUTHORITY"
  | "NO_APPLICABLE_USABLE_TIME";

export type DecisionTimeRole =
  | "COUNTED_VOTE"
  | "MATERIAL_EXCLUSION"
  | "MTF_BAND"
  | "APPLICABILITY";

export interface DecisionTimeDependency {
  family: string;
  role: DecisionTimeRole;
  sourceEngine: string;
  sourceAssessmentId: string | null;
  timeframe: string | null;
  /** Comparable UTC seconds. Null when authority is unknown. */
  usableTimeSec: number | null;
  authority: "KNOWN" | "UNKNOWN";
  reason: string;
  providerId: string;
  providerSymbol: string;
  evaluationScope: DtiEvaluationScope;
  /** Authority that established usableTimeSec, or why it could not be established. */
  timeBasis: string;
  sourceObservationIds: string[];
  materialRevisionIds: string[];
  availabilityAuthorities: string[];
  eventOccurrenceTimeSec: number | null;
  observationAvailableTimeSec: number | null;
  requiredCloseTimeSec: number | null;
  confirmationTimeSec: number | null;
  qualityStatus: string | null;
  qualityInputIdentity: string | null;
  dependencyIds: string[];
  exclusionReason: string | null;
}

export interface DecisionTimeAssessment {
  decisionTimeContractVersion: typeof MIF_DTI_DECISION_TIME_CONTRACT_VERSION;
  primaryStructureUsableTimeSec: number | null;
  decisionUsableTimeSec: number | null;
  latestRequiredUsableTimeSec: number | null;
  latestContributingDirectionalEvidenceTimeSec: number | null;
  decisionTimeAuthority: DecisionTimeAuthority;
  decisionTimeDependencies: DecisionTimeDependency[];
  decisionTimeLimitations: string[];
  /** Non-blocking qualifications of the availability authority used. */
  decisionTimeQualifications: string[];
}

export interface DtiObservedCandle {
  /** Series-domain open time used only to join upstream references. */
  seriesOpenTimeSec: number;
  openUtcSec: number | null;
  closeUtcSec: number | null;
  availableUtcSec: number | null;
  revisionId: string | null;
  availabilityAuthority: string;
}

/** Observation authority of the exact closed series consumed for one timeframe bundle. */
export interface DtiSourceObservationAuthority {
  version: typeof MIF_DTI_DECISION_TIME_CONTRACT_VERSION;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  sourceObservationDigest: string;
  observations: DtiObservedCandle[];
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;
const norm = (value: unknown) => String(value ?? "").trim().toUpperCase();
const uniq = (values: Array<string | null | undefined>) =>
  [...new Set(values.filter((v): v is string => typeof v === "string" && v.length > 0))];

function maxFinite(values: Array<number | null | undefined>): number | null {
  let out: number | null = null;
  for (const v of values) if (finite(v) && (out == null || v > out)) out = v;
  return out;
}

/** Build UTC observation authority from the candles handed to the upstream engines. */
export function buildDtiSourceObservationAuthority(
  candles: readonly MifCanonicalCandle[] | null | undefined,
  providerSymbol: string,
  timeframe: string,
): DtiSourceObservationAuthority | null {
  const digest = sourceObservationDigest(candles);
  if (!candles?.length || !digest) return null;
  const symbol = norm(providerSymbol);
  const tf = norm(timeframe);
  const observations: DtiObservedCandle[] = [];
  for (const candle of candles) {
    if (candle.candleState !== "CLOSED") continue;
    const meta = candle as MifCanonicalCandle & {
      materialRevisionId?: number | string | null;
      materialRevisionAvailableAtUtcSec?: number | null;
      revisionAvailabilityAuthority?: string | null;
    };
    const foreign = (candle.providerSymbol && norm(candle.providerSymbol) !== symbol)
      || (candle.timeframe && norm(candle.timeframe) !== tf);
    const close = resolveComparableClose(candle, tf);
    const authoritative = !foreign && close.kind === "AUTHORITATIVE_CLOSE" && finite(close.closeSec);
    const revisionAvailable = finite(meta.materialRevisionAvailableAtUtcSec)
      ? meta.materialRevisionAvailableAtUtcSec
      : null;
    const available = maxFinite([parseRevisionAvailableAtSec(candle), revisionAvailable]);
    observations.push({
      seriesOpenTimeSec: candle.openTimeSec,
      openUtcSec: authoritative ? close.comparableOpenUtcSec ?? null : null,
      closeUtcSec: authoritative ? close.closeSec : null,
      availableUtcSec: available,
      revisionId: meta.materialRevisionId == null ? null : String(meta.materialRevisionId),
      availabilityAuthority: meta.revisionAvailabilityAuthority || "DECLARED_CANDLE_AVAILABILITY",
    });
  }
  return {
    version: MIF_DTI_DECISION_TIME_CONTRACT_VERSION,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: symbol,
    timeframe: tf,
    sourceObservationDigest: digest,
    observations,
  };
}

/** Returns the bound authority, null when absent, or "MISMATCH" when it belongs elsewhere. */
export function boundDtiObservationAuthority(
  bundle: HfmDeepTechnicalTimeframeBundle | null | undefined,
  providerSymbol: string,
): DtiSourceObservationAuthority | "MISMATCH" | null {
  const a = bundle?.sourceObservationAuthority;
  if (!bundle || !a) return null;
  if (
    a.version !== MIF_DTI_DECISION_TIME_CONTRACT_VERSION
    || a.providerId !== MIF_PROVIDER_ID
    || norm(a.providerSymbol) !== norm(providerSymbol)
    || norm(a.timeframe) !== norm(bundle.timeframe)
    || !a.sourceObservationDigest
    || a.sourceObservationDigest !== bundle.sourceObservationDigest
    || !Array.isArray(a.observations)
  ) return "MISMATCH";
  return a;
}

/** UTC instant at which an MTF tip candle was usable, when bound series authority covers it. */
export function mtfTipUsableUtcSec(
  bundle: HfmDeepTechnicalTimeframeBundle | null | undefined,
  providerSymbol: string,
  seriesOpenTimeSec: number,
): number | null {
  const a = boundDtiObservationAuthority(bundle, providerSymbol);
  if (!a || a === "MISMATCH") return null;
  const o = a.observations.find((x) => x.seriesOpenTimeSec === seriesOpenTimeSec);
  return o && finite(o.closeUtcSec) ? Math.max(o.closeUtcSec, o.availableUtcSec ?? 0) : null;
}

/** Previous published meaning: maximum finite primary swing evidenceUsableTime, in its upstream domain. */
export function primaryStructureUsableTimeSec(
  structure: HfmDeepTechnicalTimeframeBundle["marketStructure"],
): number | null {
  const swings = structure?.canonicalSwingGraph?.swings ?? structure?.swings ?? [];
  const xs = swings.map((s) => s.evidenceUsableTime).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  return xs.length ? Math.max(...xs) : null;
}

interface Resolved {
  usable: number | null;
  basis: string;
  observations: string[];
  revisions: string[];
  authorities: string[];
  event: number | null;
  available: number | null;
  close: number | null;
  confirmation: number | null;
  deps: string[];
}

const unknown = (basis: string, deps: string[] = []): Resolved => ({
  usable: null, basis, observations: [], revisions: [], authorities: [],
  event: null, available: null, close: null, confirmation: null, deps,
});

const obsId = (a: DtiSourceObservationAuthority, o: DtiObservedCandle) =>
  `${a.providerSymbol}:${a.timeframe}:${o.openUtcSec}`;

/** Latest availability over a consumed window. Any unproven observation withholds the claim. */
function windowAuthority(
  a: DtiSourceObservationAuthority,
  from: number,
  to: number,
  basis: string,
): Resolved {
  const rows = a.observations.slice(from, to + 1);
  if (!rows.length) return unknown("NO_CLOSED_OBSERVATIONS");
  let determining = rows[0]!;
  let usable = 0;
  let available = 0;
  for (const o of rows) {
    if (!finite(o.closeUtcSec) || !finite(o.openUtcSec)) return unknown("COMPARABLE_UTC_CLOSE_UNAVAILABLE");
    if (!finite(o.availableUtcSec)) return unknown("OBSERVATION_AVAILABILITY_UNAVAILABLE");
    const t = Math.max(o.closeUtcSec, o.availableUtcSec);
    if (t >= usable) {
      usable = t;
      determining = o;
    }
    available = Math.max(available, o.availableUtcSec);
  }
  const tip = rows[rows.length - 1]!;
  const shown = determining === tip ? [tip] : [determining, tip];
  return {
    usable,
    basis,
    observations: shown.map((o) => obsId(a, o)),
    revisions: uniq(shown.map((o) => o.revisionId)),
    authorities: uniq(rows.map((o) => o.availabilityAuthority)).sort(),
    event: tip.openUtcSec,
    available,
    close: tip.closeUtcSec,
    confirmation: null,
    deps: [a.sourceObservationDigest],
  };
}

function seriesThrough(a: DtiSourceObservationAuthority, seriesOpen: number | null | undefined, basis: string): Resolved {
  if (seriesOpen === undefined) return windowAuthority(a, 0, a.observations.length - 1, basis);
  const idx = finite(seriesOpen) ? a.observations.findIndex((o) => o.seriesOpenTimeSec === seriesOpen) : -1;
  if (idx < 0) return unknown("SOURCE_TIP_NOT_IN_OBSERVED_SERIES");
  return windowAuthority(a, 0, idx, basis);
}

function merge(parts: Resolved[], basis: string): Resolved {
  const deps = uniq(parts.flatMap((p) => p.deps));
  const missing = parts.find((p) => p.usable == null);
  if (missing) return unknown(missing.basis, deps);
  if (!parts.length) return unknown("NO_REQUIRED_OBSERVATIONS", deps);
  const lead = parts.reduce((m, p) => (p.usable! >= m.usable! ? p : m));
  return {
    usable: lead.usable,
    basis,
    observations: uniq(parts.flatMap((p) => p.observations)),
    revisions: uniq(parts.flatMap((p) => p.revisions)),
    authorities: uniq(parts.flatMap((p) => p.authorities)).sort(),
    event: lead.event,
    available: maxFinite(parts.map((p) => p.available)),
    close: maxFinite(parts.map((p) => p.close)),
    confirmation: maxFinite(parts.map((p) => p.confirmation)),
    deps,
  };
}

type Bound = ReturnType<typeof boundDtiObservationAuthority>;

function structureAuthority(bundle: HfmDeepTechnicalTimeframeBundle | undefined, bound: Bound): Resolved {
  const structure = bundle?.marketStructure;
  if (!structure) return unknown("STRUCTURE_ABSENT");
  const graph = structure.canonicalSwingGraph;
  const deps = uniq([graph?.graphIdentity]);
  if (bound === "MISMATCH") return unknown("OBSERVATION_AUTHORITY_BINDING_MISMATCH", deps);
  const swings = (graph?.swings ?? structure.swings ?? []).filter((s) => s.status === "CONFIRMED");
  const events = (structure.events ?? []).filter((e) => e.status === "CONFIRMED");
  if (!swings.length && !events.length) {
    return bound
      ? { ...seriesThrough(bound, undefined, "SERIES_WITHOUT_CONFIRMED_SWING"), deps }
      : unknown("NO_CONFIRMED_STRUCTURE_EVIDENCE", deps);
  }
  if ([...swings, ...events].some((x) => !finite(x.evidenceUsableTime) || x.availabilityStatus === "UNKNOWN")) {
    return unknown("STRUCTURE_EVIDENCE_AVAILABILITY_UNKNOWN", deps);
  }

  if (!bound) {
    const items = [
      ...swings.map((s) => ({ id: s.swingId, ...s, event: s.openTimeSec })),
      ...events.map((e) => ({ id: e.eventId, ...e, event: e.breakOpenTimeSec })),
    ];
    const lead = items.reduce((m, x) => (x.evidenceUsableTime! >= m.evidenceUsableTime! ? x : m));
    return {
      usable: lead.evidenceUsableTime!,
      basis: "DETACHED_STRUCTURE_EVIDENCE_AUTHORITY",
      observations: [lead.id],
      revisions: uniq([lead.sourceRevision]),
      authorities: [lead.timebaseAuthority || "STRUCTURE_EVIDENCE_USABLE_TIME"],
      event: finite(lead.event) ? lead.event : null,
      available: maxFinite(items.map((x) => x.availableTime)),
      close: maxFinite(items.map((x) => x.confirmationCloseTime)),
      confirmation: maxFinite(items.map((x) => x.confirmationCloseTime)),
      deps,
    };
  }

  // Upstream evidenceUsableTime mixes the series-domain confirmation close with UTC
  // availability. Recompute it in UTC from the confirming candle and the dependency availability.
  const index = new Map(bound.observations.map((o, i) => [o.seriesOpenTimeSec, i]));
  const bySwing = new Map<string, Resolved>();
  const parts: Resolved[] = [];
  for (const s of swings) {
    const pivot = index.get(s.openTimeSec);
    const confirm = finite(s.confirmedAtOpenTimeSec) ? index.get(s.confirmedAtOpenTimeSec) : undefined;
    if (pivot == null || confirm == null || confirm < pivot) {
      return unknown("STRUCTURE_CONFIRMATION_NOT_IN_OBSERVED_SERIES", deps);
    }
    if (!finite(s.availableTime)) return unknown("STRUCTURE_EVIDENCE_AVAILABILITY_UNKNOWN", deps);
    const left = Math.max(2, confirm - pivot);
    const w = windowAuthority(bound, Math.max(0, pivot - left), confirm, "STRUCTURE_CONFIRMATION_UTC");
    if (w.usable == null) return unknown(w.basis, deps);
    const r: Resolved = {
      ...w,
      usable: Math.max(w.usable, s.availableTime),
      available: Math.max(w.available!, s.availableTime),
      event: bound.observations[pivot]!.openUtcSec,
      confirmation: w.close,
      observations: [s.swingId, ...w.observations],
      deps,
    };
    bySwing.set(s.swingId, r);
    parts.push(r);
  }
  for (const e of events) {
    const at = index.get(e.breakOpenTimeSec);
    if (at == null) return unknown("STRUCTURE_CONFIRMATION_NOT_IN_OBSERVED_SERIES", deps);
    if (!finite(e.availableTime)) return unknown("STRUCTURE_EVIDENCE_AVAILABILITY_UNKNOWN", deps);
    const w = windowAuthority(bound, at, at, "STRUCTURE_CONFIRMATION_UTC");
    if (w.usable == null) return unknown(w.basis, deps);
    const level = e.priorLevelSwingId ? bySwing.get(e.priorLevelSwingId) : undefined;
    parts.push({
      ...w,
      usable: Math.max(w.usable, e.availableTime, level?.usable ?? 0),
      available: Math.max(w.available!, e.availableTime),
      confirmation: w.close,
      observations: [e.eventId, ...w.observations],
      deps,
    });
  }
  const lead = parts.reduce((m, p) => (p.usable! >= m.usable! ? p : m));
  return { ...merge(parts, "STRUCTURE_CONFIRMATION_UTC"), observations: lead.observations, revisions: lead.revisions };
}

function seriesAuthority(
  bound: Bound,
  basis: string,
  seriesOpen?: number | null,
  deps: string[] = [],
): Resolved {
  if (bound === "MISMATCH") return unknown("OBSERVATION_AUTHORITY_BINDING_MISMATCH", deps);
  if (!bound) return unknown("SERIES_OBSERVATION_AUTHORITY_ABSENT", deps);
  const r = seriesThrough(bound, seriesOpen, basis);
  return { ...r, deps: uniq([...deps, ...r.deps]) };
}

function regimeAuthority(bundle: HfmDeepTechnicalTimeframeBundle | undefined, bound: Bound): Resolved {
  const regime = bundle?.regime;
  const graphId = regime?.diagnostics?.graphIdentity ?? null;
  const r = seriesAuthority(bound, "REGIME_CLOSED_SERIES_UTC", undefined, uniq([graphId]));
  if (r.usable == null || !bound || bound === "MISMATCH") return r;
  const confirmOpen = regime?.breakoutEvidence?.confirmationUsableTime;
  const confirm = finite(confirmOpen)
    ? bound.observations.find((o) => o.seriesOpenTimeSec === confirmOpen)?.closeUtcSec ?? null
    : null;
  return { ...r, confirmation: confirm };
}

function pressureAuthority(bundle: HfmDeepTechnicalTimeframeBundle, bound: Bound): Resolved {
  const p = bundle.buyerSellerPressure;
  if (!p) return unknown("PRESSURE_ABSENT");
  const step = resolveTimeframeDurationSec(bundle.timeframe);
  const open = p.observationOpenUtcSec;
  if (!finite(open) || step == null || !finite(p.tipAvailableAtUtcSec)) {
    return unknown("PRESSURE_UTC_AUTHORITY_UNAVAILABLE");
  }
  const close = open + step;
  const own: Resolved = {
    usable: Math.max(close, p.tipAvailableAtUtcSec),
    basis: "PRESSURE_OBSERVATION_UTC",
    observations: [`${norm(p.providerSymbol)}:${norm(bundle.timeframe)}:${open}`],
    revisions: uniq([p.lastConfirmedClosedRevisionKey]),
    authorities: ["PRESSURE_TIP_AVAILABILITY"],
    event: open,
    available: p.tipAvailableAtUtcSec,
    close,
    confirmation: close,
    deps: [],
  };
  if (!bound) return own;
  if (bound === "MISMATCH") return unknown("OBSERVATION_AUTHORITY_BINDING_MISMATCH");
  const idx = bound.observations.findIndex((o) => o.openUtcSec === open);
  if (idx < 0) return unknown("SOURCE_TIP_NOT_IN_OBSERVED_SERIES");
  const w = windowAuthority(bound, 0, idx, own.basis);
  if (w.usable == null) return w;
  return {
    ...w,
    usable: Math.max(w.usable, own.usable!),
    available: Math.max(w.available!, own.available!),
    confirmation: close,
  };
}

function chartAuthority(
  bundle: HfmDeepTechnicalTimeframeBundle,
  bound: Bound,
  select: "VOTING" | "RETIRED" | "ALL",
): Resolved | null {
  const chart = bundle.chartPatterns;
  if (!chart) return null;
  const authority = chart.causalAuthority;
  const deps = uniq([authority?.graphIdentity]);
  const chosen = (chart.detections ?? []).filter((d) => {
    const life = norm(d.lifecycle);
    const dir = norm(d.confirmation?.direction);
    const met = d.confirmation?.met === true && (dir === "BULLISH" || dir === "BEARISH");
    if (select === "VOTING") return life === "CONFIRMED" && met;
    // A detection that confirmed and later failed or was invalidated removed an earlier vote.
    if (select === "RETIRED") return (life === "FAILED" || life === "INVALIDATED") && met;
    return true;
  });
  if (!chosen.length) return null;
  if (bound === "MISMATCH") return unknown("OBSERVATION_AUTHORITY_BINDING_MISMATCH", deps);
  if (!authority?.eligible) return unknown("CHART_CAUSAL_AUTHORITY_UNAVAILABLE", deps);
  const parts: Resolved[] = [];
  for (const d of chosen) {
    const c = authority.detections?.find((x) => x.detectionIdentity === d.detectionIdentity);
    if (!c || !finite(c.usableUtc)) return unknown("CHART_DETECTION_USABLE_TIME_UNAVAILABLE", deps);
    const o = bound && finite(d.confirmation?.candleOpenTimeSec)
      ? bound.observations.find((x) => x.seriesOpenTimeSec === d.confirmation.candleOpenTimeSec)
      : undefined;
    parts.push({
      usable: c.usableUtc,
      basis: "CHART_DETECTION_CAUSAL_UTC",
      observations: uniq([c.patternIdentity ?? c.detectionIdentity, o && bound ? obsId(bound, o) : null]),
      revisions: uniq([o?.revisionId]),
      authorities: [o?.availabilityAuthority ?? "PATTERN_CAUSAL_AUTHORITY"],
      event: o?.openUtcSec ?? null,
      available: o?.availableUtcSec ?? null,
      close: o?.closeUtcSec ?? null,
      confirmation: o?.closeUtcSec ?? null,
      deps: uniq([...deps, ...(c.pivotSwingIds ?? [])]),
    });
  }
  return merge(parts, "CHART_DETECTION_CAUSAL_UTC");
}

function mtfContextAuthority(
  ctx: MifMtfNormalizedContext | undefined,
  bundle: HfmDeepTechnicalTimeframeBundle | undefined,
  bound: Bound,
): { resolved: Resolved; engine: string; id: string | null } {
  const refs = ctx?.sourceRefs;
  const refId = refs?.regimeInputIdentity;
  if (refId && bundle?.regime?.inputIdentity && refId !== bundle.regime.inputIdentity) {
    return { resolved: unknown("MTF_SOURCE_IDENTITY_MISMATCH"), engine: "mtf-relationships", id: refs?.regimeAssessmentId ?? null };
  }
  const derived = (ctx?.limitations ?? []).some((l) =>
    l.startsWith("direction derived from pattern/harmonic") || l.startsWith("conflicting pattern/harmonic"));
  if (!derived) {
    return {
      resolved: regimeAuthority(bundle, bound),
      engine: "market-regime",
      id: refs?.regimeAssessmentId ?? bundle?.regime?.assessmentId ?? null,
    };
  }
  // Derived direction is computed from the same closed series. Add any explicit causal times.
  const series = seriesAuthority(bound, "MTF_DERIVED_CLOSED_SERIES_UTC");
  const extra = [
    bundle?.chartPatterns?.causalAuthority?.usableUtc,
    ...(ctx?.harmonicEvidence?.eligible ? ctx.harmonicEvidence.detections.filter((d) => d.eligible).map((d) => d.usableUtc) : []),
  ];
  return {
    resolved: series.usable == null ? series : { ...series, usable: maxFinite([series.usable, ...extra]) },
    engine: "mtf-derived-pattern-harmonic",
    id: refs?.chartPatternsAssessmentId ?? refs?.harmonicAssessmentId ?? null,
  };
}

export function deriveDeepTechnicalDecisionTime(input: {
  providerSymbol: string;
  evaluationScope: DtiEvaluationScope;
  primaryTimeframe: string;
  primaryBundle: HfmDeepTechnicalTimeframeBundle;
  timeframeBundles: readonly HfmDeepTechnicalTimeframeBundle[];
  mtfRelationships?: MifMtfRelationshipsAssessment | null;
  mtfApplicable: boolean;
  mtfConflicts?: readonly string[];
  families: readonly HfmTechnicalConfluenceFamilyVote[];
  structureEligible: boolean;
  regimeEligible: boolean;
  momentumEligible: boolean;
  chartEligible: boolean;
  pressureEligible: boolean;
  historicalCutoffSec?: number | null;
}): DecisionTimeAssessment {
  const deps: DecisionTimeDependency[] = [];
  const symbol = norm(input.providerSymbol);
  const primaryTf = norm(input.primaryTimeframe);
  const primary = input.primaryBundle;
  const bound = boundDtiObservationAuthority(primary, symbol);
  const primaryStructure = primaryStructureUsableTimeSec(primary.marketStructure);
  const vote = (family: string) => input.families.find((v) => v.family === family);

  const add = (
    family: string,
    role: DecisionTimeRole,
    sourceEngine: string,
    sourceAssessmentId: string | null | undefined,
    tf: string,
    r: Resolved,
    reason: string,
    bundle: HfmDeepTechnicalTimeframeBundle | undefined = primary,
    exclusionReason: string | null = null,
  ) => {
    deps.push({
      family,
      role,
      sourceEngine,
      sourceAssessmentId: sourceAssessmentId ?? null,
      timeframe: tf,
      usableTimeSec: r.usable,
      authority: r.usable == null ? "UNKNOWN" : "KNOWN",
      reason,
      providerId: MIF_PROVIDER_ID,
      providerSymbol: symbol,
      evaluationScope: input.evaluationScope,
      timeBasis: r.basis,
      sourceObservationIds: r.observations,
      materialRevisionIds: r.revisions,
      availabilityAuthorities: r.authorities,
      eventOccurrenceTimeSec: r.event,
      observationAvailableTimeSec: r.available,
      requiredCloseTimeSec: r.close,
      confirmationTimeSec: r.confirmation,
      qualityStatus: bundle?.integrity?.status ?? null,
      qualityInputIdentity: bundle?.integrity?.inputIdentity ?? null,
      dependencyIds: r.deps,
      exclusionReason,
    });
  };
  const roleOf = (v: HfmTechnicalConfluenceFamilyVote | undefined): DecisionTimeRole =>
    v?.counted ? "COUNTED_VOTE" : "APPLICABILITY";
  const skipOf = (v: HfmTechnicalConfluenceFamilyVote | undefined) => (v?.counted ? null : v?.skipReason ?? null);

  const sv = vote("MARKET_STRUCTURE");
  if (input.structureEligible) {
    add("MARKET_STRUCTURE", roleOf(sv), "market-structure", primary.marketStructure?.assessmentId, primaryTf,
      structureAuthority(primary, bound),
      sv?.counted ? "COUNTED_PRIMARY_STRUCTURE_VOTE" : "PRIMARY_STRUCTURE_APPLICABILITY", primary, skipOf(sv));
  }

  const rv = vote("REGIME_TREND");
  if (input.regimeEligible) {
    const shared = rv?.skipReason === "shared_structure_direction";
    add("REGIME_TREND", shared ? "MATERIAL_EXCLUSION" : roleOf(rv), "market-regime", primary.regime?.assessmentId,
      primaryTf, regimeAuthority(primary, bound),
      shared ? "REGIME_SHARED_STRUCTURE_EXCLUSION" : rv?.counted ? "COUNTED_REGIME_VOTE" : "REGIME_APPLICABILITY",
      primary, skipOf(rv));
  }

  const tv = vote("MTF_ALIGNMENT");
  const mtf = input.mtfRelationships;
  if (input.mtfApplicable && mtf) {
    const contexts = mtf.contexts ?? [];
    const known = (d: unknown) => ["UP", "DOWN", "NEUTRAL"].includes(norm(d));
    const frames = new Set<string>();
    for (const s of [mtf.higherSummary, mtf.intermediateSummary, mtf.lowerSummary]) {
      const bandKnown = known(s?.consensusDirection) || s?.agreement === "CONFLICT"
        || norm(s?.consensusStructure) === "RANGING";
      for (const raw of s?.timeframesPresent ?? []) {
        const tf = norm(raw);
        // Every frame of a directional band participates in independence verification.
        if (tf && bandKnown) frames.add(tf);
      }
    }
    for (const c of contexts) {
      if (c.available !== false && c.band !== "UNSUPPORTED" && (known(c.direction) || !!c.structure)) {
        const tf = norm(c.timeframe);
        if (tf) frames.add(tf);
      }
    }
    for (const raw of input.mtfConflicts ?? []) if (norm(raw)) frames.add(norm(raw));
    for (const tf of [...frames].sort()) {
      const bundle = input.timeframeBundles.find((b) => norm(b.timeframe) === tf);
      const ctx = contexts.find((c) => norm(c.timeframe) === tf);
      const r = mtfContextAuthority(ctx, bundle, boundDtiObservationAuthority(bundle, symbol));
      const side = tf === primaryTf ? "PRIMARY" : "SECONDARY";
      add("MTF_ALIGNMENT", tv?.counted ? "COUNTED_VOTE" : "MTF_BAND", r.engine, r.id ?? mtf.assessmentId, tf,
        r.resolved, tv?.counted ? `MTF_${side}_BAND` : `MTF_${side}_BAND_WITHHELD_VOTE`, bundle, skipOf(tv));
      if (!bundle) {
        const last = deps[deps.length - 1]!;
        last.qualityStatus = ctx?.qualityStatus ?? null;
        last.qualityInputIdentity = null;
      }
    }
  }

  const cv = vote("PATTERNS_FIB_HARMONIC");
  if (input.chartEligible) {
    const voting = chartAuthority(primary, bound, "VOTING");
    if (voting) {
      add("PATTERNS_FIB_HARMONIC", cv?.counted ? "COUNTED_VOTE" : "MATERIAL_EXCLUSION", "chart-patterns",
        primary.chartPatterns?.assessmentId, primaryTf, voting,
        cv?.counted ? "COUNTED_CHART_PATTERN_CONFIRMATION" : "CONFLICTING_CHART_PATTERN_CONFIRMATIONS",
        primary, skipOf(cv));
    }
    const retired = chartAuthority(primary, bound, "RETIRED");
    if (retired) {
      add("PATTERNS_FIB_HARMONIC", "MATERIAL_EXCLUSION", "chart-patterns", primary.chartPatterns?.assessmentId,
        primaryTf, retired, "CHART_CONFIRMATION_FAILED_OR_INVALIDATED", primary, "CHART_LIFECYCLE_RETIRED");
    }
  }

  const mv = vote("MOMENTUM");
  if (input.momentumEligible) {
    add("MOMENTUM", roleOf(mv), "momentum", primary.momentum?.assessmentId, primaryTf,
      seriesAuthority(bound, "MOMENTUM_CLOSED_SERIES_UTC", primary.momentum?.sourceTipOpenTimeSec ?? null),
      mv?.counted ? "COUNTED_MOMENTUM_VOTE" : "MOMENTUM_APPLICABILITY", primary, skipOf(mv));
  }

  const pv = vote("BUYER_SELLER_PRESSURE");
  if (input.pressureEligible) {
    if (pv?.skipReason === MIF_DTI_PRESSURE_DUPLICATE_SKIP) {
      // The counted owner contributes its own dependency; pressure determined the exclusion.
      add("BUYER_SELLER_PRESSURE", "MATERIAL_EXCLUSION", "buyer-seller-pressure", primary.buyerSellerPressure?.assessmentId,
        primaryTf, pressureAuthority(primary, bound), "PRESSURE_DEDUPLICATED_BY_COUNTED_EVIDENCE", primary, skipOf(pv));
    } else {
      add("BUYER_SELLER_PRESSURE", roleOf(pv), "buyer-seller-pressure", primary.buyerSellerPressure?.assessmentId,
        primaryTf, pressureAuthority(primary, bound),
        pv?.counted ? "COUNTED_PRESSURE_VOTE" : "PRESSURE_APPLICABILITY", primary, skipOf(pv));
    }
  }

  // Quality that withholds otherwise present sources, or downgrades status, is decided on the series.
  const quality = norm(primary.integrity?.status);
  const hasSource = !!(primary.marketStructure || primary.regime || primary.momentum);
  if (bound && hasSource && (quality === "DEGRADED" || quality === "BLOCKED")) {
    add("DATA_QUALITY", "MATERIAL_EXCLUSION", "data-integrity", primary.integrity?.assessmentId, primaryTf,
      seriesAuthority(bound, "QUALITY_CLOSED_SERIES_UTC"), "QUALITY_WITHHOLDS_PRIMARY_SOURCES", primary,
      quality === "BLOCKED" ? "QUALITY_BLOCKED" : "QUALITY_NOT_APPLICABLE");
  }

  const base = {
    decisionTimeContractVersion: MIF_DTI_DECISION_TIME_CONTRACT_VERSION,
    primaryStructureUsableTimeSec: primaryStructure,
  };
  if (!deps.length) {
    return {
      ...base,
      decisionUsableTimeSec: null,
      latestRequiredUsableTimeSec: null,
      latestContributingDirectionalEvidenceTimeSec: null,
      decisionTimeAuthority: "NO_APPLICABLE_USABLE_TIME",
      decisionTimeDependencies: [],
      decisionTimeLimitations: ["NO_APPLICABLE_DECISION_DEPENDENCY"],
      decisionTimeQualifications: [],
    };
  }

  const limitations: string[] = [];
  const missing = deps.filter((d) => d.authority === "UNKNOWN");
  if (missing.length) {
    limitations.push("UNKNOWN_REQUIRED_AUTHORITY");
    limitations.push(...uniq(missing.map((d) => `UNKNOWN_REQUIRED_AUTHORITY:${d.family}:${d.timeframe}:${d.timeBasis}`)));
  }
  const latest = maxFinite(deps.map((d) => d.usableTimeSec));
  if (input.evaluationScope === "HISTORICAL_AS_OF") {
    const cutoff = input.historicalCutoffSec;
    if (!finite(cutoff)) limitations.push("HISTORICAL_CUTOFF_UNAVAILABLE");
    else if (latest != null && latest > cutoff) limitations.push("DECISION_USABLE_TIME_AFTER_HISTORICAL_CUTOFF");
  }
  const decision = limitations.length ? null : latest;

  const authorities = new Set(deps.flatMap((d) => d.availabilityAuthorities));
  const qualifications: string[] = [];
  if (authorities.has("SYSTEM_FIRST_SEEN")) qualifications.push("SYSTEM_FIRST_SEEN_IS_COLLECTOR_OBSERVATION_NOT_BROKER_PUBLICATION");
  if (authorities.has("COMPARABLE_UTC_CLOSE_FALLBACK")) {
    qualifications.push(input.evaluationScope === "HISTORICAL_AS_OF"
      ? "HISTORICAL_RETROSPECTIVE_CLOSE_FALLBACK_NOT_POINT_IN_TIME"
      : "COMPARABLE_UTC_CLOSE_FALLBACK_WITHOUT_REVISION_AVAILABILITY");
  }
  if (deps.some((d) => d.timeBasis === "DETACHED_STRUCTURE_EVIDENCE_AUTHORITY")) {
    qualifications.push("DETACHED_STRUCTURE_AUTHORITY_WITHOUT_SERIES_BINDING");
  }

  return {
    ...base,
    decisionUsableTimeSec: decision,
    latestRequiredUsableTimeSec: decision,
    latestContributingDirectionalEvidenceTimeSec: decision == null
      ? null
      : maxFinite(deps.filter((d) => d.role === "COUNTED_VOTE").map((d) => d.usableTimeSec)),
    decisionTimeAuthority: decision == null ? "UNKNOWN_REQUIRED_AUTHORITY" : "KNOWN",
    decisionTimeDependencies: deps,
    decisionTimeLimitations: limitations,
    decisionTimeQualifications: qualifications,
  };
}

/**
 * Stable content only. Upstream assessment identifiers and chart detection
 * identifiers can embed the request instant and remain provenance.
 */
export function decisionTimeIdentityContent(time: DecisionTimeAssessment) {
  return {
    version: time.decisionTimeContractVersion,
    primaryStructureUsableTimeSec: time.primaryStructureUsableTimeSec,
    decisionUsableTimeSec: time.decisionUsableTimeSec,
    latestContributingDirectionalEvidenceTimeSec: time.latestContributingDirectionalEvidenceTimeSec,
    decisionTimeAuthority: time.decisionTimeAuthority,
    limitations: time.decisionTimeLimitations,
    qualifications: time.decisionTimeQualifications,
    dependencies: time.decisionTimeDependencies.map((dep) => ({
      family: dep.family,
      role: dep.role,
      sourceEngine: dep.sourceEngine,
      timeframe: dep.timeframe,
      usableTimeSec: dep.usableTimeSec,
      authority: dep.authority,
      reason: dep.reason,
      timeBasis: dep.timeBasis,
      materialRevisionIds: dep.materialRevisionIds,
      availabilityAuthorities: dep.availabilityAuthorities,
      eventOccurrenceTimeSec: dep.eventOccurrenceTimeSec,
      observationAvailableTimeSec: dep.observationAvailableTimeSec,
      requiredCloseTimeSec: dep.requiredCloseTimeSec,
      confirmationTimeSec: dep.confirmationTimeSec,
      exclusionReason: dep.exclusionReason,
    })),
  };
}

/** Strict ISO-8601 instant with an explicit zone. Lenient Date.parse forms are rejected. */
export function parseStrictDtiTimestampSec(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number) as [number, number, number, number, number, number];
  const day = new Date(Date.UTC(y, mo - 1, d));
  if (day.getUTCFullYear() !== y || day.getUTCMonth() !== mo - 1 || day.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return null;
  const parsed = Date.parse(value) / 1000;
  return finite(parsed) ? parsed : null;
}

/** Identity the reusing consumer expects. Every supplied field must match exactly. */
export interface DtiReuseExpectation {
  providerSymbol?: string;
  primaryTimeframe?: string;
  evaluationScope?: DtiEvaluationScope;
  assessmentId?: string;
  sourceObservationDigest?: string;
  policyHash?: string;
  materialRevisionIds?: readonly string[];
}

type ReusableAssessment = Partial<Pick<MifDeepTechnicalIntelligenceAssessment,
  "decisionTimeAuthority" | "decisionUsableTimeSec" | "evaluationScope" | "assessmentTimestamp"
  | "decisionTimeContractVersion" | "latestRequiredUsableTimeSec" | "decisionTimeDependencies"
  | "decisionTimeLimitations" | "decisionTimeQualifications" | "contractId" | "contractVersion"
  | "engineId" | "engineVersion" | "providerId" | "providerSymbol" | "primaryTimeframe" | "assessmentId"
  | "sourceObservationDigest" | "policyHash" | "pressureIndependenceSemantics" | "pressureIndependence">>;

/**
 * P13-F038 — fail-closed guard for any cache or readback that reuses a DTI assessment
 * at a knowledge boundary. Every field is validated explicitly; wall-clock time is
 * never substituted for missing knowledge.
 */
export function deepTechnicalReuseDecision(
  assessment: ReusableAssessment | null | undefined,
  atUtcSec: number,
  expected?: DtiReuseExpectation | null,
): { reusable: boolean; reason: string } {
  const no = (reason: string) => ({ reusable: false, reason });
  const a = assessment;
  if (!a || typeof a !== "object" || Array.isArray(a) || !a.decisionTimeAuthority) return no("LEGACY_OR_UNAVAILABLE");
  if (a.decisionTimeContractVersion == null) return no("DECISION_TIME_CONTRACT_MISSING");
  if (a.decisionTimeContractVersion !== MIF_DTI_DECISION_TIME_CONTRACT_VERSION) return no("DECISION_TIME_CONTRACT_UNSUPPORTED");
  if (a.decisionTimeAuthority === "UNKNOWN_REQUIRED_AUTHORITY" || a.decisionTimeAuthority === "NO_APPLICABLE_USABLE_TIME") {
    return no(a.decisionTimeAuthority);
  }
  if (a.decisionTimeAuthority !== "KNOWN") return no("DECISION_TIME_AUTHORITY_UNSUPPORTED");
  const usable = a.decisionUsableTimeSec;
  if (!finite(usable)) return no("DECISION_USABLE_TIME_INVALID");
  if (a.latestRequiredUsableTimeSec !== usable) return no("DECISION_TIME_INCONSISTENT");
  if (!finite(atUtcSec)) return no("REUSE_BOUNDARY_INVALID");
  const scope = a.evaluationScope;
  if (typeof scope !== "string") return no("EVALUATION_SCOPE_INVALID");
  if (scope !== "LIVE" && scope !== "HISTORICAL_AS_OF") return no("EVALUATION_SCOPE_UNSUPPORTED");
  const cutoff = parseStrictDtiTimestampSec(a.assessmentTimestamp);
  if (cutoff == null) return no("ASSESSMENT_TIMESTAMP_INVALID");

  if (a.contractId !== MIF_DEEP_TECHNICAL_CONTRACT_ID || a.contractVersion !== MIF_DEEP_TECHNICAL_CONTRACT_VERSION
    || a.engineId !== MIF_DEEP_TECHNICAL_ENGINE_ID || a.engineVersion !== MIF_DEEP_TECHNICAL_ENGINE_VERSION) {
    return no("DTI_CONTRACT_UNSUPPORTED");
  }
  if (a.providerId !== MIF_PROVIDER_ID || !norm(a.providerSymbol) || !norm(a.primaryTimeframe)
    || typeof a.assessmentId !== "string" || !a.assessmentId) return no("SOURCE_IDENTITY_INVALID");
  if (a.pressureIndependenceSemantics !== MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS
    || a.pressureIndependence?.semantics !== MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS) return no("POLICY_SEMANTICS_MISMATCH");

  const deps = a.decisionTimeDependencies;
  if (!Array.isArray(deps) || !deps.length || !Array.isArray(a.decisionTimeLimitations) || a.decisionTimeLimitations.length
    || !Array.isArray(a.decisionTimeQualifications)) return no("DECISION_TIME_INCONSISTENT");
  let latest = 0;
  for (const d of deps) {
    if (!d || d.authority !== "KNOWN" || !finite(d.usableTimeSec) || !Array.isArray(d.availabilityAuthorities)
      || !Array.isArray(d.materialRevisionIds)) return no("DECISION_TIME_INCONSISTENT");
    if (d.providerId !== MIF_PROVIDER_ID || norm(d.providerSymbol) !== norm(a.providerSymbol) || d.evaluationScope !== scope) {
      return no("SOURCE_IDENTITY_MISMATCH");
    }
    latest = Math.max(latest, d.usableTimeSec);
  }
  if (latest !== usable) return no("DECISION_TIME_INCONSISTENT");
  if (scope === "HISTORICAL_AS_OF" && usable > cutoff) return no("DECISION_AFTER_OWN_CUTOFF");

  if (expected != null) {
    if (typeof expected !== "object") return no("REUSE_EXPECTATION_INVALID");
    if ((expected.providerSymbol !== undefined && norm(expected.providerSymbol) !== norm(a.providerSymbol))
      || (expected.primaryTimeframe !== undefined && norm(expected.primaryTimeframe) !== norm(a.primaryTimeframe))
      || (expected.evaluationScope !== undefined && expected.evaluationScope !== scope)) return no("SOURCE_IDENTITY_MISMATCH");
    if (expected.policyHash !== undefined && expected.policyHash !== a.policyHash) return no("POLICY_SEMANTICS_MISMATCH");
    if (expected.sourceObservationDigest !== undefined && expected.sourceObservationDigest !== a.sourceObservationDigest) {
      return no("REVISION_IDENTITY_MISMATCH");
    }
    if (expected.materialRevisionIds !== undefined) {
      const own = uniq(deps.flatMap((d) => d.materialRevisionIds)).sort().join("|");
      if (!Array.isArray(expected.materialRevisionIds) || uniq([...expected.materialRevisionIds]).sort().join("|") !== own) {
        return no("REVISION_IDENTITY_MISMATCH");
      }
    }
    if (expected.assessmentId !== undefined && expected.assessmentId !== a.assessmentId) return no("ASSESSMENT_IDENTITY_MISMATCH");
  }

  // Retrospective close-time availability is not proof of what was known at a past cutoff.
  if (scope === "HISTORICAL_AS_OF" && (a.decisionTimeQualifications.includes("HISTORICAL_RETROSPECTIVE_CLOSE_FALLBACK_NOT_POINT_IN_TIME")
    || deps.some((d) => d.availabilityAuthorities.includes("COMPARABLE_UTC_CLOSE_FALLBACK")))) {
    return no("RETROSPECTIVE_AVAILABILITY_NOT_POINT_IN_TIME");
  }
  if (atUtcSec < usable) return no("BEFORE_DECISION_AVAILABILITY");
  if (scope === "HISTORICAL_AS_OF" && cutoff > atUtcSec) return no("BEFORE_EVALUATION_CUTOFF");
  return { reusable: true, reason: "DECISION_AVAILABLE" };
}
