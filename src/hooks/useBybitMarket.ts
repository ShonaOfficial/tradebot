import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BybitCategory,
  BybitFeeSchedule,
  BybitInterval,
  Candle,
  IndicatorSnapshot,
  InstrumentSpec,
  MtfTimeframeSummary,
  OrderbookLevel,
  OrderbookState,
  PublicTrade,
  TickerInfo,
  WsConnectionStatus,
} from '../types/trading';
import { buildDefaultFeeSchedule } from '../utils/bybitFees';
import { computeIndicatorSnapshot } from '../utils/indicators';
import {
  fetchAllBybitOptions,
  fetchAllBybitTickers,
  fetchBybitFeeRate,
  fetchBybitInstrumentSpec,
  fetchBybitKline,
  fetchBybitMtfSummaries,
  fetchBybitOrderbook,
  fetchBybitTrades,
} from '../utils/bybitPublicApi';

function getWsEndpoints(category: BybitCategory): string[] {
  return [
    `wss://stream.bybit.com/v5/public/${category}`,
    `wss://stream.bytick.com/v5/public/${category}`,
  ];
}

function buildOrderbookState(
  bidsMap: Map<number, number>,
  asksMap: Map<number, number>
): OrderbookState {
  const sortedBids = Array.from(bidsMap.entries())
    .filter(([, size]) => size > 0)
    .sort((a, b) => b[0] - a[0])
    .slice(0, 14);

  const sortedAsks = Array.from(asksMap.entries())
    .filter(([, size]) => size > 0)
    .sort((a, b) => a[0] - b[0])
    .slice(0, 14);

  let bidCum = 0;
  const bids: OrderbookLevel[] = sortedBids.map(([price, size]) => {
    bidCum += size;
    return { price, size, total: bidCum };
  });

  let askCum = 0;
  const asks: OrderbookLevel[] = sortedAsks.map(([price, size]) => {
    askCum += size;
    return { price, size, total: askCum };
  });

  const bestBid = bids[0]?.price ?? 0;
  const bestAsk = asks[0]?.price ?? 0;
  const spread = bestAsk > 0 && bestBid > 0 ? bestAsk - bestBid : 0;
  const mid = bestAsk > 0 && bestBid > 0 ? (bestAsk + bestBid) / 2 : 1;
  const spreadPct = (spread / mid) * 100;

  const totalDepth = bidCum + askCum;
  const imbalancePct = totalDepth > 0 ? ((bidCum - askCum) / totalDepth) * 100 : 0;

  return {
    bids,
    asks,
    spread,
    spreadPct,
    bidDepthTotal: bidCum,
    askDepthTotal: askCum,
    imbalancePct,
    updatedAt: Date.now(),
  };
}

