/**
 * Phase 5D.7 / Phase 6 Step 6.2 — assessMifPriceDisplacement.
 * Dedicated engine over HFM_MT5 canonical candles + optional structure boundary.
 * CLOSED tip → confirmed kinds; FORMING tip → provisional FORMING only.
 * Does not claim institutional order flow. No look-ahead.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import {
  admitNumericalObservations,
  parseConsumerAsOfSec,
  type NumericalAdmissionMode,
} from "../numerical-admission.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import type { MifMarketStructureAssessment } from "../market-structure/types.js";
import {
  MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
  MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
  MIF_PRICE_DISPLACEMENT_ENGINE_ID,
  MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
  MIF_PRICE_DISPLACEMENT_POLICY_ID,
  MIF_PRICE_DISPLACEMENT_POLICY_VERSION,
} from "./contracts.js";
import { computeDisplacementMetrics, type StructuralBoundaryInput } from "./metrics.js";
import { resolvePriceDisplacementPolicy } from "./policies.js";
import type {
  MifPriceDisplacementAssessment,
  MifPriceDisplacementKind,
  MifPriceDisplacementPolicy,
  MifPriceDisplacementStatus,
} from "./types.js";

export interface AssessMifPriceDisplacementInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  /** Optional validated structure for structural-break distinction. */
  marketStructure?: MifMarketStructureAssessment | null;
  policy?: Partial<MifPriceDisplacementPolicy> | null;
  assessmentTimestamp?: string;
  assessmentId?: string;
  requireAsOfApplicability?: boolean;
  admissionMode?: NumericalAdmissionMode;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

function resolveBoundary(
  ms: MifMarketStructureAssessment | null | undefined,
  providerSymbol: string,
  timeframe: string,
): StructuralBoundaryInput | null {
  if (!ms?.primaryRef) return null;
  const pref = ms.primaryRef;
  if (!(typeof pref.price === "number") || !Number.isFinite(pref.price)) return null;
  // Prefer refType; refSide used only when consistent. Contradictory pairs → UNKNOWN.
  let side: StructuralBoundaryInput["side"] = "UNKNOWN";
  const fromType =
    pref.refType === "SWING_HIGH"
      ? "RESISTANCE"
      : pref.refType === "SWING_LOW"
        ? "SUPPORT"
        : null;
  // A1 contract: SWING_HIGH → BUY_SIDE (resistance), SWING_LOW → SELL_SIDE (support).
  // Do not invert A1 refSide into opposing S/R labels (P06-F017).
  const fromSide =
    pref.refSide === "BUY_SIDE"
      ? "RESISTANCE"
      : pref.refSide === "SELL_SIDE"
        ? "SUPPORT"
        : null;
  if (fromType && fromSide && fromType !== fromSide) {
    side = "UNKNOWN";
  } else {
    side = (fromType ?? fromSide ?? "UNKNOWN") as StructuralBoundaryInput["side"];
  }

  // Usable time: prefer swing evidenceUsableTime when published on matching swing.
  let usableTimeSec: number | null = null;
  let referenceRevision: string | null = null;
  const swings = ms.swings ?? [];
  for (const s of swings) {
    if (s.swingId === pref.refId) {
      if (typeof s.evidenceUsableTime === "number") usableTimeSec = s.evidenceUsableTime;
      if (typeof s.sourceRevision === "string" && s.sourceRevision) {
        referenceRevision = s.sourceRevision;
      }
      break;
    }
  }
  if (usableTimeSec == null) {
    const graphSwings = ms.canonicalSwingGraph?.swings ?? [];
    for (const s of graphSwings) {
      if (s.swingId === pref.refId && typeof s.evidenceUsableTime === "number") {
        usableTimeSec = s.evidenceUsableTime;
        if (typeof s.sourceRevision === "string" && s.sourceRevision) {
          referenceRevision = s.sourceRevision;
        }
        break;
      }
    }
  }

  const graph = ms.canonicalSwingGraph ?? null;
  const graphSymbol = String(graph?.providerSymbol || "").trim().toUpperCase();
  const graphTf = String(graph?.timeframe || "").trim().toUpperCase();
  const expectedSym = String(providerSymbol || "").trim().toUpperCase();
  const expectedTf = String(timeframe || "").trim().toUpperCase();
  const graphQuality = String(
    (graph as { qualityRef?: { status?: string | null } | null } | null)?.qualityRef?.status
    ?? "",
  ).toUpperCase();
  const graphApplicable =
    !!graph
    && typeof graph.graphIdentity === "string"
    && graph.graphIdentity.length > 0
    && graphSymbol === expectedSym
    && graphTf === expectedTf
    && (graph as { providerId?: string | null }).providerId === MIF_PROVIDER_ID
    && (graphQuality === "" || graphQuality === "VALID" || graphQuality === "WARNING")
    && typeof referenceRevision === "string"
    && referenceRevision.length > 0;

  return {
    price: pref.price,
    side,
    refId: pref.refId ?? null,
    formedOpenTimeSec: pref.openTimeSec ?? null,
    usableTimeSec,
    structureAssessmentId: ms.assessmentId ?? null,
    graphIdentity: graph?.graphIdentity ?? null,
    graphApplicable,
    providerSymbol: ms.providerSymbol ?? providerSymbol,
    timeframe: ms.timeframe ?? timeframe,
    structureStatus: ms.status ?? null,
    referenceRevision,
  };
}

