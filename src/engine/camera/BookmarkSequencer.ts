import type { CameraBookmark, CameraState, EnvironmentConfig } from '../core/types';

export type PlaybackSpeed = 0.5 | 1 | 2;

export interface SequencerFrameOutput {
  camera: CameraState;
  transientEnv: Partial<EnvironmentConfig> | null;
  transientHingeAngles: Record<string, number> | null;
  activeIndex: number;
  progress: number;
}

type EnvironmentOverride = NonNullable<CameraBookmark['environmentOverride']>;
type EnvironmentOverrideKey = keyof EnvironmentOverride;
type SequencerMode = 'idle' | 'fly' | 'play';

interface ActiveTransition {
  targetIndex: number;
  fromCamera: CameraState;
  toCamera: CameraState;
  fromEnv: EnvironmentConfig;
  toEnv: EnvironmentConfig;
  fromOverride: EnvironmentOverride | undefined;
  toOverride: EnvironmentOverride | undefined;
  fromHingeAngles: Record<string, number> | undefined;
  toHingeAngles: Record<string, number> | undefined;
  baseHingeAngles: Record<string, number> | undefined;
  elapsedMs: number;
  durationMs: number;
}

const DEFAULT_TRANSITION_MS = 1200;
const TWO_PI = Math.PI * 2;
const CAMERA_MATCH_EPS = 1e-4;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const OVERRIDE_KEYS: readonly EnvironmentOverrideKey[] = [
  'backgroundColor',
  'lightAzimuth',
  'lightElevation',
  'sunMode',
  'toonShading',
  'bloomEnabled',
];

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function cubicInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function wrapAngleDelta(from: number, to: number): number {
  let delta = (to - from) % TWO_PI;
  if (delta > Math.PI) delta -= TWO_PI;
  if (delta < -Math.PI) delta += TWO_PI;
  return delta;
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function lerpAngleShortest(from: number, to: number, t: number): number {
  if (t <= 0) return from;
  if (t >= 1) return to;
  return from + wrapAngleDelta(from, to) * t;
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const trimmed = hex.trim();
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match) return null;
  const raw = match[1];
  const full =
    raw.length === 3 ? raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2] : raw;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function channelToHex(value: number): string {
  const clamped = Math.max(0, Math.min(255, Math.round(value)));
  return clamped.toString(16).padStart(2, '0');
}

function lerpHexColor(fromHex: string, toHex: string, t: number): string {
  const alpha = clamp01(t);
  const fromRgb = parseHexRgb(fromHex);
  const toRgb = parseHexRgb(toHex);
  if (!fromRgb || !toRgb) {
    return alpha >= 0.5 ? toHex : fromHex;
  }
  return (
    '#' +
    channelToHex(lerp(fromRgb[0], toRgb[0], alpha)) +
    channelToHex(lerp(fromRgb[1], toRgb[1], alpha)) +
    channelToHex(lerp(fromRgb[2], toRgb[2], alpha))
  );
}

function cloneCamera(camera: CameraState): CameraState {
  return {
    target: [camera.target[0], camera.target[1], camera.target[2]],
    azimuth: camera.azimuth,
    polar: camera.polar,
    distance: camera.distance,
    fov: camera.fov,
  };
}

function cloneEnvironment(env: EnvironmentConfig): EnvironmentConfig {
  return { ...env };
}

function cloneEnvOverride(
  override: Partial<EnvironmentConfig> | null | undefined,
): Partial<EnvironmentConfig> | null {
  if (!override) return null;
  return { ...override };
}

function cloneDefinedHingeAngles(
  angles: Record<string, number> | null | undefined,
): Record<string, number> | undefined {
  if (!angles) return undefined;
  const copy: Record<string, number> = {};
  for (const [id, value] of Object.entries(angles)) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      copy[id] = value;
    }
  }
  return Object.keys(copy).length > 0 ? copy : undefined;
}

function cloneHingeAnglesNullable(
  angles: Record<string, number> | null | undefined,
): Record<string, number> | null {
  return cloneDefinedHingeAngles(angles) ?? null;
}

function cloneDefinedOverride(
  override: EnvironmentOverride | undefined,
): EnvironmentOverride | undefined {
  if (!override) return undefined;
  const copy: EnvironmentOverride = {};
  for (const key of OVERRIDE_KEYS) {
    if (override[key] !== undefined) {
      (copy as Record<string, unknown>)[key] = override[key];
    }
  }
  return Object.keys(copy).length > 0 ? copy : undefined;
}

