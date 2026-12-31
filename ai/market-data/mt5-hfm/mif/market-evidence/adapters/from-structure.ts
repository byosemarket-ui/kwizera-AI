import type { MifLiquidityReferenceAssessment } from "../../analysis/liquidity-reference/types.js";
import type {
  MifMarketStructureAssessment,
  MifStructureBias,
  MifStructureEventRef,
} from "../../analysis/market-structure/types.js";
import type { MifMomentumAssessment, MifMomentumDirection } from "../../analysis/momentum/types.js";
import type {
  MifPriceDisplacementAssessment,
  MifPriceDisplacementKind,
} from "../../analysis/price-displacement/types.js";
import type { MifBuyerSellerPressureAssessment } from "../../analysis/buyer-seller-pressure/types.js";
import type { MifDeepTechnicalIntelligenceAssessment } from "../../analysis/deep-technical-intelligence/types.js";
import { deepTechnicalPressureMeasurements, projectDeepTechnicalSupport, projectDeepTechnicalTime } from "../../analysis/deep-technical-intelligence/support-projection.js";
import type { MifCandlestickPatternsAssessment } from "../../analysis/candlestick-patterns/assess-candlestick-patterns.js";
import type { MifExternalMarketIntelligenceAssessment } from "../../analysis/external-market-intelligence/types.js";
import type { MifSupportResistanceAssessment } from "../../analysis/support-resistance/types.js";
import type { MifStrategyResearchAssessment } from "../../strategy-research/types.js";
import type { MifResearchReliabilityAssessment } from "../../research-reliability/types.js";
import type { MifEvidenceDirection, MifEvidenceLevel, MifUnifiedMarketEvidence } from "../types.js";
import { buildUnifiedEvidence, mapBuySellToDirection } from "./common.js";

const MAX_STRUCTURE_EVENTS = 16;

/**
 * MS-004 — Convert HFM/MIF structure candle times to ISO-8601 UTC.
 * Source fields named *TimeSec / breakOpenTimeSec are Unix **seconds** (not ms).
 * Does not apply magnitude heuristics; invalid/non-finite inputs yield null.
 */
export function unixSecondsToIsoUtc(unixSec: number | null | undefined): string | null {
  if (typeof unixSec !== "number" || !Number.isFinite(unixSec)) return null;
  // Explicit seconds → milliseconds for Date; field contract is Unix seconds.
  const millis = unixSec * 1000;
  const date = new Date(millis);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function mapStructureBiasToDirection(bias: MifStructureBias): MifEvidenceDirection {
  if (bias === "BULLISH" || bias === "BEARISH") return bias;
  return "NEUTRAL";
}

function mapMomentumDirection(d: MifMomentumDirection): MifEvidenceDirection {
  const u = String(d ?? "").toUpperCase();
  if (u === "UP") return "BULLISH";
  if (u === "DOWN") return "BEARISH";
  return "NEUTRAL";
}

function mapDisplacementKindToDirection(kind: MifPriceDisplacementKind): MifEvidenceDirection {
  if (kind === "BULLISH_DISPLACEMENT") return "BULLISH";
  if (kind === "BEARISH_DISPLACEMENT") return "BEARISH";
  return "NEUTRAL";
}

/**
 * Resolve confirmation occurrence time from the level swing on the assessment.
 * Uses confirmedAtOpenTimeSec only when present — never fabricates from indexes alone.
 */
function resolveStructureEventConfirmationIso(
  assessment: MifMarketStructureAssessment,
  event: MifStructureEventRef,
): string | null {
  const swingId = event.priorLevelSwingId;
  if (!swingId) return null;
  const published = Array.isArray(assessment.swings) ? assessment.swings : [];
  const graphSwings =
    assessment.canonicalSwingGraph && Array.isArray(assessment.canonicalSwingGraph.swings)
      ? assessment.canonicalSwingGraph.swings
      : [];
  // Exact swingId; published retention window first, then uncapped canonical graph.
  const swing =
    published.find((s) => s.swingId === swingId)
    ?? graphSwings.find((s) => s.swingId === swingId)
    ?? null;
  if (!swing || swing.status !== "CONFIRMED") return null;
  if (typeof swing.confirmedAtOpenTimeSec !== "number") return null;
  return unixSecondsToIsoUtc(swing.confirmedAtOpenTimeSec);
}

function buildStructureEventEvidence(
  assessment: MifMarketStructureAssessment,
  event: MifStructureEventRef,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const direction = mapBuySellToDirection(event.direction);
  // Occurrence = break candle open time (Unix seconds → ISO UTC). Never invent from assessment wall clock.
  const occurrenceIso = unixSecondsToIsoUtc(event.breakOpenTimeSec);
  const confirmationIso = resolveStructureEventConfirmationIso(assessment, event);
  const graph = assessment.canonicalSwingGraph;
  const measurements = [
    { id: "eventType", name: "eventType", value: event.type, unit: null, note: null },
    { id: "status", name: "status", value: event.status, unit: null, note: null },
    {
      id: "breakCandleIndex",
      name: "breakCandleIndex",
      value: event.breakCandleIndex,
      unit: null,
      note: null,
    },
    {
      id: "breakOpenTimeSec",
      name: "breakOpenTimeSec",
      value: Number.isFinite(event.breakOpenTimeSec) ? event.breakOpenTimeSec : null,
      unit: "unix_seconds",
      note: "STRUCTURE_EVENT occurrence source (Unix seconds)",
    },
  ];
  // P02-F005 — retain graph + consumed-series identity on STRUCTURE_EVENT items.
  if (graph?.graphIdentity) {
    measurements.push({
      id: "canonicalGraphIdentity",
      name: "canonicalGraphIdentity",
      value: graph.graphIdentity,
      unit: null,
      note: "P02-F005 typed structural evidence",
    });
  }
  if (graph?.consumedSeriesContentIdentity) {
    measurements.push({
      id: "consumedSeriesContentIdentity",
      name: "consumedSeriesContentIdentity",
      value: graph.consumedSeriesContentIdentity,
      unit: null,
      note: "P02-F001/F005",
    });
  }
  if (event.evidenceUsableTime != null) {
    measurements.push({
      id: "evidenceUsableTime",
      name: "evidenceUsableTime",
      value: event.evidenceUsableTime,
      unit: "unix_seconds",
      note: "P02-F004",
    });
  }
  if (event.availabilityStatus != null) {
    measurements.push({
      id: "availabilityStatus",
      name: "availabilityStatus",
      value: event.availabilityStatus,
      unit: null,
      note: "P02-F004",
    });
  }
  if (confirmationIso != null) {
    measurements.push({
      id: "confirmationTime",
      name: "confirmationTime",
      value: confirmationIso,
      unit: "iso8601_utc",
      note: "Level swing confirmedAtOpenTimeSec (Unix seconds → ISO); distinct from eventTime/observedAt",
    });
  }
  if (event.levelSwingConfirmedAtIndex != null) {
    measurements.push({
      id: "levelSwingConfirmedAtIndex",
      name: "levelSwingConfirmedAtIndex",
      value: event.levelSwingConfirmedAtIndex,
      unit: null,
      note: null,
    });
  }
  if (event.levelSwingPivotIndex != null) {
    measurements.push({
      id: "levelSwingPivotIndex",
      name: "levelSwingPivotIndex",
      value: event.levelSwingPivotIndex,
      unit: null,
      note: null,
    });
  }
  if (event.trendStateAtEvent != null) {
    measurements.push({
      id: "trendStateAtEvent",
      name: "trendStateAtEvent",
      value: event.trendStateAtEvent,
      unit: null,
      note: null,
    });
  }
  if (event.causalRuleId != null) {
    measurements.push({
      id: "causalRuleId",
      name: "causalRuleId",
      value: event.causalRuleId,
      unit: null,
      note: null,
    });
  }

  const warnings: string[] = [];
  if (occurrenceIso == null) {
    warnings.push(
      "STRUCTURE_EVENT occurrence time unavailable: breakOpenTimeSec missing or invalid (Unix seconds)",
    );
  }

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "STRUCTURE_EVENT",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    // MS-004: eventTime = market occurrence; observedAt = assessment observation.
    eventTime: occurrenceIso,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: null,
    warnings,
    limitations: [
      "Structure event — analytical only",
      "eventTime=breakOpenTimeSec(Unix seconds→ISO UTC); observedAt=assessmentTimestamp; confirmationTime=level swing confirmedAtOpenTimeSec when available",
    ],
    levels: [
      {
        id: event.eventId,
        kind: event.type,
        price: event.priceLevel,
        side: event.direction === "BULLISH" ? "HIGH" : "LOW",
        note: event.eventKey,
      },
    ],
    measurements,
    score: {
      confidenceType: "STRUCTURE_CONFIDENCE",
      value: null,
      scale: `eventStatus=${event.status}`,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Structure event status — not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "structure-event",
      assessmentId: assessment.assessmentId,
      eventId: event.eventId,
      eventKey: event.eventKey,
      type: event.type,
    },
  });
}

