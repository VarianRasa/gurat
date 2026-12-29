import * as THREE from 'three';
import type { Vec3 } from '../core/types';
import { sanitizeGeometryNormals } from './GuideGeometry';

const DEDUP_EPSILON_SQ = 1e-10;
const MIN_SPAN = 1e-6;

function isFiniteTuple(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function deduplicatePoints(points: readonly Vec3[]): THREE.Vector3[] {
  const unique: THREE.Vector3[] = [];
  for (const raw of points) {
    if (!isFiniteTuple(raw)) continue;
    const pt = new THREE.Vector3(raw[0], raw[1], raw[2]);
    if (unique.length === 0 || pt.distanceToSquared(unique[unique.length - 1]) > DEDUP_EPSILON_SQ) {
      unique.push(pt);
    }
  }
  return unique;
}

/**
 * Resamples a 3D polyline into `sampleCount` evenly spaced points along a smooth
 * centripetal Catmull-Rom curve, handling empty/single/two-point inputs safely.
 */
export function resampleCurve3D(points: readonly Vec3[], sampleCount: number): THREE.Vector3[] {
  const count = Math.max(2, Math.floor(Number.isFinite(sampleCount) ? sampleCount : 24));
  const unique = deduplicatePoints(points);

  if (unique.length === 0) {
    return Array.from({ length: count }, () => new THREE.Vector3(0, 0, 0));
  }
  if (unique.length === 1) {
    return Array.from({ length: count }, () => unique[0].clone());
  }
  if (unique.length === 2) {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      out.push(new THREE.Vector3().lerpVectors(unique[0], unique[1], i / (count - 1)));
    }
    return out;
  }

  const curve = new THREE.CatmullRomCurve3(unique, false, 'centripetal', 0.5);
  const length = curve.getLength();
  if (!Number.isFinite(length) || length < MIN_SPAN) {
    return curve.getPoints(count - 1);
  }
  return curve.getSpacedPoints(count - 1);
}

function alignConsecutiveCurves(curves: THREE.Vector3[][]): THREE.Vector3[][] {
  if (curves.length <= 1) return curves;
  const aligned: THREE.Vector3[][] = [curves[0]];

  for (let i = 1; i < curves.length; i++) {
    const prev = aligned[i - 1];
    const curr = curves[i];
    const len = curr.length;
    let forwardSq = 0;
    let reverseSq = 0;
    for (let k = 0; k < len; k++) {
      forwardSq += prev[k].distanceToSquared(curr[k]);
      reverseSq += prev[k].distanceToSquared(curr[len - 1 - k]);
    }
    aligned.push(reverseSq < forwardSq ? curr.slice().reverse() : curr);
  }

  return aligned;
}

function evaluateCatmullRomPoint(
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  p2: THREE.Vector3,
  p3: THREE.Vector3,
  t: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const t2 = t * t;
  const t3 = t2 * t;
  target.set(
    0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  );
  return target;
}

/**
 * Builds a lofted BVH-ready surface spanning 2 or more 3D curves.
 * Consecutive curves are orientation-aligned to prevent bow-tie twists.
 * `tension` blends from taut piecewise linear (0) to smooth Catmull-Rom (1).
 */
