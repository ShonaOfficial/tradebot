import type { AIPatternLine, Candle } from '../types/trading';
import { calculateATR, calculateRSIArray } from './indicators';

export interface SwingPivot {
  index: number;
  time: number;
  price: number;
  type: 'HIGH' | 'LOW';
}

export interface DetectedChartPattern {
  patternName: string;
  patternBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  confidenceBoost: number; // -20..+20 adjustment for bias alignment
  score: number; // 0..100 structural quality
  description: string;
  divergenceNote: string | null;
  candleSignal: string | null;
  swingHighs: SwingPivot[];
  swingLows: SwingPivot[];
  patternLines: AIPatternLine[];
}

function estimateCandleStepSeconds(candles: Candle[]): number {
  if (candles.length < 2) return 900;
  const diffs: number[] = [];
  for (let i = Math.max(1, candles.length - 12); i < candles.length; i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 900;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)] || 900;
}

export function extractSwingPivots(candles: Candle[], lookback = 3): {
  highs: SwingPivot[];
  lows: SwingPivot[];
} {
  const highs: SwingPivot[] = [];
  const lows: SwingPivot[] = [];
  if (candles.length < lookback * 2 + 1) {
    return { highs, lows };
  }

  for (let i = lookback; i < candles.length - lookback; i++) {
    let isHigh = true;
    let isLow = true;
    const curHigh = candles[i].high;
    const curLow = candles[i].low;

    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j].high > curHigh) isHigh = false;
      if (candles[j].low < curLow) isLow = false;
      if (!isHigh && !isLow) break;
    }

    if (isHigh) {
      highs.push({ index: i, time: candles[i].time, price: curHigh, type: 'HIGH' });
    }
    if (isLow) {
      lows.push({ index: i, time: candles[i].time, price: curLow, type: 'LOW' });
    }
  }

  return { highs, lows };
}

function fitLineThroughLastPivots(
  pivots: SwingPivot[],
  totalCandles: number,
  lastCandleTime: number,
  stepSec: number,
  extendBars: number
): {
  slopePerBar: number;
  slopePctPerBar: number;
  startTime: number;
  startPrice: number;
  endTime: number;
  endPrice: number;
} | null {
  if (pivots.length < 2) return null;

  // Use last 3 pivots with simple least squares for stability, anchored from first used pivot
  const used = pivots.slice(-3);
  const n = used.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;
  for (const p of used) {
    sumX += p.index;
    sumY += p.price;
    sumXY += p.index * p.price;
    sumXX += p.index * p.index;
  }

  const denom = n * sumXX - sumX * sumX;
  const slopePerBar = Math.abs(denom) > 1e-9 ? (n * sumXY - sumX * sumY) / denom : 0;
  const intercept = (sumY - slopePerBar * sumX) / n;

  const firstIdx = used[0].index;
  const startTime = used[0].time;
  const startPrice = slopePerBar * firstIdx + intercept;

  const endIdx = totalCandles - 1 + extendBars;
  const endTime = lastCandleTime + extendBars * stepSec;
  const endPrice = slopePerBar * endIdx + intercept;

  const avgPrice = sumY / n || 1;
  const slopePctPerBar = (slopePerBar / avgPrice) * 100;

  return {
    slopePerBar,
    slopePctPerBar,
    startTime,
    startPrice,
    endTime,
    endPrice,
  };
}

function detectMomentumDivergence(candles: Candle[], highs: SwingPivot[], lows: SwingPivot[]): string | null {
  if (candles.length < 30) return null;
  const closes = candles.map((c) => c.close);
  const rsiArr = calculateRSIArray(closes, 14);

  if (lows.length >= 2) {
    const l1 = lows[lows.length - 2];
    const l2 = lows[lows.length - 1];
    const rsi1 = rsiArr[l1.index];
    const rsi2 = rsiArr[l2.index];
    if (rsi1 !== null && rsi2 !== null && l2.index - l1.index >= 4) {
      if (l2.price < l1.price * 0.999 && rsi2 > rsi1 + 2.5) {
        return `Bullish RSI Divergence (Higher Low RSI ${rsi1.toFixed(1)} -> ${rsi2.toFixed(1)})`;
      }
    }
  }

  if (highs.length >= 2) {
    const h1 = highs[highs.length - 2];
    const h2 = highs[highs.length - 1];
    const rsi1 = rsiArr[h1.index];
    const rsi2 = rsiArr[h2.index];
    if (rsi1 !== null && rsi2 !== null && h2.index - h1.index >= 4) {
      if (h2.price > h1.price * 1.001 && rsi2 < rsi1 - 2.5) {
        return `Bearish RSI Divergence (Lower High RSI ${rsi1.toFixed(1)} -> ${rsi2.toFixed(1)})`;
      }
    }
  }

  return null;
}

