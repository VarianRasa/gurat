import { useEffect, useId, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Copy,
  Diamond,
  Download,
  Eraser,
  Film,
  Hand,
  Layers,
  ListVideo,
  Music,
  Pause,
  Play,
  Plus,
  Repeat,
  SlidersHorizontal,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  MAX_FRAME_HOLD,
  MAX_ONION_SKIN_FRAMES,
  MAX_ONION_SKIN_OPACITY,
  MIN_FRAME_HOLD,
  MIN_ONION_SKIN_FRAMES,
  MIN_ONION_SKIN_OPACITY,
  computeAnimationDurationSec,
  getFrameHold,
  resolvePlaybackRange,
} from '../../engine/animation/TimelineManager';
import {
  evaluateMotionTrackAtFrame,
} from '../../engine/animation/MotionTrackEvaluator';
import type { AnimationFps, MotionEasing } from '../../engine/core/types';
import { useGuratStore } from '../store/useGuratStore';

const FPS_OPTIONS: readonly AnimationFps[] = [6, 12, 24];
const EASING_OPTIONS: Array<{ id: MotionEasing; label: string }> = [
  { id: 'ease-in-out', label: 'Ease' },
  { id: 'linear', label: 'Linear' },
  { id: 'ease-in', label: 'In' },
  { id: 'ease-out', label: 'Out' },
  { id: 'step', label: 'Step' },
];
const PERFORM_MODES: Array<{ id: 'translate' | 'shake' | 'rotate'; label: string }> = [
  { id: 'shake', label: 'Shake' },
  { id: 'translate', label: 'Move' },
  { id: 'rotate', label: 'Tilt' },
];

export interface TimelineBarProps {
  onOpenExport?: () => void;
}

