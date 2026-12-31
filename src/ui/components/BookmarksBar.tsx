import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { PlaybackSpeed } from '../../engine/camera/BookmarkSequencer';
import { useGuratStore } from '../store/useGuratStore';

const PLAYBACK_SPEEDS: PlaybackSpeed[] = [0.5, 1, 2];
const SHOT_TRANSITION_PRESETS_MS = [600, 1200, 2000, 3000, 5000] as const;

function nextShotTransitionMs(currentMs: number): number {
  for (const ms of SHOT_TRANSITION_PRESETS_MS) {
    if (ms > currentMs + 50) return ms;
  }
  return SHOT_TRANSITION_PRESETS_MS[0];
}

export function BookmarksBar() {
  const engine = useGuratStore((s) => s.engine);
  const bookmarks = useGuratStore((s) => s.snapshot.bookmarks);
  const activeBookmarkIndex = useGuratStore((s) => s.snapshot.activeBookmarkIndex);
  const isPlayingBookmarks = useGuratStore((s) => s.snapshot.isPlayingBookmarks);
  const bookmarkSpeed = useGuratStore((s) => s.snapshot.bookmarkSpeed);
  const selectedStrokeIds = useGuratStore((s) => s.snapshot.selectedStrokeIds);
  const selectedGuideId = useGuratStore((s) => s.snapshot.selectedGuideId);
  const selectedCanvasId = useGuratStore((s) => s.snapshot.selectedCanvasId);
  const selectedFillIds = useGuratStore((s) => s.snapshot.selectedFillIds);
  const selectedLightId = useGuratStore((s) => s.snapshot.selectedLightId);
  const activeTool = useGuratStore((s) => s.snapshot.activeTool);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const bookmarksOpen = useGuratStore((s) => s.bookmarksOpen);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const handedness = useGuratStore((s) => s.handedness);
  const setBookmarksOpen = useGuratStore((s) => s.setBookmarksOpen);
  const isLeftHanded = handedness === 'left';

  const [dismissedWhenPopulated, setDismissedWhenPopulated] = useState(false);
  const prevCountRef = useRef(bookmarks.length);

  useEffect(() => {
    if (prevCountRef.current === 0 && bookmarks.length > 0) {
      setDismissedWhenPopulated(false);
    }
    prevCountRef.current = bookmarks.length;
  }, [bookmarks.length]);

  if (timelineOpen) {
    return null;
  }

  const isExpanded =
    bookmarksOpen || (bookmarks.length > 0 && !dismissedWhenPopulated);

  const hasSelection =
    selectedStrokeIds.length > 0 ||
    selectedGuideId !== null ||
    selectedCanvasId !== null ||
    selectedFillIds.length > 0 ||
    selectedLightId !== null ||
    activeTool === 'liquify';

  const visibilityClass = hasSelection
    ? 'hidden md:flex studio-hide-short-selection'
    : stageOpen
      ? 'hidden sm:flex'
      : 'flex';

  const sideClass = isLeftHanded ? 'right-3 sm:right-4' : 'left-3 sm:left-4';

  if (!isExpanded) {
    return (
      <section
        aria-label="Camera bookmarks"
        className={`pointer-events-none fixed bottom-4 z-20 ${sideClass} ${visibilityClass}`}
      >
        <div className="studio-pill pointer-events-auto rounded-full p-1">
          <button
            type="button"
            onClick={() => {
              setDismissedWhenPopulated(false);
              setBookmarksOpen(true);
            }}
            aria-label="Bookmarks"
            aria-expanded={false}
            title="Open Camera Bookmarks filmstrip"
            className="studio-btn gap-1.5 px-3 text-[12px] font-medium tracking-tight"
          >
            <Film className="h-4 w-4 shrink-0" strokeWidth={1.7} />
            <span>Bookmarks</span>
            {bookmarks.length > 0 ? (
              <span className="tabular-nums text-[11px] opacity-70">{bookmarks.length}</span>
            ) : null}
          </button>
        </div>
      </section>
    );
  }

  const counterText =
    bookmarks.length === 0
      ? '0/0'
      : `${Math.max(1, activeBookmarkIndex + 1)}/${bookmarks.length}`;

  const bottomClass = hasSelection ? 'bottom-[192px]' : 'bottom-4';
  const anchorClass = hasSelection
    ? isLeftHanded
      ? 'right-3 sm:right-4 md:right-[84px]'
      : 'left-3 sm:left-4 md:left-[84px]'
    : sideClass;
  const maxWidthClass = stageOpen
    ? hasSelection
      ? 'max-w-[calc(100vw-24px)] sm:max-w-[calc(100vw-376px)] md:max-w-[calc(100vw-444px)]'
      : 'max-w-[calc(100vw-24px)] sm:max-w-[calc(100vw-376px)]'
    : hasSelection
      ? 'max-w-[calc(100vw-24px)] sm:max-w-[calc(100vw-180px)] md:max-w-[calc(100vw-108px)]'
      : 'max-w-[calc(100vw-24px)] sm:max-w-[calc(100vw-180px)]';

  return (
    <section
      aria-label="Camera bookmarks"
      className={`pointer-events-none fixed z-20 ${visibilityClass} ${bottomClass} ${anchorClass} ${maxWidthClass}`}
    >
      <div className="studio-popover studio-scrollbar pointer-events-auto flex max-w-full min-w-0 flex-nowrap items-center gap-2 overflow-x-auto rounded-[22px] px-2.5 py-1.5">
        {/* Shutter + Transport controls */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => engine?.captureBookmark()}
            aria-label="Capture View"
            title="Capture current camera view"
            className="studio-btn gap-1.5 px-2.5 text-[12px] font-medium"
          >
            <Camera className="h-4 w-4 shrink-0" strokeWidth={1.75} />
            <span className="hidden md:inline">Shutter</span>
          </button>

          <span className="studio-divider-y mx-0.5" aria-hidden="true" />

          <button
            type="button"
            disabled={bookmarks.length === 0}
            onClick={() => engine?.stepBookmark('prev')}
            aria-label="Previous bookmark"
            title="Previous shot"
            className="studio-btn h-10 w-10"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
          </button>

          <button
            type="button"
            disabled={bookmarks.length === 0}
            onClick={() =>
              isPlayingBookmarks ? engine?.pauseBookmarks() : engine?.playBookmarks()
            }
            aria-label={isPlayingBookmarks ? 'Pause bookmarks' : 'Play bookmarks'}
            title={isPlayingBookmarks ? 'Pause playback' : 'Play camera sequence'}
            className={`studio-btn h-10 w-10 ${isPlayingBookmarks ? 'studio-btn-active' : ''}`}
          >
            {isPlayingBookmarks ? (
              <Pause className="h-4 w-4" strokeWidth={1.8} />
            ) : (
              <Play className="h-4 w-4" strokeWidth={1.8} />
            )}
          </button>

          <button
            type="button"
            disabled={bookmarks.length === 0}
            onClick={() => engine?.stepBookmark('next')}
            aria-label="Next bookmark"
            title="Next shot"
            className="studio-btn h-10 w-10"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.8} />
          </button>

          <span
            aria-label="Shot counter"
            className="px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]"
          >
            {counterText}
          </span>
        </div>

        <span className="studio-divider-y hidden sm:block" aria-hidden="true" />

        {/* Speed pills */}
        <div role="group" aria-label="Playback speed" className="flex shrink-0 items-center gap-0.5">
          {PLAYBACK_SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => engine?.setBookmarkSpeed(speed)}
              aria-pressed={bookmarkSpeed === speed}
              className={`studio-btn min-w-10 px-2 text-[11px] font-semibold tabular-nums ${
                bookmarkSpeed === speed
                  ? 'studio-btn-active'
                  : 'text-[var(--studio-fg-muted)]'
              }`}
            >
              {speed}x
            </button>
          ))}
        </div>

        <span className="studio-divider-y hidden sm:block" aria-hidden="true" />

        {/* Filmstrip thumbnails */}
        <div className="flex shrink-0 items-center gap-1.5 py-0.5">
          {bookmarks.length === 0 ? (
            <span className="whitespace-nowrap px-2 text-[11px] text-[var(--studio-fg-muted)]">
              Tap Shutter to save a camera view
            </span>
          ) : (
            bookmarks.map((bm, index) => {
              const isActive = index === activeBookmarkIndex;
              return (
                <div
                  key={bm.id}
                  className={`flex shrink-0 items-center gap-0.5 rounded-xl border p-0.5 transition-colors ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                      : 'border-[var(--studio-border)] bg-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => engine?.flyToBookmark(bm.id)}
                    aria-label={`Fly to ${bm.name}`}
                    aria-current={isActive ? 'true' : undefined}
                    title={`${bm.name}`}
                    className="relative h-10 w-16 min-w-10 shrink-0 overflow-hidden rounded-lg border border-black/10 bg-[var(--studio-surface-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--studio-ring)]"
                  >
                    {bm.thumbnailDataUrl ? (
                      <img
                        src={bm.thumbnailDataUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                    <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[9.5px] font-semibold leading-tight text-white tabular-nums">
                      [{index + 1}]
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      engine?.setBookmarkTransitionMs?.(bm.id, nextShotTransitionMs(bm.transitionMs))
                    }
                    aria-label={`Transition duration for ${bm.name}`}
                    title={`Shot transition duration: ${(bm.transitionMs / 1000).toFixed(1)}s (click to cycle)`}
                    className="studio-btn h-10 min-w-10 shrink-0 px-1.5 text-[10.5px] font-semibold tabular-nums text-[var(--studio-fg-muted)]"
                  >
                    {(bm.transitionMs / 1000).toFixed(1)}s
                  </button>
                  <button
                    type="button"
                    onClick={() => engine?.updateBookmarkToCurrentView(bm.id)}
                    aria-label={`Update ${bm.name} to current view`}
                    title="Update to current view"
                    className="studio-btn h-10 w-10 shrink-0"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                  <button
                    type="button"
                    onClick={() => engine?.deleteBookmark(bm.id)}
                    aria-label={`Delete ${bm.name}`}
                    title="Delete bookmark"
                    className="studio-btn studio-btn-danger h-10 w-10 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Collapse button */}
        <button
          type="button"
          onClick={() => {
            setDismissedWhenPopulated(true);
            setBookmarksOpen(false);
          }}
          aria-label="Collapse Bookmarks"
          title="Collapse Bookmarks bar"
          className="studio-btn h-10 w-10 shrink-0"
        >
          <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>
    </section>
  );
}
