import type { GoogleSessionUser } from './oauthHelpers.ts';

export interface SyncedTradingState {
  activePair: {
    symbol: string;
    category: 'linear' | 'spot' | 'inverse' | 'option';
    interval: '1' | '5' | '15' | '60' | '240' | 'D';
  };
  watchlistKeys: string[];
  alerts: unknown[];
  paperPositions: unknown[];
  aiPositions: unknown[];
  preferences: {
    uiTheme: 'dark-neon' | 'neumorphism' | 'glassmorphism';
    timezone: string;
    soundEnabled: boolean;
    aiStakeUsdt: number;
    aiLeverageMode: 'MANUAL' | 'AUTO';
    aiManualLeverage: number;
    aiTpTarget: 'TP1' | 'TP2' | 'TP3';
    autoAiEntry: boolean;
  };
  updatedAt: number;
}

interface D1QueryResultRow {
  [key: string]: unknown;
}

interface D1ApiResponse {
  success: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: Array<{
    success: boolean;
    results?: D1QueryResultRow[];
    meta?: { changes?: number; rows_read?: number; rows_written?: number };
  }>;
}

export interface CloudflareD1BindingLike {
  prepare(query: string): {
    bind(...values: Array<string | number | null>): {
      all(): Promise<{
        success?: boolean;
        results?: D1QueryResultRow[];
        error?: string;
      }>;
    };
    all(): Promise<{
      success?: boolean;
      results?: D1QueryResultRow[];
      error?: string;
    }>;
  };
}

const ACCOUNT_ID_REGEX = /^[a-f0-9]{32}$/i;
const DATABASE_ID_REGEX = /^[a-f0-9-]{32,36}$/i;

const globalD1 = globalThis as typeof globalThis & {
  __d1SchemaReadyKey?: string;
  __fallbackUserStates?: Map<string, SyncedTradingState>;
  __cfD1Binding?: CloudflareD1BindingLike | null;
};

const fallbackUserStates = (globalD1.__fallbackUserStates ??= new Map());

export function setCloudflareD1Binding(binding: CloudflareD1BindingLike | null): void {
  globalD1.__cfD1Binding = binding;
}

function getCloudflareD1Binding(): CloudflareD1BindingLike | null {
  const b = globalD1.__cfD1Binding;
  return b && typeof b.prepare === 'function' ? b : null;
}

export const CLOUDFLARE_D1_SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    user_sub TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    name TEXT NOT NULL,
    picture TEXT DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS user_trading_state (
    user_sub TEXT PRIMARY KEY,
    active_pair_json TEXT NOT NULL,
    watchlist_json TEXT NOT NULL,
    alerts_json TEXT NOT NULL,
    paper_positions_json TEXT NOT NULL,
    ai_positions_json TEXT NOT NULL,
    preferences_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_sub) REFERENCES users(user_sub) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS trade_journal_records (
    id TEXT NOT NULL,
    user_sub TEXT NOT NULL,
    source TEXT NOT NULL,
    symbol TEXT NOT NULL,
    category TEXT NOT NULL,
    side TEXT NOT NULL,
    status TEXT NOT NULL,
    entry_price REAL NOT NULL,
    stop_loss REAL,
    take_profit REAL,
    leverage REAL,
    margin_usdt REAL,
    realized_pnl_usdt REAL,
    created_at INTEGER NOT NULL,
    closed_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_sub, id),
    FOREIGN KEY (user_sub) REFERENCES users(user_sub) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_trade_journal_user_updated ON trade_journal_records(user_sub, updated_at DESC)`,
];

export function getD1SchemaSql(): string {
  return CLOUDFLARE_D1_SCHEMA_STATEMENTS.map((s) => `${s};`).join('\n\n');
}

function getD1Config(): {
  configured: boolean;
  accountId: string;
  databaseId: string;
  apiToken: string;
} {
  const accountId = (process.env['CLOUDFLARE_ACCOUNT_ID'] || '').trim();
  const databaseId = (process.env['CLOUDFLARE_D1_DATABASE_ID'] || '').trim();
  const apiToken = (process.env['CLOUDFLARE_API_TOKEN'] || '').trim();

  const valid =
    ACCOUNT_ID_REGEX.test(accountId) &&
    DATABASE_ID_REGEX.test(databaseId) &&
    apiToken.length >= 16;

  return {
    configured: valid,
    accountId,
    databaseId,
    apiToken,
  };
}

export function isD1Configured(): boolean {
  return Boolean(getCloudflareD1Binding()) || getD1Config().configured;
}

async function queryD1(
  sql: string,
  params: Array<string | number | null> = []
): Promise<D1QueryResultRow[]> {
  const binding = getCloudflareD1Binding();
  if (binding) {
    const prepared = binding.prepare(sql);
    const executable = params.length > 0 ? prepared.bind(...params) : prepared;
    const res = await executable.all();
    if (res && res.success === false) {
      throw new Error(res.error || 'Query D1 binding ditolak.');
    }
    return Array.isArray(res?.results) ? res.results : [];
  }

  const cfg = getD1Config();
  if (!cfg.configured) {
    throw new Error('Cloudflare D1 belum dikonfigurasi.');
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/d1/database/${cfg.databaseId}/query`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ sql, params }),
    });

    const data = (await res.json().catch(() => null)) as D1ApiResponse | null;
    if (!res.ok || !data || !data.success) {
      const msg =
        data?.errors?.map((e) => e.message).filter(Boolean).join('; ') ||
        `HTTP ${res.status}`;
      console.error('Cloudflare D1 query error:', msg);
      throw new Error('Gagal menjalankan query ke Cloudflare D1.');
    }

    const first = Array.isArray(data.result) ? data.result[0] : undefined;
    if (first && first.success === false) {
      throw new Error('Query Cloudflare D1 ditolak oleh server database.');
    }
    return Array.isArray(first?.results) ? first.results : [];
  } finally {
    clearTimeout(timer);
  }
}