function cloneBookmark(bookmark: CameraBookmark): CameraBookmark {
  const cloned: CameraBookmark = {
    id: bookmark.id,
    name: bookmark.name,
    camera: cloneCamera(bookmark.camera),
    thumbnailDataUrl: bookmark.thumbnailDataUrl,
    transitionMs: bookmark.transitionMs,
  };
  const envOverride = cloneDefinedOverride(bookmark.environmentOverride);
  if (envOverride) {
    cloned.environmentOverride = envOverride;
  }
  if (bookmark.hingeAngles !== undefined) {
    cloned.hingeAngles = { ...bookmark.hingeAngles };
  }
  return cloned;
}

function normalizeTransitionMs(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return DEFAULT_TRANSITION_MS;
  }
  return value;
}

function camerasRoughlyEqual(a: CameraState, b: CameraState): boolean {
  return (
    Math.abs(a.target[0] - b.target[0]) < CAMERA_MATCH_EPS &&
    Math.abs(a.target[1] - b.target[1]) < CAMERA_MATCH_EPS &&
    Math.abs(a.target[2] - b.target[2]) < CAMERA_MATCH_EPS &&
    Math.abs(wrapAngleDelta(a.azimuth, b.azimuth)) < CAMERA_MATCH_EPS &&
    Math.abs(a.polar - b.polar) < CAMERA_MATCH_EPS &&
    Math.abs(a.distance - b.distance) < CAMERA_MATCH_EPS &&
    Math.abs(a.fov - b.fov) < CAMERA_MATCH_EPS
  );
}

function interpolateCamera(from: CameraState, to: CameraState, easedT: number): CameraState {
  if (easedT >= 1) return cloneCamera(to);
  if (easedT <= 0) return cloneCamera(from);
  return {
    target: [
      lerp(from.target[0], to.target[0], easedT),
      lerp(from.target[1], to.target[1], easedT),
      lerp(from.target[2], to.target[2], easedT),
    ],
    azimuth: lerpAngleShortest(from.azimuth, to.azimuth, easedT),
    polar: lerp(from.polar, to.polar, easedT),
    distance: lerp(from.distance, to.distance, easedT),
    fov: lerp(from.fov, to.fov, easedT),
  };
}

function interpolateEnvironment(
  fromEnv: EnvironmentConfig,
  toEnv: EnvironmentConfig,
  fromOverride: EnvironmentOverride | undefined,
  toOverride: EnvironmentOverride | undefined,
  easedT: number,
): Partial<EnvironmentConfig> | null {
  if (easedT >= 1) {
    return toOverride ? { ...toOverride } : null;
  }
  if (!fromOverride && !toOverride) {
    return null;
  }

  const out: Partial<EnvironmentConfig> = {};
  for (const key of OVERRIDE_KEYS) {
    const hasFrom = fromOverride !== undefined && fromOverride[key] !== undefined;
    const hasTo = toOverride !== undefined && toOverride[key] !== undefined;
    if (!hasFrom && !hasTo) continue;

    switch (key) {
      case 'backgroundColor':
        out.backgroundColor = lerpHexColor(fromEnv.backgroundColor, toEnv.backgroundColor, easedT);
        break;
      case 'lightAzimuth':
        out.lightAzimuth = lerpAngleShortest(fromEnv.lightAzimuth, toEnv.lightAzimuth, easedT);
        break;
      case 'lightElevation':
        out.lightElevation = lerp(fromEnv.lightElevation, toEnv.lightElevation, easedT);
        break;
      case 'sunMode':
        out.sunMode = easedT >= 0.5 ? toEnv.sunMode : fromEnv.sunMode;
        break;
      case 'toonShading':
        out.toonShading = easedT >= 0.5 ? toEnv.toonShading : fromEnv.toonShading;
        break;
      case 'bloomEnabled':
        out.bloomEnabled = easedT >= 0.5 ? toEnv.bloomEnabled : fromEnv.bloomEnabled;
        break;
    }
  }

  return Object.keys(out).length > 0 ? out : null;
}

