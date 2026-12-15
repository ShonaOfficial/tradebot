import { computeIndicatorSnapshot } from '../src/utils/indicators.ts';
import {
  buildProjectionLine,
  detectChartPatternsAndSignals,
  normalizePatternLines,
} from '../src/utils/patternDetector.ts';
import { computeTradingViewAiSignals } from '../src/utils/tradingViewAiModels.ts';
import type {
  AINewsHeadline,
  AIStrategyRecommendation,
  BybitCategory,
  BybitInterval,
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

interface GlobalMacroRssCacheEntry {
  fetchedAt: number;
  items: ParsedRssItem[];
  macroNews: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sentimentScoreNum: number;
  sentimentReason: string;
  hasHighImpactEvent: boolean;
  sources: QuantAnalystSource[];
}

const MACRO_RSS_TTL_MS = 3 * 60 * 1000;
let cachedMacroRss: GlobalMacroRssCacheEntry | null = null;

async function getCachedGlobalMacroRss(): Promise<GlobalMacroRssCacheEntry> {
  if (cachedMacroRss && Date.now() - cachedMacroRss.fetchedAt < MACRO_RSS_TTL_MS) {
    return cachedMacroRss;
  }

  const macroRssUrl =
    'https://news.google.com/rss/search?q=crypto+OR+bitcoin+OR+%22Federal+Reserve%22+OR+CPI+OR+ETF+when:3d&hl=en-US&gl=US&ceid=US:en';
  const coinTelegraphUrl = 'https://cointelegraph.com/rss';
  const coinDeskUrl = 'https://www.coindesk.com/arc/outboundfeeds/rss/';

  const [macroXml, ctXml, cdXml] = await Promise.all([
    fetchTextWithTimeout(macroRssUrl, 4500),
    fetchTextWithTimeout(coinTelegraphUrl, 4500),
    fetchTextWithTimeout(coinDeskUrl, 4500),
  ]);

  const rawItems: ParsedRssItem[] = [
    ...(macroXml ? parseRssXml(macroXml, 'Google News', 'MACRO', 72) : []),
    ...(ctXml ? parseRssXml(ctXml, 'CoinTelegraph', 'MACRO', 72) : []),
    ...(cdXml ? parseRssXml(cdXml, 'CoinDesk', 'MACRO', 72) : []),
  ];

  const seenTitles = new Set<string>();
  const uniqueItems: ParsedRssItem[] = [];
  for (const item of rawItems) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (!key || seenTitles.has(key)) continue;
    seenTitles.add(key);
    uniqueItems.push(item);
  }
  uniqueItems.sort((a, b) => b.publishedMs - a.publishedMs);

  const topMacro = uniqueItems.slice(0, 6);
  let totalScore = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let highImpactHits = 0;

  for (const it of topMacro) {
    const res = scoreHeadlineLexicon(it.title);
    totalScore += res.score;
    if (res.score > 0) bullishCount += 1;
    else if (res.score < 0) bearishCount += 1;
    if (res.isHighImpactEvent) highImpactHits += 1;
  }

  const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    totalScore >= 2.5 ? 'BULLISH' : totalScore <= -2.5 ? 'BEARISH' : 'NEUTRAL';

  const sentimentReason =
    topMacro.length > 0
      ? `Sentimen berita makro RSS 72 jam terakhir (${topMacro.length} tajuk): ${bullishCount} positif vs ${bearishCount} negatif (skor ${totalScore >= 0 ? '+' : ''}${totalScore.toFixed(1)})${highImpactHits > 0 ? `, ${highImpactHits} berita makro berdampak tinggi.` : '.'}`
      : 'Sentimen berita makro Netral; evaluasi diprioritaskan pada struktur teknikal live.';

  const macroNews =
    topMacro.length > 0
      ? topMacro.slice(0, 4).map((it) => `${it.title} (${it.sourceName} · ${it.publishedLabel})`)
      : ['Belum ada lonjakan tajuk makro baru — pantau arah BTC & likuiditas pasar.'];

  const sources: QuantAnalystSource[] = topMacro.slice(0, 6).map((it) => ({
    title: it.title,
    url: it.url,
    domain: it.sourceName || it.domain,
    publishedAt: it.publishedLabel,
  }));

  cachedMacroRss = {
    fetchedAt: Date.now(),
    items: uniqueItems.slice(0, 28),
    macroNews,
    sentiment,
    sentimentScoreNum: Number(totalScore.toFixed(1)),
    sentimentReason,
    hasHighImpactEvent: highImpactHits >= 2,
    sources,
  };
  return cachedMacroRss;
}

