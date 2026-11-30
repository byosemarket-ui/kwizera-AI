/**
 * Engine 4 — Phase 4B.5 backward-compatible adapter tests.
 */
import { describe, expect, it } from "vitest";
import {
  E4_ADAPTER_VERSION,
  E4_SAFETY,
  adaptEngine1QuoteQuality,
  adaptEngine2CandleQuality,
  adaptEngine3TimeProvenance,
  adaptMifAssessmentQuality,
  adaptPhase2AnalysisQuality,
  evaluateE4ConsumerPolicy,
  validateE4QualityResult,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";

const HASH = "snap".padEnd(64, "d");

describe("Engine 4 Phase 4B.5 — Engine 1 quote adapter", () => {
  it("maps valid OK quote with identity preserved", () => {
    const source = {
      symbol: "XAUUSD",
      quoteVersionId: "qv-e1",
      dataQualityStatus: "OK",
      quoteFreshnessStatus: "FRESH_TICK",
      snapshotAgeSec: 2,
      tickAgeSec: 3,
      receiptAgeSec: 1,
      quoteProvenance: "LIVE_ACCEPTED" as const,
      marketSessionState: "MARKET_OPEN",
      timestampNormalizationStatus: "NORMALIZED",
      validation: { verdict: "ok" as const, errors: [] as string[], warnings: [] as string[] },
    };
    const before = JSON.stringify(source);
    const out = adaptEngine1QuoteQuality({
      symbol: "XAUUSD",
      sourceId: "e1-src",
      quote: source,
      ages: {
        snapshotAgeSec: 2,
        tickAgeSec: 3,
        receiptAgeSec: 1,
        dataQualityStatus: "OK",
        quoteFreshnessStatus: "FRESH_TICK",
        tickAgeTrusted: true,
      },
      usableObservation: true,
      snapshotHash: HASH,
      evaluatedAtMs: 1_700_000_400_000,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.result.lineage.quoteVersionId).toBe("qv-e1");
    expect(out.result.lineage.snapshotHash).toBe(HASH);
    expect(out.result.freshness.tickAgeSec).toBe(3);
    expect(out.result.freshness.snapshotAgeSec).toBe(2);
    expect(out.result.freshness.receiptAgeSec).toBe(1);
    expect(out.legacy.quoteVersionId).toBe("qv-e1");
    expect(out.adapterVersion).toBe(E4_ADAPTER_VERSION);
    expect(validateE4QualityResult(out.result).ok).toBe(true);
    expect(JSON.stringify(source)).toBe(before);
  });

  it("maps STALE / UNAVAILABLE / INVALID and empty-feed UNAVAILABLE", () => {
    const stale = adaptEngine1QuoteQuality({
      symbol: "XAUUSD",
      sourceId: "e1",
      quote: { dataQualityStatus: "STALE", quoteFreshnessStatus: "STALE_TICK" },
      usableObservation: true,
    });
    expect(stale.ok && stale.result.qualityStatus).toBe("STALE");

    const unavailable = adaptEngine1QuoteQuality({
      symbol: "XAUUSD",
      sourceId: "e1",
      quote: { dataQualityStatus: "UNAVAILABLE", quoteFreshnessStatus: "FEED_UNAVAILABLE" },
      usableObservation: true,
    });
    expect(unavailable.ok && unavailable.result.qualityStatus).toBe("UNAVAILABLE");

    const empty = adaptEngine1QuoteQuality({
      symbol: "XAUUSD",
      sourceId: "e1",
      usableObservation: false,
      mt5ProcessUp: true,
      quote: { quoteProvenance: "NO_QUOTE", marketSessionState: "MARKET_OPEN" },
    });
    expect(empty.ok).toBe(true);
    if (!empty.ok) return;
    expect(empty.result.qualityStatus).toBe("UNAVAILABLE");
    expect(empty.result.freshness.feedProcessStates).toContain("MT5_PROCESS_UP");
  });

  it("preserves LKG recovery and fails closed on missing identity", () => {
    const lkg = adaptEngine1QuoteQuality({
      symbol: "EURUSD",
      sourceId: "e1",
      quote: {
        dataQualityStatus: "OK",
        quoteProvenance: "LKG_CACHED",
        quoteVersionId: "qv-lkg",
      },
      usableObservation: true,
    });
    expect(lkg.ok && lkg.result.recoveryState).toBe("LKG_SERVING");

    expect(adaptEngine1QuoteQuality({ symbol: "", sourceId: "e1" }).ok).toBe(false);
    expect(adaptEngine1QuoteQuality({ symbol: "XAUUSD", sourceId: "" }).ok).toBe(false);
  });

  it("keeps operational MARKET_CLOSED separate from INVALID", () => {
    const out = adaptEngine1QuoteQuality({
      symbol: "XAUUSD",
      sourceId: "e1",
      quote: {
        dataQualityStatus: "OK",
        marketSessionState: "MARKET_CLOSED",
        quoteFreshnessStatus: "MARKET_CLOSED",
      },
      usableObservation: true,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.result.freshness.feedProcessStates).toContain("MARKET_CLOSED");
  });
});

describe("Engine 4 Phase 4B.5 — Engine 2 candle adapter", () => {
  it("maps completeness and HIGH_GAP_RATIO warning-only", () => {
    const out = adaptEngine2CandleQuality({
      symbol: "XAUUSD",
      timeframe: "M5",
      sourceId: "e2",
      candleCount: 100,
      requiredMinCandles: 30,
      missingBarRatio: 0.15,
      candleState: "closed",
      brokerOpenTimeSec: 1_700_000_000,
      quoteVersionId: "qv-e2",
      snapshotHash: HASH,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("DEGRADED");
    expect(out.result.findings.some((f) => f.code === "E4_HIGH_GAP_RATIO")).toBe(true);
    expect(out.result.findings.find((f) => f.code === "E4_HIGH_GAP_RATIO")?.blockingDefault).toBe(
      false,
    );
    expect(out.result.lineage.quoteVersionId).toBe("qv-e2");
    expect(out.result.lineage.candleIdentity?.brokerOpenTimeSec).toBe(1_700_000_000);
  });

  it("maps INCOMPLETE / C7 / forming-as-closed", () => {
    const incomplete = adaptEngine2CandleQuality({
      symbol: "XAUUSD",
      timeframe: "H1",
      sourceId: "e2",
      candleCount: 5,
      requiredMinCandles: 30,
      candleState: "closed",
    });
    expect(incomplete.ok && incomplete.result.qualityStatus).toBe("INCOMPLETE");

    const c7 = adaptEngine2CandleQuality({
      symbol: "XAUUSD",
      timeframe: "M5",
      sourceId: "e2",
      candleCount: 50,
      c7Verdict: "GENUINE_OHLC_MISMATCH",
      candleState: "closed",
    });
    expect(c7.ok).toBe(true);
    if (!c7.ok) return;
    expect(c7.result.findings.some((f) => f.evidenceRefs.c7RecoveryTriggeredOnly === true)).toBe(
      true,
    );

    const formingBad = adaptEngine2CandleQuality({
      symbol: "XAUUSD",
      timeframe: "M5",
      sourceId: "e2",
      candleCount: 50,
      candleState: "forming",
      treatFormingAsClosed: true,
    });
    expect(formingBad.ok && formingBad.result.qualityStatus).toBe("INVALID");
  });

  it("forming without treatFormingAsClosed does not invent closed confirmation failure", () => {
    const out = adaptEngine2CandleQuality({
      symbol: "XAUUSD",
      timeframe: "M5",
      sourceId: "e2",
      candleCount: 50,
      candleState: "forming",
      treatFormingAsClosed: false,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.legacy.candleState).toBe("forming");
  });

  it("fails closed without timeframe", () => {
    expect(
      adaptEngine2CandleQuality({
        symbol: "XAUUSD",
        timeframe: "",
        sourceId: "e2",
      }).ok,
    ).toBe(false);
  });
});

describe("Engine 4 Phase 4B.5 — Engine 3 time adapter", () => {
  it("maps trusted NORMALIZED provenance", () => {
    const out = adaptEngine3TimeProvenance({
      symbol: "XAUUSD",
      sourceId: "e3",
      timeframe: "M5",
      brokerOpenTimeSec: 1_700_000_000,
      openTimeUtcSec: 1_700_007_200,
      brokerUtcOffsetSec: 7200,
      timestampNormalizationStatus: "NORMALIZED",
      offsetTrust: "TRUSTED",
      offsetObservedAtGmtSec: 1_700_007_200,
      offsetObservedAtBrokerSec: 1_700_000_000,
      claimedTimeDomain: "utc",
      quoteVersionId: "qv-e3",
      snapshotHash: HASH,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.result.integrity.utcProvenanceTrusted).toBe(true);
    expect(out.legacy.offsetObservedAtGmtSec).toBe(1_700_007_200);
    expect(out.result.lineage.snapshotHash).toBe(HASH);
  });

  it("maps untrusted / missing UTC / mixed domains", () => {
    const untrusted = adaptEngine3TimeProvenance({
      symbol: "XAUUSD",
      sourceId: "e3",
      timestampNormalizationStatus: "UNTRUSTED",
      claimedTimeDomain: "utc",
      openTimeUtcSec: 1_700_000_000,
    });
    expect(untrusted.ok && untrusted.result.qualityStatus).toBe("DEGRADED");

    const missing = adaptEngine3TimeProvenance({
      symbol: "XAUUSD",
      sourceId: "e3",
      claimedTimeDomain: "utc",
      openTimeUtcSec: null,
      timestampNormalizationStatus: "NORMALIZED",
    });
    // Registry: UTC_MISSING → DEGRADED (never fabricate UTC).
    expect(missing.ok && missing.result.qualityStatus).toBe("DEGRADED");

    const mixed = adaptEngine3TimeProvenance({
      symbol: "XAUUSD",
      sourceId: "e3",
      incompatibleTimeDomains: true,
      claimedTimeDomain: "mixed",
    });
    expect(mixed.ok && mixed.result.qualityStatus).toBe("DEGRADED");
    // TIMEBASE_MIXED maps via registry — status contribution from registry
    expect(mixed.ok && mixed.result.findings.some((f) => f.code.includes("UTC") || f.code.includes("TIME"))).toBe(
      true,
    );
  });

  it("does not invent offset observations", () => {
    const out = adaptEngine3TimeProvenance({
      symbol: "XAUUSD",
      sourceId: "e3",
      timestampNormalizationStatus: "NORMALIZED",
      openTimeUtcSec: 1,
      claimedTimeDomain: "utc",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.legacy.offsetObservedAtGmtSec).toBeNull();
    expect(out.legacy.offsetObservedAtBrokerSec).toBeNull();
  });
});

describe("Engine 4 Phase 4B.5 — Phase 2 adapter", () => {
  it("preserves approval fields and does not imply approval from VALID", () => {
    const source = {
      status: "VALID",
      approvedForAiReasoning: true,
      approvedForAiReason: "phase2 ok",
      policyNote: "note",
      errors: [] as [],
      warnings: [] as [],
    };
    const before = JSON.stringify(source);
    const out = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      ...source,
      quoteVersionId: "qv-p2",
      snapshotHash: HASH,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.legacy.approvedForAiReasoning).toBe(true);
    expect(out.legacy.approvedForAiReason).toBe("phase2 ok");
    expect(out.legacy.e4ValidDoesNotImplyPhase2Approval).toBe(true);
    expect(JSON.stringify(source)).toBe(before);

    const denied = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "VALID",
      approvedForAiReasoning: false,
    });
    expect(denied.ok).toBe(true);
    if (!denied.ok) return;
    expect(denied.legacy.approvedForAiReasoning).toBe(false);

    const missing = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "VALID",
    });
    expect(missing.ok && missing.legacy.approvedForAiReasoning).toBe(false);

    // Additive OpenAI policy still requires Phase 2
    const policy = evaluateE4ConsumerPolicy({
      quality: denied.result,
      consumer: "openai",
      phase2Approval: {
        approvedForAiReasoning: denied.legacy.approvedForAiReasoning,
        approvedForAiReason: denied.legacy.approvedForAiReason,
      },
    });
    expect(policy.ok && policy.result.decision).toBe("BLOCKED");
  });

  it("maps detailed findings and status-only STALE/INCOMPLETE/INVALID/DEGRADED", () => {
    const detailed = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "INVALID",
      errors: [{ code: "INVALID_OHLC", message: "bad bar", severity: "error" }],
      approvedForAiReasoning: false,
    });
    expect(detailed.ok && detailed.result.qualityStatus).toBe("INVALID");

    for (const status of ["STALE", "INCOMPLETE", "DEGRADED", "INVALID"] as const) {
      const out = adaptPhase2AnalysisQuality({
        symbol: "XAUUSD",
        sourceId: "p2",
        status,
        approvedForAiReasoning: false,
      });
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.result.qualityStatus).toBe(status === "DEGRADED" ? "DEGRADED" : status);
      expect(out.legacy.phase2Status).toBe(status);
    }
  });
});

