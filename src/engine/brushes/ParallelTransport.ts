import * as THREE from 'three';
import type { StrokePoint, Vec3 } from '../core/types';

export interface TransportFrame {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  normal: THREE.Vector3;
  binormal: THREE.Vector3;
  radius: number;
  pressure: number;
  t: number;
  arcLength: number;
}

const EPS_SQ = 1e-12;
const MAX_RESAMPLED_POINTS = 2048;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (span <= 1e-6) {
    return x >= edge1 ? 1 : 0;
  }
  const u = clamp((x - edge0) / span, 0, 1);
  return u * u * (3 - 2 * u);
}

function sanitizePosition(pos: Vec3): THREE.Vector3 {
  return new THREE.Vector3(finiteOr(pos[0], 0), finiteOr(pos[1], 0), finiteOr(pos[2], 0));
}

function sanitizeNormal(normal: Vec3): THREE.Vector3 {
  const v = new THREE.Vector3(finiteOr(normal[0], 0), finiteOr(normal[1], 1), finiteOr(normal[2], 0));
  if (v.lengthSq() < 1e-10) {
    return new THREE.Vector3(0, 1, 0);
  }
  return v.normalize();
}

function sanitizePressure(pressure: number): number {
  return clamp(finiteOr(pressure, 0.5), 0, 1);
}

function sanitizeTilt(tilt: [number, number]): [number, number] {
  return [clamp(finiteOr(tilt[0], 0), -1, 1), clamp(finiteOr(tilt[1], 0), -1, 1)];
}

function sanitizePoint(pt: StrokePoint, t: number): StrokePoint {
  const pos = sanitizePosition(pt.position);
  const norm = sanitizeNormal(pt.normal);
  return {
    position: [pos.x, pos.y, pos.z],
    normal: [norm.x, norm.y, norm.z],
    pressure: sanitizePressure(pt.pressure),
    tilt: sanitizeTilt(pt.tilt),
    t,
  };
}

function deduplicateStrokePoints(points: StrokePoint[]): StrokePoint[] {
  const out: StrokePoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const clean = sanitizePoint(points[i], 0);
    if (out.length === 0) {
      out.push(clean);
      continue;
    }
    const prev = out[out.length - 1];
    const dx = clean.position[0] - prev.position[0];
    const dy = clean.position[1] - prev.position[1];
    const dz = clean.position[2] - prev.position[2];
    if (dx * dx + dy * dy + dz * dz > EPS_SQ) {
      out.push(clean);
    }
  }
  return out;
}

function recomputeArcLengthT(points: StrokePoint[]): StrokePoint[] {
  if (points.length === 0) {
    return [];
  }
  if (points.length === 1) {
    points[0].t = 0;
    return points;
  }

  const lengths = new Array<number>(points.length).fill(0);
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1].position;
    const b = points[i].position;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    lengths[i] = total;
  }

  if (total <= 1e-9) {
    for (let i = 0; i < points.length; i++) {
      points[i].t = i / (points.length - 1);
    }
  } else {
    for (let i = 0; i < points.length; i++) {
      points[i].t = lengths[i] / total;
    }
  }
  return points;
}

