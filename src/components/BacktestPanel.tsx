import React, { useEffect, useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type {
  BacktestResult,
  BacktestStrategyId,
  BybitCategory,
  BybitInterval,
  Candle,
} from '../types/trading';
import { runHistoricalBacktest } from '../utils/backtest';
import { fetchBybitKline } from '../utils/bybitPublicApi';
import { formatPrice } from '../utils/indicators';

interface BacktestPanelProps {
  symbol: string;
  category: BybitCategory;
  interval: BybitInterval;
  liveCandles: Candle[];
  tickSize?: number;
}

const STRATEGIES: { id: BacktestStrategyId; label: string; desc: string }[] = [
  {
    id: 'EMA_CROSS_RSI',
    label: 'EMA 20/50 Crossover + RSI',
    desc: 'Mengikuti perpotongan tren EMA 20 & EMA 50 dengan filter momentum RSI.',
  },
  {
    id: 'TREND_PULLBACK',
    label: 'Trend Pullback EMA 20',
    desc: 'Entry saat harga koreksi menyentuh EMA 20 searah tren utama EMA 50.',
  },
  {
    id: 'BB_MEAN_REVERSION',
    label: 'Bollinger Mean Reversion',
    desc: 'Pantulan saat harga kembali masuk dari batas luar Bollinger Bands + RSI ekstrem.',
  },
];

export const BacktestPanel: React.FC<BacktestPanelProps> = ({
  symbol,
  category,
  interval,
  liveCandles,
  tickSize,
}) => {
  const [strategyId, setStrategyId] = useState<BacktestStrategyId>('TREND_PULLBACK');
  const [slAtrMult, setSlAtrMult] = useState<number>(1.5);
  const [tpAtrMult, setTpAtrMult] = useState<number>(3.0);
  const [riskPercent, setRiskPercent] = useState<number>(1.5);
  const [initialEquity, setInitialEquity] = useState<number>(1000);
  const [historyCandles, setHistoryCandles] = useState<Candle[]>([]);
  const [loadingHistory, setLoadingHistory] = useState<boolean>(false);

  // Fetch up to 500 historical candles from Bybit for deeper backtest sample
  const fetchDeepHistory = async () => {
    setLoadingHistory(true);
    try {
      const data = await fetchBybitKline(category, symbol, interval, 500);
      if (data.ok && Array.isArray(data.candles)) {
        setHistoryCandles(data.candles);
      }
    } catch {
      // Fallback to liveCandles if fetch fails
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    setHistoryCandles([]);
  }, [symbol, category, interval]);

  const dataset = historyCandles.length >= 60 ? historyCandles : liveCandles;

  const result: BacktestResult = useMemo(() => {
    return runHistoricalBacktest(dataset, strategyId, {
      initialEquity,
      riskPercent,
      slAtrMult,
      tpAtrMult,
    });
  }, [dataset, strategyId, initialEquity, riskPercent, slAtrMult, tpAtrMult]);

  // Build SVG Equity Curve coordinates
  const svgPath = useMemo(() => {
    const pts = result.equityCurve;
    if (pts.length < 2) return '';
    const w = 560;
    const h = 110;
    const minEq = Math.min(...pts.map((p) => p.equity));
    const maxEq = Math.max(...pts.map((p) => p.equity));
    const range = maxEq - minEq || 1;

    return pts
      .map((p, idx) => {
        const x = (idx / (pts.length - 1)) * w;
        const y = h - 8 - ((p.equity - minEq) / range) * (h - 16);
        return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [result.equityCurve]);

  const positiveReturn = result.netReturnPct >= 0;

  return (
    <section className="theme-card rounded-2xl overflow-hidden flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Backtest Cepat Strategi ({symbol} · {result.candlesTested} Candle)
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Simulasi historis lengkap dengan biaya taker 0.055% dan position sizing berbasis risiko
          </p>
        </div>

        <button
          type="button"
          onClick={fetchDeepHistory}
          disabled={loadingHistory}
          className="theme-pill inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 w-full sm:w-auto text-xs font-semibold rounded-xl text-[var(--accent-primary)] disabled:opacity-50 cursor-pointer shrink-0 transition-colors"
        >
          <Play className="w-3 h-3" />
          <span>{loadingHistory ? 'Memuat 500 Candle...' : 'Uji 500 Candle Historis'}</span>
        </button>
      </div>

      <div className="p-4 space-y-4">
        {/* Controls */}
        <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
          <div className="col-span-2 sm:col-span-5">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Model Strategi</label>
            <select
              value={strategyId}
              onChange={(e) => setStrategyId(e.target.value as BacktestStrategyId)}
              className="w-full px-2.5 py-2.5 sm:py-2 text-xs bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            >
              {STRATEGIES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-1 sm:col-span-2">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Modal ($)</label>
            <input
              type="number"
              min={50}
              step={100}
              value={initialEquity}
              onChange={(e) => setInitialEquity(Math.max(50, Number(e.target.value) || 1000))}
              className="w-full px-2.5 py-2.5 sm:py-2 text-xs font-mono-num bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div className="col-span-1 sm:col-span-1">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">Risk %</label>
            <input
              type="number"
              min={0.25}
              max={10}
              step={0.25}
              value={riskPercent}
              onChange={(e) => setRiskPercent(Math.max(0.25, Number(e.target.value) || 1))}
              className="w-full px-2 py-2.5 sm:py-2 text-xs font-mono-num bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div className="col-span-1 sm:col-span-2">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">SL (× ATR)</label>
            <input
              type="number"
              min={0.5}
              max={5}
              step={0.25}
              value={slAtrMult}
              onChange={(e) => setSlAtrMult(Math.max(0.5, Number(e.target.value) || 1.5))}
              className="w-full px-2.5 py-2.5 sm:py-2 text-xs font-mono-num bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>

          <div className="col-span-1 sm:col-span-2">
            <label className="block text-[11px] text-[var(--text-secondary)] mb-1">TP (× ATR)</label>
            <input
              type="number"
              min={1}
              max={8}
              step={0.25}
              value={tpAtrMult}
              onChange={(e) => setTpAtrMult(Math.max(1, Number(e.target.value) || 3))}
              className="w-full px-2.5 py-2.5 sm:py-2 text-xs font-mono-num bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            />
          </div>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 font-mono-num">
          <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-secondary)] font-sans">Net Return</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                positiveReturn ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
              }`}
            >
              {positiveReturn ? '+' : ''}
              {result.netReturnPct.toFixed(2)}%
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">${result.finalEquityUsdt.toFixed(2)}</div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-secondary)] font-sans">Winrate</div>
            <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
              {result.winRatePct.toFixed(1)}%
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {result.wins}W / {result.losses}L ({result.totalTrades} trade)
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-secondary)] font-sans">Profit Factor</div>
            <div
              className={`text-sm font-bold mt-0.5 ${
                result.profitFactor >= 1.3
                  ? 'text-[var(--bull-color)]'
                  : result.profitFactor >= 1
                    ? 'text-[var(--accent-primary)]'
                    : 'text-[var(--bear-color)]'
              }`}
            >
              {result.profitFactor.toFixed(2)}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Target &ge; 1.30</div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="text-[11px] text-[var(--text-secondary)] font-sans">Max Drawdown</div>
            <div className="text-sm font-bold text-[var(--bear-color)] mt-0.5">
              -{result.maxDrawdownPct.toFixed(2)}%
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Penurunan puncak</div>
          </div>

          <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] col-span-2 sm:col-span-1">
            <div className="text-[11px] text-[var(--text-secondary)] font-sans">Rasio R:R Uji</div>
            <div className="text-sm font-bold text-[var(--text-primary)] mt-0.5">
              1 : {(tpAtrMult / slAtrMult).toFixed(2)}
            </div>
            <div className="text-[11px] text-[var(--text-muted)]">Fee 0.055%/sisi</div>
          </div>
        </div>

        {/* Equity Curve SVG */}
        <div className="p-3.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-[11px] text-[var(--text-secondary)] mb-2">
            <span className="font-semibold text-[var(--text-primary)]">Kurva Ekuitas Simulasi</span>
            <span className="text-[var(--text-secondary)] leading-snug">
              {STRATEGIES.find((s) => s.id === strategyId)?.desc}
            </span>
          </div>
          {svgPath ? (
            <svg viewBox="0 0 560 110" className="w-full h-24 sm:h-28 overflow-visible">
              <path
                d={svgPath}
                fill="none"
                stroke={positiveReturn ? 'var(--bull-color)' : 'var(--bear-color)'}
                strokeWidth="2.2"
                strokeLinejoin="round"
              />
            </svg>
          ) : (
            <div className="h-24 flex items-center justify-center text-xs text-[var(--text-muted)]">
              Menunggu minimal 60 candle untuk kurva ekuitas...
            </div>
          )}
        </div>

        {/* Recent Backtest Trades */}
        {result.trades.length > 0 && (
          <div className="max-h-48 overflow-auto border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-surface-elevated)]">
            <table className="w-full text-[11px] font-mono-num text-left">
              <thead className="bg-[var(--bg-surface)] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] sticky top-0 font-sans">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Arah</th>
                  <th className="px-3 py-2 font-semibold text-right">Entry</th>
                  <th className="px-3 py-2 font-semibold text-right">Exit</th>
                  <th className="px-3 py-2 font-semibold text-right">Alasan</th>
                  <th className="px-3 py-2 font-semibold text-right">PnL ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {result.trades.slice(0, 15).map((tr) => (
                  <tr key={tr.id} className="hover:bg-[var(--bg-pill-hover)] transition-colors">
                    <td className="px-3 py-2 text-[var(--text-muted)]">{tr.id}</td>
                    <td
                      className={`px-3 py-2 font-semibold ${
                        tr.side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                      }`}
                    >
                      {tr.side}
                    </td>
                    <td className="px-3 py-2 text-right text-[var(--text-primary)] whitespace-nowrap">
                      {formatPrice(tr.entryPrice, tickSize)}
                    </td>
                    <td className="px-3 py-2 text-right text-[var(--text-primary)] whitespace-nowrap">
                      {formatPrice(tr.exitPrice, tickSize)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-medium ${
                        tr.exitReason === 'TP'
                          ? 'text-[var(--bull-color)]'
                          : tr.exitReason === 'SL'
                            ? 'text-[var(--bear-color)]'
                            : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {tr.exitReason}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold whitespace-nowrap ${
                        tr.pnlUsdt >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                      }`}
                    >
                      {tr.pnlUsdt >= 0
                        ? `+$${tr.pnlUsdt.toFixed(2)}`
                        : `-$${Math.abs(tr.pnlUsdt).toFixed(2)}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