function interpolateHingeAngles(
  fromHinges: Record<string, number> | undefined,
  toHinges: Record<string, number> | undefined,
  baseHinges: Record<string, number> | undefined,
  easedT: number,
): Record<string, number> | null {
  if (easedT >= 1) {
    return toHinges ? { ...toHinges } : null;
  }
  if (!fromHinges && !toHinges) {
    return null;
  }

  const keys = new Set<string>();
  if (fromHinges) {
    for (const id of Object.keys(fromHinges)) keys.add(id);
  }
  if (toHinges) {
    for (const id of Object.keys(toHinges)) keys.add(id);
  }

  const out: Record<string, number> = {};
  for (const id of keys) {
    const startAngle = fromHinges?.[id] ?? baseHinges?.[id] ?? 0;
    const endAngle = toHinges?.[id] ?? baseHinges?.[id] ?? 0;
    out[id] = lerp(startAngle, endAngle, easedT);
  }

  return Object.keys(out).length > 0 ? out : null;
}

export class BookmarkSequencer {
  private bookmarks: CameraBookmark[] = [];
  private activeIndex = -1;
  private speed: PlaybackSpeed = 1;
  private mode: SequencerMode = 'idle';
  private transition: ActiveTransition | null = null;
  private playQueue: number[] = [];
  private baseEnv: EnvironmentConfig | null = null;
  private baseHingeAngles: Record<string, number> | undefined = undefined;
  private transientEnv: Partial<EnvironmentConfig> | null = null;
  private transientHingeAngles: Record<string, number> | null = null;
  private nextIdCounter = 1;

  constructor() {}

  getBookmarks(): CameraBookmark[] {
    return this.bookmarks.map(cloneBookmark);
  }

  getBookmark(id: string): CameraBookmark | undefined {
    const found = this.bookmarks.find((bm) => bm.id === id);
    return found ? cloneBookmark(found) : undefined;
  }

  addBookmark(bookmark: Omit<CameraBookmark, 'id'> & { id?: string }): CameraBookmark {
    const stored: CameraBookmark = {
      id: this.allocateUniqueId(bookmark.id),
      name: bookmark.name,
      camera: cloneCamera(bookmark.camera),
      thumbnailDataUrl: bookmark.thumbnailDataUrl,
      transitionMs: normalizeTransitionMs(bookmark.transitionMs),
    };
    const envOverride = cloneDefinedOverride(bookmark.environmentOverride);
    if (envOverride) {
      stored.environmentOverride = envOverride;
    }
    if (bookmark.hingeAngles !== undefined) {
      stored.hingeAngles = { ...bookmark.hingeAngles };
    }
    this.bookmarks.push(stored);
    return cloneBookmark(stored);
  }

  updateBookmark(id: string, patch: Partial<Omit<CameraBookmark, 'id'>>): boolean {
    const target = this.bookmarks.find((bm) => bm.id === id);
    if (!target) return false;

    if (patch.name !== undefined) {
      target.name = patch.name;
    }
    if (patch.camera !== undefined) {
      target.camera = cloneCamera(patch.camera);
    }
    if ('thumbnailDataUrl' in patch) {
      target.thumbnailDataUrl = patch.thumbnailDataUrl ?? null;
    }
    if (patch.transitionMs !== undefined) {
      target.transitionMs = normalizeTransitionMs(patch.transitionMs);
    }
    if ('environmentOverride' in patch) {
      const nextOverride = cloneDefinedOverride(patch.environmentOverride);
      if (nextOverride) {
        target.environmentOverride = nextOverride;
      } else {
        delete target.environmentOverride;
      }
    }
    if ('hingeAngles' in patch) {
      if (patch.hingeAngles !== undefined) {
        target.hingeAngles = { ...patch.hingeAngles };
      } else {
        delete target.hingeAngles;
      }
    }
    return true;
  }

  renameBookmark(id: string, name: string): void {
    const target = this.bookmarks.find((bm) => bm.id === id);
    if (target) {
      target.name = name;
    }
  }

