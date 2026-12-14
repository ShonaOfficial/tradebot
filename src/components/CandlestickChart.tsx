import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type TickMarkType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import type {
  AIStrategyRecommendation,
  AITradePosition,
  BybitInterval,
  Candle,
  IndicatorSnapshot,
} from '../types/trading';
import {
  calculateEMAArray,
  calculateMACDArray,
  calculateRSIArray,
  formatPrice,
} from '../utils/indicators';
import {
  detectChartPatternsAndSignals,
  normalizePatternLines,
} from '../utils/patternDetector';
import {
  formatChartCrosshairTime,
  formatChartTickMark,
  formatDateTimeInZone,
} from '../utils/timezone';
import { TimezonePicker } from './TimezonePicker';
import type { UiThemeStyle } from './ThemeSwitcher';

interface CandlestickChartProps {
  symbol: string;
  category: string;
  interval: BybitInterval;
  onIntervalChange: (iv: BybitInterval) => void;
  candles: Candle[];
  indicators: IndicatorSnapshot;
  strategy: AIStrategyRecommendation | null;
  activeAiPosition?: AITradePosition | null;
  currentPrice?: number;
  tickSize?: number;
  loading: boolean;
  marketError?: string | null;
  onReload?: () => void;
  timezone: string;
  onTimezoneChange: (tz: string) => void;
  uiTheme: UiThemeStyle;
}

interface ChartThemePalette {
  bg: string;
  text: string;
  grid: string;
  border: string;
  crosshairLabelBg: string;
  bull: string;
  bear: string;
  bullVol: string;
  bearVol: string;
  macdPos: string;
  macdNeg: string;
}

const CHART_THEME_PALETTES: Record<UiThemeStyle, ChartThemePalette> = {
  'dark-neon': {
    bg: '#0d121b',
    text: '#94a3b8',
    grid: 'rgba(148, 163, 184, 0.08)',
    border: 'rgba(148, 163, 184, 0.14)',
    crosshairLabelBg: '#17202e',
    bull: '#00e676',
    bear: '#ff3b69',
    bullVol: 'rgba(0, 230, 118, 0.25)',
    bearVol: 'rgba(255, 59, 105, 0.25)',
    macdPos: 'rgba(0, 230, 118, 0.52)',
    macdNeg: 'rgba(255, 59, 105, 0.52)',
  },
  neumorphism: {
    bg: '#edf1f6',
    text: '#475569',
    grid: 'rgba(100, 116, 139, 0.14)',
    border: 'rgba(148, 163, 184, 0.22)',
    crosshairLabelBg: '#1e293b',
    bull: '#059669',
    bear: '#e11d48',
    bullVol: 'rgba(5, 150, 105, 0.22)',
    bearVol: 'rgba(225, 29, 72, 0.22)',
    macdPos: 'rgba(5, 150, 105, 0.5)',
    macdNeg: 'rgba(225, 29, 72, 0.5)',
  },
  glassmorphism: {
    bg: '#f5f7ff',
    text: '#334155',
    grid: 'rgba(99, 102, 241, 0.11)',
    border: 'rgba(148, 163, 184, 0.24)',
    crosshairLabelBg: '#4f46e5',
    bull: '#059669',
    bear: '#e11d48',
    bullVol: 'rgba(16, 185, 129, 0.22)',
    bearVol: 'rgba(244, 63, 94, 0.22)',
    macdPos: 'rgba(16, 185, 129, 0.5)',
    macdNeg: 'rgba(244, 63, 94, 0.5)',
  },
};

