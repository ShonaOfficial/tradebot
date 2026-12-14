export type BybitCategory = 'linear' | 'spot' | 'inverse' | 'option';

export type MarketClass = 'crypto' | 'tradfi';

export type MarketProductType = 'spot' | 'perpetual' | 'expiry' | 'options' | 'premarket';

export type BybitInterval = '1' | '5' | '15' | '60' | '240' | 'D';

export interface Candle {
  time: number; // unix seconds for lightweight-charts
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  turnover?: number;
}

export interface TickerInfo {
  symbol: string;
  category: BybitCategory;
  baseCoin: string;
  quoteCoin: string;
  marketClass: MarketClass;
  productType: MarketProductType;
  symbolType: string;
  contractType: string;
  launchTime: number;
  deliveryTime: number;
  isPreListing: boolean;
  isMeme: boolean;
  tags?: string[];
  fullName?: string;
  tickSize?: number;
  lastPrice: number;
  prevPrice24h: number;
  price24hPcnt: number;
  highPrice24h: number;
  lowPrice24h: number;
  turnover24h: number;
  volume24h: number;
  fundingRate: number;
  nextFundingTime: number;
  openInterest: number;
  openInterestValue: number;
  markPrice: number;
  indexPrice: number;
  bid1Price: number;
  ask1Price: number;
  markIv?: number;
  delta?: number;
  underlyingPrice?: number;
}

export interface OrderbookLevel {
  price: number;
  size: number;
  total: number;
}

export interface OrderbookState {
  bids: OrderbookLevel[];
  asks: OrderbookLevel[];
  spread: number;
  spreadPct: number;
  bidDepthTotal: number;
  askDepthTotal: number;
  imbalancePct: number; // -100 (all ask) to +100 (all bid)
  updatedAt: number;
}

export interface OrderbookWallInfo {
  price: number;
  size: number;
  notionalUsd: number;
  distancePct: number;
}

export interface OrderbookAnalysisSummary {
  spreadPct: number;
  imbalancePct: number;
  bidDepthTotal: number;
  askDepthTotal: number;
  top5BidNotionalUsd: number;
  top5AskNotionalUsd: number;
  depthRatioBidToAsk: number;
  strongestBidWall: OrderbookWallInfo | null;
  strongestAskWall: OrderbookWallInfo | null;
  topBids: { price: number; size: number }[];
  topAsks: { price: number; size: number }[];
  liquidityBias: 'BID_DOMINANT' | 'ASK_DOMINANT' | 'BALANCED';
}

export interface PublicTrade {
  id: string;
  time: number;
  price: number;
  size: number;
  side: 'Buy' | 'Sell';
  isBlockTrade?: boolean;
}

export interface InstrumentSpec {
  symbol: string;
  category: BybitCategory;
  baseCoin: string;
  quoteCoin: string;
  tickSize: number;
  qtyStep: number;
  minOrderQty: number;
  maxLeverage: number;
}

export interface IndicatorSnapshot {
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  rsi14: number | null;
  macdLine: number | null;
  macdSignal: number | null;
  macdHistogram: number | null;
  atr14: number | null;
  atrPct: number | null;
  bbUpper: number | null;
  bbMiddle: number | null;
  bbLower: number | null;
  nearestSupport: number | null;
  nearestResistance: number | null;
  emaAlignment: 'BULLISH_STACK' | 'BEARISH_STACK' | 'MIXED';
  volumeSma20?: number | null;
  volumeRatio?: number | null;
  buyVolumeSharePct?: number | null;
  obvTrend?: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  volumeVerdict?: 'SURGE' | 'EXPANDING' | 'NORMAL' | 'WEAK';
}

export interface AIPatternLinePoint {
  time: number; // unix seconds matching/extending candle timestamps
  value: number;
}

export interface AIPatternLine {
  id: string;
  label: string;
  role: 'resistance' | 'support' | 'neckline' | 'projection' | 'pattern';
  color?: string;
  style?: 'solid' | 'dashed' | 'dotted';
  points: AIPatternLinePoint[];
}

export interface AINewsHeadline {
  title: string;
  source?: string;
  url?: string;
  impact?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  category?: 'GLOBAL_MEDIA' | 'BYBIT_OFFICIAL';
}

