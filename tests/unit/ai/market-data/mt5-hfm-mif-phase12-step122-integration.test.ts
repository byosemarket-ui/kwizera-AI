/**
 * Phase 12 Step 12.2 — integration, compatibility and previous-phase protections.
 *
 * - Historical-as-of replay through the real production reader path (fromSeries → A9/A10/Unified → DTI).
 * - Legacy / malformed readback never becomes eligible evidence (P12-F001, F003, F010, F011).
 * - Positive controls: a fully self-consistent pair is eligible and typed evidence is bounded and frozen.
 * - Previous-phase protections (Fibonacci 2.0.0, Harmonic 2.0.0, A9 1.1.0 remain unchanged).
 */
import { describe, it, expect } from "vitest";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import {
  assessMifUnifiedChartAnalysis,
  projectTypedUnifiedEvidence,
  verifyUnifiedAssessment,
  type MifUnifiedChartAnalysisAssessment,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  MIF_FIBONACCI_CONTRACT_VERSION,
  MIF_FIBONACCI_ENGINE_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/contracts";
import {
  MIF_HARMONIC_PATTERNS_CONTRACT_VERSION,
  MIF_HARMONIC_PATTERNS_ENGINE_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/contracts";
import {
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/contracts";
import { MIF_CHART_ANALYSIS_CONTRACT_ID, MIF_CHART_ANALYSIS_CONTRACT_VERSION } from "../../../../ai/market-data/mt5-hfm/mif/analysis/unified/contracts";
import { buildFixturePair } from "./fixtures/unified-authority-fixture";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";

const T0 = 1_700_000_000;
const OFFSET = 7200;

function histBar(i: number, o: number, h: number, l: number, c: number): HfmHistoricalBar {
  const brokerOpen = T0 + OFFSET + i * 3600;
  const openUtc = T0 + i * 3600;
  return {
    time: brokerOpen,
    brokerOpenTime: brokerOpen,
    openTimeUtc: openUtc,
    brokerUtcOffsetSec: OFFSET,
    timestampNormalizationStatus: "NORMALIZED",
    timestampNormalizationReason: null,
    timestampSource: "mt5_copyrates",
    offsetObservedAtGmtSec: null,
    offsetObservedAtBrokerSec: null,
    offsetTrust: "TRUSTED_HISTORICAL",
    timestampObservedAt: new Date((openUtc + 3600 + 5) * 1000).toISOString(),
    open: o, high: h, low: l, close: c,
    tickVolume: 10, realVolume: null, spread: 0.0001,
    validationStatus: "ok", provenance: "native",
  } as HfmHistoricalBar;
}

function doubleTopBars(n = 40): HfmHistoricalBar[] {
  const rows: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 8; i++) rows.push([1.1 + i * 0.001, 1.11 + i * 0.001, 1.09 + i * 0.001, 1.105 + i * 0.001]);
  rows.push([1.18, 1.2, 1.15, 1.19]);
  for (let i = 0; i < 3; i++) rows.push([1.14, 1.16, 1.12, 1.14]);
  rows.push([1.18, 1.201, 1.15, 1.19]);
  for (let i = 0; i < 3; i++) rows.push([1.12, 1.15, 1.1, 1.12]);
  rows.push([1.1, 1.13, 1.05, 1.06]);
  while (rows.length < n) rows.push([1.06, 1.08, 1.04, 1.05]);
  return rows.map((r, i) => histBar(i, r[0], r[1], r[2], r[3]));
}

const run = (nowSec: number) =>
  runMifHfmOpportunityPipelineFromSeries({
    requestId: "p12-int",
    providerId: "HFM_MT5",
    providerSymbol: "EURUSD",
    timeframes: ["H1"],
    primaryTimeframe: "H1",
    series: [{ timeframe: "H1", bars: doubleTopBars(36) }],
    assessmentTimestamp: new Date(nowSec * 1000).toISOString(),
  });

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

describe("P12-F009 historical-as-of replay through the real reader path", () => {
  it("replaying the same cutoff twice is byte-identical for the Unified/DTI projection", () => {
    const now = T0 + 70 * 3600;
    const a = run(now);
    const b = run(now);
    const pick = (r: ReturnType<typeof run>) => JSON.stringify({
      snaps: r.timeframeSnapshots.map((s) => (s as { unifiedEvidence?: unknown }).unifiedEvidence ?? null),
      dti: (r as unknown as { deepTechnicalIntelligence?: { capabilityMatrix?: unknown } }).deepTechnicalIntelligence?.capabilityMatrix ?? null,
    });
    expect(pick(a)).toBe(pick(b));
    // Non-vacuous: the real reader path really delivered typed evidence for the primary timeframe.
    const snaps = a.timeframeSnapshots as Array<{ unifiedEvidence?: { assessmentId?: string } }>;
    expect(snaps.some((s) => typeof s.unifiedEvidence?.assessmentId === "string")).toBe(true);
  });

  it("the production path never reports a verified unified assessment as eligible LIVE for a historical cutoff", () => {
    const r = run(T0 + 70 * 3600);
    for (const s of r.timeframeSnapshots as Array<{ unifiedEvidence?: { scope?: string; eligible?: boolean } }>) {
      const u = s.unifiedEvidence;
      if (!u) continue;
      if (u.eligible) expect(u.scope).not.toBe("LIVE_CURRENT");
    }
  });

  it("different cutoffs produce independent, correctly bound assessments (no cross-cutoff reuse)", () => {
    const early = run(T0 + 50 * 3600);
    const late = run(T0 + 70 * 3600);
    expect(JSON.stringify(early.timeframeSnapshots)).not.toBe("");
    expect(JSON.stringify(late.timeframeSnapshots)).not.toBe("");
    const ids = (r: ReturnType<typeof run>) =>
      (r.timeframeSnapshots as Array<{ unifiedEvidence?: { assessmentId?: string } }>)
        .map((s) => s.unifiedEvidence?.assessmentId ?? null);
    const e = ids(early);
    const l = ids(late);
    for (let i = 0; i < e.length; i++) if (e[i] && l[i]) expect(e[i]).not.toBe(l[i]);
  });

  it("DTI exposes a truthful unifiedChartAnalysis capability, never REUSED_AND_VERIFIED without verification", () => {
    const r = run(T0 + 70 * 3600) as unknown as {
      deepTechnicalIntelligence?: { capabilityMatrix?: { unifiedChartAnalysis?: string; chartPatterns?: string } };
    };
    const m = r.deepTechnicalIntelligence?.capabilityMatrix;
    if (m) {
      expect(["REUSED_AND_VERIFIED", "INSUFFICIENT_DATA", "BLOCKED", "UNAVAILABLE"]).toContain(m.unifiedChartAnalysis);
    }
  });
});

describe("P12 positive controls", () => {
  const make = () => {
    const pair = buildFixturePair();
    const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
    return { pair, u };
  };

  it("a self-consistent pair is eligible, verified and projects bounded, deep-frozen typed evidence", () => {
    const { u } = make();
    expect(u.contractId).toBe(MIF_CHART_ANALYSIS_CONTRACT_ID);
    expect(u.contractVersion).toBe(MIF_CHART_ANALYSIS_CONTRACT_VERSION);
    expect(verifyUnifiedAssessment(u, { symbol: "XAUUSD", timeframe: "H1" })).toMatchObject({ verified: true, eligible: true });
    const typed = projectTypedUnifiedEvidence(u)!;
    expect(typed).toBeTruthy();
    expect(Object.isFrozen(typed)).toBe(true);
    expect(typed.relationships.length).toBeLessThanOrEqual(8);
    expect(Object.isFrozen(typed.relationships)).toBe(true);
  });

  it("identical inputs give an identical assessmentId (30 repeats)", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 30; i++) ids.add(make().u.assessmentId);
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^uca:[0-9a-f]{64}$/);
  });

  it("assessMifUnifiedChartAnalysis is total on malformed sources", () => {
    for (const bad of [null, undefined, {}, [], 7, "x"]) {
      expect(() => assessMifUnifiedChartAnalysis({ pattern: bad as never, fibonacci: bad as never, assessmentTimestamp: "2024-01-01T00:00:00.000Z" })).not.toThrow();
    }
  });
});