function detectRecentCandleSignal(candles: Candle[]): string | null {
  if (candles.length < 5) return null;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];

  const lastBody = Math.abs(last.close - last.open);
  const prevBody = Math.abs(prev.close - prev.open);
  const lastRange = Math.max(last.high - last.low, 1e-12);
  const upperWick = last.high - Math.max(last.open, last.close);
  const lowerWick = Math.min(last.open, last.close) - last.low;

  // Engulfing
  if (
    prev.close < prev.open &&
    last.close > last.open &&
    last.close >= prev.open &&
    last.open <= prev.close &&
    lastBody > prevBody * 1.05
  ) {
    return 'Bullish Engulfing pada candle terakhir';
  }
  if (
    prev.close > prev.open &&
    last.close < last.open &&
    last.close <= prev.open &&
    last.open >= prev.close &&
    lastBody > prevBody * 1.05
  ) {
    return 'Bearish Engulfing pada candle terakhir';
  }

  // Pin bar / liquidity sweep
  if (lowerWick > lastRange * 0.58 && lastBody < lastRange * 0.3) {
    return 'Bullish Hammer / Liquidity Sweep di ekor bawah';
  }
  if (upperWick > lastRange * 0.58 && lastBody < lastRange * 0.3) {
    return 'Bearish Shooting Star / Supply Rejection di ekor atas';
  }

  // Volume surge
  const recentVols = candles.slice(-20, -1).map((c) => c.volume);
  const avgVol = recentVols.reduce((s, v) => s + v, 0) / Math.max(1, recentVols.length);
  if (avgVol > 0 && last.volume > avgVol * 1.9) {
    return last.close >= last.open
      ? `Lonjakan Volume Beli ${(last.volume / avgVol).toFixed(1)}x rata-rata`
      : `Lonjakan Volume Jual ${(last.volume / avgVol).toFixed(1)}x rata-rata`;
  }

  return null;
}

export function normalizePatternLines(lines: AIPatternLine[]): AIPatternLine[] {
  const cleaned: AIPatternLine[] = [];
  for (const line of lines) {
    if (!line || !Array.isArray(line.points)) continue;
    const validPts = line.points
      .filter(
        (p) =>
          p &&
          Number.isFinite(Number(p.time)) &&
          Number(p.time) > 0 &&
          Number.isFinite(Number(p.value)) &&
          Number(p.value) > 0
      )
      .map((p) => ({
        time: Math.floor(Number(p.time)),
        value: Number(p.value),
      }))
      .sort((a, b) => a.time - b.time);

    // Deduplicate strictly ascending timestamps (Lightweight Charts requirement)
    const deduped: { time: number; value: number }[] = [];
    for (const pt of validPts) {
      if (deduped.length === 0 || pt.time > deduped[deduped.length - 1].time) {
        deduped.push(pt);
      } else {
        deduped[deduped.length - 1] = pt;
      }
    }

    if (deduped.length >= 2) {
      cleaned.push({
        ...line,
        points: deduped,
      });
    }
  }
  return cleaned;
}

