import * as THREE from 'three';
import {
  TransformControls,
  type TransformControlsMode,
} from 'three/examples/jsm/controls/TransformControls.js';
import { getBrushPreset } from '../brushes/BrushPresets';
import { BrushTextureFactory } from '../brushes/BrushTextureFactory';
import {
  DynamicStrokeBuffer,
  buildStrokeGeometry,
} from '../brushes/StrokeGeometryBuilder';
import { StrokeMaterialFactory } from '../brushes/StrokeMaterialFactory';
import { GuideManager, type GuideHit } from '../guides/GuideManager';
import { StrokeStabilizer } from '../input/StrokeStabilizer';
import {
  UniversalInputManager,
  type DrawPointerSample,
} from '../input/UniversalInputManager';
import { StageManager } from '../stage/StageManager';
import { generateShapeStrokePoints } from '../tools/DrawShapeMath';
import { createMirroredStroke } from '../tools/MirrorMath';
import {
  ToolController,
  type RestylePatch,
  type TransformMode,
} from '../tools/ToolController';
import { CameraRig, type ViewPreset } from './CameraRig';
import { CommandHistory } from './CommandHistory';
import { EventBus } from './EventBus';
import {
  exportCanvasToImage,
  exportSceneToGLB,
  type ImageExportOptions,
} from '../export/SceneExporter';
import {
  createDefaultMaterial,
  createDefaultProject,
  type DefaultPlaneMode,
  type EnvironmentConfig,
  type GrainTextureId,
  type GroupData,
  type GuideData,
  type GuratProject,
  type MirrorPlaneConfig,
  type NavigationMode,
  type PrimitiveKind,
  type ShapeKind,
  type StrokeData,
  type StrokeMaterialConfig,
  type StrokePoint,
  type ToolId,
  type Vec3,
} from './types';

export interface EngineSnapshot {
  projectId: string;
  projectName: string;
  activeTool: ToolId;
  shapeKind: ShapeKind;
  brushId: string;
  brushSize: number;
  brushOpacity: number;
  stabilization: number;
  pressureEnabled: boolean;
  material: StrokeMaterialConfig;
  mirror: MirrorPlaneConfig;
  groups: GroupData[];
  activeGroupId: string;
  soloGroupId: string | null;
  environment: EnvironmentConfig;
  guides: GuideData[];
  activeGuideId: string | null;
  defaultPlaneMode: DefaultPlaneMode;
  guideLock: boolean;
  isolateGuide: boolean;
  isDrawingGuide: boolean;
  selectedStrokeIds: string[];
  selectedGuideId: string | null;
  transformMode: TransformMode;
  showGizmo: boolean;
  clipboardCount: number;
  navigationMode: NavigationMode;
  touchOrbitMode: boolean;
  stylusDetected: boolean;
  canUndo: boolean;
  canRedo: boolean;
  strokeCount: number;
}

export type GuratEngineEvents = {
  snapshot: EngineSnapshot;
  strokeStart: undefined;
  mutated: undefined;
};

const DEFAULT_BRUSH_ID = 'technical-pen';
const DEFAULT_STABILIZATION = 0.25;
const MAX_GUIDE_PREVIEW_POINTS = 2048;
const GUIDE_SAMPLE_MIN_DIST = 0.04;
const KEY_LIGHT_DISTANCE = 14;
const THUMBNAIL_MAX_WIDTH = 320;
const MIRROR_PLANE_SIZE = 8;

const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _camDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _plane = new THREE.Plane();
const _planeHit = new THREE.Vector3();
const _box = new THREE.Box3();
const _itemBox = new THREE.Box3();
const _boxCenter = new THREE.Vector3();
const _boxSize = new THREE.Vector3();
const _baseQuat = new THREE.Quaternion();
const _eulerQuat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'XYZ');
const _gizmoQuatInv = new THREE.Quaternion();
const _gizmoDeltaQuat = new THREE.Quaternion();
const _gizmoEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const _xAxis = new THREE.Vector3(1, 0, 0);
const _yAxis = new THREE.Vector3(0, 1, 0);

function toTransformControlsMode(mode: TransformMode): TransformControlsMode {
  if (mode === 'rotate') return 'rotate';
  if (mode === 'scale') return 'scale';
  return 'translate';
}

function safeGizmoScale(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const sign = value < 0 ? -1 : 1;
  return sign * clamp(Math.abs(value), 0.05, 20);
}

function cloneVec3(v: Vec3): Vec3 {
  return [v[0], v[1], v[2]];
}

function cloneStroke(stroke: StrokeData): StrokeData {
  return {
    id: stroke.id,
    groupId: stroke.groupId,
    guideId: stroke.guideId,
    brushId: stroke.brushId,
    size: stroke.size,
    material: { ...stroke.material },
    points: stroke.points.map((pt) => ({
      position: cloneVec3(pt.position),
      normal: cloneVec3(pt.normal),
      pressure: pt.pressure,
      tilt: [pt.tilt[0], pt.tilt[1]],
      t: pt.t,
    })),
  };
}

