import { AsyncLocalStorage } from 'node:async_hooks';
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
  capitalBotState?: Record<string, unknown> | null;
  quantAnalystHistory?: unknown[];
  quantWaitGuard?: Record<string, { reason: string; updatedAt: number }>;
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

export interface CloudflareD1QueryResult {
  success?: boolean;
  results?: D1QueryResultRow[];
  error?: string;
}

export interface CloudflareD1PreparedLike {
  bind(...values: Array<string | number | null>): CloudflareD1PreparedLike;
  all(): Promise<CloudflareD1QueryResult>;
  run?(): Promise<CloudflareD1QueryResult>;
}

export interface CloudflareD1BindingLike {
  prepare(query: string): CloudflareD1PreparedLike;
  batch?(statements: CloudflareD1PreparedLike[]): Promise<CloudflareD1QueryResult[]>;
}

export class D1SyncError extends Error {
  readonly publicMessage: string;

  constructor(internalMessage: string, publicMessage: string) {
    super(internalMessage);
    this.name = 'D1SyncError';
    this.publicMessage = publicMessage;
  }
}

export const INTERNAL_D1_CTX_HEADER = 'x-internal-d1-ctx';

const ACCOUNT_ID_REGEX = /^[a-f0-9]{32}$/i;
const DATABASE_ID_REGEX = /^[a-f0-9-]{32,36}$/i;

const globalD1 = globalThis as typeof globalThis & {
  __d1SchemaReadyKey?: string;
  __fallbackUserStates?: Map<string, SyncedTradingState>;
  __cfD1Als?: AsyncLocalStorage<CloudflareD1BindingLike | null>;
  __cfD1ReqBindings?: Map<string, CloudflareD1BindingLike>;
};

const fallbackUserStates = (globalD1.__fallbackUserStates ??= new Map());
const d1Als = (globalD1.__cfD1Als ??= new AsyncLocalStorage<CloudflareD1BindingLike | null>());
const requestD1Bindings = (globalD1.__cfD1ReqBindings ??= new Map());

export function registerRequestD1Binding(
  reqId: string,
  binding: CloudflareD1BindingLike | null
): void {
  if (!reqId || !binding) return;
  if (requestD1Bindings.size > 500) {
    const oldest = requestD1Bindings.keys().next().value;
    if (oldest) requestD1Bindings.delete(oldest);
  }
  requestD1Bindings.set(reqId, binding);
}

export function getRegisteredRequestD1Binding(
  reqId: string | undefined
): CloudflareD1BindingLike | null {
  if (!reqId) return null;
  return requestD1Bindings.get(reqId) ?? null;
}

export function unregisterRequestD1Binding(reqId: string | undefined): void {
  if (!reqId) return;
  requestD1Bindings.delete(reqId);
}

export function runWithCloudflareD1Binding<T>(
  binding: CloudflareD1BindingLike | null,
  fn: () => T
): T {
  return d1Als.run(binding, fn);
}

