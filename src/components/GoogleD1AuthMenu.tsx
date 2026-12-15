import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { isTrustedOAuthOrigin } from '../lib/oauthOrigin';

export interface AuthUserProfile {
  sub: string;
  email: string;
  name: string;
  picture: string;
}

export type CloudSyncState = 'idle' | 'syncing' | 'synced' | 'error';

interface GoogleD1AuthMenuProps {
  user: AuthUserProfile | null;
  oauthConfigured: boolean;
  d1Configured: boolean;
  syncState: CloudSyncState;
  syncBackend: 'cloudflare_d1' | 'session_memory' | null;
  lastSyncedAt: number | null;
  syncError: string | null;
  syncCounts?: {
    botModalPositions: number;
    botModalEquity: number;
    aiPositions: number;
    quantReports: number;
  };
  onAuthChanged: (opts?: { justLoggedIn?: boolean }) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onPullNow: () => Promise<void>;
}

function GoogleIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.3v3.09A11.99 11.99 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.29 14.29A7.2 7.2 0 0 1 4.91 12c0-.79.14-1.56.38-2.29V6.62H1.3A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.3 5.38l3.99-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A11.99 11.99 0 0 0 1.3 6.62l3.99 3.09c.94-2.84 3.59-4.95 6.71-4.95Z"
      />
    </svg>
  );
}

function isSafeHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

