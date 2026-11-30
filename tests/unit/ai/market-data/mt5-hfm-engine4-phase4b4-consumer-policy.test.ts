/**
 * Engine 4 — Phase 4B.4 consumer policy evaluation tests.
 */
import { describe, expect, it } from "vitest";
import {
  E4_CONSUMER_IDS,
  E4_POLICY_CONTRACT_ID,
  E4_POLICY_VERSION,
  E4_QUALITY_STATUSES,
  E4_SAFETY,
  createE4QualityResult,
  evaluateE4AllConsumerPolicies,
  evaluateE4ConsumerPolicy,
  mapLegacyIssueToE4Finding,
  type E4ConsumerId,
  type E4QualityFinding,
  type E4QualityResult,
  type E4QualityStatus,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";

function freshness() {
  return {
    snapshotAgeSec: 1,
    tickAgeSec: 1,
    receiptAgeSec: 1,
    tipAgeSec: null,
    quoteFreshnessStatus: "FRESH_TICK",
    marketSessionState: "OPEN",
    feedAvailability: "AVAILABLE" as const,
    feedProcessStates: ["LIVE" as const, "MARKET_OPEN" as const],
  };
}

function integrity() {
  return {
    ohlcValid: true as boolean | null,
    duplicatesDetected: false,
    conflictingRevision: false,
    utcProvenanceTrusted: true as boolean | null,
    sourceIdPreserved: true,
    c7Verdict: null as string | null,
  };
}

function findingsForStatus(status: E4QualityStatus): E4QualityFinding[] {
  if (status === "VALID") return [];
  const codeByStatus: Record<Exclude<E4QualityStatus, "VALID">, string> = {
    DEGRADED: "HIGH_GAP_RATIO",
    STALE: "STALE_QUOTE",
    INCOMPLETE: "MISSING_TIMEFRAME",
    INVALID: "INVALID_OHLC",
    UNAVAILABLE: "FEED_UNAVAILABLE",
  };
  return [
    mapLegacyIssueToE4Finding({
      code: codeByStatus[status],
      severity: status === "DEGRADED" ? "warning" : "blocking",
      message: `${status} fixture`,
    }),
  ];
}

function quality(status: E4QualityStatus, over: Partial<Parameters<typeof createE4QualityResult>[0]> = {}): E4QualityResult {
  return createE4QualityResult({
    dataKind: "mtf_snapshot",
    symbol: "XAUUSD",
    timeframe: null,
    sourceId: "policy-src",
    evaluatedAtMs: 1_700_000_300_000,
    findings: findingsForStatus(status),
    freshness: freshness(),
    integrity: integrity(),
    lineage: {
      providerId: "HFM_MT5",
      sourceId: "policy-src",
      quoteVersionId: "qv-policy",
      snapshotHash: "snap".padEnd(64, "c"),
    },
    ...over,
  });
}

const PHASE2_OK = {
  approvedForAiReasoning: true,
  approvedForAiReason: "phase2 VALID",
  phase2Status: "VALID",
};

const PHASE2_DENY = {
  approvedForAiReasoning: false,
  approvedForAiReason: "phase2 not approved",
  phase2Status: "DEGRADED",
};

const EXPECTED: Record<
  E4ConsumerId,
  Record<E4QualityStatus, string>
> = {
  openai: {
    VALID: "NORMAL",
    DEGRADED: "BLOCKED",
    STALE: "BLOCKED",
    INCOMPLETE: "BLOCKED",
    INVALID: "BLOCKED",
    UNAVAILABLE: "BLOCKED",
  },
  charts_intelligence: {
    VALID: "NORMAL",
    DEGRADED: "RESTRICTED",
    STALE: "DISPLAY_ONLY",
    INCOMPLETE: "BLOCKED",
    INVALID: "BLOCKED",
    UNAVAILABLE: "BLOCKED",
  },
  mif_orchestration: {
    VALID: "NORMAL",
    DEGRADED: "RESTRICTED",
    STALE: "DISPLAY_ONLY",
    INCOMPLETE: "BLOCKED",
    INVALID: "BLOCKED",
    UNAVAILABLE: "BLOCKED",
  },
  scenarios: {
    VALID: "NORMAL",
    DEGRADED: "RESTRICTED",
    STALE: "DISPLAY_ONLY",
    INCOMPLETE: "BLOCKED",
    INVALID: "BLOCKED",
    UNAVAILABLE: "BLOCKED",
  },
  od_persistence: {
    VALID: "NORMAL",
    DEGRADED: "BLOCKED",
    STALE: "BLOCKED",
    INCOMPLETE: "BLOCKED",
    INVALID: "BLOCKED",
    UNAVAILABLE: "BLOCKED",
  },
  market_watch: {
    VALID: "NORMAL",
    DEGRADED: "NORMAL",
    STALE: "NORMAL",
    INCOMPLETE: "NORMAL",
    INVALID: "NORMAL",
    UNAVAILABLE: "NORMAL",
  },
  historical_charts: {
    VALID: "NORMAL",
    DEGRADED: "RESTRICTED",
    STALE: "DISPLAY_ONLY",
    INCOMPLETE: "RESTRICTED",
    INVALID: "RESTRICTED",
    UNAVAILABLE: "BLOCKED",
  },
};

describe("Engine 4 Phase 4B.4 — consumer × status matrix", () => {
  for (const consumer of E4_CONSUMER_IDS) {
    for (const status of E4_QUALITY_STATUSES) {
      it(`${consumer} × ${status} → ${EXPECTED[consumer][status]}`, () => {
        const out = evaluateE4ConsumerPolicy({
          quality: quality(status),
          consumer,
          phase2Approval: PHASE2_OK,
          candleFormation: "closed",
        });
        expect(out.ok).toBe(true);
        if (!out.ok) return;
        expect(out.result.decision).toBe(EXPECTED[consumer][status]);
        expect(out.result.inputQualityStatus).toBe(status);
        expect(out.result.consumer).toBe(consumer);
        expect(out.result.contractId).toBe(E4_POLICY_CONTRACT_ID);
        expect(out.result.policyVersion).toBe(E4_POLICY_VERSION);
      });
    }
  }
});

describe("Engine 4 Phase 4B.4 — OpenAI Phase 2 compatibility", () => {
  it("VALID + Phase2 approved → NORMAL with openai_analysis", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "openai",
      phase2Approval: PHASE2_OK,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("NORMAL");
    expect(out.result.permittedCapabilities).toContain("openai_analysis");
    expect(out.result.provenance.phase2ApprovedForAiReasoning).toBe(true);
    expect(out.result.provenance.phase2ApprovedForAiReason).toBe("phase2 VALID");
  });

  it("VALID + Phase2 denied → BLOCKED (does not bypass Phase 2)", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "openai",
      phase2Approval: PHASE2_DENY,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("BLOCKED");
    expect(out.result.reasonCodes).toContain("E4_POLICY_OPENAI_PHASE2_NOT_APPROVED");
    expect(out.result.permittedCapabilities).not.toContain("openai_analysis");
  });

  it("fails closed when Phase2 approval omitted for openai", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "openai",
    });
    expect(out.ok).toBe(false);
  });
});