export function adaptMarketStructureToEvidence(
  assessment: MifMarketStructureAssessment,
  opts?: {
    analysisId?: string | null;
    runId?: string | null;
    snapshotId?: string | null;
    /** Emit capped STRUCTURE_EVENT items in addition to the aggregate MARKET_STRUCTURE item. */
    includeStructureEvents?: boolean;
  },
): MifUnifiedMarketEvidence[] {
  const direction = mapStructureBiasToDirection(assessment.bias);
  const levels: MifEvidenceLevel[] = [];
  if (assessment.primaryRef) {
    levels.push({
      id: assessment.primaryRef.refId,
      kind: assessment.primaryRef.refType,
      price: assessment.primaryRef.price,
      side: assessment.primaryRef.refSide === "BUY_SIDE" ? "HIGH" : "LOW",
      note: "primaryRef",
    });
  }
  for (const swing of assessment.swings.slice(0, 20)) {
    levels.push({
      id: swing.swingId,
      kind: swing.kind,
      price: swing.price,
      side: swing.kind === "HIGH" ? "HIGH" : "LOW",
      note: swing.classification,
    });
  }

  const aggregate = buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "MARKET_STRUCTURE",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: null,
    warnings: [],
    limitations: ["Market structure — does not invent prices"],
    levels,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      { id: "bias", name: "bias", value: assessment.bias, unit: null, note: null },
      {
        id: "confirmedSwingCount",
        name: "confirmedSwingCount",
        value: assessment.confirmedSwingCount,
        unit: null,
        note: null,
      },
      {
        id: "provisionalSwingCount",
        name: "provisionalSwingCount",
        value: assessment.provisionalSwingCount,
        unit: null,
        note: null,
      },
      {
        id: "eventCount",
        name: "eventCount",
        value: assessment.events.length,
        unit: null,
        note: null,
      },
      ...(assessment.canonicalSwingGraph?.graphIdentity
        ? [
            {
              id: "canonicalGraphIdentity",
              name: "canonicalGraphIdentity",
              value: assessment.canonicalSwingGraph.graphIdentity,
              unit: null,
              note: "P02-F005 typed structural evidence",
            },
          ]
        : []),
      ...(assessment.canonicalSwingGraph?.consumedSeriesContentIdentity
        ? [
            {
              id: "consumedSeriesContentIdentity",
              name: "consumedSeriesContentIdentity",
              value: assessment.canonicalSwingGraph.consumedSeriesContentIdentity,
              unit: null,
              note: "P02-F001/F005",
            },
          ]
        : []),
      ...(assessment.canonicalSwingGraph?.contractVersion
        ? [
            {
              id: "canonicalGraphContractVersion",
              name: "canonicalGraphContractVersion",
              value: assessment.canonicalSwingGraph.contractVersion,
              unit: null,
              note: "P02-F003/F005",
            },
          ]
        : []),
    ],
    score: {
      confidenceType: "STRUCTURE_CONFIDENCE",
      value: null,
      scale: `bias=${assessment.bias}`,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Structure bias — not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "market-structure",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      bias: assessment.bias,
      eventCount: assessment.events.length,
      graphIdentity: assessment.canonicalSwingGraph?.graphIdentity ?? null,
    },
  });

  const out: MifUnifiedMarketEvidence[] = [aggregate];
  if (opts?.includeStructureEvents === true) {
    for (const event of assessment.events.slice(0, MAX_STRUCTURE_EVENTS)) {
      out.push(buildStructureEventEvidence(assessment, event, opts));
    }
  }
  return out;
}

