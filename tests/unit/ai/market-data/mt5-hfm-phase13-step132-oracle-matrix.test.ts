/**
 * Phase 13 Step 13.2 — independent oracle and directional matrix.
 * Expected scores are computed here from primitive directions and integer hundredths.
 * These rows are controlled mathematical or fixture cases, not live market observations.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { csv } from "./fixtures/p13-targeted-helpers";
import { describe, expect, it } from "vitest";
import {
  assessMifBuyerSellerPressure,
  assessMifDataIntegrity,
  assessMifDeepTechnicalIntelligence,
  assessMifLiquidityReference,
  assessMifMarketRegime,
  assessMifMarketStructure,
  assessMifMomentum,
  assessMifSupportResistance,
  baseCanonicalCandle,
  computeDeepTechnicalConfluence,
  resolveDeepTechnicalIntelligencePolicy,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";

const WEIGHTS = {
  MARKET_STRUCTURE: 22,
  REGIME_TREND: 16,
  MTF_ALIGNMENT: 20,
  SUPPORT_RESISTANCE_LIQUIDITY: 12,
  PATTERNS_FIB_HARMONIC: 10,
  MOMENTUM: 10,
  BUYER_SELLER_PRESSURE: 10,
} as const;

type Primitive = "BULLISH" | "BEARISH" | "NEUTRAL";
const PRIMITIVES: Primitive[] = ["BULLISH", "BEARISH", "NEUTRAL"];
const FAMILIES = Object.keys(WEIGHTS) as Array<keyof typeof WEIGHTS>;

function expected(dirs: Primitive[]) {
  let raw = 0;
  let counted = 0;
  let bull = 0;
  let bear = 0;
  dirs.forEach((dir, index) => {
    const weight = WEIGHTS[FAMILIES[index]!];
    if (dir === "BULLISH") {
      raw += weight;
      counted += weight;
      bull += 1;
    } else if (dir === "BEARISH") {
      raw -= weight;
      counted += weight;
      bear += 1;
    }
  });
  if (counted === 0) return { score: null as number | null, grade: "INSUFFICIENT_DATA", counted: 0 };
  const score = raw / counted;
  const conflict = bull > 0 && bear > 0;
  const grade = conflict ? "CONFLICTING" : Math.abs(score) >= 0.55 ? "STRONG" : "UNREACHABLE";
  return { score, grade, counted };
}

const STEP: Record<string, number> = {
  M1: 60, M3: 180, M5: 300, M15: 900, M30: 1800, H1: 3600, H2: 7200, H4: 14400, H6: 21600, H12: 43200, D1: 86400, W1: 604800,
};

function spec(symbol: string) {
  if (symbol === "XAUUSD") return { digits: 2, start: 2000, impulse: 0.8, pull: 0.36, wick: 0.1 };
  if (symbol === "USDJPY") return { digits: 3, start: 150, impulse: 0.08, pull: 0.036, wick: 0.01 };
  return { digits: 5, start: 1.1, impulse: 0.0008, pull: 0.00036, wick: 0.0001 };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function swingSeries(n: number, bull: boolean, symbol: string, tf: string): MifCanonicalCandle[] {
  const step = STEP[tf] ?? 3600;
  const meta = spec(symbol);
  const orientation = bull ? 1 : -1;
  const out: MifCanonicalCandle[] = [];
  let price = meta.start;
  for (let i = 0; i < n; i++) {
    const phase = i % 10;
    const move = phase < 6 ? orientation * meta.impulse : -orientation * meta.pull;
    const open = round(price, meta.digits);
    const close = round(open + move, meta.digits);
    const openTimeSec = 1_700_000_000 + i * step;
    const closeTimeSec = openTimeSec + step;
    const iso = new Date(closeTimeSec * 1000).toISOString();
    out.push(baseCanonicalCandle({
      providerSymbol: symbol,
      timeframe: tf,
      openTimeSec,
      closeTimeSec,
      open,
      high: round(Math.max(open, close) + meta.wick, meta.digits),
      low: round(Math.min(open, close) - meta.wick, meta.digits),
      close,
      tickVolume: 100,
      realVolume: null,
      collapsedVolume: null,
      volumeType: "tick",
      spread: 2,
      candleState: "CLOSED",
      priceBasis: "bid",
      timebase: "UTC",
      timezoneOffsetSec: 0,
      brokerTimestampSec: openTimeSec,
      receivedAt: iso,
      availableAt: iso,
      availabilityStatus: "KNOWN",
      sourceDialect: "hfm.historical-bar",
      sourceProvenance: "fixture",
      sourceMode: "HISTORICAL",
      sourceDataQuality: "ok",
      validation: { status: "ok", errors: [], warnings: [] },
      instrument: null,
    }));
    price = close;
  }
  return out;
}

describe("Phase 13 independent 2187 oracle", () => {
  it("matches the retained formula on every primitive combination and keeps coverage separate", () => {
    const policy = resolveDeepTechnicalIntelligencePolicy();
    let mismatches = 0;
    const grades: Record<string, number> = {};
    for (const a of PRIMITIVES) for (const b of PRIMITIVES) for (const c of PRIMITIVES) for (const d of PRIMITIVES) for (const e of PRIMITIVES) for (const f of PRIMITIVES) for (const g of PRIMITIVES) {
      const dirs = [a, b, c, d, e, f, g];
      const want = expected(dirs);
      const actual = computeDeepTechnicalConfluence({
        policy,
        structureDirection: a,
        structureIds: ["s"],
        regimeDirection: b,
        regimeIds: ["r"],
        mtfDirection: c,
        mtfIds: ["m"],
        levelsDirection: d,
        levelsIds: ["l"],
        patternsDirection: e,
        patternsIds: ["p"],
        momentumDirection: f,
        momentumIds: ["o"],
        pressureDirection: g,
        pressureIds: ["u"],
      });
      grades[actual.grade] = (grades[actual.grade] ?? 0) + 1;
      const scoreOk = want.score == null
        ? actual.directionalScore == null
        : actual.directionalScore != null && Math.abs(actual.directionalScore - want.score) < 1e-12;
      if (!scoreOk || actual.grade !== want.grade) mismatches += 1;
      if (want.counted === 1) {
        expect(actual.singleSourceLimitation).toBe(true);
        expect(actual.coverage?.fullIndependentConfluence).toBe(false);
      }
      if (actual.directionalScore != null) {
        expect(Number.isFinite(actual.directionalScore)).toBe(true);
        expect(actual.directionalScore).toBeGreaterThanOrEqual(-1);
        expect(actual.directionalScore).toBeLessThanOrEqual(1);
      }
      expect(actual.isWinProbability).toBe(false);
    }
    expect(mismatches).toBe(0);
    expect(grades.STRONG).toBe(254);
    expect(grades.CONFLICTING).toBe(1932);
    expect(grades.INSUFFICIENT_DATA).toBe(1);
    expect(grades.WEAK ?? 0).toBe(0);
    expect(grades.MODERATE ?? 0).toBe(0);
  });

  it("rejects a negative weight instead of repairing it", () => {
    const policy = { ...resolveDeepTechnicalIntelligencePolicy(), weightStructure: -0.22 };
    const actual = computeDeepTechnicalConfluence({
      policy,
      structureDirection: "BULLISH",
      structureIds: ["s"],
      regimeDirection: "BULLISH",
      regimeIds: ["r"],
      mtfDirection: "NEUTRAL",
      mtfIds: [],
      levelsDirection: "NEUTRAL",
      levelsIds: [],
      patternsDirection: "NEUTRAL",
      patternsIds: [],
      momentumDirection: "NEUTRAL",
      momentumIds: [],
      pressureDirection: "NEUTRAL",
      pressureIds: [],
    });
    expect(actual.grade).toBe("INSUFFICIENT_DATA");
    expect(actual.directionalScore).toBeNull();
  });
});

describe("Phase 13 96-case directional matrix", () => {
  it("covers four instruments, twelve timeframes, and both orientations with valid OHLC", () => {
    const symbols = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD"] as const;
    const timeframes = ["M1", "M3", "M5", "M15", "M30", "H1", "H2", "H4", "H6", "H12", "D1", "W1"] as const;
    let rows = 0;
    const recorded: Record<string, unknown>[] = [];
    for (const symbol of symbols) {
      for (const tf of timeframes) {
        for (const bull of [true, false]) {
          const candles = swingSeries(80, bull, symbol, tf);
          for (const row of candles) {
            expect(row.high).toBeGreaterThanOrEqual(Math.max(row.open, row.close));
            expect(row.low).toBeLessThanOrEqual(Math.min(row.open, row.close));
            expect(row.high).toBeGreaterThanOrEqual(row.low);
          }
          const quality = {
            kind: "step1-data-integrity" as const,
            assessment: assessMifDataIntegrity({ candles, providerSymbol: symbol, timeframe: tf }),
          };
          const structure = assessMifMarketStructure({ candles, providerSymbol: symbol, timeframe: tf, quality });
          const supportResistance = assessMifSupportResistance({ candles, providerSymbol: symbol, timeframe: tf, quality, marketStructure: structure, requireCanonicalGraph: true });
          const liquidityReference = assessMifLiquidityReference({ candles, providerSymbol: symbol, timeframe: tf, quality, marketStructure: structure, requireCanonicalGraph: true });
          const assessment = assessMifDeepTechnicalIntelligence({
            providerSymbol: symbol,
            primaryTimeframe: tf,
            timeframeBundles: [{
              timeframe: tf,
              tipCandleState: "CLOSED",
              integrity: quality.assessment,
              marketStructure: structure,
              supportResistance,
              liquidityReference,
              momentum: assessMifMomentum({ candles, providerSymbol: symbol, timeframe: tf, quality }),
              regime: assessMifMarketRegime({ candles, providerSymbol: symbol, timeframe: tf, quality, marketStructure: structure }),
              buyerSellerPressure: assessMifBuyerSellerPressure({ candles, providerSymbol: symbol, timeframe: tf, quality }),
            }],
            assessmentTimestamp: "2024-01-03T10:00:01.000Z",
          });
          expect(assessment.primaryTimeframe).toBe(tf);
          expect(assessment.providerSymbol).toBe(symbol);
          expect(assessment.isWinProbability).toBe(false);
          expect(assessment.confluence.families.find((f) => f.family === "SUPPORT_RESISTANCE_LIQUIDITY")?.counted ?? false).toBe(false);
          const structureVote = assessment.confluence.families.find((f) => f.family === "MARKET_STRUCTURE");
          const regimeVote = assessment.confluence.families.find((f) => f.family === "REGIME_TREND");
          if (structureVote?.counted && regimeVote?.direction === structureVote.direction) {
            expect(regimeVote.counted).toBe(false);
          }
          if (assessment.confluence.singleSourceLimitation) {
            expect(assessment.confluence.coverage?.fullIndependentConfluence).toBe(false);
            expect(assessment.evidenceQuality).not.toBe("HIGH");
          }
          if (assessment.capabilityMatrix.marketStructure !== "REUSED_AND_VERIFIED") {
            expect(assessment.confluence.families.find((f) => f.family === "MARKET_STRUCTURE")?.counted ?? false).toBe(false);
          } else {
            expect(structure.confirmedSwingCount).toBeGreaterThanOrEqual(10);
            expect(assessment.analyticalDirection).toBe(bull ? "BULLISH" : "BEARISH");
            expect(assessment.directionalConclusion).toBe("SUPPORTED");
          }
          const serialized = JSON.parse(JSON.stringify(assessment));
          const coverage = serialized.confluence.coverage;
          const expectedDirection = bull ? "BULLISH" : "BEARISH";
          expect(serialized.analyticalDirection).toBe(expectedDirection);
          expect(coverage.supportSemantics).toBe("CONCLUSION_RELATIVE_V1");
          expect(coverage.supportReference).toBe(expectedDirection);
          expect(coverage.supportingCount).toBe(1);
          expect(coverage.opposingCount).toBe(0);
          expect(coverage.supportingWeight).toBeCloseTo(0.22, 12);
          expect(coverage.opposingWeight).toBe(0);
          expect(coverage.countedIndependentWeight).toBeCloseTo(coverage.supportingWeight + coverage.opposingWeight, 12);
          expect(serialized.supportingEvidence).toEqual([`MARKET_STRUCTURE:${expectedDirection}:structure_family`]);
          expect(serialized.contradictingEvidence).toEqual([]);
          expect(serialized.withholdingReasons).toContain("SINGLE_INDEPENDENT_SOURCE");
          expect(serialized.placesOrders).toBe(false);
          expect(serialized.acceptsForExecution).toBe(false);
          recorded.push({
            symbol,
            timeframe: tf,
            orientation: bull ? "BULLISH" : "BEARISH",
            ohlcValid: true,
            candleCount: candles.length,
            confirmedSwings: structure.confirmedSwingCount,
            structureStatus: structure.status,
            structureBias: structure.bias,
            quality: quality.assessment.status,
            primaryTimeframe: assessment.primaryTimeframe,
            capabilityStructure: assessment.capabilityMatrix.marketStructure,
            direction: assessment.analyticalDirection ?? assessment.overallTrendDirection,
            score: assessment.confluence.directionalScore,
            grade: assessment.confluence.grade,
            coverage: assessment.confluence.coverage?.configuredCoverage ?? null,
            singleSource: assessment.confluence.singleSourceLimitation === true,
            counted: assessment.confluence.families.filter((f) => f.counted).map((f) => f.family),
            status: assessment.status,
            publication: assessment.directionalConclusion ?? null,
            evidenceClass: "CONTROLLED_FIXTURE_NOT_BROKER_AUTHORITY",
            supportingCount: coverage.supportingCount,
            opposingCount: coverage.opposingCount,
            supportingWeight: coverage.supportingWeight,
            opposingWeight: coverage.opposingWeight,
            familyDirections: serialized.confluence.families.map((f: any) => ({ family: f.family, direction: f.direction, counted: f.counted })),
            dependencyGroups: serialized.confluence.families.map((f: any) => ({ family: f.family, group: f.inputDependencyGroup, skipReason: f.skipReason })),
            supportingEvidence: serialized.supportingEvidence,
            contradictingEvidence: serialized.contradictingEvidence,
            omittedEvidence: serialized.omittedEvidence,
            publicationLimitations: serialized.withholdingReasons,
            marketFreshness: serialized.marketFreshness?.classification ?? null,
            serializedAssessmentId: serialized.assessmentId,
            finalSerializedEvidence: {
              assessmentId: serialized.assessmentId,
              analyticalDirection: serialized.analyticalDirection,
              directionalConclusion: serialized.directionalConclusion,
              coverage,
              supportingEvidence: serialized.supportingEvidence,
              contradictingEvidence: serialized.contradictingEvidence,
              placesOrders: serialized.placesOrders,
              acceptsForExecution: serialized.acceptsForExecution,
            },
            assertion: "PASS",
          });
          rows += 1;
        }
      }
    }
    expect(rows).toBe(96);
    expect(recorded).toHaveLength(96);
    expect(recorded.filter((r) => r.orientation === "BEARISH")).toHaveLength(48);
    expect(recorded.filter((r) => r.orientation === "BULLISH")).toHaveLength(48);
    const evidenceDir = process.env.P13_EVIDENCE_DIR;
    if (evidenceDir) {
      mkdirSync(evidenceDir, { recursive: true });
      writeFileSync(`${evidenceDir}/matrix-96.json`, JSON.stringify(recorded, null, 2));
      writeFileSync(`${evidenceDir}/matrix-96.csv`, csv(recorded));
    }
  });

  it("keeps the malformed bearish fixture as a negative OHLC control", () => {
    const bad = { open: 10, high: 9, low: 11, close: 12 };
    const valid = bad.high >= Math.max(bad.open, bad.close) && bad.low <= Math.min(bad.open, bad.close) && bad.high >= bad.low;
    expect(valid).toBe(false);
  });
});
