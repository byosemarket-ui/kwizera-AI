import {economicDecision,attachEconomicDecision} from "../analysis/external-market-intelligence/economic-decision.js";
import { awaitObservedSecond, loadFibCatalog, resolvePointInTimeFibCatalog } from "../analysis/fibonacci/catalog.js";
import { pressureCurrentContext } from "../analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { getHfmQuoteService } from "../../quote-service.js";
/**
 * Phase 5D.5 — HFM_MT5 → canonical → MIF assessments → OD orchestrator.
 * Pure series path + live fetch wrapper. Read-only / analytical only.
 */
import { createHash, randomUUID } from "node:crypto";
import { evaluateMifHttpAnalyticalGate } from "../../engine4/enforce/mif-http-gate.js";
import { historicalBarsAsEvidence } from "../../engine4/enforce/mif-http-bar-evidence-adapter.js";
import type { HfmHistoricalBar } from "../../historical-engine.js";
import { adaptHfmHistoricalBars } from "../adapters/historical-adapter.js";
import { MIF_PROVIDER_ID } from "../canonical/types.js";
import type { MifCanonicalCandle } from "../canonical/candle.js";
import { assessMifFibonacci } from "../analysis/fibonacci/assess-fibonacci.js";
import { assessMifHarmonicPatterns } from "../analysis/harmonics/assess-harmonic-patterns.js";
import { narrowHarmonicApplicability, projectHarmonicEvidenceForConsumer } from "../analysis/harmonics/consumer-applicability.js";
import { buildDtiCandleBodyBinding } from "../analysis/deep-technical-intelligence/pressure-independence.js";
import { projectTypedUnifiedEvidence } from "../analysis/unified/typed-unified-evidence.js";
import { assessMifLiquidityReference } from "../analysis/liquidity-reference/assess-liquidity-reference.js";
import { assessMifMarketStructure } from "../analysis/market-structure/assess-market-structure.js";
import {
  authoritativeComparableCloseSec,
  resolveComparableClose,
} from "../analysis/market-structure/evidence-availability.js";
import { assessMifMomentum } from "../analysis/momentum/assess-momentum.js";
import { assessMifPriceDisplacement } from "../analysis/price-displacement/assess-price-displacement.js";
import { assessMifBuyerSellerPressure } from "../analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { assessMifCandlestickPatterns } from "../analysis/candlestick-patterns/assess-candlestick-patterns.js";
import { assessMifDeepTechnicalIntelligence } from "../analysis/deep-technical-intelligence/assess-deep-technical-intelligence.js";
import { deepTechnicalMarketContext } from "../analysis/deep-technical-intelligence/market-freshness.js";
import { buildDtiSourceObservationAuthority } from "../analysis/deep-technical-intelligence/decision-time.js";
import { harmonicApplicability, sourceObservationDigest } from "../analysis/deep-technical-intelligence/source-applicability.js";
import { assessMifMultiTimeframeRelationships } from "../analysis/mtf-relationships/assess-mtf-relationships.js";
import type { MifMtfTimeframeSources } from "../analysis/mtf-relationships/types.js";
import { assessMifChartPatterns } from "../analysis/patterns/detect-chart-patterns.js";
import { admitNumericalObservations, parseConsumerAsOfSec } from "../analysis/numerical-admission.js";
import { assessMifMarketRegime } from "../analysis/regime/assess-market-regime.js";
import { assessMifSupportResistance } from "../analysis/support-resistance/assess-support-resistance.js";
import { assessMifUnifiedChartAnalysis } from "../analysis/unified/assess-unified-chart-analysis.js";
import { assessMifDataIntegrity } from "../quality/assess-data-integrity.js";
import { createHfmCatalogSessionAuthority } from "../quality/hfm-session-authority.js";
import type { MifExpectedIntervalAuthority } from "../quality/types.js";
import { runMifOpportunityDetection } from "../opportunity-detection/run-opportunity-detection.js";
import type { MifOpportunityDetectionContext } from "../opportunity-detection/types.js";
import { getDefaultMifStrategyIntelligenceRegistry } from "../strategy-intelligence/registry.js";
import { buildStrategyEvidenceSummaryFromContext } from "../opportunity-detection/evidence-summary.js";
import {
  applyEvidenceQualityToCandidates,
  assessMifEvidenceQuality,
} from "./evidence-quality.js";
import {
  MIF_PRODUCTION_CANDLE_LIMIT,
  MIF_PRODUCTION_DEFAULT_TIMEFRAMES,
  MIF_PRODUCTION_INTEGRATION_CONTRACT_ID,
  MIF_PRODUCTION_INTEGRATION_CONTRACT_VERSION,
  MIF_PRODUCTION_INTEGRATION_ENGINE_ID,
  MIF_PRODUCTION_INTEGRATION_ENGINE_VERSION,
  MIF_PRODUCTION_PRIMARY_TIMEFRAME,
} from "./contracts.js";
import { rankOpportunityCandidates } from "../opportunity-ranking/rank-candidates.js";
import { assessProbabilityIntelligenceBatch } from "../probability-intelligence/assess.js";
import {
  buildProductionEvidenceRefs,
  projectUmeCandlestickPatternsEvidence,
  projectUmeChartPatternsEvidence,
} from "./build-evidence.js";
import {
  isSupportedProductionTimeframe,
  resolveAvailableTimeframeRoles,
} from "./timeframe-roles.js";
import {
  buildMifOdGateAttribution,
  deriveMifOdOutcomeCode,
} from "./od-outcome.js";
import type {
  MifProductionDataQualityDiagnostics,
  MifProductionFailureCode,
  MifProductionIntegrationResult,
  MifProductionLiveFetchInput,
  MifProductionPipelineFromSeriesInput,
  MifProductionTfAssessmentSnapshot,
  MifProductionTfSeriesInput,
} from "./types.js";

function safetyFlags() {
  return {
    placesOrders: false as const,
    mutatesBroker: false as const,
    acceptsForExecution: false as const,
    doesNotApproveAiReasoning: true as const,
    analyticalIntegrationOnly: true as const,
    notExecutable: true as const,
  };
}

function baseResult(
  partial: Omit<
    MifProductionIntegrationResult,
    keyof ReturnType<typeof safetyFlags> | "contractId" | "contractVersion" | "engineId" | "engineVersion" | "providerId"
  > &
    Partial<MifProductionIntegrationResult>,
): MifProductionIntegrationResult {
  const merged: MifProductionIntegrationResult = {
    contractId: MIF_PRODUCTION_INTEGRATION_CONTRACT_ID,
    contractVersion: MIF_PRODUCTION_INTEGRATION_CONTRACT_VERSION,
    engineId: MIF_PRODUCTION_INTEGRATION_ENGINE_ID,
    engineVersion: MIF_PRODUCTION_INTEGRATION_ENGINE_VERSION,
    providerId: MIF_PROVIDER_ID,
    ...safetyFlags(),
    ...partial,
    dataQualityDiagnostics: partial.dataQualityDiagnostics ?? null,
  };
  if (merged.phase2GateDecision == null) {
    // OD live mif_normal does not independently evaluate Phase 2.
    merged.phase2GateDecision = "NOT_EVALUATED";
  }
  if (merged.odOutcomeCode == null) {
    merged.odOutcomeCode = deriveMifOdOutcomeCode(merged);
  }
  if (merged.odGateAttribution == null) {
    merged.odGateAttribution = buildMifOdGateAttribution({
      phase2GateDecision: merged.phase2GateDecision,
      e4PolicyDenied: merged.e4PolicyDenied,
    });
  }
  return merged;
}

function buildDataQualityDiagnostics(input: {
  dataQualityStatus: MifProductionIntegrationResult["dataQualityStatus"];
  analysisStatus: MifProductionIntegrationResult["analysisStatus"];
  snapshots: readonly MifProductionTfAssessmentSnapshot[];
  candidateCount?: number;
}): MifProductionDataQualityDiagnostics {
  const perTimeframe = input.snapshots.map((s) => ({
    timeframe: s.timeframe,
    integrityStatus: s.dataIntegrityStatus,
    findingCodes: [...(s.integrityFindingCodes ?? [])],
  }));
  const primaryFindingCodes = [
    ...new Set(perTimeframe.flatMap((p) => p.findingCodes)),
  ];
  const sessionCalendarAuthorityMissing = primaryFindingCodes.includes(
    "NO_AUTHORITATIVE_SESSION_CALENDAR",
  );
  const integrityClause = perTimeframe
    .filter((p) => p.integrityStatus && p.integrityStatus !== "VALID")
    .map((p) => `${p.timeframe}=${p.integrityStatus}[${p.findingCodes.join("|") || "none"}]`)
    .join("; ");
  let driver =
    input.analysisStatus === "PARTIAL_DEGRADED"
      ? `analysisStatus=PARTIAL_DEGRADED because dataQualityStatus=${input.dataQualityStatus}`
      : `analysisStatus=${input.analysisStatus}; dataQualityStatus=${input.dataQualityStatus}`;
  if (sessionCalendarAuthorityMissing) {
    driver +=
      "; primary integrity warning includes NO_AUTHORITATIVE_SESSION_CALENDAR (HFM catalog sessions unavailable or unusable)";
  } else if (input.dataQualityStatus === "DEGRADED" || input.dataQualityStatus === "BLOCKED") {
    driver +=
      "; HFM catalog session authority attached when present — holidays remain unknown";
  }
  if (integrityClause) {
    driver += `; integrity=${integrityClause}`;
  }
  if (
    input.dataQualityStatus === "DEGRADED"
    && (input.candidateCount ?? 0) === 0
  ) {
    driver +=
      "; analytical refusal: aggregate dataQualityStatus is the worst resolved-TF step-1 integrity"
      + " (CONFIRMED_MISSING degrades; weekend closures and a forming tip do not)."
      + " DATA_QUALITY evidence copies that status. Strategy requirements accept only VALID or WARNING,"
      + " so every detector stays ineligible. Optional vol/fib ABSENT, mtf/structure/momentum/liquidity"
      + " DEGRADED below minimum, and regime INVALID are consequences: regime does not classify under DEGRADED,"
      + " which drops volatility and marks regime evidence INVALID. The VALID|WARNING gate is unchanged.";
  }
  const sessionGapClasses = [
    ...new Set(input.snapshots.flatMap((s) => [...(s.sessionGapClasses ?? [])])),
  ];
  return {
    dataQualityStatus: input.dataQualityStatus,
    analysisStatusDriver: driver,
    perTimeframe,
    primaryFindingCodes,
    explanation: driver,
    sessionCalendarAuthorityMissing,
    sessionGapClasses,
  };
}

