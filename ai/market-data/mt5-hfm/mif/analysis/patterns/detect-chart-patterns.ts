/**
 * Phase 5C Step 1B — assessMifChartPatterns public entry.
 * Deterministic geometric patterns only. No LLM. No execution.
 */
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import type { MifUnifiedQualityAssessment } from "../../quality/unified/types.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import {
  admitNumericalObservations,
  parseConsumerAsOfSec,
  type NumericalAdmissionMode,
} from "../numerical-admission.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import type { MifMarketStructureAssessment } from "../market-structure/types.js";
import { validateCanonicalSwingGraphForConsumer } from "../market-structure/swing-graph.js";
import { resolveComparableClose } from "../market-structure/evidence-availability.js";
import { tipRevisionKey } from "../buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { pressureFreshAt, type PressureCurrentContext } from "../buyer-seller-pressure/current-authority.js";
import type { MifMarketStructureSwingGraph } from "../market-structure/swing-graph.js";
import { buildPatternCausalAuthority } from "./authority.js";
import { resolvePatternAtr } from "./atr.js";
import {
  MIF_PAT_ADAPTER_BLOCKED,
  MIF_PAT_ATR_UNAVAILABLE,
  MIF_PAT_INSUFFICIENT_SWINGS,
  MIF_PAT_NO_CANDIDATES,
  MIF_PAT_OK,
  MIF_PAT_POLICY_INVALID,
  MIF_PAT_POLICY_UNAVAILABLE,
  MIF_PAT_QUALITY_BLOCKED,
  MIF_PAT_QUALITY_DISALLOWS_CONFIRMED,
  MIF_PAT_QUALITY_MISSING,
  MIF_PAT_DETACHED_QUALITY,
  MIF_PAT_ADMISSION_BLOCKED,
  MIF_PAT_GRAPH_INAPPLICABLE,
  MIF_PAT_STRICT_CUTOFF_REQUIRED,
  type MifChartPatternReasonCode,
} from "./codes.js";
import {
  MIF_CHART_PATTERNS_ATR_METHOD_ID,
  MIF_CHART_PATTERNS_CONTRACT_ID,
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
  MIF_CHART_PATTERNS_ENGINE_ID,
  MIF_CHART_PATTERNS_ENGINE_VERSION,
  MIF_CHART_PATTERNS_POLICY_ID,
  MIF_CHART_PATTERNS_POLICY_VERSION,
} from "./contracts.js";
import { buildPatternDiagnostics } from "./diagnostics.js";
import { confidenceComposite, evaluateBreakoutAndLifecycle } from "./lifecycle.js";
import { matchDoubleBottoms, matchDoubleTops } from "./matchers/double-top-bottom.js";
import { matchHeadAndShoulders, matchInverseHeadAndShoulders } from "./matchers/head-and-shoulders.js";
import { matchTriangles } from "./matchers/triangles.js";
import type { RawPatternCandidate } from "./matchers/types.js";
import {
  MIF_POLICY_HFM_CHART_PATTERNS,
  validateMifChartPatternPolicy,
  type MifChartPatternPolicyRegistry,
} from "./policies.js";
import {
  compareRawCandidates,
  computeChartPatternsInputIdentity,
  computeCorrelationGroupId,
  computeDetectionIdentity,
  computePatternIdentity,
} from "./stable-identity.js";
import type {
  MifChartPatternAssessment,
  MifChartPatternAssessmentStatus,
  MifChartPatternDetection,
  MifChartPatternEvaluationScope,
  MifChartPatternFinding,
  MifChartPatternPolicy,
  MifChartPatternSwingLineage,
} from "./types.js";

