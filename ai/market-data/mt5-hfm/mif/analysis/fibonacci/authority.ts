import { createHash } from "node:crypto";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { computeUnifiedInputIdentity } from "../../quality/unified/stable-identity.js";
import { assessMifDataIntegrity } from "../../quality/assess-data-integrity.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifExpectedIntervalAuthority } from "../../quality/types.js";
import { pressureFreshAt, type PressureCurrentContext } from "../buyer-seller-pressure/current-authority.js";
import { tipRevisionKey } from "../buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { admitNumericalObservations, parseConsumerAsOfSec, type HfmDatedOpenSchedule } from "../numerical-admission.js";
import { parseRevisionAvailableAtSec, resolveComparableClose } from "../market-structure/evidence-availability.js";
import { assessMifMarketStructure } from "../market-structure/assess-market-structure.js";
import { validateCanonicalSwingGraphForConsumer, type MifMarketStructureSwingGraph } from "../market-structure/swing-graph.js";
import type { AssessMifFibonacciInput } from "./assess-fibonacci.js";
import type { MifFibonacciAssessment, MifFibonacciPolicy } from "./types.js";
import { fibAligned } from "./levels.js";

export interface FibContext {
  evaluation?: "LIVE" | "HISTORICAL_AS_OF" | "RETROSPECTIVE";
  catalog?: { server: string; knownAt: string; version: string; historical?: boolean } | null;
  currentContext?: PressureCurrentContext;
  graph?: MifMarketStructureSwingGraph | null;
  openSchedule?: HfmDatedOpenSchedule;
  expectedIntervalAuthority?: MifExpectedIntervalAuthority | null;
  previous?: MifFibonacciAssessment;
}

export const digest = (value: unknown) => createHash("sha256").update(stableSerialize(value)).digest("hex");

