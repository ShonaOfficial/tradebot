import type {
  BybitCategory,
  BybitFeeSchedule,
  BybitInterval,
  Candle,
  InstrumentSpec,
  MtfTimeframeSummary,
  PublicTrade,
  TickerInfo,
} from '../types/trading';
import { buildDefaultFeeSchedule } from './bybitFees';
import {
  mapOptionTickerItem,
  mapTickerItem,
  type CachedInstMeta,
} from './bybitTaxonomy';
import { computeIndicatorSnapshot } from './indicators';

const BYBIT_PUBLIC_HOSTS = [
  'https://api.bybit.com',
  'https://api.bytick.com',
  'https://api.bybitglobal.com',
];

// Tracks whether /api/bybit/* proxy exists (Node server.ts) vs pure static deploy (Cloudflare Workers, GitHub Pages, etc.)
let backendApiState: 'unknown' | 'available' | 'unavailable' = 'unknown';

async function tryBackendJson<T>(url: string): Promise<T | null> {
  if (backendApiState === 'unavailable') return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      // Static host SPA fallback often returns index.html with HTTP 200 or 404
      backendApiState = 'unavailable';
      return null;
    }
    const json = await res.json();
    if (!res.ok && res.status === 404) {
      backendApiState = 'unavailable';
      return null;
    }
    if (json && typeof json.ok === 'boolean') {
      backendApiState = 'available';
      return json as T;
    }
    return null;
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function fetchDirectBybitPublic(endpointPath: string): Promise<any> {
  let lastError: Error | null = null;
  for (const host of BYBIT_PUBLIC_HOSTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${host}${endpointPath}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = new Error(`Bybit ${host} HTTP ${res.status}`);
        continue;
      }
      const json = await res.json();
      if (json.retCode !== 0) {
        lastError = new Error(json.retMsg || `Bybit retCode ${json.retCode}`);
        continue;
      }
      return json.result;
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError || new Error('Gagal terhubung langsung ke API publik Bybit');
}

let clientInstMetaCache: Map<string, CachedInstMeta> = new Map();
let clientInstMetaFetchedAt = 0;
let clientInstMetaInFlight: Promise<Map<string, CachedInstMeta>> | null = null;

async function getClientInstrumentMetaMap(): Promise<Map<string, CachedInstMeta>> {
  const now = Date.now();
  if (clientInstMetaCache.size > 0 && now - clientInstMetaFetchedAt < 5 * 60 * 1000) {
    return clientInstMetaCache;
  }
  if (clientInstMetaInFlight) return clientInstMetaInFlight;

  clientInstMetaInFlight = (async () => {
    const nextMap = new Map<string, CachedInstMeta>();
    const jobs: { cat: 'linear' | 'spot' | 'inverse'; status?: string }[] = [
      { cat: 'linear' },
      { cat: 'linear', status: 'PreLaunch' },
      { cat: 'spot' },
      { cat: 'spot', status: 'PreLaunch' },
      { cat: 'inverse' },
    ];

    await Promise.allSettled(
      jobs.map(async ({ cat, status }) => {
        let cursor = '';
        for (let page = 0; page < 3; page++) {
          const statusParam = status ? `&status=${status}` : '';
          const qs = cursor
            ? `/v5/market/instruments-info?category=${cat}&limit=1000${statusParam}&cursor=${encodeURIComponent(cursor)}`
            : `/v5/market/instruments-info?category=${cat}&limit=1000${statusParam}`;
          const res = await fetchDirectBybitPublic(qs);
          const list = Array.isArray(res?.list) ? res.list : [];
          for (const info of list) {
            if (!info.symbol) continue;
            nextMap.set(`${cat}:${info.symbol}`, {
              baseCoin: String(info.baseCoin || ''),
              quoteCoin: String(info.quoteCoin || ''),
              symbolType: String(info.symbolType || ''),
              contractType:
                cat === 'spot' ? 'Spot' : String(info.contractType || 'LinearPerpetual'),
              launchTime: Number(info.launchTime) || 0,
              deliveryTime: Number(info.deliveryTime) || 0,
              isPreListing: Boolean(info.isPreListing) || info.status === 'PreLaunch',
              tags: Array.isArray(info.tags) ? info.tags.map(String) : [],
              fullName: String(info.fullName || ''),
              tickSize: Number(info.priceFilter?.tickSize) || 0,
            });
          }
          if (!res?.nextPageCursor) break;
          cursor = res.nextPageCursor;
        }
      })
    );

    if (nextMap.size > 0) {
      clientInstMetaCache = nextMap;
      clientInstMetaFetchedAt = Date.now();
    }
    clientInstMetaInFlight = null;
    return clientInstMetaCache;
  })();

  return clientInstMetaInFlight;
}