const INTERVAL_OPTIONS: { value: BybitInterval; label: string }[] = [
  { value: '1', label: '1m' },
  { value: '5', label: '5m' },
  { value: '15', label: '15m' },
  { value: '60', label: '1j' },
  { value: '240', label: '4j' },
  { value: 'D', label: '1H' },
];

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  symbol,
  category,
  interval,
  onIntervalChange,
  candles,
  indicators,
  strategy,
  activeAiPosition,
  currentPrice = 0,
  tickSize,
  loading,
  marketError,
  onReload,
  timezone,
  onTimezoneChange,
  uiTheme,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ema20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ema50SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const rsiSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdLineSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdSignalSeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const macdHistSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const patternSeriesRef = useRef<ISeriesApi<'Line'>[]>([]);
  const patternMarkersRef = useRef<ISeriesMarkersPluginApi<Time>[]>([]);

  const [showEma, setShowEma] = useState(true);
  const [showAiLines, setShowAiLines] = useState(true);
  const [showAiPatterns, setShowAiPatterns] = useState(true);
  const [showOscillators, setShowOscillators] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const [arrowOverlay, setArrowOverlay] = useState<{
    paneHeight: number;
    width: number;
    arrows: {
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      angleDeg: number;
      color: string;
      isProjection: boolean;
      badgeText?: string;
    }[];
  }>({ paneHeight: 400, width: 800, arrows: [] });
  const prevSymbolIntervalRef = useRef<string>('');
  const hasSizedRef = useRef<boolean>(false);
  const timezoneRef = useRef<string>(timezone);
  timezoneRef.current = timezone;
  const themePaletteRef = useRef<ChartThemePalette>(CHART_THEME_PALETTES[uiTheme]);
  themePaletteRef.current = CHART_THEME_PALETTES[uiTheme];
  const syncArrowOverlayRef = useRef<() => void>(() => {});

  const cleanCandles = useMemo(() => {
    if (!Array.isArray(candles) || candles.length === 0) return [];
    const byTime = new Map<number, Candle>();
    for (const c of candles) {
      const t = Math.floor(Number(c?.time));
      const open = Number(c?.open);
      const high = Number(c?.high);
      const low = Number(c?.low);
      const close = Number(c?.close);
      if (
        !Number.isFinite(t) ||
        t <= 0 ||
        !Number.isFinite(open) ||
        !Number.isFinite(high) ||
        !Number.isFinite(low) ||
        !Number.isFinite(close) ||
        open <= 0 ||
        high <= 0 ||
        low <= 0 ||
        close <= 0
      ) {
        continue;
      }
      byTime.set(t, {
        ...c,
        time: t,
        open,
        high,
        low,
        close,
        volume: Number.isFinite(Number(c?.volume)) && Number(c?.volume) >= 0 ? Number(c.volume) : 0,
      });
    }
    return Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  }, [candles]);

  const pricePrecision = useMemo(() => {
    if (!tickSize || tickSize <= 0) return 2;
    const str = tickSize.toString();
    if (str.includes('.')) return Math.min(8, str.split('.')[1].length);
    if (str.includes('e-')) return Math.min(8, parseInt(str.split('e-')[1], 10));
    return 0;
  }, [tickSize]);

  // Initialize TradingView Lightweight Chart v5 (with optional RSI + MACD sub-panes)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const pal = themePaletteRef.current;
    const rect = el.getBoundingClientRect();
    const vpRect = viewportRef.current?.getBoundingClientRect();
    const measuredW = Math.floor(rect.width || el.clientWidth || vpRect?.width || 0);
    const measuredH = Math.floor(rect.height || el.clientHeight || vpRect?.height || 0);
    hasSizedRef.current = measuredW > 0 && measuredH > 0;

    const chart = createChart(el, {
      width: measuredW > 0 ? measuredW : 600,
      height: measuredH > 0 ? measuredH : showOscillators ? 440 : 340,
      layout: {
        background: { type: ColorType.Solid, color: pal.bg },
        textColor: pal.text,
        fontFamily: '"JetBrains Mono", monospace',
        fontSize: 11,
        panes: {
          separatorColor: pal.border,
          enableResize: true,
        },
      },
      grid: {
        vertLines: { color: pal.grid },
        horzLines: { color: pal.grid },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(245, 158, 11, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: pal.crosshairLabelBg,
        },
        horzLine: {
          color: 'rgba(245, 158, 11, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: pal.crosshairLabelBg,
        },
      },
      rightPriceScale: {
        borderColor: pal.border,
        autoScale: true,
        scaleMargins: {
          top: 0.08,
          bottom: 0.18,
        },
      },
      localization: {
        timeFormatter: (time: Time) => formatChartCrosshairTime(time, timezoneRef.current),
      },
      timeScale: {
        borderColor: pal.border,
        timeVisible: true,
        secondsVisible: false,
        barSpacing: 8,
        minBarSpacing: 3,
        rightOffset: 8,
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatChartTickMark(time, tickMarkType, timezoneRef.current),
      },
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: pal.bull,
      downColor: pal.bear,
      borderVisible: false,
      wickUpColor: pal.bull,
      wickDownColor: pal.bear,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.84,
        bottom: 0,
      },
    });

    const ema20Series = chart.addSeries(LineSeries, {
      color: '#F59E0B',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema50Series = chart.addSeries(LineSeries, {
      color: '#38BDF8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    let rsiSeries: ISeriesApi<'Line'> | null = null;
    let macdHistSeries: ISeriesApi<'Histogram'> | null = null;
    let macdLineSeries: ISeriesApi<'Line'> | null = null;
    let macdSignalSeries: ISeriesApi<'Line'> | null = null;

    if (showOscillators) {
      // Pane 1: RSI(14)
      rsiSeries = chart.addSeries(
        LineSeries,
        {
          color: '#A78BFA',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: true,
          title: 'RSI 14',
        },
        1
      );
      rsiSeries.createPriceLine({
        price: 70,
        color: 'rgba(239, 68, 68, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: '70',
      });
      rsiSeries.createPriceLine({
        price: 30,
        color: 'rgba(16, 185, 129, 0.4)',
        lineWidth: 1,
        lineStyle: LineStyle.Dotted,
        axisLabelVisible: false,
        title: '30',
      });

      // Pane 2: MACD(12, 26, 9)
      macdHistSeries = chart.addSeries(
        HistogramSeries,
        {
          priceLineVisible: false,
          lastValueVisible: false,
        },
        2
      );
      macdLineSeries = chart.addSeries(
        LineSeries,
        {
          color: '#38BDF8',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          title: 'MACD',
        },
        2
      );
      macdSignalSeries = chart.addSeries(
        LineSeries,
        {
          color: '#F59E0B',
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
          title: 'Signal',
        },
        2
      );

      const panes = chart.panes();
      if (panes.length >= 3) {
        panes[0].setStretchFactor(0.64);
        panes[1].setStretchFactor(0.18);
        panes[2].setStretchFactor(0.18);
      }
    }

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ema20SeriesRef.current = ema20Series;
    ema50SeriesRef.current = ema50Series;
    rsiSeriesRef.current = rsiSeries;
    macdHistSeriesRef.current = macdHistSeries;
    macdLineSeriesRef.current = macdLineSeries;
    macdSignalSeriesRef.current = macdSignalSeries;
    prevSymbolIntervalRef.current = '';

    let arrowRafId: number | null = null;
    const scheduleArrowSync = () => {
      if (arrowRafId !== null) return;
      arrowRafId = requestAnimationFrame(() => {
        arrowRafId = null;
        syncArrowOverlayRef.current();
      });
    };

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || !param.seriesData) {
        setHoveredCandle((prev) => (prev === null ? prev : null));
        return;
      }
      const cData = param.seriesData.get(candleSeries) as
        | { open: number; high: number; low: number; close: number; time: number }
        | undefined;
      if (cData) {
        const nextTime = Number(cData.time);
        setHoveredCandle((prev) => {
          if (
            prev &&
            prev.time === nextTime &&
            prev.open === cData.open &&
            prev.high === cData.high &&
            prev.low === cData.low &&
            prev.close === cData.close
          ) {
            return prev;
          }
          return {
            time: nextTime,
            open: cData.open,
            high: cData.high,
            low: cData.low,
            close: cData.close,
            volume: 0,
          };
        });
      }
    });

    const handleTimeScaleChange = () => {
      scheduleArrowSync();
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleTimeScaleChange);
    chart.timeScale().subscribeSizeChange(handleTimeScaleChange);

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w <= 0 || h <= 0) {
          hasSizedRef.current = false;
          continue;
        }
        const wasHidden = !hasSizedRef.current;
        hasSizedRef.current = true;
        chart.resize(w, h, true);
        if (showOscillators) {
          const panes = chart.panes();
          if (panes.length >= 3) {
            panes[0].setStretchFactor(0.64);
            panes[1].setStretchFactor(0.18);
            panes[2].setStretchFactor(0.18);
          }
        }
        if (wasHidden) {
          chart.timeScale().scrollToPosition(8, false);
        }
        requestAnimationFrame(() => syncArrowOverlayRef.current());
      }
    });
    observer.observe(viewportRef.current || el);

    return () => {
      if (arrowRafId !== null) {
        cancelAnimationFrame(arrowRafId);
        arrowRafId = null;
      }
      observer.disconnect();
      try {
        chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleTimeScaleChange);
        chart.timeScale().unsubscribeSizeChange(handleTimeScaleChange);
      } catch {
        // noop
      }
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      ema20SeriesRef.current = null;
      ema50SeriesRef.current = null;
      rsiSeriesRef.current = null;
      macdHistSeriesRef.current = null;
      macdLineSeriesRef.current = null;
      macdSignalSeriesRef.current = null;
      priceLinesRef.current = [];
      patternSeriesRef.current = [];
      patternMarkersRef.current = [];
    };
  }, [showOscillators]);

  // Dynamically sync Lightweight Charts palette when user switches Gaya Tampilan
  useEffect(() => {
    const pal = CHART_THEME_PALETTES[uiTheme];
    if (chartRef.current) {
      chartRef.current.applyOptions({
        layout: {
          background: { type: ColorType.Solid, color: pal.bg },
          textColor: pal.text,
          panes: { separatorColor: pal.border },
        },
        grid: {
          vertLines: { color: pal.grid },
          horzLines: { color: pal.grid },
        },
        crosshair: {
          vertLine: { labelBackgroundColor: pal.crosshairLabelBg },
          horzLine: { labelBackgroundColor: pal.crosshairLabelBg },
        },
        rightPriceScale: { borderColor: pal.border },
        timeScale: { borderColor: pal.border },
      });
    }
    if (candleSeriesRef.current) {
      candleSeriesRef.current.applyOptions({
        upColor: pal.bull,
        downColor: pal.bear,
        wickUpColor: pal.bull,
        wickDownColor: pal.bear,
      });
    }
  }, [uiTheme, showOscillators]);

  // Update price precision when instrument tickSize changes
  useEffect(() => {
    if (!candleSeriesRef.current) return;
    const minStep = Math.pow(10, -pricePrecision);
    const effectiveMinMove = tickSize && tickSize > 0 ? Math.max(tickSize, minStep) : minStep;
    candleSeriesRef.current.applyOptions({
      priceFormat: {
        type: 'price',
        precision: pricePrecision,
        minMove: effectiveMinMove,
      },
    });
  }, [pricePrecision, tickSize, showOscillators]);

  // Re-apply chart time formatters dynamically whenever user edits timezone
  useEffect(() => {
    if (!chartRef.current) return;
    chartRef.current.applyOptions({
      localization: {
        timeFormatter: (time: Time) => formatChartCrosshairTime(time, timezone),
      },
      timeScale: {
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) =>
          formatChartTickMark(time, tickMarkType, timezone),
      },
    });
  }, [timezone, showOscillators]);

  // Feed candles, EMA, RSI, and MACD series
  useEffect(() => {
    if (
      !candleSeriesRef.current ||
      !volumeSeriesRef.current ||
      !ema20SeriesRef.current ||
      !ema50SeriesRef.current ||
      cleanCandles.length === 0
    ) {
      return;
    }

    const pal = CHART_THEME_PALETTES[uiTheme];

    const formattedCandles = cleanCandles.map((c) => ({
      time: c.time as UTCTimestamp,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    const formattedVolume = cleanCandles.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? pal.bullVol : pal.bearVol,
    }));

    try {
      candleSeriesRef.current.setData(formattedCandles);
      volumeSeriesRef.current.setData(formattedVolume);
    } catch {
      return;
    }

    const closes = cleanCandles.map((c) => c.close);

    try {
      if (showEma) {
        const ema20Vals = calculateEMAArray(closes, 20);
        const ema50Vals = calculateEMAArray(closes, 50);

        ema20SeriesRef.current.setData(
          cleanCandles
            .map((c, idx) =>
              ema20Vals[idx] !== null && Number.isFinite(ema20Vals[idx])
                ? { time: c.time as UTCTimestamp, value: ema20Vals[idx] as number }
                : null
            )
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );

        ema50SeriesRef.current.setData(
          cleanCandles
            .map((c, idx) =>
              ema50Vals[idx] !== null && Number.isFinite(ema50Vals[idx])
                ? { time: c.time as UTCTimestamp, value: ema50Vals[idx] as number }
                : null
            )
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
      } else {
        ema20SeriesRef.current.setData([]);
        ema50SeriesRef.current.setData([]);
      }

      if (showOscillators && rsiSeriesRef.current) {
        const rsiVals = calculateRSIArray(closes, 14);
        rsiSeriesRef.current.setData(
          cleanCandles
            .map((c, idx) =>
              rsiVals[idx] !== null && Number.isFinite(rsiVals[idx])
                ? { time: c.time as UTCTimestamp, value: rsiVals[idx] as number }
                : null
            )
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
      }

      if (
        showOscillators &&
        macdHistSeriesRef.current &&
        macdLineSeriesRef.current &&
        macdSignalSeriesRef.current
      ) {
        const macdObj = calculateMACDArray(closes);
        macdHistSeriesRef.current.setData(
          cleanCandles
            .map((c, idx) => {
              const h = macdObj.histogram[idx];
              if (h === null || !Number.isFinite(h)) return null;
              return {
                time: c.time as UTCTimestamp,
                value: h,
                color: h >= 0 ? pal.macdPos : pal.macdNeg,
              };
            })
            .filter((x): x is { time: UTCTimestamp; value: number; color: string } => x !== null)
        );
        macdLineSeriesRef.current.setData(
          cleanCandles
            .map((c, idx) =>
              macdObj.macd[idx] !== null && Number.isFinite(macdObj.macd[idx])
                ? { time: c.time as UTCTimestamp, value: macdObj.macd[idx] as number }
                : null
            )
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
        macdSignalSeriesRef.current.setData(
          cleanCandles
            .map((c, idx) =>
              macdObj.signal[idx] !== null && Number.isFinite(macdObj.signal[idx])
                ? { time: c.time as UTCTimestamp, value: macdObj.signal[idx] as number }
                : null
            )
            .filter((x): x is { time: UTCTimestamp; value: number } => x !== null)
        );
      }
    } catch {
      // Keep candlestick series visible even if an auxiliary indicator has insufficient bars
    }

    const key = `${category}:${symbol}:${interval}`;
    if (prevSymbolIntervalRef.current !== key && chartRef.current) {
      prevSymbolIntervalRef.current = key;
      chartRef.current.timeScale().scrollToPosition(8, false);
    }
    requestAnimationFrame(() => syncArrowOverlayRef.current());
  }, [cleanCandles, showEma, showOscillators, symbol, category, interval, uiTheme]);

  // Draw AI TP / SL / Entry price lines onto the candlestick chart
  useEffect(() => {
    const series = candleSeriesRef.current;
    if (!series) return;

    for (const line of priceLinesRef.current) {
      try {
        series.removePriceLine(line);
      } catch {
        // noop
      }
    }
    priceLinesRef.current = [];

    const hasActivePos =
      activeAiPosition &&
      activeAiPosition.symbol === symbol &&
      activeAiPosition.category === category &&
      (activeAiPosition.status === 'OPEN' || activeAiPosition.status === 'PENDING');

    const matchedStrat =
      strategy &&
      strategy.symbol === symbol &&
      (!strategy.category || strategy.category === category)
        ? strategy
        : null;

    if (!showAiLines || (!hasActivePos && !matchedStrat)) return;

    const liveMark =
      currentPrice > 0
        ? currentPrice
        : cleanCandles.length > 0
          ? cleanCandles[cleanCandles.length - 1].close
          : 0;

    let entryLabel = matchedStrat ? `AI Entry (${matchedStrat.action})` : 'AI Entry';
    let entryColor = '#F59E0B';
    let entryStyle = LineStyle.Solid;
    let entryVal = matchedStrat?.entryPrice ?? 0;
    let slVal = matchedStrat?.stopLoss ?? 0;
    let tp1Val = matchedStrat?.takeProfit1 ?? 0;
    let tp2Val = matchedStrat?.takeProfit2 ?? 0;
    let tp3Val = matchedStrat?.takeProfit3 ?? 0;

    if (hasActivePos && activeAiPosition) {
      entryVal = activeAiPosition.entryPrice;
      slVal = activeAiPosition.stopLoss;
      tp1Val = activeAiPosition.takeProfit1;
      tp2Val = activeAiPosition.takeProfit2;
      tp3Val = activeAiPosition.takeProfit3;

      if (activeAiPosition.status === 'PENDING') {
        entryLabel = `AI Limit ${activeAiPosition.side} (Menunggu)`;
        entryColor = '#F59E0B';
        entryStyle = LineStyle.Dashed;
      } else if (liveMark > 0) {
        const pnl =
          (activeAiPosition.side === 'LONG'
            ? liveMark - activeAiPosition.entryPrice
            : activeAiPosition.entryPrice - liveMark) * activeAiPosition.quantity;
        const roe = activeAiPosition.marginUsdt > 0 ? (pnl / activeAiPosition.marginUsdt) * 100 : 0;
        const sign = pnl >= 0 ? '+' : '-';
        const roeSign = roe >= 0 ? '+' : '';
        entryLabel = `AI ${activeAiPosition.side} ${sign}$${Math.abs(pnl).toFixed(2)} (${roeSign}${roe.toFixed(1)}%)`;
        entryColor = pnl >= 0 ? '#10B981' : '#EF4444';
        entryStyle = LineStyle.Solid;
      } else {
        entryLabel = `AI ${activeAiPosition.side} ${activeAiPosition.leverage}x`;
      }
    }

    const specs: { price: number; title: string; color: string; style: LineStyle }[] = [
      {
        price: entryVal,
        title: entryLabel,
        color: entryColor,
        style: entryStyle,
      },
      {
        price: slVal,
        title: 'AI SL',
        color: '#EF4444',
        style: LineStyle.Dashed,
      },
      {
        price: tp1Val,
        title: 'AI TP1',
        color: '#10B981',
        style: LineStyle.Dotted,
      },
      {
        price: tp2Val,
        title: 'AI TP2',
        color: '#10B981',
        style: LineStyle.Dashed,
      },
      {
        price: tp3Val,
        title: 'AI TP3',
        color: '#34D399',
        style: LineStyle.Solid,
      },
    ];

    for (const item of specs) {
      if (item.price > 0) {
        const line = series.createPriceLine({
          price: item.price,
          color: item.color,
          lineWidth: 1,
          lineStyle: item.style,
          axisLabelVisible: true,
          title: item.title,
        });
        priceLinesRef.current.push(line);
      }
    }
  }, [strategy, activeAiPosition, currentPrice, cleanCandles, showAiLines, symbol, category, showOscillators]);

  // Compute active AI chart pattern lines (uses AI strategy lines when matched, or live structural preview while loading)
  const matchedStrategy = useMemo(
    () =>
      strategy &&
      strategy.symbol === symbol &&
      (!strategy.category || strategy.category === category)
        ? strategy
        : null,
    [strategy, symbol, category]
  );

  const lastCandleTime = cleanCandles.length > 0 ? cleanCandles[cleanCandles.length - 1].time : 0;

  const candlePriceBounds = useMemo(() => {
    if (cleanCandles.length === 0) return null;
    let minLow = Infinity;
    let maxHigh = -Infinity;
    for (const c of cleanCandles) {
      if (c.low < minLow) minLow = c.low;
      if (c.high > maxHigh) maxHigh = c.high;
    }
    return {
      minAllowed: minLow * 0.5,
      maxAllowed: maxHigh * 1.5,
    };
  }, [cleanCandles]);
  const candlePriceBoundsRef = useRef(candlePriceBounds);
  candlePriceBoundsRef.current = candlePriceBounds;

  const activePatternMeta = useMemo(() => {
    if (cleanCandles.length === 0) return null;

    if (matchedStrategy && matchedStrategy.patternLines && matchedStrategy.patternLines.length > 0) {
      return {
        patternName: matchedStrategy.patternName || matchedStrategy.setupName,
        patternBias: matchedStrategy.patternBias || 'NEUTRAL',
        lines: normalizePatternLines(matchedStrategy.patternLines),
        source: 'AI' as const,
      };
    }

    if (cleanCandles.length >= 20) {
      const preview = detectChartPatternsAndSignals(cleanCandles);
      return {
        patternName: preview.patternName,
        patternBias: preview.patternBias,
        lines: preview.patternLines,
        source: 'PREVIEW' as const,
      };
    }

    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchedStrategy, symbol, category, interval, cleanCandles.length, lastCandleTime]);

  const syncArrowOverlay = useCallback(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const vp = viewportRef.current;
    if (!chart || !candleSeries || !vp || !showAiPatterns || !activePatternMeta) {
      setArrowOverlay((prev) => (prev.arrows.length === 0 ? prev : { ...prev, arrows: [] }));
      return;
    }

    const pane0Height = chart.panes?.()?.[0]?.getHeight?.() || vp.clientHeight || 400;
    const width = vp.clientWidth || 800;
    const timeScale = chart.timeScale();

    const arrows: {
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      angleDeg: number;
      color: string;
      isProjection: boolean;
      badgeText?: string;
    }[] = [];

    for (const line of activePatternMeta.lines) {
      if (!line.points || line.points.length < 2) continue;
      const pPrev = line.points[line.points.length - 2];
      const pEnd = line.points[line.points.length - 1];

      const x1Raw = timeScale.timeToCoordinate(pPrev.time as UTCTimestamp);
      const y1Raw = candleSeries.priceToCoordinate(pPrev.value);
      const x2Raw = timeScale.timeToCoordinate(pEnd.time as UTCTimestamp);
      const y2Raw = candleSeries.priceToCoordinate(pEnd.value);

      if (x1Raw === null || y1Raw === null || x2Raw === null || y2Raw === null) continue;

      const x1 = Number(x1Raw);
      const y1 = Number(y1Raw);
      const x2 = Number(x2Raw);
      const y2 = Number(y2Raw);
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) {
        continue;
      }

      const dx = x2 - x1;
      const dy = y2 - y1;
      if (Math.hypot(dx, dy) < 4) continue;

      const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      const isProjection = line.role === 'projection';
      const defaultColor =
        line.role === 'resistance'
          ? '#FB7185'
          : line.role === 'support'
            ? '#38BDF8'
            : isProjection
              ? '#34D399'
              : '#F59E0B';

      let badgeText: string | undefined;
      if (isProjection) {
        const dirSymbol = dy < -4 ? '↗' : dy > 4 ? '↘' : '→';
        const actionWord =
          matchedStrategy?.action === 'LONG'
            ? 'LONG'
            : matchedStrategy?.action === 'SHORT'
              ? 'SHORT'
              : 'BREAKOUT';
        badgeText = `${dirSymbol} ${actionWord} ${formatPrice(pEnd.value, tickSize)}`;
      }

      arrows.push({
        id: line.id,
        x1,
        y1,
        x2,
        y2,
        angleDeg,
        color: line.color || defaultColor,
        isProjection,
        badgeText,
      });
    }

    setArrowOverlay((prev) => {
      if (
        prev.paneHeight === pane0Height &&
        prev.width === width &&
        prev.arrows.length === arrows.length &&
        prev.arrows.every(
          (a, idx) =>
            a.id === arrows[idx].id &&
            Math.abs(a.x2 - arrows[idx].x2) < 0.6 &&
            Math.abs(a.y2 - arrows[idx].y2) < 0.6 &&
            a.badgeText === arrows[idx].badgeText
        )
      ) {
        return prev;
      }
      return { paneHeight: pane0Height, width, arrows };
    });
  }, [activePatternMeta, showAiPatterns, matchedStrategy?.action, tickSize]);

  syncArrowOverlayRef.current = syncArrowOverlay;

  // Draw AI pattern trendlines & projection lines + directional markers directly on pane 0
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;

    for (const m of patternMarkersRef.current) {
      try {
        m.detach();
      } catch {
        // noop
      }
    }
    patternMarkersRef.current = [];

    for (const s of patternSeriesRef.current) {
      try {
        chart.removeSeries(s);
      } catch {
        // noop
      }
    }
    patternSeriesRef.current = [];

    if (!showAiPatterns || !activePatternMeta || activePatternMeta.lines.length === 0) {
      setArrowOverlay((prev) => (prev.arrows.length === 0 ? prev : { ...prev, arrows: [] }));
      return;
    }

    for (const line of activePatternMeta.lines) {
      if (!line.points || line.points.length < 2) continue;
      const lineStyle =
        line.style === 'dashed'
          ? LineStyle.Dashed
          : line.style === 'dotted'
            ? LineStyle.Dotted
            : LineStyle.Solid;

      const defaultColor =
        line.role === 'resistance'
          ? '#FB7185'
          : line.role === 'support'
            ? '#38BDF8'
            : line.role === 'projection'
              ? '#34D399'
              : '#F59E0B';

      try {
        const bounds = candlePriceBoundsRef.current;
        const filteredPts = bounds
          ? line.points.filter(
              (pt) => pt.value >= bounds.minAllowed && pt.value <= bounds.maxAllowed
            )
          : line.points;
        if (filteredPts.length < 2) continue;

        const seriesColor = line.color || defaultColor;
        const series = chart.addSeries(
          LineSeries,
          {
            color: seriesColor,
            lineWidth: 2,
            lineStyle,
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            autoscaleInfoProvider: () => null,
          },
          0
        );

        series.setData(
          filteredPts.map((pt) => ({
            time: pt.time as UTCTimestamp,
            value: pt.value,
          }))
        );

        // Attach directional arrow markers on projection path waypoints
        if (line.role === 'projection' && filteredPts.length >= 2) {
          const firstPt = filteredPts[0];
          const lastPt = filteredPts[filteredPts.length - 1];
          const isUp = lastPt.value >= firstPt.value;
          const markerPlugin = createSeriesMarkers(series, [
            {
              time: lastPt.time as UTCTimestamp,
              position: isUp ? 'aboveBar' : 'belowBar',
              color: seriesColor,
              shape: isUp ? 'arrowUp' : 'arrowDown',
              text: isUp ? 'Target AI ↑' : 'Target AI ↓',
            },
          ]);
          patternMarkersRef.current.push(markerPlugin);
        }

        patternSeriesRef.current.push(series);
      } catch {
        // Ignore invalid series points cleanly
      }
    }

    const raf = requestAnimationFrame(() => syncArrowOverlayRef.current());
    return () => cancelAnimationFrame(raf);
  }, [activePatternMeta, showAiPatterns, showOscillators]);

  // Fullscreen toggle (hybrid native Fullscreen API + responsive CSS fullscreen fallback for iframes)
  const toggleFullscreen = useCallback(async () => {
    const nextState = !isFullscreen;
    setIsFullscreen(nextState);

    if (nextState) {
      try {
        if (cardRef.current?.requestFullscreen && !document.fullscreenElement) {
          await cardRef.current.requestFullscreen();
        }
      } catch {
        // Iframe may disallow native fullscreen; CSS fixed fullscreen handles it seamlessly
      }
    } else {
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {
        // ignore
      }
    }

    setTimeout(() => {
      syncArrowOverlayRef.current();
    }, 80);
  }, [isFullscreen]);

  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement && isFullscreen) {
        // Only sync down if browser exited native fullscreen; keep CSS fullscreen controllable via Esc
      }
      setTimeout(() => syncArrowOverlayRef.current(), 60);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isFullscreen) {
        setIsFullscreen(false);
        setTimeout(() => syncArrowOverlayRef.current(), 60);
      }
    };

    document.addEventListener('fullscreenchange', handleFsChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isFullscreen]);

  const activeBar =
    hoveredCandle || (cleanCandles.length > 0 ? cleanCandles[cleanCandles.length - 1] : null);
  const barUp = activeBar ? activeBar.close >= activeBar.open : true;

  return (
    <div
      ref={cardRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 bg-[var(--bg-surface)] p-3 sm:p-5 flex flex-col gap-2.5 h-screen w-screen overflow-hidden'
          : 'theme-card rounded-2xl p-3.5 sm:p-4 flex flex-col gap-3'
      }
    >
      {/* Chart Toolbar */}
      <div className="flex flex-col gap-2.5 pb-2.5 border-b border-[var(--border-subtle)]">
        <div className="flex items-center justify-between gap-2 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1 p-1 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] shrink-0">
              {INTERVAL_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onIntervalChange(opt.value)}
                  className={`px-2.5 py-1 text-xs rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    interval === opt.value
                      ? 'bg-amber-500 text-slate-950 font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowEma((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showEma
                  ? 'border-amber-500/40 bg-amber-500/12 text-amber-500'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              EMA 20/50
            </button>

            <button
              type="button"
              onClick={() => setShowOscillators((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showOscillators
                  ? 'border-indigo-500/40 bg-indigo-500/12 text-indigo-500'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              RSI & MACD
            </button>

            <button
              type="button"
              onClick={() => setShowAiLines((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showAiLines
                  ? 'border-[var(--bull-color)]/40 bg-[var(--bull-bg)] text-[var(--bull-color)]'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Garis TP/SL AI
            </button>

            <button
              type="button"
              onClick={() => setShowAiPatterns((v) => !v)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showAiPatterns
                  ? 'border-sky-500/45 bg-sky-500/15 text-sky-400'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Pola AI
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => chartRef.current?.timeScale().fitContent()}
              className="theme-pill px-2.5 py-1.5 text-xs font-medium rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Reset Zoom
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? 'Keluar Fullscreen (Esc)' : 'Perbesar Grafik Fullscreen'}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isFullscreen
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-400'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Keluar</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Fullscreen</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Live OHLC + Technical Snapshot Strip */}
        <div className="flex items-center gap-3 overflow-x-auto no-scrollbar text-[11px] sm:text-xs font-mono-num text-[var(--text-secondary)] whitespace-nowrap">
          {activeBar && (
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[var(--text-muted)]">
                {formatDateTimeInZone(activeBar.time * 1000, timezone)}
              </span>
              <span>
                O{' '}
                <strong className={barUp ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
                  {formatPrice(activeBar.open, tickSize)}
                </strong>
              </span>
              <span>
                H{' '}
                <strong className={barUp ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
                  {formatPrice(activeBar.high, tickSize)}
                </strong>
              </span>
              <span>
                L{' '}
                <strong className={barUp ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
                  {formatPrice(activeBar.low, tickSize)}
                </strong>
              </span>
              <span>
                C{' '}
                <strong className={barUp ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
                  {formatPrice(activeBar.close, tickSize)}
                </strong>
              </span>
            </div>
          )}
          <span className="text-[var(--border-color)] shrink-0" aria-hidden="true">|</span>
          <span className="shrink-0">
            RSI(14){' '}
            <strong
              className={
                indicators.rsi14 !== null && indicators.rsi14 >= 70
                  ? 'text-[var(--bear-color)]'
                  : indicators.rsi14 !== null && indicators.rsi14 <= 30
                    ? 'text-[var(--bull-color)]'
                    : 'text-[var(--text-primary)]'
              }
            >
              {indicators.rsi14 !== null ? indicators.rsi14.toFixed(1) : '—'}
            </strong>
          </span>
          <span className="shrink-0">
            MACD{' '}
            <strong
              className={
                indicators.macdHistogram !== null && indicators.macdHistogram >= 0
                  ? 'text-[var(--bull-color)]'
                  : 'text-[var(--bear-color)]'
              }
            >
              {indicators.macdHistogram !== null ? indicators.macdHistogram.toFixed(4) : '—'}
            </strong>
          </span>
          <span className="shrink-0">
            ATR{' '}
            <strong className="text-[var(--text-primary)]">
              {indicators.atrPct !== null ? `${indicators.atrPct.toFixed(2)}%` : '—'}
            </strong>
          </span>
        </div>
      </div>

      {/* Active AI Chart Pattern Banner */}
      {showAiPatterns && activePatternMeta && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-md font-semibold text-[11px] bg-sky-500/15 text-sky-400 border border-sky-500/30 whitespace-nowrap">
              {activePatternMeta.source === 'AI' ? 'Pola Bot AI' : 'Deteksi Pola Live'}
            </span>
            <span className="font-semibold text-[var(--text-primary)] truncate">
              {activePatternMeta.patternName}
            </span>
            <span
              className={`text-[11px] font-semibold px-1.5 py-0.5 rounded ${
                activePatternMeta.patternBias === 'BULLISH'
                  ? 'bg-[var(--bull-bg)] text-[var(--bull-color)]'
                  : activePatternMeta.patternBias === 'BEARISH'
                    ? 'bg-[var(--bear-bg)] text-[var(--bear-color)]'
                    : 'bg-[var(--bg-pill)] text-[var(--text-secondary)]'
              }`}
            >
              {activePatternMeta.patternBias}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-rose-400 inline-block rounded-full" />
              Resistance
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-sky-400 inline-block rounded-full" />
              Support
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-emerald-400 inline-block" />
              Proyeksi AI
            </span>
          </div>
        </div>
      )}

      {/* Bybit-style Live Locked AI Position Strip directly on Chart */}
      {activeAiPosition &&
        activeAiPosition.symbol === symbol &&
        activeAiPosition.category === category &&
        (activeAiPosition.status === 'OPEN' || activeAiPosition.status === 'PENDING') &&
        (() => {
          const mark =
            currentPrice > 0
              ? currentPrice
              : cleanCandles.length > 0
                ? cleanCandles[cleanCandles.length - 1].close
                : activeAiPosition.entryPrice;
          const pnl =
            activeAiPosition.status === 'PENDING'
              ? 0
              : (activeAiPosition.side === 'LONG'
                  ? mark - activeAiPosition.entryPrice
                  : activeAiPosition.entryPrice - mark) * activeAiPosition.quantity;
          const roe =
            activeAiPosition.marginUsdt > 0 ? (pnl / activeAiPosition.marginUsdt) * 100 : 0;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-amber-500/30 text-xs font-mono-num">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-sans">
                <span className="font-semibold text-[var(--text-primary)]">Posisi AI Entry</span>
                <span
                  className={`font-bold ${
                    activeAiPosition.side === 'LONG'
                      ? 'text-[var(--bull-color)]'
                      : 'text-[var(--bear-color)]'
                  }`}
                >
                  {activeAiPosition.side} {activeAiPosition.leverage}x
                </span>
                <span className="text-[var(--text-muted)]">·</span>
                <span className="font-mono-num text-amber-400">
                  Entry {formatPrice(activeAiPosition.entryPrice, tickSize)}
                </span>
                <span className="text-[var(--text-muted)]">·</span>
                <span className="text-[11px] text-[var(--text-secondary)]">
                  {activeAiPosition.status === 'PENDING' ? 'Menunggu Sentuh Harga' : 'Terkunci & Berjalan'}
                </span>
              </div>
              {activeAiPosition.status === 'OPEN' ? (
                <div
                  className={`font-bold ${
                    pnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                  }`}
                >
                  {pnl >= 0 ? `+$${pnl.toFixed(2)}` : `-$${Math.abs(pnl).toFixed(2)}`}{' '}
                  <span className="text-[11px] font-semibold">
                    ({roe >= 0 ? `+${roe.toFixed(2)}%` : `${roe.toFixed(2)}%`})
                  </span>
                </div>
              ) : (
                <div className="text-[11px] text-sky-400 font-semibold">
                  Modal ${activeAiPosition.marginUsdt.toFixed(0)} · Siap Eksekusi
                </div>
              )}
            </div>
          );
        })()}

      {/* Main Chart Viewport (responsive height or full-height in fullscreen) */}
      <div
        ref={viewportRef}
        className={`relative w-full rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] ${
          isFullscreen
            ? 'flex-1 min-h-0'
            : showOscillators
              ? 'h-[350px] sm:h-[470px] lg:h-[580px]'
              : 'h-[290px] sm:h-[390px] lg:h-[470px]'
        }`}
      >
        {loading && cleanCandles.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-[var(--bg-surface)]/90 text-sm text-[var(--text-secondary)] px-4 text-center">
            Memuat grafik candlestick real-time {symbol}...
          </div>
        )}
        {!loading && cleanCandles.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-[var(--bg-surface)]/92 text-xs sm:text-sm text-[var(--text-secondary)] px-4 text-center">
            <p>{marketError || `Data candlestick ${symbol} (${category}) belum tersedia.`}</p>
            {onReload && (
              <button
                type="button"
                onClick={onReload}
                className="px-3.5 py-1.5 rounded-xl bg-amber-500 text-slate-950 font-semibold text-xs hover:brightness-105 cursor-pointer"
              >
                Muat Ulang Grafik
              </button>
            )}
          </div>
        )}
        <div ref={containerRef} className="w-full h-full" />

        {/* Directional Pattern & Projection Arrowhead Overlay clipped to Pane 0 */}
        {showAiPatterns && arrowOverlay.arrows.length > 0 && (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full z-20 overflow-hidden"
          >
            <defs>
              <clipPath id="pane0-arrow-clip">
                <rect x="0" y="0" width={arrowOverlay.width} height={arrowOverlay.paneHeight} />
              </clipPath>
            </defs>
            <g clipPath="url(#pane0-arrow-clip)">
              {arrowOverlay.arrows.map((arrow) => {
                const labelWidth = arrow.badgeText ? Math.min(185, arrow.badgeText.length * 6.8 + 16) : 0;
                const badgeX =
                  arrow.x2 + labelWidth + 14 > arrowOverlay.width - 65
                    ? arrow.x2 - labelWidth - 10
                    : arrow.x2 + 10;
                const badgeY = Math.max(12, Math.min(arrowOverlay.paneHeight - 24, arrow.y2 - 11));

                return (
                  <g key={arrow.id}>
                    <g transform={`translate(${arrow.x2}, ${arrow.y2}) rotate(${arrow.angleDeg})`}>
                      {arrow.isProjection ? (
                        <polygon
                          points="-13,-6.5 2,0 -13,6.5 -9,0"
                          fill={arrow.color}
                          stroke="#0b111a"
                          strokeWidth="1"
                        />
                      ) : (
                        <polygon
                          points="-9,-4.5 1,0 -9,4.5 -6.5,0"
                          fill={arrow.color}
                          opacity="0.95"
                        />
                      )}
                    </g>
                    {arrow.isProjection && arrow.badgeText && (
                      <g transform={`translate(${badgeX}, ${badgeY})`}>
                        <rect
                          x="0"
                          y="0"
                          width={labelWidth}
                          height="20"
                          rx="6"
                          fill="rgba(13, 18, 27, 0.88)"
                          stroke={arrow.color}
                          strokeWidth="1"
                        />
                        <text
                          x="8"
                          y="13.5"
                          fill={arrow.color}
                          fontSize="10.5"
                          fontWeight="700"
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {arrow.badgeText}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
        )}
      </div>

      {/* Indicator Legend Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono-num">
          <span>
            <span className="text-amber-500 font-semibold">EMA 20:</span>{' '}
            <span className="text-[var(--text-primary)]">{formatPrice(indicators.ema20, tickSize)}</span>
          </span>
          <span>
            <span className="text-sky-500 font-semibold">EMA 50:</span>{' '}
            <span className="text-[var(--text-primary)]">{formatPrice(indicators.ema50, tickSize)}</span>
          </span>
          <span>
            <span className="text-violet-500 font-semibold">RSI(14):</span>{' '}
            <span className="text-[var(--text-primary)]">
              {indicators.rsi14 !== null ? indicators.rsi14.toFixed(1) : '—'}
            </span>
          </span>
          <span>
            <span className="font-semibold text-[var(--text-primary)]">Support:</span>{' '}
            {formatPrice(indicators.nearestSupport, tickSize)}
          </span>
          <span>
            <span className="font-semibold text-[var(--text-primary)]">Resistance:</span>{' '}
            {formatPrice(indicators.nearestResistance, tickSize)}
          </span>
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto">
          <span className="hidden sm:inline text-[var(--text-muted)]">
            Scroll zoom · Drag pemisah untuk tinggi RSI/MACD
          </span>
          <TimezonePicker
            timezone={timezone}
            onChange={onTimezoneChange}
            align="right"
            openDirection="up"
          />
        </div>
      </div>
    </div>
  );
};
