import React, { useEffect, useState } from 'react';
import {
  ArrowUpDown,
  CheckCircle2,
  Clock,
  Download,
  Lock,
  Radar,
  RefreshCw,
  Trash2,
  TrendingDown,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import type {
  AIStrategyRecommendation,
  AITakeProfitTarget,
  AITradePosition,
  BybitCategory,
  BybitFeeSchedule,
} from '../types/trading';
import {
  calcTargetOutcome,
  computePositionFeesAndPnl,
  formatFeePct,
} from '../utils/bybitFees';
import { formatPrice } from '../utils/indicators';
import { formatDateTimeInZone } from '../utils/timezone';

interface AIPositionTrackerPanelProps {
  aiPositions: AITradePosition[];
  currentSymbol: string;
  currentCategory: BybitCategory;
  currentPrice: number;
  livePrices: Record<string, number>;
  feeSchedule: BybitFeeSchedule;
  strategy: AIStrategyRecommendation | null;
  analyzing: boolean;
  scanningAllCoins: boolean;
  autoAiEntry: boolean;
  onToggleAutoAiEntry: () => void;
  scanSummaryNote?: string | null;
  aiStakeUsdt: number;
  onChangeAiStakeUsdt: (stake: number) => void;
  aiLeverageMode: 'MANUAL' | 'AUTO';
  onChangeAiLeverageMode: (mode: 'MANUAL' | 'AUTO') => void;
  aiManualLeverage: number;
  onChangeAiManualLeverage: (lev: number) => void;
  maxLeverage: number;
  aiTpTarget: AITakeProfitTarget;
  onChangeAiTpTarget: (target: AITakeProfitTarget) => void;
  tickSize?: number;
  timezone: string;
  onCloseAiPosition: (id: string, closePrice: number) => void;
  onUnlockAndReanalyze: (symbol: string, category: BybitCategory, activeId?: string) => void;
  onScanAllCoinsForEntries: () => void;
  onRemoveAiHistoryItem: (id: string) => void;
  onClearAiHistory: () => void;
  onSelectPair?: (symbol: string, category: BybitCategory) => void;
}

const STAKE_PRESETS = [10, 25, 50, 100, 250, 500];
const LEVERAGE_PRESETS = [3, 5, 10, 20, 50];
const TP_TARGETS: AITakeProfitTarget[] = ['TP1', 'TP2', 'TP3'];

function getBaseAssetName(symbol: string): string {
  return symbol.replace(/(USDT|USDC|USD|BTC|EUR)$/i, '') || symbol;
}

function formatCoinQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 1000) return qty.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (qty >= 1) return qty.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return qty.toLocaleString('en-US', { maximumFractionDigits: 6 });
}

function formatSignedUsdt(val: number): string {
  const safe = Math.abs(val) < 0.005 ? 0 : val;
  return safe >= 0 ? `+$${safe.toFixed(2)}` : `-$${Math.abs(safe).toFixed(2)}`;
}

function formatSignedPct(val: number): string {
  const safe = Math.abs(val) < 0.05 ? 0 : val;
  return safe >= 0 ? `+${safe.toFixed(1)}%` : `-${Math.abs(safe).toFixed(1)}%`;
}

function calcLiveMetrics(
  pos: AITradePosition,
  livePrices: Record<string, number>,
  currentSymbol: string,
  currentCategory: BybitCategory,
  currentPrice: number
) {
  const marketPrice =
    pos.symbol === currentSymbol && pos.category === currentCategory && currentPrice > 0
      ? currentPrice
      : livePrices[`${pos.category}:${pos.symbol}`] || livePrices[pos.symbol] || pos.entryPrice;

  const markPrice =
    pos.status === 'OPEN' || pos.status === 'PENDING'
      ? marketPrice
      : pos.closedPrice || pos.entryPrice;

  const fees = computePositionFeesAndPnl({
    status: pos.status,
    side: pos.side,
    category: pos.category,
    entryPrice: pos.entryPrice,
    markOrExitPrice: markPrice,
    quantity: pos.quantity,
    marginUsdt: pos.marginUsdt,
    executionRole: pos.executionRole,
    makerFeeRate: pos.makerFeeRate,
    takerFeeRate: pos.takerFeeRate,
    openFeeUsdt: pos.openFeeUsdt,
    closeFeeUsdt: pos.closeFeeUsdt,
    totalFeeUsdt: pos.totalFeeUsdt,
    grossPnlUsdt: pos.grossPnlUsdt,
    realizedPnl: pos.realizedPnl,
  });

  const distToEntryPct =
    pos.status === 'PENDING' && markPrice > 0
      ? ((pos.entryPrice - markPrice) / markPrice) * 100
      : 0;

  return {
    markPrice,
    grossPnlUsdt: fees.grossPnlUsdt,
    pnlUsdt: fees.netPnlUsdt,
    openFeeUsdt: fees.openFeeUsdt,
    estOrActualCloseFeeUsdt: fees.estOrActualCloseFeeUsdt,
    totalFeeUsdt: fees.totalFeeUsdt,
    roePct: fees.roePct,
    distToEntryPct,
    makerFeeRate: fees.makerFeeRate,
    takerFeeRate: fees.takerFeeRate,
    executionRole: fees.executionRole,
  };
}

