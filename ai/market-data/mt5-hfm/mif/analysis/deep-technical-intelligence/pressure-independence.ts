/**
 * P13-F035 — A6 Price Displacement / A7 Buyer-Seller Pressure independence.
 *
 * Owner policy DTI_PRESSURE_INDEPENDENCE_V1:
 * - A6 owns no counted DTI vote. Its presence, and the fact that both engines read
 *   candles, never suppresses an otherwise eligible A7 contribution.
 * - A7 is deduplicated only when the same evidence is already owned by a vote that
 *   was actually counted in this assessment: either that vote carries the A7 or the
 *   bound A6 assessment identity, or an explicit DTI_CANDLE_BODY_DEPENDENCY_V1 claim
 *   proves the overlap for the exact same snapshot, revision, cutoff and scope.
 * - No mutually exclusive reservation rule is approved for candle_body_proxy.
 * - A6 evidence that is detached, stale, incompatible, malformed or from another
 *   snapshot or revision has no authority over A7.
 * - Malformed dependency claims are an explicit safety prohibition: the overlap
 *   asserted by the caller cannot be verified, so A7 is withheld.
 *
 * A7 remains a mathematical candle-geometry pressure proxy. It is never
 * aggressor-side order volume. Weights and thresholds are unchanged.
 */
import { resolveTimeframeDurationSec } from "../../canonical/candle.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import {
  MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
  MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
  MIF_PRICE_DISPLACEMENT_ENGINE_ID,
  MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
  MIF_PRICE_DISPLACEMENT_POLICY_ID,
  MIF_PRICE_DISPLACEMENT_POLICY_VERSION,
} from "../price-displacement/contracts.js";
import type { DtiEvaluationScope, DtiSourceDecision } from "./source-applicability.js";
import type { HfmDeepTechnicalTimeframeBundle, HfmTechnicalConfluenceFamilyVote } from "./types.js";

export const MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS = "DTI_PRESSURE_INDEPENDENCE_V1" as const;
export const MIF_DTI_CANDLE_BODY_BINDING_CONTRACT = "DTI_CANDLE_BODY_BINDING_V1" as const;
export const MIF_DTI_CANDLE_BODY_DEPENDENCY_CONTRACT = "DTI_CANDLE_BODY_DEPENDENCY_V1" as const;
export const MIF_DTI_PRESSURE_GROUP = "candle_body_proxy" as const;
export const MIF_DTI_PRESSURE_DUPLICATE_SKIP = "counted_candle_body_duplicate" as const;
export const MIF_DTI_PRESSURE_MALFORMED_SKIP = "malformed_candle_body_dependency" as const;

const OWNER_FAMILIES = ["MARKET_STRUCTURE", "REGIME_TREND", "MTF_ALIGNMENT", "SUPPORT_RESISTANCE_LIQUIDITY", "PATTERNS_FIB_HARMONIC", "MOMENTUM"];
const MAX_CLAIMS = 16;

/**
 * Attached by the orchestrator that computed A6 and A7 from one candle series.
 * Carries the server, scope and material-revision digest that the upstream
 * contracts do not publish.
 */
export interface DtiCandleBodyBinding {
  contract: typeof MIF_DTI_CANDLE_BODY_BINDING_CONTRACT;
  providerId: string;
  server: string | null;
  providerSymbol: string;
  timeframe: string;
  evaluationScope: DtiEvaluationScope;
  cutoffSec: number;
  sourceObservationDigest: string;
  displacementInputIdentity: string | null;
  pressureInputIdentity: string | null;
}

