/**
 * Dashboard chart history comes from the HFM candle REST API.
 * SSE candle_update events only move the forming tip. They are not a history source.
 */
import { useEffect, useMemo, useState } from "react";
import { fetchHfmChartsCandles } from "./charts/api";
import type { HfmChartCandle } from "./charts/types";
import { uniteSnapshotWithLiveTip } from "./candle-series";
import { useHfmRealtimeStore } from "./hfm-realtime-store";
import type { HfmCandleBar, HfmCandleTf, HfmChartSymbol } from "./types";

function toBar(b: HfmChartCandle): HfmCandleBar {
  return {
    time: b.brokerOpenTime ?? b.time,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    tickVolume: b.tickVolume ?? undefined,
    realVolume: b.realVolume ?? undefined,
    spread: b.spread ?? undefined,
    closed: b.closed,
    brokerOpenTime: b.brokerOpenTime ?? b.time,
    openTimeUtc: b.openTimeUtc ?? null,
    timestampNormalizationStatus: b.timestampNormalizationStatus ?? null,
  };
}

export function useHfmDashboardCandles(symbol: HfmChartSymbol, timeframe: HfmCandleTf) {
  const state = useHfmRealtimeStore();
  const [history, setHistory] = useState<HfmCandleBar[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setHistoryLoading(true);
    setHistory([]);
    setHistoryError(null);
    void fetchHfmChartsCandles({ symbol, timeframe, limit: 300, refresh: true })
      .then((result) => {
        if (cancelled) return;
        if (!result.available || result.bars.length === 0) {
          setHistory([]);
          setHistoryError(result.errors[0] ?? `No HFM history for ${symbol} ${timeframe}.`);
          return;
        }
        setHistory(result.bars.map(toBar));
        setHistoryError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setHistory([]);
        setHistoryError(err instanceof Error ? err.message : "HFM history request failed");
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe]);

  const live = state.candles[symbol]?.[timeframe];
  const bars = useMemo(
    () => uniteSnapshotWithLiveTip(live, history),
    [live, history],
  );

  return {
    bars,
    historyCount: history.length,
    historyError,
    historyLoading,
  };
}
