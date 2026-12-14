import type { Candle, TradingViewAiSignals } from '../types/trading';

/**
 * Pure TypeScript quantitative implementation of the top TradingView AI/ML scripts
 * (https://id.tradingview.com/scripts/ai/):
 * 1. Machine Learning: Lorentzian Classification (k-Nearest Neighbors with Lorentzian Distance)
 * 2. SuperTrend AI Clustering (1D K-Means performance-clustered adaptive ATR SuperTrend)
 * 3. Nadaraya-Watson Rational Quadratic Kernel Regression
 * 4. Smart Money Concepts (BOS/CHoCH, Unmitigated Order Blocks, Active Fair Value Gaps)
 * 5. K-Means Volatility & ADX Regime Filter
 */

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function computeRsiSeries(closes: number[], period = 14): number[] {
  const n = closes.length;
  const out = new Array<number>(n).fill(50);
  if (n <= period) return out;

  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) avgGain += d;
    else avgLoss += -d;
  }
  avgGain /= period;
  avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function computeEmaSeries(values: number[], period: number): number[] {
  const n = values.length;
  const out = new Array<number>(n).fill(values[0] ?? 0);
  if (n === 0) return out;
  const k = 2 / (period + 1);
  let prev = values[0];
  out[0] = prev;
  for (let i = 1; i < n; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function computeCciSeries(candles: Candle[], period = 20): number[] {
  const n = candles.length;
  const out = new Array<number>(n).fill(0);
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  for (let i = period - 1; i < n; i++) {
    let sum = 0;
    for (let j = i - period + 1; j <= i; j++) sum += tp[j];
    const mean = sum / period;
    let mad = 0;
    for (let j = i - period + 1; j <= i; j++) mad += Math.abs(tp[j] - mean);
    mad /= period;
    out[i] = mad > 1e-12 ? (tp[i] - mean) / (0.015 * mad) : 0;
  }
  return out;
}

function computeWaveTrendSeries(candles: Candle[], chLen = 10, avgLen = 11): number[] {
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const esa = computeEmaSeries(tp, chLen);
  const absDiff = tp.map((v, i) => Math.abs(v - esa[i]));
  const d = computeEmaSeries(absDiff, chLen);
  const ci = tp.map((v, i) => (d[i] > 1e-12 ? (v - esa[i]) / (0.015 * d[i]) : 0));
  return computeEmaSeries(ci, avgLen);
}

function computeAtrAndAdxSeries(candles: Candle[], period = 14): { atr: number[]; adx: number[] } {
  const n = candles.length;
  const atr = new Array<number>(n).fill(0);
  const adx = new Array<number>(n).fill(18);
  if (n < 2) return { atr, adx };

  const tr = new Array<number>(n).fill(0);
  const plusDm = new Array<number>(n).fill(0);
  const minusDm = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const prevC = candles[i - 1].close;
    const upMove = h - candles[i - 1].high;
    const downMove = candles[i - 1].low - l;

    tr[i] = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    plusDm[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[i] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  let smoothTr = 0;
  let smoothPlus = 0;
  let smoothMinus = 0;
  const dx = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    if (i <= period) {
      smoothTr += tr[i];
      smoothPlus += plusDm[i];
      smoothMinus += minusDm[i];
      if (i === period) {
        atr[i] = smoothTr / period;
        const pDi = smoothTr > 0 ? (100 * smoothPlus) / smoothTr : 0;
        const mDi = smoothTr > 0 ? (100 * smoothMinus) / smoothTr : 0;
        dx[i] = pDi + mDi > 0 ? (100 * Math.abs(pDi - mDi)) / (pDi + mDi) : 0;
      }
    } else {
      smoothTr = smoothTr - smoothTr / period + tr[i];
      smoothPlus = smoothPlus - smoothPlus / period + plusDm[i];
      smoothMinus = smoothMinus - smoothMinus / period + minusDm[i];
      atr[i] = smoothTr / period;
      const pDi = smoothTr > 0 ? (100 * smoothPlus) / smoothTr : 0;
      const mDi = smoothTr > 0 ? (100 * smoothMinus) / smoothTr : 0;
      dx[i] = pDi + mDi > 0 ? (100 * Math.abs(pDi - mDi)) / (pDi + mDi) : 0;
    }
  }

  let adxAcc = 0;
  for (let i = period; i < n; i++) {
    if (i < period * 2) {
      adxAcc += dx[i];
      adx[i] = adxAcc / (i - period + 1);
    } else {
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    }
  }
  return { atr, adx };
}

/**
 * 1. Machine Learning: Lorentzian Classification (k-Nearest Neighbors using Lorentzian Distance)
 */
function runLorentzianKnn(
  candles: Candle[],
  rsi: number[],
  wt: number[],
  cci: number[],
  adx: number[]
) {
  const n = candles.length;
  const horizon = 4; // evaluate 4-bar forward direction
  const k = 8;
  const lastIdx = n - 1;

  if (n < 35) {
    return {
      score: 0,
      maxScore: k,
      bias: 'NEUTRAL' as const,
      neighborWinRatePct: 50,
      matchedNeighbors: 0,
    };
  }

  // Normalize features to [0, 1] comparable to TradingView jdehorty Lorentzian Classification
  const featAt = (i: number): [number, number, number, number] => [
    clamp(rsi[i] / 100, 0, 1),
    clamp((wt[i] + 80) / 160, 0, 1),
    clamp((cci[i] + 200) / 400, 0, 1),
    clamp(adx[i] / 60, 0, 1),
  ];

  const cur = featAt(lastIdx);
  const candidates: { dist: number; label: number }[] = [];

  // Stride of 2 avoids adjacent bar autocorrelation; stop before lastIdx - horizon so label is known
  const startIdx = Math.max(20, lastIdx - 180);
  const endIdx = lastIdx - horizon - 1;

  for (let i = startIdx; i <= endIdx; i += 2) {
    const hist = featAt(i);
    // Lorentzian Distance: sum(ln(1 + |x_i - y_i|))
    const dist =
      Math.log(1 + Math.abs(cur[0] - hist[0])) +
      Math.log(1 + Math.abs(cur[1] - hist[1])) +
      Math.log(1 + Math.abs(cur[2] - hist[2])) +
      Math.log(1 + Math.abs(cur[3] - hist[3]));

    const futureClose = candles[i + horizon].close;
    const baseClose = candles[i].close;
    const pctMove = baseClose > 0 ? ((futureClose - baseClose) / baseClose) * 100 : 0;
    const label = pctMove > 0.08 ? 1 : pctMove < -0.08 ? -1 : 0;

    if (label !== 0) {
      candidates.push({ dist, label });
    }
  }

  candidates.sort((a, b) => a.dist - b.dist);
  const nearest = candidates.slice(0, k);
  const score = nearest.reduce((sum, item) => sum + item.label, 0);
  const matchedNeighbors = nearest.length;

  const dominantCount =
    score >= 0
      ? nearest.filter((x) => x.label > 0).length
      : nearest.filter((x) => x.label < 0).length;
  const neighborWinRatePct =
    matchedNeighbors > 0 ? Math.round((dominantCount / matchedNeighbors) * 100) : 50;

  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    score >= 2 ? 'BULLISH' : score <= -2 ? 'BEARISH' : 'NEUTRAL';

  return {
    score,
    maxScore: k,
    bias,
    neighborWinRatePct,
    matchedNeighbors,
  };
}

/**
 * 2. SuperTrend AI Clustering (1D K-Means clustering across adaptive ATR factors)
 */
function runSuperTrendAiClustering(candles: Candle[], atr: number[]) {
  const n = candles.length;
  const factors = [1.5, 2.0, 2.5, 3.0, 3.5];

  if (n < 25) {
    const px = candles[n - 1]?.close || 0;
    return {
      trend: 'BULLISH' as const,
      optimalFactor: 2.5,
      trailingStop: px,
      performanceIndex: 50,
      clusterLabel: 'Average' as const,
    };
  }

  interface FactorRun {
    factor: number;
    perf: number;
    lastTrend: 'BULLISH' | 'BEARISH';
    lastStop: number;
  }

  const runs: FactorRun[] = factors.map((factor) => {
    let upperBand = candles[0].close;
    let lowerBand = candles[0].close;
    let trend = 1; // 1 = bullish, -1 = bearish
    let perf = 0;
    let outputStop = candles[0].close;

    for (let i = 15; i < n; i++) {
      const hl2 = (candles[i].high + candles[i].low) / 2;
      const curAtr = atr[i] > 0 ? atr[i] : candles[i].close * 0.01;
      const basicUpper = hl2 + factor * curAtr;
      const basicLower = hl2 - factor * curAtr;

      if (i === 15) {
        upperBand = basicUpper;
        lowerBand = basicLower;
      } else {
        upperBand =
          basicUpper < upperBand || candles[i - 1].close > upperBand ? basicUpper : upperBand;
        lowerBand =
          basicLower > lowerBand || candles[i - 1].close < lowerBand ? basicLower : lowerBand;
      }

      const prevTrend = trend;
      if (candles[i].close > upperBand) trend = 1;
      else if (candles[i].close < lowerBand) trend = -1;

      const delta = candles[i].close - candles[i - 1].close;
      const normDelta = curAtr > 0 ? delta / curAtr : 0;
      // Exponentially weighted trend capture performance (LuxAlgo-style perf memory)
      perf = perf * 0.9 + normDelta * prevTrend;
      outputStop = trend === 1 ? lowerBand : upperBand;
    }

    return {
      factor,
      perf,
      lastTrend: trend === 1 ? 'BULLISH' : 'BEARISH',
      lastStop: outputStop,
    };
  });

  // 1D K-Means clustering into 3 performance tiers (Worst / Average / Best)
  const sorted = [...runs].sort((a, b) => a.perf - b.perf);
  let cWorst = sorted[0].perf;
  let cAvg = sorted[Math.floor(sorted.length / 2)].perf;
  let cBest = sorted[sorted.length - 1].perf;

  for (let iter = 0; iter < 5; iter++) {
    const gWorst: number[] = [];
    const gAvg: number[] = [];
    const gBest: number[] = [];
    for (const r of runs) {
      const dW = Math.abs(r.perf - cWorst);
      const dA = Math.abs(r.perf - cAvg);
      const dB = Math.abs(r.perf - cBest);
      if (dB <= dA && dB <= dW) gBest.push(r.perf);
      else if (dA <= dW) gAvg.push(r.perf);
      else gWorst.push(r.perf);
    }
    if (gWorst.length > 0) cWorst = gWorst.reduce((a, b) => a + b, 0) / gWorst.length;
    if (gAvg.length > 0) cAvg = gAvg.reduce((a, b) => a + b, 0) / gAvg.length;
    if (gBest.length > 0) cBest = gBest.reduce((a, b) => a + b, 0) / gBest.length;
  }

  // Pick the Best cluster centroid (highest performing adaptive SuperTrend factors)
  const bestClusterRuns = runs.filter(
    (r) => Math.abs(r.perf - cBest) <= Math.abs(r.perf - cAvg)
  );
  const chosenPool = bestClusterRuns.length > 0 ? bestClusterRuns : [sorted[sorted.length - 1]];
  const optimalFactor = Number(
    (chosenPool.reduce((s, r) => s + r.factor, 0) / chosenPool.length).toFixed(2)
  );

  // Pick representative run closest to optimalFactor
  const rep = runs.reduce((best, cur) =>
    Math.abs(cur.factor - optimalFactor) < Math.abs(best.factor - optimalFactor) ? cur : best
  );

  const perfRange = Math.max(0.5, cBest - cWorst);
  const perfScore = clamp(Math.round(50 + ((rep.perf - cAvg) / perfRange) * 45 + (rep.perf > 0 ? 10 : -10)), 15, 96);

  return {
    trend: rep.lastTrend,
    optimalFactor,
    trailingStop: rep.lastStop,
    performanceIndex: perfScore,
    clusterLabel: perfScore >= 62 ? ('Best' as const) : perfScore >= 42 ? ('Average' as const) : ('Weak' as const),
  };
}

/**
 * 3. Nadaraya-Watson Rational Quadratic Kernel Regression (non-repainting trailing window)
 */
function runRationalQuadraticKernel(candles: Candle[], lookback = 24, alpha = 8, h = 8) {
  const n = candles.length;
  if (n < 10) {
    const px = candles[n - 1]?.close || 0;
    return {
      value: px,
      slope: 'FLAT' as const,
      pricePosition: 'AT_KERNEL' as const,
      distancePct: 0,
    };
  }

  const evalAt = (endIdx: number): number => {
    let weightedSum = 0;
    let totalWeight = 0;
    const start = Math.max(0, endIdx - lookback);
    for (let i = start; i <= endIdx; i++) {
      const d = endIdx - i;
      const w = Math.pow(1 + (d * d) / (2 * alpha * h * h), -alpha);
      weightedSum += candles[i].close * w;
      totalWeight += w;
    }
    return totalWeight > 0 ? weightedSum / totalWeight : candles[endIdx].close;
  };

  const curVal = evalAt(n - 1);
  const prevVal = evalAt(Math.max(0, n - 3));
  const lastClose = candles[n - 1].close;

  const slopePct = prevVal > 0 ? ((curVal - prevVal) / prevVal) * 100 : 0;
  const slope: 'RISING' | 'FALLING' | 'FLAT' =
    slopePct > 0.04 ? 'RISING' : slopePct < -0.04 ? 'FALLING' : 'FLAT';

  const distancePct = curVal > 0 ? ((lastClose - curVal) / curVal) * 100 : 0;
  const pricePosition: 'ABOVE_KERNEL' | 'BELOW_KERNEL' | 'AT_KERNEL' =
    distancePct > 0.1 ? 'ABOVE_KERNEL' : distancePct < -0.1 ? 'BELOW_KERNEL' : 'AT_KERNEL';

  return {
    value: curVal,
    slope,
    pricePosition,
    distancePct: Number(distancePct.toFixed(2)),
  };
}

/**
 * 4. Smart Money Concepts (SMC): BOS/CHoCH, Unmitigated Order Blocks & Fair Value Gaps (FVG)
 */
function detectSmartMoneyFootprints(candles: Candle[], atr: number[]) {
  const n = candles.length;
  if (n < 20) {
    return {
      structureEvent: 'NEUTRAL' as const,
      bullishOrderBlock: null,
      bearishOrderBlock: null,
      activeBullishFvg: null,
      activeBearishFvg: null,
    };
  }

  const lastClose = candles[n - 1].close;
  const recent = candles.slice(-50);
  const curAtr = atr[n - 1] > 0 ? atr[n - 1] : lastClose * 0.01;

  // Detect recent swing highs & lows (window = 3)
  let lastSwingHigh = 0;
  let prevSwingHigh = 0;
  let lastSwingLow = 0;
  let prevSwingLow = 0;

  for (let i = 3; i < recent.length - 3; i++) {
    const h = recent[i].high;
    const l = recent[i].low;
    let isHigh = true;
    let isLow = true;
    for (let j = i - 3; j <= i + 3; j++) {
      if (j === i) continue;
      if (recent[j].high >= h) isHigh = false;
      if (recent[j].low <= l) isLow = false;
    }
    if (isHigh) {
      prevSwingHigh = lastSwingHigh;
      lastSwingHigh = h;
    }
    if (isLow) {
      prevSwingLow = lastSwingLow;
      lastSwingLow = l;
    }
  }

  let structureEvent: 'BOS_BULLISH' | 'BOS_BEARISH' | 'CHOCH_BULLISH' | 'CHOCH_BEARISH' | 'NEUTRAL' =
    'NEUTRAL';
  if (lastSwingHigh > 0 && lastClose > lastSwingHigh) {
    structureEvent =
      prevSwingHigh > 0 && lastSwingHigh < prevSwingHigh ? 'CHOCH_BULLISH' : 'BOS_BULLISH';
  } else if (lastSwingLow > 0 && lastClose < lastSwingLow) {
    structureEvent =
      prevSwingLow > 0 && lastSwingLow > prevSwingLow ? 'CHOCH_BEARISH' : 'BOS_BEARISH';
  }

  // Detect latest unmitigated Bullish & Bearish Order Blocks
  let bullishOrderBlock: { low: number; high: number; mid: number } | null = null;
  let bearishOrderBlock: { low: number; high: number; mid: number } | null = null;

  for (let i = recent.length - 3; i >= 2; i--) {
    const c = recent[i];
    const next1 = recent[i + 1];
    const next2 = recent[i + 2];

    // Bullish OB: bearish candle followed by strong bullish displacement >= 1.15x ATR
    if (
      !bullishOrderBlock &&
      c.close < c.open &&
      next1.close > next1.open &&
      next2.close - c.low >= curAtr * 1.15 &&
      c.high < lastClose * 1.002
    ) {
      // Ensure not already swept deeply below low
      const violated = recent.slice(i + 1).some((bar) => bar.close < c.low);
      if (!violated) {
        bullishOrderBlock = {
          low: c.low,
          high: c.high,
          mid: (c.low + c.high) / 2,
        };
      }
    }

    // Bearish OB: bullish candle followed by strong bearish displacement >= 1.15x ATR
    if (
      !bearishOrderBlock &&
      c.close > c.open &&
      next1.close < next1.open &&
      c.high - next2.close >= curAtr * 1.15 &&
      c.low > lastClose * 0.998
    ) {
      const violated = recent.slice(i + 1).some((bar) => bar.close > c.high);
      if (!violated) {
        bearishOrderBlock = {
          low: c.low,
          high: c.high,
          mid: (c.low + c.high) / 2,
        };
      }
    }

    if (bullishOrderBlock && bearishOrderBlock) break;
  }

  // Detect latest unmitigated Fair Value Gaps (FVG)
  let activeBullishFvg: { low: number; high: number; mid: number } | null = null;
  let activeBearishFvg: { low: number; high: number; mid: number } | null = null;

  for (let i = recent.length - 1; i >= 2; i--) {
    const c0 = recent[i - 2];
    const c2 = recent[i];

    if (!activeBullishFvg && c2.low > c0.high && c2.low - c0.high >= curAtr * 0.15) {
      const gapLow = c0.high;
      const gapHigh = c2.low;
      const filled = recent.slice(i + 1).some((bar) => bar.low <= gapLow);
      if (!filled && gapHigh <= lastClose * 1.005) {
        activeBullishFvg = { low: gapLow, high: gapHigh, mid: (gapLow + gapHigh) / 2 };
      }
    }

    if (!activeBearishFvg && c2.high < c0.low && c0.low - c2.high >= curAtr * 0.15) {
      const gapLow = c2.high;
      const gapHigh = c0.low;
      const filled = recent.slice(i + 1).some((bar) => bar.high >= gapHigh);
      if (!filled && gapLow >= lastClose * 0.995) {
        activeBearishFvg = { low: gapLow, high: gapHigh, mid: (gapLow + gapHigh) / 2 };
      }
    }

    if (activeBullishFvg && activeBearishFvg) break;
  }

  return {
    structureEvent,
    bullishOrderBlock,
    bearishOrderBlock,
    activeBullishFvg,
    activeBearishFvg,
  };
}

/**
 * 5. K-Means Volatility & ADX Market Regime Classifier
 */
function classifyMarketRegime(candles: Candle[], atr: number[], adx: number[]) {
  const n = candles.length;
  const curAdx = n > 0 ? adx[n - 1] : 18;
  const curClose = n > 0 ? candles[n - 1].close : 1;
  const curAtrPct = n > 0 && curClose > 0 ? (atr[n - 1] / curClose) * 100 : 1;

  // Compare current ATR% against rolling 40-bar median ATR%
  const histAtrPcts: number[] = [];
  for (let i = Math.max(14, n - 40); i < n; i++) {
    if (candles[i].close > 0 && atr[i] > 0) {
      histAtrPcts.push((atr[i] / candles[i].close) * 100);
    }
  }
  const avgAtrPct =
    histAtrPcts.length > 0
      ? histAtrPcts.reduce((a, b) => a + b, 0) / histAtrPcts.length
      : curAtrPct;
  const volRatio = avgAtrPct > 0 ? curAtrPct / avgAtrPct : 1;

  let regime: TradingViewAiSignals['volatilityRegime'] = 'TRENDING_HEALTHY';
  let regimeLabel = 'Tren Sehat';

  if (curAdx < 17 && volRatio < 0.85) {
    regime = 'VOLATILITY_SQUEEZE';
    regimeLabel = 'Kompresi / Siap Breakout';
  } else if (curAdx < 19) {
    regime = 'RANGING_CHOP';
    regimeLabel = 'Sideways / Choppy';
  } else if (volRatio >= 1.45) {
    regime = 'TRENDING_HIGH_VOL';
    regimeLabel = 'Tren Volatilitas Tinggi';
  } else {
    regime = 'TRENDING_HEALTHY';
    regimeLabel = 'Tren Sehat Terarah';
  }

  return {
    adx14: Number(curAdx.toFixed(1)),
    regime,
    regimeLabel,
  };
}

export function computeTradingViewAiSignals(candles: Candle[]): TradingViewAiSignals {
  const clean = candles.filter(
    (c) => Number.isFinite(c.close) && c.close > 0 && Number.isFinite(c.high) && Number.isFinite(c.low)
  );
  const closes = clean.map((c) => c.close);
  const rsi = computeRsiSeries(closes, 14);
  const wt = computeWaveTrendSeries(clean, 10, 11);
  const cci = computeCciSeries(clean, 20);
  const { atr, adx } = computeAtrAndAdxSeries(clean, 14);

  const lorentzian = runLorentzianKnn(clean, rsi, wt, cci, adx);
  const superTrendAi = runSuperTrendAiClustering(clean, atr);
  const kernel = runRationalQuadraticKernel(clean, 24, 8, 8);
  const smc = detectSmartMoneyFootprints(clean, atr);
  const reg = classifyMarketRegime(clean, atr, adx);

  // Composite TradingView AI Confluence Score (-100 to +100)
  let composite = 0;
  composite += (lorentzian.score / Math.max(1, lorentzian.maxScore)) * 35;
  composite += superTrendAi.trend === 'BULLISH' ? 25 : -25;
  composite += kernel.slope === 'RISING' ? 18 : kernel.slope === 'FALLING' ? -18 : 0;
  composite += kernel.pricePosition === 'ABOVE_KERNEL' ? 7 : kernel.pricePosition === 'BELOW_KERNEL' ? -7 : 0;
  if (smc.structureEvent === 'BOS_BULLISH' || smc.structureEvent === 'CHOCH_BULLISH') composite += 15;
  else if (smc.structureEvent === 'BOS_BEARISH' || smc.structureEvent === 'CHOCH_BEARISH') composite -= 15;

  const compositeBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    composite >= 22 ? 'BULLISH' : composite <= -22 ? 'BEARISH' : 'NEUTRAL';

  return {
    lorentzian,
    superTrendAi,
    kernel,
    smc,
    adx14: reg.adx14,
    volatilityRegime: reg.regime,
    regimeLabel: reg.regimeLabel,
    compositeScore: Math.round(clamp(composite, -100, 100)),
    compositeBias,
  };
}