describe("Engine 4 Phase 4B.4 — Charts Intelligence restrictions", () => {
  it("STALE is DISPLAY_ONLY without new orchestration/analysis/scenarios/OD", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("STALE"),
      consumer: "charts_intelligence",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("DISPLAY_ONLY");
    expect(out.result.displayAction).toBe("DISPLAY_WITH_STALE_WARNING");
    expect(out.result.permittedCapabilities).toEqual(["charts_intelligence_display_existing"]);
    expect(out.result.deniedCapabilities).toContain("new_orchestration");
    expect(out.result.deniedCapabilities).toContain("new_confirmed_analysis");
    expect(out.result.deniedCapabilities).toContain("new_scenario_generation");
    expect(out.result.deniedCapabilities).toContain("new_order_decision");
  });

  it("DEGRADED is RESTRICTED diagnostic-only", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("DEGRADED"),
      consumer: "charts_intelligence",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("RESTRICTED");
    expect(out.result.permittedCapabilities).toContain("charts_intelligence_diagnostic");
    expect(out.result.deniedCapabilities).toContain("charts_intelligence_normal");
    expect(out.result.deniedCapabilities).toContain("new_order_decision");
    expect(out.result.restrictions).toContain("diagnostic_only");
  });
});

describe("Engine 4 Phase 4B.4 — MIF / scenarios / OD", () => {
  it("MIF preserves adapter/library restrictions", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "mif_orchestration",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("NORMAL");
    expect(out.result.restrictions).toContain("no_competing_mif_ai_approval_gate");
    expect(out.result.restrictions).toContain("preserve_original_mif_findings");
  });

  it("STALE scenarios are display-only existing; no new generation", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("STALE"),
      consumer: "scenarios",
      candleFormation: "closed",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("DISPLAY_ONLY");
    expect(out.result.restrictions).toContain("no_new_scenario_generation");
    expect(out.result.permittedCapabilities).toEqual(["scenario_display_existing"]);
  });

  it("forming candle restricts scenarios even when VALID", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "scenarios",
      candleFormation: "forming",
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.decision).toBe("RESTRICTED");
    expect(out.result.restrictions).toContain("forming_candle_not_closed_confirmation");
    expect(out.result.permittedCapabilities).not.toContain("scenario_normal");
  });

  it("OD candidate eligible only for VALID closed candle", () => {
    const ok = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "od_persistence",
      candleFormation: "closed",
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.result.decision).toBe("NORMAL");
    expect(ok.result.permittedCapabilities).toContain("od_analytical_candidate");
    expect(ok.result.deniedCapabilities).toContain("broker_order_submission");
    expect(ok.result.deniedCapabilities).toContain("execution_authorization");

    const forming = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "od_persistence",
      candleFormation: "forming",
    });
    expect(forming.ok).toBe(true);
    if (!forming.ok) return;
    expect(forming.result.decision).toBe("BLOCKED");

    const degraded = evaluateE4ConsumerPolicy({
      quality: quality("DEGRADED"),
      consumer: "od_persistence",
    });
    expect(degraded.ok).toBe(true);
    if (!degraded.ok) return;
    expect(degraded.result.decision).toBe("BLOCKED");
  });
});