function buildCoinNewsFromMacroCache(
  baseCoin: string,
  macro: GlobalMacroRssCacheEntry
): {
  macroNews: string[];
  coinNews: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sentimentScoreNum: number;
  sentimentReason: string;
  hasHighImpactEvent: boolean;
  sources: QuantAnalystSource[];
} {
  const coinName = COIN_NAME_MAP[baseCoin] || baseCoin;
  const coinRegex = new RegExp(`\\b(${baseCoin}|${coinName.split(' ')[0]})\\b`, 'i');
  const matchedCoin = macro.items.filter((it) => coinRegex.test(it.title)).slice(0, 3);
  const pool = [...macro.items.slice(0, 4), ...matchedCoin];

  let score = 0;
  let bull = 0;
  let bear = 0;
  let hi = 0;
  for (const it of pool) {
    const r = scoreHeadlineLexicon(it.title);
    score += r.score;
    if (r.score > 0) bull += 1;
    else if (r.score < 0) bear += 1;
    if (r.isHighImpactEvent) hi += 1;
  }

  const sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    score >= 2.5 ? 'BULLISH' : score <= -2.5 ? 'BEARISH' : 'NEUTRAL';

  const coinSources: QuantAnalystSource[] = [
    ...matchedCoin.map((it) => ({
      title: it.title,
      url: it.url,
      domain: it.sourceName || it.domain,
      publishedAt: it.publishedLabel,
    })),
    ...macro.sources,
  ].slice(0, 6);

  return {
    macroNews: macro.macroNews,
    coinNews:
      matchedCoin.length > 0
        ? matchedCoin.map((it) => `${it.title} (${it.sourceName} · ${it.publishedLabel})`)
        : [`Pergerakan ${baseCoin} selaras dengan arus pasar kripto global & struktur teknikal live.`],
    sentiment,
    sentimentScoreNum: Number(score.toFixed(1)),
    sentimentReason:
      pool.length > 0
        ? `Riset RSS (${pool.length} tajuk): ${bull} positif vs ${bear} negatif (skor ${score >= 0 ? '+' : ''}${score.toFixed(1)}).`
        : macro.sentimentReason,
    hasHighImpactEvent: hi >= 2,
    sources: coinSources,
  };
}