export async function fetchAllBybitTickers(): Promise<{
  ok: boolean;
  tickers?: TickerInfo[];
  counts?: { linear: number; spot: number; inverse: number };
  error?: string;
}> {
  const fromBackend = await tryBackendJson<{
    ok: boolean;
    tickers?: TickerInfo[];
    counts?: { linear: number; spot: number; inverse: number };
  }>('/api/bybit/tickers?category=all');
  if (fromBackend?.ok && Array.isArray(fromBackend.tickers)) {
    return fromBackend;
  }

  try {
    const categories: ('linear' | 'spot' | 'inverse')[] = ['linear', 'spot', 'inverse'];
    const [metaMap, ...settled] = await Promise.all([
      getClientInstrumentMetaMap(),
      ...categories.map(async (cat) => {
        const result = await fetchDirectBybitPublic(`/v5/market/tickers?category=${cat}`);
        const list = Array.isArray(result?.list) ? result.list : [];
        return { cat, list };
      }),
    ]);

    const allTickers: TickerInfo[] = [];
    const counts = { linear: 0, spot: 0, inverse: 0 };
    for (const entry of settled) {
      if (entry && Array.isArray(entry.list)) {
        const mapped = entry.list
          .filter((item: any) => typeof item.symbol === 'string' && item.symbol.length > 0)
          .map((item: any) => mapTickerItem(item, entry.cat, metaMap));
        counts[entry.cat] = mapped.length;
        allTickers.push(...mapped);
      }
    }
    allTickers.sort((a, b) => b.turnover24h - a.turnover24h);
    return { ok: true, tickers: allTickers, counts };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal memuat ticker Bybit',
    };
  }
}

export async function fetchAllBybitOptions(): Promise<{
  ok: boolean;
  options?: TickerInfo[];
}> {
  const fromBackend = await tryBackendJson<{ ok: boolean; options?: TickerInfo[] }>(
    '/api/bybit/options'
  );
  if (fromBackend?.ok && Array.isArray(fromBackend.options)) {
    return fromBackend;
  }

  try {
    const baseCoins = ['BTC', 'ETH', 'SOL'];
    const settled = await Promise.allSettled(
      baseCoins.map(async (base) => {
        const result = await fetchDirectBybitPublic(
          `/v5/market/tickers?category=option&baseCoin=${base}`
        );
        const list = Array.isArray(result?.list) ? result.list : [];
        return list.map((item: any) => mapOptionTickerItem(item, base));
      })
    );
    const options: TickerInfo[] = [];
    for (const s of settled) {
      if (s.status === 'fulfilled') options.push(...s.value);
    }
    options.sort((a, b) => b.turnover24h - a.turnover24h || b.openInterest - a.openInterest);
    return { ok: true, options };
  } catch {
    return { ok: false };
  }
}

export async function fetchBybitKline(
  category: BybitCategory,
  symbol: string,
  interval: BybitInterval | string,
  limit = 250
): Promise<{ ok: boolean; candles?: Candle[]; error?: string }> {
  const fromBackend = await tryBackendJson<{
    ok: boolean;
    candles?: Candle[];
    error?: string;
  }>(
    `/api/bybit/kline?category=${category}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`
  );
  if (fromBackend?.ok && Array.isArray(fromBackend.candles) && fromBackend.candles.length > 0) {
    return fromBackend;
  }

  try {
    let targetCat = category;
    let targetSym = symbol;
    if (category === 'option') {
      const base = symbol.split('-')[0] || 'BTC';
      targetSym = `${base}USDT`;
      targetCat = 'linear';
    }
    const result = await fetchDirectBybitPublic(
      `/v5/market/kline?category=${targetCat}&symbol=${targetSym}&interval=${interval}&limit=${limit}`
    );
    const rawList = Array.isArray(result?.list) ? result.list : [];
    const byTime = new Map<number, Candle>();
    for (const row of rawList) {
      const t = Math.floor(Number(row[0]) / 1000);
      const open = Number(row[1]);
      const high = Number(row[2]);
      const low = Number(row[3]);
      const close = Number(row[4]);
      const volume = Number(row[5]) || 0;
      const turnover = Number(row[6]) || 0;
      if (
        Number.isFinite(t) &&
        t > 0 &&
        Number.isFinite(open) &&
        Number.isFinite(high) &&
        Number.isFinite(low) &&
        Number.isFinite(close) &&
        open > 0 &&
        high > 0 &&
        low > 0 &&
        close > 0
      ) {
        byTime.set(t, { time: t, open, high, low, close, volume, turnover });
      }
    }
    const candles = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
    return { ok: true, candles };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Gagal mengambil candlestick Bybit',
    };
  }
}

