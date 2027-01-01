import type { StrokeData, StrokePoint, Vec3 } from '../core/types';

const MIN_VEC_LEN_SQ = 1e-12;
const MIN_STROKE_SIZE = 0.005;
const MAX_STROKE_SIZE = 2.0;
const MIN_PRESSURE = 0.05;
const MAX_PRESSURE = 1.0;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clonePoint(pt: StrokePoint): StrokePoint {
  return {
    position: [pt.position[0], pt.position[1], pt.position[2]],
    normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
    pressure: clamp(pt.pressure, MIN_PRESSURE, MAX_PRESSURE),
    tilt: [pt.tilt[0], pt.tilt[1]],
    t: pt.t,
  };
}

function normalizeVec3(v: Vec3): Vec3 {
  const lenSq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  if (lenSq > MIN_VEC_LEN_SQ) {
    const invLen = 1 / Math.sqrt(lenSq);
    return [v[0] * invLen, v[1] * invLen, v[2] * invLen];
  }
  return [0, 1, 0];
}

function computeArcLengthT(points: StrokePoint[]): number[] {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) return [0];

  const cumulative = new Array<number>(n);
  cumulative[0] = 0;
  let total = 0;
  for (let i = 1; i < n; i++) {
    const a = points[i - 1].position;
    const b = points[i].position;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    cumulative[i] = total;
  }

  if (total > 1e-12) {
    for (let i = 0; i < n; i++) {
      cumulative[i] /= total;
    }
  } else {
    const denom = n - 1;
    for (let i = 0; i < n; i++) {
      cumulative[i] = i / denom;
    }
  }
  cumulative[0] = 0;
  cumulative[n - 1] = 1;
  return cumulative;
}

function assignArcLengthT(points: StrokePoint[]): StrokePoint[] {
  const ts = computeArcLengthT(points);
  for (let i = 0; i < points.length; i++) {
    points[i].t = ts[i];
  }
  return points;
}

function pointToSegmentDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const apx = p[0] - a[0];
  const apy = p[1] - a[1];
  const apz = p[2] - a[2];
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq <= MIN_VEC_LEN_SQ) {
    return Math.hypot(apx, apy, apz);
  }
  const t = Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq));
  const dx = p[0] - (a[0] + t * abx);
  const dy = p[1] - (a[1] + t * aby);
  const dz = p[2] - (a[2] + t * abz);
  return Math.hypot(dx, dy, dz);
}

/**
 * Endpoint-preserving Laplacian smoothing for 3D strokes.
 * Preserves first/last points exactly, clamps pressure, and optionally locks Z for canvas strokes.
 */
export function smoothStrokePoints(
  points: StrokePoint[],
  iterations = 2,
  weight = 0.5,
  preserveZ = false,
): StrokePoint[] {
  if (points.length <= 2) {
    return points.map(clonePoint);
  }

  const iters = Math.max(1, Math.min(20, Math.round(Number.isFinite(iterations) ? iterations : 2)));
  const w = clamp(Number.isFinite(weight) ? weight : 0.5, 0, 1);
  if (w <= 0) {
    return points.map(clonePoint);
  }

  let current = points.map(clonePoint);
  const n = current.length;

  for (let iter = 0; iter < iters; iter++) {
    const next = new Array<StrokePoint>(n);
    next[0] = clonePoint(current[0]);
    next[n - 1] = clonePoint(current[n - 1]);

    for (let i = 1; i < n - 1; i++) {
      const prev = current[i - 1];
      const curr = current[i];
      const after = current[i + 1];

      const avgX = 0.5 * (prev.position[0] + after.position[0]);
      const avgY = 0.5 * (prev.position[1] + after.position[1]);
      const avgZ = 0.5 * (prev.position[2] + after.position[2]);

      const px = curr.position[0] + (avgX - curr.position[0]) * w;
      const py = curr.position[1] + (avgY - curr.position[1]) * w;
      const pz = preserveZ ? points[i].position[2] : curr.position[2] + (avgZ - curr.position[2]) * w;

      const nx = curr.normal[0] + (0.5 * (prev.normal[0] + after.normal[0]) - curr.normal[0]) * w;
      const ny = curr.normal[1] + (0.5 * (prev.normal[1] + after.normal[1]) - curr.normal[1]) * w;
      const nz = curr.normal[2] + (0.5 * (prev.normal[2] + after.normal[2]) - curr.normal[2]) * w;

      next[i] = {
        position: [px, py, pz],
        normal: preserveZ ? [curr.normal[0], curr.normal[1], curr.normal[2]] : normalizeVec3([nx, ny, nz]),
        pressure: clamp(curr.pressure, MIN_PRESSURE, MAX_PRESSURE),
        tilt: [curr.tilt[0], curr.tilt[1]],
        t: curr.t,
      };
    }

    current = next;
  }

  return assignArcLengthT(current);
}

/**
 * Iterative 3D Ramer-Douglas-Peucker simplification preserving exact start/end points
 * and always keeping at least 2 points.
 */
