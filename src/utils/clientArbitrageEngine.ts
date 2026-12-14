/**
 * Direct-Browser Cross-Exchange Arbitrage Engine (Public APIs with Browser CORS)
 * Used automatically when deployed as a static frontend (e.g. Cloudflare Workers/Pages)
 * without an Express /api/arbitrage/* proxy.
 *
 * Verified browser CORS exchanges (ticker + 20-level orderbook depth + public wallet APIs):
 * - Binance (data-api.binance.vision + binance public wallet API)
 * - Bybit   (api.bybit.com)
 * - OKX     (www.okx.com)
 * - Bitget  (api.bitget.com + public coins API)
 * - Gate.io (api.gateio.ws + public currencies API)
 * - HTX     (api.htx.com + public reference currencies API)
 */

export type ExchangeId =
  | 'binance'
  | 'bybit'
  | 'okx'
  | 'bitget'
  | 'kucoin'
  | 'gate'
  | 'htx'
  | 'mexc';

export interface BookLevel {
  price: number;
  qty: number;
}

export interface OrderbookDepth {
  exchange: ExchangeId;
  coin: string;
  asks: BookLevel[];
  bids: BookLevel[];
  fetchedAt: number;
}

export interface SharedTransferRoute {
  canonicalNetwork: string;
  buyNetworkLabel: string;
  sellNetworkLabel: string;
  buyWithdrawEnabled: boolean;
  sellDepositEnabled: boolean;
  withdrawFeeToken: number | null;
  withdrawFeeUsd: number | null;
  withdrawMinToken: number | null;
  confirmations: number | null;
}

export interface OrderbookQuantityMetrics {
  orderbookVerified: boolean;
  requiredTokenQty: number;
  buyAvailableQty: number;
  buyAvailableUsd: number;
  sellAvailableQty: number;
  sellAvailableUsd: number;
  maxProfitableTokenQty: number;
  maxProfitableUsd: number;
  executableTokenQty: number;
  executableCapitalUsd: number;
  vwapBuyPrice: number;
  vwapSellPrice: number;
  liquidityMatchPct: number;
  liquidityVerdict: 'CUKUP' | 'SEBAGIAN' | 'TERLALU_KECIL';
  meetsMinWithdraw: boolean | null;
  minWithdrawToken: number | null;
  liquidityNote: string;
}

export interface ArbitrageOpportunity {
  id: string;
  coin: string;
  symbol: string;
  buyExchange: ExchangeId;
  sellExchange: ExchangeId;
  buyAsk: number;
  sellBid: number;
  buyVolume24h: number;
  sellVolume24h: number;
  grossSpreadPct: number;
  buyTakerFeePct: number;
  sellTakerFeePct: number;
  tradingFeeTotalUsd: number;
  withdrawFeeToken: number | null;
  withdrawFeeUsd: number | null;
  netProfitUsd: number;
  netSpreadPct: number;
  transferStatus: 'VERIFIED_OPEN' | 'BLOCKED' | 'PARTIAL_UNVERIFIED';
  transferReason: string;
  buyCanWithdraw: boolean | null;
  sellCanDeposit: boolean | null;
  bestNetwork: SharedTransferRoute | null;
  matchingOpenNetworks: SharedTransferRoute[];
  exchangeCount: number;
  quantity: OrderbookQuantityMetrics;
}

export interface ExchangeHealthStatus {
  id: ExchangeId;
  name: string;
  ok: boolean;
  tickerCount: number;
  walletCoinsCount: number;
  hasPublicWalletStatus: boolean;
  hasPublicWithdrawFee: boolean;
  makerFeePct: number;
  takerFeePct: number;
  latencyMs: number;
  error?: string;
}

export interface TokenNetworkRow {
  canonicalNetwork: string;
  rawNetwork: string;
  displayName: string;
  depositEnabled: boolean | null;
  withdrawEnabled: boolean | null;
  withdrawFeeToken: number | null;
  withdrawFeeUsd: number | null;
  withdrawMinToken: number | null;
  confirmations: number | null;
}

export interface TokenExchangeMatrixRow {
  exchange: ExchangeId;
  exchangeName: string;
  symbol: string;
  bid: number | null;
  ask: number | null;
  bidQty: number | null;
  askQty: number | null;
  last: number | null;
  quoteVolume24h: number;
  makerFeePct: number;
  takerFeePct: number;
  hasPublicWalletStatus: boolean;
  hasPublicWithdrawFee: boolean;
  depositAllEnabled: boolean | null;
  withdrawAllEnabled: boolean | null;
  orderbookVerified: boolean;
  topAsks: BookLevel[];
  topBids: BookLevel[];
  networks: TokenNetworkRow[];
}

export interface TokenInspectResponse {
  coin: string;
  symbol: string;
  fetchedAt: number;
  referencePriceUsd: number;
  rows: TokenExchangeMatrixRow[];
  bestOpportunity: ArbitrageOpportunity | null;
}

export interface ClientArbitrageScanResult {
  ok: boolean;
  fetchedAt: number;
  mode: 'direct_browser';
  capitalUsdt: number;
  minVolumeUsd: number;
  maxSpreadPct: number;
  exchanges: ExchangeHealthStatus[];
  opportunities: ArbitrageOpportunity[];
  totalCoinsScanned: number;
}

interface ExchangeTickerQuote {
  exchange: ExchangeId;
  coin: string;
  symbol: string;
  bid: number;
  ask: number;
  bidQty: number;
  askQty: number;
  last: number;
  quoteVolume24h: number;
}

interface CoinNetworkInfo {
  rawNetwork: string;
  canonicalNetwork: string;
  displayName: string;
  depositEnabled: boolean | null;
  withdrawEnabled: boolean | null;
  withdrawFeeToken: number | null;
  withdrawMinToken: number | null;
  confirmations: number | null;
}

interface CoinWalletStatus {
  coin: string;
  depositAllEnabled: boolean | null;
  withdrawAllEnabled: boolean | null;
  networks: CoinNetworkInfo[];
}

interface ExchangeMeta {
  id: ExchangeId;
  name: string;
  makerFeePct: number;
  takerFeePct: number;
  hasPublicWalletStatus: boolean;
  hasPublicWithdrawFee: boolean;
  supportsBrowserCors: boolean;
}

const EXCHANGE_META: Record<ExchangeId, ExchangeMeta> = {
  binance: {
    id: 'binance',
    name: 'Binance',
    makerFeePct: 0.1,
    takerFeePct: 0.1,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    supportsBrowserCors: true,
  },
  bybit: {
    id: 'bybit',
    name: 'Bybit',
    makerFeePct: 0.1,
    takerFeePct: 0.1,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    supportsBrowserCors: true,
  },
  okx: {
    id: 'okx',
    name: 'OKX',
    makerFeePct: 0.08,
    takerFeePct: 0.1,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    supportsBrowserCors: true,
  },
  bitget: {
    id: 'bitget',
    name: 'Bitget',
    makerFeePct: 0.1,
    takerFeePct: 0.1,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    supportsBrowserCors: true,
  },
  kucoin: {
    id: 'kucoin',
    name: 'KuCoin',
    makerFeePct: 0.1,
    takerFeePct: 0.1,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    supportsBrowserCors: false,
  },
  gate: {
    id: 'gate',
    name: 'Gate.io',
    makerFeePct: 0.1,
    takerFeePct: 0.1,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: false,
    supportsBrowserCors: true,
  },
  htx: {
    id: 'htx',
    name: 'HTX',
    makerFeePct: 0.2,
    takerFeePct: 0.2,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    supportsBrowserCors: true,
  },
  mexc: {
    id: 'mexc',
    name: 'MEXC',
    makerFeePct: 0.0,
    takerFeePct: 0.05,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    supportsBrowserCors: false,
  },
};

