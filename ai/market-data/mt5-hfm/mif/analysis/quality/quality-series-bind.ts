/**
 * Phase 6 Step 6.2 — shared quality↔series bind for A5/A6 (P06-F014).
 * Reuses Step-1 input identity + regime authority digest semantics from A4.
 */
import type { MifCanonicalCandle } from "../../canonical/candle.js";
import {
  MIF_QUALITY_CONTRACT_ID,
  MIF_QUALITY_CONTRACT_VERSION,
  MIF_QUALITY_STEP1_ENGINE_ID,
  MIF_QUALITY_STEP1_ENGINE_VERSION,
  MIF_QUALITY_STEP1_POLICY_ID,
  MIF_QUALITY_STEP1_POLICY_VERSION,
} from "../../quality/contracts.js";
import { computeStep1InputIdentity } from "../../quality/stable-identity.js";
import type { MifStep1DataIntegrityAssessment } from "../../quality/types.js";
import type { MifUnifiedQualityAssessment } from "../../quality/types.js";
import { computeRegimeAuthorityBindDigest } from "../regime/stable-identity.js";

export type MifQualitySeriesBindSource =
  | { kind: "step1-data-integrity"; assessment: MifStep1DataIntegrityAssessment }
  | { kind: "step3-unified-quality"; assessment: MifUnifiedQualityAssessment }
  | null
  | undefined;

/**
 * True when the quality assessment identity binds to the exact supplied candle series.
 * Detached favorable VALID quality must fail closed for confirmed eligibility.
 */
export function qualityAssessmentSeriesMatches(
  quality: MifQualitySeriesBindSource,
  candles: readonly MifCanonicalCandle[],
  providerSymbol: string,
  timeframe: string,
): boolean {
  if (!quality) return false;
  const authorityBind = computeRegimeAuthorityBindDigest(candles);
  if (quality.kind === "step1-data-integrity") {
    const a = quality.assessment;
    const coverageRequirement =
      a.coverage?.consumerId
      && typeof a.coverage.requiredMinValidCandles === "number"
        ? {
          consumerId: a.coverage.consumerId,
          minValidCandles: a.coverage.requiredMinValidCandles,
        }
        : (a as { coverageRequirementForIdentity?: { consumerId: string; minValidCandles: number } | null })
          .coverageRequirementForIdentity
          ?? null;
    const authorityId =
      (a as { authorityIdForIdentity?: string | null }).authorityIdForIdentity
      ?? (() => {
        for (const f of a.findings ?? []) {
          const aid = (f.evidence as { authorityId?: string } | undefined)?.authorityId;
          if (typeof aid === "string" && aid) return aid;
        }
        return null;
      })();
    const authorityVersion =
      (a as { authorityVersionForIdentity?: string | null }).authorityVersionForIdentity
      ?? null;
    const expected = computeStep1InputIdentity({
      candles,
      providerSymbol,
      timeframe,
      engineId: MIF_QUALITY_STEP1_ENGINE_ID,
      engineVersion: MIF_QUALITY_STEP1_ENGINE_VERSION,
      policyId: a.policyId ?? MIF_QUALITY_STEP1_POLICY_ID,
      policyVersion: a.policyVersion ?? MIF_QUALITY_STEP1_POLICY_VERSION,
      contractId: MIF_QUALITY_CONTRACT_ID,
      contractVersion: MIF_QUALITY_CONTRACT_VERSION,
      coverageRequirement,
      authorityId,
      authorityVersion,
    });
    if (a.inputIdentity !== expected) return false;
    const stored = a.regimeAuthorityBindDigest;
    if (a.inputIdentity && stored != null && stored !== authorityBind) {
      return false;
    }
    if (a.inputIdentity && a.assessmentId && stored == null) {
      return false;
    }
    return true;
  }
  const di = (quality.assessment as MifUnifiedQualityAssessment as {
    dataIntegrity?: {
      inputIdentity?: string;
      regimeAuthorityBindDigest?: string;
      assessmentId?: string;
      coverage?: {
        consumerId?: string | null;
        requiredMinValidCandles?: number | null;
      };
      coverageRequirementForIdentity?: { consumerId: string; minValidCandles: number } | null;
      authorityIdForIdentity?: string | null;
      authorityVersionForIdentity?: string | null;
      findings?: Array<{ evidence?: { authorityId?: string } }>;
    } | null;
  }).dataIntegrity;
  if (di?.inputIdentity) {
    const coverageRequirement =
      di.coverage?.consumerId
      && typeof di.coverage.requiredMinValidCandles === "number"
        ? {
          consumerId: di.coverage.consumerId,
          minValidCandles: di.coverage.requiredMinValidCandles,
        }
        : di.coverageRequirementForIdentity ?? null;
    const authorityId =
      di.authorityIdForIdentity
      ?? (() => {
        for (const f of di.findings ?? []) {
          const aid = f.evidence?.authorityId;
          if (typeof aid === "string" && aid) return aid;
        }
        return null;
      })();
    const expected = computeStep1InputIdentity({
      candles,
      providerSymbol,
      timeframe,
      engineId: MIF_QUALITY_STEP1_ENGINE_ID,
      engineVersion: MIF_QUALITY_STEP1_ENGINE_VERSION,
      policyId: MIF_QUALITY_STEP1_POLICY_ID,
      policyVersion: MIF_QUALITY_STEP1_POLICY_VERSION,
      contractId: MIF_QUALITY_CONTRACT_ID,
      contractVersion: MIF_QUALITY_CONTRACT_VERSION,
      coverageRequirement,
      authorityId,
      authorityVersion: di.authorityVersionForIdentity ?? null,
    });
    if (di.inputIdentity !== expected) return false;
    if (di.regimeAuthorityBindDigest != null && di.regimeAuthorityBindDigest !== authorityBind) {
      return false;
    }
    if (di.assessmentId && di.regimeAuthorityBindDigest == null) return false;
    return true;
  }
  return false;
}