export function adaptSupportResistanceToEvidence(
  assessment: MifSupportResistanceAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const levels: MifEvidenceLevel[] = assessment.boundaries.map((b) => ({
    id: b.boundaryId,
    kind: b.kind,
    price: b.mid,
    side: b.kind === "RESISTANCE" ? "HIGH" : b.kind === "SUPPORT" ? "LOW" : "MID",
    note: `low=${b.low} high=${b.high} lifecycle=${b.lifecycle}`,
  }));

  // P03-F003: only analytical-eligible ACTIVE primary may produce directional evidence.
  const analytical =
    (assessment as { analyticalPrimaryBoundary?: typeof assessment.primaryBoundary }).analyticalPrimaryBoundary
    ?? (assessment.primaryBoundary?.analyticalEligible ? assessment.primaryBoundary : null);
  const display =
    (assessment as { displayPrimaryBoundary?: typeof assessment.primaryBoundary }).displayPrimaryBoundary
    ?? assessment.primaryBoundary;

  const direction =
    analytical?.kind === "RESISTANCE"
      ? "BEARISH"
      : analytical?.kind === "SUPPORT"
        ? "BULLISH"
        : "NEUTRAL";

  const limitations = ["Boundary levels from source swings only"];
  if (!analytical && display) {
    limitations.push(
      `DISPLAY_ONLY_PRIMARY lifecycle=${display.lifecycle} kind=${display.kind} — not eligible directional evidence`,
    );
  }

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "SUPPORT_RESISTANCE",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: null,
    warnings: [],
    limitations,
    levels,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "boundaryCount",
        name: "boundaryCount",
        value: assessment.boundaries.length,
        unit: null,
        note: null,
      },
      {
        id: "primaryBoundaryId",
        name: "primaryBoundaryId",
        value: analytical?.boundaryId ?? null,
        unit: null,
        note: "analytical primary only",
      },
      {
        id: "displayPrimaryBoundaryId",
        name: "displayPrimaryBoundaryId",
        value: display?.boundaryId ?? null,
        unit: null,
        note: display ? `lifecycle=${display.lifecycle}` : null,
      },
      {
        id: "analyticalEligible",
        name: "analyticalEligible",
        value: analytical != null,
        unit: null,
        note: null,
      },
    ],
    score: {
      confidenceType: "STRUCTURE_CONFIDENCE",
      value: analytical?.rawOverlapCount ?? analytical?.touchCount ?? null,
      scale: "eligible post-formation raw overlap (not win probability)",
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Eligible boundary overlap context — not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "support-resistance",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      boundaryCount: assessment.boundaries.length,
    },
  });
}

export function adaptLiquidityReferenceToEvidence(
  assessment: MifLiquidityReferenceAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const levels: MifEvidenceLevel[] = assessment.references.map((r) => ({
    id: r.referenceId,
    kind: r.refType,
    price: r.price,
    side: r.refSide === "BUY_SIDE" ? "HIGH" : "LOW",
    note: `${r.lifecycle}:${r.notes}`.slice(0, 120),
  }));

  // P04-F010 — reference side alone is not directional market bias.
  // Only a confirmed eligible reclaim/accepted event may establish direction.
  const eligible = assessment.eligibleSweepEvents?.[0] ?? null;
  let direction: "BULLISH" | "BEARISH" | "NEUTRAL" = "NEUTRAL";
  if (eligible && eligible.analyticalEligible && eligible.reclaim === "YES") {
    direction = eligible.refSide === "SELL_SIDE"
      ? "BULLISH"
      : eligible.refSide === "BUY_SIDE"
        ? "BEARISH"
        : "NEUTRAL";
  }

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "LIQUIDITY_REFERENCE",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: assessment.tipObservation?.closeState === "CLOSED"
      ? "CLOSED"
      : assessment.tipObservation?.closeState === "FORMING"
        ? "FORMING"
        : null,
    warnings: [],
    limitations: [
      "Liquidity reference — descriptive only",
      "doesNotClaimRestingOrders",
    ],
    levels,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "referenceCount",
        name: "referenceCount",
        value: assessment.references.length,
        unit: null,
        note: null,
      },
      {
        id: "tipExcursion",
        name: "tipExcursion",
        value: assessment.tipObservation?.excursion ?? null,
        unit: null,
        note: null,
      },
    ],
    score: {
      confidenceType: "STRUCTURE_CONFIDENCE",
      value: null,
      scale: `refs=${assessment.references.length}`,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Liquidity reference lifecycle — not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "liquidity-reference",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      referenceCount: assessment.references.length,
    },
  });
}

