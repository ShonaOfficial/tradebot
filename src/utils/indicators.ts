import type { Candle, IndicatorSnapshot } from '../types/trading';

export function calculateEMAArray(values: number[], period: number): (number | null)[] {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const result: (number | null)[] = new Array(values.length).fill(null);

  if (values.length < period) {
    return result;
  }

  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += values[i];
  }
  let ema = sum / period;
  result[period - 1] = ema;

  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    result[i] = ema;
  }

  return result;
}

export function calculateRSI(closes: number[], period = 14): number | null {
  if (closes.length <= period) return null;

  let gains = 0;
  let losses = 0;

  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function calculateATR(candles: Candle[], period = 14): number | null {
  if (candles.length <= period) return null;

  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    const tr = Math.max(
      curr.high - curr.low,
      Math.abs(curr.high - prev.close),
      Math.abs(curr.low - prev.close)
    );
    trs.push(tr);
  }

  if (trs.length < period) return null;
  let atr = trs.slice(0, period).reduce((acc, v) => acc + v, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

export function calculateBollingerBands(
  closes: number[],
  period = 20,
  stdDevMultiplier = 2
): { upper: number | null; middle: number | null; lower: number | null } {
  if (closes.length < period) {
    return { upper: null, middle: null, lower: null };
  }
  const slice = closes.slice(-period);
  const mean = slice.reduce((acc, v) => acc + v, 0) / period;
  const variance = slice.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / period;
  const stdDev = Math.sqrt(variance);
  return {
    upper: mean + stdDevMultiplier * stdDev,
    middle: mean,
    lower: mean - stdDevMultiplier * stdDev,
  };
}

export function calculateRSIArray(closes: number[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(closes.length).fill(null);
  if (closes.length <= period) return result;

  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gains += diff;
    else losses -= diff;
  }

  let avgGain = gains / period;
  let avgLoss = losses / period;
  result[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    result[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }

  return result;
}

export function calculateMACDArray(closes: number[]): {
  macd: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
} {
  const len = closes.length;
  const macd: (number | null)[] = new Array(len).fill(null);
  const signal: (number | null)[] = new Array(len).fill(null);
  const histogram: (number | null)[] = new Array(len).fill(null);

  if (len < 35) return { macd, signal, histogram };

  const ema12 = calculateEMAArray(closes, 12);
  const ema26 = calculateEMAArray(closes, 26);

  const validMacdVals: number[] = [];
  const validIndices: number[] = [];

  for (let i = 0; i < len; i++) {
    if (ema12[i] !== null && ema26[i] !== null) {
      const val = (ema12[i] as number) - (ema26[i] as number);
      macd[i] = val;
      validMacdVals.push(val);
      validIndices.push(i);
    }
  }

  const sigVals = calculateEMAArray(validMacdVals, 9);
  for (let j = 0; j < validIndices.length; j++) {
    const idx = validIndices[j];
    const sig = sigVals[j];
    if (sig !== null && macd[idx] !== null) {
      signal[idx] = sig;
      histogram[idx] = (macd[idx] as number) - sig;
    }
  }

  return { macd, signal, histogram };
}

export function calculateATRArray(candles: Candle[], period = 14): (number | null)[] {
  const result: (number | null)[] = new Array(candles.length).fill(null);
  if (candles.length <= period) return result;

  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    trs.push(
      Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      )
    );
  }

  let atr = trs.slice(1, period + 1).reduce((a, b) => a + b, 0) / period;
  result[period] = atr;

  for (let i = period + 1; i < candles.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    result[i] = atr;
  }

  return result;
}

export function calculateMACD(closes: number[]): {
  macdLine: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
} {
  if (closes.length < 35) {
    return { macdLine: null, macdSignal: null, macdHistogram: null };
  }
  const ema12 = calculateEMAArray(closes, 12);
  const ema26 = calculateEMAArray(closes, 26);

  const macdSeries: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    const fast = ema12[i];
    const slow = ema26[i];
    if (fast !== null && slow !== null) {
      macdSeries.push(fast - slow);
    }
  }

  if (macdSeries.length < 9) {
    return { macdLine: null, macdSignal: null, macdHistogram: null };
  }

  const signalSeries = calculateEMAArray(macdSeries, 9);
  const lastMacd = macdSeries[macdSeries.length - 1];
  const lastSignal = signalSeries[signalSeries.length - 1];

  if (lastSignal === null) {
    return { macdLine: lastMacd, macdSignal: null, macdHistogram: null };
  }

  return {
    macdLine: lastMacd,
    macdSignal: lastSignal,
    macdHistogram: lastMacd - lastSignal,
  };
}

