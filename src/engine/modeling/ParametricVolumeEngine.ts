import * as THREE from 'three';
import type {
  ExtrudedVolumeData,
  ExtrudedVolumeOpening,
  MeasurementConfig,
} from '../core/types';
import { computePlaneBasis } from '../fills/FillGeometryBuilder';

export type VolumeValidationResult =
  | { ok: true }
  | { ok: false; error: string };

function signedArea2D(ring: ReadonlyArray<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % ring.length];
    sum += x1 * y2 - x2 * y1;
  }
  return sum * 0.5;
}

function segmentsIntersect(
  a: [number, number],
  b: [number, number],
  c: [number, number],
  d: [number, number],
): boolean {
  const ccw = (p1: [number, number], p2: [number, number], p3: [number, number]) =>
    (p3[1] - p1[1]) * (p2[0] - p1[0]) - (p2[1] - p1[1]) * (p3[0] - p1[0]);
  const d1 = ccw(a, b, c);
  const d2 = ccw(a, b, d);
  const d3 = ccw(c, d, a);
  const d4 = ccw(c, d, b);
  return ((d1 > 1e-7 && d2 < -1e-7) || (d1 < -1e-7 && d2 > 1e-7)) &&
    ((d3 > 1e-7 && d4 < -1e-7) || (d3 < -1e-7 && d4 > 1e-7));
}

export function hasSelfIntersection(ring: ReadonlyArray<[number, number]>): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = ring[j];
      const b2 = ring[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/**
 * Computes a clean mitered polygon offset for simple polygons (e.g. walls from floorplan contour).
 * Rejects offsets that collapse the polygon or introduce self-intersections!
 */
export function computeOffsetContour(
  contour: ReadonlyArray<[number, number]>,
  worldOffset: number,
): { ok: true; contour: Array<[number, number]> } | { ok: false; error: string } {
  if (contour.length < 3) {
    return { ok: false, error: 'Contour must have at least 3 vertices.' };
  }
  if (hasSelfIntersection(contour)) {
    return { ok: false, error: 'Contour has self-intersecting edges.' };
  }
  const area = signedArea2D(contour);
  if (Math.abs(area) < 1e-6) {
    return { ok: false, error: 'Contour area is degenerate.' };
  }
  const ccw = area >= 0 ? contour.slice() : contour.slice().reverse();
  if (Math.abs(worldOffset) < 1e-6) {
    return { ok: true, contour: ccw.map(([x, y]) => [x, y]) };
  }

  // Positive worldOffset = inward offset (left normal for CCW polygon)
  const n = ccw.length;
  const result: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const prev = ccw[(i - 1 + n) % n];
    const curr = ccw[i];
    const next = ccw[(i + 1) % n];

    const e1x = curr[0] - prev[0];
    const e1y = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1y);
    const e2x = next[0] - curr[0];
    const e2y = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2y);
    if (l1 < 1e-6 || l2 < 1e-6) {
      return { ok: false, error: 'Contour contains zero-length edge.' };
    }

    // Inward unit normals for CCW edges
    const n1x = -e1y / l1;
    const n1y = e1x / l1;
    const n2x = -e2y / l2;
    const n2y = e2x / l2;

    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bLen = Math.hypot(bx, by);
    if (bLen < 1e-5) {
      result.push([curr[0] + n1x * worldOffset, curr[1] + n1y * worldOffset]);
    } else {
      const ux = bx / bLen;
      const uy = by / bLen;
      const cosHalf = ux * n1x + uy * n1y;
      const miterLen = Math.abs(cosHalf) > 0.2 ? worldOffset / cosHalf : worldOffset;
      result.push([curr[0] + ux * miterLen, curr[1] + uy * miterLen]);
    }
  }

  const newArea = signedArea2D(result);
  if (newArea <= 1e-5 || hasSelfIntersection(result)) {
    return {
      ok: false,
      error: 'Wall thickness offset collapses or self-intersects the contour. Reduce wall thickness.',
    };
  }
  // Ensure no edge inverted direction (which occurs when opposite edges cross completely)
  for (let i = 0; i < n; i++) {
    const oA = ccw[i];
    const oB = ccw[(i + 1) % n];
    const nA = result[i];
    const nB = result[(i + 1) % n];
    const dot = (oB[0] - oA[0]) * (nB[0] - nA[0]) + (oB[1] - oA[1]) * (nB[1] - nA[1]);
    if (dot <= 1e-5) {
      return {
        ok: false,
        error: 'Wall thickness offset collapses or inverts an edge. Reduce wall thickness.',
      };
    }
  }
  return { ok: true, contour: result };
}

