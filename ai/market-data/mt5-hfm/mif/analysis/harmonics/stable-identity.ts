/**
 * Phase 11 — deterministic harmonic identities (excludes wall-clock).
 * Revision, availability, graph and quality identity are included.
 */
import { createHash } from "node:crypto";
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import { stableSerialize } from "../../quality/stable-identity.js";
import type { MifHarmonicDetection, MifHarmonicPolicy } from "./types.js";

function candleSlice(c: MifCanonicalCandle): Record<string, unknown> {
  const extra = c as MifCanonicalCandle & {
    revisionId?: string | number | null;
    revision?: string | number | null;
    openTimeUtc?: number | null;
    availableAtUtcSec?: number | null;
    materialRevisionId?: number | null;
    materialRevisionAvailableAtUtcSec?: number | null;
    revisionAvailabilityAuthority?: string | null;
  };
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
    revisionId: extra.revisionId ?? extra.revision ?? extra.materialRevisionId ?? null,
    availableAt: c.availableAt ?? extra.availableAtUtcSec ?? extra.materialRevisionAvailableAtUtcSec ?? null,
    openTimeUtc: extra.openTimeUtc ?? null,
    materialRevisionId: extra.materialRevisionId ?? null,
    materialRevisionAvailableAtUtcSec: extra.materialRevisionAvailableAtUtcSec ?? null,
    revisionAvailabilityAuthority: extra.revisionAvailabilityAuthority ?? null,
  };
}

export function computeHarmonicDetectionIdentity(input: {
  patternType: string;
  orientation: string;
  pivots: Array<{ swingId: string; role: string; price: number; timeSec: number }>;
  lifecycle: string;
  policyId: string;
  policyVersion: string;
  engineVersion: string;
  confirmationCandleOpenTimeSec: number | null;
  geometryId?: string;
}): string {
  const payload = {
    patternType: input.patternType,
    orientation: input.orientation,
    pivots: input.pivots.map((p) => ({
      swingId: p.swingId,
      role: p.role,
      price: p.price,
      timeSec: p.timeSec,
    })),
    lifecycle: input.lifecycle,
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    engineVersion: input.engineVersion,
    confirmationCandleOpenTimeSec: input.confirmationCandleOpenTimeSec,
    geometryId: input.geometryId ?? null,
  };
  return createHash("sha256").update(stableSerialize(payload), "utf8").digest("hex");
}

export function computeHarmonicInputIdentity(input: {
  contractId: string;
  contractVersion: string;
  engineId: string;
  engineVersion: string;
  policy: MifHarmonicPolicy;
  providerSymbol: string;
  timeframe: string;
  candles: readonly MifCanonicalCandle[];
  qualityInputIdentity: string | null;
  detections: Array<Pick<MifHarmonicDetection, "patternType" | "lifecycle" | "detectionIdentity">>;
  graphIdentity?: string | null;
  evaluation?: string | null;
  cutoff?: number | null;
}): string {
  const payload = {
    contractId: input.contractId,
    contractVersion: input.contractVersion,
    engineId: input.engineId,
    engineVersion: input.engineVersion,
    policyId: input.policy.policyId,
    policyVersion: input.policy.policyVersion,
    atrMethodId: input.policy.atrMethodId,
    providerSymbol: String(input.providerSymbol || "").trim().toUpperCase(),
    timeframe: String(input.timeframe || "").trim(),
    qualityInputIdentity: input.qualityInputIdentity,
    graphIdentity: input.graphIdentity ?? null,
    evaluation: input.evaluation ?? null,
    cutoff: input.cutoff ?? null,
    detections: input.detections.map((d) => ({
      patternType: d.patternType,
      lifecycle: d.lifecycle,
      detectionIdentity: d.detectionIdentity,
    })),
    candles: input.candles.map(candleSlice),
  };
  return createHash("sha256").update(stableSerialize(payload), "utf8").digest("hex");
}

export function compareHarmonicDetections(a: MifHarmonicDetection, b: MifHarmonicDetection): number {
  if (a.patternType !== b.patternType) return a.patternType.localeCompare(b.patternType);
  if (a.orientation !== b.orientation) return a.orientation.localeCompare(b.orientation);
  const aD = a.pivots.find((p) => p.role === "D")?.timeSec ?? 0;
  const bD = b.pivots.find((p) => p.role === "D")?.timeSec ?? 0;
  if (aD !== bD) return aD - bD;
  return a.detectionIdentity.localeCompare(b.detectionIdentity);
}