export interface TradingViewAiSignals {
  lorentzian: {
    score: number;
    maxScore: number;
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    neighborWinRatePct: number;
    matchedNeighbors: number;
  };
  superTrendAi: {
    trend: 'BULLISH' | 'BEARISH';
    optimalFactor: number;
    trailingStop: number;
    performanceIndex: number;
    clusterLabel: 'Best' | 'Average' | 'Weak';
  };
  kernel: {
    value: number;
    slope: 'RISING' | 'FALLING' | 'FLAT';
    pricePosition: 'ABOVE_KERNEL' | 'BELOW_KERNEL' | 'AT_KERNEL';
    distancePct: number;
  };
  smc: {
    structureEvent: 'BOS_BULLISH' | 'BOS_BEARISH' | 'CHOCH_BULLISH' | 'CHOCH_BEARISH' | 'NEUTRAL';
    bullishOrderBlock: { low: number; high: number; mid: number } | null;
    bearishOrderBlock: { low: number; high: number; mid: number } | null;
    activeBullishFvg: { low: number; high: number; mid: number } | null;
    activeBearishFvg: { low: number; high: number; mid: number } | null;
  };
  adx14: number;
  volatilityRegime: 'TRENDING_HEALTHY' | 'TRENDING_HIGH_VOL' | 'RANGING_CHOP' | 'VOLATILITY_SQUEEZE';
  regimeLabel: string;
  compositeScore: number; // -100 to +100
  compositeBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
}

export interface AIResearchReport {
  thinkingSteps: string[];
  allTimeframesVerdict: string;
  orderbookVerdict: string;
  volumeVerdict: string;
  entryPrecisionReason: string;
  entryAnchorLabel: string;
  readinessVerdict: 'READY' | 'WAIT_CONFIRMATION';
}

export interface AIStrategyRecommendation {
  symbol: string;
  category?: BybitCategory;
  interval: BybitInterval;
  generatedAt: number;
  triggerReason: 'AUTO_CANDLE_CLOSE' | 'AUTO_VOLATILITY' | 'MANUAL' | 'SYMBOL_SWITCH';
  trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  marketStructure: string;
  action: 'LONG' | 'SHORT' | 'WAIT';
  confidence: number;
  confluenceScore?: number;
  setupName: string;
  patternName?: string;
  patternBias?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  patternLines?: AIPatternLine[];
  newsSentiment?: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  newsSummary?: string;
  newsHeadlines?: AINewsHeadline[];
  volumeTrendSummary?: string;
  researchReport?: AIResearchReport;
  tvAiSignals?: TradingViewAiSignals;
  entryPrice: number;
  entryZoneLow: number;
  entryZoneHigh: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  riskRewardRatio: number;
  recommendedLeverage: number;
  recommendedRiskPercent: number;
  trailingStopRule: string;
  invalidationCondition: string;
  summary: string;
  keyFactors: string[];
  riskWarnings: string[];
}

export interface BybitFeeSchedule {
  symbol: string;
  category: BybitCategory;
  makerFeeRate: number; // decimal e.g. 0.0002 = 0.02%
  takerFeeRate: number; // decimal e.g. 0.00055 = 0.055%
  deliveryFeeRate?: number;
  fundingRatePct?: number;
  fundingIntervalMin?: number;
  vipTierLabel: string;
  source: 'bybit_account_api' | 'bybit_vip0_server' | 'bybit_vip0_default';
  fetchedAt: number;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  category?: BybitCategory;
  side: 'LONG' | 'SHORT';
  orderType?: 'LIMIT' | 'MARKET';
  postOnly?: boolean;
  executionRole?: 'MAKER' | 'TAKER';
  makerFeeRate?: number;
  takerFeeRate?: number;
  openFeeUsdt?: number;
  closeFeeUsdt?: number;
  totalFeeUsdt?: number;
  grossPnlUsdt?: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  liqPrice?: number;
  quantity: number;
  marginUsed: number;
  leverage: number;
  riskAmountUsdt: number;
  openedAt: number;
  filledAt?: number;
  status: 'PENDING' | 'OPEN' | 'TP_HIT' | 'SL_HIT' | 'LIQUIDATED' | 'CLOSED' | 'CANCELED';
  closedPrice?: number;
  closedAt?: number;
  realizedPnl?: number;
  source: 'AI' | 'MANUAL';
}

