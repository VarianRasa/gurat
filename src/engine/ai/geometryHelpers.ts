import type { CanvasPlaneData, StrokePoint, Vec3 } from '../core/types';
import { AI_LIMITS } from './validators';

export type ShapeKind3D =
  | 'line'
  | 'rectangle'
  | 'circle'
  | 'ellipse'
  | 'arc'
  | 'polygon'
  | 'star'
  | 'helix'
  | 'spiral';

export interface ShapeSpec {
  kind: ShapeKind3D;
  center?: Vec3;
  start?: Vec3;
  end?: Vec3;
  normal?: Vec3;
  tangent?: Vec3;
  width?: number;
  height?: number;
  radius?: number;
  radiusX?: number;
  radiusY?: number;
  innerRadius?: number;
  sides?: number;
  segments?: number;
  startAngle?: number;
  endAngle?: number;
  turns?: number;
  pitch?: number;
}

const EPS = 1e-8;

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalize(v: Vec3, fallback: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < EPS) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function rotateAroundAxis(v: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const k = normalize(axis, [1, 0, 0]);
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const kCrossV = cross(k, v);
  const kDotV = dot(k, v);
  return [
    v[0] * c + kCrossV[0] * s + k[0] * kDotV * (1 - c),
    v[1] * c + kCrossV[1] * s + k[1] * kDotV * (1 - c),
    v[2] * c + kCrossV[2] * s + k[2] * kDotV * (1 - c),
  ];
}

/** Applies Three.js intrinsic XYZ Euler rotation (Rx * Ry * Rz) to vector v. */
function applyEulerXYZ(v: Vec3, euler: Vec3): Vec3 {
  const [rx, ry, rz] = euler;
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const x1 = v[0] * cz - v[1] * sz;
  const y1 = v[0] * sz + v[1] * cz;
  const z1 = v[2];

  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  return [x2, y2 * cx - z2 * sx, y2 * sx + z2 * cx];
}

function buildBasis(normal?: Vec3, tangent?: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const n = normalize(normal ?? [0, 0, 1], [0, 0, 1]);
  const seed =
    tangent !== undefined
      ? tangent
      : Math.abs(n[1]) < 0.9
        ? ([0, 1, 0] as Vec3)
        : ([1, 0, 0] as Vec3);
  const projected = sub(seed, scale(n, dot(seed, n)));
  const u = normalize(
    tangent !== undefined ? projected : cross(seed, n),
    Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0],
  );
  const v = normalize(cross(n, u), [0, 1, 0]);
  return { u, v, n };
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Samples a smooth Catmull-Rom polyline through control points. */
export function sampleSmoothPolyline(
  points: Vec3[],
  samplesPerSeg: number,
  closed = false,
): Vec3[] {
  if (points.length < 2) return points.map((p) => [p[0], p[1], p[2]]);
  const steps = Math.max(1, Math.min(32, Math.floor(samplesPerSeg)));
  if (points.length === 2) {
    const out: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      out.push([
        points[0][0] + (points[1][0] - points[0][0]) * t,
        points[0][1] + (points[1][1] - points[0][1]) * t,
        points[0][2] + (points[1][2] - points[0][2]) * t,
      ]);
    }
    return out;
  }

  const n = points.length;
  const segCount = closed ? n : n - 1;
  const out: Vec3[] = [];

  for (let i = 0; i < segCount; i++) {
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const p1 = points[i % n];
    const p2 = points[(i + 1) % n];
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];

    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      out.push([
        catmullRom(p0[0], p1[0], p2[0], p3[0], t),
        catmullRom(p0[1], p1[1], p2[1], p3[1], t),
        catmullRom(p0[2], p1[2], p2[2], p3[2], t),
      ]);
    }
  }
  const endPt = closed ? points[0] : points[n - 1];
  out.push([endPt[0], endPt[1], endPt[2]]);
  return out;
}

