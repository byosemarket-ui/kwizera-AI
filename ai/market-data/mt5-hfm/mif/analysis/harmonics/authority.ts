/**
 * Phase 11 — causal qualification and content-derived harmonic publication.
 * Mirrors accepted A10 authority without creating an A10 ratio dependency.
 */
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
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import type { AssessMifHarmonicPatternsInput } from "./assess-harmonic-patterns.js";
import type { MifHarmonicAssessment, MifHarmonicPolicy } from "./types.js";

export interface HarmonicContext {
  evaluation?: "LIVE" | "HISTORICAL_AS_OF" | "RETROSPECTIVE";
  catalog?: { server: string; knownAt: string; version: string; historical?: boolean } | null;
  currentContext?: PressureCurrentContext;
  graph?: MifMarketStructureSwingGraph | null;
  openSchedule?: HfmDatedOpenSchedule;
  expectedIntervalAuthority?: MifExpectedIntervalAuthority | null;
  previous?: MifHarmonicAssessment;
}

export const harmonicDigest = (value: unknown) => createHash("sha256").update(stableSerialize(value)).digest("hex");

export function qualifyHarmonic(input: AssessMifHarmonicPatternsInput) {
  const { providerSymbol, timeframe, instrument, quality, catalog, assessmentTimestamp } = input;
  const evaluation = input.evaluation ?? "RETROSPECTIVE";
  const cutoff = evaluation === "RETROSPECTIVE" ? null : parseConsumerAsOfSec(assessmentTimestamp);
  const reasons: string[] = [];
  const strict = evaluation !== "RETROSPECTIVE";
  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  if (Object.entries(input.structureParams ?? {}).some(([k, v]) => {
    const d = DEFAULT_STRUCTURE_PARAMS[k as keyof typeof DEFAULT_STRUCTURE_PARAMS];
    if (typeof d === "boolean") return typeof v !== "boolean";
    return typeof d !== "number" || typeof v !== "number" || !Number.isFinite(v) ||
      (k.endsWith("Rel") ? v < 0 || v >= 1 : !Number.isInteger(v) || v < 1 || v > 1200);
  })) reasons.push("INVALID_STRUCTURE_PARAMS");
  const rows = input.candles;
  const admission = admitNumericalObservations({
    candles: rows, timeframe, consumerAsOfSec: cutoff,
    providerId: "HFM_MT5", providerSymbol, mode: "strict", requiredClosedDepth: rows.length,
    openSchedule: input.openSchedule,
  });
  const candles = strict ? admission.exactAdmitted.filter((c) => c.candleState === "CLOSED") : rows;
  const tip = candles.at(-1);
  const dependencies = candles.map((c) => {
    const close = resolveComparableClose(c, timeframe);
    const available = parseRevisionAvailableAtSec(c);
    const revision = c as typeof c & {
      revisionAvailabilityAuthority?: string; materialRevisionId?: number;
      materialRevisionAvailableAtUtcSec?: number; openTimeUtc?: number;
    };
    if (strict && (!available || !revision.openTimeUtc || !close.comparableCloseUtcSec ||
      !["SYSTEM_FIRST_SEEN", "ENGINE3_MATERIAL_REVISION"].includes(revision.revisionAvailabilityAuthority ?? "") ||
      available !== revision.materialRevisionAvailableAtUtcSec || available > (cutoff ?? 0))) {
      reasons.push("REVISION_AUTHORITY_UNAVAILABLE");
    }
    return {
      id: harmonicDigest(c), revision: revision.materialRevisionId ?? null, authority: revision.revisionAvailabilityAuthority,
      openUtc: revision.openTimeUtc, closeUtc: close.comparableCloseUtcSec, available,
    };
  });
  const integrity = quality?.kind === "step1-data-integrity" ? quality.assessment :
    quality?.assessment.subsystems.dataIntegrity;
  let graph = input.graph;
  if (quality && !qualityAssessmentSeriesMatches(quality, rows, providerSymbol, timeframe)) {
    reasons.push("QUALITY_SERIES_MISMATCH");
  }
  if (strict) {
    if (quality?.kind === "step3-unified-quality") {
      const u = quality.assessment;
      if (!u.policyId || !u.policyVersion || !u.selectedPolicy ||
          u.selectedPolicy.policyId !== u.policyId || u.selectedPolicy.policyVersion !== u.policyVersion ||
          u.inputIdentity !== computeUnifiedInputIdentity({
            providerSymbol, consumerId: u.consumerId,
            policyId: u.policyId, policyVersion: u.policyVersion, dataIntegrityId: integrity?.inputIdentity ?? null,
            quoteId: u.subsystems.quote?.inputIdentity ?? null, instrumentId: u.subsystems.instrument?.inputIdentity ?? null,
            multiTimeframeId: u.subsystems.multiTimeframe?.inputIdentity ?? null, shadowId: u.shadow?.inputIdentity ?? null,
            includeShadow: u.shadow != null,
          })) reasons.push("UNIFIED_QUALITY_NOT_APPLICABLE");
    }
    if (!cutoff || !["LIVE", "HISTORICAL_AS_OF"].includes(evaluation)) reasons.push("INVALID_EVALUATION");
    if (rows.some((c) => c.candleState === "CLOSED" && !resolveComparableClose(c, timeframe).comparableCloseUtcSec)) {
      reasons.push("NON_COMPARABLE_DEPENDENCY");
    }
    if (!admission.strictConfirmedEligible || !tip || admission.blocking) {
      reasons.push("ADMISSION_DENIED", ...admission.withholdingReasons);
    }
    if (rows.some((c) => c.providerId !== "HFM_MT5" || c.providerSymbol !== providerSymbol || c.timeframe !== timeframe)) {
      reasons.push("SERIES_MISMATCH");
    }
    if (!instrument?.metadataComplete || instrument.providerId !== "HFM_MT5" || instrument.providerSymbol !== providerSymbol ||
        !catalog?.server?.trim() || !catalog.version || catalog.version !== instrument.catalogVersion ||
        !(Date.parse(catalog.knownAt) > 0 && Date.parse(catalog.knownAt) <= (cutoff ?? 0) * 1000 + 999) ||
        (evaluation === "HISTORICAL_AS_OF" && !catalog.historical) ||
        !Number.isInteger(instrument.digits) || instrument.digits! < 0 || instrument.digits! > 15 ||
        !(instrument.tickSize! > 0 && Number.isFinite(instrument.tickSize)) ||
        !(Math.abs(instrument.point! / Number("1e-" + instrument.digits) - 1) <= Number.EPSILON) ||
        candles.some((c) => c.instrument && (c.instrument.providerSymbol !== providerSymbol ||
          c.instrument.providerId !== "HFM_MT5" || (["digits", "point", "tickSize", "catalogVersion"] as const)
            .some((k) => c.instrument![k] != null && c.instrument![k] !== instrument[k])))) {
      reasons.push("INSTRUMENT_NOT_APPLICABLE");
    }
    if (evaluation === "LIVE" && (!tip || !input.currentContext ||
        !pressureFreshAt(input.currentContext, tip, tipRevisionKey(tip), cutoff))) reasons.push("CURRENT_NOT_FRESH");
    const expected = assessMifDataIntegrity({
      candles: [...candles], providerSymbol, timeframe,
      assessmentTimestamp, expectedIntervalAuthority: input.expectedIntervalAuthority,
      coverageRequirement: integrity?.coverageRequirementForIdentity,
    });
    const qualityStatus = quality?.assessment.status;
    if (integrity?.engineVersion !== expected.engineVersion || integrity?.contractId !== expected.contractId ||
        integrity?.contractVersion !== expected.contractVersion ||
        !quality || !["VALID", "WARNING"].includes(String(qualityStatus)) || quality.assessment.providerId !== "HFM_MT5" ||
        quality.assessment.providerSymbol !== providerSymbol || quality.assessment.assessmentTimestamp !== assessmentTimestamp ||
        !quality.assessment.assessmentId || quality.assessment.scope !== quality.kind ||
        !integrity || !["VALID", "WARNING"].includes(expected.status) || integrity.inputIdentity !== expected.inputIdentity ||
        integrity.status !== expected.status || integrity.providerSymbol !== providerSymbol || integrity.timeframe !== timeframe ||
        integrity.assessmentTimestamp !== assessmentTimestamp || integrity.providerId !== "HFM_MT5" ||
        integrity.regimeAuthorityBindDigest !== expected.regimeAuthorityBindDigest) {
      reasons.push("QUALITY_BINDING_DENIED");
    }
    if (!reasons.length && integrity) {
      if (graph === undefined) {
        graph = assessMifMarketStructure({
          candles, providerSymbol, timeframe,
          quality: { kind: "step1-data-integrity", assessment: integrity }, assessmentTimestamp,
          structureParams: params, pointInTimeMode: "strict",
        }).canonicalSwingGraph;
      }
      const check = validateCanonicalSwingGraphForConsumer({
        graph, providerSymbol, timeframe,
        closedCount: candles.length, candles, structureParams: params, qualityInputIdentity: integrity.inputIdentity,
        requireQualityEligible: true, requireAsOfApplicability: true, consumerAsOfSec: cutoff,
      });
      if (!check.ok) reasons.push(check.reason);
      else if (graph?.qualityRef.assessmentId !== integrity.assessmentId ||
        graph.qualityRef.status !== integrity.status) reasons.push("GRAPH_QUALITY_MISMATCH");
    }
  }
  return { strict, evaluation, cutoff, graph, candles, dependencies, params, reasons: [...new Set(reasons)] };
}

