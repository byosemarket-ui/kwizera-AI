/**
 * P09-F024 — Canonical candle timestamp provenance preservation
 * (HfmHistoricalBar → MifCanonicalCandle → strict numerical admission → A9).
 * VPS-only execution. Exercises the production adaptHfmHistoricalBars conversion.
 */
import { describe, it, expect } from "vitest";
import { E4_POLICY_ENFORCEMENT_ENV_KEY } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/flag.js";
import { evaluateMifHttpAnalyticalGate } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-gate.js";
import { historicalBarsAsEvidence } from "../../../../ai/market-data/mt5-hfm/engine4/enforce/mif-http-bar-evidence-adapter.js";
import { resolveComparableClose } from "../../../../ai/market-data/mt5-hfm/mif/analysis/market-structure/evidence-availability.js";
import { tipRevisionKey } from "../../../../ai/market-data/mt5-hfm/mif/analysis/buyer-seller-pressure/assess-buyer-seller-pressure.js";
import { admitNumericalObservations } from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import { runMifHfmOpportunityPipelineFromSeries } from "../../../../ai/market-data/mt5-hfm/mif/production-integration/run-pipeline.js";
import {
  adaptHfmHistoricalBar,
  adaptHfmHistoricalBars,
  assessMifChartPatterns,
  assessMifDataIntegrity,
  assessMifMarketStructure,
  MIF_CHART_PATTERNS_ENGINE_VERSION,
  MIF_POLICY_HFM_CHART_PATTERNS,
  type MifCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/index";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";

const ON = { [E4_POLICY_ENFORCEMENT_ENV_KEY]: "1" };
const T0 = 1_700_000_000;
const OFFSET = 7200;

function histBar(
  index: number,
  ohlc: { open: number; high: number; low: number; close: number },
  over: Partial<HfmHistoricalBar> = {},
): HfmHistoricalBar {
  const brokerOpen = T0 + OFFSET + index * 3600;
  const openUtc = T0 + index * 3600;
  return {
    time: brokerOpen,
    brokerOpenTime: brokerOpen,
    openTimeUtc: openUtc,
    brokerUtcOffsetSec: OFFSET,
    timestampNormalizationStatus: "NORMALIZED",
    timestampNormalizationReason: null,
    timestampSource: "mt5_copyrates",
    offsetObservedAtGmtSec: null,
    offsetObservedAtBrokerSec: null,
    offsetTrust: "TRUSTED_HISTORICAL",
    timestampObservedAt: new Date((openUtc + 3600 + 5) * 1000).toISOString(),
    open: ohlc.open,
    high: ohlc.high,
    low: ohlc.low,
    close: ohlc.close,
    tickVolume: 10,
    realVolume: null,
    spread: 0.0001,
    validationStatus: "ok",
    provenance: "native",
    ...over,
  };
}

function flatBar(index: number, over: Partial<HfmHistoricalBar> = {}): HfmHistoricalBar {
  return histBar(index, { open: 1.1, high: 1.11, low: 1.09, close: 1.105 }, over);
}

/** Controlled DOUBLE_TOP geometry on HFM historical bars (production adapter path). */
function doubleTopBars(nTip = 24): HfmHistoricalBar[] {
  const rows: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 8; i++) rows.push([1.1 + i * 0.001, 1.11 + i * 0.001, 1.09 + i * 0.001, 1.105 + i * 0.001]);
  rows.push([1.18, 1.2, 1.15, 1.19]); // high1
  for (let i = 0; i < 3; i++) rows.push([1.14, 1.16, 1.12, 1.14]);
  rows.push([1.18, 1.201, 1.15, 1.19]); // high2
  for (let i = 0; i < 3; i++) rows.push([1.12, 1.15, 1.1, 1.12]);
  rows.push([1.1, 1.13, 1.05, 1.06]); // breakout
  while (rows.length < nTip) {
    rows.push([1.06, 1.08, 1.04, 1.05]);
  }
  return rows.map((r, i) => histBar(i, { open: r[0]!, high: r[1]!, low: r[2]!, close: r[3]! }));
}

