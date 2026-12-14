import { computeIndicatorSnapshot } from '../src/utils/indicators.ts';
import type {
  BybitCategory,
  Candle,
  QuantAnalystReport,
  QuantAnalystSource,
  QuantAnalystTimeframeLevel,
  QuantBotRecommendationType,
  QuantMarketCondition,
} from '../src/types/trading.ts';

const BINANCE_SPOT_HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const BINANCE_FUTURES_HOSTS = ['https://fapi.binance.com'];
const BYBIT_HOSTS = [
  'https://api.bybit.com',
  'https://api.bytick.com',
  'https://api.bybitglobal.com',
];

const COINGECKO_ID_MAP: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
  BNB: 'binancecoin',
  XRP: 'ripple',
  DOGE: 'dogecoin',
  ADA: 'cardano',
  AVAX: 'avalanche-2',
  LINK: 'chainlink',
  DOT: 'polkadot',
  TRX: 'tron',
  TON: 'the-open-network',
  SUI: 'sui',
  ARB: 'arbitrum',
  OP: 'optimism',
  NEAR: 'near',
  APT: 'aptos',
  PEPE: 'pepe',
  SHIB: 'shiba-inu',
  WIF: 'dogwifcoin',
  LTC: 'litecoin',
  BCH: 'bitcoin-cash',
  UNI: 'uniswap',
  AAVE: 'aave',
  ATOM: 'cosmos',
  POL: 'polygon-ecosystem-token',
  MATIC: 'polygon-ecosystem-token',
  HYPE: 'hyperliquid',
};

const COIN_NAME_MAP: Record<string, string> = {
  BTC: 'Bitcoin',
  ETH: 'Ethereum',
  SOL: 'Solana',
  BNB: 'BNB',
  XRP: 'XRP Ripple',
  DOGE: 'Dogecoin',
  ADA: 'Cardano',
  AVAX: 'Avalanche',
  LINK: 'Chainlink',
  SUI: 'Sui',
  TON: 'Toncoin',
  ARB: 'Arbitrum',
  OP: 'Optimism',
  NEAR: 'NEAR Protocol',
  PEPE: 'Pepe',
  SHIB: 'Shiba Inu',
  LTC: 'Litecoin',
  AAVE: 'Aave',
  UNI: 'Uniswap',
  HYPE: 'Hyperliquid',
};

export interface LiveQuoteResult {
  ok: boolean;
  symbol: string;
  baseCoin: string;
  price: number;
  change24hPct: number | null;
  volume24hUsd: number | null;
  high24h: number | null;
  low24h: number | null;
  source: string;
}

interface MarketBundle {
  quote: LiveQuoteResult;
  candles15m: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
  candles1d: Candle[];
}