/** Explicit assertion that a counted vote already represents this candle-body evidence. */
export interface DtiCandleBodyDependencyClaim {
  contract: typeof MIF_DTI_CANDLE_BODY_DEPENDENCY_CONTRACT;
  dependencyGroup: typeof MIF_DTI_PRESSURE_GROUP;
  rule: "COUNTED_DUPLICATE";
  ownerFamily: string;
  ownerAssessmentId: string;
  sharedEvidence: "PRICE_DISPLACEMENT" | "BUYER_SELLER_PRESSURE";
  sharedInputIdentity: string;
  providerId: string;
  server: string | null;
  providerSymbol: string;
  timeframe: string;
  evaluationScope: DtiEvaluationScope;
  cutoffSec: number;
  qualityInputIdentity: string;
  consumedSeriesContentIdentity: string;
  admissionLineageIdentity: string;
  observationRevisionKey: string;
  sourceObservationDigest: string;
}

export type DtiPressureOutcome = "COUNTED" | "WITHHELD" | "EXCLUDED" | "DEDUPLICATED";

export interface DtiPressureIndependence {
  semantics: typeof MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS;
  outcome: DtiPressureOutcome;
  reasonCode: string;
  detailReasons: string[];
  dependencyGroup: typeof MIF_DTI_PRESSURE_GROUP;
  evidenceNature: "MATHEMATICAL_PRESSURE_PROXY";
  isAggressorSideVolume: false;
  displacement: {
    ownsCountedVote: false;
    binding: "ABSENT" | "BOUND" | "REJECTED";
    status: string | null;
    kind: string | null;
    reasons: string[];
  };
  /** Counted owner that already represents this evidence. */
  countedOwner: { family: string; basis: "SHARED_SOURCE_IDENTITY" | "SHARED_DEPENDENCY_GROUP" | "VERIFIED_CLAIM" } | null;
  rejectedClaims: string[];
  binding: {
    providerId: string;
    server: string | null;
    providerSymbol: string;
    timeframe: string;
    evaluationScope: DtiEvaluationScope;
    cutoffSec: number | null;
    qualityInputIdentity: string | null;
    consumedSeriesContentIdentity: string | null;
    admissionLineageIdentity: string | null;
    observationRevisionKey: string | null;
    sourceObservationDigest: string | null;
    materialRevisionBinding: "ORCHESTRATOR_BOUND" | "UNPROVEN" | "MISMATCH";
  };
}

const str = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const norm = (v: unknown) => (typeof v === "string" ? v.trim().toUpperCase() : "");
const sec = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const obj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const orNull = (v: unknown) => (str(v) ? v : null);

export function buildDtiCandleBodyBinding(input: {
  providerSymbol: string;
  timeframe: string;
  server?: string | null;
  evaluationScope: DtiEvaluationScope;
  assessmentTimestamp: string;
  sourceObservationDigest: string | null;
  displacement?: { inputIdentity?: string | null } | null;
  pressure?: { inputIdentity?: string | null } | null;
}): DtiCandleBodyBinding | null {
  const cutoffSec = Math.floor(Date.parse(input.assessmentTimestamp) / 1000);
  if (!input.sourceObservationDigest || !sec(cutoffSec)) return null;
  return {
    contract: MIF_DTI_CANDLE_BODY_BINDING_CONTRACT,
    providerId: MIF_PROVIDER_ID,
    server: orNull(input.server),
    providerSymbol: norm(input.providerSymbol),
    timeframe: norm(input.timeframe),
    evaluationScope: input.evaluationScope,
    cutoffSec,
    sourceObservationDigest: input.sourceObservationDigest,
    displacementInputIdentity: orNull(input.displacement?.inputIdentity),
    pressureInputIdentity: orNull(input.pressure?.inputIdentity),
  };
}

interface Ctx {
  bundle: HfmDeepTechnicalTimeframeBundle;
  symbol: string;
  timeframe: string;
  scope: DtiEvaluationScope;
  atSec: number;
}