async function fetchCompactCandlesForScan(
  symbol: string,
  category: BybitCategory
): Promise<{
  candles15m: Candle[];
  candles1h: Candle[];
  candles4h: Candle[];
  source: string;
}> {
  const isFutures = category !== 'spot';
  const binanceBase = isFutures ? 'https://fapi.binance.com' : 'https://data-api.binance.vision';
  const klinePath = isFutures ? '/fapi/v1/klines' : '/api/v3/klines';

  const [b15, b1h, b4h] = await Promise.all([
    fetchJsonWithTimeout(
      `${binanceBase}${klinePath}?symbol=${encodeURIComponent(symbol)}&interval=15m&limit=90`,
      3800
    ),
    fetchJsonWithTimeout(
      `${binanceBase}${klinePath}?symbol=${encodeURIComponent(symbol)}&interval=1h&limit=90`,
      3800
    ),
    fetchJsonWithTimeout(
      `${binanceBase}${klinePath}?symbol=${encodeURIComponent(symbol)}&interval=4h&limit=80`,
      3800
    ),
  ]);

  const c15 = parseBinanceKlines(b15);
  const c1h = parseBinanceKlines(b1h);
  const c4h = parseBinanceKlines(b4h);

  if (c15.length >= 30 && (c1h.length >= 25 || c4h.length >= 25)) {
    return {
      candles15m: c15,
      candles1h: c1h,
      candles4h: c4h,
      source: isFutures ? 'Binance Futures Public API' : 'Binance Public API',
    };
  }

  // Fallback: Bybit Public API across all mirrors so Bybit-only tokens never drop on edge regions
  const bybitCat = category === 'spot' ? 'spot' : 'linear';
  for (const host of BYBIT_HOSTS) {
    const [y15, y1h, y4h] = await Promise.all([
      fetchJsonWithTimeout(
        `${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=15&limit=90`,
        3800
      ),
      fetchJsonWithTimeout(
        `${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=60&limit=90`,
        3800
      ),
      fetchJsonWithTimeout(
        `${host}/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(symbol)}&interval=240&limit=80`,
        3800
      ),
    ]);
    const c15b = parseBybitKlines(y15);
    const c1hb = parseBybitKlines(y1h);
    const c4hb = parseBybitKlines(y4h);
    if (c15b.length >= 25 || c1hb.length >= 25) {
      return {
        candles15m: c15b,
        candles1h: c1hb,
        candles4h: c4hb,
        source: 'Bybit Public API',
      };
    }
  }

  return {
    candles15m: [],
    candles1h: [],
    candles4h: [],
    source: 'Bybit Public API',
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
  clientChange24hPct?: number | null;
  clientCandles?: Candle[];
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

  // Preserve client 24h% change & chart candles if upstream quote/kline omitted them (prevents extreme-volatility blind spots)
  if (
    market.quote.change24hPct == null &&
    typeof params.clientChange24hPct === 'number' &&
    Number.isFinite(params.clientChange24hPct)
  ) {
    market.quote.change24hPct = params.clientChange24hPct;
  }
  if (
    market.candles15m.length < 20 &&
    Array.isArray(params.clientCandles) &&
    params.clientCandles.length >= 20
  ) {
    market.candles15m = params.clientCandles;
    if (market.candles1h.length < 20) market.candles1h = params.clientCandles;
  }

  return synthesizeQuantReportFromBundle({
    symbol,
    category,
    userNotes,
    hasChartImage,
    market,
    news,
  });
}

function synthesizeQuantReportFromBundle(params: {
  symbol: string;
  category: BybitCategory;
  userNotes: string;
  hasChartImage: boolean;
  market: MarketBundle;
  news: {
    macroNews: string[];
    coinNews: string[];
    sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    sentimentScoreNum: number;
    sentimentReason: string;
    hasHighImpactEvent: boolean;
    sources: QuantAnalystSource[];
  };
}): QuantAnalystReport {
  const { symbol, category, userNotes, hasChartImage, market, news } = params;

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

  // Determine Market Condition (strict unified Extreme Volatility threshold across Analis & all Bots)
  let marketCondition: QuantMarketCondition = 'SIDEWAYS_RANGING';
  const isExtremeVol =
    atr4hPct >= 4.0 || atr1hPct >= 2.5 || absChange24h >= 15;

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
    if (rsi4h >= 73 || rsi1h >= 70 || rsi15m >= 74) {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale = `Uptrend sudah jenuh beli (RSI 4H: ${rsi4h.toFixed(1)}, 1H: ${rsi1h.toFixed(1)}, 15m: ${rsi15m.toFixed(1)}). Hindari FOMO beli di pucuk; tunggu koreksi sehat ke EMA20/Support agar R:R minimal 1:2 terjaga.`;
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
    } else if (rsi4h <= 27 || rsi1h <= 30 || rsi15m <= 26) {
      recommendedBot = 'WAIT_AND_SEE';
      recommendedBotLabel = 'Matikan Bot / Wait & See';
      bias = 'WAIT';
      botRationale = `Downtrend sudah jenuh jual (RSI 4H ${rsi4h.toFixed(1)}, 1H ${rsi1h.toFixed(1)}, 15m ${rsi15m.toFixed(1)}). Risiko pantulan short-squeeze tinggi; tunggu retest ke Resistance/EMA20 sebelum entry SHORT.`;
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

// =========================================================================
// 5. Unified Quant Analyst Brain for ALL TradeBOT Bots & Scanners
//    Powers: Bot Modal, Auto Entry AI, Chart AI Strategy, & Market Screener
// =========================================================================
function mapSourcesToHeadlines(
  sources: QuantAnalystSource[],
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL'
): AINewsHeadline[] {
  const mappedImpact: AINewsHeadline['impact'] =
    sentiment === 'BULLISH' ? 'BULLISH' : sentiment === 'BEARISH' ? 'BEARISH' : 'NEUTRAL';
  return sources.slice(0, 6).map((s) => ({
    title: s.title || s.domain,
    source: s.domain,
    url: s.url,
    publishedAt: s.publishedAt || 'Baru saja',
    impact: mappedImpact,
  }));
}

function buildStrategyFromQuantReport(params: {
  report: QuantAnalystReport;
  primaryCandles: Candle[];
  interval: BybitInterval;
  triggerReason: AIStrategyRecommendation['triggerReason'];
  maxLeverage?: number;
  orderbookSummary?: {
    spreadPct?: number;
    imbalancePct?: number;
    liquidityBias?: string;
    summaryText?: string;
  };
  forceDirectional?: boolean;
}): AIStrategyRecommendation {
  const {
    report,
    primaryCandles,
    interval,
    triggerReason,
    maxLeverage = 25,
    orderbookSummary,
    forceDirectional = false,
  } = params;

  const cleanCandles = primaryCandles.filter((c) => c.close > 0);
  const ind = cleanCandles.length >= 20 ? computeIndicatorSnapshot(cleanCandles) : null;
  const pattern =
    cleanCandles.length >= 25
      ? detectChartPatternsAndSignals(cleanCandles)
      : {
          patternName: 'Struktur Kuantitatif Multi-TF',
          patternBias: 'NEUTRAL' as const,
          description: report.marketStructureSummary,
          patternLines: [],
        };
  const tvAiSignals =
    cleanCandles.length >= 30 ? computeTradingViewAiSignals(cleanCandles) : undefined;

  const currentPrice = report.currentPrice;
  const lvl1h = report.keyLevels.find((l) => l.timeframe === '1H') || report.keyLevels[0];
  const lvl4h = report.keyLevels.find((l) => l.timeframe === '4H') || lvl1h;
  const lvl15m = report.keyLevels.find((l) => l.timeframe === '15m') || lvl1h;

  const atr1h = lvl1h?.atr14 || ind?.atr14 || currentPrice * 0.012;
  const rsi1h = lvl1h?.rsi14 ?? ind?.rsi14 ?? 50;
  const rsi4h = lvl4h?.rsi14 ?? rsi1h;

  let action: 'LONG' | 'SHORT' | 'WAIT' = 'WAIT';
  let entryPrice = currentPrice;
  let entryZoneLow = report.entryZoneLow ?? currentPrice * 0.996;
  let entryZoneHigh = report.entryZoneHigh ?? currentPrice * 1.004;
  let stopLoss = report.stopLoss ?? currentPrice * 0.98;
  let takeProfit1 = report.tp1 ?? currentPrice * 1.02;
  let takeProfit2 = report.tp2 ?? currentPrice * 1.04;
  let takeProfit3 = takeProfit2;

  const isBlockedWaitAndSee =
    !report.isExecutable ||
    report.recommendedBot === 'WAIT_AND_SEE' ||
    report.bias === 'WAIT' ||
    report.marketCondition === 'EXTREME_VOLATILITY';

  if (!isBlockedWaitAndSee && (report.bias === 'LONG' || report.bias === 'SHORT')) {
    action = report.bias;
    // Pullback-disciplined entry (never chase the peak of a green/red candle)
    const span = Math.max(0, entryZoneHigh - entryZoneLow);
    entryPrice = roundAdaptive(
      action === 'LONG' ? entryZoneLow + span * 0.3 : entryZoneHigh - span * 0.3
    );
    const riskDist = Math.abs(entryPrice - stopLoss);
    takeProfit3 = roundAdaptive(
      action === 'LONG'
        ? entryPrice + riskDist * 4.2
        : Math.max(entryPrice * 0.25, entryPrice - riskDist * 4.2)
    );
  } else if (!isBlockedWaitAndSee && report.bias === 'GRID' && report.gridParams) {
    // Convert AI Grid Bot range into precision boundary entry near Support/Resistance (never mid-range chop)
    const { lowerPrice, upperPrice } = report.gridParams;
    const range = Math.max(upperPrice - lowerPrice, atr1h * 2);
    const posInRange = (currentPrice - lowerPrice) / range;

    if (posInRange <= 0.42 && rsi1h <= 52 && lvl4h?.trend !== 'DOWNTREND') {
      action = 'LONG';
      entryZoneLow = roundAdaptive(lowerPrice);
      entryZoneHigh = roundAdaptive(Math.min(currentPrice, lowerPrice + range * 0.22));
      entryPrice = roundAdaptive(entryZoneLow + (entryZoneHigh - entryZoneLow) * 0.35);
      const riskDist = Math.max(atr1h * 1.15, entryPrice - (lowerPrice - atr1h * 0.85));
      stopLoss = roundAdaptive(entryPrice - riskDist);
      takeProfit1 = roundAdaptive(Math.max(entryPrice + riskDist * 1.65, lowerPrice + range * 0.65));
      takeProfit2 = roundAdaptive(Math.max(entryPrice + riskDist * 2.35, upperPrice));
      takeProfit3 = roundAdaptive(entryPrice + riskDist * 3.4);
    } else if (
      report.category !== 'spot' &&
      posInRange >= 0.58 &&
      rsi1h >= 48 &&
      lvl4h?.trend !== 'UPTREND'
    ) {
      action = 'SHORT';
      entryZoneLow = roundAdaptive(Math.max(currentPrice, upperPrice - range * 0.22));
      entryZoneHigh = roundAdaptive(upperPrice);
      entryPrice = roundAdaptive(entryZoneHigh - (entryZoneHigh - entryZoneLow) * 0.35);
      const riskDist = Math.max(atr1h * 1.15, upperPrice + atr1h * 0.85 - entryPrice);
      stopLoss = roundAdaptive(entryPrice + riskDist);
      takeProfit1 = roundAdaptive(Math.min(entryPrice - riskDist * 1.65, upperPrice - range * 0.65));
      takeProfit2 = roundAdaptive(Math.min(entryPrice - riskDist * 2.35, lowerPrice));
      takeProfit3 = roundAdaptive(Math.max(entryPrice * 0.25, entryPrice - riskDist * 3.4));
    }
  } else if (forceDirectional && !isBlockedWaitAndSee) {
    // Only allowed when Quant Analyst did NOT flag WAIT_AND_SEE / EXTREME_VOLATILITY
    const preferLong =
      report.category === 'spot' ||
      lvl4h?.trend === 'UPTREND' ||
      (lvl4h?.trend !== 'DOWNTREND' && (report.sentiment === 'BULLISH' || rsi1h <= 52));
    action = preferLong ? 'LONG' : 'SHORT';
    const riskDist = Math.max(atr1h * 1.35, currentPrice * 0.01);
    entryPrice = roundAdaptive(currentPrice);
    entryZoneLow = roundAdaptive(currentPrice - atr1h * 0.25);
    entryZoneHigh = roundAdaptive(currentPrice + atr1h * 0.25);
    stopLoss = roundAdaptive(preferLong ? entryPrice - riskDist : entryPrice + riskDist);
    takeProfit1 = roundAdaptive(preferLong ? entryPrice + riskDist * 1.8 : entryPrice - riskDist * 1.8);
    takeProfit2 = roundAdaptive(preferLong ? entryPrice + riskDist * 2.6 : entryPrice - riskDist * 2.6);
    takeProfit3 = roundAdaptive(preferLong ? entryPrice + riskDist * 3.8 : entryPrice - riskDist * 3.8);
  }

  // Final strict R:R verification (strictly >= 1:2)
  const riskDist = Math.abs(entryPrice - stopLoss);
  const rewardDist = Math.abs(takeProfit2 - entryPrice);
  const computedRr = riskDist > 0 ? Number((rewardDist / riskDist).toFixed(2)) : 0;
  if (action !== 'WAIT' && computedRr < 2.0) {
    action = 'WAIT';
  }

  // Quant Confluence & Confidence Scoring (EMA MTF + RSI + ATR + RSS News + Volume + ML + R:R)
  let confluence = 56;
  const trendAligned =
    (action === 'LONG' && lvl4h?.trend === 'UPTREND' && lvl1h?.trend === 'UPTREND') ||
    (action === 'SHORT' && lvl4h?.trend === 'DOWNTREND' && lvl1h?.trend === 'DOWNTREND');
  const trendPartial =
    (action === 'LONG' && (lvl4h?.trend === 'UPTREND' || lvl1h?.trend === 'UPTREND')) ||
    (action === 'SHORT' && (lvl4h?.trend === 'DOWNTREND' || lvl1h?.trend === 'DOWNTREND'));

  if (trendAligned) confluence += 16;
  else if (trendPartial) confluence += 9;
  else if (report.recommendedBot === 'AI_GRID_BOT' && action !== 'WAIT') confluence += 10;

  if (action === 'LONG' && rsi1h >= 34 && rsi1h <= 62) confluence += 7;
  else if (action === 'SHORT' && rsi1h >= 38 && rsi1h <= 66) confluence += 7;

  if (
    (action === 'LONG' && report.sentiment === 'BULLISH') ||
    (action === 'SHORT' && report.sentiment === 'BEARISH')
  ) {
    confluence += 8;
  } else if (
    (action === 'LONG' && report.sentiment === 'BEARISH') ||
    (action === 'SHORT' && report.sentiment === 'BULLISH')
  ) {
    confluence -= 8;
  }

  if (ind?.volumeVerdict === 'SURGE') confluence += 7;
  else if (ind?.volumeVerdict === 'EXPANDING') confluence += 4;
  else if (ind?.volumeVerdict === 'WEAK') confluence -= 6;

  if (tvAiSignals) {
    const mlDirMatch =
      (action === 'LONG' && tvAiSignals.compositeScore > 12) ||
      (action === 'SHORT' && tvAiSignals.compositeScore < -12);
    if (mlDirMatch) confluence += 6;
  }

  if (computedRr >= 2.5) confluence += 5;
  else if (computedRr >= 2.0) confluence += 3;

  if (action === 'WAIT') {
    confluence = Math.min(58, Math.max(38, confluence - 14));
  } else {
    confluence = Math.min(95, Math.max(64, Math.round(confluence)));
  }

  const confidence =
    action === 'WAIT'
      ? Math.min(55, confluence)
      : Math.min(94, Math.max(63, Math.round(confluence * 0.96)));

  const trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' =
    report.marketCondition === 'UPTREND'
      ? 'BULLISH'
      : report.marketCondition === 'DOWNTREND'
        ? 'BEARISH'
        : 'SIDEWAYS';

  const projectionLine =
    cleanCandles.length >= 10
      ? buildProjectionLine({
          candles: cleanCandles,
          action,
          entryPrice,
          takeProfit1,
          takeProfit2,
        })
      : null;

  const finalPatternLines = normalizePatternLines([
    ...pattern.patternLines,
    ...(projectionLine ? [projectionLine] : []),
  ]);

  const rawLev =
    report.category === 'spot' || action === 'WAIT'
      ? 1
      : Math.round((report.suggestedLeverageMin + report.suggestedLeverageMax) / 2);
  const recommendedLeverage =
    report.category === 'spot' ? 1 : Math.max(2, Math.min(maxLeverage, rawLev));

  const setupTagMap: Record<QuantBotRecommendationType, string> = {
    AI_GRID_BOT: 'Analis Kuantitatif · Grid Pantulan Range',
    AI_DCA_MARTINGALE: 'Analis Kuantitatif · DCA Koreksi Tren',
    NEWS_SNIPER_SCALP: 'Analis Kuantitatif · News Sniper Scalp',
    TREND_BREAKOUT: 'Analis Kuantitatif · Trend Breakout',
    WAIT_AND_SEE: 'Analis Kuantitatif · Wait & See (Proteksi Modal)',
  };

  const newsHeadlines = mapSourcesToHeadlines(report.sources, report.sentiment);
  const volumeTrendSummary = ind
    ? `Rasio Volume ${ind.volumeRatio ?? 1}x (${ind.volumeVerdict ?? 'NORMAL'}) · Vol Beli ${ind.buyVolumeSharePct ?? 50}% · OBV ${ind.obvTrend ?? 'NEUTRAL'}`
    : `Volatilitas ATR 1H ${lvl1h?.atrPct ?? 1.2}% · Likuiditas pasar aktif.`;

  const keyFactors: string[] = [
    `Struktur MTF: 4H ${lvl4h?.trend || 'SIDEWAYS'} (RSI ${rsi4h.toFixed(1)}) · 1H ${lvl1h?.trend || 'SIDEWAYS'} (RSI ${rsi1h.toFixed(1)})${lvl15m ? ` · 15m ${lvl15m.trend}` : ''}`,
    `Level Kunci 1H: Support $${roundAdaptive(lvl1h?.support || stopLoss)} · Resistance $${roundAdaptive(lvl1h?.resistance || takeProfit2)}`,
    `Sentimen RSS 72j: ${report.sentiment} (${report.sentimentReason})`,
    `Strategi Terpilih: ${report.recommendedBotLabel} · R:R 1:${computedRr.toFixed(2)}`,
  ];

  return {
    symbol: report.symbol,
    category: report.category,
    interval,
    generatedAt: Date.now(),
    triggerReason,
    trend,
    marketStructure: report.marketStructureSummary,
    action,
    confidence,
    confluenceScore: confluence,
    setupName: setupTagMap[report.recommendedBot],
    patternName: pattern.patternName,
    patternBias: pattern.patternBias,
    patternLines: finalPatternLines,
    newsSentiment: report.sentiment,
    newsSummary: `${report.sentimentReason} ${report.macroNews[0] || ''}`.trim(),
    newsHeadlines,
    volumeTrendSummary,
    entryPrice,
    entryZoneLow: roundAdaptive(entryZoneLow),
    entryZoneHigh: roundAdaptive(entryZoneHigh),
    stopLoss: roundAdaptive(stopLoss),
    takeProfit1: roundAdaptive(takeProfit1),
    takeProfit2: roundAdaptive(takeProfit2),
    takeProfit3: roundAdaptive(takeProfit3),
    riskRewardRatio: computedRr,
    recommendedLeverage,
    recommendedRiskPercent: action === 'WAIT' ? 0.5 : 1.5,
    trailingStopRule:
      'Geser Stop Loss ke harga Entry (Breakeven) setelah TP1 tercapai untuk mengamankan profit tanpa risiko.',
    invalidationCondition:
      report.invalidationConditions[0] ||
      'Skenario batal jika candle 4H menembus batas Stop Loss.',
    summary: report.botRationale,
    keyFactors,
    riskWarnings: report.riskWarnings,
    tvAiSignals,
    researchReport: {
      thinkingSteps: [
        `Memindai struktur EMA 20/50 & Swing S/R multi-timeframe (4H ${lvl4h?.trend || '-'}, 1H ${lvl1h?.trend || '-'}, 15m ${lvl15m?.trend || '-'}).`,
        `Mengukur momentum RSI 14 (4H=${rsi4h.toFixed(1)}, 1H=${rsi1h.toFixed(1)}) dan volatilitas ATR 14 (${lvl1h?.atrPct ?? 1.2}%) untuk menentukan jarak SL & leverage aman.`,
        `Membaca RSS berita makro global & koin 72 jam terakhir → Sentimen ${report.sentiment} (${report.sentimentScoreNum != null ? `${report.sentimentScoreNum >= 0 ? '+' : ''}${report.sentimentScoreNum}` : '0'}).`,
        `Memilih rezim eksekusi terbaik: ${report.recommendedBotLabel} dengan validasi R:R 1:${computedRr.toFixed(2)}.`,
      ],
      allTimeframesVerdict: `4H ${lvl4h?.trend || 'SIDEWAYS'} · 1H ${lvl1h?.trend || 'SIDEWAYS'} · 15m ${lvl15m?.trend || 'SIDEWAYS'}`,
      orderbookVerdict:
        orderbookSummary?.summaryText ||
        (orderbookSummary?.liquidityBias
          ? `Orderbook ${orderbookSummary.liquidityBias} (Imbalance ${Number(orderbookSummary.imbalancePct || 0).toFixed(1)}%)`
          : 'Kedalaman pasar terverifikasi dari likuiditas publik.'),
      volumeVerdict: volumeTrendSummary,
      entryAnchorLabel:
        report.recommendedBot === 'AI_GRID_BOT'
          ? 'Batas Support/Resistance Grid (ATR)'
          : report.recommendedBot === 'AI_DCA_MARTINGALE'
            ? 'Zona Koreksi EMA20 & Support 1H'
            : report.recommendedBot === 'TREND_BREAKOUT'
              ? 'Struktur Retest Tren 4H & 1H'
              : 'Filter Proteksi Volatilitas & Berita',
      entryPrecisionReason: report.botRationale,
      readinessVerdict: action === 'WAIT' ? 'WAIT_CONFIRMATION' : 'READY',
    },
  };
}

export async function runQuantStrategyAnalysis(params: {
  symbol: string;
  category: BybitCategory;
  interval: BybitInterval;
  triggerReason?: AIStrategyRecommendation['triggerReason'];
  currentPrice: number;
  change24hPct?: number | null;
  recentCandles: Candle[];
  orderbookSummary?: {
    spreadPct?: number;
    imbalancePct?: number;
    liquidityBias?: string;
    summaryText?: string;
  };
  maxLeverage?: number;
  forceNewEntry?: boolean;
}): Promise<AIStrategyRecommendation> {
  const report = await generateLocalQuantAnalystReport({
    symbol: params.symbol,
    category: params.category,
    clientPrice: params.currentPrice,
    clientChange24hPct: params.change24hPct,
    clientCandles: params.recentCandles,
  });

  return buildStrategyFromQuantReport({
    report,
    primaryCandles: params.recentCandles,
    interval: params.interval,
    triggerReason: params.triggerReason || 'MANUAL',
    maxLeverage: params.maxLeverage ?? (params.category === 'spot' ? 1 : 25),
    orderbookSummary: params.orderbookSummary,
    forceDirectional: Boolean(params.forceNewEntry),
  });
}

export interface QuantDeepScanCandidateInput {
  symbol: string;
  category?: BybitCategory;
  lastPrice: number;
  price24hPcnt?: number;
  turnover24h?: number;
  fundingRate?: number;
  openInterestValue?: number;
}

export async function runQuantDeepScan(params: {
  candidates: QuantDeepScanCandidateInput[];
  interval: BybitInterval;
  maxToAdd: number;
  targetTp?: 'TP1' | 'TP2' | 'TP3';
}): Promise<{
  studiedCount: number;
  qualifiedCount: number;
  marketRegimeNote: string;
  globalHeadlines: AINewsHeadline[];
  selections: Array<{
    symbol: string;
    category: BybitCategory;
    lastPrice: number;
    preScore: number;
    strategy: AIStrategyRecommendation;
  }>;
  rejectedNotes: string[];
}> {
  const maxToAdd = Math.max(1, Math.min(3, Number(params.maxToAdd) || 2));
  const cleanCandidates = params.candidates
    .filter((c) => c && typeof c.symbol === 'string' && Number(c.lastPrice) > 0)
    .slice(0, 6);

  // Fetch cached global Macro RSS ONCE for all candidates (fast & Worker subrequest safe)
  const macroRss = await getCachedGlobalMacroRss();
  const globalHeadlines = mapSourcesToHeadlines(macroRss.sources, macroRss.sentiment);

  interface EvaluatedCandidate {
    symbol: string;
    category: BybitCategory;
    lastPrice: number;
    preScore: number;
    strategy: AIStrategyRecommendation;
    report: QuantAnalystReport;
  }

  const evaluated: EvaluatedCandidate[] = [];
  const rejectedNotes: string[] = [];

  for (let i = 0; i < cleanCandidates.length; i += 3) {
    const batch = cleanCandidates.slice(i, i + 3);
    const results = await Promise.allSettled(
      batch.map(async (c) => {
        const { symbol, baseCoin } = normalizeSymbolInput(c.symbol);
        const category: BybitCategory = c.category === 'spot' ? 'spot' : 'linear';

        // Hard upfront Wait & See gate: never enter extreme-volatility parabolic pumps/dumps (>= 15% 24h)
        const preAbsChg =
          typeof c.price24hPcnt === 'number' && Number.isFinite(c.price24hPcnt)
            ? Math.abs(c.price24hPcnt)
            : 0;
        if (preAbsChg >= 15) {
          rejectedNotes.push(
            `${symbol}: Wait & See (Volatilitas Ekstrem ${c.price24hPcnt! >= 0 ? '+' : ''}${c.price24hPcnt!.toFixed(1)}% 24j).`
          );
          return null;
        }

        const candleBundle = await fetchCompactCandlesForScan(symbol, category);
        if (candleBundle.candles15m.length < 25 && candleBundle.candles1h.length < 25) {
          return null;
        }

        const primaryCandles =
          candleBundle.candles15m.length >= 25 ? candleBundle.candles15m : candleBundle.candles1h;
        const livePrice =
          primaryCandles[primaryCandles.length - 1]?.close || Number(c.lastPrice);

        const marketBundle: MarketBundle = {
          quote: {
            ok: true,
            symbol,
            baseCoin,
            price: livePrice,
            change24hPct:
              typeof c.price24hPcnt === 'number' && Number.isFinite(c.price24hPcnt)
                ? c.price24hPcnt
                : null,
            volume24hUsd:
              typeof c.turnover24h === 'number' && Number.isFinite(c.turnover24h)
                ? c.turnover24h
                : null,
            high24h: null,
            low24h: null,
            source: candleBundle.source,
          },
          candles15m: candleBundle.candles15m,
          candles1h: candleBundle.candles1h,
          candles4h: candleBundle.candles4h,
          candles1d: [],
        };

        const coinNews = buildCoinNewsFromMacroCache(baseCoin, macroRss);
        const report = synthesizeQuantReportFromBundle({
          symbol,
          category,
          userNotes: '',
          hasChartImage: false,
          market: marketBundle,
          news: coinNews,
        });

        const strategy = buildStrategyFromQuantReport({
          report,
          primaryCandles,
          interval: params.interval,
          triggerReason: 'AUTO_CANDLE_CLOSE',
          maxLeverage: category === 'spot' ? 1 : 25,
          forceDirectional: false,
        });

        if (
          !report.isExecutable ||
          report.recommendedBot === 'WAIT_AND_SEE' ||
          report.marketCondition === 'EXTREME_VOLATILITY' ||
          (strategy.action !== 'LONG' && strategy.action !== 'SHORT')
        ) {
          rejectedNotes.push(
            `${symbol}: ${report.recommendedBotLabel} (${report.marketCondition.replace('_', ' ')} · R:R ${report.riskRewardLabel}).`
          );
          return null;
        }

        // Strict Anti-Minus Multi-TF, EMA Stretch, Volume, News & ML Alignment Gates
        const lvl15 = report.keyLevels.find((l) => l.timeframe === '15m');
        const lvl1h = report.keyLevels.find((l) => l.timeframe === '1H');
        const lvl4h = report.keyLevels.find((l) => l.timeframe === '4H');
        const snap15 = primaryCandles.length >= 20 ? computeIndicatorSnapshot(primaryCandles) : null;

        if (strategy.action === 'LONG') {
          if (lvl15?.trend === 'DOWNTREND' || lvl1h?.trend === 'DOWNTREND' || lvl4h?.trend === 'DOWNTREND') {
            rejectedNotes.push(`${symbol}: Wait & See (tren 15m/1H/4H belum selaras untuk LONG).`);
            return null;
          }
          if (report.sentiment === 'BEARISH') {
            rejectedNotes.push(`${symbol}: Wait & See (sentimen berita RSS Bearish berlawanan dengan LONG).`);
            return null;
          }
          if (lvl1h?.ema20 && lvl1h.atr14 && livePrice - lvl1h.ema20 > lvl1h.atr14 * 1.35) {
            rejectedNotes.push(`${symbol}: Wait & See (harga terlalu jauh di atas EMA20 1H, rawan koreksi).`);
            return null;
          }
          if (strategy.tvAiSignals && strategy.tvAiSignals.compositeScore <= -15) {
            rejectedNotes.push(`${symbol}: Wait & See (sinyal ML berlawanan dengan arah LONG).`);
            return null;
          }
        } else if (strategy.action === 'SHORT') {
          if (lvl15?.trend === 'UPTREND' || lvl1h?.trend === 'UPTREND' || lvl4h?.trend === 'UPTREND') {
            rejectedNotes.push(`${symbol}: Wait & See (tren 15m/1H/4H belum selaras untuk SHORT).`);
            return null;
          }
          if (report.sentiment === 'BULLISH') {
            rejectedNotes.push(`${symbol}: Wait & See (sentimen berita RSS Bullish berlawanan dengan SHORT).`);
            return null;
          }
          if (lvl1h?.ema20 && lvl1h.atr14 && lvl1h.ema20 - livePrice > lvl1h.atr14 * 1.35) {
            rejectedNotes.push(`${symbol}: Wait & See (harga terlalu jauh di bawah EMA20 1H, rawan pantulan).`);
            return null;
          }
          if (strategy.tvAiSignals && strategy.tvAiSignals.compositeScore >= 15) {
            rejectedNotes.push(`${symbol}: Wait & See (sinyal ML berlawanan dengan arah SHORT).`);
            return null;
          }
        }

        if (snap15?.volumeVerdict === 'WEAK') {
          rejectedNotes.push(`${symbol}: Wait & See (volume lemah, rawan false breakout).`);
          return null;
        }

        const conf = strategy.confluenceScore ?? strategy.confidence;
        if (conf < 70 || strategy.riskRewardRatio < 2.0) {
          rejectedNotes.push(
            `${symbol}: konfluensi Analis ${conf}% / R:R 1:${strategy.riskRewardRatio.toFixed(2)} belum memenuhi standar ketat (min 70% & 1:2).`
          );
          return null;
        }

        const mlBonus = Math.abs(strategy.tvAiSignals?.compositeScore ?? 0) * 0.2;
        const preScore = Math.round(conf + strategy.riskRewardRatio * 4 + mlBonus);

        return {
          symbol,
          category,
          lastPrice: livePrice,
          preScore,
          strategy,
          report,
        };
      })
    );

    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        evaluated.push(r.value);
      }
    }
  }

  evaluated.sort((a, b) => b.preScore - a.preScore);

  const selections = evaluated.slice(0, maxToAdd).map((item) => ({
    symbol: item.symbol,
    category: item.category,
    lastPrice: item.lastPrice,
    preScore: item.preScore,
    strategy: item.strategy,
  }));

  const sentimentId =
    macroRss.sentiment === 'BULLISH'
      ? 'Bullish'
      : macroRss.sentiment === 'BEARISH'
        ? 'Bearish'
        : 'Netral';

  const marketRegimeNote = `Otak Analis Kuantitatif (EMA20/50 · RSI14 · ATR14 · Swing S/R · RSS Makro ${sentimentId}${macroRss.hasHighImpactEvent ? ' · Event Besar Aktif' : ''}) memindai ${cleanCandidates.length} koin likuid dan meloloskan ${selections.length} setup berkonfluensi tinggi (R:R ≥ 1:2).`;

  return {
    studiedCount: cleanCandidates.length,
    qualifiedCount: evaluated.length,
    marketRegimeNote,
    globalHeadlines,
    selections,
    rejectedNotes: rejectedNotes.slice(0, 6),
  };
}

export async function runQuantMarketScreener(candidates: any[]): Promise<{
  marketRegimeNote: string;
  picks: Array<{
    symbol: string;
    category: BybitCategory;
    direction: 'LONG' | 'SHORT' | 'PANTAU';
    catalyst: string;
    reason: string;
    lastPrice: number;
    price24hPcnt: number;
  }>;
}> {
  const macroRss = await getCachedGlobalMacroRss();
  const sentimentId =
    macroRss.sentiment === 'BULLISH'
      ? 'Bullish'
      : macroRss.sentiment === 'BEARISH'
        ? 'Bearish'
        : 'Netral';

  const scored = candidates
    .filter((c) => c && typeof c.symbol === 'string' && Number(c.lastPrice) > 0)
    .slice(0, 24)
    .map((c) => {
      const chg = Number(c.price24hPcnt) || 0;
      const turn = Number(c.turnover24h) || 0;
      const fr = Number(c.fundingRate) || 0;
      const distH = Number(c.distFromHighPct) || 5;
      const distL = Number(c.distFromLowPct) || 5;
      const cat: BybitCategory =
        c.category === 'spot' || c.category === 'inverse' || c.category === 'option'
          ? c.category
          : 'linear';

      let score = Math.log10(Math.max(100_000, turn)) * 6;
      let direction: 'LONG' | 'SHORT' | 'PANTAU' = 'PANTAU';
      let catalyst = 'Struktur Likuiditas Sehat';
      let reason = '';

      if (distH <= 1.8 && chg >= 2 && chg <= 16) {
        direction = 'LONG';
        score += 22 + (macroRss.sentiment === 'BULLISH' ? 8 : 0);
        catalyst = 'Breakout High 24j';
        reason = `Harga mendekati High 24j (${distH.toFixed(1)}%) dengan kenaikan sehat +${chg.toFixed(1)}% dan likuiditas besar; selaras momentum tren.`;
      } else if (fr <= -0.025 && cat !== 'spot') {
        direction = 'LONG';
        score += 20;
        catalyst = 'Potensi Short Squeeze';
        reason = `Funding rate negatif dalam (${fr.toFixed(3)}%) membuka peluang pantulan short-squeeze dengan risiko terukur.`;
      } else if (distL <= 1.8 && chg <= -2.5 && chg >= -16) {
        direction = cat === 'spot' ? 'PANTAU' : 'SHORT';
        score += 18 + (macroRss.sentiment === 'BEARISH' ? 8 : 0);
        catalyst = 'Tekanan Low 24j';
        reason = `Harga menekan area Low 24j (${chg.toFixed(1)}%); pantau konfirmasi breakdown atau pantulan support ketat.`;
      } else if (fr >= 0.045 && cat !== 'spot' && chg >= 6) {
        direction = 'SHORT';
        score += 17;
        catalyst = 'Funding Panas / Overbought';
        reason = `Funding rate tinggi (${fr.toFixed(3)}%) setelah reli +${chg.toFixed(1)}%; rawan koreksi ambil untung jangka pendek.`;
      } else {
        score += Math.min(12, Math.abs(chg));
        catalyst = String(c.signalTag || 'Konsolidasi Aktif');
        reason = `Pergerakan ${chg >= 0 ? '+' : ''}${chg.toFixed(1)}% dengan volume 24j aktif; layak dipantau di menu Analis untuk konfirmasi EMA & RSI.`;
      }

      if (Math.abs(chg) > 25) {
        direction = 'PANTAU';
        score -= 10;
        catalyst = 'Volatilitas Ekstrem';
        reason = `Pergerakan 24j ekstrem (${chg.toFixed(1)}%); terapkan Wait & See sesuai disiplin manajemen risiko Analis.`;
      }

      return {
        score,
        symbol: String(c.symbol),
        category: cat,
        direction,
        catalyst,
        reason,
        lastPrice: Number(c.lastPrice) || 0,
        price24hPcnt: chg,
      };
    });

  scored.sort((a, b) => b.score - a.score);

  const picks = scored.slice(0, 5).map(({ score: _s, ...rest }) => rest);
  const marketRegimeNote = `Screener Analis Kuantitatif · Sentimen Makro RSS 72j: ${sentimentId}. ${macroRss.sentimentReason}`;

  return { marketRegimeNote, picks };
}