  reorderBookmark(id: string, targetIndex: number): void {
    if (!Number.isFinite(targetIndex)) return;
    const fromIndex = this.bookmarks.findIndex((bm) => bm.id === id);
    if (fromIndex === -1) return;

    const clampedIndex = Math.max(0, Math.min(this.bookmarks.length - 1, Math.trunc(targetIndex)));
    if (fromIndex === clampedIndex) return;

    const activeId = this.activeIndex >= 0 ? this.bookmarks[this.activeIndex]?.id : undefined;
    const [moved] = this.bookmarks.splice(fromIndex, 1);
    this.bookmarks.splice(clampedIndex, 0, moved);

    if (activeId !== undefined) {
      this.activeIndex = this.bookmarks.findIndex((bm) => bm.id === activeId);
    }
    if (this.mode === 'play') {
      this.pause();
    } else if (this.transition && activeId !== undefined) {
      this.transition.targetIndex = this.activeIndex;
    }
  }

  deleteBookmark(id: string): boolean {
    const idx = this.bookmarks.findIndex((bm) => bm.id === id);
    if (idx === -1) return false;

    this.bookmarks.splice(idx, 1);
    if (this.bookmarks.length === 0) {
      this.activeIndex = -1;
      this.stop();
      return true;
    }

    if (idx < this.activeIndex) {
      this.activeIndex -= 1;
    } else if (idx === this.activeIndex) {
      this.activeIndex = Math.min(idx, this.bookmarks.length - 1);
    }

    if (this.mode !== 'idle') {
      this.pause();
    }
    return true;
  }

  getActiveIndex(): number {
    return this.activeIndex;
  }

  getSpeed(): PlaybackSpeed {
    return this.speed;
  }

  setSpeed(speed: PlaybackSpeed): void {
    if (speed === 0.5 || speed === 1 || speed === 2) {
      this.speed = speed;
    }
  }

  isPlaying(): boolean {
    return this.mode === 'play';
  }

  isFlying(): boolean {
    return this.mode !== 'idle';
  }

  flyToBookmark(
    id: string,
    currentCamera: CameraState,
    currentEnv: EnvironmentConfig,
    currentHingeAngles?: Record<string, number>,
  ): boolean {
    const idx = this.bookmarks.findIndex((bm) => bm.id === id);
    if (idx === -1) return false;

    const baseEnv = cloneEnvironment(currentEnv);
    const fromOverride = cloneDefinedOverride(this.transientEnv ?? undefined);
    const fromEnv = fromOverride ? { ...baseEnv, ...fromOverride } : cloneEnvironment(baseEnv);
    const baseHinges = cloneDefinedHingeAngles(currentHingeAngles);
    const fromHinges = cloneDefinedHingeAngles(this.transientHingeAngles) ?? baseHinges;

    this.mode = 'fly';
    this.playQueue = [];
    this.baseEnv = baseEnv;
    this.baseHingeAngles = baseHinges;
    this.beginSegment(idx, currentCamera, fromEnv, fromOverride, fromHinges);
    return true;
  }

  play(
    currentCamera: CameraState,
    currentEnv: EnvironmentConfig,
    currentHingeAngles?: Record<string, number>,
  ): boolean {
    const len = this.bookmarks.length;
    if (len === 0) return false;

    this.baseEnv = cloneEnvironment(currentEnv);
    const baseHinges = cloneDefinedHingeAngles(currentHingeAngles);
    this.baseHingeAngles = baseHinges;
    const activeTransient = cloneDefinedOverride(this.transientEnv ?? undefined);
    const activeTransientHinges = cloneDefinedHingeAngles(this.transientHingeAngles);
    let fromCamera = cloneCamera(currentCamera);
    let fromOverride = activeTransient;
    let fromHinges = activeTransientHinges ?? baseHinges;
    let fromEnv = fromOverride
      ? { ...this.baseEnv, ...fromOverride }
      : cloneEnvironment(this.baseEnv);

    const queue: number[] = [];
    if (len === 1) {
      queue.push(0);
    } else if (this.activeIndex < 0 || this.activeIndex >= len - 1) {
      const first = this.bookmarks[0];
      if (camerasRoughlyEqual(currentCamera, first.camera)) {
        fromCamera = cloneCamera(first.camera);
        fromOverride = activeTransient ?? cloneDefinedOverride(first.environmentOverride);
        fromHinges =
          activeTransientHinges ?? cloneDefinedHingeAngles(first.hingeAngles) ?? baseHinges;
        fromEnv = fromOverride
          ? { ...this.baseEnv, ...fromOverride }
          : cloneEnvironment(this.baseEnv);
        for (let i = 1; i < len; i++) queue.push(i);
      } else {
        for (let i = 0; i < len; i++) queue.push(i);
      }
    } else {
      const currentShot = this.bookmarks[this.activeIndex];
      if (camerasRoughlyEqual(currentCamera, currentShot.camera)) {
        fromCamera = cloneCamera(currentShot.camera);
        fromOverride = activeTransient ?? cloneDefinedOverride(currentShot.environmentOverride);
        fromHinges =
          activeTransientHinges ?? cloneDefinedHingeAngles(currentShot.hingeAngles) ?? baseHinges;
        fromEnv = fromOverride
          ? { ...this.baseEnv, ...fromOverride }
          : cloneEnvironment(this.baseEnv);
        for (let i = this.activeIndex + 1; i < len; i++) queue.push(i);
      } else {
        for (let i = this.activeIndex; i < len; i++) queue.push(i);
      }
    }

    const firstTarget = queue.shift();
    if (firstTarget === undefined) return false;

    this.mode = 'play';
    this.playQueue = queue;
    this.beginSegment(firstTarget, fromCamera, fromEnv, fromOverride, fromHinges);
    return true;
  }