export function buildProjectionLine(params: {
  candles: Candle[];
  action: 'LONG' | 'SHORT' | 'WAIT';
  entryPrice: number;
  takeProfit1: number;
  takeProfit2: number;
}): AIPatternLine | null {
  const { candles, action, entryPrice, takeProfit1, takeProfit2 } = params;
  if (candles.length < 2) return null;
  const lastCandle = candles[candles.length - 1];
  const stepSec = estimateCandleStepSeconds(candles);

  const anchorPrice = entryPrice > 0 ? entryPrice : lastCandle.close;
  if (anchorPrice <= 0) return null;

  const isShort = action === 'SHORT';
  const tp1Valid =
    takeProfit1 > 0 && (isShort ? takeProfit1 < anchorPrice : takeProfit1 > anchorPrice);
  const tp2Valid =
    takeProfit2 > 0 &&
    (isShort ? takeProfit2 < (tp1Valid ? takeProfit1 : anchorPrice) : takeProfit2 > (tp1Valid ? takeProfit1 : anchorPrice));

  const points: { time: number; value: number }[] = [
    { time: lastCandle.time, value: lastCandle.close },
    { time: lastCandle.time + stepSec * 3, value: anchorPrice },
  ];

  if (tp1Valid) {
    points.push({ time: lastCandle.time + stepSec * 8, value: takeProfit1 });
  }
  if (tp2Valid) {
    points.push({ time: lastCandle.time + stepSec * 14, value: takeProfit2 });
  }

  if (points.length < 3) return null;

  return {
    id: 'ai-projection',
    label:
      action === 'LONG'
        ? 'Proyeksi Arah AI (Bullish)'
        : action === 'SHORT'
          ? 'Proyeksi Arah AI (Bearish)'
          : 'Skenario Breakout AI',
    role: 'projection',
    color: action === 'SHORT' ? '#FB7185' : action === 'LONG' ? '#34D399' : '#FBBF24',
    style: 'dashed',
    points,
  };
}

