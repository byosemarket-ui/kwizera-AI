/**
 * Phase 11 Step 11.2 — harmonic causal, mathematical, PRZ, lifecycle and consumer gates.
 * Independent expected values. Does not force VALID quality on ordinary product paths.
 */
import { describe, it, expect } from "vitest";
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import {
  evaluateHarmonicCandidate,
  evaluateHarmonicLifecycle,
  measureHarmonicRatios,
  ratioPasses,
  selectXabcdWindows,
  computePrz,
  MIF_HARMONIC_RATIO_TABLE_V1,
  MIF_POLICY_HFM_HARMONIC_PATTERNS,
  applicableHarmonic,
  projectTypedHarmonicEvidence,
  type MifHarmonicPivotRef,
} from "../../../../ai/market-data/mt5-hfm/mif/analysis/harmonics/index.js";
import { adaptHarmonicsToEvidence } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/adapters/from-technical.js";
import { assembleEvidenceFromProduction } from "../../../../ai/market-data/mt5-hfm/mif/market-evidence/assemble-from-production.js";
import { pressureCurrentContext } from "../../../../ai/market-data/mt5-hfm/mif/analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { buildHfmUnifiedAiAnalysisInput } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/unified-input.js";

const {
  assessMifHarmonicPatterns: har,
  assessMifDataIntegrity: integrity,
  baseCanonicalCandle: base,
  mifInstrumentFromHfmCatalog: instrument,
} = mif;

const iso = (t: number) => new Date(1000 * t).toISOString();
const T = 1_704_067_200;
const STEP = 3600;
const T0 = 1_700_000_000;

function pivot(
  role: MifHarmonicPivotRef["role"],
  kind: "HIGH" | "LOW",
  price: number,
  index: number,
  status: "CONFIRMED" | "PROVISIONAL" = "CONFIRMED",
): MifHarmonicPivotRef {
  return { role, swingId: `${role}:${index}`, kind, price, timeSec: T0 + index * STEP, index, status };
}

function gartleyBullish(): MifHarmonicPivotRef[] {
  return [
    pivot("X", "LOW", 100, 0),
    pivot("A", "HIGH", 110, 5),
    pivot("B", "LOW", 103.82, 10),
    pivot("C", "HIGH", 106.91, 15),
    pivot("D", "LOW", 102.14, 20),
  ];
}

function gartleyBearish(): MifHarmonicPivotRef[] {
  return [
    pivot("X", "HIGH", 110, 0),
    pivot("A", "LOW", 100, 5),
    pivot("B", "HIGH", 106.18, 10),
    pivot("C", "LOW", 103.09, 15),
    pivot("D", "HIGH", 107.86, 20),
  ];
}

function structureCandle(index: number, close: number, high?: number, low?: number) {
  return {
    time: T0 + index * STEP,
    open: close,
    high: high ?? close + 0.5,
    low: low ?? close - 0.5,
    close,
    isClosed: true,
    closed: true,
  };
}

function swing(id: string, kind: "HIGH" | "LOW", price: number, index: number, time: number) {
  return { id, kind, price, index, time, status: "CONFIRMED" as const, confirmedAtIndex: index + 2, confirmedAtTime: time + 2 * STEP, evidence: [] };
}

const specs = { EURUSD: [110000, 5], GBPUSD: [125000, 5], USDJPY: [145000, 3], XAUUSD: [240000, 2] } as const;
const authority = {
  authorityId: "fixture",
  authorityVersion: "1",
  isExpectedOpen: () => "unknown" as const,
  listExpectedOpensBetween: () => "unsupported" as const,
};

function make(symbol: keyof typeof specs = "EURUSD", tf = "H1", n = 40, sign = 1) {
  const [price, digits] = specs[symbol];
  const unit = Number("1e-" + digits);
  const inst = instrument({
    symbol, description: symbol, digits, point: unit, tickSize: unit, catalogVersion: "fixture",
  } as Parameters<typeof instrument>[0]);
  const step = +tf.slice(1) * ({ M: 60, H: 3600, D: 86400, W: 604800 }[tf[0] as "M"]);
  const wave = [0, -10, -40, -12, 10, 40, 20, -10, -35, -5, 15, 50, 16, 0, -28, 0, 22, 54, 20, 1];
  const candles = Array.from({ length: n }, (_, i) => {
    const openTimeSec = T + i * step;
    const t = openTimeSec + step;
    const x = price + sign * wave[i % 20]!;
    const p = (v: number) => Number(((x + v) * unit).toFixed(digits));
    return {
      ...base({
        providerSymbol: symbol, timeframe: tf, openTimeSec, closeTimeSec: t,
        open: p(-1), close: p(1), high: p(4), low: p(-4), tickVolume: 1, realVolume: null,
        collapsedVolume: null, spread: null, timezoneOffsetSec: null, brokerTimestampSec: null,
        volumeType: "tick", candleState: "CLOSED", priceBasis: "bid", timebase: "UTC",
        receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar", sourceProvenance: "controlled", sourceMode: "HISTORICAL",
        sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: inst,
      } as Parameters<typeof base>[0]),
      openTimeUtc: openTimeSec,
      availableAtUtcSec: t,
      materialRevisionAvailableAtUtcSec: t,
      materialRevisionId: i + 1,
      revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN",
      materialRevisionSource: "SYSTEM_FIRST_SEEN",
    };
  });
  const args = {
    candles, instrument: inst, providerSymbol: symbol, timeframe: tf,
    assessmentTimestamp: iso(T + n * step + 1),
    evaluation: "HISTORICAL_AS_OF" as const,
    catalog: { server: "fixture", version: "fixture", knownAt: iso(T), historical: true },
    openSchedule: {
      providerId: "HFM_MT5" as const, providerSymbol: symbol, timeframe: tf, sourceRecordId: "controlled",
      timeDomain: "BROKER_SERVER" as const, coverageStartSec: T, coverageEndSec: T + n * step, knownAtUtcSec: T,
      expectedOpens: candles.map((c) => c.openTimeSec),
    },
    expectedIntervalAuthority: authority,
  };
  return { ...args, quality: { kind: "step1-data-integrity" as const, assessment: integrity(args) } };
}