export function useBybitMarket(
  symbol: string,
  category: BybitCategory,
  interval: BybitInterval,
  onCandleConfirmed?: (symbol: string, interval: BybitInterval, candle: Candle) => void
) {
  const [tickers, setTickers] = useState<TickerInfo[]>([]);
  const [optionTickers, setOptionTickers] = useState<TickerInfo[]>([]);
  const [tickerCounts, setTickerCounts] = useState<{
    linear: number;
    spot: number;
    inverse: number;
    option: number;
  }>({ linear: 0, spot: 0, inverse: 0, option: 0 });
  const [activeTicker, setActiveTicker] = useState<TickerInfo | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [orderbook, setOrderbook] = useState<OrderbookState>({
    bids: [],
    asks: [],
    spread: 0,
    spreadPct: 0,
    bidDepthTotal: 0,
    askDepthTotal: 0,
    imbalancePct: 0,
    updatedAt: 0,
  });
  const [trades, setTrades] = useState<PublicTrade[]>([]);
  const [instrument, setInstrument] = useState<InstrumentSpec | null>(null);
  const [feeSchedule, setFeeSchedule] = useState<BybitFeeSchedule>(() =>
    buildDefaultFeeSchedule(category, symbol)
  );
  const [mtfSummaries, setMtfSummaries] = useState<MtfTimeframeSummary[]>([]);
  const [wsStatus, setWsStatus] = useState<WsConnectionStatus>('CONNECTING');
  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [lastUpdateTs, setLastUpdateTs] = useState<number>(0);

  const bidsMapRef = useRef<Map<number, number>>(new Map());
  const asksMapRef = useRef<Map<number, number>>(new Map());
  const onCandleConfirmedRef = useRef(onCandleConfirmed);
  onCandleConfirmedRef.current = onCandleConfirmed;

  const wsRef = useRef<WebSocket | null>(null);
  const wsHostIndexRef = useRef<number>(0);
  const restFallbackActiveRef = useRef<boolean>(false);

  const loadingTickersRef = useRef(false);

  // Fetch ALL Bybit tickers across linear, spot, and inverse + options
  const loadTickers = useCallback(async () => {
    if (loadingTickersRef.current) return;
    loadingTickersRef.current = true;
    try {
      const data = await fetchAllBybitTickers();
      if (data.ok && Array.isArray(data.tickers)) {
        setTickers(data.tickers);
        if (data.counts) {
          setTickerCounts((prev) => ({ ...prev, ...data.counts }));
        }
        const match = data.tickers.find(
          (t: TickerInfo) => t.symbol === symbol && t.category === category
        );
        if (match) {
          setActiveTicker((prev) => {
            if (!prev || prev.symbol !== symbol || prev.category !== category) return match;
            return { ...prev, ...match };
          });
        }
      }
    } catch {
      // Non-fatal background ticker refresh
    } finally {
      loadingTickersRef.current = false;
    }
  }, [symbol, category]);

  const loadOptions = useCallback(async () => {
    try {
      const data = await fetchAllBybitOptions();
      if (data.ok && Array.isArray(data.options)) {
        const optionList = data.options;
        setOptionTickers(optionList);
        setTickerCounts((prev) => ({ ...prev, option: optionList.length }));
        if (category === 'option') {
          const match = optionList.find((t: TickerInfo) => t.symbol === symbol);
          if (match) setActiveTicker(match);
        }
      }
    } catch {
      // Non-fatal background options fetch
    }
  }, [symbol, category]);

  useEffect(() => {
    loadTickers();
    loadOptions();
    const timer = setInterval(loadTickers, 2500);
    return () => clearInterval(timer);
  }, [loadTickers, loadOptions]);

  const activeMarketKeyRef = useRef<string>('');
  const candlesOwnerRef = useRef<string>('');

  // Load initial REST snapshot for symbol + category + interval
  const loadInitialMarketData = useCallback(async () => {
    const reqKey = `${category}:${symbol}:${interval}`;
    const pairKey = `${category}:${symbol}`;
    if (activeMarketKeyRef.current !== reqKey) {
      activeMarketKeyRef.current = reqKey;
      candlesOwnerRef.current = '';
      setCandles([]);
      setActiveTicker((prev) =>
        prev && prev.symbol === symbol && prev.category === category ? prev : null
      );
    }
    setLoadingInitial(true);
    setMarketError(null);

    try {
      const [klineData, obData, tradesData, instData, mtfData, feeData] = await Promise.all([
        fetchBybitKline(category, symbol, interval, 250),
        fetchBybitOrderbook(category, symbol, 25),
        fetchBybitTrades(category, symbol, 60),
        fetchBybitInstrumentSpec(category, symbol),
        fetchBybitMtfSummaries(category, symbol),
        fetchBybitFeeRate(category, symbol),
      ]);

      if (activeMarketKeyRef.current !== reqKey) return;

      if (!klineData.ok) {
        throw new Error(klineData.error || 'Gagal mengambil data candlestick Bybit');
      }

      const rawCandles = Array.isArray(klineData.candles) ? klineData.candles : [];
      const candleMap = new Map<number, Candle>();
      for (const c of rawCandles) {
        const t = Math.floor(Number(c.time));
        if (
          Number.isFinite(t) &&
          t > 0 &&
          Number.isFinite(c.open) &&
          Number.isFinite(c.high) &&
          Number.isFinite(c.low) &&
          Number.isFinite(c.close) &&
          c.open > 0 &&
          c.high > 0 &&
          c.low > 0 &&
          c.close > 0
        ) {
          candleMap.set(t, {
            ...c,
            time: t,
            volume: Number.isFinite(c.volume) && c.volume >= 0 ? c.volume : 0,
          });
        }
      }
      candlesOwnerRef.current = pairKey;
      setCandles(Array.from(candleMap.values()).sort((a, b) => a.time - b.time));

      if (obData.ok) {
        bidsMapRef.current.clear();
        asksMapRef.current.clear();
        for (const b of obData.bids || []) {
          bidsMapRef.current.set(b.price, b.size);
        }
        for (const a of obData.asks || []) {
          asksMapRef.current.set(a.price, a.size);
        }
        setOrderbook(buildOrderbookState(bidsMapRef.current, asksMapRef.current));
      }

      if (tradesData.ok) {
        setTrades(tradesData.trades || []);
      }

      if (instData.ok && instData.spec) {
        setInstrument(instData.spec);
      }

      if (mtfData.ok && Array.isArray(mtfData.timeframes)) {
        setMtfSummaries(mtfData.timeframes);
      }

      if (feeData.ok && feeData.feeRate) {
        setFeeSchedule(feeData.feeRate);
      }

      setLastUpdateTs(Date.now());
    } catch (err) {
      if (activeMarketKeyRef.current !== reqKey) return;
      setMarketError(
        err instanceof Error ? err.message : 'Koneksi ke API publik Bybit bermasalah'
      );
    } finally {
      if (activeMarketKeyRef.current === reqKey) {
        setLoadingInitial(false);
      }
    }
  }, [symbol, category, interval]);

  useEffect(() => {
    loadInitialMarketData();
  }, [loadInitialMarketData]);

  // Real-time Bybit Public WebSocket with automatic heartbeat, reconnect, and REST fallback
  useEffect(() => {
    let disposed = false;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let restPollTimer: ReturnType<typeof setInterval> | null = null;
    let connectTimeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let lastConfirmedTime = 0;

    const wsHosts = getWsEndpoints(category);

    const stopRestPolling = () => {
      if (restPollTimer) {
        clearInterval(restPollTimer);
        restPollTimer = null;
      }
      restFallbackActiveRef.current = false;
    };

    const startRestPolling = () => {
      if (disposed || restFallbackActiveRef.current) return;
      restFallbackActiveRef.current = true;
      setWsStatus('REST_FALLBACK');

      restPollTimer = setInterval(async () => {
        if (disposed) return;
        try {
          const [kData, obData, tData] = await Promise.all([
            fetchBybitKline(category, symbol, interval, 5),
            fetchBybitOrderbook(category, symbol, 20),
            fetchBybitTrades(category, symbol, 60),
          ]);

          if (disposed) return;

          if (kData.ok && Array.isArray(kData.candles) && kData.candles.length > 0) {
            const incoming: Candle[] = kData.candles;
            setCandles((prev) => {
              if (prev.length === 0) return incoming;
              const next = [...prev];
              for (const c of incoming) {
                const idx = next.findIndex((x) => x.time === c.time);
                if (idx >= 0) next[idx] = c;
                else if (c.time > next[next.length - 1].time) next.push(c);
              }
              return next.slice(-300);
            });
            const latest = incoming[incoming.length - 1];
            if (latest && latest.close > 0) {
              candlesOwnerRef.current = `${category}:${symbol}`;
              setActiveTicker((prev) =>
                prev && prev.symbol === symbol && prev.category === category
                  ? { ...prev, lastPrice: latest.close }
                  : prev
              );
            }
          }

          if (obData.ok) {
            bidsMapRef.current.clear();
            asksMapRef.current.clear();
            for (const b of obData.bids || []) bidsMapRef.current.set(b.price, b.size);
            for (const a of obData.asks || []) asksMapRef.current.set(a.price, a.size);
            setOrderbook(buildOrderbookState(bidsMapRef.current, asksMapRef.current));
          }

          if (tData.ok && Array.isArray(tData.trades)) {
            setTrades((prev) => {
              const seen = new Set<string>();
              const merged: PublicTrade[] = [];
              for (const t of [...tData.trades!, ...prev]) {
                if (seen.has(t.id)) continue;
                seen.add(t.id);
                merged.push(t);
                if (merged.length >= 120) break;
              }
              return merged;
            });
          }

          setLastUpdateTs(Date.now());
        } catch {
          // Ignore transient polling failure
        }
      }, 2500);
    };

    const connectWs = () => {
      if (disposed) return;
      setWsStatus('CONNECTING');

      const wsUrl = wsHosts[wsHostIndexRef.current % wsHosts.length];
      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        startRestPolling();
        return;
      }

      wsRef.current = ws;

      connectTimeoutTimer = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN && !disposed) {
          try {
            ws.close();
          } catch {
            // noop
          }
          startRestPolling();
        }
      }, 4500);

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
        stopRestPolling();
        setWsStatus('CONNECTED_WS');
        setMarketError(null);

        const args =
          category === 'option'
            ? [`tickers.${symbol}`, `orderbook.25.${symbol}`, `publicTrade.${symbol}`]
            : [
                `kline.${interval}.${symbol}`,
                `tickers.${symbol}`,
                `orderbook.50.${symbol}`,
                `publicTrade.${symbol}`,
              ];
        ws.send(JSON.stringify({ op: 'subscribe', args }));

        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'ping' }));
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(event.data);
          if (!msg.topic || !msg.data) return;

          const topic: string = msg.topic;
          setLastUpdateTs(Date.now());

          // 1. Live Kline Stream
          if (topic.startsWith('kline.')) {
            const list = Array.isArray(msg.data) ? msg.data : [msg.data];
            for (const raw of list) {
              const candle: Candle = {
                time: Math.floor(Number(raw.start) / 1000),
                open: Number(raw.open),
                high: Number(raw.high),
                low: Number(raw.low),
                close: Number(raw.close),
                volume: Number(raw.volume),
                turnover: Number(raw.turnover),
              };

              setCandles((prev) => {
                if (prev.length === 0) return [candle];
                const last = prev[prev.length - 1];
                if (last.time === candle.time) {
                  const updated = [...prev];
                  updated[updated.length - 1] = candle;
                  return updated;
                }
                if (candle.time > last.time) {
                  return [...prev, candle].slice(-300);
                }
                return prev;
              });

              if (raw.confirm === true && candle.time > lastConfirmedTime) {
                lastConfirmedTime = candle.time;
                onCandleConfirmedRef.current?.(symbol, interval, candle);
              }
            }
          }

          // 2. Live Ticker Stream
          else if (topic.startsWith('tickers.')) {
            const d = msg.data;
            setActiveTicker((prev) => {
              const base: TickerInfo =
                prev && prev.symbol === symbol && prev.category === category
                  ? prev
                  : {
                      symbol,
                      category,
                      baseCoin: symbol.split('-')[0] || symbol.replace(/(USDT|USDC|USD|BTC|EUR)$/, ''),
                      quoteCoin: symbol.endsWith('USDC')
                        ? 'USDC'
                        : symbol.endsWith('USD')
                          ? 'USD'
                          : symbol.endsWith('EUR')
                            ? 'EUR'
                            : 'USDT',
                      marketClass: 'crypto',
                      productType:
                        category === 'spot'
                          ? 'spot'
                          : category === 'option'
                            ? 'options'
                            : 'perpetual',
                      symbolType: '',
                      contractType: '',
                      launchTime: 0,
                      deliveryTime: 0,
                      isPreListing: false,
                      isMeme: false,
                      lastPrice: 0,
                      prevPrice24h: 0,
                      price24hPcnt: 0,
                      highPrice24h: 0,
                      lowPrice24h: 0,
                      turnover24h: 0,
                      volume24h: 0,
                      fundingRate: 0,
                      nextFundingTime: 0,
                      openInterest: 0,
                      openInterestValue: 0,
                      markPrice: 0,
                      indexPrice: 0,
                      bid1Price: 0,
                      ask1Price: 0,
                    };

              const parsedLast =
                d.lastPrice !== undefined && d.lastPrice !== '' ? Number(d.lastPrice) : NaN;
              const safeLastPrice =
                Number.isFinite(parsedLast) && parsedLast > 0 ? parsedLast : base.lastPrice;

              const updated: TickerInfo = {
                ...base,
                lastPrice: safeLastPrice,
                prevPrice24h: d.prevPrice24h !== undefined ? Number(d.prevPrice24h) : base.prevPrice24h,
                price24hPcnt:
                  d.price24hPcnt !== undefined
                    ? Number(d.price24hPcnt) * 100
                    : d.change24h !== undefined
                      ? Number(d.change24h) * 100
                      : base.price24hPcnt,
                highPrice24h: d.highPrice24h !== undefined ? Number(d.highPrice24h) : base.highPrice24h,
                lowPrice24h: d.lowPrice24h !== undefined ? Number(d.lowPrice24h) : base.lowPrice24h,
                turnover24h: d.turnover24h !== undefined ? Number(d.turnover24h) : base.turnover24h,
                volume24h: d.volume24h !== undefined ? Number(d.volume24h) : base.volume24h,
                fundingRate:
                  category === 'spot'
                    ? 0
                    : d.fundingRate !== undefined
                      ? Number(d.fundingRate) * 100
                      : base.fundingRate,
                nextFundingTime:
                  d.nextFundingTime !== undefined ? Number(d.nextFundingTime) : base.nextFundingTime,
                openInterest:
                  category === 'spot'
                    ? 0
                    : d.openInterest !== undefined
                      ? Number(d.openInterest)
                      : base.openInterest,
                openInterestValue:
                  category === 'spot'
                    ? 0
                    : d.openInterestValue !== undefined
                      ? Number(d.openInterestValue)
                      : base.openInterestValue,
                markPrice: d.markPrice !== undefined ? Number(d.markPrice) : base.markPrice,
                indexPrice: d.indexPrice !== undefined ? Number(d.indexPrice) : base.indexPrice,
                bid1Price: d.bid1Price !== undefined ? Number(d.bid1Price) : base.bid1Price,
                ask1Price: d.ask1Price !== undefined ? Number(d.ask1Price) : base.ask1Price,
              };
              return updated;
            });

            if (d.lastPrice !== undefined || d.price24hPcnt !== undefined || d.change24h !== undefined) {
              const rawPatchPrice =
                d.lastPrice !== undefined && d.lastPrice !== '' ? Number(d.lastPrice) : NaN;
              const patchPrice =
                Number.isFinite(rawPatchPrice) && rawPatchPrice > 0 ? rawPatchPrice : undefined;
              const patchPct =
                d.price24hPcnt !== undefined
                  ? Number(d.price24hPcnt) * 100
                  : d.change24h !== undefined
                    ? Number(d.change24h) * 100
                    : undefined;
              const patchTurn = d.turnover24h !== undefined ? Number(d.turnover24h) : undefined;
              if (category === 'option') {
                setOptionTickers((prevList) =>
                  prevList.map((item) =>
                    item.symbol === symbol
                      ? {
                          ...item,
                          lastPrice: patchPrice ?? item.lastPrice,
                          price24hPcnt: patchPct ?? item.price24hPcnt,
                          turnover24h: patchTurn ?? item.turnover24h,
                        }
                      : item
                  )
                );
              } else {
                setTickers((prevList) =>
                  prevList.map((item) =>
                    item.symbol === symbol && item.category === category
                      ? {
                          ...item,
                          lastPrice: patchPrice ?? item.lastPrice,
                          price24hPcnt: patchPct ?? item.price24hPcnt,
                          turnover24h: patchTurn ?? item.turnover24h,
                        }
                      : item
                  )
                );
              }
            }
          }

          // 3. Live Orderbook Stream (snapshot + delta)
          else if (topic.startsWith('orderbook.')) {
            const d = msg.data;
            if (msg.type === 'snapshot') {
              bidsMapRef.current.clear();
              asksMapRef.current.clear();
            }
            if (Array.isArray(d.b)) {
              for (const [pStr, sStr] of d.b) {
                const p = Number(pStr);
                const s = Number(sStr);
                if (s === 0) bidsMapRef.current.delete(p);
                else bidsMapRef.current.set(p, s);
              }
            }
            if (Array.isArray(d.a)) {
              for (const [pStr, sStr] of d.a) {
                const p = Number(pStr);
                const s = Number(sStr);
                if (s === 0) asksMapRef.current.delete(p);
                else asksMapRef.current.set(p, s);
              }
            }
            setOrderbook(buildOrderbookState(bidsMapRef.current, asksMapRef.current));
          }

          // 4. Live Public Trades Stream
          else if (topic.startsWith('publicTrade.')) {
            const incomingList = Array.isArray(msg.data) ? msg.data : [msg.data];
            const mapped: PublicTrade[] = incomingList.map((t: any) => ({
              id: String(t.i || `${t.T}-${t.p}-${Math.random()}`),
              time: Number(t.T) || Date.now(),
              price: Number(t.p) || 0,
              size: Number(t.v) || 0,
              side: t.S === 'Buy' ? 'Buy' : 'Sell',
              isBlockTrade: Boolean(t.BT),
            }));

            setTrades((prev) => [...mapped.reverse(), ...prev].slice(0, 120));
          }
        } catch {
          // Ignore malformed WS frames
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        wsHostIndexRef.current += 1;
        startRestPolling();
      };

      ws.onclose = () => {
        if (pingTimer) clearInterval(pingTimer);
        if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
        if (disposed) return;

        startRestPolling();
        reconnectTimer = setTimeout(() => {
          if (!disposed) {
            wsHostIndexRef.current += 1;
            connectWs();
          }
        }, 6000);
      };
    };

    connectWs();

    return () => {
      disposed = true;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (connectTimeoutTimer) clearTimeout(connectTimeoutTimer);
      stopRestPolling();
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // noop
        }
        wsRef.current = null;
      }
    };
  }, [symbol, category, interval]);

  // Real-time indicators computed from live candles
  const indicators: IndicatorSnapshot = useMemo(
    () => computeIndicatorSnapshot(candles),
    [candles]
  );

  // Real-time taker flow buy/sell ratio from live public trades
  const takerFlow = useMemo(() => {
    if (trades.length === 0) {
      return { buyPct: 50, sellPct: 50, buyVolUsdt: 0, sellVolUsdt: 0 };
    }
    let buyVolUsdt = 0;
    let sellVolUsdt = 0;
    for (const t of trades) {
      const notional = t.price * t.size;
      if (t.side === 'Buy') buyVolUsdt += notional;
      else sellVolUsdt += notional;
    }
    const total = buyVolUsdt + sellVolUsdt;
    const buyPct = total > 0 ? (buyVolUsdt / total) * 100 : 50;
    return {
      buyPct,
      sellPct: 100 - buyPct,
      buyVolUsdt,
      sellVolUsdt,
    };
  }, [trades]);

  const currentPrice = useMemo(() => {
    if (
      activeTicker &&
      activeTicker.symbol === symbol &&
      activeTicker.category === category &&
      activeTicker.lastPrice > 0
    ) {
      return activeTicker.lastPrice;
    }
    const list = category === 'option' ? optionTickers : tickers;
    const matched = list.find((t) => t.symbol === symbol && t.category === category);
    if (matched && matched.lastPrice > 0) {
      return matched.lastPrice;
    }
    if (candlesOwnerRef.current === `${category}:${symbol}` && candles.length > 0) {
      const lastClose = candles[candles.length - 1].close;
      if (lastClose > 0) return lastClose;
    }
    return 0;
  }, [activeTicker, symbol, category, tickers, optionTickers, candles]);

  // Real-time WebSocket multiplexer for visible rows in Market Browser / Screener
  const visibleSourcesRef = useRef<{
    drawer: { symbol: string; category: BybitCategory }[];
    screener: { symbol: string; category: BybitCategory }[];
  }>({ drawer: [], screener: [] });
  const [visibleTargets, setVisibleTargets] = useState<{ symbol: string; category: BybitCategory }[]>([]);
  const visibleKey = useMemo(
    () =>
      visibleTargets
        .slice(0, 40)
        .map((x) => `${x.category}:${x.symbol}`)
        .join(','),
    [visibleTargets]
  );

  const syncVisibleTickers = useCallback(
    (
      rows: { symbol: string; category: BybitCategory }[],
      source: 'drawer' | 'screener' = 'screener'
    ) => {
      visibleSourcesRef.current[source] = rows.slice(0, 40);
      const merged: { symbol: string; category: BybitCategory }[] = [];
      const seen = new Set<string>();
      for (const item of [
        ...visibleSourcesRef.current.drawer,
        ...visibleSourcesRef.current.screener,
      ]) {
        const key = `${item.category}:${item.symbol}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
        if (merged.length >= 40) break;
      }

      merged.sort((a, b) =>
        `${a.category}:${a.symbol}`.localeCompare(`${b.category}:${b.symbol}`)
      );

      setVisibleTargets((prev) => {
        if (
          prev.length === merged.length &&
          prev.every((p, i) => p.symbol === merged[i].symbol && p.category === merged[i].category)
        ) {
          return prev;
        }
        return merged;
      });
    },
    []
  );

  useEffect(() => {
    if (!visibleKey) return;
    let disposed = false;

    const byCat = new Map<BybitCategory, string[]>();
    for (const row of visibleTargets.slice(0, 40)) {
      if (row.category === 'option') continue;
      const arr = byCat.get(row.category) || [];
      if (!arr.includes(row.symbol)) arr.push(row.symbol);
      byCat.set(row.category, arr);
    }

    const patchQueue = new Map<string, { lastPrice?: number; price24hPcnt?: number; turnover24h?: number }>();
    const flushTimer = setInterval(() => {
      if (disposed || patchQueue.size === 0) return;
      const snapshot = new Map(patchQueue);
      patchQueue.clear();
      setTickers((prevList) => {
        let touched = false;
        const nextList = prevList.map((item) => {
          const patch = snapshot.get(`${item.category}:${item.symbol}`);
          if (!patch) return item;
          touched = true;
          return {
            ...item,
            lastPrice: patch.lastPrice ?? item.lastPrice,
            price24hPcnt: patch.price24hPcnt ?? item.price24hPcnt,
            turnover24h: patch.turnover24h ?? item.turnover24h,
          };
        });
        return touched ? nextList : prevList;
      });
    }, 200);

    const sockets: WebSocket[] = [];
    const pingTimers: ReturnType<typeof setInterval>[] = [];

    for (const [cat, syms] of byCat.entries()) {
      if (syms.length === 0) continue;
      try {
        const ws = new WebSocket(`wss://stream.bybit.com/v5/public/${cat}`);
        sockets.push(ws);

        ws.onopen = () => {
          if (disposed) {
            ws.close();
            return;
          }
          for (let i = 0; i < syms.length; i += 10) {
            const chunk = syms.slice(i, i + 10).map((s) => `tickers.${s}`);
            ws.send(JSON.stringify({ op: 'subscribe', args: chunk }));
          }
          const pt = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ op: 'ping' }));
            }
          }, 20000);
          pingTimers.push(pt);
        };

        ws.onmessage = (ev) => {
          if (disposed) return;
          try {
            const msg = JSON.parse(ev.data);
            if (!msg.topic || !msg.topic.startsWith('tickers.') || !msg.data) return;
            const sym = msg.topic.slice(8);
            const d = msg.data;
            const key = `${cat}:${sym}`;
            const prevPatch = patchQueue.get(key) || {};
            if (d.lastPrice !== undefined && d.lastPrice !== '') {
              const lp = Number(d.lastPrice);
              if (Number.isFinite(lp) && lp > 0) prevPatch.lastPrice = lp;
            }
            if (d.price24hPcnt !== undefined) prevPatch.price24hPcnt = Number(d.price24hPcnt) * 100;
            if (d.turnover24h !== undefined) prevPatch.turnover24h = Number(d.turnover24h);
            patchQueue.set(key, prevPatch);
          } catch {
            // ignore
          }
        };
      } catch {
        // fallback REST polling already covers tickers
      }
    }

    return () => {
      disposed = true;
      clearInterval(flushTimer);
      for (const pt of pingTimers) clearInterval(pt);
      for (const ws of sockets) {
        try {
          ws.close();
        } catch {
          // noop
        }
      }
    };
  }, [visibleKey]);

  return {
    tickers,
    optionTickers,
    tickerCounts,
    activeTicker,
    currentPrice,
    candles,
    orderbook,
    trades,
    instrument,
    feeSchedule,
    mtfSummaries,
    indicators,
    takerFlow,
    wsStatus,
    loadingInitial,
    marketError,
    lastUpdateTs,
    reloadMarket: loadInitialMarketData,
    syncVisibleTickers,
  };
}