/** Generates finite 3D polyline vertices for supported shape primitives. */
export function generateShapePolyline(spec: ShapeSpec): Vec3[] {
  const center: Vec3 = spec.center ?? [0, 0, 0];
  const { u, v, n } = buildBasis(spec.normal, spec.tangent);
  const maxSegs = AI_LIMITS.MAX_POINTS_PER_STROKE - 1;
  const pointOnPlane = (x: number, y: number, z = 0): Vec3 =>
    add(add(add(center, scale(u, x)), scale(v, y)), scale(n, z));

  switch (spec.kind) {
    case 'line': {
      const safeW = Number.isFinite(spec.width) ? clamp(spec.width!, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const a: Vec3 = spec.start ?? sub(center, scale(u, safeW * 0.5));
      const b: Vec3 = spec.end ?? add(center, scale(u, safeW * 0.5));
      const segs = clamp(Math.floor(spec.segments ?? 1), 1, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        pts.push([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ]);
      }
      return pts;
    }
    case 'rectangle': {
      const rawW = spec.width ?? (spec.radius !== undefined ? spec.radius * 2 : 1);
      const rawH = spec.height ?? (spec.radius !== undefined ? spec.radius * 2 : 1);
      const hw = (Number.isFinite(rawW) ? clamp(rawW, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1) * 0.5;
      const hh = (Number.isFinite(rawH) ? clamp(rawH, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1) * 0.5;
      const c0 = pointOnPlane(-hw, -hh);
      return [
        c0,
        pointOnPlane(hw, -hh),
        pointOnPlane(hw, hh),
        pointOnPlane(-hw, hh),
        [c0[0], c0[1], c0[2]],
      ];
    }
    case 'circle': {
      const rawR = spec.radius ?? 1;
      const r = Number.isFinite(rawR) ? clamp(rawR, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const segs = clamp(Math.floor(spec.segments ?? 32), 6, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i < segs; i++) {
        const angle = (i / segs) * Math.PI * 2;
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r));
      }
      pts.push([pts[0][0], pts[0][1], pts[0][2]]);
      return pts;
    }
    case 'ellipse': {
      const rawRx =
        spec.radiusX ?? (spec.width !== undefined ? spec.width * 0.5 : undefined) ?? spec.radius ?? 1.5;
      const rawRy =
        spec.radiusY ?? (spec.height !== undefined ? spec.height * 0.5 : undefined) ?? spec.radius ?? 1;
      const rx = Number.isFinite(rawRx) ? clamp(rawRx, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1.5;
      const ry = Number.isFinite(rawRy) ? clamp(rawRy, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const segs = clamp(Math.floor(spec.segments ?? 32), 6, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i < segs; i++) {
        const angle = (i / segs) * Math.PI * 2;
        pts.push(pointOnPlane(Math.cos(angle) * rx, Math.sin(angle) * ry));
      }
      pts.push([pts[0][0], pts[0][1], pts[0][2]]);
      return pts;
    }
    case 'arc': {
      const rawR = spec.radius ?? 1;
      const r = Number.isFinite(rawR) ? clamp(rawR, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const rawA0 = spec.startAngle ?? 0;
      const rawA1 = spec.endAngle ?? Math.PI;
      const a0 = Number.isFinite(rawA0) ? clamp(rawA0, -Math.PI * 64, Math.PI * 64) : 0;
      const a1 = Number.isFinite(rawA1) ? clamp(rawA1, -Math.PI * 64, Math.PI * 64) : Math.PI;
      const segs = clamp(Math.floor(spec.segments ?? 24), 2, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i <= segs; i++) {
        const angle = a0 + (a1 - a0) * (i / segs);
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r));
      }
      return pts;
    }
    case 'polygon': {
      const sides = clamp(Math.floor(spec.sides ?? 6), 3, 64);
      const rawR = spec.radius ?? 1;
      const r = Number.isFinite(rawR) ? clamp(rawR, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const rawStart = spec.startAngle ?? 0;
      const startAngle = Number.isFinite(rawStart) ? clamp(rawStart, -Math.PI * 64, Math.PI * 64) : 0;
      const pts: Vec3[] = [];
      for (let i = 0; i < sides; i++) {
        const angle = startAngle + (i / sides) * Math.PI * 2;
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r));
      }
      pts.push([pts[0][0], pts[0][1], pts[0][2]]);
      return pts;
    }
    case 'star': {
      const points = clamp(Math.floor(spec.sides ?? 5), 3, 32);
      const rawOuter = spec.radius ?? 1;
      const outer = Number.isFinite(rawOuter) ? clamp(rawOuter, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const rawInner = spec.innerRadius ?? outer * 0.45;
      const inner = Number.isFinite(rawInner) ? clamp(rawInner, 0, AI_LIMITS.MAX_COORD_ABS) : outer * 0.45;
      const rawStart = spec.startAngle ?? Math.PI / 2;
      const startAngle = Number.isFinite(rawStart) ? clamp(rawStart, -Math.PI * 64, Math.PI * 64) : Math.PI / 2;
      const total = points * 2;
      const pts: Vec3[] = [];
      for (let i = 0; i < total; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const angle = startAngle + (i / total) * Math.PI * 2;
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r));
      }
      pts.push([pts[0][0], pts[0][1], pts[0][2]]);
      return pts;
    }
    case 'helix': {
      const rawR = spec.radius ?? 1;
      const r = Number.isFinite(rawR) ? clamp(rawR, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1;
      const rawTurns = spec.turns ?? 2;
      const turns = Number.isFinite(rawTurns) ? clamp(rawTurns, 0.1, 32) : 2;
      const rawPitch = spec.pitch ?? 1;
      const clampedPitch = Number.isFinite(rawPitch) ? clamp(rawPitch, -1000, 1000) : 1;
      const rawHeight = spec.height !== undefined ? spec.height : clampedPitch * turns;
      const totalHeight = Number.isFinite(rawHeight)
        ? clamp(rawHeight, -AI_LIMITS.MAX_COORD_ABS, AI_LIMITS.MAX_COORD_ABS)
        : clampedPitch * turns;
      const segs = clamp(Math.floor(spec.segments ?? 48), 8, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const angle = t * turns * Math.PI * 2;
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r, t * totalHeight));
      }
      return pts;
    }
    case 'spiral': {
      const rawOuter = spec.radius ?? 1.5;
      const outer = Number.isFinite(rawOuter) ? clamp(rawOuter, 0.001, AI_LIMITS.MAX_COORD_ABS) : 1.5;
      const rawInner = spec.innerRadius ?? 0.05;
      const inner = Number.isFinite(rawInner) ? clamp(rawInner, 0, AI_LIMITS.MAX_COORD_ABS) : 0.05;
      const rawTurns = spec.turns ?? 2.5;
      const turns = Number.isFinite(rawTurns) ? clamp(rawTurns, 0.1, 32) : 2.5;
      const rawRise = spec.height ?? 0;
      const rise = Number.isFinite(rawRise) ? clamp(rawRise, -AI_LIMITS.MAX_COORD_ABS, AI_LIMITS.MAX_COORD_ABS) : 0;
      const segs = clamp(Math.floor(spec.segments ?? 48), 8, maxSegs);
      const pts: Vec3[] = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const angle = t * turns * Math.PI * 2;
        const r = inner + (outer - inner) * t;
        pts.push(pointOnPlane(Math.cos(angle) * r, Math.sin(angle) * r, t * rise));
      }
      return pts;
    }
  }
}