export function detectChartPatternsAndSignals(rawCandles: Candle[]): DetectedChartPattern {
  const windowSize = Math.min(rawCandles.length, 90);
  const candles = rawCandles.slice(-windowSize);

  if (candles.length < 18) {
    return {
      patternName: 'Konsolidasi Awal',
      patternBias: 'NEUTRAL',
      confidenceBoost: 0,
      score: 40,
      description: 'Menunggu riwayat candle lebih panjang untuk membaca pola struktur.',
      divergenceNote: null,
      candleSignal: null,
      swingHighs: [],
      swingLows: [],
      patternLines: [],
    };
  }

  const lastCandle = candles[candles.length - 1];
  const stepSec = estimateCandleStepSeconds(candles);
  const atr = calculateATR(candles, 14) || lastCandle.close * 0.01;
  const lookback = candles.length >= 60 ? 3 : 2;
  const { highs, lows } = extractSwingPivots(candles, lookback);

  const divergenceNote = detectMomentumDivergence(candles, highs, lows);
  const candleSignal = detectRecentCandleSignal(candles);

  const upperFit = fitLineThroughLastPivots(highs, candles.length, lastCandle.time, stepSec, 6);
  const lowerFit = fitLineThroughLastPivots(lows, candles.length, lastCandle.time, stepSec, 6);

  const lines: AIPatternLine[] = [];
  let patternName = 'Consolidation Range / Breakout Box';
  let patternBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  let confidenceBoost = 0;
  let score = 58;
  let description =
    'Harga bergerak dalam struktur rentang support-resistance dinamis; pantau breakout valid disertai volume.';

  if (upperFit && lowerFit && upperFit.startPrice > 0 && lowerFit.startPrice > 0) {
    const upSlope = upperFit.slopePctPerBar;
    const lowSlope = lowerFit.slopePctPerBar;
    const flatThreshold = 0.025; // % per bar
    const parallelDiff = Math.abs(upSlope - lowSlope);

    // Check Double Top / Double Bottom first when last 2 pivots are very close in price
    let isDoublePattern = false;
    if (highs.length >= 2) {
      const h1 = highs[highs.length - 2];
      const h2 = highs[highs.length - 1];
      if (
        h2.index - h1.index >= 6 &&
        Math.abs(h2.price - h1.price) <= Math.max(atr * 0.65, h1.price * 0.004)
      ) {
        const betweenLows = candles.slice(h1.index, h2.index + 1);
        const valley = betweenLows.reduce((minC, c) => (c.low < minC.low ? c : minC), betweenLows[0]);
        if (h1.price - valley.low > atr * 1.4) {
          isDoublePattern = true;
          patternName = 'Double Top (M-Pattern)';
          patternBias = 'BEARISH';
          confidenceBoost = -8;
          score = 78;
          description =
            'Terbentuk puncak ganda (Double Top) dengan penolakan di area supply yang sama; penembusan neckline mengonfirmasi tekanan bearish.';

          lines.push(
            {
              id: 'double-top-res',
              label: 'Double Top Resistance',
              role: 'resistance',
              color: '#F43F5E',
              style: 'solid',
              points: [
                { time: h1.time, value: h1.price },
                { time: h2.time, value: h2.price },
                { time: lastCandle.time + stepSec * 5, value: (h1.price + h2.price) / 2 },
              ],
            },
            {
              id: 'double-top-neck',
              label: 'Neckline Support',
              role: 'neckline',
              color: '#F59E0B',
              style: 'dashed',
              points: [
                { time: valley.time, value: valley.low },
                { time: lastCandle.time + stepSec * 5, value: valley.low },
              ],
            }
          );
        }
      }
    }

    if (!isDoublePattern && lows.length >= 2) {
      const l1 = lows[lows.length - 2];
      const l2 = lows[lows.length - 1];
      if (
        l2.index - l1.index >= 6 &&
        Math.abs(l2.price - l1.price) <= Math.max(atr * 0.65, l1.price * 0.004)
      ) {
        const betweenHighs = candles.slice(l1.index, l2.index + 1);
        const peak = betweenHighs.reduce((maxC, c) => (c.high > maxC.high ? c : maxC), betweenHighs[0]);
        if (peak.high - l1.price > atr * 1.4) {
          isDoublePattern = true;
          patternName = 'Double Bottom (W-Pattern)';
          patternBias = 'BULLISH';
          confidenceBoost = 8;
          score = 78;
          description =
            'Terbentuk dasar ganda (Double Bottom) menandakan penyerapan demand kuat; breakout ke atas neckline membuka reli lanjutan.';

          lines.push(
            {
              id: 'double-bot-sup',
              label: 'Double Bottom Support',
              role: 'support',
              color: '#10B981',
              style: 'solid',
              points: [
                { time: l1.time, value: l1.price },
                { time: l2.time, value: l2.price },
                { time: lastCandle.time + stepSec * 5, value: (l1.price + l2.price) / 2 },
              ],
            },
            {
              id: 'double-bot-neck',
              label: 'Neckline Resistance',
              role: 'neckline',
              color: '#F59E0B',
              style: 'dashed',
              points: [
                { time: peak.time, value: peak.high },
                { time: lastCandle.time + stepSec * 5, value: peak.high },
              ],
            }
          );
        }
      }
    }

    if (!isDoublePattern) {
      // Check Triangles, Wedges, Channels
      if (Math.abs(upSlope) <= flatThreshold && lowSlope > flatThreshold) {
        patternName = 'Ascending Triangle (Bullish)';
        patternBias = 'BULLISH';
        confidenceBoost = 9;
        score = 82;
        description =
          'Pola Ascending Triangle: tekanan beli membentuk higher-low beruntun menekan area resistance horizontal.';
      } else if (upSlope < -flatThreshold && Math.abs(lowSlope) <= flatThreshold) {
        patternName = 'Descending Triangle (Bearish)';
        patternBias = 'BEARISH';
        confidenceBoost = -9;
        score = 82;
        description =
          'Pola Descending Triangle: penjual terus menekan lower-high menuju support horizontal yang semakin rapuh.';
      } else if (upSlope < -flatThreshold && lowSlope > flatThreshold) {
        patternName = 'Symmetrical Triangle (Kompresi Volatilitas)';
        patternBias = lastCandle.close > (upperFit.endPrice + lowerFit.endPrice) / 2 ? 'BULLISH' : 'BEARISH';
        confidenceBoost = patternBias === 'BULLISH' ? 4 : -4;
        score = 76;
        description =
          'Pola Symmetrical Triangle: rentang harga menyempit tajam menjelang ekspansi breakout impulsif.';
      } else if (upSlope > flatThreshold && lowSlope > upSlope * 1.15) {
        patternName = 'Rising Wedge (Bearish Reversal/Pullback)';
        patternBias = 'BEARISH';
        confidenceBoost = -7;
        score = 75;
        description =
          'Pola Rising Wedge: kenaikan mulai kehilangan momentum dengan penyempitan jarak antara support dan resistance.';
      } else if (lowSlope < -flatThreshold && upSlope < lowSlope * 1.15) {
        patternName = 'Falling Wedge (Bullish Breakout)';
        patternBias = 'BULLISH';
        confidenceBoost = 8;
        score = 79;
        description =
          'Pola Falling Wedge: tekanan jual melemah secara bertahap dan berpotensi memicu breakout bullish.';
      } else if (upSlope > flatThreshold && lowSlope > flatThreshold && parallelDiff < 0.08) {
        patternName = 'Ascending Parallel Channel (Bullish)';
        patternBias = 'BULLISH';
        confidenceBoost = 7;
        score = 74;
        description =
          'Harga bergerak tertib di dalam Ascending Channel dengan struktur higher-high dan higher-low.';
      } else if (upSlope < -flatThreshold && lowSlope < -flatThreshold && parallelDiff < 0.08) {
        patternName = 'Descending Parallel Channel (Bearish)';
        patternBias = 'BEARISH';
        confidenceBoost = -7;
        score = 74;
        description =
          'Harga bergerak turun dalam Descending Channel dengan lower-high yang konsisten.';
      } else {
        patternName = 'Dynamic Swing Channel';
        patternBias = lastCandle.close >= candles[0].close ? 'BULLISH' : 'BEARISH';
        confidenceBoost = patternBias === 'BULLISH' ? 2 : -2;
        score = 64;
        description =
          'Garis tren otomatis menghubungkan swing high dan swing low terbaru sebagai batas struktur pasar.';
      }

      // Ensure start/end values are valid positive numbers
      if (upperFit.endPrice > 0 && upperFit.startPrice > 0) {
        lines.push({
          id: 'ai-trend-resistance',
          label: 'Garis Tren Resistance',
          role: 'resistance',
          color: '#FB7185',
          style: 'solid',
          points: [
            { time: upperFit.startTime, value: upperFit.startPrice },
            { time: upperFit.endTime, value: upperFit.endPrice },
          ],
        });
      }

      if (lowerFit.endPrice > 0 && lowerFit.startPrice > 0) {
        lines.push({
          id: 'ai-trend-support',
          label: 'Garis Tren Support',
          role: 'support',
          color: '#38BDF8',
          style: 'solid',
          points: [
            { time: lowerFit.startTime, value: lowerFit.startPrice },
            { time: lowerFit.endTime, value: lowerFit.endPrice },
          ],
        });
      }
    }
  } else {
    // Fallback consolidation range box across last 40 bars
    const boxSlice = candles.slice(-40);
    const boxHigh = Math.max(...boxSlice.map((c) => c.high));
    const boxLow = Math.min(...boxSlice.map((c) => c.low));
    const startT = boxSlice[0].time;
    const endT = lastCandle.time + stepSec * 5;

    lines.push(
      {
        id: 'box-resistance',
        label: 'Resistance Box',
        role: 'resistance',
        color: '#FB7185',
        style: 'solid',
        points: [
          { time: startT, value: boxHigh },
          { time: endT, value: boxHigh },
        ],
      },
      {
        id: 'box-support',
        label: 'Support Box',
        role: 'support',
        color: '#38BDF8',
        style: 'solid',
        points: [
          { time: startT, value: boxLow },
          { time: endT, value: boxLow },
        ],
      }
    );
  }

  return {
    patternName,
    patternBias,
    confidenceBoost,
    score,
    description,
    divergenceNote,
    candleSignal,
    swingHighs: highs.slice(-5),
    swingLows: lows.slice(-5),
    patternLines: normalizePatternLines(lines),
  };
}
