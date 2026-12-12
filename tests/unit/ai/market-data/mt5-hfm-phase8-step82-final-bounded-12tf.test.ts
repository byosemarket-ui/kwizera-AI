/**
 * Phase 8 Step 8.2 final bounded — seven-detector × twelve-timeframe matrix + sliding windows.
 * Independent expected geometry (not from detector under test).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PATTERN_PARAMS,
  matchBearishEngulfing,
  matchBullishEngulfing,
  matchDoji,
  matchEveningStar,
  matchHammer,
  matchMorningStar,
  matchShootingStar,
  type PatternCandle,
} from "../../../../ai/forex-patterns/index.js";
import {
  assessMifCandlestickPatterns,
  assessMifDataIntegrity,
  baseCanonicalCandle,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";

const T0 = 1_700_000_000;
const TFS = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
const INTERVAL: Record<(typeof TFS)[number], number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800,
  H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200,
  D1: 86400, W1: 604800,
};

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

function pc(o: number, h: number, l: number, c: number): PatternCandle {
  return { time: T0, open: o, high: h, low: l, close: c, isClosed: true, closed: true };
}

describe("P8-S82 final bounded 12TF seven-detector matrix", () => {
  it("independent oracles for A–E geometry fixtures", () => {
    // A bullish
    const a = pc(102, 110, 100, 108);
    expect(a.high - a.low).toBe(10);
    expect(a.close - a.open).toBe(6);
    expect(Math.abs(a.close - a.open)).toBe(6);
    expect(a.high - Math.max(a.open, a.close)).toBe(2);
    expect(Math.min(a.open, a.close) - a.low).toBe(2);
    // B bearish mirror
    const b = pc(108, 110, 100, 102);
    expect(b.close - b.open).toBe(-6);
    expect((b.close - b.low) / (b.high - b.low)).toBe(0.2);
    // C zero body
    const c = pc(105, 110, 100, 105);
    expect(Math.abs(c.close - c.open)).toBe(0);
    expect(c.high - c.close).toBe(5);
    // D long lower — not hammer under defaults (upper/body = 1 > 0.5)
    const d = pc(108, 110, 90, 109);
    expect(matchHammer(d, DEFAULT_PATTERN_PARAMS)).toBeNull();
    // E long upper — not shooting star
    const e = pc(92, 110, 90, 91);
    expect(matchShootingStar(e, DEFAULT_PATTERN_PARAMS)).toBeNull();
    // Feasible hammer
    expect(matchHammer(pc(100, 103, 90, 102), DEFAULT_PATTERN_PARAMS)?.patternId).toBe("hammer");
    expect(matchShootingStar(pc(100, 110, 97, 98), DEFAULT_PATTERN_PARAMS)?.patternId).toBe(
      "shooting_star",
    );
  });

  it.each(TFS)("tf=%s — seven pattern families with independent matchers", (tf) => {
    const step = INTERVAL[tf];
    const pad = flatPad(tf, step, 18);
    const tip = pad.length - 1;
    const cases: Array<{
      id: string;
      apply: (s: MifCanonicalCandle[]) => void;
      oracle: () => string | null;
      multi: boolean;
    }> = [
      {
        id: "doji",
        multi: false,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 105, 110, 100, 105.5);
        },
        oracle: () => matchDoji(pc(105, 110, 100, 105.5), DEFAULT_PATTERN_PARAMS)?.patternId ?? null,
      },
      {
        id: "hammer",
        multi: false,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 100, 103, 90, 102);
        },
        oracle: () => matchHammer(pc(100, 103, 90, 102), DEFAULT_PATTERN_PARAMS)?.patternId ?? null,
      },
      {
        id: "shooting_star",
        multi: false,
        apply: (s) => {
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 100, 110, 97, 98);
        },
        oracle: () =>
          matchShootingStar(pc(100, 110, 97, 98), DEFAULT_PATTERN_PARAMS)?.patternId ?? null,
      },
      {
        id: "bullish_engulfing",
        multi: true,
        apply: (s) => {
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 108, 110, 100, 102);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 101, 110, 100, 109);
        },
        oracle: () =>
          matchBullishEngulfing(
            pc(108, 110, 100, 102),
            pc(101, 110, 100, 109),
            DEFAULT_PATTERN_PARAMS,
          )?.patternId ?? null,
      },
      {
        id: "bearish_engulfing",
        multi: true,
        apply: (s) => {
          // Prior bullish body 101–109; current bearish body 100–110 fully contains.
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 101, 110, 100, 109);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 110, 111, 99, 100);
        },
        oracle: () =>
          matchBearishEngulfing(
            pc(101, 110, 100, 109),
            pc(110, 111, 99, 100),
            DEFAULT_PATTERN_PARAMS,
          )?.patternId ?? null,
      },
      {
        id: "morning_star",
        multi: true,
        apply: (s) => {
          // First bearish substantial; small middle; third bullish closing >= first midpoint.
          s[tip - 2] = mkCandle(tf, s[tip - 2]!.openTimeSec, step, 110, 112, 100, 101);
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 102, 104, 101, 103);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 103, 112, 102, 111);
        },
        oracle: () =>
          matchMorningStar(
            pc(110, 112, 100, 101),
            pc(102, 104, 101, 103),
            pc(103, 112, 102, 111),
            DEFAULT_PATTERN_PARAMS,
          )?.patternId ?? null,
      },
      {
        id: "evening_star",
        multi: true,
        apply: (s) => {
          s[tip - 2] = mkCandle(tf, s[tip - 2]!.openTimeSec, step, 100, 112, 99, 111);
          s[tip - 1] = mkCandle(tf, s[tip - 1]!.openTimeSec, step, 109, 111, 108, 110);
          s[tip] = mkCandle(tf, s[tip]!.openTimeSec, step, 109, 110, 99, 100);
        },
        oracle: () =>
          matchEveningStar(
            pc(100, 112, 99, 111),
            pc(109, 111, 108, 110),
            pc(109, 110, 99, 100),
            DEFAULT_PATTERN_PARAMS,
          )?.patternId ?? null,
      },
    ];

    for (const c of cases) {
      const series = flatPad(tf, step, 18);
      c.apply(series);
      const expected = c.oracle();
      expect(expected, `${tf}/${c.id} oracle`).toBe(c.id);
      const cutoff = new Date((series[tip]!.availableAtUtcSec! + 30) * 1000).toISOString();
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: withQuality(series, tf, cutoff),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
      });
      if (tf === "D1" || tf === "W1") {
        expect(a.withholdingReasons.join(" "), `${tf}/${c.id}`).toMatch(/UNKNOWN_CONTINUITY/);
        if (c.multi) {
          expect(a.currentPatternIds, `${tf}/${c.id}`).not.toContain(c.id);
        }
      } else {
        expect(a.currentPatternIds, `${tf}/${c.id}`).toContain(c.id);
        const ev = a.detections.find((d) => d.patternId === c.id);
        expect(ev?.dependencyRevisionKeys.length, `${tf}/${c.id}`).toBeGreaterThanOrEqual(
          c.multi ? 2 : 1,
        );
        expect(ev?.geometry?.range, `${tf}/${c.id}`).toEqual(expect.any(Number));
        expect(ev?.patternEventIdentity, `${tf}/${c.id}`).toBeTruthy();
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
    expect(full.currentPatternIds).toContain("morning_star");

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
    expect(after.currentPatternIds).not.toContain("morning_star");
  });
});