export function qualify(input: AssessMifFibonacciInput) {
  const { providerSymbol, timeframe, instrument, quality, catalog, assessmentTimestamp } = input;
  const evaluation = input.evaluation ?? "RETROSPECTIVE";
  const cutoff = evaluation === "RETROSPECTIVE" ? null : parseConsumerAsOfSec(assessmentTimestamp);
  const reasons: string[] = [];
  const strict = evaluation !== "RETROSPECTIVE";
  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  if (Object.entries(input.structureParams ?? {}).some(([k,v]) => {
    const d = DEFAULT_STRUCTURE_PARAMS[k as keyof typeof DEFAULT_STRUCTURE_PARAMS];
    if (typeof d === "boolean") return typeof v !== "boolean";
    return typeof d !== "number" || typeof v !== "number" || !Number.isFinite(v) ||
      (k.endsWith("Rel") ? v < 0 || v >= 1 : !Number.isInteger(v) || v < 1 || v > 1200);
  })) reasons.push("INVALID_STRUCTURE_PARAMS");
  const rows = input.candles;
  const admission = admitNumericalObservations({ candles: rows, timeframe, consumerAsOfSec: cutoff,
    providerId: "HFM_MT5", providerSymbol, mode: "strict", requiredClosedDepth: rows.length,
    openSchedule: input.openSchedule });
  const candles = strict ? admission.exactAdmitted.filter(c=>c.candleState === "CLOSED") : rows;
  const tip = candles.at(-1);
  const dependencies = candles.map(c => {
    const close = resolveComparableClose(c, timeframe);
    const available = parseRevisionAvailableAtSec(c);
    const revision = c as typeof c & { revisionAvailabilityAuthority?: string; materialRevisionId?: number;
      materialRevisionAvailableAtUtcSec?: number; openTimeUtc?: number };
    if (strict && (!available || !revision.openTimeUtc || !close.comparableCloseUtcSec ||
      !["SYSTEM_FIRST_SEEN","ENGINE3_MATERIAL_REVISION"].includes(revision.revisionAvailabilityAuthority ?? "") ||
      available !== revision.materialRevisionAvailableAtUtcSec || available > (cutoff ?? 0)))
      reasons.push("REVISION_AUTHORITY_UNAVAILABLE");
    return { id: digest(c), revision: revision.materialRevisionId ?? null, authority: revision.revisionAvailabilityAuthority,
      openUtc: revision.openTimeUtc, closeUtc: close.comparableCloseUtcSec, available };
  });
  const integrity = quality?.kind === "step1-data-integrity" ? quality.assessment :
    quality?.assessment.subsystems.dataIntegrity;
  let graph = input.graph;
  if (strict) {
    if (quality?.kind === "step3-unified-quality") {
      const u = quality.assessment;
      if (!u.policyId || !u.policyVersion || !u.selectedPolicy ||
          u.selectedPolicy.policyId !== u.policyId || u.selectedPolicy.policyVersion !== u.policyVersion ||
          u.inputIdentity !== computeUnifiedInputIdentity({providerSymbol, consumerId:u.consumerId,
            policyId:u.policyId, policyVersion:u.policyVersion, dataIntegrityId:integrity?.inputIdentity ?? null,
            quoteId:u.subsystems.quote?.inputIdentity ?? null, instrumentId:u.subsystems.instrument?.inputIdentity ?? null,
            multiTimeframeId:u.subsystems.multiTimeframe?.inputIdentity ?? null, shadowId:u.shadow?.inputIdentity ?? null,
            includeShadow:u.shadow != null})) reasons.push("UNIFIED_QUALITY_NOT_APPLICABLE");
    }
    if (!cutoff || !["LIVE","HISTORICAL_AS_OF"].includes(evaluation)) reasons.push("INVALID_EVALUATION");
    if (rows.some(c=>c.candleState==="CLOSED" && !resolveComparableClose(c,timeframe).comparableCloseUtcSec))
      reasons.push("NON_COMPARABLE_DEPENDENCY");
    if (!admission.strictConfirmedEligible || !tip || admission.blocking)
      reasons.push("ADMISSION_DENIED", ...admission.withholdingReasons);
    if (rows.some(c => c.providerId !== "HFM_MT5" || c.providerSymbol !== providerSymbol || c.timeframe !== timeframe))
      reasons.push("SERIES_MISMATCH");
    if (!instrument?.metadataComplete || instrument.providerId !== "HFM_MT5" || instrument.providerSymbol !== providerSymbol ||
        !catalog?.server?.trim() || !catalog.version || catalog.version !== instrument.catalogVersion ||
        !(Date.parse(catalog.knownAt) > 0 && Date.parse(catalog.knownAt) <= (cutoff ?? 0)*1000+999) ||
        (evaluation === "HISTORICAL_AS_OF" && !catalog.historical) ||
        !Number.isInteger(instrument.digits) || instrument.digits! < 0 || instrument.digits! > 15 ||
        !(instrument.tickSize! > 0 && Number.isFinite(instrument.tickSize)) ||
        !(Math.abs(instrument.point! / Number("1e-"+instrument.digits) - 1) <= Number.EPSILON) ||
        candles.some(c => c.instrument && (c.instrument.providerSymbol !== providerSymbol ||
          c.instrument.providerId !== "HFM_MT5" || (["digits","point","tickSize","catalogVersion"] as const)
            .some(k => c.instrument![k] != null && c.instrument![k] !== instrument[k]))))
      reasons.push("INSTRUMENT_NOT_APPLICABLE");
    if (evaluation === "LIVE" && (!tip || !input.currentContext ||
        !pressureFreshAt(input.currentContext, tip, tipRevisionKey(tip), cutoff))) reasons.push("CURRENT_NOT_FRESH");
    const expected = assessMifDataIntegrity({ candles: [...candles], providerSymbol, timeframe,
      assessmentTimestamp, expectedIntervalAuthority: input.expectedIntervalAuthority,
      coverageRequirement: integrity?.coverageRequirementForIdentity });
    if (integrity?.engineVersion !== expected.engineVersion || integrity?.contractId !== expected.contractId || integrity?.contractVersion !== expected.contractVersion ||
        !quality || quality.assessment.status !== "VALID" || quality.assessment.providerId !== "HFM_MT5" ||
        quality.assessment.providerSymbol !== providerSymbol || quality.assessment.assessmentTimestamp !== assessmentTimestamp ||
        !quality.assessment.assessmentId || quality.assessment.scope !== quality.kind ||
        !integrity || expected.status !== "VALID" || integrity.inputIdentity !== expected.inputIdentity ||
        integrity.status !== expected.status || integrity.providerSymbol !== providerSymbol || integrity.timeframe !== timeframe ||
        integrity.assessmentTimestamp !== assessmentTimestamp || integrity.providerId !== "HFM_MT5" ||
        integrity.regimeAuthorityBindDigest !== expected.regimeAuthorityBindDigest)
      reasons.push("QUALITY_BINDING_DENIED");
    if (!reasons.length && integrity) {
      if (graph === undefined) graph = assessMifMarketStructure({ candles, providerSymbol, timeframe,
        quality: {kind:"step1-data-integrity", assessment:integrity}, assessmentTimestamp,
        structureParams: params, pointInTimeMode:"strict" }).canonicalSwingGraph;
      const check = validateCanonicalSwingGraphForConsumer({ graph, providerSymbol, timeframe,
        closedCount:candles.length, candles, structureParams:params, qualityInputIdentity:integrity.inputIdentity,
        requireQualityEligible:true, requireAsOfApplicability:true, consumerAsOfSec:cutoff });
      if (!check.ok) reasons.push(check.reason);
      else if (graph?.qualityRef.assessmentId !== integrity.assessmentId ||
        graph.qualityRef.status !== integrity.status) reasons.push("GRAPH_QUALITY_MISMATCH");
    }
  }
  return { strict, evaluation, cutoff, graph, candles, dependencies, params, reasons:[...new Set(reasons)] };
}