export function adaptMomentumToEvidence(
  assessment: MifMomentumAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const direction = mapMomentumDirection(assessment.direction);

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "MOMENTUM",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: null,
    warnings: assessment.conflictingIndicators ? ["conflictingIndicators"] : [],
    limitations: [assessment.strengthScoreDefinition, "notWinProbability"],
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      { id: "phase", name: "phase", value: assessment.phase, unit: null, note: null },
      {
        id: "confirmedEligible",
        name: "confirmedEligible",
        value: assessment.confirmedEligible === true,
        unit: null,
        note: null,
      },
      {
        id: "priorRoc",
        name: "priorRoc",
        value: assessment.priorRoc,
        unit: "percent",
        note: null,
      },
      {
        id: "consumedSeriesContentIdentity",
        name: "consumedSeriesContentIdentity",
        value: assessment.consumedSeriesContentIdentity,
        unit: null,
        note: null,
      },
      {
        id: "typedContractId",
        name: "typedContractId",
        value: "kwizera.mif.typed-momentum-evidence.v1",
        unit: null,
        note: null,
      },
      {
        id: "strengthScore",
        name: "strengthScore",
        value: assessment.strengthScore,
        unit: null,
        note: null,
      },
      ...assessment.indicators.slice(0, 8).map((ind) => ({
        id: ind.indicatorId,
        name: ind.indicatorId,
        value: ind.value,
        unit: ind.unit,
        note: ind.definition,
      })),
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: assessment.strengthScore,
      scale: assessment.strengthScoreDefinition,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Momentum strength composite — explicitly not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "momentum",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      direction: assessment.direction,
      phase: assessment.phase,
    },
  });
}

export function adaptPriceDisplacementToEvidence(
  assessment: MifPriceDisplacementAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const direction = mapDisplacementKindToDirection(assessment.displacementKind);
  const levels: MifEvidenceLevel[] = [];
  const m = assessment.metrics;
  if (m?.structuralBoundaryPrice != null) {
    levels.push({
      id: m.structuralBoundaryRefId ?? "structural_boundary",
      kind: "structural_boundary",
      price: m.structuralBoundaryPrice,
      side: m.structuralBoundarySide === "RESISTANCE" ? "HIGH" : "LOW",
      note: m.structuralBoundarySide,
    });
  }

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "PRICE_DISPLACEMENT",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: m?.candleState === "CLOSED" || m?.candleState === "FORMING" ? m.candleState : null,
    warnings: assessment.provisional ? ["provisional_tip"] : [],
    limitations: ["Displacement — does not claim institutional order flow"],
    levels,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "displacementKind",
        name: "displacementKind",
        value: assessment.displacementKind,
        unit: null,
        note: null,
      },
      { id: "confirmed", name: "confirmed", value: assessment.confirmed, unit: null, note: null },
      {
        id: "confirmedEligible",
        name: "confirmedEligible",
        value: assessment.confirmedEligible === true,
        unit: null,
        note: null,
      },
      {
        id: "priorAtr",
        name: "priorAtr",
        value: m?.priorAtr ?? null,
        unit: "price",
        note: "causal prior ATR excluding tip TR",
      },
      {
        id: "typedContractId",
        name: "typedContractId",
        value: "kwizera.mif.typed-price-displacement-evidence.v1",
        unit: null,
        note: null,
      },
      {
        id: "structuralDisplacement",
        name: "structuralDisplacement",
        value: assessment.structuralDisplacement,
        unit: null,
        note: null,
      },
      {
        id: "bodyAtr",
        name: "bodyAtr",
        value: m?.bodyAtr ?? null,
        unit: null,
        note: null,
      },
    ],
    score: {
      confidenceType: "STRUCTURE_CONFIDENCE",
      value: m?.bodyAtr ?? null,
      scale: "bodyAtr",
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Displacement magnitude — not a win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "price-displacement",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      displacementKind: assessment.displacementKind,
      confirmed: assessment.confirmed,
    },
  });
}

function mapPressureDominantToDirection(
  side: MifBuyerSellerPressureAssessment["dominantSide"],
): MifEvidenceDirection {
  if (side === "BUYERS_DOMINANT") return "BULLISH";
  if (side === "SELLERS_DOMINANT") return "BEARISH";
  return "NEUTRAL";
}

