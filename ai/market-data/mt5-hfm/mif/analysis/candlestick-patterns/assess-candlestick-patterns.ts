/**
 * Phase 8 — assessMifCandlestickPatterns (1.1.0).
 * Strict numerical admission + current/historical separation + geometry-only interpretation.
 */
import { createHash } from "node:crypto";
import {
  detectCandlestickPatterns,
  validatePatternParams,
  type PatternCandle,
  type PatternRuleParams,
} from "../../../../../forex-patterns/index.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import {
  admitNumericalObservations,
  parseConsumerAsOfSec,
  type NumericalAdmissionMode,
} from "../numerical-admission.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
  MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
  MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
  MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
} from "./contracts.js";

export type MifCandlestickPatternsStatus =
  | "VALID"
  | "WARNING"
  | "DEGRADED"
  | "BLOCKED"
  | "INSUFFICIENT_DATA"
  | "NO_MATCH";

export type MifCandlestickPublicationRole =
  | "CURRENT_CONFIRMED_CLOSED"
  | "CURRENT_PROVISIONAL"
  | "HISTORICAL"
  | "WITHHELD"
  | "NO_MATCH";

export interface MifCandlestickPatternRef {
  patternId: string;
  patternName: string;
  /** Shape label only — not market reversal confirmation. */
  geometryDirection: "BULLISH" | "BEARISH" | "NEUTRAL";
  interpretation: "GEOMETRY_ONLY";
  status: "CANDIDATE" | "CONFIRMED" | "INVALID";
  publicationRole: MifCandlestickPublicationRole;
  candleTimes: number[];
  dependencyRevisionKeys: string[];
  evidence: string[];
  patternEventIdentity: string;
}

export interface MifCandlestickPatternsAssessment {
  contractId: typeof MIF_CANDLESTICK_PATTERNS_CONTRACT_ID;
  contractVersion: typeof MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION;
  scope: "phase08-candlestick-patterns";
  assessmentId: string;
  inputIdentity: string;
  suppliedSeriesIdentity: string;
  consumedSeriesContentIdentity: string | null;
  admissionLineageIdentity: string | null;
  providerId: typeof MIF_PROVIDER_ID;
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  engineId: string;
  engineVersion: string;
  ruleVersion: string | null;
  assessmentTimestamp: string;
  assessmentGeneratedAt: string;
  consumerAsOfSec: number | null;
  admissionMode: NumericalAdmissionMode;
  status: MifCandlestickPatternsStatus;
  tipPublicationRole: MifCandlestickPublicationRole;
  confirmedEligible: boolean;
  provisional: boolean;
  detections: MifCandlestickPatternRef[];
  /** Patterns ending at the applicable current tip only. */
  currentPatternIds: string[];
  /** Patterns ending on earlier closed observations. */
  historicalPatternIds: string[];
  /** @deprecated Prefer currentPatternIds — retained for transitional callers. */
  patternIds: string[];
  sourceObservationRevisionKey: string | null;
  lastConfirmedClosedRevisionKey: string | null;
  tipAvailableAtUtcSec: number | null;
  overlappingPatternIds: string[];
  qualityRef: {
    sourceKind: string | null;
    status: string;
    inputIdentity: string | null;
    assessmentId: string | null;
  };
  withholdingReasons: string[];
  limitations: string[];
  diagnosticsSummary: string;
  placesOrders: false;
  mutatesBroker: false;
  acceptsForExecution: false;
  analyticalPatternInformationOnly: true;
  doesNotApproveAiReasoning: true;
  geometryOnlyInterpretation: true;
}

export interface AssessMifCandlestickPatternsInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | null;
  assessmentTimestamp?: string;
  assessmentId?: string;
  requireAsOfApplicability?: boolean;
  admissionMode?: NumericalAdmissionMode;
  /** When true (default false for HFM), allow FORMING tip as CANDIDATE only. */
  includeForming?: boolean;
  params?: Partial<PatternRuleParams>;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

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

function toPatternCandles(candles: readonly MifCanonicalCandle[]): PatternCandle[] {
  // Preserve admitted order — do not re-sort (false adjacency protection).
  return candles.map((c) => ({
    time: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    isClosed: c.candleState === "CLOSED",
    closed: c.candleState === "CLOSED",
  }));
}

