import { projectHarmonicEvidenceForConsumer } from "../harmonics/consumer-applicability.js";
import {
  MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
  planDtiPressureIndependence,
  pressureIndependenceIdentityContent,
} from "./pressure-independence.js";
import { projectTypedUnifiedEvidence, verifyUnifiedAssessment } from "../unified/typed-unified-evidence.js";
import {
  chartPatternApplicability,
  fibonacciApplicability,
  harmonicApplicability,
  levelsApplicability,
  momentumApplicability,
  pressureApplicability,
  regimeApplicability,
  structureApplicability,
  unifiedApplicability,
  type DtiEvaluationScope,
} from "./source-applicability.js";
/**
 * Phase 06 — assessMifDeepTechnicalIntelligence (HFM_MT5).
 * Orchestrates existing engines. No look-ahead. No fabricated levels/patterns.
 * Does not confirm/invalidate Phase 04 lifecycle alone. Not probability.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifMtfRelationshipsAssessment } from "../mtf-relationships/types.js";
import { computeDeepTechnicalConfluence } from "./compute-technical-confluence.js";
import {
  MIF_DEEP_TECHNICAL_CONTRACT_ID,
  MIF_DEEP_TECHNICAL_CONTRACT_VERSION,
  MIF_DEEP_TECHNICAL_ENGINE_ID,
  MIF_DEEP_TECHNICAL_ENGINE_VERSION,
  MIF_DEEP_TECHNICAL_MODEL_VERSION,
  MIF_DEEP_TECHNICAL_POLICY_ID,
  MIF_DEEP_TECHNICAL_POLICY_VERSION,
} from "./contracts.js";
import { mapCanonicalCandleStatus } from "./map-candle-status.js";
import { mapDeepTechnicalMtfAlignment } from "./map-mtf-alignment.js";
import { deepTechnicalMtfIdentityContent, evaluateDeepTechnicalMtfIndependence } from "./mtf-independence.js";
import { classifyDeepTechnicalMarketFreshness, type HfmDtiMarketContext } from "./market-freshness.js";
import {
  MIF_DTI_DECISION_TIME_CONTRACT_VERSION,
  decisionTimeIdentityContent,
  mtfTipUsableUtcSec,
  deriveDeepTechnicalDecisionTime,
  primaryStructureUsableTimeSec,
} from "./decision-time.js";
import { mapDeepTechnicalTrendRegime } from "./map-regime-labels.js";
import { resolveValidatedDeepTechnicalIntelligencePolicy } from "./policies.js";
import type {
  HfmCapabilityStatus,
  HfmDeepTechnicalCapabilityMatrix,
  HfmDeepTechnicalEvidenceQuality,
  HfmDeepTechnicalTimeframeBundle,
  HfmDeepTechnicalTimeframeSnapshot,
  HfmDeepTechnicalTrendDirection,
  MifDeepTechnicalIntelligenceAssessment,
  MifDeepTechnicalIntelligencePolicy,
  MifDeepTechnicalStatus,
} from "./types.js";

export interface AssessMifDeepTechnicalIntelligenceInput {
  providerSymbol: string;
  primaryTimeframe: string;
  timeframeBundles: readonly HfmDeepTechnicalTimeframeBundle[];
  mtfRelationships?: MifMtfRelationshipsAssessment | null;
  instrument?: MifCanonicalInstrument | null;
  policy?: Partial<MifDeepTechnicalIntelligencePolicy> | null;
  assessmentTimestamp?: string;
  /** Correlation label only. It cannot replace the content-derived assessment identity. */
  assessmentId?: string;
  evaluationScope?: DtiEvaluationScope;
  /** Server-side authoritative market state. Never taken from an HTTP request body. */
  marketContext?: HfmDtiMarketContext | null;
}

function idHash(parts: Record<string, unknown>): string {
  return createHash("sha256").update(stableSerialize(parts)).digest("hex");
}

function historicalCutoffSec(scope: DtiEvaluationScope, assessmentTimestamp: string): number | null {
  if (scope !== "HISTORICAL_AS_OF") return null;
  const parsed = Date.parse(assessmentTimestamp) / 1000;
  return Number.isFinite(parsed) ? parsed : null;
}

function pressureDir(
  side: string | null | undefined,
): HfmDeepTechnicalTrendDirection {
  const s = String(side || "").toUpperCase();
  if (s === "BUYERS_DOMINANT") return "BULLISH";
  if (s === "SELLERS_DOMINANT") return "BEARISH";
  if (s === "BALANCED") return "NEUTRAL";
  if (s === "MIXED") return "MIXED";
  return "UNKNOWN";
}

function momentumDir(
  d: string | null | undefined,
): HfmDeepTechnicalTrendDirection {
  const u = String(d || "").toUpperCase();
  if (u === "UP" || u === "BULLISH") return "BULLISH";
  if (u === "DOWN" || u === "BEARISH") return "BEARISH";
  if (u === "FLAT" || u === "NEUTRAL") return "NEUTRAL";
  return "UNKNOWN";
}

function patternDirFromChart(
  chart: HfmDeepTechnicalTimeframeBundle["chartPatterns"],
): HfmDeepTechnicalTrendDirection {
  if (!chart || chart.status === "INSUFFICIENT_DATA" || chart.status === "BLOCKED") {
    return "UNKNOWN";
  }
  const pats = chart.detections ?? [];
  const confirmed = pats.filter((p) => {
    const life = String(p.lifecycle || "").toUpperCase();
    return life === "CONFIRMED" && p.confirmation?.met === true;
  });
  const dirOf = (p: (typeof pats)[number]): string => {
    const d = String(p.confirmation?.direction || "").toUpperCase();
    if (d === "BULLISH" || d === "BEARISH") return d;
    return "";
  };
  const uniqueGroups = new Set<string>();
  const bulls = confirmed.filter((p) => {
    const group = p.correlationGroupId ?? p.detectionIdentity;
    if (uniqueGroups.has(`B:${group}`)) return false;
    if (dirOf(p) !== "BULLISH") return false;
    uniqueGroups.add(`B:${group}`);
    return true;
  }).length;
  const bears = confirmed.filter((p) => {
    const group = p.correlationGroupId ?? p.detectionIdentity;
    if (uniqueGroups.has(`S:${group}`)) return false;
    if (dirOf(p) !== "BEARISH") return false;
    uniqueGroups.add(`S:${group}`);
    return true;
  }).length;
  if (bulls > 0 && bears > 0 && bulls === bears) return "MIXED";
  if (bulls > bears) return "BULLISH";
  if (bears > bulls) return "BEARISH";
  return "UNKNOWN";
}

