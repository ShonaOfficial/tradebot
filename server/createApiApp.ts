import crypto from 'node:crypto';
import cookieParser from 'cookie-parser';
import express from 'express';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteUserSession,
  getRedirectUri,
  getUserSession,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  sanitizePictureUrl,
  saveUserSession,
} from './oauthHelpers.ts';
import {
  getD1SchemaSql,
  isD1Configured,
  loadUserTradingState,
  sanitizeTradingStatePayload,
  saveUserTradingState,
  upsertGoogleUserInD1,
} from './cloudflareD1.ts';
import {
  EXCHANGE_CATALOG,
  inspectTokenAcrossExchanges,
  scanCrossExchangeArbitrage,
  type ExchangeId,
} from './arbitrageService.ts';
import { getBybitDefaultFeeRates } from '../src/utils/bybitFees.ts';
import { computeIndicatorSnapshot } from '../src/utils/indicators.ts';
import { analyzeOrderbookDepth } from '../src/utils/orderbookAnalysis.ts';
import { computeTradingViewAiSignals } from '../src/utils/tradingViewAiModels.ts';
import {
  buildProjectionLine,
  detectChartPatternsAndSignals,
  normalizePatternLines,
} from '../src/utils/patternDetector.ts';
import {
  mapOptionTickerItem,
  mapTickerItem,
  type CachedInstMeta,
} from '../src/utils/bybitTaxonomy.ts';
import type {
  AINewsHeadline,
  AIPatternLine,
  BybitFeeSchedule,
  Candle,
} from '../src/types/trading.ts';

const BYBIT_REST_HOSTS = [
  'https://api.bybit.com',
  'https://api.bytick.com',
  'https://api.bybitglobal.com',
];

