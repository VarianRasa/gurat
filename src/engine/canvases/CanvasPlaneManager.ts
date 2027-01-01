import * as THREE from 'three';
import type {
  CanvasLayerData,
  CanvasLayerGroupData,
  CanvasPlaneData,
  HingeConfig,
  Vec3,
} from '../core/types';
import type { StageManager } from '../stage/StageManager';

export interface CanvasHit {
  localPos: Vec3;
  worldPos: Vec3;
  worldNormal: Vec3;
  canvasId: string;
  layerId: string;
  clamped: boolean;
}

export type HingeEdgePreset = 'none' | 'bottom' | 'top' | 'left' | 'right';

export interface LayerCompositingResolution {
  layerIndex: number;
  blendMode: 'normal' | 'multiply' | 'screen';
  alphaLock: boolean;
  clipToBelow: boolean;
  maskEnabled: boolean;
  /** Stencil ref written by this layer's base artwork (when clipped by layer above or alpha-locked). */
  writesBaseStencilRef: number | null;
  /** Stencil ref tested when this layer is clipped to the nearest non-clipped layer below. */
  clipTargetStencilRef: number | null;
}

export interface EffectiveRenderState {
  visible: boolean;
  editable: boolean;
  opacityMultiplier: number;
  refTinted: boolean;
}

interface CanvasEntry {
  data: CanvasPlaneData;
  outerGroup: THREE.Group;
  hingePivotGroup: THREE.Group;
  contentGroup: THREE.Group;
  overlayGroup: THREE.Group;
  frameMesh: THREE.LineSegments;
  frameGeometry: THREE.BufferGeometry;
  frameMaterial: THREE.LineBasicMaterial;
  gridMesh: THREE.LineSegments;
  gridGeometry: THREE.BufferGeometry;
  gridMaterial: THREE.LineBasicMaterial;
  bodyMesh: THREE.Mesh;
  bodyGeometry: THREE.PlaneGeometry;
  bodyMaterial: THREE.MeshBasicMaterial;
  hingeLine: THREE.Line;
  hingeLineGeometry: THREE.BufferGeometry;
  hingeLineMaterial: THREE.LineDashedMaterial;
}

const DEFAULT_CANVAS_SIZE: readonly [number, number] = [4, 3];
const PORTAL_FRAME_SIZE: readonly [number, number] = [3.2, 3.2];
const DEFAULT_PORTAL_DISTANCE = 1.5;
const MIN_CANVAS_DIM = 0.1;

const LAYER_Z_STEP = 0.002;
const FILL_Z_OFFSET = 0.0006;
const OVERLAY_BODY_Z_OFFSET = -0.0014;
const OVERLAY_GRID_Z_OFFSET = -0.0012;
const OVERLAY_FRAME_Z_OFFSET = -0.001;
const OVERLAY_HINGE_Z_OFFSET = -0.0009;
const REF_OPACITY_OVERRIDE = 0.25;
const CONTEXT_FADE_MULTIPLIER = 0.22;

const ACTIVE_COLOR = '#3b82f6';
const INACTIVE_COLOR = '#64748b';
const HINGE_COLOR = '#f59e0b';
const ACTIVE_FRAME_OPACITY = 0.9;
const INACTIVE_FRAME_OPACITY = 0.45;
const ACTIVE_GRID_OPACITY = 0.18;
const INACTIVE_GRID_OPACITY = 0.08;
const ACTIVE_BODY_OPACITY = 0.04;
const INACTIVE_BODY_OPACITY = 0.015;
const ACTIVE_HINGE_OPACITY = 0.9;
const INACTIVE_HINGE_OPACITY = 0.45;

const MIN_DET = 1e-12;
const MIN_VEC_LEN_SQ = 1e-10;
const CANVAS_ID_PATTERN = /^canvas-(\d+)$/;
const LAYER_ID_PATTERN = /^layer-(\d+)$/;
const LAYER_GROUP_ID_PATTERN = /^lgroup-(\d+)$/;

// Scratch objects reused across raycast and coordinate-conversion calls.
const _camQuat = new THREE.Quaternion();
const _camForward = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _normal = new THREE.Vector3();
const _invMatrix = new THREE.Matrix4();
const _normalMatrix = new THREE.Matrix3();
const _worldRay = new THREE.Ray();
const _localRay = new THREE.Ray();
const _localPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
const _localHit = new THREE.Vector3();
const _worldHit = new THREE.Vector3();
const _worldNormal = new THREE.Vector3();
const _vec = new THREE.Vector3();
const _hingeAxis = new THREE.Vector3();

