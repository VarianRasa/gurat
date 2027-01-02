import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, ShieldCheck } from 'lucide-react';
import { useI18n, type TranslationKey } from '../../i18n';
import { useGuratStore } from '../store/useGuratStore';
import { GuratLogo } from './GuratLogo';

export const OAUTH_CONSENT_RETURN_STORAGE_KEY = 'gurat-oauth-consent-return-v1';

const FORBIDDEN_REDIRECT_PREFIX_RE = /^(?:javascript|data|vbscript|file|blob):/i;

const SCOPE_LABEL_KEYS: Record<string, TranslationKey> = {
  'studio:read': 'oauth.consent.scope.projectsRead',
  'studio:write': 'oauth.consent.scope.liveControl',
  'projects:write': 'oauth.consent.scope.projectsWrite',
};

interface AuthorizeMetadata {
  ok: true;
  client: {
    id: string;
    name: string;
    uri: string | null;
  };
  redirectUri: string;
  scopes: string[];
  state: string | null;
  codeChallengeMethod: string;
  resource: string | null;
}

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; data: AuthorizeMetadata }
  | { status: 'invalid'; message?: string };

function isSafeClientRedirect(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || FORBIDDEN_REDIRECT_PREFIX_RE.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    if (
      scheme === 'javascript' ||
      scheme === 'data' ||
      scheme === 'vbscript' ||
      scheme === 'file' ||
      scheme === 'blob'
    ) {
      return false;
    }
    if (scheme === 'http') {
      return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
    }
    return true;
  } catch {
    return false;
  }
}

