/**
 * Phase 5 Step 5.2 — assessMifMarketRegime public entry (1.1.0).
 * Dimensional regime classification. No LLM. No execution.
 */
import { createHash } from "node:crypto";
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams, StructureSwing } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import {
  MIF_QUALITY_CONTRACT_ID,
  MIF_QUALITY_CONTRACT_VERSION,
  MIF_QUALITY_STEP1_ENGINE_ID,
  MIF_QUALITY_STEP1_ENGINE_VERSION,
  MIF_QUALITY_STEP1_POLICY_ID,
  MIF_QUALITY_STEP1_POLICY_VERSION,
} from "../../quality/contracts.js";
import { computeStep1InputIdentity } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import type { MifUnifiedQualityAssessment } from "../../quality/unified/types.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import type { MifMarketStructureAssessment } from "../market-structure/types.js";
import {
  parseRevisionAvailableAtSec,
  resolveComparableClose,
} from "../market-structure/evidence-availability.js";
import {
  graphSwingsToStructureSwings,
  validateCanonicalSwingGraphForConsumer,
} from "../market-structure/swing-graph.js";
import type { MifToStructureCandleResult } from "../adapter/mif-to-structure-candle.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { resolvePatternAtr } from "../patterns/atr.js";
import {
  applyHysteresis,
  classifyBreakout,
  classifyRange,
  classifyTrend,
  classifyVolatility,
  compositeLabel,
  resolveStructure,
} from "./classify.js";
import {
  MIF_REG_ADAPTER_BLOCKED,
  MIF_REG_ASOF_REQUIRED,
  MIF_REG_ATR_UNAVAILABLE,
  MIF_REG_CONFLICTING_EVIDENCE,
  MIF_REG_COVERAGE_LIMITATION,
  MIF_REG_GRAPH_INAPPLICABLE,
  MIF_REG_GRAPH_REQUIRED,
  MIF_REG_INSUFFICIENT_HISTORY,
  MIF_REG_OK,
  MIF_REG_POLICY_INVALID,
  MIF_REG_POLICY_UNAVAILABLE,
  MIF_REG_QUALITY_BLOCKED,
  MIF_REG_QUALITY_MISSING,
  MIF_REG_QUALITY_SERIES_MISMATCH,
  MIF_REG_REVISION_CONFLICT,
  MIF_REG_STANDALONE_STRUCTURE,
  type MifMarketRegimeReasonCode,
} from "./codes.js";
import {
  MIF_MARKET_REGIME_ATR_METHOD_ID,
  MIF_MARKET_REGIME_CONTRACT_ID,
  MIF_MARKET_REGIME_CONTRACT_VERSION,
  MIF_MARKET_REGIME_ENGINE_ID,
  MIF_MARKET_REGIME_ENGINE_VERSION,
  MIF_MARKET_REGIME_POLICY_ID,
  MIF_MARKET_REGIME_POLICY_VERSION,
} from "./contracts.js";
import { buildMarketRegimeDiagnostics } from "./diagnostics.js";
import {
  MIF_POLICY_HFM_MARKET_REGIME,
  validateMifMarketRegimePolicy,
  type MifMarketRegimePolicyRegistry,
} from "./policies.js";
import {
  computeAdmittedConsumedSeriesIdentity,
  computeMarketRegimeInputIdentity,
  computeRegimeAuthorityBindDigest,
} from "./stable-identity.js";
import type {
  MifBreakoutEvidence,
  MifMarketRegimeAssessment,
  MifMarketRegimeAssessmentStatus,
  MifMarketRegimeFinding,
  MifMarketRegimePolicy,
  MifRegimeDimensionAvailability,
  MifRegimeDirection,
  MifRegimeStructure,
  MifRegimeStructureMode,
  MifVolatilityEvidence,
} from "./types.js";

export interface AssessMifMarketRegimeInput {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  /** When supplied by the pipeline, quality must have been assessed under this same calendar authority. */
  expectedIntervalAuthority?: { authorityId: string; authorityVersion: string } | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | { kind: "step3-unified-quality"; assessment: MifUnifiedQualityAssessment }
    | null;
  policy?: MifMarketRegimePolicy | null;
  policyId?: string;
  policyVersion?: string;
  policyRegistry?: MifMarketRegimePolicyRegistry | null;
  structureParams?: Partial<StructureRuleParams>;
  /** Applicable Market Structure assessment / graph for strict production. */
  marketStructure?: MifMarketStructureAssessment | null;
  /** When true, require applicable canonical graph (strict HFM production). */
  requireCanonicalGraph?: boolean;
  /** Explicit standalone structure mode (isolated/legacy). */
  structureMode?: "STANDALONE" | "AUTO";
  /** When true (default for requireCanonicalGraph), require valid as-of. */
  requireAsOfApplicability?: boolean;
  previousStructure?: MifRegimeStructure | null;
  previousDirection?: MifRegimeDirection | null;
  sameCandidateStreak?: number;
  assessmentTimestamp?: string;
  assessmentId?: string;
}

