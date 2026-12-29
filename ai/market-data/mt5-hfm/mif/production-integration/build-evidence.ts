import { deepTechnicalDecisionNotes, projectDeepTechnicalSupport, projectDeepTechnicalTime } from "../analysis/deep-technical-intelligence/support-projection.js";
import { applicableFib } from "../analysis/fibonacci/authority.js";
import { applicableHarmonic } from "../analysis/harmonics/authority.js";
import { evaluateHarmonicConsumerApplicability, narrowHarmonicApplicability, projectHarmonicEvidenceForConsumer, type MifHarmonicConsumerApplicability } from "../analysis/harmonics/consumer-applicability.js";
import { projectTypedUnifiedEvidence } from "../analysis/unified/typed-unified-evidence.js";
/**
 * Phase 5D.5/5D.6 — project assessments into strategy evidence refs.
 * Prefers dedicated 5D.6 engines (structure/S-R/liquidity/momentum) over regime projections.
 * Never fabricates institutional liquidity or win probabilities.
 */
import type { MifCanonicalCandle } from "../canonical/candle.js";
import type { MifCandleState } from "../canonical/types.js";
import type { MifFibonacciAssessment } from "../analysis/fibonacci/types.js";
import type { MifHarmonicAssessment } from "../analysis/harmonics/types.js";
import type { MifLiquidityReferenceAssessment } from "../analysis/liquidity-reference/types.js";
import { selectPrimaryEligibleSweepEvent } from "../analysis/liquidity-reference/assess-liquidity-reference.js";
import type { MifMarketStructureAssessment } from "../analysis/market-structure/types.js";
import type { MifMomentumAssessment } from "../analysis/momentum/types.js";
import type { MifPriceDisplacementAssessment } from "../analysis/price-displacement/types.js";
import type { MifBuyerSellerPressureAssessment } from "../analysis/buyer-seller-pressure/types.js";
import type { MifDeepTechnicalIntelligenceAssessment } from "../analysis/deep-technical-intelligence/types.js";
import type { MifCandlestickPatternsAssessment } from "../analysis/candlestick-patterns/assess-candlestick-patterns.js";
import { adaptCandlestickPatternsToEvidence } from "../market-evidence/adapters/from-structure.js";
import { adaptChartPatternsToEvidence } from "../market-evidence/adapters/from-technical.js";
import type { MifUnifiedMarketEvidence } from "../market-evidence/types.js";
import type { MifMtfRelationshipsAssessment } from "../analysis/mtf-relationships/types.js";
import type { MifChartPatternAssessment } from "../analysis/patterns/types.js";
import type { MifMarketRegimeAssessment } from "../analysis/regime/types.js";
import type { MifSupportResistanceAssessment } from "../analysis/support-resistance/types.js";
import { buildTypedSrEvidence } from "../analysis/support-resistance/typed-sr-evidence.js";
import type { MifUnifiedChartAnalysisAssessment } from "../analysis/unified/types.js";
import type { MifStep1DataIntegrityAssessment } from "../quality/types.js";
import { getDefaultMifStrategyIntelligenceRegistry } from "../strategy-intelligence/registry.js";
import type {
  MifEvidenceFamily,
  MifEvidencePresence,
  MifStrategyEvidenceRequirement,
} from "../strategy-intelligence/types.js";
import type {
  MifDetectionEvidenceLevel,
  MifDetectionEvidenceMeasurement,
  MifDetectionEvidenceRef,
  MifMarketStructureEvidenceClass,
} from "../opportunity-detection/types.js";
import {
  classifyRegimeDtiStructureConflict,
  formatConflictNotes,
} from "./engine-conflict.js";
import { unixSecondsToIsoUtc } from "../market-evidence/adapters/from-structure.js";
import type { MifStructureEventRef } from "../analysis/market-structure/types.js";
import type { MifStructureDerivationMode } from "../analysis/market-structure/swing-graph.js";

type QualityStatus = MifDetectionEvidenceRef["qualityStatus"];

/** MS-005: dedicated Market Structure evidence only on VALID|WARNING (MS-003 aligned). */
function dedicatedStructureQuality(q: QualityStatus): boolean {
  return q === "VALID" || q === "WARNING";
}

function meas(
  id: string,
  value: number | string | boolean | null,
  unit: string | null = null,
  note: string | null = null,
): MifDetectionEvidenceMeasurement {
  return { id, name: id, value, unit, note };
}

/**
 * MS-002 — OD wire provenance for S/R and Liquidity canonical-graph consumers.
 * Proves derivationMode + graph identity match without dumping the graph.
 */
function appendCanonicalGraphConsumerProvenance(
  measurements: MifDetectionEvidenceMeasurement[],
  consumer: {
    derivationMode: MifStructureDerivationMode | null;
    canonicalGraphRef: {
      graphIdentity: string;
      assessmentId: string;
      inputIdentity?: string | null;
    } | null;
  },
  ms: MifMarketStructureAssessment | null | undefined,
): void {
  const mode = consumer.derivationMode;
  if (mode != null) {
    measurements.push(
      meas(
        "derivationMode",
        mode,
        null,
        "MS-002 consumer swing-input mode",
      ),
    );
  }
  const ref = consumer.canonicalGraphRef;
  if (ref && typeof ref.graphIdentity === "string" && ref.graphIdentity) {
    measurements.push(
      meas(
        "canonicalGraphIdentity",
        ref.graphIdentity,
        null,
        "MS-002 consumer canonicalGraphRef.graphIdentity",
      ),
    );
  }
  if (ref && typeof ref.assessmentId === "string" && ref.assessmentId) {
    measurements.push(
      meas(
        "sourceMarketStructureAssessmentId",
        ref.assessmentId,
        null,
        "MS-002 consumer canonicalGraphRef.assessmentId",
      ),
    );
  }
  if (ref && typeof ref.inputIdentity === "string" && ref.inputIdentity) {
    measurements.push(
      meas(
        "canonicalGraphInputIdentity",
        ref.inputIdentity,
        null,
        "MS-002 consumer canonicalGraphRef.inputIdentity",
      ),
    );
  }
  const msGraphId = ms?.canonicalSwingGraph?.graphIdentity ?? null;
  if (ref?.graphIdentity && msGraphId) {
    measurements.push(
      meas(
        "graphMatchesMarketStructure",
        ref.graphIdentity === msGraphId,
        null,
        "MS-002 live reuse proof — consumer graphIdentity vs MS canonicalSwingGraph",
      ),
    );
  }
  if (ref?.assessmentId && ms?.assessmentId) {
    measurements.push(
      meas(
        "assessmentMatchesMarketStructure",
        ref.assessmentId === ms.assessmentId,
        null,
        "MS-002 live reuse proof — consumer assessmentId vs MS assessmentId",
      ),
    );
  }
}

/**
 * MS-004 — OD STRUCTURE_EVENT timestamp lineage (additive; no UME dump).
 * eventTime from breakOpenTimeSec; confirmationTime from level swing when available.
 */
function appendStructureEventTimestampProvenance(
  measurements: MifDetectionEvidenceMeasurement[],
  ms: MifMarketStructureAssessment,
  events: readonly MifStructureEventRef[],
): void {
  measurements.push(
    meas(
      "observedAt",
      ms.assessmentTimestamp,
      "iso8601_utc",
      "MS-004 assessment observation time (not market occurrence)",
    ),
  );
  // MS-007 newest-first ledger — sample the tip (newest) events, not the oldest.
  for (const ev of events.slice(0, 4)) {
    const eventTime = unixSecondsToIsoUtc(ev.breakOpenTimeSec);
    const confSwingId = ev.priorLevelSwingId;
    let confirmationTime: string | null = null;
    if (confSwingId) {
      const published = Array.isArray(ms.swings) ? ms.swings : [];
      const graphSwings =
        ms.canonicalSwingGraph && Array.isArray(ms.canonicalSwingGraph.swings)
          ? ms.canonicalSwingGraph.swings
          : [];
      // Exact swingId match; published first, then uncapped graph (MS-008 pattern).
      const swing =
        published.find((s) => s.swingId === confSwingId)
        ?? graphSwings.find((s) => s.swingId === confSwingId)
        ?? null;
      if (
        swing
        && swing.status === "CONFIRMED"
        && typeof swing.confirmedAtOpenTimeSec === "number"
      ) {
        confirmationTime = unixSecondsToIsoUtc(swing.confirmedAtOpenTimeSec);
      }
    }
    measurements.push(
      meas(
        `event_${ev.type}_${ev.status}`,
        ev.priceLevel ?? null,
        "price",
        [
          `type=${ev.type}`,
          `status=${ev.status}`,
          `eventKey=${ev.eventKey}`,
          eventTime != null ? `eventTime=${eventTime}` : "eventTime=UNAVAILABLE",
          confirmationTime != null
            ? `confirmationTime=${confirmationTime}`
            : "confirmationTime=UNAVAILABLE",
          `breakOpenTimeSec=${Number.isFinite(ev.breakOpenTimeSec) ? ev.breakOpenTimeSec : "invalid"}`,
        ].join(";"),
      ),
    );
    if (eventTime != null) {
      measurements.push(
        meas(
          `eventTime_${ev.eventKey}`,
          eventTime,
          "iso8601_utc",
          "MS-004 eventTime=breakOpenTimeSec→ISO UTC",
        ),
      );
    }
    if (confirmationTime != null) {
      measurements.push(
        meas(
          `confirmationTime_${ev.eventKey}`,
          confirmationTime,
          "iso8601_utc",
          "MS-004 confirmationTime=level swing confirmedAtOpenTimeSec→ISO UTC",
        ),
      );
    }
  }
}

function primaryAvailNote(
  ms: MifMarketStructureAssessment,
  refId: string,
): string | null {
  const swing =
    (Array.isArray(ms.swings) ? ms.swings : []).find((s) => s.swingId === refId)
    ?? (ms.canonicalSwingGraph?.swings ?? []).find((s) => s.swingId === refId)
    ?? null;
  if (!swing) return null;
  const parts = [
    swing.availabilityStatus != null
      ? `availabilityStatus=${swing.availabilityStatus}`
      : null,
    swing.evidenceUsableTime != null
      ? `evidenceUsableTime=${swing.evidenceUsableTime}`
      : null,
  ].filter(Boolean);
  return parts.length ? parts.join(";") : null;
}

/**
 * MS-008 — additive primary-swing provenance for dedicated MARKET_STRUCTURE evidence.
 * Resolves primary by exact swingId; never substitutes another swing.
 * Does not attach to REGIME_PROJECTION. Does not dump full evidence strings or full graph.
 */
function appendDedicatedMsPrimaryProvenance(
  measurements: MifDetectionEvidenceMeasurement[],
  ms: MifMarketStructureAssessment,
  opts: { requirePrimaryRef: boolean },
): void {
  const graph = ms.canonicalSwingGraph ?? null;
  if (graph && typeof graph.graphIdentity === "string" && graph.graphIdentity) {
    measurements.push(
      meas(
        "canonicalGraphIdentity",
        graph.graphIdentity,
        null,
        "MS-008 lineage metadata — not a reuse proof by itself",
      ),
    );
  }
  if (graph && typeof graph.inputIdentity === "string" && graph.inputIdentity) {
    measurements.push(
      meas(
        "canonicalGraphInputIdentity",
        graph.inputIdentity,
        null,
        "MS-008 lineage metadata — not a reuse proof by itself",
      ),
    );
  }
  // P02-F005 — bounded typed structural identity (graph + consumed series + availability).
  if (graph && typeof (graph as { contractVersion?: string }).contractVersion === "string") {
    measurements.push(
      meas(
        "canonicalGraphContractVersion",
        (graph as { contractVersion: string }).contractVersion,
        null,
        "P02-F005 typed structural evidence",
      ),
    );
  }
  const consumedSeries =
    graph && typeof (graph as { consumedSeriesContentIdentity?: string | null }).consumedSeriesContentIdentity === "string"
      ? (graph as { consumedSeriesContentIdentity: string }).consumedSeriesContentIdentity
      : null;
  if (consumedSeries) {
    measurements.push(
      meas(
        "consumedSeriesContentIdentity",
        consumedSeries,
        null,
        "P02-F001/F005 exact consumed closed-series content identity",
      ),
    );
  }
  const semanticDigest =
    graph && typeof (graph as { semanticDigest?: string | null }).semanticDigest === "string"
      ? (graph as { semanticDigest: string }).semanticDigest
      : null;
  if (semanticDigest) {
    measurements.push(
      meas(
        "canonicalGraphSemanticDigest",
        semanticDigest,
        null,
        "P02-F003/F005 semantic payload digest — validate via trusted producer, not alone",
      ),
    );
  }

  if (!opts.requirePrimaryRef) return;
  const pref = ms.primaryRef;
  if (!pref?.refId) {
    measurements.push(
      meas(
        "primarySwingUnresolved",
        true,
        null,
        "MS-008 primaryRef missing — primary swing provenance omitted",
      ),
    );
    return;
  }

  // Exact identity match across published swings then full graph (same identities).
  const published = Array.isArray(ms.swings) ? ms.swings : [];
  const graphSwings = graph && Array.isArray(graph.swings) ? graph.swings : [];
  const primary =
    published.find((s) => s.swingId === pref.refId)
    ?? graphSwings.find((s) => s.swingId === pref.refId)
    ?? null;

  if (!primary) {
    measurements.push(
      meas(
        "primarySwingUnresolved",
        true,
        null,
        `MS-008 primaryRef=${pref.refId} unmatched — provenance omitted; no substitute`,
      ),
    );
    return;
  }

  measurements.push(
    meas(
      "primaryConfirmedAtIndex",
      primary.confirmedAtIndex,
      null,
      `swingId=${primary.swingId}`,
    ),
    meas(
      "primaryClassification",
      primary.classification,
      null,
      primary.classification == null ? "legitimate_null_or_absent" : null,
    ),
    meas(
      "primaryPriorSwingId",
      primary.priorSwingId,
      null,
      primary.priorSwingId == null ? "no_prior_same_kind" : null,
    ),
    meas(
      "primaryPriorPrice",
      primary.priorPrice ?? null,
      "price",
      primary.priorPrice == null ? "no_prior_same_kind" : null,
    ),
  );
  // P02-F004/F005 — primary swing availability (does not redefine pivot open fields).
  if (primary.evidenceUsableTime != null) {
    measurements.push(
      meas(
        "primaryEvidenceUsableTime",
        primary.evidenceUsableTime,
        "unix_seconds",
        "P02-F004 earliest defensible usable time",
      ),
    );
  }
  if (primary.availabilityStatus != null) {
    measurements.push(
      meas(
        "primaryAvailabilityStatus",
        primary.availabilityStatus,
        null,
        "P02-F004",
      ),
    );
  }
  if (primary.sourceRevision != null) {
    measurements.push(
      meas(
        "primarySourceRevision",
        primary.sourceRevision,
        null,
        "P02-F001 observation revision key",
      ),
    );
  }
}

