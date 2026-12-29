import { awaitObservedSecond, loadFibCatalog } from "../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js";
import { deepTechnicalMarketContext } from "../../ai/market-data/mt5-hfm/mif/analysis/deep-technical-intelligence/market-freshness.js";
import { randomUUID } from "node:crypto";
import { pressureCurrentContext } from "../../ai/market-data/mt5-hfm/mif/analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { getHfmQuoteService } from "../../ai/market-data/mt5-hfm/quote-service.js";
/**
 * Phase 5D.5/5D.6/5D.7 — HFM_MT5 MIF Opportunity Detection Admin API (read-only / analytical).
 *
 * Primary surface: on-demand admin HTTP.
 * Optional worker: disabled by default; explicit enable required.
 *
 * POST /api/forex/providers/mt5-hfm/mif/opportunity-detection
 * GET  /api/forex/providers/mt5-hfm/mif/opportunity-detection/status
 * GET  /api/forex/providers/mt5-hfm/mif/runs/:runId
 * GET  /api/forex/providers/mt5-hfm/mif/candidates
 * GET  /api/forex/providers/mt5-hfm/mif/candidates/:candidateId
 * GET  /api/forex/providers/mt5-hfm/mif/candidates/:candidateId/history
 * POST /api/forex/providers/mt5-hfm/mif/candidates/:candidateId/lifecycle
 * POST /api/forex/providers/mt5-hfm/mif/candidates/:candidateId/observe
 * GET  /api/forex/providers/mt5-hfm/mif/outcomes
 * GET  /api/forex/providers/mt5-hfm/mif/outcomes/:evaluationId
 * GET  /api/forex/providers/mt5-hfm/mif/performance
 * POST /api/forex/providers/mt5-hfm/mif/historical-replay
 * GET  /api/forex/providers/mt5-hfm/mif/historical-replay/:runId
 * GET  /api/forex/providers/mt5-hfm/mif/storage/audit
 * POST /api/forex/providers/mt5-hfm/mif/ranking
 * GET  /api/forex/providers/mt5-hfm/mif/ranking
 * GET  /api/forex/providers/mt5-hfm/mif/ranking/:rankingRunId
 * POST /api/forex/providers/mt5-hfm/mif/evidence-intelligence
 * GET  /api/forex/providers/mt5-hfm/mif/evidence-intelligence/:assessmentId
 * POST /api/forex/providers/mt5-hfm/mif/probability
 * GET  /api/forex/providers/mt5-hfm/mif/probability
 * GET  /api/forex/providers/mt5-hfm/mif/probability/:assessmentId
 * POST /api/forex/providers/mt5-hfm/mif/calibration
 * GET  /api/forex/providers/mt5-hfm/mif/calibration/:calibrationRunId
 * POST /api/forex/providers/mt5-hfm/mif/ai-reasoning
 * GET  /api/forex/providers/mt5-hfm/mif/ai-reasoning
 * GET  /api/forex/providers/mt5-hfm/mif/ai-reasoning/:reasoningRunId
 * GET  /api/forex/providers/mt5-hfm/mif/research/datasets
 * GET  /api/forex/providers/mt5-hfm/mif/research/datasets/:datasetId
 * GET  /api/forex/providers/mt5-hfm/mif/research/datasets/:datasetId/bars
 * GET  /api/forex/providers/mt5-hfm/mif/research/export-jobs/:jobId
 * POST /api/forex/providers/mt5-hfm/mif/research/export
 * GET  /api/forex/providers/mt5-hfm/mif/research/timeframes
 * GET  /api/forex/providers/mt5-hfm/mif/research/coverage
 * POST /api/forex/providers/mt5-hfm/mif/research/analogues/reference
 * POST /api/forex/providers/mt5-hfm/mif/research/analogues/search
 * GET  /api/forex/providers/mt5-hfm/mif/research/analogues/searches
 * GET  /api/forex/providers/mt5-hfm/mif/research/analogues/searches/:searchId
 * GET  /api/forex/providers/mt5-hfm/mif/research/analogues/searches/:searchId/analogues
 * GET  /api/forex/providers/mt5-hfm/mif/research/analogues/searches/:searchId/analogues/:analogueId
 * POST /api/forex/providers/mt5-hfm/mif/prediction-outcome/snapshots
 * POST /api/forex/providers/mt5-hfm/mif/prediction-outcome/evaluate/historical
 * POST /api/forex/providers/mt5-hfm/mif/prediction-outcome/evaluate/live
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/outcomes
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/outcomes/:predictionId
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/performance
 * POST /api/forex/providers/mt5-hfm/mif/prediction-outcome/charts/evaluate
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/charts/evaluations
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/charts/evaluations/:evaluationId
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/charts/performance
 * GET  /api/forex/providers/mt5-hfm/mif/prediction-outcome/charts/calibration-census
 * POST /api/forex/providers/mt5-hfm/mif/backtesting/runs
 * GET  /api/forex/providers/mt5-hfm/mif/backtesting/runs
 * GET  /api/forex/providers/mt5-hfm/mif/backtesting/runs/:runId
 * GET  /api/forex/providers/mt5-hfm/mif/backtesting/runs/:runId/folds
 * GET  /api/forex/providers/mt5-hfm/mif/research-results
 * GET  /api/forex/providers/mt5-hfm/mif/research-results/:summaryId
 * GET  /api/forex/providers/mt5-hfm/mif/calibration/status
 * POST /api/forex/providers/mt5-hfm/mif/probability-freeze
 * GET  /api/forex/providers/mt5-hfm/mif/probability-freeze
 * GET  /api/forex/providers/mt5-hfm/mif/probability-freeze/:freezeId
 * POST /api/forex/providers/mt5-hfm/mif/calibration/walk-forward
 * GET  /api/forex/providers/mt5-hfm/mif/calibration/walk-forward
 * GET  /api/forex/providers/mt5-hfm/mif/calibration/walk-forward/:runId
 * GET  /api/forex/providers/mt5-hfm/mif/calibration/walk-forward/:runId/evidence
 * POST /api/forex/providers/mt5-hfm/mif/evidence-linkage
 * GET  /api/forex/providers/mt5-hfm/mif/evidence-linkage
 * GET/POST /api/forex/providers/mt5-hfm/mif/worker/*
 * GET  /api/forex/providers/mt5-hfm/mif/lifecycle-monitor/status
 * POST /api/forex/providers/mt5-hfm/mif/lifecycle-monitor/run-once
 * POST /api/forex/providers/mt5-hfm/mif/lifecycle-monitor/enable
 * POST /api/forex/providers/mt5-hfm/mif/lifecycle-monitor/disable
 * GET  /api/forex/providers/mt5-hfm/mif/lifecycle/transitions
 * POST /api/forex/providers/mt5-hfm/mif/buyer-seller-pressure
 * GET  /api/forex/providers/mt5-hfm/mif/buyer-seller-pressure/capability
 * POST /api/forex/providers/mt5-hfm/mif/deep-technical-intelligence
 * GET  /api/forex/providers/mt5-hfm/mif/deep-technical-intelligence/capability
 * POST /api/forex/providers/mt5-hfm/mif/external-market-intelligence
 * GET  /api/forex/providers/mt5-hfm/mif/external-market-intelligence/capability
 * POST /api/forex/providers/mt5-hfm/mif/strategy-research
 * GET  /api/forex/providers/mt5-hfm/mif/strategy-research/capability
 * POST /api/forex/providers/mt5-hfm/mif/research-reliability
 * GET  /api/forex/providers/mt5-hfm/mif/research-reliability/capability
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { assertAdminAccess, rolesFromHeaders, adminTokenFromHeaders } from "../../ai/admin-control-plane/admin-auth-boundary.js";
import { assertNoSecretsInMt5HfmPayload } from "../../ai/market-data/mt5-hfm/secrets-guard.js";
import {
  attachE4MifQualityRest,
  mergeE4QualityAttachment,
} from "../../ai/market-data/mt5-hfm/engine4/propagation/index.js";
import { fetchHfmHistoricalCandles } from "../../ai/market-data/mt5-hfm/historical-engine.js";
import {
  evaluateMifHttpAnalyticalGate,
  evaluateStoredMifClaimGate,
  mifAnalyticalRefusalBody,
  type MifHttpAnalyticalGate,
} from "../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { historicalBarsAsEvidence } from "../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-evidence-adapter.js";
import { admitNumericalObservations, parseConsumerAsOfSec } from "../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import {
  buildFundamentalsStatusPublic,
  buildHfmFundamentalsPackageForSnapshot,
  economicCalendarGateAvailability,
  getBackgroundRefreshEnabled,
  isEconomicCalendarLiveAllowed,
  normalizeSmtEvent,
} from "../../ai/market-data/mt5-hfm/fundamentals/index.js";
import {
  MIF_PRODUCTION_DEFAULT_TIMEFRAMES,
  MIF_PRODUCTION_INTEGRATION_CONTRACT_ID,
  MIF_PRODUCTION_PRIMARY_TIMEFRAME,
  MIF_PROVIDER_ID,
  MIF_RESEARCH_API_MAX_BAR_PAGE,
  MIF_RESEARCH_EXPORTABLE_TIMEFRAMES,
  adaptBuyerSellerPressureToEvidence,
  adaptDeepTechnicalIntelligenceToEvidence,
  adaptExternalMarketIntelligenceToEvidence,
  adaptStrategyResearchToEvidence,
  adaptResearchReliabilityToEvidence,
  adaptHfmHistoricalBars,
  assessMifBuyerSellerPressure,
  assessMifStrategyResearch,
  assessMifResearchReliability,
  assessMifCandlestickPatterns,
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  sourceObservationDigest,
  buildDtiSourceObservationAuthority,
  buildDtiCandleBodyBinding,
  guardStoredDeepTechnicalReadback,
  harmonicApplicability,
  narrowHarmonicApplicability,
  MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
  assessMifExternalMarketIntelligence,
  assessMifFibonacci,
  assessMifHarmonicPatterns,
  assessMifLiquidityReference,
  assessMifMarketRegime,
  assessMifMarketStructure,
  assessMifMomentum,
  assessMifMultiTimeframeRelationships,
  assessMifPriceDisplacement,
  assessMifSupportResistance,
  assessMifUnifiedChartAnalysis,
  assembleProductionMultiTimeframePressure,
  assessEvidenceIntelligence,
  assessProbabilityIntelligence,
  aggregateResearchResults,
  buildCalibrationRun,
  buildProbabilityFreeze,
  buildProbabilityFreezeRevision,
  buildResearchCoverageMatrix,
  classifyTimeframeLayer,
  computeOpportunityPerformanceStatistics,
  disableMifOdWorker,
  enableMifOdWorker,
  aggregatePredictionPerformance,
  buildAnalogueReferenceState,
  buildPredictionSnapshot,
  evaluatePredictionAgainstHistoricalArchive,
  evaluatePredictionAgainstLiveCopyRates,
  getMifAnalogueSearchStorage,
  getMifHistoricalResearchStorage,
  disableHfmLifecycleMonitorWorker,
  enableHfmLifecycleMonitorWorker,
  getAllowedLifecycleTransitions,
  getHfmLifecycleMonitorWorkerStatus,
  getMifOdWorkerStatus,
  getMifOpportunityStorage,
  isManualForceConfirmForbidden,
  runHfmLifecycleMonitorOnce,
  toSemanticLifecycleStage,
  getMifBacktestStorage,
  getMifPredictionOutcomeStorage,
  getMifProbabilityFreezeStorage,
  getMifResearchResultsStorage,
  getMifWfCalibrationStorage,
  getMifEvidenceLinkageStorage,
  runWalkForwardCalibration,
  buildEvidenceLinkage,
  isResearchExportExplicitlyEnabled,
  observeCandidateAgainstCandles,
  rankOpportunityCandidates,
  runAnalogueSearch,
  buildMifAiReasoningContext,
  runMifAiMarketReasoning,
  runMifBacktest,
  runMifHistoricalReplay,
  runMifHfmOpportunityPipelineLive,
  runResearchHistoricalExport,
  type MifCandidateLifecycleState,
  type MifCanonicalCandle,
  type MifDetectionEvidenceRef,
  type MifOpportunityCandidate,
  type MifProbabilityTargetEvent,
} from "../../ai/market-data/mt5-hfm/mif/index.js";
import {
  buildChartsCalibrationCensusFromStorage,
  buildChartsPerformanceAnalyticsFromStorage,
  evaluateChartsPredictionHistorical,
  getHfmChartsPredictionOutcomeStorage,
  scanReasoningPopulationCounts,
  validateAnalyticsFilters,
} from "../../ai/market-data/mt5-hfm/analysis/prediction-outcome/index.js";
import { evaluateHfmMt5ProviderIdentity } from "../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/provider-identity.js";
import {
  buildReasoningApplicabilityFingerprint,
  isArchivedReasoningApplicable,
} from "../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/reuse-applicability.js";
import { selectExactAdmittedObservations } from "../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";
import {
  MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
  MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
  MIF_AI_MARKET_REASONING_PROMPT_VERSION,
} from "../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/contracts.js";

const PREDICTION_OUTCOME_SAFETY = {
  placesOrders: false as const,
  mutatesBroker: false as const,
  acceptsForExecution: false as const,
  analyticalOutcomeOnly: true as const,
  doesNotApproveAiReasoning: true as const,
  isNotCalibratedProbability: true as const,
  notExecutable: true as const,
  autoWorker: false as const,
};

const BACKTEST_SAFETY = {
  placesOrders: false as const,
  mutatesBroker: false as const,
  acceptsForExecution: false as const,
  analyticalOutcomeOnly: true as const,
  doesNotApproveAiReasoning: true as const,
  isNotCalibratedProbability: true as const,
  costAdjusted: false as const,
  notExecutable: true as const,
  autoWorker: false as const,
  executionModel: "GROSS_OHLC_ANALYTICAL" as const,
};

const RESEARCH_RESULTS_SAFETY = {
  placesOrders: false as const,
  mutatesBroker: false as const,
  acceptsForExecution: false as const,
  doesNotApproveAiReasoning: true as const,
  isNotCalibratedProbability: true as const,
  descriptiveResearchOnly: true as const,
  costAdjusted: false as const,
  notExecutable: true as const,
  autoWorker: false as const,
  walkForwardCalibrated: false as const,
};

const PROBABILITY_FREEZE_SAFETY = {
  placesOrders: false as const,
  mutatesBroker: false as const,
  acceptsForExecution: false as const,
  doesNotApproveAiReasoning: true as const,
  isCalibratedProbability: false as const,
  isWalkForwardCalibrated: false as const,
  analyticalFreezeOnly: true as const,
  notExecutable: true as const,
};

type SendJson = (res: ServerResponse, status: number, data: unknown) => void;

function hitCandidate(stored: string | null, focus: string): boolean {
  return stored === focus;
}

const MAX_BODY = 8192;
/** Historical replay accepts bounded injected series (resource-capped server-side). */
const MAX_REPLAY_BODY = 512 * 1024;
const PATH_PREFIX = "/api/forex/providers/mt5-hfm/mif";

async function readJsonBodyBounded(
  req: IncomingMessage,
  maxBytes: number,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw Object.assign(new Error("Request body too large"), { code: "PAYLOAD_TOO_LARGE" });
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("JSON body must be an object");
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw Object.assign(
      new Error(err instanceof Error ? err.message : "invalid JSON"),
      { code: "BAD_JSON" },
    );
  }
}

function headersRecord(req: IncomingMessage): Record<string, string | string[] | undefined> {
  return req.headers as Record<string, string | string[] | undefined>;
}

