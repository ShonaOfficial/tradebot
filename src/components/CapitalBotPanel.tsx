import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpDown,
  ArrowUpRight,
  Bot,
  Clock,
  Pause,
  Play,
  Radar,
  RotateCcw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BybitCategory,
  CapitalBotPosition,
  CapitalBotState,
} from '../types/trading';
import { calcCloseFeeUsdt } from '../utils/bybitFees';
import { formatPrice } from '../utils/indicators';
import { formatDateTimeInZone } from '../utils/timezone';

interface CapitalBotMetrics {
  activePositions: CapitalBotPosition[];
  closedPositions: CapitalBotPosition[];
  allocatedMarginUsdt: number;
  unrealizedPnlUsdt: number;
  realizedPnlUsdt: number;
  totalFeesUsdt: number;
  totalEquityUsdt: number;
  netPnlUsdt: number;
  totalReturnPct: number;
  wins: number;
  losses: number;
  winRatePct: number;
}

interface CapitalBotPanelProps {
  botState: CapitalBotState;
  metrics: CapitalBotMetrics;
  scanning: boolean;
  livePrices: Record<string, number>;
  futuresCount: number;
  timezone: string;
  onStartBot: (capitalUsdt: number) => void;
  onStopBot: () => void;
  onManualScan: () => void;
  onClosePosition: (id: string) => void;
  onResetWallet: (capitalUsdt: number) => void;
  onInspectChart: (symbol: string, category: BybitCategory) => void;
  onClearStrategyPlan?: () => void;
  onOpenQuantAnalyst?: (symbol?: string) => void;
}

const CAPITAL_PRESETS = [25, 50, 100, 250, 500, 1000];

function formatSignedUsdt(val: number): string {
  const safe = Math.abs(val) < 0.005 ? 0 : val;
  return safe >= 0 ? `+$${safe.toFixed(2)}` : `-$${Math.abs(safe).toFixed(2)}`;
}

function formatSignedPct(val: number): string {
  const safe = Math.abs(val) < 0.05 ? 0 : val;
  return safe >= 0 ? `+${safe.toFixed(2)}%` : `-${Math.abs(safe).toFixed(2)}%`;
}