describe("P11 F006 independent inclusive ratio endpoints", () => {
  const probes: Array<{ family: string; id: string; kind: "inclusive" | "outside" | "center"; value: number; expectPass: boolean }> = [];
  for (const row of MIF_HARMONIC_RATIO_TABLE_V1) {
    const ranges = [
      ["AB_XA", row.abOfXa],
      ["BC_AB", row.bcOfAb],
      ["CD_BC", row.cdOfBc],
      ["AD_XA", row.adOfXa],
      ...(row.cdOfXc ? [["CD_XC", row.cdOfXc] as const] : []),
    ] as const;
    for (const [id, range] of ranges) {
      if (range.exact != null) {
        probes.push({ family: row.patternType, id, kind: "inclusive", value: range.exact - range.exactTol, expectPass: true });
        probes.push({ family: row.patternType, id, kind: "inclusive", value: range.exact + range.exactTol, expectPass: true });
        probes.push({ family: row.patternType, id, kind: "outside", value: range.exact - range.exactTol - 0.001, expectPass: false });
        probes.push({ family: row.patternType, id, kind: "outside", value: range.exact + range.exactTol + 0.001, expectPass: false });
        probes.push({ family: row.patternType, id, kind: "center", value: range.exact, expectPass: true });
      } else {
        probes.push({ family: row.patternType, id, kind: "inclusive", value: range.min!, expectPass: true });
        probes.push({ family: row.patternType, id, kind: "inclusive", value: range.max!, expectPass: true });
        probes.push({ family: row.patternType, id, kind: "outside", value: range.min! - 0.001, expectPass: false });
        probes.push({ family: row.patternType, id, kind: "outside", value: range.max! + 0.001, expectPass: false });
        probes.push({ family: row.patternType, id, kind: "center", value: (range.min! + range.max!) / 2, expectPass: true });
      }
    }
  }

  it("covers 105 independent probes: inclusive pass, outside fail, centers pass", () => {
    expect(probes.filter((p) => p.kind === "inclusive")).toHaveLength(42);
    expect(probes.filter((p) => p.kind === "outside")).toHaveLength(42);
    expect(probes.filter((p) => p.kind === "center")).toHaveLength(21);
    expect(probes).toHaveLength(105);
    for (const p of probes) {
      const row = MIF_HARMONIC_RATIO_TABLE_V1.find((r) => r.patternType === p.family)!;
      const range = p.id === "AB_XA" ? row.abOfXa : p.id === "BC_AB" ? row.bcOfAb : p.id === "CD_BC" ? row.cdOfBc : p.id === "AD_XA" ? row.adOfXa : row.cdOfXc!;
      expect(ratioPasses(p.value, range).passed, `${p.family} ${p.id} ${p.kind} ${p.value}`).toBe(p.expectPass);
    }
  });

  it("reconstructs Crab AB/XA inclusive max from EURUSD-scale prices without widening the band", () => {
    const crab = MIF_HARMONIC_RATIO_TABLE_V1.find((r) => r.patternType === "CRAB")!;
    const ratios = measureHarmonicRatios({ x: 1.1, a: 1.11, b: 1.10382, c: 1.109, d: 1.09382 }, crab);
    const ab = ratios.find((r) => r.id === "AB_XA")!;
    expect(ab.measured).toBeGreaterThan(0.618);
    expect(ab.passed).toBe(true);
    expect(ratioPasses(0.619, crab.abOfXa).passed).toBe(false);
  });

  it("reconstructs Gartley AD inclusive endpoint from independent prices", () => {
    const xa = 10;
    const d = 110 - 0.746 * xa;
    const ratios = measureHarmonicRatios({ x: 100, a: 110, b: 103.82, c: 106.91, d }, MIF_HARMONIC_RATIO_TABLE_V1[0]!);
    const ad = ratios.find((r) => r.id === "AD_XA")!;
    expect(ad.passed).toBe(true);
    expect(ad.numerator).toBeCloseTo(Math.abs(d - 110), 12);
    expect(ad.denominator).toBe(10);
  });
});

