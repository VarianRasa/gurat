import * as THREE from 'three';
import type { FillPolygonData, StrokePoint, Vec3 } from '../core/types';
import { computePlaneBasis } from '../fills/FillGeometryBuilder';

export type LiquifyMode = 'push' | 'pinch' | 'comb';

export interface LiquifyBrushInput {
  mode: LiquifyMode;
  center: Vec3;
  delta: Vec3;
  radius: number;
  strength: number;
  invertPinch?: boolean;
}

const PINCH_SCALE = 0.5;
const COMB_SMOOTH_SCALE = 0.48;
const COMB_DRAG_SCALE = 0.35;
const MIN_PINCH_DIST = 1e-9;
const MIN_DET = 1e-12;
const CHANGE_EPS = 1e-9;
const CHANGE_EPS_SQ = CHANGE_EPS * CHANGE_EPS;

const _invMatrix = new THREE.Matrix4();
const _tmpVec = new THREE.Vector3();

function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function isFinitePoint2D(p: readonly [number, number]): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

function cloneStrokePoint(pt: StrokePoint): StrokePoint {
  return {
    position: [pt.position[0], pt.position[1], pt.position[2]],
    normal: [pt.normal[0], pt.normal[1], pt.normal[2]],
    pressure: pt.pressure,
    tilt: [pt.tilt[0], pt.tilt[1]],
    t: pt.t,
  };
}

function cloneFill(fill: FillPolygonData): FillPolygonData {
  return {
    id: fill.id,
    groupId: fill.groupId,
    guideId: fill.guideId,
    canvasId: fill.canvasId,
    canvasLayerId: fill.canvasLayerId,
    planeOrigin: [fill.planeOrigin[0], fill.planeOrigin[1], fill.planeOrigin[2]],
    planeNormal: [fill.planeNormal[0], fill.planeNormal[1], fill.planeNormal[2]],
    planeTangent: [fill.planeTangent[0], fill.planeTangent[1], fill.planeTangent[2]],
    contour: fill.contour.map(([u, v]) => [u, v] as [number, number]),
    ...(fill.holes
      ? { holes: fill.holes.map((hole) => hole.map(([u, v]) => [u, v] as [number, number])) }
      : {}),
    material: { ...fill.material },
  };
}

function resolveBrushStrength(brush: LiquifyBrushInput): number {
  if (
    !Number.isFinite(brush.radius) ||
    brush.radius <= 0 ||
    !Number.isFinite(brush.strength) ||
    brush.strength <= 0 ||
    !isFiniteVec3(brush.center) ||
    !isFiniteVec3(brush.delta)
  ) {
    return 0;
  }
  return Math.min(1, brush.strength);
}

export function liquifyFalloff(distance: number, radius: number): number {
  if (!Number.isFinite(distance) || !Number.isFinite(radius) || radius <= 0) {
    return 0;
  }
  const d = Math.max(0, distance);
  if (d >= radius) {
    return 0;
  }
  const q = d / radius;
  const inner = 1 - q * q;
  return inner * inner;
}

function deformPositions3D(
  positions: readonly Vec3[],
  brush: LiquifyBrushInput,
  strength: number,
  closed: boolean,
): { positions: Vec3[]; changed: boolean } {
  const n = positions.length;
  const out: Vec3[] = new Array(n);
  const [cx, cy, cz] = brush.center;
  const [dx, dy, dz] = brush.delta;
  const pinchSign = brush.invertPinch ? -1 : 1;
  let changed = false;

  for (let i = 0; i < n; i++) {
    const p = positions[i];
    if (!isFiniteVec3(p)) {
      out[i] = [p[0], p[1], p[2]];
      continue;
    }

    const toCenterX = cx - p[0];
    const toCenterY = cy - p[1];
    const toCenterZ = cz - p[2];
    const dist = Math.hypot(toCenterX, toCenterY, toCenterZ);
    const w = liquifyFalloff(dist, brush.radius) * strength;
    if (w <= 0) {
      out[i] = [p[0], p[1], p[2]];
      continue;
    }

    let ox = 0;
    let oy = 0;
    let oz = 0;

    if (brush.mode === 'push') {
      ox = dx * w;
      oy = dy * w;
      oz = dz * w;
    } else if (brush.mode === 'pinch') {
      if (dist > MIN_PINCH_DIST) {
        const factor = pinchSign * PINCH_SCALE * w;
        ox = toCenterX * factor;
        oy = toCenterY * factor;
        oz = toCenterZ * factor;
      }
    } else {
      // Comb: damped Jacobi Laplacian smoothing (< 0.5 avoids sign-flip oscillation)
      // combined with gentle drag-direction advection.
      const hasNeighbors = closed ? n >= 3 : i > 0 && i < n - 1;
      if (hasNeighbors) {
        const prev = positions[(i - 1 + n) % n];
        const next = positions[(i + 1) % n];
        if (isFiniteVec3(prev) && isFiniteVec3(next)) {
          const avgX = (prev[0] + next[0]) * 0.5;
          const avgY = (prev[1] + next[1]) * 0.5;
          const avgZ = (prev[2] + next[2]) * 0.5;
          const smoothW = COMB_SMOOTH_SCALE * w;
          ox = (avgX - p[0]) * smoothW;
          oy = (avgY - p[1]) * smoothW;
          oz = (avgZ - p[2]) * smoothW;
        }
      }
      const dragW = COMB_DRAG_SCALE * w;
      ox += dx * dragW;
      oy += dy * dragW;
      oz += dz * dragW;
    }

    const nx = p[0] + ox;
    const ny = p[1] + oy;
    const nz = p[2] + oz;
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      out[i] = [p[0], p[1], p[2]];
      continue;
    }

    const moveSq = ox * ox + oy * oy + oz * oz;
    if (moveSq > CHANGE_EPS_SQ) {
      changed = true;
    }
    out[i] = [nx, ny, nz];
  }

  return { positions: out, changed };
}

