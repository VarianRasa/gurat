import * as THREE from 'three';
import {
  MeshBVH,
  acceleratedRaycast,
  getTriangleHitPointInfo,
  type HitPointInfo,
  type HitTriangleInfo,
} from 'three-mesh-bvh';
import type { DefaultPlaneMode, GuideData, PrimitiveKind, StrokeData, Vec3 } from '../core/types';
import {
  buildExtrudedGuideGeometry,
  buildPrimitiveGuideGeometry,
  createGuideOverlayMaterial,
} from './GuideGeometry';
import {
  buildBentGuideGeometry,
  buildLoftGuideGeometry,
  buildRevolveGuideGeometry,
} from './LoftGuideBuilder';
import {
  SAFE_REFERENCE_IMAGE_DATA_URL,
  buildImportedMeshGeometry,
} from './ReferenceLoader';

export interface GuideHit {
  position: Vec3;
  normal: Vec3;
  guideId: string | null;
  clamped: boolean;
}

export interface GuideManagerSerialized {
  guides: GuideData[];
  activeGuideId: string | null;
  defaultPlaneMode: DefaultPlaneMode;
  guideLock: boolean;
  isolate: boolean;
}

interface GuideEntry {
  data: GuideData;
  mesh: THREE.Mesh | null;
  geometry: THREE.BufferGeometry | null;
  material: THREE.ShaderMaterial | THREE.MeshBasicMaterial | null;
  texture: THREE.Texture | null;
  bvh: MeshBVH | null;
  disposed: boolean;
}

const ACTIVE_GUIDE_COLOR = '#3b82f6';
const INACTIVE_GUIDE_COLOR = '#64748b';
const ACTIVE_GUIDE_OPACITY = 0.28;
const INACTIVE_GUIDE_OPACITY = 0.12;
const DEFAULT_PROXIMITY_EPSILON = 0.08;
const DEFAULT_EXTRUDE_DEPTH_SPAN = 6;
const DEFAULT_REF_HEIGHT = 3;
const DEFAULT_REF_OPACITY = 0.75;
const MIN_REF_OPACITY = 0.05;
const MIN_DET = 1e-12;
const MIN_VEC_LEN_SQ = 1e-10;
const GUIDE_ID_PATTERN = /^guide-(\d+)$/;

// Scratch allocations for hot raycast and closest-point queries.
const _invMatrix = new THREE.Matrix4();
const _normalMatrix = new THREE.Matrix3();
const _worldRay = new THREE.Ray();
const _localRay = new THREE.Ray();
const _worldPoint = new THREE.Vector3();
const _localPoint = new THREE.Vector3();
const _worldNormal = new THREE.Vector3();
const _localNormal = new THREE.Vector3();
const _worldCenter = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _planeNormal = new THREE.Vector3();
const _plane = new THREE.Plane();
const _planeHit = new THREE.Vector3();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vC = new THREE.Vector3();
const _colVec = new THREE.Vector3();
const _worldBox = new THREE.Box3();
const _worldTri = new THREE.Triangle();
const _triClosest = new THREE.Vector3();
const _hitTarget: HitPointInfo = { point: new THREE.Vector3(), distance: 0, faceIndex: -1 };
const _triInfo: HitTriangleInfo = {
  face: { a: 0, b: 0, c: 0, materialIndex: 0, normal: new THREE.Vector3() },
  uv: new THREE.Vector2(),
  barycoord: new THREE.Vector3(),
};

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function sanitizeVec3Tuple(raw: Vec3, fallback: Vec3): Vec3 {
  return [
    Number.isFinite(raw[0]) ? raw[0] : fallback[0],
    Number.isFinite(raw[1]) ? raw[1] : fallback[1],
    Number.isFinite(raw[2]) ? raw[2] : fallback[2],
  ];
}

function toVec3(v: THREE.Vector3): Vec3 {
  return [v.x, v.y, v.z];
}

function cloneGuideData(data: GuideData): GuideData {
  return {
    ...data,
    position: [...data.position] as Vec3,
    rotation: [...data.rotation] as Vec3,
    scale: [...data.scale] as Vec3,
    ...(data.extrudedCurve
      ? { extrudedCurve: data.extrudedCurve.map((pt) => [...pt] as Vec3) }
      : {}),
    ...(data.extrudedViewDir ? { extrudedViewDir: [...data.extrudedViewDir] as Vec3 } : {}),
    ...(data.loftCurves
      ? { loftCurves: data.loftCurves.map((curve) => curve.map((pt) => [...pt] as Vec3)) }
      : {}),
    ...(data.revolveProfile
      ? { revolveProfile: data.revolveProfile.map((pt) => [...pt] as Vec3) }
      : {}),
    ...(data.importedPositions ? { importedPositions: [...data.importedPositions] } : {}),
    ...(data.importedIndices ? { importedIndices: [...data.importedIndices] } : {}),
  };
}

