import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export interface GoogleSessionUser {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

interface SessionEntry {
  user: GoogleSessionUser;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __oauthPendingStates?: Map<string, PendingStateEntry>;
  __oauthSessions?: Map<string, SessionEntry>;
  __oauthRevokedSids?: Set<string>;
  __oauthEphemeralSecret?: string;
};

const pendingStates = (globalStore.__oauthPendingStates ??= new Map());
const sessions = (globalStore.__oauthSessions ??= new Map());
const revokedSids = (globalStore.__oauthRevokedSids ??= new Set());

function getCookieSigningKey(): string {
  const configured = (
    process.env['SESSION_SECRET'] ||
    process.env['GOOGLE_CLIENT_SECRET'] ||
    process.env['CLOUDFLARE_API_TOKEN'] ||
    ''
  ).trim();
  if (configured) return configured;
  return (globalStore.__oauthEphemeralSecret ??= crypto.randomBytes(32).toString('hex'));
}

function signPayload(payloadObj: unknown): string {
  const payload = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCookieSigningKey())
    .update(payload, 'utf8')
    .digest('base64url');
  return `${payload}.${sig}`;
}

function verifySignedPayload<T>(token: string): T | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!payload || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', getCookieSigningKey())
    .update(payload, 'utf8')
    .digest('base64url');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  const actualBuf = Buffer.from(sig, 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function sha256Base64Url(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value, 'utf8')
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function createOAuthState(): {
  state: string;
  nonce: string;
  codeChallenge: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = sha256Base64Url(codeVerifier);
  const expiresAt = now + STATE_TTL_MS;
  const nonce = signPayload({
    s: state,
    v: codeVerifier,
    exp: expiresAt,
  });

  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt,
  });

  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { valid: true; codeVerifier: string } | { valid: false } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (entry) {
    pendingStates.delete(incomingState); // Single-use
    if (entry.expiresAt <= Date.now()) return { valid: false };

    const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
    const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
    if (
      expectedBuf.length !== actualBuf.length ||
      !crypto.timingSafeEqual(expectedBuf, actualBuf)
    ) {
      return { valid: false };
    }
    return { valid: true, codeVerifier: entry.codeVerifier };
  }

  // Stateless HMAC fallback across Cloudflare Worker isolates
  const signed = verifySignedPayload<{ s?: string; v?: string; exp?: number }>(cookieNonce);
  if (
    !signed ||
    typeof signed.s !== 'string' ||
    typeof signed.v !== 'string' ||
    typeof signed.exp !== 'number' ||
    signed.exp <= Date.now()
  ) {
    return { valid: false };
  }
  const sExpected = Buffer.from(signed.s, 'utf8');
  const sActual = Buffer.from(incomingState, 'utf8');
  if (sExpected.length !== sActual.length || !crypto.timingSafeEqual(sExpected, sActual)) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: signed.v };
}

export function saveUserSession(sessionId: string, user: GoogleSessionUser): string {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  const expiresAt = now + SESSION_TTL_MS;
  const signedToken = `${sessionId}.${signPayload({ sid: sessionId, u: user, exp: expiresAt })}`;
  sessions.set(signedToken, {
    user,
    expiresAt,
  });
  return signedToken;
}

export function getUserSession(sessionToken: string | undefined): GoogleSessionUser | null {
  if (!sessionToken || revokedSids.has(sessionToken)) return null;
  const entry = sessions.get(sessionToken);
  if (entry) {
    if (entry.expiresAt <= Date.now()) {
      sessions.delete(sessionToken);
      return null;
    }
    return entry.user;
  }

  // Stateless HMAC fallback across Cloudflare Worker isolates
  const dot = sessionToken.indexOf('.');
  if (dot <= 0) return null;
  const sid = sessionToken.slice(0, dot);
  if (revokedSids.has(sid)) return null;
  const signedPart = sessionToken.slice(dot + 1);
  const decoded = verifySignedPayload<{ sid?: string; u?: GoogleSessionUser; exp?: number }>(
    signedPart
  );
  if (
    !decoded ||
    decoded.sid !== sid ||
    !decoded.u ||
    typeof decoded.exp !== 'number' ||
    decoded.exp <= Date.now()
  ) {
    return null;
  }
  return decoded.u;
}

export function deleteUserSession(sessionToken: string | undefined): void {
  if (!sessionToken) return;
  sessions.delete(sessionToken);
  revokedSids.add(sessionToken);
  const dot = sessionToken.indexOf('.');
  if (dot > 0) revokedSids.add(sessionToken.slice(0, dot));
  while (revokedSids.size > MAX_SESSIONS) {
    const oldest = revokedSids.values().next().value;
    if (!oldest) break;
    revokedSids.delete(oldest);
  }
}

export function sanitizePictureUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS' }
    : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Autentikasi Google gagal' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Login Google berhasil. Jendela ini akan tertutup otomatis.'
    : 'Login Google gagal. Anda dapat menutup jendela ini dan mencoba lagi.';

  return `<!doctype html>
<html lang="id">
  <head><meta charset="utf-8" /><title>Login Google — Bybit Pulse</title></head>
  <body style="font-family:system-ui,sans-serif;background:#070a0f;color:#f1f5f9;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