export async function fetchBybitOrderbook(
  category: BybitCategory,
  symbol: string,
  limit = 25
): Promise<{
  ok: boolean;
  bids?: { price: number; size: number }[];
  asks?: { price: number; size: number }[];
}> {
  const fromBackend = await tryBackendJson<{
    ok: boolean;
    bids?: { price: number; size: number }[];
    asks?: { price: number; size: number }[];
  }>(`/api/bybit/orderbook?category=${category}&symbol=${encodeURIComponent(symbol)}&limit=${limit}`);
  if (fromBackend) return fromBackend;

  try {
    const result = await fetchDirectBybitPublic(
      `/v5/market/orderbook?category=${category}&symbol=${symbol}&limit=${limit}`
    );
    const rawBids: [string, string][] = Array.isArray(result?.b) ? result.b : [];
    const rawAsks: [string, string][] = Array.isArray(result?.a) ? result.a : [];
    return {
      ok: true,
      bids: rawBids.map(([p, s]) => ({ price: Number(p), size: Number(s) })),
      asks: rawAsks.map(([p, s]) => ({ price: Number(p), size: Number(s) })),
    };
  } catch {
    return { ok: false };
  }
}

export async function fetchBybitTrades(
  category: BybitCategory,
  symbol: string,
  limit = 40
): Promise<{ ok: boolean; trades?: PublicTrade[] }> {
  const fromBackend = await tryBackendJson<{ ok: boolean; trades?: PublicTrade[] }>(
    `/api/bybit/trades?category=${category}&symbol=${encodeURIComponent(symbol)}&limit=${limit}`
  );
  if (fromBackend) return fromBackend;

  try {
    const result = await fetchDirectBybitPublic(
      `/v5/market/recent-trade?category=${category}&symbol=${symbol}&limit=${limit}`
    );
    const rawList = Array.isArray(result?.list) ? result.list : [];
    const trades: PublicTrade[] = rawList.map((t: any) => ({
      id: String(t.execId || `${t.time}-${t.price}-${Math.random()}`),
      time: Number(t.time) || Date.now(),
      price: Number(t.price) || 0,
      size: Number(t.size) || 0,
      side: t.side === 'Buy' ? 'Buy' : 'Sell',
      isBlockTrade: Boolean(t.isBlockTrade),
    }));
    return { ok: true, trades };
  } catch {
    return { ok: false };
  }
}

export async function fetchBybitInstrumentSpec(
  category: BybitCategory,
  symbol: string
): Promise<{ ok: boolean; spec?: InstrumentSpec }> {
  const fromBackend = await tryBackendJson<{ ok: boolean; spec?: InstrumentSpec }>(
    `/api/bybit/instruments?category=${category}&symbol=${encodeURIComponent(symbol)}`
  );
  if (fromBackend) return fromBackend;

  try {
    const result = await fetchDirectBybitPublic(
      `/v5/market/instruments-info?category=${category}&symbol=${symbol}`
    );
    const info = Array.isArray(result?.list) ? result.list[0] : null;
    if (!info) return { ok: false };
    return {
      ok: true,
      spec: {
        symbol: info.symbol,
        category,
        baseCoin: info.baseCoin || symbol.replace(/(USDT|USDC|USD)$/, ''),
        quoteCoin: info.quoteCoin || 'USDT',
        tickSize: Number(info.priceFilter?.tickSize) || 0.01,
        qtyStep: Number(info.lotSizeFilter?.qtyStep || info.lotSizeFilter?.basePrecision) || 0.001,
        minOrderQty: Number(info.lotSizeFilter?.minOrderQty) || 0.001,
        maxLeverage: category === 'spot' || category === 'option'
          ? 1
          : Number(info.leverageFilter?.maxLeverage) || 50,
      },
    };
  } catch {
    return { ok: false };
  }
}

