import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, RefreshCw, Search, Star } from 'lucide-react';
import type {
  AIScreenerPick,
  BybitCategory,
  MarketProductType,
  TickerInfo,
} from '../types/trading';
import { formatCompactNumber, formatPrice } from '../utils/indicators';
import { isBackendProxyAvailable } from '../utils/bybitPublicApi';
import { buildLocalScreenerFallback } from '../utils/quantFallback';
import {
  filterAndSortBybitMarkets,
  getProductLabel,
  type SectorFilter,
  type SortDir,
  type SortField,
  type TopMarketTab,
} from '../utils/marketFilter';

interface MarketScreenerPanelProps {
  tickers: TickerInfo[];
  optionTickers: TickerInfo[];
  activeSymbol: string;
  activeCategory: BybitCategory;
  watchlistKeys: string[];
  onToggleWatchlist: (symbol: string, category: BybitCategory) => void;
  onSelectPair: (symbol: string, category: BybitCategory) => void;
  onVisibleTickersChange?: (
    rows: { symbol: string; category: BybitCategory }[],
    source?: 'drawer' | 'screener'
  ) => void;
}

export const MarketScreenerPanel: React.FC<MarketScreenerPanelProps> = ({
  tickers,
  optionTickers,
  activeSymbol,
  activeCategory,
  watchlistKeys,
  onToggleWatchlist,
  onSelectPair,
  onVisibleTickersChange,
}) => {
  const [topTab, setTopTab] = useState<TopMarketTab>('crypto');
  const [productType, setProductType] = useState<MarketProductType | 'all'>('perpetual');
  const [tradfiSubType, setTradfiSubType] = useState<
    'all' | 'stock' | 'ETF' | 'commodity' | 'forex' | 'xstocks'
  >('all');
  const [quoteCoin, setQuoteCoin] = useState<string>('USDT');
  const [sector, setSector] = useState<SectorFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortField, setSortField] = useState<SortField>('volume');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [showAllRows, setShowAllRows] = useState<boolean>(false);

  const [aiPicks, setAiPicks] = useState<AIScreenerPick[]>([]);
  const [marketRegimeNote, setMarketRegimeNote] = useState<string>('');
  const [scanningAi, setScanningAi] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const filteredRows = useMemo(() => {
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

  const visibleRows = useMemo(() => {
    if (showAllRows || searchQuery.trim().length > 0) return filteredRows;
    return filteredRows.slice(0, 60);
  }, [filteredRows, showAllRows, searchQuery]);

  const visibleScreenerKey = useMemo(() => {
    return visibleRows
      .slice(0, 40)
      .map((t) => `${t.category}:${t.symbol}`)
      .sort()
      .join(',');
  }, [visibleRows]);

  useEffect(() => {
    if (!onVisibleTickersChange) return;
    if (!visibleScreenerKey) {
      onVisibleTickersChange([], 'screener');
      return;
    }
    const items = visibleScreenerKey.split(',').map((pair) => {
      const idx = pair.indexOf(':');
      return {
        category: pair.slice(0, idx) as BybitCategory,
        symbol: pair.slice(idx + 1),
      };
    });
    onVisibleTickersChange(items, 'screener');
  }, [visibleScreenerKey, onVisibleTickersChange]);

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

  const handleRunAiScreener = async () => {
    if (tickers.length === 0 || scanningAi) return;
    setScanningAi(true);
    setScanError(null);

    try {
      const liquid = tickers
        .filter((t) => t.lastPrice > 0 && t.turnover24h >= 1_500_000)
        .map((t) => {
          const distFromHighPct =
            t.highPrice24h > 0 ? ((t.highPrice24h - t.lastPrice) / t.highPrice24h) * 100 : 99;
          const distFromLowPct =
            t.lowPrice24h > 0 ? ((t.lastPrice - t.lowPrice24h) / t.lowPrice24h) * 100 : 99;
          let signalTag = 'Likuiditas Tinggi';
          if (distFromHighPct <= 1.2 && t.price24hPcnt > 2) signalTag = 'Breakout High 24j';
          else if (distFromLowPct <= 1.5 && t.price24hPcnt < -2) signalTag = 'Pantulan Low 24j';
          else if (Math.abs(t.fundingRate) >= 0.03) signalTag = 'Funding Ekstrem';
          else if (t.isMeme) signalTag = 'Meme Momentum';
          return { ...t, distFromHighPct, distFromLowPct, signalTag };
        });

      const breakouts = liquid
        .filter((t) => t.distFromHighPct <= 2 && t.price24hPcnt > 2)
        .slice(0, 6);
      const squeezes = liquid
        .filter((t) => t.category !== 'spot' && Math.abs(t.fundingRate) >= 0.02)
        .sort((a, b) => Math.abs(b.fundingRate) - Math.abs(a.fundingRate))
        .slice(0, 6);
      const movers = [...liquid]
        .sort((a, b) => Math.abs(b.price24hPcnt) - Math.abs(a.price24hPcnt))
        .slice(0, 6);

      const seen = new Set<string>();
      const candidates = [...breakouts, ...squeezes, ...movers].filter((item) => {
        const key = `${item.category}:${item.symbol}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });

      if (!isBackendProxyAvailable()) {
        const local = buildLocalScreenerFallback(candidates);
        setAiPicks(local.picks);
        setMarketRegimeNote(local.marketRegimeNote);
        return;
      }

      try {
        const res = await fetch('/api/ai/screener', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ candidates }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json') || res.status === 404) {
          const local = buildLocalScreenerFallback(candidates);
          setAiPicks(local.picks);
          setMarketRegimeNote(local.marketRegimeNote);
          return;
        }
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || 'Gagal memindai pasar dengan AI');
        }
        setAiPicks(data.picks || []);
        setMarketRegimeNote(data.marketRegimeNote || '');
      } catch {
        const local = buildLocalScreenerFallback(candidates);
        setAiPicks(local.picks);
        setMarketRegimeNote(local.marketRegimeNote);
      }
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Gagal memindai peluang AI');
    } finally {
      setScanningAi(false);
    }
  };

  const totalCount = tickers.length + optionTickers.length;

  return (
    <section className="theme-card rounded-2xl overflow-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Eksplorasi Pasar & Screener AI Bybit ({totalCount.toLocaleString('en-US')} Instrumen)
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Favorites, Crypto (Spot, Perpetual, Expiry, Options, Pre-Market), TradFi, & Sektor
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setShowAllRows(false);
              }}
              placeholder="Cari pair / koin / saham..."
              className="pl-8 pr-3 py-2 sm:py-1.5 w-full text-xs bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <button
            type="button"
            onClick={handleRunAiScreener}
            disabled={scanningAi || tickers.length === 0}
            className="btn-ai-cta inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 w-full sm:w-auto text-xs rounded-xl disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanningAi ? 'animate-spin' : ''}`} />
            <span>{scanningAi ? 'Memindai Peluang...' : 'Pindai Peluang Top AI'}</span>
          </button>
        </div>
      </div>

      {/* AI Screener Spotlight Results */}
      {(aiPicks.length > 0 || scanError) && (
        <div className="p-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] space-y-3">
          {scanError ? (
            <div className="text-xs text-[var(--bear-color)]">{scanError}</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--accent-primary)]">
                  5 Peluang Pilihan AI Saat Ini
                </span>
                {marketRegimeNote && (
                  <span className="text-xs text-[var(--text-secondary)]">{marketRegimeNote}</span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
                {aiPicks.map((pick, idx) => {
                  const dirColor =
                    pick.direction === 'LONG'
                      ? 'text-[var(--bull-color)]'
                      : pick.direction === 'SHORT'
                        ? 'text-[var(--bear-color)]'
                        : 'text-[var(--accent-primary)]';
                  return (
                    <button
                      key={`${pick.category}-${pick.symbol}-${idx}`}
                      type="button"
                      onClick={() => onSelectPair(pick.symbol, pick.category)}
                      className="p-3 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--accent-primary)]/50 text-left transition-colors space-y-1.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold font-mono-num text-[var(--text-primary)]">
                          {pick.symbol}
                        </span>
                        <span className={`font-semibold font-mono-num ${dirColor}`}>
                          {pick.direction}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {pick.category === 'linear' ? 'Futures' : pick.category === 'spot' ? 'Spot' : 'Inverse'} · {pick.catalyst}
                      </div>
                      <p className="text-[11px] leading-snug text-[var(--text-secondary)] line-clamp-2">
                        {pick.reason}
                      </p>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* Level 1 Tabs: Favorites | Crypto | TradFi */}
      <div className="flex items-center gap-6 px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-sm font-medium overflow-x-auto no-scrollbar">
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
                ? 'border-[var(--accent-primary)] text-[var(--text-primary)] font-semibold'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Level 2 Product Tabs */}
      {topTab === 'crypto' && (
        <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-[var(--border-subtle)] text-xs overflow-x-auto no-scrollbar">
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
              className={`px-3 py-1.5 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                productType === pt.id
                  ? 'bg-amber-500/15 text-[var(--accent-primary)] font-semibold border border-amber-500/35'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {pt.label}
            </button>
          ))}
        </div>
      )}

      {topTab === 'tradfi' && (
        <div className="flex items-center gap-1.5 px-4 py-2.5 border-b border-[var(--border-subtle)] text-xs overflow-x-auto no-scrollbar">
          {(
            [
              { id: 'all', label: 'Semua TradFi' },
              { id: 'stock', label: 'Stocks Perpetual' },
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
              className={`px-3 py-1.5 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tradfiSubType === tf.id
                  ? 'bg-amber-500/15 text-[var(--accent-primary)] font-semibold border border-amber-500/35'
                  : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tf.label}
            </button>
          ))}
        </div>
      )}

      {/* Level 3 Quote Currency + Sector / Discovery Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <select
            value={quoteCoin}
            onChange={(e) => {
              setQuoteCoin(e.target.value);
              setShowAllRows(false);
            }}
            className="theme-pill px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] cursor-pointer shrink-0"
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
              className={`px-2.5 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sector === sec.id
                  ? 'text-[var(--accent-primary)] font-semibold bg-amber-500/12'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {sec.label}
            </button>
          ))}
        </div>

        <span className="text-[11px] font-mono-num text-[var(--text-muted)] shrink-0">
          Menampilkan {visibleRows.length} dari {filteredRows.length.toLocaleString('en-US')} hasil
        </span>
      </div>

      {/* Market List / Table */}
      {visibleRows.length === 0 ? (
        <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
          {topTab === 'favorites'
            ? 'Favorites Anda masih kosong. Klik ikon bintang pada instrumen mana pun untuk menyimpannya.'
            : 'Tidak ada instrumen yang cocok dengan filter ini saat ini.'}
        </div>
      ) : (
        <>
          {/* Mobile Tap List (< md) */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)] max-h-[520px] overflow-y-auto">
            {visibleRows.map((row) => {
              const key = `${row.category}:${row.symbol}`;
              const starred = watchlistKeys.includes(key);
              const isSelected = row.symbol === activeSymbol && row.category === activeCategory;
              const up = row.price24hPcnt >= 0;

              return (
                <div
                  key={`mob-${key}`}
                  onClick={() => onSelectPair(row.symbol, row.category)}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-[var(--bg-pill-hover)] cursor-pointer transition-colors ${
                    isSelected ? 'bg-[var(--bg-pill)]' : ''
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleWatchlist(row.symbol, row.category);
                      }}
                      aria-label={`Simpan ${row.symbol} ke Favorites`}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center text-[var(--text-muted)] hover:text-amber-500 shrink-0"
                    >
                      <Star
                        className={`w-4 h-4 ${starred ? 'fill-amber-400 text-amber-400' : ''}`}
                      />
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-mono-num font-semibold text-[var(--text-primary)] truncate">
                          {row.symbol}
                        </span>
                        {row.tags?.includes('ST') && (
                          <span className="px-1 py-px text-[9px] font-semibold rounded bg-[var(--bear-bg)] text-[var(--bear-color)] border border-[var(--bear-color)]/30 shrink-0">
                            ST
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)] truncate">
                        {getProductLabel(row)}
                        {row.isMeme ? ' · Meme' : ''}
                        {row.category !== 'spot' && row.category !== 'option'
                          ? ` · FR ${row.fundingRate.toFixed(4)}%`
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono-num shrink-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">
                      {formatPrice(row.lastPrice, row.tickSize)}
                    </div>
                    <div className="flex items-center justify-end gap-1.5 mt-0.5 text-[11px]">
                      <span className={`font-semibold ${up ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}`}>
                        {up ? '+' : ''}
                        {row.price24hPcnt.toFixed(2)}%
                      </span>
                      <span className="text-[var(--text-muted)]">
                        · {formatCompactNumber(row.turnover24h)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {!showAllRows && searchQuery.trim().length === 0 && filteredRows.length > 60 && (
              <div className="p-3 text-center bg-[var(--bg-surface-elevated)]">
                <button
                  type="button"
                  onClick={() => setShowAllRows(true)}
                  className="px-4 py-2 text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  Tampilkan semua {filteredRows.length.toLocaleString('en-US')} instrumen
                </button>
              </div>
            )}
          </div>

          {/* Desktop Sortable Table (md+) */}
          <div className="hidden md:block overflow-x-auto max-h-[380px]">
            <table className="w-full text-xs font-mono-num text-left">
              <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] sticky top-0 z-10 font-sans">
                <tr>
                  <th className="px-3 py-2.5 w-8" />
                  <th className="px-3 py-2.5 font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <span>Name</span>
                      {renderSortIcon('name')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('price')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <span>Price</span>
                      {renderSortIcon('price')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('change24h')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <span>24H %</span>
                      {renderSortIcon('change24h')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-semibold text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('volume')}
                      className="inline-flex items-center justify-end gap-1 hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <span>Volume</span>
                      {renderSortIcon('volume')}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-semibold text-right">
                    {productType === 'options' ? 'Mark IV / Delta' : 'Funding'}
                  </th>
                  <th className="px-3 py-2.5 font-semibold text-right">High / Low 24j</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {visibleRows.map((row) => {
                  const key = `${row.category}:${row.symbol}`;
                  const starred = watchlistKeys.includes(key);
                  const isSelected = row.symbol === activeSymbol && row.category === activeCategory;
                  const up = row.price24hPcnt >= 0;

                  return (
                    <tr
                      key={key}
                      onClick={() => onSelectPair(row.symbol, row.category)}
                      className={`hover:bg-[var(--bg-pill-hover)] cursor-pointer transition-colors ${
                        isSelected ? 'bg-[var(--bg-pill)]' : ''
                      }`}
                    >
                      <td
                        className="px-3 py-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(row.symbol, row.category);
                        }}
                      >
                        <button
                          type="button"
                          aria-label={`Simpan ${row.symbol} ke Favorites`}
                          className="p-0.5 text-[var(--text-muted)] hover:text-amber-500 cursor-pointer"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              starred ? 'fill-amber-400 text-amber-400' : ''
                            }`}
                          />
                        </button>
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <span className="font-semibold text-[var(--text-primary)]">{row.symbol}</span>
                        {row.tags?.includes('ST') && (
                          <span className="ml-1.5 px-1 py-px text-[9px] font-sans font-semibold rounded bg-[var(--bear-bg)] text-[var(--bear-color)] border border-[var(--bear-color)]/30">
                            ST
                          </span>
                        )}
                        <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                        <span className="font-sans text-[var(--text-secondary)]">{getProductLabel(row)}</span>
                        {row.isMeme && (
                          <>
                            <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                            <span className="font-sans text-[var(--accent-primary)] font-medium">Meme</span>
                          </>
                        )}
                        {(row.symbolType === 'innovation' || row.symbolType === 'adventure') && (
                          <>
                            <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                            <span className="font-sans text-indigo-500 font-medium">Innovation</span>
                          </>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--text-primary)] font-medium">
                        {formatPrice(row.lastPrice, row.tickSize)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-semibold ${
                          up ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                        }`}
                      >
                        {up ? '+' : ''}
                        {row.price24hPcnt.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--text-primary)] whitespace-nowrap">
                        {formatCompactNumber(row.turnover24h)} ({row.quoteCoin})
                      </td>
                      <td
                        className={`px-3 py-2 text-right ${
                          row.category === 'spot'
                            ? 'text-[var(--text-muted)]'
                            : row.category === 'option'
                              ? 'text-[var(--accent-primary)]'
                              : Math.abs(row.fundingRate) >= 0.03
                                ? 'text-[var(--accent-primary)] font-semibold'
                                : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {row.category === 'spot'
                          ? '—'
                          : row.category === 'option'
                            ? `${row.markIv?.toFixed(1) ?? '—'}% · Δ${row.delta?.toFixed(2) ?? '—'}`
                            : `${row.fundingRate.toFixed(4)}%`}
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--text-secondary)] whitespace-nowrap">
                        {formatPrice(row.highPrice24h, row.tickSize)} / {formatPrice(row.lowPrice24h, row.tickSize)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {!showAllRows && searchQuery.trim().length === 0 && filteredRows.length > 60 && (
              <div className="p-3 text-center border-t border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]">
                <button
                  type="button"
                  onClick={() => setShowAllRows(true)}
                  className="px-4 py-1.5 text-xs font-sans font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  Tampilkan semua {filteredRows.length.toLocaleString('en-US')} instrumen
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