describe("P11 F003 selector finite admission", () => {
  it("rejects NaN/Infinity prices and unsafe indices without emitting a window", () => {
    const good = [
      swing("x", "LOW", 100, 0, T0),
      swing("a", "HIGH", 110, 5, T0 + 5 * STEP),
      swing("b", "LOW", 103.82, 10, T0 + 10 * STEP),
      swing("c", "HIGH", 106.91, 15, T0 + 15 * STEP),
      swing("d", "LOW", 102.14, 20, T0 + 20 * STEP),
    ];
    expect(selectXabcdWindows(good, MIF_POLICY_HFM_HARMONIC_PATTERNS).length).toBeGreaterThan(0);
    for (const bad of [
      good.map((s, i) => i === 4 ? { ...s, price: Number.NaN } : s),
      good.map((s, i) => i === 4 ? { ...s, price: Number.POSITIVE_INFINITY } : s),
      good.map((s, i) => i === 4 ? { ...s, index: -1 } : s),
      [...good, { ...good[0]!, id: "dup", index: 0, time: T0 }],
    ]) {
      expect(selectXabcdWindows(bad as never, MIF_POLICY_HFM_HARMONIC_PATTERNS)).toHaveLength(0);
    }
    const shuffled = [good[3]!, good[0]!, good[4]!, good[1]!, good[2]!];
    expect(selectXabcdWindows(shuffled, MIF_POLICY_HFM_HARMONIC_PATTERNS).length).toBeGreaterThan(0);
  });

  it("does not block later adjacent windows when A1 emits opposite-kind swings on one bar", () => {
    const good = [
      swing("x", "LOW", 100, 0, T0),
      swing("a", "HIGH", 110, 5, T0 + 5 * STEP),
      swing("b", "LOW", 103.82, 10, T0 + 10 * STEP),
      swing("c", "HIGH", 106.91, 15, T0 + 15 * STEP),
      swing("d", "LOW", 102.14, 20, T0 + 20 * STEP),
    ];
    const dual = [
      swing("pre-high", "HIGH", 111, 22, T0 + 22 * STEP),
      swing("same-high", "HIGH", 108, 24, T0 + 24 * STEP),
      swing("same-low", "LOW", 107.2, 24, T0 + 24 * STEP),
      ...good.map((s) => ({ ...s, id: `later-${s.id}`, index: s.index + 30, time: s.time + 30 * STEP })),
    ];
    const selected = selectXabcdWindows(dual, MIF_POLICY_HFM_HARMONIC_PATTERNS);
    expect(selected.length).toBeGreaterThan(0);
    expect(selected.every((w) => !(w.pivots.some((p) => p.id === "same-high") && w.pivots.some((p) => p.id === "same-low")))).toBe(true);
  });
});

describe("P11 F007/F008 PRZ and lifecycle honesty", () => {
  it("keeps non-convergent Crab geometry reference-only and never marks PRZ reversal", () => {
    const pivots = [
      pivot("X", "LOW", 100, 0),
      pivot("A", "HIGH", 110, 5),
      pivot("B", "LOW", 105, 10),
      pivot("C", "HIGH", 109.3, 15),
      pivot("D", "LOW", 93.82, 20),
    ];
    const dets = evaluateHarmonicCandidate({
      pivots, orientation: "BULLISH", policy: MIF_POLICY_HFM_HARMONIC_PATTERNS, atr: 1.5,
      candles: [structureCandle(21, 95)], allowConfirmed: true,
    });
    const crab = dets.find((d) => d.patternType === "CRAB")!;
    expect(crab).toBeTruthy();
    expect(crab.prz.convergenceOk).toBe(false);
    expect(crab.eligible).toBe(false);
    expect(crab.referenceOnly).toBe(true);
    expect(crab.lifecycle).not.toBe("CONFIRMED");
    expect(crab.przReversalConfirmed).toBe(false);
  });

  it("CONFIRMED is CLOSED reaction beyond D toward A, not PRZ reversal", () => {
    const pivots = gartleyBullish();
    const dets = evaluateHarmonicCandidate({
      pivots, orientation: "BULLISH", policy: MIF_POLICY_HFM_HARMONIC_PATTERNS, atr: 1,
      candles: [structureCandle(21, 102.20)], allowConfirmed: true,
    });
    const g = dets.find((d) => d.patternType === "GARTLEY")!;
    expect(g.lifecycle).toBe("CONFIRMED");
    expect(g.reactionBasis).toBe("CLOSED_REACTION_BEYOND_D_TOWARD_A");
    expect(g.przReversalConfirmed).toBe(false);
    expect(g.przInteractionObserved).toBe(false);
    const wickOnly = evaluateHarmonicLifecycle({
      ratiosValid: true, structureInvalidated: false, orientation: "BULLISH", pivots, prz: g.prz, atr: 1,
      candles: [{ ...structureCandle(21, 102.14), high: 103.5, close: 102.14 }],
      allowConfirmed: true,
    });
    expect(wickOnly.lifecycle).toBe("FORMING");
  });
});

