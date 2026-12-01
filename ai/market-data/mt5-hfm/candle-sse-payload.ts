/**
 * Split HFM candle snapshots into SSE events that fit the distribution cap.
 * One rejected multi-symbol payload must not be the only way history reaches the dashboard.
 * Oldest bars are dropped only when a single series still exceeds the cap. Bars are never invented.
 */
import { isValidOhlcCandle } from "./freshness.js";

export interface HfmSseSlimCandle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  tickVolume?: number;
  realVolume?: number;
  spread?: number;
  brokerOpenTime?: number;
  openTimeUtc?: number | null;
  timestampNormalizationStatus?: string | null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function slimCandleBar(row: unknown): HfmSseSlimCandle | null {
  if (!row || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  const broker = num(r.brokerOpenTime);
  const time = broker ?? num(r.time);
  const open = num(r.open);
  const high = num(r.high);
  const low = num(r.low);
  const close = num(r.close);
  if (time == null || open == null || high == null || low == null || close == null) return null;
  if (!isValidOhlcCandle({ time, open, high, low, close })) return null;
  const bar: HfmSseSlimCandle = { time, open, high, low, close };
  const tickVolume = num(r.tickVolume);
  const realVolume = num(r.realVolume);
  const spread = num(r.spread);
  const openTimeUtc = num(r.openTimeUtc);
  if (tickVolume != null) bar.tickVolume = tickVolume;
  if (realVolume != null) bar.realVolume = realVolume;
  if (spread != null) bar.spread = spread;
  if (broker != null) bar.brokerOpenTime = broker;
  if (openTimeUtc != null) bar.openTimeUtc = openTimeUtc;
  if (typeof r.timestampNormalizationStatus === "string") {
    bar.timestampNormalizationStatus = r.timestampNormalizationStatus;
  }
  return bar;
}

function payloadBytes(symbols: Record<string, Record<string, HfmSseSlimCandle[]>>): number {
  return Buffer.byteLength(JSON.stringify({ symbols }));
}

/**
 * One event per symbol and timeframe. Each event stays within maxBytes.
 */
export function splitCandleSnapshot(
  root: Record<string, Record<string, unknown[]>>,
  maxBytes = 40_000,
): Array<Record<string, Record<string, HfmSseSlimCandle[]>>> {
  const out: Array<Record<string, Record<string, HfmSseSlimCandle[]>>> = [];
  for (const [sym, tfs] of Object.entries(root)) {
    if (!tfs || typeof tfs !== "object") continue;
    for (const [tf, rows] of Object.entries(tfs)) {
      if (!Array.isArray(rows) || !rows.length) continue;
      let bars = rows.map(slimCandleBar).filter((b): b is HfmSseSlimCandle => b != null);
      if (!bars.length) continue;
      let slice = { [sym]: { [tf]: bars } };
      while (bars.length > 1 && payloadBytes(slice) > maxBytes) {
        bars = bars.slice(1);
        slice = { [sym]: { [tf]: bars } };
      }
      if (payloadBytes(slice) > maxBytes) continue;
      out.push(slice);
    }
  }
  return out;
}
