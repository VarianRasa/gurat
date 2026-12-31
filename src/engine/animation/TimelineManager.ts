import {
  createDefaultAnimationConfig,
  type AnimationConfig,
  type AnimationFps,
  type AudioTrackData,
  type MotionTrackData,
} from '../core/types';
import { normalizeMotionTracksRecord } from './MotionTrackEvaluator';
import { sanitizeAudioTrack } from './AudioTrackManager';

export const MIN_FRAME_COUNT = 1;
export const MAX_FRAME_COUNT = 240;
export const MIN_FRAME_HOLD = 1;
export const MAX_FRAME_HOLD = 24;
export const MIN_ONION_SKIN_FRAMES = 0;
export const MAX_ONION_SKIN_FRAMES = 3;
export const MIN_ONION_SKIN_OPACITY = 0.05;
export const MAX_ONION_SKIN_OPACITY = 0.6;
export const ONION_SKIN_BEFORE_COLOR = '#16a34a';
export const ONION_SKIN_AFTER_COLOR = '#2563eb';

const VALID_FPS: ReadonlySet<number> = new Set<AnimationFps>([6, 12, 24]);
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export interface FrameVisibilityResult {
  visible: boolean;
  editable: boolean;
  onionTint: string | null;
  opacityMul: number;
}

export interface PlaybackRange {
  start: number;
  end: number;
}

export function clampFrameCount(value: number, fallback = 24): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(MIN_FRAME_COUNT, Math.min(MAX_FRAME_COUNT, Math.round(value)));
}

export function clampFrameHold(value: number, fallback = 1): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(MIN_FRAME_HOLD, Math.min(MAX_FRAME_HOLD, Math.round(value)));
}

export function normalizeAnimationFps(value: unknown, fallback: AnimationFps = 12): AnimationFps {
  if (typeof value === 'number' && VALID_FPS.has(value)) {
    return value as AnimationFps;
  }
  return fallback;
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeFrameHolds(
  raw: Record<number, number> | undefined | null,
  frameCount: number,
): Record<number, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<number, number> = {};
  let hasAny = false;
  for (const key of Object.keys(raw)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const idx = Number(key);
    if (!Number.isInteger(idx) || idx < 0 || idx >= frameCount) continue;
    const hold = clampFrameHold((raw as Record<string, number>)[key], 1);
    if (hold > 1) {
      out[idx] = hold;
      hasAny = true;
    }
  }
  return hasAny ? out : undefined;
}

export function getFrameHold(config: Pick<AnimationConfig, 'frameHolds'>, frameIndex: number): number {
  const raw = config.frameHolds?.[frameIndex];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return clampFrameHold(raw, 1);
}

export function resolvePlaybackRange(
  config: Pick<AnimationConfig, 'frameCount' | 'playbackStart' | 'playbackEnd'>,
  populatedFrames?: readonly number[],
  preferPopulatedAutoEnd = false,
): PlaybackRange {
  const maxIdx = Math.max(0, clampFrameCount(config.frameCount, 24) - 1);
  const hasExplicitStart =
    typeof config.playbackStart === 'number' && Number.isFinite(config.playbackStart);
  const hasExplicitEnd =
    typeof config.playbackEnd === 'number' && Number.isFinite(config.playbackEnd);

  let start = hasExplicitStart ? clampInt(config.playbackStart!, 0, maxIdx, 0) : 0;
  let end: number;
  if (hasExplicitEnd) {
    end = clampInt(config.playbackEnd!, 0, maxIdx, maxIdx);
  } else if (preferPopulatedAutoEnd && populatedFrames && populatedFrames.length > 0) {
    const lastPop = populatedFrames[populatedFrames.length - 1];
    end = clampInt(lastPop, 0, maxIdx, maxIdx);
  } else {
    end = maxIdx;
  }

  if (end < start) {
    if (hasExplicitStart && !hasExplicitEnd) {
      end = start;
    } else {
      start = end;
    }
  }

  return { start, end };
}

/**
 * Expands the active playback/export frame range into a flat sequence of frame indices,
 * repeating each cel according to its configured hold count.
 */
export function expandAnimationPlaybackFrames(
  config: Pick<AnimationConfig, 'frameCount' | 'frameHolds' | 'playbackStart' | 'playbackEnd'>,
  populatedFrames?: readonly number[],
  preferPopulatedAutoEnd = false,
): number[] {
  const { start, end } = resolvePlaybackRange(config, populatedFrames, preferPopulatedAutoEnd);
  const sequence: number[] = [];
  for (let f = start; f <= end; f++) {
    const hold = getFrameHold(config, f);
    for (let h = 0; h < hold; h++) {
      sequence.push(f);
    }
  }
  return sequence.length > 0 ? sequence : [start];
}

