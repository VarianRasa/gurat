import * as THREE from 'three';
import type { CanvasPlaneManager } from '../canvases/CanvasPlaneManager';
import type { CommandHistory } from '../core/CommandHistory';
import type {
  FillPolygonData,
  MirrorPlaneConfig,
  RadialSymmetryConfig,
  ShapeKind,
  StrokeData,
  StrokeMaterialConfig,
  ToolId,
  Vec3,
} from '../core/types';
import { createDefaultRadialSymmetry } from '../core/types';
import {
  computePlaneBasis,
  projectWorldPointsToPlane2D,
  raycastFillPolygon,
} from '../fills/FillGeometryBuilder';
import type { GuideManager } from '../guides/GuideManager';
import type { StageManager } from '../stage/StageManager';
import { doesVacuumHitStroke, pointToSegmentDistanceSq, splitStrokeByEraser } from './EraseMath';
import {
  deformFillContourWithBrushes3D,
  deformStrokePointsWithBrushes3D,
  type LiquifyBrushInput,
} from './LiquifyMath';
import {
  scaleStrokeThickness,
  simplifyStrokePoints,
  smoothStrokePoints,
} from './CurveEditMath';
import {
  clampRadialCount,
  createMirroredStroke,
  createRadialSymmetryStrokes,
  getMirrorPlaneBasis,
  reflectNormalAcrossPlane,
  reflectPointAcrossPlane,
} from './MirrorMath';

export type TransformMode = 'move' | 'rotate' | 'scale';

export interface RestylePatch {
  brushId?: string;
  size?: number;
  materialPatch?: Partial<StrokeMaterialConfig>;
}

export interface ToolControllerHost {
  history: CommandHistory;
  stage: StageManager;
  guides: GuideManager;
  canvases?: CanvasPlaneManager;
  getStrokes(): ReadonlyMap<string, StrokeData>;
  addStroke(stroke: StrokeData): void;
  removeStroke(id: string): void;
  replaceStroke(stroke: StrokeData): void;
  getFills?(): ReadonlyMap<string, FillPolygonData>;
  addFill?(fill: FillPolygonData): void;
  removeFill?(id: string): void;
  replaceFill?(fill: FillPolygonData): void;
  isFrameEditable?(frameIndex: number | undefined): boolean;
}

interface MirrorBasis {
  origin: THREE.Vector3;
  normal: THREE.Vector3;
}

interface TransformEntry {
  before: StrokeData;
  isMirrored: boolean;
}

interface FillTransformEntry {
  before: FillPolygonData;
  isMirrored: boolean;
}

interface TransformSession {
  entries: TransformEntry[];
  fillEntries: FillTransformEntry[];
  defaultPivot: Vec3;
  mirrorBasis: MirrorBasis | null;
}

interface EraseSession {
  prevSelection: string[];
  prevFillSelection: string[];
  before: Map<string, StrokeData>;
  beforeFills: Map<string, FillPolygonData>;
  createdIds: Set<string>;
  changed: boolean;
  hadErase: boolean;
  hadVacuum: boolean;
  hadMirror: boolean;
}

interface LiquifySession {
  beforeStrokes: Map<string, StrokeData>;
  beforeFills: Map<string, FillPolygonData>;
  changed: boolean;
  hadMirror: boolean;
}

const DEFAULT_OFFSET: Vec3 = [0.25, 0, 0.25];
const MIRROR_DEDUPE_EPS_SQ = 1e-18;
const MIRROR_MATCH_EPS_SQ = 1e-6;
const COPLANAR_EPS = 1e-3;
const CHANGE_EPS = 1e-9;
const MIN_SCALE_ABS = 1e-4;
const MIN_VEC_LEN_SQ = 1e-12;
const MIN_DET = 1e-12;

const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _invMatrix = new THREE.Matrix4();
const _normalMatrix = new THREE.Matrix3();
const _invNormalMatrix = new THREE.Matrix3();

function cloneVec3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

function cloneMirror(m: MirrorPlaneConfig): MirrorPlaneConfig {
  return {
    enabled: m.enabled,
    axis: m.axis,
    position: cloneVec3(m.position),
    rotation: cloneVec3(m.rotation),
  };
}

function cloneRadialSymmetry(r: RadialSymmetryConfig): RadialSymmetryConfig {
  return {
    enabled: Boolean(r.enabled),
    axis: r.axis === 'x' || r.axis === 'y' || r.axis === 'z' ? r.axis : 'y',
    count: clampRadialCount(r.count),
    origin: cloneVec3(r.origin),
  };
}

function strokesMatchApprox(a: StrokeData, b: StrokeData, epsSq = 1e-8): boolean {
  if (a.points.length !== b.points.length) return false;
  for (let i = 0; i < a.points.length; i++) {
    if (distSqVec3(a.points[i].position, b.points[i].position) > epsSq) {
      return false;
    }
  }
  return true;
}

function strokePointsChanged(a: StrokeData, b: StrokeData): boolean {
  if (a.points.length !== b.points.length) return true;
  for (let i = 0; i < a.points.length; i++) {
    const pa = a.points[i].position;
    const pb = b.points[i].position;
    if (
      Math.abs(pa[0] - pb[0]) > CHANGE_EPS ||
      Math.abs(pa[1] - pb[1]) > CHANGE_EPS ||
      Math.abs(pa[2] - pb[2]) > CHANGE_EPS
    ) {
      return true;
    }
  }
  return false;
}

function cloneStroke(stroke: StrokeData): StrokeData {
  return {
    ...(stroke.pixelPaint && { pixelPaint: stroke.pixelPaint }),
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
    ...(stroke.isMaskStroke ? { isMaskStroke: true } : {}),
    ...(stroke.alphaLocked ? { alphaLocked: true } : {}),
    points: stroke.points.map((pt) => ({
      ...pt,
      position: cloneVec3(pt.position),
      normal: cloneVec3(pt.normal),
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    })),
  };
}

function cloneFill(fill: FillPolygonData): FillPolygonData {
  return {
    id: fill.id,
    groupId: fill.groupId,
    guideId: fill.guideId,
    canvasId: fill.canvasId,
    canvasLayerId: fill.canvasLayerId,
    ...(fill.frameIndex !== undefined ? { frameIndex: fill.frameIndex } : {}),
    planeOrigin: cloneVec3(fill.planeOrigin),
    planeNormal: cloneVec3(fill.planeNormal),
    planeTangent: cloneVec3(fill.planeTangent),
    contour: fill.contour.map(([u, v]) => [u, v] as [number, number]),
    ...(fill.holes
      ? { holes: fill.holes.map((hole) => hole.map(([u, v]) => [u, v] as [number, number])) }
      : {}),
    material: { ...fill.material },
    ...(fill.texture
      ? {
          texture: {
            ...fill.texture,
            offset: [fill.texture.offset[0], fill.texture.offset[1]] as [number, number],
          },
        }
      : {}),
  };
}

function worldDeltaToCanvasLocalXY(offset: Vec3, invMatrix: THREE.Matrix4): [number, number] {
  // Apply linear 3x3 part of invMatrix without renormalizing so canvas scale is preserved,
  // and drop local Z so in-plane duplicates stay cleanly on the canvas layer.
  const e = invMatrix.elements;
  return [
    e[0] * offset[0] + e[4] * offset[1] + e[8] * offset[2],
    e[1] * offset[0] + e[5] * offset[1] + e[9] * offset[2],
  ];
}

function translateStroke(
  stroke: StrokeData,
  offset: Vec3,
  newId: string,
  groupId: string,
  canvases?: CanvasPlaneManager,
): StrokeData {
  const cloned = cloneStroke(stroke);
  cloned.id = newId;
  cloned.groupId = groupId;
  if (cloned.canvasId && canvases) {
    const matrix = getCanvasMatrix(canvases, cloned.canvasId);
    if (matrix) {
      _invMatrix.copy(matrix).invert();
      const [lx, ly] = worldDeltaToCanvasLocalXY(offset, _invMatrix);
      for (const pt of cloned.points) {
        pt.position[0] += lx;
        pt.position[1] += ly;
      }
      return cloned;
    }
    cloned.canvasId = null;
    cloned.canvasLayerId = null;
  }
  for (const pt of cloned.points) {
    pt.position[0] += offset[0];
    pt.position[1] += offset[1];
    pt.position[2] += offset[2];
  }
  return cloned;
}

function getCanvasMatrix(canvases: CanvasPlaneManager | undefined, canvasId: string | null | undefined): THREE.Matrix4 | null {
  if (!canvases || !canvasId) return null;
  const group = canvases.getCanvasGroup(canvasId);
  if (!group) return null;
  group.updateMatrixWorld(true);
  if (Math.abs(group.matrixWorld.determinant()) < MIN_DET) return null;
  return group.matrixWorld;
}

function getCanvasWorldToLocalScale(matrix: THREE.Matrix4): number {
  const sx = _tmpVec.setFromMatrixColumn(matrix, 0).length();
  const sy = _tmpVec2.setFromMatrixColumn(matrix, 1).length();
  const minScale = Math.min(sx, sy);
  return minScale > 1e-6 ? minScale : 1;
}

function transformPointByMatrix(p: Vec3, matrix: THREE.Matrix4): Vec3 {
  _tmpVec.set(p[0], p[1], p[2]).applyMatrix4(matrix);
  return [_tmpVec.x, _tmpVec.y, _tmpVec.z];
}

function transformNormalByMatrix(n: Vec3, matrix: THREE.Matrix4): Vec3 {
  _normalMatrix.getNormalMatrix(matrix);
  _tmpVec.set(n[0], n[1], n[2]).applyMatrix3(_normalMatrix);
  if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) {
    _tmpVec.normalize();
  }
  return [_tmpVec.x, _tmpVec.y, _tmpVec.z];
}

function transformDirectionByMatrix(d: Vec3, matrix: THREE.Matrix4): Vec3 {
  _tmpVec.set(d[0], d[1], d[2]).transformDirection(matrix);
  if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) {
    _tmpVec.normalize();
  }
  return [_tmpVec.x, _tmpVec.y, _tmpVec.z];
}

function fillRingToWorld3D(
  ring: ReadonlyArray<[number, number]>,
  origin: Vec3,
  tangent: THREE.Vector3,
  bitangent: THREE.Vector3,
  matrix: THREE.Matrix4 | null,
): Vec3[] {
  const out: Vec3[] = [];
  for (let i = 0; i < ring.length; i++) {
    const u = ring[i][0];
    const v = ring[i][1];
    const local: Vec3 = [
      origin[0] + tangent.x * u + bitangent.x * v,
      origin[1] + tangent.y * u + bitangent.y * v,
      origin[2] + tangent.z * u + bitangent.z * v,
    ];
    out.push(matrix ? transformPointByMatrix(local, matrix) : local);
  }
  return out;
}

function fillGeometryEquals(a: FillPolygonData, b: FillPolygonData): boolean {
  const holesA = a.holes ?? [];
  const holesB = b.holes ?? [];
  if (
    a.canvasId !== b.canvasId ||
    a.canvasLayerId !== b.canvasLayerId ||
    Math.abs(a.planeOrigin[0] - b.planeOrigin[0]) > CHANGE_EPS ||
    Math.abs(a.planeOrigin[1] - b.planeOrigin[1]) > CHANGE_EPS ||
    Math.abs(a.planeOrigin[2] - b.planeOrigin[2]) > CHANGE_EPS ||
    Math.abs(a.planeNormal[0] - b.planeNormal[0]) > CHANGE_EPS ||
    Math.abs(a.planeNormal[1] - b.planeNormal[1]) > CHANGE_EPS ||
    Math.abs(a.planeNormal[2] - b.planeNormal[2]) > CHANGE_EPS ||
    Math.abs(a.planeTangent[0] - b.planeTangent[0]) > CHANGE_EPS ||
    Math.abs(a.planeTangent[1] - b.planeTangent[1]) > CHANGE_EPS ||
    Math.abs(a.planeTangent[2] - b.planeTangent[2]) > CHANGE_EPS ||
    a.contour.length !== b.contour.length ||
    holesA.length !== holesB.length
  ) {
    return false;
  }
  for (let i = 0; i < a.contour.length; i++) {
    if (
      Math.abs(a.contour[i][0] - b.contour[i][0]) > CHANGE_EPS ||
      Math.abs(a.contour[i][1] - b.contour[i][1]) > CHANGE_EPS
    ) {
      return false;
    }
  }
  for (let h = 0; h < holesA.length; h++) {
    const ha = holesA[h];
    const hb = holesB[h];
    if (ha.length !== hb.length) {
      return false;
    }
    for (let i = 0; i < ha.length; i++) {
      if (
        Math.abs(ha[i][0] - hb[i][0]) > CHANGE_EPS ||
        Math.abs(ha[i][1] - hb[i][1]) > CHANGE_EPS
      ) {
        return false;
      }
    }
  }
  return true;
}