interface ParsedRssItem {
  title: string;
  url: string;
  domain: string;
  sourceName: string;
  publishedMs: number;
  publishedLabel: string;
  bucket: 'MACRO' | 'COIN';
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 5500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'TradeBOT-QuantEngine/1.0',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

async function fetchTextWithTimeout(url: string, timeoutMs = 5500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/rss+xml, application/xml, text/xml, */*',
        'User-Agent': 'Mozilla/5.0 (compatible; TradeBOT/1.0)',
      },
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    clearTimeout(timer);
    return null;
  }
}

export function normalizeSymbolInput(raw: unknown): { symbol: string; baseCoin: string } {
  const cleaned = String(raw || 'BTCUSDT')
    .toUpperCase()
    .replace(/[^A-Z0-9/-]/g, '')
    .replace('/', '')
    .trim();
  const symbol =
    cleaned.length >= 2 &&
    !cleaned.endsWith('USDT') &&
    !cleaned.endsWith('USDC') &&
    !cleaned.endsWith('USD')
      ? `${cleaned}USDT`
      : cleaned.length >= 3
        ? cleaned.slice(0, 24)
        : 'BTCUSDT';
  const baseCoin = symbol.replace(/PERP$/i, '').replace(/(USDT|USDC|USD)$/i, '') || 'BTC';
  return { symbol, baseCoin };
}

function parseBinanceKlines(raw: unknown): Candle[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((row: any) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .filter((c) => Number.isFinite(c.close) && c.close > 0);
}

function parseBybitKlines(raw: any): Candle[] {
  const list = Array.isArray(raw?.result?.list) ? raw.result.list : [];
  return list
    .map((row: string[]) => ({
      time: Math.floor(Number(row[0]) / 1000),
      open: Number(row[1]),
      high: Number(row[2]),
      low: Number(row[3]),
      close: Number(row[4]),
      volume: Number(row[5]),
    }))
    .filter((c: Candle) => Number.isFinite(c.close) && c.close > 0)
    .reverse();
}

// 1. Live Quote fetcher (Binance -> Bybit -> CoinGecko) — 100% Free, Zero API Key
export async function fetchLivePublicQuote(
  rawSymbol: string,
  category: BybitCategory = 'linear'
): Promise<LiveQuoteResult> {
  const { symbol, baseCoin } = normalizeSymbolInput(rawSymbol);

  // Try Binance Futures / Spot first
  const binanceHosts =
    category === 'spot'
      ? BINANCE_SPOT_HOSTS
      : [...BINANCE_FUTURES_HOSTS, ...BINANCE_SPOT_HOSTS];

  for (const host of binanceHosts) {
    const isFapi = host.includes('fapi.binance.com');
    const path = isFapi
      ? `/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(symbol)}`
      : `/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`;
    const data = await fetchJsonWithTimeout(`${host}${path}`, 4000);
    const price = Number(data?.lastPrice);
    if (Number.isFinite(price) && price > 0) {
      return {
        ok: true,
        symbol,
        baseCoin,
        price,
        change24hPct: Number.isFinite(Number(data.priceChangePercent))
          ? Number(data.priceChangePercent)
          : null,
        volume24hUsd: Number.isFinite(Number(data.quoteVolume))
          ? Number(data.quoteVolume)
          : null,
        high24h: Number.isFinite(Number(data.highPrice)) ? Number(data.highPrice) : null,
        low24h: Number.isFinite(Number(data.lowPrice)) ? Number(data.lowPrice) : null,
        source: isFapi ? 'Binance Futures Public' : 'Binance Public',
      };
    }
  }

  // Fallback 1: Bybit Public API
  const bybitCat = category === 'spot' ? 'spot' : 'linear';
  for (const host of BYBIT_HOSTS) {
    const data = await fetchJsonWithTimeout(
      `${host}/v5/market/tickers?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}`,
      4200
    );
    const item = Array.isArray(data?.result?.list) ? data.result.list[0] : null;
    const price = Number(item?.lastPrice);
    if (Number.isFinite(price) && price > 0) {
      return {
        ok: true,
        symbol,
        baseCoin,
        price,
        change24hPct:
          item?.price24hPcnt != null ? Number(item.price24hPcnt) * 100 : null,
        volume24hUsd:
          item?.turnover24h != null ? Number(item.turnover24h) : null,
        high24h: item?.highPrice24h != null ? Number(item.highPrice24h) : null,
        low24h: item?.lowPrice24h != null ? Number(item.lowPrice24h) : null,
        source: 'Bybit Public',
      };
    }
  }

  // Fallback 2: CoinGecko Public API
  const cgId = COINGECKO_ID_MAP[baseCoin];
  if (cgId) {
    const cg = await fetchJsonWithTimeout(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(cgId)}&vs_currencies=usd&include_24hr_change=true&include_24hr_vol=true`,
      4500
    );
    const entry = cg?.[cgId];
    const price = Number(entry?.usd);
    if (Number.isFinite(price) && price > 0) {
      return {
        ok: true,
        symbol,
        baseCoin,
        price,
        change24hPct:
          entry?.usd_24h_change != null ? Number(entry.usd_24h_change) : null,
        volume24hUsd:
          entry?.usd_24h_vol != null ? Number(entry.usd_24h_vol) : null,
        high24h: null,
        low24h: null,
        source: 'CoinGecko Public',
      };
    }
  }

  return {
    ok: false,
    symbol,
    baseCoin,
    price: 0,
    change24hPct: null,
    volume24hUsd: null,
    high24h: null,
    low24h: null,
    source: 'Tidak ditemukan',
  };
}

// Fetch live quote + 15m, 1H, 4H, 1D candles (Binance -> Bybit -> CoinGecko)
async function fetchMultiTimeframeMarketData(
  rawSymbol: string,
  category: BybitCategory,
  clientPriceFallback = 0
): Promise<MarketBundle> {
  const { symbol, baseCoin } = normalizeSymbolInput(rawSymbol);

  // Try Binance first (spot or futures endpoints)
  const binanceHosts =
    category === 'spot'
      ? BINANCE_SPOT_HOSTS
      : [...BINANCE_FUTURES_HOSTS, ...BINANCE_SPOT_HOSTS];

  for (const host of binanceHosts) {
    const isFapi = host.includes('fapi.binance.com');
    const tickerUrl = isFapi
      ? `${host}/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(symbol)}`
      : `${host}/api/v3/ticker/24hr?symbol=${encodeURIComponent(symbol)}`;
    const klinePrefix = isFapi ? `${host}/fapi/v1/klines` : `${host}/api/v3/klines`;

    const [tRes, k15Res, k1hRes, k4hRes, k1dRes] = await Promise.all([
      fetchJsonWithTimeout(tickerUrl, 4500),
      fetchJsonWithTimeout(`${klinePrefix}?symbol=${encodeURIComponent(symbol)}&interval=15m&limit=100`, 4500),
      fetchJsonWithTimeout(`${klinePrefix}?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=100`, 4500),
      fetchJsonWithTimeout(`${klinePrefix}?symbol=${encodeURIComponent(symbol)}&interval=4h&limit=100`, 4500),
      fetchJsonWithTimeout(`${klinePrefix}?symbol=${encodeURIComponent(symbol)}&interval=1d&limit=80`, 4500),
    ]);

    const c15 = parseBinanceKlines(k15Res);
    const c1h = parseBinanceKlines(k1hRes);
    const c4h = parseBinanceKlines(k4hRes);
    const c1d = parseBinanceKlines(k1dRes);
    const tickerPrice = Number(tRes?.lastPrice) || c15[c15.length - 1]?.close || c1h[c1h.length - 1]?.close || 0;

    if (tickerPrice > 0 && (c1h.length >= 25 || c4h.length >= 25)) {
      return {
        quote: {
          ok: true,
          symbol,
          baseCoin,
          price: tickerPrice,
          change24hPct: Number.isFinite(Number(tRes?.priceChangePercent))
            ? Number(tRes.priceChangePercent)
            : null,
          volume24hUsd: Number.isFinite(Number(tRes?.quoteVolume))
            ? Number(tRes.quoteVolume)
            : null,
          high24h: Number.isFinite(Number(tRes?.highPrice)) ? Number(tRes.highPrice) : null,
          low24h: Number.isFinite(Number(tRes?.lowPrice)) ? Number(tRes.lowPrice) : null,
          source: isFapi ? 'Binance Futures Public API' : 'Binance Public API',
        },
        candles15m: c15,
        candles1h: c1h,
        candles4h: c4h,
        candles1d: c1d,
      };
    }
  }

  // Fallback 1: Bybit Public API
  const bybitCat = category === 'spot' ? 'spot' : 'linear';
  for (const host of BYBIT_HOSTS) {
    const [tRes, k15Res, k1hRes, k4hRes, k1dRes] = await Promise.all([
      fetchJsonWithTimeout(`${host}/v5/market/tickers?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}`, 4800),
      fetchJsonWithTimeout(`${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=15&limit=100`, 4800),
      fetchJsonWithTimeout(`${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=60&limit=100`, 4800),
      fetchJsonWithTimeout(`${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=240&limit=100`, 4800),
      fetchJsonWithTimeout(`${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=D&limit=80`, 4800),
    ]);

    const c15 = parseBybitKlines(k15Res);
    const c1h = parseBybitKlines(k1hRes);
    const c4h = parseBybitKlines(k4hRes);
    const c1d = parseBybitKlines(k1dRes);
    const item = Array.isArray(tRes?.result?.list) ? tRes.result.list[0] : null;
    const price = Number(item?.lastPrice) || c15[c15.length - 1]?.close || c1h[c1h.length - 1]?.close || 0;

    if (price > 0 && (c1h.length >= 25 || c4h.length >= 25)) {
      return {
        quote: {
          ok: true,
          symbol,
          baseCoin,
          price,
          change24hPct: item?.price24hPcnt != null ? Number(item.price24hPcnt) * 100 : null,
          volume24hUsd: item?.turnover24h != null ? Number(item.turnover24h) : null,
          high24h: item?.highPrice24h != null ? Number(item.highPrice24h) : null,
          low24h: item?.lowPrice24h != null ? Number(item.lowPrice24h) : null,
          source: 'Bybit Public API',
        },
        candles15m: c15,
        candles1h: c1h,
        candles4h: c4h,
        candles1d: c1d,
      };
    }
  }

  // Fallback 2: CoinGecko Public OHLC
  const cgId = COINGECKO_ID_MAP[baseCoin];
  if (cgId) {
    const [quote, ohlc14] = await Promise.all([
      fetchLivePublicQuote(symbol, category),
      fetchJsonWithTimeout(
        `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(cgId)}/ohlc?vs_currency=usd&days=14`,
        5000
      ),
    ]);
    const c4h: Candle[] = Array.isArray(ohlc14)
      ? ohlc14
          .map((row: number[]) => ({
            time: Math.floor(Number(row[0]) / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: 1,
          }))
          .filter((c) => c.close > 0)
      : [];
    const lastPx = quote.price > 0 ? quote.price : c4h[c4h.length - 1]?.close || clientPriceFallback;
    if (lastPx > 0) {
      return {
        quote: { ...quote, ok: true, price: lastPx, source: 'CoinGecko Public API' },
        candles15m: c4h,
        candles1h: c4h,
        candles4h: c4h,
        candles1d: c4h,
      };
    }
  }

  return {
    quote: {
      ok: clientPriceFallback > 0,
      symbol,
      baseCoin,
      price: clientPriceFallback,
      change24hPct: null,
      volume24hUsd: null,
      high24h: null,
      low24h: null,
      source: clientPriceFallback > 0 ? 'Harga Terminal Lokal' : 'Data Pasar Tidak Tersedia',
    },
    candles15m: [],
    candles1h: [],
    candles4h: [],
    candles1d: [],
  };
}

// =========================================================================
// 2. Local Technical Indicator & Swing S/R Analysis Engine (Zero AI Needed)
// =========================================================================
interface TimeframeQuantAnalysis {
  timeframe: '15m' | '1H' | '4H' | '1D';
  lastClose: number;
  ema20: number | null;
  ema50: number | null;
  rsi14: number | null;
  atr14: number | null;
  atrPct: number | null;
  trend: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  support: number | null;
  resistance: number | null;
  breakoutUp: boolean;
  breakoutDown: boolean;
  note: string;
}

function detectSwingSupportResistance(candles: Candle[], currentPrice: number): {
  support: number | null;
  resistance: number | null;
  swingHighs: number[];
  swingLows: number[];
} {
  if (candles.length < 10) {
    return { support: null, resistance: null, swingHighs: [], swingLows: [] };
  }
  const window = candles.slice(-60);
  const swingHighs: number[] = [];
  const swingLows: number[] = [];

  for (let i = 2; i < window.length - 2; i++) {
    const h = window[i].high;
    const l = window[i].low;
    if (
      h >= window[i - 1].high &&
      h >= window[i - 2].high &&
      h >= window[i + 1].high &&
      h >= window[i + 2].high
    ) {
      swingHighs.push(h);
    }
    if (
      l <= window[i - 1].low &&
      l <= window[i - 2].low &&
      l <= window[i + 1].low &&
      l <= window[i + 2].low
    ) {
      swingLows.push(l);
    }
  }

  const below = swingLows.filter((p) => p < currentPrice * 0.999);
  const above = swingHighs.filter((p) => p > currentPrice * 1.001);

  const recentSlice = window.slice(-28);
  const fallbackSupport = Math.min(...recentSlice.map((c) => c.low));
  const fallbackResistance = Math.max(...recentSlice.map((c) => c.high));

  const support = below.length > 0 ? Math.max(...below) : fallbackSupport;
  const resistance = above.length > 0 ? Math.min(...above) : fallbackResistance;

  return { support, resistance, swingHighs, swingLows };
}

function analyzeTimeframeQuant(
  timeframe: '15m' | '1H' | '4H' | '1D',
  candles: Candle[],
  livePrice: number
): TimeframeQuantAnalysis | null {
  if (candles.length < 15) return null;
  const snap = computeIndicatorSnapshot(candles);
  const lastClose = livePrice > 0 ? livePrice : candles[candles.length - 1].close;
  const ema20 = snap.ema20;
  const ema50 = snap.ema50;
  const rsi14 = snap.rsi14;
  const atr14 = snap.atr14;
  const atrPct = atr14 && lastClose > 0 ? (atr14 / lastClose) * 100 : null;

  let trend: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS' = 'SIDEWAYS';
  if (ema20 && ema50 && lastClose > 0) {
    const emaSpreadPct = Math.abs(ema20 - ema50) / lastClose;
    if (lastClose > ema20 && ema20 > ema50 && emaSpreadPct >= 0.0022) {
      trend = 'UPTREND';
    } else if (lastClose < ema20 && ema20 < ema50 && emaSpreadPct >= 0.0022) {
      trend = 'DOWNTREND';
    } else {
      trend = 'SIDEWAYS';
    }
  }

  const { support, resistance } = detectSwingSupportResistance(candles, lastClose);

  // Detect recent breakout above prior 20-bar high or breakdown below prior 20-bar low
  const prior20 = candles.slice(-22, -2);
  const priorHigh = prior20.length > 0 ? Math.max(...prior20.map((c) => c.high)) : 0;
  const priorLow = prior20.length > 0 ? Math.min(...prior20.map((c) => c.low)) : 0;
  const breakoutUp = priorHigh > 0 && lastClose >= priorHigh * 0.998 && trend === 'UPTREND';
  const breakoutDown = priorLow > 0 && lastClose <= priorLow * 1.002 && trend === 'DOWNTREND';

  const rsiLabel =
    rsi14 == null
      ? 'RSI N/A'
      : rsi14 >= 70
        ? `RSI ${rsi14.toFixed(1)} (Overbought)`
        : rsi14 <= 30
          ? `RSI ${rsi14.toFixed(1)} (Oversold)`
          : `RSI ${rsi14.toFixed(1)} (Netral)`;

  const emaNote =
    trend === 'UPTREND'
      ? 'EMA20 > EMA50 (Bullish)'
      : trend === 'DOWNTREND'
        ? 'EMA20 < EMA50 (Bearish)'
        : 'EMA20 ≈ EMA50 (Konsolidasi)';

  const atrNote = atrPct != null ? `ATR ${atrPct.toFixed(2)}%` : '';
  const note = [emaNote, rsiLabel, atrNote].filter(Boolean).join(' · ');

  return {
    timeframe,
    lastClose,
    ema20,
    ema50,
    rsi14,
    atr14,
    atrPct,
    trend,
    support,
    resistance,
    breakoutUp,
    breakoutDown,
    note,
  };
}

// =========================================================================
// 3. Free Public RSS News Fetcher + XML Parser + Lexicon Sentiment Scorer
// =========================================================================
function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const match = block.match(re);
  return match ? decodeXmlEntities(match[1]) : '';
}

function parseRssXml(
  xml: string,
  fallbackSource: string,
  bucket: 'MACRO' | 'COIN',
  maxAgeHours = 72
): ParsedRssItem[] {
  const items: ParsedRssItem[] = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  const now = Date.now();
  const maxAgeMs = maxAgeHours * 3600 * 1000;

  for (const block of itemMatches) {
    const rawTitle = extractTag(block, 'title');
    const url = extractTag(block, 'link');
    if (!rawTitle || rawTitle.length < 12) continue;

    // Google News appends " - Publisher" to title; split cleanly
    let title = rawTitle;
    let sourceName = extractTag(block, 'source') || fallbackSource;
    const dashIdx = rawTitle.lastIndexOf(' - ');
    if (dashIdx > 20 && rawTitle.length - dashIdx < 45) {
      if (!sourceName || sourceName === fallbackSource) {
        sourceName = rawTitle.slice(dashIdx + 3).trim();
      }
      title = rawTitle.slice(0, dashIdx).trim();
    }

    const pubDateStr = extractTag(block, 'pubDate');
    const parsedTime = pubDateStr ? Date.parse(pubDateStr) : NaN;
    const publishedMs = Number.isFinite(parsedTime) ? parsedTime : now;
    if (Number.isFinite(parsedTime) && now - parsedTime > maxAgeMs) {
      continue;
    }

    let domain = fallbackSource.toLowerCase().replace(/\s+/g, '');
    try {
      if (url) domain = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // keep fallback
    }

    const ageHours = Math.max(0, Math.round((now - publishedMs) / 3600000));
    const publishedLabel =
      ageHours < 1 ? 'Baru saja' : ageHours < 24 ? `${ageHours}j lalu` : `${Math.round(ageHours / 24)}h lalu`;

    items.push({
      title,
      url,
      domain,
      sourceName,
      publishedMs,
      publishedLabel,
      bucket,
    });
    if (items.length >= 12) break;
  }

  return items;
}

const BULLISH_LEXICON: [RegExp, number][] = [
  [/\b(surge|surges|surging|soar|soars|skyrocket|rally|rallies|rallying|breakout|jumps?|climbs?)\b/i, 2],
  [/\b(bullish|all[- ]time high|ath|rebound|rebounds|recovers?|recovery|gains?|uptrend)\b/i, 2],
  [/\b(etf inflows?|inflows?|rate cut|dovish|cpi cools?|cooling inflation|stimulus|liquidity boost)\b/i, 3],
  [/\b(approv(ed|al)|adoption|institutional|whale(s)? buy|accumulat(e|ion)|partnership|upgrade|mainnet|listing)\b/i, 2],
  [/\b(optimis(m|tic)|record high|momentum|outperform|buy signal)\b/i, 1.5],
];

const BEARISH_LEXICON: [RegExp, number][] = [
  [/\b(crash(es|ed)?|plunge(s|d)?|tumble(s|d)?|slump(s|ed)?|dump(s|ed|ing)?|sell[- ]?off|drops?|falls?)\b/i, 2],
  [/\b(bearish|downtrend|breakdown|liquidation(s)?|wiped out|losses|bleed(ing)?|fear)\b/i, 2],
  [/\b(etf outflows?|outflows?|rate hike|hawkish|hot cpi|inflation rises|recession|tariff(s)?|war|geopolitical)\b/i, 3],
  [/\b(hack(ed)?|exploit(ed)?|lawsuit|sec sues|crackdown|ban(ned)?|delist(ed|ing)?|fraud|bankrupt(cy)?|unlock)\b/i, 3],
  [/\b(warning|risk[- ]off|pressure|resistance rejects|pullback|weakness)\b/i, 1.5],
];

const HIGH_IMPACT_EVENT_REGEX =
  /\b(fomc|federal reserve|fed rate|interest rate|cpi|ppi|pce|nfp|payroll|sec|etf|geopolitic|tariff|hack|exploit|token unlock)\b/i;

function scoreHeadlineLexicon(title: string): { score: number; isHighImpactEvent: boolean } {
  let score = 0;
  for (const [re, weight] of BULLISH_LEXICON) {
    if (re.test(title)) score += weight;
  }
  for (const [re, weight] of BEARISH_LEXICON) {
    if (re.test(title)) score -= weight;
  }
  return { score, isHighImpactEvent: HIGH_IMPACT_EVENT_REGEX.test(title) };
}

async function fetchFreeRssNewsAndSentiment(baseCoin: string): Promise<{
  macroNews: string[];
  coinNews: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sentimentScoreNum: number;
  sentimentReason: string;
  hasHighImpactEvent: boolean;
  sources: QuantAnalystSource[];
}> {
  const coinName = COIN_NAME_MAP[baseCoin] || baseCoin;
  const coinQuery =
    coinName.toLowerCase() !== baseCoin.toLowerCase()
      ? `${baseCoin} OR "${coinName}"`
      : baseCoin;

  const macroRssUrl =
    'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+%22Federal+Reserve%22+OR+CPI+OR+ETF+when:3d&hl=en-US&gl=US&ceid=US:en';
  const coinRssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`(${coinQuery}) crypto when:3d`)}&hl=en-US&gl=US&ceid=US:en`;
  const coinTelegraphUrl = 'https://cointelegraph.com/rss';
  const coinDeskUrl = 'https://www.coindesk.com/arc/outboundfeeds/rss/';

  const [macroXml, coinXml, ctXml, cdXml] = await Promise.all([
    fetchTextWithTimeout(macroRssUrl, 5000),
    fetchTextWithTimeout(coinRssUrl, 5000),
    fetchTextWithTimeout(coinTelegraphUrl, 5000),
    fetchTextWithTimeout(coinDeskUrl, 5000),
  ]);

  const rawItems: ParsedRssItem[] = [
    ...(macroXml ? parseRssXml(macroXml, 'Google News', 'MACRO', 72) : []),
    ...(coinXml ? parseRssXml(coinXml, 'Google News', 'COIN', 72) : []),
    ...(ctXml ? parseRssXml(ctXml, 'CoinTelegraph', 'MACRO', 72) : []),
    ...(cdXml ? parseRssXml(cdXml, 'CoinDesk', 'MACRO', 72) : []),
  ];

  // Deduplicate by normalized title prefix
  const seenTitles = new Set<string>();
  const uniqueItems: ParsedRssItem[] = [];
  for (const item of rawItems) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (!key || seenTitles.has(key)) continue;
    seenTitles.add(key);
    uniqueItems.push(item);
  }

  uniqueItems.sort((a, b) => b.publishedMs - a.publishedMs);

  const coinRegex = new RegExp(
    `\\b(${baseCoin}|${coinName.split(' ')[0]})\\b`,
    'i'
  );
  const macroRegex =
    /\b(fed|federal reserve|fomc|cpi|ppi|inflation|etf|sec|regulation|rate|treasury|dollar|dxy|tariff|geopolitic|macro|bitcoin|btc|crypto market)\b/i;

  const matchedCoinItems = uniqueItems.filter(
    (it) => it.bucket === 'COIN' || coinRegex.test(it.title)
  );
  const matchedMacroItems = uniqueItems.filter(
    (it) =>
      (it.bucket === 'MACRO' || macroRegex.test(it.title)) &&
      !matchedCoinItems.slice(0, 3).some((c) => c.title === it.title)
  );

  const topMacro = matchedMacroItems.slice(0, 4);
  const topCoin = matchedCoinItems.slice(0, 3);
  const scoredPool = [...topMacro, ...topCoin];

  let totalScore = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let highImpactHits = 0;

  for (const it of scoredPool) {
    const res = scoreHeadlineLexicon(it.title);
    totalScore += res.score;
    if (res.score > 0) bullishCount += 1;
    else if (res.score < 0) bearishCount += 1;
    if (res.isHighImpactEvent) highImpactHits += 1;
  }

  const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    totalScore >= 2.5 ? 'BULLISH' : totalScore <= -2.5 ? 'BEARISH' : 'NEUTRAL';

  const sentimentReason =
    scoredPool.length > 0
      ? `Analisis lexicon pada ${scoredPool.length} judul berita 72 jam terakhir mencatat ${bullishCount} katalis positif vs ${bearishCount} tekanan negatif (skor bersih ${totalScore >= 0 ? '+' : ''}${totalScore.toFixed(1)})${highImpactHits > 0 ? `, dengan ${highImpactHits} berita makro/event berdampak tinggi.` : '.'}`
      : 'Feed berita RSS publik sedang sepi/terbatas; sentimen disetel Netral dan keputusan diprioritaskan penuh pada struktur teknikal live.';

  const macroNews =
    topMacro.length > 0
      ? topMacro.map((it) => `${it.title} (${it.sourceName} · ${it.publishedLabel})`)
      : [
          'Tidak ada tajuk makro baru yang menonjol di RSS publik dalam 72 jam terakhir — pantau kalender FOMC/CPI serta arus ETF BTC.',
        ];

  const coinNews =
    topCoin.length > 0
      ? topCoin.map((it) => `${it.title} (${it.sourceName} · ${it.publishedLabel})`)
      : [
          `Belum ada berita spesifik besar untuk ${baseCoin} dalam 72 jam terakhir; pergerakan cenderung mengikuti arah tren BTC & likuiditas pasar.`,
        ];

  const sources: QuantAnalystSource[] = [];
  const seenUrl = new Set<string>();
  for (const it of [...topCoin, ...topMacro]) {
    if (!it.url || seenUrl.has(it.url)) continue;
    seenUrl.add(it.url);
    sources.push({
      title: it.title,
      url: it.url,
      domain: it.sourceName || it.domain,
      publishedAt: it.publishedLabel,
    });
    if (sources.length >= 6) break;
  }

  return {
    macroNews,
    coinNews,
    sentiment,
    sentimentScoreNum: Number(totalScore.toFixed(1)),
    sentimentReason,
    hasHighImpactEvent: highImpactHits >= 2,
    sources,
  };
}

function roundAdaptive(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  if (price >= 0.01) return Number(price.toFixed(5));
  return Number(price.toFixed(7));
}

// =========================================================================
// 4. Master Quantitative Analyst Report Generator (100% Free, Zero API Key)
// =========================================================================
export async function generateLocalQuantAnalystReport(params: {
  symbol: string;
  category: BybitCategory;
  userNotes?: string;
  clientPrice?: number;
  hasChartImage?: boolean;
}): Promise<QuantAnalystReport> {
  const { symbol, baseCoin } = normalizeSymbolInput(params.symbol);
  const category: BybitCategory = params.category === 'spot' ? 'spot' : 'linear';
  const userNotes = String(params.userNotes || '').trim().slice(0, 600);
  const hasChartImage = Boolean(params.hasChartImage);

  // Fetch Live Market Data (Binance -> Bybit -> CoinGecko) & Free RSS News in parallel
  const [market, news] = await Promise.all([
    fetchMultiTimeframeMarketData(symbol, category, params.clientPrice || 0),
    fetchFreeRssNewsAndSentiment(baseCoin),
  ]);

  const currentPrice = market.quote.price;
  if (!currentPrice || currentPrice <= 0) {
    throw new Error(
      `Simbol ${symbol} tidak ditemukan di API publik Binance, Bybit, maupun CoinGecko. Periksa kembali penulisan pasangan koin (contoh: BTCUSDT, ETHUSDT, SOLUSDT).`
    );
  }

  const tf15m = analyzeTimeframeQuant('15m', market.candles15m, currentPrice);
  const tf1h = analyzeTimeframeQuant('1H', market.candles1h, currentPrice);
  const tf4h = analyzeTimeframeQuant('4H', market.candles4h, currentPrice);
  const tf1d = analyzeTimeframeQuant('1D', market.candles1d, currentPrice);

  const keyLevels: QuantAnalystTimeframeLevel[] = [tf15m, tf1h, tf4h, tf1d]
    .filter((x): x is TimeframeQuantAnalysis => x !== null)
    .map((tf) => ({
      timeframe: tf.timeframe,
      support: tf.support ? roundAdaptive(tf.support) : null,
      resistance: tf.resistance ? roundAdaptive(tf.resistance) : null,
      ema20: tf.ema20 ? roundAdaptive(tf.ema20) : null,
      ema50: tf.ema50 ? roundAdaptive(tf.ema50) : null,
      rsi14: tf.rsi14 != null ? Number(tf.rsi14.toFixed(1)) : null,
      atr14: tf.atr14 ? roundAdaptive(tf.atr14) : null,
      atrPct: tf.atrPct != null ? Number(tf.atrPct.toFixed(2)) : null,
      trend: tf.trend,
      note: tf.note,
    }));

  // Primary structural metrics (prefer 4H & 1H, fallback to whatever loaded)
  const primary4h = tf4h || tf1h || tf15m;
  const primary1h = tf1h || tf4h || tf15m;
  const primary15m = tf15m || tf1h || tf4h;

  const atr1h = primary1h?.atr14 || currentPrice * 0.012;
  const atr4h = primary4h?.atr14 || currentPrice * 0.022;
  const atr1hPct = (atr1h / currentPrice) * 100;
  const atr4hPct = (atr4h / currentPrice) * 100;
  const rsi1h = primary1h?.rsi14 ?? 50;
  const rsi4h = primary4h?.rsi14 ?? 50;
  const rsi15m = primary15m?.rsi14 ?? 50;
  const absChange24h = Math.abs(market.quote.change24hPct ?? 0);

  // Parse user focus notes as an explicit strategy/risk filter
  const notesLower = userNotes.toLowerCase();
  const userPrefersConservative = /\b(aman|konservatif|hati-hati|low risk|ketat|wait)\b/i.test(notesLower);
  const userFocusGrid = /\b(grid|sideways|ranging)\b/i.test(notesLower);
  const userFocusDca = /\b(dca|martingale|cicil|koreksi|pullback)\b/i.test(notesLower);
  const userFocusScalp = /\b(scalp|15m|news|berita|cpi|fomc)\b/i.test(notesLower);

  // Determine Market Condition
  let marketCondition: QuantMarketCondition = 'SIDEWAYS_RANGING';
  const isExtremeVol =
    atr4hPct >= 4.5 || atr1hPct >= 2.8 || absChange24h >= 18;

  if (isExtremeVol) {
    marketCondition = 'EXTREME_VOLATILITY';
  } else if (primary4h?.trend === 'UPTREND' && primary1h?.trend !== 'DOWNTREND') {
    marketCondition = 'UPTREND';
  } else if (primary4h?.trend === 'DOWNTREND' && primary1h?.trend !== 'UPTREND') {
    marketCondition = 'DOWNTREND';
  } else if (primary1h?.trend === 'UPTREND' && primary4h?.trend === 'SIDEWAYS' && rsi1h >= 56) {
    marketCondition = 'UPTREND';
  } else if (primary1h?.trend === 'DOWNTREND' && primary4h?.trend === 'SIDEWAYS' && rsi1h <= 44) {
    marketCondition = 'DOWNTREND';
  } else {
    marketCondition = 'SIDEWAYS_RANGING';
  }

  const sup4h = primary4h?.support || currentPrice - atr4h * 1.6;
  const res4h = primary4h?.resistance || currentPrice + atr4h * 1.6;
  const sup1h = primary1h?.support || currentPrice - atr1h * 1.4;
  const res1h = primary1h?.resistance || currentPrice + atr1h * 1.4;

  // Determine Recommended Bot Strategy & Scenario
  let recommendedBot: QuantBotRecommendationType = 'WAIT_AND_SEE';
  let recommendedBotLabel = 'Matikan Bot / Wait & See';
  let botRationale = '';
  let bias: 'LONG' | 'SHORT' | 'GRID' | 'WAIT' = 'WAIT';
  let entryZoneLow: number | null = null;
  let entryZoneHigh: number | null = null;
  let stopLoss: number | null = null;
  let tp1: number | null = null;
  let tp2: number | null = null;
  let gridParams: QuantAnalystReport['gridParams'];
  let dcaParams: QuantAnalystReport['dcaParams'];

  const isMildPullbackInUptrend =
    marketCondition === 'UPTREND' &&
    ((rsi1h >= 34 && rsi1h <= 55) || (rsi15m <= 44 && rsi4h < 68) || userFocusDca);
  const isStrongBreakoutUp =
    marketCondition === 'UPTREND' &&
    (primary4h?.breakoutUp || primary1h?.breakoutUp || (rsi4h >= 55 && rsi4h <= 72 && rsi1h >= 55));
  const isStrongBreakoutDown =
    marketCondition === 'DOWNTREND' &&
    (primary4h?.breakoutDown || primary1h?.breakoutDown || (rsi4h <= 45 && rsi4h >= 28 && rsi1h <= 45));

  // Conflict check: extreme volatility or Spot in downtrend or strong sentiment conflict with conservative filter
  const strongMacroConflict =
    (marketCondition === 'UPTREND' && news.sentiment === 'BEARISH' && news.sentimentScoreNum <= -5 && userPrefersConservative) ||
    (marketCondition === 'DOWNTREND' && news.sentiment === 'BULLISH' && news.sentimentScoreNum >= 5 && userPrefersConservative);

  if (marketCondition === 'EXTREME_VOLATILITY' || strongMacroConflict) {
    recommendedBot = 'WAIT_AND_SEE';
    recommendedBotLabel = 'Matikan Bot / Wait & See';
    bias = 'WAIT';
    botRationale = isExtremeVol
      ? `Volatilitas ekstrem terdeteksi (ATR 4H ${atr4hPct.toFixed(2)}%, perubahan 24j ${absChange24h.toFixed(1)}%). Risiko sapuan wick dan slippage terlalu tinggi; paling aman menahan entry hingga rentang kembali normal.`
      : 'Sentimen berita global bertolak belakang kuat dengan struktur teknikal pada mode risiko konservatif; tunda entry hingga arah pasar kembali selaras.';
  } else if (marketCondition === 'SIDEWAYS_RANGING' || (userFocusGrid && !isStrongBreakoutUp && !isStrongBreakoutDown)) {
    recommendedBot = 'AI_GRID_BOT';
    recommendedBotLabel = 'AI Grid Bot (Sideways / Ranging)';
    bias = 'GRID';
    const rawLower = Math.min(sup1h, currentPrice - atr4h * 1.45);
    const rawUpper = Math.max(res1h, currentPrice + atr4h * 1.45);
    const lowerPrice = roundAdaptive(Math.max(currentPrice * 0.86, Math.min(rawLower, currentPrice * 0.985)));
    const upperPrice = roundAdaptive(Math.min(currentPrice * 1.16, Math.max(rawUpper, currentPrice * 1.015)));
    const gridSpan = upperPrice - lowerPrice;
    const stepSize = Math.max(atr1h * 0.45, currentPrice * 0.0035);
    const gridCount = Math.max(12, Math.min(40, Math.round(gridSpan / stepSize)));

    gridParams = { lowerPrice, upperPrice, gridCount };
    entryZoneLow = lowerPrice;
    entryZoneHigh = roundAdaptive(lowerPrice + gridSpan * 0.25);
    stopLoss = roundAdaptive(Math.max(lowerPrice * 0.96, lowerPrice - Math.max(atr1h * 1.0, gridSpan * 0.28)));
    const riskUnit = Math.max(lowerPrice - stopLoss, currentPrice * 0.004);
    tp1 = roundAdaptive(Math.max(lowerPrice + gridSpan * 0.65, lowerPrice + riskUnit * 2.0));
    tp2 = roundAdaptive(Math.max(upperPrice, lowerPrice + riskUnit * 2.6));
    botRationale = `EMA20 & EMA50 pada 4H/1H bergerak mendatar di rentang konsolidasi (ATR 1H ${atr1hPct.toFixed(2)}%). AI Grid Bot optimal menangkap profit bolak-balik di antara batas ${roundAdaptive(lowerPrice)}–${roundAdaptive(upperPrice)} dengan ${gridCount} grid otomatis.`;
  } else if (marketCondition === 'UPTREND' && isMildPullbackInUptrend) {
    recommendedBot = 'AI_DCA_MARTINGALE';
    recommendedBotLabel = 'AI DCA / Martingale Bot (Koreksi Tren Naik)';
    bias = 'LONG';
    const stepPct = Number(Math.max(1.0, Math.min(4.0, atr1hPct * 1.25)).toFixed(1));
    const safetyOrders = atr4hPct > 2.5 ? 4 : 3;
    const maxDropLimitPct = Number((stepPct * safetyOrders + 1.5).toFixed(1));
    dcaParams = { stepPct, safetyOrders, maxDropLimitPct };

    const anchorLow = Math.max(sup1h, currentPrice - atr1h * 0.85);
    entryZoneLow = roundAdaptive(Math.min(currentPrice, anchorLow));
    entryZoneHigh = roundAdaptive(currentPrice);
    const midEntry = (entryZoneLow + entryZoneHigh) / 2;
    const riskDist = Math.max(atr1h * 1.45, midEntry * 0.012);
    stopLoss = roundAdaptive(Math.min(sup4h * 0.996, midEntry - riskDist));
    const actualRisk = Math.max(midEntry - stopLoss, midEntry * 0.008);
    tp1 = roundAdaptive(midEntry + actualRisk * 2.05);
    tp2 = roundAdaptive(midEntry + actualRisk * 3.1);
    botRationale = `Struktur 4H berada di Uptrend (EMA20 > EMA50) sementara RSI 1H (${rsi1h.toFixed(1)}) sedang koreksi sehat. AI DCA Bot ideal melakukan akumulasi bertahap tiap penurunan ${stepPct}% (${safetyOrders} safety order) dengan batas aman -${maxDropLimitPct}%.`;
  } else if (news.hasHighImpactEvent || userFocusScalp) {
    if (marketCondition === 'DOWNTREND' && category === 'spot') {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale =
        'Pasar Spot sedang berada di struktur Downtrend disertai berita makro berdampak tinggi. Tunggu reversal terkonfirmasi sebelum membeli.';
    } else {
      recommendedBot = 'NEWS_SNIPER_SCALP';
      recommendedBotLabel = 'Sentiment / News Sniper (SL Ketat)';
      const dir: 'LONG' | 'SHORT' =
        marketCondition === 'DOWNTREND' && category !== 'spot' ? 'SHORT' : 'LONG';
      bias = dir;
      const tightRisk = Math.max(atr1h * 1.15, currentPrice * 0.008);
      if (dir === 'LONG') {
        entryZoneLow = roundAdaptive(currentPrice - atr1h * 0.35);
        entryZoneHigh = roundAdaptive(currentPrice);
        const mid = (entryZoneLow + entryZoneHigh) / 2;
        stopLoss = roundAdaptive(mid - tightRisk);
        tp1 = roundAdaptive(mid + tightRisk * 2.05);
        tp2 = roundAdaptive(mid + tightRisk * 3.0);
      } else {
        entryZoneLow = roundAdaptive(currentPrice);
        entryZoneHigh = roundAdaptive(currentPrice + atr1h * 0.35);
        const mid = (entryZoneLow + entryZoneHigh) / 2;
        stopLoss = roundAdaptive(mid + tightRisk);
        tp1 = roundAdaptive(mid - tightRisk * 2.05);
        tp2 = roundAdaptive(mid - tightRisk * 3.0);
      }
      botRationale = `Terdeteksi katalis berita/event berdampak tinggi pada RSS 72 jam terakhir dengan momentum aktif. Gunakan eksekusi cepat News Sniper / Manual Scalp dengan Stop Loss ketat berbasis 1.15×ATR14.`;
    }
  } else if (marketCondition === 'UPTREND' || isStrongBreakoutUp) {
    if (rsi4h >= 76 && rsi1h >= 74) {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale = `Uptrend kuat namun RSI sudah sangat jenuh beli (4H: ${rsi4h.toFixed(1)}, 1H: ${rsi1h.toFixed(1)}). Hindari FOMO di puncak; tunggu retest EMA20/Support agar R:R minimal 1:2 terjaga.`;
    } else {
      recommendedBot = 'TREND_BREAKOUT';
      recommendedBotLabel = 'Manual Futures/Spot atau Hybrid Webhook Bot (Trend Following)';
      bias = 'LONG';
      const pullbackEntry = Math.max(sup1h, currentPrice - atr1h * 0.55);
      entryZoneLow = roundAdaptive(Math.min(currentPrice, pullbackEntry));
      entryZoneHigh = roundAdaptive(currentPrice);
      const mid = (entryZoneLow + entryZoneHigh) / 2;
      const riskDist = Math.max(atr1h * 1.4, mid * 0.01);
      stopLoss = roundAdaptive(mid - riskDist);
      tp1 = roundAdaptive(mid + riskDist * 2.1);
      tp2 = roundAdaptive(mid + riskDist * 3.2);
      botRationale = `Tren naik selaras pada 4H & 1H (EMA20 > EMA50, RSI 4H ${rsi4h.toFixed(1)}) dengan ruang kenaikan sehat. Strategi Trend Following / Breakout paling efektif mengikuti dorongan tren dengan trailing stop.`;
    }
  } else if (marketCondition === 'DOWNTREND' || isStrongBreakoutDown) {
    if (category === 'spot') {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale = `Struktur 4H & 1H berada di Downtrend (EMA20 < EMA50). Untuk akun Spot (tanpa SHORT), paling aman menunggu sinyal pembalikan di atas EMA20 atau Support kuat ${roundAdaptive(sup4h)}.`;
    } else if (rsi4h <= 24 && rsi1h <= 26) {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale = `Downtrend sudah sangat jenuh jual (RSI 4H ${rsi4h.toFixed(1)}, 1H ${rsi1h.toFixed(1)}). Risiko short-squeeze tinggi; tunggu pantulan ke Resistance/EMA20 sebelum entry SHORT.`;
    } else {
      recommendedBot = 'TREND_BREAKOUT';
      recommendedBotLabel = 'Manual Futures atau Hybrid Webhook Bot (Trend Following SHORT)';
      bias = 'SHORT';
      const retestHigh = Math.min(res1h, currentPrice + atr1h * 0.55);
      entryZoneLow = roundAdaptive(currentPrice);
      entryZoneHigh = roundAdaptive(Math.max(currentPrice, retestHigh));
      const mid = (entryZoneLow + entryZoneHigh) / 2;
      const riskDist = Math.max(atr1h * 1.4, mid * 0.01);
      stopLoss = roundAdaptive(mid + riskDist);
      tp1 = roundAdaptive(mid - riskDist * 2.1);
      tp2 = roundAdaptive(mid - riskDist * 3.2);
      botRationale = `Tren turun terkonfirmasi pada 4H & 1H (EMA20 < EMA50, RSI 4H ${rsi4h.toFixed(1)}). Eksekusi Trend Following SHORT dengan Stop Loss disiplin di atas area resistensi menawarkan R:R minimal 1:2.`;
    }
  }

  // Strict R:R Mathematical Verification
  let riskRewardRatio = 0;
  let isExecutable = false;
  if (
    bias !== 'WAIT' &&
    entryZoneLow &&
    entryZoneHigh &&
    stopLoss &&
    (tp2 || tp1)
  ) {
    const mid = bias === 'GRID' ? entryZoneLow : (entryZoneLow + entryZoneHigh) / 2;
    const risk = Math.abs(mid - stopLoss);
    const reward = Math.abs((tp2 ?? tp1 ?? mid) - mid);
    riskRewardRatio = risk > 0 ? Number((reward / risk).toFixed(2)) : 0;
    isExecutable = riskRewardRatio >= 1.95;
    if (!isExecutable) {
      bias = 'WAIT';
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
    }
  }

  // Safe Leverage based on ATR% & Stop Loss distance
  let suggestedLeverageMin = 1;
  let suggestedLeverageMax = 1;
  let leverageNote = 'Gunakan 1x (Spot / Tahan Posisi tanpa leverage).';
  if (isExecutable && category !== 'spot') {
    const mid = entryZoneLow && entryZoneHigh ? (entryZoneLow + entryZoneHigh) / 2 : currentPrice;
    const slPct = stopLoss && mid > 0 ? (Math.abs(mid - stopLoss) / mid) * 100 : atr1hPct * 1.5;
    // Keep liquidation well beyond 2.2x SL distance
    const maxSafeBySl = Math.max(2, Math.min(10, Math.floor(38 / Math.max(slPct, 0.8))));
    if (recommendedBot === 'AI_GRID_BOT' || recommendedBot === 'NEWS_SNIPER_SCALP') {
      suggestedLeverageMin = Math.min(3, maxSafeBySl);
      suggestedLeverageMax = Math.min(5, maxSafeBySl);
    } else if (atr4hPct > 2.4) {
      suggestedLeverageMin = Math.min(3, maxSafeBySl);
      suggestedLeverageMax = Math.min(5, maxSafeBySl);
    } else {
      suggestedLeverageMin = Math.min(4, maxSafeBySl);
      suggestedLeverageMax = Math.min(8, maxSafeBySl);
    }
    leverageNote = `Dihitung otomatis dari ATR 1H (${atr1hPct.toFixed(2)}%) & jarak SL (${slPct.toFixed(2)}%) agar harga likuidasi tetap jauh di luar Stop Loss.`;
  }

  const trend4hTxt = primary4h?.trend || 'SIDEWAYS';
  const trend1hTxt = primary1h?.trend || 'SIDEWAYS';
  const marketStructureSummary = [
    `Harga live ${symbol} di $${roundAdaptive(currentPrice)} (${market.quote.change24hPct != null ? `${market.quote.change24hPct >= 0 ? '+' : ''}${market.quote.change24hPct.toFixed(2)}% 24j` : 'live'}).`,
    `Struktur EMA20/EMA50 menunjukkan 4H ${trend4hTxt} dan 1H ${trend1hTxt}, RSI 14 berada di 4H=${rsi4h.toFixed(1)} / 1H=${rsi1h.toFixed(1)} / 15m=${rsi15m.toFixed(1)}, dengan volatilitas ATR 14 sebesar ${atr1hPct.toFixed(2)}% (1H) dan ${atr4hPct.toFixed(2)}% (4H).`,
    userNotes ? `Filter fokus pengguna diterapkan: "${userNotes}".` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const invalidationConditions: string[] = [
    bias === 'SHORT'
      ? `Analisa batal jika candle 4H ditutup mantap di atas Resistance $${roundAdaptive(res4h)} atau menembus Stop Loss $${stopLoss ? roundAdaptive(stopLoss) : roundAdaptive(res4h)}.`
      : `Analisa batal jika candle 4H ditutup di bawah Support kunci $${roundAdaptive(sup4h)} atau menembus batas Stop Loss $${stopLoss ? roundAdaptive(stopLoss) : roundAdaptive(sup4h)}.`,
    `Perubahan rezim mendadak apabila ATR 1H melonjak > ${(atr1hPct * 1.8).toFixed(2)}% akibat rilis data makro (CPI/PPI/FOMC) atau likuidasi massal.`,
  ];

  const riskWarnings: string[] = [
    `Batasi risiko maksimal 1%–2% dari total ekuitas per posisi; selalu pasang Stop Loss aktif sebelum entry.`,
    news.hasHighImpactEvent
      ? 'Berita makro/event besar terdeteksi di feed 72 jam terakhir — antisipasi lonjakan spread dan false breakout.'
      : `Gunakan ukuran posisi terukur sesuai volatilitas ATR 4H (${atr4hPct.toFixed(2)}%) dan hindari menambah leverage di atas ${suggestedLeverageMax}x.`,
  ];

  return {
    id: `qa-local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    symbol,
    category,
    createdAt: Date.now(),
    hasChartImage,
    chartPriorityNote: hasChartImage
      ? 'Gambar chart tersimpan di pratinjau sebagai referensi visual struktur harga bersama indikator lokal 15m/1H/4H & sentimen RSS.'
      : undefined,
    userFocusNote: userNotes || undefined,
    macroNews: news.macroNews,
    coinNews: news.coinNews,
    sentiment: news.sentiment,
    sentimentScoreNum: news.sentimentScoreNum,
    sentimentReason: news.sentimentReason,
    sources: news.sources,
    currentPrice: roundAdaptive(currentPrice),
    change24hPct: market.quote.change24hPct != null ? Number(market.quote.change24hPct.toFixed(2)) : null,
    volume24hUsd: market.quote.volume24hUsd,
    priceSource: `${market.quote.source} + RSS Berita Publik`,
    marketCondition,
    marketStructureSummary,
    keyLevels,
    recommendedBot,
    recommendedBotLabel,
    botRationale,
    gridParams,
    dcaParams,
    bias,
    entryZoneLow,
    entryZoneHigh,
    tp1,
    tp2,
    stopLoss,
    riskRewardRatio,
    riskRewardLabel: riskRewardRatio > 0 ? `1:${riskRewardRatio.toFixed(2)}` : 'Wait & See',
    suggestedLeverageMin,
    suggestedLeverageMax,
    leverageNote,
    isExecutable,
    invalidationConditions,
    riskWarnings,
  };
}
