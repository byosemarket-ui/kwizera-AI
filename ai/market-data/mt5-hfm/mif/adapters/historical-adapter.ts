/**
 * Phase 5B.1 — HfmHistoricalBar → MifCanonicalCandle (closed only when proven).
 */
import type { HfmHistoricalBar } from "../../historical-engine.js";
import {
  baseCanonicalCandle,
  classifyVolumeType,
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

const TRUSTED_NORMALIZATION = new Set(["NORMALIZED", "PARTIAL", "TRUSTED"]);

export function deriveHistoricalBarCandleState(input: {
  bar: HfmHistoricalBar;
  timeframe: string;
  validationStatus: "ok" | "rejected" | "unknown";
  nowUtcSec: number;
}): MifCandleState {
  const { bar, timeframe, validationStatus, nowUtcSec } = input;
  if (validationStatus === "rejected") return "INVALID";
  const norm = String(bar.timestampNormalizationStatus ?? "").trim().toUpperCase();
  const openUtc =
    typeof bar.openTimeUtc === "number" && Number.isFinite(bar.openTimeUtc) && bar.openTimeUtc > 0
      ? Math.trunc(bar.openTimeUtc)
      : null;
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

  // Nominal open+duration is not broker-session closure proof and must not be
  // stamped as an authoritative closeTimeSec (would become AUTHORITATIVE_CLOSE
  // under UTC timebase). Leave closeTimeSec unset; consumers use
  // resolveComparableClose → NOMINAL_DURATION_ESTIMATE when needed.
  // Likewise, CLOSED candleState alone does not prove revision availability.
  const candle = baseCanonicalCandle({
    providerSymbol: symbol,
    timeframe,
    openTimeSec,
    closeTimeSec: null,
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
    timebase:
      typeof bar.openTimeUtc === "number" && Number.isFinite(bar.openTimeUtc)
        ? "UTC"
        : "BROKER_SERVER",
    timezoneOffsetSec:
      typeof bar.brokerUtcOffsetSec === "number" && Number.isFinite(bar.brokerUtcOffsetSec)
        ? bar.brokerUtcOffsetSec
        : null,
    brokerTimestampSec: bar.brokerOpenTime ?? openTimeSec,
    receivedAt: bar.timestampObservedAt ?? null,
    availableAt: null,
    availabilityStatus: "UNKNOWN",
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
  });

  return mifOk(candle);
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