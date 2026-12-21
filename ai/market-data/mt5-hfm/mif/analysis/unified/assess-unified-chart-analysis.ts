/**
 * assessMifUnifiedChartAnalysis public entry (kwizera.mif.chart-analysis.v2).
 *
 * Consumes existing A9 pattern + A10 Fibonacci assessments. Does not rewrite them.
 * Read-only. HFM_MT5 only. No AI/execution authorization.
 *
 * Phase 12 Step 12.2 guarantees:
 *  - never throws: any unexpected failure yields a BLOCKED fail-closed record (P12-F008);
 *  - no wall-clock dependency: the cutoff is an explicit assessmentTimestamp (P12-F003/F009);
 *  - source evidence contributes only after the full causal source join succeeds (P12-F001);
 *  - only CONFIRMED CLOSED-bar, non-invalidated evidence is eligible (P12-F002);
 *  - policy is validated, frozen and digest-bound (P12-F004);
 *  - repeated / shared-dependency evidence is counted once (P12-F005);
 *  - opposing evidence is explicit and unresolved (P12-F006);
 *  - numeric domain is safe and bounded (P12-F007/F008).
 */
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import type { MifCanonicalInstrument } from "../../canonical/instrument.js";
import type { MifFibonacciAssessment } from "../fibonacci/types.js";
import type { MifChartPatternAssessment } from "../patterns/types.js";
import { joinSourceAuthority } from "./authority-join.js";
import { calculateConfluence, type ConfluenceWithholdKind } from "./calculate-confluence.js";
import {
  MIF_UCA_BOUNDS_EXCEEDED,
  MIF_UCA_CONTRACT_INCOMPATIBLE,
  MIF_UCA_MALFORMED_SOURCE,
  MIF_UCA_NO_RELATIONSHIPS,
  MIF_UCA_NUMERIC_UNSUPPORTED,
  MIF_UCA_OK,
  MIF_UCA_OPPOSING_EVIDENCE,
  MIF_UCA_POLICY_INVALID,
  MIF_UCA_POLICY_UNAVAILABLE,
  MIF_UCA_PROVIDER_MISMATCH,
  MIF_UCA_QUALITY_BLOCKED,
  MIF_UCA_QUALITY_MISSING,
  MIF_UCA_SOURCE_INCOMPATIBLE,
  MIF_UCA_SOURCE_MISSING,
  MIF_UCA_SYMBOL_MISMATCH,
  MIF_UCA_TIMEFRAME_MISMATCH,
  MIF_UCA_UNEXPECTED_FAILURE,
} from "./codes.js";
import {
  MIF_CHART_ANALYSIS_CONTRACT_ID,
  MIF_CHART_ANALYSIS_CONTRACT_VERSION,
  MIF_CHART_ANALYSIS_ENGINE_ID,
  MIF_CHART_ANALYSIS_ENGINE_VERSION,
  MIF_CHART_ANALYSIS_POLICY_ID,
  MIF_CHART_ANALYSIS_POLICY_VERSION,
} from "./contracts.js";
import { correlatePatternFibonacci } from "./correlate-pattern-fibonacci.js";
import { buildUnifiedChartAnalysisDiagnostics } from "./diagnostics.js";
import { groupIndependentSupport, isSupportingHit } from "./independence.js";
import {
  freezePolicyCopy,
  MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
  unifiedPolicyDigest,
  validateMifUnifiedChartAnalysisPolicy,
  type MifUnifiedChartAnalysisPolicyRegistry,
} from "./policies.js";
import { aggregateUnifiedStatus, deriveUnifiedQualityStatus, stricterStatus } from "./quality.js";
import { buildUnifiedSourceDiagnostics, summarizeRelationshipExclusions } from "./source-diagnostics.js";

/** P12-F022: descriptive only — a failure here can never affect the assessment. */
function withRelationshipExclusions(
  d: MifUnifiedSourceDiagnostics | null,
  relationships: readonly { eligible: boolean; sourceLifecycle: unknown; exclusionReasons: readonly string[] }[],
): MifUnifiedSourceDiagnostics | null {
  if (!d) return null;
  try {
    return { ...d, relationshipExclusions: summarizeRelationshipExclusions(relationships) };
  } catch {
    return d;
  }
}
import { computeIdentityParts, computeUnifiedChartAnalysisInputIdentity } from "./stable-identity.js";
import type {
  MifConfluenceAssessment,
  MifPatternFibRelationship,
  MifUnifiedAuthority,
  MifUnifiedChartAnalysisAssessment,
  MifUnifiedChartAnalysisFinding,
  MifUnifiedChartAnalysisPolicy,
  MifUnifiedChartAnalysisStatus,
  MifUnifiedConflict,
  MifUnifiedCoverage,
  MifUnifiedDependencyGroup,
  MifUnifiedSourceDiagnostics,
  MifUnifiedSourceRefs,
} from "./types.js";