function levelsDir(): HfmDeepTechnicalTrendDirection {
  // Levels and liquidity remain contextual. They do not inherit structure bias as an independent vote.
  return "UNKNOWN";
}

function snapshotFromBundle(
  bundle: HfmDeepTechnicalTimeframeBundle,
  providerSymbol: string,
  at: string,
  scope: DtiEvaluationScope,
): HfmDeepTechnicalTimeframeSnapshot {
  // P12-F011: only a verified, symbol/timeframe-bound Unified assessment is referenced by id.
  const unifiedState = bundle.unified
    ? verifyUnifiedAssessment(bundle.unified, { symbol: providerSymbol, timeframe: bundle.timeframe })
    : null;
  const tip = bundle.tipCandleState
    ?? (bundle.integrity as { tipCandleState?: typeof bundle.tipCandleState } | null | undefined)?.tipCandleState
    ?? null;
  const incomplete =
    bundle.marketStructure?.status === "INSUFFICIENT_DATA"
    || bundle.regime?.status === "INSUFFICIENT_DATA";
  const mapped = mapDeepTechnicalTrendRegime({
    regime: bundle.regime,
    marketStructure: bundle.marketStructure,
    momentum: bundle.momentum,
  });
  const missing: string[] = [];
  if (!bundle.marketStructure) missing.push("marketStructure");
  if (!bundle.regime) missing.push("regime");
  if (!fibonacciApplicability(bundle, providerSymbol, at, scope).eligible) missing.push("fibonacci");
  if (!bundle.buyerSellerPressure) missing.push("buyerSellerPressure");

  const available = !!(bundle.marketStructure || bundle.regime || bundle.momentum);
  const stale = tip === "STALE";
  const quality = bundle.integrity?.status
    ?? bundle.marketStructure?.status
    ?? bundle.regime?.status
    ?? "MISSING";

  return {
    timeframe: String(bundle.timeframe || "").toUpperCase(),
    available,
    stale,
    tipCandleState: tip ?? null,
    candleStatus: mapCanonicalCandleStatus(tip, { incompleteHistory: !!incomplete && !available }),
    dataQuality: String(quality),
    trendDirection: mapped.direction,
    trendStrength: mapped.strength,
    regimeLabel: mapped.label,
    structureBias: bundle.marketStructure?.bias ?? null,
    structureAssessmentId: bundle.marketStructure?.assessmentId ?? null,
    supportResistanceAssessmentId: bundle.supportResistance?.assessmentId ?? null,
    liquidityAssessmentId: bundle.liquidityReference?.assessmentId ?? null,
    momentumAssessmentId: bundle.momentum?.assessmentId ?? null,
    fibonacciEvidence: bundle.fibonacci?.evidence,
    fibonacciAssessmentId: bundle.fibonacci?.assessmentId ?? null,
    chartPatternAssessmentId: bundle.chartPatterns?.assessmentId ?? null,
    harmonicAssessmentId: bundle.harmonic?.assessmentId ?? null,
    // P13-F037: effective eligibility for this DTI context; source eligibility stays in applicability.
    harmonicEvidence: bundle.harmonic
      ? projectHarmonicEvidenceForConsumer(bundle.harmonic, harmonicApplicability(bundle, providerSymbol, at, scope).consumer!)
      : null,
    unifiedEvidence: projectTypedUnifiedEvidence(bundle.unified, { symbol: providerSymbol, timeframe: bundle.timeframe }),
    unifiedAssessmentId: unifiedState?.verified ? bundle.unified?.assessmentId ?? null : null,
    pressureAssessmentId: bundle.buyerSellerPressure?.assessmentId ?? null,
    pressureDominantSide: bundle.buyerSellerPressure?.dominantSide ?? null,
    pressureDataClassification: bundle.buyerSellerPressure?.dataClassification ?? null,
    candlestickPatternIds: [...(bundle.candlestickPatternIds ?? [])],
    supportingNotes: [
      mapped.label !== "INSUFFICIENT_DATA" ? `regime=${mapped.label}` : "",
      bundle.marketStructure?.bias ? `structure=${bundle.marketStructure.bias}` : "",
    ].filter(Boolean),
    conflictingNotes: [],
    missingInputs: missing,
    limitations: [
      "orchestrator references existing engines — does not recompute structure/fib/patterns",
      "pressure remains INFERRED/PROXY when classified as such by Phase 05",
      "Elliott Wave NOT_IMPLEMENTED",
      "MACD/ADX/Bollinger NOT_IMPLEMENTED in MIF momentum",
    ],
  };
}

