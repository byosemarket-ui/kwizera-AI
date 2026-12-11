/**
 * Phase 5D.6 / Phase 6 Step 6.2 — Momentum Assessment (ROC + Wilder RSI).
 * Analytical only. strengthScore is NOT a win probability.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import {
  admitNumericalObservations,
  isFinitePositiveIntegerPeriod,
  parseConsumerAsOfSec,
  type NumericalAdmissionMode,
} from "../numerical-admission.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import {
  MIF_MOMENTUM_CONTRACT_ID,
  MIF_MOMENTUM_CONTRACT_VERSION,
  MIF_MOMENTUM_ENGINE_ID,
  MIF_MOMENTUM_ENGINE_VERSION,
  MIF_MOMENTUM_MIN_CLOSED,
  MIF_MOMENTUM_POLICY_ID,
  MIF_MOMENTUM_POLICY_VERSION,
  MIF_MOMENTUM_ROC_PERIOD,
  MIF_MOMENTUM_RSI_PERIOD,
} from "./contracts.js";
import { priorRateOfChange, rateOfChange, wilderRsi } from "./indicators.js";
import type {
  MifMomentumAssessment,
  MifMomentumDirection,
  MifMomentumPhase,
  MifMomentumStatus,
} from "./types.js";

function tipRevisionKey(c: MifCanonicalCandle): string | null {
  return computeObservationRevisionKey({
    time: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    candleState: c.candleState,
    availableAtUtcSec: (c as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
    availableAt: c.availableAt ?? null,
    openTimeUtc: (c as { openTimeUtc?: number | null }).openTimeUtc ?? null,
    brokerUtcOffsetSec: (c as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec ?? null,
    timestampNormalizationStatus:
      (c as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus ?? null,
    timebase: c.timebase ?? null,
    providerSymbol: c.providerSymbol ?? null,
    timeframe: c.timeframe ?? null,
  });
}

export interface AssessMifMomentumInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  assessmentTimestamp?: string;
  assessmentId?: string;
  rocPeriod?: number;
  rsiPeriod?: number;
  /** Prefer strict production admission when true. */
  requireAsOfApplicability?: boolean;
  admissionMode?: NumericalAdmissionMode;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