/** Phase 05 / 7.2 — adapt buyer/seller pressure assessment into UMEP (proxy scores; not probability). */
export function adaptBuyerSellerPressureToEvidence(
  assessment: MifBuyerSellerPressureAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const tip = assessment.tipMetrics ?? assessment.lastConfirmedClosedMetrics;
  const hasObservation = tip != null && Number.isFinite(tip.openTimeSec);
  const blockedOrMissing =
    assessment.status === "BLOCKED"
    || assessment.status === "INSUFFICIENT_DATA"
    || !hasObservation;
  const candleStatus = blockedOrMissing
    ? null
    : assessment.provisional || assessment.tipPublicationRole === "CURRENT_FORMING_DESCRIPTIVE"
      ? "FORMING"
      : tip?.candleState === "CLOSED"
        ? "CLOSED"
        : null;
  const eventTimeIso = hasObservation && typeof assessment.observationOpenUtcSec === "number" && Number.isFinite(assessment.observationOpenUtcSec)
    ? new Date(assessment.observationOpenUtcSec * 1000).toISOString()
    : null;
  // Never fabricate availability from open time — require actual revision availability.
  const availSec =
    typeof assessment.tipAvailableAtUtcSec === "number"
    && Number.isFinite(assessment.tipAvailableAtUtcSec)
    && assessment.tipAvailableAtUtcSec > 0
      ? assessment.tipAvailableAtUtcSec
      : null;
  // Schema requires observedAt. Prefer revision availability; otherwise publish assessment
  // generation time with an explicit UNKNOWN availability measurement (never open-time).
  const observedAtIso = availSec != null
    ? new Date(availSec * 1000).toISOString()
    : assessment.assessmentTimestamp;
  const directionEligible =
    assessment.confirmedEligible === true
    && assessment.measurablePressure === true
    && !assessment.provisional
    && assessment.status !== "DEGRADED"
    && assessment.status !== "BLOCKED"
    && assessment.sourceObservationRevisionKey != null;
  const direction = directionEligible
    ? mapPressureDominantToDirection(assessment.dominantSide)
    : "NEUTRAL";
  const warnings = [
    ...(assessment.provisional ? ["provisional_tip"] : []),
    ...(assessment.confirmedEligible ? [] : ["confirmed_eligibility_withheld"]),
    ...(blockedOrMissing ? ["no_applicable_observation"] : []),
    ...(availSec == null && hasObservation ? ["observation_availability_unknown"] : []),
  ];
  // Omit unsupported generic confidence projection. Explicit buy/sell/imbalance measurements
  // carry authority; imbalance→0–100 is complementary buying-scale only when buyer-eligible.
  const genericScore = null;
  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "BUYER_SELLER_PRESSURE",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime: eventTimeIso,
    observedAt: observedAtIso,
    candleStatus,
    warnings,
    limitations: assessment.limitations,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "confirmedEligible",
        name: "confirmedEligible",
        value: assessment.confirmedEligible === true,
        unit: null,
        note: null,
      },
      {
        id: "tipPublicationRole",
        name: "tipPublicationRole",
        value: assessment.tipPublicationRole,
        unit: null,
        note: null,
      },
      {
        id: "dataClassification",
        name: "dataClassification",
        value: assessment.dataClassification,
        unit: null,
        note: null,
      },
      {
        id: "revisionAvailableAtUtcSec",
        name: "revisionAvailableAtUtcSec",
        value: availSec,
        unit: "unix_seconds",
        note: availSec == null
          ? "UNKNOWN_REVISION_AVAILABILITY; observedAt falls back to assessmentGeneratedAt (not open-time)"
          : null,
      },
      {
        id: "assessmentGeneratedAt",
        name: "assessmentGeneratedAt",
        value: assessment.assessmentTimestamp,
        unit: "iso8601",
        note: "assessment generation time; distinct from revision availability",
      },
      {
        id: "observedAtSemantics",
        name: "observedAtSemantics",
        value: availSec != null ? "REVISION_AVAILABILITY" : "ASSESSMENT_GENERATED_AT_FALLBACK",
        unit: null,
        note: "observedAt must never be fabricated from candle open time",
      },
      {
        id: "buyingPressureScore",
        name: "buyingPressureScore",
        value: assessment.buyingPressureScore,
        unit: "0-100_proxy_not_probability",
        note: assessment.scoreClassification,
      },
      {
        id: "sellingPressureScore",
        name: "sellingPressureScore",
        value: assessment.sellingPressureScore,
        unit: "0-100_proxy_not_probability",
        note: assessment.scoreClassification,
      },
      {
        id: "pressureImbalance",
        name: "pressureImbalance",
        value: assessment.pressureImbalance,
        unit: "-1_to_1",
        note: null,
      },
      {
        id: "dominantSide",
        name: "dominantSide",
        value: assessment.dominantSide,
        unit: null,
        note: null,
      },
      {
        id: "dominanceStrength",
        name: "dominanceStrength",
        value: assessment.dominanceStrength,
        unit: null,
        note: null,
      },
      {
        id: "absorptionAssessment",
        name: "absorptionAssessment",
        value: assessment.absorptionAssessment,
        unit: null,
        note: "proxy_only",
      },
      {
        id: "exhaustionAssessment",
        name: "exhaustionAssessment",
        value: assessment.exhaustionAssessment,
        unit: null,
        note: null,
      },
      {
        id: "pricePressureRelationship",
        name: "pricePressureRelationship",
        value: assessment.pricePressureRelationship,
        unit: null,
        note: assessment.recentPriceChangeProvenance?.source ?? null,
      },
      {
        id: "consumerAsOfSec",
        name: "consumerAsOfSec",
        value: assessment.consumerAsOfSec,
        unit: "unix_sec",
        note: null,
      },
      {
        id: "sourceObservationRevisionKey",
        name: "sourceObservationRevisionKey",
        value: assessment.sourceObservationRevisionKey,
        unit: null,
        note: null,
      },
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: genericScore,
      scale: "0-100_imbalance_mapped_not_probability",
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition:
        "Mapped from pressure imbalance when confirmedEligible; not win probability; not aggressor volume; buyingPressureScore alone is not directional confidence",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "buyer-seller-pressure",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      dominantSide: assessment.dominantSide,
      modelVersion: assessment.modelVersion,
      confirmedEligible: assessment.confirmedEligible === true,
      consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity,
    },
  });
}

function mapDeepTechnicalDirection(
  d: MifDeepTechnicalIntelligenceAssessment["overallTrendDirection"],
): MifEvidenceDirection {
  if (d === "BULLISH") return "BULLISH";
  if (d === "BEARISH") return "BEARISH";
  return "NEUTRAL";
}

