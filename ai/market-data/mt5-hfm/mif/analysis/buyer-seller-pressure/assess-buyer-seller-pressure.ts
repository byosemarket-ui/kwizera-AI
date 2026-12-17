import { pressureFreshAt, type PressureCurrentContext } from "./current-authority.js";
/**
 * Phase 05 / Phase 7 Step 7.2 — assessMifBuyerSellerPressure (HFM_MT5).
 * Deterministic candle-structure + tick-activity PROXY.
 * Strict admission + confirmed eligibility; FORMING ≠ prior CLOSED masquerade.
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
import { parseRevisionAvailableAtSec } from "../market-structure/evidence-availability.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import {
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
  MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
  MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
  MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION,
  MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
  MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
} from "./contracts.js";
import {
  computeBarPressureMetrics,
  countValidTickVolumes,
  meanTickVolume,
} from "./metrics.js";
import { tryResolveBuyerSellerPressurePolicy } from "./policies.js";
import type {
  HfmAbsorptionAssessment,
  HfmDominanceStrength,
  HfmExhaustionAssessment,
  HfmPressureAbsorptionDiagnostics,
  HfmPressureChange,
  HfmPressureDataClassification,
  HfmPressureDominantSide,
  HfmPressureEvidenceQuality,
  HfmPressurePersistence,
  HfmPressurePersistenceStats,
  HfmPressureTipPublicationRole,
  HfmPressureTrend,
  HfmPricePressureRelationship,
  HfmRecentPriceChangeProvenance,
  MifBuyerSellerPressureAssessment,
  MifBuyerSellerPressurePolicy,
  MifBuyerSellerPressureStatus,
} from "./types.js";

export interface AssessMifBuyerSellerPressureRecentPriceChange {
  value: number;
  providerId: string;
  providerSymbol: string;
  timeframe: string;
  startOpenTimeSec: number;
  endOpenTimeSec: number;
  startRevisionKey?: string | null;
  endRevisionKey?: string | null;
  method?: string;
}

export interface AssessMifBuyerSellerPressureInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  policy?: Partial<MifBuyerSellerPressurePolicy> | null;
  assessmentTimestamp?: string;
  assessmentId?: string;
  /** @deprecated Prefer recentPriceChangeProvenance — unbound numeric change. */
  recentPriceChange?: number | null;
  recentPriceChangeProvenance?: AssessMifBuyerSellerPressureRecentPriceChange | null;
  currentContext?: PressureCurrentContext;
  requireAsOfApplicability?: boolean;
  openSchedule?: import('../numerical-admission.js').HfmDatedOpenSchedule;
  admissionMode?: NumericalAdmissionMode;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

