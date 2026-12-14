import type { BybitCategory, BybitFeeSchedule } from '../types/trading';

/**
 * Official Bybit V5 VIP 0 (Non-VIP) baseline trading fee schedule:
 * - Linear Perpetual/Futures & Inverse: Maker 0.0200%, Taker 0.0550%
 * - Spot (Crypto-Crypto): Maker 0.1000%, Taker 0.1000%
 * - Options (USDC): Maker 0.0200%, Taker 0.0300%
 */
export function getBybitDefaultFeeRates(category: BybitCategory): {
  makerFeeRate: number;
  takerFeeRate: number;
} {
  if (category === 'spot') {
    return { makerFeeRate: 0.001, takerFeeRate: 0.001 };
  }
  if (category === 'option') {
    return { makerFeeRate: 0.0002, takerFeeRate: 0.0003 };
  }
  return { makerFeeRate: 0.0002, takerFeeRate: 0.00055 };
}

export function buildDefaultFeeSchedule(
  category: BybitCategory,
  symbol: string
): BybitFeeSchedule {
  const { makerFeeRate, takerFeeRate } = getBybitDefaultFeeRates(category);
  return {
    symbol,
    category,
    makerFeeRate,
    takerFeeRate,
    vipTierLabel: 'Bybit VIP 0',
    source: 'bybit_vip0_default',
    fetchedAt: Date.now(),
  };
}

