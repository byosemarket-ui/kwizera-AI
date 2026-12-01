/**
 * Dashboard candle series merge.
 * Snapshot bars stay broker-domain. Live tick events update the tip in place
 * and commit the previous bucket when a new one opens. Missing bars are not filled.
 */
import { isValidOhlcCandle } from "../../../ai/market-data/mt5-hfm/freshness";
import { HFM_CANDLE_TFS, type HfmCandleBar, type HfmCandleMap, type HfmCandleTf } from "./types";

const TF_SET = new Set<string>(HFM_CANDLE_TFS);
/** SSE cache bound. Dashboard history passes a higher cap and is not trimmed to this. */
const SSE_MAX_BARS = 400;

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function barFromRecord(row: Record<string, unknown>): HfmCandleBar | null {
  const time = num(row.brokerOpenTime) ?? num(row.time);
  const open = num(row.open);
  const high = num(row.high);
  const low = num(row.low);
  const close = num(row.close);
  if (time == null || open == null || high == null || low == null || close == null) return null;
  if (!isValidOhlcCandle({ time, open, high, low, close })) return null;
  const closed =
    row.closed === false ? false : row.closed === true ? true : undefined;
  return {
    time,
    open,
    high,
    low,
    close,
    tickVolume: num(row.tickVolume) ?? undefined,
    realVolume: num(row.realVolume) ?? undefined,
    spread: num(row.spread) ?? undefined,
    closed,
    brokerOpenTime: num(row.brokerOpenTime) ?? time,
    openTimeUtc: num(row.openTimeUtc),
    timestampNormalizationStatus:
      typeof row.timestampNormalizationStatus === "string"
        ? row.timestampNormalizationStatus
        : null,
    updatedFromLive: row.updatedFromLive === true,
  };
}

function dedupeAscending(bars: HfmCandleBar[], maxBars: number): HfmCandleBar[] {
  const sorted = [...bars].sort((a, b) => a.time - b.time);
  const out: HfmCandleBar[] = [];
  for (const bar of sorted) {
    const prev = out[out.length - 1];
    if (prev && prev.time === bar.time) out[out.length - 1] = bar;
    else out.push(bar);
  }
  return out.length > maxBars ? out.slice(out.length - maxBars) : out;
}

/**
 * Replace a timeframe series with a snapshot, keeping a newer live tip.
 * The snapshot open is kept for the shared bucket. High/low expand. The live
 * close is kept so a 30s CopyRates refresh cannot rewind the forming candle.
 */
export function uniteSnapshotWithLiveTip(
  existing: HfmCandleBar[] | undefined,
  incoming: HfmCandleBar[],
  maxBars = SSE_MAX_BARS,
): HfmCandleBar[] {
  const next = dedupeAscending(incoming, maxBars);
  if (!next.length) return existing ?? [];
  const tip = existing?.[existing.length - 1];
  if (!tip?.updatedFromLive) return next;
  const last = next[next.length - 1]!;
  if (tip.time === last.time) {
    return [
      ...next.slice(0, -1),
      {
        ...last,
        open: last.open,
        high: Math.max(last.high, tip.high),
        low: Math.min(last.low, tip.low),
        close: tip.close,
        closed: tip.closed === true ? true : false,
        updatedFromLive: tip.closed !== true,
        openTimeUtc: last.openTimeUtc ?? tip.openTimeUtc ?? null,
        brokerOpenTime: last.brokerOpenTime ?? tip.brokerOpenTime ?? last.time,
        timestampNormalizationStatus:
          last.timestampNormalizationStatus ?? tip.timestampNormalizationStatus ?? null,
      },
    ];
  }
  if (tip.time > last.time) {
    const prior = { ...last, closed: true as const, updatedFromLive: false };
    return dedupeAscending([...next.slice(0, -1), prior, tip], maxBars);
  }
  return next;
}

export function mergeCandleSnapshot(current: HfmCandleMap, raw: unknown): HfmCandleMap {
  if (!raw || typeof raw !== "object") return current;
  const root = raw as Record<string, unknown>;
  const next: HfmCandleMap = { ...current };
  for (const [sym, tfs] of Object.entries(root)) {
    if (!tfs || typeof tfs !== "object") continue;
    const symKey = sym.toUpperCase();
    const outTfs: Partial<Record<HfmCandleTf, HfmCandleBar[]>> = { ...(next[symKey] ?? {}) };
    for (const [tf, bars] of Object.entries(tfs as Record<string, unknown>)) {
      const tfKey = tf.toUpperCase();
      if (!TF_SET.has(tfKey) || !Array.isArray(bars)) continue;
      const incoming: HfmCandleBar[] = [];
      for (const b of bars) {
        if (!b || typeof b !== "object") continue;
        const bar = barFromRecord(b as Record<string, unknown>);
        if (bar) incoming.push(bar);
      }
      if (!incoming.length) continue;
      outTfs[tfKey as HfmCandleTf] = uniteSnapshotWithLiveTip(outTfs[tfKey as HfmCandleTf], incoming);
    }
    next[symKey] = outTfs;
  }
  return next;
}

export function parseLiveCandleEvent(
  data: unknown,
): { symbol: string; timeframe: HfmCandleTf; bar: HfmCandleBar } | null {
  if (!data || typeof data !== "object") return null;
  const root = data as Record<string, unknown>;
  const candle =
    root.candle && typeof root.candle === "object"
      ? (root.candle as Record<string, unknown>)
      : root;
  const symbol = String(candle.symbol ?? "").trim().toUpperCase();
  const timeframe = String(candle.timeframe ?? "").trim().toUpperCase();
  if (!symbol || !TF_SET.has(timeframe)) return null;
  const bar = barFromRecord(candle);
  if (!bar) return null;
  return { symbol, timeframe: timeframe as HfmCandleTf, bar };
}

/**
 * Apply one live candle event. A new bucket commits the previous bar as closed.
 * An older bucket is ignored. The forming bar stays closed:false.
 */
export function applyLiveCandleBar(
  series: HfmCandleBar[],
  bar: HfmCandleBar,
  closed: boolean,
): HfmCandleBar[] {
  const next: HfmCandleBar = {
    ...bar,
    closed,
    updatedFromLive: !closed,
  };
  if (!series.length) return [next];
  const last = series[series.length - 1]!;
  if (next.time === last.time) {
    return [
      ...series.slice(0, -1),
      {
        ...last,
        high: Math.max(last.high, next.high),
        low: Math.min(last.low, next.low),
        close: next.close,
        tickVolume: next.tickVolume ?? last.tickVolume,
        spread: next.spread ?? last.spread,
        closed,
        updatedFromLive: !closed,
        openTimeUtc: next.openTimeUtc ?? last.openTimeUtc ?? null,
        brokerOpenTime: next.brokerOpenTime ?? last.brokerOpenTime ?? last.time,
        timestampNormalizationStatus:
          next.timestampNormalizationStatus ?? last.timestampNormalizationStatus ?? null,
      },
    ];
  }
  if (next.time > last.time) {
    const committed = { ...last, closed: true as const, updatedFromLive: false };
    const out = [...series.slice(0, -1), committed, next];
    return out.length > SSE_MAX_BARS ? out.slice(out.length - SSE_MAX_BARS) : out;
  }
  return series;
}
