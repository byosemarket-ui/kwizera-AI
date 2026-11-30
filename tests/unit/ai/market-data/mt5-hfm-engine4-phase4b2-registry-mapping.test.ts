/**
 * Engine 4 — Phase 4B.2 reason-code registry & status mapping tests.
 */
import { describe, expect, it } from "vitest";
import {
  E4_FEED_PROCESS_STATES,
  E4_QUALITY_STATUSES,
  E4_REASON_CODE_DEFINITIONS,
  assertE4ReasonRegistryIntegrity,
  classifyEmptyFeedQuality,
  createE4QualityResult,
  deriveQualityStatusFromFindings,
  getE4ReasonCode,
  isE4CanonicalQualityStatus,
  listE4ReasonCodes,
  mapC7VerdictToE4Finding,
  mapLegacyIssueToE4Finding,
  mapLegacyIssuesToE4Findings,
  mapMifScopedStatusToE4,
  mapOperationalStateToE4FeedProcess,
  mapPhase2QualityStatusToE4,
  mapPhase2ReportToE4Findings,
  mapQuoteDataQualityStatusToE4,
  resolveE4ReasonCode,
  rollupMappedFindings,
  validateE4QualityResult,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";

describe("Engine 4 Phase 4B.2 — reason registry integrity", () => {
  it("has unique codes and unique legacy aliases", () => {
    const integrity = assertE4ReasonRegistryIntegrity();
    expect(integrity.ok).toBe(true);
    expect(integrity.duplicateCodes).toEqual([]);
    expect(integrity.duplicateLegacyAliases).toEqual([]);
    expect(integrity.count).toBe(E4_REASON_CODE_DEFINITIONS.length);
    expect(integrity.count).toBeGreaterThan(20);
  });

  it("registers every definition with required metadata", () => {
    for (const d of listE4ReasonCodes()) {
      expect(d.code.startsWith("E4_")).toBe(true);
      expect(d.description.length).toBeGreaterThan(0);
      expect(["info", "warning", "degraded", "blocking"]).toContain(d.severity);
      expect(E4_QUALITY_STATUSES).toContain(d.statusContribution);
      expect(typeof d.blockingDefault).toBe("boolean");
      expect(d.operationalMeaning.length).toBeGreaterThan(0);
      expect(getE4ReasonCode(d.code)?.code).toBe(d.code);
    }
  });

  it("keeps HIGH_GAP_RATIO as warning / non-blocking / DEGRADED contribution", () => {
    const d = getE4ReasonCode("E4_HIGH_GAP_RATIO");
    expect(d).not.toBeNull();
    expect(d!.severity).toBe("warning");
    expect(d!.blockingDefault).toBe(false);
    expect(d!.statusContribution).toBe("DEGRADED");
    expect(d!.legacyAliases).toContain("HIGH_GAP_RATIO");
  });
});

describe("Engine 4 Phase 4B.2 — legacy code resolution", () => {
  it("maps known Phase 2 / Engine codes to canonical definitions", () => {
    expect(resolveE4ReasonCode("STALE_QUOTE").definition.code).toBe("E4_STALE_QUOTE");
    expect(resolveE4ReasonCode("INVALID_OHLC").definition.code).toBe("E4_INVALID_OHLC");
    expect(resolveE4ReasonCode("MISSING_TIMEFRAME").definition.code).toBe("E4_MISSING_TIMEFRAME");
    expect(resolveE4ReasonCode("HIGH_GAP_RATIO").definition.code).toBe("E4_HIGH_GAP_RATIO");
    expect(resolveE4ReasonCode("DUPLICATE_CANDLE").definition.code).toBe("E4_DUPLICATE_CANDLE");
    expect(resolveE4ReasonCode("FEED_UNAVAILABLE").definition.code).toBe("E4_FEED_UNAVAILABLE");
    expect(resolveE4ReasonCode("GENUINE_OHLC_MISMATCH").definition.code).toBe("E4_C7_MISMATCH");
  });

  it("handles unknown legacy codes transparently", () => {
    const r = resolveE4ReasonCode("TOTALLY_UNKNOWN_CODE_XYZ");
    expect(r.unknown).toBe(true);
    expect(r.definition.code).toBe("E4_UNKNOWN_LEGACY");
    expect(r.matchedLegacy).toBe("TOTALLY_UNKNOWN_CODE_XYZ");
    const f = mapLegacyIssueToE4Finding({ code: "TOTALLY_UNKNOWN_CODE_XYZ", message: "x" });
    expect(f.code).toBe("E4_UNKNOWN_LEGACY");
    expect(f.evidenceRefs.legacyCode).toBe("TOTALLY_UNKNOWN_CODE_XYZ");
    expect(f.evidenceRefs.unknownLegacy).toBe(true);
  });

  it("maps empty/missing code to unknown without inventing evidence beyond empty", () => {
    const f = mapLegacyIssueToE4Finding({ code: "", message: "" });
    expect(f.code).toBe("E4_UNKNOWN_LEGACY");
  });
});

describe("Engine 4 Phase 4B.2 — status mappers", () => {
  it("maps Phase 2 statuses", () => {
    expect(mapPhase2QualityStatusToE4("VALID")).toBe("VALID");
    expect(mapPhase2QualityStatusToE4("DEGRADED")).toBe("DEGRADED");
    expect(mapPhase2QualityStatusToE4("STALE")).toBe("STALE");
    expect(mapPhase2QualityStatusToE4("INCOMPLETE")).toBe("INCOMPLETE");
    expect(mapPhase2QualityStatusToE4("INVALID")).toBe("INVALID");
    expect(mapPhase2QualityStatusToE4("weird")).toBe("DEGRADED");
    expect(mapPhase2QualityStatusToE4(null)).toBe("DEGRADED");
  });

  it("maps quote dataQualityStatus OK→VALID", () => {
    expect(mapQuoteDataQualityStatusToE4("OK")).toBe("VALID");
    expect(mapQuoteDataQualityStatusToE4("UNAVAILABLE")).toBe("UNAVAILABLE");
    expect(mapQuoteDataQualityStatusToE4("INVALID")).toBe("INVALID");
  });

  it("does not equate MIF WARNING with DEGRADED or BLOCKED with INVALID", () => {
    expect(mapMifScopedStatusToE4("WARNING")).toBe("VALID");
    expect(mapMifScopedStatusToE4("BLOCKED")).toBe("UNAVAILABLE");
    expect(mapMifScopedStatusToE4("BLOCKED")).not.toBe("INVALID");
    expect(mapMifScopedStatusToE4("DEGRADED")).toBe("DEGRADED");
  });
});

describe("Engine 4 Phase 4B.2 — operational vs quality separation", () => {
  it("maps operational states without collapsing into quality statuses", () => {
    expect(mapOperationalStateToE4FeedProcess("LIVE")).toBe("LIVE");
    expect(mapOperationalStateToE4FeedProcess("DISCONNECTED")).toBe("DISCONNECTED");
    expect(mapOperationalStateToE4FeedProcess("MARKET_OPEN")).toBe("MARKET_OPEN");
    expect(mapOperationalStateToE4FeedProcess("OPEN")).toBe("MARKET_OPEN");
    expect(mapOperationalStateToE4FeedProcess("MARKET_CLOSED")).toBe("MARKET_CLOSED");
    expect(mapOperationalStateToE4FeedProcess("TRADING_BREAK")).toBe("TRADING_BREAK");
    expect(mapOperationalStateToE4FeedProcess("MARKET_HOLIDAY")).toBe("MARKET_HOLIDAY");
    expect(mapOperationalStateToE4FeedProcess("FEED_UNAVAILABLE")).toBe("FEED_UNAVAILABLE");
    expect(mapOperationalStateToE4FeedProcess("MT5_DISCONNECTED")).toBe("MT5_DISCONNECTED");
    expect(mapOperationalStateToE4FeedProcess("SESSION_UNKNOWN")).toBe("SESSION_UNKNOWN");

    for (const s of ["LIVE", "MARKET_CLOSED", "FEED_UNAVAILABLE", "MT5_DISCONNECTED"]) {
      expect(isE4CanonicalQualityStatus(s)).toBe(false);
    }
    for (const q of E4_QUALITY_STATUSES) {
      expect(E4_FEED_PROCESS_STATES.includes(q as never)).toBe(false);
    }
  });

  it("does not treat MARKET_CLOSED alone as UNAVAILABLE/INVALID quality", () => {
    const f = mapLegacyIssueToE4Finding({ code: "MARKET_CLOSED_QUOTE", severity: "warning" });
    expect(f.code).toBe("E4_MARKET_CLOSED_QUOTE");
    expect(f.statusContribution).toBe("VALID");
    expect(f.blockingDefault).toBe(false);
  });
});

describe("Engine 4 Phase 4B.2 — empty feed UNAVAILABLE", () => {
  it("classifies process UP + empty observation as UNAVAILABLE not INVALID", () => {
    const r = classifyEmptyFeedQuality({
      mt5ProcessUp: true,
      usableObservation: false,
      marketSessionState: "MARKET_OPEN",
    });
    expect(r.qualityStatus).toBe("UNAVAILABLE");
    expect(r.qualityStatus).not.toBe("INVALID");
    expect(r.finding?.code).toBe("E4_FEED_UNAVAILABLE");
    expect(r.feedProcessStates).toContain("MT5_PROCESS_UP");
    expect(r.feedProcessStates).toContain("FEED_UNAVAILABLE");
    expect(r.feedProcessStates).toContain("MARKET_OPEN");
  });

  it("preserves disconnected process separately", () => {
    const r = classifyEmptyFeedQuality({
      mt5ProcessUp: false,
      usableObservation: false,
    });
    expect(r.qualityStatus).toBe("UNAVAILABLE");
    expect(r.finding?.code).toBe("E4_MT5_DISCONNECTED");
    expect(r.feedProcessStates).toContain("MT5_PROCESS_DOWN");
  });
});

describe("Engine 4 Phase 4B.2 — HIGH_GAP_RATIO warning-only", () => {
  it("never becomes blocking even if legacy severity is error", () => {
    const f = mapLegacyIssueToE4Finding({
      code: "HIGH_GAP_RATIO",
      severity: "error",
      message: "approx missing bar ratio 0.20",
    });
    expect(f.code).toBe("E4_HIGH_GAP_RATIO");
    expect(f.severity).toBe("warning");
    expect(f.blockingDefault).toBe(false);
    expect(f.statusContribution).toBe("DEGRADED");
    const status = rollupMappedFindings([f]);
    expect(status).toBe("DEGRADED");
    expect(status).not.toBe("INVALID");
  });

  it("does not dominate INVALID findings in mixed rollup", () => {
    const findings = mapLegacyIssuesToE4Findings([
      { code: "HIGH_GAP_RATIO", severity: "warning" },
      { code: "INVALID_OHLC", severity: "error" },
    ]);
    expect(rollupMappedFindings(findings)).toBe("INVALID");
  });
});

describe("Engine 4 Phase 4B.2 — rollup precedence", () => {
  it("preserves INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED > VALID", () => {
    const findings = mapLegacyIssuesToE4Findings([
      { code: "HIGH_GAP_RATIO" },
      { code: "STALE_QUOTE", severity: "error" },
      { code: "FEED_UNAVAILABLE", severity: "error" },
      { code: "INVALID_OHLC", severity: "error" },
      { code: "MISSING_TIMEFRAME", severity: "error" },
    ]);
    expect(deriveQualityStatusFromFindings(findings)).toBe("INVALID");
    expect(
      rollupMappedFindings(
        mapLegacyIssuesToE4Findings([
          { code: "STALE_QUOTE", severity: "error" },
          { code: "FEED_UNAVAILABLE", severity: "error" },
        ]),
      ),
    ).toBe("UNAVAILABLE");
  });
});

describe("Engine 4 Phase 4B.2 — Phase 2 report mapping compatibility", () => {
  it("maps errors/warnings without reading approvedForAiReasoning", () => {
    const mapped = mapPhase2ReportToE4Findings({
      status: "STALE",
      errors: [{ code: "STALE_QUOTE", severity: "error", message: "tick age 200s" }],
      warnings: [{ code: "HIGH_GAP_RATIO", severity: "warning" }],
    });
    expect(mapped.phase2StatusMapped).toBe("STALE");
    expect(mapped.derivedStatus).toBe("STALE");
    expect(mapped.findings.some((f) => f.code === "E4_STALE_QUOTE")).toBe(true);
    expect(mapped.findings.some((f) => f.code === "E4_HIGH_GAP_RATIO")).toBe(true);

    // Attach into 4B.1 contract
    const q = createE4QualityResult({
      dataKind: "analysis_context",
      symbol: "XAUUSD",
      sourceId: "phase2-shadow",
      evaluatedAtMs: 1_700_000_100_000,
      findings: mapped.findings,
      freshness: {
        snapshotAgeSec: 1,
        tickAgeSec: 200,
        receiptAgeSec: 1,
        tipAgeSec: null,
        quoteFreshnessStatus: "STALE_TICK",
        marketSessionState: "OPEN",
        feedAvailability: "AVAILABLE",
        feedProcessStates: ["LIVE", "MARKET_OPEN"],
      },
      completeness: null,
      integrity: {
        ohlcValid: true,
        duplicatesDetected: false,
        conflictingRevision: false,
        utcProvenanceTrusted: true,
        sourceIdPreserved: true,
        c7Verdict: null,
      },
      lineage: {
        providerId: "HFM_MT5",
        sourceId: "phase2-shadow",
        snapshotHash: "h".padEnd(64, "0"),
      },
    });
    expect(q.qualityStatus).toBe("STALE");
    expect(validateE4QualityResult(q).ok).toBe(true);
    expect(q.placesOrders).toBe(false);
  });

  it("is deterministic for identical legacy inputs", () => {
    const a = mapLegacyIssueToE4Finding({ code: "STALE_QUOTE", severity: "error", message: "x" });
    const b = mapLegacyIssueToE4Finding({ code: "STALE_QUOTE", severity: "error", message: "x" });
    expect(a).toEqual(b);
  });
});

describe("Engine 4 Phase 4B.2 — C7 recovery mapping only", () => {
  it("maps mismatch verdicts without scheduling anything", () => {
    expect(mapC7VerdictToE4Finding("EXACT_MATCH")).toBeNull();
    expect(mapC7VerdictToE4Finding("GENUINE_OHLC_MISMATCH")?.code).toBe("E4_C7_MISMATCH");
    expect(mapC7VerdictToE4Finding("GENUINE_OHLC_MISMATCH")?.statusContribution).toBe("DEGRADED");
  });
});

describe("Engine 4 Phase 4B.2 — malformed legacy fields", () => {
  it("tolerates missing severity/message", () => {
    const f = mapLegacyIssueToE4Finding({ code: "INVALID_BID" });
    expect(f.code).toBe("E4_INVALID_BID_ASK");
    expect(f.statusContribution).toBe("INVALID");
    expect(f.message.length).toBeGreaterThan(0);
  });
});
