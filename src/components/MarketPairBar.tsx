import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  RefreshCw,
  Search,
  Star,
  X,
} from 'lucide-react';
import type {
  BybitCategory,
  MarketProductType,
  TickerInfo,
  WsConnectionStatus,
} from '../types/trading';
import { formatCompactNumber, formatPrice } from '../utils/indicators';
import {
  filterAndSortBybitMarkets,
  getProductLabel,
  type SectorFilter,
  type SortDir,
  type SortField,
  type TopMarketTab,
} from '../utils/marketFilter';
import { TimezonePicker } from './TimezonePicker';

interface MarketPairBarProps {
  symbol: string;
  category: BybitCategory;
  onSelectPair: (sym: string, category: BybitCategory) => void;
  tickers: TickerInfo[];
  optionTickers: TickerInfo[];
  watchlistKeys: string[];
  onToggleWatchlist: (sym: string, category: BybitCategory) => void;
  activeTicker: TickerInfo | null;
  currentPrice: number;
  tickSize?: number;
  wsStatus: WsConnectionStatus;
  marketError: string | null;
  onReload: () => void;
  timezone: string;
  onTimezoneChange: (tz: string) => void;
  onVisibleTickersChange?: (
    rows: { symbol: string; category: BybitCategory }[],
    source?: 'drawer' | 'screener'
  ) => void;
}

const POPULAR_PAIRS: { symbol: string; category: BybitCategory }[] = [
  { symbol: 'BTCUSDT', category: 'linear' },
  { symbol: 'ETHUSDT', category: 'linear' },
  { symbol: 'SOLUSDT', category: 'linear' },
  { symbol: 'XRPUSDT', category: 'linear' },
  { symbol: 'DOGEUSDT', category: 'linear' },
  { symbol: 'PEPEUSDT', category: 'spot' },
  { symbol: 'NVDAUSDT', category: 'linear' },
];