export async function ensureD1Schema(): Promise<void> {
  const binding = getCloudflareD1Binding();
  const cfg = getD1Config();
  if (!binding && !cfg.configured) return;

  const key = binding ? 'worker-binding' : `${cfg.accountId}:${cfg.databaseId}`;
  if (globalD1.__d1SchemaReadyKey === key) return;

  for (const stmt of CLOUDFLARE_D1_SCHEMA_STATEMENTS) {
    await queryD1(stmt, []);
  }
  globalD1.__d1SchemaReadyKey = key;
}

export async function upsertGoogleUserInD1(user: GoogleSessionUser): Promise<boolean> {
  if (!isD1Configured()) return false;
  await ensureD1Schema();

  const now = Date.now();
  await queryD1(
    `INSERT INTO users (user_sub, email, name, picture, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_sub) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       picture = excluded.picture,
       updated_at = excluded.updated_at,
       last_login_at = excluded.last_login_at`,
    [
      user.sub.slice(0, 128),
      user.email.slice(0, 256),
      user.name.slice(0, 128),
      user.picture.slice(0, 512),
      now,
      now,
      now,
    ]
  );
  return true;
}

export function sanitizeTradingStatePayload(raw: unknown): SyncedTradingState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawPair = (obj['activePair'] ?? {}) as Record<string, unknown>;
  const symbolRaw = typeof rawPair['symbol'] === 'string' ? rawPair['symbol'].toUpperCase().replace(/[^A-Z0-9-]/g, '') : 'BTCUSDT';
  const symbol = symbolRaw.length >= 3 && symbolRaw.length <= 36 ? symbolRaw : 'BTCUSDT';
  const catRaw = rawPair['category'];
  const category: SyncedTradingState['activePair']['category'] =
    catRaw === 'spot' || catRaw === 'inverse' || catRaw === 'option' ? catRaw : 'linear';
  const ivRaw = rawPair['interval'];
  const interval: SyncedTradingState['activePair']['interval'] =
    ivRaw === '1' || ivRaw === '5' || ivRaw === '15' || ivRaw === '60' || ivRaw === '240' || ivRaw === 'D'
      ? ivRaw
      : '15';

  const watchlistKeys = Array.isArray(obj['watchlistKeys'])
    ? obj['watchlistKeys']
        .filter((x): x is string => typeof x === 'string' && x.length <= 64)
        .slice(0, 120)
    : ['linear:BTCUSDT', 'linear:ETHUSDT', 'linear:SOLUSDT'];

  const alerts = Array.isArray(obj['alerts']) ? obj['alerts'].slice(0, 100) : [];
  const paperPositions = Array.isArray(obj['paperPositions'])
    ? obj['paperPositions'].slice(0, 120)
    : [];
  const aiPositions = Array.isArray(obj['aiPositions']) ? obj['aiPositions'].slice(0, 120) : [];

  const rawPrefs = (obj['preferences'] ?? {}) as Record<string, unknown>;
  const uiThemeRaw = rawPrefs['uiTheme'];
  const uiTheme: SyncedTradingState['preferences']['uiTheme'] =
    uiThemeRaw === 'neumorphism' || uiThemeRaw === 'glassmorphism' ? uiThemeRaw : 'dark-neon';
  const timezone =
    typeof rawPrefs['timezone'] === 'string' && rawPrefs['timezone'].length <= 64
      ? rawPrefs['timezone']
      : 'AUTO';
  const soundEnabled = typeof rawPrefs['soundEnabled'] === 'boolean' ? rawPrefs['soundEnabled'] : true;
  const stakeNum = Number(rawPrefs['aiStakeUsdt']);
  const aiStakeUsdt = Number.isFinite(stakeNum) && stakeNum >= 1 ? Math.min(1000000, stakeNum) : 10;
  const aiLeverageMode: 'MANUAL' | 'AUTO' =
    rawPrefs['aiLeverageMode'] === 'AUTO' ? 'AUTO' : 'MANUAL';
  const levNum = Math.round(Number(rawPrefs['aiManualLeverage']));
  const aiManualLeverage = Number.isFinite(levNum) && levNum >= 1 ? Math.min(125, levNum) : 10;
  const tpRaw = rawPrefs['aiTpTarget'];
  const aiTpTarget: 'TP1' | 'TP2' | 'TP3' =
    tpRaw === 'TP2' || tpRaw === 'TP3' ? tpRaw : 'TP1';
  const autoAiEntry = typeof rawPrefs['autoAiEntry'] === 'boolean' ? rawPrefs['autoAiEntry'] : true;

  const updatedAtRaw = Number(obj['updatedAt']);
  const updatedAt =
    Number.isFinite(updatedAtRaw) && updatedAtRaw > 0 ? Math.floor(updatedAtRaw) : Date.now();

  return {
    activePair: { symbol, category, interval },
    watchlistKeys,
    alerts,
    paperPositions,
    aiPositions,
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
    updatedAt,
  };
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function loadUserTradingState(userSub: string): Promise<{
  state: SyncedTradingState | null;
  backend: 'cloudflare_d1' | 'session_memory';
}> {
  if (!isD1Configured()) {
    return {
      state: fallbackUserStates.get(userSub) ?? null,
      backend: 'session_memory',
    };
  }

  await ensureD1Schema();
  const rows = await queryD1(
    `SELECT active_pair_json, watchlist_json, alerts_json, paper_positions_json, ai_positions_json, preferences_json, updated_at
     FROM user_trading_state
     WHERE user_sub = ?
     LIMIT 1`,
    [userSub]
  );

  const row = rows[0];
  if (!row) {
    return { state: null, backend: 'cloudflare_d1' };
  }

  const parsed = sanitizeTradingStatePayload({
    activePair: safeJsonParse(row['active_pair_json'], {}),
    watchlistKeys: safeJsonParse(row['watchlist_json'], []),
    alerts: safeJsonParse(row['alerts_json'], []),
    paperPositions: safeJsonParse(row['paper_positions_json'], []),
    aiPositions: safeJsonParse(row['ai_positions_json'], []),
    preferences: safeJsonParse(row['preferences_json'], {}),
    updatedAt: Number(row['updated_at']) || Date.now(),
  });

  return {
    state: parsed,
    backend: 'cloudflare_d1',
  };
}

