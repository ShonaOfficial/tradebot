import type {
  AIPatternLine,
  AIResearchReport,
  AIScreenerPick,
  AIStrategyRecommendation,
  BybitCategory,
  BybitInterval,
  Candle,
  IndicatorSnapshot,
  MtfTimeframeSummary,
  OrderbookAnalysisSummary,
  TickerInfo,
} from '../types/trading';
import { formatCompactNumber, formatPrice } from './indicators';
import {
  buildProjectionLine,
  detectChartPatternsAndSignals,
  normalizePatternLines,
} from './patternDetector';
import { computeTradingViewAiSignals } from './tradingViewAiModels';

type PartialOrderbookSummary =
  | OrderbookAnalysisSummary
  | {
      spreadPct: number;
      imbalancePct: number;
      strongestBidWall?: OrderbookAnalysisSummary['strongestBidWall'];
      strongestAskWall?: OrderbookAnalysisSummary['strongestAskWall'];
      depthRatioBidToAsk?: number;
      top5BidNotionalUsd?: number;
      top5AskNotionalUsd?: number;
      liquidityBias?: OrderbookAnalysisSummary['liquidityBias'];
    };

const TF_WEIGHTS: Record<string, number> = {
  D: 1.15,
  '240': 1.0,
  '60': 0.85,
  '15': 0.65,
  '5': 0.45,
  '1': 0.3,
};

