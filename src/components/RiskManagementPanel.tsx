import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  Clock,
  Pencil,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import type {
  AIStrategyRecommendation,
  BybitCategory,
  BybitFeeSchedule,
  InstrumentSpec,
  PaperPosition,
} from '../types/trading';
import {
  calcTargetOutcome,
  formatFeePct,
  getBybitDefaultFeeRates,
} from '../utils/bybitFees';
import { formatPrice } from '../utils/indicators';

interface RiskManagementPanelProps {
  symbol: string;
  category: BybitCategory;
  currentPrice: number;
  instrument: InstrumentSpec | null;
  feeSchedule?: BybitFeeSchedule;
  strategy: AIStrategyRecommendation | null;
  syncedStrategySignal: number;
  externalEntryPrice?: { price: number; seq: number } | null;
  activeMarginUsedUsdt?: number;
  onOpenPaperPosition: (
    pos: Omit<PaperPosition, 'id' | 'openedAt' | 'status'>
  ) => 'OPEN' | 'PENDING' | void;
}

type SizingMode = 'COST' | 'VALUE' | 'RISK';
type OrderType = 'LIMIT' | 'MARKET';

export const RiskManagementPanel: React.FC<RiskManagementPanelProps> = ({
  symbol,
  category,
  currentPrice,
  instrument,
  feeSchedule,
  strategy,
  syncedStrategySignal,
  externalEntryPrice,
  activeMarginUsedUsdt = 0,
  onOpenPaperPosition,
}) => {
  const isSpot = category === 'spot';
  const maxLeverage = isSpot ? 1 : instrument?.maxLeverage ?? 50;
  const tickSize = instrument?.tickSize;
  const baseCoin = instrument?.baseCoin || symbol.replace(/(USDT|USDC|USD|BTC|EUR)$/, '');

  const [equityUsdt, setEquityUsdt] = useState<number>(() => {
    const saved = localStorage.getItem('bybit_pulse_equity');
    return saved ? Number(saved) || 1000 : 1000;
  });
  const [editingEquity, setEditingEquity] = useState<boolean>(false);
  const [showLeveragePicker, setShowLeveragePicker] = useState<boolean>(false);
  const [sizingMode, setSizingMode] = useState<SizingMode>('VALUE');
  const [orderType, setOrderType] = useState<OrderType>('LIMIT');
  const [orderCostUsdt, setOrderCostUsdt] = useState<string>('10');
  const [orderValueUsdt, setOrderValueUsdt] = useState<string>('100');
  const [riskPercent, setRiskPercent] = useState<number>(1.5);
  const [leverage, setLeverage] = useState<number>(10);
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [useTpSl, setUseTpSl] = useState<boolean>(true);
  const [showAdvancedTpSl, setShowAdvancedTpSl] = useState<boolean>(true);
  const [postOnly, setPostOnly] = useState<boolean>(false);

  const [entryPrice, setEntryPrice] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [takeProfit1, setTakeProfit1] = useState<string>('');
  const [takeProfit2, setTakeProfit2] = useState<string>('');
  const [takeProfit3, setTakeProfit3] = useState<string>('');
  const [sourceTag, setSourceTag] = useState<'AI' | 'MANUAL'>('MANUAL');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem('bybit_pulse_equity', String(equityUsdt));
  }, [equityUsdt]);

  useEffect(() => {
    const safeMax = isSpot ? 1 : Math.max(1, Number(maxLeverage) || 50);
    if (isSpot) {
      setLeverage((prev) => (prev === 1 ? prev : 1));
      setSizingMode((prev) => (prev === 'VALUE' ? 'COST' : prev));
    } else {
      setLeverage((prev) => (prev > safeMax ? safeMax : prev < 1 ? 1 : prev));
    }
  }, [isSpot, maxLeverage]);

  useEffect(() => {
    if (currentPrice > 0 && !entryPrice) {
      setEntryPrice(String(currentPrice));
      setStopLoss(String(Number((currentPrice * 0.985).toPrecision(6))));
      setTakeProfit1(String(Number((currentPrice * 1.018).toPrecision(6))));
      setTakeProfit2(String(Number((currentPrice * 1.032).toPrecision(6))));
      setTakeProfit3(String(Number((currentPrice * 1.05).toPrecision(6))));
    }
  }, [currentPrice, entryPrice]);

  useEffect(() => {
    setEntryPrice('');
    setStopLoss('');
    setTakeProfit1('');
    setTakeProfit2('');
    setTakeProfit3('');
    setSourceTag('MANUAL');
    const safeMax = Math.max(1, Number(instrument?.maxLeverage) || 50);
    if (category !== 'spot' && safeMax > 1) {
      setLeverage((prev) => (prev === 1 ? Math.min(10, safeMax) : Math.min(prev, safeMax)));
    }
  }, [symbol, category, instrument?.maxLeverage]);

  useEffect(() => {
    if (externalEntryPrice && externalEntryPrice.price > 0) {
      setOrderType('LIMIT');
      setEntryPrice(String(externalEntryPrice.price));
      setSourceTag('MANUAL');
    }
  }, [externalEntryPrice]);

  useEffect(() => {
    if (
      syncedStrategySignal === 0 ||
      !strategy ||
      strategy.symbol !== symbol ||
      (strategy.category && strategy.category !== category)
    )
      return;
    const nextSide = strategy.action === 'SHORT' ? 'SHORT' : 'LONG';
    setSide(nextSide);
    setOrderType('LIMIT');
    setUseTpSl(true);
    setShowAdvancedTpSl(true);
    setEntryPrice(String(strategy.entryPrice));
    setStopLoss(String(strategy.stopLoss));
    setTakeProfit1(String(strategy.takeProfit1));
    setTakeProfit2(String(strategy.takeProfit2));
    setTakeProfit3(String(strategy.takeProfit3));
    setLeverage(isSpot ? 1 : Math.min(maxLeverage, Math.max(1, strategy.recommendedLeverage)));
    setRiskPercent(strategy.recommendedRiskPercent);
    setSourceTag('AI');
    setFeedbackMsg('Level TP/SL dan parameter risiko AI dimuat.');
    const t = setTimeout(() => setFeedbackMsg(null), 3500);
    return () => clearTimeout(t);
  }, [syncedStrategySignal, strategy, symbol, category, isSpot, maxLeverage]);

  const effectiveLeverage = isSpot ? 1 : Math.max(1, Math.min(maxLeverage, leverage));
  const availableUsdt = Math.max(0, equityUsdt - activeMarginUsedUsdt);

  const calc = useMemo(() => {
    const manualEntry = Number(entryPrice) || 0;
    const entry = orderType === 'MARKET' && currentPrice > 0 ? currentPrice : manualEntry;
    const sl = useTpSl ? Number(stopLoss) || 0 : 0;
    const tp1 = useTpSl ? Number(takeProfit1) || 0 : 0;
    const tp2 = useTpSl ? Number(takeProfit2) || 0 : 0;
    const tp3 = useTpSl ? Number(takeProfit3) || 0 : 0;

    const qtyStep = instrument?.qtyStep || 0.001;
    const roundQty = (raw: number) =>
      raw > 0 ? (qtyStep > 0 ? Math.floor(raw / qtyStep) * qtyStep : raw) : 0;

    const slDistance = sl > 0 && entry > 0 ? Math.abs(entry - sl) : 0;
    const slPct = entry > 0 && slDistance > 0 ? (slDistance / entry) * 100 : 0;

    let qty = 0;
    let notionalUsdt = 0;
    let marginOnly = 0;

    if (sizingMode === 'COST') {
      const costInput = Math.max(0, Number(orderCostUsdt) || 0);
      const rawNotional = costInput * effectiveLeverage;
      qty = entry > 0 ? roundQty(rawNotional / entry) : 0;
      notionalUsdt = qty * entry;
      marginOnly = effectiveLeverage > 0 ? notionalUsdt / effectiveLeverage : notionalUsdt;
    } else if (sizingMode === 'VALUE') {
      const valInput = Math.max(0, Number(orderValueUsdt) || 0);
      qty = entry > 0 ? roundQty(valInput / entry) : 0;
      notionalUsdt = qty * entry;
      marginOnly = effectiveLeverage > 0 ? notionalUsdt / effectiveLeverage : notionalUsdt;
    } else {
      const riskBudget = (equityUsdt * riskPercent) / 100;
      const rawQty = slDistance > 0 ? riskBudget / slDistance : 0;
      qty = roundQty(rawQty);
      notionalUsdt = qty * entry;
      marginOnly = effectiveLeverage > 0 ? notionalUsdt / effectiveLeverage : notionalUsdt;
    }

    // Execution behavior check: Will this order wait for touch (PENDING -> Maker) or fill right away (OPEN -> Taker)?
    let willWaitForTouch = false;
    let postOnlyCrossWarning = false;
    if (orderType === 'LIMIT' && entry > 0 && currentPrice > 0) {
      if (side === 'LONG') {
        if (entry < currentPrice) {
          willWaitForTouch = true;
        } else if (postOnly) {
          postOnlyCrossWarning = true;
        }
      } else {
        if (entry > currentPrice) {
          willWaitForTouch = true;
        } else if (postOnly) {
          postOnlyCrossWarning = true;
        }
      }
    }

    const defaultRates = getBybitDefaultFeeRates(category);
    const makerFeeRate =
      feeSchedule && feeSchedule.category === category
        ? feeSchedule.makerFeeRate
        : defaultRates.makerFeeRate;
    const takerFeeRate =
      feeSchedule && feeSchedule.category === category
        ? feeSchedule.takerFeeRate
        : defaultRates.takerFeeRate;

    const openIsMaker = orderType === 'LIMIT' && (willWaitForTouch || postOnly);
    const feeOpen = notionalUsdt * (openIsMaker ? makerFeeRate : takerFeeRate);
    const feeClose = notionalUsdt * takerFeeRate;
    const estFeeUsdt = feeOpen + feeClose;
    const totalCostUsdt = marginOnly + estFeeUsdt;

    const mmr = 0.005;
    let estLiqPrice = 0;
    if (!isSpot && entry > 0 && effectiveLeverage > 1) {
      estLiqPrice =
        side === 'LONG'
          ? entry * (1 - 1 / effectiveLeverage + mmr + takerFeeRate)
          : entry * (1 + 1 / effectiveLeverage - mmr - takerFeeRate);
    }

    const actualRiskAtSl = slDistance > 0 ? qty * slDistance : 0;
    const actualRiskPctEquity = equityUsdt > 0 ? (actualRiskAtSl / equityUsdt) * 100 : 0;
    const actualLossRoePct = marginOnly > 0 ? (actualRiskAtSl / marginOnly) * 100 : 0;

    const reward1Dist = tp1 > 0 && entry > 0 ? (side === 'LONG' ? tp1 - entry : entry - tp1) : 0;
    const reward2Dist = tp2 > 0 && entry > 0 ? (side === 'LONG' ? tp2 - entry : entry - tp2) : 0;

    const slOut = calcTargetOutcome({
      targetPrice: sl,
      entryPrice: entry,
      quantity: qty,
      marginUsdt: marginOnly,
      side,
      openFeeUsdt: feeOpen,
      takerFeeRate,
    });
    const tp1Out = calcTargetOutcome({
      targetPrice: tp1,
      entryPrice: entry,
      quantity: qty,
      marginUsdt: marginOnly,
      side,
      openFeeUsdt: feeOpen,
      takerFeeRate,
    });
    const tp2Out = calcTargetOutcome({
      targetPrice: tp2,
      entryPrice: entry,
      quantity: qty,
      marginUsdt: marginOnly,
      side,
      openFeeUsdt: feeOpen,
      takerFeeRate,
    });
    const tp3Out = calcTargetOutcome({
      targetPrice: tp3,
      entryPrice: entry,
      quantity: qty,
      marginUsdt: marginOnly,
      side,
      openFeeUsdt: feeOpen,
      takerFeeRate,
    });

    const pnlTp1 = tp1Out.valid ? tp1Out.netPnlUsdt : 0;
    const pnlTp2 = tp2Out.valid ? tp2Out.netPnlUsdt : 0;
    const pnlTp3 = tp3Out.valid ? tp3Out.netPnlUsdt : 0;

    const roeTp1 = tp1Out.valid ? tp1Out.roePct : 0;
    const roeTp2 = tp2Out.valid ? tp2Out.roePct : 0;
    const roeTp3 = tp3Out.valid ? tp3Out.roePct : 0;
    const slNetPnl = slOut.valid ? slOut.netPnlUsdt : -actualRiskAtSl;
    const slRoePct = slOut.valid ? slOut.roePct : -actualLossRoePct;

    const rrTp2 = slDistance > 0 && reward2Dist > 0 ? reward2Dist / slDistance : 0;
    const breakEvenWinRate = rrTp2 > 0 ? (1 / (1 + rrTp2)) * 100 : 0;

    const warnings: string[] = [];
    if (postOnlyCrossWarning) {
      warnings.push(
        side === 'LONG'
          ? `Hanya Post aktif: Harga Limit LONG (${formatPrice(entry, tickSize)}) harus di bawah harga pasar (${formatPrice(currentPrice, tickSize)}).`
          : `Hanya Post aktif: Harga Limit SHORT (${formatPrice(entry, tickSize)}) harus di atas harga pasar (${formatPrice(currentPrice, tickSize)}).`
      );
    }
    if (useTpSl && entry > 0 && sl > 0) {
      if (side === 'LONG' && sl >= entry) {
        warnings.push(
          isSpot
            ? 'Stop Loss BELI harus di bawah harga Entry.'
            : 'Stop Loss LONG harus di bawah harga Entry.'
        );
      }
      if (side === 'SHORT' && sl <= entry) {
        warnings.push(
          isSpot
            ? 'Stop Loss JUAL harus di atas harga Entry.'
            : 'Stop Loss SHORT harus di atas harga Entry.'
        );
      }
      if (
        estLiqPrice > 0 &&
        ((side === 'LONG' && sl <= estLiqPrice) || (side === 'SHORT' && sl >= estLiqPrice))
      ) {
        warnings.push(
          `SL melewati Harga Likuidasi (${formatPrice(estLiqPrice, tickSize)}). Turunkan leverage atau perketat SL.`
        );
      }
    }
    if (totalCostUsdt > availableUsdt) {
      warnings.push(
        `Biaya order ($${totalCostUsdt.toFixed(2)}) melebihi Saldo Tersedia ($${availableUsdt.toFixed(2)}).`
      );
    }
    if (useTpSl && actualRiskPctEquity > 5) {
      warnings.push(
        `Risiko SL ${actualRiskPctEquity.toFixed(1)}% dari modal akun (disarankan <= 3%).`
      );
    }

    const slValid =
      !useTpSl ||
      sl <= 0 ||
      (side === 'LONG' ? sl < entry : sl > entry);

    return {
      entry,
      sl,
      tp1,
      tp2,
      tp3,
      qty,
      notionalUsdt,
      marginOnly,
      makerFeeRate,
      takerFeeRate,
      openIsMaker,
      feeOpen,
      feeClose,
      estFeeUsdt,
      totalCostUsdt,
      estLiqPrice,
      willWaitForTouch,
      postOnlyCrossWarning,
      slPct,
      actualRiskAtSl,
      actualRiskPctEquity,
      actualLossRoePct,
      slNetPnl,
      slRoePct,
      pnlTp1,
      pnlTp2,
      pnlTp3,
      roeTp1,
      roeTp2,
      roeTp3,
      rrTp2,
      breakEvenWinRate,
      warnings,
      isValidOrder:
        entry > 0 &&
        qty > 0 &&
        totalCostUsdt <= availableUsdt &&
        slValid &&
        !postOnlyCrossWarning,
    };
  }, [
    entryPrice,
    orderType,
    currentPrice,
    useTpSl,
    stopLoss,
    takeProfit1,
    takeProfit2,
    takeProfit3,
    instrument,
    sizingMode,
    orderCostUsdt,
    orderValueUsdt,
    effectiveLeverage,
    equityUsdt,
    availableUsdt,
    riskPercent,
    isSpot,
    side,
    postOnly,
    tickSize,
    category,
    feeSchedule,
  ]);

  const applyAllocationPercent = (pct: number) => {
    // Bybit uses Available Balance for 0-100% slider (leaving small buffer for fees at 100%)
    const usable = availableUsdt * (pct === 100 ? 0.985 : 1);
    const targetMargin = Number(((usable * pct) / 100).toFixed(2));
    if (sizingMode === 'VALUE') {
      setOrderValueUsdt(String(Number((targetMargin * effectiveLeverage).toFixed(2))));
    } else {
      if (sizingMode === 'RISK') setSizingMode('COST');
      setOrderCostUsdt(String(targetMargin));
    }
  };

  const currentAllocPct =
    availableUsdt > 0
      ? Math.min(100, Math.max(0, Math.round((calc.marginOnly / availableUsdt) * 100)))
      : 0;

  const toggleCostValueMode = () => {
    if (isSpot) return;
    if (sizingMode === 'VALUE') {
      const converted = (Number(orderValueUsdt) || 0) / effectiveLeverage;
      setOrderCostUsdt(String(Number(converted.toFixed(2))));
      setSizingMode('COST');
    } else {
      const converted = (Number(orderCostUsdt) || 0) * effectiveLeverage;
      setOrderValueUsdt(String(Number(converted.toFixed(2))));
      setSizingMode('VALUE');
    }
  };

  const handleOpenSimulation = () => {
    if (!calc.isValidOrder) return;
    const resStatus = onOpenPaperPosition({
      symbol,
      category,
      side,
      orderType,
      postOnly: orderType === 'LIMIT' ? postOnly : false,
      entryPrice: calc.entry,
      stopLoss: calc.sl,
      takeProfit1: calc.tp1,
      takeProfit2: calc.tp2,
      takeProfit3: calc.tp3,
      liqPrice: calc.estLiqPrice > 0 ? calc.estLiqPrice : undefined,
      quantity: calc.qty,
      marginUsed: calc.marginOnly,
      leverage: effectiveLeverage,
      riskAmountUsdt: calc.actualRiskAtSl,
      source: sourceTag,
    });

    const labelSide = isSpot
      ? side === 'LONG'
        ? 'BELI Spot'
        : 'JUAL Spot'
      : `${side} ${effectiveLeverage}x`;

    if (resStatus === 'PENDING') {
      setFeedbackMsg(
        `Limit ${labelSide} dipasang di ${formatPrice(calc.entry, tickSize)} — menunggu harga menyentuh.`
      );
    } else {
      setFeedbackMsg(
        `Order ${labelSide} ${symbol} langsung tereksekusi di ${formatPrice(currentPrice || calc.entry, tickSize)}.`
      );
    }
    setTimeout(() => setFeedbackMsg(null), 4000);
  };

  const stepTicks = (dir: 1 | -1) => {
    const base = Number(entryPrice) || currentPrice;
    if (!base) return;
    const step = tickSize && tickSize > 0 ? tickSize : base * 0.001;
    const decimals = tickSize && String(tickSize).includes('.') ? String(tickSize).split('.')[1].length : 4;
    const next = Math.max(step, Number((base + dir * step).toFixed(Math.min(8, decimals))));
    setEntryPrice(String(next));
    setSourceTag('MANUAL');
  };

  return (
    <section className="theme-card rounded-2xl overflow-hidden flex flex-col">
      {/* Bybit-style Top Bar: Pair Mode, Isolated Leverage Pill, Tersedia & Modal */}
      <div className="px-3.5 sm:px-4 py-3 border-b border-[var(--border-subtle)] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              {isSpot ? 'Order Spot' : 'Perdagangan Futures'}
            </h2>
            {!isSpot ? (
              <button
                type="button"
                onClick={() => setShowLeveragePicker((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg bg-[var(--bg-surface-elevated)] border border-amber-500/35 text-[var(--accent-primary)] hover:bg-amber-500/15 transition-colors cursor-pointer"
                title="Ubah Leverage"
              >
                <span>Isolated {effectiveLeverage}x</span>
                <ChevronDown className="w-3 h-3" />
              </button>
            ) : (
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded-lg bg-[var(--bull-bg)] text-[var(--bull-color)]">
                Spot 1x
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {strategy && strategy.symbol === symbol && (
              <button
                type="button"
                onClick={() => {
                  const nextSide = strategy.action === 'SHORT' ? 'SHORT' : 'LONG';
                  setSide(nextSide);
                  setOrderType('LIMIT');
                  setUseTpSl(true);
                  setShowAdvancedTpSl(true);
                  setEntryPrice(String(strategy.entryPrice));
                  setStopLoss(String(strategy.stopLoss));
                  setTakeProfit1(String(strategy.takeProfit1));
                  setTakeProfit2(String(strategy.takeProfit2));
                  setTakeProfit3(String(strategy.takeProfit3));
                  setLeverage(
                    isSpot ? 1 : Math.min(maxLeverage, Math.max(1, strategy.recommendedLeverage))
                  );
                  setRiskPercent(strategy.recommendedRiskPercent);
                  setSourceTag('AI');
                }}
                className="theme-pill px-2.5 py-1 text-[11px] font-semibold rounded-lg text-[var(--accent-primary)] whitespace-nowrap cursor-pointer"
              >
                Isi Level AI
              </button>
            )}
          </div>
        </div>

        {/* Tersedia Balance & Editable Account Equity Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num">
          <div className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="font-sans">Tersedia:</span>
            <strong className="text-[var(--text-primary)]">{availableUsdt.toFixed(2)} USDT</strong>
            {activeMarginUsedUsdt > 0 && (
              <span className="text-[var(--text-muted)]">
                (Dipakai ${activeMarginUsedUsdt.toFixed(2)})
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {editingEquity ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  step={10}
                  value={equityUsdt}
                  onChange={(e) => setEquityUsdt(Math.max(1, Number(e.target.value) || 0))}
                  className="w-20 px-2 py-0.5 text-[11px] bg-[var(--bg-app)] border border-amber-500/50 rounded-md text-[var(--text-primary)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setEditingEquity(false)}
                  className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-sans font-semibold text-[10px] cursor-pointer"
                >
                  OK
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setEditingEquity(true)}
                className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--accent-primary)] transition-colors cursor-pointer font-sans"
              >
                <span>Modal: ${equityUsdt.toFixed(0)}</span>
                <Pencil className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Leverage Editor (keeps mobile compact like Bybit APK) */}
        {!isSpot && showLeveragePicker && (
          <div className="pt-2 border-t border-[var(--border-subtle)] space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">Atur Leverage (Maks {maxLeverage}x)</span>
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={1}
                  max={maxLeverage}
                  value={effectiveLeverage}
                  onChange={(e) =>
                    setLeverage(
                      Math.max(1, Math.min(maxLeverage, Math.round(Number(e.target.value) || 1)))
                    )
                  }
                  className="w-16 px-2 py-1 text-xs font-mono-num text-center bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-lg text-[var(--text-primary)]"
                />
                <span className="font-mono-num text-amber-500 font-bold">x</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px] font-mono-num">
              {[1, 2, 3, 5, 10, 20, 50]
                .filter((l) => l <= maxLeverage)
                .map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLeverage(l)}
                    className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${
                      effectiveLeverage === l
                        ? 'border-amber-500/50 bg-amber-500/15 text-[var(--accent-primary)] font-semibold'
                        : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {l}x
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>

      <div className="p-3.5 sm:p-4 space-y-3">
        {/* Side Switcher (Long / Short) */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => {
              setSide('LONG');
              setSourceTag('MANUAL');
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              side === 'LONG'
                ? 'bg-[var(--bull-color)] text-white shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isSpot ? 'Beli (Buy)' : 'Long'}
          </button>
          <button
            type="button"
            onClick={() => {
              setSide('SHORT');
              setSourceTag('MANUAL');
            }}
            className={`py-2 text-xs font-semibold rounded-lg transition-all cursor-pointer ${
              side === 'SHORT'
                ? 'bg-[var(--bear-color)] text-white shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isSpot ? 'Jual (Sell)' : 'Short'}
          </button>
        </div>

        {/* Order Type (Batas / Pasar) + Sizing Mode */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] text-xs">
            <button
              type="button"
              onClick={() => setOrderType('LIMIT')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                orderType === 'LIMIT'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] font-semibold shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Batas
            </button>
            <button
              type="button"
              onClick={() => setOrderType('MARKET')}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-colors ${
                orderType === 'MARKET'
                  ? 'bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] font-semibold shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Pasar
            </button>
          </div>

          <div className="inline-flex items-center gap-1 p-0.5 bg-[var(--bg-pill)] rounded-xl border border-[var(--border-subtle)] text-[11px]">
            <button
              type="button"
              onClick={() => {
                if (sizingMode === 'VALUE') {
                  setOrderCostUsdt(
                    String(Number(((Number(orderValueUsdt) || 0) / effectiveLeverage).toFixed(2)))
                  );
                }
                setSizingMode('COST');
              }}
              className={`px-2 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                sizingMode === 'COST'
                  ? 'bg-amber-500/20 text-[var(--accent-primary)] font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {isSpot ? 'Modal' : 'Biaya'}
            </button>
            {!isSpot && (
              <button
                type="button"
                onClick={() => {
                  if (sizingMode === 'COST') {
                    setOrderValueUsdt(
                      String(Number(((Number(orderCostUsdt) || 0) * effectiveLeverage).toFixed(2)))
                    );
                  }
                  setSizingMode('VALUE');
                }}
                className={`px-2 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                  sizingMode === 'VALUE'
                    ? 'bg-amber-500/20 text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Nilai Pesanan
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setUseTpSl(true);
                setShowAdvancedTpSl(true);
                setSizingMode('RISK');
              }}
              className={`px-2 py-1 rounded-lg font-medium cursor-pointer transition-colors ${
                sizingMode === 'RISK'
                  ? 'bg-amber-500/20 text-[var(--accent-primary)] font-semibold'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Risiko %
            </button>
          </div>
        </div>

        {/* Bybit-style Stacked Order Box: Harga + Nilai Pesanan/Biaya + 5-Dot Slider + Summary */}
        <div className="space-y-2.5">
          {/* Harga Input */}
          <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] text-[var(--text-muted)]">
                {orderType === 'MARKET' ? 'Harga Pasar (Eksekusi Instan)' : 'Harga Batas (USDT)'}
              </span>
              {orderType === 'LIMIT' && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepTicks(-1)}
                    className="px-1.5 py-0.5 rounded bg-[var(--bg-pill)] text-[10px] font-mono-num text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (currentPrice > 0) setEntryPrice(String(currentPrice));
                      setSourceTag('MANUAL');
                    }}
                    className="text-[10px] font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                  >
                    Last Market
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTicks(1)}
                    className="px-1.5 py-0.5 rounded bg-[var(--bg-pill)] text-[10px] font-mono-num text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              )}
            </div>

            {orderType === 'MARKET' ? (
              <div className="flex items-center justify-between py-0.5 text-sm font-mono-num font-semibold text-[var(--text-secondary)]">
                <span>{formatPrice(currentPrice, tickSize)}</span>
                <span className="text-xs font-sans font-medium text-[var(--text-muted)]">USDT</span>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <input
                  type="number"
                  step="any"
                  value={entryPrice}
                  onChange={(e) => {
                    setEntryPrice(e.target.value);
                    setSourceTag('MANUAL');
                  }}
                  placeholder="0.00"
                  className="w-full bg-transparent text-sm font-mono-num font-semibold text-[var(--text-primary)] focus:outline-none"
                />
                <span className="text-xs font-semibold text-[var(--text-secondary)] shrink-0">USDT</span>
              </div>
            )}
          </div>

          {/* Nilai Pesanan / Biaya / Risiko Input with ⇄ Toggle */}
          <div className="p-2.5 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] text-[var(--text-muted)]">
                {sizingMode === 'VALUE'
                  ? 'Nilai Pesanan'
                  : sizingMode === 'COST'
                    ? isSpot
                      ? 'Modal Order'
                      : `Biaya / Margin (${effectiveLeverage}x)`
                    : 'Batas Risiko SL (%)'}
              </span>
              {sizingMode !== 'RISK' ? (
                <span className="text-[10px] font-mono-num text-[var(--accent-primary)] font-semibold">
                  {sizingMode === 'VALUE'
                    ? `Margin: $${((Number(orderValueUsdt) || 0) / effectiveLeverage).toFixed(2)}`
                    : !isSpot
                      ? `Nilai: $${((Number(orderCostUsdt) || 0) * effectiveLeverage).toFixed(2)}`
                      : 'Spot 1:1'}
                </span>
              ) : (
                <span className="text-[10px] font-mono-num text-[var(--bear-color)] font-semibold">
                  Maks Rugi: -${((equityUsdt * riskPercent) / 100).toFixed(2)}
                </span>
              )}
            </div>

            <div className="flex items-center justify-between gap-2">
              {sizingMode === 'VALUE' && !isSpot ? (
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={orderValueUsdt}
                  onChange={(e) => setOrderValueUsdt(e.target.value)}
                  className="w-full bg-transparent text-sm font-mono-num font-semibold text-[var(--text-primary)] focus:outline-none"
                />
              ) : sizingMode === 'COST' ? (
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={orderCostUsdt}
                  onChange={(e) => setOrderCostUsdt(e.target.value)}
                  className="w-full bg-transparent text-sm font-mono-num font-semibold text-[var(--text-primary)] focus:outline-none"
                />
              ) : (
                <input
                  type="number"
                  min={0.1}
                  max={25}
                  step={0.25}
                  value={riskPercent}
                  onChange={(e) =>
                    setRiskPercent(Math.max(0.1, Math.min(25, Number(e.target.value) || 0.5)))
                  }
                  className="w-full bg-transparent text-sm font-mono-num font-semibold text-[var(--text-primary)] focus:outline-none"
                />
              )}

              <div className="flex items-center gap-1.5 shrink-0">
                <span className="text-xs font-semibold text-[var(--text-secondary)]">
                  {sizingMode === 'RISK' ? '%' : 'USDT'}
                </span>
                {!isSpot && sizingMode !== 'RISK' && (
                  <button
                    type="button"
                    onClick={toggleCostValueMode}
                    title="Tukar Biaya ⇄ Nilai Pesanan"
                    className="p-1 rounded-md hover:bg-[var(--bg-pill-hover)] text-[var(--text-secondary)] hover:text-[var(--accent-primary)] cursor-pointer transition-colors"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Bybit 5-Dot Allocation Slider (0%, 25%, 50%, 75%, 100%) */}
          {sizingMode !== 'RISK' ? (
            <div className="pt-1 pb-0.5 px-1 space-y-2">
              <div className="relative flex items-center justify-between">
                <div className="absolute left-2 right-2 h-0.5 bg-[var(--border-subtle)]" />
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={currentAllocPct}
                  onChange={(e) => applyAllocationPercent(Number(e.target.value))}
                  aria-label="Persentase alokasi modal"
                  className="absolute inset-0 w-full opacity-0 cursor-pointer z-20"
                />
                {[0, 25, 50, 75, 100].map((pct) => {
                  const filled = currentAllocPct >= pct && (pct > 0 || calc.marginOnly > 0);
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() => applyAllocationPercent(pct)}
                      className="relative z-10 flex flex-col items-center gap-1 cursor-pointer group"
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full border-2 transition-all ${
                          filled
                            ? 'bg-amber-500 border-amber-400 scale-105'
                            : 'bg-[var(--bg-surface)] border-[var(--text-muted)] group-hover:border-amber-400'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono-num text-[var(--text-muted)]">
                {[0, 25, 50, 75, 100].map((pct) => (
                  <button
                    key={`lbl-${pct}`}
                    type="button"
                    onClick={() => applyAllocationPercent(pct)}
                    className={`cursor-pointer ${
                      Math.abs(currentAllocPct - pct) <= 3
                        ? 'text-[var(--accent-primary)] font-bold'
                        : 'hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="text-[var(--text-muted)]">Preset Risiko SL:</span>
              <div className="flex items-center gap-1.5">
                {[0.5, 1, 1.5, 2, 3].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRiskPercent(r)}
                    className={`px-2.5 py-0.5 rounded-lg font-mono-num border cursor-pointer transition-colors ${
                      riskPercent === r
                        ? 'border-amber-500/45 bg-amber-500/15 text-[var(--accent-primary)] font-semibold'
                        : 'theme-pill text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Compact Bybit Breakdown Box: Jlh, Nilai Pesanan, Biaya, Harga Likuidasi */}
          <div className="p-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)]/50 space-y-1.5 text-xs font-mono-num">
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">Jlh</span>
              <span
                className={`font-semibold ${
                  side === 'LONG' ? 'text-[var(--bull-color)]' : 'text-[var(--bear-color)]'
                }`}
              >
                {calc.qty.toLocaleString('en-US', { maximumFractionDigits: 4 })} {baseCoin}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)] underline decoration-dotted underline-offset-2">
                Biaya (Margin + Fee)
              </span>
              <span className="font-semibold text-[var(--text-primary)]">
                {calc.totalCostUsdt.toFixed(2)} USDT
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)]">
                Fee Bybit ({feeSchedule?.vipTierLabel || 'VIP 0'} ·{' '}
                {calc.openIsMaker ? 'Maker' : 'Taker'})
              </span>
              <span className="font-semibold text-amber-400">
                -${calc.estFeeUsdt.toFixed(3)} USDT
              </span>
            </div>
            <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
              <span className="font-sans">
                Open {calc.openIsMaker ? formatFeePct(calc.makerFeeRate) : formatFeePct(calc.takerFeeRate)} (-${calc.feeOpen.toFixed(3)}) · Close {formatFeePct(calc.takerFeeRate)} (-${calc.feeClose.toFixed(3)})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="font-sans text-[var(--text-secondary)] underline decoration-dotted underline-offset-2">
                Harga Likuidasi
              </span>
              <span
                className={
                  isSpot || calc.estLiqPrice <= 0
                    ? 'font-sans text-[var(--text-muted)]'
                    : side === 'LONG'
                      ? 'font-semibold text-[var(--bull-color)]'
                      : 'font-semibold text-[var(--bear-color)]'
                }
              >
                {isSpot
                  ? 'Tidak Ada (Spot)'
                  : calc.estLiqPrice > 0
                    ? `${formatPrice(calc.estLiqPrice, tickSize)} USDT`
                    : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* TP/SL + Lanjutan + Hanya Post + GTC */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={useTpSl}
                onChange={(e) => setUseTpSl(e.target.checked)}
                className="w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
              />
              <span>TP/SL</span>
            </label>

            <button
              type="button"
              onClick={() => {
                setUseTpSl(true);
                setShowAdvancedTpSl((v) => !v);
              }}
              className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <span>Lanjutan</span>
              <ArrowLeftRight className="w-3 h-3" />
            </button>
          </div>

          {useTpSl && showAdvancedTpSl && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2 rounded-xl bg-rose-500/[0.05] border border-rose-500/30 space-y-1">
                <label className="block text-[10px] font-semibold text-[var(--bear-color)]">
                  Stop Loss
                </label>
                <input
                  type="number"
                  step="any"
                  value={stopLoss}
                  onChange={(e) => {
                    setStopLoss(e.target.value);
                    setSourceTag('MANUAL');
                  }}
                  className="w-full px-2 py-1.5 text-xs font-mono-num bg-[var(--bg-surface)] border border-[var(--bear-color)]/30 rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--bear-color)]"
                />
                <div className="text-[10px] font-mono-num font-semibold text-[var(--bear-color)]">
                  {calc.sl > 0 && calc.qty > 0
                    ? `${calc.slRoePct >= 0 ? '+' : '-'}${Math.abs(calc.slRoePct).toFixed(1)}% · ${calc.slNetPnl >= 0 ? '+' : '-'}$${Math.abs(calc.slNetPnl).toFixed(2)}`
                    : '—'}
                </div>
              </div>

              <div className="p-2 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/25 space-y-1">
                <label className="block text-[10px] font-semibold text-[var(--bull-color)]">
                  TP 1
                </label>
                <input
                  type="number"
                  step="any"
                  value={takeProfit1}
                  onChange={(e) => setTakeProfit1(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono-num bg-[var(--bg-surface)] border border-[var(--bull-color)]/30 rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--bull-color)]"
                />
                <div className="text-[10px] font-mono-num font-semibold text-[var(--bull-color)]">
                  {calc.tp1 > 0 && calc.qty > 0
                    ? `${calc.roeTp1 >= 0 ? '+' : '-'}${Math.abs(calc.roeTp1).toFixed(1)}% · ${calc.pnlTp1 >= 0 ? '+' : '-'}$${Math.abs(calc.pnlTp1).toFixed(2)}`
                    : '—'}
                </div>
              </div>

              <div className="p-2 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/25 space-y-1">
                <label className="block text-[10px] font-semibold text-[var(--bull-color)]">
                  TP 2
                </label>
                <input
                  type="number"
                  step="any"
                  value={takeProfit2}
                  onChange={(e) => setTakeProfit2(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono-num bg-[var(--bg-surface)] border border-[var(--bull-color)]/30 rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--bull-color)]"
                />
                <div className="text-[10px] font-mono-num font-semibold text-[var(--bull-color)]">
                  {calc.tp2 > 0 && calc.qty > 0
                    ? `${calc.roeTp2 >= 0 ? '+' : '-'}${Math.abs(calc.roeTp2).toFixed(1)}% · ${calc.pnlTp2 >= 0 ? '+' : '-'}$${Math.abs(calc.pnlTp2).toFixed(2)}`
                    : '—'}
                </div>
              </div>

              <div className="p-2 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/25 space-y-1">
                <label className="block text-[10px] font-semibold text-[var(--bull-color)]">
                  TP 3
                </label>
                <input
                  type="number"
                  step="any"
                  value={takeProfit3}
                  onChange={(e) => setTakeProfit3(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono-num bg-[var(--bg-surface)] border border-[var(--bull-color)]/30 rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[var(--bull-color)]"
                />
                <div className="text-[10px] font-mono-num font-semibold text-[var(--bull-color)]">
                  {calc.tp3 > 0 && calc.qty > 0
                    ? `${calc.roeTp3 >= 0 ? '+' : '-'}${Math.abs(calc.roeTp3).toFixed(1)}% · ${calc.pnlTp3 >= 0 ? '+' : '-'}$${Math.abs(calc.pnlTp3).toFixed(2)}`
                    : '—'}
                </div>
              </div>
            </div>
          )}

          {orderType === 'LIMIT' && (
            <div className="flex items-center justify-between text-xs pt-0.5">
              <label className="inline-flex items-center gap-2 text-[var(--text-secondary)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={postOnly}
                  onChange={(e) => setPostOnly(e.target.checked)}
                  className="w-4 h-4 rounded accent-[var(--accent-primary)] cursor-pointer"
                />
                <span>Hanya Post (Post-Only)</span>
              </label>
              <span className="text-[11px] font-mono-num text-[var(--text-muted)]">GTC</span>
            </div>
          )}
        </div>

        {/* Projected Risk/PnL Strip (SL & TP1–TP3 net after Bybit fees) */}
        {useTpSl && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono-num bg-[var(--bg-surface-elevated)] p-2.5 rounded-xl border border-[var(--border-subtle)]">
            <div>
              <span className="text-[var(--text-muted)] font-sans block text-[10px]">Rugi di SL</span>
              <span className="text-[var(--bear-color)] font-semibold">
                {calc.sl > 0 && calc.qty > 0
                  ? `-${Math.abs(calc.slRoePct).toFixed(1)}% · -$${Math.abs(calc.slNetPnl).toFixed(2)}`
                  : '—'}
              </span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] font-sans block text-[10px]">Est. TP 1</span>
              <span className="text-[var(--bull-color)] font-semibold">
                {calc.tp1 > 0 && calc.qty > 0
                  ? `+${Math.max(0, calc.roeTp1).toFixed(1)}% · +$${Math.max(0, calc.pnlTp1).toFixed(2)}`
                  : '—'}
              </span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] font-sans block text-[10px]">Est. TP 2</span>
              <span className="text-[var(--bull-color)] font-semibold">
                {calc.tp2 > 0 && calc.qty > 0
                  ? `+${Math.max(0, calc.roeTp2).toFixed(1)}% · +$${Math.max(0, calc.pnlTp2).toFixed(2)}`
                  : '—'}
              </span>
            </div>
            <div>
              <span className="text-[var(--text-muted)] font-sans block text-[10px]">
                Est. TP 3 {calc.rrTp2 > 0 ? `(R:R 1:${calc.rrTp2.toFixed(1)})` : ''}
              </span>
              <span className="text-[var(--bull-color)] font-semibold">
                {calc.tp3 > 0 && calc.qty > 0
                  ? `+${Math.max(0, calc.roeTp3).toFixed(1)}% · +$${Math.max(0, calc.pnlTp3).toFixed(2)}`
                  : '—'}
              </span>
            </div>
          </div>
        )}

        {/* Execution Behavior Indicator (Wait for Touch vs Instant Market Fill) */}
        <div
          className={`px-3 py-2 rounded-xl border text-[11px] flex items-center gap-2 ${
            calc.willWaitForTouch
              ? 'border-sky-500/35 bg-sky-500/10 text-sky-400'
              : 'border-emerald-500/30 bg-emerald-500/10 text-[var(--bull-color)]'
          }`}
        >
          {calc.willWaitForTouch ? (
            <>
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Order Limit menunggu: baru tereksekusi saat harga live menyentuh{' '}
                <strong className="font-mono-num">{formatPrice(calc.entry, tickSize)}</strong>.
              </span>
            </>
          ) : (
            <>
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>
                Tereksekusi langsung di harga pasar{' '}
                <strong className="font-mono-num">
                  {formatPrice(currentPrice || calc.entry, tickSize)}
                </strong>
                .
              </span>
            </>
          )}
        </div>

        {/* Warnings */}
        {calc.warnings.length > 0 ? (
          <div className="p-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 space-y-1">
            {calc.warnings.map((w, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 text-[11px] text-[var(--accent-primary)] font-medium"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--bull-color)] shrink-0" />
            <span>
              {isSpot
                ? 'Spot 1x siap dieksekusi tanpa likuidasi.'
                : 'Guardrail aman: margin & batas risiko tervalidasi.'}
            </span>
          </div>
        )}

        {/* Full-Width Bybit Submit Button */}
        <div className="space-y-2 pt-0.5">
          <button
            type="button"
            disabled={!calc.isValidOrder}
            onClick={handleOpenSimulation}
            className={`w-full py-3 px-4 text-xs sm:text-sm font-bold rounded-full active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed transition-all cursor-pointer ${
              side === 'LONG'
                ? 'bg-[var(--bull-color)] text-white shadow-md hover:brightness-110'
                : 'bg-[var(--bear-color)] text-white shadow-md hover:brightness-110'
            }`}
          >
            {calc.willWaitForTouch
              ? isSpot
                ? `Pasang Limit ${side === 'LONG' ? 'Beli' : 'Jual'} (${formatPrice(calc.entry, tickSize)})`
                : `Pasang Limit ${side === 'LONG' ? 'Long' : 'Short'} (${formatPrice(calc.entry, tickSize)})`
              : isSpot
                ? side === 'LONG'
                  ? 'Beli Spot Sekarang'
                  : 'Jual Spot Sekarang'
                : side === 'LONG'
                  ? `Buka Long (${effectiveLeverage}x)`
                  : `Buka Short (${effectiveLeverage}x)`}
          </button>

          {feedbackMsg && (
            <div className="text-xs text-[var(--bull-color)] flex items-center justify-center gap-1.5 text-center">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
