/**
 * Phase 8 Step 8.2 — Candlestick patterns (A8) strict admission, Charts typed evidence,
 * production UMEP projection, geometry v1.2 oracles.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as numerical from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import * as a7 from "../../../../ai/market-data/mt5-hfm/mif/analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import * as a8 from "../../../../ai/market-data/mt5-hfm/mif/analysis/candlestick-patterns/assess-candlestick-patterns.js";
import * as a9 from "../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/detect-chart-patterns.js";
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
import { MIF_PROVIDER_ID } from "../../../../ai/market-data/mt5-hfm/mif/canonical/types.js";
import { admitFormingTipCandidate } from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";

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

function hammerFormingAfter(series: MifCanonicalCandle[], overrides: Partial<MifCanonicalCandle> = {}) {
  const tip = series[series.length - 1]!;
  const step = tip.closeTimeSec - tip.openTimeSec;
  const openTimeSec = tip.openTimeSec + step;
  const base = tip.close;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    providerId: MIF_PROVIDER_ID,
    timeframe: tip.timeframe,
    openTimeSec,
    closeTimeSec: openTimeSec + step,
    open: base,
    high: base + 0.6,
    low: base - 2,
    close: base + 0.5,
    tickVolume: 100,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: "FORMING",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: 0,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: new Date((tip.availableAtUtcSec! + 10) * 1000).toISOString(),
    availableAtUtcSec: tip.availableAtUtcSec! + 10,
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
    ...overrides,
  });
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
  it("exposes RULE_VERSION candlestick-patterns-v1.2 and contract 1.2.2", () => {
    expect(RULE_VERSION).toBe("candlestick-patterns-v1.2");
    expect(MIF_CANDLESTICK_PATTERNS_CONTRACT_VERSION).toBe("1.2.2");
    expect(MIF_TYPED_CANDLESTICK_PATTERNS_EVIDENCE_CONTRACT_VERSION).toBe("1.2.2");
  });

  it("geometry oracle: hammer matches; zero-body hammer and shooting star rejected (v1.2)", () => {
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
    // As-of without live context: historical geometry, never live-current masquerade.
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
    expect(a.evaluationScope).toBe("AS_OF_HISTORICAL");
    expect(a.currentFresh).toBeNull();
    expect(a.confirmedEligible).toBe(false);
    expect(a.currentPatternIds).not.toContain("hammer");
    expect(a.historicalPatternIds).toContain("hammer");
    expect(a.tipPublicationRole).toBe("HISTORICAL");
    expect(a.limitations.join(" ")).toMatch(/AS_OF_EVALUATION_NOT_LIVE_CURRENT/);

    const oracle = matchHammer(toPatternCandle(series[tip]!), DEFAULT_PATTERN_PARAMS);
    expect(oracle).not.toBeNull();
    const typed = buildTypedCandlestickPatternsEvidence(a);
    expect(typed.presence).toBe("PRESENT_HISTORICAL");
    expect(typed.currentEligible).toBe(false);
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
    // Tip role is current-tip NO_MATCH — historical must not replace current no-match.
    expect(a.tipPublicationRole).toBe("NO_MATCH");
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
    expect(built.typedCandlestickPatterns?.producerContractVersion).toBe("1.2.2");
    expect(built.typedCandlestickPatterns?.ruleVersion).toBe(RULE_VERSION);
  });

  it("carries dated H4 authority into all three production assessments", () => {
    const bars = barsForTf("H4", 80);
    const opens = bars.map(b => b.time);
    const schedule = {
      providerId: "HFM_MT5", providerSymbol: "XAUUSD", timeframe: "H4",
      sourceRecordId: "controlled-HFM-dated-record", timeDomain: "BROKER_SERVER",
      coverageStartSec: opens[0]!, coverageEndSec: opens[79]!,
      knownAtUtcSec: opens[0]! - 1, expectedOpens: opens,
    } as const;
    const pressure = vi.spyOn(a7, "assessMifBuyerSellerPressure");
    const patterns = vi.spyOn(a8, "assessMifCandlestickPatterns");
    const geometry = vi.spyOn(a9, "assessMifChartPatterns");
    const admission = vi.spyOn(numerical, "admitNumericalObservations");
    try {
      runMifHfmOpportunityPipelineFromSeries({
        providerSymbol: "XAUUSD", timeframes: ["H4", "H1", "M15"],
        assessmentTimestamp: new Date((opens[79]! + 14401) * 1000).toISOString(),
        series: ["H4", "H1", "M15"].map(timeframe => ({
          timeframe, bars: timeframe === "H4" ? bars : barsForTf(timeframe, 80),
          openSchedule: timeframe === "H4" ? schedule : undefined,
          freshness: "LIVE", source: "HFM_MT5", newestTimestampSec: opens[79]!,
        })),
      });
      for (const spy of [pressure, patterns, geometry]) {
        expect(spy.mock.calls.some(([input]) => input.openSchedule === schedule)).toBe(true);
        expect(spy.mock.calls.some(([input]) => input.timeframe !== "H4" && input.openSchedule)).toBe(false);
      }
      expect(admission.mock.calls.filter(([input]) => input.openSchedule === schedule).length).toBeGreaterThanOrEqual(3);
    } finally {
      pressure.mockRestore();
      patterns.mockRestore();
      geometry.mockRestore();
      admission.mockRestore();
    }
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
        // As-of replay: tip hammer is historical, not live-current.
        expect(a.historicalPatternIds, tf).toContain("hammer");
        expect(a.currentPatternIds, tf).not.toContain("hammer");
        expect(a.confirmedEligible, tf).toBe(false);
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
    expect(a1.historicalPatternIds).toEqual(a2.historicalPatternIds);
    expect(a1.sourceObservationRevisionKey).toBe(a2.sourceObservationRevisionKey);
    expect(a1.historicalPatternIds).toContain("hammer");
    expect(a1.confirmedEligible).toBe(false);
    expect(a1.evaluationScope).toBe("AS_OF_HISTORICAL");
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

  it("MARKET_CLOSED currentContext withholds current qualification; historical tip role not invented", () => {
    const series = flatSeries(22);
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
      currentContext: {
        feedStatus: "MARKET_CLOSED",
        seriesFreshness: "FRESH",
        intendedRevision: null,
      },
    });
    expect(a.currentFresh).toBe(false);
    expect(a.confirmedEligible).toBe(false);
    expect(a.currentPatternIds).toEqual([]);
    // Tip geometry retained as historical — not live-current.
    expect(a.tipPublicationRole).toBe("HISTORICAL");
    expect(a.historicalPatternIds).toContain("hammer");
    expect(a.withholdingReasons).toContain("CURRENT_FRESHNESS_OR_REVISION_WITHHELD");
  });

  it("without currentContext leaves currentFresh null (no invented LIVE confirmation)", () => {
    const series = flatSeries(20);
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
    expect(a.currentFresh).toBeNull();
    expect(a.evaluationScope).toBe("AS_OF_HISTORICAL");
    expect(a.currentPatternIds).not.toContain("hammer");
    expect(a.historicalPatternIds).toContain("hammer");
    expect(a.confirmedEligible).toBe(false);
    expect(a.tipPublicationRole).toBe("HISTORICAL");
  });

  it("LIVE currentContext with wrong revision withholds current freshness", () => {
    const series = flatSeries(22);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const tipAvail = series[tip]!.availableAtUtcSec!;
    const cutoff = new Date((tipAvail + 60) * 1000).toISOString();
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
      currentContext: {
        feedStatus: "LIVE",
        seriesFreshness: "LIVE",
        intendedRevision: "HFM_MT5|XAUUSD|H1|0|CLOSED",
      },
    });
    expect(a.currentFresh).toBe(false);
    expect(a.confirmedEligible).toBe(false);
    expect(a.currentPatternIds).toEqual([]);
    expect(a.tipPublicationRole).toBe("HISTORICAL");
    expect(a.historicalPatternIds).toContain("hammer");
  });

  it("LIVE currentContext with matching revision confirms tip hammer", () => {
    const series = flatSeries(22);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const tipAvail = series[tip]!.availableAtUtcSec!;
    // Cutoff must be within 3×TF of tip open for Phase 7 freshness policy.
    const cutoff = new Date((tipAvail + 60) * 1000).toISOString();
    const q = withQuality(series);
    const preview = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
    });
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
      currentContext: {
        feedStatus: "LIVE",
        seriesFreshness: "LIVE",
        intendedRevision: preview.lastConfirmedClosedRevisionKey,
      },
    });
    expect(a.currentFresh).toBe(true);
    expect(a.currentPatternIds).toContain("hammer");
    expect(a.confirmedEligible).toBe(true);
  });

  it("multi-candle gap outside trailing tip window withholds only the gapped pattern", () => {
    // Build contiguous tip window, but insert a gap before an engulfing pair mid-history.
    const series = flatSeries(30);
    // Force a historical engulfing pair with a missing intermediate open between deps
    // by placing prior at tip-5 and current at tip-3 (skip tip-4 open adjacency).
    const i0 = series.length - 5;
    const i1 = series.length - 3;
    series[i0] = candle(i0, 110, 100, 102, "CLOSED", 108); // bearish
    series[i1] = candle(i1, 110, 100, 109, "CLOSED", 101); // bullish engulf body
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
    });
    expect(a.historicalPatternIds).not.toContain("bullish_engulfing");
    expect(a.currentPatternIds).not.toContain("bullish_engulfing");
  });

  it("material patternEventIdentity changes when tip OHLC changes", () => {
    const series = flatSeries(20);
    const tip = series.length - 1;
    const base = 2000 + tip * 0.1;
    series[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
    const a1 = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
    });
    series[tip] = candle(tip, base + 0.55, base - 2.1, base + 0.45, "CLOSED", base);
    const a2 = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: withQuality(series),
      assessmentTimestamp: ASSESSMENT_TS,
      admissionMode: "strict",
    });
    const e1 = a1.detections.find((d) => d.patternId === "hammer");
    const e2 = a2.detections.find((d) => d.patternId === "hammer");
    expect(e1?.logicalOccurrenceIdentity).toBe(e2?.logicalOccurrenceIdentity);
    expect(e1?.patternEventIdentity).not.toBe(e2?.patternEventIdentity);
    expect(e1?.geometry?.body).toEqual(expect.any(Number));
  });

  it("invalid policy domains beyond NaN", () => {
    const series = flatSeries(10);
    for (const params of [
      { scanBars: 0 },
      { scanBars: 1.5 },
      { maxDetections: -1 },
      { minRangeEpsilon: 0 },
      { dojiBodyMaxRatio: -0.1 },
      { hammerLowerWickMinRatio: Number.POSITIVE_INFINITY },
    ] as const) {
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series),
        assessmentTimestamp: ASSESSMENT_TS,
        admissionMode: "strict",
        params: params as never,
      });
      expect(a.status, JSON.stringify(params)).toBe("BLOCKED");
    }
  });

  it("non-finite derived geometry does not match Doji", async () => {
    const { matchDoji, validateCandleGeometry } = await import(
      "../../../../ai/forex-patterns/index.js"
    );
    const overflow: PatternCandle = {
      time: T0,
      open: Number.MAX_VALUE,
      high: Number.MAX_VALUE,
      low: -Number.MAX_VALUE,
      close: Number.MAX_VALUE,
      isClosed: true,
      closed: true,
    };
    expect(validateCandleGeometry(overflow, DEFAULT_PATTERN_PARAMS).ok).toBe(false);
    expect(matchDoji(overflow, DEFAULT_PATTERN_PARAMS)).toBeNull();
  });

  it("FORMING tip with includeForming publishes CURRENT_PROVISIONAL geometry (not CLOSED)", () => {
    const closed = flatSeries(19);
    const forming = hammerFormingAfter(closed);
    const series = [...closed, forming];
    const tipAvail = forming.availableAtUtcSec!;
    const cutoff = new Date((tipAvail + 60) * 1000).toISOString();
    const q = withQuality(series);
    const preview = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
      includeForming: true,
    });
    const a = assessMifCandlestickPatterns({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: q,
      assessmentTimestamp: cutoff,
      admissionMode: "strict",
      includeForming: true,
      currentContext: {
        feedStatus: "LIVE",
        seriesFreshness: "LIVE",
        intendedRevision: preview.lastConfirmedClosedRevisionKey,
      },
    });
    expect(a.currentFresh).toBe(true);
    expect(a.tipPublicationRole).toBe("CURRENT_PROVISIONAL");
    expect(a.provisional).toBe(true);
    expect(a.confirmedEligible).toBe(false);
    const hammer = a.detections.find((d) => d.patternId === "hammer");
    expect(hammer?.publicationRole).toBe("CURRENT_PROVISIONAL");
    expect(hammer?.status).toBe("CANDIDATE");
  });

  it("production pipeline MARKET_CLOSED withholds A8 ids from DTI directional context", () => {
    const bars = barsForTf("H1", 40);
    // Tip hammer geometry on last CLOSED bar.
    const tip = bars[bars.length - 1]!;
    const base = tip.close;
    tip.high = base + 0.6;
    tip.low = base - 2;
    tip.open = base;
    tip.close = base + 0.5;
    const result = runMifHfmOpportunityPipelineFromSeries({
      providerSymbol: "XAUUSD",
      timeframes: ["H1"],
      assessmentTimestamp: ASSESSMENT_TS,
      series: [{
        timeframe: "H1",
        bars,
        freshness: "FRESH",
        source: "HFM_MT5",
        newestTimestampSec: tip.time,
        pressureCurrentContext: {
          feedStatus: "MARKET_CLOSED",
          seriesFreshness: "FRESH",
          intendedRevision: null,
        },
      }],
    });
    const ref = result.evidenceRefs?.find((r) => r.evidenceId === "ume.candlestick_patterns");
    expect(ref?.notes).toMatch(/tipRole=(?:WITHHELD|HISTORICAL)/);
    expect(ref?.notes).toMatch(/confirmedEligible=false/);
    // Current tip must not publish confirmed-current pattern IDs under MARKET_CLOSED.
    expect(ref?.notes).toMatch(/currentPatternIds=(?:;|$)/);
    // Assessor-level MARKET_CLOSED freshness is covered separately; pipeline must still
    // gate DTI on confirmedEligible && currentFresh (source contract).
    const dtiSrc = readFileSync(
      path.join(process.cwd(), "ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.ts"),
      "utf8",
    );
    expect(dtiSrc).toMatch(/confirmedEligible === true/);
    expect(dtiSrc).toMatch(/currentFresh === true/);
    expect(dtiSrc).toMatch(/currentContext: input\.pressureCurrentContext/);
  });

  describe("P8-CLOSE-01 forming admission", () => {
    it("genuine FORMING + includeForming → CURRENT_PROVISIONAL", () => {
      const closed = flatSeries(20);
      const tip = closed.length - 1;
      const base = 2000 + tip * 0.1;
      closed[tip] = candle(tip, base + 0.5, base - 0.45, base + 0.4, "CLOSED", base);
      const forming = hammerFormingAfter(closed);
      const series = [...closed, forming];
      const cutoff = new Date((forming.availableAtUtcSec! + 5) * 1000).toISOString();
      const q = withQuality(series);
      const preview = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: q,
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
        includeForming: true,
      });
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: q,
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
        includeForming: true,
        currentContext: {
          feedStatus: "LIVE",
          seriesFreshness: "LIVE",
          intendedRevision: preview.lastConfirmedClosedRevisionKey,
        },
      });
      expect(a.currentFresh).toBe(true);
      expect(a.tipPublicationRole).toBe("CURRENT_PROVISIONAL");
      expect(a.provisional).toBe(true);
      expect(a.currentPatternIds).toContain("hammer");
    });

    it("future FORMING at replay cutoff is excluded — closed tip unchanged", () => {
      const closed = flatSeries(22);
      const tip = closed.length - 1;
      const base = 2000 + tip * 0.1;
      closed[tip] = candle(tip, base + 0.6, base - 2, base + 0.5, "CLOSED", base);
      const tipAvail = closed[tip]!.availableAtUtcSec!;
      const cutoff = new Date((tipAvail + 30) * 1000).toISOString();
      const baseline = assessMifCandlestickPatterns({
        candles: closed,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(closed),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
      });
      const forming = hammerFormingAfter(closed, {
        openTimeSec: closed[tip]!.openTimeSec + STEP * 4,
        openTimeUtc: closed[tip]!.openTimeSec + STEP * 4,
        closeTimeSec: closed[tip]!.openTimeSec + STEP * 5,
        brokerTimestampSec: closed[tip]!.openTimeSec + STEP * 4,
      });
      const withFuture = [...closed, forming];
      const after = assessMifCandlestickPatterns({
        candles: withFuture,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(withFuture),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
        includeForming: true,
      });
      expect(after.currentPatternIds).toEqual(baseline.currentPatternIds);
      expect(after.historicalPatternIds).toEqual(baseline.historicalPatternIds);
      expect(after.tipPublicationRole).toBe(baseline.tipPublicationRole);
      expect(baseline.historicalPatternIds).toContain("hammer");
    });

    it("FORMING with availability after cutoff is withheld", () => {
      const closed = flatSeries(18);
      const lateAvail = closed[closed.length - 1]!.availableAtUtcSec! + 7200;
      const forming = hammerFormingAfter(closed, {
        availableAtUtcSec: lateAvail,
        availableAt: new Date(lateAvail * 1000).toISOString(),
      });
      const cutoff = new Date((lateAvail - 30) * 1000).toISOString();
      const series = [...closed, forming];
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series, "H1"),
        assessmentTimestamp: cutoff,
        admissionMode: "strict",
        includeForming: true,
      });
      expect(a.tipPublicationRole).not.toBe("CURRENT_PROVISIONAL");
      expect(a.withholdingReasons.join(" ")).toMatch(/FORMING_TIP_WITHHELD:FUTURE_AVAILABILITY/);
    });

    it("FORMING wrong symbol is withheld", () => {
      const closed = flatSeries(16);
      const forming = hammerFormingAfter(closed, { providerSymbol: "EURUSD" });
      const series = [...closed, forming];
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series, "H1"),
        assessmentTimestamp: ASSESSMENT_TS,
        admissionMode: "strict",
        includeForming: true,
      });
      expect(a.status).toBe("BLOCKED");
      expect(a.diagnosticsSummary).toMatch(/symbol_mismatch|quality BLOCKED/);
    });

    it("conflicting same-open OHLC withholds forming tip", () => {
      const closed = flatSeries(16);
      const tipClosed = closed[closed.length - 1]!;
      const forming = hammerFormingAfter(closed);
      const conflict = { ...forming, close: forming.close + 1.5 };
      const admission = admitFormingTipCandidate({
        candidate: forming,
        tipClosed,
        admittedClosed: closed.filter((c) => c.candleState === "CLOSED"),
        allObservations: [...closed, forming, conflict],
        providerId: MIF_PROVIDER_ID,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        consumerAsOfSec: Math.floor(Date.parse(ASSESSMENT_TS) / 1000),
      });
      expect(admission.ok).toBe(false);
      if (!admission.ok) {
        expect(admission.reason).toMatch(/CONFLICTING_SAME_OPEN|CONFLICTING_REVISION_AUTHORITY/);
      }
    });

    it("same-OHLC conflicting revision authority withholds forming tip", () => {
      const closed = flatSeries(16);
      const tipClosed = closed[closed.length - 1]!;
      const forming = hammerFormingAfter(closed);
      const peer = {
        ...forming,
        availableAtUtcSec: forming.availableAtUtcSec! + 120,
        availableAt: new Date((forming.availableAtUtcSec! + 120) * 1000).toISOString(),
      };
      const admission = admitFormingTipCandidate({
        candidate: forming,
        tipClosed,
        admittedClosed: closed.filter((c) => c.candleState === "CLOSED"),
        allObservations: [...closed, forming, peer],
        providerId: MIF_PROVIDER_ID,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        consumerAsOfSec: Math.floor(Date.parse(ASSESSMENT_TS) / 1000),
      });
      expect(admission.ok).toBe(false);
      if (!admission.ok) {
        expect(admission.reason).toBe("CONFLICTING_REVISION_AUTHORITY");
      }
    });

    it("contradictory normalization lineage withholds forming tip", () => {
      const closed = flatSeries(16);
      const tipClosed = closed[closed.length - 1]!;
      const baseForming = hammerFormingAfter(closed);
      // Skew openTimeUtc far from openTimeSec while claiming NORMALIZED+offset → contradictory.
      const forming = hammerFormingAfter(closed, {
        openTimeUtc: baseForming.openTimeSec + 50_000,
        brokerUtcOffsetSec: 7200,
        timestampNormalizationStatus: "NORMALIZED",
      });
      const admission = admitFormingTipCandidate({
        candidate: forming,
        tipClosed,
        admittedClosed: closed.filter((c) => c.candleState === "CLOSED"),
        allObservations: [...closed, forming],
        providerId: MIF_PROVIDER_ID,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        consumerAsOfSec: Math.floor(Date.parse(ASSESSMENT_TS) / 1000),
      });
      expect(admission.ok).toBe(false);
      if (!admission.ok) {
        expect(admission.reason).toMatch(
          /CONTRADICTORY_NORMALIZATION|MISSING_COMPARABLE_OPEN|DEPENDENCY_CONTINUITY/,
        );
      }
    });

    it("missing openTimeUtc withholds forming tip", () => {
      const closed = flatSeries(16);
      const forming = hammerFormingAfter(closed, { openTimeUtc: null });
      const series = [...closed, forming];
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series, "H1"),
        assessmentTimestamp: ASSESSMENT_TS,
        admissionMode: "strict",
        includeForming: true,
      });
      expect(a.tipPublicationRole).not.toBe("CURRENT_PROVISIONAL");
      expect(a.withholdingReasons.join(" ")).toMatch(
        /FORMING_TIP_WITHHELD:(?:MISSING_OPEN_TIME_UTC|MISSING_COMPARABLE_OPEN_AUTHORITY)|MISSING_OPEN_TIME_UTC|MISSING_COMPARABLE_OPEN/,
      );
    });

    it("invalid forming geometry is withheld", () => {
      const closed = flatSeries(16);
      const tipClosed = closed[closed.length - 1]!;
      const forming = hammerFormingAfter(closed, { high: 1, low: 2 });
      const admission = admitFormingTipCandidate({
        candidate: forming,
        tipClosed,
        admittedClosed: closed.filter((c) => c.candleState === "CLOSED"),
        allObservations: [...closed, forming],
        providerId: MIF_PROVIDER_ID,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        consumerAsOfSec: T0 + 99 * STEP,
      });
      expect(admission.ok).toBe(false);
      if (!admission.ok) {
        expect(admission.reason).toBe("INVALID_OHLC_GEOMETRY");
      }
    });

    it("missing revision availability withholds forming tip", () => {
      const closed = flatSeries(16);
      const forming = hammerFormingAfter(closed, {
        availableAtUtcSec: null,
        availableAt: null,
        availabilityStatus: "UNKNOWN",
      });
      const series = [...closed, forming];
      const a = assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series, "H1"),
        assessmentTimestamp: ASSESSMENT_TS,
        admissionMode: "strict",
        includeForming: true,
      });
      expect(a.withholdingReasons.join(" ")).toMatch(
        /FORMING_TIP_WITHHELD:MISSING_REVISION_AVAILABILITY/,
      );
    });
  });

  it("sliding window removing engulfing prior drops detection; preserving deps keeps it", () => {
    const mk = (withPrior: boolean) => {
      const series = flatSeries(24);
      const tip = series.length - 1;
      const prior = tip - 1;
      if (withPrior) {
        series[prior] = candle(prior, 110, 100, 102, "CLOSED", 108);
      }
      series[tip] = candle(tip, 110, 100, 109, "CLOSED", 101);
      return assessMifCandlestickPatterns({
        candles: series,
        providerSymbol: "XAUUSD",
        timeframe: "H1",
        quality: withQuality(series),
        assessmentTimestamp: ASSESSMENT_TS,
        admissionMode: "strict",
      });
    };
    expect(mk(true).historicalPatternIds).toContain("bullish_engulfing");
    expect(mk(true).currentPatternIds).not.toContain("bullish_engulfing");
    expect(mk(false).historicalPatternIds).not.toContain("bullish_engulfing");
    expect(mk(false).currentPatternIds).not.toContain("bullish_engulfing");
  });
});