const ALL_EXCHANGE_IDS: ExchangeId[] = [
  'binance',
  'bybit',
  'okx',
  'bitget',
  'kucoin',
  'gate',
  'htx',
  'mexc',
];

const EXCLUDED_COINS = new Set([
  'USDT',
  'USDC',
  'BUSD',
  'FDUSD',
  'TUSD',
  'USDP',
  'DAI',
  'USDE',
  'USD1',
  'PYUSD',
  'EUR',
  'TRY',
  'BRL',
  'GBP',
  'AEUR',
  'EURI',
  'PAXG',
  'XAUT',
]);

const TICKER_CACHE_TTL_MS = 2000;
const ORDERBOOK_CACHE_TTL_MS = 1800;
const WALLET_CACHE_TTL_MS = 10 * 60 * 1000;

let cachedTickersAt = 0;
let cachedTickersByExchange = new Map<ExchangeId, Map<string, ExchangeTickerQuote>>();
let cachedTickerHealth = new Map<
  ExchangeId,
  { ok: boolean; latencyMs: number; count: number; error?: string }
>();
let inFlightTickers: Promise<void> | null = null;

let cachedWalletsAt = 0;
let cachedWalletsByExchange = new Map<ExchangeId, Map<string, CoinWalletStatus>>();
let inFlightWallets: Promise<void> | null = null;

const orderbookCache = new Map<string, OrderbookDepth>();
const orderbookInFlight = new Map<string, Promise<OrderbookDepth | null>>();

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function nullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function sanitizeCoin(raw: string): string {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 16);
}

function isValidSpotCoin(coin: string): boolean {
  if (!coin || coin.length < 2 || coin.length > 14) return false;
  if (EXCLUDED_COINS.has(coin)) return false;
  if (/(3L|3S|5L|5S|2L|2S|UP|DOWN|BULL|BEAR)$/.test(coin) && coin.length > 4) return false;
  return true;
}

function normalizeNetworkName(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!clean) return 'UNKNOWN';

  if (['ERC20', 'ETH', 'ETHEREUM', 'ETHER'].includes(clean)) return 'ERC20';
  if (['TRC20', 'TRX', 'TRON'].includes(clean)) return 'TRC20';
  if (['BEP20', 'BSC', 'BNBSMARTCHAIN', 'BSCBEP20', 'BNB'].includes(clean)) return 'BEP20';
  if (['SOL', 'SOLANA', 'SPL'].includes(clean)) return 'SOL';
  if (['ARB', 'ARBITRUM', 'ARBITRUMONE', 'ARBONE', 'ARBEVM'].includes(clean)) return 'ARBITRUM';
  if (['OP', 'OPTIMISM', 'OPMAINNET', 'OPTIMISTIC'].includes(clean)) return 'OPTIMISM';
  if (['MATIC', 'POLYGON', 'POL', 'POLYGONPOS'].includes(clean)) return 'POLYGON';
  if (['BASE', 'BASEMAINNET', 'BASEEVM'].includes(clean)) return 'BASE';
  if (['AVAXC', 'AVAXCCHAIN', 'CAVAX', 'AVALANCHECCHAIN', 'AVAX'].includes(clean)) return 'AVAXC';
  if (['TON', 'TONCOIN', 'THEOPENNETWORK'].includes(clean)) return 'TON';
  if (['BTC', 'BITCOIN'].includes(clean)) return 'BTC';
  if (['XRP', 'RIPPLE'].includes(clean)) return 'XRP';
  if (['ADA', 'CARDANO'].includes(clean)) return 'ADA';
  if (['SUI', 'SUINETWORK'].includes(clean)) return 'SUI';
  if (['APT', 'APTOS'].includes(clean)) return 'APTOS';
  if (['NEAR', 'NEARPROTOCOL'].includes(clean)) return 'NEAR';
  if (['DOGE', 'DOGECOIN'].includes(clean)) return 'DOGE';
  if (['LTC', 'LITECOIN'].includes(clean)) return 'LTC';
  if (['DOT', 'POLKADOT', 'STATEMINT', 'ASSETHUBDOT'].includes(clean)) return 'DOT';
  if (['ATOM', 'COSMOS'].includes(clean)) return 'ATOM';
  if (['ALGO', 'ALGORAND'].includes(clean)) return 'ALGO';
  if (['XLM', 'STELLAR'].includes(clean)) return 'XLM';
  if (['SEI', 'SEIEVM'].includes(clean)) return 'SEI';
  if (['ZKSYNC', 'ZKSYNCERA', 'ERA'].includes(clean)) return 'ZKSYNC';
  if (['LINEA'].includes(clean)) return 'LINEA';
  if (['MANTLE', 'MNT'].includes(clean)) return 'MANTLE';
  if (['CELO'].includes(clean)) return 'CELO';
  if (['FTM', 'FANTOM', 'SONIC'].includes(clean)) return 'FTM';
  if (['HECO'].includes(clean)) return 'HECO';
  if (['KCC'].includes(clean)) return 'KCC';
  if (['OKTC', 'OKC', 'X1'].includes(clean)) return 'OKTC';
  if (['KLAY', 'KAIA'].includes(clean)) return 'KAIA';
  if (['BCH', 'BITCOINCASH'].includes(clean)) return 'BCH';
  if (['ETC', 'ETHEREUMCLASSIC'].includes(clean)) return 'ETC';
  if (['FIL', 'FILECOIN'].includes(clean)) return 'FIL';
  if (['ICP', 'INTERNETCOMPUTER'].includes(clean)) return 'ICP';
  if (['HBAR', 'HEDERA'].includes(clean)) return 'HBAR';
  if (['EOS'].includes(clean)) return 'EOS';
  if (['VET', 'VECHAIN'].includes(clean)) return 'VET';
  if (['FLOW'].includes(clean)) return 'FLOW';
  if (['STX', 'STACKS'].includes(clean)) return 'STX';
  if (['INJ', 'INJECTIVE'].includes(clean)) return 'INJ';
  if (['TIA', 'CELESTIA'].includes(clean)) return 'TIA';
  if (['KAS', 'KASPA'].includes(clean)) return 'KAS';
  if (['BERA', 'BERACHAIN'].includes(clean)) return 'BERA';

  return clean;
}

async function fetchJsonDirect<T>(url: string, timeoutMs = 6000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

function parseBookLevels(raw: unknown, sortDir: 'asc' | 'desc'): BookLevel[] {
  if (!Array.isArray(raw)) return [];
  const levels: BookLevel[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = num(row[0]);
    const qty = num(row[1]);
    if (price > 0 && qty > 0) levels.push({ price, qty });
  }
  levels.sort((a, b) => (sortDir === 'asc' ? a.price - b.price : b.price - a.price));
  return levels.slice(0, 20);
}

// ---------- Direct Browser Ticker Fetchers (CORS Verified) ----------

async function fetchBinanceTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const rows = await fetchJsonDirect<any[]>(
    'https://data-api.binance.vision/api/v3/ticker/24hr',
    7500
  );
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const sym = String(r.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.bidPrice);
    const ask = num(r.askPrice);
    const last = num(r.lastPrice);
    if (bid <= 0 || ask <= 0 || ask < bid * 0.5) continue;
    map.set(coin, {
      exchange: 'binance',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: num(r.bidQty),
      askQty: num(r.askQty),
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.quoteVolume),
    });
  }
  return map;
}

