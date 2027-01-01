import * as THREE from 'three';
import type { MirrorPlaneConfig, RadialSymmetryConfig, StrokeData, Vec3 } from '../core/types';

const MIN_VEC_LEN_SQ = 1e-12;
const MIN_RADIAL_COUNT = 3;
const MAX_RADIAL_COUNT = 16;

function getAxisNormal(axis: MirrorPlaneConfig['axis']): THREE.Vector3 {
  if (axis === 'y') return new THREE.Vector3(0, 1, 0);
  if (axis === 'z') return new THREE.Vector3(0, 0, 1);
  return new THREE.Vector3(1, 0, 0);
}

export function getMirrorPlaneBasis(mirror: MirrorPlaneConfig): {
  origin: THREE.Vector3;
  normal: THREE.Vector3;
} {
  const origin = new THREE.Vector3(mirror.position[0], mirror.position[1], mirror.position[2]);
  const baseNormal = getAxisNormal(mirror.axis);
  const normal = baseNormal.clone();
  const euler = new THREE.Euler(mirror.rotation[0], mirror.rotation[1], mirror.rotation[2], 'XYZ');
  normal.applyEuler(euler);
  if (normal.lengthSq() > MIN_VEC_LEN_SQ) {
    normal.normalize();
  } else {
    normal.copy(baseNormal);
  }
  return { origin, normal };
}

export function reflectPointAcrossPlane(p: Vec3, mirror: MirrorPlaneConfig): Vec3 {
  const { origin, normal } = getMirrorPlaneBasis(mirror);
  const dx = p[0] - origin.x;
  const dy = p[1] - origin.y;
  const dz = p[2] - origin.z;
  const signedDist = dx * normal.x + dy * normal.y + dz * normal.z;
  const twiceDist = 2 * signedDist;
  return [
    p[0] - twiceDist * normal.x,
    p[1] - twiceDist * normal.y,
    p[2] - twiceDist * normal.z,
  ];
}

export function reflectNormalAcrossPlane(n: Vec3, mirror: MirrorPlaneConfig): Vec3 {
  const { normal } = getMirrorPlaneBasis(mirror);
  const dot = n[0] * normal.x + n[1] * normal.y + n[2] * normal.z;
  const rx = n[0] - 2 * dot * normal.x;
  const ry = n[1] - 2 * dot * normal.y;
  const rz = n[2] - 2 * dot * normal.z;
  const lenSq = rx * rx + ry * ry + rz * rz;
  if (lenSq > MIN_VEC_LEN_SQ) {
    const invLen = 1 / Math.sqrt(lenSq);
    return [rx * invLen, ry * invLen, rz * invLen];
  }
  return [rx, ry, rz];
}

export function createMirroredStroke(
  stroke: StrokeData,
  mirror: MirrorPlaneConfig,
  newId: string,
): StrokeData {
  return {
    id: newId,
    groupId: stroke.groupId,
    guideId: stroke.guideId,
    ...(stroke.frameIndex !== undefined ? { frameIndex: stroke.frameIndex } : {}),
    brushId: stroke.brushId,
    ...(stroke.dimensionMode !== undefined ? { dimensionMode: stroke.dimensionMode } : {}),
    size: stroke.size,
    material: { ...stroke.material },
    points: stroke.points.map((pt) => ({
      ...pt,
      position: reflectPointAcrossPlane(pt.position, mirror),
      normal: reflectNormalAcrossPlane(pt.normal, mirror),
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    })),
  };
}

export function clampRadialCount(count: number): number {
  if (!Number.isFinite(count)) return 6;
  return Math.max(MIN_RADIAL_COUNT, Math.min(MAX_RADIAL_COUNT, Math.round(count)));
}

export function createRadialSymmetryStrokes(
  stroke: StrokeData,
  config: RadialSymmetryConfig,
  idFactory?: (copyIndex: number) => string,
): StrokeData[] {
  if (!config.enabled || stroke.canvasId) {
    return [];
  }
  if (!Number.isFinite(config.count) || Math.round(config.count) < MIN_RADIAL_COUNT) {
    return [];
  }

  const count = clampRadialCount(config.count);
  const axisVec = getAxisNormal(config.axis);
  const ox = Number.isFinite(config.origin[0]) ? config.origin[0] : 0;
  const oy = Number.isFinite(config.origin[1]) ? config.origin[1] : 0;
  const oz = Number.isFinite(config.origin[2]) ? config.origin[2] : 0;

  const quat = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const norm = new THREE.Vector3();
  const copies: StrokeData[] = [];

  for (let k = 1; k < count; k++) {
    const angle = (2 * Math.PI * k) / count;
    quat.setFromAxisAngle(axisVec, angle);
    const id = idFactory ? idFactory(k) : `${stroke.id}-radial-${k}`;
    copies.push({
      id,
      groupId: stroke.groupId,
      guideId: stroke.guideId,
      ...(stroke.frameIndex !== undefined ? { frameIndex: stroke.frameIndex } : {}),
      brushId: stroke.brushId,
      ...(stroke.dimensionMode !== undefined ? { dimensionMode: stroke.dimensionMode } : {}),
      size: stroke.size,
      material: { ...stroke.material },
      points: stroke.points.map((pt) => {
        pos.set(pt.position[0] - ox, pt.position[1] - oy, pt.position[2] - oz).applyQuaternion(quat);
        norm.set(pt.normal[0], pt.normal[1], pt.normal[2]).applyQuaternion(quat);
        if (norm.lengthSq() > MIN_VEC_LEN_SQ) {
          norm.normalize();
        }
        return {
          position: [pos.x + ox, pos.y + oy, pos.z + oz],
          normal: [norm.x, norm.y, norm.z],
          vectorAnchor: pt.vectorAnchor,
          vectorQuarter: pt.vectorQuarter,
          pressure: pt.pressure,
          tilt: [pt.tilt[0], pt.tilt[1]],
          t: pt.t,
        };
      }),
    });
  }

  return copies;
}