function bindingState(c: Ctx): "ORCHESTRATOR_BOUND" | "UNPROVEN" | "MISMATCH" {
  const b = c.bundle.candleBodyBinding;
  if (b == null) return "UNPROVEN";
  return obj(b) && b.contract === MIF_DTI_CANDLE_BODY_BINDING_CONTRACT && b.providerId === MIF_PROVIDER_ID
    && norm(b.providerSymbol) === c.symbol && norm(b.timeframe) === c.timeframe
    && b.evaluationScope === c.scope && b.cutoffSec === c.atSec
    && str(b.sourceObservationDigest) && b.sourceObservationDigest === c.bundle.sourceObservationDigest
    && (b.server === null || str(b.server))
    && b.pressureInputIdentity === orNull(c.bundle.buyerSellerPressure?.inputIdentity)
    ? "ORCHESTRATOR_BOUND" : "MISMATCH";
}

/** Whether A6 describes exactly the snapshot A7 consumed. Never suppression authority by itself. */
function displacementBinding(c: Ctx, state: ReturnType<typeof bindingState>): DtiPressureIndependence["displacement"] {
  const d: any = c.bundle.priceDisplacement;
  const p: any = c.bundle.buyerSellerPressure;
  const base = { ownsCountedVote: false as const, status: null as string | null, kind: null as string | null };
  if (d == null) return { ...base, binding: "ABSENT", reasons: ["A6_ABSENT"] };
  if (!obj(d) || !str(d.assessmentId) || !str(d.inputIdentity)) {
    return { ...base, binding: "REJECTED", reasons: ["A6_MALFORMED"] };
  }
  const r: string[] = [];
  if (d.contractId !== MIF_PRICE_DISPLACEMENT_CONTRACT_ID || d.contractVersion !== MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION
    || d.engineId !== MIF_PRICE_DISPLACEMENT_ENGINE_ID || d.engineVersion !== MIF_PRICE_DISPLACEMENT_ENGINE_VERSION
    || d.policyId !== MIF_PRICE_DISPLACEMENT_POLICY_ID || d.policyVersion !== MIF_PRICE_DISPLACEMENT_POLICY_VERSION) {
    r.push("A6_INCOMPATIBLE_CONTRACT");
  }
  if (d.providerId !== MIF_PROVIDER_ID) r.push("A6_WRONG_PROVIDER");
  if (norm(d.providerSymbol) !== c.symbol) r.push("A6_WRONG_SYMBOL");
  if (norm(d.timeframe) !== c.timeframe) r.push("A6_WRONG_TIMEFRAME");
  if (d.status === "BLOCKED") r.push("A6_BLOCKED");
  else if (d.status === "INSUFFICIENT_DATA") r.push("A6_INSUFFICIENT_DATA");
  else if (d.status === "DEGRADED") r.push("A6_DEGRADED");
  else if (d.status === "PROVISIONAL" || d.provisional === true) r.push("A6_PROVISIONAL");
  else if (d.status !== "VALID" && d.status !== "WARNING") r.push("A6_MALFORMED");
  else if (d.confirmedEligible !== true) r.push("A6_NOT_CONFIRMED_ELIGIBLE");
  if (!r.length) {
    const directional = d.displacementKind === "BULLISH_DISPLACEMENT" || d.displacementKind === "BEARISH_DISPLACEMENT";
    if (!obj(d.metrics) || d.metrics.candleState !== "CLOSED"
      || (directional ? d.confirmed !== true : d.displacementKind !== "NO_DISPLACEMENT" || d.confirmed !== false)) {
      r.push("A6_MALFORMED");
    }
  }
  if (!r.length) {
    const q = c.bundle.integrity;
    if (!str(d.qualityRef?.inputIdentity) || !str(q?.inputIdentity)) r.push("A6_DETACHED_QUALITY");
    else if (d.qualityRef.inputIdentity !== q!.inputIdentity || d.qualityRef.status !== q!.status) r.push("A6_WRONG_QUALITY");
    if (c.bundle.tipCandleState === "STALE") r.push("A6_STALE");
    if (!sec(d.consumerAsOfSec)) r.push("A6_CUTOFF_UNAVAILABLE");
    else if (d.consumerAsOfSec !== c.atSec) r.push("A6_WRONG_CUTOFF");
    const obs = c.bundle.sourceObservationAuthority?.observations;
    const tip = Array.isArray(obs) ? obs[obs.length - 1] : undefined;
    if (tip && sec(d.metrics.openTimeSec) && tip.seriesOpenTimeSec !== d.metrics.openTimeSec) r.push("A6_STALE");
    const step = resolveTimeframeDurationSec(c.timeframe);
    if (tip && sec(tip.openUtcSec) && step != null && c.atSec - tip.openUtcSec > 3 * step) r.push("A6_STALE");
    if (state === "MISMATCH" || (state === "ORCHESTRATOR_BOUND" && c.bundle.candleBodyBinding!.displacementInputIdentity !== d.inputIdentity)) {
      r.push("A6_WRONG_SNAPSHOT");
    }
    if (!obj(p)) r.push("A6_NO_PRESSURE_COUNTERPART");
    else {
      if (!str(d.consumedSeriesContentIdentity) || !str(d.admissionLineageIdentity) || !str(d.sourceObservationRevisionKey)) {
        r.push("A6_DETACHED_SOURCE");
      } else {
        if (d.consumedSeriesContentIdentity !== p.consumedSeriesContentIdentity) r.push("A6_WRONG_SOURCE_SERIES");
        else if (d.sourceObservationRevisionKey !== p.lastConfirmedClosedRevisionKey
          || (d.consumerAsOfSec === p.consumerAsOfSec && d.admissionLineageIdentity !== p.admissionLineageIdentity)) {
          r.push("A6_WRONG_REVISION");
        }
      }
      if (d.metrics.openTimeSec !== p.lastConfirmedClosedMetrics?.openTimeSec) r.push("A6_WRONG_OBSERVATION");
      const inst = (x: any) => (obj(x) ? `${x.catalogVersion ?? ""}|${x.instrumentMetadataHash ?? ""}|${x.providerSymbol ?? ""}` : "");
      if (inst(d.instrument) !== inst(p.instrument)) r.push("A6_WRONG_INSTRUMENT");
    }
  }
  const reasons = [...new Set(r)];
  return {
    ownsCountedVote: false,
    binding: reasons.length ? "REJECTED" : "BOUND",
    status: orNull(d.status),
    kind: orNull(d.displacementKind),
    reasons: reasons.length ? reasons : [d.confirmed === true ? "A6_BOUND_NO_COUNTED_VOTE" : "A6_NO_DISPLACEMENT_NO_COUNTED_VOTE"],
  };
}

