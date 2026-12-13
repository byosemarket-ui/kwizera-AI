/**
 * Phase 8 Step 8.2 final bounded — seven-detector × twelve-timeframe matrix + sliding windows.
 * Independent expected geometry (hand-derived oracles — not forex-patterns matchers).
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_PATTERN_PARAMS } from "../../../../ai/forex-patterns/index.js";
import {
  assessMifCandlestickPatterns,
  assessMifDataIntegrity,
  baseCanonicalCandle,
  type MifCanonicalCandle,
  type MifCandlestickGeometryMeasurements,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { computeObservationRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/observation-identity.js";

const T0 = 1_700_000_000;
const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
const INTERVAL: Record<(typeof TFS)[number], number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800,
  H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200,
  D1: 86400, W1: 604800,
};
const P = DEFAULT_PATTERN_PARAMS;

type Ohlc = { open: number; high: number; low: number; close: number };

function oracleGeometry(o: number, h: number, l: number, c: number): MifCandlestickGeometryMeasurements {
  const body = Math.abs(c - o);
  const range = h - l;
  const signedBody = c - o;
  const upperWick = h - Math.max(o, c);
  const lowerWick = Math.min(o, c) - l;
  return {
    open: o,
    high: h,
    low: l,
    close: c,
    body,
    range,
    signedBody,
    upperWick,
    lowerWick,
    bodyToRange: range > 0 ? body / range : null,
    closeLocation: range > 0 ? (c - l) / range : null,
  };
}

function bodyRatio(g: Ohlc): number {
  const r = g.high - g.low;
  return r > 0 ? Math.abs(g.close - g.open) / r : Number.POSITIVE_INFINITY;
}

function expectGeometryClose(
  assessor: MifCandlestickGeometryMeasurements | null | undefined,
  oracle: MifCandlestickGeometryMeasurements,
): void {
  expect(assessor?.body).toBeCloseTo(oracle.body, 8);
  expect(assessor?.range).toBeCloseTo(oracle.range, 8);
  expect(assessor?.lowerWick).toBeCloseTo(oracle.lowerWick, 8);
  expect(assessor?.upperWick).toBeCloseTo(oracle.upperWick, 8);
}

function oracleExpectsFixture(patternId: string, fixture: Ohlc | Ohlc[]): boolean {
  switch (patternId) {
    case "doji": {
      const g = fixture as Ohlc;
      return bodyRatio(g) <= P.dojiBodyMaxRatio && g.high > g.low;
    }
    case "hammer": {
      const g = fixture as Ohlc;
      const m = oracleGeometry(g.open, g.high, g.low, g.close);
      if (m.body <= 0 || m.range <= 0) return false;
      return (
        m.body / m.range <= P.hammerBodyMaxRatio
        && m.lowerWick >= P.hammerLowerWickMinRatio * m.body
        && m.upperWick <= P.hammerUpperWickMaxRatio * m.body
      );
    }
    case "shooting_star": {
      const g = fixture as Ohlc;
      const m = oracleGeometry(g.open, g.high, g.low, g.close);
      if (m.body <= 0 || m.range <= 0) return false;
      return (
        m.body / m.range <= P.shootingStarBodyMaxRatio
        && m.upperWick >= P.shootingStarUpperWickMinRatio * m.body
        && m.lowerWick <= P.shootingStarLowerWickMaxRatio * m.body
      );
    }
    case "bullish_engulfing": {
      const [p, c] = fixture as Ohlc[];
      const pm = oracleGeometry(p.open, p.high, p.low, p.close);
      const cm = oracleGeometry(c.open, c.high, c.low, c.close);
      if (pm.signedBody >= 0 || cm.signedBody <= 0) return false;
      const pLo = Math.min(p.open, p.close);
      const pHi = Math.max(p.open, p.close);
      const cLo = Math.min(c.open, c.close);
      const cHi = Math.max(c.open, c.close);
      return (
        cLo <= pLo
        && cHi >= pHi
        && pm.body / pm.range >= P.engulfingMinBodyRatio
        && cm.body / cm.range >= P.engulfingMinBodyRatio
      );
    }
    case "bearish_engulfing": {
      const [p, c] = fixture as Ohlc[];
      const pm = oracleGeometry(p.open, p.high, p.low, p.close);
      const cm = oracleGeometry(c.open, c.high, c.low, c.close);
      if (pm.signedBody <= 0 || cm.signedBody >= 0) return false;
      const pLo = Math.min(p.open, p.close);
      const pHi = Math.max(p.open, p.close);
      const cLo = Math.min(c.open, c.close);
      const cHi = Math.max(c.open, c.close);
      return (
        cLo <= pLo
        && cHi >= pHi
        && pm.body / pm.range >= P.engulfingMinBodyRatio
        && cm.body / cm.range >= P.engulfingMinBodyRatio
      );
    }
    case "morning_star": {
      const [a, b, c] = fixture as Ohlc[];
      const am = oracleGeometry(a.open, a.high, a.low, a.close);
      const bm = oracleGeometry(b.open, b.high, b.low, b.close);
      const cm = oracleGeometry(c.open, c.high, c.low, c.close);
      const mid = (a.open + a.close) / 2;
      return (
        am.signedBody < 0
        && am.body / am.range >= P.engulfingMinBodyRatio
        && bm.body / bm.range <= P.starMiddleBodyMaxRatio
        && cm.signedBody > 0
        && c.close >= mid
      );
    }
    case "evening_star": {
      const [a, b, c] = fixture as Ohlc[];
      const am = oracleGeometry(a.open, a.high, a.low, a.close);
      const bm = oracleGeometry(b.open, b.high, b.low, b.close);
      const cm = oracleGeometry(c.open, c.high, c.low, c.close);
      const mid = (a.open + a.close) / 2;
      return (
        am.signedBody > 0
        && am.body / am.range >= P.engulfingMinBodyRatio
        && bm.body / bm.range <= P.starMiddleBodyMaxRatio
        && cm.signedBody < 0
        && c.close <= mid
      );
    }
    default:
      return false;
  }
}

function mkCandle(
  tf: string,
  openTimeSec: number,
  step: number,
  o: number,
  h: number,
  l: number,
  c: number,
): MifCanonicalCandle {
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    closeTimeSec: openTimeSec + step,
    open: o,
    high: h,
    low: l,
    close: c,
    tickVolume: 100,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: 0,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + step) * 1000).toISOString(),
    availableAtUtcSec: openTimeSec + step,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "fixture",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
    openTimeUtc: openTimeSec,
    brokerUtcOffsetSec: 0,
    timestampNormalizationStatus: "NORMALIZED",
  });
}

function flatPad(tf: string, step: number, n: number): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const t = T0 + i * step;
    const base = 2000 + i * 0.05;
    out.push(mkCandle(tf, t, step, base, base + 0.4, base - 0.4, base + 0.05));
  }
  return out;
}

function withQuality(series: MifCanonicalCandle[], tf: string, cutoff: string) {
  return {
    kind: "step1-data-integrity" as const,
    assessment: assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      assessmentTimestamp: cutoff,
    }),
  };
}

function detectionAtTipOpen(
  a: ReturnType<typeof assessMifCandlestickPatterns>,
  patternId: string,
  tipOpenSec: number,
) {
  return a.detections.find(
    (d) =>
      d.patternId === patternId && d.candleTimes[d.candleTimes.length - 1] === tipOpenSec,
  );
}

describe("P8-S82 final bounded 12TF seven-detector matrix", () => {
  it("independent oracles for A–E geometry fixtures", () => {
    const a = oracleGeometry(102, 110, 100, 108);
    expect(a.range).toBe(10);
    expect(a.body).toBe(6);
    expect(a.upperWick).toBe(2);
    expect(a.lowerWick).toBe(2);
    const b = oracleGeometry(108, 110, 100, 102);
    expect(b.closeLocation).toBeCloseTo(0.2);
    const c = oracleGeometry(105, 110, 100, 105);
    expect(c.body).toBe(0);
    expect(c.upperWick).toBe(5);
    const d = oracleGeometry(108, 110, 90, 109);
    expect(oracleExpectsFixture("hammer", { open: d.open, high: d.high, low: d.low, close: d.close })).toBe(
      false,
    );
    const e = oracleGeometry(92, 110, 90, 91);
    expect(
      oracleExpectsFixture("shooting_star", { open: e.open, high: e.high, low: e.low, close: e.close }),
    ).toBe(false);
    expect(
      oracleExpectsFixture("hammer", { open: 100, high: 103, low: 90, close: 102 }),
    ).toBe(true);
    expect(
      oracleExpectsFixture("shooting_star", { open: 100, high: 110, low: 97, close: 98 }),
    ).toBe(true);
  });

  it.each(TFS)("tf=%s — seven pattern families with independent matchers", (tf) => {
    const step = INTERVAL[tf];
    const tip = 17;
    const cases: Array<{
      id: string;
      apply: (s: MifCanonicalCandle[]) => Ohlc | Ohlc[];
      depCount: 1 | 2 | 3;
    }> = [
      {
        id: "doji",
        depCount: 1,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 105, 110, 100, 105.5);
          return { open: 105, high: 110, low: 100, close: 105.5 };
        },
      },
      {
        id: "hammer",
        depCount: 1,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 100, 103, 90, 102);
          return { open: 100, high: 103, low: 90, close: 102 };
        },
      },
      {
        id: "shooting_star",
        depCount: 1,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 100, 110, 97, 98);
          return { open: 100, high: 110, low: 97, close: 98 };
        },
      },
      {
        id: "bullish_engulfing",
        depCount: 2,
        apply: (s) => {
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 108, 110, 100, 102);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 101, 110, 100, 109);
          return [
            { open: 108, high: 110, low: 100, close: 102 },
            { open: 101, high: 110, low: 100, close: 109 },
          ];
        },
      },
      {
        id: "bearish_engulfing",
        depCount: 2,
        apply: (s) => {
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 101, 110, 100, 109);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 110, 111, 99, 100);
          return [
            { open: 101, high: 110, low: 100, close: 109 },
            { open: 110, high: 111, low: 99, close: 100 },
          ];
        },
      },
      {
        id: "morning_star",
        depCount: 3,
        apply: (s) => {
          s[tip - 2] = mkCandle(tf, s[tip - 2]!.openTimeSec, step, 110, 112, 100, 101);
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 102, 104, 101, 103);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 103, 112, 102, 111);
          return [
            { open: 110, high: 112, low: 100, close: 101 },
            { open: 102, high: 104, low: 101, close: 103 },
            { open: 103, high: 112, low: 102, close: 111 },
          ];
        },
      },
      {
        id: "evening_star",
        depCount: 3,
        apply: (s) => {
          s[tip - 2] = mkCandle(tf, s[tip - 2]!.openTimeSec, step, 100, 112, 99, 111);
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 109, 111, 108, 110);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 109, 110, 99, 100);
          return [
            { open: 100, high: 112, low: 99, close: 111 },
            { open: 109, high: 111, low: 108, close: 110 },
            { open: 109, high: 110, low: 99, close: 100 },
          ];
        },
      },
    ];

    for (const c of cases) {
      const series = flatPad(tf, step, 18);
      const fixture = c.apply(series);
      expect(oracleExpectsFixture(c.id, fixture), `${tf}/${c.id} oracle`).toBe(true);
      const cutoff = new Date((series[tip]!.availableAtUtcSec! + 30) * 1000).toISOString();
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: withQuality(series, tf, cutoff),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
      });
      const tipOpen = series[tip]!.openTimeSec;
      if (tf === "D1" || tf === "W1") {
        expect(a.withholdingReasons.join(" "), `${tf}/${c.id}`).toMatch(/UNKNOWN_CONTINUITY/);
        if (c.depCount > 1) {
          expect(a.currentPatternIds, `${tf}/${c.id}`).not.toContain(c.id);
          expect(a.historicalPatternIds, `${tf}/${c.id}`).not.toContain(c.id);
        }
      } else {
        // As-of without live context: tip geometry is historical, not live-current.
        expect(a.evaluationScope, `${tf}/${c.id}`).toBe("AS_OF_HISTORICAL");
        expect(a.confirmedEligible, `${tf}/${c.id}`).toBe(false);
        expect(a.currentPatternIds, `${tf}/${c.id}`).not.toContain(c.id);
        expect(a.historicalPatternIds, `${tf}/${c.id}`).toContain(c.id);
        const ev = detectionAtTipOpen(a, c.id, tipOpen);
        expect(ev, `${tf}/${c.id} tip-ending detection`).toBeTruthy();
        expect(ev!.publicationRole, `${tf}/${c.id}`).toBe("HISTORICAL");
        expect(ev!.dependencyRevisionKeys.length, `${tf}/${c.id}`).toBe(c.depCount);
        expect(ev!.dependencyGeometries.length, `${tf}/${c.id}`).toBe(c.depCount);
        // Exact canonical revision equality — one key per dependency candle, ordered.
        for (let i = 0; i < c.depCount; i++) {
          const depCandle = series[tip - (c.depCount - 1 - i)]!;
          const expectedKey = computeObservationRevisionKey({
            time: depCandle.openTimeSec,
            open: depCandle.open,
            high: depCandle.high,
            low: depCandle.low,
            close: depCandle.close,
            candleState: depCandle.candleState,
            availableAtUtcSec: depCandle.availableAtUtcSec ?? null,
            availableAt: depCandle.availableAt ?? null,
            openTimeUtc: (depCandle as { openTimeUtc?: number | null }).openTimeUtc ?? null,
            brokerUtcOffsetSec: (depCandle as { brokerUtcOffsetSec?: number | null }).brokerUtcOffsetSec ?? null,
            timestampNormalizationStatus:
              (depCandle as { timestampNormalizationStatus?: string | null }).timestampNormalizationStatus
              ?? null,
            timebase: depCandle.timebase ?? null,
            providerSymbol: depCandle.providerSymbol ?? null,
            timeframe: depCandle.timeframe ?? null,
          });
          expect(ev!.dependencyRevisionKeys[i], `${tf}/${c.id}/dep${i}`).toBe(expectedKey);
        }
        expect(ev?.patternEventIdentity, `${tf}/${c.id}`).toBeTruthy();
        const tipOhlc = Array.isArray(fixture) ? fixture[fixture.length - 1]! : fixture;
        const oracleTip = oracleGeometry(tipOhlc.open, tipOhlc.high, tipOhlc.low, tipOhlc.close);
        expectGeometryClose(ev?.geometry, oracleTip);
        for (let i = 0; i < ev!.dependencyGeometries.length; i++) {
          const dep = series[tip - (ev!.dependencyGeometries.length - 1 - i)]!;
          const oracleDep = oracleGeometry(dep.open, dep.high, dep.low, dep.close);
          expectGeometryClose(ev!.dependencyGeometries[i], oracleDep);
        }
      }
    }
  });

  it("sliding window: remove middle star candle drops morning_star", () => {
    const tf = "H1";
    const step = 3600;
    const series = flatPad(tf, step, 20);
    const tip = series.length - 1;
    series[tip - 2] = mkCandle(tf, series[tip - 2]!.openTimeSec, step, 110, 111, 100, 101);
    series[tip - 1] = mkCandle(tf, series[tip - 1]!.openTimeSec, step, 101.5, 103, 100.5, 102);
    series[tip] = mkCandle(tf, series[tip]!.openTimeSec, step, 102, 111, 101.5, 109);
    const cutoff = new Date((series[tip]!.availableAtUtcSec! + 30) * 1000).toISOString();
    const full = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      quality: withQuality(series, tf, cutoff),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
    });
    expect(full.historicalPatternIds).toContain("morning_star");
    expect(full.currentPatternIds).not.toContain("morning_star");

    const removed = [...series];
    removed.splice(tip - 1, 1);
    const cut2 = new Date((removed[removed.length - 1]!.availableAtUtcSec! + 30) * 1000).toISOString();
    const after = assessMifCandlestickPatterns({
      candles: removed,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      quality: withQuality(removed, tf, cut2),
      assessmentTimestamp: cut2,
      admissionMode: "strict",
    });
    expect(after.historicalPatternIds).not.toContain("morning_star");
    expect(after.currentPatternIds).not.toContain("morning_star");
  });

  it("replay: future FORMING excluded does not change historical closed results", () => {
    const tf = "H1";
    const step = 3600;
    const prefix = flatPad(tf, step, 22);
    const tip = prefix.length - 1;
    prefix[tip] = mkCandle(tf, prefix[tip]!.openTimeSec, step, 100, 103, 90, 102);
    const tipAvail = prefix[tip]!.availableAtUtcSec!;
    const cutoff = new Date((tipAvail + 30) * 1000).toISOString();
    const closedOnly = assessMifCandlestickPatterns({
      candles: prefix,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      quality: withQuality(prefix, tf, cutoff),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
    });
    const futureOpen = prefix[tip]!.openTimeSec + step * 4;
    const forming = baseCanonicalCandle({
      ...prefix[tip]!,
      openTimeSec: futureOpen,
      closeTimeSec: futureOpen + step,
      openTimeUtc: futureOpen,
      candleState: "FORMING",
      availableAtUtcSec: tipAvail + 60,
      availableAt: new Date((tipAvail + 60) * 1000).toISOString(),
    });
    const withFuture = [...prefix, forming];
    const withFormingRun = assessMifCandlestickPatterns({
      candles: withFuture,
      providerSymbol: "XAUUSD",
      timeframe: tf,
      quality: withQuality(withFuture, tf, cutoff),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
      includeForming: true,
    });
    expect(withFormingRun.currentPatternIds).toEqual(closedOnly.currentPatternIds);
    expect(withFormingRun.tipPublicationRole).toBe(closedOnly.tipPublicationRole);
    const ev = detectionAtTipOpen(withFormingRun, "hammer", prefix[tip]!.openTimeSec);
    expect(ev?.patternEventIdentity).toBe(
      detectionAtTipOpen(closedOnly, "hammer", prefix[tip]!.openTimeSec)?.patternEventIdentity,
    );
  });
});