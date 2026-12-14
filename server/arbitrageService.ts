export type ExchangeId =
  | 'binance'
  | 'bybit'
  | 'okx'
  | 'bitget'
  | 'kucoin'
  | 'gate'
  | 'htx'
  | 'mexc';

export interface ExchangeMeta {
  id: ExchangeId;
  name: string;
  makerFeeRate: number;
  takerFeeRate: number;
  hasPublicWalletStatus: boolean;
  hasPublicWithdrawFee: boolean;
  publicApiDocs: string;
}

export const EXCHANGE_CATALOG: Record<ExchangeId, ExchangeMeta> = {
  binance: {
    id: 'binance',
    name: 'Binance',
    makerFeeRate: 0.001,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    publicApiDocs: 'data-api.binance.vision + bapi public capital',
  },
  bybit: {
    id: 'bybit',
    name: 'Bybit',
    makerFeeRate: 0.001,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    publicApiDocs: 'api.bybit.com/v5/market/tickers',
  },
  okx: {
    id: 'okx',
    name: 'OKX',
    makerFeeRate: 0.0008,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    publicApiDocs: 'www.okx.com/api/v5/market/tickers',
  },
  bitget: {
    id: 'bitget',
    name: 'Bitget',
    makerFeeRate: 0.001,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    publicApiDocs: 'api.bitget.com/api/v2/spot/public/coins',
  },
  kucoin: {
    id: 'kucoin',
    name: 'KuCoin',
    makerFeeRate: 0.001,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    publicApiDocs: 'api.kucoin.com/api/v3/currencies',
  },
  gate: {
    id: 'gate',
    name: 'Gate.io',
    makerFeeRate: 0.001,
    takerFeeRate: 0.001,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: false,
    publicApiDocs: 'api.gateio.ws/api/v4/spot/currencies',
  },
  htx: {
    id: 'htx',
    name: 'HTX',
    makerFeeRate: 0.002,
    takerFeeRate: 0.002,
    hasPublicWalletStatus: true,
    hasPublicWithdrawFee: true,
    publicApiDocs: 'api.huobi.pro/v2/reference/currencies',
  },
  mexc: {
    id: 'mexc',
    name: 'MEXC',
    makerFeeRate: 0.0,
    takerFeeRate: 0.0005,
    hasPublicWalletStatus: false,
    hasPublicWithdrawFee: false,
    publicApiDocs: 'api.mexc.com/api/v3/ticker/24hr',
  },
};

export interface ExchangeTickerQuote {
  exchange: ExchangeId;
  coin: string;
  symbol: string;
  bid: number;
  ask: number;
  bidQty: number | null;
  askQty: number | null;
  last: number;
  quoteVolume24h: number;
}

export interface BookLevel {
  price: number;
  qty: number;
}

export interface ExchangeOrderbookSnapshot {
  exchange: ExchangeId;
  coin: string;
  fetchedAt: number;
  bids: BookLevel[]; // descending by price
  asks: BookLevel[]; // ascending by price
}

export interface NetworkFeeInfo {
  canonicalNetwork: string;
  rawNetwork: string;
  displayName: string;
  depositEnabled: boolean | null;
  withdrawEnabled: boolean | null;
  withdrawFeeToken: number | null;
  withdrawMinToken: number | null;
  confirmations: number | null;
}

export interface ExchangeCoinWalletInfo {
  exchange: ExchangeId;
  coin: string;
  depositAllEnabled: boolean | null;
  withdrawAllEnabled: boolean | null;
  networks: NetworkFeeInfo[];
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

export type TransferabilityStatus = 'VERIFIED_OPEN' | 'BLOCKED' | 'PARTIAL_UNVERIFIED';
export type LiquidityVerdict = 'CUKUP' | 'SEBAGIAN' | 'TERLALU_KECIL';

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
  liquidityVerdict: LiquidityVerdict;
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
  transferStatus: TransferabilityStatus;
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
  networks: (NetworkFeeInfo & { withdrawFeeUsd: number | null })[];
}

const TICKER_CACHE_TTL_MS = 1800; // Real-time 1.8s ticker cache
const ORDERBOOK_CACHE_TTL_MS = 1500; // Real-time 1.5s live orderbook cache
const WALLET_CACHE_TTL_MS = 3 * 60 * 1000;

interface TickerCacheBundle {
  fetchedAt: number;
  quotesByCoin: Map<string, ExchangeTickerQuote[]>;
  health: Map<ExchangeId, { ok: boolean; tickerCount: number; latencyMs: number; error?: string }>;
}

interface WalletCacheBundle {
  fetchedAt: number;
  walletsByExchange: Map<ExchangeId, Map<string, ExchangeCoinWalletInfo>>;
  counts: Map<ExchangeId, number>;
}

const globalArb = globalThis as typeof globalThis & {
  __arbTickerCache?: TickerCacheBundle;
  __arbWalletCache?: WalletCacheBundle;
  __arbTickerInflight?: Promise<TickerCacheBundle>;
  __arbWalletInflight?: Promise<WalletCacheBundle>;
  __arbOrderbookCache?: Map<string, ExchangeOrderbookSnapshot>;
};

const orderbookCache = (globalArb.__arbOrderbookCache ??= new Map());

const EXCLUDED_STABLE_OR_LEVERAGED_COINS = new Set([
  'USDT',
  'USDC',
  'FDUSD',
  'TUSD',
  'DAI',
  'USDD',
  'USDP',
  'PYUSD',
  'BUSD',
  'EUR',
  'AEUR',
  'USD1',
  'USDE',
  'USTC',
]);

function isExcludedCoin(coin: string): boolean {
  if (!coin || coin.length > 14) return true;
  if (EXCLUDED_STABLE_OR_LEVERAGED_COINS.has(coin)) return true;
  if (/(3L|3S|5L|5S|2L|2S|UP|DOWN|BULL|BEAR)$/.test(coin) && coin.length >= 5) return true;
  return false;
}