export interface AssessMifChartPatternsInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | { kind: "step3-unified-quality"; assessment: MifUnifiedQualityAssessment }
    | null;
  policy?: MifChartPatternPolicy | null;
  policyId?: string;
  policyVersion?: string;
  policyRegistry?: MifChartPatternPolicyRegistry | null;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
  openSchedule?: import('../numerical-admission.js').HfmDatedOpenSchedule;
  admissionMode?: NumericalAdmissionMode;
  requireAsOfApplicability?: boolean;
  /**
   * P12-F001 — production callers pass the same PressureCurrentContext used by A7/A8/A10/A11.
   * Freshness is DERIVED from it (pressureFreshAt on the closed tip). The legacy boolean
   * `currentFresh` is honoured only as a descriptive hint for pre-Phase-12 callers and can
   * never produce a causal LIVE authority.
   */
  currentContext?: (Partial<PressureCurrentContext> & { currentFresh?: boolean | null }) | null;
  requireCanonicalGraph?: boolean;
  marketStructure?: MifMarketStructureAssessment | null;
}

function resolvePolicy(input: AssessMifChartPatternsInput): {
  policy: MifChartPatternPolicy | null;
  findings: MifChartPatternFinding[];
} {
  const findings: MifChartPatternFinding[] = [];
  if (input.policy) {
    const v = validateMifChartPatternPolicy(input.policy);
    if (!v.ok) {
      findings.push({
        code: MIF_PAT_POLICY_INVALID,
        severity: "blocking",
        message: `invalid policy: ${v.errors.join("; ")}`,
      });
      return { policy: null, findings };
    }
    return { policy: input.policy, findings };
  }
  const policyId = input.policyId ?? MIF_CHART_PATTERNS_POLICY_ID;
  const policyVersion = input.policyVersion ?? MIF_CHART_PATTERNS_POLICY_VERSION;
  if (input.policyRegistry) {
    const found = input.policyRegistry.get(policyId, policyVersion);
    if (!found) {
      findings.push({
        code: MIF_PAT_POLICY_UNAVAILABLE,
        severity: "blocking",
        message: `policy ${policyId}@${policyVersion} unavailable`,
      });
      return { policy: null, findings };
    }
    return { policy: found, findings };
  }
  if (policyId === MIF_CHART_PATTERNS_POLICY_ID && policyVersion === MIF_CHART_PATTERNS_POLICY_VERSION) {
    return { policy: MIF_POLICY_HFM_CHART_PATTERNS, findings };
  }
  findings.push({
    code: MIF_PAT_POLICY_UNAVAILABLE,
    severity: "blocking",
    message: `policy ${policyId}@${policyVersion} unavailable (no registry)`,
  });
  return { policy: null, findings };
}