export type AITakeProfitTarget = 'TP1' | 'TP2' | 'TP3';

export interface AITradePosition {
  id: string;
  symbol: string;
  category: BybitCategory;
  interval: BybitInterval;
  side: 'LONG' | 'SHORT';
  setupName: string;
  confidence: number;
  executionRole?: 'MAKER' | 'TAKER';
  makerFeeRate?: number;
  takerFeeRate?: number;
  openFeeUsdt?: number;
  closeFeeUsdt?: number;
  totalFeeUsdt?: number;
  grossPnlUsdt?: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  liqPrice: number;
  leverage: number;
  marginUsdt: number;
  quantity: number;
  status: 'PENDING' | 'OPEN' | 'TP_HIT' | 'SL_HIT' | 'LIQUIDATED' | 'CLOSED';
  tp1Reached?: boolean;
  tp2Reached?: boolean;
  highestPnlUsdt?: number;
  lowestPnlUsdt?: number;
  createdAt: number;
  filledAt?: number;
  closedAt?: number;
  closedPrice?: number;
  realizedPnl?: number;
  strategySnapshot: AIStrategyRecommendation;
}

export type WsConnectionStatus = 'CONNECTING' | 'CONNECTED_WS' | 'REST_FALLBACK' | 'DISCONNECTED';

export interface MtfTimeframeSummary {
  interval: BybitInterval;
  label: string;
  trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS';
  rsi14: number | null;
  macdHistogram: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200?: number | null;
  emaAlignment?: 'BULLISH_STACK' | 'BEARISH_STACK' | 'MIXED';
  volumeRatio?: number | null;
  volumeVerdict?: 'SURGE' | 'EXPANDING' | 'NORMAL' | 'WEAK';
  obvTrend?: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  nearestSupport?: number | null;
  nearestResistance?: number | null;
  lastClose: number;
}

export interface AIScreenerPick {
  symbol: string;
  category: BybitCategory;
  direction: 'LONG' | 'SHORT' | 'PANTAU';
  catalyst: string;
  reason: string;
  lastPrice: number;
  price24hPcnt: number;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  category: BybitCategory;
  condition: 'ABOVE' | 'BELOW';
  targetPrice: number;
  label: string;
  triggered: boolean;
  triggeredAt?: number;
  createdAt: number;
}

export type BacktestStrategyId = 'EMA_CROSS_RSI' | 'TREND_PULLBACK' | 'BB_MEAN_REVERSION';

export interface BacktestTrade {
  id: number;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  pnlUsdt: number;
  returnPct: number;
  exitReason: 'TP' | 'SL' | 'END';
}

export interface BacktestResult {
  strategyId: BacktestStrategyId;
  candlesTested: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  netReturnPct: number;
  finalEquityUsdt: number;
  equityCurve: { time: number; equity: number }[];
  trades: BacktestTrade[];
}

export interface CapitalBotPosition {
  id: string;
  symbol: string;
  category: 'linear';
  interval: BybitInterval;
  side: 'LONG' | 'SHORT';
  leverage: number;
  marginUsdt: number;
  quantity: number;
  entryPrice: number;
  stopLoss: number;
  initialStopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  takeProfit3: number;
  liqPrice: number;
  executionRole: 'MAKER' | 'TAKER';
  makerFeeRate: number;
  takerFeeRate: number;
  openFeeUsdt: number;
  closeFeeUsdt?: number;
  totalFeeUsdt?: number;
  grossPnlUsdt?: number;
  realizedPnlUsdt?: number;
  status: 'PENDING' | 'OPEN' | 'TP_HIT' | 'SL_HIT' | 'LIQUIDATED' | 'CLOSED';
  breakevenLocked?: boolean;
  tp1Reached?: boolean;
  confidence: number;
  setupName: string;
  strategyTag?: string;
  botReason: string;
  leverageReason: string;
  createdAt: number;
  filledAt?: number;
  closedAt?: number;
  closedPrice?: number;
}

