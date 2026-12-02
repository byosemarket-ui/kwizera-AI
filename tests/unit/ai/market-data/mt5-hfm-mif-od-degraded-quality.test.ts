/**
 * Live OD dataQualityStatus=DEGRADED with freshness LIVE is an integrity refusal.
 * A forming tip and a weekend closure do not degrade. A confirmed missing
 * in-session bar does, and strategies keep the VALID|WARNING gate.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";
import {
  assessMifDataIntegrity,
  baseCanonicalCandle,
  createHfmCatalogSessionAuthority,
  MIF_QI_CONFIRMED_MISSING,
  runMifHfmOpportunityPipelineFromSeries,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import {
  __resetMifOdWorkerForTests,
  __setMifOdWorkerDepsForTests,
  __setMifOdWorkerStorageRootForTests,
  __tickMifOdWorkerForTests,
  disableMifOdWorker,
  enableMifOdWorker,
} from "../../../../ai/market-data/mt5-hfm/mif/production-integration/worker";

/** Flattened catalog shape matching the live HFM XAUUSD session fixture. */
const XAU_SESSIONS = {
  "0": { tradeFrom: 0, tradeTo: 0, quoteFrom: 0, quoteTo: 0 },
  "1": { tradeFrom: 3900, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "2": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "3": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "4": { tradeFrom: 3720, tradeTo: 86400, quoteFrom: 3600, quoteTo: 86400 },
  "5": { tradeFrom: 3720, tradeTo: 86280, quoteFrom: 3600, quoteTo: 86400 },
  "6": { tradeFrom: 0, tradeTo: 0, quoteFrom: 0, quoteTo: 0 },
  tradeSessionDays: 7,
  quoteSessionDays: 7,
};

const STEP = 3600;

function hour(iso: string): number {
  return Date.parse(iso) / 1000;
}

function candle(openTimeSec: number): MifCanonicalCandle {
  return baseCanonicalCandle({
    providerSymbol: "XAUUSD",
    timeframe: "H1",
    openTimeSec,
    closeTimeSec: openTimeSec + STEP,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000.4,
    tickVolume: 12,
    realVolume: null,
    collapsedVolume: null,
    volumeType: "tick",
    spread: 2,
    candleState: "CLOSED",
    priceBasis: "bid",
    timebase: "BROKER_SERVER",
    timezoneOffsetSec: null,
    brokerTimestampSec: openTimeSec,
    receivedAt: null,
    availableAt: null,
    availabilityStatus: "KNOWN",
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: "test",
    sourceMode: "HISTORICAL",
    sourceDataQuality: "ok",
    validation: { status: "ok", errors: [], warnings: [] },
    instrument: null,
  });
}

function bar(openTimeSec: number): HfmHistoricalBar {
  return {
    time: openTimeSec,
    open: 2000,
    high: 2001,
    low: 1999,
    close: 2000.4,
    tickVolume: 12,
    realVolume: null,
    spread: 2,
    validationStatus: "ok",
    provenance: "native",
  } as HfmHistoricalBar;
}

function hoursBetween(startSec: number, endSec: number, skip: number[] = []): number[] {
  const out: number[] = [];
  for (let t = startSec; t <= endSec; t += STEP) {
    if (!skip.includes(t)) out.push(t);
  }
  return out;
}

const auth = createHfmCatalogSessionAuthority({
  providerSymbol: "XAUUSD",
  sessions: XAU_SESSIONS,
  catalogVersion: "test",
});

describe("OD data quality — confirmed missing vs weekend and tip", () => {
  it("does not degrade a weekend closure or a contiguous closed tip", () => {
    expect(auth).not.toBeNull();
    // Friday trade window runs until 23:58, so the 23:00 bar is expected and present.
    // The hole after it is the weekend, which the catalog marks closed.
    const fri23 = hour("2024-01-05T23:00:00.000Z");
    const mon02 = hour("2024-01-08T02:00:00.000Z");
    const weekday = hoursBetween(hour("2024-01-02T02:00:00.000Z"), fri23);
    const after = hoursBetween(mon02, hour("2024-01-08T12:00:00.000Z"));
    const weekend = assessMifDataIntegrity({
      candles: [...weekday, ...after].map(candle),
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      expectedIntervalAuthority: auth,
    });
    expect(weekend.findings.some((f) => f.code === MIF_QI_CONFIRMED_MISSING)).toBe(false);
    expect(weekend.status).not.toBe("DEGRADED");

    const contiguous = assessMifDataIntegrity({
      candles: hoursBetween(
        hour("2024-01-02T02:00:00.000Z"),
        hour("2024-01-03T18:00:00.000Z"),
      ).map(candle),
      providerSymbol: "XAUUSD",
      timeframe: "H1",
      expectedIntervalAuthority: auth,
    });
    expect(contiguous.status).toBe("VALID");
  });

  it("degrades a resolved LIVE series when an in-session bar is confirmed missing and refuses candidates", () => {
    const start = hour("2024-01-02T02:00:00.000Z");
    const end = hour("2024-01-03T16:00:00.000Z");
    const missing = hour("2024-01-03T08:00:00.000Z");
    const opens = hoursBetween(start, end, [missing]);
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "XAUUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [{
          timeframe: "H1",
          bars: opens.map(bar),
          freshness: "LIVE",
          source: "HFM_MT5",
          newestTimestampSec: opens[opens.length - 1]!,
        }],
        assessmentTimestamp: "2024-01-03T16:30:00.000Z",
        expectedIntervalAuthority: auth,
      },
      { skipProbability: true, skipRanking: true },
    );

    expect(result.resolvedTimeframes).toContain("H1");
    expect(result.dataFreshness).toBe("LIVE");
    expect(result.dataQualityStatus).toBe("DEGRADED");
    expect(result.analysisStatus).toBe("OK_EMPTY_CANDIDATES");
    expect(result.odOutcomeCode).toBe("REFUSED_CONFIRMED_MISSING");
    expect(result.candidateCount).toBe(0);
    expect(result.timeframeSnapshots[0]?.integrityFindingCodes).toContain("CONFIRMED_MISSING");
    expect(result.warnings[0]).toMatch(/dataQualityStatus=DEGRADED/);
    expect(result.warnings[0]).toMatch(/CONFIRMED_MISSING/);
    expect(result.warnings[0]).toMatch(/VALID or WARNING/);
    expect(result.dataQualityDiagnostics?.explanation).toMatch(/CONFIRMED_MISSING/);
    expect(result.dataQualityDiagnostics?.explanation).toMatch(/analytical refusal/);
    expect(result.eligibility.length).toBeGreaterThan(0);
    expect(result.eligibility.every((e) => e.status !== "ELIGIBLE_FOR_DETECTION")).toBe(true);
    expect(
      result.eligibility.some((e) => /quality DEGRADED below minimum|DEGRADED below strategy minimum/.test(
        [...e.failed.map((f) => f.message), e.explanation].join(" "),
      )),
    ).toBe(true);
  });
});