export function findSupportResistance(candles: Candle[], currentPrice: number): {
  nearestSupport: number | null;
  nearestResistance: number | null;
} {
  if (candles.length < 15) {
    return { nearestSupport: null, nearestResistance: null };
  }

  const recent = candles.slice(-120);
  const swingLows: number[] = [];
  const swingHighs: number[] = [];

  for (let i = 3; i < recent.length - 3; i++) {
    const low = recent[i].low;
    const high = recent[i].high;
    const isSwingLow =
      low <= recent[i - 1].low &&
      low <= recent[i - 2].low &&
      low <= recent[i - 3].low &&
      low <= recent[i + 1].low &&
      low <= recent[i + 2].low &&
      low <= recent[i + 3].low;
    const isSwingHigh =
      high >= recent[i - 1].high &&
      high >= recent[i - 2].high &&
      high >= recent[i - 3].high &&
      high >= recent[i + 1].high &&
      high >= recent[i + 2].high &&
      high >= recent[i + 3].high;

    if (isSwingLow) swingLows.push(low);
    if (isSwingHigh) swingHighs.push(high);
  }

  const supportsBelow = swingLows.filter((l) => l < currentPrice).sort((a, b) => b - a);
  const resistancesAbove = swingHighs.filter((h) => h > currentPrice).sort((a, b) => a - b);

  const fallbackSupport = Math.min(...recent.slice(-30).map((c) => c.low));
  const fallbackResistance = Math.max(...recent.slice(-30).map((c) => c.high));

  return {
    nearestSupport: supportsBelow[0] ?? (fallbackSupport < currentPrice ? fallbackSupport : null),
    nearestResistance:
      resistancesAbove[0] ?? (fallbackResistance > currentPrice ? fallbackResistance : null),
  };
}