export function CapitalBotPanel({
  botState,
  metrics,
  scanning,
  livePrices,
  futuresCount,
  timezone,
  onStartBot,
  onStopBot,
  onManualScan,
  onClosePosition,
  onResetWallet,
  onInspectChart,
  onClearStrategyPlan,
  onOpenQuantAnalyst,
}: CapitalBotPanelProps) {
  const [capitalInput, setCapitalInput] = useState<string>(
    String(botState.initialCapitalUsdt || 50)
  );
  const [activeTab, setActiveTab] = useState<'active' | 'history' | 'logs'>('active');
  const [activeFilter, setActiveFilter] = useState<'ALL' | 'OPEN' | 'PENDING' | 'PROFIT' | 'LOSS'>('ALL');
  const [activeSort, setActiveSort] = useState<'NEWEST' | 'HIGHEST_PROFIT' | 'LOWEST_LOSS'>('NEWEST');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'PROFIT' | 'LOSS'>('ALL');
  const [historySort, setHistorySort] = useState<'NEWEST' | 'HIGHEST_PROFIT' | 'LOWEST_LOSS'>('NEWEST');

  useEffect(() => {
    setCapitalInput(String(botState.initialCapitalUsdt));
  }, [botState.initialCapitalUsdt]);

  const parsedCapital = Math.max(5, Math.min(1_000_000, Number(capitalInput) || 50));
  const isProfitable = metrics.netPnlUsdt >= 0;

  const enrichedActivePositions = useMemo(() => {
    return metrics.activePositions.map((pos) => {
      const livePx = livePrices[`linear:${pos.symbol}`] || pos.entryPrice;
      const isPending = pos.status === 'PENDING';
      const grossPnl = isPending
        ? 0
        : (pos.side === 'LONG' ? livePx - pos.entryPrice : pos.entryPrice - livePx) * pos.quantity;
      const estCloseFee = isPending
        ? 0
        : calcCloseFeeUsdt(livePx, pos.quantity, 'TAKER', pos.makerFeeRate, pos.takerFeeRate);
      const netPnl = isPending ? 0 : grossPnl - pos.openFeeUsdt - estCloseFee;
      const roePct = pos.marginUsdt > 0 ? (netPnl / pos.marginUsdt) * 100 : 0;
      const notionalUsdt = pos.marginUsdt * pos.leverage;
      return { pos, livePx, isPending, netPnl, roePct, notionalUsdt };
    });
  }, [metrics.activePositions, livePrices]);

  const activeCounts = useMemo(() => {
    let open = 0;
    let pending = 0;
    let profit = 0;
    let loss = 0;
    for (const item of enrichedActivePositions) {
      if (item.isPending) {
        pending += 1;
      } else {
        open += 1;
        if (item.netPnl > 0) profit += 1;
        else if (item.netPnl < 0) loss += 1;
      }
    }
    return { all: enrichedActivePositions.length, open, pending, profit, loss };
  }, [enrichedActivePositions]);

  const visibleActivePositions = useMemo(() => {
    const filtered = enrichedActivePositions.filter((item) => {
      if (activeFilter === 'OPEN') return !item.isPending;
      if (activeFilter === 'PENDING') return item.isPending;
      if (activeFilter === 'PROFIT') return !item.isPending && item.netPnl > 0;
      if (activeFilter === 'LOSS') return !item.isPending && item.netPnl < 0;
      return true;
    });

    const sorted = [...filtered];
    if (activeSort === 'HIGHEST_PROFIT') {
      sorted.sort((a, b) => {
        if (a.isPending !== b.isPending) return a.isPending ? 1 : -1;
        return b.netPnl - a.netPnl || b.pos.createdAt - a.pos.createdAt;
      });
    } else if (activeSort === 'LOWEST_LOSS') {
      sorted.sort((a, b) => {
        if (a.isPending !== b.isPending) return a.isPending ? 1 : -1;
        return a.netPnl - b.netPnl || b.pos.createdAt - a.pos.createdAt;
      });
    } else {
      sorted.sort((a, b) => b.pos.createdAt - a.pos.createdAt);
    }
    return sorted;
  }, [enrichedActivePositions, activeFilter, activeSort]);

  const historyCounts = useMemo(() => {
    let profit = 0;
    let loss = 0;
    for (const pos of metrics.closedPositions) {
      const pnl = pos.realizedPnlUsdt ?? 0;
      if (pnl > 0) profit += 1;
      else if (pnl < 0) loss += 1;
    }
    return { all: metrics.closedPositions.length, profit, loss };
  }, [metrics.closedPositions]);

  const visibleClosedPositions = useMemo(() => {
    const filtered = metrics.closedPositions.filter((pos) => {
      const pnl = pos.realizedPnlUsdt ?? 0;
      if (historyFilter === 'PROFIT') return pnl > 0;
      if (historyFilter === 'LOSS') return pnl < 0;
      return true;
    });
    const sorted = [...filtered];
    if (historySort === 'HIGHEST_PROFIT') {
      sorted.sort(
        (a, b) =>
          (b.realizedPnlUsdt ?? 0) - (a.realizedPnlUsdt ?? 0) ||
          (b.closedAt || b.createdAt) - (a.closedAt || a.createdAt)
      );
    } else if (historySort === 'LOWEST_LOSS') {
      sorted.sort(
        (a, b) =>
          (a.realizedPnlUsdt ?? 0) - (b.realizedPnlUsdt ?? 0) ||
          (b.closedAt || b.createdAt) - (a.closedAt || a.createdAt)
      );
    } else {
      sorted.sort((a, b) => (b.closedAt || b.createdAt) - (a.closedAt || a.createdAt));
    }
    return sorted;
  }, [metrics.closedPositions, historyFilter, historySort]);

  return (
    <section
      id="bot-modal"
      className="space-y-4 pb-4"
      aria-label="Bot Modal Futures Otonom"
    >
      {/* Hero Control Deck: 1-Click Autonomous Futures Capital Vault */}
      <div className="theme-card rounded-2xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <span className="w-9 h-9 rounded-xl flex items-center justify-center bg-[var(--accent-primary)]/15 text-[var(--accent-primary)] shrink-0">
                <Bot className="w-5 h-5" />
              </span>
              <div>
                <h1 className="font-display font-bold text-lg sm:text-xl text-[var(--text-primary)] tracking-tight">
                  Bot Modal Futures Otonom
                </h1>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                  <span
                    className={
                      botState.running
                        ? 'font-semibold text-[var(--bull-color)]'
                        : 'font-medium text-[var(--text-secondary)]'
                    }
                  >
                    {botState.running ? 'Aktif Berjalan' : 'Siap Dijalankan'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{futuresCount > 0 ? `${futuresCount} kontrak Futures dipantau` : 'Memuat pasar Futures'}</span>
                  <span aria-hidden="true">·</span>
                  <span>Otak Analis Kuantitatif (EMA/RSI/ATR &amp; RSS Berita)</span>
                  <span aria-hidden="true">·</span>
                  <span>Leverage bebas 3x–25x &amp; auto-compound</span>
                </div>
              </div>
            </div>
            <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed pt-1">
              Masukkan modal (misalnya <strong className="text-[var(--text-primary)]">$50</strong>) lalu klik 1x. Bot menggunakan <strong className="text-[var(--text-primary)]">otak Analis Kuantitatif yang sama</strong> (EMA 20/50, RSI 14, ATR 14, Swing S/R, sentimen RSS berita makro &amp; disiplin R:R ≥ 1:2) untuk memilih koin Futures terbaik, menentukan arah LONG/SHORT serta leverage aman, dan memutar profit ke saldo secara otomatis.
            </p>
          </div>

          {/* 1-Click Action Controls */}
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {!botState.running ? (
              <button
                type="button"
                onClick={() => onStartBot(parsedCapital)}
                className="btn-ai-cta px-5 py-3 min-h-[46px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer w-full sm:w-auto"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>Jalankan Bot (${parsedCapital.toFixed(0)}) — 1x Klik</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onManualScan}
                  disabled={scanning}
                  className="theme-pill px-4 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-pill-hover)] disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Radar className={`w-4 h-4 text-[var(--accent-primary)] ${scanning ? 'animate-spin' : ''}`} />
                  <span>{scanning ? 'Memindai Futures...' : 'Pindai Sekarang'}</span>
                </button>
                <button
                  type="button"
                  onClick={onStopBot}
                  className="px-4 py-2.5 min-h-[44px] rounded-xl text-xs sm:text-sm font-semibold bg-[var(--bear-bg)] text-[var(--bear-color)] border border-[var(--bear-color)]/30 hover:opacity-90 inline-flex items-center gap-2 cursor-pointer"
                >
                  <Pause className="w-4 h-4" />
                  <span>Hentikan Bot</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Capital Input & Presets Row */}
        <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <label
              htmlFor="capital-bot-input"
              className="text-xs font-semibold text-[var(--text-secondary)] inline-flex items-center gap-1.5"
            >
              <Wallet className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Modal Bot (USDT):</span>
            </label>
            <div className="relative w-32">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono-num text-[var(--text-muted)]">
                $
              </span>
              <input
                id="capital-bot-input"
                type="number"
                min={5}
                max={1000000}
                step={5}
                disabled={botState.running}
                value={capitalInput}
                onChange={(e) => setCapitalInput(e.target.value)}
                className="w-full pl-7 pr-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-sm font-mono-num font-semibold text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)] disabled:opacity-60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {CAPITAL_PRESETS.map((preset) => {
                const selected = Math.abs(parsedCapital - preset) < 0.01;
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={botState.running}
                    onClick={() => setCapitalInput(String(preset))}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-mono-num font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                      selected
                        ? 'bg-[var(--accent-primary)] text-slate-950'
                        : 'bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-[var(--border-subtle)]'
                    }`}
                  >
                    ${preset}
                  </button>
                );
              })}
            </div>
          </div>

          {!botState.running && botState.positions.length > 0 && (
            <button
              type="button"
              onClick={() => onResetWallet(parsedCapital)}
              className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--bear-color)] inline-flex items-center gap-1.5 self-start md:self-auto cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Dompet ke ${parsedCapital.toFixed(0)}</span>
            </button>
          )}
        </div>

        {/* Active Strategy Plan applied from Quant Analyst */}
        {botState.activeStrategyPlan && (
          <div className="p-3.5 sm:p-4 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Rencana Strategi Analis AI: {botState.activeStrategyPlan.symbol}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span
                    className={
                      botState.activeStrategyPlan.recommendedBot === 'WAIT_AND_SEE'
                        ? 'font-semibold text-amber-400'
                        : 'font-semibold text-[var(--accent-primary)]'
                    }
                  >
                    {botState.activeStrategyPlan.recommendedBotLabel}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    R:R {botState.activeStrategyPlan.riskRewardLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num text-[var(--text-secondary)]">
                  {botState.activeStrategyPlan.gridParams && (
                    <span>
                      Grid: {formatPrice(botState.activeStrategyPlan.gridParams.lowerPrice)} –{' '}
                      {formatPrice(botState.activeStrategyPlan.gridParams.upperPrice)} (
                      {botState.activeStrategyPlan.gridParams.gridCount} grid)
                    </span>
                  )}
                  {botState.activeStrategyPlan.dcaParams && (
                    <span>
                      DCA: Jarak {botState.activeStrategyPlan.dcaParams.stepPct}% ·{' '}
                      {botState.activeStrategyPlan.dcaParams.safetyOrders} Safety Order · Batas -
                      {botState.activeStrategyPlan.dcaParams.maxDropLimitPct}%
                    </span>
                  )}
                  {botState.activeStrategyPlan.stopLoss && (
                    <span>Stop Bot/SL: {formatPrice(botState.activeStrategyPlan.stopLoss)}</span>
                  )}
                </div>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Invalidasi: {botState.activeStrategyPlan.invalidationSummary}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onOpenQuantAnalyst && (
                  <button
                    type="button"
                    onClick={() => onOpenQuantAnalyst(botState.activeStrategyPlan?.symbol)}
                    className="text-xs font-medium text-[var(--accent-primary)] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Buka Analis AI
                  </button>
                )}
                {onClearStrategyPlan && (
                  <button
                    type="button"
                    onClick={onClearStrategyPlan}
                    aria-label="Tutup rencana strategi aktif"
                    className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Real-Time Equity Ledger */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-[11px] text-[var(--text-muted)]">Total Ekuitas Bot</div>
            <div className="text-lg sm:text-xl font-mono-num font-bold text-[var(--text-primary)]">
              ${metrics.totalEquityUsdt.toFixed(2)}
            </div>
            <div
              className={`text-xs font-mono-num font-semibold ${
                isProfitable ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
              }`}
            >
              {formatSignedUsdt(metrics.netPnlUsdt)} ({formatSignedPct(metrics.totalReturnPct)})
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-[11px] text-[var(--text-muted)]">Saldo Bebas (Siap Entry)</div>
            <div className="text-lg sm:text-xl font-mono-num font-bold text-[var(--text-primary)]">
              ${botState.cashBalanceUsdt.toFixed(2)}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
              Modal awal ${botState.initialCapitalUsdt.toFixed(2)}
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-[11px] text-[var(--text-muted)]">Margin Aktif Futures</div>
            <div className="text-lg sm:text-xl font-mono-num font-bold text-[var(--text-primary)]">
              ${metrics.allocatedMarginUsdt.toFixed(2)}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              {metrics.activePositions.length} / 3 slot posisi berjalan
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-[11px] text-[var(--text-muted)]">PnL Berjalan · Realisasi</div>
            <div
              className={`text-lg sm:text-xl font-mono-num font-bold ${
                metrics.unrealizedPnlUsdt >= 0
                  ? 'text-[var(--bull-color)]'
                  : 'text-[var(--bear-color)]'
              }`}
            >
              {formatSignedUsdt(metrics.unrealizedPnlUsdt)}
            </div>
            <div className="text-[11px] font-mono-num text-[var(--text-secondary)]">
              Realisasi {formatSignedUsdt(metrics.realizedPnlUsdt)} · Fee -${metrics.totalFeesUsdt.toFixed(3)}
            </div>
          </div>

          <div className="col-span-2 lg:col-span-1 p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-1">
            <div className="text-[11px] text-[var(--text-muted)]">Winrate &amp; Pemindaian</div>
            <div className="text-lg sm:text-xl font-mono-num font-bold text-[var(--text-primary)]">
              {metrics.wins + metrics.losses > 0 ? `${metrics.winRatePct.toFixed(0)}%` : '—'}
            </div>
            <div className="text-[11px] text-[var(--text-secondary)] font-mono-num">
              {metrics.wins}W / {metrics.losses}L · {botState.totalScans}x riset
            </div>
          </div>
        </div>
      </div>

      {/* Segmented Workspace Tabs: Posisi Aktif | Riwayat Trade | Log Keputusan */}
      <div className="theme-card rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            {(
              [
                { id: 'active', label: `Posisi Aktif (${metrics.activePositions.length})` },
                { id: 'history', label: `Riwayat (${metrics.closedPositions.length})` },
                { id: 'logs', label: `Log Keputusan (${botState.logs.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {botState.lastScanAt && (
            <div className="text-[11px] text-[var(--text-muted)] inline-flex items-center gap-1.5 font-mono-num">
              <Clock className="w-3.5 h-3.5" />
              <span>Riset terakhir {formatDateTimeInZone(botState.lastScanAt, timezone)}</span>
            </div>
          )}
        </div>

        {/* TAB 1: Active Futures Positions */}
        {activeTab === 'active' && (
          <div className="divide-y divide-[var(--border-subtle)]">
            {metrics.activePositions.length > 0 && (
              <div className="px-4 py-2.5 bg-[var(--bg-surface-elevated)]/40 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[11px]">
                  {(
                    [
                      { id: 'ALL', label: `Semua (${activeCounts.all})`, tone: 'text-[var(--text-primary)]' },
                      { id: 'OPEN', label: `Aktif (${activeCounts.open})`, tone: 'text-[var(--text-primary)]' },
                      { id: 'PENDING', label: `Menunggu (${activeCounts.pending})`, tone: 'text-sky-400' },
                      { id: 'PROFIT', label: `Profit (${activeCounts.profit})`, tone: 'text-[var(--bull-color)]' },
                      { id: 'LOSS', label: `Loss (${activeCounts.loss})`, tone: 'text-[var(--bear-color)]' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setActiveFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        activeFilter === f.id
                          ? `bg-[var(--bg-surface)] ${f.tone} font-semibold shadow-sm`
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1.5 text-[11px]">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                    {(
                      [
                        { id: 'NEWEST', label: 'Terbaru' },
                        { id: 'HIGHEST_PROFIT', label: 'Profit Tertinggi' },
                        { id: 'LOWEST_LOSS', label: 'Terendah / Loss' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setActiveSort(s.id)}
                        className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          activeSort === s.id
                            ? s.id === 'HIGHEST_PROFIT'
                              ? 'bg-[var(--bg-surface)] text-[var(--bull-color)] font-semibold shadow-sm'
                              : s.id === 'LOWEST_LOSS'
                                ? 'bg-[var(--bg-surface)] text-[var(--bear-color)] font-semibold shadow-sm'
                                : 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-sm'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {metrics.activePositions.length === 0 ? (
              <div className="px-6 py-10 text-center space-y-2">
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  {botState.running
                    ? scanning
                      ? 'Bot sedang meneliti pasar Futures untuk mencari peluang terbaik...'
                      : 'Bot aktif memantau pasar — menunggu konfluensi kuat agar modal tidak masuk ke sinyal lemah.'
                    : 'Belum ada posisi Futures berjalan'}
                </div>
                <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto leading-relaxed">
                  {botState.running
                    ? 'Pemindaian otomatis berjalan setiap 45 detik. Anda juga dapat menekan tombol Pindai Sekarang.'
                    : `Klik "Jalankan Bot ($${parsedCapital.toFixed(0)}) — 1x Klik" di atas agar bot langsung meneliti semua kontrak Futures dan mengelola modal Anda secara otomatis.`}
                </p>
              </div>
            ) : visibleActivePositions.length === 0 ? (
              <div className="px-6 py-8 text-center space-y-2">
                <div className="text-xs text-[var(--text-secondary)]">
                  Tidak ada posisi yang cocok dengan filter ini saat ini.
                </div>
                <button
                  type="button"
                  onClick={() => setActiveFilter('ALL')}
                  className="text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                >
                  Tampilkan Semua Posisi
                </button>
              </div>
            ) : (
              visibleActivePositions.map(({ pos, livePx, isPending, netPnl, roePct, notionalUsdt }) => {
                return (
                  <div key={pos.id} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <button
                            type="button"
                            onClick={() => onInspectChart(pos.symbol, 'linear')}
                            className="font-display font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)] inline-flex items-center gap-1 cursor-pointer"
                          >
                            <span>{pos.symbol}</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </button>
                          <span
                            className={`font-semibold text-xs inline-flex items-center gap-1 ${
                              pos.side === 'LONG'
                                ? 'text-[var(--bull-color)]'
                                : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {pos.side === 'LONG' ? (
                              <TrendingUp className="w-3.5 h-3.5" />
                            ) : (
                              <TrendingDown className="w-3.5 h-3.5" />
                            )}
                            {pos.side} {pos.leverage}x
                          </span>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                          <span className="text-xs text-[var(--text-secondary)]">
                            {isPending ? 'Menunggu Limit Entry' : 'Posisi Aktif'}
                          </span>
                          {pos.breakevenLocked && (
                            <>
                              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                              <span className="text-xs font-semibold text-[var(--bull-color)] inline-flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Breakeven Terkunci
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {pos.strategyTag ? `${pos.strategyTag} · ` : ''}
                          {pos.setupName} · Konfidensi {pos.confidence}% · {pos.leverageReason}
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right font-mono-num">
                          <div
                            className={`text-base font-bold ${
                              isPending
                                ? 'text-[var(--text-secondary)]'
                                : netPnl >= 0
                                  ? 'text-[var(--bull-color)]'
                                  : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {isPending ? 'Pending' : formatSignedUsdt(netPnl)}
                          </div>
                          <div
                            className={`text-[11px] ${
                              isPending
                                ? 'text-[var(--text-muted)]'
                                : roePct >= 0
                                  ? 'text-[var(--bull-color)]'
                                  : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {isPending ? `Modal $${pos.marginUsdt.toFixed(2)}` : `${formatSignedPct(roePct)} ROE`}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => onClosePosition(pos.id)}
                          className="theme-pill px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--bear-color)] inline-flex items-center gap-1 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{isPending ? 'Batal' : 'Tutup'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Key Price Levels & Sizing */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs font-mono-num">
                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">Entry · Harga Live</div>
                        <div className="text-[var(--text-primary)] font-semibold">
                          {formatPrice(pos.entryPrice)}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Live {formatPrice(livePx)}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">Modal · Notional</div>
                        <div className="text-[var(--text-primary)] font-semibold">
                          ${pos.marginUsdt.toFixed(2)}
                        </div>
                        <div className="text-[11px] text-[var(--text-secondary)]">
                          Nilai ${notionalUsdt.toFixed(0)} ({pos.leverage}x)
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">
                          {pos.breakevenLocked ? 'SL Breakeven' : 'Stop Loss'}
                        </div>
                        <div
                          className={`font-semibold ${
                            pos.breakevenLocked ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {formatPrice(pos.stopLoss)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Proteksi aktif
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">TP1 (Kunci BE)</div>
                        <div className="text-[var(--bull-color)] font-semibold">
                          {formatPrice(pos.takeProfit1)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {pos.tp1Reached ? 'Tercapai' : 'Target 1'}
                        </div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">TP2 (Target Close)</div>
                        <div className="text-[var(--bull-color)] font-semibold">
                          {formatPrice(pos.takeProfit2)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">Auto-compound</div>
                      </div>

                      <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                        <div className="font-sans text-[10px] text-[var(--text-muted)]">Est. Likuidasi</div>
                        <div className="text-[var(--text-secondary)] font-semibold">
                          {formatPrice(pos.liqPrice)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">Aman di luar SL</div>
                      </div>
                    </div>

                    <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                      <span className="font-semibold text-[var(--text-primary)]">Riset Bot:</span>{' '}
                      {pos.botReason}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: Closed Trade History */}
        {activeTab === 'history' && (
          <div>
            {metrics.closedPositions.length > 0 && (
              <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/40 flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[11px]">
                  {(
                    [
                      { id: 'ALL', label: `Semua (${historyCounts.all})`, tone: 'text-[var(--text-primary)]' },
                      { id: 'PROFIT', label: `Profit (${historyCounts.profit})`, tone: 'text-[var(--bull-color)]' },
                      { id: 'LOSS', label: `Loss (${historyCounts.loss})`, tone: 'text-[var(--bear-color)]' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setHistoryFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        historyFilter === f.id
                          ? `bg-[var(--bg-surface)] ${f.tone} font-semibold shadow-sm`
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1.5 text-[11px]">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  <div className="inline-flex items-center gap-0.5 p-0.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                    {(
                      [
                        { id: 'NEWEST', label: 'Terbaru' },
                        { id: 'HIGHEST_PROFIT', label: 'Profit Tertinggi' },
                        { id: 'LOWEST_LOSS', label: 'Terendah / Loss' },
                      ] as const
                    ).map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setHistorySort(s.id)}
                        className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer whitespace-nowrap ${
                          historySort === s.id
                            ? s.id === 'HIGHEST_PROFIT'
                              ? 'bg-[var(--bg-surface)] text-[var(--bull-color)] font-semibold shadow-sm'
                              : s.id === 'LOWEST_LOSS'
                                ? 'bg-[var(--bg-surface)] text-[var(--bear-color)] font-semibold shadow-sm'
                                : 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-sm'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="divide-y divide-[var(--border-subtle)] max-h-[460px] overflow-y-auto">
              {metrics.closedPositions.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-[var(--text-secondary)]">
                  Belum ada riwayat trade selesai dari Bot Modal.
                </div>
              ) : visibleClosedPositions.length === 0 ? (
                <div className="px-6 py-8 text-center space-y-2">
                  <div className="text-xs text-[var(--text-secondary)]">
                    Tidak ada riwayat trade yang cocok dengan filter ini.
                  </div>
                  <button
                    type="button"
                    onClick={() => setHistoryFilter('ALL')}
                    className="text-xs font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    Tampilkan Semua Riwayat
                  </button>
                </div>
              ) : (
                visibleClosedPositions.map((pos) => {
                const pnl = pos.realizedPnlUsdt ?? 0;
                const roe = pos.marginUsdt > 0 ? (pnl / pos.marginUsdt) * 100 : 0;
                const statusLabel =
                  pos.status === 'TP_HIT'
                    ? pos.breakevenLocked && pos.closedPrice === pos.stopLoss
                      ? 'Breakeven Terkunci'
                      : 'Target TP Tercapai'
                    : pos.status === 'SL_HIT'
                      ? 'Stop Loss'
                      : pos.status === 'LIQUIDATED'
                        ? 'Terlikuidasi'
                        : 'Ditutup Manual';

                return (
                  <div
                    key={pos.id}
                    className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num"
                  >
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2 font-sans">
                        <button
                          type="button"
                          onClick={() => onInspectChart(pos.symbol, 'linear')}
                          className="font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)] cursor-pointer"
                        >
                          {pos.symbol}
                        </button>
                        <span
                          className={`font-semibold ${
                            pos.side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {pos.side} {pos.leverage}x
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                        <span
                          className={
                            pnl >= 0 ? 'text-[var(--bull-color)] font-medium' : 'text-[var(--bear-color)] font-medium'
                          }
                        >
                          {statusLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Modal ${pos.marginUsdt.toFixed(2)} · Entry {formatPrice(pos.entryPrice)} → Exit{' '}
                        {formatPrice(pos.closedPrice || pos.entryPrice)} · Fee -$
                        {(pos.totalFeeUsdt ?? pos.openFeeUsdt).toFixed(3)} ·{' '}
                        {formatDateTimeInZone(pos.closedAt || pos.createdAt, timezone)}
                      </div>
                    </div>

                    <div className="text-right">
                      <div
                        className={`text-sm font-bold ${
                          pnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                        }`}
                      >
                        {formatSignedUsdt(pnl)}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {formatSignedPct(roe)} ROE
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            </div>
          </div>
        )}

        {/* TAB 3: Live Bot Decision Log */}
        {activeTab === 'logs' && (
          <div className="divide-y divide-[var(--border-subtle)] max-h-[460px] overflow-y-auto">
            {botState.logs.length === 0 ? (
              <div className="px-6 py-10 text-center text-xs text-[var(--text-secondary)]">
                Log keputusan Bot akan tampil secara real-time setelah Bot dijalankan.
              </div>
            ) : (
              botState.logs.map((entry) => (
                <div key={entry.id} className="px-4 py-3 flex items-start gap-3 text-xs">
                  <Activity
                    className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                      entry.kind === 'PROFIT' || entry.kind === 'PROTECT'
                        ? 'text-[var(--bull-color)]'
                        : entry.kind === 'LOSS'
                          ? 'text-[var(--bear-color)]'
                          : entry.kind === 'ENTRY'
                            ? 'text-[var(--accent-primary)]'
                            : 'text-[var(--text-muted)]'
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[var(--text-primary)] leading-relaxed">{entry.message}</p>
                    <div className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                      {formatDateTimeInZone(entry.time, timezone)}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </section>
  );
}
