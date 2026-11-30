/**
 * Engine 4E — multi-timeframe worst-status rollup over required TFs only.
 */
import { statusRank } from "../derive-rollup.js";
import type { E4QualityResult, E4QualityStatus } from "../types.js";
import { E4_QUALITY_STATUSES } from "../types.js";

export interface E4TimeframeQualityRef {
  timeframe: string;
  qualityStatus: E4QualityStatus;
  quality?: E4QualityResult | null;
  required?: boolean;
}

export interface E4MultiTfRollupResult {
  ok: true;
  rolledStatus: E4QualityStatus;
  requiredTimeframes: string[];
  optionalTimeframes: string[];
  perTimeframe: Array<{
    timeframe: string;
    required: boolean;
    qualityStatus: E4QualityStatus;
    qualityId: string | null;
  }>;
  primaryTimeframe: string | null;
  primaryQualityId: string | null;
}

export interface E4MultiTfRollupFailure {
  ok: false;
  errors: Array<{ path: string; message: string }>;
}

function isStatus(v: unknown): v is E4QualityStatus {
  return typeof v === "string" && (E4_QUALITY_STATUSES as readonly string[]).includes(v);
}

/**
 * Worst-status among required timeframes (Engine 4 precedence).
 * Optional TFs are reported but do not affect the rollup.
 */
export function rollupRequiredTimeframeQuality(input: {
  timeframes: readonly E4TimeframeQualityRef[];
  requiredTimeframes: readonly string[];
  primaryTimeframe?: string | null;
}): E4MultiTfRollupResult | E4MultiTfRollupFailure {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: [{ path: "$", message: "multi-tf input required" }] };
  }
  const required = [...new Set(input.requiredTimeframes.map((t) => String(t).trim()).filter(Boolean))];
  if (!required.length) {
    return {
      ok: false,
      errors: [{ path: "requiredTimeframes", message: "at least one required timeframe" }],
    };
  }

  const byTf = new Map<string, E4TimeframeQualityRef>();
  for (const row of input.timeframes ?? []) {
    const tf = String(row.timeframe || "").trim();
    if (!tf) continue;
    if (!isStatus(row.qualityStatus)) {
      return {
        ok: false,
        errors: [{ path: `timeframes.${tf}`, message: "invalid qualityStatus" }],
      };
    }
    byTf.set(tf, row);
  }

  let rolled: E4QualityStatus = "VALID";
  let bestRank = statusRank("VALID");
  const perTimeframe: E4MultiTfRollupResult["perTimeframe"] = [];
  const optionalTimeframes: string[] = [];

  for (const [tf, row] of byTf) {
    const isRequired = required.includes(tf);
    if (!isRequired) optionalTimeframes.push(tf);
    perTimeframe.push({
      timeframe: tf,
      required: isRequired,
      qualityStatus: row.qualityStatus,
      qualityId: row.quality?.qualityId ?? null,
    });
  }

  for (const tf of required) {
    const row = byTf.get(tf);
    if (!row) {
      // Missing required TF → UNAVAILABLE (do not invent bars).
      const missingStatus: E4QualityStatus = "UNAVAILABLE";
      perTimeframe.push({
        timeframe: tf,
        required: true,
        qualityStatus: missingStatus,
        qualityId: null,
      });
      const r = statusRank(missingStatus);
      if (r < bestRank) {
        rolled = missingStatus;
        bestRank = r;
      }
      continue;
    }
    const r = statusRank(row.qualityStatus);
    if (r < bestRank) {
      rolled = row.qualityStatus;
      bestRank = r;
    }
  }

  const primary = input.primaryTimeframe ? String(input.primaryTimeframe).trim() : null;
  const primaryRow = primary ? byTf.get(primary) : null;

  return {
    ok: true,
    rolledStatus: rolled,
    requiredTimeframes: required,
    optionalTimeframes,
    perTimeframe,
    primaryTimeframe: primary,
    primaryQualityId: primaryRow?.quality?.qualityId ?? null,
  };
}