/** Phase 06 — adapt deep technical orchestrator into UMEP (analytical; not probability). */
export function adaptDeepTechnicalIntelligenceToEvidence(
  assessment: MifDeepTechnicalIntelligenceAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "DEEP_TECHNICAL_INTELLIGENCE",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.primaryTimeframe,
    instrument: assessment.instrument,
    direction: mapDeepTechnicalDirection(assessment.overallTrendDirection),
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: assessment.provisional ? "FORMING" : "CLOSED",
    warnings: [
      ...(assessment.provisional ? ["provisional_tip"] : []),
      ...(assessment.marketFreshness?.limitations ?? []),
      ...(assessment.confluence.singleSourceLimitation ? ["SINGLE_INDEPENDENT_SOURCE"] : []),
    ],
    limitations: assessment.limitations,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "overallRegimeLabel",
        name: "overallRegimeLabel",
        value: assessment.overallRegimeLabel,
        unit: null,
        note: null,
      },
      {
        id: "mtfAlignment",
        name: "mtfAlignment",
        value: assessment.mtf.alignment,
        unit: null,
        note: "does_not_average_conflicts",
      },
      {
        id: "confluenceGrade",
        name: "confluenceGrade",
        value: assessment.confluence.grade,
        unit: null,
        note: "not_probability",
      },
      {
        id: "confluenceDirectionalScore",
        name: "confluenceDirectionalScore",
        value: assessment.confluence.directionalScore,
        unit: "-1_to_1_analytical_not_probability",
        note: null,
      },
      {
        id: "evidenceQuality",
        name: "evidenceQuality",
        value: assessment.evidenceQuality,
        unit: null,
        note: null,
      },
      {
        id: "analyticalDirection",
        name: "analyticalDirection",
        value: assessment.analyticalDirection ?? assessment.overallTrendDirection,
        unit: null,
        note: "preserved_dti_classification",
      },
      {
        id: "originalAnalyticalDirection",
        name: "originalAnalyticalDirection",
        value: assessment.analyticalDirection ?? assessment.overallTrendDirection,
        unit: null,
        note: "preserved_dti_classification",
      },
      {
        id: "singleSource",
        name: "singleSource",
        value: assessment.confluence.singleSourceLimitation === true,
        unit: null,
        note: "not_full_independent_confluence",
      },
      {
        id: "primaryTimeframe",
        name: "primaryTimeframe",
        value: assessment.primaryTimeframe,
        unit: null,
        note: null,
      },
      {
        id: "directionalConclusion",
        name: "directionalConclusion",
        value: assessment.directionalConclusion ?? null,
        unit: null,
        note: "withheld_conclusions_are_not_actionable_direction",
      },
      {
        id: "agreementState",
        name: "agreementState",
        value: assessment.agreementState ?? null,
        unit: null,
        note: null,
      },
      {
        id: "coverage",
        name: "coverage",
        value: assessment.confluence.coverage?.configuredCoverage ?? null,
        unit: null,
        note: "not_probability",
      },
      {
        id: "harmonicOutcome",
        name: "harmonicOutcome",
        value: assessment.harmonicOutcome ?? null,
        unit: null,
        note: "NO_MATCH_is_not_confirmed_directional_harmonic",
      },
      ...Object.entries(projectDeepTechnicalTime(assessment)).map(([id, value]) => ({
        id,
        name: id,
        value,
        unit: id.endsWith("Sec") ? "unix_sec" : null,
        note: "dti_decision_time_authority",
      })),
      ...Object.entries(projectDeepTechnicalSupport(assessment)).map(([id, value]) => ({
        id,
        name: id,
        value,
        unit: null,
        note: "conclusion_relative_dti_support",
      })),
      {
        id: "marketFreshness",
        name: "marketFreshness",
        value: assessment.marketFreshness?.classification ?? null,
        unit: null,
        note: "data_integrity_does_not_establish_current_market_freshness",
      },
      {
        id: "currentLiveEvidenceEligible",
        name: "currentLiveEvidenceEligible",
        value: assessment.marketFreshness?.currentLiveEvidenceEligible === true,
        unit: null,
        note: null,
      },
      {
        id: "evaluationScope",
        name: "evaluationScope",
        value: assessment.evaluationScope ?? null,
        unit: null,
        note: null,
      },
      {
        id: "elliottWaveStatus",
        name: "elliottWaveStatus",
        value: assessment.elliottWaveStatus,
        unit: null,
        note: null,
      },
      ...deepTechnicalPressureMeasurements(assessment).map((m) => ({ ...m, name: m.id, unit: null })),
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: assessment.confluence.directionalScore,
      scale: "-1_to_1_confluence_not_probability",
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition:
        "Phase 06 technical confluence directional score — analytical grade only, not win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "deep-technical-intelligence",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      mtfAlignment: assessment.mtf.alignment,
      confluenceGrade: assessment.confluence.grade,
      modelVersion: assessment.modelVersion,
    },
  });
}

