/**
 * Phase 1 Step 1.2 — P01-F007 / P01-F008 AI quality-boundary regressions.
 */
import { describe, it, expect } from "vitest";
import { evaluateHfmMt5ProviderIdentity } from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/provider-identity.js";
import {
  buildReasoningApplicabilityFingerprint,
  isArchivedReasoningApplicable,
} from "../../../../ai/market-data/mt5-hfm/mif/ai-market-reasoning/reuse-applicability.js";
import { prioritizeEvidenceItemsForCap } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/package.js";
import type { MifUnifiedMarketEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/types.js";

describe("Phase 1 AI provider identity (P01-F007)", () => {
  it("rejects when one contradictory provider label is present (no AND-pass)", () => {
    const verdict = evaluateHfmMt5ProviderIdentity([
      { providerId: "HFM_MT5" },
      { provider: "FXCM" },
    ]);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) {
      expect(verdict.code).toBe("PROVIDER_CONFLICT");
      expect(verdict.observed).toContain("FXCM");
      expect(verdict.observed).toContain("HFM_MT5");
    }
  });

  it("rejects missing required provider identity", () => {
    const verdict = evaluateHfmMt5ProviderIdentity([{}, { symbol: "XAUUSD" }]);
    expect(verdict.ok).toBe(false);
    if (!verdict.ok) expect(verdict.code).toBe("PROVIDER_MISSING");
  });

  it("accepts consistent HFM_MT5 labels", () => {
    const verdict = evaluateHfmMt5ProviderIdentity([
      { providerId: "HFM_MT5" },
      { provider: "HFM_MT5" },
    ]);
    expect(verdict.ok).toBe(true);
  });
});

describe("Phase 1 archived reasoning applicability (P01-F007)", () => {
  const required = {
    providerId: "HFM_MT5",
    analysisRunId: "run-1",
    candidateId: "cand-1",
    contextIdentity: "ctx-aaa",
    dataQualityStatus: "VALID",
    policyVersion: "pol-1",
    schemaVersion: "1.0.0",
    promptVersion: "prompt-v1",
    contextVersion: "context-v1",
  };

  it("refuses legacy SUCCESS records without applicability fingerprint", () => {
    expect(
      isArchivedReasoningApplicable({
        archived: { status: "SUCCESS", candidateId: "cand-1" },
        required,
        focusCandidateId: "cand-1",
      }),
    ).toBe(false);
  });

  it("accepts matching fingerprint for current-context reuse", () => {
    const fp = buildReasoningApplicabilityFingerprint(required);
    expect(
      isArchivedReasoningApplicable({
        archived: {
          status: "SUCCESS",
          candidateId: "cand-1",
          applicabilityFingerprint: fp,
        },
        required,
        focusCandidateId: "cand-1",
      }),
    ).toBe(true);
  });

  it("rejects fingerprint drift (policy/schema/context)", () => {
    const fp = buildReasoningApplicabilityFingerprint(required);
    expect(
      isArchivedReasoningApplicable({
        archived: {
          status: "SUCCESS",
          candidateId: "cand-1",
          applicabilityFingerprint: fp,
        },
        required: { ...required, policyVersion: "pol-2" },
        focusCandidateId: "cand-1",
      }),
    ).toBe(false);
  });
});

describe("Phase 1 critical evidence priority before compaction (P01-F008)", () => {
  it("keeps blocked/critical items ahead of ordinary head-slice fill", () => {
    const items = Array.from({ length: 10 }, (_, i) => ({
      evidenceId: `e${i}`,
      family: "TEST",
      presence: "PRESENT",
      qualityStatus: i === 9 ? "BLOCKED" : "VALID",
      limitations: i === 9 ? ["critical_blocker_late"] : [],
      warnings: [],
      supportingEvidenceIds: [],
      conflictingEvidenceIds: [],
    })) as unknown as MifUnifiedMarketEvidence[];
    const { kept, droppedIds } = prioritizeEvidenceItemsForCap(items, 3);
    expect(kept.some((k) => k.evidenceId === "e9")).toBe(true);
    expect(droppedIds).not.toContain("e9");
  });
});