export const AIPositionTrackerPanel: React.FC<AIPositionTrackerPanelProps> = ({
  aiPositions,
  currentSymbol,
  currentCategory,
  currentPrice,
  livePrices,
  feeSchedule,
  strategy,
  analyzing,
  scanningAllCoins,
  autoAiEntry,
  onToggleAutoAiEntry,
  scanSummaryNote,
  aiStakeUsdt,
  onChangeAiStakeUsdt,
  aiLeverageMode,
  onChangeAiLeverageMode,
  aiManualLeverage,
  onChangeAiManualLeverage,
  maxLeverage,
  aiTpTarget,
  onChangeAiTpTarget,
  tickSize,
  timezone,
  onCloseAiPosition,
  onUnlockAndReanalyze,
  onScanAllCoinsForEntries,
  onRemoveAiHistoryItem,
  onClearAiHistory,
  onSelectPair,
}) => {
  const [viewMode, setViewMode] = useState<'ACTIVE' | 'HISTORY'>('ACTIVE');
  const [activeSubFilter, setActiveSubFilter] = useState<'ALL' | 'OPEN' | 'PENDING' | 'PROFIT' | 'LOSS'>('ALL');
  const [activeSort, setActiveSort] = useState<'DEFAULT' | 'HIGHEST_PROFIT' | 'LOWEST_LOSS'>('DEFAULT');
  const [historyFilter, setHistoryFilter] = useState<'ALL' | 'PROFIT' | 'LOSS'>('ALL');
  const [historySort, setHistorySort] = useState<'NEWEST' | 'HIGHEST_PROFIT' | 'LOWEST_LOSS'>('NEWEST');
  const [stakeDraft, setStakeDraft] = useState<string>(String(aiStakeUsdt));
  const [levDraft, setLevDraft] = useState<string>(String(aiManualLeverage));

  useEffect(() => {
    setStakeDraft(String(aiStakeUsdt));
  }, [aiStakeUsdt]);

  useEffect(() => {
    setLevDraft(String(aiManualLeverage));
  }, [aiManualLeverage]);

  const activePositions = aiPositions.filter((p) => p.status === 'OPEN' || p.status === 'PENDING');
  const openCount = activePositions.filter((p) => p.status === 'OPEN').length;
  const pendingCount = activePositions.filter((p) => p.status === 'PENDING').length;
  const closedPositions = aiPositions.filter((p) => p.status !== 'OPEN' && p.status !== 'PENDING');

  const activePnlMap = new Map<string, number>();
  let activeProfitCount = 0;
  let activeLossCount = 0;
  for (const pos of activePositions) {
    const { pnlUsdt } = calcLiveMetrics(pos, livePrices, currentSymbol, currentCategory, currentPrice);
    activePnlMap.set(pos.id, pnlUsdt);
    if (pos.status === 'OPEN') {
      if (pnlUsdt > 0) activeProfitCount += 1;
      else if (pnlUsdt < 0) activeLossCount += 1;
    }
  }

  // Put current pair's active AI position first in DEFAULT mode, or sort by PnL
  const sortedActive = [...activePositions].sort((a, b) => {
    if (activeSort === 'HIGHEST_PROFIT') {
      const aPend = a.status === 'PENDING' ? 1 : 0;
      const bPend = b.status === 'PENDING' ? 1 : 0;
      if (aPend !== bPend) return aPend - bPend;
      return (activePnlMap.get(b.id) ?? 0) - (activePnlMap.get(a.id) ?? 0) || b.createdAt - a.createdAt;
    }
    if (activeSort === 'LOWEST_LOSS') {
      const aPend = a.status === 'PENDING' ? 1 : 0;
      const bPend = b.status === 'PENDING' ? 1 : 0;
      if (aPend !== bPend) return aPend - bPend;
      return (activePnlMap.get(a.id) ?? 0) - (activePnlMap.get(b.id) ?? 0) || b.createdAt - a.createdAt;
    }
    const aMatch = a.symbol === currentSymbol && a.category === currentCategory ? 1 : 0;
    const bMatch = b.symbol === currentSymbol && b.category === currentCategory ? 1 : 0;
    return bMatch - aMatch || b.createdAt - a.createdAt;
  });

  const visibleActive = sortedActive.filter((p) => {
    if (activeSubFilter === 'ALL') return true;
    if (activeSubFilter === 'OPEN') return p.status === 'OPEN';
    if (activeSubFilter === 'PENDING') return p.status === 'PENDING';
    if (activeSubFilter === 'PROFIT') return p.status === 'OPEN' && (activePnlMap.get(p.id) ?? 0) > 0;
    if (activeSubFilter === 'LOSS') return p.status === 'OPEN' && (activePnlMap.get(p.id) ?? 0) < 0;
    return true;
  });

  const currentPairActive = sortedActive.find(
    (p) => p.symbol === currentSymbol && p.category === currentCategory
  );

  // Aggregate AI Profit & Loss statistics (net after Bybit trading fees)
  const openActivePositions = activePositions.filter((p) => p.status === 'OPEN');
  const totalUnrealized = openActivePositions.reduce((sum, pos) => {
    const { pnlUsdt } = calcLiveMetrics(pos, livePrices, currentSymbol, currentCategory, currentPrice);
    return sum + pnlUsdt;
  }, 0);

  const openFeesAccrued = openActivePositions.reduce((sum, pos) => {
    const { totalFeeUsdt } = calcLiveMetrics(
      pos,
      livePrices,
      currentSymbol,
      currentCategory,
      currentPrice
    );
    return sum + totalFeeUsdt;
  }, 0);

  const closedMetrics = closedPositions.map((pos) =>
    calcLiveMetrics(pos, livePrices, currentSymbol, currentCategory, currentPrice)
  );
  const totalRealized = closedMetrics.reduce((sum, m) => sum + m.pnlUsdt, 0);
  const closedFeesTotal = closedMetrics.reduce((sum, m) => sum + m.totalFeeUsdt, 0);
  const totalFeesBybit = openFeesAccrued + closedFeesTotal;
  const netAiPnl = totalUnrealized + totalRealized;
  const wins = closedMetrics.filter((m) => m.pnlUsdt > 0).length;
  const losses = closedMetrics.filter((m) => m.pnlUsdt < 0).length;
  const winRate = closedPositions.length > 0 ? (wins / closedPositions.length) * 100 : 0;

  const isCurrentSpot = currentCategory === 'spot';
  const previewLev = isCurrentSpot
    ? 1
    : aiLeverageMode === 'MANUAL'
      ? Math.min(maxLeverage, Math.max(1, aiManualLeverage))
      : Math.min(maxLeverage, Math.max(1, strategy?.recommendedLeverage || aiManualLeverage || 10));
  const previewTotalUsdt = aiStakeUsdt * previewLev;
  const previewQty = currentPrice > 0 ? previewTotalUsdt / currentPrice : 0;
  const currentBase = getBaseAssetName(currentSymbol);

  const commitStakeInput = (raw: string) => {
    const cleaned = raw.replace(',', '.');
    setStakeDraft(raw);
    const num = Number(cleaned);
    if (Number.isFinite(num) && num >= 1) {
      onChangeAiStakeUsdt(Math.min(1000000, Number(num.toFixed(2))));
    }
  };

  const commitLevInput = (raw: string) => {
    setLevDraft(raw);
    const num = Math.round(Number(raw));
    if (Number.isFinite(num) && num >= 1) {
      onChangeAiLeverageMode('MANUAL');
      onChangeAiManualLeverage(Math.min(125, Math.max(1, num)));
    }
  };

  return (
    <section
      id="posisi-ai"
      className="theme-card rounded-2xl overflow-hidden"
    >
      {/* Top Header & Global Bybit-Style AI Sizing Controls */}
      <div className="px-4 py-3.5 border-b border-[var(--border-subtle)] space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Posisi AI Entry & Catatan Untung/Rugi Mandiri
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400">
                <Lock className="w-3 h-3" />
                <span>Tersimpan Permanen Hingga TP/SL</span>
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              AI mempelajari grafik multi-timeframe, trend volume/OBV, &amp; membaca media news global sebelum memilih koin dengan potensi profit tinggi dan R:R sehat.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start lg:self-auto">
            <button
              type="button"
              onClick={onToggleAutoAiEntry}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                autoAiEntry
                  ? 'bg-emerald-500/15 border-emerald-500/45 text-[var(--bull-color)]'
                  : 'bg-[var(--bg-pill)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  autoAiEntry ? 'bg-[var(--bull-color)] animate-pulse' : 'bg-[var(--text-muted)]'
                }`}
                aria-hidden="true"
              />
              <span>Auto Entry AI: {autoAiEntry ? 'Aktif' : 'Nonaktif'}</span>
            </button>

            <button
              type="button"
              disabled={scanningAllCoins}
              onClick={onScanAllCoinsForEntries}
              className="btn-ai-cta px-3.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Radar className={`w-3.5 h-3.5 ${scanningAllCoins ? 'animate-spin' : ''}`} />
              <span>
                {scanningAllCoins ? 'Riset Grafik, Vol & News...' : 'Cari Entry Baru (Riset Semua Koin)'}
              </span>
            </button>

            <div className="flex items-center gap-1.5">
              <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap">Target Close AI:</span>
              <div className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] font-mono-num">
                {TP_TARGETS.map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => onChangeAiTpTarget(tp)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] cursor-pointer transition-colors ${
                      aiTpTarget === tp
                        ? 'bg-emerald-500/20 text-[var(--bull-color)] font-semibold border border-emerald-500/40'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {tp}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Manual Biaya (Margin) + Manual Level (Leverage) Global Controls */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
          {/* Manual Biaya / Modal AI (USDT) */}
          <div className="xl:col-span-5 flex flex-wrap items-center gap-2">
            <label htmlFor="ai-stake-input" className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
              Biaya AI:
            </label>
            <div className="flex items-center bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] focus-within:border-amber-500/60 rounded-lg px-2 py-1 w-24 font-mono-num">
              <span className="text-[11px] text-[var(--text-muted)] mr-1">$</span>
              <input
                id="ai-stake-input"
                type="number"
                min={1}
                step="any"
                value={stakeDraft}
                onChange={(e) => commitStakeInput(e.target.value)}
                onBlur={() => {
                  const num = Number(stakeDraft.replace(',', '.'));
                  if (!Number.isFinite(num) || num < 1) {
                    setStakeDraft(String(aiStakeUsdt));
                  }
                }}
                className="w-full bg-transparent text-xs font-semibold text-[var(--text-primary)] outline-none"
                aria-label="Biaya modal AI dalam USDT"
              />
            </div>
            <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-[var(--bg-pill)] rounded-lg border border-[var(--border-subtle)] font-mono-num">
              {STAKE_PRESETS.map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => onChangeAiStakeUsdt(amt)}
                  className={`px-2 py-0.5 rounded-md text-[11px] cursor-pointer transition-colors ${
                    aiStakeUsdt === amt
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  ${amt}
                </button>
              ))}
            </div>
          </div>

          {/* Manual Level / Leverage AI (X) */}
          <div className="xl:col-span-4 flex flex-wrap items-center gap-2">
            <label htmlFor="ai-lev-input" className="text-[11px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
              Level AI:
            </label>
            <button
              type="button"
              onClick={() => onChangeAiLeverageMode(aiLeverageMode === 'AUTO' ? 'MANUAL' : 'AUTO')}
              className={`px-2 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors ${
                aiLeverageMode === 'AUTO'
                  ? 'bg-amber-500/20 border-amber-500/45 text-amber-400 font-semibold'
                  : 'bg-[var(--bg-pill)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Auto AI
            </button>
            <div
              className={`flex items-center bg-[var(--bg-surface-elevated)] border rounded-lg px-2 py-1 w-16 font-mono-num ${
                aiLeverageMode === 'MANUAL'
                  ? 'border-amber-500/50'
                  : 'border-[var(--border-subtle)] opacity-75'
              }`}
            >
              <input
                id="ai-lev-input"
                type="number"
                min={1}
                max={125}
                step={1}
                value={levDraft}
                onChange={(e) => commitLevInput(e.target.value)}
                onFocus={() => onChangeAiLeverageMode('MANUAL')}
                onBlur={() => {
                  const num = Math.round(Number(levDraft));
                  if (!Number.isFinite(num) || num < 1) {
                    setLevDraft(String(aiManualLeverage));
                  }
                }}
                className="w-full bg-transparent text-xs font-semibold text-[var(--text-primary)] outline-none"
                aria-label="Level leverage AI manual"
              />
              <span className="text-[11px] text-amber-400 font-semibold">x</span>
            </div>
            <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 bg-[var(--bg-pill)] rounded-lg border border-[var(--border-subtle)] font-mono-num">
              {LEVERAGE_PRESETS.map((lv) => (
                <button
                  key={lv}
                  type="button"
                  onClick={() => {
                    onChangeAiLeverageMode('MANUAL');
                    onChangeAiManualLeverage(lv);
                  }}
                  className={`px-1.5 py-0.5 rounded-md text-[11px] cursor-pointer transition-colors ${
                    aiLeverageMode === 'MANUAL' && aiManualLeverage === lv
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {lv}x
                </button>
              ))}
            </div>
          </div>

          {/* Live Bybit Total Order Formula & Server Fee Schedule Preview */}
          <div className="xl:col-span-3 flex flex-col xl:items-end justify-center text-[11px] font-mono-num text-[var(--text-secondary)]">
            <span>
              Biaya <strong className="text-[var(--text-primary)]">${aiStakeUsdt.toFixed(0)}</strong> ×{' '}
              <strong className="text-amber-400">{previewLev}x</strong> ={' '}
              <strong className="text-[var(--text-primary)]">${previewTotalUsdt.toFixed(2)}</strong>
              {previewQty > 0 && (
                <span className="text-[var(--text-muted)]">
                  {' '}
                  ≈ {formatCoinQty(previewQty)} {currentBase}
                </span>
              )}
            </span>
            <span className="text-[10px] text-[var(--text-muted)] font-sans mt-0.5">
              Fee {feeSchedule.vipTierLabel}: Maker{' '}
              <span className="font-mono-num text-[var(--text-secondary)]">
                {formatFeePct(feeSchedule.makerFeeRate)}
              </span>{' '}
              · Taker{' '}
              <span className="font-mono-num text-[var(--text-secondary)]">
                {formatFeePct(feeSchedule.takerFeeRate)}
              </span>
              {currentCategory !== 'spot' && typeof feeSchedule.fundingRatePct === 'number' && (
                <>
                  {' '}
                  · FR{' '}
                  <span className="font-mono-num text-[var(--text-secondary)]">
                    {feeSchedule.fundingRatePct.toFixed(4)}%
                  </span>
                </>
              )}
            </span>
          </div>
        </div>
      </div>

      {/* Aggregate AI PnL Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[var(--border-subtle)] border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs font-mono-num">
        <div className="px-4 py-2.5">
          <div className="text-[11px] font-sans text-[var(--text-muted)]">Total PnL Bersih AI</div>
          <div
            className={`text-sm sm:text-base font-bold mt-0.5 ${
              netAiPnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
            }`}
          >
            {formatSignedUsdt(netAiPnl)}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[11px] font-sans text-[var(--text-muted)]">Unrealized (Net Fee)</div>
          <div
            className={`text-sm font-semibold mt-0.5 ${
              totalUnrealized >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
            }`}
          >
            {formatSignedUsdt(totalUnrealized)}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[11px] font-sans text-[var(--text-muted)]">Realized (Net Fee)</div>
          <div
            className={`text-sm font-semibold mt-0.5 ${
              totalRealized >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
            }`}
          >
            {formatSignedUsdt(totalRealized)}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[11px] font-sans text-[var(--text-muted)]">Total Fee Bybit</div>
          <div className="text-sm font-semibold text-amber-400 mt-0.5">
            -${totalFeesBybit.toFixed(3)}
          </div>
        </div>

        <div className="px-4 py-2.5">
          <div className="text-[11px] font-sans text-[var(--text-muted)]">Winrate AI</div>
          <div className="text-sm font-semibold text-[var(--text-primary)] mt-0.5">
            {closedPositions.length > 0 ? `${winRate.toFixed(0)}%` : '—'}{' '}
            <span className="text-[11px] font-normal text-[var(--text-muted)]">
              ({wins}W / {losses}L)
            </span>
          </div>
        </div>

        <div className="px-4 py-2.5 flex items-center justify-between lg:justify-end gap-2 font-sans">
          <div className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode('ACTIVE')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                viewMode === 'ACTIVE'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Aktif ({sortedActive.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('HISTORY')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                viewMode === 'HISTORY'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Riwayat ({closedPositions.length})
            </button>
          </div>
        </div>
      </div>

      {/* Main Body */}
      {viewMode === 'ACTIVE' ? (
        <div className="p-3.5 sm:p-4 space-y-3">
          {scanSummaryNote && (
            <div className="px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
              {scanSummaryNote}
            </div>
          )}

          {sortedActive.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] text-[11px]">
                <button
                  type="button"
                  onClick={() => setActiveSubFilter('ALL')}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    activeSubFilter === 'ALL'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Semua ({sortedActive.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubFilter('OPEN')}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    activeSubFilter === 'OPEN'
                      ? 'bg-[var(--bg-surface)] text-[var(--bull-color)] font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Berjalan ({openCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubFilter('PENDING')}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    activeSubFilter === 'PENDING'
                      ? 'bg-[var(--bg-surface)] text-sky-400 font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Menunggu ({pendingCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubFilter('PROFIT')}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    activeSubFilter === 'PROFIT'
                      ? 'bg-[var(--bg-surface)] text-[var(--bull-color)] font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Profit ({activeProfitCount})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSubFilter('LOSS')}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                    activeSubFilter === 'LOSS'
                      ? 'bg-[var(--bg-surface)] text-[var(--bear-color)] font-semibold shadow-sm'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Loss ({activeLossCount})
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5 text-[11px]">
                <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                <div className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)]">
                  {(
                    [
                      { id: 'DEFAULT', label: 'Terbaru' },
                      { id: 'HIGHEST_PROFIT', label: 'Profit Tertinggi' },
                      { id: 'LOWEST_LOSS', label: 'Terendah / Loss' },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setActiveSort(s.id)}
                      className={`px-2 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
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

          {!currentPairActive && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-xs">
              <div className="space-y-0.5">
                <div className="font-semibold text-[var(--text-primary)]">
                  {analyzing
                    ? `Sedang mencari setup AI Entry baru untuk ${currentSymbol}...`
                    : strategy?.symbol === currentSymbol && strategy?.action === 'WAIT'
                      ? `${currentSymbol}: AI menyarankan WAIT (tunggu konfirmasi atau scan semua koin)`
                      : `Belum ada Posisi AI Entry aktif di ${currentSymbol}`}
                </div>
                <div className="text-[var(--text-secondary)]">
                  Biaya ${aiStakeUsdt.toFixed(0)} × {previewLev}x = ${previewTotalUsdt.toFixed(2)} — pilih cari di {currentSymbol} saja atau pindai semua koin Bybit sekaligus.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => onUnlockAndReanalyze(currentSymbol, currentCategory)}
                  className="px-3 py-2 rounded-xl bg-[var(--bg-pill)] hover:bg-[var(--bg-pill-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-medium text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                  <span>{analyzing ? 'Mencari...' : `Cari di ${currentSymbol}`}</span>
                </button>
                <button
                  type="button"
                  disabled={scanningAllCoins}
                  onClick={onScanAllCoinsForEntries}
                  className="btn-ai-cta px-3.5 py-2 rounded-xl text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Radar className={`w-3.5 h-3.5 ${scanningAllCoins ? 'animate-spin' : ''}`} />
                  <span>{scanningAllCoins ? 'Memindai...' : 'Scan Semua Koin'}</span>
                </button>
              </div>
            </div>
          )}

          {visibleActive.length === 0 && sortedActive.length > 0 && (
            <div className="p-6 text-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs text-[var(--text-secondary)] space-y-2">
              <div>
                Belum ada posisi dengan filter{' '}
                {activeSubFilter === 'PENDING'
                  ? 'Menunggu'
                  : activeSubFilter === 'PROFIT'
                    ? 'Profit'
                    : activeSubFilter === 'LOSS'
                      ? 'Loss'
                      : 'Berjalan'}
                .
              </div>
              <button
                type="button"
                onClick={() => setActiveSubFilter('ALL')}
                className="font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                Tampilkan Semua Posisi
              </button>
            </div>
          )}

          {visibleActive.map((pos) => {
            const {
              markPrice,
              grossPnlUsdt,
              pnlUsdt,
              openFeeUsdt,
              estOrActualCloseFeeUsdt,
              totalFeeUsdt,
              roePct,
              distToEntryPct,
              makerFeeRate,
              takerFeeRate,
              executionRole,
            } = calcLiveMetrics(
              pos,
              livePrices,
              currentSymbol,
              currentCategory,
              currentPrice
            );
            const isCurrent = pos.symbol === currentSymbol && pos.category === currentCategory;
            const isSpot = pos.category === 'spot';
            const baseCoin = getBaseAssetName(pos.symbol);
            const notionalUsdt = pos.marginUsdt * pos.leverage;
            const targetPrice =
              aiTpTarget === 'TP3'
                ? pos.takeProfit3
                : aiTpTarget === 'TP2'
                  ? pos.takeProfit2
                  : pos.takeProfit1;

            let progressPct = 50;
            if (pos.status === 'OPEN' && pos.stopLoss > 0 && targetPrice > 0 && markPrice > 0) {
              const totalSpan = Math.abs(targetPrice - pos.stopLoss);
              if (totalSpan > 0) {
                const raw =
                  pos.side === 'LONG'
                    ? ((markPrice - pos.stopLoss) / totalSpan) * 100
                    : ((pos.stopLoss - markPrice) / totalSpan) * 100;
                progressPct = Math.max(0, Math.min(100, raw));
              }
            }

            const symTick = isCurrent ? tickSize : undefined;

            return (
              <div
                key={pos.id}
                className={`rounded-xl border overflow-hidden bg-[var(--bg-surface-elevated)] ${
                  isCurrent ? 'border-amber-500/40' : 'border-[var(--border-subtle)]'
                }`}
              >
                {/* Bybit-Authentic Position Card Header */}
                <div className="px-3.5 sm:px-4 pt-3.5 pb-3 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`w-1 h-4 rounded-full shrink-0 ${
                            pos.side === 'LONG' ? 'bg-[var(--bull-color)]' : 'bg-[var(--bear-color)]'
                          }`}
                          aria-hidden="true"
                        />
                        <button
                          type="button"
                          onClick={() => onSelectPair?.(pos.symbol, pos.category)}
                          className="text-sm sm:text-base font-bold text-[var(--text-primary)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer"
                        >
                          {pos.symbol}
                        </button>
                        <span
                          className={`text-xs font-bold ${
                            pos.side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {isSpot ? (pos.side === 'LONG' ? 'Beli Spot' : 'Jual Spot') : pos.side === 'LONG' ? 'Long' : 'Short'}
                        </span>
                        <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                          {isSpot ? 'Spot 1x' : `Isolated ${pos.leverage}x`}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                        <span>TF {pos.interval}</span>
                        <span aria-hidden="true">·</span>
                        <span>{pos.setupName}</span>
                        <span aria-hidden="true">·</span>
                        {pos.status === 'PENDING' ? (
                          <span className="text-sky-400 font-medium inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            Limit Menunggu Entry ({distToEntryPct >= 0 ? `+${distToEntryPct.toFixed(2)}%` : `${distToEntryPct.toFixed(2)}%`})
                          </span>
                        ) : (
                          <span className="text-[var(--bull-color)] font-medium inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            Aktif · {formatDateTimeInZone(pos.filledAt || pos.createdAt, timezone)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Bybit Prominent Unrealized PnL (Net after Bybit Fees) & ROI (%) */}
                    <div className="text-left sm:text-right font-mono-num">
                      <div className="text-[11px] font-sans text-[var(--text-muted)]">
                        {pos.status === 'PENDING'
                          ? 'Biaya Order Limit AI'
                          : 'PnL Bersih (Setelah Fee Bybit)'}
                      </div>
                      {pos.status === 'PENDING' ? (
                        <div>
                          <div className="text-base font-bold text-sky-400">
                            ${pos.marginUsdt.toFixed(2)}{' '}
                            <span className="text-xs font-normal text-[var(--text-secondary)]">
                              (Total ${notionalUsdt.toFixed(2)})
                            </span>
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Est. Fee Maker ({formatFeePct(makerFeeRate)}): -${openFeeUsdt.toFixed(3)}
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div
                            className={`text-lg sm:text-xl font-bold flex sm:justify-end items-center gap-1.5 ${
                              pnlUsdt >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {pnlUsdt >= 0 ? (
                              <TrendingUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <TrendingDown className="w-4 h-4 shrink-0" />
                            )}
                            <span>{formatSignedUsdt(pnlUsdt)}</span>
                            <span className="text-xs sm:text-sm font-semibold">
                              ({roePct >= 0 ? `+${roePct.toFixed(2)}%` : `${roePct.toFixed(2)}%`})
                            </span>
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            Gross {formatSignedUsdt(grossPnlUsdt)} · Fee Bybit -${totalFeeUsdt.toFixed(3)}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Bybit 3-Column Position Spec Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 pt-2.5 border-t border-[var(--border-subtle)] text-xs font-mono-num">
                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Jlh ({baseCoin})
                      </div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {formatCoinQty(pos.quantity)} {baseCoin}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Total: ${notionalUsdt.toFixed(2)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Harga Entry AI
                      </div>
                      <div className="font-semibold text-amber-400">
                        {formatPrice(pos.entryPrice, symTick)}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Keyakinan {pos.confidence}%
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Harga Mark
                      </div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        {formatPrice(markPrice, symTick)}
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Real-Time WS
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Biaya (Margin)
                      </div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        ${pos.marginUsdt.toFixed(2)} USDT
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        ${pos.marginUsdt.toFixed(0)} × {pos.leverage}x = ${notionalUsdt.toFixed(0)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Biaya Fee Bybit ({executionRole === 'MAKER' ? 'Maker' : 'Taker'})
                      </div>
                      <div className="font-semibold text-amber-400">
                        -${totalFeeUsdt.toFixed(3)} USDT
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Open {formatFeePct(executionRole === 'MAKER' ? makerFeeRate : takerFeeRate)} (-${openFeeUsdt.toFixed(3)}) · Close {formatFeePct(takerFeeRate)} (-${estOrActualCloseFeeUsdt.toFixed(3)})
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-sans text-[var(--text-muted)]">
                        Likuidasi · Puncak / Min
                      </div>
                      <div className="font-semibold text-[var(--accent-primary)]">
                        {pos.liqPrice > 0 ? formatPrice(pos.liqPrice, symTick) : 'Spot 1x'}
                      </div>
                      <div className="text-[10px]">
                        <span className="text-[var(--bull-color)]">
                          {formatSignedUsdt(pos.highestPnlUsdt ?? 0)}
                        </span>{' '}
                        /{' '}
                        <span className="text-[var(--bear-color)]">
                          {formatSignedUsdt(pos.lowestPnlUsdt ?? 0)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Tidy SL & TP1–TP3 Target Grid with -% / -$ and +% / +$ */}
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] space-y-2">
                    {(() => {
                      const slOut = calcTargetOutcome({
                        targetPrice: pos.stopLoss,
                        entryPrice: pos.entryPrice,
                        quantity: pos.quantity,
                        marginUsdt: pos.marginUsdt,
                        side: pos.side,
                        openFeeUsdt,
                        takerFeeRate,
                      });
                      const tpLevels = [
                        { key: 'TP1' as const, label: 'TP 1', price: pos.takeProfit1, reached: Boolean(pos.tp1Reached) },
                        { key: 'TP2' as const, label: 'TP 2', price: pos.takeProfit2, reached: Boolean(pos.tp2Reached) },
                        { key: 'TP3' as const, label: 'TP 3', price: pos.takeProfit3, reached: false },
                      ];

                      return (
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 font-mono-num">
                          <div className="rounded-xl border border-rose-500/25 bg-rose-500/[0.06] px-2.5 py-2 space-y-0.5">
                            <div className="flex items-center justify-between gap-1 text-[10px] font-sans">
                              <span className="font-semibold text-[var(--bear-color)]">Stop Loss (SL)</span>
                              <span className="text-[var(--text-muted)] font-mono-num">
                                {slOut.valid ? `${slOut.priceMovePct.toFixed(2)}%` : '—'}
                              </span>
                            </div>
                            <div className="text-xs font-bold text-[var(--text-primary)]">
                              {pos.stopLoss > 0 ? formatPrice(pos.stopLoss, symTick) : '—'}
                            </div>
                            <div className="text-[11px] font-semibold text-[var(--bear-color)]">
                              {slOut.valid
                                ? `${formatSignedPct(slOut.roePct)} · ${formatSignedUsdt(slOut.netPnlUsdt)}`
                                : '—'}
                            </div>
                          </div>

                          {tpLevels.map((lvl) => {
                            const out = calcTargetOutcome({
                              targetPrice: lvl.price,
                              entryPrice: pos.entryPrice,
                              quantity: pos.quantity,
                              marginUsdt: pos.marginUsdt,
                              side: pos.side,
                              openFeeUsdt,
                              takerFeeRate,
                            });
                            const isTarget = aiTpTarget === lvl.key;
                            return (
                              <div
                                key={lvl.key}
                                className={`rounded-xl border px-2.5 py-2 space-y-0.5 transition-colors ${
                                  isTarget
                                    ? 'border-emerald-500/55 bg-emerald-500/[0.10]'
                                    : 'border-emerald-500/20 bg-emerald-500/[0.04]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 text-[10px] font-sans">
                                  <span className="font-semibold text-[var(--bull-color)] inline-flex items-center gap-1">
                                    <span>{lvl.label}</span>
                                    {isTarget && (
                                      <span className="text-[9px] uppercase tracking-wide text-emerald-300 font-bold">
                                        · Target
                                      </span>
                                    )}
                                    {lvl.reached && !isTarget && (
                                      <CheckCircle2 className="w-3 h-3 text-[var(--bull-color)]" />
                                    )}
                                  </span>
                                  <span className="text-[var(--text-muted)] font-mono-num">
                                    {out.valid
                                      ? `${out.priceMovePct >= 0 ? '+' : ''}${out.priceMovePct.toFixed(2)}%`
                                      : '—'}
                                  </span>
                                </div>
                                <div className="text-xs font-bold text-[var(--text-primary)]">
                                  {lvl.price > 0 ? formatPrice(lvl.price, symTick) : '—'}
                                </div>
                                <div className="text-[11px] font-semibold text-[var(--bull-color)]">
                                  {out.valid
                                    ? `${formatSignedPct(out.roePct)} · ${formatSignedUsdt(out.netPnlUsdt)}`
                                    : '—'}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                    {pos.status === 'PENDING' && (
                      <div className="px-2.5 py-2 rounded-lg bg-sky-500/10 border border-sky-500/25 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="text-sky-300 font-medium inline-flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Menunggu harga menyentuh Target Entry{' '}
                            <strong className="font-mono-num text-amber-300">
                              {formatPrice(pos.entryPrice, symTick)}
                            </strong>{' '}
                            (Mark {formatPrice(markPrice, symTick)} · jarak{' '}
                            {distToEntryPct >= 0
                              ? `+${distToEntryPct.toFixed(2)}%`
                              : `${distToEntryPct.toFixed(2)}%`}
                            )
                          </span>
                        </span>
                        <span className="text-[10px] text-[var(--text-muted)]">
                          Otomatis tereksekusi saat harga menyentuh target
                        </span>
                      </div>
                    )}
                    {pos.status === 'OPEN' && (
                      <div className="h-1.5 w-full rounded-full bg-[var(--bg-pill)] overflow-hidden relative">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            pnlUsdt >= 0 ? 'bg-[var(--bull-color)]' : 'bg-[var(--bear-color)]'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}

                    {/* 3-Pillar AI Pre-Entry Research Basis (Grafik, Trend Volume, Berita Global) */}
                    {pos.strategySnapshot && (
                      <div className="pt-2 border-t border-[var(--border-subtle)] grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] font-sans">
                        <div className="space-y-0.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            Analisa Grafik &amp; Pola
                          </div>
                          <div className="text-[var(--text-primary)] font-medium">
                            {pos.strategySnapshot.patternName || pos.setupName}{' '}
                            <span className="font-mono-num text-[var(--text-secondary)]">
                              · Konfluensi {pos.strategySnapshot.confluenceScore ?? pos.confidence}% · R:R 1:
                              {(pos.strategySnapshot.riskRewardRatio || 0).toFixed(2)}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-0.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            Trend Volume &amp; OBV
                          </div>
                          <div className="text-[var(--text-secondary)] line-clamp-2">
                            {pos.strategySnapshot.volumeTrendSummary ||
                              'Konfirmasi volume & aliran orderbook terverifikasi sebelum entry.'}
                          </div>
                        </div>

                        <div className="space-y-0.5">
                          <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                            <span>Media News Global</span>
                            {pos.strategySnapshot.newsSentiment && (
                              <span
                                className={
                                  pos.strategySnapshot.newsSentiment === 'BULLISH'
                                    ? 'text-[var(--bull-color)]'
                                    : pos.strategySnapshot.newsSentiment === 'BEARISH'
                                      ? 'text-[var(--bear-color)]'
                                      : 'text-[var(--text-secondary)]'
                                }
                              >
                                {pos.strategySnapshot.newsSentiment}
                              </span>
                            )}
                          </div>
                          <div className="text-[var(--text-secondary)] line-clamp-2">
                            {pos.strategySnapshot.newsSummary ||
                              'Selaras dengan sentimen makro global & pengumuman Bybit.'}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Bybit Bottom Action Bar */}
                <div className="px-3.5 sm:px-4 py-2.5 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {pos.status === 'PENDING'
                      ? `Menunggu eksekusi di ${formatPrice(pos.entryPrice, symTick)}`
                      : `Berjalan menunggu ${aiTpTarget} / SL tereksekusi`}
                  </span>

                  <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => onCloseAiPosition(pos.id, markPrice)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-pill)] hover:bg-[var(--bg-pill-hover)] border border-[var(--border-subtle)] text-[var(--text-primary)] font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5 text-[var(--bear-color)]" />
                      <span>{pos.status === 'PENDING' ? 'Batalkan Limit' : 'Tutup Posisi'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={analyzing && isCurrent}
                      onClick={() => onUnlockAndReanalyze(pos.symbol, pos.category, pos.id)}
                      className="px-3 py-1.5 rounded-lg bg-[var(--bg-pill)] hover:bg-[var(--bg-pill-hover)] border border-amber-500/40 text-amber-400 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${analyzing && isCurrent ? 'animate-spin' : ''}`} />
                      <span>
                        {analyzing && isCurrent ? 'Mencari...' : `Entry Baru (${baseCoin})`}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={scanningAllCoins}
                      onClick={onScanAllCoinsForEntries}
                      className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Radar className={`w-3.5 h-3.5 ${scanningAllCoins ? 'animate-spin' : ''}`} />
                      <span>{scanningAllCoins ? 'Memindai...' : 'Cari Semua Koin'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* History View */
        <div>
          {closedPositions.length === 0 ? (
            <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
              Belum ada posisi AI Entry yang selesai. Saat AI menyentuh TP, SL, atau ditutup manual, hasil untung/ruginya otomatis tercatat di sini.
            </div>
          ) : (
            <>
              {(() => {
                let winSum = 0;
                let lossSum = 0;
                let winCnt = 0;
                let lossCnt = 0;
                let totalFeePaid = 0;
                const metricsList = closedPositions.map((pos) => {
                  const m = calcLiveMetrics(
                    pos,
                    livePrices,
                    currentSymbol,
                    currentCategory,
                    currentPrice
                  );
                  totalFeePaid += m.totalFeeUsdt;
                  if (m.pnlUsdt > 0) {
                    winSum += m.pnlUsdt;
                    winCnt += 1;
                  } else if (m.pnlUsdt < 0) {
                    lossSum += Math.abs(m.pnlUsdt);
                    lossCnt += 1;
                  }
                  return { pos, m };
                });

                const profitFactor =
                  lossSum > 0 ? (winSum / lossSum).toFixed(2) : winSum > 0 ? '∞' : '0.00';
                const avgWin = winCnt > 0 ? winSum / winCnt : 0;
                const avgLoss = lossCnt > 0 ? lossSum / lossCnt : 0;

                const handleExportCsv = () => {
                  const header = [
                    'Symbol',
                    'Category',
                    'Side',
                    'Leverage',
                    'Status',
                    'EntryPrice',
                    'ExitPrice',
                    'MarginUSDT',
                    'GrossPnL_USDT',
                    'FeeBybit_USDT',
                    'NetPnL_USDT',
                    'NetROE_Pct',
                    'Setup',
                    'ClosedAt',
                  ];
                  const escapeCsv = (v: unknown) => {
                    const s = String(v ?? '');
                    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
                  };
                  const rows = metricsList.map(({ pos, m }) => [
                    pos.symbol,
                    pos.category,
                    pos.side,
                    pos.leverage,
                    pos.status,
                    pos.entryPrice,
                    pos.closedPrice || pos.entryPrice,
                    pos.marginUsdt.toFixed(2),
                    m.grossPnlUsdt.toFixed(4),
                    m.totalFeeUsdt.toFixed(4),
                    m.pnlUsdt.toFixed(4),
                    m.roePct.toFixed(2),
                    pos.setupName,
                    formatDateTimeInZone(pos.closedAt || pos.createdAt, timezone),
                  ]);
                  const csv = [header, ...rows]
                    .map((r) => r.map(escapeCsv).join(','))
                    .join('\n');
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `bybit-pulse-ai-history-${new Date().toISOString().slice(0, 10)}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                };

                return (
                  <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/60 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono-num">
                      <span className="font-sans font-semibold text-[var(--text-primary)]">
                        Riwayat Evaluasi AI ({closedPositions.length})
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Profit Factor:{' '}
                        <strong className="text-amber-400">{profitFactor}</strong>
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Avg Win:{' '}
                        <strong className="text-[var(--bull-color)]">
                          +${avgWin.toFixed(2)}
                        </strong>
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Avg Loss:{' '}
                        <strong className="text-[var(--bear-color)]">
                          -${avgLoss.toFixed(2)}
                        </strong>
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        Total Fee:{' '}
                        <strong className="text-[var(--text-primary)]">
                          -${totalFeePaid.toFixed(2)}
                        </strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-3 ml-auto">
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-pill)] hover:bg-[var(--bg-pill-hover)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-primary)] cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Ekspor CSV</span>
                      </button>
                      <button
                        type="button"
                        onClick={onClearAiHistory}
                        className="text-xs text-[var(--text-secondary)] hover:text-[var(--bear-color)] cursor-pointer"
                      >
                        Bersihkan Riwayat AI
                      </button>
                    </div>
                  </div>
                );
              })()}
              <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)]/30 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="inline-flex flex-wrap items-center gap-1 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)]">
                  {(
                    [
                      { id: 'ALL', label: `Semua (${closedPositions.length})`, tone: 'text-[var(--text-primary)]' },
                      { id: 'PROFIT', label: `Profit (${wins})`, tone: 'text-[var(--bull-color)]' },
                      { id: 'LOSS', label: `Loss (${losses})`, tone: 'text-[var(--bear-color)]' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setHistoryFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
                        historyFilter === f.id
                          ? `bg-[var(--bg-surface)] ${f.tone} font-semibold shadow-sm`
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1.5">
                  <ArrowUpDown className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
                  <div className="inline-flex items-center gap-0.5 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)]">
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
                        className={`px-2 py-1 rounded-lg cursor-pointer transition-colors whitespace-nowrap ${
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

              <div className="divide-y divide-[var(--border-subtle)] max-h-[360px] overflow-y-auto">
                {(() => {
                  const historyRows = closedPositions
                    .map((pos) => ({
                      pos,
                      m: calcLiveMetrics(
                        pos,
                        livePrices,
                        currentSymbol,
                        currentCategory,
                        currentPrice
                      ),
                    }))
                    .filter(({ m }) => {
                      if (historyFilter === 'PROFIT') return m.pnlUsdt > 0;
                      if (historyFilter === 'LOSS') return m.pnlUsdt < 0;
                      return true;
                    })
                    .sort((a, b) => {
                      if (historySort === 'HIGHEST_PROFIT') {
                        return b.m.pnlUsdt - a.m.pnlUsdt;
                      }
                      if (historySort === 'LOWEST_LOSS') {
                        return a.m.pnlUsdt - b.m.pnlUsdt;
                      }
                      return (b.pos.closedAt || b.pos.createdAt) - (a.pos.closedAt || a.pos.createdAt);
                    });

                  if (historyRows.length === 0) {
                    return (
                      <div className="p-6 text-center text-xs text-[var(--text-secondary)] space-y-2">
                        <div>Tidak ada riwayat posisi untuk filter ini.</div>
                        <button
                          type="button"
                          onClick={() => setHistoryFilter('ALL')}
                          className="font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                        >
                          Tampilkan Semua Riwayat
                        </button>
                      </div>
                    );
                  }

                  return historyRows.map(({ pos, m }) => {
                    const pnl = m.pnlUsdt;
                    const roe = m.roePct;
                    const statusLabel =
                      pos.status === 'TP_HIT'
                        ? 'Target TP Tercapai'
                        : pos.status === 'SL_HIT'
                          ? 'Terkena Stop Loss'
                          : pos.status === 'LIQUIDATED'
                            ? 'Terlikuidasi'
                            : 'Ditutup Manual';
                    return (
                      <div
                        key={pos.id}
                        className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono-num"
                      >
                        <div className="space-y-0.5">
                        <div className="flex items-center gap-2 font-sans">
                          <span className="font-semibold text-[var(--text-primary)]">{pos.symbol}</span>
                          <span
                            className={`font-semibold ${
                              pos.side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {pos.side} {pos.leverage}x
                          </span>
                          <span
                            className={`text-[11px] font-medium ${
                              pnl > 0
                                ? 'text-[var(--bull-color)]'
                                : pnl < 0
                                  ? 'text-[var(--bear-color)]'
                                  : 'text-[var(--text-secondary)]'
                            }`}
                          >
                            · {statusLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Entry {formatPrice(pos.entryPrice)} → Exit{' '}
                          {formatPrice(pos.closedPrice || pos.entryPrice)} · Gross{' '}
                          {formatSignedUsdt(m.grossPnlUsdt)} · Fee Bybit -${m.totalFeeUsdt.toFixed(3)} ·{' '}
                          {formatDateTimeInZone(pos.closedAt || pos.createdAt, timezone)}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 ml-auto">
                        <div className="text-right">
                          <div
                            className={`font-bold ${
                              pnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                            }`}
                          >
                            {formatSignedUsdt(pnl)}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {roe >= 0 ? `+${roe.toFixed(1)}%` : `${roe.toFixed(1)}%`} ROE (Net)
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveAiHistoryItem(pos.id)}
                          aria-label="Hapus catatan AI"
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--bear-color)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                  });
                })()}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};