export function OAuthConsentView() {
  const { t } = useI18n();
  const currentUser = useGuratStore((s) => s.currentUser);
  const openAuthModal = useGuratStore((s) => s.openAuthModal);

  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [submitting, setSubmitting] = useState<'approve' | 'deny' | null>(null);
  const [redirectingTo, setRedirectingTo] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const queryParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const responseType = queryParams.get('response_type') ?? '';
    const clientId = queryParams.get('client_id') ?? '';
    const redirectUri = queryParams.get('redirect_uri') ?? '';
    const codeChallenge = queryParams.get('code_challenge') ?? '';
    const codeChallengeMethod = queryParams.get('code_challenge_method') ?? '';

    if (
      responseType !== 'code' ||
      !clientId ||
      !redirectUri ||
      !codeChallenge ||
      codeChallengeMethod !== 'S256'
    ) {
      setLoadState({ status: 'invalid' });
      return () => {
        cancelled = true;
      };
    }

    const metaParams = new URLSearchParams(queryParams);
    metaParams.set('format', 'json');

    setLoadState({ status: 'loading' });
    void fetch(`/api/oauth/authorize?${metaParams.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        const payload = (await res.json().catch(() => null)) as
          | AuthorizeMetadata
          | { error_description?: string; error?: string }
          | null;
        if (cancelled) return;
        if (!res.ok || !payload || !('ok' in payload) || !payload.ok) {
          const msg =
            payload && 'error_description' in payload && typeof payload.error_description === 'string'
              ? payload.error_description
              : undefined;
          setLoadState({ status: 'invalid', message: msg });
          return;
        }
        setLoadState({ status: 'ready', data: payload });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadState({ status: 'invalid' });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [queryParams]);

  const handleSignIn = () => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(
          OAUTH_CONSENT_RETURN_STORAGE_KEY,
          `${window.location.pathname}${window.location.search}`,
        );
      } catch {
        // Ignore restricted sessionStorage environments.
      }
    }
    openAuthModal('login');
  };

  const handleDecision = async (decision: 'approve' | 'deny') => {
    if (loadState.status !== 'ready' || submitting !== null) return;
    setSubmitting(decision);
    setActionError(null);

    try {
      const res = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          decision,
          response_type: 'code',
          client_id: loadState.data.client.id,
          redirect_uri: loadState.data.redirectUri,
          scope: loadState.data.scopes.join(' '),
          state: loadState.data.state ?? undefined,
          code_challenge: queryParams.get('code_challenge') ?? '',
          code_challenge_method: 'S256',
          resource: loadState.data.resource ?? undefined,
        }),
      });

      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        redirectUrl?: string;
        error?: string;
        error_description?: string;
      } | null;

      if (!res.ok || !payload?.ok || !payload.redirectUrl) {
        const message =
          payload?.error_description ?? payload?.error ?? `HTTP ${res.status}`;
        setActionError(t('oauth.consent.errorGeneric', { message }));
        setSubmitting(null);
        return;
      }

      if (!isSafeClientRedirect(payload.redirectUrl)) {
        setActionError(t('oauth.consent.invalidBody'));
        setSubmitting(null);
        return;
      }

      try {
        window.sessionStorage.removeItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }

      setRedirectingTo(loadState.data.client.name);
      window.location.assign(payload.redirectUrl);
    } catch (err) {
      setActionError(
        t('oauth.consent.errorGeneric', {
          message: err instanceof Error ? err.message : 'Network error',
        }),
      );
      setSubmitting(null);
    }
  };

  const handleBackToStudio = () => {
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.removeItem(OAUTH_CONSENT_RETURN_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
      window.location.assign('/');
    }
  };

  return (
    <main className="studio-scrollbar flex h-full w-full flex-col overflow-y-auto bg-[var(--studio-canvas)] p-4 text-[var(--studio-fg)] sm:p-6">
      <section
        aria-label={t('oauth.consent.title')}
        className="studio-popover mx-auto my-auto flex w-full max-w-[460px] shrink-0 flex-col gap-5 rounded-[26px] p-6"
      >
        <div className="flex items-center gap-3">
          <GuratLogo size={40} alt="" />
          <div className="min-w-0">
            <h1 className="text-[17px] font-semibold leading-tight tracking-tight text-[var(--studio-fg)]">
              {t('oauth.consent.title')}
            </h1>
            <p className="mt-0.5 text-[12.5px] leading-snug text-[var(--studio-fg-muted)]">
              {t('oauth.consent.subtitle')}
            </p>
          </div>
        </div>

        <div className="studio-divider-x" aria-hidden="true" />

        {loadState.status === 'loading' ? (
          <div
            role="status"
            aria-label={t('oauth.consent.title')}
            className="flex items-center justify-center py-8 text-[var(--studio-fg-muted)]"
          >
            <Loader2 className="h-5 w-5 animate-spin" strokeWidth={1.85} aria-hidden="true" />
          </div>
        ) : loadState.status === 'invalid' ? (
          <div className="flex flex-col gap-4">
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-danger-bg)] p-3.5 text-[12.5px] leading-relaxed text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
              <div className="min-w-0">
                <p className="font-semibold">{t('oauth.consent.invalidTitle')}</p>
                <p className="mt-0.5">{loadState.message ?? t('oauth.consent.invalidBody')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleBackToStudio}
              className="studio-chip studio-chip-active min-h-11 w-full px-4 text-[13px] font-medium sm:min-h-10"
            >
              {t('oauth.consent.backToStudio')}
            </button>
          </div>
        ) : redirectingTo ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[13px] text-[var(--studio-fg)]">
            <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.85} aria-hidden="true" />
            <span>{t('oauth.consent.redirecting', { client: redirectingTo })}</span>
          </div>
        ) : (
          <>
            <dl className="flex flex-col gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-3.5 text-[12.5px]">
              <div className="flex flex-col gap-0.5">
                <dt className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  {t('oauth.consent.clientLabel')}
                </dt>
                <dd className="font-semibold text-[var(--studio-fg)]">
                  {loadState.data.client.name}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="text-[11px] font-medium uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  {t('oauth.consent.redirectLabel')}
                </dt>
                <dd className="break-all font-mono text-[11.5px] text-[var(--studio-fg-muted)]">
                  {loadState.data.redirectUri}
                </dd>
              </div>
            </dl>

            <div className="flex flex-col gap-2">
              <h2 className="text-[12.5px] font-semibold text-[var(--studio-fg)]">
                {t('oauth.consent.scopesTitle')}
              </h2>
              <ul className="flex flex-col gap-1.5">
                {loadState.data.scopes.map((scope) => {
                  const key = SCOPE_LABEL_KEYS[scope];
                  return (
                    <li
                      key={scope}
                      className="flex items-start gap-2 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-3 py-2 text-[12.5px] text-[var(--studio-fg)]"
                    >
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-success)]"
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="leading-snug">{key ? t(key) : scope}</p>
                        <code className="font-mono text-[11px] text-[var(--studio-fg-muted)]">
                          {scope}
                        </code>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex items-start gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 py-2.5 text-[11.5px] leading-snug text-[var(--studio-fg-muted)]">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--studio-fg)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>{t('oauth.consent.pkceNotice')}</span>
            </div>

            {actionError ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-danger-bg)] px-3 py-2.5 text-[12px] text-[var(--studio-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            ) : null}

            {!currentUser ? (
              <div className="flex flex-col gap-3 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] p-3.5">
                <p className="text-[12.5px] text-[var(--studio-fg-muted)]">
                  {t('oauth.consent.signInRequired')}
                </p>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={handleSignIn}
                    className="studio-chip studio-chip-active min-h-11 flex-1 px-4 text-[13px] font-medium sm:min-h-10"
                  >
                    {t('oauth.consent.signInButton')}
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToStudio}
                    className="studio-chip min-h-11 px-4 text-[13px] sm:min-h-10"
                  >
                    {t('oauth.consent.backToStudio')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => void handleDecision('deny')}
                  className="studio-chip min-h-11 flex-1 px-4 text-[13px] font-medium sm:min-h-10"
                >
                  {t('oauth.consent.deny')}
                </button>
                <button
                  type="button"
                  disabled={submitting !== null}
                  onClick={() => void handleDecision('approve')}
                  className="studio-chip studio-chip-active min-h-11 flex-1 gap-1.5 px-4 text-[13px] font-semibold sm:min-h-10"
                >
                  {submitting === 'approve' ? (
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} aria-hidden="true" />
                  ) : null}
                  <span>
                    {submitting === 'approve'
                      ? t('oauth.consent.approving')
                      : t('oauth.consent.approve')}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
