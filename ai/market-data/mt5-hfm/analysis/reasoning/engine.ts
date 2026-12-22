/**
 * Phase 5 — HFM AI Reasoning Engine (Chat Completions + vision; analysis-only).
 * Unified input: Phase 2 evidence + Phase 4 scenarios for the exact Charts snapshotId.
 */
import { randomUUID } from "node:crypto";
import { getOpenAiInferenceGate } from "../../../../forex-ai/snapshot-openai/concurrency.js";
import { getForexOpenAiConfigStore } from "../../../../forex-ai/snapshot-openai/config-store.js";
import {
  openAiChatJson,
  openAiChatMultimodalJson,
} from "../../../../forex-ai/snapshot-openai/openai-client.js";
import { isOpenAiVisionEligibleModel } from "../../../../forex-ai/multi-image-openai/vision-policy.js";
import { getHfmCatalogService } from "../../catalog-service.js";
import { getHfmAnalysisStorage } from "../storage.js";
import {
  HFM_REASONING_OPENAI_TIMEOUT_MS,
  HFM_REASONING_PROMPT_VERSION,
  HFM_REASONING_SCHEMA_VERSION,
} from "./constants.js";
import { loadAndValidateHfmReasoningContext } from "./context-gate.js";
import { groundingFromUnifiedAllowlist } from "./grounding.js";
import {
  getActiveReasoningRecord,
  isReasoningLocked,
  patchActiveStatus,
  releaseReasoningLock,
  setActiveReasoningRecord,
  tryAcquireReasoningLock,
} from "./job.js";
import type { HfmReasoningInstrumentMeta } from "./price-precision.js";
import { buildHfmReasoningSystemPrompt, buildHfmReasoningUserPrompt } from "./prompts.js";
import { getHfmReasoningStorage } from "./storage.js";
import type { HfmReasoningErrorCode, HfmReasoningLineage, HfmReasoningRecord } from "./types.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "./structural-evidence-from-snapshot.js";
import {
  buildHfmUnifiedAiAnalysisInput,
  extractPackagesFromLoadedArtifacts,
} from "./unified-input.js";
import {
  buildMockValidReasoningPayload,
  unsafeOutcomeClaim,
  validateHfmReasoningModelResponse,
} from "./validate-response.js";
import {
  applyPrimaryMarketDirection,
  isPredictionBridgeEligible,
} from "./apply-primary-direction.js";
import {
  chartsAssertionContext,
  unsupportedAssertionCategories,
  validationFailureClasses,
} from "./assertion-safety.js";
import {
  HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_ID,
  HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_VERSION,
  HFM_CHARTS_PREDICTION_BRIDGE_ID,
  HFM_CHARTS_PREDICTION_BRIDGE_VERSION,
} from "../prediction-bridge/contracts.js";