const CLAIM_TEXT = ["ownerAssessmentId", "sharedInputIdentity", "providerId", "providerSymbol", "timeframe",
  "qualityInputIdentity", "consumedSeriesContentIdentity", "admissionLineageIdentity", "observationRevisionKey",
  "sourceObservationDigest"];

function wellFormed(x: unknown): x is DtiCandleBodyDependencyClaim {
  return obj(x) && x.contract === MIF_DTI_CANDLE_BODY_DEPENDENCY_CONTRACT
    && x.dependencyGroup === MIF_DTI_PRESSURE_GROUP && x.rule === "COUNTED_DUPLICATE"
    && OWNER_FAMILIES.includes(x.ownerFamily)
    && (x.sharedEvidence === "PRICE_DISPLACEMENT" || x.sharedEvidence === "BUYER_SELLER_PRESSURE")
    && (x.evaluationScope === "LIVE" || x.evaluationScope === "HISTORICAL_AS_OF")
    && (x.server === null || str(x.server)) && sec(x.cutoffSec)
    && CLAIM_TEXT.every((k) => str(x[k]));
}

export interface DtiPressureIndependencePlan {
  skip: string | null;
  finish(vote: HfmTechnicalConfluenceFamilyVote | undefined): DtiPressureIndependence;
}