function normalizeSymbol(symbol: string): string {
  return String(symbol || "").trim().toUpperCase();
}

function normalizeTf(tf: string): string {
  return String(tf || "").trim().toUpperCase();
}

/**
 * S6-002 KEEP/DOCUMENT — identity pass-through (not a hard-refuse gate).
 *
 * Enforcement path for Step 1 BLOCKED integrity (do not replace this with a
 * hard refuse without separate owner authorization):
 * 1. `assessOneTf` passes the Step 1 assessment through unchanged.
 * 2. Analytical engines call `evaluateMifAnalyticalQualityGate` — BLOCKED yields
 *    `QUALITY_BLOCKED` / `allowsConfirmedAnchors=false` (no confirmed anchors).
 * 3. Pipeline `deriveDataQualityStatus` rolls any TF BLOCKED → context
 *    `dataQualityStatus: "BLOCKED"` and may push failureCodes `QUALITY_BLOCKED`.
 * 4. Opportunity detection `validateDetectorEvidence` refuses when
 *    `dataQualityStatus` is BLOCKED/MISSING (`BLOCKED_BY_DATA_QUALITY`).
 *
 * Limitation: this helper itself never refuses; DEGRADED empty series without an
 * explicit coverage requirement still flows into analytical/OD stages under
 * their own allow-lists. Do not invent a silent hard guard here.
 */
function qualityGate(input: {
  quality: { kind: "step1-data-integrity"; assessment: ReturnType<typeof assessMifDataIntegrity> };
}) {
  return input;
}

/**
 * P12-F009: a historical evaluation uses one causal candle set. Observations whose
 * comparable close or material revision is after the cutoff are excluded before
 * quality, graph, A9, A10 and A12, so later bars cannot change the historical result.
 * Live freshness context is not a historical authority and is dropped.
 */
function bindHistoricalCausalSeries(input: {
  candles: readonly MifCanonicalCandle[];
  timeframe: string;
  symbol: string;
  assessmentTimestamp: string;
  revisionCutoffUtcSec?: number;
  historicalCatalog: boolean;
  openSchedule?: MifProductionTfSeriesInput["openSchedule"];
}): { candles: MifCanonicalCandle[]; withheld: string | null } {
  const historical = input.historicalCatalog || input.revisionCutoffUtcSec != null;
  if (!historical) return { candles: [...input.candles], withheld: null };
  const cutoff = input.revisionCutoffUtcSec ?? parseConsumerAsOfSec(input.assessmentTimestamp);
  const assessed = parseConsumerAsOfSec(input.assessmentTimestamp);
  if (cutoff == null || !Number.isFinite(cutoff) || cutoff <= 0 || assessed == null || assessed !== cutoff) {
    return { candles: [], withheld: "HISTORICAL_CUTOFF_INVALID" };
  }
  const admission = admitNumericalObservations({
    candles: input.candles,
    timeframe: input.timeframe,
    consumerAsOfSec: cutoff,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: input.symbol,
    mode: "strict",
    requiredClosedDepth: 2,
    openSchedule: input.openSchedule,
  });
  if (!admission.exactAdmitted.length) {
    return { candles: [], withheld: `HISTORICAL_ADMISSION_EMPTY:${admission.withholdingReasons.join(",") || "NONE"}` };
  }
  return { candles: admission.exactAdmitted, withheld: null };
}