describe("P11 F001/F004/F005 identity and quality bind", () => {
  it("fails closed on cross-series VALID quality and ignores caller assessment IDs", () => {
    const xau = make("XAUUSD");
    const eur = make("EURUSD");
    const mismatched = har({
      ...eur,
      quality: xau.quality,
    });
    expect(mismatched.status).toBe("BLOCKED");
    expect(mismatched.detections).toHaveLength(0);
    expect(mismatched.blockingCodes).toContain("QUALITY_SERIES_MISMATCH");

    const a = har({ ...eur, assessmentId: "caller-forced-id" });
    const b = har({ ...eur, assessmentId: "another-trace" });
    expect(a.assessmentId).toBe(b.assessmentId);
    expect(a.assessmentId.startsWith("har:")).toBe(true);
    expect(a.assessmentId).not.toBe("caller-forced-id");
    expect(a.traceId).toBe("caller-forced-id");
    expect(a.evidence?.eligible).toBe(false);

    const revised = structuredClone(eur.candles);
    revised[10]!.materialRevisionId += 1;
    expect(har({ ...eur, candles: revised }).assessmentId).not.toBe(a.assessmentId);
  });

  it("does not treat unbound RETROSPECTIVE geometry as LIVE eligible capability", () => {
    const few = Array.from({ length: 12 }, (_, i) => base({
      providerSymbol: "XAUUSD", timeframe: "H1", openTimeSec: T0 + i * STEP, closeTimeSec: T0 + (i + 1) * STEP,
      open: 100, high: 101, low: 99, close: 100, tickVolume: 1, realVolume: null, collapsedVolume: null,
      volumeType: "tick", spread: null, candleState: "CLOSED", priceBasis: "bid", timebase: "BROKER_SERVER",
      timezoneOffsetSec: null, brokerTimestampSec: T0 + i * STEP, receivedAt: null, availableAt: null,
      availabilityStatus: "KNOWN", sourceDialect: "hfm.historical-bar", sourceProvenance: "test",
      sourceMode: "HISTORICAL", sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] },
      instrument: null,
    }));
    const q = integrity({ candles: few, providerSymbol: "XAUUSD", timeframe: "H1", assessmentTimestamp: "2024-01-01T00:00:00.000Z" });
    const out = har({
      candles: few, providerSymbol: "XAUUSD", timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: q },
      assessmentTimestamp: "2024-01-01T00:00:00.000Z",
    });
    expect(out.contractId).toBe("kwizera.mif.harmonic-patterns.v2");
    expect(out.evidence?.eligible).toBe(false);
    expect(applicableHarmonic(out)).toBe(false);
  });
});

describe("P11 F009-F012 consumers", () => {
  it("DTI badge is not object presence; UME FORMING stays NEUTRAL; typed projection exists", () => {
    const x = make();
    const assessment = har(x);
    const dti = mif.assessMifDeepTechnicalIntelligence({
      providerSymbol: "EURUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: x.assessmentTimestamp,
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity: x.quality.assessment,
        harmonic: assessment,
        fibonacci: null,
        marketStructure: null,
        regime: null,
        chartPatterns: null,
        unified: null,
      }],
    } as never);
    expect(dti.capabilityMatrix.harmonicPatterns).toBe("INSUFFICIENT_DATA");
    expect(assessment.detections.every((d) => d.przReversalConfirmed === false)).toBe(true);

    const ume = adaptHarmonicsToEvidence({
      ...assessment,
      detections: [{
        patternType: "GARTLEY", orientation: "BULLISH", lifecycle: "FORMING",
        pivots: gartleyBullish(), ratios: [], allRequiredRatiosPassed: true,
        prz: { low: 102.14, high: 102.445, width: 0.305, widthAtr: 0.3, contributingProjections: [], convergenceOk: true, analyticalReferenceOnly: true },
        geometryFit: 1, detectionIdentity: "d1", eligible: false, referenceOnly: true,
        reactionBasis: "NONE", przReversalConfirmed: false, przInteractionObserved: false, usableUtc: null, geometryId: "g1",
      }],
    } as never);
    expect(ume[0]?.direction).toBe("NEUTRAL");
    expect(projectTypedHarmonicEvidence(assessment)?.limitations.some((l) => /PRZ reversal/i.test(l))).toBe(true);
  });
});

type HarmonicFamily = "GARTLEY" | "BAT" | "BUTTERFLY" | "CRAB" | "SHARK";
const FAMILY_KNOTS: Record<HarmonicFamily, { bull: number[]; bear: number[]; reactionBull: number; reactionBear: number }> = {
  GARTLEY: { bull: [100, 110, 103.82, 106.91, 102.14], bear: [110, 100, 106.18, 103.09, 107.86], reactionBull: 103.20, reactionBear: 106.80 },
  BAT: { bull: [100, 110, 105.50, 109.40, 101.14], bear: [110, 100, 104.50, 100.60, 108.86], reactionBull: 102.20, reactionBear: 107.80 },
  BUTTERFLY: { bull: [100, 110, 102.14, 108.03, 95.56], bear: [110, 100, 107.86, 101.97, 114.44], reactionBull: 97.00, reactionBear: 113.00 },
  CRAB: { bull: [100, 110, 103.82, 109.00, 93.82], bear: [110, 100, 106.18, 101.00, 116.18], reactionBull: 95.00, reactionBear: 115.00 },
  SHARK: { bull: [100, 110, 97.00, 120.40, 99.66], bear: [110, 100, 113.00, 89.60, 110.34], reactionBull: 101.00, reactionBear: 109.00 },
};