function buildFallbackFrame(
  position: THREE.Vector3,
  hintNormal: THREE.Vector3,
  radius: number,
  pressure = 1,
): TransportFrame {
  const normal = hintNormal.clone();
  if (normal.lengthSq() < 1e-10) {
    normal.set(0, 1, 0);
  } else {
    normal.normalize();
  }
  const ref = Math.abs(normal.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
  const tangent = new THREE.Vector3().crossVectors(ref, normal).normalize();
  const binormal = new THREE.Vector3().crossVectors(tangent, normal).normalize();

  return {
    position,
    tangent,
    normal,
    binormal,
    radius,
    pressure,
    t: 0,
    arcLength: 0,
  };
}

function isClosedDedupedLoop(deduped: StrokePoint[]): boolean {
  if (deduped.length < 4) {
    return false;
  }
  const first = deduped[0].position;
  const last = deduped[deduped.length - 1].position;
  const dx = last[0] - first[0];
  const dy = last[1] - first[1];
  const dz = last[2] - first[2];
  const endDistSq = dx * dx + dy * dy + dz * dz;
  if (endDistSq > 1e-6) {
    return false;
  }
  // Reject 1D fold-back degeneracy where neighbors around the closure coincide
  const next = deduped[1].position;
  const prev = deduped[deduped.length - 2].position;
  const spanSq =
    (next[0] - prev[0]) ** 2 + (next[1] - prev[1]) ** 2 + (next[2] - prev[2]) ** 2;
  if (spanSq <= EPS_SQ) {
    return false;
  }

  let totalLength = 0;
  for (let i = 1; i < deduped.length; i++) {
    const a = deduped[i - 1].position;
    const b = deduped[i].position;
    totalLength += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return totalLength > 1e-3 && Math.sqrt(endDistSq) < totalLength * 0.02;
}

export function isClosedStrokeLoop(points: StrokePoint[]): boolean {
  return isClosedDedupedLoop(deduplicateStrokePoints(points));
}

function hasSharpPolygonCorners(deduped: StrokePoint[], closed: boolean): boolean {
  const segCount = closed ? deduped.length - 1 : deduped.length - 1;
  if (segCount < 4) {
    return false;
  }
  const dirs: THREE.Vector3[] = new Array(segCount);
  for (let i = 0; i < segCount; i++) {
    const a = deduped[i].position;
    const b = deduped[i + 1].position;
    const v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (v.lengthSq() > EPS_SQ) {
      v.normalize();
    } else {
      v.set(1, 0, 0);
    }
    dirs[i] = v;
  }

  const startIdx = closed ? 0 : 1;
  const endIdx = closed ? segCount : segCount;
  for (let i = startIdx; i < endIdx; i++) {
    const prevIdx = (i - 1 + segCount) % segCount;
    const currIdx = i % segCount;
    const turnDot = dirs[prevIdx].dot(dirs[currIdx]);
    if (turnDot < 0.75) {
      const prevPrevIdx = (prevIdx - 1 + segCount) % segCount;
      const nextIdx = (currIdx + 1) % segCount;
      const prevStraight = (closed || prevIdx > 0) && dirs[prevPrevIdx].dot(dirs[prevIdx]) > 0.995;
      const nextStraight = (closed || currIdx < segCount - 1) && dirs[currIdx].dot(dirs[nextIdx]) > 0.995;
      if (prevStraight || nextStraight) {
        return true;
      }
    }
  }
  return false;
}

export function resampleStrokePoints(
  points: StrokePoint[],
  subdivisionsPerSegment = 4,
): StrokePoint[] {
  if (points.length === 0) {
    return [];
  }

  const deduped = deduplicateStrokePoints(points);
  if (deduped.length === 1) {
    return [sanitizePoint(deduped[0], 0)];
  }

  const steps = Math.max(1, Math.min(16, Math.round(finiteOr(subdivisionsPerSegment, 4))));

  if (deduped.length === 2) {
    const a = deduped[0];
    const b = deduped[1];
    const result: StrokePoint[] = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const nx = a.normal[0] + (b.normal[0] - a.normal[0]) * u;
      const ny = a.normal[1] + (b.normal[1] - a.normal[1]) * u;
      const nz = a.normal[2] + (b.normal[2] - a.normal[2]) * u;
      const nVec = sanitizeNormal([nx, ny, nz]);
      result.push({
        position: [
          a.position[0] + (b.position[0] - a.position[0]) * u,
          a.position[1] + (b.position[1] - a.position[1]) * u,
          a.position[2] + (b.position[2] - a.position[2]) * u,
        ],
        normal: [nVec.x, nVec.y, nVec.z],
        pressure: clamp(a.pressure + (b.pressure - a.pressure) * u, 0, 1),
        tilt: [
          a.tilt[0] + (b.tilt[0] - a.tilt[0]) * u,
          a.tilt[1] + (b.tilt[1] - a.tilt[1]) * u,
        ],
        t: u,
      });
    }
    return recomputeArcLengthT(result);
  }

  const controlVectors = deduped.map((pt) => sanitizePosition(pt.position));
  const closed = isClosedDedupedLoop(deduped);

  if (closed && hasSharpPolygonCorners(deduped, true)) {
    // Keep straight polygon edges crisp and avoid Catmull-Rom corner bowing or tight corner folds.
    const segCount = deduped.length - 1;
    const linearSteps = segCount >= 16 ? 1 : Math.min(steps, Math.max(1, Math.floor(MAX_RESAMPLED_POINTS / segCount)));
    const result: StrokePoint[] = [];
    for (let s = 0; s < segCount; s++) {
      const p0 = deduped[s];
      const p1 = deduped[s + 1];
      for (let k = 0; k < linearSteps; k++) {
        const localU = k / linearSteps;
        const interpNormal = sanitizeNormal([
          p0.normal[0] + (p1.normal[0] - p0.normal[0]) * localU,
          p0.normal[1] + (p1.normal[1] - p0.normal[1]) * localU,
          p0.normal[2] + (p1.normal[2] - p0.normal[2]) * localU,
        ]);
        result.push({
          position: [
            p0.position[0] + (p1.position[0] - p0.position[0]) * localU,
            p0.position[1] + (p1.position[1] - p0.position[1]) * localU,
            p0.position[2] + (p1.position[2] - p0.position[2]) * localU,
          ],
          normal: [interpNormal.x, interpNormal.y, interpNormal.z],
          pressure: clamp(p0.pressure + (p1.pressure - p0.pressure) * localU, 0, 1),
          tilt: [
            p0.tilt[0] + (p1.tilt[0] - p0.tilt[0]) * localU,
            p0.tilt[1] + (p1.tilt[1] - p0.tilt[1]) * localU,
          ],
          t: 0,
        });
      }
    }
    const firstOut = result[0];
    result.push({
      position: [firstOut.position[0], firstOut.position[1], firstOut.position[2]],
      normal: [firstOut.normal[0], firstOut.normal[1], firstOut.normal[2]],
      pressure: firstOut.pressure,
      tilt: [firstOut.tilt[0], firstOut.tilt[1]],
      t: 1,
    });
    return recomputeArcLengthT(result);
  }

  if (closed) {
    const loopCount = deduped.length - 1;
    const loopVectors = controlVectors.slice(0, loopCount);
    const curve = new THREE.CatmullRomCurve3(loopVectors, true, 'centripetal');
    const rawSamples = loopCount * steps + 1;
    const sampleCount = Math.min(MAX_RESAMPLED_POINTS, rawSamples);
    const sampledPositions = curve.getPoints(sampleCount - 1);

    const result: StrokePoint[] = [];
    for (let i = 0; i < sampledPositions.length - 1; i++) {
      const u = i / (sampledPositions.length - 1);
      const scaled = u * loopCount;
      const idx0 = Math.floor(scaled) % loopCount;
      const idx1 = (idx0 + 1) % loopCount;
      const localU = scaled - Math.floor(scaled);

      const p0 = deduped[idx0];
      const p1 = deduped[idx1];
      const pos = sampledPositions[i];
      const interpNormal = sanitizeNormal([
        p0.normal[0] + (p1.normal[0] - p0.normal[0]) * localU,
        p0.normal[1] + (p1.normal[1] - p0.normal[1]) * localU,
        p0.normal[2] + (p1.normal[2] - p0.normal[2]) * localU,
      ]);

      result.push({
        position: [
          finiteOr(pos.x, p0.position[0]),
          finiteOr(pos.y, p0.position[1]),
          finiteOr(pos.z, p0.position[2]),
        ],
        normal: [interpNormal.x, interpNormal.y, interpNormal.z],
        pressure: clamp(p0.pressure + (p1.pressure - p0.pressure) * localU, 0, 1),
        tilt: [
          p0.tilt[0] + (p1.tilt[0] - p0.tilt[0]) * localU,
          p0.tilt[1] + (p1.tilt[1] - p0.tilt[1]) * localU,
        ],
        t: u,
      });
    }

    const firstOut = result[0];
    result.push({
      position: [firstOut.position[0], firstOut.position[1], firstOut.position[2]],
      normal: [firstOut.normal[0], firstOut.normal[1], firstOut.normal[2]],
      pressure: firstOut.pressure,
      tilt: [firstOut.tilt[0], firstOut.tilt[1]],
      t: 1,
    });

    return recomputeArcLengthT(result);
  }

  const curve = new THREE.CatmullRomCurve3(controlVectors, false, 'centripetal');
  const rawSamples = (deduped.length - 1) * steps + 1;
  const sampleCount = Math.min(MAX_RESAMPLED_POINTS, rawSamples);
  const sampledPositions = curve.getPoints(sampleCount - 1);

  const result: StrokePoint[] = [];
  const segCount = deduped.length - 1;
  for (let i = 0; i < sampledPositions.length; i++) {
    const u = i / (sampledPositions.length - 1);
    const scaled = u * segCount;
    const idx0 = Math.min(segCount - 1, Math.floor(scaled));
    const idx1 = idx0 + 1;
    const localU = scaled - idx0;

    const p0 = deduped[idx0];
    const p1 = deduped[idx1];
    const pos = sampledPositions[i];
    const interpNormal = sanitizeNormal([
      p0.normal[0] + (p1.normal[0] - p0.normal[0]) * localU,
      p0.normal[1] + (p1.normal[1] - p0.normal[1]) * localU,
      p0.normal[2] + (p1.normal[2] - p0.normal[2]) * localU,
    ]);

    result.push({
      position: [
        finiteOr(pos.x, p0.position[0]),
        finiteOr(pos.y, p0.position[1]),
        finiteOr(pos.z, p0.position[2]),
      ],
      normal: [interpNormal.x, interpNormal.y, interpNormal.z],
      pressure: clamp(p0.pressure + (p1.pressure - p0.pressure) * localU, 0, 1),
      tilt: [
        p0.tilt[0] + (p1.tilt[0] - p0.tilt[0]) * localU,
        p0.tilt[1] + (p1.tilt[1] - p0.tilt[1]) * localU,
      ],
      t: u,
    });
  }

  return recomputeArcLengthT(result);
}

export function computeParallelTransportFrames(
  points: StrokePoint[],
  baseRadius: number,
  taperStart: number,
  taperEnd: number,
  pressureSizeInfluence = 0.65,
  pressureCurve = 1.0,
  tiltSizeInfluence = 0,
): TransportFrame[] {
  if (points.length === 0) {
    return [];
  }

  const safeBaseRadius = Math.max(1e-4, Math.abs(finiteOr(baseRadius, 0.05)));
  const sizeInfluence = clamp(finiteOr(pressureSizeInfluence, 0.65), 0, 1);
  const safePressureCurve = clamp(finiteOr(pressureCurve, 1.0), 0.35, 2.5);
  const tiltInfluence = clamp(finiteOr(tiltSizeInfluence, 0), 0, 1);
  const deduped = deduplicateStrokePoints(points);

  const evalDynamicRadiusScale = (pt: StrokePoint): { shapedPressure: number; scale: number } => {
    const shapedPressure = Math.pow(clamp(pt.pressure, 0, 1), safePressureCurve);
    const pressureFactor = 1 - sizeInfluence + sizeInfluence * shapedPressure;
    const tiltMag = clamp(Math.hypot(pt.tilt[0], pt.tilt[1]), 0, 1);
    const tiltFactor = 1 + tiltInfluence * tiltMag * 1.15;
    return { shapedPressure, scale: pressureFactor * tiltFactor };
  };

  if (deduped.length === 1) {
    const pt = deduped[0];
    const { shapedPressure, scale } = evalDynamicRadiusScale(pt);
    const radius = Math.max(safeBaseRadius * 0.08, 1e-4, safeBaseRadius * scale);
    return [
      buildFallbackFrame(
        sanitizePosition(pt.position),
        sanitizeNormal(pt.normal),
        radius,
        shapedPressure,
      ),
    ];
  }

  const n = deduped.length;
  const positions = deduped.map((pt) => sanitizePosition(pt.position));
  const arcLengths = new Array<number>(n).fill(0);
  let totalLength = 0;
  for (let i = 1; i < n; i++) {
    totalLength += positions[i].distanceTo(positions[i - 1]);
    arcLengths[i] = totalLength;
  }

  if (totalLength <= 1e-8) {
    const pt = deduped[0];
    const pressureFactor = 1 - sizeInfluence + sizeInfluence * pt.pressure;
    const radius = Math.max(safeBaseRadius * 0.08, 1e-4, safeBaseRadius * pressureFactor);
    return [
      buildFallbackFrame(positions[0], sanitizeNormal(pt.normal), radius, pt.pressure),
    ];
  }

  const closed = isClosedDedupedLoop(deduped);

  // Normalize taper window so start and end tapers never invert; suppress end taper on closed loops
  let ts = closed ? 0 : clamp(finiteOr(taperStart, 0), 0, 0.5);
  let te = closed ? 0 : clamp(finiteOr(taperEnd, 0), 0, 0.5);
  if (ts + te > 0.98) {
    const scale = 0.98 / (ts + te);
    ts *= scale;
    te *= scale;
  }

  const tangents: THREE.Vector3[] = new Array(n);
  const diff = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (closed && (i === 0 || i === n - 1)) {
      diff.subVectors(positions[1], positions[n - 2]);
      if (diff.lengthSq() <= EPS_SQ) {
        diff.subVectors(positions[1], positions[0]);
      }
    } else if (i === 0) {
      diff.subVectors(positions[1], positions[0]);
    } else if (i === n - 1) {
      diff.subVectors(positions[n - 1], positions[n - 2]);
    } else {
      diff.subVectors(positions[i + 1], positions[i - 1]);
    }

    if (diff.lengthSq() > EPS_SQ) {
      tangents[i] = diff.clone().normalize();
    } else if (i > 0) {
      tangents[i] = tangents[i - 1].clone();
    } else {
      tangents[i] = new THREE.Vector3(1, 0, 0);
    }
  }

  // Initial normal projected orthogonal to the starting tangent
  const t0 = tangents[0];
  const hint0 = sanitizeNormal(deduped[0].normal);
  const n0 = hint0.clone().addScaledVector(t0, -hint0.dot(t0));
  if (n0.lengthSq() < 1e-8) {
    const fallbackAxis =
      Math.abs(t0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    n0.crossVectors(fallbackAxis, t0);
  }
  n0.normalize();
  const b0 = new THREE.Vector3().crossVectors(t0, n0).normalize();

  const frames: TransportFrame[] = new Array(n);
  const axis = new THREE.Vector3();
  const quat = new THREE.Quaternion();

  let prevT = t0;
  let prevN = n0;
  let prevB = b0;

  for (let i = 0; i < n; i++) {
    const currT = tangents[i];
    let currN: THREE.Vector3;
    let currB: THREE.Vector3;

    if (i === 0) {
      currN = n0.clone();
      currB = b0.clone();
    } else {
      currN = prevN.clone();
      const dot = clamp(prevT.dot(currT), -1, 1);
      axis.crossVectors(prevT, currT);
      if (axis.lengthSq() > 1e-12) {
        const angle = Math.acos(dot);
        quat.setFromAxisAngle(axis.normalize(), angle);
        currN.applyQuaternion(quat);
      } else if (dot < -0.9999) {
        // Reversal of tangent direction: rotate 180 degrees around previous binormal
        quat.setFromAxisAngle(prevB, Math.PI);
        currN.applyQuaternion(quat);
      }

      // Re-orthogonalize to suppress numerical drift
      currN.addScaledVector(currT, -currN.dot(currT));
      if (currN.lengthSq() < 1e-10) {
        const fallbackAxis =
          Math.abs(currT.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
        currN.crossVectors(fallbackAxis, currT);
      }
      currN.normalize();
      currB = new THREE.Vector3().crossVectors(currT, currN).normalize();
    }

    const arc = arcLengths[i];
    const t = arc / totalLength;
    const startSmooth = ts > 1e-5 ? smoothstep01(0, ts, t) : 1;
    const endSmooth = te > 1e-5 ? smoothstep01(0, te, 1 - t) : 1;
    const minTip = 0.14;
    const taper = minTip + (1 - minTip) * startSmooth * endSmooth;
    const { shapedPressure, scale } = evalDynamicRadiusScale(deduped[i]);
    const radius = Math.max(safeBaseRadius * 0.08, 1e-4, safeBaseRadius * scale * taper);

    frames[i] = {
      position: positions[i],
      tangent: currT,
      normal: currN,
      binormal: currB,
      radius,
      pressure: shapedPressure,
      t,
      arcLength: arc,
    };

    prevT = currT;
    prevN = currN;
    prevB = currB;
  }

  if (closed && n >= 4) {
    // Distribute any accumulated parallel-transport holonomy twist around the loop
    const endN = frames[n - 1].normal;
    const cosTwist = clamp(endN.dot(n0), -1, 1);
    const sinTwist = endN.dot(b0);
    const twistAngle = Math.atan2(sinTwist, cosTwist);
    if (Math.abs(twistAngle) > 1e-6) {
      for (let i = 1; i < n - 1; i++) {
        const corr = -twistAngle * (arcLengths[i] / totalLength);
        quat.setFromAxisAngle(frames[i].tangent, corr);
        frames[i].normal.applyQuaternion(quat).normalize();
        frames[i].binormal.crossVectors(frames[i].tangent, frames[i].normal).normalize();
      }
    }
    frames[n - 1].position.copy(frames[0].position);
    frames[n - 1].tangent.copy(frames[0].tangent);
    frames[n - 1].normal.copy(frames[0].normal);
    frames[n - 1].binormal.copy(frames[0].binormal);
    frames[n - 1].radius = frames[0].radius;
    frames[n - 1].pressure = frames[0].pressure;
  }

  return frames;
}
