import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Ban,
  CheckCircle2,
  Coins,
  ExternalLink,
  Layers,
  Loader2,
  Network,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
} from 'lucide-react';
import type { BybitCategory } from '../types/trading';
import { formatCompactNumber, formatPrice } from '../utils/indicators';
import {
  inspectClientToken,
  scanClientArbitrage,
  type ArbitrageOpportunity,
  type ExchangeHealthStatus,
  type ExchangeId,
  type TokenInspectResponse,
} from '../utils/clientArbitrageEngine';

const EXCHANGE_LABELS: Record<ExchangeId, string> = {
  binance: 'Binance',
  bybit: 'Bybit',
  okx: 'OKX',
  bitget: 'Bitget',
  kucoin: 'KuCoin',
  gate: 'Gate.io',
  htx: 'HTX',
  mexc: 'MEXC',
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

function extractBaseCoin(symbol: string): string {
  const clean = symbol.toUpperCase();
  if (clean.includes('-')) return clean.split('-')[0] || 'BTC';
  return clean.replace(/(USDT|USDC|USD|PERP)$/i, '') || 'BTC';
}

function formatTokenAmount(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (val === 0) return '0';
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 10_000) return `${(val / 1_000).toFixed(2)}K`;
  if (val >= 100) return val.toFixed(2);
  if (val >= 1) return val.toFixed(4);
  if (val >= 0.001) return val.toFixed(5);
  return val.toFixed(7).replace(/0+$/, '').replace(/\.$/, '');
}

async function tryFetchJsonApi<T>(url: string, timeoutMs = 5500): Promise<T | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || data.ok !== true) return null;
    return data as T;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

interface ArbitragePanelProps {
  activeSymbol: string;
  onSelectPair: (symbol: string, category: BybitCategory) => void;
}