/** Phase 8 — adapt candlestick wrapper into UMEP (occurrence/availability from observations). */
export function adaptCandlestickPatternsToEvidence(
  assessment: MifCandlestickPatternsAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const detections = assessment.detections ?? [];
  // Prefer current roles only for directional aggregate — never promote historical as current.
  const primary =
    detections.find((d) => d.publicationRole === "CURRENT_CONFIRMED_CLOSED")
    ?? detections.find((d) => d.publicationRole === "CURRENT_PROVISIONAL")
    ?? null;
  const historicalPrimary =
    detections.find((d) => d.publicationRole === "HISTORICAL") ?? null;
  const historicalOnly =
    !primary && historicalPrimary != null;
  const selectedEvent = primary ?? historicalPrimary;
  const geometryDirection = primary?.geometryDirection;
  const direction: MifEvidenceDirection =
    primary
    && (geometryDirection === "BULLISH" || geometryDirection === "BEARISH")
      ? geometryDirection
      : "NEUTRAL";

  // Prefer comparable UTC occurrence when present; do not treat raw broker open as proven UTC.
  const occurrenceUtc = primary?.occurrenceOpenUtcSec
    ?? (historicalOnly ? historicalPrimary?.occurrenceOpenUtcSec ?? null : null);
  const eventTime = occurrenceUtc != null && Number.isFinite(occurrenceUtc)
    ? new Date(occurrenceUtc * 1000).toISOString()
    : null;

  // Availability from actual required dependency revisions of the selected event.
  const availComplete = selectedEvent?.availabilityComplete === true;
  const availSec =
    availComplete
    && selectedEvent?.maxDependencyAvailableAtUtcSec != null
    && Number.isFinite(selectedEvent.maxDependencyAvailableAtUtcSec)
    && selectedEvent.maxDependencyAvailableAtUtcSec > 0
      ? selectedEvent.maxDependencyAvailableAtUtcSec
      : null;
  const observedAtUsesPublication = availSec == null;
  // Schema requires observedAt. Prefer dependency availability; else assessment generation
  // with explicit publication-semantics limitation — never fabricate from tip open.
  const observedAt = availSec != null
    ? new Date(availSec * 1000).toISOString()
    : assessment.assessmentGeneratedAt;

  let candleStatus: "CLOSED" | "FORMING" | "UNKNOWN" = "UNKNOWN";
  if (assessment.tipPublicationRole === "CURRENT_PROVISIONAL") candleStatus = "FORMING";
  else if (assessment.tipPublicationRole === "CURRENT_CONFIRMED_CLOSED") candleStatus = "CLOSED";
  else if (historicalOnly) candleStatus = "CLOSED";

  const eventIds = detections.map((d) => d.patternEventIdentity).join(",");
  const depKeys = (primary?.dependencyRevisionKeys ?? []).join(",");

  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "CANDLESTICK_PATTERN",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: assessment.instrument,
    direction,
    eventTime,
    observedAt,
    candleStatus,
    limitations: [
      ...(assessment.limitations ?? []),
      "GEOMETRY_ONLY",
      `tipPublicationRole=${assessment.tipPublicationRole ?? "UNKNOWN"}`,
      ...(observedAtUsesPublication
        ? ["OBSERVED_AT_IS_PUBLICATION_TIME_NOT_OBSERVATION_AVAILABILITY"]
        : []),
      ...(occurrenceUtc == null && primary ? ["COMPARABLE_OCCURRENCE_UTC_UNKNOWN"] : []),
      ...(historicalOnly ? ["HISTORICAL_ONLY_NO_CURRENT_DIRECTION"] : []),
    ],
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "tipPublicationRole",
        name: "tipPublicationRole",
        value: assessment.tipPublicationRole ?? null,
        unit: null,
        note: null,
      },
      {
        id: "currentFresh",
        name: "currentFresh",
        value: assessment.currentFresh ?? null,
        unit: null,
        note: "null_when_context_absent",
      },
      {
        id: "currentPatternIds",
        name: "currentPatternIds",
        value: (assessment.currentPatternIds ?? assessment.patternIds ?? []).join(","),
        unit: null,
        note: "current_tip_only",
      },
      {
        id: "historicalPatternIds",
        name: "historicalPatternIds",
        value: (assessment.historicalPatternIds ?? []).join(","),
        unit: null,
        note: "not_current",
      },
      {
        id: "patternEventIdentities",
        name: "patternEventIdentities",
        value: eventIds,
        unit: null,
        note: "material_event_ids",
      },
      {
        id: "primaryDependencyRevisionKeys",
        name: "primaryDependencyRevisionKeys",
        value: depKeys || null,
        unit: null,
        note: primary ? "primary_current_event" : "no_current_primary",
      },
      {
        id: "maxDependencyAvailableAtUtcSec",
        name: "maxDependencyAvailableAtUtcSec",
        value: availSec,
        unit: "unix_sec",
        note: availSec == null ? "UNKNOWN" : "from_dependencies",
      },
      {
        id: "observedAtSemantics",
        name: "observedAtSemantics",
        value: observedAtUsesPublication ? "PUBLICATION_TIME" : "DEPENDENCY_AVAILABILITY",
        unit: null,
        note: observedAtUsesPublication
          ? "observedAt_is_assessmentGeneratedAt"
          : "observedAt_from_max_dependency_availability",
      },
      {
        id: "sourceObservationRevisionKey",
        name: "sourceObservationRevisionKey",
        value: assessment.sourceObservationRevisionKey ?? null,
        unit: null,
        note: null,
      },
      {
        id: "overlappingPatternIds",
        name: "overlappingPatternIds",
        value: (assessment.overlappingPatternIds ?? []).join(","),
        unit: null,
        note: "not_independent_confirmations",
      },
      {
        id: "geometryInterpretation",
        name: "geometryInterpretation",
        value: "GEOMETRY_ONLY",
        unit: null,
        note: "not_reversal_confirmation",
      },
      {
        id: "assessmentGeneratedAt",
        name: "assessmentGeneratedAt",
        value: assessment.assessmentGeneratedAt,
        unit: "iso8601",
        note: "not_observation_availability",
      },
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: null,
      scale: null,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition: "Candlestick geometry — not a trade signal or probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "candlestick-patterns",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      consumedSeriesContentIdentity: assessment.consumedSeriesContentIdentity,
      currentPatternIds: assessment.currentPatternIds,
      tipRev: assessment.sourceObservationRevisionKey,
      currentFresh: assessment.currentFresh,
    },
  });
}

/** Phase 07 — adapt external market intelligence into UMEP (analytical; not probability). */
export function adaptExternalMarketIntelligenceToEvidence(
  assessment: MifExternalMarketIntelligenceAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  const governing = assessment.relevantEvents.find(e=>e.eventId===assessment.eventRisk.governingEventId);
  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "EVENT_RISK",
    providerSymbol: assessment.providerSymbol,
    timeframe: null,
    instrument: assessment.instrument,
    direction: "NEUTRAL",
    eventTime: governing?.scheduledAtUtc??assessment.assessmentTimestamp,
    observedAt: governing?.retrievedAtUtc??assessment.assessmentTimestamp,
    candleStatus: null,
    warnings: assessment.dataSourceMode === "FIXTURE" ? ["fixture_or_cache_only"] : [],
    limitations: assessment.limitations,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "eventRisk",
        name: "eventRisk",
        value: assessment.eventRisk.riskClass,
        unit: null,
        note: "proximity_importance_only",
      },
      {
        id: "alignment",
        name: "technicalFundamentalAlignment",
        value: assessment.technicalFundamentalAlignment,
        unit: null,
        note: null,
      },
      {
        id: "dataSourceMode",
        name: "dataSourceMode",
        value: assessment.dataSourceMode,
        unit: null,
        note: null,
      },
      {
        id: "calendarFreshness",
        name: "calendarFreshness",
        value: assessment.calendarFreshness,
        unit: null,
        note: null,
      },
      {
        id: "financialNewsStatus",
        name: "financialNewsStatus",
        value: assessment.financialNewsStatus,
        unit: null,
        note: null,
      },
      {
        id: "centralBankLiveFeedStatus",
        name: "centralBankLiveFeedStatus",
        value: assessment.centralBankLiveFeedStatus,
        unit: null,
        note: null,
      },
      {
        id: "relevantEventCount",
        name: "relevantEventCount",
        value: assessment.relevantEvents.length,
        unit: "count",
        note: null,
      },
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: null,
      scale: null,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition:
        "Phase 07 external market intelligence — event risk / alignment are analytical, not win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "external-market-intelligence",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      eventRisk: assessment.eventRisk.riskClass,
      alignment: assessment.technicalFundamentalAlignment,
      modelVersion: assessment.modelVersion,
    },
  });
}