describe("Engine 4 Phase 4B.4 — Market Watch and Historical Charts", () => {
  it("Market Watch displays all six statuses without analytical approval", () => {
    for (const status of E4_QUALITY_STATUSES) {
      const out = evaluateE4ConsumerPolicy({
        quality: quality(status),
        consumer: "market_watch",
      });
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.result.decision).toBe("NORMAL");
      expect(out.result.permittedCapabilities).toContain("market_watch_display");
      expect(out.result.restrictions).toContain("display_only_not_analytical_approval");
      expect(out.result.deniedCapabilities).toContain("openai_analysis");
    }
  });

  it("Historical charts: gap labels, invalid exclusion, unavailable report", () => {
    const incomplete = evaluateE4ConsumerPolicy({
      quality: quality("INCOMPLETE"),
      consumer: "historical_charts",
    });
    expect(incomplete.ok).toBe(true);
    if (!incomplete.ok) return;
    expect(incomplete.result.displayAction).toBe("DISPLAY_WITH_GAP_LABELS");

    const invalid = evaluateE4ConsumerPolicy({
      quality: quality("INVALID"),
      consumer: "historical_charts",
    });
    expect(invalid.ok).toBe(true);
    if (!invalid.ok) return;
    expect(invalid.result.displayAction).toBe("EXCLUDE_INVALID_BARS");
    expect(invalid.result.restrictions).toContain("preserve_exclusion_reason");

    const unavailable = evaluateE4ConsumerPolicy({
      quality: quality("UNAVAILABLE"),
      consumer: "historical_charts",
    });
    expect(unavailable.ok).toBe(true);
    if (!unavailable.ok) return;
    expect(unavailable.result.decision).toBe("BLOCKED");
    expect(unavailable.result.displayAction).toBe("REPORT_UNAVAILABLE");
    expect(unavailable.result.restrictions).toContain("no_fabricated_data");
  });
});

describe("Engine 4 Phase 4B.4 — fail-closed, determinism, immutability, safety", () => {
  it("unknown consumer fails closed", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: quality("VALID"),
      consumer: "unknown_bot",
      phase2Approval: PHASE2_OK,
    });
    expect(out.ok).toBe(false);
  });

  it("malformed quality fails closed", () => {
    const out = evaluateE4ConsumerPolicy({
      quality: { not: "a quality result" } as unknown as E4QualityResult,
      consumer: "market_watch",
    });
    expect(out.ok).toBe(false);
  });

  it("missing quality identity fails closed", () => {
    const q = quality("VALID");
    const broken = { ...q, qualityId: "", sourceId: "" };
    const out = evaluateE4ConsumerPolicy({
      quality: broken as E4QualityResult,
      consumer: "market_watch",
    });
    expect(out.ok).toBe(false);
  });

  it("is deterministic and does not mutate input quality", () => {
    const q = quality("DEGRADED");
    const before = JSON.stringify(q);
    const a = evaluateE4ConsumerPolicy({ quality: q, consumer: "charts_intelligence" });
    const b = evaluateE4ConsumerPolicy({ quality: q, consumer: "charts_intelligence" });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.result).toEqual(b.result);
    expect(JSON.stringify(q)).toBe(before);
    expect(a.result.inputQualityStatus).toBe(q.qualityStatus);
  });

  it("never grants broker execution capabilities", () => {
    const all = evaluateE4AllConsumerPolicies({
      quality: quality("VALID"),
      phase2Approval: PHASE2_OK,
      candleFormation: "closed",
    });
    expect(all.ok).toBe(true);
    for (const consumer of E4_CONSUMER_IDS) {
      const r = all.results[consumer];
      expect(r).toBeTruthy();
      expect(r!.placesOrders).toBe(false);
      expect(r!.acceptsForExecution).toBe(false);
      expect(r!.analyticalConfidenceIsNotWinProbability).toBe(true);
      expect(r!.deniedCapabilities).toContain("broker_order_submission");
      expect(r!.deniedCapabilities).toContain("execution_authorization");
      expect(r!.permittedCapabilities).not.toContain("broker_order_submission");
      expect(r!.permittedCapabilities).not.toContain("execution_authorization");
    }
    expect(E4_SAFETY.placesOrders).toBe(false);
    expect(E4_SAFETY.acceptsForExecution).toBe(false);
  });

  it("includes policy version and provenance", () => {
    const q = quality("VALID");
    const out = evaluateE4ConsumerPolicy({
      quality: q,
      consumer: "market_watch",
      evaluatedAtMs: 1_700_000_301_000,
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.policyVersion).toBe(E4_POLICY_VERSION);
    expect(out.result.provenance.qualityId).toBe(q.qualityId);
    expect(out.result.provenance.sourceId).toBe("policy-src");
    expect(out.result.provenance.quoteVersionId).toBe("qv-policy");
    expect(out.result.evaluatedAtMs).toBe(1_700_000_301_000);
  });
});
