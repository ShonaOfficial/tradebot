import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIStrategyRecommendation,
  BybitInterval,
  CapitalBotLogEntry,
  CapitalBotPosition,
  CapitalBotState,
  CapitalBotStrategyPlan,
  QuantAnalystReport,
  TickerInfo,
} from '../types/trading';
import {
  calcCloseFeeUsdt,
  calcOpenFeeUsdt,
  getBybitDefaultFeeRates,
} from '../utils/bybitFees';
import {
  fetchBybitFeeRate,
  fetchBybitKline,
  fetchBybitMtfSummaries,
  fetchBybitOrderbook,
  isBackendProxyAvailable,
} from '../utils/bybitPublicApi';
import { computeIndicatorSnapshot, formatPrice } from '../utils/indicators';
import { analyzeOrderbookDepth } from '../utils/orderbookAnalysis';
import {
  buildLocalStrategyFallback,
  isHighConvictionSetup,
  selectCandidateCoinsForAiScan,
} from '../utils/quantFallback';
import { playAlertChime } from '../utils/soundAlert';

const CAPITAL_BOT_STORAGE_KEY = 'tradebot_capital_bot_v1';
const MAX_CONCURRENT_POSITIONS = 3;
const MIN_TRADE_MARGIN_USDT = 5;
const SCAN_INTERVAL_MS = 45_000;
const BOT_INTERVAL: BybitInterval = '15';

function createInitialState(): CapitalBotState {
  try {
    const raw = localStorage.getItem(CAPITAL_BOT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<CapitalBotState>;
      if (parsed && typeof parsed.initialCapitalUsdt === 'number' && parsed.initialCapitalUsdt >= 5) {
        return {
          running: Boolean(parsed.running),
          initialCapitalUsdt: parsed.initialCapitalUsdt,
          cashBalanceUsdt:
            typeof parsed.cashBalanceUsdt === 'number' && Number.isFinite(parsed.cashBalanceUsdt)
              ? Math.max(0, parsed.cashBalanceUsdt)
              : parsed.initialCapitalUsdt,
          startedAt: typeof parsed.startedAt === 'number' ? parsed.startedAt : null,
          lastScanAt: typeof parsed.lastScanAt === 'number' ? parsed.lastScanAt : null,
          totalScans: typeof parsed.totalScans === 'number' ? parsed.totalScans : 0,
          positions: Array.isArray(parsed.positions) ? parsed.positions : [],
          logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 60) : [],
          activeStrategyPlan: parsed.activeStrategyPlan ?? null,
        };
      }
    }
  } catch {
    // ignore corrupted storage
  }
  return {
    running: false,
    initialCapitalUsdt: 50,
    cashBalanceUsdt: 50,
    startedAt: null,
    lastScanAt: null,
    totalScans: 0,
    positions: [],
    logs: [],
  };
}

