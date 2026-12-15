import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Check,
  ClipboardCopy,
  Clock,
  ExternalLink,
  Globe,
  ImagePlus,
  Layers,
  PauseCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  BybitCategory,
  QuantAnalystReport,
  QuantMarketCondition,
  TickerInfo,
} from '../types/trading';
import { formatPrice } from '../utils/indicators';
import { formatDateTimeInZone } from '../utils/timezone';

const HISTORY_STORAGE_KEY = 'tradebot_quant_analyst_history_v1';
const MAX_HISTORY_ITEMS = 8;

interface QuantAnalystPanelProps {
  activeSymbol: string;
  activeCategory: BybitCategory;
  tickers: TickerInfo[];
  livePrices: Record<string, number>;
  timezone: string;
  botModalRunning: boolean;
  botModalCashUsdt: number;
  initialSymbolOverride?: string | null;
  onClearSymbolOverride?: () => void;
  onApplyToBotModal: (
    report: QuantAnalystReport
  ) => Promise<{ ok: boolean; mode: 'EXECUTED' | 'PAUSED_WAIT' | 'PLAN_ONLY'; message: string }>;
  onReportGenerated?: (report: QuantAnalystReport) => void;
  syncedHistory?: QuantAnalystReport[];
  onHistoryChange?: (items: QuantAnalystReport[]) => void;
  onOpenBotModal: () => void;
  onInspectChart: (symbol: string, category: BybitCategory) => void;
}

interface AttachedChartImage {
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  width: number;
  height: number;
  name: string;
}

const MARKET_CONDITION_LABELS: Record<QuantMarketCondition, string> = {
  UPTREND: 'Uptrend',
  DOWNTREND: 'Downtrend',
  SIDEWAYS_RANGING: 'Sideways / Ranging',
  EXTREME_VOLATILITY: 'Volatilitas Ekstrem',
};

const SENTIMENT_LABELS: Record<'BULLISH' | 'BEARISH' | 'NEUTRAL', string> = {
  BULLISH: 'Bullish',
  BEARISH: 'Bearish',
  NEUTRAL: 'Netral',
};

function loadHistory(): QuantAnalystReport[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_HISTORY_ITEMS) : [];
  } catch {
    return [];
  }
}