export function buildLoftGuideGeometry(
  curves: readonly (readonly Vec3[])[],
  tension = 0.5,
  uSteps = 32,
  vSteps = 24,
): THREE.BufferGeometry {
  const validRawCurves = curves.filter((c) => c.length > 0 && c.some(isFiniteTuple));
  if (validRawCurves.length < 2) {
    return new THREE.BufferGeometry();
  }

  const tNorm = Number.isFinite(tension) ? Math.max(0, Math.min(1, tension)) : 0.5;
  const uCount = Math.max(2, Math.floor(Number.isFinite(uSteps) ? uSteps : 32));
  const vCount = Math.max(2, Math.floor(Number.isFinite(vSteps) ? vSteps : 24));

  const resampled = validRawCurves.map((c) => resampleCurve3D(c, uCount));
  const aligned = alignConsecutiveCurves(resampled);
  const curveCount = aligned.length;

  const vertexCount = uCount * vCount;
  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices: number[] = [];

  const linearPt = new THREE.Vector3();
  const smoothPt = new THREE.Vector3();
  const finalPt = new THREE.Vector3();
  const phantomStart = new THREE.Vector3();
  const phantomEnd = new THREE.Vector3();

  for (let vIdx = 0; vIdx < vCount; vIdx++) {
    const v = vIdx / (vCount - 1);
    const scaled = v * (curveCount - 1);
    const seg = Math.min(curveCount - 2, Math.floor(scaled));
    const f = scaled - seg;

    for (let uIdx = 0; uIdx < uCount; uIdx++) {
      const u = uIdx / (uCount - 1);
      const p1 = aligned[seg][uIdx];
      const p2 = aligned[seg + 1][uIdx];
      linearPt.lerpVectors(p1, p2, f);

      if (curveCount === 2 || tNorm <= 0) {
        finalPt.copy(linearPt);
      } else {
        const p0 =
          seg > 0
            ? aligned[seg - 1][uIdx]
            : phantomStart.copy(aligned[0][uIdx]).multiplyScalar(2).sub(aligned[1][uIdx]);
        const p3 =
          seg + 2 < curveCount
            ? aligned[seg + 2][uIdx]
            : phantomEnd
                .copy(aligned[curveCount - 1][uIdx])
                .multiplyScalar(2)
                .sub(aligned[curveCount - 2][uIdx]);
        evaluateCatmullRomPoint(p0, p1, p2, p3, f, smoothPt);
        finalPt.lerpVectors(linearPt, smoothPt, tNorm);
      }

      const vert = vIdx * uCount + uIdx;
      const pOff = vert * 3;
      const uvOff = vert * 2;
      positions[pOff] = finalPt.x;
      positions[pOff + 1] = finalPt.y;
      positions[pOff + 2] = finalPt.z;
      uvs[uvOff] = u;
      uvs[uvOff + 1] = v;
    }
  }

  for (let vIdx = 0; vIdx < vCount - 1; vIdx++) {
    for (let uIdx = 0; uIdx < uCount - 1; uIdx++) {
      const i00 = vIdx * uCount + uIdx;
      const i10 = i00 + 1;
      const i01 = i00 + uCount;
      const i11 = i01 + 1;

      indices.push(i00, i10, i01);
      indices.push(i10, i11, i01);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  sanitizeGeometryNormals(geometry, [0, 0, 1]);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Smoothly bends a cloned copy of `baseGeometry` around a cylindrical arc of radius
 * `L / bendAngle` with its bounding-box center anchored. `bendAngle === 0` is an exact identity.
 */
export function buildBentGuideGeometry(
  baseGeometry: THREE.BufferGeometry,
  bendAngle: number,
  bendAxis: 'x' | 'y' = 'x',
): THREE.BufferGeometry {
  const geometry = baseGeometry.clone();
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count === 0) {
    return geometry;
  }

  const safeAngle = Number.isFinite(bendAngle)
    ? Math.max(-Math.PI, Math.min(Math.PI, bendAngle))
    : 0;

  if (Math.abs(safeAngle) < MIN_SPAN) {
    sanitizeGeometryNormals(geometry, [0, 0, 1]);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
    return geometry;
  }

  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  const span = bendAxis === 'y' ? size.y : size.x;
  if (!Number.isFinite(span) || span < MIN_SPAN) {
    sanitizeGeometryNormals(geometry, [0, 0, 1]);
    geometry.computeBoundingSphere();
    return geometry;
  }

  const radius = span / safeAngle;

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const w = z - center.z;
    const r = radius - w;

    if (bendAxis === 'y') {
      const u = y - center.y;
      const theta = u / radius;
      posAttr.setXYZ(i, x, center.y + Math.sin(theta) * r, center.z + radius - Math.cos(theta) * r);
    } else {
      const u = x - center.x;
      const theta = u / radius;
      posAttr.setXYZ(i, center.x + Math.sin(theta) * r, y, center.z + radius - Math.cos(theta) * r);
    }
  }

  posAttr.needsUpdate = true;
  geometry.computeVertexNormals();
  sanitizeGeometryNormals(geometry, [0, 0, 1]);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Revolves a 3D profile around the vertical Y axis into a 360-degree lathe guide surface.
 */
export function buildRevolveGuideGeometry(
  profile: readonly Vec3[],
  segments = 32,
): THREE.BufferGeometry {
  const unique3D = deduplicatePoints(profile);
  if (unique3D.length < 2) {
    return new THREE.BufferGeometry();
  }

  const points2D: THREE.Vector2[] = [];
  for (const pt of unique3D) {
    const r = Math.max(0, Math.hypot(pt.x, pt.z));
    const v = new THREE.Vector2(r, pt.y);
    if (
      points2D.length === 0 ||
      v.distanceToSquared(points2D[points2D.length - 1]) > DEDUP_EPSILON_SQ
    ) {
      points2D.push(v);
    }
  }
  if (points2D.length < 2) {
    return new THREE.BufferGeometry();
  }

  const segCount = Math.max(3, Math.min(128, Math.round(Number.isFinite(segments) ? segments : 32)));
  const geometry = new THREE.LatheGeometry(points2D, segCount);
  geometry.computeVertexNormals();
  sanitizeGeometryNormals(geometry, [0, 1, 0]);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
