/**
 * Versioned unified chart-analysis policy (Phase 12 Step 12.2, P12-F004).
 *
 * Initial confluence tolerances are conservative and versioned — not universal market laws.
 * Basis: alignment within max(0.15% of mid-price, 0.25×ATR when ATR is available from pattern diagnostics).
 * Grade thresholds count explainable independent hits only — never trade-win probabilities.
 *
 * Governance:
 *  - strict allow-listed schema (unknown keys rejected, exact boolean/enum/numeric types);
 *  - registered and resolved policies are deep-frozen defensive copies;
 *  - the effective policy has a content digest that participates in assessment identity;
 *  - quality-identity matching is unconditional (it cannot be disabled by policy);
 *  - quality statuses that may yield a VALID outcome are exactly ["VALID"] — a custom policy can
 *    never elevate WARNING / DEGRADED / BLOCKED / MISSING evidence.
 */
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import {
  MIF_FIBONACCI_CONTRACT_ID,
  MIF_FIBONACCI_CONTRACT_VERSION,
} from "../fibonacci/contracts.js";
import {
  MIF_CHART_PATTERNS_CONTRACT_ID,
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
} from "../patterns/contracts.js";
import {
  MIF_CHART_ANALYSIS_CORRELATION_METHOD_ID,
  MIF_CHART_ANALYSIS_CORRELATION_METHOD_VERSION,
  MIF_CHART_ANALYSIS_POLICY_ID,
  MIF_CHART_ANALYSIS_POLICY_VERSION,
} from "./contracts.js";
import { contentDigest } from "./numeric.js";
import type {
  MifUnifiedChartAnalysisPolicy,
  MifUnifiedChartAnalysisPolicyValidation,
} from "./types.js";

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const k of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[k]);
    }
  }
  return value;
}

const POLICY_KEYS: readonly string[] = [
  "policyId",
  "policyVersion",
  "providerId",
  "acceptedPatternContractId",
  "acceptedPatternContractVersion",
  "acceptedFibonacciContractId",
  "acceptedFibonacciContractVersion",
  "requireMatchingQualityInputIdentity",
  "confluenceNormalizationMethod",
  "confluenceTolRel",
  "confluenceTolAtrMult",
  "strongMinHits",
  "strongMinAlignmentRatio",
  "moderateMinHits",
  "allowedQualityStatusesForValid",
  "correlationMethodId",
  "correlationMethodVersion",
  "maxSourceDetections",
  "maxFibonacciLevels",
  "maxComparisons",
  "maxRetainedRelationships",
];

export const MIF_UCA_POLICY_HARD_LIMITS = {
  maxSourceDetections: 256,
  maxFibonacciLevels: 128,
  maxComparisons: 20_000,
  maxRetainedRelationships: 1_024,
} as const;

export const MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS: MifUnifiedChartAnalysisPolicy = deepFreeze({
  policyId: MIF_CHART_ANALYSIS_POLICY_ID,
  policyVersion: MIF_CHART_ANALYSIS_POLICY_VERSION,
  providerId: MIF_PROVIDER_ID,
  acceptedPatternContractId: MIF_CHART_PATTERNS_CONTRACT_ID,
  acceptedPatternContractVersion: MIF_CHART_PATTERNS_CONTRACT_VERSION,
  acceptedFibonacciContractId: MIF_FIBONACCI_CONTRACT_ID,
  acceptedFibonacciContractVersion: MIF_FIBONACCI_CONTRACT_VERSION,
  requireMatchingQualityInputIdentity: true,
  confluenceNormalizationMethod: "atr_or_mid_price",
  confluenceTolRel: 0.0015,
  confluenceTolAtrMult: 0.25,
  strongMinHits: 2,
  strongMinAlignmentRatio: 0.3,
  moderateMinHits: 1,
  allowedQualityStatusesForValid: ["VALID"],
  correlationMethodId: MIF_CHART_ANALYSIS_CORRELATION_METHOD_ID,
  correlationMethodVersion: MIF_CHART_ANALYSIS_CORRELATION_METHOD_VERSION,
  // Bounds sized from producer maxima: A9 maxDetections=20 detections × ≤2 boundary references
  // × ≤ ~30 Fibonacci levels ≈ 1,200 comparisons; 4,096 leaves explicit headroom.
  maxSourceDetections: 64,
  maxFibonacciLevels: 64,
  maxComparisons: 4096,
  maxRetainedRelationships: 256,
} satisfies MifUnifiedChartAnalysisPolicy);

const isFiniteNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const isBoundedInt = (x: unknown, min: number, max: number): x is number =>
  typeof x === "number" && Number.isInteger(x) && x >= min && x <= max;