/**
 * Projects normalized canvas UV coordinates (u in [0, 1], v in [0, 1]) onto world space,
 * matching CanvasPlaneManager's XYZ Euler rotation, scale, position, and optional hinge.
 */
export function project2DToPlane(
  u: number,
  v: number,
  plane: CanvasPlaneData,
): { position: Vec3; normal: Vec3 } {
  let local: Vec3 = [(u - 0.5) * plane.width, (v - 0.5) * plane.height, 0];
  let localNormal: Vec3 = [0, 0, 1];

  const hinge = plane.hinge;
  if (hinge && hinge.enabled && Number.isFinite(hinge.angle)) {
    const clampedAngle = clamp(hinge.angle, -Math.PI, Math.PI);
    const relative = sub(local, hinge.pivot);
    local = add(rotateAroundAxis(relative, hinge.axis, clampedAngle), hinge.pivot);
    localNormal = rotateAroundAxis(localNormal, hinge.axis, clampedAngle);
  }

  const sx = Number.isFinite(plane.scale[0]) && plane.scale[0] !== 0 ? plane.scale[0] : 1;
  const sy = Number.isFinite(plane.scale[1]) && plane.scale[1] !== 0 ? plane.scale[1] : 1;
  const sz = Number.isFinite(plane.scale[2]) && plane.scale[2] !== 0 ? plane.scale[2] : 1;

  const scaledPos: Vec3 = [local[0] * sx, local[1] * sy, local[2] * sz];
  const worldPos = add(applyEulerXYZ(scaledPos, plane.rotation), plane.position);

  const invScaledNormal: Vec3 = [localNormal[0] / sx, localNormal[1] / sy, localNormal[2] / sz];
  const worldNormal = normalize(applyEulerXYZ(invScaledNormal, plane.rotation), [0, 0, 1]);

  return { position: worldPos, normal: worldNormal };
}

/** Converts world polyline positions into StrokePoint records with smooth start/end pressure taper. */
export function buildStrokePointsWithTaper(
  positions: Vec3[],
  opts: {
    normal?: Vec3;
    basePressure?: number;
    taperStart?: number;
    taperEnd?: number;
  } = {},
): StrokePoint[] {
  const count = positions.length;
  if (count === 0) return [];
  const normal = normalize(opts.normal ?? [0, 0, 1], [0, 0, 1]);
  const basePressure = clamp(opts.basePressure ?? 0.85, 0.05, 1);
  const taperStart = clamp(opts.taperStart ?? 0.12, 0, 0.5);
  const taperEnd = clamp(opts.taperEnd ?? 0.12, 0, 0.5);

  const lengths: number[] = [0];
  let totalLen = 0;
  for (let i = 1; i < count; i++) {
    totalLen += Math.hypot(
      positions[i][0] - positions[i - 1][0],
      positions[i][1] - positions[i - 1][1],
      positions[i][2] - positions[i - 1][2],
    );
    lengths.push(totalLen);
  }

  return positions.map((pos, i) => {
    const t =
      count === 1 ? 0 : totalLen > EPS ? lengths[i] / totalLen : i / (count - 1);
    let factor = 1;
    if (taperStart > 0 && t < taperStart) {
      factor = Math.min(factor, 0.15 + 0.85 * (t / taperStart));
    }
    if (taperEnd > 0 && t > 1 - taperEnd) {
      factor = Math.min(factor, 0.15 + 0.85 * ((1 - t) / taperEnd));
    }
    return {
      position: [pos[0], pos[1], pos[2]],
      normal: [normal[0], normal[1], normal[2]],
      pressure: clamp(basePressure * factor, 0.05, 1),
      tilt: [0, 0],
      t,
    };
  });
}
