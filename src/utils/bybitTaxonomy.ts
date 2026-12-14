import type { BybitCategory, MarketClass, MarketProductType, TickerInfo } from '../types/trading';

export const MEME_BASE_COINS = new Set([
  'DOGE', 'SHIB', 'SHIB1000', 'PEPE', '1000PEPE', 'WIF', 'BONK', '1000BONK',
  'FLOKI', '1000FLOKI', 'BOME', 'POPCAT', 'MEW', 'BRETT', 'MEME', 'TURBO',
  '1000TURBO', 'NEIRO', 'NEIROETH', '1000NEIROCTO', 'NEIROCTO', 'PNUT', 'ACT',
  'CHILLGUY', 'MOODENG', 'GOAT', 'FARTCOIN', 'PENGU', 'TRUMP', 'MELANIA',
  'TOSHI', '1000TOSHI', 'SPX', 'AI16Z', 'DOG', 'PEOPLE', 'MYRO', 'COQ',
  '1000RATS', 'RATS', '1000SATS', 'SATS', 'ORDI', 'BABYDOGE', '1000000BABYDOGE',
  '10000LADYS', '10000SATS', '1000CAT', 'CAT', '1000000MOG', 'MOG', 'PONKE',
  'SLERF', 'BAN', 'HIPPO', 'SWARMS', 'VINE',
  'PIPPIN', 'GIGA', 'MUBARAK', 'BROCCOLI', 'TST', 'KOMA', '1000WHY', '1000CHEEMS',
  '10000COQ', '10000ELON', '1000APU', 'SPX6900', 'MICHI', 'MANEKI', 'SUNDOG',
  'DEGEN', 'WOJAK', 'BUBBLE', 'LADYS', 'BOB', 'AIDOGE', 'PORK',
  'MARSCOIN', 'BANANAS31', 'JELLYJELLY', 'GIGGLE', 'SIREN', 'TUT', 'USELESS',
  'ZEREBRO', 'AVAAI', 'GRIFFAIN', 'CASHCAT', 'DOOD', 'PUMP', 'PUMPFUN', 'ANIME',
  'AIXBT', 'ZORA', 'LONGXIA', '4', '1000TAG', 'PYBOBO',
]);

export const TRADFI_TYPES = new Set(['stock', 'ETF', 'commodity', 'forex', 'xstocks']);

export interface CachedInstMeta {
  baseCoin: string;
  quoteCoin: string;
  symbolType: string;
  contractType: string;
  launchTime: number;
  deliveryTime: number;
  isPreListing: boolean;
  tags: string[];
  fullName: string;
  tickSize: number;
}

export function inferQuoteCoin(symbol: string, category: BybitCategory): string {
  if (category === 'inverse') return 'USD';
  if (symbol.endsWith('USDT')) return 'USDT';
  if (symbol.endsWith('USDC')) return 'USDC';
  if (symbol.endsWith('PERP')) return 'USDC';
  if (symbol.endsWith('EUR')) return 'EUR';
  if (symbol.endsWith('BTC')) return 'BTC';
  if (symbol.endsWith('ETH')) return 'ETH';
  return 'USDT';
}

export function mapTickerItem(
  item: any,
  category: 'linear' | 'spot' | 'inverse',
  metaMap: Map<string, CachedInstMeta>
): TickerInfo {
  const symbol = String(item.symbol || '');
  const meta = metaMap.get(`${category}:${symbol}`);
  const quoteCoin = meta?.quoteCoin || inferQuoteCoin(symbol, category);
  const baseCoin =
    meta?.baseCoin ||
    (quoteCoin && symbol.endsWith(quoteCoin)
      ? symbol.slice(0, symbol.length - quoteCoin.length)
      : symbol);
  const symbolType = meta?.symbolType || '';
  const contractType =
    meta?.contractType || (category === 'spot' ? 'Spot' : 'LinearPerpetual');
  const deliveryTime = meta?.deliveryTime || 0;
  const isPreListing = meta?.isPreListing || false;

  const marketClass: MarketClass = TRADFI_TYPES.has(symbolType) ? 'tradfi' : 'crypto';

  let productType: MarketProductType = 'perpetual';
  if (isPreListing) {
    productType = 'premarket';
  } else if (category === 'spot') {
    productType = 'spot';
  } else if (
    contractType === 'LinearFutures' ||
    contractType === 'InverseFutures' ||
    deliveryTime > 0
  ) {
    productType = 'expiry';
  } else {
    productType = 'perpetual';
  }

  const isMeme = MEME_BASE_COINS.has(baseCoin.toUpperCase());

  return {
    symbol,
    category,
    baseCoin,
    quoteCoin,
    marketClass,
    productType,
    symbolType,
    contractType,
    launchTime: meta?.launchTime || 0,
    deliveryTime,
    isPreListing,
    isMeme,
    tags: meta?.tags || [],
    fullName: meta?.fullName || '',
    tickSize: meta?.tickSize || 0,
    lastPrice: Number(item.lastPrice) || 0,
    prevPrice24h: Number(item.prevPrice24h) || 0,
    price24hPcnt: (Number(item.price24hPcnt) || 0) * 100,
    highPrice24h: Number(item.highPrice24h) || 0,
    lowPrice24h: Number(item.lowPrice24h) || 0,
    turnover24h: Number(item.turnover24h) || 0,
    volume24h: Number(item.volume24h) || 0,
    fundingRate: category === 'spot' ? 0 : (Number(item.fundingRate) || 0) * 100,
    nextFundingTime: Number(item.nextFundingTime) || 0,
    openInterest: category === 'spot' ? 0 : Number(item.openInterest) || 0,
    openInterestValue: category === 'spot' ? 0 : Number(item.openInterestValue) || 0,
    markPrice: Number(item.markPrice) || Number(item.lastPrice) || 0,
    indexPrice: Number(item.indexPrice) || Number(item.lastPrice) || 0,
    bid1Price: Number(item.bid1Price) || 0,
    ask1Price: Number(item.ask1Price) || 0,
  };
}

export function mapOptionTickerItem(item: any, baseCoin: string): TickerInfo {
  return {
    symbol: String(item.symbol || ''),
    category: 'option',
    baseCoin,
    quoteCoin: 'USDT',
    marketClass: 'crypto',
    productType: 'options',
    symbolType: '',
    contractType: 'Option',
    launchTime: 0,
    deliveryTime: 0,
    isPreListing: false,
    isMeme: false,
    tags: [],
    fullName: '',
    tickSize: 0,
    lastPrice: Number(item.lastPrice) || Number(item.markPrice) || 0,
    prevPrice24h: 0,
    price24hPcnt: (Number(item.change24h) || 0) * 100,
    highPrice24h: Number(item.highPrice24h) || 0,
    lowPrice24h: Number(item.lowPrice24h) || 0,
    turnover24h: Number(item.turnover24h) || 0,
    volume24h: Number(item.volume24h) || 0,
    fundingRate: 0,
    nextFundingTime: 0,
    openInterest: Number(item.openInterest) || 0,
    openInterestValue:
      (Number(item.openInterest) || 0) * (Number(item.underlyingPrice) || 0),
    markPrice: Number(item.markPrice) || 0,
    indexPrice: Number(item.indexPrice) || 0,
    bid1Price: Number(item.bid1Price) || 0,
    ask1Price: Number(item.ask1Price) || 0,
    markIv: (Number(item.markIv) || 0) * 100,
    delta: Number(item.delta) || 0,
    underlyingPrice: Number(item.underlyingPrice) || 0,
  };
}