export function validateMifUnifiedChartAnalysisPolicy(
  policy: MifUnifiedChartAnalysisPolicy | null | undefined,
): MifUnifiedChartAnalysisPolicyValidation {
  const errors: string[] = [];
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    return { ok: false, errors: ["policy missing"] };
  }
  const p = policy as unknown as Record<string, unknown>;
  for (const k of Object.keys(p)) {
    if (!POLICY_KEYS.includes(k)) errors.push(`unknown policy field ${k}`);
  }
  for (const k of POLICY_KEYS) {
    if (!(k in p) || p[k] === undefined || p[k] === null) errors.push(`missing policy field ${k}`);
  }
  if (errors.length) return { ok: false, errors };

  for (const k of [
    "policyId",
    "policyVersion",
    "correlationMethodId",
    "correlationMethodVersion",
    "acceptedPatternContractVersion",
    "acceptedFibonacciContractVersion",
  ] as const) {
    if (typeof p[k] !== "string" || !(p[k] as string).trim()) errors.push(`${k} must be a non-empty string`);
  }
  if (p.providerId !== MIF_PROVIDER_ID) errors.push("providerId must be HFM_MT5");
  if (p.acceptedPatternContractId !== MIF_CHART_PATTERNS_CONTRACT_ID) {
    errors.push("acceptedPatternContractId mismatch");
  }
  if (p.acceptedFibonacciContractId !== MIF_FIBONACCI_CONTRACT_ID) {
    errors.push("acceptedFibonacciContractId mismatch");
  }
  if (p.confluenceNormalizationMethod !== "atr_or_mid_price") {
    errors.push("unsupported confluenceNormalizationMethod");
  }
  if (p.requireMatchingQualityInputIdentity !== true) {
    errors.push("requireMatchingQualityInputIdentity must be exactly true");
  }
  if (!isFiniteNumber(p.confluenceTolRel) || p.confluenceTolRel < 0 || p.confluenceTolRel > 0.05) {
    errors.push("confluenceTolRel must be finite in [0, 0.05]");
  }
  if (!isFiniteNumber(p.confluenceTolAtrMult) || p.confluenceTolAtrMult < 0 || p.confluenceTolAtrMult > 2) {
    errors.push("confluenceTolAtrMult must be finite in [0, 2]");
  }
  if (!isFiniteNumber(p.strongMinAlignmentRatio) || p.strongMinAlignmentRatio < 0 || p.strongMinAlignmentRatio > 1) {
    errors.push("strongMinAlignmentRatio must be finite in [0, 1]");
  }
  if (!isBoundedInt(p.strongMinHits, 1, 64)) errors.push("strongMinHits must be integer in [1, 64]");
  if (!isBoundedInt(p.moderateMinHits, 1, 64)) errors.push("moderateMinHits must be integer in [1, 64]");
  if (
    isBoundedInt(p.strongMinHits, 1, 64) && isBoundedInt(p.moderateMinHits, 1, 64)
    && p.moderateMinHits > p.strongMinHits
  ) errors.push("moderateMinHits cannot exceed strongMinHits");
  const statuses = p.allowedQualityStatusesForValid;
  if (
    !Array.isArray(statuses) || statuses.length !== 1 || statuses[0] !== "VALID"
  ) errors.push("allowedQualityStatusesForValid must be exactly [\"VALID\"]");
  for (const [k, hard] of Object.entries(MIF_UCA_POLICY_HARD_LIMITS)) {
    if (!isBoundedInt(p[k], 1, hard)) errors.push(`${k} must be integer in [1, ${hard}]`);
  }
  return { ok: errors.length === 0, errors };
}

/** Effective policy digest (participates in assessment identity). */
export function unifiedPolicyDigest(policy: MifUnifiedChartAnalysisPolicy): string {
  return contentDigest(policy);
}

/** Validated, deep-frozen defensive copy. Throws on an invalid policy. */
export function freezePolicyCopy(policy: MifUnifiedChartAnalysisPolicy): MifUnifiedChartAnalysisPolicy {
  const v = validateMifUnifiedChartAnalysisPolicy(policy);
  if (!v.ok) throw new Error(`invalid unified chart-analysis policy: ${v.errors.join("; ")}`);
  return deepFreeze(structuredClone(policy));
}

export class MifUnifiedChartAnalysisPolicyRegistry {
  private readonly byKey = new Map<string, MifUnifiedChartAnalysisPolicy>();

  register(policy: MifUnifiedChartAnalysisPolicy, opts?: { allowOverwrite?: boolean }): void {
    const copy = freezePolicyCopy(policy);
    const key = `${copy.policyId}@${copy.policyVersion}`;
    if (this.byKey.has(key) && !opts?.allowOverwrite) {
      throw new Error(`duplicate unified chart-analysis policy ${key}`);
    }
    this.byKey.set(key, copy);
  }

  /** Returns the frozen registered policy (callers cannot mutate registry state). */
  get(policyId: string, policyVersion: string): MifUnifiedChartAnalysisPolicy | null {
    return this.byKey.get(`${policyId}@${policyVersion}`) ?? null;
  }
}

export function createDefaultMifUnifiedChartAnalysisPolicyRegistry(): MifUnifiedChartAnalysisPolicyRegistry {
  const registry = new MifUnifiedChartAnalysisPolicyRegistry();
  registry.register(MIF_POLICY_HFM_UNIFIED_CHART_ANALYSIS);
  return registry;
}