export function deformStrokePoints3D(
  points: readonly StrokePoint[],
  brush: LiquifyBrushInput,
): { points: StrokePoint[]; changed: boolean } {
  const outPoints = points.map(cloneStrokePoint);
  const strength = resolveBrushStrength(brush);
  if (strength <= 0 || outPoints.length === 0) {
    return { points: outPoints, changed: false };
  }

  const rawPositions = points.map((pt) => pt.position);
  const { positions, changed } = deformPositions3D(rawPositions, brush, strength, false);
  if (!changed) {
    return { points: outPoints, changed: false };
  }

  for (let i = 0; i < outPoints.length; i++) {
    outPoints[i].position = positions[i];
  }
  return { points: outPoints, changed: true };
}

export function deformFillContour3D(
  fill: FillPolygonData,
  brush: LiquifyBrushInput,
  worldMatrix?: THREE.Matrix4,
): { fill: FillPolygonData; changed: boolean } {
  const outFill = cloneFill(fill);
  const strength = resolveBrushStrength(brush);
  if (
    strength <= 0 ||
    !isFiniteVec3(fill.planeOrigin) ||
    !isFiniteVec3(fill.planeNormal) ||
    !isFiniteVec3(fill.planeTangent)
  ) {
    return { fill: outFill, changed: false };
  }

  let hasValidMatrix = false;
  if (worldMatrix) {
    const det = worldMatrix.determinant();
    if (!Number.isFinite(det) || Math.abs(det) < MIN_DET) {
      return { fill: outFill, changed: false };
    }
    _invMatrix.copy(worldMatrix).invert();
    hasValidMatrix = true;
  }

  const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
  const ox = fill.planeOrigin[0];
  const oy = fill.planeOrigin[1];
  const oz = fill.planeOrigin[2];
  const tx = basis.tangent.x;
  const ty = basis.tangent.y;
  const tz = basis.tangent.z;
  const bx = basis.bitangent.x;
  const by = basis.bitangent.y;
  const bz = basis.bitangent.z;

  const deformRing = (ring: ReadonlyArray<[number, number]>): { ring: Array<[number, number]>; changed: boolean } => {
    if (ring.length === 0) {
      return { ring: [], changed: false };
    }
    const worldPositions: Vec3[] = ring.map(([u, v]) => {
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        return [NaN, NaN, NaN];
      }
      const lx = ox + tx * u + bx * v;
      const ly = oy + ty * u + by * v;
      const lz = oz + tz * u + bz * v;
      if (!hasValidMatrix || !worldMatrix) {
        return [lx, ly, lz];
      }
      _tmpVec.set(lx, ly, lz).applyMatrix4(worldMatrix);
      return [_tmpVec.x, _tmpVec.y, _tmpVec.z];
    });

    const deformed = deformPositions3D(worldPositions, brush, strength, true);
    if (!deformed.changed) {
      return { ring: ring.map(([u, v]) => [u, v] as [number, number]), changed: false };
    }

    let ringChanged = false;
    const nextRing: Array<[number, number]> = ring.map((orig, i) => {
      if (!isFinitePoint2D(orig)) {
        return [orig[0], orig[1]];
      }
      const wp = deformed.positions[i];
      if (!isFiniteVec3(wp)) {
        return [orig[0], orig[1]];
      }
      let lx = wp[0];
      let ly = wp[1];
      let lz = wp[2];
      if (hasValidMatrix) {
        _tmpVec.set(lx, ly, lz).applyMatrix4(_invMatrix);
        lx = _tmpVec.x;
        ly = _tmpVec.y;
        lz = _tmpVec.z;
      }
      const rx = lx - ox;
      const ry = ly - oy;
      const rz = lz - oz;
      const u = rx * tx + ry * ty + rz * tz;
      const v = rx * bx + ry * by + rz * bz;
      if (!Number.isFinite(u) || !Number.isFinite(v)) {
        return [orig[0], orig[1]];
      }
      if (Math.abs(u - orig[0]) > CHANGE_EPS || Math.abs(v - orig[1]) > CHANGE_EPS) {
        ringChanged = true;
      }
      return [u, v];
    });

    return { ring: nextRing, changed: ringChanged };
  };

  const contourResult = deformRing(fill.contour);
  outFill.contour = contourResult.ring;
  let anyChanged = contourResult.changed;

  if (fill.holes) {
    const nextHoles: Array<Array<[number, number]>> = [];
    for (const hole of fill.holes) {
      const holeResult = deformRing(hole);
      nextHoles.push(holeResult.ring);
      if (holeResult.changed) {
        anyChanged = true;
      }
    }
    outFill.holes = nextHoles;
  }

  return { fill: outFill, changed: anyChanged };
}