/**
 * Dedicated price-displacement assessment from HFM_MT5 canonical candles.
 */
export function assessMifPriceDisplacement(
  input: AssessMifPriceDisplacementInput,
): MifPriceDisplacementAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const admissionMode: NumericalAdmissionMode =
    input.admissionMode
    ?? (input.requireAsOfApplicability ? "strict" : "compatibility");
  const assessmentTimestamp =
    input.assessmentTimestamp
    ?? (admissionMode === "strict" ? "" : new Date().toISOString());
  const policy = resolvePriceDisplacementPolicy(input.policy);
  const instrument = input.instrument ?? null;
  const consumerAsOfSec = parseConsumerAsOfSec(assessmentTimestamp || null);

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: ["VALID", "WARNING"],
  });
  const qualityRef = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };

  const calcParams = {
    atrPeriod: policy.atrPeriod,
    atrMethodId: policy.atrMethodId,
    minBodyAtr: policy.minBodyAtr,
    minTrueRangeAtr: policy.minTrueRangeAtr,
    minCloseLocation: policy.minCloseLocation,
    structuralBreakBufferAtr: policy.structuralBreakBufferAtr,
  };

  const empty = (
    status: MifPriceDisplacementStatus,
    kind: MifPriceDisplacementKind,
    reason: string,
    extras?: Partial<MifPriceDisplacementAssessment>,
  ): MifPriceDisplacementAssessment => {
    const tipCandle = input.candles?.[input.candles.length - 1];
    const id = idHash({
      providerSymbol,
      timeframe,
      status,
      kind,
      reason,
      rawCount: (input.candles ?? []).length,
      tipOpen: tipCandle?.openTimeSec ?? null,
      tipRev: tipCandle
        ? computeObservationRevisionKey({
          time: tipCandle.openTimeSec,
          open: tipCandle.open,
          high: tipCandle.high,
          low: tipCandle.low,
          close: tipCandle.close,
          candleState: tipCandle.candleState,
          availableAtUtcSec:
            (tipCandle as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
          availableAt: tipCandle.availableAt ?? null,
          openTimeUtc: (tipCandle as { openTimeUtc?: number | null }).openTimeUtc ?? null,
          brokerUtcOffsetSec:
            (tipCandle as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec ?? null,
          timestampNormalizationStatus:
            (tipCandle as { timestampNormalizationStatus?: string | null })
              .timestampNormalizationStatus ?? null,
          timebase: tipCandle.timebase ?? null,
        })
        : null,
      qualityId: gate.qualityInputIdentity,
      admissionMode,
      consumerAsOfSec,
      policyContent: calcParams,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
    });
    return {
      contractId: MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
      contractVersion: MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
      scope: "phase5d7-price-displacement",
      assessmentId: input.assessmentId ?? `pd:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: policy.policyId || MIF_PRICE_DISPLACEMENT_POLICY_ID,
      policyVersion: policy.policyVersion || MIF_PRICE_DISPLACEMENT_POLICY_VERSION,
      engineId: MIF_PRICE_DISPLACEMENT_ENGINE_ID,
      engineVersion: MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      status,
      displacementKind: kind,
      confirmed: false,
      confirmedEligible: false,
      provisional: kind === "FORMING",
      structuralDisplacement: false,
      metrics: null,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
      consumerAsOfSec,
      qualityRef,
      calculationParameters: calcParams,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDisplacementInformationOnly: true,
      doesNotClaimInstitutionalOrderFlow: true,
      ...extras,
    };
  };

  if (!providerSymbol || !timeframe) {
    return empty("BLOCKED", "INVALID", "identity required");
  }
  if (admissionMode === "strict" && !input.assessmentTimestamp) {
    return empty(
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
      "strict admission requires explicit assessmentTimestamp cutoff",
    );
  }
  if (!gate.present || gate.qualityStatus === "BLOCKED" || gate.qualityStatus === "MISSING") {
    return empty("BLOCKED", "BLOCKED_BY_QUALITY", `quality ${gate.qualityStatus}`);
  }

  if (!qualityAssessmentSeriesMatches(input.quality, input.candles ?? [], providerSymbol, timeframe)) {
    return empty(
      "INSUFFICIENT_DATA",
      "INVALID",
      "quality series mismatch — detached quality rejected",
    );
  }

  const requiredClosedDepth = Math.max(
    policy.minClosedCandles,
    policy.atrPeriod + 2,
    32,
  );
  const admission = admitNumericalObservations({
    candles: input.candles ?? [],
    timeframe,
    consumerAsOfSec,
    mode: admissionMode,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    requiredClosedDepth,
  });
  const all = admission.exactAdmitted.length
    ? admission.exactAdmitted
    : admission.admitted;
  if (!all.length) {
    return empty(
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
      "no admitted candles",
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }

  const tip = all[all.length - 1]!;
  const tipIsForming = tip.candleState === "FORMING";
  const tipIsClosed = tip.candleState === "CLOSED";

  if (!tipIsForming && !tipIsClosed) {
    return empty(
      "INSUFFICIENT_DATA",
      "INVALID",
      `unsupported tip candleState=${tip.candleState}`,
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }

  const closed = all.filter((c) => c.candleState === "CLOSED");
  if (closed.length < policy.minClosedCandles && !tipIsForming) {
    return empty(
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
      `need >= ${policy.minClosedCandles} admitted closed candles; got ${closed.length}`,
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }
  if (tipIsForming && closed.length < policy.atrPeriod) {
    return empty(
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
      `forming tip needs >= ${policy.atrPeriod} prior closed candles for ATR; got ${closed.length}`,
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }

  // Confirmed tip must belong to admitted CLOSED series — never raw final input alone.
  const series = tipIsForming ? [...closed, tip] : closed;
  const tipIndex = series.length - 1;
  const boundary = resolveBoundary(input.marketStructure, providerSymbol, timeframe);
  const tipComparableOpenUtcSec =
    typeof (tip as { openTimeUtc?: number | null }).openTimeUtc === "number"
    && Number.isFinite((tip as { openTimeUtc?: number }).openTimeUtc)
      ? (tip as { openTimeUtc: number }).openTimeUtc
      : null;
  const structuralBoundary =
    boundary == null
      ? null
      : { ...boundary, tipComparableOpenUtcSec };

  const metrics = computeDisplacementMetrics({
    candles: series,
    tipIndex,
    atrPeriod: policy.atrPeriod,
    atrMethodId: policy.atrMethodId,
    minBodyAtr: policy.minBodyAtr,
    minTrueRangeAtr: policy.minTrueRangeAtr,
    minCloseLocation: policy.minCloseLocation,
    structuralBreakBufferAtr: policy.structuralBreakBufferAtr,
    structuralBoundary,
    tipOpenTimeSec: tip.openTimeSec,
    consumerAsOfSec,
    expectedProviderSymbol: providerSymbol,
    expectedTimeframe: timeframe,
  });

  if (!metrics || metrics.atr == null) {
    return empty(
      "INSUFFICIENT_DATA",
      "INSUFFICIENT_DATA",
      "ATR warm-up incomplete or metrics unavailable",
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }

  // P06-F013/F009 — production confirmedEligible requires quality allow-list AND strict admission.
  // Geometric `confirmed` remains available for descriptive CLOSED directional displacement
  // under compatibility mode, but cannot alone qualify B9.
  const qualityAllows = gate.allowsConfirmedAnchors === true;
  const confirmedEligible =
    qualityAllows
    && admission.strictConfirmedEligible === true
    && admissionMode === "strict";

  // FORMING tip: never confirmed — provisional observation only.
  if (tipIsForming) {
    const id = idHash({
      providerSymbol,
      timeframe,
      tip: tip.openTimeSec,
      tipRevision: (tip as { sourceRevision?: string | null }).sourceRevision ?? null,
      atr: metrics.atr,
      priorAtr: metrics.priorAtr ?? null,
      bodyAtr: metrics.bodyAtr,
      kind: "FORMING",
      refId: boundary?.refId ?? null,
      consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
      policyVersion: policy.policyVersion,
    });
    return {
      contractId: MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
      contractVersion: MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
      scope: "phase5d7-price-displacement",
      assessmentId: input.assessmentId ?? `pd:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      engineId: MIF_PRICE_DISPLACEMENT_ENGINE_ID,
      engineVersion: MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
      assessmentTimestamp,
      status: "PROVISIONAL",
      displacementKind: "FORMING",
      confirmed: false,
      confirmedEligible: false,
      provisional: true,
      structuralDisplacement: false,
      metrics,
      consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
      consumerAsOfSec,
      qualityRef,
      calculationParameters: calcParams,
      diagnosticsSummary:
        "FORMING tip — provisional observation only; not confirmed displacement",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalDisplacementInformationOnly: true,
      doesNotClaimInstitutionalOrderFlow: true,
    };
  }

  let kind: MifPriceDisplacementKind = "NO_DISPLACEMENT";
  if (metrics.strongCandle && metrics.direction === "UP") {
    kind = "BULLISH_DISPLACEMENT";
  } else if (metrics.strongCandle && metrics.direction === "DOWN") {
    kind = "BEARISH_DISPLACEMENT";
  }

  // Geometric confirmation: CLOSED tip with strong directional displacement.
  // Strict production eligibility is separately gated by confirmedEligible.
  const directionalConfirmed =
    qualityAllows
    && (kind === "BULLISH_DISPLACEMENT" || kind === "BEARISH_DISPLACEMENT");

  // Structural displacement requires strong candle, coherent new structural break,
  // AND strict numerical eligibility — never bypass confirmedEligible.
  const structuralDisplacement =
    confirmedEligible
    && metrics.strongCandle
    && metrics.structuralBreak === true;

  const status: MifPriceDisplacementStatus = !qualityAllows
    ? "DEGRADED"
    : !confirmedEligible && admissionMode === "strict"
      ? "DEGRADED"
      : gate.qualityStatus === "WARNING"
        ? "WARNING"
        : gate.qualityStatus === "DEGRADED"
          ? "DEGRADED"
          : "VALID";

  const tipRev = computeObservationRevisionKey({
    time: tip.openTimeSec,
    open: tip.open,
    high: tip.high,
    low: tip.low,
    close: tip.close,
    candleState: tip.candleState,
    availableAtUtcSec: (tip as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
    availableAt: tip.availableAt ?? null,
    openTimeUtc: (tip as { openTimeUtc?: number | null }).openTimeUtc ?? null,
    brokerUtcOffsetSec: (tip as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec ?? null,
    timestampNormalizationStatus:
      (tip as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus ?? null,
    timebase: tip.timebase ?? null,
  });
  const id = idHash({
    providerSymbol,
    timeframe,
    tip: tip.openTimeSec,
    tipRevisionKey: tipRev,
    tipAvail: (tip as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
    atr: metrics.atr,
    priorAtr: metrics.priorAtr ?? null,
    bodyAtr: metrics.bodyAtr,
    trAtr: metrics.trueRangeAtr,
    loc: metrics.closeLocation,
    kind,
    structuralDisplacement,
    boundaryPrice: boundary?.price ?? null,
    refId: boundary?.refId ?? null,
    referenceRevision: boundary?.referenceRevision ?? null,
    usableTimeSec: boundary?.usableTimeSec ?? null,
    structureAssessmentId: boundary?.structureAssessmentId ?? null,
    graphIdentity: boundary?.graphIdentity ?? null,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    policyContent: calcParams,
    admissionMode,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    consumerAsOfSec,
    confirmedEligible,
    qualityId: gate.qualityInputIdentity,
  });

  return {
    contractId: MIF_PRICE_DISPLACEMENT_CONTRACT_ID,
    contractVersion: MIF_PRICE_DISPLACEMENT_CONTRACT_VERSION,
    scope: "phase5d7-price-displacement",
    assessmentId: input.assessmentId ?? `pd:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    engineId: MIF_PRICE_DISPLACEMENT_ENGINE_ID,
    engineVersion: MIF_PRICE_DISPLACEMENT_ENGINE_VERSION,
    assessmentTimestamp,
    status,
    displacementKind: kind,
    confirmed: directionalConfirmed,
    confirmedEligible,
    provisional: false,
    structuralDisplacement,
    metrics,
    sourceObservationRevisionKey: tipRev,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    consumerAsOfSec,
    withholdingReasons: admission.withholdingReasons,
    qualityRef,
    calculationParameters: calcParams,
    diagnosticsSummary: [
      `kind=${kind}`,
      `strongCandle=${metrics.strongCandle}`,
      `structuralBreak=${metrics.structuralBreak}`,
      `structuralDisplacement=${structuralDisplacement}`,
      `bodyAtr=${metrics.bodyAtr?.toFixed(3) ?? "null"}`,
      `trAtr=${metrics.trueRangeAtr?.toFixed(3) ?? "null"}`,
      `priorAtr=${metrics.priorAtr?.toFixed(3) ?? "null"}`,
      `closeLoc=${metrics.closeLocation?.toFixed(3) ?? "null"}`,
      `direction=${metrics.direction}`,
      `confirmedEligible=${confirmedEligible}`,
      `refId=${boundary?.refId ?? "null"}`,
      `openTimeSec=${metrics.openTimeSec}`,
    ].join("; "),
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalDisplacementInformationOnly: true,
    doesNotClaimInstitutionalOrderFlow: true,
  };
}