  pause(): void {
    this.mode = 'idle';
    this.transition = null;
    this.playQueue = [];
    this.baseEnv = null;
    this.baseHingeAngles = undefined;
  }

  stop(): void {
    this.mode = 'idle';
    this.transition = null;
    this.playQueue = [];
    this.baseEnv = null;
    this.baseHingeAngles = undefined;
    this.clearTransientEnvironment();
    this.clearTransientHingeAngles();
  }

  interrupt(): void {
    this.mode = 'idle';
    this.transition = null;
    this.playQueue = [];
    this.baseEnv = null;
    this.baseHingeAngles = undefined;
  }

  stepNext(
    currentCamera: CameraState,
    currentEnv: EnvironmentConfig,
    currentHingeAngles?: Record<string, number>,
  ): boolean {
    const len = this.bookmarks.length;
    if (len === 0) return false;
    const nextIndex = this.activeIndex < 0 ? 0 : (this.activeIndex + 1) % len;
    return this.flyToBookmark(
      this.bookmarks[nextIndex].id,
      currentCamera,
      currentEnv,
      currentHingeAngles,
    );
  }

  stepPrev(
    currentCamera: CameraState,
    currentEnv: EnvironmentConfig,
    currentHingeAngles?: Record<string, number>,
  ): boolean {
    const len = this.bookmarks.length;
    if (len === 0) return false;
    const prevIndex = this.activeIndex < 0 ? len - 1 : (this.activeIndex - 1 + len) % len;
    return this.flyToBookmark(
      this.bookmarks[prevIndex].id,
      currentCamera,
      currentEnv,
      currentHingeAngles,
    );
  }

  tick(dtSec: number): SequencerFrameOutput | null {
    if (!Number.isFinite(dtSec) || dtSec <= 0) return null;
    if (this.mode === 'idle' || !this.transition) return null;

    let remainingMs = dtSec * 1000 * this.speed;
    let output: SequencerFrameOutput | null = null;
    const maxSteps = this.bookmarks.length + 2;

    for (let step = 0; step < maxSteps && this.transition; step++) {
      const tr = this.transition;
      if (tr.durationMs <= 0) {
        output = this.evaluateTransition(tr, 1);
        this.transientEnv = cloneEnvOverride(output.transientEnv);
        this.transientHingeAngles = cloneHingeAnglesNullable(output.transientHingeAngles);
        if (!this.advanceAfterSegment()) {
          this.mode = 'idle';
          this.transition = null;
          this.baseEnv = null;
          this.baseHingeAngles = undefined;
          return output;
        }
        continue;
      }

      const neededMs = Math.max(0, tr.durationMs - tr.elapsedMs);
      if (remainingMs < neededMs) {
        tr.elapsedMs += remainingMs;
        const progress = clamp01(tr.elapsedMs / tr.durationMs);
        output = this.evaluateTransition(tr, progress);
        this.transientEnv = cloneEnvOverride(output.transientEnv);
        this.transientHingeAngles = cloneHingeAnglesNullable(output.transientHingeAngles);
        return output;
      }

      remainingMs -= neededMs;
      tr.elapsedMs = tr.durationMs;
      output = this.evaluateTransition(tr, 1);
      this.transientEnv = cloneEnvOverride(output.transientEnv);
      this.transientHingeAngles = cloneHingeAnglesNullable(output.transientHingeAngles);

      if (!this.advanceAfterSegment()) {
        this.mode = 'idle';
        this.transition = null;
        this.baseEnv = null;
        this.baseHingeAngles = undefined;
        return output;
      }
      if (remainingMs <= 0) {
        return output;
      }
    }

    return output;
  }

