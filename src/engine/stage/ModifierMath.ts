import type { StrokePoint } from '../core/types';

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function normalizeModifierHexColor(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return fallback;
  return trimmed.toLowerCase();
}

function hashStringFNV1a(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mixSignedUnit(seed: number, step: number, index: number, axis: number): number {
  let h = (seed ^ Math.imul(step + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(index + 1, 0xc2b2ae35) ^ Math.imul(axis + 11, 0x27d4eb2f)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return (h / 0xffffffff) * 2 - 1;
}

export function applyLineBoilToStrokePoints(
  points: StrokePoint[],
  strokeId: string,
  timeSec: number,
  amplitude: number,
  speedFps: number,
  preserveZ = false,
): StrokePoint[] {
  if (points.length === 0) return [];
  const safeAmp = Number.isFinite(amplitude) && amplitude > 0 ? amplitude : 0;
  if (safeAmp === 0) {
    return points.map((pt) => ({
      position: [pt.position[0], pt.position[1], pt.position[2]],
      normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    }));
  }

  const safeSpeed = Number.isFinite(speedFps) && speedFps > 0 ? speedFps : 10;
  const safeTime = Number.isFinite(timeSec) ? timeSec : 0;
  const step = Math.floor(safeTime * safeSpeed);
  const seed = hashStringFNV1a(strokeId);

  return points.map((pt, i) => {
    const dx = mixSignedUnit(seed, step, i, 0) * safeAmp;
    const dy = mixSignedUnit(seed, step, i, 1) * safeAmp;
    const dz = preserveZ ? 0 : mixSignedUnit(seed, step, i, 2) * safeAmp;
    return {
      position: [pt.position[0] + dx, pt.position[1] + dy, preserveZ ? pt.position[2] : pt.position[2] + dz],
      normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    };
  });
}

export function computeBuildOnDrawCount(totalIndexCount: number, progress: number): number {
  if (!Number.isFinite(totalIndexCount) || totalIndexCount <= 0) {
    return 0;
  }
  const p = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 1;
  const totalTriangles = Math.floor(Math.floor(totalIndexCount) / 3);
  if (totalTriangles <= 0 || p <= 0) {
    return 0;
  }
  if (p >= 1) {
    return totalTriangles * 3;
  }
  return Math.floor(totalTriangles * p) * 3;
}
