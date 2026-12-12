/**
 * Phase 8 Step 8.2 — Candlestick patterns (A8) strict admission, Charts typed evidence,
 * production UMEP projection, geometry v1.1 oracles.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PATTERN_PARAMS,
  RULE_VERSION,
  matchHammer,
  matchShootingStar,
  type PatternCandle,
} from "../../../../ai/forex-patterns/index.js";
import { buildTypedStructuralEvidenceFromChartsSnapshot } from "../../../../ai/market-data/mt5-hfm/analysis/reasoning/structural-evidence-from-snapshot.js";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine.js";
import {
  MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION,
  MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION,
  assessMifCandlestickPatterns,
  assessMifDataIntegrity,
  adaptCandlestickPatternsToEvidence,
  baseCanonicalCandle,
  buildTypedCandlestickPatternsEvidence,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index.js";

const T0 = 1_700_000_000;
const STEP = 3600;
const ASSESSMENT_TS = "2026-12-01T12:00:00.000Z";

function candle(
  index: number,
  high: number,
  low: number,
  close: number,
  state: "CLOSED" | "FORMING" = "CLOSED",
  open?: number,
  tf = "H1",
): MifCanonicalCandle {
  const openTimeSec = T0 + index * STEP;
  const o = open ?? (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: tf,
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open: o,
    high,
    low,
    close,
    tickVolume: 100,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: state,
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: 0,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((openTimeSec + STEP) * 1000).toISOString(),
    availableAtUtcSec: openTimeSec + STEP,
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

function barsForTf(tf: string, n = 80): HfmHistoricalBar[] {
  const step =
    tf === "H4" ? 14400
      : tf === "H1" ? 3600
        : tf === "M15" ? 900
          : 300;
  const out: HfmHistoricalBar[] = [];
  for (let i = 0; i < n; i++) {
    const base = 2000 + i * 0.35;
    const close = base + (i % 7 === 3 ? 0.8 : 0);
    const open = close - 0.15;
    const high = Math.max(open, close) + 0.4;
    const low = Math.min(open, close) - 0.4;
    const openTime = T0 + i * step;
    out.push({
      time: openTime,
      open,
      high,
      low,
      close,
      tickVolume: 10 + i,
      realVolume: null,
      spread: 2,
      validationStatus: "ok",
      provenance: "native",
      brokerOpenTime: openTime,
      openTimeUtc: openTime,
      brokerUtcOffsetSec: 0,
      timestampNormalizationStatus: "NORMALIZED",
      timestampNormalizationReason: "fixture_utc",
      timestampSource: "mt5_copyrates",
      offsetObservedAtGmtSec: null,
      offsetObservedAtBrokerSec: null,
      offsetTrust: "TRUSTED_HISTORICAL",
      timestampObservedAt: null,
    });
  }
  return out;
}

function flatSeries(n = 30): MifCanonicalCandle[] {
  const out: MifCanonicalCandle[] = [];
  for (let i = 0; i < n; i++) {
    const base = 2000 + i * 0.1;
    out.push(candle(i, base + 0.5, base - 0.5, base + 0.05, "CLOSED", base));
  }
  return out;
}

function withQuality(series: MifCanonicalCandle[], tf = "H1") {
  const assessment = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: tf,
    assessmentTimestamp: ASSESSMENT_TS,
  });
  return { kind: "step1-data-integrity" as const, assessment };
}

function toPatternCandle(c: MifCanonicalCandle): PatternCandle {
  return {
    time: c.openTimeSec,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close,
    isClosed: c.candleState === "CLOSED",
    closed: c.candleState === "CLOSED",
  };
}

describe("Phase 8 Step 8.2 — candlestick patterns A8", () => {
  it("exposes RULE_VERSION candlestick-patterns-v1.1 and contract 1.1.0", () => {
    expect(RULE_VERSION).toBe("candlestick-patterns-v1.1");
    expect(MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION).toBe("1.1.0");
    expect(MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION).toBe("1.1.0");
  });

  it("geometry oracle: hammer matches; zero-body hammer and shooting star rejected (v1.1)", () => {
    const hammerPc: PatternCandle = {
      time: T0,
      open: 100,
      high: 100.6,
      low: 98,
      close: 100.5,
      isClosed: true,
      closed: true,
    };
    expect(matchHammer(hammerPc, DEFAULT_PATTERN_PARAMS)?.patternId).toBe("hammer");
    const zeroBody: PatternCandle = {
      time: T0 + 1,
      open: 100,
      high: 101,
      low: 99,
      close: 100,
      isClosed: true,
      closed: true,
    };
    expect(matchHammer(zeroBody, DEFAULT_PATTERN_PARAMS)).toBeNull();
    expect(matchShootingStar(zeroBody, DEFAULT_PATTERN_PARAMS)).toBeNull();
  });

  it("assessMifCandlestickPatterns uses HFM_MT5 and hammer at closed tip", () => {
    const series = flatSeries(25);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const q = withQuality(series);
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: ASSESSMENT_TS,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.providerId).toBe("HFM_MT5");
    expect(a.ruleVersion).toBe(RULE_VERSION);
    expect(a.currentPatternIds).toContain("hammer");
    expect(a.confirmedEligible).toBe(true);
    expect(a.tipPublicationRole).toBe("CURRENT_CONFIRMED_CLOSED");

    const oracle = matchHammer(toPatternCandle(series[tip]!), DEFAULT_PATTERN_PARAMS);
    expect(oracle).not.toBeNull();
    const typed = buildTypedCandlestickPatternsEvidence(a);
    expect(typed.presence).toBe("PRESENT_CONFIRMED");
    expect(typed.analyticalEligible).toBe(true);
    expect(typed.geometryInterpretation).toBe("GEOMETRY_ONLY");
  });

  it("separates historical-only patterns from current tip", () => {
    const series = flatSeries(28);
    const histIdx = series.length - 3;
    const histBase = 2000 + histIdx * 0.1;
    series[histIdx] = candle(histIdx, histBase + 0.6, histBase - 2, histBase + 0.5, "CLOSED", histBase);
    const tipIdx = series.length - 1;
    const tipBase = 2000 + tipIdx * 0.1;
    series[tipIdx] = candle(
      tipIdx,
      tipBase + 0.5,
      tipBase - 0.45,
      tipBase + 0.4,
      "CLOSED",
      tipBase,
    );
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.historicalPatternIds).toContain("hammer");
    expect(a.currentPatternIds).not.toContain("hammer");
    expect(a.tipPublicationRole).toBe("HISTORICAL");
    const typed = buildTypedCandlestickPatternsEvidence(a);
    expect(typed.presence).toBe("PRESENT_HISTORICAL");
  });

  it("strict admission refuses missing assessmentTimestamp cutoff", () => {
    const series = flatSeries(20);
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      requireAsOfApplicability: true,
      admissionMode: "strict",
    });
    expect(a.status).toBe("INSUFFICIENT_DATA");
    expect(a.withholdingReasons).toContain("STRICT_REQUIRES_EXPLICIT_CUTOFF");
    expect(a.ruleVersion).toBeNull();
  });

  it("DEGRADED quality withholds confirmed eligibility", () => {
    const series = flatSeries(22);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const integrity = assessMifDataIntegrity({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      assessmentTimestamp: ASSESSMENT_TS,
    });
    const degraded = { ...integrity, status: "DEGRADED" as const };
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: degraded },
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
    });
    expect(a.status).toBe("DEGRADED");
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipPublicationRole).toBe("WITHHELD");
    const typed = buildTypedCandlestickPatternsEvidence(a);
    expect(typed.presence).toBe("WITHHELD");
  });

  it("adaptCandlestickPatternsToEvidence maps tip times from availableAtUtcSec", () => {
    const series = flatSeries(18);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
    });
    expect(a.tipAvailableAtUtcSec).toEqual(expect.any(Number));
    const ume = adaptCandlestickPatternsToEvidence(a);
    expect(ume.evidenceType).toBe("CANDLESTICK_PATTERN");
    expect(ume.candleStatus).toBe("CLOSED");
    expect(ume.observedAt).toBe(
      new Date(a.tipAvailableAtUtcSec! * 1000).toISOString(),
    );
    expect(ume.provenance?.sourceFingerprint).toBeTruthy();
    expect(ume.measurements?.find((m) => m.id === "geometryInterpretation")?.value).toBe(
      "GEOMETRY_ONLY",
    );
  });

  it("Charts snapshot path returns typedCandlestickPatterns (null when series absent)", () => {
    const empty = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: {
        snapshotId: "s-empty",
        symbol: "XAUUSD",
        capturedAt: ASSESSMENT_TS,
        timeframes: {},
      } as never,
    });
    expect(empty.typedCandlestickPatterns).toBeNull();

    const series = flatSeries(35);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const historical = series.map((c) => ({
      timestamp: c.openTimeSec,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      tickVolume: c.tickVolume,
      realVolume: c.realVolume,
    }));
    const built = buildTypedStructuralEvidenceFromChartsSnapshot({
      snapshot: {
        snapshotId: "s-h1",
        symbol: "XAUUSD",
        capturedAt: ASSESSMENT_TS,
        quote: { symbol: "XAUUSD", freshness: "LIVE", marketSessionState: "OPEN" },
        timeframes: {
          H1: {
            timeframe: "H1",
            symbol: "XAUUSD",
            historical,
            current: null,
            freshness: "LIVE",
            validationStatus: "ok",
          },
        },
      } as never,
      assessmentTimestamp: ASSESSMENT_TS,
    });
    expect(built.typedCandlestickPatterns).toBeTruthy();
    expect(built.typedCandlestickPatterns?.producerContractVersion).toBe("1.1.0");
    expect(built.typedCandlestickPatterns?.ruleVersion).toBe(RULE_VERSION);
  });

  it("production pipeline invokes UMEP candlestick adapter on primary TF", () => {
    const result = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      timeframes: ["H4", "H1", "M15"],
      assessmentTimestamp: "2024-01-15T12:00:00.000Z",
      series: ["H4", "H1", "M15"].map((timeframe) => ({
        timeframe,
        bars: barsForTf(timeframe, 80),
        freshness: "LIVE",
        source: "HFM_MT5",
        newestTimestampSec: T0 + 79 * 3600,
      })),
    });
    expect(result.umeCandlestickPatternsEvidence).toBeTruthy();
    expect(result.umeCandlestickPatternsEvidence?.sourceEngine).toBe("mif-candlestick-patterns");
    const ref = result.evidenceRefs?.find((r) => r.evidenceId === "ume.candlestick_patterns");
    expect(ref?.notes).toMatch(/umeEvidenceId=/);
    expect(ref?.notes).toMatch(/sourceFingerprint=/);
  });

  it("DTI capability documents candlestickPatterns IMPLEMENTED", () => {
    const dtiPath = path.join(
      process.cwd(),
      "ai",
      "market-data",
      "mt5-hfm",
      "mif",
      "analysis",
      "deep-technical-intelligence",
      "assess-deep-technical-intelligence.ts",
    );
    const src = readFileSync(dtiPath, "utf8");
    expect(src).toMatch(/candlestickPatterns:\s*"IMPLEMENTED"/);
  });

  it("twelve-timeframe synthetic hammer tip (SYNTHETIC_TIMEFRAME)", () => {
    const tfs = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
    const interval: Record<string, number> = {
      M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800,
      H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200,
      D1: 86400, W1: 604800,
    };
    for (const tf of tfs) {
      const step = interval[tf]!;
      const series: MifCanonicalCandle[] = [];
      for (let i = 0; i < 20; i++) {
        const openTimeSec = T0 + i * step;
        const base = 2000 + i * 0.1;
        const isTip = i === 19;
        series.push(baseCanonicalCandle({
          providerSymbol: "XAUUSD",
          timeframe: tf,
          openTimeSec,
          closeTimeSec: openTimeSec + step,
          open: isTip ? 100 : base,
          high: isTip ? 103 : base + 0.5,
          low: isTip ? 90 : base - 0.5,
          close: isTip ? 102 : base + 0.05,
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
        }));
      }
      const tipAvail = series[series.length - 1]!.availableAtUtcSec!;
      const cutoff = new Date(tipAvail * 1000).toISOString();
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: tf,
        quality: withQuality(series, tf),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
      });
      expect(a.providerId, tf).toBe("HFM_MT5");
      // D1/W1: admission marks UNKNOWN_CONTINUITY (no invented broker calendar) — withhold confirmed.
      if (tf === "D1" || tf === "W1") {
        expect(a.withholdingReasons.join(" "), tf).toMatch(/UNKNOWN_CONTINUITY/);
        expect(a.confirmedEligible, tf).toBe(false);
      } else {
        expect(a.currentPatternIds, tf).toContain("hammer");
      }
    }
  });

  it("causal replay: historical prefix equals prefix+future at same cutoff", () => {
    const prefix = flatSeries(22);
    const tip = prefix.length - 1;
    const base = 2000 + tip * 0.1;
    prefix[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const tipAvail = prefix[tip]!.availableAtUtcSec!;
    const cutoff = new Date(tipAvail * 1000).toISOString();
    const future = [
      ...prefix,
      candle(tip + 1, base + 3, base + 1, base + 2.5, "CLOSED", base + 1.5),
    ];
    const a1 = assessMifCandlestickPatterns({
      candles: prefix,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(prefix),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
    });
    const a2 = assessMifCandlestickPatterns({
      candles: future,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(future),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
    });
    expect(a1.currentPatternIds).toEqual(a2.currentPatternIds);
    expect(a1.sourceObservationRevisionKey).toBe(a2.sourceObservationRevisionKey);
    expect(a1.currentPatternIds).toContain("hammer");
  });

  it("invalid policy NaN is blocked", () => {
    const series = flatSeries(12);
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
      params: { dojiBodyMaxRatio: Number.NaN },
    });
    expect(a.status).toBe("BLOCKED");
    expect(a.diagnosticsSummary).toMatch(/invalid_policy/);
  });
});