export function buildLocalStrategyFallback(params: {
  symbol: string;
  category: BybitCategory;
  interval: BybitInterval;
  triggerReason: AIStrategyRecommendation['triggerReason'];
  currentPrice: number;
  price24hPcnt?: number | null;
  indicators: IndicatorSnapshot;
  orderbookSummary: PartialOrderbookSummary;
  takerFlowSummary: { buyPct: number; sellPct: number };
  mtfSummaries: MtfTimeframeSummary[];
  maxLeverage: number;
  candles?: Candle[];
  forceDirectional?: boolean;
  entryStyle?: 'AUTO' | 'LIMIT_PULLBACK' | 'MARKET_NOW';
}): AIStrategyRecommendation {
  const {
    symbol,
    category,
    interval,
    triggerReason,
    currentPrice,
    price24hPcnt = null,
    indicators,
    orderbookSummary,
    takerFlowSummary,
    mtfSummaries,
    maxLeverage,
    candles = [],
    forceDirectional = false,
    entryStyle = 'LIMIT_PULLBACK',
  } = params;

  const atr =
    indicators.atr14 && indicators.atr14 > 0
      ? indicators.atr14
      : currentPrice * 0.012;

  const detectedPattern = detectChartPatternsAndSignals(candles);
  const tvAi = computeTradingViewAiSignals(candles);

  // 1. All-Timeframe Chart Analysis (HTF 1D/4j/1j vs LTF 15m/5m/1m)
  let htfScore = 0;
  let ltfScore = 0;
  let bullTfCount = 0;
  let bearTfCount = 0;
  let sidewaysTfCount = 0;

  for (const tf of mtfSummaries) {
    const w = TF_WEIGHTS[tf.interval] ?? 0.6;
    const isHtf = tf.interval === 'D' || tf.interval === '240' || tf.interval === '60';
    if (tf.trend === 'BULLISH') {
      bullTfCount += 1;
      if (isHtf) htfScore += w;
      else ltfScore += w;
    } else if (tf.trend === 'BEARISH') {
      bearTfCount += 1;
      if (isHtf) htfScore -= w;
      else ltfScore -= w;
    } else {
      sidewaysTfCount += 1;
    }
  }

  const htfVsLtfConflict =
    mtfSummaries.length >= 4 &&
    ((htfScore >= 1.5 && ltfScore <= -0.8) || (htfScore <= -1.5 && ltfScore >= 0.8));

  // 2. Primary Chart Technical Score
  let score = 0;
  if (indicators.emaAlignment === 'BULLISH_STACK') score += 2.0;
  else if (indicators.emaAlignment === 'BEARISH_STACK') score -= 2.0;

  if (indicators.ema20 && indicators.ema50) {
    if (currentPrice > indicators.ema20 && indicators.ema20 > indicators.ema50) score += 0.9;
    else if (currentPrice < indicators.ema20 && indicators.ema20 < indicators.ema50) score -= 0.9;
  }

  if (indicators.macdHistogram !== null) {
    score += indicators.macdHistogram > 0 ? 0.85 : -0.85;
  }

  if (indicators.rsi14 !== null) {
    if (indicators.rsi14 >= 52 && indicators.rsi14 <= 70) score += 0.85;
    else if (indicators.rsi14 <= 48 && indicators.rsi14 >= 30) score -= 0.85;
    else if (indicators.rsi14 > 76) score -= 0.55; // overbought caution
    else if (indicators.rsi14 < 24) score += 0.55; // oversold bounce caution
  }

  // Add weighted all-timeframe score
  score += htfScore * 0.95 + ltfScore * 0.7;

  // 3. Deep Orderbook Liquidity & Wall Analysis
  const obImb = orderbookSummary.imbalancePct ?? 0;
  const obSpread = orderbookSummary.spreadPct ?? 0;
  const bidWall = orderbookSummary.strongestBidWall ?? null;
  const askWall = orderbookSummary.strongestAskWall ?? null;
  const depthRatio = orderbookSummary.depthRatioBidToAsk ?? (obImb >= 0 ? 1 + obImb / 100 : 1 / Math.max(0.2, 1 - obImb / 100));

  if (obImb >= 12 || depthRatio >= 1.25) score += 0.85;
  else if (obImb <= -12 || depthRatio <= 0.8) score -= 0.85;
  else if (obImb >= 5) score += 0.35;
  else if (obImb <= -5) score -= 0.35;

  if (bidWall && bidWall.distancePct <= 1.2 && (!askWall || bidWall.notionalUsd > askWall.notionalUsd * 1.2)) {
    score += 0.45;
  } else if (askWall && askWall.distancePct <= 1.2 && (!bidWall || askWall.notionalUsd > bidWall.notionalUsd * 1.2)) {
    score -= 0.45;
  }

  // 4. Volume Trend, OBV & Taker Delta Analysis
  const volRatio = indicators.volumeRatio ?? 1;
  const volVerdict = indicators.volumeVerdict ?? 'NORMAL';
  const buyVolShare = indicators.buyVolumeSharePct ?? 50;
  const obvTrend = indicators.obvTrend ?? 'NEUTRAL';

  if (takerFlowSummary.buyPct >= 57) score += 0.65;
  else if (takerFlowSummary.sellPct >= 57) score -= 0.65;

  if (obvTrend === 'ACCUMULATION') score += 0.85;
  else if (obvTrend === 'DISTRIBUTION') score -= 0.85;

  if (buyVolShare >= 56) score += 0.65;
  else if (buyVolShare <= 44) score -= 0.65;

  // Pattern bias & divergence confluence
  if (detectedPattern.patternBias === 'BULLISH') score += 0.85;
  else if (detectedPattern.patternBias === 'BEARISH') score -= 0.85;

  if (detectedPattern.divergenceNote?.startsWith('Bullish')) score += 0.85;
  else if (detectedPattern.divergenceNote?.startsWith('Bearish')) score -= 0.85;

  // 4b. TradingView AI/ML Quant Engine (Lorentzian kNN + SuperTrend AI K-Means + Kernel Regression + SMC)
  if (tvAi.lorentzian.bias === 'BULLISH') score += 1.25;
  else if (tvAi.lorentzian.bias === 'BEARISH') score -= 1.25;

  if (tvAi.superTrendAi.trend === 'BULLISH') score += 0.95;
  else if (tvAi.superTrendAi.trend === 'BEARISH') score -= 0.95;

  if (tvAi.kernel.slope === 'RISING' && tvAi.kernel.pricePosition === 'ABOVE_KERNEL') score += 0.7;
  else if (tvAi.kernel.slope === 'FALLING' && tvAi.kernel.pricePosition === 'BELOW_KERNEL') score -= 0.7;

  if (tvAi.smc.structureEvent === 'BOS_BULLISH' || tvAi.smc.structureEvent === 'CHOCH_BULLISH') {
    score += 0.85;
  } else if (tvAi.smc.structureEvent === 'BOS_BEARISH' || tvAi.smc.structureEvent === 'CHOCH_BEARISH') {
    score -= 0.85;
  }

  // Determine Trend & Disciplined Action — STRICTLY aligned with Quant Analyst Wait & See rules
  let action: 'LONG' | 'SHORT' | 'WAIT' = 'WAIT';
  let trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' = 'SIDEWAYS';

  const absChange24h =
    typeof price24hPcnt === 'number' && Number.isFinite(price24hPcnt) ? Math.abs(price24hPcnt) : 0;
  const atrPctVal = indicators.atrPct ?? (currentPrice > 0 ? (atr / currentPrice) * 100 : 0);
  const extremeVolatilityBlock = absChange24h >= 15 || atrPctVal >= 2.5;
  const rsiVal = indicators.rsi14 ?? 50;
  const overboughtBlock = rsiVal >= 70;
  const oversoldBlock = rsiVal <= 30;

  const weakVolumeBlock = !forceDirectional && volVerdict === 'WEAK' && Math.abs(obImb) < 15;
  const conflictBlock = !forceDirectional && htfVsLtfConflict && Math.abs(score) < 5.2;
  const chopBlock =
    !forceDirectional &&
    tvAi.volatilityRegime === 'RANGING_CHOP' &&
    tvAi.lorentzian.bias === 'NEUTRAL' &&
    Math.abs(score) < 4.5;

  if (extremeVolatilityBlock) {
    // Hard Wait & See — NEVER allow forceDirectional or bot auto-entry on extreme volatility pumps/dumps
    action = 'WAIT';
    trend = score >= 1.2 ? 'BULLISH' : score <= -1.2 ? 'BEARISH' : 'SIDEWAYS';
  } else if (score >= 2.8 && !overboughtBlock && !weakVolumeBlock && !conflictBlock && !chopBlock) {
    action = 'LONG';
    trend = 'BULLISH';
  } else if (score <= -2.8 && !oversoldBlock && !weakVolumeBlock && !conflictBlock && !chopBlock) {
    if (category === 'spot') {
      action = 'WAIT';
      trend = 'BEARISH';
    } else {
      action = 'SHORT';
      trend = 'BEARISH';
    }
  } else if (forceDirectional && !overboughtBlock && !oversoldBlock) {
    if (category === 'spot' || score >= 0) {
      action = 'LONG';
      trend = score >= 0 ? 'BULLISH' : 'BEARISH';
    } else {
      action = 'SHORT';
      trend = 'BEARISH';
    }
  } else {
    trend = score >= 1.2 ? 'BULLISH' : score <= -1.2 ? 'BEARISH' : 'SIDEWAYS';
    action = 'WAIT';
  }

  // 5. Precision Structural Entry Anchoring (Orderbook Wall + EMA + Multi-Timeframe S/R — NEVER random guess)
  let entryPrice = currentPrice;
  let entryAnchorLabel = 'Menunggu Konfirmasi Struktur';
  let entryPrecisionReason = '';

  const mtf15 = mtfSummaries.find((m) => m.interval === '15');
  const mtf1h = mtfSummaries.find((m) => m.interval === '60');
  const mtf4h = mtfSummaries.find((m) => m.interval === '240');

  if (action === 'LONG' && entryStyle !== 'MARKET_NOW') {
    const minPull = currentPrice * 0.978;
    const maxPull = currentPrice * 0.9988;

    interface EntryCandidate {
      price: number;
      label: string;
      reason: string;
      priority: number;
    }
    const candidates: EntryCandidate[] = [];

    if (bidWall && bidWall.price >= minPull && bidWall.price <= currentPrice * 0.9995) {
      const frontRunPx = Math.min(currentPrice * 0.9985, bidWall.price * 1.0005);
      candidates.push({
        price: frontRunPx,
        label: 'Dinding Bid Orderbook',
        reason: `Entry diletakkan tepat di atas dinding Bid terbesar (${formatPrice(bidWall.price)}, likuiditas $${formatCompactNumber(bidWall.notionalUsd)}) agar tereksekusi sebelum bantalan beli menahan harga.`,
        priority: 100,
      });
    }
    if (
      tvAi.smc.bullishOrderBlock &&
      tvAi.smc.bullishOrderBlock.high >= minPull &&
      tvAi.smc.bullishOrderBlock.high <= maxPull
    ) {
      candidates.push({
        price: tvAi.smc.bullishOrderBlock.high,
        label: 'SMC Bullish Order Block',
        reason: `Entry membidik retest tepi atas zona Bullish Order Block institusional (${formatPrice(tvAi.smc.bullishOrderBlock.low)}–${formatPrice(tvAi.smc.bullishOrderBlock.high)}).`,
        priority: 96,
      });
    }
    if (
      tvAi.smc.activeBullishFvg &&
      tvAi.smc.activeBullishFvg.mid >= minPull &&
      tvAi.smc.activeBullishFvg.mid <= maxPull
    ) {
      candidates.push({
        price: tvAi.smc.activeBullishFvg.mid,
        label: 'SMC Bullish FVG (Imbalance)',
        reason: `Entry menargetkan titik tengah Fair Value Gap (${formatPrice(tvAi.smc.activeBullishFvg.low)}–${formatPrice(tvAi.smc.activeBullishFvg.high)}) tempat likuiditas belum terisi.`,
        priority: 92,
      });
    }
    if (indicators.ema20 && indicators.ema20 >= minPull && indicators.ema20 <= maxPull) {
      candidates.push({
        price: indicators.ema20,
        label: `Retest EMA20 (${interval})`,
        reason: `Entry membidik pullback dinamis ke EMA20 (${formatPrice(indicators.ema20)}) yang selaras dengan struktur tren naik.`,
        priority: 88,
      });
    }
    if (indicators.nearestSupport && indicators.nearestSupport >= minPull && indicators.nearestSupport <= maxPull) {
      const supEntry = indicators.nearestSupport * 1.0008;
      candidates.push({
        price: supEntry,
        label: `Support Struktur (${interval})`,
        reason: `Entry ditambatkan di zona demand Swing Support (${formatPrice(indicators.nearestSupport)}) untuk mengoptimalkan rasio R:R.`,
        priority: 84,
      });
    }
    if (mtf15?.ema20 && mtf15.ema20 >= minPull && mtf15.ema20 <= maxPull) {
      candidates.push({
        price: mtf15.ema20,
        label: 'Konfluensi EMA20 15m',
        reason: `Entry mengacu pada retest EMA20 timeframe 15m (${formatPrice(mtf15.ema20)}) sebagai titik pullback terukur.`,
        priority: 76,
      });
    }
    if (mtf1h?.nearestSupport && mtf1h.nearestSupport >= minPull && mtf1h.nearestSupport <= maxPull) {
      candidates.push({
        price: mtf1h.nearestSupport * 1.001,
        label: 'Support MTF 1j',
        reason: `Entry diletakkan tepat di atas Support timeframe 1 jam (${formatPrice(mtf1h.nearestSupport)}).`,
        priority: 72,
      });
    }

    candidates.sort((a, b) => b.priority - a.priority);
    if (candidates.length > 0) {
      entryPrice = candidates[0].price;
      entryAnchorLabel = candidates[0].label;
      entryPrecisionReason = candidates[0].reason;
    } else {
      const atrPullback = Math.min(currentPrice * 0.012, Math.max(currentPrice * 0.0025, atr * 0.42));
      entryPrice = currentPrice - atrPullback;
      entryAnchorLabel = 'Pullback Volatilitas ATR';
      entryPrecisionReason = `Belum ada dinding Bid besar tepat di bawah harga, sehingga Limit Entry dipasang -0.42x ATR (${formatPrice(entryPrice)}) untuk menghindari kejar harga di pucuk.`;
    }
  } else if (action === 'SHORT' && entryStyle !== 'MARKET_NOW') {
    const minBounce = currentPrice * 1.0012;
    const maxBounce = currentPrice * 1.022;

    interface EntryCandidate {
      price: number;
      label: string;
      reason: string;
      priority: number;
    }
    const candidates: EntryCandidate[] = [];

    if (askWall && askWall.price >= currentPrice * 1.0005 && askWall.price <= maxBounce) {
      const frontRunPx = Math.max(currentPrice * 1.0015, askWall.price * 0.9995);
      candidates.push({
        price: frontRunPx,
        label: 'Dinding Ask Orderbook',
        reason: `Entry diletakkan tepat di bawah dinding Ask terbesar (${formatPrice(askWall.price)}, suplai $${formatCompactNumber(askWall.notionalUsd)}) agar terisi sebelum tekanan jual menolak harga.`,
        priority: 100,
      });
    }
    if (
      tvAi.smc.bearishOrderBlock &&
      tvAi.smc.bearishOrderBlock.low >= minBounce &&
      tvAi.smc.bearishOrderBlock.low <= maxBounce
    ) {
      candidates.push({
        price: tvAi.smc.bearishOrderBlock.low,
        label: 'SMC Bearish Order Block',
        reason: `Entry membidik retest tepi bawah zona Bearish Order Block institusional (${formatPrice(tvAi.smc.bearishOrderBlock.low)}–${formatPrice(tvAi.smc.bearishOrderBlock.high)}).`,
        priority: 96,
      });
    }
    if (
      tvAi.smc.activeBearishFvg &&
      tvAi.smc.activeBearishFvg.mid >= minBounce &&
      tvAi.smc.activeBearishFvg.mid <= maxBounce
    ) {
      candidates.push({
        price: tvAi.smc.activeBearishFvg.mid,
        label: 'SMC Bearish FVG (Imbalance)',
        reason: `Entry menargetkan titik tengah Bearish Fair Value Gap (${formatPrice(tvAi.smc.activeBearishFvg.low)}–${formatPrice(tvAi.smc.activeBearishFvg.high)}).`,
        priority: 92,
      });
    }
    if (indicators.ema20 && indicators.ema20 >= minBounce && indicators.ema20 <= maxBounce) {
      candidates.push({
        price: indicators.ema20,
        label: `Retest EMA20 (${interval})`,
        reason: `Entry membidik pantulan retest ke EMA20 (${formatPrice(indicators.ema20)}) sebagai resistance dinamis.`,
        priority: 88,
      });
    }
    if (indicators.nearestResistance && indicators.nearestResistance >= minBounce && indicators.nearestResistance <= maxBounce) {
      const resEntry = indicators.nearestResistance * 0.9992;
      candidates.push({
        price: resEntry,
        label: `Resistance Struktur (${interval})`,
        reason: `Entry ditambatkan di zona suplai Swing Resistance (${formatPrice(indicators.nearestResistance)}) untuk risiko minimal.`,
        priority: 84,
      });
    }
    if (mtf15?.ema20 && mtf15.ema20 >= minBounce && mtf15.ema20 <= maxBounce) {
      candidates.push({
        price: mtf15.ema20,
        label: 'Konfluensi EMA20 15m',
        reason: `Entry menunggu retest ke EMA20 timeframe 15m (${formatPrice(mtf15.ema20)}).`,
        priority: 76,
      });
    }
    if (mtf1h?.nearestResistance && mtf1h.nearestResistance >= minBounce && mtf1h.nearestResistance <= maxBounce) {
      candidates.push({
        price: mtf1h.nearestResistance * 0.999,
        label: 'Resistance MTF 1j',
        reason: `Entry mengacu pada Resistance timeframe 1 jam (${formatPrice(mtf1h.nearestResistance)}).`,
        priority: 72,
      });
    }

    candidates.sort((a, b) => b.priority - a.priority);
    if (candidates.length > 0) {
      entryPrice = candidates[0].price;
      entryAnchorLabel = candidates[0].label;
      entryPrecisionReason = candidates[0].reason;
    } else {
      const atrBounce = Math.min(currentPrice * 0.012, Math.max(currentPrice * 0.0025, atr * 0.42));
      entryPrice = currentPrice + atrBounce;
      entryAnchorLabel = 'Pantulan Volatilitas ATR';
      entryPrecisionReason = `Belum ada dinding Ask besar tepat di atas harga, sehingga Limit Entry dipasang +0.42x ATR (${formatPrice(entryPrice)}) untuk menghindari short di dasar.`;
    }
  } else {
    entryAnchorLabel = 'Tahan Entry (WAIT)';
    entryPrecisionReason = weakVolumeBlock
      ? `Volume sangat tipis (${volRatio.toFixed(2)}x SMA20) tanpa dorongan orderbook kuat. AI menahan entry agar tidak terjebak fakeout.`
      : conflictBlock
        ? `Timeframe besar (1j/4j/1D) masih berlawanan dengan timeframe kecil (1m/5m/15m). AI menunggu semua waktu selaras sebelum masuk.`
        : `Struktur grafik, orderbook, dan volume masih netral. AI tidak menebak arah sebelum breakout/konfirmasi volume valid.`;
  }

  const entryZoneLow = entryPrice - atr * 0.22;
  const entryZoneHigh = entryPrice + atr * 0.22;

  let stopLoss: number;
  let takeProfit1: number;
  let takeProfit2: number;
  let takeProfit3: number;

  if (action === 'SHORT') {
    const wallSl = askWall && askWall.price > entryPrice ? askWall.price + atr * 0.35 : null;
    const resSl =
      indicators.nearestResistance && indicators.nearestResistance > entryPrice
        ? indicators.nearestResistance + atr * 0.35
        : null;
    const baseSl = wallSl && resSl ? Math.max(wallSl, resSl) : wallSl ?? resSl ?? entryPrice + atr * 1.45;
    stopLoss = Math.min(entryPrice + atr * 2.2, Math.max(baseSl, entryPrice + atr * 0.85));
    const riskDist = stopLoss - entryPrice;
    takeProfit1 = Math.max(0, entryPrice - riskDist * 1.7);
    takeProfit2 = Math.max(0, entryPrice - riskDist * 2.9);
    takeProfit3 = Math.max(0, entryPrice - riskDist * 4.4);
  } else {
    const wallSl = bidWall && bidWall.price < entryPrice ? bidWall.price - atr * 0.35 : null;
    const supSl =
      indicators.nearestSupport && indicators.nearestSupport < entryPrice
        ? indicators.nearestSupport - atr * 0.35
        : null;
    const baseSl = wallSl && supSl ? Math.min(wallSl, supSl) : wallSl ?? supSl ?? entryPrice - atr * 1.45;
    stopLoss = Math.max(entryPrice - atr * 2.2, Math.min(baseSl, entryPrice - atr * 0.85));
    const riskDist = Math.max(entryPrice - stopLoss, atr * 0.8);
    takeProfit1 = entryPrice + riskDist * 1.7;
    takeProfit2 = entryPrice + riskDist * 2.9;
    takeProfit3 = entryPrice + riskDist * 4.4;
  }

  const riskDist = Math.abs(entryPrice - stopLoss) || atr;
  const rr = Math.abs(takeProfit2 - entryPrice) / riskDist;

  // Confidence & Confluence scoring
  const volConfidenceAdj =
    volVerdict === 'SURGE' ? 8 : volVerdict === 'EXPANDING' ? 5 : volVerdict === 'WEAK' ? -10 : 0;
  const volDirectionAligned =
    (action === 'LONG' && (obvTrend === 'ACCUMULATION' || buyVolShare >= 52)) ||
    (action === 'SHORT' && (obvTrend === 'DISTRIBUTION' || buyVolShare <= 48));
  const obDirectionAligned =
    (action === 'LONG' && obImb >= 4) || (action === 'SHORT' && obImb <= -4);

  const rawConf =
    48 +
    Math.abs(score) * 5.2 +
    volConfidenceAdj +
    (volDirectionAligned ? 5 : -4) +
    (obDirectionAligned ? 4 : -2) -
    (htfVsLtfConflict ? 10 : 0);

  const confidence = Math.min(94, Math.max(38, Math.round(rawConf)));
  const confluenceScore = Math.min(
    96,
    Math.max(36, Math.round(confidence * 0.58 + detectedPattern.score * 0.42))
  );
  const recLev =
    category === 'spot' || category === 'option'
      ? 1
      : Math.min(maxLeverage, indicators.atrPct && indicators.atrPct > 2.5 ? 5 : 10);

  const volumeLabel =
    volVerdict === 'SURGE'
      ? `Lonjakan Volume ${volRatio.toFixed(2)}x`
      : volVerdict === 'EXPANDING'
        ? `Volume Mengembang ${volRatio.toFixed(2)}x`
        : volVerdict === 'WEAK'
          ? `Volume Lemah (${volRatio.toFixed(2)}x)`
          : `Volume Stabil ${volRatio.toFixed(2)}x`;
  const obvLabel =
    obvTrend === 'ACCUMULATION'
      ? 'OBV Akumulasi'
      : obvTrend === 'DISTRIBUTION'
        ? 'OBV Distribusi'
        : 'OBV Netral';
  const volumeTrendSummary = `${volumeLabel} · Vol Beli ${buyVolShare.toFixed(0)}% · ${obvLabel}`;

  // Build explicit step-by-step AI Research Report
  const tfSummaryText =
    mtfSummaries.length > 0
      ? mtfSummaries.map((t) => `${t.label}:${t.trend === 'BULLISH' ? 'Naik' : t.trend === 'BEARISH' ? 'Turun' : 'Sideways'}`).join(' · ')
      : `Timeframe ${interval} (${indicators.emaAlignment.replace('_', ' ')})`;

  const allTimeframesVerdict =
    mtfSummaries.length > 0
      ? `${bullTfCount} Bullish, ${bearTfCount} Bearish, ${sidewaysTfCount} Sideways dari ${mtfSummaries.length} timeframe (${tfSummaryText})${htfVsLtfConflict ? ' — terdeteksi benturan HTF vs LTF.' : '.'}`
      : `Struktur EMA ${interval}: ${indicators.emaAlignment.replace('_', ' ')} · RSI(14) ${indicators.rsi14?.toFixed(1) ?? '—'}.`;

  const bidWallText = bidWall
    ? `Dinding Bid $${formatCompactNumber(bidWall.notionalUsd)} di ${formatPrice(bidWall.price)} (-${bidWall.distancePct.toFixed(2)}%)`
    : 'Belum ada dinding Bid menonjol';
  const askWallText = askWall
    ? `Dinding Ask $${formatCompactNumber(askWall.notionalUsd)} di ${formatPrice(askWall.price)} (+${askWall.distancePct.toFixed(2)}%)`
    : 'Belum ada dinding Ask menonjol';

  const orderbookVerdict = `Imbalance ${obImb >= 0 ? '+' : ''}${obImb.toFixed(1)}% (Rasio Bid/Ask ${depthRatio.toFixed(2)}x, Spread ${obSpread.toFixed(3)}%). ${bidWallText}; ${askWallText}.`;

  const volumeVerdictText = `${volumeTrendSummary}. Taker Flow Live: Buy ${takerFlowSummary.buyPct.toFixed(0)}% vs Sell ${takerFlowSummary.sellPct.toFixed(0)}%.`;

  const thinkingSteps: string[] = [
    `1. Membaca grafik semua timeframe (${mtfSummaries.length || 1} TF): ${allTimeframesVerdict}`,
    `2. Mesin ML TradingView (Lorentzian kNN & SuperTrend AI K-Means): Lorentzian ${tvAi.lorentzian.bias} (skor ${tvAi.lorentzian.score}/${tvAi.lorentzian.maxScore}, akurasi tetangga ${tvAi.lorentzian.neighborWinRatePct}%), SuperTrend AI ${tvAi.superTrendAi.trend} (Faktor ATR optimal ${tvAi.superTrendAi.optimalFactor}x, klaster ${tvAi.superTrendAi.clusterLabel}), Kernel RQ ${tvAi.kernel.slope}, Regime ${tvAi.regimeLabel} (ADX ${tvAi.adx14}).`,
    `3. Memindai kedalaman orderbook & dinding likuiditas: ${orderbookVerdict}`,
    `4. Memverifikasi volume, OBV & Smart Money (SMC): ${volumeVerdictText} · Struktur SMC ${tvAi.smc.structureEvent}.`,
    `5. Keputusan presisi (${action}): ${entryPrecisionReason}`,
  ];

  const researchReport: AIResearchReport = {
    thinkingSteps,
    allTimeframesVerdict,
    orderbookVerdict,
    volumeVerdict: volumeVerdictText,
    entryPrecisionReason,
    entryAnchorLabel,
    readinessVerdict: action === 'WAIT' ? 'WAIT_CONFIRMATION' : 'READY',
  };

  const projLine = buildProjectionLine({
    candles,
    action,
    entryPrice,
    takeProfit1,
    takeProfit2,
  });

  const combinedLines: AIPatternLine[] = normalizePatternLines([
    ...detectedPattern.patternLines,
    ...(projLine ? [projLine] : []),
  ]);

  return {
    symbol,
    category,
    interval,
    generatedAt: Date.now(),
    triggerReason,
    trend,
    marketStructure: `${detectedPattern.description} ${
      trend === 'BULLISH'
        ? 'Momentum multi-timeframe, Lorentzian ML, & likuiditas condong menguat di atas area demand.'
        : trend === 'BEARISH'
          ? 'Tekanan suplai, distribusi volume, Lorentzian ML & struktur resistance menahan pemulihan.'
          : 'Struktur masih berkonsolidasi menunggu keselarasan semua timeframe, ML, dan volume.'
    }`,
    action,
    confidence,
    confluenceScore,
    setupName:
      action === 'LONG'
        ? `${detectedPattern.patternName} · ${entryAnchorLabel}`
        : action === 'SHORT'
          ? `${detectedPattern.patternName} · ${entryAnchorLabel}`
          : `${detectedPattern.patternName} · Tahan Entry (WAIT)`,
    patternName: detectedPattern.patternName,
    patternBias: detectedPattern.patternBias,
    patternLines: combinedLines,
    newsSentiment: 'NEUTRAL',
    newsSummary:
      'Analisis lokal aktif: AI telah menjalankan Lorentzian Classification (kNN), SuperTrend AI K-Means, Kernel Regression, SMC (OB/FVG), semua timeframe (1m–1D), dinding orderbook Bid/Ask, dan volume/OBV sebelum menentukan titik entry.',
    newsHeadlines: [],
    volumeTrendSummary,
    researchReport,
    tvAiSignals: tvAi,
    entryPrice,
    entryZoneLow,
    entryZoneHigh,
    stopLoss,
    takeProfit1,
    takeProfit2,
    takeProfit3,
    riskRewardRatio: Number(rr.toFixed(2)),
    recommendedLeverage: recLev,
    recommendedRiskPercent: 1.5,
    trailingStopRule: `Geser SL ke Breakeven saat TP1 tercapai, lalu ikuti garis adaptif SuperTrend AI (ATR ${tvAi.superTrendAi.optimalFactor}x di ${formatPrice(tvAi.superTrendAi.trailingStop)}) hingga TP2/TP3.`,
    invalidationCondition:
      action === 'SHORT'
        ? 'Batal jika candle close kuat di atas dinding Ask / resistance pola atau menembus Stop Loss.'
        : 'Batal jika candle close menembus ke bawah dinding Bid / support pola atau Stop Loss.',
    summary: `Riset ${mtfSummaries.length || 1} timeframe + orderbook + volume pada ${symbol}: ${action === 'WAIT' ? 'AI memilih WAIT karena belum semua faktor selaras.' : `rekomendasi ${action} berbasis ${entryAnchorLabel} dengan konfluensi ${confluenceScore}% & R:R 1:${rr.toFixed(2)}.`} ${volumeTrendSummary}.`,
    keyFactors: [
      `Semua Timeframe: ${allTimeframesVerdict}`,
      `Orderbook: ${orderbookVerdict}`,
      `Volume & OBV: ${volumeTrendSummary}`,
      `Titik Entry (${entryAnchorLabel}): ${entryPrecisionReason}`,
      ...(detectedPattern.divergenceNote ? [detectedPattern.divergenceNote] : []),
    ],
    riskWarnings: [
      'Tidak ada sinyal yang 100% pasti; disiplin risiko 1%–2% modal per transaksi tetap wajib.',
      ...(htfVsLtfConflict
        ? ['Timeframe besar (1j/4j/1D) dan kecil (1m/5m/15m) belum sepenuhnya searah; waspadai pullback mendadak.']
        : []),
      ...(volVerdict === 'WEAK'
        ? ['Volume masih di bawah rata-rata SMA 20; tunggu konfirmasi lonjakan volume sebelum menaikkan ukuran posisi.']
        : []),
      ...(obSpread > 0.12
        ? ['Spread orderbook relatif lebar, wajib gunakan Limit Order pada zona entry.']
        : []),
    ],
  };
}

