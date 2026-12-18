/**
 * Phase 11 — assessMifHarmonicPatterns public entry.
 * Deterministic harmonic XABCD patterns only. No LLM. No execution.
 * Strict LIVE/HISTORICAL_AS_OF consumes admitted observations and the A1 graph.
 */
import { DEFAULT_STRUCTURE_PARAMS, mergeStructureParams } from "../../../../../forex-structure/params.js";
import { detectSwings } from "../../../../../forex-structure/swings.js";
import type { StructureRuleParams } from "../../../../../forex-structure/types.js";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import type { MifUnifiedQualityAssessment } from "../../quality/unified/types.js";
import { mifCandlesToStructureCandles } from "../adapter/mif-to-structure-candle.js";
import {
  evaluateMifAnalyticalQualityGate,
  type MifQualityGateSource,
} from "../quality/assessment-quality-gate.js";
import { qualityAssessmentSeriesMatches } from "../quality/quality-series-bind.js";
import { graphSwingsToStructureSwings } from "../market-structure/swing-graph.js";
import { resolvePatternAtr } from "../patterns/atr.js";
import {
  MIF_HAR_ADAPTER_BLOCKED,
  MIF_HAR_ADMISSION_DENIED,
  MIF_HAR_ATR_UNAVAILABLE,
  MIF_HAR_DETECTIONS_CAP,
  MIF_HAR_GRAPH_NOT_APPLICABLE,
  MIF_HAR_INSUFFICIENT_SWINGS,
  MIF_HAR_NO_CANDIDATES,
  MIF_HAR_OK,
  MIF_HAR_POLICY_INVALID,
  MIF_HAR_POLICY_UNAVAILABLE,
  MIF_HAR_PRZ_NONCONVERGENT,
  MIF_HAR_QUALITY_BLOCKED,
  MIF_HAR_QUALITY_DISALLOWS_CONFIRMED,
  MIF_HAR_QUALITY_MISSING,
  MIF_HAR_QUALITY_SERIES_MISMATCH,
  MIF_HAR_SELECTOR_INVALID,
  type MifHarmonicReasonCode,
} from "./codes.js";
import {
  MIF_HARMONIC_ATR_METHOD_ID,
  MIF_HARMONIC_PATTERNS_CONTRACT_ID,
  MIF_HARMONIC_PATTERNS_CONTRACT_VERSION,
  MIF_HARMONIC_PATTERNS_ENGINE_ID,
  MIF_HARMONIC_PATTERNS_ENGINE_VERSION,
  MIF_HARMONIC_PATTERNS_POLICY_ID,
  MIF_HARMONIC_PATTERNS_POLICY_VERSION,
} from "./contracts.js";
import { buildHarmonicDiagnostics } from "./diagnostics.js";
import { evaluateHarmonicCandidate } from "./evaluate-candidate.js";
import {
  MIF_POLICY_HFM_HARMONIC_PATTERNS,
  validateMifHarmonicPolicy,
  type MifHarmonicPolicyRegistry,
} from "./policies.js";
import { selectXabcdWindowsDetailed, swingToHarmonicPivot } from "./select-xabcd.js";
import {
  compareHarmonicDetections,
  computeHarmonicInputIdentity,
} from "./stable-identity.js";
import {
  publicationHarmonic,
  qualifyHarmonic,
  type HarmonicContext,
} from "./authority.js";
import type {
  MifHarmonicAssessment,
  MifHarmonicAssessmentStatus,
  MifHarmonicDetection,
  MifHarmonicFinding,
  MifHarmonicPolicy,
} from "./types.js";

export interface AssessMifHarmonicPatternsInput extends HarmonicContext {
  candles: readonly MifCanonicalCandle[];
  providerSymbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  quality:
    | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
    | { kind: "step3-unified-quality"; assessment: MifUnifiedQualityAssessment }
    | null;
  policy?: MifHarmonicPolicy | null;
  policyId?: string;
  policyVersion?: string;
  policyRegistry?: MifHarmonicPolicyRegistry | null;
  structureParams?: Partial<StructureRuleParams>;
  assessmentTimestamp?: string;
  assessmentId?: string;
}

