import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  BellRing,
  BookOpen,
  Bot,
  BrainCircuit,
  Compass,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { AIPositionTrackerPanel } from './components/AIPositionTrackerPanel';
import { AIStrategyPanel } from './components/AIStrategyPanel';
import { ArbitragePanel } from './components/ArbitragePanel';
import { BacktestPanel } from './components/BacktestPanel';
import { CandlestickChart } from './components/CandlestickChart';
import { CapitalBotPanel } from './components/CapitalBotPanel';
import { MarketPairBar } from './components/MarketPairBar';
import { MarketScreenerPanel } from './components/MarketScreenerPanel';
import { OrderbookAndTrades } from './components/OrderbookAndTrades';
import { PaperPositionsPanel } from './components/PaperPositionsPanel';
import { PriceAlertsPanel } from './components/PriceAlertsPanel';
import { QuantAnalystPanel } from './components/QuantAnalystPanel';
import { RiskManagementPanel } from './components/RiskManagementPanel';
import { ThemeSwitcher, type UiThemeStyle } from './components/ThemeSwitcher';
import {
  GoogleD1AuthMenu,
  type AuthUserProfile,
  type CloudSyncState,
} from './components/GoogleD1AuthMenu';
import { useBybitMarket } from './hooks/useBybitMarket';
import { useCapitalBot } from './hooks/useCapitalBot';
import type {
  AIStrategyRecommendation,
  AITakeProfitTarget,
  AITradePosition,
  BybitCategory,
  BybitFeeSchedule,
  BybitInterval,
  Candle,
  PaperPosition,
  PriceAlert,
  QuantAnalystReport,
  TickerInfo,
} from './types/trading';
import {
  calcCloseFeeUsdt,
  calcOpenFeeUsdt,
  getBybitDefaultFeeRates,
  resolvePositionFeeRates,
} from './utils/bybitFees';
import { computeIndicatorSnapshot, formatPrice } from './utils/indicators';
import {
  fetchBybitFeeRate,
  fetchBybitKline,
  fetchBybitMtfSummaries,
  fetchBybitOrderbook,
  isBackendProxyAvailable,
} from './utils/bybitPublicApi';
import { analyzeOrderbookDepth } from './utils/orderbookAnalysis';
import {
  buildLocalStrategyFallback,
  isHighConvictionSetup,
  selectCandidateCoinsForAiScan,
} from './utils/quantFallback';
import { playAlertChime } from './utils/soundAlert';

const PAPER_POSITIONS_KEY = 'bybit_pulse_paper_positions_v1';
const AI_POSITIONS_KEY = 'bybit_pulse_ai_positions_v1';
const AI_STAKE_KEY = 'bybit_pulse_ai_stake_v1';
const AI_LEV_MODE_KEY = 'bybit_pulse_ai_lev_mode_v1';
const AI_MANUAL_LEV_KEY = 'bybit_pulse_ai_manual_lev_v1';
const AI_TP_TARGET_KEY = 'bybit_pulse_ai_tp_target_v1';
const AUTO_AI_ENTRY_KEY = 'bybit_pulse_auto_ai_entry_v1';
const ACTIVE_PAIR_KEY = 'bybit_pulse_active_pair_v1';
const TARGET_AUTO_AI_POSITIONS = 3;
const WATCHLIST_KEY = 'bybit_pulse_watchlist_v1';
const ALERTS_KEY = 'bybit_pulse_alerts_v1';
const SOUND_KEY = 'bybit_pulse_sound_v1';
const TIMEZONE_KEY = 'bybit_pulse_timezone_v1';
const UI_THEME_KEY = 'bybit_pulse_ui_theme_v1';
const STATE_UPDATED_AT_KEY = 'bybit_pulse_state_updated_at_v1';
const LAST_AUTH_SUB_KEY = 'tradebot_last_auth_sub_v1';

function readInitialPair(): { symbol: string; category: BybitCategory; interval: BybitInterval } {
  try {
    const raw = localStorage.getItem(ACTIVE_PAIR_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const validCat =
        parsed?.category === 'linear' ||
        parsed?.category === 'spot' ||
        parsed?.category === 'inverse' ||
        parsed?.category === 'option'
          ? parsed.category
          : 'linear';
      const validSym =
        typeof parsed?.symbol === 'string' && parsed.symbol.trim().length > 0
          ? parsed.symbol.trim().toUpperCase()
          : 'BTCUSDT';
      const validIv: BybitInterval =
        parsed?.interval === '1' ||
        parsed?.interval === '5' ||
        parsed?.interval === '15' ||
        parsed?.interval === '60' ||
        parsed?.interval === '240' ||
        parsed?.interval === 'D'
          ? parsed.interval
          : '15';
      return { symbol: validSym, category: validCat, interval: validIv };
    }
  } catch {
    // ignore
  }
  return { symbol: 'BTCUSDT', category: 'linear', interval: '15' };
}

