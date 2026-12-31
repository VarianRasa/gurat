import * as THREE from 'three';
import type { ShapeKind, StrokePoint, Vec3 } from '../core/types';

const LINE_SEGMENTS = 16;
const RECT_EDGE_SEGMENTS = 8;
const LOOP_SEGMENTS = 32;
const MIN_VEC_LEN_SQ = 1e-12;

function normalizeVec3(v: Vec3, fallback: Vec3): Vec3 {
  const lenSq = v[0] * v[0] + v[1] * v[1] + v[2] * v[2];
  if (lenSq > MIN_VEC_LEN_SQ) {
    const inv = 1 / Math.sqrt(lenSq);
    return [v[0] * inv, v[1] * inv, v[2] * inv];
  }
  return [fallback[0], fallback[1], fallback[2]];
}

function buildPlaneBasis(surfaceNormal: Vec3): {
  n: THREE.Vector3;
  u: THREE.Vector3;
  v: THREE.Vector3;
} {
  const nArr = normalizeVec3(surfaceNormal, [0, 1, 0]);
  const n = new THREE.Vector3(nArr[0], nArr[1], nArr[2]);
  const ref = Math.abs(n.y) < 0.99 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const u = new THREE.Vector3().crossVectors(ref, n).normalize();
  const v = new THREE.Vector3().crossVectors(n, u).normalize();
  return { n, u, v };
}

function projectRawPoint(
  rawPt: Vec3,
  fallbackNormal: Vec3,
  projectPoint?: (worldPt: Vec3) => { position: Vec3; normal: Vec3 } | null,
): { position: Vec3; normal: Vec3 } {
  if (projectPoint) {
    const hit = projectPoint(rawPt);
    if (hit) {
      return {
        position: [hit.position[0], hit.position[1], hit.position[2]],
        normal: normalizeVec3(hit.normal, fallbackNormal),
      };
    }
  }
  return {
    position: [rawPt[0], rawPt[1], rawPt[2]],
    normal: [fallbackNormal[0], fallbackNormal[1], fallbackNormal[2]],
  };
}

function assignArcLengthT(points: StrokePoint[]): StrokePoint[] {
  const count = points.length;
  if (count === 0) return points;
  if (count === 1) {
    points[0].t = 0;
    return points;
  }

  const cumulative = new Array<number>(count);
  cumulative[0] = 0;
  let total = 0;
  for (let i = 1; i < count; i++) {
    const a = points[i - 1].position;
    const b = points[i].position;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    cumulative[i] = total;
  }

  if (total > 1e-12) {
    for (let i = 0; i < count; i++) {
      points[i].t = cumulative[i] / total;
    }
  } else {
    const denom = count - 1;
    for (let i = 0; i < count; i++) {
      points[i].t = i / denom;
    }
  }
  points[0].t = 0;
  points[count - 1].t = 1;
  return points;
}

export function generateShapeStrokePoints(
  kind: ShapeKind,
  start: Vec3,
  end: Vec3,
  surfaceNormal: Vec3,
  projectPoint?: (worldPt: Vec3) => { position: Vec3; normal: Vec3 } | null,
): StrokePoint[] {
  const { n, u, v } = buildPlaneBasis(surfaceNormal);
  const fallbackNormal: Vec3 = [n.x, n.y, n.z];
  const points: StrokePoint[] = [];

  if (kind === 'line') {
    for (let i = 0; i <= LINE_SEGMENTS; i++) {
      const s = i / LINE_SEGMENTS;
      const rawPt: Vec3 = [
        start[0] + (end[0] - start[0]) * s,
        start[1] + (end[1] - start[1]) * s,
        start[2] + (end[2] - start[2]) * s,
      ];
      const projected = projectRawPoint(rawPt, fallbackNormal, projectPoint);
      points.push({
        position: projected.position,
        normal: projected.normal,
        pressure: 1,
        tilt: [0, 0],
        t: s,
      });
    }
    return assignArcLengthT(points);
  }

  if (kind === 'rectangle') {
    const startVec = new THREE.Vector3(start[0], start[1], start[2]);
    const endVec = new THREE.Vector3(end[0], end[1], end[2]);
    const delta = new THREE.Vector3().subVectors(endVec, startVec);
    const du = delta.dot(u);
    const dv = delta.dot(v);

    const c0 = startVec.clone();
    const c1 = startVec.clone().addScaledVector(u, du);
    const c2 = c1.clone().addScaledVector(v, dv);
    const c3 = startVec.clone().addScaledVector(v, dv);
    const corners = [c0, c1, c2, c3];
    const sample = new THREE.Vector3();

    for (let edge = 0; edge < 4; edge++) {
      const a = corners[edge];
      const b = corners[(edge + 1) % 4];
      for (let seg = 0; seg < RECT_EDGE_SEGMENTS; seg++) {
        const s = seg / RECT_EDGE_SEGMENTS;
        sample.lerpVectors(a, b, s);
        const projected = projectRawPoint(
          [sample.x, sample.y, sample.z],
          fallbackNormal,
          projectPoint,
        );
        points.push({
          position: projected.position,
          normal: projected.normal,
          pressure: 1,
          tilt: [0, 0],
          t: (edge * RECT_EDGE_SEGMENTS + seg) / (4 * RECT_EDGE_SEGMENTS),
        });
      }
    }

    const first = points[0];
    points.push({
      position: [first.position[0], first.position[1], first.position[2]],
      normal: [first.normal[0], first.normal[1], first.normal[2]],
      pressure: first.pressure,
      tilt: [first.tilt[0], first.tilt[1]],
      t: 1,
    });

    return assignArcLengthT(points);
  }

  const startVec = new THREE.Vector3(start[0], start[1], start[2]);
  const endVec = new THREE.Vector3(end[0], end[1], end[2]);
  const center = new THREE.Vector3().addVectors(startVec, endVec).multiplyScalar(0.5);
  const delta = new THREE.Vector3().subVectors(endVec, startVec);
  const du = delta.dot(u);
  const dv = delta.dot(v);

  const rx = kind === 'circle' ? Math.hypot(du, dv) * 0.5 : Math.abs(du) * 0.5;
  const ry = kind === 'circle' ? rx : Math.abs(dv) * 0.5;

  const sample = new THREE.Vector3();
  for (let i = 0; i < LOOP_SEGMENTS; i++) {
    const theta = (i / LOOP_SEGMENTS) * Math.PI * 2;
    sample
      .copy(center)
      .addScaledVector(u, rx * Math.cos(theta))
      .addScaledVector(v, ry * Math.sin(theta));
    const projected = projectRawPoint([sample.x, sample.y, sample.z], fallbackNormal, projectPoint);
    points.push({
      position: projected.position,
      normal: projected.normal,
      pressure: 1,
      tilt: [0, 0],
      t: i / LOOP_SEGMENTS,
    });
  }

  // Exact closure reusing the first projected sample.
  const first = points[0];
  points.push({
    position: [first.position[0], first.position[1], first.position[2]],
    normal: [first.normal[0], first.normal[1], first.normal[2]],
    pressure: first.pressure,
    tilt: [first.tilt[0], first.tilt[1]],
    t: 1,
  });

  return assignArcLengthT(points);
}