export function TimelineBar({ onOpenExport }: TimelineBarProps = {}) {
  const engine = useGuratStore((s) => s.engine);
  const snapshot = useGuratStore((s) => s.snapshot);
  const timelineOpen = useGuratStore((s) => s.timelineOpen);
  const timelineOnionOpen = useGuratStore((s) => s.timelineOnionOpen);
  const stageOpen = useGuratStore((s) => s.stageOpen);
  const canvasesRailOpen = useGuratStore((s) => s.canvasesRailOpen);
  const openPopover = useGuratStore((s) => s.openPopover);
  const handedness = useGuratStore((s) => s.handedness);
  const setTimelineOpen = useGuratStore((s) => s.setTimelineOpen);
  const setTimelineOnionOpen = useGuratStore((s) => s.setTimelineOnionOpen);

  const isLeftHanded = handedness === 'left';
  const idPrefix = useId();
  const timelineCardRef = useRef<HTMLDivElement | null>(null);
  const activeFrameBtnRef = useRef<HTMLButtonElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const performDragRef = useRef<{ x: number; y: number } | null>(null);
  const [timingOpen, setTimingOpen] = useState(false);
  const [tracksOpen, setTracksOpen] = useState(false);
  const [performMode, setPerformMode] = useState<'translate' | 'shake' | 'rotate'>('shake');

  const { animation, isPlayingAnimation, populatedFrames, groups, activeGroupId } = snapshot;
  const performRecordingGroupId = snapshot.performRecordingGroupId ?? null;
  const isPerforming = performRecordingGroupId !== null;

  useEffect(() => {
    if (!timelineOpen && (timelineOnionOpen || timingOpen || tracksOpen)) {
      setTimelineOnionOpen(false);
      setTimingOpen(false);
      setTracksOpen(false);
    }
    if (!timelineOpen && isPerforming) {
      engine?.stopPerformRecording?.();
    }
  }, [timelineOpen, timelineOnionOpen, timingOpen, tracksOpen, isPerforming, engine, setTimelineOnionOpen]);

  useEffect(() => {
    if (!timelineOnionOpen && !timingOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const container = timelineCardRef.current;
      if (container && !container.contains(e.target as Node)) {
        setTimelineOnionOpen(false);
        setTimingOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [timelineOnionOpen, timingOpen, setTimelineOnionOpen]);

  useEffect(() => {
    if (!timelineOpen) return;
    const btn = activeFrameBtnRef.current;
    if (btn && typeof btn.scrollIntoView === 'function') {
      btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [timelineOpen, animation.currentFrame]);

  if (!timelineOpen) return null;

  const hideOnMobileDrawer =
    stageOpen || canvasesRailOpen || openPopover !== 'none' ? 'max-md:hidden' : '';
  const sideClass = isLeftHanded
    ? 'left-3 right-3 sm:left-[168px] sm:right-4'
    : 'left-3 right-3 sm:left-4 sm:right-[168px]';
  const selectedCount = snapshot.selectedStrokeIds.length + snapshot.selectedFillIds.length;
  const populatedSet = new Set(populatedFrames);
  const currentFrameNumber = animation.currentFrame + 1;
  const currentHold = getFrameHold(animation, animation.currentFrame);
  const activeRange = resolvePlaybackRange(
    animation,
    populatedFrames,
    animation.playbackEnd === undefined && populatedFrames.length > 0,
  );
  const hasCustomRange =
    animation.playbackStart !== undefined || animation.playbackEnd !== undefined;
  const durationSec = computeAnimationDurationSec(
    animation,
    populatedFrames,
    animation.playbackEnd === undefined && populatedFrames.length > 0,
  );
  const canAddFrame = animation.frameCount < 240 && animation.currentFrame < 239;
  const canDeleteFrame = animation.frameCount > 1;
  const canMoveLeft = animation.currentFrame > 0;
  const canMoveRight = animation.currentFrame < animation.frameCount - 1;
  const hasItemsOnCurrentFrame = populatedSet.has(animation.currentFrame);

  const activeGroup = groups.find((g) => g.id === activeGroupId) ?? groups[0] ?? null;
  const activeTrack = activeGroup ? animation.tracks?.[activeGroup.id] : undefined;
  const activePose = evaluateMotionTrackAtFrame(activeTrack, animation.currentFrame);
  const activeKeyframeAtFrame = activeTrack?.keyframes.find(
    (kf) => kf.frame === animation.currentFrame,
  );
  const totalTrackKeyframes = animation.tracks
    ? Object.values(animation.tracks).reduce((sum, t) => sum + (t?.keyframes?.length ?? 0), 0)
    : 0;
  const audioTracks = animation.audioTracks ?? [];

  return (
    <section
      aria-label="Animation Timeline"
      className={`pointer-events-none fixed bottom-4 z-20 flex justify-center ${sideClass} ${hideOnMobileDrawer}`}
    >
      <div
        ref={timelineCardRef}
        className="studio-popover studio-drawer-panel pointer-events-auto relative flex w-full max-w-[1160px] flex-col rounded-[22px] px-2.5 py-1.5"
      >
        {tracksOpen ? (
          <div
            role="region"
            aria-label="Multi-track motion editor"
            className="studio-scrollbar mb-1.5 flex max-h-[260px] flex-col gap-2 overflow-y-auto border-b border-[var(--studio-divider)] px-1 pb-2.5 pt-1"
          >
            {/* Active Track Keyframe & Live Perform Toolbar */}
            {activeGroup ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] p-1.5">
                <span className="flex items-center gap-1.5 px-1 text-[11px] font-semibold">
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-black/15"
                    style={{ backgroundColor: activeGroup.color }}
                  />
                  <span className="max-w-[100px] truncate">{activeGroup.name}</span>
                  <span className="tabular-nums text-[var(--studio-fg-muted)]">
                    F{currentFrameNumber}
                  </span>
                </span>

                <button
                  type="button"
                  onClick={() =>
                    engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                      position: activePose.position,
                      rotation: activePose.rotation,
                      scale: activePose.scale,
                      opacity: activePose.opacity,
                    })
                  }
                  aria-label="Add or update keyframe"
                  className={`studio-chip gap-1 px-2 text-[11px] ${
                    activeKeyframeAtFrame ? 'studio-chip-active' : ''
                  }`}
                >
                  <Diamond className="h-3 w-3 shrink-0" strokeWidth={2} />
                  <span>{activeKeyframeAtFrame ? 'Update Key' : '+ Key'}</span>
                </button>

                {activeKeyframeAtFrame ? (
                  <button
                    type="button"
                    onClick={() =>
                      engine?.deleteGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame)
                    }
                    aria-label="Delete keyframe"
                    className="studio-btn studio-btn-danger h-9 w-9 shrink-0"
                    title="Delete keyframe at current frame"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                ) : null}

                <select
                  aria-label="Keyframe easing"
                  value={activeKeyframeAtFrame?.easing ?? 'ease-in-out'}
                  onChange={(e) =>
                    engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                      easing: e.target.value as MotionEasing,
                    })
                  }
                  className="h-9 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-1.5 text-[11px] font-medium outline-none"
                >
                  {EASING_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {/* Direct Keyframeable Transform Micro-Controls */}
                <div className="flex flex-wrap items-center gap-2 px-1">
                  <label className="flex items-center gap-1 text-[10.5px] font-medium">
                    <span className="text-[var(--studio-fg-muted)]">X</span>
                    <input
                      type="range"
                      aria-label="Track position X"
                      min={-6}
                      max={6}
                      step={0.1}
                      value={activePose.position[0]}
                      onChange={(e) =>
                        engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                          position: [
                            Number(e.target.value),
                            activePose.position[1],
                            activePose.position[2],
                          ],
                        })
                      }
                      className="studio-slider w-16"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10.5px] font-medium">
                    <span className="text-[var(--studio-fg-muted)]">Y</span>
                    <input
                      type="range"
                      aria-label="Track position Y"
                      min={-6}
                      max={6}
                      step={0.1}
                      value={activePose.position[1]}
                      onChange={(e) =>
                        engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                          position: [
                            activePose.position[0],
                            Number(e.target.value),
                            activePose.position[2],
                          ],
                        })
                      }
                      className="studio-slider w-16"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10.5px] font-medium">
                    <span className="text-[var(--studio-fg-muted)]">Rot</span>
                    <input
                      type="range"
                      aria-label="Track rotation Z"
                      min={-180}
                      max={180}
                      step={2}
                      value={Math.round((activePose.rotation[2] * 180) / Math.PI)}
                      onChange={(e) =>
                        engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                          rotation: [
                            activePose.rotation[0],
                            activePose.rotation[1],
                            (Number(e.target.value) * Math.PI) / 180,
                          ],
                        })
                      }
                      className="studio-slider w-16"
                    />
                  </label>
                  <label className="flex items-center gap-1 text-[10.5px] font-medium">
                    <span className="text-[var(--studio-fg-muted)]">Op</span>
                    <input
                      type="range"
                      aria-label="Track opacity"
                      min={0}
                      max={1}
                      step={0.05}
                      value={activePose.opacity}
                      onChange={(e) =>
                        engine?.setGroupMotionKeyframe?.(activeGroup.id, animation.currentFrame, {
                          opacity: Number(e.target.value),
                        })
                      }
                      className="studio-slider w-14"
                    />
                  </label>
                </div>

                {/* Track Clip In / Out */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      engine?.setGroupMotionClipRange?.(
                        activeGroup.id,
                        animation.currentFrame,
                        activeTrack?.endFrame ?? null,
                      )
                    }
                    aria-label="Set track clip start"
                    title="Clip starts at current frame"
                    className="studio-chip px-2 text-[10.5px]"
                  >
                    Clip In
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      engine?.setGroupMotionClipRange?.(
                        activeGroup.id,
                        activeTrack?.startFrame ?? null,
                        animation.currentFrame,
                      )
                    }
                    aria-label="Set track clip end"
                    title="Clip ends at current frame"
                    className="studio-chip px-2 text-[10.5px]"
                  >
                    Clip Out
                  </button>
                </div>

                {/* Live Perform Gesture Recorder */}
                <div className="ml-auto flex items-center gap-1">
                  <select
                    aria-label="Perform gesture mode"
                    value={performMode}
                    disabled={isPerforming}
                    onChange={(e) =>
                      setPerformMode(e.target.value as 'translate' | 'shake' | 'rotate')
                    }
                    className="h-9 rounded-lg border border-[var(--studio-border)] bg-[var(--studio-surface-elevated)] px-1.5 text-[11px] font-medium outline-none"
                  >
                    {PERFORM_MODES.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      if (isPerforming) {
                        engine?.stopPerformRecording?.();
                      } else {
                        engine?.startPerformRecording?.(activeGroup.id, performMode);
                      }
                    }}
                    aria-label="Perform live motion recording"
                    aria-pressed={isPerforming}
                    title="Live Perform: drag on the Perform pad while the timeline plays to record organic shake or movement keyframes"
                    className={`studio-chip gap-1 px-2.5 text-[11px] font-semibold ${
                      isPerforming
                        ? 'bg-[var(--studio-danger)] text-white'
                        : 'studio-chip-active'
                    }`}
                  >
                    {isPerforming ? (
                      <>
                        <Square className="h-3 w-3 shrink-0 fill-current" />
                        <span>Stop Rec</span>
                      </>
                    ) : (
                      <>
                        <Hand className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
                        <span>Perform</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : null}

            {/* Interactive Live Perform Drag Pad when Perform Recording is armed */}
            {isPerforming ? (
              <div
                role="application"
                aria-label="Live Perform motion pad"
                onPointerDown={(e) => {
                  e.preventDefault();
                  performDragRef.current = { x: e.clientX, y: e.clientY };
                  (e.currentTarget as HTMLDivElement).setPointerCapture?.(e.pointerId);
                }}
                onPointerMove={(e) => {
                  if (!performDragRef.current) return;
                  const dx = e.clientX - performDragRef.current.x;
                  const dy = e.clientY - performDragRef.current.y;
                  performDragRef.current = { x: e.clientX, y: e.clientY };
                  engine?.applyPerformGesture?.(dx, dy);
                }}
                onPointerUp={() => {
                  performDragRef.current = null;
                }}
                onPointerCancel={() => {
                  performDragRef.current = null;
                }}
                className="flex h-16 w-full cursor-grab touch-none select-none items-center justify-center rounded-xl border-2 border-dashed border-[var(--studio-danger)] bg-[var(--studio-danger-bg)] text-[12px] font-semibold text-[var(--studio-danger)] active:cursor-grabbing"
              >
                REC LIVE ({performMode.toUpperCase()}): Drag mouse or stylus here while timeline plays to puppeteer &amp; record keyframes
              </div>
            ) : null}

            {/* Per-Group Motion Track Lanes */}
            <div className="flex flex-col gap-1">
              {groups.map((group) => {
                const track = animation.tracks?.[group.id];
                const isSelected = group.id === activeGroup?.id;
                const kfs = track?.keyframes ?? [];
                const clipStart = track?.startFrame ?? 0;
                const clipEnd = track?.endFrame ?? Math.max(0, animation.frameCount - 1);
                const maxIdx = Math.max(1, animation.frameCount - 1);
                const leftPct = (clipStart / maxIdx) * 100;
                const widthPct = Math.max(4, ((clipEnd - clipStart) / maxIdx) * 100);

                return (
                  <div
                    key={group.id}
                    className={`flex items-center gap-2 rounded-xl border px-2 py-1 transition-colors ${
                      isSelected
                        ? 'border-[var(--studio-active-bg)] bg-[var(--studio-surface-subtle)]'
                        : 'border-[var(--studio-border)]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => engine?.setActiveGroup(group.id)}
                      className="flex min-h-9 w-[112px] shrink-0 items-center gap-1.5 text-left"
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: group.color }}
                      />
                      <span className="truncate text-[11px] font-medium">{group.name}</span>
                    </button>

                    {/* Timeline clip bar + keyframe diamonds */}
                    <div className="relative flex h-7 min-w-0 flex-1 items-center rounded-lg bg-[var(--studio-surface-subtle)] px-1">
                      <div
                        className="pointer-events-none absolute top-1 bottom-1 rounded-md opacity-25"
                        style={{
                          left: `${leftPct}%`,
                          width: `${Math.min(100 - leftPct, widthPct)}%`,
                          backgroundColor: group.color,
                        }}
                      />
                      {kfs.map((kf) => {
                        const pct = (kf.frame / maxIdx) * 100;
                        const isCur = kf.frame === animation.currentFrame;
                        return (
                          <button
                            key={kf.frame}
                            type="button"
                            onClick={() => {
                              engine?.setActiveGroup(group.id);
                              engine?.setCurrentFrame(kf.frame);
                            }}
                            aria-label={`Jump to ${group.name} keyframe F${kf.frame + 1}`}
                            title={`${group.name} · Frame ${kf.frame + 1} (${kf.easing})`}
                            style={{ left: `calc(${pct}% - 7px)` }}
                            className={`absolute flex h-5 w-5 items-center justify-center rounded-full transition-transform hover:scale-125 ${
                              isCur
                                ? 'text-[var(--studio-accent)]'
                                : 'text-[var(--studio-fg)]'
                            }`}
                          >
                            <Diamond className="h-3 w-3 fill-current" />
                          </button>
                        );
                      })}
                      {kfs.length === 0 ? (
                        <span className="px-1.5 text-[10px] text-[var(--studio-fg-muted)]">
                          No keyframes (click + Key or Perform)
                        </span>
                      ) : null}
                    </div>

                    <span className="w-8 shrink-0 text-right text-[10px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                      {kfs.length}K
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Audio Tracks Lane */}
            <div className="flex flex-col gap-1 border-t border-[var(--studio-divider)] pt-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--studio-fg-muted)]">
                  <Music className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Audio Tracks ({audioTracks.length})</span>
                </span>
                <input
                  ref={audioInputRef}
                  type="file"
                  aria-label="Import audio track"
                  accept="audio/*,.mp3,.wav,.ogg,.webm,.m4a,.aac"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void engine?.importAudioTrack?.(f);
                    if (audioInputRef.current) audioInputRef.current.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  aria-label="Add audio track"
                  className="studio-chip min-h-9 gap-1 px-2 text-[10.5px]"
                >
                  <Plus className="h-3 w-3" strokeWidth={2} />
                  <span>+ Audio (MP3/WAV)</span>
                </button>
              </div>

              {audioTracks.map((aTrack) => (
                <div
                  key={aTrack.id}
                  className="flex items-center gap-2 rounded-xl border border-[var(--studio-border)] px-2 py-1"
                >
                  <button
                    type="button"
                    onClick={() =>
                      engine?.updateAudioTrack?.(aTrack.id, { muted: !aTrack.muted })
                    }
                    aria-label={aTrack.muted ? `Unmute ${aTrack.name}` : `Mute ${aTrack.name}`}
                    className="studio-btn h-9 w-9 shrink-0"
                  >
                    {aTrack.muted ? (
                      <VolumeX className="h-3.5 w-3.5 opacity-55" strokeWidth={1.75} />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                    )}
                  </button>
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center justify-between gap-2 text-[10.5px]">
                      <span className="truncate font-medium">{aTrack.name}</span>
                      <span className="shrink-0 tabular-nums text-[var(--studio-fg-muted)]">
                        F{aTrack.startFrame + 1} · {aTrack.durationSec.toFixed(1)}s
                      </span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="flex h-3.5 items-end gap-[1.5px] overflow-hidden rounded bg-[var(--studio-surface-subtle)] px-1 py-0.5"
                    >
                      {(aTrack.waveformPeaks ?? [0.3, 0.6, 0.4, 0.8, 0.5]).slice(0, 48).map((p, i) => (
                        <span
                          key={i}
                          className="flex-1 rounded-xs bg-[var(--studio-accent)]/70"
                          style={{ height: `${Math.max(15, Math.round(p * 100))}%` }}
                        />
                      ))}
                    </div>
                  </div>
                  <input
                    type="range"
                    aria-label={`Volume for ${aTrack.name}`}
                    min={0}
                    max={1}
                    step={0.05}
                    value={aTrack.volume}
                    onChange={(e) =>
                      engine?.updateAudioTrack?.(aTrack.id, { volume: Number(e.target.value) })
                    }
                    className="studio-slider w-16 shrink-0"
                  />
                  <button
                    type="button"
                    onClick={() => engine?.deleteAudioTrack?.(aTrack.id)}
                    aria-label={`Delete audio ${aTrack.name}`}
                    className="studio-btn studio-btn-danger h-9 w-9 shrink-0"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {timingOpen ? (
          <div
            role="dialog"
            aria-label="Cel timing and range settings"
            className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-[var(--studio-divider)] px-1 pb-2 pt-0.5"
          >
            <div className="flex min-w-[165px] flex-1 items-center gap-2">
              <label
                htmlFor={`${idPrefix}-cel-hold`}
                className="shrink-0 whitespace-nowrap text-[11px] font-semibold"
              >
                F{currentFrameNumber} Hold
              </label>
              <input
                id={`${idPrefix}-cel-hold`}
                type="range"
                aria-label="Current frame hold count"
                min={MIN_FRAME_HOLD}
                max={MAX_FRAME_HOLD}
                step={1}
                value={currentHold}
                onChange={(e) =>
                  engine?.setFrameHold?.(animation.currentFrame, Number(e.target.value))
                }
                className="studio-slider min-w-0 flex-1"
              />
              <span className="w-7 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                {currentHold}x
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={!canMoveLeft}
                onClick={() => engine?.moveCurrentFrame?.('left')}
                aria-label="Move frame earlier"
                title="Swap current frame with previous frame"
                className="studio-btn h-10 w-10 shrink-0"
              >
                <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
              <button
                type="button"
                disabled={!canMoveRight}
                onClick={() => engine?.moveCurrentFrame?.('right')}
                aria-label="Move frame later"
                title="Swap current frame with next frame"
                className="studio-btn h-10 w-10 shrink-0"
              >
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} />
              </button>
              <button
                type="button"
                disabled={!canDeleteFrame}
                onClick={() => engine?.deleteCurrentFrame?.()}
                aria-label="Delete frame"
                title="Delete current frame and shift later frames left"
                className="studio-btn studio-btn-danger h-10 w-10 shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() =>
                  engine?.setAnimationRange?.(
                    animation.currentFrame,
                    animation.playbackEnd ?? null,
                  )
                }
                aria-label="Set range start"
                title={`Start playback & export at Frame ${currentFrameNumber}`}
                className="studio-chip px-2 text-[11px] tabular-nums"
              >
                In F{activeRange.start + 1}
              </button>
              <button
                type="button"
                onClick={() =>
                  engine?.setAnimationRange?.(
                    animation.playbackStart ?? null,
                    animation.currentFrame,
                  )
                }
                aria-label="Set range end"
                title={`End playback & export at Frame ${currentFrameNumber}`}
                className="studio-chip px-2 text-[11px] tabular-nums"
              >
                Out F{activeRange.end + 1}
              </button>
              {hasCustomRange ? (
                <button
                  type="button"
                  onClick={() => engine?.setAnimationRange?.(null, null)}
                  aria-label="Reset playback range"
                  title="Reset playback & export range to auto"
                  className="studio-chip px-2 text-[11px]"
                >
                  Auto
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => engine?.setAnimationLoop?.(!animation.loop)}
                aria-label="Loop playback"
                aria-pressed={animation.loop}
                title={animation.loop ? 'Looping enabled' : 'Play once then stop'}
                className={`studio-chip gap-1 px-2 text-[11px] ${
                  animation.loop ? 'studio-chip-active' : ''
                }`}
              >
                <Repeat className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Loop</span>
              </button>
            </div>
          </div>
        ) : null}

        {timelineOnionOpen ? (
          <div
            role="dialog"
            aria-label="Onion skin settings"
            className="mb-1.5 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[var(--studio-divider)] px-1 pb-2 pt-0.5 sm:flex-nowrap"
          >
            <div className="flex shrink-0 items-center gap-2">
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

            <div className="flex min-w-[120px] flex-1 items-center gap-2">
              <label
                htmlFor={`${idPrefix}-onion-before`}
                className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-[var(--studio-axis-y)]"
              >
                Before (Green)
              </label>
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
                className="studio-slider min-w-0 flex-1"
              />
              <span className="w-4 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                {animation.onionSkinBefore}
              </span>
            </div>

            <div className="flex min-w-[120px] flex-1 items-center gap-2">
              <label
                htmlFor={`${idPrefix}-onion-after`}
                className="shrink-0 whitespace-nowrap text-[11px] font-semibold text-[var(--studio-axis-z)]"
              >
                After (Blue)
              </label>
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
                className="studio-slider min-w-0 flex-1"
              />
              <span className="w-4 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                {animation.onionSkinAfter}
              </span>
            </div>

            <div className="flex min-w-[120px] flex-1 items-center gap-2">
              <label
                htmlFor={`${idPrefix}-onion-opacity`}
                className="shrink-0 whitespace-nowrap text-[11px] font-medium"
              >
                Opacity
              </label>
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
                className="studio-slider min-w-0 flex-1"
              />
              <span className="w-8 shrink-0 text-right text-[11px] font-semibold tabular-nums text-[var(--studio-fg-muted)]">
                {Math.round(animation.onionSkinOpacity * 100)}%
              </span>
            </div>
          </div>
        ) : null}

        <div className="flex w-full flex-wrap items-center gap-1.5 lg:flex-nowrap">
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
          <span
            aria-label="Animation duration"
            className="hidden whitespace-nowrap pr-1 text-[10.5px] font-medium tabular-nums text-[var(--studio-fg-muted)] sm:inline"
          >
            {durationSec.toFixed(1)}s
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
            const hold = getFrameHold(animation, idx);
            const inRange = idx >= activeRange.start && idx <= activeRange.end;
            return (
              <div key={idx} role="listitem" className="shrink-0">
                <button
                  ref={isActive ? activeFrameBtnRef : null}
                  type="button"
                  onClick={() => engine?.setCurrentFrame(idx)}
                  aria-label={`Frame ${idx + 1}${isPopulated ? ' (has artwork)' : ''}${hold > 1 ? ` (hold ${hold}x)` : ''}`}
                  aria-current={isActive ? 'step' : undefined}
                  title={`Go to Frame ${idx + 1}${isPopulated ? ' (populated)' : ''}${hold > 1 ? ` · Hold ${hold}x` : ''}`}
                  className={`relative flex h-10 w-9 cursor-pointer flex-col items-center justify-center rounded-xl border text-[11px] font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[var(--studio-accent)] ${
                    isActive
                      ? 'border-[var(--studio-active-bg)] bg-[var(--studio-active-bg)] text-[var(--studio-active-fg)]'
                      : inRange
                        ? 'border-[var(--studio-border)] bg-[var(--studio-surface-subtle)] text-[var(--studio-fg)] hover:bg-[var(--studio-hover)]'
                        : 'border-[var(--studio-border)]/60 bg-[var(--studio-surface-subtle)]/50 text-[var(--studio-fg-muted)] opacity-60 hover:opacity-100'
                  }`}
                >
                  <span className="leading-none">{idx + 1}</span>
                  {hold > 1 ? (
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 text-[8.5px] font-bold leading-none ${
                        isActive ? 'text-[var(--studio-active-fg)]/85' : 'text-[var(--studio-accent)]'
                      }`}
                    >
                      {hold}x
                    </span>
                  ) : isPopulated ? (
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
            onClick={() => {
              const next = !tracksOpen;
              setTracksOpen(next);
              if (next) {
                setTimingOpen(false);
                setTimelineOnionOpen(false);
              }
            }}
            aria-label="Multi-track motion editor"
            aria-expanded={tracksOpen}
            title="Expand Multi-Track Motion Editor (Keyframes, Live Perform, Clip In/Out, Audio)"
            className={`studio-chip gap-1 whitespace-nowrap px-2 text-[11px] ${
              tracksOpen || totalTrackKeyframes > 0 || audioTracks.length > 0 || isPerforming
                ? 'studio-chip-active'
                : ''
            }`}
          >
            <ListVideo className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>Tracks</span>
            {totalTrackKeyframes > 0 ? (
              <span className="tabular-nums text-[10px] opacity-85">{totalTrackKeyframes}</span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !timingOpen;
              setTimingOpen(next);
              if (next) {
                setTimelineOnionOpen(false);
                setTracksOpen(false);
              }
            }}
            aria-label="Cel timing and range"
            aria-expanded={timingOpen}
            aria-haspopup="dialog"
            title={`Cel Hold (${currentHold}x), Move/Delete Frame, Playback Range (F${activeRange.start + 1}-F${activeRange.end + 1})`}
            className={`studio-chip whitespace-nowrap px-2 text-[11px] tabular-nums ${
              timingOpen || currentHold > 1 || hasCustomRange ? 'studio-chip-active' : ''
            }`}
          >
            <span>{currentHold}x</span>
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

          {/* Onion Skin toggle + inline settings drawer trigger */}
          <div className="relative flex items-center gap-0.5">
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
              onClick={() => setTimelineOnionOpen(!timelineOnionOpen)}
              aria-label="Onion skin settings"
              aria-expanded={timelineOnionOpen}
              aria-haspopup="dialog"
              title="Configure Onion Skin range and opacity"
              className={`studio-btn h-10 w-10 shrink-0 ${
                timelineOnionOpen ? 'studio-btn-active' : ''
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {onOpenExport ? (
            <button
              type="button"
              onClick={onOpenExport}
              aria-label="Export Animation"
              title="Open Export modal to render WebM animation"
              className="studio-chip gap-1 whitespace-nowrap px-2.5 text-[11px]"
            >
              <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span className="hidden sm:inline">Export</span>
            </button>
          ) : null}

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
      </div>
    </section>
  );
}