function getCloudflareD1Binding(): CloudflareD1BindingLike | null {
  const b = d1Als.getStore() ?? null;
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
    capital_bot_json TEXT DEFAULT 'null',
    quant_history_json TEXT DEFAULT '[]',
    quant_wait_guard_json TEXT DEFAULT '{}',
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

function sanitizeSqlParams(
  params: Array<string | number | null | undefined>
): Array<string | number | null> {
  return params.map((value) => {
    if (value === undefined || value === null) return null;
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    return String(value);
  });
}

function classifyD1Error(err: unknown, httpStatus?: number): D1SyncError {
  if (err instanceof D1SyncError) return err;
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();

  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('authentication') ||
    lower.includes('unauthorized') ||
    lower.includes('permission') ||
    lower.includes('not authorized')
  ) {
    return new D1SyncError(
      raw,
      'Izin tulis Cloud Database ditolak. Pastikan API Token memiliki izin Edit untuk database.'
    );
  }
  if (httpStatus === 404 || lower.includes('database not found') || lower.includes('not found')) {
    return new D1SyncError(
      raw,
      'ID Cloud Database tidak ditemukan. Periksa kembali variabel database di pengaturan server.'
    );
  }
  if (lower.includes('too big') || lower.includes('sqlite_toobig') || lower.includes('payload too large')) {
    return new D1SyncError(
      raw,
      'Ukuran data sinkronisasi melebihi batas baris database. Coba hapus sebagian riwayat lama.'
    );
  }
  if (lower.includes('abort') || lower.includes('timeout') || lower.includes('timed out')) {
    return new D1SyncError(
      raw,
      'Koneksi ke Cloud Database timeout. Silakan klik Simpan Cloud lagi.'
    );
  }
  if (lower.includes('different request') || lower.includes('i/o')) {
    return new D1SyncError(
      raw,
      'Koneksi database sedang sibuk oleh permintaan bersamaan. Silakan coba ulang.'
    );
  }
  if (lower.includes('constraint')) {
    return new D1SyncError(
      raw,
      'Skema tabel Cloud Database tidak cocok. Coba perbarui tabel dari Panduan & Database.'
    );
  }
  return new D1SyncError(raw, 'Gagal memproses sinkronisasi dengan Cloud Database.');
}

