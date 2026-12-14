import React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BellPlus,
  ExternalLink,
  Globe,
  Layers,
  Minus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  AIStrategyRecommendation,
  BybitFeeSchedule,
  MtfTimeframeSummary,
} from '../types/trading';
import { calcTargetOutcome, getBybitDefaultFeeRates } from '../utils/bybitFees';
import { formatPrice } from '../utils/indicators';
import { formatTimeInZone, getTimezoneDisplayLabel } from '../utils/timezone';

interface AIStrategyPanelProps {
  strategy: AIStrategyRecommendation | null;
  mtfSummaries: MtfTimeframeSummary[];
  analyzing: boolean;
  error: string | null;
  autoAnalyze: boolean;
  onToggleAutoAnalyze: () => void;
  onRunManualAnalysis: () => void;
  onApplyToRiskCalculator: (strategy: AIStrategyRecommendation) => void;
  onCreateAlertsFromStrategy: (strategy: AIStrategyRecommendation) => void;
  currentPrice: number;
  tickSize?: number;
  timezone: string;
  aiStakeUsdt?: number;
  aiLeverageMode?: 'MANUAL' | 'AUTO';
  aiManualLeverage?: number;
  maxLeverage?: number;
  feeSchedule?: BybitFeeSchedule;
}

const TRIGGER_LABELS: Record<AIStrategyRecommendation['triggerReason'], string> = {
  AUTO_CANDLE_CLOSE: 'Otomatis · Close Candle',
  AUTO_VOLATILITY: 'Otomatis · Lonjakan Volatilitas',
  SYMBOL_SWITCH: 'Otomatis · Ganti Pair',
  MANUAL: 'Analisis Manual',
};

function calcPctDiff(target: number, base: number): string {
  if (!base || base <= 0 || !target) return '0.00%';
  const diff = ((target - base) / base) * 100;
  const sign = diff >= 0 ? '+' : '';
  return `${sign}${diff.toFixed(2)}%`;
}

function formatSignedUsdt(val: number): string {
  const safe = Math.abs(val) < 0.005 ? 0 : val;
  return safe >= 0 ? `+$${safe.toFixed(2)}` : `-$${Math.abs(safe).toFixed(2)}`;
}

function formatSignedPct(val: number): string {
  const safe = Math.abs(val) < 0.05 ? 0 : val;
  return safe >= 0 ? `+${safe.toFixed(1)}%` : `-${Math.abs(safe).toFixed(1)}%`;
}