/** Canonical repository observation revision — matches A5/A6 `time` field contract. */
export function tipRevisionKey(c: MifCanonicalCandle): string | null {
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

export function pressureCurrentContext(candles: readonly MifCanonicalCandle[], seriesFreshness: string | null,
  feedStatus: string | null): PressureCurrentContext {
  // Intended current revision is the latest CLOSED tip (confirmed path), not a FORMING sibling.
  const intended =
    [...candles].reverse().find((c) => c.candleState === "CLOSED")
    ?? candles.at(-1)
    ?? null;
  return { feedStatus, seriesFreshness, intendedRevision: intended ? tipRevisionKey(intended) : null };
}

function sideFromImbalance(
  imb: number,
  domMin: number,
): "BUY" | "SELL" | "BALANCED" {
  if (imb >= domMin) return "BUY";
  if (imb <= -domMin) return "SELL";
  return "BALANCED";
}

function materialSeriesFingerprint(candles: readonly MifCanonicalCandle[]): string {
  return idHash({
    bars: candles.map((c) => ({
      o: c.openTimeSec,
      oh: c.open,
      h: c.high,
      l: c.low,
      c: c.close,
      tv: c.tickVolume ?? null,
      st: c.candleState,
      av: c.availableAtUtcSec ?? null,
      rev: tipRevisionKey(c),
    })),
  });
}

/**
 * Dedicated buyer/seller pressure assessment from HFM_MT5 canonical candles.
 */
export function assessMifBuyerSellerPressure(
  input: AssessMifBuyerSellerPressureInput,
): MifBuyerSellerPressureAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const admissionMode: NumericalAdmissionMode =
    input.admissionMode
    ?? (input.requireAsOfApplicability ? "strict" : "compatibility");
  const assessmentTimestamp =
    input.assessmentTimestamp
    ?? (admissionMode === "strict" ? "" : new Date().toISOString());
  const consumerAsOfSec = parseConsumerAsOfSec(assessmentTimestamp || null);
  const instrument = input.instrument ?? null;

  const policyTry = tryResolveBuyerSellerPressurePolicy(input.policy);
  const defaultsTry = tryResolveBuyerSellerPressurePolicy(null);
  const policy = policyTry.ok
    ? policyTry.policy
    : defaultsTry.ok
      ? defaultsTry.policy
      : null;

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
    atrPeriod: policy?.atrPeriod ?? 14,
    persistenceBars: policy?.persistenceBars ?? 5,
    imbalanceDominanceMin: policy?.imbalanceDominanceMin ?? 0.15,
    imbalanceStrongMin: policy?.imbalanceStrongMin ?? 0.35,
    sustainedAgreeMin: policy?.sustainedAgreeMin ?? 3,
  };

  const baseLimitations = [
    "INFERRED_FROM_CANDLE_STRUCTURE — not true aggressor-side volume",
    "tickVolume is unsigned activity — not buy/sell volume delta",
    "no Level-2 depth / order book on HFM MT5 path",
    "pressure scores are NOT win probability or event probability",
    "does not alone confirm or invalidate Phase 04 lifecycle states",
  ];

  const empty = (
    status: MifBuyerSellerPressureStatus,
    reason: string,
    missing: string[] = [],
    extras?: Partial<MifBuyerSellerPressureAssessment>,
  ): MifBuyerSellerPressureAssessment => {
    const id = idHash({
      providerSymbol,
      timeframe,
      status,
      reason,
      admissionMode,
      consumerAsOfSec,
      qualityId: gate.qualityInputIdentity,
      rawCount: (input.candles ?? []).length,
      tipOpen: input.candles?.[input.candles.length - 1]?.openTimeSec ?? null,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
    });
    return {
      contractId: MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
      contractVersion: MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
      scope: "phase05-buyer-seller-pressure",
      assessmentId: input.assessmentId ?? `bsp:${id.slice(0, 16)}`,
      inputIdentity: id,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      policyId: policy?.policyId || MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
      policyVersion: policy?.policyVersion || MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
      engineId: MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
      engineVersion: MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
      modelVersion: MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      observationStartSec: null,
      observationEndSec: null,
      status,
      provisional: false,
      confirmedEligible: false,
      tipPublicationRole: "WITHHELD",
      formingTipMetrics: null,
      lastConfirmedClosedMetrics: null,
      admissionMode,
      consumerAsOfSec,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
      admissionLineageIdentity: extras?.admissionLineageIdentity ?? null,
      sourceObservationRevisionKey: null,
      lastConfirmedClosedRevisionKey: null,
      formingObservationRevisionKey: null,
      tipAvailableAtUtcSec: null,
      observationOpenUtcSec: null,
      measurablePressure: false,
      withholdingReasons: extras?.withholdingReasons ?? [reason],
      persistenceStats: null,
      absorptionDiagnostics: null,
      recentPriceChangeProvenance: null,
      dataClassification: "INSUFFICIENT_DATA",
      scoreClassification: "INSUFFICIENT_DATA",
      tickActivityClassification: "UNAVAILABLE",
      aggressorSideAvailable: false,
      orderBookAvailable: false,
      buyingPressureScore: null,
      sellingPressureScore: null,
      pressureImbalance: null,
      dominantSide: "INSUFFICIENT_EVIDENCE",
      dominanceStrength: "UNAVAILABLE",
      pressureTrend: "UNAVAILABLE",
      pressureChange: "UNAVAILABLE",
      persistence: "UNAVAILABLE",
      absorptionAssessment: "UNAVAILABLE",
      exhaustionAssessment: "INSUFFICIENT_EVIDENCE",
      pricePressureRelationship: "INSUFFICIENT_DATA",
      evidenceQuality: "INSUFFICIENT_DATA",
      tipMetrics: null,
      persistenceWindow: [],
      supportingEvidence: [],
      contradictingEvidence: [],
      missingInputs: missing,
      limitations: baseLimitations,
      qualityRef,
      calculationParameters: calcParams,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isWinProbability: false,
      isEventProbability: false,
      isCalibratedProbability: false,
      doesNotClaimInstitutionalOrderFlow: true,
      doesNotClaimTrueAggressorVolume: true,
      analyticalPressureInformationOnly: true,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      ...extras,
    };
  };

  if (!providerSymbol || !timeframe) {
    return empty("BLOCKED", "identity required", ["providerSymbol", "timeframe"]);
  }
  if (!policyTry.ok || !policy) {
    return empty("BLOCKED", `invalid_policy:${policyTry.ok ? "missing" : policyTry.error}`, [
      "policy",
    ]);
  }
  if (admissionMode === "strict" && !input.assessmentTimestamp) {
    return empty(
      "INSUFFICIENT_DATA",
      "strict admission requires explicit assessmentTimestamp cutoff",
      ["assessmentTimestamp"],
    );
  }
  if (!gate.present || gate.qualityStatus === "BLOCKED" || gate.qualityStatus === "MISSING") {
    return empty("BLOCKED", `quality ${gate.qualityStatus}`, ["quality"]);
  }

  const foreign = (input.candles ?? []).find(
    (c) => c.providerSymbol && c.providerSymbol.toUpperCase() !== providerSymbol,
  );
  if (foreign) {
    return empty("BLOCKED", "symbol_mismatch_in_candles", ["providerSymbol"]);
  }

  if (
    !qualityAssessmentSeriesMatches(
      input.quality,
      input.candles ?? [],
      providerSymbol,
      timeframe,
    )
  ) {
    return empty("INSUFFICIENT_DATA", "quality series mismatch — detached quality rejected", [
      "quality",
    ]);
  }

  // Mandatory published dimensions: tip ATR warm-up + full persistence window.
  const requiredClosedDepth = Math.max(
    policy.minClosedCandles,
    policy.persistenceBars,
    policy.atrPeriod + 1,
  );
  const admission = admitNumericalObservations({
    openSchedule: input.openSchedule,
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
  if (closed.length < requiredClosedDepth) {
    const withhold = admission.withholdingReasons.length
      ? `; withhold=${admission.withholdingReasons.join(",")}`
      : "";
    return empty(
      "INSUFFICIENT_DATA",
      `need_min_closed=${requiredClosedDepth}_have=${closed.length}${withhold}`,
      ["closedCandles"],
      {
        consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
        admissionLineageIdentity: admission.admissionLineageIdentity,
        withholdingReasons: admission.withholdingReasons.length
          ? [...admission.withholdingReasons]
          : [`need_min_closed=${requiredClosedDepth}`],
      },
    );
  }

  // Last admitted applicable tip may be FORMING descriptive; confirmed path uses CLOSED series.
  // Do not promote raw last-input outside cutoff / admission.
  const rawLast = input.candles[input.candles.length - 1];
  const admittedForming = [...series].reverse().find((c) => c.candleState === "FORMING") ?? null;
  const formingCandidate = admittedForming;
  const tipIsForming = formingCandidate != null;
  const tipIsUnknown =
    !tipIsForming
    && rawLast != null
    && rawLast.candleState !== "CLOSED"
    && rawLast.candleState !== "FORMING"
    && series.some((c) => c.openTimeSec === rawLast.openTimeSec);

  let formingTipMetrics = null as ReturnType<typeof computeBarPressureMetrics>;
  let formingObservationRevisionKey: string | null = null;
  if (tipIsForming && formingCandidate) {
    // Descriptive FORMING metrics from the forming bar itself (not prior CLOSED).
    const formingSeries = [...closed, formingCandidate];
    formingTipMetrics = computeBarPressureMetrics({
      candles: formingSeries,
      index: formingSeries.length - 1,
      atrPeriod: policy.atrPeriod,
    });
    formingObservationRevisionKey = tipRevisionKey(formingCandidate);
  }

  const tipIndex = closed.length - 1;
  const tipMetrics = computeBarPressureMetrics({
    candles: closed,
    index: tipIndex,
    atrPeriod: policy.atrPeriod,
  });
  if (!tipMetrics) {
    return empty(
      "INSUFFICIENT_DATA",
      "tip_metrics_unavailable_or_invalid_ohlc",
      ["tipCandle"],
      {
        consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
        admissionLineageIdentity: admission.admissionLineageIdentity,
        withholdingReasons: ["invalid_or_unmeasurable_tip_geometry"],
      },
    );
  }

  const currentObservationWithheld = admission.withholdingReasons.includes(
    "CURRENT_OBSERVATION_WITHHELD",
  );
  const tipPublicationRole: HfmPressureTipPublicationRole = tipIsForming
    ? "HISTORICAL_CLOSED_CONTEXT"
    : tipIsUnknown || currentObservationWithheld
      ? "WITHHELD"
      : "CURRENT_CONFIRMED_CLOSED";

  // Published tipMetrics track the score observation. FORMING scores never reuse CLOSED tipMetrics.
  const publishedTipMetrics =
    tipIsForming && formingTipMetrics ? formingTipMetrics : tipMetrics;
  // Confirmed/historical CLOSED path always uses last CLOSED tip for persistence/absorption.
  const scoreSourceMetrics = tipMetrics;

  const windowStart = Math.max(0, closed.length - policy.persistenceBars);
  const persistenceWindow = [];
  for (let i = windowStart; i < closed.length; i++) {
    const m = computeBarPressureMetrics({
      candles: closed,
      index: i,
      atrPeriod: policy.atrPeriod,
    });
    if (m) persistenceWindow.push(m);
  }

  const buy = scoreSourceMetrics.buyingPressureScore;
  const sell = scoreSourceMetrics.sellingPressureScore;
  const imb = scoreSourceMetrics.pressureImbalance;
  const zeroRangeOnly = scoreSourceMetrics.geometryClass === "ZERO_RANGE";
  const measurablePressure = scoreSourceMetrics.measurablePressure === true;

  // Zero-range: legacy 50/50 sentinel may exist on metrics, but is NOT measurable BALANCED.
  const tipSide = !measurablePressure
    ? "BALANCED"
    : sideFromImbalance(imb, policy.imbalanceDominanceMin);
  let dominantSide: HfmPressureDominantSide = "INSUFFICIENT_EVIDENCE";
  let dominanceStrength: HfmDominanceStrength = "UNAVAILABLE";

  if (!measurablePressure || zeroRangeOnly) {
    dominantSide = "INSUFFICIENT_EVIDENCE";
    dominanceStrength = "UNAVAILABLE";
  } else if (tipSide === "BALANCED") {
    dominantSide = "BALANCED";
    dominanceStrength = "NONE";
  } else if (tipSide === "BUY") {
    dominantSide = "BUYERS_DOMINANT";
    dominanceStrength =
      Math.abs(imb) >= policy.imbalanceStrongMin ? "STRONG" : "WEAK";
  } else {
    dominantSide = "SELLERS_DOMINANT";
    dominanceStrength =
      Math.abs(imb) >= policy.imbalanceStrongMin ? "STRONG" : "WEAK";
  }

  const agree = persistenceWindow.filter((b) => {
    if (!b.measurablePressure) return false;
    const s = sideFromImbalance(b.pressureImbalance, policy.imbalanceDominanceMin);
    return measurablePressure && tipSide !== "BALANCED" && s === tipSide;
  }).length;
  const disagree = persistenceWindow.filter((b) => {
    if (!b.measurablePressure) return false;
    const s = sideFromImbalance(b.pressureImbalance, policy.imbalanceDominanceMin);
    return measurablePressure && tipSide !== "BALANCED" && s !== tipSide && s !== "BALANCED";
  }).length;
  const balancedOrUnknown = persistenceWindow.length - agree - disagree;

  const persistenceStats: HfmPressurePersistenceStats = {
    windowSize: policy.persistenceBars,
    admittedSampleCount: persistenceWindow.length,
    validDirectionalSampleCount: agree + disagree,
    agreeingCount: agree,
    opposingCount: disagree,
    balancedOrUnknownCount: balancedOrUnknown,
  };

  let persistence: HfmPressurePersistence = "INSUFFICIENT_HISTORY";
  if (persistenceWindow.length < policy.persistenceBars) {
    persistence = "INSUFFICIENT_HISTORY";
  } else if (!measurablePressure || tipSide === "BALANCED") {
    persistence = "UNAVAILABLE";
  } else if (agree >= policy.sustainedAgreeMin) {
    persistence = "SUSTAINED";
  } else {
    persistence = "TEMPORARY_SPIKE";
  }

  if (measurablePressure && disagree >= 2 && agree >= 2) {
    dominantSide = "MIXED";
    dominanceStrength = "WEAK";
  }

  const earlier =
    persistenceWindow.length >= 3
      ? persistenceWindow[0]!.pressureImbalance
      : null;
  const mid =
    persistenceWindow.length >= 3
      ? persistenceWindow[Math.floor(persistenceWindow.length / 2)]!.pressureImbalance
      : null;

  let pressureTrend: HfmPressureTrend = "UNAVAILABLE";
  let pressureChange: HfmPressureChange = "UNAVAILABLE";
  if (earlier != null && mid != null) {
    const dMid = mid - earlier;
    if (Math.abs(imb - earlier) < 0.05) {
      pressureTrend = "STABLE";
      pressureChange = "STABLE";
    } else if (
      Math.sign(earlier) !== 0
      && Math.sign(imb) !== 0
      && Math.sign(earlier) !== Math.sign(imb)
    ) {
      pressureTrend = "REVERSING";
      pressureChange = "RAPID_SHIFT";
    } else if (Math.abs(imb) > Math.abs(earlier) + 0.05) {
      pressureTrend = "STRENGTHENING";
      pressureChange = imb > earlier ? "INCREASING_BUYER" : "INCREASING_SELLER";
    } else if (Math.abs(imb) < Math.abs(earlier) - 0.05) {
      pressureTrend = "WEAKENING";
      pressureChange = "DECREASING_IMBALANCE";
    } else {
      pressureTrend = "STABLE";
      pressureChange = Math.abs(dMid) > 0.2 ? "RAPID_SHIFT" : "STABLE";
    }
  }

  let exhaustionAssessment: HfmExhaustionAssessment = "NO_CLEAR_EXHAUSTION";
  if (earlier == null) {
    exhaustionAssessment = "INSUFFICIENT_EVIDENCE";
  } else if (dominantSide === "BUYERS_DOMINANT" && pressureTrend === "STRENGTHENING") {
    exhaustionAssessment = "BUYING_PRESSURE_STRENGTHENING";
  } else if (dominantSide === "BUYERS_DOMINANT" && pressureTrend === "WEAKENING") {
    exhaustionAssessment =
      Math.abs(imb) < policy.imbalanceDominanceMin + 0.05
        ? "POSSIBLE_BUYER_EXHAUSTION"
        : "BUYING_PRESSURE_WEAKENING";
  } else if (dominantSide === "SELLERS_DOMINANT" && pressureTrend === "STRENGTHENING") {
    exhaustionAssessment = "SELLING_PRESSURE_STRENGTHENING";
  } else if (dominantSide === "SELLERS_DOMINANT" && pressureTrend === "WEAKENING") {
    exhaustionAssessment =
      Math.abs(imb) < policy.imbalanceDominanceMin + 0.05
        ? "POSSIBLE_SELLER_EXHAUSTION"
        : "SELLING_PRESSURE_WEAKENING";
  }

  // Absorption — tip-inclusive baseline; require full configured persistence-window coverage.
  const requiredTickSamples = policy.persistenceBars;
  const validTickSampleCount = countValidTickVolumes(persistenceWindow);
  const meanTick = meanTickVolume(persistenceWindow);
  const tipTick = scoreSourceMetrics.tickVolume;
  let tickActivityClassification: HfmPressureDataClassification = "UNAVAILABLE";
  let absorptionAssessment: HfmAbsorptionAssessment = "UNAVAILABLE";
  let tickActivityRatio: number | null = null;
  const bodyAtrAvailable =
    scoreSourceMetrics.bodyAtr != null && Number.isFinite(scoreSourceMetrics.bodyAtr);
  const tickSumFinite =
    meanTick != null
    && Number.isFinite(meanTick)
    && tipTick != null
    && Number.isFinite(tipTick)
    && tipTick >= 0;
  const ratioFinite =
    tickSumFinite && meanTick! > 0
      ? Number.isFinite(tipTick! / meanTick!)
      : false;
  const dependencySufficient =
    measurablePressure
    && validTickSampleCount >= requiredTickSamples
    && persistenceWindow.length >= requiredTickSamples
    && tipTick != null
    && meanTick != null
    && meanTick > 0
    && bodyAtrAvailable
    && ratioFinite;

  if (!dependencySufficient) {
    absorptionAssessment = "INSUFFICIENT_EVIDENCE";
    if (tipTick != null && validTickSampleCount > 0) {
      tickActivityClassification = "INFERRED_FROM_TICK_ACTIVITY";
    }
  } else {
    tickActivityClassification = "INFERRED_FROM_TICK_ACTIVITY";
    tickActivityRatio = tipTick! / meanTick!;
    const bodyAtr = scoreSourceMetrics.bodyAtr!;
    if (
      bodyAtr < policy.absorptionMaxBodyAtr
      && tickActivityRatio >= policy.absorptionMinTickRatio
    ) {
      absorptionAssessment = "POSSIBLE_ABSORPTION";
    } else {
      absorptionAssessment = "NO_ABSORPTION_SIGNAL";
    }
  }

  const absorptionDiagnostics: HfmPressureAbsorptionDiagnostics = {
    baselineSemantics: "TIP_INCLUSIVE_PERSISTENCE_WINDOW_MEAN",
    validTickSampleCount,
    requiredTickSampleCount: requiredTickSamples,
    tipTickVolume: tipTick,
    baselineMean: meanTick,
    tickActivityRatio,
    bodyAtrAvailable,
    dependencySufficient,
  };

  // Price vs pressure with provenance
  let priceProvenance: HfmRecentPriceChangeProvenance | null = null;
  let priceChange: number | null = null;
  const ext = input.recentPriceChangeProvenance;
  if (ext) {
    const start = closed.find(c => c.openTimeSec === ext.startOpenTimeSec && tipRevisionKey(c) === ext.startRevisionKey);
    const end = closed.find(c => c.openTimeSec === ext.endOpenTimeSec && tipRevisionKey(c) === ext.endRevisionKey);
    const delta = start && end ? end.close - start.close : NaN;
    // Absolute price units. Permit only floating-point roundoff in the two endpoints.
    const tolerance = 4 * Number.EPSILON * Math.max(1, Math.abs(start?.close ?? 0), Math.abs(end?.close ?? 0));
    if (start && end && admissionMode === "strict"
      && start.openTimeSec < end.openTimeSec
      && ext.providerId === MIF_PROVIDER_ID && ext.providerSymbol === providerSymbol && ext.timeframe === timeframe
      && ext.method === "admitted_close_to_close"
      && Number.isFinite(ext.value) && Number.isFinite(delta) && Math.abs(ext.value - delta) <= tolerance) {
      priceChange = delta;
      priceProvenance = { ...ext, startRevisionKey: tipRevisionKey(start), endRevisionKey: tipRevisionKey(end),
        source: "EXTERNAL_BOUND", method: "admitted_close_to_close", consumerAsOfSec, value: delta };
    } else {
      priceProvenance = {
        source: "UNAVAILABLE",
        value: null,
        method: "external_price_change_rejected_unbound_or_mismatch",
      };
    }
  } else if (
    input.recentPriceChange != null
    && Number.isFinite(input.recentPriceChange)
    && admissionMode === "compatibility"
  ) {
    // Legacy unbound numeric — descriptive only; never strict confirmed evidence.
    priceChange = input.recentPriceChange;
    priceProvenance = {
      source: "UNAVAILABLE",
      value: input.recentPriceChange,
      method: "legacy_unbound_recentPriceChange_descriptive_only",
    };
  } else if (closed.length >= 2) {
    const a = closed[closed.length - 2]!;
    const b = closed[closed.length - 1]!;
    priceChange = b.close - a.close;
    priceProvenance = {
      source: "ADMITTED_CLOSE_TO_CLOSE",
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      startOpenTimeSec: a.openTimeSec,
      endOpenTimeSec: b.openTimeSec,
      startRevisionKey: tipRevisionKey(a),
      endRevisionKey: tipRevisionKey(b),
      consumerAsOfSec,
      method: "admitted_close_to_close",
      value: priceChange,
    };
  } else {
    priceProvenance = { source: "UNAVAILABLE", value: null };
  }

  let pricePressureRelationship: HfmPricePressureRelationship = "INSUFFICIENT_DATA";
  if (priceChange != null && Number.isFinite(priceChange)) {
    const priceUp = priceChange > 0;
    const priceDown = priceChange < 0;
    const buyers = dominantSide === "BUYERS_DOMINANT";
    const sellers = dominantSide === "SELLERS_DOMINANT";
    const smallBody =
      scoreSourceMetrics.bodyAtr != null
      && scoreSourceMetrics.bodyAtr < policy.absorptionMaxBodyAtr;
    // Close-to-close progress is independent of body size.
    const smallCloseMove = Math.abs(priceChange) < 1e-9;
    if (
      absorptionAssessment === "POSSIBLE_ABSORPTION"
      && smallBody
      && !smallCloseMove
    ) {
      // Gap/progress can exist with small body — do not equate body with progress.
      pricePressureRelationship = "MIXED_EVIDENCE";
    } else if (
      absorptionAssessment === "POSSIBLE_ABSORPTION"
      || (smallBody && smallCloseMove && Math.abs(imb) >= policy.imbalanceDominanceMin)
    ) {
      pricePressureRelationship = "PRESSURE_WITHOUT_PRICE_PROGRESS";
    } else if ((priceUp && buyers) || (priceDown && sellers)) {
      pricePressureRelationship = "PRICE_PRESSURE_ALIGNED";
    } else if ((priceUp && sellers) || (priceDown && buyers)) {
      pricePressureRelationship = "PRICE_PRESSURE_DIVERGENCE";
    } else if (dominantSide === "BALANCED" || dominantSide === "MIXED") {
      pricePressureRelationship = "MIXED_EVIDENCE";
    } else if (smallCloseMove) {
      pricePressureRelationship = "PRICE_MOVEMENT_UNCONFIRMED";
    } else {
      pricePressureRelationship = "MIXED_EVIDENCE";
    }
  }

  const supportingEvidence: string[] = [];
  const contradictingEvidence: string[] = [];
  supportingEvidence.push(
    `tip_close_location=${scoreSourceMetrics.closeLocation?.toFixed(3) ?? "null"}`,
    `tip_imbalance=${imb.toFixed(3)}`,
    `persistence=${persistence}`,
    `geometry=${scoreSourceMetrics.geometryClass}`,
    `tipPublicationRole=${tipPublicationRole}`,
  );
  if (zeroRangeOnly) {
    supportingEvidence.push("zero_range_no_measurable_pressure");
  }
  if (absorptionAssessment === "POSSIBLE_ABSORPTION") {
    supportingEvidence.push("elevated_tick_activity_with_limited_body_progress");
  }
  if (disagree >= 1) {
    contradictingEvidence.push(`opposing_bars_in_window=${disagree}`);
  }
  if (pricePressureRelationship === "PRICE_PRESSURE_DIVERGENCE") {
    contradictingEvidence.push("price_direction_conflicts_with_pressure_side");
  }

  let evidenceQuality: HfmPressureEvidenceQuality = "MODERATE";
  if (persistence === "SUSTAINED" && dominanceStrength === "STRONG") {
    evidenceQuality = "HIGH";
  } else if (
    persistence === "TEMPORARY_SPIKE"
    || dominantSide === "MIXED"
    || tipIsForming
  ) {
    evidenceQuality = "LOW";
  }

  // Confirmed eligibility — never launder DEGRADED→VALID; never promote zero-range/sentinel.
  const closedTipRevisionKey = tipRevisionKey(closed[closed.length - 1]!);
  const currentClosedApplicable =
    !tipIsForming
    && !tipIsUnknown
    && !currentObservationWithheld
    && tipPublicationRole === "CURRENT_CONFIRMED_CLOSED"
    && scoreSourceMetrics.candleState === "CLOSED"
    && measurablePressure
    && scoreSourceMetrics.geometryClass === "VALID_MEASURABLE"
    && closedTipRevisionKey != null;

  const currentFresh = input.currentContext ? pressureFreshAt(input.currentContext, closed[closed.length - 1]!, closedTipRevisionKey, consumerAsOfSec) : null;
  const confirmedEligible =
    gate.allowsConfirmedAnchors === true
    && admission.strictConfirmedEligible === true
    && admissionMode === "strict"
    && currentFresh !== false
    && currentClosedApplicable
    && gate.qualityStatus !== "DEGRADED";

  let status: MifBuyerSellerPressureStatus;
  if (tipIsForming) {
    status = "PROVISIONAL";
  } else if (tipIsUnknown) {
    status = "INSUFFICIENT_DATA";
  } else if (gate.qualityStatus === "DEGRADED") {
    status = "DEGRADED";
  } else if (!confirmedEligible && admissionMode === "strict") {
    status = gate.qualityStatus === "WARNING" ? "WARNING" : "DEGRADED";
  } else if (gate.qualityStatus === "WARNING") {
    status = "WARNING";
  } else if (confirmedEligible || admissionMode === "compatibility") {
    // Compatibility retains descriptive VALID/WARNING for fixture callers without strict.
    status = gate.qualityStatus === "WARNING" ? "WARNING" : "VALID";
    if (admissionMode === "compatibility" && !gate.allowsConfirmedAnchors) {
      status = gate.qualityStatus === "DEGRADED" ? "DEGRADED" : status;
    }
  } else {
    status = "DEGRADED";
  }

  // Final guard: DEGRADED quality never VALID.
  if (gate.qualityStatus === "DEGRADED" && status === "VALID") {
    status = "DEGRADED";
  }

  const missingInputs: string[] = [];
  if (tickActivityClassification === "UNAVAILABLE" || tipTick == null) {
    missingInputs.push("tickVolume");
  }
  missingInputs.push("aggressorSide", "orderBookDepth");

  const closedTip = closed[closed.length - 1]!;
  const lastConfirmedClosedRevisionKey = closedTipRevisionKey;
  // Published score observation identity: FORMING tip when descriptive FORMING scores publish.
  const sourceObservationRevisionKey =
    tipIsForming && formingTipMetrics
      ? formingObservationRevisionKey
      : lastConfirmedClosedRevisionKey;
  const tipAvailableAtUtcSec =
    tipIsForming && formingCandidate
      ? (formingCandidate.availableAtUtcSec
        ?? parseRevisionAvailableAtSec(formingCandidate)
        ?? null)
      : (closedTip.availableAtUtcSec
        ?? parseRevisionAvailableAtSec(closedTip)
        ?? null);
  const publishedCandle = formingTipMetrics && formingCandidate ? formingCandidate : closedTip;
  const materialFp = materialSeriesFingerprint(closed);

  const id = idHash({
    contractId: MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
    contractVersion: MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
    providerSymbol,
    timeframe,
    tip: tipIsForming && formingTipMetrics
      ? formingTipMetrics.openTimeSec
      : tipMetrics.openTimeSec,
    tipRev: sourceObservationRevisionKey,
    closedTipRev: lastConfirmedClosedRevisionKey,
    formingTipRev: formingObservationRevisionKey,
    tipAvail: tipAvailableAtUtcSec,
    buy: tipIsForming && formingTipMetrics ? formingTipMetrics.buyingPressureScore : buy,
    sell: tipIsForming && formingTipMetrics ? formingTipMetrics.sellingPressureScore : sell,
    imb: tipIsForming && formingTipMetrics ? formingTipMetrics.pressureImbalance : imb,
    measurablePressure: tipIsForming && formingTipMetrics
      ? formingTipMetrics.measurablePressure
      : measurablePressure,
    model: MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    atrPeriod: policy.atrPeriod,
    minClosedCandles: policy.minClosedCandles,
    persistenceBars: policy.persistenceBars,
    imbalanceDominanceMin: policy.imbalanceDominanceMin,
    imbalanceStrongMin: policy.imbalanceStrongMin,
    sustainedAgreeMin: policy.sustainedAgreeMin,
    absorptionMaxBodyAtr: policy.absorptionMaxBodyAtr,
    absorptionMinTickRatio: policy.absorptionMinTickRatio,
    confirmedEligible,
    admissionMode,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    consumerAsOfSec,
    qualityId: gate.qualityInputIdentity,
    qualityStatus: gate.qualityStatus,
    allowsConfirmedAnchors: gate.allowsConfirmedAnchors,
    materialFp,
    persistence,
    absorptionAssessment,
    absorptionSamples: absorptionDiagnostics.validTickSampleCount,
    priceRel: pricePressureRelationship,
    priceProv: priceProvenance?.source ?? null,
    priceVal: priceProvenance?.value ?? null,
    priceStartRev: priceProvenance?.startRevisionKey ?? null,
    priceEndRev: priceProvenance?.endRevisionKey ?? null,
    tipPublicationRole,
    formingOpen: formingTipMetrics?.openTimeSec ?? null,
  });

  const withholdingReasons = [
    ...admission.withholdingReasons,
    ...(currentFresh === false ? ["CURRENT_FRESHNESS_OR_REVISION_WITHHELD"] : []),
    ...(confirmedEligible ? [] : ["confirmed_eligibility_withheld"]),
    ...(tipIsForming ? ["forming_tip_not_confirmed"] : []),
    ...(tipIsUnknown ? ["unknown_tip_withheld"] : []),
  ];

  return {
    contractId: MIF_BUYER_SELLER_PRESSURE_CONTRACT_ID,
    contractVersion: MIF_BUYER_SELLER_PRESSURE_CONTRACT_VERSION,
    scope: "phase05-buyer-seller-pressure",
    assessmentId: input.assessmentId ?? `bsp:${id.slice(0, 16)}`,
    inputIdentity: id,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    policyId: policy.policyId || MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
    policyVersion: policy.policyVersion || MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
    engineId: MIF_BUYER_SELLER_PRESSURE_ENGINE_ID,
    engineVersion: MIF_BUYER_SELLER_PRESSURE_ENGINE_VERSION,
    modelVersion: MIF_BUYER_SELLER_PRESSURE_MODEL_VERSION,
    assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
    observationStartSec: persistenceWindow[0]?.openTimeSec ?? tipMetrics.openTimeSec,
    observationEndSec: publishedTipMetrics.openTimeSec,
    status,
    provisional: tipIsForming,
    confirmedEligible,
    tipPublicationRole: tipIsForming
      ? (formingTipMetrics ? "CURRENT_FORMING_DESCRIPTIVE" : "HISTORICAL_CLOSED_CONTEXT")
      : tipPublicationRole,
    formingTipMetrics,
    lastConfirmedClosedMetrics: tipMetrics,
    admissionMode,
    consumerAsOfSec,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    sourceObservationRevisionKey,
    lastConfirmedClosedRevisionKey,
    formingObservationRevisionKey,
    tipAvailableAtUtcSec,
    currentFresh,
    observationOpenUtcSec: (publishedCandle as MifCanonicalCandle & { openTimeUtc?: number }).openTimeUtc ?? null,
    measurablePressure: tipIsForming && formingTipMetrics
      ? formingTipMetrics.measurablePressure === true
      : measurablePressure,
    withholdingReasons,
    persistenceStats,
    absorptionDiagnostics,
    recentPriceChangeProvenance: priceProvenance,
    dataClassification: "PROXY_ESTIMATE",
    scoreClassification: "INFERRED_FROM_CANDLE_STRUCTURE",
    tickActivityClassification,
    aggressorSideAvailable: false,
    orderBookAvailable: false,
    buyingPressureScore: tipIsForming && formingTipMetrics
      ? formingTipMetrics.buyingPressureScore
      : buy,
    sellingPressureScore: tipIsForming && formingTipMetrics
      ? formingTipMetrics.sellingPressureScore
      : sell,
    pressureImbalance: tipIsForming && formingTipMetrics
      ? formingTipMetrics.pressureImbalance
      : imb,
    dominantSide: tipIsForming
      ? (() => {
        // Descriptive dominance from FORMING bar when measurable; never confirmed.
        if (!formingTipMetrics) return dominantSide;
        if (formingTipMetrics.geometryClass === "ZERO_RANGE") return "BALANCED";
        const fs = sideFromImbalance(
          formingTipMetrics.pressureImbalance,
          policy.imbalanceDominanceMin,
        );
        if (fs === "BUY") return "BUYERS_DOMINANT";
        if (fs === "SELL") return "SELLERS_DOMINANT";
        return "BALANCED";
      })()
      : dominantSide,
    dominanceStrength: tipIsForming ? "NONE" : dominanceStrength,
    pressureTrend: tipIsForming ? "UNAVAILABLE" : pressureTrend,
    pressureChange: tipIsForming ? "UNAVAILABLE" : pressureChange,
    persistence: tipIsForming ? "UNAVAILABLE" : persistence,
    absorptionAssessment: tipIsForming ? "INSUFFICIENT_EVIDENCE" : absorptionAssessment,
    exhaustionAssessment: tipIsForming ? "INSUFFICIENT_EVIDENCE" : exhaustionAssessment,
    pricePressureRelationship: tipIsForming ? "INSUFFICIENT_DATA" : pricePressureRelationship,
    evidenceQuality: tipIsForming ? "LOW" : evidenceQuality,
    tipMetrics: publishedTipMetrics,
    persistenceWindow,
    supportingEvidence,
    contradictingEvidence,
    missingInputs,
    limitations: [
      ...baseLimitations,
      ...(zeroRangeOnly ? ["ZERO_RANGE_NO_MEASURABLE_PRESSURE"] : []),
      ...(confirmedEligible ? [] : ["CONFIRMED_ELIGIBILITY_WITHHELD"]),
      ...(tipIsForming
        ? [
          "FORMING_DESCRIPTIVE_ONLY",
          "lastConfirmedClosedMetrics_are_historical_context_not_forming_bar",
        ]
        : []),
    ],
    qualityRef,
    calculationParameters: calcParams,
    diagnosticsSummary: tipIsForming
      ? `provisional_forming_descriptive;historical_closed=${dominantSide};forming_role=CURRENT_FORMING_DESCRIPTIVE`
      : `dominant=${dominantSide};strength=${dominanceStrength};persist=${persistence};confirmed=${confirmedEligible}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    isWinProbability: false,
    isEventProbability: false,
    isCalibratedProbability: false,
    doesNotClaimInstitutionalOrderFlow: true,
    doesNotClaimTrueAggressorVolume: true,
    analyticalPressureInformationOnly: true,
    doesNotConfirmOrInvalidateLifecycleAlone: true,
  };
}
