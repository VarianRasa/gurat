import { useEffect, useId, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Eraser,
  Film,
  Layers,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  MAX_ONION_SKIN_FRAMES,
  MAX_ONION_SKIN_OPACITY,
  MIN_ONION_SKIN_FRAMES,
  MIN_ONION_SKIN_OPACITY,
} from '../../engine/animation/TimelineManager';
import type { AnimationFps } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';

const FPS_OPTIONS: readonly AnimationFps[] = [6, 12, 24];

export function TimelineBar() {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const handedness = useGuratStore((s) => s.handedness);
  const setTimelineOpen = useGuratStore((s) => s.setTimelineOpen);

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const [onionPopoverOpen, setOnionPopoverOpen] = useState(false);
  const onionWrapRef = useRef<HTMLDivElement | null>(null);
  const activeFrameBtnRef = useRef<HTMLButtonElement | null>(null);

  const { animation, isPlayingAnimation, populatedFrames } = snapshot;

  useEffect(() => {
    if (!timelineOpen) {
      setOnionPopoverOpen(false);
    }
  }, [timelineOpen]);

  useEffect(() => {
    if (!onionPopoverOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const container = onionWrapRef.current;
      if (container && !container.contains(e.target as Node)) {
        setOnionPopoverOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [onionPopoverOpen]);

  useEffect(() => {
    if (!timelineOpen) return;
    const btn = activeFrameBtnRef.current;
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [timelineOpen, animation.currentFrame]);

  if (!timelineOpen) return null;

  const hideOnMobileDrawer = stageOpen || canvasesRailOpen ? 'max-md:hidden' : '';
  const sideClass = isLeftHanded
    ? 'left-3 right-3 sm:left-[168px] sm:right-4'
    : 'left-3 right-3 sm:left-4 sm:right-[168px]';
  const selectedCount = snapshot.selectedStrokeIds.length + snapshot.selectedFillIds.length;
  const populatedSet = new Set(populatedFrames);
  const currentFrameNumber = animation.currentFrame + 1;
  const canAddFrame = animation.frameCount < 240 && animation.currentFrame < 239;
  const hasItemsOnCurrentFrame = populatedSet.has(animation.currentFrame);

  return (
    <section
      aria-label="Animation Timeline"
      className={`pointer-events-none fixed bottom-4 z-20 flex justify-center ${sideClass} ${hideOnMobileDrawer}`}
    >
      <div className="studio-popover studio-drawer-panel pointer-events-auto relative flex w-full max-w-[1160px] flex-wrap items-center gap-1.5 rounded-[22px] px-2.5 py-1.5 lg:flex-nowrap">
        {/* Mode toggle + Playback transport + Counter */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => engine?.setAnimationEnabled(!animation.enabled)}
            aria-label={animation.enabled ? 'Switch to Static Mode' : 'Switch to Frame Mode'}
            aria-pressed={animation.enabled}
            title={
              animation.enabled
                ? 'Frame Mode: new strokes stay on the active frame. Click for Static Mode.'
                : 'Static Mode: new strokes appear on all frames. Click for Frame Mode.'
            }
            className={`studio-chip gap-1.5 whitespace-nowrap px-2.5 text-[11px] font-semibold ${
              animation.enabled ? 'studio-chip-active' : ''
            }`}
          >
            {animation.enabled ? (
              <Film className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            ) : (
              <Layers className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            )}
            <span>{animation.enabled ? 'Frame Mode' : 'Static Mode'}</span>
          </button>

          <span className="studio-divider-y mx-0.5 hidden sm:block" aria-hidden="true" />

          <button
            type="button"
            onClick={() => engine?.stepAnimationFrame('prev')}
            disabled={animation.frameCount <= 1}
            aria-label="Previous frame"
            title="Previous frame (,)"
            className="studio-btn h-10 w-10 shrink-0"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.8} />
          </button>

          <button
            type="button"
            onClick={() =>
              isPlayingAnimation ? engine?.pauseAnimation() : engine?.playAnimation()
            }
            disabled={animation.frameCount <= 1}
            aria-label={isPlayingAnimation ? 'Pause animation' : 'Play animation'}
            title={isPlayingAnimation ? 'Pause animation' : 'Play animation'}
            className={`studio-btn h-10 w-10 shrink-0 ${
              isPlayingAnimation ? 'studio-btn-active' : ''
            }`}
          >
            {isPlayingAnimation ? (
              <Pause className="h-4 w-4" strokeWidth={1.8} />
            ) : (
              <Play className="h-4 w-4" strokeWidth={1.8} />
            )}
          </button>

          <button
            type="button"
            onClick={() => engine?.stepAnimationFrame('next')}
            disabled={animation.frameCount <= 1}
            aria-label="Next frame"
            title="Next frame (.)"
            className="studio-btn h-10 w-10 shrink-0"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.8} />
          </button>

          <span
            aria-label="Frame counter"
            className="whitespace-nowrap px-1.5 text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]"
          >
            F {currentFrameNumber} / {animation.frameCount}
          </span>
        </div>

        {/* Scrollable Frame Strip */}
        <div
          role="list"
          aria-label="Animation frames"
          className="studio-scrollbar order-3 flex min-w-0 basis-full flex-nowrap items-center gap-1 overflow-x-auto py-0.5 lg:order-2 lg:flex-1 lg:basis-auto"
        >
          {Array.from({ length: animation.frameCount }, (_, idx) => {
            const isActive = idx === animation.currentFrame;
            const isPopulated = populatedSet.has(idx);
            return (
              <div key={idx} role="listitem" className="shrink-0">
                <button
                  ref={isActive ? activeFrameBtnRef : null}
                  type="button"
                  onClick={() => engine?.setCurrentFrame(idx)}
                  aria-label={`Frame ${idx + 1}${isPopulated ? ' (has artwork)' : ''}`}
                  aria-current={isActive ? 'step' : undefined}
                  title={`Go to Frame ${idx + 1}${isPopulated ? ' (populated)' : ''}`}
                  className={`relative flex h-10 w-9 cursor-pointer flex-col items-center justify-center rounded-xl border text-[11px] font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                      : 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                  }`}
                >
                  <span className="leading-none">{idx + 1}</span>
                  {isPopulated ? (
                    <span
                      aria-hidden="true"
                      className={`mt-1 h-1.5 w-1.5 rounded-full ${
                        isActive ? 'bg-[var(--studio-active-fg)]' : 'bg-[var(--studio-accent)]'
                      }`}
                    />
                  ) : (
                    <span aria-hidden="true" className="mt-1 h-1.5 w-1.5" />
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Right cluster: Frame actions, selection reassignment, FPS, Onion Skin, Close */}
        <div className="order-2 ml-auto flex shrink-0 flex-wrap items-center gap-1 lg:order-3 lg:ml-0 lg:flex-nowrap">
          <button
            type="button"
            disabled={!canAddFrame}
            onClick={() => engine?.addAnimationFrame()}
            aria-label="Add frame"
            title="Insert a blank frame after current frame"
            className="studio-chip gap-1 whitespace-nowrap px-2 text-[11px]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
            <span className="hidden xl:inline">Frame</span>
          </button>

          <button
            type="button"
            disabled={!canAddFrame}
            onClick={() => engine?.duplicateCurrentFrame()}
            aria-label="Duplicate frame"
            title="Duplicate current frame"
            className="studio-btn h-10 w-10 shrink-0"
          >
            <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            disabled={!hasItemsOnCurrentFrame}
            onClick={() => engine?.clearCurrentFrame()}
            aria-label="Clear frame"
            title={
              hasItemsOnCurrentFrame
                ? 'Clear strokes and fills on current frame'
                : 'Current frame is empty'
            }
            className="studio-btn studio-btn-danger h-10 w-10 shrink-0"
          >
            <Eraser className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>

          {selectedCount > 0 ? (
            <>
              <span className="studio-divider-y mx-0.5 hidden sm:block" aria-hidden="true" />
              <button
                type="button"
                onClick={() => engine?.assignSelectedToCurrentFrame()}
                aria-label="Assign selected to current frame"
                title={`Move selected items to Frame ${currentFrameNumber}`}
                className="studio-chip whitespace-nowrap px-2 text-[11px]"
              >
                To Frame
              </button>
              <button
                type="button"
                onClick={() => engine?.makeSelectedStatic()}
                aria-label="Make selected static"
                title="Show selected items on every frame"
                className="studio-chip whitespace-nowrap px-2 text-[11px]"
              >
                Static
              </button>
            </>
          ) : null}

          <span className="studio-divider-y mx-0.5 hidden sm:block" aria-hidden="true" />

          {/* FPS Selector */}
          <div
            role="group"
            aria-label="Animation FPS"
            className="flex items-center gap-0.5 rounded-xl bg-[var(--studio-surface-subtle)] p-0.5"
          >
            {FPS_OPTIONS.map((fps) => {
              const active = animation.fps === fps;
              return (
                <button
                  key={fps}
                  type="button"
                  onClick={() => engine?.setAnimationFps(fps)}
                  aria-label={`${fps} FPS`}
                  aria-pressed={active}
                  title={`Set playback speed to ${fps} FPS`}
                  className={`min-h-10 min-w-8 cursor-pointer rounded-lg px-1.5 text-[10.5px] font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                    active
                      ? 'bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                      : 'text-[var(--studio-fg-muted)] hover:text-[var(--studio-fg)]'
                  }`}
                >
                  {fps}
                </button>
              );
            })}
          </div>

          {/* Onion Skin toggle + unclipped floating settings popover */}
          <div ref={onionWrapRef} className="relative flex items-center gap-0.5">
            <button
              type="button"
              onClick={() =>
                engine?.setOnionSkin({ onionSkinEnabled: !animation.onionSkinEnabled })
              }
              aria-label="Onion skin"
              aria-pressed={animation.onionSkinEnabled}
              title="Toggle Onion Skin ghosting (prev: green, next: blue)"
              className={`studio-chip whitespace-nowrap px-2 text-[11px] ${
                animation.onionSkinEnabled ? 'studio-chip-active' : ''
              }`}
            >
              Onion
            </button>
            <button
              type="button"
              onClick={() => setOnionPopoverOpen((prev) => !prev)}
              aria-label="Onion skin settings"
              aria-expanded={onionPopoverOpen}
              aria-haspopup="dialog"
              title="Configure Onion Skin range and opacity"
              className={`studio-btn h-10 w-10 shrink-0 ${
                onionPopoverOpen ? 'studio-btn-active' : ''
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            {onionPopoverOpen ? (
              <div
                role="dialog"
                aria-label="Onion skin settings"
                className={`studio-popover absolute bottom-full z-50 mb-2.5 flex w-[236px] flex-col gap-3 rounded-2xl p-3.5 ${
                  isLeftHanded ? 'left-0 sm:left-auto sm:right-0' : 'right-0'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold tracking-tight">Onion Skin</span>
                  <button
                    type="button"
                    role="switch"
                    aria-label="Enable onion skin"
                    aria-checked={animation.onionSkinEnabled}
                    onClick={() =>
                      engine?.setOnionSkin({ onionSkinEnabled: !animation.onionSkinEnabled })
                    }
                    className={`relative inline-flex h-10 w-12 shrink-0 cursor-pointer items-center rounded-full px-1 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                      animation.onionSkinEnabled
                        ? 'bg-[var(--studio-active-bg)]'
                        : 'bg-[var(--studio-track)]'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-5 w-5 rounded-full shadow-sm transition-transform ${
                        animation.onionSkinEnabled
                          ? 'translate-x-5 bg-[var(--studio-active-fg)]'
                          : 'translate-x-0 border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)]'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label
                      htmlFor={`${idPrefix}-onion-before`}
                      className="font-semibold text-[var(--studio-axis-y)]"
                    >
                      Before (Green)
                    </label>
                    <span className="font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                      {animation.onionSkinBefore}
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-onion-before`}
                    type="range"
                    aria-label="Onion skin before frames"
                    min={MIN_ONION_SKIN_FRAMES}
                    max={MAX_ONION_SKIN_FRAMES}
                    step={1}
                    value={animation.onionSkinBefore}
                    onChange={(e) =>
                      engine?.setOnionSkin({ onionSkinBefore: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label
                      htmlFor={`${idPrefix}-onion-after`}
                      className="font-semibold text-[var(--studio-axis-z)]"
                    >
                      After (Blue)
                    </label>
                    <span className="font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                      {animation.onionSkinAfter}
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-onion-after`}
                    type="range"
                    aria-label="Onion skin after frames"
                    min={MIN_ONION_SKIN_FRAMES}
                    max={MAX_ONION_SKIN_FRAMES}
                    step={1}
                    value={animation.onionSkinAfter}
                    onChange={(e) =>
                      engine?.setOnionSkin({ onionSkinAfter: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor={`${idPrefix}-onion-opacity`} className="font-medium">
                      Opacity
                    </label>
                    <span className="font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                      {Math.round(animation.onionSkinOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    id={`${idPrefix}-onion-opacity`}
                    type="range"
                    aria-label="Onion skin opacity"
                    min={MIN_ONION_SKIN_OPACITY}
                    max={MAX_ONION_SKIN_OPACITY}
                    step={0.05}
                    value={animation.onionSkinOpacity}
                    onChange={(e) =>
                      engine?.setOnionSkin({ onionSkinOpacity: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setTimelineOpen(false)}
            aria-label="Close Timeline"
            title="Close Animation Timeline"
            className="studio-btn h-10 w-10 shrink-0"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </section>
  );
}