function ringMatchesWorld(
  ringA: readonly Vec3[],
  ringB: readonly Vec3[],
  epsSq: number,
): boolean {
  const n = ringA.length;
  if (n !== ringB.length) return false;
  if (n === 0) return true;

  for (let start = 0; start < n; start++) {
    let fwd = true;
    let rev = true;
    for (let i = 0; i < n; i++) {
      const a = ringA[i];
      if (fwd && distSqVec3(a, ringB[(start + i) % n]) > epsSq) {
        fwd = false;
      }
      if (rev && distSqVec3(a, ringB[(start - i + n) % n]) > epsSq) {
        rev = false;
      }
      if (!fwd && !rev) break;
    }
    if (fwd || rev) return true;
  }
  return false;
}

function fillsMirrorMatch(
  a: FillPolygonData,
  b: FillPolygonData,
  canvases?: CanvasPlaneManager,
): boolean {
  if (a.groupId !== b.groupId || a.contour.length !== b.contour.length) return false;
  const holesA = a.holes ?? [];
  const holesB = b.holes ?? [];
  if (holesA.length !== holesB.length) return false;

  const matrixA = getCanvasMatrix(canvases, a.canvasId);
  const matrixB = getCanvasMatrix(canvases, b.canvasId);
  const basisA = computePlaneBasis(a.planeNormal, a.planeTangent);
  const basisB = computePlaneBasis(b.planeNormal, b.planeTangent);

  const worldContourA = fillRingToWorld3D(
    a.contour,
    a.planeOrigin,
    basisA.tangent,
    basisA.bitangent,
    matrixA,
  );
  const worldContourB = fillRingToWorld3D(
    b.contour,
    b.planeOrigin,
    basisB.tangent,
    basisB.bitangent,
    matrixB,
  );
  if (!ringMatchesWorld(worldContourA, worldContourB, MIRROR_MATCH_EPS_SQ)) {
    return false;
  }

  if (holesA.length === 0) return true;

  const worldHolesA = holesA.map((h) =>
    fillRingToWorld3D(h, a.planeOrigin, basisA.tangent, basisA.bitangent, matrixA),
  );
  const worldHolesB = holesB.map((h) =>
    fillRingToWorld3D(h, b.planeOrigin, basisB.tangent, basisB.bitangent, matrixB),
  );
  const matched = new Array<boolean>(worldHolesB.length).fill(false);
  for (const ha of worldHolesA) {
    let found = false;
    for (let j = 0; j < worldHolesB.length; j++) {
      if (matched[j]) continue;
      if (ringMatchesWorld(ha, worldHolesB[j], MIRROR_MATCH_EPS_SQ)) {
        matched[j] = true;
        found = true;
        break;
      }
    }
    if (!found) return false;
  }
  return true;
}

function createMirroredFill(
  fill: FillPolygonData,
  mirror: MirrorPlaneConfig,
  newId: string,
  canvases: CanvasPlaneManager | undefined,
): FillPolygonData {
  const sourceMatrix = getCanvasMatrix(canvases, fill.canvasId);
  const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);

  const worldOrigin = sourceMatrix
    ? transformPointByMatrix(fill.planeOrigin, sourceMatrix)
    : cloneVec3(fill.planeOrigin);
  const worldNormal = sourceMatrix
    ? transformNormalByMatrix(fill.planeNormal, sourceMatrix)
    : cloneVec3(fill.planeNormal);
  const worldTangent = sourceMatrix
    ? transformDirectionByMatrix([basis.tangent.x, basis.tangent.y, basis.tangent.z], sourceMatrix)
    : ([basis.tangent.x, basis.tangent.y, basis.tangent.z] as Vec3);

  const worldContour = fillRingToWorld3D(
    fill.contour,
    fill.planeOrigin,
    basis.tangent,
    basis.bitangent,
    sourceMatrix,
  );
  const worldHoles = (fill.holes ?? []).map((hole) =>
    fillRingToWorld3D(hole, fill.planeOrigin, basis.tangent, basis.bitangent, sourceMatrix),
  );

  const reflOrigin = reflectPointAcrossPlane(worldOrigin, mirror);
  const reflNormal = reflectNormalAcrossPlane(worldNormal, mirror);
  const reflTangent = reflectNormalAcrossPlane(worldTangent, mirror);
  const reflContourWorld = worldContour.map((pt) => reflectPointAcrossPlane(pt, mirror));
  const reflHolesWorld = worldHoles.map((hole) =>
    hole.map((pt) => reflectPointAcrossPlane(pt, mirror)),
  );

  if (fill.canvasId !== null && sourceMatrix && canvases) {
    _invMatrix.copy(sourceMatrix).invert();
    const targetZ = fill.planeOrigin[2];
    const localOrigin = transformPointByMatrix(reflOrigin, _invMatrix);
    const localContourWorld = reflContourWorld.map((pt) => transformPointByMatrix(pt, _invMatrix));
    const localHolesWorld = reflHolesWorld.map((hole) =>
      hole.map((pt) => transformPointByMatrix(pt, _invMatrix)),
    );

    const isCoplanar =
      Math.abs(localOrigin[2] - targetZ) <= COPLANAR_EPS &&
      localContourWorld.every((pt) => Math.abs(pt[2] - targetZ) <= COPLANAR_EPS) &&
      localHolesWorld.every((hole) =>
        hole.every((pt) => Math.abs(pt[2] - targetZ) <= COPLANAR_EPS),
      );

    if (isCoplanar) {
      _invNormalMatrix.getNormalMatrix(_invMatrix);
      _tmpVec.set(reflNormal[0], reflNormal[1], reflNormal[2]).applyMatrix3(_invNormalMatrix);
      if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
      const localNormal: Vec3 = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
      const localTangent = transformDirectionByMatrix(reflTangent, _invMatrix);

      const projectedOuter = projectWorldPointsToPlane2D(
        localContourWorld,
        localOrigin,
        localNormal,
        localTangent,
      );
      const projectedHoles = localHolesWorld.map(
        (hole) =>
          projectWorldPointsToPlane2D(hole, projectedOuter.origin, projectedOuter.normal, projectedOuter.tangent)
            .contour,
      );
      return {
        id: newId,
        groupId: fill.groupId,
        guideId: fill.guideId,
        canvasId: fill.canvasId,
        canvasLayerId: fill.canvasLayerId,
        ...(fill.frameIndex !== undefined ? { frameIndex: fill.frameIndex } : {}),
        planeOrigin: projectedOuter.origin,
        planeNormal: projectedOuter.normal,
        planeTangent: projectedOuter.tangent,
        contour: projectedOuter.contour,
        ...(projectedHoles.length > 0 ? { holes: projectedHoles } : {}),
        material: { ...fill.material },
      };
    }
  }

  const projectedWorldOuter = projectWorldPointsToPlane2D(
    reflContourWorld,
    reflOrigin,
    reflNormal,
    reflTangent,
  );
  const projectedWorldHoles = reflHolesWorld.map(
    (hole) =>
      projectWorldPointsToPlane2D(
        hole,
        projectedWorldOuter.origin,
        projectedWorldOuter.normal,
        projectedWorldOuter.tangent,
      ).contour,
  );
  return {
    id: newId,
    groupId: fill.groupId,
    guideId: fill.guideId,
    canvasId: null,
    canvasLayerId: null,
    ...(fill.frameIndex !== undefined ? { frameIndex: fill.frameIndex } : {}),
    planeOrigin: projectedWorldOuter.origin,
    planeNormal: projectedWorldOuter.normal,
    planeTangent: projectedWorldOuter.tangent,
    contour: projectedWorldOuter.contour,
    ...(projectedWorldHoles.length > 0 ? { holes: projectedWorldHoles } : {}),
    material: { ...fill.material },
  };
}

function projectRawPointsPreservingOrder(
  points3D: readonly Vec3[],
  origin: Vec3,
  normal: Vec3,
  tangent: Vec3,
): { origin: Vec3; normal: Vec3; tangent: Vec3; contour: Array<[number, number]> } {
  const basis = computePlaneBasis(normal, tangent);
  const contour: Array<[number, number]> = points3D.map((wp) => {
    const dx = wp[0] - origin[0];
    const dy = wp[1] - origin[1];
    const dz = wp[2] - origin[2];
    return [
      dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z,
      dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z,
    ];
  });
  return {
    origin: cloneVec3(origin),
    normal: [basis.normal.x, basis.normal.y, basis.normal.z],
    tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
    contour,
  };
}

function transformFillFromBaseline(
  baseline: FillPolygonData,
  mode: TransformMode,
  delta: Vec3,
  pivot: Vec3,
  isMirrored: boolean,
  mirrorBasis: MirrorBasis | null,
  canvases: CanvasPlaneManager | undefined,
): FillPolygonData {
  const rotQuat =
    mode === 'rotate'
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(delta[0], delta[1], delta[2], 'XYZ'))
      : null;

  const sourceMatrix = getCanvasMatrix(canvases, baseline.canvasId);
  const basis = computePlaneBasis(baseline.planeNormal, baseline.planeTangent);

  const worldOrigin = sourceMatrix
    ? transformPointByMatrix(baseline.planeOrigin, sourceMatrix)
    : cloneVec3(baseline.planeOrigin);
  const worldNormal = sourceMatrix
    ? transformNormalByMatrix(baseline.planeNormal, sourceMatrix)
    : cloneVec3(baseline.planeNormal);
  const worldTangent = sourceMatrix
    ? transformDirectionByMatrix([basis.tangent.x, basis.tangent.y, basis.tangent.z], sourceMatrix)
    : ([basis.tangent.x, basis.tangent.y, basis.tangent.z] as Vec3);

  const worldContour = fillRingToWorld3D(
    baseline.contour,
    baseline.planeOrigin,
    basis.tangent,
    basis.bitangent,
    sourceMatrix,
  );
  const worldHoles = (baseline.holes ?? []).map((hole) =>
    fillRingToWorld3D(hole, baseline.planeOrigin, basis.tangent, basis.bitangent, sourceMatrix),
  );

  const xformPt = (pos: Vec3, norm: Vec3): { position: Vec3; normal: Vec3 } => {
    if (!isMirrored || !mirrorBasis) {
      return applyRawTransformToPoint(pos, norm, mode, delta, pivot, rotQuat);
    }
    const rp = reflectPointWithBasis(pos, mirrorBasis.origin, mirrorBasis.normal);
    const rn = reflectNormalWithBasis(norm, mirrorBasis.normal);
    const next = applyRawTransformToPoint(rp, rn, mode, delta, pivot, rotQuat);
    return {
      position: reflectPointWithBasis(next.position, mirrorBasis.origin, mirrorBasis.normal),
      normal: reflectNormalWithBasis(next.normal, mirrorBasis.normal),
    };
  };

  const xformDir = (dir: Vec3): Vec3 => {
    const baseDir = isMirrored && mirrorBasis ? reflectNormalWithBasis(dir, mirrorBasis.normal) : dir;
    let out: Vec3;
    if (mode === 'move') {
      out = cloneVec3(baseDir);
    } else if (mode === 'rotate' && rotQuat) {
      const v = new THREE.Vector3(baseDir[0], baseDir[1], baseDir[2]).applyQuaternion(rotQuat);
      if (v.lengthSq() > MIN_VEC_LEN_SQ) v.normalize();
      out = [v.x, v.y, v.z];
    } else {
      const v = new THREE.Vector3(
        baseDir[0] * safeScaleFactor(delta[0]),
        baseDir[1] * safeScaleFactor(delta[1]),
        baseDir[2] * safeScaleFactor(delta[2]),
      );
      if (v.lengthSq() > MIN_VEC_LEN_SQ) v.normalize();
      out = [v.x, v.y, v.z];
    }
    return isMirrored && mirrorBasis ? reflectNormalWithBasis(out, mirrorBasis.normal) : out;
  };

  const nextOriginAndNorm = xformPt(worldOrigin, worldNormal);
  const nextTangent = xformDir(worldTangent);
  const nextContourWorld = worldContour.map((pt) => xformPt(pt, worldNormal).position);
  const nextHolesWorld = worldHoles.map((hole) =>
    hole.map((pt) => xformPt(pt, worldNormal).position),
  );

  if (baseline.canvasId !== null && sourceMatrix && canvases) {
    _invMatrix.copy(sourceMatrix).invert();
    const localOrigin = transformPointByMatrix(nextOriginAndNorm.position, _invMatrix);
    const localContourWorld = nextContourWorld.map((pt) => transformPointByMatrix(pt, _invMatrix));
    const localHolesWorld = nextHolesWorld.map((hole) =>
      hole.map((pt) => transformPointByMatrix(pt, _invMatrix)),
    );
    const targetZ = baseline.planeOrigin[2];
    const stayOnCanvas =
      Math.abs(localOrigin[2] - targetZ) <= COPLANAR_EPS &&
      localContourWorld.every((pt) => Math.abs(pt[2] - targetZ) <= COPLANAR_EPS);

    if (stayOnCanvas) {
      _invNormalMatrix.getNormalMatrix(_invMatrix);
      _tmpVec
        .set(nextOriginAndNorm.normal[0], nextOriginAndNorm.normal[1], nextOriginAndNorm.normal[2])
        .applyMatrix3(_invNormalMatrix);
      if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
      const localNormal: Vec3 = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
      const localTangent = transformDirectionByMatrix(nextTangent, _invMatrix);
      const outer = projectRawPointsPreservingOrder(
        localContourWorld,
        localOrigin,
        localNormal,
        localTangent,
      );
      const holes = localHolesWorld.map(
        (hole) =>
          projectRawPointsPreservingOrder(hole, outer.origin, outer.normal, outer.tangent).contour,
      );
      return {
        ...cloneFill(baseline),
        planeOrigin: outer.origin,
        planeNormal: outer.normal,
        planeTangent: outer.tangent,
        contour: outer.contour,
        ...(holes.length > 0 ? { holes } : {}),
      };
    }
  }

  const worldOuter = projectRawPointsPreservingOrder(
    nextContourWorld,
    nextOriginAndNorm.position,
    nextOriginAndNorm.normal,
    nextTangent,
  );
  const worldHolesProj = nextHolesWorld.map(
    (hole) =>
      projectRawPointsPreservingOrder(hole, worldOuter.origin, worldOuter.normal, worldOuter.tangent)
        .contour,
  );
  return {
    ...cloneFill(baseline),
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: worldOuter.origin,
    planeNormal: worldOuter.normal,
    planeTangent: worldOuter.tangent,
    contour: worldOuter.contour,
    ...(worldHolesProj.length > 0 ? { holes: worldHolesProj } : {}),
  };
}