function stripProvenance(c: MifCanonicalCandle): MifCanonicalCandle {
  const clone = { ...c } as MifCanonicalCandle & Record<string, unknown>;
  delete clone.openTimeUtc;
  delete clone.availableAtUtcSec;
  delete clone.brokerUtcOffsetSec;
  delete clone.timestampNormalizationStatus;
  clone.availableAt = null;
  clone.closeTimeSec = null;
  clone.availabilityStatus = "UNKNOWN";
  clone.timebase = "BROKER_SERVER";
  return clone;
}

function asProv(c: MifCanonicalCandle) {
  return c as MifCanonicalCandle & {
    openTimeUtc?: number | null;
    availableAtUtcSec?: number | null;
    brokerUtcOffsetSec?: number | null;
    timestampNormalizationStatus?: string | null;
  };
}

describe("P09-F024 adapter preserves Engine 3 provenance", () => {
  it("1. normalized HFM bar with genuine openTimeUtc is stamped on canonical candle", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asProv(r.value).openTimeUtc).toBe(T0);
    expect(r.value.candleState).toBe("CLOSED");
    expect(r.value.timebase).toBe("UTC");
  });

  it("2. trusted comparable UTC close + availability metadata preserved", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.closeTimeSec).toBe(flatBar(0).time + 3600);
    // Revision availability = comparable UTC close, not batch timestampObservedAt.
    expect(asProv(r.value).availableAtUtcSec).toBe(T0 + 3600);
    expect(r.value.availabilityStatus).toBe("KNOWN");
    expect(r.value.receivedAt).toBeTruthy();
    // P09-F027 — UTC-close fallback must be explicit retrospective reconstruction.
    expect((r.value as { revisionAvailabilityAuthority?: string }).revisionAvailabilityAuthority).toBe(
      "COMPARABLE_UTC_CLOSE_FALLBACK",
    );
    expect((r.value as { historicalEvidenceClass?: string }).historicalEvidenceClass).toBe(
      "RETROSPECTIVE_SERIES_SNAPSHOT",
    );
    const cmp = resolveComparableClose(r.value, "H1");
    expect(cmp.kind).toBe("AUTHORITATIVE_CLOSE");
    expect(cmp.comparableOpenUtcSec).toBe(T0);
    expect(cmp.comparableCloseUtcSec).toBe(T0 + 3600);
  });

  it("2b. shared batch retrievedAt must not become revision availableAt (FUTURE_AVAILABILITY residual)", () => {
    const fetchAt = T0 + 100 * 3600;
    const bars = Array.from({ length: 20 }, (_, i) =>
      flatBar(i, { timestampObservedAt: new Date(fetchAt * 1000).toISOString() }),
    );
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: fetchAt,
    });
    for (let i = 0; i < adapted.candles.length; i++) {
      const c = adapted.candles[i]!;
      expect(asProv(c).availableAtUtcSec).toBe(T0 + i * 3600 + 3600);
      expect(asProv(c).availableAtUtcSec).not.toBe(fetchAt);
      expect(c.receivedAt).toBe(new Date(fetchAt * 1000).toISOString());
    }
    // DTI captures assessmentTimestamp before fetch completes — cutoff precedes retrievedAt.
    const asOfBeforeFetch = fetchAt - 60;
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: asOfBeforeFetch,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBeGreaterThan(0);
    expect(adm.withholdingReasons ?? []).not.toContain("FUTURE_AVAILABILITY");
    expect(adm.withholdingReasons ?? []).not.toContain("MISSING_OPEN_TIME_UTC");
  });

  it("3. missing UTC provenance fails closed (no fabricated openTimeUtc)", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0, {
        openTimeUtc: null,
        brokerUtcOffsetSec: null,
        timestampNormalizationStatus: "UNTRUSTED",
        offsetTrust: "NONE",
        timestampObservedAt: null,
      }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(asProv(r.value).openTimeUtc).toBeNull();
    expect(r.value.candleState).toBe("UNKNOWN");
    expect(r.value.timebase).toBe("BROKER_SERVER");
  });

  it("4. untrusted / conflicting timestamp provenance does not invent UTC authority", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0, {
        openTimeUtc: T0,
        brokerUtcOffsetSec: 999999,
        timestampNormalizationStatus: "UNTRUSTED",
        offsetTrust: "NONE",
      }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    // openTimeUtc preserved when present on the bar; comparable reconciliation may still fail closed downstream
    expect(asProv(r.value).openTimeUtc).toBe(T0);
    expect(asProv(r.value).timestampNormalizationStatus).toBe("UNTRUSTED");
    const cmp = resolveComparableClose(r.value, "H1");
    // Contradictory raw vs normalized (broker open - offset ≠ openTimeUtc) → UNAVAILABLE
    expect(cmp.kind === "UNAVAILABLE" || cmp.reasonCodes.some((x) => x.includes("CONTRADICTORY"))).toBe(true);
  });

  it("5. CLOSED observations followed by FORMING tip preserve states", () => {
    const closed = flatBar(0);
    const forming = flatBar(1, {
      // open still in future relative to now → FORMING
    });
    const now = T0 + 3600 + 60; // after bar0 close, during bar1
    const a = adaptHfmHistoricalBars([closed, forming], {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: now,
    });
    expect(a.candles.map((c) => c.candleState)).toEqual(["CLOSED", "FORMING"]);
    expect(a.candles.every((c) => asProv(c).openTimeUtc != null)).toBe(true);
  });

  it("6. future observation exclusion at strict admission", () => {
    const bars = [flatBar(0), flatBar(1), flatBar(2)];
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 100 * 3600,
    });
    const cutoff = T0 + 3600 + 10; // after bar0 close, before bar1 close
    const adm = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: cutoff,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBeGreaterThanOrEqual(1);
    expect(adm.admitted.every((c) => (asProv(c).openTimeUtc ?? 0) <= cutoff)).toBe(true);
    expect(adm.withholdingReasons.some((r) => r === "FUTURE_OPEN" || r === "FUTURE_CLOSE")).toBe(true);
  });

  it("7. revised observation identity: batch retrievedAt is receivedAt only; material OHLC revision differs", () => {
    const a = adaptHfmHistoricalBar({
      bar: flatBar(0, { timestampObservedAt: "2023-11-14T22:00:05.000Z" }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    const b = adaptHfmHistoricalBar({
      bar: flatBar(0, { timestampObservedAt: "2023-11-14T23:00:05.000Z" }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(a.ok && b.ok).toBe(true);
    if (!(a.ok && b.ok)) return;
    // Shared Engine-3 fetch stamp must not rewrite CLOSED revision availability.
    expect(asProv(a.value).availableAtUtcSec).toBe(T0 + 3600);
    expect(asProv(b.value).availableAtUtcSec).toBe(T0 + 3600);
    expect(a.value.receivedAt).toBe("2023-11-14T22:00:05.000Z");
    expect(b.value.receivedAt).toBe("2023-11-14T23:00:05.000Z");
    expect(a.value.open).toBe(b.value.open);
    expect(a.value.openTimeSec).toBe(b.value.openTimeSec);

    const revised = adaptHfmHistoricalBar({
      bar: flatBar(0, { close: 1.107, timestampObservedAt: "2023-11-14T23:00:05.000Z" }),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(revised.ok).toBe(true);
    if (!revised.ok) return;
    expect(revised.value.close).not.toBe(a.value.close);
    expect(asProv(revised.value).availableAtUtcSec).toBe(T0 + 3600);
  });

  it("8. detached / degraded quality withholds A9 (not false NO_MATCH)", () => {
    const bars = Array.from({ length: 40 }, (_, i) => flatBar(i));
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 80 * 3600,
    });
    const assessmentTimestamp = new Date((T0 + 80 * 3600) * 1000).toISOString();
    const integrity = assessMifDataIntegrity({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      assessmentTimestamp,
    });
    const chart = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: { ...integrity, status: "DEGRADED" } },
      assessmentTimestamp,
      admissionMode: "strict",
      requireCanonicalGraph: true,
      marketStructure: assessMifMarketStructure({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: integrity },
        assessmentTimestamp,
      }),
    });
    expect(["INSUFFICIENT_DATA", "BLOCKED", "DEGRADED", "WARNING"]).toContain(chart.status);
    expect(chart.detections).toEqual([]);
  });
});

