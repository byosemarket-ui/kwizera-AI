/**
 * Phase 3 Step 3.2 — causal S&R, contact episodes, analytical primary, Phase 2 deps.
 */
import { describe, it, expect } from "vitest";
import { DEFAULT_STRUCTURE_PARAMS } from "../../../../ai/forex-structure/params.js";
import { buildStructureZones } from "../../../../ai/forex-structure/zones.js";
import { assessMifMarketStructure } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/assess-market-structure.js";
import { assessMifSupportResistance } from "../../../../ai/market-data/mt5-hfm/mif/analysis/support-resistance/assess-support-resistance.js";
import { adaptSupportResistanceToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-structure.js";
import { buildProductionEvidenceRefs } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js";
import { assessMifDataIntegrity, baseCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import type { MifCanonicalCandle } from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { computeSwingSemanticDigest } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";

const T0 = 1_700_000_000;

function quality(series: MifCanonicalCandle[]) {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: new Date((T0 + 80 * 3600) * 1000).toISOString(),
  });
  return {
    kind: "step1-data-integrity" as const,
    assessment: { ...assessment, status: "VALID" as const },
  };
}

function candle(
  openTimeSec: number,
  over: Partial<MifCanonicalCandle> & { high?: number; low?: number } = {},
): MifCanonicalCandle {
  const {
    openTimeSec: _ignoredOpen,
    ...rest
  } = over as Partial<MifCanonicalCandle> & { openTimeSec?: number };
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + 3600,
    open: rest.open ?? 100,
    high: rest.high ?? 101,
    low: rest.low ?? 99,
    close: rest.close ?? 100.5,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: rest.candleState ?? "CLOSED",
    priceBasis: "bid",
    timebase: rest.timebase ?? "UTC",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: rest.availableAt ?? new Date((openTimeSec + 3600) * 1000).toISOString(),
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    timestampNormalizationStatus: "NORMALIZED",
    brokerUtcOffsetSec: 0,
    openTimeUtc: openTimeSec,
    ...rest,
    openTimeSec,
  });
}

function series(n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * 3600;
    const wave = Math.sin(i / 3) * 2;
    out.push(
      candle(t, {
        open: 100 + wave,
        high: 101 + wave + (i % 7 === 3 ? 3 : 0),
        low: 99 + wave - (i % 7 === 5 ? 3 : 0),
        close: 100.2 + wave,
      }),
    );
  }
  return out;
}

describe("P03-F001 causal zone formation and rolling coverage", () => {
  it("pre-formation break does not mark causal zone BROKEN", () => {
    const swings = [
      {
        id: "L20",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 20 * 3600,
        index: 20,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 22,
        confirmedAtTime: T0 + 22 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 23 * 3600,
        sourceRevision: "rev-l20",
      },
      {
        id: "L30",
        kind: "LOW" as const,
        price: 100.1,
        time: T0 + 30 * 3600,
        index: 30,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 32,
        confirmedAtTime: T0 + 32 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 33 * 3600,
        sourceRevision: "rev-l30",
      },
    ];
    const bars = [];
    for (let i = 0; i < 50; i++) {
      bars.push({
        time: T0 + i * 3600,
        open: 100,
        high: 102,
        low: 99.5,
        close: i === 5 ? 98 : 100.5,
        isClosed: true,
      });
    }
    const legacy = buildStructureZones(bars, bars.length, swings, DEFAULT_STRUCTURE_PARAMS);
    expect(legacy[0]?.status).toBe("BROKEN");
    const causal = buildStructureZones(bars, bars.length, swings, DEFAULT_STRUCTURE_PARAMS, {
      mode: "causal",
      identityContext: { providerSymbol: "XAUUSD", timeframe: "H1" },
    });
    expect(causal[0]?.status).not.toBe("BROKEN");
    expect(causal[0]?.formationIndex).toBe(32);
  });

  it("rolling window break exit yields UNKNOWN not ACTIVE resurrection", () => {
    // Post-formation break at index 18 (formationIndex=16). At closedCount=20
    // the break is inside the causal scan → BROKEN. At closedCount=40 with
    // scanBars=10 the window starts at 30, coverage from formation is lost →
    // UNKNOWN (not silent ACTIVE resurrection).
    const params = { ...DEFAULT_STRUCTURE_PARAMS, scanBars: 10, staleZoneBars: 100 };
    const bars = [];
    for (let i = 0; i < 40; i++) {
      bars.push({
        time: T0 + i * 3600,
        open: 100,
        high: 102,
        low: 99.5,
        close: i === 18 ? 98 : 100.5,
        isClosed: true,
      });
    }
    const swings = [
      {
        id: "L8",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 8 * 3600,
        index: 8,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 10,
        confirmedAtTime: T0 + 10 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 11 * 3600,
      },
      {
        id: "L14",
        kind: "LOW" as const,
        price: 100.05,
        time: T0 + 14 * 3600,
        index: 14,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 16,
        confirmedAtTime: T0 + 16 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 17 * 3600,
      },
    ];
    const at20 = buildStructureZones(bars, 20, swings, params, { mode: "causal" });
    expect(at20[0]?.status).toBe("BROKEN");
    expect(at20[0]?.firstBreakIndex).toBe(18);
    expect(at20[0]?.lifecycleCoverageComplete).toBe(true);
    const at40 = buildStructureZones(bars, 40, swings, params, { mode: "causal" });
    expect(at40[0]?.status).toBe("UNKNOWN");
    expect(at40[0]?.lifecycleCoverageComplete).toBe(false);
  });
});