function resolvePolicy(input: AssessMifMarketRegimeInput): {
  policy: MifMarketRegimePolicy | null;
  findings: MifMarketRegimeFinding[];
} {
  const findings: MifMarketRegimeFinding[] = [];
  if (input.policy) {
    const v = validateMifMarketRegimePolicy(input.policy);
    if (!v.ok) {
      findings.push({
        code: MIF_REG_POLICY_INVALID,
        severity: "blocking",
        message: `invalid policy: ${v.errors.join("; ")}`,
      });
      return { policy: null, findings };
    }
    return { policy: input.policy, findings };
  }
  const policyId = input.policyId ?? MIF_MARKET_REGIME_POLICY_ID;
  const policyVersion = input.policyVersion ?? MIF_MARKET_REGIME_POLICY_VERSION;
  if (input.policyRegistry) {
    const found = input.policyRegistry.get(policyId, policyVersion);
    if (!found) {
      findings.push({
        code: MIF_REG_POLICY_UNAVAILABLE,
        severity: "blocking",
        message: `policy ${policyId}@${policyVersion} unavailable`,
      });
      return { policy: null, findings };
    }
    return { policy: found, findings };
  }
  if (policyId === MIF_MARKET_REGIME_POLICY_ID && policyVersion === MIF_MARKET_REGIME_POLICY_VERSION) {
    return { policy: MIF_POLICY_HFM_MARKET_REGIME, findings };
  }
  findings.push({
    code: MIF_REG_POLICY_UNAVAILABLE,
    severity: "blocking",
    message: `policy ${policyId}@${policyVersion} unavailable (no registry)`,
  });
  return { policy: null, findings };
}

function emptyTrend() {
  return {
    higherHighs: 0,
    higherLows: 0,
    lowerHighs: 0,
    lowerLows: 0,
    displacement: null,
    displacementAtr: null,
    persistenceBars: 0,
    directionHint: "UNKNOWN" as const,
  };
}

function emptyRange() {
  return {
    high: null,
    low: null,
    width: null,
    widthAtr: null,
    containmentRatio: null,
    displacementAtr: null,
  };
}

function emptyBreakout(): MifBreakoutEvidence {
  return {
    state: "NONE",
    direction: "NEUTRAL",
    boundary: null,
    breakCandleOpenTimeSec: null,
    displacementAtr: null,
    followThroughBars: 0,
    atrAnchor: null,
    buffer: null,
    occurrenceIdentity: null,
  };
}

function emptyVol(): MifVolatilityEvidence {
  return {
    atr: null,
    atrBaseline: null,
    atrRatio: null,
    classification: "UNKNOWN",
    baselineSampleCount: 0,
    independentlyApplicable: false,
  };
}

function emptyDims(): MifRegimeDimensionAvailability {
  return {
    trend: "UNKNOWN",
    range: "UNKNOWN",
    breakout: "UNKNOWN",
    volatility: "UNKNOWN",
  };
}

function filterCandlesAsOf(
  candles: readonly MifCanonicalCandle[],
  consumerAsOfSec: number,
  timeframe: string,
  strict: boolean,
): { admitted: MifCanonicalCandle[]; excludedCount: number } {
  const admitted: MifCanonicalCandle[] = [];
  let excludedCount = 0;
  for (const c of candles) {
    if (strict) {
      const openUtc = (c as { openTimeUtc?: number | null }).openTimeUtc;
      if (typeof openUtc !== "number" || !Number.isFinite(openUtc)) {
        excludedCount++;
        continue;
      }
      const avail = parseRevisionAvailableAtSec(c);
      if (avail == null) {
        excludedCount++;
        continue;
      }
      const comparable = resolveComparableClose(c, timeframe);
      if (
        comparable.kind !== "AUTHORITATIVE_CLOSE"
        || comparable.closeSec == null
        || comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))
      ) {
        excludedCount++;
        continue;
      }
      const closeSec = comparable.comparableCloseUtcSec ?? comparable.closeSec;
      if (openUtc > consumerAsOfSec || avail > consumerAsOfSec || closeSec > consumerAsOfSec) {
        excludedCount++;
        continue;
      }
      admitted.push(c);
      continue;
    }
    const open =
      typeof (c as { openTimeUtc?: number | null }).openTimeUtc === "number"
      && Number.isFinite((c as { openTimeUtc?: number }).openTimeUtc)
        ? (c as { openTimeUtc: number }).openTimeUtc
        : c.openTimeSec;
    const avail = parseRevisionAvailableAtSec(c);
    const comparable = resolveComparableClose(c, timeframe);
    const closeSec =
      comparable.kind === "AUTHORITATIVE_CLOSE" && comparable.closeSec != null
        ? comparable.closeSec
        : null;
    if (open > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (avail != null && avail > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (closeSec != null && closeSec > consumerAsOfSec) {
      excludedCount++;
      continue;
    }
    if (
      comparable.reasonCodes.some((r) => r.includes("CONTRADICTORY"))
    ) {
      excludedCount++;
      continue;
    }
    admitted.push(c);
  }
  return { admitted, excludedCount };
}

