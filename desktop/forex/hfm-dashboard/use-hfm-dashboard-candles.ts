/**
 * Dashboard chart history comes from the HFM candle REST API.
 * SSE candle_update events only move the forming tip. They are not a history source.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { fetchHfmChartsCandles } from "./charts/api";
import type { HfmChartCandle } from "./charts/types";
import { uniteSnapshotWithLiveTip } from "./candle-series";
import {
  HFM_HISTORY_MAX_BARS,
  HFM_HISTORY_PAGE_BARS,
  canLoadOlderHistory,
  historyWindowCapped,
  mergeOlderBars,
} from "./history-window";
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
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [brokerHasMore, setBrokerHasMore] = useState(false);
  const brokerOffsetRef = useRef(0);
  const loadingOlderRef = useRef(false);
  const historyRef = useRef<HfmCandleBar[]>([]);

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    let cancelled = false;
    brokerOffsetRef.current = 0;
    loadingOlderRef.current = false;
    setHistoryLoading(true);
    setHistory([]);
    setHistoryError(null);
    setBrokerHasMore(false);
    void fetchHfmChartsCandles({
      symbol,
      timeframe,
      limit: HFM_HISTORY_PAGE_BARS,
      startPos: 0,
      refresh: true,
    })
      .then((result) => {
        if (cancelled) return;
        if (!result.available || result.bars.length === 0) {
          setHistory([]);
          setBrokerHasMore(false);
          setHistoryError(result.errors[0] ?? `No HFM history for ${symbol} ${timeframe}.`);
          return;
        }
        const bars = result.bars.map(toBar);
        brokerOffsetRef.current = bars.length;
        setHistory(bars);
        setBrokerHasMore(result.hasMore);
        setHistoryError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setHistory([]);
        setBrokerHasMore(false);
        setHistoryError(err instanceof Error ? err.message : "HFM history request failed");
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [symbol, timeframe]);

  const loadOlder = () => {
    if (loadingOlderRef.current) return;
    if (!canLoadOlderHistory(brokerOffsetRef.current, brokerHasMore)) return;
    const pos = brokerOffsetRef.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    void fetchHfmChartsCandles({
      symbol,
      timeframe,
      limit: HFM_HISTORY_PAGE_BARS,
      startPos: pos,
      refresh: true,
    })
      .then((result) => {
        if (!result.available || result.bars.length === 0) {
          setBrokerHasMore(false);
          return;
        }
        const older = result.bars.map(toBar);
        const merged = mergeOlderBars(historyRef.current, older);
        historyRef.current = merged;
        brokerOffsetRef.current += older.length;
        setHistory(merged);
        setBrokerHasMore(result.hasMore);
      })
      .catch((err: unknown) => {
        setHistoryError(err instanceof Error ? err.message : "Older HFM history request failed");
      })
      .finally(() => {
        loadingOlderRef.current = false;
        setLoadingOlder(false);
      });
  };

  const live = state.candles[symbol]?.[timeframe];
  const bars = useMemo(
    () => uniteSnapshotWithLiveTip(live, history, HFM_HISTORY_MAX_BARS),
    [live, history],
  );
  const hasMore = canLoadOlderHistory(brokerOffsetRef.current, brokerHasMore);
  const historyCapped = historyWindowCapped(brokerOffsetRef.current, brokerHasMore);

  return {
    bars,
    historyCount: history.length,
    historyError,
    historyLoading,
    loadingOlder,
    hasMore,
    historyCapped,
    loadOlder,
  };
}