function makeLog(kind: CapitalBotLogEntry['kind'], message: string): CapitalBotLogEntry {
  return {
    id: `cblog-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: Date.now(),
    kind,
    message,
  };
}

/**
 * Autonomously selects optimal Futures leverage (3x-25x) from volatility, SL distance, and AI confidence.
 * Guarantees Liquidation Price always stays far outside Stop Loss (min 1.65x SL distance).
 */
function pickAutonomousLeverage(params: {
  entryPrice: number;
  stopLoss: number;
  confidence: number;
  atrPct: number | null;
  aiRecommendedLeverage?: number;
}): { leverage: number; reason: string } {
  const { entryPrice, stopLoss, confidence, atrPct, aiRecommendedLeverage } = params;
  const slDistPct = entryPrice > 0 ? Math.abs(entryPrice - stopLoss) / entryPrice : 0.02;

  // Max safe leverage so liquidation (~ 1/L - 0.55%) is at least 1.65x farther than SL
  const safeMaxBySl = slDistPct > 0.002 ? Math.floor(0.95 / (slDistPct * 1.65)) : 20;

  let baseLev = aiRecommendedLeverage && aiRecommendedLeverage >= 2 ? Math.round(aiRecommendedLeverage) : 10;
  const vol = atrPct ?? slDistPct * 100;

  if (vol <= 0.75 && confidence >= 78) {
    baseLev = Math.max(baseLev, 15);
  } else if (vol <= 1.25 && confidence >= 72) {
    baseLev = Math.max(8, Math.min(15, baseLev));
  } else if (vol <= 2.2) {
    baseLev = Math.max(5, Math.min(10, baseLev));
  } else {
    baseLev = Math.max(3, Math.min(6, baseLev));
  }

  const finalLev = Math.max(3, Math.min(25, Math.min(baseLev, Math.max(3, safeMaxBySl))));
  const reason =
    vol <= 0.85
      ? `Volatilitas rendah (${vol.toFixed(2)}%) & konfidensi ${confidence}% → ${finalLev}x`
      : vol <= 1.8
        ? `Volatilitas sedang (${vol.toFixed(2)}%) & SL ${(slDistPct * 100).toFixed(2)}% → ${finalLev}x`
        : `Volatilitas tinggi (${vol.toFixed(2)}%) → leverage defensif ${finalLev}x`;

  return { leverage: finalLev, reason };
}

export function useCapitalBot(params: {
  tickers: TickerInfo[];
  livePricesMap: Record<string, number>;
  soundEnabled: boolean;
  blockedWaitSymbols?: Record<string, { reason: string; updatedAt: number }>;
  onNotify?: (message: string) => void;
}) {
  const { tickers, livePricesMap, soundEnabled, blockedWaitSymbols, onNotify } = params;

  const [botState, setBotState] = useState<CapitalBotState>(() => createInitialState());
  const [scanning, setScanning] = useState<boolean>(false);

  const stateRef = useRef<CapitalBotState>(botState);
  stateRef.current = botState;

  const tickersRef = useRef<TickerInfo[]>(tickers);
  tickersRef.current = tickers;

  const livePricesRef = useRef<Record<string, number>>(livePricesMap);
  livePricesRef.current = livePricesMap;

  const blockedWaitRef = useRef(blockedWaitSymbols || {});
  blockedWaitRef.current = blockedWaitSymbols || {};

  const scanningRef = useRef<boolean>(false);
  const liqConfirmRef = useRef<Record<string, { count: number; firstTs: number }>>({});
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // Persist to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(CAPITAL_BOT_STORAGE_KEY, JSON.stringify(botState));
    } catch {
      // ignore quota errors
    }
  }, [botState]);

  const appendLog = useCallback((kind: CapitalBotLogEntry['kind'], message: string) => {
    setBotState((prev) => ({
      ...prev,
      logs: [makeLog(kind, message), ...prev.logs].slice(0, 60),
    }));
  }, []);

  /**
   * Core Autonomous Futures Scanner & Executor.
   * Freely researches ALL live Perpetual Futures (linear) and deploys available cash into top setups.
   */
  const runAutonomousFuturesScan = useCallback(
    async (opts?: { forceImmediate?: boolean }) => {
      if (scanningRef.current) return;
      const snapshot = stateRef.current;
      if (!snapshot.running && !opts?.forceImmediate) return;

      const activePositions = snapshot.positions.filter(
        (p) => p.status === 'OPEN' || p.status === 'PENDING'
      );
      const slotsLeft = MAX_CONCURRENT_POSITIONS - activePositions.length;
      if (slotsLeft <= 0) {
        setBotState((prev) => ({ ...prev, lastScanAt: Date.now() }));
        return;
      }

      if (snapshot.cashBalanceUsdt < MIN_TRADE_MARGIN_USDT) {
        setBotState((prev) => ({ ...prev, lastScanAt: Date.now() }));
        return;
      }

      // Strictly select Bybit Perpetual Futures (category === 'linear')
      const futuresTickers = tickersRef.current.filter(
        (t) => t.category === 'linear' && t.lastPrice > 0 && t.turnover24h >= 4_000_000
      );

      if (futuresTickers.length === 0) {
        appendLog('INFO', 'Menunggu data pasar Futures real-time termuat sebelum pemindaian...');
        return;
      }

      scanningRef.current = true;
      setScanning(true);

      try {
        const nowGuard = Date.now();
        const activeKeys = new Set(activePositions.map((p) => `${p.category}:${p.symbol}`));
        // Strictly exclude any coin recently flagged WAIT & SEE by Analis Kuantitatif (60-minute protection)
        for (const [waitSym, entry] of Object.entries(blockedWaitRef.current || {})) {
          if (entry && nowGuard - entry.updatedAt < 60 * 60 * 1000) {
            activeKeys.add(`linear:${waitSym}`);
            activeKeys.add(`spot:${waitSym}`);
          }
        }
        const candidates = selectCandidateCoinsForAiScan(
          futuresTickers,
          activeKeys,
          '',
          'linear',
          12
        );

        if (candidates.length === 0) {
          appendLog('INFO', 'Belum ada kontrak Futures baru dengan likuiditas sehat di luar posisi aktif.');
          setBotState((prev) => ({
            ...prev,
            lastScanAt: Date.now(),
            totalScans: prev.totalScans + 1,
          }));
          return;
        }

        const chosenSetups: {
          ticker: TickerInfo;
          strategy: AIStrategyRecommendation;
          atrPct: number | null;
        }[] = [];

        let usedQuantServer = false;
        let serverRegimeNote = '';
        let serverRejections: string[] = [];

        // Stage 1: Unified Quant Analyst Deep-Scan (EMA20/50 + RSI14 + ATR14 + Swing S/R + RSS Global News + R:R >= 1:2)
        if (isBackendProxyAvailable()) {
          try {
            const res = await fetch('/api/ai/deep-scan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                candidates: candidates.map((t) => ({
                  symbol: t.symbol,
                  category: 'linear',
                  lastPrice: t.lastPrice,
                  price24hPcnt: t.price24hPcnt,
                  turnover24h: t.turnover24h,
                  fundingRate: t.fundingRate,
                  openInterestValue: t.openInterestValue,
                })),
                interval: BOT_INTERVAL,
                maxToAdd: slotsLeft,
                targetTp: 'TP2',
              }),
            });
            const data = await res.json().catch(() => null);
            if (res.ok && data?.ok) {
              usedQuantServer = true;
              serverRegimeNote = String(data.marketRegimeNote || '');
              serverRejections = Array.isArray(data.rejectedNotes)
                ? data.rejectedNotes.map(String)
                : [];
              if (Array.isArray(data.selections) && data.selections.length > 0) {
                for (const sel of data.selections) {
                  const matchedTicker = candidates.find((c) => c.symbol === sel.symbol);
                  const strat = sel.strategy as AIStrategyRecommendation | undefined;
                  if (
                    matchedTicker &&
                    strat &&
                    (strat.action === 'LONG' || strat.action === 'SHORT') &&
                    strat.entryPrice > 0 &&
                    strat.stopLoss > 0 &&
                    strat.takeProfit1 > 0
                  ) {
                    chosenSetups.push({
                      ticker: matchedTicker,
                      strategy: { ...strat, category: 'linear' },
                      atrPct: null,
                    });
                  }
                }
              }
            }
          } catch {
            // Fall through smoothly to offline multi-TF + ML/Quant research engine
          }
        }

        // Stage 2: Offline fallback ONLY if server Quant Analyst engine was unreachable
        if (!usedQuantServer && chosenSetups.length === 0) {
          const studyPool = candidates.slice(0, 8);
          const evaluated: {
            ticker: TickerInfo;
            strategy: AIStrategyRecommendation;
            atrPct: number | null;
            rankScore: number;
          }[] = [];

          for (let i = 0; i < studyPool.length; i += 4) {
            const batch = studyPool.slice(i, i + 4);
            const results = await Promise.allSettled(
              batch.map(async (t) => {
                const [kRes, mtfRes, obRes] = await Promise.all([
                  fetchBybitKline('linear', t.symbol, BOT_INTERVAL, 120),
                  fetchBybitMtfSummaries('linear', t.symbol),
                  fetchBybitOrderbook('linear', t.symbol, 20),
                ]);
                if (!kRes.ok || !Array.isArray(kRes.candles) || kRes.candles.length < 35) {
                  return null;
                }
                const livePx = livePricesRef.current[`linear:${t.symbol}`] || t.lastPrice;
                const snap = computeIndicatorSnapshot(kRes.candles);
                const obAnalysis = obRes.ok
                  ? analyzeOrderbookDepth({ bids: obRes.bids || [], asks: obRes.asks || [] }, livePx)
                  : {
                      spreadPct: 0.04,
                      imbalancePct: 0,
                      bidDepthTotal: 0,
                      askDepthTotal: 0,
                      top5BidNotionalUsd: 0,
                      top5AskNotionalUsd: 0,
                      depthRatioBidToAsk: 1,
                      strongestBidWall: null,
                      strongestAskWall: null,
                      liquidityBias: 'BALANCED' as const,
                      summaryText: '',
                    };

                const strat = buildLocalStrategyFallback({
                  symbol: t.symbol,
                  category: 'linear',
                  interval: BOT_INTERVAL,
                  triggerReason: 'AUTO_CANDLE_CLOSE',
                  currentPrice: livePx,
                  price24hPcnt: t.price24hPcnt,
                  indicators: snap,
                  orderbookSummary: obAnalysis,
                  takerFlowSummary: { buyPct: 50, sellPct: 50 },
                  mtfSummaries: mtfRes.ok && mtfRes.timeframes ? mtfRes.timeframes : [],
                  maxLeverage: 25,
                  candles: kRes.candles,
                  forceDirectional: false,
                  entryStyle: 'LIMIT_PULLBACK',
                });

                if (!isHighConvictionSetup(strat, snap, t.price24hPcnt)) return null;

                const conf = strat.confluenceScore ?? strat.confidence;
                const mlBonus = Math.abs(strat.tvAiSignals?.compositeScore ?? 0) * 0.25;
                const volBonus =
                  snap.volumeVerdict === 'SURGE'
                    ? 10
                    : snap.volumeVerdict === 'EXPANDING'
                      ? 6
                      : snap.volumeVerdict === 'WEAK'
                        ? -12
                        : 0;

                return {
                  ticker: t,
                  strategy: strat,
                  atrPct: snap.atrPct,
                  rankScore: conf + mlBonus + volBonus,
                };
              })
            );

            for (const r of results) {
              if (r.status === 'fulfilled' && r.value) {
                evaluated.push(r.value);
              }
            }
          }

          evaluated.sort((a, b) => b.rankScore - a.rankScore);
          const qualified = evaluated.filter((e) => {
            const conf = e.strategy.confluenceScore ?? e.strategy.confidence;
            const riskDist = Math.abs(e.strategy.entryPrice - e.strategy.stopLoss);
            const rewardDist = Math.abs(
              (e.strategy.takeProfit2 || e.strategy.takeProfit1) - e.strategy.entryPrice
            );
            const rr = riskDist > 0 ? rewardDist / riskDist : 0;
            return conf >= 70 && rr >= 2.0;
          });

          for (const item of qualified.slice(0, slotsLeft)) {
            chosenSetups.push({
              ticker: item.ticker,
              strategy: item.strategy,
              atrPct: item.atrPct,
            });
          }
        }

        if (chosenSetups.length === 0) {
          const rejectHint =
            serverRejections.length > 0 ? ` (${serverRejections.slice(0, 2).join(' · ')})` : '';
          const waitLogMessage = serverRegimeNote
            ? `${serverRegimeNote} Menahan modal tetap aman (Wait & See).${rejectHint}`
            : `Otak Analis Kuantitatif meneliti ${candidates.length} kontrak Futures (EMA20/50, RSI, ATR, Swing S/R & RSS berita) — kondisi belum ideal, menahan modal tetap aman hingga sinyal R:R ≥ 1:2 muncul.`;
          setBotState((prev) => ({
            ...prev,
            lastScanAt: Date.now(),
            totalScans: prev.totalScans + 1,
            logs: [makeLog('INFO', waitLogMessage), ...prev.logs].slice(0, 60),
          }));
          return;
        }

        // Fetch live fee rates for chosen Futures contracts
        const feeRatesList = await Promise.all(
          chosenSetups.map((item) => fetchBybitFeeRate('linear', item.ticker.symbol))
        );

        // Re-read latest state right before committing positions
        const latestState = stateRef.current;
        if (!latestState.running && !opts?.forceImmediate) return;

        const now = Date.now();
        let remainingCash = latestState.cashBalanceUsdt;
        const currentActiveSyms = new Set(
          latestState.positions
            .filter((p) => p.status === 'OPEN' || p.status === 'PENDING')
            .map((p) => p.symbol)
        );
        const currentOpenCount = currentActiveSyms.size;
        const allowedToOpen = Math.max(0, MAX_CONCURRENT_POSITIONS - currentOpenCount);

        const createdPositions: CapitalBotPosition[] = [];
        const newLogs: CapitalBotLogEntry[] = [];

        for (let idx = 0; idx < Math.min(chosenSetups.length, allowedToOpen); idx++) {
          const { ticker, strategy, atrPct } = chosenSetups[idx];
          if (currentActiveSyms.has(ticker.symbol)) continue;
          if (remainingCash < MIN_TRADE_MARGIN_USDT) break;

          const remainingSlots = allowedToOpen - createdPositions.length;
          // Smart autonomous capital sizing: split available capital cleanly across remaining slots (leaving ~10% buffer if multi-slot)
          const targetFraction =
            remainingSlots >= 3 ? 0.32 : remainingSlots === 2 ? 0.45 : 0.85;
          const rawMargin = Math.floor(remainingCash * targetFraction * 100) / 100;
          const marginUsdt = Math.min(
            remainingCash,
            Math.max(MIN_TRADE_MARGIN_USDT, rawMargin)
          );
          if (marginUsdt < MIN_TRADE_MARGIN_USDT) break;

          const livePx = livePricesRef.current[`linear:${ticker.symbol}`] || ticker.lastPrice;
          if (!livePx || livePx <= 0) continue;

          // Keep AI's structural entry price, nudging only if unfavorably crossed
          let entryPrice = strategy.entryPrice;
          if (strategy.action === 'LONG' && entryPrice > livePx * 1.001) {
            entryPrice = livePx;
          } else if (strategy.action === 'SHORT' && entryPrice < livePx * 0.999) {
            entryPrice = livePx;
          }

          const { leverage, reason: leverageReason } = pickAutonomousLeverage({
            entryPrice,
            stopLoss: strategy.stopLoss,
            confidence: strategy.confidence,
            atrPct,
            aiRecommendedLeverage: strategy.recommendedLeverage,
          });

          const liqPrice =
            strategy.action === 'LONG'
              ? entryPrice * (1 - 1 / leverage + 0.00555)
              : entryPrice * (1 + 1 / leverage - 0.00555);

          // Guarantee Stop Loss is strictly safer than Liquidation Price (22% safety cushion)
          let safeStopLoss = strategy.stopLoss;
          if (strategy.action === 'LONG') {
            const safeFloor = liqPrice + (entryPrice - liqPrice) * 0.22;
            if (safeStopLoss <= safeFloor) safeStopLoss = safeFloor;
          } else {
            const safeCeil = liqPrice - (liqPrice - entryPrice) * 0.22;
            if (safeStopLoss >= safeCeil) safeStopLoss = safeCeil;
          }

          const isWaitingLimit =
            (strategy.action === 'LONG' && entryPrice < livePx * 0.9985) ||
            (strategy.action === 'SHORT' && entryPrice > livePx * 1.0015);
          const initialStatus: 'PENDING' | 'OPEN' = isWaitingLimit ? 'PENDING' : 'OPEN';
          const executionRole: 'MAKER' | 'TAKER' = isWaitingLimit ? 'MAKER' : 'TAKER';

          const feeRes = feeRatesList[idx];
          const defaultRates = getBybitDefaultFeeRates('linear');
          const makerFeeRate = feeRes?.ok && feeRes.feeRate ? feeRes.feeRate.makerFeeRate : defaultRates.makerFeeRate;
          const takerFeeRate = feeRes?.ok && feeRes.feeRate ? feeRes.feeRate.takerFeeRate : defaultRates.takerFeeRate;

          const quantity = (marginUsdt * leverage) / entryPrice;
          const openFeeUsdt = calcOpenFeeUsdt(
            entryPrice,
            quantity,
            executionRole,
            makerFeeRate,
            takerFeeRate
          );

          const botReason =
            strategy.researchReport?.entryPrecisionReason ||
            strategy.summary ||
            `${strategy.setupName} · Konfidensi ${strategy.confidence}%`;

          const newPos: CapitalBotPosition = {
            id: `cbot-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            symbol: ticker.symbol,
            category: 'linear',
            interval: BOT_INTERVAL,
            side: strategy.action as 'LONG' | 'SHORT',
            leverage,
            marginUsdt,
            quantity,
            entryPrice,
            stopLoss: safeStopLoss,
            initialStopLoss: safeStopLoss,
            takeProfit1: strategy.takeProfit1,
            takeProfit2: strategy.takeProfit2 > 0 ? strategy.takeProfit2 : strategy.takeProfit1,
            takeProfit3:
              strategy.takeProfit3 > 0
                ? strategy.takeProfit3
                : strategy.takeProfit2 > 0
                  ? strategy.takeProfit2
                  : strategy.takeProfit1,
            liqPrice,
            executionRole,
            makerFeeRate,
            takerFeeRate,
            openFeeUsdt,
            status: initialStatus,
            breakevenLocked: false,
            tp1Reached: false,
            confidence: strategy.confidence,
            setupName: strategy.setupName || 'Autonomous Futures Setup',
            botReason,
            leverageReason,
            createdAt: now,
            filledAt: initialStatus === 'OPEN' ? now : undefined,
          };

          remainingCash = Math.max(0, Number((remainingCash - marginUsdt).toFixed(4)));
          currentActiveSyms.add(ticker.symbol);
          createdPositions.push(newPos);
          newLogs.push(
            makeLog(
              'ENTRY',
              `Bot memilih ${newPos.symbol} ${newPos.side} ${newPos.leverage}x · Modal $${marginUsdt.toFixed(2)} (Notional $${(marginUsdt * leverage).toFixed(0)}) di ${formatPrice(entryPrice)} · ${leverageReason}.`
            )
          );
        }

        if (createdPositions.length > 0) {
          setBotState((prev) => ({
            ...prev,
            cashBalanceUsdt: remainingCash,
            lastScanAt: now,
            totalScans: prev.totalScans + 1,
            positions: [...createdPositions, ...prev.positions].slice(0, 120),
            logs: [...newLogs, ...prev.logs].slice(0, 60),
          }));
          if (soundEnabled) playAlertChime('TARGET');
          onNotifyRef.current?.(
            `Bot Modal membuka ${createdPositions.length} posisi Futures baru (${createdPositions
              .map((p) => `${p.symbol} ${p.side} ${p.leverage}x`)
              .join(', ')}).`
          );
        } else {
          setBotState((prev) => ({
            ...prev,
            lastScanAt: now,
            totalScans: prev.totalScans + 1,
          }));
        }
      } finally {
        scanningRef.current = false;
        setScanning(false);
      }
    },
    [appendLog, soundEnabled]
  );

  const runScanRef = useRef(runAutonomousFuturesScan);
  runScanRef.current = runAutonomousFuturesScan;

  // Periodic autonomous reinvestment loop while Bot is running (never restarts on 200ms ticker flushes)
  const hasFuturesTickers = tickers.some((t) => t.category === 'linear' && t.lastPrice > 0);
  useEffect(() => {
    if (!botState.running || !hasFuturesTickers) return;
    const kick = setTimeout(() => {
      void runScanRef.current({ forceImmediate: false });
    }, 900);
    const timer = setInterval(() => {
      void runScanRef.current({ forceImmediate: false });
    }, SCAN_INTERVAL_MS);
    return () => {
      clearTimeout(kick);
      clearInterval(timer);
    };
  }, [botState.running, hasFuturesTickers]);

  // Real-time Position Monitor: Limit Fill, TP1 Breakeven Auto-Lock, TP2 Close, SL Close, Multi-Tick Liq Guard
  useEffect(() => {
    const prev = stateRef.current;
    const hasActive = prev.positions.some((p) => p.status === 'PENDING' || p.status === 'OPEN');
    if (!hasActive) return;

    const nowTs = Date.now();
    let changed = false;
    let cashDelta = 0;
    const newLogs: CapitalBotLogEntry[] = [];
    let chimeKind: 'TARGET' | 'WARNING' | null = null;
    let bannerMsg: string | null = null;

    const nextPositions = prev.positions.map((pos) => {
      if (pos.status !== 'PENDING' && pos.status !== 'OPEN') return pos;

      // Strict linear Futures lookup only — never mix categories
      const price = livePricesMap[`linear:${pos.symbol}`];
      if (!price || price <= 0) return pos;

      if (pos.status === 'PENDING') {
        const touched = pos.side === 'LONG' ? price <= pos.entryPrice : price >= pos.entryPrice;
        if (touched) {
          changed = true;
          chimeKind = 'TARGET';
          const openFeeUsdt = calcOpenFeeUsdt(
            pos.entryPrice,
            pos.quantity,
            'MAKER',
            pos.makerFeeRate,
            pos.takerFeeRate
          );
          newLogs.push(
            makeLog(
              'ENTRY',
              `Limit ${pos.symbol} ${pos.side} ${pos.leverage}x tereksekusi di ${formatPrice(pos.entryPrice)}.`
            )
          );
          return {
            ...pos,
            status: 'OPEN' as const,
            executionRole: 'MAKER' as const,
            openFeeUsdt,
            filledAt: nowTs,
          };
        }
        return pos;
      }

      // OPEN position evaluation
      const hitSl =
        pos.stopLoss > 0 &&
        (pos.side === 'LONG' ? price <= pos.stopLoss : price >= pos.stopLoss);
      const hitTp1 =
        pos.takeProfit1 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit1 : price <= pos.takeProfit1);
      const hitTp2 =
        pos.takeProfit2 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit2 : price <= pos.takeProfit2);

      const slSaferThanLiq =
        pos.stopLoss > 0 &&
        (pos.liqPrice <= 0 ||
          (pos.side === 'LONG' ? pos.stopLoss > pos.liqPrice : pos.stopLoss < pos.liqPrice));

      // 1. Stop Loss (checked BEFORE liquidation whenever SL is strictly safer than Liq)
      if (hitSl && slSaferThanLiq) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        const grossPnl =
          (pos.side === 'LONG' ? pos.stopLoss - pos.entryPrice : pos.entryPrice - pos.stopLoss) *
          pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.stopLoss,
          pos.quantity,
          'TAKER',
          pos.makerFeeRate,
          pos.takerFeeRate
        );
        const totalFeeUsdt = pos.openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        const returned = Math.max(0, pos.marginUsdt + realized);
        cashDelta += returned;
        const isBeWin = realized >= 0;
        chimeKind = isBeWin ? 'TARGET' : 'WARNING';
        const reasonText = pos.breakevenLocked
          ? `Breakeven Protect ${pos.symbol} ${pos.side} ${pos.leverage}x terkunci (${realized >= 0 ? '+' : '-'}$${Math.abs(realized).toFixed(2)} bersih).`
          : `Stop Loss ${pos.symbol} ${pos.side} ${pos.leverage}x di ${formatPrice(pos.stopLoss)} (${realized >= 0 ? '+' : '-'}$${Math.abs(realized).toFixed(2)} bersih). Modal dikembalikan ke dompet Bot.`;
        newLogs.push(makeLog(isBeWin ? 'PROTECT' : 'LOSS', reasonText));
        bannerMsg = reasonText;
        return {
          ...pos,
          status: (isBeWin ? 'TP_HIT' : 'SL_HIT') as 'TP_HIT' | 'SL_HIT',
          closedPrice: pos.stopLoss,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnlUsdt: realized,
        };
      }

      // 2. Target Profit (TP2 full take-profit)
      if (hitTp2) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        chimeKind = 'TARGET';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.takeProfit2 - pos.entryPrice
            : pos.entryPrice - pos.takeProfit2) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.takeProfit2,
          pos.quantity,
          'TAKER',
          pos.makerFeeRate,
          pos.takerFeeRate
        );
        const totalFeeUsdt = pos.openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        const returned = Math.max(0, pos.marginUsdt + realized);
        cashDelta += returned;
        const msg = `Take Profit ${pos.symbol} ${pos.side} ${pos.leverage}x tercapai! Profit bersih +$${Math.max(0, realized).toFixed(2)} otomatis masuk saldo Bot.`;
        newLogs.push(makeLog('PROFIT', msg));
        bannerMsg = msg;
        return {
          ...pos,
          status: 'TP_HIT' as const,
          tp1Reached: true,
          closedPrice: pos.takeProfit2,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnlUsdt: realized,
        };
      }

      // 3. Auto-Breakeven Protection when TP1 is touched
      if (hitTp1 && !pos.breakevenLocked) {
        changed = true;
        const feeBufferPct = (pos.makerFeeRate + pos.takerFeeRate) * 1.4 + 0.0005;
        const beStop =
          pos.side === 'LONG'
            ? pos.entryPrice * (1 + feeBufferPct)
            : pos.entryPrice * (1 - feeBufferPct);
        newLogs.push(
          makeLog(
            'PROTECT',
            `${pos.symbol} menyentuh TP1 — Bot otomatis menggeser SL ke Breakeven (${formatPrice(beStop)}) sambil membidik TP2.`
          )
        );
        return {
          ...pos,
          tp1Reached: true,
          breakevenLocked: true,
          stopLoss: beStop,
        };
      }

      // 4. Multi-tick confirmed Liquidation Guard (fallback only if SL was somehow beyond Liq)
      const hitLiq =
        pos.liqPrice > 0 &&
        (pos.side === 'LONG' ? price <= pos.liqPrice : price >= pos.liqPrice);
      if (hitLiq) {
        const openedAt = pos.filledAt || pos.createdAt || 0;
        const ageMs = nowTs - openedAt;
        const prevConf = liqConfirmRef.current[pos.id];
        const nextCount = prevConf ? prevConf.count + 1 : 1;
        const firstTs = prevConf ? prevConf.firstTs : nowTs;
        liqConfirmRef.current[pos.id] = { count: nextCount, firstTs };
        if (ageMs >= 3000 && nextCount >= 2 && nowTs - firstTs >= 1500) {
          delete liqConfirmRef.current[pos.id];
          changed = true;
          chimeKind = 'WARNING';
          newLogs.push(
            makeLog(
              'LOSS',
              `${pos.symbol} ${pos.side} ${pos.leverage}x terkena likuidasi di ${formatPrice(pos.liqPrice)}.`
            )
          );
          return {
            ...pos,
            status: 'LIQUIDATED' as const,
            closedPrice: pos.liqPrice,
            closedAt: nowTs,
            grossPnlUsdt: -pos.marginUsdt,
            closeFeeUsdt: 0,
            totalFeeUsdt: pos.openFeeUsdt,
            realizedPnlUsdt: -pos.marginUsdt,
          };
        }
      } else if (liqConfirmRef.current[pos.id]) {
        delete liqConfirmRef.current[pos.id];
      }

      return pos;
    });

    if (changed) {
      setBotState((cur) => ({
        ...cur,
        cashBalanceUsdt: Number(Math.max(0, cur.cashBalanceUsdt + cashDelta).toFixed(4)),
        positions: nextPositions,
        logs: [...newLogs, ...cur.logs].slice(0, 60),
      }));
      if (chimeKind && soundEnabled) playAlertChime(chimeKind);
      if (bannerMsg) onNotifyRef.current?.(bannerMsg);
    }
  }, [livePricesMap, soundEnabled]);

  // 1-Click Start Bot with Capital Amount (e.g. $50)
  const startBotWithCapital = useCallback(
    (capitalUsdt: number) => {
      const safeCap = Math.max(5, Math.min(1_000_000, Number(capitalUsdt) || 50));
      const now = Date.now();
      const prev = stateRef.current;
      const hasOpenOrHistory = prev.positions.length > 0;

      // If starting fresh or user explicitly changed capital while flat with no open positions, align capital cleanly
      const activeCount = prev.positions.filter(
        (p) => p.status === 'OPEN' || p.status === 'PENDING'
      ).length;
      const shouldResetCapital = !hasOpenOrHistory || (activeCount === 0 && Math.abs(prev.initialCapitalUsdt - safeCap) > 0.01);

      const nextState: CapitalBotState = {
        ...prev,
        running: true,
        initialCapitalUsdt: shouldResetCapital ? safeCap : prev.initialCapitalUsdt,
        cashBalanceUsdt: shouldResetCapital ? safeCap : prev.cashBalanceUsdt,
        startedAt: prev.startedAt || now,
        positions: shouldResetCapital ? [] : prev.positions,
        logs: [
          makeLog(
            'INFO',
            `Bot Modal Otonom AKTIF dengan modal $${(shouldResetCapital ? safeCap : prev.cashBalanceUsdt).toFixed(2)}. Bot bebas memilih koin Futures & leverage optimal secara otomatis.`
          ),
          ...prev.logs,
        ].slice(0, 60),
      };
      stateRef.current = nextState;
      setBotState(nextState);
      void runScanRef.current({ forceImmediate: true });
    },
    []
  );

  // Stop Bot (pauses new entries; open positions stay monitored or user can close manually)
  const stopBot = useCallback(() => {
    setBotState((prev) => ({
      ...prev,
      running: false,
      logs: [
        makeLog(
          'INFO',
          'Bot Modal dijeda. Posisi aktif tetap dipantau TP/SL-nya, dan tidak ada entry baru sampai dijalankan lagi.'
        ),
        ...prev.logs,
      ].slice(0, 60),
    }));
  }, []);

  // Close a single active/pending position manually and return cash+PnL to bot wallet
  const closePositionManually = useCallback((id: string) => {
    const prev = stateRef.current;
    const target = prev.positions.find((p) => p.id === id);
    if (!target || (target.status !== 'OPEN' && target.status !== 'PENDING')) return;

    const nowTs = Date.now();
    if (target.status === 'PENDING') {
      setBotState((cur) => ({
        ...cur,
        cashBalanceUsdt: Number((cur.cashBalanceUsdt + target.marginUsdt).toFixed(4)),
        positions: cur.positions.filter((p) => p.id !== id),
        logs: [
          makeLog('INFO', `Order limit ${target.symbol} dibatalkan. Margin $${target.marginUsdt.toFixed(2)} dikembalikan ke saldo Bot.`),
          ...cur.logs,
        ].slice(0, 60),
      }));
      return;
    }

    const closePx = livePricesRef.current[`linear:${target.symbol}`] || target.entryPrice;
    const grossPnl =
      (target.side === 'LONG' ? closePx - target.entryPrice : target.entryPrice - closePx) *
      target.quantity;
    const closeFeeUsdt = calcCloseFeeUsdt(
      closePx,
      target.quantity,
      'TAKER',
      target.makerFeeRate,
      target.takerFeeRate
    );
    const totalFeeUsdt = target.openFeeUsdt + closeFeeUsdt;
    const realized = grossPnl - totalFeeUsdt;
    const returned = Math.max(0, target.marginUsdt + realized);

    setBotState((cur) => ({
      ...cur,
      cashBalanceUsdt: Number((cur.cashBalanceUsdt + returned).toFixed(4)),
      positions: cur.positions.map((p) =>
        p.id === id
          ? {
              ...p,
              status: 'CLOSED' as const,
              closedPrice: closePx,
              closedAt: nowTs,
              grossPnlUsdt: grossPnl,
              closeFeeUsdt,
              totalFeeUsdt,
              realizedPnlUsdt: realized,
            }
          : p
      ),
      logs: [
        makeLog(
          realized >= 0 ? 'PROFIT' : 'LOSS',
          `Posisi ${target.symbol} ${target.side} ${target.leverage}x ditutup manual di ${formatPrice(closePx)} (${realized >= 0 ? '+' : '-'}$${Math.abs(realized).toFixed(2)} bersih).`
        ),
        ...cur.logs,
      ].slice(0, 60),
    }));
  }, []);

  // Stop & Reset Wallet back to chosen capital
  const resetBotWallet = useCallback((capitalUsdt: number) => {
    const safeCap = Math.max(5, Math.min(1_000_000, Number(capitalUsdt) || 50));
    const fresh: CapitalBotState = {
      running: false,
      initialCapitalUsdt: safeCap,
      cashBalanceUsdt: safeCap,
      startedAt: null,
      lastScanAt: null,
      totalScans: 0,
      positions: [],
      logs: [makeLog('INFO', `Dompet Bot Modal direset ke $${safeCap.toFixed(2)}. Siap dijalankan dengan 1x klik.`)],
    };
    stateRef.current = fresh;
    setBotState(fresh);
  }, []);

  // Computed Real-Time Portfolio Metrics
  const metrics = useMemo(() => {
    const activePositions = botState.positions.filter(
      (p) => p.status === 'OPEN' || p.status === 'PENDING'
    );
    const closedPositions = botState.positions.filter(
      (p) => p.status !== 'OPEN' && p.status !== 'PENDING'
    );

    let allocatedMarginUsdt = 0;
    let unrealizedPnlUsdt = 0;
    for (const p of activePositions) {
      allocatedMarginUsdt += p.marginUsdt;
      if (p.status === 'OPEN') {
        const px = livePricesMap[`linear:${p.symbol}`] || p.entryPrice;
        const gross = (p.side === 'LONG' ? px - p.entryPrice : p.entryPrice - px) * p.quantity;
        const estCloseFee = calcCloseFeeUsdt(px, p.quantity, 'TAKER', p.makerFeeRate, p.takerFeeRate);
        unrealizedPnlUsdt += gross - p.openFeeUsdt - estCloseFee;
      }
    }

    let realizedPnlUsdt = 0;
    let totalFeesUsdt = 0;
    let wins = 0;
    let losses = 0;
    for (const p of closedPositions) {
      const r = p.realizedPnlUsdt ?? 0;
      realizedPnlUsdt += r;
      totalFeesUsdt += p.totalFeeUsdt ?? p.openFeeUsdt;
      if (r >= 0) wins += 1;
      else losses += 1;
    }

    const totalEquityUsdt = Math.max(
      0,
      botState.cashBalanceUsdt + allocatedMarginUsdt + unrealizedPnlUsdt
    );
    const netPnlUsdt = totalEquityUsdt - botState.initialCapitalUsdt;
    const totalReturnPct =
      botState.initialCapitalUsdt > 0 ? (netPnlUsdt / botState.initialCapitalUsdt) * 100 : 0;
    const winRatePct = wins + losses > 0 ? (wins / (wins + losses)) * 100 : 0;

    return {
      activePositions,
      closedPositions,
      allocatedMarginUsdt,
      unrealizedPnlUsdt,
      realizedPnlUsdt,
      totalFeesUsdt,
      totalEquityUsdt,
      netPnlUsdt,
      totalReturnPct,
      wins,
      losses,
      winRatePct,
    };
  }, [botState, livePricesMap]);

  // Clear saved strategy plan banner
  const clearActiveStrategyPlan = useCallback(() => {
    setBotState((prev) => ({ ...prev, activeStrategyPlan: null }));
  }, []);

  // 1-Click Apply from Quant Analyst Report -> Bot Modal (Execute or Wait & See Pause)
  const applyQuantAnalystReport = useCallback(
    async (
      report: QuantAnalystReport
    ): Promise<{ ok: boolean; mode: 'EXECUTED' | 'PAUSED_WAIT' | 'PLAN_ONLY'; message: string }> => {
      const now = Date.now();
      const suggestedLev = Math.max(
        1,
        Math.min(
          20,
          Math.round((report.suggestedLeverageMin + report.suggestedLeverageMax) / 2) || 5
        )
      );

      const strategyPlan: CapitalBotStrategyPlan = {
        id: report.id,
        symbol: report.symbol,
        recommendedBot: report.recommendedBot,
        recommendedBotLabel: report.recommendedBotLabel,
        bias: report.bias,
        sentiment: report.sentiment,
        entryZoneLow: report.entryZoneLow,
        entryZoneHigh: report.entryZoneHigh,
        tp1: report.tp1,
        tp2: report.tp2,
        stopLoss: report.stopLoss,
        riskRewardLabel: report.riskRewardLabel,
        suggestedLeverage: suggestedLev,
        gridParams: report.gridParams,
        dcaParams: report.dcaParams,
        invalidationSummary:
          report.invalidationConditions[0] ||
          report.riskWarnings[0] ||
          'Hentikan bot bila menembus batas Stop Loss.',
        appliedAt: now,
      };

      // Mode 1: WAIT & SEE -> Immediately pause Bot Modal to protect capital
      if (report.recommendedBot === 'WAIT_AND_SEE' || report.bias === 'WAIT') {
        setBotState((prev) => ({
          ...prev,
          running: false,
          activeStrategyPlan: strategyPlan,
          logs: [
            makeLog(
              'PROTECT',
              `Analis AI (${report.symbol}) merekomendasikan WAIT & SEE: Bot Modal dijeda otomatis. ${report.botRationale}`
            ),
            ...prev.logs,
          ].slice(0, 60),
        }));
        return {
          ok: true,
          mode: 'PAUSED_WAIT',
          message: `Bot Modal dijeda otomatis sesuai rekomendasi WAIT & SEE untuk ${report.symbol}.`,
        };
      }

      // Mode 2: Executable Strategy (LONG / SHORT / GRID / DCA / SNIPER / TREND)
      const prev = stateRef.current;
      const activePositions = prev.positions.filter(
        (p) => p.status === 'OPEN' || p.status === 'PENDING'
      );

      const hasDuplicate = activePositions.some((p) => p.symbol === report.symbol);
      if (hasDuplicate) {
        setBotState((cur) => ({
          ...cur,
          activeStrategyPlan: strategyPlan,
          logs: [
            makeLog(
              'INFO',
              `Rencana ${report.recommendedBotLabel} untuk ${report.symbol} disimpan (posisi ${report.symbol} sudah aktif di Bot Modal).`
            ),
            ...cur.logs,
          ].slice(0, 60),
        }));
        return {
          ok: true,
          mode: 'PLAN_ONLY',
          message: `Rencana ${report.recommendedBotLabel} tersimpan; posisi ${report.symbol} sudah aktif di Bot Modal.`,
        };
      }

      let baseCash = prev.cashBalanceUsdt;
      let nextInitialCapital = prev.initialCapitalUsdt;
      if (baseCash < MIN_TRADE_MARGIN_USDT && activePositions.length === 0) {
        baseCash = Math.max(50, prev.initialCapitalUsdt || 50);
        nextInitialCapital = baseCash;
      }

      if (baseCash < MIN_TRADE_MARGIN_USDT) {
        setBotState((cur) => ({
          ...cur,
          activeStrategyPlan: strategyPlan,
          logs: [
            makeLog(
              'INFO',
              `Rencana ${report.recommendedBotLabel} (${report.symbol}) disimpan, namun kas tersedia ($${baseCash.toFixed(2)}) di bawah minimum margin $${MIN_TRADE_MARGIN_USDT}.`
            ),
            ...cur.logs,
          ].slice(0, 60),
        }));
        return {
          ok: false,
          mode: 'PLAN_ONLY',
          message: `Kas Bot Modal ($${baseCash.toFixed(2)}) belum cukup untuk entry baru (min $${MIN_TRADE_MARGIN_USDT}). Rencana strategi tetap disimpan.`,
        };
      }

      const side: 'LONG' | 'SHORT' = report.bias === 'SHORT' ? 'SHORT' : 'LONG';
      const livePx = livePricesRef.current[`linear:${report.symbol}`] || report.currentPrice;
      const midZone =
        report.entryZoneLow && report.entryZoneHigh
          ? report.recommendedBot === 'AI_GRID_BOT'
            ? report.entryZoneLow
            : (report.entryZoneLow + report.entryZoneHigh) / 2
          : livePx;
      let entryPrice = midZone > 0 ? midZone : livePx;
      if (livePx > 0) {
        if (side === 'LONG' && entryPrice > livePx * 1.002) entryPrice = livePx;
        if (side === 'SHORT' && entryPrice < livePx * 0.998) entryPrice = livePx;
      }

      const rawStopLoss =
        report.stopLoss && report.stopLoss > 0
          ? report.stopLoss
          : side === 'LONG'
            ? entryPrice * 0.975
            : entryPrice * 1.025;

      const slDistPct = Math.abs(entryPrice - rawStopLoss) / Math.max(entryPrice, 1e-8);
      const maxSafeLevBySl = slDistPct > 0 ? Math.floor(0.55 / slDistPct) : suggestedLev;
      const leverage = Math.max(
        2,
        Math.min(20, Math.min(suggestedLev, Math.max(2, maxSafeLevBySl)))
      );

      const liqPrice =
        side === 'LONG'
          ? entryPrice * (1 - 1 / leverage + 0.00555)
          : entryPrice * (1 + 1 / leverage - 0.00555);

      let safeStopLoss = rawStopLoss;
      if (side === 'LONG') {
        const safeFloor = liqPrice + (entryPrice - liqPrice) * 0.22;
        if (safeStopLoss <= safeFloor) safeStopLoss = safeFloor;
        if (safeStopLoss >= entryPrice) safeStopLoss = entryPrice * 0.985;
      } else {
        const safeCeil = liqPrice - (liqPrice - entryPrice) * 0.22;
        if (safeStopLoss >= safeCeil) safeStopLoss = safeCeil;
        if (safeStopLoss <= entryPrice) safeStopLoss = entryPrice * 1.015;
      }

      const riskUnit = Math.abs(entryPrice - safeStopLoss);
      const tp1 =
        report.tp1 && ((side === 'LONG' && report.tp1 > entryPrice) || (side === 'SHORT' && report.tp1 < entryPrice))
          ? report.tp1
          : side === 'LONG'
            ? entryPrice + riskUnit * 2.0
            : entryPrice - riskUnit * 2.0;
      const tp2 =
        report.tp2 && ((side === 'LONG' && report.tp2 > tp1) || (side === 'SHORT' && report.tp2 < tp1))
          ? report.tp2
          : side === 'LONG'
            ? entryPrice + riskUnit * 3.0
            : entryPrice - riskUnit * 3.0;
      const tp3 = side === 'LONG' ? entryPrice + riskUnit * 4.2 : entryPrice - riskUnit * 4.2;

      const slotsLeft = Math.max(1, MAX_CONCURRENT_POSITIONS - activePositions.length);
      const frac = slotsLeft >= 3 ? 0.34 : slotsLeft === 2 ? 0.48 : 0.8;
      const marginUsdt = Math.min(
        baseCash,
        Math.max(MIN_TRADE_MARGIN_USDT, Math.floor(baseCash * frac * 100) / 100)
      );

      const isWaitingLimit =
        livePx > 0 &&
        ((side === 'LONG' && entryPrice < livePx * 0.9985) ||
          (side === 'SHORT' && entryPrice > livePx * 1.0015));
      const initialStatus: 'PENDING' | 'OPEN' = isWaitingLimit ? 'PENDING' : 'OPEN';
      const executionRole: 'MAKER' | 'TAKER' = isWaitingLimit ? 'MAKER' : 'TAKER';

      const feeRes = await fetchBybitFeeRate('linear', report.symbol).catch(() => null);
      const defaultRates = getBybitDefaultFeeRates('linear');
      const makerFeeRate =
        feeRes?.ok && feeRes.feeRate ? feeRes.feeRate.makerFeeRate : defaultRates.makerFeeRate;
      const takerFeeRate =
        feeRes?.ok && feeRes.feeRate ? feeRes.feeRate.takerFeeRate : defaultRates.takerFeeRate;

      const notional = marginUsdt * leverage;
      const quantity = entryPrice > 0 ? notional / entryPrice : 0;
      const openFeeUsdt = calcOpenFeeUsdt(
        entryPrice,
        quantity,
        executionRole,
        makerFeeRate,
        takerFeeRate
      );

      const strategyShortTag: Record<QuantAnalystReport['recommendedBot'], string> = {
        AI_GRID_BOT: 'AI Grid Bot',
        AI_DCA_MARTINGALE: 'AI DCA Bot',
        NEWS_SNIPER_SCALP: 'News Sniper',
        TREND_BREAKOUT: 'Trend Breakout',
        WAIT_AND_SEE: 'Wait & See',
      };

      const pos: CapitalBotPosition = {
        id: `cbot-qa-${now}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: report.symbol,
        category: 'linear',
        interval: BOT_INTERVAL,
        side,
        leverage,
        marginUsdt,
        quantity,
        entryPrice,
        stopLoss: safeStopLoss,
        initialStopLoss: safeStopLoss,
        takeProfit1: tp1,
        takeProfit2: tp2,
        takeProfit3: tp3,
        liqPrice,
        executionRole,
        makerFeeRate,
        takerFeeRate,
        openFeeUsdt,
        status: initialStatus,
        confidence: Math.min(94, Math.max(70, Math.round(62 + report.riskRewardRatio * 9))),
        setupName: report.recommendedBotLabel,
        strategyTag: strategyShortTag[report.recommendedBot],
        botReason: `${report.botRationale} (${report.sentiment} · R:R ${report.riskRewardLabel})`,
        leverageReason: report.leverageNote || `Saran Analis AI ${report.suggestedLeverageMin}x–${report.suggestedLeverageMax}x (terkunci aman di dalam likuidasi).`,
        createdAt: now,
        filledAt: initialStatus === 'OPEN' ? now : undefined,
      };

      setBotState((cur) => {
        const curCash =
          cur.cashBalanceUsdt < MIN_TRADE_MARGIN_USDT && activePositions.length === 0
            ? baseCash
            : cur.cashBalanceUsdt;
        return {
          ...cur,
          running: true,
          initialCapitalUsdt: nextInitialCapital,
          cashBalanceUsdt: Math.max(0, Number((curCash - marginUsdt).toFixed(4))),
          startedAt: cur.startedAt ?? now,
          activeStrategyPlan: strategyPlan,
          positions: [pos, ...cur.positions].slice(0, 60),
          logs: [
            makeLog(
              'ENTRY',
              `[Analis AI · ${strategyShortTag[report.recommendedBot]}] ${initialStatus === 'OPEN' ? 'Buka' : 'Antre Limit'} ${pos.symbol} ${pos.side} ${pos.leverage}x · Modal $${pos.marginUsdt.toFixed(2)} di ${formatPrice(pos.entryPrice)} (SL ${formatPrice(pos.stopLoss)} · TP2 ${formatPrice(pos.takeProfit2)} · R:R ${report.riskRewardLabel}).`
            ),
            ...cur.logs,
          ].slice(0, 60),
        };
      });

      if (soundEnabled) {
        playAlertChime('TARGET');
      }
      return {
        ok: true,
        mode: 'EXECUTED',
        message: `${pos.symbol} ${pos.side} ${pos.leverage}x (${strategyShortTag[report.recommendedBot]}) diterapkan ke Bot Modal dengan margin $${pos.marginUsdt.toFixed(2)}.`,
      };
    },
    [soundEnabled]
  );

  // Cancel any unfilled PENDING limit order on a symbol flagged WAIT & SEE by Analis Kuantitatif
  const cancelPendingForWaitSymbol = useCallback((targetSym: string, reason: string) => {
    const cleanSym = targetSym.toUpperCase();
    setBotState((cur) => {
      const pendingMatches = cur.positions.filter(
        (p) => p.symbol.toUpperCase() === cleanSym && p.status === 'PENDING'
      );
      if (pendingMatches.length === 0) return cur;
      const refund = pendingMatches.reduce((sum, p) => sum + p.marginUsdt, 0);
      return {
        ...cur,
        cashBalanceUsdt: Number((cur.cashBalanceUsdt + refund).toFixed(4)),
        positions: cur.positions.filter(
          (p) => !(p.symbol.toUpperCase() === cleanSym && p.status === 'PENDING')
        ),
        logs: [
          makeLog(
            'PROTECT',
            `Order limit ${cleanSym} dibatalkan otomatis agar selaras dengan Analis (Wait & See). Margin $${refund.toFixed(2)} dikembalikan. ${reason}`
          ),
          ...cur.logs,
        ].slice(0, 60),
      };
    });
  }, []);

  // Hydrate entire Bot Modal state from Cloud D1 sync
  const hydrateBotState = useCallback(
    (cloudBot: Partial<CapitalBotState> | null | undefined) => {
      if (!cloudBot || typeof cloudBot !== 'object') return;
      const rawInitCap = Number(cloudBot.initialCapitalUsdt);
      const rawCashBal = Number(cloudBot.cashBalanceUsdt);
      const initCap = Number.isFinite(rawInitCap) && rawInitCap >= 1 ? rawInitCap : 50;
      const cashBal = Number.isFinite(rawCashBal) && rawCashBal >= 0 ? rawCashBal : initCap;
      const nextState: CapitalBotState = {
        running: Boolean(cloudBot.running),
        initialCapitalUsdt: initCap,
        cashBalanceUsdt: cashBal,
        startedAt: Number.isFinite(Number(cloudBot.startedAt)) ? Number(cloudBot.startedAt) : null,
        lastScanAt: Number.isFinite(Number(cloudBot.lastScanAt)) ? Number(cloudBot.lastScanAt) : null,
        totalScans: Number.isFinite(Number(cloudBot.totalScans))
          ? Math.max(0, Math.floor(Number(cloudBot.totalScans)))
          : 0,
        positions: Array.isArray(cloudBot.positions) ? cloudBot.positions.slice(0, 120) : [],
        logs: Array.isArray(cloudBot.logs) ? cloudBot.logs.slice(0, 60) : [],
        activeStrategyPlan: cloudBot.activeStrategyPlan ?? null,
      };
      stateRef.current = nextState;
      try {
        localStorage.setItem(CAPITAL_BOT_STORAGE_KEY, JSON.stringify(nextState));
      } catch {
        // ignore storage quota errors
      }
      setBotState(nextState);
    },
    []
  );

  return {
    botState,
    metrics,
    scanning,
    startBotWithCapital,
    stopBot,
    runManualScan: () => void runAutonomousFuturesScan({ forceImmediate: true }),
    closePositionManually,
    resetBotWallet,
    applyQuantAnalystReport,
    clearActiveStrategyPlan,
    cancelPendingForWaitSymbol,
    hydrateBotState,
  };
}