export function isHighConvictionSetup(
  rec: AIStrategyRecommendation,
  indicators: IndicatorSnapshot,
  price24hPcnt?: number | null
): boolean {
  if (rec.action !== 'LONG' && rec.action !== 'SHORT') return false;
  if (rec.researchReport?.readinessVerdict === 'WAIT_CONFIRMATION') return false;
  if (typeof price24hPcnt === 'number' && Number.isFinite(price24hPcnt) && Math.abs(price24hPcnt) >= 15) {
    return false;
  }
  if (indicators.atrPct !== null && (indicators.atrPct < 0.35 || indicators.atrPct >= 2.5)) {
    return false;
  }
  if (indicators.rsi14 !== null) {
    if (rec.action === 'LONG' && indicators.rsi14 >= 70) return false;
    if (rec.action === 'SHORT' && indicators.rsi14 <= 30) return false;
  }
  if ((rec.confluenceScore ?? rec.confidence) < 70) return false;
  if (rec.confidence < 66) return false;
  if (rec.riskRewardRatio < 2.0) return false;
  if (indicators.volumeVerdict === 'WEAK') return false;
  return true;
}

export function buildLocalScreenerFallback(candidates: any[]): {
  marketRegimeNote: string;
  picks: AIScreenerPick[];
} {
  const picks: AIScreenerPick[] = (candidates || []).slice(0, 5).map((c) => {
    const dir: AIScreenerPick['direction'] =
      c.price24hPcnt > 2 ? 'LONG' : c.price24hPcnt < -2 ? 'SHORT' : 'PANTAU';
    return {
      symbol: String(c.symbol || ''),
      category: c.category || 'linear',
      direction: dir,
      catalyst: String(c.signalTag || 'Momentum Aktif'),
      reason: `Perubahan 24j ${Number(c.price24hPcnt || 0).toFixed(2)}% dengan perputaran likuiditas tinggi dan funding ${Number(c.fundingRate || 0).toFixed(4)}%.`,
      lastPrice: Number(c.lastPrice) || 0,
      price24hPcnt: Number(c.price24hPcnt) || 0,
    };
  });

  return {
    marketRegimeNote:
      'Pemindaian momentum & likuiditas langsung dari seluruh instrumen Bybit real-time.',
    picks,
  };
}

