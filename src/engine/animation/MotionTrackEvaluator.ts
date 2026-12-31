import type {
  AnimationConfig,
  MotionEasing,
  MotionKeyframe,
  MotionTrackData,
  Vec3,
} from '../core/types';

export interface EvaluatedMotionPose {
  visible: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  opacity: number;
  hasMotion: boolean;
}

export const VALID_MOTION_EASINGS: ReadonlySet<MotionEasing> = new Set<MotionEasing>([
  'linear',
  'ease-in-out',
  'ease-in',
  'ease-out',
  'step',
]);

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function createIdentityMotionPose(): EvaluatedMotionPose {
  return {
    visible: true,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    opacity: 1,
    hasMotion: false,
  };
}

export function createDefaultMotionKeyframe(frame: number): MotionKeyframe {
  return {
    frame: Math.max(0, Math.min(239, Math.round(Number.isFinite(frame) ? frame : 0))),
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    opacity: 1,
    easing: 'ease-in-out',
  };
}

export function createDefaultMotionTrack(groupId: string): MotionTrackData {
  return {
    groupId,
    enabled: true,
    keyframes: [],
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function round4(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

function sanitizeVec3(raw: unknown, fallback: Vec3, min = -200, max = 200): Vec3 {
  if (!Array.isArray(raw) || raw.length !== 3) return [...fallback] as Vec3;
  return [
    round4(clamp(Number(raw[0]), min, max), fallback[0]),
    round4(clamp(Number(raw[1]), min, max), fallback[1]),
    round4(clamp(Number(raw[2]), min, max), fallback[2]),
  ];
}

export function sanitizeMotionKeyframe(raw: unknown, maxFrame = 239): MotionKeyframe | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const frameNum = Number(obj.frame);
  if (!Number.isFinite(frameNum)) return null;
  const frame = Math.max(0, Math.min(maxFrame, Math.round(frameNum)));
  const easingRaw = typeof obj.easing === 'string' ? obj.easing : 'ease-in-out';
  const easing: MotionEasing = VALID_MOTION_EASINGS.has(easingRaw as MotionEasing)
    ? (easingRaw as MotionEasing)
    : 'ease-in-out';
  const opRaw = Number(obj.opacity);
  const opacity = Number.isFinite(opRaw) ? round4(clamp(opRaw, 0, 1), 1) : 1;

  return {
    frame,
    position: sanitizeVec3(obj.position, [0, 0, 0], -500, 500),
    rotation: sanitizeVec3(obj.rotation, [0, 0, 0], -Math.PI * 8, Math.PI * 8),
    scale: sanitizeVec3(obj.scale, [1, 1, 1], 0.05, 20),
    opacity,
    easing,
  };
}

export function normalizeMotionTrack(raw: unknown, maxFrame = 239): MotionTrackData | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const groupId = typeof obj.groupId === 'string' ? obj.groupId.trim() : '';
  if (!groupId || FORBIDDEN_KEYS.has(groupId)) return null;

  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;
  const startRaw = obj.startFrame !== undefined ? Number(obj.startFrame) : undefined;
  const endRaw = obj.endFrame !== undefined ? Number(obj.endFrame) : undefined;
  let startFrame =
    startRaw !== undefined && Number.isFinite(startRaw)
      ? Math.max(0, Math.min(maxFrame, Math.round(startRaw)))
      : undefined;
  let endFrame =
    endRaw !== undefined && Number.isFinite(endRaw)
      ? Math.max(0, Math.min(maxFrame, Math.round(endRaw)))
      : undefined;
  if (startFrame !== undefined && endFrame !== undefined && startFrame > endFrame) {
    const tmp = startFrame;
    startFrame = endFrame;
    endFrame = tmp;
  }

  const byFrame = new Map<number, MotionKeyframe>();
  if (Array.isArray(obj.keyframes)) {
    for (const item of obj.keyframes) {
      const kf = sanitizeMotionKeyframe(item, maxFrame);
      if (kf) byFrame.set(kf.frame, kf);
    }
  }
  const keyframes = Array.from(byFrame.values()).sort((a, b) => a.frame - b.frame);

  return {
    groupId,
    enabled,
    ...(startFrame !== undefined ? { startFrame } : {}),
    ...(endFrame !== undefined ? { endFrame } : {}),
    keyframes,
  };
}

export function normalizeMotionTracksRecord(
  raw: unknown,
  maxFrame = 239,
): Record<string, MotionTrackData> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: Record<string, MotionTrackData> = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const track = normalizeMotionTrack(
      typeof val === 'object' && val !== null ? { ...(val as object), groupId: key } : val,
      maxFrame,
    );
    if (
      track &&
      (track.keyframes.length > 0 ||
        track.startFrame !== undefined ||
        track.endFrame !== undefined ||
        !track.enabled)
    ) {
      out[key] = track;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export function applyMotionEasing(t: number, easing: MotionEasing): number {
  const x = clamp(t, 0, 1);
  switch (easing) {
    case 'linear':
      return x;
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - Math.pow(1 - x, 3);
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    case 'step':
      return x >= 1 ? 1 : 0;
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function isNonIdentityPose(pos: Vec3, rot: Vec3, scale: Vec3, opacity: number): boolean {
  const eps = 1e-5;
  return (
    Math.abs(pos[0]) > eps ||
    Math.abs(pos[1]) > eps ||
    Math.abs(pos[2]) > eps ||
    Math.abs(rot[0]) > eps ||
    Math.abs(rot[1]) > eps ||
    Math.abs(rot[2]) > eps ||
    Math.abs(scale[0] - 1) > eps ||
    Math.abs(scale[1] - 1) > eps ||
    Math.abs(scale[2] - 1) > eps ||
    Math.abs(opacity - 1) > eps
  );
}

/**
 * Evaluates a Group's MotionTrack at a given frame index (supports fractional frames for smooth sub-frame export).
 */
export function evaluateMotionTrackAtFrame(
  track: MotionTrackData | undefined | null,
  frame: number,
): EvaluatedMotionPose {
  if (!track || !track.enabled) {
    return createIdentityMotionPose();
  }

  const f = Number.isFinite(frame) ? frame : 0;
  if (track.startFrame !== undefined && f < track.startFrame) {
    return { ...createIdentityMotionPose(), visible: false, hasMotion: true };
  }
  if (track.endFrame !== undefined && f > track.endFrame) {
    return { ...createIdentityMotionPose(), visible: false, hasMotion: true };
  }

  const kfs = track.keyframes;
  if (!kfs || kfs.length === 0) {
    return createIdentityMotionPose();
  }

  if (kfs.length === 1 || f <= kfs[0].frame) {
    const first = kfs[0];
    return {
      visible: true,
      position: [...first.position] as Vec3,
      rotation: [...first.rotation] as Vec3,
      scale: [...first.scale] as Vec3,
      opacity: first.opacity,
      hasMotion: isNonIdentityPose(first.position, first.rotation, first.scale, first.opacity),
    };
  }

  const last = kfs[kfs.length - 1];
  if (f >= last.frame) {
    return {
      visible: true,
      position: [...last.position] as Vec3,
      rotation: [...last.rotation] as Vec3,
      scale: [...last.scale] as Vec3,
      opacity: last.opacity,
      hasMotion: isNonIdentityPose(last.position, last.rotation, last.scale, last.opacity),
    };
  }

  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i];
    const b = kfs[i + 1];
    if (f >= a.frame && f <= b.frame) {
      const span = b.frame - a.frame;
      const rawT = span > 0 ? (f - a.frame) / span : 0;
      const t = applyMotionEasing(rawT, a.easing);
      const position = lerpVec3(a.position, b.position, t);
      const rotation = lerpVec3(a.rotation, b.rotation, t);
      const scale = lerpVec3(a.scale, b.scale, t);
      const opacity = lerp(a.opacity, b.opacity, t);
      return {
        visible: true,
        position,
        rotation,
        scale,
        opacity,
        hasMotion: isNonIdentityPose(position, rotation, scale, opacity),
      };
    }
  }

  return createIdentityMotionPose();
}

export function upsertMotionKeyframe(
  track: MotionTrackData,
  keyframe: MotionKeyframe,
): MotionTrackData {
  const clean = sanitizeMotionKeyframe(keyframe);
  if (!clean) return track;
  const filtered = track.keyframes.filter((k) => k.frame !== clean.frame);
  filtered.push(clean);
  filtered.sort((a, b) => a.frame - b.frame);
  return {
    ...track,
    keyframes: filtered,
  };
}

export function removeMotionKeyframe(
  track: MotionTrackData,
  frame: number,
): MotionTrackData {
  const target = Math.round(frame);
  return {
    ...track,
    keyframes: track.keyframes.filter((k) => k.frame !== target),
  };
}

/**
 * Computes the combined set of populated frames across frame-by-frame artwork AND
 * multi-track keyframes / clip endpoints so playback & WebM export cover motion-track scenes.
 */
export function collectMotionActiveFrames(
  anim: AnimationConfig,
  artworkPopulatedFrames: readonly number[],
): number[] {
  const set = new Set<number>(artworkPopulatedFrames);
  const maxIdx = Math.max(0, anim.frameCount - 1);
  if (anim.tracks) {
    for (const track of Object.values(anim.tracks)) {
      if (!track || !track.enabled) continue;
      for (const kf of track.keyframes) {
        if (kf.frame >= 0 && kf.frame <= maxIdx) {
          set.add(kf.frame);
        }
      }
      if (track.startFrame !== undefined && track.startFrame >= 0 && track.startFrame <= maxIdx) {
        set.add(track.startFrame);
      }
      if (track.endFrame !== undefined && track.endFrame >= 0 && track.endFrame <= maxIdx) {
        set.add(track.endFrame);
      }
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}
