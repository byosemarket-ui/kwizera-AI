import { describe, expect, it } from "vitest";
import * as mif from "../../../../ai/market-data/mt5-hfm/mif/index.js";
import { resolvePointInTimeFibCatalog } from "../../../../ai/market-data/mt5-hfm/mif/analysis/fibonacci/catalog.js";

/**
 * P12-F009 — point-in-time (HISTORICAL_AS_OF) catalog consumption.
 * Separates a missing software pathway (now provided: resolvePointInTimeFibCatalog + the pipeline
 * `historicalCatalogSnapshot` input) from missing broker data (a negative here, never silently replaced
 * with a live/current catalog).
 */
const { assessMifFibonacci: fib, assessMifDataIntegrity: integrity, baseCanonicalCandle: base,
  mifInstrumentFromHfmCatalog: instrument } = mif;
const iso = (t: number) => new Date(1000 * t).toISOString();
const T = 1704067200;
const authority = { authorityId: "fixture", authorityVersion: "1", isExpectedOpen: () => "unknown" as const, listExpectedOpensBetween: () => "unsupported" as const };
const unit = 0.00001;
const row = { symbol: "EURUSD", provider: "HFM_MT5", lifecycle: "ACTIVE", brokerServer: "HFM-Server", catalogVersion: "cat-v1",
  description: "EURUSD", digits: 5, point: unit, tickSize: unit, sessions: undefined as unknown };
const snap = (over: Record<string, unknown> = {}) => ({ brokerServer: "HFM-Server", catalogVersion: "cat-v1", ingestedAt: iso(T), freshness: "COMPLETE", symbols: [row], ...over });

function make(n = 20, tf = "H1", sign = 1) {
  const inst = instrument({ ...row, catalogVersion: "cat-v1" } as Parameters<typeof instrument>[0]);
  const step = 3600;
  const candles = Array.from({ length: n }, (_, i) => {
    const openTimeSec = T + i * step, t = openTimeSec + step;
    const x = 110000 + sign * [0, -10, -40, -12, 10, 40, 20, -10, -35, -5, 15, 50, 16, 0, -28, 0, 22, 54, 20, 1][i % 20]!;
    const p = (v: number) => Number(((x + v) * unit).toFixed(5));
    return { ...base({ providerSymbol: "EURUSD", timeframe: tf, openTimeSec, closeTimeSec: t, open: p(-1), close: p(1), high: p(4), low: p(-4), tickVolume: 1,
      realVolume: null, collapsedVolume: null, spread: null, timezoneOffsetSec: null, brokerTimestampSec: null, volumeType: "tick", candleState: "CLOSED",
      priceBasis: "bid", timebase: "UTC", receivedAt: iso(t), availableAt: iso(t), availabilityStatus: "KNOWN", sourceDialect: "hfm.historical-bar",
      sourceProvenance: "controlled", sourceMode: "HISTORICAL", sourceDataQuality: "ok", validation: { status: "ok", errors: [], warnings: [] }, instrument: inst } as Parameters<typeof base>[0]),
      openTimeUtc: openTimeSec, availableAtUtcSec: t, materialRevisionAvailableAtUtcSec: t, materialRevisionId: i + 1,
      revisionAvailabilityAuthority: "SYSTEM_FIRST_SEEN", materialRevisionSource: "SYSTEM_FIRST_SEEN" };
  });
  const args = { candles, instrument: inst, providerSymbol: "EURUSD", timeframe: tf, assessmentTimestamp: iso(T + n * step + 1),
    evaluation: "HISTORICAL_AS_OF" as const, catalog: { server: "HFM-Server", version: "cat-v1", knownAt: iso(T), historical: true },
    openSchedule: { providerId: "HFM_MT5" as const, providerSymbol: "EURUSD", timeframe: tf, sourceRecordId: "controlled", timeDomain: "BROKER_SERVER" as const,
      coverageStartSec: T, coverageEndSec: T + n * step, knownAtUtcSec: T, expectedOpens: candles.map((c) => c.openTimeSec) },
    expectedIntervalAuthority: authority };
  return { ...args, quality: { kind: "step1-data-integrity" as const, assessment: integrity(args) } };
}
const cutoffOf = (x: { assessmentTimestamp: string }) => Math.floor(Date.parse(x.assessmentTimestamp) / 1000);