export function assessMifMomentum(input: AssessMifMomentumInput): MifMomentumAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const admissionMode: NumericalAdmissionMode =
    input.admissionMode
    ?? (input.requireAsOfApplicability ? "strict" : "compatibility");
  // Strict production must not invent wall-clock cutoff.
  const assessmentTimestamp =
    input.assessmentTimestamp
    ?? (admissionMode === "strict" ? "" : new Date().toISOString());
  const rocPeriod = input.rocPeriod ?? MIF_MOMENTUM_ROC_PERIOD;
  const rsiPeriod = input.rsiPeriod ?? MIF_MOMENTUM_RSI_PERIOD;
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

  const empty = (
    status: MifMomentumStatus,
    reason: string,
    extras?: Partial<MifMomentumAssessment>,
  ): MifMomentumAssessment => {
    const id = idHash({
      providerSymbol,
      timeframe,
      status,
      reason,
      rawCount: (input.candles ?? []).length,
      tipOpen: input.candles?.[input.candles.length - 1]?.openTimeSec ?? null,
      tipRev: input.candles?.[input.candles.length - 1]
        ? tipRevisionKey(input.candles[input.candles.length - 1]!)
        : null,
      qualityId: gate.qualityInputIdentity,
      admissionMode,
      consumerAsOfSec,
      rocPeriod,
      rsiPeriod,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
    });
    return {
      contractId: MIF_MOMENTUM_CONTRACT_ID,
      contractVersion: MIF_MOMENTUM_CONTRACT_VERSION,
      scope: "phase5d6-momentum",
      assessmentId: input.assessmentId ?? `mo:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: MIF_MOMENTUM_POLICY_ID,
      policyVersion: MIF_MOMENTUM_POLICY_VERSION,
      engineId: MIF_MOMENTUM_ENGINE_ID,
      engineVersion: MIF_MOMENTUM_ENGINE_VERSION,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      status,
      direction: "UNKNOWN",
      phase: "INSUFFICIENT_EVIDENCE",
      confirmedEligible: false,
      priorRoc: null,
      strengthScore: null,
      strengthScoreDefinition:
        "mean of normalized |ROC| and RSI extremity; NOT a win probability",
      notWinProbability: true,
      indicators: [],
      conflictingIndicators: false,
      sourceTipOpenTimeSec: null,
      sourceTipCloseTimeSec: null,
      sourceCandleState: "CLOSED",
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
      consumerAsOfSec,
      qualityRef,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalMomentumInformationOnly: true,
      ...extras,
    };
  };

  if (!providerSymbol || !timeframe) return empty("BLOCKED", "identity required");
  if (admissionMode === "strict" && !input.assessmentTimestamp) {
    return empty("INSUFFICIENT_DATA", "strict admission requires explicit assessmentTimestamp cutoff");
  }
  if (!gate.present || gate.qualityStatus === "BLOCKED" || gate.qualityStatus === "MISSING") {
    return empty("BLOCKED", `quality ${gate.qualityStatus}`);
  }
  if (!isFinitePositiveIntegerPeriod(rocPeriod) || !isFinitePositiveIntegerPeriod(rsiPeriod)) {
    return empty("INSUFFICIENT_DATA", "invalid ROC/RSI period (finite positive integer required)");
  }

  // Quality must bind to the exact supplied series (reject detached VALID) — P06-F014.
  if (!qualityAssessmentSeriesMatches(input.quality, input.candles ?? [], providerSymbol, timeframe)) {
    return empty("INSUFFICIENT_DATA", "quality series mismatch — detached quality rejected");
  }

  const requiredClosedDepth = Math.max(
    MIF_MOMENTUM_MIN_CLOSED,
    rocPeriod + 2,
    rsiPeriod + 1,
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

  const series = admission.exactAdmitted.length
    ? admission.exactAdmitted
    : admission.admitted;
  const closed = series.filter((c) => c.candleState === "CLOSED");
  if (closed.length < MIF_MOMENTUM_MIN_CLOSED) {
    const withhold = admission.withholdingReasons.length
      ? `; withhold=${admission.withholdingReasons.join(",")}`
      : "";
    return empty(
      "INSUFFICIENT_DATA",
      `need >= ${MIF_MOMENTUM_MIN_CLOSED} admitted closed candles; got ${closed.length}${withhold}`,
      { consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity },
    );
  }

  const closes = closed.map((c) => c.close);
  const roc = rateOfChange(closes, rocPeriod);
  const rsi = wilderRsi(closes, rsiPeriod);
  const priorRoc = priorRateOfChange(closes, rocPeriod);

  const indicators = [
    {
      indicatorId: "ROC" as const,
      definition: `ROC=${rocPeriod}: 100*(close-close[n-${rocPeriod}])/close[n-${rocPeriod}]`,
      period: rocPeriod,
      value: roc.value,
      unit: "percent",
      warmUpComplete: roc.warmUpComplete,
    },
    {
      indicatorId: "RSI" as const,
      definition: `Wilder RSI(${rsiPeriod}) on closed closes`,
      period: rsiPeriod,
      value: rsi.value,
      unit: "index_0_100",
      warmUpComplete: rsi.warmUpComplete,
    },
  ];

  if (roc.value == null || rsi.value == null) {
    return empty("INSUFFICIENT_DATA", "indicator warm-up incomplete", {
      indicators,
      consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    });
  }

  let direction: MifMomentumDirection = "FLAT";
  if (roc.value > 0.15 && rsi.value >= 52) direction = "UP";
  else if (roc.value < -0.15 && rsi.value <= 48) direction = "DOWN";
  else if (Math.abs(roc.value) <= 0.05 && rsi.value >= 45 && rsi.value <= 55) {
    direction = "FLAT";
  } else if (roc.value > 0.15) direction = "UP";
  else if (roc.value < -0.15) direction = "DOWN";

  const rocDir = roc.value > 0.15 ? "UP" : roc.value < -0.15 ? "DOWN" : "FLAT";
  const rsiDir = rsi.value >= 55 ? "UP" : rsi.value <= 45 ? "DOWN" : "FLAT";
  const conflictingIndicators =
    (rocDir === "UP" && rsiDir === "DOWN") || (rocDir === "DOWN" && rsiDir === "UP");

  let phase: MifMomentumPhase = "STABLE";
  if (direction === "FLAT") phase = "FLAT";
  else if (priorRoc != null) {
    const accel = roc.value - priorRoc;
    if (direction === "UP") {
      if (rsi.value >= 75 && accel <= 0) phase = "EXHAUSTING";
      else if (accel < -0.05) phase = "WEAKENING";
      else if (accel > 0.05) phase = "EXPANDING";
      else phase = "STABLE";
    } else if (direction === "DOWN") {
      if (rsi.value <= 25 && accel >= 0) phase = "EXHAUSTING";
      else if (accel > 0.05) phase = "WEAKENING";
      else if (accel < -0.05) phase = "EXPANDING";
      else phase = "STABLE";
    }
  }
  if (conflictingIndicators) phase = "WEAKENING";

  const rocNorm = Math.min(1, Math.abs(roc.value) / 5);
  const rsiExt = Math.min(1, Math.abs(rsi.value - 50) / 50);
  const strengthScore = (rocNorm + rsiExt) / 2;

  // P06-F013/F009 — confirmed eligibility requires quality allow-list AND strict admission.
  const confirmedEligible =
    gate.allowsConfirmedAnchors === true
    && admission.strictConfirmedEligible === true
    && admissionMode === "strict";
  let status: MifMomentumStatus = confirmedEligible ? "VALID" : "DEGRADED";
  if (gate.qualityStatus === "WARNING" && confirmedEligible) status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (conflictingIndicators && status === "VALID") status = "WARNING";
  if (admission.withholdingReasons.length && !confirmedEligible && status === "VALID") {
    status = "DEGRADED";
  }

  const tip = closed[closed.length - 1]!;
  const tipRev = tipRevisionKey(tip);
  const id = idHash({
    contractId: MIF_MOMENTUM_CONTRACT_ID,
    contractVersion: MIF_MOMENTUM_CONTRACT_VERSION,
    providerSymbol,
    timeframe,
    rocPeriod,
    rsiPeriod,
    policyId: MIF_MOMENTUM_POLICY_ID,
    policyVersion: MIF_MOMENTUM_POLICY_VERSION,
    tipClose: tip.close,
    tipTime: tip.openTimeSec,
    tipRevisionKey: tipRev,
    tipAvail: (tip as { availableAtUtcSec?: number | null }).availableAtUtcSec ?? null,
    roc: roc.value,
    priorRoc,
    rsi: rsi.value,
    phase,
    direction,
    conflictingIndicators,
    confirmedEligible,
    admissionMode,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    consumerAsOfSec,
    qualityId: gate.qualityInputIdentity,
  });

  return {
    contractId: MIF_MOMENTUM_CONTRACT_ID,
    contractVersion: MIF_MOMENTUM_CONTRACT_VERSION,
    scope: "phase5d6-momentum",
    assessmentId: input.assessmentId ?? `mo:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: MIF_MOMENTUM_POLICY_ID,
    policyVersion: MIF_MOMENTUM_POLICY_VERSION,
    engineId: MIF_MOMENTUM_ENGINE_ID,
    engineVersion: MIF_MOMENTUM_ENGINE_VERSION,
    assessmentTimestamp,
    status,
    direction,
    phase,
    confirmedEligible,
    priorRoc,
    strengthScore,
    strengthScoreDefinition:
      "0.5*(min(1,|ROC|/5)+min(1,|RSI-50|/50)); analytical only; NOT a win probability",
    notWinProbability: true,
    indicators,
    conflictingIndicators,
    sourceTipOpenTimeSec: tip.openTimeSec,
    sourceTipCloseTimeSec: tip.closeTimeSec ?? null,
    sourceObservationRevisionKey: tipRev,
    sourceCandleState: "CLOSED",
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    consumerAsOfSec,
    withholdingReasons: admission.withholdingReasons,
    qualityRef,
    diagnosticsSummary: `direction=${direction}; phase=${phase}; roc=${roc.value.toFixed(3)}; priorRoc=${priorRoc?.toFixed(3) ?? "null"}; rsi=${rsi.value.toFixed(2)}; confirmedEligible=${confirmedEligible}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalMomentumInformationOnly: true,
  };
}