function lvl(
  id: string,
  kind: string,
  price: number | null,
  side: MifDetectionEvidenceLevel["side"] = null,
  note: string | null = null,
): MifDetectionEvidenceLevel {
  return { id, kind, price, side, note };
}

function mapAssessmentStatus(status: string | null | undefined): QualityStatus {
  switch (String(status || "").toUpperCase()) {
    case "VALID":
    case "CONFIRMED":
      return "VALID";
    case "WARNING":
    case "PROVISIONAL":
      return "WARNING";
    case "DEGRADED":
      return "DEGRADED";
    case "BLOCKED":
      return "BLOCKED";
    case "INSUFFICIENT_DATA":
    case "MISSING":
      return "MISSING";
    default:
      return "UNKNOWN";
  }
}

/**
 * Prefer last CLOSED candle for assessment grounding.
 * Live Charts snapshots always append a FORMING tip — labeling every evidence
 * ref as FORMING incorrectly blocks confirmation and misleads AI.
 */
function assessmentCandleState(candles: readonly MifCanonicalCandle[]): MifCandleState | null {
  if (!candles.length) return null;
  for (let i = candles.length - 1; i >= 0; i -= 1) {
    const state = candles[i]!.candleState;
    if (state === "CLOSED") return "CLOSED";
  }
  return candles[candles.length - 1]!.candleState;
}

/** Tip state only — used when an assessment is explicitly provisional on the forming tip. */
function tipCandleState(candles: readonly MifCanonicalCandle[]): MifCandleState | null {
  if (!candles.length) return null;
  return candles[candles.length - 1]!.candleState;
}

function usableQuality(q: QualityStatus): boolean {
  return q === "VALID" || q === "WARNING" || q === "DEGRADED";
}

function ref(partial: {
  fibonacciEvidence?: MifDetectionEvidenceRef["fibonacciEvidence"];
  harmonicEvidence?: MifDetectionEvidenceRef["harmonicEvidence"];
  unifiedEvidence?: MifDetectionEvidenceRef["unifiedEvidence"];
  evidenceId: string;
  family: MifEvidenceFamily;
  presence: MifEvidencePresence;
  qualityStatus: QualityStatus;
  sourceEngine: string | null;
  sourceContractId: string | null;
  sourceContractVersion: string | null;
  sourcePolicyVersion: string | null;
  sourceAssessmentId: string | null;
  sourceInputIdentity: string | null;
  timeframe: string | null;
  timeframeRole: MifDetectionEvidenceRef["timeframeRole"];
  assessmentTimestamp: string | null;
  candleState: MifCandleState | null;
  notes?: string;
  evidenceClass?: MifMarketStructureEvidenceClass | null;
  measurements?: readonly MifDetectionEvidenceMeasurement[];
  levels?: readonly MifDetectionEvidenceLevel[];
}): MifDetectionEvidenceRef {
  return {
    ...(partial.fibonacciEvidence ? {fibonacciEvidence:partial.fibonacciEvidence} : {}),
    ...(partial.harmonicEvidence ? {harmonicEvidence:partial.harmonicEvidence} : {}),
    ...(partial.unifiedEvidence ? {unifiedEvidence:partial.unifiedEvidence} : {}),
    evidenceId: partial.evidenceId,
    family: partial.family,
    presence: partial.presence,
    sourceEngine: partial.sourceEngine,
    sourceContractId: partial.sourceContractId,
    sourceContractVersion: partial.sourceContractVersion,
    sourcePolicyVersion: partial.sourcePolicyVersion,
    sourceAssessmentId: partial.sourceAssessmentId,
    sourceInputIdentity: partial.sourceInputIdentity,
    timeframe: partial.timeframe,
    timeframeRole: partial.timeframeRole,
    assessmentTimestamp: partial.assessmentTimestamp,
    qualityStatus: partial.qualityStatus,
    candleState: partial.candleState,
    ...(partial.notes ? { notes: partial.notes } : {}),
    ...(partial.evidenceClass != null ? { evidenceClass: partial.evidenceClass } : {}),
    ...(partial.measurements?.length ? { measurements: partial.measurements } : {}),
    ...(partial.levels?.length ? { levels: partial.levels } : {}),
  };
}

function collectCatalogRequirements(): MifStrategyEvidenceRequirement[] {
  const reg = getDefaultMifStrategyIntelligenceRegistry();
  const out: MifStrategyEvidenceRequirement[] = [];
  const seen = new Set<string>();
  for (const s of reg.listStrategies()) {
    for (const req of [...s.requiredEvidence, ...s.optionalEvidence]) {
      if (seen.has(req.evidenceId)) continue;
      seen.add(req.evidenceId);
      out.push(req);
    }
  }
  return out;
}

export interface BuildProductionEvidenceInput {
  primaryTimeframe: string;
  assessmentTimestamp: string;
  dataQualityStatus: "VALID" | "WARNING" | "DEGRADED" | "BLOCKED" | "MISSING";
  integrity: MifStep1DataIntegrityAssessment | null;
  regime: MifMarketRegimeAssessment | null;
  fibonacci: MifFibonacciAssessment | null;
  chartPatterns: MifChartPatternAssessment | null;
  harmonic: MifHarmonicAssessment | null;
  /** Retained for call-site symmetry; OD context attaches unified separately. */
  unified?: MifUnifiedChartAnalysisAssessment | null;
  mtf: MifMtfRelationshipsAssessment | null;
  marketStructure?: MifMarketStructureAssessment | null;
  supportResistance?: MifSupportResistanceAssessment | null;
  liquidityReference?: MifLiquidityReferenceAssessment | null;
  momentum?: MifMomentumAssessment | null;
  priceDisplacement?: MifPriceDisplacementAssessment | null;
  buyerSellerPressure?: MifBuyerSellerPressureAssessment | null;
  deepTechnicalIntelligence?: MifDeepTechnicalIntelligenceAssessment | null;
  /** P13-F037: opportunity-context decision for the primary harmonic assessment. */
  harmonicApplicability?: MifHarmonicConsumerApplicability | null;
  candlestickPatterns?: MifCandlestickPatternsAssessment | null;
  /** Pre-projected UMEP candlestick item (optional; otherwise built from assessment). */
  umeCandlestickPatternsEvidence?: MifUnifiedMarketEvidence | null;
  umeChartPatternsEvidence?: MifUnifiedMarketEvidence[] | null;
  primaryCandles: readonly MifCanonicalCandle[];
}

/** Phase 8 — project candlestick assessment into UMEP (production path). */
export function projectUmeCandlestickPatternsEvidence(
  assessment: MifCandlestickPatternsAssessment | null | undefined,
): MifUnifiedMarketEvidence | null {
  if (!assessment) return null;
  // Incomplete transitional stubs (legacy fixtures) must not throw — skip UMEP projection.
  if (!assessment.providerSymbol || !assessment.timeframe) return null;
  try {
    return adaptCandlestickPatternsToEvidence(assessment);
  } catch {
    return null;
  }
}

/** Phase 9 — project A9 chart-pattern assessment into UMEP (production path). */
export function projectUmeChartPatternsEvidence(
  assessment: MifChartPatternAssessment | null | undefined,
): MifUnifiedMarketEvidence[] {
  if (!assessment) return [];
  if (!assessment.providerSymbol || !assessment.timeframe) return [];
  try {
    return adaptChartPatternsToEvidence(assessment);
  } catch {
    return [];
  }
}

/**
 * Build one evidence ref per catalog evidenceId from available assessments.
 */
