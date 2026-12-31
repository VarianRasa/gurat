import * as THREE from 'three';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../core/types';
import { computeFillTextureUv } from '../utils/ImagePixelSampler';

export interface PlaneBasis {
  normal: THREE.Vector3;
  tangent: THREE.Vector3;
  bitangent: THREE.Vector3;
}

export interface ProjectedPlaneContour {
  origin: Vec3;
  normal: Vec3;
  tangent: Vec3;
  contour: Array<[number, number]>;
}

export interface PortalFrameArtworkOptions {
  canvasId: string;
  layerId: string;
  groupId: string;
  backgroundColor: string;
  borderColor?: string;
  outerSize?: number;
  holeSize?: number;
  fillId: string;
  borderStrokeId: string;
}

const DEFAULT_MIN_DIST = 1e-4;
const MIN_POLYGON_AREA = 1e-8;
const MIN_TRI_CROSS2 = 1e-14;
const MIN_VEC_LEN_SQ = 1e-12;
const MIN_PROJ_LEN_SQ = 1e-10;
const MIN_DET = 1e-12;

const DEFAULT_PORTAL_OUTER_SIZE = 3.2;
const DEFAULT_PORTAL_HOLE_SIZE = 2.0;
const DEFAULT_PORTAL_HOLE_RATIO = 0.625;
const DEFAULT_BORDER_COLOR = '#1e293b';
const PORTAL_BORDER_STROKE_SIZE = 0.032;
const PORTAL_BORDER_SEGMENTS_PER_EDGE = 5;
const PORTAL_BORDER_WOBBLE_AMPLITUDE = 0.006;

// Reusable scratch objects for raycastFillPolygon.
const _invMatrix = new THREE.Matrix4();
const _worldRay = new THREE.Ray();
const _localRay = new THREE.Ray();
const _plane = new THREE.Plane();
const _originVec = new THREE.Vector3();
const _localHit = new THREE.Vector3();
const _worldHit = new THREE.Vector3();
const _worldToHit = new THREE.Vector3();

function isFinitePoint2D(p: readonly [number, number]): boolean {
  return Number.isFinite(p[0]) && Number.isFinite(p[1]);
}

function isFiniteVec3Tuple(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function hasNonFiniteInRing(ring: ReadonlyArray<[number, number]>): boolean {
  for (let i = 0; i < ring.length; i++) {
    if (!isFinitePoint2D(ring[i])) {
      return true;
    }
  }
  return false;
}

function signedArea2D(points: ReadonlyArray<[number, number]>): number {
  const count = points.length;
  if (count < 3) {
    return 0;
  }
  // Shift by first vertex to avoid catastrophic cancellation far from origin.
  const x0 = points[0][0];
  const y0 = points[0][1];
  let sum = 0;
  for (let i = 1; i < count - 1; i++) {
    const x1 = points[i][0] - x0;
    const y1 = points[i][1] - y0;
    const x2 = points[i + 1][0] - x0;
    const y2 = points[i + 1][1] - y0;
    sum += x1 * y2 - x2 * y1;
  }
  return sum * 0.5;
}

function createEmptyFillGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([], 2));
  geometry.setIndex([]);
  return geometry;
}