export function normalizeNetworkName(raw: string): string {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[\s_().-]+/g, '')
    .trim();

  if (!cleaned) return 'UNKNOWN';

  if (
    cleaned === 'BSC' ||
    cleaned === 'BEP20' ||
    cleaned === 'BNBSMARTCHAIN' ||
    cleaned === 'BNBSMARTCHAINBEP20' ||
    cleaned === 'BSCBEP20' ||
    cleaned.includes('BEP20')
  ) {
    return 'BEP20';
  }
  if (
    cleaned === 'ETH' ||
    cleaned === 'ERC20' ||
    cleaned === 'ETHEREUM' ||
    cleaned === 'ETHEREUMERC20' ||
    cleaned.includes('ERC20')
  ) {
    return 'ERC20';
  }
  if (
    cleaned === 'TRX' ||
    cleaned === 'TRC20' ||
    cleaned === 'TRON' ||
    cleaned === 'TRONTRC20' ||
    cleaned.includes('TRC20')
  ) {
    return 'TRC20';
  }
  if (cleaned === 'SOL' || cleaned === 'SOLANA' || cleaned === 'SPL' || cleaned === 'SOLANASPL') {
    return 'SOL';
  }
  if (
    cleaned === 'ARB' ||
    cleaned === 'ARBITRUM' ||
    cleaned === 'ARBITRUMONE' ||
    cleaned === 'ARBONE' ||
    cleaned === 'ARBI' ||
    cleaned.includes('ARBITRUMONE')
  ) {
    return 'ARBITRUM';
  }
  if (
    cleaned === 'OP' ||
    cleaned === 'OPTIMISM' ||
    cleaned === 'OPMAINNET' ||
    cleaned === 'OPTIMISMMAINNET'
  ) {
    return 'OPTIMISM';
  }
  if (
    cleaned === 'MATIC' ||
    cleaned === 'POLYGON' ||
    cleaned === 'POL' ||
    cleaned === 'POLYGONPOS' ||
    cleaned === 'MATICPOS'
  ) {
    return 'POLYGON';
  }
  if (
    cleaned === 'AVAXC' ||
    cleaned === 'CCHAIN' ||
    cleaned === 'AVALANCHECCHAIN' ||
    cleaned === 'AVAXCCHAIN'
  ) {
    return 'AVAXC';
  }
  if (cleaned === 'BASE' || cleaned === 'BASEMAINNET' || cleaned === 'BASEETH') return 'BASE';
  if (cleaned === 'TON' || cleaned === 'TONCOIN' || cleaned === 'THEOPENNETWORK') return 'TON';
  if (cleaned === 'BTC' || cleaned === 'BITCOIN') return 'BTC';
  if (cleaned === 'LIGHTNING' || cleaned === 'BTCLN') return 'LIGHTNING';
  if (cleaned === 'XRP' || cleaned === 'RIPPLE') return 'XRP';
  if (cleaned === 'LTC' || cleaned === 'LITECOIN') return 'LTC';
  if (cleaned === 'DOGE' || cleaned === 'DOGECOIN') return 'DOGE';
  if (cleaned === 'ADA' || cleaned === 'CARDANO') return 'ADA';
  if (cleaned === 'DOT' || cleaned === 'POLKADOT') return 'DOT';
  if (cleaned === 'ATOM' || cleaned === 'COSMOS') return 'ATOM';
  if (cleaned === 'APT' || cleaned === 'APTOS') return 'APT';
  if (cleaned === 'SUI' || cleaned === 'SUINETWORK') return 'SUI';
  if (cleaned === 'NEAR' || cleaned === 'NEARPROTOCOL') return 'NEAR';
  if (cleaned === 'XLM' || cleaned === 'STELLAR') return 'XLM';
  if (cleaned === 'ALGO' || cleaned === 'ALGORAND') return 'ALGO';
  if (cleaned === 'HBAR' || cleaned === 'HEDERA') return 'HBAR';
  if (cleaned === 'BCH' || cleaned === 'BITCOINCASH') return 'BCH';
  if (cleaned === 'ETC' || cleaned === 'ETHEREUMCLASSIC') return 'ETC';
  if (cleaned === 'ZKSYNC' || cleaned === 'ZKSYNCERA' || cleaned === 'ERA') return 'ZKSYNC';
  if (cleaned === 'LINEA') return 'LINEA';
  if (cleaned === 'MANTLE' || cleaned === 'MNT') return 'MANTLE';
  if (cleaned === 'FTM' || cleaned === 'FANTOM') return 'FANTOM';
  if (cleaned === 'SONIC' || cleaned === 'S') return 'SONIC';
  if (cleaned === 'SEI' || cleaned === 'SEINETWORK') return 'SEI';
  if (cleaned === 'TIA' || cleaned === 'CELESTIA') return 'CELESTIA';
  if (cleaned === 'INJ' || cleaned === 'INJECTIVE') return 'INJECTIVE';
  if (cleaned === 'STARKNET' || cleaned === 'STRK') return 'STARKNET';
  if (cleaned === 'SCROLL') return 'SCROLL';
  if (cleaned === 'CELO') return 'CELO';
  if (cleaned === 'KAIA' || cleaned === 'KLAY' || cleaned === 'KLAYTN') return 'KAIA';
  if (cleaned === 'KCC') return 'KCC';
  if (cleaned === 'OPBNB') return 'OPBNB';
  if (cleaned === 'HECO') return 'HECO';
  if (cleaned === 'FIL' || cleaned === 'FILECOIN') return 'FIL';
  if (cleaned === 'ICP' || cleaned === 'INTERNETCOMPUTER') return 'ICP';
  if (cleaned === 'VET' || cleaned === 'VECHAIN') return 'VET';
  if (cleaned === 'EOS') return 'EOS';
  if (cleaned === 'KAS' || cleaned === 'KASPA') return 'KAS';

  return cleaned;
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6000): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; BybitPulseArb/1.0)',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function parseFiniteNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function parseNullableNum(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function parsePositiveNullableNum(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function sanitizeCoinSymbol(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 16);
}

// ============================================================================
// 1. LIVE PUBLIC SPOT TICKER FETCHERS (8 EXCHANGES WITH L1 BID/ASK QUANTITIES)
// ============================================================================