export function formatFeePct(rateDecimal: number): string {
  const pct = rateDecimal * 100;
  if (pct >= 0.1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(3)}%`;
}

export function resolvePositionFeeRates(
  pos: {
    category?: BybitCategory;
    makerFeeRate?: number;
    takerFeeRate?: number;
  },
  fallbackSchedule?: BybitFeeSchedule | null
): { makerFeeRate: number; takerFeeRate: number } {
  const cat = pos.category || 'linear';
  const defaults = getBybitDefaultFeeRates(cat);
  const makerFeeRate =
    typeof pos.makerFeeRate === 'number' && Number.isFinite(pos.makerFeeRate) && pos.makerFeeRate >= 0
      ? pos.makerFeeRate
      : fallbackSchedule && fallbackSchedule.category === cat
        ? fallbackSchedule.makerFeeRate
        : defaults.makerFeeRate;
  const takerFeeRate =
    typeof pos.takerFeeRate === 'number' && Number.isFinite(pos.takerFeeRate) && pos.takerFeeRate >= 0
      ? pos.takerFeeRate
      : fallbackSchedule && fallbackSchedule.category === cat
        ? fallbackSchedule.takerFeeRate
        : defaults.takerFeeRate;

  return { makerFeeRate, takerFeeRate };
}

export function calcOpenFeeUsdt(
  entryPrice: number,
  quantity: number,
  executionRole: 'MAKER' | 'TAKER',
  makerFeeRate: number,
  takerFeeRate: number
): number {
  if (entryPrice <= 0 || quantity <= 0) return 0;
  const notional = entryPrice * quantity;
  const rate = executionRole === 'MAKER' ? makerFeeRate : takerFeeRate;
  return notional * rate;
}

export function calcCloseFeeUsdt(
  exitPrice: number,
  quantity: number,
  closeRole: 'MAKER' | 'TAKER',
  makerFeeRate: number,
  takerFeeRate: number
): number {
  if (exitPrice <= 0 || quantity <= 0) return 0;
  const notional = exitPrice * quantity;
  const rate = closeRole === 'MAKER' ? makerFeeRate : takerFeeRate;
  return notional * rate;
}

export function computePositionFeesAndPnl(params: {
  status: string;
  side: 'LONG' | 'SHORT';
  category?: BybitCategory;
  entryPrice: number;
  markOrExitPrice: number;
  quantity: number;
  marginUsdt: number;
  executionRole?: 'MAKER' | 'TAKER';
  makerFeeRate?: number;
  takerFeeRate?: number;
  openFeeUsdt?: number;
  closeFeeUsdt?: number;
  totalFeeUsdt?: number;
  grossPnlUsdt?: number;
  realizedPnl?: number;
}): {
  grossPnlUsdt: number;
  openFeeUsdt: number;
  estOrActualCloseFeeUsdt: number;
  totalFeeUsdt: number;
  netPnlUsdt: number;
  roePct: number;
  makerFeeRate: number;
  takerFeeRate: number;
  executionRole: 'MAKER' | 'TAKER';
} {
  const { makerFeeRate, takerFeeRate } = resolvePositionFeeRates({
    category: params.category,
    makerFeeRate: params.makerFeeRate,
    takerFeeRate: params.takerFeeRate,
  });

  const executionRole: 'MAKER' | 'TAKER' = params.executionRole || 'MAKER';
  const entryNotional = params.entryPrice * params.quantity;
  const openRate = executionRole === 'MAKER' ? makerFeeRate : takerFeeRate;

  const openFeeUsdt =
    params.status === 'CANCELED'
      ? 0
      : typeof params.openFeeUsdt === 'number' && Number.isFinite(params.openFeeUsdt)
        ? params.openFeeUsdt
        : entryNotional * openRate;

  if (params.status === 'PENDING') {
    const estCloseFee = entryNotional * takerFeeRate;
    return {
      grossPnlUsdt: 0,
      openFeeUsdt,
      estOrActualCloseFeeUsdt: estCloseFee,
      totalFeeUsdt: openFeeUsdt + estCloseFee,
      netPnlUsdt: 0,
      roePct: 0,
      makerFeeRate,
      takerFeeRate,
      executionRole,
    };
  }

  if (params.status === 'OPEN') {
    const grossPnlUsdt =
      (params.side === 'LONG'
        ? params.markOrExitPrice - params.entryPrice
        : params.entryPrice - params.markOrExitPrice) * params.quantity;
    const estCloseFee = Math.max(0, params.markOrExitPrice * params.quantity) * takerFeeRate;
    const totalFeeUsdt = openFeeUsdt + estCloseFee;
    const netPnlUsdt = grossPnlUsdt - totalFeeUsdt;
    const roePct = params.marginUsdt > 0 ? (netPnlUsdt / params.marginUsdt) * 100 : 0;
    return {
      grossPnlUsdt,
      openFeeUsdt,
      estOrActualCloseFeeUsdt: estCloseFee,
      totalFeeUsdt,
      netPnlUsdt,
      roePct,
      makerFeeRate,
      takerFeeRate,
      executionRole,
    };
  }

  if (params.status === 'CANCELED') {
    return {
      grossPnlUsdt: 0,
      openFeeUsdt: 0,
      estOrActualCloseFeeUsdt: 0,
      totalFeeUsdt: 0,
      netPnlUsdt: 0,
      roePct: 0,
      makerFeeRate,
      takerFeeRate,
      executionRole,
    };
  }

  // Closed statuses (TP_HIT, SL_HIT, CLOSED, LIQUIDATED)
  const rawGross =
    typeof params.grossPnlUsdt === 'number' && Number.isFinite(params.grossPnlUsdt)
      ? params.grossPnlUsdt
      : params.status === 'LIQUIDATED'
        ? -Math.abs(params.marginUsdt)
        : (params.side === 'LONG'
            ? params.markOrExitPrice - params.entryPrice
            : params.entryPrice - params.markOrExitPrice) * params.quantity;

  const actualCloseFee =
    typeof params.closeFeeUsdt === 'number' && Number.isFinite(params.closeFeeUsdt)
      ? params.closeFeeUsdt
      : Math.max(0, params.markOrExitPrice * params.quantity) * takerFeeRate;

  const totalFeeUsdt =
    typeof params.totalFeeUsdt === 'number' && Number.isFinite(params.totalFeeUsdt)
      ? params.totalFeeUsdt
      : openFeeUsdt + actualCloseFee;

  const netPnlUsdt =
    typeof params.realizedPnl === 'number' && Number.isFinite(params.realizedPnl)
      ? typeof params.totalFeeUsdt === 'number'
        ? params.realizedPnl
        : params.status === 'LIQUIDATED'
          ? params.realizedPnl
          : params.realizedPnl - totalFeeUsdt
      : rawGross - totalFeeUsdt;

  const roePct = params.marginUsdt > 0 ? (netPnlUsdt / params.marginUsdt) * 100 : 0;

  return {
    grossPnlUsdt: rawGross,
    openFeeUsdt,
    estOrActualCloseFeeUsdt: actualCloseFee,
    totalFeeUsdt,
    netPnlUsdt,
    roePct,
    makerFeeRate,
    takerFeeRate,
    executionRole,
  };
}

export function calcTargetOutcome(params: {
  targetPrice: number;
  entryPrice: number;
  quantity: number;
  marginUsdt: number;
  side: 'LONG' | 'SHORT';
  openFeeUsdt: number;
  takerFeeRate: number;
}): {
  valid: boolean;
  priceMovePct: number;
  grossPnlUsdt: number;
  netPnlUsdt: number;
  roePct: number;
} {
  const { targetPrice, entryPrice, quantity, marginUsdt, side, openFeeUsdt, takerFeeRate } = params;
  if (!targetPrice || targetPrice <= 0 || !entryPrice || entryPrice <= 0 || quantity <= 0) {
    return { valid: false, priceMovePct: 0, grossPnlUsdt: 0, netPnlUsdt: 0, roePct: 0 };
  }
  const priceMovePct =
    side === 'LONG'
      ? ((targetPrice - entryPrice) / entryPrice) * 100
      : ((entryPrice - targetPrice) / entryPrice) * 100;
  const grossPnlUsdt =
    (side === 'LONG' ? targetPrice - entryPrice : entryPrice - targetPrice) * quantity;
  const closeFee = targetPrice * quantity * takerFeeRate;
  const netPnlUsdt = grossPnlUsdt - openFeeUsdt - closeFee;
  const roePct = marginUsdt > 0 ? (netPnlUsdt / marginUsdt) * 100 : 0;
  return {
    valid: true,
    priceMovePct,
    grossPnlUsdt,
    netPnlUsdt,
    roePct,
  };
}