function independentRatios(x: number, a: number, b: number, c: number, d: number) {
  const xa = Math.abs(a - x);
  const ab = Math.abs(b - a);
  const bc = Math.abs(c - b);
  const cd = Math.abs(d - c);
  const ad = Math.abs(d - a);
  const xc = Math.abs(c - x);
  return { abXa: ab / xa, bcAb: bc / ab, cdBc: cd / bc, adXa: ad / xa, cdXc: cd / xc };
}

function harmonicFractalSeries(
  family: HarmonicFamily,
  symbol: keyof typeof specs = "XAUUSD",
  tf = "H1",
  sign: 1 | -1 = 1,
  evaluation: "HISTORICAL_AS_OF" | "LIVE" = "HISTORICAL_AS_OF",
) {
  const [raw, digits] = specs[symbol];
  const unit = Number("1e-" + digits);
  const origin = raw * unit;
  const xa = symbol === "USDJPY" ? 1 : symbol === "XAUUSD" ? 10 : 0.01;
  const inst = instrument({
    symbol, description: symbol, digits, point: unit, tickSize: unit, catalogVersion: "fixture",
  } as Parameters<typeof instrument>[0]);
  const step = +tf.slice(1) * ({ M: 60, H: 3600, D: 86400, W: 604800 }[tf[0] as "M"]);
  const knots = FAMILY_KNOTS[family];
  const norms = sign === 1 ? knots.bull : knots.bear;
  const toPx = (norm: number) => Number((origin + ((norm - 100) / 10) * xa).toFixed(digits));
  const pivots = norms.map(toPx);
  const reaction = toPx(sign === 1 ? knots.reactionBull : knots.reactionBear);
  const n = 58;
  const pivotIdx = [10, 18, 26, 34, 42];
  const kinds = sign === 1 ? ["LOW", "HIGH", "LOW", "HIGH", "LOW"] as const : ["HIGH", "LOW", "HIGH", "LOW", "HIGH"] as const;
  const pad = Math.max(unit * 8, xa * 0.05);
  const start = sign === 1 ? pivots[0]! + xa * 0.25 : pivots[0]! - xa * 0.25;
  const path = [
    { i: 0, px: start },
    ...pivotIdx.map((i, k) => ({ i, px: pivots[k]! })),
    { i: n - 1, px: reaction },
  ];
  const closeAt = (i: number) => {
    let k = 0;
    while (k + 1 < path.length && path[k + 1]!.i < i) k += 1;
    const a = path[k]!;
    const b = path[Math.min(k + 1, path.length - 1)]!;
    const t = b.i === a.i ? 0 : (i - a.i) / (b.i - a.i);
    return a.px + (b.px - a.px) * Math.min(1, Math.max(0, t));
  };
  const bars = Array.from({ length: n }, (_, i) => {
    const mid = closeAt(i);
    return { open: mid, close: mid, high: mid + pad, low: mid - pad };
  });
  for (let p = 0; p < pivotIdx.length; p++) {
    const i = pivotIdx[p]!;
    const px = pivots[p]!;
    if (kinds[p] === "LOW") {
      bars[i] = { open: px + pad, close: px + pad, high: px + pad * 2, low: px };
    } else {
      bars[i] = { open: px - pad, close: px - pad, high: px, low: px - pad * 2 };
    }
    for (const j of [i - 2, i - 1, i + 1, i + 2]) {
      if (j < 0 || j >= n) continue;
      if (kinds[p] === "LOW") {
        bars[j]!.low = Math.max(bars[j]!.low, px + unit);
        if (bars[j]!.close < bars[j]!.low) bars[j]!.close = bars[j]!.low;
        if (bars[j]!.open < bars[j]!.low) bars[j]!.open = bars[j]!.low;
        if (bars[j]!.high <= bars[j]!.low) bars[j]!.high = bars[j]!.low + pad;
      } else {
        bars[j]!.high = Math.min(bars[j]!.high, px - unit);
        if (bars[j]!.close > bars[j]!.high) bars[j]!.close = bars[j]!.high;
        if (bars[j]!.open > bars[j]!.high) bars[j]!.open = bars[j]!.high;
        if (bars[j]!.low >= bars[j]!.high) bars[j]!.low = bars[j]!.high - pad;
      }
    }
  }
  const candles = bars.map((bar, i) => {
    const openTimeSec = T + i * step;
    const t = openTimeSec + step;
    const px = (v: number) => Number(v.toFixed(digits));
    let high = px(bar.high);
    let low = px(bar.low);
    let open = px(bar.open);
    let close = px(bar.close);
    if (high < Math.max(open, close)) high = px(Math.max(open, close) + unit);
    if (low > Math.min(open, close)) low = px(Math.min(open, close) - unit);
    if (!(high > low)) high = px(low + unit);
    return {
      ...base({
        providerSymbol: symbol, timeframe: tf, openTimeSec, closeTimeSec: t,
        open, close, high, low, tickVolume: 1, realVolume: null, collapsedVolume: null, spread: null,
        timezoneOffsetSec: null, brokerTimestampSec: null, volumeType: "tick", candleState: "CLOSED",
        priceBasis: "bid", timebase: "UTC", receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN",
        sourceDialect: "hfm.historical-bar", sourceProvenance: "controlled-harmonic-fractal", sourceMode: "HISTORICAL",
        sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: inst,
      } as Parameters<typeof base>[0]),
      openTimeUtc: openTimeSec, availableAtUtcSec: t, materialRevisionAvailableAtUtcSec: t,
      materialRevisionId: i + 1, revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN", materialRevisionSource: "SYSTEM_FIRST_SEEN",
    };
  });
  const args = {
    candles, instrument: inst, providerSymbol: symbol, timeframe: tf,
    assessmentTimestamp: iso(T + n * step + 1),
    evaluation,
    catalog: { server: "fixture", version: "fixture", knownAt: iso(T), historical: evaluation !== "LIVE" },
    openSchedule: {
      providerId: "HFM_MT5" as const, providerSymbol: symbol, timeframe: tf, sourceRecordId: "controlled",
      timeDomain: "BROKER_SERVER" as const, coverageStartSec: T, coverageEndSec: T + n * step, knownAtUtcSec: T,
      expectedOpens: candles.map((c) => c.openTimeSec),
    },
    expectedIntervalAuthority: authority,
    currentContext: evaluation === "LIVE" ? pressureCurrentContext(candles, "LIVE", "LIVE") : undefined,
  };
  return {
    ...args,
    quality: { kind: "step1-data-integrity" as const, assessment: integrity(args) },
    intended: { family, pivots, reaction, ratios: independentRatios(pivots[0]!, pivots[1]!, pivots[2]!, pivots[3]!, pivots[4]!) },
  };
}