export default function App() {
  const initialPair = useMemo(() => readInitialPair(), []);

  const [uiTheme, setUiTheme] = useState<UiThemeStyle>(() => {
    try {
      const saved = localStorage.getItem(UI_THEME_KEY);
      if (saved === 'dark-neon' || saved === 'neumorphism' || saved === 'glassmorphism') {
        return saved;
      }
      return 'dark-neon';
    } catch {
      return 'dark-neon';
    }
  });
  const [symbol, setSymbol] = useState<string>(initialPair.symbol);
  const [category, setCategory] = useState<BybitCategory>(initialPair.category);
  const [interval, setInterval] = useState<BybitInterval>(initialPair.interval);
  const [autoAnalyze, setAutoAnalyze] = useState<boolean>(true);
  const [strategy, setStrategy] = useState<AIStrategyRecommendation | null>(() => {
    try {
      const raw = localStorage.getItem(AI_POSITIONS_KEY);
      if (!raw) return null;
      const list = JSON.parse(raw) as AITradePosition[];
      const match = list.find(
        (p) =>
          p.symbol === initialPair.symbol &&
          p.category === initialPair.category &&
          (p.status === 'OPEN' || p.status === 'PENDING')
      );
      return match ? match.strategySnapshot : null;
    } catch {
      return null;
    }
  });
  const [analyzing, setAnalyzing] = useState<boolean>(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [syncedStrategySignal, setSyncedStrategySignal] = useState<number>(0);
  const [selectedOrderbookPrice, setSelectedOrderbookPrice] = useState<{
    price: number;
    seq: number;
  } | null>(null);
  const [mobileTab, setMobileTab] = useState<
    'chart' | 'quant_analyst' | 'bot_modal' | 'ai_risk' | 'arbitrase' | 'market' | 'journal'
  >('chart');
  const [activeDesktopNav, setActiveDesktopNav] = useState<
    | 'grafik'
    | 'analis-ai'
    | 'bot-modal'
    | 'arbitrase'
    | 'screener-pasar'
    | 'manajemen-risiko'
    | 'backtest-jurnal'
  >('grafik');
  const [quantAnalystSymbolOverride, setQuantAnalystSymbolOverride] = useState<string | null>(null);

  const [watchlistKeys, setWatchlistKeys] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      return raw ? JSON.parse(raw) : ['linear:BTCUSDT', 'linear:ETHUSDT', 'linear:SOLUSDT'];
    } catch {
      return ['linear:BTCUSDT', 'linear:ETHUSDT', 'linear:SOLUSDT'];
    }
  });

  const [alerts, setAlerts] = useState<PriceAlert[]>(() => {
    try {
      const raw = localStorage.getItem(ALERTS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(SOUND_KEY);
      return raw ? JSON.parse(raw) : true;
    } catch {
      return true;
    }
  });

  const [recentAlertBanner, setRecentAlertBanner] = useState<string | null>(null);

  const [timezone, setTimezone] = useState<string>(() => {
    try {
      return localStorage.getItem(TIMEZONE_KEY) || 'AUTO';
    } catch {
      return 'AUTO';
    }
  });

  const [paperPositions, setPaperPositions] = useState<PaperPosition[]>(() => {
    try {
      const raw = localStorage.getItem(PAPER_POSITIONS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [aiPositions, setAiPositions] = useState<AITradePosition[]>(() => {
    try {
      const raw = localStorage.getItem(AI_POSITIONS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [aiStakeUsdt, setAiStakeUsdt] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(AI_STAKE_KEY);
      const parsed = raw ? Number(raw) : 10;
      return Number.isFinite(parsed) && parsed >= 1 ? parsed : 10;
    } catch {
      return 10;
    }
  });

  const [aiLeverageMode, setAiLeverageMode] = useState<'MANUAL' | 'AUTO'>(() => {
    try {
      const raw = localStorage.getItem(AI_LEV_MODE_KEY);
      if (raw === 'AUTO' || raw === 'MANUAL') return raw;
      return 'MANUAL';
    } catch {
      return 'MANUAL';
    }
  });

  const [aiManualLeverage, setAiManualLeverage] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(AI_MANUAL_LEV_KEY);
      const parsed = raw ? Math.round(Number(raw)) : 10;
      return Number.isFinite(parsed) && parsed >= 1 ? Math.min(125, parsed) : 10;
    } catch {
      return 10;
    }
  });

  const [aiTpTarget, setAiTpTarget] = useState<AITakeProfitTarget>(() => {
    try {
      const raw = localStorage.getItem(AI_TP_TARGET_KEY);
      if (raw === 'TP1' || raw === 'TP2' || raw === 'TP3') return raw;
      return 'TP1';
    } catch {
      return 'TP1';
    }
  });

  const [autoAiEntry, setAutoAiEntry] = useState<boolean>(() => {
    try {
      const raw = localStorage.getItem(AUTO_AI_ENTRY_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  });
  const [quantWaitGuard, setQuantWaitGuard] = useState<
    Record<string, { reason: string; updatedAt: number }>
  >(() => {
    const now = Date.now();
    const fresh: Record<string, { reason: string; updatedAt: number }> = {};
    try {
      const raw = localStorage.getItem('tradebot_quant_wait_guard_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, { reason: string; updatedAt: number }>;
        for (const [k, v] of Object.entries(parsed || {})) {
          if (v && typeof v.updatedAt === 'number' && now - v.updatedAt < 60 * 60 * 1000) {
            fresh[k.toUpperCase()] = v;
          }
        }
      }
      // Also inherit recent Wait & See reports from Analis history so existing reports stay aligned
      const histRaw = localStorage.getItem('tradebot_quant_analyst_history_v1');
      if (histRaw) {
        const hist = JSON.parse(histRaw) as QuantAnalystReport[];
        if (Array.isArray(hist)) {
          const seenSyms = new Set<string>();
          for (const rep of hist) {
            if (!rep?.symbol || typeof rep.createdAt !== 'number') continue;
            const sym = rep.symbol.toUpperCase();
            if (seenSyms.has(sym)) continue;
            seenSyms.add(sym);
            if (now - rep.createdAt >= 60 * 60 * 1000) continue;
            const isWait =
              !rep.isExecutable ||
              rep.recommendedBot === 'WAIT_AND_SEE' ||
              rep.bias === 'WAIT' ||
              rep.marketCondition === 'EXTREME_VOLATILITY';
            if (isWait && !fresh[sym]) {
              fresh[sym] = {
                reason: rep.botRationale || 'Analis Kuantitatif merekomendasikan Wait & See.',
                updatedAt: rep.createdAt,
              };
            }
          }
        }
      }
    } catch {
      // ignore storage errors
    }
    return fresh;
  });
  const quantWaitGuardRef = useRef(quantWaitGuard);
  quantWaitGuardRef.current = quantWaitGuard;
  const autoAiEntryRef = useRef(autoAiEntry);
  autoAiEntryRef.current = autoAiEntry;

  const [quantAnalystHistory, setQuantAnalystHistory] = useState<QuantAnalystReport[]>(() => {
    try {
      const raw = localStorage.getItem('tradebot_quant_analyst_history_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as QuantAnalystReport[]).slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        'tradebot_quant_analyst_history_v1',
        JSON.stringify(quantAnalystHistory.slice(0, 8))
      );
    } catch {
      // ignore storage errors
    }
  }, [quantAnalystHistory]);

  useEffect(() => {
    try {
      localStorage.setItem('tradebot_quant_wait_guard_v1', JSON.stringify(quantWaitGuard));
    } catch {
      // ignore storage errors
    }
  }, [quantWaitGuard]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_PAIR_KEY, JSON.stringify({ symbol, category, interval }));
    } catch {
      // ignore
    }
  }, [symbol, category, interval]);

  useEffect(() => {
    try {
      localStorage.setItem(PAPER_POSITIONS_KEY, JSON.stringify(paperPositions));
    } catch {
      // ignore storage quota errors
    }
  }, [paperPositions]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_POSITIONS_KEY, JSON.stringify(aiPositions));
    } catch {
      // ignore storage quota errors
    }
  }, [aiPositions]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_STAKE_KEY, String(aiStakeUsdt));
    } catch {
      // ignore
    }
  }, [aiStakeUsdt]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_LEV_MODE_KEY, aiLeverageMode);
    } catch {
      // ignore
    }
  }, [aiLeverageMode]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_MANUAL_LEV_KEY, String(aiManualLeverage));
    } catch {
      // ignore
    }
  }, [aiManualLeverage]);

  useEffect(() => {
    try {
      localStorage.setItem(AI_TP_TARGET_KEY, aiTpTarget);
    } catch {
      // ignore
    }
  }, [aiTpTarget]);

  useEffect(() => {
    try {
      localStorage.setItem(AUTO_AI_ENTRY_KEY, String(autoAiEntry));
    } catch {
      // ignore
    }
  }, [autoAiEntry]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_KEY, JSON.stringify(watchlistKeys));
    } catch {
      // ignore
    }
  }, [watchlistKeys]);

  useEffect(() => {
    try {
      localStorage.setItem(ALERTS_KEY, JSON.stringify(alerts));
    } catch {
      // ignore
    }
  }, [alerts]);

  useEffect(() => {
    try {
      localStorage.setItem(SOUND_KEY, JSON.stringify(soundEnabled));
    } catch {
      // ignore
    }
  }, [soundEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(TIMEZONE_KEY, timezone);
    } catch {
      // ignore
    }
  }, [timezone]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', uiTheme);
    document.documentElement.classList.toggle('dark', uiTheme === 'dark-neon');
    try {
      localStorage.setItem(UI_THEME_KEY, uiTheme);
    } catch {
      // ignore
    }
  }, [uiTheme]);

  // Google OAuth & Cloudflare D1 SQL Cloud Sync
  const [authUser, setAuthUser] = useState<AuthUserProfile | null>(null);
  const [oauthConfigured, setOauthConfigured] = useState<boolean>(false);
  const [d1Configured, setD1Configured] = useState<boolean>(false);
  const [syncState, setSyncState] = useState<CloudSyncState>('idle');
  const [syncBackend, setSyncBackend] = useState<'cloudflare_d1' | 'session_memory' | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const isHydratingCloudRef = useRef<boolean>(false);
  const hasInitialCloudSyncRef = useRef<boolean>(false);
  const lastSyncedDigestRef = useRef<string>('');
  const lastCloudUpdatedAtRef = useRef<number>(0);
  const pushInFlightRef = useRef<boolean>(false);
  const pendingLocalPushRef = useRef<boolean>(false);
  const hydrateCapitalBotRef = useRef<((state: any) => void) | null>(null);

  const buildSyncDigest = useCallback((snapshot: any) => {
    const bot = snapshot?.capitalBotState;
    const stableBot =
      bot && typeof bot === 'object'
        ? {
            running: Boolean(bot.running),
            initialCapitalUsdt: bot.initialCapitalUsdt,
            cashBalanceUsdt: bot.cashBalanceUsdt,
            startedAt: bot.startedAt ?? null,
            positions: Array.isArray(bot.positions) ? bot.positions : [],
            logs: Array.isArray(bot.logs) ? bot.logs : [],
            activeStrategyPlan: bot.activeStrategyPlan ?? null,
          }
        : null;
    return JSON.stringify({
      activePair: snapshot?.activePair,
      watchlistKeys: snapshot?.watchlistKeys,
      alerts: snapshot?.alerts,
      paperPositions: snapshot?.paperPositions,
      aiPositions: snapshot?.aiPositions,
      capitalBotState: stableBot,
      quantAnalystHistory: Array.isArray(snapshot?.quantAnalystHistory)
        ? snapshot.quantAnalystHistory
        : [],
      quantWaitGuard: snapshot?.quantWaitGuard ?? {},
      preferences: snapshot?.preferences,
    });
  }, []);

  const syncableStateRef = useRef<any>({
    activePair: { symbol, category, interval },
    watchlistKeys,
    alerts,
    paperPositions,
    aiPositions,
    capitalBotState: null,
    quantAnalystHistory,
    quantWaitGuard,
    preferences: {
      uiTheme,
      timezone,
      soundEnabled,
      aiStakeUsdt,
      aiLeverageMode,
      aiManualLeverage,
      aiTpTarget,
      autoAiEntry,
    },
  });

  const applyCloudTradingState = useCallback(
    (cloud: any, opts?: { preserveLocalBot?: boolean; skipActivePair?: boolean }) => {
      if (!cloud || typeof cloud !== 'object') return;
      isHydratingCloudRef.current = true;

      try {
        if (
          !opts?.skipActivePair &&
          cloud.activePair &&
          typeof cloud.activePair.symbol === 'string'
        ) {
          const nextSym = cloud.activePair.symbol.trim().toUpperCase();
          const nextCat =
            cloud.activePair.category === 'spot' ||
            cloud.activePair.category === 'inverse' ||
            cloud.activePair.category === 'option'
              ? cloud.activePair.category
              : 'linear';
          const nextIv: BybitInterval =
            cloud.activePair.interval === '1' ||
            cloud.activePair.interval === '5' ||
            cloud.activePair.interval === '15' ||
            cloud.activePair.interval === '60' ||
            cloud.activePair.interval === '240' ||
            cloud.activePair.interval === 'D'
              ? cloud.activePair.interval
              : '15';
          if (nextSym.length >= 3) {
            setSymbol(nextSym);
            setCategory(nextCat);
            setInterval(nextIv);
          }
        }
        if (Array.isArray(cloud.watchlistKeys)) {
          setWatchlistKeys(cloud.watchlistKeys);
        }
        if (Array.isArray(cloud.alerts)) {
          setAlerts(cloud.alerts as PriceAlert[]);
        }
        if (Array.isArray(cloud.paperPositions)) {
          setPaperPositions(cloud.paperPositions as PaperPosition[]);
        }
        if (Array.isArray(cloud.aiPositions)) {
          setAiPositions(cloud.aiPositions as AITradePosition[]);
        }
        if (
          !opts?.preserveLocalBot &&
          cloud.capitalBotState &&
          typeof cloud.capitalBotState === 'object'
        ) {
          hydrateCapitalBotRef.current?.(cloud.capitalBotState);
        }
        if (Array.isArray(cloud.quantAnalystHistory)) {
          setQuantAnalystHistory((cloud.quantAnalystHistory as QuantAnalystReport[]).slice(0, 8));
        }
        if (cloud.quantWaitGuard && typeof cloud.quantWaitGuard === 'object') {
          const now = Date.now();
          const cleanGuard: Record<string, { reason: string; updatedAt: number }> = {};
          for (const [k, v] of Object.entries(cloud.quantWaitGuard as Record<string, any>)) {
            if (v && typeof v.updatedAt === 'number' && now - v.updatedAt < 60 * 60 * 1000) {
              cleanGuard[k.toUpperCase()] = {
                reason: String(v.reason || 'Wait & See'),
                updatedAt: v.updatedAt,
              };
            }
          }
          setQuantWaitGuard(cleanGuard);
        }
        if (cloud.preferences && typeof cloud.preferences === 'object') {
          const p = cloud.preferences;
          if (
            p.uiTheme === 'dark-neon' ||
            p.uiTheme === 'neumorphism' ||
            p.uiTheme === 'glassmorphism'
          ) {
            setUiTheme(p.uiTheme);
          }
          if (typeof p.timezone === 'string' && p.timezone.length > 0) {
            setTimezone(p.timezone);
          }
          if (typeof p.soundEnabled === 'boolean') {
            setSoundEnabled(p.soundEnabled);
          }
          if (Number.isFinite(Number(p.aiStakeUsdt)) && Number(p.aiStakeUsdt) >= 1) {
            setAiStakeUsdt(Number(p.aiStakeUsdt));
          }
          if (p.aiLeverageMode === 'AUTO' || p.aiLeverageMode === 'MANUAL') {
            setAiLeverageMode(p.aiLeverageMode);
          }
          if (Number.isFinite(Number(p.aiManualLeverage)) && Number(p.aiManualLeverage) >= 1) {
            setAiManualLeverage(Math.min(125, Math.round(Number(p.aiManualLeverage))));
          }
          if (p.aiTpTarget === 'TP1' || p.aiTpTarget === 'TP2' || p.aiTpTarget === 'TP3') {
            setAiTpTarget(p.aiTpTarget);
          }
          if (typeof p.autoAiEntry === 'boolean') {
            setAutoAiEntry(p.autoAiEntry);
          }
        }

        lastSyncedDigestRef.current = buildSyncDigest({
          activePair: opts?.skipActivePair
            ? syncableStateRef.current.activePair
            : cloud.activePair,
          watchlistKeys: cloud.watchlistKeys,
          alerts: cloud.alerts,
          paperPositions: cloud.paperPositions,
          aiPositions: cloud.aiPositions,
          capitalBotState: cloud.capitalBotState ?? null,
          quantAnalystHistory: Array.isArray(cloud.quantAnalystHistory)
            ? cloud.quantAnalystHistory
            : [],
          quantWaitGuard: cloud.quantWaitGuard ?? {},
          preferences: cloud.preferences,
        });

        if (Number.isFinite(Number(cloud.updatedAt))) {
          const ts = Math.floor(Number(cloud.updatedAt));
          lastCloudUpdatedAtRef.current = Math.max(lastCloudUpdatedAtRef.current, ts);
          localStorage.setItem(STATE_UPDATED_AT_KEY, String(ts));
        }
      } catch {
        // ignore hydration error
      } finally {
        window.setTimeout(() => {
          isHydratingCloudRef.current = false;
        }, 300);
      }
    },
    [buildSyncDigest]
  );

  const pushStateToCloudD1 = useCallback(
    async (force = false) => {
      const snapshot = syncableStateRef.current;
      const digest = buildSyncDigest(snapshot);
      if (!force && digest === lastSyncedDigestRef.current) {
        pendingLocalPushRef.current = false;
        return;
      }

      pushInFlightRef.current = true;
      setSyncState('syncing');
      setSyncError(null);
      try {
        const res = await fetch('/api/sync/state', {
          method: 'PUT',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapshot, updatedAt: Date.now() }),
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          updatedAt?: number;
          backend?: 'cloudflare_d1' | 'session_memory';
          error?: string;
        } | null;

        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Gagal menyimpan ke Cloud Database.');
        }

        lastSyncedDigestRef.current = digest;
        const ts = data.updatedAt || Date.now();
        lastCloudUpdatedAtRef.current = Math.max(lastCloudUpdatedAtRef.current, ts);
        setLastSyncedAt(ts);
        setSyncBackend(data.backend || null);
        setSyncState('synced');
        try {
          localStorage.setItem(STATE_UPDATED_AT_KEY, String(ts));
          if (typeof BroadcastChannel !== 'undefined') {
            const bc = new BroadcastChannel('tradebot_cloud_sync_v1');
            bc.postMessage({ type: 'SYNC_PUSHED', updatedAt: ts });
            bc.close();
          }
        } catch {
          // ignore
        }
      } catch (err) {
        setSyncState('error');
        setSyncError(err instanceof Error ? err.message : 'Gagal sinkronisasi Cloud.');
      } finally {
        pushInFlightRef.current = false;
        pendingLocalPushRef.current = false;
      }
    },
    [buildSyncDigest]
  );

  const reconcileCloudStatePayload = useCallback(
    async (
      cloudState: any,
      backend: 'cloudflare_d1' | 'session_memory' | null,
      options?: { forceApply?: boolean; seedIfEmpty?: boolean; notifyOnRestore?: boolean }
    ) => {
      setSyncBackend(backend);

      const hasMeaningfulBotData = (bot: any) =>
        Boolean(
          bot &&
            typeof bot === 'object' &&
            ((Array.isArray(bot.positions) && bot.positions.length > 0) ||
              (Array.isArray(bot.logs) && bot.logs.length > 0) ||
              Boolean(bot.running) ||
              Boolean(bot.activeStrategyPlan) ||
              (Number.isFinite(Number(bot.initialCapitalUsdt)) &&
                Math.abs(Number(bot.initialCapitalUsdt) - 50) > 0.01) ||
              (Number.isFinite(Number(bot.cashBalanceUsdt)) &&
                Math.abs(Number(bot.cashBalanceUsdt) - 50) > 0.01))
        );

      if (cloudState) {
        const localUpdatedAt = Number(localStorage.getItem(STATE_UPDATED_AT_KEY) || '0');
        const cloudUpdatedAt = Number(cloudState.updatedAt || '0');
        const localBot = syncableStateRef.current.capitalBotState;
        const cloudBot = cloudState.capitalBotState;
        const localHasBot = hasMeaningfulBotData(localBot);
        const cloudHasBot = hasMeaningfulBotData(cloudBot);
        const localHasQuant =
          Array.isArray(syncableStateRef.current.quantAnalystHistory) &&
          syncableStateRef.current.quantAnalystHistory.length > 0;
        const cloudHasQuant =
          Array.isArray(cloudState.quantAnalystHistory) &&
          cloudState.quantAnalystHistory.length > 0;

        const hasLocalRecords =
          syncableStateRef.current.aiPositions.length > 0 ||
          syncableStateRef.current.paperPositions.length > 0 ||
          syncableStateRef.current.alerts.length > 0 ||
          localHasBot ||
          localHasQuant;

        if (options?.forceApply || !hasLocalRecords || cloudUpdatedAt >= localUpdatedAt) {
          const preserveLocalBot = !cloudHasBot && localHasBot;
          applyCloudTradingState(cloudState, { preserveLocalBot });
          const needsBackfillToCloud = preserveLocalBot || (!cloudHasQuant && localHasQuant);
          if (needsBackfillToCloud) {
            await pushStateToCloudD1(true);
          } else {
            setLastSyncedAt(cloudUpdatedAt || Date.now());
            setSyncState('synced');
          }

          if (options?.notifyOnRestore) {
            const botCount = Array.isArray(cloudBot?.positions) ? cloudBot.positions.length : 0;
            const aiCount = Array.isArray(cloudState.aiPositions) ? cloudState.aiPositions.length : 0;
            const quantCount = Array.isArray(cloudState.quantAnalystHistory)
              ? cloudState.quantAnalystHistory.length
              : 0;
            setRecentAlertBanner(
              `Data Cloud otomatis dipulihkan (Bot Modal: ${botCount} · Posisi AI: ${aiCount} · Analis: ${quantCount}).`
            );
          }
        } else {
          // Local is newer, but NEVER wipe Cloud's Bot Modal if local Bot Modal is still empty default
          if (cloudHasBot && !localHasBot) {
            hydrateCapitalBotRef.current?.(cloudBot);
            syncableStateRef.current = {
              ...syncableStateRef.current,
              capitalBotState: cloudBot,
            };
          }
          if (cloudHasQuant && !localHasQuant) {
            const cloudHist = (cloudState.quantAnalystHistory as QuantAnalystReport[]).slice(0, 8);
            setQuantAnalystHistory(cloudHist);
            syncableStateRef.current = {
              ...syncableStateRef.current,
              quantAnalystHistory: cloudHist,
            };
          }
          await pushStateToCloudD1(true);
          setLastSyncedAt(Date.now());
          setSyncState('synced');
        }
      } else if (options?.seedIfEmpty) {
        await pushStateToCloudD1(true);
      } else {
        setSyncState('synced');
      }
      hasInitialCloudSyncRef.current = true;
    },
    [applyCloudTradingState, pushStateToCloudD1]
  );

  const pullStateFromCloudD1 = useCallback(
    async (options?: { forceApply?: boolean; seedIfEmpty?: boolean; notifyOnRestore?: boolean }) => {
      setSyncState('syncing');
      setSyncError(null);
      try {
        const res = await fetch('/api/sync/state', {
          credentials: 'include',
          cache: 'no-store',
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          state?: any;
          backend?: 'cloudflare_d1' | 'session_memory';
          error?: string;
        } | null;

        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || 'Gagal memuat data dari Cloud Database.');
        }

        await reconcileCloudStatePayload(data.state ?? null, data.backend || null, options);
      } catch (err) {
        hasInitialCloudSyncRef.current = true;
        setSyncState('error');
        setSyncError(err instanceof Error ? err.message : 'Gagal menarik data Cloud.');
      }
    },
    [reconcileCloudStatePayload]
  );

  const pollRealtimeCloudUpdate = useCallback(async () => {
    if (
      !hasInitialCloudSyncRef.current ||
      isHydratingCloudRef.current ||
      pushInFlightRef.current ||
      pendingLocalPushRef.current
    ) {
      return;
    }

    try {
      const since = lastCloudUpdatedAtRef.current;
      const url = since > 0 ? `/api/sync/state?since=${since}` : '/api/sync/state';
      const res = await fetch(url, {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        changed?: boolean;
        updatedAt?: number;
        state?: any;
        backend?: 'cloudflare_d1' | 'session_memory';
      } | null;

      if (!data?.ok) return;
      if (data.backend) setSyncBackend(data.backend);
      if (!data.changed || !data.state) return;

      // Re-check race guard right before applying in case user edited locally while fetch was in flight
      if (isHydratingCloudRef.current || pushInFlightRef.current || pendingLocalPushRef.current) {
        return;
      }

      const remoteTs = Number(data.state.updatedAt || data.updatedAt || 0);
      if (remoteTs > 0 && remoteTs <= lastCloudUpdatedAtRef.current) {
        return;
      }

      const hasMeaningfulBot = (bot: any) =>
        Boolean(
          bot &&
            typeof bot === 'object' &&
            ((Array.isArray(bot.positions) && bot.positions.length > 0) ||
              (Array.isArray(bot.logs) && bot.logs.length > 0) ||
              Boolean(bot.running) ||
              Boolean(bot.activeStrategyPlan) ||
              (Number.isFinite(Number(bot.initialCapitalUsdt)) &&
                Math.abs(Number(bot.initialCapitalUsdt) - 50) > 0.01) ||
              (Number.isFinite(Number(bot.cashBalanceUsdt)) &&
                Math.abs(Number(bot.cashBalanceUsdt) - 50) > 0.01))
        );

      const localHasBot = hasMeaningfulBot(syncableStateRef.current.capitalBotState);
      const cloudHasBot = hasMeaningfulBot(data.state.capitalBotState);
      const preserveLocalBot = !cloudHasBot && localHasBot;

      applyCloudTradingState(data.state, {
        preserveLocalBot,
        skipActivePair: true,
      });

      if (preserveLocalBot) {
        void pushStateToCloudD1(true);
      } else {
        setLastSyncedAt(remoteTs || Date.now());
        setSyncState('synced');
      }
    } catch {
      // silent retry on next real-time tick
    }
  }, [applyCloudTradingState, pushStateToCloudD1]);

  const refreshAuthStatus = useCallback(
    async (opts?: { justLoggedIn?: boolean }) => {
      try {
        if (opts?.justLoggedIn) {
          setSyncState('syncing');
          setSyncError(null);
        }
        const res = await fetch('/api/auth/status?includeState=1', {
          credentials: 'include',
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          connected?: boolean;
          user?: AuthUserProfile | null;
          oauthConfigured?: boolean;
          d1Configured?: boolean;
          state?: any;
          backend?: 'cloudflare_d1' | 'session_memory' | null;
          stateError?: string | null;
        };
        setOauthConfigured(Boolean(data.oauthConfigured));
        setD1Configured(Boolean(data.d1Configured));

        if (data.connected && data.user) {
          setAuthUser(data.user);
          let isFirstLoginOnDevice = Boolean(opts?.justLoggedIn);
          try {
            const prevSub = localStorage.getItem(LAST_AUTH_SUB_KEY);
            if (!prevSub || prevSub !== data.user.sub) {
              isFirstLoginOnDevice = true;
            }
            localStorage.setItem(LAST_AUTH_SUB_KEY, data.user.sub);
          } catch {
            // ignore storage errors
          }

          if (data.state !== undefined && !data.stateError) {
            await reconcileCloudStatePayload(data.state, data.backend ?? null, {
              forceApply: isFirstLoginOnDevice,
              seedIfEmpty: true,
              notifyOnRestore: isFirstLoginOnDevice,
            });
          } else {
            await pullStateFromCloudD1({
              forceApply: isFirstLoginOnDevice,
              seedIfEmpty: true,
              notifyOnRestore: isFirstLoginOnDevice,
            });
          }
        } else {
          setAuthUser(null);
          setSyncState('idle');
          setSyncBackend(null);
          setLastSyncedAt(null);
          setSyncError(null);
          hasInitialCloudSyncRef.current = false;
          lastSyncedDigestRef.current = '';
          lastCloudUpdatedAtRef.current = 0;
          pendingLocalPushRef.current = false;
          try {
            localStorage.removeItem(LAST_AUTH_SUB_KEY);
          } catch {
            // ignore
          }
        }
      } catch {
        // ignore offline or static-only startup
      }
    },
    [pullStateFromCloudD1, reconcileCloudStatePayload]
  );

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const lastAnalyzedPriceRef = useRef<number>(0);
  const lastAnalyzedAtRef = useRef<number>(0);
  const lastAnalyzedKeyRef = useRef<string>('');
  const analyzingRef = useRef<boolean>(false);
  const [scanningAllCoins, setScanningAllCoins] = useState<boolean>(false);
  const [scanSummaryNote, setScanSummaryNote] = useState<string | null>(null);
  const scanningAllCoinsRef = useRef<boolean>(false);
  const lastAutoScanAtRef = useRef<number>(0);
  const recentlyDismissedPairsRef = useRef<Record<string, number>>({});
  const alertsRef = useRef<PriceAlert[]>(alerts);
  const paperPositionsRef = useRef<PaperPosition[]>(paperPositions);
  const aiPositionsRef = useRef<AITradePosition[]>(aiPositions);
  const strategyRef = useRef<AIStrategyRecommendation | null>(strategy);
  const aiStakeUsdtRef = useRef<number>(aiStakeUsdt);
  const aiLeverageModeRef = useRef<'MANUAL' | 'AUTO'>(aiLeverageMode);
  const aiManualLeverageRef = useRef<number>(aiManualLeverage);
  const aiTpTargetRef = useRef<AITakeProfitTarget>(aiTpTarget);
  const forceReplaceAiRef = useRef<boolean>(false);
  const pendingForceNewPairRef = useRef<string | null>(null);

  alertsRef.current = alerts;
  paperPositionsRef.current = paperPositions;
  aiPositionsRef.current = aiPositions;
  strategyRef.current = strategy;
  aiStakeUsdtRef.current = aiStakeUsdt;
  aiLeverageModeRef.current = aiLeverageMode;
  aiManualLeverageRef.current = aiManualLeverage;
  aiTpTargetRef.current = aiTpTarget;

  const activeAiPositionForPair = useMemo(
    () =>
      aiPositions.find(
        (p) =>
          p.symbol === symbol &&
          p.category === category &&
          (p.status === 'OPEN' || p.status === 'PENDING')
      ) || null,
    [aiPositions, symbol, category]
  );

  const triggerAnalysisRef = useRef<
    (reason: AIStrategyRecommendation['triggerReason'], forceNewEntry?: boolean) => void
  >(() => {});

  const handleCandleConfirmed = useCallback(() => {
    if (autoAnalyze) {
      triggerAnalysisRef.current('AUTO_CANDLE_CLOSE');
    }
  }, [autoAnalyze]);

  const {
    tickers,
    optionTickers,
    activeTicker,
    currentPrice,
    candles,
    orderbook,
    trades,
    instrument,
    feeSchedule,
    mtfSummaries,
    indicators,
    takerFlow,
    wsStatus,
    loadingInitial,
    marketError,
    reloadMarket,
    syncVisibleTickers,
  } = useBybitMarket(symbol, category, interval, handleCandleConfirmed);

  const lockAiPositionFromStrategy = useCallback(
    (
      rec: AIStrategyRecommendation,
      forceReplace: boolean,
      marketPriceOverride?: number,
      feeOverride?: BybitFeeSchedule
    ): 'PENDING' | 'OPEN' | null => {
      if (rec.action !== 'LONG' && rec.action !== 'SHORT') return null;
      if (rec.entryPrice <= 0 || rec.stopLoss <= 0 || rec.takeProfit1 <= 0) return null;

      const recCat = rec.category || category;
      const upperSym = rec.symbol.toUpperCase();

      // Hard Wait & See Synchronization Guard: NEVER open a Bot AI position on a coin flagged WAIT & SEE by Analis
      const waitGuardEntry = quantWaitGuardRef.current[upperSym];
      if (waitGuardEntry && Date.now() - waitGuardEntry.updatedAt < 60 * 60 * 1000) {
        return null;
      }

      // Hard Extreme-Volatility Guard (>= 15% 24h move) — strictly aligned with Quant Analyst Wait & See
      const matchedLiveTicker =
        (activeTicker && activeTicker.symbol === upperSym ? activeTicker : null) ||
        tickers.find((t) => t.symbol === upperSym && t.category === recCat) ||
        tickers.find((t) => t.symbol === upperSym);
      if (
        matchedLiveTicker &&
        Number.isFinite(matchedLiveTicker.price24hPcnt) &&
        Math.abs(matchedLiveTicker.price24hPcnt) >= 15
      ) {
        return null;
      }

      const existingActive = aiPositionsRef.current.find(
        (p) =>
          p.symbol === rec.symbol &&
          p.category === recCat &&
          (p.status === 'OPEN' || p.status === 'PENDING')
      );

      if (existingActive && !forceReplace) {
        return null;
      }

      const maxLev = recCat === 'spot' ? 1 : instrument?.maxLeverage ?? 50;
      const chosenLev =
        aiLeverageModeRef.current === 'MANUAL'
          ? aiManualLeverageRef.current
          : Math.round(rec.recommendedLeverage || 10);
      const lev = recCat === 'spot' ? 1 : Math.min(maxLev, Math.max(1, chosenLev));
      const stake = aiStakeUsdtRef.current >= 1 ? aiStakeUsdtRef.current : 10;
      const refPrice =
        marketPriceOverride && marketPriceOverride > 0
          ? marketPriceOverride
          : rec.symbol === symbol && recCat === category && currentPrice > 0
            ? currentPrice
            : rec.entryPrice;

      // Respect the AI's researched structural / orderbook-wall entry price.
      // Only nudge gently if entry crossed unfavourably past current market price.
      let limitEntryPrice = rec.entryPrice;
      if (refPrice > 0) {
        if (rec.action === 'LONG' && limitEntryPrice > refPrice * 1.0005) {
          const fallbackTarget = rec.entryZoneLow > 0 && rec.entryZoneLow < refPrice
            ? rec.entryZoneLow
            : refPrice * 0.9975;
          const minAllowed = rec.stopLoss > 0 && rec.stopLoss < refPrice
            ? rec.stopLoss + (refPrice - rec.stopLoss) * 0.25
            : refPrice * 0.99;
          limitEntryPrice = Math.max(minAllowed, fallbackTarget);
        } else if (rec.action === 'SHORT' && limitEntryPrice < refPrice * 0.9995) {
          const fallbackTarget = rec.entryZoneHigh > 0 && rec.entryZoneHigh > refPrice
            ? rec.entryZoneHigh
            : refPrice * 1.0025;
          const maxAllowed = rec.stopLoss > 0 && rec.stopLoss > refPrice
            ? rec.stopLoss - (rec.stopLoss - refPrice) * 0.25
            : refPrice * 1.01;
          limitEntryPrice = Math.min(maxAllowed, fallbackTarget);
        }
      }

      const qty = (stake * lev) / limitEntryPrice;
      const liqPrice =
        recCat === 'spot' || lev <= 1
          ? 0
          : rec.action === 'LONG'
            ? limitEntryPrice * (1 - 1 / lev + 0.00555)
            : limitEntryPrice * (1 + 1 / lev - 0.00555);

      // Guarantee Stop Loss is ALWAYS strictly safer than Liquidation Price (min 20% safety buffer)
      let safeStopLoss = rec.stopLoss;
      if (liqPrice > 0) {
        if (rec.action === 'LONG') {
          const safeFloor = liqPrice + (limitEntryPrice - liqPrice) * 0.2;
          if (safeStopLoss <= safeFloor) {
            safeStopLoss = safeFloor;
          }
        } else {
          const safeCeil = liqPrice - (liqPrice - limitEntryPrice) * 0.2;
          if (safeStopLoss >= safeCeil) {
            safeStopLoss = safeCeil;
          }
        }
      }

      const syncedSnapshot: AIStrategyRecommendation = {
        ...rec,
        entryPrice: limitEntryPrice,
        stopLoss: safeStopLoss,
      };

      const isWaitingLimit =
        refPrice > 0 &&
        ((rec.action === 'LONG' && limitEntryPrice < refPrice * 0.999) ||
          (rec.action === 'SHORT' && limitEntryPrice > refPrice * 1.001));

      const now = Date.now();
      const initialStatus: 'PENDING' | 'OPEN' = isWaitingLimit ? 'PENDING' : 'OPEN';
      const executionRole: 'MAKER' | 'TAKER' = isWaitingLimit ? 'MAKER' : 'TAKER';
      const { makerFeeRate, takerFeeRate } = feeOverride
        ? { makerFeeRate: feeOverride.makerFeeRate, takerFeeRate: feeOverride.takerFeeRate }
        : feeSchedule.category === recCat
          ? { makerFeeRate: feeSchedule.makerFeeRate, takerFeeRate: feeSchedule.takerFeeRate }
          : getBybitDefaultFeeRates(recCat);
      const openFeeUsdt = calcOpenFeeUsdt(
        limitEntryPrice,
        qty,
        executionRole,
        makerFeeRate,
        takerFeeRate
      );

      const newPos: AITradePosition = {
        id: `ai-${now}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: rec.symbol,
        category: recCat,
        interval: rec.interval,
        side: rec.action,
        setupName: rec.setupName || 'AI Multi-Factor Setup',
        confidence: rec.confidence,
        executionRole,
        makerFeeRate,
        takerFeeRate,
        openFeeUsdt,
        entryPrice: limitEntryPrice,
        stopLoss: safeStopLoss,
        takeProfit1: rec.takeProfit1,
        takeProfit2: rec.takeProfit2 > 0 ? rec.takeProfit2 : rec.takeProfit1,
        takeProfit3:
          rec.takeProfit3 > 0
            ? rec.takeProfit3
            : rec.takeProfit2 > 0
              ? rec.takeProfit2
              : rec.takeProfit1,
        liqPrice,
        leverage: lev,
        marginUsdt: stake,
        quantity: qty,
        status: initialStatus,
        highestPnlUsdt: isWaitingLimit ? 0 : -openFeeUsdt,
        lowestPnlUsdt: isWaitingLimit ? 0 : -openFeeUsdt,
        createdAt: now,
        filledAt: isWaitingLimit ? undefined : now,
        strategySnapshot: syncedSnapshot,
      };

      if (rec.symbol === symbol && recCat === category) {
        setStrategy(syncedSnapshot);
      }

      setAiPositions((prev) => {
        const filtered = prev.flatMap((p) => {
          if (
            forceReplace &&
            p.symbol === rec.symbol &&
            p.category === recCat &&
            (p.status === 'OPEN' || p.status === 'PENDING')
          ) {
            if (p.status === 'PENDING') return [];
            const closePx = currentPrice > 0 ? currentPrice : p.entryPrice;
            const pRates = resolvePositionFeeRates(p);
            const pOpenFee =
              p.openFeeUsdt ??
              calcOpenFeeUsdt(
                p.entryPrice,
                p.quantity,
                p.executionRole || 'MAKER',
                pRates.makerFeeRate,
                pRates.takerFeeRate
              );
            const pCloseFee = calcCloseFeeUsdt(
              closePx,
              p.quantity,
              'TAKER',
              pRates.makerFeeRate,
              pRates.takerFeeRate
            );
            const totalFee = pOpenFee + pCloseFee;
            const grossPnl =
              (p.side === 'LONG' ? closePx - p.entryPrice : p.entryPrice - closePx) * p.quantity;
            const realized = grossPnl - totalFee;
            return [
              {
                ...p,
                status: 'CLOSED' as const,
                closedPrice: closePx,
                closedAt: now,
                grossPnlUsdt: grossPnl,
                openFeeUsdt: pOpenFee,
                closeFeeUsdt: pCloseFee,
                totalFeeUsdt: totalFee,
                realizedPnl: realized,
                highestPnlUsdt: Math.max(p.highestPnlUsdt ?? realized, realized),
                lowestPnlUsdt: Math.min(p.lowestPnlUsdt ?? realized, realized),
              },
            ];
          }
          return [p];
        });
        return [newPos, ...filtered];
      });
      return initialStatus;
    },
    [
      activeTicker,
      category,
      currentPrice,
      feeSchedule.category,
      feeSchedule.makerFeeRate,
      feeSchedule.takerFeeRate,
      instrument?.maxLeverage,
      symbol,
      tickers,
    ]
  );

  const runAiAnalysis = useCallback(
    async (
      triggerReason: AIStrategyRecommendation['triggerReason'],
      forceNewEntryExplicit = false
    ) => {
      if (analyzingRef.current) return;
      if (candles.length < 20 || currentPrice <= 0) return;

      const existingActive = aiPositionsRef.current.find(
        (p) =>
          p.symbol === symbol &&
          p.category === category &&
          (p.status === 'OPEN' || p.status === 'PENDING')
      );

      const shouldForceReplace = forceNewEntryExplicit || forceReplaceAiRef.current;
      if (existingActive && triggerReason !== 'MANUAL' && !shouldForceReplace) {
        setStrategy(existingActive.strategySnapshot);
        lastAnalyzedPriceRef.current = currentPrice;
        lastAnalyzedAtRef.current = Date.now();
        lastAnalyzedKeyRef.current = `${category}:${symbol}:${interval}`;
        return;
      }

      forceReplaceAiRef.current = false;
      analyzingRef.current = true;
      setAnalyzing(true);
      setAiError(null);

      const maxLev = category === 'spot' ? 1 : instrument?.maxLeverage ?? 50;
      const obAnalysis = analyzeOrderbookDepth(orderbook, currentPrice);

      const analysisCandles = candles.slice(-100);

      const commitStrategy = (nextStrategy: AIStrategyRecommendation, fromLocalFallback = false) => {
        setStrategy(nextStrategy);
        // Never silently open Bot positions just because user opened a chart ("Lihat Grafik") or hit offline fallback
        const canAutoLock =
          triggerReason === 'MANUAL' ||
          (autoAiEntryRef.current &&
            !fromLocalFallback &&
            triggerReason !== 'SYMBOL_SWITCH');
        if (
          canAutoLock &&
          (nextStrategy.action === 'LONG' || nextStrategy.action === 'SHORT') &&
          (!fromLocalFallback ||
            isHighConvictionSetup(nextStrategy, indicators, activeTicker?.price24hPcnt))
        ) {
          lockAiPositionFromStrategy(nextStrategy, shouldForceReplace);
        }
        lastAnalyzedPriceRef.current = currentPrice;
        lastAnalyzedAtRef.current = Date.now();
        lastAnalyzedKeyRef.current = `${category}:${symbol}:${interval}`;
      };

      const applyLocalFallback = () => {
        const localStrategy = buildLocalStrategyFallback({
          symbol,
          category,
          interval,
          triggerReason,
          currentPrice,
          price24hPcnt: activeTicker?.price24hPcnt ?? null,
          indicators,
          orderbookSummary: obAnalysis,
          takerFlowSummary: takerFlow,
          mtfSummaries,
          maxLeverage: maxLev,
          candles: analysisCandles,
          forceDirectional: shouldForceReplace,
        });
        commitStrategy(localStrategy, true);
      };

      try {
        if (!isBackendProxyAvailable()) {
          applyLocalFallback();
          return;
        }

        const res = await fetch('/api/ai/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            symbol,
            category,
            interval,
            triggerReason,
            currentPrice,
            ticker24h: activeTicker,
            indicators,
            orderbookSummary: obAnalysis,
            takerFlowSummary: takerFlow,
            recentCandles: analysisCandles,
            mtfSummaries,
            maxLeverage: maxLev,
            forceNewEntry: shouldForceReplace,
          }),
        });

        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('application/json') || res.status === 404) {
          applyLocalFallback();
          return;
        }

        const data = await res.json();
        if (!res.ok || !data.ok) {
          applyLocalFallback();
          return;
        }

        commitStrategy(data.strategy, false);
      } catch {
        applyLocalFallback();
      } finally {
        analyzingRef.current = false;
        setAnalyzing(false);
      }
    },
    [
      symbol,
      category,
      interval,
      candles,
      currentPrice,
      activeTicker,
      indicators,
      orderbook,
      takerFlow,
      mtfSummaries,
      instrument?.maxLeverage,
      lockAiPositionFromStrategy,
    ]
  );

  triggerAnalysisRef.current = runAiAnalysis;

  const hasEnoughCandles = candles.length >= 20;
  const hasLivePrice = currentPrice > 0;

  // Automatic analysis on initial load / pair or timeframe switch (uses ref so live ticks never re-trigger effect loops)
  useEffect(() => {
    const pairKey = `${category}:${symbol}`;
    const wantsForcedForPair = pendingForceNewPairRef.current === pairKey;
    if (!autoAnalyze && !wantsForcedForPair) return;

    const key = `${category}:${symbol}:${interval}`;
    if (hasEnoughCandles && hasLivePrice && (wantsForcedForPair || lastAnalyzedKeyRef.current !== key)) {
      if (wantsForcedForPair) {
        pendingForceNewPairRef.current = null;
        forceReplaceAiRef.current = true;
        void triggerAnalysisRef.current('MANUAL', true);
        return;
      }

      const existingActive = aiPositionsRef.current.find(
        (p) =>
          p.symbol === symbol &&
          p.category === category &&
          (p.status === 'OPEN' || p.status === 'PENDING')
      );
      if (existingActive) {
        if (strategyRef.current?.generatedAt !== existingActive.strategySnapshot.generatedAt) {
          setStrategy(existingActive.strategySnapshot);
        }
        lastAnalyzedPriceRef.current = currentPrice;
        lastAnalyzedAtRef.current = Date.now();
        lastAnalyzedKeyRef.current = key;
        return;
      }

      const timer = setTimeout(() => {
        if (lastAnalyzedKeyRef.current !== key && !analyzingRef.current) {
          void triggerAnalysisRef.current('SYMBOL_SWITCH');
        }
      }, 700);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoAnalyze, symbol, category, interval, hasEnoughCandles, hasLivePrice]);

  // Automatic analysis on sharp WebSocket price impulse (>= 0.75% move & >= 45s cooldown)
  useEffect(() => {
    if (!autoAnalyze || analyzingRef.current) return;
    const key = `${category}:${symbol}:${interval}`;
    if (
      lastAnalyzedKeyRef.current !== key ||
      lastAnalyzedPriceRef.current <= 0 ||
      currentPrice <= 0
    ) {
      return;
    }

    const elapsed = Date.now() - lastAnalyzedAtRef.current;
    const pctMove =
      Math.abs((currentPrice - lastAnalyzedPriceRef.current) / lastAnalyzedPriceRef.current) * 100;

    if (pctMove >= 0.75 && elapsed >= 45000) {
      void triggerAnalysisRef.current('AUTO_VOLATILITY');
    }
  }, [autoAnalyze, currentPrice, symbol, category, interval]);

  // Map live prices across ALL tickers & options for paper positions & price alerts
  // Strictly guard activeTicker symbol+category match so switching symbols NEVER poisons another coin's price
  const liqConfirmRef = useRef<Record<string, { count: number; firstTs: number }>>({});

  const livePricesMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const t of [...tickers, ...optionTickers]) {
      if (!t.lastPrice || t.lastPrice <= 0) continue;
      map[`${t.category}:${t.symbol}`] = t.lastPrice;
      if (!map[t.symbol]) {
        map[t.symbol] = t.lastPrice;
      }
    }
    if (
      currentPrice > 0 &&
      activeTicker &&
      activeTicker.symbol === symbol &&
      activeTicker.category === category
    ) {
      map[`${category}:${symbol}`] = currentPrice;
      map[symbol] = currentPrice;
    }
    return map;
  }, [tickers, optionTickers, symbol, category, currentPrice, activeTicker]);

  // Dedicated 1-Click Autonomous Futures Capital Bot (runs seamlessly across tabs)
  const {
    botState: capitalBotState,
    metrics: capitalBotMetrics,
    scanning: capitalBotScanning,
    startBotWithCapital,
    stopBot: stopCapitalBot,
    runManualScan: runCapitalBotScan,
    closePositionManually: closeCapitalBotPosition,
    resetBotWallet: resetCapitalBotWallet,
    applyQuantAnalystReport,
    clearActiveStrategyPlan,
    cancelPendingForWaitSymbol,
    hydrateBotState: hydrateCapitalBotState,
  } = useCapitalBot({
    tickers,
    livePricesMap,
    soundEnabled,
    blockedWaitSymbols: quantWaitGuard,
    onNotify: setRecentAlertBanner,
  });

  hydrateCapitalBotRef.current = hydrateCapitalBotState;

  // Keep complete trading & AI Bot snapshot fresh for automatic Cloud D1 persistence
  syncableStateRef.current = {
    activePair: { symbol, category, interval },
    watchlistKeys,
    alerts,
    paperPositions,
    aiPositions,
    capitalBotState,
    quantAnalystHistory,
    quantWaitGuard,
    preferences: {
      uiTheme,
      timezone,
      soundEnabled,
      aiStakeUsdt,
      aiLeverageMode,
      aiManualLeverage,
      aiTpTarget,
      autoAiEntry,
    },
  };

  const hasMountedSyncTrackerRef = useRef<boolean>(false);

  // Automatic debounced Cloud D1 sync whenever ANY trading, Bot Modal, Posisi AI, Analis, or preference changes
  useEffect(() => {
    // Never overwrite STATE_UPDATED_AT_KEY on initial mount before initial Cloud pull finishes
    if (!hasMountedSyncTrackerRef.current) {
      hasMountedSyncTrackerRef.current = true;
      return;
    }

    try {
      if (!isHydratingCloudRef.current && (!authUser || hasInitialCloudSyncRef.current)) {
        localStorage.setItem(STATE_UPDATED_AT_KEY, String(Date.now()));
      }
    } catch {
      // ignore
    }

    if (!authUser || !hasInitialCloudSyncRef.current || isHydratingCloudRef.current) {
      return;
    }

    const nextDigest = buildSyncDigest(syncableStateRef.current);
    if (nextDigest === lastSyncedDigestRef.current) {
      pendingLocalPushRef.current = false;
      return;
    }

    pendingLocalPushRef.current = true;
    const timer = window.setTimeout(() => {
      void pushStateToCloudD1(false);
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    authUser,
    symbol,
    category,
    interval,
    watchlistKeys,
    alerts,
    paperPositions,
    aiPositions,
    capitalBotState,
    quantAnalystHistory,
    quantWaitGuard,
    uiTheme,
    timezone,
    soundEnabled,
    aiStakeUsdt,
    aiLeverageMode,
    aiManualLeverage,
    aiTpTarget,
    autoAiEntry,
    buildSyncDigest,
    pushStateToCloudD1,
  ]);

  // Real-Time Automatic Cloud Pull across devices & browser tabs (no manual "Tarik Cloud" needed)
  useEffect(() => {
    if (!authUser) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pollRealtimeCloudUpdate();
      }
    }, 4000);

    const handleResume = () => {
      if (document.visibilityState === 'visible') {
        void pollRealtimeCloudUpdate();
      }
    };

    const handleOnline = () => {
      void pollRealtimeCloudUpdate();
    };

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('tradebot_cloud_sync_v1');
        bc.onmessage = (evt) => {
          const ts = Number(evt.data?.updatedAt || 0);
          if (ts > lastCloudUpdatedAtRef.current) {
            void pollRealtimeCloudUpdate();
          }
        };
      }
    } catch {
      // ignore if BroadcastChannel unavailable
    }

    window.addEventListener('focus', handleResume);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleResume);
      if (bc) {
        try {
          bc.close();
        } catch {
          // ignore
        }
      }
    };
  }, [authUser, pollRealtimeCloudUpdate]);

  // Best-effort keepalive flush to Cloud D1 when user closes tab or switches app
  useEffect(() => {
    if (!authUser) return;

    const flushToCloud = () => {
      if (!hasInitialCloudSyncRef.current || isHydratingCloudRef.current) return;
      const snapshot = syncableStateRef.current;
      const digest = buildSyncDigest(snapshot);
      if (digest === lastSyncedDigestRef.current) return;
      try {
        void fetch('/api/sync/state', {
          method: 'PUT',
          credentials: 'include',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...snapshot, updatedAt: Date.now() }),
        });
        lastSyncedDigestRef.current = digest;
      } catch {
        // ignore network errors during unload
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushToCloud();
      }
    };

    window.addEventListener('pagehide', flushToCloud);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushToCloud);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authUser, buildSyncDigest]);

  // Synchronize Quant Analyst verdict -> Auto-block Wait & See symbols across Posisi AI & Bot Modal
  const handleQuantReportGenerated = useCallback(
    (report: QuantAnalystReport) => {
      const upperSym = report.symbol.toUpperCase();
      const isWait =
        !report.isExecutable ||
        report.recommendedBot === 'WAIT_AND_SEE' ||
        report.bias === 'WAIT' ||
        report.marketCondition === 'EXTREME_VOLATILITY';

      if (isWait) {
        const reason = report.botRationale || 'Analis Kuantitatif merekomendasikan Wait & See.';
        setQuantWaitGuard((prev) => ({
          ...prev,
          [upperSym]: { reason, updatedAt: Date.now() },
        }));

        // Cancel unfilled PENDING limit orders on this Wait & See symbol so Bots stay 100% aligned
        let canceledAiPending = false;
        setAiPositions((prev) => {
          const hasPending = prev.some(
            (p) => p.symbol.toUpperCase() === upperSym && p.status === 'PENDING'
          );
          if (!hasPending) return prev;
          canceledAiPending = true;
          return prev.filter(
            (p) => !(p.symbol.toUpperCase() === upperSym && p.status === 'PENDING')
          );
        });
        cancelPendingForWaitSymbol(upperSym, reason);
        if (canceledAiPending) {
          setRecentAlertBanner(
            `Order limit menunggu untuk ${upperSym} dibatalkan otomatis karena Analis merekomendasikan Wait & See.`
          );
        }
      } else {
        setQuantWaitGuard((prev) => {
          if (!prev[upperSym]) return prev;
          const next = { ...prev };
          delete next[upperSym];
          return next;
        });
      }
    },
    [cancelPendingForWaitSymbol]
  );

  const futuresTickersCount = useMemo(
    () => tickers.filter((t) => t.category === 'linear' && t.lastPrice > 0).length,
    [tickers]
  );

  // Monitor price alerts against live WebSocket prices (pure state computation outside setters to avoid nested setState loops)
  useEffect(() => {
    const prev = alertsRef.current;
    if (prev.length === 0) return;

    let changed = false;
    let triggeredText: string | null = null;
    let triggeredKind: 'TARGET' | 'WARNING' = 'TARGET';

    const next = prev.map((al) => {
      if (al.triggered) return al;
      const price = livePricesMap[`${al.category}:${al.symbol}`] || livePricesMap[al.symbol];
      if (!price || price <= 0) return al;

      const hit =
        (al.condition === 'ABOVE' && price >= al.targetPrice) ||
        (al.condition === 'BELOW' && price <= al.targetPrice);

      if (hit) {
        changed = true;
        triggeredText = `Alert ${al.symbol} (${al.label}): Harga menembus ${formatPrice(price)} (Target ${formatPrice(al.targetPrice)})`;
        if (al.label.toLowerCase().includes('sl') || al.label.toLowerCase().includes('stop')) {
          triggeredKind = 'WARNING';
        }
        return { ...al, triggered: true, triggeredAt: Date.now() };
      }
      return al;
    });

    if (changed) {
      setAlerts(next);
      if (triggeredText) {
        if (soundEnabled) {
          playAlertChime(triggeredKind);
        }
        setRecentAlertBanner(triggeredText);
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          try {
            new Notification('TradeBOT — Alert Harga', { body: triggeredText });
          } catch {
            // ignore notification errors
          }
        }
      }
    }
  }, [livePricesMap, soundEnabled]);

  // Auto-evaluate PENDING Limit orders (touch-to-fill) and OPEN paper positions (Liq / SL / TP1) against live WebSocket prices
  useEffect(() => {
    const prev = paperPositionsRef.current;
    if (prev.length === 0) return;

    let changed = false;
    let bannerMsg: string | null = null;
    let chimeKind: 'TARGET' | 'WARNING' | null = null;

    const nowTs = Date.now();
    const next = prev.map((pos) => {
      const price = pos.category
        ? livePricesMap[`${pos.category}:${pos.symbol}`]
        : livePricesMap[`linear:${pos.symbol}`] || livePricesMap[pos.symbol];
      if (!price || price <= 0) return pos;

      if (pos.status === 'PENDING') {
        const touched =
          pos.side === 'LONG' ? price <= pos.entryPrice : price >= pos.entryPrice;
        if (touched) {
          changed = true;
          chimeKind = 'TARGET';
          const rates = resolvePositionFeeRates(pos);
          const openFeeUsdt = calcOpenFeeUsdt(
            pos.entryPrice,
            pos.quantity,
            'MAKER',
            rates.makerFeeRate,
            rates.takerFeeRate
          );
          bannerMsg = `Order Limit ${pos.side} ${pos.symbol} menyentuh ${formatPrice(pos.entryPrice)} dan resmi tereksekusi!`;
          return {
            ...pos,
            status: 'OPEN' as const,
            executionRole: 'MAKER' as const,
            makerFeeRate: rates.makerFeeRate,
            takerFeeRate: rates.takerFeeRate,
            openFeeUsdt,
            filledAt: nowTs,
          };
        }
        return pos;
      }

      if (pos.status !== 'OPEN') return pos;

      const rates = resolvePositionFeeRates(pos);
      const openFeeUsdt =
        pos.openFeeUsdt ??
        calcOpenFeeUsdt(
          pos.entryPrice,
          pos.quantity,
          pos.executionRole || (pos.orderType === 'LIMIT' ? 'MAKER' : 'TAKER'),
          rates.makerFeeRate,
          rates.takerFeeRate
        );

      const hitSl =
        pos.stopLoss > 0 &&
        (pos.side === 'LONG' ? price <= pos.stopLoss : price >= pos.stopLoss);
      const hitTp1 =
        pos.takeProfit1 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit1 : price <= pos.takeProfit1);
      const slSaferThanLiq =
        pos.stopLoss > 0 &&
        (!(pos.liqPrice && pos.liqPrice > 0) ||
          (pos.side === 'LONG'
            ? pos.stopLoss > (pos.liqPrice as number)
            : pos.stopLoss < (pos.liqPrice as number)));

      // Check SL BEFORE Liquidation whenever Stop Loss is strictly safer than Liquidation Price
      if (hitSl && slSaferThanLiq) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        chimeKind = 'WARNING';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.stopLoss - pos.entryPrice
            : pos.entryPrice - pos.stopLoss) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.stopLoss,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        return {
          ...pos,
          status: 'SL_HIT' as const,
          closedPrice: pos.stopLoss,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
        };
      }

      if (hitTp1) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        chimeKind = 'TARGET';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.takeProfit1 - pos.entryPrice
            : pos.entryPrice - pos.takeProfit1) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.takeProfit1,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        return {
          ...pos,
          status: 'TP_HIT' as const,
          closedPrice: pos.takeProfit1,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
        };
      }

      const hitLiq =
        (pos.liqPrice || 0) > 0 &&
        (pos.side === 'LONG'
          ? price <= (pos.liqPrice as number)
          : price >= (pos.liqPrice as number));

      if (hitLiq) {
        const openedAt = pos.filledAt || pos.openedAt || 0;
        const ageMs = nowTs - openedAt;
        const prevConf = liqConfirmRef.current[pos.id];
        const nextCount = prevConf ? prevConf.count + 1 : 1;
        const firstTs = prevConf ? prevConf.firstTs : nowTs;
        liqConfirmRef.current[pos.id] = { count: nextCount, firstTs };

        // Require >= 2 confirmed ticks over >= 1.5s and >= 3s after open to prevent false glitch liquidations
        if (ageMs >= 3000 && nextCount >= 2 && nowTs - firstTs >= 1500) {
          delete liqConfirmRef.current[pos.id];
          changed = true;
          chimeKind = 'WARNING';
          bannerMsg = `Posisi ${pos.side} ${pos.symbol} menyentuh Harga Likuidasi ${formatPrice(pos.liqPrice!)}!`;
          return {
            ...pos,
            status: 'LIQUIDATED' as const,
            closedPrice: pos.liqPrice,
            closedAt: nowTs,
            grossPnlUsdt: -Math.abs(pos.marginUsed),
            openFeeUsdt,
            closeFeeUsdt: 0,
            totalFeeUsdt: openFeeUsdt,
            realizedPnl: -Math.abs(pos.marginUsed),
          };
        }
        return pos;
      } else if (liqConfirmRef.current[pos.id]) {
        delete liqConfirmRef.current[pos.id];
      }

      if (hitSl) {
        changed = true;
        chimeKind = 'WARNING';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.stopLoss - pos.entryPrice
            : pos.entryPrice - pos.stopLoss) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.stopLoss,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        return {
          ...pos,
          status: 'SL_HIT' as const,
          closedPrice: pos.stopLoss,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
        };
      }

      return pos;
    });

    if (changed) {
      setPaperPositions(next);
      if (chimeKind && soundEnabled) {
        playAlertChime(chimeKind);
      }
      if (bannerMsg) {
        setRecentAlertBanner(bannerMsg);
      }
    }
  }, [livePricesMap, soundEnabled]);

  // Auto-evaluate autonomous AI Entry Positions (pure computation outside setState to prevent nested updates)
  useEffect(() => {
    const prev = aiPositionsRef.current;
    if (prev.length === 0) return;

    const activeTarget = aiTpTargetRef.current;
    let changed = false;
    let bannerMsg: string | null = null;
    let chimeKind: 'TARGET' | 'WARNING' | null = null;

    const nowTs = Date.now();
    const next = prev.map((pos) => {
      if (pos.status !== 'PENDING' && pos.status !== 'OPEN') return pos;

      // Strict category+symbol lookup so another market category or stale switch price never triggers exits
      const price = pos.category
        ? livePricesMap[`${pos.category}:${pos.symbol}`]
        : livePricesMap[`linear:${pos.symbol}`] || livePricesMap[pos.symbol];
      if (!price || price <= 0) return pos;

      const rates = resolvePositionFeeRates(pos);

      if (pos.status === 'PENDING') {
        const touched =
          pos.side === 'LONG' ? price <= pos.entryPrice : price >= pos.entryPrice;
        if (touched) {
          changed = true;
          chimeKind = 'TARGET';
          const openFeeUsdt = calcOpenFeeUsdt(
            pos.entryPrice,
            pos.quantity,
            'MAKER',
            rates.makerFeeRate,
            rates.takerFeeRate
          );
          bannerMsg = `Posisi AI Entry ${pos.side} ${pos.symbol} menyentuh ${formatPrice(pos.entryPrice)} dan resmi aktif!`;
          return {
            ...pos,
            status: 'OPEN' as const,
            executionRole: 'MAKER' as const,
            makerFeeRate: rates.makerFeeRate,
            takerFeeRate: rates.takerFeeRate,
            openFeeUsdt,
            filledAt: nowTs,
            highestPnlUsdt: -openFeeUsdt,
            lowestPnlUsdt: -openFeeUsdt,
          };
        }
        return pos;
      }

      const openFeeUsdt =
        pos.openFeeUsdt ??
        calcOpenFeeUsdt(
          pos.entryPrice,
          pos.quantity,
          pos.executionRole || 'MAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
      const estCloseFee = calcCloseFeeUsdt(
        price,
        pos.quantity,
        'TAKER',
        rates.makerFeeRate,
        rates.takerFeeRate
      );
      const liveGrossPnl =
        (pos.side === 'LONG' ? price - pos.entryPrice : pos.entryPrice - price) *
        pos.quantity;
      const livePnl = liveGrossPnl - openFeeUsdt - estCloseFee;

      const prevHigh = pos.highestPnlUsdt ?? livePnl;
      const prevLow = pos.lowestPnlUsdt ?? livePnl;
      const nextHigh = Math.max(prevHigh, livePnl);
      const nextLow = Math.min(prevLow, livePnl);

      const tp1Hit =
        pos.takeProfit1 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit1 : price <= pos.takeProfit1);
      const tp2Hit =
        pos.takeProfit2 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit2 : price <= pos.takeProfit2);
      const tp3Hit =
        pos.takeProfit3 > 0 &&
        (pos.side === 'LONG' ? price >= pos.takeProfit3 : price <= pos.takeProfit3);

      const hitSl =
        pos.stopLoss > 0 &&
        (pos.side === 'LONG' ? price <= pos.stopLoss : price >= pos.stopLoss);

      const slSaferThanLiq =
        pos.stopLoss > 0 &&
        (pos.liqPrice <= 0 ||
          (pos.side === 'LONG' ? pos.stopLoss > pos.liqPrice : pos.stopLoss < pos.liqPrice));

      // 1. Evaluate Stop Loss BEFORE Liquidation whenever Stop Loss is safer than Liq Price
      if (hitSl && slSaferThanLiq) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        chimeKind = 'WARNING';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.stopLoss - pos.entryPrice
            : pos.entryPrice - pos.stopLoss) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.stopLoss,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        bannerMsg = `Posisi AI ${pos.side} ${pos.symbol} menyentuh SL (${realized >= 0 ? '+' : '-'}$${Math.abs(realized).toFixed(2)} bersih setelah fee).`;
        return {
          ...pos,
          status: 'SL_HIT' as const,
          closedPrice: pos.stopLoss,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
          highestPnlUsdt: nextHigh,
          lowestPnlUsdt: Math.min(nextLow, realized),
        };
      }

      // 2. Evaluate Target TP
      const targetPrice =
        activeTarget === 'TP3'
          ? pos.takeProfit3 || pos.takeProfit2 || pos.takeProfit1
          : activeTarget === 'TP2'
            ? pos.takeProfit2 || pos.takeProfit1
            : pos.takeProfit1;

      const targetHit =
        activeTarget === 'TP3'
          ? tp3Hit
          : activeTarget === 'TP2'
            ? tp2Hit
            : tp1Hit;

      if (targetHit && targetPrice > 0) {
        delete liqConfirmRef.current[pos.id];
        changed = true;
        chimeKind = 'TARGET';
        const grossPnl =
          (pos.side === 'LONG'
            ? targetPrice - pos.entryPrice
            : pos.entryPrice - targetPrice) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          targetPrice,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        bannerMsg = `Posisi AI ${pos.side} ${pos.symbol} mencapai ${activeTarget} (+$${Math.max(0, realized).toFixed(2)} bersih setelah fee)!`;
        return {
          ...pos,
          status: 'TP_HIT' as const,
          tp1Reached: pos.tp1Reached || tp1Hit,
          tp2Reached: pos.tp2Reached || tp2Hit,
          closedPrice: targetPrice,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
          highestPnlUsdt: Math.max(nextHigh, realized),
          lowestPnlUsdt: nextLow,
        };
      }

      // 3. Evaluate Liquidation only with multi-tick + grace-period confirmation (prevents stale/glitch false liquidations)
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
          bannerMsg = `Posisi AI ${pos.side} ${pos.symbol} terkena Likuidasi di ${formatPrice(pos.liqPrice)}.`;
          return {
            ...pos,
            status: 'LIQUIDATED' as const,
            closedPrice: pos.liqPrice,
            closedAt: nowTs,
            grossPnlUsdt: -Math.abs(pos.marginUsdt),
            openFeeUsdt,
            closeFeeUsdt: 0,
            totalFeeUsdt: openFeeUsdt,
            realizedPnl: -Math.abs(pos.marginUsdt),
            highestPnlUsdt: nextHigh,
            lowestPnlUsdt: Math.min(nextLow, -Math.abs(pos.marginUsdt)),
          };
        }
        return pos;
      } else if (liqConfirmRef.current[pos.id]) {
        delete liqConfirmRef.current[pos.id];
      }

      if (hitSl) {
        changed = true;
        chimeKind = 'WARNING';
        const grossPnl =
          (pos.side === 'LONG'
            ? pos.stopLoss - pos.entryPrice
            : pos.entryPrice - pos.stopLoss) * pos.quantity;
        const closeFeeUsdt = calcCloseFeeUsdt(
          pos.stopLoss,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const realized = grossPnl - totalFeeUsdt;
        bannerMsg = `Posisi AI ${pos.side} ${pos.symbol} menyentuh SL (${realized >= 0 ? '+' : '-'}$${Math.abs(realized).toFixed(2)} bersih setelah fee).`;
        return {
          ...pos,
          status: 'SL_HIT' as const,
          closedPrice: pos.stopLoss,
          closedAt: nowTs,
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
          highestPnlUsdt: nextHigh,
          lowestPnlUsdt: Math.min(nextLow, realized),
        };
      }

      const milestoneChanged =
        (tp1Hit && !pos.tp1Reached) || (tp2Hit && !pos.tp2Reached);
      const peakChanged =
        nextHigh - prevHigh > 0.05 || prevLow - nextLow > 0.05;

      if (milestoneChanged || peakChanged) {
        changed = true;
        return {
          ...pos,
          tp1Reached: pos.tp1Reached || tp1Hit,
          tp2Reached: pos.tp2Reached || tp2Hit,
          highestPnlUsdt: nextHigh,
          lowestPnlUsdt: nextLow,
        };
      }

      return pos;
    });

    if (changed) {
      setAiPositions(next);
      if (chimeKind && soundEnabled) {
        playAlertChime(chimeKind);
      }
      if (bannerMsg) {
        setRecentAlertBanner(bannerMsg);
      }
    }
  }, [livePricesMap, soundEnabled, aiTpTarget]);

  const handleSelectPair = useCallback((sym: string, cat: BybitCategory) => {
    setSymbol(sym);
    setCategory(cat);
    const existingActive = aiPositionsRef.current.find(
      (p) =>
        p.symbol === sym &&
        p.category === cat &&
        (p.status === 'OPEN' || p.status === 'PENDING')
    );
    setStrategy(existingActive ? existingActive.strategySnapshot : null);
    lastAnalyzedKeyRef.current = '';
    setMobileTab('chart');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleToggleWatchlist = useCallback((sym: string, cat: BybitCategory) => {
    const key = `${cat}:${sym}`;
    setWatchlistKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [key, ...prev]
    );
  }, []);

  const handleAddAlert = useCallback(
    (al: Omit<PriceAlert, 'id' | 'triggered' | 'createdAt'>) => {
      const entry: PriceAlert = {
        ...al,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        triggered: false,
        createdAt: Date.now(),
      };
      setAlerts((prev) => [entry, ...prev]);
    },
    []
  );

  const handleCreateAlertsFromStrategy = useCallback(
    (rec: AIStrategyRecommendation) => {
      const cat = rec.category || category;
      const refPrice = currentPrice > 0 ? currentPrice : rec.entryPrice;
      const newOnes: PriceAlert[] = [];

      if (rec.entryPrice > 0) {
        newOnes.push({
          id: `${Date.now()}-entry`,
          symbol: rec.symbol,
          category: cat,
          condition: rec.entryPrice >= refPrice ? 'ABOVE' : 'BELOW',
          targetPrice: rec.entryPrice,
          label: `AI Entry ${rec.action}`,
          triggered: false,
          createdAt: Date.now(),
        });
      }
      if (rec.takeProfit1 > 0) {
        newOnes.push({
          id: `${Date.now()}-tp1`,
          symbol: rec.symbol,
          category: cat,
          condition: rec.action === 'SHORT' ? 'BELOW' : 'ABOVE',
          targetPrice: rec.takeProfit1,
          label: 'AI TP1',
          triggered: false,
          createdAt: Date.now(),
        });
      }
      if (rec.stopLoss > 0) {
        newOnes.push({
          id: `${Date.now()}-sl`,
          symbol: rec.symbol,
          category: cat,
          condition: rec.action === 'SHORT' ? 'ABOVE' : 'BELOW',
          targetPrice: rec.stopLoss,
          label: 'AI Stop Loss',
          triggered: false,
          createdAt: Date.now(),
        });
      }

      if (newOnes.length > 0) {
        setAlerts((prev) => [...newOnes, ...prev]);
        setRecentAlertBanner(
          `${newOnes.length} alert (Entry, TP1, SL) untuk ${rec.symbol} berhasil dipasang.`
        );
      }
    },
    [category, currentPrice]
  );

  const handleOpenPaperPosition = useCallback(
    (pos: Omit<PaperPosition, 'id' | 'openedAt' | 'status'>): 'OPEN' | 'PENDING' => {
      const cat = pos.category || category;
      const livePrice = livePricesMap[`${cat}:${pos.symbol}`] || livePricesMap[pos.symbol] || currentPrice;
      const isLimit = pos.orderType === 'LIMIT';

      let shouldWaitLimit = false;
      let execEntry = pos.entryPrice;

      if (isLimit && livePrice > 0) {
        if (pos.side === 'LONG') {
          if (pos.entryPrice < livePrice) {
            shouldWaitLimit = true;
          } else {
            // Crossing book fills immediately at live market unless Post-Only
            execEntry = pos.postOnly ? pos.entryPrice : livePrice;
            shouldWaitLimit = Boolean(pos.postOnly);
          }
        } else {
          if (pos.entryPrice > livePrice) {
            shouldWaitLimit = true;
          } else {
            execEntry = pos.postOnly ? pos.entryPrice : livePrice;
            shouldWaitLimit = Boolean(pos.postOnly);
          }
        }
      } else if (!isLimit && livePrice > 0) {
        execEntry = livePrice;
      }

      const initialStatus: PaperPosition['status'] = shouldWaitLimit ? 'PENDING' : 'OPEN';
      const executionRole: 'MAKER' | 'TAKER' = shouldWaitLimit ? 'MAKER' : 'TAKER';
      const rates =
        feeSchedule.category === cat
          ? { makerFeeRate: feeSchedule.makerFeeRate, takerFeeRate: feeSchedule.takerFeeRate }
          : getBybitDefaultFeeRates(cat);
      const openFeeUsdt = calcOpenFeeUsdt(
        execEntry,
        pos.quantity,
        executionRole,
        rates.makerFeeRate,
        rates.takerFeeRate
      );
      const entry: PaperPosition = {
        ...pos,
        executionRole,
        makerFeeRate: pos.makerFeeRate ?? rates.makerFeeRate,
        takerFeeRate: pos.takerFeeRate ?? rates.takerFeeRate,
        openFeeUsdt,
        entryPrice: execEntry,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        openedAt: Date.now(),
        filledAt: shouldWaitLimit ? undefined : Date.now(),
        status: initialStatus,
      };
      setPaperPositions((prev) => [entry, ...prev]);

      if (shouldWaitLimit) {
        setRecentAlertBanner(
          `Order Limit ${pos.side} ${pos.symbol} di ${formatPrice(execEntry)} dipasang. Akan tereksekusi otomatis saat harga menyentuh ${formatPrice(execEntry)}.`
        );
      }
      return initialStatus;
    },
    [category, currentPrice, feeSchedule.category, feeSchedule.makerFeeRate, feeSchedule.takerFeeRate, livePricesMap]
  );

  const handleCancelPendingOrder = useCallback((id: string) => {
    setPaperPositions((prev) =>
      prev.map((pos) =>
        pos.id === id && pos.status === 'PENDING'
          ? {
              ...pos,
              status: 'CANCELED',
              closedAt: Date.now(),
              openFeeUsdt: 0,
              closeFeeUsdt: 0,
              totalFeeUsdt: 0,
              grossPnlUsdt: 0,
              realizedPnl: 0,
            }
          : pos
      )
    );
  }, []);

  const handleClosePosition = useCallback((id: string, closePrice: number) => {
    setPaperPositions((prev) =>
      prev.map((pos) => {
        if (pos.id !== id || pos.status !== 'OPEN') return pos;
        const rates = resolvePositionFeeRates(pos);
        const openFeeUsdt =
          pos.openFeeUsdt ??
          calcOpenFeeUsdt(
            pos.entryPrice,
            pos.quantity,
            pos.executionRole || (pos.orderType === 'LIMIT' ? 'MAKER' : 'TAKER'),
            rates.makerFeeRate,
            rates.takerFeeRate
          );
        const closeFeeUsdt = calcCloseFeeUsdt(
          closePrice,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const grossPnl =
          (pos.side === 'LONG'
            ? closePrice - pos.entryPrice
            : pos.entryPrice - closePrice) * pos.quantity;
        const realized = grossPnl - totalFeeUsdt;
        return {
          ...pos,
          status: 'CLOSED',
          closedPrice: closePrice,
          closedAt: Date.now(),
          grossPnlUsdt: grossPnl,
          openFeeUsdt,
          closeFeeUsdt,
          totalFeeUsdt,
          realizedPnl: realized,
        };
      })
    );
  }, []);

  const handleRemovePosition = useCallback((id: string) => {
    setPaperPositions((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleClearHistory = useCallback(() => {
    setPaperPositions((prev) => prev.filter((p) => p.status === 'OPEN' || p.status === 'PENDING'));
  }, []);

  const handleCloseAiPosition = useCallback((id: string, closePrice: number) => {
    setAiPositions((prev) =>
      prev.flatMap((pos) => {
        if (pos.id !== id) return [pos];
        recentlyDismissedPairsRef.current[`${pos.category}:${pos.symbol}`] = Date.now();
        if (pos.status === 'PENDING') {
          // Pending AI order hasn't entered yet; dismiss cleanly without fake realized PnL
          return [];
        }
        if (pos.status !== 'OPEN') return [pos];
        const rates = resolvePositionFeeRates(pos);
        const openFeeUsdt =
          pos.openFeeUsdt ??
          calcOpenFeeUsdt(
            pos.entryPrice,
            pos.quantity,
            pos.executionRole || 'MAKER',
            rates.makerFeeRate,
            rates.takerFeeRate
          );
        const closeFeeUsdt = calcCloseFeeUsdt(
          closePrice,
          pos.quantity,
          'TAKER',
          rates.makerFeeRate,
          rates.takerFeeRate
        );
        const totalFeeUsdt = openFeeUsdt + closeFeeUsdt;
        const grossPnl =
          (pos.side === 'LONG'
            ? closePrice - pos.entryPrice
            : pos.entryPrice - closePrice) * pos.quantity;
        const realized = grossPnl - totalFeeUsdt;
        return [
          {
            ...pos,
            status: 'CLOSED' as const,
            closedPrice: closePrice,
            closedAt: Date.now(),
            grossPnlUsdt: grossPnl,
            openFeeUsdt,
            closeFeeUsdt,
            totalFeeUsdt,
            realizedPnl: realized,
            highestPnlUsdt: Math.max(pos.highestPnlUsdt ?? realized, realized),
            lowestPnlUsdt: Math.min(pos.lowestPnlUsdt ?? realized, realized),
          },
        ];
      })
    );
  }, []);

  const rescaleActiveAiPositions = useCallback(
    (nextStake: number, nextMode: 'MANUAL' | 'AUTO', nextManualLev: number) => {
      setAiPositions((prev) =>
        prev.map((pos) => {
          if (pos.status !== 'OPEN' && pos.status !== 'PENDING') return pos;
          const isSpotPos = pos.category === 'spot';
          const pairMax =
            pos.symbol === symbol && pos.category === category
              ? instrument?.maxLeverage ?? 100
              : 100;
          const nextLev = isSpotPos
            ? 1
            : nextMode === 'MANUAL'
              ? Math.min(pairMax, Math.max(1, nextManualLev))
              : Math.min(pairMax, Math.max(1, Math.round(pos.strategySnapshot?.recommendedLeverage || pos.leverage || 10)));
          const nextQty = (nextStake * nextLev) / pos.entryPrice;
          const ratio = pos.quantity > 0 ? nextQty / pos.quantity : 1;
          const rates = resolvePositionFeeRates(pos);
          const nextOpenFee = calcOpenFeeUsdt(
            pos.entryPrice,
            nextQty,
            pos.executionRole || 'MAKER',
            rates.makerFeeRate,
            rates.takerFeeRate
          );
          const nextLiq =
            isSpotPos || nextLev <= 1
              ? 0
              : pos.side === 'LONG'
                ? pos.entryPrice * (1 - 1 / nextLev + 0.00555)
                : pos.entryPrice * (1 + 1 / nextLev - 0.00555);
          return {
            ...pos,
            marginUsdt: nextStake,
            leverage: nextLev,
            quantity: nextQty,
            openFeeUsdt: nextOpenFee,
            liqPrice: nextLiq,
            highestPnlUsdt:
              pos.highestPnlUsdt !== undefined ? pos.highestPnlUsdt * ratio : pos.highestPnlUsdt,
            lowestPnlUsdt:
              pos.lowestPnlUsdt !== undefined ? pos.lowestPnlUsdt * ratio : pos.lowestPnlUsdt,
          };
        })
      );
    },
    [category, instrument?.maxLeverage, symbol]
  );

  const handleChangeAiStakeUsdt = useCallback(
    (stake: number) => {
      const clean = Math.max(1, Number(stake.toFixed(2)));
      setAiStakeUsdt(clean);
      rescaleActiveAiPositions(clean, aiLeverageModeRef.current, aiManualLeverageRef.current);
    },
    [rescaleActiveAiPositions]
  );

  const handleChangeAiLeverageMode = useCallback(
    (mode: 'MANUAL' | 'AUTO') => {
      setAiLeverageMode(mode);
      rescaleActiveAiPositions(aiStakeUsdtRef.current, mode, aiManualLeverageRef.current);
    },
    [rescaleActiveAiPositions]
  );

  const handleChangeAiManualLeverage = useCallback(
    (lev: number) => {
      const clean = Math.min(125, Math.max(1, Math.round(lev)));
      setAiManualLeverage(clean);
      rescaleActiveAiPositions(aiStakeUsdtRef.current, 'MANUAL', clean);
    },
    [rescaleActiveAiPositions]
  );

  const handleUnlockAndReanalyze = useCallback(
    (targetSym: string, targetCat: BybitCategory, activeId?: string) => {
      if (targetSym !== symbol || targetCat !== category) {
        if (activeId) {
          const closePrice =
            livePricesMap[`${targetCat}:${targetSym}`] ||
            livePricesMap[targetSym] ||
            currentPrice;
          if (closePrice > 0) {
            handleCloseAiPosition(activeId, closePrice);
          }
        }
        pendingForceNewPairRef.current = `${targetCat}:${targetSym}`;
        forceReplaceAiRef.current = true;
        setSymbol(targetSym);
        setCategory(targetCat);
        lastAnalyzedKeyRef.current = '';
      } else {
        // Same coin: keep old entry until new signal commits (commitStrategy atomically closes old & locks new)
        forceReplaceAiRef.current = true;
        void runAiAnalysis('MANUAL', true);
      }
    },
    [category, currentPrice, handleCloseAiPosition, livePricesMap, runAiAnalysis, symbol]
  );

  const handleRemoveAiHistoryItem = useCallback((id: string) => {
    setAiPositions((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handleClearAiHistory = useCallback(() => {
    setAiPositions((prev) => prev.filter((p) => p.status === 'OPEN' || p.status === 'PENDING'));
  }, []);

  const handleScanAllCoinsForEntries = useCallback(
    async (options?: { maxToAdd?: number; isAuto?: boolean }) => {
      if (scanningAllCoinsRef.current) return;
      if (!tickers || tickers.length === 0) {
        if (!options?.isAuto) {
          setScanSummaryNote(
            'Data semua koin Bybit masih dimuat, silakan tunggu sebentar lalu coba lagi.'
          );
        }
        return;
      }

      const isAuto = Boolean(options?.isAuto);
      const maxToAdd = Math.max(1, Math.min(3, options?.maxToAdd ?? 3));

      scanningAllCoinsRef.current = true;
      setScanningAllCoins(true);
      setScanSummaryNote(
        'AI sedang mempelajari grafik MTF, trend volume & membaca media news global sebelum memilih koin...'
      );

      try {
        const nowTs = Date.now();
        const activeKeys = new Set(
          aiPositionsRef.current
            .filter((p) => p.status === 'OPEN' || p.status === 'PENDING')
            .map((p) => `${p.category}:${p.symbol}`)
        );

        // Strictly skip every coin currently flagged WAIT & SEE by Analis Kuantitatif
        for (const [waitSym, entry] of Object.entries(quantWaitGuardRef.current || {})) {
          if (entry && nowTs - entry.updatedAt < 60 * 60 * 1000) {
            activeKeys.add(`linear:${waitSym}`);
            activeKeys.add(`spot:${waitSym}`);
          }
        }

        // Skip pairs dismissed manually in the last 3 minutes when running automatically
        if (isAuto) {
          for (const [pairKey, dismissedAt] of Object.entries(recentlyDismissedPairsRef.current)) {
            if (nowTs - dismissedAt < 3 * 60 * 1000) {
              activeKeys.add(pairKey);
            } else {
              delete recentlyDismissedPairsRef.current[pairKey];
            }
          }
        }

        const candidates = selectCandidateCoinsForAiScan(tickers, activeKeys, symbol, category, 14);
        if (candidates.length === 0) {
          setScanSummaryNote('Semua koin likuid berkualitas sudah memiliki Posisi AI aktif.');
          return;
        }

        const selectedEntries: {
          symbol: string;
          category: BybitCategory;
          lastPrice: number;
          strategy: AIStrategyRecommendation;
        }[] = [];
        let studiedCount = 0;
        let marketRegimeNote = '';
        let rejectedNotes: string[] = [];
        let usedDeepServer = false;

        if (isBackendProxyAvailable()) {
          try {
            const res = await fetch('/api/ai/deep-scan', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                candidates: candidates.map((c) => ({
                  symbol: c.symbol,
                  category: c.category,
                  lastPrice: c.lastPrice,
                  price24hPcnt: c.price24hPcnt,
                  highPrice24h: c.highPrice24h,
                  lowPrice24h: c.lowPrice24h,
                  turnover24h: c.turnover24h,
                  fundingRate: c.fundingRate,
                  openInterestValue: c.openInterestValue,
                })),
                interval,
                maxToAdd,
                targetTp: aiTpTargetRef.current,
              }),
            });

            const contentType = res.headers.get('content-type') || '';
            if (contentType.includes('application/json') && res.ok) {
              const data = await res.json();
              if (data?.ok) {
                usedDeepServer = true;
                studiedCount = Number(data.studiedCount) || candidates.length;
                marketRegimeNote = String(data.marketRegimeNote || '');
                rejectedNotes = Array.isArray(data.rejectedNotes)
                  ? data.rejectedNotes.map(String)
                  : [];
                if (Array.isArray(data.selections)) {
                  for (const sel of data.selections) {
                    if (sel?.strategy && sel?.symbol) {
                      selectedEntries.push({
                        symbol: sel.symbol,
                        category: sel.category || 'linear',
                        lastPrice: Number(sel.lastPrice) || sel.strategy.entryPrice,
                        strategy: sel.strategy,
                      });
                    }
                  }
                }
              }
            }
          } catch {
            // Fall through cleanly to strict quantitative local research
          }
        }

        // Offline / static fallback: STRICT multi-timeframe + volume trend + R:R filter (NEVER force weak entries)
        if (!usedDeepServer) {
          interface LocalEval {
            ticker: TickerInfo;
            rec: AIStrategyRecommendation;
            score: number;
          }
          const evaluated: LocalEval[] = [];
          const localCandidates = candidates.slice(0, 10);
          studiedCount = localCandidates.length;

          for (let i = 0; i < localCandidates.length; i += 5) {
            const batch = localCandidates.slice(i, i + 5);
            const batchRes = await Promise.allSettled(
              batch.map(async (t) => {
                const [kline, mtfRes, obRes] = await Promise.all([
                  fetchBybitKline(t.category, t.symbol, interval, 120),
                  fetchBybitMtfSummaries(t.category, t.symbol),
                  fetchBybitOrderbook(t.category, t.symbol, 20),
                ]);
                if (!kline.ok || !Array.isArray(kline.candles) || kline.candles.length < 30) {
                  return null;
                }
                const clean = kline.candles.filter((c) => c.close > 0);
                if (clean.length < 30) return null;
                const ind = computeIndicatorSnapshot(clean);
                const livePx = t.lastPrice > 0 ? t.lastPrice : clean[clean.length - 1].close;
                const obAnalysis = analyzeOrderbookDepth(
                  {
                    bids: obRes.ok && Array.isArray(obRes.bids) ? obRes.bids : [],
                    asks: obRes.ok && Array.isArray(obRes.asks) ? obRes.asks : [],
                  },
                  livePx
                );
                const rec = buildLocalStrategyFallback({
                  symbol: t.symbol,
                  category: t.category,
                  interval,
                  triggerReason: isAuto ? 'AUTO_CANDLE_CLOSE' : 'MANUAL',
                  currentPrice: livePx,
                  price24hPcnt: t.price24hPcnt,
                  indicators: ind,
                  orderbookSummary: obAnalysis,
                  takerFlowSummary: {
                    buyPct: ind.buyVolumeSharePct ?? 50,
                    sellPct: 100 - (ind.buyVolumeSharePct ?? 50),
                  },
                  mtfSummaries: mtfRes.ok && mtfRes.timeframes ? mtfRes.timeframes : [],
                  maxLeverage: t.category === 'spot' ? 1 : 50,
                  candles: clean,
                  forceDirectional: false,
                  entryStyle: 'LIMIT_PULLBACK',
                });

                if (!isHighConvictionSetup(rec, ind, t.price24hPcnt)) {
                  rejectedNotes.push(
                    `${t.symbol}: Wait & See — belum memenuhi filter ketat Analis (konfluensi ${rec.confluenceScore ?? rec.confidence}%, vol ${ind.volumeVerdict ?? 'NORMAL'}, R:R 1:${rec.riskRewardRatio}).`
                  );
                  return null;
                }

                const volBonus =
                  ind.volumeVerdict === 'SURGE' ? 10 : ind.volumeVerdict === 'EXPANDING' ? 6 : 0;
                const score =
                  rec.confidence * 0.45 +
                  (rec.confluenceScore ?? rec.confidence) * 0.4 +
                  rec.riskRewardRatio * 4 +
                  volBonus;

                return { ticker: t, rec, score };
              })
            );

            for (const r of batchRes) {
              if (r.status === 'fulfilled' && r.value) {
                evaluated.push(r.value);
              }
            }
          }

          evaluated.sort((a, b) => b.score - a.score);
          for (const item of evaluated.slice(0, maxToAdd)) {
            selectedEntries.push({
              symbol: item.ticker.symbol,
              category: item.ticker.category,
              lastPrice: item.ticker.lastPrice,
              strategy: item.rec,
            });
          }
        }

        if (selectedEntries.length === 0) {
          const skipDetail =
            rejectedNotes.length > 0 ? ` Alasan penolakan: ${rejectedNotes.slice(0, 2).join(' | ')}` : '';
          setScanSummaryNote(
            `${marketRegimeNote ? `${marketRegimeNote} ` : ''}Riset AI selesai (${studiedCount} koin dianalisis grafik, volume & berita global) — belum ada setup berkonfluensi tinggi & R:R besar, AI menahan entry agar tidak asal masuk.${skipDetail}`
          );
          return;
        }

        const feeResults = await Promise.allSettled(
          selectedEntries.map((p) => fetchBybitFeeRate(p.category, p.symbol))
        );

        const addedSymbols: string[] = [];
        selectedEntries.forEach((pick, idx) => {
          const feeRes = feeResults[idx];
          const feeOverride =
            feeRes && feeRes.status === 'fulfilled' && feeRes.value.ok
              ? feeRes.value.feeRate
              : undefined;
          const resStatus = lockAiPositionFromStrategy(
            pick.strategy,
            false,
            pick.lastPrice,
            feeOverride
          );
          if (resStatus) {
            addedSymbols.push(
              `${pick.symbol} (${pick.strategy.action} · Konfluensi ${pick.strategy.confluenceScore ?? pick.strategy.confidence}% · R:R 1:${pick.strategy.riskRewardRatio.toFixed(1)})`
            );
          }
        });

        if (addedSymbols.length > 0) {
          const prefix = isAuto ? 'Auto Riset AI' : `Riset ${studiedCount} Koin`;
          const msg = `${prefix} (grafik MTF, trend volume & media global) memilih ${addedSymbols.length} setup profit tinggi: ${addedSymbols.join(', ')}.${marketRegimeNote ? ` ${marketRegimeNote}` : ''}`;
          setScanSummaryNote(msg);
          setRecentAlertBanner(msg);
        } else if (!isAuto) {
          setScanSummaryNote('Kandidat terbaik dari riset AI sudah aktif di daftar Posisi AI Anda.');
        }
      } catch {
        if (!options?.isAuto) {
          setScanSummaryNote(
            'Gagal menyelesaikan riset multi-koin AI saat ini. Pastikan koneksi internet aktif lalu coba lagi.'
          );
        }
      } finally {
        scanningAllCoinsRef.current = false;
        setScanningAllCoins(false);
      }
    },
    [category, interval, lockAiPositionFromStrategy, symbol, tickers]
  );

  const handleScanAllCoinsRef = useRef(handleScanAllCoinsForEntries);
  handleScanAllCoinsRef.current = handleScanAllCoinsForEntries;
  const hasMarketTickers = tickers.length > 0;

  // Autonomous AI Auto-Entry across all Bybit coins without tearing down timer on every 200ms ticker flush
  useEffect(() => {
    if (!autoAiEntry || !hasMarketTickers) return;

    const tryAutoPopulate = () => {
      if (scanningAllCoinsRef.current) return;
      const activeCount = aiPositionsRef.current.filter(
        (p) => p.status === 'OPEN' || p.status === 'PENDING'
      ).length;
      if (activeCount >= TARGET_AUTO_AI_POSITIONS) return;

      const now = Date.now();
      if (now - lastAutoScanAtRef.current < 60000) return;

      lastAutoScanAtRef.current = now;
      void handleScanAllCoinsRef.current({
        maxToAdd: TARGET_AUTO_AI_POSITIONS - activeCount,
        isAuto: true,
      });
    };

    const startupTimer = setTimeout(tryAutoPopulate, 1500);
    const intervalTimer = window.setInterval(tryAutoPopulate, 60000);
    return () => {
      clearTimeout(startupTimer);
      window.clearInterval(intervalTimer);
    };
  }, [autoAiEntry, hasMarketTickers]);

  const handleApplyStrategyToRisk = useCallback((rec: AIStrategyRecommendation) => {
    setStrategy(rec);
    setSyncedStrategySignal((n) => n + 1);
    setMobileTab('ai_risk');
    setTimeout(() => {
      document
        .getElementById('manajemen-risiko')
        ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 60);
  }, []);

  const openPositionsCount = useMemo(
    () => paperPositions.filter((p) => p.status === 'OPEN' || p.status === 'PENDING').length,
    [paperPositions]
  );

  const activeMarginUsedUsdt = useMemo(
    () =>
      paperPositions
        .filter((p) => p.status === 'OPEN' || p.status === 'PENDING')
        .reduce((sum, p) => sum + (p.marginUsed || 0), 0),
    [paperPositions]
  );

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col relative">
      {/* Latar Blob Pastel untuk Mode Glassmorphism */}
      <div className="glass-blobs" aria-hidden="true">
        <div className="blob w-[420px] h-[420px] bg-purple-300 top-[-80px] left-[-60px]" />
        <div
          className="blob w-[380px] h-[380px] bg-pink-200 top-[25%] right-[-50px]"
          style={{ animationDelay: '-5s' }}
        />
        <div
          className="blob w-[460px] h-[460px] bg-sky-200 bottom-[-100px] left-[30%]"
          style={{ animationDelay: '-10s' }}
        />
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-40 w-full">
        <div
          className="absolute inset-0 -z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-xl pointer-events-none"
          aria-hidden="true"
        />
        <div className="max-w-[1600px] w-full mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          {/* Brand Logo */}
          <a
            href="#grafik"
            onClick={() => {
              setMobileTab('chart');
              setActiveDesktopNav('grafik');
            }}
            className="flex items-center gap-2 sm:gap-2.5 shrink-0 whitespace-nowrap min-w-0"
          >
            <span className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl flex items-center justify-center bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 shadow-sm shrink-0">
              <TrendingUp className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={2.5} />
            </span>
            <span className="font-display font-extrabold text-[15px] sm:text-lg tracking-tight text-[var(--text-primary)]">
              Trade<span className="text-[var(--accent-primary)]">BOT</span>
            </span>
          </a>

          {/* Center Navigation Menu (Clean Typography + Active Underline) */}
          <nav
            aria-label="Navigasi Utama"
            className="hidden lg:flex items-center gap-1 xl:gap-2 min-w-0"
          >
            {(
              [
                { id: 'grafik', label: 'Grafik & AI' },
                { id: 'analis-ai', label: 'Analis AI' },
                { id: 'bot-modal', label: 'Bot Modal' },
                { id: 'arbitrase', label: 'Arbitrase' },
                { id: 'screener-pasar', label: 'Screener Pasar' },
                { id: 'manajemen-risiko', label: 'Risiko & Alert' },
                { id: 'backtest-jurnal', label: 'Backtest & Jurnal' },
              ] as const
            ).map((navItem) => {
              const active = activeDesktopNav === navItem.id;
              const isBotMenu = navItem.id === 'bot-modal';
              const isAnalystMenu = navItem.id === 'analis-ai';
              const isDedicatedView = isBotMenu || isAnalystMenu;
              return (
                <a
                  key={navItem.id}
                  href={`#${navItem.id}`}
                  onClick={(e) => {
                    if (isBotMenu) {
                      e.preventDefault();
                      setActiveDesktopNav('bot-modal');
                      setMobileTab('bot_modal');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    if (isAnalystMenu) {
                      e.preventDefault();
                      setActiveDesktopNav('analis-ai');
                      setMobileTab('quant_analyst');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                      return;
                    }
                    const wasInDedicated =
                      activeDesktopNav === 'bot-modal' || activeDesktopNav === 'analis-ai';
                    setActiveDesktopNav(navItem.id);
                    if (mobileTab === 'bot_modal' || mobileTab === 'quant_analyst') {
                      setMobileTab('chart');
                    }
                    if (wasInDedicated) {
                      e.preventDefault();
                      setTimeout(() => {
                        if (navItem.id === 'grafik') {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        } else {
                          document
                            .getElementById(navItem.id)
                            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }
                      }, 60);
                    }
                  }}
                  className={`relative px-2 xl:px-2.5 py-2 text-[13px] xl:text-sm transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                    active
                      ? 'font-semibold text-[var(--text-primary)]'
                      : isDedicatedView
                        ? 'font-semibold text-[var(--accent-primary)] hover:text-[var(--text-primary)]'
                        : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {isAnalystMenu && <BrainCircuit className="w-3.5 h-3.5 shrink-0" />}
                  {isBotMenu && <Bot className="w-3.5 h-3.5 shrink-0" />}
                  <span>{navItem.label}</span>
                  {isBotMenu && capitalBotState.running && (
                    <span
                      aria-label="Bot Modal Aktif"
                      className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0"
                    />
                  )}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-2 right-2 -bottom-[1px] h-[2px] rounded-full bg-[var(--accent-primary)]"
                    />
                  )}
                </a>
              );
            })}
          </nav>

          {/* Right Controls: Gaya Tampilan + Tablet Dedicated Menus + Login Google + Analisis AI CTA */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (activeDesktopNav === 'analis-ai') {
                  setActiveDesktopNav('grafik');
                  setMobileTab('chart');
                } else {
                  setActiveDesktopNav('analis-ai');
                  setMobileTab('quant_analyst');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              className={`hidden md:inline-flex lg:hidden items-center gap-1.5 px-2.5 h-9 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeDesktopNav === 'analis-ai'
                  ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface-alt)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40'
              }`}
            >
              <BrainCircuit className="w-3.5 h-3.5 shrink-0" />
              <span>{activeDesktopNav === 'analis-ai' ? 'Terminal' : 'Analis AI'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (activeDesktopNav === 'bot-modal') {
                  setActiveDesktopNav('grafik');
                  setMobileTab('chart');
                } else {
                  setActiveDesktopNav('bot-modal');
                  setMobileTab('bot_modal');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }}
              className={`hidden md:inline-flex lg:hidden items-center gap-1.5 px-2.5 h-9 rounded-xl text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeDesktopNav === 'bot-modal'
                  ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/40 text-[var(--accent-primary)]'
                  : 'bg-[var(--bg-surface-alt)] border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/40'
              }`}
            >
              <Bot className="w-3.5 h-3.5 shrink-0" />
              <span>{activeDesktopNav === 'bot-modal' ? 'Terminal' : 'Bot Modal'}</span>
              {capitalBotState.running && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              )}
            </button>

            <ThemeSwitcher theme={uiTheme} onChange={setUiTheme} />

            <GoogleD1AuthMenu
              user={authUser}
              oauthConfigured={oauthConfigured}
              d1Configured={d1Configured}
              syncState={syncState}
              syncBackend={syncBackend}
              lastSyncedAt={lastSyncedAt}
              syncError={syncError}
              syncCounts={{
                botModalPositions: capitalBotState.positions.length,
                botModalEquity: capitalBotMetrics.totalEquityUsdt,
                aiPositions: aiPositions.length,
                quantReports: quantAnalystHistory.length,
              }}
              onAuthChanged={refreshAuthStatus}
              onSyncNow={() => pushStateToCloudD1(true)}
              onPullNow={() => pullStateFromCloudD1({ forceApply: true, seedIfEmpty: false })}
            />

            <button
              type="button"
              onClick={() => {
                if (activeDesktopNav === 'bot-modal' || activeDesktopNav === 'analis-ai') {
                  setActiveDesktopNav('grafik');
                }
                runAiAnalysis('MANUAL');
                setMobileTab('ai_risk');
                setTimeout(() => {
                  document
                    .getElementById('strategi-ai')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }, 80);
              }}
              disabled={analyzing || candles.length < 20}
              className="btn-ai-cta px-2.5 sm:px-3.5 xl:px-4 h-9 sm:h-auto sm:py-2 sm:min-h-[38px] rounded-xl text-xs sm:text-[13px] inline-flex items-center gap-1.5 active:scale-[0.98] disabled:opacity-50 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="sm:hidden">{analyzing ? 'AI...' : 'AI'}</span>
              <span className="hidden sm:inline xl:hidden">
                {analyzing ? 'Menganalisis...' : 'Analisis AI'}
              </span>
              <span className="hidden xl:inline">
                {analyzing ? 'Menganalisis...' : 'Analisis AI Sekarang'}
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Trading Terminal Workspace */}
      <main className="relative z-10 flex-1 max-w-[1600px] w-full min-w-0 mx-auto px-3 sm:px-6 py-3.5 sm:py-4 space-y-3.5 sm:space-y-4">
        {/* Live Price Alert Notification Banner */}
        {recentAlertBanner && (
          <div className="theme-card flex items-center justify-between gap-3 px-3.5 sm:px-4 py-2.5 rounded-2xl border-amber-500/40 text-xs text-[var(--text-primary)]">
            <div className="flex items-center gap-2 min-w-0">
              <BellRing className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
              <span className="truncate sm:whitespace-normal">{recentAlertBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setRecentAlertBanner(null)}
              aria-label="Tutup notifikasi alert"
              className="p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Dedicated Menu: Analis AI Kuantitatif & Pembaca Chart (5 Bagian + Google Search) */}
        <div
          className={
            activeDesktopNav === 'analis-ai' || mobileTab === 'quant_analyst'
              ? activeDesktopNav === 'analis-ai' && mobileTab === 'quant_analyst'
                ? 'block'
                : activeDesktopNav === 'analis-ai'
                  ? 'hidden md:block'
                  : 'block md:hidden'
              : 'hidden'
          }
        >
          <QuantAnalystPanel
            activeSymbol={symbol}
            activeCategory={category}
            tickers={tickers}
            livePrices={livePricesMap}
            timezone={timezone}
            botModalRunning={capitalBotState.running}
            botModalCashUsdt={capitalBotState.cashBalanceUsdt}
            initialSymbolOverride={quantAnalystSymbolOverride}
            onClearSymbolOverride={() => setQuantAnalystSymbolOverride(null)}
            onApplyToBotModal={applyQuantAnalystReport}
            onReportGenerated={handleQuantReportGenerated}
            syncedHistory={quantAnalystHistory}
            onHistoryChange={setQuantAnalystHistory}
            onOpenBotModal={() => {
              setActiveDesktopNav('bot-modal');
              setMobileTab('bot_modal');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onInspectChart={(sym, cat) => {
              handleSelectPair(sym, cat);
              setActiveDesktopNav('grafik');
              setMobileTab('chart');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </div>

        {/* Dedicated Menu: Bot Modal Futures Otonom (1x Klik) */}
        <div
          className={
            activeDesktopNav === 'bot-modal' || mobileTab === 'bot_modal'
              ? activeDesktopNav === 'bot-modal' && mobileTab === 'bot_modal'
                ? 'block'
                : activeDesktopNav === 'bot-modal'
                  ? 'hidden md:block'
                  : 'block md:hidden'
              : 'hidden'
          }
        >
          <CapitalBotPanel
            botState={capitalBotState}
            metrics={capitalBotMetrics}
            scanning={capitalBotScanning}
            livePrices={livePricesMap}
            futuresCount={futuresTickersCount}
            timezone={timezone}
            onStartBot={startBotWithCapital}
            onStopBot={stopCapitalBot}
            onManualScan={runCapitalBotScan}
            onClosePosition={closeCapitalBotPosition}
            onResetWallet={resetCapitalBotWallet}
            onClearStrategyPlan={clearActiveStrategyPlan}
            onOpenQuantAnalyst={(sym) => {
              if (sym) setQuantAnalystSymbolOverride(sym);
              setActiveDesktopNav('analis-ai');
              setMobileTab('quant_analyst');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onInspectChart={(sym, cat) => {
              handleSelectPair(sym, cat);
              setActiveDesktopNav('grafik');
              setMobileTab('chart');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        </div>

        {/* Standard Terminal Sections (Hidden on desktop when dedicated Analis AI or Bot Modal menu is open) */}
        <div
          className={
            activeDesktopNav === 'bot-modal' || activeDesktopNav === 'analis-ai'
              ? 'md:hidden space-y-3.5 sm:space-y-4'
              : 'space-y-3.5 sm:space-y-4'
          }
        >
        {/* Market Pair, Watchlist & Real-Time WebSocket Ticker Strip (Hidden on mobile Arbitrase / Bot Modal / Analis AI tabs) */}
        <div
          className={
            mobileTab === 'arbitrase' || mobileTab === 'bot_modal' || mobileTab === 'quant_analyst'
              ? 'hidden md:block'
              : 'block'
          }
        >
          <MarketPairBar
            symbol={symbol}
            category={category}
            onSelectPair={handleSelectPair}
            tickers={tickers}
            optionTickers={optionTickers}
            watchlistKeys={watchlistKeys}
            onToggleWatchlist={handleToggleWatchlist}
            activeTicker={activeTicker}
            currentPrice={currentPrice}
            tickSize={instrument?.tickSize}
            wsStatus={wsStatus}
            marketError={marketError}
            onReload={reloadMarket}
            timezone={timezone}
            onTimezoneChange={setTimezone}
            onVisibleTickersChange={syncVisibleTickers}
          />
        </div>

        {/* Primary Focal Row: Interactive Multi-Pane Chart (Candle + RSI + MACD) + Orderbook */}
        <div
          id="grafik"
          className={`${
            mobileTab === 'chart' ? 'grid' : 'hidden md:grid'
          } grid-cols-1 xl:grid-cols-12 gap-4 items-stretch`}
        >
          <div className="xl:col-span-8">
            <CandlestickChart
              symbol={symbol}
              category={category}
              interval={interval}
              onIntervalChange={(iv) => {
                setInterval(iv);
                lastAnalyzedKeyRef.current = '';
              }}
              candles={candles}
              indicators={indicators}
              strategy={strategy}
              activeAiPosition={activeAiPositionForPair}
              currentPrice={currentPrice}
              tickSize={instrument?.tickSize}
              loading={loadingInitial}
              marketError={marketError}
              onReload={reloadMarket}
              timezone={timezone}
              onTimezoneChange={setTimezone}
              uiTheme={uiTheme}
            />
          </div>

          <div className="xl:col-span-4 relative">
            <div className="xl:absolute xl:inset-0">
              <OrderbookAndTrades
                orderbook={orderbook}
                trades={trades}
                takerFlow={takerFlow}
                lastPrice={currentPrice}
                tickSize={instrument?.tickSize}
                timezone={timezone}
                onSelectPrice={(price) => {
                  setSelectedOrderbookPrice((prev) => ({ price, seq: (prev?.seq ?? 0) + 1 }));
                  setMobileTab('ai_risk');
                }}
                strategy={strategy}
                onJumpToAi={() => {
                  setMobileTab('ai_risk');
                  setTimeout(() => {
                    document
                      .getElementById('strategi-ai')
                      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }, 60);
                }}
              />
            </div>
          </div>
        </div>

        {/* Bybit-Style Autonomous AI Entry Position & Self-Tracked PnL Scoreboard */}
        <div className={mobileTab === 'chart' || mobileTab === 'ai_risk' ? 'block' : 'hidden md:block'}>
          <AIPositionTrackerPanel
            aiPositions={aiPositions}
            currentSymbol={symbol}
            currentCategory={category}
            currentPrice={currentPrice}
            livePrices={livePricesMap}
            feeSchedule={feeSchedule}
            strategy={strategy}
            analyzing={analyzing}
            scanningAllCoins={scanningAllCoins}
            autoAiEntry={autoAiEntry}
            onToggleAutoAiEntry={() => setAutoAiEntry((v) => !v)}
            scanSummaryNote={scanSummaryNote}
            aiStakeUsdt={aiStakeUsdt}
            onChangeAiStakeUsdt={handleChangeAiStakeUsdt}
            aiLeverageMode={aiLeverageMode}
            onChangeAiLeverageMode={handleChangeAiLeverageMode}
            aiManualLeverage={aiManualLeverage}
            onChangeAiManualLeverage={handleChangeAiManualLeverage}
            maxLeverage={category === 'spot' ? 1 : instrument?.maxLeverage ?? 50}
            aiTpTarget={aiTpTarget}
            onChangeAiTpTarget={setAiTpTarget}
            tickSize={instrument?.tickSize}
            timezone={timezone}
            onCloseAiPosition={handleCloseAiPosition}
            onUnlockAndReanalyze={handleUnlockAndReanalyze}
            onScanAllCoinsForEntries={() => void handleScanAllCoinsForEntries({ isAuto: false })}
            onRemoveAiHistoryItem={handleRemoveAiHistoryItem}
            onClearAiHistory={handleClearAiHistory}
            onSelectPair={handleSelectPair}
          />
        </div>

        {/* Row 2: AI Multi-Timeframe Strategist + Risk Management & Price Alerts */}
        <div
          className={`${
            mobileTab === 'ai_risk' ? 'grid' : 'hidden md:grid'
          } grid-cols-1 lg:grid-cols-12 gap-3 sm:gap-4 items-start`}
        >
          <div id="strategi-ai" className="lg:col-span-7 space-y-3 sm:space-y-4">
            <AIStrategyPanel
              strategy={strategy}
              mtfSummaries={mtfSummaries}
              analyzing={analyzing}
              error={aiError}
              autoAnalyze={autoAnalyze}
              onToggleAutoAnalyze={() => setAutoAnalyze((v) => !v)}
              onRunManualAnalysis={() => runAiAnalysis('MANUAL')}
              onApplyToRiskCalculator={handleApplyStrategyToRisk}
              onCreateAlertsFromStrategy={handleCreateAlertsFromStrategy}
              currentPrice={currentPrice}
              tickSize={instrument?.tickSize}
              timezone={timezone}
              aiStakeUsdt={aiStakeUsdt}
              aiLeverageMode={aiLeverageMode}
              aiManualLeverage={aiManualLeverage}
              maxLeverage={category === 'spot' ? 1 : instrument?.maxLeverage ?? 50}
              feeSchedule={feeSchedule}
            />

            <PriceAlertsPanel
              symbol={symbol}
              category={category}
              currentPrice={currentPrice}
              tickSize={instrument?.tickSize}
              alerts={alerts}
              soundEnabled={soundEnabled}
              timezone={timezone}
              onToggleSound={() => setSoundEnabled((v) => !v)}
              onTestSound={() => playAlertChime('TARGET')}
              onAddAlert={handleAddAlert}
              onDeleteAlert={(id) => setAlerts((prev) => prev.filter((a) => a.id !== id))}
              onClearTriggered={() => setAlerts((prev) => prev.filter((a) => !a.triggered))}
            />
          </div>

          <div id="manajemen-risiko" className="lg:col-span-5">
            <RiskManagementPanel
              symbol={symbol}
              category={category}
              currentPrice={currentPrice}
              instrument={instrument}
              feeSchedule={feeSchedule}
              strategy={strategy}
              syncedStrategySignal={syncedStrategySignal}
              externalEntryPrice={selectedOrderbookPrice}
              activeMarginUsedUsdt={activeMarginUsedUsdt}
              onOpenPaperPosition={handleOpenPaperPosition}
            />
          </div>
        </div>

        {/* Row 2.5: Multi-Exchange Public API Arbitrage Scanner & Token Network Fee Inspector */}
        <div
          id="arbitrase"
          className={mobileTab === 'arbitrase' ? 'block' : 'hidden md:block'}
        >
          <ArbitragePanel activeSymbol={symbol} onSelectPair={handleSelectPair} />
        </div>

        {/* Row 3: Real-Time Market Screener & AI Opportunity Scanner (All Bybit Instruments) */}
        <div
          id="screener-pasar"
          className={mobileTab === 'market' ? 'block' : 'hidden md:block'}
        >
          <MarketScreenerPanel
            tickers={tickers}
            optionTickers={optionTickers}
            activeSymbol={symbol}
            activeCategory={category}
            watchlistKeys={watchlistKeys}
            onToggleWatchlist={handleToggleWatchlist}
            onSelectPair={handleSelectPair}
            onVisibleTickersChange={syncVisibleTickers}
          />
        </div>

        {/* Row 4: Historical Strategy Backtest + Live Paper Journal */}
        <div
          id="backtest-jurnal"
          className={`${
            mobileTab === 'journal' ? 'block' : 'hidden md:block'
          } space-y-3 sm:space-y-4`}
        >
          <BacktestPanel
            symbol={symbol}
            category={category}
            interval={interval}
            liveCandles={candles}
            tickSize={instrument?.tickSize}
          />

          <PaperPositionsPanel
            positions={paperPositions}
            livePrices={livePricesMap}
            currentSymbol={symbol}
            currentPrice={currentPrice}
            timezone={timezone}
            onCancelPendingOrder={handleCancelPendingOrder}
            onClosePosition={handleClosePosition}
            onRemovePosition={handleRemovePosition}
            onClearHistory={handleClearHistory}
          />
        </div>
        </div>
      </main>

      {/* Clean Minimal Footer */}
      <footer className="relative z-10 w-full border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 pt-5 pb-24 md:pb-6 mt-6 backdrop-blur-xl">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <span className="font-display font-bold text-sm text-[var(--text-primary)]">
                Trade<span className="text-[var(--accent-primary)]">BOT</span>
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span>Terminal Trading AI Real-Time Multi-Exchange &amp; Manajemen Risiko</span>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[var(--text-secondary)]">
              {(
                [
                  { id: 'grafik', tab: 'chart', label: 'Grafik' },
                  { id: 'analis-ai', tab: 'quant_analyst', label: 'Analis AI' },
                  { id: 'bot-modal', tab: 'bot_modal', label: 'Bot Modal' },
                  { id: 'arbitrase', tab: 'arbitrase', label: 'Arbitrase' },
                  { id: 'screener-pasar', tab: 'market', label: 'Screener' },
                  { id: 'manajemen-risiko', tab: 'ai_risk', label: 'Risiko' },
                  { id: 'backtest-jurnal', tab: 'journal', label: 'Jurnal' },
                ] as const
              ).map((link) => (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  onClick={(e) => {
                    if (link.id === 'bot-modal' || link.id === 'analis-ai') {
                      e.preventDefault();
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }
                    setActiveDesktopNav(link.id);
                    setMobileTab(link.tab);
                  }}
                  className="hover:text-[var(--text-primary)] transition-colors"
                >
                  {link.label}
                </a>
              ))}
            </div>
          </div>

          <div className="pt-3 border-t border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-[11px] text-[var(--text-muted)]">
            <span>
              Analisis AI, pemindai arbitrase, dan backtest bersifat edukatif serta alat bantu manajemen risiko — bukan saran finansial.
            </span>
            <span className="shrink-0">© {new Date().getFullYear()} TradeBOT</span>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Thumb-Zone Bottom Navigation (< 15% Viewport Height) */}
      <nav
        aria-label="Navigasi Mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 w-full bg-[var(--bg-surface)]/95 backdrop-blur-xl border-t border-[var(--border-subtle)] pb-safe shadow-[0_-8px_24px_rgba(0,0,0,0.22)]"
      >
        <div className="grid grid-cols-7 h-[58px] px-0.5">
          {(
            [
              { id: 'chart', label: 'Grafik', icon: BarChart3, badge: 0, activeDot: false },
              { id: 'quant_analyst', label: 'Analis', icon: BrainCircuit, badge: 0, activeDot: false },
              {
                id: 'bot_modal',
                label: 'Bot',
                icon: Bot,
                badge: capitalBotMetrics.activePositions.length,
                activeDot: capitalBotState.running,
              },
              { id: 'ai_risk', label: 'Risiko', icon: SlidersHorizontal, badge: 0, activeDot: false },
              { id: 'arbitrase', label: 'Arb', icon: ArrowLeftRight, badge: 0, activeDot: false },
              { id: 'market', label: 'Pasar', icon: Compass, badge: 0, activeDot: false },
              { id: 'journal', label: 'Jurnal', icon: BookOpen, badge: openPositionsCount, activeDot: false },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMobileTab(item.id);
                  if (item.id === 'bot_modal') {
                    setActiveDesktopNav('bot-modal');
                  } else if (item.id === 'quant_analyst') {
                    setActiveDesktopNav('analis-ai');
                  } else if (activeDesktopNav === 'bot-modal' || activeDesktopNav === 'analis-ai') {
                    setActiveDesktopNav('grafik');
                  }
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`relative flex flex-col items-center justify-center gap-1 min-w-0 transition-colors cursor-pointer ${
                  active
                    ? 'text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-[2.5px] rounded-full bg-[var(--accent-primary)]"
                  />
                )}
                <span className="relative">
                  <Icon className="w-[17px] h-[17px]" strokeWidth={active ? 2.3 : 1.9} />
                  {item.badge > 0 ? (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[14px] h-[14px] px-1 rounded-full bg-[var(--accent-primary)] text-slate-950 text-[8.5px] font-bold flex items-center justify-center leading-none">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  ) : item.activeDot ? (
                    <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--bull-color)]" />
                  ) : null}
                </span>
                <span className="text-[9.5px] leading-none font-medium whitespace-nowrap truncate max-w-full px-0.5">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
