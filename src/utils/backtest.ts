import type {
  BacktestResult,
  BacktestStrategyId,
  BacktestTrade,
  Candle,
} from '../types/trading';
import {
  calculateATRArray,
  calculateBollingerBands,
  calculateEMAArray,
  calculateRSIArray,
} from './indicators';

export function runHistoricalBacktest(
  candles: Candle[],
  strategyId: BacktestStrategyId,
  options: {
    initialEquity: number;
    riskPercent: number;
    slAtrMult: number;
    tpAtrMult: number;
  }
): BacktestResult {
  const { initialEquity, riskPercent, slAtrMult, tpAtrMult } = options;
  if (candles.length < 60) {
    return {
      strategyId,
      candlesTested: candles.length,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      netReturnPct: 0,
      finalEquityUsdt: initialEquity,
      equityCurve: candles.map((c) => ({ time: c.time, equity: initialEquity })),
      trades: [],
    };
  }

  const closes = candles.map((c) => c.close);
  const ema20 = calculateEMAArray(closes, 20);
  const ema50 = calculateEMAArray(closes, 50);
  const rsi14 = calculateRSIArray(closes, 14);
  const atr14 = calculateATRArray(candles, 14);

  let equity = initialEquity;
  let peakEquity = initialEquity;
  let maxDrawdownPct = 0;

  const equityCurve: { time: number; equity: number }[] = [];
  const trades: BacktestTrade[] = [];

  let activePos: {
    side: 'LONG' | 'SHORT';
    entryTime: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    qty: number;
  } | null = null;

  for (let i = 52; i < candles.length; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];

    // Check active trade exit on current bar
    if (activePos) {
      let exitPrice: number | null = null;
      let exitReason: 'TP' | 'SL' | null = null;

      if (activePos.side === 'LONG') {
        if (bar.low <= activePos.stopLoss) {
          exitPrice = activePos.stopLoss;
          exitReason = 'SL';
        } else if (bar.high >= activePos.takeProfit) {
          exitPrice = activePos.takeProfit;
          exitReason = 'TP';
        }
      } else {
        if (bar.high >= activePos.stopLoss) {
          exitPrice = activePos.stopLoss;
          exitReason = 'SL';
        } else if (bar.low <= activePos.takeProfit) {
          exitPrice = activePos.takeProfit;
          exitReason = 'TP';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const rawPnl =
          (activePos.side === 'LONG'
            ? exitPrice - activePos.entryPrice
            : activePos.entryPrice - exitPrice) * activePos.qty;
        // Deduct realistic 0.055% taker fee x 2 sides
        const fee = (activePos.entryPrice + exitPrice) * activePos.qty * 0.00055;
        const netPnl = rawPnl - fee;
        const prevEquity = equity;
        equity = Math.max(0, equity + netPnl);

        trades.push({
          id: trades.length + 1,
          side: activePos.side,
          entryTime: activePos.entryTime,
          exitTime: bar.time,
          entryPrice: activePos.entryPrice,
          exitPrice,
          pnlUsdt: netPnl,
          returnPct: prevEquity > 0 ? (netPnl / prevEquity) * 100 : 0,
          exitReason,
        });
        activePos = null;
      }
    }

    // Evaluate entry signal if flat
    if (!activePos && equity > 10) {
      const e20 = ema20[i];
      const e20Prev = ema20[i - 1];
      const e50 = ema50[i];
      const e50Prev = ema50[i - 1];
      const rsi = rsi14[i];
      const atr = atr14[i];

      if (
        e20 !== null &&
        e20Prev !== null &&
        e50 !== null &&
        e50Prev !== null &&
        rsi !== null &&
        atr !== null &&
        atr > 0
      ) {
        let signal: 'LONG' | 'SHORT' | null = null;

        if (strategyId === 'EMA_CROSS_RSI') {
          if (e20Prev <= e50Prev && e20 > e50 && rsi >= 48 && rsi <= 72) {
            signal = 'LONG';
          } else if (e20Prev >= e50Prev && e20 < e50 && rsi <= 52 && rsi >= 28) {
            signal = 'SHORT';
          }
        } else if (strategyId === 'TREND_PULLBACK') {
          if (bar.close > e50 && prev.low <= e20Prev && bar.close > e20 && rsi > 45 && rsi < 68) {
            signal = 'LONG';
          } else if (
            bar.close < e50 &&
            prev.high >= e20Prev &&
            bar.close < e20 &&
            rsi < 55 &&
            rsi > 32
          ) {
            signal = 'SHORT';
          }
        } else if (strategyId === 'BB_MEAN_REVERSION') {
          const bb = calculateBollingerBands(closes.slice(0, i + 1), 20, 2);
          if (bb.lower !== null && bb.upper !== null) {
            if (prev.close <= bb.lower && bar.close > bb.lower && rsi < 38) {
              signal = 'LONG';
            } else if (prev.close >= bb.upper && bar.close < bb.upper && rsi > 62) {
              signal = 'SHORT';
            }
          }
        }

        if (signal) {
          const slDist = atr * slAtrMult;
          const tpDist = atr * tpAtrMult;
          const riskUsdt = (equity * riskPercent) / 100;
          const qty = slDist > 0 ? riskUsdt / slDist : 0;

          if (qty > 0) {
            activePos = {
              side: signal,
              entryTime: bar.time,
              entryPrice: bar.close,
              stopLoss: signal === 'LONG' ? bar.close - slDist : bar.close + slDist,
              takeProfit: signal === 'LONG' ? bar.close + tpDist : bar.close - tpDist,
              qty,
            };
          }
        }
      }
    }

    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    equityCurve.push({ time: bar.time, equity });
  }

  // Mark-to-market close at end if position still open
  if (activePos) {
    const lastBar = candles[candles.length - 1];
    const rawPnl =
      (activePos.side === 'LONG'
        ? lastBar.close - activePos.entryPrice
        : activePos.entryPrice - lastBar.close) * activePos.qty;
    const prevEquity = equity;
    equity = Math.max(0, equity + rawPnl);
    trades.push({
      id: trades.length + 1,
      side: activePos.side,
      entryTime: activePos.entryTime,
      exitTime: lastBar.time,
      entryPrice: activePos.entryPrice,
      exitPrice: lastBar.close,
      pnlUsdt: rawPnl,
      returnPct: prevEquity > 0 ? (rawPnl / prevEquity) * 100 : 0,
      exitReason: 'END',
    });
    if (equityCurve.length > 0) {
      equityCurve[equityCurve.length - 1] = { time: lastBar.time, equity };
    }
  }

  const wins = trades.filter((t) => t.pnlUsdt > 0).length;
  const losses = trades.filter((t) => t.pnlUsdt <= 0).length;
  const grossProfit = trades.filter((t) => t.pnlUsdt > 0).reduce((a, b) => a + b.pnlUsdt, 0);
  const grossLoss = Math.abs(
    trades.filter((t) => t.pnlUsdt < 0).reduce((a, b) => a + b.pnlUsdt, 0)
  );
  const profitFactor = grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0;

  return {
    strategyId,
    candlesTested: candles.length,
    totalTrades: trades.length,
    wins,
    losses,
    winRatePct: trades.length > 0 ? (wins / trades.length) * 100 : 0,
    profitFactor,
    maxDrawdownPct,
    netReturnPct: initialEquity > 0 ? ((equity - initialEquity) / initialEquity) * 100 : 0,
    finalEquityUsdt: equity,
    equityCurve,
    trades: trades.slice().reverse(),
  };
}