export function computeAnimationDurationSec(
  config: Pick<
    AnimationConfig,
    'frameCount' | 'fps' | 'frameHolds' | 'playbackStart' | 'playbackEnd'
  >,
  populatedFrames?: readonly number[],
  preferPopulatedAutoEnd = false,
): number {
  const fps = normalizeAnimationFps(config.fps, 12);
  const totalTicks = expandAnimationPlaybackFrames(
    config,
    populatedFrames,
    preferPopulatedAutoEnd,
  ).length;
  return totalTicks / fps;
}

function normalizeAudioTracks(
  raw: readonly AudioTrackData[] | undefined | null,
  maxFrame: number,
): AudioTrackData[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: AudioTrackData[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = sanitizeAudioTrack(item, maxFrame);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      out.push(clean);
    }
  }
  return out.length > 0 ? out : undefined;
}

function cloneMotionTracks(
  tracks: Record<string, MotionTrackData> | undefined,
): Record<string, MotionTrackData> | undefined {
  if (!tracks) return undefined;
  const out: Record<string, MotionTrackData> = {};
  let hasAny = false;
  for (const [key, track] of Object.entries(tracks)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    out[key] = {
      ...track,
      keyframes: track.keyframes.map((kf) => ({
        ...kf,
        position: [...kf.position] as [number, number, number],
        rotation: [...kf.rotation] as [number, number, number],
        scale: [...kf.scale] as [number, number, number],
      })),
    };
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

export function normalizeAnimationConfig(
  raw?: Partial<AnimationConfig> | null,
  base?: AnimationConfig,
): AnimationConfig {
  const defaults = base ? { ...base } : createDefaultAnimationConfig();
  if (!raw) {
    const cleanHolds = normalizeFrameHolds(defaults.frameHolds, defaults.frameCount);
    const cleanTracks = cloneMotionTracks(
      normalizeMotionTracksRecord(defaults.tracks, defaults.frameCount - 1),
    );
    const cleanAudio = normalizeAudioTracks(defaults.audioTracks, defaults.frameCount - 1);
    const out: AnimationConfig = {
      enabled: defaults.enabled,
      frameCount: defaults.frameCount,
      fps: defaults.fps,
      currentFrame: defaults.currentFrame,
      loop: defaults.loop,
      onionSkinEnabled: defaults.onionSkinEnabled,
      onionSkinBefore: defaults.onionSkinBefore,
      onionSkinAfter: defaults.onionSkinAfter,
      onionSkinOpacity: defaults.onionSkinOpacity,
    };
    if (cleanHolds) out.frameHolds = cleanHolds;
    if (defaults.playbackStart !== undefined) out.playbackStart = defaults.playbackStart;
    if (defaults.playbackEnd !== undefined) out.playbackEnd = defaults.playbackEnd;
    if (cleanTracks) out.tracks = cleanTracks;
    if (cleanAudio) out.audioTracks = cleanAudio;
    return out;
  }

  const frameCount =
    raw.frameCount !== undefined
      ? clampFrameCount(raw.frameCount, defaults.frameCount)
      : defaults.frameCount;

  const currentFrame =
    raw.currentFrame !== undefined
      ? clampInt(
          raw.currentFrame,
          0,
          frameCount - 1,
          Math.min(defaults.currentFrame, frameCount - 1),
        )
      : clampInt(defaults.currentFrame, 0, frameCount - 1, 0);

  const rawHolds = 'frameHolds' in raw ? raw.frameHolds : defaults.frameHolds;
  const frameHolds = normalizeFrameHolds(rawHolds, frameCount);

  const rawStart = 'playbackStart' in raw ? raw.playbackStart : defaults.playbackStart;
  const rawEnd = 'playbackEnd' in raw ? raw.playbackEnd : defaults.playbackEnd;
  let playbackStart =
    typeof rawStart === 'number' && Number.isFinite(rawStart)
      ? clampInt(rawStart, 0, frameCount - 1, 0)
      : undefined;
  let playbackEnd =
    typeof rawEnd === 'number' && Number.isFinite(rawEnd)
      ? clampInt(rawEnd, 0, frameCount - 1, frameCount - 1)
      : undefined;

  if (playbackStart !== undefined && playbackEnd !== undefined && playbackEnd < playbackStart) {
    playbackEnd = playbackStart;
  }

  const result: AnimationConfig = {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    frameCount,
    fps: raw.fps !== undefined ? normalizeAnimationFps(raw.fps, defaults.fps) : defaults.fps,
    currentFrame,
    loop: typeof raw.loop === 'boolean' ? raw.loop : defaults.loop,
    onionSkinEnabled:
      typeof raw.onionSkinEnabled === 'boolean' ? raw.onionSkinEnabled : defaults.onionSkinEnabled,
    onionSkinBefore:
      raw.onionSkinBefore !== undefined
        ? clampInt(
            raw.onionSkinBefore,
            MIN_ONION_SKIN_FRAMES,
            MAX_ONION_SKIN_FRAMES,
            defaults.onionSkinBefore,
          )
        : defaults.onionSkinBefore,
    onionSkinAfter:
      raw.onionSkinAfter !== undefined
        ? clampInt(
            raw.onionSkinAfter,
            MIN_ONION_SKIN_FRAMES,
            MAX_ONION_SKIN_FRAMES,
            defaults.onionSkinAfter,
          )
        : defaults.onionSkinAfter,
    onionSkinOpacity:
      raw.onionSkinOpacity !== undefined
        ? clampFloat(
            raw.onionSkinOpacity,
            MIN_ONION_SKIN_OPACITY,
            MAX_ONION_SKIN_OPACITY,
            defaults.onionSkinOpacity,
          )
        : defaults.onionSkinOpacity,
  };

  if (frameHolds) {
    result.frameHolds = frameHolds;
  }
  if (playbackStart !== undefined) {
    result.playbackStart = playbackStart;
  }
  if (playbackEnd !== undefined) {
    result.playbackEnd = playbackEnd;
  }
  const rawTracks = 'tracks' in raw ? raw.tracks : defaults.tracks;
  const cleanTracks = cloneMotionTracks(normalizeMotionTracksRecord(rawTracks, frameCount - 1));
  if (cleanTracks) {
    result.tracks = cleanTracks;
  }
  const rawAudio = 'audioTracks' in raw ? raw.audioTracks : defaults.audioTracks;
  const cleanAudio = normalizeAudioTracks(rawAudio, frameCount - 1);
  if (cleanAudio) {
    result.audioTracks = cleanAudio;
  }
  return result;
}

export function evaluateFrameVisibility(
  itemFrameIndex: number | undefined,
  config: AnimationConfig,
  forExport: boolean,
): FrameVisibilityResult {
  if (itemFrameIndex === undefined) {
    return { visible: true, editable: true, onionTint: null, opacityMul: 1 };
  }
  if (itemFrameIndex === config.currentFrame) {
    return { visible: true, editable: true, onionTint: null, opacityMul: 1 };
  }
  if (!forExport && config.onionSkinEnabled) {
    const beforeDiff = config.currentFrame - itemFrameIndex;
    if (beforeDiff >= 1 && beforeDiff <= config.onionSkinBefore) {
      return {
        visible: true,
        editable: false,
        onionTint: ONION_SKIN_BEFORE_COLOR,
        opacityMul: config.onionSkinOpacity / beforeDiff,
      };
    }
    const afterDiff = itemFrameIndex - config.currentFrame;
    if (afterDiff >= 1 && afterDiff <= config.onionSkinAfter) {
      return {
        visible: true,
        editable: false,
        onionTint: ONION_SKIN_AFTER_COLOR,
        opacityMul: config.onionSkinOpacity / afterDiff,
      };
    }
  }
  return { visible: false, editable: false, onionTint: null, opacityMul: 0 };
}

export function computePopulatedFrames(
  strokes: Iterable<{ frameIndex?: number }>,
  fills: Iterable<{ frameIndex?: number }>,
  frameCount: number,
): number[] {
  const maxFrames = clampFrameCount(frameCount, 24);
  const occupied = new Set<number>();
  for (const stroke of strokes) {
    const idx = stroke.frameIndex;
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < maxFrames) {
      occupied.add(idx);
    }
  }
  for (const fill of fills) {
    const idx = fill.frameIndex;
    if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < maxFrames) {
      occupied.add(idx);
    }
  }
  return Array.from(occupied).sort((a, b) => a - b);
}

