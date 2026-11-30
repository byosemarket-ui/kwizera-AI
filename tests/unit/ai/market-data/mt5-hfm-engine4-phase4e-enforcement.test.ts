/**
 * Engine 4E — policy enforcement, multi-TF rollup, wire, feature flag, consumer gates.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  E4_POLICY_ENFORCEMENT_ENV_KEY,
  E4_QUALITY_STATUSES,
  E4_SAFETY,
  attachE4AnalysisQualityRest,
  attachE4MifQualityRest,
  createE4QualityResult,
  evaluateE4ConsumerPolicy,
  getE4PolicyEnforcementMode,
  isE4PolicyEnforcementEnabled,
  mapLegacyIssueToE4Finding,
  mergeE4QualityAttachment,
  pickMoreRestrictiveDecision,
  requireE4Capability,
  resolveE4AndMifNativeDecision,
  rollupRequiredTimeframeQuality,
  toE4PolicyWire,
  type E4QualityFinding,
  type E4QualityResult,
  type E4QualityStatus,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";
import { gateChartsIntelligenceOrchestration } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/gate.js";
import type { HfmAnalysisMultiTfSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/types.js";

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
    mapLegacyIssueToE4Finding(
      {
        code: codeByStatus[status],
        severity: status === "DEGRADED" ? "warning" : "blocking",
        message: `${status} fixture`,
      },
      { forceStatusContribution: status },
    ),
  ];
}

function quality(
  status: E4QualityStatus,
  over: Partial<Parameters<typeof createE4QualityResult>[0]> = {},
): E4QualityResult {
  return createE4QualityResult({
    dataKind: "mtf_snapshot",
    symbol: "XAUUSD",
    timeframe: "H1",
    sourceId: "e4e-test-src",
    evaluatedAtMs: 1_700_000_400_000,
    findings: findingsForStatus(status),
    freshness: freshness(),
    integrity: integrity(),
    lineage: {
      providerId: "HFM_MT5",
      sourceId: "e4e-test-src",
      quoteVersionId: "qv-e4e",
      snapshotHash: "snap".padEnd(64, "e"),
    },
    ...over,
  });
}

afterEach(() => {
  delete process.env[E4_POLICY_ENFORCEMENT_ENV_KEY];
});

describe("Engine 4E feature flag", () => {
  it("defaults OFF (disabled)", () => {
    delete process.env[E4_POLICY_ENFORCEMENT_ENV_KEY];
    expect(getE4PolicyEnforcementMode()).toBe("ENFORCEMENT_DISABLED");
    expect(isE4PolicyEnforcementEnabled()).toBe(false);
  });

  it("enables on explicit true/1/on/enforce", () => {
    for (const v of ["1", "true", "on", "enabled", "enforce"]) {
      expect(getE4PolicyEnforcementMode({ [E4_POLICY_ENFORCEMENT_ENV_KEY]: v })).toBe(
        "ENFORCEMENT_ENABLED",
      );
    }
  });

  it("errors on unrecognized values (fail-closed mode)", () => {
    expect(getE4PolicyEnforcementMode({ [E4_POLICY_ENFORCEMENT_ENV_KEY]: "maybe" })).toBe(
      "ENFORCEMENT_ERROR",
    );
  });

  it("wire flag remains independent env key", () => {
    expect(E4_POLICY_ENFORCEMENT_ENV_KEY).toBe("KWIZERA_E4_POLICY_ENFORCEMENT");
    expect(E4_POLICY_ENFORCEMENT_ENV_KEY).not.toBe("KWIZERA_E4_QUALITY_WIRE_ENABLED");
  });
});

describe("Engine 4E requireE4Capability — policy matrix", () => {
  const cases: Array<{
    status: E4QualityStatus;
    decision: string;
    cap: string;
    allowedWhenOn: boolean;
  }> = [
    { status: "VALID", decision: "NORMAL", cap: "new_orchestration", allowedWhenOn: true },
    { status: "DEGRADED", decision: "RESTRICTED", cap: "new_orchestration", allowedWhenOn: false },
    {
      status: "STALE",
      decision: "DISPLAY_ONLY",
      cap: "charts_intelligence_display_existing",
      allowedWhenOn: true,
    },
    { status: "STALE", decision: "DISPLAY_ONLY", cap: "new_orchestration", allowedWhenOn: false },
    { status: "INCOMPLETE", decision: "BLOCKED", cap: "new_orchestration", allowedWhenOn: false },
    { status: "INVALID", decision: "BLOCKED", cap: "new_orchestration", allowedWhenOn: false },
    { status: "UNAVAILABLE", decision: "BLOCKED", cap: "new_orchestration", allowedWhenOn: false },
  ];

  for (const c of cases) {
    it(`CI ${c.status} → ${c.decision}; ${c.cap} allowed=${c.allowedWhenOn} when ON`, () => {
      const q = quality(c.status);
      const policy = evaluateE4ConsumerPolicy({ quality: q, consumer: "charts_intelligence" });
      expect(policy.ok).toBe(true);
      if (policy.ok) expect(policy.result.decision).toBe(c.decision);

      const on = requireE4Capability({
        quality: q,
        consumer: "charts_intelligence",
        capability: c.cap,
        expectedSymbol: "XAUUSD",
        expectedSourceId: "e4e-test-src",
        env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
      });
      expect(on.decision).toBe(c.decision);
      expect(on.allowed).toBe(c.allowedWhenOn);
      expect(on.enforcementActive).toBe(true);
      expect(on.wire.enforcementActive).toBe(true);
      expect(on.placesOrders).toBe(false);
      expect(on.acceptsForExecution).toBe(false);
      expect(on.analyticalConfidenceIsNotWinProbability).toBe(true);
    });
  }

  it("OFF preserves legacy allow even when policy would block", () => {
    const q = quality("INVALID");
    const off = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" },
    });
    expect(off.allowed).toBe(true);
    expect(off.decision).toBe("BLOCKED");
    expect(off.enforcementActive).toBe(false);
    expect(off.wire.enforcementMode).toBe("ENFORCEMENT_DISABLED");
  });

  it("missing quality fails closed when ON; allowed when OFF", () => {
    const on = requireE4Capability({
      quality: null,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.allowed).toBe(false);
    expect(on.reasonCodes).toContain("E4_QUALITY_MISSING");

    const off = requireE4Capability({
      quality: null,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" },
    });
    expect(off.allowed).toBe(true);
    expect(off.enforcementActive).toBe(false);
  });

  it("identity mismatch fails closed when ON", () => {
    const q = quality("VALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "EURUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.allowed).toBe(false);
    expect(on.reasonCodes).toContain("E4_QUALITY_IDENTITY_MISMATCH");
  });

  it("ENFORCEMENT_ERROR never permits new work", () => {
    const q = quality("VALID");
    const err = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "garbage" },
    });
    expect(err.allowed).toBe(false);
    expect(err.enforcementMode).toBe("ENFORCEMENT_ERROR");
    expect(err.enforcementActive).toBe(false);
  });

  it("stale reuse age fails closed when ON", () => {
    const q = quality("VALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      maxQualityAgeMs: 1000,
      nowMs: q.evaluatedAtMs + 60_000,
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.allowed).toBe(false);
    expect(on.reasonCodes.some((r) => r.includes("STALE") || r.includes("REUSE"))).toBe(true);
  });
});

describe("Engine 4E MIF policy + conflict", () => {
  for (const status of E4_QUALITY_STATUSES) {
    it(`MIF policy evaluates ${status}`, () => {
      const q = quality(status);
      const policy = evaluateE4ConsumerPolicy({ quality: q, consumer: "mif_orchestration" });
      expect(policy.ok).toBe(true);
    });
  }

  it("MIF DEGRADED denies mif_normal when ON", () => {
    const q = quality("DEGRADED");
    const on = requireE4Capability({
      quality: q,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.decision).toBe("RESTRICTED");
    expect(on.allowed).toBe(false);
  });

  it("MIF STALE is DISPLAY_ONLY", () => {
    const q = quality("STALE");
    const on = requireE4Capability({
      quality: q,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.decision).toBe("DISPLAY_ONLY");
    expect(on.allowed).toBe(false);
  });

  it("MIF BLOCKED under INVALID", () => {
    const q = quality("INVALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.decision).toBe("BLOCKED");
    expect(on.allowed).toBe(false);
  });

  it("more-restrictive MIF-native vs E4 conflict", () => {
    expect(pickMoreRestrictiveDecision("NORMAL", "RESTRICTED")).toBe("RESTRICTED");
    expect(pickMoreRestrictiveDecision("DISPLAY_ONLY", "BLOCKED")).toBe("BLOCKED");
    const resolved = resolveE4AndMifNativeDecision({
      e4Decision: "NORMAL",
      mifNativeStatus: "BLOCKED",
    });
    expect(resolved.decision).toBe("BLOCKED");
    expect(resolved.conflictApplied).toBe(true);

    const q = quality("VALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "mif_orchestration",
      capability: "mif_normal",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      mifNativeStatus: "STALE",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.decision).toBe("DISPLAY_ONLY");
    expect(on.mifConflictApplied).toBe(true);
    expect(on.allowed).toBe(false);
  });
});

describe("Engine 4E forming candle + multi-TF", () => {
  it("forming candle denies new_confirmed_analysis when ON", () => {
    const q = quality("VALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_confirmed_analysis",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      candleFormation: "forming",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.allowed).toBe(false);
    expect(on.reasonCodes).toContain("E4_FORMING_CANDLE_NOT_CLOSED_CONFIRMATION");
  });

  it("unknown formation fails closed for confirmed claims when ON", () => {
    const q = quality("VALID");
    const on = requireE4Capability({
      quality: q,
      consumer: "scenarios",
      capability: "new_scenario_generation",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      candleFormation: "unknown",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" },
    });
    expect(on.allowed).toBe(false);
    expect(on.reasonCodes).toContain("E4_CANDLE_FORMATION_UNKNOWN");
  });

  it("multi-TF worst-status rollup over required only", () => {
    const rolled = rollupRequiredTimeframeQuality({
      timeframes: [
        { timeframe: "H1", qualityStatus: "VALID", required: true },
        { timeframe: "M15", qualityStatus: "STALE", required: true },
        { timeframe: "H4", qualityStatus: "INVALID", required: false },
      ],
      requiredTimeframes: ["H1", "M15"],
      primaryTimeframe: "H1",
    });
    expect(rolled.ok).toBe(true);
    if (rolled.ok) {
      expect(rolled.rolledStatus).toBe("STALE");
      expect(rolled.optionalTimeframes).toContain("H4");
      expect(rolled.primaryTimeframe).toBe("H1");
    }
  });

  it("missing required TF → UNAVAILABLE", () => {
    const rolled = rollupRequiredTimeframeQuality({
      timeframes: [{ timeframe: "H1", qualityStatus: "VALID" }],
      requiredTimeframes: ["H1", "M5"],
    });
    expect(rolled.ok).toBe(true);
    if (rolled.ok) expect(rolled.rolledStatus).toBe("UNAVAILABLE");
  });
});

describe("Engine 4E shadow compare + wire", () => {
  it("shadow compare MATCH/DIFFERENT/NOT_COMPARABLE", () => {
    const q = quality("VALID");
    const match = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      shadowPolicyDecision: "NORMAL",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" },
    });
    expect(match.shadowCompare).toBe("MATCH");

    const diff = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      shadowPolicyDecision: "BLOCKED",
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" },
    });
    expect(diff.shadowCompare).toBe("DIFFERENT");

    const nc = requireE4Capability({
      quality: q,
      consumer: "charts_intelligence",
      capability: "new_orchestration",
      expectedSymbol: "XAUUSD",
      expectedSourceId: "e4e-test-src",
      shadowPolicyDecision: null,
      env: { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "0" },
    });
    expect(nc.shadowCompare).toBe("NOT_COMPARABLE");
  });

  it("e4Policy wire fields + disabled never claims active enforcement", () => {
    const q = quality("DEGRADED");
    const wire = toE4PolicyWire({
      policy: null,
      decision: "RESTRICTED",
      qualityStatus: "DEGRADED",
      qualityId: q.qualityId,
      reasonCodes: ["E4_POLICY_CI_RESTRICTED_DEGRADED"],
      userExplanation: "test",
      consumer: "charts_intelligence",
      enforcementMode: "ENFORCEMENT_DISABLED",
      enforcementActive: false,
    });
    expect(wire.decision).toBe("RESTRICTED");
    expect(wire.enforcementActive).toBe(false);
    expect(wire.placesOrders).toBe(false);
    expect(wire.acceptsForExecution).toBe(false);
    expect(wire.analyticalConfidenceIsNotWinProbability).toBe(true);
  });

  it("REST analysis attachment includes e4Quality + e4Policy", () => {
    const att = attachE4AnalysisQualityRest({
      symbol: "XAUUSD",
      sourceId: "hfm-analysis:test",
      timeframe: "H1",
      status: "VALID",
      approvedForAiReasoning: true,
      snapshotHash: "snap".padEnd(64, "a"),
      snapshotId: "snap-1",
    });
    expect(att).not.toBeNull();
    expect(att!.e4Quality).not.toBeNull();
    expect(att!.e4Policy).toBeTruthy();
    expect(att!.e4Policy!.enforcementActive).toBe(false);
    expect(att!.e4Policy!.decision).toBe("NORMAL");
    const merged = mergeE4QualityAttachment({ ok: true }, att);
    expect(merged.e4Quality).toBeTruthy();
    expect(merged.e4Policy).toBeTruthy();
  });

  it("REST MIF attachment includes e4Policy; missing assessment distinguishable", () => {
    const missing = attachE4MifQualityRest({ symbol: "XAUUSD", assessment: null });
    expect(missing!.e4Quality).toBeNull();
    expect(missing!.e4QualityError?.code).toBe("E4_QUALITY_UNAVAILABLE");

    const ok = attachE4MifQualityRest({
      symbol: "XAUUSD",
      sourceId: "hfm-mif:test",
      timeframe: "H1",
      assessment: {
        status: "VALID",
        findings: [],
        assessmentId: "a1",
        inputIdentity: "id1",
        providerSymbol: "XAUUSD",
      },
    });
    expect(ok!.e4Quality).not.toBeNull();
    expect(ok!.e4Policy?.decision).toBe("NORMAL");
    expect(ok!.e4Policy?.enforcementActive).toBe(false);
  });
});

describe("Engine 4E Charts gate integration", () => {
  function mockSnapshot(status: string): HfmAnalysisMultiTfSnapshot {
    const tfs = ["H4", "H1", "M30", "M15", "M5"];
    const nowIso = new Date().toISOString();
    const candle = {
      symbol: "XAUUSD",
      provider: "HFM_MT5",
      timeframe: "H1",
      timestamp: 1_700_000_000,
      open: 1,
      high: 2,
      low: 0.5,
      close: 1.5,
      tickVolume: 1,
      realVolume: null,
      volumeType: "tick",
      isCurrent: false,
      provenance: "test",
      sourceTimestamp: 1_700_000_000,
      normalizedAt: nowIso,
    };
    const timeframes = Object.fromEntries(
      tfs.map((tf) => [
        tf,
        {
          timeframe: tf,
          symbol: "XAUUSD",
          historical: [{ ...candle, timeframe: tf }],
          current: null,
          candleCount: 1,
          oldestTimestamp: 1_700_000_000,
          newestTimestamp: 1_700_000_000,
          freshness: "fresh",
          connectionStatus: "LIVE",
          validationStatus: "ok",
          sourceProvenance: "test",
          errors: [],
        },
      ]),
    );
    return {
      snapshotId: "snap-e4e",
      snapshotHash: "hash".padEnd(64, "b"),
      hashVersion: "1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: nowIso,
      chartTimeframeAtStart: "H1",
      timeframes,
      quote: {
        symbol: "XAUUSD",
        bid: 1,
        ask: 1.1,
        spread: 0.1,
        brokerTimestamp: 1_700_000_000,
        quoteTimestampUtc: 1_700_000_000,
        receiveTimestamp: nowIso,
        freshness: "LIVE",
        acquisition: "test",
        quoteVersionId: "qv1",
      },
      dataQuality: {
        status,
        errors:
          status === "INVALID" || status === "INCOMPLETE"
            ? [{ code: "TEST", message: "fixture", severity: "error", timestamp: nowIso }]
            : [],
        warnings:
          status === "DEGRADED" || status === "STALE"
            ? [{ code: "TEST", message: "fixture", severity: "warning", timestamp: nowIso }]
            : [],
        approvedForAiReasoning: status === "VALID",
        policyNote: `fixture ${status}`,
      },
      synchronization: {
        status,
        symbol: "XAUUSD",
        timeframesPresent: tfs,
        timeframesMissing: [],
        latestQuoteTimestamp: 1_700_000_000,
        latestCandleByTf: Object.fromEntries(tfs.map((tf) => [tf, 1_700_000_000])),
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    } as unknown as HfmAnalysisMultiTfSnapshot;
  }

  it("gate blocks Charts new_orchestration under BLOCKED when ON", () => {
    process.env[E4_POLICY_ENFORCEMENT_ENV_KEY] = "1";
    const gate = gateChartsIntelligenceOrchestration({
      snapshot: mockSnapshot("INVALID"),
      requiredTimeframes: ["H4", "H1", "M30", "M15", "M5"],
      primaryTimeframe: "H1",
    });
    expect(gate.allowed).toBe(false);
    expect(gate.decision).toBe("BLOCKED");
    expect(gate.wire.enforcementActive).toBe(true);
    expect(gate.placesOrders).toBe(false);
  });

  it("gate restricts under DEGRADED when ON", () => {
    process.env[E4_POLICY_ENFORCEMENT_ENV_KEY] = "1";
    const gate = gateChartsIntelligenceOrchestration({
      snapshot: mockSnapshot("DEGRADED"),
      requiredTimeframes: ["H4", "H1", "M30", "M15", "M5"],
      primaryTimeframe: "H1",
    });
    expect(gate.allowed).toBe(false);
    expect(gate.decision).toBe("RESTRICTED");
  });

  it("gate display-only under STALE when ON", () => {
    process.env[E4_POLICY_ENFORCEMENT_ENV_KEY] = "1";
    const gate = gateChartsIntelligenceOrchestration({
      snapshot: mockSnapshot("STALE"),
      requiredTimeframes: ["H4", "H1", "M30", "M15", "M5"],
      primaryTimeframe: "H1",
    });
    expect(gate.allowed).toBe(false);
    expect(gate.decision).toBe("DISPLAY_ONLY");
  });

  it("gate allows when OFF even if INVALID", () => {
    process.env[E4_POLICY_ENFORCEMENT_ENV_KEY] = "0";
    const gate = gateChartsIntelligenceOrchestration({
      snapshot: mockSnapshot("INVALID"),
      requiredTimeframes: ["H4", "H1", "M30", "M15", "M5"],
      primaryTimeframe: "H1",
    });
    expect(gate.allowed).toBe(true);
    expect(gate.wire.enforcementActive).toBe(false);
  });
});

describe("Engine 4E safety invariants", () => {
  it("E4_SAFETY constants", () => {
    expect(E4_SAFETY.placesOrders).toBe(false);
    expect(E4_SAFETY.acceptsForExecution).toBe(false);
    expect(E4_SAFETY.analyticalConfidenceIsNotWinProbability).toBe(true);
  });
});