export function adaptStrategyResearchToEvidence(
  assessment: MifStrategyResearchAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "STRATEGY_RESEARCH",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: null,
    direction: "NEUTRAL",
    eventTime: assessment.runTimestamp,
    observedAt: assessment.runTimestamp,
    candleStatus: null,
    warnings: [
      ...(assessment.sourceMode === "FIXTURE" || assessment.sourceMode === "SYNTHETIC_TEST_DATA"
        ? ["fixture_or_synthetic_not_live_history"]
        : []),
      ...assessment.overfittingWarnings,
    ],
    limitations: assessment.limitations,
    measurements: [
      { id: "status", name: "status", value: assessment.status, unit: null, note: null },
      {
        id: "reliabilityStatus",
        name: "reliabilityStatus",
        value: assessment.reliabilityStatus,
        unit: null,
        note: "RESEARCH_ONLY interpretive banner always applies",
      },
      {
        id: "winRate",
        name: "historicalWinRate",
        value: assessment.performance.winRate.value,
        unit: "ratio",
        note: "not_next_trade_probability",
      },
      {
        id: "expectancy",
        name: "expectancy",
        value: assessment.performance.expectancy.value,
        unit: "unit_return",
        note: null,
      },
      {
        id: "sampleSize",
        name: "closedTradeSample",
        value: assessment.performance.winRate.sampleSize,
        unit: "count",
        note: null,
      },
      {
        id: "sourceMode",
        name: "sourceMode",
        value: assessment.sourceMode,
        unit: null,
        note: null,
      },
      {
        id: "datasetQuality",
        name: "datasetQuality",
        value: assessment.dataset.qualityStatus,
        unit: null,
        note: null,
      },
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: null,
      scale: null,
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition:
        "Phase 08 strategy research — historical metrics are RESEARCH_ONLY, not win probability",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.researchRunId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "strategy-research",
      researchRunId: assessment.researchRunId,
      inputIdentity: assessment.inputIdentity,
      reliabilityStatus: assessment.reliabilityStatus,
      modelVersion: assessment.modelVersion,
    },
  });
}

export function adaptResearchReliabilityToEvidence(
  assessment: MifResearchReliabilityAssessment,
  opts?: { analysisId?: string | null; runId?: string | null; snapshotId?: string | null },
): MifUnifiedMarketEvidence {
  return buildUnifiedEvidence({
    sourceEngine: assessment.engineId,
    engineVersion: assessment.engineVersion,
    evidenceType: "RESEARCH_RELIABILITY",
    providerSymbol: assessment.providerSymbol,
    timeframe: assessment.timeframe,
    instrument: null,
    direction: "NEUTRAL",
    eventTime: assessment.assessmentTimestamp,
    observedAt: assessment.assessmentTimestamp,
    candleStatus: null,
    warnings: assessment.missingInputs.map((m) => `missing:${m}`),
    limitations: assessment.limitations,
    measurements: [
      {
        id: "quoteClass",
        name: "quoteClassification",
        value: assessment.quote?.classification ?? null,
        unit: null,
        note: "http_ok_is_not_live",
      },
      {
        id: "candleQuality",
        name: "candleQuality",
        value: assessment.candles?.dataset.qualityStatus ?? null,
        unit: null,
        note: null,
      },
      {
        id: "compareStatus",
        name: "liveHistoricalCompare",
        value: assessment.liveHistoricalCompare?.status ?? null,
        unit: null,
        note: "bid_ask_not_candle_close",
      },
      {
        id: "researchGate",
        name: "researchGate",
        value: assessment.researchGate?.gate ?? null,
        unit: null,
        note: null,
      },
      {
        id: "robustness",
        name: "strategyRobustness",
        value: assessment.strategyRobustness?.status ?? null,
        unit: null,
        note: null,
      },
      {
        id: "reliabilityScore",
        name: "evidenceCompleteness",
        value: assessment.reliabilityScore.value,
        unit: "ratio",
        note: "not_win_probability",
      },
      {
        id: "alertCount",
        name: "alertCount",
        value: assessment.alerts.length,
        unit: "count",
        note: "not_buy_sell",
      },
    ],
    score: {
      confidenceType: "ENGINE_SPECIFIC",
      value: assessment.reliabilityScore.value,
      scale: "0_1",
      isWinProbability: false,
      isCalibratedPrediction: false,
      calibrationStatus: null,
      reliabilityStatus: null,
      definition:
        "Phase 09 research reliability — evidence completeness only; DIAGNOSTIC_USES_CONFIDENCE_NOT_EVENT_PROBABILITY",
    },
    analysisId: opts?.analysisId ?? null,
    runId: opts?.runId ?? null,
    snapshotId: opts?.snapshotId ?? null,
    snapshotIdSourceVerified: opts?.snapshotId != null,
    sourceAssessmentId: assessment.assessmentId,
    sourceInputIdentity: assessment.inputIdentity,
    sourceContractId: assessment.contractId,
    sourceContractVersion: assessment.contractVersion,
    fingerprintSource: {
      kind: "research-reliability",
      assessmentId: assessment.assessmentId,
      inputIdentity: assessment.inputIdentity,
      gate: assessment.researchGate?.gate ?? null,
      modelVersion: assessment.modelVersion,
    },
  });
}