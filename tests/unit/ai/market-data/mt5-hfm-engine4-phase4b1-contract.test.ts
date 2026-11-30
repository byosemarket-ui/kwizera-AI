/**
 * Engine 4 — Phase 4B.1 canonical quality contract tests.
 */
import { describe, expect, it } from "vitest";
import {
  E4_FEED_PROCESS_STATES,
  E4_QUALITY_CONTRACT_ID,
  E4_QUALITY_SCHEMA_VERSION,
  E4_QUALITY_STATUSES,
  E4_SAFETY,
  E4_STATUS_PRECEDENCE,
  checkE4QualityReusable,
  computeE4QualityId,
  createE4QualityResult,
  deriveQualityStatusFromFindings,
  deriveSeverityFromFindings,
  validateE4QualityResult,
  type E4QualityFinding,
  type E4QualityResultInput,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";

function baseFreshness() {
  return {
    snapshotAgeSec: 1,
    tickAgeSec: 1,
    receiptAgeSec: 1,
    tipAgeSec: null,
    quoteFreshnessStatus: "FRESH_TICK",
    marketSessionState: "OPEN",
    feedAvailability: "AVAILABLE" as const,
    feedProcessStates: ["LIVE" as const],
  };
}

function baseIntegrity() {
  return {
    ohlcValid: true,
    duplicatesDetected: false,
    conflictingRevision: false,
    utcProvenanceTrusted: true,
    sourceIdPreserved: true,
    c7Verdict: null,
  };
}

function baseInput(overrides: Partial<E4QualityResultInput> = {}): E4QualityResultInput {
  return {
    dataKind: "quote",
    symbol: "xauusd",
    timeframe: null,
    sourceId: "mql5_readonly_snapshot",
    evaluatedAtMs: 1_700_000_000_000,
    evaluatedAt: new Date(1_700_000_000_000).toISOString(),
    findings: [],
    freshness: baseFreshness(),
    completeness: null,
    integrity: baseIntegrity(),
    lineage: {
      providerId: "HFM_MT5",
      sourceId: "mql5_readonly_snapshot",
      quoteVersionId: "qv-1",
      snapshotId: null,
      snapshotHash: null,
    },
    recoveryState: "NONE",
    ...overrides,
  };
}

function finding(partial: Partial<E4QualityFinding> & Pick<E4QualityFinding, "code" | "statusContribution">): E4QualityFinding {
  return {
    severity: partial.severity ?? "warning",
    message: partial.message ?? partial.code,
    affectedFields: partial.affectedFields ?? [],
    evidenceRefs: partial.evidenceRefs ?? {},
    blockingDefault: partial.blockingDefault ?? false,
    ...partial,
  };
}

describe("Engine 4 Phase 4B.1 — canonical statuses", () => {
  it("exposes exactly the six canonical quality statuses", () => {
    expect([...E4_QUALITY_STATUSES]).toEqual([
      "VALID",
      "DEGRADED",
      "STALE",
      "INCOMPLETE",
      "INVALID",
      "UNAVAILABLE",
    ]);
  });

  it("keeps feed/process states orthogonal to quality statuses", () => {
    for (const s of E4_FEED_PROCESS_STATES) {
      expect((E4_QUALITY_STATUSES as readonly string[]).includes(s)).toBe(false);
    }
    expect(E4_FEED_PROCESS_STATES).toContain("MARKET_CLOSED");
    expect(E4_FEED_PROCESS_STATES).toContain("DISCONNECTED");
    expect(E4_FEED_PROCESS_STATES).toContain("LIVE");
  });

  it("encodes Phase 4A rollup precedence order", () => {
    expect([...E4_STATUS_PRECEDENCE]).toEqual([
      "INVALID",
      "UNAVAILABLE",
      "INCOMPLETE",
      "STALE",
      "DEGRADED",
      "VALID",
    ]);
  });
});

describe("Engine 4 Phase 4B.1 — derive rollup", () => {
  it("returns VALID for empty findings", () => {
    expect(deriveQualityStatusFromFindings([])).toBe("VALID");
    expect(deriveSeverityFromFindings([])).toBe("info");
  });

  it("applies INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED > VALID", () => {
    const mixed = [
      finding({ code: "A", statusContribution: "DEGRADED", severity: "degraded" }),
      finding({ code: "B", statusContribution: "STALE", severity: "blocking" }),
      finding({ code: "C", statusContribution: "UNAVAILABLE", severity: "blocking" }),
      finding({ code: "D", statusContribution: "INVALID", severity: "blocking" }),
    ];
    expect(deriveQualityStatusFromFindings(mixed)).toBe("INVALID");
    expect(
      deriveQualityStatusFromFindings([
        finding({ code: "U", statusContribution: "UNAVAILABLE", severity: "blocking" }),
        finding({ code: "S", statusContribution: "STALE", severity: "blocking" }),
      ]),
    ).toBe("UNAVAILABLE");
  });

  it("does not infer status from severity alone", () => {
    // warning severity with STALE contribution stays STALE
    expect(
      deriveQualityStatusFromFindings([
        finding({ code: "STALE_QUOTE", statusContribution: "STALE", severity: "warning" }),
      ]),
    ).toBe("STALE");
  });
});

describe("Engine 4 Phase 4B.1 — create + validate contract", () => {
  it("creates a VALID immutable result with safety invariants", () => {
    const q = createE4QualityResult(baseInput());
    expect(q.contractId).toBe(E4_QUALITY_CONTRACT_ID);
    expect(q.schemaVersion).toBe(E4_QUALITY_SCHEMA_VERSION);
    expect(q.symbol).toBe("XAUUSD");
    expect(q.qualityStatus).toBe("VALID");
    expect(q.severity).toBe("info");
    expect(q.placesOrders).toBe(false);
    expect(q.acceptsForExecution).toBe(false);
    expect(q.analyticalConfidenceIsNotWinProbability).toBe(true);
    expect(E4_SAFETY.placesOrders).toBe(false);
    expect(validateE4QualityResult(q).ok).toBe(true);
    expect(Object.isFrozen(q)).toBe(true);
    expect(Object.isFrozen(q.findings)).toBe(true);
  });

  it("derives INVALID from findings and changes qualityId when findings change", () => {
    const a = createE4QualityResult(baseInput());
    const b = createE4QualityResult(
      baseInput({
        findings: [
          finding({
            code: "E4_INVALID_OHLC",
            statusContribution: "INVALID",
            severity: "blocking",
            blockingDefault: true,
            affectedFields: ["high", "low"],
            evidenceRefs: { high: 1, low: 2 },
          }),
        ],
      }),
    );
    expect(b.qualityStatus).toBe("INVALID");
    expect(b.qualityId).not.toBe(a.qualityId);
    expect(b.qualityId.length).toBe(64);
  });

  it("is deterministic for identical inputs", () => {
    const a = createE4QualityResult(baseInput());
    const b = createE4QualityResult(baseInput());
    expect(a.qualityId).toBe(b.qualityId);
    expect(computeE4QualityId({
      schemaVersion: a.schemaVersion,
      ruleVersion: a.ruleVersion,
      dataKind: a.dataKind,
      symbol: a.symbol,
      timeframe: a.timeframe,
      sourceId: a.sourceId,
      evaluatedAtMs: a.evaluatedAtMs,
      qualityStatus: a.qualityStatus,
      severity: a.severity,
      findings: a.findings,
      lineage: a.lineage,
      recoveryState: a.recoveryState,
    })).toBe(a.qualityId);
  });

  it("rejects mutation of emitted findings array contents in frozen object", () => {
    const q = createE4QualityResult(
      baseInput({
        findings: [
          finding({ code: "E4_STALE_QUOTE", statusContribution: "STALE", severity: "blocking", blockingDefault: true }),
        ],
      }),
    );
    expect(q.qualityStatus).toBe("STALE");
    expect(() => {
      (q as { qualityStatus: string }).qualityStatus = "VALID";
    }).toThrow();
  });

  it("classifies empty-feed style finding as UNAVAILABLE (not INVALID)", () => {
    const q = createE4QualityResult(
      baseInput({
        findings: [
          finding({
            code: "E4_FEED_UNAVAILABLE",
            statusContribution: "UNAVAILABLE",
            severity: "blocking",
            blockingDefault: true,
            message: "MT5 process UP but no usable observation",
            evidenceRefs: { mt5Process: "UP", usableObservation: false },
          }),
        ],
        freshness: {
          ...baseFreshness(),
          feedAvailability: "UNAVAILABLE",
          feedProcessStates: ["MT5_PROCESS_UP", "FEED_UNAVAILABLE"],
          tickAgeSec: null,
        },
      }),
    );
    expect(q.qualityStatus).toBe("UNAVAILABLE");
    expect(q.qualityStatus).not.toBe("INVALID");
    expect(q.freshness.feedProcessStates).toContain("MT5_PROCESS_UP");
  });

  it("supports INCOMPLETE multi-finding snapshots", () => {
    const q = createE4QualityResult(
      baseInput({
        dataKind: "mtf_snapshot",
        timeframe: null,
        findings: [
          finding({
            code: "E4_MISSING_TIMEFRAME",
            statusContribution: "INCOMPLETE",
            severity: "blocking",
            blockingDefault: true,
            affectedFields: ["M15"],
            evidenceRefs: { timeframe: "M15" },
          }),
          finding({
            code: "E4_HIGH_GAP_RATIO",
            statusContribution: "DEGRADED",
            severity: "warning",
            blockingDefault: false,
            evidenceRefs: { ratio: 0.2 },
          }),
        ],
        completeness: {
          requiredTimeframesPresent: ["H1"],
          requiredTimeframesMissing: ["M15"],
          candleCountByTf: { H1: 40, M15: 0 },
          missingBarRatioByTf: { H1: 0.2 },
          partialSnapshot: false,
        },
        lineage: {
          providerId: "HFM_MT5",
          sourceId: "analysis-snapshot",
          snapshotId: "snap-1",
          snapshotHash: "abc".padEnd(64, "0"),
        },
      }),
    );
    expect(q.qualityStatus).toBe("INCOMPLETE");
    expect(q.findings).toHaveLength(2);
    expect(q.findings.some((f) => f.code === "E4_HIGH_GAP_RATIO" && f.severity === "warning")).toBe(true);
  });
});

describe("Engine 4 Phase 4B.1 — malformed contract validation", () => {
  it("rejects non-objects and missing required fields", () => {
    expect(validateE4QualityResult(null).ok).toBe(false);
    expect(validateE4QualityResult({}).ok).toBe(false);
    expect(validateE4QualityResult("x").ok).toBe(false);
  });

  it("rejects wrong contractId / schemaVersion / trading flags", () => {
    const q = createE4QualityResult(baseInput());
    const bad = {
      ...q,
      findings: [...q.findings],
      freshness: { ...q.freshness, feedProcessStates: [...q.freshness.feedProcessStates] },
      integrity: { ...q.integrity },
      lineage: {
        ...q.lineage,
        evaluatedAgainstVersions: { ...q.lineage.evaluatedAgainstVersions },
      },
      contractId: "wrong",
      placesOrders: true,
    };
    const v = validateE4QualityResult(bad);
    expect(v.ok).toBe(false);
    expect(v.issues.some((i) => i.path === "contractId")).toBe(true);
    expect(v.issues.some((i) => i.path === "placesOrders")).toBe(true);
  });

  it("rejects malformed findings", () => {
    const q = createE4QualityResult(baseInput());
    const loose = JSON.parse(JSON.stringify(q)) as Record<string, unknown>;
    loose.findings = [{ code: 1, severity: "nope" }];
    const v = validateE4QualityResult(loose);
    expect(v.ok).toBe(false);
    expect(v.issues.length).toBeGreaterThan(0);
  });
});

describe("Engine 4 Phase 4B.1 — quality reuse gate", () => {
  it("allows reuse when identity and age match", () => {
    const q = createE4QualityResult(baseInput());
    const r = checkE4QualityReusable({
      quality: q,
      nowMs: q.evaluatedAtMs + 1_000,
      maxQualityAgeMs: 60_000,
      expectedSourceId: q.sourceId,
      expectedSymbol: "XAUUSD",
      expectedQuoteVersionId: "qv-1",
    });
    expect(r.reusable).toBe(true);
    expect(r.reasons).toEqual([]);
  });

  it("rejects stale quality and mismatched quoteVersionId/snapshotHash", () => {
    const q = createE4QualityResult(
      baseInput({
        lineage: {
          providerId: "HFM_MT5",
          sourceId: "mql5_readonly_snapshot",
          quoteVersionId: "qv-1",
          snapshotHash: "hash-a",
        },
      }),
    );
    expect(
      checkE4QualityReusable({
        quality: q,
        nowMs: q.evaluatedAtMs + 120_000,
        maxQualityAgeMs: 60_000,
      }).reusable,
    ).toBe(false);

    expect(
      checkE4QualityReusable({
        quality: q,
        nowMs: q.evaluatedAtMs + 1_000,
        maxQualityAgeMs: 60_000,
        expectedQuoteVersionId: "qv-2",
      }).reasons,
    ).toContain("quoteVersionId_mismatch");

    expect(
      checkE4QualityReusable({
        quality: q,
        nowMs: q.evaluatedAtMs + 1_000,
        maxQualityAgeMs: 60_000,
        expectedSnapshotHash: "hash-b",
      }).reasons,
    ).toContain("snapshotHash_mismatch");
  });
});