export function computeIndicatorSnapshot(candles: Candle[]): IndicatorSnapshot {
  if (candles.length === 0) {
    return {
      ema20: null,
      ema50: null,
      ema200: null,
      rsi14: null,
      macdLine: null,
      macdSignal: null,
      macdHistogram: null,
      atr14: null,
      atrPct: null,
      bbUpper: null,
      bbMiddle: null,
      bbLower: null,
      nearestSupport: null,
      nearestResistance: null,
      emaAlignment: 'MIXED',
      volumeSma20: null,
      volumeRatio: null,
      buyVolumeSharePct: null,
      obvTrend: 'NEUTRAL',
      volumeVerdict: 'NORMAL',
    };
  }

  const closes = candles.map((c) => c.close);
  const lastPrice = closes[closes.length - 1];

  const ema20Arr = calculateEMAArray(closes, 20);
  const ema50Arr = calculateEMAArray(closes, 50);
  const ema200Arr = calculateEMAArray(closes, 200);

  const ema20 = ema20Arr[ema20Arr.length - 1] ?? null;
  const ema50 = ema50Arr[ema50Arr.length - 1] ?? null;
  const ema200 = ema200Arr[ema200Arr.length - 1] ?? null;

  const rsi14 = calculateRSI(closes, 14);
  const atr14 = calculateATR(candles, 14);
  const atrPct = atr14 !== null && lastPrice > 0 ? (atr14 / lastPrice) * 100 : null;
  const bb = calculateBollingerBands(closes, 20, 2);
  const macd = calculateMACD(closes);
  const sr = findSupportResistance(candles, lastPrice);

  // Volume Trend Analysis (Volume SMA20, recent 5-bar expansion ratio, bullish vs bearish volume share, OBV slope)
  const volSlice20 = candles.slice(-20);
  const volSum20 = volSlice20.reduce((sum, c) => sum + (c.volume || 0), 0);
  const volumeSma20 = volSlice20.length > 0 ? volSum20 / volSlice20.length : null;
  const recentVolSlice = candles.slice(-5);
  const recentVolAvg =
    recentVolSlice.length > 0
      ? recentVolSlice.reduce((sum, c) => sum + (c.volume || 0), 0) / recentVolSlice.length
      : 0;
  const volumeRatio =
    volumeSma20 && volumeSma20 > 0 ? Number((recentVolAvg / volumeSma20).toFixed(2)) : null;

  let bullVol = 0;
  let bearVol = 0;
  for (const c of volSlice20) {
    const v = c.volume || 0;
    if (c.close >= c.open) bullVol += v;
    else bearVol += v;
  }
  const totalDirVol = bullVol + bearVol;
  const buyVolumeSharePct =
    totalDirVol > 0 ? Number(((bullVol / totalDirVol) * 100).toFixed(1)) : 50;

  let obv = 0;
  const obvSeries: number[] = [0];
  for (let i = 1; i < candles.length; i++) {
    const v = candles[i].volume || 0;
    if (candles[i].close > candles[i - 1].close) obv += v;
    else if (candles[i].close < candles[i - 1].close) obv -= v;
    obvSeries.push(obv);
  }
  const obvRecent = obvSeries.slice(-10);
  const obvPrev = obvSeries.slice(-20, -10);
  let obvTrend: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL' = 'NEUTRAL';
  if (obvRecent.length >= 5 && obvPrev.length >= 5 && volumeSma20 && volumeSma20 > 0) {
    const avgRecentObv = obvRecent.reduce((a, b) => a + b, 0) / obvRecent.length;
    const avgPrevObv = obvPrev.reduce((a, b) => a + b, 0) / obvPrev.length;
    const obvDelta = avgRecentObv - avgPrevObv;
    if (obvDelta > volumeSma20 * 1.2) obvTrend = 'ACCUMULATION';
    else if (obvDelta < -volumeSma20 * 1.2) obvTrend = 'DISTRIBUTION';
  }

  let volumeVerdict: 'SURGE' | 'EXPANDING' | 'NORMAL' | 'WEAK' = 'NORMAL';
  if (volumeRatio !== null) {
    if (volumeRatio >= 1.65) volumeVerdict = 'SURGE';
    else if (volumeRatio >= 1.15) volumeVerdict = 'EXPANDING';
    else if (volumeRatio < 0.78) volumeVerdict = 'WEAK';
  }

  let emaAlignment: 'BULLISH_STACK' | 'BEARISH_STACK' | 'MIXED' = 'MIXED';
  if (ema20 !== null && ema50 !== null) {
    if (lastPrice > ema20 && ema20 > ema50 && (ema200 === null || ema50 > ema200)) {
      emaAlignment = 'BULLISH_STACK';
    } else if (lastPrice < ema20 && ema20 < ema50 && (ema200 === null || ema50 < ema200)) {
      emaAlignment = 'BEARISH_STACK';
    }
  }

  return {
    ema20,
    ema50,
    ema200,
    rsi14,
    macdLine: macd.macdLine,
    macdSignal: macd.macdSignal,
    macdHistogram: macd.macdHistogram,
    atr14,
    atrPct,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    nearestSupport: sr.nearestSupport,
    nearestResistance: sr.nearestResistance,
    emaAlignment,
    volumeSma20,
    volumeRatio,
    buyVolumeSharePct,
    obvTrend,
    volumeVerdict,
  };
}

export function formatPrice(price: number | null | undefined, tickSize?: number): string {
  if (price === null || price === undefined || Number.isNaN(price)) return '—';
  let decimals = 2;
  if (tickSize && tickSize > 0) {
    const tickStr = tickSize.toString();
    if (tickStr.includes('.')) {
      decimals = tickStr.split('.')[1].length;
    } else if (tickStr.includes('e-')) {
      decimals = parseInt(tickStr.split('e-')[1], 10);
    } else {
      decimals = 0;
    }
  } else {
    if (price >= 1000) decimals = 2;
    else if (price >= 10) decimals = 3;
    else if (price >= 1) decimals = 4;
    else if (price >= 0.01) decimals = 5;
    else decimals = 6;
  }
  return price.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 8),
    maximumFractionDigits: Math.min(decimals, 8),
  });
}

function trunc2(n: number): string {
  const truncated = Math.trunc(n * 100) / 100;
  return truncated.toFixed(2);
}

export function formatCompactNumber(num: number | null | undefined): string {
  if (num === null || num === undefined || Number.isNaN(num)) return '—';
  if (num >= 1_000_000_000) return `${trunc2(num / 1_000_000_000)}B`;
  if (num >= 1_000_000) return `${trunc2(num / 1_000_000)}M`;
  if (num >= 1_000) return `${trunc2(num / 1_000)}K`;
  return trunc2(num);
}
