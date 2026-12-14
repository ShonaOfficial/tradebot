import React, { useState } from 'react';
import { Clock, Trash2, XCircle } from 'lucide-react';
import type { PaperPosition } from '../types/trading';
import { calcTargetOutcome, computePositionFeesAndPnl } from '../utils/bybitFees';
import { formatPrice } from '../utils/indicators';
import { formatDateTimeInZone } from '../utils/timezone';

interface PaperPositionsPanelProps {
  positions: PaperPosition[];
  livePrices: Record<string, number>;
  currentSymbol: string;
  currentPrice: number;
  timezone: string;
  onCancelPendingOrder?: (id: string) => void;
  onClosePosition: (id: string, closePrice: number) => void;
  onRemovePosition: (id: string) => void;
  onClearHistory: () => void;
}

type PositionFilterTab = 'ALL' | 'PENDING' | 'OPEN' | 'HISTORY';

function formatSignedUsdt(val: number): string {
  const safe = Math.abs(val) < 0.005 ? 0 : val;
  return safe >= 0 ? `+$${safe.toFixed(2)}` : `-$${Math.abs(safe).toFixed(2)}`;
}

function formatSignedPct(val: number, decimals = 1): string {
  const safe = Math.abs(val) < 0.05 ? 0 : val;
  return safe >= 0 ? `+${safe.toFixed(decimals)}%` : `${safe.toFixed(decimals)}%`;
}

