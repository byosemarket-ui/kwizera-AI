/**
 * Phase 5 Step 5.2 — deterministic market-regime identities (excludes wall-clock).
 * Binds numerical policy content, availability, graph mode, and consumed revisions.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifMarketRegimePolicy, MifRegimeStructureMode } from "./types.js";

function candleSlice(c: MifCanonicalCandle): Record<string, unknown> {
  return {
    providerId: c.providerId,
    providerSymbol: c.providerSymbol,
    timeframe: c.timeframe,
    openTimeSec: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    candleState: c.candleState,
    availableAt: c.availableAt ?? null,
    availableAtUtcSec: c.availableAtUtcSec ?? null,
    availabilityStatus: c.availabilityStatus ?? null,
  };
}

export function computeConsumedSeriesIdentity(candles: readonly MifCanonicalCandle[]): string {
  const payload = {
    kind: "mif-regime-consumed-series-v1",
    candles: candles.map(candleSlice),
  };
  return createHash("sha256").update(stableSerialize(payload), "utf8").digest("hex");
}

export function computeMarketRegimeInputIdentity(input: {
  contractId: string;
  contractVersion: string;
  engineId: string;
  engineVersion: string;
  policy: MifMarketRegimePolicy;
  providerSymbol: string;
  timeframe: string;
  candles: readonly MifCanonicalCandle[];
  qualityInputIdentity: string | null;
  consumerAsOfSec: number | null;
  structureMode: MifRegimeStructureMode;
  graphIdentity: string | null;
  structureParamsDigest: string | null;
  previousStructure: string | null;
}): string {
  const payload = {
    contractId: input.contractId,
    contractVersion: input.contractVersion,
    engineId: input.engineId,
    engineVersion: input.engineVersion,
    policy: {
      policyId: input.policy.policyId,
      policyVersion: input.policy.policyVersion,
      atrMethodId: input.policy.atrMethodId,
      atrPeriod: input.policy.atrPeriod,
      lookbackBars: input.policy.lookbackBars,
      minConfirmedSwings: input.policy.minConfirmedSwings,
      minTrendSwingPairs: input.policy.minTrendSwingPairs,
      minTrendDisplacementAtr: input.policy.minTrendDisplacementAtr,
      maxRangeDisplacementAtr: input.policy.maxRangeDisplacementAtr,
      minRangeWidthAtr: input.policy.minRangeWidthAtr,
      maxRangeWidthAtr: input.policy.maxRangeWidthAtr,
      breakoutBufferAtr: input.policy.breakoutBufferAtr,
      breakoutConfirmBars: input.policy.breakoutConfirmBars,
      breakoutFailBars: input.policy.breakoutFailBars,
      volLowMax: input.policy.volLowMax,
      volNormalMax: input.policy.volNormalMax,
      volHighMax: input.policy.volHighMax,
      atrBaselineLookback: input.policy.atrBaselineLookback,
      structurePersistBars: input.policy.structurePersistBars,
      allowedQualityStatuses: [...input.policy.allowedQualityStatuses],
    },
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    qualityInputIdentity: input.qualityInputIdentity,
    consumerAsOfSec: input.consumerAsOfSec,
    structureMode: input.structureMode,
    graphIdentity: input.graphIdentity,
    structureParamsDigest: input.structureParamsDigest,
    previousStructure: input.previousStructure,
    candles: input.candles.map(candleSlice),
  };
  return createHash("sha256").update(stableSerialize(payload), "utf8").digest("hex");
}