function buildAssessment(input: {
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policy: MifChartPatternPolicy | null;
  status: MifChartPatternAssessmentStatus;
  findings: MifChartPatternFinding[];
  qualityRef: MifChartPatternAssessment["qualityRef"];
  detections: MifChartPatternDetection[];
  diagnostics: MifChartPatternAssessment["diagnostics"];
  candles: readonly MifCanonicalCandle[];
  assessmentTimestamp: string;
  assessmentId?: string;
  evaluationScope?: MifChartPatternEvaluationScope;
  admissionMode?: NumericalAdmissionMode;
  consumerAsOfSec?: number | null;
  currentFresh?: boolean | null;
  swingLineage?: MifChartPatternSwingLineage;
  graphIdentity?: string | null;
  withholdingReasons?: string[];
  causalAuthority?: MifChartPatternAssessment["causalAuthority"];
}): MifChartPatternAssessment {
  const policyForIdentity = input.policy ?? MIF_POLICY_HFM_CHART_PATTERNS;
  const inputIdentity = computeChartPatternsInputIdentity({
    contractId: MIF_CHART_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_CHART_PATTERNS_CONTRACT_VERSION,
    engineId: MIF_CHART_PATTERNS_ENGINE_ID,
    engineVersion: MIF_CHART_PATTERNS_ENGINE_VERSION,
    policy: policyForIdentity,
    providerSymbol: input.providerSymbol,
    timeframe: input.timeframe,
    candles: input.candles,
    qualityInputIdentity: input.qualityRef.inputIdentity,
    detections: input.detections,
  });
  const warningCodes = input.findings.filter((f) => f.severity === "warning").map((f) => f.code);
  const blockingCodes = input.findings.filter((f) => f.severity === "blocking").map((f) => f.code);
  return {
    contractId: MIF_CHART_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_CHART_PATTERNS_CONTRACT_VERSION,
    scope: "step1b-chart-patterns",
    assessmentId: input.assessmentId ?? `pat:${inputIdentity.slice(0, 16)}`,
    inputIdentity,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    instrument: input.instrument,
    policyId: input.policy?.policyId ?? null,
    policyVersion: input.policy?.policyVersion ?? null,
    engineId: MIF_CHART_PATTERNS_ENGINE_ID,
    engineVersion: MIF_CHART_PATTERNS_ENGINE_VERSION,
    assessmentTimestamp: input.assessmentTimestamp,
    status: input.status,
    detections: input.detections,
    qualityRef: input.qualityRef,
    findings: input.findings,
    warningCodes,
    blockingCodes,
    diagnostics: input.diagnostics,
    diagnosticsSummary: input.diagnostics.overallStatusReason,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalPatternInformationOnly: true,
    evaluationScope: input.evaluationScope ?? "UNSPECIFIED",
    admissionMode: input.admissionMode ?? "compatibility",
    consumerAsOfSec: input.consumerAsOfSec ?? null,
    currentFresh: input.currentFresh ?? null,
    swingLineage: input.swingLineage ?? "INDEPENDENT_GEOMETRY",
    graphIdentity: input.graphIdentity ?? null,
    withholdingReasons: input.withholdingReasons ?? [],
    causalAuthority: input.causalAuthority ?? null,
    analyticalConfidenceIsNotWinProbability: true,
  };
}

function graphSwingsToStructure(swings: readonly {
  swingId: string;
  kind: "HIGH" | "LOW";
  status: string;
  price: number;
  openTimeSec: number;
  candleIndex: number;
  confirmedAtIndex: number | null;
  confirmedAtOpenTimeSec: number | null;
  evidence?: readonly string[];
  evidenceUsableTime?: number | null;
}[]): StructureSwing[] {
  return swings.map((s) => ({
    id: s.swingId,
    kind: s.kind,
    price: s.price,
    time: s.openTimeSec,
    index: s.candleIndex,
    status: s.status === "CONFIRMED" ? "CONFIRMED" : "PROVISIONAL",
    confirmedAtIndex: s.confirmedAtIndex,
    confirmedAtTime: s.confirmedAtOpenTimeSec,
    evidence: [...(s.evidence ?? ["canonical-graph"])],
    evidenceUsableTime: s.evidenceUsableTime ?? s.confirmedAtOpenTimeSec,
  }));
}