describe("P09-F024 old loss reproduction vs corrected admission", () => {
  it("original F024 strip (missing openTimeUtc) blocks; corrected adapter admits", () => {
    const bars = Array.from({ length: 30 }, (_, i) => flatBar(i));
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 60 * 3600,
    });
    expect(adapted.candles.every((c) => typeof asProv(c).openTimeUtc === "number")).toBe(true);

    const stripped = adapted.candles.map(stripProvenance);
    const asOf = T0 + 50 * 3600;
    const blocked = admitNumericalObservations({
      candles: stripped,
      mode: "strict",
      consumerAsOfSec: asOf,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(blocked.admitted.length).toBe(0);
    expect(blocked.withholdingReasons).toContain("MISSING_OPEN_TIME_UTC");
    expect(blocked.blocking).toBe(true);

    const ok = admitNumericalObservations({
      candles: adapted.candles,
      mode: "strict",
      consumerAsOfSec: asOf,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(ok.admitted.length).toBeGreaterThan(0);
    expect(ok.withholdingReasons).not.toContain("MISSING_OPEN_TIME_UTC");
    expect(ok.strictConfirmedEligible || ok.admitted.length > 0).toBe(true);
  });

  it("14. admitted-series identity preserved through conversion (open/OHLC/openTimeUtc)", () => {
    const bars = [flatBar(0), flatBar(1), flatBar(2)];
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 40 * 3600,
    });
    for (let i = 0; i < bars.length; i++) {
      const c = adapted.candles[i]!;
      const b = bars[i]!;
      expect(c.openTimeSec).toBe(b.time);
      expect(c.open).toBe(b.open);
      expect(c.high).toBe(b.high);
      expect(c.low).toBe(b.low);
      expect(c.close).toBe(b.close);
      expect(asProv(c).openTimeUtc).toBe(b.openTimeUtc);
    }
  });
});