export const PaperPositionsPanel: React.FC<PaperPositionsPanelProps> = ({
  positions,
  livePrices,
  currentSymbol,
  currentPrice,
  timezone,
  onCancelPendingOrder,
  onClosePosition,
  onRemovePosition,
  onClearHistory,
}) => {
  const [filterTab, setFilterTab] = useState<PositionFilterTab>('ALL');

  const enrichedPositions = positions.map((pos) => {
    const posCat = pos.category || 'linear';
    const liveMarket =
      pos.symbol === currentSymbol && currentPrice > 0
        ? livePrices[`${posCat}:${pos.symbol}`] || currentPrice
        : livePrices[`${posCat}:${pos.symbol}`] || livePrices[pos.symbol] || pos.entryPrice;

    const markPrice =
      pos.status === 'OPEN' || pos.status === 'PENDING'
        ? liveMarket
        : pos.closedPrice || pos.entryPrice;

    const fees = computePositionFeesAndPnl({
      status: pos.status,
      side: pos.side,
      category: posCat,
      entryPrice: pos.entryPrice,
      markOrExitPrice: markPrice,
      quantity: pos.quantity,
      marginUsdt: pos.marginUsed,
      executionRole: pos.executionRole || (pos.orderType === 'LIMIT' ? 'MAKER' : 'TAKER'),
      makerFeeRate: pos.makerFeeRate,
      takerFeeRate: pos.takerFeeRate,
      openFeeUsdt: pos.openFeeUsdt,
      closeFeeUsdt: pos.closeFeeUsdt,
      totalFeeUsdt: pos.totalFeeUsdt,
      grossPnlUsdt: pos.grossPnlUsdt,
      realizedPnl: pos.realizedPnl,
    });

    const pnl = fees.netPnlUsdt;
    const roe = fees.roePct;
    const totalFeeUsdt = fees.totalFeeUsdt;

    const distPct =
      pos.status === 'PENDING' && markPrice > 0
        ? ((pos.entryPrice - markPrice) / markPrice) * 100
        : 0;

    const slOutcome = calcTargetOutcome({
      targetPrice: pos.stopLoss,
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      marginUsdt: pos.marginUsed,
      side: pos.side,
      openFeeUsdt: fees.openFeeUsdt,
      takerFeeRate: fees.takerFeeRate,
    });
    const tp1Outcome = calcTargetOutcome({
      targetPrice: pos.takeProfit1,
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      marginUsdt: pos.marginUsed,
      side: pos.side,
      openFeeUsdt: fees.openFeeUsdt,
      takerFeeRate: fees.takerFeeRate,
    });
    const tp2Outcome = calcTargetOutcome({
      targetPrice: pos.takeProfit2,
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      marginUsdt: pos.marginUsed,
      side: pos.side,
      openFeeUsdt: fees.openFeeUsdt,
      takerFeeRate: fees.takerFeeRate,
    });
    const tp3Outcome = calcTargetOutcome({
      targetPrice: pos.takeProfit3,
      entryPrice: pos.entryPrice,
      quantity: pos.quantity,
      marginUsdt: pos.marginUsed,
      side: pos.side,
      openFeeUsdt: fees.openFeeUsdt,
      takerFeeRate: fees.takerFeeRate,
    });

    return {
      pos,
      posCat,
      markPrice,
      pnl,
      roe,
      totalFeeUsdt,
      distPct,
      slOutcome,
      tp1Outcome,
      tp2Outcome,
      tp3Outcome,
    };
  });

  const pendingItems = enrichedPositions.filter((item) => item.pos.status === 'PENDING');
  const openItems = enrichedPositions.filter((item) => item.pos.status === 'OPEN');
  const closedItems = enrichedPositions.filter(
    (item) => item.pos.status !== 'OPEN' && item.pos.status !== 'PENDING'
  );

  const visibleItems =
    filterTab === 'PENDING'
      ? pendingItems
      : filterTab === 'OPEN'
        ? openItems
        : filterTab === 'HISTORY'
          ? closedItems
          : enrichedPositions;

  const totalUnrealized = openItems.reduce((acc, item) => acc + item.pnl, 0);
  const totalRealized = closedItems.reduce((acc, item) => acc + item.pnl, 0);
  const totalFeesPaid = [...openItems, ...closedItems].reduce(
    (acc, item) => acc + item.totalFeeUsdt,
    0
  );
  const totalPnl = totalUnrealized + totalRealized;
  const totalMarginSettledOrActive = [...openItems, ...closedItems].reduce(
    (acc, item) => acc + (item.pos.marginUsed || 0),
    0
  );
  const totalRoePct =
    totalMarginSettledOrActive > 0 ? (totalPnl / totalMarginSettledOrActive) * 100 : 0;

  const executedClosed = closedItems.filter((item) => item.pos.status !== 'CANCELED');
  const wins = executedClosed.filter((item) => item.pnl > 0).length;
  const winRate = executedClosed.length > 0 ? (wins / executedClosed.length) * 100 : 0;
  const grossWin = executedClosed
    .filter((item) => item.pnl > 0)
    .reduce((a, item) => a + item.pnl, 0);
  const grossLoss = Math.abs(
    executedClosed
      .filter((item) => item.pnl < 0)
      .reduce((a, item) => a + item.pnl, 0)
  );
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99 : 0;

  return (
    <section className="theme-card rounded-2xl overflow-hidden">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-subtle)]">
        <div>
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Pesanan Terbuka, Posisi Aktif & Jurnal PnL
          </h2>
          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
            Order Limit otomatis tereksekusi saat harga live Bybit menyentuh target Entry, SL, TP1, atau Likuidasi
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono-num">
          <span className="text-[var(--text-secondary)]">
            Pending: <strong className="text-sky-400">{pendingItems.length}</strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Aktif: <strong className="text-[var(--text-primary)]">{openItems.length}</strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Winrate: <strong className="text-[var(--text-primary)]">{winRate.toFixed(0)}%</strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            PF: <strong className="text-[var(--text-primary)]">{profitFactor.toFixed(2)}</strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Unrealized:{' '}
            <strong className={totalUnrealized >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
              {formatSignedUsdt(totalUnrealized)}
            </strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Realized:{' '}
            <strong className={totalRealized >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
              {formatSignedUsdt(totalRealized)}
            </strong>
          </span>
          <span className="text-[var(--text-secondary)]">
            Fee Bybit: <strong className="text-amber-400">-${totalFeesPaid.toFixed(3)}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
            Total PnL Bersih:{' '}
            <strong className={totalPnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}>
              {formatSignedUsdt(totalPnl)}
            </strong>
          </span>
          {closedItems.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              className="text-xs text-[var(--text-secondary)] hover:text-[var(--bear-color)] transition-colors cursor-pointer"
            >
              Bersihkan Riwayat
            </button>
          )}
        </div>
      </div>

      {/* Filter Tabs (Bybit style: Semua | Pesanan Limit | Posisi Aktif | Riwayat) */}
      {positions.length > 0 && (
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] overflow-x-auto no-scrollbar text-xs">
          {(
            [
              { id: 'ALL', label: `Semua (${enrichedPositions.length})` },
              { id: 'PENDING', label: `Pesanan Limit (${pendingItems.length})` },
              { id: 'OPEN', label: `Posisi Aktif (${openItems.length})` },
              { id: 'HISTORY', label: `Riwayat (${closedItems.length})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterTab(t.id)}
              className={`px-3 py-1 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filterTab === t.id
                  ? 'bg-amber-500/20 text-[var(--accent-primary)] font-semibold border border-amber-500/40'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}

      {visibleItems.length === 0 ? (
        <div className="p-8 text-center text-xs text-[var(--text-secondary)]">
          {positions.length === 0 ? (
            <>
              Belum ada order atau simulasi posisi tercatat. Pasang Limit atau buka order Market dari panel{' '}
              <span className="text-[var(--text-primary)] font-semibold">Perdagangan Futures / Spot</span>.
            </>
          ) : (
            'Tidak ada data pada tab filter ini.'
          )}
        </div>
      ) : (
        <>
          {/* Mobile Cards (< md) */}
          <div className="md:hidden divide-y divide-[var(--border-subtle)]">
            {visibleItems.map(
              ({
                pos,
                posCat,
                markPrice,
                pnl,
                roe,
                totalFeeUsdt,
                distPct,
                slOutcome,
                tp1Outcome,
                tp2Outcome,
                tp3Outcome,
              }) => (
              <div key={`mob-${pos.id}`} className="p-3.5 space-y-2.5 text-xs font-mono-num">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-sm text-[var(--text-primary)]">{pos.symbol}</span>
                      <span
                        className={`font-semibold ${
                          pos.side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                        }`}
                      >
                        {posCat === 'spot'
                          ? `${pos.side === 'LONG' ? 'BELI' : 'JUAL'} 1x`
                          : `${pos.side} ${pos.leverage}x`}
                      </span>
                      {pos.orderType && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] bg-[var(--bg-pill)] text-[var(--text-secondary)] font-sans">
                          {pos.orderType}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-sans text-[var(--text-secondary)] mt-0.5">
                      {posCat === 'linear' ? 'Futures' : posCat === 'spot' ? 'Spot' : posCat} · Jlh {pos.quantity.toFixed(4)} · Biaya ${pos.marginUsed.toFixed(2)}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {pos.status === 'PENDING' ? (
                      <>
                        <div className="text-xs font-semibold text-sky-400 font-sans inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          <span>Menunggu</span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {distPct >= 0 ? `+${distPct.toFixed(2)}%` : `${distPct.toFixed(2)}%`} · Fee -${totalFeeUsdt.toFixed(3)}
                        </div>
                      </>
                    ) : (
                      <>
                        <div
                          className={`text-sm font-semibold ${
                            pnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {formatSignedUsdt(pnl)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {roe >= 0 ? `+${roe.toFixed(1)}%` : `${roe.toFixed(1)}%`} ROE · Fee -${totalFeeUsdt.toFixed(3)}
                        </div>
                      </>
                    )}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[11px] flex items-center justify-between gap-2">
                    <span className="text-[var(--text-muted)] font-sans">
                      {pos.status === 'PENDING' ? 'Target Limit → Live' : 'Entry → Market'}
                    </span>
                    <span className="text-[var(--text-primary)]">
                      {formatPrice(pos.entryPrice)} → {formatPrice(markPrice)}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="p-2 rounded-xl border border-rose-500/25 bg-rose-500/[0.06]">
                      <div className="flex items-center justify-between font-sans text-[10px]">
                        <span className="text-rose-400 font-semibold">Stop Loss</span>
                        <span className="font-mono-num text-rose-400/90">
                          {slOutcome.valid ? formatSignedPct(slOutcome.priceMovePct, 2) : '—'}
                        </span>
                      </div>
                      <div className="font-bold text-[var(--bear-color)] mt-0.5 truncate">
                        {pos.stopLoss > 0 ? formatPrice(pos.stopLoss) : '—'}
                      </div>
                      <div className="text-[10px] text-rose-300 mt-0.5 truncate">
                        {slOutcome.valid
                          ? `${formatSignedPct(slOutcome.roePct, 1)} · ${formatSignedUsdt(slOutcome.netPnlUsdt)}`
                          : 'Belum diatur'}
                      </div>
                    </div>

                    {[
                      { label: 'TP 1', price: pos.takeProfit1, out: tp1Outcome },
                      { label: 'TP 2', price: pos.takeProfit2, out: tp2Outcome },
                      { label: 'TP 3', price: pos.takeProfit3, out: tp3Outcome },
                    ].map((tp) => (
                      <div
                        key={tp.label}
                        className="p-2 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05]"
                      >
                        <div className="flex items-center justify-between font-sans text-[10px]">
                          <span className="text-emerald-400 font-semibold">{tp.label}</span>
                          <span className="font-mono-num text-emerald-400/90">
                            {tp.out.valid ? formatSignedPct(tp.out.priceMovePct, 2) : '—'}
                          </span>
                        </div>
                        <div className="font-bold text-[var(--bull-color)] mt-0.5 truncate">
                          {tp.price > 0 ? formatPrice(tp.price) : '—'}
                        </div>
                        <div className="text-[10px] text-emerald-300 mt-0.5 truncate">
                          {tp.out.valid
                            ? `${formatSignedPct(tp.out.roePct, 1)} · ${formatSignedUsdt(tp.out.netPnlUsdt)}`
                            : 'Belum diatur'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <div className="text-[11px] font-sans">
                    {pos.status === 'PENDING' && <span className="text-sky-400 font-semibold">Menunggu Sentuh Harga</span>}
                    {pos.status === 'OPEN' && <span className="text-[var(--accent-primary)] font-semibold">Terbuka</span>}
                    {pos.status === 'TP_HIT' && <span className="text-[var(--bull-color)] font-semibold">TP Tercapai</span>}
                    {pos.status === 'SL_HIT' && <span className="text-[var(--bear-color)] font-semibold">Kena SL</span>}
                    {pos.status === 'LIQUIDATED' && <span className="text-[var(--bear-color)] font-semibold">Terlikuidasi</span>}
                    {pos.status === 'CLOSED' && <span className="text-[var(--text-secondary)] font-semibold">Ditutup Manual</span>}
                    {pos.status === 'CANCELED' && <span className="text-[var(--text-muted)] font-semibold">Dibatalkan</span>}
                    <span className="text-[var(--text-muted)] ml-1.5 font-mono-num">
                      · {formatDateTimeInZone(pos.closedAt || pos.filledAt || pos.openedAt, timezone)}
                    </span>
                  </div>

                  {pos.status === 'PENDING' ? (
                    <button
                      type="button"
                      onClick={() => onCancelPendingOrder?.(pos.id)}
                      className="theme-pill inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-sans font-medium rounded-xl text-sky-400 hover:text-[var(--bear-color)] cursor-pointer shrink-0"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Batalkan</span>
                    </button>
                  ) : pos.status === 'OPEN' ? (
                    <button
                      type="button"
                      onClick={() => onClosePosition(pos.id, markPrice)}
                      className="theme-pill inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-sans font-medium rounded-xl text-[var(--text-primary)] cursor-pointer shrink-0"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Tutup</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRemovePosition(pos.id)}
                      aria-label="Hapus riwayat posisi"
                      className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--bear-color)] hover:bg-[var(--bg-pill-hover)] cursor-pointer shrink-0 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}

            {/* Mobile Total Keseluruhan Footer */}
            <div className="p-3.5 bg-[var(--bg-surface-elevated)] flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-semibold text-[var(--text-primary)]">
                  Total Keseluruhan ({openItems.length + closedItems.length} tereksekusi)
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {pendingItems.length} pending · {openItems.length} aktif · {closedItems.length} selesai
                </div>
              </div>
              <div className="text-right font-mono-num shrink-0">
                <div className={`text-sm font-bold ${totalPnl >= 0 ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'}`}>
                  {formatSignedUsdt(totalPnl)}
                </div>
                <div className="text-[10px] text-[var(--text-muted)]">
                  {totalRoePct >= 0 ? `+${totalRoePct.toFixed(1)}%` : `${totalRoePct.toFixed(1)}%`} Total ROE
                </div>
              </div>
            </div>
          </div>

          {/* Desktop Table (md+) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs font-mono-num text-left">
              <thead className="bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] border-b border-[var(--border-subtle)] font-sans">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Pair & Arah</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Ukuran</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Entry / Limit</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Market / Tutup</th>
                  <th className="px-4 py-2.5 font-semibold text-left">Target SL & TP1–TP3 (-% / -$ · +% / +$)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">PnL (USDT)</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Status</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {visibleItems.map(
                  ({
                    pos,
                    posCat,
                    markPrice,
                    pnl,
                    roe,
                    totalFeeUsdt,
                    distPct,
                    slOutcome,
                    tp1Outcome,
                    tp2Outcome,
                    tp3Outcome,
                  }) => (
                  <tr key={pos.id} className="hover:bg-[var(--bg-pill-hover)] transition-colors">
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-semibold text-[var(--text-primary)]">{pos.symbol}</span>
                      <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                      <span className="text-[var(--text-secondary)] capitalize font-sans">
                        {posCat === 'linear' ? 'Futures' : posCat === 'spot' ? 'Spot' : posCat}
                      </span>
                      <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                      <span className={pos.side === 'LONG' ? 'text-[var(--bull-color)] font-semibold' : 'text-[var(--bear-color)] font-semibold'}>
                        {posCat === 'spot'
                          ? `${pos.side === 'LONG' ? 'BELI' : 'JUAL'} 1x`
                          : `${pos.side} ${pos.leverage}x`}
                      </span>
                      <span className="mx-1.5 text-[var(--text-muted)]">·</span>
                      <span className="text-[var(--text-secondary)] font-sans">
                        {pos.orderType || pos.source}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-primary)]">
                      <div>{pos.quantity.toFixed(4)}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        ${(pos.entryPrice * pos.quantity).toFixed(2)} (Biaya ${pos.marginUsed.toFixed(2)})
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-primary)]">
                      {formatPrice(pos.entryPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[var(--text-primary)] font-medium">
                      {formatPrice(markPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-left">
                      <div className="grid grid-cols-2 gap-1.5 min-w-[260px]">
                        <div className="px-2 py-1 rounded-lg border border-rose-500/25 bg-rose-500/[0.06]">
                          <div className="flex items-center justify-between gap-2 text-[10px]">
                            <span className="font-sans font-semibold text-rose-400">SL</span>
                            <span className="text-[var(--bear-color)] font-semibold">
                              {pos.stopLoss > 0 ? formatPrice(pos.stopLoss) : '—'}
                            </span>
                          </div>
                          <div className="text-[10px] text-rose-300 mt-0.5">
                            {slOutcome.valid
                              ? `${formatSignedPct(slOutcome.roePct, 1)} · ${formatSignedUsdt(slOutcome.netPnlUsdt)}`
                              : '—'}
                          </div>
                        </div>

                        {[
                          { label: 'TP1', price: pos.takeProfit1, out: tp1Outcome },
                          { label: 'TP2', price: pos.takeProfit2, out: tp2Outcome },
                          { label: 'TP3', price: pos.takeProfit3, out: tp3Outcome },
                        ].map((tp) => (
                          <div
                            key={tp.label}
                            className="px-2 py-1 rounded-lg border border-emerald-500/20 bg-emerald-500/[0.05]"
                          >
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="font-sans font-semibold text-emerald-400">{tp.label}</span>
                              <span className="text-[var(--bull-color)] font-semibold">
                                {tp.price > 0 ? formatPrice(tp.price) : '—'}
                              </span>
                            </div>
                            <div className="text-[10px] text-emerald-300 mt-0.5">
                              {tp.out.valid
                                ? `${formatSignedPct(tp.out.roePct, 1)} · ${formatSignedUsdt(tp.out.netPnlUsdt)}`
                                : '—'}
                            </div>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {pos.status === 'PENDING' ? (
                        <>
                          <span className="text-sky-400 font-sans font-medium">Menunggu Fill</span>
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {distPct >= 0 ? `+${distPct.toFixed(2)}%` : `${distPct.toFixed(2)}%`} · Est. Fee -${totalFeeUsdt.toFixed(3)}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className={pnl >= 0 ? 'text-[var(--bull-color)] font-semibold' : 'text-[var(--bear-color)] font-semibold'}>
                            {formatSignedUsdt(pnl)}
                          </span>
                          <span className="block text-[10px] text-[var(--text-muted)]">
                            {roe >= 0 ? `+${roe.toFixed(1)}%` : `${roe.toFixed(1)}%`} ROE · Fee -${totalFeeUsdt.toFixed(3)}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap font-sans">
                      {pos.status === 'PENDING' && <span className="text-sky-400 font-medium">Menunggu Sentuh</span>}
                      {pos.status === 'OPEN' && <span className="text-[var(--accent-primary)] font-medium">Terbuka</span>}
                      {pos.status === 'TP_HIT' && <span className="text-[var(--bull-color)] font-medium">TP Tercapai</span>}
                      {pos.status === 'SL_HIT' && <span className="text-[var(--bear-color)] font-medium">Kena SL</span>}
                      {pos.status === 'LIQUIDATED' && <span className="text-[var(--bear-color)] font-medium">Terlikuidasi</span>}
                      {pos.status === 'CLOSED' && <span className="text-[var(--text-secondary)] font-medium">Ditutup Manual</span>}
                      {pos.status === 'CANCELED' && <span className="text-[var(--text-muted)] font-medium">Dibatalkan</span>}
                      <span className="block text-[10px] text-[var(--text-muted)] font-mono-num">
                        {formatDateTimeInZone(pos.closedAt || pos.filledAt || pos.openedAt, timezone)}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right whitespace-nowrap">
                      {pos.status === 'PENDING' ? (
                        <button
                          type="button"
                          onClick={() => onCancelPendingOrder?.(pos.id)}
                          className="theme-pill inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-lg text-sky-400 hover:text-[var(--bear-color)] cursor-pointer font-sans"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>Batalkan</span>
                        </button>
                      ) : pos.status === 'OPEN' ? (
                        <button
                          type="button"
                          onClick={() => onClosePosition(pos.id, markPrice)}
                          className="theme-pill inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-lg text-[var(--text-primary)] cursor-pointer font-sans"
                        >
                          <XCircle className="w-3 h-3" />
                          <span>Tutup</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRemovePosition(pos.id)}
                          aria-label="Hapus riwayat posisi"
                          className="p-1 text-[var(--text-muted)] hover:text-[var(--bear-color)] cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-[var(--bg-surface-elevated)] border-t border-[var(--border-subtle)]">
                <tr>
                  <td colSpan={5} className="px-4 py-2.5 font-sans text-xs font-semibold text-[var(--text-primary)]">
                    Total Keseluruhan ({pendingItems.length} pending · {openItems.length} aktif · {closedItems.length} selesai)
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <span className={totalPnl >= 0 ? 'text-[var(--bull-color)] font-bold' : 'text-[var(--bear-color)] font-bold'}>
                      {formatSignedUsdt(totalPnl)}
                    </span>
                    <span className="block text-[10px] text-[var(--text-muted)]">
                      {totalRoePct >= 0 ? `+${totalRoePct.toFixed(1)}%` : `${totalRoePct.toFixed(1)}%`} Total ROE
                    </span>
                  </td>
                  <td colSpan={2} className="px-4 py-2.5 text-right text-[11px] font-sans text-[var(--text-secondary)] whitespace-nowrap">
                    {totalPnl >= 0 ? 'Akumulasi Profit' : 'Akumulasi Rugi'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </section>
  );
};