function assessOneTf(input: {
  instrument?: import("../canonical/instrument.js").MifCanonicalInstrument | null;
  fibCatalog?: import("../analysis/fibonacci/authority.js").FibContext["catalog"];
  openSchedule?: MifProductionTfSeriesInput["openSchedule"];
  pressureCurrentContext?: MifProductionTfSeriesInput["pressureCurrentContext"];
  symbol: string;
  timeframe: string;
  candles: readonly MifCanonicalCandle[];
  assessmentTimestamp: string;
  expectedIntervalAuthority?: MifExpectedIntervalAuthority | null;
  /** A revision cutoff is a historical request even when the point-in-time catalog is missing. */
  historicalEvaluation?: boolean;
}): {
  integrity: ReturnType<typeof assessMifDataIntegrity>;
  regime: ReturnType<typeof assessMifMarketRegime>;
  fibonacci: ReturnType<typeof assessMifFibonacci>;
  chartPatterns: ReturnType<typeof assessMifChartPatterns>;
  harmonic: ReturnType<typeof assessMifHarmonicPatterns>;
  unified: ReturnType<typeof assessMifUnifiedChartAnalysis>;
  marketStructure: ReturnType<typeof assessMifMarketStructure>;
  supportResistance: ReturnType<typeof assessMifSupportResistance>;
  liquidityReference: ReturnType<typeof assessMifLiquidityReference>;
  momentum: ReturnType<typeof assessMifMomentum>;
  priceDisplacement: ReturnType<typeof assessMifPriceDisplacement>;
  buyerSellerPressure: ReturnType<typeof assessMifBuyerSellerPressure>;
  candlestickPatterns: ReturnType<typeof assessMifCandlestickPatterns>;
} {
  const integrity = assessMifDataIntegrity({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    assessmentTimestamp: input.assessmentTimestamp,
    expectedIntervalAuthority: input.expectedIntervalAuthority ?? null,
  });
  const quality = qualityGate({
    quality: { kind: "step1-data-integrity", assessment: integrity },
  }).quality;

  const marketStructure = assessMifMarketStructure({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const supportResistance = assessMifSupportResistance({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    marketStructure,
    requireCanonicalGraph: true,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const liquidityReference = assessMifLiquidityReference({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    marketStructure,
    requireCanonicalGraph: true,
    requireAsOfApplicability: true,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const momentum = assessMifMomentum({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
    requireAsOfApplicability: true,
    admissionMode: "strict",
  });
  const priceDisplacement = assessMifPriceDisplacement({
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    marketStructure,
    assessmentTimestamp: input.assessmentTimestamp,
    requireAsOfApplicability: true,
    admissionMode: "strict",
  });
  const buyerSellerPressure = assessMifBuyerSellerPressure({
    openSchedule: input.openSchedule,
    currentContext: input.pressureCurrentContext,
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
    requireAsOfApplicability: true,
    admissionMode: "strict",
  });
  const candlestickPatterns = assessMifCandlestickPatterns({
    openSchedule: input.openSchedule,
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
    requireAsOfApplicability: true,
    admissionMode: "strict",
    includeForming: false,
    currentContext: input.pressureCurrentContext,
  });
  const regime = assessMifMarketRegime({
    candles: [...input.candles],
    expectedIntervalAuthority: input.expectedIntervalAuthority ?? null,
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    marketStructure,
    requireCanonicalGraph: true,
    requireAsOfApplicability: true,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const historicalEvaluation = input.historicalEvaluation === true || input.fibCatalog?.historical === true;
  const fibonacci = assessMifFibonacci({
    evaluation: historicalEvaluation ? "HISTORICAL_AS_OF" : "LIVE",
    currentContext:input.pressureCurrentContext, catalog:input.fibCatalog, instrument:input.instrument,
    graph:marketStructure.canonicalSwingGraph, openSchedule:input.openSchedule,
    expectedIntervalAuthority:input.expectedIntervalAuthority,
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const chartPatterns = assessMifChartPatterns({
    openSchedule: input.openSchedule,
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
    admissionMode: "strict",
    requireAsOfApplicability: true,
    requireCanonicalGraph: true,
    marketStructure,
    currentContext: input.pressureCurrentContext,
    // P12-F020: A9 must carry the same canonical instrument metadata as A10; without it every
    // production Unified join is UNAVAILABLE ("instrument metadata unavailable on a source").
    instrument: input.instrument,
  });
  const harmonic = assessMifHarmonicPatterns({
    evaluation: historicalEvaluation ? "HISTORICAL_AS_OF" : "LIVE",
    currentContext: input.pressureCurrentContext, catalog: input.fibCatalog, instrument: input.instrument,
    graph: marketStructure.canonicalSwingGraph, openSchedule: input.openSchedule,
    expectedIntervalAuthority: input.expectedIntervalAuthority,
    candles: [...input.candles],
    providerSymbol: input.symbol,
    timeframe: input.timeframe,
    quality,
    assessmentTimestamp: input.assessmentTimestamp,
  });
  const unified = assessMifUnifiedChartAnalysis({
    pattern: chartPatterns,
    fibonacci,
    assessmentTimestamp: input.assessmentTimestamp,
    expectedServer: input.fibCatalog?.server ?? null,
  });

  return {
    integrity,
    regime,
    fibonacci,
    chartPatterns,
    harmonic,
    unified,
    marketStructure,
    supportResistance,
    liquidityReference,
    momentum,
    priceDisplacement,
    buyerSellerPressure,
    candlestickPatterns,
  };
}

function adaptSeries(
  series: MifProductionTfSeriesInput,
  symbol: string,
): {
  candles: MifCanonicalCandle[];
  adapterFailures: number;
  errors: string[];
} {
  const tf = normalizeTf(series.timeframe);
  if (series.candles && series.candles.length) {
    const mismatches: string[] = [];
    for (const c of series.candles) {
      if (c.providerSymbol && c.providerSymbol.toUpperCase() !== symbol) {
        mismatches.push("INSTRUMENT_MISMATCH");
      }
      if (c.timeframe && normalizeTf(c.timeframe) !== tf) {
        mismatches.push("TIMEFRAME_MISMATCH");
      }
    }
    return {
      candles: [...series.candles],
      adapterFailures: 0,
      errors: [...new Set(mismatches), ...(series.errors ?? [])],
    };
  }
  const adapted = adaptHfmHistoricalBars([...series.bars], { symbol, timeframe: tf, nowUtcSec: series.revisionCutoffUtcSec });
  const errors = [...(series.errors ?? [])];
  for (const f of adapted.failures) {
    errors.push(`${f.code}:${f.message}`);
  }
  return {
    candles: adapted.candles,
    adapterFailures: adapted.failures.length,
    errors,
  };
}

function deriveDataQualityStatus(
  statuses: readonly string[],
): "VALID" | "WARNING" | "DEGRADED" | "BLOCKED" | "MISSING" {
  if (!statuses.length) return "MISSING";
  if (statuses.some((s) => s === "BLOCKED")) return "BLOCKED";
  if (statuses.some((s) => s === "DEGRADED")) return "DEGRADED";
  if (statuses.some((s) => s === "WARNING")) return "WARNING";
  if (statuses.every((s) => s === "VALID")) return "VALID";
  return "WARNING";
}

export interface MifProductionPipelineRunOpts {
  includeDebugContext?: boolean;
  persist?: boolean;
  /**
   * Phase 3 Analyze Now path: skip probability batch (ranking only).
   * Probability remains available on admin/research paths when unset/false.
   */
  skipProbability?: boolean;
  /**
   * Engine 4E: skip ranking stage before it runs when policy denies mif_normal /
   * ranking capability. Prefer this over post-hoc stripping of ranking outputs.
   */
  skipRanking?: boolean;
  /**
   * Absolute deadline (Date.now() ms). When exceeded between stages, pipeline
   * returns partial/failed analysis with TIMEOUT warning rather than hanging.
   */
  deadlineAtMs?: number | null;
  /** Optional historical peers for Step 2 probability (never required; empty → insufficient). */
  historicalCandidates?: import("./persistence/types.js").MifPersistedCandidate[];
  historicalEvaluations?: import("./outcome-evaluation.js").MifOutcomeEvaluationRecord[];
}

/**
 * Core production path from already-retrieved HFM series (fixtures or live).
 */
export function runMifHfmOpportunityPipelineFromSeries(
  input: MifProductionPipelineFromSeriesInput,
  opts?: MifProductionPipelineRunOpts,
): MifProductionIntegrationResult {
  const processingTimestamp = new Date().toISOString();
  const requestId = String(input.requestId || "").trim() || randomUUID();
  const warnings: string[] = [];
  const errors: string[] = [];
  const failureCodes: MifProductionFailureCode[] = [];
  const pipelineDeadlineAtMs =
    typeof opts?.deadlineAtMs === "number" && Number.isFinite(opts.deadlineAtMs)
      ? opts.deadlineAtMs
      : null;
  const isPastPipelineDeadline = (): boolean =>
    pipelineDeadlineAtMs != null && Date.now() >= pipelineDeadlineAtMs;

  const providerId = String(input.providerId ?? MIF_PROVIDER_ID).trim().toUpperCase();
  if (providerId !== MIF_PROVIDER_ID) {
    failureCodes.push("WRONG_PROVIDER");
    return baseResult({
      requestId,
      providerSymbol: normalizeSymbol(input.providerSymbol),
      requestedTimeframes: [],
      resolvedTimeframes: [],
      primaryTimeframe: MIF_PRODUCTION_PRIMARY_TIMEFRAME,
      marketDataTimestamp: null,
      candleTimestampSec: null,
      candleLifecycle: null,
      dataFreshness: null,
      processingTimestamp,
      analysisStatus: "FAILED_VALIDATION",
      dataQualityStatus: "BLOCKED",
      availableTimeframeRoles: [],
      timeframeSnapshots: [],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: [`provider ${providerId} rejected; only HFM_MT5 permitted`],
      failureCodes,
      contextSummary: null,
    });
  }

  const symbol = normalizeSymbol(input.providerSymbol);
  if (!symbol) {
    failureCodes.push("INVALID_INSTRUMENT");
    return baseResult({
      requestId,
      providerSymbol: "",
      requestedTimeframes: [],
      resolvedTimeframes: [],
      primaryTimeframe: MIF_PRODUCTION_PRIMARY_TIMEFRAME,
      marketDataTimestamp: null,
      candleTimestampSec: null,
      candleLifecycle: null,
      dataFreshness: null,
      processingTimestamp,
      analysisStatus: "FAILED_VALIDATION",
      dataQualityStatus: "MISSING",
      availableTimeframeRoles: [],
      timeframeSnapshots: [],
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: ["providerSymbol is required"],
      failureCodes,
      contextSummary: null,
    });
  }

  const requestedTimeframes = (input.timeframes?.length
    ? input.timeframes
    : input.series.map((s) => s.timeframe)
  ).map(normalizeTf);

  for (const tf of requestedTimeframes) {
    if (!isSupportedProductionTimeframe(tf)) {
      failureCodes.push("INVALID_TIMEFRAME");
      return baseResult({
        requestId,
        providerSymbol: symbol,
        requestedTimeframes,
        resolvedTimeframes: [],
        primaryTimeframe: MIF_PRODUCTION_PRIMARY_TIMEFRAME,
        marketDataTimestamp: null,
        candleTimestampSec: null,
        candleLifecycle: null,
        dataFreshness: null,
        processingTimestamp,
        analysisStatus: "FAILED_VALIDATION",
        dataQualityStatus: "MISSING",
        availableTimeframeRoles: [],
        timeframeSnapshots: [],
        mtfStatus: null,
        mtfRelation: null,
        eligibility: [],
        detection: null,
        candidateCount: 0,
        warnings,
        errors: [`unsupported timeframe ${tf}`],
        failureCodes,
        contextSummary: null,
      });
    }
  }

  const primaryTimeframe = normalizeTf(
    input.primaryTimeframe || MIF_PRODUCTION_PRIMARY_TIMEFRAME,
  );

  const assessmentTimestamp = input.assessmentTimestamp ?? processingTimestamp;
  const seriesByTf = new Map<string, MifProductionTfSeriesInput>();
  for (const s of input.series) {
    seriesByTf.set(normalizeTf(s.timeframe), s);
  }

  const sessionAuthority: MifExpectedIntervalAuthority | null =
    input.expectedIntervalAuthority === undefined
      ? null
      : input.expectedIntervalAuthority;
  if (sessionAuthority) {
    warnings.push(
      `HFM session authority attached id=${sessionAuthority.authorityId}@${sessionAuthority.authorityVersion}`,
    );
  }

  const resolvedTimeframes: string[] = [];
  const snapshots: MifProductionTfAssessmentSnapshot[] = [];
  const mtfSources: MifMtfTimeframeSources[] = [];
  const integrityStatuses: string[] = [];
  /** Per-TF assessment bundles for Phase 06 deep-technical orchestration. */
  const bundlesByTf = new Map<
    string,
    ReturnType<typeof assessOneTf> & {
      candles: MifCanonicalCandle[];
      tipCandleState: MifCanonicalCandle["candleState"] | null;
    }
  >();
  let primaryBundle: ReturnType<typeof assessOneTf> | null = null;
  let primaryCandles: MifCanonicalCandle[] = [];
  let newestTipSec: number | null = null;
  let tipLifecycle: string | null = null;
  let dataFreshness: string | null = null;

  try {
    for (const tf of requestedTimeframes) {
      const series = seriesByTf.get(tf);
      if (!series) {
        errors.push(`${tf}: missing series`);
        failureCodes.push("MISSING_CANDLES");
        snapshots.push({
          timeframe: tf,
          barCount: 0,
          candleCount: 0,
          adapterFailures: 0,
          dataIntegrityStatus: null,
          regimeStatus: null,
          regimeDirection: null,
          regimeStructure: null,
          fibonacciStatus: null,
          chartPatternsStatus: null,
          harmonicStatus: null,
          unifiedStatus: null,
          tipCandleState: null,
          tipOpenTimeSec: null,
          newestTimestampSec: null,
          freshness: null,
          warnings: [],
          errors: ["missing series"],
        });
        continue;
      }

      if (!series.bars.length && !(series.candles && series.candles.length)) {
        errors.push(`${tf}: empty bars`);
        failureCodes.push("MISSING_CANDLES");
        snapshots.push({
          timeframe: tf,
          barCount: 0,
          candleCount: 0,
          adapterFailures: 0,
          dataIntegrityStatus: null,
          regimeStatus: null,
          regimeDirection: null,
          regimeStructure: null,
          fibonacciStatus: null,
          chartPatternsStatus: null,
          harmonicStatus: null,
          unifiedStatus: null,
          tipCandleState: null,
          tipOpenTimeSec: null,
          newestTimestampSec: series.newestTimestampSec ?? null,
          freshness: series.freshness ?? null,
          warnings: [],
          errors: ["empty bars"],
        });
        continue;
      }

      if (isPastPipelineDeadline()) {
        warnings.push(`TIMEOUT:skipped_tf_assessment:${tf}`);
        continue;
      }

      const adapted = adaptSeries(series, symbol);
      if (adapted.errors.some((e) => e.startsWith("INSTRUMENT_MISMATCH"))) {
        failureCodes.push("INSTRUMENT_MISMATCH");
      }
      if (adapted.errors.some((e) => e.startsWith("TIMEFRAME_MISMATCH"))) {
        failureCodes.push("TIMEFRAME_MISMATCH");
      }
      if (adapted.adapterFailures > 0) {
        failureCodes.push("INVALID_OHLC");
        warnings.push(`${tf}: ${adapted.adapterFailures} adapter failures`);
      }
      const historicalCatalog = input.fibCatalog?.historical === true;
      const causal = bindHistoricalCausalSeries({
        candles: adapted.candles,
        timeframe: tf,
        symbol,
        assessmentTimestamp,
        revisionCutoffUtcSec: series.revisionCutoffUtcSec,
        historicalCatalog,
        openSchedule: series.openSchedule,
      });
      if (causal.withheld) {
        failureCodes.push("QUALITY_BLOCKED");
        errors.push(`${tf}: ${causal.withheld}`);
        warnings.push(causal.withheld);
      }
      adapted.candles = causal.candles;
      if (!adapted.candles.length) {
        errors.push(`${tf}: no valid canonical candles`);
        failureCodes.push("INVALID_OHLC");
        snapshots.push({
          timeframe: tf,
          barCount: series.bars.length,
          candleCount: 0,
          adapterFailures: adapted.adapterFailures,
          dataIntegrityStatus: null,
          regimeStatus: null,
          regimeDirection: null,
          regimeStructure: null,
          fibonacciStatus: null,
          chartPatternsStatus: null,
          harmonicStatus: null,
          unifiedStatus: null,
          tipCandleState: null,
          tipOpenTimeSec: null,
          newestTimestampSec: series.newestTimestampSec ?? null,
          freshness: series.freshness ?? null,
          warnings: [],
          errors: adapted.errors,
        });
        continue;
      }

      // Optional stale gate: authoritative comparable closure only (not revision availability).
      const tip = adapted.candles[adapted.candles.length - 1]!;
      let staleTfFailure: string | null = null;
      // Omitted optional config is distinct from an invalid supplied value (incl. NaN/Infinity).
      if (input.maxCandleAgeSec !== undefined && input.maxCandleAgeSec !== null) {
        if (typeof input.maxCandleAgeSec !== "number" || !Number.isFinite(input.maxCandleAgeSec)) {
          failureCodes.push("UNKNOWN_FRESHNESS");
          staleTfFailure = `${tf}: maxCandleAgeSec must be a finite positive number`;
          errors.push(staleTfFailure);
        } else if (input.maxCandleAgeSec <= 0) {
          failureCodes.push("UNKNOWN_FRESHNESS");
          staleTfFailure = `${tf}: maxCandleAgeSec must be positive`;
          errors.push(staleTfFailure);
        } else {
          const assessSec = Math.floor(Date.parse(assessmentTimestamp) / 1000);
          const tipCloseAuthority = authoritativeComparableCloseSec(tip, tf);
          const comparable = resolveComparableClose(tip, tf);
          if (!Number.isFinite(assessSec)) {
            failureCodes.push("UNKNOWN_FRESHNESS");
            staleTfFailure = `${tf}: assessmentTimestamp invalid for stale gate`;
            errors.push(staleTfFailure);
          } else if (tipCloseAuthority == null) {
            failureCodes.push("UNKNOWN_FRESHNESS");
            staleTfFailure = `${tf}: tip freshness unknown (authoritative comparable close unavailable)`;
            errors.push(
              `${staleTfFailure} (closeTimeSec=${tip.closeTimeSec ?? "null"}; kind=${comparable.kind})`,
            );
          } else if (tipCloseAuthority > assessSec) {
            failureCodes.push("UNKNOWN_FRESHNESS");
            staleTfFailure = `${tf}: tip comparable close is in the future relative to assessment`;
            errors.push(`${staleTfFailure} (close=${tipCloseAuthority} assess=${assessSec})`);
          } else if (assessSec - tipCloseAuthority > input.maxCandleAgeSec) {
            failureCodes.push("STALE_CANDLES");
            staleTfFailure = `${tf}: stale tip authoritativeComparableCloseSec=${tipCloseAuthority}`;
            errors.push(staleTfFailure);
          }
        }
      }

      if (staleTfFailure) {
        snapshots.push({
          timeframe: tf,
          barCount: series.bars.length,
          candleCount: adapted.candles.length,
          adapterFailures: adapted.adapterFailures,
          dataIntegrityStatus: null,
          regimeStatus: null,
          regimeDirection: null,
          regimeStructure: null,
          fibonacciStatus: null,
          chartPatternsStatus: null,
          harmonicStatus: null,
          unifiedStatus: null,
          tipCandleState: tip.candleState,
          tipOpenTimeSec: tip.openTimeSec,
          newestTimestampSec: series.newestTimestampSec ?? tip.openTimeSec,
          freshness: series.freshness ?? null,
          warnings: [],
          errors: [staleTfFailure],
        });
        continue;
      }

      const historicalRun = input.fibCatalog?.historical === true || series.revisionCutoffUtcSec != null;
      const bundle = assessOneTf({
        symbol,
        timeframe: tf,
        candles: adapted.candles,
        openSchedule: series.openSchedule,
        // Live quote freshness is not historical authority.
        pressureCurrentContext: historicalRun ? undefined : series.pressureCurrentContext,
        instrument: input.instrument, fibCatalog:input.fibCatalog,
        assessmentTimestamp,
        expectedIntervalAuthority: sessionAuthority,
        historicalEvaluation: historicalRun,
      });

      integrityStatuses.push(bundle.integrity.status);
      resolvedTimeframes.push(tf);
      bundlesByTf.set(tf, {
        ...bundle,
        candles: adapted.candles,
        tipCandleState: tip.candleState,
      });
      if (tf === primaryTimeframe) {
        primaryBundle = bundle;
        primaryCandles = adapted.candles;
      }
      if (newestTipSec == null || (tip.openTimeSec != null && tip.openTimeSec > newestTipSec)) {
        newestTipSec = tip.openTimeSec;
        tipLifecycle = tip.candleState;
      }
      if (series.freshness) dataFreshness = series.freshness;

      const integrityCodes = [
        ...new Set(
          (bundle.integrity.findings ?? [])
            .filter((f) => f.severity === "warning" || f.severity === "degraded" || f.severity === "blocking")
            .map((f) => String(f.code)),
        ),
      ];
      const sessionGapClasses = [
        ...new Set(
          (bundle.integrity.findings ?? [])
            .map((f) => {
              const raw = f.evidence?.sessionGapClass;
              return typeof raw === "string" && raw.trim() ? raw.trim() : null;
            })
            .filter((c): c is string => !!c),
        ),
      ];
      const integrityMsgs = (bundle.integrity.findings ?? [])
        .filter((f) => f.severity === "warning" || f.severity === "degraded" || f.severity === "blocking")
        .slice(0, 8)
        .map((f) => `${f.code}: ${f.message}`);
      snapshots.push({
        timeframe: tf,
        barCount: series.bars.length,
        candleCount: adapted.candles.length,
        adapterFailures: adapted.adapterFailures,
        dataIntegrityStatus: bundle.integrity.status,
        integrityFindingCodes: integrityCodes,
        sessionGapClasses,
        regimeStatus: bundle.regime.status,
        regimeDirection: bundle.regime.direction,
        regimeStructure: bundle.regime.structure,
        regimeVolatility: bundle.regime.volatility,
        regimeBreakoutState: bundle.regime.breakoutEvidence?.state ?? null,
        regimeLimitations: [
          ...(bundle.regime.diagnostics?.coverageLimitations ?? []),
          ...((bundle.regime.findings ?? [])
            .filter((f) => f.severity === "warning" || f.severity === "blocking" || f.severity === "degraded")
            .map((f) => f.code)),
        ],
        fibonacciStatus: bundle.fibonacci.status,
        fibonacciEvidence:bundle.fibonacci.evidence,
        harmonicEvidence: projectHarmonicEvidenceForConsumer(bundle.harmonic, narrowHarmonicApplicability(
          harmonicApplicability({ timeframe: tf, tipCandleState: tip.candleState, integrity: bundle.integrity,
            marketStructure: bundle.marketStructure, harmonic: bundle.harmonic }, symbol, assessmentTimestamp,
          historicalRun || [...seriesByTf.values()].some((s) => s.revisionCutoffUtcSec != null) ? "HISTORICAL_AS_OF" : "LIVE").consumer!, "PRODUCTION_PIPELINE")) ?? undefined,
        chartPatternsStatus: bundle.chartPatterns.status,
        harmonicStatus: bundle.harmonic.status,
        unifiedStatus: bundle.unified.status,
        unifiedEvidence: projectTypedUnifiedEvidence(bundle.unified) ?? undefined,
        tipCandleState: tip.candleState,
        tipOpenTimeSec: tip.openTimeSec,
        newestTimestampSec: series.newestTimestampSec ?? tip.openTimeSec,
        freshness: series.freshness ?? null,
        warnings: [
          ...adapted.errors.filter((e) => !e.startsWith("INVALID")),
          ...integrityMsgs,
        ],
        errors: adapted.errors.filter((e) => e.startsWith("INVALID") || e.includes("MISMATCH")),
      });

      mtfSources.push({
        timeframe: tf,
        providerSymbol: symbol,
        regime: bundle.regime,
        harmonic: bundle.harmonic,
        harmonicApplicability: narrowHarmonicApplicability(snapshots[snapshots.length - 1]!.harmonicEvidence!.applicability!, "MTF"),
        fibonacci: bundle.fibonacci,
        chartPatterns: bundle.chartPatterns,
        unified: bundle.unified,
        tipCandleState: tip.candleState,
        tipTimebase: tip.timebase,
        tipOpenTimeSec: tip.openTimeSec,
        qualityStatus: bundle.integrity.status === "VALID" || bundle.integrity.status === "WARNING"
          || bundle.integrity.status === "DEGRADED" || bundle.integrity.status === "BLOCKED"
          ? bundle.integrity.status
          : "MISSING",
      });
    }
  } catch (err) {
    failureCodes.push("ASSESSMENT_ERROR");
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_ASSESSMENT",
      dataQualityStatus: "BLOCKED",
      availableTimeframeRoles: resolveAvailableTimeframeRoles(resolvedTimeframes),
      timeframeSnapshots: snapshots,
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: [...errors, err instanceof Error ? err.message : String(err)],
      failureCodes,
      contextSummary: null,
    });
  }

  // Critical upstream failures must not become successful empty analysis
  if (
    failureCodes.includes("INSTRUMENT_MISMATCH")
    || failureCodes.includes("TIMEFRAME_MISMATCH")
  ) {
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_UPSTREAM_DATA",
      dataQualityStatus: "BLOCKED",
      availableTimeframeRoles: resolveAvailableTimeframeRoles(resolvedTimeframes),
      timeframeSnapshots: snapshots,
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: errors.length ? errors : ["identity inconsistency in source series"],
      failureCodes,
      contextSummary: null,
    });
  }

  if (!primaryBundle || !primaryCandles.length) {
    warnings.push(`mandatory primary timeframe ${primaryTimeframe} unavailable; analysis withheld`);
  }

  if (!primaryBundle || !primaryCandles.length) {
    failureCodes.push("MISSING_CANDLES");
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_UPSTREAM_DATA",
      dataQualityStatus: "MISSING",
      availableTimeframeRoles: [],
      timeframeSnapshots: snapshots,
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: errors.length ? errors : ["no usable primary series"],
      failureCodes,
      contextSummary: null,
    });
  }

  if (
    (failureCodes.includes("STALE_CANDLES") || failureCodes.includes("UNKNOWN_FRESHNESS"))
    && !resolvedTimeframes.length
  ) {
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_UPSTREAM_DATA",
      dataQualityStatus: "BLOCKED",
      availableTimeframeRoles: [],
      timeframeSnapshots: snapshots,
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors,
      failureCodes,
      contextSummary: null,
    });
  }

  let mtf: ReturnType<typeof assessMifMultiTimeframeRelationships>;
  try {
    mtf = assessMifMultiTimeframeRelationships({
      sources: mtfSources,
      providerSymbol: symbol,
      instrument: input.instrument ?? null,
      assessmentTimestamp,
    });
  } catch (err) {
    failureCodes.push("ASSESSMENT_ERROR");
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_ASSESSMENT",
      dataQualityStatus: deriveDataQualityStatus(integrityStatuses),
      availableTimeframeRoles: resolveAvailableTimeframeRoles(resolvedTimeframes),
      timeframeSnapshots: snapshots,
      mtfStatus: null,
      mtfRelation: null,
      eligibility: [],
      detection: null,
      candidateCount: 0,
      warnings,
      errors: [...errors, err instanceof Error ? err.message : String(err)],
      failureCodes,
      contextSummary: null,
    });
  }

  const dataQualityStatus = deriveDataQualityStatus(integrityStatuses);
  if (dataQualityStatus === "BLOCKED") {
    failureCodes.push("QUALITY_BLOCKED");
  }

  const availableTimeframeRoles = resolveAvailableTimeframeRoles(resolvedTimeframes);
  const evidencePrimaryTf = primaryTimeframe;

  // Phase 06 — compose deep technical intelligence from per-TF bundles + MTF.
  const deepScope = input.fibCatalog?.historical === true
    || [...seriesByTf.values()].some((series) => series.revisionCutoffUtcSec != null)
    || bundlesByTf.get(primaryTimeframe)?.fibonacci?.evidence?.evaluation === "HISTORICAL_AS_OF"
    ? "HISTORICAL_AS_OF" as const
    : "LIVE" as const;
  const deepTechnicalIntelligence = assessMifDeepTechnicalIntelligence({
    providerSymbol: symbol,
    primaryTimeframe: evidencePrimaryTf,
    instrument: input.instrument ?? null,
    assessmentTimestamp,
    evaluationScope: deepScope,
    mtfRelationships: mtf,
    marketContext: input.marketContext ?? null,
    timeframeBundles: resolvedTimeframes
      .filter((tf) => bundlesByTf.has(tf))
      .map((tf) => {
        const b = bundlesByTf.get(tf)!;
        return {
          timeframe: tf,
          sourceObservationDigest: sourceObservationDigest(b.candles),
          sourceObservationAuthority: buildDtiSourceObservationAuthority(b.candles, symbol, tf),
          candleBodyBinding: buildDtiCandleBodyBinding({
            providerSymbol: symbol, timeframe: tf, server: input.fibCatalog?.server ?? null,
            evaluationScope: deepScope, assessmentTimestamp, sourceObservationDigest: sourceObservationDigest(b.candles),
            displacement: b.priceDisplacement, pressure: b.buyerSellerPressure,
          }),
          tipCandleState: b.tipCandleState,
          integrity: b.integrity,
          marketStructure: b.marketStructure,
          supportResistance: b.supportResistance,
          liquidityReference: b.liquidityReference,
          momentum: b.momentum,
          priceDisplacement: b.priceDisplacement,
          buyerSellerPressure: b.buyerSellerPressure,
          regime: b.regime,
          fibonacci: b.fibonacci,
          chartPatterns: b.chartPatterns,
          harmonic: b.harmonic,
          unified: b.unified,
          // DTI current directional context: only confirmed-current A8 IDs (not historical/withheld).
          candlestickPatternIds:
            b.candlestickPatterns.confirmedEligible === true
            && b.candlestickPatterns.currentFresh === true
              ? b.candlestickPatterns.currentPatternIds
              : [],
        };
      }),
  });

  const umeCandlestickPatternsEvidence = projectUmeCandlestickPatternsEvidence(
    primaryBundle.candlestickPatterns,
  );
  const umeChartPatternsEvidence = projectUmeChartPatternsEvidence(
    primaryBundle.chartPatterns,
  );
  // P13-F037: opportunity consumers act only on harmonic evidence effective in this LIVE context.
  const harmonicForOd = narrowHarmonicApplicability(harmonicApplicability({
    timeframe: evidencePrimaryTf, tipCandleState: bundlesByTf.get(primaryTimeframe)?.tipCandleState ?? null,
    integrity: primaryBundle.integrity, marketStructure: primaryBundle.marketStructure, harmonic: primaryBundle.harmonic,
  }, symbol, assessmentTimestamp, deepScope).consumer!, "OPPORTUNITY_DETECTION", { liveOnly: true });
  const evidence = buildProductionEvidenceRefs({
    harmonicApplicability: harmonicForOd,
    primaryTimeframe: evidencePrimaryTf,
    assessmentTimestamp,
    dataQualityStatus,
    integrity: primaryBundle.integrity,
    regime: primaryBundle.regime,
    fibonacci: primaryBundle.fibonacci,
    chartPatterns: primaryBundle.chartPatterns,
    harmonic: primaryBundle.harmonic,
    unified: primaryBundle.unified,
    mtf,
    marketStructure: primaryBundle.marketStructure,
    supportResistance: primaryBundle.supportResistance,
    liquidityReference: primaryBundle.liquidityReference,
    momentum: primaryBundle.momentum,
    priceDisplacement: primaryBundle.priceDisplacement,
    buyerSellerPressure: primaryBundle.buyerSellerPressure,
    deepTechnicalIntelligence,
    candlestickPatterns: primaryBundle.candlestickPatterns,
    umeCandlestickPatternsEvidence,
    umeChartPatternsEvidence,
    primaryCandles,
  });

  const dtiPrimary = deepTechnicalIntelligence.timeframeSnapshots.find(
    (snapshot) => snapshot.timeframe === evidencePrimaryTf,
  );
  const context: MifOpportunityDetectionContext = {
    contextVersion: "1.0.0",
    providerId: MIF_PROVIDER_ID,
    providerSymbol: symbol,
    instrument: input.instrument ?? null,
    assessmentTimestamp,
    timebase: primaryCandles[primaryCandles.length - 1]?.timebase ?? "BROKER_SERVER",
    dataQualityStatus,
    availableTimeframeRoles,
    evidence,
    regime: primaryBundle.regime,
    harmonic: primaryBundle.harmonic,
    harmonicApplicability: harmonicForOd,
    fibonacci: primaryBundle.fibonacci,
    chartPatterns: primaryBundle.chartPatterns,
    unified: primaryBundle.unified,
    mtfRelationships: mtf,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalDetectionContextOnly: true,
  };

  const summary = buildStrategyEvidenceSummaryFromContext(context);
  const strategyReg = getDefaultMifStrategyIntelligenceRegistry();
  const eligibility = strategyReg.listStrategies().map((s) =>
    strategyReg.evaluateEligibility(s.strategyId, summary)
  );

  let detection: ReturnType<typeof runMifOpportunityDetection> | null = null;
  try {
    detection = runMifOpportunityDetection({ context });
    const eq = assessMifEvidenceQuality({
      context,
      eligibility,
      candidates: detection.candidates,
      assessmentTimestamp,
    });
    if (eq.analysisImpact === "FAIL_ANALYSIS") {
      failureCodes.push("QUALITY_BLOCKED");
    }
    const adjusted = applyEvidenceQualityToCandidates(detection.candidates, eq);
    detection = {
      ...detection,
      candidates: adjusted.candidates,
    };
    (detection as { _evidenceQuality?: typeof eq })._evidenceQuality = eq;
  } catch (err) {
    failureCodes.push("ORCHESTRATOR_ERROR");
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_ORCHESTRATOR",
      dataQualityStatus,
      availableTimeframeRoles,
      timeframeSnapshots: snapshots,
      mtfStatus: mtf.status,
      mtfRelation: mtf.directional.relation,
      eligibility,
      detection: null,
      candidateCount: 0,
      warnings,
      errors: [...errors, err instanceof Error ? err.message : String(err)],
      failureCodes,
      contextSummary: {
        evidenceCount: evidence.length,
        assessmentTimestamp,
        hasRegime: true,
        hasMtf: true,
        hasFibonacci: true,
        hasChartPatterns: true,
        hasHarmonic: true,
        hasUnified: true,
        hasMarketStructure: !!primaryBundle.marketStructure,
        hasSupportResistance: !!primaryBundle.supportResistance,
        hasLiquidityReference: !!primaryBundle.liquidityReference,
        hasMomentum: !!primaryBundle.momentum,
        hasPriceDisplacement: !!primaryBundle.priceDisplacement,
      },
      ...(opts?.includeDebugContext ? { _debugContext: context } : {}),
    });
  }

  const evidenceQualityRaw = (detection as { _evidenceQuality?: ReturnType<typeof assessMifEvidenceQuality> })
    ._evidenceQuality ?? null;
  const evidenceQuality = evidenceQualityRaw
    ? {
        overallBand: evidenceQualityRaw.overallBand,
        analysisImpact: evidenceQualityRaw.analysisImpact,
        explanation: evidenceQualityRaw.explanation,
        dataQuality: evidenceQualityRaw.dataQuality,
        evidenceCompleteness: evidenceQualityRaw.evidenceCompleteness,
        mtfAgreement: evidenceQualityRaw.mtfAgreement,
        partialSourceFamilies: evidenceQualityRaw.partialSourceFamilies,
        executionReadiness: false as const,
        notWinProbability: true as const,
      }
    : null;

  // Distinguish empty vs insufficient vs degraded vs failed
  const eligibleCount = eligibility.filter((e) => e.status === "ELIGIBLE_FOR_DETECTION").length;
  const insufficientCount = eligibility.filter((e) => e.status === "INSUFFICIENT_EVIDENCE").length;
  const candidateCount = detection.candidates.length;

  let analysisStatus: MifProductionIntegrationResult["analysisStatus"] = "OK";
  if (dataQualityStatus === "BLOCKED" || evidenceQualityRaw?.analysisImpact === "FAIL_ANALYSIS") {
    analysisStatus = "FAILED_UPSTREAM_DATA";
  } else if (
    failureCodes.includes("STALE_CANDLES")
    || failureCodes.includes("UNKNOWN_FRESHNESS")
    || failureCodes.includes("INVALID_OHLC")
  ) {
    analysisStatus = "PARTIAL_DEGRADED";
  } else if (
    evidenceQualityRaw?.analysisImpact === "PARTIAL_DEGRADED"
    || evidenceQualityRaw?.analysisImpact === "FORCE_NEEDS_CONFIRMATION"
  ) {
    analysisStatus = "PARTIAL_DEGRADED";
  } else if (candidateCount === 0 && eligibleCount === 0 && insufficientCount > 0) {
    analysisStatus = "INSUFFICIENT_EVIDENCE";
  } else if (candidateCount === 0) {
    analysisStatus = "OK_EMPTY_CANDIDATES";
  } else if (dataQualityStatus === "DEGRADED" || dataQualityStatus === "WARNING") {
    analysisStatus = "PARTIAL_DEGRADED";
  }

  // Serialization self-check
  try {
    JSON.stringify({
      candidates: detection.candidates,
      outcomes: detection.outcomes.map((o) => ({
        strategyId: o.strategyId,
        status: o.status,
        detectorId: o.detectorId,
        detectorVersion: o.detectorVersion,
        diagnostics: o.diagnostics,
        warnings: o.warnings,
        reasonCodes: o.reasonCodes,
        candidateId: o.candidate?.candidateId ?? null,
      })),
    });
  } catch (err) {
    failureCodes.push("SERIALIZATION_ERROR");
    return baseResult({
      requestId,
      providerSymbol: symbol,
      requestedTimeframes,
      resolvedTimeframes,
      primaryTimeframe,
      marketDataTimestamp: assessmentTimestamp,
      candleTimestampSec: newestTipSec,
      candleLifecycle: tipLifecycle,
      dataFreshness,
      processingTimestamp,
      analysisStatus: "FAILED_SERIALIZATION",
      dataQualityStatus,
      availableTimeframeRoles,
      timeframeSnapshots: snapshots,
      mtfStatus: mtf.status,
      mtfRelation: mtf.directional.relation,
      eligibility,
      detection: null,
      candidateCount: 0,
      warnings,
      errors: [...errors, err instanceof Error ? err.message : String(err)],
      failureCodes,
      contextSummary: {
        evidenceCount: evidence.length,
        assessmentTimestamp,
        hasRegime: true,
        hasMtf: true,
        hasFibonacci: true,
        hasChartPatterns: true,
        hasHarmonic: true,
        hasUnified: true,
        hasMarketStructure: !!primaryBundle.marketStructure,
        hasSupportResistance: !!primaryBundle.supportResistance,
        hasLiquidityReference: !!primaryBundle.liquidityReference,
        hasMomentum: !!primaryBundle.momentum,
        hasPriceDisplacement: !!primaryBundle.priceDisplacement,
      },
    });
  }

  const deadlineAtMs =
    typeof opts?.deadlineAtMs === "number" && Number.isFinite(opts.deadlineAtMs)
      ? opts.deadlineAtMs
      : null;
  const pastDeadline = (): boolean =>
    deadlineAtMs != null && Date.now() >= deadlineAtMs;

  // Phase 5E Step 1 — analytical ranking (never mutates candidates)
  let rankingSummary: MifProductionIntegrationResult["ranking"] = null;
  let rankingRunFull: ReturnType<typeof rankOpportunityCandidates> | null = null;
  if (opts?.skipRanking === true) {
    warnings.push("ranking_skipped:e4_policy_or_caller");
  } else if (pastDeadline()) {
    warnings.push("TIMEOUT:skipped_ranking");
  } else {
    try {
      rankingRunFull = rankOpportunityCandidates({
        candidates: detection.candidates,
        evidence,
        dataQualityStatus,
        mtfRelation: mtf.directional.relation,
        regimeStructure: primaryBundle.regime.structure,
        regimeDirection: primaryBundle.regime.direction,
        analysisRunId: requestId,
        providerSymbol: symbol,
        primaryTimeframe,
        rankedAt: processingTimestamp,
      });
      rankingSummary = {
        rankingRunId: rankingRunFull.rankingRunId,
        rankedCount: rankingRunFull.rankedCount,
        blockedCount: rankingRunFull.blockedCount,
        insufficientCount: rankingRunFull.insufficientCount,
        top: rankingRunFull.rankings.slice(0, 20).map((r) => ({
          candidateId: r.candidateId,
          strategyId: String(r.strategyId),
          rankPosition: r.rankPosition,
          overallScore: r.overallScore,
          scoreBand: r.scoreBand,
          rankingEligibility: r.rankingEligibility,
        })),
        isWinProbability: false,
        executionReadiness: false,
      };
    } catch (err) {
      warnings.push(
        `ranking_failed:${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Phase 5E Step 2 — evidence + probability (skipped on Phase 3 Analyze Now path)
  let probabilitySummary: MifProductionIntegrationResult["probabilityIntelligence"] = null;
  let probabilityBundles: ReturnType<typeof assessProbabilityIntelligenceBatch> | null = null;
  if (opts?.skipProbability === true) {
    warnings.push("probability_batch_skipped:phase3_ranking_only");
  } else if (pastDeadline()) {
    warnings.push("TIMEOUT:skipped_probability");
  } else try {
    probabilityBundles = assessProbabilityIntelligenceBatch({
      candidates: detection.candidates,
      evidence,
      historicalCandidates: opts?.historicalCandidates ?? [],
      evaluations: opts?.historicalEvaluations ?? [],
      analysisRunId: requestId,
      rankingRunId: rankingRunFull?.rankingRunId ?? null,
      primaryTimeframe,
      marketRegime: primaryBundle.regime.structure,
      rankingScoreBand: rankingRunFull?.rankings?.[0]?.scoreBand ?? null,
      dataQualityStatus,
      calculatedAt: processingTimestamp,
      maxCandidates: 20,
    });
    probabilitySummary = {
      assessedCount: probabilityBundles.length,
      insufficientSampleCount: probabilityBundles.filter(
        (b) =>
          b.probability.sampleStatus === "INSUFFICIENT_SAMPLE"
          || b.probability.sampleStatus === "INSUFFICIENT_HISTORICAL_COVERAGE",
      ).length,
      unavailableCount: probabilityBundles.filter(
        (b) =>
          b.probability.sampleStatus === "UNAVAILABLE"
          || b.probability.sampleStatus === "LEVELS_NOT_PROVIDED"
          || b.probability.sampleStatus === "BLOCKED_BY_DATA_QUALITY",
      ).length,
      withProbabilityCount: probabilityBundles.filter((b) => b.probability.probability != null)
        .length,
      top: probabilityBundles.slice(0, 20).map((b) => ({
        candidateId: b.probability.candidateId,
        sampleStatus: b.probability.sampleStatus,
        probability: b.probability.probability,
        reliabilityStatus: b.probability.reliabilityStatus,
        calibrationStatus: b.probability.calibrationStatus,
        isWinProbability: b.probability.isWinProbability,
      })),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
  } catch (err) {
    warnings.push(
      `probability_intelligence_failed:${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const dataQualityDiagnostics = buildDataQualityDiagnostics({
    dataQualityStatus,
    analysisStatus,
    snapshots,
    candidateCount,
  });
  if (dataQualityStatus === "DEGRADED" || dataQualityStatus === "BLOCKED") {
    const drivers = dataQualityDiagnostics.perTimeframe
      .filter((p) => p.integrityStatus === "DEGRADED" || p.integrityStatus === "BLOCKED")
      .map((p) => `${p.timeframe}:${p.integrityStatus}:${p.findingCodes.join(",") || "none"}`)
      .join(" | ");
    warnings.unshift(
      `dataQualityStatus=${dataQualityStatus} step1 integrity ${drivers || "no degraded timeframe codes"}.`
      + " Strategies require DATA_QUALITY VALID or WARNING; this run does not lower that gate.",
    );
  }

  const odOutcomeDraft = {
    analysisStatus,
    dataQualityStatus,
    candidateCount,
    dataQualityDiagnostics,
    e4PolicyDenied: false as boolean | undefined,
    // Live OD uses mif_normal; Phase 2 is not independently evaluated on this path.
    phase2GateDecision: "NOT_EVALUATED" as const,
    e4Policy: null,
    warnings,
    errors,
  };
  const odOutcomeCode = deriveMifOdOutcomeCode(odOutcomeDraft);
  const odGateAttribution = buildMifOdGateAttribution(odOutcomeDraft);

  return baseResult({
    requestId,
    providerSymbol: symbol,
    requestedTimeframes,
    resolvedTimeframes,
    primaryTimeframe,
    marketDataTimestamp: assessmentTimestamp,
    candleTimestampSec: newestTipSec,
    candleLifecycle: tipLifecycle,
    dataFreshness,
    processingTimestamp,
    analysisStatus,
    dataQualityStatus,
    dataQualityDiagnostics,
    odOutcomeCode,
    phase2GateDecision: odOutcomeDraft.phase2GateDecision,
    odGateAttribution,
    availableTimeframeRoles,
    timeframeSnapshots: snapshots,
    mtfStatus: mtf.status,
    mtfRelation: mtf.directional.relation,
    deepTechnicalIntelligence,
    eligibility,
    detection,
    candidateCount,
    evidenceRefs: evidence,
    ...(opts?.persist === false ? {
      analysisTrace: {
        assessmentId: "od:" + randomUUID(),
        timeframe: evidencePrimaryTf,
        snapshotDigest: createHash("sha256").update(JSON.stringify(primaryCandles)).digest("hex"),
        evaluationCutoff: assessmentTimestamp,
        structureId: primaryBundle.marketStructure.assessmentId,
        structureGraph: primaryBundle.marketStructure.canonicalSwingGraph?.graphIdentity ?? null,
        pressureId: primaryBundle.buyerSellerPressure.assessmentId,
        candlestickId: primaryBundle.candlestickPatterns.assessmentId,
        chartPatternId: primaryBundle.chartPatterns.assessmentId,
        chartGraph: primaryBundle.chartPatterns.graphIdentity ?? null,
        swingLineage: primaryBundle.chartPatterns.swingLineage ?? null,
        dtiId: deepTechnicalIntelligence.assessmentId,
        dtiChartPatternId: dtiPrimary?.chartPatternAssessmentId ?? null,
        dtiPressureId: dtiPrimary?.pressureAssessmentId ?? null,
        dtiStructureId: dtiPrimary?.structureAssessmentId ?? null,
        dtiCandlestickPatternIds: dtiPrimary?.candlestickPatternIds ?? [],
      },
    } : {}),
    umeCandlestickPatternsEvidence,
    warnings: [
      ...(input.marketContext != null || deepTechnicalIntelligence.evaluationScope === "HISTORICAL_AS_OF"
        ? deepTechnicalIntelligence.marketFreshness?.limitations ?? []
        : []),
      ...warnings,
      ...detection.outcomes.flatMap((o) => o.warnings),
    ].slice(0, 50),
    errors,
    failureCodes: [...new Set(failureCodes)],
    contextSummary: {
      evidenceCount: evidence.length,
      assessmentTimestamp,
      hasRegime: true,
      hasMtf: true,
      hasFibonacci: true,
      hasChartPatterns: true,
      hasHarmonic: true,
      hasUnified: true,
      hasMarketStructure: !!primaryBundle.marketStructure,
      hasSupportResistance: !!primaryBundle.supportResistance,
      hasLiquidityReference: !!primaryBundle.liquidityReference,
      hasMomentum: !!primaryBundle.momentum,
      hasPriceDisplacement: !!primaryBundle.priceDisplacement,
    },
    evidenceQuality,
    ranking: rankingSummary,
    probabilityIntelligence: probabilitySummary,
    persistence: null,
    _rankingRun: rankingRunFull,
    _probabilityBundles: probabilityBundles,
    ...(opts?.includeDebugContext ? { _debugContext: context } : {}),
  });
}

/**
 * Run series pipeline and persist only when the caller explicitly requests persist: true.
 */
export async function runMifHfmOpportunityPipelineFromSeriesPersisted(
  input: MifProductionPipelineFromSeriesInput,
  opts?: MifProductionPipelineRunOpts,
): Promise<MifProductionIntegrationResult> {
  const started = new Date().toISOString();
  // Enrich with stored historical peers when available (no future leakage inside cohort engine).
  let histOpts = opts;
  try {
    const { getMifOpportunityStorage } = await import("./persistence/storage.js");
    const store = getMifOpportunityStorage();
    const listed = await store.listCandidates({
      providerSymbol: input.providerSymbol,
      limit: 200,
    });
    const evals = await store.listOutcomeEvaluations({ limit: 200 });
    histOpts = {
      ...opts,
      historicalCandidates: opts?.historicalCandidates ?? listed.items,
      historicalEvaluations: opts?.historicalEvaluations ?? evals.items,
    };
  } catch {
    histOpts = opts;
  }
  const result = runMifHfmOpportunityPipelineFromSeries(input, histOpts);
  const shouldPersist = opts?.persist === true
    && !String(result.analysisStatus).startsWith("FAILED_VALIDATION");
  if (!shouldPersist) return result;
  try {
    const { getMifOpportunityStorage } = await import("./persistence/storage.js");
    const store = getMifOpportunityStorage();
    const saved = await store.persistAnalysisResult(result, {
      analysisStartedAt: started,
      runId: result.requestId,
    });
    return {
      ...result,
      persistence: {
        persisted: true,
        runId: saved.run.runId,
        candidateIds: saved.candidates.map((c) => c.candidateId),
        created: saved.created,
        rankingRunId: saved.rankingRunId,
      },
    };
  } catch (err) {
    return {
      ...result,
      warnings: [
        ...result.warnings,
        `persistence_failed:${err instanceof Error ? err.message : String(err)}`,
      ],
      persistence: {
        persisted: false,
        runId: null,
        candidateIds: [],
        created: false,
      },
    };
  }
}

/**
 * Live HFM_MT5 fetch → series pipeline. Read-only agent path only.
 */
export async function runMifHfmOpportunityPipelineLive(
  input: MifProductionLiveFetchInput & { persist?: boolean },
): Promise<MifProductionIntegrationResult> {
  const processingTimestamp = new Date().toISOString();
  const requestId = String(input.requestId || "").trim() || randomUUID();
  const providerId = String(input.providerId ?? MIF_PROVIDER_ID).trim().toUpperCase();
  const symbol = normalizeSymbol(input.providerSymbol);
  const timeframes = (input.timeframes?.length
    ? input.timeframes
    : MIF_PRODUCTION_DEFAULT_TIMEFRAMES
  ).map(normalizeTf);
  const limit = Math.min(
    300,
    Math.max(30, input.candleLimit ?? MIF_PRODUCTION_CANDLE_LIMIT),
  );

  if (providerId !== MIF_PROVIDER_ID) {
    return runMifHfmOpportunityPipelineFromSeries({
      requestId,
      providerId,
      providerSymbol: symbol,
      timeframes,
      series: [],
      assessmentTimestamp: input.assessmentTimestamp ?? processingTimestamp,
    });
  }

  const { fetchHfmHistoricalCandles } = await import("../../historical-engine.js");
  const series: MifProductionTfSeriesInput[] = [];
  const fetchErrors: string[] = [];
  const failureCodes: MifProductionFailureCode[] = [];

  for (const tf of timeframes) {
    try {
      const hist = await fetchHfmHistoricalCandles({
        symbol,
        timeframe: tf,
        limit,
        // Live OD defaults to on-demand refresh; callers may set refresh:false explicitly.
        asOfUtcSec: input.revisionCutoffUtcSec,
        refresh: input.revisionCutoffUtcSec == null && input.refresh !== false,
      });
      if (hist.provider !== MIF_PROVIDER_ID) {
        failureCodes.push("WRONG_PROVIDER");
      }
      if (!hist.available || !hist.bars.length) {
        fetchErrors.push(`${tf}: unavailable (${hist.errors.join("; ") || "no bars"})`);
        failureCodes.push("HFM_UNAVAILABLE");
        series.push({
          timeframe: tf,
          bars: [],
          freshness: hist.freshness,
          source: hist.source,
          newestTimestampSec: hist.newestTimestamp,
          errors: hist.errors,
        });
        continue;
      }
      series.push({
        timeframe: hist.timeframe || tf,
        bars: hist.bars as HfmHistoricalBar[],
        openSchedule: input.datedSchedules?.get(tf),
        revisionCutoffUtcSec: input.revisionCutoffUtcSec,
        pressureCurrentContext: input.revisionCutoffUtcSec != null ? undefined : pressureCurrentContext(adaptHfmHistoricalBars(hist.bars, { symbol, timeframe: tf }).candles, hist.freshness, getHfmQuoteService().getQuote(symbol)?.status ?? null),
        freshness: hist.freshness,
        source: hist.source,
        newestTimestampSec: hist.newestTimestamp,
        errors: hist.errors,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      fetchErrors.push(`${tf}: ${msg}`);
      if (/timeout/i.test(msg)) failureCodes.push("HFM_TIMEOUT");
      else failureCodes.push("HFM_UNAVAILABLE");
      series.push({
        timeframe: tf,
        bars: [],
        errors: [msg],
      });
    }
  }

  const policyGate = evaluateMifHttpAnalyticalGate({
    symbol,
    timeframes,
    series: series.map((s) => ({
      timeframe: s.timeframe,
      bars: historicalBarsAsEvidence(s.bars),
      freshness: s.freshness,
    })),
    evidenceKind: input.revisionCutoffUtcSec == null ? "live" : "historical",
    nowMs: input.revisionCutoffUtcSec == null ? undefined : input.revisionCutoffUtcSec * 1000,
    capability: "mif_normal",
    primaryTimeframe: input.primaryTimeframe ?? MIF_PRODUCTION_PRIMARY_TIMEFRAME,
  });
  if (!policyGate.outcome.allowed) {
    const denied = runMifHfmOpportunityPipelineFromSeries({
      requestId,
      providerId: MIF_PROVIDER_ID,
      providerSymbol: symbol,
      timeframes: ["__E4_DENIED__"],
      series: [],
      assessmentTimestamp: input.assessmentTimestamp ?? processingTimestamp,
    });
    const deniedResult: MifProductionIntegrationResult = {
      ...denied,
      analysisStatus: "FAILED_VALIDATION",
      dataQualityStatus: "BLOCKED",
      detection: null,
      candidateCount: 0,
      ranking: null,
      probabilityIntelligence: null,
      _rankingRun: null,
      _probabilityBundles: null,
      errors: [policyGate.outcome.userExplanation],
      warnings: ["E4_POLICY_DENIED", ...policyGate.outcome.reasonCodes],
      persistence: { persisted: false, runId: null, candidateIds: [], created: false },
      e4PolicyDenied: true,
      // Authoritative: mif_normal gate does not evaluate Phase 2 — do not invent DENIED.
      phase2GateDecision: "NOT_EVALUATED",
      e4Policy: policyGate.outcome.wire,
      e4Quality: policyGate.qualityWire,
      e4TimeframeQualities: policyGate.timeframeQualities,
      e4AggregateQuality: policyGate.aggregateQuality,
    };
    deniedResult.odOutcomeCode = deriveMifOdOutcomeCode(deniedResult);
    deniedResult.odGateAttribution = buildMifOdGateAttribution(deniedResult);
    return deniedResult;
  }
  if (policyGate.outcome.enforcementActive) {
    const { selectExactAdmittedObservations } = await import(
      "../analysis/observation-identity.js"
    );
    for (let i = 0; i < series.length; i += 1) {
      const row = series[i]!;
      const admitted =
        policyGate.closedSeries.find((s) => s.timeframe === row.timeframe)?.bars ?? [];
      // P02-F001: exact admitted observations (1:1), not timestamp-only or Set-only reselect.
      series[i] = {
        ...row,
        bars: selectExactAdmittedObservations(admitted as never[], row.bars as never[]),
      };
    }
  }

  // P12-F009: historical replay consumes ONLY a caller-supplied point-in-time catalog snapshot whose
  // knowledge time is <= the cutoff; the live catalog is never substituted for a missing historical one.
  const pit = input.revisionCutoffUtcSec != null
    ? resolvePointInTimeFibCatalog(input.historicalCatalogSnapshot, symbol, input.revisionCutoffUtcSec, input.historicalExpectedServer)
    : null;
  const fibSource = input.revisionCutoffUtcSec == null ? await loadFibCatalog(symbol).catch(() => null)
    : pit?.ok ? { instrument: pit.instrument, catalog: pit.catalog, session: pit.session } : null;
  const historicalCatalogWarning = pit && !pit.ok ? [`HISTORICAL_CATALOG_UNAVAILABLE:${pit.reason}`] : [];
  let sessionAuthority: MifExpectedIntervalAuthority | null = pit?.ok ? pit.session : null;
  // Historical replay uses only the point-in-time catalog session. A live catalog
  // lookup failure must not erase that historical authority or substitute current sessions.
  if (input.revisionCutoffUtcSec == null) {
    try {
      const { getHfmCatalogService } = await import("../../catalog-service.js");
      const cat = await getHfmCatalogService().getSymbol(symbol);
      if (cat?.sessions) {
        sessionAuthority = createHfmCatalogSessionAuthority({
          providerSymbol: symbol,
          sessions: cat.sessions as Record<string, unknown>,
          catalogVersion: cat.catalogVersion ?? null,
        });
      }
    } catch {
      sessionAuthority = null;
    }
  }

  // P09-F025: live default cutoff is post-fetch (not request-start), unless caller
  // supplied an explicit historical assessmentTimestamp.
  if (input.revisionCutoffUtcSec == null && !input.assessmentTimestamp) await awaitObservedSecond(series);
  const assessmentTimestamp = input.revisionCutoffUtcSec != null
    ? new Date(input.revisionCutoffUtcSec * 1000).toISOString()
    : input.assessmentTimestamp ?? new Date().toISOString();
  let result = await runMifHfmOpportunityPipelineFromSeriesPersisted(
    {
      requestId,
      providerId: MIF_PROVIDER_ID,
      providerSymbol: symbol,
      timeframes,
      primaryTimeframe: input.primaryTimeframe,
      series,
      marketContext: input.revisionCutoffUtcSec != null ? null : deepTechnicalMarketContext(
        symbol,
        getHfmQuoteService().getQuote(symbol),
        series.find((s) => normalizeTf(s.timeframe) === normalizeTf(input.primaryTimeframe ?? MIF_PRODUCTION_PRIMARY_TIMEFRAME))?.freshness ?? null,
      ),
      assessmentTimestamp,
      maxCandleAgeSec: input.maxCandleAgeSec,
      instrument:fibSource?.instrument, fibCatalog:fibSource?.catalog,
      expectedIntervalAuthority: sessionAuthority,
    },
    { persist: input.revisionCutoffUtcSec == null && input.persist === true },
  );

  if (historicalCatalogWarning.length) result = { ...result, warnings: [...result.warnings, ...historicalCatalogWarning] };

  result = {
    ...result,
    e4Policy: policyGate.outcome.wire,
    e4Quality: policyGate.qualityWire,
    e4TimeframeQualities: policyGate.timeframeQualities,
    e4AggregateQuality: policyGate.aggregateQuality,
  };

  if (fetchErrors.length && result.analysisStatus.startsWith("FAILED") === false
    && result.resolvedTimeframes.length === 0) {
    return {
      ...result,
      analysisStatus: "FAILED_PROVIDER",
      errors: [...result.errors, ...fetchErrors],
      failureCodes: [...new Set([...result.failureCodes, ...failureCodes])],
    };
  }

  if (fetchErrors.length) {
    result = {
      ...result,
      warnings: [...result.warnings, ...fetchErrors],
      failureCodes: [...new Set([...result.failureCodes, ...failureCodes])],
      analysisStatus:
        result.resolvedTimeframes.length === 0
          ? "FAILED_PROVIDER"
          : result.analysisStatus === "OK" || result.analysisStatus === "OK_EMPTY_CANDIDATES"
            ? "PARTIAL_DEGRADED"
            : result.analysisStatus,
    };
  }

  if(policyGate.outcome.enforcementActive && result.deepTechnicalIntelligence) {
    try {
      const dti=result.deepTechnicalIntelligence;
      attachEconomicDecision(result,await economicDecision({symbol,timeframe:result.primaryTimeframe,
        cutoff:assessmentTimestamp,historical:input.revisionCutoffUtcSec!=null,dti,
        quality:policyGate.qualityWire,server:fibSource?.catalog?.server??null,
        observationDigest:dti.sourceObservationDigest??null}));
    } catch {
      result = {...result, warnings:[...result.warnings, "ECONOMIC_CONTEXT_UNAVAILABLE"]};
    }
  }
  return result;
}