function recomputeArcLengthT(points: StrokePoint[]): void {
  const count = points.length;
  if (count === 0) return;
  if (count === 1) {
    points[0].t = 0;
    return;
  }

  let total = 0;
  const cumulative = new Float64Array(count);
  for (let i = 1; i < count; i++) {
    const a = points[i - 1].position;
    const b = points[i].position;
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    cumulative[i] = total;
  }

  if (total > 1e-12) {
    for (let i = 0; i < count; i++) {
      points[i].t = cumulative[i] / total;
    }
  } else {
    const denom = count - 1;
    for (let i = 0; i < count; i++) {
      points[i].t = i / denom;
    }
  }
  points[0].t = 0;
  points[count - 1].t = 1;
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function buildAxisNormalQuat(axis: MirrorPlaneConfig['axis'], target: THREE.Quaternion): THREE.Quaternion {
  if (axis === 'x') {
    return target.setFromAxisAngle(_yAxis, Math.PI / 2);
  }
  if (axis === 'y') {
    return target.setFromAxisAngle(_xAxis, -Math.PI / 2);
  }
  return target.identity();
}

export function createDefaultEngineSnapshot(): EngineSnapshot {
  const project = createDefaultProject('default');
  const defaultBrush = getBrushPreset(DEFAULT_BRUSH_ID);
  const material = createDefaultMaterial();
  material.mode = defaultBrush.defaultMaterialMode;
  material.opacity = defaultBrush.defaultOpacity;

  return {
    projectId: project.id,
    projectName: project.name,
    activeTool: 'draw',
    shapeKind: 'line',
    brushId: defaultBrush.id,
    brushSize: defaultBrush.defaultSize,
    brushOpacity: defaultBrush.defaultOpacity,
    stabilization: DEFAULT_STABILIZATION,
    pressureEnabled: true,
    material,
    mirror: {
      enabled: project.mirror.enabled,
      axis: project.mirror.axis,
      position: cloneVec3(project.mirror.position),
      rotation: cloneVec3(project.mirror.rotation),
    },
    groups: project.groups.map((g) => ({ ...g })),
    activeGroupId: project.activeGroupId,
    soloGroupId: null,
    environment: { ...project.environment },
    guides: [],
    activeGuideId: project.activeGuideId,
    defaultPlaneMode: project.defaultPlaneMode,
    guideLock: project.guideLock,
    isolateGuide: project.isolateGuide,
    isDrawingGuide: false,
    selectedStrokeIds: [],
    selectedGuideId: null,
    transformMode: 'move',
    showGizmo: false,
    clipboardCount: 0,
    navigationMode: 'mouse',
    touchOrbitMode: false,
    stylusDetected: false,
    canUndo: false,
    canRedo: false,
    strokeCount: 0,
  };
}

interface ActiveGuideTransformSession {
  id: string;
  before: {
    position: Vec3;
    rotation: Vec3;
    scale: Vec3;
  };
}

export class GuratEngine {
  readonly events = new EventBus<GuratEngineEvents>();

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly history = new CommandHistory(100);
  private readonly stage = new StageManager();
  private readonly guides = new GuideManager();
  private readonly textureFactory = new BrushTextureFactory(128);
  private readonly materialFactory: StrokeMaterialFactory;
  private readonly stabilizer = new StrokeStabilizer(DEFAULT_STABILIZATION);
  private readonly input: UniversalInputManager;
  private readonly tools: ToolController;

  private readonly keyLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly shadowPlane: THREE.Mesh;
  private readonly shadowPlaneGeo: THREE.PlaneGeometry;
  private readonly shadowPlaneMat: THREE.ShadowMaterial;
  private readonly gridHelper: THREE.GridHelper;
  private readonly mirrorGroup: THREE.Group;
  private readonly mirrorFillGeo: THREE.PlaneGeometry;
  private readonly mirrorFillMat: THREE.MeshBasicMaterial;
  private readonly mirrorBorderGeo: THREE.EdgesGeometry;
  private readonly mirrorBorderMat: THREE.LineBasicMaterial;

  private readonly strokesRoot = new THREE.Group();
  private readonly strokes = new Map<string, StrokeData>();
  private readonly strokeMeshes = new Map<string, THREE.Mesh>();

  private readonly overlaysRoot = new THREE.Group();
  private readonly primaryPreviewBuffer = new DynamicStrokeBuffer();
  private readonly mirrorPreviewBuffer = new DynamicStrokeBuffer();
  private readonly primaryPreviewMesh: THREE.Mesh;
  private readonly mirrorPreviewMesh: THREE.Mesh;
  private primaryPreviewMat: THREE.Material;
  private mirrorPreviewMat: THREE.Material;

  private readonly guidePreviewPositions = new Float32Array(MAX_GUIDE_PREVIEW_POINTS * 3);
  private readonly guidePreviewGeo = new THREE.BufferGeometry();
  private readonly guidePreviewMat: THREE.LineBasicMaterial;
  private readonly guidePreviewLine: THREE.Line;

  private readonly selectionOverlay = new THREE.Group();
  private readonly selectionBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly selectionEdgesGeo: THREE.EdgesGeometry;
  private readonly selectionEdgesMat: THREE.LineBasicMaterial;
  private readonly selectionTintMat: THREE.MeshBasicMaterial;
  private readonly selectionBoxLines: THREE.LineSegments;
  private readonly selectionBoxTint: THREE.Mesh;
  private readonly gizmoProxy = new THREE.Object3D();
  private readonly transformControls: TransformControls;
  private readonly transformControlsHelper: THREE.Object3D;

  private projectId = 'default';
  private projectName = 'Untitled Sketch';
  private brushId = DEFAULT_BRUSH_ID;
  private brushSize: number;
  private brushOpacity: number;
  private pressureEnabled = true;
  private material: StrokeMaterialConfig;
  private isDrawingGuide = false;
  private selectedGuideId: string | null = null;
  private transformMode: TransformMode = 'move';
  private showGizmo = false;
  private stylusDetected = false;

  private strokeIdSeq = 1;
  private activeStroke: StrokeData | null = null;
  private activeStrokeStartedOnGuideId: string | null = null;
  private prevDrawSample: DrawPointerSample | null = null;

  private shapeStartHit: GuideHit | null = null;
  private shapeCurrentHit: GuideHit | null = null;

  private activeGuideCurve: Vec3[] = [];
  private activeGuideViewDir: Vec3 = [0, 0, -1];
  private activeGuidePlaneAnchor = new THREE.Vector3();
  private activeGuidePlaneNormal = new THREE.Vector3(0, 0, 1);

  private joystickActive = false;
  private joystickMoveAccum: Vec3 = [0, 0, 0];
  private joystickRotateAccum: Vec3 = [0, 0, 0];
  private joystickScaleAccum = 1;
  private activeGuideTransform: ActiveGuideTransformSession | null = null;
  private gizmoDragging = false;
  private readonly gizmoDragStartPos = new THREE.Vector3();
  private readonly gizmoDragStartQuat = new THREE.Quaternion();
  private readonly gizmoDragStartScale = new THREE.Vector3(1, 1, 1);
  private gizmoDragGuideStart: ActiveGuideTransformSession | null = null;

  private readonly onGizmoDraggingChanged = (event: { value: unknown }): void =>
    this.handleGizmoDraggingChanged(Boolean(event.value));
  private readonly onGizmoObjectChange = (): void => this.handleGizmoObjectChange();
  private readonly onWindowBlur = (): void => this.handleWindowBlur();
  private readonly onCanvasPointerCancel = (): void => this.handleCanvasPointerCancel();

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private disposed = false;

  constructor(container: HTMLElement) {
    this.container = container;

    const defaultBrush = getBrushPreset(DEFAULT_BRUSH_ID);
    this.brushSize = defaultBrush.defaultSize;
    this.brushOpacity = defaultBrush.defaultOpacity;
    this.material = createDefaultMaterial();
    this.material.mode = defaultBrush.defaultMaterialMode;
    this.material.opacity = defaultBrush.defaultOpacity;

    this.materialFactory = new StrokeMaterialFactory(this.textureFactory);

    const width = Math.max(1, container.clientWidth || 1280);
    const height = Math.max(1, container.clientHeight || 720);

    this.cameraRig = new CameraRig(width / height);
    this.cameraRig.resize(width, height);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // 3-point studio lighting + soft hemisphere fill
    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0xd8dee9, 0.9);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xffffff, 1.35);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -10;
    this.keyLight.shadow.camera.right = 10;
    this.keyLight.shadow.camera.top = 10;
    this.keyLight.shadow.camera.bottom = -10;
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 45;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.radius = 3;
    this.scene.add(this.keyLight);

    this.fillLight = new THREE.DirectionalLight(0xdbeafe, 0.45);
    this.fillLight.position.set(-10, 5, -6);
    this.scene.add(this.fillLight);

    this.rimLight = new THREE.DirectionalLight(0xfef3c7, 0.35);
    this.rimLight.position.set(-4, 4, 12);
    this.scene.add(this.rimLight);

    // Soft shadow-catching ground plane
    this.shadowPlaneGeo = new THREE.PlaneGeometry(60, 60);
    this.shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.14 });
    this.shadowPlane = new THREE.Mesh(this.shadowPlaneGeo, this.shadowPlaneMat);
    this.shadowPlane.name = 'gurat-shadow-plane';
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = -0.002;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);

    // Subtle ground grid
    this.gridHelper = new THREE.GridHelper(24, 24, 0x94a3b8, 0xcbd5e1);
    this.gridHelper.name = 'gurat-grid';
    const gridMaterials = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const mat of gridMaterials) {
      mat.transparent = true;
      mat.depthWrite = false;
    }
    this.scene.add(this.gridHelper);

    // Live Mirror visual plane
    this.mirrorGroup = new THREE.Group();
    this.mirrorGroup.name = 'gurat-mirror-plane';
    this.mirrorFillGeo = new THREE.PlaneGeometry(MIRROR_PLANE_SIZE, MIRROR_PLANE_SIZE);
    this.mirrorFillMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mirrorFill = new THREE.Mesh(this.mirrorFillGeo, this.mirrorFillMat);
    this.mirrorBorderGeo = new THREE.EdgesGeometry(this.mirrorFillGeo);
    this.mirrorBorderMat = new THREE.LineBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.45,
    });
    const mirrorBorder = new THREE.LineSegments(this.mirrorBorderGeo, this.mirrorBorderMat);
    this.mirrorGroup.add(mirrorFill, mirrorBorder);
    this.mirrorGroup.visible = false;
    this.scene.add(this.mirrorGroup);

    // Stroke meshes & 3D guides
    this.strokesRoot.name = 'gurat-strokes';
    this.scene.add(this.strokesRoot);
    this.scene.add(this.guides.root);

    // Live preview overlays (hidden during exports)
    this.overlaysRoot.name = 'gurat-overlays';
    this.primaryPreviewMat = this.materialFactory.createMaterial(
      this.material,
      defaultBrush.grainTextureId,
    );
    this.mirrorPreviewMat = this.materialFactory.createMaterial(
      this.material,
      defaultBrush.grainTextureId,
    );
    this.primaryPreviewMesh = new THREE.Mesh(this.primaryPreviewBuffer.geometry, this.primaryPreviewMat);
    this.primaryPreviewMesh.visible = false;
    this.primaryPreviewMesh.frustumCulled = false;
    this.mirrorPreviewMesh = new THREE.Mesh(this.mirrorPreviewBuffer.geometry, this.mirrorPreviewMat);
    this.mirrorPreviewMesh.visible = false;
    this.mirrorPreviewMesh.frustumCulled = false;

    this.guidePreviewGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.guidePreviewPositions, 3),
    );
    this.guidePreviewGeo.setDrawRange(0, 0);
    this.guidePreviewMat = new THREE.LineBasicMaterial({ color: 0x2563eb });
    this.guidePreviewLine = new THREE.Line(this.guidePreviewGeo, this.guidePreviewMat);
    this.guidePreviewLine.visible = false;
    this.guidePreviewLine.frustumCulled = false;

    // Selection highlight outline + translucent tint + optional 3D axis gizmo
    this.selectionOverlay.name = 'gurat-selection-overlay';
    this.selectionOverlay.visible = false;
    this.selectionEdgesGeo = new THREE.EdgesGeometry(this.selectionBoxGeo);
    this.selectionEdgesMat = new THREE.LineBasicMaterial({
      color: 0x2563eb,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    this.selectionTintMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      depthTest: false,
    });
    this.selectionBoxLines = new THREE.LineSegments(this.selectionEdgesGeo, this.selectionEdgesMat);
    this.selectionBoxLines.renderOrder = 20;
    this.selectionBoxTint = new THREE.Mesh(this.selectionBoxGeo, this.selectionTintMat);
    this.selectionBoxTint.renderOrder = 19;
    this.selectionOverlay.add(this.selectionBoxTint, this.selectionBoxLines);

    // Interactive TransformControls attached to a world-aligned proxy inside overlaysRoot
    // so exports/thumbnails hide it automatically. Register before UniversalInputManager
    // so gizmo pointerdown sets dragging-changed before input routing sees the event.
    this.gizmoProxy.name = 'gurat-gizmo-proxy';
    this.transformControls = new TransformControls(this.cameraRig.camera, this.renderer.domElement);
    this.transformControls.enabled = false;
    this.transformControls.setMode(toTransformControlsMode(this.transformMode));
    this.transformControls.addEventListener('dragging-changed', this.onGizmoDraggingChanged);
    this.transformControls.addEventListener('objectChange', this.onGizmoObjectChange);
    this.renderer.domElement.addEventListener('pointercancel', this.onCanvasPointerCancel);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.onWindowBlur);
    }
    this.transformControlsHelper = this.transformControls.getHelper();
    this.transformControlsHelper.name = 'gurat-transform-controls';

    this.overlaysRoot.add(
      this.primaryPreviewMesh,
      this.mirrorPreviewMesh,
      this.guidePreviewLine,
      this.selectionOverlay,
      this.gizmoProxy,
      this.transformControlsHelper,
    );
    this.scene.add(this.overlaysRoot);

    this.tools = new ToolController({
      history: this.history,
      stage: this.stage,
      guides: this.guides,
      getStrokes: () => this.strokes,
      addStroke: (stroke) => this.addStrokeInternal(stroke),
      removeStroke: (id) => this.removeStrokeInternal(id),
      replaceStroke: (stroke) => this.replaceStrokeInternal(stroke),
    });

    this.input = new UniversalInputManager(this.renderer.domElement, {
      onDrawStart: (sample) => this.handleDrawStart(sample),
      onDrawMove: (sample) => this.handleDrawMove(sample),
      onDrawEnd: (sample) => this.handleDrawEnd(sample),
      onOrbit: (dx, dy) => this.cameraRig.orbit(dx, dy),
      onPan: (dx, dy) => this.cameraRig.pan(dx, dy),
      onZoom: (delta) => this.cameraRig.zoom(delta),
      onUndoGesture: () => this.undo(),
      onRedoGesture: () => this.redo(),
      onStylusDetected: (detected) => {
        if (this.stylusDetected !== detected) {
          this.stylusDetected = detected;
          this.emitSnapshot();
        }
      },
    });
    this.input.attach();

    this.applyEnvironmentToScene();
    this.applyMirrorVisual();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.handleResize(entry.contentRect.width, entry.contentRect.height);
      });
      this.resizeObserver.observe(container);
    }

    this.startLoop();
  }

  getSnapshot(): EngineSnapshot {
    return {
      projectId: this.projectId,
      projectName: this.projectName,
      activeTool: this.tools.getTool(),
      shapeKind: this.tools.getShapeKind(),
      brushId: this.brushId,
      brushSize: this.brushSize,
      brushOpacity: this.brushOpacity,
      stabilization: this.stabilizer.getLevel(),
      pressureEnabled: this.pressureEnabled,
      material: { ...this.material },
      mirror: this.tools.getMirror(),
      groups: this.stage.getGroups(),
      activeGroupId: this.stage.getActiveGroupId(),
      soloGroupId: this.stage.getSoloGroupId(),
      environment: this.stage.getEnvironment(),
      guides: this.guides.getGuides(),
      activeGuideId: this.guides.getActiveGuideId(),
      defaultPlaneMode: this.guides.getDefaultPlaneMode(),
      guideLock: this.guides.isGuideLockEnabled(),
      isolateGuide: this.guides.isIsolateEnabled(),
      isDrawingGuide: this.isDrawingGuide,
      selectedStrokeIds: this.tools.getSelection(),
      selectedGuideId: this.selectedGuideId,
      transformMode: this.transformMode,
      showGizmo: this.showGizmo,
      clipboardCount: this.tools.getClipboardCount(),
      navigationMode: this.input.getNavigationMode(),
      touchOrbitMode: this.input.isTouchOrbitMode(),
      stylusDetected: this.stylusDetected,
      canUndo: this.history.canUndo(),
      canRedo: this.history.canRedo(),
      strokeCount: this.strokes.size,
    };
  }

  setProjectMeta(id: string, name: string): void {
    this.projectId = id;
    this.projectName = name.trim() || 'Untitled Sketch';
    this.emitSnapshot();
  }

  setTool(tool: ToolId): void {
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.tools.commitEraseSession();
    this.isDrawingGuide = false;
    this.tools.setTool(tool);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  setShapeKind(kind: ShapeKind): void {
    this.cancelTransientDrawings();
    this.tools.setShapeKind(kind);
    this.emitSnapshot();
  }

  setBrush(brushId: string): void {
    const preset = getBrushPreset(brushId);
    this.brushId = preset.id;
    this.brushSize = preset.defaultSize;
    this.brushOpacity = preset.defaultOpacity;
    this.material.mode = preset.defaultMaterialMode;
    this.material.opacity = preset.defaultOpacity;
    this.emitSnapshot();
  }

  setBrushSize(size: number): void {
    if (!Number.isFinite(size)) return;
    this.brushSize = Math.max(0.005, size);
    this.emitSnapshot();
  }

  setBrushOpacity(opacity: number): void {
    if (!Number.isFinite(opacity)) return;
    const clamped = clamp(opacity, 0, 1);
    this.brushOpacity = clamped;
    this.material.opacity = clamped;
    this.emitSnapshot();
  }

  setStabilization(level: number): void {
    this.stabilizer.setLevel(level);
    this.emitSnapshot();
  }

  setPressureEnabled(enabled: boolean): void {
    this.pressureEnabled = enabled;
    this.emitSnapshot();
  }

  setMaterialConfig(patch: Partial<StrokeMaterialConfig>): void {
    this.material = {
      ...this.material,
      ...patch,
    };
    if (patch.opacity !== undefined && Number.isFinite(patch.opacity)) {
      const clamped = clamp(patch.opacity, 0, 1);
      this.material.opacity = clamped;
      this.brushOpacity = clamped;
    }
    this.emitSnapshot();
  }

  setMirror(patch: Partial<MirrorPlaneConfig>): void {
    const current = this.tools.getMirror();
    const next: MirrorPlaneConfig = {
      enabled: patch.enabled ?? current.enabled,
      axis: patch.axis ?? current.axis,
      position: patch.position ? cloneVec3(patch.position) : current.position,
      rotation: patch.rotation ? cloneVec3(patch.rotation) : current.rotation,
    };
    this.tools.setMirror(next);
    this.applyMirrorVisual();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setNavigationMode(mode: NavigationMode): void {
    this.input.setNavigationMode(mode);
    this.emitSnapshot();
  }

  setTouchOrbitMode(enabled: boolean): void {
    this.input.setTouchOrbitMode(enabled);
    this.emitSnapshot();
  }

  startDrawGuideMode(active: boolean): void {
    this.cancelTransientDrawings();
    this.isDrawingGuide = active;
    this.emitSnapshot();
  }

  addPrimitiveGuide(kind: PrimitiveKind): void {
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const created = this.guides.createPrimitiveGuide(kind, [target.x, target.y, target.z]);
    const after = this.guides.serialize();

    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: `Add ${kind} Guide`,
      execute: () => {
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        if (this.selectedGuideId === created.id) {
          this.selectedGuideId = null;
        }
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setActiveGuide(id: string | null): void {
    this.guides.setActiveGuide(id);
    if (id === null && this.selectedGuideId !== null) {
      this.selectedGuideId = null;
    }
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setDefaultPlaneMode(mode: DefaultPlaneMode): void {
    this.guides.setDefaultPlaneMode(mode);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setGuideLock(locked: boolean): void {
    this.guides.setGuideLock(locked);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setIsolateGuide(isolated: boolean): void {
    this.guides.setIsolate(isolated);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setGuideVisible(id: string, visible: boolean): void {
    const existing = this.guides.getGuide(id);
    if (!existing || existing.visible === visible) return;
    this.guides.setGuideVisible(id, visible);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  duplicateGuide(id: string): void {
    if (!this.guides.getGuide(id)) return;
    const before = this.guides.serialize();
    const copy = this.guides.duplicateGuide(id);
    if (!copy) return;
    const after = this.guides.serialize();

    this.selectedGuideId = copy.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Duplicate Guide',
      execute: () => {
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = copy.id;
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        if (this.selectedGuideId === copy.id) {
          this.selectedGuideId = null;
        }
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteGuide(id: string): void {
    if (!this.guides.getGuide(id)) return;
    this.cancelActiveJoystickTransform();
    const before = this.guides.serialize();
    const prevSelected = this.selectedGuideId;
    const deleted = this.guides.deleteGuide(id);
    if (!deleted) return;
    const after = this.guides.serialize();

    if (this.selectedGuideId === id) {
      this.selectedGuideId = null;
    }
    this.history.pushExecuted({
      label: 'Delete Guide',
      execute: () => {
        this.restoreGuideSnapshot(after);
        if (this.selectedGuideId === id) {
          this.selectedGuideId = null;
        }
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelected;
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  selectGuideForTransform(id: string | null): void {
    if (id !== null && !this.guides.getGuide(id)) {
      return;
    }
    this.cancelActiveJoystickTransform();
    this.selectedGuideId = id;
    if (id !== null) {
      this.tools.clearSelection();
      this.guides.setActiveGuide(id);
    }
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  createGroup(name?: string, color?: string): void {
    const before = this.stage.serialize();
    this.stage.createGroup(name, color);
    const after = this.stage.serialize();
    this.recordStageCommand('Create Group', before, after);
  }

  setActiveGroup(id: string): void {
    if (!this.stage.getGroup(id)) return;
    this.stage.setActiveGroup(id);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  renameGroup(id: string, name: string): void {
    const existing = this.stage.getGroup(id);
    if (!existing || !name.trim() || existing.name === name.trim()) return;
    const before = this.stage.serialize();
    this.stage.renameGroup(id, name);
    const after = this.stage.serialize();
    this.recordStageCommand('Rename Group', before, after);
  }

  setGroupColor(id: string, color: string): void {
    const existing = this.stage.getGroup(id);
    if (!existing || !color.trim() || existing.color === color.trim()) return;
    const before = this.stage.serialize();
    this.stage.setGroupColor(id, color);
    const after = this.stage.serialize();
    this.recordStageCommand('Change Group Color', before, after);
  }

  setGroupVisibility(id: string, visible: boolean): void {
    const existing = this.stage.getGroup(id);
    if (!existing || existing.visible === visible) return;
    const before = this.stage.serialize();
    this.stage.setGroupVisibility(id, visible);
    const after = this.stage.serialize();
    this.syncStrokeVisibility();
    this.updateSelectionOverlay();
    this.recordStageCommand('Toggle Group Visibility', before, after);
  }

  setGroupLocked(id: string, locked: boolean): void {
    const existing = this.stage.getGroup(id);
    if (!existing || existing.locked === locked) return;
    const before = this.stage.serialize();
    this.stage.setGroupLocked(id, locked);
    const after = this.stage.serialize();
    this.recordStageCommand('Toggle Group Lock', before, after);
  }

  toggleSoloGroup(id: string): void {
    if (!this.stage.getGroup(id)) return;
    this.stage.toggleSoloGroup(id);
    this.syncStrokeVisibility();
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  reorderGroup(id: string, targetIndex: number): void {
    if (!this.stage.getGroup(id)) return;
    const before = this.stage.serialize();
    this.stage.reorderGroup(id, targetIndex);
    const after = this.stage.serialize();
    this.recordStageCommand('Reorder Group', before, after);
  }

  duplicateGroup(id: string): void {
    if (!this.stage.getGroup(id)) return;
    const beforeStage = this.stage.serialize();
    const copy = this.stage.duplicateGroup(id);
    if (!copy) return;
    const afterStage = this.stage.serialize();

    const clonedStrokes: StrokeData[] = [];
    for (const stroke of this.strokes.values()) {
      if (stroke.groupId === id) {
        const cloned = cloneStroke(stroke);
        cloned.id = this.allocateStrokeId('stroke');
        cloned.groupId = copy.id;
        clonedStrokes.push(cloned);
      }
    }
    for (const s of clonedStrokes) {
      this.addStrokeInternal(s);
    }

    this.history.pushExecuted({
      label: 'Duplicate Group',
      execute: () => {
        this.stage.hydrate(afterStage);
        for (const s of clonedStrokes) {
          this.addStrokeInternal(cloneStroke(s));
        }
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (let i = clonedStrokes.length - 1; i >= 0; i--) {
          this.removeStrokeInternal(clonedStrokes[i].id);
        }
        this.stage.hydrate(beforeStage);
        this.syncStrokeVisibility();
      },
    });
    this.syncStrokeVisibility();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  mergeGroupDown(id: string): void {
    const beforeStage = this.stage.serialize();
    const reassigned: Array<{ id: string; fromGroupId: string; toGroupId: string }> = [];
    const merged = this.stage.mergeGroupDown(id, (fromId, toId) => {
      for (const stroke of this.strokes.values()) {
        if (stroke.groupId === fromId) {
          reassigned.push({ id: stroke.id, fromGroupId: fromId, toGroupId: toId });
          stroke.groupId = toId;
        }
      }
    });
    if (!merged) return;
    const afterStage = this.stage.serialize();

    this.history.pushExecuted({
      label: 'Merge Group Down',
      execute: () => {
        for (const item of reassigned) {
          const stroke = this.strokes.get(item.id);
          if (stroke) stroke.groupId = item.toGroupId;
        }
        this.stage.hydrate(afterStage);
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (const item of reassigned) {
          const stroke = this.strokes.get(item.id);
          if (stroke) stroke.groupId = item.fromGroupId;
        }
        this.stage.hydrate(beforeStage);
        this.syncStrokeVisibility();
      },
    });
    this.syncStrokeVisibility();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteGroup(id: string): void {
    const beforeStage = this.stage.serialize();
    const removedStrokes: StrokeData[] = [];
    const groups = this.stage.getGroups();
    if (groups.length <= 1 || !this.stage.getGroup(id)) return;

    for (const stroke of this.strokes.values()) {
      if (stroke.groupId === id) {
        removedStrokes.push(cloneStroke(stroke));
      }
    }

    const deleted = this.stage.deleteGroup(id);
    if (!deleted) return;
    const afterStage = this.stage.serialize();

    for (const s of removedStrokes) {
      this.removeStrokeInternal(s.id);
    }
    this.pruneSelection();

    this.history.pushExecuted({
      label: 'Delete Group',
      execute: () => {
        for (const s of removedStrokes) {
          this.removeStrokeInternal(s.id);
        }
        this.stage.hydrate(afterStage);
        this.pruneSelection();
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.stage.hydrate(beforeStage);
        for (const s of removedStrokes) {
          this.addStrokeInternal(cloneStroke(s));
        }
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
    });
    this.syncStrokeVisibility();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  selectGroupStrokes(id: string): void {
    if (!this.stage.getGroup(id)) return;
    this.cancelActiveJoystickTransform();
    this.selectedGuideId = null;
    this.tools.selectGroup(id);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  updateEnvironment(patch: Partial<EnvironmentConfig>): void {
    this.stage.updateEnvironment(patch);
    this.applyEnvironmentToScene();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  applyEnvironmentPreset(presetId: string): void {
    this.stage.applyPreset(presetId);
    this.applyEnvironmentToScene();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setTransformMode(mode: TransformMode): void {
    this.cancelActiveGizmoDrag();
    if (this.joystickActive) {
      this.endJoystickTransform();
    }
    this.transformMode = mode;
    this.transformControls.setMode(toTransformControlsMode(mode));
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  setShowGizmo(show: boolean): void {
    this.showGizmo = show;
    if (!show) {
      this.cancelActiveGizmoDrag();
    }
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  beginJoystickTransform(): void {
    this.joystickActive = true;
    this.joystickMoveAccum = [0, 0, 0];
    this.joystickRotateAccum = [0, 0, 0];
    this.joystickScaleAccum = 1;

    if (this.selectedGuideId !== null) {
      const guide = this.guides.getGuide(this.selectedGuideId);
      if (guide) {
        this.activeGuideTransform = {
          id: guide.id,
          before: {
            position: cloneVec3(guide.position),
            rotation: cloneVec3(guide.rotation),
            scale: cloneVec3(guide.scale),
          },
        };
      } else {
        this.activeGuideTransform = null;
      }
      return;
    }

    this.activeGuideTransform = null;
    this.tools.beginTransformSession();
  }

  applyJoystickTransform(dx: number, dy: number, dz: number): void {
    if (!this.joystickActive) {
      this.beginJoystickTransform();
    }
    const safeDx = Number.isFinite(dx) ? dx : 0;
    const safeDy = Number.isFinite(dy) ? dy : 0;
    const safeDz = Number.isFinite(dz) ? dz : 0;

    let delta: Vec3;
    if (this.transformMode === 'move') {
      this.getCameraBasis(_camRight, _camUp, _camDir);
      this.joystickMoveAccum[0] += _camRight.x * safeDx + _camUp.x * safeDy + _camDir.x * safeDz;
      this.joystickMoveAccum[1] += _camRight.y * safeDx + _camUp.y * safeDy + _camDir.y * safeDz;
      this.joystickMoveAccum[2] += _camRight.z * safeDx + _camUp.z * safeDy + _camDir.z * safeDz;
      delta = cloneVec3(this.joystickMoveAccum);
    } else if (this.transformMode === 'rotate') {
      this.joystickRotateAccum[0] += safeDy;
      this.joystickRotateAccum[1] += safeDx;
      this.joystickRotateAccum[2] += safeDz;
      delta = cloneVec3(this.joystickRotateAccum);
    } else {
      const scaleExp = clamp(safeDx + safeDy + safeDz, -3, 3);
      this.joystickScaleAccum = clamp(this.joystickScaleAccum * Math.exp(scaleExp), 0.05, 20);
      delta = [this.joystickScaleAccum, this.joystickScaleAccum, this.joystickScaleAccum];
    }

    if (this.activeGuideTransform) {
      const { id, before } = this.activeGuideTransform;
      if (this.transformMode === 'move') {
        this.guides.transformGuide(
          id,
          [
            before.position[0] + delta[0],
            before.position[1] + delta[1],
            before.position[2] + delta[2],
          ],
          before.rotation,
          before.scale,
        );
      } else if (this.transformMode === 'rotate') {
        this.guides.transformGuide(
          id,
          before.position,
          [
            before.rotation[0] + delta[0],
            before.rotation[1] + delta[1],
            before.rotation[2] + delta[2],
          ],
          before.scale,
        );
      } else {
        this.guides.transformGuide(
          id,
          before.position,
          before.rotation,
          [
            before.scale[0] * delta[0],
            before.scale[1] * delta[1],
            before.scale[2] * delta[2],
          ],
        );
      }
      this.updateSelectionOverlay();
      return;
    }

    this.tools.previewTransformSelected(this.transformMode, delta);
    this.updateSelectionOverlay();
  }

  endJoystickTransform(): void {
    if (!this.joystickActive) return;
    this.joystickActive = false;

    if (this.activeGuideTransform) {
      const { id, before } = this.activeGuideTransform;
      this.activeGuideTransform = null;
      this.commitGuideTransformSession(id, before);
      return;
    }

    const changed = this.tools.commitTransformSession(`Transform Selected (${this.transformMode})`);
    if (changed) {
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
  }

  copySelected(): void {
    this.tools.copySelected();
    this.emitSnapshot();
  }

  pasteClipboard(): void {
    const pasted = this.tools.pasteClipboard();
    if (pasted.length === 0) return;
    this.selectedGuideId = null;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  duplicateSelected(): void {
    if (this.selectedGuideId !== null) {
      this.duplicateGuide(this.selectedGuideId);
      return;
    }
    const duplicated = this.tools.duplicateSelected();
    if (duplicated.length === 0) return;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteSelected(): void {
    this.cancelActiveJoystickTransform();
    if (this.selectedGuideId !== null) {
      this.deleteGuide(this.selectedGuideId);
      return;
    }
    const deleted = this.tools.deleteSelected();
    if (!deleted) return;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  clearSelection(): void {
    this.cancelActiveJoystickTransform();
    this.selectedGuideId = null;
    this.tools.clearSelection();
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  restyleSelected(patch: RestylePatch): void {
    const changed = this.tools.restyleSelected(patch);
    if (!changed) return;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  snapCamera(preset: ViewPreset): void {
    this.cameraRig.snapToView(preset);
  }

  undo(): void {
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.tools.commitEraseSession();
    if (!this.history.undo()) return;
    this.pruneSelection();
    this.syncStrokeVisibility();
    this.applyEnvironmentToScene();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  redo(): void {
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.tools.commitEraseSession();
    if (!this.history.redo()) return;
    this.pruneSelection();
    this.syncStrokeVisibility();
    this.applyEnvironmentToScene();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  exportImage(opts: Omit<ImageExportOptions, 'hideObjects'>): string {
    return exportCanvasToImage(this.renderer, this.scene, this.cameraRig.camera, {
      ...opts,
      hideObjects: [
        this.guides.root,
        this.gridHelper,
        this.mirrorGroup,
        this.overlaysRoot,
        ...(opts.transparentBackground && opts.format === 'png' ? [this.shadowPlane] : []),
      ],
    });
  }

  exportGLB(): Promise<ArrayBuffer> {
    const groupsWithEffectiveVisibility = this.stage.getGroups().map((group) => ({
      ...group,
      visible: this.stage.isGroupVisible(group.id),
    }));
    return exportSceneToGLB(
      Array.from(this.strokes.values()),
      groupsWithEffectiveVisibility,
      (id) => this.strokeMeshes.get(id),
    );
  }

  captureThumbnail(): string | null {
    if (this.disposed) return null;
    try {
      return this.exportImage({
        format: 'jpeg',
        scale: 1,
        transparentBackground: false,
        maxWidth: THUMBNAIL_MAX_WIDTH,
      });
    } catch {
      return null;
    }
  }

  serializeProject(): GuratProject {
    const stageData = this.stage.serialize();
    const guideData = this.guides.serialize();
    return {
      schemaVersion: 2,
      app: 'gurat',
      id: this.projectId,
      name: this.projectName,
      updatedAt: Date.now(),
      activeGroupId: stageData.activeGroupId,
      activeGuideId: guideData.activeGuideId,
      activeCanvasId: null,
      defaultPlaneMode: guideData.defaultPlaneMode,
      guideLock: guideData.guideLock,
      isolateGuide: guideData.isolate,
      camera: this.cameraRig.getState(),
      environment: stageData.environment,
      mirror: this.tools.getMirror(),
      groups: stageData.groups,
      guides: guideData.guides,
      canvases: [],
      fills: [],
      bookmarks: [],
      lights: [],
      strokes: Array.from(this.strokes.values(), cloneStroke),
    };
  }

  hydrateProject(project: GuratProject): void {
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.tools.commitEraseSession();
    this.isDrawingGuide = false;
    this.selectedGuideId = null;
    this.tools.clearClipboard();
    this.tools.clearSelection();
    this.history.clear();

    for (const id of Array.from(this.strokeMeshes.keys())) {
      this.removeStrokeInternal(id);
    }
    this.strokes.clear();

    this.projectId = project.id;
    this.projectName = project.name;
    this.stage.hydrate({
      groups: project.groups,
      activeGroupId: project.activeGroupId,
      environment: project.environment,
    });
    this.guides.hydrate({
      guides: project.guides,
      activeGuideId: project.activeGuideId,
      defaultPlaneMode: project.defaultPlaneMode,
      guideLock: project.guideLock,
      isolate: project.isolateGuide,
    });
    this.cameraRig.setState(project.camera);
    this.tools.setMirror(project.mirror);

    for (const stroke of project.strokes) {
      this.addStrokeInternal(cloneStroke(stroke));
    }

    this.syncStrokeVisibility();
    this.applyEnvironmentToScene();
    this.applyMirrorVisual();
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.onWindowBlur);
    }
    this.renderer.domElement.removeEventListener('pointercancel', this.onCanvasPointerCancel);
    this.cancelActiveGizmoDrag();
    this.transformControls.removeEventListener('dragging-changed', this.onGizmoDraggingChanged);
    this.transformControls.removeEventListener('objectChange', this.onGizmoObjectChange);
    this.transformControls.detach();
    this.transformControls.dispose();
    this.overlaysRoot.remove(this.transformControlsHelper, this.gizmoProxy);

    this.input.detach();

    for (const mesh of this.strokeMeshes.values()) {
      this.strokesRoot.remove(mesh);
      mesh.geometry.dispose();
    }
    this.strokeMeshes.clear();
    this.strokes.clear();

    this.primaryPreviewBuffer.dispose();
    this.mirrorPreviewBuffer.dispose();
    this.guidePreviewGeo.dispose();
    this.guidePreviewMat.dispose();

    this.selectionBoxGeo.dispose();
    this.selectionEdgesGeo.dispose();
    this.selectionEdgesMat.dispose();
    this.selectionTintMat.dispose();

    this.shadowPlaneGeo.dispose();
    this.shadowPlaneMat.dispose();

    this.gridHelper.geometry.dispose();
    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const mat of gridMats) {
      mat.dispose();
    }

    this.mirrorFillGeo.dispose();
    this.mirrorFillMat.dispose();
    this.mirrorBorderGeo.dispose();
    this.mirrorBorderMat.dispose();

    this.guides.dispose();
    this.materialFactory.dispose();
    this.textureFactory.dispose();
    this.events.clear();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  private handleDrawStart(sample: DrawPointerSample): void {
    if (this.disposed) return;
    this.events.emit('strokeStart', undefined);

    if (this.isDrawingGuide) {
      this.beginGuideDraw(sample);
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.beginStrokeDraw(sample);
    } else if (tool === 'shape') {
      this.beginShapeDraw(sample);
    } else if (tool === 'erase' || tool === 'vacuum') {
      this.tools.beginEraseSession();
      this.applyEraseOrVacuum(sample, tool);
    } else if (tool === 'select') {
      this.handleSelectAt(sample);
    }
  }

  private handleDrawMove(sample: DrawPointerSample): void {
    if (this.disposed) return;

    if (this.isDrawingGuide) {
      this.moveGuideDraw(sample);
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.moveStrokeDraw(sample);
    } else if (tool === 'shape') {
      this.moveShapeDraw(sample);
    } else if (tool === 'erase' || tool === 'vacuum') {
      this.applyEraseOrVacuum(sample, tool);
    }
  }

  private handleDrawEnd(sample: DrawPointerSample): void {
    if (this.disposed) return;

    if (this.isDrawingGuide) {
      this.endGuideDraw();
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.endStrokeDraw();
    } else if (tool === 'shape') {
      this.endShapeDraw(sample);
    } else if (tool === 'erase' || tool === 'vacuum') {
      if (this.tools.commitEraseSession()) {
        this.emitSnapshot();
      }
    }
  }

  private beginGuideDraw(sample: DrawPointerSample): void {
    this.stabilizer.reset();
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    this.activeGuidePlaneAnchor.copy(this.cameraRig.getTarget());
    this.cameraRig.camera.getWorldDirection(_camDir).normalize();
    this.activeGuideViewDir = [_camDir.x, _camDir.y, _camDir.z];
    this.activeGuidePlaneNormal.copy(_camDir).negate();

    const hit = this.raycastViewPlane(filtered.x, filtered.y);
    if (!hit) return;

    this.activeGuideCurve = [hit];
    this.updateGuidePreviewLine();
  }

  private moveGuideDraw(sample: DrawPointerSample): void {
    if (this.activeGuideCurve.length === 0) return;
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const hit = this.raycastViewPlane(filtered.x, filtered.y);
    if (!hit) return;

    const prev = this.activeGuideCurve[this.activeGuideCurve.length - 1];
    if (Math.hypot(hit[0] - prev[0], hit[1] - prev[1], hit[2] - prev[2]) < GUIDE_SAMPLE_MIN_DIST) {
      return;
    }
    if (this.activeGuideCurve.length < MAX_GUIDE_PREVIEW_POINTS) {
      this.activeGuideCurve.push(hit);
      this.updateGuidePreviewLine();
    }
  }

  private endGuideDraw(): void {
    const curve = this.activeGuideCurve;
    const viewDir = this.activeGuideViewDir;
    this.activeGuideCurve = [];
    this.guidePreviewLine.visible = false;
    this.guidePreviewGeo.setDrawRange(0, 0);

    if (curve.length >= 2) {
      const before = this.guides.serialize();
      const created = this.guides.createExtrudedGuide(curve, viewDir);
      const after = this.guides.serialize();
      this.selectedGuideId = created.id;
      this.tools.clearSelection();

      this.history.pushExecuted({
        label: 'Draw 3D Guide',
        execute: () => {
          this.restoreGuideSnapshot(after);
          this.selectedGuideId = created.id;
          this.updateSelectionOverlay();
        },
        undo: () => {
          this.restoreGuideSnapshot(before);
          if (this.selectedGuideId === created.id) {
            this.selectedGuideId = null;
          }
          this.updateSelectionOverlay();
        },
      });
      this.isDrawingGuide = false;
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
  }

  private beginStrokeDraw(sample: DrawPointerSample): void {
    if (!this.stage.isGroupEditable(this.stage.getActiveGroupId())) return;
    this.stabilizer.reset();
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const ray = this.sampleToRay(filtered.x, filtered.y);
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      false,
      null,
    );
    if (!hit) return;

    this.prevDrawSample = sample;
    this.activeStrokeStartedOnGuideId = hit.guideId;

    const strokeId = this.allocateStrokeId('stroke');
    const pressure = this.computePressure(sample, null);
    this.activeStroke = {
      id: strokeId,
      groupId: this.stage.getActiveGroupId(),
      guideId: hit.guideId,
      brushId: this.brushId,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points: [
        {
          position: cloneVec3(hit.position),
          normal: cloneVec3(hit.normal),
          pressure,
          tilt: [sample.tiltX / 90, sample.tiltY / 90],
          t: 0,
        },
      ],
    };

    this.updatePreviewStroke(this.activeStroke);
  }

  private moveStrokeDraw(sample: DrawPointerSample): void {
    if (!this.activeStroke) return;
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const ray = this.sampleToRay(filtered.x, filtered.y);
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      true,
      this.activeStrokeStartedOnGuideId,
    );
    if (!hit) return;

    const pts = this.activeStroke.points;
    const last = pts[pts.length - 1];
    const minSpacing = Math.max(0.004, this.brushSize * 0.15);
    const dist = Math.hypot(
      hit.position[0] - last.position[0],
      hit.position[1] - last.position[1],
      hit.position[2] - last.position[2],
    );
    if (dist < minSpacing) return;

    const pressure = this.computePressure(sample, this.prevDrawSample);
    this.prevDrawSample = sample;
    pts.push({
      position: cloneVec3(hit.position),
      normal: cloneVec3(hit.normal),
      pressure,
      tilt: [sample.tiltX / 90, sample.tiltY / 90],
      t: 1,
    });
    recomputeArcLengthT(pts);
    this.updatePreviewStroke(this.activeStroke);
  }

  private endStrokeDraw(): void {
    const stroke = this.activeStroke;
    this.activeStroke = null;
    this.activeStrokeStartedOnGuideId = null;
    this.prevDrawSample = null;
    this.hideStrokePreviews();

    if (!stroke || stroke.points.length === 0) return;
    recomputeArcLengthT(stroke.points);
    this.tools.commitDrawnStroke(stroke);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private beginShapeDraw(sample: DrawPointerSample): void {
    if (!this.stage.isGroupEditable(this.stage.getActiveGroupId())) return;
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      false,
      null,
    );
    if (!hit) return;
    this.shapeStartHit = hit;
    this.shapeCurrentHit = hit;
    this.updateShapePreview();
  }

  private moveShapeDraw(sample: DrawPointerSample): void {
    if (!this.shapeStartHit) return;
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      true,
      this.shapeStartHit.guideId,
    );
    if (!hit) return;
    this.shapeCurrentHit = hit;
    this.updateShapePreview();
  }

  private endShapeDraw(sample: DrawPointerSample): void {
    const start = this.shapeStartHit;
    const end = this.shapeCurrentHit;
    this.shapeStartHit = null;
    this.shapeCurrentHit = null;
    this.hideStrokePreviews();

    if (!start || !end) return;
    const points = this.buildShapePoints(start, end);
    if (points.length < 2) return;

    const stroke: StrokeData = {
      id: this.allocateStrokeId('stroke'),
      groupId: this.stage.getActiveGroupId(),
      guideId: start.guideId,
      brushId: this.brushId,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points: points.map((pt) => ({
        ...pt,
        tilt: [sample.tiltX / 90, sample.tiltY / 90],
      })),
    };
    this.tools.commitDrawnStroke(stroke);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private buildShapePoints(start: GuideHit, end: GuideHit): StrokePoint[] {
    const camPos = this.cameraRig.camera.position;
    const projectPoint =
      start.guideId !== null
        ? (worldPt: Vec3): { position: Vec3; normal: Vec3 } | null => {
            const dir = new THREE.Vector3(
              worldPt[0] - camPos.x,
              worldPt[1] - camPos.y,
              worldPt[2] - camPos.z,
            );
            if (dir.lengthSq() < 1e-10) return null;
            const hit = this.guides.raycastSurface(
              new THREE.Ray(camPos, dir.normalize()),
              this.cameraRig.camera,
              this.cameraRig.getTarget(),
              true,
              start.guideId,
            );
            return hit ? { position: hit.position, normal: hit.normal } : null;
          }
        : undefined;

    return generateShapeStrokePoints(
      this.tools.getShapeKind(),
      start.position,
      end.position,
      start.normal,
      projectPoint,
    );
  }

  private updateShapePreview(): void {
    if (!this.shapeStartHit || !this.shapeCurrentHit) return;
    const points = this.buildShapePoints(this.shapeStartHit, this.shapeCurrentHit);
    if (points.length === 0) return;

    const previewStroke: StrokeData = {
      id: '__preview-shape__',
      groupId: this.stage.getActiveGroupId(),
      guideId: this.shapeStartHit.guideId,
      brushId: this.brushId,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points,
    };
    this.updatePreviewStroke(previewStroke);
  }

  private applyEraseOrVacuum(sample: DrawPointerSample, tool: 'erase' | 'vacuum'): void {
    const resolved = this.resolveEraseHit(sample);
    if (!resolved) return;
    const baseRadius = Math.max(this.brushSize * 1.8, 0.12);
    const effectiveRadius =
      resolved.hitStroke !== null
        ? Math.max(baseRadius, resolved.hitStroke.size * 1.25)
        : baseRadius;
    const changed =
      tool === 'erase'
        ? this.tools.applyEraseAt(resolved.worldPt, effectiveRadius)
        : this.tools.applyVacuumAt(resolved.worldPt, effectiveRadius);

    if (changed) {
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
  }

  private resolveEraseHit(
    sample: DrawPointerSample,
  ): { worldPt: Vec3; hitStroke: StrokeData | null } | null {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const strokeHit = this.pickAccessibleStrokeMesh(ray);
    if (strokeHit) {
      const hitId = strokeHit.object.userData.strokeId as string | undefined;
      const hitStroke = hitId ? this.strokes.get(hitId) ?? null : null;
      return {
        worldPt: [strokeHit.point.x, strokeHit.point.y, strokeHit.point.z],
        hitStroke,
      };
    }

    const fallback = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      false,
      null,
    );
    return fallback ? { worldPt: fallback.position, hitStroke: null } : null;
  }

  private handleSelectAt(sample: DrawPointerSample): void {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const strokeHit = this.pickAccessibleStrokeMesh(ray);

    if (strokeHit) {
      const hitId = strokeHit.object.userData.strokeId as string | undefined;
      if (hitId) {
        this.selectedGuideId = null;
        if (sample.shiftKey) {
          const current = this.tools.getSelection();
          if (current.includes(hitId)) {
            this.tools.setSelection(current.filter((id) => id !== hitId));
          } else {
            this.tools.selectStrokesInList([hitId], true);
          }
        } else {
          this.tools.setSelection([hitId]);
        }
        this.updateSelectionOverlay();
        this.emitSnapshot();
        return;
      }
    }

    const hitGuideId = this.guides.pickGuideAtRay(ray);
    if (hitGuideId !== null) {
      this.tools.clearSelection();
      this.selectedGuideId = hitGuideId;
      this.guides.setActiveGuide(hitGuideId);
      this.updateSelectionOverlay();
      this.emitSnapshot();
      return;
    }

    if (!sample.shiftKey) {
      this.selectedGuideId = null;
      this.tools.clearSelection();
      this.updateSelectionOverlay();
      this.emitSnapshot();
    }
  }

  private pickAccessibleStrokeMesh(ray: THREE.Ray): THREE.Intersection<THREE.Object3D> | null {
    const targets: THREE.Mesh[] = [];
    for (const [id, mesh] of this.strokeMeshes) {
      if (!mesh.visible) continue;
      const stroke = this.strokes.get(id);
      if (!stroke) continue;
      if (!this.stage.isGroupEditable(stroke.groupId)) continue;
      if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) continue;
      targets.push(mesh);
    }
    if (targets.length === 0) return null;

    _raycaster.ray.copy(ray);
    const hits = _raycaster.intersectObjects(targets, false);
    return hits.length > 0 ? hits[0] : null;
  }

  private sampleToRay(clientX: number, clientY: number): THREE.Ray {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const w = rect.width > 0 ? rect.width : 1;
    const h = rect.height > 0 ? rect.height : 1;
    _ndc.x = ((clientX - rect.left) / w) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / h) * 2 + 1;
    _raycaster.setFromCamera(_ndc, this.cameraRig.camera);
    return _raycaster.ray.clone();
  }

  private raycastViewPlane(clientX: number, clientY: number): Vec3 | null {
    const ray = this.sampleToRay(clientX, clientY);
    _plane.setFromNormalAndCoplanarPoint(this.activeGuidePlaneNormal, this.activeGuidePlaneAnchor);
    if (!ray.intersectPlane(_plane, _planeHit)) {
      return null;
    }
    return [_planeHit.x, _planeHit.y, _planeHit.z];
  }

  private computePressure(sample: DrawPointerSample, prev: DrawPointerSample | null): number {
    if (!this.pressureEnabled) {
      return 1;
    }
    if (sample.pointerType === 'pen' && sample.pressure > 0) {
      return clamp(sample.pressure, 0.05, 1);
    }
    if (!prev) {
      return 0.75;
    }
    const dtSec = Math.max((sample.timestamp - prev.timestamp) / 1000, 1 / 240);
    const speedPxPerSec = Math.hypot(sample.clientX - prev.clientX, sample.clientY - prev.clientY) / dtSec;
    return this.stabilizer.computeVelocityPressure(speedPxPerSec, 0.25, 1.0);
  }

  private updatePreviewStroke(stroke: StrokeData): void {
    const preset = getBrushPreset(stroke.brushId);
    this.primaryPreviewMat = this.syncMaterialInstance(
      this.primaryPreviewMat,
      stroke.material,
      preset.grainTextureId,
    );
    this.primaryPreviewMesh.material = this.primaryPreviewMat;
    this.primaryPreviewBuffer.update(stroke, preset);
    this.primaryPreviewMesh.visible = true;

    const mirror = this.tools.getMirror();
    if (mirror.enabled) {
      const mirrored = createMirroredStroke(stroke, mirror, '__preview-mirror__');
      this.mirrorPreviewMat = this.syncMaterialInstance(
        this.mirrorPreviewMat,
        mirrored.material,
        preset.grainTextureId,
      );
      this.mirrorPreviewMesh.material = this.mirrorPreviewMat;
      this.mirrorPreviewBuffer.update(mirrored, preset);
      this.mirrorPreviewMesh.visible = true;
    } else {
      this.mirrorPreviewMesh.visible = false;
      this.mirrorPreviewBuffer.reset();
    }
  }

  private hideStrokePreviews(): void {
    this.primaryPreviewMesh.visible = false;
    this.primaryPreviewBuffer.reset();
    this.mirrorPreviewMesh.visible = false;
    this.mirrorPreviewBuffer.reset();
  }

  private updateGuidePreviewLine(): void {
    const count = Math.min(this.activeGuideCurve.length, MAX_GUIDE_PREVIEW_POINTS);
    for (let i = 0; i < count; i++) {
      const pt = this.activeGuideCurve[i];
      const o = i * 3;
      this.guidePreviewPositions[o] = pt[0];
      this.guidePreviewPositions[o + 1] = pt[1];
      this.guidePreviewPositions[o + 2] = pt[2];
    }
    const attr = this.guidePreviewGeo.getAttribute('position') as THREE.BufferAttribute;
    attr.clearUpdateRanges();
    if (count > 0) {
      attr.addUpdateRange(0, count * 3);
    }
    attr.needsUpdate = true;
    this.guidePreviewGeo.setDrawRange(0, count);
    this.guidePreviewLine.visible = count >= 2;
  }

  private handleGizmoDraggingChanged(dragging: boolean): void {
    if (this.disposed) return;

    if (dragging) {
      this.gizmoDragging = true;
      this.input.setExternalDragActive(true);
      this.gizmoDragStartPos.copy(this.gizmoProxy.position);
      this.gizmoDragStartQuat.copy(this.gizmoProxy.quaternion);
      this.gizmoDragStartScale.copy(this.gizmoProxy.scale);

      if (this.selectedGuideId !== null) {
        const guide = this.guides.getGuide(this.selectedGuideId);
        this.gizmoDragGuideStart = guide
          ? {
              id: guide.id,
              before: {
                position: cloneVec3(guide.position),
                rotation: cloneVec3(guide.rotation),
                scale: cloneVec3(guide.scale),
              },
            }
          : null;
      } else {
        this.gizmoDragGuideStart = null;
        this.tools.beginTransformSession();
      }
      return;
    }

    if (!this.gizmoDragging) return;
    this.gizmoDragging = false;
    this.input.setExternalDragActive(false);

    if (this.gizmoDragGuideStart) {
      const { id, before } = this.gizmoDragGuideStart;
      this.gizmoDragGuideStart = null;
      this.commitGuideTransformSession(id, before);
    } else if (this.tools.commitTransformSession(`Transform Selected (${this.transformMode})`)) {
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
    this.updateSelectionOverlay();
  }

  private handleGizmoObjectChange(): void {
    if (this.disposed || !this.gizmoDragging) return;

    const startPos = this.gizmoDragStartPos;
    const startPivot: Vec3 = [startPos.x, startPos.y, startPos.z];

    let delta: Vec3;
    let deltaQuat: THREE.Quaternion | null = null;
    if (this.transformMode === 'move') {
      delta = [
        this.gizmoProxy.position.x - startPos.x,
        this.gizmoProxy.position.y - startPos.y,
        this.gizmoProxy.position.z - startPos.z,
      ];
    } else if (this.transformMode === 'rotate') {
      _gizmoQuatInv.copy(this.gizmoDragStartQuat).invert();
      deltaQuat = _gizmoDeltaQuat.copy(this.gizmoProxy.quaternion).multiply(_gizmoQuatInv);
      _gizmoEuler.setFromQuaternion(deltaQuat, 'XYZ');
      delta = [_gizmoEuler.x, _gizmoEuler.y, _gizmoEuler.z];
    } else {
      delta = [
        safeGizmoScale(this.gizmoProxy.scale.x / (this.gizmoDragStartScale.x || 1)),
        safeGizmoScale(this.gizmoProxy.scale.y / (this.gizmoDragStartScale.y || 1)),
        safeGizmoScale(this.gizmoProxy.scale.z / (this.gizmoDragStartScale.z || 1)),
      ];
    }

    if (this.gizmoDragGuideStart) {
      const { id, before } = this.gizmoDragGuideStart;
      if (this.transformMode === 'move') {
        this.guides.transformGuide(
          id,
          [
            before.position[0] + delta[0],
            before.position[1] + delta[1],
            before.position[2] + delta[2],
          ],
          before.rotation,
          before.scale,
        );
      } else if (this.transformMode === 'rotate' && deltaQuat) {
        _euler.set(before.rotation[0], before.rotation[1], before.rotation[2], 'XYZ');
        _baseQuat.setFromEuler(_euler);
        _eulerQuat.copy(deltaQuat).multiply(_baseQuat);
        _euler.setFromQuaternion(_eulerQuat, 'XYZ');
        this.guides.transformGuide(
          id,
          before.position,
          [_euler.x, _euler.y, _euler.z],
          before.scale,
        );
      } else {
        this.guides.transformGuide(
          id,
          before.position,
          before.rotation,
          [
            before.scale[0] * delta[0],
            before.scale[1] * delta[1],
            before.scale[2] * delta[2],
          ],
        );
      }
      this.updateSelectionOverlay();
      return;
    }

    this.tools.previewTransformSelected(this.transformMode, delta, startPivot);
    this.updateSelectionOverlay();
  }

  private commitGuideTransformSession(
    id: string,
    before: ActiveGuideTransformSession['before'],
  ): void {
    const current = this.guides.getGuide(id);
    if (!current) return;

    const after = {
      position: cloneVec3(current.position),
      rotation: cloneVec3(current.rotation),
      scale: cloneVec3(current.scale),
    };
    const changed =
      !vec3Close(before.position, after.position) ||
      !vec3Close(before.rotation, after.rotation) ||
      !vec3Close(before.scale, after.scale);

    if (changed) {
      this.history.pushExecuted({
        label: `Transform Guide (${this.transformMode})`,
        execute: () => {
          this.guides.transformGuide(id, after.position, after.rotation, after.scale);
          this.updateSelectionOverlay();
        },
        undo: () => {
          this.guides.transformGuide(id, before.position, before.rotation, before.scale);
          this.updateSelectionOverlay();
        },
      });
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
  }

  private handleWindowBlur(): void {
    if (this.disposed) return;
    if (this.cancelActiveGizmoDrag()) {
      this.updateSelectionOverlay();
    }
  }

  private handleCanvasPointerCancel(): void {
    if (this.disposed) return;
    if (this.cancelActiveGizmoDrag()) {
      this.updateSelectionOverlay();
    }
  }

  private cancelActiveGizmoDrag(): boolean {
    if (!this.gizmoDragging && !this.transformControls.dragging) {
      return false;
    }

    const wasEngineDragging = this.gizmoDragging;
    this.gizmoDragging = false;
    this.input.setExternalDragActive(false);

    if (this.gizmoDragGuideStart) {
      const { id, before } = this.gizmoDragGuideStart;
      this.gizmoDragGuideStart = null;
      if (this.guides.getGuide(id)) {
        this.guides.transformGuide(id, before.position, before.rotation, before.scale);
      }
    } else if (wasEngineDragging) {
      this.tools.cancelTransformSession();
    }

    // Reset before disabling/pointerUp so TransformControls.reset() restores the proxy cleanly.
    if (this.transformControls.object !== undefined && this.transformControls.enabled) {
      this.transformControls.reset();
    }
    this.transformControls.pointerUp(null);
    return true;
  }

  private cancelActiveJoystickTransform(): void {
    this.cancelActiveGizmoDrag();
    if (this.activeGuideTransform) {
      const { id, before } = this.activeGuideTransform;
      this.activeGuideTransform = null;
      if (this.guides.getGuide(id)) {
        this.guides.transformGuide(id, before.position, before.rotation, before.scale);
      }
    }
    this.joystickActive = false;
    this.joystickMoveAccum = [0, 0, 0];
    this.joystickRotateAccum = [0, 0, 0];
    this.joystickScaleAccum = 1;
    this.tools.cancelTransformSession();
  }

  private cancelTransientDrawings(): void {
    this.activeStroke = null;
    this.activeStrokeStartedOnGuideId = null;
    this.prevDrawSample = null;
    this.shapeStartHit = null;
    this.shapeCurrentHit = null;
    this.activeGuideCurve = [];
    this.guidePreviewLine.visible = false;
    this.guidePreviewGeo.setDrawRange(0, 0);
    this.hideStrokePreviews();
  }

  private addStrokeInternal(stroke: StrokeData): void {
    this.removeStrokeInternal(stroke.id);
    const cloned = cloneStroke(stroke);
    this.strokes.set(cloned.id, cloned);

    const preset = getBrushPreset(cloned.brushId);
    const geometry = buildStrokeGeometry(cloned, preset);
    const material = this.materialFactory.createMaterial(cloned.material, preset.grainTextureId);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = cloned.id;
    mesh.userData.strokeId = cloned.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.visible = this.stage.isGroupVisible(cloned.groupId);

    this.strokeMeshes.set(cloned.id, mesh);
    this.strokesRoot.add(mesh);
  }

  private removeStrokeInternal(id: string): void {
    this.strokes.delete(id);
    const mesh = this.strokeMeshes.get(id);
    if (!mesh) return;
    this.strokesRoot.remove(mesh);
    mesh.geometry.dispose();
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) this.materialFactory.releaseMaterial(m);
    } else {
      this.materialFactory.releaseMaterial(mat);
    }
    this.strokeMeshes.delete(id);
  }

  private replaceStrokeInternal(stroke: StrokeData): void {
    const existingMesh = this.strokeMeshes.get(stroke.id);
    if (!existingMesh) {
      this.addStrokeInternal(stroke);
      return;
    }

    const cloned = cloneStroke(stroke);
    this.strokes.set(cloned.id, cloned);

    const preset = getBrushPreset(cloned.brushId);
    const nextGeo = buildStrokeGeometry(cloned, preset);
    existingMesh.geometry.dispose();
    existingMesh.geometry = nextGeo;

    const currentMat = existingMesh.material as THREE.Material;
    existingMesh.material = this.syncMaterialInstance(
      currentMat,
      cloned.material,
      preset.grainTextureId,
    );
    existingMesh.visible = this.stage.isGroupVisible(cloned.groupId);
  }

  private syncMaterialInstance(
    current: THREE.Material,
    config: StrokeMaterialConfig,
    grainId: GrainTextureId,
  ): THREE.Material {
    if (
      current.userData.guratMode !== config.mode ||
      current.userData.guratGrainId !== grainId
    ) {
      const next = this.materialFactory.createMaterial(config, grainId);
      this.materialFactory.releaseMaterial(current);
      return next;
    }
    this.materialFactory.updateMaterial(current, config);
    return current;
  }

  private syncStrokeVisibility(): void {
    for (const [id, mesh] of this.strokeMeshes) {
      const stroke = this.strokes.get(id);
      mesh.visible = stroke ? this.stage.isGroupVisible(stroke.groupId) : false;
    }
  }

  private applyEnvironmentToScene(): void {
    const env = this.stage.getEnvironment();
    this.scene.background = new THREE.Color(env.backgroundColor);

    this.gridHelper.visible = env.showGrid;
    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const mat of gridMats) {
      mat.opacity = env.gridOpacity;
    }

    const cosElev = Math.cos(env.lightElevation);
    this.keyLight.position.set(
      KEY_LIGHT_DISTANCE * cosElev * Math.sin(env.lightAzimuth),
      KEY_LIGHT_DISTANCE * Math.sin(env.lightElevation),
      KEY_LIGHT_DISTANCE * cosElev * Math.cos(env.lightAzimuth),
    );
    this.keyLight.castShadow = env.shadowsEnabled;
    this.renderer.shadowMap.enabled = env.shadowsEnabled;
    this.shadowPlane.visible = env.shadowsEnabled;
  }

  private applyMirrorVisual(): void {
    const mirror = this.tools.getMirror();
    this.mirrorGroup.visible = mirror.enabled;
    this.mirrorGroup.position.set(mirror.position[0], mirror.position[1], mirror.position[2]);
    buildAxisNormalQuat(mirror.axis, _baseQuat);
    _euler.set(mirror.rotation[0], mirror.rotation[1], mirror.rotation[2], 'XYZ');
    _eulerQuat.setFromEuler(_euler);
    this.mirrorGroup.quaternion.copy(_eulerQuat).multiply(_baseQuat);
  }

  private updateSelectionOverlay(): void {
    _box.makeEmpty();
    let hasBounds = false;

    if (this.selectedGuideId !== null) {
      const mesh = this.guides.getGuideMesh(this.selectedGuideId);
      if (mesh && mesh.visible) {
        mesh.updateMatrixWorld(true);
        _itemBox.setFromObject(mesh);
        if (!_itemBox.isEmpty()) {
          _box.union(_itemBox);
          hasBounds = true;
        }
      }
    } else {
      for (const id of this.tools.getSelection()) {
        const mesh = this.strokeMeshes.get(id);
        if (!mesh || !mesh.visible) continue;
        mesh.updateMatrixWorld(true);
        _itemBox.setFromObject(mesh);
        if (!_itemBox.isEmpty()) {
          _box.union(_itemBox);
          hasBounds = true;
        }
      }
    }

    if (!hasBounds) {
      this.cancelActiveGizmoDrag();
      this.selectionOverlay.visible = false;
      this.transformControls.enabled = false;
      if (this.transformControls.object !== undefined) {
        this.transformControls.detach();
      }
      return;
    }

    _box.getCenter(_boxCenter);
    _box.getSize(_boxSize);
    const pad = 0.08;
    const sx = Math.max(_boxSize.x + pad * 2, 0.12);
    const sy = Math.max(_boxSize.y + pad * 2, 0.12);
    const sz = Math.max(_boxSize.z + pad * 2, 0.12);

    this.selectionBoxLines.position.copy(_boxCenter);
    this.selectionBoxLines.scale.set(sx, sy, sz);
    this.selectionBoxTint.position.copy(_boxCenter);
    this.selectionBoxTint.scale.set(sx, sy, sz);

    if (this.showGizmo) {
      this.transformControls.setMode(toTransformControlsMode(this.transformMode));
      if (!this.gizmoDragging) {
        this.gizmoProxy.position.copy(_boxCenter);
        this.gizmoProxy.quaternion.identity();
        this.gizmoProxy.scale.set(1, 1, 1);
      }
      this.transformControls.enabled = true;
      if (this.transformControls.object !== this.gizmoProxy) {
        this.transformControls.attach(this.gizmoProxy);
      }
    } else {
      this.cancelActiveGizmoDrag();
      this.transformControls.enabled = false;
      if (this.transformControls.object !== undefined) {
        this.transformControls.detach();
      }
    }
    this.selectionOverlay.visible = true;
  }

  private pruneSelection(): void {
    if (this.selectedGuideId !== null && !this.guides.getGuide(this.selectedGuideId)) {
      this.selectedGuideId = null;
    }
    const current = this.tools.getSelection();
    const valid = current.filter((id) => this.strokes.has(id));
    if (valid.length !== current.length) {
      this.tools.setSelection(valid);
    }
  }

  private restoreGuideSnapshot(snapshot: ReturnType<GuideManager['serialize']>): void {
    // Preserve live toggle settings (defaultPlaneMode/guideLock/isolate) when undoing/redoing guide geometry ops.
    this.guides.hydrate({
      guides: snapshot.guides,
      activeGuideId: snapshot.activeGuideId,
      defaultPlaneMode: this.guides.getDefaultPlaneMode(),
      guideLock: this.guides.isGuideLockEnabled(),
      isolate: this.guides.isIsolateEnabled(),
    });
  }

  private recordStageCommand(
    label: string,
    before: ReturnType<StageManager['serialize']>,
    after: ReturnType<StageManager['serialize']>,
  ): void {
    this.history.pushExecuted({
      label,
      execute: () => {
        this.stage.hydrate(after);
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.stage.hydrate(before);
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private getCameraBasis(right: THREE.Vector3, up: THREE.Vector3, forward: THREE.Vector3): void {
    this.cameraRig.camera.updateMatrixWorld();
    this.cameraRig.camera.getWorldDirection(forward).normalize();
    right.crossVectors(forward, _yAxis);
    if (right.lengthSq() < 1e-10) {
      right.set(1, 0, 0);
    } else {
      right.normalize();
    }
    up.crossVectors(right, forward).normalize();
  }

  private allocateStrokeId(prefix: string): string {
    let candidate = `${prefix}-${this.strokeIdSeq++}`;
    while (this.strokes.has(candidate)) {
      candidate = `${prefix}-${this.strokeIdSeq++}`;
    }
    return candidate;
  }

  private emitSnapshot(): void {
    this.events.emit('snapshot', this.getSnapshot());
  }

  private handleResize(width: number, height: number): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.cameraRig.resize(width, height);
    this.renderer.setSize(width, height, false);
  }

  private startLoop(): void {
    this.lastFrameTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (nowMs: number): void => {
      if (this.disposed) return;
      const dtSec = Math.max(0, (nowMs - this.lastFrameTimeMs) / 1000);
      this.lastFrameTimeMs = nowMs;
      this.cameraRig.update(dtSec);
      this.renderer.render(this.scene, this.cameraRig.camera);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }
}

function vec3Close(a: Vec3, b: Vec3, eps = 1e-7): boolean {
  return (
    Math.abs(a[0] - b[0]) <= eps &&
    Math.abs(a[1] - b[1]) <= eps &&
    Math.abs(a[2] - b[2]) <= eps
  );
}