export const ArbitragePanel: React.FC<ArbitragePanelProps> = ({
  activeSymbol,
  onSelectPair,
}) => {
  const [selectedExchanges, setSelectedExchanges] = useState<ExchangeId[]>(ALL_EXCHANGE_IDS);
  const [capitalUsdt, setCapitalUsdt] = useState<number>(1000);
  const [minVolumeUsd, setMinVolumeUsd] = useState<number>(100_000);
  const [filterMode, setFilterMode] = useState<
    'all' | 'sufficient_qty' | 'verified_open' | 'ready'
  >('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [liveStreamEnabled, setLiveStreamEnabled] = useState<boolean>(true);
  const [transportMode, setTransportMode] = useState<
    'connecting' | 'sse' | 'server_poll' | 'direct_browser' | 'paused'
  >('connecting');

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [exchangesHealth, setExchangesHealth] = useState<ExchangeHealthStatus[]>([]);
  const [opportunities, setOpportunities] = useState<ArbitrageOpportunity[]>([]);
  const [totalCoinsScanned, setTotalCoinsScanned] = useState<number>(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  // Remembers whether /api/arbitrage/* exists on this host (false on static Cloudflare Workers)
  const backendAvailableRef = useRef<'unknown' | 'yes' | 'no'>('unknown');

  // Price tick direction flash tracking
  const prevOppMapRef = useRef<Map<string, { ask: number; bid: number; net: number }>>(new Map());
  const [priceTicks, setPriceTicks] = useState<
    Record<string, { askDir: 'up' | 'down' | null; bidDir: 'up' | 'down' | null }>
  >({});

  // Token Fee, Orderbook Depth & Kirim/Terima Inspector
  const [inspectedCoin, setInspectedCoin] = useState<string>(() => extractBaseCoin(activeSymbol));
  const [customTokenQtyInput, setCustomTokenQtyInput] = useState<string>('');
  const [tokenDetail, setTokenDetail] = useState<TokenInspectResponse | null>(null);
  const [loadingToken, setLoadingToken] = useState<boolean>(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  const parsedCustomTokenQty = useMemo(() => {
    const n = Number(customTokenQtyInput);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }, [customTokenQtyInput]);

  const applyScanSnapshot = useCallback((data: any) => {
    const nextOpps: ArbitrageOpportunity[] = Array.isArray(data?.opportunities)
      ? data.opportunities
      : [];

    const nextTicks: Record<string, { askDir: 'up' | 'down' | null; bidDir: 'up' | 'down' | null }> =
      {};
    const nextPrevMap = new Map<string, { ask: number; bid: number; net: number }>();

    for (const o of nextOpps) {
      const prev = prevOppMapRef.current.get(o.id);
      if (prev) {
        const askDir =
          o.buyAsk > prev.ask ? 'up' : o.buyAsk < prev.ask ? 'down' : null;
        const bidDir =
          o.sellBid > prev.bid ? 'up' : o.sellBid < prev.bid ? 'down' : null;
        if (askDir || bidDir) {
          nextTicks[o.id] = { askDir, bidDir };
        }
      }
      nextPrevMap.set(o.id, { ask: o.buyAsk, bid: o.sellBid, net: o.netProfitUsd });
    }

    prevOppMapRef.current = nextPrevMap;
    setPriceTicks(nextTicks);
    setExchangesHealth(Array.isArray(data?.exchanges) ? data.exchanges : []);
    setOpportunities(nextOpps);
    setTotalCoinsScanned(Number(data?.totalCoinsScanned) || 0);
    setLastUpdatedAt(Number(data?.fetchedAt) || Date.now());
    setLoading(false);
    setScanError(null);
  }, []);

  const runDirectBrowserCycle = useCallback(
    async (forceRefresh = false) => {
      const safeCap = Math.max(10, capitalUsdt || 1000);
      const [scanData, tokData] = await Promise.all([
        scanClientArbitrage({
          capitalUsdt: safeCap,
          minVolumeUsd,
          maxSpreadPct: 25,
          exchanges: selectedExchanges,
          forceRefresh,
        }),
        inspectClientToken(inspectedCoin, safeCap, parsedCustomTokenQty),
      ]);
      applyScanSnapshot(scanData);
      setTokenDetail(tokData);
      setLoadingToken(false);
      setTokenError(null);
    },
    [
      applyScanSnapshot,
      capitalUsdt,
      inspectedCoin,
      minVolumeUsd,
      parsedCustomTokenQty,
      selectedExchanges,
    ]
  );

  const fetchManualRefresh = useCallback(async () => {
    setRefreshing(true);
    setScanError(null);
    try {
      const safeCap = Math.max(10, capitalUsdt || 1000);
      if (backendAvailableRef.current !== 'no') {
        const qs = new URLSearchParams({
          capital: String(safeCap),
          minVolume: String(minVolumeUsd),
          maxSpread: '25',
          exchanges: selectedExchanges.join(','),
          refresh: 'true',
        });
        const tokQs = new URLSearchParams({
          coin: inspectedCoin,
          capital: String(safeCap),
        });
        if (parsedCustomTokenQty) tokQs.set('tokenQty', String(parsedCustomTokenQty));

        const [scanJson, tokJson] = await Promise.all([
          tryFetchJsonApi<any>(`/api/arbitrage/scan?${qs.toString()}`, 7000),
          tryFetchJsonApi<TokenInspectResponse>(`/api/arbitrage/token?${tokQs.toString()}`, 7000),
        ]);

        if (scanJson) {
          backendAvailableRef.current = 'yes';
          applyScanSnapshot(scanJson);
          if (tokJson) {
            setTokenDetail(tokJson);
            setTokenError(null);
          }
          return;
        }
        backendAvailableRef.current = 'no';
      }

      setTransportMode('direct_browser');
      await runDirectBrowserCycle(true);
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Gagal memperbarui data real-time.');
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }, [
    applyScanSnapshot,
    capitalUsdt,
    inspectedCoin,
    minVolumeUsd,
    parsedCustomTokenQty,
    runDirectBrowserCycle,
    selectedExchanges,
  ]);

  const fetchTokenInspectOnce = useCallback(
    async (coin: string) => {
      const cleaned = coin.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (!cleaned) return;
      const isDifferentCoin = cleaned !== inspectedCoin;
      if (isDifferentCoin) {
        setCustomTokenQtyInput('');
      }
      setInspectedCoin(cleaned);
      setLoadingToken(true);
      setTokenError(null);
      try {
        const safeCap = Math.max(10, capitalUsdt || 1000);
        const qtyToUse = isDifferentCoin ? undefined : parsedCustomTokenQty;

        if (backendAvailableRef.current !== 'no') {
          const qs = new URLSearchParams({
            coin: cleaned,
            capital: String(safeCap),
          });
          if (qtyToUse) qs.set('tokenQty', String(qtyToUse));

          const data = await tryFetchJsonApi<TokenInspectResponse>(
            `/api/arbitrage/token?${qs.toString()}`,
            6500
          );
          if (data) {
            backendAvailableRef.current = 'yes';
            setTokenDetail(data);
            return;
          }
          backendAvailableRef.current = 'no';
        }

        const direct = await inspectClientToken(cleaned, safeCap, qtyToUse);
        setTokenDetail(direct);
      } catch (err) {
        setTokenError(err instanceof Error ? err.message : 'Gagal memuat detail orderbook token.');
      } finally {
        setLoadingToken(false);
      }
    },
    [capitalUsdt, inspectedCoin, parsedCustomTokenQty]
  );

  // Dual-Mode Real-Time Transport:
  // 1) Full-Stack Server (Express): instant REST hydrate + SSE stream (~2.2s) with auto REST-poll fallback
  // 2) Static Deploy (e.g. Cloudflare Workers): automatic Direct-Browser Public API polling (~2.5s)
  useEffect(() => {
    if (!liveStreamEnabled) {
      setTransportMode('paused');
      return;
    }

    let cancelled = false;
    let es: EventSource | null = null;
    let pollTimer: number | null = null;
    let pollInFlight = false;

    const safeCap = Math.max(10, capitalUsdt || 1000);
    const buildServerQs = () => {
      const qs = new URLSearchParams({
        capital: String(safeCap),
        minVolume: String(minVolumeUsd),
        maxSpread: '25',
        exchanges: selectedExchanges.join(','),
        coin: inspectedCoin,
      });
      if (parsedCustomTokenQty) qs.set('tokenQty', String(parsedCustomTokenQty));
      return qs;
    };

    const startDirectBrowserPolling = () => {
      if (cancelled) return;
      setTransportMode('direct_browser');
      const tick = async () => {
        if (cancelled || pollInFlight) return;
        pollInFlight = true;
        try {
          await runDirectBrowserCycle(false);
        } catch (err) {
          if (!cancelled) {
            setScanError(
              err instanceof Error
                ? err.message
                : 'Gagal menarik harga langsung dari bursa publik.'
            );
            setLoading(false);
          }
        } finally {
          pollInFlight = false;
        }
      };
      void tick();
      pollTimer = window.setInterval(() => void tick(), 2600);
    };

    const startServerRestPolling = () => {
      if (cancelled) return;
      setTransportMode('server_poll');
      const tick = async () => {
        if (cancelled || pollInFlight) return;
        pollInFlight = true;
        try {
          const qs = buildServerQs();
          const tokQs = new URLSearchParams({ coin: inspectedCoin, capital: String(safeCap) });
          if (parsedCustomTokenQty) tokQs.set('tokenQty', String(parsedCustomTokenQty));
          const [scanJson, tokJson] = await Promise.all([
            tryFetchJsonApi<any>(`/api/arbitrage/scan?${qs.toString()}`, 6000),
            tryFetchJsonApi<TokenInspectResponse>(`/api/arbitrage/token?${tokQs.toString()}`, 6000),
          ]);
          if (cancelled) return;
          if (scanJson) {
            applyScanSnapshot(scanJson);
            if (tokJson) {
              setTokenDetail(tokJson);
              setLoadingToken(false);
            }
          } else {
            // Backend stopped responding -> switch to direct browser
            if (pollTimer !== null) {
              window.clearInterval(pollTimer);
              pollTimer = null;
            }
            backendAvailableRef.current = 'no';
            pollInFlight = false;
            startDirectBrowserPolling();
            return;
          }
        } finally {
          pollInFlight = false;
        }
      };
      void tick();
      pollTimer = window.setInterval(() => void tick(), 2800);
    };

    const startServerSse = () => {
      if (cancelled) return;
      const qs = buildServerQs();
      let sseErrorCount = 0;
      let receivedFirstFrame = false;

      const sseFallbackGuard = window.setTimeout(() => {
        if (!cancelled && !receivedFirstFrame) {
          es?.close();
          es = null;
          startServerRestPolling();
        }
      }, 6500);

      es = new EventSource(`/api/arbitrage/stream?${qs.toString()}`);

      es.onopen = () => {
        if (cancelled) return;
        setTransportMode('sse');
        setScanError(null);
      };

      es.addEventListener('snapshot', (evt) => {
        if (cancelled) return;
        try {
          const payload = JSON.parse((evt as MessageEvent).data) as {
            ok?: boolean;
            scan?: any;
            token?: TokenInspectResponse;
          };
          receivedFirstFrame = true;
          sseErrorCount = 0;
          window.clearTimeout(sseFallbackGuard);
          setTransportMode('sse');
          if (payload.scan) applyScanSnapshot(payload.scan);
          if (payload.token) {
            setTokenDetail(payload.token);
            setLoadingToken(false);
            setTokenError(null);
          }
        } catch {
          // ignore malformed frame
        }
      });

      es.onerror = () => {
        if (cancelled) return;
        sseErrorCount += 1;
        if (sseErrorCount >= 2) {
          window.clearTimeout(sseFallbackGuard);
          es?.close();
          es = null;
          startServerRestPolling();
        }
      };
    };

    const boot = async () => {
      if (backendAvailableRef.current === 'no') {
        startDirectBrowserPolling();
        return;
      }

      setTransportMode('connecting');

      if (backendAvailableRef.current === 'yes') {
        startServerSse();
        return;
      }

      // First probe: verify whether /api/arbitrage/scan serves real JSON on this deployment
      const qs = buildServerQs();
      const tokQs = new URLSearchParams({ coin: inspectedCoin, capital: String(safeCap) });
      if (parsedCustomTokenQty) tokQs.set('tokenQty', String(parsedCustomTokenQty));

      const [initialScan, initialToken] = await Promise.all([
        tryFetchJsonApi<any>(`/api/arbitrage/scan?${qs.toString()}`, 5500),
        tryFetchJsonApi<TokenInspectResponse>(`/api/arbitrage/token?${tokQs.toString()}`, 5500),
      ]);

      if (cancelled) return;

      if (initialScan) {
        backendAvailableRef.current = 'yes';
        applyScanSnapshot(initialScan);
        if (initialToken) {
          setTokenDetail(initialToken);
          setLoadingToken(false);
          setTokenError(null);
        }
        startServerSse();
      } else {
        backendAvailableRef.current = 'no';
        startDirectBrowserPolling();
      }
    };

    void boot();

    return () => {
      cancelled = true;
      es?.close();
      if (pollTimer !== null) {
        window.clearInterval(pollTimer);
      }
    };
  }, [
    applyScanSnapshot,
    capitalUsdt,
    inspectedCoin,
    liveStreamEnabled,
    minVolumeUsd,
    parsedCustomTokenQty,
    runDirectBrowserCycle,
    selectedExchanges,
  ]);

  const toggleExchange = (id: ExchangeId) => {
    setSelectedExchanges((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 2) return prev;
        return prev.filter((x) => x !== id);
      }
      return [...prev, id];
    });
  };

  const visibleOpportunities = useMemo(() => {
    const q = searchQuery.trim().toUpperCase();
    return opportunities.filter((opp) => {
      if (q && !opp.coin.includes(q) && !opp.symbol.includes(q)) return false;
      if (filterMode === 'sufficient_qty' && opp.quantity.liquidityVerdict !== 'CUKUP') return false;
      if (filterMode === 'verified_open' && opp.transferStatus !== 'VERIFIED_OPEN') return false;
      if (
        filterMode === 'ready' &&
        (opp.quantity.liquidityVerdict !== 'CUKUP' ||
          opp.transferStatus !== 'VERIFIED_OPEN' ||
          opp.netProfitUsd <= 0)
      ) {
        return false;
      }
      return true;
    });
  }, [filterMode, opportunities, searchQuery]);

  const summaryStats = useMemo(() => {
    const readyCount = opportunities.filter(
      (o) =>
        o.transferStatus === 'VERIFIED_OPEN' &&
        o.quantity.liquidityVerdict === 'CUKUP' &&
        o.netProfitUsd > 0
    ).length;
    const thinQtyCount = opportunities.filter(
      (o) => o.quantity.liquidityVerdict !== 'CUKUP'
    ).length;
    const activeExchangesCount = exchangesHealth.filter((e) => e.ok).length;
    return { readyCount, thinQtyCount, activeExchangesCount };
  }, [exchangesHealth, opportunities]);

  const renderTransferStatus = (opp: ArbitrageOpportunity) => {
    if (opp.transferStatus === 'VERIFIED_OPEN') {
      const extraCount = Math.max(0, opp.matchingOpenNetworks.length - 1);
      return (
        <div className="space-y-0.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--bull-color)]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>Bisa Kirim &amp; Terima</span>
          </div>
          {opp.bestNetwork && (
            <p className="text-[11px] text-[var(--text-secondary)]">
              Via{' '}
              <span className="font-mono font-semibold text-[var(--text-primary)]">
                {opp.bestNetwork.canonicalNetwork}
              </span>
              {extraCount > 0 ? ` (+${extraCount} chain)` : ''}
            </p>
          )}
        </div>
      );
    }

    if (opp.transferStatus === 'BLOCKED') {
      return (
        <div className="space-y-0.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--bear-color)]">
            <Ban className="w-3.5 h-3.5 shrink-0" />
            <span>Kirim / Terima Tutup</span>
          </div>
          <p className="text-[11px] text-[var(--text-muted)] line-clamp-2 max-w-[200px]">
            {opp.transferReason}
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-0.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-primary)]">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Cek Wallet Manual</span>
        </div>
        <p className="text-[11px] text-[var(--text-muted)] line-clamp-2 max-w-[200px]">
          {opp.bestNetwork
            ? `Kirim ${EXCHANGE_LABELS[opp.buyExchange]} (${opp.bestNetwork.canonicalNetwork}) aktif`
            : opp.transferReason}
        </p>
      </div>
    );
  };

  const renderQuantityCell = (opp: ArbitrageOpportunity) => {
    const q = opp.quantity;
    const verdictColor =
      q.liquidityVerdict === 'CUKUP'
        ? 'text-[var(--bull-color)]'
        : q.liquidityVerdict === 'SEBAGIAN'
          ? 'text-[var(--accent-primary)]'
          : 'text-[var(--bear-color)]';
    const barColor =
      q.liquidityVerdict === 'CUKUP'
        ? 'bg-[var(--bull-color)]'
        : q.liquidityVerdict === 'SEBAGIAN'
          ? 'bg-[var(--accent-primary)]'
          : 'bg-[var(--bear-color)]';

    return (
      <div className="space-y-1 min-w-[175px]">
        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
          <span className={`font-bold ${verdictColor}`}>
            {formatTokenAmount(q.executableTokenQty)} {opp.coin}
          </span>
          <span className="text-[var(--text-muted)]">
            {q.liquidityMatchPct.toFixed(0)}%
          </span>
        </div>

        {/* Fill Coverage Bar */}
        <div className="w-full h-1.5 rounded-full bg-[var(--bg-app)] overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${barColor}`}
            style={{ width: `${Math.max(4, Math.min(100, q.liquidityMatchPct))}%` }}
          />
        </div>

        <div className="text-[10px] font-mono text-[var(--text-secondary)]">
          Butuh {formatTokenAmount(q.requiredTokenQty)} · Real ${q.executableCapitalUsd.toFixed(0)}
        </div>

        <div className="text-[10px] text-[var(--text-muted)] flex items-center gap-1">
          {q.orderbookVerified ? (
            <span className="text-[var(--bull-color)] font-medium">Book Live</span>
          ) : (
            <span>Book L1</span>
          )}
          <span aria-hidden="true">·</span>
          <span>
            Ask {formatTokenAmount(q.buyAvailableQty)} / Bid {formatTokenAmount(q.sellAvailableQty)}
          </span>
        </div>

        {q.meetsMinWithdraw === false && q.minWithdrawToken !== null && (
          <div className="text-[10px] font-semibold text-[var(--bear-color)]">
            &lt; Min tarik ({formatTokenAmount(q.minWithdrawToken)} {opp.coin})
          </div>
        )}
      </div>
    );
  };

  const isLiveActive =
    transportMode === 'sse' ||
    transportMode === 'server_poll' ||
    transportMode === 'direct_browser';

  const transportLabel =
    transportMode === 'sse'
      ? 'Stream Real-Time Aktif (~2d)'
      : transportMode === 'direct_browser'
        ? `Live Langsung (${summaryStats.activeExchangesCount || 6} Bursa)`
        : transportMode === 'server_poll'
          ? 'Live Real-Time (~3d)'
          : transportMode === 'paused'
            ? 'Live Dijeda'
            : 'Menghubungkan Bursa Publik...';

  return (
    <section className="theme-card rounded-2xl p-3.5 sm:p-5 space-y-4 sm:space-y-5 w-full min-w-0 max-w-full overflow-hidden">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-4 border-b border-[var(--border-subtle)] min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <Network className="w-5 h-5 text-[var(--accent-primary)] shrink-0" />
            <h2 className="font-display font-bold text-base sm:text-lg text-[var(--text-primary)] leading-snug">
              Arbitrase Multi-Exchange Real-Time &amp; Verifikasi Orderbook
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <Activity
                className={`w-3.5 h-3.5 shrink-0 ${
                  isLiveActive ? 'text-[var(--bull-color)] animate-pulse' : 'text-[var(--text-muted)]'
                }`}
              />
              {transportLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span>{summaryStats.activeExchangesCount || (transportMode === 'direct_browser' ? 6 : 8)} bursa aktif</span>
            <span aria-hidden="true">·</span>
            <span>{totalCoinsScanned} koin dipindai</span>
            <span aria-hidden="true">·</span>
            <span className="text-[var(--bull-color)] font-medium">
              {summaryStats.readyCount} siap eksekusi
            </span>
            {summaryStats.thinQtyCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--accent-primary)]">
                  {summaryStats.thinQtyCount} likuiditas tipis
                </span>
              </>
            )}
            {lastUpdatedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[var(--text-muted)]">
                  {new Date(lastUpdatedAt).toLocaleTimeString('id-ID', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLiveStreamEnabled((v) => !v)}
            className={`px-3 py-2 min-h-[38px] rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              liveStreamEnabled
                ? 'bg-[var(--bull-bg)] border-[var(--bull-color)]/40 text-[var(--bull-color)]'
                : 'theme-pill text-[var(--text-secondary)]'
            }`}
          >
            {liveStreamEnabled ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{liveStreamEnabled ? 'Real-Time LIVE' : 'Lanjutkan Live'}</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchManualRefresh()}
            disabled={refreshing || loading}
            className="theme-pill px-3.5 py-2 min-h-[38px] rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[var(--bg-pill-hover)] disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Memindai...' : 'Pindai Paksa'}</span>
          </button>
        </div>
      </div>

      {/* Exchange Selector Strip */}
      <div className="space-y-2 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
          <span className="font-medium text-[var(--text-primary)]">
            Bursa Public API (harga Bid/Ask + Orderbook 20-Level real-time):
          </span>
          <span className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--bull-color)] shrink-0" />
            = mendukung cek status Kirim/Terima &amp; fee jaringan publik
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {ALL_EXCHANGE_IDS.map((id) => {
            const active = selectedExchanges.includes(id);
            const h = exchangesHealth.find((x) => x.id === id);
            const isProxyOnlyInDirectMode =
              transportMode === 'direct_browser' && (id === 'kucoin' || id === 'mexc');
            const hasWalletApi =
              id === 'binance' ||
              id === 'bitget' ||
              id === 'kucoin' ||
              id === 'gate' ||
              id === 'htx';
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleExchange(id)}
                className={`px-2.5 py-2 rounded-xl border text-left transition-all cursor-pointer min-w-0 ${
                  active && !isProxyOnlyInDirectMode
                    ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-primary)]/50 text-[var(--text-primary)] shadow-sm'
                    : 'bg-[var(--bg-app)]/50 border-[var(--border-subtle)] text-[var(--text-muted)] opacity-60 hover:opacity-90'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-semibold truncate">{EXCHANGE_LABELS[id]}</span>
                  {hasWalletApi && (
                    <ShieldCheck
                      className="w-3.5 h-3.5 text-[var(--bull-color)] shrink-0"
                      aria-label="Mendukung cek status wallet publik"
                    />
                  )}
                </div>
                <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] font-mono text-[var(--text-muted)]">
                  <span className="truncate">
                    Fee{' '}
                    {h
                      ? `${h.takerFeePct}%`
                      : id === 'htx'
                        ? '0.2%'
                        : id === 'mexc'
                          ? '0.05%'
                          : '0.1%'}
                  </span>
                  <span className="shrink-0">
                    {h
                      ? h.ok
                        ? `${h.tickerCount} pair`
                        : isProxyOnlyInDirectMode
                          ? 'Proxy'
                          : 'Offline'
                      : '...'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Controls: Capital Simulator, Liquidity Filter, Status Filter, Token Search */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3 space-y-1">
          <label
            htmlFor="arb-capital-input"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Modal Arbitrase (USDT)
          </label>
          <div className="flex items-center gap-1.5">
            <input
              id="arb-capital-input"
              type="number"
              min={10}
              max={10000000}
              step={100}
              value={capitalUsdt}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n) && n >= 0) setCapitalUsdt(n);
              }}
              className="w-full px-3 py-2 min-h-[38px] rounded-xl text-xs font-mono bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
            />
            {[250, 1000, 5000].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCapitalUsdt(preset)}
                className={`px-2 py-2 min-h-[38px] rounded-xl text-[11px] font-mono border transition-colors cursor-pointer ${
                  capitalUsdt === preset
                    ? 'bg-[var(--bg-surface-elevated)] border-[var(--accent-primary)] text-[var(--text-primary)]'
                    : 'theme-pill text-[var(--text-secondary)]'
                }`}
              >
                ${preset >= 1000 ? `${preset / 1000}k` : preset}
              </button>
            ))}
          </div>
        </div>

        <div className="md:col-span-2 space-y-1">
          <label
            htmlFor="arb-min-vol"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Min Volume 24j
          </label>
          <select
            id="arb-min-vol"
            value={minVolumeUsd}
            onChange={(e) => setMinVolumeUsd(Number(e.target.value))}
            className="w-full px-3 py-2 min-h-[38px] rounded-xl text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
          >
            <option value={25000}>$25K+</option>
            <option value={100000}>$100K+</option>
            <option value={500000}>$500K+</option>
            <option value={1000000}>$1M+</option>
            <option value={5000000}>$5M+</option>
          </select>
        </div>

        <div className="md:col-span-4 space-y-1">
          <span className="block text-xs font-medium text-[var(--text-secondary)]">
            Filter Likuiditas &amp; Transfer
          </span>
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[var(--bg-app)] border border-[var(--border-subtle)]">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'sufficient_qty', label: 'Token Cukup' },
                { id: 'verified_open', label: 'Kirim/Terima' },
                { id: 'ready', label: 'Siap Gas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-1.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors truncate cursor-pointer ${
                  filterMode === tab.id
                    ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-sm font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="md:col-span-3 space-y-1">
          <label
            htmlFor="arb-search-token"
            className="block text-xs font-medium text-[var(--text-secondary)]"
          >
            Cari / Inspeksi Token
          </label>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (searchQuery.trim()) {
                void fetchTokenInspectOnce(searchQuery);
              }
            }}
            className="flex items-center gap-1.5"
          >
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="arb-search-token"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="BTC, SOL, XRP..."
                className="w-full pl-8 pr-2.5 py-2 min-h-[38px] rounded-xl text-xs bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)] uppercase placeholder:normal-case"
              />
            </div>
            <button
              type="submit"
              disabled={!searchQuery.trim() || loadingToken}
              className="theme-pill px-3 py-2 min-h-[38px] rounded-xl text-xs font-semibold hover:bg-[var(--bg-pill-hover)] disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              Cek Book
            </button>
          </form>
        </div>
      </div>

      {scanError && (
        <div className="rounded-xl p-3 bg-[var(--bear-bg)] text-[var(--bear-color)] text-xs font-medium">
          {scanError}
        </div>
      )}

      {/* Main Real-Time Arbitrage Opportunities Table */}
      <div className="theme-elevated rounded-2xl overflow-hidden">
        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <Loader2 className="w-6 h-6 animate-spin text-[var(--accent-primary)]" />
            <span>Menarik harga real-time &amp; kedalaman orderbook 20-level dari 8 bursa publik...</span>
          </div>
        ) : visibleOpportunities.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2 text-xs text-[var(--text-secondary)]">
            <p className="font-medium text-[var(--text-primary)]">
              Belum ada peluang yang memenuhi syarat filter saat ini.
            </p>
            <p>
              Jika filter <strong>Token Cukup</strong> atau <strong>Siap Gas</strong> aktif, coba perkecil Modal Arbitrase (mis. $250) atau ubah ke <strong>Semua</strong> untuk melihat peluang dengan likuiditas orderbook parsial.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[980px]">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] uppercase tracking-wider">
                  <th className="py-3 px-3.5 font-semibold">Token</th>
                  <th className="py-3 px-3 font-semibold">Harga Real-Time (Ask → Bid)</th>
                  <th className="py-3 px-3 font-semibold">Jumlah Token (Orderbook)</th>
                  <th className="py-3 px-3 font-semibold">Fee Trading &amp; Tarik</th>
                  <th className="py-3 px-3 font-semibold">Status Kirim &amp; Terima</th>
                  <th className="py-3 px-3 font-semibold text-right">Net Profit Nyata</th>
                  <th className="py-3 px-3.5 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                {visibleOpportunities.slice(0, 35).map((opp) => {
                  const isSelected = inspectedCoin === opp.coin;
                  const netPos = opp.netProfitUsd > 0;
                  const tick = priceTicks[opp.id];
                  return (
                    <tr
                      key={opp.id}
                      onClick={() => void fetchTokenInspectOnce(opp.coin)}
                      className={`transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--accent-primary)]/10'
                          : 'hover:bg-[var(--bg-pill)]/50'
                      }`}
                    >
                      <td className="py-3 px-3.5 align-top">
                        <div className="font-display font-bold text-sm text-[var(--text-primary)]">
                          {opp.coin}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          USDT · {opp.exchangeCount} bursa
                        </div>
                        <div className="mt-1 font-mono text-[11px] font-semibold text-[var(--bull-color)]">
                          +{opp.grossSpreadPct.toFixed(2)}%
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">
                        <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                          <span className="text-[var(--bull-color)]">
                            {EXCHANGE_LABELS[opp.buyExchange]}
                          </span>
                          <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                          <span className="text-[var(--accent-primary)]">
                            {EXCHANGE_LABELS[opp.sellExchange]}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] flex items-center gap-1">
                          <span
                            className={
                              tick?.askDir === 'down'
                                ? 'text-[var(--bull-color)] font-bold'
                                : tick?.askDir === 'up'
                                  ? 'text-[var(--bear-color)] font-bold'
                                  : 'text-[var(--text-primary)]'
                            }
                          >
                            {formatPrice(opp.buyAsk)}
                          </span>
                          <span className="text-[var(--text-muted)]">→</span>
                          <span
                            className={
                              tick?.bidDir === 'up'
                                ? 'text-[var(--bull-color)] font-bold'
                                : tick?.bidDir === 'down'
                                  ? 'text-[var(--bear-color)] font-bold'
                                  : 'text-[var(--text-primary)]'
                            }
                          >
                            {formatPrice(opp.sellBid)}
                          </span>
                        </div>
                        {opp.quantity.orderbookVerified &&
                          opp.quantity.executableTokenQty > 0 &&
                          (Math.abs(opp.quantity.vwapBuyPrice - opp.buyAsk) / opp.buyAsk > 0.0005 ||
                            Math.abs(opp.quantity.vwapSellPrice - opp.sellBid) / opp.sellBid >
                              0.0005) && (
                            <div className="text-[10px] font-mono text-[var(--text-muted)]">
                              VWAP: {formatPrice(opp.quantity.vwapBuyPrice)} →{' '}
                              {formatPrice(opp.quantity.vwapSellPrice)}
                            </div>
                          )}
                        <div className="text-[10px] text-[var(--text-muted)]">
                          Vol 24j: ${formatCompactNumber(opp.buyVolume24h)} / $
                          {formatCompactNumber(opp.sellVolume24h)}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">{renderQuantityCell(opp)}</td>

                      <td className="py-3 px-3 align-top font-mono text-[11px] space-y-0.5">
                        <div className="text-[var(--text-secondary)]">
                          Trade: ${opp.tradingFeeTotalUsd.toFixed(2)}{' '}
                          <span className="text-[var(--text-muted)]">
                            ({opp.buyTakerFeePct}%+{opp.sellTakerFeePct}%)
                          </span>
                        </div>
                        <div className="text-[var(--text-secondary)]">
                          Tarik:{' '}
                          {opp.withdrawFeeToken !== null ? (
                            <span className="text-[var(--text-primary)]">
                              {formatTokenAmount(opp.withdrawFeeToken)} {opp.coin}{' '}
                              {opp.withdrawFeeUsd !== null
                                ? `($${opp.withdrawFeeUsd.toFixed(2)})`
                                : ''}
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">Cek bursa</span>
                          )}
                        </div>
                      </td>

                      <td className="py-3 px-3 align-top">{renderTransferStatus(opp)}</td>

                      <td className="py-3 px-3 align-top text-right font-mono">
                        <div
                          className={`text-sm font-bold ${
                            netPos ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {netPos ? '+' : ''}${opp.netProfitUsd.toFixed(2)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            netPos ? 'text-[var(--bull-color)]' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {netPos ? '+' : ''}
                          {opp.netSpreadPct.toFixed(2)}%
                        </div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          modal ${opp.quantity.executableCapitalUsd.toFixed(0)}
                        </div>
                      </td>

                      <td
                        className="py-3 px-3.5 align-top text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void fetchTokenInspectOnce(opp.coin)}
                            className="theme-pill px-2.5 py-1.5 rounded-lg text-[11px] font-semibold hover:bg-[var(--bg-pill-hover)] cursor-pointer"
                          >
                            Orderbook
                          </button>
                          {(opp.buyExchange === 'bybit' || opp.sellExchange === 'bybit') && (
                            <button
                              type="button"
                              onClick={() => onSelectPair(opp.symbol, 'spot')}
                              title={`Buka grafik ${opp.symbol} di Bybit`}
                              className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Per-Token Real-Time Orderbook Depth, Token Quantity Simulator & Kirim/Terima Matrix */}
      <div className="theme-elevated rounded-2xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
          <div className="space-y-0.5">
            <h3 className="font-display font-bold text-sm sm:text-base text-[var(--text-primary)] flex items-center gap-2">
              <Coins className="w-4 h-4 text-[var(--accent-primary)]" />
              Inspektor Real-Time Orderbook, Jumlah Token &amp; Fee: {inspectedCoin}
            </h3>
            <p className="text-xs text-[var(--text-secondary)]">
              Memeriksa kedalaman orderbook 20-level secara langsung di semua bursa untuk memastikan jumlah token yang mau di-arbitrase benar-benar tersedia di harga profit.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Custom Token Quantity Input */}
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="arb-custom-token-qty"
                className="text-xs font-medium text-[var(--text-secondary)] whitespace-nowrap"
              >
                Jumlah {inspectedCoin}:
              </label>
              <input
                id="arb-custom-token-qty"
                type="number"
                min={0}
                step="any"
                value={customTokenQtyInput}
                onChange={(e) => setCustomTokenQtyInput(e.target.value)}
                placeholder={
                  tokenDetail?.bestOpportunity
                    ? formatTokenAmount(tokenDetail.bestOpportunity.quantity.requiredTokenQty)
                    : 'Otomatis'
                }
                className="w-28 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-[var(--bg-app)] border border-[var(--border-subtle)] text-[var(--text-primary)]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'SUI', 'ARB'].map((quickCoin) => (
                <button
                  key={quickCoin}
                  type="button"
                  onClick={() => void fetchTokenInspectOnce(quickCoin)}
                  className={`px-2 py-1 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                    inspectedCoin === quickCoin
                      ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)] text-[var(--accent-primary)]'
                      : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {quickCoin}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loadingToken && !tokenDetail ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-primary)]" />
            <span>Menarik orderbook 20-level &amp; fee jaringan {inspectedCoin}...</span>
          </div>
        ) : tokenError ? (
          <div className="rounded-xl p-3 bg-[var(--bear-bg)] text-[var(--bear-color)] text-xs">
            {tokenError}
          </div>
        ) : tokenDetail && tokenDetail.rows.length > 0 ? (
          <div className="space-y-4">
            {/* Live Orderbook Execution Summary for Inspected Coin */}
            {tokenDetail.bestOpportunity && (
              <div className="rounded-xl p-3.5 bg-[var(--bg-app)] border border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Rute Terbaik {tokenDetail.coin}:
                    </span>
                    <span className="font-semibold text-[var(--bull-color)]">
                      Beli {EXCHANGE_LABELS[tokenDetail.bestOpportunity.buyExchange]} (Ask{' '}
                      {formatPrice(tokenDetail.bestOpportunity.buyAsk)})
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                    <span className="font-semibold text-[var(--accent-primary)]">
                      Jual {EXCHANGE_LABELS[tokenDetail.bestOpportunity.sellExchange]} (Bid{' '}
                      {formatPrice(tokenDetail.bestOpportunity.sellBid)})
                    </span>
                  </div>
                  <div className="font-mono text-xs font-bold">
                    <span className="text-[var(--text-secondary)] font-normal mr-2">
                      VWAP Spread +{tokenDetail.bestOpportunity.grossSpreadPct.toFixed(3)}% ·
                    </span>
                    <span
                      className={
                        tokenDetail.bestOpportunity.netProfitUsd > 0
                          ? 'text-[var(--bull-color)]'
                          : 'text-[var(--bear-color)]'
                      }
                    >
                      Net {tokenDetail.bestOpportunity.netProfitUsd >= 0 ? '+' : ''}$
                      {tokenDetail.bestOpportunity.netProfitUsd.toFixed(2)}
                    </span>
                  </div>
                </div>

                {/* Real-Time Token Quantity Verification Metrics */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                  <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">Target Jumlah Token</div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
                      {formatTokenAmount(tokenDetail.bestOpportunity.quantity.requiredTokenQty)}{' '}
                      {tokenDetail.coin}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Maks. Token Profit di Book
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-xs font-bold ${
                        tokenDetail.bestOpportunity.quantity.liquidityVerdict === 'CUKUP'
                          ? 'text-[var(--bull-color)]'
                          : tokenDetail.bestOpportunity.quantity.liquidityVerdict === 'SEBAGIAN'
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--bear-color)]'
                      }`}
                    >
                      {formatTokenAmount(tokenDetail.bestOpportunity.quantity.maxProfitableTokenQty)}{' '}
                      {tokenDetail.coin} ($
                      {tokenDetail.bestOpportunity.quantity.maxProfitableUsd.toFixed(0)})
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Bisa Dieksekusi (Real)
                    </div>
                    <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
                      {formatTokenAmount(tokenDetail.bestOpportunity.quantity.executableTokenQty)}{' '}
                      {tokenDetail.coin} (
                      {tokenDetail.bestOpportunity.quantity.liquidityMatchPct.toFixed(0)}%)
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                    <div className="text-[10px] text-[var(--text-muted)]">
                      VWAP Beli → VWAP Jual
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                      {formatPrice(tokenDetail.bestOpportunity.quantity.vwapBuyPrice)} →{' '}
                      {formatPrice(tokenDetail.bestOpportunity.quantity.vwapSellPrice)}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <span>{tokenDetail.bestOpportunity.quantity.liquidityNote}</span>
                  <span>{tokenDetail.bestOpportunity.transferReason}</span>
                </div>

                {tokenDetail.bestOpportunity.matchingOpenNetworks.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {tokenDetail.bestOpportunity.matchingOpenNetworks.map((route) => (
                      <div
                        key={route.canonicalNetwork}
                        className="px-2.5 py-1.5 rounded-lg bg-[var(--bg-surface)] border border-[var(--bull-color)]/30 text-[11px] font-mono"
                      >
                        <span className="font-bold text-[var(--bull-color)]">
                          {route.canonicalNetwork}
                        </span>
                        <span className="text-[var(--text-muted)] mx-1.5">·</span>
                        <span className="text-[var(--text-primary)]">
                          Fee:{' '}
                          {route.withdrawFeeToken !== null
                            ? `${formatTokenAmount(route.withdrawFeeToken)} ${tokenDetail.coin}`
                            : 'Cek bursa'}
                          {route.withdrawFeeUsd !== null
                            ? ` ($${route.withdrawFeeUsd.toFixed(2)})`
                            : ''}
                        </span>
                        {route.withdrawMinToken !== null && (
                          <>
                            <span className="text-[var(--text-muted)] mx-1.5">·</span>
                            <span className="text-[var(--text-secondary)]">
                              Min {formatTokenAmount(route.withdrawMinToken)}
                            </span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Exchange-by-Exchange Live Orderbook + Network Fee Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {tokenDetail.rows.map((row) => (
                <div
                  key={row.exchange}
                  className="rounded-xl p-3.5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-display font-bold text-sm text-[var(--text-primary)]">
                          {row.exchangeName}
                        </span>
                        <span className="text-[11px] font-mono text-[var(--text-muted)]">
                          Fee {row.makerFeePct}% / {row.takerFeePct}%
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] font-mono text-[var(--text-secondary)]">
                        Ask: {row.ask ? formatPrice(row.ask) : '—'} (
                        {formatTokenAmount(row.askQty)}) · Bid:{' '}
                        {row.bid ? formatPrice(row.bid) : '—'} ({formatTokenAmount(row.bidQty)})
                      </div>
                    </div>

                    <div className="text-right text-[11px] shrink-0">
                      {row.hasPublicWalletStatus ? (
                        <div className="space-y-0.5">
                          <div
                            className={
                              row.withdrawAllEnabled
                                ? 'text-[var(--bull-color)] font-semibold'
                                : 'text-[var(--bear-color)] font-semibold'
                            }
                          >
                            Kirim: {row.withdrawAllEnabled ? 'Bisa' : 'Tutup'}
                          </div>
                          <div
                            className={
                              row.depositAllEnabled
                                ? 'text-[var(--bull-color)] font-semibold'
                                : 'text-[var(--bear-color)] font-semibold'
                            }
                          >
                            Terima: {row.depositAllEnabled ? 'Bisa' : 'Tutup'}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[var(--accent-primary)] font-medium">
                          Wallet: Cek di Bursa
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Live Top-4 Orderbook Depth (Exact Token Quantities Available) */}
                  {(row.topAsks.length > 0 || row.topBids.length > 0) && (
                    <div className="grid grid-cols-2 gap-2 pt-1.5 border-t border-[var(--border-subtle)] text-[10px] font-mono">
                      <div>
                        <div className="text-[var(--bear-color)] font-sans font-semibold mb-1 flex items-center gap-1">
                          <Layers className="w-3 h-3" />
                          Orderbook Jual (Ask / Beli di sini)
                        </div>
                        <div className="space-y-0.5">
                          {row.topAsks.slice(0, 4).map((lvl, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-1">
                              <span className="text-[var(--bear-color)]">
                                {formatPrice(lvl.price)}
                              </span>
                              <span className="text-[var(--text-primary)]">
                                {formatTokenAmount(lvl.qty)} {tokenDetail.coin}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                      <div>
                        <div className="text-[var(--bull-color)] font-sans font-semibold mb-1 flex items-center gap-1">
                          <Layers className="w-3 h-3" />
                          Orderbook Beli (Bid / Jual di sini)
                        </div>
                        <div className="space-y-0.5">
                          {row.topBids.slice(0, 4).map((lvl, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-1">
                              <span className="text-[var(--bull-color)]">
                                {formatPrice(lvl.price)}
                              </span>
                              <span className="text-[var(--text-primary)]">
                                {formatTokenAmount(lvl.qty)} {tokenDetail.coin}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Per-Network Fees & Kirim/Terima Table */}
                  {row.networks.length > 0 ? (
                    <div className="overflow-x-auto pt-1.5 border-t border-[var(--border-subtle)]">
                      <table className="w-full text-left text-[11px]">
                        <thead>
                          <tr className="text-[var(--text-muted)]">
                            <th className="py-1 pr-2 font-medium">Jaringan</th>
                            <th className="py-1 px-2 font-medium">Kirim</th>
                            <th className="py-1 px-2 font-medium">Terima</th>
                            <th className="py-1 px-2 font-medium text-right">Fee Tarik</th>
                            <th className="py-1 pl-2 font-medium text-right">Min Tarik</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]/50 font-mono">
                          {row.networks.map((net, idx) => (
                            <tr key={`${row.exchange}-${net.rawNetwork}-${idx}`}>
                              <td className="py-1.5 pr-2 font-sans">
                                <span className="font-semibold text-[var(--text-primary)]">
                                  {net.canonicalNetwork}
                                </span>
                                {net.displayName &&
                                  net.displayName.toUpperCase() !== net.canonicalNetwork && (
                                    <span className="text-[10px] text-[var(--text-muted)] ml-1">
                                      ({net.displayName})
                                    </span>
                                  )}
                              </td>
                              <td className="py-1.5 px-2">
                                <span
                                  className={
                                    net.withdrawEnabled
                                      ? 'text-[var(--bull-color)] font-semibold'
                                      : 'text-[var(--bear-color)] font-semibold'
                                  }
                                >
                                  {net.withdrawEnabled ? 'Bisa' : 'Tutup'}
                                </span>
                              </td>
                              <td className="py-1.5 px-2">
                                <span
                                  className={
                                    net.depositEnabled
                                      ? 'text-[var(--bull-color)] font-semibold'
                                      : 'text-[var(--bear-color)] font-semibold'
                                  }
                                >
                                  {net.depositEnabled ? 'Bisa' : 'Tutup'}
                                </span>
                              </td>
                              <td className="py-1.5 px-2 text-right text-[var(--text-primary)]">
                                {net.withdrawFeeToken !== null ? (
                                  <>
                                    {formatTokenAmount(net.withdrawFeeToken)}
                                    {net.withdrawFeeUsd !== null && (
                                      <span className="text-[var(--text-muted)] ml-1">
                                        (${net.withdrawFeeUsd.toFixed(2)})
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <span className="text-[var(--text-muted)]">Cek bursa</span>
                                )}
                              </td>
                              <td className="py-1.5 pl-2 text-right text-[var(--text-secondary)]">
                                {formatTokenAmount(net.withdrawMinToken)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[var(--text-muted)] pt-1.5 border-t border-[var(--border-subtle)]">
                      {row.hasPublicWalletStatus
                        ? `Belum ada data jaringan aktif untuk ${tokenDetail.coin} pada endpoint publik ${row.exchangeName}.`
                        : `API publik ${row.exchangeName} menyediakan harga & orderbook real-time; status deposit/withdraw dan fee jaringan memerlukan cek langsung di aplikasi ${row.exchangeName}.`}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)] py-4 text-center">
            Token {inspectedCoin} tidak ditemukan di pasangan USDT bursa yang aktif.
          </p>
        )}
      </div>
    </section>
  );
};
