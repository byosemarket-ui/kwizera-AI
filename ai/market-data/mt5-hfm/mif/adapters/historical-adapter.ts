/**
 * Phase 5B.1 — HfmHistoricalBar → MifCanonicalCandle (closed only when proven).
 * P09-F024 — preserve Engine 3 timestamp provenance onto the canonical candle so
 * strict numerical admission (openTimeUtc / AUTHORITATIVE_CLOSE / revision availability)
 * can consume the same NORMALIZED observation Engine 4 already admitted.
 */
import type { HfmHistoricalBar } from "../../historical-engine.js";
import {
  baseCanonicalCandle,
  classifyVolumeType,
  deriveCloseTimeSec,
  isFiniteOhlc,
  resolveTimeframeDurationSec,
  type MifCanonicalCandle,
} from "../canonical/candle.js";
import type { MifCandleState } from "../canonical/types.js";
import {
  buildMifInstrumentStub,
  type MifCanonicalInstrument,
} from "../canonical/instrument.js";
import { mifFail, mifOk, type MifAdapterResult } from "./adapter-errors.js";

export interface AdaptHfmHistoricalBarInput {
  bar: HfmHistoricalBar;
  symbol: string;
  timeframe: string;
  instrument?: MifCanonicalInstrument | null;
  /** UTC seconds for close-boundary checks; defaults to Date.now()/1000. */
  nowUtcSec?: number | null;
}

/** Additive Engine-3 provenance fields consumed by strict numerical admission. */
export type MifHistoricalCanonicalCandle = MifCanonicalCandle & {
  openTimeUtc?: number | null;
  brokerUtcOffsetSec?: number | null;
  timestampNormalizationStatus?: string | null;
  availableAtUtcSec?: number | null;
};

const TRUSTED_NORMALIZATION = new Set(["NORMALIZED", "PARTIAL", "TRUSTED"]);

function finitePositiveSec(n: unknown): number | null {
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
}

function parseObservedAtUtcSec(iso: string | null | undefined): number | null {
  if (typeof iso !== "string" || !iso.trim()) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}

export function deriveHistoricalBarCandleState(input: {
  bar: HfmHistoricalBar;
  timeframe: string;
  validationStatus: "ok" | "rejected" | "unknown";
  nowUtcSec: number;
}): MifCandleState {
  const { bar, timeframe, validationStatus, nowUtcSec } = input;
  if (validationStatus === "rejected") return "INVALID";
  const norm = String(bar.timestampNormalizationStatus ?? "").trim().toUpperCase();
  const openUtc = finitePositiveSec(bar.openTimeUtc);
  const trustedOffset =
    typeof bar.brokerUtcOffsetSec === "number" &&
    Number.isFinite(bar.brokerUtcOffsetSec) &&
    TRUSTED_NORMALIZATION.has(norm)
      ? Math.trunc(bar.brokerUtcOffsetSec)
      : null;
  const comparableOpenUtc =
    openUtc ??
    (trustedOffset != null && Number.isFinite(bar.time) && bar.time > 0
      ? Math.trunc(bar.time) - trustedOffset
      : null);
  if (comparableOpenUtc == null) return "UNKNOWN";
  const duration = resolveTimeframeDurationSec(timeframe);
  if (duration == null || duration <= 0) return "UNKNOWN";
  const closeUtc = comparableOpenUtc + duration;
  if (closeUtc > nowUtcSec) return "FORMING";
  return "CLOSED";
}