export async function fetchBybitFeeRate(
  category: BybitCategory,
  symbol: string
): Promise<{ ok: boolean; feeRate: BybitFeeSchedule }> {
  const fromBackend = await tryBackendJson<{ ok: boolean; feeRate?: BybitFeeSchedule }>(
    `/api/bybit/fee-rate?category=${category}&symbol=${encodeURIComponent(symbol)}`
  );
  if (fromBackend?.ok && fromBackend.feeRate) {
    return { ok: true, feeRate: fromBackend.feeRate };
  }

  const base = buildDefaultFeeSchedule(category, symbol);
  try {
    const [instRes, tickerRes] = await Promise.allSettled([
      fetchDirectBybitPublic(`/v5/market/instruments-info?category=${category}&symbol=${symbol}`),
      fetchDirectBybitPublic(`/v5/market/tickers?category=${category}&symbol=${symbol}`),
    ]);

    let deliveryFeeRate = 0;
    let fundingIntervalMin = 0;
    let fundingRatePct = 0;

    if (instRes.status === 'fulfilled') {
      const info = Array.isArray(instRes.value?.list) ? instRes.value.list[0] : null;
      if (info) {
        deliveryFeeRate = Number(info.deliveryFeeRate) || 0;
        fundingIntervalMin = Number(info.fundingInterval) || 0;
      }
    }
    if (tickerRes.status === 'fulfilled') {
      const t = Array.isArray(tickerRes.value?.list) ? tickerRes.value.list[0] : null;
      if (t && category !== 'spot') {
        fundingRatePct = (Number(t.fundingRate) || 0) * 100;
      }
    }

    return {
      ok: true,
      feeRate: {
        ...base,
        deliveryFeeRate,
        fundingIntervalMin,
        fundingRatePct,
        source: 'bybit_vip0_server',
        fetchedAt: Date.now(),
      },
    };
  } catch {
    return { ok: true, feeRate: base };
  }
}

export async function fetchBybitMtfSummaries(
  category: BybitCategory,
  symbol: string
): Promise<{ ok: boolean; timeframes?: MtfTimeframeSummary[] }> {
  const fromBackend = await tryBackendJson<{ ok: boolean; timeframes?: MtfTimeframeSummary[] }>(
    `/api/bybit/mtf?category=${category}&symbol=${encodeURIComponent(symbol)}`
  );
  if (fromBackend) return fromBackend;

  try {
    const tfs: { interval: BybitInterval; label: string }[] = [
      { interval: '1', label: '1m' },
      { interval: '5', label: '5m' },
      { interval: '15', label: '15m' },
      { interval: '60', label: '1j' },
      { interval: '240', label: '4j' },
      { interval: 'D', label: '1D' },
    ];
    let targetCat = category;
    let targetSym = symbol;
    if (category === 'option') {
      const base = symbol.split('-')[0] || 'BTC';
      targetSym = `${base}USDT`;
      targetCat = 'linear';
    }

    const settled = await Promise.allSettled(
      tfs.map(async (tf) => {
        const res = await fetchDirectBybitPublic(
          `/v5/market/kline?category=${targetCat}&symbol=${targetSym}&interval=${tf.interval}&limit=120`
        );
        const rawList = Array.isArray(res?.list) ? res.list : [];
        const candles: Candle[] = rawList
          .map((row: string[]) => ({
            time: Math.floor(Number(row[0]) / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
            turnover: Number(row[6]),
          }))
          .filter((c: Candle) => c.time > 0 && c.close > 0)
          .reverse();
        const snap = computeIndicatorSnapshot(candles);
        const lastClose = candles.length > 0 ? candles[candles.length - 1].close : 0;
        let trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' = 'SIDEWAYS';
        if (snap.emaAlignment === 'BULLISH_STACK') trend = 'BULLISH';
        else if (snap.emaAlignment === 'BEARISH_STACK') trend = 'BEARISH';
        else if (snap.ema20 !== null && snap.ema50 !== null) {
          if (lastClose > snap.ema20 && snap.ema20 > snap.ema50) trend = 'BULLISH';
          else if (lastClose < snap.ema20 && snap.ema20 < snap.ema50) trend = 'BEARISH';
        }
        return {
          interval: tf.interval,
          label: tf.label,
          trend,
          rsi14: snap.rsi14,
          macdHistogram: snap.macdHistogram,
          ema20: snap.ema20,
          ema50: snap.ema50,
          ema200: snap.ema200,
          emaAlignment: snap.emaAlignment,
          volumeRatio: snap.volumeRatio ?? null,
          volumeVerdict: snap.volumeVerdict ?? 'NORMAL',
          obvTrend: snap.obvTrend ?? 'NEUTRAL',
          nearestSupport: snap.nearestSupport,
          nearestResistance: snap.nearestResistance,
          lastClose,
        } satisfies MtfTimeframeSummary;
      })
    );
    const timeframes: MtfTimeframeSummary[] = [];
    for (const r of settled) {
      if (r.status === 'fulfilled') {
        timeframes.push(r.value);
      }
    }
    return { ok: timeframes.length > 0, timeframes };
  } catch {
    return { ok: false };
  }
}

export function isBackendProxyAvailable(): boolean {
  return backendApiState !== 'unavailable';
}