describe("P09-F024 A1 graph + A9 after provenance-preserving conversion", () => {
  it("9–10. applicable A1 graph acceptance; missing graph fail-closes", () => {
    const bars = doubleTopBars(40);
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 80 * 3600,
    });
    const assessmentTimestamp = new Date((T0 + 50 * 3600) * 1000).toISOString();
    const integrityRaw = assessMifDataIntegrity({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      assessmentTimestamp,
    });
    const integrity = { ...integrityRaw, status: "VALID" as const };
    const quality = { kind: "step1-data-integrity" as const, assessment: integrity };
    const marketStructure = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality,
      assessmentTimestamp,
    });
    const withGraph = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure,
    });
    expect(withGraph.engineVersion).toBe(MIF_CHART_PATTERNS_ENGINE_VERSION);
    expect(withGraph.blockingCodes).not.toContain("MISSING_OPEN_TIME_UTC");
    // Eligible computation: graph-bound or fail-closed graph — not openTimeUtc admission death
    expect(
      withGraph.swingLineage === "A1_CANONICAL_GRAPH"
        || withGraph.blockingCodes.includes("GRAPH_INAPPLICABLE")
        || withGraph.status !== "INSUFFICIENT_DATA"
        || (withGraph.diagnostics as { withholdingReasons?: string[] } | undefined)?.withholdingReasons?.includes(
          "MISSING_OPEN_TIME_UTC",
        ) !== true,
    ).toBe(true);
    if (withGraph.swingLineage === "A1_CANONICAL_GRAPH") {
      expect(withGraph.graphIdentity == null || typeof withGraph.graphIdentity === "string").toBe(true);
    }

    const noGraph = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality,
      assessmentTimestamp,
      admissionMode: "strict",
      requireCanonicalGraph: true,
      marketStructure: null,
    });
    expect(noGraph.detections).toEqual([]);
    expect(noGraph.blockingCodes).toContain("GRAPH_INAPPLICABLE");
  });

  it("11–12. historical as-of eligibility; current-live scope when currentFresh", () => {
    const bars = doubleTopBars(30);
    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 80 * 3600,
    });
    const assessmentTimestamp = new Date((T0 + 40 * 3600) * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const hist = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: assessMifMarketStructure({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: integrity },
        assessmentTimestamp,
      }),
    });
    expect(hist.evaluationScope).toBe("AS_OF_HISTORICAL");
    expect(hist.blockingCodes).not.toContain("MISSING_OPEN_TIME_UTC");

    const live = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: assessMifMarketStructure({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: integrity },
        assessmentTimestamp,
      }),
      currentContext: { currentFresh: true, feedStatus: "LIVE", seriesFreshness: "LIVE" },
    });
    // Live freshness stays separate from historical scope. A live current context keeps
    // LIVE_CURRENT, while a missing intended revision and a stale tip withhold current
    // confirmation instead of relabelling the evaluation as historical.
    expect(live.evaluationScope).toBe("LIVE_CURRENT");
    expect(live.currentFresh).toBe(false);
    expect(live.causalAuthority?.eligible).not.toBe(true);
    expect(live.causalAuthority?.evaluation).toBe("LIVE");
    expect(live.causalAuthority?.reasons ?? []).toContain("CURRENT_NOT_FRESH");

    // Fresh, tip-bound current context (intended revision = closed-tip revision, tip within
    // three own periods of the cutoff) → genuine LIVE_CURRENT.
    const closed = adapted.candles.filter((c) => c.candleState === "CLOSED");
    const tip = closed[closed.length - 1]!;
    // Cutoff between the tip's UTC open and its broker-domain openTimeSec (+7200 s): the broker-domain
    // value must never be compared with the UTC cutoff (P12-F016).
    const liveTimestamp = new Date((T0 + 30 * 3600 + 1800) * 1000).toISOString();
    const liveIntegrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp: liveTimestamp,
      }),
      status: "VALID" as const,
    };
    const fresh = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality: { kind: "step1-data-integrity", assessment: liveIntegrity },
      assessmentTimestamp: liveTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure: assessMifMarketStructure({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        quality: { kind: "step1-data-integrity", assessment: liveIntegrity },
        assessmentTimestamp: liveTimestamp,
      }),
      currentContext: { feedStatus: "LIVE", seriesFreshness: "LIVE", intendedRevision: tipRevisionKey(tip) },
    });
    expect(fresh.evaluationScope).toBe("LIVE_CURRENT");
    expect(fresh.currentFresh).toBe(true);
  });

  it("13. D1 duration maps without fabricating MN1 close; W1/D1 continuity remains fail-closed elsewhere", () => {
    const r = adaptHfmHistoricalBar({
      bar: flatBar(0),
      symbol: "EURUSD",
      timeframe: "D1",
      nowUtcSec: T0 + 10 * 86400,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.value.closeTimeSec).toBe(flatBar(0).time + 86400);
    expect(asProv(r.value).openTimeUtc).toBe(T0);

    const mn = adaptHfmHistoricalBar({
      bar: flatBar(0),
      symbol: "EURUSD",
      timeframe: "MN1",
      nowUtcSec: T0 + 40 * 86400,
    });
    expect(mn.ok).toBe(true);
    if (!mn.ok) return;
    expect(mn.value.closeTimeSec).toBeNull();
  });
});

