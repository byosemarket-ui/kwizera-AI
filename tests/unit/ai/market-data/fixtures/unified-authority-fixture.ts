/**
 * Phase 12 Step 12.2 — deterministic, self-consistent source fixtures for the Unified Chart
 * Analysis Engine. Builds A9 (pattern + causal authority) and A10 (Fibonacci + evidence proof)
 * assessments that satisfy exactly the same digest / applicability proofs as production output,
 * without running candle pipelines. Every field is overridable so refusal paths can be exercised.
 */
import { digest } from "../../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/authority";
import { patternDigest } from "../../../../../ai/market-data/mt5-hfm/mif/analysis/patterns/authority";
import {
  MIF_CHART_PATTERNS_CONTRACT_ID,
  MIF_CHART_PATTERNS_CONTRACT_VERSION,
  MIF_FIBONACCI_CONTRACT_ID,
  MIF_FIBONACCI_CONTRACT_VERSION,
  type MifChartPatternAssessment,
  type MifFibonacciAssessment,
} from "../../../../../ai/market-data/mt5-hfm/mif/index";

export const FIXTURE_CUTOFF_ISO = "2024-01-01T00:00:00.000Z";
export const FIXTURE_CUTOFF_SEC = Date.parse(FIXTURE_CUTOFF_ISO) / 1000;
export const FIXTURE_REF_TIME_SEC = 1_700_010_000;

export interface FixtureDetection {
  id: string;
  patternType?: string;
  lifecycle?: "FORMING" | "CONFIRMED" | "FAILED" | "INVALIDATED";
  direction?: "BULLISH" | "BEARISH" | "NONE";
  /** Horizontal neckline price (null → no neckline). */
  necklinePrice?: number | null;
  upperPrice?: number | null;
  lowerPrice?: number | null;
  pivotIds?: string[];
  usableUtc?: number | null;
  structureInvalidated?: boolean;
  candleState?: "CLOSED" | "FORMING";
  confirmationMet?: boolean;
  patternIdentity?: string | null;
}

export interface FixtureLevel {
  ratio: number;
  price: number;
  kind: "retracement" | "extension";
}

export interface FixtureOptions {
  evaluation?: "LIVE" | "HISTORICAL_AS_OF";
  cutoffIso?: string;
  symbol?: string;
  timeframe?: string;
  detections?: FixtureDetection[];
  levels?: FixtureLevel[];
  atr?: number | null;
  graphIdentity?: string;
  patternGraphIdentity?: string;
  server?: string;
  patternStatus?: MifChartPatternAssessment["status"];
  fibStatus?: MifFibonacciAssessment["status"];
  patternQualityStatus?: "VALID" | "WARNING" | "DEGRADED" | "BLOCKED";
  patternQualityInput?: string;
  fibQualityInput?: string;
  fibCutoffIso?: string;
  patternCutoffSec?: number;
  anchorIds?: [string, string];
  anchorUsableUtc?: number;
  fibLevelMutator?: (levels: FixtureLevel[]) => FixtureLevel[];
  instrumentOverride?: Record<string, unknown> | null;
  fibInstrumentOverride?: Record<string, unknown> | null;
}

const DEFAULT_LEVELS: FixtureLevel[] = [
  { ratio: 0.5, price: 100, kind: "retracement" },
  { ratio: 0.618, price: 97.64, kind: "retracement" },
  { ratio: 1.618, price: 122.36, kind: "extension" },
];

export function fixtureInstrument(symbol = "XAUUSD"): Record<string, unknown> {
  return {
    providerId: "HFM_MT5",
    providerSymbol: symbol,
    digits: 2,
    point: 0.01,
    tickSize: 0.01,
    catalogVersion: "cat-1",
    metadataComplete: true,
  };
}

