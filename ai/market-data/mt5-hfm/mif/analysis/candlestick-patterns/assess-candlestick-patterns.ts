/**
 * Phase 8 — assessMifCandlestickPatterns (1.2.2).
 * Strict admission + positive live freshness + historical as-of scope + material identity.
 */
import { createHash } from "node:crypto";
import {
  detectCandlestickPatterns,
  paramsRecord,
  tryMeasureCandle,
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
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "../market-structure/evidence-availability.js";
import {
  admitFormingTipCandidate,
  admitNumericalObservations,
  parseConsumerAsOfSec,
  patternDependencyOpensContinuous,
  type NumericalAdmissionMode,
} from "../numerical-admission.js";
import { computeObservationRevisionKey } from "../observation-identity.js";
import {
  pressureFreshAt,
  type PressureCurrentContext,
} from "../buyer-seller-pressure/current-authority.js";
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

/** Explicit evaluation scope — historical as-of must not masquerade as live-current. */
export type MifCandlestickEvaluationScope =
  | "LIVE_CURRENT"
  | "AS_OF_HISTORICAL"
  | "UNSPECIFIED";

export interface MifCandlestickGeometryMeasurements {
  open: number;
  high: number;
  low: number;
  close: number;
  body: number;
  range: number;
  signedBody: number;
  upperWick: number;
  lowerWick: number;
  bodyToRange: number | null;
  closeLocation: number | null;
}

export interface MifCandlestickPatternRef {
  patternId: string;
  patternName: string;
  /** Shape label only — not market reversal confirmation. */
  geometryDirection: "BULLISH" | "BEARISH" | "NEUTRAL";
  interpretation: "GEOMETRY_ONLY";
  status: "CANDIDATE" | "CONFIRMED" | "INVALID";
  publicationRole: MifCandlestickPublicationRole;
  candleTimes: number[];
  /** Comparable UTC opens when available (never invent from broker open). */
  occurrenceOpenUtcSec: number | null;
  occurrenceCloseUtcSec: number | null;
  dependencyRevisionKeys: string[];
  maxDependencyAvailableAtUtcSec: number | null;
  /** True only when every dependency has known revision availability at UTC sec. */
  availabilityComplete: boolean;
  dependencyGeometries: MifCandlestickGeometryMeasurements[];
  geometry: MifCandlestickGeometryMeasurements | null;
  evidence: string[];
  /** Stable logical occurrence (pattern + tip open + deps times). */
  logicalOccurrenceIdentity: string;
  /** Material event identity (includes revisions, policy, formation, geometry). */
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
  policyParams: Record<string, number> | null;
  assessmentTimestamp: string;
  assessmentGeneratedAt: string;
  consumerAsOfSec: number | null;
  /** LIVE_CURRENT requires positive freshness; AS_OF_HISTORICAL never publishes CURRENT_* roles. */
  evaluationScope: MifCandlestickEvaluationScope;
  admissionMode: NumericalAdmissionMode;
  status: MifCandlestickPatternsStatus;
  tipPublicationRole: MifCandlestickPublicationRole;
  /** Live-current confirmed tip only — never true for as-of/historical evaluation. */
  confirmedEligible: boolean;
  currentFresh: boolean | null;
  provisional: boolean;
  detections: MifCandlestickPatternRef[];
  currentPatternIds: string[];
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
  openSchedule?: import('../numerical-admission.js').HfmDatedOpenSchedule;
  admissionMode?: NumericalAdmissionMode;
  /** Reuse Phase 7 pressure freshness authority (feed/session/series). */
  currentContext?: PressureCurrentContext;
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

function openUtcOf(c: MifCanonicalCandle): number | null {
  const v = (c as { openTimeUtc?: number | null }).openTimeUtc;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function availUtcOf(c: MifCanonicalCandle): number | null {
  // Shared revision-availability parser — supports ISO-only and numeric authority.
  return parseRevisionAvailableAtSec(c);
}

function toPatternCandles(candles: readonly MifCanonicalCandle[]): PatternCandle[] {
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

function endingGeometry(
  ending: MifCanonicalCandle,
  params: PatternRuleParams,
): MifCandlestickGeometryMeasurements | null {
  const g = tryMeasureCandle(
    {
      time: ending.openTimeSec,
      open: ending.open,
      high: ending.high,
      low: ending.low,
      close: ending.close,
      isClosed: ending.candleState === "CLOSED",
      closed: ending.candleState === "CLOSED",
    },
    params,
  );
  if (!g) return null;
  return {
    open: g.open,
    high: g.high,
    low: g.low,
    close: g.close,
    body: g.body,
    range: g.range,
    signedBody: g.signedBody,
    upperWick: g.upperWick,
    lowerWick: g.lowerWick,
    bodyToRange: g.bodyToRange,
    closeLocation: g.closeLocation,
  };
}

/**
 * HFM wrapper — reuses forex-patterns with strict admission, freshness, and truthful HFM_MT5.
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

  const limitations: string[] = [
    "Rule-based candlestick geometry reused from ai/forex-patterns",
    "GEOMETRY_ONLY — detected shape is not a confirmed market reversal or trade signal",
    "HFM_MT5 provider identity on detections",
    "No ATR normalization in core geometry (P08-F013 design)",
    "Historical geometry may remain available under MARKET_CLOSED without current qualification",
  ];
  const formingWithholdNotes: string[] = [];
  const earlyEvaluationScope: MifCandlestickEvaluationScope = input.currentContext
    ? "LIVE_CURRENT"
    : consumerAsOfSec != null && Number.isFinite(consumerAsOfSec)
      ? "AS_OF_HISTORICAL"
      : "UNSPECIFIED";

  const empty = (
    status: MifCandlestickPatternsStatus,
    reason: string,
    extras?: Partial<MifCandlestickPatternsAssessment>,
  ): MifCandlestickPatternsAssessment => {
    const rawKeys = (input.candles ?? [])
      .map((c) => tipRevisionKey(c))
      .filter((k): k is string => !!k);
    const suppliedSeriesIdentity = idHash({
      providerSymbol,
      timeframe,
      revisionKeys: rawKeys,
      rawCount: (input.candles ?? []).length,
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
      contractVersion: MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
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
      policyParams: null,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      assessmentGeneratedAt,
      consumerAsOfSec,
      evaluationScope: earlyEvaluationScope,
      admissionMode,
      status,
      tipPublicationRole: "WITHHELD",
      confirmedEligible: false,
      currentFresh: extras?.currentFresh ?? null,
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
      limitations: earlyEvaluationScope === "AS_OF_HISTORICAL"
        ? [...limitations, "AS_OF_EVALUATION_NOT_LIVE_CURRENT"]
        : limitations,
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

  const requiredClosedDepth = 3;
  const admission = admitNumericalObservations({
    openSchedule: input.openSchedule,
    candles: input.candles ?? [],
    timeframe,
    consumerAsOfSec,
    mode: admissionMode,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    requiredClosedDepth,
    requireContinuity: admissionMode === "strict",
  });

  const admittedSeries = admission.exactAdmitted.length
    ? admission.exactAdmitted
    : admission.admitted;
  const closed = admittedSeries.filter((c) => c.candleState === "CLOSED");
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
  let tipForming: MifCanonicalCandle | null = null;
  let series = admittedSeries;
  if (includeForming && consumerAsOfSec != null) {
    const tipClosedOpenUtc = openUtcOf(tipClosed) ?? tipClosed.openTimeSec;
    const rawTip = [...input.candles]
      .filter((c) => {
        if (c.candleState !== "FORMING") return false;
        const openUtc = openUtcOf(c);
        const comparableOpen = openUtc ?? c.openTimeSec;
        return comparableOpen > tipClosedOpenUtc && c.openTimeSec > tipClosed.openTimeSec;
      })
      .sort((a, b) => {
        const ao = openUtcOf(a) ?? a.openTimeSec;
        const bo = openUtcOf(b) ?? b.openTimeSec;
        return ao - bo;
      })
      .at(-1) ?? null;
    if (rawTip) {
      const formingAdmission = admitFormingTipCandidate({
        candidate: rawTip,
        tipClosed,
        admittedClosed: closed,
        allObservations: input.candles,
        providerId: MIF_PROVIDER_ID,
        providerSymbol,
        timeframe,
        consumerAsOfSec,
      });
      if (formingAdmission.ok) {
        tipForming = formingAdmission.candle;
        series = [...admittedSeries, formingAdmission.candle];
      } else {
        tipForming = null;
        formingWithholdNotes.push(`FORMING_TIP_WITHHELD:${formingAdmission.reason}`);
      }
    }
  }
  const intendedCurrent = tipForming ?? tipClosed;
  const intendedCurrentOpen = intendedCurrent.openTimeSec;
  const intendedCurrentRevision = tipRevisionKey(intendedCurrent);
  const tipAvailableAtUtcSec = availUtcOf(intendedCurrent);

  const currentFresh = input.currentContext
    ? pressureFreshAt(
      input.currentContext,
      tipClosed,
      lastConfirmedClosedRevisionKey,
      consumerAsOfSec,
    )
    : null;

  // Quality + admission gate for publishing geometry (historical or live).
  // Live-current confirmation additionally requires positive currentFresh === true.
  const qualityAllows = gate.allowsConfirmedAnchors === true
    && gate.qualityStatus !== "DEGRADED"
    && (admissionMode !== "strict" || admission.strictConfirmedEligible === true);
  const asOfHistoricalEvaluation =
    !input.currentContext && consumerAsOfSec != null && Number.isFinite(consumerAsOfSec);
  const evaluationScope: MifCandlestickEvaluationScope = input.currentContext
    ? "LIVE_CURRENT"
    : asOfHistoricalEvaluation
      ? "AS_OF_HISTORICAL"
      : "UNSPECIFIED";
  if (asOfHistoricalEvaluation) {
    limitations.push("AS_OF_EVALUATION_NOT_LIVE_CURRENT");
  }
  // Missing live freshness must never authorize current-live publication.
  const mayConfirmLiveCurrent = qualityAllows && currentFresh === true;
  // Historical/as-of geometry may publish under HISTORICAL role without a live quote.
  const mayPublishHistorical = qualityAllows
    && (asOfHistoricalEvaluation || evaluationScope === "LIVE_CURRENT" || evaluationScope === "UNSPECIFIED");

  const raw = detectCandlestickPatterns({
    provider: "HFM_MT5",
    symbol: providerSymbol,
    timeframe,
    candles: toPatternCandles(series),
    includeForming,
    params: policyTry.params,
  });

  const byEnd = new Map<number, string[]>();
  const detections: MifCandlestickPatternRef[] = [];
  const policy = paramsRecord(policyTry.params);

  for (const d of raw.detections ?? []) {
    const need = candleCountForPattern(d.patternId);
    const times = [...(d.candleTimes ?? [])].sort((a, b) => a - b);
    if (times.length < need) continue;

    // Exact dependency membership in admitted series (preserve order by open).
    const deps: MifCanonicalCandle[] = [];
    let missing = false;
    for (const t of times) {
      const hit = series.find((c) => c.openTimeSec === t);
      if (!hit) {
        missing = true;
        break;
      }
      deps.push(hit);
    }
    if (missing || deps.length < need) continue;

    // Per-pattern adjacency (not only trailing admission window).
    if (need >= 2) {
      const depsUtc = deps.map((c) => openUtcOf(c));
      const allUtc = depsUtc.every((v) => v != null);
      const opensForContinuity = allUtc
        ? depsUtc as number[]
        : admissionMode === "strict"
          ? null
          : deps.map((c) => c.openTimeSec);
      if (opensForContinuity == null) continue;
      const cont = input.openSchedule
        ? patternDependencyOpensContinuous(deps.map(c => c.openTimeSec), timeframe, {
            schedule: input.openSchedule, providerId: MIF_PROVIDER_ID, providerSymbol,
            timeDomain: "BROKER_SERVER", asOfUtcSec: consumerAsOfSec,
          })
        : patternDependencyOpensContinuous(opensForContinuity, timeframe);
      if (!cont.ok) continue;
    }

    const depKeys = deps
      .map((c) => tipRevisionKey(c))
      .filter((k): k is string => !!k);
    if (depKeys.length < need) continue;

    const ending = deps[deps.length - 1]!;
    const endTime = ending.openTimeSec;
    const endsAtIntended = endTime === intendedCurrentOpen;
    const endingIsForming = ending.candleState === "FORMING";
    const endingIsClosed = ending.candleState === "CLOSED";

    let publicationRole: MifCandlestickPublicationRole;
    let status = d.status;
    if (!qualityAllows) {
      publicationRole = "WITHHELD";
      if (status === "CONFIRMED") status = "CANDIDATE";
    } else if (endsAtIntended && endingIsForming && includeForming) {
      // Provisional current is live-only — as-of must not invent CURRENT_PROVISIONAL.
      publicationRole = mayConfirmLiveCurrent ? "CURRENT_PROVISIONAL" : "WITHHELD";
      status = "CANDIDATE";
    } else if (endsAtIntended && endingIsClosed) {
      if (mayConfirmLiveCurrent) {
        publicationRole = status === "CANDIDATE"
          ? "CURRENT_PROVISIONAL"
          : "CURRENT_CONFIRMED_CLOSED";
      } else if (mayPublishHistorical && asOfHistoricalEvaluation) {
        // Explicit as-of scope: tip geometry is historical, never live-current.
        publicationRole = "HISTORICAL";
        if (status === "CONFIRMED") status = "CONFIRMED";
      } else if (mayPublishHistorical && !input.currentContext) {
        publicationRole = "HISTORICAL";
      } else {
        // Live context present but freshness withheld — keep as historical geometry.
        publicationRole = mayPublishHistorical ? "HISTORICAL" : "WITHHELD";
        if (status === "CONFIRMED" && publicationRole === "WITHHELD") status = "CANDIDATE";
      }
    } else if (endingIsClosed) {
      // Independently applicable historical geometry (even when live current is withheld).
      publicationRole = mayPublishHistorical ? "HISTORICAL" : "WITHHELD";
    } else {
      publicationRole = "WITHHELD";
    }

    const depAvailList = deps.map(availUtcOf);
    const availabilityComplete = depAvailList.every((v) => v != null);
    const maxDepAvail = availabilityComplete
      ? Math.max(...(depAvailList as number[]))
      : null;
    // Occurrence interval: first required dependency open → ending close (when authority exists).
    const firstDep = deps[0]!;
    const firstOpenResolved = resolveComparableClose(firstDep, timeframe);
    const occurrenceOpenUtc =
      firstOpenResolved.comparableOpenUtcSec
      ?? openUtcOf(firstDep);
    const lastClose = resolveComparableClose(ending, timeframe);
    const occurrenceCloseUtc =
      lastClose.kind === "AUTHORITATIVE_CLOSE" && lastClose.comparableCloseUtcSec != null
        ? lastClose.comparableCloseUtcSec
        : lastClose.kind === "AUTHORITATIVE_CLOSE" && lastClose.closeSec != null
          ? lastClose.closeSec
          : null;
    const dependencyGeometries = deps.map((c) =>
      endingGeometry(c, policyTry.params),
    ).filter((g): g is MifCandlestickGeometryMeasurements => g != null);
    const geometry = endingGeometry(ending, policyTry.params);

    const logicalOccurrenceIdentity = idHash({
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      patternId: d.patternId,
      times,
      ruleVersion: d.ruleVersion,
    });
    const patternEventIdentity = idHash({
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      timeframe,
      patternId: d.patternId,
      times,
      depKeys,
      ruleVersion: d.ruleVersion,
      engineVersion: MIF_CANDLESTICK_PATTERNS_ENGINE_VERSION,
      contractVersion: MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
      policy,
      formation: ending.candleState,
      publicationRole,
      geometry,
      occurrenceOpenUtc,
      maxDepAvail,
      consumerAsOfSec,
    });

    detections.push({
      patternId: d.patternId,
      patternName: d.patternName,
      geometryDirection: d.direction,
      interpretation: "GEOMETRY_ONLY",
      status,
      publicationRole,
      candleTimes: times,
      occurrenceOpenUtcSec: occurrenceOpenUtc,
      occurrenceCloseUtcSec: occurrenceCloseUtc,
      dependencyRevisionKeys: depKeys,
      maxDependencyAvailableAtUtcSec: maxDepAvail,
      availabilityComplete,
      dependencyGeometries,
      geometry,
      evidence: d.evidence ?? [],
      logicalOccurrenceIdentity,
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

  // Live-current confirmation only — as-of/historical never sets confirmedEligible.
  const confirmedEligible = mayConfirmLiveCurrent
    && currentDetections.some((x) => x.publicationRole === "CURRENT_CONFIRMED_CLOSED");

  let status: MifCandlestickPatternsStatus;
  if (gate.qualityStatus === "DEGRADED") {
    status = "DEGRADED";
  } else if (!qualityAllows && admissionMode === "strict") {
    status = gate.qualityStatus === "WARNING" ? "WARNING" : "DEGRADED";
  } else if (currentPatternIds.length === 0 && historicalPatternIds.length === 0) {
    status = "NO_MATCH";
  } else if (gate.qualityStatus === "WARNING") {
    status = "WARNING";
  } else {
    status = "VALID";
  }

  // Tip role: live-current roles only when mayConfirmLiveCurrent; else HISTORICAL/WITHHELD/NO_MATCH.
  let tipPublicationRole: MifCandlestickPublicationRole = "NO_MATCH";
  const tipEndingDetections = detections.filter(
    (x) => x.candleTimes.length > 0
      && x.candleTimes[x.candleTimes.length - 1] === intendedCurrentOpen,
  );
  if (!qualityAllows) {
    tipPublicationRole = "WITHHELD";
  } else if (mayConfirmLiveCurrent) {
    if (currentDetections.some((x) => x.publicationRole === "CURRENT_PROVISIONAL")) {
      tipPublicationRole = "CURRENT_PROVISIONAL";
    } else if (currentDetections.some((x) => x.publicationRole === "CURRENT_CONFIRMED_CLOSED")) {
      tipPublicationRole = "CURRENT_CONFIRMED_CLOSED";
    } else {
      tipPublicationRole = "NO_MATCH";
    }
  } else if (tipEndingDetections.some((x) => x.publicationRole === "HISTORICAL")) {
    tipPublicationRole = "HISTORICAL";
  } else if (input.currentContext && currentFresh !== true) {
    tipPublicationRole = "WITHHELD";
  } else if (asOfHistoricalEvaluation && tipEndingDetections.length === 0) {
    tipPublicationRole = "NO_MATCH";
  } else if (asOfHistoricalEvaluation) {
    tipPublicationRole = "HISTORICAL";
  } else {
    tipPublicationRole = "WITHHELD";
  }

  const rawKeys = (input.candles ?? [])
    .map((c) => tipRevisionKey(c))
    .filter((k): k is string => !!k);
  const suppliedSeriesIdentity = idHash({
    providerSymbol,
    timeframe,
    revisionKeys: rawKeys,
    rawCount: (input.candles ?? []).length,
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
    tipRev: intendedCurrentRevision,
    closedTipRev: lastConfirmedClosedRevisionKey,
    tipAvail: tipAvailableAtUtcSec,
    currentFresh,
    currentPatternIds,
    historicalPatternIds,
    consumed: admission.consumedSeriesContentIdentity,
    lineage: admission.admissionLineageIdentity,
    params: policy,
    eventIds: detections.map((d) => d.patternEventIdentity),
  });

  const withhold = [
    ...admission.withholdingReasons,
    ...formingWithholdNotes,
    ...(qualityAllows ? [] : ["QUALITY_OR_ADMISSION_DISALLOWS_CONFIRMED"]),
    ...(currentFresh === false ? ["CURRENT_FRESHNESS_OR_REVISION_WITHHELD"] : []),
  ];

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
    policyParams: policy,
    assessmentTimestamp: assessmentTimestamp || assessmentGeneratedAt,
    assessmentGeneratedAt,
    consumerAsOfSec,
    evaluationScope,
    admissionMode,
    status,
    tipPublicationRole,
    confirmedEligible,
    currentFresh,
    provisional: tipPublicationRole === "CURRENT_PROVISIONAL",
    detections,
    currentPatternIds,
    historicalPatternIds,
    patternIds: currentPatternIds,
    sourceObservationRevisionKey: intendedCurrentRevision,
    lastConfirmedClosedRevisionKey,
    tipAvailableAtUtcSec,
    overlappingPatternIds: [...new Set(overlappingPatternIds)],
    qualityRef,
    withholdingReasons: withhold,
    limitations,
    diagnosticsSummary:
      `current=${currentPatternIds.length}; historical=${historicalPatternIds.length}; `
      + `tipRole=${tipPublicationRole}; confirmedEligible=${confirmedEligible}; `
      + `currentFresh=${currentFresh}; provider=HFM_MT5; `
      + `forming=${includeForming ? "allowed_candidate" : "excluded"}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    analyticalPatternInformationOnly: true,
    doesNotApproveAiReasoning: true,
    geometryOnlyInterpretation: true,
  };
}