export function publication(input: AssessMifFibonacciInput, q: ReturnType<typeof qualify>, result: MifFibonacciAssessment,
  policy: MifFibonacciPolicy | null) {
  const { strict, evaluation, cutoff, graph, dependencies, params, reasons } = q;
  const anchors = [result.anchorA,result.anchorB].flatMap(anchor => {
    if (!strict || !anchor) return [];
    const swing = graph?.swings.find(s => s.swingId === anchor.swingId);
    const end = swing?.confirmedAtIndex;
    if (!swing || swing.status !== "CONFIRMED" || end !== anchor.index + params.swingRight ||
        swing.availabilityStatus !== "KNOWN" || !swing.confirmationCloseTime || !swing.evidenceUsableTime ||
        anchor.index < params.swingLeft || end >= dependencies.length ||
        fibAligned(anchor.price,anchor.price,0,input.instrument?.tickSize ?? 0) !== true) {
      reasons.push("ANCHOR_NOT_APPLICABLE");
      return [];
    }
    const deps = dependencies.slice(anchor.index-params.swingLeft,end+1);
    const usableUtc = Math.max(...deps.flatMap(d => [d.available!,d.closeUtc!]));
    if (usableUtc > (cutoff ?? 0)) reasons.push("FUTURE_ANCHOR");
    return [{...anchor, candleId:dependencies[anchor.index]!.id, confirmationIndex:end,
      confirmationCloseUtc:dependencies[end]!.closeUtc, usableUtc, dependencies:deps}];
  });
  if (strict && reasons.length) {
    result.findings = result.findings.filter(f=>f.severity !== "info");
    result.status = "BLOCKED";
    result.anchorA = result.anchorB = result.orientation = null;
    result.retracements = []; result.extensions = [];
    result.diagnosticsSummary = reasons.join(", ");
  }
  const eligible = strict && !reasons.length && anchors.length === 2 && ["VALID","WARNING"].includes(result.status);
  const levels = [...result.retracements,...result.extensions];
  const impulseId = levels.length ? digest([result.anchorA,result.anchorB,result.orientation]) : null;
  const levelSetId = impulseId && digest([impulseId, levels]);
  const previous = input.previous?.evidence;
  const supersedes: string | null = eligible && verifiedProof(previous) && previous?.eligible && previous.symbol === input.providerSymbol &&
    previous.timeframe === input.timeframe && previous.evaluation === evaluation && previous.cutoff! < cutoff! &&
    previous.impulseId !== impulseId && previous.server === input.catalog?.server ? previous.assessmentId : null;
  const body = { version:"2.0.0", provider:"HFM_MT5", symbol:input.providerSymbol, timeframe:input.timeframe,
    evaluation, cutoff, eligible, lifecycle:eligible ? "ELIGIBLE" : !strict && levels.length ? "REFERENCE_ONLY" :
      reasons.length ? "WITHHELD" : result.status === "INSUFFICIENT_DATA" ? "INSUFFICIENT" : "INAPPLICABLE",
    reasons:[...reasons,...result.blockingCodes], supersedes, status:result.status,
    sourceDigest:digest(dependencies), graphVersion:graph?.contractVersion ?? null, graphIdentity:graph?.graphIdentity ?? null, graphDigest:digest(graph ?? null),
    server:input.catalog?.server ?? null, instrumentId:digest([input.catalog,input.instrument]),
    policyDigest:digest([policy,params]), quality:result.qualityRef, calendarId:input.openSchedule?.sourceRecordId ?? null,
    authorityDigest:digest([input.openSchedule,input.currentContext]), impulseId,levelSetId,
    qualityPolicyId:input.quality?.kind === "step3-unified-quality" ? digest(input.quality.assessment.selectedPolicy) : null,
    levelCount: levels.length, omittedRatios:eligible ? [] : levels.map(l=>l.ratio),
    precisionIndeterminate:levels.some(l=>l.precisionOk == null || l.tickAligned == null),
    orientation:result.orientation, anchors, levels:eligible ? levels : [], mathematicalReferenceOnly:true };
  const identity = digest(body);
  result.inputIdentity = identity;
  result.assessmentId = "fib:"+identity;
  result.traceId = input.assessmentId;
  return structuredClone({...body, assessmentId:result.assessmentId});
}

