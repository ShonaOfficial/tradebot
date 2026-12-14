import type { MarketClass, MarketProductType, TickerInfo } from '../types/trading';

export type TopMarketTab = 'favorites' | 'crypto' | 'tradfi';
export type SectorFilter =
  | 'ALL'
  | 'TOP'
  | 'TRENDING'
  | 'NEW'
  | 'PRE'
  | 'INNOVATION'
  | 'MEME';
export type SortField = 'name' | 'price' | 'change24h' | 'volume';
export type SortDir = 'asc' | 'desc';

export const NEW_LISTING_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

export function filterAndSortBybitMarkets(params: {
  tickers: TickerInfo[];
  optionTickers: TickerInfo[];
  topTab: TopMarketTab;
  productType: MarketProductType | 'all';
  tradfiSubType: 'all' | 'stock' | 'ETF' | 'commodity' | 'forex' | 'xstocks';
  quoteCoin: string; // 'ALL' | 'USDT' | 'USDC' | 'USD' | ...
  sector: SectorFilter;
  searchQuery: string;
  watchlistKeys: string[];
  sortField: SortField;
  sortDir: SortDir;
}): TickerInfo[] {
  const {
    tickers,
    optionTickers,
    topTab,
    productType,
    tradfiSubType,
    quoteCoin,
    sector,
    searchQuery,
    watchlistKeys,
    sortField,
    sortDir,
  } = params;

  const watchSet = new Set(watchlistKeys);
  const now = Date.now();
  const q = searchQuery.trim().toUpperCase();

  let pool: TickerInfo[] =
    topTab === 'crypto' && productType === 'options'
      ? optionTickers
      : topTab === 'favorites'
        ? [...tickers, ...optionTickers]
        : tickers;

  pool = pool.filter((t) => {
    if (topTab === 'favorites') {
      if (!watchSet.has(`${t.category}:${t.symbol}`)) return false;
    } else if (topTab === 'crypto') {
      if (productType === 'premarket') {
        if (!t.isPreListing && t.productType !== 'premarket') return false;
      } else {
        if (t.marketClass !== 'crypto') return false;
        if (productType !== 'all' && t.productType !== productType) return false;
      }
    } else if (topTab === 'tradfi') {
      if (t.marketClass !== 'tradfi') return false;
      if (tradfiSubType !== 'all' && t.symbolType !== tradfiSubType) return false;
    }

    if (quoteCoin !== 'ALL' && t.quoteCoin !== quoteCoin) return false;

    if (sector === 'NEW') {
      if (!t.launchTime || now - t.launchTime > NEW_LISTING_WINDOW_MS) return false;
    } else if (sector === 'PRE') {
      if (!t.isPreListing && t.productType !== 'premarket') return false;
    } else if (sector === 'INNOVATION') {
      if (t.symbolType !== 'innovation' && t.symbolType !== 'adventure') return false;
    } else if (sector === 'MEME') {
      if (!t.isMeme) return false;
    } else if (sector === 'TOP') {
      if (t.turnover24h <= 0) return false;
    } else if (sector === 'TRENDING') {
      if (t.turnover24h < 250_000 && Math.abs(t.price24hPcnt) < 2) return false;
    }

    if (q) {
      return (
        t.symbol.toUpperCase().includes(q) ||
        t.baseCoin.toUpperCase().includes(q) ||
        t.symbolType.toUpperCase().includes(q)
      );
    }
    return true;
  });

  // Sector-specific secondary ranking before explicit user sort
  if (sector === 'TRENDING' && sortField === 'volume' && sortDir === 'desc') {
    pool = [...pool].sort((a, b) => {
      const scoreA = Math.abs(a.price24hPcnt) * Math.log10(Math.max(10, a.turnover24h));
      const scoreB = Math.abs(b.price24hPcnt) * Math.log10(Math.max(10, b.turnover24h));
      return scoreB - scoreA;
    });
    return pool;
  }

  const mult = sortDir === 'asc' ? 1 : -1;
  return [...pool].sort((a, b) => {
    if (sortField === 'name') {
      return a.symbol.localeCompare(b.symbol) * mult;
    }
    if (sortField === 'price') {
      return (a.lastPrice - b.lastPrice) * mult;
    }
    if (sortField === 'change24h') {
      return (a.price24hPcnt - b.price24hPcnt) * mult;
    }
    return (a.turnover24h - b.turnover24h) * mult;
  });
}

export function getProductLabel(t: TickerInfo): string {
  if (t.marketClass === 'tradfi') {
    if (t.symbolType === 'stock') return 'Stock Perp';
    if (t.symbolType === 'xstocks') return 'xStock Spot';
    if (t.symbolType === 'ETF') return 'ETF Perp';
    if (t.symbolType === 'commodity') return 'Commodity';
    if (t.symbolType === 'forex') return 'Forex';
    return 'TradFi';
  }
  if (t.productType === 'spot') return 'Spot';
  if (t.productType === 'expiry') return 'Expiry';
  if (t.productType === 'options') return 'Options';
  if (t.productType === 'premarket') return 'Pre-Market';
  return t.category === 'inverse' ? 'Inverse Perp' : 'Perpetual';
}

export function getAvailableMarketClasses(tickers: TickerInfo[]): Record<MarketClass, number> {
  let crypto = 0;
  let tradfi = 0;
  for (const t of tickers) {
    if (t.marketClass === 'tradfi') tradfi++;
    else crypto++;
  }
  return { crypto, tradfi };
}
