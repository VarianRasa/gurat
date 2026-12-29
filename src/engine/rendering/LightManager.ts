import * as THREE from 'three';
import type { SceneLightData, Vec3 } from '../core/types';

interface LightEntry {
  data: SceneLightData;
  light: THREE.PointLight | THREE.SpotLight;
  spotTarget: THREE.Object3D | null;
  poolMesh: THREE.Mesh;
  poolGeometry: THREE.CircleGeometry;
  poolMaterial: THREE.ShaderMaterial;
  markerGroup: THREE.Group;
  bulbMesh: THREE.Mesh;
  bulbGeometry: THREE.SphereGeometry;
  bulbMaterial: THREE.MeshBasicMaterial;
  ringMesh: THREE.Mesh;
  ringGeometry: THREE.TorusGeometry;
  ringMaterial: THREE.MeshBasicMaterial;
  aimLine: THREE.Line | null;
  aimGeometry: THREE.BufferGeometry | null;
  aimMaterial: THREE.LineBasicMaterial | null;
}

const DEFAULT_LIGHT_POSITION: Vec3 = [0, 2.5, 0];
const DEFAULT_LIGHT_COLOR = '#ffd27d';
const DEFAULT_LIGHT_INTENSITY = 3;
const DEFAULT_LIGHT_DISTANCE = 8;
const DEFAULT_LIGHT_DECAY = 2;

const GROUND_POOL_Y = 0.002;
const POOL_SEGMENTS = 48;
const MIN_POOL_RADIUS = 0.4;
const MAX_POOL_OPACITY = 0.65;
const MAX_SPOT_PROJECTION_DIST = 25;

const SPOT_ANGLE = Math.PI / 5;
const SPOT_PENUMBRA = 0.45;

const BULB_RADIUS = 0.14;
const RING_RADIUS = 0.26;
const RING_TUBE = 0.015;
const PICK_RADIUS = 0.32;
const SELECTED_MARKER_SCALE = 1.22;
const SELECTED_RING_COLOR = '#3b82f6';
const UNSELECTED_RING_OPACITY = 0.72;
const AIM_LINE_OPACITY = 0.55;

const MIN_EPS = 1e-8;
const MIN_DIR_Y = 1e-4;
const LIGHT_ID_PATTERN = /^light-(\d+)$/;

const GROUND_POOL_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const GROUND_POOL_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;

