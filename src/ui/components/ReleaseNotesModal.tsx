import { useEffect, useId, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CURRENT_VERSION,
  LOCAL_RELEASE_MANIFEST,
  type ReleaseEntry,
  type ReleaseHighlightCategory,
  type ReleaseManifest,
} from '../../data/releases';
import type { ReleaseCheckResult } from '../../services/releaseUpdates';
import type { ReleaseModalMode } from '../store/useGuratStore';
import { GuratLogo } from './GuratLogo';

export interface ReleaseNotesModalProps {
  open: boolean;
  mode: ReleaseModalMode;
  currentVersion?: string;
  availableManifest: ReleaseManifest | null;
  onClose: () => void;
  onUpdateNow: (targetVersion: string) => Promise<void> | void;
  onCheckForUpdates?: () => Promise<ReleaseCheckResult>;
}

function getCategoryStyle(category: ReleaseHighlightCategory): {
  label: string;
  className: string;
} {
  switch (category) {
    case 'new':
      return {
        label: 'New',
        className:
          'border border-[var(--studio-accent)]/30 bg-[var(--studio-accent)]/12 text-[var(--studio-accent)]',
      };
    case 'fix':
      return {
        label: 'Fix',
        className:
          'border border-[var(--studio-warning-border)] bg-[var(--studio-warning-bg)] text-[var(--studio-warning)]',
      };
    default:
      return {
        label: 'Improved',
        className:
          'border border-[var(--studio-success-border)] bg-[var(--studio-success-bg)] text-[var(--studio-success)]',
      };
  }
}

function formatReleaseDate(iso: string): string {
  if (!iso) return '';
  const parsed = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(parsed);
  } catch {
    return iso;
  }
}