/**
 * R3.2: Validates rectangular openings (doors/windows) against face length, height, and pairwise overlap.
 */
export function validateVolumeOpenings(
  volume: ExtrudedVolumeData,
  measurement?: MeasurementConfig,
): VolumeValidationResult {
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;
  const n = volume.contour.length;
  if (n < 3) return { ok: false, error: 'Volume contour needs at least 3 points.' };
  if (volume.heightMeters <= 0 || !Number.isFinite(volume.heightMeters)) {
    return { ok: false, error: 'Volume height must be positive.' };
  }

  const byFace = new Map<number, ExtrudedVolumeOpening[]>();
  for (const op of volume.openings) {
    if (op.faceIndex < 0 || op.faceIndex >= n) {
      return { ok: false, error: `Opening "${op.id}" references invalid face ${op.faceIndex}.` };
    }
    const a = volume.contour[op.faceIndex];
    const b = volume.contour[(op.faceIndex + 1) % n];
    const faceLenMeters = Math.hypot(b[0] - a[0], b[1] - a[1]) * mPerUnit;

    if (op.widthMeters <= 0 || op.heightMeters <= 0) {
      return { ok: false, error: `Opening "${op.id}" dimensions must be positive.` };
    }
    if (op.offsetAlongFace < 0 || op.offsetAlongFace + op.widthMeters > faceLenMeters + 1e-4) {
      return {
        ok: false,
        error: `Opening "${op.id}" (${op.widthMeters} m) exceeds face ${op.faceIndex} length (${faceLenMeters.toFixed(2)} m).`,
      };
    }
    if (op.sillHeightMeters < 0 || op.sillHeightMeters + op.heightMeters > volume.heightMeters + 1e-4) {
      return {
        ok: false,
        error: `Opening "${op.id}" exceeds wall height (${volume.heightMeters} m).`,
      };
    }

    const list = byFace.get(op.faceIndex) ?? [];
    for (const other of list) {
      const overlapX =
        op.offsetAlongFace < other.offsetAlongFace + other.widthMeters - 1e-4 &&
        other.offsetAlongFace < op.offsetAlongFace + op.widthMeters - 1e-4;
      const overlapY =
        op.sillHeightMeters < other.sillHeightMeters + other.heightMeters - 1e-4 &&
        other.sillHeightMeters < op.sillHeightMeters + op.heightMeters - 1e-4;
      if (overlapX && overlapY) {
        return {
          ok: false,
          error: `Opening "${op.id}" overlaps opening "${other.id}" on face ${op.faceIndex}.`,
        };
      }
    }
    list.push(op);
    byFace.set(op.faceIndex, list);
  }

  return { ok: true };
}

export interface BuiltVolumeResult {
  ok: true;
  geometry: THREE.BufferGeometry;
  wallFaceCount: number;
  openingCount: number;
}

/**
 * R3.1 & R3.2: Builds a clean parametric 3D wall/volume BufferGeometry from `ExtrudedVolumeData`,
 * carving rectangular door/window openings along wall faces while preserving outward normals and exact scale.
 */