export function publicationHarmonic(
  input: AssessMifHarmonicPatternsInput,
  q: ReturnType<typeof qualifyHarmonic>,
  result: MifHarmonicAssessment,
  policy: MifHarmonicPolicy | null,
) {
  const { strict, evaluation, cutoff, graph, dependencies, params, reasons } = q;
  const anchors = result.detections.flatMap((det) => det.pivots.map((pivot) => {
    if (!strict) return { ...pivot, candleId: null, confirmationIndex: null, confirmationCloseUtc: null, usableUtc: null, dependencies: [] };
    const swing = graph?.swings.find((s) => s.swingId === pivot.swingId);
    const end = swing?.confirmedAtIndex;
    if (!swing || swing.status !== "CONFIRMED" && pivot.status !== "PROVISIONAL" ||
        swing.availabilityStatus !== "KNOWN" || !swing.confirmationCloseTime || !swing.evidenceUsableTime ||
        pivot.index < params.swingLeft || (end != null && end >= dependencies.length)) {
      reasons.push("ANCHOR_NOT_APPLICABLE");
      return { ...pivot, candleId: dependencies[pivot.index]?.id ?? null, confirmationIndex: end ?? null,
        confirmationCloseUtc: null, usableUtc: null, dependencies: [] };
    }
    const last = Math.min(dependencies.length - 1, end ?? pivot.index);
    const start = Math.max(0, pivot.index - params.swingLeft);
    const deps = dependencies.slice(start, last + 1);
    const usableUtc = Math.max(...deps.flatMap((d) => [d.available ?? 0, d.closeUtc ?? 0]));
    if (usableUtc > (cutoff ?? 0)) reasons.push("FUTURE_ANCHOR");
    return {
      ...pivot, candleId: dependencies[pivot.index]?.id ?? null, confirmationIndex: end ?? null,
      confirmationCloseUtc: end != null ? dependencies[end]?.closeUtc ?? null : null, usableUtc, dependencies: deps,
    };
  }));
  if (strict) {
    for (const det of result.detections) {
      if (det.lifecycle !== "CONFIRMED" && det.lifecycle !== "FAILED") continue;
      const event = det.lifecycleEventIndex;
      const d = det.pivots.find((p) => p.role === "D");
      if (!d || event == null || !Number.isSafeInteger(event) || event <= d.index || event >= dependencies.length) {
        reasons.push("LIFECYCLE_EVENT_NOT_APPLICABLE");
      }
    }
  }
  if (strict && reasons.length) {
    result.findings = result.findings.filter((f) => f.severity !== "info");
    result.status = "BLOCKED";
    result.detections = [];
    result.diagnosticsSummary = reasons.join(", ");
  } else if (result.detections.length) {
    // Publish the same causal confirmation/usable times that authority already computed.
    // Typed DTI/OD/UME consumers read detections, not a side-channel of evidence.anchors.
    let anchorOffset = 0;
    for (const det of result.detections) {
      const slice = anchors.slice(anchorOffset, anchorOffset + det.pivots.length);
      anchorOffset += det.pivots.length;
      det.pivots = det.pivots.map((pivot, i) => {
        const enriched = slice[i];
        if (!enriched || enriched.swingId !== pivot.swingId || enriched.role !== pivot.role) return pivot;
        return {
          ...pivot,
          sourceCandleId: enriched.candleId ?? pivot.sourceCandleId ?? null,
          confirmationIndex: enriched.confirmationIndex ?? null,
          confirmationCloseUtc: enriched.confirmationCloseUtc ?? null,
          usableUtc: enriched.usableUtc ?? null,
        };
      });
      const d = det.pivots.find((p) => p.role === "D");
      det.usableUtc = d?.usableUtc ?? null;
      // The first event also depends on every intervening CLOSED non-event.
      // Keep anchor usability independent of the later lifecycle decision.
      if (strict && d && det.usableUtc != null && det.lifecycleEventIndex != null) {
        for (let i = d.index + 1; i <= det.lifecycleEventIndex; i++) {
          const dep = dependencies[i]!;
          det.usableUtc = Math.max(det.usableUtc, dep.closeUtc!, dep.available!);
        }
      }
    }
  }
  const eligibleDetections = result.detections.filter((d) => d.eligible && d.prz.convergenceOk && d.lifecycle === "CONFIRMED");
  const eligible = strict && !reasons.length && eligibleDetections.length > 0 && ["VALID", "WARNING"].includes(result.status);
  const geometryId = result.detections.length ? harmonicDigest(result.detections.map((d) => d.geometryId)) : null;
  const setId = geometryId && harmonicDigest([geometryId, result.detections.map((d) => d.detectionIdentity)]);
  const previous = input.previous?.evidence;
  const supersedes: string | null = eligible && verifiedHarmonicProof(previous) && previous?.eligible &&
    previous.symbol === input.providerSymbol && previous.timeframe === input.timeframe &&
    previous.evaluation === evaluation && previous.cutoff! < cutoff! &&
    previous.setId !== setId && previous.server === input.catalog?.server ? previous.assessmentId : null;
  const body = {
    version: "2.0.0", provider: "HFM_MT5", symbol: input.providerSymbol, timeframe: input.timeframe,
    evaluation, cutoff, eligible,
    lifecycle: eligible ? "ELIGIBLE" : !strict && result.detections.length ? "REFERENCE_ONLY" :
      reasons.length ? "WITHHELD" : result.status === "INSUFFICIENT_DATA" ? "INSUFFICIENT" : "INAPPLICABLE",
    reasons: [...reasons, ...result.blockingCodes], supersedes, status: result.status,
    sourceDigest: harmonicDigest(dependencies), graphVersion: graph?.contractVersion ?? null,
    graphIdentity: graph?.graphIdentity ?? null, graphDigest: harmonicDigest(graph ?? null),
    server: input.catalog?.server ?? null, instrumentId: harmonicDigest([input.catalog, input.instrument]),
    policyDigest: harmonicDigest([policy, params]), quality: result.qualityRef,
    calendarId: input.openSchedule?.sourceRecordId ?? null,
    authorityDigest: harmonicDigest([input.openSchedule, input.currentContext]),
    geometryId, setId,
    qualityPolicyId: input.quality?.kind === "step3-unified-quality" ? harmonicDigest(input.quality.assessment.selectedPolicy) : null,
    detectionCount: result.detections.length,
    omittedDetectionIds: eligible ? [] : result.detections.map((d) => d.detectionIdentity),
    detections: eligible ? eligibleDetections : [],
    mathematicalReferenceOnly: true,
    reactionBasis: "CLOSED_REACTION_BEYOND_D_TOWARD_A",
    przReversalConfirmed: false,
    anchors,
  };
  const identity = harmonicDigest(body);
  result.inputIdentity = identity;
  result.assessmentId = "har:" + identity;
  result.traceId = input.assessmentId;
  return structuredClone({ ...body, assessmentId: result.assessmentId });
}