function distSqVec3(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function strokeDistanceSq(stroke: StrokeData, point: Vec3): number {
  const pts = stroke.points;
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return distSqVec3(pts[0].position, point);
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const dSq = pointToSegmentDistanceSq(point, pts[i].position, pts[i + 1].position);
    if (dSq < best) {
      best = dSq;
    }
  }
  return best;
}

function computeCentroid(strokes: StrokeData[]): Vec3 {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  let count = 0;
  for (const stroke of strokes) {
    for (const pt of stroke.points) {
      sx += pt.position[0];
      sy += pt.position[1];
      sz += pt.position[2];
      count++;
    }
  }
  if (count === 0) {
    return [0, 0, 0];
  }
  return [sx / count, sy / count, sz / count];
}

function safeScaleFactor(value: number): number {
  if (!Number.isFinite(value)) return 1;
  if (Math.abs(value) < MIN_SCALE_ABS) {
    return value < 0 ? -MIN_SCALE_ABS : MIN_SCALE_ABS;
  }
  return value;
}

function reflectPointWithBasis(p: Vec3, origin: THREE.Vector3, normal: THREE.Vector3): Vec3 {
  const dx = p[0] - origin.x;
  const dy = p[1] - origin.y;
  const dz = p[2] - origin.z;
  const twiceDist = 2 * (dx * normal.x + dy * normal.y + dz * normal.z);
  return [
    p[0] - twiceDist * normal.x,
    p[1] - twiceDist * normal.y,
    p[2] - twiceDist * normal.z,
  ];
}

function reflectVectorWithoutNormalize(v: Vec3, normal: THREE.Vector3): Vec3 {
  const twiceDot = 2 * (v[0] * normal.x + v[1] * normal.y + v[2] * normal.z);
  return [
    v[0] - twiceDot * normal.x,
    v[1] - twiceDot * normal.y,
    v[2] - twiceDot * normal.z,
  ];
}

function resolveFlipNormal(axis: 'x' | 'y', cameraRight?: Vec3, cameraUp?: Vec3): THREE.Vector3 {
  const candidate = axis === 'x' ? cameraRight : cameraUp;
  if (
    candidate &&
    Number.isFinite(candidate[0]) &&
    Number.isFinite(candidate[1]) &&
    Number.isFinite(candidate[2])
  ) {
    const lenSq =
      candidate[0] * candidate[0] +
      candidate[1] * candidate[1] +
      candidate[2] * candidate[2];
    if (lenSq > MIN_VEC_LEN_SQ) {
      const invLen = 1 / Math.sqrt(lenSq);
      return new THREE.Vector3(candidate[0] * invLen, candidate[1] * invLen, candidate[2] * invLen);
    }
  }
  return axis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
}

function flipStrokeAcrossPlane(
  stroke: StrokeData,
  origin: THREE.Vector3,
  normal: THREE.Vector3,
  canvases: CanvasPlaneManager | undefined,
): StrokeData {
  const sourceMatrix = getCanvasMatrix(canvases, stroke.canvasId);
  const out = cloneStroke(stroke);
  const worldPositions: Vec3[] = [];
  const worldNormals: Vec3[] = [];

  for (const pt of out.points) {
    const srcPos = sourceMatrix ? transformPointByMatrix(pt.position, sourceMatrix) : pt.position;
    const srcNorm = sourceMatrix ? transformNormalByMatrix(pt.normal, sourceMatrix) : pt.normal;
    worldPositions.push(reflectPointWithBasis(srcPos, origin, normal));
    worldNormals.push(reflectNormalWithBasis(srcNorm, normal));
  }

  if (stroke.canvasId && sourceMatrix) {
    _invMatrix.copy(sourceMatrix).invert();
    const localPositions = worldPositions.map((wp) => transformPointByMatrix(wp, _invMatrix));
    const stayOnCanvas = localPositions.every(
      (lp, i) => Math.abs(lp[2] - stroke.points[i].position[2]) <= COPLANAR_EPS,
    );
    if (stayOnCanvas) {
      _invNormalMatrix.getNormalMatrix(_invMatrix);
      for (let i = 0; i < out.points.length; i++) {
        out.points[i].position = localPositions[i];
        const wn = worldNormals[i];
        _tmpVec.set(wn[0], wn[1], wn[2]).applyMatrix3(_invNormalMatrix);
        if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
        out.points[i].normal = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
      }
      return out;
    }
    out.canvasId = null;
    out.canvasLayerId = null;
  }

  for (let i = 0; i < out.points.length; i++) {
    out.points[i].position = worldPositions[i];
    out.points[i].normal = worldNormals[i];
  }
  return out;
}

function flipFillAcrossPlane(
  fill: FillPolygonData,
  origin: THREE.Vector3,
  normal: THREE.Vector3,
  canvases: CanvasPlaneManager | undefined,
): FillPolygonData {
  const sourceMatrix = getCanvasMatrix(canvases, fill.canvasId);
  const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);

  const worldOrigin = sourceMatrix
    ? transformPointByMatrix(fill.planeOrigin, sourceMatrix)
    : cloneVec3(fill.planeOrigin);
  const worldNormal = sourceMatrix
    ? transformNormalByMatrix(fill.planeNormal, sourceMatrix)
    : cloneVec3(fill.planeNormal);
  const worldTangent = sourceMatrix
    ? transformDirectionByMatrix([basis.tangent.x, basis.tangent.y, basis.tangent.z], sourceMatrix)
    : ([basis.tangent.x, basis.tangent.y, basis.tangent.z] as Vec3);

  const worldContour = fillRingToWorld3D(
    fill.contour,
    fill.planeOrigin,
    basis.tangent,
    basis.bitangent,
    sourceMatrix,
  );
  const worldHoles = (fill.holes ?? []).map((hole) =>
    fillRingToWorld3D(hole, fill.planeOrigin, basis.tangent, basis.bitangent, sourceMatrix),
  );

  // Reverse contour & hole vertex order after reflection so outward winding is preserved.
  const reflOrigin = reflectPointWithBasis(worldOrigin, origin, normal);
  const reflNormal = reflectNormalWithBasis(worldNormal, normal);
  const reflTangent = reflectNormalWithBasis(worldTangent, normal);
  const reflContourWorld = worldContour
    .map((pt) => reflectPointWithBasis(pt, origin, normal))
    .reverse();
  const reflHolesWorld = worldHoles.map((hole) =>
    hole.map((pt) => reflectPointWithBasis(pt, origin, normal)).reverse(),
  );

  if (fill.canvasId !== null && sourceMatrix && canvases) {
    _invMatrix.copy(sourceMatrix).invert();
    const localOrigin = transformPointByMatrix(reflOrigin, _invMatrix);
    const localContourWorld = reflContourWorld.map((pt) => transformPointByMatrix(pt, _invMatrix));
    const localHolesWorld = reflHolesWorld.map((hole) =>
      hole.map((pt) => transformPointByMatrix(pt, _invMatrix)),
    );
    const targetZ = fill.planeOrigin[2];
    const stayOnCanvas =
      Math.abs(localOrigin[2] - targetZ) <= COPLANAR_EPS &&
      localContourWorld.every((pt) => Math.abs(pt[2] - targetZ) <= COPLANAR_EPS) &&
      localHolesWorld.every((hole) =>
        hole.every((pt) => Math.abs(pt[2] - targetZ) <= COPLANAR_EPS),
      );

    if (stayOnCanvas) {
      _invNormalMatrix.getNormalMatrix(_invMatrix);
      _tmpVec.set(reflNormal[0], reflNormal[1], reflNormal[2]).applyMatrix3(_invNormalMatrix);
      if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
      const localNormal: Vec3 = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
      const localTangent = transformDirectionByMatrix(reflTangent, _invMatrix);
      const outer = projectRawPointsPreservingOrder(
        localContourWorld,
        localOrigin,
        localNormal,
        localTangent,
      );
      const holes = localHolesWorld.map(
        (hole) =>
          projectRawPointsPreservingOrder(hole, outer.origin, outer.normal, outer.tangent).contour,
      );
      return {
        ...cloneFill(fill),
        planeOrigin: outer.origin,
        planeNormal: outer.normal,
        planeTangent: outer.tangent,
        contour: outer.contour,
        ...(holes.length > 0 ? { holes } : {}),
      };
    }
  }

  const worldOuter = projectRawPointsPreservingOrder(
    reflContourWorld,
    reflOrigin,
    reflNormal,
    reflTangent,
  );
  const worldHolesProj = reflHolesWorld.map(
    (hole) =>
      projectRawPointsPreservingOrder(hole, worldOuter.origin, worldOuter.normal, worldOuter.tangent)
        .contour,
  );
  return {
    ...cloneFill(fill),
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: worldOuter.origin,
    planeNormal: worldOuter.normal,
    planeTangent: worldOuter.tangent,
    contour: worldOuter.contour,
    ...(worldHolesProj.length > 0 ? { holes: worldHolesProj } : {}),
  };
}

function reflectNormalWithBasis(n: Vec3, normal: THREE.Vector3): Vec3 {
  const twiceDot = 2 * (n[0] * normal.x + n[1] * normal.y + n[2] * normal.z);
  const rx = n[0] - twiceDot * normal.x;
  const ry = n[1] - twiceDot * normal.y;
  const rz = n[2] - twiceDot * normal.z;
  const lenSq = rx * rx + ry * ry + rz * rz;
  if (lenSq > MIN_VEC_LEN_SQ) {
    const invLen = 1 / Math.sqrt(lenSq);
    return [rx * invLen, ry * invLen, rz * invLen];
  }
  return [rx, ry, rz];
}