void main() {
  float dist = length(vUv - vec2(0.5)) * 2.0;
  float falloff = 1.0 - smoothstep(0.0, 1.0, dist);
  falloff = falloff * falloff;
  float alpha = falloff * uOpacity;
  if (alpha <= 0.001) discard;
  gl_FragColor = vec4(uColor, alpha);
  #include <colorspace_fragment>
}
`;

// Scratch math objects reused across picking and pool projection.
const _worldRay = new THREE.Ray();
const _markerWorldPos = new THREE.Vector3();
const _pickSphere = new THREE.Sphere();
const _hitPoint = new THREE.Vector3();
const _spotDir = new THREE.Vector3();

function isFiniteVec3(v: THREE.Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function sanitizeVec3(raw: Vec3 | undefined, fallback: Vec3): Vec3 {
  if (!raw) {
    return [fallback[0], fallback[1], fallback[2]];
  }
  return [
    Number.isFinite(raw[0]) ? raw[0] : fallback[0],
    Number.isFinite(raw[1]) ? raw[1] : fallback[1],
    Number.isFinite(raw[2]) ? raw[2] : fallback[2],
  ];
}

function sanitizeColor(raw: string | undefined, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function sanitizeNonNegative(raw: number | undefined, fallback: number): number {
  if (raw === undefined || !Number.isFinite(raw) || raw < 0) {
    return fallback;
  }
  return raw;
}

function sanitizeKind(raw: SceneLightData['kind'] | undefined): 'point' | 'spot' {
  return raw === 'spot' ? 'spot' : 'point';
}

function cloneLightData(data: SceneLightData): SceneLightData {
  return {
    id: data.id,
    name: data.name,
    kind: data.kind,
    visible: data.visible,
    position: [data.position[0], data.position[1], data.position[2]],
    ...(data.target
      ? { target: [data.target[0], data.target[1], data.target[2]] as Vec3 }
      : {}),
    color: data.color,
    intensity: data.intensity,
    distance: data.distance,
    castGroundPool: data.castGroundPool,
  };
}

function defaultSpotTarget(position: Vec3): Vec3 {
  return [position[0], 0, position[2]];
}

function createPoolMaterial(color: string): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: 0 },
    },
    vertexShader: GROUND_POOL_VERTEX_SHADER,
    fragmentShader: GROUND_POOL_FRAGMENT_SHADER,
  });
}

function createThreeLight(
  data: SceneLightData,
): { light: THREE.PointLight | THREE.SpotLight; spotTarget: THREE.Object3D | null } {
  if (data.kind === 'spot') {
    const spot = new THREE.SpotLight(
      data.color,
      data.intensity,
      data.distance,
      SPOT_ANGLE,
      SPOT_PENUMBRA,
      DEFAULT_LIGHT_DECAY,
    );
    spot.name = data.id;
    spot.userData.lightId = data.id;
    spot.position.set(data.position[0], data.position[1], data.position[2]);
    spot.visible = data.visible;

    const targetPos = data.target ?? defaultSpotTarget(data.position);
    const spotTarget = new THREE.Object3D();
    spotTarget.name = `${data.id}-target`;
    spotTarget.userData.lightId = data.id;
    spotTarget.position.set(targetPos[0], targetPos[1], targetPos[2]);
    spot.target = spotTarget;

    return { light: spot, spotTarget };
  }

  const point = new THREE.PointLight(
    data.color,
    data.intensity,
    data.distance,
    DEFAULT_LIGHT_DECAY,
  );
  point.name = data.id;
  point.userData.lightId = data.id;
  point.position.set(data.position[0], data.position[1], data.position[2]);
  point.visible = data.visible;
  return { light: point, spotTarget: null };
}

function createAimLine(
  id: string,
  color: string,
): {
  aimLine: THREE.Line;
  aimGeometry: THREE.BufferGeometry;
  aimMaterial: THREE.LineBasicMaterial;
} {
  const aimGeometry = new THREE.BufferGeometry();
  aimGeometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -1, 0], 3));
  const aimMaterial = new THREE.LineBasicMaterial({
    color,
    transparent: true,
    opacity: AIM_LINE_OPACITY,
    depthWrite: false,
  });
  const aimLine = new THREE.Line(aimGeometry, aimMaterial);
  aimLine.name = `${id}-aim`;
  aimLine.userData.isLightOverlay = true;
  aimLine.userData.lightId = id;
  return { aimLine, aimGeometry, aimMaterial };
}

function normalizeWorldRay(ray: THREE.Ray): boolean {
  if (!isFiniteVec3(ray.origin) || !isFiniteVec3(ray.direction)) {
    return false;
  }
  if (ray.direction.lengthSq() < MIN_EPS) {
    return false;
  }
  _worldRay.origin.copy(ray.origin);
  _worldRay.direction.copy(ray.direction).normalize();
  return true;
}

export class LightManager {
  readonly root: THREE.Group;

  private readonly entries = new Map<string, LightEntry>();
  private selectedLightId: string | null = null;
  private nextLightSeq = 1;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'gurat-lights';
  }

  createLight(
    kind: 'point' | 'spot',
    position?: Vec3,
    opts?: Partial<Omit<SceneLightData, 'id' | 'kind' | 'position'>>,
  ): SceneLightData {
    const seq = this.allocateLightSeq();
    const id = `light-${seq}`;
    const normalizedKind = sanitizeKind(kind);
    const pos = sanitizeVec3(position, DEFAULT_LIGHT_POSITION);
    const trimmedName = opts?.name?.trim();
    const data: SceneLightData = {
      id,
      name:
        trimmedName && trimmedName.length > 0
          ? trimmedName
          : normalizedKind === 'spot'
            ? `Spot Light ${seq}`
            : `Point Light ${seq}`,
      kind: normalizedKind,
      visible: opts?.visible !== undefined ? Boolean(opts.visible) : true,
      position: pos,
      ...(normalizedKind === 'spot'
        ? { target: sanitizeVec3(opts?.target, defaultSpotTarget(pos)) }
        : {}),
      color: sanitizeColor(opts?.color, DEFAULT_LIGHT_COLOR),
      intensity: sanitizeNonNegative(opts?.intensity, DEFAULT_LIGHT_INTENSITY),
      distance: sanitizeNonNegative(opts?.distance, DEFAULT_LIGHT_DISTANCE),
      castGroundPool: opts?.castGroundPool !== undefined ? Boolean(opts.castGroundPool) : true,
    };

    this.registerEntry(data);
    return cloneLightData(data);
  }

  getLights(): SceneLightData[] {
    const result: SceneLightData[] = [];
    for (const entry of this.entries.values()) {
      result.push(cloneLightData(entry.data));
    }
    return result;
  }

  getLight(id: string): SceneLightData | undefined {
    const entry = this.entries.get(id);
    return entry ? cloneLightData(entry.data) : undefined;
  }

  getOverlayObjects(): THREE.Object3D[] {
    const overlays: THREE.Object3D[] = [];
    for (const entry of this.entries.values()) {
      overlays.push(entry.markerGroup);
    }
    return overlays;
  }

  updateLight(id: string, patch: Partial<Omit<SceneLightData, 'id'>>): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }

    const nextKind = patch.kind !== undefined ? sanitizeKind(patch.kind) : entry.data.kind;
    const prevKind = entry.data.kind;

    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (trimmed.length > 0) {
        entry.data.name = trimmed;
      }
    }
    if (patch.visible !== undefined) {
      entry.data.visible = Boolean(patch.visible);
    }
    if (patch.position !== undefined) {
      entry.data.position = sanitizeVec3(patch.position, entry.data.position);
    }
    if (patch.color !== undefined) {
      entry.data.color = sanitizeColor(patch.color, entry.data.color);
    }
    if (patch.intensity !== undefined) {
      entry.data.intensity = sanitizeNonNegative(patch.intensity, entry.data.intensity);
    }
    if (patch.distance !== undefined) {
      entry.data.distance = sanitizeNonNegative(patch.distance, entry.data.distance);
    }
    if (patch.castGroundPool !== undefined) {
      entry.data.castGroundPool = Boolean(patch.castGroundPool);
    }

    entry.data.kind = nextKind;
    if (nextKind === 'spot') {
      const fallbackTarget = entry.data.target ?? defaultSpotTarget(entry.data.position);
      entry.data.target = sanitizeVec3(patch.target, fallbackTarget);
    } else {
      delete entry.data.target;
    }

    if (nextKind !== prevKind) {
      this.replaceEntryLightKind(entry);
    }

    this.syncEntryVisuals(entry);
    return true;
  }

  transformLight(id: string, position: Vec3, target?: Vec3): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }

    const prevPos = entry.data.position;
    const nextPos = sanitizeVec3(position, prevPos);
    entry.data.position = nextPos;

    if (entry.data.kind === 'spot') {
      if (target !== undefined) {
        entry.data.target = sanitizeVec3(target, entry.data.target ?? defaultSpotTarget(nextPos));
      } else {
        const currentTarget = entry.data.target ?? defaultSpotTarget(prevPos);
        entry.data.target = [
          currentTarget[0] + (nextPos[0] - prevPos[0]),
          currentTarget[1] + (nextPos[1] - prevPos[1]),
          currentTarget[2] + (nextPos[2] - prevPos[2]),
        ];
      }
    }

    this.syncEntryVisuals(entry);
    return true;
  }

  setSelectedLightId(id: string | null): void {
    this.selectedLightId = id !== null && this.entries.has(id) ? id : null;
    for (const entry of this.entries.values()) {
      this.syncMarkerSelection(entry);
    }
  }

  deleteLight(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) {
      return false;
    }
    this.disposeEntry(entry);
    this.entries.delete(id);
    if (this.selectedLightId === id) {
      this.selectedLightId = null;
    }
    return true;
  }

  pickLightAtRay(ray: THREE.Ray): string | null {
    if (!normalizeWorldRay(ray)) {
      return null;
    }

    this.root.updateMatrixWorld(true);
    let closestId: string | null = null;
    let closestDistance = Infinity;

    for (const entry of this.entries.values()) {
      if (!entry.data.visible || !entry.markerGroup.visible) {
        continue;
      }
      _markerWorldPos.setFromMatrixPosition(entry.markerGroup.matrixWorld);
      _pickSphere.set(_markerWorldPos, PICK_RADIUS);
      const hit = _worldRay.intersectSphere(_pickSphere, _hitPoint);
      if (!hit) {
        continue;
      }
      const distance = _worldRay.origin.distanceTo(hit);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestId = entry.data.id;
      }
    }

    return closestId;
  }

  serialize(): SceneLightData[] {
    return this.getLights();
  }

  hydrate(lights: SceneLightData[]): void {
    this.clearEntries();
    this.selectedLightId = null;

    let maxSeq = 0;
    for (const raw of lights) {
      const match = typeof raw.id === 'string' ? LIGHT_ID_PATTERN.exec(raw.id) : null;
      if (match) {
        const parsed = Number.parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
    this.nextLightSeq = maxSeq + 1;

    for (const raw of lights) {
      const rawId = typeof raw.id === 'string' ? raw.id.trim() : '';
      const id =
        rawId.length > 0 && !this.entries.has(rawId)
          ? rawId
          : `light-${this.allocateLightSeq()}`;
      const kind = sanitizeKind(raw.kind);
      const pos = sanitizeVec3(raw.position, DEFAULT_LIGHT_POSITION);
      const rawName = typeof raw.name === 'string' ? raw.name.trim() : '';

      const sanitized: SceneLightData = {
        id,
        name:
          rawName.length > 0
            ? rawName
            : kind === 'spot'
              ? `Spot Light`
              : `Point Light`,
        kind,
        visible: Boolean(raw.visible),
        position: pos,
        ...(kind === 'spot'
          ? { target: sanitizeVec3(raw.target, defaultSpotTarget(pos)) }
          : {}),
        color: sanitizeColor(raw.color, DEFAULT_LIGHT_COLOR),
        intensity: sanitizeNonNegative(raw.intensity, DEFAULT_LIGHT_INTENSITY),
        distance: sanitizeNonNegative(raw.distance, DEFAULT_LIGHT_DISTANCE),
        castGroundPool: Boolean(raw.castGroundPool),
      };

      this.registerEntry(sanitized);
    }
  }

  dispose(): void {
    this.clearEntries();
    this.selectedLightId = null;
  }

  private allocateLightSeq(): number {
    let candidate = this.nextLightSeq;
    while (this.entries.has(`light-${candidate}`)) {
      candidate++;
    }
    this.nextLightSeq = candidate + 1;
    return candidate;
  }

  private registerEntry(data: SceneLightData): void {
    const { light, spotTarget } = createThreeLight(data);
    this.root.add(light);
    if (spotTarget) {
      this.root.add(spotTarget);
    }

    const poolGeometry = new THREE.CircleGeometry(1, POOL_SEGMENTS);
    const poolMaterial = createPoolMaterial(data.color);
    const poolMesh = new THREE.Mesh(poolGeometry, poolMaterial);
    poolMesh.name = `${data.id}-ground-pool`;
    poolMesh.userData.lightId = data.id;
    poolMesh.userData.isGroundPool = true;
    poolMesh.rotation.x = -Math.PI / 2;
    poolMesh.renderOrder = 1;
    this.root.add(poolMesh);

    const markerGroup = new THREE.Group();
    markerGroup.name = `${data.id}-marker`;
    markerGroup.userData.isLightOverlay = true;
    markerGroup.userData.lightId = data.id;

    const bulbGeometry = new THREE.SphereGeometry(BULB_RADIUS, 16, 12);
    const bulbMaterial = new THREE.MeshBasicMaterial({ color: data.color });
    const bulbMesh = new THREE.Mesh(bulbGeometry, bulbMaterial);
    bulbMesh.name = `${data.id}-bulb`;
    bulbMesh.userData.isLightOverlay = true;
    bulbMesh.userData.lightId = data.id;

    const ringGeometry = new THREE.TorusGeometry(RING_RADIUS, RING_TUBE, 6, 24);
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: data.color,
      wireframe: true,
      transparent: true,
      opacity: UNSELECTED_RING_OPACITY,
    });
    const ringMesh = new THREE.Mesh(ringGeometry, ringMaterial);
    ringMesh.name = `${data.id}-ring`;
    ringMesh.userData.isLightOverlay = true;
    ringMesh.userData.lightId = data.id;

    markerGroup.add(bulbMesh, ringMesh);

    let aimLine: THREE.Line | null = null;
    let aimGeometry: THREE.BufferGeometry | null = null;
    let aimMaterial: THREE.LineBasicMaterial | null = null;
    if (data.kind === 'spot') {
      const aim = createAimLine(data.id, data.color);
      aimLine = aim.aimLine;
      aimGeometry = aim.aimGeometry;
      aimMaterial = aim.aimMaterial;
      markerGroup.add(aimLine);
    }

    this.root.add(markerGroup);

    const entry: LightEntry = {
      data,
      light,
      spotTarget,
      poolMesh,
      poolGeometry,
      poolMaterial,
      markerGroup,
      bulbMesh,
      bulbGeometry,
      bulbMaterial,
      ringMesh,
      ringGeometry,
      ringMaterial,
      aimLine,
      aimGeometry,
      aimMaterial,
    };

    this.entries.set(data.id, entry);
    this.syncEntryVisuals(entry);
  }

  private replaceEntryLightKind(entry: LightEntry): void {
    this.root.remove(entry.light);
    entry.light.dispose();
    if (entry.spotTarget) {
      this.root.remove(entry.spotTarget);
    }

    const { light, spotTarget } = createThreeLight(entry.data);
    entry.light = light;
    entry.spotTarget = spotTarget;
    this.root.add(light);
    if (spotTarget) {
      this.root.add(spotTarget);
    }

    if (entry.data.kind === 'spot' && !entry.aimLine) {
      const aim = createAimLine(entry.data.id, entry.data.color);
      entry.aimLine = aim.aimLine;
      entry.aimGeometry = aim.aimGeometry;
      entry.aimMaterial = aim.aimMaterial;
      entry.markerGroup.add(aim.aimLine);
    } else if (entry.data.kind === 'point' && entry.aimLine) {
      entry.markerGroup.remove(entry.aimLine);
      entry.aimGeometry?.dispose();
      entry.aimMaterial?.dispose();
      entry.aimLine = null;
      entry.aimGeometry = null;
      entry.aimMaterial = null;
    }
  }

  private syncEntryVisuals(entry: LightEntry): void {
    const { data } = entry;

    entry.light.visible = data.visible;
    entry.light.color.set(data.color);
    entry.light.intensity = data.intensity;
    entry.light.distance = data.distance;
    entry.light.position.set(data.position[0], data.position[1], data.position[2]);

    if (entry.spotTarget && data.target) {
      entry.spotTarget.position.set(data.target[0], data.target[1], data.target[2]);
    }

    entry.markerGroup.visible = data.visible;
    entry.markerGroup.position.set(data.position[0], data.position[1], data.position[2]);
    entry.bulbMaterial.color.set(data.color);
    if (entry.aimMaterial) {
      entry.aimMaterial.color.set(data.color);
    }

    this.syncMarkerSelection(entry);
    this.syncGroundPool(entry);
    entry.markerGroup.updateMatrixWorld(true);
  }

  private syncMarkerSelection(entry: LightEntry): void {
    const isSelected = entry.data.id === this.selectedLightId;
    const scale = isSelected ? SELECTED_MARKER_SCALE : 1;
    entry.markerGroup.scale.setScalar(scale);
    entry.ringMaterial.color.set(isSelected ? SELECTED_RING_COLOR : entry.data.color);
    entry.ringMaterial.opacity = isSelected ? 1 : UNSELECTED_RING_OPACITY;

    if (entry.aimGeometry && entry.data.target) {
      const posAttr = entry.aimGeometry.getAttribute('position') as THREE.BufferAttribute;
      const dx = (entry.data.target[0] - entry.data.position[0]) / scale;
      const dy = (entry.data.target[1] - entry.data.position[1]) / scale;
      const dz = (entry.data.target[2] - entry.data.position[2]) / scale;
      posAttr.setXYZ(0, 0, 0, 0);
      posAttr.setXYZ(1, dx, dy, dz);
      posAttr.needsUpdate = true;
      entry.aimGeometry.computeBoundingSphere();
    }
  }

  private syncGroundPool(entry: LightEntry): void {
    const { data, poolMesh, poolMaterial } = entry;
    poolMesh.visible = data.visible && data.castGroundPool;
    (poolMaterial.uniforms.uColor.value as THREE.Color).set(data.color);

    const effectiveDist = data.distance > 0 ? data.distance : DEFAULT_LIGHT_DISTANCE;
    const clampedIntensity = Math.min(Math.max(0, data.intensity), 10);
    const baseOpacity =
      data.intensity <= 0 ? 0 : Math.min(MAX_POOL_OPACITY, 0.14 + clampedIntensity * 0.045);

    if (data.kind === 'spot' && data.target) {
      const [px, py, pz] = data.position;
      const [tx, ty, tz] = data.target;
      _spotDir.set(tx - px, ty - py, tz - pz);
      const hasDirection = _spotDir.lengthSq() > MIN_EPS;
      if (hasDirection) {
        _spotDir.normalize();
      }
      const hitsGround =
        hasDirection &&
        ((py > GROUND_POOL_Y && _spotDir.y < -MIN_DIR_Y) ||
          (py < GROUND_POOL_Y && _spotDir.y > MIN_DIR_Y));

      if (hitsGround) {
        const rawT = (GROUND_POOL_Y - py) / _spotDir.y;
        const maxT = Math.max(effectiveDist, MAX_SPOT_PROJECTION_DIST);
        const t = Math.min(Math.max(0, rawT), maxT);
        poolMesh.position.set(px + _spotDir.x * t, GROUND_POOL_Y, pz + _spotDir.z * t);

        const intensityScale = 0.85 + clampedIntensity * 0.03;
        const radius = Math.max(
          MIN_POOL_RADIUS,
          Math.min(effectiveDist, Math.tan(SPOT_ANGLE) * Math.max(0.5, t) * intensityScale),
        );
        poolMesh.scale.set(radius, radius, 1);

        const distFactor =
          data.distance > 0
            ? Math.max(0.15, 1 - Math.min(t, data.distance * 1.2) / (data.distance * 1.4))
            : 1;
        poolMaterial.uniforms.uOpacity.value = baseOpacity * distFactor;
      } else {
        poolMesh.position.set(tx, GROUND_POOL_Y, tz);
        const fallbackRadius = Math.max(MIN_POOL_RADIUS, effectiveDist * 0.35);
        poolMesh.scale.set(fallbackRadius, fallbackRadius, 1);
        poolMaterial.uniforms.uOpacity.value = baseOpacity * 0.25;
      }
      return;
    }

    const [px, py, pz] = data.position;
    poolMesh.position.set(px, GROUND_POOL_Y, pz);

    const baseRadius = Math.max(0.6, effectiveDist * 0.48);
    const intensityScale = Math.min(1.8, 0.75 + Math.sqrt(Math.max(0, data.intensity)) * 0.25);
    const radius = Math.max(MIN_POOL_RADIUS, baseRadius * intensityScale);
    poolMesh.scale.set(radius, radius, 1);

    const height = Math.abs(py - GROUND_POOL_Y);
    const heightFactor =
      data.distance > 0
        ? Math.max(0.15, 1 - Math.min(height, data.distance * 1.2) / (data.distance * 1.4))
        : 1;
    poolMaterial.uniforms.uOpacity.value = baseOpacity * heightFactor;
  }

  private clearEntries(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
  }

  private disposeEntry(entry: LightEntry): void {
    this.root.remove(entry.light);
    entry.light.dispose();
    if (entry.spotTarget) {
      this.root.remove(entry.spotTarget);
    }

    this.root.remove(entry.poolMesh);
    entry.poolGeometry.dispose();
    entry.poolMaterial.dispose();

    this.root.remove(entry.markerGroup);
    entry.bulbGeometry.dispose();
    entry.bulbMaterial.dispose();
    entry.ringGeometry.dispose();
    entry.ringMaterial.dispose();
    entry.aimGeometry?.dispose();
    entry.aimMaterial?.dispose();
  }
}