export class TimelineManager {
  private config: AnimationConfig;
  private playing = false;
  private elapsedSec = 0;

  constructor(initial?: Partial<AnimationConfig> | null) {
    this.config = normalizeAnimationConfig(initial);
  }

  getConfig(): AnimationConfig {
    return normalizeAnimationConfig(this.config);
  }

  setConfig(patch: Partial<AnimationConfig>): void {
    this.config = normalizeAnimationConfig(patch, this.config);
  }

  hydrate(config?: Partial<AnimationConfig> | null): void {
    this.playing = false;
    this.elapsedSec = 0;
    this.config = normalizeAnimationConfig(config);
  }

  serialize(): AnimationConfig {
    return normalizeAnimationConfig(this.config);
  }

  setCurrentFrame(index: number): boolean {
    if (!Number.isFinite(index)) return false;
    const next = Math.max(0, Math.min(this.config.frameCount - 1, Math.round(index)));
    this.elapsedSec = 0;
    if (next === this.config.currentFrame) {
      return false;
    }
    this.config.currentFrame = next;
    return true;
  }

  stepNext(): boolean {
    this.elapsedSec = 0;
    if (this.config.frameCount <= 1) return false;
    if (this.config.currentFrame >= this.config.frameCount - 1) {
      if (!this.config.loop) return false;
      this.config.currentFrame = 0;
      return true;
    }
    this.config.currentFrame += 1;
    return true;
  }