export const MarketPairBar: React.FC<MarketPairBarProps> = ({
  symbol,
  category,
  onSelectPair,
  tickers,
  optionTickers,
  watchlistKeys,
  onToggleWatchlist,
  activeTicker,
  currentPrice,
  tickSize,
  wsStatus,
  marketError,
  onReload,
  timezone,
  onTimezoneChange,
  onVisibleTickersChange,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [topTab, setTopTab] = useState<TopMarketTab>('crypto');
  const [productType, setProductType] = useState<MarketProductType | 'all'>('perpetual');
  const [tradfiSubType, setTradfiSubType] = useState<
    'all' | 'stock' | 'ETF' | 'commodity' | 'forex' | 'xstocks'
  >('all');
  const [quoteCoin, setQuoteCoin] = useState<string>('USDT');
  const [sector, setSector] = useState<SectorFilter>('ALL');
  const [sortField, setSortField] = useState<SortField>('volume');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [showAllRows, setShowAllRows] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  const pairWrapperRef = useRef<HTMLDivElement | null>(null);
  const mobileSheetRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const syncViewport = () => setIsMobileViewport(mq.matches);
    syncViewport();
    mq.addEventListener('change', syncViewport);
    return () => mq.removeEventListener('change', syncViewport);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;

    if (!isMobileViewport) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }

    const handleOutside = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        pairWrapperRef.current?.contains(target) ||
        mobileSheetRef.current?.contains(target)
      ) {
        return;
      }
      setDrawerOpen(false);
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };

    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [drawerOpen, isMobileViewport]);

  const filteredTickers = useMemo(() => {
    return filterAndSortBybitMarkets({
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
    });
  }, [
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
  ]);

  const visibleTickers = useMemo(() => {
    if (showAllRows || searchQuery.trim().length > 0) {
      return filteredTickers;
    }
    return filteredTickers.slice(0, 120);
  }, [filteredTickers, showAllRows, searchQuery]);

  const visibleDrawerKey = useMemo(() => {
    if (!drawerOpen) return '';
    return visibleTickers
      .slice(0, 40)
      .map((t) => `${t.category}:${t.symbol}`)
      .sort()
      .join(',');
  }, [drawerOpen, visibleTickers]);

  useEffect(() => {
    if (!onVisibleTickersChange) return;
    if (!visibleDrawerKey) {
      onVisibleTickersChange([], 'drawer');
      return;
    }
    const items = visibleDrawerKey.split(',').map((pair) => {
      const idx = pair.indexOf(':');
      return {
        category: pair.slice(0, idx) as BybitCategory,
        symbol: pair.slice(idx + 1),
      };
    });
    onVisibleTickersChange(items, 'drawer');
  }, [visibleDrawerKey, onVisibleTickersChange]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-3 h-3 text-[var(--text-muted)]" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[var(--accent-primary)]" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[var(--accent-primary)]" />
    );
  };

  const pct24h = activeTicker?.price24hPcnt ?? 0;
  const isPositive = pct24h >= 0;
  const isStarred = watchlistKeys.includes(`${category}:${symbol}`);

  const watchlistTickers = useMemo(() => {
    const set = new Set(watchlistKeys);
    return [...tickers, ...optionTickers]
      .filter((t) => set.has(`${t.category}:${t.symbol}`))
      .slice(0, 10);
  }, [tickers, optionTickers, watchlistKeys]);

  const totalBybitInstruments = tickers.length + optionTickers.length;

  const drawerBody = (
    <>
      {/* Mobile Sheet Grab Handle */}
      <div className="sm:hidden w-10 h-1 bg-[var(--text-muted)]/50 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />

      {/* Search Row */}
      <div className="flex items-center gap-2 px-3.5 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] shrink-0">
        <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setShowAllRows(false);
          }}
          placeholder={`Cari dari ${totalBybitInstruments.toLocaleString('en-US')} instrumen Bybit...`}
          className="w-full min-h-[32px] bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Tutup daftar pair"
          className="min-w-[36px] min-h-[36px] flex items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Level 1 Tabs: Favorites | Crypto | TradFi */}
      <div className="flex items-center gap-5 px-3.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs font-medium shrink-0">
        {(
          [
            { id: 'favorites', label: `Favorites (${watchlistKeys.length})` },
            { id: 'crypto', label: 'Crypto' },
            { id: 'tradfi', label: 'TradFi' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setTopTab(tab.id);
              setShowAllRows(false);
            }}
            className={`py-2.5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              topTab === tab.id
                ? 'border-amber-500 text-[var(--text-primary)] font-semibold'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Level 2 Product Tabs */}
      {topTab === 'crypto' && (
        <div className="flex items-center gap-1.5 px-3.5 py-2 border-b border-[var(--border-subtle)] overflow-x-auto no-scrollbar text-xs shrink-0">
          {(
            [
              { id: 'spot', label: 'Spot' },
              { id: 'perpetual', label: 'Perpetual' },
              { id: 'expiry', label: 'Expiry' },
              { id: 'options', label: 'Options' },
              { id: 'premarket', label: 'Pre-Market' },
            ] as const
          ).map((pt) => (
            <button
              key={pt.id}
              type="button"
              onClick={() => {
                setProductType((prev) => (prev === pt.id ? 'all' : pt.id));
                setShowAllRows(false);
              }}
              className={`px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                productType === pt.id
                  ? 'bg-amber-500/20 text-amber-500 font-semibold border border-amber-500/40'
                  : 'theme-pill text-[var(--text-secondary)]'
              }`}
            >
              {pt.label}
            </button>
          ))}
        </div>
      )}

      {topTab === 'tradfi' && (
        <div className="flex items-center gap-1.5 px-3.5 py-2 border-b border-[var(--border-subtle)] overflow-x-auto no-scrollbar text-xs shrink-0">
          {(
            [
              { id: 'all', label: 'Semua TradFi' },
              { id: 'stock', label: 'Stocks Perp' },
              { id: 'xstocks', label: 'xStocks Spot' },
              { id: 'ETF', label: 'ETF' },
              { id: 'commodity', label: 'Commodities' },
              { id: 'forex', label: 'Forex' },
            ] as const
          ).map((tf) => (
            <button
              key={tf.id}
              type="button"
              onClick={() => {
                setTradfiSubType(tf.id);
                setShowAllRows(false);
              }}
              className={`px-2.5 py-1.5 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tradfiSubType === tf.id
                  ? 'bg-amber-500/20 text-amber-500 font-semibold border border-amber-500/40'
                  : 'theme-pill text-[var(--text-secondary)]'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
      )}

      {/* Level 3 Quote + Sector Filters */}
      <div className="flex items-center gap-2 px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs overflow-x-auto no-scrollbar shrink-0">
        <select
          value={quoteCoin}
          onChange={(e) => {
            setQuoteCoin(e.target.value);
            setShowAllRows(false);
          }}
          className="theme-pill px-2 py-1 text-xs font-semibold rounded-lg focus:outline-none focus:border-amber-500 shrink-0 cursor-pointer"
        >
          <option value="ALL">Semua Quote</option>
          <option value="USDT">USDT</option>
          <option value="USDC">USDC</option>
          <option value="USD">USD</option>
          <option value="BTC">BTC</option>
          <option value="EUR">EUR</option>
        </select>

        {(
          [
            { id: 'TOP', label: 'TOP' },
            { id: 'TRENDING', label: 'Trending' },
            { id: 'NEW', label: 'New' },
            { id: 'PRE', label: 'Pre' },
            { id: 'INNOVATION', label: 'Innovation Zone' },
            { id: 'MEME', label: 'Meme' },
          ] as const
        ).map((sec) => (
          <button
            key={sec.id}
            type="button"
            onClick={() => {
              setSector((prev) => (prev === sec.id ? 'ALL' : sec.id));
              setShowAllRows(false);
            }}
            className={`px-2 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              sector === sec.id
                ? 'text-amber-500 font-semibold'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {sec.label}
          </button>
        ))}
      </div>

      {/* Sortable Column Headers: Name | Price | 24H % | Volume */}
      <div className="grid grid-cols-[minmax(0,1.45fr)_minmax(0,1.05fr)_minmax(0,0.85fr)] sm:grid-cols-[minmax(0,1.75fr)_minmax(0,1.05fr)_minmax(0,0.9fr)_minmax(0,1.1fr)] gap-3 px-3.5 py-2 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] shrink-0">
        <button
          type="button"
          onClick={() => toggleSort('name')}
          className="flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer text-left"
        >
          <span>Name</span>
          {renderSortIcon('name')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('price')}
          className="flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
        >
          <span>Price</span>
          {renderSortIcon('price')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('change24h')}
          className="flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
        >
          <span>24H %</span>
          {renderSortIcon('change24h')}
        </button>
        <button
          type="button"
          onClick={() => toggleSort('volume')}
          className="hidden sm:flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
        >
          <span>Volume</span>
          {renderSortIcon('volume')}
        </button>
      </div>

      {/* Market List */}
      <div className="flex-1 sm:max-h-72 overflow-y-auto divide-y divide-[var(--border-subtle)] font-mono-num text-xs pb-safe">
        {visibleTickers.length === 0 ? (
          <div className="p-6 text-center text-[var(--text-muted)] font-sans">
            Tidak ada instrumen yang cocok dengan filter ini.
          </div>
        ) : (
          <>
            {visibleTickers.map((t) => {
              const up = t.price24hPcnt >= 0;
              const active = t.symbol === symbol && t.category === category;
              const starred = watchlistKeys.includes(`${t.category}:${t.symbol}`);
              const isSt = t.tags?.includes('ST');
              return (
                <div
                  key={`${t.category}-${t.symbol}`}
                  onClick={() => {
                    onSelectPair(t.symbol, t.category);
                    setDrawerOpen(false);
                    setSearchQuery('');
                  }}
                  className={`grid grid-cols-[minmax(0,1.45fr)_minmax(0,1.05fr)_minmax(0,0.85fr)] sm:grid-cols-[minmax(0,1.75fr)_minmax(0,1.05fr)_minmax(0,0.9fr)_minmax(0,1.1fr)] gap-3 items-center px-3.5 py-2.5 sm:py-2 min-h-[52px] sm:min-h-0 hover:bg-[var(--bg-pill-hover)] cursor-pointer ${
                    active ? 'bg-[var(--bg-surface-elevated)]' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatchlist(t.symbol, t.category);
                      }}
                      aria-label={`Favorit ${t.symbol}`}
                      className="p-1 text-[var(--text-muted)] hover:text-amber-500 shrink-0 cursor-pointer"
                    >
                      <Star
                        className={`w-3.5 h-3.5 ${
                          starred ? 'fill-amber-400 text-amber-400' : ''
                        }`}
                      />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {t.symbol}
                        </span>
                        {isSt && (
                          <span className="px-1 py-px text-[9px] font-sans font-semibold rounded bg-[var(--bear-bg)] text-[var(--bear-color)] shrink-0">
                            ST
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)] truncate">
                        {t.baseCoin} · {getProductLabel(t)}
                        {t.isMeme ? ' · Meme' : ''}
                        {t.symbolType === 'innovation' || t.symbolType === 'adventure'
                          ? ' · Innovation'
                          : ''}
                      </div>
                    </div>
                  </div>
                  <div className="text-right min-w-0">
                    <div className="text-[var(--text-primary)] truncate">
                      {formatPrice(t.lastPrice, t.tickSize)}
                    </div>
                    <div className="sm:hidden text-[10px] text-[var(--text-muted)] truncate">
                      Vol {formatCompactNumber(t.turnover24h)}
                    </div>
                  </div>
                  <div
                    className={`text-right font-semibold whitespace-nowrap ${
                      up ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                    }`}
                  >
                    {up ? '+' : ''}
                    {t.price24hPcnt.toFixed(2)}%
                  </div>
                  <div className="hidden sm:block text-right text-[var(--text-secondary)] whitespace-nowrap">
                    {formatCompactNumber(t.turnover24h)} ({t.quoteCoin})
                  </div>
                </div>
              );
            })}

            {!showAllRows &&
              searchQuery.trim().length === 0 &&
              filteredTickers.length > 120 && (
                <div className="p-2.5 text-center bg-[var(--bg-surface-elevated)]">
                  <button
                    type="button"
                    onClick={() => setShowAllRows(true)}
                    className="px-3 py-1.5 text-xs font-sans font-medium text-amber-500 hover:underline cursor-pointer"
                  >
                    Tampilkan semua {filteredTickers.length.toLocaleString('en-US')} instrumen
                  </button>
                </div>
              )}
          </>
        )}
      </div>
    </>
  );

  return (
    <section className="theme-card relative z-30 rounded-2xl p-3.5 sm:p-4 space-y-3">
      {/* Row 1: Star + Pair Selector + Live Price + 24h Market Stats */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Left: Favorite Star, Pair Selector, Live Price */}
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-4">
          <button
            type="button"
            onClick={() => onToggleWatchlist(symbol, category)}
            title={isStarred ? 'Hapus dari Watchlist' : 'Simpan ke Watchlist'}
            className="theme-pill w-10 h-10 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center text-amber-500 shrink-0 cursor-pointer"
          >
            <Star className={`w-4 h-4 ${isStarred ? 'fill-current' : ''}`} />
          </button>

          <div ref={pairWrapperRef} className="relative z-30">
            <button
              type="button"
              aria-expanded={drawerOpen}
              aria-haspopup="dialog"
              aria-label="Pilih pasangan market Bybit"
              onClick={() => setDrawerOpen((v) => !v)}
              className="theme-pill px-3.5 py-2 min-h-[40px] sm:min-h-0 rounded-xl flex items-center gap-2.5 cursor-pointer select-none"
            >
              <span className="font-display font-extrabold text-sm sm:text-base tracking-tight text-[var(--text-primary)] whitespace-nowrap">
                {symbol}
              </span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-500 whitespace-nowrap">
                {activeTicker
                  ? getProductLabel(activeTicker)
                  : category === 'spot'
                    ? 'Spot'
                    : 'Perpetual'}
              </span>
              <span className="hidden sm:inline text-xs text-[var(--text-muted)] font-mono-num whitespace-nowrap">
                ({totalBybitInstruments.toLocaleString('en-US')})
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform duration-200 ${
                  drawerOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {drawerOpen && !isMobileViewport && (
              <div
                role="dialog"
                aria-label="Daftar Instrumen Bybit"
                className="theme-card pair-drawer-surface absolute left-0 top-full mt-2 w-[min(680px,calc(100vw-2rem))] z-50 rounded-2xl overflow-hidden flex flex-col"
              >
                {drawerBody}
              </div>
            )}

            {drawerOpen &&
              isMobileViewport &&
              typeof document !== 'undefined' &&
              createPortal(
                <>
                  <div
                    onClick={() => setDrawerOpen(false)}
                    className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm"
                  />
                  <div
                    ref={mobileSheetRef}
                    role="dialog"
                    aria-label="Daftar Instrumen Bybit"
                    className="theme-card pair-drawer-surface fixed inset-x-0 bottom-0 w-full max-h-[85vh] z-50 rounded-t-2xl overflow-hidden flex flex-col"
                  >
                    {drawerBody}
                  </div>
                </>,
                document.body
              )}
          </div>

          {/* Harga Utama */}
          <div className="flex items-baseline gap-2.5">
            <span
              className={`font-mono-num text-2xl sm:text-[26px] font-extrabold tracking-tight ${
                isPositive ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
              }`}
            >
              {formatPrice(currentPrice, tickSize)}
            </span>
            <span
              className={`font-mono-num text-xs sm:text-sm font-bold px-2 py-0.5 rounded-lg ${
                isPositive
                  ? 'bg-[var(--bull-bg)] text-[var(--bull-color)]'
                  : 'bg-[var(--bear-bg)] text-[var(--bear-color)]'
              }`}
            >
              {isPositive ? '+' : ''}
              {pct24h.toFixed(2)}% (24j)
            </span>
          </div>
        </div>

        {/* Right: 24h Market Metrics */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-6 text-xs w-full xl:w-auto">
          <div>
            <div className="text-[var(--text-muted)] font-medium">High 24j</div>
            <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
              {formatPrice(activeTicker?.highPrice24h, tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[var(--text-muted)] font-medium">Low 24j</div>
            <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
              {formatPrice(activeTicker?.lowPrice24h, tickSize)}
            </div>
          </div>
          <div>
            <div className="text-[var(--text-muted)] font-medium">Turnover 24j</div>
            <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
              ${formatCompactNumber(activeTicker?.turnover24h)}
            </div>
          </div>

          {category === 'option' && activeTicker ? (
            <>
              <div>
                <div className="text-[var(--text-muted)] font-medium">Mark IV</div>
                <div className="font-mono-num font-bold text-sm mt-0.5 text-amber-500">
                  {activeTicker.markIv ? `${activeTicker.markIv.toFixed(1)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)] font-medium">Delta</div>
                <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
                  {activeTicker.delta !== undefined ? activeTicker.delta.toFixed(3) : '—'}
                </div>
              </div>
            </>
          ) : category !== 'spot' ? (
            <>
              <div>
                <div className="text-[var(--text-muted)] font-medium">Open Interest</div>
                <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
                  ${formatCompactNumber(activeTicker?.openInterestValue)}
                </div>
              </div>
              <div>
                <div className="text-[var(--text-muted)] font-medium">Funding Rate</div>
                <div
                  className={`font-mono-num font-bold text-sm mt-0.5 ${
                    (activeTicker?.fundingRate ?? 0) >= 0
                      ? 'text-[var(--bull-color)]'
                      : 'text-[var(--bear-color)]'
                  }`}
                >
                  {activeTicker ? `${activeTicker.fundingRate.toFixed(4)}%` : '—'}
                </div>
              </div>
            </>
          ) : (
            <div className="col-span-2">
              <div className="text-[var(--text-muted)] font-medium">Pasar</div>
              <div className="font-mono-num font-bold text-sm mt-0.5 text-[var(--text-primary)]">
                Spot 1x
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Quick Asset Pills + WebSocket Status + Jam Lokal */}
      <div className="pt-2.5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
          {POPULAR_PAIRS.map((p) => {
            const active = p.symbol === symbol && p.category === category;
            const label = p.symbol.replace('USDT', '') + (p.category === 'spot' ? '-S' : '');
            return (
              <button
                key={`${p.category}-${p.symbol}`}
                type="button"
                onClick={() => onSelectPair(p.symbol, p.category)}
                className={`px-3 py-1 rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'font-bold bg-amber-500/20 text-amber-500 border border-amber-500/40'
                    : 'theme-pill font-semibold'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 text-xs flex-wrap">
          {wsStatus === 'CONNECTED_WS' && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bull-bg)] text-[var(--bull-color)] font-semibold whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[var(--bull-color)] live-dot" />
              <span>WebSocket Live</span>
            </div>
          )}
          {wsStatus === 'REST_FALLBACK' && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-500 font-semibold whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <span>Sinkronisasi Live</span>
            </div>
          )}
          {wsStatus === 'CONNECTING' && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bg-pill)] text-[var(--text-secondary)] font-semibold whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-slate-400" />
              <span>Menghubungkan...</span>
            </div>
          )}
          {wsStatus === 'DISCONNECTED' && (
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[var(--bear-bg)] text-[var(--bear-color)] font-semibold whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-[var(--bear-color)]" />
              <span>Terputus</span>
            </div>
          )}

          <button
            type="button"
            onClick={onReload}
            title="Muat ulang data pasar Bybit"
            className="theme-pill p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>

          <TimezonePicker
            timezone={timezone}
            onChange={onTimezoneChange}
            align="right"
            openDirection="down"
          />
        </div>
      </div>

      {/* Row 3: Favorites Quick Strip */}
      {watchlistTickers.length > 0 && (
        <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center gap-2 overflow-x-auto no-scrollbar text-xs">
          <span className="text-[var(--text-muted)] font-semibold mr-1 shrink-0">Favorites:</span>
          {watchlistTickers.map((wt) => {
            const up = wt.price24hPcnt >= 0;
            const active = wt.symbol === symbol && wt.category === category;
            return (
              <button
                key={`wl-${wt.category}-${wt.symbol}`}
                type="button"
                onClick={() => onSelectPair(wt.symbol, wt.category)}
                className={`theme-pill px-2.5 py-1 rounded-lg font-mono-num flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 ${
                  active ? 'border-amber-500/50' : ''
                }`}
              >
                <span className="font-bold text-[var(--text-primary)]">{wt.symbol}</span>
                <span className="text-[var(--text-secondary)]">{formatPrice(wt.lastPrice)}</span>
                <span className={up ? 'text-[var(--bull-color)] font-bold' : 'text-[var(--bear-color)] font-bold'}>
                  {up ? '+' : ''}
                  {wt.price24hPcnt.toFixed(1)}%
                </span>
              </button>
            );
          })}
        </div>
      )}

      {marketError && (
        <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3 text-xs text-[var(--bear-color)]">
          <span>Koneksi data publik Bybit terganggu: {marketError}</span>
          <button
            type="button"
            onClick={onReload}
            className="underline hover:opacity-80 cursor-pointer"
          >
            Hubungkan Ulang
          </button>
        </div>
      )}
    </section>
  );
};