function candleCountForPattern(patternId: string): number {
  if (patternId === "bullish_engulfing" || patternId === "bearish_engulfing") return 2;
  if (patternId === "morning_star" || patternId === "evening_star") return 3;
  return 1;
}

/**
 * Thin HFM wrapper — reuses forex-patterns with strict admission and truthful HFM_MT5 identity.
 */
export function assessMifCandlestickPatterns(
  input: AssessMifCandlestickPatternsInput,
): MifCandlestickPatternsAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  const admissionMode: NumericalAdmissionMode =
    input.admissionMode
    ?? (input.requireAsOfApplicability ? "strict" : "compatibility");
  const assessmentGeneratedAt = new Date().toISOString();
  const assessmentTimestamp =
    input.assessmentTimestamp
    ?? (admissionMode === "strict" ? "" : assessmentGeneratedAt);
  const consumerAsOfSec = parseConsumerAsOfSec(assessmentTimestamp || null);
  const instrument = input.instrument ?? null;
  const includeForming = input.includeForming === true;

  const policyTry = validatePatternParams(input.params ?? null);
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

  const limitations = [
    "Rule-based candlestick geometry reused from ai/forex-patterns",
    "GEOMETRY_ONLY — detected shape is not a confirmed market reversal or trade signal",
    "HFM_MT5 provider identity on detections",
    "No ATR normalization in core geometry (P08-F013 design)",
  ];

  const empty = (
    status: MifCandlestickPatternsStatus,
    reason: string,
    extras?: Partial<MifCandlestickPatternsAssessment>,
  ): MifCandlestickPatternsAssessment => {
    const suppliedSeriesIdentity = idHash({
      providerSymbol,
      timeframe,
      rawCount: (input.candles ?? []).length,
      tipOpen: input.candles?.[input.candles.length - 1]?.openTimeSec ?? null,
    });
    const id = idHash({
      providerSymbol,
      timeframe,
      status,
      reason,
      admissionMode,
      consumerAsOfSec,
      qualityId: gate.qualityInputIdentity,
      suppliedSeriesIdentity,
      consumed: extras?.consumedSeriesContentIdentity ?? null,
    });
    return {
      contractId: MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
      contractVersion: MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
      scope: "phase08-candlestick-patterns",
      assessmentId: input.assessmentId ?? `csp:${id.slice(0, 16)}`,
      inputIdentity: id,
      suppliedSeriesIdentity,
      consumedSeriesContentIdentity: extras?.consumedSeriesContentIdentity ?? null,
      admissionLineageIdentity: extras?.admissionLineageIdentity ?? null,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      instrument,
      engineId: MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
      engineVersion: MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
      ruleVersion: null,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      assessmentGeneratedAt,
      consumerAsOfSec,
      admissionMode,
      status,
      tipPublicationRole: "WITHHELD",
      confirmedEligible: false,
      provisional: false,
      detections: [],
      currentPatternIds: [],
      historicalPatternIds: [],
      patternIds: [],
      sourceObservationRevisionKey: null,
      lastConfirmedClosedRevisionKey: null,
      tipAvailableAtUtcSec: null,
      overlappingPatternIds: [],
      qualityRef,
      withholdingReasons: extras?.withholdingReasons ?? [reason],
      limitations,
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalPatternInformationOnly: true,
      doesNotApproveAiReasoning: true,
      geometryOnlyInterpretation: true,
      ...extras,
    };
  };

  if (!providerSymbol || !timeframe) {
    return empty("BLOCKED", "identity required");
  }
  if (!policyTry.ok) {
    return empty("BLOCKED", policyTry.error, { withholdingReasons: [policyTry.error] });
  }
  if (admissionMode === "strict" && !input.assessmentTimestamp) {
    return empty("INSUFFICIENT_DATA", "strict admission requires explicit assessmentTimestamp cutoff", {
      withholdingReasons: ["STRICT_REQUIRES_EXPLICIT_CUTOFF"],
    });
  }
  if (!gate.present || gate.qualityStatus === "BLOCKED" || gate.qualityStatus === "MISSING") {
    return empty("BLOCKED", `quality ${gate.qualityStatus}`);
  }

  const foreign = (input.candles ?? []).find(
    (c) => c.providerSymbol && c.providerSymbol.toUpperCase() !== providerSymbol,
  );
  if (foreign) {
    return empty("BLOCKED", "symbol_mismatch_in_candles");
  }

  if (
    !qualityAssessmentSeriesMatches(
      input.quality,
      input.candles ?? [],
      providerSymbol,
      timeframe,
    )
  ) {
    return empty("INSUFFICIENT_DATA", "quality series mismatch — detached quality rejected", {
      withholdingReasons: ["DETACHED_QUALITY"],
    });
  }

  // Stars need 3 closed; engulfing 2; singles 1 — use 3 for continuity window.
  const requiredClosedDepth = 3;
  const admission = admitNumericalObservations({
    candles: input.candles ?? [],
    timeframe,
    consumerAsOfSec,
    mode: admissionMode,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    requiredClosedDepth,
    requireContinuity: admissionMode === "strict",
  });

  const series = admission.exactAdmitted.length
    ? admission.exactAdmitted
    : admission.admitted;
  const closed = series.filter((c) => c.candleState === "CLOSED");
  if (closed.length < 1) {
    return empty(
      "INSUFFICIENT_DATA",
      `need_closed_candles; withhold=${admission.withholdingReasons.join(",") || "none"}`,
      {
        consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
        admissionLineageIdentity: admission.admissionLineageIdentity,
        withholdingReasons: admission.withholdingReasons.length
          ? [...admission.withholdingReasons]
          : ["need_closed_candles"],
      },
    );
  }

  const tipClosed = closed[closed.length - 1]!;
  const lastConfirmedClosedRevisionKey = tipRevisionKey(tipClosed);
  const tipAvailableAtUtcSec =
    tipClosed.availableAtUtcSec
    ?? null;

  // Do not confirm patterns when quality disallows confirmed anchors (DEGRADED).
  const mayConfirm = gate.allowsConfirmedAnchors === true
    && gate.qualityStatus !== "DEGRADED"
    && (admissionMode !== "strict" || admission.strictConfirmedEligible === true);

  const raw = detectCandlestickPatterns({
    provider: "HFM_MT5",
    symbol: providerSymbol,
    timeframe,
    candles: toPatternCandles(series),
    includeForming,
    params: policyTry.params,
  });

  const tipOpen = tipClosed.openTimeSec;
  const byEnd = new Map<number, string[]>();
  const detections: MifCandlestickPatternRef[] = [];

  for (const d of raw.detections ?? []) {
    const need = candleCountForPattern(d.patternId);
    const times = d.candleTimes ?? [];
    if (times.length < need) continue;
    const endTime = times[times.length - 1]!;
    const deps = series.filter((c) => times.includes(c.openTimeSec));
    // Continuity: required deps must all be present in admitted series (no fabricated adjacency).
    if (deps.length < need) continue;
    const depKeys = deps
      .map((c) => tipRevisionKey(c))
      .filter((k): k is string => !!k);
    if (depKeys.length < need) continue;

    const endsAtTip = endTime === tipOpen;
    let publicationRole: MifCandlestickPublicationRole;
    let status = d.status;
    if (!mayConfirm) {
      publicationRole = "WITHHELD";
      if (status === "CONFIRMED") status = "CANDIDATE";
    } else if (status === "CANDIDATE") {
      publicationRole = endsAtTip ? "CURRENT_PROVISIONAL" : "HISTORICAL";
    } else if (endsAtTip) {
      publicationRole = "CURRENT_CONFIRMED_CLOSED";
    } else {
      publicationRole = "HISTORICAL";
    }

    const patternEventIdentity = idHash({
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      patternId: d.patternId,
      times,
      depKeys,
      ruleVersion: d.ruleVersion,
      engineVersion: MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
    });

    detections.push({
      patternId: d.patternId,
      patternName: d.patternName,
      geometryDirection: d.direction,
      interpretation: "GEOMETRY_ONLY",
      status,
      publicationRole,
      candleTimes: times,
      dependencyRevisionKeys: depKeys,
      evidence: d.evidence ?? [],
      patternEventIdentity,
    });

    const list = byEnd.get(endTime) ?? [];
    list.push(d.patternId);
    byEnd.set(endTime, list);
  }

  const currentDetections = detections.filter(
    (x) => x.publicationRole === "CURRENT_CONFIRMED_CLOSED"
      || x.publicationRole === "CURRENT_PROVISIONAL",
  );
  const historicalDetections = detections.filter((x) => x.publicationRole === "HISTORICAL");
  const currentPatternIds = currentDetections.map((x) => x.patternId);
  const historicalPatternIds = historicalDetections.map((x) => x.patternId);
  const overlappingPatternIds = [...byEnd.values()]
    .filter((ids) => ids.length > 1)
    .flat();

  const confirmedEligible = mayConfirm
    && currentDetections.some((x) => x.publicationRole === "CURRENT_CONFIRMED_CLOSED");

  let status: MifCandlestickPatternsStatus;
  if (gate.qualityStatus === "DEGRADED") {
    status = "DEGRADED";
  } else if (!mayConfirm && admissionMode === "strict") {
    status = gate.qualityStatus === "WARNING" ? "WARNING" : "DEGRADED";
  } else if (currentPatternIds.length === 0 && historicalPatternIds.length === 0) {
    status = "NO_MATCH";
  } else if (gate.qualityStatus === "WARNING") {
    status = "WARNING";
  } else {
    status = "VALID";
  }

  let tipPublicationRole: MifCandlestickPublicationRole = "NO_MATCH";
  if (!mayConfirm) tipPublicationRole = "WITHHELD";
  else if (currentDetections.some((x) => x.publicationRole === "CURRENT_PROVISIONAL")) {
    tipPublicationRole = "CURRENT_PROVISIONAL";
  } else if (currentDetections.some((x) => x.publicationRole === "CURRENT_CONFIRMED_CLOSED")) {
    tipPublicationRole = "CURRENT_CONFIRMED_CLOSED";
  } else if (historicalPatternIds.length > 0) {
    tipPublicationRole = "HISTORICAL";
  }

  const suppliedSeriesIdentity = idHash({
    providerSymbol,
    timeframe,
    rawCount: (input.candles ?? []).length,
    tipOpen: input.candles?.[input.candles.length - 1]?.openTimeSec ?? null,
  });

  const id = idHash({
    contractId: MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
    engineVersion: MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
    ruleVersion: raw.ruleVersion,
    providerSymbol,
    timeframe,
    admissionMode,
    consumerAsOfSec,
    qualityId: gate.qualityInputIdentity,
    tipRev: lastConfirmedClosedRevisionKey,
    tipAvail: tipAvailableAtUtcSec,
    currentPatternIds,
    historicalPatternIds,
    consumed: admission.consumedSeriesContentIdentity,
    lineage: admission.admissionLineageIdentity,
    params: policyTry.params,
  });

  return {
    contractId: MIF_CANDLESTICK_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
    scope: "phase08-candlestick-patterns",
    assessmentId: input.assessmentId ?? `csp:${id.slice(0, 16)}`,
    inputIdentity: id,
    suppliedSeriesIdentity,
    consumedSeriesContentIdentity: admission.consumedSeriesContentIdentity,
    admissionLineageIdentity: admission.admissionLineageIdentity,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    timeframe,
    instrument,
    engineId: MIF_CANDLESTICK_PATTERNS_ENGINE_ID,
    engineVersion: MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
    ruleVersion: raw.ruleVersion,
    assessmentTimestamp: assessmentTimestamp || assessmentGeneratedAt,
    assessmentGeneratedAt,
    consumerAsOfSec,
    admissionMode,
    status,
    tipPublicationRole,
    confirmedEligible,
    provisional: tipPublicationRole === "CURRENT_PROVISIONAL",
    detections,
    currentPatternIds,
    historicalPatternIds,
    patternIds: currentPatternIds,
    sourceObservationRevisionKey: lastConfirmedClosedRevisionKey,
    lastConfirmedClosedRevisionKey,
    tipAvailableAtUtcSec,
    overlappingPatternIds: [...new Set(overlappingPatternIds)],
    qualityRef,
    withholdingReasons: [
      ...admission.withholdingReasons,
      ...(mayConfirm ? [] : ["QUALITY_OR_ADMISSION_DISALLOWS_CONFIRMED"]),
    ],
    limitations,
    diagnosticsSummary:
      `current=${currentPatternIds.length}; historical=${historicalPatternIds.length}; `
      + `tipRole=${tipPublicationRole}; confirmedEligible=${confirmedEligible}; `
      + `provider=HFM_MT5; forming=${includeForming ? "allowed_candidate" : "excluded"}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    analyticalPatternInformationOnly: true,
    doesNotApproveAiReasoning: true,
    geometryOnlyInterpretation: true,
  };
}