  stepPrev(): boolean {
    this.elapsedSec = 0;
    if (this.config.frameCount <= 1) return false;
    if (this.config.currentFrame <= 0) {
      if (!this.config.loop) return false;
      this.config.currentFrame = this.config.frameCount - 1;
      return true;
    }
    this.config.currentFrame -= 1;
    return true;
  }

  setFrameCount(count: number): void {
    const nextCount = clampFrameCount(count, this.config.frameCount);
    this.config = normalizeAnimationConfig({ frameCount: nextCount }, this.config);
  }

  setFps(fps: AnimationFps): void {
    this.config.fps = normalizeAnimationFps(fps, this.config.fps);
  }

  setFrameHold(frameIndex: number, hold: number): boolean {
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= this.config.frameCount) {
      return false;
    }
    const clamped = clampFrameHold(hold, 1);
    const prev = getFrameHold(this.config, frameIndex);
    if (prev === clamped) return false;
    const nextHolds: Record<number, number> = { ...(this.config.frameHolds ?? {}) };
    if (clamped <= 1) {
      delete nextHolds[frameIndex];
    } else {
      nextHolds[frameIndex] = clamped;
    }
    this.config = normalizeAnimationConfig({ frameHolds: nextHolds }, this.config);
    return true;
  }

  setPlaybackRange(start: number | null, end: number | null): void {
    this.config = normalizeAnimationConfig(
      {
        playbackStart: start === null ? undefined : start,
        playbackEnd: end === null ? undefined : end,
      },
      this.config,
    );
  }

  play(populatedFrames?: readonly number[]): void {
    const { start, end } = resolvePlaybackRange(
      this.config,
      populatedFrames,
      this.config.playbackEnd === undefined && Boolean(populatedFrames && populatedFrames.length > 0),
    );
    if (
      this.config.currentFrame < start ||
      this.config.currentFrame > end ||
      (!this.config.loop && this.config.currentFrame >= end)
    ) {
      this.config.currentFrame = start;
    }
    this.elapsedSec = 0;
    this.playing = true;
  }

  pause(): void {
    this.playing = false;
  }

  stop(): void {
    this.playing = false;
    this.elapsedSec = 0;
    const { start } = resolvePlaybackRange(this.config);
    this.config.currentFrame = start;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  tick(dtSec: number, populatedFrames?: readonly number[]): boolean {
    if (!this.playing || !Number.isFinite(dtSec) || dtSec <= 0) {
      return false;
    }
    const { start, end } = resolvePlaybackRange(
      this.config,
      populatedFrames,
      this.config.playbackEnd === undefined && Boolean(populatedFrames && populatedFrames.length > 0),
    );

    if (this.config.currentFrame < start || this.config.currentFrame > end) {
      this.config.currentFrame = start;
      this.elapsedSec = 0;
      return true;
    }

    const baseFrameDuration = 1 / this.config.fps;
    this.elapsedSec += dtSec;

    let changed = false;
    let guard = 0;
    while (guard < 256) {
      guard += 1;
      const holdDuration = getFrameHold(this.config, this.config.currentFrame) * baseFrameDuration;
      if (this.elapsedSec < holdDuration) {
        break;
      }
      this.elapsedSec -= holdDuration;

      if (end <= start) {
        if (!this.config.loop) {
          this.playing = false;
          this.elapsedSec = 0;
        }
        break;
      }

      if (this.config.currentFrame >= end) {
        if (this.config.loop) {
          if (this.config.currentFrame !== start) {
            this.config.currentFrame = start;
            changed = true;
          }
          continue;
        }
        this.playing = false;
        this.elapsedSec = 0;
        break;
      }

      this.config.currentFrame += 1;
      changed = true;
      if (!this.config.loop && this.config.currentFrame >= end && getFrameHold(this.config, end) <= 1) {
        this.playing = false;
        this.elapsedSec = 0;
        break;
      }
    }

    return changed;
  }
}
