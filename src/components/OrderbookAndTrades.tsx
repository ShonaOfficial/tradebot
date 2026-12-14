import React, { useState } from 'react';
import type { AIStrategyRecommendation, OrderbookState, PublicTrade } from '../types/trading';
import { formatPrice } from '../utils/indicators';
import { formatTimeInZone } from '../utils/timezone';

interface OrderbookAndTradesProps {
  orderbook: OrderbookState;
  trades: PublicTrade[];
  takerFlow: { buyPct: number; sellPct: number; buyVolUsdt: number; sellVolUsdt: number };
  lastPrice: number;
  tickSize?: number;
  timezone: string;
  onSelectPrice?: (price: number) => void;
  strategy?: AIStrategyRecommendation | null;
  onJumpToAi?: () => void;
}

export const OrderbookAndTrades: React.FC<OrderbookAndTradesProps> = ({
  orderbook,
  trades,
  takerFlow,
  lastPrice,
  tickSize,
  timezone,
  onSelectPrice,
  strategy,
  onJumpToAi,
}) => {
  const [tab, setTab] = useState<'orderbook' | 'trades'>('orderbook');

  const topAsks = orderbook.asks.slice(0, 10).reverse();
  const topBids = orderbook.bids.slice(0, 10);
  const maxAskTotal = topAsks[0]?.total || 1;
  const maxBidTotal = topBids[topBids.length - 1]?.total || 1;

  const bidRatio = Math.min(100, Math.max(0, 50 + orderbook.imbalancePct / 2));

  const aiLabel = strategy
    ? `${strategy.action} ${strategy.confidence}%`
    : 'Menunggu';
  const aiLabelCls =
    strategy?.action === 'LONG'
      ? 'text-[var(--bull-color)]'
      : strategy?.action === 'SHORT'
        ? 'text-[var(--bear-color)]'
        : 'text-[var(--accent-primary)]';

  return (
    <aside className="theme-card rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between h-full gap-3">
      <div className="flex flex-col flex-1 min-h-0">
        {/* Segmented Header */}
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-1 p-1 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => setTab('orderbook')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'orderbook'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-sm font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Orderbook
            </button>
            <button
              type="button"
              onClick={() => setTab('trades')}
              className={`px-3 py-1 text-xs font-medium rounded-lg transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                tab === 'trades'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] shadow-sm font-semibold'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Trade Live
            </button>
          </div>

          <span className="text-[11px] font-mono-num text-[var(--text-muted)] whitespace-nowrap">
            Spread {orderbook.spreadPct.toFixed(3)}%
          </span>
        </div>

        {/* Orderbook Imbalance & Taker Flow Strip */}
        <div className="py-2.5 border-b border-[var(--border-subtle)] space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono-num">
            <span className="text-[var(--bull-color)] font-semibold">Bid {bidRatio.toFixed(0)}%</span>
            <span className="text-[var(--text-muted)] font-sans">Kedalaman Orderbook</span>
            <span className="text-[var(--bear-color)] font-semibold">Ask {(100 - bidRatio).toFixed(0)}%</span>
          </div>
          <div className="w-full h-1.5 bg-[var(--bear-bg)] rounded-full overflow-hidden flex">
            <div
              className="h-full bg-[var(--bull-color)] transition-all duration-200 rounded-full"
              style={{ width: `${bidRatio}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono-num pt-0.5">
            <span className="text-[var(--bull-color)]">Taker Buy {takerFlow.buyPct.toFixed(0)}%</span>
            <span className="text-[var(--bear-color)]">Sell {takerFlow.sellPct.toFixed(0)}%</span>
          </div>
        </div>

        {tab === 'orderbook' ? (
          <div className="flex-1 min-h-0 flex flex-col justify-between text-xs font-mono-num pt-1 overflow-y-auto">
            {/* Column Headers */}
            <div className="grid grid-cols-3 px-1.5 py-1.5 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] font-sans shrink-0">
              <span>Harga</span>
              <span className="text-right">Ukuran</span>
              <span className="text-right">Total</span>
            </div>

            {/* Asks */}
            <div className="py-1 space-y-0.5">
              {topAsks.length === 0 ? (
                <div className="px-2 py-6 text-center text-[var(--text-muted)] font-sans">
                  Menunggu stream orderbook...
                </div>
              ) : (
                topAsks.map((lvl) => {
                  const depthWidth = Math.min(100, (lvl.total / maxAskTotal) * 100);
                  return (
                    <button
                      key={`ask-${lvl.price}`}
                      type="button"
                      onClick={() => onSelectPrice?.(lvl.price)}
                      className="relative w-full grid grid-cols-3 px-2 py-1 rounded-md overflow-hidden hover:bg-[var(--bg-pill-hover)] text-left cursor-pointer transition-colors"
                    >
                      <span
                        className="absolute inset-y-0 right-0 bg-[var(--bear-bg)] pointer-events-none"
                        style={{ width: `${depthWidth}%` }}
                      />
                      <span className="relative text-[var(--bear-color)] font-medium">
                        {formatPrice(lvl.price, tickSize)}
                      </span>
                      <span className="relative text-right text-[var(--text-primary)]">
                        {lvl.size.toFixed(3)}
                      </span>
                      <span className="relative text-right text-[var(--text-muted)]">
                        {lvl.total.toFixed(2)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            {/* Mid / Last Price Divider */}
            <div className="flex items-center justify-between px-3 py-2 my-1 bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] rounded-xl shrink-0">
              <span className="text-sm sm:text-[15px] font-bold text-[var(--text-primary)]">
                {formatPrice(lastPrice, tickSize)}
              </span>
              <span className="text-[11px] text-[var(--text-muted)] font-sans">Last Market Price</span>
            </div>

            {/* Bids */}
            <div className="py-1 space-y-0.5">
              {topBids.map((lvl) => {
                const depthWidth = Math.min(100, (lvl.total / maxBidTotal) * 100);
                return (
                  <button
                    key={`bid-${lvl.price}`}
                    type="button"
                    onClick={() => onSelectPrice?.(lvl.price)}
                    className="relative w-full grid grid-cols-3 px-2 py-1 rounded-md overflow-hidden hover:bg-[var(--bg-pill-hover)] text-left cursor-pointer transition-colors"
                  >
                    <span
                      className="absolute inset-y-0 right-0 bg-[var(--bull-bg)] pointer-events-none"
                      style={{ width: `${depthWidth}%` }}
                    />
                    <span className="relative text-[var(--bull-color)] font-medium">
                      {formatPrice(lvl.price, tickSize)}
                    </span>
                    <span className="relative text-right text-[var(--text-primary)]">
                      {lvl.size.toFixed(3)}
                    </span>
                    <span className="relative text-right text-[var(--text-muted)]">
                      {lvl.total.toFixed(2)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col text-xs font-mono-num pt-1">
            <div className="grid grid-cols-3 px-2 py-1.5 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] font-sans shrink-0">
              <span>Harga</span>
              <span className="text-right">Jumlah</span>
              <span className="text-right">Waktu</span>
            </div>
            {trades.length === 0 ? (
              <div className="flex-1 flex items-center justify-center px-2 py-8 text-center text-[var(--text-muted)] font-sans">
                Menunggu stream eksekusi publik...
              </div>
            ) : (
              <div className="flex-1 min-h-0 max-h-[460px] sm:max-h-[520px] xl:max-h-none overflow-y-auto py-1 space-y-0.5">
                {trades.map((tr) => {
                  const timeStr = formatTimeInZone(tr.time, timezone, true);
                  return (
                    <button
                      key={tr.id}
                      type="button"
                      onClick={() => onSelectPrice?.(tr.price)}
                      className="w-full grid grid-cols-3 px-2 py-1 rounded-md hover:bg-[var(--bg-pill-hover)] text-left cursor-pointer transition-colors"
                    >
                      <span className={tr.side === 'Buy' ? 'text-[var(--bull-color)] font-medium' : 'text-[var(--bear-color)] font-medium'}>
                        {formatPrice(tr.price, tickSize)}
                      </span>
                      <span className="text-right text-[var(--text-primary)]">{tr.size.toFixed(4)}</span>
                      <span className="text-right text-[var(--text-muted)]">{timeStr}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom AI Quick Status Row */}
      <div className="pt-2.5 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] gap-2">
        <span className="text-[var(--text-secondary)] truncate">
          Sinyal AI:{' '}
          <strong className={aiLabelCls}>{aiLabel}</strong>
        </span>
        {onJumpToAi && (
          <button
            type="button"
            onClick={onJumpToAi}
            className="text-[var(--accent-primary)] font-semibold hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Detail Target &rarr;
          </button>
        )}
      </div>
    </aside>
  );
};