describe("P12-F009 point-in-time catalog resolver", () => {
  it("positive: a catalog known at or before the cutoff resolves and is marked historical", () => {
    const r = resolvePointInTimeFibCatalog(snap(), "EURUSD", T + 100, "HFM-Server");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.catalog).toEqual({ server: "HFM-Server", knownAt: iso(T), version: "cat-v1", historical: true });
      expect(r.instrument.catalogVersion).toBe("cat-v1");
      expect(r.instrument.metadataComplete).toBe(true);
    }
  });
  it.each([
    ["missing catalog", null, "CATALOG_MISSING"],
    ["future catalog", snap({ ingestedAt: iso(T + 10_000) }), "CATALOG_FUTURE_AT_CUTOFF"],
    ["missing knowledge time", snap({ ingestedAt: undefined }), "CATALOG_KNOWLEDGE_TIME_MISSING"],
    ["unparseable knowledge time", snap({ ingestedAt: "not-a-time" }), "CATALOG_KNOWLEDGE_TIME_MISSING"],
    ["incomplete catalog", snap({ freshness: "PARTIAL" }), "CATALOG_NOT_COMPLETE"],
    ["last-known (current) catalog", snap({ freshness: "LAST_KNOWN" }), "CATALOG_NOT_COMPLETE"],
    ["symbol absent", snap({ symbols: [] }), "CATALOG_SYMBOL_UNAVAILABLE"],
    ["inactive symbol", snap({ symbols: [{ ...row, lifecycle: "RETIRED" }] }), "CATALOG_SYMBOL_UNAVAILABLE"],
    ["row/server disagreement", snap({ symbols: [{ ...row, brokerServer: "Other" }] }), "CATALOG_SERVER_MISMATCH"],
    ["version disagreement", snap({ catalogVersion: "cat-v2" }), "CATALOG_VERSION_MISMATCH"],
  ] as const)("negative: %s", (_n, s, reason) => {
    const r = resolvePointInTimeFibCatalog(s as never, "EURUSD", T + 100, null);
    expect(r).toEqual({ ok: false, reason });
  });
  it("negative: wrong expected server and invalid cutoff", () => {
    expect(resolvePointInTimeFibCatalog(snap(), "EURUSD", T + 100, "Other-Server")).toEqual({ ok: false, reason: "CATALOG_SERVER_MISMATCH" });
    expect(resolvePointInTimeFibCatalog(snap(), "EURUSD", Number.NaN, null)).toEqual({ ok: false, reason: "INVALID_CUTOFF" });
    expect(resolvePointInTimeFibCatalog(snap(), "EURUSD", 0, null)).toEqual({ ok: false, reason: "INVALID_CUTOFF" });
  });
});

describe("P12-F009 controlled HISTORICAL_AS_OF fixtures through the Fibonacci engine", () => {
  const x = make();
  const cutoff = cutoffOf(x);
  const resolved = resolvePointInTimeFibCatalog(snap(), "EURUSD", cutoff, "HFM-Server");

  it("positive: resolved historical catalog yields an eligible HISTORICAL_AS_OF assessment", () => {
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const z = fib({ ...x, instrument: resolved.instrument, catalog: resolved.catalog });
    expect(z.evidence?.reasons).toEqual([]);
    expect(z.evidence?.eligible).toBe(true);
  });

  it("negatives: no usable catalog / wrong evaluation => never eligible", () => {
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const ok = { ...x, instrument: resolved.instrument, catalog: resolved.catalog };
    // missing catalog (nothing is substituted)
    expect(fib({ ...ok, catalog: null }).evidence?.eligible).toBe(false);
    // future catalog knowledge time relative to the cutoff
    expect(fib({ ...ok, catalog: { ...resolved.catalog, knownAt: iso(cutoff + 5000) } }).evidence?.eligible).toBe(false);
    // wrong server / version bound to instrument
    expect(fib({ ...ok, catalog: { ...resolved.catalog, server: "" } }).evidence?.eligible).toBe(false);
    expect(fib({ ...ok, catalog: { ...resolved.catalog, version: "cat-vX" } }).evidence?.eligible).toBe(false);
    // catalog not marked historical while replaying as-of
    expect(fib({ ...ok, catalog: { ...resolved.catalog, historical: false } }).evidence?.eligible).toBe(false);
    // retrospective / live references cannot masquerade as a historical as-of publication
    expect(fib({ ...ok, evaluation: "LIVE" as const }).evidence?.eligible).toBe(false);
    expect(fib({ ...ok, evaluation: "RETROSPECTIVE" as const }).evidence?.eligible).not.toBe(true);
  });

  it("negatives: wrong interval, missing knowledge time and future revision on the series", () => {
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const ok = { ...x, instrument: resolved.instrument, catalog: resolved.catalog };
    // wrong interval: a gap in the expected schedule
    expect(fib({ ...ok, candles: x.candles.filter((_, i) => i !== 15) }).evidence?.eligible).toBe(false);
    // missing revision knowledge time
    expect(fib({ ...ok, candles: x.candles.map((c, i) => (i === 19 ? { ...c, materialRevisionAvailableAtUtcSec: null } : c)) }).evidence?.eligible).toBe(false);
    // future revision (available after the cutoff)
    const later = cutoff + 7200;
    expect(fib({ ...ok, candles: x.candles.map((c, i) => (i === 19 ? { ...c, availableAt: iso(later), availableAtUtcSec: later, materialRevisionAvailableAtUtcSec: later } : c)) }).evidence?.eligible).toBe(false);
  });

  it("full-input vs independently built causal-prefix equivalence (same assessment id)", () => {
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    const full = make(20);
    const prefix = make(17);
    const rf = resolvePointInTimeFibCatalog(snap(), "EURUSD", cutoffOf(full), null);
    const rp = resolvePointInTimeFibCatalog(snap(), "EURUSD", cutoffOf(prefix), null);
    if (!rf.ok || !rp.ok) throw new Error("catalog");
    const prefixAssessment = fib({ ...prefix, instrument: rp.instrument, catalog: rp.catalog });
    expect(prefixAssessment.evidence?.eligible).toBe(true);
    // The prefix as-of assessment must equal the assessment from the full series cut at the same causal point.
    const fromFull = fib({ ...prefix, candles: full.candles.slice(0, 17), instrument: rp.instrument, catalog: rp.catalog });
    expect(fromFull.assessmentId).toBe(prefixAssessment.assessmentId);
    // Later bars never change the earlier as-of assessment.
    expect(fromFull.evidence?.anchors).toEqual(prefixAssessment.evidence?.anchors);
  });
});
