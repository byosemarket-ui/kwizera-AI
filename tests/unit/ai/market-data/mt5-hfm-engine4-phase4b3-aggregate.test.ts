/**
 * Engine 4 — Phase 4B.3 central quality aggregation tests.
 */
import { describe, expect, it } from "vitest";
import {
  aggregateE4Quality,
  checkE4QualityIdentity,
  checkE4QualityReusable,
  classifyEmptyFeedQuality,
  createE4QualityResult,
  dedupeE4Findings,
  mapLegacyIssueToE4Finding,
  mapMifAssessmentToE4Findings,
  mapMifScopedStatusToE4,
  validateE4QualityResult,
  type E4AggregateQualityInput,
  type E4QualityFinding,
} from "../../../../ai/market-data/mt5-hfm/engine4/index.js";

function freshness(over: Partial<E4AggregateQualityInput["freshness"]> = {}) {
  return {
    snapshotAgeSec: 1,
    tickAgeSec: 1,
    receiptAgeSec: 1,
    tipAgeSec: null,
    quoteFreshnessStatus: "FRESH_TICK",
    marketSessionState: "OPEN",
    feedAvailability: "AVAILABLE" as const,
    feedProcessStates: ["LIVE" as const, "MARKET_OPEN" as const],
    ...over,
  };
}

function integrity(over: Partial<E4AggregateQualityInput["integrity"]> = {}) {
  return {
    ohlcValid: true as boolean | null,
    duplicatesDetected: false,
    conflictingRevision: false,
    utcProvenanceTrusted: true as boolean | null,
    sourceIdPreserved: true,
    c7Verdict: null as string | null,
    ...over,
  };
}

function finding(
  code: string,
  statusContribution: E4QualityFinding["statusContribution"],
  extra: Partial<E4QualityFinding> = {},
): E4QualityFinding {
  return mapLegacyIssueToE4Finding({
    code,
    message: extra.message ?? code,
    severity:
      statusContribution === "INVALID" || statusContribution === "UNAVAILABLE" || statusContribution === "STALE"
        ? "blocking"
        : statusContribution === "DEGRADED"
          ? "degraded"
          : "warning",
  });
}

function baseScope(over: Partial<E4AggregateQualityInput> = {}): E4AggregateQualityInput {
  return {
    dataKind: "mtf_snapshot",
    symbol: "XAUUSD",
    timeframe: null,
    sourceId: "agg-source",
    evaluatedAtMs: 1_700_000_200_000,
    sources: [{ sourceLabel: "phase2", findings: [] }],
    freshness: freshness(),
    completeness: null,
    integrity: integrity(),
    lineage: {
      providerId: "HFM_MT5",
      sourceId: "agg-source",
      quoteVersionId: "qv-agg",
      snapshotHash: "snap".padEnd(64, "a"),
    },
    ...over,
  };
}