export type HarmonicEvidence = ReturnType<typeof publicationHarmonic>;

export function verifiedHarmonicProof(proof?: HarmonicEvidence): boolean {
  if (!proof || proof.provider !== "HFM_MT5" || proof.version !== "2.0.0") return false;
  const { assessmentId, ...body } = proof;
  return assessmentId === "har:" + harmonicDigest(body);
}

/**
 * Assessment authenticity for a strict evaluation class.
 * A verified applicable assessment with zero detections is a successful NO_MATCH,
 * not a confirmed directional harmonic. Directional consumers must still use
 * applicableHarmonic / harmonicDetectionEligible.
 */
export function applicableHarmonicAssessment(
  a: MifHarmonicAssessment | null | undefined,
  evaluation: "LIVE" | "HISTORICAL_AS_OF",
  symbol?: string,
  tf?: string,
  at?: string,
) {
  if (!a?.evidence?.eligible || a.evidence.evaluation !== evaluation || a.contractId !== "kwizera.mif.harmonic-patterns.v2" ||
      a.providerId !== "HFM_MT5" || a.contractVersion !== "2.0.0" || a.engineId !== "mif-harmonic-patterns" ||
      a.engineVersion !== "2.0.0" || !["VALID", "WARNING"].includes(a.status)) return false;
  const { assessmentId, ...body } = a.evidence;
  return body.symbol === a.providerSymbol && body.timeframe === a.timeframe && body.status === a.status &&
    harmonicDigest(body.quality) === harmonicDigest(a.qualityRef) &&
    body.symbol === (symbol ?? a.providerSymbol) && body.timeframe === (tf ?? a.timeframe) &&
    body.cutoff === parseConsumerAsOfSec(at ?? a.assessmentTimestamp) && harmonicDigest(body) === a.inputIdentity &&
    assessmentId === "har:" + a.inputIdentity && assessmentId === a.assessmentId &&
    harmonicDigest(body.detections) === harmonicDigest(a.detections.filter((d) => d.eligible && d.prz.convergenceOk && d.lifecycle === "CONFIRMED"));
}