function finalizeCandidate(
  raw: RawPatternCandidate,
  policy: MifChartPatternPolicy,
  atr: number,
  candles: Parameters<typeof evaluateBreakoutAndLifecycle>[0]["candles"],
  allowConfirmed: boolean,
  qualityGateScore: number,
  revisionKeys: readonly string[],
): MifChartPatternDetection {
  const life = evaluateBreakoutAndLifecycle({
    geometryValid: raw.geometryValid,
    structureInvalidated: raw.structureInvalidated,
    policy,
    atr,
    midPrice: raw.midPrice,
    breakBoundary: raw.breakBoundary,
    breakoutDirection: raw.breakoutDirection,
    afterPivotTimeSec: raw.afterPivotTimeSec,
    geometryAvailableAtSec: raw.geometryAvailableAtSec ?? raw.afterPivotTimeSec,
    candles,
    allowConfirmed,
    patternType: raw.patternType,
    pivots: raw.pivots,
    oppositeBoundary:
      raw.breakBoundary === raw.upperBoundary ? raw.lowerBoundary
        : raw.breakBoundary === raw.lowerBoundary ? raw.upperBoundary
          : null,
  });
  const breakoutClarity = life.confirmation.met && life.lifecycle === "CONFIRMED" ? 1
    : life.lifecycle === "FORMING" ? 0.35 : 0;
  const confidenceComponents = confidenceComposite({
    geometryFit: raw.geometryFit,
    depthOrProminence: raw.depthOrProminence,
    symmetryOrTouches: raw.symmetryOrTouches,
    qualityGate: qualityGateScore,
    breakoutClarity,
  });
  const patternIdentity = computePatternIdentity({
    patternType: raw.patternType,
    pivots: raw.pivots,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    engineVersion: MIF_CHART_PATTERNS_ENGINE_VERSION,
  });
  const detectionIdentity = computeDetectionIdentity({
    patternType: raw.patternType,
    pivots: raw.pivots,
    lifecycle: life.lifecycle,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    engineVersion: MIF_CHART_PATTERNS_ENGINE_VERSION,
    confirmationCandleOpenTimeSec: life.confirmation.candleOpenTimeSec,
    patternIdentity,
    revisionKeys,
  });
  return {
    patternType: raw.patternType,
    lifecycle: life.lifecycle,
    pivots: raw.pivots,
    neckline: raw.neckline,
    upperBoundary: raw.upperBoundary,
    lowerBoundary: raw.lowerBoundary,
    measurements: {
      ...raw.measurements,
      geometryAvailableAtSec: raw.geometryAvailableAtSec ?? raw.afterPivotTimeSec,
    },
    confidenceComponents,
    confirmation: life.confirmation,
    retest: life.retest,
    invalidationCriteria:
      "Evaluated: CLOSED close through peaks/troughs/head or the opposite triangle boundary after geometry availability.",
    failureCriteria:
      `After CLOSED breakout, a CLOSED close back through the boundary within ${policy.failureWindowBars} bars.`,
    detectionIdentity,
    patternIdentity,
    geometryAvailableAtSec: raw.geometryAvailableAtSec ?? raw.afterPivotTimeSec,
    geometricHypothesisDirection: raw.breakoutDirection,
    structureInvalidated: raw.structureInvalidated || life.lifecycle === "INVALIDATED",
    analyticalConfidenceIsNotWinProbability: true,
  };
}

/**
 * Detect the seven approved geometric chart patterns on HFM_MT5 canonical candles.
 */