describe("P11 480-cell controlled matrix", () => {
  const tfs = "M1 M3 M5 M15 M30 H1 H2 H4 H6 H12 D1 W1".split(" ");
  const symbols = Object.keys(specs) as (keyof typeof specs)[];
  const families = ["GARTLEY", "BAT", "BUTTERFLY", "CRAB", "SHARK"] as const;
  it("accounts for 5 families × 12 TF × 4 symbols × 2 orientations without forcing eligibility", { timeout: 180000 }, () => {
    let cells = 0;
    const rows: string[] = ["family,tf,symbol,sign,quality,status,familyHit,lifecycle,convergent,eligible,reasons"];
    for (const family of families) {
      for (const tf of tfs) {
        for (const symbol of symbols) {
          for (const sign of [1, -1] as const) {
            cells += 1;
            const x = harmonicFractalSeries(family, symbol, tf, sign);
            const out = har(x);
            const hit = out.detections.find((d) => d.patternType === family);
            expect(out.providerSymbol).toBe(symbol);
            expect(out.timeframe).toBe(tf);
            expect(out.evidence?.evaluation).toBe("HISTORICAL_AS_OF");
            expect(applicableHarmonic(out)).toBe(false);
            expect(x.quality.assessment.status).toBe("VALID");
            expect(out.qualityRef.status).toBe("VALID");
            expect(out.detections.every((d) => d.eligible !== true || (d.prz.convergenceOk && d.lifecycle === "CONFIRMED"))).toBe(true);
            expect(hit, `${family} ${tf} ${symbol} ${sign} ${out.status} ${out.diagnosticsSummary}`).toBeTruthy();
            expect(hit!.przReversalConfirmed).toBe(false);
            if (family === "SHARK") {
              expect(hit!.prz.convergenceOk).toBe(false);
              expect(hit!.eligible).toBe(false);
              expect(hit!.lifecycle).not.toBe("CONFIRMED");
              expect(out.evidence?.eligible).toBe(false);
            } else {
              expect(hit!.prz.convergenceOk).toBe(true);
              expect(hit!.lifecycle).toBe("CONFIRMED");
              expect(hit!.eligible).toBe(true);
              expect(out.evidence?.eligible).toBe(true);
            }
            rows.push([
              family, tf, symbol, sign, out.qualityRef.status, out.status, hit ? "1" : "0",
              hit?.lifecycle ?? "", hit?.prz.convergenceOk === true ? "1" : "0",
              out.evidence?.eligible === true ? "1" : "0", (out.evidence?.reasons ?? []).join("|"),
            ].join(","));
          }
        }
      }
    }
    expect(cells).toBe(480);
    expect(rows).toHaveLength(481);
    console.log(`P11_MATRIX_CSV\n${rows.join("\n")}`);
  });
});