function applyRawTransformToPoint(
  position: Vec3,
  normal: Vec3,
  mode: TransformMode,
  delta: Vec3,
  pivot: Vec3,
  rotQuat: THREE.Quaternion | null,
): { position: Vec3; normal: Vec3 } {
  if (mode === 'move') {
    return {
      position: [position[0] + delta[0], position[1] + delta[1], position[2] + delta[2]],
      normal: cloneVec3(normal),
    };
  }

  if (mode === 'rotate' && rotQuat) {
    const rel = new THREE.Vector3(
      position[0] - pivot[0],
      position[1] - pivot[1],
      position[2] - pivot[2],
    ).applyQuaternion(rotQuat);
    const nVec = new THREE.Vector3(normal[0], normal[1], normal[2]).applyQuaternion(rotQuat);
    if (nVec.lengthSq() > MIN_VEC_LEN_SQ) {
      nVec.normalize();
    }
    return {
      position: [pivot[0] + rel.x, pivot[1] + rel.y, pivot[2] + rel.z],
      normal: [nVec.x, nVec.y, nVec.z],
    };
  }

  const sx = safeScaleFactor(delta[0]);
  const sy = safeScaleFactor(delta[1]);
  const sz = safeScaleFactor(delta[2]);
  const nx = normal[0] / sx;
  const ny = normal[1] / sy;
  const nz = normal[2] / sz;
  const nLenSq = nx * nx + ny * ny + nz * nz;
  const scaledNormal: Vec3 =
    nLenSq > MIN_VEC_LEN_SQ
      ? [nx / Math.sqrt(nLenSq), ny / Math.sqrt(nLenSq), nz / Math.sqrt(nLenSq)]
      : cloneVec3(normal);

  return {
    position: [
      pivot[0] + (position[0] - pivot[0]) * sx,
      pivot[1] + (position[1] - pivot[1]) * sy,
      pivot[2] + (position[2] - pivot[2]) * sz,
    ],
    normal: scaledNormal,
  };
}

function strokeWorldDistanceSq(
  stroke: StrokeData,
  worldPoint: Vec3,
  matrix: THREE.Matrix4,
): number {
  const pts = stroke.points;
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) {
    return distSqVec3(transformPointByMatrix(pts[0].position, matrix), worldPoint);
  }
  let best = Infinity;
  let prev = transformPointByMatrix(pts[0].position, matrix);
  for (let i = 1; i < pts.length; i++) {
    const curr = transformPointByMatrix(pts[i].position, matrix);
    const dSq = pointToSegmentDistanceSq(worldPoint, prev, curr);
    if (dSq < best) {
      best = dSq;
    }
    prev = curr;
  }
  return best;
}

function transformStrokeFromBaseline(
  baseline: StrokeData,
  mode: TransformMode,
  delta: Vec3,
  pivot: Vec3,
  isMirrored: boolean,
  mirrorBasis: MirrorBasis | null,
  canvases?: CanvasPlaneManager,
): StrokeData {
  const rotQuat =
    mode === 'rotate'
      ? new THREE.Quaternion().setFromEuler(new THREE.Euler(delta[0], delta[1], delta[2], 'XYZ'))
      : null;

  const sourceMatrix = getCanvasMatrix(canvases, baseline.canvasId);
  const out = cloneStroke(baseline);

  const worldPositions: Vec3[] = [];
  const worldNormals: Vec3[] = [];
  for (const pt of out.points) {
    const srcPos = sourceMatrix ? transformPointByMatrix(pt.position, sourceMatrix) : pt.position;
    const srcNorm = sourceMatrix ? transformNormalByMatrix(pt.normal, sourceMatrix) : pt.normal;

    if (!isMirrored || !mirrorBasis) {
      const next = applyRawTransformToPoint(srcPos, srcNorm, mode, delta, pivot, rotQuat);
      worldPositions.push(next.position);
      worldNormals.push(next.normal);
    } else {
      // Exact Householder conjugation R(T(R(p))) works for any plane axis, offset, or rotation.
      const reflPos = reflectPointWithBasis(srcPos, mirrorBasis.origin, mirrorBasis.normal);
      const reflNorm = reflectNormalWithBasis(srcNorm, mirrorBasis.normal);
      const next = applyRawTransformToPoint(reflPos, reflNorm, mode, delta, pivot, rotQuat);
      worldPositions.push(reflectPointWithBasis(next.position, mirrorBasis.origin, mirrorBasis.normal));
      worldNormals.push(reflectNormalWithBasis(next.normal, mirrorBasis.normal));
    }
  }

  if (baseline.canvasId && sourceMatrix) {
    _invMatrix.copy(sourceMatrix).invert();
    const localPositions = worldPositions.map((wp) => transformPointByMatrix(wp, _invMatrix));
    const stayOnCanvas = localPositions.every(
      (lp, i) => Math.abs(lp[2] - baseline.points[i].position[2]) <= COPLANAR_EPS,
    );
    if (stayOnCanvas) {
      _invNormalMatrix.getNormalMatrix(_invMatrix);
      for (let i = 0; i < out.points.length; i++) {
        out.points[i].position = localPositions[i];
        const wn = worldNormals[i];
        _tmpVec.set(wn[0], wn[1], wn[2]).applyMatrix3(_invNormalMatrix);
        if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
        out.points[i].normal = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
      }
      return out;
    }
    out.canvasId = null;
    out.canvasLayerId = null;
  }

  for (let i = 0; i < out.points.length; i++) {
    out.points[i].position = worldPositions[i];
    out.points[i].normal = worldNormals[i];
  }
  return out;
}

function hasGeometryChanged(before: StrokeData, after: StrokeData): boolean {
  if (
    before.canvasId !== after.canvasId ||
    before.canvasLayerId !== after.canvasLayerId ||
    before.points.length !== after.points.length
  ) {
    return true;
  }
  for (let i = 0; i < before.points.length; i++) {
    const bp = before.points[i];
    const ap = after.points[i];
    if (
      Math.abs(bp.position[0] - ap.position[0]) > CHANGE_EPS ||
      Math.abs(bp.position[1] - ap.position[1]) > CHANGE_EPS ||
      Math.abs(bp.position[2] - ap.position[2]) > CHANGE_EPS ||
      Math.abs(bp.normal[0] - ap.normal[0]) > CHANGE_EPS ||
      Math.abs(bp.normal[1] - ap.normal[1]) > CHANGE_EPS ||
      Math.abs(bp.normal[2] - ap.normal[2]) > CHANGE_EPS
    ) {
      return true;
    }
  }
  return false;
}

function strokesGeometryMatch(
  a: StrokeData,
  b: StrokeData,
  canvases?: CanvasPlaneManager,
): boolean {
  if (a.brushId !== b.brushId || a.groupId !== b.groupId || a.points.length !== b.points.length) {
    return false;
  }
  const matrixA = getCanvasMatrix(canvases, a.canvasId);
  const matrixB = getCanvasMatrix(canvases, b.canvasId);
  for (let i = 0; i < a.points.length; i++) {
    const pa = matrixA ? transformPointByMatrix(a.points[i].position, matrixA) : a.points[i].position;
    const pb = matrixB ? transformPointByMatrix(b.points[i].position, matrixB) : b.points[i].position;
    if (distSqVec3(pa, pb) > MIRROR_MATCH_EPS_SQ) {
      return false;
    }
  }
  return true;
}

function materialEquals(a: StrokeMaterialConfig, b: StrokeMaterialConfig): boolean {
  return (
    a.color === b.color &&
    a.opacity === b.opacity &&
    a.mode === b.mode &&
    a.pattern === b.pattern &&
    a.patternIntensity === b.patternIntensity &&
    a.patternAngle === b.patternAngle &&
    a.patternContrast === b.patternContrast &&
    a.patternScale === b.patternScale
  );
}

export class ToolController {
  private readonly host: ToolControllerHost;
  private tool: ToolId = 'draw';
  private shapeKind: ShapeKind = 'line';
  private mirror: MirrorPlaneConfig = {
    enabled: false,
    axis: 'x',
    position: [0, 0, 0],
    rotation: [0, 0, 0],
  };
  private radialSymmetry: RadialSymmetryConfig = createDefaultRadialSymmetry();
  private selection: string[] = [];
  private fillSelection: string[] = [];
  private clipboard: StrokeData[] = [];
  private transformSession: TransformSession | null = null;
  private eraseSession: EraseSession | null = null;
  private liquifySession: LiquifySession | null = null;
  private nextIdSeq = 1;

  constructor(host: ToolControllerHost) {
    this.host = host;
  }

  getTool(): ToolId {
    return this.tool;
  }

  setTool(tool: ToolId): void {
    this.commitEraseSession();
    this.cancelLiquifySession();
    this.transformSession = null;
    this.tool = tool;
  }

  getShapeKind(): ShapeKind {
    return this.shapeKind;
  }

  setShapeKind(kind: ShapeKind): void {
    this.shapeKind = kind;
  }

  getMirror(): MirrorPlaneConfig {
    return cloneMirror(this.mirror);
  }

  setMirror(mirror: MirrorPlaneConfig): void {
    this.mirror = cloneMirror(mirror);
  }

  getRadialSymmetry(): RadialSymmetryConfig {
    return cloneRadialSymmetry(this.radialSymmetry);
  }

  setRadialSymmetry(config: RadialSymmetryConfig): void {
    this.radialSymmetry = cloneRadialSymmetry(config);
  }

  getSelection(): string[] {
    return [...this.selection];
  }

  getSelectedFillIds(): string[] {
    return [...this.fillSelection];
  }