export function buildFixturePair(opts: FixtureOptions = {}): {
  pattern: MifChartPatternAssessment;
  fibonacci: MifFibonacciAssessment;
  timestamp: string;
  cutoff: number;
} {
  const evaluation = opts.evaluation ?? "HISTORICAL_AS_OF";
  const cutoffIso = opts.cutoffIso ?? FIXTURE_CUTOFF_ISO;
  const cutoff = Date.parse(cutoffIso) / 1000;
  const symbol = opts.symbol ?? "XAUUSD";
  const timeframe = opts.timeframe ?? "H1";
  const graphIdentity = opts.graphIdentity ?? "graph-A";
  const graphDigest = patternDigest({ graph: graphIdentity });
  const qualityInput = opts.patternQualityInput ?? "quality-shared";
  const patternQuality = {
    sourceKind: "step1-data-integrity" as const,
    status: opts.patternQualityStatus ?? "VALID",
    inputIdentity: qualityInput,
    assessmentId: "q1",
  };
  const fibQuality = {
    sourceKind: "step1-data-integrity" as const,
    status: "VALID" as const,
    inputIdentity: opts.fibQualityInput ?? "quality-shared",
    assessmentId: "q1",
  };

  const specs: FixtureDetection[] = opts.detections ?? [{ id: "det-double-top" }];
  const detections = specs.map((s) => {
    const lifecycle = s.lifecycle ?? "CONFIRMED";
    const met = s.confirmationMet ?? lifecycle === "CONFIRMED";
    const direction = s.direction ?? "BEARISH";
    const boundary = (price: number, label: string) => ({
      kind: "horizontal" as const,
      priceAtStart: price,
      timeSecStart: 1_700_000_000,
      priceAtEnd: price,
      timeSecEnd: FIXTURE_REF_TIME_SEC,
      slopePerSec: 0,
      label,
    });
    const necklinePrice = s.necklinePrice === undefined ? 100 : s.necklinePrice;
    const pivotIds = s.pivotIds ?? [`${s.id}-p1`, `${s.id}-p2`, `${s.id}-p3`];
    return {
      patternType: (s.patternType ?? "DOUBLE_TOP") as MifChartPatternAssessment["detections"][number]["patternType"],
      lifecycle,
      pivots: pivotIds.map((swingId, index) => ({
        role: `P${index + 1}`,
        swingId,
        kind: (index % 2 === 0 ? "HIGH" : "LOW") as "HIGH" | "LOW",
        price: 100 + index,
        timeSec: 1_700_000_000 + index * 1000,
        index,
        status: "CONFIRMED" as const,
      })),
      neckline: necklinePrice == null ? null : boundary(necklinePrice, "neckline"),
      upperBoundary: s.upperPrice == null ? null : boundary(s.upperPrice, "upper"),
      lowerBoundary: s.lowerPrice == null ? null : boundary(s.lowerPrice, "lower"),
      measurements: {},
      confidenceComponents: {
        geometryFit: 1,
        depthOrProminence: 1,
        symmetryOrTouches: 1,
        qualityGate: 1,
        breakoutClarity: 1,
        composite: 0.8,
      },
      confirmation: {
        met,
        direction,
        candleOpenTimeSec: met ? cutoff - 7200 : null,
        candleClose: met ? 99 : null,
        candleState: met ? (s.candleState ?? "CLOSED") : null,
        boundaryPriceAtBreak: met ? 100 : null,
        bufferUsed: null,
      },
      retest: { observed: false, candleOpenTimeSec: null, advisoryOnly: true as const },
      invalidationCriteria: "x",
      failureCriteria: "y",
      detectionIdentity: s.id,
      patternIdentity: s.patternIdentity === undefined ? `pid-${s.id}` : s.patternIdentity ?? undefined,
      structureInvalidated: s.structureInvalidated ?? false,
      usableUtc: s.usableUtc === undefined ? cutoff - 600 : s.usableUtc,
    };
  });

  const patternStatus = opts.patternStatus ?? "VALID";
  const authorityBody = {
    version: "2.0.0" as const,
    provider: "HFM_MT5" as const,
    symbol,
    timeframe,
    evaluation,
    cutoff: opts.patternCutoffSec ?? cutoff,
    eligible: ["VALID", "WARNING"].includes(patternStatus),
    reasons: [] as string[],
    status: patternStatus,
    graphVersion: "swing-graph-v1",
    graphIdentity: opts.patternGraphIdentity ?? graphIdentity,
    graphDigest,
    sourceDigest: patternDigest({ source: "fixture" }),
    quality: patternQuality,
    detections: detections.map((d) => ({
      detectionIdentity: d.detectionIdentity,
      patternIdentity: d.patternIdentity ?? null,
      patternType: d.patternType,
      lifecycle: d.lifecycle,
      direction: d.confirmation.met ? d.confirmation.direction : "NONE",
      structureInvalidated: d.structureInvalidated === true,
      pivotSwingIds: d.pivots.map((p) => p.swingId),
      eventIndex: d.confirmation.met ? 7 : null,
      usableUtc: d.usableUtc ?? null,
    })),
    usableUtc: detections.reduce<number | null>(
      (m, d) => (d.usableUtc == null ? m : Math.max(m ?? 0, d.usableUtc)),
      null,
    ),
  };
  const causalAuthority = { ...authorityBody, assessmentId: `patauth:${patternDigest(authorityBody)}` };

  const instrument = (opts.instrumentOverride === undefined
    ? fixtureInstrument(symbol)
    : opts.instrumentOverride) as unknown as MifChartPatternAssessment["instrument"];
  const fibInstrument = (opts.fibInstrumentOverride === undefined
    ? fixtureInstrument(symbol)
    : opts.fibInstrumentOverride) as unknown as MifFibonacciAssessment["instrument"];

  const pattern = {
    contractId: MIF_CHART_PATTERNS_CONTRACT_ID,
    contractVersion: MIF_CHART_PATTERNS_CONTRACT_VERSION,
    scope: "step1b-chart-patterns" as const,
    assessmentId: "pat-1",
    inputIdentity: "pattern-identity-aaa",
    providerId: "HFM_MT5" as const,
    providerSymbol: symbol,
    timeframe,
    instrument,
    policyId: "mif-hfm-chart-patterns",
    policyVersion: "1.0.0",
    engineId: "mif-chart-patterns",
    engineVersion: "1.0.0",
    assessmentTimestamp: cutoffIso,
    status: patternStatus,
    detections,
    qualityRef: patternQuality,
    findings: [],
    warningCodes: [],
    blockingCodes: [],
    diagnostics: {
      overallStatusReason: "ok",
      confirmedSwingCount: 6,
      provisionalSwingCount: 0,
      candidateCount: detections.length,
      atrMethodId: "SMA_OF_TR",
      atrValue: opts.atr === undefined ? 2 : opts.atr,
      atrPeriod: 14,
    },
    diagnosticsSummary: "ok",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    analyticalPatternInformationOnly: true as const,
    evaluationScope: evaluation === "LIVE" ? ("LIVE_CURRENT" as const) : ("AS_OF_HISTORICAL" as const),
    currentFresh: evaluation === "LIVE",
    graphIdentity,
    causalAuthority,
  } as unknown as MifChartPatternAssessment;

  // ---- Fibonacci ----
  const levels = (opts.fibLevelMutator ?? ((l: FixtureLevel[]) => l))(opts.levels ?? DEFAULT_LEVELS);
  const [idA, idB] = opts.anchorIds ?? ["fib-a", "fib-b"];
  const anchorA = { swingId: idA, kind: "LOW" as const, price: 90, timeSec: 1_700_000_000, index: 2, status: "CONFIRMED" as const };
  const anchorB = { swingId: idB, kind: "HIGH" as const, price: 110, timeSec: FIXTURE_REF_TIME_SEC, index: 8, status: "CONFIRMED" as const };
  const orientation = "BULLISH" as const;
  const toLevel = (l: FixtureLevel) => ({
    ratio: l.ratio,
    price: l.price,
    kind: l.kind,
    precisionOk: true as boolean | null,
    tickAligned: true as boolean | null,
  });
  // Evidence level order is always [...retracements, ...extensions] (applicability digest).
  const fibLevels = [
    ...levels.filter((l) => l.kind === "retracement").map(toLevel),
    ...levels.filter((l) => l.kind === "extension").map(toLevel),
  ];
  const fibCutoffIso = opts.fibCutoffIso ?? cutoffIso;
  const fibCutoff = Date.parse(fibCutoffIso) / 1000;
  const anchorUsable = opts.anchorUsableUtc ?? cutoff - 1200;
  const impulseId = digest([anchorA, anchorB, orientation]);
  const evidenceBody = {
    version: "2.0.0",
    provider: "HFM_MT5",
    symbol,
    timeframe,
    evaluation,
    cutoff: fibCutoff,
    eligible: true,
    lifecycle: "ELIGIBLE",
    reasons: [] as string[],
    supersedes: null,
    status: opts.fibStatus ?? "VALID",
    sourceDigest: digest({ source: "fixture-fib" }),
    graphVersion: "swing-graph-v1",
    graphIdentity,
    graphDigest,
    server: opts.server ?? "HFMarketsGlobal-Live",
    instrumentId: digest([fibInstrument]),
    policyDigest: digest({ policy: "fixture" }),
    quality: fibQuality,
    calendarId: null,
    authorityDigest: digest({ authority: "fixture" }),
    impulseId,
    levelSetId: digest([impulseId, fibLevels]),
    qualityPolicyId: null,
    levelCount: fibLevels.length,
    omittedRatios: [] as number[],
    precisionIndeterminate: false,
    orientation,
    anchors: [
      { ...anchorA, candleId: "c-a", confirmationIndex: 4, confirmationCloseUtc: anchorUsable, usableUtc: anchorUsable, dependencies: [] },
      { ...anchorB, candleId: "c-b", confirmationIndex: 10, confirmationCloseUtc: anchorUsable, usableUtc: anchorUsable, dependencies: [] },
    ],
    levels: fibLevels,
    mathematicalReferenceOnly: true,
  };
  const inputIdentity = digest(evidenceBody);
  const evidence = { ...evidenceBody, assessmentId: `fib:${inputIdentity}` };

  const fibonacci = {
    contractId: MIF_FIBONACCI_CONTRACT_ID,
    contractVersion: MIF_FIBONACCI_CONTRACT_VERSION,
    scope: "step1a-fibonacci" as const,
    evidence,
    traceId: "fixture",
    assessmentId: `fib:${inputIdentity}`,
    inputIdentity,
    providerId: "HFM_MT5" as const,
    providerSymbol: symbol,
    timeframe,
    instrument: fibInstrument,
    policyId: "mif-hfm-fibonacci",
    policyVersion: "2.0.0",
    engineId: "mif-fibonacci",
    engineVersion: "2.0.0",
    assessmentTimestamp: cutoffIso,
    status: opts.fibStatus ?? "VALID",
    orientation,
    anchorA,
    anchorB,
    retracements: fibLevels.filter((l) => l.kind === "retracement"),
    extensions: fibLevels.filter((l) => l.kind === "extension"),
    qualityRef: fibQuality,
    findings: [],
    warningCodes: [],
    blockingCodes: [],
    diagnostics: {
      overallStatusReason: "ok",
      selectedPairIndex: 8,
      confirmedSwingCount: 4,
      provisionalSwingCount: 0,
      candidateImpulseCount: 1,
      digitsUsed: 2,
      tickSizeUsed: 0.01,
      levelPrecisionMismatchCount: 0,
      levelTickMismatchCount: 0,
    },
    diagnosticsSummary: "ok",
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
    doesNotApproveAiReasoning: true,
    mathematicalReferenceOnly: true as const,
  } as unknown as MifFibonacciAssessment;

  return { pattern, fibonacci, timestamp: cutoffIso, cutoff };
}