describe("P11 controlled bound-quality Gartley path", () => {
  it("uses ordinary integrity without forcing VALID and records eligibility honestly", () => {
    const x = harmonicFractalSeries("GARTLEY");
    expect(x.quality.assessment.status === "VALID" || x.quality.assessment.status === "WARNING").toBe(true);
    const ratios = x.intended.ratios;
    expect(Math.abs(ratios.abXa - 0.618) <= 0.04).toBe(true);
    expect(Math.abs(ratios.adXa - 0.786) <= 0.04).toBe(true);
    const out = har(x);
    const swings = out.evidence?.anchors?.filter((a, i, arr) => arr.findIndex((b) => b.swingId === a.swingId) === i) ?? [];
    expect(out.evidence?.evaluation).toBe("HISTORICAL_AS_OF");
    expect(out.qualityRef.inputIdentity).toBe(x.quality.assessment.inputIdentity);
    expect(
      out.detections.map((d) => `${d.patternType}:${d.lifecycle}:${d.prz.convergenceOk}:${d.eligible}`),
      JSON.stringify({
        status: out.status, reasons: out.evidence?.reasons, summary: out.diagnosticsSummary,
        quality: out.qualityRef.status, swings: out.diagnostics, intended: x.intended, anchors: swings,
        detections: out.detections.map((d) => d.pivots.map((p) => `${p.role}:${p.kind}:${p.price}:${p.index}`)),
      }),
    ).toContainEqual(expect.stringMatching(/^GARTLEY:/));
    const g = out.detections.find((d) => d.patternType === "GARTLEY")!;
    expect(g.przReversalConfirmed).toBe(false);
    expect(g.pivots.map((p) => p.price)).toEqual(x.intended.pivots);
    if (g.lifecycle === "CONFIRMED" && g.prz.convergenceOk && out.qualityRef.status === "VALID" && !(out.evidence?.reasons.length)) {
      expect(g.eligible).toBe(true);
      expect(out.evidence?.eligible).toBe(true);
      expect(out.evidence?.graphIdentity).toBeTruthy();
    } else {
      expect(g.eligible).toBe(false);
    }
    const blocked = har({ ...x, graph: null });
    expect(blocked.evidence?.eligible).toBe(false);
  });

  it("LIVE bound Gartley can publish DTI capability only when applicable eligible evidence exists", () => {
    const x = harmonicFractalSeries("GARTLEY", "XAUUSD", "H1", 1, "LIVE");
    const assessment = har(x);
    const ms = mif.assessMifMarketStructure({
      candles: x.candles, providerSymbol: "XAUUSD", timeframe: "H1",
      quality: x.quality, assessmentTimestamp: x.assessmentTimestamp, pointInTimeMode: "strict",
    });
    const dti = mif.assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: x.assessmentTimestamp,
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity: x.quality.assessment,
        harmonic: assessment,
        fibonacci: null,
        marketStructure: ms,
        regime: null,
        chartPatterns: null,
        unified: null,
      }],
    } as never);
    expect(x.quality.assessment.status).toBe("VALID");
    expect(assessment.evidence?.eligible).toBe(true);
    expect(applicableHarmonic(assessment, "XAUUSD", "H1", x.assessmentTimestamp)).toBe(true);
    expect(dti.capabilityMatrix.harmonicPatterns).toBe("REUSED_AND_VERIFIED");
    expect(assessment.detections.every((d) => d.przReversalConfirmed === false)).toBe(true);
  });

  it("publishes causal usable times onto detections and typed consumer evidence", () => {
    const x = harmonicFractalSeries("GARTLEY", "XAUUSD", "H1", 1, "LIVE");
    const assessment = har(x);
    expect(assessment.evidence?.eligible).toBe(true);
    const dAnchor = assessment.evidence?.anchors?.find((a) => a.role === "D");
    expect(dAnchor?.usableUtc).toEqual(expect.any(Number));
    expect(dAnchor?.confirmationCloseUtc).toEqual(expect.any(Number));
    const hit = assessment.detections.find((d) => d.patternType === "GARTLEY" && d.eligible);
    expect(hit?.usableUtc).toBe(dAnchor?.usableUtc);
    expect(hit?.pivots.every((p) => typeof p.usableUtc === "number" && typeof p.confirmationIndex === "number")).toBe(true);
    const typed = projectTypedHarmonicEvidence(assessment);
    expect(typed?.detections[0]?.usableUtc).toBe(dAnchor?.usableUtc);
    expect(typed?.anchors?.find((a) => a.role === "D")?.usableUtc).toBe(dAnchor?.usableUtc);
    expect(typed?.detections[0]?.pivots.every((p) => p.usableUtc != null)).toBe(true);
    const dti = mif.assessMifDeepTechnicalIntelligence({
      providerSymbol: "XAUUSD",
      primaryTimeframe: "H1",
      assessmentTimestamp: x.assessmentTimestamp,
      timeframeBundles: [{
        timeframe: "H1",
        tipCandleState: "CLOSED",
        integrity: x.quality.assessment,
        harmonic: assessment,
        fibonacci: null,
        marketStructure: null,
        regime: null,
        chartPatterns: null,
        unified: null,
      }],
    } as never);
    expect(dti.timeframeSnapshots[0]?.harmonicEvidence?.detections[0]?.usableUtc).toBe(dAnchor?.usableUtc);
  });
});