async function syncTradeJournalRowsToD1(
  userSub: string,
  state: SyncedTradingState
): Promise<void> {
  const now = Date.now();
  const records: Array<{
    id: string;
    source: 'AI' | 'PAPER';
    symbol: string;
    category: string;
    side: string;
    status: string;
    entryPrice: number;
    stopLoss: number | null;
    takeProfit: number | null;
    leverage: number | null;
    marginUsdt: number | null;
    realizedPnlUsdt: number | null;
    createdAt: number;
    closedAt: number | null;
  }> = [];

  for (const item of state.aiPositions.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'].slice(0, 80) : '';
    const symbol = typeof p['symbol'] === 'string' ? p['symbol'].slice(0, 36) : '';
    const entryPrice = Number(p['entryPrice']);
    if (!id || !symbol || !Number.isFinite(entryPrice)) continue;

    records.push({
      id,
      source: 'AI',
      symbol,
      category: typeof p['category'] === 'string' ? p['category'].slice(0, 20) : 'linear',
      side: typeof p['side'] === 'string' ? p['side'].slice(0, 16) : 'LONG',
      status: typeof p['status'] === 'string' ? p['status'].slice(0, 24) : 'OPEN',
      entryPrice,
      stopLoss: Number.isFinite(Number(p['stopLoss'])) ? Number(p['stopLoss']) : null,
      takeProfit: Number.isFinite(Number(p['takeProfit1'])) ? Number(p['takeProfit1']) : null,
      leverage: Number.isFinite(Number(p['leverage'])) ? Number(p['leverage']) : null,
      marginUsdt: Number.isFinite(Number(p['marginUsdt'])) ? Number(p['marginUsdt']) : null,
      realizedPnlUsdt: Number.isFinite(Number(p['realizedPnlUsdt']))
        ? Number(p['realizedPnlUsdt'])
        : null,
      createdAt: Number.isFinite(Number(p['createdAt'])) ? Math.floor(Number(p['createdAt'])) : now,
      closedAt: Number.isFinite(Number(p['closedAt'])) ? Math.floor(Number(p['closedAt'])) : null,
    });
  }

  for (const item of state.paperPositions.slice(0, 60)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'].slice(0, 80) : '';
    const symbol = typeof p['symbol'] === 'string' ? p['symbol'].slice(0, 36) : '';
    const entryPrice = Number(p['entryPrice']);
    if (!id || !symbol || !Number.isFinite(entryPrice)) continue;

    records.push({
      id,
      source: 'PAPER',
      symbol,
      category: typeof p['category'] === 'string' ? p['category'].slice(0, 20) : 'linear',
      side: typeof p['side'] === 'string' ? p['side'].slice(0, 16) : 'LONG',
      status: typeof p['status'] === 'string' ? p['status'].slice(0, 24) : 'OPEN',
      entryPrice,
      stopLoss: Number.isFinite(Number(p['stopLoss'])) ? Number(p['stopLoss']) : null,
      takeProfit: Number.isFinite(Number(p['takeProfit'])) ? Number(p['takeProfit']) : null,
      leverage: Number.isFinite(Number(p['leverage'])) ? Number(p['leverage']) : null,
      marginUsdt: Number.isFinite(Number(p['marginUsed'])) ? Number(p['marginUsed']) : null,
      realizedPnlUsdt: Number.isFinite(Number(p['realizedPnl'])) ? Number(p['realizedPnl']) : null,
      createdAt: Number.isFinite(Number(p['openedAt'])) ? Math.floor(Number(p['openedAt'])) : now,
      closedAt: Number.isFinite(Number(p['closedAt'])) ? Math.floor(Number(p['closedAt'])) : null,
    });
  }

  // Upsert latest trade records into normalized SQL table (capped to recent 30 per sync for D1 write quota efficiency)
  for (const rec of records.slice(0, 30)) {
    await queryD1(
      `INSERT INTO trade_journal_records (
        id, user_sub, source, symbol, category, side, status,
        entry_price, stop_loss, take_profit, leverage, margin_usdt,
        realized_pnl_usdt, created_at, closed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_sub, id) DO UPDATE SET
        status = excluded.status,
        stop_loss = excluded.stop_loss,
        take_profit = excluded.take_profit,
        realized_pnl_usdt = excluded.realized_pnl_usdt,
        closed_at = excluded.closed_at,
        updated_at = excluded.updated_at`,
      [
        rec.id,
        userSub,
        rec.source,
        rec.symbol,
        rec.category,
        rec.side,
        rec.status,
        rec.entryPrice,
        rec.stopLoss,
        rec.takeProfit,
        rec.leverage,
        rec.marginUsdt,
        rec.realizedPnlUsdt,
        rec.createdAt,
        rec.closedAt,
        now,
      ]
    );
  }
}