function capabilityMatrix(
  symbol: string, at: string,
  primary: HfmDeepTechnicalTimeframeBundle | null,
  scope: DtiEvaluationScope,
): { matrix: HfmDeepTechnicalCapabilityMatrix; reasons: Record<string, string[]>; harmonicOutcome: "CONFIRMED" | "NO_MATCH" | "WITHHELD" | "UNAVAILABLE" } {
  if (!primary) {
    return {
      matrix: {
        marketStructure: "INSUFFICIENT_DATA",
        trendRegime: "INSUFFICIENT_DATA",
        supportResistance: "INSUFFICIENT_DATA",
        supplyDemandZones: "PARTIALLY_IMPLEMENTED",
        liquidity: "INSUFFICIENT_DATA",
        fibonacci: "INSUFFICIENT_DATA",
        candlestickPatterns: "IMPLEMENTED",
        chartPatterns: "INSUFFICIENT_DATA",
        unifiedChartAnalysis: "INSUFFICIENT_DATA",
        harmonicPatterns: "INSUFFICIENT_DATA",
        elliottWave: "NOT_IMPLEMENTED",
        momentumRocRsi: "INSUFFICIENT_DATA",
        momentumMacdAdxBb: "NOT_IMPLEMENTED",
        buyerSellerPressure: "INSUFFICIENT_DATA",
        multiTimeframeAlignment: "IMPLEMENTED",
        technicalConfluence: "IMPLEMENTED",
      },
      reasons: {},
      harmonicOutcome: "UNAVAILABLE",
    };
  }
  const atSec = Math.floor(Date.parse(at) / 1000);
  const structure = structureApplicability(primary, symbol);
  const regime = regimeApplicability(primary, symbol);
  const sr = levelsApplicability(primary.supportResistance, symbol, primary.timeframe, primary, {
    contractId: "kwizera.mif.support-resistance.v1",
    contractVersion: "1.2.0",
    engineId: "mif-support-resistance",
    engineVersion: "1.2.0",
  });
  const liquidity = levelsApplicability(primary.liquidityReference, symbol, primary.timeframe, primary, {
    contractId: "kwizera.mif.liquidity-reference.v1",
    contractVersion: "1.2.2",
    engineId: "mif-liquidity-reference",
    engineVersion: "1.2.2",
  });
  const fib = fibonacciApplicability(primary, symbol, at, scope);
  const chart = chartPatternApplicability(primary, symbol);
  const unified = unifiedApplicability(primary, symbol);
  const harmonic = harmonicApplicability(primary, symbol, at, scope);
  const momentum = momentumApplicability(primary, symbol);
  const pressure = pressureApplicability(primary, symbol, atSec);
  return {
    matrix: {
      marketStructure: structure.capability,
      trendRegime: regime.capability,
      supportResistance: sr.capability,
      supplyDemandZones: "PARTIALLY_IMPLEMENTED",
      liquidity: liquidity.capability,
      fibonacci: fib.capability,
      candlestickPatterns: "IMPLEMENTED",
      chartPatterns: chart.applicable ? "REUSED_AND_VERIFIED" : chart.capability,
      unifiedChartAnalysis: !primary.unified ? "INSUFFICIENT_DATA" : unified.capability === "REUSED_AND_VERIFIED" || unified.reasons.includes("UNIFIED_UNVERIFIED")
        ? (unified.reasons.includes("UNIFIED_UNVERIFIED") ? "BLOCKED" : unified.capability)
        : unified.capability,
      harmonicPatterns: harmonic.capability,
      elliottWave: "NOT_IMPLEMENTED",
      momentumRocRsi: momentum.capability,
      momentumMacdAdxBb: "NOT_IMPLEMENTED",
      buyerSellerPressure: pressure.capability,
      multiTimeframeAlignment: "IMPLEMENTED",
      technicalConfluence: "IMPLEMENTED",
    },
    reasons: {
      marketStructure: structure.reasons,
      trendRegime: regime.reasons,
      supportResistance: sr.reasons,
      liquidity: liquidity.reasons,
      fibonacci: fib.reasons,
      chartPatterns: chart.reasons,
      unifiedChartAnalysis: unified.reasons,
      harmonicPatterns: harmonic.reasons,
      momentumRocRsi: momentum.reasons,
      buyerSellerPressure: pressure.reasons,
    },
    harmonicOutcome: harmonic.outcome,
  };
}

/**
 * Compose deep technical intelligence from existing HFM_MT5 assessments.
 */