describe("Engine 4 Phase 4B.5 — MIF adapter", () => {
  it("prefers detailed findings over status-only BLOCKED", () => {
    const detailed = adaptMifAssessmentQuality({
      symbol: "XAUUSD",
      sourceId: "mif",
      timeframe: "M5",
      assessment: {
        status: "BLOCKED",
        findings: [{ code: "INVALID_OHLC", severity: "blocking", message: "h<l" }],
        assessmentId: "a1",
        inputIdentity: "id1",
        providerSymbol: "XAUUSD",
      },
      quoteVersionId: "qv-mif",
      snapshotHash: HASH,
    });
    expect(detailed.ok).toBe(true);
    if (!detailed.ok) return;
    expect(detailed.result.qualityStatus).toBe("INVALID");
    expect(detailed.legacy.mifStatusPreserved).toBe("BLOCKED");
    expect(detailed.legacy.usedStatusOnlyFallback).toBe(false);
    expect(detailed.legacy.notPhysicalFeedUnavailableClaim).toBe(true);
    expect(detailed.result.lineage.quoteVersionId).toBe("qv-mif");
  });

  it("status-only BLOCKED → UNAVAILABLE without physical outage claim", () => {
    const out = adaptMifAssessmentQuality({
      symbol: "XAUUSD",
      sourceId: "mif",
      assessment: { status: "BLOCKED", assessmentId: "a2" },
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("UNAVAILABLE");
    expect(out.legacy.usedStatusOnlyFallback).toBe(true);
    expect(out.result.findings[0]?.evidenceRefs.notPhysicalFeedUnavailableClaim).toBe(true);
    expect(out.result.findings[0]?.evidenceRefs.physicalFeedUnavailable).toBe(false);
  });

  it("maps VALID/WARNING/DEGRADED and fails closed without assessment", () => {
    expect(
      adaptMifAssessmentQuality({
        symbol: "XAUUSD",
        sourceId: "mif",
        assessment: { status: "VALID" },
      }).ok,
    ).toBe(true);
    const warn = adaptMifAssessmentQuality({
      symbol: "XAUUSD",
      sourceId: "mif",
      assessment: {
        status: "WARNING",
        warningCodes: ["HIGH_GAP_RATIO"],
      },
    });
    expect(warn.ok).toBe(true);
    if (!warn.ok) return;
    expect(warn.result.findings.some((f) => f.code === "E4_HIGH_GAP_RATIO")).toBe(true);
    expect(warn.result.findings.find((f) => f.code === "E4_HIGH_GAP_RATIO")?.blockingDefault).toBe(
      false,
    );

    expect(adaptMifAssessmentQuality({ symbol: "XAUUSD", sourceId: "mif" }).ok).toBe(false);
  });
});

describe("Engine 4 Phase 4B.5 — safety, determinism, unknown handling", () => {
  it("never grants execution and is deterministic", () => {
    const input = {
      symbol: "XAUUSD",
      sourceId: "e1",
      quote: { dataQualityStatus: "OK", quoteVersionId: "qv" },
      usableObservation: true,
      evaluatedAtMs: 1_700_000_400_000,
      snapshotHash: HASH,
    };
    const a = adaptEngine1QuoteQuality(input);
    const b = adaptEngine1QuoteQuality(input);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.result.qualityId).toBe(b.result.qualityId);
    expect(a.result.placesOrders).toBe(false);
    expect(a.result.acceptsForExecution).toBe(false);
    expect(a.result.analyticalConfidenceIsNotWinProbability).toBe(true);
    expect(E4_SAFETY.placesOrders).toBe(false);
  });

  it("unknown legacy codes are preserved transparently", () => {
    const out = adaptPhase2AnalysisQuality({
      symbol: "XAUUSD",
      sourceId: "p2",
      status: "DEGRADED",
      warnings: [{ code: "SOME_NEW_CODE_XYZ", message: "unknown", severity: "warning" }],
      approvedForAiReasoning: false,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.findings.some((f) => f.evidenceRefs.legacyCode === "SOME_NEW_CODE_XYZ")).toBe(
      true,
    );
  });
});