function isPointInRing2D(
  px: number,
  py: number,
  ring: ReadonlyArray<[number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersects = (yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

export function sanitizeContour2D(
  points: ReadonlyArray<[number, number]>,
  minDist = DEFAULT_MIN_DIST,
): Array<[number, number]> {
  const threshold = Number.isFinite(minDist) && minDist >= 0 ? minDist : DEFAULT_MIN_DIST;
  const thresholdSq = threshold * threshold;
  const result: Array<[number, number]> = [];

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (!isFinitePoint2D(pt)) {
      continue;
    }
    if (result.length > 0) {
      const prev = result[result.length - 1];
      const dx = pt[0] - prev[0];
      const dy = pt[1] - prev[1];
      if (dx * dx + dy * dy <= thresholdSq) {
        continue;
      }
    }
    result.push([pt[0], pt[1]]);
  }

  while (result.length > 1) {
    const first = result[0];
    const last = result[result.length - 1];
    const dx = last[0] - first[0];
    const dy = last[1] - first[1];
    if (dx * dx + dy * dy <= thresholdSq) {
      result.pop();
    } else {
      break;
    }
  }

  return result;
}

export function computePlaneBasis(normal: Vec3, preferredTangent?: Vec3): PlaneBasis {
  const n = isFiniteVec3Tuple(normal)
    ? new THREE.Vector3(normal[0], normal[1], normal[2])
    : new THREE.Vector3(0, 0, 1);

  if (n.lengthSq() < MIN_VEC_LEN_SQ) {
    n.set(0, 0, 1);
  } else {
    n.normalize();
  }

  const t = new THREE.Vector3();
  let hasTangent = false;

  if (preferredTangent && isFiniteVec3Tuple(preferredTangent)) {
    t.set(preferredTangent[0], preferredTangent[1], preferredTangent[2]);
    const proj = t.dot(n);
    t.addScaledVector(n, -proj);
    if (t.lengthSq() >= MIN_PROJ_LEN_SQ) {
      t.normalize();
      hasTangent = true;
    }
  }

  if (!hasTangent) {
    if (Math.abs(n.y) < 0.9) {
      // For +Z normal, cross((0, 1, 0), (0, 0, 1)) = (+1, 0, 0).
      t.set(n.z, 0, -n.x);
    } else {
      // For +Y normal, cross(n, (0, 0, 1)) = (+1, 0, 0).
      t.set(n.y, -n.x, 0);
    }
    t.normalize();
  }

  const b = new THREE.Vector3().crossVectors(n, t).normalize();
  return { normal: n, tangent: t, bitangent: b };
}

export function projectWorldPointsToPlane2D(
  worldPoints: readonly Vec3[],
  origin: Vec3,
  normal: Vec3,
  tangent?: Vec3,
): ProjectedPlaneContour {
  const safeOrigin: Vec3 = [
    Number.isFinite(origin[0]) ? origin[0] : 0,
    Number.isFinite(origin[1]) ? origin[1] : 0,
    Number.isFinite(origin[2]) ? origin[2] : 0,
  ];
  const basis = computePlaneBasis(normal, tangent);
  const projected: Array<[number, number]> = [];

  for (let i = 0; i < worldPoints.length; i++) {
    const wp = worldPoints[i];
    if (!isFiniteVec3Tuple(wp)) {
      continue;
    }
    const dx = wp[0] - safeOrigin[0];
    const dy = wp[1] - safeOrigin[1];
    const dz = wp[2] - safeOrigin[2];
    const u = dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z;
    const v = dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z;
    if (Number.isFinite(u) && Number.isFinite(v)) {
      projected.push([u, v]);
    }
  }

  return {
    origin: safeOrigin,
    normal: [basis.normal.x, basis.normal.y, basis.normal.z],
    tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
    contour: sanitizeContour2D(projected),
  };
}

export function buildFillGeometry(fill: FillPolygonData): THREE.BufferGeometry {
  if (
    !isFiniteVec3Tuple(fill.planeOrigin) ||
    !isFiniteVec3Tuple(fill.planeNormal) ||
    !isFiniteVec3Tuple(fill.planeTangent)
  ) {
    return createEmptyFillGeometry();
  }
  if (hasNonFiniteInRing(fill.contour)) {
    return createEmptyFillGeometry();
  }

  const rawHoles = fill.holes ?? [];
  for (let i = 0; i < rawHoles.length; i++) {
    if (hasNonFiniteInRing(rawHoles[i])) {
      return createEmptyFillGeometry();
    }
  }

  const outer = sanitizeContour2D(fill.contour);
  if (outer.length < 3) {
    return createEmptyFillGeometry();
  }
  const outerArea = signedArea2D(outer);
  if (!Number.isFinite(outerArea) || Math.abs(outerArea) <= MIN_POLYGON_AREA) {
    return createEmptyFillGeometry();
  }
  // Normalize outer contour to CCW in local (tangent, bitangent) space.
  if (outerArea < 0) {
    outer.reverse();
  }

  const validHoles: Array<Array<[number, number]>> = [];
  for (let i = 0; i < rawHoles.length; i++) {
    const hole = sanitizeContour2D(rawHoles[i]);
    if (hole.length < 3) {
      continue;
    }
    const holeArea = signedArea2D(hole);
    if (!Number.isFinite(holeArea) || Math.abs(holeArea) <= MIN_POLYGON_AREA) {
      continue;
    }
    // Normalize holes to CW in local (tangent, bitangent) space.
    if (holeArea > 0) {
      hole.reverse();
    }
    validHoles.push(hole);
  }

  const contourVec2 = outer.map(([u, v]) => new THREE.Vector2(u, v));
  const holeVec2s = validHoles.map((hole) => hole.map(([u, v]) => new THREE.Vector2(u, v)));

  let rawFaces: number[][];
  try {
    rawFaces = THREE.ShapeUtils.triangulateShape(contourVec2, holeVec2s);
  } catch {
    return createEmptyFillGeometry();
  }

  if (rawFaces.length === 0) {
    return createEmptyFillGeometry();
  }

  const allPoints2D: Array<[number, number]> = outer.slice();
  for (let i = 0; i < validHoles.length; i++) {
    const hole = validHoles[i];
    for (let j = 0; j < hole.length; j++) {
      allPoints2D.push(hole[j]);
    }
  }

  const vertexCount = allPoints2D.length;
  const indices: number[] = [];

  for (let i = 0; i < rawFaces.length; i++) {
    const face = rawFaces[i];
    if (!face || face.length !== 3) {
      continue;
    }
    const ia = face[0];
    const ib = face[1];
    const ic = face[2];
    if (
      ia < 0 ||
      ib < 0 ||
      ic < 0 ||
      ia >= vertexCount ||
      ib >= vertexCount ||
      ic >= vertexCount ||
      ia === ib ||
      ib === ic ||
      ic === ia
    ) {
      continue;
    }
    const pa = allPoints2D[ia];
    const pb = allPoints2D[ib];
    const pc = allPoints2D[ic];
    const cross2 = (pb[0] - pa[0]) * (pc[1] - pa[1]) - (pb[1] - pa[1]) * (pc[0] - pa[0]);
    if (!Number.isFinite(cross2) || Math.abs(cross2) <= MIN_TRI_CROSS2) {
      continue;
    }
    // Enforce CCW 2D winding so (p1 - p0) x (p2 - p0) aligns with +planeNormal.
    if (cross2 < 0) {
      indices.push(ia, ic, ib);
    } else {
      indices.push(ia, ib, ic);
    }
  }

  if (indices.length === 0) {
    return createEmptyFillGeometry();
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
  const nx = basis.normal.x;
  const ny = basis.normal.y;
  const nz = basis.normal.z;

  const positions = new Float32Array(vertexCount * 3);
  const normals = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);

  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  if (fill.texture) {
    for (let i = 0; i < vertexCount; i++) {
      const pu = allPoints2D[i][0];
      const pv = allPoints2D[i][1];
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }
  }
  const uvBounds = { minU, maxU, minV, maxV };

  for (let i = 0; i < vertexCount; i++) {
    const u = allPoints2D[i][0];
    const v = allPoints2D[i][1];
    const px = ox + tx * u + bx * v;
    const py = oy + ty * u + by * v;
    const pz = oz + tz * u + bz * v;
    if (
      !Number.isFinite(px) ||
      !Number.isFinite(py) ||
      !Number.isFinite(pz) ||
      !Number.isFinite(u) ||
      !Number.isFinite(v)
    ) {
      return createEmptyFillGeometry();
    }
    const p3 = i * 3;
    const p2 = i * 2;
    positions[p3] = px;
    positions[p3 + 1] = py;
    positions[p3 + 2] = pz;
    normals[p3] = nx;
    normals[p3 + 1] = ny;
    normals[p3 + 2] = nz;
    if (fill.texture) {
      const [tu, tv] = computeFillTextureUv(u, v, uvBounds, fill.texture);
      uvs[p2] = tu;
      uvs[p2 + 1] = tv;
    } else {
      uvs[p2] = u;
      uvs[p2 + 1] = v;
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(new THREE.Uint32BufferAttribute(indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function isPointInFillPolygon(
  point2D: [number, number],
  contour: ReadonlyArray<[number, number]>,
  holes?: ReadonlyArray<ReadonlyArray<[number, number]>>,
): boolean {
  if (!isFinitePoint2D(point2D) || hasNonFiniteInRing(contour)) {
    return false;
  }
  const cleanContour = sanitizeContour2D(contour);
  if (cleanContour.length < 3 || Math.abs(signedArea2D(cleanContour)) <= MIN_POLYGON_AREA) {
    return false;
  }

  const [px, py] = point2D;
  if (!isPointInRing2D(px, py, cleanContour)) {
    return false;
  }

  if (holes) {
    for (let i = 0; i < holes.length; i++) {
      const hole = holes[i];
      if (hasNonFiniteInRing(hole)) {
        return false;
      }
      const cleanHole = sanitizeContour2D(hole);
      if (
        cleanHole.length >= 3 &&
        Math.abs(signedArea2D(cleanHole)) > MIN_POLYGON_AREA &&
        isPointInRing2D(px, py, cleanHole)
      ) {
        return false;
      }
    }
  }

  return true;
}

export function raycastFillPolygon(
  ray: THREE.Ray,
  fill: FillPolygonData,
  worldMatrix?: THREE.Matrix4,
): { worldPos: Vec3; distance: number } | null {
  if (
    !isFiniteVec3(ray.origin) ||
    !isFiniteVec3(ray.direction) ||
    ray.direction.lengthSq() < MIN_VEC_LEN_SQ
  ) {
    return null;
  }
  if (
    !isFiniteVec3Tuple(fill.planeOrigin) ||
    !isFiniteVec3Tuple(fill.planeNormal) ||
    !isFiniteVec3Tuple(fill.planeTangent) ||
    hasNonFiniteInRing(fill.contour)
  ) {
    return null;
  }
  if (fill.holes) {
    for (let i = 0; i < fill.holes.length; i++) {
      if (hasNonFiniteInRing(fill.holes[i])) {
        return null;
      }
    }
  }

  _worldRay.origin.copy(ray.origin);
  _worldRay.direction.copy(ray.direction).normalize();

  const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
  _originVec.set(fill.planeOrigin[0], fill.planeOrigin[1], fill.planeOrigin[2]);
  _plane.setFromNormalAndCoplanarPoint(basis.normal, _originVec);

  if (worldMatrix) {
    const det = worldMatrix.determinant();
    if (!Number.isFinite(det) || Math.abs(det) < MIN_DET) {
      return null;
    }
    _invMatrix.copy(worldMatrix).invert();
    _localRay.copy(_worldRay).applyMatrix4(_invMatrix);
    if (
      !isFiniteVec3(_localRay.origin) ||
      !isFiniteVec3(_localRay.direction) ||
      _localRay.direction.lengthSq() < MIN_VEC_LEN_SQ
    ) {
      return null;
    }
    if (!_localRay.intersectPlane(_plane, _localHit) || !isFiniteVec3(_localHit)) {
      return null;
    }
    _worldHit.copy(_localHit).applyMatrix4(worldMatrix);
    if (!isFiniteVec3(_worldHit)) {
      return null;
    }
    _worldToHit.subVectors(_worldHit, _worldRay.origin);
    if (_worldToHit.dot(_worldRay.direction) < 0) {
      return null;
    }
  } else {
    if (!_worldRay.intersectPlane(_plane, _localHit) || !isFiniteVec3(_localHit)) {
      return null;
    }
    _worldHit.copy(_localHit);
  }

  const dx = _localHit.x - fill.planeOrigin[0];
  const dy = _localHit.y - fill.planeOrigin[1];
  const dz = _localHit.z - fill.planeOrigin[2];
  const u = dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z;
  const v = dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z;

  if (!isPointInFillPolygon([u, v], fill.contour, fill.holes)) {
    return null;
  }

  const distance = _worldHit.distanceTo(_worldRay.origin);
  if (!Number.isFinite(distance)) {
    return null;
  }

  return {
    worldPos: [_worldHit.x, _worldHit.y, _worldHit.z],
    distance,
  };
}

export function createPortalFrameArtwork(opts: PortalFrameArtworkOptions): {
  fill: FillPolygonData;
  borderStroke: StrokeData;
} {
  const outerSize =
    opts.outerSize !== undefined && Number.isFinite(opts.outerSize) && opts.outerSize > 0
      ? opts.outerSize
      : DEFAULT_PORTAL_OUTER_SIZE;
  let holeSize: number;
  if (opts.holeSize === undefined) {
    holeSize =
      outerSize > DEFAULT_PORTAL_HOLE_SIZE
        ? DEFAULT_PORTAL_HOLE_SIZE
        : outerSize * DEFAULT_PORTAL_HOLE_RATIO;
  } else if (Number.isFinite(opts.holeSize) && opts.holeSize > 0 && opts.holeSize < outerSize) {
    holeSize = opts.holeSize;
  } else {
    holeSize = outerSize * DEFAULT_PORTAL_HOLE_RATIO;
  }

  const outerHalf = outerSize * 0.5;
  const holeHalf = holeSize * 0.5;

  // Outer matte frame (CCW) with centered rectangular window cutout (CW).
  const contour: Array<[number, number]> = [
    [-outerHalf, -outerHalf],
    [outerHalf, -outerHalf],
    [outerHalf, outerHalf],
    [-outerHalf, outerHalf],
  ];
  const hole: Array<[number, number]> = [
    [-holeHalf, -holeHalf],
    [-holeHalf, holeHalf],
    [holeHalf, holeHalf],
    [holeHalf, -holeHalf],
  ];

  const fill: FillPolygonData = {
    id: opts.fillId,
    groupId: opts.groupId,
    guideId: null,
    canvasId: opts.canvasId,
    canvasLayerId: opts.layerId,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour,
    holes: [hole],
    material: {
      ...createDefaultMaterial(),
      color: opts.backgroundColor,
      opacity: 1,
      mode: 'shadeless',
    },
  };

  // Closed hand-drawn-style inner window border stroke (deterministic subtle wobble).
  const corners: ReadonlyArray<[number, number]> = [
    [-holeHalf, -holeHalf],
    [holeHalf, -holeHalf],
    [holeHalf, holeHalf],
    [-holeHalf, holeHalf],
  ];
  const totalSegments = corners.length * PORTAL_BORDER_SEGMENTS_PER_EDGE;
  const points: StrokePoint[] = [];

  for (let edgeIdx = 0; edgeIdx < corners.length; edgeIdx++) {
    const start = corners[edgeIdx];
    const end = corners[(edgeIdx + 1) % corners.length];
    const ex = end[0] - start[0];
    const ey = end[1] - start[1];
    const edgeLen = Math.hypot(ex, ey) || 1;
    // Outward 2D normal pointing from window edge into the matte border.
    const outX = ey / edgeLen;
    const outY = -ex / edgeLen;

    for (let seg = 0; seg < PORTAL_BORDER_SEGMENTS_PER_EDGE; seg++) {
      const f = seg / PORTAL_BORDER_SEGMENTS_PER_EDGE;
      const globalIdx = edgeIdx * PORTAL_BORDER_SEGMENTS_PER_EDGE + seg;
      const envelope = Math.sin(f * Math.PI);
      const wobble =
        envelope * Math.sin(globalIdx * 1.7 + edgeIdx * 0.9) * PORTAL_BORDER_WOBBLE_AMPLITUDE;
      const px = start[0] + ex * f + outX * wobble;
      const py = start[1] + ey * f + outY * wobble;
      const pressure = 0.88 + 0.1 * Math.abs(Math.sin(globalIdx * 0.85));
      points.push({
        position: [px, py, 0],
        normal: [0, 0, 1],
        pressure,
        tilt: [0, 0],
        t: globalIdx / totalSegments,
      });
    }
  }

  // Close the border loop cleanly back at the first corner.
  points.push({
    position: [corners[0][0], corners[0][1], 0],
    normal: [0, 0, 1],
    pressure: points[0].pressure,
    tilt: [0, 0],
    t: 1,
  });

  const borderStroke: StrokeData = {
    id: opts.borderStrokeId,
    groupId: opts.groupId,
    guideId: null,
    canvasId: opts.canvasId,
    canvasLayerId: opts.layerId,
    brushId: 'technical-pen',
    size: PORTAL_BORDER_STROKE_SIZE,
    material: {
      ...createDefaultMaterial(),
      color: opts.borderColor ?? DEFAULT_BORDER_COLOR,
      opacity: 1,
      mode: 'shadeless',
    },
    points,
  };

  return { fill, borderStroke };
}

export interface CoplanarFillLayerPlacement {
  readonly stackIndex: number;
  readonly hasCoplanarOverlap: boolean;
  readonly normalOffset: Vec3;
  readonly renderOrder: number;
  readonly polygonOffsetFactor: number;
  readonly polygonOffsetUnits: number;
}

const COPLANAR_NORMAL_DOT_MIN = 0.995;
const COPLANAR_PLANE_DIST_MAX = 0.02;
const COPLANAR_AABB_PAD = 0.005;

/**
 * Computes deterministic non-z-fighting depth separation and render order for coplanar
 * overlapping world-space Fill polygons (e.g. a window fill painted on top of a wall fill).
 * Keeps non-overlapping siblings on the same stack level and keeps all fills behind strokes
 * (renderOrder < 0 and normal lift < flat stroke SURFACE_BIAS = 0.002).
 */
export function computeCoplanarFillLayerMap(
  fills: Iterable<FillPolygonData>,
  groupOrder?: ReadonlyMap<string, number>,
): Map<string, CoplanarFillLayerPlacement> {
  interface Entry {
    fill: FillPolygonData;
    orderIdx: number;
    groupIdx: number;
    normal: THREE.Vector3;
    origin: THREE.Vector3;
    minX: number;
    minY: number;
    minZ: number;
    maxX: number;
    maxY: number;
    maxZ: number;
  }

  const worldEntries: Entry[] = [];
  let seq = 0;
  for (const fill of fills) {
    if ((fill.canvasId ?? null) !== null) continue;
    const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
    const ox = Number.isFinite(fill.planeOrigin[0]) ? fill.planeOrigin[0] : 0;
    const oy = Number.isFinite(fill.planeOrigin[1]) ? fill.planeOrigin[1] : 0;
    const oz = Number.isFinite(fill.planeOrigin[2]) ? fill.planeOrigin[2] : 0;

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (const [u, v] of fill.contour) {
      if (!Number.isFinite(u) || !Number.isFinite(v)) continue;
      const wx = ox + basis.tangent.x * u + basis.bitangent.x * v;
      const wy = oy + basis.tangent.y * u + basis.bitangent.y * v;
      const wz = oz + basis.tangent.z * u + basis.bitangent.z * v;
      if (wx < minX) minX = wx;
      if (wy < minY) minY = wy;
      if (wz < minZ) minZ = wz;
      if (wx > maxX) maxX = wx;
      if (wy > maxY) maxY = wy;
      if (wz > maxZ) maxZ = wz;
    }
    if (!Number.isFinite(minX)) {
      minX = maxX = ox;
      minY = maxY = oy;
      minZ = maxZ = oz;
    }

    worldEntries.push({
      fill,
      orderIdx: seq++,
      groupIdx: groupOrder?.get(fill.groupId) ?? 0,
      normal: basis.normal,
      origin: new THREE.Vector3(ox, oy, oz),
      minX,
      minY,
      minZ,
      maxX,
      maxY,
      maxZ,
    });
  }

  // Sort by group stacking order first, then creation/array order within a group
  worldEntries.sort((a, b) => a.groupIdx - b.groupIdx || a.orderIdx - b.orderIdx);

  const count = worldEntries.length;
  const stackIndices = new Array<number>(count).fill(0);
  const hasOverlap = new Array<boolean>(count).fill(false);
  const diff = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    const cur = worldEntries[i];
    let maxBelow = -1;
    for (let j = 0; j < i; j++) {
      const prev = worldEntries[j];
      // Different animation frames never render simultaneously when exporting/playing
      if (
        cur.fill.frameIndex !== undefined &&
        prev.fill.frameIndex !== undefined &&
        cur.fill.frameIndex !== prev.fill.frameIndex
      ) {
        continue;
      }
      if (Math.abs(cur.normal.dot(prev.normal)) < COPLANAR_NORMAL_DOT_MIN) continue;
      diff.subVectors(cur.origin, prev.origin);
      if (Math.abs(diff.dot(prev.normal)) > COPLANAR_PLANE_DIST_MAX) continue;
      const boxesOverlap =
        cur.minX <= prev.maxX + COPLANAR_AABB_PAD &&
        cur.maxX >= prev.minX - COPLANAR_AABB_PAD &&
        cur.minY <= prev.maxY + COPLANAR_AABB_PAD &&
        cur.maxY >= prev.minY - COPLANAR_AABB_PAD &&
        cur.minZ <= prev.maxZ + COPLANAR_AABB_PAD &&
        cur.maxZ >= prev.minZ - COPLANAR_AABB_PAD;
      if (!boxesOverlap) continue;

      hasOverlap[i] = true;
      hasOverlap[j] = true;
      if (stackIndices[j] > maxBelow) {
        maxBelow = stackIndices[j];
      }
    }
    if (maxBelow >= 0) {
      stackIndices[i] = maxBelow + 1;
    }
  }

  const result = new Map<string, CoplanarFillLayerPlacement>();
  for (let i = 0; i < count; i++) {
    const entry = worldEntries[i];
    const k = stackIndices[i];
    const overlapped = hasOverlap[i];
    if (!overlapped) {
      result.set(entry.fill.id, {
        stackIndex: 0,
        hasCoplanarOverlap: false,
        normalOffset: [0, 0, 0],
        renderOrder: -1,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      continue;
    }

    // Sub-millimeter separation along planeNormal stays strictly below flat stroke SURFACE_BIAS (0.002)
    // while exceeding 24-bit depth-buffer precision across camera distances & grazing orbit angles.
    const lift =
      k <= 0
        ? 0
        : k <= 2
          ? k * 0.0007
          : 0.0014 + Math.min(0.00045, (k - 2) * 0.00015);
    result.set(entry.fill.id, {
      stackIndex: k,
      hasCoplanarOverlap: true,
      normalOffset: [
        entry.normal.x * lift,
        entry.normal.y * lift,
        entry.normal.z * lift,
      ],
      renderOrder: -50 + Math.min(48, k),
      polygonOffsetFactor: Math.max(0.25, 1.5 - k * 0.25),
      polygonOffsetUnits: Math.max(0.5, 2.5 - k * 0.5),
    });
  }

  return result;
}