export function simplifyStrokePoints(
  points: StrokePoint[],
  tolerance = 0.02,
  preserveDynamics = false,
): StrokePoint[] {
  const n = points.length;
  if (n <= 2) {
    return points.map(clonePoint);
  }

  const tol = Number.isFinite(tolerance) && tolerance >= 0 ? tolerance : 0.02;
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;

  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;

    let maxDist = -1;
    let maxIdx = -1;
    const a = points[start].position;
    const b = points[end].position;

    for (let i = start + 1; i < end; i++) {
      let dist = pointToSegmentDistance(points[i].position, a, b);
      if (preserveDynamics) {
        const from = points[start];
        const to = points[end];
        const sample = points[i];
        const fraction = to.t > from.t ? (sample.t - from.t) / (to.t - from.t) : (i - start) / (end - start);
        const deviation = (value: number, low: number, high: number) =>
          Math.abs(value - low - fraction * (high - low));
        dist = Math.max(
          dist,
          tol * deviation(sample.pressure, from.pressure, to.pressure) / 0.04,
          tol * deviation(sample.tilt[0], from.tilt[0], to.tilt[0]) / 4,
          tol * deviation(sample.tilt[1], from.tilt[1], to.tilt[1]) / 4,
        );
      }
      if (dist > maxDist) {
        maxDist = dist;
        maxIdx = i;
      }
    }

    if (maxIdx !== -1 && maxDist > tol) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const result: StrokePoint[] = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) {
      result.push(clonePoint(points[i]));
    }
  }

  return assignArcLengthT(result);
}

/**
 * Scales a stroke's thickness cleanly within [0.005, 2.0].
 */
export function scaleStrokeThickness(stroke: StrokeData, factor: number): StrokeData {
  const cloned: StrokeData = {
    id: stroke.id,
    groupId: stroke.groupId,
    guideId: stroke.guideId,
    ...(stroke.canvasId !== undefined ? { canvasId: stroke.canvasId } : {}),
    ...(stroke.canvasLayerId !== undefined ? { canvasLayerId: stroke.canvasLayerId } : {}),
    ...(stroke.frameIndex !== undefined ? { frameIndex: stroke.frameIndex } : {}),
    brushId: stroke.brushId,
    ...(stroke.dimensionMode !== undefined ? { dimensionMode: stroke.dimensionMode } : {}),
    size: stroke.size,
    material: { ...stroke.material },
    points: stroke.points.map(clonePoint),
  };

  if (!Number.isFinite(factor) || factor <= 0) {
    return cloned;
  }

  cloned.size = clamp(stroke.size * factor, MIN_STROKE_SIZE, MAX_STROKE_SIZE);
  return cloned;
}

/**
 * Samples up to `maxHandles` evenly spaced 3D control handles along a stroke (always including endpoints).
 */
export function sampleCurveControlHandles(
  points: StrokePoint[],
  maxHandles = 9,
): Array<{ pointIndex: number; position: Vec3 }> {
  const n = points.length;
  if (n === 0) return [];
  if (n === 1) {
    return [{ pointIndex: 0, position: [points[0].position[0], points[0].position[1], points[0].position[2]] }];
  }

  const cap = Math.max(2, Math.round(Number.isFinite(maxHandles) ? maxHandles : 9));
  if (n <= cap) {
    return points.map((pt, idx) => ({
      pointIndex: idx,
      position: [pt.position[0], pt.position[1], pt.position[2]],
    }));
  }

  const handles: Array<{ pointIndex: number; position: Vec3 }> = [];
  const seen = new Set<number>();
  for (let k = 0; k < cap; k++) {
    const idx = Math.round((k * (n - 1)) / (cap - 1));
    if (seen.has(idx)) continue;
    seen.add(idx);
    const p = points[idx].position;
    handles.push({ pointIndex: idx, position: [p[0], p[1], p[2]] });
  }
  return handles;
}

/**
 * Smooth Gaussian arc-length deformation peaking at `handleIndex`.
 */
export function deformStrokeAroundHandle(
  points: StrokePoint[],
  handleIndex: number,
  worldDelta: Vec3,
  influenceFraction = 0.35,
  preserveZ = false,
): StrokePoint[] {
  if (points.length === 0) return [];
  if (
    !Number.isFinite(worldDelta[0]) ||
    !Number.isFinite(worldDelta[1]) ||
    !Number.isFinite(worldDelta[2])
  ) {
    return points.map(clonePoint);
  }

  const n = points.length;
  const clampedHandle = Math.max(0, Math.min(n - 1, Math.round(handleIndex)));
  const sigma = Math.max(1e-4, Number.isFinite(influenceFraction) && influenceFraction > 0 ? influenceFraction : 0.35);
  const ts = computeArcLengthT(points);
  const t0 = ts[clampedHandle];

  const out = points.map((pt, i) => {
    const d = (ts[i] - t0) / sigma;
    const w = Math.exp(-0.5 * d * d);
    const cloned = clonePoint(pt);
    cloned.position[0] += worldDelta[0] * w;
    cloned.position[1] += worldDelta[1] * w;
    if (!preserveZ) {
      cloned.position[2] += worldDelta[2] * w;
    }
    return cloned;
  });

  return assignArcLengthT(out);
}
