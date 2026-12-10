/**
 * Phase 5 Step 5.2 — policy fail-closed validation + 1.1.0 versioning.
 */
import { describe, it, expect } from "vitest";
import {
  MIF_MARKET_REGIME_POLICY_VERSION,
  MIF_POLICY_HFM_MARKET_REGIME,
  validateMifMarketRegimePolicy,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

describe("Phase 5 Step 5.2 — policy validation", () => {
  it("accepts default 1.1.0 policy", () => {
    expect(MIF_POLICY_HFM_MARKET_REGIME.policyVersion).toBe("1.1.0");
    expect(MIF_MARKET_REGIME_POLICY_VERSION).toBe("1.1.0");
    expect(validateMifMarketRegimePolicy(MIF_POLICY_HFM_MARKET_REGIME).ok).toBe(true);
  });

  it("rejects NaN / Infinity / negative buffers", () => {
    expect(validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      breakoutBufferAtr: Number.NaN,
    }).ok).toBe(false);
    expect(validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      minTrendDisplacementAtr: Number.POSITIVE_INFINITY,
    }).ok).toBe(false);
    expect(validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      breakoutBufferAtr: -0.1,
    }).ok).toBe(false);
  });

  it("rejects inverted min/max widths and empty allow-list", () => {
    expect(validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      minRangeWidthAtr: 5,
      maxRangeWidthAtr: 1,
    }).ok).toBe(false);
    expect(validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      allowedQualityStatuses: [],
    }).ok).toBe(false);
  });

  it("rejects infeasible confirm/fail vs lookback", () => {
    // tipCount + lookback must exceed atrPeriod for causal prior ATR freeze.
    const v = validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      lookbackBars: 2,
      breakoutConfirmBars: 1,
      breakoutFailBars: 1,
      atrPeriod: 14,
    });
    expect(v.ok).toBe(false);
    expect(v.errors.some((e) => /atrPeriod|lookback/i.test(e))).toBe(true);

    const confirmGtFail = validateMifMarketRegimePolicy({
      ...MIF_POLICY_HFM_MARKET_REGIME,
      breakoutConfirmBars: 5,
      breakoutFailBars: 2,
    });
    expect(confirmGtFail.ok).toBe(false);
  });
});