describe("OD worker lastError on degraded empty run", () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "mif-od-degraded-"));
    __resetMifOdWorkerForTests();
    __setMifOdWorkerStorageRootForTests(tmp);
  });

  afterEach(async () => {
    await disableMifOdWorker();
    __resetMifOdWorkerForTests();
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("records the integrity refusal without treating the tick as a crash", async () => {
    __setMifOdWorkerDepsForTests({
      dependenciesHealthy: async () => ({ ok: true, reason: null }),
      runPipeline: async () => ({
        analysisStatus: "OK_EMPTY_CANDIDATES",
        dataQualityStatus: "DEGRADED",
        candidateCount: 0,
        dataQualityDiagnostics: {
          explanation:
            "analysisStatus=OK_EMPTY_CANDIDATES; dataQualityStatus=DEGRADED; integrity=H1=DEGRADED[CONFIRMED_MISSING]; analytical refusal",
        },
        e4PolicyDenied: false,
        errors: [],
        warnings: [],
        requestId: "req-degraded",
        persistence: { persisted: true, runId: "run-degraded", candidateIds: [], created: true },
      }) as never,
    });
    await enableMifOdWorker({ symbol: "XAUUSD", intervalMs: 300_000 });
    const after = await __tickMifOdWorkerForTests();
    expect(after.lastStatus).toBe("OK_EMPTY_CANDIDATES");
    expect(after.recoveryStatus).toBe("IDLE");
    expect(after.lastError).toMatch(/CONFIRMED_MISSING/);
    expect(after.lastError).toMatch(/analytical refusal/);
  });
});