describe("P11 F008 notes-only harmonic completion withheld", () => {
  it("refuses notes-only CONFIRMED harmonic completion without v2 eligibility", () => {
    const result = mif.mifPatternCompletionDetector.evaluate({
      contextVersion: "1.0.0",
      providerId: "HFM_MT5",
      providerSymbol: "XAUUSD",
      instrument: null,
      assessmentTimestamp: "2024-06-01T12:00:00.000Z",
      timebase: "BROKER_SERVER",
      dataQualityStatus: "VALID",
      availableTimeframeRoles: ["SETUP_DEVELOPMENT", "LOWER_TIMEFRAME_CONFIRMATION", "PRIMARY_DIRECTION"],
      evidence: [{
        evidenceId: "pc.harmonic", family: "HARMONIC_PATTERN", presence: "PRESENT",
        sourceEngine: "test", sourceContractId: "kwizera.mif.harmonic-patterns.v1", sourceContractVersion: "1.0.0",
        sourcePolicyVersion: "1.0.0", sourceAssessmentId: "har.v1", sourceInputIdentity: null,
        timeframe: "H1", timeframeRole: "SETUP_DEVELOPMENT", assessmentTimestamp: "2024-06-01T12:00:00.000Z",
        qualityStatus: "VALID", candleState: "CLOSED",
        notes: "patternType=GARTLEY;patternId=HAR_1;lifecycle=CONFIRMED;orientation=BULLISH;confirm=true;xabcdValid=true;przValid=true;przTouched=false;closeState=CLOSED",
      }],
      evidenceSummary: {
        providerSymbol: "XAUUSD", dataQualityStatus: "VALID", regimeDirection: "UP",
        regimeStructure: "TRENDING", regimeVolatility: "NORMAL",
        availableTimeframeRoles: ["SETUP_DEVELOPMENT", "LOWER_TIMEFRAME_CONFIRMATION"],
        evidence: [],
      },
      placesOrders: false, mutatesBroker: false, acceptsForExecution: false,
      doesNotApproveAiReasoning: true, analyticalDetectionContextOnly: true,
    } as never);
    expect(result.candidate).toBeNull();
  });
});

describe("P11 production series typed delivery", () => {
  it("binds harmonic authority on the product series path and keeps OD non-persistent", () => {
    const x = make();
    const result = mif.runMifHfmOpportunityPipelineFromSeries({
      ...x, primaryTimeframe: "H1", timeframes: ["H1"],
      fibCatalog: { ...x.catalog, historical: false },
      series: [{ timeframe: "H1", bars: [], candles: x.candles, freshness: "LIVE", pressureCurrentContext: pressureCurrentContext(x.candles, "LIVE", "LIVE") }],
    }, { persist: false });
    const snap = result.timeframeSnapshots[0];
    expect(snap?.harmonicEvidence?.assessmentId).toBeTruthy();
    expect(snap?.harmonicEvidence?.limitations.some((l) => /PRZ/i.test(l))).toBe(true);
    const items = assembleEvidenceFromProduction({ result }).items.filter((i) => i.harmonicEvidence);
    if (items.length) {
      expect(items[0]?.harmonicEvidence?.assessmentId).toBe(snap?.harmonicEvidence?.assessmentId);
    }
    const wire = JSON.stringify(mif.buildMifAiReasoningContext({ result }));
    expect(wire).not.toMatch(/guaranteed profit|win probability of \d/i);
    if (/win probability/i.test(wire)) {
      expect(wire).toMatch(/not a win probability|NOT win probability|not win probability|not a trade, win probability/i);
    }
    expect(wire).toMatch(/PRZ reversal|analytical/i);
    void buildHfmUnifiedAiAnalysisInput;
    void gartleyBearish;
    void computePrz;
  });
});

describe("Phase 11 causal publication after D confirmation", () => {
  it.each(["CONFIRMED", "FAILED"] as const)("waits for the CLOSED %s event and its revision", (state) => {
    const x = harmonicFractalSeries("GARTLEY", "XAUUSD", "H1", 1, "LIVE");
    const event = 46;
    const candles = x.candles.map((c, i) => {
      if (i <= 42) return c;
      // Right ties preserve D without a premature reaction.
      const price = i < event ? 2402.14 : state === "FAILED" ? 2400 : 2403;
      const t = c.openTimeSec + 3600 + (i === event ? 75 : 0);
      return { ...c, open: price, close: price, high: price + 1, low: price,
        materialRevisionId: 100 + i, availableAtUtcSec: t, materialRevisionAvailableAtUtcSec: t,
        receivedAt: iso(t), availableAt: iso(t) };
    });
    const args = { ...x, candles, currentContext: pressureCurrentContext(candles, "LIVE", "LIVE") };
    const quality = { ...x.quality, assessment: integrity(args) };
    expect(quality.assessment.status).toBe("VALID");
    const assessment = har({ ...args, quality });
    const hit = assessment.detections.find((d) => d.patternType === "GARTLEY")!;
    expect(hit.lifecycle).toBe(state);
    expect(hit.eligible).toBe(state === "CONFIRMED");
    const expected = candles[event]!.materialRevisionAvailableAtUtcSec;
    expect(hit.pivots.find((p) => p.role === "D")?.usableUtc).toBe(candles[44]!.openTimeSec + 3600);
    expect(hit.usableUtc).toBe(expected);
    expect(projectTypedHarmonicEvidence(assessment)?.detections[0]?.usableUtc).toBe(expected);
  });
});