async function fetchBinanceTickers(): Promise<ExchangeTickerQuote[]> {
  const list = await fetchJsonWithTimeout('https://data-api.binance.vision/api/v3/ticker/24hr', 5500);
  if (!Array.isArray(list)) return [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const sym = String(item?.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bidPrice);
    const ask = parseFiniteNum(item?.askPrice);
    const last = parseFiniteNum(item?.lastPrice);
    const vol = parseFiniteNum(item?.quoteVolume);
    if (bid <= 0 || ask <= 0 || ask < bid * 0.5) continue;
    out.push({
      exchange: 'binance',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bidQty),
      askQty: parsePositiveNullableNum(item?.askQty),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchBybitTickers(): Promise<ExchangeTickerQuote[]> {
  const json = await fetchJsonWithTimeout('https://api.bybit.com/v5/market/tickers?category=spot', 5500);
  const list = Array.isArray(json?.result?.list) ? json.result.list : [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const sym = String(item?.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bid1Price);
    const ask = parseFiniteNum(item?.ask1Price);
    const last = parseFiniteNum(item?.lastPrice);
    const vol = parseFiniteNum(item?.turnover24h);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'bybit',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bid1Size),
      askQty: parsePositiveNullableNum(item?.ask1Size),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchOkxTickers(): Promise<ExchangeTickerQuote[]> {
  const json = await fetchJsonWithTimeout('https://www.okx.com/api/v5/market/tickers?instType=SPOT', 5500);
  const list = Array.isArray(json?.data) ? json.data : [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const instId = String(item?.instId || '');
    if (!instId.endsWith('-USDT')) continue;
    const coin = instId.slice(0, -5);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bidPx);
    const ask = parseFiniteNum(item?.askPx);
    const last = parseFiniteNum(item?.last);
    const vol = parseFiniteNum(item?.volCcy24h);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'okx',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bidSz),
      askQty: parsePositiveNullableNum(item?.askSz),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchBitgetTickers(): Promise<ExchangeTickerQuote[]> {
  const json = await fetchJsonWithTimeout('https://api.bitget.com/api/v2/spot/market/tickers', 5500);
  const list = Array.isArray(json?.data) ? json.data : [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const sym = String(item?.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bidPr);
    const ask = parseFiniteNum(item?.askPr);
    const last = parseFiniteNum(item?.lastPr);
    const vol = parseFiniteNum(item?.usdtVolume || item?.quoteVolume);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'bitget',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bidSz),
      askQty: parsePositiveNullableNum(item?.askSz),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchKucoinTickers(): Promise<ExchangeTickerQuote[]> {
  const json = await fetchJsonWithTimeout('https://api.kucoin.com/api/v1/market/allTickers', 5500);
  const list = Array.isArray(json?.data?.ticker) ? json.data.ticker : [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const rawSym = String(item?.symbol || '');
    if (!rawSym.endsWith('-USDT')) continue;
    const coin = rawSym.slice(0, -5);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.buy);
    const ask = parseFiniteNum(item?.sell);
    const last = parseFiniteNum(item?.last);
    const vol = parseFiniteNum(item?.volValue);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'kucoin',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bestBidSize),
      askQty: parsePositiveNullableNum(item?.bestAskSize),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchGateTickers(): Promise<ExchangeTickerQuote[]> {
  const list = await fetchJsonWithTimeout('https://api.gateio.ws/api/v4/spot/tickers', 5500);
  if (!Array.isArray(list)) return [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const pair = String(item?.currency_pair || '');
    if (!pair.endsWith('_USDT')) continue;
    const coin = pair.slice(0, -5);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.highest_bid);
    const ask = parseFiniteNum(item?.lowest_ask);
    const last = parseFiniteNum(item?.last);
    const vol = parseFiniteNum(item?.quote_volume);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'gate',
      coin,
      symbol: `${coin}USDT`,
      bid,
      ask,
      bidQty: null,
      askQty: null,
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchHtxTickers(): Promise<ExchangeTickerQuote[]> {
  const json = await fetchJsonWithTimeout('https://api.huobi.pro/market/tickers', 5500);
  const list = Array.isArray(json?.data) ? json.data : [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const rawSym = String(item?.symbol || '').toUpperCase();
    if (!rawSym.endsWith('USDT')) continue;
    const coin = rawSym.slice(0, -4);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bid);
    const ask = parseFiniteNum(item?.ask);
    const last = parseFiniteNum(item?.close);
    const vol = parseFiniteNum(item?.vol);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'htx',
      coin,
      symbol: rawSym,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bidSize),
      askQty: parsePositiveNullableNum(item?.askSize),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

async function fetchMexcTickers(): Promise<ExchangeTickerQuote[]> {
  const list = await fetchJsonWithTimeout('https://api.mexc.com/api/v3/ticker/24hr', 5500);
  if (!Array.isArray(list)) return [];
  const out: ExchangeTickerQuote[] = [];
  for (const item of list) {
    const sym = String(item?.symbol || '');
    if (!sym.endsWith('USDT')) continue;
    const coin = sym.slice(0, -4);
    if (isExcludedCoin(coin)) continue;
    const bid = parseFiniteNum(item?.bidPrice);
    const ask = parseFiniteNum(item?.askPrice);
    const last = parseFiniteNum(item?.lastPrice);
    const vol = parseFiniteNum(item?.quoteVolume);
    if (bid <= 0 || ask <= 0) continue;
    out.push({
      exchange: 'mexc',
      coin,
      symbol: sym,
      bid,
      ask,
      bidQty: parsePositiveNullableNum(item?.bidQty),
      askQty: parsePositiveNullableNum(item?.askQty),
      last: last || bid,
      quoteVolume24h: vol,
    });
  }
  return out;
}

// ============================================================================
// 2. LIVE REAL-TIME 20-LEVEL ORDERBOOK DEPTH FETCHERS (ALL 8 EXCHANGES)
// ============================================================================

function parseLevels(raw: unknown, sortAsc: boolean): BookLevel[] {
  if (!Array.isArray(raw)) return [];
  const levels: BookLevel[] = [];
  for (const row of raw) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = parseFiniteNum(row[0]);
    const qty = parseFiniteNum(row[1]);
    if (price > 0 && qty > 0) {
      levels.push({ price, qty });
    }
  }
  levels.sort((a, b) => (sortAsc ? a.price - b.price : b.price - a.price));
  return levels.slice(0, 20);
}

export async function fetchExchangeOrderbook(
  exchange: ExchangeId,
  coinRaw: string,
  forceRefresh = false
): Promise<ExchangeOrderbookSnapshot | null> {
  const coin = sanitizeCoinSymbol(coinRaw);
  if (!coin) return null;

  const cacheKey = `${exchange}:${coin}`;
  const cached = orderbookCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < ORDERBOOK_CACHE_TTL_MS) {
    return cached;
  }

  // Keep orderbook cache bounded
  if (orderbookCache.size > 400) {
    const now = Date.now();
    for (const [k, v] of orderbookCache.entries()) {
      if (now - v.fetchedAt > 15_000) orderbookCache.delete(k);
    }
  }

  try {
    let rawBids: unknown = [];
    let rawAsks: unknown = [];

    switch (exchange) {
      case 'binance': {
        const j = await fetchJsonWithTimeout(
          `https://data-api.binance.vision/api/v3/depth?symbol=${coin}USDT&limit=20`,
          3500
        );
        rawBids = j?.bids;
        rawAsks = j?.asks;
        break;
      }
      case 'bybit': {
        const j = await fetchJsonWithTimeout(
          `https://api.bybit.com/v5/market/orderbook?category=spot&symbol=${coin}USDT&limit=20`,
          3500
        );
        rawBids = j?.result?.b;
        rawAsks = j?.result?.a;
        break;
      }
      case 'okx': {
        const j = await fetchJsonWithTimeout(
          `https://www.okx.com/api/v5/market/books?instId=${coin}-USDT&sz=20`,
          3500
        );
        const first = Array.isArray(j?.data) ? j.data[0] : null;
        rawBids = first?.bids;
        rawAsks = first?.asks;
        break;
      }
      case 'bitget': {
        const j = await fetchJsonWithTimeout(
          `https://api.bitget.com/api/v2/spot/market/orderbook?symbol=${coin}USDT&type=step0&limit=20`,
          3500
        );
        rawBids = j?.data?.bids;
        rawAsks = j?.data?.asks;
        break;
      }
      case 'kucoin': {
        const j = await fetchJsonWithTimeout(
          `https://api.kucoin.com/api/v1/market/orderbook/level2_20?symbol=${coin}-USDT`,
          3500
        );
        rawBids = j?.data?.bids;
        rawAsks = j?.data?.asks;
        break;
      }
      case 'gate': {
        const j = await fetchJsonWithTimeout(
          `https://api.gateio.ws/api/v4/spot/order_book?currency_pair=${coin}_USDT&limit=20`,
          3500
        );
        rawBids = j?.bids;
        rawAsks = j?.asks;
        break;
      }
      case 'htx': {
        const j = await fetchJsonWithTimeout(
          `https://api.huobi.pro/market/depth?symbol=${coin.toLowerCase()}usdt&type=step0&depth=20`,
          3500
        );
        rawBids = j?.tick?.bids;
        rawAsks = j?.tick?.asks;
        break;
      }
      case 'mexc': {
        const j = await fetchJsonWithTimeout(
          `https://api.mexc.com/api/v3/depth?symbol=${coin}USDT&limit=20`,
          3500
        );
        rawBids = j?.bids;
        rawAsks = j?.asks;
        break;
      }
    }

    const bids = parseLevels(rawBids, false);
    const asks = parseLevels(rawAsks, true);
    if (bids.length === 0 || asks.length === 0) return null;

    const snap: ExchangeOrderbookSnapshot = {
      exchange,
      coin,
      fetchedAt: Date.now(),
      bids,
      asks,
    };
    orderbookCache.set(cacheKey, snap);
    return snap;
  } catch {
    return null;
  }
}

// ============================================================================
// 3. EXACT ORDERBOOK-WALK EXECUTION & TOKEN QUANTITY SIMULATOR
// ============================================================================

function simulateArbitrageFromOrderbooks(params: {
  asks: BookLevel[];
  bids: BookLevel[];
  targetCapitalUsdt: number;
  targetTokenQty?: number;
  buyTakerFeeRate: number;
  sellTakerFeeRate: number;
  withdrawFeeToken: number | null;
  withdrawMinToken: number | null;
  orderbookVerified: boolean;
}): {
  buyAsk: number;
  sellBid: number;
  grossSpreadPct: number;
  tradingFeeTotalUsd: number;
  withdrawFeeUsd: number | null;
  netProfitUsd: number;
  netSpreadPct: number;
  quantity: OrderbookQuantityMetrics;
} {
  const bestAsk = params.asks[0]?.price ?? 0;
  const bestBid = params.bids[0]?.price ?? 0;

  const requiredTokenQty =
    params.targetTokenQty && params.targetTokenQty > 0
      ? params.targetTokenQty
      : bestAsk > 0
        ? params.targetCapitalUsdt / bestAsk
        : 0;

  // Walk both live books simultaneously ONLY while marginal sell > marginal buy after taker fees
  let aIdx = 0;
  let bIdx = 0;
  let aRem = params.asks[0]?.qty ?? 0;
  let bRem = params.bids[0]?.qty ?? 0;

  let maxProfitableTokenQty = 0;
  let maxProfitableBuyCostUsd = 0;

  let execTokenQty = 0;
  let execBuyCostUsd = 0;
  let execSellProceedsUsd = 0;

  // Also calculate total raw book depth available across L1-L20 within 1.5% of top price
  let buyAvailableQty = 0;
  let buyAvailableUsd = 0;
  for (const lvl of params.asks) {
    if (bestAsk > 0 && lvl.price <= bestAsk * 1.015) {
      buyAvailableQty += lvl.qty;
      buyAvailableUsd += lvl.qty * lvl.price;
    }
  }
  let sellAvailableQty = 0;
  let sellAvailableUsd = 0;
  for (const lvl of params.bids) {
    if (bestBid > 0 && lvl.price >= bestBid * 0.985) {
      sellAvailableQty += lvl.qty;
      sellAvailableUsd += lvl.qty * lvl.price;
    }
  }

  while (aIdx < params.asks.length && bIdx < params.bids.length) {
    const askPrice = params.asks[aIdx].price;
    const bidPrice = params.bids[bIdx].price;

    // Stop walking once marginal level is no longer profitable after spot taker fees
    const marginalBuyCost = askPrice * (1 + params.buyTakerFeeRate);
    const marginalSellNet = bidPrice * (1 - params.sellTakerFeeRate);
    if (marginalSellNet <= marginalBuyCost) break;

    const matched = Math.min(aRem, bRem);
    if (matched <= 0) break;

    maxProfitableTokenQty += matched;
    maxProfitableBuyCostUsd += matched * askPrice;

    // Fill up to the user's requiredTokenQty (or targetCapitalUsdt)
    const remainingNeeded = Math.max(0, requiredTokenQty - execTokenQty);
    if (remainingNeeded > 0) {
      const take = Math.min(matched, remainingNeeded);
      execTokenQty += take;
      execBuyCostUsd += take * askPrice;
      execSellProceedsUsd += take * bidPrice;
    }

    aRem -= matched;
    bRem -= matched;
    if (aRem <= 1e-12) {
      aIdx += 1;
      aRem = params.asks[aIdx]?.qty ?? 0;
    }
    if (bRem <= 1e-12) {
      bIdx += 1;
      bRem = params.bids[bIdx]?.qty ?? 0;
    }
  }

  // If spread isn't positive after fees even at L1, compute L1 reference metrics cleanly
  let vwapBuyPrice = execTokenQty > 0 ? execBuyCostUsd / execTokenQty : bestAsk;
  let vwapSellPrice = execTokenQty > 0 ? execSellProceedsUsd / execTokenQty : bestBid;

  if (execTokenQty === 0 && bestAsk > 0 && bestBid > 0) {
    // Compute hypothetical fill at L1 for transparent negative-profit display
    const l1MinQty = Math.min(requiredTokenQty, params.asks[0]?.qty ?? 0, params.bids[0]?.qty ?? 0);
    const refQty = l1MinQty > 0 ? l1MinQty : requiredTokenQty;
    vwapBuyPrice = bestAsk;
    vwapSellPrice = bestBid;
    const grossRef = refQty * (bestBid - bestAsk);
    const buyFeeRef = refQty * bestAsk * params.buyTakerFeeRate;
    const sellFeeRef = refQty * bestBid * params.sellTakerFeeRate;
    const withdrawUsdRef = params.withdrawFeeToken !== null ? params.withdrawFeeToken * bestAsk : null;
    const netRef = grossRef - buyFeeRef - sellFeeRef - (withdrawUsdRef ?? 0);
    const capRef = refQty * bestAsk || params.targetCapitalUsdt;

    return {
      buyAsk: bestAsk,
      sellBid: bestBid,
      grossSpreadPct: Number((((bestBid - bestAsk) / bestAsk) * 100).toFixed(3)),
      tradingFeeTotalUsd: Number((buyFeeRef + sellFeeRef).toFixed(4)),
      withdrawFeeUsd: withdrawUsdRef !== null ? Number(withdrawUsdRef.toFixed(4)) : null,
      netProfitUsd: Number(netRef.toFixed(2)),
      netSpreadPct: Number(((netRef / capRef) * 100).toFixed(3)),
      quantity: {
        orderbookVerified: params.orderbookVerified,
        requiredTokenQty,
        buyAvailableQty,
        buyAvailableUsd: Number(buyAvailableUsd.toFixed(2)),
        sellAvailableQty,
        sellAvailableUsd: Number(sellAvailableUsd.toFixed(2)),
        maxProfitableTokenQty: 0,
        maxProfitableUsd: 0,
        executableTokenQty: 0,
        executableCapitalUsd: 0,
        vwapBuyPrice,
        vwapSellPrice,
        liquidityMatchPct: 0,
        liquidityVerdict: 'TERLALU_KECIL',
        meetsMinWithdraw:
          params.withdrawMinToken !== null ? false : null,
        minWithdrawToken: params.withdrawMinToken,
        liquidityNote:
          'Spread di orderbook live sudah tidak menutupi biaya fee trading.',
      },
    };
  }

  const grossProfitUsd = execSellProceedsUsd - execBuyCostUsd;
  const buyTradeFeeUsd = execBuyCostUsd * params.buyTakerFeeRate;
  const sellTradeFeeUsd = execSellProceedsUsd * params.sellTakerFeeRate;
  const tradingFeeTotalUsd = buyTradeFeeUsd + sellTradeFeeUsd;
  const withdrawFeeUsd =
    params.withdrawFeeToken !== null ? params.withdrawFeeToken * vwapBuyPrice : null;
  const netProfitUsd = grossProfitUsd - tradingFeeTotalUsd - (withdrawFeeUsd ?? 0);
  const grossSpreadPct =
    vwapBuyPrice > 0 ? ((vwapSellPrice - vwapBuyPrice) / vwapBuyPrice) * 100 : 0;
  const netSpreadPct = execBuyCostUsd > 0 ? (netProfitUsd / execBuyCostUsd) * 100 : 0;

  const liquidityMatchPct =
    requiredTokenQty > 0 ? Math.min(100, (execTokenQty / requiredTokenQty) * 100) : 0;
  const meetsMinWithdraw =
    params.withdrawMinToken !== null ? execTokenQty >= params.withdrawMinToken : null;

  let liquidityVerdict: LiquidityVerdict = 'CUKUP';
  let liquidityNote = `Tersedia 100% di orderbook live (${execTokenQty.toFixed(4)} token · $${execBuyCostUsd.toFixed(0)}).`;

  if (meetsMinWithdraw === false) {
    liquidityVerdict = 'TERLALU_KECIL';
    liquidityNote = `Jumlah token tersedia (${execTokenQty.toFixed(4)}) di bawah minimum tarik bursa (${params.withdrawMinToken}).`;
  } else if (execBuyCostUsd < 15 || liquidityMatchPct < 10) {
    liquidityVerdict = 'TERLALU_KECIL';
    liquidityNote = `Likuiditas orderbook terlalu tipis: hanya $${execBuyCostUsd.toFixed(2)} tersedia di harga profit.`;
  } else if (liquidityMatchPct < 99) {
    liquidityVerdict = 'SEBAGIAN';
    liquidityNote = `Orderbook hanya cukup untuk ${liquidityMatchPct.toFixed(0)}% target ($${execBuyCostUsd.toFixed(0)} dari $${params.targetCapitalUsdt.toFixed(0)}).`;
  }

  return {
    buyAsk: bestAsk,
    sellBid: bestBid,
    grossSpreadPct: Number(grossSpreadPct.toFixed(3)),
    tradingFeeTotalUsd: Number(tradingFeeTotalUsd.toFixed(4)),
    withdrawFeeUsd: withdrawFeeUsd !== null ? Number(withdrawFeeUsd.toFixed(4)) : null,
    netProfitUsd: Number(netProfitUsd.toFixed(2)),
    netSpreadPct: Number(netSpreadPct.toFixed(3)),
    quantity: {
      orderbookVerified: params.orderbookVerified,
      requiredTokenQty,
      buyAvailableQty,
      buyAvailableUsd: Number(buyAvailableUsd.toFixed(2)),
      sellAvailableQty,
      sellAvailableUsd: Number(sellAvailableUsd.toFixed(2)),
      maxProfitableTokenQty,
      maxProfitableUsd: Number(maxProfitableBuyCostUsd.toFixed(2)),
      executableTokenQty: execTokenQty,
      executableCapitalUsd: Number(execBuyCostUsd.toFixed(2)),
      vwapBuyPrice,
      vwapSellPrice,
      liquidityMatchPct: Number(liquidityMatchPct.toFixed(1)),
      liquidityVerdict,
      meetsMinWithdraw,
      minWithdrawToken: params.withdrawMinToken,
      liquidityNote,
    },
  };
}

// ============================================================================
// 4. PUBLIC DEPOSIT / WITHDRAW STATUS & NETWORK FEE FETCHERS
// ============================================================================

async function fetchBinanceWallets(): Promise<Map<string, ExchangeCoinWalletInfo>> {
  const json = await fetchJsonWithTimeout(
    'https://www.binance.com/bapi/capital/v1/public/capital/getNetworkCoinAll',
    8000
  );
  const map = new Map<string, ExchangeCoinWalletInfo>();
  const list = Array.isArray(json?.data) ? json.data : [];

  for (const item of list) {
    const coin = String(item?.coin || '').toUpperCase();
    if (!coin) continue;
    const rawNets = Array.isArray(item?.networkList) ? item.networkList : [];
    const networks: NetworkFeeInfo[] = rawNets.map((n: any) => {
      const rawNet = String(n?.network || n?.networkDisplay || '');
      const displayName = String(n?.name || rawNet);
      return {
        canonicalNetwork: normalizeNetworkName(rawNet || displayName),
        rawNetwork: rawNet,
        displayName,
        depositEnabled: Boolean(n?.depositEnable) && !Boolean(n?.depositHideEnable),
        withdrawEnabled: Boolean(n?.withdrawEnable) && !Boolean(n?.withdrawHideEnable),
        withdrawFeeToken: parseNullableNum(n?.withdrawFee),
        withdrawMinToken: parseNullableNum(n?.withdrawMin),
        confirmations: parseNullableNum(n?.minConfirm),
      };
    });

    map.set(coin, {
      exchange: 'binance',
      coin,
      depositAllEnabled:
        typeof item?.depositAllEnable === 'boolean'
          ? item.depositAllEnable
          : networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled:
        typeof item?.withdrawAllEnable === 'boolean'
          ? item.withdrawAllEnable
          : networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function fetchBitgetWallets(): Promise<Map<string, ExchangeCoinWalletInfo>> {
  const json = await fetchJsonWithTimeout('https://api.bitget.com/api/v2/spot/public/coins', 8000);
  const map = new Map<string, ExchangeCoinWalletInfo>();
  const list = Array.isArray(json?.data) ? json.data : [];

  for (const item of list) {
    const coin = String(item?.coin || '').toUpperCase();
    if (!coin) continue;
    const rawChains = Array.isArray(item?.chains) ? item.chains : [];
    const networks: NetworkFeeInfo[] = rawChains.map((c: any) => {
      const rawNet = String(c?.chain || '');
      return {
        canonicalNetwork: normalizeNetworkName(rawNet),
        rawNetwork: rawNet,
        displayName: rawNet,
        depositEnabled: String(c?.rechargeable).toLowerCase() === 'true',
        withdrawEnabled: String(c?.withdrawable).toLowerCase() === 'true',
        withdrawFeeToken: parseNullableNum(c?.withdrawFee),
        withdrawMinToken: parseNullableNum(c?.minWithdrawAmount),
        confirmations: parseNullableNum(c?.depositConfirm),
      };
    });

    map.set(coin, {
      exchange: 'bitget',
      coin,
      depositAllEnabled: networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled: networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function fetchKucoinWallets(): Promise<Map<string, ExchangeCoinWalletInfo>> {
  const json = await fetchJsonWithTimeout('https://api.kucoin.com/api/v3/currencies', 8000);
  const map = new Map<string, ExchangeCoinWalletInfo>();
  const list = Array.isArray(json?.data) ? json.data : [];

  for (const item of list) {
    const coin = String(item?.currency || '').toUpperCase();
    if (!coin) continue;
    const rawChains = Array.isArray(item?.chains) ? item.chains : [];
    const networks: NetworkFeeInfo[] = rawChains.map((c: any) => {
      const rawNet = String(c?.chainName || c?.chainId || '');
      return {
        canonicalNetwork: normalizeNetworkName(rawNet),
        rawNetwork: rawNet,
        displayName: rawNet,
        depositEnabled: Boolean(c?.isDepositEnabled),
        withdrawEnabled: Boolean(c?.isWithdrawEnabled),
        withdrawFeeToken: parseNullableNum(c?.withdrawalMinFee ?? c?.withdrawMinFee),
        withdrawMinToken: parseNullableNum(c?.withdrawalMinSize ?? c?.withdrawMinSize),
        confirmations: parseNullableNum(c?.confirms),
      };
    });

    map.set(coin, {
      exchange: 'kucoin',
      coin,
      depositAllEnabled: networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled: networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

async function fetchGateWallets(): Promise<Map<string, ExchangeCoinWalletInfo>> {
  const list = await fetchJsonWithTimeout('https://api.gateio.ws/api/v4/spot/currencies', 8000);
  const map = new Map<string, ExchangeCoinWalletInfo>();
  if (!Array.isArray(list)) return map;

  for (const item of list) {
    const rawCurrency = String(item?.currency || '').toUpperCase();
    const coin = rawCurrency.includes('_') ? rawCurrency.split('_')[0] : rawCurrency;
    if (!coin || item?.delisted) continue;

    const existing = map.get(coin);
    const rawChains = Array.isArray(item?.chains) ? item.chains : [];
    const parsedNetworks: NetworkFeeInfo[] =
      rawChains.length > 0
        ? rawChains.map((c: any) => {
            const rawNet = String(c?.name || item?.chain || coin);
            return {
              canonicalNetwork: normalizeNetworkName(rawNet),
              rawNetwork: rawNet,
              displayName: rawNet,
              depositEnabled: !Boolean(c?.deposit_disabled) && !Boolean(item?.deposit_disabled),
              withdrawEnabled: !Boolean(c?.withdraw_disabled) && !Boolean(item?.withdraw_disabled),
              withdrawFeeToken: null,
              withdrawMinToken: null,
              confirmations: null,
            };
          })
        : [
            {
              canonicalNetwork: normalizeNetworkName(String(item?.chain || coin)),
              rawNetwork: String(item?.chain || coin),
              displayName: String(item?.chain || coin),
              depositEnabled: !Boolean(item?.deposit_disabled),
              withdrawEnabled: !Boolean(item?.withdraw_disabled),
              withdrawFeeToken: null,
              withdrawMinToken: null,
              confirmations: null,
            },
          ];

    if (!existing) {
      map.set(coin, {
        exchange: 'gate',
        coin,
        depositAllEnabled: parsedNetworks.some((n) => n.depositEnabled === true),
        withdrawAllEnabled: parsedNetworks.some((n) => n.withdrawEnabled === true),
        networks: parsedNetworks,
      });
    } else {
      const seenCanonical = new Set(existing.networks.map((n) => n.canonicalNetwork));
      for (const net of parsedNetworks) {
        if (!seenCanonical.has(net.canonicalNetwork)) {
          existing.networks.push(net);
          seenCanonical.add(net.canonicalNetwork);
        }
      }
      existing.depositAllEnabled = existing.networks.some((n) => n.depositEnabled === true);
      existing.withdrawAllEnabled = existing.networks.some((n) => n.withdrawEnabled === true);
    }
  }
  return map;
}

async function fetchHtxWallets(): Promise<Map<string, ExchangeCoinWalletInfo>> {
  const json = await fetchJsonWithTimeout('https://api.huobi.pro/v2/reference/currencies', 9000);
  const map = new Map<string, ExchangeCoinWalletInfo>();
  const list = Array.isArray(json?.data) ? json.data : [];

  for (const item of list) {
    const coin = String(item?.currency || '').toUpperCase();
    if (!coin) continue;
    const rawChains = Array.isArray(item?.chains) ? item.chains : [];
    const networks: NetworkFeeInfo[] = rawChains.map((c: any) => {
      const rawNet = String(c?.displayName || c?.baseChain || c?.chain || '');
      return {
        canonicalNetwork: normalizeNetworkName(rawNet || String(c?.chain || '')),
        rawNetwork: String(c?.chain || rawNet),
        displayName: String(c?.displayName || c?.fullName || rawNet),
        depositEnabled: String(c?.depositStatus || '').toLowerCase() === 'allowed',
        withdrawEnabled: String(c?.withdrawStatus || '').toLowerCase() === 'allowed',
        withdrawFeeToken: parseNullableNum(c?.transactFeeWithdraw),
        withdrawMinToken: parseNullableNum(c?.minWithdrawAmt),
        confirmations: parseNullableNum(c?.numOfConfirmations),
      };
    });

    map.set(coin, {
      exchange: 'htx',
      coin,
      depositAllEnabled: networks.some((n) => n.depositEnabled === true),
      withdrawAllEnabled: networks.some((n) => n.withdrawEnabled === true),
      networks,
    });
  }
  return map;
}

// ============================================================================
// 5. CACHED SNAPSHOT LOADERS (1.8s REAL-TIME TICKERS)
// ============================================================================

async function getTickerBundle(forceRefresh = false): Promise<TickerCacheBundle> {
  const cached = globalArb.__arbTickerCache;
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < TICKER_CACHE_TTL_MS) {
    return cached;
  }
  if (!forceRefresh && globalArb.__arbTickerInflight) {
    return globalArb.__arbTickerInflight;
  }

  const promise = (async (): Promise<TickerCacheBundle> => {
    const fetchers: Array<{ id: ExchangeId; fn: () => Promise<ExchangeTickerQuote[]> }> = [
      { id: 'binance', fn: fetchBinanceTickers },
      { id: 'bybit', fn: fetchBybitTickers },
      { id: 'okx', fn: fetchOkxTickers },
      { id: 'bitget', fn: fetchBitgetTickers },
      { id: 'kucoin', fn: fetchKucoinTickers },
      { id: 'gate', fn: fetchGateTickers },
      { id: 'htx', fn: fetchHtxTickers },
      { id: 'mexc', fn: fetchMexcTickers },
    ];

    const quotesByCoin = new Map<string, ExchangeTickerQuote[]>();
    const health = new Map<
      ExchangeId,
      { ok: boolean; tickerCount: number; latencyMs: number; error?: string }
    >();

    await Promise.all(
      fetchers.map(async ({ id, fn }) => {
        const started = Date.now();
        try {
          const quotes = await fn();
          const latencyMs = Date.now() - started;
          health.set(id, { ok: quotes.length > 0, tickerCount: quotes.length, latencyMs });
          for (const q of quotes) {
            const arr = quotesByCoin.get(q.coin);
            if (arr) arr.push(q);
            else quotesByCoin.set(q.coin, [q]);
          }
        } catch (err) {
          health.set(id, {
            ok: false,
            tickerCount: 0,
            latencyMs: Date.now() - started,
            error: err instanceof Error ? err.message : 'Timeout',
          });
        }
      })
    );

    const bundle: TickerCacheBundle = {
      fetchedAt: Date.now(),
      quotesByCoin,
      health,
    };
    globalArb.__arbTickerCache = bundle;
    return bundle;
  })();

  globalArb.__arbTickerInflight = promise;
  try {
    return await promise;
  } finally {
    if (globalArb.__arbTickerInflight === promise) {
      globalArb.__arbTickerInflight = undefined;
    }
  }
}

async function getWalletBundle(forceRefresh = false): Promise<WalletCacheBundle> {
  const cached = globalArb.__arbWalletCache;
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < WALLET_CACHE_TTL_MS) {
    return cached;
  }
  if (!forceRefresh && globalArb.__arbWalletInflight) {
    return globalArb.__arbWalletInflight;
  }

  const promise = (async (): Promise<WalletCacheBundle> => {
    const jobs: Array<{ id: ExchangeId; fn: () => Promise<Map<string, ExchangeCoinWalletInfo>> }> = [
      { id: 'binance', fn: fetchBinanceWallets },
      { id: 'bitget', fn: fetchBitgetWallets },
      { id: 'kucoin', fn: fetchKucoinWallets },
      { id: 'gate', fn: fetchGateWallets },
      { id: 'htx', fn: fetchHtxWallets },
    ];

    const walletsByExchange = new Map<ExchangeId, Map<string, ExchangeCoinWalletInfo>>();
    const counts = new Map<ExchangeId, number>();

    await Promise.all(
      jobs.map(async ({ id, fn }) => {
        try {
          const map = await fn();
          walletsByExchange.set(id, map);
          counts.set(id, map.size);
        } catch {
          walletsByExchange.set(id, new Map());
          counts.set(id, 0);
        }
      })
    );

    const bundle: WalletCacheBundle = {
      fetchedAt: Date.now(),
      walletsByExchange,
      counts,
    };
    globalArb.__arbWalletCache = bundle;
    return bundle;
  })();

  globalArb.__arbWalletInflight = promise;
  try {
    return await promise;
  } finally {
    if (globalArb.__arbWalletInflight === promise) {
      globalArb.__arbWalletInflight = undefined;
    }
  }
}

// ============================================================================
// 6. TRANSFERABILITY EVALUATION
// ============================================================================

function evaluateTransferability(
  coin: string,
  buyExchange: ExchangeId,
  sellExchange: ExchangeId,
  buyAsk: number,
  walletsByExchange: Map<ExchangeId, Map<string, ExchangeCoinWalletInfo>>
): {
  status: TransferabilityStatus;
  reason: string;
  buyCanWithdraw: boolean | null;
  sellCanDeposit: boolean | null;
  bestNetwork: SharedTransferRoute | null;
  matchingOpenNetworks: SharedTransferRoute[];
} {
  const buyMeta = EXCHANGE_CATALOG[buyExchange];
  const sellMeta = EXCHANGE_CATALOG[sellExchange];
  const buyWallet = walletsByExchange.get(buyExchange)?.get(coin) ?? null;
  const sellWallet = walletsByExchange.get(sellExchange)?.get(coin) ?? null;

  const buyCanWithdraw = buyWallet ? buyWallet.withdrawAllEnabled : null;
  const sellCanDeposit = sellWallet ? sellWallet.depositAllEnabled : null;

  if (buyWallet && sellWallet) {
    const openRoutes: SharedTransferRoute[] = [];
    const buyWithdrawNets = buyWallet.networks.filter((n) => n.withdrawEnabled === true);
    const sellDepositNets = sellWallet.networks.filter((n) => n.depositEnabled === true);

    for (const bNet of buyWithdrawNets) {
      const matchedSell = sellDepositNets.find(
        (sNet) => sNet.canonicalNetwork === bNet.canonicalNetwork
      );
      if (!matchedSell) continue;

      const feeUsd = bNet.withdrawFeeToken !== null ? bNet.withdrawFeeToken * buyAsk : null;

      openRoutes.push({
        canonicalNetwork: bNet.canonicalNetwork,
        buyNetworkLabel: bNet.displayName || bNet.rawNetwork,
        sellNetworkLabel: matchedSell.displayName || matchedSell.rawNetwork,
        buyWithdrawEnabled: true,
        sellDepositEnabled: true,
        withdrawFeeToken: bNet.withdrawFeeToken,
        withdrawFeeUsd: feeUsd,
        withdrawMinToken: bNet.withdrawMinToken,
        confirmations: matchedSell.confirmations ?? bNet.confirmations,
      });
    }

    openRoutes.sort((a, b) => {
      const aFee = a.withdrawFeeUsd ?? Number.POSITIVE_INFINITY;
      const bFee = b.withdrawFeeUsd ?? Number.POSITIVE_INFINITY;
      return aFee - bFee;
    });

    if (openRoutes.length > 0) {
      const best = openRoutes[0];
      return {
        status: 'VERIFIED_OPEN',
        reason: `Jaringan ${best.canonicalNetwork} aktif untuk Kirim (${buyMeta.name}) & Terima (${sellMeta.name}).`,
        buyCanWithdraw: true,
        sellCanDeposit: true,
        bestNetwork: best,
        matchingOpenNetworks: openRoutes,
      };
    }

    if (buyWithdrawNets.length === 0 && sellDepositNets.length === 0) {
      return {
        status: 'BLOCKED',
        reason: `Kirim di ${buyMeta.name} & Terima di ${sellMeta.name} sedang tutup/maintenance.`,
        buyCanWithdraw: false,
        sellCanDeposit: false,
        bestNetwork: null,
        matchingOpenNetworks: [],
      };
    }
    if (buyWithdrawNets.length === 0) {
      return {
        status: 'BLOCKED',
        reason: `Penarikan (Kirim) ${coin} di ${buyMeta.name} sedang ditutup.`,
        buyCanWithdraw: false,
        sellCanDeposit: sellDepositNets.length > 0,
        bestNetwork: null,
        matchingOpenNetworks: [],
      };
    }
    if (sellDepositNets.length === 0) {
      return {
        status: 'BLOCKED',
        reason: `Deposit (Terima) ${coin} di ${sellMeta.name} sedang ditutup.`,
        buyCanWithdraw: buyWithdrawNets.length > 0,
        sellCanDeposit: false,
        bestNetwork: null,
        matchingOpenNetworks: [],
      };
    }

    return {
      status: 'BLOCKED',
      reason: `Tidak ada jaringan (chain) yang sama-sama aktif antara ${buyMeta.name} dan ${sellMeta.name}.`,
      buyCanWithdraw: true,
      sellCanDeposit: true,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }

  if (buyWallet && buyWallet.networks.every((n) => n.withdrawEnabled === false)) {
    return {
      status: 'BLOCKED',
      reason: `Penarikan (Kirim) ${coin} di ${buyMeta.name} sedang ditutup.`,
      buyCanWithdraw: false,
      sellCanDeposit,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }
  if (sellWallet && sellWallet.networks.every((n) => n.depositEnabled === false)) {
    return {
      status: 'BLOCKED',
      reason: `Deposit (Terima) ${coin} di ${sellMeta.name} sedang ditutup.`,
      buyCanWithdraw,
      sellCanDeposit: false,
      bestNetwork: null,
      matchingOpenNetworks: [],
    };
  }

  let bestPartialNet: SharedTransferRoute | null = null;
  if (buyWallet) {
    const activeWithdrawNets = buyWallet.networks
      .filter((n) => n.withdrawEnabled === true)
      .sort(
        (a, b) =>
          (a.withdrawFeeToken ?? Number.POSITIVE_INFINITY) -
          (b.withdrawFeeToken ?? Number.POSITIVE_INFINITY)
      );
    if (activeWithdrawNets.length > 0) {
      const n = activeWithdrawNets[0];
      bestPartialNet = {
        canonicalNetwork: n.canonicalNetwork,
        buyNetworkLabel: n.displayName || n.rawNetwork,
        sellNetworkLabel: `${sellMeta.name} (Cek Manual)`,
        buyWithdrawEnabled: true,
        sellDepositEnabled: false,
        withdrawFeeToken: n.withdrawFeeToken,
        withdrawFeeUsd: n.withdrawFeeToken !== null ? n.withdrawFeeToken * buyAsk : null,
        withdrawMinToken: n.withdrawMinToken,
        confirmations: n.confirmations,
      };
    }
  }

  const missingSides: string[] = [];
  if (!buyMeta.hasPublicWalletStatus) missingSides.push(`Kirim ${buyMeta.name}`);
  if (!sellMeta.hasPublicWalletStatus) missingSides.push(`Terima ${sellMeta.name}`);

  return {
    status: 'PARTIAL_UNVERIFIED',
    reason:
      missingSides.length > 0
        ? `API publik ${missingSides.join(' & ')} tidak membuka status wallet; verifikasi manual di aplikasi exchange.`
        : `Data jaringan belum tersedia di API publik untuk ${coin}.`,
    buyCanWithdraw,
    sellCanDeposit,
    bestNetwork: bestPartialNet,
    matchingOpenNetworks: [],
  };
}

// ============================================================================
// 7. REAL-TIME ARBITRAGE SCANNER WITH LIVE ORDERBOOK DEPTH VERIFICATION
// ============================================================================

export interface ScanArbitrageParams {
  capitalUsdt: number;
  minVolumeUsd: number;
  maxSpreadPct: number;
  exchanges?: ExchangeId[];
  onlyVerifiedOpen?: boolean;
  onlySufficientQty?: boolean;
  search?: string;
  forceRefresh?: boolean;
}

export async function scanCrossExchangeArbitrage(params: ScanArbitrageParams): Promise<{
  fetchedAt: number;
  walletFetchedAt: number;
  capitalUsdt: number;
  exchanges: ExchangeHealthStatus[];
  opportunities: ArbitrageOpportunity[];
  totalCoinsScanned: number;
}> {
  const [tickerBundle, walletBundle] = await Promise.all([
    getTickerBundle(Boolean(params.forceRefresh)),
    getWalletBundle(false),
  ]);

  const allowedExchanges =
    params.exchanges && params.exchanges.length >= 2
      ? new Set<ExchangeId>(params.exchanges)
      : new Set<ExchangeId>(Object.keys(EXCHANGE_CATALOG) as ExchangeId[]);

  const searchUpper = sanitizeCoinSymbol(params.search || '');
  const candidates: Array<{
    opp: ArbitrageOpportunity;
    buyQuote: ExchangeTickerQuote;
    sellQuote: ExchangeTickerQuote;
  }> = [];

  let totalCoinsScanned = 0;

  for (const [coin, rawQuotes] of tickerBundle.quotesByCoin.entries()) {
    if (searchUpper && !coin.includes(searchUpper)) continue;

    const eligibleQuotes = rawQuotes.filter(
      (q) =>
        allowedExchanges.has(q.exchange) &&
        q.bid > 0 &&
        q.ask > 0 &&
        q.quoteVolume24h >= params.minVolumeUsd
    );

    if (eligibleQuotes.length < 2) continue;
    totalCoinsScanned += 1;

    let bestBuy = eligibleQuotes[0];
    let bestSell = eligibleQuotes[0];

    for (const q of eligibleQuotes) {
      if (q.ask < bestBuy.ask) bestBuy = q;
      if (q.bid > bestSell.bid) bestSell = q;
    }

    if (bestBuy.exchange === bestSell.exchange) continue;
    const grossSpreadPct = ((bestSell.bid - bestBuy.ask) / bestBuy.ask) * 100;
    if (grossSpreadPct <= 0.05 || grossSpreadPct > params.maxSpreadPct) continue;

    const buyMeta = EXCHANGE_CATALOG[bestBuy.exchange];
    const sellMeta = EXCHANGE_CATALOG[bestSell.exchange];

    const transfer = evaluateTransferability(
      coin,
      bestBuy.exchange,
      bestSell.exchange,
      bestBuy.ask,
      walletBundle.walletsByExchange
    );

    if (params.onlyVerifiedOpen && transfer.status !== 'VERIFIED_OPEN') {
      continue;
    }

    // Initial L1 top-of-book quantity estimate (refined with real 20-level orderbooks for top candidates below)
    const fallbackAskQty = bestBuy.askQty ?? Math.max(0.0001, params.capitalUsdt / bestBuy.ask);
    const fallbackBidQty = bestSell.bidQty ?? Math.max(0.0001, params.capitalUsdt / bestSell.bid);

    const l1Sim = simulateArbitrageFromOrderbooks({
      asks: [{ price: bestBuy.ask, qty: fallbackAskQty }],
      bids: [{ price: bestSell.bid, qty: fallbackBidQty }],
      targetCapitalUsdt: params.capitalUsdt,
      buyTakerFeeRate: buyMeta.takerFeeRate,
      sellTakerFeeRate: sellMeta.takerFeeRate,
      withdrawFeeToken: transfer.bestNetwork?.withdrawFeeToken ?? null,
      withdrawMinToken: transfer.bestNetwork?.withdrawMinToken ?? null,
      orderbookVerified: false,
    });

    candidates.push({
      buyQuote: bestBuy,
      sellQuote: bestSell,
      opp: {
        id: `${coin}:${bestBuy.exchange}->${bestSell.exchange}`,
        coin,
        symbol: `${coin}USDT`,
        buyExchange: bestBuy.exchange,
        sellExchange: bestSell.exchange,
        buyAsk: l1Sim.buyAsk,
        sellBid: l1Sim.sellBid,
        buyVolume24h: bestBuy.quoteVolume24h,
        sellVolume24h: bestSell.quoteVolume24h,
        grossSpreadPct: l1Sim.grossSpreadPct,
        buyTakerFeePct: Number((buyMeta.takerFeeRate * 100).toFixed(3)),
        sellTakerFeePct: Number((sellMeta.takerFeeRate * 100).toFixed(3)),
        tradingFeeTotalUsd: l1Sim.tradingFeeTotalUsd,
        withdrawFeeToken: transfer.bestNetwork?.withdrawFeeToken ?? null,
        withdrawFeeUsd: l1Sim.withdrawFeeUsd,
        netProfitUsd: l1Sim.netProfitUsd,
        netSpreadPct: l1Sim.netSpreadPct,
        transferStatus: transfer.status,
        transferReason: transfer.reason,
        buyCanWithdraw: transfer.buyCanWithdraw,
        sellCanDeposit: transfer.sellCanDeposit,
        bestNetwork: transfer.bestNetwork,
        matchingOpenNetworks: transfer.matchingOpenNetworks,
        exchangeCount: eligibleQuotes.length,
        quantity: l1Sim.quantity,
      },
    });
  }

  // Pre-sort candidates so we verify LIVE 20-level orderbooks for the top 14 opportunities!
  candidates.sort((a, b) => {
    const rank = (s: TransferabilityStatus) =>
      s === 'VERIFIED_OPEN' ? 2 : s === 'PARTIAL_UNVERIFIED' ? 1 : 0;
    const rankDiff = rank(b.opp.transferStatus) - rank(a.opp.transferStatus);
    if (rankDiff !== 0 && a.opp.grossSpreadPct > 0.25 && b.opp.grossSpreadPct > 0.25) {
      return rankDiff;
    }
    return b.opp.grossSpreadPct - a.opp.grossSpreadPct;
  });

  const topToVerify = candidates.slice(0, 14);
  await Promise.all(
    topToVerify.map(async (entry) => {
      const { opp } = entry;
      const [buyBook, sellBook] = await Promise.all([
        fetchExchangeOrderbook(opp.buyExchange, opp.coin, Boolean(params.forceRefresh)),
        fetchExchangeOrderbook(opp.sellExchange, opp.coin, Boolean(params.forceRefresh)),
      ]);

      if (!buyBook || !sellBook) return;

      const buyMeta = EXCHANGE_CATALOG[opp.buyExchange];
      const sellMeta = EXCHANGE_CATALOG[opp.sellExchange];

      const verifiedSim = simulateArbitrageFromOrderbooks({
        asks: buyBook.asks,
        bids: sellBook.bids,
        targetCapitalUsdt: params.capitalUsdt,
        buyTakerFeeRate: buyMeta.takerFeeRate,
        sellTakerFeeRate: sellMeta.takerFeeRate,
        withdrawFeeToken: opp.bestNetwork?.withdrawFeeToken ?? null,
        withdrawMinToken: opp.bestNetwork?.withdrawMinToken ?? null,
        orderbookVerified: true,
      });

      opp.buyAsk = verifiedSim.buyAsk;
      opp.sellBid = verifiedSim.sellBid;
      opp.grossSpreadPct = verifiedSim.grossSpreadPct;
      opp.tradingFeeTotalUsd = verifiedSim.tradingFeeTotalUsd;
      opp.withdrawFeeUsd = verifiedSim.withdrawFeeUsd;
      opp.netProfitUsd = verifiedSim.netProfitUsd;
      opp.netSpreadPct = verifiedSim.netSpreadPct;
      opp.quantity = verifiedSim.quantity;
    })
  );

  let finalOpportunities = candidates.map((c) => c.opp);
  if (params.onlySufficientQty) {
    finalOpportunities = finalOpportunities.filter((o) => o.quantity.liquidityVerdict === 'CUKUP');
  }

  // Final ranking: prioritize orderbook-verified + CUKUP + VERIFIED_OPEN + positive net profit
  finalOpportunities.sort((a, b) => {
    const score = (o: ArbitrageOpportunity) => {
      let s = 0;
      if (o.quantity.orderbookVerified) s += 50;
      if (o.quantity.liquidityVerdict === 'CUKUP') s += 40;
      else if (o.quantity.liquidityVerdict === 'SEBAGIAN') s += 15;
      if (o.transferStatus === 'VERIFIED_OPEN') s += 35;
      else if (o.transferStatus === 'PARTIAL_UNVERIFIED') s += 10;
      if (o.netProfitUsd > 0) s += 100 + Math.min(200, o.netProfitUsd);
      else s += o.netProfitUsd;
      return s;
    };
    return score(b) - score(a);
  });

  const exchanges: ExchangeHealthStatus[] = (Object.keys(EXCHANGE_CATALOG) as ExchangeId[]).map(
    (id) => {
      const meta = EXCHANGE_CATALOG[id];
      const h = tickerBundle.health.get(id);
      return {
        id,
        name: meta.name,
        ok: Boolean(h?.ok),
        tickerCount: h?.tickerCount ?? 0,
        walletCoinsCount: walletBundle.counts.get(id) ?? 0,
        hasPublicWalletStatus: meta.hasPublicWalletStatus,
        hasPublicWithdrawFee: meta.hasPublicWithdrawFee,
        makerFeePct: Number((meta.makerFeeRate * 100).toFixed(3)),
        takerFeePct: Number((meta.takerFeeRate * 100).toFixed(3)),
        latencyMs: h?.latencyMs ?? 0,
        error: h?.error,
      };
    }
  );

  return {
    fetchedAt: Date.now(),
    walletFetchedAt: walletBundle.fetchedAt,
    capitalUsdt: params.capitalUsdt,
    exchanges,
    opportunities: finalOpportunities.slice(0, 60),
    totalCoinsScanned,
  };
}

// ============================================================================
// 8. LIVE PER-TOKEN CROSS-EXCHANGE MATRIX + ORDERBOOK DEPTH INSPECTOR
// ============================================================================

export async function inspectTokenAcrossExchanges(
  coinRaw: string,
  capitalUsdt = 1000,
  targetTokenQty?: number
): Promise<{
  coin: string;
  symbol: string;
  fetchedAt: number;
  referencePriceUsd: number;
  rows: TokenExchangeMatrixRow[];
  bestOpportunity: ArbitrageOpportunity | null;
}> {
  const coin = sanitizeCoinSymbol(coinRaw);
  const [tickerBundle, walletBundle] = await Promise.all([
    getTickerBundle(false),
    getWalletBundle(false),
  ]);

  const quotes = tickerBundle.quotesByCoin.get(coin) ?? [];
  const quoteByExchange = new Map<ExchangeId, ExchangeTickerQuote>();
  for (const q of quotes) {
    quoteByExchange.set(q.exchange, q);
  }

  // Fetch LIVE 20-level orderbooks across ALL exchanges that quote this coin!
  const orderbooksByExchange = new Map<ExchangeId, ExchangeOrderbookSnapshot>();
  await Promise.all(
    quotes.map(async (q) => {
      const ob = await fetchExchangeOrderbook(q.exchange, coin, false);
      if (ob) orderbooksByExchange.set(q.exchange, ob);
    })
  );

  const validPrices = quotes
    .map((q) => {
      const ob = orderbooksByExchange.get(q.exchange);
      return ob?.asks[0]?.price || q.ask || q.last || q.bid;
    })
    .filter((p) => p > 0);
  const referencePriceUsd =
    validPrices.length > 0
      ? validPrices.reduce((sum, p) => sum + p, 0) / validPrices.length
      : 0;

  const rows: TokenExchangeMatrixRow[] = [];

  for (const id of Object.keys(EXCHANGE_CATALOG) as ExchangeId[]) {
    const meta = EXCHANGE_CATALOG[id];
    const quote = quoteByExchange.get(id) ?? null;
    const ob = orderbooksByExchange.get(id) ?? null;
    const wallet = walletBundle.walletsByExchange.get(id)?.get(coin) ?? null;

    if (!quote && !wallet && !ob) continue;

    const liveAsk = ob?.asks[0]?.price ?? quote?.ask ?? null;
    const liveBid = ob?.bids[0]?.price ?? quote?.bid ?? null;
    const liveAskQty = ob?.asks[0]?.qty ?? quote?.askQty ?? null;
    const liveBidQty = ob?.bids[0]?.qty ?? quote?.bidQty ?? null;
    const priceForFee = liveAsk || quote?.last || referencePriceUsd;

    rows.push({
      exchange: id,
      exchangeName: meta.name,
      symbol: quote?.symbol || `${coin}USDT`,
      bid: liveBid,
      ask: liveAsk,
      bidQty: liveBidQty,
      askQty: liveAskQty,
      last: quote?.last ?? liveBid,
      quoteVolume24h: quote?.quoteVolume24h ?? 0,
      makerFeePct: Number((meta.makerFeeRate * 100).toFixed(3)),
      takerFeePct: Number((meta.takerFeeRate * 100).toFixed(3)),
      hasPublicWalletStatus: meta.hasPublicWalletStatus,
      hasPublicWithdrawFee: meta.hasPublicWithdrawFee,
      depositAllEnabled: wallet ? wallet.depositAllEnabled : null,
      withdrawAllEnabled: wallet ? wallet.withdrawAllEnabled : null,
      orderbookVerified: Boolean(ob),
      topAsks: (ob?.asks ?? []).slice(0, 6),
      topBids: (ob?.bids ?? []).slice(0, 6),
      networks: (wallet?.networks ?? []).map((n) => ({
        ...n,
        withdrawFeeUsd:
          n.withdrawFeeToken !== null && priceForFee > 0
            ? Number((n.withdrawFeeToken * priceForFee).toFixed(4))
            : null,
      })),
    });
  }

  rows.sort((a, b) => (a.ask ?? Number.POSITIVE_INFINITY) - (b.ask ?? Number.POSITIVE_INFINITY));

  // Evaluate best live cross-exchange arbitrage using LIVE orderbooks!
  let bestOpportunity: ArbitrageOpportunity | null = null;
  const liveRows = rows.filter((r) => r.ask !== null && r.ask > 0 && r.bid !== null && r.bid > 0);
  if (liveRows.length >= 2) {
    let bestBuyRow = liveRows[0];
    let bestSellRow = liveRows[0];
    for (const r of liveRows) {
      if ((r.ask ?? Infinity) < (bestBuyRow.ask ?? Infinity)) bestBuyRow = r;
      if ((r.bid ?? 0) > (bestSellRow.bid ?? 0)) bestSellRow = r;
    }

    if (bestBuyRow.exchange !== bestSellRow.exchange) {
      const buyMeta = EXCHANGE_CATALOG[bestBuyRow.exchange];
      const sellMeta = EXCHANGE_CATALOG[bestSellRow.exchange];
      const buyOb = orderbooksByExchange.get(bestBuyRow.exchange);
      const sellOb = orderbooksByExchange.get(bestSellRow.exchange);

      const asks: BookLevel[] =
        buyOb?.asks && buyOb.asks.length > 0
          ? buyOb.asks
          : [{ price: bestBuyRow.ask!, qty: bestBuyRow.askQty ?? capitalUsdt / bestBuyRow.ask! }];
      const bids: BookLevel[] =
        sellOb?.bids && sellOb.bids.length > 0
          ? sellOb.bids
          : [{ price: bestSellRow.bid!, qty: bestSellRow.bidQty ?? capitalUsdt / bestSellRow.bid! }];

      const transfer = evaluateTransferability(
        coin,
        bestBuyRow.exchange,
        bestSellRow.exchange,
        asks[0].price,
        walletBundle.walletsByExchange
      );

      const sim = simulateArbitrageFromOrderbooks({
        asks,
        bids,
        targetCapitalUsdt: capitalUsdt,
        targetTokenQty: targetTokenQty && targetTokenQty > 0 ? targetTokenQty : undefined,
        buyTakerFeeRate: buyMeta.takerFeeRate,
        sellTakerFeeRate: sellMeta.takerFeeRate,
        withdrawFeeToken: transfer.bestNetwork?.withdrawFeeToken ?? null,
        withdrawMinToken: transfer.bestNetwork?.withdrawMinToken ?? null,
        orderbookVerified: Boolean(buyOb && sellOb),
      });

      bestOpportunity = {
        id: `${coin}:${bestBuyRow.exchange}->${bestSellRow.exchange}`,
        coin,
        symbol: `${coin}USDT`,
        buyExchange: bestBuyRow.exchange,
        sellExchange: bestSellRow.exchange,
        buyAsk: sim.buyAsk,
        sellBid: sim.sellBid,
        buyVolume24h: bestBuyRow.quoteVolume24h,
        sellVolume24h: bestSellRow.quoteVolume24h,
        grossSpreadPct: sim.grossSpreadPct,
        buyTakerFeePct: Number((buyMeta.takerFeeRate * 100).toFixed(3)),
        sellTakerFeePct: Number((sellMeta.takerFeeRate * 100).toFixed(3)),
        tradingFeeTotalUsd: sim.tradingFeeTotalUsd,
        withdrawFeeToken: transfer.bestNetwork?.withdrawFeeToken ?? null,
        withdrawFeeUsd: sim.withdrawFeeUsd,
        netProfitUsd: sim.netProfitUsd,
        netSpreadPct: sim.netSpreadPct,
        transferStatus: transfer.status,
        transferReason: transfer.reason,
        buyCanWithdraw: transfer.buyCanWithdraw,
        sellCanDeposit: transfer.sellCanDeposit,
        bestNetwork: transfer.bestNetwork,
        matchingOpenNetworks: transfer.matchingOpenNetworks,
        exchangeCount: liveRows.length,
        quantity: sim.quantity,
      };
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