function emptyRecord(
  partial: Partial<HfmReasoningRecord> & Pick<HfmReasoningRecord, "analysisId" | "contextId" | "symbol">,
): HfmReasoningRecord {
  return {
    analysisId: partial.analysisId,
    contextId: partial.contextId,
    snapshotId: partial.snapshotId ?? partial.contextId,
    snapshotHash: partial.snapshotHash ?? "",
    symbol: partial.symbol,
    provider: "HFM_MT5",
    status: partial.status ?? "QUEUED",
    createdAt: partial.createdAt ?? new Date().toISOString(),
    completedAt: partial.completedAt ?? null,
    promptVersion: HFM_REASONING_PROMPT_VERSION,
    schemaVersion: HFM_REASONING_SCHEMA_VERSION,
    model: partial.model ?? null,
    errorCode: partial.errorCode ?? null,
    errorMessage: partial.errorMessage ?? null,
    dataQualityStatus: partial.dataQualityStatus ?? null,
    synchronizationStatus: partial.synchronizationStatus ?? null,
    candleCounts: partial.candleCounts ?? {},
    imageRefs: partial.imageRefs ?? [],
    lineage: partial.lineage ?? null,
    usage: partial.usage ?? null,
    result: partial.result ?? null,
    predictionLinkage: partial.predictionLinkage ?? null,
    promptProvenance: partial.promptProvenance ?? null,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
}

function mapOpenAiCode(code: string): HfmReasoningErrorCode {
  switch (code) {
    case "OPENAI_NOT_CONFIGURED":
      return "OPENAI_NOT_CONFIGURED";
    case "OPENAI_RATE_LIMIT":
      return "OPENAI_RATE_LIMITED";
    case "OPENAI_TIMEOUT":
      return "OPENAI_TIMEOUT";
    case "OPENAI_AUTH_ERROR":
      return "OPENAI_NOT_CONFIGURED";
    default:
      return "OPENAI_REQUEST_FAILED";
  }
}

export async function runHfmAiReasoning(input: {
  contextId: string;
}): Promise<HfmReasoningRecord> {
  if (!tryAcquireReasoningLock()) {
    const active = getActiveReasoningRecord();
    return emptyRecord({
      analysisId: active?.analysisId ?? randomUUID(),
      contextId: input.contextId,
      symbol: active?.symbol ?? "UNKNOWN",
      status: "REJECTED",
      errorCode: "REASONING_JOB_ALREADY_RUNNING",
      errorMessage: "Another HFM AI reasoning job is already running",
      completedAt: new Date().toISOString(),
    });
  }

  const analysisId = randomUUID();
  let record = emptyRecord({
    analysisId,
    contextId: String(input.contextId || "").trim(),
    symbol: "PENDING",
    status: "VALIDATING_CONTEXT",
  });
  setActiveReasoningRecord(record);

  const storage = getHfmReasoningStorage();

  try {
    const gate = await loadAndValidateHfmReasoningContext(input.contextId);
    if (!gate.ok) {
      record = {
        ...record,
        status: "REJECTED",
        errorCode: gate.code,
        errorMessage: gate.message,
        completedAt: new Date().toISOString(),
      };
      setActiveReasoningRecord(record);
      await storage.save(record).catch(() => undefined);
      return record;
    }

    const { evidence } = gate;
    record = {
      ...record,
      contextId: evidence.contextId,
      snapshotId: evidence.snapshotId,
      snapshotHash: evidence.snapshotHash,
      symbol: evidence.symbol,
      status: "PREPARING_EVIDENCE",
      dataQualityStatus: evidence.context.snapshot?.dataQuality.status ?? null,
      synchronizationStatus: evidence.context.snapshot?.synchronization.status ?? null,
      imageRefs: evidence.imageRefs,
    };
    setActiveReasoningRecord(record);

    // Phase 5 — load Phase 2/3 intelligence + Phase 4 scenario for exact snapshotId
    const analysisStorage = getHfmAnalysisStorage();
    const [orchRaw, scenarioRaw] = await Promise.all([
      analysisStorage.loadIntelligenceOrchestration(evidence.snapshotId),
      analysisStorage.loadScenarioPackage(evidence.snapshotId),
    ]);
    const { orchestration, scenarioPackage } = extractPackagesFromLoadedArtifacts({
      orchestrationRaw: orchRaw,
      scenarioRaw,
    });

    // Phase 7 — cache-only fundamentals join (never live HTTP; ranking unaffected).
    let fundamentalPackage: Record<string, unknown> | null = null;
    try {
      const { buildHfmFundamentalsPackageForSnapshot, summarizeFundamentalsForUnifiedInput } =
        await import("../../fundamentals/index.js");
      const fundPkg = await buildHfmFundamentalsPackageForSnapshot({
        snapshotId: evidence.snapshotId,
        symbol: String(evidence.context.snapshot?.symbol ?? ""),
        asOfUtc: evidence.context.snapshot?.capturedAt,
        persist: true,
      });
      fundamentalPackage = summarizeFundamentalsForUnifiedInput(fundPkg);
    } catch {
      fundamentalPackage = {
        availability: "UNAVAILABLE",
        informationalOnly: true,
        rankingUnaffected: true,
        events: [],
        qualityWarnings: ["FUNDAMENTALS_JOIN_FAILED"],
      };
    }

    // P02-F005 / P02-DEP-CHARTS-A2: MS typed evidence + A2 typed zone evidence → unified input.
    // Do not fabricate graphs/zones or append ids in prompts from tests.
    let typedStructuralEvidence: Record<string, unknown> | null = null;
    let typedSrEvidence: Record<string, unknown> | null = null;
    let typedLiquidityEvidence: Record<string, unknown> | null = null;
    let typedRegimeEvidence: Record<string, unknown> | null = null;
    let typedMomentumEvidence: Record<string, unknown> | null = null;
    let typedPriceDisplacementEvidence: Record<string, unknown> | null = null;
    let typedBuyerSellerPressureEvidence: Record<string, unknown> | null = null;
    let typedCandlestickPatternsEvidence: Record<string, unknown> | null = null;
    try {
      const snap = evidence.context.snapshot;
      if (snap) {
        const built = buildTypedStructuralEvidenceFromChartsSnapshot({
          snapshot: snap,
          assessmentTimestamp: snap.capturedAt,
          pointInTimeMode: "live",
        });
        if (built.typed) {
          typedStructuralEvidence = built.typed as unknown as Record<string, unknown>;
        }
        if (built.typedSr) {
          typedSrEvidence = built.typedSr as unknown as Record<string, unknown>;
        }
        if (built.typedLiquidity) {
          typedLiquidityEvidence = built.typedLiquidity as unknown as Record<string, unknown>;
        }
        if (built.typedRegime) {
          typedRegimeEvidence = built.typedRegime as unknown as Record<string, unknown>;
        }
        if (built.typedMomentum) {
          typedMomentumEvidence = built.typedMomentum as unknown as Record<string, unknown>;
        }
        if (built.typedPriceDisplacement) {
          typedPriceDisplacementEvidence = built.typedPriceDisplacement as unknown as Record<string, unknown>;
        }
        if (built.typedBuyerSellerPressure) {
          typedBuyerSellerPressureEvidence =
            built.typedBuyerSellerPressure as unknown as Record<string, unknown>;
        }
        if (built.typedCandlestickPatterns) {
          typedCandlestickPatternsEvidence =
            built.typedCandlestickPatterns as unknown as Record<string, unknown>;
        }
      }
    } catch {
      typedStructuralEvidence = null;
      typedSrEvidence = null;
      typedLiquidityEvidence = null;
      typedRegimeEvidence = null;
      typedMomentumEvidence = null;
      typedPriceDisplacementEvidence = null;
      typedBuyerSellerPressureEvidence = null;
      typedCandlestickPatternsEvidence = null;
    }

    const unified = buildHfmUnifiedAiAnalysisInput({
      analysisId,
      context: evidence.context,
      imageRefs: evidence.imageRefs,
      orchestration,
      scenarioPackage,
      fundamentalPackage,
      typedStructuralEvidence,
      typedSrEvidence,
      typedLiquidityEvidence,
      typedRegimeEvidence,
      typedMomentumEvidence,
      typedPriceDisplacementEvidence,
      typedBuyerSellerPressureEvidence,
      typedCandlestickPatternsEvidence,
    });

    const lineageBase: HfmReasoningLineage = {
      unifiedInputIdentity: unified.unifiedInputIdentity,
      evidencePackageId: unified.evidencePackageId,
      scenarioPackageId: unified.scenarioPackageId,
      scenarioIds: unified.scenarioIds,
      selectedScenarioId: null,
      inputCompleteness: unified.completeness,
      groundingStatus: "NOT_APPLICABLE",
      rankingReference: unified.grounding.scenarioOutcome,
    };

    record = {
      ...record,
      candleCounts: unified.candleCounts,
      lineage: lineageBase,
    };
    setActiveReasoningRecord(record);

    const config = getForexOpenAiConfigStore();
    const publicStatus = await config.getPublicStatus();
    if (!publicStatus.vaultUnlocked) {
      record = {
        ...record,
        status: "FAILED",
        errorCode: "OPENAI_VAULT_LOCKED",
        errorMessage: "OpenAI secret vault is locked",
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "SKIPPED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }
    if (!publicStatus.configured) {
      record = {
        ...record,
        status: "FAILED",
        errorCode: "OPENAI_NOT_CONFIGURED",
        errorMessage: "OpenAI API key is not configured",
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "SKIPPED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }
    const model = publicStatus.model;
    if (!isOpenAiVisionEligibleModel(model)) {
      record = {
        ...record,
        status: "FAILED",
        model,
        errorCode: "OPENAI_MODEL_UNSUPPORTED",
        errorMessage: `Configured model "${model}" is not vision-eligible for chart image analysis`,
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "SKIPPED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }

    const apiKey = await config.getApiKey();
    if (!apiKey) {
      record = {
        ...record,
        status: "FAILED",
        model,
        errorCode: "OPENAI_NOT_CONFIGURED",
        errorMessage: "OpenAI API key unavailable",
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "SKIPPED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }

    record = { ...record, status: "WAITING_FOR_OPENAI", model };
    patchActiveStatus("WAITING_FOR_OPENAI");

    const system = buildHfmReasoningSystemPrompt();
    const userText = buildHfmReasoningUserPrompt(unified.json);
    const { buildHfmPromptProvenance } = await import("./prompt-provenance.js");
    const promptProvenance = buildHfmPromptProvenance({
      systemPrompt: system,
      userPrompt: userText,
      unifiedJson: unified.json,
      model,
      analysisId,
      snapshotId: evidence.snapshotId,
      evidencePackageId: unified.evidencePackageId,
      scenarioPackageId: unified.scenarioPackageId,
      unifiedInputIdentity: unified.unifiedInputIdentity,
    });
    // Images in TF order H1→M5; do not log base64. Exactly four images (H4 text-only).
    const images = evidence.images.map((img) => ({
      mimeType: img.mimeType,
      base64: img.base64,
    }));

    const gateExclusive = getOpenAiInferenceGate();
    record = { ...record, status: "REASONING", promptProvenance };
    setActiveReasoningRecord(record);
    await storage.save(record).catch(() => undefined);

    const chat = await gateExclusive.runExclusive(evidence.snapshotId, async () =>
      openAiChatMultimodalJson({
        apiKey,
        model,
        system,
        userText,
        images,
        timeoutMs: HFM_REASONING_OPENAI_TIMEOUT_MS,
      }),
    );

    // Drop image buffers from local scope ASAP (GC); evidence.images still held until return.
    images.length = 0;

    if (!chat.ok || !chat.data) {
      record = {
        ...record,
        status: "FAILED",
        errorCode: mapOpenAiCode(chat.code),
        errorMessage: chat.error ?? chat.code,
        usage: {
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
          latencyMs: chat.latencyMs,
        },
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "SKIPPED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }

    record = { ...record, status: "VALIDATING_RESPONSE" };
    setActiveReasoningRecord(record);

    const usageObj = (chat.data.usage as Record<string, unknown> | undefined) ?? undefined;
    const expectedIds = {
      symbol: evidence.symbol,
      contextId: evidence.contextId,
      snapshotId: evidence.snapshotId,
      snapshotHash: evidence.snapshotHash,
      model,
      analysisId,
    };
    let instrument: HfmReasoningInstrumentMeta | null = null;
    try {
      const cat = await getHfmCatalogService().getSymbol(evidence.symbol);
      if (cat && cat.symbol) {
        instrument = {
          symbol: cat.symbol,
          digits: cat.digits ?? null,
          point: cat.point ?? null,
          tickSize: cat.tickSize ?? null,
          source: "HFM_CATALOG",
        };
      }
    } catch {
      instrument = null;
    }

    const grounding = groundingFromUnifiedAllowlist({
      analysisId,
      grounding: unified.grounding,
      inputCompleteness: unified.completeness,
      evidencePackageId: unified.evidencePackageId,
      scenarioPackageId: unified.scenarioPackageId,
      unifiedInputIdentity: unified.unifiedInputIdentity,
      tickSize: instrument?.tickSize ?? null,
    });

    let validated = validateHfmReasoningModelResponse({
      raw: chat.data,
      expected: expectedIds,
      instrument,
      grounding,
    });
    if (!validated.ok && typeof chat.rawText === "string") {
      validated = validateHfmReasoningModelResponse({
        raw: chat.rawText,
        expected: expectedIds,
        instrument,
        grounding,
      });
    }
    if (!validated.ok) {
      const keys = chat.data && typeof chat.data === "object"
        ? Object.keys(chat.data as object).slice(0, 20).join(",")
        : "none";
      // One bounded text-only repair attempt (no images) to reformat into schema.
      const validationError = validated.error;
      const repair = await gateExclusive.runExclusive(`${evidence.snapshotId}:repair`, async () =>
        openAiChatJson({
          apiKey,
          model,
          system: buildHfmReasoningSystemPrompt(),
          user: [
            "Your previous JSON did not match the required schema v1.2 / prompt v1.3.",
            `Validation error: ${validationError}`,
            `Observed top-level keys: ${keys}`,
            "Return ONLY a corrected JSON object with the required top-level keys,",
            "including marketDirection (BUY|SELL), executionReadiness, decision{action:BUY|SELL,confidence,confidenceLabel,summary},",
            "decisionStatus (may be WAITING_FOR_CONFIRMATION while direction is BUY/SELL),",
            "bullishAssessment, bearishAssessment, deterministicDisagreement, confidenceSemantics,",
            "selectedScenarioId, supportingEvidenceIds, conflictingEvidenceIds.",
            "Primary direction is BUY or SELL only when supported by evidence; otherwise omit it and use WAITING_FOR_CONFIRMATION. Do not invent entry prices when setup is not READY.",
            "Cite only availableEvidenceIds / availableScenarioIds from the unified input.",
            "Reuse the same market conclusions; do not invent new OHLC or prices.",
            `analysisId=${analysisId}`,
            `contextId=${evidence.contextId}`,
            `snapshotId=${evidence.snapshotId}`,
            `snapshotHash=${evidence.snapshotHash}`,
            `symbol=${evidence.symbol}`,
            `provider=HFM_MT5`,
            "Previous JSON (truncated):",
            JSON.stringify(chat.data).slice(0, 6000),
          ].join("\n"),
          timeoutMs: HFM_REASONING_OPENAI_TIMEOUT_MS,
        }),
      );
      if (repair.ok && repair.data) {
        validated = validateHfmReasoningModelResponse({
          raw: repair.data,
          expected: expectedIds,
          instrument,
          grounding,
        });
      }
      if (!validated.ok) {
        const fieldDiag = (() => {
          const src = repair.ok && repair.data ? repair.data : chat.data;
          if (!src || typeof src !== "object") return "payload=missing";
          const root = src as Record<string, unknown>;
          const typeOf = (k: string) => {
            const v = root[k];
            if (v === null) return `${k}=null`;
            if (Array.isArray(v)) return `${k}=array(${v.length})`;
            if (typeof v === "object") return `${k}=object(${Object.keys(v as object).slice(0, 8).join(",")})`;
            return `${k}=${typeof v}`;
          };
          const parts = [
            typeOf("decision"),
            typeOf("bullishAssessment"),
            typeOf("bearishAssessment"),
            typeOf("deterministicDisagreement"),
            typeOf("marketOverview"),
            typeOf("timeframeAnalysis"),
            typeOf("scenarios"),
            typeOf("tradePlan"),
            typeOf("evidence"),
            typeOf("riskAssessment"),
            typeOf("nextConfirmation"),
          ];
          const dec = root.decision;
          if (dec && typeof dec === "object") {
            const o = dec as Record<string, unknown>;
            parts.push(`action=${String(o.action)} label=${String(o.confidenceLabel)}`);
          }
          return parts.join("; ");
        })();

        // Deterministic fusion fallback — still emit BUY|SELL when model schema fails.
        // P12-F015: no fabricated BUY — without a supported basis the fallback abstains.
        const fusionPkg = orchestration?.directionalFusion;
        const fusionMinimal = fusionPkg?.conviction.tieBreakReason === "DETERMINISTIC_FALLBACK_BUY_MINIMAL";
        const fusionDir: "BUY" | "SELL" | null =
          (!fusionMinimal ? fusionPkg?.conviction.direction : null)
          ?? (scenarioPackage?.strongerSide === "BEARISH"
            ? "SELL"
            : scenarioPackage?.strongerSide === "BULLISH"
            ? "BUY"
            : null);
        const fusionFallbackRaw = buildMockValidReasoningPayload({
          symbol: evidence.symbol,
          contextId: evidence.contextId,
          snapshotId: evidence.snapshotId,
          snapshotHash: evidence.snapshotHash,
          model,
          action: fusionDir ?? "WAITING_FOR_CONFIRMATION",
          analysisId,
        });
        fusionFallbackRaw.decisionStatus = "WAITING_FOR_CONFIRMATION";
        if (fusionDir) fusionFallbackRaw.marketDirection = fusionDir;
        else delete fusionFallbackRaw.marketDirection;
        fusionFallbackRaw.executionReadiness = "WAITING_FOR_CONFIRMATION";
        fusionFallbackRaw.analysisStatus = "COMPLETED_WITH_GAPS";
        // P12-F024: the rejected model text and raw validator detail are never re-embedded in
        // customer-visible fallback content; only the stable error code is shown.
        (fusionFallbackRaw.decision as Record<string, unknown>).summary =
          `Deterministic directional fusion fallback (${fusionDir ?? "ABSTAINED"}). ` +
          `Model response rejected (${validated.code}). ` +
          "Analytical bias only — not execution authorization.";
        (fusionFallbackRaw.decision as Record<string, unknown>).confidence = Math.min(
          40,
          orchestration?.directionalFusion?.conviction.directionalConvictionScore ?? 25,
        );
        (fusionFallbackRaw.decision as Record<string, unknown>).confidenceLabel = "LOW";
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).direction = "NONE";
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).setupStatus = "WAITING";
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).entryZone = { low: null, high: null };
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).stopLoss = null;
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).takeProfitTargets = [];
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).invalidationPrice = null;
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).riskRewardEstimate = null;
        (fusionFallbackRaw.tradePlan as Record<string, unknown>).explanation =
          "Entry unavailable — fusion fallback directional assessment only.";
        (fusionFallbackRaw.evidence as Record<string, unknown>).uncertainties = [
          `MODEL_VALIDATION_FAILED:${validated.code}`,
          `MODEL_VALIDATION_FAILURE_CLASSES:${validationFailureClasses(validated.error).join(",") || "UNSPECIFIED"}`,
        ];
        (fusionFallbackRaw.evidence as Record<string, unknown>).dataQualityWarnings = [
          "FUSION_FALLBACK_AFTER_MODEL_VALIDATION_FAILURE",
        ];
        const fallbackValidated = validateHfmReasoningModelResponse({
          raw: fusionFallbackRaw,
          expected: expectedIds,
          instrument,
          grounding,
        });
        if (fallbackValidated.ok) {
          validated = fallbackValidated;
        } else {
          record = {
            ...record,
            status: "FAILED",
            errorCode: validated.code as HfmReasoningErrorCode,
            errorMessage: `${validated.error} (topKeys=${keys}; ${fieldDiag}; fallback=${fallbackValidated.error})`.slice(0, 500),
            usage: {
              promptTokens: numOrNull(usageObj?.prompt_tokens),
              completionTokens: numOrNull(usageObj?.completion_tokens),
              totalTokens: numOrNull(usageObj?.total_tokens),
              latencyMs: (chat.latencyMs ?? 0) + (repair.latencyMs ?? 0),
            },
            completedAt: new Date().toISOString(),
            lineage: { ...lineageBase, groundingStatus: "FAILED" },
          };
          setActiveReasoningRecord(record);
          await storage.save(record);
          return record;
        }
      }
    }

    // Force trusted identity fields (never trust model alone).
    // Apply deterministic BUY|SELL primary direction from evidence fusion.
    const result = applyPrimaryMarketDirection({
      result: {
        ...validated.result,
        provider: "HFM_MT5" as const,
        symbol: evidence.symbol,
        contextId: evidence.contextId,
        snapshotId: evidence.snapshotId,
        snapshotHash: evidence.snapshotHash,
        analysisId,
        model,
        unifiedInputIdentity: unified.unifiedInputIdentity,
        evidencePackageId: unified.evidencePackageId,
        scenarioPackageId: unified.scenarioPackageId,
        inputCompleteness: unified.completeness,
        placesOrders: false as const,
        mutatesBroker: false as const,
        acceptsForExecution: false as const,
      },
      fusion: orchestration?.directionalFusion ?? null,
      strongerSide: scenarioPackage?.strongerSide ?? null,
    });

    if (unsafeOutcomeClaim(result)) throw new Error("Unsupported outcome claim");
    // P12-F024: final public-payload boundary. The same scan runs AFTER every transformation
    // (direction application, abstention note, fallback construction) on the complete result.
    const finalAssertionCategories = unsupportedAssertionCategories(
      result,
      chartsAssertionContext(result, grounding, instrument?.tickSize),
    );
    if (finalAssertionCategories.length) {
      record = {
        ...record,
        status: "FAILED",
        errorCode: "INVALID_MODEL_RESPONSE" as HfmReasoningErrorCode,
        errorMessage: `Unsupported customer-visible assertion in final payload: ${finalAssertionCategories.join(",")}`.slice(0, 500),
        completedAt: new Date().toISOString(),
        lineage: { ...lineageBase, groundingStatus: "FAILED" },
      };
      setActiveReasoningRecord(record);
      await storage.save(record);
      return record;
    }
    record = {
      ...record,
      status: "COMPLETED",
      result,
      promptProvenance,
      errorCode: null,
      errorMessage: null,
      usage: {
        promptTokens: numOrNull(usageObj?.prompt_tokens),
        completionTokens: numOrNull(usageObj?.completion_tokens),
        totalTokens: numOrNull(usageObj?.total_tokens),
        latencyMs: chat.latencyMs,
      },
      completedAt: new Date().toISOString(),
      lineage: {
        ...lineageBase,
        selectedScenarioId: result.selectedScenarioId,
        groundingStatus: "PASSED",
      },
    };

    // P8.A — bridge only when setup is CONFIRMED+READY (direction alone is not enough).
    // Failures never drop the analysis; unconfirmed BUY/SELL skip without fake predictions.
    try {
      const {
        applyPredictionLinkage,
        bridgeChartsReasoningToPrediction,
      } = await import("../prediction-bridge/index.js");
      if (!isPredictionBridgeEligible(result)) {
        record = {
          ...record,
          predictionLinkage: {
            bridgeContractId: HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_ID,
            bridgeContractVersion: HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_VERSION,
            bridgeId: HFM_CHARTS_PREDICTION_BRIDGE_ID,
            bridgeVersion: HFM_CHARTS_PREDICTION_BRIDGE_VERSION,
            status: "SKIPPED",
            predictionId: null,
            snapshotHash: null,
            decisionAction: result.decision?.action ?? null,
            scenarioId: result.selectedScenarioId ?? null,
            setupFingerprint: null,
            evidencePackageId: result.evidencePackageId ?? null,
            scenarioPackageId: result.scenarioPackageId ?? null,
            reason: `NOT_EXECUTION_READY:${result.executionReadiness ?? result.decisionStatus}`,
            bridgedAt: new Date().toISOString(),
            placesOrders: false,
            mutatesBroker: false,
            acceptsForExecution: false,
          },
        };
      } else {
        const bridgeResult = await bridgeChartsReasoningToPrediction({
          record,
          context: evidence.context,
          scenarioPackage,
        });
        record = applyPredictionLinkage(record, bridgeResult);
      }
    } catch (bridgeErr) {
      const message =
        bridgeErr instanceof Error ? bridgeErr.message : String(bridgeErr);
      record = {
        ...record,
        predictionLinkage: {
          bridgeContractId: HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_ID,
          bridgeContractVersion: HFM_CHARTS_PREDICTION_BRIDGE_CONTRACT_VERSION,
          bridgeId: HFM_CHARTS_PREDICTION_BRIDGE_ID,
          bridgeVersion: HFM_CHARTS_PREDICTION_BRIDGE_VERSION,
          status: "FAILED",
          predictionId: null,
          snapshotHash: null,
          decisionAction: result.decision?.action ?? null,
          scenarioId: result.selectedScenarioId ?? null,
          setupFingerprint: null,
          evidencePackageId: result.evidencePackageId ?? null,
          scenarioPackageId: result.scenarioPackageId ?? null,
          reason: `BRIDGE_EXCEPTION:${message}`.slice(0, 200),
          bridgedAt: new Date().toISOString(),
          placesOrders: false,
          mutatesBroker: false,
          acceptsForExecution: false,
        },
      };
    }

    setActiveReasoningRecord(record);
    await storage.save(record);
    return record;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const code =
      /queue is full/i.test(message)
        ? "REASONING_JOB_ALREADY_RUNNING"
        : /snapshot_mismatch|symbol_mismatch|package_identity/i.test(message)
        ? "PACKAGE_IDENTITY_MISMATCH"
        : ("OPENAI_REQUEST_FAILED" as HfmReasoningErrorCode);
    record = {
      ...record,
      status: "FAILED",
      errorCode: code,
      errorMessage: message.slice(0, 500),
      completedAt: new Date().toISOString(),
    };
    setActiveReasoningRecord(record);
    try {
      await storage.save(record);
    } catch {
      record = {
        ...record,
        errorCode: "REASONING_STORAGE_FAILED",
      };
    }
    return record;
  } finally {
    releaseReasoningLock();
  }
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function getHfmReasoningStatus(): {
  locked: boolean;
  active: HfmReasoningRecord | null;
} {
  return { locked: isReasoningLocked(), active: getActiveReasoningRecord() };
}