function isFiniteVec3Tuple(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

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

function sanitizeDimension(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Math.max(MIN_CANVAS_DIM, value);
}

function clampOpacity(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(0, Math.min(1, value));
}

function clampHingeAngle(angleRad: number): number {
  if (!Number.isFinite(angleRad)) return 0;
  return Math.max(-Math.PI, Math.min(Math.PI, angleRad));
}

function normalizeHingeAxis(raw: Vec3, out: THREE.Vector3): THREE.Vector3 {
  out.set(
    Number.isFinite(raw[0]) ? raw[0] : 1,
    Number.isFinite(raw[1]) ? raw[1] : 0,
    Number.isFinite(raw[2]) ? raw[2] : 0,
  );
  if (out.lengthSq() < MIN_VEC_LEN_SQ) {
    return out.set(1, 0, 0);
  }
  return out.normalize();
}

function cloneHingeConfig(hinge: HingeConfig): HingeConfig {
  return {
    enabled: Boolean(hinge.enabled),
    pivot: sanitizeVec3Tuple(hinge.pivot, [0, 0, 0]),
    axis: sanitizeVec3Tuple(hinge.axis, [1, 0, 0]),
    angle: clampHingeAngle(hinge.angle),
  };
}

function createHingeConfigForEdge(
  edge: HingeEdgePreset,
  width: number,
  height: number,
  existingAngle: number,
): HingeConfig {
  switch (edge) {
    case 'bottom':
      return { enabled: true, pivot: [0, -height / 2, 0], axis: [1, 0, 0], angle: existingAngle };
    case 'top':
      return { enabled: true, pivot: [0, height / 2, 0], axis: [1, 0, 0], angle: existingAngle };
    case 'left':
      return { enabled: true, pivot: [-width / 2, 0, 0], axis: [0, 1, 0], angle: existingAngle };
    case 'right':
      return { enabled: true, pivot: [width / 2, 0, 0], axis: [0, 1, 0], angle: existingAngle };
    case 'none':
      return { enabled: false, pivot: [0, 0, 0], axis: [1, 0, 0], angle: 0 };
  }
}

function cloneLayerGroupData(group: CanvasLayerGroupData): CanvasLayerGroupData {
  return {
    id: group.id,
    name: group.name,
    visible: Boolean(group.visible),
    collapsed: Boolean(group.collapsed),
    opacity: clampOpacity(group.opacity, 1),
  };
}

function cloneLayerData(layer: CanvasLayerData): CanvasLayerData {
  return { ...layer };
}

function cloneCanvasData(data: CanvasPlaneData): CanvasPlaneData {
  return {
    ...data,
    position: [...data.position] as Vec3,
    rotation: [...data.rotation] as Vec3,
    scale: [...data.scale] as Vec3,
    ...(data.hinge ? { hinge: cloneHingeConfig(data.hinge) } : {}),
    layers: data.layers.map(cloneLayerData),
    ...(Array.isArray(data.layerGroups)
      ? { layerGroups: data.layerGroups.map(cloneLayerGroupData) }
      : {}),
  };
}

function buildFrameGeometry(width: number, height: number): THREE.BufferGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const positions = new Float32Array([
    -hw, -hh, 0, hw, -hh, 0,
    hw, -hh, 0, hw, hh, 0,
    hw, hh, 0, -hw, hh, 0,
    -hw, hh, 0, -hw, -hh, 0,
  ]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geometry;
}

function buildGridGeometry(width: number, height: number): THREE.BufferGeometry {
  const hw = width / 2;
  const hh = height / 2;
  const cols = Math.max(2, Math.min(12, Math.round(width)));
  const rows = Math.max(2, Math.min(12, Math.round(height)));
  const vertices: number[] = [];

  for (let i = 1; i < cols; i++) {
    const x = -hw + (width * i) / cols;
    vertices.push(x, -hh, 0, x, hh, 0);
  }
  for (let j = 1; j < rows; j++) {
    const y = -hh + (height * j) / rows;
    vertices.push(-hw, y, 0, hw, y, 0);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  return geometry;
}

function normalizeWorldRay(ray: THREE.Ray): boolean {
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

function getCameraOrientationEuler(camera: THREE.Camera): Vec3 {
  camera.updateMatrixWorld();
  camera.getWorldQuaternion(_camQuat);
  _euler.setFromQuaternion(_camQuat, 'XYZ');
  return [
    Number.isFinite(_euler.x) ? _euler.x : 0,
    Number.isFinite(_euler.y) ? _euler.y : 0,
    Number.isFinite(_euler.z) ? _euler.z : 0,
  ];
}

function getCameraForward(camera: THREE.Camera, out: THREE.Vector3): THREE.Vector3 {
  camera.updateMatrixWorld();
  camera.getWorldDirection(out);
  if (!isFiniteVec3(out) || out.lengthSq() < MIN_VEC_LEN_SQ) {
    return out.set(0, 0, -1);
  }
  return out.normalize();
}

export class CanvasPlaneManager {
  readonly root: THREE.Group;

  private entries = new Map<string, CanvasEntry>();
  private activeCanvasId: string | null = null;
  private nextCanvasSeq = 1;
  private nextLayerSeq = 1;
  private nextLayerGroupSeq = 1;

  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'gurat-canvases';
  }

  createViewAlignedCanvas(
    camera: THREE.Camera,
    target: THREE.Vector3,
    name?: string,
    size: [number, number] = [DEFAULT_CANVAS_SIZE[0], DEFAULT_CANVAS_SIZE[1]],
  ): CanvasPlaneData {
    const seq = this.allocateCanvasSeq();
    const id = `canvas-${seq}`;
    const trimmed = name?.trim();
    const layer = this.makeDefaultLayer();
    const width = sanitizeDimension(size[0], DEFAULT_CANVAS_SIZE[0]);
    const height = sanitizeDimension(size[1], DEFAULT_CANVAS_SIZE[1]);
    const data: CanvasPlaneData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Canvas ${seq}`,
      visible: true,
      locked: false,
      position: sanitizeVec3Tuple([target.x, target.y, target.z], [0, 0, 0]),
      rotation: getCameraOrientationEuler(camera),
      scale: [1, 1, 1],
      width,
      height,
      clipToBounds: false,
      layers: [layer],
      activeLayerId: layer.id,
    };
    this.registerEntry(data);
    this.setActiveCanvas(data.id);
    return cloneCanvasData(data);
  }

  createParallelCanvas(
    sourceId: string,
    depthOffset: number,
    name?: string,
  ): CanvasPlaneData | null {
    const source = this.entries.get(sourceId);
    if (!source) {
      return null;
    }
    const seq = this.allocateCanvasSeq();
    const id = `canvas-${seq}`;
    const trimmed = name?.trim();
    const offset = Number.isFinite(depthOffset) ? depthOffset : 0;

    _euler.set(...source.data.rotation, 'XYZ');
    _camQuat.setFromEuler(_euler);
    _normal.set(0, 0, 1).applyQuaternion(_camQuat).normalize();

    const layer = this.makeDefaultLayer();
    const data: CanvasPlaneData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Canvas ${seq}`,
      visible: true,
      locked: false,
      position: [
        source.data.position[0] + _normal.x * offset,
        source.data.position[1] + _normal.y * offset,
        source.data.position[2] + _normal.z * offset,
      ],
      rotation: [...source.data.rotation] as Vec3,
      scale: [...source.data.scale] as Vec3,
      width: source.data.width,
      height: source.data.height,
      clipToBounds: source.data.clipToBounds,
      layers: [layer],
      activeLayerId: layer.id,
    };
    this.registerEntry(data);
    this.setActiveCanvas(data.id);
    return cloneCanvasData(data);
  }

  createPerpendicularCanvas(
    camera: THREE.Camera,
    target: THREE.Vector3,
    axis: 'x' | 'z' = 'x',
    name?: string,
  ): CanvasPlaneData {
    camera.updateMatrixWorld();
    camera.getWorldPosition(_camPos);
    const seq = this.allocateCanvasSeq();
    const id = `canvas-${seq}`;
    const trimmed = name?.trim();
    const pos = sanitizeVec3Tuple([target.x, target.y, target.z], [0, 0, 0]);
    const rotY =
      axis === 'x'
        ? _camPos.x < pos[0]
          ? -Math.PI / 2
          : Math.PI / 2
        : _camPos.z < pos[2]
          ? Math.PI
          : 0;

    const layer = this.makeDefaultLayer();
    const data: CanvasPlaneData = {
      id,
      name: trimmed && trimmed.length > 0 ? trimmed : `Wall ${axis.toUpperCase()} ${seq}`,
      visible: true,
      locked: false,
      position: pos,
      rotation: [0, rotY, 0],
      scale: [1, 1, 1],
      width: DEFAULT_CANVAS_SIZE[0],
      height: DEFAULT_CANVAS_SIZE[1],
      clipToBounds: false,
      layers: [layer],
      activeLayerId: layer.id,
    };
    this.registerEntry(data);
    this.setActiveCanvas(data.id);
    return cloneCanvasData(data);
  }

  createPortalFrameCanvas(
    camera: THREE.Camera,
    target: THREE.Vector3,
    distanceInFront = DEFAULT_PORTAL_DISTANCE,
  ): CanvasPlaneData {
    const seq = this.allocateCanvasSeq();
    const id = `canvas-${seq}`;
    const dist = Number.isFinite(distanceInFront) ? distanceInFront : DEFAULT_PORTAL_DISTANCE;
    getCameraForward(camera, _camForward);
    const baseTarget = sanitizeVec3Tuple([target.x, target.y, target.z], [0, 0, 0]);
    const position: Vec3 = [
      baseTarget[0] - _camForward.x * dist,
      baseTarget[1] - _camForward.y * dist,
      baseTarget[2] - _camForward.z * dist,
    ];
    const layer = this.makeDefaultLayer();
    const data: CanvasPlaneData = {
      id,
      name: 'Portal Frame',
      visible: true,
      locked: false,
      position,
      rotation: getCameraOrientationEuler(camera),
      scale: [1, 1, 1],
      width: PORTAL_FRAME_SIZE[0],
      height: PORTAL_FRAME_SIZE[1],
      clipToBounds: false,
      isPortalFrame: true,
      layers: [layer],
      activeLayerId: layer.id,
    };
    this.registerEntry(data);
    this.setActiveCanvas(data.id);
    return cloneCanvasData(data);
  }

  getCanvases(): CanvasPlaneData[] {
    return Array.from(this.entries.values(), (entry) => cloneCanvasData(entry.data));
  }

  getCanvas(id: string): CanvasPlaneData | undefined {
    const entry = this.entries.get(id);
    return entry ? cloneCanvasData(entry.data) : undefined;
  }

  getCanvasGroup(id: string): THREE.Group | undefined {
    return this.entries.get(id)?.contentGroup;
  }

  getOverlayObjects(): THREE.Object3D[] {
    return Array.from(this.entries.values(), (entry) => entry.overlayGroup);
  }

  getActiveCanvasId(): string | null {
    return this.activeCanvasId;
  }

  setActiveCanvas(id: string | null): void {
    if (id !== null && !this.entries.has(id)) {
      return;
    }
    this.activeCanvasId = id;
    this.refreshActiveVisuals();
  }

  setCanvasVisible(id: string, visible: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.visible = visible;
    entry.outerGroup.visible = visible;
    entry.contentGroup.visible = visible;
  }

  setCanvasLocked(id: string, locked: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.locked = locked;
  }

  setCanvasClipToBounds(id: string, clip: boolean): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.clipToBounds = clip;
  }

  setCanvasHingePreset(id: string, edge: HingeEdgePreset): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    const preserveAngle = entry.data.hinge?.enabled ? clampHingeAngle(entry.data.hinge.angle) : 0;
    entry.data.hinge = createHingeConfigForEdge(
      edge,
      entry.data.width,
      entry.data.height,
      preserveAngle,
    );
    this.applyHingeToEntry(entry, true);
    return true;
  }

  setCanvasHingeAngle(id: string, angleRad: number): boolean {
    const entry = this.entries.get(id);
    if (!entry || !entry.data.hinge?.enabled || !Number.isFinite(angleRad)) {
      return false;
    }
    entry.data.hinge.angle = clampHingeAngle(angleRad);
    this.applyHingeToEntry(entry, false);
    return true;
  }

  getHingeAnglesSnapshot(): Record<string, number> {
    const snapshot: Record<string, number> = {};
    for (const entry of this.entries.values()) {
      if (entry.data.hinge?.enabled) {
        snapshot[entry.data.id] = clampHingeAngle(entry.data.hinge.angle);
      }
    }
    return snapshot;
  }

  applyTransientHingeAngles(angles: Record<string, number> | null): void {
    for (const entry of this.entries.values()) {
      const hinge = entry.data.hinge;
      if (!hinge?.enabled) continue;
      let targetAngle = hinge.angle;
      if (
        angles !== null &&
        Object.prototype.hasOwnProperty.call(angles, entry.data.id) &&
        Number.isFinite(angles[entry.data.id])
      ) {
        targetAngle = angles[entry.data.id];
      }
      this.applyHingeToEntry(entry, false, targetAngle);
    }
  }

  renameCanvas(id: string, name: string): void {
    const entry = this.entries.get(id);
    const trimmed = name.trim();
    if (!entry || trimmed.length === 0) return;
    entry.data.name = trimmed;
  }

  transformCanvas(id: string, position: Vec3, rotation: Vec3, scale: Vec3): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    entry.data.position = sanitizeVec3Tuple(position, entry.data.position);
    entry.data.rotation = sanitizeVec3Tuple(rotation, entry.data.rotation);
    entry.data.scale = sanitizeVec3Tuple(scale, entry.data.scale);
    entry.outerGroup.position.set(...entry.data.position);
    entry.outerGroup.rotation.set(...entry.data.rotation);
    entry.outerGroup.scale.set(...entry.data.scale);
    entry.outerGroup.updateMatrixWorld(true);
  }

  /**
   * Moves a canvas plane along its own facing normal (+Z in plane-local space) by `delta` units.
   * All strokes and fills attached to the canvas move cleanly in 3D space together.
   */
  shiftCanvasDepth(id: string, delta: number): boolean {
    const entry = this.entries.get(id);
    if (!entry || !Number.isFinite(delta) || Math.abs(delta) < 1e-6) return false;
    _euler.set(...entry.data.rotation, 'XYZ');
    _camQuat.setFromEuler(_euler);
    _normal.set(0, 0, 1).applyQuaternion(_camQuat).normalize();
    const nextPos: Vec3 = [
      entry.data.position[0] + _normal.x * delta,
      entry.data.position[1] + _normal.y * delta,
      entry.data.position[2] + _normal.z * delta,
    ];
    this.transformCanvas(id, nextPos, entry.data.rotation, entry.data.scale);
    return true;
  }

  /**
   * Computes signed depth of a canvas plane along its own facing normal from the world origin.
   */
  getCanvasDepthAlongNormal(id: string): number {
    const entry = this.entries.get(id);
    if (!entry) return 0;
    _euler.set(...entry.data.rotation, 'XYZ');
    _camQuat.setFromEuler(_euler);
    _normal.set(0, 0, 1).applyQuaternion(_camQuat).normalize();
    return (
      entry.data.position[0] * _normal.x +
      entry.data.position[1] * _normal.y +
      entry.data.position[2] * _normal.z
    );
  }

  deleteCanvas(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry) return false;
    this.disposeEntry(entry);
    this.entries.delete(id);
    if (this.activeCanvasId === id) {
      this.activeCanvasId = null;
      this.refreshActiveVisuals();
    }
    return true;
  }

  addLayer(canvasId: string, name?: string): CanvasLayerData | null {
    const entry = this.entries.get(canvasId);
    if (!entry) return null;
    const trimmed = name?.trim();
    const layer: CanvasLayerData = {
      id: this.allocateLayerId(),
      name: trimmed && trimmed.length > 0 ? trimmed : `Layer ${entry.data.layers.length + 1}`,
      visible: true,
      locked: false,
      opacity: 1,
      isReference: false,
    };
    entry.data.layers.push(layer);
    entry.data.activeLayerId = layer.id;
    return cloneLayerData(layer);
  }

  setActiveLayer(canvasId: string, layerId: string): void {
    const entry = this.entries.get(canvasId);
    if (!entry) return;
    if (entry.data.layers.some((layer) => layer.id === layerId)) {
      entry.data.activeLayerId = layerId;
    }
  }

  renameLayer(canvasId: string, layerId: string, name: string): void {
    const layer = this.findLayer(canvasId, layerId);
    const trimmed = name.trim();
    if (layer && trimmed.length > 0) {
      layer.name = trimmed;
    }
  }

  setLayerVisible(canvasId: string, layerId: string, visible: boolean): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      layer.visible = visible;
    }
  }

  setPlanePaint(canvasId:string,layerId:string,paint:CanvasLayerData['planePaint']):void {
    const layer=this.findLayer(canvasId,layerId);
    if(layer)layer.planePaint=paint;
  }

  setLayerLocked(canvasId: string, layerId: string, locked: boolean): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      layer.locked = locked;
    }
  }

  setLayerOpacity(canvasId: string, layerId: string, opacity: number): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer && Number.isFinite(opacity)) {
      layer.opacity = clampOpacity(opacity, layer.opacity);
    }
  }

  toggleLayerReference(canvasId: string, layerId: string): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      // Non-destructive override: preserve underlying opacity and locked state.
      layer.isReference = !layer.isReference;
    }
  }

  setLayerBlendMode(
    canvasId: string,
    layerId: string,
    blendMode: 'normal' | 'multiply' | 'screen',
  ): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      layer.blendMode = blendMode;
    }
  }

  setLayerAlphaLock(canvasId: string, layerId: string, enabled: boolean): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      layer.alphaLock = Boolean(enabled);
    }
  }

  setLayerClipToBelow(canvasId: string, layerId: string, enabled: boolean): void {
    const entry = this.entries.get(canvasId);
    if (!entry) return;
    const idx = entry.data.layers.findIndex((l) => l.id === layerId);
    if (idx <= 0) {
      // Bottom layer cannot clip to anything below
      if (idx === 0) entry.data.layers[0].clipToBelow = false;
      return;
    }
    entry.data.layers[idx].clipToBelow = Boolean(enabled);
  }

  setLayerMaskEnabled(canvasId: string, layerId: string, enabled: boolean): void {
    const layer = this.findLayer(canvasId, layerId);
    if (layer) {
      layer.maskEnabled = Boolean(enabled);
    }
  }

  createLayerGroup(canvasId: string, name?: string): CanvasLayerGroupData | null {
    const entry = this.entries.get(canvasId);
    if (!entry) return null;
    if (!entry.data.layerGroups) {
      entry.data.layerGroups = [];
    }
    const trimmed = name?.trim();
    const group: CanvasLayerGroupData = {
      id: this.allocateLayerGroupId(),
      name:
        trimmed && trimmed.length > 0
          ? trimmed
          : `Group ${entry.data.layerGroups.length + 1}`,
      visible: true,
      collapsed: false,
      opacity: 1,
    };
    entry.data.layerGroups.push(group);
    return cloneLayerGroupData(group);
  }

  renameLayerGroup(canvasId: string, groupId: string, name: string): boolean {
    const group = this.findLayerGroup(canvasId, groupId);
    const trimmed = name.trim();
    if (!group || trimmed.length === 0) return false;
    group.name = trimmed;
    return true;
  }

  setLayerGroupVisible(canvasId: string, groupId: string, visible: boolean): boolean {
    const group = this.findLayerGroup(canvasId, groupId);
    if (!group) return false;
    group.visible = Boolean(visible);
    return true;
  }

  setLayerGroupCollapsed(canvasId: string, groupId: string, collapsed: boolean): boolean {
    const group = this.findLayerGroup(canvasId, groupId);
    if (!group) return false;
    group.collapsed = Boolean(collapsed);
    return true;
  }

  setLayerGroupOpacity(canvasId: string, groupId: string, opacity: number): boolean {
    const group = this.findLayerGroup(canvasId, groupId);
    if (!group || !Number.isFinite(opacity)) return false;
    group.opacity = clampOpacity(opacity, group.opacity);
    return true;
  }

  assignLayerToGroup(canvasId: string, layerId: string, groupId: string | null): boolean {
    const entry = this.entries.get(canvasId);
    if (!entry) return false;
    const layer = entry.data.layers.find((l) => l.id === layerId);
    if (!layer) return false;
    if (groupId !== null) {
      const exists = Boolean(entry.data.layerGroups?.some((g) => g.id === groupId));
      if (!exists) return false;
    }
    layer.groupId = groupId;
    return true;
  }

  deleteLayerGroup(canvasId: string, groupId: string): boolean {
    const entry = this.entries.get(canvasId);
    if (!entry || !entry.data.layerGroups) return false;
    const idx = entry.data.layerGroups.findIndex((g) => g.id === groupId);
    if (idx < 0) return false;
    entry.data.layerGroups.splice(idx, 1);
    for (const layer of entry.data.layers) {
      if (layer.groupId === groupId) {
        layer.groupId = null;
      }
    }
    return true;
  }

  isLayerVisible(canvasId: string, layerId: string): boolean {
    const entry = this.entries.get(canvasId);
    if (!entry) return false;
    const layer = entry.data.layers.find((l) => l.id === layerId);
    if (!layer) return false;
    const layerGroup =
      layer.groupId && entry.data.layerGroups
        ? entry.data.layerGroups.find((g) => g.id === layer.groupId)
        : undefined;
    return entry.data.visible && (layerGroup ? layerGroup.visible : true) && layer.visible;
  }

  getLayerEffectiveOpacity(canvasId: string, layerId: string): number {
    const entry = this.entries.get(canvasId);
    if (!entry) return 0;
    const layer = entry.data.layers.find((l) => l.id === layerId);
    if (!layer) return 0;
    const layerGroup =
      layer.groupId && entry.data.layerGroups
        ? entry.data.layerGroups.find((g) => g.id === layer.groupId)
        : undefined;
    const groupOpacity = layerGroup ? clampOpacity(layerGroup.opacity, 1) : 1;
    return groupOpacity * clampOpacity(layer.opacity, 1);
  }

  /**
   * Resolves live WebGL blend mode and hardware stencil clipping/alpha-lock/mask metadata for a canvas layer.
   */
  resolveLayerCompositing(
    canvasId: string | null,
    layerId: string | null,
  ): LayerCompositingResolution | null {
    if (!canvasId || !layerId) return null;
    const entry = this.entries.get(canvasId);
    if (!entry) return null;
    const layers = entry.data.layers;
    const layerIndex = layers.findIndex((l) => l.id === layerId);
    if (layerIndex < 0) return null;

    const layer = layers[layerIndex];
    const blendMode =
      layer.blendMode === 'multiply' || layer.blendMode === 'screen'
        ? layer.blendMode
        : 'normal';
    const alphaLock = Boolean(layer.alphaLock);
    const maskEnabled = Boolean(layer.maskEnabled);
    const clipToBelow = Boolean(layer.clipToBelow && layerIndex > 0);

    // Deterministic stencil ID (1..126) scoped to this canvas+layer
    const canvasOrder = Array.from(this.entries.keys()).indexOf(canvasId);
    const makeRef = (idx: number) => (((Math.max(0, canvasOrder) * 16 + idx) % 120) + 1);

    // Does any layer immediately above clip down onto this non-clipped base layer?
    let hasClippedChildAbove = false;
    if (!clipToBelow) {
      for (let i = layerIndex + 1; i < layers.length; i++) {
        if (layers[i].clipToBelow) {
          if (this.isLayerVisible(canvasId, layers[i].id)) hasClippedChildAbove = true;
        } else {
          break;
        }
      }
    }

    let clipTargetStencilRef: number | null = null;
    if (clipToBelow) {
      for (let i = layerIndex - 1; i >= 0; i--) {
        if (!layers[i].clipToBelow) {
          clipTargetStencilRef = makeRef(i);
          break;
        }
      }
    }

    const writesBaseStencilRef =
      hasClippedChildAbove || alphaLock ? makeRef(layerIndex) : null;

    return {
      layerIndex,
      blendMode,
      alphaLock,
      clipToBelow,
      maskEnabled,
      writesBaseStencilRef,
      clipTargetStencilRef,
    };
  }

  reorderLayer(canvasId: string, layerId: string, targetIndex: number): void {
    if (!Number.isFinite(targetIndex)) return;
    const entry = this.entries.get(canvasId);
    if (!entry) return;
    const layers = entry.data.layers;
    const currentIndex = layers.findIndex((layer) => layer.id === layerId);
    if (currentIndex === -1) return;
    const clampedIndex = Math.max(0, Math.min(layers.length - 1, Math.trunc(targetIndex)));
    if (clampedIndex === currentIndex) return;
    const [moved] = layers.splice(currentIndex, 1);
    layers.splice(clampedIndex, 0, moved);
  }

  deleteLayer(canvasId: string, layerId: string): boolean {
    const entry = this.entries.get(canvasId);
    if (!entry || entry.data.layers.length <= 1) {
      return false;
    }
    const index = entry.data.layers.findIndex((layer) => layer.id === layerId);
    if (index === -1) {
      return false;
    }
    entry.data.layers.splice(index, 1);
    if (entry.data.activeLayerId === layerId) {
      const nextIndex = Math.max(0, index - 1);
      entry.data.activeLayerId = entry.data.layers[nextIndex].id;
    }
    return true;
  }

  getLayerZOffset(canvasId: string, layerId: string, isFill = false): number {
    const entry = this.entries.get(canvasId);
    if (!entry) return 0;
    const layerIndex = entry.data.layers.findIndex((layer) => layer.id === layerId);
    if (layerIndex === -1) return 0;
    return layerIndex * LAYER_Z_STEP - (isFill ? FILL_Z_OFFSET : 0);
  }

  worldToCanvasLocal(canvasId: string, worldPos: Vec3): Vec3 | null {
    if (!isFiniteVec3Tuple(worldPos)) return null;
    const entry = this.entries.get(canvasId);
    if (!entry) return null;
    entry.outerGroup.updateMatrixWorld(true);
    if (Math.abs(entry.contentGroup.matrixWorld.determinant()) < MIN_DET) {
      return null;
    }
    _invMatrix.copy(entry.contentGroup.matrixWorld).invert();
    _vec.set(worldPos[0], worldPos[1], worldPos[2]).applyMatrix4(_invMatrix);
    if (!isFiniteVec3(_vec)) return null;
    return [_vec.x, _vec.y, _vec.z];
  }

  canvasLocalToWorld(canvasId: string, localPos: Vec3): Vec3 | null {
    if (!isFiniteVec3Tuple(localPos)) return null;
    const entry = this.entries.get(canvasId);
    if (!entry) return null;
    entry.outerGroup.updateMatrixWorld(true);
    _vec.set(localPos[0], localPos[1], localPos[2]).applyMatrix4(entry.contentGroup.matrixWorld);
    if (!isFiniteVec3(_vec)) return null;
    return [_vec.x, _vec.y, _vec.z];
  }

  raycastActiveCanvas(ray: THREE.Ray): CanvasHit | null {
    if (this.activeCanvasId === null) {
      return null;
    }
    const entry = this.entries.get(this.activeCanvasId);
    if (!entry || !entry.data.visible) {
      return null;
    }
    if (!normalizeWorldRay(ray)) {
      return null;
    }
    entry.outerGroup.updateMatrixWorld(true);
    if (Math.abs(entry.contentGroup.matrixWorld.determinant()) < MIN_DET) {
      return null;
    }

    _invMatrix.copy(entry.contentGroup.matrixWorld).invert();
    _localRay.copy(_worldRay).applyMatrix4(_invMatrix);
    if (!_localRay.intersectPlane(_localPlane, _localHit)) {
      return null;
    }

    let lx = _localHit.x;
    let ly = _localHit.y;
    let clamped = false;
    if (entry.data.clipToBounds) {
      const halfW = entry.data.width / 2;
      const halfH = entry.data.height / 2;
      if (lx < -halfW || lx > halfW || ly < -halfH || ly > halfH) {
        lx = Math.max(-halfW, Math.min(halfW, lx));
        ly = Math.max(-halfH, Math.min(halfH, ly));
        clamped = true;
      }
    }

    _localHit.set(lx, ly, 0);
    _worldHit.copy(_localHit).applyMatrix4(entry.contentGroup.matrixWorld);
    _normalMatrix.getNormalMatrix(entry.contentGroup.matrixWorld);
    _worldNormal.set(0, 0, 1).applyMatrix3(_normalMatrix);
    if (!isFiniteVec3(_worldNormal) || _worldNormal.lengthSq() < MIN_VEC_LEN_SQ) {
      _worldNormal.copy(_worldRay.direction).negate();
    } else {
      _worldNormal.normalize();
    }
    if (_worldNormal.dot(_worldRay.direction) > 0) {
      _worldNormal.negate();
    }

    return {
      localPos: [lx, ly, 0],
      worldPos: [_worldHit.x, _worldHit.y, _worldHit.z],
      worldNormal: [_worldNormal.x, _worldNormal.y, _worldNormal.z],
      canvasId: entry.data.id,
      layerId: entry.data.activeLayerId,
      clamped,
    };
  }

  pickCanvasAtRay(
    ray: THREE.Ray,
    filterHit?: (canvasId: string, localPoint2D: [number, number]) => boolean,
  ): string | null {
    if (!normalizeWorldRay(ray)) {
      return null;
    }
    let closestId: string | null = null;
    let closestDist = Infinity;

    for (const entry of this.entries.values()) {
      if (!entry.data.visible) continue;
      entry.outerGroup.updateMatrixWorld(true);
      if (Math.abs(entry.contentGroup.matrixWorld.determinant()) < MIN_DET) continue;

      _invMatrix.copy(entry.contentGroup.matrixWorld).invert();
      _localRay.copy(_worldRay).applyMatrix4(_invMatrix);
      if (!_localRay.intersectPlane(_localPlane, _localHit)) continue;

      const lx = _localHit.x;
      const ly = _localHit.y;
      const halfW = entry.data.width / 2;
      const halfH = entry.data.height / 2;
      if (lx < -halfW || lx > halfW || ly < -halfH || ly > halfH) {
        continue;
      }
      if (filterHit && !filterHit(entry.data.id, [lx, ly])) {
        continue;
      }

      _localHit.set(lx, ly, 0);
      _worldHit.copy(_localHit).applyMatrix4(entry.contentGroup.matrixWorld);
      const dist = _worldHit.distanceTo(_worldRay.origin);
      if (dist < closestDist) {
        closestDist = dist;
        closestId = entry.data.id;
      }
    }
    return closestId;
  }

  evaluateEffectiveRenderState(params: {
    groupId: string;
    canvasId: string | null;
    canvasLayerId: string | null;
    stage: StageManager;
    contextFadeEnabled: boolean;
    forExport?: boolean;
  }): EffectiveRenderState {
    const group = params.stage.getGroup(params.groupId);
    const groupVisible = params.stage.isGroupVisible(params.groupId);
    const groupEditable = params.stage.isGroupEditable(params.groupId);
    const groupOpacity = group ? clampOpacity(group.opacity, 1) : 1;
    const groupIsRef = group?.isReference ?? false;

    let canvasVisible = true;
    let canvasLocked = false;
    let layerVisible = true;
    let layerLocked = false;
    let layerOpacity = 1;
    let layerIsRef = false;

    if (params.canvasId !== null) {
      const entry = this.entries.get(params.canvasId);
      if (!entry) {
        canvasVisible = false;
        canvasLocked = true;
        layerVisible = false;
        layerLocked = true;
      } else {
        canvasVisible = entry.data.visible;
        canvasLocked = entry.data.locked;
        if (params.canvasLayerId !== null) {
          const layer = entry.data.layers.find((item) => item.id === params.canvasLayerId);
          if (!layer) {
            layerVisible = false;
            layerLocked = true;
          } else {
            const layerGroup =
              layer.groupId && entry.data.layerGroups
                ? entry.data.layerGroups.find((g) => g.id === layer.groupId)
                : undefined;
            const layerGroupVisible = layerGroup ? layerGroup.visible : true;
            const layerGroupOpacity = layerGroup ? clampOpacity(layerGroup.opacity, 1) : 1;
            layerVisible = layer.visible && layerGroupVisible;
            layerLocked = layer.locked;
            layerOpacity = clampOpacity(layer.opacity, 1) * layerGroupOpacity;
            layerIsRef = layer.isReference;
          }
        }
      }
    }

    const visible = groupVisible && canvasVisible && layerVisible;
    const editable =
      groupEditable && !canvasLocked && !layerLocked && !groupIsRef && !layerIsRef && visible;
    const refTinted = groupIsRef || layerIsRef;

    let opacityMultiplier = groupOpacity * layerOpacity;
    if (refTinted) {
      opacityMultiplier = Math.min(opacityMultiplier, REF_OPACITY_OVERRIDE);
    }

    if (params.contextFadeEnabled && !params.forExport) {
      const isActive =
        this.activeCanvasId !== null
          ? params.canvasId === this.activeCanvasId
          : params.groupId === params.stage.getActiveGroupId();
      if (!isActive) {
        opacityMultiplier *= CONTEXT_FADE_MULTIPLIER;
      }
    }

    return {
      visible,
      editable,
      opacityMultiplier,
      refTinted,
    };
  }

  serialize(): { canvases: CanvasPlaneData[]; activeCanvasId: string | null } {
    return {
      canvases: this.getCanvases(),
      activeCanvasId: this.activeCanvasId,
    };
  }

  hydrate(data: { canvases: CanvasPlaneData[]; activeCanvasId: string | null }): void {
    this.clearEntries();
    let maxCanvasSeq = 0;
    let maxLayerSeq = 0;
    let maxLayerGroupSeq = 0;

    for (const rawCanvas of data.canvases) {
      const canvasMatch = CANVAS_ID_PATTERN.exec(rawCanvas.id);
      if (canvasMatch) {
        const parsed = Number.parseInt(canvasMatch[1], 10);
        if (Number.isFinite(parsed) && parsed > maxCanvasSeq) {
          maxCanvasSeq = parsed;
        }
      }

      for (const rawLayer of rawCanvas.layers) {
        const layerMatch = LAYER_ID_PATTERN.exec(rawLayer.id);
        if (layerMatch) {
          const parsed = Number.parseInt(layerMatch[1], 10);
          if (Number.isFinite(parsed) && parsed > maxLayerSeq) {
            maxLayerSeq = parsed;
          }
        }
      }

      if (Array.isArray(rawCanvas.layerGroups)) {
        for (const rawGroup of rawCanvas.layerGroups) {
          const groupMatch = LAYER_GROUP_ID_PATTERN.exec(rawGroup.id);
          if (groupMatch) {
            const parsed = Number.parseInt(groupMatch[1], 10);
            if (Number.isFinite(parsed) && parsed > maxLayerGroupSeq) {
              maxLayerGroupSeq = parsed;
            }
          }
        }
      }
    }

    this.nextCanvasSeq = maxCanvasSeq + 1;
    this.nextLayerSeq = maxLayerSeq + 1;
    this.nextLayerGroupSeq = maxLayerGroupSeq + 1;

    for (const rawCanvas of data.canvases) {
      const layers =
        rawCanvas.layers.length > 0
          ? rawCanvas.layers.map((layer) => ({
              ...layer,
              opacity: clampOpacity(layer.opacity, 1),
              isReference: Boolean(layer.isReference),
            }))
          : [this.makeDefaultLayer()];
      const activeLayerId = layers.some((layer) => layer.id === rawCanvas.activeLayerId)
        ? rawCanvas.activeLayerId
        : layers[0].id;
      const layerGroups = Array.isArray(rawCanvas.layerGroups)
        ? rawCanvas.layerGroups.map(cloneLayerGroupData)
        : undefined;

      const sanitized: CanvasPlaneData = {
        ...rawCanvas,
        position: sanitizeVec3Tuple(rawCanvas.position, [0, 0, 0]),
        rotation: sanitizeVec3Tuple(rawCanvas.rotation, [0, 0, 0]),
        scale: sanitizeVec3Tuple(rawCanvas.scale, [1, 1, 1]),
        width: sanitizeDimension(rawCanvas.width, DEFAULT_CANVAS_SIZE[0]),
        height: sanitizeDimension(rawCanvas.height, DEFAULT_CANVAS_SIZE[1]),
        clipToBounds: Boolean(rawCanvas.clipToBounds),
        ...(rawCanvas.hinge ? { hinge: cloneHingeConfig(rawCanvas.hinge) } : {}),
        layers,
        ...(layerGroups !== undefined ? { layerGroups } : {}),
        activeLayerId,
      };
      this.registerEntry(sanitized);
    }

    this.activeCanvasId =
      data.activeCanvasId !== null && this.entries.has(data.activeCanvasId)
        ? data.activeCanvasId
        : null;
    this.refreshActiveVisuals();
  }

  dispose(): void {
    this.clearEntries();
    this.activeCanvasId = null;
  }

  private allocateCanvasSeq(): number {
    let candidate = this.nextCanvasSeq;
    while (this.entries.has(`canvas-${candidate}`)) {
      candidate++;
    }
    this.nextCanvasSeq = candidate + 1;
    return candidate;
  }

  private allocateLayerId(): string {
    let candidate = this.nextLayerSeq;
    while (this.hasLayerId(`layer-${candidate}`)) {
      candidate++;
    }
    this.nextLayerSeq = candidate + 1;
    return `layer-${candidate}`;
  }

  private hasLayerId(id: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.data.layers.some((layer) => layer.id === id)) {
        return true;
      }
    }
    return false;
  }

  private makeDefaultLayer(): CanvasLayerData {
    return {
      id: this.allocateLayerId(),
      name: 'Layer 1',
      visible: true,
      locked: false,
      opacity: 1,
      isReference: false,
    };
  }

  private allocateLayerGroupId(): string {
    let candidate = this.nextLayerGroupSeq;
    while (this.hasLayerGroupId(`lgroup-${candidate}`)) {
      candidate++;
    }
    this.nextLayerGroupSeq = candidate + 1;
    return `lgroup-${candidate}`;
  }

  private hasLayerGroupId(id: string): boolean {
    for (const entry of this.entries.values()) {
      if (entry.data.layerGroups?.some((group) => group.id === id)) {
        return true;
      }
    }
    return false;
  }

  private findLayerGroup(canvasId: string, groupId: string): CanvasLayerGroupData | undefined {
    const entry = this.entries.get(canvasId);
    return entry?.data.layerGroups?.find((group) => group.id === groupId);
  }

  private findLayer(canvasId: string, layerId: string): CanvasLayerData | undefined {
    const entry = this.entries.get(canvasId);
    return entry?.data.layers.find((layer) => layer.id === layerId);
  }

  private registerEntry(data: CanvasPlaneData): void {
    const outerGroup = new THREE.Group();
    outerGroup.name = data.id;
    outerGroup.userData.canvasId = data.id;
    outerGroup.visible = data.visible;
    outerGroup.position.set(...data.position);
    outerGroup.rotation.set(...data.rotation);
    outerGroup.scale.set(...data.scale);

    const hingePivotGroup = new THREE.Group();
    hingePivotGroup.name = `${data.id}-hinge-pivot`;
    hingePivotGroup.userData.canvasId = data.id;

    const contentGroup = new THREE.Group();
    contentGroup.name = `${data.id}-content`;
    contentGroup.userData.canvasId = data.id;
    contentGroup.visible = data.visible;

    const overlayGroup = new THREE.Group();
    overlayGroup.name = `${data.id}-overlay`;
    overlayGroup.userData.isCanvasOverlay = true;
    overlayGroup.userData.canvasId = data.id;

    const isActive = this.activeCanvasId === data.id;
    const color = isActive ? ACTIVE_COLOR : INACTIVE_COLOR;

    const bodyGeometry = new THREE.PlaneGeometry(data.width, data.height);
    const bodyMaterial = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: isActive ? ACTIVE_BODY_OPACITY : INACTIVE_BODY_OPACITY,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bodyMesh = new THREE.Mesh(bodyGeometry, bodyMaterial);
    bodyMesh.name = `${data.id}-body`;
    bodyMesh.userData.isCanvasOverlay = true;
    bodyMesh.userData.canvasId = data.id;
    bodyMesh.position.z = OVERLAY_BODY_Z_OFFSET;
    bodyMesh.renderOrder = 0;

    const gridGeometry = buildGridGeometry(data.width, data.height);
    const gridMaterial = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: isActive ? ACTIVE_GRID_OPACITY : INACTIVE_GRID_OPACITY,
      depthWrite: false,
    });
    const gridMesh = new THREE.LineSegments(gridGeometry, gridMaterial);
    gridMesh.name = `${data.id}-grid`;
    gridMesh.userData.isCanvasOverlay = true;
    gridMesh.userData.canvasId = data.id;
    gridMesh.position.z = OVERLAY_GRID_Z_OFFSET;
    gridMesh.renderOrder = 1;

    const frameGeometry = buildFrameGeometry(data.width, data.height);
    const frameMaterial = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: isActive ? ACTIVE_FRAME_OPACITY : INACTIVE_FRAME_OPACITY,
      depthWrite: false,
    });
    const frameMesh = new THREE.LineSegments(frameGeometry, frameMaterial);
    frameMesh.name = `${data.id}-frame`;
    frameMesh.userData.isCanvasOverlay = true;
    frameMesh.userData.canvasId = data.id;
    frameMesh.position.z = OVERLAY_FRAME_Z_OFFSET;
    frameMesh.renderOrder = 2;

    const hingeLineGeometry = new THREE.BufferGeometry();
    hingeLineGeometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 3),
    );
    const hingeLineMaterial = new THREE.LineDashedMaterial({
      color: HINGE_COLOR,
      transparent: true,
      opacity: isActive ? ACTIVE_HINGE_OPACITY : INACTIVE_HINGE_OPACITY,
      dashSize: 0.14,
      gapSize: 0.08,
      depthWrite: false,
    });
    const hingeLine = new THREE.Line(hingeLineGeometry, hingeLineMaterial);
    hingeLine.name = `${data.id}-hinge-line`;
    hingeLine.userData.isCanvasOverlay = true;
    hingeLine.userData.canvasId = data.id;
    hingeLine.position.z = OVERLAY_HINGE_Z_OFFSET;
    hingeLine.renderOrder = 3;
    hingeLine.visible = false;

    overlayGroup.add(bodyMesh, gridMesh, frameMesh, hingeLine);
    contentGroup.add(overlayGroup);
    hingePivotGroup.add(contentGroup);
    outerGroup.add(hingePivotGroup);
    this.root.add(outerGroup);

    const entry: CanvasEntry = {
      data,
      outerGroup,
      hingePivotGroup,
      contentGroup,
      overlayGroup,
      frameMesh,
      frameGeometry,
      frameMaterial,
      gridMesh,
      gridGeometry,
      gridMaterial,
      bodyMesh,
      bodyGeometry,
      bodyMaterial,
      hingeLine,
      hingeLineGeometry,
      hingeLineMaterial,
    };
    this.applyHingeToEntry(entry, true);
    this.entries.set(data.id, entry);
  }

  private applyHingeToEntry(
    entry: CanvasEntry,
    updateLineGeometry: boolean,
    angleOverride?: number,
  ): void {
    const hinge = entry.data.hinge;
    if (!hinge || !hinge.enabled) {
      entry.hingePivotGroup.position.set(0, 0, 0);
      entry.hingePivotGroup.quaternion.identity();
      entry.contentGroup.position.set(0, 0, 0);
      entry.hingeLine.visible = false;
      entry.outerGroup.updateMatrixWorld(true);
      return;
    }

    const [px, py, pz] = hinge.pivot;
    normalizeHingeAxis(hinge.axis, _hingeAxis);
    const angle = clampHingeAngle(angleOverride ?? hinge.angle);

    entry.hingePivotGroup.position.set(px, py, pz);
    entry.hingePivotGroup.quaternion.setFromAxisAngle(_hingeAxis, angle);
    entry.contentGroup.position.set(-px, -py, -pz);
    entry.hingeLine.visible = true;

    if (updateLineGeometry) {
      const absX = Math.abs(_hingeAxis.x);
      const absY = Math.abs(_hingeAxis.y);
      const absZ = Math.abs(_hingeAxis.z);
      const halfSpan =
        absX >= absY && absX >= absZ
          ? entry.data.width / 2
          : absY >= absZ
            ? entry.data.height / 2
            : Math.max(entry.data.width, entry.data.height) / 2;

      const posAttr = entry.hingeLineGeometry.getAttribute('position') as THREE.BufferAttribute;
      posAttr.setXYZ(
        0,
        px - _hingeAxis.x * halfSpan,
        py - _hingeAxis.y * halfSpan,
        pz - _hingeAxis.z * halfSpan,
      );
      posAttr.setXYZ(
        1,
        px + _hingeAxis.x * halfSpan,
        py + _hingeAxis.y * halfSpan,
        pz + _hingeAxis.z * halfSpan,
      );
      posAttr.needsUpdate = true;
      entry.hingeLineGeometry.computeBoundingSphere();
      entry.hingeLine.computeLineDistances();
    }

    entry.outerGroup.updateMatrixWorld(true);
  }

  private refreshActiveVisuals(): void {
    for (const entry of this.entries.values()) {
      const isActive = entry.data.id === this.activeCanvasId;
      const color = isActive ? ACTIVE_COLOR : INACTIVE_COLOR;
      entry.frameMaterial.color.set(color);
      entry.frameMaterial.opacity = isActive ? ACTIVE_FRAME_OPACITY : INACTIVE_FRAME_OPACITY;
      entry.gridMaterial.color.set(color);
      entry.gridMaterial.opacity = isActive ? ACTIVE_GRID_OPACITY : INACTIVE_GRID_OPACITY;
      entry.bodyMaterial.color.set(color);
      entry.bodyMaterial.opacity = isActive ? ACTIVE_BODY_OPACITY : INACTIVE_BODY_OPACITY;
      entry.hingeLineMaterial.opacity = isActive ? ACTIVE_HINGE_OPACITY : INACTIVE_HINGE_OPACITY;
    }
  }

  private clearEntries(): void {
    for (const entry of this.entries.values()) {
      this.disposeEntry(entry);
    }
    this.entries.clear();
  }

  private disposeEntry(entry: CanvasEntry): void {
    this.root.remove(entry.outerGroup);
    entry.frameGeometry.dispose();
    entry.frameMaterial.dispose();
    entry.gridGeometry.dispose();
    entry.gridMaterial.dispose();
    entry.bodyGeometry.dispose();
    entry.bodyMaterial.dispose();
    entry.hingeLineGeometry.dispose();
    entry.hingeLineMaterial.dispose();
  }
}