function ReleaseHighlightsList({ entry }: { entry: ReleaseEntry }) {
  if (entry.highlights.length === 0) return null;
  return (
    <ul className="flex flex-col gap-3" aria-label={`Changes in version ${entry.version}`}>
      {entry.highlights.map((item, index) => {
        const badge = getCategoryStyle(item.category);
        return (
          <li
            key={`${entry.version}-${index}-${item.title}`}
            className="flex items-start gap-3"
          >
            <span
              className={`mt-0.5 inline-flex shrink-0 items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight ${badge.className}`}
            >
              {badge.label}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold leading-snug text-[var(--studio-fg)]">
                {item.title}
              </div>
              <p className="mt-0.5 text-[12.5px] leading-relaxed text-[var(--studio-fg-muted)]">
                {item.description}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ReleaseNotesModal({
  open,
  mode,
  currentVersion = CURRENT_VERSION,
  availableManifest,
  onClose,
  onUpdateNow,
  onCheckForUpdates,
}: ReleaseNotesModalProps) {
  const titleId = useId();
  const [showHistory, setShowHistory] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setCheckFeedback(null);
    setUpdating(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !updating) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, updating, onClose]);

  if (!open) return null;

  const isLiveUpdate = mode === 'live-update' && availableManifest !== null;
  const activeManifest = isLiveUpdate ? availableManifest : LOCAL_RELEASE_MANIFEST;
  const primaryRelease: ReleaseEntry =
    activeManifest.releases[0] ?? LOCAL_RELEASE_MANIFEST.releases[0];
  const previousReleases = activeManifest.releases.slice(1);
  const targetVersion = activeManifest.latestVersion || primaryRelease.version;
  const formattedDate = formatReleaseDate(primaryRelease.releasedAt);
  const sameVersionHotfix =
    isLiveUpdate && targetVersion === currentVersion;

  const handleUpdateClick = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      await onUpdateNow(targetVersion);
    } finally {
      setUpdating(false);
    }
  };

  const handleCheckClick = async () => {
    if (!onCheckForUpdates || checking) return;
    setChecking(true);
    setCheckFeedback(null);
    try {
      const result = await onCheckForUpdates();
      if (result.status === 'update-available') {
        setCheckFeedback(null);
      } else if (result.status === 'up-to-date') {
        setCheckFeedback(`You are on the latest version (v${currentVersion}).`);
      } else {
        setCheckFeedback('Unable to check right now. Try again shortly.');
      }
    } catch {
      setCheckFeedback('Unable to check right now. Try again shortly.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="studio-backdrop fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !updating) {
          onClose();
        }
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid="release-notes-modal"
        data-mode={isLiveUpdate ? 'live-update' : 'whats-new'}
        className="studio-popover flex max-h-[86dvh] w-full max-w-[540px] flex-col overflow-hidden rounded-[26px]"
      >
        {/* Header */}
        <header className="flex items-start justify-between gap-3 border-b border-[var(--studio-divider)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <GuratLogo size={36} alt="" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id={titleId}
                  className="text-[16px] font-semibold tracking-tight text-[var(--studio-fg)]"
                >
                  {isLiveUpdate ? 'New Update Available' : "What's New in Gurat"}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                    isLiveUpdate
                      ? 'bg-[var(--studio-accent)] text-white'
                      : 'border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)]'
                  }`}
                >
                  {isLiveUpdate && !sameVersionHotfix
                    ? `v${currentVersion} -> v${targetVersion}`
                    : sameVersionHotfix
                      ? `v${targetVersion} (New Build)`
                      : `v${primaryRelease.version}`}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--studio-fg-muted)]">
                {isLiveUpdate
                  ? 'A fresh Gurat update is live. Review what changed below.'
                  : formattedDate
                    ? `Released ${formattedDate}`
                    : 'Latest features and improvements'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={updating}
            aria-label="Close release notes"
            className="studio-btn shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>

        {/* Scrollable Content */}
        <div className="studio-scrollbar flex-1 overflow-y-auto px-5 py-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--studio-accent)]">
              <Sparkles className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              <span>{isLiveUpdate ? 'Ready to Install' : 'Latest Release'}</span>
            </div>

            <h3 className="mt-1.5 text-[15.5px] font-semibold leading-snug tracking-tight text-[var(--studio-fg)]">
              {primaryRelease.title}
            </h3>

            {primaryRelease.summary ? (
              <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--studio-fg-muted)]">
                {primaryRelease.summary}
              </p>
            ) : null}

            <div className="mt-4">
              <ReleaseHighlightsList entry={primaryRelease} />
            </div>
          </div>

          {isLiveUpdate ? (
            <div className="mt-5 flex items-center gap-2.5 rounded-2xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] px-3.5 py-2.5 text-[12px] text-[var(--studio-fg-muted)]">
              <ShieldCheck
                className="h-4 w-4 shrink-0 text-[var(--studio-success)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
              <span>
                Your active sketch is saved locally automatically before the page reloads.
              </span>
            </div>
          ) : null}

          {previousReleases.length > 0 ? (
            <div className="mt-5 border-t border-[var(--studio-divider)] pt-3.5">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                aria-expanded={showHistory}
                className="studio-chip min-h-10 w-full justify-between px-3 text-[12.5px] font-semibold text-[var(--studio-fg)]"
              >
                <span>Previous Releases ({previousReleases.length})</span>
                {showHistory ? (
                  <ChevronUp className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                )}
              </button>

              {showHistory ? (
                <div className="mt-3 flex flex-col gap-4">
                  {previousReleases.map((entry) => (
                    <article
                      key={entry.version}
                      className="border-t border-[var(--studio-divider)] pt-3 first:border-t-0 first:pt-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[13.5px] font-semibold text-[var(--studio-fg)]">
                          {entry.title}
                        </span>
                        <span className="font-mono text-[11px] font-medium tabular-nums text-[var(--studio-fg-muted)]">
                          v{entry.version}
                          {entry.releasedAt ? ` · ${formatReleaseDate(entry.releasedAt)}` : ''}
                        </span>
                      </div>
                      {entry.summary ? (
                        <p className="mt-1 text-[12px] leading-relaxed text-[var(--studio-fg-muted)]">
                          {entry.summary}
                        </p>
                      ) : null}
                      <div className="mt-2.5">
                        <ReleaseHighlightsList entry={entry} />
                      </div>
                    </article>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--studio-divider)] px-5 py-3.5">
          {isLiveUpdate ? (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={updating}
                className="studio-chip min-h-10 px-4 text-[13px] font-semibold"
              >
                Later
              </button>
              <button
                type="button"
                onClick={() => {
                  void handleUpdateClick();
                }}
                disabled={updating}
                className="studio-chip studio-chip-active min-h-10 gap-2 px-4 text-[13px] font-semibold"
              >
                <RefreshCw
                  className={`h-4 w-4 ${updating ? 'animate-spin' : ''}`}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span>{updating ? 'Saving & Updating...' : 'Save & Update Now'}</span>
              </button>
            </>
          ) : (
            <>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {onCheckForUpdates ? (
                  <button
                    type="button"
                    onClick={() => {
                      void handleCheckClick();
                    }}
                    disabled={checking}
                    className="studio-chip min-h-10 gap-1.5 px-3.5 text-[12.5px] font-medium"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`}
                      strokeWidth={1.8}
                      aria-hidden="true"
                    />
                    <span>{checking ? 'Checking...' : 'Check for Updates'}</span>
                  </button>
                ) : null}
                {checkFeedback ? (
                  <span
                    role="status"
                    aria-live="polite"
                    className="inline-flex items-center gap-1 text-[12px] text-[var(--studio-fg-muted)]"
                  >
                    <Check
                      className="h-3.5 w-3.5 text-[var(--studio-success)]"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    <span>{checkFeedback}</span>
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="studio-chip studio-chip-active min-h-10 px-5 text-[13px] font-semibold"
              >
                Got It
              </button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}