function resolvePolicy(input: AssessMifHarmonicPatternsInput): {
  policy: MifHarmonicPolicy | null;
  findings: MifHarmonicFinding[];
} {
  const findings: MifHarmonicFinding[] = [];
  if (input.policy) {
    const v = validateMifHarmonicPolicy(input.policy);
    if (!v.ok) {
      findings.push({
        code: MIF_HAR_POLICY_INVALID,
        severity: "blocking",
        message: `invalid policy: ${v.errors.join("; ")}`,
      });
      return { policy: null, findings };
    }
    return { policy: Object.freeze(structuredClone(input.policy)), findings };
  }
  const policyId = input.policyId ?? MIF_HARMONIC_PATTERNS_POLICY_ID;
  const policyVersion = input.policyVersion ?? MIF_HARMONIC_PATTERNS_POLICY_VERSION;
  if (input.policyRegistry) {
    const found = input.policyRegistry.get(policyId, policyVersion);
    if (!found) {
      findings.push({
        code: MIF_HAR_POLICY_UNAVAILABLE,
        severity: "blocking",
        message: `policy ${policyId}@${policyVersion} unavailable`,
      });
      return { policy: null, findings };
    }
    return { policy: found, findings };
  }
  if (
    policyId === MIF_HARMONIC_PATTERNS_POLICY_ID
    && policyVersion === MIF_HARMONIC_PATTERNS_POLICY_VERSION
  ) {
    return { policy: MIF_POLICY_HFM_HARMONIC_PATTERNS, findings };
  }
  findings.push({
    code: MIF_HAR_POLICY_UNAVAILABLE,
    severity: "blocking",
    message: `policy ${policyId}@${policyVersion} unavailable (no registry)`,
  });
  return { policy: null, findings };
}

function buildAssessment(input: {
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policy: MifHarmonicPolicy | null;
  status: MifHarmonicAssessmentStatus;
  findings: MifHarmonicFinding[];
  qualityRef: MifHarmonicAssessment["qualityRef"];
  detections: MifHarmonicDetection[];
  diagnostics: MifHarmonicAssessment["diagnostics"];
  candles: readonly MifCanonicalCandle[];
  assessmentTimestamp: string;
  assessmentId?: string;
  graphIdentity?: string | null;
  evaluation?: string | null;
  cutoff?: number | null;
}): MifHarmonicAssessment {
  const policyForIdentity = input.policy ?? MIF_POLICY_HFM_HARMONIC_PATTERNS;
  const inputIdentity = computeHarmonicInputIdentity({
    contractId: MIF_HARMONIC_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_HARMONIC_PATTERNS_CONTRACT_VERSION,
    engineId: MIF_HARMONIC_PATTERNS_ENGINE_ID,
    engineVersion: MIF_HARMONIC_PATTERNS_ENGINE_VERSION,
    policy: policyForIdentity,
    providerSymbol: input.providerSymbol,
    timeframe: input.timeframe,
    candles: input.candles,
    qualityInputIdentity: input.qualityRef.inputIdentity,
    detections: input.detections,
    graphIdentity: input.graphIdentity,
    evaluation: input.evaluation,
    cutoff: input.cutoff,
  });
  const warningCodes = input.findings.filter((f) => f.severity === "warning").map((f) => f.code);
  const blockingCodes = input.findings.filter((f) => f.severity === "blocking").map((f) => f.code);
  return {
    contractId: MIF_HARMONIC_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_HARMONIC_PATTERNS_CONTRACT_VERSION,
    scope: "step2-harmonic-patterns",
    assessmentId: `har:${inputIdentity}`,
    inputIdentity,
    traceId: input.assessmentId,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    instrument: input.instrument,
    policyId: input.policy?.policyId ?? null,
    policyVersion: input.policy?.policyVersion ?? null,
    engineId: MIF_HARMONIC_PATTERNS_ENGINE_ID,
    engineVersion: MIF_HARMONIC_PATTERNS_ENGINE_VERSION,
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
    analyticalHarmonicInformationOnly: true,
  };
}

function finish(
  input: AssessMifHarmonicPatternsInput,
  q: ReturnType<typeof qualifyHarmonic>,
  built: MifHarmonicAssessment,
  policy: MifHarmonicPolicy | null,
): MifHarmonicAssessment {
  built.evidence = publicationHarmonic(input, q, built, policy);
  return structuredClone(built);
}

/**
 * Detect Gartley / Bat / Butterfly / Crab / Shark on HFM_MT5 canonical candles.
 */