async function fetchBybitTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const json = await fetchJsonDirect<any>(
    'https://api.bybit.com/v5/market/tickers?category=spot',
    7000
  );
  const rows = json?.result?.list;
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const sym = String(r.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.bid1Price);
    const ask = num(r.ask1Price);
    const last = num(r.lastPrice);
    if (bid <= 0 || ask <= 0) continue;
    map.set(coin, {
      exchange: 'bybit',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: num(r.bid1Size),
      askQty: num(r.ask1Size),
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.turnover24h),
    });
  }
  return map;
}

async function fetchOkxTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const json = await fetchJsonDirect<any>(
    'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
    7000
  );
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const instId = String(r.instId || '');
    if (!instId.endsWith('-USDT')) continue;
    const coin = instId.slice(0, -5);
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.bidPx);
    const ask = num(r.askPx);
    const last = num(r.last);
    if (bid <= 0 || ask <= 0) continue;
    map.set(coin, {
      exchange: 'okx',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: num(r.bidSz),
      askQty: num(r.askSz),
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.volCcy24h),
    });
  }
  return map;
}

async function fetchBitgetTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const json = await fetchJsonDirect<any>(
    'https://api.bitget.com/api/v2/spot/market/tickers',
    7000
  );
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const sym = String(r.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.bidPr);
    const ask = num(r.askPr);
    const last = num(r.lastPr);
    if (bid <= 0 || ask <= 0) continue;
    map.set(coin, {
      exchange: 'bitget',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: num(r.bidSz),
      askQty: num(r.askSz),
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.usdtVolume || r.quoteVolume),
    });
  }
  return map;
}

async function fetchGateTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const rows = await fetchJsonDirect<any[]>(
    'https://api.gateio.ws/api/v4/spot/tickers',
    7500
  );
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const pair = String(r.currency_pair || '');
    if (!pair.endsWith('_USDT')) continue;
    const coin = pair.slice(0, -5);
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.highest_bid);
    const ask = num(r.lowest_ask);
    const last = num(r.last);
    if (bid <= 0 || ask <= 0) continue;
    map.set(coin, {
      exchange: 'gate',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: 0,
      askQty: 0,
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.quote_volume),
    });
  }
  return map;
}

async function fetchHtxTickers(): Promise<Map<string, ExchangeTickerQuote>> {
  const map = new Map<string, ExchangeTickerQuote>();
  const json = await fetchJsonDirect<any>('https://api.htx.com/market/tickers', 7500);
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const r of rows) {
    const symLower = String(r.symbol || '').toLowerCase();
    if (!symLower.endsWith('usdt')) continue;
    const coin = symLower.slice(0, -4).toUpperCase();
    if (!isValidSpotCoin(coin)) continue;
    const bid = num(r.bid);
    const ask = num(r.ask);
    const last = num(r.close);
    if (bid <= 0 || ask <= 0) continue;
    map.set(coin, {
      exchange: 'htx',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: num(r.bidSize),
      askQty: num(r.askSize),
      last: last || (bid + ask) / 2,
      quoteVolume24h: num(r.vol),
    });
  }
  return map;
}

// ---------- Direct Browser 20-Level Orderbook Depth ----------

async function fetchDirectOrderbook(
  exchange: ExchangeId,
  rawCoin: string,
  forceRefresh = false
): Promise<OrderbookDepth | null> {
  if (!EXCHANGE_META[exchange].supportsBrowserCors) return null;
  const coin = sanitizeCoin(rawCoin);
  if (!coin) return null;
  const key = `${exchange}:${coin}`;
  const now = Date.now();
  const cached = orderbookCache.get(key);
  if (!forceRefresh && cached && now - cached.fetchedAt < ORDERBOOK_CACHE_TTL_MS) {
    return cached;
  }
  const existing = orderbookInFlight.get(key);
  if (existing) return existing;

  const job = (async (): Promise<OrderbookDepth | null> => {
    try {
      let asks: BookLevel[] = [];
      let bids: BookLevel[] = [];

      if (exchange === 'binance') {
        const j = await fetchJsonDirect<any>(
          `https://data-api.binance.vision/api/v3/depth?symbol=${coin}USDT&limit=20`,
          4000
        );
        asks = parseBookLevels(j?.asks, 'asc');
        bids = parseBookLevels(j?.bids, 'desc');
      } else if (exchange === 'bybit') {
        const j = await fetchJsonDirect<any>(
          `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${coin}USDT&limit=20`,
          4000
        );
        asks = parseBookLevels(j?.result?.a, 'asc');
        bids = parseBookLevels(j?.result?.b, 'desc');
      } else if (exchange === 'okx') {
        const j = await fetchJsonDirect<any>(
          `https://www.okx.com/api/v5/market/books?instId=${coin}-USDT&sz=20`,
          4000
        );
        const book = Array.isArray(j?.data) ? j.data[0] : null;
        asks = parseBookLevels(book?.asks, 'asc');
        bids = parseBookLevels(book?.bids, 'desc');
      } else if (exchange === 'bitget') {
        const j = await fetchJsonDirect<any>(
          `https://api.bitget.com/api/v2/spot/market/orderbook?symbol=${coin}USDT&type=step0&limit=20`,
          4000
        );
        asks = parseBookLevels(j?.data?.asks, 'asc');
        bids = parseBookLevels(j?.data?.bids, 'desc');
      } else if (exchange === 'gate') {
        const j = await fetchJsonDirect<any>(
          `https://api.gateio.ws/api/v4/spot/order_book?currency_pair=${coin}_USDT&limit=20`,
          4000
        );
        asks = parseBookLevels(j?.asks, 'asc');
        bids = parseBookLevels(j?.bids, 'desc');
      } else if (exchange === 'htx') {
        const j = await fetchJsonDirect<any>(
          `https://api.htx.com/market/depth?symbol=${coin.toLowerCase()}usdt&type=step0&depth=20`,
          4000
        );
        asks = parseBookLevels(j?.tick?.asks, 'asc');
        bids = parseBookLevels(j?.tick?.bids, 'desc');
      }

      if (asks.length === 0 && bids.length === 0) return null;
      const result: OrderbookDepth = { exchange, coin, asks, bids, fetchedAt: Date.now() };
      orderbookCache.set(key, result);
      return result;
    } catch {
      return null;
    } finally {
      orderbookInFlight.delete(key);
    }
  })();

  orderbookInFlight.set(key, job);
  return job;
}

// ---------- Direct Browser Public Wallet Status & Network Fees ----------