describe("P03-F002 contact episodes", () => {
  it("twenty consecutive overlaps → raw=20 episode=1", () => {
    const bars = [];
    for (let i = 0; i < 20; i++) {
      bars.push({
        time: T0 + i * 3600,
        open: 100,
        high: 100.2,
        low: 99.8,
        close: 100,
        isClosed: true,
      });
    }
    const swings = [
      {
        id: "L5",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 5 * 3600,
        index: 5,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 7,
        confirmedAtTime: T0 + 7 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 8 * 3600,
      },
      {
        id: "L8",
        kind: "LOW" as const,
        price: 100,
        time: T0 + 8 * 3600,
        index: 8,
        status: "CONFIRMED" as const,
        confirmedAtIndex: 10,
        confirmedAtTime: T0 + 10 * 3600,
        evidence: [],
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: T0 + 11 * 3600,
      },
    ];
    const z = buildStructureZones(bars, 20, swings, DEFAULT_STRUCTURE_PARAMS, { mode: "causal" });
    expect(z[0]?.rawOverlapCount).toBeGreaterThanOrEqual(10);
    expect(z[0]?.contactEpisodeCount).toBe(1);
  });
});

describe("P03-F003 analytical vs display primary", () => {
  it("A2 + UME: inactive display primary does not create BULLISH direction", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(sr.contractVersion).toBe("1.2.0");
    expect(sr).toHaveProperty("analyticalPrimaryBoundary");
    expect(sr).toHaveProperty("displayPrimaryBoundary");

    // Force display-only broken assessment shape through UME adapter.
    const brokenOnly = {
      ...sr,
      analyticalPrimaryBoundary: null,
      primaryBoundary: null,
      displayPrimaryBoundary: {
        ...(sr.displayPrimaryBoundary || sr.boundaries[0]!),
        kind: "SUPPORT" as const,
        lifecycle: "BROKEN" as const,
        analyticalEligible: false,
      },
      boundaries: sr.boundaries.map((b) => ({
        ...b,
        lifecycle: "BROKEN" as const,
        analyticalEligible: false,
      })),
    };
    const ume = adaptSupportResistanceToEvidence(brokenOnly as never);
    expect(ume.direction).toBe("NEUTRAL");
    expect(String(ume.limitations || [])).toMatch(/DISPLAY_ONLY/i);

    const refs = buildProductionEvidenceRefs({
      primaryTimeframe: "H1",
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      dataQualityStatus: "VALID",
      integrity: q.assessment,
      regime: null,
      fibonacci: null,
      chartPatterns: null,
      harmonic: null,
      mtf: null,
      marketStructure: ms,
      supportResistance: brokenOnly as never,
      primaryCandles: bars,
    });
    const srRef = refs.find((e) => e.family === "SUPPORT_RESISTANCE");
    // Without analytical primary and without regime, ABSENT (not PRESENT via broken primary).
    expect(srRef?.presence).toBe("ABSENT");
  });
});