function admittedClosedMifFromAdapter(
  asOfCandles: readonly MifCanonicalCandle[],
  adapted: MifToStructureCandleResult,
): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  const closed = adapted.structureCandles.slice(0, adapted.closedCount);
  for (const sc of closed) {
    const idx = sc.sourceInputIndex;
    if (typeof idx === "number" && Number.isInteger(idx) && idx >= 0 && idx < asOfCandles.length) {
      const src = asOfCandles[idx]!;
      if (src.candleState !== "CLOSED") continue;
      if (sc.sourceRevision != null) {
        // Prefer exact revision bind when adapter published one.
        const srcRev = (src as { sourceRevision?: string | null }).sourceRevision;
        // Adapter revision is computed onto StructureCandle; match open/OHLC membership via index.
        if (srcRev != null && srcRev !== sc.sourceRevision) continue;
      }
      out.push(src);
      continue;
    }
    // Fallback only when adapter omitted sourceInputIndex (should be rare).
    const match = asOfCandles.find(
      (c) =>
        c.candleState === "CLOSED"
        && c.openTimeSec === sc.time
        && (sc.sourceRevision == null || (c as { sourceRevision?: string | null }).sourceRevision === sc.sourceRevision),
    );
    if (match) out.push(match);
  }
  return out;
}

type RecordedQualityIdentity = {
  coverageRequirementForIdentity?: { consumerId: string; minValidCandles: number } | null;
  authorityIdForIdentity?: string | null;
  authorityVersionForIdentity?: string | null;
};

/** Reconstruct the identity context recorded by Step 1. The candle series is still recomputed. */
function recordedQualityIdentity(value: unknown) {
  const a = (value ?? {}) as RecordedQualityIdentity;
  return {
    coverageRequirement: a.coverageRequirementForIdentity ?? null,
    authorityId: a.authorityIdForIdentity ?? null,
    authorityVersion: a.authorityVersionForIdentity ?? null,
  };
}

function qualitySeriesMatches(
  quality: AssessMifMarketRegimeInput["quality"],
  candles: readonly MifCanonicalCandle[],
  providerSymbol: string,
  timeframe: string,
  expectedAuthority?: AssessMifMarketRegimeInput["expectedIntervalAuthority"],
): boolean {
  if (!quality) return false;
  const authorityBind = computeRegimeAuthorityBindDigest(candles);
  const source = quality.kind === "step1-data-integrity"
    ? quality.assessment
    : (quality.assessment as MifUnifiedQualityAssessment as { dataIntegrity?: unknown }).dataIntegrity;
  const recorded = recordedQualityIdentity(source);
  if (expectedAuthority !== undefined) {
    if (
      recorded.authorityId !== (expectedAuthority?.authorityId ?? null)
      || recorded.authorityVersion !== (expectedAuthority?.authorityVersion ?? null)
    ) return false;
  }
  if (quality.kind === "step1-data-integrity") {
    const expected = computeStep1InputIdentity({
      candles,
      providerSymbol,
      timeframe,
      engineId: MIF_QUALITY_STEP1_ENGINE_ID,
      engineVersion: MIF_QUALITY_STEP1_ENGINE_VERSION,
      policyId: quality.assessment.policyId ?? MIF_QUALITY_STEP1_POLICY_ID,
      policyVersion: quality.assessment.policyVersion ?? MIF_QUALITY_STEP1_POLICY_VERSION,
      contractId: MIF_QUALITY_CONTRACT_ID,
      contractVersion: MIF_QUALITY_CONTRACT_VERSION,
      ...recorded,
    });
    if (quality.assessment.inputIdentity !== expected) return false;
    const stored = quality.assessment.regimeAuthorityBindDigest;
    if (quality.assessment.inputIdentity && stored != null && stored !== authorityBind) {
      return false;
    }
    if (quality.assessment.inputIdentity && quality.assessment.assessmentId && stored == null) {
      return false;
    }
    return true;
  }
  // Unified quality: bind via nested dataIntegrity identity when present.
  const di = (quality.assessment as MifUnifiedQualityAssessment as {
    dataIntegrity?: {
      inputIdentity?: string;
      regimeAuthorityBindDigest?: string;
      assessmentId?: string;
    } | null;
  }).dataIntegrity;
  if (di?.inputIdentity) {
    const expected = computeStep1InputIdentity({
      candles,
      providerSymbol,
      timeframe,
      engineId: MIF_QUALITY_STEP1_ENGINE_ID,
      engineVersion: MIF_QUALITY_STEP1_ENGINE_VERSION,
      policyId: MIF_QUALITY_STEP1_POLICY_ID,
      policyVersion: MIF_QUALITY_STEP1_POLICY_VERSION,
      contractId: MIF_QUALITY_CONTRACT_ID,
      contractVersion: MIF_QUALITY_CONTRACT_VERSION,
      ...recorded,
    });
    if (di.inputIdentity !== expected) return false;
    if (di.regimeAuthorityBindDigest != null && di.regimeAuthorityBindDigest !== authorityBind) {
      return false;
    }
    if (di.assessmentId && di.regimeAuthorityBindDigest == null) return false;
    return true;
  }
  return false;
}