  setSelection(ids: string[]): void {
    this.cancelLiquifySession();
    this.transformSession = null;
    const strokes = this.host.getStrokes();
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        seen.add(id);
        unique.push(id);
      }
    }
    this.selection = unique;
  }

  setSelectedFills(ids: string[]): void {
    this.cancelLiquifySession();
    this.transformSession = null;
    const fills = this.host.getFills?.();
    if (!fills) {
      this.fillSelection = [];
      return;
    }
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      const fill = fills.get(id);
      if (fill && this.isFillAccessible(fill)) {
        seen.add(id);
        unique.push(id);
      }
    }
    this.fillSelection = unique;
  }

  clearSelection(): void {
    this.cancelLiquifySession();
    this.transformSession = null;
    this.selection = [];
    this.fillSelection = [];
  }

  selectGroup(groupId: string): void {
    this.cancelLiquifySession();
    this.transformSession = null;
    const nextStrokes: string[] = [];
    for (const stroke of this.host.getStrokes().values()) {
      if (stroke.groupId === groupId && this.isStrokeAccessible(stroke)) {
        nextStrokes.push(stroke.id);
      }
    }
    const nextFills: string[] = [];
    const fills = this.host.getFills?.();
    if (fills) {
      for (const fill of fills.values()) {
        if (fill.groupId === groupId && this.isFillAccessible(fill)) {
          nextFills.push(fill.id);
        }
      }
    }
    this.selection = nextStrokes;
    this.fillSelection = nextFills;
  }

  selectFillAtRay(ray: THREE.Ray, additive = false): string | null {
    this.cancelLiquifySession();
    this.transformSession = null;
    const bestId = this.findClosestAccessibleFillAtRay(ray)?.id ?? null;

    if (bestId === null) {
      if (!additive) {
        this.selection = [];
        this.fillSelection = [];
      }
      return null;
    }

    if (additive) {
      if (this.fillSelection.includes(bestId)) {
        this.fillSelection = this.fillSelection.filter((id) => id !== bestId);
      } else {
        this.fillSelection = [...this.fillSelection, bestId];
      }
    } else {
      this.selection = [];
      this.fillSelection = [bestId];
    }
    return bestId;
  }

  selectStrokeAtWorldPoint(point: Vec3, radius: number, additive = false): string | null {
    this.cancelLiquifySession();
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      if (!additive) {
        this.selection = [];
      }
      return null;
    }

    const rSq = radius * radius;
    let bestId: string | null = null;
    let bestDistSq = rSq;

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;
      let dSq: number;
      if (stroke.canvasId && this.host.canvases) {
        const matrix = getCanvasMatrix(this.host.canvases, stroke.canvasId);
        if (!matrix) continue;
        dSq = strokeWorldDistanceSq(stroke, point, matrix);
      } else {
        dSq = strokeDistanceSq(stroke, point);
      }
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestId = stroke.id;
      }
    }

    if (bestId === null) {
      if (!additive) {
        this.selection = [];
      }
      return null;
    }

    if (additive) {
      if (this.selection.includes(bestId)) {
        this.selection = this.selection.filter((id) => id !== bestId);
      } else {
        this.selection = [...this.selection, bestId];
      }
    } else {
      this.selection = [bestId];
      this.fillSelection = [];
    }
    return bestId;
  }

  selectStrokesInList(ids: string[], additive = false): void {
    this.cancelLiquifySession();
    this.transformSession = null;
    const strokes = this.host.getStrokes();
    const base = additive ? this.selection.filter((id) => {
      const s = strokes.get(id);
      return s !== undefined && this.isStrokeAccessible(s);
    }) : [];
    const seen = new Set(base);
    for (const id of ids) {
      if (seen.has(id)) continue;
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        seen.add(id);
        base.push(id);
      }
    }
    this.selection = base;
  }

  commitDrawnStroke(stroke: StrokeData): StrokeData[] {
    const reserved = new Set<string>();
    const original = cloneStroke(stroke);
    reserved.add(original.id);
    const created: StrokeData[] = [original];
    const hasMirror = this.mirror.enabled;
    const hasRadial =
      this.radialSymmetry.enabled &&
      this.radialSymmetry.count >= 3 &&
      !original.canvasId;

    const pushUnique = (candidate: StrokeData) => {
      if (created.some((existing) => strokesMatchApprox(existing, candidate))) {
        return;
      }
      created.push(candidate);
    };

    let mirrored: StrokeData | null = null;
    if (hasMirror) {
      const mirrorId = this.allocateId(`${original.id}-mirror`, reserved);
      mirrored = this.createMirroredStrokeRespectingCanvas(original, mirrorId);
      pushUnique(mirrored);
    }

    if (hasRadial) {
      const radialPrimary = createRadialSymmetryStrokes(
        original,
        this.radialSymmetry,
        (k) => this.allocateId(`${original.id}-radial-${k}`, reserved),
      );
      for (const copy of radialPrimary) {
        pushUnique(copy);
      }
      if (mirrored && !mirrored.canvasId) {
        const radialMirror = createRadialSymmetryStrokes(
          mirrored,
          this.radialSymmetry,
          (k) => this.allocateId(`${mirrored!.id}-radial-${k}`, reserved),
        );
        for (const copy of radialMirror) {
          pushUnique(copy);
        }
      }
    }

    const label =
      hasMirror && hasRadial
        ? 'Draw Stroke (Symmetry)'
        : hasRadial
          ? 'Draw Stroke (Radial)'
          : snapshotsLabelForCount(created.length);

    const snapshots = created.map(cloneStroke);
    this.host.history.execute({
      label,
      execute: () => {
        for (const s of snapshots) {
          this.host.addStroke(cloneStroke(s));
        }
      },
      undo: () => {
        for (let i = snapshots.length - 1; i >= 0; i--) {
          this.host.removeStroke(snapshots[i].id);
        }
      },
    });

    return snapshots.map(cloneStroke);
  }

  commitFillPolygon(fill: FillPolygonData): FillPolygonData[] {
    if (!this.host.addFill || !this.host.removeFill) {
      return [];
    }
    const reserved = new Set<string>();
    const original = cloneFill(fill);
    reserved.add(original.id);
    const created: FillPolygonData[] = [original];

    if (this.mirror.enabled) {
      const mirrorId = this.allocateFillId(`${original.id}-mirror`, reserved);
      const twin = createMirroredFill(original, this.mirror, mirrorId, this.host.canvases);
      if (twin.contour.length >= 3) {
        created.push(twin);
      }
    }

    const snapshots = created.map(cloneFill);
    const addFill = this.host.addFill;
    const removeFill = this.host.removeFill;

    this.host.history.execute({
      label: snapshots.length > 1 ? 'Fill Polygon (Mirrored)' : 'Fill Polygon',
      execute: () => {
        for (const f of snapshots) {
          addFill(cloneFill(f));
        }
      },
      undo: () => {
        for (let i = snapshots.length - 1; i >= 0; i--) {
          removeFill(snapshots[i].id);
        }
      },
    });

    return snapshots.map(cloneFill);
  }

  beginEraseSession(): void {
    if (this.eraseSession) {
      this.commitEraseSession();
    }
    this.cancelLiquifySession();
    this.transformSession = null;
    this.eraseSession = {
      prevSelection: [...this.selection],
      prevFillSelection: [...this.fillSelection],
      before: new Map(),
      beforeFills: new Map(),
      createdIds: new Set(),
      changed: false,
      hadErase: false,
      hadVacuum: false,
      hadMirror: this.mirror.enabled,
    };
  }

  commitEraseSession(label?: string): boolean {
    const session = this.eraseSession;
    this.eraseSession = null;
    if (!session || !session.changed) {
      return false;
    }

    const beforeSnapshots = Array.from(session.before.values(), cloneStroke);
    const beforeFillSnapshots = Array.from(session.beforeFills.values(), cloneFill);
    const liveStrokes = this.host.getStrokes();
    const afterSnapshots: StrokeData[] = [];
    const seenAfter = new Set<string>();
    for (const id of session.before.keys()) {
      const live = liveStrokes.get(id);
      if (live) {
        seenAfter.add(id);
        afterSnapshots.push(cloneStroke(live));
      }
    }
    for (const id of session.createdIds) {
      if (seenAfter.has(id)) continue;
      const live = liveStrokes.get(id);
      if (live) {
        seenAfter.add(id);
        afterSnapshots.push(cloneStroke(live));
      }
    }

    const prevSelection = [...session.prevSelection];
    const nextSelection = [...this.selection];
    const prevFillSelection = [...session.prevFillSelection];
    const nextFillSelection = [...this.fillSelection];
    const baseLabel =
      session.hadErase && session.hadVacuum
        ? 'Erase & Vacuum'
        : session.hadVacuum
          ? 'Vacuum'
          : 'Erase';
    const resolvedLabel = label ?? (session.hadMirror ? `${baseLabel} (Mirrored)` : baseLabel);

    this.host.history.pushExecuted({
      label: resolvedLabel,
      execute: () => {
        for (const s of beforeSnapshots) {
          this.host.removeStroke(s.id);
        }
        for (const f of beforeFillSnapshots) {
          this.host.removeFill?.(f.id);
        }
        for (const s of afterSnapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...nextSelection];
        this.fillSelection = [...nextFillSelection];
      },
      undo: () => {
        for (const s of afterSnapshots) {
          this.host.removeStroke(s.id);
        }
        for (const s of beforeSnapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        for (const f of beforeFillSnapshots) {
          this.host.addFill?.(cloneFill(f));
        }
        this.selection = [...prevSelection];
        this.fillSelection = [...prevFillSelection];
      },
    });

    return true;
  }

  applyEraseAt(worldPos: Vec3, radius: number): boolean {
    this.cancelLiquifySession();
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      return false;
    }

    // Centerline Erase deliberately ignores FillPolygons so walls/clouds stay intact.
    const eraserPoints = this.getMirroredQueryPoints(worldPos);
    const reserved = new Set<string>();
    const changes: Array<{ before: StrokeData; after: StrokeData[] }> = [];

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;

      let localRadius = radius;
      let strokeEraserPoints = eraserPoints;
      if (stroke.canvasId && this.host.canvases) {
        const matrix = getCanvasMatrix(this.host.canvases, stroke.canvasId);
        if (!matrix) continue;
        const mapped: Vec3[] = [];
        for (const ep of eraserPoints) {
          const localPt = this.host.canvases.worldToCanvasLocal(stroke.canvasId, ep);
          if (localPt) mapped.push(localPt);
        }
        if (mapped.length === 0) continue;
        strokeEraserPoints = mapped;
        localRadius = radius / getCanvasWorldToLocalScale(matrix);
      }

      let current: StrokeData[] = [stroke];
      let changed = false;

      // Apply all active eraser points sequentially to the stroke's surviving segments
      // so a stroke straddling the mirror plane is never double-split from its original.
      for (const ep of strokeEraserPoints) {
        const next: StrokeData[] = [];
        for (const seg of current) {
          const result = splitStrokeByEraser(seg, ep, localRadius, () =>
            this.allocateId(`${stroke.id}-seg`, reserved),
          );
          if (result === null) {
            next.push(seg);
          } else {
            changed = true;
            for (const part of result) {
              if (stroke.canvasId !== undefined) part.canvasId = stroke.canvasId;
              if (stroke.canvasLayerId !== undefined) part.canvasLayerId = stroke.canvasLayerId;
              next.push(part);
            }
          }
        }
        current = next;
      }

      if (changed) {
        changes.push({
          before: cloneStroke(stroke),
          after: current.map(cloneStroke),
        });
      }
    }

    if (changes.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const survivingIds = new Set<string>();
    const removedIds = new Set<string>();
    for (const change of changes) {
      removedIds.add(change.before.id);
      for (const seg of change.after) {
        survivingIds.add(seg.id);
      }
    }
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id) || survivingIds.has(id));

    if (this.eraseSession) {
      const session = this.eraseSession;
      session.changed = true;
      session.hadErase = true;
      session.hadMirror = session.hadMirror || this.mirror.enabled;
      for (const change of changes) {
        const beforeId = change.before.id;
        if (!session.before.has(beforeId) && !session.createdIds.has(beforeId)) {
          session.before.set(beforeId, cloneStroke(change.before));
        }
        this.host.removeStroke(beforeId);
        session.createdIds.delete(beforeId);
        for (const seg of change.after) {
          this.host.addStroke(cloneStroke(seg));
          if (!session.before.has(seg.id)) {
            session.createdIds.add(seg.id);
          }
        }
      }
      this.selection = [...nextSelection];
      return true;
    }

    this.host.history.execute({
      label: this.mirror.enabled ? 'Erase (Mirrored)' : 'Erase',
      execute: () => {
        for (const change of changes) {
          this.host.removeStroke(change.before.id);
          for (const seg of change.after) {
            this.host.addStroke(cloneStroke(seg));
          }
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (let i = changes.length - 1; i >= 0; i--) {
          const change = changes[i];
          for (const seg of change.after) {
            this.host.removeStroke(seg.id);
          }
          this.host.addStroke(cloneStroke(change.before));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  applyVacuumAt(worldPos: Vec3, radius: number): boolean {
    this.cancelLiquifySession();
    this.transformSession = null;
    if (!Number.isFinite(radius) || radius < 0) {
      return false;
    }

    const cursorPoints = this.getMirroredQueryPoints(worldPos);
    const removed: StrokeData[] = [];

    for (const stroke of this.host.getStrokes().values()) {
      if (!this.isStrokeAccessible(stroke)) continue;
      let strokeCursorPoints = cursorPoints;
      let localRadius = radius;
      if (stroke.canvasId && this.host.canvases) {
        const matrix = getCanvasMatrix(this.host.canvases, stroke.canvasId);
        if (!matrix) continue;
        const mapped: Vec3[] = [];
        for (const cp of cursorPoints) {
          const localPt = this.host.canvases.worldToCanvasLocal(stroke.canvasId, cp);
          if (localPt) mapped.push(localPt);
        }
        if (mapped.length === 0) continue;
        strokeCursorPoints = mapped;
        localRadius = radius / getCanvasWorldToLocalScale(matrix);
      }
      if (strokeCursorPoints.some((cp) => doesVacuumHitStroke(stroke, cp, localRadius))) {
        removed.push(cloneStroke(stroke));
      }
    }

    if (removed.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const removedIds = new Set(removed.map((s) => s.id));
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id));

    if (this.eraseSession) {
      const session = this.eraseSession;
      session.changed = true;
      session.hadVacuum = true;
      session.hadMirror = session.hadMirror || this.mirror.enabled;
      for (const s of removed) {
        if (!session.before.has(s.id) && !session.createdIds.has(s.id)) {
          session.before.set(s.id, cloneStroke(s));
        }
        session.createdIds.delete(s.id);
        this.host.removeStroke(s.id);
      }
      this.selection = [...nextSelection];
      return true;
    }

    this.host.history.execute({
      label: this.mirror.enabled ? 'Vacuum (Mirrored)' : 'Vacuum',
      execute: () => {
        for (const s of removed) {
          this.host.removeStroke(s.id);
        }
        this.selection = [...nextSelection];
      },
      undo: () => {
        for (const s of removed) {
          this.host.addStroke(cloneStroke(s));
        }
        this.selection = [...prevSelection];
      },
    });

    return true;
  }

  applyVacuumFillsAtRay(ray: THREE.Ray): boolean {
    this.cancelLiquifySession();
    this.transformSession = null;
    if (!this.host.getFills || !this.host.removeFill || !this.host.addFill) {
      return false;
    }

    const queryRays: THREE.Ray[] = [ray];
    if (this.mirror.enabled) {
      const rOrigin = reflectPointAcrossPlane([ray.origin.x, ray.origin.y, ray.origin.z], this.mirror);
      const rDir = reflectNormalAcrossPlane(
        [ray.direction.x, ray.direction.y, ray.direction.z],
        this.mirror,
      );
      queryRays.push(
        new THREE.Ray(
          new THREE.Vector3(rOrigin[0], rOrigin[1], rOrigin[2]),
          new THREE.Vector3(rDir[0], rDir[1], rDir[2]),
        ),
      );
    }

    const hitMap = new Map<string, FillPolygonData>();
    for (const qRay of queryRays) {
      const hit = this.findClosestAccessibleFillAtRay(qRay);
      if (hit) {
        hitMap.set(hit.id, cloneFill(hit.fill));
      }
    }

    if (hitMap.size === 0) {
      return false;
    }

    const removed = Array.from(hitMap.values());
    const removedIds = new Set(hitMap.keys());
    const prevFillSelection = [...this.fillSelection];
    const nextFillSelection = prevFillSelection.filter((id) => !removedIds.has(id));
    const removeFill = this.host.removeFill;
    const addFill = this.host.addFill;

    if (this.eraseSession) {
      const session = this.eraseSession;
      session.changed = true;
      session.hadVacuum = true;
      session.hadMirror = session.hadMirror || this.mirror.enabled;
      for (const f of removed) {
        if (!session.beforeFills.has(f.id)) {
          session.beforeFills.set(f.id, cloneFill(f));
        }
        removeFill(f.id);
      }
      this.fillSelection = [...nextFillSelection];
      return true;
    }

    this.host.history.execute({
      label: this.mirror.enabled ? 'Vacuum Fill (Mirrored)' : 'Vacuum Fill',
      execute: () => {
        for (const f of removed) {
          removeFill(f.id);
        }
        this.fillSelection = [...nextFillSelection];
      },
      undo: () => {
        for (const f of removed) {
          addFill(cloneFill(f));
        }
        this.fillSelection = [...prevFillSelection];
      },
    });

    return true;
  }

  copySelected(): number {
    const strokes = this.getAccessibleSelectedStrokes();
    this.clipboard = strokes.map(cloneStroke);
    return this.clipboard.length;
  }

  getClipboardCount(): number {
    return this.clipboard.length;
  }

  clearClipboard(): void {
    this.clipboard = [];
  }

  pasteClipboard(offset: Vec3 = DEFAULT_OFFSET): StrokeData[] {
    if (this.clipboard.length === 0) {
      return [];
    }
    return this.spawnOffsetCopies(this.clipboard, offset, 'Paste Strokes');
  }

  duplicateSelected(offset: Vec3 = DEFAULT_OFFSET): StrokeData[] {
    const selectedStrokes = this.getAccessibleSelectedStrokes();
    const selectedFills = this.getAccessibleSelectedFills();
    if (selectedStrokes.length === 0 && selectedFills.length === 0) {
      return [];
    }
    return this.spawnOffsetCopies(selectedStrokes, offset, 'Duplicate Selected', selectedFills);
  }

  deleteSelected(): boolean {
    this.cancelLiquifySession();
    this.transformSession = null;
    const removed = this.getAccessibleSelectedStrokes().map(cloneStroke);
    const removedFills = this.getAccessibleSelectedFills().map(cloneFill);
    if (removed.length === 0 && removedFills.length === 0) {
      return false;
    }

    const prevSelection = [...this.selection];
    const removedIds = new Set(removed.map((s) => s.id));
    const nextSelection = prevSelection.filter((id) => !removedIds.has(id));
    const prevFillSelection = [...this.fillSelection];
    const removedFillIds = new Set(removedFills.map((f) => f.id));
    const nextFillSelection = prevFillSelection.filter((id) => !removedFillIds.has(id));

    this.host.history.execute({
      label: 'Delete Selected',
      execute: () => {
        for (const s of removed) {
          this.host.removeStroke(s.id);
        }
        for (const f of removedFills) {
          this.host.removeFill?.(f.id);
        }
        this.selection = [...nextSelection];
        this.fillSelection = [...nextFillSelection];
      },
      undo: () => {
        for (const s of removed) {
          this.host.addStroke(cloneStroke(s));
        }
        for (const f of removedFills) {
          this.host.addFill?.(cloneFill(f));
        }
        this.selection = [...prevSelection];
        this.fillSelection = [...prevFillSelection];
      },
    });

    return true;
  }

  moveSelectedToGroup(groupId: string): boolean {
    if (!this.host.stage.getGroup(groupId)) {
      return false;
    }
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const stroke of this.getAccessibleSelectedStrokes()) {
      if (stroke.groupId === groupId) continue;
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);
      after.groupId = groupId;
      changes.push({ before, after });
    }
    const fillChanges: Array<{ before: FillPolygonData; after: FillPolygonData }> = [];
    for (const fill of this.getAccessibleSelectedFills()) {
      if (fill.groupId === groupId) continue;
      const before = cloneFill(fill);
      const after = cloneFill(fill);
      after.groupId = groupId;
      fillChanges.push({ before, after });
    }
    if (changes.length === 0 && fillChanges.length === 0) {
      return false;
    }

    this.host.history.execute({
      label: 'Move Selected to Group',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.before));
        }
      },
    });

    return true;
  }

  restyleSelected(patch: RestylePatch): boolean {
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];

    for (const stroke of this.getAccessibleSelectedStrokes()) {
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);

      if (patch.brushId !== undefined) {
        after.brushId = patch.brushId;
      }
      if (patch.size !== undefined && Number.isFinite(patch.size) && patch.size > 0) {
        after.size = patch.size;
      }
      if (patch.materialPatch) {
        this.applyMaterialPatch(after.material, patch.materialPatch);
      }

      if (
        after.brushId !== before.brushId ||
        after.size !== before.size ||
        !materialEquals(after.material, before.material)
      ) {
        changes.push({ before, after });
      }
    }

    const fillChanges: Array<{ before: FillPolygonData; after: FillPolygonData }> = [];
    if (patch.materialPatch) {
      for (const fill of this.getAccessibleSelectedFills()) {
        const before = cloneFill(fill);
        const after = cloneFill(fill);
        this.applyMaterialPatch(after.material, patch.materialPatch);
        if (!materialEquals(after.material, before.material)) {
          fillChanges.push({ before, after });
        }
      }
    }

    if (changes.length === 0 && fillChanges.length === 0) {
      return false;
    }

    this.host.history.execute({
      label: 'Restyle Selected',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.before));
        }
      },
    });

    return true;
  }

  smoothSelectedStrokes(strength = 0.5): boolean {
    const safeStrength = Number.isFinite(strength) ? Math.max(0.05, Math.min(1, strength)) : 0.5;
    const iterations = Math.max(1, Math.min(8, Math.round(safeStrength * 4)));
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];

    for (const stroke of this.getAccessibleSelectedStrokes()) {
      if (stroke.points.length <= 2) continue;
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);
      after.points = smoothStrokePoints(
        stroke.points,
        iterations,
        safeStrength,
        Boolean(stroke.canvasId),
      );
      if (strokePointsChanged(before, after)) {
        changes.push({ before, after });
      }
    }

    if (changes.length === 0) return false;
    this.host.history.execute({
      label: 'Smooth Selected Strokes',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });
    return true;
  }

  simplifySelectedStrokes(tolerance = 0.02): boolean {
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];

    for (const stroke of this.getAccessibleSelectedStrokes()) {
      if (stroke.points.length <= 2) continue;
      const before = cloneStroke(stroke);
      const after = cloneStroke(stroke);
      after.points = simplifyStrokePoints(stroke.points, tolerance);
      if (after.points.length !== before.points.length || strokePointsChanged(before, after)) {
        changes.push({ before, after });
      }
    }

    if (changes.length === 0) return false;
    this.host.history.execute({
      label: 'Simplify Selected Strokes',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });
    return true;
  }

  adjustSelectedStrokeThickness(factor: number): boolean {
    if (!Number.isFinite(factor) || factor <= 0) return false;
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];

    for (const stroke of this.getAccessibleSelectedStrokes()) {
      const before = cloneStroke(stroke);
      const after = scaleStrokeThickness(stroke, factor);
      if (Math.abs(after.size - before.size) > CHANGE_EPS) {
        changes.push({ before, after });
      }
    }

    if (changes.length === 0) return false;
    this.host.history.execute({
      label: 'Adjust Stroke Thickness',
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
      },
    });
    return true;
  }

  replaceStrokeWithHistory(before: StrokeData, after: StrokeData, label = 'Edit Curve'): boolean {
    if (!strokePointsChanged(before, after)) return false;
    const beforeSnap = cloneStroke(before);
    const afterSnap = cloneStroke(after);
    this.host.history.pushExecuted({
      label,
      execute: () => {
        this.host.replaceStroke(cloneStroke(afterSnap));
      },
      undo: () => {
        this.host.replaceStroke(cloneStroke(beforeSnap));
      },
    });
    return true;
  }

  beginTransformSession(): void {
    this.cancelLiquifySession();
    const selected = this.getAccessibleSelectedStrokes();
    const selectedFills = this.getAccessibleSelectedFills();
    const mirrorSnapshot = cloneMirror(this.mirror);
    const mirrorBasis = mirrorSnapshot.enabled ? getMirrorPlaneBasis(mirrorSnapshot) : null;
    const entries: TransformEntry[] = selected.map((s) => ({
      before: cloneStroke(s),
      isMirrored: false,
    }));
    const fillEntries: FillTransformEntry[] = selectedFills.map((f) => ({
      before: cloneFill(f),
      isMirrored: false,
    }));

    if (mirrorSnapshot.enabled && selected.length > 0) {
      const takenIds = new Set(selected.map((s) => s.id));
      const allStrokes = Array.from(this.host.getStrokes().values());
      for (const source of selected) {
        const probe = this.createMirroredStrokeRespectingCanvas(source, '__mirror-probe__');
        for (const candidate of allStrokes) {
          if (takenIds.has(candidate.id)) continue;
          if (!this.isStrokeAccessible(candidate)) continue;
          if (strokesGeometryMatch(probe, candidate, this.host.canvases)) {
            takenIds.add(candidate.id);
            entries.push({
              before: cloneStroke(candidate),
              isMirrored: true,
            });
            break;
          }
        }
      }
    }

    if (mirrorSnapshot.enabled && selectedFills.length > 0 && this.host.getFills) {
      const takenFillIds = new Set(selectedFills.map((f) => f.id));
      const allFills = Array.from(this.host.getFills().values());
      for (const source of selectedFills) {
        const probe = createMirroredFill(source, mirrorSnapshot, '__mirror-fill-probe__', this.host.canvases);
        for (const candidate of allFills) {
          if (takenFillIds.has(candidate.id)) continue;
          if (!this.isFillAccessible(candidate)) continue;
          if (fillsMirrorMatch(probe, candidate, this.host.canvases)) {
            takenFillIds.add(candidate.id);
            fillEntries.push({
              before: cloneFill(candidate),
              isMirrored: true,
            });
            break;
          }
        }
      }
    }

    this.transformSession = {
      entries,
      fillEntries,
      defaultPivot: this.computeSelectionCentroid(selected, selectedFills),
      mirrorBasis,
    };
  }

  previewTransformSelected(mode: TransformMode, delta: Vec3, pivot?: Vec3): void {
    if (!this.transformSession) {
      this.beginTransformSession();
    }
    const session = this.transformSession;
    if (!session || (session.entries.length === 0 && session.fillEntries.length === 0)) {
      return;
    }

    const strokes = this.host.getStrokes();
    const effectivePivot = pivot ? cloneVec3(pivot) : session.defaultPivot;
    for (const entry of session.entries) {
      if (!strokes.has(entry.before.id)) {
        continue;
      }
      const next = transformStrokeFromBaseline(
        entry.before,
        mode,
        delta,
        effectivePivot,
        entry.isMirrored,
        session.mirrorBasis,
        this.host.canvases,
      );
      this.host.replaceStroke(next);
    }

    const fills = this.host.getFills?.();
    if (fills && this.host.replaceFill) {
      for (const entry of session.fillEntries) {
        if (!fills.has(entry.before.id)) continue;
        const nextFill = transformFillFromBaseline(
          entry.before,
          mode,
          delta,
          effectivePivot,
          entry.isMirrored,
          session.mirrorBasis,
          this.host.canvases,
        );
        this.host.replaceFill(nextFill);
      }
    }
  }

  cancelTransformSession(): void {
    const session = this.transformSession;
    this.transformSession = null;
    if (!session || (session.entries.length === 0 && session.fillEntries.length === 0)) {
      return;
    }

    const strokes = this.host.getStrokes();
    for (const entry of session.entries) {
      if (strokes.has(entry.before.id)) {
        this.host.replaceStroke(cloneStroke(entry.before));
      }
    }

    const fills = this.host.getFills?.();
    if (fills && this.host.replaceFill) {
      for (const entry of session.fillEntries) {
        if (fills.has(entry.before.id)) {
          this.host.replaceFill(cloneFill(entry.before));
        }
      }
    }
  }

  commitTransformSession(label = 'Transform Selected'): boolean {
    const session = this.transformSession;
    this.transformSession = null;
    if (!session || (session.entries.length === 0 && session.fillEntries.length === 0)) {
      return false;
    }

    const strokes = this.host.getStrokes();
    const changes: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const entry of session.entries) {
      const current = strokes.get(entry.before.id);
      if (!current) continue;
      if (hasGeometryChanged(entry.before, current)) {
        changes.push({
          before: cloneStroke(entry.before),
          after: cloneStroke(current),
        });
      }
    }

    const fills = this.host.getFills?.();
    const fillChanges: Array<{ before: FillPolygonData; after: FillPolygonData }> = [];
    if (fills) {
      for (const entry of session.fillEntries) {
        const current = fills.get(entry.before.id);
        if (!current) continue;
        if (!fillGeometryEquals(entry.before, current)) {
          fillChanges.push({
            before: cloneFill(entry.before),
            after: cloneFill(current),
          });
        }
      }
    }

    if (changes.length === 0 && fillChanges.length === 0) {
      return false;
    }

    this.host.history.pushExecuted({
      label,
      execute: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.after));
        }
      },
      undo: () => {
        for (const c of changes) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.before));
        }
      },
    });

    return true;
  }

  applyTransformSelected(mode: TransformMode, delta: Vec3, pivot?: Vec3): boolean {
    this.beginTransformSession();
    if (
      !this.transformSession ||
      (this.transformSession.entries.length === 0 && this.transformSession.fillEntries.length === 0)
    ) {
      this.transformSession = null;
      return false;
    }
    this.previewTransformSelected(mode, delta, pivot);
    return this.commitTransformSession(`Transform (${mode})`);
  }

  beginLiquifySession(): void {
    if (this.liquifySession) {
      this.commitLiquifySession();
    }
    this.transformSession = null;
    this.liquifySession = {
      beforeStrokes: new Map(),
      beforeFills: new Map(),
      changed: false,
      hadMirror: this.mirror.enabled,
    };
  }

  applyLiquifyStep(brush: LiquifyBrushInput): boolean {
    if (!this.liquifySession) {
      this.beginLiquifySession();
    }
    const session = this.liquifySession!;
    session.hadMirror = session.hadMirror || this.mirror.enabled;

    const brushes = this.getMirroredLiquifyBrushes(brush);
    const hasSelection = this.selection.length > 0 || this.fillSelection.length > 0;

    const targetStrokes: StrokeData[] = hasSelection
      ? this.getAccessibleSelectedStrokes()
      : Array.from(this.host.getStrokes().values()).filter((s) => this.isStrokeAccessible(s));

    let stepChanged = false;
    for (const stroke of targetStrokes) {
      const matrix = stroke.canvasId ? getCanvasMatrix(this.host.canvases, stroke.canvasId) : null;
      if (stroke.canvasId && this.host.canvases && !matrix) {
        continue;
      }

      let nextPoints: StrokeData['points'] | null = null;
      let strokeChanged = false;

      if (matrix) {
        _invMatrix.copy(matrix).invert();
        // Evaluate all active brushes simultaneously in world space for exact spherical
        // radius (even on non-uniformly scaled canvases), then restore original local Z.
        const worldPoints = stroke.points.map((pt) => ({
          position: transformPointByMatrix(pt.position, matrix),
          normal: cloneVec3(pt.normal),
          pressure: pt.pressure,
          tilt: [pt.tilt[0], pt.tilt[1]] as [number, number],
          t: pt.t,
        }));
        const res = deformStrokePointsWithBrushes3D(worldPoints, brushes);
        if (res.changed) {
          const restored = res.points.map((pt, i) => {
            const orig = stroke.points[i];
            const lp = transformPointByMatrix(pt.position, _invMatrix);
            const localPos: Vec3 = [lp[0], lp[1], orig.position[2]];
            if (
              Math.abs(localPos[0] - orig.position[0]) > CHANGE_EPS ||
              Math.abs(localPos[1] - orig.position[1]) > CHANGE_EPS
            ) {
              strokeChanged = true;
            }
            return {
              position: localPos,
              normal: cloneVec3(orig.normal),
              pressure: orig.pressure,
              tilt: [orig.tilt[0], orig.tilt[1]] as [number, number],
              t: orig.t,
            };
          });
          if (strokeChanged) {
            nextPoints = restored;
          }
        }
      } else {
        const res = deformStrokePointsWithBrushes3D(stroke.points, brushes);
        if (res.changed) {
          nextPoints = res.points;
          strokeChanged = true;
        }
      }

      if (strokeChanged && nextPoints) {
        if (!session.beforeStrokes.has(stroke.id)) {
          session.beforeStrokes.set(stroke.id, cloneStroke(stroke));
        }
        const nextStroke = cloneStroke(stroke);
        nextStroke.points = nextPoints;
        this.host.replaceStroke(nextStroke);
        session.changed = true;
        stepChanged = true;
      }
    }

    if (this.host.getFills && this.host.replaceFill) {
      const targetFills: FillPolygonData[] = hasSelection
        ? this.getAccessibleSelectedFills()
        : Array.from(this.host.getFills().values()).filter((f) => this.isFillAccessible(f));

      for (const fill of targetFills) {
        const worldMatrix =
          fill.canvasId !== null && this.host.canvases
            ? getCanvasMatrix(this.host.canvases, fill.canvasId) ?? undefined
            : undefined;
        if (fill.canvasId !== null && this.host.canvases && !worldMatrix) {
          continue;
        }

        const res = deformFillContourWithBrushes3D(fill, brushes, worldMatrix);
        if (res.changed) {
          if (!session.beforeFills.has(fill.id)) {
            session.beforeFills.set(fill.id, cloneFill(fill));
          }
          this.host.replaceFill(res.fill);
          session.changed = true;
          stepChanged = true;
        }
      }
    }

    return stepChanged;
  }

  commitLiquifySession(label?: string): boolean {
    const session = this.liquifySession;
    this.liquifySession = null;
    if (!session || !session.changed) {
      return false;
    }

    const strokes = this.host.getStrokes();
    const strokeChanges: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const [id, before] of session.beforeStrokes) {
      const current = strokes.get(id);
      if (!current) continue;
      if (hasGeometryChanged(before, current)) {
        strokeChanges.push({
          before: cloneStroke(before),
          after: cloneStroke(current),
        });
      }
    }

    const fills = this.host.getFills?.();
    const fillChanges: Array<{ before: FillPolygonData; after: FillPolygonData }> = [];
    if (fills) {
      for (const [id, before] of session.beforeFills) {
        const current = fills.get(id);
        if (!current) continue;
        if (!fillGeometryEquals(before, current)) {
          fillChanges.push({
            before: cloneFill(before),
            after: cloneFill(current),
          });
        }
      }
    }

    if (strokeChanges.length === 0 && fillChanges.length === 0) {
      return false;
    }

    const resolvedLabel = label ?? (session.hadMirror ? 'Liquify (Mirrored)' : 'Liquify');
    this.host.history.pushExecuted({
      label: resolvedLabel,
      execute: () => {
        for (const c of strokeChanges) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.after));
        }
      },
      undo: () => {
        for (const c of strokeChanges) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.before));
        }
      },
    });

    return true;
  }

  cancelLiquifySession(): void {
    const session = this.liquifySession;
    this.liquifySession = null;
    if (!session) {
      return;
    }

    const strokes = this.host.getStrokes();
    for (const [id, before] of session.beforeStrokes) {
      if (strokes.has(id)) {
        this.host.replaceStroke(cloneStroke(before));
      }
    }

    const fills = this.host.getFills?.();
    if (fills && this.host.replaceFill) {
      for (const [id, before] of session.beforeFills) {
        if (fills.has(id)) {
          this.host.replaceFill(cloneFill(before));
        }
      }
    }
  }

  flipSelected(axis: 'x' | 'y', cameraRight?: Vec3, cameraUp?: Vec3): boolean {
    this.cancelLiquifySession();
    this.transformSession = null;
    const selectedStrokes = this.getAccessibleSelectedStrokes();
    const selectedFills = this.getAccessibleSelectedFills();
    if (selectedStrokes.length === 0 && selectedFills.length === 0) {
      return false;
    }

    const centroid = this.computeGeometryCentroid(selectedStrokes, selectedFills);
    const origin = new THREE.Vector3(centroid[0], centroid[1], centroid[2]);
    const flipNormal = resolveFlipNormal(axis, cameraRight, cameraUp);

    const strokeChanges: Array<{ before: StrokeData; after: StrokeData }> = [];
    for (const stroke of selectedStrokes) {
      const before = cloneStroke(stroke);
      const after = flipStrokeAcrossPlane(before, origin, flipNormal, this.host.canvases);
      if (hasGeometryChanged(before, after)) {
        strokeChanges.push({ before, after });
      }
    }

    const fillChanges: Array<{ before: FillPolygonData; after: FillPolygonData }> = [];
    if (this.host.replaceFill) {
      for (const fill of selectedFills) {
        const before = cloneFill(fill);
        const after = flipFillAcrossPlane(before, origin, flipNormal, this.host.canvases);
        if (!fillGeometryEquals(before, after)) {
          fillChanges.push({ before, after });
        }
      }
    }

    if (strokeChanges.length === 0 && fillChanges.length === 0) {
      return false;
    }

    this.host.history.execute({
      label: axis === 'x' ? 'Flip X' : 'Flip Y',
      execute: () => {
        for (const c of strokeChanges) {
          this.host.replaceStroke(cloneStroke(c.after));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.after));
        }
      },
      undo: () => {
        for (const c of strokeChanges) {
          this.host.replaceStroke(cloneStroke(c.before));
        }
        for (const fc of fillChanges) {
          this.host.replaceFill?.(cloneFill(fc.before));
        }
      },
    });

    return true;
  }

  private spawnOffsetCopies(
    sources: StrokeData[],
    offset: Vec3,
    label: string,
    fillSources: FillPolygonData[] = [],
  ): StrokeData[] {
    const reserved = new Set<string>();
    const reservedFills = new Set<string>();
    const activeGroupId = this.host.stage.getActiveGroupId();
    const created: StrokeData[] = sources.map((source) => {
      const newId = this.allocateId('stroke', reserved);
      const targetGroupId = this.host.stage.isGroupEditable(source.groupId)
        ? source.groupId
        : activeGroupId;
      return translateStroke(source, offset, newId, targetGroupId, this.host.canvases);
    });

    const createdFills: FillPolygonData[] = fillSources.map((source) => {
      const newId = this.allocateFillId('fill', reservedFills);
      const targetGroupId = this.host.stage.isGroupEditable(source.groupId)
        ? source.groupId
        : activeGroupId;
      const cloned = cloneFill(source);
      cloned.id = newId;
      cloned.groupId = targetGroupId;
      if (cloned.canvasId && this.host.canvases) {
        const matrix = getCanvasMatrix(this.host.canvases, cloned.canvasId);
        if (matrix) {
          _invMatrix.copy(matrix).invert();
          const [lx, ly] = worldDeltaToCanvasLocalXY(offset, _invMatrix);
          cloned.planeOrigin = [
            cloned.planeOrigin[0] + lx,
            cloned.planeOrigin[1] + ly,
            cloned.planeOrigin[2],
          ];
        } else {
          cloned.canvasId = null;
          cloned.canvasLayerId = null;
          cloned.planeOrigin = [
            cloned.planeOrigin[0] + offset[0],
            cloned.planeOrigin[1] + offset[1],
            cloned.planeOrigin[2] + offset[2],
          ];
        }
      } else {
        cloned.planeOrigin = [
          cloned.planeOrigin[0] + offset[0],
          cloned.planeOrigin[1] + offset[1],
          cloned.planeOrigin[2] + offset[2],
        ];
      }
      return cloned;
    });

    const prevSelection = [...this.selection];
    const nextSelection = created.map((s) => s.id);
    const snapshots = created.map(cloneStroke);
    const prevFillSelection = [...this.fillSelection];
    const nextFillSelection = createdFills.map((f) => f.id);
    const fillSnapshots = createdFills.map(cloneFill);

    this.host.history.execute({
      label,
      execute: () => {
        for (const s of snapshots) {
          this.host.addStroke(cloneStroke(s));
        }
        for (const f of fillSnapshots) {
          this.host.addFill?.(cloneFill(f));
        }
        this.selection = [...nextSelection];
        this.fillSelection = [...nextFillSelection];
      },
      undo: () => {
        for (let i = snapshots.length - 1; i >= 0; i--) {
          this.host.removeStroke(snapshots[i].id);
        }
        for (let i = fillSnapshots.length - 1; i >= 0; i--) {
          this.host.removeFill?.(fillSnapshots[i].id);
        }
        this.selection = [...prevSelection];
        this.fillSelection = [...prevFillSelection];
      },
    });

    return snapshots.map(cloneStroke);
  }

  private createMirroredStrokeRespectingCanvas(original: StrokeData, mirrorId: string): StrokeData {
    if (!original.canvasId || !this.host.canvases) {
      return createMirroredStroke(original, this.mirror, mirrorId);
    }
    const matrix = getCanvasMatrix(this.host.canvases, original.canvasId);
    if (!matrix) {
      return createMirroredStroke(original, this.mirror, mirrorId);
    }
    const worldStroke = cloneStroke(original);
    worldStroke.canvasId = null;
    worldStroke.canvasLayerId = null;
    for (const pt of worldStroke.points) {
      pt.position = transformPointByMatrix(pt.position, matrix);
      pt.normal = transformNormalByMatrix(pt.normal, matrix);
    }
    const mirroredWorld = createMirroredStroke(worldStroke, this.mirror, mirrorId);
    mirroredWorld.canvasId = null;
    mirroredWorld.canvasLayerId = null;

    _invMatrix.copy(matrix).invert();
    const targetZ = original.points[0]?.position[2] ?? 0;
    const localPts = mirroredWorld.points.map((pt) => transformPointByMatrix(pt.position, _invMatrix));
    const isCoplanar = localPts.every((p) => Math.abs(p[2] - targetZ) <= COPLANAR_EPS);
    if (!isCoplanar) {
      return mirroredWorld;
    }

    _invNormalMatrix.getNormalMatrix(_invMatrix);
    mirroredWorld.canvasId = original.canvasId;
    mirroredWorld.canvasLayerId = original.canvasLayerId ?? null;
    for (let i = 0; i < mirroredWorld.points.length; i++) {
      mirroredWorld.points[i].position = localPts[i];
      const n = mirroredWorld.points[i].normal;
      _tmpVec.set(n[0], n[1], n[2]).applyMatrix3(_invNormalMatrix);
      if (_tmpVec.lengthSq() > MIN_VEC_LEN_SQ) _tmpVec.normalize();
      mirroredWorld.points[i].normal = [_tmpVec.x, _tmpVec.y, _tmpVec.z];
    }
    return mirroredWorld;
  }

  private applyMaterialPatch(
    target: StrokeMaterialConfig,
    mp: Partial<StrokeMaterialConfig>,
  ): void {
    if (mp.color !== undefined) target.color = mp.color;
    if (mp.opacity !== undefined && Number.isFinite(mp.opacity)) {
      target.opacity = mp.opacity;
    }
    if (mp.mode !== undefined) target.mode = mp.mode;
    if (mp.pattern !== undefined) target.pattern = mp.pattern;
    if (mp.patternIntensity !== undefined && Number.isFinite(mp.patternIntensity)) {
      target.patternIntensity = mp.patternIntensity;
    }
    if (mp.patternAngle !== undefined && Number.isFinite(mp.patternAngle)) {
      target.patternAngle = mp.patternAngle;
    }
    if (mp.patternContrast !== undefined && Number.isFinite(mp.patternContrast)) {
      target.patternContrast = mp.patternContrast;
    }
    if (mp.patternScale !== undefined && Number.isFinite(mp.patternScale)) {
      target.patternScale = mp.patternScale;
    }
  }

  private computeSelectionCentroid(strokes: StrokeData[], fills: FillPolygonData[]): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let count = 0;
    for (const stroke of strokes) {
      const matrix = getCanvasMatrix(this.host.canvases, stroke.canvasId);
      for (const pt of stroke.points) {
        const p = matrix ? transformPointByMatrix(pt.position, matrix) : pt.position;
        sx += p[0];
        sy += p[1];
        sz += p[2];
        count++;
      }
    }
    for (const fill of fills) {
      const matrix = getCanvasMatrix(this.host.canvases, fill.canvasId);
      const p = matrix ? transformPointByMatrix(fill.planeOrigin, matrix) : fill.planeOrigin;
      sx += p[0];
      sy += p[1];
      sz += p[2];
      count++;
    }
    if (count === 0) return computeCentroid(strokes);
    return [sx / count, sy / count, sz / count];
  }

  private findClosestAccessibleFillAtRay(
    ray: THREE.Ray,
  ): { id: string; fill: FillPolygonData; distance: number } | null {
    const fills = this.host.getFills?.();
    if (!fills) return null;

    let best: { id: string; fill: FillPolygonData; distance: number } | null = null;
    for (const fill of fills.values()) {
      if (!this.isFillAccessible(fill)) continue;
      const worldMatrix =
        fill.canvasId !== null && this.host.canvases
          ? getCanvasMatrix(this.host.canvases, fill.canvasId) ?? undefined
          : undefined;
      const hit = raycastFillPolygon(ray, fill, worldMatrix);
      if (hit && (!best || hit.distance < best.distance)) {
        best = { id: fill.id, fill, distance: hit.distance };
      }
    }
    return best;
  }

  private isStrokeAccessible(stroke: StrokeData): boolean {
    if (this.host.isFrameEditable && !this.host.isFrameEditable(stroke.frameIndex)) {
      return false;
    }
    if (stroke.canvasId && this.host.canvases) {
      const state = this.host.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.host.stage,
        contextFadeEnabled: false,
      });
      if (!state.editable) return false;
      return this.host.guides.isStrokeAccessibleUnderIsolation(stroke);
    }
    return (
      this.host.stage.isGroupEditable(stroke.groupId) &&
      this.host.guides.isStrokeAccessibleUnderIsolation(stroke)
    );
  }

  private isFillAccessible(fill: FillPolygonData): boolean {
    if (this.host.isFrameEditable && !this.host.isFrameEditable(fill.frameIndex)) {
      return false;
    }
    if (fill.canvasId !== null && this.host.canvases) {
      const state = this.host.canvases.evaluateEffectiveRenderState({
        groupId: fill.groupId,
        canvasId: fill.canvasId,
        canvasLayerId: fill.canvasLayerId,
        stage: this.host.stage,
        contextFadeEnabled: false,
      });
      if (!state.editable) return false;
    } else if (!this.host.stage.isGroupEditable(fill.groupId)) {
      return false;
    }
    if (this.host.guides.isIsolateEnabled() && this.host.guides.getActiveGuideId() !== null) {
      return fill.guideId === this.host.guides.getActiveGuideId();
    }
    return true;
  }

  private getAccessibleSelectedStrokes(): StrokeData[] {
    const strokes = this.host.getStrokes();
    const result: StrokeData[] = [];
    for (const id of this.selection) {
      const stroke = strokes.get(id);
      if (stroke && this.isStrokeAccessible(stroke)) {
        result.push(stroke);
      }
    }
    return result;
  }

  private getAccessibleSelectedFills(): FillPolygonData[] {
    const fills = this.host.getFills?.();
    if (!fills) return [];
    const result: FillPolygonData[] = [];
    for (const id of this.fillSelection) {
      const fill = fills.get(id);
      if (fill && this.isFillAccessible(fill)) {
        result.push(fill);
      }
    }
    return result;
  }

  private computeGeometryCentroid(strokes: StrokeData[], fills: FillPolygonData[]): Vec3 {
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let count = 0;
    for (const stroke of strokes) {
      const matrix = getCanvasMatrix(this.host.canvases, stroke.canvasId);
      for (const pt of stroke.points) {
        const p = matrix ? transformPointByMatrix(pt.position, matrix) : pt.position;
        sx += p[0];
        sy += p[1];
        sz += p[2];
        count++;
      }
    }
    for (const fill of fills) {
      const matrix = getCanvasMatrix(this.host.canvases, fill.canvasId);
      const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
      const worldContour = fillRingToWorld3D(
        fill.contour,
        fill.planeOrigin,
        basis.tangent,
        basis.bitangent,
        matrix,
      );
      for (const p of worldContour) {
        sx += p[0];
        sy += p[1];
        sz += p[2];
        count++;
      }
    }
    if (count === 0) return computeCentroid(strokes);
    return [sx / count, sy / count, sz / count];
  }

  private getMirroredLiquifyBrushes(brush: LiquifyBrushInput): LiquifyBrushInput[] {
    if (!this.mirror.enabled) {
      return [brush];
    }
    const { origin, normal } = getMirrorPlaneBasis(this.mirror);
    const reflectedCenter = reflectPointWithBasis(brush.center, origin, normal);
    if (distSqVec3(brush.center, reflectedCenter) <= MIRROR_DEDUPE_EPS_SQ) {
      return [brush];
    }
    const reflectedDelta = reflectVectorWithoutNormalize(brush.delta, normal);
    return [
      brush,
      {
        ...brush,
        center: reflectedCenter,
        delta: reflectedDelta,
      },
    ];
  }

  private getMirroredQueryPoints(worldPos: Vec3): Vec3[] {
    const primary = cloneVec3(worldPos);
    if (!this.mirror.enabled) {
      return [primary];
    }
    const reflected = reflectPointAcrossPlane(primary, this.mirror);
    if (distSqVec3(primary, reflected) <= MIRROR_DEDUPE_EPS_SQ) {
      return [primary];
    }
    return [primary, reflected];
  }

  private allocateId(prefix: string, reserved: Set<string>): string {
    const existing = this.host.getStrokes();
    let candidate = `${prefix}-${this.nextIdSeq++}`;
    while (existing.has(candidate) || reserved.has(candidate)) {
      candidate = `${prefix}-${this.nextIdSeq++}`;
    }
    reserved.add(candidate);
    return candidate;
  }

  private allocateFillId(prefix: string, reserved: Set<string>): string {
    const existing = this.host.getFills?.();
    let candidate = `${prefix}-${this.nextIdSeq++}`;
    while (existing?.has(candidate) || reserved.has(candidate)) {
      candidate = `${prefix}-${this.nextIdSeq++}`;
    }
    reserved.add(candidate);
    return candidate;
  }
}

function snapshotsLabelForCount(count: number): string {
  return count > 1 ? 'Draw Stroke (Mirrored)' : 'Draw Stroke';
}