/** Decide A7 independence against the votes already counted for this assessment. */
export function planDtiPressureIndependence(input: Ctx & {
  decision: DtiSourceDecision;
  directional: boolean;
  priorVotes: readonly HfmTechnicalConfluenceFamilyVote[];
}): DtiPressureIndependencePlan {
  const c: Ctx = { ...input, symbol: norm(input.symbol), timeframe: norm(input.timeframe) };
  const p: any = obj(c.bundle.buyerSellerPressure) ? c.bundle.buyerSellerPressure : null;
  const d: any = obj(c.bundle.priceDisplacement) ? c.bundle.priceDisplacement : null;
  const state = bindingState(c);
  const displacement = displacementBinding(c, state);
  const binding: DtiPressureIndependence["binding"] = {
    providerId: MIF_PROVIDER_ID,
    server: state === "ORCHESTRATOR_BOUND" ? c.bundle.candleBodyBinding!.server : null,
    providerSymbol: c.symbol,
    timeframe: c.timeframe,
    evaluationScope: c.scope,
    cutoffSec: sec(p?.consumerAsOfSec) ? p.consumerAsOfSec : null,
    qualityInputIdentity: orNull(p?.qualityRef?.inputIdentity),
    consumedSeriesContentIdentity: orNull(p?.consumedSeriesContentIdentity),
    admissionLineageIdentity: orNull(p?.admissionLineageIdentity),
    observationRevisionKey: orNull(p?.lastConfirmedClosedRevisionKey),
    sourceObservationDigest: orNull(c.bundle.sourceObservationDigest),
    materialRevisionBinding: state,
  };

  const raw: unknown = c.bundle.candleBodyDependencyClaims;
  const claims: unknown[] = raw == null ? [] : Array.isArray(raw) ? raw : [null];
  const malformed = claims.length > MAX_CLAIMS || !claims.every(wellFormed);
  const counted = input.priorVotes.filter((v) => v.counted && v.family !== "BUYER_SELLER_PRESSURE");
  const rejected = new Set<string>();
  const owners: NonNullable<DtiPressureIndependence["countedOwner"]>[] = [];

  if (input.decision.eligible && input.directional && p) {
    const shared = new Set<string>([p.assessmentId]);
    if (displacement.binding === "BOUND") shared.add(d.assessmentId);
    for (const v of counted) {
      if (v.inputDependencyGroup === MIF_DTI_PRESSURE_GROUP) owners.push({ family: v.family, basis: "SHARED_DEPENDENCY_GROUP" });
      else if (v.sourceAssessmentIds.some((id) => shared.has(id))) owners.push({ family: v.family, basis: "SHARED_SOURCE_IDENTITY" });
    }
    if (!malformed) {
      for (const x of claims as DtiCandleBodyDependencyClaim[]) {
        const owner = counted.find((v) => v.family === x.ownerFamily && v.sourceAssessmentIds.includes(x.ownerAssessmentId));
        const viaA6 = x.sharedEvidence === "PRICE_DISPLACEMENT";
        const why = x.providerId !== MIF_PROVIDER_ID ? "CLAIM_WRONG_PROVIDER"
          : norm(x.providerSymbol) !== c.symbol ? "CLAIM_WRONG_SYMBOL"
          : norm(x.timeframe) !== c.timeframe ? "CLAIM_WRONG_TIMEFRAME"
          : x.evaluationScope !== c.scope ? "CLAIM_WRONG_SCOPE"
          : x.cutoffSec !== c.atSec ? "CLAIM_WRONG_CUTOFF"
          : state !== "ORCHESTRATOR_BOUND" ? "CLAIM_BINDING_UNPROVEN"
          : x.server !== binding.server ? "CLAIM_WRONG_SERVER"
          : x.qualityInputIdentity !== binding.qualityInputIdentity ? "CLAIM_WRONG_QUALITY"
          : x.consumedSeriesContentIdentity !== binding.consumedSeriesContentIdentity ? "CLAIM_WRONG_SOURCE_SERIES"
          : x.admissionLineageIdentity !== binding.admissionLineageIdentity
            || x.observationRevisionKey !== binding.observationRevisionKey
            || x.sourceObservationDigest !== binding.sourceObservationDigest ? "CLAIM_WRONG_REVISION"
          : viaA6 && displacement.binding !== "BOUND" ? "CLAIM_A6_NOT_BOUND"
          : viaA6 && d.confirmed !== true ? "CLAIM_A6_NO_CONFIRMED_DISPLACEMENT"
          : x.sharedInputIdentity !== (viaA6 ? d.inputIdentity : p.inputIdentity) ? "CLAIM_WRONG_SHARED_EVIDENCE"
          : !owner ? "CLAIM_OWNER_NOT_COUNTED"
          : null;
        if (why) rejected.add(why);
        else owners.push({ family: x.ownerFamily, basis: "VERIFIED_CLAIM" });
      }
    }
  }
  owners.sort((a, b) => `${a.family}|${a.basis}`.localeCompare(`${b.family}|${b.basis}`));
  const owner = owners[0] ?? null;
  const active = input.decision.eligible && input.directional;
  const skip = !active ? null : owner ? MIF_DTI_PRESSURE_DUPLICATE_SKIP : malformed ? MIF_DTI_PRESSURE_MALFORMED_SKIP : null;

  return {
    skip,
    finish(vote) {
      let outcome: DtiPressureOutcome;
      let reasonCode: string;
      let detailReasons: string[] = [];
      if (vote?.counted) {
        outcome = "COUNTED";
        reasonCode = "PRESSURE_COUNTED_INDEPENDENT";
      } else if (c.bundle.buyerSellerPressure == null) {
        outcome = "WITHHELD";
        reasonCode = "PRESSURE_WITHHELD_MISSING";
        detailReasons = ["MISSING"];
      } else if (!input.decision.eligible) {
        outcome = "WITHHELD";
        reasonCode = input.decision.reasons.includes("PRESSURE_NOT_CURRENT") ? "PRESSURE_WITHHELD_NOT_CURRENT"
          : input.decision.reasons.includes("STALE") ? "PRESSURE_WITHHELD_STALE" : "PRESSURE_WITHHELD_INELIGIBLE";
        detailReasons = [...new Set(input.decision.reasons)];
      } else if (skip === MIF_DTI_PRESSURE_DUPLICATE_SKIP) {
        outcome = "DEDUPLICATED";
        reasonCode = "PRESSURE_DEDUPLICATED_COUNTED_EVIDENCE";
        detailReasons = [`${owner!.family}:${owner!.basis}`];
      } else if (skip === MIF_DTI_PRESSURE_MALFORMED_SKIP) {
        outcome = "WITHHELD";
        reasonCode = "PRESSURE_WITHHELD_MALFORMED_DEPENDENCY";
        detailReasons = ["MALFORMED_DEPENDENCY_GROUP_METADATA"];
      } else {
        outcome = "EXCLUDED";
        reasonCode = "PRESSURE_EXCLUDED_NON_DIRECTIONAL";
        detailReasons = [vote?.skipReason ?? "non_directional"];
      }
      return {
        semantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
        outcome, reasonCode, detailReasons,
        dependencyGroup: MIF_DTI_PRESSURE_GROUP,
        evidenceNature: "MATHEMATICAL_PRESSURE_PROXY",
        isAggressorSideVolume: false,
        displacement,
        countedOwner: outcome === "DEDUPLICATED" ? owner : null,
        rejectedClaims: [...rejected].sort(),
        binding,
      };
    },
  };
}

/** Stable content only: live cutoff and request-derived identities stay provenance. */
export function pressureIndependenceIdentityContent(x: DtiPressureIndependence) {
  return {
    semantics: x.semantics, outcome: x.outcome, reasonCode: x.reasonCode, detailReasons: x.detailReasons,
    displacement: x.displacement, countedOwner: x.countedOwner, rejectedClaims: x.rejectedClaims,
    server: x.binding.server, materialRevisionBinding: x.binding.materialRevisionBinding,
  };
}