async function compressChartImageFile(file: File): Promise<AttachedChartImage> {
  const allowed = ['image/png', 'image/jpeg', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Format gambar harus PNG, JPG, atau WebP.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Ukuran file gambar terlalu besar (maksimal 15 MB).');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar chart.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('File gambar tidak dapat dimuat.'));
    el.src = rawDataUrl;
  });

  const maxEdge = 1400;
  let targetW = img.naturalWidth || img.width;
  let targetH = img.naturalHeight || img.height;
  if (targetW > maxEdge || targetH > maxEdge) {
    const scale = maxEdge / Math.max(targetW, targetH);
    targetW = Math.max(1, Math.round(targetW * scale));
    targetH = Math.max(1, Math.round(targetH * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const base64Only = rawDataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    return {
      dataUrl: rawDataUrl,
      base64: base64Only,
      mimeType: (file.type as 'image/png' | 'image/jpeg' | 'image/webp') || 'image/jpeg',
      width: targetW,
      height: targetH,
      name: file.name || 'chart.png',
    };
  }

  ctx.drawImage(img, 0, 0, targetW, targetH);
  const outMime: 'image/jpeg' | 'image/png' = file.type === 'image/png' && file.size < 450_000 ? 'image/png' : 'image/jpeg';
  const outDataUrl = canvas.toDataURL(outMime, outMime === 'image/jpeg' ? 0.86 : undefined);
  const base64 = outDataUrl.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');

  return {
    dataUrl: outDataUrl,
    base64,
    mimeType: outMime,
    width: targetW,
    height: targetH,
    name: file.name || 'chart-clipboard.jpg',
  };
}

function buildCopyableReportText(report: QuantAnalystReport): string {
  const lines: string[] = [
    `ANALISIS KUANTITATIF TRADEBOT — ${report.symbol} (${report.category === 'spot' ? 'Spot' : 'Futures'})`,
    `Harga Saat Ini: ${report.currentPrice > 0 ? formatPrice(report.currentPrice) : 'N/A'} (${report.priceSource})`,
    '',
    '1. BERITA GLOBAL & SENTIMEN MAKRO (24–72 JAM TERAKHIR)',
    ...report.macroNews.map((n) => `- [Makro] ${n}`),
    ...report.coinNews.map((n) => `- [${report.symbol}] ${n}`),
    `- Skor Sentimen: ${SENTIMENT_LABELS[report.sentiment]} — ${report.sentimentReason}`,
    '',
    '2. ANALISIS TEKNIKAL & STRUKTUR PASAR',
    `- Kondisi Pasar: ${MARKET_CONDITION_LABELS[report.marketCondition]}`,
    `- Struktur: ${report.marketStructureSummary}`,
    ...report.keyLevels.map(
      (lvl) =>
        `- ${lvl.timeframe}: Support ${lvl.support ? formatPrice(lvl.support) : '-'} | Resistance ${lvl.resistance ? formatPrice(lvl.resistance) : '-'} (${lvl.note})`
    ),
    '',
    '3. REKOMENDASI JENIS BOT AI & STRATEGI EKSEKUSI',
    `- Metode Terbaik: ${report.recommendedBotLabel}`,
    `- Alasan: ${report.botRationale}`,
  ];

  if (report.gridParams) {
    lines.push(
      `- Parameter Grid: Bawah ${formatPrice(report.gridParams.lowerPrice)} – Atas ${formatPrice(report.gridParams.upperPrice)} · ${report.gridParams.gridCount} Grid`
    );
  }
  if (report.dcaParams) {
    lines.push(
      `- Parameter DCA: Jarak Beli ${report.dcaParams.stepPct}% · ${report.dcaParams.safetyOrders} Safety Order · Batas Aman -${report.dcaParams.maxDropLimitPct}%`
    );
  }

  lines.push(
    '',
    '4. SKENARIO TRADING',
    `- Bias Utama: ${report.bias}`,
    `- Zona Entry: ${
      report.entryZoneLow && report.entryZoneHigh
        ? `${formatPrice(report.entryZoneLow)} – ${formatPrice(report.entryZoneHigh)}`
        : 'Tunggu Konfirmasi (WAIT)'
    }`,
    `- Target Profit: TP1 ${report.tp1 ? formatPrice(report.tp1) : '-'} | TP2 ${report.tp2 ? formatPrice(report.tp2) : '-'}`,
    `- Stop Loss / Stop Bot: ${report.stopLoss ? formatPrice(report.stopLoss) : '-'}`,
    `- Risk/Reward Ratio: ${report.riskRewardLabel}`,
    `- Saran Leverage: ${
      report.bias === 'WAIT' || report.category === 'spot'
        ? '1x (Spot / Tahan Posisi)'
        : `${report.suggestedLeverageMin}x–${report.suggestedLeverageMax}x (${report.leverageNote})`
    }`,
    '',
    '5. INVALIDASI & PERINGATAN RISIKO',
    ...report.invalidationConditions.map((c) => `- [Invalidasi] ${c}`),
    ...report.riskWarnings.map((w) => `- [Risiko] ${w}`)
  );

  return lines.join('\n');
}

function formatCompactUsd(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 'N/A';
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`;
  return `$${value.toFixed(0)}`;
}

function buildAiPromptExport(report: QuantAnalystReport): string {
  const changeStr =
    typeof report.change24hPct === 'number' && Number.isFinite(report.change24hPct)
      ? `${report.change24hPct >= 0 ? '+' : ''}${report.change24hPct.toFixed(2)}%`
      : 'N/A';
  const volStr = formatCompactUsd(report.volume24hUsd);

  const levelLines = report.keyLevels.map((lvl) => {
    const parts = [
      `${lvl.timeframe}:`,
      lvl.trend ? `Tren ${lvl.trend}` : null,
      typeof lvl.ema20 === 'number' && lvl.ema20 > 0 ? `EMA20=${formatPrice(lvl.ema20)}` : null,
      typeof lvl.ema50 === 'number' && lvl.ema50 > 0 ? `EMA50=${formatPrice(lvl.ema50)}` : null,
      typeof lvl.rsi14 === 'number' ? `RSI14=${lvl.rsi14.toFixed(1)}` : null,
      typeof lvl.atr14 === 'number' && lvl.atr14 > 0
        ? `ATR14=${formatPrice(lvl.atr14)}${typeof lvl.atrPct === 'number' ? ` (${lvl.atrPct.toFixed(2)}%)` : ''}`
        : null,
      `Support=${lvl.support ? formatPrice(lvl.support) : 'N/A'}`,
      `Resistance=${lvl.resistance ? formatPrice(lvl.resistance) : 'N/A'}`,
    ].filter(Boolean);
    return `- ${parts.join(' | ')}`;
  });

  const newsLines = [
    ...report.macroNews.map((n) => `- [Makro] ${n}`),
    ...report.coinNews.map((n) => `- [${report.symbol}] ${n}`),
  ];

  const sourceLines = report.sources.slice(0, 5).map(
    (s) => `- ${s.title || s.domain} (${s.domain}${s.publishedAt ? ` · ${s.publishedAt}` : ''}) ${s.url}`
  );

  const lines: string[] = [
    'Kamu adalah Senior Crypto Quantitative Analyst, Macroeconomist, & Algorithmic Trading Strategist.',
    'Analisis data pasar LIVE, indikator teknikal, dan berita RSS terbaru di bawah ini secara objektif. Terapkan Risk Management ketat (minimal Risk/Reward 1:2) dan sarankan WAIT & SEE bila pasar terlalu berisiko.',
    '',
    '=== DATA PASAR REAL-TIME (TERVERIFIKASI) ===',
    `- Pair / Pasar: ${report.symbol} (${report.category === 'spot' ? 'Spot' : 'Perpetual Futures'})`,
    `- Harga Live: ${report.currentPrice > 0 ? `$${formatPrice(report.currentPrice)}` : 'N/A'} (Sumber: ${report.priceSource})`,
    `- Perubahan 24 Jam: ${changeStr}`,
    `- Volume 24 Jam: ${volStr}`,
    `- Kondisi Pasar Lokal: ${MARKET_CONDITION_LABELS[report.marketCondition]}`,
    '',
    '=== INDIKATOR TEKNIKAL KUANTITATIF (EMA 20/50, RSI 14, ATR 14, SWING S/R) ===',
    ...levelLines,
    `- Ringkasan Struktur: ${report.marketStructureSummary}`,
    '',
    '=== BERITA GLOBAL & SENTIMEN RSS (24–72 JAM TERAKHIR) ===',
    `- Skor Sentimen Lokal: ${SENTIMENT_LABELS[report.sentiment]}${
      typeof report.sentimentScoreNum === 'number'
        ? ` (${report.sentimentScoreNum >= 0 ? '+' : ''}${report.sentimentScoreNum})`
        : ''
    }`,
    `- Alasan Sentimen: ${report.sentimentReason}`,
    ...newsLines,
    ...(sourceLines.length > 0 ? ['', 'Sumber Berita:', ...sourceLines] : []),
    '',
    '=== REKOMENDASI BOT & SKENARIO AWAL (MESIN LOKAL TRADEBOT) ===',
    `- Rekomendasi Bot: ${report.recommendedBotLabel} (Bias: ${report.bias})`,
    `- Zona Entry: ${
      report.entryZoneLow && report.entryZoneHigh
        ? `$${formatPrice(report.entryZoneLow)} – $${formatPrice(report.entryZoneHigh)}`
        : 'WAIT & SEE'
    }`,
    `- TP1: ${report.tp1 ? `$${formatPrice(report.tp1)}` : '-'} | TP2: ${report.tp2 ? `$${formatPrice(report.tp2)}` : '-'} | SL: ${report.stopLoss ? `$${formatPrice(report.stopLoss)}` : '-'}`,
    `- Risk/Reward: ${report.riskRewardLabel} | Saran Leverage: ${
      report.bias === 'WAIT' || report.category === 'spot'
        ? '1x (Spot / Tahan)'
        : `${report.suggestedLeverageMin}x–${report.suggestedLeverageMax}x`
    }`,
  ];

  if (report.gridParams) {
    lines.push(
      `- Parameter Grid Bot: Bawah $${formatPrice(report.gridParams.lowerPrice)} – Atas $${formatPrice(report.gridParams.upperPrice)} (${report.gridParams.gridCount} Grid)`
    );
  }
  if (report.dcaParams) {
    lines.push(
      `- Parameter DCA Bot: Jarak Beli ${report.dcaParams.stepPct}% · ${report.dcaParams.safetyOrders} Safety Order · Batas Aman -${report.dcaParams.maxDropLimitPct}%`
    );
  }
  if (report.userFocusNote) {
    lines.push('', `=== CATATAN FOKUS USER ===`, report.userFocusNote);
  }
  if (report.hasChartImage) {
    lines.push(
      '',
      '(Catatan: Saya juga melampirkan tangkapan layar chart. Jika gambar chart ikut saya tempelkan di chat ini, prioritaskan pembacaan struktur harga dari gambar chart tersebut.)'
    );
  }

  lines.push(
    '',
    '=== PERMINTAAN ANALISIS ===',
    'Validasi dan pertajam skenario di atas dalam 5 bagian: (1) Berita Global & Sentimen, (2) Struktur Teknikal & Level Kunci, (3) Rekomendasi Jenis Bot AI terbaik (Grid / DCA / Sniper / Trend Following / Wait & See), (4) Skenario Entry/TP1/TP2/SL/Leverage dengan R:R >= 1:2, dan (5) Invalidasi & Peringatan Risiko.'
  );

  return lines.join('\n');
}

export function QuantAnalystPanel({
  activeSymbol,
  activeCategory,
  tickers,
  livePrices,
  timezone,
  botModalRunning,
  botModalCashUsdt,
  initialSymbolOverride,
  onClearSymbolOverride,
  onApplyToBotModal,
  onReportGenerated,
  syncedHistory,
  onHistoryChange,
  onOpenBotModal,
  onInspectChart,
}: QuantAnalystPanelProps) {
  const [selectedSymbol, setSelectedSymbol] = useState<string>(activeSymbol || 'BTCUSDT');
  const [selectedCategory, setSelectedCategory] = useState<'linear' | 'spot'>(
    activeCategory === 'spot' ? 'spot' : 'linear'
  );
  const [coinSearch, setCoinSearch] = useState<string>('');
  const [showCoinList, setShowCoinList] = useState<boolean>(false);
  const [userNotes, setUserNotes] = useState<string>('');
  const [attachedChart, setAttachedChart] = useState<AttachedChartImage | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [history, setHistory] = useState<QuantAnalystReport[]>(() =>
    syncedHistory && syncedHistory.length > 0 ? syncedHistory.slice(0, MAX_HISTORY_ITEMS) : loadHistory()
  );
  const [currentReport, setCurrentReport] = useState<QuantAnalystReport | null>(
    () => (syncedHistory && syncedHistory.length > 0 ? syncedHistory[0] : loadHistory()[0]) ?? null
  );

  const [applyingBot, setApplyingBot] = useState<boolean>(false);
  const [applyFeedback, setApplyFeedback] = useState<{
    ok: boolean;
    mode: 'EXECUTED' | 'PAUSED_WAIT' | 'PLAN_ONLY';
    message: string;
  } | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [copiedAiPrompt, setCopiedAiPrompt] = useState<boolean>(false);
  const [liveQuote, setLiveQuote] = useState<{
    symbol: string;
    price: number;
    change24hPct: number | null;
    volume24hUsd: number | null;
    source: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  // Sync external symbol override (e.g. clicking "Buka Analis AI" from Bot Modal)
  useEffect(() => {
    if (initialSymbolOverride) {
      setSelectedSymbol(initialSymbolOverride);
      onClearSymbolOverride?.();
    }
  }, [initialSymbolOverride, onClearSymbolOverride]);

  // Sync Cloud-hydrated history into panel state whenever parent updates it
  useEffect(() => {
    if (!Array.isArray(syncedHistory)) return;
    const next = syncedHistory.slice(0, MAX_HISTORY_ITEMS);
    setHistory((prev) => {
      const sameLength = prev.length === next.length;
      const sameIds = sameLength && prev.every((item, idx) => item.id === next[idx]?.id);
      return sameIds ? prev : next;
    });
    setCurrentReport((prev) => {
      if (prev && next.some((item) => item.id === prev.id)) return prev;
      return next[0] ?? null;
    });
  }, [syncedHistory]);

  // Persist analysis history cleanly
  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(history.slice(0, MAX_HISTORY_ITEMS)));
    } catch {
      // ignore storage quota errors
    }
  }, [history]);

  // Close coin dropdown on outside click
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setShowCoinList(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleImageFile = useCallback(async (file: File) => {
    setImageError(null);
    try {
      const processed = await compressChartImageFile(file);
      setAttachedChart(processed);
    } catch (err: any) {
      setImageError(err?.message || 'Gagal memproses gambar chart.');
    }
  }, []);

  // Support direct Ctrl+V / Cmd+V screenshot paste anywhere while panel is mounted
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [handleImageFile]);

  const filteredTickers = useMemo(() => {
    const q = coinSearch.trim().toUpperCase();
    const list = tickers
      .filter((t) => t.category === selectedCategory && t.lastPrice > 0)
      .sort((a, b) => b.turnover24h - a.turnover24h);
    if (!q) return list.slice(0, 24);
    return list
      .filter((t) => t.symbol.includes(q) || t.baseCoin.includes(q))
      .slice(0, 24);
  }, [tickers, selectedCategory, coinSearch]);

  const normalizedSelectedSymbol = useMemo(() => {
    const clean = selectedSymbol.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!clean) return '';
    return clean.endsWith('USDT') || clean.endsWith('USD') || clean.endsWith('USDC')
      ? clean
      : `${clean}USDT`;
  }, [selectedSymbol]);

  // Keep coin input price continuously synced with live Binance/Bybit/CoinGecko public API
  useEffect(() => {
    const clean = normalizedSelectedSymbol;
    if (clean.length < 4) return;
    let cancelled = false;

    const fetchQuote = async () => {
      try {
        const res = await fetch(
          `/api/market/live-quote?symbol=${encodeURIComponent(clean)}&category=${selectedCategory}`
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && data?.ok && Number(data.price) > 0) {
          setLiveQuote({
            symbol: String(data.symbol || clean),
            price: Number(data.price),
            change24hPct:
              typeof data.change24hPct === 'number' && Number.isFinite(data.change24hPct)
                ? data.change24hPct
                : null,
            volume24hUsd:
              typeof data.volume24hUsd === 'number' && Number.isFinite(data.volume24hUsd)
                ? data.volume24hUsd
                : null,
            source: String(data.source || 'Live Public API'),
          });
        }
      } catch {
        // silently fall back to websocket / ticker feed
      }
    };

    const debounceTimer = window.setTimeout(() => {
      void fetchQuote();
    }, 220);
    const intervalId = window.setInterval(() => {
      void fetchQuote();
    }, 12_000);

    return () => {
      cancelled = true;
      window.clearTimeout(debounceTimer);
      window.clearInterval(intervalId);
    };
  }, [normalizedSelectedSymbol, selectedCategory]);

  const selectedLivePrice = useMemo(() => {
    const direct =
      livePrices[`${selectedCategory}:${normalizedSelectedSymbol}`] ||
      livePrices[`${selectedCategory}:${selectedSymbol}`];
    if (direct && direct > 0) return direct;
    if (
      liveQuote &&
      (liveQuote.symbol === normalizedSelectedSymbol || liveQuote.symbol === selectedSymbol) &&
      liveQuote.price > 0
    ) {
      return liveQuote.price;
    }
    const found = tickers.find(
      (t) =>
        (t.symbol === normalizedSelectedSymbol || t.symbol === selectedSymbol) &&
        t.category === selectedCategory
    );
    return found?.lastPrice || 0;
  }, [livePrices, liveQuote, tickers, selectedCategory, selectedSymbol, normalizedSelectedSymbol]);

  const selectedChange24h = useMemo(() => {
    if (
      liveQuote &&
      (liveQuote.symbol === normalizedSelectedSymbol || liveQuote.symbol === selectedSymbol) &&
      typeof liveQuote.change24hPct === 'number'
    ) {
      return liveQuote.change24hPct;
    }
    const found = tickers.find(
      (t) =>
        (t.symbol === normalizedSelectedSymbol || t.symbol === selectedSymbol) &&
        t.category === selectedCategory
    );
    return typeof found?.price24hPcnt === 'number' ? found.price24hPcnt : null;
  }, [liveQuote, tickers, selectedCategory, selectedSymbol, normalizedSelectedSymbol]);

  const runAnalysis = useCallback(async () => {
    const cleanSymbol = selectedSymbol.trim().toUpperCase().replace(/[^A-Z0-9/-]/g, '');
    if (!cleanSymbol) {
      setErrorMsg('Pilih atau ketik simbol koin terlebih dahulu (contoh: BTCUSDT atau SOL).');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setApplyFeedback(null);

    try {
      const res = await fetch('/api/ai/quant-analyst', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: cleanSymbol,
          category: selectedCategory,
          userNotes: userNotes.trim(),
          clientPrice: selectedLivePrice,
          hasChartImage: Boolean(attachedChart),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data?.report) {
        throw new Error(
          data?.error || `Permintaan analisis gagal (HTTP ${res.status}). Coba beberapa saat lagi.`
        );
      }

      const nextReport = data.report as QuantAnalystReport;
      setCurrentReport(nextReport);
      onReportGenerated?.(nextReport);
      if (nextReport.currentPrice > 0) {
        setLiveQuote({
          symbol: nextReport.symbol,
          price: nextReport.currentPrice,
          change24hPct:
            typeof nextReport.change24hPct === 'number' ? nextReport.change24hPct : null,
          volume24hUsd:
            typeof nextReport.volume24hUsd === 'number' ? nextReport.volume24hUsd : null,
          source: nextReport.priceSource,
        });
      }
      setHistory((prev) => {
        const updated = [nextReport, ...prev.filter((r) => r.id !== nextReport.id)].slice(
          0,
          MAX_HISTORY_ITEMS
        );
        onHistoryChange?.(updated);
        return updated;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Gagal menjalankan analisis kuantitatif pasar.');
    } finally {
      setLoading(false);
    }
  }, [selectedSymbol, selectedCategory, userNotes, selectedLivePrice, attachedChart, onReportGenerated, onHistoryChange]);

  const handleApplyToBot = useCallback(async () => {
    if (!currentReport || applyingBot) return;
    setApplyingBot(true);
    setApplyFeedback(null);
    try {
      const result = await onApplyToBotModal(currentReport);
      setApplyFeedback(result);
    } catch (err: any) {
      setApplyFeedback({
        ok: false,
        mode: 'PLAN_ONLY',
        message: err?.message || 'Gagal menerapkan strategi ke Bot Modal.',
      });
    } finally {
      setApplyingBot(false);
    }
  }, [currentReport, applyingBot, onApplyToBotModal]);

  const handleCopyReport = useCallback(async () => {
    if (!currentReport) return;
    try {
      await navigator.clipboard.writeText(buildCopyableReportText(currentReport));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard fallback ignored silently
    }
  }, [currentReport]);

  const handleCopyAiPrompt = useCallback(async () => {
    if (!currentReport) return;
    try {
      await navigator.clipboard.writeText(buildAiPromptExport(currentReport));
      setCopiedAiPrompt(true);
      setTimeout(() => setCopiedAiPrompt(false), 2200);
    } catch {
      // clipboard fallback ignored silently
    }
  }, [currentReport]);

  return (
    <section
      id="analis-ai"
      aria-label="Analis AI Kuantitatif & Strategi Bot"
      className="space-y-4 pb-4"
    >
      {/* Top Command Header */}
      <div className="theme-card rounded-2xl p-4 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <h1 className="font-display font-bold text-lg sm:text-xl text-[var(--text-primary)] tracking-tight">
              Analis Kuantitatif &amp; Strategi Bot AI
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
              <span>Data Pasar Live (Binance / Bybit / CoinGecko)</span>
              <span aria-hidden="true">·</span>
              <span>Indikator EMA, RSI &amp; ATR Lokal</span>
              <span aria-hidden="true">·</span>
              <span>RSS Berita Global 24–72 Jam</span>
              <span aria-hidden="true">·</span>
              <span>Tanpa API Key</span>
            </div>
            <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed pt-1">
              Pilih koin dari pasar live (opsional simpan gambar chart di pratinjau lewat unggah atau <kbd className="font-mono-num text-[11px] text-[var(--text-primary)]">Ctrl+V</kbd>). Mesin kuantitatif menghitung EMA 20/50, RSI 14, ATR 14, Swing S/R, dan sentimen RSS berita secara otomatis untuk memilih strategi bot paling aman (R:R minimal 1:2).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)] shrink-0 lg:text-right">
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">Status Bot Modal</div>
              <div className="font-mono-num font-semibold text-[var(--text-primary)]">
                {botModalRunning ? 'Aktif Berjalan' : 'Siap / Dijeda'} · Kas ${botModalCashUsdt.toFixed(2)}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenBotModal}
              className="px-3.5 py-2 min-h-[40px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Bot className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
              <span>Buka Bot Modal</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left Column (4 cols): Coin Picker, Chart Upload/Paste & Recent History */}
        <div className="lg:col-span-4 space-y-4">
          <div className="theme-card rounded-2xl p-4 sm:p-5 space-y-4">
            {/* Market Category Segmented Control */}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--text-primary)]">
                Target Koin &amp; Pasar
              </span>
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)]">
                {(['linear', 'spot'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      selectedCategory === cat
                        ? 'bg-[var(--accent-primary)] text-slate-950'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {cat === 'linear' ? 'Futures' : 'Spot'}
                  </button>
                ))}
              </div>
            </div>

            {/* Searchable Coin Selector */}
            <div ref={searchWrapRef} className="relative space-y-2">
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={showCoinList ? coinSearch : selectedSymbol}
                  onFocus={() => {
                    setCoinSearch('');
                    setShowCoinList(true);
                  }}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setCoinSearch(val);
                    if (val.trim()) setSelectedSymbol(val.trim());
                    setShowCoinList(true);
                  }}
                  placeholder="Cari koin (misal BTCUSDT, SOL, ETH)..."
                  className="w-full pl-9 pr-36 py-2.5 min-h-[44px] rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-sm font-mono-num font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)]"
                />
                {selectedLivePrice > 0 && !showCoinList && (
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5 text-xs font-mono-num pointer-events-none">
                    <span className="text-[var(--text-primary)] font-semibold">
                      ${formatPrice(selectedLivePrice)}
                    </span>
                    {selectedChange24h !== null && (
                      <span
                        className={
                          selectedChange24h >= 0
                            ? 'text-[var(--bull-color)] text-[11px]'
                            : 'text-[var(--bear-color)] text-[11px]'
                        }
                      >
                        {selectedChange24h >= 0 ? '+' : ''}
                        {selectedChange24h.toFixed(1)}%
                      </span>
                    )}
                  </span>
                )}
              </div>

              {showCoinList && (
                <div className="absolute left-0 right-0 top-[48px] z-30 max-h-60 overflow-y-auto rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-xl divide-y divide-[var(--border-subtle)]">
                  {coinSearch.trim().length >= 2 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSymbol(coinSearch.trim().toUpperCase());
                        setShowCoinList(false);
                      }}
                      className="w-full px-3 py-2.5 text-left text-xs text-[var(--accent-primary)] hover:bg-[var(--bg-surface-elevated)] flex items-center justify-between cursor-pointer"
                    >
                      <span>Analisis simbol kustom: {coinSearch.trim().toUpperCase()}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {filteredTickers.map((t) => (
                    <button
                      key={`${t.category}:${t.symbol}`}
                      type="button"
                      onClick={() => {
                        setSelectedSymbol(t.symbol);
                        setShowCoinList(false);
                      }}
                      className="w-full px-3 py-2 text-left hover:bg-[var(--bg-surface-elevated)] flex items-center justify-between gap-2 text-xs cursor-pointer"
                    >
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        {t.symbol}
                      </span>
                      <span className="flex items-center gap-2 font-mono-num">
                        <span className="text-[var(--text-secondary)]">
                          ${formatPrice(t.lastPrice)}
                        </span>
                        <span
                          className={
                            t.price24hPcnt >= 0
                              ? 'text-[var(--bull-color)]'
                              : 'text-[var(--bear-color)]'
                          }
                        >
                          {t.price24hPcnt >= 0 ? '+' : ''}
                          {t.price24hPcnt.toFixed(2)}%
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}

              {/* Quick Pick Row */}
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {activeSymbol && activeSymbol !== selectedSymbol && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSymbol(activeSymbol);
                      setSelectedCategory(activeCategory === 'spot' ? 'spot' : 'linear');
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--accent-primary)] hover:border-[var(--accent-primary)]/50 cursor-pointer whitespace-nowrap"
                  >
                    Pakai {activeSymbol}
                  </button>
                )}
                {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT'].map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setSelectedSymbol(sym)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono-num font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                      selectedSymbol === sym
                        ? 'bg-[var(--accent-primary)]/15 border-[var(--accent-primary)]/50 text-[var(--accent-primary)]'
                        : 'bg-[var(--bg-surface-elevated)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {sym.replace('USDT', '')}
                  </button>
                ))}
              </div>
            </div>

            {/* Chart Image Upload / Drag & Drop / Paste Zone */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  Gambar Chart (Opsional)
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Tersimpan di pratinjau
                </span>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleImageFile(file);
                  e.target.value = '';
                }}
              />

              {attachedChart ? (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] overflow-hidden">
                  <div className="relative aspect-[16/10] bg-black/30">
                    <img
                      src={attachedChart.dataUrl}
                      alt={`Pratinjau chart ${selectedSymbol}`}
                      className="w-full h-full object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setAttachedChart(null)}
                      aria-label="Hapus gambar chart"
                      className="absolute top-2 right-2 p-1.5 rounded-lg bg-slate-950/80 text-white hover:bg-slate-900 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="px-3 py-2 flex items-center justify-between text-[11px] text-[var(--text-secondary)] border-t border-[var(--border-subtle)]">
                    <span className="truncate max-w-[180px]">{attachedChart.name}</span>
                    <span className="font-mono-num shrink-0">
                      {attachedChart.width}×{attachedChart.height}px
                    </span>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    const file = e.dataTransfer.files?.[0];
                    if (file) void handleImageFile(file);
                  }}
                  className={`w-full p-4 rounded-xl border border-dashed text-center transition-colors cursor-pointer space-y-1.5 ${
                    isDragging
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/10'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] hover:border-[var(--accent-primary)]/50'
                  }`}
                >
                  <ImagePlus className="w-5 h-5 mx-auto text-[var(--accent-primary)]" />
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Klik unggah, seret gambar, atau tekan Ctrl+V
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    PNG / JPG / WebP · Referensi visual chart saat evaluasi &amp; ekspor AI
                  </div>
                </button>
              )}

              {imageError && (
                <div className="text-xs text-[var(--bear-color)]">{imageError}</div>
              )}
            </div>

            {/* Optional Context Notes */}
            <div className="space-y-1.5">
              <label
                htmlFor="quant-analyst-notes"
                className="text-xs font-semibold text-[var(--text-primary)] block"
              >
                Catatan / Fokus Analisis (Opsional)
              </label>
              <textarea
                id="quant-analyst-notes"
                rows={2}
                value={userNotes}
                onChange={(e) => setUserNotes(e.target.value)}
                placeholder="Contoh: Fokus timeframe 4H, cek dampak rilis CPI atau rencana Grid Bot..."
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent-primary)] resize-none"
              />
            </div>

            {/* Primary Submit CTA */}
            <button
              type="button"
              onClick={runAnalysis}
              disabled={loading || !selectedSymbol.trim()}
              className="btn-ai-cta w-full px-4 py-3 min-h-[46px] rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
            >
              {loading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Mengambil Harga Live &amp; RSS Berita...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>Jalankan Analisis Kuantitatif</span>
                </>
              )}
            </button>
          </div>

          {/* Saved History List */}
          {history.length > 0 && (
            <div className="theme-card rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-[var(--text-primary)]">
                  Riwayat Analisis ({history.length})
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setHistory([]);
                    setCurrentReport(null);
                    onHistoryChange?.([]);
                  }}
                  className="text-[11px] text-[var(--text-muted)] hover:text-[var(--bear-color)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Hapus</span>
                </button>
              </div>
              <div className="divide-y divide-[var(--border-subtle)]">
                {history.map((item) => {
                  const isSelected = currentReport?.id === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setCurrentReport(item);
                        setApplyFeedback(null);
                      }}
                      className={`w-full py-2.5 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        isSelected
                          ? 'text-[var(--accent-primary)]'
                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-xs font-semibold">
                          <span className="font-mono-num">{item.symbol}</span>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                          <span
                            className={
                              item.bias === 'LONG'
                                ? 'text-[var(--bull-color)]'
                                : item.bias === 'SHORT'
                                  ? 'text-[var(--bear-color)]'
                                  : 'text-[var(--text-secondary)]'
                            }
                          >
                            {item.bias}
                          </span>
                          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                          <span className="font-mono-num font-normal text-[11px]">
                            {item.riskRewardLabel}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {item.recommendedBotLabel}
                        </div>
                      </div>
                      <span className="text-[10px] font-mono-num text-[var(--text-muted)] shrink-0">
                        {formatDateTimeInZone(item.createdAt, timezone)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Column (8 cols): 5-Section Mandatory Quant Report Canvas */}
        <div className="lg:col-span-8 space-y-4">
          {/* Error Banner */}
          {errorMsg && (
            <div className="theme-card rounded-2xl p-4 sm:p-5 border-[var(--bear-color)]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-xs sm:text-[13px] text-[var(--text-primary)]">
                <AlertTriangle className="w-4 h-4 text-[var(--bear-color)] shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={runAnalysis}
                className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 cursor-pointer shrink-0"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {/* Loading Skeleton */}
          {loading && (
            <div className="theme-card rounded-2xl p-5 sm:p-6 space-y-5 animate-pulse">
              <div className="space-y-2">
                <div className="h-5 w-56 rounded bg-[var(--bg-surface-elevated)]" />
                <div className="h-3.5 w-80 max-w-full rounded bg-[var(--bg-surface-elevated)]" />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="h-16 rounded-xl bg-[var(--bg-surface-elevated)]" />
                <div className="h-16 rounded-xl bg-[var(--bg-surface-elevated)]" />
                <div className="h-16 rounded-xl bg-[var(--bg-surface-elevated)]" />
              </div>
              <div className="space-y-2.5">
                <div className="h-4 w-64 rounded bg-[var(--bg-surface-elevated)]" />
                <div className="h-3 w-full rounded bg-[var(--bg-surface-elevated)]" />
                <div className="h-3 w-11/12 rounded bg-[var(--bg-surface-elevated)]" />
                <div className="h-3 w-4/5 rounded bg-[var(--bg-surface-elevated)]" />
              </div>
              <div className="space-y-2.5">
                <div className="h-4 w-56 rounded bg-[var(--bg-surface-elevated)]" />
                <div className="h-20 w-full rounded-xl bg-[var(--bg-surface-elevated)]" />
              </div>
            </div>
          )}

          {/* Empty State */}
          {!loading && !currentReport && (
            <div className="theme-card rounded-2xl p-8 sm:p-10 text-center space-y-3">
              <Globe className="w-8 h-8 mx-auto text-[var(--accent-primary)] opacity-85" />
              <div className="space-y-1">
                <h2 className="font-display font-bold text-base text-[var(--text-primary)]">
                  Siap Menganalisis Pasar &amp; Berita Global
                </h2>
                <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] max-w-lg mx-auto leading-relaxed">
                  Pilih koin di sebelah kiri (opsional unggah atau tempel screenshot chart), lalu tekan <strong className="text-[var(--text-primary)]">Jalankan Analisis Kuantitatif</strong> untuk mendapatkan laporan 5 bagian lengkap beserta rekomendasi jenis bot AI dan skenario R:R minimal 1:2.
                </p>
              </div>
            </div>
          )}

          {/* Populated 5-Section Mandatory Quantitative Report */}
          {!loading && currentReport && (
            <article className="theme-card rounded-2xl overflow-hidden divide-y divide-[var(--border-subtle)]">
              {/* Report Masthead */}
              <div className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <h2 className="font-display font-bold text-lg sm:text-xl text-[var(--text-primary)] font-mono-num">
                      {currentReport.symbol}
                    </h2>
                    {currentReport.currentPrice > 0 && (
                      <span className="font-mono-num font-bold text-base sm:text-lg text-[var(--text-primary)]">
                        ${formatPrice(currentReport.currentPrice)}
                      </span>
                    )}
                    {typeof currentReport.change24hPct === 'number' &&
                      Number.isFinite(currentReport.change24hPct) && (
                        <span
                          className={`font-mono-num text-xs font-semibold ${
                            currentReport.change24hPct >= 0
                              ? 'text-[var(--bull-color)]'
                              : 'text-[var(--bear-color)]'
                          }`}
                        >
                          {currentReport.change24hPct >= 0 ? '+' : ''}
                          {currentReport.change24hPct.toFixed(2)}% (24j)
                        </span>
                      )}
                    <span
                      className={`text-xs font-semibold inline-flex items-center gap-1 ${
                        currentReport.sentiment === 'BULLISH'
                          ? 'text-[var(--bull-color)]'
                          : currentReport.sentiment === 'BEARISH'
                            ? 'text-[var(--bear-color)]'
                            : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {currentReport.sentiment === 'BULLISH' && <TrendingUp className="w-3.5 h-3.5" />}
                      {currentReport.sentiment === 'BEARISH' && <TrendingDown className="w-3.5 h-3.5" />}
                      Sentimen {SENTIMENT_LABELS[currentReport.sentiment]}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                    <span>{currentReport.category === 'spot' ? 'Spot' : 'Perpetual Futures'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{MARKET_CONDITION_LABELS[currentReport.marketCondition]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num">R:R {currentReport.riskRewardLabel}</span>
                    {typeof currentReport.volume24hUsd === 'number' &&
                      currentReport.volume24hUsd > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-num">
                            Vol 24j {formatCompactUsd(currentReport.volume24hUsd)}
                          </span>
                        </>
                      )}
                    <span aria-hidden="true">·</span>
                    <span>{currentReport.priceSource}</span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1 font-mono-num">
                      <Clock className="w-3 h-3" />
                      {formatDateTimeInZone(currentReport.createdAt, timezone)}
                    </span>
                  </div>

                  {currentReport.userFocusNote && (
                    <p className="text-xs text-[var(--text-secondary)] pt-1">
                      <strong className="text-[var(--text-primary)]">Filter Fokus User:</strong>{' '}
                      {currentReport.userFocusNote}
                    </p>
                  )}

                  {currentReport.hasChartImage && currentReport.chartPriorityNote && (
                    <p className="text-xs text-[var(--accent-primary)] pt-0.5">
                      Referensi Gambar Chart: {currentReport.chartPriorityNote}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleCopyReport}
                    className="px-3 py-2 min-h-[38px] rounded-xl text-xs font-medium bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {copied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[var(--bull-color)]" />
                        <span>Tersalin</span>
                      </>
                    ) : (
                      <>
                        <ClipboardCopy className="w-3.5 h-3.5" />
                        <span>Salin Laporan</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectChart(currentReport.symbol, currentReport.category)}
                    className="px-3 py-2 min-h-[38px] rounded-xl text-xs font-medium bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/50 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <span>Lihat Grafik</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* SECTION 1: BERITA GLOBAL & SENTIMEN MAKRO (24–72 JAM TERAKHIR) */}
              <div className="p-4 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm sm:text-[15px] text-[var(--text-primary)]">
                    1. Berita Global &amp; Sentimen Makro (24–72 Jam Terakhir)
                  </h3>
                  <span
                    className={`text-xs font-semibold ${
                      currentReport.sentiment === 'BULLISH'
                        ? 'text-[var(--bull-color)]'
                        : currentReport.sentiment === 'BEARISH'
                          ? 'text-[var(--bear-color)]'
                          : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Skor Sentimen: {SENTIMENT_LABELS[currentReport.sentiment]}
                  </span>
                </div>

                <p className="text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed">
                  {currentReport.sentimentReason}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">
                      Makroekonomi &amp; Arus Pasar Global
                    </div>
                    <ul className="space-y-1.5 text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed list-disc pl-4 marker:text-[var(--text-muted)]">
                      {currentReport.macroNews.map((item, i) => (
                        <li key={`macro-${i}`}>{item}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">
                      Berita Spesifik {currentReport.symbol}
                    </div>
                    <ul className="space-y-1.5 text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed list-disc pl-4 marker:text-[var(--text-muted)]">
                      {currentReport.coinNews.map((item, i) => (
                        <li key={`coin-${i}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {currentReport.sources.length > 0 && (
                  <div className="pt-2 border-t border-[var(--border-subtle)]/70 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="font-semibold text-[var(--text-secondary)]">Sumber Web:</span>
                    {currentReport.sources.slice(0, 5).map((src, idx) => (
                      <a
                        key={`${src.url}-${idx}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--accent-primary)] underline-offset-2 hover:underline max-w-[240px] truncate"
                      >
                        <span className="truncate">{src.title || src.domain}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>

              {/* SECTION 2: ANALISIS TEKNIKAL & STRUKTUR PASAR */}
              <div className="p-4 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm sm:text-[15px] text-[var(--text-primary)]">
                    2. Analisis Teknikal &amp; Struktur Pasar
                  </h3>
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    Kondisi: <strong className="text-[var(--text-primary)]">{MARKET_CONDITION_LABELS[currentReport.marketCondition]}</strong>
                  </span>
                </div>

                <p className="text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed">
                  {currentReport.marketStructureSummary}
                </p>

                {currentReport.keyLevels.length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-[var(--bg-surface-elevated)] text-[var(--text-muted)] border-b border-[var(--border-subtle)]">
                          <th className="py-2.5 px-3 font-semibold">TF</th>
                          <th className="py-2.5 px-3 font-semibold">EMA 20 / 50</th>
                          <th className="py-2.5 px-3 font-semibold text-right">RSI 14</th>
                          <th className="py-2.5 px-3 font-semibold text-right">ATR 14</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Support</th>
                          <th className="py-2.5 px-3 font-semibold text-right">Resistance</th>
                          <th className="py-2.5 px-3 font-semibold">Catatan Struktur</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {currentReport.keyLevels.map((lvl) => {
                          const rsiColor =
                            typeof lvl.rsi14 === 'number'
                              ? lvl.rsi14 >= 70
                                ? 'text-[var(--bear-color)]'
                                : lvl.rsi14 <= 30
                                  ? 'text-[var(--bull-color)]'
                                  : 'text-[var(--text-primary)]'
                              : 'text-[var(--text-muted)]';
                          const trendColor =
                            lvl.trend === 'UPTREND'
                              ? 'text-[var(--bull-color)]'
                              : lvl.trend === 'DOWNTREND'
                                ? 'text-[var(--bear-color)]'
                                : 'text-[var(--text-secondary)]';
                          const trendLabel =
                            lvl.trend === 'UPTREND'
                              ? 'Uptrend'
                              : lvl.trend === 'DOWNTREND'
                                ? 'Downtrend'
                                : lvl.trend === 'SIDEWAYS'
                                  ? 'Sideways'
                                  : '';
                          return (
                            <tr key={lvl.timeframe} className="hover:bg-[var(--bg-surface-elevated)]/60">
                              <td className="py-2.5 px-3 font-mono-num font-semibold text-[var(--text-primary)] whitespace-nowrap">
                                {lvl.timeframe}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                {trendLabel ? (
                                  <div className="space-y-0.5">
                                    <div className={`font-semibold text-[11px] ${trendColor}`}>
                                      {trendLabel}
                                    </div>
                                    {typeof lvl.ema20 === 'number' &&
                                      lvl.ema20 > 0 &&
                                      typeof lvl.ema50 === 'number' &&
                                      lvl.ema50 > 0 && (
                                        <div className="font-mono-num text-[10px] text-[var(--text-muted)]">
                                          {formatPrice(lvl.ema20)} / {formatPrice(lvl.ema50)}
                                        </div>
                                      )}
                                  </div>
                                ) : (
                                  <span className="text-[var(--text-muted)]">—</span>
                                )}
                              </td>
                              <td
                                className={`py-2.5 px-3 font-mono-num text-right whitespace-nowrap font-medium ${rsiColor}`}
                              >
                                {typeof lvl.rsi14 === 'number' ? lvl.rsi14.toFixed(1) : '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right text-[var(--text-secondary)] whitespace-nowrap">
                                {typeof lvl.atr14 === 'number' && lvl.atr14 > 0 ? (
                                  <span>
                                    ${formatPrice(lvl.atr14)}
                                    {typeof lvl.atrPct === 'number' && (
                                      <span className="text-[10px] text-[var(--text-muted)] ml-1">
                                        ({lvl.atrPct.toFixed(2)}%)
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right text-[var(--bull-color)] whitespace-nowrap">
                                {lvl.support ? `$${formatPrice(lvl.support)}` : '—'}
                              </td>
                              <td className="py-2.5 px-3 font-mono-num text-right text-[var(--bear-color)] whitespace-nowrap">
                                {lvl.resistance ? `$${formatPrice(lvl.resistance)}` : '—'}
                              </td>
                              <td className="py-2.5 px-3 text-[var(--text-secondary)] min-w-[180px]">
                                {lvl.note}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* SECTION 3: REKOMENDASI JENIS BOT AI & STRATEGI EKSEKUSI */}
              <div className="p-4 sm:p-6 space-y-3">
                <h3 className="font-display font-bold text-sm sm:text-[15px] text-[var(--text-primary)]">
                  3. Rekomendasi Jenis Bot AI &amp; Strategi Eksekusi
                </h3>

                <div className="p-4 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Layers className="w-4 h-4 text-[var(--accent-primary)] shrink-0" />
                      <span className="font-display font-bold text-sm sm:text-base text-[var(--text-primary)]">
                        {currentReport.recommendedBotLabel}
                      </span>
                    </div>
                    <span className="text-xs font-mono-num text-[var(--text-secondary)]">
                      Bias: <strong className="text-[var(--text-primary)]">{currentReport.bias}</strong>
                    </span>
                  </div>

                  <p className="text-xs sm:text-[13px] text-[var(--text-secondary)] leading-relaxed">
                    {currentReport.botRationale}
                  </p>

                  {currentReport.gridParams && (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs font-mono-num">
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Batas Bawah Grid</div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          ${formatPrice(currentReport.gridParams.lowerPrice)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Batas Atas Grid</div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          ${formatPrice(currentReport.gridParams.upperPrice)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Jumlah Grid</div>
                        <div className="font-semibold text-[var(--accent-primary)]">
                          {currentReport.gridParams.gridCount} Grid
                        </div>
                      </div>
                    </div>
                  )}

                  {currentReport.dcaParams && (
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)] text-xs font-mono-num">
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Jarak Beli Bertahap</div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          {currentReport.dcaParams.stepPct}% / order
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Safety Order</div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          {currentReport.dcaParams.safetyOrders} Tahap
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-[var(--text-muted)]">Batas Aman Turun</div>
                        <div className="font-semibold text-amber-400">
                          -{currentReport.dcaParams.maxDropLimitPct}%
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION 4: SKENARIO TRADING & 1-CLICK APPLY TO BOT MODAL */}
              <div className="p-4 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm sm:text-[15px] text-[var(--text-primary)]">
                    4. Skenario Trading &amp; Manajemen Risiko
                  </h3>
                  <span className="text-xs font-mono-num font-semibold text-[var(--text-primary)]">
                    Risk/Reward: {currentReport.riskRewardLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Bias Utama</div>
                    <div
                      className={`text-sm font-display font-bold ${
                        currentReport.bias === 'LONG'
                          ? 'text-[var(--bull-color)]'
                          : currentReport.bias === 'SHORT'
                            ? 'text-[var(--bear-color)]'
                            : currentReport.bias === 'GRID'
                              ? 'text-[var(--accent-primary)]'
                              : 'text-amber-400'
                      }`}
                    >
                      {currentReport.bias}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Zona Entry</div>
                    <div className="text-xs sm:text-sm font-mono-num font-semibold text-[var(--text-primary)]">
                      {currentReport.entryZoneLow && currentReport.entryZoneHigh
                        ? `${formatPrice(currentReport.entryZoneLow)} – ${formatPrice(currentReport.entryZoneHigh)}`
                        : 'WAIT & SEE'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Saran Leverage</div>
                    <div className="text-xs sm:text-sm font-mono-num font-semibold text-[var(--text-primary)]">
                      {currentReport.bias === 'WAIT' || currentReport.category === 'spot'
                        ? '1x (Tahan / Spot)'
                        : `${currentReport.suggestedLeverageMin}x – ${currentReport.suggestedLeverageMax}x`}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Target Profit 1 (TP1)</div>
                    <div className="text-sm font-mono-num font-semibold text-[var(--bull-color)]">
                      {currentReport.tp1 ? `$${formatPrice(currentReport.tp1)}` : '—'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Target Profit 2 (TP2)</div>
                    <div className="text-sm font-mono-num font-semibold text-[var(--bull-color)]">
                      {currentReport.tp2 ? `$${formatPrice(currentReport.tp2)}` : '—'}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] space-y-0.5">
                    <div className="text-[11px] text-[var(--text-muted)]">Stop Loss / Stop Bot</div>
                    <div className="text-sm font-mono-num font-semibold text-[var(--bear-color)]">
                      {currentReport.stopLoss ? `$${formatPrice(currentReport.stopLoss)}` : '—'}
                    </div>
                  </div>
                </div>

                {currentReport.leverageNote && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Catatan Leverage: {currentReport.leverageNote}
                  </p>
                )}

                {/* 1-Click Apply Action Bar to Bot Modal */}
                <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {currentReport.recommendedBot === 'WAIT_AND_SEE' ||
                  currentReport.bias === 'WAIT' ||
                  !currentReport.isExecutable ? (
                    <button
                      type="button"
                      onClick={handleApplyToBot}
                      disabled={applyingBot}
                      className="px-4 py-3 min-h-[46px] rounded-xl text-xs sm:text-sm font-bold bg-amber-500/15 text-amber-400 border border-amber-500/40 hover:bg-amber-500/20 inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <PauseCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {applyingBot
                          ? 'Menerapkan Mode Wait & See...'
                          : 'Jeda Bot Modal (Terapkan Mode Wait & See)'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleApplyToBot}
                      disabled={applyingBot}
                      className="btn-ai-cta px-5 py-3 min-h-[46px] rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
                    >
                      <Bot className="w-4 h-4 shrink-0" />
                      <span>
                        {applyingBot
                          ? 'Menerapkan ke Bot Modal...'
                          : `Terapkan ${currentReport.recommendedBot === 'AI_GRID_BOT' ? 'Mode Grid' : currentReport.recommendedBot === 'AI_DCA_MARTINGALE' ? 'Mode DCA' : `${currentReport.bias}`} ke Bot Modal (1x Klik)`}
                      </span>
                    </button>
                  )}

                  {applyFeedback && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={
                          applyFeedback.ok
                            ? 'text-[var(--bull-color)] font-medium'
                            : 'text-amber-400 font-medium'
                        }
                      >
                        {applyFeedback.message}
                      </span>
                      <button
                        type="button"
                        onClick={onOpenBotModal}
                        className="font-semibold text-[var(--accent-primary)] hover:underline inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
                      >
                        <span>Lihat di Bot Modal</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* SECTION 5: INVALIDASI & PERINGATAN RISIKO */}
              <div className="p-4 sm:p-6 space-y-3">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[var(--bear-color)] shrink-0" />
                  <h3 className="font-display font-bold text-sm sm:text-[15px] text-[var(--text-primary)]">
                    5. Invalidasi &amp; Peringatan Risiko
                  </h3>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">
                      Kondisi Invalidasi Analisis
                    </div>
                    <ul className="space-y-1.5 text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed list-disc pl-4 marker:text-[var(--bear-color)]">
                      {currentReport.invalidationConditions.map((cond, i) => (
                        <li key={`inv-${i}`}>{cond}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">
                      Peringatan Risiko Utama
                    </div>
                    <ul className="space-y-1.5 text-xs sm:text-[13px] text-[var(--text-primary)] leading-relaxed list-disc pl-4 marker:text-amber-400">
                      {currentReport.riskWarnings.map((warn, i) => (
                        <li key={`risk-${i}`}>{warn}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* OPTIONAL SECONDARY ACTION: COPY STRUCTURED AI PROMPT */}
              <div className="p-4 sm:p-5 bg-[var(--bg-surface-elevated)]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-[var(--text-primary)]">
                    Ingin opini kedua dari AI eksternal tanpa pasang API Key?
                  </div>
                  <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                    Salin seluruh data harga live, indikator EMA/RSI/ATR, Swing S/R, dan headline RSS berita menjadi prompt siap tempel ke Gemini atau ChatGPT.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleCopyAiPrompt}
                  className="px-4 py-2.5 min-h-[42px] rounded-xl text-xs font-semibold bg-[var(--bg-surface-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent-primary)]/60 hover:text-[var(--accent-primary)] inline-flex items-center justify-center gap-2 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                >
                  {copiedAiPrompt ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[var(--bull-color)]" />
                      <span>Prompt Tersalin (Siap Paste)</span>
                    </>
                  ) : (
                    <>
                      <ClipboardCopy className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                      <span>Salin Data Analisis untuk AI</span>
                    </>
                  )}
                </button>
              </div>
            </article>
          )}
        </div>
      </div>
    </section>
  );
}