async function fetchBinanceWallets(): Promise<Map<string, CoinWalletStatus>> {
  const map = new Map<string, CoinWalletStatus>();
  const json = await fetchJsonDirect<any>(
    'https://www.binance.com/bapi/capital/v1/public/capital/getNetworkCoinAll',
    9000
  );
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const item of rows) {
    const coin = String(item.coin || '').toUpperCase();
    if (!coin) continue;
    const netList = Array.isArray(item.networkList) ? item.networkList : [];
    const networks: CoinNetworkInfo[] = netList.map((n: any) => ({
      rawNetwork: String(n.network || ''),
      canonicalNetwork: normalizeNetworkName(String(n.network || '')),
      displayName: String(n.name || n.network || ''),
      depositEnabled: Boolean(n.depositEnable),
      withdrawEnabled: Boolean(n.withdrawEnable),
      withdrawFeeToken: nullableNum(n.withdrawFee),
      withdrawMinToken: nullableNum(n.withdrawMin),
      confirmations: nullableNum(n.minConfirm),
    }));
    map.set(coin, {
      coin,
      depositAllEnabled:
        typeof item.depositAllEnable === 'boolean'
          ? item.depositAllEnable
          : networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled:
        typeof item.withdrawAllEnable === 'boolean'
          ? item.withdrawAllEnable
          : networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function fetchBitgetWallets(): Promise<Map<string, CoinWalletStatus>> {
  const map = new Map<string, CoinWalletStatus>();
  const json = await fetchJsonDirect<any>(
    'https://api.bitget.com/api/v2/spot/public/coins',
    9000
  );
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const item of rows) {
    const coin = String(item.coin || '').toUpperCase();
    if (!coin) continue;
    const chains = Array.isArray(item.chains) ? item.chains : [];
    const networks: CoinNetworkInfo[] = chains.map((c: any) => ({
      rawNetwork: String(c.chain || ''),
      canonicalNetwork: normalizeNetworkName(String(c.chain || '')),
      displayName: String(c.chain || ''),
      depositEnabled: String(c.rechargeable) === 'true',
      withdrawEnabled: String(c.withdrawable) === 'true',
      withdrawFeeToken: nullableNum(c.withdrawFee),
      withdrawMinToken: nullableNum(c.minWithdrawAmount),
      confirmations: nullableNum(c.depositConfirm),
    }));
    map.set(coin, {
      coin,
      depositAllEnabled: networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled: networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function fetchGateWallets(): Promise<Map<string, CoinWalletStatus>> {
  const map = new Map<string, CoinWalletStatus>();
  const rows = await fetchJsonDirect<any[]>(
    'https://api.gateio.ws/api/v4/spot/currencies',
    9000
  );
  if (!Array.isArray(rows)) return map;
  for (const item of rows) {
    const rawCur = String(item.currency || '').toUpperCase();
    const coin = rawCur.split('_')[0];
    if (!coin) continue;
    const delisted = Boolean(item.delisted);
    const depositDisabled = Boolean(item.deposit_disabled) || delisted;
    const withdrawDisabled = Boolean(item.withdraw_disabled) || delisted;

    const chains = Array.isArray(item.chains) ? item.chains : [];
    const existing = map.get(coin) || {
      coin,
      depositAllEnabled: false,
      withdrawAllEnabled: false,
      networks: [],
    };

    if (chains.length > 0) {
      for (const c of chains) {
        const depOn = !depositDisabled && !Boolean(c.deposit_disabled);
        const wdrOn = !withdrawDisabled && !Boolean(c.withdraw_disabled);
        const rawNet = String(c.name || item.chain || '');
        existing.networks.push({
          rawNetwork: rawNet,
          canonicalNetwork: normalizeNetworkName(rawNet),
          displayName: rawNet,
          depositEnabled: depOn,
          withdrawEnabled: wdrOn,
          withdrawFeeToken: null,
          withdrawMinToken: null,
          confirmations: null,
        });
      }
    } else if (item.chain) {
      const rawNet = String(item.chain);
      existing.networks.push({
        rawNetwork: rawNet,
        canonicalNetwork: normalizeNetworkName(rawNet),
        displayName: rawNet,
        depositEnabled: !depositDisabled,
        withdrawEnabled: !withdrawDisabled,
        withdrawFeeToken: null,
        withdrawMinToken: null,
        confirmations: null,
      });
    }

    existing.depositAllEnabled = existing.networks.some((n) => n.depositEnabled === true);
    existing.withdrawAllEnabled = existing.networks.some((n) => n.withdrawEnabled === true);
    map.set(coin, existing);
  }
  return map;
}

async function fetchHtxWallets(): Promise<Map<string, CoinWalletStatus>> {
  const map = new Map<string, CoinWalletStatus>();
  const json = await fetchJsonDirect<any>(
    'https://api.htx.com/v2/reference/currencies',
    9000
  );
  const rows = json?.data;
  if (!Array.isArray(rows)) return map;
  for (const item of rows) {
    const coin = String(item.currency || '').toUpperCase();
    if (!coin) continue;
    const chains = Array.isArray(item.chains) ? item.chains : [];
    const networks: CoinNetworkInfo[] = chains.map((c: any) => ({
      rawNetwork: String(c.displayName || c.chain || ''),
      canonicalNetwork: normalizeNetworkName(
        String(c.baseChainProtocol || c.displayName || c.chain || '')
      ),
      displayName: String(c.displayName || c.chain || ''),
      depositEnabled: String(c.depositStatus).toLowerCase() === 'allowed',
      withdrawEnabled: String(c.withdrawStatus).toLowerCase() === 'allowed',
      withdrawFeeToken: nullableNum(c.transactFeeWithdraw),
      withdrawMinToken: nullableNum(c.minWithdrawAmt),
      confirmations: nullableNum(c.numOfConfirmations),
    }));
    map.set(coin, {
      coin,
      depositAllEnabled: networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled: networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function ensureTickersFresh(forceRefresh = false): Promise<void> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedTickersByExchange.size > 0 &&
    now - cachedTickersAt < TICKER_CACHE_TTL_MS
  ) {
    return;
  }
  if (inFlightTickers) return inFlightTickers;

  inFlightTickers = (async () => {
    const jobs: { id: ExchangeId; fn: () => Promise<Map<string, ExchangeTickerQuote>> }[] = [
      { id: 'binance', fn: fetchBinanceTickers },
      { id: 'bybit', fn: fetchBybitTickers },
      { id: 'okx', fn: fetchOkxTickers },
      { id: 'bitget', fn: fetchBitgetTickers },
      { id: 'gate', fn: fetchGateTickers },
      { id: 'htx', fn: fetchHtxTickers },
    ];

    await Promise.all(
      jobs.map(async (job) => {
        const started = Date.now();
        try {
          const quotes = await job.fn();
          cachedTickersByExchange.set(job.id, quotes);
          cachedTickerHealth.set(job.id, {
            ok: quotes.size > 0,
            latencyMs: Date.now() - started,
            count: quotes.size,
            error: quotes.size === 0 ? 'Data ticker kosong' : undefined,
          });
        } catch (err) {
          cachedTickerHealth.set(job.id, {
            ok: cachedTickersByExchange.has(job.id),
            latencyMs: Date.now() - started,
            count: cachedTickersByExchange.get(job.id)?.size ?? 0,
            error: err instanceof Error ? err.message : 'Gagal terhubung',
          });
        }
      })
    );

    // Mark proxy-only exchanges clearly in direct browser mode
    for (const proxyId of ['kucoin', 'mexc'] as ExchangeId[]) {
      cachedTickerHealth.set(proxyId, {
        ok: false,
        latencyMs: 0,
        count: 0,
        error: 'Butuh server proxy (CORS)',
      });
    }

    cachedTickersAt = Date.now();
    inFlightTickers = null;
  })();

  return inFlightTickers;
}

async function ensureWalletsFresh(forceRefresh = false): Promise<void> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedWalletsByExchange.size > 0 &&
    now - cachedWalletsAt < WALLET_CACHE_TTL_MS
  ) {
    return;
  }
  if (inFlightWallets) return inFlightWallets;

  inFlightWallets = (async () => {
    const jobs: { id: ExchangeId; fn: () => Promise<Map<string, CoinWalletStatus>> }[] = [
      { id: 'binance', fn: fetchBinanceWallets },
      { id: 'bitget', fn: fetchBitgetWallets },
      { id: 'gate', fn: fetchGateWallets },
      { id: 'htx', fn: fetchHtxWallets },
    ];
    await Promise.all(
      jobs.map(async (job) => {
        try {
          const w = await job.fn();
          if (w.size > 0) cachedWalletsByExchange.set(job.id, w);
        } catch {
          // keep previous cache
        }
      })
    );
    cachedWalletsAt = Date.now();
    inFlightWallets = null;
  })();

  return inFlightWallets;
}

// ---------- Orderbook Depth Walking & Transfer Matching ----------

function simulateFromOrderbooks(params: {
  buyQuote: ExchangeTickerQuote;
  sellQuote: ExchangeTickerQuote;
  buyBook: OrderbookDepth | null;
  sellBook: OrderbookDepth | null;
  buyTakerFeeRate: number;
  sellTakerFeeRate: number;
  capitalUsdt: number;
  targetTokenQty?: number;
  minWithdrawToken: number | null;
}): {
  quantity: OrderbookQuantityMetrics;
  grossSpreadPct: number;
  tradingFeeTotalUsd: number;
  grossProfitUsd: number;
} {
  const {
    buyQuote,
    sellQuote,
    buyBook,
    sellBook,
    buyTakerFeeRate,
    sellTakerFeeRate,
    capitalUsdt,
    targetTokenQty,
    minWithdrawToken,
  } = params;

  const hasVerifiedBooks =
    Boolean(buyBook && buyBook.asks.length > 0) &&
    Boolean(sellBook && sellBook.bids.length > 0);

  const asks: BookLevel[] =
    buyBook && buyBook.asks.length > 0
      ? buyBook.asks.map((l) => ({ ...l }))
      : [{ price: buyQuote.ask, qty: buyQuote.askQty > 0 ? buyQuote.askQty : 0 }];

  const bids: BookLevel[] =
    sellBook && sellBook.bids.length > 0
      ? sellBook.bids.map((l) => ({ ...l }))
      : [{ price: sellQuote.bid, qty: sellQuote.bidQty > 0 ? sellQuote.bidQty : 0 }];

  const topAsk = asks[0]?.price || buyQuote.ask;
  const topBid = bids[0]?.price || sellQuote.bid;
  const requiredTokenQty =
    targetTokenQty && targetTokenQty > 0
      ? targetTokenQty
      : topAsk > 0
        ? capitalUsdt / topAsk
        : 0;

  let buyAvailableQty = 0;
  let buyAvailableUsd = 0;
  for (const a of asks) {
    buyAvailableQty += a.qty;
    buyAvailableUsd += a.qty * a.price;
  }

  let sellAvailableQty = 0;
  let sellAvailableUsd = 0;
  for (const b of bids) {
    sellAvailableQty += b.qty;
    sellAvailableUsd += b.qty * b.price;
  }

  let ai = 0;
  let bi = 0;
  let askRem = asks[0]?.qty ?? 0;
  let bidRem = bids[0]?.qty ?? 0;

  let maxProfitableTokenQty = 0;
  let maxProfitableUsd = 0;
  let execQty = 0;
  let execBuyCost = 0;
  let execSellProceeds = 0;

  while (ai < asks.length && bi < bids.length) {
    if (askRem <= 1e-12) {
      ai++;
      askRem = asks[ai]?.qty ?? 0;
      continue;
    }
    if (bidRem <= 1e-12) {
      bi++;
      bidRem = bids[bi]?.qty ?? 0;
      continue;
    }

    const askPx = asks[ai].price;
    const bidPx = bids[bi].price;
    const netSpreadUnit = bidPx * (1 - sellTakerFeeRate) - askPx * (1 + buyTakerFeeRate);
    if (netSpreadUnit <= 0) break;

    const matched = Math.min(askRem, bidRem);
    maxProfitableTokenQty += matched;
    maxProfitableUsd += matched * askPx;

    if (execQty < requiredTokenQty - 1e-12) {
      const takeForUser = Math.min(matched, requiredTokenQty - execQty);
      execQty += takeForUser;
      execBuyCost += takeForUser * askPx;
      execSellProceeds += takeForUser * bidPx;
    }

    askRem -= matched;
    bidRem -= matched;
  }

  const vwapBuyPrice = execQty > 0 ? execBuyCost / execQty : topAsk;
  const vwapSellPrice = execQty > 0 ? execSellProceeds / execQty : topBid;

  const liquidityMatchPct =
    requiredTokenQty > 0 ? Math.min(100, (execQty / requiredTokenQty) * 100) : 0;

  let liquidityVerdict: OrderbookQuantityMetrics['liquidityVerdict'];
  if (!hasVerifiedBooks && buyAvailableQty <= 0 && sellAvailableQty <= 0) {
    liquidityVerdict = 'SEBAGIAN';
  } else if (liquidityMatchPct >= 95) {
    liquidityVerdict = 'CUKUP';
  } else if (liquidityMatchPct >= 25 && execBuyCost >= 25) {
    liquidityVerdict = 'SEBAGIAN';
  } else {
    liquidityVerdict = 'TERLALU_KECIL';
  }

  const meetsMinWithdraw =
    minWithdrawToken !== null && minWithdrawToken > 0
      ? execQty >= minWithdrawToken
      : null;

  let liquidityNote: string;
  if (!hasVerifiedBooks) {
    liquidityNote = 'Estimasi dari top-of-book live; klik koin untuk cek kedalaman 20-level penuh.';
  } else if (execQty <= 0) {
    liquidityNote = 'Spread di orderbook live sudah tidak menutupi biaya fee trading.';
  } else if (meetsMinWithdraw === false && minWithdrawToken !== null) {
    liquidityNote = `Jumlah token bisa dieksekusi di bawah minimal penarikan bursa (${minWithdrawToken}).`;
  } else if (liquidityVerdict === 'CUKUP') {
    liquidityNote = 'Likuiditas orderbook 20-level mencukupi 100% target token Anda.';
  } else if (liquidityVerdict === 'SEBAGIAN') {
    liquidityNote = `Orderbook profit hanya menampung ${liquidityMatchPct.toFixed(0)}% dari target ($${execBuyCost.toFixed(0)} dari $${capitalUsdt.toFixed(0)}).`;
  } else {
    liquidityNote = `Volume token di orderbook terlalu kecil ($${execBuyCost.toFixed(0)} / ${liquidityMatchPct.toFixed(0)}%), rawan slippage.`;
  }

  const grossSpreadPct =
    vwapBuyPrice > 0 ? ((vwapSellPrice - vwapBuyPrice) / vwapBuyPrice) * 100 : 0;
  const effectiveCapital = hasVerifiedBooks ? execBuyCost : capitalUsdt;
  const tradingFeeTotalUsd =
    effectiveCapital * buyTakerFeeRate +
    (hasVerifiedBooks ? execSellProceeds : capitalUsdt * (topBid / topAsk)) * sellTakerFeeRate;
  const grossProfitUsd = hasVerifiedBooks
    ? execSellProceeds - execBuyCost
    : capitalUsdt * ((topBid - topAsk) / topAsk);

  return {
    quantity: {
      orderbookVerified: hasVerifiedBooks,
      requiredTokenQty,
      buyAvailableQty,
      buyAvailableUsd: Number(buyAvailableUsd.toFixed(2)),
      sellAvailableQty,
      sellAvailableUsd: Number(sellAvailableUsd.toFixed(2)),
      maxProfitableTokenQty,
      maxProfitableUsd: Number(maxProfitableUsd.toFixed(2)),
      executableTokenQty: hasVerifiedBooks ? execQty : Math.min(requiredTokenQty, buyAvailableQty || requiredTokenQty),
      executableCapitalUsd: Number(effectiveCapital.toFixed(2)),
      vwapBuyPrice,
      vwapSellPrice,
      liquidityMatchPct: Number(liquidityMatchPct.toFixed(1)),
      liquidityVerdict,
      meetsMinWithdraw,
      minWithdrawToken,
      liquidityNote,
    },
    grossSpreadPct: Number(grossSpreadPct.toFixed(3)),
    tradingFeeTotalUsd: Number(tradingFeeTotalUsd.toFixed(4)),
    grossProfitUsd,
  };
}

function evaluateTransferStatus(
  coin: string,
  buyExchange: ExchangeId,
  sellExchange: ExchangeId,
  refPriceUsd: number
): {
  transferStatus: 'VERIFIED_OPEN' | 'BLOCKED' | 'PARTIAL_UNVERIFIED';
  transferReason: string;
  buyCanWithdraw: boolean | null;
  sellCanDeposit: boolean | null;
  bestNetwork: SharedTransferRoute | null;
  matchingOpenNetworks: SharedTransferRoute[];
} {
  const buyMeta = EXCHANGE_META[buyExchange];
  const sellMeta = EXCHANGE_META[sellExchange];
  const buyWallet = cachedWalletsByExchange.get(buyExchange)?.get(coin) ?? null;
  const sellWallet = cachedWalletsByExchange.get(sellExchange)?.get(coin) ?? null;

  const buyCanWithdraw = buyWallet
    ? buyWallet.networks.some((n) => n.withdrawEnabled === true)
    : null;
  const sellCanDeposit = sellWallet
    ? sellWallet.networks.some((n) => n.depositEnabled === true)
    : null;

  if (buyCanWithdraw === false && sellCanDeposit === false) {
    return {
      transferStatus: 'BLOCKED',
      transferReason: `Kirim di ${buyMeta.name} & Terima di ${sellMeta.name} sedang tutup`,
      buyCanWithdraw,
      sellCanDeposit,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }
  if (buyCanWithdraw === false) {
    return {
      transferStatus: 'BLOCKED',
      transferReason: `Penarikan (Kirim) ${coin} di ${buyMeta.name} sedang tutup`,
      buyCanWithdraw,
      sellCanDeposit,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }
  if (sellCanDeposit === false) {
    return {
      transferStatus: 'BLOCKED',
      transferReason: `Deposit (Terima) ${coin} di ${sellMeta.name} sedang tutup`,
      buyCanWithdraw,
      sellCanDeposit,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }

  if (buyWallet && sellWallet) {
    const buyOpen = buyWallet.networks.filter((n) => n.withdrawEnabled === true);
    const sellOpenMap = new Map<string, CoinNetworkInfo>();
    for (const n of sellWallet.networks) {
      if (n.depositEnabled === true && !sellOpenMap.has(n.canonicalNetwork)) {
        sellOpenMap.set(n.canonicalNetwork, n);
      }
    }

    const matches: SharedTransferRoute[] = [];
    for (const bNet of buyOpen) {
      const sNet = sellOpenMap.get(bNet.canonicalNetwork);
      if (!sNet) continue;
      const feeUsd =
        bNet.withdrawFeeToken !== null && refPriceUsd > 0
          ? bNet.withdrawFeeToken * refPriceUsd
          : null;
      matches.push({
        canonicalNetwork: bNet.canonicalNetwork,
        buyNetworkLabel: bNet.displayName || bNet.rawNetwork,
        sellNetworkLabel: sNet.displayName || sNet.rawNetwork,
        buyWithdrawEnabled: true,
        sellDepositEnabled: true,
        withdrawFeeToken: bNet.withdrawFeeToken,
        withdrawFeeUsd: feeUsd,
        withdrawMinToken: bNet.withdrawMinToken,
        confirmations: sNet.confirmations ?? bNet.confirmations,
      });
    }

    matches.sort((a, b) => {
      const fa = a.withdrawFeeUsd ?? Number.POSITIVE_INFINITY;
      const fb = b.withdrawFeeUsd ?? Number.POSITIVE_INFINITY;
      return fa - fb;
    });

    if (matches.length > 0) {
      return {
        transferStatus: 'VERIFIED_OPEN',
        transferReason: `${matches.length} jaringan cocok aktif (${matches[0].canonicalNetwork})`,
        buyCanWithdraw: true,
        sellCanDeposit: true,
        bestNetwork: matches[0],
        matchingOpenNetworks: matches,
      };
    }

    return {
      transferStatus: 'BLOCKED',
      transferReason: `Tidak ada jaringan sama yang aktif antara ${buyMeta.name} & ${sellMeta.name}`,
      buyCanWithdraw: true,
      sellCanDeposit: true,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }

  let bestBuyOnly: SharedTransferRoute | null = null;
  if (buyWallet) {
    const openBuy = buyWallet.networks
      .filter((n) => n.withdrawEnabled === true)
      .sort((a, b) => (a.withdrawFeeToken ?? 1e12) - (b.withdrawFeeToken ?? 1e12));
    if (openBuy.length > 0) {
      const b = openBuy[0];
      bestBuyOnly = {
        canonicalNetwork: b.canonicalNetwork,
        buyNetworkLabel: b.displayName || b.rawNetwork,
        sellNetworkLabel: 'Perlu cek di bursa tujuan',
        buyWithdrawEnabled: true,
        sellDepositEnabled: false,
        withdrawFeeToken: b.withdrawFeeToken,
        withdrawFeeUsd:
          b.withdrawFeeToken !== null && refPriceUsd > 0 ? b.withdrawFeeToken * refPriceUsd : null,
        withdrawMinToken: b.withdrawMinToken,
        confirmations: b.confirmations,
      };
    }
  }

  const missingNames: string[] = [];
  if (!buyMeta.hasPublicWalletStatus) missingNames.push(buyMeta.name);
  if (!sellMeta.hasPublicWalletStatus) missingNames.push(sellMeta.name);

  return {
    transferStatus: 'PARTIAL_UNVERIFIED',
    transferReason:
      missingNames.length > 0
        ? `Cek manual status wallet di ${missingNames.join(' & ')}`
        : 'Status jaringan sebagian belum tersedia di API publik',
    buyCanWithdraw,
    sellCanDeposit,
    bestNetwork: bestBuyOnly,
    matchingOpenNetworks: [],
  };
}

function buildOpportunity(params: {
  coin: string;
  buyQuote: ExchangeTickerQuote;
  sellQuote: ExchangeTickerQuote;
  buyBook: OrderbookDepth | null;
  sellBook: OrderbookDepth | null;
  capitalUsdt: number;
  targetTokenQty?: number;
  exchangeCount: number;
}): ArbitrageOpportunity {
  const {
    coin,
    buyQuote,
    sellQuote,
    buyBook,
    sellBook,
    capitalUsdt,
    targetTokenQty,
    exchangeCount,
  } = params;

  const buyMeta = EXCHANGE_META[buyQuote.exchange];
  const sellMeta = EXCHANGE_META[sellQuote.exchange];
  const buyFeeRate = buyMeta.takerFeePct / 100;
  const sellFeeRate = sellMeta.takerFeePct / 100;
  const liveAsk = buyBook?.asks[0]?.price || buyQuote.ask;
  const liveBid = sellBook?.bids[0]?.price || sellQuote.bid;

  const transfer = evaluateTransferStatus(coin, buyQuote.exchange, sellQuote.exchange, liveAsk);
  const withdrawFeeToken = transfer.bestNetwork?.withdrawFeeToken ?? null;
  const withdrawFeeUsd =
    withdrawFeeToken !== null && liveAsk > 0 ? Number((withdrawFeeToken * liveAsk).toFixed(4)) : null;

  const sim = simulateFromOrderbooks({
    buyQuote,
    sellQuote,
    buyBook,
    sellBook,
    buyTakerFeeRate: buyFeeRate,
    sellTakerFeeRate: sellFeeRate,
    capitalUsdt,
    targetTokenQty,
    minWithdrawToken: transfer.bestNetwork?.withdrawMinToken ?? null,
  });

  const netProfitUsd =
    sim.quantity.orderbookVerified && sim.quantity.executableTokenQty <= 0
      ? 0
      : sim.grossProfitUsd - sim.tradingFeeTotalUsd - (withdrawFeeUsd ?? 0);

  const denomCapital =
    sim.quantity.executableCapitalUsd > 0 ? sim.quantity.executableCapitalUsd : capitalUsdt;
  const netSpreadPct = denomCapital > 0 ? (netProfitUsd / denomCapital) * 100 : 0;

  return {
    id: `${coin}:${buyQuote.exchange}->${sellQuote.exchange}`,
    coin,
    symbol: `${coin}USDT`,
    buyExchange: buyQuote.exchange,
    sellExchange: sellQuote.exchange,
    buyAsk: liveAsk,
    sellBid: liveBid,
    buyVolume24h: buyQuote.quoteVolume24h,
    sellVolume24h: sellQuote.quoteVolume24h,
    grossSpreadPct: sim.grossSpreadPct,
    buyTakerFeePct: buyMeta.takerFeePct,
    sellTakerFeePct: sellMeta.takerFeePct,
    tradingFeeTotalUsd: sim.tradingFeeTotalUsd,
    withdrawFeeToken,
    withdrawFeeUsd,
    netProfitUsd: Number(netProfitUsd.toFixed(2)),
    netSpreadPct: Number(netSpreadPct.toFixed(3)),
    transferStatus: transfer.transferStatus,
    transferReason: transfer.transferReason,
    buyCanWithdraw: transfer.buyCanWithdraw,
    sellCanDeposit: transfer.sellCanDeposit,
    bestNetwork: transfer.bestNetwork,
    matchingOpenNetworks: transfer.matchingOpenNetworks,
    exchangeCount,
    quantity: sim.quantity,
  };
}

export async function scanClientArbitrage(params: {
  capitalUsdt?: number;
  minVolumeUsd?: number;
  maxSpreadPct?: number;
  exchanges?: ExchangeId[];
  forceRefresh?: boolean;
}): Promise<ClientArbitrageScanResult> {
  const capitalUsdt = Math.min(10_000_000, Math.max(10, Number(params.capitalUsdt) || 1000));
  const minVolumeUsd = Math.max(0, Number(params.minVolumeUsd ?? 100_000));
  const maxSpreadPct = Math.min(50, Math.max(0.5, Number(params.maxSpreadPct) || 25));

  const selectedSet = new Set<ExchangeId>(
    params.exchanges && params.exchanges.length > 0 ? params.exchanges : ALL_EXCHANGE_IDS
  );

  await Promise.all([
    ensureTickersFresh(Boolean(params.forceRefresh)),
    ensureWalletsFresh(false),
  ]);

  const byCoin = new Map<string, ExchangeTickerQuote[]>();
  for (const exId of ALL_EXCHANGE_IDS) {
    if (!selectedSet.has(exId)) continue;
    const quotes = cachedTickersByExchange.get(exId);
    if (!quotes) continue;
    for (const [coin, q] of quotes.entries()) {
      if (q.quoteVolume24h < minVolumeUsd) continue;
      let list = byCoin.get(coin);
      if (!list) {
        list = [];
        byCoin.set(coin, list);
      }
      list.push(q);
    }
  }

  interface Candidate {
    coin: string;
    buyQuote: ExchangeTickerQuote;
    sellQuote: ExchangeTickerQuote;
    rawSpreadPct: number;
    exchangeCount: number;
  }

  const candidates: Candidate[] = [];
  for (const [coin, quotes] of byCoin.entries()) {
    if (quotes.length < 2) continue;

    let bestBuy: ExchangeTickerQuote | null = null;
    let bestSell: ExchangeTickerQuote | null = null;

    for (const q of quotes) {
      if (!bestBuy || q.ask < bestBuy.ask) bestBuy = q;
      if (!bestSell || q.bid > bestSell.bid) bestSell = q;
    }

    if (!bestBuy || !bestSell || bestBuy.exchange === bestSell.exchange) continue;
    if (bestSell.bid <= bestBuy.ask) continue;

    const rawSpreadPct = ((bestSell.bid - bestBuy.ask) / bestBuy.ask) * 100;
    if (rawSpreadPct < 0.08 || rawSpreadPct > maxSpreadPct) continue;

    candidates.push({
      coin,
      buyQuote: bestBuy,
      sellQuote: bestSell,
      rawSpreadPct,
      exchangeCount: quotes.length,
    });
  }

  candidates.sort((a, b) => b.rawSpreadPct - a.rawSpreadPct);
  const topCandidates = candidates.slice(0, 45);

  // Verify live 20-level orderbooks in parallel for top 10 opportunities
  const obTargets = topCandidates.slice(0, 10);
  const obPairs = await Promise.all(
    obTargets.map(async (c) => {
      const [buyBook, sellBook] = await Promise.all([
        fetchDirectOrderbook(c.buyQuote.exchange, c.coin, Boolean(params.forceRefresh)),
        fetchDirectOrderbook(c.sellQuote.exchange, c.coin, Boolean(params.forceRefresh)),
      ]);
      return { key: `${c.coin}:${c.buyQuote.exchange}->${c.sellQuote.exchange}`, buyBook, sellBook };
    })
  );
  const obMap = new Map(obPairs.map((p) => [p.key, p]));

  const opportunities = topCandidates.map((c) => {
    const key = `${c.coin}:${c.buyQuote.exchange}->${c.sellQuote.exchange}`;
    const pair = obMap.get(key);
    return buildOpportunity({
      coin: c.coin,
      buyQuote: c.buyQuote,
      sellQuote: c.sellQuote,
      buyBook: pair?.buyBook ?? null,
      sellBook: pair?.sellBook ?? null,
      capitalUsdt,
      exchangeCount: c.exchangeCount,
    });
  });

  opportunities.sort((a, b) => {
    const rank = (o: ArbitrageOpportunity) => {
      const qtyScore =
        o.quantity.liquidityVerdict === 'CUKUP'
          ? 2
          : o.quantity.liquidityVerdict === 'SEBAGIAN'
            ? 1
            : 0;
      const trScore =
        o.transferStatus === 'VERIFIED_OPEN'
          ? 2
          : o.transferStatus === 'PARTIAL_UNVERIFIED'
            ? 1
            : 0;
      return (o.netProfitUsd > 0 ? 10 : 0) + qtyScore * 3 + trScore;
    };
    const rDiff = rank(b) - rank(a);
    if (rDiff !== 0) return rDiff;
    return b.netProfitUsd - a.netProfitUsd;
  });

  const exchanges: ExchangeHealthStatus[] = ALL_EXCHANGE_IDS.map((id) => {
    const meta = EXCHANGE_META[id];
    const h = cachedTickerHealth.get(id);
    const wCount = cachedWalletsByExchange.get(id)?.size ?? 0;
    return {
      id,
      name: meta.name,
      ok: Boolean(h?.ok),
      tickerCount: h?.count ?? 0,
      walletCoinsCount: wCount,
      hasPublicWalletStatus: meta.hasPublicWalletStatus,
      hasPublicWithdrawFee: meta.hasPublicWithdrawFee,
      makerFeePct: meta.makerFeePct,
      takerFeePct: meta.takerFeePct,
      latencyMs: h?.latencyMs ?? 0,
      error: h?.error,
    };
  });

  return {
    ok: true,
    fetchedAt: Date.now(),
    mode: 'direct_browser',
    capitalUsdt,
    minVolumeUsd,
    maxSpreadPct,
    exchanges,
    opportunities,
    totalCoinsScanned: byCoin.size,
  };
}

export async function inspectClientToken(
  rawCoin: string,
  capitalUsdt = 1000,
  targetTokenQty?: number
): Promise<TokenInspectResponse> {
  const coin = sanitizeCoin(rawCoin) || 'BTC';
  await Promise.all([ensureTickersFresh(false), ensureWalletsFresh(false)]);

  const activeExchanges = ALL_EXCHANGE_IDS.filter(
    (exId) => EXCHANGE_META[exId].supportsBrowserCors && cachedTickersByExchange.get(exId)?.has(coin)
  );

  const booksList = await Promise.all(
    activeExchanges.map(async (exId) => [exId, await fetchDirectOrderbook(exId, coin, false)] as const)
  );
  const bookMap = new Map<ExchangeId, OrderbookDepth | null>(booksList);

  const prices: number[] = [];
  for (const exId of ALL_EXCHANGE_IDS) {
    const book = bookMap.get(exId);
    const q = cachedTickersByExchange.get(exId)?.get(coin);
    if (book?.asks[0]?.price) prices.push(book.asks[0].price);
    else if (q && q.last > 0) prices.push(q.last);
  }
  const referencePriceUsd =
    prices.length > 0 ? prices.reduce((a, b) => a + b, 0) / prices.length : 0;

  const rows: TokenExchangeMatrixRow[] = [];
  const validQuotes: ExchangeTickerQuote[] = [];

  for (const exId of ALL_EXCHANGE_IDS) {
    const meta = EXCHANGE_META[exId];
    const q = cachedTickersByExchange.get(exId)?.get(coin) ?? null;
    const w = cachedWalletsByExchange.get(exId)?.get(coin) ?? null;
    const book = bookMap.get(exId) ?? null;
    if (!q && !w) continue;

    if (q) {
      validQuotes.push({
        ...q,
        ask: book?.asks[0]?.price || q.ask,
        askQty: book?.asks[0]?.qty || q.askQty,
        bid: book?.bids[0]?.price || q.bid,
        bidQty: book?.bids[0]?.qty || q.bidQty,
      });
    }

    const networks: TokenNetworkRow[] = (w?.networks || []).map((n) => ({
      canonicalNetwork: n.canonicalNetwork,
      rawNetwork: n.rawNetwork,
      displayName: n.displayName,
      depositEnabled: n.depositEnabled,
      withdrawEnabled: n.withdrawEnabled,
      withdrawFeeToken: n.withdrawFeeToken,
      withdrawFeeUsd:
        n.withdrawFeeToken !== null && referencePriceUsd > 0
          ? Number((n.withdrawFeeToken * referencePriceUsd).toFixed(4))
          : null,
      withdrawMinToken: n.withdrawMinToken,
      confirmations: n.confirmations,
    }));

    rows.push({
      exchange: exId,
      exchangeName: meta.name,
      symbol: `${coin}USDT`,
      bid: book?.bids[0]?.price ?? q?.bid ?? null,
      ask: book?.asks[0]?.price ?? q?.ask ?? null,
      bidQty: book?.bids[0]?.qty ?? q?.bidQty ?? null,
      askQty: book?.asks[0]?.qty ?? q?.askQty ?? null,
      last: q?.last ?? null,
      quoteVolume24h: q?.quoteVolume24h ?? 0,
      makerFeePct: meta.makerFeePct,
      takerFeePct: meta.takerFeePct,
      hasPublicWalletStatus: meta.hasPublicWalletStatus,
      hasPublicWithdrawFee: meta.hasPublicWithdrawFee,
      depositAllEnabled: w?.depositAllEnabled ?? null,
      withdrawAllEnabled: w?.withdrawAllEnabled ?? null,
      orderbookVerified: Boolean(book && book.asks.length > 0 && book.bids.length > 0),
      topAsks: book ? book.asks.slice(0, 6) : [],
      topBids: book ? book.bids.slice(0, 6) : [],
      networks,
    });
  }

  rows.sort((a, b) => (a.ask ?? Number.POSITIVE_INFINITY) - (b.ask ?? Number.POSITIVE_INFINITY));

  let bestOpportunity: ArbitrageOpportunity | null = null;
  if (validQuotes.length >= 2) {
    let bestBuy = validQuotes[0];
    let bestSell = validQuotes[0];
    for (const q of validQuotes) {
      if (q.ask < bestBuy.ask) bestBuy = q;
      if (q.bid > bestSell.bid) bestSell = q;
    }
    if (bestBuy.exchange !== bestSell.exchange) {
      bestOpportunity = buildOpportunity({
        coin,
        buyQuote: bestBuy,
        sellQuote: bestSell,
        buyBook: bookMap.get(bestBuy.exchange) ?? null,
        sellBook: bookMap.get(bestSell.exchange) ?? null,
        capitalUsdt,
        targetTokenQty,
        exchangeCount: validQuotes.length,
      });
    }
  }

  return {
    coin,
    symbol: `${coin}USDT`,
    fetchedAt: Date.now(),
    referencePriceUsd,
    rows,
    bestOpportunity,
  };
}