export function buildParametricVolumeGeometry(
  volume: ExtrudedVolumeData,
  measurement?: MeasurementConfig,
): BuiltVolumeResult | { ok: false; error: string } {
  const mPerUnit =
    measurement?.calibrated && measurement.metersPerWorldUnit > 0
      ? measurement.metersPerWorldUnit
      : 1;

  const openCheck = validateVolumeOpenings(volume, measurement);
  if (!openCheck.ok) return openCheck;

  const ccw =
    signedArea2D(volume.contour) >= 0
      ? volume.contour.slice()
      : volume.contour.slice().reverse();

  const worldHeight = volume.heightMeters / mPerUnit;
  const worldThick = volume.wallThicknessMeters / mPerUnit;

  let outerRing: Array<[number, number]>;
  let innerRing: Array<[number, number]> | null = null;

  if (worldThick > 1e-4) {
    const signedThick = volume.offsetDirection === 'outward' ? -worldThick : worldThick;
    const offsetRes = computeOffsetContour(ccw, signedThick);
    if (!offsetRes.ok) return offsetRes;
    if (volume.offsetDirection === 'outward') {
      outerRing = offsetRes.contour;
      innerRing = ccw;
    } else {
      outerRing = ccw;
      innerRing = offsetRes.contour;
    }
  } else {
    outerRing = ccw;
  }

  const basis = computePlaneBasis(volume.planeNormal, volume.planeTangent);
  const toWorld = (u: number, v: number, h: number): [number, number, number] => [
    volume.planeOrigin[0] + basis.tangent.x * u + basis.bitangent.x * v + basis.normal.x * h,
    volume.planeOrigin[1] + basis.tangent.y * u + basis.bitangent.y * v + basis.normal.y * h,
    volume.planeOrigin[2] + basis.tangent.z * u + basis.bitangent.z * v + basis.normal.z * h,
  ];

  const positions: number[] = [];
  const pushQuad = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
  ) => {
    positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  };

  // Helper to emit wall segments on a face with rectangular openings cut cleanly (left, right, sill, lintel)
  const emitWallFaceWithOpenings = (
    a: [number, number],
    b: [number, number],
    faceOpenings: ExtrudedVolumeOpening[],
    reverseWinding: boolean,
  ) => {
    const edgeLenWorld = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (edgeLenWorld < 1e-6) return;
    const sorted = [...faceOpenings].sort((x, y) => x.offsetAlongFace - y.offsetAlongFace);

    const interp = (frac: number): [number, number] => [
      a[0] + (b[0] - a[0]) * frac,
      a[1] + (b[1] - a[1]) * frac,
    ];

    const emitPanel = (f0: number, f1: number, h0: number, h1: number) => {
      if (f1 - f0 <= 1e-5 || h1 - h0 <= 1e-5) return;
      const pA = interp(f0);
      const pB = interp(f1);
      const q0 = toWorld(pA[0], pA[1], h0);
      const q1 = toWorld(pB[0], pB[1], h0);
      const q2 = toWorld(pB[0], pB[1], h1);
      const q3 = toWorld(pA[0], pA[1], h1);
      if (reverseWinding) {
        pushQuad(q0, q3, q2, q1);
      } else {
        pushQuad(q0, q1, q2, q3);
      }
    };

    let cursorFrac = 0;
    for (const op of sorted) {
      const startFrac = Math.max(0, Math.min(1, op.offsetAlongFace / mPerUnit / edgeLenWorld));
      const endFrac = Math.max(
        startFrac,
        Math.min(1, (op.offsetAlongFace + op.widthMeters) / mPerUnit / edgeLenWorld),
      );
      const sillH = Math.max(0, op.sillHeightMeters / mPerUnit);
      const headH = Math.min(worldHeight, (op.sillHeightMeters + op.heightMeters) / mPerUnit);

      // Full-height wall segment before this opening
      emitPanel(cursorFrac, startFrac, 0, worldHeight);
      // Below sill (for windows)
      emitPanel(startFrac, endFrac, 0, sillH);
      // Above lintel (above door/window)
      emitPanel(startFrac, endFrac, headH, worldHeight);
      cursorFrac = endFrac;
    }
    emitPanel(cursorFrac, 1, 0, worldHeight);
  };

  const n = outerRing.length;
  for (let i = 0; i < n; i++) {
    const oA = outerRing[i];
    const oB = outerRing[(i + 1) % n];
    const faceOps = volume.openings.filter((o) => o.faceIndex === i);
    emitWallFaceWithOpenings(oA, oB, faceOps, false);

    if (innerRing) {
      const iA = innerRing[i];
      const iB = innerRing[(i + 1) % n];
      emitWallFaceWithOpenings(iA, iB, faceOps, true);

      // Top cap strip of wall thickness
      pushQuad(
        toWorld(oA[0], oA[1], worldHeight),
        toWorld(oB[0], oB[1], worldHeight),
        toWorld(iB[0], iB[1], worldHeight),
        toWorld(iA[0], iA[1], worldHeight),
      );
      // Bottom strip of wall thickness
      pushQuad(
        toWorld(oA[0], oA[1], 0),
        toWorld(iA[0], iA[1], 0),
        toWorld(iB[0], iB[1], 0),
        toWorld(oB[0], oB[1], 0),
      );
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return {
    ok: true,
    geometry,
    wallFaceCount: n,
    openingCount: volume.openings.length,
  };
}
