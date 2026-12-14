/**
 * P09-F027 — Genuine HFM historical-adapter material-revision authority.
 * Does not inject availableAt after adapt. Distinguishes:
 * - COMPARABLE_UTC_CLOSE_FALLBACK → RETROSPECTIVE_SERIES_SNAPSHOT (no invented stamps)
 * - ENGINE3_MATERIAL_REVISION → POINT_IN_TIME_REVISION + FUTURE_AVAILABILITY when late
 */
import { describe, it, expect } from "vitest";
import { admitNumericalObservations } from "../../../../ai/market-data/mt5-hfm/mif/analysis/numerical-admission.js";
import {
  adaptHfmHistoricalBar,
  type MifHistoricalCanonicalCandle,
} from "../../../../ai/market-data/mt5-hfm/mif/adapters/historical-adapter.js";
import type { HfmHistoricalBar } from "../../../../ai/market-data/mt5-hfm/historical-engine";

const T0 = 1_700_000_000;
const OFFSET = 7200;

function asHist(c: unknown): MifHistoricalCanonicalCandle {
  return c as MifHistoricalCanonicalCandle;
}

function bar(
  ohlc: { open: number; high: number; low: number; close: number },
  over: Partial<HfmHistoricalBar> = {},
): HfmHistoricalBar {
  const brokerOpen = T0 + OFFSET;
  const openUtc = T0;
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
    timestampObservedAt: over.timestampObservedAt ?? new Date((T0 + 3600 + 5) * 1000).toISOString(),
    open: ohlc.open,
    high: ohlc.high,
    low: ohlc.low,
    close: ohlc.close,
    tickVolume: 100,
    realVolume: null,
    spread: 1,
    validationStatus: "ok",
    provenance: "native",
    ...over,
  };
}

describe("P09-F027 material revision authority (genuine adapter)", () => {
  it("UTC-close fallback qualifies RETROSPECTIVE_SERIES_SNAPSHOT; never uses receivedAt as availableAt", () => {
    const laterRetrieval = new Date((T0 + 20 * 3600) * 1000).toISOString();
    const original = adaptHfmHistoricalBar({
      bar: bar(
        { open: 1.1, high: 1.12, low: 1.09, close: 1.11 },
        { timestampObservedAt: new Date((T0 + 3600 + 5) * 1000).toISOString() },
      ),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    const revised = adaptHfmHistoricalBar({
      bar: bar(
        { open: 1.1, high: 1.12, low: 1.09, close: 1.107 },
        { timestampObservedAt: laterRetrieval },
      ),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(original.ok && revised.ok).toBe(true);
    if (!(original.ok && revised.ok)) return;

    const o = asHist(original.value);
    const r = asHist(revised.value);
    expect(r.close).not.toBe(o.close);
    expect(r.availableAtUtcSec).toBe(T0 + 3600);
    expect(r.receivedAt).toBe(laterRetrieval);
    expect(r.availableAtUtcSec).not.toBe(T0 + 20 * 3600);
    expect(r.revisionAvailabilityAuthority).toBe("COMPARABLE_UTC_CLOSE_FALLBACK");
    expect(r.historicalEvidenceClass).toBe("RETROSPECTIVE_SERIES_SNAPSHOT");
    expect(r.materialRevisionAvailableAtUtcSec ?? null).toBeNull();
    expect(r.validation?.warnings ?? []).toContain(
      "retrospective_series_snapshot_revision_availability",
    );

    // Historical cutoff after UTC close, before later retrieval — reconstruction admits
    // the revised OHLC; this is NOT point-in-time material-revision authority.
    const historicalCutoff = T0 + 5 * 3600;
    const adm = admitNumericalObservations({
      candles: [revised.value],
      mode: "strict",
      consumerAsOfSec: historicalCutoff,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(adm.admitted.length).toBe(1);
    expect(adm.admitted[0]!.close).toBe(1.107);
    expect(adm.withholdingReasons ?? []).not.toContain("FUTURE_AVAILABILITY");
    expect(asHist(adm.admitted[0]!).historicalEvidenceClass).toBe(
      "RETROSPECTIVE_SERIES_SNAPSHOT",
    );
  });

  it("authoritative materialRevisionAvailableAtUtcSec enables point-in-time FUTURE_AVAILABILITY withhold", () => {
    const materialAvail = T0 + 20 * 3600;
    const revised = adaptHfmHistoricalBar({
      bar: bar(
        { open: 1.1, high: 1.12, low: 1.09, close: 1.107 },
        {
          timestampObservedAt: new Date(materialAvail * 1000).toISOString(),
          materialRevisionAvailableAtUtcSec: materialAvail,
        },
      ),
      symbol: "EURUSD",
      timeframe: "H1",
      nowUtcSec: T0 + 50 * 3600,
    });
    expect(revised.ok).toBe(true);
    if (!revised.ok) return;
    const r = asHist(revised.value);
    expect(r.availableAtUtcSec).toBe(materialAvail);
    expect(r.revisionAvailabilityAuthority).toBe("ENGINE3_MATERIAL_REVISION");
    expect(r.historicalEvidenceClass).toBe("POINT_IN_TIME_REVISION");
    expect(r.materialRevisionAvailableAtUtcSec).toBe(materialAvail);

    const historicalCutoff = T0 + 5 * 3600;
    const admHist = admitNumericalObservations({
      candles: [revised.value],
      mode: "strict",
      consumerAsOfSec: historicalCutoff,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(admHist.admitted.length).toBe(0);
    expect(admHist.withholdingReasons).toContain("FUTURE_AVAILABILITY");

    const admNow = admitNumericalObservations({
      candles: [revised.value],
      mode: "strict",
      consumerAsOfSec: T0 + 21 * 3600,
      timeframe: "H1",
      providerSymbol: "EURUSD",
    });
    expect(admNow.admitted.length).toBe(1);
    expect(admNow.admitted[0]!.close).toBe(1.107);
  });
});