export const AIStrategyPanel: React.FC<AIStrategyPanelProps> = ({
  strategy,
  mtfSummaries,
  analyzing,
  error,
  autoAnalyze,
  onToggleAutoAnalyze,
  onRunManualAnalysis,
  onApplyToRiskCalculator,
  onCreateAlertsFromStrategy,
  currentPrice,
  tickSize,
  timezone,
  aiStakeUsdt = 10,
  aiLeverageMode = 'MANUAL',
  aiManualLeverage = 10,
  maxLeverage = 50,
  feeSchedule,
}) => {
  const actionColor =
    strategy?.action === 'LONG'
      ? 'text-[var(--bull-color)]'
      : strategy?.action === 'SHORT'
        ? 'text-[var(--bear-color)]'
        : 'text-[var(--accent-primary)]';

  const trendLabel =
    strategy?.trend === 'BULLISH'
      ? 'Tren Naik (Bullish)'
      : strategy?.trend === 'BEARISH'
        ? 'Tren Turun (Bearish)'
        : 'Konsolidasi (Sideways)';

  return (
    <section className="theme-card rounded-2xl overflow-hidden flex flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Riset Mendalam AI · Semua Timeframe, Orderbook & Volume
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            AI meneliti chart 1m·5m·15m·1j·4j·1D, dinding Bid/Ask orderbook, volume/OBV, dan berita global sebelum menentukan entry
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={onToggleAutoAnalyze}
            className={`flex-1 sm:flex-none px-3 py-2 sm:py-1.5 text-xs font-medium rounded-xl border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoAnalyze
                ? 'border-[var(--bull-color)]/40 bg-[var(--bull-bg)] text-[var(--bull-color)] font-semibold'
                : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Auto WebSocket: {autoAnalyze ? 'Aktif' : 'Nonaktif'}
          </button>

          <button
            type="button"
            onClick={onRunManualAnalysis}
            disabled={analyzing}
            className="btn-ai-cta flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs rounded-xl disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
            <span>{analyzing ? 'Meneliti Market...' : 'Analisis Sekarang'}</span>
          </button>
        </div>
      </div>

      {/* All-Timeframe Alignment Matrix (1m · 5m · 15m · 1j · 4j · 1D) */}
      {mtfSummaries.length > 0 && (
        <div
          className={`grid ${
            mtfSummaries.length >= 4 ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-3'
          } border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs font-mono-num`}
        >
          {mtfSummaries.map((tf) => {
            const trendText =
              tf.trend === 'BULLISH'
                ? 'Naik'
                : tf.trend === 'BEARISH'
                  ? 'Turun'
                  : 'Sideways';
            const trendCls =
              tf.trend === 'BULLISH'
                ? 'text-[var(--bull-color)]'
                : tf.trend === 'BEARISH'
                  ? 'text-[var(--bear-color)]'
                  : 'text-[var(--accent-primary)]';

            return (
              <div
                key={tf.interval}
                className="px-2.5 py-2 border-r border-b sm:border-b-0 border-[var(--border-subtle)] last:border-r-0 flex flex-col gap-0.5 min-w-0"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] text-[var(--text-secondary)] font-sans font-medium">
                    {tf.label}
                  </span>
                  <span className={`text-[11px] font-semibold font-sans ${trendCls}`}>
                    {trendText}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-1 text-[10px] text-[var(--text-muted)]">
                  <span>RSI {tf.rsi14 !== null ? tf.rsi14.toFixed(0) : '—'}</span>
                  {typeof tf.volumeRatio === 'number' && (
                    <span>V {tf.volumeRatio.toFixed(1)}x</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Body */}
      <div className="p-3.5 sm:p-4 space-y-4">
        {error && (
          <div className="p-3 rounded-xl border border-[var(--bear-color)]/35 bg-[var(--bear-bg)] text-xs text-[var(--bear-color)] flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={onRunManualAnalysis}
              className="text-xs font-semibold underline hover:opacity-80 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {analyzing && !strategy && (
          <div className="space-y-3 py-4">
            <div className="h-5 w-48 bg-[var(--bg-pill)] rounded animate-pulse" />
            <div className="h-16 w-full bg-[var(--bg-pill)] rounded-xl animate-pulse" />
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div key={idx} className="h-14 bg-[var(--bg-pill)] rounded-xl animate-pulse" />
              ))}
            </div>
          </div>
        )}

        {!analyzing && !strategy && !error && (
          <div className="py-8 text-center space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
              Menunggu data WebSocket stabil untuk menghasilkan sinyal strategi AI.
            </p>
            <button
              type="button"
              onClick={onRunManualAnalysis}
              className="btn-ai-cta px-4 py-2 text-xs rounded-xl transition-all cursor-pointer"
            >
              Jalankan Analisis AI
            </button>
          </div>
        )}

        {strategy && (
          <>
            {/* Primary Decision Banner */}
            <div className="flex flex-wrap items-start justify-between gap-3.5 pb-4 border-b border-[var(--border-subtle)]">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)]">{strategy.symbol}</span>
                  <span aria-hidden="true">·</span>
                  <span>{trendLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{TRIGGER_LABELS[strategy.triggerReason]}</span>
                  {strategy.generatedAt && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono-num">
                        {formatTimeInZone(strategy.generatedAt, timezone, true)} ({getTimezoneDisplayLabel(timezone)})
                      </span>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className={`inline-flex items-center gap-1.5 text-lg sm:text-xl font-bold tracking-tight ${actionColor}`}>
                    {strategy.action === 'LONG' && <ArrowUpRight className="w-5 h-5" />}
                    {strategy.action === 'SHORT' && <ArrowDownRight className="w-5 h-5" />}
                    {strategy.action === 'WAIT' && <Minus className="w-5 h-5" />}
                    <span>Rekomendasi: {strategy.action}</span>
                  </span>
                  <span className="text-xs font-mono-num text-[var(--text-secondary)]">
                    Keyakinan {strategy.confidence}%
                    {typeof strategy.confluenceScore === 'number'
                      ? ` · Konfluensi ${strategy.confluenceScore}%`
                      : ''}{' '}
                    · R:R 1:{strategy.riskRewardRatio.toFixed(2)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <p className="text-xs font-medium text-[var(--text-primary)]">{strategy.setupName}</p>
                  {strategy.patternName && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-sky-500/12 text-sky-400 border border-sky-500/30">
                      <Layers className="w-3 h-3" />
                      <span>Pola: {strategy.patternName}</span>
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => onCreateAlertsFromStrategy(strategy)}
                  className="theme-pill flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 text-xs font-medium rounded-xl text-[var(--text-primary)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <BellPlus className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  <span>Pasang Alert TP/SL</span>
                </button>

                <button
                  type="button"
                  onClick={() => onApplyToRiskCalculator(strategy)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 text-xs font-semibold rounded-xl border border-amber-500/45 bg-amber-500/15 text-[var(--accent-primary)] hover:bg-amber-500/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Terapkan ke Risiko</span>
                </button>
              </div>
            </div>

            {/* AI Recommended Price Levels Grid */}
            {(() => {
              const cat = strategy.category || 'linear';
              const isSpot = cat === 'spot';
              const lev = isSpot
                ? 1
                : aiLeverageMode === 'MANUAL'
                  ? Math.min(maxLeverage, Math.max(1, aiManualLeverage))
                  : Math.min(maxLeverage, Math.max(1, strategy.recommendedLeverage || 10));
              const stake = Math.max(1, aiStakeUsdt);
              const side: 'LONG' | 'SHORT' = strategy.action === 'SHORT' ? 'SHORT' : 'LONG';
              const qty = strategy.entryPrice > 0 ? (stake * lev) / strategy.entryPrice : 0;
              const defRates = getBybitDefaultFeeRates(cat);
              const makerRate =
                feeSchedule && feeSchedule.category === cat
                  ? feeSchedule.makerFeeRate
                  : defRates.makerFeeRate;
              const takerRate =
                feeSchedule && feeSchedule.category === cat
                  ? feeSchedule.takerFeeRate
                  : defRates.takerFeeRate;
              const openFeeUsdt = strategy.entryPrice * qty * makerRate;

              const slOut = calcTargetOutcome({
                targetPrice: strategy.stopLoss,
                entryPrice: strategy.entryPrice,
                quantity: qty,
                marginUsdt: stake,
                side,
                openFeeUsdt,
                takerFeeRate: takerRate,
              });
              const tpCards = [
                { key: 'TP1', label: 'Take Profit 1', price: strategy.takeProfit1, span: '' },
                { key: 'TP2', label: 'Take Profit 2', price: strategy.takeProfit2, span: '' },
                { key: 'TP3', label: 'Take Profit 3', price: strategy.takeProfit3, span: 'col-span-2 sm:col-span-1' },
              ];

              return (
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5 font-mono-num">
                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-amber-500/25">
                    <div className="flex items-center justify-between gap-1 text-[11px] font-sans">
                      <span className="text-[var(--text-secondary)] font-medium">Entry AI</span>
                      <span className="text-[10px] text-amber-400 font-mono-num">
                        ${stake.toFixed(0)} · {lev}x
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[var(--accent-primary)] mt-0.5">
                      {formatPrice(strategy.entryPrice, tickSize)}
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] mt-0.5 truncate">
                      Zona {formatPrice(strategy.entryZoneLow, tickSize)} –{' '}
                      {formatPrice(strategy.entryZoneHigh, tickSize)}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-rose-500/[0.06] border border-rose-500/30">
                    <div className="flex items-center justify-between gap-1 text-[11px] font-sans">
                      <span className="text-[var(--bear-color)] font-semibold">Stop Loss (SL)</span>
                      <span className="text-[10px] text-[var(--text-muted)] font-mono-num">
                        {calcPctDiff(strategy.stopLoss, strategy.entryPrice)}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                      {formatPrice(strategy.stopLoss, tickSize)}
                    </div>
                    <div className="text-[11px] font-semibold text-[var(--bear-color)] mt-0.5">
                      {slOut.valid
                        ? `${formatSignedPct(slOut.roePct)} · ${formatSignedUsdt(slOut.netPnlUsdt)}`
                        : '—'}
                    </div>
                  </div>

                  {tpCards.map((tp) => {
                    const out = calcTargetOutcome({
                      targetPrice: tp.price,
                      entryPrice: strategy.entryPrice,
                      quantity: qty,
                      marginUsdt: stake,
                      side,
                      openFeeUsdt,
                      takerFeeRate: takerRate,
                    });
                    return (
                      <div
                        key={tp.key}
                        className={`p-3 rounded-xl bg-emerald-500/[0.05] border border-emerald-500/30 ${tp.span}`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[11px] font-sans">
                          <span className="text-[var(--bull-color)] font-semibold">{tp.label}</span>
                          <span className="text-[10px] text-[var(--text-muted)] font-mono-num">
                            {calcPctDiff(tp.price, strategy.entryPrice)}
                          </span>
                        </div>
                        <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
                          {formatPrice(tp.price, tickSize)}
                        </div>
                        <div className="text-[11px] font-semibold text-[var(--bull-color)] mt-0.5">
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

            {/* AI Pre-Entry Thinking & Deep Research Report */}
            {strategy.researchReport && (
              <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                    Proses Berpikir &amp; Riset AI Sebelum Entry
                  </h3>
                  <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                    Jangkar Entry:{' '}
                    <span className="text-[var(--accent-primary)] font-semibold">
                      {strategy.researchReport.entryAnchorLabel}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span
                      className={
                        strategy.researchReport.readinessVerdict === 'READY'
                          ? 'text-[var(--bull-color)] font-semibold'
                          : 'text-[var(--accent-primary)] font-semibold'
                      }
                    >
                      {strategy.researchReport.readinessVerdict === 'READY'
                        ? 'Terverifikasi Siap'
                        : 'Menunggu Konfirmasi'}
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      1. Chart Semua Waktu (1m–1D)
                    </div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      {strategy.researchReport.allTimeframesVerdict}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      2. Orderbook &amp; Dinding Likuiditas
                    </div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      {strategy.researchReport.orderbookVerdict}
                    </p>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">
                      3. Volume, OBV &amp; Taker Flow
                    </div>
                    <p className="text-[var(--text-secondary)] leading-relaxed">
                      {strategy.researchReport.volumeVerdict}
                    </p>
                  </div>
                </div>

                <div className="text-xs text-[var(--text-secondary)] pt-2 border-t border-[var(--border-subtle)]/70">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Alasan Presisi Harga Entry:
                  </span>{' '}
                  {strategy.researchReport.entryPrecisionReason}
                </div>

                {strategy.researchReport.thinkingSteps.length > 0 && (
                  <ol className="space-y-1 text-[11px] text-[var(--text-secondary)] pt-1">
                    {strategy.researchReport.thinkingSteps.map((step, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {step}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}

            {strategy.tvAiSignals && (
              <div className="p-3.5 rounded-2xl bg-[var(--bg-surface-2)]/70 border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">
                    Mesin ML &amp; Quant TradingView (Lorentzian · SuperTrend AI · Kernel · SMC)
                  </span>
                  <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
                    Regime: <strong className="text-[var(--text-primary)] font-sans">{strategy.tvAiSignals.regimeLabel}</strong> · ADX {strategy.tvAiSignals.adx14} · Skor ML{' '}
                    <strong
                      className={
                        strategy.tvAiSignals.compositeBias === 'BULLISH'
                          ? 'text-[var(--bull-color)]'
                          : strategy.tvAiSignals.compositeBias === 'BEARISH'
                            ? 'text-[var(--bear-color)]'
                            : 'text-[var(--accent-primary)]'
                      }
                    >
                      {strategy.tvAiSignals.compositeScore > 0 ? '+' : ''}
                      {strategy.tvAiSignals.compositeScore}
                    </strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px] font-mono-num">
                  <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">Lorentzian ML (kNN)</div>
                    <div
                      className={`font-semibold font-sans ${
                        strategy.tvAiSignals.lorentzian.bias === 'BULLISH'
                          ? 'text-[var(--bull-color)]'
                          : strategy.tvAiSignals.lorentzian.bias === 'BEARISH'
                            ? 'text-[var(--bear-color)]'
                            : 'text-[var(--accent-primary)]'
                      }`}
                    >
                      {strategy.tvAiSignals.lorentzian.bias} ({strategy.tvAiSignals.lorentzian.score > 0 ? '+' : ''}
                      {strategy.tvAiSignals.lorentzian.score}/{strategy.tvAiSignals.lorentzian.maxScore})
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)]">
                      Win-rate tetangga {strategy.tvAiSignals.lorentzian.neighborWinRatePct}%
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">SuperTrend AI (K-Means)</div>
                    <div
                      className={`font-semibold font-sans ${
                        strategy.tvAiSignals.superTrendAi.trend === 'BULLISH'
                          ? 'text-[var(--bull-color)]'
                          : 'text-[var(--bear-color)]'
                      }`}
                    >
                      {strategy.tvAiSignals.superTrendAi.trend} · ATR {strategy.tvAiSignals.superTrendAi.optimalFactor}x
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      Stop {formatPrice(strategy.tvAiSignals.superTrendAi.trailingStop, tickSize)} · {strategy.tvAiSignals.superTrendAi.clusterLabel}
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">Kernel Regression (RQ)</div>
                    <div
                      className={`font-semibold font-sans ${
                        strategy.tvAiSignals.kernel.slope === 'RISING'
                          ? 'text-[var(--bull-color)]'
                          : strategy.tvAiSignals.kernel.slope === 'FALLING'
                            ? 'text-[var(--bear-color)]'
                            : 'text-[var(--accent-primary)]'
                      }`}
                    >
                      {strategy.tvAiSignals.kernel.slope === 'RISING'
                        ? 'Kurva Naik'
                        : strategy.tvAiSignals.kernel.slope === 'FALLING'
                          ? 'Kurva Turun'
                          : 'Datar'}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      {formatPrice(strategy.tvAiSignals.kernel.value, tickSize)} ({strategy.tvAiSignals.kernel.distancePct >= 0 ? '+' : ''}
                      {strategy.tvAiSignals.kernel.distancePct}%)
                    </div>
                  </div>

                  <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="font-sans text-[10px] text-[var(--text-muted)]">Smart Money (SMC)</div>
                    <div className="font-semibold font-sans text-[var(--text-primary)] truncate">
                      {strategy.tvAiSignals.smc.structureEvent.replace('_', ' ')}
                    </div>
                    <div className="text-[10px] text-[var(--text-secondary)] truncate">
                      {strategy.tvAiSignals.smc.bullishOrderBlock
                        ? `Bull OB ${formatPrice(strategy.tvAiSignals.smc.bullishOrderBlock.high, tickSize)}`
                        : strategy.tvAiSignals.smc.bearishOrderBlock
                          ? `Bear OB ${formatPrice(strategy.tvAiSignals.smc.bearishOrderBlock.low, tickSize)}`
                          : strategy.tvAiSignals.smc.activeBullishFvg
                            ? `Bull FVG ${formatPrice(strategy.tvAiSignals.smc.activeBullishFvg.mid, tickSize)}`
                            : strategy.tvAiSignals.smc.activeBearishFvg
                              ? `Bear FVG ${formatPrice(strategy.tvAiSignals.smc.activeBearishFvg.mid, tickSize)}`
                              : 'Belum ada OB/FVG aktif'}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Thesis & Risk Guidance */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-[var(--border-subtle)]">
              <div className="space-y-2.5">
                <p className="text-xs leading-relaxed text-[var(--text-primary)]">{strategy.summary}</p>
                <div className="text-xs text-[var(--text-secondary)] space-y-1">
                  <div>
                    <span className="text-[var(--text-primary)] font-semibold">Struktur Pasar:</span>{' '}
                    {strategy.marketStructure}
                  </div>
                  {strategy.volumeTrendSummary && (
                    <div>
                      <span className="text-[var(--text-primary)] font-semibold">Trend Volume:</span>{' '}
                      {strategy.volumeTrendSummary}
                    </div>
                  )}
                  <div>
                    <span className="text-[var(--text-primary)] font-semibold">Aturan Trailing Stop:</span>{' '}
                    {strategy.trailingStopRule}
                  </div>
                  <div>
                    <span className="text-[var(--text-primary)] font-semibold">Invalidasi Setup:</span>{' '}
                    {strategy.invalidationCondition}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <div className="font-semibold text-[var(--text-primary)] mb-1">Faktor Konfirmasi Live</div>
                  <ul className="space-y-1 text-[var(--text-secondary)] list-disc pl-4">
                    {strategy.keyFactors.map((factor, idx) => (
                      <li key={idx}>{factor}</li>
                    ))}
                  </ul>
                </div>

                {strategy.riskWarnings.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border-subtle)]">
                    <div className="font-semibold text-[var(--accent-primary)] mb-1">Catatan Risiko & Guardrail</div>
                    <ul className="space-y-1 text-[var(--text-secondary)] list-disc pl-4">
                      {strategy.riskWarnings.map((warn, idx) => (
                        <li key={idx}>{warn}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="pt-1 text-[11px] font-mono-num text-[var(--text-muted)]">
                  Saran Manajemen Modal: Risiko {strategy.recommendedRiskPercent}% · Leverage{' '}
                  {strategy.recommendedLeverage}x · Harga saat analisis{' '}
                  {formatPrice(currentPrice, tickSize)}
                </div>
              </div>
            </div>

            {/* Global Macro & Crypto News Intelligence */}
            {(strategy.newsSummary || (strategy.newsHeadlines && strategy.newsHeadlines.length > 0)) && (
              <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                    <Globe className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>Intelijen Berita Media Global & Bybit Official</span>
                  </div>
                  {strategy.newsSentiment && (
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                        strategy.newsSentiment === 'BULLISH'
                          ? 'bg-[var(--bull-bg)] text-[var(--bull-color)]'
                          : strategy.newsSentiment === 'BEARISH'
                            ? 'bg-[var(--bear-bg)] text-[var(--bear-color)]'
                            : 'bg-[var(--bg-pill)] text-[var(--text-secondary)]'
                      }`}
                    >
                      Sentimen Berita: {strategy.newsSentiment}
                    </span>
                  )}
                </div>

                {strategy.newsSummary && (
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] whitespace-pre-line">
                    {strategy.newsSummary}
                  </p>
                )}

                {strategy.newsHeadlines && strategy.newsHeadlines.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-0.5">
                    {strategy.newsHeadlines.map((item, idx) => {
                      const isBybit =
                        item.category === 'BYBIT_OFFICIAL' || item.source === 'Bybit Official';
                      return (
                        <a
                          key={`${item.url || item.title}-${idx}`}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`theme-pill inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] transition-colors max-w-full ${
                            isBybit
                              ? 'border-amber-500/40 bg-amber-500/10 text-[var(--text-primary)] hover:border-amber-400'
                              : 'text-[var(--text-primary)] hover:border-sky-500/40'
                          }`}
                          title={item.title}
                        >
                          {isBybit && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-semibold text-[10px] shrink-0">
                              Bybit
                            </span>
                          )}
                          <span className="truncate max-w-[210px] sm:max-w-[270px]">
                            {item.title.replace(/^\[Bybit\]\s*/i, '')}
                          </span>
                          {item.source && !isBybit && (
                            <span className="text-[var(--text-muted)] shrink-0">({item.source})</span>
                          )}
                          <ExternalLink
                            className={`w-3 h-3 shrink-0 ${isBybit ? 'text-amber-400' : 'text-sky-400'}`}
                          />
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
};