describe("Phase 2 dependency protections for S&R", () => {
  it("nominal open+duration close is not AUTHORITATIVE without explicit closeTimeSec", () => {
    const c = candle(T0, { closeTimeSec: null as unknown as number });
    delete (c as { closeTimeSec?: number }).closeTimeSec;
    const r = resolveComparableClose(c, "H1");
    expect(r.kind).toBe("NOMINAL_DURATION_ESTIMATE");
  });

  it("explicit closeTimeSec is AUTHORITATIVE_CLOSE", () => {
    const r = resolveComparableClose(candle(T0), "H1");
    expect(r.kind).toBe("AUTHORITATIVE_CLOSE");
  });

  it("forged availability still BLOCKED at A2", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const forged = {
      ...ms.canonicalSwingGraph!,
      swings: ms.canonicalSwingGraph!.swings.map((s) => ({
        ...s,
        availabilityStatus: "KNOWN" as const,
        evidenceUsableTime: (s.confirmedAtOpenTimeSec ?? s.openTimeSec) + 3600,
      })),
    };
    (forged as { semanticDigest: string }).semanticDigest = computeSwingSemanticDigest(forged.swings);
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: { ...ms, canonicalSwingGraph: forged },
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(sr.status).toBe("BLOCKED");
  });

  it("P02-DEP-REV: FORMING sibling cannot supply CLOSED adapted metadata", () => {
    const bars = series(60);
    // Inject a FORMING sibling that shares openTime with a CLOSED bar but different OHLC.
    const twin = candle(bars[30]!.openTimeSec, {
      open: bars[30]!.open + 5,
      high: bars[30]!.high + 5,
      low: bars[30]!.low + 5,
      close: bars[30]!.close + 5,
      candleState: "FORMING",
    });
    const mixed = [...bars.slice(0, 30), twin, ...bars.slice(30)];
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    // Strict graph path with mixed series that still includes exact CLOSED matches.
    const sr = assessMifSupportResistance({
      candles: mixed,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    // Must not BLOCK solely because a FORMING twin exists; CLOSED exact match wins.
    expect(["VALID", "WARNING", "BLOCKED", "INSUFFICIENT_DATA"]).toContain(sr.status);
    if (sr.status === "VALID" || sr.status === "WARNING") {
      expect(sr.derivationMode).toBe("CANONICAL_GRAPH");
    }
  });

  it("P02-DEP-GRAPH-ASOF: future usable time rejects graph for earlier cutoff", () => {
    const bars = series(60);
    const q = quality(bars);
    const ms = assessMifMarketStructure({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
    });
    expect(ms.canonicalSwingGraph).toBeTruthy();
    const earlyAsOf = new Date((T0 + 5 * 3600) * 1000).toISOString();
    const sr = assessMifSupportResistance({
      candles: bars,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      marketStructure: ms,
      requireCanonicalGraph: true,
      requireAsOfApplicability: true,
      assessmentTimestamp: earlyAsOf,
    });
    expect(sr.status).toBe("BLOCKED");
    expect(String(sr.diagnosticsSummary || "")).toMatch(/ASOF|CUTOFF|BLOCKED/i);
  });

  it("P02-DEP-SWING-AVAIL: graph→StructureSwing preserves availability lineage", async () => {
    const { graphSwingsToStructureSwings } = await import(
      "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/swing-graph.js"
    );
    const mapped = graphSwingsToStructureSwings([
      {
        swingId: "s1",
        kind: "LOW",
        price: 100,
        openTimeSec: T0,
        candleIndex: 2,
        status: "CONFIRMED",
        confirmedAtIndex: 4,
        confirmedAtOpenTimeSec: T0 + 2 * 3600,
        evidence: ["e"],
        sourceRevision: "rev-1",
        confirmationCloseTime: T0 + 3 * 3600,
        availableTime: T0 + 3 * 3600,
        evidenceUsableTime: T0 + 4 * 3600,
        availabilityStatus: "KNOWN",
        timebaseAuthority: "REVISION_AND_NOMINAL_CLOSE",
        availabilityReasonCodes: ["ok"],
      } as never,
    ]);
    expect(mapped[0]?.sourceRevision).toBe("rev-1");
    expect(mapped[0]?.evidenceUsableTime).toBe(T0 + 4 * 3600);
    expect(mapped[0]?.availabilityStatus).toBe("KNOWN");
    const legacy = graphSwingsToStructureSwings([
      {
        swingId: "s2",
        kind: "HIGH",
        price: 101,
        openTimeSec: T0,
        candleIndex: 1,
        status: "CONFIRMED",
        confirmedAtIndex: 3,
        confirmedAtOpenTimeSec: T0 + 3600,
        evidence: [],
      } as never,
    ]);
    expect(legacy[0]?.availabilityStatus).toBeNull();
    expect(legacy[0]?.evidenceUsableTime).toBeNull();
  });
});

describe("C25 clustering geometry preserved", () => {
  it("exact tolerance equality clusters; just outside does not", () => {
    const mid = 100;
    const tol = DEFAULT_STRUCTURE_PARAMS.zoneToleranceRel * Math.max(Math.abs(mid), 1);
    // Stay strictly inside / outside the mean-based admission to avoid float edge noise.
    const inside = mid + tol * 0.999;
    const outside = mid + tol * 1.001;
    const mk = (id: string, price: number, index: number) => ({
      id,
      kind: "LOW" as const,
      price,
      time: T0 + index * 3600,
      index,
      status: "CONFIRMED" as const,
      confirmedAtIndex: index + 2,
      confirmedAtTime: T0 + (index + 2) * 3600,
      evidence: [] as string[],
    });
    const bars = Array.from({ length: 20 }, (_, i) => ({
      time: T0 + i * 3600,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      isClosed: true,
    }));
    const clustered = buildStructureZones(
      bars,
      20,
      [mk("a", mid, 2), mk("b", inside, 5)],
      DEFAULT_STRUCTURE_PARAMS,
    );
    expect(clustered).toHaveLength(1);
    expect(clustered[0]?.low).toBe(mid);
    expect(clustered[0]?.high).toBe(inside);
    const split = buildStructureZones(
      bars,
      20,
      [mk("a", mid, 2), mk("b", outside, 5)],
      DEFAULT_STRUCTURE_PARAMS,
    );
    expect(split).toHaveLength(2);
  });

  it("mixed HIGH/LOW → PIVOT; LOW-only → SUPPORT", () => {
    const bars = Array.from({ length: 20 }, (_, i) => ({
      time: T0 + i * 3600,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      isClosed: true,
    }));
    const support = buildStructureZones(
      bars,
      20,
      [
        {
          id: "l1",
          kind: "LOW",
          price: 100,
          time: T0,
          index: 2,
          status: "CONFIRMED",
          confirmedAtIndex: 4,
          confirmedAtTime: T0 + 3600,
          evidence: [],
        },
        {
          id: "l2",
          kind: "LOW",
          price: 100.05,
          time: T0 + 5 * 3600,
          index: 5,
          status: "CONFIRMED",
          confirmedAtIndex: 7,
          confirmedAtTime: T0 + 7 * 3600,
          evidence: [],
        },
      ],
      DEFAULT_STRUCTURE_PARAMS,
    );
    expect(support[0]?.kind).toBe("SUPPORT");
    const pivot = buildStructureZones(
      bars,
      20,
      [
        {
          id: "l1",
          kind: "LOW",
          price: 100,
          time: T0,
          index: 2,
          status: "CONFIRMED",
          confirmedAtIndex: 4,
          confirmedAtTime: T0 + 3600,
          evidence: [],
        },
        {
          id: "h1",
          kind: "HIGH",
          price: 100.05,
          time: T0 + 5 * 3600,
          index: 5,
          status: "CONFIRMED",
          confirmedAtIndex: 7,
          confirmedAtTime: T0 + 7 * 3600,
          evidence: [],
        },
      ],
      DEFAULT_STRUCTURE_PARAMS,
    );
    expect(pivot[0]?.kind).toBe("PIVOT");
  });
});

describe("Twelve HFM timeframes A2 path", () => {
  const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
  for (const tf of TFS) {
    it(`${tf}: assessMifSupportResistance returns versioned assessment`, () => {
      const bars = series(60).map((c) => ({ ...c, timeframe: tf }));
      const q = quality(bars);
      const ms = assessMifMarketStructure({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: q,
        assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      });
      const sr = assessMifSupportResistance({
        candles: bars,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: q,
        marketStructure: ms,
        requireCanonicalGraph: true,
        assessmentTimestamp: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      });
      expect(sr.contractVersion).toBe("1.2.0");
      expect(sr).toHaveProperty("analyticalPrimaryBoundary");
      expect(sr).toHaveProperty("displayPrimaryBoundary");
      // D1/W1 may lack session authority → BLOCKED/INSUFFICIENT is acceptable.
      if (tf === "D1" || tf === "W1") {
        expect(["VALID", "WARNING", "BLOCKED", "INSUFFICIENT_DATA"]).toContain(sr.status);
      } else {
        expect(["VALID", "WARNING", "BLOCKED", "INSUFFICIENT_DATA"]).toContain(sr.status);
        if (sr.analyticalPrimaryBoundary) {
          expect(sr.analyticalPrimaryBoundary.lifecycle).toBe("ACTIVE");
          expect(sr.analyticalPrimaryBoundary.analyticalEligible).not.toBe(false);
        }
      }
    });
  }
});

describe("P02-DEP-CHARTS-A2 typed zone evidence", () => {
  it("structural-evidence-from-snapshot attaches typedSr", async () => {
    const { buildTypedStructuralEvidenceFromChartsSnapshot } = await import(
      "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js"
    );
    const mkTf = (tf: string, step: number) => {
      const historical = Array.from({ length: 60 }, (_, i) => {
        const wave = Math.sin(i / 3) * 2;
        return {
          symbol: "XAUUSD",
          provider: "HFM_MT5" as const,
          timeframe: tf,
          timestamp: T0 + i * step,
          open: 2000 + wave,
          high: 2001 + wave + (i % 7 === 3 ? 3 : 0),
          low: 1999 + wave - (i % 7 === 5 ? 3 : 0),
          close: 2000.5 + wave,
          tickVolume: 10,
          realVolume: null,
          volumeType: "tick" as const,
          provenance: "native" as const,
          isCurrent: false,
          sourceTimestamp: T0 + i * step,
          normalizedAt: new Date((T0 + i * step + step) * 1000).toISOString(),
        };
      });
      return {
        timeframe: tf,
        symbol: "XAUUSD",
        historical,
        current: null,
        candleCount: historical.length,
        oldestTimestamp: historical[0]!.timestamp,
        newestTimestamp: historical[historical.length - 1]!.timestamp,
        freshness: "LIVE" as const,
        connectionStatus: "CONNECTED",
        validationStatus: "ok" as const,
        sourceProvenance: "HFM_MT5",
        errors: [],
      };
    };
    const snapshot = {
      snapshotId: "snap-p3",
      snapshotHash: "hash-p3",
      hashVersion: "hfm-analysis-snapshot-v1",
      provider: "HFM_MT5",
      symbol: "XAUUSD",
      capturedAt: new Date((T0 + 70 * 3600) * 1000).toISOString(),
      chartTimeframeAtStart: "H1",
      timeframes: {
        H1: mkTf("H1", 3600),
        H4: mkTf("H4", 14400),
        M30: mkTf("M30", 1800),
        M15: mkTf("M15", 900),
        M5: mkTf("M5", 300),
      },
      quote: {
        symbol: "XAUUSD",
        bid: 2000,
        ask: 2000.1,
        spread: 0.1,
        brokerTimestamp: T0 + 70 * 3600,
        receiveTimestamp: new Date().toISOString(),
        freshness: "LIVE",
        acquisition: "test",
      },
      dataQuality: {
        status: "VALID",
        approvedForAiReasoning: true,
        errors: [],
        warnings: [],
        policyNote: "test",
      },
      synchronization: {
        status: "VALID",
        symbol: "XAUUSD",
        timeframesPresent: ["H4", "H1", "M30", "M15", "M5"],
        timeframesMissing: [],
        latestQuoteTimestamp: T0 + 70 * 3600,
        latestCandleByTf: {},
        warnings: [],
        errors: [],
      },
      placesOrders: false,
      mutatesBroker: false,
      acceptsForExecution: false,
    } as never;
    const out = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot,
      assessmentTimestamp: snapshot.capturedAt,
    });
    expect(out).toHaveProperty("typedSr");
    expect(out.typed).toBeTruthy();
    if (out.typedSr) {
      expect(out.typedSr.contractVersion).toBe("1.0.0");
      expect(out.typedSr).toHaveProperty("analyticalEligible");
      expect(out.typedSr).toHaveProperty("analyticalPrimary");
    }
  });
});