  getTransientEnvironment(): Partial<EnvironmentConfig> | null {
    return cloneEnvOverride(this.transientEnv);
  }

  clearTransientEnvironment(): void {
    this.transientEnv = null;
  }

  getTransientHingeAngles(): Record<string, number> | null {
    return cloneHingeAnglesNullable(this.transientHingeAngles);
  }

  clearTransientHingeAngles(): void {
    this.transientHingeAngles = null;
  }

  serialize(): CameraBookmark[] {
    return this.bookmarks.map(cloneBookmark);
  }

  hydrate(bookmarks: CameraBookmark[]): void {
    this.stop();
    this.bookmarks = [];
    this.activeIndex = -1;
    for (const bm of bookmarks) {
      this.addBookmark(bm);
    }
  }

  private beginSegment(
    targetIndex: number,
    fromCamera: CameraState,
    fromEnv: EnvironmentConfig,
    fromOverride: EnvironmentOverride | undefined,
    fromHingeAngles: Record<string, number> | undefined,
  ): void {
    const target = this.bookmarks[targetIndex];
    const base = this.baseEnv ?? fromEnv;
    const toOverride = cloneDefinedOverride(target.environmentOverride);
    const toEnv = toOverride ? { ...base, ...toOverride } : cloneEnvironment(base);

    this.activeIndex = targetIndex;
    this.transition = {
      targetIndex,
      fromCamera: cloneCamera(fromCamera),
      toCamera: cloneCamera(target.camera),
      fromEnv: cloneEnvironment(fromEnv),
      toEnv,
      fromOverride: cloneDefinedOverride(fromOverride),
      toOverride,
      fromHingeAngles: cloneDefinedHingeAngles(fromHingeAngles),
      toHingeAngles: cloneDefinedHingeAngles(target.hingeAngles),
      baseHingeAngles: cloneDefinedHingeAngles(this.baseHingeAngles),
      elapsedMs: 0,
      durationMs: target.transitionMs,
    };
  }

  private advanceAfterSegment(): boolean {
    if (this.mode !== 'play' || this.playQueue.length === 0 || !this.transition) {
      return false;
    }
    const prev = this.transition;
    const nextIndex = this.playQueue.shift()!;
    this.beginSegment(
      nextIndex,
      prev.toCamera,
      prev.toEnv,
      prev.toOverride,
      prev.toHingeAngles,
    );
    return true;
  }

  private evaluateTransition(tr: ActiveTransition, progress: number): SequencerFrameOutput {
    const clampedProgress = clamp01(progress);
    const eased = cubicInOut(clampedProgress);
    return {
      camera: interpolateCamera(tr.fromCamera, tr.toCamera, eased),
      transientEnv: interpolateEnvironment(
        tr.fromEnv,
        tr.toEnv,
        tr.fromOverride,
        tr.toOverride,
        eased,
      ),
      transientHingeAngles: interpolateHingeAngles(
        tr.fromHingeAngles,
        tr.toHingeAngles,
        tr.baseHingeAngles,
        eased,
      ),
      activeIndex: tr.targetIndex,
      progress: clampedProgress,
    };
  }

  private hasId(id: string): boolean {
    return this.bookmarks.some((bm) => bm.id === id);
  }

  private allocateUniqueId(preferred?: string): string {
    if (typeof preferred === 'string' && preferred.trim().length > 0) {
      const base = preferred.trim();
      if (!this.hasId(base)) return base;
      let suffix = 2;
      while (this.hasId(`${base}-${suffix}`)) {
        suffix += 1;
      }
      return `${base}-${suffix}`;
    }

    let candidate = `bookmark-${this.nextIdCounter++}`;
    while (this.hasId(candidate)) {
      candidate = `bookmark-${this.nextIdCounter++}`;
    }
    return candidate;
  }
}