export function adaptHfmHistoricalBar(
  input: AdaptHfmHistoricalBarInput,
): MifAdapterResult<MifCanonicalCandle> {
  const symbol = String(input.symbol || "").trim().toUpperCase();
  const timeframe = String(input.timeframe || "").trim().toUpperCase();
  if (!symbol) {
    return mifFail("MISSING_IDENTITY", "providerSymbol is required");
  }
  if (!timeframe) {
    return mifFail("INVALID_TIMEFRAME", "timeframe is required");
  }
  const bar = input.bar;
  if (!bar || typeof bar !== "object") {
    return mifFail("INVALID_SOURCE_CONTRACT", "HfmHistoricalBar is required");
  }

  const openTimeSec = bar.time;
  const ohlc = {
    openTimeSec,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  };
  if (!isFiniteOhlc(ohlc)) {
    return mifFail("INVALID_OHLC", "Historical bar OHLC/openTime invalid", { symbol, timeframe, openTimeSec });
  }

  const tickVolume =
    typeof bar.tickVolume === "number" && Number.isFinite(bar.tickVolume) ? bar.tickVolume : null;
  const realVolume =
    typeof bar.realVolume === "number" && Number.isFinite(bar.realVolume) ? bar.realVolume : null;
  const volumeType = classifyVolumeType(tickVolume, realVolume);
  const validationStatus =
    bar.validationStatus === "ok" || bar.validationStatus === "rejected"
      ? bar.validationStatus
      : "unknown";
  const nowUtcSec =
    typeof input.nowUtcSec === "number" && Number.isFinite(input.nowUtcSec)
      ? Math.trunc(input.nowUtcSec)
      : Math.floor(Date.now() / 1000);
  const candleState = deriveHistoricalBarCandleState({
    bar,
    timeframe,
    validationStatus,
    nowUtcSec,
  });

  const instrument = input.instrument ?? buildMifInstrumentStub({ providerSymbol: symbol });
  const warnings =
    candleState === "UNKNOWN"
      ? ["historical_bar_close_unproven_without_trusted_utc"]
      : [];

  // Preserve genuine Engine 3 comparable-UTC open when present. Never invent UTC
  // from bare broker `time` without trusted offset/normalization (deriveHistoricalBarCandleState
  // already refuses UNKNOWN in that case).
  const openTimeUtc = finitePositiveSec(bar.openTimeUtc);
  // Offset may be 0 (already UTC); do not treat 0 as missing.
  const brokerUtcOffsetSec =
    typeof bar.brokerUtcOffsetSec === "number" && Number.isFinite(bar.brokerUtcOffsetSec)
      ? Math.trunc(bar.brokerUtcOffsetSec)
      : null;
  const timestampNormalizationStatus =
    typeof bar.timestampNormalizationStatus === "string" && bar.timestampNormalizationStatus.trim()
      ? bar.timestampNormalizationStatus.trim().toUpperCase()
      : null;

  // Exclusive close bound only when genuine comparable UTC open is present.
  // Without openTimeUtc, leave closeTimeSec unset so consumers cannot obtain a
  // false AUTHORITATIVE_CLOSE from bare broker open + nominal duration.
  // With openTimeUtc + fixed duration (Charts→MIF series-from-snapshot parity),
  // resolveComparableClose yields AUTHORITATIVE_CLOSE for strict admission.
  // MN1 / unknown duration → null (fail closed).
  const closeTimeSec =
    openTimeUtc != null ? deriveCloseTimeSec(openTimeSec, timeframe) : null;

  // Revision availability: prefer genuine observation instant; otherwise, once CLOSED
  // with a known exclusive close bound and comparable UTC open, the CLOSED observation
  // is knowable at comparable UTC close (Charts→MIF series-from-snapshot fallback).
  const observedAt = typeof bar.timestampObservedAt === "string" && bar.timestampObservedAt.trim()
    ? bar.timestampObservedAt.trim()
    : null;
  const observedAtUtcSec = parseObservedAtUtcSec(observedAt);
  let availableAtUtcSec: number | null = observedAtUtcSec;
  if (
    availableAtUtcSec == null
    && candleState === "CLOSED"
    && openTimeUtc != null
    && closeTimeSec != null
  ) {
    availableAtUtcSec = openTimeUtc + (closeTimeSec - openTimeSec);
  }
  const availableAt =
    observedAt
    ?? (availableAtUtcSec != null ? new Date(availableAtUtcSec * 1000).toISOString() : null);
  const availabilityStatus = availableAt != null ? "KNOWN" : "UNKNOWN";

  const candle = baseCanonicalCandle({
    providerSymbol: symbol,
    timeframe,
    openTimeSec,
    closeTimeSec,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    tickVolume,
    realVolume,
    collapsedVolume: null,
    volumeType,
    spread: typeof bar.spread === "number" && Number.isFinite(bar.spread) ? bar.spread : null,
    candleState,
    priceBasis: "unspecified",
    timebase: openTimeUtc != null ? "UTC" : "BROKER_SERVER",
    timezoneOffsetSec: brokerUtcOffsetSec,
    brokerTimestampSec: bar.brokerOpenTime ?? openTimeSec,
    receivedAt: observedAt,
    availableAt,
    availabilityStatus,
    sourceDialect: "hfm.historical-bar",
    sourceProvenance: bar.provenance,
    sourceMode: "HISTORICAL",
    sourceDataQuality: validationStatus,
    validation: {
      status:
        validationStatus === "ok"
          ? "ok"
          : validationStatus === "rejected"
            ? "rejected"
            : "unknown",
      errors: validationStatus === "rejected" ? ["source_validation_rejected"] : [],
      warnings,
    },
    instrument,
    // P09-F024 — additive provenance (same fields Charts→MIF already stamps).
    openTimeUtc,
    brokerUtcOffsetSec,
    timestampNormalizationStatus,
    availableAtUtcSec,
  } as Parameters<typeof baseCanonicalCandle>[0]);

  return mifOk(candle as MifHistoricalCanonicalCandle);
}

export function adaptHfmHistoricalBars(
  bars: HfmHistoricalBar[],
  opts: {
    symbol: string;
    timeframe: string;
    instrument?: MifCanonicalInstrument | null;
    nowUtcSec?: number | null;
  },
): { candles: MifCanonicalCandle[]; failures: Array<{ index: number; code: string; message: string }> } {
  const candles: MifCanonicalCandle[] = [];
  const failures: Array<{ index: number; code: string; message: string }> = [];
  bars.forEach((bar, index) => {
    const result = adaptHfmHistoricalBar({
      bar,
      symbol: opts.symbol,
      timeframe: opts.timeframe,
      instrument: opts.instrument,
      nowUtcSec: opts.nowUtcSec,
    });
    if (result.ok) candles.push(result.value);
    else failures.push({ index, code: result.error.code, message: result.error.message });
  });
  return { candles, failures };
}