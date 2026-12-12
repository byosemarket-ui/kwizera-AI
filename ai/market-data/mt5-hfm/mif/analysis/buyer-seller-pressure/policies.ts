import {
  MIF_BSP_ABSORPTION_MAX_BODY_ATR,
  MIF_BSP_ABSORPTION_MIN_TICK_RATIO,
  MIF_BSP_ATR_PERIOD,
  MIF_BSP_IMBALANCE_DOMINANCE_MIN,
  MIF_BSP_IMBALANCE_STRONG_MIN,
  MIF_BSP_MIN_CLOSED,
  MIF_BSP_PERSISTENCE_BARS,
  MIF_BSP_SUSTAINED_AGREE_MIN,
  MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
  MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
} from "./contracts.js";
import type { MifBuyerSellerPressurePolicy } from "./types.js";

function isPositiveInteger(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0 && Number.isFinite(n);
}

function isFiniteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/**
 * Resolve policy with numerical validation (Phase 7 Step 7.2).
 * Throws on unsupported overrides so callers can fail closed.
 */
export function resolveBuyerSellerPressurePolicy(
  overrides?: Partial<MifBuyerSellerPressurePolicy> | null,
): MifBuyerSellerPressurePolicy {
  const base: MifBuyerSellerPressurePolicy = {
    policyId: MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
    policyVersion: MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
    atrPeriod: MIF_BSP_ATR_PERIOD,
    minClosedCandles: MIF_BSP_MIN_CLOSED,
    persistenceBars: MIF_BSP_PERSISTENCE_BARS,
    imbalanceDominanceMin: MIF_BSP_IMBALANCE_DOMINANCE_MIN,
    imbalanceStrongMin: MIF_BSP_IMBALANCE_STRONG_MIN,
    sustainedAgreeMin: MIF_BSP_SUSTAINED_AGREE_MIN,
    absorptionMaxBodyAtr: MIF_BSP_ABSORPTION_MAX_BODY_ATR,
    absorptionMinTickRatio: MIF_BSP_ABSORPTION_MIN_TICK_RATIO,
    thresholdRationale: {
      imbalanceDominanceMin:
        "|imbalance|≥0.15 nominates a side; below is BALANCED/noise — not a probability.",
      imbalanceStrongMin:
        "|imbalance|≥0.35 marks STRONG dominance vs WEAK when a side is nominated.",
      sustainedAgreeMin:
        "≥3 of last 5 tip-agreeing bars → SUSTAINED; else TEMPORARY_SPIKE.",
      absorptionMaxBodyAtr:
        "body/ATR < 0.35 with elevated tip-inclusive tick activity → POSSIBLE_ABSORPTION proxy only.",
    },
  };
  const merged: MifBuyerSellerPressurePolicy = !overrides
    ? base
    : {
      ...base,
      ...overrides,
      thresholdRationale: {
        ...base.thresholdRationale,
        ...(overrides.thresholdRationale ?? {}),
      },
    };

  if (
    overrides?.policyId != null
    && overrides.policyId !== MIF_BUYER_SELLER_PRESSURE_POLICY_ID
  ) {
    throw new Error(`unsupported buyer-seller-pressure policyId: ${overrides.policyId}`);
  }
  if (
    overrides?.policyVersion != null
    && overrides.policyVersion !== MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION
    && overrides.policyVersion !== "1.0.0"
    && overrides.policyVersion !== "1.1.0"
    && overrides.policyVersion !== "1.1.1"
  ) {
    // Allow reading legacy 1.0.0/1.1.0 callers; reject unknown future/garbage versions.
    throw new Error(
      `unsupported buyer-seller-pressure policyVersion: ${overrides.policyVersion}`,
    );
  }

  if (!isPositiveInteger(merged.atrPeriod)) {
    throw new Error("atrPeriod must be a finite positive integer");
  }
  if (!isPositiveInteger(merged.minClosedCandles)) {
    throw new Error("minClosedCandles must be a finite positive integer");
  }
  if (!isPositiveInteger(merged.persistenceBars)) {
    throw new Error("persistenceBars must be a finite positive integer");
  }
  if (!isPositiveInteger(merged.sustainedAgreeMin)) {
    throw new Error("sustainedAgreeMin must be a finite positive integer");
  }
  if (merged.sustainedAgreeMin > merged.persistenceBars) {
    throw new Error("sustainedAgreeMin cannot exceed persistenceBars");
  }
  if (
    !isFiniteNumber(merged.imbalanceDominanceMin)
    || merged.imbalanceDominanceMin < 0
    || merged.imbalanceDominanceMin > 1
  ) {
    throw new Error("imbalanceDominanceMin must be finite in [0,1]");
  }
  if (
    !isFiniteNumber(merged.imbalanceStrongMin)
    || merged.imbalanceStrongMin < 0
    || merged.imbalanceStrongMin > 1
  ) {
    throw new Error("imbalanceStrongMin must be finite in [0,1]");
  }
  if (merged.imbalanceStrongMin < merged.imbalanceDominanceMin) {
    throw new Error("imbalanceStrongMin must be >= imbalanceDominanceMin");
  }
  if (
    !isFiniteNumber(merged.absorptionMaxBodyAtr)
    || merged.absorptionMaxBodyAtr <= 0
  ) {
    throw new Error("absorptionMaxBodyAtr must be a finite positive number");
  }
  if (
    !isFiniteNumber(merged.absorptionMinTickRatio)
    || merged.absorptionMinTickRatio <= 0
  ) {
    throw new Error("absorptionMinTickRatio must be a finite positive number");
  }

  // Tip ATR SMA_OF_TR needs atrPeriod+1 closes. Persistence requires a full
  // configured window of CLOSED bars for mandatory persistence publication.
  const minForTipAtr = merged.atrPeriod + 1;
  const minForPersistence = merged.persistenceBars;
  const minRequired = Math.max(minForTipAtr, minForPersistence);
  if (merged.minClosedCandles < minRequired) {
    throw new Error(
      `minClosedCandles=${merged.minClosedCandles} insufficient for tip ATR/persistence (need >= ${minRequired})`,
    );
  }

  return {
    ...merged,
    policyId: MIF_BUYER_SELLER_PRESSURE_POLICY_ID,
    policyVersion: MIF_BUYER_SELLER_PRESSURE_POLICY_VERSION,
  };
}

/** Safe resolve for assessors: returns { ok, policy } or { ok:false, error }. */
export function tryResolveBuyerSellerPressurePolicy(
  overrides?: Partial<MifBuyerSellerPressurePolicy> | null,
): { ok: true; policy: MifBuyerSellerPressurePolicy } | { ok: false; error: string } {
  try {
    return { ok: true, policy: resolveBuyerSellerPressurePolicy(overrides) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