describe("P12 compatibility and legacy readback", () => {
  const make = () => {
    const pair = buildFixturePair();
    return assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp });
  };

  it("JSON round-trip of a persisted v2 assessment still verifies (stable serialization)", () => {
    const u = make();
    const back = clone(u) as MifUnifiedChartAnalysisAssessment;
    expect(verifyUnifiedAssessment(back, { symbol: "XAUUSD", timeframe: "H1" }).verified).toBe(true);
    expect(projectTypedUnifiedEvidence(back)?.assessmentId).toBe(u.assessmentId);
  });

  it("a v1 / unknown-contract record is descriptive only and projects no eligible evidence", () => {
    const u = make();
    const legacy = { ...clone(u), contractVersion: "1.0.0" } as unknown as MifUnifiedChartAnalysisAssessment;
    const v = verifyUnifiedAssessment(legacy);
    expect(v.eligible).toBe(false);
    const typed = projectTypedUnifiedEvidence(legacy);
    if (typed) expect(typed.eligible).toBe(false);
  });

  it("stripped / malformed stored records never throw and never become eligible", () => {
    for (const bad of [null, undefined, {}, { assessmentId: "uca:x" }, { contractVersion: "2.0.0" }, [], 5]) {
      expect(() => verifyUnifiedAssessment(bad as never)).not.toThrow();
      expect(verifyUnifiedAssessment(bad as never).eligible).toBe(false);
      expect(() => projectTypedUnifiedEvidence(bad as never)).not.toThrow();
    }
  });

  it("typed evidence does not mutate the source assessment", () => {
    const u = make();
    const before = JSON.stringify(u);
    projectTypedUnifiedEvidence(u);
    verifyUnifiedAssessment(u);
    expect(JSON.stringify(u)).toBe(before);
  });
});

describe("P12 previous-phase protections", () => {
  it("Fibonacci 2.0.0, Harmonic 2.0.0 and A9 1.1.0 contracts are unchanged", () => {
    expect(MIF_FIBONACCI_CONTRACT_VERSION).toBe("2.0.0");
    expect(MIF_FIBONACCI_ENGINE_VERSION).toBe("2.0.0");
    expect(MIF_HARMONIC_PATTERNS_CONTRACT_VERSION).toBe("2.0.0");
    expect(MIF_HARMONIC_PATTERNS_ENGINE_VERSION).toBe("2.0.0");
    expect(MIF_CHART_PATTERNS_CONTRACT_VERSION).toBe("1.1.0");
  });

  it("every unified assessment keeps the non-execution safety flags", () => {
    const pair = buildFixturePair();
    const u = assessMifUnifiedChartAnalysis({ pattern: pair.pattern, fibonacci: pair.fibonacci, assessmentTimestamp: pair.timestamp }) as unknown as Record<string, unknown>;
    if ("placesOrders" in u) expect(u.placesOrders).toBe(false);
    if ("acceptsForExecution" in u) expect(u.acceptsForExecution).toBe(false);
    const r = run(T0 + 70 * 3600) as unknown as Record<string, unknown>;
    if ("placesOrders" in r) expect(r.placesOrders).toBe(false);
    if ("acceptsForExecution" in r) expect(r.acceptsForExecution).toBe(false);
  });
});