export function buildProductionEvidenceRefs(
  input: BuildProductionEvidenceInput,
): MifDetectionEvidenceRef[] {
  const tip = tipCandleState(input.primaryCandles);
  const closedOrTip = assessmentCandleState(input.primaryCandles) ?? tip;
  const tf = input.primaryTimeframe;
  const ts = input.assessmentTimestamp;
  const reqs = collectCatalogRequirements();
  const out: MifDetectionEvidenceRef[] = [];

  const regimeQ = mapAssessmentStatus(input.regime?.status);
  const mtfQ = mapAssessmentStatus(input.mtf?.status);
  const fibQ = mapAssessmentStatus(input.fibonacci?.status);
  const geoQ = mapAssessmentStatus(input.chartPatterns?.status);
  const harQ = mapAssessmentStatus(input.harmonic?.status);
  const qualityQ = mapAssessmentStatus(input.dataQualityStatus);
  const structureQ = mapAssessmentStatus(input.marketStructure?.status);
  const srQ = mapAssessmentStatus(input.supportResistance?.status);
  const liqQ = mapAssessmentStatus(input.liquidityReference?.status);
  const momQ = mapAssessmentStatus(input.momentum?.status);
  const pdQ = mapAssessmentStatus(
    input.priceDisplacement?.status === "PROVISIONAL"
      ? "WARNING"
      : input.priceDisplacement?.status,
  );

  // MS-005: dedicated MS presence — VALID|WARNING only (never DEGRADED/BLOCKED/MISSING/UNKNOWN).
  const structureDirectPrimary =
    !!input.marketStructure
    && dedicatedStructureQuality(structureQ)
    && input.marketStructure.primaryRef != null;
  const structureDirectEventsOnly =
    !!input.marketStructure
    && dedicatedStructureQuality(structureQ)
    && input.marketStructure.primaryRef == null
    && (input.marketStructure.events?.length ?? 0) > 0;
  // P03-F003: dedicated S/R engine presence for eligible analytical primary only.
  // Display-only / BROKEN / STALE / UNKNOWN primaries must not mark PRESENT as canonical A2.
  const srAnalyticalPrimary =
    input.supportResistance
    && (
      (input.supportResistance as { analyticalPrimaryBoundary?: { boundaryId?: string } | null })
        .analyticalPrimaryBoundary
      ?? (
        input.supportResistance.primaryBoundary?.analyticalEligible
          ? input.supportResistance.primaryBoundary
          : null
      )
    );
  const srAnalyticalEligible =
    !!srAnalyticalPrimary
    && srAnalyticalPrimary.lifecycle === "ACTIVE"
    && srAnalyticalPrimary.analyticalEligible === true
    && (srAnalyticalPrimary as { availabilityStatus?: string | null }).availabilityStatus === "KNOWN"
    && (srAnalyticalPrimary as { lifecycleCoverageComplete?: boolean | null }).lifecycleCoverageComplete
      === true;
  const srEnginePresent =
    !!input.supportResistance
    && usableQuality(srQ)
    && srAnalyticalEligible;
  const srDedicatedWithheldReason = (() => {
    if (!input.supportResistance) return "DEDICATED_SR_ABSENT";
    if (!usableQuality(srQ)) return `DEDICATED_SR_QUALITY_${srQ}`;
    if (srAnalyticalPrimary == null) {
      const display = (input.supportResistance as {
        displayPrimaryBoundary?: { boundaryId?: string; lifecycle?: string } | null;
      }).displayPrimaryBoundary ?? input.supportResistance.primaryBoundary;
      if (display) {
        return `DEDICATED_SR_ANALYTICAL_PRIMARY_ABSENT display=${display.boundaryId ?? "?"} lifecycle=${display.lifecycle ?? "?"}`;
      }
      return "DEDICATED_SR_ANALYTICAL_PRIMARY_ABSENT";
    }
    if (!srAnalyticalEligible) {
      return `DEDICATED_SR_INELIGIBLE lifecycle=${srAnalyticalPrimary.lifecycle}`;
    }
    return null;
  })();
  const liqEnginePresent =
    !!input.liquidityReference
    && usableQuality(liqQ)
    && input.liquidityReference.primaryReference != null;
  const momEnginePresent =
    !!input.momentum
    && usableQuality(momQ)
    && input.momentum.direction !== "UNKNOWN"
    && input.momentum.phase !== "INSUFFICIENT_EVIDENCE";

  const displacementEnginePresent =
    !!input.priceDisplacement
    && (
      input.priceDisplacement.confirmed
      || input.priceDisplacement.displacementKind === "NO_DISPLACEMENT"
      || input.priceDisplacement.provisional
    )
    && input.priceDisplacement.displacementKind !== "BLOCKED_BY_QUALITY"
    && input.priceDisplacement.displacementKind !== "INVALID"
    && input.priceDisplacement.displacementKind !== "INSUFFICIENT_DATA";

  const regimePresent =
    !!input.regime
    && usableQuality(regimeQ)
    && input.regime.structure !== "UNKNOWN";

  const mtfPresent =
    !!input.mtf
    && usableQuality(mtfQ)
    && input.mtf.directional.relation !== "INSUFFICIENT_DATA"
    && input.mtf.directional.relation !== "UNKNOWN";

  const fibPresent =
    !!input.fibonacci && applicableFib(input.fibonacci,input.integrity?.providerSymbol,tf,ts) && input.fibonacci.qualityRef.inputIdentity === input.integrity?.inputIdentity
    && usableQuality(fibQ)
    && ((input.fibonacci.retracements?.length ?? 0) > 0
      || (input.fibonacci.extensions?.length ?? 0) > 0
      || input.fibonacci.orientation != null);

  const geoPresent =
    !!input.chartPatterns
    && usableQuality(geoQ)
    && (input.chartPatterns.detections?.length ?? 0) > 0;

  const harmonicDetectionCount = input.harmonic?.detections?.filter((d) => d.eligible && d.prz.convergenceOk).length ?? 0;
  const harApp = !input.harmonic ? null : input.harmonicApplicability
    ? narrowHarmonicApplicability(input.harmonicApplicability, "OPPORTUNITY_DETECTION", { liveOnly: true })
    : evaluateHarmonicConsumerApplicability(input.harmonic, {
      consumer: "OPPORTUNITY_DETECTION", evaluationScope: "LIVE", liveOnly: true,
      symbol: input.integrity?.providerSymbol, timeframe: tf, assessmentTimestamp: ts,
    });
  const harPresent =
    !!input.harmonic && applicableHarmonic(input.harmonic, input.integrity?.providerSymbol, tf, ts)
    && harApp?.effectiveEligible === true && harApp.sourceAssessmentId === input.harmonic.assessmentId
    && usableQuality(harQ) && harmonicDetectionCount > 0;
  const harTyped = harApp ? projectHarmonicEvidenceForConsumer(input.harmonic, harApp) : undefined;

  const structurePartialPresent =
    regimePresent
    && (input.regime!.structure === "TRENDING"
      || input.regime!.structure === "RANGING"
      || input.regime!.structure === "BREAKOUT"
      || input.regime!.structure === "TRANSITION");

  /** Regime fallback only when dedicated engine did not produce usable evidence. */
  const displacementRegimeFallback =
    !displacementEnginePresent
    && regimePresent
    && (
      (typeof input.regime!.trendEvidence?.displacementAtr === "number"
        && Number.isFinite(input.regime!.trendEvidence.displacementAtr))
      || (typeof input.regime!.breakoutEvidence?.displacementAtr === "number"
        && Number.isFinite(input.regime!.breakoutEvidence.displacementAtr))
    );

  const volPresent =
    regimePresent
    && input.regime!.volatility !== "UNKNOWN";

  const rangePresent =
    regimePresent
    && input.regime!.structure === "RANGING"
    && input.regime!.rangeEvidence != null
    && (input.regime!.rangeEvidence.high != null || input.regime!.rangeEvidence.low != null);

  const boundaryPresent =
    rangePresent
    || (regimePresent
      && input.regime!.breakoutEvidence?.boundary != null);

  const candleConfirmPresent = tip === "CLOSED";

  for (const req of reqs) {
    const family = req.family;
    let presence: MifEvidencePresence = "ABSENT";
    let qualityStatus: QualityStatus = "MISSING";
    let sourceEngine: string | null = null;
    let sourceContractId: string | null = null;
    let sourceContractVersion: string | null = null;
    let sourcePolicyVersion: string | null = null;
    let sourceAssessmentId: string | null = null;
    let sourceInputIdentity: string | null = null;
    let candleState: MifCandleState | null = closedOrTip;
    let notes: string | undefined;
    let evidenceClass: MifMarketStructureEvidenceClass | null | undefined;
    let measurements: MifDetectionEvidenceMeasurement[] = [];
    let levels: MifDetectionEvidenceLevel[] = [];

    if (req.availability === "UNSUPPORTED") {
      presence = "UNSUPPORTED";
      qualityStatus = "MISSING";
      notes = "upstream availability UNSUPPORTED — not fabricated";
    } else {
      switch (family) {
        case "DATA_QUALITY": {
          presence = input.integrity || input.dataQualityStatus !== "MISSING" ? "PRESENT" : "ABSENT";
          qualityStatus = qualityQ;
          sourceEngine = input.integrity?.engineId ?? "mif-quality-step1";
          sourceContractId = input.integrity?.contractId ?? null;
          sourceContractVersion = input.integrity?.contractVersion ?? null;
          sourcePolicyVersion = input.integrity?.policyVersion ?? null;
          sourceAssessmentId = input.integrity?.assessmentId ?? null;
          sourceInputIdentity = input.integrity?.inputIdentity ?? null;
          candleState = null;
          notes = `dataQualityStatus=${input.dataQualityStatus}`;
          break;
        }
        case "MARKET_REGIME": {
          if (regimePresent) {
            presence = "PRESENT";
            qualityStatus = regimeQ;
            sourceEngine = input.regime!.engineId;
            sourceContractId = input.regime!.contractId;
            sourceContractVersion = input.regime!.contractVersion;
            sourcePolicyVersion = input.regime!.policyVersion;
            sourceAssessmentId = input.regime!.assessmentId;
            sourceInputIdentity = input.regime!.inputIdentity;
            notes = [
              `direction=${input.regime!.direction}`,
              `structure=${input.regime!.structure}`,
              `volatility=${input.regime!.volatility}`,
            ].join("; ");
          } else if (input.regime) {
            presence = "INVALID";
            qualityStatus = regimeQ;
            sourceAssessmentId = input.regime.assessmentId;
            notes = `regime present but unusable status=${input.regime.status}`;
          }
          break;
        }
        case "MULTI_TIMEFRAME_RELATIONSHIP": {
          if (mtfPresent) {
            presence = "PRESENT";
            qualityStatus = mtfQ;
            sourceEngine = input.mtf!.engineId;
            sourceContractId = input.mtf!.contractId;
            sourceContractVersion = input.mtf!.contractVersion;
            sourcePolicyVersion = input.mtf!.policyVersion;
            sourceAssessmentId = input.mtf!.assessmentId;
            sourceInputIdentity = input.mtf!.inputIdentity;
            notes = [
              `relation=${input.mtf!.directional.relation}`,
              `hasConflict=${input.mtf!.conflicts.hasConflict}`,
              `conflictKind=${input.mtf!.conflicts.conflictKind ?? "none"}`,
              `pullbackCompatible=${input.mtf!.conflicts.pullbackCompatible}`,
            ].join("; ");
          } else if (input.mtf) {
            presence = "ABSENT";
            qualityStatus = mtfQ;
            sourceAssessmentId = input.mtf.assessmentId;
            notes = `relation=${input.mtf.directional.relation}; status=${input.mtf.status}`;
          }
          break;
        }
        case "FIBONACCI": {
          if (fibPresent) {
            const fib = input.fibonacci!;
            presence = "PRESENT";
            qualityStatus = fibQ;
            sourceEngine = fib.engineId;
            sourceContractId = fib.contractId;
            sourceContractVersion = fib.contractVersion;
            sourcePolicyVersion = fib.policyVersion;
            sourceAssessmentId = fib.assessmentId;
            sourceInputIdentity = fib.inputIdentity;
            notes = [
              `orientation=${fib.orientation ?? "none"}`,
              `grade=from_assessment`,
              fib.anchorA ? `anchorA=${fib.anchorA.price}@${fib.anchorA.timeSec}` : null,
              fib.anchorB ? `anchorB=${fib.anchorB.price}@${fib.anchorB.timeSec}` : null,
            ].filter(Boolean).join("; ");
            if (fib.anchorA) {
              levels.push(lvl(
                `fib.anchorA.${fib.anchorA.swingId}`,
                "FIBONACCI_ANCHOR",
                fib.anchorA.price,
                fib.anchorA.kind === "HIGH" ? "HIGH" : "LOW",
                `swingId=${fib.anchorA.swingId};status=CONFIRMED`,
              ));
            }
            if (fib.anchorB) {
              levels.push(lvl(
                `fib.anchorB.${fib.anchorB.swingId}`,
                "FIBONACCI_ANCHOR",
                fib.anchorB.price,
                fib.anchorB.kind === "HIGH" ? "HIGH" : "LOW",
                `swingId=${fib.anchorB.swingId};status=CONFIRMED`,
              ));
            }
            for (const r of fib.retracements) {
              levels.push(lvl(
                `fib.ret.${r.ratio}`,
                "FIBONACCI_RETRACEMENT",
                r.price,
                "MID",
                `ratio=${r.ratio};method=swing_anchors`,
              ));
              measurements.push(meas(`fibRetracement_${r.ratio}`, r.price, "price", `ratio=${r.ratio}`));
            }
            for (const e of fib.extensions) {
              levels.push(lvl(
                `fib.ext.${e.ratio}`,
                "FIBONACCI_EXTENSION",
                e.price,
                "MID",
                `ratio=${e.ratio};method=swing_anchors`,
              ));
            }
            measurements.push(
              meas("symbol", fib.providerSymbol, null, null),
              meas("timeframe", fib.timeframe, null, null),
              meas("calculationStatus", fib.status, null, null),
            );
          } else if (input.fibonacci) {
            presence = "ABSENT";
            qualityStatus = fibQ;
            sourceAssessmentId = input.fibonacci.assessmentId;
            notes = `fibonacci status=${input.fibonacci.status}; no actionable levels`;
          }
          break;
        }
        case "GEOMETRIC_PATTERN": {
          if (geoPresent) {
            presence = "PRESENT";
            qualityStatus = geoQ;
            sourceEngine = input.chartPatterns!.engineId;
            sourceContractId = input.chartPatterns!.contractId;
            sourceContractVersion = input.chartPatterns!.contractVersion;
            sourcePolicyVersion = input.chartPatterns!.policyVersion;
            sourceAssessmentId = input.chartPatterns!.assessmentId;
            sourceInputIdentity = input.chartPatterns!.inputIdentity;
            const first = input.chartPatterns!.detections.find((d) => d.lifecycle === "CONFIRMED")
              ?? input.chartPatterns!.detections[0]!;
            notes = [
              `patternType=${first.patternType}`,
              `lifecycle=${first.lifecycle}`,
              `confirmDir=${first.confirmation.direction}`,
              `confirmMet=${first.confirmation.met}`,
              `scope=${input.chartPatterns!.evaluationScope ?? "UNSPECIFIED"}`,
              `lineage=${input.chartPatterns!.swingLineage ?? "INDEPENDENT_GEOMETRY"}`,
              `count=${input.chartPatterns!.detections.length}`,
              first.neckline
                ? `neckline=${first.neckline.priceAtEnd}@${first.neckline.timeSecEnd}`
                : null,
              first.geometryAvailableAtSec != null
                ? `geometryAvailableAtSec=${first.geometryAvailableAtSec}`
                : null,
            ].filter(Boolean).join("; ");
            measurements.push(
              meas("patternType", first.patternType, null, null),
              meas("lifecycle", first.lifecycle, null, null),
              meas("confirmationDirection", first.confirmation.direction, null, null),
              meas("evaluationScope", input.chartPatterns!.evaluationScope ?? null, null, null),
              meas("swingLineage", input.chartPatterns!.swingLineage ?? null, null, null),
              meas("patternIdentity", first.patternIdentity ?? first.detectionIdentity, null, null),
              meas("correlationGroupId", first.correlationGroupId ?? null, null, null),
              meas("geometryAvailableAtSec", first.geometryAvailableAtSec ?? null, null, null),
              meas("necklinePrice", first.neckline?.priceAtEnd ?? first.neckline?.priceAtStart ?? null, null, null),
              meas("necklineTimeSec", first.neckline?.timeSecEnd ?? first.neckline?.timeSecStart ?? null, null, null),
              meas("pivotRoles", first.pivots.map((p) => p.role).join(","), null, null),
            );
          } else if (input.chartPatterns) {
            presence = "ABSENT";
            qualityStatus = geoQ;
            sourceAssessmentId = input.chartPatterns.assessmentId;
            notes = `geometric status=${input.chartPatterns.status}; detections=0`;
          }
          break;
        }
        case "HARMONIC_PATTERN": {
          if (harPresent) {
            presence = "PRESENT";
            qualityStatus = harQ;
            sourceEngine = input.harmonic!.engineId;
            sourceContractId = input.harmonic!.contractId;
            sourceContractVersion = input.harmonic!.contractVersion;
            sourcePolicyVersion = input.harmonic!.policyVersion;
            sourceAssessmentId = input.harmonic!.assessmentId;
            sourceInputIdentity = input.harmonic!.inputIdentity;
            notes = `harmonic detections=${harmonicDetectionCount}; status=${input.harmonic!.status}; eligible=${input.harmonic!.evidence?.eligible === true}; reactionBasis=CLOSED_REACTION_BEYOND_D_TOWARD_A; przReversalConfirmed=false`;
          } else if (input.harmonic) {
            presence = "ABSENT";
            qualityStatus = harQ;
            sourceAssessmentId = input.harmonic.assessmentId;
            notes = `harmonic status=${input.harmonic.status}; detections=0`;
          }
          break;
        }
        case "MARKET_STRUCTURE": {
          // MS-005 classification: DIRECT_PRIMARY | DIRECT_EVENTS_ONLY | REGIME_PROJECTION | absent.
          // DEGRADED MS never becomes dedicated PRESENT via regime fallback.
          if (structureDirectPrimary) {
            const ms = input.marketStructure!;
            const pref = ms.primaryRef!;
            presence = "PRESENT";
            qualityStatus = structureQ;
            evidenceClass = "DIRECT_PRIMARY";
            sourceEngine = ms.engineId;
            sourceContractId = ms.contractId;
            sourceContractVersion = ms.contractVersion;
            sourcePolicyVersion = ms.policyVersion;
            sourceAssessmentId = ms.assessmentId;
            sourceInputIdentity = ms.inputIdentity;
            notes = [
              `evidenceClass=DIRECT_PRIMARY`,
              `refId=${pref.refId}`,
              `refType=${pref.refType}`,
              `refSide=${pref.refSide}`,
              `confirmed=TRUE`,
              `swingState=CONFIRMED`,
              // P04-F008 — do not hardcode BEFORE_SWEEP; MS descriptive primary is structural context.
              `temporalOrder=UNKNOWN`,
              `bias=${ms.bias}`,
              `price=${pref.price}`,
              ms.canonicalSwingGraph?.graphIdentity
                ? `canonicalGraphIdentity=${ms.canonicalSwingGraph.graphIdentity}`
                : null,
              ms.canonicalSwingGraph?.consumedSeriesContentIdentity
                ? `consumedSeriesContentIdentity=${ms.canonicalSwingGraph.consumedSeriesContentIdentity}`
                : null,
              primaryAvailNote(ms, pref.refId),
            ].filter(Boolean).join("; ");
            levels.push(lvl(
              pref.refId,
              pref.refType || "STRUCTURE_REF",
              pref.price,
              pref.refSide === "BUY_SIDE" ? "HIGH" : pref.refSide === "SELL_SIDE" ? "LOW" : "OTHER",
              `confirmed=TRUE;bias=${ms.bias};engine=${ms.engineId}`,
            ));
            measurements.push(
              meas("evidenceClass", "DIRECT_PRIMARY", null, "MS-005 dedicated primary Market Structure"),
              meas("symbol", ms.providerSymbol, null, null),
              meas("timeframe", ms.timeframe, null, null),
              meas("bias", ms.bias, null, null),
              meas("structurePrice", pref.price, "price", `refId=${pref.refId}`),
              meas("calculationStatus", ms.status, null, null),
              meas("dataQualityStatus", structureQ, null, null),
            );
            // MS-008: primary-only swing provenance + optional graph lineage.
            appendDedicatedMsPrimaryProvenance(measurements, ms, { requirePrimaryRef: true });
            // MS-004: eventTime/confirmationTime on OD wire (capped).
            appendStructureEventTimestampProvenance(measurements, ms, ms.events ?? []);
          } else if (structureDirectEventsOnly) {
            const ms = input.marketStructure!;
            const events = ms.events ?? [];
            presence = "PRESENT";
            qualityStatus = structureQ;
            evidenceClass = "DIRECT_EVENTS_ONLY";
            sourceEngine = ms.engineId;
            sourceContractId = ms.contractId;
            sourceContractVersion = ms.contractVersion;
            sourcePolicyVersion = ms.policyVersion;
            sourceAssessmentId = ms.assessmentId;
            sourceInputIdentity = ms.inputIdentity;
            notes = [
              `evidenceClass=DIRECT_EVENTS_ONLY`,
              `primaryRef=ABSENT`,
              `eventCount=${events.length}`,
              `bias=${ms.bias}`,
              `notInventedPrimaryRef=TRUE`,
            ].join("; ");
            measurements.push(
              meas("evidenceClass", "DIRECT_EVENTS_ONLY", null, "MS-005 direct events without primaryRef"),
              meas("symbol", ms.providerSymbol, null, null),
              meas("timeframe", ms.timeframe, null, null),
              meas("bias", ms.bias, null, null),
              meas("eventCount", events.length, null, null),
              meas("calculationStatus", ms.status, null, null),
              meas("dataQualityStatus", structureQ, null, null),
            );
            // Graph lineage only — no primary swing provenance without primaryRef.
            appendDedicatedMsPrimaryProvenance(measurements, ms, { requirePrimaryRef: false });
            // MS-004: eventTime/confirmationTime on OD wire (capped).
            appendStructureEventTimestampProvenance(measurements, ms, events);
          } else if (structurePartialPresent) {
            // Regime-only projection — never dedicated MS; preserve regime provenance.
            const msStatus = input.marketStructure
              ? mapAssessmentStatus(input.marketStructure.status)
              : null;
            presence = "PRESENT";
            qualityStatus = regimeQ;
            evidenceClass = "REGIME_PROJECTION";
            sourceEngine = input.regime!.engineId;
            sourceContractId = input.regime!.contractId;
            sourceContractVersion = input.regime!.contractVersion;
            sourcePolicyVersion = input.regime!.policyVersion;
            sourceAssessmentId = input.regime!.assessmentId;
            sourceInputIdentity = input.regime!.inputIdentity;
            notes = [
              `evidenceClass=REGIME_PROJECTION`,
              `PARTIAL projection from regime.structure=${input.regime!.structure}`,
              `notDedicatedMarketStructure=TRUE`,
              `dedicatedStructureEngineUnavailable=TRUE`,
              msStatus != null ? `marketStructureStatus=${msStatus}` : null,
              msStatus === "DEGRADED"
                ? `degradedMsNotPromoted=TRUE`
                : null,
            ].filter(Boolean).join("; ");
            measurements.push(
              meas(
                "evidenceClass",
                "REGIME_PROJECTION",
                null,
                "MS-005 regime projection — not dedicated Market Structure",
              ),
              meas("regimeStructure", input.regime!.structure, null, null),
              meas("notDedicatedMarketStructure", true, null, null),
              ...(msStatus != null
                ? [meas("marketStructureStatus", msStatus, null, "withheld or unusable dedicated MS")]
                : []),
            );
          } else {
            presence = "ABSENT";
            qualityStatus =
              input.marketStructure != null
                && (structureQ === "BLOCKED"
                  || structureQ === "MISSING"
                  || structureQ === "UNKNOWN"
                  || structureQ === "DEGRADED")
                ? structureQ === "DEGRADED"
                  ? "DEGRADED"
                  : structureQ === "UNKNOWN"
                    ? "MISSING"
                    : structureQ
                : "MISSING";
            evidenceClass = null;
            notes = [
              "MARKET_STRUCTURE — no dedicated or regime projection available",
              input.marketStructure
                ? `marketStructureStatus=${structureQ}`
                : "marketStructure=ABSENT",
            ].join("; ");
          }
          break;
        }
        case "PRICE_DISPLACEMENT": {
          if (displacementEnginePresent && input.priceDisplacement) {
            const pd = input.priceDisplacement;
            const m = pd.metrics;
            presence = "PRESENT";
            qualityStatus = pd.provisional
              ? "WARNING"
              : pd.confirmed
                ? pdQ
                : pd.displacementKind === "NO_DISPLACEMENT"
                  ? pdQ
                  : "DEGRADED";
            sourceEngine = pd.engineId;
            sourceContractId = pd.contractId;
            sourceContractVersion = pd.contractVersion;
            sourcePolicyVersion = pd.policyVersion;
            sourceAssessmentId = pd.assessmentId;
            sourceInputIdentity = pd.inputIdentity;
            candleState = m?.candleState === "CLOSED" || m?.candleState === "FORMING"
              ? m.candleState
              : tip;
            const dir =
              pd.displacementKind === "BULLISH_DISPLACEMENT"
                ? "UP"
                : pd.displacementKind === "BEARISH_DISPLACEMENT"
                  ? "DOWN"
                  : m?.direction === "UP" || m?.direction === "DOWN"
                    ? m.direction
                    : "NONE";
            // Range expansion (TR/ATR) is descriptive only — not Momentum Expansion phase.
            const rangeExpand =
              m?.trueRangeAtr != null && Number.isFinite(m.trueRangeAtr) && m.trueRangeAtr >= 1.2;
            // P06-F020 — EXPANDING phase only for confirmed dedicated directional displacement.
            const phase = pd.provisional
              ? "FORMING"
              : pd.confirmed
                ? "DISPLACEMENT_CONFIRMED"
                : "STABLE";
            const dedicatedNonStructural =
              pd.confirmed === true
              && m?.strongCandle === true
              && !pd.structuralDisplacement;
            // candleOnly remains a descriptive flag for strong non-structural candles;
            // generic candle-only without dedicated confirmation stays rejectable by B9.
            const candleOnly =
              m?.strongCandle === true
              && !pd.structuralDisplacement
              && pd.confirmed !== true;
            notes = [
              `kind=${pd.displacementKind}`,
              `direction=${dir}`,
              `phase=${phase}`,
              `atrExpand=${rangeExpand ? "TRUE" : "FALSE"}`,
              `expand=${pd.confirmed ? "TRUE" : "FALSE"}`,
              `magnitude=${m?.bodyAtr ?? "null"}`,
              `magnitudeUnit=body_atr`,
              `trAtr=${m?.trueRangeAtr ?? "null"}`,
              `atr=${m?.atr ?? "null"}`,
              `priorAtr=${m?.priorAtr ?? "null"}`,
              `atrPeriod=${m?.atrPeriod ?? pd.calculationParameters.atrPeriod}`,
              `atrMethod=${m?.atrMethodId ?? pd.calculationParameters.atrMethodId}`,
              `atrUnit=price`,
              `closeLoc=${m?.closeLocation ?? "null"}`,
              `closeState=${m?.candleState ?? tip ?? "UNKNOWN"}`,
              `strongCandle=${m?.strongCandle === true ? "TRUE" : "FALSE"}`,
              `structuralBreak=${m?.structuralBreak === true ? "TRUE" : "FALSE"}`,
              `structuralDisplacement=${pd.structuralDisplacement ? "TRUE" : "FALSE"}`,
              `candleOnly=${candleOnly ? "TRUE" : "FALSE"}`,
              `dedicatedNonStructural=${dedicatedNonStructural ? "TRUE" : "FALSE"}`,
              `dedicatedA6=TRUE`,
              `confirmed=${pd.confirmed ? "TRUE" : "FALSE"}`,
              `confirmedEligible=${pd.confirmedEligible === true ? "TRUE" : "FALSE"}`,
              `provisional=${pd.provisional ? "TRUE" : "FALSE"}`,
              `openTimeSec=${m?.openTimeSec ?? "null"}`,
              `closeTimeSec=${m?.closeTimeSec ?? "null"}`,
              `assessmentId=${pd.assessmentId}`,
              `inputIdentity=${pd.inputIdentity}`,
              pd.sourceObservationRevisionKey
                ? `observationRevisionKey=${pd.sourceObservationRevisionKey}`
                : null,
              pd.consumerAsOfSec != null ? `consumerAsOfSec=${pd.consumerAsOfSec}` : null,
              pd.admissionLineageIdentity
                ? `admissionLineageIdentity=${pd.admissionLineageIdentity}`
                : null,
              Array.isArray(pd.withholdingReasons) && pd.withholdingReasons.length
                ? `withholding=${pd.withholdingReasons.join(",")}`
                : null,
              `engine=mif-price-displacement`,
              `contract=${pd.contractId}@${pd.contractVersion}`,
              `contractId=${pd.contractId}`,
              `contractVersion=${pd.contractVersion}`,
            ].filter(Boolean).join("; ");
            measurements.push(
              meas("symbol", pd.providerSymbol, null, null),
              meas("timeframe", pd.timeframe, null, null),
              meas("displacementKind", pd.displacementKind, null, null),
              meas("direction", dir, null, null),
              meas("phase", phase, null, null),
              meas("confirmed", pd.confirmed === true, null, null),
              meas("confirmedEligible", pd.confirmedEligible === true, null, null),
              meas("magnitudeUnit", "body_atr", null, null),
              meas("atr", m?.atr ?? null, "price", "ATR absolute (SMA-of-TR); not a ratio"),
              meas("priorAtr", m?.priorAtr ?? null, "price", "causal prior ATR excluding tip TR"),
              meas("atrPeriod", m?.atrPeriod ?? pd.calculationParameters.atrPeriod, "bars", null),
              meas("atrMethod", m?.atrMethodId ?? pd.calculationParameters.atrMethodId, null, null),
              meas("trAtr", m?.trueRangeAtr ?? null, "atr_ratio", "trueRange/ATR — dimensionless"),
              meas("bodyAtr", m?.bodyAtr ?? null, "atr_ratio", "body/ATR — dimensionless"),
              meas("tipOpenTimeSec", m?.openTimeSec ?? null, "unix_sec", null),
              meas("tipCloseTimeSec", m?.closeTimeSec ?? null, "unix_sec", null),
              meas(
                "observationRevisionKey",
                pd.sourceObservationRevisionKey ?? null,
                null,
                null,
              ),
              meas("consumerAsOfSec", pd.consumerAsOfSec ?? null, "unix_sec", null),
              meas("admissionLineageIdentity", pd.admissionLineageIdentity ?? null, null, null),
              meas("contractId", pd.contractId, null, null),
              meas("contractVersion", pd.contractVersion, null, null),
              meas("consumedSeriesContentIdentity", pd.consumedSeriesContentIdentity, null, null),
              meas("candleState", m?.candleState ?? tip ?? "UNKNOWN", null, null),
              meas("calculationStatus", pd.status, null, null),
              meas("dataQualityStatus", qualityStatus, null, null),
              meas("snapshotRef", pd.assessmentId, null, null),
              meas("typedContractId", "kwizera.mif.typed-price-displacement-evidence.v1", null, null),
              meas("typedContractVersion", "1.1.0", null, null),
            );
            if (m?.structuralBoundaryPrice != null) {
              levels.push(lvl(
                m.structuralBoundaryRefId ?? "displacement.boundary",
                "DISPLACEMENT_BOUNDARY",
                m.structuralBoundaryPrice,
                m.structuralBoundarySide === "RESISTANCE"
                  ? "HIGH"
                  : m.structuralBoundarySide === "SUPPORT"
                    ? "LOW"
                    : "OTHER",
                `side=${m.structuralBoundarySide}`,
              ));
            }
          } else if (displacementRegimeFallback) {
            // Explicit PARTIAL fallback when dedicated engine unavailable.
            presence = "PRESENT";
            qualityStatus = "DEGRADED";
            sourceEngine = input.regime!.engineId;
            sourceContractId = input.regime!.contractId;
            sourceAssessmentId = input.regime!.assessmentId;
            const atr = input.regime!.trendEvidence?.displacementAtr
              ?? input.regime!.breakoutEvidence?.displacementAtr;
            const dir =
              input.regime!.direction === "UP"
                ? "UP"
                : input.regime!.direction === "DOWN"
                  ? "DOWN"
                  : "UNKNOWN";
            const expanding =
              (typeof atr === "number" && atr >= 1)
              || input.momentum?.phase === "EXPANDING";
            notes = [
              `direction=${dir}`,
              `phase=${expanding ? "EXPANDING" : "STABLE"}`,
              `atrExpand=${expanding ? "TRUE" : "FALSE"}`,
              `expand=${expanding ? "TRUE" : "FALSE"}`,
              `magnitude=${atr ?? "null"}`,
              `closeState=${tip === "CLOSED" ? "CLOSED" : tip ?? "UNKNOWN"}`,
              `PARTIAL from regime displacementAtr — dedicated engine unavailable`,
            ].join("; ");
          } else if (input.priceDisplacement) {
            // P06-F003 — preserve truthful provenance on ABSENT/withheld dedicated assessments.
            presence = "ABSENT";
            qualityStatus = pdQ === "UNKNOWN" ? "MISSING" : pdQ;
            sourceEngine = input.priceDisplacement.engineId;
            sourceContractId = input.priceDisplacement.contractId;
            sourceContractVersion = input.priceDisplacement.contractVersion;
            sourcePolicyVersion = input.priceDisplacement.policyVersion;
            sourceAssessmentId = input.priceDisplacement.assessmentId;
            sourceInputIdentity = input.priceDisplacement.inputIdentity;
            notes = [
              `PRICE_DISPLACEMENT status=${input.priceDisplacement.status}`,
              `kind=${input.priceDisplacement.displacementKind}`,
              `confirmed=${input.priceDisplacement.confirmed ? "TRUE" : "FALSE"}`,
              `engine=${input.priceDisplacement.engineId}`,
              `assessmentId=${input.priceDisplacement.assessmentId}`,
              `ABSENT — dedicated assessment present but not presentable`,
            ].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "PRICE_DISPLACEMENT — dedicated engine and regime fallback both unavailable";
          }
          break;
        }
        case "VOLATILITY": {
          if (volPresent) {
            presence = "PRESENT";
            qualityStatus = regimeQ;
            sourceEngine = input.regime!.engineId;
            sourceAssessmentId = input.regime!.assessmentId;
            const expanding =
              input.regime!.volatility === "HIGH" || input.regime!.volatility === "EXTREME";
            notes = [
              `volState=${input.regime!.volatility}`,
              `volatility=${input.regime!.volatility}`,
              `expand=${expanding ? "TRUE" : "FALSE"}`,
              `directional=${input.regime!.direction === "UP" || input.regime!.direction === "DOWN" ? "TRUE" : "FALSE"}`,
              `atrRatio=${input.regime!.volatilityEvidence?.atrRatio ?? "null"}`,
            ].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "volatility UNKNOWN or regime unusable";
          }
          break;
        }
        case "RANGE_STRUCTURE": {
          if (rangePresent) {
            presence = "PRESENT";
            qualityStatus = regimeQ;
            sourceEngine = input.regime!.engineId;
            sourceAssessmentId = input.regime!.assessmentId;
            notes = [
              `rangeHigh=${input.regime!.rangeEvidence.high}`,
              `rangeLow=${input.regime!.rangeEvidence.low}`,
              `high=${input.regime!.rangeEvidence.high}`,
              `low=${input.regime!.rangeEvidence.low}`,
            ].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "RANGE_STRUCTURE absent — regime not ranging with bounds";
          }
          break;
        }
        case "SUPPORT_RESISTANCE": {
          if (srEnginePresent) {
            const b = srAnalyticalPrimary!;
            const typedSr = buildTypedSrEvidence(input.supportResistance!);
            const active = input.supportResistance!.boundaries.filter(
              (x) =>
                x.lifecycle === "ACTIVE"
                && x.analyticalEligible === true
                && x.availabilityStatus === "KNOWN"
                && x.lifecycleCoverageComplete === true,
            );
            const bestSupport = active
              .filter((x) => x.kind === "SUPPORT")
              .sort((a, c) => (c.rawOverlapCount ?? c.touchCount) - (a.rawOverlapCount ?? a.touchCount))[0]
              ?? null;
            const bestResistance = active
              .filter((x) => x.kind === "RESISTANCE")
              .sort((a, c) => (c.rawOverlapCount ?? c.touchCount) - (a.rawOverlapCount ?? a.touchCount))[0]
              ?? null;
            presence = "PRESENT";
            qualityStatus = srQ;
            sourceEngine = input.supportResistance!.engineId;
            sourceContractId = input.supportResistance!.contractId;
            sourceContractVersion = input.supportResistance!.contractVersion;
            sourcePolicyVersion = input.supportResistance!.policyVersion;
            sourceAssessmentId = input.supportResistance!.assessmentId;
            sourceInputIdentity = input.supportResistance!.inputIdentity;
            notes = [
              `boundaryId=${b.boundaryId}`,
              `kind=${b.kind}`,
              `mid=${b.mid}`,
              `high=${b.high}`,
              `low=${b.low}`,
              `zoneRevisionId=${b.zoneRevisionId ?? typedSr.analyticalPrimary?.zoneRevisionId ?? ""}`,
              `logicalZoneId=${b.logicalZoneId ?? ""}`,
              `zoneUsableTimeSec=${b.zoneUsableTimeSec ?? ""}`,
              `availabilityStatus=${b.availabilityStatus ?? ""}`,
              `lifecycleCoverageComplete=${b.lifecycleCoverageComplete === true}`,
              `rawOverlapCount=${b.rawOverlapCount ?? ""}`,
              `contactEpisodeCount=${b.contactEpisodeCount ?? ""}`,
              `touchCountLegacy=${b.touchCount}`,
              `analyticalEligible=true`,
              bestSupport ? `supportMid=${bestSupport.mid}` : null,
              bestResistance ? `resistanceMid=${bestResistance.mid}` : null,
              `lifecycle=${b.lifecycle}`,
              input.supportResistance!.derivationMode
                ? `derivationMode=${input.supportResistance!.derivationMode}`
                : null,
              typedSr.graphIdentity ? `graphIdentity=${typedSr.graphIdentity}` : null,
              typedSr.consumedSeriesIdentity
                ? `consumedSeriesIdentity=${typedSr.consumedSeriesIdentity}`
                : null,
              ...(typedSr.limitations ?? []).slice(0, 4),
            ].filter(Boolean).join("; ");
            levels.push(lvl(
              b.boundaryId,
              b.kind,
              b.mid,
              "MID",
              `high=${b.high};low=${b.low};lifecycle=${b.lifecycle};zoneRevisionId=${b.zoneRevisionId ?? ""};rawOverlapCount=${b.rawOverlapCount ?? ""}`,
            ));
            if (bestSupport) {
              levels.push(lvl(
                bestSupport.boundaryId,
                "SUPPORT",
                bestSupport.mid,
                "LOW",
                `zoneRevisionId=${bestSupport.zoneRevisionId ?? ""};lifecycle=${bestSupport.lifecycle};analyticalEligible=true`,
              ));
            }
            if (bestResistance) {
              levels.push(lvl(
                bestResistance.boundaryId,
                "RESISTANCE",
                bestResistance.mid,
                "HIGH",
                `zoneRevisionId=${bestResistance.zoneRevisionId ?? ""};lifecycle=${bestResistance.lifecycle};analyticalEligible=true`,
              ));
            }
            measurements.push(
              meas("symbol", input.supportResistance!.providerSymbol, null, null),
              meas("timeframe", input.supportResistance!.timeframe, null, null),
              meas("supportMid", bestSupport?.mid ?? null, "price", null),
              meas("resistanceMid", bestResistance?.mid ?? null, "price", null),
              meas("primaryMid", b.mid, "price", `kind=${b.kind}`),
              meas("primaryLow", b.low, "price", null),
              meas("primaryHigh", b.high, "price", null),
              meas("zoneRevisionId", b.zoneRevisionId ?? null, null, null),
              meas("logicalZoneId", b.logicalZoneId ?? null, null, null),
              meas("zoneUsableTimeSec", b.zoneUsableTimeSec ?? null, "sec", null),
              meas("rawOverlapCount", b.rawOverlapCount ?? null, "count", "eligible post-formation intersections"),
              meas("contactEpisodeCount", b.contactEpisodeCount ?? null, "count", "independent visits"),
              meas("uniqueAnchorCount", b.uniqueAnchorCount ?? null, "count", null),
              meas("firstBreakOpenTimeSec", b.firstBreakOpenTimeSec ?? null, "sec", null),
              meas("typedSrContractVersion", typedSr.contractVersion, null, null),
              meas("calculationStatus", input.supportResistance!.status, null, null),
              meas("sourceSwingIds", (b.sourceSwingIds ?? []).join(","), null, null),
            );
            // MS-002: prove S/R consumed the MS canonical graph (or explicit fallback).
            appendCanonicalGraphConsumerProvenance(
              measurements,
              input.supportResistance!,
              input.marketStructure,
            );
          } else if (boundaryPresent) {
            // Independent regime evidence may be PRESENT/PARTIAL, but must retain
            // dedicated S/R withholding and must not be labeled as canonical A2.
            presence = "PRESENT";
            qualityStatus = regimeQ;
            sourceEngine = input.regime!.engineId;
            sourceAssessmentId = input.regime!.assessmentId;
            notes = [
              "PARTIAL boundary from regime range/breakout",
              `boundary=${input.regime!.breakoutEvidence?.boundary ?? "range"}`,
              "NOT_CANONICAL_A2_ZONE",
              "regimeProvenance=REGIME_ENGINE",
              srDedicatedWithheldReason ?? "DEDICATED_SR_WITHHELD",
            ].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = [
              "SUPPORT_RESISTANCE — no dedicated boundary or regime projection",
              srDedicatedWithheldReason ?? "DEDICATED_SR_ABSENT",
            ].join("; ");
          }
          break;
        }
        case "CANDLE_CONFIRMATION": {
          const lr = input.liquidityReference;
          const eligible = lr
            ? selectPrimaryEligibleSweepEvent(lr.eligibleSweepEvents ?? lr.sweepEvents ?? [])
            : null;
          const anyEvent = eligible
            ?? (lr?.sweepEvents ?? []).find((e) => e.closeState === "CLOSED" && !e.provisional)
            ?? null;
          const tipObs = anyEvent
            ? {
                excursion: anyEvent.excursion,
                reclaim: anyEvent.reclaim,
                accepted: anyEvent.accepted,
                closeState: anyEvent.closeState,
                againstReferenceId: anyEvent.referenceId,
                confirmationStatus: anyEvent.confirmationStatus,
                provisional: anyEvent.provisional,
              }
            : lr?.tipObservation;
          if (candleConfirmPresent) {
            presence = "PRESENT";
            qualityStatus = "VALID";
            candleState = "CLOSED";
            if (tipObs) {
              const reclaimTrue = tipObs.reclaim === "YES";
              const reclaimFalse = tipObs.reclaim === "NO";
              const beyond =
                tipObs.excursion === "BEYOND_HIGH"
                || tipObs.excursion === "BEYOND_LOW"
                || tipObs.excursion === "BEYOND";
              // P04-F008 — emit reject only for meaningful accepted-through / response evidence.
              const rejectNote =
                tipObs.accepted
                  ? "reject=FALSE"
                  : beyond && reclaimTrue
                    ? "reject=TRUE"
                    : null;
              notes = [
                `closeState=CLOSED`,
                `excursion=${tipObs.excursion}`,
                `reclaim=${reclaimTrue ? "TRUE" : reclaimFalse ? "FALSE" : "UNKNOWN"}`,
                `accepted=${tipObs.accepted ? "TRUE" : "FALSE"}`,
                tipObs.againstReferenceId
                  ? `againstReferenceId=${tipObs.againstReferenceId}`
                  : null,
                tipObs.confirmationStatus
                  ? `confirmationStatus=${tipObs.confirmationStatus}`
                  : "confirmationStatus=CONFIRMED",
                rejectNote,
              ].filter(Boolean).join("; ");
            } else {
              notes = "tip candle CLOSED from canonical series; closeState=CLOSED";
            }
          } else if (tip === "FORMING") {
            presence = "PRESENT";
            qualityStatus = "WARNING";
            candleState = "FORMING";
            const formObs = lr?.tipObservation;
            notes = [
              "tip candle FORMING — closed confirmation not satisfied; closeState=FORMING",
              "confirmationStatus=PROVISIONAL",
              formObs?.excursion ? `excursion=${formObs.excursion}` : null,
              formObs?.againstReferenceId
                ? `againstReferenceId=${formObs.againstReferenceId}`
                : null,
            ].filter(Boolean).join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = `tip candle state=${tip ?? "none"}`;
          }
          break;
        }
        case "LIQUIDITY_REFERENCE": {
          if (liqEnginePresent) {
            const lr = input.liquidityReference!;
            const allSweep = lr.sweepEvents ?? [];
            // Current directional qualification uses unambiguous primary only —
            // never invent direction from alphabetical eventId among opposing sides.
            const eligible = selectPrimaryEligibleSweepEvent(
              lr.eligibleSweepEvents ?? allSweep,
            );
            const ambiguousOpposing = allSweep.some((e) =>
              e.withholdingReasons.includes(
                "CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION",
              ),
            );
            const historical =
              eligible
              ?? allSweep.find((e) => e.reclaim === "YES" && e.causallyConfirmed)
              ?? allSweep.find((e) => e.reclaim === "YES" && e.closeState === "CLOSED")
              ?? null;
            const r = historical
              ? {
                  referenceId: historical.referenceId,
                  refType: historical.refType,
                  refSide: historical.refSide,
                  price: historical.price,
                  lifecycle: historical.reclaim === "YES"
                    ? "RECLAIMED"
                    : historical.accepted
                      ? "ACCEPTED_THROUGH"
                      : "SWEPT",
                }
              : lr.primaryReference!;
            presence = "PRESENT";
            qualityStatus = liqQ;
            sourceEngine = lr.engineId;
            sourceContractId = lr.contractId;
            sourceContractVersion = lr.contractVersion;
            sourcePolicyVersion = lr.policyVersion;
            sourceAssessmentId = lr.assessmentId;
            sourceInputIdentity = lr.inputIdentity;
            notes = [
              `refId=${r.referenceId}`,
              `refType=${r.refType}`,
              `refSide=${r.refSide}`,
              `price=${r.price}`,
              `confirmed=TRUE`,
              `lifecycle=${r.lifecycle}`,
              `doesNotClaimRestingOrders=TRUE`,
              // Event identity may be historical; current eligibility is explicit.
              historical ? `eventId=${historical.eventId}` : null,
              historical ? `temporalOrder=${historical.temporalOrder}` : "temporalOrder=UNKNOWN",
              eligible && eligible.analyticalEligible
                ? "analyticalEligible=TRUE"
                : "analyticalEligible=FALSE",
              ambiguousOpposing
                ? "CURRENT_DIRECTION_AMBIGUOUS_OPPOSING_SAME_OBSERVATION=TRUE"
                : null,
              historical?.confirmationStatus
                ? `confirmationStatus=${historical.confirmationStatus}`
                : null,
              lr.derivationMode ? `derivationMode=${lr.derivationMode}` : null,
              lr.historicalCoverageComplete === false
                ? "historicalCoverageComplete=FALSE"
                : lr.historicalCoverageComplete === true
                  ? "historicalCoverageComplete=TRUE"
                  : null,
            ].filter(Boolean).join("; ");
            levels.push(lvl(
              r.referenceId,
              r.refType || "LIQUIDITY_REF",
              r.price,
              r.refSide === "BUY_SIDE" ? "HIGH" : r.refSide === "SELL_SIDE" ? "LOW" : "OTHER",
              `lifecycle=${r.lifecycle};doesNotClaimRestingOrders=TRUE`,
            ));
            measurements.push(
              meas("liquidityPrice", r.price, "price", `refId=${r.referenceId}`),
              meas("timeframe", lr.timeframe, null, null),
            );
            if (historical) {
              measurements.push(
                meas("sweepEventId", historical.eventId, null, null),
                meas("excursion", historical.excursion, null, null),
                meas("reclaim", historical.reclaim, null, null),
              );
            }
            appendCanonicalGraphConsumerProvenance(
              measurements,
              lr,
              input.marketStructure,
            );
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "LIQUIDITY_REFERENCE — dedicated engine produced no usable reference";
          }
          break;
        }
        case "MOMENTUM": {
          if (momEnginePresent) {
            const mom = input.momentum!;
            const roc = mom.indicators.find((i) => i.indicatorId === "ROC");
            const rsi = mom.indicators.find((i) => i.indicatorId === "RSI");
            presence = "PRESENT";
            qualityStatus = momQ;
            sourceEngine = mom.engineId;
            sourceContractId = mom.contractId;
            sourceContractVersion = mom.contractVersion;
            sourcePolicyVersion = mom.policyVersion;
            sourceAssessmentId = mom.assessmentId;
            sourceInputIdentity = mom.inputIdentity;
            candleState = mom.sourceCandleState ?? "CLOSED";
            notes = [
              `direction=${mom.direction}`,
              `phase=${mom.phase}`,
              roc?.value != null ? `roc=${roc.value}` : null,
              rsi?.value != null ? `rsi=${rsi.value}` : null,
              mom.priorRoc != null ? `priorRoc=${mom.priorRoc}` : null,
              roc ? `rocPeriod=${roc.period}` : null,
              rsi ? `rsiPeriod=${rsi.period}` : null,
              `rocMethod=percent_change`,
              `rsiMethod=Wilder`,
              mom.sourceTipOpenTimeSec != null
                ? `tipOpenTimeSec=${mom.sourceTipOpenTimeSec}`
                : null,
              mom.sourceTipCloseTimeSec != null
                ? `tipCloseTimeSec=${mom.sourceTipCloseTimeSec}`
                : null,
              `candleState=${mom.sourceCandleState ?? "CLOSED"}`,
              `confirmedEligible=${mom.confirmedEligible === true ? "TRUE" : "FALSE"}`,
              `conflictingIndicators=${mom.conflictingIndicators ? "TRUE" : "FALSE"}`,
              `dedicatedA5=TRUE`,
              `assessmentId=${mom.assessmentId}`,
              `inputIdentity=${mom.inputIdentity}`,
              mom.sourceObservationRevisionKey
                ? `observationRevisionKey=${mom.sourceObservationRevisionKey}`
                : null,
              mom.consumerAsOfSec != null ? `consumerAsOfSec=${mom.consumerAsOfSec}` : null,
              mom.admissionLineageIdentity
                ? `admissionLineageIdentity=${mom.admissionLineageIdentity}`
                : null,
              Array.isArray(mom.withholdingReasons) && mom.withholdingReasons.length
                ? `withholding=${mom.withholdingReasons.join(",")}`
                : null,
              `fabricated=FALSE`,
              `notWinProbability=TRUE`,
              `engine=mif-momentum`,
              `contract=${mom.contractId}@${mom.contractVersion}`,
              `contractId=${mom.contractId}`,
              `contractVersion=${mom.contractVersion}`,
            ].filter(Boolean).join("; ");
            measurements.push(
              meas("symbol", mom.providerSymbol, null, null),
              meas("timeframe", mom.timeframe, null, null),
              meas("indicator", "ROC14", null, roc?.definition ?? null),
              meas("roc", roc?.value ?? null, roc?.unit ?? "percent", `period=${roc?.period ?? 14};method=percent_change`),
              meas("priorRoc", mom.priorRoc ?? null, "percent", null),
              meas("rocPeriod", roc?.period ?? 14, "bars", null),
              meas("rocMethod", "percent_change", null, null),
              meas("rsi", rsi?.value ?? null, rsi?.unit ?? "index_0_100", `period=${rsi?.period ?? 14};method=Wilder`),
              meas("rsiPeriod", rsi?.period ?? 14, "bars", null),
              meas("rsiMethod", "Wilder", null, null),
              meas("tipOpenTimeSec", mom.sourceTipOpenTimeSec ?? null, "unix_sec", null),
              meas("tipCloseTimeSec", mom.sourceTipCloseTimeSec ?? null, "unix_sec", null),
              meas(
                "observationRevisionKey",
                mom.sourceObservationRevisionKey ?? null,
                null,
                null,
              ),
              meas("consumerAsOfSec", mom.consumerAsOfSec ?? null, "unix_sec", null),
              meas("admissionLineageIdentity", mom.admissionLineageIdentity ?? null, null, null),
              meas("contractId", mom.contractId, null, null),
              meas("contractVersion", mom.contractVersion, null, null),
              meas("consumedSeriesContentIdentity", mom.consumedSeriesContentIdentity, null, null),
              meas("candleState", mom.sourceCandleState ?? "CLOSED", null, null),
              meas("direction", mom.direction, null, null),
              meas("phase", mom.phase, null, null),
              meas("confirmedEligible", mom.confirmedEligible === true, null, null),
              meas("conflictingIndicators", mom.conflictingIndicators === true, null, null),
              meas("calculationStatus", mom.status, null, null),
              meas("dataQualityStatus", momQ, null, null),
              meas("snapshotRef", mom.assessmentId, null, null),
              meas("warmUpComplete", Boolean(roc?.warmUpComplete && rsi?.warmUpComplete), null, null),
              meas("typedContractId", "kwizera.mif.typed-momentum-evidence.v1", null, null),
              meas("typedContractVersion", "1.1.0", null, null),
            );
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "MOMENTUM — dedicated engine insufficient or absent; not fabricated";
          }
          break;
        }
        case "BUYER_SELLER_PRESSURE": {
          const bsp = input.buyerSellerPressure;
          if (
            bsp
            && (bsp.status === "VALID" || bsp.status === "WARNING" || bsp.status === "PROVISIONAL")
            && bsp.engineId
            && bsp.contractId
          ) {
            presence =
              bsp.measurablePressure !== false
              && bsp.dominantSide !== "INSUFFICIENT_EVIDENCE"
                ? "PRESENT"
                : "ABSENT";
            qualityStatus = mapAssessmentStatus(bsp.status);
            sourceEngine = bsp.engineId;
            sourceContractId = bsp.contractId;
            sourceContractVersion = bsp.contractVersion;
            sourcePolicyVersion = bsp.policyVersion;
            sourceAssessmentId = bsp.assessmentId;
            sourceInputIdentity = bsp.inputIdentity;
            candleState = bsp.provisional ? "FORMING" : tip;
            measurements.push(
              meas("confirmedEligible", bsp.confirmedEligible === true, null, null),
              meas("measurablePressure", bsp.measurablePressure === true, null, null),
              meas("tipPublicationRole", bsp.tipPublicationRole, null, null),
              meas("dominantSide", bsp.dominantSide, null, null),
              meas("buyingPressureScore", bsp.buyingPressureScore, "score_0_100", null),
              meas("sellingPressureScore", bsp.sellingPressureScore, "score_0_100", null),
              meas("pressureImbalance", bsp.pressureImbalance, "ratio_-1_1", null),
              meas(
                "observationRevisionKey",
                bsp.sourceObservationRevisionKey,
                null,
                null,
              ),
              meas(
                "lastConfirmedClosedRevisionKey",
                bsp.lastConfirmedClosedRevisionKey,
                null,
                null,
              ),
              meas("consumerAsOfSec", bsp.consumerAsOfSec, "unix_sec", null),
              meas("tipAvailableAtUtcSec", bsp.tipAvailableAtUtcSec, "unix_sec", null),
              meas(
                "consumedSeriesContentIdentity",
                bsp.consumedSeriesContentIdentity,
                null,
                null,
              ),
              meas(
                "admissionLineageIdentity",
                bsp.admissionLineageIdentity,
                null,
                null,
              ),
              meas("engineVersion", bsp.engineVersion, null, null),
              meas("contractVersion", bsp.contractVersion, null, null),
              meas("typedContractId", "kwizera.mif.typed-buyer-seller-pressure-evidence.v1", null, null),
              meas("typedContractVersion", "1.1.2", null, null),
            );
            notes = [
              `notAggressorVolume=TRUE`,
              `dataClassification=${bsp.dataClassification}`,
              `dominantSide=${bsp.dominantSide}`,
              `confirmedEligible=${bsp.confirmedEligible === true}`,
              `measurablePressure=${bsp.measurablePressure === true}`,
              `tipPublicationRole=${bsp.tipPublicationRole}`,
              `buyingPressureScore=${bsp.buyingPressureScore}`,
              `sellingPressureScore=${bsp.sellingPressureScore}`,
              `pressureImbalance=${bsp.pressureImbalance}`,
              `observationRevisionKey=${bsp.sourceObservationRevisionKey}`,
              `assessmentId=${bsp.assessmentId}`,
              `inputIdentity=${bsp.inputIdentity}`,
              `admissionMode=${bsp.admissionMode}`,
              `consumedSeries=${bsp.consumedSeriesContentIdentity ?? "null"}`,
              `withholding=${(bsp.withholdingReasons ?? []).join(",") || "none"}`,
              `notWinProbability=TRUE`,
              `doesNotConfirmLifecycleAlone=TRUE`,
            ].join("; ");
          } else if (bsp) {
            presence = "ABSENT";
            qualityStatus = mapAssessmentStatus(bsp.status);
            sourceEngine = bsp.engineId || sourceEngine;
            sourceContractId = bsp.contractId || sourceContractId;
            sourceContractVersion = bsp.contractVersion || sourceContractVersion;
            sourceAssessmentId = bsp.assessmentId;
            sourceInputIdentity = bsp.inputIdentity;
            measurements.push(
              meas("confirmedEligible", false, null, null),
              meas(
                "observationRevisionKey",
                bsp.sourceObservationRevisionKey,
                null,
                null,
              ),
              meas(
                "withholdingReasons",
                (bsp.withholdingReasons ?? []).join(","),
                null,
                null,
              ),
            );
            notes = [
              `BUYER_SELLER_PRESSURE status=${bsp.status}`,
              `side=${bsp.dominantSide}`,
              `confirmedEligible=${bsp.confirmedEligible === true}`,
              `withholding=${(bsp.withholdingReasons ?? []).join(",") || "none"}`,
            ].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "BUYER_SELLER_PRESSURE — Phase 05 assessment absent";
          }
          break;
        }
        case "DEEP_TECHNICAL_INTELLIGENCE": {
          const dti = input.deepTechnicalIntelligence;
          if (
            dti
            && (dti.status === "VALID" || dti.status === "WARNING" || dti.status === "PROVISIONAL" || dti.status === "DEGRADED")
          ) {
            presence = "PRESENT";
            qualityStatus = mapAssessmentStatus(dti.status);
            sourceEngine = dti.engineId;
            sourceContractId = dti.contractId;
            sourceContractVersion = dti.contractVersion;
            sourcePolicyVersion = dti.policyVersion;
            sourceAssessmentId = dti.assessmentId;
            sourceInputIdentity = dti.inputIdentity;
            notes = [
              `mtf=${dti.mtf.alignment}`,
              `regime=${dti.overallRegimeLabel}`,
              `confluence=${dti.confluence.grade}`,
              `analyticalDirection=${dti.analyticalDirection ?? dti.overallTrendDirection}`,
              `agreement=${dti.agreementState ?? "UNKNOWN"}`,
              `coverage=${dti.confluence.coverage?.configuredCoverage ?? "null"}`,
              `singleSource=${dti.confluence.singleSourceLimitation === true}`,
              `harmonicOutcome=${dti.harmonicOutcome ?? "UNAVAILABLE"}`,
              `marketFreshness=${dti.marketFreshness?.classification ?? "UNAVAILABLE"}`,
              `supportSemantics=${projectDeepTechnicalSupport(dti).supportSemantics}`,
              `supportReference=${projectDeepTechnicalSupport(dti).supportReference ?? "null"}`,
              `supportingCount=${projectDeepTechnicalSupport(dti).supportingCount ?? "null"}`,
              `opposingCount=${projectDeepTechnicalSupport(dti).opposingCount ?? "null"}`,
              `supportingWeight=${projectDeepTechnicalSupport(dti).supportingWeight ?? "null"}`,
              `opposingWeight=${projectDeepTechnicalSupport(dti).opposingWeight ?? "null"}`,
              `bullishCount=${projectDeepTechnicalSupport(dti).bullishCount ?? "null"}`,
              `bearishCount=${projectDeepTechnicalSupport(dti).bearishCount ?? "null"}`,
              `usableTimeStatus=${projectDeepTechnicalTime(dti).usableTimeStatus}`,
              `decisionUsableTimeSec=${projectDeepTechnicalTime(dti).decisionUsableTimeSec ?? "null"}`,
              ...deepTechnicalDecisionNotes(dti),
              `notWinProbability=TRUE`,
              `doesNotConfirmLifecycleAlone=TRUE`,
            ].join("; ");
          } else if (dti) {
            presence = "ABSENT";
            qualityStatus = mapAssessmentStatus(dti.status);
            sourceAssessmentId = dti.assessmentId;
            notes = [`DEEP_TECHNICAL_INTELLIGENCE status=${dti.status}`, ...deepTechnicalDecisionNotes(dti)].join("; ");
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "DEEP_TECHNICAL_INTELLIGENCE — Phase 06 assessment absent";
          }
          break;
        }
        case "CANDLESTICK_PATTERN": {
          const csp = input.candlestickPatterns;
          const currentOk = !!csp
            && (csp.currentPatternIds?.length ?? 0) > 0
            && csp.confirmedEligible === true
            && csp.currentFresh === true
            && (csp.tipPublicationRole === "CURRENT_CONFIRMED_CLOSED"
              || csp.tipPublicationRole === "CURRENT_PROVISIONAL");
          if (currentOk && csp) {
            presence = "PRESENT";
            qualityStatus = mapAssessmentStatus(csp.status);
            sourceEngine = csp.engineId;
            sourceContractId = csp.contractId;
            sourceContractVersion = csp.contractVersion;
            sourceAssessmentId = csp.assessmentId;
            sourceInputIdentity = csp.inputIdentity;
            notes = [
              `geometryOnly=TRUE`,
              `notTradeSignal=TRUE`,
              `tipRole=${csp.tipPublicationRole}`,
              `currentFresh=${csp.currentFresh}`,
              `currentPatternIds=${csp.currentPatternIds.join(",")}`,
              `historicalPatternIds=${(csp.historicalPatternIds ?? []).join(",")}`,
            ].join("; ");
          } else if (csp && (csp.historicalPatternIds?.length ?? 0) > 0) {
            // Historical analytical presence — not favorable current confirmation.
            presence = "PRESENT";
            qualityStatus = mapAssessmentStatus(csp.status);
            sourceEngine = csp.engineId;
            sourceContractId = csp.contractId;
            sourceContractVersion = csp.contractVersion;
            sourceAssessmentId = csp.assessmentId;
            sourceInputIdentity = csp.inputIdentity;
            notes = [
              `geometryOnly=TRUE`,
              `notTradeSignal=TRUE`,
              `historicalOnly=TRUE`,
              `notCurrentConfirmation=TRUE`,
              `tipRole=${csp.tipPublicationRole}`,
              `currentFresh=${csp.currentFresh}`,
              `currentPatternIds=`,
              `historicalPatternIds=${csp.historicalPatternIds.join(",")}`,
            ].join("; ");
          } else if (csp) {
            presence = "ABSENT";
            qualityStatus = mapAssessmentStatus(csp.status);
            sourceAssessmentId = csp.assessmentId;
            notes = `geometryOnly=TRUE; notTradeSignal=TRUE; CANDLESTICK_PATTERN status=${csp.status}; tipRole=${csp.tipPublicationRole}; no_current_or_historical_match`;
          } else {
            presence = "ABSENT";
            qualityStatus = "MISSING";
            notes = "CANDLESTICK_PATTERN — wrapper assessment absent";
          }
          break;
        }
        default: {
          presence = "ABSENT";
          qualityStatus = "MISSING";
          notes = `family ${family} unmapped — left ABSENT`;
        }
      }
    }

    // Prefer primary unified tip timeframe role INTERMEDIATE for primary TF
    out.push(
      ref({
        fibonacciEvidence:family === "FIBONACCI" ? input.fibonacci?.evidence : undefined,
        harmonicEvidence:family === "HARMONIC_PATTERN" ? harTyped : undefined,
        unifiedEvidence:family === "GEOMETRIC_PATTERN" ? (projectTypedUnifiedEvidence(input.unified) ?? undefined) : undefined,
        evidenceId: req.evidenceId,
        family,
        presence,
        qualityStatus,
        sourceEngine,
        sourceContractId,
        sourceContractVersion,
        sourcePolicyVersion,
        sourceAssessmentId,
        sourceInputIdentity,
        timeframe: tf,
        timeframeRole: "INTERMEDIATE_STRUCTURE",
        assessmentTimestamp: ts,
        candleState,
        notes,
        evidenceClass: family === "MARKET_STRUCTURE" ? evidenceClass ?? null : undefined,
        measurements,
        levels,
      }),
    );
  }

  // Phase 05/06 — always project dedicated assessments into UMEP even when
  // strategy catalog optionalEvidence omits these families (delivery gap fix).
  const seenIds = new Set(out.map((r) => r.evidenceId));
  const pushSupplemental = (partial: Parameters<typeof ref>[0]) => {
    if (seenIds.has(partial.evidenceId)) return;
    seenIds.add(partial.evidenceId);
    out.push(ref(partial));
  };

  const bsp = input.buyerSellerPressure;
  if (bsp) {
    const usable =
      (bsp.status === "VALID" || bsp.status === "WARNING" || bsp.status === "PROVISIONAL")
      && bsp.dominantSide !== "INSUFFICIENT_EVIDENCE"
      && bsp.measurablePressure !== false;
    pushSupplemental({
      evidenceId: "ume.buyer_seller_pressure",
      family: "BUYER_SELLER_PRESSURE",
      presence: usable ? "PRESENT" : "ABSENT",
      qualityStatus: usable ? mapAssessmentStatus(bsp.status) : mapAssessmentStatus(bsp.status),
      sourceEngine: bsp.engineId,
      sourceContractId: bsp.contractId,
      sourceContractVersion: bsp.contractVersion,
      sourcePolicyVersion: bsp.policyVersion,
      sourceAssessmentId: bsp.assessmentId,
      sourceInputIdentity: bsp.inputIdentity,
      timeframe: tf,
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: ts,
      candleState: bsp.provisional ? (tip ?? "FORMING") : closedOrTip,
      measurements: [
        meas("confirmedEligible", bsp.confirmedEligible === true, null, null),
        meas("measurablePressure", bsp.measurablePressure === true, null, null),
        meas("tipPublicationRole", bsp.tipPublicationRole, null, null),
        meas("dominantSide", bsp.dominantSide, null, null),
        meas("buyingPressureScore", bsp.buyingPressureScore, "score_0_100", null),
        meas("sellingPressureScore", bsp.sellingPressureScore, "score_0_100", null),
        meas("pressureImbalance", bsp.pressureImbalance, "ratio_-1_1", null),
        meas("observationRevisionKey", bsp.sourceObservationRevisionKey, null, null),
        meas(
          "lastConfirmedClosedRevisionKey",
          bsp.lastConfirmedClosedRevisionKey,
          null,
          null,
        ),
        meas("consumerAsOfSec", bsp.consumerAsOfSec, "unix_sec", null),
        meas("tipAvailableAtUtcSec", bsp.tipAvailableAtUtcSec, "unix_sec", null),
        meas(
          "consumedSeriesContentIdentity",
          bsp.consumedSeriesContentIdentity,
          null,
          null,
        ),
        meas("admissionLineageIdentity", bsp.admissionLineageIdentity, null, null),
        meas("engineVersion", bsp.engineVersion, null, null),
        meas("contractVersion", bsp.contractVersion, null, null),
        meas(
          "typedContractId",
          "kwizera.mif.typed-buyer-seller-pressure-evidence.v1",
          null,
          null,
        ),
        meas("typedContractVersion", "1.1.2", null, null),
      ],
      notes: [
        `notAggressorVolume=TRUE`,
        `dataClassification=${bsp.dataClassification}`,
        `dominantSide=${bsp.dominantSide}`,
        `confirmedEligible=${bsp.confirmedEligible === true}`,
        `measurablePressure=${bsp.measurablePressure === true}`,
        `tipPublicationRole=${bsp.tipPublicationRole}`,
        `buyingPressureScore=${bsp.buyingPressureScore}`,
        `sellingPressureScore=${bsp.sellingPressureScore}`,
        `pressureImbalance=${bsp.pressureImbalance}`,
        `observationRevisionKey=${bsp.sourceObservationRevisionKey}`,
        `assessmentId=${bsp.assessmentId}`,
        `inputIdentity=${bsp.inputIdentity}`,
        `notWinProbability=TRUE`,
        `supplementalProjection=TRUE`,
      ].join("; "),
    });
  }

  const dti = input.deepTechnicalIntelligence;
  const conflictReport = classifyRegimeDtiStructureConflict({
    regime: input.regime ?? null,
    marketStructure: input.marketStructure ?? null,
    deepTechnical: dti ?? null,
  });
  if (dti) {
    const usable =
      dti.status === "VALID"
      || dti.status === "WARNING"
      || dti.status === "PROVISIONAL"
      || dti.status === "DEGRADED";
    pushSupplemental({
      evidenceId: "ume.deep_technical_intelligence",
      family: "DEEP_TECHNICAL_INTELLIGENCE",
      presence: usable ? "PRESENT" : "ABSENT",
      qualityStatus: mapAssessmentStatus(dti.status),
      sourceEngine: dti.engineId,
      sourceContractId: dti.contractId,
      sourceContractVersion: dti.contractVersion,
      sourcePolicyVersion: dti.policyVersion,
      sourceAssessmentId: dti.assessmentId,
      sourceInputIdentity: dti.inputIdentity,
      timeframe: tf,
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: ts,
      candleState: closedOrTip,
      notes: [
        `mtf=${dti.mtf.alignment}`,
        `regime=${dti.overallRegimeLabel}`,
        `confluence=${dti.confluence.grade}`,
        `conflictKind=${conflictReport.kind}`,
        `marketFreshness=${dti.marketFreshness?.classification ?? "UNAVAILABLE"}`,
        ...deepTechnicalDecisionNotes(dti),
        `notWinProbability=TRUE`,
        `supplementalProjection=TRUE`,
        `presentationOverlay=TRUE`,
      ].join("; "),
      measurements: [
        meas("overallRegimeLabel", dti.overallRegimeLabel, null, "DTI presentation overlay"),
        meas("mtfAlignment", dti.mtf.alignment, null, null),
        meas("confluenceGrade", dti.confluence.grade, null, null),
        meas("conflictKind", conflictReport.kind, null, null),
        meas("timeframe", dti.primaryTimeframe, null, null),
        meas("analyticalDirection", dti.analyticalDirection ?? dti.overallTrendDirection, null, "original_dti_classification"),
        meas("agreementState", dti.agreementState ?? null, null, null),
        meas("coverage", dti.confluence.coverage?.configuredCoverage ?? null, null, "not_probability"),
        meas("singleSource", dti.confluence.singleSourceLimitation === true, null, "not_full_independent_confluence"),
        meas("harmonicOutcome", dti.harmonicOutcome ?? null, null, null),
        meas("primaryTimeframe", dti.primaryTimeframe, null, null),
        meas("calculationStatus", dti.status, null, null),
        meas("marketFreshness", dti.marketFreshness?.classification ?? null, null, "data_integrity_does_not_establish_current_market_freshness"),
        meas("currentLiveEvidenceEligible", dti.marketFreshness?.currentLiveEvidenceEligible === true, null, null),
        meas("directionalConclusion", dti.directionalConclusion ?? null, null, null),
        meas("evaluationScope", dti.evaluationScope ?? null, null, null),
        meas("evidenceQuality", dti.evidenceQuality, null, null),
        ...Object.entries(projectDeepTechnicalTime(dti)).map(([id, value]) =>
          meas(id, value, id.endsWith("Sec") ? "unix_sec" : null, "dti_decision_time_authority")),
        ...Object.entries(projectDeepTechnicalSupport(dti)).map(([id, value]) =>
          meas(id, value, null, "conclusion_relative_dti_support")),
      ],
    });
  }

  if (
    conflictReport.kind !== "AGREEMENT"
    && (input.regime || dti || input.marketStructure)
  ) {
    pushSupplemental({
      evidenceId: "ume.engine_conflict.regime_dti_structure",
      family: "DEEP_TECHNICAL_INTELLIGENCE",
      presence: "PRESENT",
      qualityStatus: conflictReport.kind === "INSUFFICIENT_DATA" ? "MISSING" : "WARNING",
      sourceEngine: "mif-engine-conflict",
      sourceContractId: "kwizera.mif.engine-conflict.v1",
      sourceContractVersion: "1.0.0",
      sourcePolicyVersion: null,
      sourceAssessmentId: conflictReport.snapshotRefs[0] ?? null,
      sourceInputIdentity: null,
      timeframe: tf,
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: ts,
      candleState: closedOrTip,
      notes: formatConflictNotes(conflictReport),
      measurements: [
        meas("conflictKind", conflictReport.kind, null, null),
        meas("resolutionStatus", conflictReport.resolutionStatus, null, null),
        meas("engines", conflictReport.engines.join(",") || "none", null, null),
        ...conflictReport.conclusions.slice(0, 6).map((c) =>
          meas(`conclusion_${c.engine}`, c.conclusion, null, c.timeframe),
        ),
        ...conflictReport.reasons.slice(0, 4).map((r, i) =>
          meas(`reason_${i + 1}`, r, null, null),
        ),
      ],
    });
  }

  const csp = input.candlestickPatterns;
  if (csp) {
    const hasCurrentConfirmed = (csp.currentPatternIds?.length ?? 0) > 0
      && csp.confirmedEligible === true
      && csp.currentFresh === true;
    const hasHistorical = (csp.historicalPatternIds?.length ?? 0) > 0;
    // Do not treat nonempty withheld detections as favorable current PRESENT.
    const umePresence = hasCurrentConfirmed || hasHistorical ? "PRESENT" : "ABSENT";
    const umeCsp =
      input.umeCandlestickPatternsEvidence ?? projectUmeCandlestickPatternsEvidence(csp);
    const tipOpenSec = input.primaryCandles[input.primaryCandles.length - 1]?.openTimeSec ?? null;
    const primaryCspDet =
      (csp.detections ?? []).find(
        (d) => {
          const times = d.candleTimes ?? [];
          return (
            tipOpenSec != null
            && times.length > 0
            && times[times.length - 1] === tipOpenSec
            && (csp.currentPatternIds ?? []).includes(d.patternId)
          );
        },
      )
      ?? (csp.detections ?? []).find(
        (d) =>
          d.publicationRole === "CURRENT_CONFIRMED_CLOSED"
          || d.publicationRole === "CURRENT_PROVISIONAL",
      )
      ?? (csp.detections ?? [])[0];
    const tipGeom = primaryCspDet?.geometry ?? null;
    const currentEligible =
      hasCurrentConfirmed
      && (csp.tipPublicationRole === "CURRENT_CONFIRMED_CLOSED"
        || csp.tipPublicationRole === "CURRENT_PROVISIONAL");
    pushSupplemental({
      evidenceId: "ume.candlestick_patterns",
      family: "CANDLESTICK_PATTERN",
      presence: umePresence,
      qualityStatus: mapAssessmentStatus(csp.status),
      sourceEngine: csp.engineId,
      sourceContractId: csp.contractId,
      sourceContractVersion: csp.contractVersion,
      sourcePolicyVersion: null,
      sourceAssessmentId: csp.assessmentId,
      sourceInputIdentity: csp.inputIdentity,
      timeframe: tf,
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: ts,
      candleState: closedOrTip,
      measurements: [
        meas("geometryInterpretation", "GEOMETRY_ONLY", null, "not_trade_signal"),
        meas("confirmedEligible", csp.confirmedEligible === true, null, null),
        meas("currentEligible", currentEligible, null, null),
        meas("currentFresh", csp.currentFresh ?? null, null, "null_when_context_absent"),
        meas("tipPublicationRole", csp.tipPublicationRole ?? null, null, null),
        meas(
          "patternEventIdentities",
          primaryCspDet?.patternEventIdentity ?? (csp.detections ?? []).map((d) => d.patternEventIdentity).join(","),
          null,
          "material_event_ids",
        ),
        meas(
          "primaryDependencyRevisionKeys",
          (primaryCspDet?.dependencyRevisionKeys ?? []).join(","),
          null,
          "ordered_exact_dependencies",
        ),
        meas(
          "dependencyGeometriesJson",
          JSON.stringify(primaryCspDet?.dependencyGeometries ?? []),
          null,
          "one_geometry_per_dependency_revision",
        ),
        meas(
          "occurrenceOpenUtcSec",
          primaryCspDet?.occurrenceOpenUtcSec ?? null,
          "unix_sec",
          "first_dependency_comparable_open",
        ),
        meas(
          "occurrenceCloseUtcSec",
          primaryCspDet?.occurrenceCloseUtcSec ?? null,
          "unix_sec",
          "null_when_closure_authority_unavailable",
        ),
        meas(
          "availabilityComplete",
          primaryCspDet?.availabilityComplete === true,
          null,
          "all_dependency_availability_required",
        ),
        meas(
          "maxDependencyAvailableAtUtcSec",
          primaryCspDet?.availabilityComplete === true
            ? (primaryCspDet?.maxDependencyAvailableAtUtcSec ?? null)
            : null,
          "unix_sec",
          "null_when_availability_incomplete_never_assessment_or_open_time",
        ),
        meas("evaluationScope", (csp as { evaluationScope?: string }).evaluationScope ?? null, null, null),
        meas("tipBody", tipGeom?.body ?? null, "price", null),
        meas("tipRange", tipGeom?.range ?? null, "price", null),
        meas("tipLowerWick", tipGeom?.lowerWick ?? null, "price", null),
        meas("tipUpperWick", tipGeom?.upperWick ?? null, "price", null),
      ],
      notes: [
        `geometryOnly=TRUE`,
        `notTradeSignal=TRUE`,
        `supplementalProjection=TRUE`,
        `tipRole=${csp.tipPublicationRole ?? "LEGACY"}`,
        `currentFresh=${csp.currentFresh ?? "null"}`,
        `confirmedEligible=${csp.confirmedEligible}`,
        hasHistorical && !hasCurrentConfirmed ? "historicalOnly=TRUE;notCurrentConfirmation=TRUE" : null,
        `currentPatternIds=${(csp.currentPatternIds ?? csp.patternIds ?? []).join(",")}`,
        `revisionKey=${csp.sourceObservationRevisionKey ?? "null"}`,
        `historicalPatternIds=${(csp.historicalPatternIds ?? []).join(",")}`,
        (() => {
          const primary = (csp.detections ?? []).find(
            (d) => d.publicationRole === "CURRENT_CONFIRMED_CLOSED"
              || d.publicationRole === "CURRENT_PROVISIONAL",
          ) ?? (csp.detections ?? [])[0];
          return primary?.patternEventIdentity
            ? `patternEventIdentity=${primary.patternEventIdentity}`
            : null;
        })(),
        umeCsp
          ? `umeEvidenceId=${umeCsp.evidenceId}; sourceFingerprint=${umeCsp.provenance?.sourceFingerprint ?? "null"}`
          : "umeEvidenceId=null",
      ].filter(Boolean).join("; "),
    });
  }

  const pat = input.chartPatterns;
  if (pat) {
    const umePat = input.umeChartPatternsEvidence ?? projectUmeChartPatternsEvidence(pat);
    const firstConfirmed = pat.detections.find((d) => d.lifecycle === "CONFIRMED") ?? pat.detections[0];
    pushSupplemental({
      evidenceId: "ume.chart_patterns",
      family: "GEOMETRIC_PATTERN",
      presence: pat.detections.length > 0 ? "PRESENT" : "ABSENT",
      qualityStatus: mapAssessmentStatus(pat.status),
      sourceEngine: pat.engineId,
      sourceContractId: pat.contractId,
      sourceContractVersion: pat.contractVersion,
      sourcePolicyVersion: pat.policyVersion,
      sourceAssessmentId: pat.assessmentId,
      sourceInputIdentity: pat.inputIdentity,
      timeframe: tf,
      timeframeRole: "INTERMEDIATE_STRUCTURE",
      assessmentTimestamp: ts,
      candleState: closedOrTip,
      measurements: [
        meas("patternType", firstConfirmed?.patternType ?? null, null, null),
        meas("lifecycle", firstConfirmed?.lifecycle ?? null, null, null),
        meas("confirmationDirection", firstConfirmed?.confirmation.direction ?? null, null, null),
        meas("evaluationScope", pat.evaluationScope ?? null, null, null),
        meas("swingLineage", pat.swingLineage ?? null, null, null),
        meas("patternIdentity", firstConfirmed?.patternIdentity ?? firstConfirmed?.detectionIdentity ?? null, null, null),
        meas("correlationGroupId", firstConfirmed?.correlationGroupId ?? null, null, null),
        meas("geometryAvailableAtSec", firstConfirmed?.geometryAvailableAtSec ?? null, null, null),
        meas("umeRowCount", umePat.length, null, null),
      ],
      notes: [
        `engine=${pat.engineId}@${pat.engineVersion}`,
        `scope=${pat.evaluationScope ?? "UNSPECIFIED"}`,
        `lineage=${pat.swingLineage ?? "INDEPENDENT_GEOMETRY"}`,
        `umeRows=${umePat.length}`,
      ].join("; "),
    });
  }

  // Stable order by evidenceId
  out.sort((a, b) => a.evidenceId.localeCompare(b.evidenceId));
  return out;
}
