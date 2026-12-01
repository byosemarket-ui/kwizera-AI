import { useEffect, useMemo, useRef } from "react";
import {
  ColorType,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { HfmCandleBar, HfmCandleTf, HfmChartSymbol, HfmFreshness } from "../types";
import { HFM_CANDLE_TFS, HFM_CHART_SYMBOLS } from "../types";
import { freshnessLabel } from "../format";
import { chartTimeDomainLabel, projectBarsToChartDomain } from "../charts/chart-time-domain";
import { shiftLogicalRange } from "../history-window";
import type { HfmChartCandle } from "../charts/types";

const BG = "#0a0f1a";
const GRID = "#1f2937";
const MUTED = "#93a0b8";
const BULL = "#34d399";
const BEAR = "#f87171";

export function HfmCandlestickChart(props: {
  symbol: HfmChartSymbol;
  timeframe: HfmCandleTf;
  bars: HfmCandleBar[];
  freshness: HfmFreshness;
  digits?: number | null;
  historyCount?: number;
  historyLoading?: boolean;
  historyError?: string | null;
  loadingOlder?: boolean;
  hasMore?: boolean;
  historyCapped?: boolean;
  onLoadOlder?: () => void;
  onSymbolChange: (s: HfmChartSymbol) => void;
  onTimeframeChange: (tf: HfmCandleTf) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const fittedKeyRef = useRef("");
  const fingerprintRef = useRef("");
  const lastBarRef = useRef<{ time: number; open: number; high: number; low: number; close: number } | null>(null);
  const seriesAnchorRef = useRef<{ first: number; length: number } | null>(null);

  const projection = useMemo(() => {
    const source: HfmChartCandle[] = props.bars.map((b) => ({
      time: b.brokerOpenTime ?? b.time,
      open: b.open,
      high: b.high,
      low: b.low,
      close: b.close,
      tickVolume: b.tickVolume ?? null,
      realVolume: b.realVolume ?? null,
      spread: b.spread ?? null,
      closed: b.closed,
      brokerOpenTime: b.brokerOpenTime ?? b.time,
      openTimeUtc: b.openTimeUtc ?? null,
      timestampNormalizationStatus: b.timestampNormalizationStatus ?? null,
    }));
    return projectBarsToChartDomain(source);
  }, [props.bars]);

  const tipClosed = props.bars.length ? props.bars[props.bars.length - 1]?.closed : undefined;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const chart = createChart(host, {
      width: host.clientWidth || 640,
      height: host.clientHeight || 280,
      layout: {
        background: { type: ColorType.Solid, color: BG },
        textColor: MUTED,
        fontFamily: "Segoe UI, Manrope, sans-serif",
      },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: GRID },
      timeScale: {
        borderColor: GRID,
        timeVisible: true,
        secondsVisible: false,
        barSpacing: 8,
        minBarSpacing: 3,
        rightOffset: 4,
      },
    });
    chartRef.current = chart;
    const precision = Math.min(5, Math.max(2, Math.round(props.digits ?? (props.symbol === "XAUUSD" ? 2 : 5))));
    const series = chart.addCandlestickSeries({
      upColor: BULL,
      downColor: BEAR,
      wickUpColor: BULL,
      wickDownColor: BEAR,
      borderVisible: true,
      wickVisible: true,
      priceFormat: {
        type: "price",
        precision,
        minMove: Number((10 ** -precision).toFixed(precision)),
      },
    });
    seriesRef.current = series;

    const ro = new ResizeObserver(() => {
      if (!hostRef.current || !chartRef.current) return;
      chartRef.current.applyOptions({
        width: hostRef.current.clientWidth,
        height: hostRef.current.clientHeight,
      });
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      seriesRef.current = null;
      try {
        chart.remove();
      } catch {
        /* disposed */
      }
      chartRef.current = null;
    };
    // Recreate only when symbol/digits change precision needs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.symbol, props.digits]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const bars = projection.bars;
    if (!bars.length) {
      series.setData([]);
      fingerprintRef.current = "";
      lastBarRef.current = null;
      return;
    }
    const tip = bars[bars.length - 1]!;
    const histKey = `${props.symbol}|${props.timeframe}|${bars.length}|${bars[0]!.time}|${bars.length > 1 ? bars[bars.length - 2]!.time : 0}`;
    const canIncremental =
      fingerprintRef.current === histKey &&
      lastBarRef.current != null &&
      lastBarRef.current.time <= tip.time;
    if (canIncremental) {
      try {
        series.update({
          time: tip.time as UTCTimestamp,
          open: tip.open,
          high: tip.high,
          low: tip.low,
          close: tip.close,
        });
        lastBarRef.current = {
          time: tip.time,
          open: tip.open,
          high: tip.high,
          low: tip.low,
          close: tip.close,
        };
      } catch {
        series.setData(
          bars.map((b) => ({
            time: b.time as UTCTimestamp,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
          })),
        );
        fingerprintRef.current = histKey;
        lastBarRef.current = {
          time: tip.time,
          open: tip.open,
          high: tip.high,
          low: tip.low,
          close: tip.close,
        };
      }
    } else {
      const previous = seriesAnchorRef.current;
      const prepended = previous != null && bars[0]!.time < previous.first && bars.length > previous.length;
      const logical = prepended ? chart.timeScale().getVisibleLogicalRange() : null;
      series.setData(
        bars.map((b) => ({
          time: b.time as UTCTimestamp,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        })),
      );
      if (prepended && logical && previous) {
        const shifted = shiftLogicalRange(logical, previous.length, bars.length);
        if (shifted) chart.timeScale().setVisibleLogicalRange(shifted);
      }
      seriesAnchorRef.current = { first: bars[0]!.time, length: bars.length };
      fingerprintRef.current = histKey;
      lastBarRef.current = {
        time: tip.time,
        open: tip.open,
        high: tip.high,
        low: tip.low,
        close: tip.close,
      };
    }
    const fitKey = `${props.symbol}|${props.timeframe}`;
    if (fittedKeyRef.current !== fitKey) {
      chart.timeScale().applyOptions({ barSpacing: 8, rightOffset: 4 });
      chart.timeScale().scrollToRealTime();
      fittedKeyRef.current = fitKey;
    }
  }, [projection, props.timeframe, props.symbol]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !props.onLoadOlder) return;
    const handler = () => {
      const range = chart.timeScale().getVisibleLogicalRange();
      if (!range) return;
      if (range.from < 5) props.onLoadOlder?.();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handler);
    return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
  }, [props.onLoadOlder]);

  const olderLabel = props.historyCapped
    ? " · older history exists beyond the loaded window"
    : props.hasMore
      ? " · older history available"
      : "";

  return (
    <section className="hfm-card hfm-chart" aria-label="Candlestick chart">
      <h2>
        {props.symbol} · {props.timeframe} · {freshnessLabel(props.freshness)} ·{" "}
        {chartTimeDomainLabel(projection.domain)}
        {props.historyLoading ? " · loading history" : ` · ${props.bars.length} candles`}
        {props.loadingOlder ? " · loading older" : olderLabel}
        {tipClosed === false ? " · forming" : ""}
      </h2>
      <div className="hfm-chart-toolbar">
        <div className="hfm-seg" role="group" aria-label="Symbol">
          {HFM_CHART_SYMBOLS.map((s) => (
            <button
              key={s}
              type="button"
              data-active={props.symbol === s}
              onClick={() => props.onSymbolChange(s)}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="hfm-seg" role="group" aria-label="Timeframe">
          {HFM_CANDLE_TFS.map((tf) => (
            <button
              key={tf}
              type="button"
              data-active={props.timeframe === tf}
              onClick={() => props.onTimeframeChange(tf)}
            >
              {tf}
            </button>
          ))}
        </div>
      </div>
      <div className="hfm-chart-host" ref={hostRef}>
        {!props.bars.length ? (
          <div className="hfm-chart-empty">
            {props.historyLoading
              ? `Loading ${props.symbol} ${props.timeframe} history…`
              : props.historyError
                ? props.historyError
                : `Candle data unavailable for ${props.symbol} ${props.timeframe}. No synthetic candles.`}
          </div>
        ) : null}
      </div>
    </section>
  );
}