export interface AssessMifUnifiedChartAnalysisInput {
  /** Required STEP 1B assessment — referenced, not copied/mutated. */
  pattern: MifChartPatternAssessment | null;
  /** Required STEP 1A assessment — referenced, not copied/mutated. */
  fibonacci: MifFibonacciAssessment | null;
  /**
   * Optional explicit shared canonical snapshot identity. When supplied it must equal the joined
   * quality inputIdentity or canonical graph identity (otherwise SNAPSHOT_MISMATCH).
   */
  sharedCanonicalSnapshotIdentity?: string | null;
  policy?: MifUnifiedChartAnalysisPolicy | null;
  policyId?: string;
  policyVersion?: string;
  policyRegistry?: MifUnifiedChartAnalysisPolicyRegistry | null;
  /**
   * Explicit evaluation cutoff. When omitted it is taken from the sources only if both agree.
   * The wall clock is never consulted.
   */
  assessmentTimestamp?: string;
  /** Caller trace label — echoed as `traceId`; never participates in identity. */
  assessmentId?: string;
  /** Optional broker-server expectation (production pipeline supplies the catalog server). */
  expectedServer?: string | null;
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const safeStr = (x: unknown): string => (typeof x === "string" ? x : "");

function resolvePolicy(input: AssessMifUnifiedChartAnalysisInput): {
  policy: MifUnifiedChartAnalysisPolicy | null;
  findings: MifUnifiedChartAnalysisFinding[];
} {
  const findings: MifUnifiedChartAnalysisFinding[] = [];
  if (input.policy) {
    const v = validateMifUnifiedChartAnalysisPolicy(input.policy);
    if (!v.ok) {
      findings.push({
        code: MIF_UCA_POLICY_INVALID,
        severity: "blocking",
        message: `invalid policy: ${v.errors.join("; ")}`,
      });
      return { policy: null, findings };
    }
    return { policy: freezePolicyCopy(input.policy), findings };
  }
  const policyId = input.policyId ?? MIF_CHART_ANALYSIS_POLICY_ID;
  const policyVersion = input.policyVersion ?? MIF_CHART_ANALYSIS_POLICY_VERSION;
  if (input.policyRegistry) {
    const found = input.policyRegistry.get(policyId, policyVersion);
    if (!found) {
      findings.push({
        code: MIF_UCA_POLICY_UNAVAILABLE,
        severity: "blocking",
        message: `policy ${policyId}@${policyVersion} unavailable`,
      });
      return { policy: null, findings };
    }
    return { policy: found, findings };
  }
  if (policyId === MIF_CHART_ANALYSIS_POLICY_ID && policyVersion === MIF_CHART_ANALYSIS_POLICY_VERSION) {
    return { policy: MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS, findings };
  }
  findings.push({
    code: MIF_UCA_POLICY_UNAVAILABLE,
    severity: "blocking",
    message: `policy ${policyId}@${policyVersion} unavailable (no registry)`,
  });
  return { policy: null, findings };
}

function emptySourceRefs(): MifUnifiedSourceRefs {
  return {
    pattern: null,
    fibonacci: null,
    quality: { sourceKind: null, status: "MISSING", inputIdentity: null, assessmentId: null },
  };
}

function emptyAuthority(cutoff: number | null, reasons: string[]): MifUnifiedAuthority {
  return {
    eligible: false,
    scope: "NOT_ELIGIBLE",
    cutoffUtcSec: cutoff,
    currentPublicationEligible: false,
    reasons,
    graphIdentity: null,
    qualityInputIdentity: null,
    qualityAssessmentId: null,
    server: null,
    patternAuthorityId: null,
    fibonacciEvidenceId: null,
    fibonacciImpulseId: null,
    usableUtc: null,
  };
}

function emptyCoverage(
  detections: number,
  levels: number,
  limitations: string[],
  complete = false,
): MifUnifiedCoverage {
  return {
    sourceDetectionCount: detections,
    sourceLevelCount: levels,
    rawComparisonCount: 0,
    uniqueRelationshipCount: 0,
    eligibleUniqueCount: 0,
    excludedUniqueCount: 0,
    retainedRelationshipCount: 0,
    omittedRelationshipCount: 0,
    omittedByReason: {},
    complete,
    limitations,
  };
}

interface BuildInput {
  providerSymbol: string;
  timeframe: string;
  instrument: MifCanonicalInstrument | null;
  policy: MifUnifiedChartAnalysisPolicy | null;
  status: MifUnifiedChartAnalysisStatus;
  findings: MifUnifiedChartAnalysisFinding[];
  sourceRefs: MifUnifiedSourceRefs;
  authority: MifUnifiedAuthority;
  relationships: MifPatternFibRelationship[];
  /** Identity is computed over the FULL unique set, then retained detail is bounded. */
  identityRelationships?: MifPatternFibRelationship[];
  groups: MifUnifiedDependencyGroup[];
  conflicts: MifUnifiedConflict[];
  coverage: MifUnifiedCoverage;
  confluence: MifConfluenceAssessment;
  preservedPatternLifecycles: MifUnifiedChartAnalysisAssessment["preservedPatternLifecycles"];
  diagnostics: MifUnifiedChartAnalysisAssessment["diagnostics"];
  /** P12-F017 — descriptive only; not part of identity. */
  sourceDiagnostics?: MifUnifiedSourceDiagnostics | null;
  assessmentTimestamp: string;
  traceId: string | null;
}

function buildAssessment(input: BuildInput): MifUnifiedChartAnalysisAssessment {
  const policyForDigest = input.policy ?? MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS;
  const policyDigest = input.policy ? unifiedPolicyDigest(input.policy) : null;
  const parts = computeIdentityParts({
    policy: policyForDigest,
    policyDigest: policyDigest ?? "none",
    patternAssessmentId: input.sourceRefs.pattern?.causalAuthorityId ?? input.sourceRefs.pattern?.assessmentId ?? null,
    patternInputIdentity: input.sourceRefs.pattern?.inputIdentity ?? null,
    fibonacciAssessmentId: input.sourceRefs.fibonacci?.assessmentId ?? null,
    fibonacciInputIdentity: input.sourceRefs.fibonacci?.inputIdentity ?? null,
    authority: input.authority,
    relationships: input.identityRelationships ?? input.relationships,
    groups: input.groups,
  });
  const inputIdentity = computeUnifiedChartAnalysisInputIdentity({
    contractId: MIF_CHART_ANALYSIS_CONTRACT_ID,
    contractVersion: MIF_CHART_ANALYSIS_CONTRACT_VERSION,
    engineId: MIF_CHART_ANALYSIS_ENGINE_ID,
    engineVersion: MIF_CHART_ANALYSIS_ENGINE_VERSION,
    policyId: input.policy?.policyId ?? null,
    policyVersion: input.policy?.policyVersion ?? null,
    policyDigest,
    providerSymbol: input.providerSymbol,
    timeframe: input.timeframe,
    parts,
    status: input.status,
    grade: input.confluence.grade,
    coverage: input.coverage,
    conflicts: input.conflicts,
    findingCodes: input.findings.map((f) => `${f.severity}:${f.code}`),
  });
  return {
    contractId: MIF_CHART_ANALYSIS_CONTRACT_ID,
    contractVersion: MIF_CHART_ANALYSIS_CONTRACT_VERSION,
    scope: "step1c-unified-chart-analysis",
    assessmentId: `uca:${inputIdentity}`,
    displayAlias: `uca:${inputIdentity.slice(0, 16)}`,
    traceId: input.traceId,
    inputIdentity,
    identityParts: parts,
    providerId: MIF_PROVIDER_ID,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    instrument: input.instrument,
    policyId: input.policy?.policyId ?? null,
    policyVersion: input.policy?.policyVersion ?? null,
    policyDigest,
    engineId: MIF_CHART_ANALYSIS_ENGINE_ID,
    engineVersion: MIF_CHART_ANALYSIS_ENGINE_VERSION,
    assessmentTimestamp: input.assessmentTimestamp,
    status: input.status,
    authority: input.authority,
    sourceRefs: input.sourceRefs,
    relationships: input.relationships,
    dependencyGroups: input.groups,
    conflicts: input.conflicts,
    coverage: input.coverage,
    confluence: input.confluence,
    preservedPatternLifecycles: input.preservedPatternLifecycles,
    findings: input.findings,
    warningCodes: input.findings.filter((f) => f.severity === "warning").map((f) => f.code),
    blockingCodes: input.findings.filter((f) => f.severity === "blocking").map((f) => f.code),
    diagnostics: input.diagnostics,
    diagnosticsSummary: input.diagnostics.overallStatusReason,
    sourceDiagnostics: input.sourceDiagnostics ?? null,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalIntegrationOnly: true,
  };
}

function validateCompatibility(
  pattern: MifChartPatternAssessment,
  fibonacci: MifFibonacciAssessment,
  policy: MifUnifiedChartAnalysisPolicy,
): { ok: boolean; findings: MifUnifiedChartAnalysisFinding[] } {
  const findings: MifUnifiedChartAnalysisFinding[] = [];
  if (
    pattern.contractId !== policy.acceptedPatternContractId
    || pattern.contractVersion !== policy.acceptedPatternContractVersion
  ) {
    findings.push({
      code: MIF_UCA_CONTRACT_INCOMPATIBLE,
      severity: "blocking",
      message: "pattern contract incompatible with unified policy",
      evidence: { contractId: safeStr(pattern.contractId), contractVersion: safeStr(pattern.contractVersion) },
    });
  }
  if (
    fibonacci.contractId !== policy.acceptedFibonacciContractId
    || fibonacci.contractVersion !== policy.acceptedFibonacciContractVersion
  ) {
    findings.push({
      code: MIF_UCA_CONTRACT_INCOMPATIBLE,
      severity: "blocking",
      message: "fibonacci contract incompatible with unified policy",
      evidence: { contractId: safeStr(fibonacci.contractId), contractVersion: safeStr(fibonacci.contractVersion) },
    });
  }
  if (pattern.providerId !== MIF_PROVIDER_ID || fibonacci.providerId !== MIF_PROVIDER_ID) {
    findings.push({
      code: MIF_UCA_PROVIDER_MISMATCH,
      severity: "blocking",
      message: "provider must be HFM_MT5 on both assessments",
    });
  }
  if (policy.providerId !== MIF_PROVIDER_ID) {
    findings.push({ code: MIF_UCA_PROVIDER_MISMATCH, severity: "blocking", message: "policy provider is not HFM_MT5" });
  }
  const pSym = safeStr(pattern.providerSymbol).trim().toUpperCase();
  const fSym = safeStr(fibonacci.providerSymbol).trim().toUpperCase();
  if (pSym !== fSym) {
    findings.push({
      code: MIF_UCA_SYMBOL_MISMATCH,
      severity: "blocking",
      message: "providerSymbol mismatch between pattern and fibonacci assessments",
      evidence: { patternSymbol: pSym, fibonacciSymbol: fSym },
    });
  }
  if (safeStr(pattern.timeframe).trim() !== safeStr(fibonacci.timeframe).trim()) {
    findings.push({
      code: MIF_UCA_TIMEFRAME_MISMATCH,
      severity: "blocking",
      message: "timeframe mismatch between pattern and fibonacci assessments",
      evidence: { patternTf: safeStr(pattern.timeframe), fibonacciTf: safeStr(fibonacci.timeframe) },
    });
  }
  return { ok: findings.length === 0, findings };
}

/** Structural validation of source shapes — never throws on malformed input. */
function validateSourceShapes(
  pattern: MifChartPatternAssessment,
  fibonacci: MifFibonacciAssessment,
): string[] {
  const problems: string[] = [];
  const p = pattern as unknown as Record<string, unknown>;
  const f = fibonacci as unknown as Record<string, unknown>;
  if (!isObj(p.qualityRef)) problems.push("pattern.qualityRef");
  if (!Array.isArray(p.detections)) problems.push("pattern.detections");
  else if (p.detections.some((d) => !isObj(d))) problems.push("pattern.detections[]");
  if (!isObj(p.diagnostics)) problems.push("pattern.diagnostics");
  if (!isObj(f.qualityRef)) problems.push("fibonacci.qualityRef");
  if (!Array.isArray(f.retracements)) problems.push("fibonacci.retracements");
  if (!Array.isArray(f.extensions)) problems.push("fibonacci.extensions");
  for (const key of ["retracements", "extensions"] as const) {
    const arr = f[key];
    if (Array.isArray(arr) && arr.some((l) => !isObj(l))) problems.push(`fibonacci.${key}[]`);
  }
  return problems;
}

const RETENTION_PRIORITY = (r: MifPatternFibRelationship): number =>
  isSupportingHit(r) ? 0 : r.eligible ? 1 : r.withinTolerance ? 2 : 3;

function retainBounded(
  all: MifPatternFibRelationship[],
  max: number,
): { retained: MifPatternFibRelationship[]; omitted: number; omittedByReason: Record<string, number> } {
  if (all.length <= max) return { retained: all, omitted: 0, omittedByReason: {} };
  const ranked = [...all].sort((a, b) => {
    const pa = RETENTION_PRIORITY(a);
    const pb = RETENTION_PRIORITY(b);
    if (pa !== pb) return pa - pb;
    return a.relationshipId < b.relationshipId ? -1 : a.relationshipId > b.relationshipId ? 1 : 0;
  });
  const retained = ranked.slice(0, max);
  const omittedList = ranked.slice(max);
  const omittedByReason: Record<string, number> = {};
  for (const r of omittedList) {
    const keys = r.eligible ? ["ELIGIBLE_NOT_RETAINED"] : r.exclusionReasons.length ? r.exclusionReasons : ["EXCLUDED"];
    for (const k of keys) omittedByReason[k] = (omittedByReason[k] ?? 0) + 1;
  }
  retained.sort((a, b) => (a.relationshipId < b.relationshipId ? -1 : a.relationshipId > b.relationshipId ? 1 : 0));
  return { retained, omitted: omittedList.length, omittedByReason };
}

function failClosed(input: AssessMifUnifiedChartAnalysisInput, reason: string): MifUnifiedChartAnalysisAssessment {
  const confluence = calculateConfluence({
    relationships: [],
    policy: MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
    qualityStatus: "MISSING",
    forced: "WITHHELD",
    forcedReason: "Unexpected failure — confluence withheld",
  });
  const p = isObj(input?.pattern) ? (input.pattern as MifChartPatternAssessment) : null;
  const f = isObj(input?.fibonacci) ? (input.fibonacci as MifFibonacciAssessment) : null;
  return buildAssessment({
    providerSymbol: safeStr(p?.providerSymbol) || safeStr(f?.providerSymbol),
    timeframe: safeStr(p?.timeframe) || safeStr(f?.timeframe),
    instrument: null,
    policy: null,
    status: "BLOCKED",
    findings: [{
      code: MIF_UCA_UNEXPECTED_FAILURE,
      severity: "blocking",
      message: `unified assessment failed closed: ${reason}`.slice(0, 300),
    }],
    sourceRefs: emptySourceRefs(),
    authority: emptyAuthority(null, [MIF_UCA_UNEXPECTED_FAILURE]),
    relationships: [],
    groups: [],
    conflicts: [],
    coverage: emptyCoverage(0, 0, ["unexpected failure"]),
    confluence,
    preservedPatternLifecycles: [],
    diagnostics: buildUnifiedChartAnalysisDiagnostics({
      reason: "unexpected failure — failed closed",
      compatible: false,
      relationshipCount: 0,
      withinToleranceCount: 0,
      atrUsed: null,
      referenceTimeSec: null,
    }),
    assessmentTimestamp: safeStr(input?.assessmentTimestamp),
    traceId: typeof input?.assessmentId === "string" ? input.assessmentId : null,
  });
}

/**
 * Unify STEP 1A Fibonacci + STEP 1B chart-pattern assessments with explainable confluence.
 * Total function: never throws.
 */
export function assessMifUnifiedChartAnalysis(
  input: AssessMifUnifiedChartAnalysisInput,
): MifUnifiedChartAnalysisAssessment {
  try {
    return assessInner(input ?? ({} as AssessMifUnifiedChartAnalysisInput));
  } catch (error) {
    try {
      return failClosed(input, error instanceof Error ? error.message : String(error));
    } catch {
      // Last resort: still return a fail-closed record rather than throwing.
      return failClosed({ pattern: null, fibonacci: null }, "nested failure");
    }
  }
}

function assessInner(input: AssessMifUnifiedChartAnalysisInput): MifUnifiedChartAnalysisAssessment {
  const rawPattern = isObj(input.pattern) ? (input.pattern as MifChartPatternAssessment) : null;
  const rawFib = isObj(input.fibonacci) ? (input.fibonacci as MifFibonacciAssessment) : null;
  const assessmentTimestamp = typeof input.assessmentTimestamp === "string" && input.assessmentTimestamp
    ? input.assessmentTimestamp
    : rawPattern && rawFib && rawPattern.assessmentTimestamp && rawPattern.assessmentTimestamp === rawFib.assessmentTimestamp
      ? rawPattern.assessmentTimestamp
      : null;
  const traceId = typeof input.assessmentId === "string" ? input.assessmentId : null;
  const { policy, findings: policyFindings } = resolvePolicy(input);
  const tsOut = assessmentTimestamp ?? safeStr(rawPattern?.assessmentTimestamp) ?? "";

  const symbolOf = () => safeStr(rawPattern?.providerSymbol) || safeStr(rawFib?.providerSymbol);
  const tfOf = () => safeStr(rawPattern?.timeframe) || safeStr(rawFib?.timeframe);
  const instrumentOf = () => (rawPattern?.instrument ?? rawFib?.instrument ?? null) as MifCanonicalInstrument | null;

  const blockedShell = (
    status: MifUnifiedChartAnalysisStatus,
    grade: ConfluenceWithholdKind,
    findings: MifUnifiedChartAnalysisFinding[],
    reason: string,
    opts?: { sourceRefs?: MifUnifiedSourceRefs; authority?: MifUnifiedAuthority; counts?: [number, number] },
  ): MifUnifiedChartAnalysisAssessment => {
    const confluence = calculateConfluence({
      relationships: [],
      policy: policy ?? MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS,
      qualityStatus: opts?.sourceRefs?.quality.status ?? "MISSING",
      forced: grade,
    });
    return buildAssessment({
      providerSymbol: symbolOf(),
      timeframe: tfOf(),
      instrument: instrumentOf(),
      policy,
      status,
      findings,
      sourceRefs: opts?.sourceRefs ?? emptySourceRefs(),
      authority: opts?.authority ?? emptyAuthority(null, findings.map((f) => f.code)),
      relationships: [],
      groups: [],
      conflicts: [],
      coverage: emptyCoverage(opts?.counts?.[0] ?? 0, opts?.counts?.[1] ?? 0, [reason]),
      confluence,
      preservedPatternLifecycles: [],
      diagnostics: buildUnifiedChartAnalysisDiagnostics({
        reason,
        compatible: false,
        relationshipCount: 0,
        withinToleranceCount: 0,
        atrUsed: null,
        referenceTimeSec: null,
      }),
      assessmentTimestamp: tsOut,
      traceId,
    });
  };

  if (!policy) {
    return blockedShell("BLOCKED", "INCOMPATIBLE", policyFindings, policyFindings[0]?.message ?? "policy unavailable");
  }

  if (!rawPattern || !rawFib) {
    const findings: MifUnifiedChartAnalysisFinding[] = [
      ...policyFindings,
      {
        code: MIF_UCA_SOURCE_MISSING,
        severity: "blocking",
        message: !rawPattern && !rawFib
          ? "pattern and fibonacci assessments missing"
          : !rawPattern
            ? "pattern assessment missing"
            : "fibonacci assessment missing",
      },
    ];
    return blockedShell("INSUFFICIENT_DATA", "INSUFFICIENT_DATA", findings, findings[findings.length - 1]!.message);
  }

  const pattern = rawPattern;
  const fibonacci = rawFib;

  const shapeProblems = validateSourceShapes(pattern, fibonacci);
  if (shapeProblems.length) {
    const findings: MifUnifiedChartAnalysisFinding[] = [
      ...policyFindings,
      {
        code: MIF_UCA_MALFORMED_SOURCE,
        severity: "blocking",
        message: `malformed source assessment fields: ${shapeProblems.join(", ")}`,
      },
    ];
    return blockedShell("BLOCKED", "INCOMPATIBLE", findings, "malformed source assessment");
  }

  const detectionCount = pattern.detections.length;
  const levelCount = fibonacci.retracements.length + fibonacci.extensions.length;

  const sourceRefs: MifUnifiedSourceRefs = {
    pattern: {
      assessmentId: pattern.assessmentId,
      inputIdentity: pattern.inputIdentity,
      status: pattern.status,
      contractId: pattern.contractId,
      contractVersion: pattern.contractVersion,
      evaluationScope: pattern.evaluationScope ?? null,
      causalAuthorityId: pattern.causalAuthority?.assessmentId ?? null,
      graphIdentity: pattern.causalAuthority?.graphIdentity ?? pattern.graphIdentity ?? null,
    },
    fibonacci: {
      evidence: fibonacci.evidence,
      assessmentId: fibonacci.assessmentId,
      inputIdentity: fibonacci.inputIdentity,
      status: fibonacci.status,
      contractId: fibonacci.contractId,
      contractVersion: fibonacci.contractVersion,
      evaluation: fibonacci.evidence?.evaluation ?? null,
      impulseId: fibonacci.evidence?.impulseId ?? null,
    },
    quality: { sourceKind: "derived", status: "MISSING", inputIdentity: null, assessmentId: null },
  };
  const unifiedQuality = deriveUnifiedQualityStatus({
    patternQuality: pattern.qualityRef.status,
    fibonacciQuality: fibonacci.qualityRef.status,
  });
  sourceRefs.quality = {
    sourceKind: "derived",
    status: unifiedQuality,
    inputIdentity: pattern.qualityRef.inputIdentity ?? fibonacci.qualityRef.inputIdentity,
    assessmentId: pattern.qualityRef.assessmentId ?? fibonacci.qualityRef.assessmentId,
  };

  const preserved = pattern.detections.slice(0, policy.maxSourceDetections).map((d) => ({
    detectionIdentity: safeStr(d.detectionIdentity),
    patternType: d.patternType,
    lifecycle: d.lifecycle,
  }));

  const compat = validateCompatibility(pattern, fibonacci, policy);
  const findings: MifUnifiedChartAnalysisFinding[] = [...policyFindings, ...compat.findings];
  if (unifiedQuality === "MISSING") {
    findings.push({ code: MIF_UCA_QUALITY_MISSING, severity: "blocking", message: "source quality status missing" });
  }
  if (unifiedQuality === "BLOCKED") {
    findings.push({
      code: MIF_UCA_QUALITY_BLOCKED,
      severity: "blocking",
      message: "source quality BLOCKED — unified assessment blocked",
    });
  }

  const join = joinSourceAuthority({
    pattern,
    fibonacci,
    assessmentTimestamp,
    sharedCanonicalSnapshotIdentity: input.sharedCanonicalSnapshotIdentity,
    expectedServer: input.expectedServer,
  });
  findings.push(...join.findings);
  let sourceDiagnostics: MifUnifiedSourceDiagnostics | null = null;
  try {
    sourceDiagnostics = buildUnifiedSourceDiagnostics(pattern, fibonacci, join);
  } catch {
    sourceDiagnostics = null; // diagnostics are descriptive only and must never affect the assessment
  }

  const shellParts = (
    status: MifUnifiedChartAnalysisStatus,
    forced: ConfluenceWithholdKind,
    reason: string,
    compatible: boolean,
    coverageLimitations: string[],
  ) => {
    const confluence = calculateConfluence({
      relationships: [],
      policy,
      qualityStatus: unifiedQuality,
      forced,
    });
    return buildAssessment({
      providerSymbol: pattern.providerSymbol,
      timeframe: pattern.timeframe,
      instrument: pattern.instrument ?? fibonacci.instrument,
      policy,
      status,
      findings,
      sourceRefs,
      authority: join.authority,
      relationships: [],
      groups: [],
      conflicts: [],
      coverage: emptyCoverage(detectionCount, levelCount, coverageLimitations),
      confluence,
      preservedPatternLifecycles: preserved,
      diagnostics: buildUnifiedChartAnalysisDiagnostics({
        reason,
        compatible,
        relationshipCount: 0,
        withinToleranceCount: 0,
        atrUsed: null,
        referenceTimeSec: null,
      }),
      sourceDiagnostics,
      assessmentTimestamp: tsOut,
      traceId,
    });
  };

  const sourceAgg = aggregateUnifiedStatus({
    policy,
    compatible: compat.ok && join.kind !== "MISMATCH",
    patternStatus: pattern.status,
    fibonacciStatus: fibonacci.status,
    unifiedQuality,
    missingSource: false,
  });

  if (!compat.ok || join.kind === "MISMATCH") {
    findings.push({
      code: MIF_UCA_SOURCE_INCOMPATIBLE,
      severity: "blocking",
      message: "pattern and fibonacci assessments are incompatible for correlation",
    });
    return shellParts(sourceAgg.status, "INCOMPATIBLE", sourceAgg.reason, false, ["source join mismatch"]);
  }
  if (join.kind === "UNAVAILABLE") {
    return shellParts(
      stricterStatus(sourceAgg.status, "INSUFFICIENT_DATA"),
      "INSUFFICIENT_DATA",
      `source authority unavailable: ${join.authority.reasons.join(",")}`,
      true,
      ["source authority unavailable"],
    );
  }

  // Bounds (P12-F008).
  const refCeiling = detectionCount * 3;
  if (
    detectionCount > policy.maxSourceDetections
    || levelCount > policy.maxFibonacciLevels
    || refCeiling * levelCount > policy.maxComparisons
  ) {
    findings.push({
      code: MIF_UCA_BOUNDS_EXCEEDED,
      severity: "degraded",
      message: "source size exceeds unified resource bounds — correlation withheld",
      evidence: {
        detections: detectionCount,
        levels: levelCount,
        maxSourceDetections: policy.maxSourceDetections,
        maxFibonacciLevels: policy.maxFibonacciLevels,
        maxComparisons: policy.maxComparisons,
      },
    });
    return shellParts(
      stricterStatus(sourceAgg.status, "DEGRADED"),
      "WITHHELD",
      "bounded resource limit exceeded",
      true,
      ["resource bounds exceeded"],
    );
  }

  const correlation = correlatePatternFibonacci({
    pattern,
    fibonacci,
    policy,
    cutoff: join.cutoff,
    fibonacciUsableUtc: join.fibonacciUsableUtc,
    impulseId: join.impulseId,
  });
  const all = correlation.relationships;
  const numericBlocking = all.filter((r) =>
    r.numericReason != null && r.exclusionReasons.every((x) => x === "NUMERIC_UNSUPPORTED")
  );
  const numericDiagnostic = all.filter((r) => r.numericReason != null).length - numericBlocking.length;
  const { groups, conflicts } = groupIndependentSupport(all);

  let forced: ConfluenceWithholdKind = null;
  const limitations: string[] = [];
  if (numericBlocking.length > 0) {
    forced = "WITHHELD";
    limitations.push(`${numericBlocking.length} eligible comparison(s) outside the supported numeric domain`);
    findings.push({
      code: MIF_UCA_NUMERIC_UNSUPPORTED,
      severity: "degraded",
      message: "eligible comparisons outside the supported numeric domain — confluence withheld",
      evidence: { count: numericBlocking.length },
    });
  }
  if (numericDiagnostic > 0) {
    limitations.push(`${numericDiagnostic} diagnostic comparison(s) outside the supported numeric domain`);
  }

  const confluence = calculateConfluence({
    relationships: all,
    groups,
    conflicts,
    policy,
    qualityStatus: unifiedQuality,
    rawComparisonCount: correlation.rawComparisonCount,
    forced,
    forcedReason: forced ? "Eligible evidence outside the supported numeric domain — confluence withheld" : undefined,
  });

  const retention = retainBounded(all, policy.maxRetainedRelationships);
  if (retention.omitted > 0) {
    limitations.push(`${retention.omitted} unique relationship(s) omitted from retained detail (bounded)`);
  }
  const eligibleUnique = all.filter((r) => r.eligible).length;
  const coverage: MifUnifiedCoverage = {
    sourceDetectionCount: detectionCount,
    sourceLevelCount: levelCount,
    rawComparisonCount: correlation.rawComparisonCount,
    uniqueRelationshipCount: all.length,
    eligibleUniqueCount: eligibleUnique,
    excludedUniqueCount: all.length - eligibleUnique,
    retainedRelationshipCount: retention.retained.length,
    omittedRelationshipCount: retention.omitted,
    omittedByReason: retention.omittedByReason,
    // Retention truncates detail only; the grade is computed over the full unique set.
    complete: forced == null,
    limitations,
  };

  if (all.length === 0) {
    findings.push({ code: MIF_UCA_NO_RELATIONSHIPS, severity: "info", message: "no pattern/Fibonacci relationships produced" });
  } else {
    findings.push({
      code: MIF_UCA_OK,
      severity: "info",
      message: `correlated ${all.length} unique relationship(s) (raw ${correlation.rawComparisonCount}); confluence grade=${confluence.grade}`,
    });
  }
  let status = sourceAgg.status;
  if (conflicts.length > 0) {
    findings.push({
      code: MIF_UCA_OPPOSING_EVIDENCE,
      severity: "warning",
      message: "opposing confirmed directions are unresolved (no ordering authority)",
    });
    status = stricterStatus(status, "WARNING");
  }
  if (forced) status = stricterStatus(status, "DEGRADED");

  return buildAssessment({
    providerSymbol: pattern.providerSymbol,
    timeframe: pattern.timeframe,
    instrument: pattern.instrument ?? fibonacci.instrument,
    policy,
    status,
    findings,
    sourceRefs,
    authority: join.authority,
    relationships: retention.retained,
    identityRelationships: all,
    groups,
    conflicts,
    coverage,
    confluence,
    preservedPatternLifecycles: preserved,
    diagnostics: buildUnifiedChartAnalysisDiagnostics({
      reason: sourceAgg.reason,
      compatible: true,
      relationshipCount: all.length,
      withinToleranceCount: confluence.components.withinToleranceCount,
      atrUsed: correlation.atrUsed,
      referenceTimeSec: correlation.referenceTimeSec,
    }),
    sourceDiagnostics: withRelationshipExclusions(sourceDiagnostics, all),
    assessmentTimestamp: tsOut,
    traceId,
  });
}