export async function saveUserTradingState(
  user: GoogleSessionUser,
  state: SyncedTradingState
): Promise<{
  updatedAt: number;
  backend: 'cloudflare_d1' | 'session_memory';
}> {
  const savedAt = Date.now();
  const payloadToStore: SyncedTradingState = {
    ...state,
    updatedAt: savedAt,
  };

  if (!isD1Configured()) {
    fallbackUserStates.set(user.sub, payloadToStore);
    return {
      updatedAt: savedAt,
      backend: 'session_memory',
    };
  }

  await upsertGoogleUserInD1(user);

  await queryD1(
    `INSERT INTO user_trading_state (
      user_sub, active_pair_json, watchlist_json, alerts_json,
      paper_positions_json, ai_positions_json, preferences_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_sub) DO UPDATE SET
      active_pair_json = excluded.active_pair_json,
      watchlist_json = excluded.watchlist_json,
      alerts_json = excluded.alerts_json,
      paper_positions_json = excluded.paper_positions_json,
      ai_positions_json = excluded.ai_positions_json,
      preferences_json = excluded.preferences_json,
      updated_at = excluded.updated_at`,
    [
      user.sub,
      JSON.stringify(payloadToStore.activePair),
      JSON.stringify(payloadToStore.watchlistKeys),
      JSON.stringify(payloadToStore.alerts),
      JSON.stringify(payloadToStore.paperPositions),
      JSON.stringify(payloadToStore.aiPositions),
      JSON.stringify(payloadToStore.preferences),
      savedAt,
    ]
  );

  // Sync normalized relational trade journal rows (best-effort so primary snapshot never fails)
  try {
    await syncTradeJournalRowsToD1(user.sub, payloadToStore);
  } catch (err) {
    console.error('Non-fatal D1 trade_journal_records sync warning:', err);
  }

  return {
    updatedAt: savedAt,
    backend: 'cloudflare_d1',
  };
}
