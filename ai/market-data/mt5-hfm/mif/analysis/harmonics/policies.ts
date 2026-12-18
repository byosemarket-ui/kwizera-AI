/**
 * Phase 11 — versioned harmonic pattern policy.
 * Ratio tables remain MIF_HARMONIC_RATIO_TABLE_V1. Shark keeps XABCD + CD/XC.
 */
import { MIF_PROVIDER_ID } from "../../canonical/types.js";
import {
  MIF_HARMONIC_ATR_METHOD_ID,
  MIF_HARMONIC_PATTERNS_POLICY_ID,
  MIF_HARMONIC_PATTERNS_POLICY_VERSION,
} from "./contracts.js";
import { MIF_HARMONIC_RATIO_TABLE_V1 } from "./ratios.js";
import type { MifHarmonicPolicy, MifHarmonicPolicyValidation } from "./types.js";

const QUALITY_STATUSES = new Set(["VALID", "WARNING", "DEGRADED", "BLOCKED", "MISSING"]);

export const MIF_POLICY_HFM_HARMONIC_PATTERNS: MifHarmonicPolicy = {
  policyId: MIF_HARMONIC_PATTERNS_POLICY_ID,
  policyVersion: MIF_HARMONIC_PATTERNS_POLICY_VERSION,
  providerId: MIF_PROVIDER_ID,
  atrMethodId: MIF_HARMONIC_ATR_METHOD_ID,
  atrPeriod: 14,
  allowedQualityStatusesForConfirmed: ["VALID"],
  allowedQualityStatusesForForming: ["VALID", "WARNING"],
  requireConfirmedSwingsForConfirmed: true,
  minBarsBetweenPivots: 2,
  maxPrzWidthAtr: 1.5,
  minPrzProjections: 2,
  patternRatios: MIF_HARMONIC_RATIO_TABLE_V1,
  maxDetections: 20,
  maxSwings: 1200,
};

export function validateMifHarmonicPolicy(
  policy: MifHarmonicPolicy | null | undefined,
): MifHarmonicPolicyValidation {
  const errors: string[] = [];
  if (!policy) return { ok: false, errors: ["policy missing"] };
  if (!policy.policyId?.trim()) errors.push("policyId missing");
  if (!policy.policyVersion?.trim()) errors.push("policyVersion missing");
  if (policy.providerId !== MIF_PROVIDER_ID) errors.push("providerId must be HFM_MT5");
  if (policy.atrMethodId !== MIF_HARMONIC_ATR_METHOD_ID) {
    errors.push(`atrMethodId must be ${MIF_HARMONIC_ATR_METHOD_ID}`);
  }
  if (!(policy.atrPeriod >= 2) || !Number.isInteger(policy.atrPeriod) || !Number.isFinite(policy.atrPeriod)) {
    errors.push("atrPeriod must be integer >= 2");
  }
  if (policy.requireConfirmedSwingsForConfirmed !== true) {
    errors.push("requireConfirmedSwingsForConfirmed must be true");
  }
  if (
    !policy.allowedQualityStatusesForConfirmed?.length
    || policy.allowedQualityStatusesForConfirmed.some((s) => s !== "VALID")
  ) {
    errors.push("allowedQualityStatusesForConfirmed invalid");
  }
  if (
    !policy.allowedQualityStatusesForForming?.length
    || policy.allowedQualityStatusesForForming.some((s) => !QUALITY_STATUSES.has(s) || s === "MISSING" || s === "BLOCKED")
  ) {
    errors.push("allowedQualityStatusesForForming invalid");
  }
  if (!(policy.minBarsBetweenPivots >= 1) || !Number.isInteger(policy.minBarsBetweenPivots)) {
    errors.push("minBarsBetweenPivots must be integer >= 1");
  }
  if (!(policy.maxPrzWidthAtr > 0) || !Number.isFinite(policy.maxPrzWidthAtr)) {
    errors.push("maxPrzWidthAtr must be finite > 0");
  }
  if (!(policy.minPrzProjections >= 1) || !Number.isInteger(policy.minPrzProjections)) {
    errors.push("minPrzProjections must be integer >= 1");
  }
  if (!(policy.maxDetections >= 1) || !Number.isInteger(policy.maxDetections) || policy.maxDetections > 80) {
    errors.push("maxDetections must be integer 1..80");
  }
  if (!(policy.maxSwings >= 5) || !Number.isInteger(policy.maxSwings) || policy.maxSwings > 1200) {
    errors.push("maxSwings must be integer 5..1200");
  }
  if (!policy.patternRatios?.length) {
    errors.push("patternRatios empty");
  } else {
    const types = new Set(policy.patternRatios.map((p) => p.patternType));
    for (const t of ["GARTLEY", "BAT", "BUTTERFLY", "CRAB", "SHARK"] as const) {
      if (!types.has(t)) errors.push(`missing ratio policy for ${t}`);
    }
    if (types.size !== 5 || policy.patternRatios.length !== 5) {
      errors.push("patternRatios must contain exactly the five registered families");
    }
    for (const row of policy.patternRatios) {
      for (const range of [row.abOfXa, row.bcOfAb, row.cdOfBc, row.adOfXa, row.cdOfXc].filter(Boolean)) {
        const r = range!;
        if (r.exact != null && (!Number.isFinite(r.exact) || !Number.isFinite(r.exactTol) || r.exactTol < 0)) {
          errors.push(`invalid exact range for ${row.patternType}`);
        }
        if (r.min != null && r.max != null && (!(r.min > 0) || !(r.max >= r.min) || !Number.isFinite(r.min) || !Number.isFinite(r.max))) {
          errors.push(`invalid band for ${row.patternType}`);
        }
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

export class MifHarmonicPolicyRegistry {
  private readonly byKey = new Map<string, MifHarmonicPolicy>();

  register(policy: MifHarmonicPolicy, opts?: { allowOverwrite?: boolean }): void {
    const v = validateMifHarmonicPolicy(policy);
    if (!v.ok) throw new Error(`invalid harmonic policy: ${v.errors.join("; ")}`);
    const key = `${policy.policyId}@${policy.policyVersion}`;
    if (this.byKey.has(key) && !opts?.allowOverwrite) {
      throw new Error(`duplicate harmonic policy ${key}`);
    }
    this.byKey.set(key, Object.freeze(structuredClone(policy)));
  }

  get(policyId: string, policyVersion: string): MifHarmonicPolicy | null {
    return this.byKey.get(`${policyId}@${policyVersion}`) ?? null;
  }
}

export function createDefaultMifHarmonicPolicyRegistry(): MifHarmonicPolicyRegistry {
  const registry = new MifHarmonicPolicyRegistry();
  registry.register(MIF_POLICY_HFM_HARMONIC_PATTERNS);
  return registry;
}