export type FibEvidence = ReturnType<typeof publication>;
export function verifiedProof(proof?: FibEvidence): boolean {
  if (!proof || proof.provider !== "HFM_MT5" || proof.version !== "2.0.0") return false;
  const {assessmentId,...body} = proof;
  return assessmentId === "fib:"+digest(body);
}

// Compare immutable snapshots without rewriting an earlier as-of record.
export function FibonacciLifecycleAt(prior: FibEvidence, replacement: FibEvidence) {
  if (!verifiedProof(prior) || !verifiedProof(replacement)) return "INAPPLICABLE";
  return replacement.supersedes === prior.assessmentId && replacement.eligible &&
    replacement.cutoff! > prior.cutoff! ? "SUPERSEDED" : prior.lifecycle;
}
export function applicableFib(a: MifFibonacciAssessment | null | undefined, symbol?: string, tf?: string, at?: string) {
  return applicableFibAs(a, "LIVE", symbol, tf, at);
}
/**
 * P12-F009 — identical applicability proof for either strict evaluation class. Used by the
 * unified engine so a HISTORICAL_AS_OF Fibonacci may join a HISTORICAL_AS_OF pattern at the
 * SAME cutoff without weakening the strict LIVE authority above.
 */
export function applicableFibAs(a: MifFibonacciAssessment | null | undefined, evaluation: "LIVE" | "HISTORICAL_AS_OF",
  symbol?: string, tf?: string, at?: string) {
  if (!a?.evidence?.eligible || a.evidence.evaluation !== evaluation || a.contractId !== "kwizera.mif.fibonacci.v2" ||
      a.providerId !== "HFM_MT5" || a.contractVersion !== "2.0.0" || a.engineId !== "mif-fibonacci" ||
      a.engineVersion !== "2.0.0" || !["VALID","WARNING"].includes(a.status)) return false;
  const { assessmentId, ...body } = a.evidence;
  return body.symbol === a.providerSymbol && body.timeframe === a.timeframe && body.status === a.status &&
    digest(body.quality) === digest(a.qualityRef) && body.symbol === (symbol ?? a.providerSymbol) && body.timeframe === (tf ?? a.timeframe) &&
    body.cutoff === parseConsumerAsOfSec(at ?? a.assessmentTimestamp) && digest(body) === a.inputIdentity &&
    assessmentId === "fib:"+a.inputIdentity && assessmentId === a.assessmentId &&
    digest(body.levels) === digest([...a.retracements,...a.extensions]) &&
    body.impulseId === digest([a.anchorA,a.anchorB,a.orientation]);
}
