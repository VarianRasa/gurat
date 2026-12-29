import * as THREE from 'three';
import type { MirrorPlaneConfig, StrokeData, Vec3 } from '../core/types';

const MIN_VEC_LEN_SQ = 1e-12;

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
    brushId: stroke.brushId,
    size: stroke.size,
    material: { ...stroke.material },
    points: stroke.points.map((pt) => ({
      position: reflectPointAcrossPlane(pt.position, mirror),
      normal: reflectNormalAcrossPlane(pt.normal, mirror),
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    })),
  };
}