export function applicableHarmonic(
  a: MifHarmonicAssessment | null | undefined,
  symbol?: string,
  tf?: string,
  at?: string,
) {
  if (!a?.evidence?.eligible || a.evidence.evaluation !== "LIVE" || a.contractId !== "kwizera.mif.harmonic-patterns.v2" ||
      a.providerId !== "HFM_MT5" || a.contractVersion !== "2.0.0" || a.engineId !== "mif-harmonic-patterns" ||
      a.engineVersion !== "2.0.0" || !["VALID", "WARNING"].includes(a.status)) return false;
  const { assessmentId, ...body } = a.evidence;
  const eligible = a.detections.filter((d) => d.eligible && d.prz.convergenceOk && d.lifecycle === "CONFIRMED");
  return body.symbol === a.providerSymbol && body.timeframe === a.timeframe && body.status === a.status &&
    harmonicDigest(body.quality) === harmonicDigest(a.qualityRef) &&
    body.symbol === (symbol ?? a.providerSymbol) && body.timeframe === (tf ?? a.timeframe) &&
    body.cutoff === parseConsumerAsOfSec(at ?? a.assessmentTimestamp) && harmonicDigest(body) === a.inputIdentity &&
    assessmentId === "har:" + a.inputIdentity && assessmentId === a.assessmentId &&
    eligible.length > 0 && harmonicDigest(body.detections) === harmonicDigest(eligible);
}

export function harmonicDetectionEligible(d: {
  eligible?: boolean;
  lifecycle?: string;
  prz?: { convergenceOk?: boolean };
}): boolean {
  return d.eligible === true && d.lifecycle === "CONFIRMED" && d.prz?.convergenceOk === true;
}