function requireAdmin(
  req: IncomingMessage,
  res: ServerResponse,
  sendJson: SendJson,
  pathname: string,
): boolean {
  const decision = assertAdminAccess({
    roles: rolesFromHeaders(headersRecord(req)),
    adminToken: adminTokenFromHeaders(headersRecord(req)),
    path: pathname,
    adminApi: true,
    remoteAddress: req.socket.remoteAddress,
  });
  if (!decision.allowed) {
    sendJson(res, 403, {
      ok: false,
      error: { code: "ADMIN_FORBIDDEN", message: decision.reason },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return false;
  }
  return true;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY) {
      throw Object.assign(new Error("Request body too large"), { code: "PAYLOAD_TOO_LARGE" });
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function sendMifPolicyRefusal(
  res: ServerResponse,
  sendJson: SendJson,
  gate: MifHttpAnalyticalGate,
): void {
  sendJson(res, 422, mifAnalyticalRefusalBody(gate));
}

function refuseClaim(
  res: ServerResponse,
  sendJson: SendJson,
  gate: MifHttpAnalyticalGate,
): boolean {
  if (gate.outcome.allowed) return false;
  sendMifPolicyRefusal(res, sendJson, gate);
  return true;
}

/** Judge the historical dataset the handler is about to analyze. Missing evidence fails closed. */
async function refuseHistoricalDataset(
  res: ServerResponse,
  sendJson: SendJson,
  datasetId: string,
  version?: number,
): Promise<boolean> {
  const research = getMifHistoricalResearchStorage();
  const manifest = await research.getDatasetManifest(datasetId, version);
  if (!manifest) {
    return refuseClaim(
      res,
      sendJson,
      evaluateStoredMifClaimGate({
        symbol: "",
        dataQualityStatus: null,
        candleFormation: "unknown",
      }),
    );
  }
  const loaded = await research.getDatasetBars(manifest.datasetId, manifest.version);
  return refuseClaim(
    res,
    sendJson,
    evaluateMifHttpAnalyticalGate({
      symbol: manifest.instrument,
      timeframes: [manifest.timeframe],
      series: [
        {
          timeframe: manifest.timeframe,
          bars: historicalBarsAsEvidence(loaded?.bars ?? []),
        },
      ],
      evidenceKind: "historical",
    }),
  );
}

/**
 * @deprecated Prefer admittedClosedBarsFor + selectExactAdmittedObservations (P02-F001).
 * Timestamp-only membership can reselect a rejected revision sharing an open time.
 */
function closedTimesFor(gate: MifHttpAnalyticalGate, timeframe: string): Set<number> | null {
  if (!gate.outcome.enforcementActive) return null;
  const row = gate.closedSeries.find((s) => s.timeframe === timeframe.toUpperCase());
  return new Set(
    (row?.bars ?? [])
      .map((b) => b.time)
      .filter((t): t is number => typeof t === "number" && Number.isFinite(t)),
  );
}

function admittedClosedBarsFor(
  gate: MifHttpAnalyticalGate,
  timeframe: string,
): import("../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-eligibility.js").MifHttpBarEvidence[] | null {
  if (!gate.outcome.enforcementActive) return null;
  const row = gate.closedSeries.find((s) => s.timeframe === timeframe.toUpperCase());
  return row?.bars ?? [];
}

function publicResultPayload(result: Awaited<ReturnType<typeof runMifHfmOpportunityPipelineLive>>) {
  // Strip debug context if present; never expose internal secrets.
  const { _debugContext: _drop, ...safe } = result as typeof result & { _debugContext?: unknown };
  void _drop;
  const diag = result.dataQualityDiagnostics;
  const findingCodes = [
    ...(diag?.primaryFindingCodes ?? []),
    ...((diag?.perTimeframe ?? []).flatMap((t) => [...(t.findingCodes ?? [])])),
  ];
  const e4Attach = attachE4MifQualityRest({
    symbol: result.providerSymbol,
    sourceId: `hfm-mif:${result.requestId}`,
    timeframe: result.primaryTimeframe,
    assessment: {
      status: result.dataQualityStatus,
      assessmentId: result.requestId,
      inputIdentity: result.marketDataTimestamp ?? result.requestId,
      providerSymbol: result.providerSymbol,
      warningCodes: findingCodes.filter(Boolean),
      blockingCodes:
        result.dataQualityStatus === "BLOCKED" || result.dataQualityStatus === "MISSING"
          ? findingCodes.filter(Boolean)
          : [],
      findings: findingCodes.map((code) => ({
        code,
        severity:
          result.dataQualityStatus === "BLOCKED" || result.dataQualityStatus === "MISSING"
            ? "blocking"
            : "warning",
        message: `mif dataQuality ${code}`,
      })),
    },
    snapshotId: result.requestId,
  });
  const base = {
    ok:
      result.analysisStatus === "OK"
      || result.analysisStatus === "OK_EMPTY_CANDIDATES"
      || result.analysisStatus === "INSUFFICIENT_EVIDENCE"
      || result.analysisStatus === "PARTIAL_DEGRADED",
    ...safe,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalOnly: true,
    notExecutable: true,
  };
  const merged = mergeE4QualityAttachment(base, e4Attach);
  // The live gate already judged the candles this run consumed. Do not replace
  // that decision with the later assessment attachment.
  if (result.e4Policy) {
    return {
      ...merged,
      e4Policy: result.e4Policy,
      e4Quality: result.e4Quality ?? merged.e4Quality ?? null,
    };
  }
  return merged;
}

export async function handleMt5HfmMifApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  sendJson: SendJson,
): Promise<boolean> {
  if (!url.pathname.startsWith(PATH_PREFIX)) return false;

  if (!requireAdmin(req, res, sendJson, url.pathname)) return true;

  if (url.pathname === `${PATH_PREFIX}/opportunity-detection/status` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      contractId: MIF_PRODUCTION_INTEGRATION_CONTRACT_ID,
      defaultTimeframes: [...MIF_PRODUCTION_DEFAULT_TIMEFRAMES],
      primaryTimeframe: MIF_PRODUCTION_PRIMARY_TIMEFRAME,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
      analyticalOnly: true,
      surface: "admin-http",
      surfaceRationale:
        "On-demand admin API preferred over background worker to avoid uncontrolled polling on constrained VPS.",
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/opportunity-detection` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const code = (err as { code?: string }).code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: {
          code: code === "PAYLOAD_TOO_LARGE" ? "PAYLOAD_TOO_LARGE" : "BAD_REQUEST",
          message: err instanceof Error ? err.message : String(err),
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }

    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol is required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }

    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }

    const timeframes = Array.isArray(body.timeframes)
      ? body.timeframes.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
      : undefined;
    const primaryTimeframe =
      typeof body.primaryTimeframe === "string" ? body.primaryTimeframe.trim().toUpperCase() : undefined;
    const candleLimit =
      typeof body.candleLimit === "number" && Number.isFinite(body.candleLimit)
        ? body.candleLimit
        : undefined;
    const requestId =
      typeof body.requestId === "string" && body.requestId.trim()
        ? body.requestId.trim()
        : undefined;
    if ("persist" in body && typeof body.persist !== "boolean") {
      sendJson(res, 400, { ok: false, error: { code: "INVALID_PERSIST" } });
      return true;
    }
    // Analytical requests default to non-persisting. Explicit persist:true is required
    // and is accepted only on this already admin-authorized route.
    const persist = body.persist === true;
    const traceId = randomUUID();
    // Live OD analysis defaults to on-demand refresh (same as Pressure/DTI).
    // Explicit refresh:false remains allowed for cache-only display callers.
    const refresh = body.refresh !== false;

    console.info(
      JSON.stringify({
        event: "mif_od_analysis_started",
        traceId,
        persist,
        requestId: requestId ?? null,
        providerId: MIF_PROVIDER_ID,
        symbol,
        timeframes: timeframes ?? [...MIF_PRODUCTION_DEFAULT_TIMEFRAMES],
      }),
    );

    try {
      const result = await runMifHfmOpportunityPipelineLive({
        persist,
        requestId,
        providerId: MIF_PROVIDER_ID,
        providerSymbol: symbol,
        timeframes,
        primaryTimeframe,
        candleLimit,
        refresh,
      });

      const payload = {
        ...publicResultPayload(result),
        marketFreshness: result.deepTechnicalIntelligence?.marketFreshness ?? null,
        ...(!persist ? { traceId, persisted: result.persistence?.persisted === true } : {}),
        ...(result.e4PolicyDenied
          ? {
              ok: false,
              error: {
                code: "E4_POLICY_DENIED",
                message: result.e4Policy?.userExplanation ?? "Engine 4E denied new MIF work",
              },
              analyticalComputation: "skipped",
              persisted: false,
            }
          : {}),
      };
      assertNoSecretsInMt5HfmPayload(payload);

      console.info(
        JSON.stringify({
          event: "mif_od_analysis_completed",
          traceId,
          assessmentId: result.analysisTrace?.assessmentId ?? null,
          requestId: result.requestId,
          symbol: result.providerSymbol,
          analysisStatus: result.analysisStatus,
          candidateCount: result.candidateCount,
          dataQualityStatus: result.dataQualityStatus,
          detectorOutcomes: result.detection?.outcomes.map((o) => ({
            strategyId: o.strategyId,
            status: o.status,
          })),
        }),
      );

      const httpStatus =
        result.e4PolicyDenied
          ? 422
          : result.analysisStatus === "FAILED_VALIDATION"
          ? 400
          : result.analysisStatus === "FAILED_PROVIDER"
            || result.analysisStatus === "FAILED_UPSTREAM_DATA"
            ? 502
            : result.analysisStatus.startsWith("FAILED_")
              ? 500
              : 200;

      sendJson(res, httpStatus, payload);
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "mif_od_analysis_failed",
          symbol,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      sendJson(res, 500, {
        ok: false,
        error: {
          code: "PIPELINE_ERROR",
          message: err instanceof Error ? err.message : String(err),
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        doesNotApproveAiReasoning: true,
      });
    }
    return true;
  }

  // --- Persistence retrieval ---
  const runMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/runs\/([^/]+)$/.exec(url.pathname);
  if (runMatch && req.method === "GET") {
    const run = await getMifOpportunityStorage().getRun(decodeURIComponent(runMatch[1]!));
    if (!run) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "RUN_NOT_FOUND", message: "analysis run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = { ok: true, run, placesOrders: false, mutatesBroker: false, acceptsForExecution: false };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/candidates` && req.method === "GET") {
    const monitorableOnly = url.searchParams.get("monitorable") === "1"
      || url.searchParams.get("monitorable") === "true";
    const store = getMifOpportunityStorage();
    const listed = monitorableOnly
      ? await store.listMonitorableCandidates({
        providerSymbol: url.searchParams.get("symbol") ?? undefined,
        limit: Number(url.searchParams.get("limit") ?? 50) || 50,
        offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      })
      : await store.listCandidates({
        providerSymbol: url.searchParams.get("symbol") ?? undefined,
        strategyId: url.searchParams.get("strategyId") ?? undefined,
        direction: url.searchParams.get("direction") ?? undefined,
        lifecycleState: (url.searchParams.get("lifecycleState") as MifCandidateLifecycleState | null) ?? undefined,
        fromIso: url.searchParams.get("from") ?? undefined,
        toIso: url.searchParams.get("to") ?? undefined,
        limit: Number(url.searchParams.get("limit") ?? 50) || 50,
        offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      });
    const items = listed.items.map((c) => ({
      ...c,
      semanticLifecycleStage: toSemanticLifecycleStage(c.lifecycleState, c.outcomeKind),
      notABrokerOrder: true as const,
    }));
    const payload = {
      ok: true,
      ...listed,
      items,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const candMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/candidates\/([^/]+)$/.exec(url.pathname);
  if (candMatch && req.method === "GET") {
    const candidate = await getMifOpportunityStorage().getCandidate(decodeURIComponent(candMatch[1]!));
    if (!candidate) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "CANDIDATE_NOT_FOUND", message: "candidate not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = { ok: true, candidate, placesOrders: false, mutatesBroker: false, acceptsForExecution: false };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const histMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/candidates\/([^/]+)\/history$/.exec(url.pathname);
  if (histMatch && req.method === "GET") {
    const history = await getMifOpportunityStorage().getCandidateHistory(decodeURIComponent(histMatch[1]!));
    sendJson(res, 200, {
      ok: true,
      candidateId: decodeURIComponent(histMatch[1]!),
      history,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  const lifeMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/candidates\/([^/]+)\/lifecycle$/.exec(url.pathname);
  if (lifeMatch && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const toState = String(body.toState || "").trim() as MifCandidateLifecycleState;
    const reason = String(body.reason || "").trim();
    // Phase 04 — never allow public/manual force into CONFIRMED.
    if (isManualForceConfirmForbidden(toState)) {
      sendJson(res, 403, {
        ok: false,
        error: {
          code: "FORCE_CONFIRM_FORBIDDEN",
          message: "CONFIRMED requires observe/monitor evidence — manual force confirm is forbidden",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    if (!reason) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "MISSING_REASON", message: "reason code required for lifecycle transition" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const result = await getMifOpportunityStorage().transitionLifecycle({
      candidateId: decodeURIComponent(lifeMatch[1]!),
      toState,
      reason,
      notes: typeof body.notes === "string" ? body.notes : "",
      outcomeKind: (body.outcomeKind as never) ?? null,
    });
    sendJson(res, result.ok ? 200 : 400, {
      ok: result.ok,
      candidate: result.candidate,
      error: result.error ? { code: "LIFECYCLE_ERROR", message: result.error } : undefined,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5D.7: observe / outcomes / performance / replay ---
  const observeMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/candidates\/([^/]+)\/observe$/.exec(
    url.pathname,
  );
  if (observeMatch && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const candles = Array.isArray(body.closedCandles)
      ? (body.closedCandles as MifCanonicalCandle[])
      : [];
    const observeSymbol = String(body.symbol || body.providerSymbol || body.instrument || "").trim();
    const observeTf = String(body.timeframe || "M15");
    const observeGate = observeSymbol
      ? evaluateMifHttpAnalyticalGate({
          symbol: observeSymbol,
          timeframes: [observeTf],
          series: [{ timeframe: observeTf, bars: historicalBarsAsEvidence(candles) }],
          evidenceKind: "historical",
          mifNativeStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
        })
      : evaluateStoredMifClaimGate({
          symbol: "",
          dataQualityStatus: null,
          candleFormation: "unknown",
        });
    if (refuseClaim(res, sendJson, observeGate)) return true;
    const result = await observeCandidateAgainstCandles({
      candidateId: decodeURIComponent(observeMatch[1]!),
      closedCandles: candles,
      targetPrice: typeof body.targetPrice === "number" ? body.targetPrice : null,
      targetSide: (body.targetSide as "ABOVE" | "BELOW" | null) ?? null,
      invalidationPrice: typeof body.invalidationPrice === "number" ? body.invalidationPrice : null,
      invalidationSide: (body.invalidationSide as "ABOVE" | "BELOW" | null) ?? null,
      entryPrice: typeof body.entryPrice === "number" ? body.entryPrice : null,
      maxAgeBars: typeof body.maxAgeBars === "number" ? body.maxAgeBars : undefined,
      activationOpenTimeSec:
        typeof body.activationOpenTimeSec === "number" ? body.activationOpenTimeSec : null,
    });
    const payload = {
      ok: result.ok,
      lifecycleState: result.lifecycleState,
      outcomeKind: result.outcomeKind,
      evaluation: result.evaluation,
      error: result.error ? { code: "OBSERVE_ERROR", message: result.error } : undefined,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, result.ok ? 200 : 400, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/outcomes` && req.method === "GET") {
    const listed = await getMifOpportunityStorage().listOutcomeEvaluations({
      candidateId: url.searchParams.get("candidateId") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50) || 50,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    const payload = {
      ok: true,
      ...listed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const outcomeMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/outcomes\/([^/]+)$/.exec(
    url.pathname,
  );
  if (outcomeMatch && req.method === "GET") {
    const evaluation = await getMifOpportunityStorage().getOutcomeEvaluation(
      decodeURIComponent(outcomeMatch[1]!),
    );
    if (!evaluation) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "OUTCOME_NOT_FOUND", message: "outcome evaluation not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      evaluation,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/performance` && req.method === "GET") {
    const store = getMifOpportunityStorage();
    const listed = await store.listCandidates({
      providerSymbol: url.searchParams.get("symbol") ?? undefined,
      strategyId: url.searchParams.get("strategyId") ?? undefined,
      fromIso: url.searchParams.get("from") ?? undefined,
      toIso: url.searchParams.get("to") ?? undefined,
      limit: 500,
      offset: 0,
    });
    const evaluations = await store.listOutcomeEvaluations({ limit: 500, offset: 0 });
    const report = computeOpportunityPerformanceStatistics({
      candidates: listed.items,
      evaluations: evaluations.items,
      fromIso: url.searchParams.get("from"),
      toIso: url.searchParams.get("to"),
      groupBy: {
        strategyId: url.searchParams.get("strategyId") ?? undefined,
        providerSymbol: url.searchParams.get("symbol") ?? undefined,
        timeframe: url.searchParams.get("timeframe") ?? undefined,
        marketRegime: url.searchParams.get("regime") ?? undefined,
      },
    });
    const payload = {
      ok: true,
      performance: report,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/historical-replay` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, MAX_REPLAY_BODY);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const symbol = String(body.symbol || body.providerSymbol || "").trim().toUpperCase();
    const primaryTimeframe = String(body.primaryTimeframe || MIF_PRODUCTION_PRIMARY_TIMEFRAME)
      .trim()
      .toUpperCase();
    const series = Array.isArray(body.series) ? body.series : [];
    if (!symbol || !series.length) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "symbol and series[] required; replay uses injected HFM_MT5 historical bars only",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const replayGate = evaluateMifHttpAnalyticalGate({
      symbol,
      timeframes: series.map((s) => String((s as { timeframe?: string }).timeframe || "")),
      series: series.map((s) => {
        const row = s as {
          timeframe?: string;
          freshness?: string;
          bars?: Array<{
            time: number;
            open: number;
            high: number;
            low: number;
            close: number;
            isCurrent?: boolean;
            closed?: boolean;
            candleState?: string;
          }>;
        };
        return {
          timeframe: String(row.timeframe || ""),
          freshness: typeof row.freshness === "string" ? row.freshness : null,
          bars: (row.bars ?? []).map((b) => ({
            time: b.time,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            isCurrent: b.isCurrent === true,
            closed: b.closed === false ? false : b.closed === true ? true : null,
            candleState: typeof b.candleState === "string" ? b.candleState : null,
          })),
        };
      }),
      evidenceKind: "historical",
      capability: "mif_normal",
    });
    if (!replayGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, replayGate);
      return true;
    }
    const replaySeries = replayGate.outcome.enforcementActive
      ? replayGate.closedSeries
      : series;
    const run = runMifHistoricalReplay({
      providerSymbol: symbol,
      primaryTimeframe,
      series: replaySeries as never,
      fromTimeSec: typeof body.fromTimeSec === "number" ? body.fromTimeSec : null,
      toTimeSec: typeof body.toTimeSec === "number" ? body.toTimeSec : null,
      warmupBars: typeof body.warmupBars === "number" ? body.warmupBars : undefined,
      maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : undefined,
      stepBars: typeof body.stepBars === "number" ? body.stepBars : undefined,
    });
    await getMifOpportunityStorage().persistReplayRun(run);
    const payload = {
      ok: true,
      replay: run,
      e4Quality: replayGate.qualityWire,
      e4Policy: replayGate.outcome.wire,
      decision: replayGate.outcome.decision,
      candleFormation: replayGate.candleFormation,
      analyticalComputation: "executed",
      persisted: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      separatedFromLiveOutcomes: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const replayMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/historical-replay\/([^/]+)$/.exec(
    url.pathname,
  );
  if (replayMatch && req.method === "GET") {
    const replay = await getMifOpportunityStorage().getReplayRun(
      decodeURIComponent(replayMatch[1]!),
    );
    if (!replay) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "REPLAY_NOT_FOUND", message: "historical replay run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      replay,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      separatedFromLiveOutcomes: true,
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/storage/audit` && req.method === "GET") {
    const audit = await getMifOpportunityStorage().auditIntegrity();
    sendJson(res, 200, {
      ok: true,
      audit,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5F STEP 1: historical research (read-only archive) ---
  if (url.pathname === `${PATH_PREFIX}/research/coverage` && req.method === "GET") {
    const matrix = await buildResearchCoverageMatrix(getMifHistoricalResearchStorage());
    const payload = {
      ok: true,
      ...matrix,
      note: "codeSupported ≠ verifiedLive ≠ operationallyExportable ≠ actuallyArchived ≠ researchEligible",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research/timeframes` && req.method === "GET") {
    const tfParam = url.searchParams.get("timeframe");
    const payload = {
      ok: true,
      exportableTimeframes: [...MIF_RESEARCH_EXPORTABLE_TIMEFRAMES],
      layers: tfParam
        ? classifyTimeframeLayer(tfParam)
        : MIF_RESEARCH_EXPORTABLE_TIMEFRAMES.map((tf) => classifyTimeframeLayer(tf)),
      note: "Code-supported ≠ verified-live ≠ operationally exportable ≠ archived",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research/datasets` && req.method === "GET") {
    const store = getMifHistoricalResearchStorage();
    let entries = await store.listRegistry();
    const symbol = url.searchParams.get("symbol")?.trim().toUpperCase();
    const timeframe = url.searchParams.get("timeframe")?.trim().toUpperCase();
    const status = url.searchParams.get("status")?.trim().toUpperCase();
    if (symbol) entries = entries.filter((e) => e.instrument === symbol);
    if (timeframe) entries = entries.filter((e) => e.timeframe === timeframe);
    if (status) entries = entries.filter((e) => e.status === status);
    const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50));
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    const page = entries.slice(offset, offset + limit);
    const payload = {
      ok: true,
      datasets: page,
      total: entries.length,
      offset,
      limit,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const researchDatasetMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/datasets\/([^/]+)$/.exec(url.pathname);
  if (researchDatasetMatch && req.method === "GET") {
    const datasetId = decodeURIComponent(researchDatasetMatch[1]!);
    const versionRaw = url.searchParams.get("version");
    const version = versionRaw != null ? Number(versionRaw) : undefined;
    const store = getMifHistoricalResearchStorage();
    const manifest = await store.getDatasetManifest(
      datasetId,
      Number.isFinite(version) ? version : undefined,
    );
    if (!manifest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_NOT_FOUND", message: "research dataset not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const verify = url.searchParams.get("verify") === "1";
    const consistency = verify
      ? await store.verifyDatasetConsistency(datasetId, manifest.version)
      : null;
    const payload = {
      ok: true,
      manifest,
      researchEligibility: manifest.researchEligibility,
      consistency,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const researchBarsMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/datasets\/([^/]+)\/bars$/.exec(
      url.pathname,
    );
  if (researchBarsMatch && req.method === "GET") {
    const datasetId = decodeURIComponent(researchBarsMatch[1]!);
    const version = Number(url.searchParams.get("version") ?? 1);
    if (!Number.isFinite(version) || version < 1) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_VERSION", message: "version must be a positive integer" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    const limit = Math.min(
      MIF_RESEARCH_API_MAX_BAR_PAGE,
      Math.max(1, Number(url.searchParams.get("limit") ?? 100) || 100),
    );
    const page = await getMifHistoricalResearchStorage().getDatasetBars(datasetId, version, {
      offset,
      limit,
    });
    if (!page) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_BARS_NOT_FOUND", message: "research dataset bars not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = {
      ok: true,
      datasetId,
      version,
      bars: page.bars,
      total: page.total,
      offset,
      limit,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const researchJobMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/export-jobs\/([^/]+)$/.exec(url.pathname);
  if (researchJobMatch && req.method === "GET") {
    const jobId = decodeURIComponent(researchJobMatch[1]!);
    const job = await getMifHistoricalResearchStorage().getExportJob(jobId);
    if (!job) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "EXPORT_JOB_NOT_FOUND", message: "export job not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = {
      ok: true,
      job,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
      autoWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research/export` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    if (!isResearchExportExplicitlyEnabled()) {
      sendJson(res, 403, {
        ok: false,
        error: {
          code: "EXPORT_DISABLED",
          message:
            "research export is OFF by default; set KWIZERA_MIF_RESEARCH_EXPORT_ENABLED=1 for explicit admin export (no auto-worker)",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        researchReadOnly: true,
        autoWorker: false,
        exportEnabled: false,
      });
      return true;
    }
    const instrument = String(body.symbol || body.instrument || "").trim().toUpperCase();
    const timeframe = String(body.timeframe || "").trim().toUpperCase();
    if (!instrument || !timeframe) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "symbol/instrument and timeframe required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const result = await runResearchHistoricalExport({
      instrument,
      timeframe,
      requestedStartTimeSec:
        typeof body.requestedStartTimeSec === "number" ? body.requestedStartTimeSec : null,
      requestedEndTimeSec:
        typeof body.requestedEndTimeSec === "number" ? body.requestedEndTimeSec : null,
      maxPages: typeof body.maxPages === "number" ? body.maxPages : undefined,
      maxBars: typeof body.maxBars === "number" ? body.maxBars : undefined,
      resumeJobId: typeof body.resumeJobId === "string" ? body.resumeJobId : null,
      singlePage: body.singlePage === true,
      allowExport: true,
    });
    const payload = {
      ok: result.job.status !== "FAILED",
      job: result.job,
      manifest: result.manifest,
      candleCount: result.bars.length,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      researchReadOnly: true,
      autoWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, result.job.status === "FAILED" ? 400 : 200, payload);
    return true;
  }

  // --- Phase 5F STEP 2: historical analogue search (analytical, read-only) ---
  if (url.pathname === `${PATH_PREFIX}/research/analogues/reference` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const datasetId = String(body.datasetId || "").trim();
    const tipOpenTimeSec = Number(body.tipOpenTimeSec);
    const versionRaw = body.version != null ? Number(body.version) : undefined;
    if (!datasetId || !Number.isFinite(tipOpenTimeSec)) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "datasetId and tipOpenTimeSec required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const store = getMifHistoricalResearchStorage();
    const manifest = await store.getDatasetManifest(
      datasetId,
      Number.isFinite(versionRaw) ? versionRaw : undefined,
    );
    if (!manifest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_NOT_FOUND", message: "research dataset not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const page = await store.getDatasetBars(manifest.datasetId, manifest.version);
    if (!page) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_BARS_NOT_FOUND", message: "bars not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    if (
      await refuseHistoricalDataset(res, sendJson, manifest.datasetId, manifest.version)
    ) {
      return true;
    }
    const built = buildAnalogueReferenceState({
      manifest,
      bars: page.bars,
      tipOpenTimeSec,
      lookbackBars: typeof body.lookbackBars === "number" ? body.lookbackBars : undefined,
      warmupBars: typeof body.warmupBars === "number" ? body.warmupBars : undefined,
      eligibilityMode:
        typeof body.eligibilityMode === "string"
          ? (body.eligibilityMode as "PRICE_ACTION")
          : "PRICE_ACTION",
    });
    if (!built.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: built.code, message: built.message },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        analyticalOnly: true,
        doesNotApproveAiReasoning: true,
        similarityIsNotProbability: true,
      });
      return true;
    }
    const payload = {
      ok: true,
      reference: built.reference,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      doesNotApproveAiReasoning: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research/analogues/search` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 64 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: { code: code ?? "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const datasetId = String(body.datasetId || "").trim();
    const tipOpenTimeSec = Number(body.tipOpenTimeSec);
    if (!datasetId || !Number.isFinite(tipOpenTimeSec)) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "datasetId and tipOpenTimeSec required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const researchStore = getMifHistoricalResearchStorage();
    const versionRaw = body.version != null ? Number(body.version) : undefined;
    const manifest = await researchStore.getDatasetManifest(
      datasetId,
      Number.isFinite(versionRaw) ? versionRaw : undefined,
    );
    if (!manifest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_NOT_FOUND", message: "research dataset not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const page = await researchStore.getDatasetBars(manifest.datasetId, manifest.version);
    if (!page) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "DATASET_BARS_NOT_FOUND", message: "bars not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    if (await refuseHistoricalDataset(res, sendJson, manifest.datasetId, manifest.version)) {
      return true;
    }
    const built = buildAnalogueReferenceState({
      manifest,
      bars: page.bars,
      tipOpenTimeSec,
      lookbackBars: typeof body.lookbackBars === "number" ? body.lookbackBars : undefined,
      warmupBars: typeof body.warmupBars === "number" ? body.warmupBars : undefined,
      eligibilityMode:
        typeof body.eligibilityMode === "string"
          ? (body.eligibilityMode as "PRICE_ACTION")
          : "PRICE_ACTION",
    });
    if (!built.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: built.code, message: built.message },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        analyticalOnly: true,
        similarityIsNotProbability: true,
      });
      return true;
    }
    const paramsBody =
      body.params && typeof body.params === "object" && !Array.isArray(body.params)
        ? (body.params as Record<string, unknown>)
        : {};
    const corpusDatasetIds = Array.isArray(body.corpusDatasetIds)
      ? body.corpusDatasetIds.map((x) => String(x))
      : undefined;
    const search = await runAnalogueSearch({
      storage: researchStore,
      reference: built.reference,
      corpusDatasetIds,
      params: {
        maxDatasets: typeof paramsBody.maxDatasets === "number" ? paramsBody.maxDatasets : undefined,
        maxCandidatesScanned:
          typeof paramsBody.maxCandidatesScanned === "number"
            ? paramsBody.maxCandidatesScanned
            : undefined,
        maxResults: typeof paramsBody.maxResults === "number" ? paramsBody.maxResults : undefined,
        stride: typeof paramsBody.stride === "number" ? paramsBody.stride : undefined,
        timeoutMs: typeof paramsBody.timeoutMs === "number" ? paramsBody.timeoutMs : undefined,
        allowCrossInstrument: paramsBody.allowCrossInstrument === true,
        minFeatureCoverage:
          typeof paramsBody.minFeatureCoverage === "number"
            ? paramsBody.minFeatureCoverage
            : undefined,
      },
    });
    const persisted = await getMifAnalogueSearchStorage().persistSearch(search);
    const payload = {
      ok: true,
      search,
      persisted,
      note: "Similarity score is not a probability or trade recommendation.",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      doesNotApproveAiReasoning: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
      autoWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research/analogues/searches` && req.method === "GET") {
    const listed = await getMifAnalogueSearchStorage().listSearches({
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      limit: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50)),
    });
    const payload = {
      ok: true,
      ...listed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const analogueSearchMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/analogues\/searches\/([^/]+)$/.exec(
      url.pathname,
    );
  if (analogueSearchMatch && req.method === "GET") {
    const searchId = decodeURIComponent(analogueSearchMatch[1]!);
    const search = await getMifAnalogueSearchStorage().getSearch(searchId);
    if (!search) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "SEARCH_NOT_FOUND", message: "analogue search not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = {
      ok: true,
      search,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      doesNotApproveAiReasoning: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const analogueListMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/analogues\/searches\/([^/]+)\/analogues$/.exec(
      url.pathname,
    );
  if (analogueListMatch && req.method === "GET") {
    const searchId = decodeURIComponent(analogueListMatch[1]!);
    const search = await getMifAnalogueSearchStorage().getSearch(searchId);
    if (!search) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "SEARCH_NOT_FOUND", message: "analogue search not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 25) || 25));
    const page = search.analogues.slice(offset, offset + limit);
    const payload = {
      ok: true,
      searchId: search.searchId,
      status: search.status,
      statusReason: search.statusReason,
      analogues: page,
      total: search.analogues.length,
      offset,
      limit,
      suppressedCount: search.stats.candidatesSuppressed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const analogueOneMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research\/analogues\/searches\/([^/]+)\/analogues\/([^/]+)$/.exec(
      url.pathname,
    );
  if (analogueOneMatch && req.method === "GET") {
    const searchId = decodeURIComponent(analogueOneMatch[1]!);
    const analogueId = decodeURIComponent(analogueOneMatch[2]!);
    const search = await getMifAnalogueSearchStorage().getSearch(searchId);
    if (!search) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "SEARCH_NOT_FOUND", message: "analogue search not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const analogue =
      search.analogues.find((a) => a.analogueId === analogueId) ??
      search.suppressedAnalogues.find((a) => a.analogueId === analogueId);
    if (!analogue) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "ANALOGUE_NOT_FOUND", message: "analogue not found in search" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const payload = {
      ok: true,
      searchId: search.searchId,
      analogue,
      note: "outcome is separated from similarity; probability not computed in STEP 2",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      analyticalOnly: true,
      doesNotApproveAiReasoning: true,
      similarityIsNotProbability: true,
      researchReadOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 5F STEP 3: prediction outcome & performance (analytical only) ---
  if (url.pathname === `${PATH_PREFIX}/prediction-outcome/snapshots` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 64 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: { code: code ?? "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const snapshot = buildPredictionSnapshot({
      candidateId: String(body.candidateId || ""),
      reasoningRunId: body.reasoningRunId != null ? String(body.reasoningRunId) : null,
      evaluationId: body.evaluationId != null ? String(body.evaluationId) : null,
      analysisRunId: body.analysisRunId != null ? String(body.analysisRunId) : null,
      activationOpenTimeSec:
        body.activationOpenTimeSec != null ? Number(body.activationOpenTimeSec) : null,
      activationTimestamp:
        body.activationTimestamp != null ? String(body.activationTimestamp) : null,
      instrument: String(body.instrument || body.providerSymbol || ""),
      timeframe: String(body.timeframe || ""),
      direction: body.direction != null ? String(body.direction) : null,
      entryPrice: body.entryPrice != null ? Number(body.entryPrice) : null,
      targetPrice: body.targetPrice != null ? Number(body.targetPrice) : null,
      targetSide:
        body.targetSide === "ABOVE" || body.targetSide === "BELOW" ? body.targetSide : null,
      invalidationPrice: body.invalidationPrice != null ? Number(body.invalidationPrice) : null,
      invalidationSide:
        body.invalidationSide === "ABOVE" || body.invalidationSide === "BELOW"
          ? body.invalidationSide
          : null,
      invalidationConditions: Array.isArray(body.invalidationConditions)
        ? body.invalidationConditions.map((x) => String(x))
        : null,
      requiredConfirmations: Array.isArray(body.requiredConfirmations)
        ? body.requiredConfirmations.map((x) => String(x))
        : null,
      thesis: body.thesis != null ? String(body.thesis) : null,
      rationale: body.rationale != null ? String(body.rationale) : null,
      modelVersion: body.modelVersion != null ? String(body.modelVersion) : null,
      strategyVersion: body.strategyVersion != null ? String(body.strategyVersion) : null,
      strategyId: body.strategyId != null ? String(body.strategyId) : null,
      detectorId: body.detectorId != null ? String(body.detectorId) : null,
      sourceAnalysisIdentity:
        body.sourceAnalysisIdentity != null ? String(body.sourceAnalysisIdentity) : null,
    });
    if (snapshot.status !== "FROZEN") {
      sendJson(res, 400, {
        ok: false,
        error: { code: snapshot.invalidReason ?? "INVALID_SNAPSHOT", message: snapshot.invalidReason },
        snapshot,
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    if (
      refuseClaim(
        res,
        sendJson,
        evaluateStoredMifClaimGate({
          symbol: snapshot.instrument,
          dataQualityStatus:
            typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
          candleFormation:
            body.candleFormation === "forming" || body.candleFormation === "closed"
              ? body.candleFormation
              : "unknown",
        }),
      )
    ) {
      return true;
    }
    const persisted = await getMifPredictionOutcomeStorage().persistSnapshot(snapshot);
    if (!persisted.ok) {
      sendJson(res, 409, {
        ok: false,
        error: { code: persisted.code, message: persisted.message },
        snapshot,
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, snapshot, persisted, ...PREDICTION_OUTCOME_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (
    url.pathname === `${PATH_PREFIX}/prediction-outcome/evaluate/historical`
    && req.method === "POST"
  ) {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 64 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: { code: code ?? "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const datasetId = String(body.datasetId || "").trim();
    if (!datasetId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "datasetId required" },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    let snapshot;
    if (body.predictionId) {
      snapshot = await getMifPredictionOutcomeStorage().getSnapshot(String(body.predictionId));
      if (!snapshot) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "SNAPSHOT_NOT_FOUND", message: "prediction snapshot not found" },
          ...PREDICTION_OUTCOME_SAFETY,
        });
        return true;
      }
    } else {
      snapshot = buildPredictionSnapshot({
        candidateId: String(body.candidateId || ""),
        reasoningRunId: body.reasoningRunId != null ? String(body.reasoningRunId) : null,
        analysisRunId: body.analysisRunId != null ? String(body.analysisRunId) : null,
        activationOpenTimeSec:
          body.activationOpenTimeSec != null ? Number(body.activationOpenTimeSec) : null,
        instrument: String(body.instrument || body.providerSymbol || ""),
        timeframe: String(body.timeframe || ""),
        direction: body.direction != null ? String(body.direction) : null,
        entryPrice: body.entryPrice != null ? Number(body.entryPrice) : null,
        targetPrice: body.targetPrice != null ? Number(body.targetPrice) : null,
        targetSide:
          body.targetSide === "ABOVE" || body.targetSide === "BELOW" ? body.targetSide : null,
        invalidationPrice: body.invalidationPrice != null ? Number(body.invalidationPrice) : null,
        invalidationSide:
          body.invalidationSide === "ABOVE" || body.invalidationSide === "BELOW"
            ? body.invalidationSide
            : null,
        invalidationConditions: Array.isArray(body.invalidationConditions)
          ? body.invalidationConditions.map((x) => String(x))
          : null,
        modelVersion: body.modelVersion != null ? String(body.modelVersion) : null,
        strategyVersion: body.strategyVersion != null ? String(body.strategyVersion) : null,
      });
    }
    const horizons = Array.isArray(body.horizons)
      ? body.horizons.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
      : undefined;
    if (
      await refuseHistoricalDataset(
        res,
        sendJson,
        datasetId,
        body.version != null ? Number(body.version) : undefined,
      )
    ) {
      return true;
    }
    const result = await evaluatePredictionAgainstHistoricalArchive({
      snapshot,
      researchStorage: getMifHistoricalResearchStorage(),
      outcomeStorage: getMifPredictionOutcomeStorage(),
      datasetId,
      version: body.version != null ? Number(body.version) : undefined,
      expectedContentHash:
        body.expectedContentHash != null ? String(body.expectedContentHash) : null,
      horizons,
      persist: body.persist !== false,
    });
    if (!result.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: result.code, message: result.message },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      outcome: result.outcome,
      persisted: result.persisted,
      note: "Path metrics and level outcomes are distinct. Not calibrated probability.",
      ...PREDICTION_OUTCOME_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/prediction-outcome/evaluate/live` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 512 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: { code: code ?? "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const bars = Array.isArray(body.bars) ? body.bars : null;
    const brokerNowSec = Number(body.brokerNowSec);
    if (!bars || !Number.isFinite(brokerNowSec)) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "bars[] and brokerNowSec required for live CopyRates evaluation",
        },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    let snapshot;
    if (body.predictionId) {
      snapshot = await getMifPredictionOutcomeStorage().getSnapshot(String(body.predictionId));
      if (!snapshot) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "SNAPSHOT_NOT_FOUND", message: "prediction snapshot not found" },
          ...PREDICTION_OUTCOME_SAFETY,
        });
        return true;
      }
    } else {
      snapshot = buildPredictionSnapshot({
        candidateId: String(body.candidateId || ""),
        reasoningRunId: body.reasoningRunId != null ? String(body.reasoningRunId) : null,
        activationOpenTimeSec:
          body.activationOpenTimeSec != null ? Number(body.activationOpenTimeSec) : null,
        instrument: String(body.instrument || body.providerSymbol || ""),
        timeframe: String(body.timeframe || ""),
        direction: body.direction != null ? String(body.direction) : null,
        entryPrice: body.entryPrice != null ? Number(body.entryPrice) : null,
        targetPrice: body.targetPrice != null ? Number(body.targetPrice) : null,
        targetSide:
          body.targetSide === "ABOVE" || body.targetSide === "BELOW" ? body.targetSide : null,
        invalidationPrice: body.invalidationPrice != null ? Number(body.invalidationPrice) : null,
        invalidationSide:
          body.invalidationSide === "ABOVE" || body.invalidationSide === "BELOW"
            ? body.invalidationSide
            : null,
      });
    }
    const liveSymbol = String(
      (snapshot && "instrument" in snapshot ? snapshot.instrument : null)
      || body.instrument
      || body.providerSymbol
      || "",
    );
    const liveTf = String(
      (snapshot && "timeframe" in snapshot ? snapshot.timeframe : null) || body.timeframe || "M15",
    );
    const liveGate = evaluateMifHttpAnalyticalGate({
      symbol: liveSymbol,
      timeframes: [liveTf],
      series: [
        {
          timeframe: liveTf,
          bars: historicalBarsAsEvidence(
            bars.map((b) => {
              const row = b as Record<string, unknown>;
              return {
                time: Number(row.time),
                open: Number(row.open),
                high: Number(row.high),
                low: Number(row.low),
                close: Number(row.close),
                closed: row.isClosed === false ? false : row.isClosed === true ? true : null,
                candleState: typeof row.candleState === "string" ? row.candleState : null,
                openTimeUtc: typeof row.openTimeUtc === "number" ? row.openTimeUtc : null,
                brokerOpenTime: typeof row.brokerOpenTime === "number" ? row.brokerOpenTime : null,
                brokerUtcOffsetSec:
                  typeof row.brokerUtcOffsetSec === "number" ? row.brokerUtcOffsetSec : null,
                timestampNormalizationStatus:
                  typeof row.timestampNormalizationStatus === "string"
                    ? row.timestampNormalizationStatus
                    : null,
                availableAtUtcSec:
                  typeof row.availableAtUtcSec === "number" ? row.availableAtUtcSec : null,
                availableAt: row.availableAt ?? null,
                receivedAt: row.receivedAt ?? null,
              };
            }),
          ),
        },
      ],
      evidenceKind: "live",
      mifNativeStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
    });
    if (refuseClaim(res, sendJson, liveGate)) return true;
    const result = await evaluatePredictionAgainstLiveCopyRates({
      snapshot,
      bars: bars.map((b) => {
        const row = b as Record<string, unknown>;
        return {
          time: Number(row.time),
          open: Number(row.open),
          high: Number(row.high),
          low: Number(row.low),
          close: Number(row.close),
          tickVolume: row.tickVolume != null ? Number(row.tickVolume) : null,
          realVolume: row.realVolume != null ? Number(row.realVolume) : null,
          spread: row.spread != null ? Number(row.spread) : null,
          isClosed: row.isClosed !== false,
          candleState:
            row.candleState === "FORMING" || row.candleState === "CLOSED"
              ? row.candleState
              : "CLOSED",
          validationStatus: row.validationStatus === "rejected" ? "rejected" : "ok",
          provenance: row.provenance != null ? String(row.provenance) : undefined,
        };
      }),
      brokerNowSec,
      outcomeStorage: getMifPredictionOutcomeStorage(),
      sourceProvenance:
        body.sourceProvenance != null ? String(body.sourceProvenance) : "copyrates",
      snapshotId: body.snapshotId != null ? String(body.snapshotId) : null,
      sequenceId: body.sequenceId != null ? String(body.sequenceId) : null,
      horizons: Array.isArray(body.horizons)
        ? body.horizons.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
        : undefined,
      persist: body.persist !== false,
    });
    if (!result.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: result.code, message: result.message },
        liveMarketVerified: false,
        note: "Contract evaluation only; live-market verification may be pending",
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      outcome: result.outcome,
      persisted: result.persisted,
      liveMarketVerified: false,
      note: "Live adapter contract path. Live-market verification deferred when market closed.",
      ...PREDICTION_OUTCOME_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/prediction-outcome/outcomes` && req.method === "GET") {
    const listed = await getMifPredictionOutcomeStorage().listOutcomes({
      predictionId: url.searchParams.get("predictionId") ?? undefined,
      marketSourceMode: url.searchParams.get("marketSourceMode") ?? undefined,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      limit: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50)),
    });
    const payload = { ok: true, ...listed, ...PREDICTION_OUTCOME_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const predictionOutcomeMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/prediction-outcome\/outcomes\/([^/]+)$/.exec(
      url.pathname,
    );
  if (predictionOutcomeMatch && req.method === "GET") {
    const predictionId = decodeURIComponent(predictionOutcomeMatch[1]!);
    const latest = await getMifPredictionOutcomeStorage().getLatestOutcomeForPrediction(
      predictionId,
    );
    const all = await getMifPredictionOutcomeStorage().listOutcomesForPrediction(predictionId);
    if (!latest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "OUTCOME_NOT_FOUND", message: "no outcomes for predictionId" },
        ...PREDICTION_OUTCOME_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      predictionId,
      latest,
      revisions: all,
      note: "Multiple revisions are not independent predictions",
      ...PREDICTION_OUTCOME_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/prediction-outcome/performance` && req.method === "GET") {
    const dirRaw = url.searchParams.get("direction");
    const modeRaw = url.searchParams.get("marketSourceMode");
    const horizonRaw = url.searchParams.get("horizon");
    const summary = await aggregatePredictionPerformance({
      storage: getMifPredictionOutcomeStorage(),
      groupKey: {
        instrument: url.searchParams.get("instrument") || undefined,
        timeframe: url.searchParams.get("timeframe") || undefined,
        direction:
          dirRaw === "BUY" || dirRaw === "SELL" || dirRaw === "NEUTRAL" || dirRaw === "UNKNOWN"
            ? dirRaw
            : undefined,
        horizon: horizonRaw && Number.isFinite(Number(horizonRaw)) ? Number(horizonRaw) : undefined,
        modelVersion: url.searchParams.get("modelVersion") || undefined,
        strategyVersion: url.searchParams.get("strategyVersion") || undefined,
        marketSourceMode:
          modeRaw === "HISTORICAL_ARCHIVE" || modeRaw === "LIVE_COPYRATES" ? modeRaw : undefined,
        outcomeStatus: url.searchParams.get("outcomeStatus") || undefined,
        dateFromIso: url.searchParams.get("from") || undefined,
        dateToIso: url.searchParams.get("to") || undefined,
      },
    });
    await getMifPredictionOutcomeStorage().persistPerformanceSummary(
      summary,
      summary.summaryId,
    );
    const payload = { ok: true, summary, ...PREDICTION_OUTCOME_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- P8.C: Charts prediction outcome evaluation (on-demand, historical PIT only) ---
  if (
    url.pathname === `${PATH_PREFIX}/prediction-outcome/charts/evaluate`
    && req.method === "POST"
  ) {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 64 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: {
          code: code ?? "BAD_REQUEST",
          message: err instanceof Error ? err.message : String(err),
        },
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      });
      return true;
    }
    const predictionId = String(body.predictionId || "").trim();
    const datasetId = String(body.datasetId || "").trim();
    if (!predictionId || !datasetId) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "predictionId and datasetId required",
        },
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      });
      return true;
    }
    let entryZone: { low: number; high: number } | null = null;
    if (body.entryZone && typeof body.entryZone === "object") {
      const ez = body.entryZone as Record<string, unknown>;
      const low = ez.low != null ? Number(ez.low) : NaN;
      const high = ez.high != null ? Number(ez.high) : NaN;
      if (Number.isFinite(low) && Number.isFinite(high)) {
        entryZone = { low, high };
      }
    }
    const horizons = Array.isArray(body.horizons)
      ? body.horizons.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
      : undefined;
    if (
      await refuseHistoricalDataset(
        res,
        sendJson,
        datasetId,
        body.datasetVersion != null ? Number(body.datasetVersion) : undefined,
      )
    ) {
      return true;
    }
    const result = await evaluateChartsPredictionHistorical({
      researchStorage: getMifHistoricalResearchStorage(),
      predictionStorage: getMifPredictionOutcomeStorage(),
      chartsStorage: getHfmChartsPredictionOutcomeStorage(),
      request: {
        predictionId,
        datasetId,
        datasetVersion: body.datasetVersion != null ? Number(body.datasetVersion) : undefined,
        expectedContentHash:
          body.expectedContentHash != null ? String(body.expectedContentHash) : null,
        entryZone,
        scenarioId: body.scenarioId != null ? String(body.scenarioId) : null,
        setupFingerprint:
          body.setupFingerprint != null ? String(body.setupFingerprint) : null,
        evidencePackageId:
          body.evidencePackageId != null ? String(body.evidencePackageId) : null,
        scenarioPackageId:
          body.scenarioPackageId != null ? String(body.scenarioPackageId) : null,
        // P8.E F1: production never accepts client analyticalConfidence override.
        // Confidence is resolved server-side from reasoning store via analysisRunId.
        horizons,
        maxAgeBars: body.maxAgeBars != null ? Number(body.maxAgeBars) : undefined,
        persist: body.persist !== false,
      },
    });
    if (!result.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: result.code, message: result.message },
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      });
      return true;
    }
    const ev = result.evaluation;
    const payload = {
      ok: true,
      evaluationId: ev.evaluationId,
      predictionId: ev.predictionId,
      resultKind: ev.resultKind,
      entryTriggerStatus: ev.entryTrigger.status,
      realizedSignedRMultiple: ev.realizedSignedRMultiple,
      analyticalConfidence: ev.provenance.analyticalConfidence,
      confidenceSource: ev.provenance.confidenceSource ?? null,
      confidenceUnavailableReason: ev.provenance.confidenceUnavailableReason ?? null,
      mae: ev.mae,
      mfe: ev.mfe,
      pitManifestId: ev.provenance.pitManifestId,
      datasetContentHash: ev.provenance.datasetContentHash,
      persisted: result.persisted,
      created: result.created,
      evaluation: ev,
      note:
        "P8.C Charts historical evaluation. Analytical OHLC only — not broker account P&L. "
        + "Decisive win-rate excludes UNTRIGGERED/AMBIGUOUS/EXPIRED. No scheduled worker.",
      ...PREDICTION_OUTCOME_SAFETY,
      notBrokerAccountPnl: true,
      scheduledWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (
    url.pathname === `${PATH_PREFIX}/prediction-outcome/charts/evaluations`
    && req.method === "GET"
  ) {
    const predictionId = url.searchParams.get("predictionId");
    const store = getHfmChartsPredictionOutcomeStorage();
    if (predictionId) {
      const items = await store.listEvaluationsForPrediction(predictionId);
      const payload = {
        ok: true,
        predictionId,
        items,
        total: items.length,
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      };
      assertNoSecretsInMt5HfmPayload(payload);
      sendJson(res, 200, payload);
      return true;
    }
    const listed = await store.listAllEvaluations({
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      limit: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50)),
    });
    const payload = {
      ok: true,
      ...listed,
      ...PREDICTION_OUTCOME_SAFETY,
      notBrokerAccountPnl: true,
      scheduledWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const chartsEvalMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/prediction-outcome\/charts\/evaluations\/([^/]+)$/.exec(
      url.pathname,
    );
  if (chartsEvalMatch && req.method === "GET") {
    const evaluationId = decodeURIComponent(chartsEvalMatch[1]!);
    const evaluation = await getHfmChartsPredictionOutcomeStorage().getEvaluation(
      evaluationId,
    );
    if (!evaluation) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "EVALUATION_NOT_FOUND", message: "charts evaluation not found" },
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      });
      return true;
    }
    const payload = {
      ok: true,
      evaluation,
      ...PREDICTION_OUTCOME_SAFETY,
      notBrokerAccountPnl: true,
      scheduledWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (
    url.pathname === `${PATH_PREFIX}/prediction-outcome/charts/calibration-census`
    && req.method === "GET"
  ) {
    const census = await buildChartsCalibrationCensusFromStorage({
      storage: getHfmChartsPredictionOutcomeStorage(),
    });
    const payload = {
      ok: true,
      census,
      schemaVersion: census.schemaVersion,
      ...PREDICTION_OUTCOME_SAFETY,
      notBrokerAccountPnl: true,
      scheduledWorker: false,
      censusOnly: true,
      calibrated: false,
      note: census.note,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (
    url.pathname === `${PATH_PREFIX}/prediction-outcome/charts/performance`
    && req.method === "GET"
  ) {
    const validated = validateAnalyticsFilters({
      timeBasis: url.searchParams.get("timeBasis") ?? undefined,
      populationMode: url.searchParams.get("populationMode") ?? undefined,
      startUtc: url.searchParams.get("startUtc") ?? url.searchParams.get("from") ?? undefined,
      endUtc: url.searchParams.get("endUtc") ?? url.searchParams.get("to") ?? undefined,
      symbol: url.searchParams.get("symbol") ?? url.searchParams.get("instrument") ?? undefined,
      timeframe: url.searchParams.get("timeframe") ?? undefined,
      direction: url.searchParams.get("direction") ?? undefined,
      evaluatorVersion: url.searchParams.get("evaluatorVersion") ?? undefined,
      signedRPolicyVersion: url.searchParams.get("signedRPolicyVersion") ?? undefined,
      confidenceBucket: url.searchParams.get("confidenceBucket") ?? undefined,
    });
    if (!validated.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: validated.code, message: validated.message },
        ...PREDICTION_OUTCOME_SAFETY,
        notBrokerAccountPnl: true,
        scheduledWorker: false,
      });
      return true;
    }
    const includeReasoning = url.searchParams.get("includeReasoningCounts") !== "0";
    const reasoningCounts = includeReasoning
      ? await scanReasoningPopulationCounts({
          startUtc: validated.filters.startUtc,
          endUtc: validated.filters.endUtc,
        })
      : null;
    const summary = await buildChartsPerformanceAnalyticsFromStorage({
      storage: getHfmChartsPredictionOutcomeStorage(),
      filters: validated.filters,
      reasoningCounts,
    });
    // Preserve P8.C caller-injected overrides only when reasoning authority is unavailable
    // and the client explicitly supplies them (never label as authoritative).
    if (summary.reasoningCounts.authority !== "REASONING_STORE") {
      if (url.searchParams.get("totalCompletedAnalyses") != null) {
        (summary as { totalCompletedAnalyses: number | null }).totalCompletedAnalyses =
          Number(url.searchParams.get("totalCompletedAnalyses"));
        summary.warnings.push("CALLER_INJECTED_COMPLETED_ANALYSES_NOT_AUTHORITATIVE");
      }
      if (url.searchParams.get("noTradeSkipped") != null) {
        (summary as { noTradeSkipped: number | null }).noTradeSkipped =
          Number(url.searchParams.get("noTradeSkipped"));
        summary.warnings.push("CALLER_INJECTED_NO_TRADE_NOT_AUTHORITATIVE");
      }
      if (url.searchParams.get("waitingSkipped") != null) {
        (summary as { waitingSkipped: number | null }).waitingSkipped =
          Number(url.searchParams.get("waitingSkipped"));
        summary.warnings.push("CALLER_INJECTED_WAITING_NOT_AUTHORITATIVE");
      }
    }
    const payload = {
      ok: true,
      summary,
      schemaVersion: summary.schemaVersion,
      populationMode: summary.populationMode,
      timeBasis: summary.timeBasis,
      ...PREDICTION_OUTCOME_SAFETY,
      notBrokerAccountPnl: true,
      scheduledWorker: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 5F STEP 4: backtesting & walk-forward (gross OHLC analytical) ---
  if (url.pathname === `${PATH_PREFIX}/backtesting/runs` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, 64 * 1024);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      sendJson(res, code === "PAYLOAD_TOO_LARGE" ? 413 : 400, {
        ok: false,
        error: { code: code ?? "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        ...BACKTEST_SAFETY,
      });
      return true;
    }
    const datasetId = String(body.datasetId || "").trim();
    if (!datasetId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "datasetId required" },
        ...BACKTEST_SAFETY,
      });
      return true;
    }
    const mode =
      body.mode === "SINGLE_WINDOW" || body.mode === "WALK_FORWARD"
        ? body.mode
        : "WALK_FORWARD";
    if (
      await refuseHistoricalDataset(
        res,
        sendJson,
        datasetId,
        body.version != null ? Number(body.version) : undefined,
      )
    ) {
      return true;
    }
    const result = await runMifBacktest({
      researchStorage: getMifHistoricalResearchStorage(),
      backtestStorage: getMifBacktestStorage(),
      datasetId,
      version: body.version != null ? Number(body.version) : undefined,
      expectedContentHash:
        body.expectedContentHash != null ? String(body.expectedContentHash) : null,
      mode,
      warmupBars: typeof body.warmupBars === "number" ? body.warmupBars : undefined,
      maxSteps: typeof body.maxSteps === "number" ? body.maxSteps : undefined,
      stepBars: typeof body.stepBars === "number" ? body.stepBars : undefined,
      maxFolds: typeof body.maxFolds === "number" ? body.maxFolds : undefined,
      minOosSamples: typeof body.minOosSamples === "number" ? body.minOosSamples : undefined,
      timeoutMs: typeof body.timeoutMs === "number" ? body.timeoutMs : 60_000,
      persist: body.persist !== false,
      useValidation: body.useValidation !== false,
      horizons: Array.isArray(body.horizons)
        ? body.horizons.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0)
        : undefined,
      primaryMetric:
        body.primaryMetric === "OOS_LEVEL_TARGET_RATE"
        || body.primaryMetric === "OOS_PATH_FORWARD_RETURN_MEAN_H8"
        || body.primaryMetric === "OOS_GROSS_UNIT_EXPECTANCY"
          ? body.primaryMetric
          : undefined,
    });
    if (!result.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: result.code, message: result.message },
        ...BACKTEST_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      manifest: result.record.manifest,
      tipCount: result.record.tips.length,
      persisted: result.persisted,
      note: "Gross OHLC analytical backtest. Not cost-adjusted. Not broker performance. Not calibrated probability.",
      ...BACKTEST_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/backtesting/runs` && req.method === "GET") {
    const listed = await getMifBacktestStorage().listRuns({
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
      limit: Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20)),
    });
    const payload = { ok: true, ...listed, ...BACKTEST_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const backtestRunMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/backtesting\/runs\/([^/]+)$/.exec(url.pathname);
  if (backtestRunMatch && req.method === "GET") {
    const runId = decodeURIComponent(backtestRunMatch[1]!);
    const manifest = await getMifBacktestStorage().getManifest(runId);
    if (!manifest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "RUN_NOT_FOUND", message: "backtest run not found" },
        ...BACKTEST_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, manifest, ...BACKTEST_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const backtestFoldsMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/backtesting\/runs\/([^/]+)\/folds$/.exec(
      url.pathname,
    );
  if (backtestFoldsMatch && req.method === "GET") {
    const runId = decodeURIComponent(backtestFoldsMatch[1]!);
    const folds = await getMifBacktestStorage().getFolds(runId);
    if (!folds) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "RUN_NOT_FOUND", message: "backtest run not found" },
        ...BACKTEST_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, runId, folds, ...BACKTEST_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 5F STEP 5 Phase B: research results (bounded descriptive aggregation) ---
  if (url.pathname === `${PATH_PREFIX}/research-results` && req.method === "GET") {
    const generate = url.searchParams.get("generate") === "1";
    const filters = {
      symbol: url.searchParams.get("symbol"),
      timeframe: url.searchParams.get("timeframe"),
      datasetId: url.searchParams.get("datasetId"),
      backtestRunId: url.searchParams.get("backtestRunId"),
    };
    const store = getMifResearchResultsStorage();
    if (generate) {
      const summary = await aggregateResearchResults({ filters });
      const persisted = await store.persistSummary(summary);
      const payload = {
        ok: true,
        summary,
        persisted: persisted.ok ? { created: persisted.created } : { error: persisted },
        items: [summary],
        total: 1,
        ...RESEARCH_RESULTS_SAFETY,
        note: "DESCRIPTIVE — NOT A PROBABILITY. UNCALIBRATED. COST-ADJUSTED BACKTEST NOT AVAILABLE when cost incomplete.",
      };
      assertNoSecretsInMt5HfmPayload(payload);
      sendJson(res, 200, payload);
      return true;
    }
    const listed = await store.listSummaries({
      limit: Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20)),
      offset: Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0),
    });
    const payload = {
      ok: true,
      ...listed,
      ...RESEARCH_RESULTS_SAFETY,
      note: "Pass generate=1 for a bounded on-demand summary. Descriptive only; not calibrated probability.",
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const researchResultMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/research-results\/([^/]+)$/.exec(url.pathname);
  if (researchResultMatch && req.method === "GET") {
    const summaryId = decodeURIComponent(researchResultMatch[1]!);
    const summary = await getMifResearchResultsStorage().getSummary(summaryId);
    if (!summary) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "SUMMARY_NOT_FOUND", message: "research result summary not found" },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, summary, ...RESEARCH_RESULTS_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 5F STEP 5 Phase B: immutable probability freeze ---
  if (url.pathname === `${PATH_PREFIX}/probability-freeze` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, MAX_BODY);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: (err as { code?: string })?.code ?? "BAD_REQUEST",
          message: err instanceof Error ? err.message : "invalid body",
        },
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const assessmentId = String(body.assessmentId ?? "").trim();
    if (!assessmentId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "ASSESSMENT_ID_REQUIRED", message: "assessmentId is required" },
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const assessment = await getMifOpportunityStorage().getProbabilityAssessment(assessmentId);
    if (!assessment) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "ASSESSMENT_NOT_FOUND", message: "probability assessment not found" },
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const predictionId =
      body.predictionId != null && String(body.predictionId).trim()
        ? String(body.predictionId).trim()
        : null;
    let outcomeResolvedAt: string | null =
      body.outcomeResolvedAt != null && String(body.outcomeResolvedAt).trim()
        ? String(body.outcomeResolvedAt).trim()
        : null;
    if (predictionId && !outcomeResolvedAt) {
      const latest = await getMifPredictionOutcomeStorage().getLatestOutcomeForPrediction(
        predictionId,
      );
      if (latest?.levelOutcome?.evaluationTimestamp) {
        outcomeResolvedAt = latest.levelOutcome.evaluationTimestamp;
      } else if (latest?.computationTimestamp) {
        outcomeResolvedAt = latest.computationTimestamp;
      }
    }
    const supersedesFreezeId =
      body.supersedesFreezeId != null && String(body.supersedesFreezeId).trim()
        ? String(body.supersedesFreezeId).trim()
        : null;
    const freezeGate = evaluateStoredMifClaimGate({
      symbol: String((assessment as { providerSymbol?: string }).providerSymbol || ""),
      dataQualityStatus: (assessment as { dataQualityStatus?: string | null }).dataQualityStatus ?? null,
      candleFormation: "unknown",
      capability: "mif_normal",
    });
    if (!freezeGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, freezeGate);
      return true;
    }
    let built;
    if (supersedesFreezeId) {
      const prior = await getMifProbabilityFreezeStorage().getFreeze(supersedesFreezeId);
      if (!prior) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "PRIOR_FREEZE_NOT_FOUND", message: "supersedesFreezeId not found" },
          ...PROBABILITY_FREEZE_SAFETY,
        });
        return true;
      }
      built = buildProbabilityFreezeRevision({
        prior,
        assessment,
        revisionReason: String(body.revisionReason ?? "correction"),
        outcomeResolvedAt,
        sourceDatasetId:
          body.sourceDatasetId != null ? String(body.sourceDatasetId) : prior.sourceDatasetId,
        sourceDatasetVersion:
          body.sourceDatasetVersion != null
            ? Number(body.sourceDatasetVersion)
            : prior.sourceDatasetVersion,
        sourceContentHash:
          body.sourceContentHash != null
            ? String(body.sourceContentHash)
            : prior.sourceContentHash,
      });
    } else {
      built = buildProbabilityFreeze({
        assessment,
        predictionId,
        predictionAvailableAt:
          body.predictionAvailableAt != null
            ? String(body.predictionAvailableAt)
            : null,
        snapshotActivationAt:
          body.snapshotActivationAt != null
            ? String(body.snapshotActivationAt)
            : null,
        outcomeResolvedAt,
        sourceDatasetId:
          body.sourceDatasetId != null ? String(body.sourceDatasetId) : null,
        sourceDatasetVersion:
          body.sourceDatasetVersion != null ? Number(body.sourceDatasetVersion) : null,
        sourceContentHash:
          body.sourceContentHash != null ? String(body.sourceContentHash) : null,
      });
    }
    if (!built.ok) {
      sendJson(res, 400, {
        ok: false,
        error: { code: built.code, message: built.message },
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const persisted = await getMifProbabilityFreezeStorage().persistFreeze(built.freeze);
    if (!persisted.ok) {
      sendJson(res, 409, {
        ok: false,
        error: { code: persisted.code, message: persisted.message },
        freeze: built.freeze,
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      freeze: built.freeze,
      created: persisted.created,
      calibrationClaim: "NOT_CALIBRATED" as const,
      ...PROBABILITY_FREEZE_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/probability-freeze` && req.method === "GET") {
    const listed = await getMifProbabilityFreezeStorage().listFreezes({
      assessmentId: url.searchParams.get("assessmentId") ?? undefined,
      predictionId: url.searchParams.get("predictionId") ?? undefined,
      providerSymbol: url.searchParams.get("symbol") ?? undefined,
      limit: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50)),
      offset: Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0),
    });
    const payload = {
      ok: true,
      ...listed,
      ...PROBABILITY_FREEZE_SAFETY,
      note: "Frozen prediction-time probabilities are NOT calibrated probabilities.",
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const freezeMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/probability-freeze\/([^/]+)$/.exec(url.pathname);
  if (freezeMatch && req.method === "GET") {
    const freezeId = decodeURIComponent(freezeMatch[1]!);
    const freeze = await getMifProbabilityFreezeStorage().getFreeze(freezeId);
    if (!freeze) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "FREEZE_NOT_FOUND", message: "probability freeze not found" },
        ...PROBABILITY_FREEZE_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, freeze, ...PROBABILITY_FREEZE_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 5F STEP 5 Phase C: walk-forward-aware calibration (metrics-only) ---
  if (url.pathname === `${PATH_PREFIX}/calibration/walk-forward` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, MAX_BODY);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: (err as { code?: string })?.code ?? "BAD_REQUEST",
          message: err instanceof Error ? err.message : "invalid body",
        },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const backtestRunId = String(body.backtestRunId ?? "").trim();
    if (!backtestRunId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BACKTEST_RUN_ID_REQUIRED", message: "backtestRunId is required" },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const bt = getMifBacktestStorage();
    const manifest = await bt.getManifest(backtestRunId);
    if (!manifest) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "BACKTEST_NOT_FOUND", message: "backtest run not found" },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const tips = await bt.getTips(backtestRunId);
    if (
      await refuseHistoricalDataset(
        res,
        sendJson,
        manifest.dataset.datasetId,
        manifest.dataset.version,
      )
    ) {
      return true;
    }
    const freezes = await getMifProbabilityFreezeStorage().listFreezes({ limit: 100 });
    const outcomes = await getMifPredictionOutcomeStorage().listOutcomes({ limit: 100 });
    const result = runWalkForwardCalibration({
      backtestManifest: manifest,
      tips,
      freezes: freezes.items,
      outcomes: outcomes.items,
    });
    const persisted = await getMifWfCalibrationStorage().persistRun(result.run, {
      runId: result.run.runId,
      included: result.included,
      excluded: result.excluded,
    });
    const payload = {
      ok: true,
      run: result.run,
      persisted: persisted.ok ? { created: persisted.created } : { error: persisted },
      includedCount: result.included.length,
      excludedCount: result.excluded.length,
      walkForwardCalibrated: false,
      modelFitPerformed: false,
      note: "Metrics-only WF evaluation. NOT_CALIBRATED / INSUFFICIENT_DATA / PROVISIONAL_EVALUATION / CALIBRATION_EVALUATED as evidence supports. Never mid-split 5E.",
      ...RESEARCH_RESULTS_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/calibration/walk-forward` && req.method === "GET") {
    const listed = await getMifWfCalibrationStorage().listRuns({
      limit: Math.min(50, Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20)),
      offset: Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0),
    });
    const payload = {
      ok: true,
      ...listed,
      walkForwardCalibrated: false,
      ...RESEARCH_RESULTS_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const wfEvidenceMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/calibration\/walk-forward\/([^/]+)\/evidence$/.exec(
      url.pathname,
    );
  if (wfEvidenceMatch && req.method === "GET") {
    const runId = decodeURIComponent(wfEvidenceMatch[1]!);
    const evidence = await getMifWfCalibrationStorage().getEvidence(runId);
    if (!evidence) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "EVIDENCE_NOT_FOUND", message: "WF calibration evidence not found" },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const bounded = {
      runId: evidence.runId,
      included: evidence.included.slice(0, 500),
      excluded: evidence.excluded.slice(0, 500),
      includedTotal: evidence.included.length,
      excludedTotal: evidence.excluded.length,
    };
    const payload = { ok: true, evidence: bounded, ...RESEARCH_RESULTS_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const wfRunMatch =
    /^\/api\/forex\/providers\/mt5-hfm\/mif\/calibration\/walk-forward\/([^/]+)$/.exec(
      url.pathname,
    );
  if (wfRunMatch && req.method === "GET") {
    const runId = decodeURIComponent(wfRunMatch[1]!);
    const run = await getMifWfCalibrationStorage().getRun(runId);
    if (!run) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "WF_CALIBRATION_NOT_FOUND", message: "WF calibration run not found" },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const payload = { ok: true, run, ...RESEARCH_RESULTS_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/evidence-linkage` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBodyBounded(req, MAX_BODY);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: (err as { code?: string })?.code ?? "BAD_REQUEST",
          message: err instanceof Error ? err.message : "invalid body",
        },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const built = buildEvidenceLinkage({
      searchId: body.searchId != null ? String(body.searchId) : null,
      analogueId: body.analogueId != null ? String(body.analogueId) : null,
      predictionId: body.predictionId != null ? String(body.predictionId) : null,
      assessmentId: body.assessmentId != null ? String(body.assessmentId) : null,
      freezeId: body.freezeId != null ? String(body.freezeId) : null,
      searchHash: body.searchHash != null ? String(body.searchHash) : null,
      snapshotHash: body.snapshotHash != null ? String(body.snapshotHash) : null,
      freezeHash: body.freezeHash != null ? String(body.freezeHash) : null,
      markUnavailable: body.markUnavailable === true,
      unavailableReason:
        body.unavailableReason != null ? String(body.unavailableReason) : null,
      createdAt: new Date().toISOString(),
    });
    if (!built.ok) {
      sendJson(res, built.code === "CONFLICT" ? 409 : 400, {
        ok: false,
        error: { code: built.code, message: built.message },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const persisted = await getMifEvidenceLinkageStorage().persist(built.linkage);
    if (!persisted.ok) {
      sendJson(res, 409, {
        ok: false,
        error: { code: persisted.code, message: persisted.message },
        ...RESEARCH_RESULTS_SAFETY,
      });
      return true;
    }
    const payload = {
      ok: true,
      linkage: built.linkage,
      created: persisted.created,
      neverInferredFromProximity: true,
      ...RESEARCH_RESULTS_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/evidence-linkage` && req.method === "GET") {
    const listed = await getMifEvidenceLinkageStorage().list({
      predictionId: url.searchParams.get("predictionId") ?? undefined,
      searchId: url.searchParams.get("searchId") ?? undefined,
      limit: Math.min(100, Math.max(1, Number(url.searchParams.get("limit") ?? 50) || 50)),
      offset: Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0),
    });
    const payload = { ok: true, ...listed, ...RESEARCH_RESULTS_SAFETY };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/storage/rebuild-index` && req.method === "POST") {
    const rebuilt = await getMifOpportunityStorage().rebuildIndex();
    sendJson(res, 200, {
      ok: rebuilt.ok,
      rebuilt,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5E Step 1: ranking ---
  if (url.pathname === `${PATH_PREFIX}/ranking` && req.method === "GET") {
    const listed = await getMifOpportunityStorage().listRankingRuns({
      providerSymbol: url.searchParams.get("symbol") ?? undefined,
      strategyId: url.searchParams.get("strategyId") ?? undefined,
      fromIso: url.searchParams.get("from") ?? undefined,
      toIso: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50) || 50,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    const payload = {
      ok: true,
      ...listed,
      isWinProbability: false,
      executionReadiness: false,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/ranking` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }

    // Preferred: rank from a persisted analysis runId
    const analysisRunId = String(body.analysisRunId || body.runId || "").trim();
    const store = getMifOpportunityStorage();
    if (analysisRunId) {
      const run = await store.getRun(analysisRunId);
      if (!run) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "RUN_NOT_FOUND", message: "analysis run not found" },
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        });
        return true;
      }
      const snap = run.resultSnapshot;
      const candidates = (snap.detection?.candidates ?? []) as MifOpportunityCandidate[];
      const evidence = (snap.evidenceRefs
        ?? snap._debugContext?.evidence
        ?? []) as MifDetectionEvidenceRef[];
      // If a ranking was already produced for this analysis and reuse requested, return it
      if (body.reuseExisting !== false && snap.ranking?.rankingRunId) {
        const existing = await store.getRankingRun(snap.ranking.rankingRunId);
        if (existing) {
          sendJson(res, 200, {
            ok: true,
            ranking: existing,
            reused: true,
            isWinProbability: false,
            isExecutionApproval: false,
            executionReadiness: false,
            placesOrders: false,
            mutatesBroker: false,
            acceptsForExecution: false,
          });
          return true;
        }
      }
      const rankingGate = evaluateStoredMifClaimGate({
        symbol: run.providerSymbol,
        dataQualityStatus: snap.dataQualityStatus,
        candleFormation: "unknown",
        capability: "mif_normal",
      });
      if (!rankingGate.outcome.allowed) {
        sendMifPolicyRefusal(res, sendJson, rankingGate);
        return true;
      }
      const ranking = rankOpportunityCandidates({
        candidates,
        evidence,
        dataQualityStatus: snap.dataQualityStatus,
        mtfRelation: snap.mtfRelation,
        analysisRunId,
        providerSymbol: run.providerSymbol,
        primaryTimeframe: run.primaryTimeframe,
        strategyFilter: typeof body.strategyId === "string" ? body.strategyId : null,
      });
      await store.persistRankingRun(ranking);
      const payload = {
        ok: true,
        ranking,
        isWinProbability: false,
        isExecutionApproval: false,
        executionReadiness: false,
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      };
      assertNoSecretsInMt5HfmPayload(payload);
      sendJson(res, 200, payload);
      return true;
    }

    // Alternate: injected candidates+evidence (fixtures / bounded tests)
    const candidates = Array.isArray(body.candidates)
      ? (body.candidates as MifOpportunityCandidate[])
      : [];
    const evidence = Array.isArray(body.evidence)
      ? (body.evidence as MifDetectionEvidenceRef[])
      : [];
    if (!candidates.length) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "INVALID_INPUT",
          message: "analysisRunId or candidates[] required",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const injectedFormation =
      body.candleFormation === "closed" || body.candleFormation === "forming" || body.candleFormation === "unknown"
        ? body.candleFormation
        : "unknown";
    const injectedGate = evaluateStoredMifClaimGate({
      symbol: typeof body.symbol === "string" ? body.symbol : candidates[0]?.providerSymbol ?? "",
      dataQualityStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
      candleFormation: injectedFormation,
      capability: "mif_normal",
    });
    if (!injectedGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, injectedGate);
      return true;
    }
    const ranking = rankOpportunityCandidates({
      candidates,
      evidence,
      dataQualityStatus: String(body.dataQualityStatus),
      mtfRelation: typeof body.mtfRelation === "string" ? body.mtfRelation : null,
      providerSymbol: typeof body.symbol === "string" ? body.symbol : null,
      primaryTimeframe: typeof body.primaryTimeframe === "string" ? body.primaryTimeframe : null,
      strategyFilter: typeof body.strategyId === "string" ? body.strategyId : null,
    });
    await store.persistRankingRun(ranking);
    sendJson(res, 200, {
      ok: true,
      ranking,
      isWinProbability: false,
      isExecutionApproval: false,
      executionReadiness: false,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  const rankingMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/ranking\/([^/]+)$/.exec(
    url.pathname,
  );
  if (rankingMatch && req.method === "GET") {
    const ranking = await getMifOpportunityStorage().getRankingRun(
      decodeURIComponent(rankingMatch[1]!),
    );
    if (!ranking) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "RANKING_NOT_FOUND", message: "ranking run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      ranking,
      isWinProbability: false,
      executionReadiness: false,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5E Step 2: evidence intelligence ---
  if (url.pathname === `${PATH_PREFIX}/evidence-intelligence` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const candidateId = String(body.candidateId || "").trim();
    const store = getMifOpportunityStorage();
    let candidate: MifOpportunityCandidate | null = null;
    let evidence: MifDetectionEvidenceRef[] = [];
    if (candidateId) {
      const persisted = await store.getCandidate(candidateId);
      if (!persisted) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "CANDIDATE_NOT_FOUND", message: "candidate not found" },
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        });
        return true;
      }
      candidate = persisted.candidateSnapshot;
      const run = await store.getRun(persisted.runId);
      evidence = (run?.resultSnapshot?.evidenceRefs ?? []) as MifDetectionEvidenceRef[];
    } else if (body.candidate && typeof body.candidate === "object") {
      candidate = body.candidate as MifOpportunityCandidate;
      evidence = Array.isArray(body.evidence) ? (body.evidence as MifDetectionEvidenceRef[]) : [];
    }
    if (!candidate) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "candidateId or candidate required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const evidenceGate = evaluateStoredMifClaimGate({
      symbol: candidate.providerSymbol,
      dataQualityStatus: candidate.dataQualityStatus,
      candleFormation: "unknown",
      capability: "mif_normal",
    });
    if (!evidenceGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, evidenceGate);
      return true;
    }
    const assessment = assessEvidenceIntelligence({
      candidate,
      evidence,
      analysisRunId: typeof body.analysisRunId === "string" ? body.analysisRunId : null,
      primaryTimeframe: typeof body.primaryTimeframe === "string" ? body.primaryTimeframe : null,
    });
    await store.persistEvidenceIntelligence(assessment);
    const payload = {
      ok: true,
      assessment,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      doesNotApproveAiReasoning: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const eviMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/evidence-intelligence\/([^/]+)$/.exec(
    url.pathname,
  );
  if (eviMatch && req.method === "GET") {
    const assessment = await getMifOpportunityStorage().getEvidenceIntelligence(
      decodeURIComponent(eviMatch[1]!),
    );
    if (!assessment) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "EVIDENCE_NOT_FOUND", message: "evidence assessment not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      assessment,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5E Step 2: probability ---
  if (url.pathname === `${PATH_PREFIX}/probability` && req.method === "GET") {
    const listed = await getMifOpportunityStorage().listProbabilityAssessments({
      providerSymbol: url.searchParams.get("symbol") ?? undefined,
      strategyId: url.searchParams.get("strategyId") ?? undefined,
      fromIso: url.searchParams.get("from") ?? undefined,
      toIso: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50) || 50,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    const payload = {
      ok: true,
      ...listed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isGuaranteedOutcome: false,
      executionReadiness: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/probability` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const store = getMifOpportunityStorage();
    const candidateId = String(body.candidateId || "").trim();
    let candidate: MifOpportunityCandidate | null = null;
    let evidence: MifDetectionEvidenceRef[] = [];
    if (candidateId) {
      const persisted = await store.getCandidate(candidateId);
      if (!persisted) {
        sendJson(res, 404, {
          ok: false,
          error: { code: "CANDIDATE_NOT_FOUND", message: "candidate not found" },
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        });
        return true;
      }
      candidate = persisted.candidateSnapshot;
      const run = await store.getRun(persisted.runId);
      evidence = (run?.resultSnapshot?.evidenceRefs ?? []) as MifDetectionEvidenceRef[];
    } else if (body.candidate && typeof body.candidate === "object") {
      candidate = body.candidate as MifOpportunityCandidate;
      evidence = Array.isArray(body.evidence) ? (body.evidence as MifDetectionEvidenceRef[]) : [];
    }
    if (!candidate) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "candidateId or candidate required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const hist = await store.listCandidates({
      providerSymbol: candidate.providerSymbol,
      limit: 200,
    });
    const evals = await store.listOutcomeEvaluations({ limit: 200 });
    const targetEvent = (typeof body.targetEvent === "string"
      ? body.targetEvent
      : "TARGET_REACHED_BEFORE_INVALIDATION_WITHIN_HORIZON") as MifProbabilityTargetEvent;
    const probabilityGate = evaluateStoredMifClaimGate({
      symbol: candidate.providerSymbol,
      dataQualityStatus: candidate.dataQualityStatus,
      candleFormation:
        body.candleFormation === "closed" || body.candleFormation === "forming"
          ? body.candleFormation
          : "unknown",
      capability: "mif_normal",
    });
    if (!probabilityGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, probabilityGate);
      return true;
    }
    const bundle = assessProbabilityIntelligence({
      candidate,
      evidence,
      historicalCandidates: hist.items,
      evaluations: evals.items,
      targetEvent,
      analysisRunId: typeof body.analysisRunId === "string" ? body.analysisRunId : null,
      primaryTimeframe: typeof body.primaryTimeframe === "string" ? body.primaryTimeframe : null,
      dataQualityStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
      evaluationHorizonBars:
        typeof body.evaluationHorizonBars === "number" ? body.evaluationHorizonBars : null,
    });
    await store.persistEvidenceIntelligence(bundle.evidence);
    await store.persistProbabilityAssessment(bundle.probability);
    const payload = {
      ok: true,
      evidence: bundle.evidence,
      probability: bundle.probability,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isGuaranteedOutcome: false,
      executionReadiness: false,
      doesNotApproveAiReasoning: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const probMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/probability\/([^/]+)$/.exec(
    url.pathname,
  );
  if (probMatch && req.method === "GET") {
    const assessment = await getMifOpportunityStorage().getProbabilityAssessment(
      decodeURIComponent(probMatch[1]!),
    );
    if (!assessment) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "PROBABILITY_NOT_FOUND", message: "probability assessment not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      probability: assessment,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isGuaranteedOutcome: false,
      executionReadiness: false,
    });
    return true;
  }

  // Phase 5F STEP 5 Phase B — calibration readiness (NOT a calibrated model claim).
  if (url.pathname === `${PATH_PREFIX}/calibration/status` && req.method === "GET") {
    const summary = await aggregateResearchResults({
      filters: {
        symbol: url.searchParams.get("symbol"),
        timeframe: url.searchParams.get("timeframe"),
        datasetId: url.searchParams.get("datasetId"),
        backtestRunId: url.searchParams.get("backtestRunId"),
      },
    });
    const payload = {
      ok: true,
      status: summary.calibration.status,
      calibration: summary.calibration,
      claimLabels: summary.calibration.claimLabels,
      note: "NOT_CALIBRATED / INSUFFICIENT_DATA only in Phase B. Mid-split 5E scaffolding is not walk-forward calibrated. No OOS fitting.",
      ...RESEARCH_RESULTS_SAFETY,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/calibration` && req.method === "POST") {
    const store = getMifOpportunityStorage();
    const listed = await store.listProbabilityAssessments({ limit: 200 });
    const evals = await store.listOutcomeEvaluations({ limit: 200 });
    const resolved = new Map<string, { outcome: 0 | 1; resolvedAt: string }>();
    for (const ev of evals.items) {
      if (ev.outcomeKind === "TARGET_REACHED") {
        resolved.set(ev.candidateId, {
          outcome: 1,
          resolvedAt: ev.evaluationTimestamp,
        });
      } else if (ev.outcomeKind === "INVALIDATION_REACHED") {
        resolved.set(ev.candidateId, {
          outcome: 0,
          resolvedAt: ev.evaluationTimestamp,
        });
      }
    }
    const calibrationGate = evaluateStoredMifClaimGate({
      symbol: listed.items[0]?.providerSymbol ?? "",
      dataQualityStatus: null,
      candleFormation: "unknown",
      capability: "mif_normal",
    });
    if (!calibrationGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, calibrationGate);
      return true;
    }
    const run = buildCalibrationRun({
      historicalAssessments: listed.items,
      resolvedOutcomes: resolved,
    });
    await store.persistCalibrationRun(run);
    sendJson(res, 200, {
      ok: true,
      calibration: run,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      // Phase B clarification: preserved 5E scaffolding is not WF-calibrated.
      walkForwardCalibrated: false,
      midSplitScaffoldingNotWfCalibrated: true,
      researchResultsClaim: "NOT_CALIBRATED",
      note: "Metrics-only / mid-split scaffolding. Not walk-forward calibrated. See GET /calibration/status.",
    });
    return true;
  }

  const calMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/calibration\/([^/]+)$/.exec(
    url.pathname,
  );
  if (calMatch && req.method === "GET") {
    const calibration = await getMifOpportunityStorage().getCalibrationRun(
      decodeURIComponent(calMatch[1]!),
    );
    if (!calibration) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "CALIBRATION_NOT_FOUND", message: "calibration run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      calibration,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 5E Step 3: AI market reasoning ---
  if (url.pathname === `${PATH_PREFIX}/ai-reasoning` && req.method === "GET") {
    const listed = await getMifOpportunityStorage().listAiMarketReasoning({
      providerSymbol: url.searchParams.get("symbol") ?? undefined,
      analysisRunId: url.searchParams.get("analysisRunId") ?? undefined,
      fromIso: url.searchParams.get("from") ?? undefined,
      toIso: url.searchParams.get("to") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50) || 50,
      offset: Number(url.searchParams.get("offset") ?? 0) || 0,
    });
    const payload = {
      ok: true,
      ...listed,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isWinProbability: false,
      executionReadiness: false,
      doesNotApproveAiReasoning: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/ai-reasoning` && req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "BAD_REQUEST", message: err instanceof Error ? err.message : String(err) },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const analysisRunId = String(body.analysisRunId || body.runId || "").trim();
    if (!analysisRunId) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INPUT", message: "analysisRunId required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const store = getMifOpportunityStorage();
    const run = await store.getRun(analysisRunId);
    if (!run?.resultSnapshot) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "RUN_NOT_FOUND", message: "analysis run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerGate = evaluateHfmMt5ProviderIdentity([
      run,
      run.resultSnapshot,
      body,
    ]);
    if (!providerGate.ok) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: providerGate.code,
          message: providerGate.message,
          observed: providerGate.observed,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        doesNotApproveAiReasoning: true,
      });
      return true;
    }
    const focusCandidateId =
      typeof body.candidateId === "string" ? body.candidateId.trim() : null;
    const rankingRunId =
      (typeof body.rankingRunId === "string" && body.rankingRunId.trim())
      || run.resultSnapshot.ranking?.rankingRunId
      || null;
    const rankingRun = rankingRunId ? await store.getRankingRun(rankingRunId) : null;

    let probabilityBundle = null;
    if (focusCandidateId) {
      const listed = await store.listProbabilityAssessments({
        providerSymbol: run.providerSymbol,
        limit: 50,
      });
      const prob = listed.items.find((p) => p.candidateId === focusCandidateId) ?? null;
      if (prob?.evidenceAssessmentId) {
        const evi = await store.getEvidenceIntelligence(prob.evidenceAssessmentId);
        if (evi) probabilityBundle = { evidence: evi, probability: prob };
      }
    } else if (run.resultSnapshot._probabilityBundles?.[0]) {
      probabilityBundle = run.resultSnapshot._probabilityBundles[0];
    }

    // Build the real production reasoning context identity (not a fabricated snapshot field).
    const storedResult = guardStoredDeepTechnicalReadback(run.resultSnapshot);
    const reasoningContext = buildMifAiReasoningContext({
      result: storedResult,
      rankingRun,
      probabilityBundle,
      focusCandidateId,
    });
    const requiredApplicability = {
      providerId: providerGate.providerId,
      analysisRunId,
      candidateId: focusCandidateId,
      contextIdentity: reasoningContext.contextIdentity,
      dataQualityStatus: run.resultSnapshot.dataQualityStatus,
      // Production MIF snapshots do not carry an independent policyVersion field.
      policyVersion: null as string | null,
      schemaVersion: MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
      promptVersion: MIF_AI_MARKET_REASONING_PROMPT_VERSION,
      contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
    };

    // Current-context reuse requires applicability fingerprint match.
    // Historical records without fingerprint remain readable via GET, not current reuse.
    if (body.reuseExisting !== false) {
      const prior = await store.listAiMarketReasoning({
        analysisRunId,
        limit: 20,
      });
      const hit = prior.items.find((x) =>
        isArchivedReasoningApplicable({
          archived: {
            status: x.status,
            candidateId: x.candidateId,
            contextIdentity: (x as { contextIdentity?: string | null }).contextIdentity ?? null,
            applicabilityFingerprint:
              (x as { applicabilityFingerprint?: string | null }).applicabilityFingerprint ?? null,
            promptVersion: (x as { promptVersion?: string | null }).promptVersion ?? null,
            contextVersion: (x as { contextVersion?: string | null }).contextVersion ?? null,
            schemaVersion: (x as { schemaVersion?: string | null }).schemaVersion ?? null,
            dataQualityStatus: (x as { dataQualityStatus?: string | null }).dataQualityStatus ?? null,
          },
          required: requiredApplicability,
          focusCandidateId,
        }),
      );
      if (hit) {
        sendJson(res, 200, {
          ok: true,
          reasoning: hit,
          reused: true,
          reuseApplicabilityFingerprint: buildReasoningApplicabilityFingerprint(requiredApplicability),
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
          isWinProbability: false,
          executionReadiness: false,
          doesNotApproveAiReasoning: true,
        });
        return true;
      }
    }

    const tipFormation =
      run.resultSnapshot.candleLifecycle
      ?? run.resultSnapshot.timeframeSnapshots?.find((s) => s.timeframe === run.resultSnapshot.primaryTimeframe)
        ?.tipCandleState
      ?? null;
    // Engine 4 OpenAI consumer: VALID alone is NOT sufficient.
    // MIF production results permanently set doesNotApproveAiReasoning=true and do not
    // themselves approve analytical OpenAI. Consume only explicit Phase 2 approval evidence
    // (nested phase2Quality/dataQuality.approvedForAiReasoning, or additive approvedForAiReasoning).
    // Absent approval evidence → fail closed (phase2Approved=false).
    const dqStatus = String(run.resultSnapshot.dataQualityStatus || "").trim().toUpperCase();
    const snapAny = run.resultSnapshot as {
      approvedForAiReasoning?: unknown;
      phase2Quality?: { approvedForAiReasoning?: unknown; status?: unknown };
      dataQuality?: { approvedForAiReasoning?: unknown; status?: unknown };
    };
    const nestedPhase2 = snapAny.phase2Quality ?? snapAny.dataQuality ?? null;
    let phase2ApprovedExplicit = false;
    let phase2StatusForGate: string | null = dqStatus || null;
    if (nestedPhase2 && typeof nestedPhase2 === "object") {
      const nestedStatus = String(nestedPhase2.status ?? dqStatus).trim().toUpperCase();
      phase2StatusForGate = nestedStatus || phase2StatusForGate;
      phase2ApprovedExplicit =
        nestedPhase2.approvedForAiReasoning === true
        && nestedStatus === "VALID"
        && dqStatus === "VALID";
    } else if (typeof snapAny.approvedForAiReasoning === "boolean") {
      phase2ApprovedExplicit = snapAny.approvedForAiReasoning === true && dqStatus === "VALID";
    }
    const reasoningGate = evaluateStoredMifClaimGate({
      symbol: run.providerSymbol,
      dataQualityStatus: run.resultSnapshot.dataQualityStatus,
      candleFormation: tipFormation ?? "unknown",
      capability: "openai_analysis",
      consumer: "openai",
      phase2Approved: phase2ApprovedExplicit,
      phase2Status: phase2StatusForGate,
    });
    if (!reasoningGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, reasoningGate);
      return true;
    }
    // Mandatory context overflow / incomplete mandatory blockers → withhold fresh dispatch.
    if (
      Boolean((reasoningContext as { mandatoryContextIncomplete?: boolean }).mandatoryContextIncomplete)
      || String(reasoningContext.dataQualityStatus).toUpperCase() === "BLOCKED"
      || String(reasoningContext.dataQualityStatus).toUpperCase() === "MISSING"
    ) {
      sendJson(res, 409, {
        ok: false,
        error: {
          code: "MANDATORY_CONTEXT_INCOMPLETE",
          message:
            "Mandatory quality context is incomplete or overflowed; actionable OpenAI analysis is withheld",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
        doesNotApproveAiReasoning: true,
      });
      return true;
    }
    const reasoning = await runMifAiMarketReasoning({
      result: storedResult,
      rankingRun,
      probabilityBundle,
      focusCandidateId,
    });
    // Persist applicability using the same production context identity used for reuse matching.
    const applicabilityFingerprint = buildReasoningApplicabilityFingerprint({
      ...requiredApplicability,
      contextIdentity:
        (reasoning as { contextIdentity?: string }).contextIdentity
        ?? reasoningContext.contextIdentity,
    });
    const reasoningWithApplicability = {
      ...reasoning,
      applicabilityFingerprint,
      contextIdentity:
        (reasoning as { contextIdentity?: string }).contextIdentity
        ?? reasoningContext.contextIdentity,
      dataQualityStatus: run.resultSnapshot.dataQualityStatus,
      schemaVersion: MIF_AI_MARKET_REASONING_CONTRACT_VERSION,
      promptVersion: MIF_AI_MARKET_REASONING_PROMPT_VERSION,
      contextVersion: MIF_AI_MARKET_REASONING_CONTEXT_VERSION,
    };
    await store.persistAiMarketReasoning(reasoningWithApplicability);
    const payload = {
      ok: true,
      reasoning: reasoningWithApplicability,
      reused: false,
      reuseApplicabilityFingerprint: applicabilityFingerprint,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isWinProbability: false,
      isGuaranteedOutcome: false,
      executionReadiness: false,
      doesNotApproveAiReasoning: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  const aiMatch = /^\/api\/forex\/providers\/mt5-hfm\/mif\/ai-reasoning\/([^/]+)$/.exec(
    url.pathname,
  );
  if (aiMatch && req.method === "GET") {
    const reasoning = await getMifOpportunityStorage().getAiMarketReasoning(
      decodeURIComponent(aiMatch[1]!),
    );
    if (!reasoning) {
      sendJson(res, 404, {
        ok: false,
        error: { code: "REASONING_NOT_FOUND", message: "AI reasoning run not found" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      reasoning,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      isWinProbability: false,
      executionReadiness: false,
      doesNotApproveAiReasoning: true,
    });
    return true;
  }

  // --- Phase 04 lifecycle monitor (disabled by default) ---
  if (url.pathname === `${PATH_PREFIX}/lifecycle/transitions` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      allowedTransitions: getAllowedLifecycleTransitions(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/lifecycle-monitor/status` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      monitor: getHfmLifecycleMonitorWorkerStatus(),
      odWorker: getMifOdWorkerStatus(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/lifecycle-monitor/run-once` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol || "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required for lifecycle monitor run-once" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const monitorTf = typeof body.timeframe === "string" && body.timeframe.trim()
      ? body.timeframe.trim().toUpperCase()
      : "H1";
    const monitorHist = await fetchHfmHistoricalCandles({
      symbol,
      timeframe: monitorTf,
      limit: typeof body.candleLimit === "number" ? Math.min(300, Math.max(20, body.candleLimit)) : 120,
      refresh: false,
    });
    const monitorGate = evaluateMifHttpAnalyticalGate({
      symbol,
      timeframes: [monitorTf],
      series: [
        {
          timeframe: monitorTf,
          bars: historicalBarsAsEvidence(monitorHist.bars ?? []),
          freshness: monitorHist.freshness,
        },
      ],
      evidenceKind: "live",
      capability: "mif_normal",
    });
    if (!monitorGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, monitorGate);
      return true;
    }
    const once = await runHfmLifecycleMonitorOnce({
      symbol,
      timeframe: typeof body.timeframe === "string" ? body.timeframe : undefined,
      intervalMs: typeof body.intervalMs === "number" ? body.intervalMs : undefined,
      candleLimit: typeof body.candleLimit === "number" ? body.candleLimit : undefined,
      batchLimit: typeof body.batchLimit === "number" ? body.batchLimit : undefined,
      maxAgeBars: typeof body.maxAgeBars === "number" ? body.maxAgeBars : undefined,
    });
    const payload = {
      ok: true,
      ...once,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/lifecycle-monitor/enable` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol || "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required to enable lifecycle monitor" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    // Continuous worker remains opt-in; callers must understand VPS cost.
    const monitor = await enableHfmLifecycleMonitorWorker({
      symbol,
      intervalMs: typeof body.intervalMs === "number" ? body.intervalMs : undefined,
      timeframe: typeof body.timeframe === "string" ? body.timeframe : undefined,
      candleLimit: typeof body.candleLimit === "number" ? body.candleLimit : undefined,
      batchLimit: typeof body.batchLimit === "number" ? body.batchLimit : undefined,
      maxAgeBars: typeof body.maxAgeBars === "number" ? body.maxAgeBars : undefined,
    });
    sendJson(res, 200, {
      ok: true,
      monitor,
      warning: "continuous_lifecycle_monitor_enabled_resource_cost_applies",
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/lifecycle-monitor/disable` && req.method === "POST") {
    sendJson(res, 200, {
      ok: true,
      monitor: await disableHfmLifecycleMonitorWorker(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  // --- Phase 05 buyer/seller pressure (read-only; HFM_MT5 only) ---
  if (url.pathname === `${PATH_PREFIX}/buyer-seller-pressure/capability` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      aggressorSideAvailable: false,
      orderBookAvailable: false,
      bidAskQuotes: "DIRECTLY_MEASURED",
      candleOhlc: "DIRECTLY_MEASURED",
      tickVolume: "DIRECTLY_MEASURED_WHEN_PRESENT",
      realVolume: "DIRECTLY_MEASURED_WHEN_PRESENT_OFTEN_NULL",
      pressureScores: "INFERRED_FROM_CANDLE_STRUCTURE",
      absorption: "PROXY_ESTIMATE_OR_UNAVAILABLE",
      isWinProbability: false,
      isEventProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/buyer-seller-pressure` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const timeframes = Array.isArray(body.timeframes)
      ? body.timeframes.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
      : [String(body.timeframe || "H1").trim().toUpperCase() || "H1"];
    const candleLimit =
      typeof body.candleLimit === "number" && Number.isFinite(body.candleLimit)
        ? Math.min(500, Math.max(20, Math.floor(body.candleLimit)))
        : 120;
    // P09-F025: live cutoff after async fetch; explicit assessmentTimestamp/asOfUtc preserved.
    const explicitAssessmentTimestamp =
      typeof body.assessmentTimestamp === "string" && body.assessmentTimestamp.trim()
        ? body.assessmentTimestamp.trim()
        : typeof body.asOfUtc === "string" && body.asOfUtc.trim()
          ? body.asOfUtc.trim()
          : null;
    const assessments = [];
    const errors: string[] = [];
    const pressureTfs = timeframes.slice(0, 6);
    const pressureLoaded: Array<{ tf: string; hist: Awaited<ReturnType<typeof fetchHfmHistoricalCandles>> }> = [];
    // Analytical path defaults to on-demand refresh so dump/cache age cannot
    // falsely STALE closed evidence. Explicit refresh:false remains allowed.
    const pressureRefresh = body.refresh !== false;
    for (const tf of pressureTfs) {
      try {
        const hist = await fetchHfmHistoricalCandles({
          symbol,
          timeframe: tf,
          limit: candleLimit,
          refresh: pressureRefresh,
        });
        pressureLoaded.push({ tf, hist });
      } catch (err) {
        errors.push(`${tf}:${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const assessmentTimestamp = explicitAssessmentTimestamp ?? new Date().toISOString();
    const pressureGate = evaluateMifHttpAnalyticalGate({
      symbol,
      timeframes: pressureTfs,
      series: pressureLoaded.map(({ tf, hist }) => ({
        timeframe: tf,
        bars: historicalBarsAsEvidence(hist.bars ?? []),
        freshness: hist.freshness,
      })),
      evidenceKind: "live",
      capability: "mif_normal",
    });
    if (!pressureGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, pressureGate);
      return true;
    }
    for (const { tf, hist } of pressureLoaded) {
      try {
        if (!hist.available || !hist.bars?.length) {
          errors.push(`${tf}:no_bars`);
          continue;
        }
        if (hist.provider && String(hist.provider).toUpperCase() !== MIF_PROVIDER_ID) {
          errors.push(`${tf}:provider_mismatch`);
          continue;
        }
        const admitted = admittedClosedBarsFor(pressureGate, tf);
        const sourceBars = admitted
          ? selectExactAdmittedObservations(admitted as never[], hist.bars as never[])
          : hist.bars;
        const adapted = adaptHfmHistoricalBars(sourceBars as never, {
          symbol,
          timeframe: hist.timeframe || tf,
        });
        const candles = adapted.candles.filter((c) => c.candleState === "CLOSED");
        const integrity = assessMifDataIntegrity({
          candles: [...candles],
          providerSymbol: symbol,
          timeframe: tf,
          assessmentTimestamp,
        });
        const assessment = assessMifBuyerSellerPressure({
          currentContext: pressureCurrentContext(adaptHfmHistoricalBars(hist.bars, { symbol, timeframe: tf }).candles, hist.freshness, getHfmQuoteService().getQuote(symbol)?.status ?? null),
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality: { kind: "step1-data-integrity", assessment: integrity },
          assessmentTimestamp,
          requireAsOfApplicability: true,
          admissionMode: "strict",
        });
        assessments.push(assessment);
      } catch (err) {
        errors.push(`${tf}:${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const primary = assessments[0] ?? null;
    const mtf = assessments.length
      ? assembleProductionMultiTimeframePressure({
          providerSymbol: symbol,
          assessments,
          assessmentTimestamp,
        })
      : null;
    const evidence = primary
      ? adaptBuyerSellerPressureToEvidence(primary, { snapshotId: null })
      : null;
    const payload = {
      ok: assessments.length > 0,
      providerId: MIF_PROVIDER_ID,
      symbol,
      assessedAt: assessmentTimestamp,
      assessment: primary,
      assessments,
      multiTimeframe: mtf,
      evidence,
      errors,
      isWinProbability: false,
      isEventProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      callsOpenAi: false,
      e4Quality: pressureGate.qualityWire,
      e4Policy: pressureGate.outcome.wire,
      candleFormation: pressureGate.candleFormation,
      formingTipExcluded: pressureGate.formingTipExcluded,
      analyticalComputation: "executed",
      persisted: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, assessments.length ? 200 : 422, payload);
    return true;
  }

  // --- Phase 06 deep technical intelligence (read-only; HFM_MT5 only) ---
  if (url.pathname === `${PATH_PREFIX}/deep-technical-intelligence/capability` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      orchestrator: true,
      reusesExistingEngines: true,
      elliottWave: "NOT_IMPLEMENTED",
      macdAdxBollinger: "NOT_IMPLEMENTED",
      supplyDemandZones: "PARTIALLY_IMPLEMENTED",
      candlestickPatterns: "IMPLEMENTED",
      confluenceIsWinProbability: false,
      supportSemantics: "CONCLUSION_RELATIVE_V1",
      pressureIndependenceSemantics: MIF_DTI_PRESSURE_INDEPENDENCE_SEMANTICS,
      harmonicApplicabilityContract: "HARMONIC_CONSUMER_APPLICABILITY_V1",
      nonDirectionalSupportCounters: "NULL_WITH_SEPARATE_BULLISH_AND_BEARISH_TOTALS",
      marketFreshnessClassification: true,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/deep-technical-intelligence` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const timeframes = Array.isArray(body.timeframes)
      ? body.timeframes.map((t) => String(t).trim().toUpperCase()).filter(Boolean)
      : ["H4", "H1", "M15"];
    const primaryTimeframe = String(body.primaryTimeframe || "H1").trim().toUpperCase();
    const candleLimit =
      typeof body.candleLimit === "number" && Number.isFinite(body.candleLimit)
        ? Math.min(500, Math.max(20, Math.floor(body.candleLimit)))
        : 120;
    // P09-F025: do not capture live assessment cutoff before async HFM fetch.
    // Explicit body.assessmentTimestamp / asOfUtc remain historical as-of (not advanced).
    const explicitAssessmentTimestamp =
      typeof body.assessmentTimestamp === "string" && body.assessmentTimestamp.trim()
        ? body.assessmentTimestamp.trim()
        : typeof body.asOfUtc === "string" && body.asOfUtc.trim()
          ? body.asOfUtc.trim()
          : null;
    // P13-F034: a historical window is anchored at its cutoff, as in the production pipeline,
    // so candles recorded later cannot shift the window of an earlier decision.
    const revisionCutoffUtcSec = explicitAssessmentTimestamp ? parseConsumerAsOfSec(explicitAssessmentTimestamp) : null;
    if (explicitAssessmentTimestamp && (revisionCutoffUtcSec == null || revisionCutoffUtcSec <= 0)) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_ASSESSMENT_TIMESTAMP", message: "assessmentTimestamp must be a valid UTC timestamp" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const bundles = [];
    const mtfSources = [];
    const errors: string[] = [];
    const technicalTfs = timeframes.slice(0, 6);
    const technicalLoaded: Array<{ tf: string; hist: Awaited<ReturnType<typeof fetchHfmHistoricalCandles>> }> = [];
    // Analytical path defaults to on-demand refresh so dump/cache age cannot
    // falsely STALE closed evidence. Explicit refresh:false remains allowed.
    const technicalRefresh = body.refresh !== false;
    for (const tf of technicalTfs) {
      try {
        const hist = await fetchHfmHistoricalCandles({
          symbol,
          timeframe: tf,
          limit: candleLimit,
          ...(revisionCutoffUtcSec == null
            ? { refresh: technicalRefresh }
            : { asOfUtcSec: revisionCutoffUtcSec, refresh: false }),
        });
        technicalLoaded.push({ tf, hist });
      } catch (err) {
        errors.push(`${tf}:${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!explicitAssessmentTimestamp) await awaitObservedSecond(technicalLoaded.map(x=>x.hist));
    const assessmentTimestamp = explicitAssessmentTimestamp ?? new Date().toISOString();
    const technicalGate = evaluateMifHttpAnalyticalGate({
      symbol,
      timeframes: technicalTfs,
      series: technicalLoaded.map(({ tf, hist }) => ({
        timeframe: tf,
        bars: historicalBarsAsEvidence(hist.bars ?? []),
        freshness: hist.freshness,
      })),
      evidenceKind: explicitAssessmentTimestamp ? "historical" : "live",
      capability: "mif_normal",
      primaryTimeframe,
      nowMs: explicitAssessmentTimestamp ? Date.parse(explicitAssessmentTimestamp) : undefined,
    });
    if (!technicalGate.outcome.allowed) {
      sendMifPolicyRefusal(res, sendJson, technicalGate);
      return true;
    }
    const fibSource = !explicitAssessmentTimestamp ? await loadFibCatalog(symbol).catch(() => null) : null;
    for (const { tf, hist } of technicalLoaded) {
      try {
        if (!hist.available || !hist.bars?.length) {
          errors.push(`${tf}:no_bars`);
          continue;
        }
        if (hist.provider && String(hist.provider).toUpperCase() !== MIF_PROVIDER_ID) {
          errors.push(`${tf}:provider_mismatch`);
          continue;
        }
        const admitted = admittedClosedBarsFor(technicalGate, tf);
        const sourceBars = admitted
          ? selectExactAdmittedObservations(admitted as never[], hist.bars as never[])
          : hist.bars;
        const adapted = adaptHfmHistoricalBars(sourceBars as never, {
          symbol,
          timeframe: hist.timeframe || tf,
          ...(revisionCutoffUtcSec == null ? {} : { nowUtcSec: revisionCutoffUtcSec }),
        });
        let candles = adapted.candles;
        if (revisionCutoffUtcSec != null) {
          for (const e of hist.errors ?? []) if (e.startsWith("PRE_CLOSE_REVISIONS_WITHHELD")) errors.push(`${tf}:${e}`);
          const admission = admitNumericalObservations({
            candles, timeframe: tf, consumerAsOfSec: revisionCutoffUtcSec,
            providerId: MIF_PROVIDER_ID, providerSymbol: symbol, mode: "strict", requiredClosedDepth: 2,
          });
          if (!admission.exactAdmitted.length) {
            errors.push(`${tf}:HISTORICAL_ADMISSION_EMPTY:${admission.withholdingReasons.join(",") || "NONE"}`);
            continue;
          }
          candles = admission.exactAdmitted;
        }
        const integrity = assessMifDataIntegrity({
          expectedIntervalAuthority:fibSource?.session,
          candles: [...candles],
          providerSymbol: symbol,
          timeframe: tf,
          assessmentTimestamp,
        });
        const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
        const marketStructure = assessMifMarketStructure({
          candles, providerSymbol: symbol, timeframe: tf, quality, assessmentTimestamp,
        });
        const supportResistance = assessMifSupportResistance({
          candles, providerSymbol: symbol, timeframe: tf, quality, marketStructure,
          requireCanonicalGraph: true, assessmentTimestamp,
        });
        const liquidityReference = assessMifLiquidityReference({
          candles, providerSymbol: symbol, timeframe: tf, quality, marketStructure,
          requireCanonicalGraph: true, assessmentTimestamp,
        });
        const momentum = assessMifMomentum({
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          assessmentTimestamp,
          requireAsOfApplicability: true,
          admissionMode: "strict",
        });
        const priceDisplacement = assessMifPriceDisplacement({
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          marketStructure,
          assessmentTimestamp,
          requireAsOfApplicability: true,
          admissionMode: "strict",
        });
        // P13-F032: live quote freshness is not historical authority, matching the production pipeline.
        const currentContextFor = (source: typeof candles) => explicitAssessmentTimestamp
          ? undefined
          : pressureCurrentContext(source, hist.freshness, getHfmQuoteService().getQuote(symbol)?.status ?? null);
        const buyerSellerPressure = assessMifBuyerSellerPressure({
          currentContext: currentContextFor(adaptHfmHistoricalBars(hist.bars, { symbol, timeframe: tf }).candles),
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          assessmentTimestamp,
          requireAsOfApplicability: true,
          admissionMode: "strict",
        });
        const candlestick = assessMifCandlestickPatterns({
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          assessmentTimestamp,
          requireAsOfApplicability: true,
          admissionMode: "strict",
          includeForming: false,
          currentContext: currentContextFor(adaptHfmHistoricalBars(hist.bars, { symbol, timeframe: tf }).candles),
        });
        const regime = assessMifMarketRegime({
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          marketStructure,
          requireCanonicalGraph: true,
          requireAsOfApplicability: true,
          assessmentTimestamp,
        });
        const fibonacci = assessMifFibonacci({
          evaluation: explicitAssessmentTimestamp ? "HISTORICAL_AS_OF" : "LIVE", catalog:fibSource?.catalog, instrument:fibSource?.instrument,
          graph:marketStructure.canonicalSwingGraph, expectedIntervalAuthority:fibSource?.session,
          currentContext:currentContextFor(adaptHfmHistoricalBars(hist.bars,{symbol,timeframe:tf}).candles),
          candles, providerSymbol: symbol, timeframe: tf, quality, assessmentTimestamp,
        });
        const chartPatterns = assessMifChartPatterns({
          candles,
          providerSymbol: symbol,
          timeframe: tf,
          quality,
          assessmentTimestamp,
          admissionMode: "strict",
          requireAsOfApplicability: true,
          requireCanonicalGraph: true,
          marketStructure,
          currentContext: currentContextFor(candles),
          // P12-F021: the DTI route assembles its own bundle; A9 must carry the same canonical
          // instrument as A10, otherwise every live Unified join is UNAVAILABLE.
          instrument: fibSource?.instrument,
        });
        const harmonic = assessMifHarmonicPatterns({
          evaluation: explicitAssessmentTimestamp ? "HISTORICAL_AS_OF" : "LIVE", catalog: fibSource?.catalog, instrument: fibSource?.instrument,
          graph: marketStructure.canonicalSwingGraph, expectedIntervalAuthority: fibSource?.session,
          currentContext: currentContextFor(adaptHfmHistoricalBars(hist.bars,{symbol,timeframe:tf}).candles),
          candles, providerSymbol: symbol, timeframe: tf, quality, assessmentTimestamp,
        });
        const unified = assessMifUnifiedChartAnalysis({
          pattern: chartPatterns, fibonacci, assessmentTimestamp,
          expectedServer: fibSource?.catalog?.server ?? null,
        });
        const tip = candles[candles.length - 1] ?? null;
        bundles.push({
          timeframe: tf,
          sourceObservationDigest: sourceObservationDigest(candles),
          sourceObservationAuthority: buildDtiSourceObservationAuthority(candles, symbol, tf),
          candleBodyBinding: buildDtiCandleBodyBinding({
            providerSymbol: symbol, timeframe: tf, server: fibSource?.catalog?.server ?? null,
            evaluationScope: explicitAssessmentTimestamp ? "HISTORICAL_AS_OF" : "LIVE", assessmentTimestamp,
            sourceObservationDigest: sourceObservationDigest(candles), displacement: priceDisplacement, pressure: buyerSellerPressure,
          }),
          tipCandleState: tip?.candleState ?? null,
          integrity,
          marketStructure,
          supportResistance,
          liquidityReference,
          momentum,
          priceDisplacement,
          buyerSellerPressure,
          regime,
          fibonacci,
          chartPatterns,
          harmonic,
          unified,
          candlestickPatternIds:
            candlestick.confirmedEligible === true
            && candlestick.currentFresh === true
              ? candlestick.currentPatternIds
              : [],
        });
        mtfSources.push({
          timeframe: tf,
          providerSymbol: symbol,
          regime,
          harmonic,
          harmonicApplicability: narrowHarmonicApplicability(harmonicApplicability(bundles[bundles.length - 1]!, symbol,
            assessmentTimestamp, explicitAssessmentTimestamp ? "HISTORICAL_AS_OF" : "LIVE").consumer!, "MTF"),
          fibonacci,
          chartPatterns,
          unified,
          tipCandleState: tip?.candleState ?? null,
          tipTimebase: tip?.timebase ?? null,
          tipOpenTimeSec: tip?.openTimeSec ?? null,
          qualityStatus: integrity.status === "VALID" || integrity.status === "WARNING"
            || integrity.status === "DEGRADED" || integrity.status === "BLOCKED"
            ? integrity.status
            : "MISSING",
        });
      } catch (err) {
        errors.push(`${tf}:${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const mtf = mtfSources.length
      ? assessMifMultiTimeframeRelationships({
          sources: mtfSources,
          providerSymbol: symbol,
          assessmentTimestamp,
        })
      : null;
    const assessment = bundles.length
      ? assessMifDeepTechnicalIntelligence({
          providerSymbol: symbol,
          primaryTimeframe,
          timeframeBundles: bundles,
          mtfRelationships: mtf,
          assessmentTimestamp,
          instrument: fibSource?.instrument ?? null,
          evaluationScope: explicitAssessmentTimestamp ? "HISTORICAL_AS_OF" : "LIVE",
          marketContext: explicitAssessmentTimestamp ? null : deepTechnicalMarketContext(
            symbol,
            getHfmQuoteService().getQuote(symbol),
            technicalLoaded.find((x) => x.tf === primaryTimeframe)?.hist.freshness ?? null,
          ),
          assessmentId: typeof body.assessmentId === "string" ? body.assessmentId : undefined,
        })
      : null;
    const evidence = assessment
      ? adaptDeepTechnicalIntelligenceToEvidence(assessment, { snapshotId: null })
      : null;
    const payload = {
      ok: !!assessment,
      providerId: MIF_PROVIDER_ID,
      symbol,
      assessedAt: assessmentTimestamp,
      ...(revisionCutoffUtcSec == null ? {} : { historicalWindow: { anchor: "REVISION_CUTOFF", revisionCutoffUtcSec } }),
      assessment,
      mtfRelationships: mtf,
      evidence,
      errors,
      isWinProbability: false,
      isEventProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      callsOpenAi: false,
      e4Quality: technicalGate.qualityWire,
      e4TimeframeQualities: technicalGate.timeframeQualities,
      e4AggregateQuality: technicalGate.aggregateQuality,
      e4Policy: technicalGate.outcome.wire,
      instrumentLimitation: assessment?.instrument ? null : (explicitAssessmentTimestamp ? "HISTORICAL_INSTRUMENT_AUTHORITY_UNAVAILABLE" : "LIVE_INSTRUMENT_METADATA_UNAVAILABLE"),
      candleFormation: technicalGate.candleFormation,
      formingTipExcluded: technicalGate.formingTipExcluded,
      analyticalComputation: "executed",
      persisted: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, assessment ? 200 : 422, payload);
    return true;
  }

  // --- Phase 07 external market intelligence (read-only; HFM_MT5 only) ---
  if (url.pathname === `${PATH_PREFIX}/external-market-intelligence/capability` && req.method === "GET") {
    const gate = economicCalendarGateAvailability();
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      calendarProvider: "SHOWMYTRADES",
      calendarGate: gate,
      liveCalendarAllowed: isEconomicCalendarLiveAllowed(),
      backgroundRefreshEnabled: getBackgroundRefreshEnabled(),
      financialNews: "NOT_IMPLEMENTED",
      newsSentiment: "NOT_IMPLEMENTED",
      centralBankLiveFeed: "NOT_IMPLEMENTED",
      crossAssetContext: "NOT_IMPLEMENTED",
      eventRisk: "IMPLEMENTED",
      surpriseCalculation: "IMPLEMENTED",
      technicalFundamentalAlignment: "IMPLEMENTED",
      continuousIngestionWorker: "DISABLED_BY_POLICY",
      isWinProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      fundamentalsStatus: buildFundamentalsStatusPublic(),
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/external-market-intelligence` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    if (
      refuseClaim(
        res,
        sendJson,
        evaluateStoredMifClaimGate({
          symbol,
          dataQualityStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
          candleFormation:
            body.candleFormation === "forming" || body.candleFormation === "closed"
              ? body.candleFormation
              : "unknown",
        }),
      )
    ) {
      return true;
    }
    const assessmentTimestamp = new Date().toISOString();
    const asOfUtc = String(body.asOfUtc || assessmentTimestamp);
    const technicalBias = body.technicalBias && typeof body.technicalBias === "object"
      ? (body.technicalBias as {
          assessmentId?: string;
          overallTrendDirection?: "BULLISH" | "BEARISH" | "NEUTRAL" | "MIXED" | "UNKNOWN";
        })
      : null;

    // Prefer fixture events when provided (deterministic / gates-off path).
    let assessment = null;
    if (Array.isArray(body.fixtureEvents) && body.fixtureEvents.length) {
      const retrievedAt = assessmentTimestamp;
      const events = body.fixtureEvents
        .map((raw) => normalizeSmtEvent(raw, retrievedAt))
        .filter((e): e is NonNullable<typeof e> => e != null);
      assessment = assessMifExternalMarketIntelligence({
        providerSymbol: symbol,
        asOfUtc,
        events,
        technicalBias,
        assessmentTimestamp,
        dataSourceMode: "FIXTURE",
        calendarAvailability: "OK",
        calendarFreshness: "FRESH",
      });
    } else {
      const pkg = await buildHfmFundamentalsPackageForSnapshot({
        snapshotId: String(body.snapshotId || `emi:${symbol}:${asOfUtc}`),
        symbol,
        asOfUtc,
        persist: false,
      });
      assessment = assessMifExternalMarketIntelligence({
        providerSymbol: symbol,
        asOfUtc,
        fundamentalsPackage: pkg,
        technicalBias,
        assessmentTimestamp,
        dataSourceMode: pkg.events.length
          ? (isEconomicCalendarLiveAllowed() ? "LIVE_CACHE" : "FIXTURE")
          : "UNAVAILABLE",
        calendarAvailability: pkg.availability,
        calendarFreshness: pkg.freshness,
      });
    }

    const evidence = assessment
      ? adaptExternalMarketIntelligenceToEvidence(assessment, {
          snapshotId: body.snapshotId ? String(body.snapshotId) : null,
        })
      : null;
    const payload = {
      ok: !!assessment && assessment.status !== "BLOCKED",
      providerId: MIF_PROVIDER_ID,
      symbol,
      assessedAt: assessmentTimestamp,
      assessment,
      evidence,
      isWinProbability: false,
      isEventProbability: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      callsOpenAi: false,
      backgroundRefreshEnabled: false,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, assessment ? 200 : 422, payload);
    return true;
  }

  // --- Phase 08 strategy research (read-only; HFM_MT5 only; no continuous worker) ---
  if (url.pathname === `${PATH_PREFIX}/strategy-research/capability` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      scope: "phase08-strategy-research",
      datasetValidation: "IMPLEMENTED",
      historicalSimulation: "REUSED_AND_VERIFIED",
      walkForward: "REUSED_AND_VERIFIED",
      costSensitivity: "IMPLEMENTED",
      regimeBreakdown: "IMPLEMENTED",
      eventPriceResearch: "FIXTURE_ONLY",
      continuousResearchWorker: "DISABLED_BY_POLICY",
      brokerExecution: "DISABLED_BY_POLICY",
      isWinProbability: false,
      isEventProbability: false,
      isProbabilityCalibration: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      note: "RESEARCH_ONLY — reuses Phase 5F historical-research/backtesting; Phase 07 gates unchanged",
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/strategy-research` && req.method === "POST") {
    // Fixture research payloads (bars+trades+events) exceed default 8 KiB MAX_BODY.
    // Bound to 64 KiB like other HFM research POSTs; never silently empty on oversize.
    const STRATEGY_RESEARCH_MAX_BODY = 64 * 1024;
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBodyBounded(req, STRATEGY_RESEARCH_MAX_BODY);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "PAYLOAD_TOO_LARGE") {
        sendJson(res, 413, {
          ok: false,
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: `strategy-research body exceeds ${STRATEGY_RESEARCH_MAX_BODY} bytes`,
          },
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        });
        return true;
      }
      sendJson(res, 400, {
        ok: false,
        error: {
          code: code === "BAD_JSON" ? "BAD_JSON" : "INVALID_BODY",
          message: err instanceof Error ? err.message : "invalid JSON body",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const timeframe = String(body.timeframe || "H1").trim().toUpperCase();
    const strategyId = String(body.strategyId || "TREND_CONTINUATION").trim();
    const assessmentTimestamp = new Date().toISOString();
    const fixtureBars = Array.isArray(body.fixtureBars) ? body.fixtureBars : [];
    const simulatedTrades = Array.isArray(body.simulatedTrades) ? body.simulatedTrades : [];
    const events = Array.isArray(body.fixtureEvents)
      ? body.fixtureEvents
          .map((raw) => normalizeSmtEvent(raw, assessmentTimestamp))
          .filter((e): e is NonNullable<typeof e> => e != null)
      : [];
    const strategyBars = fixtureBars.filter((b) => b && typeof b === "object") as Array<{
      time?: number;
      open?: number;
      high?: number;
      low?: number;
      close?: number;
    }>;
    const strategyGate = strategyBars.length
      ? evaluateMifHttpAnalyticalGate({
          symbol,
          timeframes: [timeframe],
          series: [{ timeframe, bars: historicalBarsAsEvidence(strategyBars) }],
          evidenceKind: "historical",
          mifNativeStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
        })
      : evaluateStoredMifClaimGate({
          symbol,
          dataQualityStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
          candleFormation: "unknown",
        });
    if (refuseClaim(res, sendJson, strategyGate)) return true;
    const assessment = assessMifStrategyResearch({
      providerSymbol: symbol,
      timeframe,
      strategyId,
      strategyVersion: body.strategyVersion ? String(body.strategyVersion) : undefined,
      datasetId: body.datasetId ? String(body.datasetId) : undefined,
      fixtureBars: fixtureBars as never,
      simulatedTrades: simulatedTrades as never,
      regimeLabelsByTradeIndex: Array.isArray(body.regimeLabels)
        ? (body.regimeLabels as string[])
        : undefined,
      events,
      eventSourceMode: events.length ? "FIXTURE" : undefined,
      sourceMode: fixtureBars.length || simulatedTrades.length ? "FIXTURE" : "HISTORICAL_SOURCE",
      walkForward: body.walkForward && typeof body.walkForward === "object"
        ? (body.walkForward as never)
        : null,
      reusedBacktestRunId: body.reusedBacktestRunId ? String(body.reusedBacktestRunId) : null,
      costAssumption: body.costAssumption && typeof body.costAssumption === "object"
        ? (body.costAssumption as never)
        : null,
      costSensitivityGrid: Array.isArray(body.costSensitivityGrid)
        ? (body.costSensitivityGrid as never)
        : undefined,
      multipleComparisonsCount:
        typeof body.multipleComparisonsCount === "number"
          ? body.multipleComparisonsCount
          : 1,
      assessmentTimestamp,
    });
    const evidence = adaptStrategyResearchToEvidence(assessment, {
      snapshotId: body.snapshotId ? String(body.snapshotId) : null,
    });
    const payload = {
      ok: assessment.status !== "BLOCKED" && assessment.status !== "FAILED",
      providerId: MIF_PROVIDER_ID,
      symbol,
      timeframe,
      assessedAt: assessmentTimestamp,
      assessment,
      evidence,
      isWinProbability: false,
      isEventProbability: false,
      isProbabilityCalibration: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      continuousResearchWorker: "DISABLED_BY_POLICY",
      researchOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Phase 09 research reliability (read-only; HFM_MT5 only; no continuous worker) ---
  if (url.pathname === `${PATH_PREFIX}/research-reliability/capability` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      scope: "phase09-research-reliability",
      liveQuoteValidation: "IMPLEMENTED",
      historicalCandleValidation: "REUSED_AND_VERIFIED",
      liveHistoricalCompare: "IMPLEMENTED",
      researchInputGate: "IMPLEMENTED",
      strategyRobustness: "IMPLEMENTED",
      regimeShift: "IMPLEMENTED",
      eventReliability: "IMPLEMENTED",
      continuousReliabilityWorker: "DISABLED_BY_POLICY",
      brokerExecution: "DISABLED_BY_POLICY",
      isWinProbability: false,
      isEventProbability: false,
      isProbabilityCalibration: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      note: "Reliability = evidence quality/completeness — not win probability. Request-driven only.",
    });
    return true;
  }

  if (url.pathname === `${PATH_PREFIX}/research-reliability` && req.method === "POST") {
    const RESEARCH_RELIABILITY_MAX_BODY = 64 * 1024;
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBodyBounded(req, RESEARCH_RELIABILITY_MAX_BODY);
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "PAYLOAD_TOO_LARGE") {
        sendJson(res, 413, {
          ok: false,
          error: {
            code: "PAYLOAD_TOO_LARGE",
            message: `research-reliability body exceeds ${RESEARCH_RELIABILITY_MAX_BODY} bytes`,
          },
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        });
        return true;
      }
      sendJson(res, 400, {
        ok: false,
        error: {
          code: code === "BAD_JSON" ? "BAD_JSON" : "INVALID_BODY",
          message: err instanceof Error ? err.message : "invalid JSON body",
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const symbol = String(body.symbol ?? body.providerSymbol ?? "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const providerRaw = String(body.providerId ?? body.provider ?? MIF_PROVIDER_ID).trim().toUpperCase();
    if (providerRaw !== MIF_PROVIDER_ID) {
      sendJson(res, 400, {
        ok: false,
        error: {
          code: "WRONG_PROVIDER",
          message: `provider ${providerRaw} rejected; only HFM_MT5 permitted (Binance/ForexConnect not allowed for Forex)`,
        },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const timeframe = body.timeframe ? String(body.timeframe).trim().toUpperCase() : "H1";
    const assessmentTimestamp = new Date().toISOString();
    const quoteRaw = body.quote && typeof body.quote === "object" ? (body.quote as Record<string, unknown>) : null;
    const prevRaw =
      body.previousQuote && typeof body.previousQuote === "object"
        ? (body.previousQuote as Record<string, unknown>)
        : null;
    const parseQuote = (raw: Record<string, unknown> | null) => {
      if (!raw) return null;
      return {
        providerId: raw.providerId != null ? String(raw.providerId) : MIF_PROVIDER_ID,
        symbol: String(raw.symbol ?? symbol).trim().toUpperCase(),
        bid: typeof raw.bid === "number" ? raw.bid : null,
        ask: typeof raw.ask === "number" ? raw.ask : null,
        mid: typeof raw.mid === "number" ? raw.mid : undefined,
        spread: typeof raw.spread === "number" ? raw.spread : undefined,
        providerTimestampSec:
          typeof raw.providerTimestampSec === "number"
            ? raw.providerTimestampSec
            : typeof raw.time === "number"
              ? raw.time
              : null,
        receivedAt: raw.receivedAt != null ? String(raw.receivedAt) : null,
        status: raw.status != null ? String(raw.status) : null,
      };
    };
    const lastClosed =
      body.lastClosedCandle && typeof body.lastClosedCandle === "object"
        ? (body.lastClosedCandle as {
            time: number;
            open: number;
            high: number;
            low: number;
            close: number;
          })
        : null;
    const reliabilityBars = Array.isArray(body.fixtureBars) ? body.fixtureBars : [];
    const reliabilityGate =
      reliabilityBars.length || lastClosed
        ? evaluateMifHttpAnalyticalGate({
            symbol,
            timeframes: [timeframe],
            series: [
              {
                timeframe,
                bars: historicalBarsAsEvidence([
                  ...(reliabilityBars as Array<{
                    time?: number;
                    open?: number;
                    high?: number;
                    low?: number;
                    close?: number;
                  }>),
                  ...(lastClosed ? [lastClosed] : []),
                ]),
              },
            ],
            evidenceKind: "historical",
            mifNativeStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
          })
        : evaluateStoredMifClaimGate({
            symbol,
            dataQualityStatus: typeof body.dataQualityStatus === "string" ? body.dataQualityStatus : null,
            candleFormation: "unknown",
          });
    if (refuseClaim(res, sendJson, reliabilityGate)) return true;
    const assessment = assessMifResearchReliability({
      providerSymbol: symbol,
      timeframe,
      quote: body.quote === null ? null : parseQuote(quoteRaw) ?? undefined,
      previousQuote: parseQuote(prevRaw) ?? undefined,
      recentSpreads: Array.isArray(body.recentSpreads)
        ? (body.recentSpreads as number[]).filter((n) => typeof n === "number")
        : undefined,
      fixtureBars: Array.isArray(body.fixtureBars) ? (body.fixtureBars as never) : undefined,
      sourceMode: body.sourceMode
        ? (String(body.sourceMode) as never)
        : Array.isArray(body.fixtureBars) && body.fixtureBars.length
          ? "FIXTURE"
          : undefined,
      datasetId: body.datasetId ? String(body.datasetId) : null,
      lastClosedCandle: lastClosed,
      baselineResearch:
        body.baselineResearch && typeof body.baselineResearch === "object"
          ? (body.baselineResearch as never)
          : null,
      recentResearch:
        body.recentResearch && typeof body.recentResearch === "object"
          ? (body.recentResearch as never)
          : null,
      historicalRegime: body.historicalRegime != null ? String(body.historicalRegime) : null,
      currentRegime: body.currentRegime != null ? String(body.currentRegime) : null,
      eventsProvided: Boolean(body.eventsProvided),
      eventSourceMode: body.eventSourceMode ? (String(body.eventSourceMode) as never) : null,
      liveCalendarAllowed: Boolean(body.liveCalendarAllowed),
      assessmentTimestamp,
    });
    const evidence = adaptResearchReliabilityToEvidence(assessment, {
      snapshotId: body.snapshotId ? String(body.snapshotId) : null,
    });
    const payload = {
      ok: true,
      providerId: MIF_PROVIDER_ID,
      symbol,
      timeframe,
      assessedAt: assessmentTimestamp,
      assessment,
      evidence,
      alerts: assessment.alerts,
      isWinProbability: false,
      isEventProbability: false,
      isProbabilityCalibration: false,
      doesNotConfirmOrInvalidateLifecycleAlone: true,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
      continuousReliabilityWorker: "DISABLED_BY_POLICY",
      researchOnly: true,
    };
    assertNoSecretsInMt5HfmPayload(payload);
    sendJson(res, 200, payload);
    return true;
  }

  // --- Optional OD worker (disabled by default) ---
  if (url.pathname === `${PATH_PREFIX}/worker/status` && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      worker: getMifOdWorkerStatus(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/worker/enable` && req.method === "POST") {
    let body: Record<string, unknown> = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const symbol = String(body.symbol || "").trim().toUpperCase();
    if (!symbol) {
      sendJson(res, 400, {
        ok: false,
        error: { code: "INVALID_INSTRUMENT", message: "symbol required to enable worker" },
        placesOrders: false,
        mutatesBroker: false,
        acceptsForExecution: false,
      });
      return true;
    }
    const worker = await enableMifOdWorker({
      symbol,
      intervalMs: typeof body.intervalMs === "number" ? body.intervalMs : undefined,
    });
    sendJson(res, 200, {
      ok: true,
      worker,
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }
  if (url.pathname === `${PATH_PREFIX}/worker/disable` && req.method === "POST") {
    sendJson(res, 200, {
      ok: true,
      worker: await disableMifOdWorker(),
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    });
    return true;
  }

  sendJson(res, 404, {
    ok: false,
    error: { code: "NOT_FOUND", message: `Unknown MIF route ${url.pathname}` },
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  });
  return true;
}