let cachedAiKey = '';
let cachedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!cachedAiClient || cachedAiKey !== apiKey) {
    cachedAiKey = apiKey;
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

async function generateContentWithRetry(
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  maxRetries = 2
) {
  const ai = getAiClient();
  let lastErr: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message || '').toLowerCase();
      const status = Number(err?.status || err?.code || 0);
      const isTransient =
        status === 503 ||
        status === 429 ||
        msg.includes('503') ||
        msg.includes('unavailable') ||
        msg.includes('high demand') ||
        msg.includes('overloaded');
      if (!isTransient || attempt >= maxRetries) {
        throw err;
      }
      const delayMs = 700 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

async function fetchBybitPublic(endpointPath: string): Promise<any> {
  let lastError: Error | null = null;

  for (const host of BYBIT_REST_HOSTS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${host}${endpointPath}`, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'BybitPulseTerminal/1.0',
        },
      });
      clearTimeout(timer);

      if (!res.ok) {
        lastError = new Error(`Bybit ${host} responded with HTTP ${res.status}`);
        continue;
      }

      const json = await res.json();
      if (json.retCode !== 0) {
        lastError = new Error(json.retMsg || `Bybit API retCode ${json.retCode}`);
        continue;
      }
      return json.result;
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError || new Error('Gagal terhubung ke API publik Bybit');
}

function sanitizeSymbol(raw: unknown): string {
  const s = String(raw || 'BTCUSDT')
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');
  return s.length >= 3 && s.length <= 36 ? s : 'BTCUSDT';
}

function sanitizeCategory(raw: unknown): 'linear' | 'spot' | 'inverse' | 'option' {
  const val = String(raw || 'linear').toLowerCase();
  if (val === 'spot' || val === 'inverse' || val === 'option') return val;
  return 'linear';
}

function sanitizeInterval(raw: unknown): string {
  const allowed = new Set(['1', '3', '5', '15', '30', '60', '120', '240', 'D', 'W']);
  const val = String(raw || '15');
  return allowed.has(val) ? val : '15';
}

let instrumentMetaCache: Map<string, CachedInstMeta> = new Map();
let instrumentMetaFetchedAt = 0;

async function getInstrumentMetaMap(): Promise<Map<string, CachedInstMeta>> {
  const now = Date.now();
  if (instrumentMetaCache.size > 0 && now - instrumentMetaFetchedAt < 5 * 60 * 1000) {
    return instrumentMetaCache;
  }

  const nextMap = new Map<string, CachedInstMeta>();
  const jobs: { cat: 'linear' | 'spot' | 'inverse'; status?: string }[] = [
    { cat: 'linear' },
    { cat: 'linear', status: 'PreLaunch' },
    { cat: 'spot' },
    { cat: 'spot', status: 'PreLaunch' },
    { cat: 'inverse' },
  ];

  await Promise.allSettled(
    jobs.map(async ({ cat, status }) => {
      let cursor = '';
      for (let page = 0; page < 3; page++) {
        const statusParam = status ? `&status=${status}` : '';
        const qs = cursor
          ? `/v5/market/instruments-info?category=${cat}&limit=1000${statusParam}&cursor=${encodeURIComponent(cursor)}`
          : `/v5/market/instruments-info?category=${cat}&limit=1000${statusParam}`;
        const res = await fetchBybitPublic(qs);
        const list = Array.isArray(res?.list) ? res.list : [];
        for (const info of list) {
          if (!info.symbol) continue;
          nextMap.set(`${cat}:${info.symbol}`, {
            baseCoin: String(info.baseCoin || ''),
            quoteCoin: String(info.quoteCoin || ''),
            symbolType: String(info.symbolType || ''),
            contractType:
              cat === 'spot' ? 'Spot' : String(info.contractType || 'LinearPerpetual'),
            launchTime: Number(info.launchTime) || 0,
            deliveryTime: Number(info.deliveryTime) || 0,
            isPreListing: Boolean(info.isPreListing) || info.status === 'PreLaunch',
            tags: Array.isArray(info.tags) ? info.tags.map(String) : [],
            fullName: String(info.fullName || ''),
            tickSize: Number(info.priceFilter?.tickSize) || 0,
          });
        }
        if (!res?.nextPageCursor) break;
        cursor = res.nextPageCursor;
      }
    })
  );

  if (nextMap.size > 0) {
    instrumentMetaCache = nextMap;
    instrumentMetaFetchedAt = now;
  }
  return instrumentMetaCache;
}

const tickersResponseCache = new Map<string, { ts: number; payload: any }>();

interface GroundedNewsDigest {
  fetchedAt: number;
  summaryText: string;
  headlines: AINewsHeadline[];
}

const newsDigestCache = new Map<string, GroundedNewsDigest>();
const NEWS_CACHE_TTL_MS = 3 * 60 * 1000;

interface BybitAnnouncementCache {
  fetchedAt: number;
  items: {
    title: string;
    description: string;
    type: string;
    tags: string[];
    url: string;
    publishTime: number;
  }[];
}
let bybitAnnouncementCache: BybitAnnouncementCache | null = null;

async function fetchBybitOfficialAnnouncements(baseCoin: string): Promise<{
  headlines: AINewsHeadline[];
  summaryLines: string[];
}> {
  try {
    if (!bybitAnnouncementCache || Date.now() - bybitAnnouncementCache.fetchedAt > NEWS_CACHE_TTL_MS) {
      const result = await fetchBybitPublic('/v5/announcements/index?locale=en-US&limit=20');
      const rawList = Array.isArray(result?.list) ? result.list : [];
      bybitAnnouncementCache = {
        fetchedAt: Date.now(),
        items: rawList.map((item: any) => ({
          title: String(item?.title || '').trim(),
          description: String(item?.description || '').trim(),
          type: String(item?.type?.title || 'Bybit News'),
          tags: Array.isArray(item?.tags) ? item.tags.map(String) : [],
          url: String(item?.url || 'https://announcements.bybit.com/en-US/'),
          publishTime: Number(item?.publishTime) || 0,
        })),
      };
    }

    const items = bybitAnnouncementCache.items.filter((x) => x.title.length > 0);
    const coinUpper = baseCoin.toUpperCase();

    // Prioritize announcements directly mentioning the active baseCoin, then latest exchange/listing updates
    const coinMatched = items.filter(
      (x) =>
        x.title.toUpperCase().includes(coinUpper) ||
        x.description.toUpperCase().includes(coinUpper)
    );
    const generalNews = items.filter((x) => !coinMatched.includes(x)).slice(0, 3);
    const selected = [...coinMatched.slice(0, 2), ...generalNews].slice(0, 3);

    const headlines: AINewsHeadline[] = selected.map((item) => ({
      title: `[Bybit] ${item.title}`,
      source: 'Bybit Official',
      url: item.url,
      category: 'BYBIT_OFFICIAL',
    }));

    const summaryLines = selected.map(
      (item) => `- [Bybit ${item.type}] ${item.title}${item.tags.length ? ` (${item.tags.join(', ')})` : ''}`
    );

    return { headlines, summaryLines };
  } catch {
    return { headlines: [], summaryLines: [] };
  }
}

function extractBaseCoinSymbol(symbol: string): string {
  const clean = symbol.toUpperCase();
  if (clean.includes('-')) return clean.split('-')[0] || clean;
  return clean.replace(/(USDT|USDC|USD|PERP|BTC|ETH)$/i, '') || clean;
}

async function fetchGroundedCryptoAndMacroNews(symbol: string): Promise<GroundedNewsDigest> {
  const baseCoin = extractBaseCoinSymbol(symbol);
  const cacheKey = baseCoin || 'CRYPTO';
  const cached = newsDigestCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < NEWS_CACHE_TTL_MS) {
    return cached;
  }

  const bybitPromise = fetchBybitOfficialAnnouncements(baseCoin);

  const searchPromise = (async () => {
    try {
      const queryPrompt = `Cari dan rangkum berita terbaru hari ini (24-48 jam terakhir) dari SELURUH MEDIA GLOBAL terkemuka (Reuters, Bloomberg, CNBC, Financial Times, CoinDesk, Cointelegraph, The Block, Decrypt, Investing.com) SERTA berita/pengumuman resmi dari bursa BYBIT (Bybit Announcements / Bybit Blog / listing & delisting Bybit) yang memengaruhi ${baseCoin} dan pasar kripto global:
1. Makro Ekonomi Global & Geopolitik: keputusan suku bunga The Fed/FOMC, inflasi AS (CPI/PCE), pergerakan DXY & yield obligasi, indeks S&P500/Nasdaq, kebijakan bank sentral global, dan risiko geopolitik terkini.
2. Berita Kripto & Institusi Global: arus dana Spot ETF BTC/ETH, regulasi SEC/global, aksi whale/likuidasi besar, upgrade jaringan, atau adopsi institusi.
3. Berita Terkait Koin ${baseCoin} & Pengumuman Resmi Bybit (listing baru, launchpool, kontrak perpetual/spot baru, atau update ekosistem ${baseCoin}).

Berikan ringkasan objektif dan padat dalam Bahasa Indonesia (maksimal 7 poin utama) beserta arah sentimennya (Bullish / Bearish / Netral).`;

      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('News search timeout')), 8000)
      );

      const searchRes = await Promise.race([
        generateContentWithRetry(
          {
            model: 'gemini-4-hydrogen',
            contents: queryPrompt,
            config: {
              tools: [{ googleSearch: {} }],
            },
          },
          1
        ),
        timeoutPromise,
      ]);

      const summaryText = (searchRes.text ?? '').trim();
      const rawChunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const seenUrls = new Set<string>();
      const headlines: AINewsHeadline[] = [];

      for (const chunk of rawChunks) {
        const web = (chunk as any)?.web;
        const uri = typeof web?.uri === 'string' ? web.uri : '';
        const title = typeof web?.title === 'string' ? web.title.trim() : '';
        if (!uri || !title || seenUrls.has(uri)) continue;
        seenUrls.add(uri);
        let source = '';
        try {
          source = new URL(uri).hostname.replace(/^www\./, '');
        } catch {
          source = 'Global Media';
        }
        const isBybit = source.toLowerCase().includes('bybit');
        headlines.push({
          title,
          source: isBybit ? 'Bybit Official' : source,
          url: uri,
          category: isBybit ? 'BYBIT_OFFICIAL' : 'GLOBAL_MEDIA',
        });
        if (headlines.length >= 6) break;
      }

      return { summaryText, headlines };
    } catch {
      return { summaryText: '', headlines: [] as AINewsHeadline[] };
    }
  })();

  const [bybitRes, searchRes] = await Promise.all([bybitPromise, searchPromise]);

  // Merge Bybit official announcements + global media grounded sources cleanly without duplicate URLs
  const mergedHeadlines: AINewsHeadline[] = [];
  const seen = new Set<string>();
  for (const h of [...bybitRes.headlines, ...searchRes.headlines]) {
    const key = (h.url || h.title).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    mergedHeadlines.push(h);
    if (mergedHeadlines.length >= 8) break;
  }

  const bybitSection =
    bybitRes.summaryLines.length > 0
      ? `\n\nPENGUMUMAN RESMI BYBIT TERBARU:\n${bybitRes.summaryLines.join('\n')}`
      : '';

  const combinedSummary =
    (searchRes.summaryText ||
      `Berita media global sedang dimuat ulang; fokus pada struktur teknikal ${baseCoin} dan pengumuman resmi Bybit terkini.`) +
    bybitSection;

  const digest: GroundedNewsDigest = {
    fetchedAt: Date.now(),
    summaryText: combinedSummary,
    headlines: mergedHeadlines,
  };

  newsDigestCache.set(cacheKey, digest);
  return digest;
}

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_SCOPE = 'openid email profile';

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
};

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '8mb' }));
  app.use(cookieParser());

  // 0a. Google OAuth 2.0 Authorization URL (Popup flow with PKCE + browser-bound CSRF nonce)
  app.get('/api/auth/url', (_req, res) => {
    const clientId = (process.env['GOOGLE_CLIENT_ID'] || '').trim();
    const clientSecret = (process.env['GOOGLE_CLIENT_SECRET'] || '').trim();
    if (!clientId || !clientSecret) {
      res.status(500).json({
        ok: false,
        error:
          'GOOGLE_CLIENT_ID dan GOOGLE_CLIENT_SECRET belum diisi di Settings > Secrets.',
      });
      return;
    }

    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_BASE,
      maxAge: 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: GOOGLE_SCOPE,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });

    res.json({
      ok: true,
      url: `${GOOGLE_AUTHORIZE_URL}?${params.toString()}`,
    });
  });

  // 0b. Google OAuth 2.0 Callback Handler (both with and without trailing slash)
  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const oauthError = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
    const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
    const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (oauthError || !code) {
      res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, oauthError || 'Kode otorisasi Google tidak ditemukan.'));
      return;
    }

    const stateCheck = consumeOAuthState(state, stateNonce);
    if (!stateCheck.valid) {
      res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'Sesi verifikasi OAuth tidak valid atau kadaluarsa. Pastikan cookie pihak ketiga diizinkan lalu coba lagi.'
          )
        );
      return;
    }

    try {
      const clientId = (process.env['GOOGLE_CLIENT_ID'] || '').trim();
      const clientSecret = (process.env['GOOGLE_CLIENT_SECRET'] || '').trim();
      if (!clientId || !clientSecret) {
        throw new Error('Kredensial Google OAuth belum dikonfigurasi di server.');
      }

      const tokenResp = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          client_secret: clientSecret,
          code,
          code_verifier: stateCheck.codeVerifier,
          redirect_uri: getRedirectUri('/auth/callback'),
        }),
      });

      const tokenData = (await tokenResp.json().catch(() => null)) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      } | null;

      if (!tokenResp.ok || !tokenData?.access_token) {
        throw new Error(tokenData?.error_description || tokenData?.error || 'Gagal menukar token Google.');
      }

      const profileResp = await fetch(GOOGLE_USERINFO_URL, {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/json',
        },
      });

      const profile = (await profileResp.json().catch(() => null)) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
      } | null;

      if (!profileResp.ok || !profile?.sub || !profile?.email) {
        throw new Error('Gagal membaca profil akun Google.');
      }

      const sessionUser = {
        sub: String(profile.sub),
        email: String(profile.email),
        name: String(profile.name || profile.email.split('@')[0] || 'Trader'),
        picture: sanitizePictureUrl(profile.picture),
      };

      try {
        await upsertGoogleUserInD1(sessionUser);
      } catch (d1Err) {
        console.error('Non-fatal Cloudflare D1 user upsert error on login:', d1Err);
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      const sessionCookieValue = saveUserSession(sessionId, sessionUser);
      res.cookie(SESSION_COOKIE_NAME, sessionCookieValue, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });

      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('Google OAuth callback error:', err);
      res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Autentikasi Google gagal. Silakan coba lagi.'));
    }
  });

  // 0c. Auth & Cloudflare D1 Status
  app.get('/api/auth/status', (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const user = getUserSession(sid);
    res.json({
      ok: true,
      connected: Boolean(user),
      user,
      oauthConfigured: Boolean(
        (process.env['GOOGLE_CLIENT_ID'] || '').trim() &&
          (process.env['GOOGLE_CLIENT_SECRET'] || '').trim()
      ),
      d1Configured: isD1Configured(),
      redirectUri: getRedirectUri('/auth/callback'),
    });
  });

  // 0d. Logout (CSRF Origin check enforced for SameSite=None cookie mutation)
  app.post('/api/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ ok: false, error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteUserSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // 0e. Cloudflare D1 SQL State Read (Authenticated Google user only)
  app.get('/api/sync/state', async (req, res) => {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const user = getUserSession(sid);
    if (!user) {
      res.status(401).json({ ok: false, error: 'Silakan login dengan Google terlebih dahulu.' });
      return;
    }

    try {
      const result = await loadUserTradingState(user.sub);
      res.json({
        ok: true,
        state: result.state,
        backend: result.backend,
      });
    } catch (err) {
      console.error('Failed to load state from Cloudflare D1:', err);
      res.status(500).json({
        ok: false,
        error: 'Gagal memuat data sinkronisasi dari Cloud Database.',
      });
    }
  });

  // 0f. Cloudflare D1 SQL State Save (Authenticated Google user + Origin CSRF check)
  app.put('/api/sync/state', async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ ok: false, error: 'Forbidden origin' });
      return;
    }
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const user = getUserSession(sid);
    if (!user) {
      res.status(401).json({ ok: false, error: 'Silakan login dengan Google terlebih dahulu.' });
      return;
    }

    const sanitized = sanitizeTradingStatePayload(req.body);
    if (!sanitized) {
      res.status(400).json({ ok: false, error: 'Payload sinkronisasi tidak valid.' });
      return;
    }

    try {
      const saved = await saveUserTradingState(user, sanitized);
      res.json({
        ok: true,
        updatedAt: saved.updatedAt,
        backend: saved.backend,
      });
    } catch (err) {
      console.error('Failed to save state to Cloudflare D1:', err);
      res.status(500).json({
        ok: false,
        error: 'Gagal menyimpan data sinkronisasi ke Cloud Database.',
      });
    }
  });

  // 0h. Multi-Exchange Public API Arbitrage Scanner (Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, HTX, MEXC)
  const parseArbitrageQuery = (query: Record<string, unknown>) => {
    const capitalRaw = Number(query['capital']);
    const capitalUsdt =
      Number.isFinite(capitalRaw) && capitalRaw >= 10
        ? Math.min(10_000_000, capitalRaw)
        : 1000;

    const minVolRaw = Number(query['minVolume']);
    const minVolumeUsd =
      Number.isFinite(minVolRaw) && minVolRaw >= 0
        ? Math.min(1_000_000_000, minVolRaw)
        : 50_000;

    const maxSpreadRaw = Number(query['maxSpread']);
    const maxSpreadPct =
      Number.isFinite(maxSpreadRaw) && maxSpreadRaw >= 0.5
        ? Math.min(50, maxSpreadRaw)
        : 25;

    const onlyVerifiedOpen = String(query['onlyVerifiedOpen'] || '') === 'true';
    const onlySufficientQty = String(query['onlySufficientQty'] || '') === 'true';
    const forceRefresh = String(query['refresh'] || '') === 'true';
    const search = String(query['search'] || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 16);

    const coin = String(query['coin'] || 'BTC')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 16);

    const tokenQtyRaw = Number(query['tokenQty']);
    const targetTokenQty =
      Number.isFinite(tokenQtyRaw) && tokenQtyRaw > 0
        ? Math.min(1_000_000_000_000, tokenQtyRaw)
        : undefined;

    let exchanges: ExchangeId[] | undefined;
    if (typeof query['exchanges'] === 'string' && query['exchanges'].trim().length > 0) {
      const validSet = new Set<string>(Object.keys(EXCHANGE_CATALOG));
      const parsed = query['exchanges']
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is ExchangeId => validSet.has(s));
      if (parsed.length >= 2) {
        exchanges = parsed;
      }
    }

    return {
      capitalUsdt,
      minVolumeUsd,
      maxSpreadPct,
      onlyVerifiedOpen,
      onlySufficientQty,
      forceRefresh,
      search,
      exchanges,
      coin: coin || 'BTC',
      targetTokenQty,
    };
  };

  app.get('/api/arbitrage/scan', async (req, res) => {
    try {
      const parsed = parseArbitrageQuery(req.query as Record<string, unknown>);
      const data = await scanCrossExchangeArbitrage({
        capitalUsdt: parsed.capitalUsdt,
        minVolumeUsd: parsed.minVolumeUsd,
        maxSpreadPct: parsed.maxSpreadPct,
        exchanges: parsed.exchanges,
        onlyVerifiedOpen: parsed.onlyVerifiedOpen,
        onlySufficientQty: parsed.onlySufficientQty,
        search: parsed.search,
        forceRefresh: parsed.forceRefresh,
      });

      res.json({ ok: true, ...data });
    } catch (err) {
      console.error('Arbitrage scan error:', err);
      res.status(502).json({
        ok: false,
        error: 'Gagal memindai data arbitrase dari API publik exchange.',
      });
    }
  });

  // 0i. Per-Token Cross-Exchange Matrix (Live Orderbook Depth, Spot Fees, Network Withdraw Fees & Kirim/Terima Status)
  app.get('/api/arbitrage/token', async (req, res) => {
    try {
      const parsed = parseArbitrageQuery(req.query as Record<string, unknown>);
      if (!parsed.coin) {
        res.status(400).json({ ok: false, error: 'Simbol koin tidak valid.' });
        return;
      }

      const result = await inspectTokenAcrossExchanges(
        parsed.coin,
        parsed.capitalUsdt,
        parsed.targetTokenQty
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      console.error('Arbitrage token inspect error:', err);
      res.status(502).json({
        ok: false,
        error: 'Gagal memuat detail biaya dan status jaringan token.',
      });
    }
  });

  // 0j. Real-Time Arbitrage SSE Stream (Live Prices + Live 20-Level Orderbook Token Quantities every ~2s)
  app.get('/api/arbitrage/stream', (req, res) => {
    const parsed = parseArbitrageQuery(req.query as Record<string, unknown>);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let inFlight = false;

    const pushTick = async () => {
      if (closed || inFlight) return;
      inFlight = true;
      try {
        const [scan, token] = await Promise.all([
          scanCrossExchangeArbitrage({
            capitalUsdt: parsed.capitalUsdt,
            minVolumeUsd: parsed.minVolumeUsd,
            maxSpreadPct: parsed.maxSpreadPct,
            exchanges: parsed.exchanges,
            onlyVerifiedOpen: parsed.onlyVerifiedOpen,
            onlySufficientQty: parsed.onlySufficientQty,
            search: parsed.search,
            forceRefresh: false,
          }),
          inspectTokenAcrossExchanges(parsed.coin, parsed.capitalUsdt, parsed.targetTokenQty),
        ]);

        if (!closed) {
          res.write(`event: snapshot\ndata: ${JSON.stringify({ ok: true, scan, token })}\n\n`);
        }
      } catch (err) {
        if (!closed) {
          res.write(
            `event: error\ndata: ${JSON.stringify({ ok: false, error: 'Gagal memperbarui stream real-time.' })}\n\n`
          );
        }
      } finally {
        inFlight = false;
      }
    };

    void pushTick();
    const tickTimer = setInterval(() => {
      void pushTick();
    }, 2200);

    const heartbeatTimer = setInterval(() => {
      if (!closed) res.write(': ping\n\n');
    }, 15000);

    req.on('close', () => {
      closed = true;
      clearInterval(tickTimer);
      clearInterval(heartbeatTimer);
    });
  });

  // 0g. Static Cloudflare D1 SQL DDL helper (no secrets exposed)
  app.get('/api/sync/schema-sql', (_req, res) => {
    res.json({
      ok: true,
      sql: getD1SchemaSql(),
      d1Configured: isD1Configured(),
    });
  });

  // 1. Bybit Public Tickers (ALL Linear, Spot, and Inverse coins enriched with Bybit taxonomy)
  app.get('/api/bybit/tickers', async (req, res) => {
    try {
      const requestedCategory = String(req.query.category || 'all').toLowerCase();
      const cacheKey =
        requestedCategory === 'linear' ||
        requestedCategory === 'spot' ||
        requestedCategory === 'inverse'
          ? requestedCategory
          : 'all';

      const cached = tickersResponseCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 400) {
        return res.json(cached.payload);
      }

      const categories: ('linear' | 'spot' | 'inverse')[] =
        cacheKey === 'linear' || cacheKey === 'spot' || cacheKey === 'inverse'
          ? [cacheKey]
          : ['linear', 'spot', 'inverse'];

      const [metaMap, ...settled] = await Promise.all([
        getInstrumentMetaMap(),
        ...categories.map(async (cat) => {
          const result = await fetchBybitPublic(`/v5/market/tickers?category=${cat}`);
          const list = Array.isArray(result?.list) ? result.list : [];
          return { cat, list };
        }),
      ]);

      const allTickers: any[] = [];
      const counts = { linear: 0, spot: 0, inverse: 0 };

      for (const entry of settled) {
        if (entry && Array.isArray(entry.list)) {
          const mapped = entry.list
            .filter((item: any) => typeof item.symbol === 'string' && item.symbol.length > 0)
            .map((item: any) => mapTickerItem(item, entry.cat, metaMap));
          counts[entry.cat] = mapped.length;
          allTickers.push(...mapped);
        }
      }

      if (allTickers.length === 0) {
        throw new Error('Gagal mengambil daftar koin dari API publik Bybit');
      }

      allTickers.sort((a, b) => b.turnover24h - a.turnover24h);

      const payload = {
        ok: true,
        total: allTickers.length,
        counts,
        tickers: allTickers,
      };
      tickersResponseCache.set(cacheKey, { ts: Date.now(), payload });
      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit tickers error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 1b. Bybit Public Options Tickers (BTC, ETH, SOL)
  app.get('/api/bybit/options', async (_req, res) => {
    try {
      const baseCoins = ['BTC', 'ETH', 'SOL'];
      const settled = await Promise.allSettled(
        baseCoins.map(async (base) => {
          const result = await fetchBybitPublic(
            `/v5/market/tickers?category=option&baseCoin=${base}`
          );
          const list = Array.isArray(result?.list) ? result.list : [];
          return list.map((item: any) => mapOptionTickerItem(item, base));
        })
      );

      const options: any[] = [];
      for (const s of settled) {
        if (s.status === 'fulfilled') options.push(...s.value);
      }
      options.sort((a, b) => b.turnover24h - a.turnover24h || b.openInterest - a.openInterest);

      res.json({ ok: true, total: options.length, options });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit options error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 2. Bybit Public Kline / Candlestick History
  app.get('/api/bybit/kline', async (req, res) => {
    try {
      let symbol = sanitizeSymbol(req.query.symbol);
      let category = sanitizeCategory(req.query.category);
      const interval = sanitizeInterval(req.query.interval);
      const limit = Math.min(Math.max(Number(req.query.limit) || 250, 20), 500);

      // Bybit v5 does not expose kline for option contracts -> show underlying perpetual chart
      if (category === 'option') {
        const base = symbol.split('-')[0] || 'BTC';
        symbol = `${base}USDT`;
        category = 'linear';
      }

      const result = await fetchBybitPublic(
        `/v5/market/kline?category=${category}&symbol=${symbol}&interval=${interval}&limit=${limit}`
      );
      const rawList = Array.isArray(result?.list) ? result.list : [];

      // Bybit returns newest first -> reverse to ascending chronological order
      const candles = rawList
        .map((row: string[]) => ({
          time: Math.floor(Number(row[0]) / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          turnover: Number(row[6]),
        }))
        .reverse();

      res.json({ ok: true, symbol, category, interval, candles });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit kline error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 3. Bybit Public Orderbook Snapshot
  app.get('/api/bybit/orderbook', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol);
      const category = sanitizeCategory(req.query.category);
      const limit = Math.min(Math.max(Number(req.query.limit) || 25, 1), 50);

      const result = await fetchBybitPublic(
        `/v5/market/orderbook?category=${category}&symbol=${symbol}&limit=${limit}`
      );

      const rawBids: [string, string][] = Array.isArray(result?.b) ? result.b : [];
      const rawAsks: [string, string][] = Array.isArray(result?.a) ? result.a : [];

      res.json({
        ok: true,
        symbol,
        category,
        bids: rawBids.map(([p, s]) => ({ price: Number(p), size: Number(s) })),
        asks: rawAsks.map(([p, s]) => ({ price: Number(p), size: Number(s) })),
        ts: Number(result?.ts) || Date.now(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit orderbook error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 4. Bybit Public Recent Trades
  app.get('/api/bybit/trades', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol);
      const category = sanitizeCategory(req.query.category);
      const limit = Math.min(Math.max(Number(req.query.limit) || 40, 1), 60);

      const result = await fetchBybitPublic(
        `/v5/market/recent-trade?category=${category}&symbol=${symbol}&limit=${limit}`
      );

      const rawList = Array.isArray(result?.list) ? result.list : [];
      const trades = rawList.map((t: any) => ({
        id: String(t.execId || `${t.time}-${t.price}-${Math.random()}`),
        time: Number(t.time) || Date.now(),
        price: Number(t.price) || 0,
        size: Number(t.size) || 0,
        side: t.side === 'Buy' ? 'Buy' : 'Sell',
        isBlockTrade: Boolean(t.isBlockTrade),
      }));

      res.json({ ok: true, symbol, category, trades });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit trades error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 5. Bybit Public Instruments Spec (tickSize, qtyStep, maxLeverage)
  app.get('/api/bybit/instruments', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol);
      const category = sanitizeCategory(req.query.category);
      const result = await fetchBybitPublic(
        `/v5/market/instruments-info?category=${category}&symbol=${symbol}`
      );
      const info = Array.isArray(result?.list) ? result.list[0] : null;
      if (!info) {
        return res.status(404).json({ ok: false, error: `Instrument ${symbol} (${category}) not found` });
      }

      const qtyStep =
        Number(info.lotSizeFilter?.qtyStep) ||
        Number(info.lotSizeFilter?.basePrecision) ||
        0.001;
      const maxLeverage =
        category === 'spot' || category === 'option'
          ? 1
          : Number(info.leverageFilter?.maxLeverage) || 50;

      res.json({
        ok: true,
        spec: {
          symbol: info.symbol,
          category,
          baseCoin: info.baseCoin,
          quoteCoin: info.quoteCoin,
          tickSize: Number(info.priceFilter?.tickSize) || 0.01,
          qtyStep,
          minOrderQty: Number(info.lotSizeFilter?.minOrderQty) || qtyStep,
          maxLeverage,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit instrument error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 5a. Bybit Server Trading Fee Schedule (supports signed /v5/account/fee-rate when BYBIT_API_KEY exists, plus public VIP 0 & live funding/delivery info)
  const feeRateCache = new Map<string, { ts: number; feeRate: BybitFeeSchedule }>();
  app.get('/api/bybit/fee-rate', async (req, res) => {
    try {
      const symbol = sanitizeSymbol(req.query.symbol);
      const category = sanitizeCategory(req.query.category);
      const cacheKey = `${category}:${symbol}`;
      const cached = feeRateCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < 60 * 1000) {
        return res.json({ ok: true, feeRate: cached.feeRate });
      }

      const defaults = getBybitDefaultFeeRates(category);
      let makerFeeRate = defaults.makerFeeRate;
      let takerFeeRate = defaults.takerFeeRate;
      let vipTierLabel = 'Bybit VIP 0';
      let source: BybitFeeSchedule['source'] = 'bybit_vip0_server';

      // Optional authenticated Bybit account fee rate sync (when server secrets are configured)
      const bybitApiKey = process.env.BYBIT_API_KEY?.trim();
      const bybitApiSecret = process.env.BYBIT_API_SECRET?.trim();
      if (bybitApiKey && bybitApiSecret) {
        try {
          const timestamp = String(Date.now());
          const recvWindow = '5000';
          const qs =
            category === 'option'
              ? `category=option&baseCoin=${encodeURIComponent(symbol.split('-')[0] || 'BTC')}`
              : `category=${category}&symbol=${encodeURIComponent(symbol)}`;
          const signPayload = `${timestamp}${bybitApiKey}${recvWindow}${qs}`;
          const sign = crypto
            .createHmac('sha256', bybitApiSecret)
            .update(signPayload)
            .digest('hex');

          const acctRes = await fetch(`https://api.bybit.com/v5/account/fee-rate?${qs}`, {
            headers: {
              'X-BAPI-API-KEY': bybitApiKey,
              'X-BAPI-SIGN': sign,
              'X-BAPI-TIMESTAMP': timestamp,
              'X-BAPI-RECV-WINDOW': recvWindow,
              Accept: 'application/json',
            },
          });
          if (acctRes.ok) {
            const acctJson = await acctRes.json();
            const item = Array.isArray(acctJson?.result?.list) ? acctJson.result.list[0] : null;
            if (acctJson?.retCode === 0 && item) {
              const m = Number(item.makerFeeRate);
              const t = Number(item.takerFeeRate);
              if (Number.isFinite(m) && m >= 0) makerFeeRate = m;
              if (Number.isFinite(t) && t >= 0) takerFeeRate = t;
              vipTierLabel = 'Akun Bybit Server';
              source = 'bybit_account_api';
            }
          }
        } catch {
          // Fall back cleanly to Bybit public VIP 0 server schedule
        }
      }

      let deliveryFeeRate = 0;
      let fundingIntervalMin = 0;
      let fundingRatePct = 0;

      const [instSettled, tickerSettled] = await Promise.allSettled([
        fetchBybitPublic(`/v5/market/instruments-info?category=${category}&symbol=${symbol}`),
        fetchBybitPublic(`/v5/market/tickers?category=${category}&symbol=${symbol}`),
      ]);

      if (instSettled.status === 'fulfilled') {
        const info = Array.isArray(instSettled.value?.list) ? instSettled.value.list[0] : null;
        if (info) {
          deliveryFeeRate = Number(info.deliveryFeeRate) || 0;
          fundingIntervalMin = Number(info.fundingInterval) || 0;
        }
      }
      if (tickerSettled.status === 'fulfilled') {
        const t = Array.isArray(tickerSettled.value?.list) ? tickerSettled.value.list[0] : null;
        if (t && category !== 'spot') {
          fundingRatePct = (Number(t.fundingRate) || 0) * 100;
        }
      }

      const feeRate: BybitFeeSchedule = {
        symbol,
        category,
        makerFeeRate,
        takerFeeRate,
        deliveryFeeRate,
        fundingRatePct,
        fundingIntervalMin,
        vipTierLabel,
        source,
        fetchedAt: Date.now(),
      };

      feeRateCache.set(cacheKey, { ts: Date.now(), feeRate });
      res.json({ ok: true, feeRate });
    } catch (err) {
      const symbol = sanitizeSymbol(req.query.symbol);
      const category = sanitizeCategory(req.query.category);
      const defaults = getBybitDefaultFeeRates(category);
      res.json({
        ok: true,
        feeRate: {
          symbol,
          category,
          makerFeeRate: defaults.makerFeeRate,
          takerFeeRate: defaults.takerFeeRate,
          vipTierLabel: 'Bybit VIP 0',
          source: 'bybit_vip0_default',
          fetchedAt: Date.now(),
        } satisfies BybitFeeSchedule,
      });
    }
  });

  // Helper: Fetch ALL 6 Timeframes (1m, 5m, 15m, 1j, 4j, 1D) with EMA, RSI, MACD, Volume, OBV & S/R
  async function fetchAllSixTimeframeSummaries(rawCategory: string, rawSymbol: string) {
    let symbol = sanitizeSymbol(rawSymbol);
    let category = sanitizeCategory(rawCategory);
    if (category === 'option') {
      const base = symbol.split('-')[0] || 'BTC';
      symbol = `${base}USDT`;
      category = 'linear';
    }
    const targets: { interval: '1' | '5' | '15' | '60' | '240' | 'D'; label: string }[] = [
      { interval: '1', label: '1m' },
      { interval: '5', label: '5m' },
      { interval: '15', label: '15m' },
      { interval: '60', label: '1j' },
      { interval: '240', label: '4j' },
      { interval: 'D', label: '1D' },
    ];

    const settled = await Promise.allSettled(
      targets.map(async (t) => {
        const result = await fetchBybitPublic(
          `/v5/market/kline?category=${category}&symbol=${symbol}&interval=${t.interval}&limit=120`
        );
        const rawList = Array.isArray(result?.list) ? result.list : [];
        const candles = rawList
          .map((row: string[]) => ({
            time: Math.floor(Number(row[0]) / 1000),
            open: Number(row[1]),
            high: Number(row[2]),
            low: Number(row[3]),
            close: Number(row[4]),
            volume: Number(row[5]),
          }))
          .filter((c: Candle) => c.time > 0 && c.close > 0)
          .reverse();

        const snap = computeIndicatorSnapshot(candles);
        const lastClose = candles.length > 0 ? candles[candles.length - 1].close : 0;

        let trend: 'BULLISH' | 'BEARISH' | 'SIDEWAYS' = 'SIDEWAYS';
        if (snap.emaAlignment === 'BULLISH_STACK') trend = 'BULLISH';
        else if (snap.emaAlignment === 'BEARISH_STACK') trend = 'BEARISH';
        else if (snap.ema20 !== null && snap.ema50 !== null && lastClose > 0) {
          if (lastClose > snap.ema20 && snap.ema20 > snap.ema50) trend = 'BULLISH';
          else if (lastClose < snap.ema20 && snap.ema20 < snap.ema50) trend = 'BEARISH';
        }

        return {
          interval: t.interval,
          label: t.label,
          trend,
          rsi14: snap.rsi14,
          macdHistogram: snap.macdHistogram,
          ema20: snap.ema20,
          ema50: snap.ema50,
          ema200: snap.ema200,
          emaAlignment: snap.emaAlignment,
          volumeRatio: snap.volumeRatio ?? null,
          volumeVerdict: snap.volumeVerdict ?? 'NORMAL',
          obvTrend: snap.obvTrend ?? 'NEUTRAL',
          nearestSupport: snap.nearestSupport,
          nearestResistance: snap.nearestResistance,
          lastClose,
        };
      })
    );

    const timeframes = settled
      .filter((r): r is PromiseFulfilledResult<any> => r.status === 'fulfilled')
      .map((r) => r.value);

    return { symbol, category, timeframes };
  }

  // 5b. Multi-Timeframe Summary (ALL 6 Timeframes: 1m, 5m, 15m, 1h, 4h, 1D)
  app.get('/api/bybit/mtf', async (req, res) => {
    try {
      const { symbol, category, timeframes } = await fetchAllSixTimeframeSummaries(
        String(req.query.category || 'linear'),
        String(req.query.symbol || 'BTCUSDT')
      );
      res.json({ ok: true, symbol, category, timeframes });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit MTF error';
      res.status(502).json({ ok: false, error: message });
    }
  });

  // 6. Gemini AI Automated Market Trend, Chart Pattern & Global News Strategy Analysis
  app.post('/api/ai/analyze', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          ok: false,
          error: 'GEMINI_API_KEY belum dikonfigurasi di server Secrets.',
        });
      }

      const {
        symbol,
        category,
        interval,
        triggerReason,
        currentPrice,
        ticker24h,
        indicators,
        orderbookSummary,
        takerFlowSummary,
        recentCandles,
        mtfSummaries,
        maxLeverage,
        forceNewEntry,
      } = req.body ?? {};
      const wantDirectionalEntry = Boolean(forceNewEntry);

      if (!symbol || !currentPrice || !Array.isArray(recentCandles) || recentCandles.length < 10) {
        return res.status(400).json({
          ok: false,
          error: 'Data market WebSocket belum cukup untuk analisis AI.',
        });
      }

      const parsedCandles: Candle[] = recentCandles
        .slice(-100)
        .map((c: any) => ({
          time: Math.floor(Number(c.time)),
          open: Number(c.open),
          high: Number(c.high),
          low: Number(c.low),
          close: Number(c.close),
          volume: Number(c.volume) || 0,
        }))
        .filter((c) => Number.isFinite(c.time) && c.time > 0 && Number.isFinite(c.close) && c.close > 0);

      if (parsedCandles.length < 10) {
        return res.status(400).json({
          ok: false,
          error: 'Format candle tidak valid untuk analisis AI.',
        });
      }

      const detectedPattern = detectChartPatternsAndSignals(parsedCandles);
      const tvAiSignals = computeTradingViewAiSignals(parsedCandles);
      const compactCandles = parsedCandles.slice(-55).map((c) => ({
        t: c.time,
        o: c.open,
        h: c.high,
        l: c.low,
        c: c.close,
        v: Number(c.volume.toFixed(2)),
      }));

      const marketCat = sanitizeCategory(category);

      // Ensure AI ALWAYS has all 6 timeframes (1m, 5m, 15m, 1j, 4j, 1D), real Orderbook Walls, and News before thinking
      const needMtfFetch = !Array.isArray(mtfSummaries) || mtfSummaries.length < 5;
      const needObFetch =
        !orderbookSummary ||
        (!orderbookSummary.strongestBidWall &&
          !orderbookSummary.strongestAskWall &&
          (!Array.isArray(orderbookSummary.topBids) || orderbookSummary.topBids.length === 0));

      const [newsDigest, fetchedMtf, fetchedOb] = await Promise.all([
        fetchGroundedCryptoAndMacroNews(String(symbol)),
        needMtfFetch
          ? fetchAllSixTimeframeSummaries(marketCat, String(symbol)).catch(() => null)
          : Promise.resolve(null),
        needObFetch
          ? fetchBybitPublic(
              `/v5/market/orderbook?category=${marketCat === 'option' ? 'linear' : marketCat}&symbol=${sanitizeSymbol(symbol)}&limit=25`
            ).catch(() => null)
          : Promise.resolve(null),
      ]);

      const resolvedMtf =
        fetchedMtf && Array.isArray(fetchedMtf.timeframes) && fetchedMtf.timeframes.length > 0
          ? fetchedMtf.timeframes
          : Array.isArray(mtfSummaries)
            ? mtfSummaries
            : [];

      const resolvedOrderbook =
        fetchedOb && (Array.isArray(fetchedOb.b) || Array.isArray(fetchedOb.a))
          ? analyzeOrderbookDepth(
              { bids: fetchedOb.b || [], asks: fetchedOb.a || [] },
              Number(currentPrice)
            )
          : orderbookSummary;

      const firstCandleTime = parsedCandles[0].time;
      const lastCandleTime = parsedCandles[parsedCandles.length - 1].time;
      const priceMin = Math.min(...parsedCandles.map((c) => c.low));
      const priceMax = Math.max(...parsedCandles.map((c) => c.high));

      const prompt = `
Anda adalah Kepala Riset Kuantitatif & Institutional Orderflow Strategist untuk pasar Bybit (${marketCat.toUpperCase()}).
WAJIB BERPIKIR DAN MENELITI MENDALAM SEBELUM MENENTUKAN ENTRY pada ${symbol} (Chart Aktif: ${interval}).
DILARANG KERAS MENEBAK HARGA SECARA ACAK! Setiap keputusan (LONG, SHORT, atau WAIT) dan setiap angka entryPrice harus merupakan hasil riset nyata dari:
1. MEMBACA GRAFIK SEMUA TIMEFRAME (1m, 5m, 15m, 1j, 4j, 1D): cek keselarasan tren makro (1D/4j/1j) dengan timing mikro (15m/5m/1m), EMA20/50/200, RSI, MACD, dan Support/Resistance tiap waktu.
2. MEMBACA KEDALAMAN ORDERBOOK LIVE: periksa dinding likuiditas Bid (bantalan support beli) dan dinding Ask (tembok resistance jual), rasio kedalaman Bid/Ask, imbalance, dan spread.
3. MEMBACA VOLUME & ARUS UANG: periksa rasio volume vs SMA20, apakah volume SURGE/EXPANDING/WEAK, persentase volume beli vs jual, tren OBV (Akumulasi/Distribusi), dan Aggressive Taker Flow.
4. MENENTUKAN ENTRY PRESISI BERBASIS STRUKTUR NYATA: letakkan Limit Entry tepat di atas dinding Bid terkuat / EMA20 / Support (untuk LONG) atau tepat di bawah dinding Ask terkuat / EMA20 / Resistance (untuk SHORT) — BUKAN tebakan angka.

DATA MARKET LIVE:
- Harga Sekarang: ${currentPrice}
- Perubahan 24j: ${ticker24h?.price24hPcnt?.toFixed(2) ?? 0}%
- High 24j / Low 24j: ${ticker24h?.highPrice24h ?? 0} / ${ticker24h?.lowPrice24h ?? 0}
- Funding Rate: ${ticker24h?.fundingRate?.toFixed(4) ?? 0}%
- Open Interest Value: ${ticker24h?.openInterestValue ?? 0} USDT
- Max Leverage Kontrak: ${maxLeverage ?? 50}x

MATRIKS SEMUA TIMEFRAME (1m, 5m, 15m, 1j, 4j, 1D):
${
  resolvedMtf.length > 0
    ? resolvedMtf
        .map(
          (m: any) =>
            `- TF ${m.label}: Tren=${m.trend} (${m.emaAlignment ?? 'MIXED'}), RSI14=${m.rsi14?.toFixed(1) ?? 'N/A'}, MACD=${m.macdHistogram?.toFixed(4) ?? 'N/A'}, EMA20=${m.ema20 ?? 'N/A'}, EMA50=${m.ema50 ?? 'N/A'}, Vol=${m.volumeRatio ?? 'N/A'}x (${m.volumeVerdict ?? 'NORMAL'}), OBV=${m.obvTrend ?? 'NEUTRAL'}, Sup=${m.nearestSupport ?? 'N/A'}, Res=${m.nearestResistance ?? 'N/A'}`
        )
        .join('\n')
    : '- Data MTF belum tersedia'
}

INDIKATOR CHART UTAMA (${interval}):
- EMA 20 / 50 / 200: ${indicators?.ema20 ?? 'N/A'} / ${indicators?.ema50 ?? 'N/A'} / ${indicators?.ema200 ?? 'N/A'} (${indicators?.emaAlignment ?? 'MIXED'})
- RSI (14): ${indicators?.rsi14?.toFixed(2) ?? 'N/A'} | MACD Hist: ${indicators?.macdHistogram?.toFixed(4) ?? 'N/A'}
- ATR (14): ${indicators?.atr14 ?? 'N/A'} (${indicators?.atrPct?.toFixed(2) ?? 'N/A'}% dari harga)
- Bollinger Bands (Upper / Mid / Lower): ${indicators?.bbUpper ?? 'N/A'} / ${indicators?.bbMiddle ?? 'N/A'} / ${indicators?.bbLower ?? 'N/A'}
- Swing Support / Resistance: ${indicators?.nearestSupport ?? 'N/A'} / ${indicators?.nearestResistance ?? 'N/A'}

ANALISIS VOLUME & SMART-MONEY FLOW:
- Volume SMA(20): ${indicators?.volumeSma20 ? Math.round(indicators.volumeSma20) : 'N/A'}
- Rasio Volume Terbaru vs SMA(20): ${indicators?.volumeRatio ?? 'N/A'}x (${indicators?.volumeVerdict ?? 'NORMAL'})
- Dominasi Volume Beli (20 candle): ${indicators?.buyVolumeSharePct ?? 50}%
- Tren OBV (Akumulasi/Distribusi): ${indicators?.obvTrend ?? 'NEUTRAL'}
- Aggressive Taker Flow Live: Buy ${takerFlowSummary?.buyPct?.toFixed(1) ?? 50}% vs Sell ${takerFlowSummary?.sellPct?.toFixed(1) ?? 50}%

ANALISIS KEDALAMAN ORDERBOOK LIVE (DINDING BID & ASK):
- Spread: ${resolvedOrderbook?.spreadPct?.toFixed(4) ?? 0}%
- Imbalance Orderbook: ${resolvedOrderbook?.imbalancePct?.toFixed(1) ?? 0}% (Bias: ${resolvedOrderbook?.liquidityBias ?? 'BALANCED'})
- Rasio Kedalaman Bid/Ask: ${resolvedOrderbook?.depthRatioBidToAsk ?? 1}x (Top-5 Bid $${resolvedOrderbook?.top5BidNotionalUsd ?? 0} vs Top-5 Ask $${resolvedOrderbook?.top5AskNotionalUsd ?? 0})
- Dinding Bid Terkuat (Support Orderbook): ${resolvedOrderbook?.strongestBidWall ? `Harga ${resolvedOrderbook.strongestBidWall.price} (Size ${resolvedOrderbook.strongestBidWall.size}, Nilai $${resolvedOrderbook.strongestBidWall.notionalUsd}, jarak -${resolvedOrderbook.strongestBidWall.distancePct}%)` : 'Tidak ada dinding menonjol'}
- Dinding Ask Terkuat (Resistance Orderbook): ${resolvedOrderbook?.strongestAskWall ? `Harga ${resolvedOrderbook.strongestAskWall.price} (Size ${resolvedOrderbook.strongestAskWall.size}, Nilai $${resolvedOrderbook.strongestAskWall.notionalUsd}, jarak +${resolvedOrderbook.strongestAskWall.distancePct}%)` : 'Tidak ada dinding menonjol'}
- Top 6 Level Bid: ${JSON.stringify(resolvedOrderbook?.topBids ?? [])}
- Top 6 Level Ask: ${JSON.stringify(resolvedOrderbook?.topAsks ?? [])}

DETEKSI POLA GRAFIK (SWING PIVOT):
- Pola: ${detectedPattern.patternName} (Bias: ${detectedPattern.patternBias}, Skor: ${detectedPattern.score}/100)
- Divergensi: ${detectedPattern.divergenceNote ?? 'Tidak ada'} | Sinyal Candle: ${detectedPattern.candleSignal ?? 'Normal'}
- Swing High: ${JSON.stringify(detectedPattern.swingHighs.map((p) => ({ t: p.time, p: p.price })))}
- Swing Low: ${JSON.stringify(detectedPattern.swingLows.map((p) => ({ t: p.time, p: p.price })))}
- Rentang Waktu Grafik: ${firstCandleTime} s/d ${lastCandleTime} (detik unix) | Rentang Harga: ${priceMin} s/d ${priceMax}

MESIN MACHINE LEARNING & QUANT (ADAPTASI TRADINGVIEW AI SCRIPTS):
- Machine Learning Lorentzian Classification (kNN): Bias=${tvAiSignals.lorentzian.bias}, Skor=${tvAiSignals.lorentzian.score}/${tvAiSignals.lorentzian.maxScore}, Akurasi Historis Tetangga=${tvAiSignals.lorentzian.neighborWinRatePct}% (${tvAiSignals.lorentzian.matchedNeighbors} tetangga terdekat)
- SuperTrend AI Clustering (K-Means): Arah=${tvAiSignals.superTrendAi.trend}, Faktor ATR Optimal=${tvAiSignals.superTrendAi.optimalFactor}x (Klaster ${tvAiSignals.superTrendAi.clusterLabel}, Indeks Performa ${tvAiSignals.superTrendAi.performanceIndex}/100), Garis Trailing Stop=${tvAiSignals.superTrendAi.trailingStop}
- Nadaraya-Watson Rational Quadratic Kernel: Nilai=${tvAiSignals.kernel.value}, Slope=${tvAiSignals.kernel.slope}, Posisi Harga=${tvAiSignals.kernel.pricePosition} (${tvAiSignals.kernel.distancePct}%)
- Smart Money Concepts (SMC): Struktur=${tvAiSignals.smc.structureEvent}, Bullish Order Block=${tvAiSignals.smc.bullishOrderBlock ? `${tvAiSignals.smc.bullishOrderBlock.low}–${tvAiSignals.smc.bullishOrderBlock.high}` : 'Tidak ada'}, Bearish Order Block=${tvAiSignals.smc.bearishOrderBlock ? `${tvAiSignals.smc.bearishOrderBlock.low}–${tvAiSignals.smc.bearishOrderBlock.high}` : 'Tidak ada'}, Bullish FVG=${tvAiSignals.smc.activeBullishFvg ? `${tvAiSignals.smc.activeBullishFvg.low}–${tvAiSignals.smc.activeBullishFvg.high}` : 'Tidak ada'}, Bearish FVG=${tvAiSignals.smc.activeBearishFvg ? `${tvAiSignals.smc.activeBearishFvg.low}–${tvAiSignals.smc.activeBearishFvg.high}` : 'Tidak ada'}
- K-Means Volatility & ADX Regime Filter: ${tvAiSignals.regimeLabel} (${tvAiSignals.volatilityRegime}, ADX14=${tvAiSignals.adx14}) · Skor Komposit ML=${tvAiSignals.compositeScore}/100 (${tvAiSignals.compositeBias})

BERITA MEDIA GLOBAL & BYBIT TERKINI:
${newsDigest.summaryText}

55 CANDLE TERAKHIR (OHLCV kronologis):
${JSON.stringify(compactCandles)}

INSTRUKSI PENELITIAN & PENENTUAN ENTRY PRESISI:
1. Bandingkan tren semua timeframe (1D, 4j, 1j untuk arah besar; 15m, 5m, 1m untuk presisi eksekusi). Jika arah timeframe besar berlawanan dengan timeframe kecil, atau volume WEAK, atau dinding orderbook menghalangi langsung arah entry, ${
        wantDirectionalEntry
          ? `PENGGUNA MEMINTA SINYAL DIRECTIONAL BARU PADA ${symbol}: pilih arah probabilitas tertinggi (${marketCat === 'spot' ? 'LONG' : 'LONG atau SHORT'}), tambatkan Limit Entry pada level dinding orderbook/EMA/S&R terdekat yang paling aman, dan jelaskan risikonya secara jujur.`
          : `WAJIB PILIH "action": "WAIT" dan "readinessVerdict": "WAIT_CONFIRMATION" agar AI tidak menebak harga.`
      }
2. Jika category SPOT dilarang merekomendasikan SHORT (gunakan LONG atau WAIT).
3. PENENTUAN HARGA ENTRY PRESISI (BUKAN TEBAKAN):
   - Untuk LONG: tambatkan entryPrice tepat di atas Dinding Bid Terkuat, EMA20, atau Swing Support yang paling kuat (biasanya 0.1%–1.8% di bawah ${currentPrice}) dan letakkan Stop Loss di bawah dinding Bid / Support tersebut.
   - Untuk SHORT: tambatkan entryPrice tepat di bawah Dinding Ask Terkuat, EMA20, atau Swing Resistance yang paling kuat (biasanya 0.1%–1.8% di atas ${currentPrice}) dan letakkan Stop Loss di atas dinding Ask / Resistance tersebut.
   - Pastikan rasio profit besar & terukur: TP1 >= 1.6R, TP2 >= 2.6R, TP3 >= 4.0R.
   - LONG wajib: stopLoss < entryPrice < takeProfit1 < takeProfit2 < takeProfit3.
   - SHORT wajib: takeProfit3 < takeProfit2 < takeProfit1 < entryPrice < stopLoss.
4. Wajib isi objek "researchReport":
   - "thinkingSteps": 5 langkah berpikir berurutan dan spesifik (angka nyata!) mulai dari membaca semua timeframe (1m–1D) -> membaca dinding Bid/Ask orderbook -> memeriksa volume/OBV/taker flow -> menguji struktur pola -> menyimpulkan harga entry presisi atau alasan WAIT.
   - "allTimeframesVerdict": ringkasan tajam keselarasan 1m, 5m, 15m, 1j, 4j, 1D.
   - "orderbookVerdict": ringkasan dinding Bid/Ask, rasio kedalaman, dan spread.
   - "volumeVerdict": ringkasan volume vs SMA20, OBV, dan dominasi buyer/seller.
   - "entryAnchorLabel": label singkat jangkar entry (misal: "Dinding Bid + EMA20 15m", "Dinding Ask + Resistance 1j", atau "Tahan Entry (WAIT)").
   - "entryPrecisionReason": alasan konkret mengapa entryPrice tepat diletakkan di angka tersebut (menyebut angka dinding orderbook/EMA/S&R nyata, bukan tebakan).
   - "readinessVerdict": "READY" jika semua pilar terkonfirmasi, atau "WAIT_CONFIRMATION" jika action = WAIT.
5. Berikan 2–3 "patternSegments" akurat (Resistance, Support, Neckline) sesuai timestamp & rentang harga candle nyata.
6. Semua teks dalam Bahasa Indonesia yang tajam, analitis, dan jujur.
`;

      const response = await generateContentWithRetry({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Anda adalah Senior Crypto Quantitative Analyst, Macroeconomist, & Algorithmic Trading Strategist. Sebelum menentukan entry, Anda wajib meneliti semua timeframe (1m sampai 1D), membaca dinding likuiditas orderbook, memverifikasi volume/OBV/taker flow, dan menilai sentimen makro global. Anda ketat pada Risk Management (minimal Risk-to-Reward 1:2); jika bukti belum selaras atau risiko tinggi, Anda wajib memilih WAIT.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              trend: { type: Type.STRING, description: 'BULLISH, BEARISH, atau SIDEWAYS' },
              marketStructure: { type: Type.STRING },
              action: { type: Type.STRING, description: 'LONG, SHORT, atau WAIT' },
              confidence: { type: Type.NUMBER },
              confluenceScore: {
                type: Type.NUMBER,
                description: 'Skor keselarasan Semua Timeframe + Orderbook + Volume + Berita (0-100)',
              },
              setupName: { type: Type.STRING },
              patternName: { type: Type.STRING },
              patternBias: { type: Type.STRING, description: 'BULLISH, BEARISH, atau NEUTRAL' },
              patternSegments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    role: { type: Type.STRING, description: 'resistance, support, atau neckline' },
                    startTime: { type: Type.NUMBER },
                    startPrice: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                    endPrice: { type: Type.NUMBER },
                  },
                  required: ['label', 'role', 'startTime', 'startPrice', 'endTime', 'endPrice'],
                },
              },
              newsSentiment: { type: Type.STRING, description: 'BULLISH, BEARISH, atau NEUTRAL' },
              newsSummary: { type: Type.STRING },
              volumeTrendSummary: { type: Type.STRING },
              researchReport: {
                type: Type.OBJECT,
                properties: {
                  thinkingSteps: { type: Type.ARRAY, items: { type: Type.STRING } },
                  allTimeframesVerdict: { type: Type.STRING },
                  orderbookVerdict: { type: Type.STRING },
                  volumeVerdict: { type: Type.STRING },
                  entryAnchorLabel: { type: Type.STRING },
                  entryPrecisionReason: { type: Type.STRING },
                  readinessVerdict: {
                    type: Type.STRING,
                    description: 'READY atau WAIT_CONFIRMATION',
                  },
                },
                required: [
                  'thinkingSteps',
                  'allTimeframesVerdict',
                  'orderbookVerdict',
                  'volumeVerdict',
                  'entryAnchorLabel',
                  'entryPrecisionReason',
                  'readinessVerdict',
                ],
              },
              entryPrice: { type: Type.NUMBER },
              entryZoneLow: { type: Type.NUMBER },
              entryZoneHigh: { type: Type.NUMBER },
              stopLoss: { type: Type.NUMBER },
              takeProfit1: { type: Type.NUMBER },
              takeProfit2: { type: Type.NUMBER },
              takeProfit3: { type: Type.NUMBER },
              riskRewardRatio: { type: Type.NUMBER },
              recommendedLeverage: { type: Type.NUMBER },
              recommendedRiskPercent: { type: Type.NUMBER },
              trailingStopRule: { type: Type.STRING },
              invalidationCondition: { type: Type.STRING },
              summary: { type: Type.STRING },
              keyFactors: { type: Type.ARRAY, items: { type: Type.STRING } },
              riskWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: [
              'trend',
              'marketStructure',
              'action',
              'confidence',
              'confluenceScore',
              'setupName',
              'patternName',
              'patternBias',
              'patternSegments',
              'newsSentiment',
              'newsSummary',
              'volumeTrendSummary',
              'researchReport',
              'entryPrice',
              'entryZoneLow',
              'entryZoneHigh',
              'stopLoss',
              'takeProfit1',
              'takeProfit2',
              'takeProfit3',
              'riskRewardRatio',
              'recommendedLeverage',
              'recommendedRiskPercent',
              'trailingStopRule',
              'invalidationCondition',
              'summary',
              'keyFactors',
              'riskWarnings',
            ],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const parsed = JSON.parse(rawText);

      const normalizedTrend =
        parsed.trend === 'BULLISH' || parsed.trend === 'BEARISH' || parsed.trend === 'SIDEWAYS'
          ? parsed.trend
          : 'SIDEWAYS';
      let normalizedAction: 'LONG' | 'SHORT' | 'WAIT' =
        parsed.action === 'LONG' || parsed.action === 'SHORT' || parsed.action === 'WAIT'
          ? parsed.action
          : 'WAIT';

      if (marketCat === 'spot' && normalizedAction === 'SHORT') {
        normalizedAction = wantDirectionalEntry ? 'LONG' : 'WAIT';
      }
      if (wantDirectionalEntry && normalizedAction === 'WAIT') {
        normalizedAction =
          marketCat === 'spot'
            ? 'LONG'
            : normalizedTrend === 'BEARISH' || Number(orderbookSummary?.imbalancePct) < 0
              ? 'SHORT'
              : 'LONG';
      }

      const normalizedPatternBias =
        parsed.patternBias === 'BULLISH' ||
        parsed.patternBias === 'BEARISH' ||
        parsed.patternBias === 'NEUTRAL'
          ? parsed.patternBias
          : detectedPattern.patternBias;

      const normalizedNewsSentiment =
        parsed.newsSentiment === 'BULLISH' ||
        parsed.newsSentiment === 'BEARISH' ||
        parsed.newsSentiment === 'NEUTRAL'
          ? parsed.newsSentiment
          : 'NEUTRAL';

      // Validate AI pattern segments strictly against real chart price/time range
      const maxAllowedPrice = priceMax * 1.45;
      const minAllowedPrice = Math.max(1e-9, priceMin * 0.55);
      const minAllowedTime = firstCandleTime - 3600 * 24;
      const maxAllowedTime = lastCandleTime + (lastCandleTime - firstCandleTime) * 0.5 + 86400;

      const aiSegments: AIPatternLine[] = [];
      if (Array.isArray(parsed.patternSegments)) {
        parsed.patternSegments.forEach((seg: any, idx: number) => {
          const sTime = Math.floor(Number(seg?.startTime));
          const eTime = Math.floor(Number(seg?.endTime));
          const sPrice = Number(seg?.startPrice);
          const ePrice = Number(seg?.endPrice);
          const role =
            seg?.role === 'resistance' || seg?.role === 'support' || seg?.role === 'neckline'
              ? seg.role
              : 'pattern';

          const timeValid =
            Number.isFinite(sTime) &&
            Number.isFinite(eTime) &&
            eTime > sTime &&
            sTime >= minAllowedTime &&
            eTime <= maxAllowedTime;
          const priceValid =
            Number.isFinite(sPrice) &&
            Number.isFinite(ePrice) &&
            sPrice >= minAllowedPrice &&
            sPrice <= maxAllowedPrice &&
            ePrice >= minAllowedPrice &&
            ePrice <= maxAllowedPrice;

          if (timeValid && priceValid) {
            aiSegments.push({
              id: `ai-seg-${idx}`,
              label: String(seg?.label || `Garis ${role}`),
              role,
              color:
                role === 'resistance'
                  ? '#FB7185'
                  : role === 'support'
                    ? '#38BDF8'
                    : '#F59E0B',
              style: role === 'neckline' ? 'dashed' : 'solid',
              points: [
                { time: sTime, value: sPrice },
                { time: eTime, value: ePrice },
              ],
            });
          }
        });
      }

      const basePatternLines =
        aiSegments.length >= 2 ? aiSegments : detectedPattern.patternLines;

      const projectionLine = buildProjectionLine({
        candles: parsedCandles,
        action: normalizedAction,
        entryPrice: Number(parsed.entryPrice) || Number(currentPrice),
        takeProfit1: Number(parsed.takeProfit1) || 0,
        takeProfit2: Number(parsed.takeProfit2) || 0,
      });

      const finalPatternLines = normalizePatternLines([
        ...basePatternLines,
        ...(projectionLine ? [projectionLine] : []),
      ]);

      const { patternSegments: _omitSegments, ...cleanParsed } = parsed;

      const normalizedResearchReport =
        parsed.researchReport && typeof parsed.researchReport === 'object'
          ? {
              thinkingSteps: Array.isArray(parsed.researchReport.thinkingSteps)
                ? parsed.researchReport.thinkingSteps.map(String).filter(Boolean).slice(0, 6)
                : [],
              allTimeframesVerdict: String(parsed.researchReport.allTimeframesVerdict || ''),
              orderbookVerdict: String(parsed.researchReport.orderbookVerdict || ''),
              volumeVerdict: String(parsed.researchReport.volumeVerdict || ''),
              entryAnchorLabel: String(parsed.researchReport.entryAnchorLabel || 'Struktur Teknikal'),
              entryPrecisionReason: String(parsed.researchReport.entryPrecisionReason || ''),
              readinessVerdict:
                normalizedAction === 'WAIT' ||
                parsed.researchReport.readinessVerdict === 'WAIT_CONFIRMATION'
                  ? ('WAIT_CONFIRMATION' as const)
                  : ('READY' as const),
            }
          : undefined;

      res.json({
        ok: true,
        strategy: {
          symbol,
          category: marketCat,
          interval,
          generatedAt: Date.now(),
          triggerReason: triggerReason || 'MANUAL',
          ...cleanParsed,
          trend: normalizedTrend,
          action: normalizedAction,
          patternName: String(parsed.patternName || detectedPattern.patternName),
          patternBias: normalizedPatternBias,
          patternLines: finalPatternLines,
          newsSentiment: normalizedNewsSentiment,
          newsSummary: String(parsed.newsSummary || newsDigest.summaryText),
          newsHeadlines: newsDigest.headlines,
          volumeTrendSummary: String(
            parsed.volumeTrendSummary ||
              `Rasio Volume ${indicators?.volumeRatio ?? 1}x (${indicators?.volumeVerdict ?? 'NORMAL'}) · Vol Beli ${indicators?.buyVolumeSharePct ?? 50}% · OBV ${indicators?.obvTrend ?? 'NEUTRAL'}`
          ),
          researchReport: normalizedResearchReport,
          tvAiSignals,
          confidence: Math.min(100, Math.max(0, Math.round(Number(parsed.confidence) || 55))),
          confluenceScore: Math.min(
            100,
            Math.max(0, Math.round(Number(parsed.confluenceScore) || Number(parsed.confidence) || 60))
          ),
          recommendedLeverage:
            marketCat === 'spot'
              ? 1
              : Math.min(
                  Number(maxLeverage) || 50,
                  Math.max(1, Math.round(Number(parsed.recommendedLeverage) || 5))
                ),
          recommendedRiskPercent: Math.min(
            5,
            Math.max(0.25, Number(parsed.recommendedRiskPercent) || 1)
          ),
        },
      });
    } catch (err: any) {
      const msg = err?.message || 'Gagal menjalankan analisis AI Gemini';
      const status = err?.status || 500;
      res.status(status >= 400 && status < 600 ? status : 500).json({
        ok: false,
        error: msg,
      });
    }
  });

  // 6b. Gemini AI Deep Multi-Coin Research & High-Profit Selective Entry Engine
  // Studies live charts (OHLCV + patterns), MTF alignment (15m/1h/4h), Volume Trend (SMA20 + OBV + Orderflow),
  // AND global media news + Bybit official announcements BEFORE deciding which coins deserve entry.
  app.post('/api/ai/deep-scan', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          ok: false,
          error: 'GEMINI_API_KEY belum dikonfigurasi di server Secrets.',
        });
      }

      const {
        candidates = [],
        interval: rawInterval = '15',
        maxToAdd: rawMax = 3,
        targetTp = 'TP2',
      } = req.body ?? {};

      if (!Array.isArray(candidates) || candidates.length === 0) {
        return res.status(400).json({ ok: false, error: 'Daftar kandidat koin kosong.' });
      }

      const interval = sanitizeInterval(rawInterval);
      const maxToAdd = Math.max(1, Math.min(3, Number(rawMax) || 2));

      // Filter candidates cleanly for liquidity and non-flat/non-exhausted moves
      const cleanCandidates = candidates
        .filter((c: any) => c && typeof c.symbol === 'string' && Number(c.lastPrice) > 0)
        .slice(0, 12);

      interface StudiedCoin {
        symbol: string;
        category: 'linear' | 'spot' | 'inverse' | 'option';
        lastPrice: number;
        price24hPcnt: number;
        turnover24h: number;
        fundingRate: number;
        openInterestValue: number;
        candles: Candle[];
        indicators: ReturnType<typeof computeIndicatorSnapshot>;
        pattern: ReturnType<typeof detectChartPatternsAndSignals>;
        mtf: { interval: string; label: string; trend: string; rsi14: number | null; volumeRatio: number | null }[];
        orderbookAnalysis: ReturnType<typeof analyzeOrderbookDepth>;
        tvAiSignals: ReturnType<typeof computeTradingViewAiSignals>;
        spreadPct: number;
        imbalancePct: number;
        takerBuyPct: number;
        preScore: number;
        rejectHint?: string;
      }

      const studied: StudiedCoin[] = [];
      const preRejectedNotes: string[] = [];

      // Fetch real chart across 5m/15m/1j/4j/1D, volume, full 20-level orderbook walls, and taker flow in batches of 4
      for (let i = 0; i < cleanCandidates.length; i += 4) {
        const batch = cleanCandidates.slice(i, i + 4);
        const batchRes = await Promise.allSettled(
          batch.map(async (c: any) => {
            const sym = sanitizeSymbol(c.symbol);
            const cat = sanitizeCategory(c.category);
            if (cat === 'option') return null;

            const [klinePrim, kline5m, kline1h, kline4h, kline1d, obRes, tradeRes] = await Promise.allSettled([
              fetchBybitPublic(`/v5/market/kline?category=${cat}&symbol=${sym}&interval=${interval}&limit=120`),
              fetchBybitPublic(`/v5/market/kline?category=${cat}&symbol=${sym}&interval=5&limit=90`),
              fetchBybitPublic(`/v5/market/kline?category=${cat}&symbol=${sym}&interval=60&limit=90`),
              fetchBybitPublic(`/v5/market/kline?category=${cat}&symbol=${sym}&interval=240&limit=90`),
              fetchBybitPublic(`/v5/market/kline?category=${cat}&symbol=${sym}&interval=D&limit=90`),
              fetchBybitPublic(`/v5/market/orderbook?category=${cat}&symbol=${sym}&limit=20`),
              fetchBybitPublic(`/v5/market/recent-trade?category=${cat}&symbol=${sym}&limit=35`),
            ]);

            if (klinePrim.status !== 'fulfilled') return null;
            const rawPrim = Array.isArray(klinePrim.value?.list) ? klinePrim.value.list : [];
            const candles: Candle[] = rawPrim
              .map((row: string[]) => ({
                time: Math.floor(Number(row[0]) / 1000),
                open: Number(row[1]),
                high: Number(row[2]),
                low: Number(row[3]),
                close: Number(row[4]),
                volume: Number(row[5]) || 0,
                turnover: Number(row[6]) || 0,
              }))
              .filter((k: Candle) => k.time > 0 && k.close > 0)
              .reverse();

            if (candles.length < 35) return null;

            const ind = computeIndicatorSnapshot(candles);
            const pattern = detectChartPatternsAndSignals(candles);
            const tvAiSignals = computeTradingViewAiSignals(candles);
            const lastPx = Number(c.lastPrice) || candles[candles.length - 1].close;

            const parseMtf = (
              res: PromiseSettledResult<any>,
              ivLabel: string,
              ivCode: string
            ) => {
              if (res.status !== 'fulfilled') return null;
              const rows = Array.isArray(res.value?.list) ? res.value.list : [];
              const cs: Candle[] = rows
                .map((row: string[]) => ({
                  time: Math.floor(Number(row[0]) / 1000),
                  open: Number(row[1]),
                  high: Number(row[2]),
                  low: Number(row[3]),
                  close: Number(row[4]),
                  volume: Number(row[5]) || 0,
                }))
                .filter((k: Candle) => k.time > 0 && k.close > 0)
                .reverse();
              if (cs.length < 25) return null;
              const s = computeIndicatorSnapshot(cs);
              const lc = cs[cs.length - 1].close;
              let tr = 'SIDEWAYS';
              if (s.ema20 !== null && s.ema50 !== null) {
                if (lc > s.ema20 && s.ema20 > s.ema50) tr = 'BULLISH';
                else if (lc < s.ema20 && s.ema20 < s.ema50) tr = 'BEARISH';
              }
              return { interval: ivCode, label: ivLabel, trend: tr, rsi14: s.rsi14, volumeRatio: s.volumeRatio ?? null };
            };

            const primTrend =
              ind.emaAlignment === 'BULLISH_STACK'
                ? 'BULLISH'
                : ind.emaAlignment === 'BEARISH_STACK'
                  ? 'BEARISH'
                  : 'SIDEWAYS';
            const mtfList = [
              parseMtf(kline5m, '5m', '5'),
              { interval, label: interval === 'D' ? '1D' : `${interval}m`, trend: primTrend, rsi14: ind.rsi14, volumeRatio: ind.volumeRatio ?? null },
              parseMtf(kline1h, '1j', '60'),
              parseMtf(kline4h, '4j', '240'),
              parseMtf(kline1d, '1D', 'D'),
            ].filter(Boolean) as { interval: string; label: string; trend: string; rsi14: number | null; volumeRatio: number | null }[];

            const obAnalysis = analyzeOrderbookDepth(
              {
                bids: obRes.status === 'fulfilled' && Array.isArray(obRes.value?.b) ? obRes.value.b : [],
                asks: obRes.status === 'fulfilled' && Array.isArray(obRes.value?.a) ? obRes.value.a : [],
              },
              lastPx
            );
            const spreadPct = obAnalysis.spreadPct || 0.04;
            const imbalancePct = obAnalysis.imbalancePct || 0;

            let takerBuyPct = 50;
            if (tradeRes.status === 'fulfilled') {
              const trs = Array.isArray(tradeRes.value?.list) ? tradeRes.value.list : [];
              let b = 0;
              let s = 0;
              for (const t of trs) {
                const sz = Number(t.size) || 0;
                if (t.side === 'Buy') b += sz;
                else s += sz;
              }
              if (b + s > 0) takerBuyPct = (b / (b + s)) * 100;
            }

            // Quantitative Pre-Score combining ALL Timeframes + Orderbook Walls + Volume Trend + Profit Room
            let preScore = 40;
            const bullMtfCount = mtfList.filter((m) => m.trend === 'BULLISH').length;
            const bearMtfCount = mtfList.filter((m) => m.trend === 'BEARISH').length;
            const mtfDominance = Math.max(bullMtfCount, bearMtfCount);
            if (mtfDominance >= 4) preScore += 20;
            else if (mtfDominance >= 3) preScore += 14;
            else if (mtfDominance === 2) preScore += 6;
            else preScore -= 10;

            if (ind.emaAlignment !== 'MIXED') preScore += 8;
            if (pattern.patternBias !== 'NEUTRAL') preScore += 7;
            if (pattern.divergenceNote) preScore += 8;
            preScore += Math.round((pattern.score - 50) * 0.25);

            // Volume Trend weight
            if (ind.volumeVerdict === 'SURGE') preScore += 16;
            else if (ind.volumeVerdict === 'EXPANDING') preScore += 11;
            else if (ind.volumeVerdict === 'NORMAL') preScore += 2;
            else preScore -= 18;

            if (
              (bullMtfCount >= bearMtfCount && ind.obvTrend === 'ACCUMULATION') ||
              (bearMtfCount > bullMtfCount && ind.obvTrend === 'DISTRIBUTION')
            ) {
              preScore += 8;
            }

            // Orderbook wall alignment bonus
            if (
              (bullMtfCount >= bearMtfCount && obAnalysis.liquidityBias === 'BID_DOMINANT') ||
              (bearMtfCount > bullMtfCount && obAnalysis.liquidityBias === 'ASK_DOMINANT')
            ) {
              preScore += 7;
            }

            // TradingView AI/ML model confluence weighting
            const wantBull = bullMtfCount >= bearMtfCount;
            if (
              (wantBull && tvAiSignals.lorentzian.bias === 'BULLISH') ||
              (!wantBull && tvAiSignals.lorentzian.bias === 'BEARISH')
            ) {
              preScore += 10;
            } else if (
              (wantBull && tvAiSignals.lorentzian.bias === 'BEARISH') ||
              (!wantBull && tvAiSignals.lorentzian.bias === 'BULLISH')
            ) {
              preScore -= 9;
            }
            if (
              (wantBull && tvAiSignals.superTrendAi.trend === 'BULLISH') ||
              (!wantBull && tvAiSignals.superTrendAi.trend === 'BEARISH')
            ) {
              preScore += 7;
            }
            if (tvAiSignals.volatilityRegime === 'RANGING_CHOP') {
              preScore -= 12;
            }

            if (spreadPct <= 0.12) preScore += 5;
            else if (spreadPct > 0.25) preScore -= 15;

            const atrPct = ind.atrPct ?? 0;
            if (atrPct >= 0.45 && atrPct <= 5.5) preScore += 8;
            else if (atrPct < 0.35) preScore -= 15;

            let rejectHint: string | undefined;
            if (spreadPct > 0.28) rejectHint = `${sym}: spread terlalu lebar (${spreadPct.toFixed(2)}%)`;
            else if (ind.volumeVerdict === 'WEAK') rejectHint = `${sym}: volume lemah (${ind.volumeRatio ?? 0}x SMA20)`;
            else if (atrPct < 0.32) rejectHint = `${sym}: volatilitas terlalu sempit (${atrPct.toFixed(2)}%)`;

            return {
              symbol: sym,
              category: cat,
              lastPrice: lastPx,
              price24hPcnt: Number(c.price24hPcnt) || 0,
              turnover24h: Number(c.turnover24h) || 0,
              fundingRate: Number(c.fundingRate) || 0,
              openInterestValue: Number(c.openInterestValue) || 0,
              candles,
              indicators: ind,
              pattern,
              mtf: mtfList,
              orderbookAnalysis: obAnalysis,
              tvAiSignals,
              spreadPct,
              imbalancePct,
              takerBuyPct,
              preScore,
              rejectHint,
            } satisfies StudiedCoin;
          })
        );

        for (const r of batchRes) {
          if (r.status === 'fulfilled' && r.value) {
            if (r.value.rejectHint) {
              preRejectedNotes.push(r.value.rejectHint);
            }
            studied.push(r.value);
          }
        }
      }

      // Filter out explicitly disqualified low-volume/thin/flat coins
      const qualified = studied
        .filter((s) => !s.rejectHint && s.preScore >= 52)
        .sort((a, b) => b.preScore - a.preScore)
        .slice(0, 5);

      if (qualified.length === 0) {
        return res.json({
          ok: true,
          studiedCount: studied.length,
          marketRegimeNote:
            'AI telah memeriksa grafik, trend volume, & MTF koin teratas, namun belum ada setup dengan volume kuat dan ruang profit yang bersih.',
          globalHeadlines: [],
          selections: [],
          rejectedNotes: preRejectedNotes.slice(0, 5),
        });
      }

      // Stage 2: Fetch Global Macro News + Bybit Announcements + Coin-Specific Global Media Catalysts
      const candidateBases = Array.from(
        new Set(qualified.map((q) => extractBaseCoinSymbol(q.symbol)).filter(Boolean))
      );

      const [macroDigest, coinSearchDigest] = await Promise.all([
        fetchGroundedCryptoAndMacroNews('BTCUSDT'),
        (async () => {
          try {
            const coinQuery = `Cari berita terbaru (24-48 jam terakhir) dari media kripto & keuangan global (CoinDesk, Cointelegraph, The Block, Reuters, Bloomberg, Decrypt) serta pengumuman resmi Bybit mengenai koin-koin berikut: ${candidateBases.join(', ')}.
Adakah katalis positif besar (adopsi, upgrade, ETF, kemitraan, akumulasi whale, listing/launchpool) atau risiko negatif (hack, unlock besar, gugatan regulasi, delisting) untuk masing-masing koin tersebut? Jawab ringkas per koin dalam Bahasa Indonesia.`;

            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Coin news timeout')), 8000)
            );
            const r = await Promise.race([
              generateContentWithRetry(
                {
                  model: 'gemini-4-hydrogen',
                  contents: coinQuery,
                  config: { tools: [{ googleSearch: {} }] },
                },
                1
              ),
              timeoutPromise,
            ]);
            const text = (r.text ?? '').trim();
            const chunks = r.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
            const headlines: AINewsHeadline[] = [];
            const seen = new Set<string>();
            for (const ch of chunks) {
              const web = (ch as any)?.web;
              const uri = typeof web?.uri === 'string' ? web.uri : '';
              const title = typeof web?.title === 'string' ? web.title.trim() : '';
              if (!uri || !title || seen.has(uri)) continue;
              seen.add(uri);
              let source = 'Global Media';
              try {
                source = new URL(uri).hostname.replace(/^www\./, '');
              } catch {
                // ignore
              }
              const isBybit = source.toLowerCase().includes('bybit');
              headlines.push({
                title,
                source: isBybit ? 'Bybit Official' : source,
                url: uri,
                category: isBybit ? 'BYBIT_OFFICIAL' : 'GLOBAL_MEDIA',
              });
              if (headlines.length >= 6) break;
            }
            return { text, headlines };
          } catch {
            return { text: '', headlines: [] as AINewsHeadline[] };
          }
        })(),
      ]);

      const mergedGlobalHeadlines: AINewsHeadline[] = [];
      const seenHead = new Set<string>();
      for (const h of [...macroDigest.headlines, ...coinSearchDigest.headlines]) {
        const k = (h.url || h.title).toLowerCase();
        if (seenHead.has(k)) continue;
        seenHead.add(k);
        mergedGlobalHeadlines.push(h);
        if (mergedGlobalHeadlines.length >= 10) break;
      }

      // Stage 3: Gemini AI Deep Quantitative + Volume + Global News Adjudication
      const dossiers = qualified.map((q) => {
        const lastCandleTime = q.candles[q.candles.length - 1].time;
        const firstCandleTime = q.candles[Math.max(0, q.candles.length - 55)].time;
        return {
          symbol: q.symbol,
          category: q.category,
          lastPrice: q.lastPrice,
          change24hPct: Number(q.price24hPcnt.toFixed(2)),
          turnover24hUsd: Math.round(q.turnover24h),
          fundingRatePct: Number(q.fundingRate.toFixed(4)),
          preScore: q.preScore,
          chartTimeRange: { firstCandleTime, lastCandleTime },
          technicals: {
            ema20: q.indicators.ema20,
            ema50: q.indicators.ema50,
            ema200: q.indicators.ema200,
            emaAlignment: q.indicators.emaAlignment,
            rsi14: q.indicators.rsi14 ? Number(q.indicators.rsi14.toFixed(2)) : null,
            macdHist: q.indicators.macdHistogram ? Number(q.indicators.macdHistogram.toFixed(5)) : null,
            atr14: q.indicators.atr14,
            atrPct: q.indicators.atrPct ? Number(q.indicators.atrPct.toFixed(2)) : null,
            nearestSupport: q.indicators.nearestSupport,
            nearestResistance: q.indicators.nearestResistance,
          },
          volumeTrend: {
            volumeRatioVsSma20: q.indicators.volumeRatio,
            verdict: q.indicators.volumeVerdict,
            buyVolumeSharePct: q.indicators.buyVolumeSharePct,
            obvTrend: q.indicators.obvTrend,
          },
          orderflow: {
            spreadPct: Number(q.spreadPct.toFixed(4)),
            orderbookImbalancePct: Number(q.imbalancePct.toFixed(1)),
            liquidityBias: q.orderbookAnalysis.liquidityBias,
            depthRatioBidToAsk: q.orderbookAnalysis.depthRatioBidToAsk,
            strongestBidWall: q.orderbookAnalysis.strongestBidWall,
            strongestAskWall: q.orderbookAnalysis.strongestAskWall,
            takerBuyPct: Number(q.takerBuyPct.toFixed(1)),
          },
          mtfTrends: q.mtf,
          tradingViewAiModels: {
            lorentzian: q.tvAiSignals.lorentzian,
            superTrendAi: q.tvAiSignals.superTrendAi,
            kernel: q.tvAiSignals.kernel,
            smc: q.tvAiSignals.smc,
            volatilityRegime: q.tvAiSignals.volatilityRegime,
            regimeLabel: q.tvAiSignals.regimeLabel,
            adx14: q.tvAiSignals.adx14,
            compositeBias: q.tvAiSignals.compositeBias,
            compositeScore: q.tvAiSignals.compositeScore,
          },
          pattern: {
            name: q.pattern.patternName,
            bias: q.pattern.patternBias,
            score: q.pattern.score,
            divergence: q.pattern.divergenceNote,
            candleSignal: q.pattern.candleSignal,
            swingHighs: q.pattern.swingHighs.map((p) => ({ t: p.time, p: p.price })),
            swingLows: q.pattern.swingLows.map((p) => ({ t: p.time, p: p.price })),
          },
          recent24Candles: q.candles.slice(-24).map((c) => ({
            t: c.time,
            o: c.open,
            h: c.high,
            l: c.low,
            c: c.close,
            v: Number(c.volume.toFixed(2)),
          })),
        };
      });

      const deepPrompt = `
Anda adalah Kepala Riset Kuantitatif & Portfolio Manager AI di Bybit.
Tugas Anda: Memilih HANYA koin terbaik yang benar-benar layak entry (JANGAN ASAL PILIH / JANGAN TEBAK HARGA) berdasarkan 4 PILAR WAJIB:
1. GRAFIK SEMUA TIMEFRAME: Susunan EMA, struktur S/R, keselarasan MTF (5m/15m/1j/4j/1D), pola grafik & divergensi RSI.
2. ORDERBOOK & DINDING LIKUIDITAS: Periksa dinding Bid (support beli) & dinding Ask (resistance jual), bias kedalaman, dan spread.
3. TREND VOLUME & AKUMULASI: Rasio volume terhadap SMA20 (harus EXPANDING/SURGE atau minimal sehat searah tren), dominasi volume beli/jual, OBV Accumulation/Distribution, dan Taker Flow.
4. MODEL ML TRADINGVIEW & BERITA GLOBAL: Konfluensi Lorentzian Classification (kNN), SuperTrend AI (K-Means), Nadaraya-Watson Kernel Regression, Smart Money Concepts (SMC OB/FVG/BOS), Filter Regime ADX (hindari RANGING_CHOP), dan tidak bertabrakan dengan sentimen berita makro global, dengan target profit besar (TP1 >= 1.6R, TP2 >= 2.8R, TP3 >= 4.4R) dan target TP aktif: ${targetTp}.

BERITA MAKRO GLOBAL & BYBIT OFFICIAL:
${macroDigest.summaryText}

BERITA SPESIFIK KOIN KANDIDAT (MEDIA GLOBAL):
${coinSearchDigest.text || 'Tidak ada isu negatif menonjol pada kandidat; evaluasi berdasarkan makro & teknikal.'}

DOSSIER LENGKAP ${dossiers.length} KANDIDAT TERATAS:
${JSON.stringify(dossiers)}

ATURAN KETAT SELEKSI:
- Evaluasi SEMUA ${dossiers.length} kandidat di atas.
- Maksimal pilih ${maxToAdd} koin terbaik (boleh pilih 0 atau 1 saja jika sisanya lemah/berisiko/kontradiktif!).
- Set "approved": true HANYA jika confluenceScore >= 68, semua timeframe utama selaras, volume mendukung arah entry, orderbook tidak menolak arah, dan R:R pada TP2 >= 2.0.
- Untuk kandidat yang ditolak ("approved": false), isi "rejectReason" secara jujur.
- Jika category = "spot", DILARANG merekomendasikan "SHORT".
- Untuk kandidat yang disetujui:
  - Tambatkan **Limit Entry** pada dinding Bid/Ask terkuat, EMA20, atau Swing S/R (BUKAN tebakan harga acak!).
  - LONG wajib: stopLoss < entryPrice < takeProfit1 < takeProfit2 < takeProfit3.
  - SHORT wajib: takeProfit3 < takeProfit2 < takeProfit1 < entryPrice < stopLoss.
  - Sertakan 2-3 "patternSegments" akurat dari timestamp swing pivot atau candle kandidat tersebut.
- Semua teks dalam Bahasa Indonesia yang tajam, objektif, dan realistis.
`;

      const aiDecisionRes = await generateContentWithRetry({
        model: 'gemini-4-hydrogen',
        contents: deepPrompt,
        config: {
          systemInstruction:
            'Anda adalah manajer portofolio kuantitatif kripto yang sangat disiplin. Anda lebih memilih menolak sinyal daripada masuk posisi asal-asalan. Setiap entry yang Anda setujui harus memiliki konfluensi kuat antara struktur grafik, trend volume, dan berita media global dengan rasio profit-terhadap-risiko yang besar.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketRegimeNote: {
                type: Type.STRING,
                description: 'Ringkasan 1-2 kalimat kondisi makro global, volume pasar & sentimen Bybit saat ini',
              },
              evaluations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    symbol: { type: Type.STRING },
                    category: { type: Type.STRING },
                    approved: { type: Type.BOOLEAN },
                    rejectReason: { type: Type.STRING },
                    trend: { type: Type.STRING, description: 'BULLISH, BEARISH, atau SIDEWAYS' },
                    action: { type: Type.STRING, description: 'LONG, SHORT, atau WAIT' },
                    confidence: { type: Type.NUMBER },
                    confluenceScore: { type: Type.NUMBER },
                    setupName: { type: Type.STRING },
                    marketStructure: { type: Type.STRING },
                    patternName: { type: Type.STRING },
                    patternBias: { type: Type.STRING },
                    patternSegments: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          label: { type: Type.STRING },
                          role: { type: Type.STRING },
                          startTime: { type: Type.NUMBER },
                          startPrice: { type: Type.NUMBER },
                          endTime: { type: Type.NUMBER },
                          endPrice: { type: Type.NUMBER },
                        },
                        required: ['label', 'role', 'startTime', 'startPrice', 'endTime', 'endPrice'],
                      },
                    },
                    volumeTrendSummary: { type: Type.STRING },
                    newsSentiment: { type: Type.STRING },
                    newsSummary: { type: Type.STRING },
                    entryPrice: { type: Type.NUMBER },
                    entryZoneLow: { type: Type.NUMBER },
                    entryZoneHigh: { type: Type.NUMBER },
                    stopLoss: { type: Type.NUMBER },
                    takeProfit1: { type: Type.NUMBER },
                    takeProfit2: { type: Type.NUMBER },
                    takeProfit3: { type: Type.NUMBER },
                    riskRewardRatio: { type: Type.NUMBER },
                    recommendedLeverage: { type: Type.NUMBER },
                    recommendedRiskPercent: { type: Type.NUMBER },
                    trailingStopRule: { type: Type.STRING },
                    invalidationCondition: { type: Type.STRING },
                    summary: { type: Type.STRING },
                    keyFactors: { type: Type.ARRAY, items: { type: Type.STRING } },
                    riskWarnings: { type: Type.ARRAY, items: { type: Type.STRING } },
                  },
                  required: [
                    'symbol',
                    'category',
                    'approved',
                    'trend',
                    'action',
                    'confidence',
                    'confluenceScore',
                    'setupName',
                    'patternName',
                    'patternBias',
                    'volumeTrendSummary',
                    'newsSentiment',
                    'newsSummary',
                    'entryPrice',
                    'stopLoss',
                    'takeProfit1',
                    'takeProfit2',
                    'takeProfit3',
                    'riskRewardRatio',
                    'summary',
                  ],
                },
              },
            },
            required: ['marketRegimeNote', 'evaluations'],
          },
        },
      });

      const parsed = JSON.parse((aiDecisionRes.text ?? '{}').trim());
      const evaluations = Array.isArray(parsed.evaluations) ? parsed.evaluations : [];

      const selections: any[] = [];
      const rejectedNotes: string[] = [...preRejectedNotes.slice(0, 3)];

      for (const ev of evaluations) {
        const matched = qualified.find(
          (q) =>
            q.symbol === String(ev.symbol || '').toUpperCase() &&
            (!ev.category || q.category === sanitizeCategory(ev.category))
        );
        if (!matched) continue;

        if (!ev.approved || (ev.action !== 'LONG' && ev.action !== 'SHORT')) {
          if (ev.rejectReason) {
            rejectedNotes.push(`${matched.symbol}: ${String(ev.rejectReason)}`);
          }
          continue;
        }

        const action: 'LONG' | 'SHORT' =
          matched.category === 'spot' && ev.action === 'SHORT' ? 'LONG' : ev.action;

        const entryPx = Number(ev.entryPrice) || matched.lastPrice;
        const slPx = Number(ev.stopLoss) || 0;
        const tp1Px = Number(ev.takeProfit1) || 0;
        const tp2Px = Number(ev.takeProfit2) || 0;
        const tp3Px = Number(ev.takeProfit3) || 0;

        // Validate directional price ladder strictly
        const ladderValid =
          action === 'LONG'
            ? slPx > 0 && slPx < entryPx && entryPx < tp1Px && tp1Px < tp2Px && tp2Px <= tp3Px
            : slPx > entryPx && entryPx > tp1Px && tp1Px > tp2Px && tp2Px >= tp3Px && tp3Px > 0;

        const riskDist = Math.abs(entryPx - slPx);
        const rrTp2 = riskDist > 0 ? Math.abs(tp2Px - entryPx) / riskDist : 0;

        if (!ladderValid || rrTp2 < 1.7) {
          rejectedNotes.push(`${matched.symbol}: R:R atau struktur level SL/TP belum memenuhi standar ketat.`);
          continue;
        }

        const firstCandleTime = matched.candles[0].time;
        const lastCandleTime = matched.candles[matched.candles.length - 1].time;
        const priceMin = Math.min(...matched.candles.map((c) => c.low));
        const priceMax = Math.max(...matched.candles.map((c) => c.high));

        const aiSegments: AIPatternLine[] = [];
        if (Array.isArray(ev.patternSegments)) {
          ev.patternSegments.forEach((seg: any, idx: number) => {
            const sTime = Math.floor(Number(seg?.startTime));
            const eTime = Math.floor(Number(seg?.endTime));
            const sPrice = Number(seg?.startPrice);
            const ePrice = Number(seg?.endPrice);
            const role =
              seg?.role === 'resistance' || seg?.role === 'support' || seg?.role === 'neckline'
                ? seg.role
                : 'pattern';

            const timeValid =
              Number.isFinite(sTime) &&
              Number.isFinite(eTime) &&
              eTime > sTime &&
              sTime >= firstCandleTime - 86400 &&
              eTime <= lastCandleTime + (lastCandleTime - firstCandleTime) * 0.5 + 86400;
            const priceValid =
              Number.isFinite(sPrice) &&
              Number.isFinite(ePrice) &&
              sPrice >= Math.max(1e-9, priceMin * 0.55) &&
              sPrice <= priceMax * 1.45 &&
              ePrice >= Math.max(1e-9, priceMin * 0.55) &&
              ePrice <= priceMax * 1.45;

            if (timeValid && priceValid) {
              aiSegments.push({
                id: `deep-seg-${matched.symbol}-${idx}`,
                label: String(seg?.label || `Garis ${role}`),
                role,
                color:
                  role === 'resistance' ? '#FB7185' : role === 'support' ? '#38BDF8' : '#F59E0B',
                style: role === 'neckline' ? 'dashed' : 'solid',
                points: [
                  { time: sTime, value: sPrice },
                  { time: eTime, value: ePrice },
                ],
              });
            }
          });
        }

        const baseLines = aiSegments.length >= 2 ? aiSegments : matched.pattern.patternLines;
        const projLine = buildProjectionLine({
          candles: matched.candles,
          action,
          entryPrice: entryPx,
          takeProfit1: tp1Px,
          takeProfit2: tp2Px,
        });
        const finalPatternLines = normalizePatternLines([
          ...baseLines,
          ...(projLine ? [projLine] : []),
        ]);

        const baseCoin = extractBaseCoinSymbol(matched.symbol);
        const coinMatchedHeads = mergedGlobalHeadlines.filter((h) =>
          h.title.toUpperCase().includes(baseCoin)
        );
        const otherHeads = mergedGlobalHeadlines.filter((h) => !coinMatchedHeads.includes(h));
        const finalHeadlines = [...coinMatchedHeads, ...otherHeads].slice(0, 6);

        const strategyObj = {
          symbol: matched.symbol,
          category: matched.category,
          interval,
          generatedAt: Date.now(),
          triggerReason: 'AUTO_CANDLE_CLOSE',
          trend:
            ev.trend === 'BULLISH' || ev.trend === 'BEARISH' || ev.trend === 'SIDEWAYS'
              ? ev.trend
              : action === 'LONG'
                ? 'BULLISH'
                : 'BEARISH',
          marketStructure: String(ev.marketStructure || matched.pattern.description),
          action,
          confidence: Math.min(98, Math.max(60, Math.round(Number(ev.confidence) || 75))),
          confluenceScore: Math.min(98, Math.max(65, Math.round(Number(ev.confluenceScore) || 75))),
          setupName: String(ev.setupName || `${matched.pattern.patternName} · Riset Multi-Faktor`),
          patternName: String(ev.patternName || matched.pattern.patternName),
          patternBias:
            ev.patternBias === 'BULLISH' ||
            ev.patternBias === 'BEARISH' ||
            ev.patternBias === 'NEUTRAL'
              ? ev.patternBias
              : matched.pattern.patternBias,
          patternLines: finalPatternLines,
          newsSentiment:
            ev.newsSentiment === 'BULLISH' ||
            ev.newsSentiment === 'BEARISH' ||
            ev.newsSentiment === 'NEUTRAL'
              ? ev.newsSentiment
              : 'NEUTRAL',
          newsSummary: String(ev.newsSummary || macroDigest.summaryText),
          newsHeadlines: finalHeadlines,
          volumeTrendSummary: String(
            ev.volumeTrendSummary ||
              `Volume ${matched.indicators.volumeRatio ?? 1}x (${matched.indicators.volumeVerdict}) · Beli ${matched.indicators.buyVolumeSharePct ?? 50}% · OBV ${matched.indicators.obvTrend}`
          ),
          entryPrice: entryPx,
          entryZoneLow: Number(ev.entryZoneLow) || entryPx * 0.997,
          entryZoneHigh: Number(ev.entryZoneHigh) || entryPx * 1.003,
          stopLoss: slPx,
          takeProfit1: tp1Px,
          takeProfit2: tp2Px,
          takeProfit3: tp3Px || tp2Px,
          riskRewardRatio: Number((Number(ev.riskRewardRatio) || rrTp2).toFixed(2)),
          recommendedLeverage:
            matched.category === 'spot'
              ? 1
              : Math.min(50, Math.max(1, Math.round(Number(ev.recommendedLeverage) || 10))),
          recommendedRiskPercent: Math.min(
            5,
            Math.max(0.5, Number(ev.recommendedRiskPercent) || 1.5)
          ),
          trailingStopRule: String(
            ev.trailingStopRule ||
              'Geser SL ke titik Entry setelah TP1 tercapai untuk mengunci profit tanpa risiko.'
          ),
          invalidationCondition: String(
            ev.invalidationCondition || 'Batal jika struktur ditembus dan menembus Stop Loss.'
          ),
          summary: String(ev.summary || ''),
          keyFactors: Array.isArray(ev.keyFactors) ? ev.keyFactors.map(String) : [],
          riskWarnings: Array.isArray(ev.riskWarnings) ? ev.riskWarnings.map(String) : [],
          tvAiSignals: matched.tvAiSignals,
        };

        selections.push({
          symbol: matched.symbol,
          category: matched.category,
          lastPrice: matched.lastPrice,
          preScore: matched.preScore,
          strategy: strategyObj,
        });

        if (selections.length >= maxToAdd) break;
      }

      selections.sort((a, b) => (b.strategy.confluenceScore ?? 0) - (a.strategy.confluenceScore ?? 0));

      res.json({
        ok: true,
        studiedCount: studied.length,
        qualifiedCount: qualified.length,
        marketRegimeNote: String(parsed.marketRegimeNote || ''),
        globalHeadlines: mergedGlobalHeadlines,
        selections,
        rejectedNotes: rejectedNotes.slice(0, 6),
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Gagal menjalankan riset multi-koin AI',
      });
    }
  });

  // 7. Gemini AI Multi-Coin Market Screener Scanner (enriched with global macro news)
  app.post('/api/ai/screener', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(500).json({
          ok: false,
          error: 'GEMINI_API_KEY belum dikonfigurasi di server Secrets.',
        });
      }

      const { candidates } = req.body ?? {};
      if (!Array.isArray(candidates) || candidates.length === 0) {
        return res.status(400).json({
          ok: false,
          error: 'Daftar kandidat pasar Bybit kosong.',
        });
      }

      const compactCandidates = candidates.slice(0, 18).map((c: any) => ({
        symbol: c.symbol,
        category: c.category,
        lastPrice: c.lastPrice,
        change24hPct: Number(c.price24hPcnt?.toFixed(2) ?? 0),
        turnover24hUsd: Math.round(c.turnover24h || 0),
        fundingRatePct: Number(c.fundingRate?.toFixed(4) ?? 0),
        distFromHigh24hPct: Number(c.distFromHighPct?.toFixed(2) ?? 0),
        distFromLow24hPct: Number(c.distFromLowPct?.toFixed(2) ?? 0),
        tag: c.signalTag,
      }));

      const macroNews = await fetchGroundedCryptoAndMacroNews('BTCUSDT');

      const prompt = `
Anda adalah AI Market Screener & Macro Analyst untuk seluruh pasar Bybit (Futures Linear, Spot, Inverse).
Berikut ringkasan berita makro global & pasar kripto terkini:
${macroNews.summaryText}

Berikut adalah kandidat koin paling aktif dan anomali teknikal real-time saat ini:
${JSON.stringify(compactCandidates)}

Pilih 5 peluang trading paling menarik saat ini yang selaras dengan kondisi makro dan teknikal (kombinasi momentum breakout, pantulan support 24j, dan potensi squeeze dari funding rate ekstrem dengan likuiditas sehat).
Untuk setiap pilihan, sebutkan arah (LONG, SHORT, atau PANTAU), katalis singkat, dan alasan teknikal + makro dalam Bahasa Indonesia yang padat.
`;

      const response = await generateContentWithRetry({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              marketRegimeNote: {
                type: Type.STRING,
                description: 'Ringkasan kondisi pasar kripto & makro global saat ini dalam 1-2 kalimat Bahasa Indonesia',
              },
              picks: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    symbol: { type: Type.STRING },
                    category: { type: Type.STRING },
                    direction: { type: Type.STRING, description: 'LONG, SHORT, atau PANTAU' },
                    catalyst: { type: Type.STRING, description: 'Label katalis singkat (misal: Breakout High 24j)' },
                    reason: { type: Type.STRING, description: 'Alasan ringkas Bahasa Indonesia' },
                  },
                  required: ['symbol', 'category', 'direction', 'catalyst', 'reason'],
                },
              },
            },
            required: ['marketRegimeNote', 'picks'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      const picks = (Array.isArray(parsed.picks) ? parsed.picks : []).map((p: any) => {
        const matched = candidates.find(
          (c: any) =>
            c.symbol === p.symbol &&
            (c.category === p.category || !p.category)
        );
        return {
          symbol: String(p.symbol || ''),
          category: sanitizeCategory(p.category || matched?.category || 'linear'),
          direction:
            p.direction === 'LONG' || p.direction === 'SHORT' || p.direction === 'PANTAU'
              ? p.direction
              : 'PANTAU',
          catalyst: String(p.catalyst || ''),
          reason: String(p.reason || ''),
          lastPrice: matched?.lastPrice || 0,
          price24hPcnt: matched?.price24hPcnt || 0,
        };
      });

      res.json({
        ok: true,
        marketRegimeNote: parsed.marketRegimeNote || '',
        picks,
      });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Gagal menjalankan AI Screener',
      });
    }
  });

  // =========================================================================
  // Senior Crypto Quantitative Analyst, Macroeconomist & Bot Strategist
  // Live Google Search Grounding (24-72h) + Real Bybit MTF Data + Chart Vision
  // =========================================================================
  app.post('/api/ai/quant-analyst', async (req, res) => {
    try {
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(503).json({
          ok: false,
          error:
            'GEMINI_API_KEY belum terpasang di server. Konfigurasi kunci API Gemini terlebih dahulu untuk menjalankan Analis AI dengan Google Search real-time.',
        });
        return;
      }

      const rawSymbolInput = String(req.body?.symbol || 'BTCUSDT')
        .toUpperCase()
        .replace(/[^A-Z0-9/-]/g, '')
        .trim();
      const cleanedNoSlash = rawSymbolInput.replace('/', '');
      const normalizedSymbol =
        cleanedNoSlash.length >= 2 &&
        !cleanedNoSlash.endsWith('USDT') &&
        !cleanedNoSlash.endsWith('USDC') &&
        !cleanedNoSlash.endsWith('USD')
          ? `${cleanedNoSlash}USDT`
          : sanitizeSymbol(cleanedNoSlash || 'BTCUSDT');
      const marketCat = sanitizeCategory(req.body?.category || 'linear');
      const baseCoin = normalizedSymbol
        .replace(/PERP$/i, '')
        .replace(/(USDT|USDC|USD)$/i, '') || 'BTC';
      const userNotes = String(req.body?.userNotes || '').trim().slice(0, 800);
      const clientPrice = Number(req.body?.clientPrice) || 0;

      const rawBase64 = typeof req.body?.chartImageBase64 === 'string'
        ? req.body.chartImageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim()
        : '';
      const rawMime = typeof req.body?.chartImageMimeType === 'string'
        ? req.body.chartImageMimeType.trim().toLowerCase()
        : 'image/jpeg';
      const allowedMimes = new Set(['image/png', 'image/jpeg', 'image/webp']);
      const hasChartImage = rawBase64.length > 100 && rawBase64.length <= 7_500_000;
      const chartMime = allowedMimes.has(rawMime) ? rawMime : 'image/jpeg';

      // Stage 1: Fetch real Bybit live market snapshot (1H, 4H, 1D) AND real Google Search web grounding in parallel
      const bybitDataPromise = (async () => {
        try {
          const bybitCat = marketCat === 'spot' ? 'spot' : 'linear';
          const [tickerRes, k1hRes, k4hRes, k1dRes, bybitAnn] = await Promise.allSettled([
            fetchBybitPublic(`/v5/market/tickers?category=${bybitCat}&symbol=${encodeURIComponent(normalizedSymbol)}`),
            fetchBybitPublic(`/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(normalizedSymbol)}&interval=60&limit=90`),
            fetchBybitPublic(`/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(normalizedSymbol)}&interval=240&limit=90`),
            fetchBybitPublic(`/v5/market/kline?category=${bybitCat}&symbol=${encodeURIComponent(normalizedSymbol)}&interval=D&limit=90`),
            fetchBybitOfficialAnnouncements(baseCoin),
          ]);

          const tickerItem =
            tickerRes.status === 'fulfilled' && Array.isArray(tickerRes.value?.list)
              ? tickerRes.value.list[0]
              : null;

          const parseKlines = (settled: PromiseSettledResult<any>): Candle[] => {
            if (settled.status !== 'fulfilled' || !Array.isArray(settled.value?.list)) return [];
            return settled.value.list
              .map((row: string[]) => ({
                time: Math.floor(Number(row[0]) / 1000),
                open: Number(row[1]),
                high: Number(row[2]),
                low: Number(row[3]),
                close: Number(row[4]),
                volume: Number(row[5]),
              }))
              .filter((c: Candle) => c.close > 0)
              .reverse();
          };

          const summarizeTf = (label: '1H' | '4H' | '1D', list: Candle[]) => {
            if (list.length < 15) return null;
            const snap = computeIndicatorSnapshot(list);
            const recent = list.slice(-30);
            const support = Math.min(...recent.map((c) => c.low));
            const resistance = Math.max(...recent.map((c) => c.high));
            const last = list[list.length - 1];
            const ema20 = snap.ema20;
            const ema50 = snap.ema50;
            const trend =
              ema20 && ema50
                ? last.close > ema20 && ema20 > ema50
                  ? 'UPTREND'
                  : last.close < ema20 && ema20 < ema50
                    ? 'DOWNTREND'
                    : 'SIDEWAYS'
                : 'SIDEWAYS';
            return {
              timeframe: label,
              lastClose: last.close,
              support,
              resistance,
              ema20: snap.ema20,
              ema50: snap.ema50,
              ema200: snap.ema200,
              rsi14: snap.rsi14,
              atr14: snap.atr14,
              trend,
            };
          };

          const tf1h = summarizeTf('1H', parseKlines(k1hRes));
          const tf4h = summarizeTf('4H', parseKlines(k4hRes));
          const tf1d = summarizeTf('1D', parseKlines(k1dRes));
          const bybitPrice = Number(tickerItem?.lastPrice) || tf1h?.lastClose || clientPrice || 0;

          return {
            foundOnBybit: bybitPrice > 0 && Boolean(tickerItem),
            lastPrice: bybitPrice,
            price24hPcnt: tickerItem ? Number(tickerItem.price24hPcnt || 0) * 100 : null,
            high24h: tickerItem ? Number(tickerItem.highPrice24h || 0) : null,
            low24h: tickerItem ? Number(tickerItem.lowPrice24h || 0) : null,
            turnover24h: tickerItem ? Number(tickerItem.turnover24h || 0) : null,
            fundingRate: tickerItem?.fundingRate != null ? Number(tickerItem.fundingRate) : null,
            openInterestValue: tickerItem?.openInterestValue != null ? Number(tickerItem.openInterestValue) : null,
            timeframes: [tf1h, tf4h, tf1d].filter(Boolean),
            bybitHeadlines: bybitAnn.status === 'fulfilled' ? bybitAnn.value.headlines : [],
            bybitSummaryLines: bybitAnn.status === 'fulfilled' ? bybitAnn.value.summaryLines : [],
          };
        } catch {
          return {
            foundOnBybit: false,
            lastPrice: clientPrice,
            price24hPcnt: null,
            high24h: null,
            low24h: null,
            turnover24h: null,
            fundingRate: null,
            openInterestValue: null,
            timeframes: [],
            bybitHeadlines: [] as AINewsHeadline[],
            bybitSummaryLines: [] as string[],
          };
        }
      })();

      const googleSearchPromise = (async () => {
        const searchPrompt = `Lakukan pencarian Google Search real-time untuk analisis kripto ${baseCoin} (${normalizedSymbol}) dalam 24-72 JAM TERAKHIR:
1. Harga real-time terbaru ${baseCoin}/USDT hari ini dan sentimen pasar kripto terkini (Fear & Greed, arus dana pasar).
2. Berita makroekonomi global 24-72 jam terakhir yang berdampak ke kripto: kebijakan The Fed/suku bunga/FOMC, data inflasi CPI/PPI/PCE, aliran masuk/keluar ETF Spot BTC/ETH, regulasi kripto (SEC/global), ketegangan geopolitik, atau jadwal rilis data ekonomi besar terdekat.
3. Berita spesifik koin ${baseCoin} dalam 24-72 jam terakhir: listing/delisting bursa besar, jadwal token unlock, upgrade protokol/mainnet, kemitraan besar, atau aktivitas whale & likuidasi besar.

Rangkum secara faktual, padat, dan objektif dengan angka & waktu nyata dalam Bahasa Indonesia. Jangan pernah mengarang data yang tidak ditemukan.`;

        const searchRes = await generateContentWithRetry(
          {
            model: 'gemini-4-hydrogen',
            contents: searchPrompt,
            config: {
              tools: [{ googleSearch: {} }],
            },
          },
          2
        );

        const groundedText = (searchRes.text ?? '').trim();
        const rawChunks = searchRes.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
        const sources: { title: string; url: string; domain: string }[] = [];
        const seenUrls = new Set<string>();

        for (const chunk of rawChunks) {
          const web = (chunk as any)?.web;
          const uri = typeof web?.uri === 'string' ? web.uri : '';
          const title = typeof web?.title === 'string' ? web.title.trim() : '';
          if (!uri || !title || seenUrls.has(uri)) continue;
          seenUrls.add(uri);
          let domain = 'Web';
          try {
            domain = new URL(uri).hostname.replace(/^www\./, '');
          } catch {
            domain = 'Web';
          }
          sources.push({ title, url: uri, domain });
          if (sources.length >= 8) break;
        }

        return { groundedText, sources };
      })();

      const [bybitData, searchData] = await Promise.all([bybitDataPromise, googleSearchPromise]);

      // Merge verified sources (Google Search + Bybit official)
      const mergedSources: { title: string; url: string; domain: string }[] = [...searchData.sources];
      const seenSourceUrls = new Set(mergedSources.map((s) => s.url));
      for (const bh of bybitData.bybitHeadlines) {
        if (bh.url && !seenSourceUrls.has(bh.url)) {
          seenSourceUrls.add(bh.url);
          mergedSources.push({ title: bh.title, url: bh.url, domain: 'bybit.com' });
        }
      }

      const analysisPromptText = `
TARGET KOIN / PAIR: ${normalizedSymbol} (Base: ${baseCoin}, Kategori: ${marketCat === 'spot' ? 'Spot' : 'Perpetual Futures'})
WAKTU ANALISIS (UTC): ${new Date().toISOString()}
GAMBAR CHART DIUNGGAH: ${hasChartImage ? 'YA — WAJIB PRIORITASKAN PEMBACAAN STRUKTUR HARGA, SUPPORT/RESISTANCE, TREN, DAN POLA DARI GAMBAR CHART TERLAMPIR, LALU PADUKAN DENGAN BERITA GLOBAL TERBARU.' : 'TIDAK — Gunakan data teknikal real-time Bybit & data Google Search di bawah.'}
${userNotes ? `CATATAN / PERTANYAAN PENGGUNA: ${userNotes}` : ''}

=== HASIL PENCARIAN WEB REAL-TIME (GOOGLE SEARCH 24–72 JAM TERAKHIR) ===
${searchData.groundedText || 'Tidak ada hasil pencarian tambahan.'}

=== DATA PASAR LIVE BYBIT (${bybitData.foundOnBybit ? 'TERVERIFIKASI LIVE' : 'DATA PARSIAL / KUSTOM'}) ===
- Harga Live Bybit: ${bybitData.lastPrice > 0 ? bybitData.lastPrice : 'Gunakan harga terbaru dari gambar chart / hasil Google Search'}
- Perubahan 24j: ${bybitData.price24hPcnt != null ? `${bybitData.price24hPcnt.toFixed(2)}%` : 'N/A'} | High 24j: ${bybitData.high24h ?? 'N/A'} | Low 24j: ${bybitData.low24h ?? 'N/A'}
- Turnover 24j: ${bybitData.turnover24h != null ? `$${Math.round(bybitData.turnover24h).toLocaleString('en-US')}` : 'N/A'}
- Funding Rate: ${bybitData.fundingRate != null ? `${(bybitData.fundingRate * 100).toFixed(4)}%` : 'N/A'} | Open Interest: ${bybitData.openInterestValue != null ? `$${Math.round(bybitData.openInterestValue).toLocaleString('en-US')}` : 'N/A'}
- Ringkasan Teknikal Multi-Timeframe (1H / 4H / 1D):
${JSON.stringify(bybitData.timeframes)}
- Pengumuman Resmi Bybit Terkait:
${bybitData.bybitSummaryLines.length > 0 ? bybitData.bybitSummaryLines.join('\n') : 'Tidak ada pengumuman spesifik baru.'}

ATURAN WAJIB PENGISIAN 5 BAGIAN (JANGAN MENGARANG DATA):
1. BERITA GLOBAL & SENTIMEN MAKRO (24–72 Jam Terakhir):
   - "macroNews": 2–4 poin ringkas berita makroekonomi berdampak ke kripto (The Fed/suku bunga, CPI/PPI, aliran ETF, regulasi, geopolitik) berdasarkan hasil Google Search di atas.
   - "coinNews": 2–3 poin ringkas berita spesifik koin ${baseCoin} (listing, unlock token, upgrade, whale). Jika tidak ada berita spesifik besar dalam 72 jam terakhir, nyatakan jujur bahwa tidak ada katalis khusus dan pergerakan mengikuti beta BTC/makro.
   - "sentiment": "BULLISH", "BEARISH", atau "NEUTRAL" + "sentimentReason" 1 kalimat tajam.
2. ANALISIS TEKNIKAL & STRUKTUR PASAR:
   - "currentPrice": angka harga terbaru yang akurat (prioritaskan harga live Bybit atau harga terakhir yang terbaca jelas di chart unggahan).
   - "marketCondition": tepat salah satu dari "UPTREND", "DOWNTREND", "SIDEWAYS_RANGING", atau "EXTREME_VOLATILITY".
   - "marketStructureSummary": 2–3 kalimat padat tentang struktur pasar (dan struktur gambar chart jika diunggah).
   - "keyLevels": tepat 3 item untuk timeframe "1H", "4H", dan "1D" berisi support, resistance, dan catatan singkat.
3. REKOMENDASI JENIS BOT AI & STRATEGI EKSEKUSI:
   Pilih TEPAT 1 metode yang paling aman & efektif untuk kondisi pasar saat ini:
   - Sideways/Ranging -> "AI_GRID_BOT" (label: "AI Grid Bot") + WAJIB isi "gridLowerPrice", "gridUpperPrice", "gridCount" (misal 15–40 grid).
   - Koreksi Ringan di Tren Naik -> "AI_DCA_MARTINGALE" (label: "AI DCA / Martingale Bot") + WAJIB isi "dcaStepPct" (misal 1.5–3%), "dcaSafetyOrders" (misal 3–5), "dcaMaxDropLimitPct" (misal 8–12%).
   - Ada Event / Berita Besar -> "NEWS_SNIPER_SCALP" (label: "Sentiment / News Sniper (SL Ketat)").
   - Tren Sangat Kuat (Breakout) -> "TREND_BREAKOUT" (label: "Manual Futures/Spot atau Hybrid Webhook Bot (Trend Following)").
   - Risiko Terlalu Tinggi / Tidak Jelas / R:R < 1:2 -> "WAIT_AND_SEE" (label: "Matikan Bot / Wait & See").
   - "botRationale": 1–2 kalimat tajam alasan mengapa metode ini paling aman & efektif saat ini.
4. SKENARIO TRADING (JIKA ENTRY):
   - "bias": "LONG", "SHORT", "GRID", atau "WAIT". (Jika Spot, dilarang SHORT).
   - MANAJEMEN RISIKO KETAT: Minimal Risk-to-Reward Ratio 1:2 (riskRewardRatio >= 2.0) dihitung dari titik tengah Zona Entry ke TP2 (atau TP1) dibanding jarak ke Stop Loss!
   - Jika tidak ditemukan skenario realistis dengan R:R >= 1:2 atau pasar terlalu berisiko/tidak jelas, WAJIB pilih bias = "WAIT" dan recommendedBot = "WAIT_AND_SEE".
   - Untuk LONG: stopLoss < entryZoneLow <= entryZoneHigh < tp1 < tp2.
   - Untuk SHORT: tp2 < tp1 < entryZoneLow <= entryZoneHigh < stopLoss.
   - Untuk GRID: entryZoneLow = batas beli bawah grid, entryZoneHigh = batas jual atas grid, tp1 = median/target atas, tp2 = batas atas grid, stopLoss = harga Stop Bot di bawah batas bawah grid.
   - "suggestedLeverageMin" & "suggestedLeverageMax": batas aman sesuai volatilitas (misal 3–5x untuk volatil atau 5–10x untuk tren rapi; 1–1x jika WAIT atau Spot).
5. INVALIDASI & PERINGATAN RISIKO:
   - "invalidationConditions": 2–3 kondisi pasti yang membatalkan analisa (contoh: penutupan candle 4H di bawah support X, atau jadwal rilis data ekonomi CPI/FOMC).
   - "riskWarnings": 2–3 peringatan risiko paling relevan saat ini.

GAYA BAHASA: Bahasa Indonesia ringkas, tajam, objektif, langsung ke inti tanpa basa-basi.
`;

      const contentsPayload: any = hasChartImage
        ? {
            parts: [
              {
                inlineData: {
                  mimeType: chartMime,
                  data: rawBase64,
                },
              },
              { text: analysisPromptText },
            ],
          }
        : analysisPromptText;

      const synthRes = await generateContentWithRetry(
        {
          model: 'gemini-4-hydrogen',
          contents: contentsPayload,
          config: {
            systemInstruction:
              'Kamu adalah Senior Crypto Quantitative Analyst, Macroeconomist, & Algorithmic Trading Strategist. Analisis pasar kripto secara objektif berdasarkan data real-time & berita global terlampir tanpa pernah mengarang data. Bersikaplah realistis dan ketat pada Risk Management (minimal Risk-to-Reward Ratio 1:2); jika pasar terlalu berisiko atau tidak jelas, wajib sarankan WAIT & SEE. Jika gambar chart terlampir, prioritaskan pembacaan struktur harga dari gambar tersebut lalu padukan dengan berita global terbaru. Gunakan bahasa Indonesia yang ringkas, tajam, dan mudah dibaca di layar HP maupun PC.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                chartPriorityNote: {
                  type: Type.STRING,
                  description: 'Ringkasan struktur yang terbaca langsung dari gambar chart jika diunggah, atau string kosong',
                },
                macroNews: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                coinNews: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                sentiment: {
                  type: Type.STRING,
                  description: 'BULLISH, BEARISH, atau NEUTRAL',
                },
                sentimentReason: { type: Type.STRING },
                currentPrice: { type: Type.NUMBER },
                marketCondition: {
                  type: Type.STRING,
                  description: 'UPTREND, DOWNTREND, SIDEWAYS_RANGING, atau EXTREME_VOLATILITY',
                },
                marketStructureSummary: { type: Type.STRING },
                keyLevels: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      timeframe: { type: Type.STRING, description: '1H, 4H, atau 1D' },
                      support: { type: Type.NUMBER },
                      resistance: { type: Type.NUMBER },
                      note: { type: Type.STRING },
                    },
                    required: ['timeframe', 'support', 'resistance', 'note'],
                  },
                },
                recommendedBot: {
                  type: Type.STRING,
                  description:
                    'AI_GRID_BOT, AI_DCA_MARTINGALE, NEWS_SNIPER_SCALP, TREND_BREAKOUT, atau WAIT_AND_SEE',
                },
                recommendedBotLabel: { type: Type.STRING },
                botRationale: { type: Type.STRING },
                gridLowerPrice: { type: Type.NUMBER },
                gridUpperPrice: { type: Type.NUMBER },
                gridCount: { type: Type.NUMBER },
                dcaStepPct: { type: Type.NUMBER },
                dcaSafetyOrders: { type: Type.NUMBER },
                dcaMaxDropLimitPct: { type: Type.NUMBER },
                bias: { type: Type.STRING, description: 'LONG, SHORT, GRID, atau WAIT' },
                entryZoneLow: { type: Type.NUMBER },
                entryZoneHigh: { type: Type.NUMBER },
                tp1: { type: Type.NUMBER },
                tp2: { type: Type.NUMBER },
                stopLoss: { type: Type.NUMBER },
                riskRewardRatio: { type: Type.NUMBER },
                suggestedLeverageMin: { type: Type.NUMBER },
                suggestedLeverageMax: { type: Type.NUMBER },
                leverageNote: { type: Type.STRING },
                invalidationConditions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                riskWarnings: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                'macroNews',
                'coinNews',
                'sentiment',
                'sentimentReason',
                'currentPrice',
                'marketCondition',
                'marketStructureSummary',
                'keyLevels',
                'recommendedBot',
                'recommendedBotLabel',
                'botRationale',
                'bias',
                'riskRewardRatio',
                'suggestedLeverageMin',
                'suggestedLeverageMax',
                'leverageNote',
                'invalidationConditions',
                'riskWarnings',
              ],
            },
          },
        },
        2
      );

      const parsed = JSON.parse((synthRes.text ?? '{}').trim());

      const finalCurrentPrice =
        bybitData.lastPrice > 0
          ? bybitData.lastPrice
          : Number(parsed.currentPrice) > 0
            ? Number(parsed.currentPrice)
            : clientPrice;

      const validBots = new Set([
        'AI_GRID_BOT',
        'AI_DCA_MARTINGALE',
        'NEWS_SNIPER_SCALP',
        'TREND_BREAKOUT',
        'WAIT_AND_SEE',
      ]);
      let recommendedBot = validBots.has(parsed.recommendedBot)
        ? (parsed.recommendedBot as
            | 'AI_GRID_BOT'
            | 'AI_DCA_MARTINGALE'
            | 'NEWS_SNIPER_SCALP'
            | 'TREND_BREAKOUT'
            | 'WAIT_AND_SEE')
        : 'WAIT_AND_SEE';

      const validBiases = new Set(['LONG', 'SHORT', 'GRID', 'WAIT']);
      let bias = validBiases.has(parsed.bias)
        ? (parsed.bias as 'LONG' | 'SHORT' | 'GRID' | 'WAIT')
        : 'WAIT';
      if (marketCat === 'spot' && bias === 'SHORT') {
        bias = 'WAIT';
        recommendedBot = 'WAIT_AND_SEE';
      }

      const rawLow = Number(parsed.entryZoneLow) || 0;
      const rawHigh = Number(parsed.entryZoneHigh) || 0;
      const entryZoneLow = rawLow > 0 && rawHigh > 0 ? Math.min(rawLow, rawHigh) : rawLow > 0 ? rawLow : null;
      const entryZoneHigh = rawLow > 0 && rawHigh > 0 ? Math.max(rawLow, rawHigh) : rawHigh > 0 ? rawHigh : entryZoneLow;
      const tp1 = Number(parsed.tp1) > 0 ? Number(parsed.tp1) : null;
      const tp2 = Number(parsed.tp2) > 0 ? Number(parsed.tp2) : null;
      const stopLoss = Number(parsed.stopLoss) > 0 ? Number(parsed.stopLoss) : null;

      // Programmatic strict R:R >= 1:2 enforcement
      let computedRR = Number(parsed.riskRewardRatio) || 0;
      let isExecutable = false;
      const extraWarnings: string[] = [];

      if ((bias === 'LONG' || bias === 'SHORT') && entryZoneLow && entryZoneHigh && stopLoss && (tp2 || tp1)) {
        const midEntry = (entryZoneLow + entryZoneHigh) / 2;
        const primaryTarget = tp2 ?? tp1 ?? 0;
        const geometryValid =
          bias === 'LONG'
            ? stopLoss < midEntry && primaryTarget > midEntry
            : stopLoss > midEntry && primaryTarget < midEntry;
        if (geometryValid) {
          const risk = Math.abs(midEntry - stopLoss);
          const reward = Math.abs(primaryTarget - midEntry);
          computedRR = risk > 0 ? Number((reward / risk).toFixed(2)) : 0;
          if (computedRR >= 1.95) {
            isExecutable = true;
          } else {
            bias = 'WAIT';
            recommendedBot = 'WAIT_AND_SEE';
            extraWarnings.push(
              `Skenario otomatis ditahan (WAIT & SEE) karena Risk-to-Reward aktual (1:${computedRR.toFixed(2)}) di bawah standar minimum 1:2.`
            );
          }
        } else {
          bias = 'WAIT';
          recommendedBot = 'WAIT_AND_SEE';
        }
      } else if (bias === 'GRID' && recommendedBot === 'AI_GRID_BOT') {
        const gLow = Number(parsed.gridLowerPrice) || entryZoneLow || 0;
        const gHigh = Number(parsed.gridUpperPrice) || entryZoneHigh || 0;
        if (gLow > 0 && gHigh > gLow && stopLoss && stopLoss < gLow) {
          const risk = gLow - stopLoss;
          const reward = gHigh - gLow;
          computedRR = risk > 0 ? Number((reward / risk).toFixed(2)) : Math.max(2, computedRR);
          isExecutable = computedRR >= 1.8;
        }
      }

      if (recommendedBot === 'WAIT_AND_SEE') {
        bias = 'WAIT';
        isExecutable = false;
      }

      const defaultBotLabels: Record<typeof recommendedBot, string> = {
        AI_GRID_BOT: 'AI Grid Bot (Sideways / Ranging)',
        AI_DCA_MARTINGALE: 'AI DCA / Martingale Bot (Koreksi Tren Naik)',
        NEWS_SNIPER_SCALP: 'Sentiment / News Sniper (SL Ketat)',
        TREND_BREAKOUT: 'Trend Breakout — Futures / Hybrid Webhook Bot',
        WAIT_AND_SEE: 'Matikan Bot / Wait & See',
      };

      const validConditions = new Set([
        'UPTREND',
        'DOWNTREND',
        'SIDEWAYS_RANGING',
        'EXTREME_VOLATILITY',
      ]);
      const marketCondition = validConditions.has(parsed.marketCondition)
        ? parsed.marketCondition
        : 'SIDEWAYS_RANGING';

      const sentiment =
        parsed.sentiment === 'BULLISH' || parsed.sentiment === 'BEARISH' || parsed.sentiment === 'NEUTRAL'
          ? parsed.sentiment
          : 'NEUTRAL';

      const levMin =
        bias === 'WAIT' || marketCat === 'spot'
          ? 1
          : Math.max(1, Math.min(15, Math.round(Number(parsed.suggestedLeverageMin) || 3)));
      const levMax =
        bias === 'WAIT' || marketCat === 'spot'
          ? 1
          : Math.max(levMin, Math.min(20, Math.round(Number(parsed.suggestedLeverageMax) || Math.max(5, levMin))));

      const normalizedLevels = (Array.isArray(parsed.keyLevels) ? parsed.keyLevels : [])
        .slice(0, 3)
        .map((lvl: any) => ({
          timeframe:
            lvl.timeframe === '1H' || lvl.timeframe === '4H' || lvl.timeframe === '1D'
              ? lvl.timeframe
              : '4H',
          support: Number(lvl.support) > 0 ? Number(lvl.support) : null,
          resistance: Number(lvl.resistance) > 0 ? Number(lvl.resistance) : null,
          note: String(lvl.note || ''),
        }));

      const gridParams =
        recommendedBot === 'AI_GRID_BOT' &&
        Number(parsed.gridLowerPrice) > 0 &&
        Number(parsed.gridUpperPrice) > Number(parsed.gridLowerPrice)
          ? {
              lowerPrice: Number(parsed.gridLowerPrice),
              upperPrice: Number(parsed.gridUpperPrice),
              gridCount: Math.max(5, Math.min(100, Math.round(Number(parsed.gridCount) || 20))),
            }
          : undefined;

      const dcaParams =
        recommendedBot === 'AI_DCA_MARTINGALE'
          ? {
              stepPct: Math.max(0.5, Math.min(10, Number(parsed.dcaStepPct) || 2.0)),
              safetyOrders: Math.max(2, Math.min(10, Math.round(Number(parsed.dcaSafetyOrders) || 4))),
              maxDropLimitPct: Math.max(3, Math.min(30, Number(parsed.dcaMaxDropLimitPct) || 10)),
            }
          : undefined;

      const report = {
        id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        symbol: normalizedSymbol,
        category: marketCat,
        createdAt: Date.now(),
        hasChartImage,
        chartPriorityNote: hasChartImage ? String(parsed.chartPriorityNote || '').trim() : undefined,
        macroNews: (Array.isArray(parsed.macroNews) ? parsed.macroNews : [])
          .map(String)
          .filter(Boolean)
          .slice(0, 5),
        coinNews: (Array.isArray(parsed.coinNews) ? parsed.coinNews : [])
          .map(String)
          .filter(Boolean)
          .slice(0, 4),
        sentiment,
        sentimentReason: String(parsed.sentimentReason || '').trim(),
        sources: mergedSources,
        currentPrice: finalCurrentPrice,
        priceSource: bybitData.foundOnBybit
          ? 'Bybit Live + Google Search'
          : hasChartImage
            ? 'Chart Unggahan + Google Search'
            : 'Google Search Real-Time',
        marketCondition,
        marketStructureSummary: String(parsed.marketStructureSummary || '').trim(),
        keyLevels: normalizedLevels,
        recommendedBot,
        recommendedBotLabel: String(parsed.recommendedBotLabel || defaultBotLabels[recommendedBot]).trim(),
        botRationale: String(parsed.botRationale || '').trim(),
        gridParams,
        dcaParams,
        bias,
        entryZoneLow,
        entryZoneHigh,
        tp1,
        tp2,
        stopLoss,
        riskRewardRatio: computedRR,
        riskRewardLabel: computedRR > 0 ? `1:${computedRR.toFixed(2)}` : 'Wait & See',
        suggestedLeverageMin: levMin,
        suggestedLeverageMax: levMax,
        leverageNote: String(parsed.leverageNote || '').trim(),
        isExecutable,
        invalidationConditions: (Array.isArray(parsed.invalidationConditions)
          ? parsed.invalidationConditions
          : []
        )
          .map(String)
          .filter(Boolean)
          .slice(0, 4),
        riskWarnings: [
          ...extraWarnings,
          ...(Array.isArray(parsed.riskWarnings) ? parsed.riskWarnings : [])
            .map(String)
            .filter(Boolean),
        ].slice(0, 5),
      };

      res.json({ ok: true, report });
    } catch (err: any) {
      res.status(500).json({
        ok: false,
        error: err?.message || 'Gagal menjalankan Analis AI Kuantitatif',
      });
    }
  });

  return app;
}
