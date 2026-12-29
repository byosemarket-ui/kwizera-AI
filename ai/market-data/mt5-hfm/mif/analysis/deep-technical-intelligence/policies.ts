import { createHash } from "node:crypto";
import { stableSerialize } from "../../quality/stable-identity.js";
import {
  MIF_DEEP_TECHNICAL_POLICY_ID,
  MIF_DEEP_TECHNICAL_POLICY_VERSION,
  MIF_DTI_CONFLUENCE_MODERATE_MIN,
  MIF_DTI_CONFLUENCE_STRONG_MIN,
  MIF_DTI_MIN_MTF_FRAMES,
  MIF_DTI_WEIGHT_LEVELS,
  MIF_DTI_WEIGHT_MOMENTUM,
  MIF_DTI_WEIGHT_MTF,
  MIF_DTI_WEIGHT_PATTERNS,
  MIF_DTI_WEIGHT_PRESSURE,
  MIF_DTI_WEIGHT_REGIME,
  MIF_DTI_WEIGHT_STRUCTURE,
} from "./contracts.js";
import type { MifDeepTechnicalIntelligencePolicy } from "./types.js";

const WEIGHT_KEYS = [
  "weightStructure",
  "weightRegime",
  "weightMtf",
  "weightLevels",
  "weightPatterns",
  "weightMomentum",
  "weightPressure",
] as const;

function defaultPolicy(): MifDeepTechnicalIntelligencePolicy {
  return {
    policyId: MIF_DEEP_TECHNICAL_POLICY_ID,
    policyVersion: MIF_DEEP_TECHNICAL_POLICY_VERSION,
    minMtfFrames: MIF_DTI_MIN_MTF_FRAMES,
    weightStructure: MIF_DTI_WEIGHT_STRUCTURE,
    weightRegime: MIF_DTI_WEIGHT_REGIME,
    weightMtf: MIF_DTI_WEIGHT_MTF,
    weightLevels: MIF_DTI_WEIGHT_LEVELS,
    weightPatterns: MIF_DTI_WEIGHT_PATTERNS,
    weightMomentum: MIF_DTI_WEIGHT_MOMENTUM,
    weightPressure: MIF_DTI_WEIGHT_PRESSURE,
    confluenceStrongMin: MIF_DTI_CONFLUENCE_STRONG_MIN,
    confluenceModerateMin: MIF_DTI_CONFLUENCE_MODERATE_MIN,
    thresholdRationale: {
      confluenceStrongMin:
        "|directionalScore|≥0.55 with no unresolved family conflict → STRONG (analytical grade, not probability).",
      confluenceModerateMin:
        "|directionalScore|≥0.28 → MODERATE; below is WEAK/NONE.",
      pressureWeight:
        "DTI_PRESSURE_INDEPENDENCE_V1: pressure weight 0.10 — mathematical candle-geometry proxy, never aggressor-side volume; lower weight limits correlated influence.",
      doubleCountGuard:
        "One directional vote per inputDependencyGroup per assessment; pressure is deduplicated only when a counted vote already owns the same candle-body evidence. Displacement presence alone never suppresses pressure.",
    },
  };
}

export interface DeepTechnicalPolicyValidation {
  ok: boolean;
  policy: MifDeepTechnicalIntelligencePolicy;
  reasons: string[];
  policyHash: string;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function validateDeepTechnicalIntelligencePolicy(
  candidate: MifDeepTechnicalIntelligencePolicy,
): DeepTechnicalPolicyValidation {
  const reasons: string[] = [];
  if (!candidate || typeof candidate !== "object") reasons.push("POLICY_MALFORMED");
  if (candidate?.policyId !== MIF_DEEP_TECHNICAL_POLICY_ID) reasons.push("POLICY_ID_UNSUPPORTED");
  if (candidate?.policyVersion !== MIF_DEEP_TECHNICAL_POLICY_VERSION) reasons.push("POLICY_VERSION_UNSUPPORTED");
  if (!Number.isInteger(candidate?.minMtfFrames) || candidate.minMtfFrames < 1 || candidate.minMtfFrames > 12) {
    reasons.push("MIN_MTF_FRAMES_INVALID");
  }
  let positive = 0;
  for (const key of WEIGHT_KEYS) {
    const value = candidate?.[key];
    if (!finiteNumber(value)) reasons.push(`${key}_NON_FINITE`);
    else if (value < 0) reasons.push(`${key}_NEGATIVE`);
    else if (value === 0) reasons.push(`${key}_ZERO_UNSUPPORTED`);
    else if (value > 1) reasons.push(`${key}_OUT_OF_RANGE`);
    else positive += 1;
  }
  if (positive === 0) reasons.push("ALL_WEIGHTS_DISABLED");
  if (!finiteNumber(candidate?.confluenceStrongMin) || !finiteNumber(candidate?.confluenceModerateMin)) {
    reasons.push("THRESHOLD_NON_FINITE");
  } else {
    if (candidate.confluenceModerateMin <= 0 || candidate.confluenceStrongMin > 1) reasons.push("THRESHOLD_OUT_OF_RANGE");
    if (candidate.confluenceStrongMin <= candidate.confluenceModerateMin) reasons.push("THRESHOLD_INVERTED");
  }
  const frozen = Object.freeze({
    ...candidate,
    thresholdRationale: Object.freeze({ ...(candidate?.thresholdRationale ?? defaultPolicy().thresholdRationale) }),
  });
  return {
    ok: reasons.length === 0,
    policy: frozen,
    reasons,
    policyHash: createHash("sha256").update(stableSerialize(frozen)).digest("hex"),
  };
}

export function resolveDeepTechnicalIntelligencePolicy(
  overrides?: Partial<MifDeepTechnicalIntelligencePolicy> | null,
): MifDeepTechnicalIntelligencePolicy {
  const base = defaultPolicy();
  if (!overrides) return validateDeepTechnicalIntelligencePolicy(base).policy;
  if (typeof overrides !== "object") {
    return validateDeepTechnicalIntelligencePolicy(base).policy;
  }
  const merged: MifDeepTechnicalIntelligencePolicy = {
    ...base,
    ...overrides,
    thresholdRationale: {
      ...base.thresholdRationale,
      ...(overrides.thresholdRationale ?? {}),
    },
  };
  const checked = validateDeepTechnicalIntelligencePolicy(merged);
  return checked.ok ? checked.policy : validateDeepTechnicalIntelligencePolicy(base).policy;
}

export function resolveValidatedDeepTechnicalIntelligencePolicy(
  overrides?: Partial<MifDeepTechnicalIntelligencePolicy> | null,
): DeepTechnicalPolicyValidation {
  const base = defaultPolicy();
  if (!overrides) return validateDeepTechnicalIntelligencePolicy(base);
  if (typeof overrides !== "object" || Array.isArray(overrides)) {
    return { ...validateDeepTechnicalIntelligencePolicy(base), ok: false, reasons: ["POLICY_MALFORMED"] };
  }
  return validateDeepTechnicalIntelligencePolicy({
    ...base,
    ...overrides,
    thresholdRationale: {
      ...base.thresholdRationale,
      ...(overrides.thresholdRationale ?? {}),
    },
  });
}