export interface CapitalBotLogEntry {
  id: string;
  time: number;
  kind: 'INFO' | 'ENTRY' | 'PROFIT' | 'LOSS' | 'PROTECT';
  message: string;
}

export type QuantBotRecommendationType =
  | 'AI_GRID_BOT'
  | 'AI_DCA_MARTINGALE'
  | 'NEWS_SNIPER_SCALP'
  | 'TREND_BREAKOUT'
  | 'WAIT_AND_SEE';

export type QuantMarketCondition =
  | 'UPTREND'
  | 'DOWNTREND'
  | 'SIDEWAYS_RANGING'
  | 'EXTREME_VOLATILITY';

export interface QuantAnalystTimeframeLevel {
  timeframe: '15m' | '1H' | '4H' | '1D';
  support: number | null;
  resistance: number | null;
  ema20?: number | null;
  ema50?: number | null;
  rsi14?: number | null;
  atr14?: number | null;
  atrPct?: number | null;
  trend?: 'UPTREND' | 'DOWNTREND' | 'SIDEWAYS';
  note: string;
}

export interface QuantAnalystSource {
  title: string;
  url: string;
  domain: string;
  publishedAt?: string;
}

export interface QuantAnalystReport {
  id: string;
  symbol: string;
  category: BybitCategory;
  createdAt: number;
  hasChartImage: boolean;
  chartPriorityNote?: string;
  userFocusNote?: string;
  // 1. Berita Global & Sentimen Makro (24-72 Jam Terakhir)
  macroNews: string[];
  coinNews: string[];
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  sentimentScoreNum?: number;
  sentimentReason: string;
  sources: QuantAnalystSource[];
  // 2. Analisis Teknikal & Struktur Pasar
  currentPrice: number;
  change24hPct?: number | null;
  volume24hUsd?: number | null;
  priceSource: string;
  marketCondition: QuantMarketCondition;
  marketStructureSummary: string;
  keyLevels: QuantAnalystTimeframeLevel[];
  // 3. Rekomendasi Jenis Bot AI & Strategi Eksekusi
  recommendedBot: QuantBotRecommendationType;
  recommendedBotLabel: string;
  botRationale: string;
  gridParams?: {
    lowerPrice: number;
    upperPrice: number;
    gridCount: number;
  };
  dcaParams?: {
    stepPct: number;
    safetyOrders: number;
    maxDropLimitPct: number;
  };
  // 4. Skenario Trading (Jika Entry)
  bias: 'LONG' | 'SHORT' | 'GRID' | 'WAIT';
  entryZoneLow: number | null;
  entryZoneHigh: number | null;
  tp1: number | null;
  tp2: number | null;
  stopLoss: number | null;
  riskRewardRatio: number;
  riskRewardLabel: string;
  suggestedLeverageMin: number;
  suggestedLeverageMax: number;
  leverageNote: string;
  isExecutable: boolean;
  // 5. Invalidasi & Peringatan Risiko
  invalidationConditions: string[];
  riskWarnings: string[];
}

export interface CapitalBotStrategyPlan {
  id: string;
  symbol: string;
  recommendedBot: QuantBotRecommendationType;
  recommendedBotLabel: string;
  bias: 'LONG' | 'SHORT' | 'GRID' | 'WAIT';
  sentiment: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  entryZoneLow: number | null;
  entryZoneHigh: number | null;
  tp1: number | null;
  tp2: number | null;
  stopLoss: number | null;
  riskRewardLabel: string;
  suggestedLeverage: number;
  gridParams?: {
    lowerPrice: number;
    upperPrice: number;
    gridCount: number;
  };
  dcaParams?: {
    stepPct: number;
    safetyOrders: number;
    maxDropLimitPct: number;
  };
  invalidationSummary: string;
  appliedAt: number;
}

export interface CapitalBotState {
  running: boolean;
  initialCapitalUsdt: number;
  cashBalanceUsdt: number;
  startedAt: number | null;
  lastScanAt: number | null;
  totalScans: number;
  positions: CapitalBotPosition[];
  logs: CapitalBotLogEntry[];
  activeStrategyPlan?: CapitalBotStrategyPlan | null;
}