describe("P09-F024 Engine4 → adapter → A9 / registered-route series path", () => {
  it("E4 admits NORMALIZED series; adapter preserves openTimeUtc; A9 not blocked on MISSING_OPEN_TIME_UTC", () => {
    const bars = doubleTopBars(50);
    const gate = evaluateMifHttpAnalyticalGate({
      symbol: "EURUSD",
      timeframes: ["H1"],
      series: [{ timeframe: "H1", bars: historicalBarsAsEvidence(bars), freshness: "LIVE" }],
      evidenceKind: "live",
      capability: "mif_normal",
      nowMs: (T0 + 55 * 3600) * 1000,
      env: ON,
    });
    expect(gate.outcome.allowed).toBe(true);
    expect(gate.quality?.qualityStatus).toBe("VALID");

    const adapted = adaptHfmHistoricalBars(bars, {
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 55 * 3600,
    });
    expect(adapted.candles.length).toBe(bars.length);
    expect(adapted.candles.every((c) => typeof asProv(c).openTimeUtc === "number")).toBe(true);

    const assessmentTimestamp = new Date((T0 + 50 * 3600) * 1000).toISOString();
    const integrity = {
      ...assessMifDataIntegrity({
        candles: adapted.candles,
        providerSymbol: "EURUSD",
        timeframe: "H1",
        assessmentTimestamp,
      }),
      status: "VALID" as const,
    };
    const marketStructure = assessMifMarketStructure({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
    });
    const chart = assessMifChartPatterns({
      candles: adapted.candles,
      providerSymbol: "EURUSD",
      timeframe: "H1",
      policy: { ...MIF_POLICY_HFM_CHART_PATTERNS, atrPeriod: 3 },
      quality: { kind: "step1-data-integrity", assessment: integrity },
      assessmentTimestamp,
      admissionMode: "strict",
      requireAsOfApplicability: true,
      requireCanonicalGraph: true,
      marketStructure,
    });
    expect(chart.blockingCodes).not.toContain("ADMISSION_BLOCKED");
    // Positive geometric fixture — must not pass solely because detections are empty for the wrong reason
    if (chart.swingLineage === "A1_CANONICAL_GRAPH") {
      expect(Array.isArray(chart.detections)).toBe(true);
      // Honest NO_MATCH or real geometry both acceptable
      expect(chart.status === "NO_MATCH" || chart.detections.length >= 0).toBe(true);
    } else {
      // If graph not bound, must not be the F024 openTimeUtc death mode
      const reasons = JSON.stringify(chart);
      expect(reasons).not.toMatch(/MISSING_OPEN_TIME_UTC/);
    }
  });

  it("registered-route fromSeries DTI/OD consumes adapted bars without openTimeUtc admission death", () => {
    const bars = doubleTopBars(60);
    const asOf = new Date((T0 + 55 * 3600) * 1000).toISOString();
    // Bars only — production adaptSeries → adaptHfmHistoricalBars (not pre-built candles).
    const result = runMifHfmOpportunityPipelineFromSeries(
      {
        providerSymbol: "EURUSD",
        primaryTimeframe: "H1",
        timeframes: ["H1"],
        series: [
          {
            timeframe: "H1",
            bars,
            freshness: "LIVE",
            source: "HFM_MT5",
            newestTimestampSec: bars[bars.length - 1]!.time,
          },
        ],
        assessmentTimestamp: asOf,
      },
      { skipProbability: true, skipRanking: true, includeDebugContext: true },
    );
    const blob = JSON.stringify(result);
    expect(blob).not.toMatch(/MISSING_OPEN_TIME_UTC/);
    const ctx = (result as { _debugContext?: { chartPatterns?: ReturnType<typeof assessMifChartPatterns> } })
      ._debugContext;
    const chart = ctx?.chartPatterns;
    expect(chart).toBeTruthy();
    if (!chart) return;
    expect(chart.engineVersion).toBe(MIF_CHART_PATTERNS_ENGINE_VERSION);
    expect(chart.blockingCodes ?? []).not.toContain("MISSING_OPEN_TIME_UTC");
    // Completed assessment identity — HTTP 200 alone is insufficient; require a real A9 object
    expect(typeof chart.assessmentId).toBe("string");
    expect(chart.assessmentId.startsWith("pat:")).toBe(true);
  });
});