export function GoogleD1AuthMenu({
  user,
  oauthConfigured,
  d1Configured,
  syncState,
  syncBackend,
  lastSyncedAt,
  syncError,
  syncCounts,
  onAuthChanged,
  onSyncNow,
  onPullNow,
}: GoogleD1AuthMenuProps) {
  const [connecting, setConnecting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [schemaSql, setSchemaSql] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const callbackUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback';

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!isTrustedOAuthOrigin(event.origin)) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setAuthError(null);
        void onAuthChanged({ justLoggedIn: true });
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setAuthError(
          typeof event.data?.error === 'string'
            ? event.data.error
            : 'Login Google gagal. Silakan coba lagi.'
        );
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [onAuthChanged, stopPolling]);

  const openGuideModal = useCallback(async () => {
    setGuideOpen(true);
    setMenuOpen(false);
    if (!schemaSql) {
      try {
        const res = await fetch('/api/sync/schema-sql');
        if (res.ok) {
          const data = (await res.json()) as { sql?: string };
          if (data.sql) setSchemaSql(data.sql);
        }
      } catch {
        // ignore
      }
    }
  }, [schemaSql]);

  const handleCopy = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore clipboard errors
    }
  }, []);

  const handleGoogleLogin = async () => {
    setAuthError(null);

    if (!oauthConfigured) {
      void openGuideModal();
      return;
    }

    setConnecting(true);
    try {
      const response = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await response.json().catch(() => null)) as {
        url?: string;
        error?: string;
      } | null;

      if (!response.ok || !data?.url) {
        setConnecting(false);
        setAuthError(data?.error || 'Konfigurasi Google OAuth belum lengkap.');
        void openGuideModal();
        return;
      }

      const popup = window.open(data.url, 'google_oauth_popup', 'width=560,height=680');
      if (!popup) {
        setConnecting(false);
        setAuthError('Popup diblokir browser. Izinkan popup untuk situs ini lalu klik Login Google lagi.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        try {
          await onAuthChanged({ justLoggedIn: true });
        } catch {
          // ignore transient status check failure
        }
      }, 250);
    } catch {
      setConnecting(false);
      setAuthError('Gagal memulai login Google. Coba lagi sebentar.');
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
      setMenuOpen(false);
      await onAuthChanged({ justLoggedIn: false });
    } finally {
      setLoggingOut(false);
    }
  };

  const formattedLastSync = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  const avatarInitial = (user?.name || user?.email || 'U').slice(0, 1).toUpperCase();

  return (
    <>
      <div className="relative" ref={menuContainerRef}>
        {!user ? (
          <button
            type="button"
            onClick={() => void handleGoogleLogin()}
            disabled={connecting}
            title="Login dengan Google & sinkron ke Cloud Database"
            className="theme-pill px-2.5 sm:px-3.5 h-9 sm:h-auto sm:py-2 sm:min-h-[38px] rounded-xl text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 sm:gap-2 hover:bg-[var(--bg-pill-hover)] active:scale-[0.98] disabled:opacity-60 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            {connecting ? (
              <Loader2 className="w-3.5 h-3.5 sm:w-4 sm:h-4 animate-spin text-[var(--accent-primary)] shrink-0" />
            ) : (
              <GoogleIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {connecting ? 'Menghubungkan...' : 'Login Google'}
            </span>
            <span className="sm:hidden">{connecting ? '...' : 'Masuk'}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="theme-pill pl-1.5 pr-2 sm:pr-3 h-9 sm:h-auto sm:py-1.5 sm:min-h-[38px] rounded-xl text-xs sm:text-[13px] font-medium inline-flex items-center gap-1.5 sm:gap-2 hover:bg-[var(--bg-pill-hover)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            aria-expanded={menuOpen}
            aria-label="Menu akun Google dan sinkronisasi Cloud"
          >
            {user.picture && isSafeHttpsUrl(user.picture) ? (
              <img
                src={user.picture}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-6 h-6 rounded-lg object-cover border border-[var(--border-subtle)] shrink-0"
              />
            ) : (
              <span className="w-6 h-6 rounded-lg bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold text-xs flex items-center justify-center shrink-0">
                {avatarInitial}
              </span>
            )}
            <span className="hidden md:inline max-w-[110px] truncate text-[var(--text-primary)]">
              {user.name.split(' ')[0]}
            </span>
            {syncState === 'syncing' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-primary)] shrink-0" />
            ) : syncBackend === 'cloudflare_d1' ? (
              <Cloud className="w-3.5 h-3.5 text-[var(--bull-color)] shrink-0" />
            ) : (
              <Database className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
            )}
          </button>
        )}

        {/* Dropdown Akun Google & Kontrol Sinkronisasi D1 */}
        {user && menuOpen && (
          <div className="theme-card fixed left-3 right-3 top-[64px] mx-auto w-auto max-w-[340px] sm:mx-0 sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 rounded-2xl p-3.5 z-50 space-y-3">
            <div className="flex items-center gap-2.5 pb-2.5 border-b border-[var(--border-subtle)]">
              {user.picture && isSafeHttpsUrl(user.picture) ? (
                <img
                  src={user.picture}
                  alt={user.name}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-xl object-cover border border-[var(--border-subtle)] shrink-0"
                />
              ) : (
                <span className="w-10 h-10 rounded-xl bg-[var(--accent-primary)]/20 text-[var(--accent-primary)] font-bold text-sm flex items-center justify-center shrink-0">
                  {avatarInitial}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                  {user.name}
                </p>
                <p className="text-xs text-[var(--text-secondary)] truncate">{user.email}</p>
              </div>
            </div>

            <div className="theme-elevated rounded-xl p-2.5 space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-secondary)] flex items-center gap-1.5">
                  {d1Configured ? (
                    <Cloud className="w-3.5 h-3.5 text-[var(--bull-color)]" />
                  ) : (
                    <CloudOff className="w-3.5 h-3.5 text-[var(--accent-primary)]" />
                  )}
                  Cloud Database SQL
                </span>
                <span
                  className={`font-semibold ${
                    d1Configured ? 'text-[var(--bull-color)]' : 'text-[var(--accent-primary)]'
                  }`}
                >
                  {d1Configured ? (syncState === 'syncing' ? 'Menyinkron...' : 'Realtime Aktif') : 'Belum Diatur'}
                </span>
              </div>

              {formattedLastSync && (
                <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Sinkron terakhir</span>
                  <span className="font-mono">{formattedLastSync}</span>
                </div>
              )}

              {syncCounts && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]/60">
                  <span>Bot Modal: {syncCounts.botModalPositions} (${syncCounts.botModalEquity.toFixed(0)})</span>
                  <span>AI: {syncCounts.aiPositions} · Analis: {syncCounts.quantReports}</span>
                </div>
              )}

              {syncError && (
                <p className="text-[11px] text-[var(--bear-color)] pt-1">{syncError}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void onSyncNow()}
                disabled={syncState === 'syncing'}
                className="theme-pill px-2.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[var(--bg-pill-hover)] disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`}
                />
                Simpan Cloud
              </button>
              <button
                type="button"
                onClick={() => void onPullNow()}
                disabled={syncState === 'syncing'}
                className="theme-pill px-2.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:bg-[var(--bg-pill-hover)] disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Tarik Cloud
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => void openGuideModal()}
                className="text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 py-1 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                Panduan &amp; Database
              </button>

              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={loggingOut}
                className="text-xs font-semibold text-[var(--bear-color)] hover:opacity-80 inline-flex items-center gap-1.5 py-1 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                {loggingOut ? 'Keluar...' : 'Keluar'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Inline Toast Error if Popup Blocked / OAuth Rejected */}
      {authError && !guideOpen && (
        <div
          role="alert"
          className="fixed bottom-16 md:bottom-5 right-4 z-50 max-w-sm theme-card rounded-2xl p-3.5 border-[var(--bear-color)]/40 flex items-start gap-2.5 text-xs"
        >
          <span className="text-[var(--text-primary)] flex-1">{authError}</span>
          <button
            type="button"
            onClick={() => setAuthError(null)}
            aria-label="Tutup pesan"
            className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Modal Panduan Pengaturan Google OAuth & Cloudflare D1 Gratis */}
      {guideOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="d1-oauth-setup-title"
        >
          <div className="theme-card w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h2
                  id="d1-oauth-setup-title"
                  className="font-display font-bold text-base text-[var(--text-primary)] flex items-center gap-2"
                >
                  <ShieldCheck className="w-5 h-5 text-[var(--accent-primary)]" />
                  Pengaturan Login Google &amp; Cloud Database
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Semua kredensial disimpan aman di <strong className="text-[var(--text-primary)]">Settings &gt; Secrets</strong> server, tidak pernah di browser.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Tutup panduan"
                className="p-1.5 rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {authError && (
              <div className="rounded-xl p-3 bg-[var(--bear-bg)] text-[var(--bear-color)] text-xs font-medium">
                {authError}
              </div>
            )}

            {/* Step 1: Google OAuth */}
            <div className="theme-elevated rounded-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  1. Google OAuth 2.0 (Login Google)
                </span>
                <span
                  className={`font-semibold ${
                    oauthConfigured ? 'text-[var(--bull-color)]' : 'text-[var(--accent-primary)]'
                  }`}
                >
                  {oauthConfigured ? 'Aktif' : 'Perlu Secrets'}
                </span>
              </div>
              <p className="text-[var(--text-secondary)] leading-relaxed">
                Buat OAuth Client ID (Web Application) di Google Cloud Console, lalu masukkan Callback URL berikut:
              </p>
              <div className="flex items-center gap-2 bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-lg px-2.5 py-2">
                <code className="font-mono text-[11px] text-[var(--text-primary)] truncate flex-1">
                  {callbackUrl}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopy('callback', callbackUrl)}
                  className="text-[var(--accent-primary)] hover:opacity-80 inline-flex items-center gap-1 text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  {copiedKey === 'callback' ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" /> Salin
                    </>
                  )}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                <span className="px-2 py-0.5 rounded bg-[var(--bg-pill)]">GOOGLE_CLIENT_ID</span>
                <span className="px-2 py-0.5 rounded bg-[var(--bg-pill)]">GOOGLE_CLIENT_SECRET</span>
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <a
                  href="https://console.cloud.google.com/apis/credentials/oauthclient"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline font-medium"
                >
                  Buat Client ID &amp; Secret <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/credentials"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  Daftar Credentials <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://console.cloud.google.com/apis/credentials/consent"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  OAuth Consent Screen <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            {/* Step 2: Cloud Database SQL & Server Secrets */}
            <div className="theme-elevated rounded-xl p-3.5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-[var(--text-primary)]">
                  2. Cloud Database SQL &amp; Secrets Server
                </span>
                <span
                  className={`font-semibold ${
                    d1Configured ? 'text-[var(--bull-color)]' : 'text-[var(--accent-primary)]'
                  }`}
                >
                  {d1Configured ? 'Terhubung' : 'Perlu Secrets'}
                </span>
              </div>
              <p className="text-[var(--text-secondary)] leading-relaxed">
                Hubungkan database SQL cloud dan simpan kredensial server (Account ID, Database ID, API Token, serta <strong className="text-[var(--text-primary)]">GEMINI_API_KEY</strong>) melalui menu <strong className="text-[var(--text-primary)]">Settings &gt; Variables and Secrets</strong> pada dashboard hosting server Anda.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <a
                  href="https://dash.cloudflare.com/?to=/:account/workers-and-pages"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline font-medium"
                >
                  Atur Secrets Server <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://dash.cloudflare.com/?to=/:account/workers/d1"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  Buka Cloud Database <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://dash.cloudflare.com/profile/api-tokens"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  Buat API Token <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href="https://aistudio.google.com/apikey"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline"
                >
                  Ambil GEMINI_API_KEY <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Tabel SQL (<code className="font-mono">users</code>, <code className="font-mono">user_trading_state</code>, <code className="font-mono">trade_journal_records</code>) dibuat otomatis saat sinkronisasi pertama.
              </p>

              {schemaSql && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                      Skema Tabel Cloud Database SQL (Opsional)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy('sql', schemaSql)}
                      className="text-[var(--accent-primary)] hover:opacity-80 inline-flex items-center gap-1 text-[11px] font-semibold cursor-pointer"
                    >
                      {copiedKey === 'sql' ? (
                        <>
                          <Check className="w-3.5 h-3.5" /> Tersalin
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" /> Salin SQL
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="bg-[var(--bg-app)] border border-[var(--border-subtle)] rounded-lg p-2.5 text-[10px] font-mono text-[var(--text-secondary)] overflow-x-auto max-h-40">
                    {schemaSql}
                  </pre>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                className="theme-pill px-4 py-2 rounded-xl text-xs font-semibold hover:bg-[var(--bg-pill-hover)] cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
