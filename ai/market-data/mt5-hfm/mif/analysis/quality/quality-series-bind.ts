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
    const expected = computeStep1InputIdentity({
      candles,
      providerSymbol,
      timeframe,
      engineId: MIF_QUALITY_STEP1_ENGINE_ID,
      engineVersion: MIF_QUALITY_STEP1_ENGINE_VERSION,
      policyId: quality.assessment.policyId ?? MIF_QUALITY_STEP1_POLICY_ID,
      policyVersion: quality.assessment.policyVersion ?? MIF_QUALITY_STEP1_POLICY_VERSION,
      contractId: MIF_QUALITY_CONTRACT_ID,
      contractVersion: MIF_QUALITY_CONTRACT_VERSION,
      coverageRequirement: null,
      authorityId: null,
      authorityVersion: null,
    });
    if (quality.assessment.inputIdentity !== expected) return false;
    const stored = quality.assessment.regimeAuthorityBindDigest;
    if (quality.assessment.inputIdentity && stored != null && stored !== authorityBind) {
      return false;
    }
    if (quality.assessment.inputIdentity && quality.assessment.assessmentId && stored == null) {
      return false;
    }
    return true;
  }
  const di = (quality.assessment as MifUnifiedQualityAssessment as {
    dataIntegrity?: {
      inputIdentity?: string;
      regimeAuthorityBindDigest?: string;
      assessmentId?: string;
    } | null;
  }).dataIntegrity;
  if (di?.inputIdentity) {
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
      coverageRequirement: null,
      authorityId: null,
      authorityVersion: null,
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
