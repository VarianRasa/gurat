import { useEffect, useId, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Loader2,
  LogIn,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CommunityApiError,
  loginAccount,
  OFFLINE_PREVIEW_MESSAGE,
  registerAccount,
} from '../../services/communityApi';
import { useGuratStore } from '../store/useGuratStore';
import { GuratLogo } from './GuratLogo';

function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.49-1.72 4.37-5.27 4.37-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.8 0 3.01.77 3.7 1.43l2.52-2.43C16.77 4.24 14.68 3.3 12.17 3.3 7.21 3.3 3.2 7.31 3.2 12.27s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.37z"
      />
    </svg>
  );
}

function GithubMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="currentColor"
        d="M12 2C6.48 2 2 6.58 2 12.22c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.56 2.35 1.11 2.92.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.35 9.35 0 0 1 5 0c1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.79-4.57 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.82 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.22C22 6.58 17.52 2 12 2z"
      />
    </svg>
  );
}

const USERNAME_CLIENT_RE = /^[a-z0-9_-]{3,24}$/;
const EMAIL_CLIENT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function AuthModal() {
  const open = useGuratStore((s) => s.authModalOpen);
  const initialMode = useGuratStore((s) => s.authModalMode);
  const authProviders = useGuratStore((s) => s.authProviders);
  const closeAuthModal = useGuratStore((s) => s.closeAuthModal);
  const setCurrentUser = useGuratStore((s) => s.setCurrentUser);
  const showToast = useGuratStore((s) => s.showToast);

  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const idPrefix = useId();

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
      setSubmitting(false);
    } else {
      setPassword('');
      setError(null);
    }
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeAuthModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeAuthModal]);

  if (!open) return null;

  const googleEnabled = authProviders?.google === true;
  const githubEnabled = authProviders?.github === true;
  const backendUnavailable = authProviders !== null && authProviders.backendReady === false;

  const oauthNote = (() => {
    if (googleEnabled && githubEnabled) return null;
    if (!googleEnabled && !githubEnabled) {
      return 'Google / GitHub OAuth keys not configured yet.';
    }
    return !googleEnabled
      ? 'Google OAuth keys not configured yet.'
      : 'GitHub OAuth keys not configured yet.';
  })();

  const handleSwitchMode = (next: 'login' | 'register') => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'login') {
      const trimmedId = identifier.trim();
      if (!trimmedId) {
        setError('Enter your email address or username.');
        return;
      }
      if (!password) {
        setError('Enter your password.');
        return;
      }

      setSubmitting(true);
      try {
        const res = await loginAccount({ identifier: trimmedId, password });
        setCurrentUser(res.user);
        showToast(`Signed in as @${res.user.username}`);
        closeAuthModal();
      } catch (err) {
        setError(
          err instanceof CommunityApiError
            ? err.message
            : err instanceof Error
              ? err.message
              : 'Could not sign in. Please try again.',
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const trimmedEmail = email.trim().toLowerCase();
    const trimmedUsername = username.trim().toLowerCase();
    if (!EMAIL_CLIENT_RE.test(trimmedEmail)) {
      setError('Enter a valid email address.');
      return;
    }
    if (!USERNAME_CLIENT_RE.test(trimmedUsername)) {
      setError('Username must be 3 to 24 characters using lowercase letters, numbers, hyphens, or underscores.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await registerAccount({
        email: trimmedEmail,
        username: trimmedUsername,
        displayName: displayName.trim() || undefined,
        password,
      });
      setCurrentUser(res.user);
      showToast(`Welcome to Gurat Community, @${res.user.username}`);
      closeAuthModal();
    } catch (err) {
      setError(
        err instanceof CommunityApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Could not create account. Please try again.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOAuthStart = (provider: 'google' | 'github') => {
    const enabled = provider === 'google' ? googleEnabled : githubEnabled;
    if (!enabled) return;
    window.location.assign(`/api/auth/${provider}/start`);
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-[55] flex items-center justify-center p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          closeAuthModal();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Account sign in"
        className="studio-popover studio-scrollbar flex max-h-[min(92vh,740px)] w-[min(440px,100%)] flex-col overflow-y-auto rounded-[26px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <GuratLogo size={36} alt="" />
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]">
                {mode === 'login' ? 'Sign In to Gurat' : 'Create Your Account'}
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--studio-fg-muted)]">
                Optional for community publishing, follows, and Creator Passes.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAuthModal}
            aria-label="Close sign in dialog"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.85} />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-5">
          {backendUnavailable ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{OFFLINE_PREVIEW_MESSAGE}</span>
            </div>
          ) : null}

          {/* Mode Tabs */}
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => handleSwitchMode('login')}
              className={`studio-chip gap-1.5 rounded-xl font-medium ${
                mode === 'login' ? 'studio-chip-active' : 'bg-transparent'
              }`}
            >
              <LogIn className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => handleSwitchMode('register')}
              className={`studio-chip gap-1.5 rounded-xl font-medium ${
                mode === 'register' ? 'studio-chip-active' : 'bg-transparent'
              }`}
            >
              <UserPlus className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
              <span>Create Account</span>
            </button>
          </div>

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-[var(--studio-danger)]/35 bg-[var(--studio-danger-bg)] px-3.5 py-2.5 text-[12px] leading-snug text-[var(--studio-danger)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
              <span>{error}</span>
            </div>
          ) : null}

          <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
            {mode === 'login' ? (
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${idPrefix}-identifier`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Email or Username
                </label>
                <input
                  id={`${idPrefix}-identifier`}
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="artist@example.com or studio_handle"
                  className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                />
              </div>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor={`${idPrefix}-email`}
                    className="text-[12px] font-medium text-[var(--studio-fg)]"
                  >
                    Email
                  </label>
                  <input
                    id={`${idPrefix}-email`}
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="artist@example.com"
                    className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-username`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Username
                    </label>
                    <input
                      id={`${idPrefix}-username`}
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase())}
                      placeholder="gurat_artist"
                      className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor={`${idPrefix}-display-name`}
                      className="text-[12px] font-medium text-[var(--studio-fg)]"
                    >
                      Display Name
                    </label>
                    <input
                      id={`${idPrefix}-display-name`}
                      type="text"
                      autoComplete="name"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Optional"
                      className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
                    />
                  </div>
                </div>
              </>
            )}

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`${idPrefix}-password`}
                  className="text-[12px] font-medium text-[var(--studio-fg)]"
                >
                  Password
                </label>
                {mode === 'register' ? (
                  <span className="text-[11px] text-[var(--studio-fg-muted)]">
                    8+ characters
                  </span>
                ) : null}
              </div>
              <input
                id={`${idPrefix}-password`}
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter password'}
                className="min-h-10 w-full rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3 text-[13px] text-[var(--studio-fg)] placeholder:text-[var(--studio-fg-muted)] focus:border-[var(--studio-accent)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="studio-chip studio-chip-active mt-1 min-h-10 w-full gap-2 font-semibold"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
              ) : mode === 'login' ? (
                <LogIn className="h-4 w-4" strokeWidth={1.85} />
              ) : (
                <UserPlus className="h-4 w-4" strokeWidth={1.85} />
              )}
              <span>
                {submitting
                  ? mode === 'login'
                    ? 'Signing in...'
                    : 'Creating account...'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
              </span>
            </button>
          </form>

          <div className="flex items-center gap-3">
            <div className="studio-divider-x flex-1" aria-hidden="true" />
            <span className="text-[11px] text-[var(--studio-fg-muted)]">or continue with</span>
            <div className="studio-divider-x flex-1" aria-hidden="true" />
          </div>

          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={!googleEnabled}
                onClick={() => handleOAuthStart('google')}
                className="studio-chip min-h-10 w-full gap-2 border border-[var(--studio-border)] px-3"
              >
                <GoogleMark />
                <span>Continue with Google</span>
              </button>
              <button
                type="button"
                disabled={!githubEnabled}
                onClick={() => handleOAuthStart('github')}
                className="studio-chip min-h-10 w-full gap-2 border border-[var(--studio-border)] px-3"
              >
                <GithubMark />
                <span>Continue with GitHub</span>
              </button>
            </div>

            {oauthNote ? (
              <p className="text-center text-[11px] leading-snug text-[var(--studio-fg-muted)]">
                {oauthNote}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