export function selectCandidateCoinsForAiScan(
  tickers: TickerInfo[],
  activeKeys: Set<string>,
  currentSymbol: string,
  currentCategory: BybitCategory,
  limit = 24
): TickerInfo[] {
  const seen = new Set<string>();
  const eligible: { ticker: TickerInfo; rankScore: number }[] = [];

  for (const t of tickers) {
    if (t.category !== 'linear' && t.category !== 'spot') continue;
    if (!t.symbol.endsWith('USDT') || t.lastPrice <= 0) continue;
    const key = `${t.category}:${t.symbol}`;
    if (activeKeys.has(key) || seen.has(t.symbol)) continue;
    const isCurrent = t.symbol === currentSymbol && t.category === currentCategory;

    // Filter out dead/illiquid coins AND extreme-volatility pumps/dumps (>= 15% 24h) strictly — even for currentSymbol
    const absChg = Math.abs(t.price24hPcnt);
    if (absChg >= 15) continue;
    if (!isCurrent && t.turnover24h < 4_000_000) continue;
    if (!isCurrent && absChg < 0.9) continue;

    seen.add(t.symbol);
    const liqScore = Math.log10(Math.max(1000, t.turnover24h));
    // Sweet-spot healthy trend momentum: 2%–16% daily move scores highest
    const momScore = absChg <= 16 ? Math.min(10, absChg * 0.85) : Math.max(2, 14 - (absChg - 16) * 0.4);
    const linearBoost = t.category === 'linear' ? 1.8 : 0;
    const currentBoost = isCurrent ? 2.5 : 0;

    // Bonus for coins sitting near 24h range expansion / pullback zones
    const range24h = t.highPrice24h > t.lowPrice24h ? t.highPrice24h - t.lowPrice24h : 0;
    const rangePct = t.lastPrice > 0 && range24h > 0 ? (range24h / t.lastPrice) * 100 : 0;
    const volatilityRoom = Math.min(3.5, rangePct * 0.25);

    eligible.push({
      ticker: t,
      rankScore: liqScore + momScore * 0.75 + linearBoost + currentBoost + volatilityRoom,
    });
  }

  eligible.sort((a, b) => b.rankScore - a.rankScore);
  return eligible.slice(0, limit).map((item) => item.ticker);
}
