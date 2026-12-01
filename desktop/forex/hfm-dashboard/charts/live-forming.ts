/**
 * Client-side HFM Bid → forming candle aggregation (broker-aligned buckets).
 * Mirrors ai/market-data/mt5-hfm/live-candle-engine for verified chart TFs.
 */
import { HFM_CHART_VERIFIED_TFS, type HfmChartCandle } from "./types";

const TF_SECONDS: Record<string, number> = {
  M1: 60,
  M3: 180,
  M5: 300,
  M15: 900,
  M30: 1800,
  H1: 3600,
  H2: 7200,
  H4: 14400,
  H6: 21600,
  H12: 43200,
  D1: 86400,
  W1: 604800,
};

export function isLiveFormingTimeframe(tf: string): boolean {
  return (HFM_CHART_VERIFIED_TFS as readonly string[]).includes(tf.toUpperCase());
}

export function timeframeSeconds(tf: string): number | null {
  return TF_SECONDS[tf.toUpperCase()] ?? null;
}

export function resolveFormingBucket(
  tickTime: number,
  timeframe: string,
  anchorTime: number | null | undefined,
): number | null {
  const tf = timeframe.toUpperCase();
  const sec = timeframeSeconds(tf);
  if (sec == null) return null;
  if (typeof anchorTime === "number" && Number.isFinite(anchorTime) && anchorTime > 0) {
    if (tickTime < anchorTime) return null;
    return anchorTime + Math.floor((tickTime - anchorTime) / sec) * sec;
  }
  // W1 requires broker CopyRates week-open anchor (same contract as live-candle-engine).
  if (tf === "W1") return null;
  return Math.floor(tickTime / sec) * sec;
}

function carriedTimeProvenance(
  prev: HfmChartCandle | null,
  brokerTime: number,
): Pick<
  HfmChartCandle,
  | "brokerOpenTime"
  | "openTimeUtc"
  | "brokerUtcOffsetSec"
  | "timestampNormalizationStatus"
  | "timestampSource"
> {
  const broker = prev?.brokerOpenTime ?? prev?.time;
  const utc = prev?.openTimeUtc;
  const offset =
    typeof broker === "number" && typeof utc === "number" && Number.isFinite(broker) && Number.isFinite(utc)
      ? broker - utc
      : null;
  const openTimeUtc = offset != null ? brokerTime - offset : null;
  return {
    brokerOpenTime: brokerTime,
    openTimeUtc,
    brokerUtcOffsetSec: offset,
    timestampNormalizationStatus:
      openTimeUtc != null ? prev?.timestampNormalizationStatus ?? "NORMALIZED" : null,
    timestampSource: prev?.timestampSource ?? null,
  };
}

export function seedFormingFromBar(bar: HfmChartCandle): HfmChartCandle {
  return {
    ...bar,
    time: bar.brokerOpenTime ?? bar.time,
    brokerOpenTime: bar.brokerOpenTime ?? bar.time,
    closed: false,
  };
}

/**
 * Apply a validated Bid tick to the forming candle.
 * Open stays stable within the bucket; High/Low/Close update from Bid only.
 */
export function applyBidToFormingCandle(
  prev: HfmChartCandle | null,
  bid: number,
  tickTime: number,
  timeframe: string,
  options?: { anchorTime?: number | null; spread?: number | null },
): HfmChartCandle | null {
  if (!isLiveFormingTimeframe(timeframe)) return prev;
  if (!(bid > 0) || !Number.isFinite(bid) || !(tickTime > 0)) return prev;

  const sec = timeframeSeconds(timeframe);
  if (sec == null) return prev;

  const anchor =
    options?.anchorTime ??
    prev?.time ??
    null;
  const bucket = resolveFormingBucket(tickTime, timeframe, anchor);
  if (bucket == null) return prev;

  if (prev && prev.time === bucket) {
    return {
      ...prev,
      high: Math.max(prev.high, bid),
      low: Math.min(prev.low, bid),
      close: bid,
      tickVolume: (prev.tickVolume ?? 0) + 1,
      spread: options?.spread ?? prev.spread,
      lastTickTime: tickTime,
      closed: false,
    };
  }

  // New bucket: do not carry prior open. Keep the series time domain so a live tick
  // cannot flip every bar from UTC to broker and remount the chart without candles.
  return {
    time: bucket,
    open: bid,
    high: bid,
    low: bid,
    close: bid,
    tickVolume: 1,
    realVolume: null,
    spread: options?.spread ?? null,
    lastTickTime: tickTime,
    closed: false,
    ...carriedTimeProvenance(prev, bucket),
  };
}

/** Write a finished forming candle into history. Does not invent other bars. */
export function commitClosedBar(bars: HfmChartCandle[], closed: HfmChartCandle): HfmChartCandle[] {
  const bar = { ...closed, closed: true as const };
  if (!bars.length) return [bar];
  const last = bars[bars.length - 1]!;
  if (last.time === bar.time) return [...bars.slice(0, -1), bar];
  if (bar.time > last.time) return [...bars, bar];
  return bars;
}

/**
 * When the forming bucket advances, commit the previous forming candle as closed.
 * The new bar stays closed:false. Same-bucket ticks do not touch history.
 */
export function integrateFormingTick(
  bars: HfmChartCandle[],
  prev: HfmChartCandle | null,
  next: HfmChartCandle | null,
): { bars: HfmChartCandle[]; forming: HfmChartCandle | null } {
  if (!next) return { bars, forming: prev };
  const forming = { ...next, closed: false as const };
  if (prev && forming.time > prev.time) {
    return { bars: commitClosedBar(bars, { ...prev, closed: true }), forming };
  }
  return { bars, forming };
}

/**
 * Same-bucket reconciliation. The newer tick owns the close.
 * High expands and low contracts. Open stays on the candle already forming.
 * A forming result is never marked closed.
 */
export function reconcileFormingWithServer(
  prev: HfmChartCandle | null,
  live: HfmChartCandle,
): HfmChartCandle {
  if (!prev || prev.time !== live.time) return { ...live, closed: false };
  const prevTick = prev.lastTickTime ?? 0;
  const liveTick = live.lastTickTime ?? 0;
  const liveIsNewer = liveTick >= prevTick;
  return {
    ...live,
    open: prev.open,
    high: Math.max(live.high, prev.high),
    low: Math.min(live.low, prev.low),
    close: liveIsNewer ? live.close : prev.close,
    lastTickTime: Math.max(prevTick, liveTick) || live.lastTickTime || prev.lastTickTime,
    closed: false,
  };
}

/** Deterministic OHLC fixture helper for unit tests. */
export function aggregateBidSequence(
  bids: number[],
  timeframe: string,
  startTime: number,
): HfmChartCandle | null {
  let forming: HfmChartCandle | null = null;
  let t = startTime;
  for (const bid of bids) {
    forming = applyBidToFormingCandle(forming, bid, t, timeframe, { anchorTime: startTime });
    t += 1;
  }
  return forming;
}

export function formatHfmSpread(
  spread: number | null | undefined,
  digits: number | null | undefined,
): string {
  if (spread == null || !Number.isFinite(spread)) return "—";
  const d =
    typeof digits === "number" && Number.isFinite(digits)
      ? Math.min(8, Math.max(0, Math.round(digits)))
      : 5;
  const factor = 10 ** d;
  const rounded = Math.round(spread * factor) / factor;
  return rounded.toFixed(d);
}