describe("Engine 4 Phase 4B.3 — single and multi finding aggregation", () => {
  it("aggregates a single finding", () => {
    const out = aggregateE4Quality(
      baseScope({
        sources: [{ sourceLabel: "e1", findings: [finding("STALE_QUOTE", "STALE")] }],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("STALE");
    expect(out.findingCount).toBe(1);
    expect(out.result.findings[0]?.evidenceRefs.aggregationSourceLabel).toBe("e1");
    expect(validateE4QualityResult(out.result).ok).toBe(true);
  });

  it("rolls up multiple findings with precedence INVALID > UNAVAILABLE > INCOMPLETE > STALE > DEGRADED", () => {
    const out = aggregateE4Quality(
      baseScope({
        sources: [
          {
            sourceLabel: "mixed",
            findings: [
              finding("HIGH_GAP_RATIO", "DEGRADED"),
              finding("STALE_QUOTE", "STALE"),
              finding("MISSING_TIMEFRAME", "INCOMPLETE"),
              finding("FEED_UNAVAILABLE", "UNAVAILABLE"),
              finding("INVALID_OHLC", "INVALID"),
            ],
          },
        ],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("INVALID");
    expect(out.findingCount).toBe(5);
  });

  it("covers all six canonical statuses via aggregation", () => {
    const cases: Array<[string, E4QualityFinding["statusContribution"]]> = [
      ["", "VALID"],
      ["HIGH_GAP_RATIO", "DEGRADED"],
      ["STALE_QUOTE", "STALE"],
      ["MISSING_TIMEFRAME", "INCOMPLETE"],
      ["INVALID_OHLC", "INVALID"],
      ["FEED_UNAVAILABLE", "UNAVAILABLE"],
    ];
    for (const [code, status] of cases) {
      const out = aggregateE4Quality(
        baseScope({
          sources: [
            {
              sourceLabel: status,
              findings: code ? [finding(code, status)] : [],
            },
          ],
        }),
      );
      expect(out.ok).toBe(true);
      if (!out.ok) return;
      expect(out.result.qualityStatus).toBe(status === "VALID" && !code ? "VALID" : status);
    }
  });
});

describe("Engine 4 Phase 4B.3 — determinism and dedupe", () => {
  it("is deterministic for identical inputs", () => {
    const input = baseScope({
      sources: [
        {
          sourceLabel: "a",
          findings: [finding("STALE_QUOTE", "STALE"), finding("HIGH_GAP_RATIO", "DEGRADED")],
        },
      ],
    });
    const a = aggregateE4Quality(input);
    const b = aggregateE4Quality(input);
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.result.qualityId).toBe(b.result.qualityId);
    expect(a.result.findings).toEqual(b.result.findings);
  });

  it("deduplicates exact duplicates but keeps distinct evidence for same code", () => {
    const f1 = mapLegacyIssueToE4Finding({
      code: "STALE_QUOTE",
      severity: "error",
      message: "tick age 200s",
    });
    const f1b = mapLegacyIssueToE4Finding({
      code: "STALE_QUOTE",
      severity: "error",
      message: "tick age 200s",
    });
    const f2 = mapLegacyIssueToE4Finding({
      code: "STALE_QUOTE",
      severity: "error",
      message: "tick age 400s",
    });
    const { findings, deduplicatedCount } = dedupeE4Findings([f1, f1b, f2]);
    expect(deduplicatedCount).toBe(1);
    expect(findings).toHaveLength(2);

    const out = aggregateE4Quality(
      baseScope({
        sources: [{ sourceLabel: "dup", findings: [f1, f1b, f2] }],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.deduplicatedCount).toBe(1);
    expect(out.findingCount).toBe(2);
  });
});

describe("Engine 4 Phase 4B.3 — identity / freshness protection", () => {
  it("rejects conflicting source identities across quality sources", () => {
    const q = createE4QualityResult({
      dataKind: "mtf_snapshot",
      symbol: "EURUSD",
      sourceId: "other",
      evaluatedAtMs: 1_700_000_200_000,
      findings: [finding("HIGH_GAP_RATIO", "DEGRADED")],
      freshness: freshness(),
      integrity: integrity(),
      lineage: { providerId: "HFM_MT5", sourceId: "other" },
    });
    const out = aggregateE4Quality(
      baseScope({
        sources: [{ sourceLabel: "bad", quality: q }],
      }),
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors.some((e) => e.message.includes("symbol") || e.message.includes("sourceId"))).toBe(true);
  });

  it("rejects quoteVersionId and snapshotHash mismatches", () => {
    const q = createE4QualityResult({
      dataKind: "mtf_snapshot",
      symbol: "XAUUSD",
      sourceId: "agg-source",
      evaluatedAtMs: 1_700_000_200_000,
      findings: [],
      freshness: freshness(),
      integrity: integrity(),
      lineage: {
        providerId: "HFM_MT5",
        sourceId: "agg-source",
        quoteVersionId: "qv-other",
        snapshotHash: "other".padEnd(64, "b"),
      },
    });
    expect(
      checkE4QualityIdentity({
        quality: q,
        expectedSymbol: "XAUUSD",
        expectedSourceId: "agg-source",
        expectedQuoteVersionId: "qv-agg",
      }).reasons,
    ).toContain("quoteVersionId_mismatch");
    expect(
      checkE4QualityIdentity({
        quality: q,
        expectedSymbol: "XAUUSD",
        expectedSourceId: "agg-source",
        expectedSnapshotHash: "snap".padEnd(64, "a"),
      }).reasons,
    ).toContain("snapshotHash_mismatch");
  });

  it("rejects stale prior quality reuse during aggregation", () => {
    const prior = createE4QualityResult({
      dataKind: "mtf_snapshot",
      symbol: "XAUUSD",
      sourceId: "agg-source",
      evaluatedAtMs: 1_700_000_000_000,
      findings: [],
      freshness: freshness(),
      integrity: integrity(),
      lineage: {
        providerId: "HFM_MT5",
        sourceId: "agg-source",
        quoteVersionId: "qv-agg",
        snapshotHash: "snap".padEnd(64, "a"),
      },
    });
    const out = aggregateE4Quality(
      baseScope({
        priorQuality: prior,
        priorReuse: { nowMs: 1_700_000_200_000, maxQualityAgeMs: 60_000 },
        sources: [{ sourceLabel: "ok", findings: [] }],
      }),
    );
    expect(out.ok).toBe(false);
    if (out.ok) return;
    expect(out.errors.some((e) => e.message.startsWith("quality_age_exceeded"))).toBe(true);
  });

  it("checks dataKind and timeframe identity", () => {
    const q = createE4QualityResult({
      dataKind: "quote",
      symbol: "XAUUSD",
      timeframe: "H1",
      sourceId: "agg-source",
      evaluatedAtMs: 1_700_000_200_000,
      findings: [],
      freshness: freshness(),
      integrity: integrity(),
      lineage: { providerId: "HFM_MT5", sourceId: "agg-source" },
    });
    expect(
      checkE4QualityIdentity({
        quality: q,
        expectedDataKind: "mtf_snapshot",
        expectedSymbol: "XAUUSD",
        expectedSourceId: "agg-source",
      }).reasons,
    ).toContain("dataKind_mismatch");
    expect(
      checkE4QualityReusable({
        quality: q,
        nowMs: q.evaluatedAtMs,
        maxQualityAgeMs: 1000,
        expectedTimeframe: null,
        expectedSymbol: "XAUUSD",
        expectedSourceId: "agg-source",
      }).reasons,
    ).toContain("timeframe_mismatch");
  });

  it("requires lineage sourceId alignment on scope", () => {
    const out = aggregateE4Quality(
      baseScope({
        sourceId: "a",
        lineage: { providerId: "HFM_MT5", sourceId: "b" },
        sources: [{ sourceLabel: "x", findings: [] }],
      }),
    );
    expect(out.ok).toBe(false);
  });
});

describe("Engine 4 Phase 4B.3 — empty feed and HIGH_GAP_RATIO", () => {
  it("aggregates empty-feed UNAVAILABLE classification", () => {
    const empty = classifyEmptyFeedQuality({
      mt5ProcessUp: true,
      usableObservation: false,
      marketSessionState: "MARKET_OPEN",
    });
    const out = aggregateE4Quality(
      baseScope({
        freshness: freshness({
          feedAvailability: "UNAVAILABLE",
          feedProcessStates: empty.feedProcessStates,
          tickAgeSec: null,
        }),
        sources: [{ sourceLabel: "empty", findings: empty.finding ? [empty.finding] : [] }],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("UNAVAILABLE");
    expect(out.result.freshness.feedProcessStates).toContain("MT5_PROCESS_UP");
  });

  it("keeps HIGH_GAP_RATIO warning-only in aggregate", () => {
    const out = aggregateE4Quality(
      baseScope({
        sources: [{ sourceLabel: "gap", findings: [finding("HIGH_GAP_RATIO", "DEGRADED")] }],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("DEGRADED");
    expect(out.result.findings[0]?.severity).toBe("warning");
    expect(out.result.findings[0]?.blockingDefault).toBe(false);
  });
});

describe("Engine 4 Phase 4B.3 — MIF BLOCKED provenance", () => {
  it("status-only BLOCKED uses UNAVAILABLE fallback without claiming physical feed outage", () => {
    expect(mapMifScopedStatusToE4("BLOCKED")).toBe("UNAVAILABLE");
    const mapped = mapMifAssessmentToE4Findings({ status: "BLOCKED", assessmentId: "mif-1" });
    expect(mapped.usedStatusOnlyFallback).toBe(true);
    expect(mapped.mifStatusPreserved).toBe("BLOCKED");
    expect(mapped.derivedStatus).toBe("UNAVAILABLE");
    expect(mapped.findings[0]?.evidenceRefs.mifScopedStatus).toBe("BLOCKED");
    expect(mapped.findings[0]?.evidenceRefs.notPhysicalFeedUnavailableClaim).toBe(true);
    expect(mapped.findings[0]?.evidenceRefs.physicalFeedUnavailable).toBe(false);
  });

  it("preserves detailed MIF findings and does not discard them for status-only mapping", () => {
    const mapped = mapMifAssessmentToE4Findings({
      status: "BLOCKED",
      findings: [
        { code: "INVALID_OHLC", severity: "blocking", message: "high < low" },
        { code: "HIGH_GAP_RATIO", severity: "warning", message: "ratio 0.2" },
      ],
      assessmentId: "mif-2",
      inputIdentity: "id-2",
      providerSymbol: "XAUUSD",
    });
    expect(mapped.usedStatusOnlyFallback).toBe(false);
    expect(mapped.findings.some((f) => f.code === "E4_INVALID_OHLC")).toBe(true);
    expect(mapped.findings.some((f) => f.code === "E4_HIGH_GAP_RATIO")).toBe(true);
    expect(mapped.derivedStatus).toBe("INVALID");
    expect(mapped.findings.every((f) => f.evidenceRefs.mifScopedStatus === "BLOCKED")).toBe(true);

    const out = aggregateE4Quality(
      baseScope({
        sources: [{ sourceLabel: "mif", findings: mapped.findings }],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("INVALID");
    expect(out.findingCount).toBeGreaterThanOrEqual(2);
  });
});

describe("Engine 4 Phase 4B.3 — operational state separation", () => {
  it("does not turn MARKET_CLOSED alone into UNAVAILABLE/INVALID aggregate", () => {
    const out = aggregateE4Quality(
      baseScope({
        freshness: freshness({
          marketSessionState: "MARKET_CLOSED",
          feedProcessStates: ["LIVE", "MARKET_CLOSED"],
        }),
        sources: [
          {
            sourceLabel: "session",
            findings: [mapLegacyIssueToE4Finding({ code: "MARKET_CLOSED_QUOTE", severity: "info" })],
          },
        ],
      }),
    );
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result.qualityStatus).toBe("VALID");
    expect(out.result.freshness.feedProcessStates).toContain("MARKET_CLOSED");
  });
});

describe("Engine 4 Phase 4B.3 — malformed inputs", () => {
  it("rejects empty sources and malformed findings", () => {
    expect(aggregateE4Quality(baseScope({ sources: [] })).ok).toBe(false);
    const bad = aggregateE4Quality(
      baseScope({
        sources: [
          {
            sourceLabel: "bad",
            findings: [{ code: "", severity: "warning", statusContribution: "DEGRADED", message: "", affectedFields: [], evidenceRefs: {}, blockingDefault: false }],
          },
        ],
      }),
    );
    expect(bad.ok).toBe(false);
  });
});
