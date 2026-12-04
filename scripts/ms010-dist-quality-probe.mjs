#!/usr/bin/env node
/**
 * Deployed production-dist probe for MS-003 quality gates + MS-005 evidence classes
 * + MS-002 fail-closed graph paths that may not occur naturally in live market.
 * Uses /opt/kwizera-ai/dist modules only. Read-only; no broker mutation.
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const ROOT = "/opt/kwizera-ai/dist";

function load(rel) {
  return require(`${ROOT}/${rel}`);
}

const {
  assessMifMarketStructure,
  assessMifSupportResistance,
  assessMifLiquidityReference,
  baseCanonicalCandle,
  assessMifDataIntegrity,
} = load("ai/market-data/mt5-hfm/mif/index.js");
const { buildProductionEvidenceRefs } = load(
  "ai/market-data/mt5-hfm/mif/production-integration/build-evidence.js",
);
const swingsMod = load("ai/forex-structure/swings.js");

const T0 = 1_700_000_000;
const STEP = 3600;
const TS = "2024-01-01T00:00:00.000Z";

function candle(i, high, low, close, state = "CLOSED") {
  const openTimeSec = T0 + i * STEP;
  const mid = (high + low) / 2;
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open: mid,
    high,
    low,
    close: close ?? mid,
    tickVolume: 1,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: null,
    candleState: state,
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "probe",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
  });
}

function upTrend(n = 80) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const base = 1900 + i * 1.5;
    out.push(candle(i, base + 3, base - 2, base + 1));
  }
  return out;
}

function quality(series, statusOverride = null) {
  const q = assessMifDataIntegrity({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    assessmentTimestamp: TS,
  });
  if (statusOverride) {
    return { ...q, status: statusOverride };
  }
  return q;
}

function measFamily(refs, family) {
  const m = new Map();
  const rows = refs.filter((r) => r.family === family);
  for (const r of rows) {
    for (const x of r.measurements || []) m.set(x.id, x.value);
  }
  return {
    presence: rows.map((r) => r.presence),
    quality: rows.map((r) => r.qualityStatus),
    evidenceClass: rows.map((r) => r.evidenceClass ?? null),
    measurements: Object.fromEntries(m),
  };
}

const report = {
  label: "DEPLOYED_RUNTIME_PROBE",
  cases: {},
};

// VALID / WARNING natural-ish with healthy series
{
  const series = upTrend(80);
  const ms = assessMifMarketStructure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    assessmentTimestamp: TS,
  });
  const spy = { calls: 0 };
  const orig = swingsMod.detectSwings;
  swingsMod.detectSwings = (...args) => {
    spy.calls += 1;
    return orig(...args);
  };
  const sr = assessMifSupportResistance({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: TS,
  });
  const lr = assessMifLiquidityReference({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    marketStructure: ms,
    requireCanonicalGraph: true,
    assessmentTimestamp: TS,
  });
  swingsMod.detectSwings = orig;
  const refs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: TS,
    dataQualityStatus: "VALID",
    integrity: null,
    regime: null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: ms,
    supportResistance: sr,
    liquidityReference: lr,
    primaryCandles: series,
  });
  report.cases.canonicalReuse = {
    msStatus: ms.status,
    evidenceClass: measFamily(refs, "MARKET_STRUCTURE").evidenceClass,
    srDerivation: sr.derivationMode,
    lrDerivation: lr.derivationMode,
    detectSwingsCallsDuringConsumers: spy.calls,
    graphMatch:
      sr.canonicalGraphRef?.graphIdentity === ms.canonicalSwingGraph?.graphIdentity &&
      lr.canonicalGraphRef?.graphIdentity === ms.canonicalSwingGraph?.graphIdentity,
    od: {
      ms: measFamily(refs, "MARKET_STRUCTURE"),
      sr: measFamily(refs, "SUPPORT_RESISTANCE"),
      lr: measFamily(refs, "LIQUIDITY_REFERENCE"),
    },
  };
}

// Missing graph fail-closed
{
  const series = upTrend(80);
  const ms = assessMifMarketStructure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    assessmentTimestamp: TS,
  });
  const legacy = { ...ms };
  delete legacy.canonicalSwingGraph;
  const sr = assessMifSupportResistance({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    marketStructure: legacy,
    requireCanonicalGraph: true,
    assessmentTimestamp: TS,
  });
  const lr = assessMifLiquidityReference({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    marketStructure: legacy,
    requireCanonicalGraph: true,
    assessmentTimestamp: TS,
  });
  report.cases.missingGraphFailClosed = {
    srStatus: sr.status,
    lrStatus: lr.status,
    srDerivation: sr.derivationMode,
    lrDerivation: lr.derivationMode,
    srDiag: String(sr.diagnosticsSummary || "").slice(0, 160),
    lrDiag: String(lr.diagnosticsSummary || "").slice(0, 160),
  };
}

// Mismatched graph fail-closed
{
  const series = upTrend(80);
  const ms = assessMifMarketStructure({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    assessmentTimestamp: TS,
  });
  const bad = {
    ...ms,
    canonicalSwingGraph: {
      ...ms.canonicalSwingGraph,
      graphIdentity: "deadbeef",
    },
  };
  const sr = assessMifSupportResistance({
    candles: series,
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    quality: quality(series),
    marketStructure: bad,
    requireCanonicalGraph: true,
    assessmentTimestamp: TS,
  });
  report.cases.mismatchedGraphFailClosed = {
    srStatus: sr.status,
    srDerivation: sr.derivationMode,
    primaryBoundary: sr.primaryBoundary,
    diag: String(sr.diagnosticsSummary || "").slice(0, 200),
  };
}

// BLOCKED / DEGRADED quality mapping into OD
{
  const series = upTrend(40);
  const blockedMs = {
    ...assessMifMarketStructure({
      candles: series,
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      quality: quality(series),
      assessmentTimestamp: TS,
    }),
    status: "BLOCKED",
    primaryRef: null,
    events: [],
    swings: [],
    canonicalSwingGraph: null,
  };
  const degradedMs = {
    ...blockedMs,
    status: "DEGRADED",
  };
  const blockedRefs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: TS,
    dataQualityStatus: "BLOCKED",
    integrity: null,
    regime: null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: blockedMs,
    supportResistance: null,
    liquidityReference: null,
    primaryCandles: series,
  });
  const degradedRefs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: TS,
    dataQualityStatus: "DEGRADED",
    integrity: null,
    regime: null,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: degradedMs,
    supportResistance: null,
    liquidityReference: null,
    primaryCandles: series,
  });
  report.cases.qualityGateOd = {
    blocked: measFamily(blockedRefs, "MARKET_STRUCTURE"),
    degraded: measFamily(degradedRefs, "MARKET_STRUCTURE"),
  };
}

// REGIME_PROJECTION path
{
  const series = upTrend(40);
  const regime = {
    engineId: "mif-regime",
    contractId: "kwizera.mif.regime.v1",
    contractVersion: "1.0.0",
    policyVersion: "1.0.0",
    assessmentId: "regime:probe",
    inputIdentity: "regime-in",
    status: "VALID",
    structure: "TRENDING",
    direction: "BULLISH",
    volatility: "NORMAL",
    rangeEvidence: { high: 2000, low: 1900 },
    volatilityEvidence: { atrRatio: 1 },
    breakoutEvidence: null,
    trendEvidence: null,
    placesOrders: false,
    mutatesBroker: false,
    acceptsForExecution: false,
  };
  const refs = buildProductionEvidenceRefs({
    primaryTimeframe: "H1",
    assessmentTimestamp: TS,
    dataQualityStatus: "VALID",
    integrity: null,
    regime,
    fibonacci: null,
    chartPatterns: null,
    harmonic: null,
    mtf: null,
    marketStructure: null,
    supportResistance: null,
    liquidityReference: null,
    primaryCandles: series,
  });
  report.cases.regimeProjection = measFamily(refs, "MARKET_STRUCTURE");
}

writeFileSync("/tmp/ms010-dist-quality-probe.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
console.log("WROTE=/tmp/ms010-dist-quality-probe.json");
