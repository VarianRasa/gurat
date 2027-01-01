import { Eye, Focus, LogIn, X } from 'lucide-react';

export interface CollabOverlayBadge {
  peerId: string;
  displayName: string;
  color: string;
  role: 'editor' | 'viewer';
  x: number;
  y: number;
  visible: boolean;
  isDrawing: boolean;
}

export interface CollabCursorsOverlayProps {
  badges: CollabOverlayBadge[];
  isViewerMode: boolean;
  requiresLoginToEdit: boolean;
  followingPeerName: string | null;
  onSignInToEdit(): void;
  onStopFollowing(): void;
}

export function CollabCursorsOverlay({
  badges,
  isViewerMode,
  requiresLoginToEdit,
  followingPeerName,
  onSignInToEdit,
  onStopFollowing,
}: CollabCursorsOverlayProps) {
  const visibleBadges = badges.filter((badge) => badge.visible);
  const showStatusRow = isViewerMode || Boolean(followingPeerName);

  if (visibleBadges.length === 0 && !showStatusRow) {
    return null;
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-10 overflow-hidden">
      {/* 3D-projected peer cursor badges */}
      {visibleBadges.map((badge) => (
        <div
          key={badge.peerId}
          data-testid={`collab-cursor-${badge.peerId}`}
          data-drawing={badge.isDrawing ? 'true' : 'false'}
          style={{
            transform: `translate3d(${badge.x}px, ${badge.y}px, 0)`,
          }}
          className="pointer-events-none absolute left-0 top-0 will-change-transform"
        >
          <div className="studio-pill ml-2.5 -mt-2.5 inline-flex max-w-[180px] items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium leading-none">
            <span className="relative flex h-2.5 w-2.5 shrink-0 items-center justify-center">
              {badge.isDrawing ? (
                <span
                  aria-hidden="true"
                  data-testid={`collab-cursor-pulse-${badge.peerId}`}
                  className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-75"
                  style={{ backgroundColor: badge.color }}
                />
              ) : null}
              <span
                aria-hidden="true"
                className="relative inline-flex h-2 w-2 rounded-full"
                style={{ backgroundColor: badge.color }}
              />
            </span>
            <span className="truncate text-[var(--studio-fg)]">{badge.displayName}</span>
          </div>
        </div>
      ))}

      {/* Non-intrusive top-center status banners beneath TopBar */}
      {showStatusRow ? (
        <div
          className="pointer-events-none absolute inset-x-0 flex flex-wrap items-center justify-center gap-2 px-3"
          style={{ top: 'calc(var(--gurat-topbar-h, 64px) + 10px)' }}
        >
          {isViewerMode ? (
            <div
              role="status"
              aria-live="polite"
              className={`studio-pill pointer-events-auto flex items-center gap-2.5 rounded-full ${
                requiresLoginToEdit ? 'py-1 pl-3.5 pr-1.5' : 'px-3.5 py-2'
              }`}
            >
              <Eye
                className="h-4 w-4 shrink-0 text-[var(--studio-fg-muted)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-medium text-[var(--studio-fg)]">
                Viewer Mode (Read-only)
              </span>
              {requiresLoginToEdit ? (
                <button
                  type="button"
                  onClick={onSignInToEdit}
                  className="studio-chip studio-chip-active min-h-10 gap-1.5 rounded-full px-3.5 text-[12px] font-semibold"
                >
                  <LogIn className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                  <span>Sign in to draw</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {followingPeerName ? (
            <div
              role="status"
              aria-live="polite"
              className="studio-pill pointer-events-auto flex items-center gap-2.5 rounded-full py-1 pl-3.5 pr-1.5"
            >
              <Focus
                className="h-4 w-4 shrink-0 text-[var(--studio-accent)]"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span className="max-w-[200px] truncate text-[12.5px] font-medium text-[var(--studio-fg)]">
                Following {followingPeerName}
              </span>
              <button
                type="button"
                onClick={onStopFollowing}
                className="studio-chip min-h-10 gap-1.5 rounded-full px-3.5 text-[12px] font-semibold"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span>Stop Following</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