export function assessMifChartPatterns(input: AssessMifChartPatternsInput): MifChartPatternAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim();
  const admissionMode: NumericalAdmissionMode =
    input.admissionMode ?? (input.requireAsOfApplicability ? "strict" : "compatibility");
  const assessmentTimestamp = input.assessmentTimestamp ?? (admissionMode === "strict" ? "" : new Date().toISOString());
  const consumerAsOfSec = parseConsumerAsOfSec(assessmentTimestamp || null);
  const currentFresh = input.currentContext?.currentFresh ?? null;
  const instrument = input.instrument ?? null;
  const candles = input.candles ?? [];
  // P09-F025: do not fabricate LIVE_CURRENT when an explicit consumer cutoff excludes
  // tip / later observations. Caller currentFresh cannot override as-of historical scope.
  const seriesExtendsPastAsOf =
    consumerAsOfSec != null
    && Number.isFinite(consumerAsOfSec)
    && candles.some((c) => {
      const comparable = resolveComparableClose(c, timeframe);
      const closeUtc =
        comparable.kind === "AUTHORITATIVE_CLOSE"
          ? (comparable.comparableCloseUtcSec ?? comparable.closeSec)
          : null;
      if (closeUtc != null && closeUtc > consumerAsOfSec) return true;
      const openUtc =
        typeof (c as { openTimeUtc?: number | null }).openTimeUtc === "number"
        && Number.isFinite((c as { openTimeUtc?: number }).openTimeUtc)
          ? (c as { openTimeUtc: number }).openTimeUtc
          : null;
      // P12-F016: a UTC open is authoritative. `openTimeSec` is in the candle's own time domain
      // (broker server time in production, typically UTC+2/3) and must never be compared with a UTC
      // cutoff — doing so marked every live series as "extending past as-of" and made A9 permanently
      // AS_OF_HISTORICAL in production, so it could never join the LIVE Fibonacci evidence.
      if (openUtc != null) return openUtc > consumerAsOfSec;
      if ((c as { timebase?: string }).timebase === "BROKER_SERVER") return false;
      return typeof c.openTimeSec === "number" && c.openTimeSec > consumerAsOfSec;
    });
  // Live freshness is not historical authority. A production pressure context keeps
  // LIVE_CURRENT when the series does not extend past as-of, even if the quote is not fresh.
  // Legacy callers that supply only currentFresh keep the Phase 9 rule: LIVE_CURRENT
  // requires currentFresh true. Freshness is recorded separately.
  const liveContextPresent = !!input.currentContext && (
    input.currentContext.feedStatus !== undefined
    || input.currentContext.seriesFreshness !== undefined
    || input.currentContext.intendedRevision !== undefined
  );
  const evaluationScope: MifChartPatternEvaluationScope =
    !seriesExtendsPastAsOf && (liveContextPresent || (!!input.currentContext && currentFresh === true))
      ? "LIVE_CURRENT"
      : consumerAsOfSec != null && Number.isFinite(consumerAsOfSec)
        ? "AS_OF_HISTORICAL"
        : "UNSPECIFIED";
  const extraMeta = {
    evaluationScope,
    admissionMode,
    consumerAsOfSec,
    currentFresh: seriesExtendsPastAsOf ? false : currentFresh,
  };

  const { policy, findings: policyFindings } = resolvePolicy(input);
  if (!policy) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy: null,
      status: "BLOCKED",
      findings: policyFindings,
      qualityRef: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: policyFindings[0]?.message ?? "policy unavailable",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: MIF_CHART_PATTERNS_ATR_METHOD_ID,
        atrValue: null,
        atrPeriod: 14,
      }),
      candles,
      assessmentTimestamp: assessmentTimestamp || "STRICT_CUTOFF_REQUIRED",
      assessmentId: input.assessmentId,
      ...extraMeta,
    });
  }

  if (admissionMode === "strict" && !input.assessmentTimestamp) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings: [{
        code: MIF_PAT_STRICT_CUTOFF_REQUIRED,
        severity: "blocking",
        message: "strict admission requires explicit assessmentTimestamp cutoff",
      }],
      qualityRef: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: "strict cutoff required",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp: "STRICT_CUTOFF_REQUIRED",
      assessmentId: input.assessmentId,
      ...extraMeta,
      withholdingReasons: ["STRICT_REQUIRES_EXPLICIT_CUTOFF"],
    });
  }

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: policy.allowedQualityStatusesForConfirmed,
  });
  const qualityRef: MifChartPatternAssessment["qualityRef"] = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };
  const findings: MifChartPatternFinding[] = [...policyFindings];

  const allowConfirmed = gate.allowsConfirmedAnchors;
  const allowForming = policy.allowedQualityStatusesForForming.includes(gate.qualityStatus);

  if (!gate.present) {
    findings.push({
      code: MIF_PAT_QUALITY_MISSING,
      severity: "blocking",
      message: gate.message,
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: gate.message,
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
    });
  }

  if (gate.qualityStatus === "BLOCKED") {
    findings.push({
      code: MIF_PAT_QUALITY_BLOCKED,
      severity: "blocking",
      message: gate.message,
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "BLOCKED",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: gate.message,
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
    });
  }

  if (!allowConfirmed && !allowForming) {
    findings.push({
      code: MIF_PAT_QUALITY_DISALLOWS_CONFIRMED,
      severity: "blocking",
      message: "quality status does not allow FORMING or CONFIRMED under policy",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: findings[findings.length - 1]!.message,
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
    });
  }

  if (
    !qualityAssessmentSeriesMatches(
      input.quality,
      candles,
      providerSymbol,
      timeframe,
    )
  ) {
    findings.push({
      code: MIF_PAT_DETACHED_QUALITY,
      severity: "blocking",
      message: "quality series mismatch — detached quality rejected",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: "detached quality rejected",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
      ...extraMeta,
      withholdingReasons: ["DETACHED_QUALITY"],
    });
  }

  const admission = admitNumericalObservations({
    openSchedule: input.openSchedule,
    candles,
    timeframe,
    consumerAsOfSec,
    mode: admissionMode,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    enforceSeriesIntegrity: true,
    requireContinuity: admissionMode === "strict",
    requiredClosedDepth: Math.max(policy.atrPeriod + 2, 8),
  });
  if (admissionMode === "strict" && (admission.blocking || admission.admitted.length === 0)) {
    findings.push({
      code: MIF_PAT_ADMISSION_BLOCKED,
      severity: "blocking",
      message: admission.withholdingReasons.join(",") || "strict numerical admission withheld series",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: "admission withheld",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
      ...extraMeta,
      withholdingReasons: [...admission.withholdingReasons],
    });
  }
  const workingCandles = admission.admitted.length > 0 ? admission.admitted : candles;

  const adapted = mifCandlesToStructureCandles({
    candles: workingCandles,
    providerSymbol,
    timeframe,
    includeForming: false,
  });
  if (adapted.blocking || !adapted.ok) {
    findings.push({
      code: MIF_PAT_ADAPTER_BLOCKED,
      severity: "blocking",
      message: adapted.issues[0]?.message ?? "structure adapter blocked",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "BLOCKED",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: "adapter blocked",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
    });
  }

  const atrRes = resolvePatternAtr({
    candles: adapted.structureCandles,
    period: policy.atrPeriod,
    methodId: policy.atrMethodId,
  });
  if (atrRes.atr == null) {
    findings.push({
      code: MIF_PAT_ATR_UNAVAILABLE,
      severity: "blocking",
      message: atrRes.error ?? "ATR unavailable",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: atrRes.error ?? "ATR unavailable",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
    });
  }

  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  let swingLineage: MifChartPatternSwingLineage = "INDEPENDENT_GEOMETRY";
  let graphIdentity: string | null = null;
  let boundGraph: MifMarketStructureSwingGraph | null = null;
  let swings: StructureSwing[];
  if (input.requireCanonicalGraph) {
    const graph = input.marketStructure?.canonicalSwingGraph ?? null;
    const graphValidation = validateCanonicalSwingGraphForConsumer({
      graph,
      providerSymbol,
      timeframe,
      closedCount: adapted.closedCount,
      candles: workingCandles,
      structureParams: params,
      qualityInputIdentity: qualityRef.inputIdentity,
      requireQualityEligible: true,
      requireTrustedSemantic: true,
      consumerAsOfSec,
      requireAsOfApplicability: input.requireAsOfApplicability === true || admissionMode === "strict",
    });
    if (!graphValidation.ok) {
      findings.push({
        code: MIF_PAT_GRAPH_INAPPLICABLE,
        severity: "blocking",
        message: graphValidation.reason,
      });
      return buildAssessment({
        providerSymbol,
        timeframe,
        instrument,
        policy,
        status: "BLOCKED",
        findings,
        qualityRef,
        detections: [],
        diagnostics: buildPatternDiagnostics({
          reason: graphValidation.reason,
          confirmedSwingCount: 0,
          provisionalSwingCount: 0,
          detections: [],
          atrMethodId: policy.atrMethodId,
          atrValue: atrRes.atr,
          atrPeriod: policy.atrPeriod,
        }),
        candles: workingCandles,
        assessmentTimestamp,
        assessmentId: input.assessmentId,
        ...extraMeta,
        swingLineage: "INDEPENDENT_GEOMETRY",
        withholdingReasons: [graphValidation.reason],
      });
    }
    swingLineage = "A1_CANONICAL_GRAPH";
    graphIdentity = graphValidation.graph.graphIdentity;
    boundGraph = graphValidation.graph;
    swings = graphSwingsToStructure(graphValidation.graph.swings);
  } else {
    swings = detectSwings(
      adapted.structureCandles,
      adapted.closedCount,
      params,
      false,
    );
  }
  const confirmedSwingCount = swings.filter((s) => s.status === "CONFIRMED").length;
  const provisionalSwingCount = swings.filter((s) => s.status === "PROVISIONAL").length;

  if (confirmedSwingCount < 3) {
    findings.push({
      code: MIF_PAT_INSUFFICIENT_SWINGS,
      severity: "blocking",
      message: "insufficient confirmed swings for geometric patterns",
      evidence: { confirmedSwingCount },
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      detections: [],
      diagnostics: buildPatternDiagnostics({
        reason: "insufficient confirmed swings",
        confirmedSwingCount,
        provisionalSwingCount,
        detections: [],
        atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr,
        atrPeriod: policy.atrPeriod,
      }),
      candles: workingCandles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
      // P09-F025: graph already bound — preserve A1 lineage (do not look like unbound geometry).
      ...extraMeta,
      swingLineage,
      graphIdentity,
    });
  }

  const qualityGateScore =
    gate.qualityStatus === "VALID" ? 1 : gate.qualityStatus === "WARNING" ? 0.6 : 0.3;

  const ctx = {
    swings,
    candles: adapted.structureCandles,
    policy,
    atr: atrRes.atr,
    allowConfirmed,
    qualityGateScore,
  };

  const raw: RawPatternCandidate[] = [
    ...matchDoubleTops(ctx),
    ...matchDoubleBottoms(ctx),
    ...matchHeadAndShoulders(ctx),
    ...matchInverseHeadAndShoulders(ctx),
    ...matchTriangles(ctx),
  ];
  raw.sort(compareRawCandidates);

  const revisionKeys = workingCandles
    .map((c) => String((c as { sourceRevision?: string | null }).sourceRevision ?? c.openTimeSec));
  const detections = raw
    .slice(0, policy.maxDetections)
    .map((r) =>
      finalizeCandidate(
        r,
        policy,
        atrRes.atr!,
        adapted.structureCandles,
        allowConfirmed,
        qualityGateScore,
        revisionKeys,
      )
    );
  for (let i = 0; i < detections.length; i += 1) {
    const a = detections[i]!;
    const aIds = new Set(a.pivots.map((p) => p.swingId));
    for (let j = i + 1; j < detections.length; j += 1) {
      const b = detections[j]!;
      const shared = b.pivots.filter((p) => aIds.has(p.swingId)).map((p) => p.swingId);
      if (shared.length === 0) continue;
      const gid = computeCorrelationGroupId([...aIds, ...b.pivots.map((p) => p.swingId)]);
      a.correlationGroupId = a.correlationGroupId ?? gid;
      b.correlationGroupId = b.correlationGroupId ?? gid;
    }
  }

  // If quality forbids confirmed, force any CONFIRMED down is already handled in lifecycle.
  if (!allowConfirmed && allowForming) {
    findings.push({
      code: MIF_PAT_QUALITY_DISALLOWS_CONFIRMED,
      severity: "warning",
      message: "quality does not permit CONFIRMED — FORMING only",
    });
  }

  if (detections.length === 0) {
    findings.push({
      code: MIF_PAT_NO_CANDIDATES,
      severity: "info",
      message: "no geometric pattern candidates matched policy rules",
    });
  } else {
    findings.push({
      code: MIF_PAT_OK,
      severity: "info",
      message: `${detections.length} pattern detection(s) — analytical information only`,
    });
  }

  let status: MifChartPatternAssessmentStatus = "VALID";
  if (detections.some((d) => d.lifecycle === "FORMING") && !detections.some((d) => d.lifecycle === "CONFIRMED")) {
    status = "WARNING";
  }
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (detections.length === 0) status = "INSUFFICIENT_DATA";

  // P12-F001 — derive current freshness from the production authority (tip-bound), never from a
  // caller boolean, and publish a self-verifying causal proof with per-detection usable times.
  const closedForAuthority = workingCandles.filter((c) => c.candleState === "CLOSED");
  const closedTip = closedForAuthority[closedForAuthority.length - 1] ?? null;
  const curCtx = input.currentContext ?? null;
  const hasPressureAuthority =
    !!curCtx && (curCtx.feedStatus !== undefined || curCtx.seriesFreshness !== undefined || curCtx.intendedRevision !== undefined);
  const derivedFresh: boolean | null = !curCtx
    ? null
    : hasPressureAuthority
      ? !!closedTip && pressureFreshAt(
        {
          feedStatus: curCtx.feedStatus ?? null,
          seriesFreshness: curCtx.seriesFreshness ?? null,
          intendedRevision: curCtx.intendedRevision ?? null,
        },
        closedTip,
        tipRevisionKey(closedTip),
        consumerAsOfSec,
      )
      : (curCtx.currentFresh ?? null);
  const finalFresh = seriesExtendsPastAsOf ? false : derivedFresh;
  const finalScope: MifChartPatternEvaluationScope =
    !seriesExtendsPastAsOf && (hasPressureAuthority || (!!curCtx && finalFresh === true))
      ? "LIVE_CURRENT"
      : consumerAsOfSec != null && Number.isFinite(consumerAsOfSec)
        ? "AS_OF_HISTORICAL"
        : "UNSPECIFIED";
  const strictAuthority = admissionMode === "strict" && consumerAsOfSec != null && Number.isFinite(consumerAsOfSec);
  const authorityReasons: string[] = [];
  if (
    closedForAuthority.length !== adapted.closedCount
    || adapted.skippedInputIndexes.length > 0
    || closedForAuthority.some((c, i) => adapted.structureCandles[i]?.time !== c.openTimeSec)
  ) authorityReasons.push("STRUCTURE_SERIES_MISALIGNED");
  if (finalScope === "LIVE_CURRENT" && finalFresh !== true) authorityReasons.push("CURRENT_NOT_FRESH");
  const causal = buildPatternCausalAuthority({
    evaluation: !strictAuthority ? null : hasPressureAuthority && finalScope === "LIVE_CURRENT" ? "LIVE" : "HISTORICAL_AS_OF",
    cutoff: consumerAsOfSec,
    providerSymbol,
    timeframe,
    closedCandles: closedForAuthority,
    graph: boundGraph,
    swingLeft: params.swingLeft,
    detections,
    qualityRef,
    status,
    graphLineage: swingLineage === "A1_CANONICAL_GRAPH",
    priorReasons: authorityReasons,
  });
  for (const det of detections) det.usableUtc = causal.usableByDetection.get(det.detectionIdentity) ?? null;

  return buildAssessment({
    providerSymbol,
    timeframe,
    instrument,
    policy,
    status,
    findings,
    qualityRef,
    detections,
    diagnostics: buildPatternDiagnostics({
      reason:
        detections.length === 0
          ? "no candidates"
          : `assessed ${detections.length} detection(s); confirmedAllowed=${allowConfirmed}`,
      confirmedSwingCount,
      provisionalSwingCount,
      detections,
      atrMethodId: policy.atrMethodId,
      atrValue: atrRes.atr,
      atrPeriod: policy.atrPeriod,
    }),
    candles: workingCandles,
    assessmentTimestamp,
    assessmentId: input.assessmentId,
    ...extraMeta,
    evaluationScope: finalScope,
    currentFresh: finalFresh,
    swingLineage,
    graphIdentity,
    withholdingReasons: [...admission.withholdingReasons],
    causalAuthority: causal.authority,
  });
}

// silence unused type import if tree-shaken
export type { MifChartPatternReasonCode };