function structureParamsDigest(params: StructureRuleParams): string {
  return createHash("sha256")
    .update(JSON.stringify(params), "utf8")
    .digest("hex");
}

function buildAssessment(input: {
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policy: MifMarketRegimePolicy | null;
  status: MifMarketRegimeAssessmentStatus;
  findings: MifMarketRegimeFinding[];
  qualityRef: MifMarketRegimeAssessment["qualityRef"];
  direction: MifMarketRegimeAssessment["direction"];
  structure: MifMarketRegimeAssessment["structure"];
  volatility: MifMarketRegimeAssessment["volatility"];
  compositeLabel: MifMarketRegimeAssessment["compositeLabel"];
  structureMode: MifRegimeStructureMode;
  dimensionAvailability: MifRegimeDimensionAvailability;
  trendEvidence: MifMarketRegimeAssessment["trendEvidence"];
  rangeEvidence: MifMarketRegimeAssessment["rangeEvidence"];
  breakoutEvidence: MifMarketRegimeAssessment["breakoutEvidence"];
  volatilityEvidence: MifMarketRegimeAssessment["volatilityEvidence"];
  transition: MifMarketRegimeAssessment["transition"];
  diagnostics: MifMarketRegimeAssessment["diagnostics"];
  candles: readonly MifCanonicalCandle[];
  assessmentTimestamp: string;
  consumerAsOfSec: number | null;
  assessmentId?: string;
  graphIdentity: string | null;
  structureParamsDigest: string | null;
  previousStructure: string | null;
  consumedCandles?: readonly MifCanonicalCandle[];
}): MifMarketRegimeAssessment {
  const policyForIdentity = input.policy ?? MIF_POLICY_HFM_MARKET_REGIME;
  // Never label raw supplied series as admitted consumed on blocked/empty paths.
  const consumedSeriesIdentity = computeAdmittedConsumedSeriesIdentity(
    input.consumedCandles ?? [],
  );
  const inputIdentity = computeMarketRegimeInputIdentity({
    contractId: MIF_MARKET_REGIME_CONTRACT_ID,
    contractVersion: MIF_MARKET_REGIME_CONTRACT_VERSION,
    engineId: MIF_MARKET_REGIME_ENGINE_ID,
    engineVersion: MIF_MARKET_REGIME_ENGINE_VERSION,
    policy: policyForIdentity,
    providerSymbol: input.providerSymbol,
    timeframe: input.timeframe,
    candles: input.candles,
    qualityInputIdentity: input.qualityRef.inputIdentity,
    consumerAsOfSec: input.consumerAsOfSec,
    structureMode: input.structureMode,
    graphIdentity: input.graphIdentity,
    structureParamsDigest: input.structureParamsDigest,
    previousStructure: input.previousStructure,
    previousDirection: input.transition.previousDirection ?? null,
    consumedSeriesIdentity,
  });
  const warningCodes = input.findings
    .filter((f) => f.severity === "warning" || f.severity === "degraded")
    .map((f) => f.code);
  const blockingCodes = input.findings
    .filter((f) => f.severity === "blocking")
    .map((f) => f.code);
  const diagnostics = {
    ...input.diagnostics,
    consumedSeriesIdentity: input.diagnostics.consumedSeriesIdentity ?? consumedSeriesIdentity,
  };
  return {
    contractId: MIF_MARKET_REGIME_CONTRACT_ID,
    contractVersion: MIF_MARKET_REGIME_CONTRACT_VERSION,
    scope: "step2-market-regime",
    assessmentId: input.assessmentId ?? `mif-regime:${inputIdentity.slice(0, 16)}`,
    inputIdentity,
    consumedSeriesIdentity,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: input.providerSymbol,
    timeframe: input.timeframe,
    instrument: input.instrument,
    policyId: input.policy?.policyId ?? null,
    policyVersion: input.policy?.policyVersion ?? null,
    engineId: MIF_MARKET_REGIME_ENGINE_ID,
    engineVersion: MIF_MARKET_REGIME_ENGINE_VERSION,
    assessmentTimestamp: input.assessmentTimestamp,
    consumerAsOfSec: input.consumerAsOfSec,
    status: input.status,
    direction: input.direction,
    structure: input.structure,
    volatility: input.volatility,
    compositeLabel: input.compositeLabel,
    structureMode: input.structureMode,
    dimensionAvailability: input.dimensionAvailability,
    trendEvidence: input.trendEvidence,
    rangeEvidence: input.rangeEvidence,
    breakoutEvidence: input.breakoutEvidence,
    volatilityEvidence: input.volatilityEvidence,
    transition: input.transition,
    qualityRef: input.qualityRef,
    findings: input.findings,
    warningCodes,
    blockingCodes,
    diagnostics,
    diagnosticsSummary: diagnostics.overallStatusReason,
    doesNotApproveAiReasoning: true,
    analyticalRegimeInformationOnly: true,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
}

/**
 * Classify market regime dimensions from HFM_MT5 canonical candles.
 */
export function assessMifMarketRegime(input: AssessMifMarketRegimeInput): MifMarketRegimeAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim();
  const requireGraph = input.requireCanonicalGraph === true;
  const requireAsOf = input.requireAsOfApplicability ?? requireGraph;
  const explicitStandalone = input.structureMode === "STANDALONE";
  const assessmentTimestampRaw = input.assessmentTimestamp;
  const assessmentTimestamp =
    assessmentTimestampRaw != null && String(assessmentTimestampRaw).trim()
      ? assessmentTimestampRaw
      : requireAsOf
        ? ""
        : new Date().toISOString();
  const instrument = input.instrument ?? null;
  const rawCandles = input.candles ?? [];

  const { policy, findings: policyFindings } = resolvePolicy(input);
  const emptyTransition = {
    previousStructure: input.previousStructure ?? null,
    previousDirection: input.previousDirection ?? null,
    changed: false,
    hysteresisHeld: false,
    candidateStructure: null as MifRegimeStructure | null,
    reason: "not assessed",
  };

  const asOfMs = Date.parse(assessmentTimestamp);
  const consumerAsOfSec = Number.isFinite(asOfMs) ? Math.floor(asOfMs / 1000) : null;

  if (!policy) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy: null,
      status: "BLOCKED",
      findings: policyFindings,
      qualityRef: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: emptyTransition,
      diagnostics: buildMarketRegimeDiagnostics({
        reason: policyFindings[0]?.message ?? "policy unavailable",
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: MIF_MARKET_REGIME_ATR_METHOD_ID,
        atrValue: null,
        atrPeriod: 14,
        consumerAsOfSec,
      }),
      candles: rawCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  if (requireAsOf && (consumerAsOfSec == null || !Number.isFinite(consumerAsOfSec))) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings: [{
        code: MIF_REG_ASOF_REQUIRED,
        severity: "blocking",
        message: "strict production requires valid assessmentTimestamp consumer as-of",
      }],
      qualityRef: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: "as-of required" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: "as-of required",
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec: null,
      }),
      candles: rawCandles,
      assessmentTimestamp,
      consumerAsOfSec: null,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const { admitted: asOfCandles } = consumerAsOfSec != null
    ? filterCandlesAsOf(rawCandles, consumerAsOfSec, timeframe, requireAsOf)
    : { admitted: [...rawCandles], excludedCount: 0 };

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: policy.allowedQualityStatuses,
  });
  const qualityRef: MifMarketRegimeAssessment["qualityRef"] = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };
  const findings: MifMarketRegimeFinding[] = [...policyFindings];

  if (!gate.present) {
    findings.push({
      code: MIF_REG_QUALITY_MISSING,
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
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: gate.message },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: gate.message,
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  if (gate.qualityStatus === "BLOCKED") {
    findings.push({
      code: MIF_REG_QUALITY_BLOCKED,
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
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: gate.message },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: gate.message,
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  if (!policy.allowedQualityStatuses.includes(gate.qualityStatus)) {
    findings.push({
      code: MIF_REG_QUALITY_BLOCKED,
      severity: "blocking",
      message: "quality status not allowed for regime classification under policy",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: findings[findings.length - 1]!.message },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: findings[findings.length - 1]!.message,
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  // P05-F011 — quality must bind to the exact supplied series (reject detached VALID).
  if (!qualitySeriesMatches(input.quality, rawCandles, providerSymbol, timeframe, input.expectedIntervalAuthority)) {
    findings.push({
      code: MIF_REG_QUALITY_SERIES_MISMATCH,
      severity: "blocking",
      message: "quality assessment inputIdentity does not match supplied candle series",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: "quality series mismatch" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: "quality series mismatch",
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const adapted = mifCandlesToStructureCandles({
    candles: asOfCandles,
    providerSymbol,
    timeframe,
    includeForming: false,
  });
  const consumedClosedCandles = admittedClosedMifFromAdapter(asOfCandles, adapted);
  if (adapted.blocking || !adapted.ok) {
    const conflict = adapted.issues.some((i) => i.code === "CONFLICTING_CLOSED_REVISION");
    findings.push({
      code: conflict ? MIF_REG_REVISION_CONFLICT : MIF_REG_ADAPTER_BLOCKED,
      severity: "blocking",
      message: adapted.issues[0]?.message ?? "structure adapter blocked",
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: adapted.issues[0]?.message ?? "adapter blocked" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: adapted.issues[0]?.message ?? "adapter blocked",
        closedBarCount: 0,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
        coverageLimitations: adapted.issues.map((i) => i.code),
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const coverageLimitations: string[] = [];
  for (const c of adapted.structureCandles) {
    if ((c as { observationGapAfter?: boolean }).observationGapAfter) {
      coverageLimitations.push(`GAP_AFTER_${c.time}`);
    }
    if ((c as { coverageContinuityUnverifiedAfter?: boolean }).coverageContinuityUnverifiedAfter) {
      coverageLimitations.push(`COVERAGE_UNVERIFIED_AFTER_${c.time}`);
    }
  }
  if (coverageLimitations.length) {
    findings.push({
      code: MIF_REG_COVERAGE_LIMITATION,
      severity: "warning",
      message: "observation continuity limitations present",
      evidence: { count: coverageLimitations.length },
    });
  }

  const atrRes = resolvePatternAtr({
    candles: adapted.structureCandles,
    period: policy.atrPeriod,
    methodId: policy.atrMethodId,
  });
  if (atrRes.atr == null) {
    findings.push({
      code: MIF_REG_ATR_UNAVAILABLE,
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
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: emptyDims(),
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: emptyVol(),
      transition: { ...emptyTransition, reason: atrRes.error ?? "ATR unavailable" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: atrRes.error ?? "ATR unavailable",
        closedBarCount: adapted.closedCount,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: null,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
        coverageLimitations,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  if (adapted.closedCount < Math.max(policy.lookbackBars, policy.atrPeriod + 2, 10)) {
    findings.push({
      code: MIF_REG_INSUFFICIENT_HISTORY,
      severity: "blocking",
      message: "insufficient closed candle history for regime classification",
      evidence: { closedCount: adapted.closedCount },
    });
    const volEarly = classifyVolatility({
      candles: adapted.structureCandles,
      atr: atrRes.atr,
      atrPeriod: policy.atrPeriod,
      policy,
    });
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: volEarly.independentlyApplicable ? volEarly.classification : "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: {
        trend: "WITHHELD",
        range: "WITHHELD",
        breakout: "WITHHELD",
        volatility: volEarly.independentlyApplicable ? "AVAILABLE" : "WITHHELD",
      },
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence: volEarly,
      transition: { ...emptyTransition, reason: "insufficient history" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: "insufficient history",
        closedBarCount: adapted.closedCount,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr,
        atrPeriod: policy.atrPeriod,
        consumerAsOfSec,
        coverageLimitations,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: null,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  const paramsDigest = structureParamsDigest(params);
  let structureMode: MifRegimeStructureMode = "NONE";
  let graphIdentity: string | null = null;
  let swings: StructureSwing[] = [];
  let structuralBlocked = false;

  if (requireGraph && explicitStandalone) {
    findings.push({
      code: MIF_REG_GRAPH_REQUIRED,
      severity: "blocking",
      message: "strict requireCanonicalGraph cannot be bypassed by STANDALONE selection",
    });
    structuralBlocked = true;
  } else if (requireGraph) {
    const graph = input.marketStructure?.canonicalSwingGraph ?? null;
    if (!graph) {
      findings.push({
        code: MIF_REG_GRAPH_REQUIRED,
        severity: "blocking",
        message: "strict production requires applicable canonical swing graph",
      });
      structuralBlocked = true;
    } else {
      // Validate against the same MIF candle series identity used to build the graph.
      // StructureCandle fingerprints omit candleState and would false-mismatch (P05-F003).
      const validation = validateCanonicalSwingGraphForConsumer({
        graph,
        providerSymbol,
        timeframe,
        closedCount: adapted.closedCount,
        candles: asOfCandles,
        structureParams: params,
        qualityInputIdentity: gate.qualityInputIdentity,
        requireQualityEligible: true,
        requireTrustedSemantic: true,
        consumerAsOfSec,
        requireAsOfApplicability: requireAsOf,
      });
      if (!validation.ok) {
        findings.push({
          code: MIF_REG_GRAPH_INAPPLICABLE,
          severity: "blocking",
          message: `canonical graph inapplicable: ${validation.reason}`,
        });
        structuralBlocked = true;
      } else {
        structureMode = "GRAPH";
        graphIdentity = graph.graphIdentity;
        swings = graphSwingsToStructureSwings(graph.swings);
      }
    }
  } else if (explicitStandalone || !requireGraph) {
    structureMode = "STANDALONE";
    findings.push({
      code: MIF_REG_STANDALONE_STRUCTURE,
      severity: "info",
      message: "standalone detectSwings path — not graph-backed strict evidence",
    });
    swings = detectSwings(adapted.structureCandles, adapted.closedCount, params, false);
  }

  const volatilityEvidence = classifyVolatility({
    candles: adapted.structureCandles,
    atr: atrRes.atr,
    atrPeriod: policy.atrPeriod,
    policy,
  });

  if (structuralBlocked) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: volatilityEvidence.independentlyApplicable
        ? volatilityEvidence.classification
        : "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode: "NONE",
      dimensionAvailability: {
        trend: "WITHHELD",
        range: "WITHHELD",
        breakout: "WITHHELD",
        volatility: volatilityEvidence.independentlyApplicable ? "AVAILABLE" : "WITHHELD",
      },
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence,
      transition: { ...emptyTransition, reason: findings[findings.length - 1]?.message ?? "graph blocked" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: findings[findings.length - 1]?.message ?? "graph blocked",
        closedBarCount: adapted.closedCount,
        confirmedSwingCount: 0,
        atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr,
        atrPeriod: policy.atrPeriod,
        structureMode: "NONE",
        graphIdentity: null,
        consumerAsOfSec,
        coverageLimitations,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity: null,
      structureParamsDigest: paramsDigest,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const confirmedSwingCount = swings.filter((s) => s.status === "CONFIRMED").length;

  if (confirmedSwingCount < policy.minConfirmedSwings) {
    findings.push({
      code: MIF_REG_INSUFFICIENT_HISTORY,
      severity: "blocking",
      message: "insufficient confirmed swings for regime structure",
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
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: volatilityEvidence.independentlyApplicable
        ? volatilityEvidence.classification
        : "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode,
      dimensionAvailability: {
        trend: "WITHHELD",
        range: "WITHHELD",
        breakout: "WITHHELD",
        volatility: volatilityEvidence.independentlyApplicable ? "AVAILABLE" : "WITHHELD",
      },
      trendEvidence: emptyTrend(),
      rangeEvidence: emptyRange(),
      breakoutEvidence: emptyBreakout(),
      volatilityEvidence,
      transition: { ...emptyTransition, reason: "insufficient swings" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: "insufficient swings",
        closedBarCount: adapted.closedCount,
        confirmedSwingCount,
        atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr,
        atrPeriod: policy.atrPeriod,
        structureMode,
        graphIdentity,
        consumerAsOfSec,
        coverageLimitations,
      }),
      candles: asOfCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity,
      structureParamsDigest: paramsDigest,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const lookbackHasGap = adapted.structureCandles.slice(-policy.lookbackBars).some(
    (c) => (c as { observationGapAfter?: boolean }).observationGapAfter,
  );
  const gapBlocksConfirmed =
    coverageLimitations.some((c) => c.startsWith("GAP_AFTER_"))
    && lookbackHasGap;
  const gapWithholdsClassification = requireAsOf && gapBlocksConfirmed;
  if (gapWithholdsClassification) {
    findings.push({
      code: MIF_REG_COVERAGE_LIMITATION,
      severity: "blocking",
      message: "observation gap in lookback withholds confirmed regime classification",
    });
  }

  const trendEvidence = classifyTrend({
    swings,
    candles: adapted.structureCandles,
    atr: atrRes.atr,
    policy,
  });
  const rangeEvidence = classifyRange({
    candles: adapted.structureCandles,
    atr: atrRes.atr,
    policy,
    trend: trendEvidence,
  });
  let breakoutEvidence = classifyBreakout({
    candles: adapted.structureCandles,
    atr: atrRes.atr,
    atrPeriod: policy.atrPeriod,
    policy,
    range: rangeEvidence,
    providerSymbol,
    timeframe,
    consumerAsOfSec,
  });
  if (gapBlocksConfirmed && breakoutEvidence.state === "CONFIRMED") {
    breakoutEvidence = { ...breakoutEvidence, state: "POTENTIAL" };
    if (!gapWithholdsClassification) {
      findings.push({
        code: MIF_REG_COVERAGE_LIMITATION,
        severity: "warning",
        message: "breakout confirmation withheld to POTENTIAL due to observation gap",
      });
    }
  }

  if (gapWithholdsClassification) {
    return buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy,
      status: "INSUFFICIENT_DATA",
      findings,
      qualityRef,
      direction: "UNKNOWN",
      structure: "UNKNOWN",
      volatility: volatilityEvidence.independentlyApplicable
        ? volatilityEvidence.classification
        : "UNKNOWN",
      compositeLabel: "INSUFFICIENT_DATA",
      structureMode,
      dimensionAvailability: {
        trend: "WITHHELD",
        range: "WITHHELD",
        breakout: "WITHHELD",
        volatility: volatilityEvidence.independentlyApplicable ? "AVAILABLE" : "WITHHELD",
      },
      trendEvidence,
      rangeEvidence,
      breakoutEvidence,
      volatilityEvidence,
      transition: { ...emptyTransition, reason: "gap withholds classification" },
      diagnostics: buildMarketRegimeDiagnostics({
        reason: "gap withholds classification",
        closedBarCount: adapted.closedCount,
        confirmedSwingCount,
        atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr,
        atrPeriod: policy.atrPeriod,
        structureMode,
        graphIdentity,
        consumerAsOfSec,
        coverageLimitations,
      }),
      candles: asOfCandles,
      consumedCandles: consumedClosedCandles,
      assessmentTimestamp,
      consumerAsOfSec,
      assessmentId: input.assessmentId,
      graphIdentity,
      structureParamsDigest: paramsDigest,
      previousStructure: input.previousStructure ?? null,
    });
  }

  const resolved = resolveStructure({
    trend: trendEvidence,
    range: rangeEvidence,
    breakout: breakoutEvidence,
    policy,
    previousStructure: input.previousStructure,
  });

  // Stateless production: publish candidate; optional hold only when coherent.
  const hyst = applyHysteresis({
    candidate: resolved.structure,
    previous: input.previousStructure,
    persistBars: policy.structurePersistBars,
    sameCandidateStreak: input.sameCandidateStreak ?? 0,
    currentBreakoutState: breakoutEvidence.state,
    currentDirection: resolved.direction,
    previousDirection: input.previousDirection ?? null,
  });

  const structure = hyst.structure;
  const direction =
    structure === "TRENDING"
      ? resolved.direction
      : structure === "BREAKOUT"
        ? breakoutEvidence.direction
        : structure === "RANGING"
          ? "NEUTRAL"
          : resolved.direction;
  const volatility = volatilityEvidence.independentlyApplicable
    ? volatilityEvidence.classification
    : "UNKNOWN";

  if (resolved.conflicting) {
    findings.push({
      code: MIF_REG_CONFLICTING_EVIDENCE,
      severity: "warning",
      message: "conflicting trend/range evidence → UNSTABLE",
    });
  }

  findings.push({
    code: MIF_REG_OK,
    severity: "info",
    message: `regime ${structure}/${direction}/${volatility} — analytical information only`,
  });

  let status: MifMarketRegimeAssessmentStatus = "VALID";
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (structure === "UNSTABLE" || structure === "TRANSITION") status = "WARNING";
  if (structure === "UNKNOWN") status = "INSUFFICIENT_DATA";

  const label = compositeLabel({ direction, structure, volatility, status });
  const previousStructure = input.previousStructure ?? null;
  const changed = previousStructure != null && previousStructure !== structure;

  const breakoutDim: MifRegimeDimensionAvailability["breakout"] =
    breakoutEvidence.insufficientPrior ? "UNAVAILABLE" : "AVAILABLE";

  const dimensionAvailability: MifRegimeDimensionAvailability = {
    trend: trendEvidence.directionHint === "UNKNOWN" && !resolved.conflicting
      ? "WITHHELD"
      : "AVAILABLE",
    range: rangeEvidence.widthAtr != null ? "AVAILABLE" : "WITHHELD",
    breakout: breakoutDim,
    volatility: volatilityEvidence.independentlyApplicable ? "AVAILABLE" : "WITHHELD",
  };

  return buildAssessment({
    providerSymbol,
    timeframe,
    instrument,
    policy,
    status,
    findings,
    qualityRef,
    direction,
    structure,
    volatility,
    compositeLabel: label,
    structureMode,
    dimensionAvailability,
    trendEvidence,
    rangeEvidence,
    breakoutEvidence,
    volatilityEvidence,
    transition: {
      previousStructure,
      previousDirection: input.previousDirection ?? null,
      changed,
      hysteresisHeld: hyst.hysteresisHeld,
      candidateStructure: hyst.candidateStructure,
      reason: hyst.hysteresisHeld
        ? `hysteresis held previous ${previousStructure} (candidate ${resolved.structure})`
        : changed
          ? `transition ${previousStructure} → ${structure}`
          : `stable ${structure}`,
    },
    diagnostics: buildMarketRegimeDiagnostics({
      reason: `structure=${structure} direction=${direction} vol=${volatility} mode=${structureMode}`,
      closedBarCount: adapted.closedCount,
      confirmedSwingCount,
      atrMethodId: policy.atrMethodId,
      atrValue: atrRes.atr,
      atrPeriod: policy.atrPeriod,
      structureMode,
      graphIdentity,
      consumerAsOfSec,
      coverageLimitations,
    }),
    candles: asOfCandles,
    consumedCandles: consumedClosedCandles,
    assessmentTimestamp,
    consumerAsOfSec,
    assessmentId: input.assessmentId,
    graphIdentity,
    structureParamsDigest: paramsDigest,
    previousStructure,
  });
}

export type { MifMarketRegimeReasonCode };