async function queryD1ViaRestApi(
  sql: string,
  safeParams: Array<string | number | null>
): Promise<D1QueryResultRow[]> {
  const cfg = getD1Config();
  if (!cfg.configured) {
    throw new D1SyncError(
      'Cloudflare D1 REST API belum dikonfigurasi.',
      'Cloud Database belum dikonfigurasi di pengaturan server.'
    );
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/d1/database/${cfg.databaseId}/query`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cfg.apiToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ sql, params: safeParams }),
    });

    const data = (await res.json().catch(() => null)) as D1ApiResponse | null;
    if (!res.ok || !data || !data.success) {
      const msg =
        data?.errors?.map((e) => e.message).filter(Boolean).join('; ') ||
        `HTTP ${res.status}`;
      console.error('Cloudflare D1 REST query error:', res.status, msg);
      throw classifyD1Error(new Error(msg), res.status);
    }

    const first = Array.isArray(data.result) ? data.result[0] : undefined;
    if (first && first.success === false) {
      throw classifyD1Error(new Error('Query ditolak oleh server database.'), res.status);
    }
    return Array.isArray(first?.results) ? first.results : [];
  } catch (err) {
    throw classifyD1Error(err);
  } finally {
    clearTimeout(timer);
  }
}

async function queryD1(
  sql: string,
  params: Array<string | number | null | undefined> = []
): Promise<D1QueryResultRow[]> {
  const safeParams = sanitizeSqlParams(params);
  const binding = getCloudflareD1Binding();
  const isReadQuery = /^\s*(SELECT|PRAGMA|EXPLAIN)\b/i.test(sql);

  if (binding) {
    try {
      const prepared = binding.prepare(sql);
      const executable = safeParams.length > 0 ? prepared.bind(...safeParams) : prepared;
      const res =
        !isReadQuery && typeof executable.run === 'function'
          ? await executable.run()
          : await executable.all();
      if (res && res.success === false) {
        throw new Error(res.error || 'Query D1 binding ditolak.');
      }
      return Array.isArray(res?.results) ? res.results : [];
    } catch (bindingErr) {
      console.error('Cloudflare D1 binding query error:', bindingErr);
      if (getD1Config().configured) {
        return queryD1ViaRestApi(sql, safeParams);
      }
      throw classifyD1Error(bindingErr);
    }
  }

  return queryD1ViaRestApi(sql, safeParams);
}

const REQUIRED_TRADING_STATE_COLUMNS: Array<{ name: string; alterSql: string }> = [
  {
    name: 'capital_bot_json',
    alterSql: `ALTER TABLE user_trading_state ADD COLUMN capital_bot_json TEXT`,
  },
  {
    name: 'quant_history_json',
    alterSql: `ALTER TABLE user_trading_state ADD COLUMN quant_history_json TEXT`,
  },
  {
    name: 'quant_wait_guard_json',
    alterSql: `ALTER TABLE user_trading_state ADD COLUMN quant_wait_guard_json TEXT`,
  },
];

export async function ensureD1Schema(force = false): Promise<void> {
  const binding = getCloudflareD1Binding();
  const cfg = getD1Config();
  if (!binding && !cfg.configured) return;

  const key = binding ? 'worker-binding-v3' : `${cfg.accountId}:${cfg.databaseId}:v3`;
  if (!force && globalD1.__d1SchemaReadyKey === key) return;

  for (const stmt of CLOUDFLARE_D1_SCHEMA_STATEMENTS) {
    await queryD1(stmt, []);
  }

  // Inspect existing columns via PRAGMA table_info so we only ALTER truly missing columns
  let existingCols = new Set<string>();
  try {
    const infoRows = await queryD1(`PRAGMA table_info(user_trading_state)`, []);
    existingCols = new Set(
      infoRows
        .map((r) => String(r['name'] ?? '').trim().toLowerCase())
        .filter((n) => n.length > 0)
    );
  } catch (err) {
    console.warn('D1 PRAGMA table_info notice:', err);
  }

  for (const col of REQUIRED_TRADING_STATE_COLUMNS) {
    if (existingCols.size > 0 && existingCols.has(col.name)) continue;
    try {
      await queryD1(col.alterSql, []);
    } catch (err) {
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
      if (!msg.includes('duplicate column') && !msg.includes('already exists')) {
        throw err;
      }
    }
  }
  globalD1.__d1SchemaReadyKey = key;
}

function isMissingTableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('no such table') ||
    msg.includes('no such column') ||
    msg.includes('has no column named')
  );
}

export async function upsertGoogleUserInD1(user: GoogleSessionUser): Promise<boolean> {
  if (!isD1Configured()) return false;
  await ensureD1Schema();

  const now = Date.now();
  const safeSub = String(user.sub || '').trim().slice(0, 128);
  const safeEmail = String(user.email || '').trim().slice(0, 256);
  const safeName = String(user.name || safeEmail.split('@')[0] || 'Trader').trim().slice(0, 128);
  const safePicture = String(user.picture || '').trim().slice(0, 512);

  if (!safeSub || !safeEmail) {
    throw new D1SyncError(
      'Invalid user session fields for D1 upsert.',
      'Sesi akun Google tidak lengkap. Silakan keluar lalu login ulang.'
    );
  }

  await queryD1(
    `INSERT INTO users (user_sub, email, name, picture, created_at, updated_at, last_login_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_sub) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       picture = excluded.picture,
       updated_at = excluded.updated_at,
       last_login_at = excluded.last_login_at`,
    [safeSub, safeEmail, safeName, safePicture, now, now, now]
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

  let capitalBotState: Record<string, unknown> | null = null;
  if (obj['capitalBotState'] && typeof obj['capitalBotState'] === 'object' && !Array.isArray(obj['capitalBotState'])) {
    const rawBot = obj['capitalBotState'] as Record<string, unknown>;
    const initCap = Number(rawBot['initialCapitalUsdt']);
    const cashBal = Number(rawBot['cashBalanceUsdt']);
    capitalBotState = {
      running: Boolean(rawBot['running']),
      initialCapitalUsdt: Number.isFinite(initCap) && initCap >= 1 ? Math.min(1_000_000, initCap) : 50,
      cashBalanceUsdt: Number.isFinite(cashBal) && cashBal >= 0 ? Math.min(10_000_000, cashBal) : 50,
      startedAt: Number.isFinite(Number(rawBot['startedAt'])) ? Number(rawBot['startedAt']) : null,
      lastScanAt: Number.isFinite(Number(rawBot['lastScanAt'])) ? Number(rawBot['lastScanAt']) : null,
      totalScans: Number.isFinite(Number(rawBot['totalScans'])) ? Math.max(0, Math.floor(Number(rawBot['totalScans']))) : 0,
      positions: Array.isArray(rawBot['positions']) ? rawBot['positions'].slice(0, 120) : [],
      logs: Array.isArray(rawBot['logs']) ? rawBot['logs'].slice(0, 60) : [],
      activeStrategyPlan:
        rawBot['activeStrategyPlan'] && typeof rawBot['activeStrategyPlan'] === 'object'
          ? rawBot['activeStrategyPlan']
          : null,
    };
  }

  const quantAnalystHistory = Array.isArray(obj['quantAnalystHistory'])
    ? obj['quantAnalystHistory'].slice(0, 12)
    : [];

  const quantWaitGuard: Record<string, { reason: string; updatedAt: number }> = {};
  if (obj['quantWaitGuard'] && typeof obj['quantWaitGuard'] === 'object' && !Array.isArray(obj['quantWaitGuard'])) {
    for (const [k, v] of Object.entries(obj['quantWaitGuard'] as Record<string, unknown>).slice(0, 40)) {
      if (v && typeof v === 'object') {
        const entry = v as Record<string, unknown>;
        const sym = k.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
        const updatedAtVal = Number(entry['updatedAt']);
        if (sym && Number.isFinite(updatedAtVal) && updatedAtVal > 0) {
          quantWaitGuard[sym] = {
            reason: typeof entry['reason'] === 'string' ? entry['reason'].slice(0, 280) : 'Wait & See',
            updatedAt: Math.floor(updatedAtVal),
          };
        }
      }
    }
  }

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
  let rows: D1QueryResultRow[];
  const selectSql = `SELECT active_pair_json, watchlist_json, alerts_json, paper_positions_json, ai_positions_json, capital_bot_json, quant_history_json, quant_wait_guard_json, preferences_json, updated_at
       FROM user_trading_state
       WHERE user_sub = ?
       LIMIT 1`;
  try {
    rows = await queryD1(selectSql, [userSub]);
  } catch (err) {
    if (isMissingTableError(err)) {
      globalD1.__d1SchemaReadyKey = undefined;
      await ensureD1Schema(true);
      rows = await queryD1(selectSql, [userSub]);
    } else {
      throw err;
    }
  }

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
    capitalBotState: safeJsonParse(row['capital_bot_json'], null),
    quantAnalystHistory: safeJsonParse(row['quant_history_json'], []),
    quantWaitGuard: safeJsonParse(row['quant_wait_guard_json'], {}),
    preferences: safeJsonParse(row['preferences_json'], {}),
    updatedAt: Number(row['updated_at']) || Date.now(),
  });

  return {
    state: parsed,
    backend: 'cloudflare_d1',
  };
}

export async function loadUserTradingStateIfNewer(
  userSub: string,
  sinceUpdatedAt: number
): Promise<{
  changed: boolean;
  updatedAt: number;
  state: SyncedTradingState | null;
  backend: 'cloudflare_d1' | 'session_memory';
}> {
  if (!Number.isFinite(sinceUpdatedAt) || sinceUpdatedAt <= 0) {
    const full = await loadUserTradingState(userSub);
    return {
      changed: Boolean(full.state),
      updatedAt: full.state?.updatedAt ?? 0,
      state: full.state,
      backend: full.backend,
    };
  }

  if (!isD1Configured()) {
    const mem = fallbackUserStates.get(userSub) ?? null;
    const memTs = mem?.updatedAt ?? 0;
    if (!mem || memTs <= sinceUpdatedAt) {
      return { changed: false, updatedAt: memTs, state: null, backend: 'session_memory' };
    }
    return { changed: true, updatedAt: memTs, state: mem, backend: 'session_memory' };
  }

  await ensureD1Schema();
  let rows: D1QueryResultRow[];
  const versionSql = `SELECT updated_at FROM user_trading_state WHERE user_sub = ? LIMIT 1`;
  try {
    rows = await queryD1(versionSql, [userSub]);
  } catch (err) {
    if (isMissingTableError(err)) {
      globalD1.__d1SchemaReadyKey = undefined;
      await ensureD1Schema(true);
      rows = await queryD1(versionSql, [userSub]);
    } else {
      throw err;
    }
  }

  const row = rows[0];
  const remoteUpdatedAt = row ? Number(row['updated_at']) || 0 : 0;
  if (!row || remoteUpdatedAt <= sinceUpdatedAt) {
    return {
      changed: false,
      updatedAt: remoteUpdatedAt,
      state: null,
      backend: 'cloudflare_d1',
    };
  }

  const full = await loadUserTradingState(userSub);
  return {
    changed: Boolean(full.state),
    updatedAt: full.state?.updatedAt ?? remoteUpdatedAt,
    state: full.state,
    backend: full.backend,
  };
}

async function syncTradeJournalRowsToD1(
  userSub: string,
  state: SyncedTradingState
): Promise<void> {
  const now = Date.now();
  type JournalRec = {
    id: string;
    source: 'AI' | 'PAPER' | 'CAPITAL_BOT';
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
  };
  const botRecords: JournalRec[] = [];
  const aiRecords: JournalRec[] = [];
  const paperRecords: JournalRec[] = [];

  const botPositions = Array.isArray(state.capitalBotState?.['positions'])
    ? (state.capitalBotState?.['positions'] as unknown[])
    : [];
  for (const item of botPositions.slice(0, 25)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'].slice(0, 80) : '';
    const symbol = typeof p['symbol'] === 'string' ? p['symbol'].slice(0, 36) : '';
    const entryPrice = Number(p['entryPrice']);
    if (!id || !symbol || !Number.isFinite(entryPrice)) continue;

    botRecords.push({
      id,
      source: 'CAPITAL_BOT',
      symbol,
      category: typeof p['category'] === 'string' ? p['category'].slice(0, 20) : 'linear',
      side: typeof p['side'] === 'string' ? p['side'].slice(0, 16) : 'LONG',
      status: typeof p['status'] === 'string' ? p['status'].slice(0, 24) : 'OPEN',
      entryPrice,
      stopLoss: Number.isFinite(Number(p['stopLoss'])) ? Number(p['stopLoss']) : null,
      takeProfit: Number.isFinite(Number(p['takeProfit2']))
        ? Number(p['takeProfit2'])
        : Number.isFinite(Number(p['takeProfit1']))
          ? Number(p['takeProfit1'])
          : null,
      leverage: Number.isFinite(Number(p['leverage'])) ? Number(p['leverage']) : null,
      marginUsdt: Number.isFinite(Number(p['marginUsdt'])) ? Number(p['marginUsdt']) : null,
      realizedPnlUsdt: Number.isFinite(Number(p['realizedPnlUsdt']))
        ? Number(p['realizedPnlUsdt'])
        : null,
      createdAt: Number.isFinite(Number(p['createdAt'])) ? Math.floor(Number(p['createdAt'])) : now,
      closedAt: Number.isFinite(Number(p['closedAt'])) ? Math.floor(Number(p['closedAt'])) : null,
    });
  }

  for (const item of state.aiPositions.slice(0, 20)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'].slice(0, 80) : '';
    const symbol = typeof p['symbol'] === 'string' ? p['symbol'].slice(0, 36) : '';
    const entryPrice = Number(p['entryPrice']);
    if (!id || !symbol || !Number.isFinite(entryPrice)) continue;

    aiRecords.push({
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
      realizedPnlUsdt: Number.isFinite(Number(p['realizedPnl']))
        ? Number(p['realizedPnl'])
        : Number.isFinite(Number(p['realizedPnlUsdt']))
          ? Number(p['realizedPnlUsdt'])
          : null,
      createdAt: Number.isFinite(Number(p['createdAt'])) ? Math.floor(Number(p['createdAt'])) : now,
      closedAt: Number.isFinite(Number(p['closedAt'])) ? Math.floor(Number(p['closedAt'])) : null,
    });
  }

  for (const item of state.paperPositions.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const id = typeof p['id'] === 'string' ? p['id'].slice(0, 80) : '';
    const symbol = typeof p['symbol'] === 'string' ? p['symbol'].slice(0, 36) : '';
    const entryPrice = Number(p['entryPrice']);
    if (!id || !symbol || !Number.isFinite(entryPrice)) continue;

    paperRecords.push({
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

  // Upsert balanced latest trade records (CAPITAL_BOT prioritized so AI positions never starve Bot Modal rows)
  const records = [...botRecords, ...aiRecords, ...paperRecords].slice(0, 50);
  for (const rec of records) {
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

function fitArrayJsonForD1(items: unknown[], maxBytes: number): string {
  let slice = items;
  let serialized = JSON.stringify(slice);
  while (slice.length > 0 && Buffer.byteLength(serialized, 'utf8') > maxBytes) {
    const nextLen = Math.max(0, Math.floor(slice.length * 0.75) - 1);
    slice = slice.slice(0, nextLen);
    serialized = JSON.stringify(slice);
  }
  return serialized;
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

  // Keep each JSON column comfortably below Cloudflare D1's 1 MB row/statement limit
  const activePairJson = JSON.stringify(payloadToStore.activePair);
  const watchlistJson = fitArrayJsonForD1(payloadToStore.watchlistKeys, 28_000);
  const alertsJson = fitArrayJsonForD1(payloadToStore.alerts, 64_000);
  const paperPositionsJson = fitArrayJsonForD1(payloadToStore.paperPositions, 160_000);
  const aiPositionsJson = fitArrayJsonForD1(payloadToStore.aiPositions, 180_000);

  let capitalBotJson = 'null';
  if (payloadToStore.capitalBotState) {
    const botCopy: Record<string, unknown> = { ...payloadToStore.capitalBotState };
    let serializedBot = JSON.stringify(botCopy);
    if (Buffer.byteLength(serializedBot, 'utf8') > 180_000) {
      const posArr = Array.isArray(botCopy['positions']) ? botCopy['positions'] : [];
      const logsArr = Array.isArray(botCopy['logs']) ? botCopy['logs'] : [];
      botCopy['logs'] = logsArr.slice(0, 30);
      botCopy['positions'] = JSON.parse(fitArrayJsonForD1(posArr, 140_000));
      serializedBot = JSON.stringify(botCopy);
    }
    capitalBotJson = serializedBot;
  }
  const quantHistoryJson = fitArrayJsonForD1(payloadToStore.quantAnalystHistory || [], 96_000);
  const quantWaitGuardJson = JSON.stringify(payloadToStore.quantWaitGuard || {});
  const preferencesJson = JSON.stringify(payloadToStore.preferences);

  const persistPrimarySnapshot = async () => {
    await upsertGoogleUserInD1(user);
    await queryD1(
      `INSERT INTO user_trading_state (
        user_sub, active_pair_json, watchlist_json, alerts_json,
        paper_positions_json, ai_positions_json, capital_bot_json,
        quant_history_json, quant_wait_guard_json, preferences_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_sub) DO UPDATE SET
        active_pair_json = excluded.active_pair_json,
        watchlist_json = excluded.watchlist_json,
        alerts_json = excluded.alerts_json,
        paper_positions_json = excluded.paper_positions_json,
        ai_positions_json = excluded.ai_positions_json,
        capital_bot_json = excluded.capital_bot_json,
        quant_history_json = excluded.quant_history_json,
        quant_wait_guard_json = excluded.quant_wait_guard_json,
        preferences_json = excluded.preferences_json,
        updated_at = excluded.updated_at`,
      [
        String(user.sub || '').trim().slice(0, 128),
        activePairJson,
        watchlistJson,
        alertsJson,
        paperPositionsJson,
        aiPositionsJson,
        capitalBotJson,
        quantHistoryJson,
        quantWaitGuardJson,
        preferencesJson,
        savedAt,
      ]
    );
  };

  try {
    await persistPrimarySnapshot();
  } catch (err) {
    if (isMissingTableError(err)) {
      globalD1.__d1SchemaReadyKey = undefined;
      await ensureD1Schema(true);
      await persistPrimarySnapshot();
    } else {
      throw err;
    }
  }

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