export function assessMifDeepTechnicalIntelligence(
  input: AssessMifDeepTechnicalIntelligenceInput,
): MifDeepTechnicalIntelligenceAssessment {
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const primaryTimeframe = String(input.primaryTimeframe || "").trim().toUpperCase();
  const suppliedCutoff = typeof input.assessmentTimestamp === "string" && input.assessmentTimestamp.trim()
    ? input.assessmentTimestamp.trim()
    : null;
  const assessmentTimestamp = suppliedCutoff ?? new Date().toISOString();
  const policyCheck = resolveValidatedDeepTechnicalIntelligencePolicy(input.policy);
  const policy = policyCheck.policy;
  const instrument = input.instrument ?? null;
  const bundles = [...(input.timeframeBundles ?? [])];
  const evaluationScope: DtiEvaluationScope = input.evaluationScope === "HISTORICAL_AS_OF" ? "HISTORICAL_AS_OF" : "LIVE";
  const requestCorrelationId = typeof input.assessmentId === "string" && input.assessmentId.trim()
    ? input.assessmentId.trim()
    : null;

  const baseLimitations = [
    "Phase 06 orchestrator — reuses existing MIF engines; no second structure/S-R/Fib/pressure engine",
    "confluence directionalScore is NOT win probability or calibrated probability",
    "does not alone confirm or invalidate Phase 04 lifecycle states",
    "Elliott Wave NOT_IMPLEMENTED",
    "MACD/ADX/Bollinger NOT_IMPLEMENTED",
    "true aggressor-side order flow UNAVAILABLE on HFM MT5 path",
  ];

  const empty = (
    status: MifDeepTechnicalStatus,
    reason: string,
    missing: string[] = [],
  ): MifDeepTechnicalIntelligenceAssessment => {
    const id = idHash({ providerSymbol, primaryTimeframe, status, reason, pressureIndependenceSemantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS });
    return {
      contractId: MIF_DEEP_TECHNICAL_CONTRACT_ID,
      contractVersion: MIF_DEEP_TECHNICAL_CONTRACT_VERSION,
      scope: "phase06-deep-technical-intelligence",
      assessmentId: `dti:${id}`,
      inputIdentity: id,
      requestCorrelationId,
      evaluationScope,
      marketFreshness: classifyDeepTechnicalMarketFreshness({
        scope: evaluationScope,
        symbol: providerSymbol,
        assessmentTimestamp,
        unsupported: true,
      }),
      decisionIdentity: id,
      policyHash: policyCheck.policyHash,
      analyticalDirection: "WITHHELD",
      directionalConclusion: status === "INSUFFICIENT_DATA" ? "INSUFFICIENT_DATA" : "WITHHELD",
      agreementState: "INSUFFICIENT_DATA",
      withholdingReasons: [reason],
      decisionTimeContractVersion: MIF_DTI_DECISION_TIME_CONTRACT_VERSION,
      decisionTimeQualifications: [],
      latestRequiredUsableTimeSec: null,
      primaryStructureUsableTimeSec: null,
      decisionUsableTimeSec: null,
      latestContributingDirectionalEvidenceTimeSec: null,
      decisionTimeAuthority: "NO_APPLICABLE_USABLE_TIME",
      decisionTimeDependencies: [],
      decisionTimeLimitations: ["NO_APPLICABLE_DECISION_DEPENDENCY"],
      pressureIndependenceSemantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
      pressureIndependence: null,
      providerId: MIF_PROVIDER_ID,
      providerSymbol,
      primaryTimeframe,
      instrument,
      policyId: policy.policyId || MIF_DEEP_TECHNICAL_POLICY_ID,
      policyVersion: policy.policyVersion || MIF_DEEP_TECHNICAL_POLICY_VERSION,
      engineId: MIF_DEEP_TECHNICAL_ENGINE_ID,
      engineVersion: MIF_DEEP_TECHNICAL_ENGINE_VERSION,
      modelVersion: MIF_DEEP_TECHNICAL_MODEL_VERSION,
      assessmentTimestamp,
      status,
      provisional: false,
      overallTrendDirection: "UNKNOWN",
      overallTrendStrength: "UNAVAILABLE",
      overallRegimeLabel: "INSUFFICIENT_DATA",
      primarySnapshot: null,
      timeframeSnapshots: [],
      mtf: {
        alignment: "INSUFFICIENT_TIMEFRAME_DATA",
        higherTimeframeBias: "UNKNOWN",
        intermediateTimeframeBias: "UNKNOWN",
        lowerTimeframeBias: "UNKNOWN",
        mtfEngineRelation: null,
        mtfAssessmentId: null,
        framesEvaluated: [],
        framesMissing: [],
        conflictingTimeframes: [],
        notes: [reason],
        doesNotAverageConflictingFrames: true,
      },
      confluence: {
        grade: "INSUFFICIENT_DATA",
        directionalScore: null,
        bullishContribution: 0,
        bearishContribution: 0,
        families: [],
        sharedInputDependencies: [],
        explanation: reason,
        isWinProbability: false,
        isEventProbability: false,
        isCalibratedProbability: false,
        analyticalReferenceOnly: true,
      },
      capabilityMatrix: capabilityMatrix(providerSymbol, assessmentTimestamp, null, evaluationScope).matrix,
      evidenceQuality: "INSUFFICIENT_DATA",
      supportingEvidence: [],
      contradictingEvidence: [],
      missingInputs: missing,
      limitations: baseLimitations,
      sourceRefs: {
        mtfAssessmentId: null,
        primaryStructureId: null,
        primaryRegimeId: null,
        primaryPressureId: null,
        primaryUnifiedId: null,
      },
      diagnosticsSummary: reason,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isWinProbability: false,
      isEventProbability: false,
      isCalibratedProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      elliottWaveStatus: "NOT_IMPLEMENTED",
      macdAdxBollingerStatus: "NOT_IMPLEMENTED",
      analyticalTechnicalInformationOnly: true,
    };
  };

  if (!providerSymbol || !primaryTimeframe) {
    return empty("BLOCKED", "identity required", ["providerSymbol", "primaryTimeframe"]);
  }
  if (!policyCheck.ok) {
    return empty("BLOCKED", `invalid_policy:${policyCheck.reasons.join(",")}`, ["policy"]);
  }
  if (instrument && String(instrument.providerSymbol || "").trim().toUpperCase() !== providerSymbol) {
    return empty("BLOCKED", "instrument_symbol_mismatch", ["instrument"]);
  }
  if (!bundles.length) {
    return empty("INSUFFICIENT_DATA", "no_timeframe_bundles", ["timeframeBundles"]);
  }

  const snapshots = bundles.map((b) => snapshotFromBundle(b, providerSymbol, assessmentTimestamp, evaluationScope));
  const primaryMatches = bundles.filter((b) => String(b.timeframe).toUpperCase() === primaryTimeframe);
  if (primaryMatches.length === 0) {
    return empty("INSUFFICIENT_DATA", "mandatory_primary_timeframe_missing", ["primaryTimeframe"]);
  }
  if (primaryMatches.length > 1) {
    const identities = new Set(primaryMatches.map((b) => idHash({
      timeframe: b.timeframe,
      structure: b.marketStructure?.assessmentId ?? null,
      regime: b.regime?.assessmentId ?? null,
      momentum: b.momentum?.assessmentId ?? null,
      // Repeated identical evidence counts once; conflicting repeats cannot depend on order.
      pressure: b.buyerSellerPressure?.assessmentId ?? null,
      displacement: b.priceDisplacement?.assessmentId ?? null,
      harmonic: b.harmonic?.assessmentId ?? null,
      claims: Array.isArray(b.candleBodyDependencyClaims)
        ? b.candleBodyDependencyClaims.map((c) => stableSerialize(c ?? null)).sort()
        : b.candleBodyDependencyClaims ?? null,
    })));
    if (identities.size > 1) {
      return empty("BLOCKED", "conflicting_primary_timeframe_bundles", ["primaryTimeframe"]);
    }
  }
  const primaryBundle = primaryMatches[0]!;
  const primarySnapshot = snapshots.find((s) => s.timeframe === primaryTimeframe);
  if (!primarySnapshot) {
    return empty("INSUFFICIENT_DATA", "mandatory_primary_timeframe_missing", ["primaryTimeframe"]);
  }
  const foreignSource = bundles.some((bundle) => [
    bundle.integrity,
    bundle.marketStructure,
    bundle.regime,
    bundle.momentum,
    bundle.supportResistance,
    bundle.liquidityReference,
    bundle.buyerSellerPressure,
    bundle.chartPatterns,
    bundle.fibonacci,
    bundle.harmonic,
    bundle.unified,
  ].some((source) => {
    if (!source || typeof source !== "object") return false;
    const symbol = String((source as { providerSymbol?: string }).providerSymbol || "").trim().toUpperCase();
    const provider = String((source as { providerId?: string }).providerId || "").trim().toUpperCase();
    const timeframe = String((source as { timeframe?: string }).timeframe || "").trim().toUpperCase();
    return (symbol && symbol !== providerSymbol)
      || (provider && provider !== MIF_PROVIDER_ID)
      || (timeframe && timeframe !== String(bundle.timeframe).toUpperCase());
  }));
  if (foreignSource) {
    return empty("BLOCKED", "cross_symbol_or_provider_source", ["providerSymbol"]);
  }

  const mappedTrend = mapDeepTechnicalTrendRegime({
    regime: primaryBundle.regime,
    marketStructure: primaryBundle.marketStructure,
    momentum: primaryBundle.momentum,
  });

  const mtfMapped = mapDeepTechnicalMtfAlignment({
    mtf: input.mtfRelationships,
    minFrames: policy.minMtfFrames,
  });

  // Mixed, opposing, or insufficient alignment cannot cast a higher-timeframe vote.
  // A partial alignment with only one known band restates that band and is not independent MTF evidence.
  const mtfIndependence = evaluateDeepTechnicalMtfIndependence({
    mtf: input.mtfRelationships,
    higher: mtfMapped.higher,
    intermediate: mtfMapped.intermediate,
    lower: mtfMapped.lower,
    primaryTimeframe,
    historicalCutoff: evaluationScope === "HISTORICAL_AS_OF" ? assessmentTimestamp : null,
    tipUsableUtcSec: (tf, open) => mtfTipUsableUtcSec(
      bundles.find((b) => String(b.timeframe).toUpperCase() === tf), providerSymbol, open),
  });
  const knownMtfBands = mtfIndependence.independentBandCount;
  const mtfIndependent = knownMtfBands >= 2;
  const mtfDirection: HfmDeepTechnicalTrendDirection = !mtfIndependent
    ? "UNKNOWN"
    : mtfMapped.alignment === "FULL_BULLISH_ALIGNMENT"
      || mtfMapped.alignment === "PARTIAL_BULLISH_ALIGNMENT"
        ? "BULLISH"
        : mtfMapped.alignment === "FULL_BEARISH_ALIGNMENT"
          || mtfMapped.alignment === "PARTIAL_BEARISH_ALIGNMENT"
          ? "BEARISH"
          : "UNKNOWN";

  const structureDecision = structureApplicability(primaryBundle, providerSymbol);
  const regimeDecision = regimeApplicability(primaryBundle, providerSymbol);
  const momentumDecision = momentumApplicability(primaryBundle, providerSymbol);
  const pressureDecision = pressureApplicability(
    primaryBundle,
    providerSymbol,
    Math.floor(Date.parse(assessmentTimestamp) / 1000),
  );
  const chartDecision = chartPatternApplicability(primaryBundle, providerSymbol);
  const structureBias = String(primaryBundle.marketStructure?.bias || "").toUpperCase();
  const structureDirection: HfmDeepTechnicalTrendDirection = !structureDecision.eligible
    ? "UNKNOWN"
    : structureBias === "BULLISH"
      ? "BULLISH"
      : structureBias === "BEARISH"
        ? "BEARISH"
        : structureBias === "RANGING"
          ? "NEUTRAL"
          : "UNKNOWN";
  const regimeRaw = String(primaryBundle.regime?.direction || "").toUpperCase();
  const regimeDirection: HfmDeepTechnicalTrendDirection = !regimeDecision.eligible
    ? "UNKNOWN"
    : regimeRaw === "UP"
      ? "BULLISH"
      : regimeRaw === "DOWN"
        ? "BEARISH"
        : regimeRaw === "NEUTRAL"
          ? "NEUTRAL"
          : "UNKNOWN";
  const mtfStatus = String(input.mtfRelationships?.status || "").toUpperCase();
  const mtfApplicable = !!input.mtfRelationships
    && input.mtfRelationships.providerId === MIF_PROVIDER_ID
    && String(input.mtfRelationships.providerSymbol || "").trim().toUpperCase() === providerSymbol
    && !!mtfMapped.mtfAssessmentId
    && !!input.mtfRelationships.inputIdentity
    && (mtfStatus === "VALID" || mtfStatus === "WARNING");
  const pressure = primaryBundle.buyerSellerPressure;
  const eligiblePressure = pressureDecision.eligible ? pressure : null;
  const harmonicDecision = harmonicApplicability(primaryBundle, providerSymbol, assessmentTimestamp, evaluationScope);
  const confluenceInput: Parameters<typeof computeDeepTechnicalConfluence>[0] = {
    policy,
    structureDirection,
    structureIds: structureDecision.eligible && primaryBundle.marketStructure
      ? [primaryBundle.marketStructure.assessmentId]
      : [],
    regimeDirection,
    regimeIds: regimeDecision.eligible && primaryBundle.regime ? [primaryBundle.regime.assessmentId] : [],
    mtfDirection: mtfApplicable ? mtfDirection : "UNKNOWN",
    mtfIds: mtfApplicable && mtfMapped.mtfAssessmentId ? [mtfMapped.mtfAssessmentId] : [],
    levelsDirection: levelsDir(),
    levelsIds: [
      primaryBundle.supportResistance?.assessmentId,
      primaryBundle.liquidityReference?.assessmentId,
    ].filter((x): x is string => !!x),
    patternsDirection: chartDecision.eligible ? patternDirFromChart(primaryBundle.chartPatterns) : "UNKNOWN",
    patternsIds: [
      chartDecision.eligible ? primaryBundle.chartPatterns?.assessmentId : null,
      harmonicDecision.applicable ? primaryBundle.harmonic?.assessmentId : null,
      primarySnapshot.unifiedAssessmentId,
      primaryBundle.fibonacci?.assessmentId,
    ].filter((x): x is string => !!x),
    momentumDirection: momentumDecision.eligible ? momentumDir(primaryBundle.momentum?.direction) : "UNKNOWN",
    momentumIds: momentumDecision.eligible && primaryBundle.momentum ? [primaryBundle.momentum.assessmentId] : [],
    pressureDirection: eligiblePressure ? pressureDir(eligiblePressure.dominantSide) : "UNKNOWN",
    pressureIds: eligiblePressure ? [eligiblePressure.assessmentId] : [],
    pressureSharesCandleBodyGroup: true,
    regimeSharesStructureDirection:
      structureDecision.eligible
      && regimeDecision.eligible
      && (structureDirection === "BULLISH" || structureDirection === "BEARISH")
      && regimeDirection === structureDirection,
  };
  // P13-F035: only evidence owned by an already counted vote can deduplicate pressure.
  const pressurePlan = planDtiPressureIndependence({
    bundle: primaryBundle,
    symbol: providerSymbol,
    timeframe: primaryTimeframe,
    scope: evaluationScope,
    atSec: Math.floor(Date.parse(assessmentTimestamp) / 1000),
    decision: pressureDecision,
    directional: confluenceInput.pressureDirection === "BULLISH" || confluenceInput.pressureDirection === "BEARISH",
    priorVotes: computeDeepTechnicalConfluence(confluenceInput).families,
  });
  const confluence = computeDeepTechnicalConfluence({ ...confluenceInput, pressureExclusion: pressurePlan.skip });
  const pressureIndependence = pressurePlan.finish(confluence.families.find((f) => f.family === "BUYER_SELLER_PRESSURE"));

  const provisional = primarySnapshot.candleStatus === "FORMING_CANDLE"
    || primaryBundle.buyerSellerPressure?.provisional === true;

  let status: MifDeepTechnicalStatus = "VALID";
  if (provisional) status = "PROVISIONAL";
  if (primarySnapshot.dataQuality === "DEGRADED") status = "DEGRADED";
  if (primarySnapshot.dataQuality === "WARNING" && status === "VALID") status = "WARNING";
  if (
    mappedTrend.label === "INSUFFICIENT_DATA"
    && mtfMapped.alignment === "INSUFFICIENT_TIMEFRAME_DATA"
  ) {
    status = "INSUFFICIENT_DATA";
  }

  const countedDirs = confluence.families.filter((f) => f.counted).map((f) => f.direction);
  const bullVotes = countedDirs.filter((d) => d === "BULLISH").length;
  const bearVotes = countedDirs.filter((d) => d === "BEARISH").length;
  const countedDirection: HfmDeepTechnicalTrendDirection =
    bullVotes > 0 && bearVotes > 0
      ? "MIXED"
      : bullVotes > bearVotes
        ? "BULLISH"
        : bearVotes > bullVotes
          ? "BEARISH"
          : countedDirs.length
            ? "NEUTRAL"
            : "UNKNOWN";
  const analyticalDirection: HfmDeepTechnicalTrendDirection | "WITHHELD" =
    countedDirection === "BULLISH" || countedDirection === "BEARISH"
      ? countedDirection
      : countedDirs.length === 0
        ? "WITHHELD"
        : countedDirection;
  const directionalConclusion = analyticalDirection === "BULLISH" || analyticalDirection === "BEARISH"
    ? "SUPPORTED"
    : countedDirs.length === 0
      ? "INSUFFICIENT_DATA"
      : "WITHHELD";
  const reference = analyticalDirection === "BULLISH" || analyticalDirection === "BEARISH"
    ? analyticalDirection
    : null;

  const supporting: string[] = [];
  const contradicting: string[] = [];
  const bullishEvidence: string[] = [];
  const bearishEvidence: string[] = [];
  const omitted: string[] = [];
  for (const f of confluence.families) {
    if (f.counted) {
      const entry = `${f.family}:${f.direction}:${f.inputDependencyGroup}`;
      if (f.direction === "BULLISH") bullishEvidence.push(entry);
      if (f.direction === "BEARISH") bearishEvidence.push(entry);
      if (reference && f.direction === reference) supporting.push(entry);
      else if (reference && (f.direction === "BULLISH" || f.direction === "BEARISH")) contradicting.push(entry);
    }
    if (f.skipReason) omitted.push(`${f.family}:omitted:${f.skipReason}`);
  }
  // Contextual MTF conflicts are retained separately from counted opposing votes.
  const contextualConflicts = mtfMapped.conflictingTimeframes.length
    ? [`mtf_conflict:${mtfMapped.conflictingTimeframes.join(",")}`]
    : [];
  const pressureClass = primaryBundle.buyerSellerPressure?.dataClassification;
  if (pressureClass && pressureClass !== "DIRECTLY_MEASURED") {
    omitted.push(`pressure_classification=${pressureClass}`);
  }

  const independent = confluence.coverage?.independentDependencyGroupCount ?? 0;
  let evidenceQuality: HfmDeepTechnicalEvidenceQuality = "MODERATE";
  if (status === "INSUFFICIENT_DATA" || directionalConclusion === "INSUFFICIENT_DATA") evidenceQuality = "INSUFFICIENT_DATA";
  else if (status === "VALID" && confluence.grade === "STRONG" && independent >= 2 && directionalConclusion === "SUPPORTED") {
    evidenceQuality = "HIGH";
  } else if (confluence.grade === "INSUFFICIENT_DATA" || status === "DEGRADED" || independent < 2) {
    evidenceQuality = "LOW";
  }

  const missingInputs: string[] = [];
  if (!input.mtfRelationships) missingInputs.push("mtfRelationships");
  for (const s of snapshots) {
    for (const m of s.missingInputs) missingInputs.push(`${s.timeframe}:${m}`);
  }

  const marketFreshness = classifyDeepTechnicalMarketFreshness({
    scope: evaluationScope,
    symbol: providerSymbol,
    assessmentTimestamp,
    context: input.marketContext,
    candleStale: primarySnapshot.stale,
  });
  const mtfContent = deepTechnicalMtfIdentityContent(input.mtfRelationships);
  const capabilities = capabilityMatrix(providerSymbol, assessmentTimestamp, primaryBundle, evaluationScope);
  const decisionTime = deriveDeepTechnicalDecisionTime({
    providerSymbol,
    evaluationScope,
    mtfConflicts: mtfMapped.conflictingTimeframes,
    chartEligible: chartDecision.eligible,
    pressureEligible: pressureDecision.eligible,
    primaryTimeframe,
    primaryBundle,
    timeframeBundles: bundles,
    mtfRelationships: input.mtfRelationships,
    mtfApplicable,
    families: confluence.families,
    structureEligible: structureDecision.eligible,
    regimeEligible: regimeDecision.eligible,
    momentumEligible: momentumDecision.eligible,
    historicalCutoffSec: historicalCutoffSec(evaluationScope, assessmentTimestamp),
  });
  const id = idHash({
    marketFreshness: {
      classification: marketFreshness.classification,
      currentLiveEvidenceEligible: marketFreshness.currentLiveEvidenceEligible,
      limitations: marketFreshness.limitations,
    },
    mtfContent,
    mtfIndependence,
    supportingEvidence: supporting,
    contradictingEvidence: contradicting,
    contractId: MIF_DEEP_TECHNICAL_CONTRACT_ID,
    contractVersion: MIF_DEEP_TECHNICAL_CONTRACT_VERSION,
    engineVersion: MIF_DEEP_TECHNICAL_ENGINE_VERSION,
    policyHash: policyCheck.policyHash,
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    instrument: instrument?.providerSymbol ?? null,
    primaryTimeframe,
    evaluationScope,
    // Historical cutoff is a knowledge boundary. Live request time is not.
    cutoff: evaluationScope === "HISTORICAL_AS_OF"
      ? suppliedCutoff
      : decisionTime.decisionUsableTimeSec,
    model: MIF_DEEP_TECHNICAL_MODEL_VERSION,
    snaps: [...snapshots].sort((a, b) => a.timeframe.localeCompare(b.timeframe)).map((s) => {
      const bundle = bundles.find((b) => String(b.timeframe).toUpperCase() === s.timeframe);
      return {
        tf: s.timeframe,
        regime: s.regimeLabel,
        quality: bundle?.integrity?.status ?? null,
        qualityInput: bundle?.integrity?.inputIdentity ?? null,
        graph: bundle?.marketStructure?.canonicalSwingGraph?.graphIdentity ?? null,
        structureInput: bundle?.marketStructure?.inputIdentity ?? null,
        structureStatus: bundle?.marketStructure?.status ?? null,
        structureBias: bundle?.marketStructure?.bias ?? null,
        regimeStatus: bundle?.regime?.status ?? null,
        regimeDirection: bundle?.regime?.direction ?? null,
        momentumStatus: bundle?.momentum?.status ?? null,
        momentumDirection: bundle?.momentum?.direction ?? null,
        pressureStatus: bundle?.buyerSellerPressure?.status ?? null,
        chartStatus: bundle?.chartPatterns?.status ?? null,
        fibStatus: bundle?.fibonacci?.status ?? null,
        harmonicStatus: bundle?.harmonic?.status ?? null,
        sourceObservationDigest: bundle?.sourceObservationDigest ?? null,
        fibImpulse: bundle?.fibonacci?.evidence?.impulseId ?? null,
        fibRevision: bundle?.fibonacci?.evidence?.levelSetId ?? null,
        fibGraph: bundle?.fibonacci?.evidence?.graphIdentity ?? null,
        harmonicGraph: bundle?.harmonic?.evidence?.graphIdentity ?? null,
        harmonicGeometry: bundle?.harmonic?.evidence?.geometryId ?? null,
        // Live harmonic cutoff is the request instant. Historical knowledge is already bound by cutoff.
        harmonicCutoff: evaluationScope === "HISTORICAL_AS_OF"
          ? bundle?.harmonic?.evidence?.cutoff ?? null
          : null,
        harmonicDetections: bundle?.harmonic?.detections?.length ?? null,
      };
    }),
    mtf: {
      alignment: mtfMapped.alignment,
      higher: mtfMapped.higher,
      intermediate: mtfMapped.intermediate,
      lower: mtfMapped.lower,
      relation: mtfMapped.mtfEngineRelation,
    },
    momentumDirection: primaryBundle.momentum?.direction ?? null,
    structureStatus: primaryBundle.marketStructure?.status ?? null,
    regimeStatus: primaryBundle.regime?.status ?? null,
    votes: confluence.families.map((f) => ({
      family: f.family,
      direction: f.direction,
      counted: f.counted,
      group: f.inputDependencyGroup,
      weight: f.weight,
      skip: f.skipReason,
    })),
    score: confluence.directionalScore,
    grade: confluence.grade,
    coverage: confluence.coverage ?? null,
    analyticalDirection,
    capabilities: capabilities.matrix,
    harmonicOutcome: capabilities.harmonicOutcome,
    pressureIndependence: pressureIndependenceIdentityContent(pressureIndependence),
    harmonicApplicability: [...snapshots].sort((a, b) => a.timeframe.localeCompare(b.timeframe)).map((s) => {
      const app = s.harmonicEvidence?.applicability;
      return app ? [s.timeframe, app.contract, app.applicable, app.effectiveEligible, app.directionalUse, app.withholdingReasons] : null;
    }),
    latestRequiredUsableTimeSec: decisionTime.latestRequiredUsableTimeSec,
    decisionTime: decisionTimeIdentityContent(decisionTime),
    primaryStructureUsableTimeSec: primaryStructureUsableTimeSec(primaryBundle.marketStructure),
    // Upstream assessment IDs that hash the live request instant are correlation labels, not content identity.
    unifiedContent: primarySnapshot.unifiedEvidence?.verified ? {
      status: primarySnapshot.unifiedEvidence.status,
      eligible: primarySnapshot.unifiedEvidence.eligible,
      graphIdentity: primarySnapshot.unifiedEvidence.graphIdentity,
      qualityInputIdentity: primarySnapshot.unifiedEvidence.qualityInputIdentity,
      usableUtc: primarySnapshot.unifiedEvidence.usableUtc,
      fibonacciImpulseId: primarySnapshot.unifiedEvidence.fibonacciImpulseId,
      grade: primarySnapshot.unifiedEvidence.grade,
      policyDigest: primarySnapshot.unifiedEvidence.policyDigest,
      uniqueRelationshipCount: primarySnapshot.unifiedEvidence.uniqueRelationshipCount,
      eligibleUniqueCount: primarySnapshot.unifiedEvidence.eligibleUniqueCount,
      outcome: primarySnapshot.unifiedEvidence.semantics?.outcome ?? null,
      reasons: [...(primarySnapshot.unifiedEvidence.reasons ?? [])].sort(),
    } : null,
    // Unified inputIdentity hashes the request instant, including historical HTTP requests.
    // Material unified content is already bound above; the request label stays provenance only.
    unifiedInput: null,
    chartPatternContent: primaryBundle.chartPatterns ? {
      status: primaryBundle.chartPatterns.status ?? null,
      graphIdentity: primaryBundle.chartPatterns.causalAuthority?.graphIdentity ?? null,
      eligible: primaryBundle.chartPatterns.causalAuthority?.eligible ?? null,
      usableUtc: primaryBundle.chartPatterns.causalAuthority?.usableUtc ?? null,
      detections: (primaryBundle.chartPatterns.causalAuthority?.detections ?? []).map((d) => ({
        detectionIdentity: d.detectionIdentity,
        patternType: d.patternType,
        lifecycle: d.lifecycle,
        direction: d.direction,
      })),
    } : null,
    // Chart-pattern authority ids also change across identical historical requests.
    // Detection content, graph, eligibility, and usable time remain in chartPatternContent.
    chartPatternAuthority: null,
  });

  return {
    contractId: MIF_DEEP_TECHNICAL_CONTRACT_ID,
    contractVersion: MIF_DEEP_TECHNICAL_CONTRACT_VERSION,
    scope: "phase06-deep-technical-intelligence",
    assessmentId: `dti:${id}`,
    inputIdentity: id,
    requestCorrelationId,
    evaluationScope,
    marketFreshness,
    decisionIdentity: id,
    policyHash: policyCheck.policyHash,
    analyticalDirection,
    directionalConclusion,
    agreementState: confluence.coverage?.agreementClassification ?? "INSUFFICIENT_DATA",
    capabilityReasons: capabilities.reasons,
    harmonicOutcome: capabilities.harmonicOutcome,
    omittedEvidence: omitted,
    latestRequiredUsableTimeSec: decisionTime.latestRequiredUsableTimeSec,
    decisionTimeContractVersion: decisionTime.decisionTimeContractVersion,
    decisionTimeQualifications: decisionTime.decisionTimeQualifications,
    primaryStructureUsableTimeSec: decisionTime.primaryStructureUsableTimeSec,
    decisionUsableTimeSec: decisionTime.decisionUsableTimeSec,
    latestContributingDirectionalEvidenceTimeSec: decisionTime.latestContributingDirectionalEvidenceTimeSec,
    decisionTimeAuthority: decisionTime.decisionTimeAuthority,
    decisionTimeDependencies: decisionTime.decisionTimeDependencies,
    decisionTimeLimitations: decisionTime.decisionTimeLimitations,
    sourceObservationDigest: primaryBundle.sourceObservationDigest ?? null,
    pressureIndependenceSemantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
    pressureIndependence,
    withholdingReasons: directionalConclusion === "SUPPORTED"
      ? (independent < 2 ? ["SINGLE_INDEPENDENT_SOURCE"] : [])
      : ["DIRECTIONAL_CONCLUSION_WITHHELD", ...(confluence.coverage?.limitationReasons ?? [])],
    providerId: MIF_PROVIDER_ID,
    providerSymbol,
    primaryTimeframe,
    instrument,
    policyId: policy.policyId || MIF_DEEP_TECHNICAL_POLICY_ID,
    policyVersion: policy.policyVersion || MIF_DEEP_TECHNICAL_POLICY_VERSION,
    engineId: MIF_DEEP_TECHNICAL_ENGINE_ID,
    engineVersion: MIF_DEEP_TECHNICAL_ENGINE_VERSION,
    modelVersion: MIF_DEEP_TECHNICAL_MODEL_VERSION,
    assessmentTimestamp,
    status,
    provisional,
    overallTrendDirection: analyticalDirection === "WITHHELD" ? "UNKNOWN" : analyticalDirection,
    overallTrendStrength: mappedTrend.strength,
    overallRegimeLabel: mappedTrend.label,
    primarySnapshot,
    timeframeSnapshots: snapshots,
    mtf: {
      alignment: mtfMapped.alignment,
      higherTimeframeBias: mtfMapped.higher,
      intermediateTimeframeBias: mtfMapped.intermediate,
      lowerTimeframeBias: mtfMapped.lower,
      mtfEngineRelation: mtfMapped.mtfEngineRelation,
      mtfAssessmentId: mtfMapped.mtfAssessmentId,
      framesEvaluated: mtfMapped.framesEvaluated,
      framesMissing: mtfMapped.framesMissing,
      conflictingTimeframes: mtfMapped.conflictingTimeframes,
      notes: mtfMapped.notes,
      doesNotAverageConflictingFrames: true,
    },
    confluence,
    capabilityMatrix: capabilities.matrix,
    evidenceQuality,
    supportingEvidence: supporting,
    contradictingEvidence: contradicting,
    bullishEvidence,
    bearishEvidence,
    contextualConflicts,
    missingInputs: [...new Set(missingInputs)],
    limitations: [...baseLimitations, ...contextualConflicts, ...mtfIndependence.reasons, ...marketFreshness.limitations, ...decisionTime.decisionTimeLimitations],
    sourceRefs: {
      mtfAssessmentId: mtfMapped.mtfAssessmentId,
      primaryStructureId: primaryBundle.marketStructure?.assessmentId ?? null,
      primaryRegimeId: primaryBundle.regime?.assessmentId ?? null,
      primaryPressureId: primaryBundle.buyerSellerPressure?.assessmentId ?? null,
      primaryUnifiedId: primarySnapshot.unifiedAssessmentId,
    },
    diagnosticsSummary:
      `status=${status}; trend=${mappedTrend.label}; mtf=${mtfMapped.alignment}; `
      + `confluence=${confluence.grade}; frames=${snapshots.length}`,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    isWinProbability: false,
    isEventProbability: false,
    isCalibratedProbability: false,
    doesNotConfirmOrInvalidateLifecycleAlone: true,
    elliottWaveStatus: "NOT_IMPLEMENTED",
    macdAdxBollingerStatus: "NOT_IMPLEMENTED",
    analyticalTechnicalInformationOnly: true,
  };
}