export function assessMifHarmonicPatterns(
  input: AssessMifHarmonicPatternsInput,
): MifHarmonicAssessment {
  if (!Array.isArray(input.candles) || input.candles.length > 1200) {
    throw new RangeError("A11 window exceeds 1200");
  }
  const q = qualifyHarmonic(input);
  const providerSymbol = String(input.providerSymbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim();
  const assessmentTimestamp = input.assessmentTimestamp ?? new Date().toISOString();
  const instrument = input.instrument ?? null;
  const candles = q.strict ? q.candles : (input.candles ?? []);
  const meta = { graphIdentity: q.graph?.graphIdentity ?? null, evaluation: q.evaluation, cutoff: q.cutoff };

  const { policy, findings: policyFindings } = resolvePolicy(input);
  if (!policy) {
    return finish(input, q, buildAssessment({
      providerSymbol,
      timeframe,
      instrument,
      policy: null,
      status: "BLOCKED",
      findings: policyFindings,
      qualityRef: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: policyFindings[0]?.message ?? "policy unavailable",
        confirmedSwingCount: 0,
        provisionalSwingCount: 0,
        candidateCount: 0,
        detections: [],
        atrMethodId: MIF_HARMONIC_ATR_METHOD_ID,
        atrValue: null,
        atrPeriod: 14,
      }),
      candles,
      assessmentTimestamp,
      assessmentId: input.assessmentId,
      ...meta,
    }), null);
  }

  const gate = evaluateMifAnalyticalQualityGate({
    quality: input.quality as MifQualityGateSource | null,
    allowedStatusesForConfirmedAnchors: policy.allowedQualityStatusesForConfirmed,
  });
  const qualityRef: MifHarmonicAssessment["qualityRef"] = {
    sourceKind: gate.sourceKind,
    status: gate.qualityStatus,
    inputIdentity: gate.qualityInputIdentity,
    assessmentId: gate.qualityAssessmentId,
  };
  const findings: MifHarmonicFinding[] = [...policyFindings];
  const seriesBound = !input.quality || qualityAssessmentSeriesMatches(input.quality, input.candles ?? [], providerSymbol, timeframe);
  const allowConfirmed = gate.allowsConfirmedAnchors && seriesBound && (!q.strict || (!q.reasons.length && qualityRef.status === "VALID"));
  const allowForming = policy.allowedQualityStatusesForForming.includes(gate.qualityStatus) && seriesBound;

  if (!seriesBound) {
    findings.push({
      code: MIF_HAR_QUALITY_SERIES_MISMATCH,
      severity: "blocking",
      message: "quality assessment is not bound to the evaluated series",
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: "quality series mismatch", confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  if (q.strict && q.reasons.length) {
    findings.push({
      code: q.reasons.includes("QUALITY_SERIES_MISMATCH") ? MIF_HAR_QUALITY_SERIES_MISMATCH
        : q.reasons.some((r) => /GRAPH/i.test(r)) ? MIF_HAR_GRAPH_NOT_APPLICABLE
        : MIF_HAR_ADMISSION_DENIED,
      severity: "blocking",
      message: q.reasons.join(", "),
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: q.reasons.join(", "), confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  if (!gate.present) {
    findings.push({ code: MIF_HAR_QUALITY_MISSING, severity: "blocking", message: gate.message });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "INSUFFICIENT_DATA", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: gate.message, confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  if (gate.qualityStatus === "BLOCKED") {
    findings.push({ code: MIF_HAR_QUALITY_BLOCKED, severity: "blocking", message: gate.message });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: gate.message, confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  if (!allowConfirmed && !allowForming) {
    findings.push({
      code: MIF_HAR_QUALITY_DISALLOWS_CONFIRMED,
      severity: "blocking",
      message: "quality status does not allow FORMING or CONFIRMED under policy",
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "INSUFFICIENT_DATA", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: findings[findings.length - 1]!.message, confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  const adapted = mifCandlesToStructureCandles({
    candles,
    providerSymbol,
    timeframe,
    includeForming: false,
  });
  if (adapted.blocking || !adapted.ok) {
    findings.push({
      code: MIF_HAR_ADAPTER_BLOCKED,
      severity: "blocking",
      message: adapted.issues[0]?.message ?? "structure adapter blocked",
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: "adapter blocked", confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  const atrRes = resolvePatternAtr({
    candles: adapted.structureCandles,
    period: policy.atrPeriod,
    methodId: policy.atrMethodId,
  });
  if (atrRes.atr == null || !Number.isFinite(atrRes.atr) || !(atrRes.atr > 0)) {
    findings.push({
      code: MIF_HAR_ATR_UNAVAILABLE,
      severity: "blocking",
      message: atrRes.error ?? "ATR unavailable",
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "INSUFFICIENT_DATA", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: atrRes.error ?? "ATR unavailable", confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: null, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  const params = mergeStructureParams(input.structureParams ?? DEFAULT_STRUCTURE_PARAMS);
  const swings = q.strict
    ? graphSwingsToStructureSwings(q.graph?.swings ?? [])
    : detectSwings(adapted.structureCandles, adapted.closedCount, params, false);
  if (swings.length > policy.maxSwings) {
    findings.push({
      code: MIF_HAR_SELECTOR_INVALID,
      severity: "blocking",
      message: "swing count exceeds maxSwings; search withheld without truncation",
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: "maxSwings exceeded", confirmedSwingCount: 0, provisionalSwingCount: 0,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: atrRes.atr, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }
  const confirmedSwingCount = swings.filter((s) => s.status === "CONFIRMED").length;
  const provisionalSwingCount = swings.filter((s) => s.status === "PROVISIONAL").length;

  if (confirmedSwingCount < 5) {
    findings.push({
      code: MIF_HAR_INSUFFICIENT_SWINGS,
      severity: "blocking",
      message: "insufficient confirmed swings for XABCD harmonic patterns",
      evidence: { confirmedSwingCount },
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "INSUFFICIENT_DATA", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: "insufficient confirmed swings", confirmedSwingCount, provisionalSwingCount,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: atrRes.atr, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  const selected = selectXabcdWindowsDetailed(swings, policy, {
    tickSize: instrument?.tickSize ?? null,
    includeProvisionalTip: allowForming && !allowConfirmed,
  });
  if (selected.refusal) {
    findings.push({
      code: MIF_HAR_SELECTOR_INVALID,
      severity: "blocking",
      message: selected.refusal,
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: selected.refusal, confirmedSwingCount, provisionalSwingCount,
        candidateCount: 0, detections: [], atrMethodId: policy.atrMethodId, atrValue: atrRes.atr, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }

  const detections: MifHarmonicDetection[] = [];
  for (const w of selected.windows) {
    const pivots = [
      swingToHarmonicPivot("X", w.pivots[0]),
      swingToHarmonicPivot("A", w.pivots[1]),
      swingToHarmonicPivot("B", w.pivots[2]),
      swingToHarmonicPivot("C", w.pivots[3]),
      swingToHarmonicPivot("D", w.pivots[4]),
    ];
    const matched = evaluateHarmonicCandidate({
      pivots,
      orientation: w.orientation,
      policy,
      atr: atrRes.atr,
      candles: adapted.structureCandles,
      allowConfirmed,
      authorityBound: q.strict && !q.reasons.length && allowConfirmed,
    });
    detections.push(...matched);
  }

  detections.sort(compareHarmonicDetections);
  if (detections.length > policy.maxDetections) {
    findings.push({
      code: MIF_HAR_DETECTIONS_CAP,
      severity: "blocking",
      message: "detection count exceeds maxDetections; search withheld without truncation",
      evidence: { detectionCount: detections.length, maxDetections: policy.maxDetections },
    });
    return finish(input, q, buildAssessment({
      providerSymbol, timeframe, instrument, policy, status: "BLOCKED", findings, qualityRef,
      detections: [],
      diagnostics: buildHarmonicDiagnostics({
        reason: "maxDetections exceeded", confirmedSwingCount, provisionalSwingCount,
        candidateCount: selected.windows.length, detections: [], atrMethodId: policy.atrMethodId,
        atrValue: atrRes.atr, atrPeriod: policy.atrPeriod,
      }),
      candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
    }), policy);
  }
  const capped = detections;

  if (capped.some((d) => d.allRequiredRatiosPassed && !d.prz.convergenceOk)) {
    findings.push({
      code: MIF_HAR_PRZ_NONCONVERGENT,
      severity: "warning",
      message: "ratio-fit geometry retained as reference-only because PRZ did not converge",
    });
  }

  if (!allowConfirmed && allowForming) {
    findings.push({
      code: MIF_HAR_QUALITY_DISALLOWS_CONFIRMED,
      severity: "warning",
      message: "quality does not permit CONFIRMED — FORMING only",
    });
  }

  if (capped.length === 0) {
    findings.push({
      code: MIF_HAR_NO_CANDIDATES,
      severity: "info",
      message: "no harmonic pattern candidates matched policy ratio rules",
    });
  } else {
    findings.push({
      code: MIF_HAR_OK,
      severity: "info",
      message: `${capped.length} harmonic detection(s) — analytical information only`,
    });
  }

  let status: MifHarmonicAssessmentStatus = "VALID";
  if (capped.some((d) => d.lifecycle === "FORMING") && !capped.some((d) => d.lifecycle === "CONFIRMED")) {
    status = "WARNING";
  }
  if (gate.qualityStatus === "WARNING") status = "WARNING";
  if (gate.qualityStatus === "DEGRADED") status = "DEGRADED";
  if (capped.length === 0) status = "INSUFFICIENT_DATA";

  return finish(input, q, buildAssessment({
    providerSymbol, timeframe, instrument, policy, status, findings, qualityRef,
    detections: capped,
    diagnostics: buildHarmonicDiagnostics({
      reason: capped.length === 0
        ? "no candidates"
        : `assessed ${capped.length} detection(s); confirmedAllowed=${allowConfirmed}`,
      confirmedSwingCount, provisionalSwingCount, candidateCount: selected.windows.length,
      detections: capped, atrMethodId: policy.atrMethodId, atrValue: atrRes.atr, atrPeriod: policy.atrPeriod,
    }),
    candles, assessmentTimestamp, assessmentId: input.assessmentId, ...meta,
  }), policy);
}

export type { MifHarmonicReasonCode };