function createFallbackRefTexture(): THREE.DataTexture {
  const pixel = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(pixel, 1, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function hasValidMeshGeometry(geometry: THREE.BufferGeometry): boolean {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return false;
  const indexAttr = geometry.getIndex();
  if (indexAttr) {
    return indexAttr.count >= 3;
  }
  return true;
}

function capitalize(text: string): string {
  return text.length > 0 ? text[0].toUpperCase() + text.slice(1) : text;
}

function sampleSmoothLocalNormal(
  geometry: THREE.BufferGeometry,
  faceIndex: number,
  localPoint: THREE.Vector3,
  target: THREE.Vector3,
): THREE.Vector3 {
  const info = getTriangleHitPointInfo(localPoint, geometry, faceIndex, _triInfo);
  const normalAttr = geometry.getAttribute('normal');
  if (normalAttr) {
    _vA.fromBufferAttribute(normalAttr, info.face.a);
    _vB.fromBufferAttribute(normalAttr, info.face.b);
    _vC.fromBufferAttribute(normalAttr, info.face.c);
    target
      .set(0, 0, 0)
      .addScaledVector(_vA, info.barycoord.x)
      .addScaledVector(_vB, info.barycoord.y)
      .addScaledVector(_vC, info.barycoord.z);
    if (isFiniteVec3(target) && target.lengthSq() > MIN_VEC_LEN_SQ) {
      return target.normalize();
    }
  }
  target.copy(info.face.normal);
  if (isFiniteVec3(target) && target.lengthSq() > MIN_VEC_LEN_SQ) {
    return target.normalize();
  }
  return target.set(0, 1, 0);
}

function localNormalToWorld(
  localNormal: THREE.Vector3,
  matrixWorld: THREE.Matrix4,
  rayDirection: THREE.Vector3,
  target: THREE.Vector3,
): THREE.Vector3 {
  // Inverse-transpose normal matrix keeps normals orthogonal under non-uniform scale.
  _normalMatrix.getNormalMatrix(matrixWorld);
  target.copy(localNormal).applyMatrix3(_normalMatrix);
  if (!isFiniteVec3(target) || target.lengthSq() < MIN_VEC_LEN_SQ) {
    target.copy(rayDirection).negate();
  }
  if (!isFiniteVec3(target) || target.lengthSq() < MIN_VEC_LEN_SQ) {
    target.set(0, 1, 0);
  } else {
    target.normalize();
  }
  // Guide overlays are DoubleSide; orient hit normals toward the incoming ray.
  if (target.dot(rayDirection) > 0) {
    target.negate();
  }
  return target;
}

function getCameraForward(camera: THREE.Camera, target: THREE.Vector3): THREE.Vector3 {
  camera.updateMatrixWorld();
  camera.getWorldDirection(target);
  if (!isFiniteVec3(target) || target.lengthSq() < MIN_VEC_LEN_SQ) {
    return target.set(0, 0, -1);
  }
  return target.normalize();
}

function getMatrixScaleRange(matrix: THREE.Matrix4): { min: number; max: number } {
  const s0 = _colVec.setFromMatrixColumn(matrix, 0).length();
  const s1 = _colVec.setFromMatrixColumn(matrix, 1).length();
  const s2 = _colVec.setFromMatrixColumn(matrix, 2).length();
  return {
    min: Math.min(s0, s1, s2),
    max: Math.max(s0, s1, s2),
  };
}

export class GuideManager {
  readonly root: THREE.Group;

  private entries = new Map<string, GuideEntry>();
  private activeGuideId: string | null = null;
  private defaultPlaneMode: DefaultPlaneMode = 'view';
  private guideLock = false;
  private isolate = false;
  private nextGuideSeq = 1;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'gurat-guides';
  }

  createExtrudedGuide(
    curvePoints: Vec3[],
    viewDirection: Vec3,
    name?: string,
    depthSpan = DEFAULT_EXTRUDE_DEPTH_SPAN,
  ): GuideData {
    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const span =
      Number.isFinite(depthSpan) && depthSpan > 0 ? Math.max(1e-3, depthSpan) : DEFAULT_EXTRUDE_DEPTH_SPAN;
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Guide ${seq}`,
      type: 'extruded',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      extrudedCurve: curvePoints.map((pt) => [...pt] as Vec3),
      extrudedViewDir: [...viewDirection] as Vec3,
      extrudedDepthSpan: span,
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  createPrimitiveGuide(kind: PrimitiveKind, position: Vec3 = [0, 0, 0], name?: string): GuideData {
    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `${capitalize(kind)} ${seq}`,
      type: 'primitive',
      visible: true,
      position: sanitizeVec3Tuple(position, [0, 0, 0]),
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      primitiveKind: kind,
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  createLoftGuide(curves: Vec3[][], tension = 0.5, name?: string): GuideData | null {
    if (curves.length < 2) return null;
    const clampedTension = Number.isFinite(tension) ? Math.max(0, Math.min(1, tension)) : 0.5;
    const testGeo = buildLoftGuideGeometry(curves, clampedTension);
    if (!hasValidMeshGeometry(testGeo)) {
      testGeo.dispose();
      return null;
    }
    testGeo.dispose();

    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Loft ${seq}`,
      type: 'loft',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      loftCurves: curves.map((curve) => curve.map((pt) => [...pt] as Vec3)),
      loftTension: clampedTension,
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  setLoftTension(id: string, tension: number): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.data.type !== 'loft' || !entry.data.loftCurves || !entry.mesh) {
      return false;
    }
    if (!Number.isFinite(tension)) return false;
    const clamped = Math.max(0, Math.min(1, tension));
    const nextGeo = buildLoftGuideGeometry(entry.data.loftCurves, clamped);
    if (!hasValidMeshGeometry(nextGeo)) {
      nextGeo.dispose();
      return false;
    }
    this.replaceEntryGeometry(entry, nextGeo);
    entry.data.loftTension = clamped;
    return true;
  }

  bendGuide(id: string, bendAngle: number, bendAxis: 'x' | 'y' = 'x'): boolean {
    const entry = this.entries.get(id);
    if (!entry || !entry.mesh || !Number.isFinite(bendAngle)) {
      return false;
    }
    const { type, primitiveKind } = entry.data;
    const isBendable =
      type === 'extruded' || type === 'bent' || (type === 'primitive' && primitiveKind === 'plane');
    if (!isBendable) {
      return false;
    }

    const clampedAngle = Math.max(-Math.PI, Math.min(Math.PI, bendAngle));
    const baseGeo = this.buildUnbentBaseGeometry(entry.data);
    if (!baseGeo) return false;
    const nextGeo = buildBentGuideGeometry(baseGeo, clampedAngle, bendAxis);
    baseGeo.dispose();
    if (!hasValidMeshGeometry(nextGeo)) {
      nextGeo.dispose();
      return false;
    }

    entry.data.type = 'bent';
    entry.data.bendAngle = clampedAngle;
    entry.data.bendAxis = bendAxis;
    this.replaceEntryGeometry(entry, nextGeo);
    return true;
  }

  createRevolveGuide(profile: Vec3[], name?: string, segments = 32): GuideData | null {
    if (profile.length < 2) return null;
    const segCount = Math.max(3, Math.min(128, Math.round(Number.isFinite(segments) ? segments : 32)));
    const testGeo = buildRevolveGuideGeometry(profile, segCount);
    if (!hasValidMeshGeometry(testGeo)) {
      testGeo.dispose();
      return null;
    }
    testGeo.dispose();

    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Revolve ${seq}`,
      type: 'loft',
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      revolveProfile: profile.map((pt) => [...pt] as Vec3),
      revolveSegments: segCount,
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  createReferenceImageGuide(
    dataUrl: string,
    aspect: number,
    position: Vec3 = [0, 0, 0],
    name?: string,
    opacity = DEFAULT_REF_OPACITY,
  ): GuideData {
    if (typeof dataUrl !== 'string' || !SAFE_REFERENCE_IMAGE_DATA_URL.test(dataUrl)) {
      throw new Error(
        'Invalid reference image data URL. Use a base64 PNG, JPG, or WebP data URL.',
      );
    }
    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
    const safeOpacity = Number.isFinite(opacity)
      ? Math.max(MIN_REF_OPACITY, Math.min(1, opacity))
      : DEFAULT_REF_OPACITY;
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Reference ${seq}`,
      type: 'reference-image',
      visible: true,
      position: sanitizeVec3Tuple(position, [0, 0, 0]),
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      referenceImageDataUrl: dataUrl,
      referenceAspect: safeAspect,
      referenceOpacity: safeOpacity,
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  setReferenceOpacity(id: string, opacity: number): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.data.type !== 'reference-image' || !Number.isFinite(opacity)) {
      return false;
    }
    const clamped = Math.max(MIN_REF_OPACITY, Math.min(1, opacity));
    entry.data.referenceOpacity = clamped;
    if (entry.material instanceof THREE.MeshBasicMaterial) {
      entry.material.opacity = clamped;
      entry.material.needsUpdate = true;
    }
    return true;
  }

  /**
   * Raycasts all visible 3D `reference-image` guide planes so the Eyedropper can
   * sample exact pixel colors from reference photos placed in 3D space.
   */
  pickReferenceImageAtRay(ray: THREE.Ray): {
    guideId: string;
    distance: number;
    uv: THREE.Vector2;
    dataUrl: string;
    texture: THREE.Texture | null;
  } | null {
    const meshes: THREE.Mesh[] = [];
    for (const entry of this.entries.values()) {
      if (entry.data.type !== 'reference-image' || !entry.data.visible) continue;
      if (!entry.mesh || !entry.mesh.visible) continue;
      entry.mesh.updateMatrixWorld(true);
      meshes.push(entry.mesh);
    }
    if (meshes.length === 0) return null;

    const raycaster = new THREE.Raycaster(ray.origin.clone(), ray.direction.clone().normalize());
    const hits = raycaster.intersectObjects(meshes, false);
    for (const hit of hits) {
      const guideId = hit.object.userData.guideId as string | undefined;
      if (!guideId || !hit.uv) continue;
      const entry = this.entries.get(guideId);
      if (!entry || !entry.data.referenceImageDataUrl) continue;
      return {
        guideId,
        distance: hit.distance,
        uv: hit.uv.clone(),
        dataUrl: entry.data.referenceImageDataUrl,
        texture: entry.texture,
      };
    }
    return null;
  }

  createImportedMeshGuide(
    positions: number[],
    indices: number[] | undefined,
    position: Vec3 = [0, 0, 0],
    name?: string,
  ): GuideData | null {
    const testGeo = buildImportedMeshGeometry(positions, indices);
    if (!hasValidMeshGeometry(testGeo)) {
      testGeo.dispose();
      return null;
    }
    testGeo.dispose();

    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = name?.trim();
    const data: GuideData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Mesh ${seq}`,
      type: 'imported-mesh',
      visible: true,
      position: sanitizeVec3Tuple(position, [0, 0, 0]),
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      importedPositions: [...positions],
      ...(indices && indices.length >= 3 ? { importedIndices: [...indices] } : {}),
    };
    this.registerEntry(data);
    this.setActiveGuide(data.id);
    return cloneGuideData(data);
  }

  /**
   * Instantiates any saved or imported GuideData template as a fresh active blue drawing guide.
   */
  createGuideFromData(
    template: Omit<GuideData, 'id'>,
    positionOverride?: Vec3,
    nameOverride?: string,
  ): GuideData | null {
    const seq = this.allocateGuideSeq();
    const id = `guide-${seq}`;
    const trimmed = (nameOverride ?? template.name).trim();
    const candidate = cloneGuideData({
      ...template,
      id,
      name: trimmed.length > 0 ? trimmed : `Guide ${seq}`,
      visible: true,
      position: positionOverride
        ? sanitizeVec3Tuple(positionOverride, [0, 0, 0])
        : sanitizeVec3Tuple(template.position, [0, 0, 0]),
      rotation: sanitizeVec3Tuple(template.rotation, [0, 0, 0]),
      scale: sanitizeVec3Tuple(template.scale, [1, 1, 1]),
    });

    const testGeo = this.buildGeometryForGuide(candidate);
    if (!testGeo || !hasValidMeshGeometry(testGeo)) {
      testGeo?.dispose();
      return null;
    }
    testGeo.dispose();

    this.registerEntry(candidate);
    this.setActiveGuide(candidate.id);
    return cloneGuideData(candidate);
  }

  getGuides(): GuideData[] {
    return Array.from(this.entries.values(), (entry) => cloneGuideData(entry.data));
  }

  getGuide(id: string): GuideData | undefined {
    const entry = this.entries.get(id);
    return entry ? cloneGuideData(entry.data) : undefined;
  }

  getGuideMesh(id: string): THREE.Mesh | undefined {
    return this.entries.get(id)?.mesh ?? undefined;
  }

  getActiveGuideId(): string | null {
    return this.activeGuideId;
  }

  setActiveGuide(id: string | null): void {
    if (id !== null && !this.entries.has(id)) {
      return;
    }
    this.activeGuideId = id;
    this.refreshActiveMaterials();
  }

  pickGuideAtRay(ray: THREE.Ray): string | null {
    if (!this.normalizeWorldRay(ray)) {
      return null;
    }
    let closestId: string | null = null;
    let closestDistance = Infinity;

    for (const entry of this.entries.values()) {
      if (!entry.data.visible || !entry.mesh || !entry.bvh || !entry.geometry) {
        continue;
      }
      const hit = this.raycastGuideEntry(entry, _worldRay);
      if (hit && hit.distance < closestDistance) {
        closestDistance = hit.distance;
        closestId = entry.data.id;
      }
    }
    return closestId;
  }

  setDefaultPlaneMode(mode: DefaultPlaneMode): void {
    this.defaultPlaneMode = mode;
  }

  getDefaultPlaneMode(): DefaultPlaneMode {
    return this.defaultPlaneMode;
  }

  setGuideLock(locked: boolean): void {
    this.guideLock = locked;
  }

  isGuideLockEnabled(): boolean {
    return this.guideLock;
  }

  setIsolate(isolated: boolean): void {
    this.isolate = isolated;
  }

  isIsolateEnabled(): boolean {
    return this.isolate;
  }

  setGuideVisible(id: string, visible: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.visible = visible;
    if (entry.mesh) {
      entry.mesh.visible = visible;
    }
  }

  renameGuide(id: string, name: string): void {
    const entry = this.entries.get(id);
    const trimmed = name.trim();
    if (!entry || trimmed.length === 0) return;
    entry.data.name = trimmed;
  }

  duplicateGuide(id: string): GuideData | null {
    const source = this.entries.get(id);
    if (!source) return null;
    const seq = this.allocateGuideSeq();
    const copy = cloneGuideData(source.data);
    copy.id = `guide-${seq}`;
    copy.name = `${source.data.name} Copy`;
    this.registerEntry(copy);
    this.setActiveGuide(copy.id);
    return cloneGuideData(copy);
  }

  transformGuide(id: string, position: Vec3, rotation: Vec3, scale: Vec3): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.position = sanitizeVec3Tuple(position, entry.data.position);
    entry.data.rotation = sanitizeVec3Tuple(rotation, entry.data.rotation);
    entry.data.scale = sanitizeVec3Tuple(scale, entry.data.scale);
    if (entry.mesh) {
      entry.mesh.position.set(...entry.data.position);
      entry.mesh.rotation.set(...entry.data.rotation);
      entry.mesh.scale.set(...entry.data.scale);
      entry.mesh.updateMatrixWorld(true);
    }
  }

  deleteGuide(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.disposeEntry(entry);
    this.entries.delete(id);
    if (this.activeGuideId === id) {
      this.activeGuideId = null;
      this.refreshActiveMaterials();
    }
    return true;
  }

  raycastSurface(
    ray: THREE.Ray,
    camera: THREE.Camera,
    orbitTarget: THREE.Vector3,
    isMidStroke: boolean,
    startedOnGuideId: string | null,
  ): GuideHit | null {
    if (!this.normalizeWorldRay(ray)) {
      return null;
    }

    // Mid-stroke boundary clamp: never jump to a background plane if the stroke began on a guide.
    if (isMidStroke && startedOnGuideId !== null) {
      const originEntry = this.entries.get(startedOnGuideId);
      if (originEntry && originEntry.mesh && originEntry.bvh && originEntry.geometry) {
        const directHit = this.raycastGuideEntry(originEntry, _worldRay);
        if (directHit) {
          return {
            position: toVec3(directHit.position),
            normal: toVec3(directHit.normal),
            guideId: originEntry.data.id,
            clamped: false,
          };
        }
        return this.clampToGuideBoundary(originEntry, _worldRay, camera);
      }
      if (this.guideLock) {
        return null;
      }
    }

    const stayOnFallbackPlane = isMidStroke && startedOnGuideId === null;

    if (this.activeGuideId !== null) {
      const activeEntry = this.entries.get(this.activeGuideId);
      if (activeEntry && activeEntry.data.visible && activeEntry.mesh && activeEntry.bvh && activeEntry.geometry) {
        if (!stayOnFallbackPlane) {
          const hit = this.raycastGuideEntry(activeEntry, _worldRay);
          if (hit) {
            return {
              position: toVec3(hit.position),
              normal: toVec3(hit.normal),
              guideId: activeEntry.data.id,
              clamped: false,
            };
          }
        }
        if (this.guideLock) {
          return null;
        }
        const center = this.getGuideWorldCenter(activeEntry);
        return this.intersectViewAlignedPlane(_worldRay, camera, center);
      }
      if (this.guideLock) {
        return null;
      }
    }

    if (this.defaultPlaneMode === 'ground') {
      _planeNormal.set(0, 1, 0);
      _plane.set(_planeNormal, 0);
      if (!_worldRay.intersectPlane(_plane, _planeHit)) {
        return null;
      }
      const normalY = _worldRay.direction.y > 0 ? -1 : 1;
      return {
        position: toVec3(_planeHit),
        normal: [0, normalY, 0],
        guideId: null,
        clamped: false,
      };
    }

    if (this.defaultPlaneMode === 'xy') {
      _planeNormal.set(0, 0, 1);
      _plane.setFromNormalAndCoplanarPoint(_planeNormal, orbitTarget);
      if (!_worldRay.intersectPlane(_plane, _planeHit)) {
        return null;
      }
      const normalZ = _worldRay.direction.z > 0 ? -1 : 1;
      return {
        position: toVec3(_planeHit),
        normal: [0, 0, normalZ],
        guideId: null,
        clamped: false,
      };
    }

    if (this.defaultPlaneMode === 'yz') {
      _planeNormal.set(1, 0, 0);
      _plane.setFromNormalAndCoplanarPoint(_planeNormal, orbitTarget);
      if (!_worldRay.intersectPlane(_plane, _planeHit)) {
        return null;
      }
      const normalX = _worldRay.direction.x > 0 ? -1 : 1;
      return {
        position: toVec3(_planeHit),
        normal: [normalX, 0, 0],
        guideId: null,
        clamped: false,
      };
    }

    return this.intersectViewAlignedPlane(_worldRay, camera, orbitTarget);
  }

  isStrokeAccessibleUnderIsolation(
    stroke: StrokeData,
    proximityEpsilon = DEFAULT_PROXIMITY_EPSILON,
  ): boolean {
    if (!this.isolate || this.activeGuideId === null) {
      return true;
    }
    const activeEntry = this.entries.get(this.activeGuideId);
    if (!activeEntry) {
      return true;
    }
    if (stroke.guideId === activeEntry.data.id) {
      return true;
    }
    if (!activeEntry.mesh || !activeEntry.bvh || !activeEntry.geometry) {
      return false;
    }

    activeEntry.mesh.updateMatrixWorld(true);
    const matrixWorld = activeEntry.mesh.matrixWorld;
    if (Math.abs(matrixWorld.determinant()) < MIN_DET) {
      return false;
    }
    _invMatrix.copy(matrixWorld).invert();

    const epsilon = Number.isFinite(proximityEpsilon)
      ? Math.max(0, proximityEpsilon)
      : DEFAULT_PROXIMITY_EPSILON;
    const { min: minScale, max: maxScale } = getMatrixScaleRange(matrixWorld);
    if (minScale <= 1e-8) {
      return false;
    }
    const isUniform = maxScale - minScale <= 1e-4 * maxScale;

    for (const pt of stroke.points) {
      _worldPoint.set(pt.position[0], pt.position[1], pt.position[2]);
      if (!isFiniteVec3(_worldPoint)) continue;
      if (
        this.isPointWithinGuideSurface(
          activeEntry.bvh,
          activeEntry.geometry,
          matrixWorld,
          _worldPoint,
          epsilon,
          minScale,
          isUniform,
        )
      ) {
        return true;
      }
    }
    return false;
  }

  serialize(): GuideManagerSerialized {
    return {
      guides: this.getGuides(),
      activeGuideId: this.activeGuideId,
      defaultPlaneMode: this.defaultPlaneMode,
      guideLock: this.guideLock,
      isolate: this.isolate,
    };
  }

  hydrate(data: GuideManagerSerialized): void {
    this.clearEntries();
    let maxSeq = 0;

    for (const rawGuide of data.guides) {
      const cloned = cloneGuideData(rawGuide);
      this.registerEntry(cloned);
      const match = GUIDE_ID_PATTERN.exec(cloned.id);
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }

    this.nextGuideSeq = maxSeq + 1;
    this.defaultPlaneMode = data.defaultPlaneMode;
    this.guideLock = data.guideLock;
    this.isolate = data.isolate;
    this.activeGuideId =
      data.activeGuideId !== null && this.entries.has(data.activeGuideId)
        ? data.activeGuideId
        : null;
    this.refreshActiveMaterials();
  }

  dispose(): void {
    this.clearEntries();
    this.activeGuideId = null;
  }

  private allocateGuideSeq(): number {
    let candidate = this.nextGuideSeq;
    while (this.entries.has(`guide-${candidate}`)) {
      candidate++;
    }
    this.nextGuideSeq = candidate + 1;
    return candidate;
  }

  private registerEntry(data: GuideData): void {
    const geometry = this.buildGeometryForGuide(data);
    if (!geometry || !hasValidMeshGeometry(geometry)) {
      geometry?.dispose();
      this.entries.set(data.id, {
        data,
        mesh: null,
        geometry: null,
        material: null,
        texture: null,
        bvh: null,
        disposed: false,
      });
      return;
    }

    const bvh = new MeshBVH(geometry);
    geometry.boundsTree = bvh;

    const isActive = this.activeGuideId === data.id;
    let material: THREE.ShaderMaterial | THREE.MeshBasicMaterial;
    let texture: THREE.Texture | null = null;

    if (data.type === 'reference-image') {
      texture = createFallbackRefTexture();
      const opacity = Number.isFinite(data.referenceOpacity)
        ? Math.max(MIN_REF_OPACITY, Math.min(1, data.referenceOpacity!))
        : DEFAULT_REF_OPACITY;
      material = new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
    } else {
      material = createGuideOverlayMaterial(isActive);
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = data.id;
    mesh.userData.guideId = data.id;
    mesh.visible = data.visible;
    mesh.renderOrder = isActive ? 2 : 1;
    mesh.raycast = acceleratedRaycast;
    mesh.position.set(...data.position);
    mesh.rotation.set(...data.rotation);
    mesh.scale.set(...data.scale);
    mesh.updateMatrixWorld(true);

    const entry: GuideEntry = {
      data,
      mesh,
      geometry,
      material,
      texture,
      bvh,
      disposed: false,
    };

    this.root.add(mesh);
    this.entries.set(data.id, entry);

    if (data.type === 'reference-image' && data.referenceImageDataUrl) {
      this.attachReferenceImageTexture(entry, data.referenceImageDataUrl);
    }
  }

  private attachReferenceImageTexture(entry: GuideEntry, dataUrl: string): void {
    if (typeof Image === 'undefined' || !SAFE_REFERENCE_IMAGE_DATA_URL.test(dataUrl)) return;
    let swapped = false;
    const img = new Image();
    const applyLoadedImage = () => {
      if (swapped || entry.disposed || this.entries.get(entry.data.id) !== entry) {
        return;
      }
      if (img.naturalWidth <= 0 || img.naturalHeight <= 0) {
        return;
      }
      swapped = true;
      const loadedTex = new THREE.Texture(img);
      loadedTex.colorSpace = THREE.SRGBColorSpace;
      loadedTex.needsUpdate = true;
      if (entry.texture) {
        entry.texture.dispose();
      }
      entry.texture = loadedTex;
      if (entry.material instanceof THREE.MeshBasicMaterial) {
        entry.material.map = loadedTex;
        entry.material.needsUpdate = true;
      }
    };
    img.onload = applyLoadedImage;
    img.onerror = () => {
      // Keep neutral fallback DataTexture if decoding fails.
    };
    img.src = dataUrl;
    if (img.complete && img.naturalWidth > 0) {
      applyLoadedImage();
    }
  }

  private buildUnbentBaseGeometry(data: GuideData): THREE.BufferGeometry | null {
    if (data.extrudedCurve) {
      return buildExtrudedGuideGeometry(
        data.extrudedCurve,
        data.extrudedViewDir ?? [0, 0, 1],
        data.extrudedDepthSpan ?? DEFAULT_EXTRUDE_DEPTH_SPAN,
      );
    }
    if (data.type === 'primitive' || data.type === 'bent') {
      return buildPrimitiveGuideGeometry(data.primitiveKind ?? 'plane');
    }
    return null;
  }

  private buildGeometryForGuide(data: GuideData): THREE.BufferGeometry | null {
    if (data.type === 'extruded') {
      return buildExtrudedGuideGeometry(
        data.extrudedCurve ?? [],
        data.extrudedViewDir ?? [0, 0, 1],
        data.extrudedDepthSpan ?? DEFAULT_EXTRUDE_DEPTH_SPAN,
      );
    }
    if (data.type === 'primitive') {
      return buildPrimitiveGuideGeometry(data.primitiveKind ?? 'plane');
    }
    if (data.type === 'loft') {
      if (data.revolveProfile && data.revolveProfile.length >= 2) {
        return buildRevolveGuideGeometry(data.revolveProfile, data.revolveSegments ?? 32);
      }
      if (data.loftCurves && data.loftCurves.length >= 2) {
        return buildLoftGuideGeometry(data.loftCurves, data.loftTension ?? 0.5);
      }
      return null;
    }
    if (data.type === 'bent') {
      const base = this.buildUnbentBaseGeometry(data);
      if (!base) return null;
      const bent = buildBentGuideGeometry(base, data.bendAngle ?? 0, data.bendAxis ?? 'x');
      base.dispose();
      return bent;
    }
    if (data.type === 'reference-image') {
      const aspect =
        Number.isFinite(data.referenceAspect) && data.referenceAspect! > 0
          ? data.referenceAspect!
          : 1;
      const geo = new THREE.PlaneGeometry(DEFAULT_REF_HEIGHT * aspect, DEFAULT_REF_HEIGHT, 4, 4);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();
      return geo;
    }
    if (data.type === 'imported-mesh') {
      if (!data.importedPositions || data.importedPositions.length < 9) {
        return null;
      }
      return buildImportedMeshGeometry(data.importedPositions, data.importedIndices);
    }
    return null;
  }

  private replaceEntryGeometry(entry: GuideEntry, nextGeo: THREE.BufferGeometry): void {
    const nextBvh = new MeshBVH(nextGeo);
    nextGeo.boundsTree = nextBvh;
    const prevGeo = entry.geometry;
    entry.geometry = nextGeo;
    entry.bvh = nextBvh;
    if (entry.mesh) {
      entry.mesh.geometry = nextGeo;
    }
    if (prevGeo) {
      prevGeo.boundsTree = undefined;
      prevGeo.dispose();
    }
  }

  private refreshActiveMaterials(): void {
    for (const entry of this.entries.values()) {
      if (!entry.material || !entry.mesh) continue;
      const isActive = entry.data.id === this.activeGuideId;
      if (entry.material instanceof THREE.ShaderMaterial) {
        entry.material.uniforms.uActive.value = isActive ? 1 : 0;
        (entry.material.uniforms.uColor.value as THREE.Color).set(
          isActive ? ACTIVE_GUIDE_COLOR : INACTIVE_GUIDE_COLOR,
        );
        entry.material.uniforms.uOpacity.value = isActive
          ? ACTIVE_GUIDE_OPACITY
          : INACTIVE_GUIDE_OPACITY;
      }
      entry.mesh.renderOrder = isActive ? 2 : 1;
    }
  }

  private normalizeWorldRay(ray: THREE.Ray): boolean {
    if (!isFiniteVec3(ray.origin) || !isFiniteVec3(ray.direction)) {
      return false;
    }
    if (ray.direction.lengthSq() < MIN_DET) {
      return false;
    }
    _worldRay.origin.copy(ray.origin);
    _worldRay.direction.copy(ray.direction).normalize();
    return true;
  }

  private getGuideWorldCenter(entry: GuideEntry): THREE.Vector3 {
    if (!entry.geometry || !entry.mesh) {
      return _worldCenter.set(...entry.data.position);
    }
    entry.mesh.updateMatrixWorld(true);
    if (!entry.geometry.boundingBox) {
      entry.geometry.computeBoundingBox();
    }
    entry.geometry.boundingBox!.getCenter(_worldCenter);
    return _worldCenter.applyMatrix4(entry.mesh.matrixWorld);
  }

  private raycastGuideEntry(
    entry: GuideEntry,
    worldRay: THREE.Ray,
  ): { position: THREE.Vector3; normal: THREE.Vector3; distance: number } | null {
    const { mesh, bvh, geometry } = entry;
    if (!mesh || !bvh || !geometry) return null;

    mesh.updateMatrixWorld(true);
    if (Math.abs(mesh.matrixWorld.determinant()) < MIN_DET) {
      return null;
    }
    _invMatrix.copy(mesh.matrixWorld).invert();
    _localRay.copy(worldRay).applyMatrix4(_invMatrix);

    const hit = bvh.raycastFirst(_localRay, THREE.DoubleSide);
    if (!hit) return null;

    _worldPoint.copy(hit.point).applyMatrix4(mesh.matrixWorld);
    const distance = _worldPoint.distanceTo(worldRay.origin);
    if (hit.faceIndex != null) {
      sampleSmoothLocalNormal(geometry, hit.faceIndex, hit.point, _localNormal);
    } else if (hit.face?.normal) {
      _localNormal.copy(hit.face.normal);
    } else {
      _localNormal.set(0, 1, 0);
    }
    localNormalToWorld(_localNormal, mesh.matrixWorld, worldRay.direction, _worldNormal);

    return {
      position: _worldPoint.clone(),
      normal: _worldNormal.clone(),
      distance,
    };
  }

  private clampToGuideBoundary(
    entry: GuideEntry,
    worldRay: THREE.Ray,
    camera: THREE.Camera,
  ): GuideHit | null {
    const { mesh, bvh, geometry } = entry;
    if (!mesh || !bvh || !geometry) return null;

    mesh.updateMatrixWorld(true);
    if (Math.abs(mesh.matrixWorld.determinant()) < MIN_DET) {
      return null;
    }

    const center = this.getGuideWorldCenter(entry);
    getCameraForward(camera, _camDir);
    _planeNormal.copy(_camDir).negate();
    _plane.setFromNormalAndCoplanarPoint(_planeNormal, center);

    if (!worldRay.intersectPlane(_plane, _planeHit)) {
      worldRay.closestPointToPoint(center, _planeHit);
    }

    _invMatrix.copy(mesh.matrixWorld).invert();
    _localPoint.copy(_planeHit).applyMatrix4(_invMatrix);

    const closest = bvh.closestPointToPoint(_localPoint, _hitTarget);
    if (!closest) return null;

    _worldPoint.copy(closest.point).applyMatrix4(mesh.matrixWorld);
    sampleSmoothLocalNormal(geometry, closest.faceIndex, closest.point, _localNormal);
    localNormalToWorld(_localNormal, mesh.matrixWorld, worldRay.direction, _worldNormal);

    return {
      position: toVec3(_worldPoint),
      normal: toVec3(_worldNormal),
      guideId: entry.data.id,
      clamped: true,
    };
  }

  private intersectViewAlignedPlane(
    worldRay: THREE.Ray,
    camera: THREE.Camera,
    anchor: THREE.Vector3,
  ): GuideHit | null {
    getCameraForward(camera, _camDir);
    _planeNormal.copy(_camDir).negate();
    _plane.setFromNormalAndCoplanarPoint(_planeNormal, anchor);

    if (!worldRay.intersectPlane(_plane, _planeHit)) {
      return null;
    }
    if (_planeNormal.dot(worldRay.direction) > 0) {
      _planeNormal.negate();
    }
    return {
      position: toVec3(_planeHit),
      normal: toVec3(_planeNormal),
      guideId: null,
      clamped: false,
    };
  }

  private isPointWithinGuideSurface(
    bvh: MeshBVH,
    geometry: THREE.BufferGeometry,
    matrixWorld: THREE.Matrix4,
    worldPoint: THREE.Vector3,
    epsilon: number,
    minScale: number,
    isUniform: boolean,
  ): boolean {
    _localPoint.copy(worldPoint).applyMatrix4(_invMatrix);
    const localMaxThreshold = isUniform ? epsilon / minScale : Infinity;
    const hit = bvh.closestPointToPoint(_localPoint, _hitTarget, 0, localMaxThreshold);
    if (!hit) {
      return false;
    }

    const mappedDist = _vA.copy(hit.point).applyMatrix4(matrixWorld).distanceTo(worldPoint);
    if (mappedDist <= epsilon) {
      return true;
    }
    if (isUniform || hit.distance * minScale > epsilon) {
      return false;
    }

    // Under non-uniform scale, local-closest may slightly overestimate true world distance.
    const posAttr = geometry.getAttribute('position');
    if (!posAttr) return false;
    const epsSq = epsilon * epsilon;
    let found = false;

    bvh.shapecast({
      intersectsBounds: (box) => {
        _worldBox.copy(box).applyMatrix4(matrixWorld);
        return _worldBox.distanceToPoint(worldPoint) <= epsilon;
      },
      intersectsTriangle: (tri) => {
        _worldTri.a.copy(tri.a).applyMatrix4(matrixWorld);
        _worldTri.b.copy(tri.b).applyMatrix4(matrixWorld);
        _worldTri.c.copy(tri.c).applyMatrix4(matrixWorld);
        _worldTri.closestPointToPoint(worldPoint, _triClosest);
        if (_triClosest.distanceToSquared(worldPoint) <= epsSq) {
          found = true;
          return true;
        }
        return false;
      },
    });
    return found;
  }

  private clearEntries(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
  }

  private disposeEntry(entry: GuideEntry): void {
    entry.disposed = true;
    if (entry.mesh) {
      this.root.remove(entry.mesh);
    }
    if (entry.geometry) {
      entry.geometry.boundsTree = undefined;
      entry.geometry.dispose();
    }
    if (entry.material) {
      entry.material.dispose();
    }
    if (entry.texture) {
      entry.texture.dispose();
      entry.texture = null;
    }
    entry.bvh = null;
  }
}
