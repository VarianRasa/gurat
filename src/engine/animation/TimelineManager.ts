import {
  createDefaultAnimationConfig,
  type AnimationConfig,
  type AnimationFps,
} from '../core/types';

export const MIN_FRAME_COUNT = 1;
export const MAX_FRAME_COUNT = 240;
export const MIN_ONION_SKIN_FRAMES = 0;
export const MAX_ONION_SKIN_FRAMES = 3;
export const MIN_ONION_SKIN_OPACITY = 0.05;
export const MAX_ONION_SKIN_OPACITY = 0.6;
export const ONION_SKIN_BEFORE_COLOR = '#16a34a';
export const ONION_SKIN_AFTER_COLOR = '#2563eb';

const VALID_FPS: ReadonlySet<number> = new Set<AnimationFps>([6, 12, 24]);

export interface FrameVisibilityResult {
  visible: boolean;
  editable: boolean;
  onionTint: string | null;
  opacityMul: number;
}

export function clampFrameCount(value: number, fallback = 24): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(MIN_FRAME_COUNT, Math.min(MAX_FRAME_COUNT, Math.round(value)));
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

export function normalizeAnimationConfig(
  raw?: Partial<AnimationConfig> | null,
  base?: AnimationConfig,
): AnimationConfig {
  const defaults = base ? { ...base } : createDefaultAnimationConfig();
  if (!raw) return defaults;

  const frameCount =
    raw.frameCount !== undefined
      ? clampFrameCount(raw.frameCount, defaults.frameCount)
      : defaults.frameCount;

  const currentFrame =
    raw.currentFrame !== undefined
      ? clampInt(raw.currentFrame, 0, frameCount - 1, Math.min(defaults.currentFrame, frameCount - 1))
      : clampInt(defaults.currentFrame, 0, frameCount - 1, 0);

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    frameCount,
    fps: raw.fps !== undefined ? normalizeAnimationFps(raw.fps, defaults.fps) : defaults.fps,
    currentFrame,
    loop: typeof raw.loop === 'boolean' ? raw.loop : defaults.loop,
    onionSkinEnabled:
      typeof raw.onionSkinEnabled === 'boolean' ? raw.onionSkinEnabled : defaults.onionSkinEnabled,
    onionSkinBefore:
      raw.onionSkinBefore !== undefined
        ? clampInt(raw.onionSkinBefore, MIN_ONION_SKIN_FRAMES, MAX_ONION_SKIN_FRAMES, defaults.onionSkinBefore)
        : defaults.onionSkinBefore,
    onionSkinAfter:
      raw.onionSkinAfter !== undefined
        ? clampInt(raw.onionSkinAfter, MIN_ONION_SKIN_FRAMES, MAX_ONION_SKIN_FRAMES, defaults.onionSkinAfter)
        : defaults.onionSkinAfter,
    onionSkinOpacity:
      raw.onionSkinOpacity !== undefined
        ? clampFloat(raw.onionSkinOpacity, MIN_ONION_SKIN_OPACITY, MAX_ONION_SKIN_OPACITY, defaults.onionSkinOpacity)
        : defaults.onionSkinOpacity,
  };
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
    return { ...this.config };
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
    return { ...this.config };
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
    this.config.frameCount = nextCount;
    if (this.config.currentFrame >= nextCount) {
      this.config.currentFrame = nextCount - 1;
    }
  }

  setFps(fps: AnimationFps): void {
    this.config.fps = normalizeAnimationFps(fps, this.config.fps);
  }

  play(): void {
    if (!this.config.loop && this.config.currentFrame >= this.config.frameCount - 1) {
      this.config.currentFrame = 0;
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
    this.config.currentFrame = 0;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  tick(dtSec: number): boolean {
    if (!this.playing || !Number.isFinite(dtSec) || dtSec <= 0) {
      return false;
    }
    const frameDuration = 1 / this.config.fps;
    this.elapsedSec += dtSec;
    if (this.elapsedSec < frameDuration) {
      return false;
    }

    const steps = Math.floor(this.elapsedSec / frameDuration);
    this.elapsedSec -= steps * frameDuration;

    if (this.config.frameCount <= 1) {
      if (!this.config.loop) {
        this.playing = false;
      }
      return false;
    }

    if (this.config.loop) {
      const next = (this.config.currentFrame + steps) % this.config.frameCount;
      const changed = next !== this.config.currentFrame;
      this.config.currentFrame = next;
      return changed;
    }

    const rawNext = this.config.currentFrame + steps;
    if (rawNext >= this.config.frameCount - 1) {
      const changed = this.config.currentFrame !== this.config.frameCount - 1;
      this.config.currentFrame = this.config.frameCount - 1;
      this.playing = false;
      this.elapsedSec = 0;
      return changed;
    }

    this.config.currentFrame = rawNext;
    return true;
  }
}
