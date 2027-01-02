import { StudioController, type StudioId } from './StudioController';
import { PenDraft } from '../vector/PenDraft';
import { pencilPath, recoverPath, samplePath, type VectorNode } from '../vector/VectorPath';
import { PixelBrush, splitPaint, validatePaintRecord } from '../pixel/PixelBrush';
import { PlaneLayers } from '../pixel/PlaneLayers';
import { editNode, splitPath, midpointDistance, splitCoordinates, type NodeAction } from '../vector/PathOperations';
import type { PixelTool } from '../pixel/PixelTools';
import * as THREE from 'three';
import {
  TransformControls,
  type TransformControlsMode,
} from 'three/examples/jsm/controls/TransformControls.js';
import {
  TimelineManager,
  clampFrameHold,
  computePopulatedFrames,
  evaluateFrameVisibility,
  expandAnimationPlaybackFrames,
  getFrameHold,
  normalizeFrameHolds,
} from '../animation/TimelineManager';
import {
  collectMotionActiveFrames,
  createDefaultMotionKeyframe,
  createDefaultMotionTrack,
  evaluateMotionTrackAtFrame,
  removeMotionKeyframe,
  upsertMotionKeyframe,
  type EvaluatedMotionPose,
} from '../animation/MotionTrackEvaluator';
import {
  AudioTrackManager,
  loadAudioTrackFile,
  sanitizeAudioTrack,
} from '../animation/AudioTrackManager';
import {
  getBrushDimensionSupport,
  getBrushNativeDimension,
} from '../brushes/BrushDimension';
import { getBrushPreset, type BrushPreset } from '../brushes/BrushPresets';
import { brushRegistry } from '../brushes/BrushRegistry';
import {
  BrushTextureFactory,
  isValidCustomTipDataUrl,
} from '../brushes/BrushTextureFactory';
import {
  DynamicStrokeBuffer,
  buildStrokeGeometry,
  hasBrushColorDynamics,
} from '../brushes/StrokeGeometryBuilder';
import {
  StrokeMaterialFactory,
  type LayerCompositingModifiers,
} from '../brushes/StrokeMaterialFactory';
import {
  BookmarkSequencer,
  type PlaybackSpeed,
} from '../camera/BookmarkSequencer';
import { CanvasPlaneManager, type HingeEdgePreset } from '../canvases/CanvasPlaneManager';
import {
  buildFillGeometry,
  computeCoplanarFillLayerMap,
  computePlaneBasis,
  createPortalFrameArtwork,
  isPointInFillPolygon,
  projectWorldPointsToPlane2D,
  raycastFillPolygon,
} from '../fills/FillGeometryBuilder';
import {
  extractCandidatePlanesFromStrokes,
  fitPlaneFromStroke,
  isEquivalentFillRegion,
  projectStrokesToPlanar2D,
  solvePlanarRegionFill,
  type CandidateFillPlane,
  type RegionFillFailureReason,
} from '../fills/RegionFillSolver';
import { GuideManager, type GuideHit } from '../guides/GuideManager';
import {
  loadReferenceImageFile,
  loadReferenceModelFile,
  type LoadedReferenceMesh,
} from '../guides/ReferenceLoader';
import { exportGuideGeometryToObj } from '../../storage/GuideTemplateSerializer';
import {
  createDefaultAdaptiveInputSettings,
  evaluateAdaptivePressure,
  sanitizeAdaptiveInputSettings,
  type ActiveInputDevice,
  type AdaptiveInputSettings,
} from '../input/AdaptivePressureEngine';
import { StrokeStabilizer } from '../input/StrokeStabilizer';
import {
  UniversalInputManager,
  type DrawPointerSample,
} from '../input/UniversalInputManager';
import { LightManager } from '../rendering/LightManager';
import { PostProcessingPipeline } from '../rendering/PostProcessingPipeline';
import {
  applyLineBoilToStrokePoints,
  computeBuildOnDrawCount,
} from '../stage/ModifierMath';
import { StageManager } from '../stage/StageManager';
import { generateShapeStrokePoints } from '../tools/DrawShapeMath';
import {
  deformStrokeAroundHandle,
  sampleCurveControlHandles,
} from '../tools/CurveEditMath';
import type { LiquifyMode } from '../tools/LiquifyMath';
import {
  clampRadialCount,
  createMirroredStroke,
  createRadialSymmetryStrokes,
} from '../tools/MirrorMath';
import {
  ToolController,
  type RestylePatch,
  type TransformMode,
} from '../tools/ToolController';
import {
  isWorldPolylineInMarquee,
  type SelectionMarqueeOverlay,
  type SelectMarqueeMode,
} from '../tools/SelectionMarquee';
import {
  CameraRig,
  fovToFocalLengthMm,
  type CameraQuaternion,
  type ViewPreset,
} from './CameraRig';
import { CommandHistory } from './CommandHistory';
import { EventBus } from './EventBus';
import { CollabPresenceOverlay } from '../collab/CollabPresenceOverlay';
import type {
  CollabCursorPayload,
  CollabPeerPresence,
  CollabProjectedBadge,
  CollabScenePatch,
  StudioOperation,
  StudioOperationKind,
} from '../collab/CollabProtocol';
import { deserializeGuratProject } from '../../storage/GuratSerializer';
import {
  encodeRgbaToPngBytes,
  exportOpenRasterOra,
  exportSceneToSvg,
  readPngDimensions,
  type ImportedArtworkLayer,
  type OraExportLayer,
} from '../../storage/ArtworkInterop';
import {
  exportSceneToOBJPackage,
  type ObjExportPackage,
} from '../export/ObjExporter';
import {
  exportCanvasToImage,
  exportSceneToGLB,
  type ExtraExportMesh,
  type ImageExportOptions,
} from '../export/SceneExporter';
import {
  recordCanvasVideo,
  type VideoExportOptions,
} from '../export/VideoExporter';
import {
  sampleHexFromImageDataUrl,
  sampleHexFromTextureAtUv,
  validateImageDataUrl,
} from '../utils/ImagePixelSampler';
import {
  calibrateFromTwoPoints,
  computeNetArea,
  createDefaultMeasurementConfig,
  type CalibrationResult,
  type NetAreaResult,
} from '../measurement/MeasurementEngine';
import {
  BUILT_IN_STENCILS,
  applyDrawingAssist2D,
  buildDrawingGuideSegments2D,
  buildLinearArrayOffsets,
  buildStencilWorldPolylines,
  createDefaultDrawingGuideConfig,
} from '../guides/DrawingGuideEngine';
import { buildParametricVolumeGeometry } from '../modeling/ParametricVolumeEngine';
import {
  STARTER_ASSET_DEFINITIONS,
  buildAssetDefinitionGeometry,
  createAssetInstance,
  unlinkAssetInstance,
} from '../assets/AssetLibrary';
import {
  CanvasMeasureController,
  type CanvasMeasureMode,
  type CanvasMeasureState,
} from '../tools/CanvasMeasureController';
import {
  VolumePushPullController,
  type VolumePushPullState,
} from '../modeling/VolumePushPullController';
import {
  AssetPlacementController,
  type AssetPlacementState,
} from '../assets/AssetPlacementController';
import {
  applySmoothEndSnapTransition,
  computeStrokeAnchorWorldPoint,
  findScreenSpaceStrokeSnap,
  getSnapRadiusPxForPointer,
  sanitizeSmartSnapConfig,
  type ScreenSpaceSnapMatch,
  type ScreenSpaceSnapStroke,
  type SnapPointerKind,
} from '../tools/StrokeSnapEngine';
import type { RevisionNote } from '../../storage/PrivateStudioStore';
import {
  createDefaultAnimationConfig,
  createDefaultDepthAnchorState,
  createDefaultMaterial,
  createDefaultProject,
  createDefaultRadialSymmetry,
  createDefaultSmartSnapConfig,
  type AnimationConfig,
  type AnimationFps,
  type AssetDefinitionData,
  type AssetInstanceData,
  type AudioMarkerData,
  type AudioTrackData,
  type CameraBookmark,
  type CameraProjection,
  type CameraState,
  type CanvasLayerGroupData,
  type CanvasPlaneData,
  type CustomBrushDefinition,
  type DefaultPlaneMode,
  type DepthAnchorMode,
  type DepthAnchorState,
  type DimensionAnnotationData,
  type DrawingGuideConfig,
  type EnvironmentConfig,
  type ExtrudedVolumeData,
  type ExtrudedVolumeOpening,
  type FillPolygonData,
  type FillTextureConfig,
  type GrainTextureId,
  type GroupData,
  type GroupModifiers,
  type GuideData,
  type GuratProject,
  type MeasurementConfig,
  type MeasurementUnit,
  type MirrorPlaneConfig,
  type MotionKeyframe,
  type MotionTrackData,
  type NavigationMode,
  type PrimitiveKind,
  type RadialSymmetryConfig,
  type ReferenceSwatchItem,
  type ReferenceSwatchKind,
  type SceneLightData,
  type ShapeKind,
  type SmartSnapConfig,
  type SnapHoverPreview,
  type StencilInstanceData,
  type StoryboardShotData,
  type BrushDimensionMode,
  type StrokeData,
  type StrokeMaterialConfig,
  type StrokePoint,
  type ToolId,
  type Vec3,
} from './types';

export type {
  CanvasMeasureMode,
  CanvasMeasureState,
  VolumePushPullState,
  AssetPlacementState,
};

export interface EngineSnapshot {
  projectId: string;
  projectName: string;
  activeTool: ToolId;
  activeStudio?: StudioId;
  pixelTool?: PixelTool;
  vectorNodeIndex?: number;
  pickingPixelSource?: boolean;
  pixelSelectedOnly?: boolean;
  pixelVolume?: boolean;
  pixelPlane?: boolean;
  penNodeCount?: number;
  shapeKind: ShapeKind;
  brushId: string;
  brushDimensionMode: BrushDimensionMode;
  brushSize: number;
  brushOpacity: number;
  stabilization: number;
  pressureEnabled: boolean;
  material: StrokeMaterialConfig;
  mirror: MirrorPlaneConfig;
  radialSymmetry: RadialSymmetryConfig;
  animation: AnimationConfig;
  isPlayingAnimation: boolean;
  performRecordingGroupId: string | null;
  populatedFrames: number[];
  editingCurveStrokeId: string | null;
  cameraProjection: CameraProjection;
  snapToEndpoint: boolean;
  smartSnap: SmartSnapConfig;
  depthAnchor: DepthAnchorState;
  groups: GroupData[];
  activeGroupId: string;
  soloGroupId: string | null;
  environment: EnvironmentConfig;
  guides: GuideData[];
  activeGuideId: string | null;
  canvases: CanvasPlaneData[];
  activeCanvasId: string | null;
  planeFocusActive?: boolean;
  selectedCanvasId: string | null;
  selectedFillIds: string[];
  lights: SceneLightData[];
  selectedLightId: string | null;
  liquifyMode: LiquifyMode;
  liquifyRadius: number;
  liquifyStrength: number;
  bookmarks: CameraBookmark[];
  activeBookmarkIndex: number;
  isPlayingBookmarks: boolean;
  bookmarkSpeed: PlaybackSpeed;
  focalLengthMm: number;
  contextFadeEnabled: boolean;
  defaultPlaneMode: DefaultPlaneMode;
  guideLock: boolean;
  isolateGuide: boolean;
  isDrawingGuide: boolean;
  selectedStrokeIds: string[];
  selectedGuideId: string | null;
  selectDragMode: SelectMarqueeMode;
  transformMode: TransformMode;
  showGizmo: boolean;
  clipboardCount: number;
  navigationMode: NavigationMode;
  touchOrbitMode: boolean;
  stylusDetected: boolean;
  activeInputDevice: ActiveInputDevice;
  adaptiveInputSettings: AdaptiveInputSettings;
  canUndo: boolean;
  canRedo: boolean;
  strokeCount: number;
  fillCount: number;
  customBrushes: CustomBrushDefinition[];
  activeFillTexture: FillTextureConfig | null;
  activeEditFillId: string | null;
  activeEditFillTexture: FillTextureConfig | null;
  activeEditFillAreaLabel: string | null;
  referenceSwatches: ReferenceSwatchItem[];
  traceModeActive: boolean;
  measurement: MeasurementConfig;
  annotations: DimensionAnnotationData[];
  drawingGuides: DrawingGuideConfig;
  stencils: StencilInstanceData[];
  volumes: ExtrudedVolumeData[];
  assetDefinitions: AssetDefinitionData[];
  assetInstances: AssetInstanceData[];
  storyboardShots: StoryboardShotData[];
  audioMarkers: AudioMarkerData[];
  maskPaintLayerKey: string | null;
  hasLastTransform: boolean;
  measureState: CanvasMeasureState;
  pushPullState: VolumePushPullState;
  assetPlacementState: AssetPlacementState;
  readOnlyViewerMode: boolean;
}

export type GuratEngineEvents = {
  snapshot: EngineSnapshot;
  strokeStart: undefined;
  mutated: undefined;
  toast: { message: string };
  cameraChange: CameraQuaternion;
  selectionMarquee: SelectionMarqueeOverlay | null;
  snapPreview: SnapHoverPreview | null;
  collabLiveStroke: StrokeData | null;
  collabStrokeUpsert: StrokeData;
  collabStrokeDelete: string;
  collabFillUpsert: FillPolygonData;
  collabFillDelete: string;
  collabScenePatch: CollabScenePatch;
  collabStudioOp: { kind: StudioOperationKind; targetId: string; payload: unknown };
  collabCursorMove: CollabCursorPayload;
  collabBadges: CollabProjectedBadge[];
  localCameraManualMove: undefined;
};

interface SelectionSnapshot {
  lightId: string | null;
  canvasId: string | null;
  guideId: string | null;
  strokeIds: string[];
  fillIds: string[];
}

const DEFAULT_BRUSH_ID = 'technical-pen';
const DEFAULT_STABILIZATION = 0.25;
const DEFAULT_LIQUIFY_MODE: LiquifyMode = 'push';
const DEFAULT_LIQUIFY_RADIUS = 0.75;
const MIN_LIQUIFY_RADIUS = 0.15;
const MAX_LIQUIFY_RADIUS = 3.0;
const DEFAULT_LIQUIFY_STRENGTH = 0.55;
const MIN_LIQUIFY_STRENGTH = 0.05;
const MAX_LIQUIFY_STRENGTH = 1.0;
const LIGHT_PICK_BOX_HALF = 0.32;
const LIGHT_SPAWN_HEIGHT = 2.5;
const MAX_GUIDE_PREVIEW_POINTS = 2048;
const GUIDE_SAMPLE_MIN_DIST = 0.04;
const KEY_LIGHT_DISTANCE = 14;
const THUMBNAIL_MAX_WIDTH = 320;
const BOOKMARK_THUMB_MAX_WIDTH = 160;
const MIRROR_PLANE_SIZE = 8;
const PARALLEL_CANVAS_OFFSET = 1.0;

const _ndc = new THREE.Vector2();
const _raycaster = new THREE.Raycaster();
const _camDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _plane = new THREE.Plane();
const _planeHit = new THREE.Vector3();
const _fillPlane = new THREE.Plane();
const _fillHit = new THREE.Vector3();
const _fillNormal = new THREE.Vector3();
const _fillAnchor = new THREE.Vector3();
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

function toArtworkFileSlug(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return slug.length > 0 ? slug : 'gurat-sketch';
}

function decodePngDataUrlToBytes(dataUrl: string): Uint8Array | null {
  if (typeof dataUrl !== 'string') return null;
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  try {
    const bin = atob(match[1]);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return readPngDimensions(out) ? out : null;
  } catch {
    return null;
  }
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

function cloneFillTexture(tex: FillTextureConfig): FillTextureConfig {
  return {
    imageDataUrl: tex.imageDataUrl,
    ...(tex.name !== undefined ? { name: tex.name } : {}),
    fit: tex.fit === 'stretch' ? 'stretch' : 'tile',
    scale: Number.isFinite(tex.scale) ? Math.max(0.1, Math.min(10, tex.scale)) : 1,
    rotation: Number.isFinite(tex.rotation) ? tex.rotation : 0,
    offset: [
      Number.isFinite(tex.offset[0]) ? Math.max(-10, Math.min(10, tex.offset[0])) : 0,
      Number.isFinite(tex.offset[1]) ? Math.max(-10, Math.min(10, tex.offset[1])) : 0,
    ],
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
      ? { holes: fill.holes.map((h) => h.map(([u, v]) => [u, v] as [number, number])) }
      : {}),
    material: { ...fill.material },
    ...(fill.texture ? { texture: cloneFillTexture(fill.texture) } : {}),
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
    brushDimensionMode: getBrushNativeDimension(defaultBrush),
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
    radialSymmetry: createDefaultRadialSymmetry(),
    animation: createDefaultAnimationConfig(),
    isPlayingAnimation: false,
    performRecordingGroupId: null,
    populatedFrames: [],
    editingCurveStrokeId: null,
    cameraProjection: 'perspective',
    snapToEndpoint: false,
    smartSnap: createDefaultSmartSnapConfig(),
    depthAnchor: createDefaultDepthAnchorState(),
    groups: project.groups.map((g) => ({ ...g })),
    activeGroupId: project.activeGroupId,
    soloGroupId: null,
    environment: { ...project.environment },
    guides: [],
    activeGuideId: project.activeGuideId,
    canvases: [],
    activeCanvasId: null,
    selectedCanvasId: null,
    selectedFillIds: [],
    lights: [],
    selectedLightId: null,
    liquifyMode: DEFAULT_LIQUIFY_MODE,
    liquifyRadius: DEFAULT_LIQUIFY_RADIUS,
    liquifyStrength: DEFAULT_LIQUIFY_STRENGTH,
    bookmarks: [],
    activeBookmarkIndex: -1,
    isPlayingBookmarks: false,
    bookmarkSpeed: 1,
    focalLengthMm: fovToFocalLengthMm(project.camera.fov),
    contextFadeEnabled: project.environment.contextFadeEnabled,
    defaultPlaneMode: project.defaultPlaneMode,
    guideLock: project.guideLock,
    isolateGuide: project.isolateGuide,
    isDrawingGuide: false,
    selectedStrokeIds: [],
    selectedGuideId: null,
    selectDragMode: 'lasso',
    transformMode: 'move',
    showGizmo: false,
    clipboardCount: 0,
    navigationMode: 'mouse',
    touchOrbitMode: false,
    stylusDetected: false,
    activeInputDevice: 'mouse',
    adaptiveInputSettings: createDefaultAdaptiveInputSettings(),
    canUndo: false,
    canRedo: false,
    strokeCount: 0,
    fillCount: 0,
    customBrushes: brushRegistry.getUserBrushes(),
    activeFillTexture: null,
    activeEditFillId: null,
    activeEditFillTexture: null,
    activeEditFillAreaLabel: null,
    referenceSwatches: [],
    traceModeActive: false,
    measurement: createDefaultMeasurementConfig(),
    annotations: [],
    drawingGuides: createDefaultDrawingGuideConfig(),
    stencils: [],
    volumes: [],
    assetDefinitions: [...STARTER_ASSET_DEFINITIONS],
    assetInstances: [],
    storyboardShots: [],
    audioMarkers: [],
    maskPaintLayerKey: null,
    hasLastTransform: false,
    measureState: {
      mode: 'none',
      points: [],
      hoverPoint: null,
      worldDistance: 0,
      totalMeters: null,
      awaitingInput: false,
      segmentMeters: [],
      segmentLabels: [],
      totalLabel: null,
      hasRoundingMismatch: false,
    },
    pushPullState: {
      active: false,
      volumeId: null,
      volumeName: '',
      baseHeightMeters: 0,
      previewHeightMeters: 0,
      wallThicknessMeters: 0,
    },
    assetPlacementState: {
      active: false,
      definitionId: null,
      assetName: '',
      widthMeters: 0,
      depthMeters: 0,
      heightMeters: 0,
      position: [0, 0, 0],
      rotationYRad: 0,
    },
    readOnlyViewerMode: false,
  };
}

interface ActiveTransformTargetSession {
  id: string;
  before: {
    position: Vec3;
    rotation: Vec3;
    scale: Vec3;
  };
}

interface ActiveLightTransformSession {
  id: string;
  beforePos: Vec3;
  beforeTarget?: Vec3;
}

interface FillDrawSurface {
  kind: 'canvas' | 'world';
  canvasId: string | null;
  canvasLayerId: string | null;
  guideId: string | null;
  origin: Vec3;
  normal: Vec3;
  tangent: Vec3;
}

export class GuratEngine {
  readonly events = new EventBus<GuratEngineEvents>();

  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly cameraRig: CameraRig;
  private readonly postProcessing: PostProcessingPipeline;
  private readonly bookmarks = new BookmarkSequencer();
  private readonly timeline = new TimelineManager();
  private readonly audio = new AudioTrackManager();
  private performRecordingGroupId: string | null = null;
  private performMode: 'translate' | 'shake' | 'rotate' = 'translate';
  private performBeforeAnim: AnimationConfig | null = null;
  private performRecordedFrames = 0;
  private performLivePose: EvaluatedMotionPose | null = null;
  private readonly history = new CommandHistory(100);
  private readonly stage = new StageManager();
  private readonly guides = new GuideManager();
  private readonly canvases = new CanvasPlaneManager();
  private readonly lights = new LightManager();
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
  private readonly outlineMeshes = new Map<string, THREE.Mesh>();
  private readonly boiledStrokeTicks = new Map<string, number>();
  private boilClockSec = 0;

  private readonly fillsRoot = new THREE.Group();
  private readonly fills = new Map<string, FillPolygonData>();
  private readonly fillMeshes = new Map<string, THREE.Mesh>();

  private readonly overlaysRoot = new THREE.Group();
  private readonly collabPresence = new CollabPresenceOverlay(48);
  private readonly remoteLiveStrokeMeshes = new Map<
    string,
    {
      buffer: DynamicStrokeBuffer;
      mesh: THREE.Mesh;
      material: THREE.Material;
      stroke: StrokeData;
      strokeId: string;
      brushId: string;
      canvasId: string | null;
      canvasLayerId: string | null;
    }
  >();
  private lastRemoteUpsertSnapshotMs = 0;
  private isApplyingRemoteOp = false;
  private isHydratingProject = false;
  private readOnlyViewerMode = false;
  private isFollowingRemoteCamera = false;
  private hadCollabBadges = false;
  private lastCollabBadgeSignature = '';
  private lastCollabCursorPos: Vec3 = [0, 0, 0];
  private readonly primaryPreviewBuffer = new DynamicStrokeBuffer();
  private readonly mirrorPreviewBuffer = new DynamicStrokeBuffer();
  private readonly primaryPreviewMesh: THREE.Mesh;
  private readonly mirrorPreviewMesh: THREE.Mesh;
  private primaryPreviewMat: THREE.Material;
  private mirrorPreviewMat: THREE.Material;
  private readonly radialPreviewBuffers: DynamicStrokeBuffer[] = [];
  private readonly radialPreviewMeshes: THREE.Mesh[] = [];
  private radialPreviewMat: THREE.Material;
  private readonly radialOverlayGroup = new THREE.Group();
  private readonly snapIndicatorGeo: THREE.RingGeometry;
  private readonly snapIndicatorMat: THREE.MeshBasicMaterial;
  private readonly snapIndicatorMesh: THREE.Mesh;
  private readonly depthAnchorRingGeo: THREE.RingGeometry;
  private readonly depthAnchorRingMat: THREE.MeshBasicMaterial;
  private readonly depthAnchorRingMesh: THREE.Mesh;
  private readonly curveHandlesGroup = new THREE.Group();
  private readonly tangentLines = new THREE.LineSegments(
    new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color: 0x2563eb, depthTest: false, depthWrite: false }),
  );
  private readonly curveHandleGeo: THREE.SphereGeometry;
  private readonly curveHandleMat: THREE.MeshBasicMaterial;
  private readonly curveHandleActiveMat: THREE.MeshBasicMaterial;
  private readonly curveHandleMeshes: THREE.Mesh[] = [];
  private curveHandleIndices: number[] = [];

  private fillPreviewGeo: THREE.BufferGeometry | null = null;
  private fillPreviewMat: THREE.Material | null = null;
  private readonly fillPreviewMesh: THREE.Mesh;
  private readonly fillCloseLineGeo = new THREE.BufferGeometry();
  private readonly fillCloseLineMat: THREE.LineDashedMaterial;
  private readonly fillCloseLine: THREE.Line;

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
  private readonly liquifyCursorGeo: THREE.SphereGeometry;
  private readonly liquifyCursorMat: THREE.MeshBasicMaterial;
  private readonly liquifyCursorMesh: THREE.Mesh;
  private readonly activeAxisPlaneGrid: THREE.GridHelper;
  private readonly gizmoProxy = new THREE.Object3D();
  private readonly transformControls: TransformControls;
  private readonly transformControlsHelper: THREE.Object3D;

  private projectId = 'default';
  private comic?: GuratProject['comic'];
  private projectName = 'Untitled Sketch';
  private brushId = DEFAULT_BRUSH_ID;
  private brushDimensionMode: BrushDimensionMode = getBrushNativeDimension(
    getBrushPreset(DEFAULT_BRUSH_ID),
  );
  private brushSize: number;
  private brushOpacity: number;
  private pressureEnabled = true;
  private material: StrokeMaterialConfig;
  private isDrawingGuide = false;
  private selectedGuideId: string | null = null;
  private selectedCanvasId: string | null = null;
  private selectedLightId: string | null = null;
  private liquifyMode: LiquifyMode = DEFAULT_LIQUIFY_MODE;
  private liquifyRadius = DEFAULT_LIQUIFY_RADIUS;
  private liquifyStrength = DEFAULT_LIQUIFY_STRENGTH;
  private selectDragMode: SelectMarqueeMode = 'lasso';
  private selectDragStartSample: DrawPointerSample | null = null;
  private selectDragPoints: Array<[number, number]> = [];
  private selectDragMoved = false;
  private liquifyActive = false;
  private liquifyLastPoint: Vec3 | null = null;
  private liquifyPlaneAnchor = new THREE.Vector3();
  private liquifyPlaneNormal = new THREE.Vector3(0, 0, 1);
  private hadTransientBookmarkEnv = false;
  private hadTransientBookmarkHinges = false;
  private videoRecordingActive = false;
  private shaderClockSec = 0;
  private transformMode: TransformMode = 'move';
  private showGizmo = false;
  private stylusDetected = false;
  private activeInputDevice: ActiveInputDevice = 'mouse';
  private adaptiveInputSettings: AdaptiveInputSettings = createDefaultAdaptiveInputSettings();
  private lastSmoothedPressure = 0.75;
  private previousToolBeforeEyedropper: ToolId | null = null;
  private activeFillTexture: FillTextureConfig | null = null;
  private activeEditFillId: string | null = null;
  private referenceSwatches: ReferenceSwatchItem[] = [];
  private swatchIdSeq = 1;
  private traceModeState: {
    active: boolean;
    prevCamera: CameraState;
    prevProjection: CameraProjection;
    guideId: string;
    canvasId: string;
  } | null = null;
  private measurementConfig: MeasurementConfig = createDefaultMeasurementConfig();
  private dimensionAnnotations: DimensionAnnotationData[] = [];
  private readonly canvasMeasure = new CanvasMeasureController();
  private readonly volumePushPull = new VolumePushPullController();
  private readonly assetPlacement = new AssetPlacementController();
  private drawingGuideConfig: DrawingGuideConfig = createDefaultDrawingGuideConfig();
  private stencilInstances: StencilInstanceData[] = [];
  private extrudedVolumes: ExtrudedVolumeData[] = [];
  private assetDefinitions: AssetDefinitionData[] = [...STARTER_ASSET_DEFINITIONS];
  private assetInstances: AssetInstanceData[] = [];
  private storyboardShots: StoryboardShotData[] = [];
  private audioMarkers: AudioMarkerData[] = [];
  private maskPaintLayerKey: string | null = null;
  private lastTransformRecord: { mode: TransformMode; delta: Vec3 } | null = null;
  private studioRoot = new THREE.Group();
  private editingCurveStrokeId: string | null = null;
  private vectorNodeIndex = 0;
  private snapToEndpoint = false;
  private smartSnap: SmartSnapConfig = createDefaultSmartSnapConfig();
  private depthAnchor: DepthAnchorState = createDefaultDepthAnchorState();
  private activeStrokeStartScreen: { x: number; y: number } | null = null;
  private activeStrokePointerType: SnapPointerKind = 'mouse';
  private pendingEndSnap: ScreenSpaceSnapMatch | null = null;
  private lastCommittedStrokeId: string | null = null;
  private lastSnapPreviewKey = '';
  private lastHoverSnapTimeMs = 0;
  private pendingModifierSnapshots = new Map<string, GroupModifiers | null>();
  private curveDragState: {
    strokeId: string;
    handleIndex: number;
    handleMeshIndex: number;
    control?: 'incoming' | 'outgoing';
    beforeStroke: StrokeData;
    startWorld: THREE.Vector3;
    planeNormal: THREE.Vector3;
    canvasInvMatrix: THREE.Matrix4 | null;
  } | null = null;

  private strokeIdSeq = 1;
  private fillIdSeq = 1;
  private suppressActiveDrawUntilEnd = false;
  private studioSample: DrawPointerSample | null = null;
  private penDraft: PenDraft | null = null;
  private readonly pixelBrush = new PixelBrush();
  private pixelTool: PixelTool = 'smudge';
  private pickingPixelSource = false;
  private pixelSelectedOnly = false;
  private pixelVolume = false;
  private pixelPlane = false;
  private readonly planeLayers = new PlaneLayers();
  private paintingPixels = false;
  private penDragStart: DrawPointerSample | null = null;
  private readonly studio = new StudioController(
    () => {
      if (this.penDraft) {
        this.emitToast('Finish or cancel the open path first.');
        return false;
      }
      if (this.assetPlacement?.getState().active || this.volumePushPull?.getState().active ||
          (this.canvasMeasure && this.canvasMeasure.getState().mode !== 'none')) {
        this.emitToast('Finish the current operation or press Escape first.');
        return false;
      }
      if (this.studioSample) {
        const sample = this.studioSample;
        this.studioSample = null;
        this.handleDrawEnd(sample);
        this.suppressActiveDrawUntilEnd = true;
      }
      return true;
    },
    tool => this.setTool(tool),
  );
  private activeStroke: StrokeData | null = null;
  private activeStrokeStartedOnGuideId: string | null = null;
  private activeStrokeCanvasId: string | null = null;
  private activeStrokePlaneAnchor: THREE.Vector3 | null = null;
  private prevDrawSample: DrawPointerSample | null = null;

  private shapeStartHit: GuideHit | null = null;
  private shapeCurrentHit: GuideHit | null = null;
  private shapeCanvasId: string | null = null;
  private shapeCanvasLayerId: string | null = null;
  private shapePlaneAnchor: THREE.Vector3 | null = null;

  private fillStartSurface: FillDrawSurface | null = null;
  private fillWorldPoints: Vec3[] = [];
  private fillStartClient: [number, number] | null = null;
  private fillIsDragging = false;
  private fillStartRay: THREE.Ray | null = null;

  private activeGuideCurve: Vec3[] = [];
  private activeGuideViewDir: Vec3 = [0, 0, -1];
  private activeGuidePlaneAnchor = new THREE.Vector3();
  private activeGuidePlaneNormal = new THREE.Vector3(0, 0, 1);

  private joystickActive = false;
  private joystickMoveAccum: Vec3 = [0, 0, 0];
  private joystickRotateAccum: Vec3 = [0, 0, 0];
  private joystickScaleAccum = 1;
  private activeGuideTransform: ActiveTransformTargetSession | null = null;
  private activeCanvasTransform: ActiveTransformTargetSession | null = null;
  private activeLightTransform: ActiveLightTransformSession | null = null;
  private gizmoDragging = false;
  private readonly gizmoDragStartPos = new THREE.Vector3();
  private readonly gizmoDragStartQuat = new THREE.Quaternion();
  private readonly gizmoDragStartScale = new THREE.Vector3(1, 1, 1);
  private gizmoDragGuideStart: ActiveTransformTargetSession | null = null;
  private gizmoDragCanvasStart: ActiveTransformTargetSession | null = null;
  private gizmoDragLightStart: ActiveLightTransformSession | null = null;

  private readonly onGizmoDraggingChanged = (event: { value: unknown }): void =>
    this.handleGizmoDraggingChanged(Boolean(event.value));
  private readonly onGizmoObjectChange = (): void => this.handleGizmoObjectChange();
  private readonly onWindowBlur = (): void => this.handleWindowBlur();
  private readonly onCanvasPointerCancel = (): void => this.handleCanvasPointerCancel();
  private readonly onLiquifyPointerMove = (e: PointerEvent): void => this.handleLiquifyPointerMove(e);
  private readonly onLiquifyPointerLeave = (): void => this.handleLiquifyPointerLeave();
  private readonly onOverlayPointerMove = (e: PointerEvent): void => this.handleOverlayPointerMove(e);

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private lastFrameTimeMs = 0;
  private lastEmittedCamQuat: CameraQuaternion = [NaN, NaN, NaN, NaN];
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
      stencil: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    container.appendChild(this.renderer.domElement);

    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      width,
      height,
      this.renderer.getPixelRatio(),
    );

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

    // Soft shadow-catching ground plane (depthWrite: false so transparent 3D strokes below y = 0 are never occluded)
    this.shadowPlaneGeo = new THREE.PlaneGeometry(60, 60);
    this.shadowPlaneMat = new THREE.ShadowMaterial({ opacity: 0.14, depthWrite: false });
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

    this.studioRoot.name = 'gurat-studio-root';
    this.scene.add(this.studioRoot);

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

    // Stroke meshes, fill meshes, 2.5D canvases, 3D guides & placeable scene lights
    this.strokesRoot.name = 'gurat-strokes';
    this.fillsRoot.name = 'gurat-fills';
    this.scene.add(this.strokesRoot);
    this.scene.add(this.fillsRoot);
    this.scene.add(this.canvases.root);
    this.scene.add(this.guides.root);
    this.scene.add(this.lights.root);

    // Live preview overlays (hidden during exports)
    this.overlaysRoot.name = 'gurat-overlays';
    this.primaryPreviewMat = this.materialFactory.createMaterial(
      this.material,
      defaultBrush.grainTextureId,
      defaultBrush.customTipDataUrl,
      true,
      undefined,
      defaultBrush.shaderFx,
      defaultBrush.shaderSpeed,
    );
    this.mirrorPreviewMat = this.materialFactory.createMaterial(
      this.material,
      defaultBrush.grainTextureId,
      defaultBrush.customTipDataUrl,
      true,
      undefined,
      defaultBrush.shaderFx,
      defaultBrush.shaderSpeed,
    );
    this.radialPreviewMat = this.materialFactory.createMaterial(
      this.material,
      defaultBrush.grainTextureId,
      defaultBrush.customTipDataUrl,
      true,
      undefined,
      defaultBrush.shaderFx,
      defaultBrush.shaderSpeed,
    );
    this.radialOverlayGroup.name = 'gurat-radial-symmetry-overlay';
    this.radialOverlayGroup.visible = false;
    this.snapIndicatorGeo = new THREE.RingGeometry(0.08, 0.115, 24);
    this.snapIndicatorMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    });
    this.snapIndicatorMesh = new THREE.Mesh(this.snapIndicatorGeo, this.snapIndicatorMat);
    this.snapIndicatorMesh.name = 'gurat-endpoint-snap-indicator';
    this.snapIndicatorMesh.visible = false;
    this.snapIndicatorMesh.renderOrder = 23;
    this.depthAnchorRingGeo = new THREE.RingGeometry(0.11, 0.145, 32);
    this.depthAnchorRingMat = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
    });
    this.depthAnchorRingMesh = new THREE.Mesh(this.depthAnchorRingGeo, this.depthAnchorRingMat);
    this.depthAnchorRingMesh.name = 'gurat-depth-anchor-ring';
    this.depthAnchorRingMesh.visible = false;
    this.depthAnchorRingMesh.renderOrder = 22;
    this.curveHandlesGroup.name = 'gurat-curve-edit-handles';
    this.curveHandlesGroup.visible = false;
    this.curveHandleGeo = new THREE.SphereGeometry(0.06, 12, 10);
    this.curveHandleMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      depthTest: false,
      depthWrite: false,
    });
    this.curveHandleActiveMat = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      depthTest: false,
      depthWrite: false,
    });
    this.primaryPreviewMesh = new THREE.Mesh(this.primaryPreviewBuffer.geometry, this.primaryPreviewMat);
    this.primaryPreviewMesh.visible = false;
    this.primaryPreviewMesh.frustumCulled = false;
    this.mirrorPreviewMesh = new THREE.Mesh(this.mirrorPreviewBuffer.geometry, this.mirrorPreviewMat);
    this.mirrorPreviewMesh.visible = false;
    this.mirrorPreviewMesh.frustumCulled = false;

    this.fillPreviewGeo = new THREE.BufferGeometry();
    this.fillPreviewMat = this.materialFactory.createFillMaterial({
      ...this.material,
      opacity: Math.max(0.25, this.material.opacity * 0.55),
    });
    this.fillPreviewMesh = new THREE.Mesh(this.fillPreviewGeo, this.fillPreviewMat);
    this.fillPreviewMesh.visible = false;
    this.fillPreviewMesh.frustumCulled = false;

    this.fillCloseLineMat = new THREE.LineDashedMaterial({
      color: 0x2563eb,
      dashSize: 0.08,
      gapSize: 0.05,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    this.fillCloseLine = new THREE.Line(this.fillCloseLineGeo, this.fillCloseLineMat);
    this.fillCloseLine.visible = false;
    this.fillCloseLine.frustumCulled = false;
    this.fillCloseLine.renderOrder = 22;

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

    // Translucent 3D brush sphere cursor for Liquify mode (hidden in exports).
    this.liquifyCursorGeo = new THREE.SphereGeometry(1, 20, 14);
    this.liquifyCursorMat = new THREE.MeshBasicMaterial({
      color: 0x3b82f6,
      wireframe: true,
      transparent: true,
      opacity: 0.35,
      depthTest: false,
      depthWrite: false,
    });
    this.liquifyCursorMesh = new THREE.Mesh(this.liquifyCursorGeo, this.liquifyCursorMat);
    this.liquifyCursorMesh.name = 'gurat-liquify-cursor';
    this.liquifyCursorMesh.scale.setScalar(this.liquifyRadius);
    this.liquifyCursorMesh.visible = false;
    this.liquifyCursorMesh.renderOrder = 21;

    this.activeAxisPlaneGrid = new THREE.GridHelper(12, 12, 0x2563eb, 0x94a3b8);
    this.activeAxisPlaneGrid.name = 'gurat-active-axis-plane-grid';
    this.activeAxisPlaneGrid.visible = false;
    const axisGridMats = Array.isArray(this.activeAxisPlaneGrid.material)
      ? this.activeAxisPlaneGrid.material
      : [this.activeAxisPlaneGrid.material];
    for (const mat of axisGridMats) {
      mat.transparent = true;
      mat.opacity = 0.24;
      mat.depthWrite = false;
    }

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
    this.renderer.domElement.addEventListener('pointermove', this.onLiquifyPointerMove);
    this.renderer.domElement.addEventListener('pointerleave', this.onLiquifyPointerLeave);
    this.renderer.domElement.addEventListener('pointermove', this.onOverlayPointerMove);
    if (typeof window !== 'undefined') {
      window.addEventListener('blur', this.onWindowBlur);
    }
    this.transformControlsHelper = this.transformControls.getHelper();
    this.transformControlsHelper.name = 'gurat-transform-controls';

    this.canvasMeasure.setMeasurement(this.measurementConfig);

    this.overlaysRoot.add(
      this.primaryPreviewMesh,
      this.mirrorPreviewMesh,
      this.radialOverlayGroup,
      this.snapIndicatorMesh,
      this.depthAnchorRingMesh,
      this.curveHandlesGroup,
      this.fillPreviewMesh,
      this.fillCloseLine,
      this.guidePreviewLine,
      this.selectionOverlay,
      this.liquifyCursorMesh,
      this.activeAxisPlaneGrid,
      this.gizmoProxy,
      this.transformControlsHelper,
      this.canvasMeasure.root,
      this.volumePushPull.root,
      this.assetPlacement.root,
      this.collabPresence.root,
    );
    this.scene.add(this.overlaysRoot);

    this.tools = new ToolController({
      history: this.history,
      stage: this.stage,
      guides: this.guides,
      canvases: this.canvases,
      getStrokes: () => this.strokes,
      addStroke: (stroke) => this.addStrokeInternal(stroke),
      removeStroke: (id) => this.removeStrokeInternal(id),
      replaceStroke: (stroke) => this.replaceStrokeInternal(stroke),
      getFills: () => this.fills,
      addFill: (fill) => this.addFillInternal(fill),
      removeFill: (id) => this.removeFillInternal(id),
      replaceFill: (fill) => this.replaceFillInternal(fill),
      isFrameEditable: (frameIndex) =>
        evaluateFrameVisibility(frameIndex, this.timeline.getConfig(), false).editable,
    });

    this.input = new UniversalInputManager(this.renderer.domElement, {
      onDrawStart: (sample) => this.handleDrawStart(sample),
      onDrawMove: (sample) => this.handleDrawMove(sample),
      onDrawEnd: (sample) => this.handleDrawEnd(sample),
      onOrbit: (dx, dy) => {
        this.interruptBookmarksPlayback();
        this.cameraRig.orbit(dx, dy);
        if (!this.isFollowingRemoteCamera) {
          this.events.emit('localCameraManualMove', undefined);
          this.emitCollabCursorMove();
        }
      },
      onPan: (dx, dy) => {
        this.interruptBookmarksPlayback();
        this.cameraRig.pan(dx, dy);
        if (!this.isFollowingRemoteCamera) {
          this.events.emit('localCameraManualMove', undefined);
          this.emitCollabCursorMove();
        }
      },
      onZoom: (delta) => {
        this.interruptBookmarksPlayback();
        this.cameraRig.zoom(delta);
        if (!this.isFollowingRemoteCamera) {
          this.events.emit('localCameraManualMove', undefined);
          this.emitCollabCursorMove();
        }
      },
      onQuickUndo: () => {
        if (this.penDraft || this.history.canUndo()) {
          this.undo();
          this.emitToast('Undo');
        }
      },
      onQuickRedo: () => {
        if (!this.penDraft && this.history.canRedo()) {
          this.redo();
          this.emitToast('Redo');
        }
      },
      onTouchEyedropper: (clientX, clientY) => {
        if (this.penDraft) return;
        this.cancelTransientDrawings();
        this.pickColorAt(clientX, clientY);
      },
      onStylusDetected: (detected) => {
        if (this.stylusDetected !== detected) {
          this.stylusDetected = detected;
          this.emitSnapshot();
        }
      },
      onActiveInputDeviceChange: (device) => {
        if (this.activeInputDevice !== device) {
          this.activeInputDevice = device;
          this.emitSnapshot();
        }
      },
    });
    this.input.attach();

    this.applyEnvironmentToScene();
    this.applyMirrorVisual();
    this.applyRadialSymmetryVisual();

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
      activeStudio: this.studio?.active ?? 'draw',
      pixelTool: this.pixelTool,
      vectorNodeIndex: this.vectorNodeIndex,
      pickingPixelSource: this.pickingPixelSource,
      pixelSelectedOnly: this.pixelSelectedOnly,
      pixelVolume: this.pixelVolume,
      pixelPlane: this.pixelPlane,
      penNodeCount: this.penDraft?.count ?? 0,
      shapeKind: this.tools.getShapeKind(),
      brushId: this.brushId,
      brushDimensionMode: this.brushDimensionMode,
      brushSize: this.brushSize,
      brushOpacity: this.brushOpacity,
      stabilization: this.stabilizer.getLevel(),
      pressureEnabled: this.pressureEnabled,
      material: { ...this.material },
      mirror: this.tools.getMirror(),
      radialSymmetry:
        typeof this.tools.getRadialSymmetry === 'function'
          ? this.tools.getRadialSymmetry()
          : createDefaultRadialSymmetry(),
      animation: this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig(),
      isPlayingAnimation: this.timeline ? this.timeline.isPlaying() : false,
      performRecordingGroupId: this.performRecordingGroupId ?? null,
      populatedFrames: this.timeline
        ? collectMotionActiveFrames(
            this.timeline.getConfig(),
            computePopulatedFrames(
              this.strokes.values(),
              this.fills.values(),
              this.timeline.getConfig().frameCount,
            ),
          )
        : [],
      editingCurveStrokeId: this.editingCurveStrokeId ?? null,
      cameraProjection:
        typeof this.cameraRig?.getProjection === 'function'
          ? this.cameraRig.getProjection()
          : 'perspective',
      snapToEndpoint: Boolean(this.snapToEndpoint),
      smartSnap: { ...(this.smartSnap ?? createDefaultSmartSnapConfig()) },
      depthAnchor: {
        ...(this.depthAnchor ?? createDefaultDepthAnchorState()),
        lockedPoint: this.depthAnchor?.lockedPoint
          ? cloneVec3(this.depthAnchor.lockedPoint)
          : null,
      },
      groups: this.stage.getGroups(),
      activeGroupId: this.stage.getActiveGroupId(),
      soloGroupId: this.stage.getSoloGroupId(),
      environment: this.stage.getEnvironment(),
      guides: this.guides.getGuides(),
      activeGuideId: this.guides.getActiveGuideId(),
      canvases: this.canvases.getCanvases(),
      activeCanvasId: this.canvases.getActiveCanvasId(),
      planeFocusActive: this.cameraRig.hasPlaneFocus,
      selectedCanvasId: this.selectedCanvasId,
      selectedFillIds: this.tools.getSelectedFillIds(),
      lights: this.lights ? this.lights.getLights() : [],
      selectedLightId: this.selectedLightId,
      liquifyMode: this.liquifyMode,
      liquifyRadius: this.liquifyRadius,
      liquifyStrength: this.liquifyStrength,
      bookmarks: this.bookmarks.serialize(),
      activeBookmarkIndex: this.bookmarks.getActiveIndex(),
      isPlayingBookmarks: this.bookmarks.isPlaying(),
      bookmarkSpeed: this.bookmarks.getSpeed(),
      focalLengthMm: this.cameraRig.getFocalLengthMm(),
      contextFadeEnabled: this.stage.getEnvironment().contextFadeEnabled,
      defaultPlaneMode: this.guides.getDefaultPlaneMode(),
      guideLock: this.guides.isGuideLockEnabled(),
      isolateGuide: this.guides.isIsolateEnabled(),
      isDrawingGuide: this.isDrawingGuide,
      selectedStrokeIds: this.tools.getSelection(),
      selectedGuideId: this.selectedGuideId,
      selectDragMode: this.selectDragMode,
      transformMode: this.transformMode,
      showGizmo: this.showGizmo,
      clipboardCount: this.tools.getClipboardCount(),
      navigationMode: this.input.getNavigationMode(),
      touchOrbitMode: this.input.isTouchOrbitMode(),
      stylusDetected: this.stylusDetected,
      activeInputDevice: this.activeInputDevice ?? 'mouse',
      adaptiveInputSettings: {
        ...(this.adaptiveInputSettings ?? createDefaultAdaptiveInputSettings()),
      },
      canUndo: !!this.penDraft || this.history.canUndo(),
      canRedo: !this.penDraft && this.history.canRedo(),
      strokeCount: this.strokes.size,
      fillCount: this.fills.size,
      customBrushes: brushRegistry.getUserBrushes(),
      activeFillTexture: this.activeFillTexture ? cloneFillTexture(this.activeFillTexture) : null,
      activeEditFillId:
        this.activeEditFillId && this.fills.has(this.activeEditFillId)
          ? this.activeEditFillId
          : null,
      activeEditFillTexture: (() => {
        if (!this.activeEditFillId) return null;
        const f = this.fills.get(this.activeEditFillId);
        return f?.texture ? cloneFillTexture(f.texture) : null;
      })(),
      activeEditFillAreaLabel: (() => {
        if (!this.activeEditFillId || !this.measurementConfig?.calibrated) return null;
        const f = this.fills.get(this.activeEditFillId);
        if (!f) return null;
        return computeNetArea(f.contour, f.holes, this.measurementConfig).formatted;
      })(),
      referenceSwatches: (this.referenceSwatches ?? []).map((s) => ({ ...s })),
      traceModeActive: Boolean(this.traceModeState?.active),
      measurement: this.measurementConfig
        ? { ...this.measurementConfig, referenceOrigin: cloneVec3(this.measurementConfig.referenceOrigin) }
        : createDefaultMeasurementConfig(),
      annotations: (this.dimensionAnnotations ?? []).map((a) => ({
        ...a,
        points: a.points.map(cloneVec3),
        labelOffset: cloneVec3(a.labelOffset),
      })),
      drawingGuides: this.drawingGuideConfig
        ? {
            ...this.drawingGuideConfig,
            vanishingPoints: this.drawingGuideConfig.vanishingPoints.map(
              ([x, y]) => [x, y] as [number, number],
            ),
          }
        : createDefaultDrawingGuideConfig(),
      stencils: (this.stencilInstances ?? []).map((s) => ({ ...s, position: cloneVec3(s.position) })),
      volumes: (this.extrudedVolumes ?? []).map((v) => ({
        ...v,
        planeOrigin: cloneVec3(v.planeOrigin),
        planeNormal: cloneVec3(v.planeNormal),
        planeTangent: cloneVec3(v.planeTangent),
        contour: v.contour.map(([u, w]) => [u, w] as [number, number]),
        openings: v.openings.map((o) => ({ ...o })),
        material: { ...v.material },
      })),
      assetDefinitions: (this.assetDefinitions ?? []).map((d) => ({ ...d })),
      assetInstances: (this.assetInstances ?? []).map((i) => ({
        ...i,
        position: cloneVec3(i.position),
        rotation: cloneVec3(i.rotation),
        scale: cloneVec3(i.scale),
      })),
      storyboardShots: (this.storyboardShots ?? []).map((s) => ({ ...s })),
      audioMarkers: (this.audioMarkers ?? []).map((m) => ({ ...m })),
      maskPaintLayerKey: this.maskPaintLayerKey ?? null,
      hasLastTransform: this.lastTransformRecord !== null,
      measureState: this.canvasMeasure
        ? this.canvasMeasure.getState()
        : {
            mode: 'none',
            points: [],
            hoverPoint: null,
            worldDistance: 0,
            totalMeters: null,
            awaitingInput: false,
            segmentMeters: [],
            segmentLabels: [],
            totalLabel: null,
            hasRoundingMismatch: false,
          },
      pushPullState: this.volumePushPull
        ? this.volumePushPull.getState()
        : {
            active: false,
            volumeId: null,
            volumeName: '',
            baseHeightMeters: 0,
            previewHeightMeters: 0,
            wallThicknessMeters: 0,
          },
      assetPlacementState: this.assetPlacement
        ? this.assetPlacement.getState()
        : {
            active: false,
            definitionId: null,
            assetName: '',
            widthMeters: 0,
            depthMeters: 0,
            heightMeters: 0,
            position: [0, 0, 0],
            rotationYRad: 0,
          },
      readOnlyViewerMode: Boolean(this.readOnlyViewerMode),
    };
  }

  refreshBrushes(): void {
    for (const stroke of this.strokes.values()) {
      if (!brushRegistry.hasBuiltIn(stroke.brushId)) {
        this.replaceStrokeInternal(stroke);
      }
    }
    this.syncStrokeVisibility();
    this.emitSnapshot();
  }

  setProjectMeta(id: string, name: string): void {
    this.projectId = id;
    this.projectName = name.trim() || 'Untitled Sketch';
    this.emitSnapshot();
  }

  // --- Real-Time Collaboration API ---
  setReadOnlyViewerMode(enabled: boolean): void {
    const next = Boolean(enabled);
    if (Boolean(this.readOnlyViewerMode) === next) return;
    this.readOnlyViewerMode = next;
    if (next) {
      this.cancelActiveJoystickTransform?.();
      this.cancelActiveGizmoDrag?.();
      this.cancelTransientDrawings?.();
      this.finalizeLiquifySession?.(false);
      this.tools?.commitEraseSession?.();
      this.isDrawingGuide = false;
    }
    this.emitSnapshot();
  }

  isReadOnlyViewerMode(): boolean {
    return Boolean(this.readOnlyViewerMode);
  }

  getHistoryPushCount(): number {
    return this.history.getPushCount();
  }

  selectStrokesByIds(ids: string[]): string[] {
    const prev = this.tools.getSelection();
    const valid: string[] = [];
    const seen = new Set<string>();
    for (const id of ids) {
      if (!id || seen.has(id) || !this.strokes.has(id)) continue;
      seen.add(id);
      valid.push(id);
    }
    this.tools.setSelection(valid);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    return prev;
  }

  applyRemoteLiveStroke(peerId: string, stroke: StrokeData | null): void {
    if (this.disposed || !peerId) return;
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      this.removeRemoteLiveStrokeMesh(peerId);
      return;
    }

    const cloned = cloneStroke(stroke);
    const preset = getBrushPreset(cloned.brushId);
    const hasPointColor = hasBrushColorDynamics(cloned.material, preset);
    const canvasId = cloned.canvasId ?? null;
    const canvasLayerId = cloned.canvasLayerId ?? null;
    const existing = this.remoteLiveStrokeMeshes?.get(peerId);

    if (
      existing &&
      existing.brushId === cloned.brushId &&
      existing.canvasId === canvasId &&
      existing.canvasLayerId === canvasLayerId
    ) {
      existing.stroke = cloned;
      existing.strokeId = cloned.id;
      existing.mesh.userData.collabStrokeId = cloned.id;
      existing.material = this.syncMaterialInstance(
        existing.material,
        cloned.material,
        preset.grainTextureId,
        preset.customTipDataUrl,
        hasPointColor,
        preset.shaderFx,
        preset.shaderSpeed,
      );
      existing.mesh.material = existing.material;
      existing.buffer.update(cloned, preset);
      existing.mesh.visible = true;
      return;
    }

    this.removeRemoteLiveStrokeMesh(peerId);

    const buffer = new DynamicStrokeBuffer();
    const material = this.materialFactory.createMaterial(
      cloned.material,
      preset.grainTextureId,
      preset.customTipDataUrl,
      true,
      hasPointColor,
      preset.shaderFx,
      preset.shaderSpeed,
    );
    buffer.update(cloned, preset);
    const mesh = new THREE.Mesh(buffer.geometry, material);
    mesh.name = `collab-live-${peerId}`;
    mesh.frustumCulled = false;
    mesh.userData.collabPeerId = peerId;
    mesh.userData.collabStrokeId = cloned.id;

    const canvasGroup = canvasId ? this.canvases.getCanvasGroup(canvasId) : undefined;
    if (canvasGroup && canvasId) {
      mesh.position.z =
        this.canvases.getLayerZOffset(canvasId, canvasLayerId ?? '', false) + 0.0004;
      canvasGroup.add(mesh);
    } else {
      mesh.position.z = 0;
      this.overlaysRoot.add(mesh);
    }

    this.remoteLiveStrokeMeshes?.set(peerId, {
      buffer,
      mesh,
      material,
      stroke: cloned,
      strokeId: cloned.id,
      brushId: cloned.brushId,
      canvasId,
      canvasLayerId,
    });
  }

  applyRemoteLiveStrokeDelta(
    peerId: string,
    strokeId: string,
    deltaPoints: StrokePoint[],
  ): void {
    if (this.disposed || !peerId || !strokeId || !Array.isArray(deltaPoints) || deltaPoints.length === 0) {
      return;
    }
    const existing = this.remoteLiveStrokeMeshes?.get(peerId);
    if (!existing || existing.strokeId !== strokeId) return;

    for (const pt of deltaPoints) {
      existing.stroke.points.push({
        ...pt,
        position: cloneVec3(pt.position),
        normal: cloneVec3(pt.normal),
        tilt: [pt.tilt[0], pt.tilt[1]],
      });
    }
    recomputeArcLengthT(existing.stroke.points);
    const preset = getBrushPreset(existing.brushId);
    existing.buffer.update(existing.stroke, preset);
    existing.mesh.visible = true;
  }

  applyRemoteStrokeUpsert(stroke: StrokeData): void {
    if (this.disposed || !stroke || typeof stroke.id !== 'string') return;
    if (stroke.pixelPaint !== undefined && !validatePaintRecord(stroke.pixelPaint)) return;
    this.isApplyingRemoteOp = true;
    try {
      if (this.remoteLiveStrokeMeshes) {
        for (const [peerId, entry] of Array.from(this.remoteLiveStrokeMeshes.entries())) {
          if (entry.strokeId === stroke.id) {
            this.removeRemoteLiveStrokeMesh(peerId);
          }
        }
      }
      const existed = this.strokes.has(stroke.id);
      if (existed) {
        this.replaceStrokeInternal(stroke);
      } else {
        this.addStrokeInternal(stroke);
      }
      this.syncStrokeVisibility();
      this.history.recordRemoteRevision(stroke.id, this.history.getTargetRevision(stroke.id) + 1);
      // Always notify React immediately when a new stroke arrives; throttle rapid in-place drag/liquify updates.
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!existed || nowMs - this.lastRemoteUpsertSnapshotMs >= 120) {
        this.lastRemoteUpsertSnapshotMs = nowMs;
        this.emitSnapshot();
      }
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  applyRemoteStrokeDelete(strokeId: string): void {
    if (this.disposed || !strokeId) return;
    this.isApplyingRemoteOp = true;
    try {
      if (this.remoteLiveStrokeMeshes) {
        for (const [peerId, entry] of Array.from(this.remoteLiveStrokeMeshes.entries())) {
          if (entry.strokeId === strokeId) {
            this.removeRemoteLiveStrokeMesh(peerId);
          }
        }
      }
      this.removeStrokeInternal(strokeId);
      this.pruneSelection();
      this.updateSelectionOverlay();
      this.history.recordRemoteRevision(strokeId, this.history.getTargetRevision(strokeId) + 1);
      this.emitSnapshot();
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  recordLocalTargetRevision(targetId: string, revision: number): void {
    if (this.disposed || !targetId) return;
    this.history.setTargetRevision(targetId, revision);
  }

  applyRemoteStudioOp(op: StudioOperation, revision: number): void {
    if (this.disposed || !op || typeof op.targetId !== 'string') return;
    this.history.recordRemoteRevision(op.targetId, revision);
    switch (op.kind) {
      case 'stroke:upsert':
      case 'vector:path':
      case 'pixel:tile': {
        const stroke = op.payload as StrokeData | null;
        if (stroke && typeof stroke.id === 'string') {
          this.applyRemoteStrokeUpsert(stroke);
          this.history.recordRemoteRevision(op.targetId, revision);
        }
        break;
      }
      case 'stroke:delete': {
        const strokeId =
          typeof op.payload === 'string'
            ? op.payload
            : ((op.payload as { strokeId?: string } | null)?.strokeId ?? op.targetId);
        if (strokeId) {
          this.applyRemoteStrokeDelete(strokeId);
          this.history.recordRemoteRevision(op.targetId, revision);
        }
        break;
      }
      case 'fill:upsert': {
        const fill = op.payload as FillPolygonData | null;
        if (fill && typeof fill.id === 'string') {
          this.applyRemoteFillUpsert(fill);
        }
        break;
      }
      case 'fill:delete': {
        const fillId =
          typeof op.payload === 'string'
            ? op.payload
            : ((op.payload as { fillId?: string } | null)?.fillId ?? op.targetId);
        if (fillId) {
          this.applyRemoteFillDelete(fillId);
        }
        break;
      }
      case 'scene:patch': {
        if (op.payload && typeof op.payload === 'object') {
          this.applyRemoteScenePatch(op.payload as CollabScenePatch);
        }
        break;
      }
      case 'comic:page':
      case 'variation:patch': {
        if (op.payload && typeof op.payload === 'object') {
          this.isApplyingRemoteOp = true;
          try {
            this.comic = structuredClone(op.payload as NonNullable<GuratProject['comic']>);
            this.events.emit('mutated', undefined);
            this.emitSnapshot();
          } finally {
            this.isApplyingRemoteOp = false;
          }
        }
        break;
      }
      default:
        break;
    }
  }

  applyRemoteFillUpsert(fill: FillPolygonData): void {
    if (this.disposed || !fill || typeof fill.id !== 'string') return;
    this.isApplyingRemoteOp = true;
    try {
      if (this.fills.has(fill.id)) {
        this.replaceFillInternal(fill);
      } else {
        this.addFillInternal(fill);
      }
      this.syncStrokeVisibility();
      this.emitSnapshot();
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  applyRemoteFillDelete(fillId: string): void {
    if (this.disposed || !fillId) return;
    this.isApplyingRemoteOp = true;
    try {
      this.removeFillInternal(fillId);
      this.pruneSelection();
      this.updateSelectionOverlay();
      this.emitSnapshot();
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  applyRemoteScenePatch(patch: CollabScenePatch): void {
    if (this.disposed || !patch) return;
    this.isApplyingRemoteOp = true;
    try {
      let stageChanged = false;
      let envChanged = false;
      let canvasChanged = false;
      let guideChanged = false;

      if (patch.groups || patch.environment || patch.activeGroupId !== undefined) {
        const currentStage = this.stage.serialize();
        const nextGroups = patch.groups ?? currentStage.groups;
        const localActiveStillExists = nextGroups.some((g) => g.id === currentStage.activeGroupId);
        const nextActiveGroupId = localActiveStillExists
          ? currentStage.activeGroupId
          : patch.activeGroupId && nextGroups.some((g) => g.id === patch.activeGroupId)
            ? patch.activeGroupId
            : (nextGroups[0]?.id ?? currentStage.activeGroupId);
        const nextEnv = patch.environment ?? currentStage.environment;
        this.stage.hydrate({
          groups: nextGroups,
          activeGroupId: nextActiveGroupId,
          environment: nextEnv,
        });
        stageChanged = Boolean(patch.groups);
        envChanged = Boolean(patch.environment);
      }

      if (patch.canvases) {
        const currentCanvasSnap = this.canvases.serialize();
        const nextActiveCanvasId =
          currentCanvasSnap.activeCanvasId &&
          patch.canvases.some((c) => c.id === currentCanvasSnap.activeCanvasId)
            ? currentCanvasSnap.activeCanvasId
            : null;
        this.canvases.hydrate({
          canvases: patch.canvases,
          activeCanvasId: nextActiveCanvasId,
        });
        this.reparentAllCanvasArtwork();
        canvasChanged = true;
      }

      if (patch.guides) {
        const currentGuideSnap = this.guides.serialize();
        const nextActiveGuideId =
          currentGuideSnap.activeGuideId &&
          patch.guides.some((g) => g.id === currentGuideSnap.activeGuideId)
            ? currentGuideSnap.activeGuideId
            : null;
        this.restoreGuideSnapshot({
          ...currentGuideSnap,
          guides: patch.guides,
          activeGuideId: nextActiveGuideId,
        });
        guideChanged = true;
      }

      if (envChanged) {
        this.applyEnvironmentToScene();
      }
      if (stageChanged || canvasChanged || guideChanged) {
        this.pruneSelection();
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      }
      this.emitSnapshot();
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  applyRemoteSnapshotJson(snapshotJson: string): boolean {
    if (this.disposed || typeof snapshotJson !== 'string' || !snapshotJson.trim()) {
      return false;
    }
    const parsed = deserializeGuratProject(snapshotJson);
    if (!parsed.ok) {
      return false;
    }
    const preservedViewerMode = Boolean(this.readOnlyViewerMode);
    this.isApplyingRemoteOp = true;
    try {
      if (this.remoteLiveStrokeMeshes) {
        for (const peerId of Array.from(this.remoteLiveStrokeMeshes.keys())) {
          this.removeRemoteLiveStrokeMesh(peerId);
        }
      }
      this.hydrateProject(parsed.project);
      this.readOnlyViewerMode = preservedViewerMode;
      this.emitSnapshot();
      return true;
    } finally {
      this.isApplyingRemoteOp = false;
    }
  }

  setCollabPeers(peers: CollabPeerPresence[]): void {
    if (this.disposed) return;
    this.collabPresence?.setPeers(peers);
    const activePeerIds = new Set(peers.map((p) => p.peerId));
    if (this.remoteLiveStrokeMeshes) {
      for (const peerId of Array.from(this.remoteLiveStrokeMeshes.keys())) {
        if (!activePeerIds.has(peerId)) {
          this.removeRemoteLiveStrokeMesh(peerId);
        }
      }
    }
    if (peers.length === 0 && this.hadCollabBadges) {
      this.hadCollabBadges = false;
      this.lastCollabBadgeSignature = '';
      this.events.emit('collabBadges', []);
    }
  }

  updateRemotePeerCursor(peer: CollabPeerPresence): void {
    if (this.disposed) return;
    this.collabPresence?.updatePeerCursor(peer);
  }

  followRemoteCamera(camera: CameraState, projection?: CameraProjection): void {
    if (this.disposed || !camera) return;
    this.isFollowingRemoteCamera = true;
    try {
      this.interruptBookmarksPlayback();
      if (projection === 'perspective' || projection === 'orthographic') {
        if (typeof this.cameraRig.setProjection === 'function') {
          this.cameraRig.setProjection(projection);
        }
        if (this.transformControls) {
          this.transformControls.camera = this.cameraRig.camera;
        }
      }
      this.cameraRig.setState(camera);
      this.emitCameraChangeIfNeeded();
    } finally {
      this.isFollowingRemoteCamera = false;
    }
  }

  private guardViewerMode(): boolean {
    if (!this.readOnlyViewerMode) return false;
    this.emitToast('Viewer mode: sign in with a Gurat account to draw.');
    return true;
  }

  private removeRemoteLiveStrokeMesh(peerId: string): void {
    const existing = this.remoteLiveStrokeMeshes?.get(peerId);
    if (!existing) return;
    existing.mesh.parent?.remove(existing.mesh);
    existing.buffer.dispose();
    this.materialFactory.releaseMaterial(existing.material);
    this.remoteLiveStrokeMeshes.delete(peerId);
  }

  private emitCollabScenePatch(): void {
    if (this.isApplyingRemoteOp || this.isHydratingProject) return;
    this.events.emit('collabScenePatch', {
      groups: this.stage.getGroups(),
      canvases: this.canvases.getCanvases(),
      guides: this.guides.getGuides(),
      environment: this.stage.getEnvironment(),
      activeGroupId: this.stage.getActiveGroupId(),
    });
  }

  private emitCollabCursorMove(position?: Vec3): void {
    if (this.disposed || this.isApplyingRemoteOp || this.isHydratingProject || !this.cameraRig) {
      return;
    }
    if (
      position &&
      Number.isFinite(position[0]) &&
      Number.isFinite(position[1]) &&
      Number.isFinite(position[2])
    ) {
      this.lastCollabCursorPos = cloneVec3(position);
    }
    const pos = this.lastCollabCursorPos ?? ([0, 0, 0] as Vec3);
    this.events.emit('collabCursorMove', {
      position: cloneVec3(pos),
      color: this.material?.color ?? '#38bdf8',
      tool: this.tools?.getTool?.() ?? 'draw',
      isDrawing: this.activeStroke !== null,
      camera: this.cameraRig.getState(),
      cameraProjection:
        typeof this.cameraRig.getProjection === 'function'
          ? this.cameraRig.getProjection()
          : 'perspective',
    });
  }

  switchStudio(id: StudioId): boolean {
    return this.studio.switchStudio(id);
  }

  setTool(tool: ToolId): void {
    if (this.penDraft) {
      this.emitToast('Finish or cancel the open path first.');
      return;
    }
    this.studio?.remember(tool);
    const prevTool = this.tools.getTool();
    if (tool === 'eyedropper' && prevTool !== 'eyedropper') {
      this.previousToolBeforeEyedropper = prevTool;
    }
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    const committedLiquify = this.finalizeLiquifySession(true);
    this.tools.commitEraseSession();
    this.isDrawingGuide = false;
    if (tool !== 'select' && this.editingCurveStrokeId != null) {
      this.editingCurveStrokeId = null;
      this.clearCurveHandlesOverlay();
    }
    this.tools.setTool(tool);
    if (tool !== 'liquify' && this.liquifyCursorMesh) {
      this.liquifyCursorMesh.visible = false;
    }
    this.updateSelectionOverlay();
    this.emitSnapshot();
    if (committedLiquify) {
      this.events.emit('mutated', undefined);
    }
  }

  setLiquifyMode(mode: LiquifyMode): void {
    if (mode !== 'push' && mode !== 'pinch' && mode !== 'comb') return;
    this.liquifyMode = mode;
    this.emitSnapshot();
  }

  setLiquifyRadius(radius: number): void {
    if (!Number.isFinite(radius)) return;
    this.liquifyRadius = clamp(radius, MIN_LIQUIFY_RADIUS, MAX_LIQUIFY_RADIUS);
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.scale.setScalar(this.liquifyRadius);
    }
    this.emitSnapshot();
  }

  setLiquifyStrength(strength: number): void {
    if (!Number.isFinite(strength)) return;
    this.liquifyStrength = clamp(strength, MIN_LIQUIFY_STRENGTH, MAX_LIQUIFY_STRENGTH);
    this.emitSnapshot();
  }

  setSelectDragMode(mode: SelectMarqueeMode): void {
    if (mode !== 'lasso' && mode !== 'box') return;
    if (this.selectDragMode === mode) return;
    this.cancelSelectDrag();
    this.selectDragMode = mode;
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
    this.brushDimensionMode = getBrushNativeDimension(preset);
    this.brushSize = preset.defaultSize;
    this.brushOpacity = preset.defaultOpacity;
    this.material.mode = preset.defaultMaterialMode;
    this.material.opacity = preset.defaultOpacity;
    brushRegistry.recordRecent(preset.id);
    this.emitSnapshot();
  }

  setBrushDimensionMode(mode: BrushDimensionMode): void {
    if (mode !== '2d' && mode !== '3d') return;
    const preset = getBrushPreset(this.brushId);
    const support = getBrushDimensionSupport(preset);
    if (!support.canToggle && mode !== support.nativeMode) {
      this.brushDimensionMode = support.nativeMode;
      this.emitToast(
        support.unsupportedReason ??
          `${preset.name} only supports ${support.nativeMode.toUpperCase()} mode.`,
      );
      this.emitSnapshot();
      return;
    }
    if (this.brushDimensionMode === mode) return;
    this.brushDimensionMode = mode;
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

  setRadialSymmetry(patch: Partial<RadialSymmetryConfig>): void {
    const current = this.tools.getRadialSymmetry();
    const next: RadialSymmetryConfig = {
      enabled: patch.enabled ?? current.enabled,
      axis: patch.axis ?? current.axis,
      count: clampRadialCount(patch.count ?? current.count),
      origin: patch.origin ? cloneVec3(patch.origin) : current.origin,
    };
    this.tools.setRadialSymmetry(next);
    this.applyRadialSymmetryVisual();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setCameraProjection(mode: CameraProjection): void {
    if (mode !== 'perspective' && mode !== 'orthographic') return;
    this.cameraRig.setProjection(mode);
    this.transformControls.camera = this.cameraRig.camera;
    this.emitCameraChangeIfNeeded();
    if (!this.isFollowingRemoteCamera) {
      this.emitCollabCursorMove();
    }
    this.emitToast(mode === 'orthographic' ? 'Orthographic view' : 'Perspective view');
    this.emitSnapshot();
  }

  setCameraStatePreservingHistory(camera: CameraState): void {
    if (this.disposed) return;
    this.cameraRig.setState({
      ...camera,
      target: cloneVec3(camera.target),
    });
    this.emitCameraChangeIfNeeded();
  }

  toggleCameraProjection(): void {
    const next: CameraProjection =
      this.cameraRig.getProjection() === 'orthographic' ? 'perspective' : 'orthographic';
    this.setCameraProjection(next);
  }

  getPixelsPerWorldUnit(): number {
    return this.cameraRig ? this.cameraRig.getPixelsPerWorldUnit() : 130;
  }

  setSnapToEndpoint(enabled: boolean): void {
    const next = Boolean(enabled);
    this.snapToEndpoint = next;
    this.smartSnap = {
      ...this.smartSnap,
      snapToEndpoints: next,
      ...(next ? { enabled: true } : {}),
    };
    if (!this.smartSnap.enabled || (!this.smartSnap.snapToEndpoints && !this.smartSnap.snapToStrokes)) {
      this.clearHoverSnap();
    }
    this.emitSnapshot();
  }

  setSmartSnap(patch: Partial<SmartSnapConfig>): void {
    this.smartSnap = sanitizeSmartSnapConfig(patch, this.smartSnap);
    if (patch.snapToEndpoints !== undefined) {
      this.snapToEndpoint = this.smartSnap.snapToEndpoints;
    }
    if (!this.smartSnap.enabled) {
      this.clearHoverSnap();
    }
    this.emitSnapshot();
  }

  setDepthAnchorMode(mode: DepthAnchorMode): void {
    const valid: DepthAnchorMode =
      mode === 'auto' || mode === 'locked' || mode === 'view' ? mode : 'auto';
    if (valid === 'locked') {
      if (!this.depthAnchor.lockedPoint) {
        const anchor = this.resolvePreferredStrokeDepthPoint();
        if (anchor) {
          this.depthAnchor = {
            mode: 'locked',
            lockedPoint: anchor.point,
            sourceLabel: anchor.label,
            pickingDepth: false,
          };
        } else {
          const t = this.cameraRig.getTarget();
          this.depthAnchor = {
            mode: 'locked',
            lockedPoint: [t.x, t.y, t.z],
            sourceLabel: 'Camera Target',
            pickingDepth: false,
          };
        }
      } else {
        this.depthAnchor = {
          ...this.depthAnchor,
          mode: 'locked',
          pickingDepth: false,
        };
      }
    } else {
      this.depthAnchor = {
        ...this.depthAnchor,
        mode: valid,
        pickingDepth: false,
      };
    }
    this.updateDepthAnchorRingOverlay();
    this.updateAxisPlaneOverlay();
    this.emitSnapshot();
  }

  lockDepthToPoint(point: Vec3, sourceLabel = 'Picked Depth'): void {
    this.depthAnchor = {
      mode: 'locked',
      lockedPoint: cloneVec3(point),
      sourceLabel,
      pickingDepth: false,
    };
    this.updateDepthAnchorRingOverlay();
    this.updateAxisPlaneOverlay();
    this.emitSnapshot();
  }

  lockDepthToLastStroke(): boolean {
    const anchor = this.resolvePreferredStrokeDepthPoint();
    if (!anchor) {
      this.emitToast('Draw a stroke first to match its depth.');
      return false;
    }
    this.depthAnchor = {
      mode: 'locked',
      lockedPoint: anchor.point,
      sourceLabel: anchor.label,
      pickingDepth: false,
    };
    this.updateDepthAnchorRingOverlay();
    this.updateAxisPlaneOverlay();
    this.emitToast(`Depth locked (${anchor.label})`);
    this.emitSnapshot();
    return true;
  }

  setPickDepthMode(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.depthAnchor.pickingDepth === next) return;
    this.depthAnchor = {
      ...this.depthAnchor,
      pickingDepth: next,
    };
    if (!next) {
      this.clearHoverSnap();
    } else {
      this.emitToast('Tap or click any 3D stroke to lock drawing depth.');
    }
    this.emitSnapshot();
  }

  queryHoverSnap(
    clientX: number,
    clientY: number,
    pointerType: SnapPointerKind = 'mouse',
  ): SnapHoverPreview | null {
    if (this.disposed) return null;
    if (this.activeStroke !== null || this.isDrawingGuide) return null;
    const tool = this.tools.getTool();
    const picking = this.depthAnchor.pickingDepth;
    if (!picking && tool !== 'draw' && tool !== 'shape' && tool !== 'pen') {
      this.clearHoverSnap();
      return null;
    }
    if (!picking && !this.smartSnap.enabled) {
      this.clearHoverSnap();
      return null;
    }
    const activeCanvasId = this.canvases.getActiveCanvasId();
    const match = this.resolveScreenSpaceSnap(
      clientX,
      clientY,
      pointerType,
      activeCanvasId,
      null,
      {
        forceSearchAll: picking,
        radiusOverridePx: picking
          ? Math.max(getSnapRadiusPxForPointer(this.smartSnap, pointerType), 28)
          : undefined,
        isDrawing: false,
      },
    );
    if (!match) {
      this.clearHoverSnap();
      return null;
    }
    return {
      screenX: match.screenX,
      screenY: match.screenY,
      worldPos: cloneVec3(match.worldPos),
      localPos: cloneVec3(match.localPos),
      distancePx: match.distancePx,
      kind: match.kind,
      strokeId: match.strokeId,
      pointerType,
      isDrawing: false,
    };
  }

  clearHoverSnap(): void {
    if (this.snapIndicatorMesh) {
      this.snapIndicatorMesh.visible = false;
    }
    this.emitSnapPreviewIfChanged(null);
  }

  pickColorAt(clientX: number, clientY: number): string | null {
    const ray = this.sampleToRay(clientX, clientY);
    const strokeHit = this.pickAccessibleStrokeMesh(ray);
    const fillHit = this.pickAccessibleFillMesh(ray);
    const refHit =
      typeof this.guides?.pickReferenceImageAtRay === 'function'
        ? this.guides.pickReferenceImageAtRay(ray)
        : null;

    type PickCandidate = { kind: 'stroke' | 'fill' | 'ref'; distance: number };
    const candidates: PickCandidate[] = [];
    if (strokeHit) candidates.push({ kind: 'stroke', distance: strokeHit.distance });
    if (fillHit) candidates.push({ kind: 'fill', distance: fillHit.distance });
    if (refHit) candidates.push({ kind: 'ref', distance: refHit.distance });
    candidates.sort((a, b) => a.distance - b.distance);

    let color: string | null = null;
    const applyPickedColor = (picked: string) => {
      this.setMaterialConfig({ color: picked });
      this.emitToast(`Picked color ${picked}`);
      if (this.tools.getTool() === 'eyedropper') {
        const prev = this.previousToolBeforeEyedropper ?? 'draw';
        this.previousToolBeforeEyedropper = null;
        this.setTool(prev);
      }
    };

    for (const candidate of candidates) {
      if (candidate.kind === 'stroke' && strokeHit) {
        const id = strokeHit.object.userData.strokeId as string | undefined;
        color = id ? (this.strokes.get(id)?.material.color ?? null) : null;
        if (color) break;
      } else if (candidate.kind === 'fill' && fillHit) {
        const id = fillHit.object.userData.fillId as string | undefined;
        const fill = id ? this.fills.get(id) : undefined;
        if (fill) {
          if (fill.texture && fillHit.uv) {
            const mat = (fillHit.object as THREE.Mesh).material as
              | THREE.MeshStandardMaterial
              | THREE.MeshBasicMaterial
              | undefined;
            const sampled = sampleHexFromTextureAtUv(
              mat?.map ?? null,
              fillHit.uv.x,
              fillHit.uv.y,
              fill.texture.imageDataUrl,
              fill.texture.fit !== 'stretch',
            );
            color = sampled ?? fill.material.color;
          } else {
            color = fill.material.color;
          }
          if (color) break;
        }
      } else if (candidate.kind === 'ref' && refHit) {
        const sampled = sampleHexFromTextureAtUv(
          refHit.texture,
          refHit.uv.x,
          refHit.uv.y,
          refHit.dataUrl,
          false,
        );
        if (sampled) {
          color = sampled;
          break;
        }
        void sampleHexFromImageDataUrl(refHit.dataUrl, refHit.uv.x, 1 - refHit.uv.y).then(
          (asyncHex) => {
            if (asyncHex && !this.disposed) {
              applyPickedColor(asyncHex);
            }
          },
        );
        return null;
      }
    }

    if (!color) return null;
    applyPickedColor(color);
    return color;
  }

  async pickColorFromReferenceSwatch(
    imageDataUrl: string,
    nx: number,
    ny: number,
  ): Promise<string | null> {
    const picked = await sampleHexFromImageDataUrl(imageDataUrl, nx, ny);
    if (!picked) {
      this.emitToast('Could not sample color from that pixel.');
      return null;
    }
    this.setMaterialConfig({ color: picked });
    this.emitToast(`Picked color ${picked}`);
    return picked;
  }

  setActiveFillTexture(texture: FillTextureConfig | null): void {
    if (texture === null) {
      this.activeFillTexture = null;
      this.emitSnapshot();
      return;
    }
    const valid = validateImageDataUrl(texture.imageDataUrl);
    if (!valid.ok) {
      this.emitToast(valid.error);
      return;
    }
    this.activeFillTexture = cloneFillTexture(texture);
    this.emitSnapshot();
  }

  getActiveFillTexture(): FillTextureConfig | null {
    return this.activeFillTexture ? cloneFillTexture(this.activeFillTexture) : null;
  }

  selectEditFill(fillId: string | null): void {
    this.activeEditFillId = fillId && this.fills.has(fillId) ? fillId : null;
    this.emitSnapshot();
  }

  getFillById(fillId: string): FillPolygonData | null {
    const fill = this.fills.get(fillId);
    return fill ? cloneFill(fill) : null;
  }

  /**
   * R1.3a: Live non-destructive preview of fill texture for A/B material comparison (no undo entry).
   */
  previewFillTexture(fillId: string, texture: FillTextureConfig | null): boolean {
    const existing = this.fills.get(fillId);
    if (!existing) return false;
    const next = cloneFill(existing);
    if (texture === null) {
      delete next.texture;
    } else {
      if (!validateImageDataUrl(texture.imageDataUrl).ok) return false;
      next.texture = cloneFillTexture(texture);
    }
    this.replaceFillInternal(next);
    this.emitSnapshot();
    return true;
  }

  /**
   * R1.2 & R1.6b: Enters locked top-down orthographic Trace Image mode for a floorplan or photo.
   */
  enterTraceImageMode(
    dataUrl: string,
    aspect: number,
    name = 'Trace Reference',
  ): { ok: true; guideId: string; canvasId: string } | { ok: false; error: string } {
    const valid = validateImageDataUrl(dataUrl);
    if (!valid.ok) return valid;
    const prevCamera = this.cameraRig.getState();
    const prevProjection = this.cameraRig.getProjection();
    const guide = this.addReferenceImageGuide(dataUrl, aspect, name, 0.45);
    if (!guide) return { ok: false, error: 'Failed to create reference guide.' };

    this.setCameraProjection('orthographic');
    this.cameraRig.setState({
      target: cloneVec3(guide.position),
      azimuth: 0,
      polar: Math.PI / 2,
      distance: 10,
      fov: prevCamera.fov,
    });
    const canvas = this.canvases.createViewAlignedCanvas(
      this.cameraRig.camera,
      new THREE.Vector3(...guide.position),
      `${name} Ink`,
    );
    this.canvases.setActiveCanvas(canvas.id);
    this.input.setTraceViewLock(true);
    this.traceModeState = {
      active: true,
      prevCamera,
      prevProjection,
      guideId: guide.id,
      canvasId: canvas.id,
    };
    this.emitToast('Trace mode active (two-finger pan/zoom locked)');
    this.emitSnapshot();
    return { ok: true, guideId: guide.id, canvasId: canvas.id };
  }

  exitTraceImageMode(): void {
    const state = this.traceModeState;
    this.input.setTraceViewLock(false);
    this.traceModeState = null;
    if (state) {
      this.setCameraProjection(state.prevProjection);
      this.cameraRig.setState(state.prevCamera);
      this.emitCameraChangeIfNeeded();
    }
    this.emitToast('Exited Trace mode');
    this.emitSnapshot();
  }

  /**
   * R1.3: Duplicates a canvas layer together with all strokes and fills in ONE Undo step,
   * optionally linking the original (A) and duplicate (B) as an A/B comparison pair.
   */
  duplicateCanvasLayerWithArtwork(
    canvasId: string,
    layerId: string,
    createABPair = true,
  ): { newLayerId: string; pairId: string | null } | null {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas) return null;
    const sourceLayer = canvas.layers.find((l) => l.id === layerId);
    if (!sourceLayer) return null;

    const beforeCanvases = this.canvases.serialize();
    const pairId = createABPair ? `ab-${Date.now().toString(36)}` : null;
    const newLayerId = `layer-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const clonedStrokes: StrokeData[] = [];
    for (const s of this.strokes.values()) {
      if (s.canvasId === canvasId && s.canvasLayerId === layerId) {
        const copy = cloneStroke(s);
        copy.id = this.allocateStrokeId('stroke');
        copy.canvasLayerId = newLayerId;
        clonedStrokes.push(copy);
      }
    }
    const clonedFills: FillPolygonData[] = [];
    for (const f of this.fills.values()) {
      if (f.canvasId === canvasId && f.canvasLayerId === layerId) {
        const copy = cloneFill(f);
        copy.id = this.allocateFillId('fill');
        copy.canvasLayerId = newLayerId;
        clonedFills.push(copy);
      }
    }

    const nextCanvasesData = this.canvases.serialize();
    const targetCanvas = nextCanvasesData.canvases.find((c) => c.id === canvasId);
    if (!targetCanvas) return null;
    const srcIdx = targetCanvas.layers.findIndex((l) => l.id === layerId);
    if (srcIdx < 0) return null;
    if (pairId) {
      targetCanvas.layers[srcIdx] = {
        ...targetCanvas.layers[srcIdx],
        visible: false,
        abPairId: pairId,
        abSlot: 'A',
      };
    }
    targetCanvas.layers.splice(srcIdx + 1, 0, {
      ...targetCanvas.layers[srcIdx],
      id: newLayerId,
      name: `${sourceLayer.name} (B)`,
      visible: true,
      locked: false,
      ...(pairId ? { abPairId: pairId, abSlot: 'B' as const } : {}),
    });
    targetCanvas.activeLayerId = newLayerId;

    this.history.execute({
      label: createABPair ? 'Create A/B Layer Copy' : 'Duplicate Layer',
      execute: () => {
        this.canvases.hydrate(nextCanvasesData);
        for (const s of clonedStrokes) this.addStrokeInternal(s);
        for (const f of clonedFills) this.addFillInternal(f);
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (const s of clonedStrokes) this.removeStrokeInternal(s.id);
        for (const f of clonedFills) this.removeFillInternal(f.id);
        this.canvases.hydrate(beforeCanvases);
        this.syncStrokeVisibility();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return { newLayerId, pairId };
  }

  toggleABLayerPair(canvasId: string, pairId: string): 'A' | 'B' | null {
    const serialized = this.canvases.serialize();
    const canvas = serialized.canvases.find((c) => c.id === canvasId);
    if (!canvas) return null;
    const layerA = canvas.layers.find((l) => l.abPairId === pairId && l.abSlot === 'A');
    const layerB = canvas.layers.find((l) => l.abPairId === pairId && l.abSlot === 'B');
    if (!layerA || !layerB) return null;

    const showA = !layerA.visible;
    layerA.visible = showA;
    layerB.visible = !showA;
    canvas.activeLayerId = showA ? layerA.id : layerB.id;
    this.canvases.hydrate(serialized);
    this.syncStrokeVisibility();
    this.emitSnapshot();
    return showA ? 'A' : 'B';
  }

  // --- R1B: Measurement & Calibration ---
  setMeasurementConfig(next: MeasurementConfig): void {
    const before: MeasurementConfig = {
      ...this.measurementConfig,
      referenceOrigin: cloneVec3(this.measurementConfig.referenceOrigin),
    };
    const after: MeasurementConfig = {
      calibrated: Boolean(next.calibrated),
      metersPerWorldUnit:
        Number.isFinite(next.metersPerWorldUnit) && next.metersPerWorldUnit > 0
          ? next.metersPerWorldUnit
          : 1,
      displayUnit: next.displayUnit,
      referenceOrigin: cloneVec3(next.referenceOrigin),
      ...(next.secondCheckErrorPct !== undefined
        ? { secondCheckErrorPct: next.secondCheckErrorPct }
        : {}),
    };
    this.history.execute({
      label: 'Update Project Scale',
      execute: () => {
        this.measurementConfig = after;
        this.canvasMeasure?.setMeasurement(this.measurementConfig);
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.measurementConfig = before;
        this.canvasMeasure?.setMeasurement(this.measurementConfig);
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  calibrateScaleFromTwoPoints(
    p1: Vec3,
    p2: Vec3,
    realMeters: number,
    displayUnit: MeasurementUnit = this.measurementConfig.displayUnit,
    opts?: { isPerspectiveUnrectified?: boolean },
  ): CalibrationResult {
    const res = calibrateFromTwoPoints(p1, p2, realMeters, displayUnit, opts);
    if (!res.ok) {
      this.emitToast(res.error);
      return res;
    }
    this.setMeasurementConfig(res.config);
    this.emitToast(`Calibrated scale: 1 unit = ${res.config.metersPerWorldUnit.toFixed(3)} m`);
    return res;
  }

  addDimensionAnnotation(ann: Omit<DimensionAnnotationData, 'id'>): DimensionAnnotationData {
    const created: DimensionAnnotationData = {
      ...ann,
      id: `dim-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      points: ann.points.map(cloneVec3),
      labelOffset: cloneVec3(ann.labelOffset),
    };
    const before = this.dimensionAnnotations.slice();
    const after = [...before, created];
    this.history.execute({
      label: 'Add Dimension',
      execute: () => {
        this.dimensionAnnotations = after;
      },
      undo: () => {
        this.dimensionAnnotations = before;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created;
  }

  deleteDimensionAnnotation(id: string): boolean {
    if (!this.dimensionAnnotations.some((a) => a.id === id)) return false;
    const before = this.dimensionAnnotations.slice();
    const after = before.filter((a) => a.id !== id);
    this.history.execute({
      label: 'Delete Dimension',
      execute: () => {
        this.dimensionAnnotations = after;
      },
      undo: () => {
        this.dimensionAnnotations = before;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  getFillAreaMetrics(fillId: string): NetAreaResult | null {
    const fill = this.fills.get(fillId);
    if (!fill) return null;
    return computeNetArea(fill.contour, fill.holes, this.measurementConfig);
  }

  // --- Interactive Canvas Measure, Push/Pull & Real-Scale Asset Placement ---
  setCanvasMeasureMode(mode: CanvasMeasureMode): void {
    if (mode !== 'none') {
      this.volumePushPull.cancel();
      this.assetPlacement.cancel();
      this.cancelTransientDrawings();
    }
    this.canvasMeasure.setMeasurement(this.measurementConfig);
    this.canvasMeasure.setMode(mode);
    this.emitSnapshot();
  }

  commitCanvasCalibration(
    realMeters: number,
    displayUnit: MeasurementUnit = this.measurementConfig.displayUnit,
  ): CalibrationResult {
    const state = this.canvasMeasure.getState();
    if (state.points.length < 2) {
      const errRes = this.canvasMeasure.computeCalibration(realMeters, displayUnit);
      if (!errRes.ok) {
        this.emitToast(errRes.error);
      }
      return errRes;
    }
    const res = this.calibrateScaleFromTwoPoints(
      state.points[0],
      state.points[1],
      realMeters,
      displayUnit,
    );
    if (res.ok) {
      this.canvasMeasure.reset();
      this.emitSnapshot();
    }
    return res;
  }

  finishChainDimension(): DimensionAnnotationData | null {
    const state = this.canvasMeasure.getState();
    if (state.mode !== 'chain' || state.points.length < 2) {
      return null;
    }
    const created = this.addDimensionAnnotation({
      kind: 'chain',
      points: state.points,
      canvasId: this.canvases.getActiveCanvasId(),
      groupId: this.stage.getActiveGroupId(),
      labelOffset: [0, 0.15, 0],
      showTotal: true,
    });
    this.canvasMeasure.reset();
    this.emitToast(
      state.totalLabel ? `Added dimension (${state.totalLabel})` : 'Added chain dimension',
    );
    this.emitSnapshot();
    return created;
  }

  clearCanvasMeasure(): void {
    this.canvasMeasure.clearPoints();
    this.emitSnapshot();
  }

  startVolumePushPull(volumeId: string): boolean {
    const vol = this.extrudedVolumes.find((v) => v.id === volumeId);
    if (!vol) return false;
    this.canvasMeasure.reset();
    this.assetPlacement.cancel();
    this.cancelTransientDrawings();
    this.volumePushPull.start(vol, this.measurementConfig);
    this.emitSnapshot();
    return true;
  }

  updateVolumePushPull(heightMeters: number, wallThicknessMeters?: number): void {
    if (!this.volumePushPull.getState().active) return;
    this.volumePushPull.setPreviewHeight(heightMeters);
    if (wallThicknessMeters !== undefined) {
      this.volumePushPull.setWallThickness(wallThicknessMeters);
    }
    this.emitSnapshot();
  }

  finishVolumePushPull(): { ok: true } | { ok: false; error: string } {
    const result = this.volumePushPull.finish();
    if (!result) {
      return { ok: false, error: 'No active Push/Pull session.' };
    }
    const updated = this.updateVolume(result.volumeId, {
      heightMeters: result.heightMeters,
      wallThicknessMeters: result.wallThicknessMeters,
    });
    if (updated.ok) {
      this.emitToast(`Updated volume height (${result.heightMeters.toFixed(2)} m)`);
    } else {
      this.emitToast(updated.error);
    }
    this.emitSnapshot();
    return updated;
  }

  cancelVolumePushPull(): void {
    this.volumePushPull.cancel();
    this.emitSnapshot();
  }

  startAssetPlacement(definitionId: string): boolean {
    const def = this.assetDefinitions.find((d) => d.id === definitionId);
    if (!def) return false;
    this.canvasMeasure.reset();
    this.volumePushPull.cancel();
    this.cancelTransientDrawings();
    this.assetPlacement.start(def, this.measurementConfig);
    const target = this.cameraRig.getTarget();
    this.assetPlacement.updatePosition([target.x, 0, target.z]);
    this.emitSnapshot();
    return true;
  }

  rotateAssetPlacementByDeg(deg: number): void {
    if (!this.assetPlacement.getState().active) return;
    this.assetPlacement.rotateByDeg(deg);
    this.emitSnapshot();
  }

  confirmAssetPlacement(): AssetInstanceData | null {
    const state = this.assetPlacement.getState();
    if (!state.active || !state.definitionId) return null;
    const inst = this.placeRealScaleAsset(
      state.definitionId,
      state.position,
      state.rotationYRad,
    );
    this.assetPlacement.cancel();
    if (inst) {
      this.emitToast(`Placed ${inst.name}`);
    }
    this.emitSnapshot();
    return inst;
  }

  cancelAssetPlacement(): void {
    this.assetPlacement.cancel();
    this.emitSnapshot();
  }

  // --- R1C: Jump to Revision Target ---
  jumpToRevisionTarget(
    rev: RevisionNote,
  ): { ok: true } | { ok: false; missing: string } {
    this.setCameraProjection(rev.cameraProjection);
    const t = rev.target;
    if (t.kind === 'canvas-layer') {
      const canvas = this.canvases.getCanvas(t.canvasId);
      if (!canvas) return { ok: false, missing: `Canvas "${t.canvasId}" was deleted.` };
      const layer = canvas.layers.find((l) => l.id === t.layerId);
      if (!layer) return { ok: false, missing: `Layer "${t.layerId}" was deleted.` };
      this.canvases.setActiveCanvas(t.canvasId);
      this.canvases.setActiveLayer(t.canvasId, t.layerId);
      if (t.camera) this.cameraRig.setState(t.camera);
    } else if (t.kind === 'bookmark') {
      const idx = this.bookmarks.serialize().findIndex((b) => b.id === t.bookmarkId);
      if (idx < 0) return { ok: false, missing: `Bookmark "${t.bookmarkId}" was deleted.` };
      this.flyToBookmark(t.bookmarkId);
    } else if (t.kind === 'frame') {
      this.setAnimationEnabled(true);
      this.setCurrentFrame(t.frameIndex);
      if (t.camera) this.cameraRig.setState(t.camera);
    } else if (t.kind === 'fill-material') {
      if (!this.fills.has(t.fillId)) {
        return { ok: false, missing: `Fill region "${t.fillId}" was deleted.` };
      }
      this.selectEditFill(t.fillId);
      if (t.camera) this.cameraRig.setState(t.camera);
    }
    this.emitCameraChangeIfNeeded();
    this.emitSnapshot();
    return { ok: true };
  }

  // --- R2: Drawing Guides, Spatial Array, Stencils ---
  setDrawingGuideConfig(patch: Partial<DrawingGuideConfig>): void {
    this.drawingGuideConfig = {
      ...this.drawingGuideConfig,
      ...patch,
      vanishingPoints: patch.vanishingPoints
        ? patch.vanishingPoints.map(([x, y]) => [x, y] as [number, number])
        : this.drawingGuideConfig.vanishingPoints,
    };
    this.rebuildStudioMeshes();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  duplicateSelectedLinearArray(
    count: number,
    spacingMeters: number,
    axisDir: Vec3 = [1, 0, 0],
  ): number {
    const selectedIds = this.tools.getSelection();
    if (selectedIds.length === 0 || count < 2) return 0;
    const offsets = buildLinearArrayOffsets(count, spacingMeters, axisDir, this.measurementConfig);
    const created: StrokeData[] = [];
    for (let copyIdx = 1; copyIdx < offsets.length; copyIdx++) {
      const [ox, oy, oz] = offsets[copyIdx];
      for (const id of selectedIds) {
        const src = this.strokes.get(id);
        if (!src) continue;
        const clone = cloneStroke(src);
        clone.id = this.allocateStrokeId('stroke');
        clone.points = clone.points.map((pt) => ({
          ...pt,
          position: [pt.position[0] + ox, pt.position[1] + oy, pt.position[2] + oz],
        }));
        created.push(clone);
      }
    }
    if (created.length === 0) return 0;
    this.history.execute({
      label: `Linear Array (${count}x)`,
      execute: () => {
        for (const s of created) this.addStrokeInternal(s);
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (const s of created) this.removeStrokeInternal(s.id);
        this.syncStrokeVisibility();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created.length;
  }

  placeStencil(
    stencilId: string,
    position: Vec3 = [0, 0, 0],
    opts?: { rotation?: number; scale?: number; flipX?: boolean },
  ): StencilInstanceData | null {
    const def = BUILT_IN_STENCILS.find((s) => s.id === stencilId);
    if (!def) return null;
    const inst: StencilInstanceData = {
      id: `stencil-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      stencilId: def.id,
      name: def.name,
      position: cloneVec3(position),
      rotation: opts?.rotation ?? 0,
      scale: opts?.scale ?? 1,
      flipX: Boolean(opts?.flipX),
      widthMeters: def.widthMeters,
      heightMeters: def.heightMeters,
      canvasId: this.canvases.getActiveCanvasId(),
      groupId: this.stage.getActiveGroupId(),
    };
    const before = this.stencilInstances.slice();
    const after = [...before, inst];
    this.history.execute({
      label: `Place ${def.name}`,
      execute: () => {
        this.stencilInstances = after;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.stencilInstances = before;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return inst;
  }

  // --- R3: Parametric Modeling & Real-Scale Assets ---
  createVolumeFromFill(
    fillId: string,
    heightMeters = 3,
    wallThicknessMeters = 0.15,
    offsetDirection: 'inward' | 'outward' = 'inward',
  ): { ok: true; volume: ExtrudedVolumeData } | { ok: false; error: string } {
    const fill = this.fills.get(fillId);
    if (!fill) return { ok: false, error: 'Selected fill not found.' };
    const candidate: ExtrudedVolumeData = {
      id: `vol-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: `Volume ${this.extrudedVolumes.length + 1}`,
      groupId: fill.groupId,
      planeOrigin: cloneVec3(fill.planeOrigin),
      planeNormal: cloneVec3(fill.planeNormal),
      planeTangent: cloneVec3(fill.planeTangent),
      contour: fill.contour.map(([u, v]) => [u, v] as [number, number]),
      heightMeters,
      wallThicknessMeters,
      offsetDirection,
      openings: [],
      material: { ...fill.material },
    };
    const test = buildParametricVolumeGeometry(candidate, this.measurementConfig);
    if (!test.ok) return test;
    test.geometry.dispose();

    const before = this.extrudedVolumes.slice();
    const after = [...before, candidate];
    this.history.execute({
      label: 'Extrude Parametric Volume',
      execute: () => {
        this.extrudedVolumes = after;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.extrudedVolumes = before;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return { ok: true, volume: candidate };
  }

  updateVolume(
    volumeId: string,
    patch: Partial<Pick<ExtrudedVolumeData, 'heightMeters' | 'wallThicknessMeters' | 'offsetDirection' | 'name'>>,
  ): { ok: true } | { ok: false; error: string } {
    const idx = this.extrudedVolumes.findIndex((v) => v.id === volumeId);
    if (idx < 0) return { ok: false, error: 'Volume not found.' };
    const updated: ExtrudedVolumeData = { ...this.extrudedVolumes[idx], ...patch };
    const test = buildParametricVolumeGeometry(updated, this.measurementConfig);
    if (!test.ok) return test;
    test.geometry.dispose();

    const before = this.extrudedVolumes.slice();
    const after = before.map((v, i) => (i === idx ? updated : v));
    this.history.execute({
      label: 'Update Parametric Volume',
      execute: () => {
        this.extrudedVolumes = after;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.extrudedVolumes = before;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return { ok: true };
  }

  addVolumeOpening(
    volumeId: string,
    opening: Omit<ExtrudedVolumeOpening, 'id'>,
  ): { ok: true; opening: ExtrudedVolumeOpening } | { ok: false; error: string } {
    const idx = this.extrudedVolumes.findIndex((v) => v.id === volumeId);
    if (idx < 0) return { ok: false, error: 'Volume not found.' };
    const created: ExtrudedVolumeOpening = {
      ...opening,
      id: `open-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    };
    const updated: ExtrudedVolumeData = {
      ...this.extrudedVolumes[idx],
      openings: [...this.extrudedVolumes[idx].openings, created],
    };
    const test = buildParametricVolumeGeometry(updated, this.measurementConfig);
    if (!test.ok) return test;
    test.geometry.dispose();

    const before = this.extrudedVolumes.slice();
    const after = before.map((v, i) => (i === idx ? updated : v));
    this.history.execute({
      label: 'Add Wall Opening',
      execute: () => {
        this.extrudedVolumes = after;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.extrudedVolumes = before;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return { ok: true, opening: created };
  }

  placeRealScaleAsset(
    definitionId: string,
    position: Vec3 = [0, 0, 0],
    rotationYRad = 0,
  ): AssetInstanceData | null {
    const def = this.assetDefinitions.find((d) => d.id === definitionId);
    if (!def) return null;
    const inst = createAssetInstance(def, this.stage.getActiveGroupId(), position, rotationYRad);
    const before = this.assetInstances.slice();
    const after = [...before, inst];
    this.history.execute({
      label: `Place ${def.name}`,
      execute: () => {
        this.assetInstances = after;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.assetInstances = before;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return inst;
  }

  unlinkAssetInstanceById(instanceId: string): AssetInstanceData | null {
    const idx = this.assetInstances.findIndex((i) => i.id === instanceId);
    if (idx < 0) return null;
    const res = unlinkAssetInstance(this.assetInstances[idx], this.assetDefinitions);
    if (!res) return null;
    const beforeDefs = this.assetDefinitions.slice();
    const beforeInsts = this.assetInstances.slice();
    const afterDefs = [...beforeDefs, res.newDefinition];
    const afterInsts = beforeInsts.map((i, k) => (k === idx ? res.updatedInstance : i));
    this.history.execute({
      label: 'Unlink Asset Instance',
      execute: () => {
        this.assetDefinitions = afterDefs;
        this.assetInstances = afterInsts;
        this.rebuildStudioMeshes();
      },
      undo: () => {
        this.assetDefinitions = beforeDefs;
        this.assetInstances = beforeInsts;
        this.rebuildStudioMeshes();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return res.updatedInstance;
  }

  // --- R4: Storyboard Shots & Audio Markers ---
  addStoryboardShot(shot: Omit<StoryboardShotData, 'id'>): StoryboardShotData {
    const created: StoryboardShotData = {
      ...shot,
      id: `shot-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    };
    const before = this.storyboardShots.slice();
    const after = [...before, created];
    this.history.execute({
      label: `Add Shot ${created.name}`,
      execute: () => {
        this.storyboardShots = after;
      },
      undo: () => {
        this.storyboardShots = before;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created;
  }

  reorderStoryboardShots(nextShots: StoryboardShotData[]): void {
    const before = this.storyboardShots.slice();
    const after = nextShots.map((s) => ({ ...s }));
    this.history.execute({
      label: 'Reorder Storyboard Shots',
      execute: () => {
        this.storyboardShots = after;
      },
      undo: () => {
        this.storyboardShots = before;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  addAudioMarker(frame: number, label: string): AudioMarkerData {
    const created: AudioMarkerData = {
      id: `mk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      frame: Math.max(0, Math.trunc(frame)),
      label: label.trim().slice(0, 80) || `Marker F${frame + 1}`,
    };
    const before = this.audioMarkers.slice();
    const after = [...before, created];
    this.history.execute({
      label: 'Add Audio Marker',
      execute: () => {
        this.audioMarkers = after;
      },
      undo: () => {
        this.audioMarkers = before;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created;
  }

  private rebuildStudioMeshes(): void {
    if (!this.studioRoot) return;
    while (this.studioRoot.children.length > 0) {
      const child = this.studioRoot.children[0];
      this.studioRoot.remove(child);
      if (
        child instanceof THREE.Mesh ||
        child instanceof THREE.Line ||
        child instanceof THREE.LineSegments
      ) {
        child.geometry.dispose();
        const mat = child.material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    }

    for (const vol of this.extrudedVolumes ?? []) {
      const built = buildParametricVolumeGeometry(vol, this.measurementConfig);
      if (!built.ok) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: vol.material.color || '#cbd5e1',
        roughness: 0.72,
        metalness: 0.05,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(built.geometry, mat);
      mesh.name = vol.id;
      mesh.visible = this.stage.isGroupVisible(vol.groupId);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.guratStudioExport = {
        name: vol.name || vol.id,
        groupId: vol.groupId,
        material: { ...vol.material },
      };
      this.studioRoot.add(mesh);
    }

    const defsById = new Map((this.assetDefinitions ?? []).map((d) => [d.id, d]));
    for (const inst of this.assetInstances ?? []) {
      if (!inst.visible) continue;
      const def = defsById.get(inst.definitionId);
      if (!def) continue;
      const geo = buildAssetDefinitionGeometry(def, this.measurementConfig);
      const mat = new THREE.MeshStandardMaterial({
        color: def.color || '#9a6b43',
        roughness: 0.65,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = inst.id;
      mesh.visible = inst.visible && this.stage.isGroupVisible(inst.groupId);
      mesh.position.set(...inst.position);
      mesh.rotation.set(...inst.rotation);
      mesh.scale.set(...inst.scale);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.guratStudioExport = {
        name: inst.name || def.name || inst.id,
        groupId: inst.groupId,
        material: { ...createDefaultMaterial(), color: def.color || '#9a6b43' },
      };
      this.studioRoot.add(mesh);
    }

    for (const st of this.stencilInstances ?? []) {
      const def = BUILT_IN_STENCILS.find((s) => s.id === st.stencilId);
      if (!def) continue;
      const polys = buildStencilWorldPolylines(st, def, this.measurementConfig);
      for (const poly of polys) {
        const pts = poly.map(([x, y, z]) => new THREE.Vector3(x, y, z));
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const mat = new THREE.LineBasicMaterial({ color: 0x1e293b });
        const line = new THREE.Line(geo, mat);
        line.userData.guratNonExportGuide = true;
        this.studioRoot.add(line);
      }
    }

    // R2.2: Live Drawing Guide Overlay (Cartesian / Isometric / 1-3pt Perspective)
    if (this.drawingGuideConfig?.gridVisible) {
      const segments = buildDrawingGuideSegments2D(this.drawingGuideConfig, 8);
      if (segments.length > 0) {
        const positions = new Float32Array(segments.length * 6);
        const activeCanvasId = this.canvases.getActiveCanvasId();
        const activeCanvas = activeCanvasId ? this.canvases.getCanvas(activeCanvasId) : null;
        for (let i = 0; i < segments.length; i++) {
          const [[x1, y1], [x2, y2]] = segments[i];
          const base = i * 6;
          if (activeCanvas) {
            positions[base] = x1;
            positions[base + 1] = y1;
            positions[base + 2] = 0.002;
            positions[base + 3] = x2;
            positions[base + 4] = y2;
            positions[base + 5] = 0.002;
          } else {
            // Render on XZ ground plane when no canvas plane is active
            positions[base] = x1;
            positions[base + 1] = 0.003;
            positions[base + 2] = y1;
            positions[base + 3] = x2;
            positions[base + 4] = 0.003;
            positions[base + 5] = y2;
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        const mat = new THREE.LineBasicMaterial({
          color: this.drawingGuideConfig.gridColor || '#64748b',
          transparent: true,
          opacity: this.drawingGuideConfig.assistedDrawing ? 0.58 : 0.34,
          depthWrite: false,
        });
        const guideLines = new THREE.LineSegments(geo, mat);
        guideLines.name = 'gurat-drawing-guide-overlay';
        guideLines.userData.guratNonExportGuide = true;
        if (activeCanvas) {
          guideLines.position.set(...activeCanvas.position);
          guideLines.rotation.set(...activeCanvas.rotation);
          guideLines.scale.set(...activeCanvas.scale);
        }
        this.studioRoot.add(guideLines);
      }
    }
  }

  private collectExportableStudioMeshes(): ExtraExportMesh[] {
    const out: ExtraExportMesh[] = [];
    for (const child of this.studioRoot.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const meta = child.userData?.guratStudioExport as
        | { name: string; groupId: string; material: StrokeMaterialConfig }
        | undefined;
      if (!meta) continue;
      out.push({
        name: meta.name,
        groupId: meta.groupId,
        mesh: child,
        material: meta.material,
      });
    }
    return out;
  }

  private buildExportUnitComment(): string {
    if (this.measurementConfig?.calibrated && this.measurementConfig.metersPerWorldUnit > 0) {
      const unit = this.measurementConfig.displayUnit || 'm';
      const factor = Number(this.measurementConfig.metersPerWorldUnit.toFixed(6));
      return `Units: ${unit} (1 world unit = ${factor} m)`;
    }
    return 'Units: uncalibrated world units';
  }

  updateFillTexture(fillId: string, texture: FillTextureConfig | null): boolean {
    const existing = this.fills.get(fillId);
    if (!existing) return false;
    if (texture !== null) {
      const valid = validateImageDataUrl(texture.imageDataUrl);
      if (!valid.ok) {
        this.emitToast(valid.error);
        return false;
      }
    }
    const before = cloneFill(existing);
    const after = cloneFill(existing);
    if (texture === null) {
      delete after.texture;
    } else {
      after.texture = cloneFillTexture(texture);
    }

    this.history.execute({
      label: texture ? 'Update Fill Texture' : 'Remove Fill Texture',
      execute: () => {
        this.replaceFillInternal(after);
        this.activeEditFillId = after.id;
      },
      undo: () => {
        this.replaceFillInternal(before);
        this.activeEditFillId = before.id;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  addReferenceSwatch(input: {
    name: string;
    imageDataUrl: string;
    aspect: number;
    kind: ReferenceSwatchKind;
  }): ReferenceSwatchItem {
    const valid = validateImageDataUrl(input.imageDataUrl);
    if (!valid.ok) {
      throw new Error(valid.error);
    }
    const item: ReferenceSwatchItem = {
      id: `swatch-${this.swatchIdSeq++}`,
      name: input.name.trim().slice(0, 80) || 'Reference',
      imageDataUrl: input.imageDataUrl,
      aspect: Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : 1,
      kind: input.kind === 'texture' ? 'texture' : 'reference',
    };
    const before = this.referenceSwatches.map((s) => ({ ...s }));
    const after = [...before, item];
    this.history.execute({
      label: item.kind === 'texture' ? 'Add Material Texture' : 'Add Reference Image',
      execute: () => {
        this.referenceSwatches = after.map((s) => ({ ...s }));
      },
      undo: () => {
        this.referenceSwatches = before.map((s) => ({ ...s }));
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return { ...item };
  }

  deleteReferenceSwatch(id: string): boolean {
    const idx = this.referenceSwatches.findIndex((s) => s.id === id);
    if (idx < 0) return false;
    const removed = this.referenceSwatches[idx];
    const before = this.referenceSwatches.map((s) => ({ ...s }));
    const after = before.filter((s) => s.id !== id);
    this.history.execute({
      label: 'Delete Reference Swatch',
      execute: () => {
        this.referenceSwatches = after.map((s) => ({ ...s }));
        if (this.activeFillTexture?.imageDataUrl === removed.imageDataUrl) {
          this.activeFillTexture = null;
        }
      },
      undo: () => {
        this.referenceSwatches = before.map((s) => ({ ...s }));
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  addReferenceImageGuide(
    dataUrl: string,
    aspect: number,
    name?: string,
    opacity = 0.85,
  ): GuideData | null {
    const valid = validateImageDataUrl(dataUrl);
    if (!valid.ok) {
      this.emitToast(valid.error);
      return null;
    }
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const created = this.guides.createReferenceImageGuide(
      dataUrl,
      aspect,
      [target.x, target.y, target.z],
      name,
      opacity,
    );
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Add Reference Image',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast('Reference image added');
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return created;
  }

  placeReferenceSwatchIn3D(id: string): GuideData | null {
    const swatch = this.referenceSwatches.find((s) => s.id === id);
    if (!swatch) return null;
    return this.addReferenceImageGuide(swatch.imageDataUrl, swatch.aspect, swatch.name, 0.85);
  }

  smoothSelectedStrokes(strength = 0.5): boolean {
    const changed = this.tools.smoothSelectedStrokes(strength);
    if (!changed) return false;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  simplifySelectedStrokes(tolerance = 0.02): boolean {
    const changed = this.tools.simplifySelectedStrokes(tolerance);
    if (!changed) return false;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  adjustSelectedStrokeThickness(factor: number): boolean {
    const changed = this.tools.adjustSelectedStrokeThickness(factor);
    if (!changed) return false;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  editVectorNode(action: NodeAction): { image: string; apply: () => void } | undefined {
    const id = this.editingCurveStrokeId;
    if (!id || this.guardViewerMode() || !this.isStrokeCurveEditable(id) || this.curveDragState) return;
    const stroke = this.strokes.get(id);
    if (!stroke) return;
    const path = recoverPath(stroke.points);
    if (!path) {
      this.emitToast('Choose a Vector Pen or Pencil path.');
      return;
    }
    const i = Math.min(this.vectorNodeIndex, path.nodes.length - 1);
    const segment = !path.closed && i === path.nodes.length - 1 ? i - 1 : i;
    const parts = action === 'knife' ? splitPath(path, segment, .5)
      : [editNode(path, action === 'insert' ? segment : i, action)];
    const before = cloneStroke(stroke);
    const after = parts.map((part, n) => ({
      ...cloneStroke(stroke), id: n ? crypto.randomUUID() : id, points: samplePath(part),
    }));
    const command = {
      label: 'Vector ' + action,
      execute: () => {
        this.replaceStrokeInternal(after[0]);
        if (after[1]) this.addStrokeInternal(after[1]);
      },
      undo: () => {
        if (after[1]) this.removeStrokeInternal(after[1].id);
        this.replaceStrokeInternal(before);
      },
    };
    let expected = stroke;
    const apply = () => {
      if (this.disposed || this.guardViewerMode()) return;
      if (this.strokes.get(id) !== expected || !this.isStrokeCurveEditable(id)) {
        this.emitToast('The path changed. Preview the edit again.');
        return;
      }
      this.history.execute(command);
      this.vectorNodeIndex = action === 'insert' ? segment + 1 : Math.min(i, parts[0].nodes.length - 1);
      this.updateSelectionOverlay();
      this.updateCurveHandlesOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    };
    if (stroke.pixelPaint && (action === 'knife' || action === 'insert')) {
      const mesh = this.strokeMeshes.get(id);
      const paint = mesh && this.pixelBrush.record(mesh);
      if (!paint?.layout) {
        this.emitToast('No surface coordinates are available for this brush.');
        return;
      }
      const fraction = midpointDistance(path, segment);
      const wasRemote = this.isApplyingRemoteOp;
      try {
        for (const [index, part] of after.entries()) {
          const geometry = buildStrokeGeometry(part);
          try {
            const side = action === 'insert' ? 'insert' : path.closed ? 'loop' : index ? 'right' : 'left';
            const map = splitCoordinates(paint.layout.anchors.length - 1, segment, fraction, side);
            part.pixelPaint = splitPaint(paint, geometry, map);
          } finally { geometry.dispose(); }
        }
        // Capture the proposed result synchronously without history, autosave or relay.
        this.isApplyingRemoteOp = true;
        try {
          command.execute();
          const image = this.exportImage({format:'png',scale:1,transparentBackground:false,maxWidth:1200});
          return {image,apply};
        } finally {
          command.undo();
          expected = this.strokes.get(id)!;
        }
      } catch {
        this.emitToast('Could not preview the surface paint. The path was kept intact.');
        return;
      } finally { this.isApplyingRemoteOp = wasRemote; }
    }
    apply();
  }

  setCurveEditMode(enabled: boolean): void {
    this.vectorNodeIndex = 0;
    this.curveDragState = null;
    if (!enabled) {
      this.editingCurveStrokeId = null;
      this.clearCurveHandlesOverlay();
      this.emitSnapshot();
      return;
    }
    const sel = this.tools.getSelection();
    if (sel.length !== 1 || !this.isStrokeCurveEditable(sel[0])) {
      this.editingCurveStrokeId = null;
      this.clearCurveHandlesOverlay();
      this.emitSnapshot();
      return;
    }
    this.editingCurveStrokeId = sel[0];
    this.updateCurveHandlesOverlay();
    this.emitSnapshot();
  }

  setNavigationMode(mode: NavigationMode): void {
    this.input.setNavigationMode(mode);
    this.emitSnapshot();
  }

  setTouchOrbitMode(enabled: boolean): void {
    this.input.setTouchOrbitMode(enabled);
    this.emitSnapshot();
  }

  setAdaptiveInputSettings(patch: Partial<AdaptiveInputSettings>): void {
    const current = this.adaptiveInputSettings ?? createDefaultAdaptiveInputSettings();
    this.adaptiveInputSettings = sanitizeAdaptiveInputSettings({
      ...current,
      ...patch,
    });
    if (this.input) {
      this.input.setStylusOnlyDraw(this.adaptiveInputSettings.stylusOnlyDraw);
    }
    this.emitSnapshot();
  }

  getAdaptiveInputSettings(): AdaptiveInputSettings {
    return {
      ...(this.adaptiveInputSettings ?? createDefaultAdaptiveInputSettings()),
    };
  }

  startDrawGuideMode(active: boolean): void {
    this.cancelTransientDrawings();
    this.isDrawingGuide = active;
    this.emitSnapshot();
  }

  addPrimitiveGuide(kind: PrimitiveKind): void {
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const created = this.guides.createPrimitiveGuide(kind, [target.x, target.y, target.z]);
    const after = this.guides.serialize();

    // Active Drawing Surface Rule: activating a 3D Guide deactivates any active Canvas Plane.
    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: `Add ${kind} Guide`,
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        if (this.selectedGuideId === created.id) {
          this.selectedGuideId = null;
        }
        this.canvases.setActiveCanvas(prevCanvasId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  createLoftFromSelectedStrokes(tension = 0.5): boolean {
    const selectedIds = this.tools.getSelection();
    const curves: Vec3[][] = [];
    for (const id of selectedIds) {
      const stroke = this.strokes.get(id);
      if (!stroke || stroke.points.length < 2) continue;
      curves.push(this.getStrokeWorldPositions(stroke));
    }
    if (curves.length < 2) return false;

    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const prevStrokeSel = [...selectedIds];
    const prevFillSel = this.tools.getSelectedFillIds();

    const created = this.guides.createLoftGuide(curves, tension);
    if (!created) return false;
    const after = this.guides.serialize();

    // Active Drawing Surface Rule: activating a new Loft Guide clears any active Canvas Plane.
    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Create Loft Guide',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.tools.clearSelection();
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.tools.setSelection(prevStrokeSel);
        this.tools.setSelectedFills(prevFillSel);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast('Loft guide created');
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return true;
  }

  setGuideLoftTension(id: string, tension: number): void {
    const existing = this.guides.getGuide(id);
    if (!existing || existing.type !== 'loft' || !existing.loftCurves || !Number.isFinite(tension)) {
      return;
    }
    const clamped = clamp(tension, 0, 1);
    if (Math.abs((existing.loftTension ?? 0.5) - clamped) < 1e-6) return;
    const before = this.guides.serialize();
    if (!this.guides.setLoftTension(id, clamped)) return;
    const after = this.guides.serialize();
    this.history.pushExecuted({
      label: 'Adjust Loft Tension',
      execute: () => {
        this.restoreGuideSnapshot(after);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  bendGuide(id: string, bendAngle: number, bendAxis: 'x' | 'y' = 'x'): void {
    const existing = this.guides.getGuide(id);
    if (!existing || !Number.isFinite(bendAngle)) return;
    const clamped = clamp(bendAngle, -Math.PI, Math.PI);
    if (
      existing.type === 'bent' &&
      Math.abs((existing.bendAngle ?? 0) - clamped) < 1e-6 &&
      (existing.bendAxis ?? 'x') === bendAxis
    ) {
      return;
    }
    const before = this.guides.serialize();
    if (!this.guides.bendGuide(id, clamped, bendAxis)) return;
    const after = this.guides.serialize();
    this.history.pushExecuted({
      label: 'Bend Guide',
      execute: () => {
        this.restoreGuideSnapshot(after);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  revolveSelectedStroke(segments = 32): boolean {
    const selectedIds = this.tools.getSelection();
    if (selectedIds.length !== 1) return false;
    const stroke = this.strokes.get(selectedIds[0]);
    if (!stroke || stroke.points.length < 2) return false;
    const profile = this.getStrokeWorldPositions(stroke);

    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const prevStrokeSel = [...selectedIds];
    const prevFillSel = this.tools.getSelectedFillIds();

    const created = this.guides.createRevolveGuide(profile, undefined, segments);
    if (!created) return false;
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Create Revolve Guide',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.tools.clearSelection();
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.tools.setSelection(prevStrokeSel);
        this.tools.setSelectedFills(prevFillSel);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast('Revolve guide created');
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return true;
  }

  async importReferenceImage(file: File): Promise<boolean> {
    let loaded: { name: string; dataUrl: string; aspect: number };
    try {
      loaded = await loadReferenceImageFile(file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load reference image.';
      this.emitToast(msg);
      return false;
    }
    if (this.disposed) return false;

    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const created = this.guides.createReferenceImageGuide(
      loaded.dataUrl,
      loaded.aspect,
      [target.x, target.y, target.z],
      loaded.name,
    );
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Import Reference Image',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast('Reference image added');
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  importSvgPolylines(
    polylines: Array<{
      points: Array<[number, number]>;
      color: string;
      width: number;
      opacity: number;
      closed: boolean;
    }>,
    label?: string,
  ): number {
    if (this.disposed || !Array.isArray(polylines) || polylines.length === 0) {
      return 0;
    }

    const origin = this.cameraRig.getTarget();
    const mode = this.guides.getDefaultPlaneMode();
    const right = new THREE.Vector3();
    const up = new THREE.Vector3();
    const planeNormal = new THREE.Vector3();

    if (mode === 'ground') {
      right.set(1, 0, 0);
      up.set(0, 0, -1);
      planeNormal.set(0, 1, 0);
    } else if (mode === 'xy') {
      right.set(1, 0, 0);
      up.set(0, 1, 0);
      planeNormal.set(0, 0, 1);
    } else if (mode === 'yz') {
      right.set(0, 0, -1);
      up.set(0, 1, 0);
      planeNormal.set(1, 0, 0);
    } else {
      const forward = new THREE.Vector3();
      this.getCameraBasis(right, up, forward);
      planeNormal.copy(forward).negate().normalize();
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let maxAbs = 0;
    for (const poly of polylines) {
      if (!poly || !Array.isArray(poly.points)) continue;
      for (const pt of poly.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const x = pt[0];
        const y = pt[1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        const abs = Math.max(Math.abs(x), Math.abs(y));
        if (abs > maxAbs) maxAbs = abs;
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
      return 0;
    }

    const WORLD_WIDTH = 3.0;
    const isNormalized = maxAbs <= 1.5;
    const cx = isNormalized ? 0 : (minX + maxX) * 0.5;
    const cy = isNormalized ? 0 : (minY + maxY) * 0.5;
    const span = isNormalized ? 2.0 : Math.max(1e-4, maxX - minX, maxY - minY);
    const scale = WORLD_WIDTH / span;

    const activeGroupId = this.stage.getActiveGroupId();
    const brushId = this.brushId || DEFAULT_BRUSH_ID;
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const normalVec: Vec3 = [planeNormal.x, planeNormal.y, planeNormal.z];

    const createdStrokes: StrokeData[] = [];
    for (const poly of polylines) {
      if (!poly || !Array.isArray(poly.points) || poly.points.length < 2) continue;
      const valid2D: Array<[number, number]> = [];
      for (const pt of poly.points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
        valid2D.push([pt[0], pt[1]]);
      }
      if (valid2D.length < 2) continue;

      if (poly.closed) {
        const first = valid2D[0];
        const last = valid2D[valid2D.length - 1];
        if (Math.hypot(last[0] - first[0], last[1] - first[1]) > 1e-5) {
          valid2D.push([first[0], first[1]]);
        }
      }

      const count = valid2D.length;
      const points: StrokePoint[] = valid2D.map(([u, v], idx) => {
        const sx = (u - cx) * scale;
        const sy = (v - cy) * scale;
        return {
          position: [
            origin.x + right.x * sx + up.x * sy,
            origin.y + right.y * sx + up.y * sy,
            origin.z + right.z * sx + up.z * sy,
          ],
          normal: cloneVec3(normalVec),
          pressure: 1,
          tilt: [0, 0],
          t: count > 1 ? idx / (count - 1) : 0,
        };
      });

      const strokeWidth = Number.isFinite(poly.width) ? poly.width : 2;
      const strokeOpacity = Number.isFinite(poly.opacity) ? clamp(poly.opacity, 0.05, 1) : 1;
      const strokeColor =
        typeof poly.color === 'string' && poly.color.trim().length > 0
          ? poly.color.trim()
          : this.material.color;

      createdStrokes.push({
        id: this.allocateStrokeId('svg'),
        groupId: activeGroupId,
        guideId: null,
        ...(animConfig.enabled ? { frameIndex: animConfig.currentFrame } : {}),
        brushId,
        dimensionMode: this.brushDimensionMode,
        size: clamp(strokeWidth * 0.012, 0.008, 0.25),
        material: {
          ...this.material,
          color: strokeColor,
          opacity: strokeOpacity,
        },
        points,
      });
    }

    if (createdStrokes.length === 0) {
      return 0;
    }

    const commandLabel = label?.trim() ? `Import SVG (${label.trim()})` : 'Import SVG';
    this.history.execute({
      label: commandLabel,
      execute: () => {
        for (const stroke of createdStrokes) {
          this.addStrokeInternal(cloneStroke(stroke));
        }
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
      undo: () => {
        for (let i = createdStrokes.length - 1; i >= 0; i--) {
          this.removeStrokeInternal(createdStrokes[i].id);
        }
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
    });
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return createdStrokes.length;
  }

  async importLayeredArtwork(doc: {
    documentName: string;
    width: number;
    height: number;
    layers: ImportedArtworkLayer[];
  }): Promise<number> {
    if (this.disposed || !doc || !Array.isArray(doc.layers) || doc.layers.length === 0) {
      return 0;
    }

    const aspectRaw = doc.width / Math.max(1, doc.height);
    const aspect = Number.isFinite(aspectRaw) && aspectRaw > 0 ? aspectRaw : 1;
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;

    const layersBottomUp = [...doc.layers].reverse();
    const LAYER_Z_STEP = 0.035;
    let importedCount = 0;
    let lastCreatedGuideId: string | null = null;
    let lastVisibleGuideId: string | null = null;

    for (let idx = 0; idx < layersBottomUp.length; idx++) {
      const layer = layersBottomUp[idx];
      if (!layer) continue;
      const valid = validateImageDataUrl(layer.dataUrl);
      if (!valid.ok) continue;

      const guideName =
        layer.name && layer.name.trim().length > 0
          ? layer.name.trim()
          : `${doc.documentName || 'Artwork'} Layer ${importedCount + 1}`;
      const opacity = Number.isFinite(layer.opacity) ? clamp(layer.opacity, 0.05, 1) : 1;
      const pos: Vec3 = [target.x, target.y, target.z + importedCount * LAYER_Z_STEP];

      const created = this.guides.createReferenceImageGuide(
        layer.dataUrl,
        aspect,
        pos,
        guideName,
        opacity,
      );
      if (layer.visible === false) {
        this.guides.setGuideVisible(created.id, false);
      } else {
        lastVisibleGuideId = created.id;
      }
      lastCreatedGuideId = created.id;
      importedCount++;
    }

    if (importedCount === 0) {
      return 0;
    }

    const selectedId = lastVisibleGuideId ?? lastCreatedGuideId;
    if (selectedId) {
      this.guides.setActiveGuide(selectedId);
    }
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = selectedId;
    this.tools.clearSelection();

    const docLabel = doc.documentName?.trim() || 'Layered Artwork';
    this.history.pushExecuted({
      label: `Import ${docLabel}`,
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = selectedId;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return importedCount;
  }

  async importReferenceModel(file: File): Promise<boolean> {
    let loaded: LoadedReferenceMesh;
    try {
      loaded = await loadReferenceModelFile(file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load 3D reference model.';
      this.emitToast(msg);
      return false;
    }
    if (this.disposed) return false;
    return this.addImportedMeshGuide(loaded) !== null;
  }

  addImportedMeshGuide(loaded: LoadedReferenceMesh): GuideData | null {
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const created = this.guides.createImportedMeshGuide(
      loaded.positions,
      loaded.indices,
      [target.x, target.y, target.z],
      loaded.name,
    );
    if (!created) {
      this.emitToast('Model has no valid mesh geometry');
      return null;
    }
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Import 3D Guide',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast(`3D guide active: ${created.name}`);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created;
  }

  addGuideFromTemplate(
    template: Omit<GuideData, 'id'>,
    nameOverride?: string,
  ): GuideData | null {
    const target = this.cameraRig.getTarget();
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const prevSelectedGuideId = this.selectedGuideId;
    const prevSelectedCanvasId = this.selectedCanvasId;
    const prevSelectedLightId = this.selectedLightId;
    const created = this.guides.createGuideFromData(
      template,
      [target.x, target.y, target.z],
      nameOverride,
    );
    if (!created) {
      this.emitToast('Guide template has no valid geometry');
      return null;
    }
    const after = this.guides.serialize();

    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = created.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: `Insert Guide Template: ${created.name}`,
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = created.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.selectedGuideId = prevSelectedGuideId;
        this.canvases.setActiveCanvas(prevCanvasId);
        this.selectedCanvasId = prevSelectedCanvasId;
        this.selectedLightId = prevSelectedLightId;
        this.lights?.setSelectedLightId(prevSelectedLightId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast(`Guide template added: ${created.name}`);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return created;
  }

  exportGuideAsObj(guideId: string): { name: string; objText: string } | null {
    const guide = this.guides.getGuide(guideId);
    const mesh = this.guides.getGuideMesh(guideId);
    if (!guide || !mesh || !mesh.geometry) {
      return null;
    }
    mesh.updateMatrixWorld(true);
    const objText = exportGuideGeometryToObj(guide.name, mesh.geometry, mesh.matrixWorld);
    return { name: guide.name, objText };
  }

  setReferenceGuideOpacity(id: string, opacity: number): void {
    const existing = this.guides.getGuide(id);
    if (!existing || existing.type !== 'reference-image' || !Number.isFinite(opacity)) return;
    const clamped = clamp(opacity, 0.05, 1);
    if (Math.abs((existing.referenceOpacity ?? 0.75) - clamped) < 1e-6) return;
    const before = this.guides.serialize();
    if (!this.guides.setReferenceOpacity(id, clamped)) return;
    const after = this.guides.serialize();
    this.history.pushExecuted({
      label: 'Change Reference Opacity',
      execute: () => {
        this.restoreGuideSnapshot(after);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        this.updateSelectionOverlay();
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setActiveGuide(id: string | null): void {
    this.guides.setActiveGuide(id);
    if (id !== null) {
      this.canvases.setActiveCanvas(null);
      this.selectedCanvasId = null;
    } else if (this.selectedGuideId !== null) {
      this.selectedGuideId = null;
    }
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setDefaultPlaneMode(mode: DefaultPlaneMode): void {
    this.guides.setDefaultPlaneMode(mode);
    this.updateAxisPlaneOverlay();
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
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  duplicateGuide(id: string): void {
    if (!this.guides.getGuide(id)) return;
    const before = this.guides.serialize();
    const prevCanvasId = this.canvases.getActiveCanvasId();
    const copy = this.guides.duplicateGuide(id);
    if (!copy) return;
    const after = this.guides.serialize();

    // Active Drawing Surface Rule: duplicating/activating a 3D Guide deactivates any active Canvas Plane.
    this.canvases.setActiveCanvas(null);
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.selectedGuideId = copy.id;
    this.tools.clearSelection();
    this.history.pushExecuted({
      label: 'Duplicate Guide',
      execute: () => {
        this.canvases.setActiveCanvas(null);
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.restoreGuideSnapshot(after);
        this.selectedGuideId = copy.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreGuideSnapshot(before);
        if (this.selectedGuideId === copy.id) {
          this.selectedGuideId = null;
        }
        this.canvases.setActiveCanvas(prevCanvasId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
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
    this.emitCollabScenePatch();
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
      this.selectedCanvasId = null;
      this.clearSelectedLight();
      this.canvases.setActiveCanvas(null);
      this.guides.setActiveGuide(id);
    }
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  addSceneLight(kind: 'point' | 'spot'): SceneLightData {
    this.cancelActiveJoystickTransform();
    const target = this.cameraRig.getTarget();
    const before = this.lights.serialize();
    const prevSel = this.captureSelectionSnapshot();
    const created = this.lights.createLight(kind, [
      target.x,
      target.y + LIGHT_SPAWN_HEIGHT,
      target.z,
    ]);
    const after = this.lights.serialize();
    const nextSel: SelectionSnapshot = {
      lightId: created.id,
      canvasId: null,
      guideId: null,
      strokeIds: [],
      fillIds: [],
    };

    this.tools.clearSelection();
    this.selectedGuideId = null;
    this.selectedCanvasId = null;
    this.selectedLightId = created.id;
    this.lights.setSelectedLightId(created.id);
    this.normalizeTransformModeForLight(created.kind);
    this.recordLightCommand(
      kind === 'spot' ? 'Add Spot Light' : 'Add Point Light',
      before,
      after,
      prevSel,
      nextSel,
    );
    return created;
  }

  updateSceneLight(id: string, patch: Partial<Omit<SceneLightData, 'id'>>): void {
    if (!this.lights.getLight(id)) return;
    const before = this.lights.serialize();
    if (!this.lights.updateLight(id, patch)) return;
    const updated = this.lights.getLight(id);
    if (updated && id === this.selectedLightId) {
      this.normalizeTransformModeForLight(updated.kind);
    }
    const after = this.lights.serialize();
    const sel = this.captureSelectionSnapshot();
    this.recordLightCommand('Update Light', before, after, sel, sel);
  }

  deleteSceneLight(id: string): void {
    if (!this.lights.getLight(id)) return;
    this.cancelActiveJoystickTransform();
    const before = this.lights.serialize();
    const prevSel = this.captureSelectionSnapshot();
    if (!this.lights.deleteLight(id)) return;
    const after = this.lights.serialize();
    const nextSel: SelectionSnapshot =
      this.selectedLightId === id
        ? {
            lightId: null,
            canvasId: null,
            guideId: null,
            strokeIds: [],
            fillIds: [],
          }
        : prevSel;
    this.selectedLightId = nextSel.lightId;
    this.lights.setSelectedLightId(nextSel.lightId);
    this.recordLightCommand('Delete Light', before, after, prevSel, nextSel);
  }

  private normalizeTransformModeForLight(kind: SceneLightData['kind']): void {
    if (
      (kind === 'point' && this.transformMode !== 'move') ||
      (kind === 'spot' && this.transformMode === 'scale')
    ) {
      this.transformMode = 'move';
      this.transformControls.setMode(toTransformControlsMode('move'));
    }
  }

  selectLight(id: string | null): void {
    const light = id !== null ? this.lights.getLight(id) : null;
    if (id !== null && !light) {
      return;
    }
    this.cancelActiveJoystickTransform();
    this.selectedLightId = id;
    this.lights.setSelectedLightId(id);
    if (light) {
      this.tools.clearSelection();
      this.selectedGuideId = null;
      this.selectedCanvasId = null;
      this.normalizeTransformModeForLight(light.kind);
    }
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  createCanvasPlane(
    mode: 'view' | 'parallel-front' | 'parallel-back' | 'wall-x' | 'wall-z',
  ): void {
    const target = this.cameraRig.getTarget();
    const beforeCanvases = this.canvases.serialize();
    const prevGuideId = this.guides.getActiveGuideId();

    let created: CanvasPlaneData | null = null;
    if (mode === 'view') {
      created = this.canvases.createViewAlignedCanvas(this.cameraRig.camera, target);
    } else if (mode === 'parallel-front' || mode === 'parallel-back') {
      const sourceId = this.canvases.getActiveCanvasId();
      const offset = mode === 'parallel-front' ? PARALLEL_CANVAS_OFFSET : -PARALLEL_CANVAS_OFFSET;
      if (sourceId) {
        created = this.canvases.createParallelCanvas(sourceId, offset);
      } else {
        this.cameraRig.camera.getWorldDirection(_camDir).normalize();
        const shifted = target.clone().addScaledVector(_camDir, -offset);
        created = this.canvases.createViewAlignedCanvas(this.cameraRig.camera, shifted);
      }
    } else if (mode === 'wall-x') {
      created = this.canvases.createPerpendicularCanvas(this.cameraRig.camera, target, 'x');
    } else {
      created = this.canvases.createPerpendicularCanvas(this.cameraRig.camera, target, 'z');
    }
    if (!created) return;

    const afterCanvases = this.canvases.serialize();
    const createdId = created.id;
    this.guides.setActiveGuide(null);
    this.selectedGuideId = null;
    this.clearSelectedLight();
    this.selectedCanvasId = createdId;
    this.tools.clearSelection();

    this.history.pushExecuted({
      label: 'Create Canvas Plane',
      execute: () => {
        this.restoreCanvasSnapshot(afterCanvases);
        this.guides.setActiveGuide(null);
        this.selectedGuideId = null;
        this.selectedCanvasId = createdId;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreCanvasSnapshot(beforeCanvases);
        this.guides.setActiveGuide(prevGuideId);
        if (this.selectedCanvasId === createdId) {
          this.selectedCanvasId = null;
        }
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  createPortalFrame(): void {
    const target = this.cameraRig.getTarget();
    const beforeCanvases = this.canvases.serialize();
    const prevGuideId = this.guides.getActiveGuideId();

    const canvas = this.canvases.createPortalFrameCanvas(this.cameraRig.camera, target);
    const artwork = createPortalFrameArtwork({
      canvasId: canvas.id,
      layerId: canvas.activeLayerId,
      groupId: this.stage.getActiveGroupId(),
      backgroundColor: this.stage.getEnvironment().backgroundColor,
      fillId: this.allocateFillId('fill'),
      borderStrokeId: this.allocateStrokeId('stroke'),
    });

    this.addFillInternal(artwork.fill);
    this.addStrokeInternal(artwork.borderStroke);
    const afterCanvases = this.canvases.serialize();
    const fillSnap = cloneFill(artwork.fill);
    const strokeSnap = cloneStroke(artwork.borderStroke);

    this.guides.setActiveGuide(null);
    this.selectedGuideId = null;
    this.clearSelectedLight();
    this.selectedCanvasId = canvas.id;
    this.tools.clearSelection();

    this.history.pushExecuted({
      label: 'Create Portal Frame',
      execute: () => {
        this.restoreCanvasSnapshot(afterCanvases);
        this.addFillInternal(cloneFill(fillSnap));
        this.addStrokeInternal(cloneStroke(strokeSnap));
        this.guides.setActiveGuide(null);
        this.selectedGuideId = null;
        this.selectedCanvasId = canvas.id;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.removeFillInternal(fillSnap.id);
        this.removeStrokeInternal(strokeSnap.id);
        this.restoreCanvasSnapshot(beforeCanvases);
        this.guides.setActiveGuide(prevGuideId);
        if (this.selectedCanvasId === canvas.id) {
          this.selectedCanvasId = null;
        }
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  togglePlaneFocus(): void {
    if (this.cameraRig.hasPlaneFocus) {
      this.cameraRig.exitPlaneFocus();
    } else {
      const id = this.canvases.getActiveCanvasId();
      if (!id) return;
      const plane = this.canvases.getCanvas(id);
      const group = this.canvases.getCanvasGroup(id);
      if (!plane || !group) return;
      this.cameraRig.focusPlane(group, plane.width, plane.height);
    }
    this.transformControls.camera = this.cameraRig.camera;
    this.emitCameraChangeIfNeeded();
    this.emitSnapshot();
  }

  setActiveCanvas(id: string | null): void {
    if (id !== null && !this.canvases.getCanvas(id)) return;
    if (this.cameraRig.hasPlaneFocus && id !== this.canvases.getActiveCanvasId()) this.togglePlaneFocus();
    this.canvases.setActiveCanvas(id);
    if (id !== null) {
      this.guides.setActiveGuide(null);
      this.selectedGuideId = null;
    } else if (this.selectedCanvasId !== null) {
      this.selectedCanvasId = null;
    }
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  selectCanvasForTransform(id: string | null): void {
    if (id !== null && !this.canvases.getCanvas(id)) return;
    this.cancelActiveJoystickTransform();
    this.selectedCanvasId = id;
    if (id !== null) {
      this.tools.clearSelection();
      this.selectedGuideId = null;
      this.clearSelectedLight();
      this.guides.setActiveGuide(null);
      this.canvases.setActiveCanvas(id);
    }
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  setCanvasHingePreset(canvasId: string, edge: HingeEdgePreset): void {
    if (!this.canvases.getCanvas(canvasId)) return;
    this.bookmarks.interrupt();
    this.bookmarks.clearTransientHingeAngles();
    this.canvases.applyTransientHingeAngles(null);
    this.hadTransientBookmarkHinges = false;
    const before = this.canvases.serialize();
    if (!this.canvases.setCanvasHingePreset(canvasId, edge)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Set Canvas Hinge', before, after);
  }

  setCanvasHingeAngle(canvasId: string, angleRad: number): void {
    const existing = this.canvases.getCanvas(canvasId);
    if (!existing || !existing.hinge?.enabled || !Number.isFinite(angleRad)) return;
    this.bookmarks.interrupt();
    this.bookmarks.clearTransientHingeAngles();
    this.canvases.applyTransientHingeAngles(null);
    this.hadTransientBookmarkHinges = false;
    const before = this.canvases.serialize();
    if (!this.canvases.setCanvasHingeAngle(canvasId, angleRad)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Rotate Canvas Hinge', before, after);
  }

  setCanvasVisible(id: string, visible: boolean): void {
    const existing = this.canvases.getCanvas(id);
    if (!existing || existing.visible === visible) return;
    const before = this.canvases.serialize();
    this.canvases.setCanvasVisible(id, visible);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Visibility', before, after);
  }

  setCanvasLocked(id: string, locked: boolean): void {
    const existing = this.canvases.getCanvas(id);
    if (!existing || existing.locked === locked) return;
    const before = this.canvases.serialize();
    this.canvases.setCanvasLocked(id, locked);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Lock', before, after);
  }

  setCanvasClipToBounds(id: string, clip: boolean): void {
    const existing = this.canvases.getCanvas(id);
    if (!existing || existing.clipToBounds === clip) return;
    const before = this.canvases.serialize();
    this.canvases.setCanvasClipToBounds(id, clip);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Clip Bounds', before, after);
  }

  shiftCanvasDepth(canvasId: string, delta: number): boolean {
    if (!this.canvases.getCanvas(canvasId) || !Number.isFinite(delta) || Math.abs(delta) < 1e-6) {
      return false;
    }
    const before = this.canvases.serialize();
    if (!this.canvases.shiftCanvasDepth(canvasId, delta)) return false;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Shift Canvas Depth', before, after);
    return true;
  }

  /**
   * Creates a 3-plane spatial depth stack (Background, Midground, Foreground) aligned
   * to the current view so artists can sketch architectural layers with immediate 3D parallax.
   */
  createDepthStack(spacing = 1.8): boolean {
    const step = Number.isFinite(spacing) && spacing > 0.1 ? spacing : 1.8;
    const target = this.cameraRig.getTarget();
    const beforeCanvases = this.canvases.serialize();
    const prevGuideId = this.guides.getActiveGuideId();

    this.cameraRig.camera.getWorldDirection(_camDir).normalize();
    const backTarget = target.clone().addScaledVector(_camDir, step);
    const frontTarget = target.clone().addScaledVector(_camDir, -step);

    this.canvases.createViewAlignedCanvas(this.cameraRig.camera, backTarget, 'Background');
    const mid = this.canvases.createViewAlignedCanvas(this.cameraRig.camera, target, 'Midground');
    this.canvases.createViewAlignedCanvas(this.cameraRig.camera, frontTarget, 'Foreground');
    this.canvases.setActiveCanvas(mid.id);

    const afterCanvases = this.canvases.serialize();
    this.guides.setActiveGuide(null);
    this.selectedGuideId = null;
    this.clearSelectedLight();
    this.selectedCanvasId = null;
    this.tools.clearSelection();

    this.history.pushExecuted({
      label: 'Create 3-Depth Spatial Stack',
      execute: () => {
        this.restoreCanvasSnapshot(afterCanvases);
        this.guides.setActiveGuide(null);
        this.selectedGuideId = null;
        this.selectedCanvasId = null;
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreCanvasSnapshot(beforeCanvases);
        this.guides.setActiveGuide(prevGuideId);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitToast('3-depth stack ready (Background, Midground, Foreground)');
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
    return true;
  }

  /**
   * Moves currently selected strokes onto the active canvas plane (projected into
   * the canvas's local coordinate space) so elements can be reorganized across depths.
   */
  moveSelectedStrokesToActiveCanvas(): number {
    const activeCanvasId = this.canvases.getActiveCanvasId();
    if (!activeCanvasId) return 0;
    const canvas = this.canvases.getCanvas(activeCanvasId);
    if (!canvas || canvas.locked) return 0;
    const targetLayerId = canvas.activeLayerId;

    const selectedIds = this.tools.getSelection();
    if (selectedIds.length === 0) return 0;

    const beforeSnaps: StrokeData[] = [];
    const afterSnaps: StrokeData[] = [];

    for (const id of selectedIds) {
      const stroke = this.strokes.get(id);
      if (!stroke) continue;
      if (stroke.canvasId === activeCanvasId && stroke.canvasLayerId === targetLayerId) continue;

      const worldPositions = this.getStrokeWorldPositions(stroke);
      const nextPoints = stroke.points.map((pt, idx) => {
        const wPos = worldPositions[idx] ?? pt.position;
        const local = this.canvases.worldToCanvasLocal(activeCanvasId, wPos) ?? [0, 0, 0];
        return {
          ...pt,
          position: [local[0], local[1], 0] as Vec3,
          normal: [0, 0, 1] as Vec3,
        };
      });

      beforeSnaps.push(cloneStroke(stroke));
      afterSnaps.push({
        ...cloneStroke(stroke),
        canvasId: activeCanvasId,
        canvasLayerId: targetLayerId,
        guideId: null,
        points: nextPoints,
      });
    }

    if (afterSnaps.length === 0) return 0;

    const applyBatch = (snaps: StrokeData[]) => {
      for (const s of snaps) {
        this.removeStrokeInternal(s.id);
        this.addStrokeInternal(cloneStroke(s));
      }
      this.syncArtworkRenderStates(false);
      this.updateSelectionOverlay();
    };

    applyBatch(afterSnaps);
    this.history.pushExecuted({
      label: `Move Strokes to ${canvas.name}`,
      execute: () => applyBatch(afterSnaps),
      undo: () => applyBatch(beforeSnaps),
    });
    this.emitToast(
      `Moved ${afterSnaps.length} ${afterSnaps.length === 1 ? 'stroke' : 'strokes'} to ${canvas.name}`,
    );
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return afterSnaps.length;
  }

  renameCanvas(id: string, name: string): void {
    const existing = this.canvases.getCanvas(id);
    if (!existing || !name.trim() || existing.name === name.trim()) return;
    const before = this.canvases.serialize();
    this.canvases.renameCanvas(id, name);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Rename Canvas', before, after);
  }

  deleteCanvas(id: string): void {
    if (!this.canvases.getCanvas(id)) return;
    if (this.cameraRig.hasPlaneFocus && id === this.canvases.getActiveCanvasId()) this.togglePlaneFocus();
    this.cancelActiveJoystickTransform();
    const beforeCanvases = this.canvases.serialize();
    const removedStrokes: StrokeData[] = [];
    for (const stroke of this.strokes.values()) {
      if (stroke.canvasId === id) removedStrokes.push(cloneStroke(stroke));
    }
    const removedFills: FillPolygonData[] = [];
    for (const fill of this.fills.values()) {
      if (fill.canvasId === id) removedFills.push(cloneFill(fill));
    }
    const prevSelectedCanvas = this.selectedCanvasId;
    const prevStrokeSel = this.tools.getSelection();
    const prevFillSel = this.tools.getSelectedFillIds();

    if (!this.canvases.deleteCanvas(id)) return;
    for (const s of removedStrokes) this.removeStrokeInternal(s.id);
    for (const f of removedFills) this.removeFillInternal(f.id);
    if (this.selectedCanvasId === id) this.selectedCanvasId = null;
    this.pruneSelection();
    const afterCanvases = this.canvases.serialize();

    this.history.pushExecuted({
      label: 'Delete Canvas Plane',
      execute: () => {
        for (const s of removedStrokes) this.removeStrokeInternal(s.id);
        for (const f of removedFills) this.removeFillInternal(f.id);
        this.restoreCanvasSnapshot(afterCanvases);
        if (this.selectedCanvasId === id) this.selectedCanvasId = null;
        this.pruneSelection();
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreCanvasSnapshot(beforeCanvases);
        for (const s of removedStrokes) this.addStrokeInternal(cloneStroke(s));
        for (const f of removedFills) this.addFillInternal(cloneFill(f));
        this.selectedCanvasId = prevSelectedCanvas;
        if (this.selectedCanvasId !== null) {
          this.guides.setActiveGuide(null);
          this.selectedGuideId = null;
        }
        this.tools.setSelection(prevStrokeSel);
        this.tools.setSelectedFills(prevFillSel);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  addCanvasLayer(canvasId: string, name?: string): void {
    if (!this.canvases.getCanvas(canvasId)) return;
    const before = this.canvases.serialize();
    const added = this.canvases.addLayer(canvasId, name);
    if (!added) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Add Canvas Layer', before, after);
  }

  setActiveCanvasLayer(canvasId: string, layerId: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas || canvas.activeLayerId === layerId) return;
    this.canvases.setActiveLayer(canvasId, layerId);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  renameCanvasLayer(canvasId: string, layerId: string, name: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || !name.trim() || layer.name === name.trim()) return;
    const before = this.canvases.serialize();
    this.canvases.renameLayer(canvasId, layerId, name);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Rename Canvas Layer', before, after);
  }

  setCanvasLayerVisible(canvasId: string, layerId: string, visible: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || layer.visible === visible) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerVisible(canvasId, layerId, visible);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Layer Visibility', before, after);
  }

  setCanvasLayerLocked(canvasId: string, layerId: string, locked: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || layer.locked === locked) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerLocked(canvasId, layerId, locked);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Layer Lock', before, after);
  }

  setCanvasLayerOpacity(canvasId: string, layerId: string, opacity: number): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || !Number.isFinite(opacity)) return;
    const clamped = clamp(opacity, 0, 1);
    if (Math.abs(layer.opacity - clamped) < 1e-6) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerOpacity(canvasId, layerId, clamped);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Change Canvas Layer Opacity', before, after);
  }

  toggleCanvasLayerReference(canvasId: string, layerId: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer) return;
    const before = this.canvases.serialize();
    this.canvases.toggleLayerReference(canvasId, layerId);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Layer Reference', before, after);
  }

  setCanvasLayerBlendMode(
    canvasId: string,
    layerId: string,
    blendMode: 'normal' | 'multiply' | 'screen',
  ): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || (layer.blendMode ?? 'normal') === blendMode) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerBlendMode(canvasId, layerId, blendMode);
    const after = this.canvases.serialize();
    this.recordCanvasCommand(`Set Layer Blend (${blendMode})`, before, after);
  }

  setCanvasLayerAlphaLock(canvasId: string, layerId: string, enabled: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || Boolean(layer.alphaLock) === enabled) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerAlphaLock(canvasId, layerId, enabled);
    const after = this.canvases.serialize();
    this.recordCanvasCommand(enabled ? 'Enable Layer Alpha Lock' : 'Disable Layer Alpha Lock', before, after);
  }

  setCanvasLayerClipToBelow(canvasId: string, layerId: string, enabled: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas) return;
    const idx = canvas.layers.findIndex((l) => l.id === layerId);
    if (idx <= 0) return;
    const layer = canvas.layers[idx];
    if (Boolean(layer.clipToBelow) === enabled) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerClipToBelow(canvasId, layerId, enabled);
    const after = this.canvases.serialize();
    this.recordCanvasCommand(enabled ? 'Clip Layer to Below' : 'Release Clipping Mask', before, after);
  }

  setCanvasLayerMaskEnabled(canvasId: string, layerId: string, enabled: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || Boolean(layer.maskEnabled) === enabled) return;
    const before = this.canvases.serialize();
    this.canvases.setLayerMaskEnabled(canvasId, layerId, enabled);
    const after = this.canvases.serialize();
    if (!enabled && this.maskPaintLayerKey === `${canvasId}:${layerId}`) {
      this.maskPaintLayerKey = null;
    }
    this.recordCanvasCommand(enabled ? 'Enable Layer Mask' : 'Disable Layer Mask', before, after);
  }

  setCanvasLayerMaskPaintMode(canvasId: string, layerId: string, enabled: boolean): void {
    const key = `${canvasId}:${layerId}`;
    if (!enabled) {
      if (this.maskPaintLayerKey === key) {
        this.maskPaintLayerKey = null;
        this.emitToast('Exited Mask Paint mode');
        this.emitSnapshot();
      }
      return;
    }
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer) return;
    this.canvases.setActiveCanvas(canvasId);
    this.canvases.setActiveLayer(canvasId, layerId);
    if (!layer.maskEnabled) {
      this.setCanvasLayerMaskEnabled(canvasId, layerId, true);
    }
    this.maskPaintLayerKey = key;
    this.setTool('draw');
    this.emitToast(`Painting non-destructive mask on ${layer.name}`);
    this.emitSnapshot();
  }

  createCanvasLayerGroup(canvasId: string, name?: string): CanvasLayerGroupData | null {
    if (!this.canvases.getCanvas(canvasId)) return null;
    const before = this.canvases.serialize();
    const created = this.canvases.createLayerGroup(canvasId, name);
    if (!created) return null;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Create Canvas Layer Group', before, after);
    return created;
  }

  renameCanvasLayerGroup(canvasId: string, groupId: string, name: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const group = canvas?.layerGroups?.find((g) => g.id === groupId);
    if (!group || !name.trim() || group.name === name.trim()) return;
    const before = this.canvases.serialize();
    if (!this.canvases.renameLayerGroup(canvasId, groupId, name)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Rename Canvas Layer Group', before, after);
  }

  setCanvasLayerGroupVisible(canvasId: string, groupId: string, visible: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const group = canvas?.layerGroups?.find((g) => g.id === groupId);
    if (!group || group.visible === visible) return;
    const before = this.canvases.serialize();
    if (!this.canvases.setLayerGroupVisible(canvasId, groupId, visible)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Toggle Canvas Layer Group Visibility', before, after);
  }

  setCanvasLayerGroupCollapsed(canvasId: string, groupId: string, collapsed: boolean): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const group = canvas?.layerGroups?.find((g) => g.id === groupId);
    if (!group || group.collapsed === collapsed) return;
    const before = this.canvases.serialize();
    if (!this.canvases.setLayerGroupCollapsed(canvasId, groupId, collapsed)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand(
      collapsed ? 'Collapse Canvas Layer Group' : 'Expand Canvas Layer Group',
      before,
      after,
    );
  }

  setCanvasLayerGroupOpacity(canvasId: string, groupId: string, opacity: number): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const group = canvas?.layerGroups?.find((g) => g.id === groupId);
    if (!group || !Number.isFinite(opacity)) return;
    const clamped = clamp(opacity, 0, 1);
    if (Math.abs(group.opacity - clamped) < 1e-6) return;
    const before = this.canvases.serialize();
    if (!this.canvases.setLayerGroupOpacity(canvasId, groupId, clamped)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Change Canvas Layer Group Opacity', before, after);
  }

  assignCanvasLayerToGroup(
    canvasId: string,
    layerId: string,
    groupId: string | null,
  ): void {
    const canvas = this.canvases.getCanvas(canvasId);
    const layer = canvas?.layers.find((l) => l.id === layerId);
    if (!layer || (layer.groupId ?? null) === groupId) return;
    const before = this.canvases.serialize();
    if (!this.canvases.assignLayerToGroup(canvasId, layerId, groupId)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Assign Layer to Group', before, after);
  }

  deleteCanvasLayerGroup(canvasId: string, groupId: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas?.layerGroups?.some((g) => g.id === groupId)) return;
    const before = this.canvases.serialize();
    if (!this.canvases.deleteLayerGroup(canvasId, groupId)) return;
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Delete Canvas Layer Group', before, after);
  }

  reorderCanvasLayer(canvasId: string, layerId: string, targetIndex: number): void {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas || !Number.isFinite(targetIndex)) return;
    const currentIndex = canvas.layers.findIndex((l) => l.id === layerId);
    if (currentIndex === -1) return;
    const clampedIndex = Math.max(
      0,
      Math.min(canvas.layers.length - 1, Math.trunc(targetIndex)),
    );
    if (clampedIndex === currentIndex) return;
    const before = this.canvases.serialize();
    this.canvases.reorderLayer(canvasId, layerId, clampedIndex);
    const after = this.canvases.serialize();
    this.recordCanvasCommand('Reorder Canvas Layer', before, after);
  }

  deleteCanvasLayer(canvasId: string, layerId: string): void {
    const canvas = this.canvases.getCanvas(canvasId);
    if (!canvas || canvas.layers.length <= 1) return;
    if (!canvas.layers.some((l) => l.id === layerId)) return;

    const beforeCanvases = this.canvases.serialize();
    const removedStrokes: StrokeData[] = [];
    for (const stroke of this.strokes.values()) {
      if (stroke.canvasId === canvasId && stroke.canvasLayerId === layerId) {
        removedStrokes.push(cloneStroke(stroke));
      }
    }
    const removedFills: FillPolygonData[] = [];
    for (const fill of this.fills.values()) {
      if (fill.canvasId === canvasId && fill.canvasLayerId === layerId) {
        removedFills.push(cloneFill(fill));
      }
    }
    const prevStrokeSel = this.tools.getSelection();
    const prevFillSel = this.tools.getSelectedFillIds();

    if (!this.canvases.deleteLayer(canvasId, layerId)) return;
    for (const s of removedStrokes) this.removeStrokeInternal(s.id);
    for (const f of removedFills) this.removeFillInternal(f.id);
    this.pruneSelection();
    const afterCanvases = this.canvases.serialize();

    this.history.pushExecuted({
      label: 'Delete Canvas Layer',
      execute: () => {
        for (const s of removedStrokes) this.removeStrokeInternal(s.id);
        for (const f of removedFills) this.removeFillInternal(f.id);
        this.restoreCanvasSnapshot(afterCanvases);
        this.pruneSelection();
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.restoreCanvasSnapshot(beforeCanvases);
        for (const s of removedStrokes) this.addStrokeInternal(cloneStroke(s));
        for (const f of removedFills) this.addFillInternal(cloneFill(f));
        this.tools.setSelection(prevStrokeSel);
        this.tools.setSelectedFills(prevFillSel);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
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
    this.updateSelectionOverlay();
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
    this.syncCoplanarFillLayering();
    this.recordStageCommand('Reorder Group', before, after);
  }

  setGroupOpacity(id: string, opacity: number): void {
    const existing = this.stage.getGroup(id);
    if (!existing || !Number.isFinite(opacity)) return;
    const clamped = clamp(opacity, 0, 1);
    if (Math.abs(existing.opacity - clamped) < 1e-6) return;
    const before = this.stage.serialize();
    this.stage.setGroupOpacity(id, clamped);
    const after = this.stage.serialize();
    this.syncStrokeVisibility();
    this.recordStageCommand('Change Group Opacity', before, after);
  }

  toggleGroupReference(id: string): void {
    const existing = this.stage.getGroup(id);
    if (!existing) return;
    const before = this.stage.serialize();
    this.stage.toggleGroupReference(id);
    const after = this.stage.serialize();
    this.syncStrokeVisibility();
    this.recordStageCommand('Toggle Group Reference', before, after);
  }

  setGroupModifiers(
    groupId: string,
    patch: Partial<GroupModifiers>,
    options?: { recordHistory?: boolean },
  ): void {
    const existing = this.stage.getGroup(groupId);
    if (!existing) return;
    const recordHistory = options?.recordHistory ?? true;
    const prevModifiers = existing.modifiers ? { ...existing.modifiers } : null;
    if (!this.pendingModifierSnapshots) {
      this.pendingModifierSnapshots = new Map();
    }
    const hasPending = this.pendingModifierSnapshots.has(groupId);
    const pendingBefore = hasPending ? (this.pendingModifierSnapshots.get(groupId) ?? null) : null;

    if (!this.stage.setGroupModifiers(groupId, patch)) return;
    const updated = this.stage.getGroup(groupId);
    const modsUnchanged =
      prevModifiers !== null &&
      updated?.modifiers !== undefined &&
      JSON.stringify(prevModifiers) === JSON.stringify(updated.modifiers);

    if (!recordHistory) {
      if (modsUnchanged) return;
      if (!hasPending) {
        this.pendingModifierSnapshots.set(groupId, prevModifiers);
      }
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
      return;
    }

    this.pendingModifierSnapshots.delete(groupId);
    const before = this.stage.serialize();
    if (hasPending) {
      const targetGroup = before.groups.find((g) => g.id === groupId);
      if (targetGroup) {
        if (pendingBefore === null) {
          delete targetGroup.modifiers;
        } else {
          targetGroup.modifiers = { ...pendingBefore };
        }
      }
    } else {
      const targetGroup = before.groups.find((g) => g.id === groupId);
      if (targetGroup) {
        if (prevModifiers === null) {
          delete targetGroup.modifiers;
        } else {
          targetGroup.modifiers = { ...prevModifiers };
        }
      }
    }
    const after = this.stage.serialize();
    if (JSON.stringify(before) === JSON.stringify(after)) {
      return;
    }
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.recordStageCommand('Update Group Modifiers', before, after);
  }

  setAnimationEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.timeline.getConfig().enabled === next) return;
    this.timeline.setConfig({ enabled: next });
    if (!next && this.timeline.isPlaying()) {
      this.timeline.pause();
    }
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setCurrentFrame(frameIndex: number): void {
    const changed = this.timeline.setCurrentFrame(frameIndex);
    if (!changed) return;
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  stepAnimationFrame(dir: 'prev' | 'next'): void {
    const changed = dir === 'next' ? this.timeline.stepNext() : this.timeline.stepPrev();
    if (!changed) return;
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  setAnimationFps(fps: AnimationFps): void {
    const prev = this.timeline.getConfig().fps;
    this.timeline.setFps(fps);
    if (this.timeline.getConfig().fps === prev) return;
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setAnimationFrameCount(count: number): void {
    const prev = this.timeline.getConfig();
    this.timeline.setFrameCount(count);
    const next = this.timeline.getConfig();
    if (next.frameCount === prev.frameCount && next.currentFrame === prev.currentFrame) return;
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setOnionSkin(
    patch: Partial<
      Pick<
        AnimationConfig,
        'onionSkinEnabled' | 'onionSkinBefore' | 'onionSkinAfter' | 'onionSkinOpacity'
      >
    >,
  ): void {
    this.timeline.setConfig(patch);
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  playAnimation(): void {
    if (this.timeline.isPlaying()) return;
    const animCfg = this.timeline.getConfig();
    const populated = collectMotionActiveFrames(
      animCfg,
      computePopulatedFrames(
        this.strokes.values(),
        this.fills.values(),
        animCfg.frameCount,
      ),
    );
    this.timeline.play(populated);
    const updatedCfg = this.timeline.getConfig();
    if (updatedCfg.audioTracks && updatedCfg.audioTracks.length > 0) {
      const startSec = updatedCfg.currentFrame / Math.max(1, updatedCfg.fps);
      void this.audio?.startPlayback(updatedCfg.audioTracks, startSec, updatedCfg.fps);
    }
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.emitSnapshot();
  }

  pauseAnimation(): void {
    this.audio?.stopPlayback();
    if (!this.timeline.isPlaying()) return;
    this.timeline.pause();
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
  }

  /**
   * Adds or updates a keyframe on a Stage Group's Motion Track (undoable unless recordHistory=false).
   */
  setGroupMotionKeyframe(
    groupId: string,
    frame: number,
    patch: Partial<Omit<MotionKeyframe, 'frame'>>,
    opts?: { recordHistory?: boolean },
  ): boolean {
    if (!this.stage.getGroup(groupId)) return false;
    const beforeAnim = this.timeline.serialize();
    const clampedFrame = Math.max(0, Math.min(beforeAnim.frameCount - 1, Math.round(frame)));
    const existingTrack = beforeAnim.tracks?.[groupId] ?? createDefaultMotionTrack(groupId);
    const currentPose = evaluateMotionTrackAtFrame(existingTrack, clampedFrame);
    const existingKf = existingTrack.keyframes.find((k) => k.frame === clampedFrame);

    const nextKf: MotionKeyframe = {
      ...createDefaultMotionKeyframe(clampedFrame),
      position: patch.position ? ([...patch.position] as Vec3) : ([...currentPose.position] as Vec3),
      rotation: patch.rotation ? ([...patch.rotation] as Vec3) : ([...currentPose.rotation] as Vec3),
      scale: patch.scale ? ([...patch.scale] as Vec3) : ([...currentPose.scale] as Vec3),
      opacity: patch.opacity !== undefined ? patch.opacity : currentPose.opacity,
      easing: patch.easing ?? existingKf?.easing ?? 'ease-in-out',
    };
    const nextTrack = upsertMotionKeyframe(existingTrack, nextKf);
    const nextTracks: Record<string, MotionTrackData> = {
      ...(beforeAnim.tracks ?? {}),
      [groupId]: nextTrack,
    };
    this.timeline.setConfig({ tracks: nextTracks });
    const afterAnim = this.timeline.serialize();

    if (opts?.recordHistory !== false) {
      this.history.pushExecuted({
        label: 'Set Motion Keyframe',
        execute: () => {
          this.timeline.hydrate(afterAnim);
          this.syncArtworkRenderStates(false);
          this.syncGroupModifiers(false);
        },
        undo: () => {
          this.timeline.hydrate(beforeAnim);
          this.syncArtworkRenderStates(false);
          this.syncGroupModifiers(false);
        },
      });
    }
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  deleteGroupMotionKeyframe(groupId: string, frame: number): boolean {
    const beforeAnim = this.timeline.serialize();
    const existing = beforeAnim.tracks?.[groupId];
    if (!existing) return false;
    const targetFrame = Math.round(frame);
    if (!existing.keyframes.some((k) => k.frame === targetFrame)) return false;

    const nextTrack = removeMotionKeyframe(existing, targetFrame);
    const nextTracks: Record<string, MotionTrackData> = { ...(beforeAnim.tracks ?? {}) };
    if (
      nextTrack.keyframes.length === 0 &&
      nextTrack.startFrame === undefined &&
      nextTrack.endFrame === undefined &&
      nextTrack.enabled
    ) {
      delete nextTracks[groupId];
    } else {
      nextTracks[groupId] = nextTrack;
    }

    this.timeline.setConfig({
      tracks: Object.keys(nextTracks).length > 0 ? nextTracks : undefined,
    });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: 'Delete Motion Keyframe',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  setGroupMotionClipRange(
    groupId: string,
    startFrame: number | null,
    endFrame: number | null,
  ): boolean {
    if (!this.stage.getGroup(groupId)) return false;
    const beforeAnim = this.timeline.serialize();
    const maxIdx = Math.max(0, beforeAnim.frameCount - 1);
    const existing = beforeAnim.tracks?.[groupId] ?? createDefaultMotionTrack(groupId);
    const nextTrack: MotionTrackData = {
      ...existing,
      ...(startFrame !== null && Number.isFinite(startFrame)
        ? { startFrame: Math.max(0, Math.min(maxIdx, Math.round(startFrame))) }
        : {}),
      ...(endFrame !== null && Number.isFinite(endFrame)
        ? { endFrame: Math.max(0, Math.min(maxIdx, Math.round(endFrame))) }
        : {}),
    };
    if (startFrame === null) delete nextTrack.startFrame;
    if (endFrame === null) delete nextTrack.endFrame;

    const nextTracks: Record<string, MotionTrackData> = {
      ...(beforeAnim.tracks ?? {}),
      [groupId]: nextTrack,
    };
    this.timeline.setConfig({ tracks: nextTracks });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: 'Set Track Clip Range',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  setGroupMotionTrackEnabled(groupId: string, enabled: boolean): void {
    const beforeAnim = this.timeline.serialize();
    const existing = beforeAnim.tracks?.[groupId] ?? createDefaultMotionTrack(groupId);
    if (existing.enabled === enabled) return;
    const nextTracks: Record<string, MotionTrackData> = {
      ...(beforeAnim.tracks ?? {}),
      [groupId]: { ...existing, enabled },
    };
    this.timeline.setConfig({ tracks: nextTracks });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: enabled ? 'Enable Motion Track' : 'Mute Motion Track',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  clearGroupMotionTrack(groupId: string): boolean {
    const beforeAnim = this.timeline.serialize();
    if (!beforeAnim.tracks?.[groupId]) return false;
    const nextTracks: Record<string, MotionTrackData> = { ...(beforeAnim.tracks ?? {}) };
    delete nextTracks[groupId];
    this.timeline.setConfig({
      tracks: Object.keys(nextTracks).length > 0 ? nextTracks : undefined,
    });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: 'Clear Motion Track',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  /**
   * Starts Live "Perform" gesture recording on a Stage Group while the timeline plays
   * (e.g. stylus/mouse shaking or sliding a train car in real time, baked to editable keyframes).
   */
  startPerformRecording(
    groupId: string,
    mode: 'translate' | 'shake' | 'rotate' = 'translate',
  ): boolean {
    if (!this.stage.getGroup(groupId)) return false;
    if (this.performRecordingGroupId !== null) {
      this.stopPerformRecording();
    }
    const anim = this.timeline.serialize();
    this.performRecordingGroupId = groupId;
    this.performMode = mode;
    this.performBeforeAnim = anim;
    this.performRecordedFrames = 0;
    this.performLivePose = evaluateMotionTrackAtFrame(anim.tracks?.[groupId], anim.currentFrame);

    const cfg = this.timeline.getConfig();
    if (cfg.frameCount < 2) {
      this.timeline.setConfig({ frameCount: 24 });
    }
    this.timeline.play();
    const playingCfg = this.timeline.getConfig();
    if (playingCfg.audioTracks && playingCfg.audioTracks.length > 0) {
      const startSec = playingCfg.currentFrame / Math.max(1, playingCfg.fps);
      void this.audio?.startPlayback(playingCfg.audioTracks, startSec, playingCfg.fps);
    }
    this.emitSnapshot();
    return true;
  }

  applyPerformGesture(dxScreen: number, dyScreen: number): boolean {
    const groupId = this.performRecordingGroupId;
    if (!groupId || !this.performLivePose) return false;
    if (!Number.isFinite(dxScreen) || !Number.isFinite(dyScreen)) return false;

    const pose = this.performLivePose;
    if (this.performMode === 'rotate') {
      pose.rotation[2] = clamp(pose.rotation[2] - dxScreen * 0.012, -Math.PI * 2, Math.PI * 2);
      pose.rotation[0] = clamp(pose.rotation[0] + dyScreen * 0.008, -Math.PI, Math.PI);
    } else if (this.performMode === 'shake') {
      pose.position[0] = clamp(pose.position[0] + dxScreen * 0.014, -40, 40);
      pose.position[1] = clamp(pose.position[1] - dyScreen * 0.014, -40, 40);
      pose.rotation[2] = clamp(pose.rotation[2] - dxScreen * 0.006, -0.85, 0.85);
    } else {
      pose.position[0] = clamp(pose.position[0] + dxScreen * 0.015, -40, 40);
      pose.position[1] = clamp(pose.position[1] - dyScreen * 0.015, -40, 40);
    }

    const frame = this.timeline.getConfig().currentFrame;
    this.setGroupMotionKeyframe(
      groupId,
      frame,
      {
        position: [...pose.position] as Vec3,
        rotation: [...pose.rotation] as Vec3,
        scale: [...pose.scale] as Vec3,
        opacity: pose.opacity,
        easing: 'linear',
      },
      { recordHistory: false },
    );
    this.performRecordedFrames += 1;
    return true;
  }

  stopPerformRecording(): number {
    const groupId = this.performRecordingGroupId;
    const beforeAnim = this.performBeforeAnim;
    const recorded = this.performRecordedFrames;
    this.performRecordingGroupId = null;
    this.performBeforeAnim = null;
    this.performLivePose = null;
    this.performRecordedFrames = 0;
    this.pauseAnimation();

    if (groupId && beforeAnim && recorded > 0) {
      const afterAnim = this.timeline.serialize();
      const groupName = this.stage.getGroup(groupId)?.name ?? 'Track';
      this.history.pushExecuted({
        label: `Perform Motion: ${groupName}`,
        execute: () => {
          this.timeline.hydrate(afterAnim);
          this.syncArtworkRenderStates(false);
        },
        undo: () => {
          this.timeline.hydrate(beforeAnim);
          this.syncArtworkRenderStates(false);
        },
      });
      this.emitToast(`Recorded live motion on ${groupName}`);
      this.events.emit('mutated', undefined);
    }
    this.emitSnapshot();
    return recorded;
  }

  async importAudioTrack(file: File): Promise<boolean> {
    try {
      const startFrame = this.timeline.getConfig().currentFrame;
      const track = await loadAudioTrackFile(file, startFrame);
      if (this.disposed) return false;
      this.addAudioTrack(track);
      return true;
    } catch (err) {
      this.emitToast(err instanceof Error ? err.message : 'Failed to load audio file.');
      return false;
    }
  }

  addAudioTrack(track: AudioTrackData): void {
    const beforeAnim = this.timeline.serialize();
    const clean = sanitizeAudioTrack(track, beforeAnim.frameCount - 1);
    if (!clean) {
      this.emitToast('Unsupported or invalid audio track data.');
      return;
    }
    const existing = beforeAnim.audioTracks ?? [];
    const nextAudio = [...existing.filter((t) => t.id !== clean.id), clean];
    this.timeline.setConfig({ audioTracks: nextAudio });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: `Add Audio: ${clean.name}`,
      execute: () => {
        this.timeline.hydrate(afterAnim);
      },
      undo: () => {
        this.audio?.stopPlayback();
        this.timeline.hydrate(beforeAnim);
      },
    });
    this.emitToast(`Audio added: ${clean.name}`);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  updateAudioTrack(
    id: string,
    patch: Partial<Pick<AudioTrackData, 'volume' | 'muted' | 'startFrame' | 'name'>>,
  ): boolean {
    const beforeAnim = this.timeline.serialize();
    const existing = beforeAnim.audioTracks ?? [];
    const idx = existing.findIndex((t) => t.id === id);
    if (idx === -1) return false;
    const updated = sanitizeAudioTrack({ ...existing[idx], ...patch }, beforeAnim.frameCount - 1);
    if (!updated) return false;
    const nextAudio = existing.map((t, i) => (i === idx ? updated : t));
    this.timeline.setConfig({ audioTracks: nextAudio });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: 'Update Audio Track',
      execute: () => {
        this.timeline.hydrate(afterAnim);
      },
      undo: () => {
        this.audio?.stopPlayback();
        this.timeline.hydrate(beforeAnim);
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  deleteAudioTrack(id: string): boolean {
    const beforeAnim = this.timeline.serialize();
    const existing = beforeAnim.audioTracks ?? [];
    if (!existing.some((t) => t.id === id)) return false;
    const nextAudio = existing.filter((t) => t.id !== id);
    this.audio?.stopPlayback();
    this.timeline.setConfig({ audioTracks: nextAudio.length > 0 ? nextAudio : undefined });
    const afterAnim = this.timeline.serialize();
    this.history.pushExecuted({
      label: 'Delete Audio Track',
      execute: () => {
        this.audio?.stopPlayback();
        this.timeline.hydrate(afterAnim);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  setAnimationLoop(loop: boolean): void {
    const next = Boolean(loop);
    if (this.timeline.getConfig().loop === next) return;
    this.timeline.setConfig({ loop: next });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setAnimationRange(start: number | null, end: number | null): void {
    const beforeAnim = this.timeline.serialize();
    this.timeline.setPlaybackRange(start, end);
    const afterAnim = this.timeline.serialize();
    if (
      beforeAnim.playbackStart === afterAnim.playbackStart &&
      beforeAnim.playbackEnd === afterAnim.playbackEnd
    ) {
      return;
    }
    this.history.pushExecuted({
      label: 'Set Playback Range',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setFrameHold(frameIndex: number, hold: number): void {
    const beforeAnim = this.timeline.serialize();
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= beforeAnim.frameCount) {
      return;
    }
    const clamped = clampFrameHold(hold, 1);
    if (getFrameHold(beforeAnim, frameIndex) === clamped) return;

    this.timeline.setFrameHold(frameIndex, clamped);
    const afterAnim = this.timeline.serialize();

    this.history.pushExecuted({
      label: 'Set Frame Hold',
      execute: () => {
        this.timeline.hydrate(afterAnim);
        this.syncArtworkRenderStates(false);
      },
      undo: () => {
        this.timeline.hydrate(beforeAnim);
        this.syncArtworkRenderStates(false);
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteCurrentFrame(): void {
    const beforeAnim = this.timeline.serialize();
    if (beforeAnim.frameCount <= 1) {
      this.clearCurrentFrame();
      return;
    }

    const delIdx = beforeAnim.currentFrame;
    const removedStrokes: StrokeData[] = [];
    const shiftedStrokeIds: string[] = [];
    for (const s of this.strokes.values()) {
      if (s.frameIndex === delIdx) {
        removedStrokes.push(cloneStroke(s));
      } else if (s.frameIndex !== undefined && s.frameIndex > delIdx) {
        shiftedStrokeIds.push(s.id);
      }
    }
    const removedFills: FillPolygonData[] = [];
    const shiftedFillIds: string[] = [];
    for (const f of this.fills.values()) {
      if (f.frameIndex === delIdx) {
        removedFills.push(cloneFill(f));
      } else if (f.frameIndex !== undefined && f.frameIndex > delIdx) {
        shiftedFillIds.push(f.id);
      }
    }

    const nextCount = Math.max(1, beforeAnim.frameCount - 1);
    const nextHoldsRaw: Record<number, number> = {};
    if (beforeAnim.frameHolds) {
      for (const [k, v] of Object.entries(beforeAnim.frameHolds)) {
        const idx = Number(k);
        if (idx < delIdx) nextHoldsRaw[idx] = v;
        else if (idx > delIdx) nextHoldsRaw[idx - 1] = v;
      }
    }
    const nextHolds = normalizeFrameHolds(nextHoldsRaw, nextCount);
    const afterAnim: AnimationConfig = {
      ...beforeAnim,
      frameCount: nextCount,
      currentFrame: Math.min(delIdx, nextCount - 1),
      ...(nextHolds ? { frameHolds: nextHolds } : { frameHolds: undefined }),
      ...(beforeAnim.playbackStart !== undefined
        ? { playbackStart: Math.min(beforeAnim.playbackStart, nextCount - 1) }
        : {}),
      ...(beforeAnim.playbackEnd !== undefined
        ? {
            playbackEnd: Math.min(
              beforeAnim.playbackEnd > delIdx
                ? beforeAnim.playbackEnd - 1
                : beforeAnim.playbackEnd,
              nextCount - 1,
            ),
          }
        : {}),
    };

    const prevStrokeSel = this.tools.getSelection();
    const prevFillSel = this.tools.getSelectedFillIds();

    const doDelete = () => {
      for (const s of removedStrokes) this.removeStrokeInternal(s.id);
      for (const f of removedFills) this.removeFillInternal(f.id);
      for (const id of shiftedStrokeIds) {
        const s = this.strokes.get(id);
        if (s && s.frameIndex !== undefined) s.frameIndex -= 1;
      }
      for (const id of shiftedFillIds) {
        const f = this.fills.get(id);
        if (f && f.frameIndex !== undefined) f.frameIndex -= 1;
      }
      this.timeline.hydrate(afterAnim);
      this.pruneSelection();
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    const doUndo = () => {
      for (const id of shiftedStrokeIds) {
        const s = this.strokes.get(id);
        if (s && s.frameIndex !== undefined) s.frameIndex += 1;
      }
      for (const id of shiftedFillIds) {
        const f = this.fills.get(id);
        if (f && f.frameIndex !== undefined) f.frameIndex += 1;
      }
      for (const s of removedStrokes) this.addStrokeInternal(cloneStroke(s));
      for (const f of removedFills) this.addFillInternal(cloneFill(f));
      this.timeline.hydrate(beforeAnim);
      this.tools.setSelection(prevStrokeSel);
      this.tools.setSelectedFills(prevFillSel);
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    doDelete();
    this.history.pushExecuted({
      label: 'Delete Frame',
      execute: doDelete,
      undo: doUndo,
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  moveCurrentFrame(dir: 'left' | 'right'): void {
    const beforeAnim = this.timeline.serialize();
    const fromIdx = beforeAnim.currentFrame;
    const toIdx = dir === 'left' ? fromIdx - 1 : fromIdx + 1;
    if (toIdx < 0 || toIdx >= beforeAnim.frameCount) return;

    const fromStrokeIds: string[] = [];
    const toStrokeIds: string[] = [];
    for (const s of this.strokes.values()) {
      if (s.frameIndex === fromIdx) fromStrokeIds.push(s.id);
      else if (s.frameIndex === toIdx) toStrokeIds.push(s.id);
    }
    const fromFillIds: string[] = [];
    const toFillIds: string[] = [];
    for (const f of this.fills.values()) {
      if (f.frameIndex === fromIdx) fromFillIds.push(f.id);
      else if (f.frameIndex === toIdx) toFillIds.push(f.id);
    }

    const nextHoldsRaw: Record<number, number> = { ...(beforeAnim.frameHolds ?? {}) };
    const holdFrom = getFrameHold(beforeAnim, fromIdx);
    const holdTo = getFrameHold(beforeAnim, toIdx);
    if (holdTo > 1) nextHoldsRaw[fromIdx] = holdTo;
    else delete nextHoldsRaw[fromIdx];
    if (holdFrom > 1) nextHoldsRaw[toIdx] = holdFrom;
    else delete nextHoldsRaw[toIdx];
    const nextHolds = normalizeFrameHolds(nextHoldsRaw, beforeAnim.frameCount);

    const afterAnim: AnimationConfig = {
      ...beforeAnim,
      currentFrame: toIdx,
      ...(nextHolds ? { frameHolds: nextHolds } : { frameHolds: undefined }),
    };

    const applySwap = (forward: boolean) => {
      const a = forward ? toIdx : fromIdx;
      const b = forward ? fromIdx : toIdx;
      for (const id of fromStrokeIds) {
        const s = this.strokes.get(id);
        if (s) s.frameIndex = a;
      }
      for (const id of toStrokeIds) {
        const s = this.strokes.get(id);
        if (s) s.frameIndex = b;
      }
      for (const id of fromFillIds) {
        const f = this.fills.get(id);
        if (f) f.frameIndex = a;
      }
      for (const id of toFillIds) {
        const f = this.fills.get(id);
        if (f) f.frameIndex = b;
      }
      this.timeline.hydrate(forward ? afterAnim : beforeAnim);
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    applySwap(true);
    this.history.pushExecuted({
      label: dir === 'left' ? 'Move Frame Earlier' : 'Move Frame Later',
      execute: () => applySwap(true),
      undo: () => applySwap(false),
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  addAnimationFrame(): void {
    const beforeAnim = this.timeline.serialize();
    if (beforeAnim.currentFrame >= 239) {
      this.emitToast('Maximum 240 frames reached');
      return;
    }

    let maxLaterFrame = -1;
    for (const s of this.strokes.values()) {
      if (s.frameIndex !== undefined && s.frameIndex > beforeAnim.currentFrame && s.frameIndex > maxLaterFrame) {
        maxLaterFrame = s.frameIndex;
      }
    }
    for (const f of this.fills.values()) {
      if (f.frameIndex !== undefined && f.frameIndex > beforeAnim.currentFrame && f.frameIndex > maxLaterFrame) {
        maxLaterFrame = f.frameIndex;
      }
    }
    if (maxLaterFrame >= 239) {
      this.emitToast('Cannot insert frame: timeline is full (240 frames)');
      return;
    }

    const shiftedStrokeIds: string[] = [];
    for (const s of this.strokes.values()) {
      if (s.frameIndex !== undefined && s.frameIndex > beforeAnim.currentFrame) {
        shiftedStrokeIds.push(s.id);
      }
    }
    const shiftedFillIds: string[] = [];
    for (const f of this.fills.values()) {
      if (f.frameIndex !== undefined && f.frameIndex > beforeAnim.currentFrame) {
        shiftedFillIds.push(f.id);
      }
    }

    const shiftedHoldsRaw: Record<number, number> = {};
    if (beforeAnim.frameHolds) {
      for (const [k, v] of Object.entries(beforeAnim.frameHolds)) {
        const idx = Number(k);
        shiftedHoldsRaw[idx > beforeAnim.currentFrame ? idx + 1 : idx] = v;
      }
    }
    const nextAddCount = Math.min(240, beforeAnim.frameCount + 1);
    const shiftedHolds = normalizeFrameHolds(shiftedHoldsRaw, nextAddCount);
    const afterAnim: AnimationConfig = {
      ...beforeAnim,
      frameCount: nextAddCount,
      currentFrame: beforeAnim.currentFrame + 1,
      ...(shiftedHolds ? { frameHolds: shiftedHolds } : { frameHolds: undefined }),
      ...(beforeAnim.playbackEnd !== undefined && beforeAnim.playbackEnd >= beforeAnim.currentFrame
        ? { playbackEnd: Math.min(nextAddCount - 1, beforeAnim.playbackEnd + 1) }
        : {}),
    };

    const applyShift = (delta: 1 | -1, targetAnim: AnimationConfig) => {
      for (const id of shiftedStrokeIds) {
        const s = this.strokes.get(id);
        if (s && s.frameIndex !== undefined) {
          s.frameIndex += delta;
        }
      }
      for (const id of shiftedFillIds) {
        const f = this.fills.get(id);
        if (f && f.frameIndex !== undefined) {
          f.frameIndex += delta;
        }
      }
      this.timeline.hydrate(targetAnim);
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    applyShift(1, afterAnim);
    this.history.pushExecuted({
      label: 'Add Frame',
      execute: () => applyShift(1, afterAnim),
      undo: () => applyShift(-1, beforeAnim),
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  duplicateCurrentFrame(): void {
    const beforeAnim = this.timeline.serialize();
    if (beforeAnim.currentFrame >= 239) {
      this.emitToast('Maximum 240 frames reached');
      return;
    }

    let maxLaterFrame = -1;
    const shiftedStrokeIds: string[] = [];
    const sourceStrokes: StrokeData[] = [];
    for (const s of this.strokes.values()) {
      if (s.frameIndex === beforeAnim.currentFrame) {
        sourceStrokes.push(s);
      } else if (s.frameIndex !== undefined && s.frameIndex > beforeAnim.currentFrame) {
        shiftedStrokeIds.push(s.id);
        if (s.frameIndex > maxLaterFrame) maxLaterFrame = s.frameIndex;
      }
    }
    const shiftedFillIds: string[] = [];
    const sourceFills: FillPolygonData[] = [];
    for (const f of this.fills.values()) {
      if (f.frameIndex === beforeAnim.currentFrame) {
        sourceFills.push(f);
      } else if (f.frameIndex !== undefined && f.frameIndex > beforeAnim.currentFrame) {
        shiftedFillIds.push(f.id);
        if (f.frameIndex > maxLaterFrame) maxLaterFrame = f.frameIndex;
      }
    }
    if (maxLaterFrame >= 239) {
      this.emitToast('Cannot duplicate frame: timeline is full (240 frames)');
      return;
    }

    const nextFrame = beforeAnim.currentFrame + 1;
    const clonedStrokes: StrokeData[] = sourceStrokes.map((s) => {
      const copy = cloneStroke(s);
      copy.id = this.allocateStrokeId('stroke');
      copy.frameIndex = nextFrame;
      return copy;
    });
    const clonedFills: FillPolygonData[] = sourceFills.map((f) => {
      const copy = cloneFill(f);
      copy.id = this.allocateFillId('fill');
      copy.frameIndex = nextFrame;
      return copy;
    });

    const dupHoldsRaw: Record<number, number> = {};
    if (beforeAnim.frameHolds) {
      for (const [k, v] of Object.entries(beforeAnim.frameHolds)) {
        const idx = Number(k);
        dupHoldsRaw[idx > beforeAnim.currentFrame ? idx + 1 : idx] = v;
      }
      const curHold = getFrameHold(beforeAnim, beforeAnim.currentFrame);
      if (curHold > 1) {
        dupHoldsRaw[nextFrame] = curHold;
      }
    }
    const nextDupCount = Math.min(240, beforeAnim.frameCount + 1);
    const dupHolds = normalizeFrameHolds(dupHoldsRaw, nextDupCount);
    const afterAnim: AnimationConfig = {
      ...beforeAnim,
      frameCount: nextDupCount,
      currentFrame: nextFrame,
      ...(dupHolds ? { frameHolds: dupHolds } : { frameHolds: undefined }),
      ...(beforeAnim.playbackEnd !== undefined && beforeAnim.playbackEnd >= beforeAnim.currentFrame
        ? { playbackEnd: Math.min(nextDupCount - 1, beforeAnim.playbackEnd + 1) }
        : {}),
    };

    const doApply = () => {
      for (const id of shiftedStrokeIds) {
        const s = this.strokes.get(id);
        if (s && s.frameIndex !== undefined) s.frameIndex += 1;
      }
      for (const id of shiftedFillIds) {
        const f = this.fills.get(id);
        if (f && f.frameIndex !== undefined) f.frameIndex += 1;
      }
      for (const s of clonedStrokes) this.addStrokeInternal(cloneStroke(s));
      for (const f of clonedFills) this.addFillInternal(cloneFill(f));
      this.timeline.hydrate(afterAnim);
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    const doUndo = () => {
      for (const s of clonedStrokes) this.removeStrokeInternal(s.id);
      for (const f of clonedFills) this.removeFillInternal(f.id);
      for (const id of shiftedStrokeIds) {
        const s = this.strokes.get(id);
        if (s && s.frameIndex !== undefined) s.frameIndex -= 1;
      }
      for (const id of shiftedFillIds) {
        const f = this.fills.get(id);
        if (f && f.frameIndex !== undefined) f.frameIndex -= 1;
      }
      this.timeline.hydrate(beforeAnim);
      this.pruneSelection();
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    doApply();
    this.history.pushExecuted({
      label: 'Duplicate Frame',
      execute: doApply,
      undo: doUndo,
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  clearCurrentFrame(): void {
    const currentFrame = this.timeline.getConfig().currentFrame;
    const removedStrokes: StrokeData[] = [];
    for (const s of this.strokes.values()) {
      if (s.frameIndex === currentFrame) removedStrokes.push(cloneStroke(s));
    }
    const removedFills: FillPolygonData[] = [];
    for (const f of this.fills.values()) {
      if (f.frameIndex === currentFrame) removedFills.push(cloneFill(f));
    }
    if (removedStrokes.length === 0 && removedFills.length === 0) return;

    const prevStrokeSel = this.tools.getSelection();
    const prevFillSel = this.tools.getSelectedFillIds();

    const doClear = () => {
      for (const s of removedStrokes) this.removeStrokeInternal(s.id);
      for (const f of removedFills) this.removeFillInternal(f.id);
      this.pruneSelection();
      this.syncArtworkRenderStates(false);
      this.updateSelectionOverlay();
    };
    const doUndo = () => {
      for (const s of removedStrokes) this.addStrokeInternal(cloneStroke(s));
      for (const f of removedFills) this.addFillInternal(cloneFill(f));
      this.tools.setSelection(prevStrokeSel);
      this.tools.setSelectedFills(prevFillSel);
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    doClear();
    this.history.pushExecuted({
      label: 'Clear Frame',
      execute: doClear,
      undo: doUndo,
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  assignSelectedToCurrentFrame(): void {
    const targetFrame = this.timeline.getConfig().currentFrame;
    this.reassignSelectedFrameIndex(targetFrame, 'Assign Selection to Frame');
  }

  makeSelectedStatic(): void {
    this.reassignSelectedFrameIndex(undefined, 'Make Selection Static');
  }

  private reassignSelectedFrameIndex(targetFrame: number | undefined, label: string): void {
    const strokeChanges: Array<{ id: string; before: number | undefined; after: number | undefined }> = [];
    for (const id of this.tools.getSelection()) {
      const s = this.strokes.get(id);
      if (s && s.frameIndex !== targetFrame) {
        strokeChanges.push({ id, before: s.frameIndex, after: targetFrame });
      }
    }
    const fillChanges: Array<{ id: string; before: number | undefined; after: number | undefined }> = [];
    for (const id of this.tools.getSelectedFillIds()) {
      const f = this.fills.get(id);
      if (f && f.frameIndex !== targetFrame) {
        fillChanges.push({ id, before: f.frameIndex, after: targetFrame });
      }
    }
    if (strokeChanges.length === 0 && fillChanges.length === 0) return;

    const applyValues = (useAfter: boolean) => {
      for (const c of strokeChanges) {
        const s = this.strokes.get(c.id);
        if (!s) continue;
        const val = useAfter ? c.after : c.before;
        if (val === undefined) {
          delete s.frameIndex;
        } else {
          s.frameIndex = val;
        }
      }
      for (const c of fillChanges) {
        const f = this.fills.get(c.id);
        if (!f) continue;
        const val = useAfter ? c.after : c.before;
        if (val === undefined) {
          delete f.frameIndex;
        } else {
          f.frameIndex = val;
        }
      }
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.updateSelectionOverlay();
    };

    applyValues(true);
    this.history.pushExecuted({
      label,
      execute: () => applyValues(true),
      undo: () => applyValues(false),
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setContextFade(enabled: boolean): void {
    this.stage.updateEnvironment({ contextFadeEnabled: enabled });
    this.syncArtworkRenderStates(false);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setFocalLengthMm(mm: number): void {
    this.interruptBookmarksPlayback();
    this.cameraRig.setFocalLengthMm(mm);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private getEffectiveHingeAnglesSnapshot(): Record<string, number> {
    const base = this.canvases.getHingeAnglesSnapshot();
    const transient = this.bookmarks.getTransientHingeAngles();
    if (!transient) return base;
    for (const key of Object.keys(base)) {
      if (
        Object.prototype.hasOwnProperty.call(transient, key) &&
        Number.isFinite(transient[key])
      ) {
        base[key] = transient[key];
      }
    }
    return base;
  }

  captureBookmark(name?: string, includeLighting = true): void {
    const existingCount = this.bookmarks.getBookmarks().length;
    const resolvedName = name?.trim() || `Shot ${existingCount + 1}`;
    const env = this.stage.getEnvironment();
    const environmentOverride = includeLighting
      ? {
          backgroundColor: env.backgroundColor,
          lightAzimuth: env.lightAzimuth,
          lightElevation: env.lightElevation,
          sunMode: env.sunMode,
          toonShading: env.toonShading,
          bloomEnabled: env.bloomEnabled,
        }
      : undefined;
    const hingeAngles = this.getEffectiveHingeAnglesSnapshot();

    this.bookmarks.addBookmark({
      name: resolvedName,
      camera: this.cameraRig.getState(),
      thumbnailDataUrl: this.captureThumbnailWithWidth(BOOKMARK_THUMB_MAX_WIDTH),
      transitionMs: 1200,
      ...(environmentOverride ? { environmentOverride } : {}),
      ...(Object.keys(hingeAngles).length > 0 ? { hingeAngles } : {}),
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  flyToBookmark(id: string): void {
    if (
      !this.bookmarks.flyToBookmark(
        id,
        this.cameraRig.getState(),
        this.stage.getEnvironment(),
        this.canvases.getHingeAnglesSnapshot(),
      )
    ) {
      return;
    }
    this.emitSnapshot();
  }

  playBookmarks(): void {
    if (
      !this.bookmarks.play(
        this.cameraRig.getState(),
        this.stage.getEnvironment(),
        this.canvases.getHingeAnglesSnapshot(),
      )
    ) {
      return;
    }
    this.emitSnapshot();
  }

  pauseBookmarks(): void {
    this.bookmarks.pause();
    this.emitSnapshot();
  }

  stopBookmarks(): void {
    this.bookmarks.stop();
    this.hadTransientBookmarkEnv = false;
    this.hadTransientBookmarkHinges = false;
    this.canvases.applyTransientHingeAngles(null);
    this.applyEnvironmentToScene();
    this.emitSnapshot();
  }

  stepBookmark(dir: 'prev' | 'next'): void {
    const hingeSnapshot = this.canvases.getHingeAnglesSnapshot();
    const ok =
      dir === 'next'
        ? this.bookmarks.stepNext(
            this.cameraRig.getState(),
            this.stage.getEnvironment(),
            hingeSnapshot,
          )
        : this.bookmarks.stepPrev(
            this.cameraRig.getState(),
            this.stage.getEnvironment(),
            hingeSnapshot,
          );
    if (!ok) return;
    this.emitSnapshot();
  }

  setBookmarkSpeed(speed: PlaybackSpeed): void {
    this.bookmarks.setSpeed(speed);
    this.emitSnapshot();
  }

  renameBookmark(id: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    this.bookmarks.renameBookmark(id, trimmed);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  reorderBookmark(id: string, targetIndex: number): void {
    this.bookmarks.reorderBookmark(id, targetIndex);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  setBookmarkTransitionMs(id: string, transitionMs: number): void {
    const existing = this.bookmarks.getBookmark(id);
    if (!existing || !Number.isFinite(transitionMs)) return;
    const clampedMs = Math.max(200, Math.min(10_000, Math.round(transitionMs)));
    if (existing.transitionMs === clampedMs) return;
    const beforeMs = existing.transitionMs;
    this.bookmarks.updateBookmark(id, { transitionMs: clampedMs });
    this.history.pushExecuted({
      label: 'Set Shot Transition Duration',
      execute: () => {
        this.bookmarks.updateBookmark(id, { transitionMs: clampedMs });
      },
      undo: () => {
        this.bookmarks.updateBookmark(id, { transitionMs: beforeMs });
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  updateBookmarkToCurrentView(id: string): void {
    const existing = this.bookmarks.getBookmark(id);
    if (!existing) return;
    const env = this.stage.getEnvironment();
    const patch: Parameters<BookmarkSequencer['updateBookmark']>[1] = {
      camera: this.cameraRig.getState(),
      thumbnailDataUrl: this.captureThumbnailWithWidth(BOOKMARK_THUMB_MAX_WIDTH),
    };
    if (existing.environmentOverride) {
      patch.environmentOverride = {
        backgroundColor: env.backgroundColor,
        lightAzimuth: env.lightAzimuth,
        lightElevation: env.lightElevation,
        sunMode: env.sunMode,
        toonShading: env.toonShading,
        bloomEnabled: env.bloomEnabled,
      };
    }
    const hingeAngles = this.getEffectiveHingeAnglesSnapshot();
    if (Object.keys(hingeAngles).length > 0) {
      patch.hingeAngles = hingeAngles;
    } else {
      patch.hingeAngles = undefined;
    }
    this.bookmarks.updateBookmark(id, patch);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteBookmark(id: string): void {
    if (!this.bookmarks.deleteBookmark(id)) return;
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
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
    const clonedFills: FillPolygonData[] = [];
    for (const fill of this.fills.values()) {
      if (fill.groupId === id) {
        const cloned = cloneFill(fill);
        cloned.id = this.allocateFillId('fill');
        cloned.groupId = copy.id;
        clonedFills.push(cloned);
      }
    }
    for (const s of clonedStrokes) {
      this.addStrokeInternal(s);
    }
    for (const f of clonedFills) {
      this.addFillInternal(f);
    }

    this.history.pushExecuted({
      label: 'Duplicate Group',
      execute: () => {
        this.stage.hydrate(afterStage);
        for (const s of clonedStrokes) {
          this.addStrokeInternal(cloneStroke(s));
        }
        for (const f of clonedFills) {
          this.addFillInternal(cloneFill(f));
        }
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (let i = clonedStrokes.length - 1; i >= 0; i--) {
          this.removeStrokeInternal(clonedStrokes[i].id);
        }
        for (let i = clonedFills.length - 1; i >= 0; i--) {
          this.removeFillInternal(clonedFills[i].id);
        }
        this.stage.hydrate(beforeStage);
        this.syncStrokeVisibility();
      },
    });
    this.syncStrokeVisibility();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  mergeGroupDown(id: string): void {
    const beforeStage = this.stage.serialize();
    const reassigned: Array<{ id: string; fromGroupId: string; toGroupId: string }> = [];
    const reassignedFills: Array<{ id: string; fromGroupId: string; toGroupId: string }> = [];
    const merged = this.stage.mergeGroupDown(id, (fromId, toId) => {
      for (const stroke of this.strokes.values()) {
        if (stroke.groupId === fromId) {
          reassigned.push({ id: stroke.id, fromGroupId: fromId, toGroupId: toId });
          stroke.groupId = toId;
        }
      }
      for (const fill of this.fills.values()) {
        if (fill.groupId === fromId) {
          reassignedFills.push({ id: fill.id, fromGroupId: fromId, toGroupId: toId });
          fill.groupId = toId;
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
        for (const item of reassignedFills) {
          const fill = this.fills.get(item.id);
          if (fill) fill.groupId = item.toGroupId;
        }
        this.stage.hydrate(afterStage);
        this.syncStrokeVisibility();
      },
      undo: () => {
        for (const item of reassigned) {
          const stroke = this.strokes.get(item.id);
          if (stroke) stroke.groupId = item.fromGroupId;
        }
        for (const item of reassignedFills) {
          const fill = this.fills.get(item.id);
          if (fill) fill.groupId = item.fromGroupId;
        }
        this.stage.hydrate(beforeStage);
        this.syncStrokeVisibility();
      },
    });
    this.syncStrokeVisibility();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  deleteGroup(id: string): void {
    const beforeStage = this.stage.serialize();
    const removedStrokes: StrokeData[] = [];
    const removedFills: FillPolygonData[] = [];
    const groups = this.stage.getGroups();
    if (groups.length <= 1 || !this.stage.getGroup(id)) return;

    for (const stroke of this.strokes.values()) {
      if (stroke.groupId === id) {
        removedStrokes.push(cloneStroke(stroke));
      }
    }
    for (const fill of this.fills.values()) {
      if (fill.groupId === id) {
        removedFills.push(cloneFill(fill));
      }
    }

    const deleted = this.stage.deleteGroup(id);
    if (!deleted) return;
    const afterStage = this.stage.serialize();

    for (const s of removedStrokes) {
      this.removeStrokeInternal(s.id);
    }
    for (const f of removedFills) {
      this.removeFillInternal(f.id);
    }
    this.pruneSelection();

    this.history.pushExecuted({
      label: 'Delete Group',
      execute: () => {
        for (const s of removedStrokes) {
          this.removeStrokeInternal(s.id);
        }
        for (const f of removedFills) {
          this.removeFillInternal(f.id);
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
        for (const f of removedFills) {
          this.addFillInternal(cloneFill(f));
        }
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
      },
    });
    this.syncStrokeVisibility();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  selectGroupStrokes(id: string): void {
    if (!this.stage.getGroup(id)) return;
    this.cancelActiveJoystickTransform();
    this.selectedGuideId = null;
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.tools.selectGroup(id);
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  updateEnvironment(patch: Partial<EnvironmentConfig>): void {
    this.bookmarks.clearTransientEnvironment();
    this.hadTransientBookmarkEnv = false;
    this.stage.updateEnvironment(patch);
    this.applyEnvironmentToScene();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  applyEnvironmentPreset(presetId: string): void {
    this.bookmarks.clearTransientEnvironment();
    this.hadTransientBookmarkEnv = false;
    this.stage.applyPreset(presetId);
    this.applyEnvironmentToScene();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  setTransformMode(mode: TransformMode): void {
    this.cancelActiveGizmoDrag();
    if (this.joystickActive) {
      this.endJoystickTransform();
    }
    let nextMode: TransformMode = mode;
    if (this.selectedLightId) {
      const light = this.lights.getLight(this.selectedLightId);
      if (light) {
        if (light.kind === 'point' && nextMode !== 'move') {
          nextMode = 'move';
        } else if (light.kind === 'spot' && nextMode === 'scale') {
          nextMode = 'move';
        }
      }
    }
    this.transformMode = nextMode;
    this.transformControls.setMode(toTransformControlsMode(nextMode));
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

    if (this.selectedLightId !== null) {
      const light = this.lights.getLight(this.selectedLightId);
      this.activeCanvasTransform = null;
      this.activeGuideTransform = null;
      this.activeLightTransform = light
        ? {
            id: light.id,
            beforePos: cloneVec3(light.position),
            ...(light.target ? { beforeTarget: cloneVec3(light.target) } : {}),
          }
        : null;
      return;
    }

    this.activeLightTransform = null;
    if (this.selectedCanvasId !== null) {
      const canvas = this.canvases.getCanvas(this.selectedCanvasId);
      this.activeGuideTransform = null;
      this.activeCanvasTransform = canvas
        ? {
            id: canvas.id,
            before: {
              position: cloneVec3(canvas.position),
              rotation: cloneVec3(canvas.rotation),
              scale: cloneVec3(canvas.scale),
            },
          }
        : null;
      return;
    }

    this.activeCanvasTransform = null;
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

    if (this.activeLightTransform) {
      const { id, beforePos, beforeTarget } = this.activeLightTransform;
      if (this.transformMode === 'move') {
        const nextPos: Vec3 = [
          beforePos[0] + delta[0],
          beforePos[1] + delta[1],
          beforePos[2] + delta[2],
        ];
        const nextTarget: Vec3 | undefined = beforeTarget
          ? [
              beforeTarget[0] + delta[0],
              beforeTarget[1] + delta[1],
              beforeTarget[2] + delta[2],
            ]
          : undefined;
        this.lights.transformLight(id, nextPos, nextTarget);
      } else if (this.transformMode === 'rotate' && beforeTarget) {
        _euler.set(delta[0], delta[1], delta[2], 'XYZ');
        _eulerQuat.setFromEuler(_euler);
        const aim = new THREE.Vector3(
          beforeTarget[0] - beforePos[0],
          beforeTarget[1] - beforePos[1],
          beforeTarget[2] - beforePos[2],
        ).applyQuaternion(_eulerQuat);
        this.lights.transformLight(id, beforePos, [
          beforePos[0] + aim.x,
          beforePos[1] + aim.y,
          beforePos[2] + aim.z,
        ]);
      }
      this.updateSelectionOverlay();
      return;
    }

    if (this.activeCanvasTransform) {
      const { id, before } = this.activeCanvasTransform;
      if (this.transformMode === 'move') {
        this.canvases.transformCanvas(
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
        this.canvases.transformCanvas(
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
        this.canvases.transformCanvas(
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

    if (this.activeLightTransform) {
      const { id, beforePos, beforeTarget } = this.activeLightTransform;
      this.activeLightTransform = null;
      this.commitLightTransformSession(id, beforePos, beforeTarget);
      return;
    }

    if (this.activeCanvasTransform) {
      const { id, before } = this.activeCanvasTransform;
      this.activeCanvasTransform = null;
      this.commitCanvasTransformSession(id, before);
      return;
    }

    if (this.activeGuideTransform) {
      const { id, before } = this.activeGuideTransform;
      this.activeGuideTransform = null;
      this.commitGuideTransformSession(id, before);
      return;
    }

    const committedMode = this.transformMode;
    const committedDelta: Vec3 =
      committedMode === 'move'
        ? cloneVec3(this.joystickMoveAccum)
        : committedMode === 'rotate'
          ? cloneVec3(this.joystickRotateAccum)
          : [this.joystickScaleAccum, this.joystickScaleAccum, this.joystickScaleAccum];

    const changed = this.tools.commitTransformSession(`Transform Selected (${committedMode})`);
    if (changed) {
      this.lastTransformRecord = { mode: committedMode, delta: committedDelta };
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
  }

  nudgeSelectedAxis(axis: 'x' | 'y' | 'z', sign: 1 | -1): boolean {
    if (this.disposed) return false;
    this.cancelActiveGizmoDrag();
    if (this.joystickActive) {
      this.endJoystickTransform();
    }

    const mode = this.transformMode;
    if (this.selectedLightId !== null) {
      const light = this.lights.getLight(this.selectedLightId);
      if (!light) return false;
      if (mode === 'scale') return false;
      if (mode === 'rotate' && !light.target) return false;
    } else if (this.selectedCanvasId !== null) {
      if (!this.canvases.getCanvas(this.selectedCanvasId)) return false;
    } else if (this.selectedGuideId !== null) {
      if (!this.guides.getGuide(this.selectedGuideId)) return false;
    } else {
      const strokeCount = this.tools.getSelection().length;
      const fillCount = this.tools.getSelectedFillIds?.().length ?? 0;
      if (strokeCount === 0 && fillCount === 0) return false;
    }

    const delta: Vec3 =
      mode === 'scale'
        ? (() => {
            const factor = sign > 0 ? 1.1 : 1 / 1.1;
            return [factor, factor, factor];
          })()
        : (() => {
            const step = (mode === 'rotate' ? Math.PI / 12 : 0.2) * sign;
            return [
              axis === 'x' ? step : 0,
              axis === 'y' ? step : 0,
              axis === 'z' ? step : 0,
            ];
          })();

    this.beginJoystickTransform();
    try {
      if (this.activeLightTransform) {
        const { id, beforePos, beforeTarget } = this.activeLightTransform;
        if (mode === 'move') {
          const nextPos: Vec3 = [
            beforePos[0] + delta[0],
            beforePos[1] + delta[1],
            beforePos[2] + delta[2],
          ];
          const nextTarget: Vec3 | undefined = beforeTarget
            ? [
                beforeTarget[0] + delta[0],
                beforeTarget[1] + delta[1],
                beforeTarget[2] + delta[2],
              ]
            : undefined;
          this.lights.transformLight(id, nextPos, nextTarget);
        } else if (mode === 'rotate' && beforeTarget) {
          _euler.set(delta[0], delta[1], delta[2], 'XYZ');
          _eulerQuat.setFromEuler(_euler);
          const aim = new THREE.Vector3(
            beforeTarget[0] - beforePos[0],
            beforeTarget[1] - beforePos[1],
            beforeTarget[2] - beforePos[2],
          ).applyQuaternion(_eulerQuat);
          this.lights.transformLight(id, beforePos, [
            beforePos[0] + aim.x,
            beforePos[1] + aim.y,
            beforePos[2] + aim.z,
          ]);
        }
        this.joystickActive = false;
        this.activeLightTransform = null;
        return this.commitLightTransformSession(id, beforePos, beforeTarget);
      }

      if (this.activeCanvasTransform) {
        const { id, before } = this.activeCanvasTransform;
        if (mode === 'move') {
          this.canvases.transformCanvas(
            id,
            [
              before.position[0] + delta[0],
              before.position[1] + delta[1],
              before.position[2] + delta[2],
            ],
            before.rotation,
            before.scale,
          );
        } else if (mode === 'rotate') {
          _euler.set(delta[0], delta[1], delta[2], 'XYZ');
          _gizmoDeltaQuat.setFromEuler(_euler);
          _euler.set(before.rotation[0], before.rotation[1], before.rotation[2], 'XYZ');
          _baseQuat.setFromEuler(_euler);
          _eulerQuat.copy(_gizmoDeltaQuat).multiply(_baseQuat);
          _euler.setFromQuaternion(_eulerQuat, 'XYZ');
          this.canvases.transformCanvas(
            id,
            before.position,
            [_euler.x, _euler.y, _euler.z],
            before.scale,
          );
        } else {
          this.canvases.transformCanvas(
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
        this.joystickActive = false;
        this.activeCanvasTransform = null;
        return this.commitCanvasTransformSession(id, before);
      }

      if (this.activeGuideTransform) {
        const { id, before } = this.activeGuideTransform;
        if (mode === 'move') {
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
        } else if (mode === 'rotate') {
          _euler.set(delta[0], delta[1], delta[2], 'XYZ');
          _gizmoDeltaQuat.setFromEuler(_euler);
          _euler.set(before.rotation[0], before.rotation[1], before.rotation[2], 'XYZ');
          _baseQuat.setFromEuler(_euler);
          _eulerQuat.copy(_gizmoDeltaQuat).multiply(_baseQuat);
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
        this.joystickActive = false;
        this.activeGuideTransform = null;
        return this.commitGuideTransformSession(id, before);
      }

      this.tools.previewTransformSelected(mode, delta);
      this.joystickActive = false;
      const changed = this.tools.commitTransformSession(`Transform Selected (${mode})`);
      if (changed) {
        this.lastTransformRecord = { mode, delta: cloneVec3(delta) };
        this.updateSelectionOverlay();
        this.emitSnapshot();
        this.events.emit('mutated', undefined);
      }
      return changed;
    } finally {
      if (this.joystickActive) {
        this.cancelActiveJoystickTransform();
      }
    }
  }

  /**
   * R2.3: Duplicates the active selection (optional) and repeats the last committed Move/Rotate/Scale delta.
   */
  repeatLastTransform(duplicateFirst = true): boolean {
    if (this.disposed || !this.lastTransformRecord) return false;
    const strokeIds = this.tools.getSelection();
    const fillIds = this.tools.getSelectedFillIds?.() ?? [];
    if (strokeIds.length === 0 && fillIds.length === 0) return false;
    const { mode, delta } = this.lastTransformRecord;
    if (duplicateFirst) {
      this.duplicateSelected();
    }
    this.tools.beginTransformSession();
    this.tools.previewTransformSelected(mode, cloneVec3(delta));
    const changed = this.tools.commitTransformSession(`Repeat Transform (${mode})`);
    if (changed) {
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
    return changed;
  }

  copySelected(): void {
    const count = this.tools.copySelected();
    if (count > 0) {
      this.emitToast(count === 1 ? '1 curve copied' : `${count} curves copied`);
    }
    this.emitSnapshot();
  }

  pasteClipboard(): void {
    const pasted = this.tools.pasteClipboard();
    if (pasted.length === 0) return;
    this.selectedGuideId = null;
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.updateSelectionOverlay();
    this.emitToast(pasted.length === 1 ? '1 curve pasted' : `${pasted.length} curves pasted`);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  duplicateSelected(): void {
    if (this.selectedLightId !== null || this.selectedCanvasId !== null) return;
    if (this.selectedGuideId !== null) {
      const exists = this.guides.getGuide(this.selectedGuideId) !== undefined;
      this.duplicateGuide(this.selectedGuideId);
      if (exists) {
        this.emitToast('1 guide duplicated');
      }
      return;
    }
    if (
      this.tools.getSelection().length === 0 &&
      this.tools.getSelectedFillIds().length === 0
    ) {
      return;
    }
    const beforeFills = this.fills.size;
    const duplicated = this.tools.duplicateSelected();
    const createdFills = Math.max(0, this.fills.size - beforeFills);
    const total = duplicated.length + createdFills;
    if (total === 0) return;

    const message =
      createdFills > 0 && duplicated.length === 0
        ? createdFills === 1
          ? '1 fill duplicated'
          : `${createdFills} fills duplicated`
        : createdFills > 0
          ? `${total} items duplicated`
          : duplicated.length === 1
            ? '1 curve duplicated'
            : `${duplicated.length} curves duplicated`;
    this.updateSelectionOverlay();
    this.emitToast(message);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  flipSelected(axis: 'x' | 'y'): void {
    this.cancelActiveJoystickTransform();
    this.cameraRig.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(this.cameraRig.camera.matrixWorld, 0).normalize();
    const up = new THREE.Vector3().setFromMatrixColumn(this.cameraRig.camera.matrixWorld, 1).normalize();
    const changed = this.tools.flipSelected(
      axis,
      [right.x, right.y, right.z],
      [up.x, up.y, up.z],
    );
    if (!changed) return;
    this.updateSelectionOverlay();
    this.emitToast(axis === 'x' ? 'Flipped horizontally' : 'Flipped vertically');
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  deleteSelected(): void {
    if (this.guardViewerMode()) return;
    this.cancelActiveJoystickTransform();
    if (this.selectedLightId !== null) {
      this.deleteSceneLight(this.selectedLightId);
      return;
    }
    if (this.selectedCanvasId !== null) {
      this.deleteCanvas(this.selectedCanvasId);
      return;
    }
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
    this.curveDragState = null;
    this.editingCurveStrokeId = null;
    this.clearCurveHandlesOverlay();
    this.selectedGuideId = null;
    this.selectedCanvasId = null;
    this.clearSelectedLight();
    this.tools.clearSelection();
    this.updateSelectionOverlay();
    this.emitSnapshot();
  }

  restyleSelected(patch: RestylePatch): void {
    if (this.guardViewerMode()) return;
    const changed = this.tools.restyleSelected(patch);
    if (!changed) return;
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  snapCamera(preset: ViewPreset): void {
    this.interruptBookmarksPlayback();
    this.cameraRig.snapToView(preset);
    this.emitCameraChangeIfNeeded();
    if (!this.isFollowingRemoteCamera) {
      this.events.emit('localCameraManualMove', undefined);
      this.emitCollabCursorMove();
    }
  }

  orbitCamera(dx: number, dy: number): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    this.interruptBookmarksPlayback();
    this.cameraRig.orbit(dx, dy);
    if (!this.isFollowingRemoteCamera) {
      this.events.emit('localCameraManualMove', undefined);
      this.emitCollabCursorMove();
    }
  }

  getCameraQuaternion(): CameraQuaternion {
    if (typeof this.cameraRig?.getOrientationQuaternion === 'function') {
      return this.cameraRig.getOrientationQuaternion();
    }
    const q = this.cameraRig?.camera?.quaternion;
    return q ? [q.x, q.y, q.z, q.w] : [0, 0, 0, 1];
  }

  undo(): void {
    if (this.guardViewerMode()) return;
    if (this.penDraft) {
      this.penDraft.undo();
      if (!this.penDraft.count) this.cancelPenPath();
      else this.previewPenPath();
      return;
    }
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.finalizeLiquifySession(true);
    this.tools.commitEraseSession();
    const undoRes = this.history.undoLocal();
    if (!undoRes.undone) {
      if (undoRes.reason === 'revision_mismatch') {
        this.emitToast('Undo skipped: another collaborator updated this item.');
      }
      return;
    }
    this.pruneSelection();
    this.syncStrokeVisibility();
    this.syncGroupModifiers(true);
    this.applyEnvironmentToScene();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  redo(): void {
    if (this.penDraft) return;
    if (this.guardViewerMode()) return;
    this.cancelActiveJoystickTransform();
    this.cancelTransientDrawings();
    this.finalizeLiquifySession(true);
    this.tools.commitEraseSession();
    if (!this.history.redo()) return;
    this.pruneSelection();
    this.syncStrokeVisibility();
    this.syncGroupModifiers(true);
    this.applyEnvironmentToScene();
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  exportImage(opts: Omit<ImageExportOptions, 'hideObjects' | 'postProcess'>): string {
    this.syncArtworkRenderStates(true);
    try {
      return exportCanvasToImage(this.renderer, this.scene, this.cameraRig.camera, {
        ...opts,
        postProcess: this.postProcessing,
        hideObjects: [
          this.guides.root,
          this.gridHelper,
          this.mirrorGroup,
          this.overlaysRoot,
          ...this.studioRoot.children.filter((c) => Boolean(c.userData?.guratNonExportGuide)),
          ...this.canvases.getOverlayObjects(),
          ...this.lights.getOverlayObjects(),
          ...(opts.transparentBackground && opts.format === 'png' ? [this.shadowPlane] : []),
        ],
      });
    } finally {
      this.syncArtworkRenderStates(false);
    }
  }

  captureViewportForAi(opts?: {
    maxWidth?: number;
    format?: 'png' | 'jpeg' | 'webp';
    quality?: number;
    transparentBackground?: boolean;
    cameraOverride?: Partial<CameraState>;
    projectionOverride?: CameraProjection;
  }): { dataUrl: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' } {
    const maxWidth = clamp(Math.round(opts?.maxWidth ?? 1024), 1, 1024);
    const requestedFormat = opts?.format ?? 'png';
    const exportFormat: 'png' | 'jpeg' = requestedFormat === 'jpeg' ? 'jpeg' : 'png';
    const hasCameraOverride = Boolean(
      opts?.cameraOverride && Object.keys(opts.cameraOverride).length > 0,
    );
    const hasProjectionOverride =
      opts?.projectionOverride === 'perspective' ||
      opts?.projectionOverride === 'orthographic';

    const prevCamera = this.cameraRig.getState();
    const prevProjection: CameraProjection =
      typeof this.cameraRig.getProjection === 'function'
        ? this.cameraRig.getProjection()
        : 'perspective';
    const prevFollow = this.isFollowingRemoteCamera;

    try {
      if (hasCameraOverride || hasProjectionOverride) {
        this.isFollowingRemoteCamera = true;
        if (hasProjectionOverride && typeof this.cameraRig.setProjection === 'function') {
          this.cameraRig.setProjection(opts!.projectionOverride!);
          if (this.transformControls) {
            this.transformControls.camera = this.cameraRig.camera;
          }
        }
        if (hasCameraOverride) {
          const ov = opts!.cameraOverride!;
          this.cameraRig.setState({
            target: ov.target ? cloneVec3(ov.target) : cloneVec3(prevCamera.target),
            azimuth: ov.azimuth ?? prevCamera.azimuth,
            polar: ov.polar ?? prevCamera.polar,
            distance: ov.distance ?? prevCamera.distance,
            fov: ov.fov ?? prevCamera.fov,
          });
        }
      }

      const dataUrl = this.exportImage({
        format: exportFormat,
        scale: 1,
        transparentBackground:
          Boolean(opts?.transparentBackground) && requestedFormat !== 'jpeg',
        maxWidth,
      });
      const headerMatch = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(dataUrl);
      const mimeType = headerMatch
        ? (headerMatch[1].toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp')
        : requestedFormat === 'jpeg'
          ? 'image/jpeg'
          : 'image/png';
      return { dataUrl, mimeType };
    } finally {
      if (hasCameraOverride || hasProjectionOverride) {
        try {
          if (hasProjectionOverride && typeof this.cameraRig.setProjection === 'function') {
            this.cameraRig.setProjection(prevProjection);
            if (this.transformControls) {
              this.transformControls.camera = this.cameraRig.camera;
            }
          }
          this.cameraRig.setState(prevCamera);
        } finally {
          this.isFollowingRemoteCamera = prevFollow;
        }
      }
    }
  }

  recordVideo(opts: VideoExportOptions): Promise<Blob> {
    if (this.disposed) {
      return Promise.reject(new Error('Engine is disposed.'));
    }
    if (this.videoRecordingActive) {
      return Promise.reject(new Error('A video recording is already in progress.'));
    }
    this.videoRecordingActive = true;

    let prevCamera: ReturnType<CameraRig['getState']> | null = null;
    let prevHadTransientEnv = false;
    let prevHadTransientHinges = false;
    let prevTransientEnv: Partial<EnvironmentConfig> | null = null;
    let prevTransientHinges: Record<string, number> | null = null;
    let savedBookmarks: CameraBookmark[] = [];
    let savedSpeed: PlaybackSpeed = 1;
    let wasBookmarksFlying = false;
    let prevAnimConfig: AnimationConfig | null = null;
    let wasPlayingAnimation = false;
    let animExportStep = 0;
    let animExportFrames: number[] = [0];
    let animExportFps = 12;
    let animWithCamera = false;
    let exportAudioStop: (() => void) | null = null;
    let savedShaderTime = this.materialFactory?.getTime?.() ?? this.shaderClockSec ?? 0;
    let videoShaderElapsedSec = 0;
    let prevVisibilities: Array<{ obj: THREE.Object3D; visible: boolean }> = [];
    let savedItemVisibilities: Array<{ mesh: THREE.Mesh; visible: boolean }> = [];
    let timelapseEntries: Array<{ mesh: THREE.Mesh; outlineMesh?: THREE.Mesh }> = [];
    let preparedState = false;
    let preparedBookmarks = false;
    let restored = false;
    let restoreStateReturned = false;

    const runRestore = () => {
      if (restored) return;
      restored = true;
      this.videoRecordingActive = false;
      if (exportAudioStop) {
        try {
          exportAudioStop();
        } catch {
          // ignore audio teardown errors
        }
        exportAudioStop = null;
      }
      if (this.disposed) return;
      for (const entry of prevVisibilities) {
        entry.obj.visible = entry.visible;
      }
      for (const entry of savedItemVisibilities) {
        entry.mesh.visible = entry.visible;
      }
      if (preparedState && prevCamera !== null) {
        this.cameraRig.setState(prevCamera);
      }
      if (prevAnimConfig !== null && this.timeline) {
        this.timeline.hydrate(prevAnimConfig);
        if (wasPlayingAnimation) {
          this.timeline.play();
        }
      }
      const resetForSequence = preparedBookmarks && (opts.mode === 'sequence' || animWithCamera);
      if (preparedBookmarks) {
        if (opts.mode === 'sequence' || animWithCamera) {
          this.bookmarks.hydrate(savedBookmarks);
          this.bookmarks.setSpeed(savedSpeed);
        } else if (wasBookmarksFlying) {
          this.bookmarks.pause();
        }
      }
      if (resetForSequence) {
        this.hadTransientBookmarkEnv = false;
        this.hadTransientBookmarkHinges = false;
        this.applyEnvironmentToScene(undefined, false);
        this.canvases.applyTransientHingeAngles(null);
      } else if (preparedState) {
        this.hadTransientBookmarkEnv = prevHadTransientEnv;
        this.hadTransientBookmarkHinges = prevHadTransientHinges;
        this.applyEnvironmentToScene(prevTransientEnv, false);
        this.canvases.applyTransientHingeAngles(prevTransientHinges);
      }
      this.syncArtworkRenderStates(false);
      this.syncGroupModifiers(false);
      this.materialFactory?.updateTime?.(savedShaderTime);
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.postProcessing.render(this.scene, this.cameraRig.camera);
    };

    const effectiveAnimConfig = this.timeline
      ? this.timeline.getConfig()
      : createDefaultAnimationConfig();
    const effectiveOpts: VideoExportOptions =
      opts.mode === 'animation'
        ? (() => {
            const populated = collectMotionActiveFrames(
              effectiveAnimConfig,
              computePopulatedFrames(
                this.strokes.values(),
                this.fills.values(),
                effectiveAnimConfig.frameCount,
              ),
            );
            animExportFrames = expandAnimationPlaybackFrames(
              effectiveAnimConfig,
              populated,
              effectiveAnimConfig.playbackEnd === undefined,
            );
            animExportFps = effectiveAnimConfig.fps;
            return {
              ...opts,
              fps: animExportFps,
              durationSec: animExportFrames.length / animExportFps,
            };
          })()
        : opts;

    const startRecordingWithOptionalAudio = async (): Promise<Blob> => {
      let audioStream: MediaStream | null = null;
      if (
        opts.mode === 'animation' &&
        effectiveAnimConfig.audioTracks &&
        effectiveAnimConfig.audioTracks.length > 0
      ) {
        try {
          const rangeStartSec = (animExportFrames[0] ?? 0) / Math.max(1, animExportFps);
          const totalDurSec = animExportFrames.length / Math.max(1, animExportFps);
          const created = await this.audio?.createExportAudioStream(
            effectiveAnimConfig.audioTracks,
            rangeStartSec,
            totalDurSec,
            animExportFps,
          );
          if (created) {
            audioStream = created.stream;
            exportAudioStop = created.stop;
          }
        } catch {
          audioStream = null;
        }
      }
      return recordCanvasVideo(
        {
          canvas: this.renderer.domElement,
          getBookmarkCount: () => this.bookmarks.getBookmarks().length,
          prepareRecording: () => {
            try {
              prevCamera = this.cameraRig.getState();
              prevHadTransientEnv = this.hadTransientBookmarkEnv;
              prevHadTransientHinges = this.hadTransientBookmarkHinges;
              prevTransientEnv = this.bookmarks.getTransientEnvironment();
              prevTransientHinges = this.bookmarks.getTransientHingeAngles();
              prevAnimConfig = this.timeline ? this.timeline.serialize() : null;
              wasPlayingAnimation = this.timeline ? this.timeline.isPlaying() : false;
              savedShaderTime = this.materialFactory?.getTime?.() ?? this.shaderClockSec ?? 0;
              videoShaderElapsedSec = 0;
              preparedState = true;
              const prevHinges = this.canvases.getHingeAnglesSnapshot();
              savedBookmarks = this.bookmarks.serialize();
              savedSpeed = this.bookmarks.getSpeed();
              wasBookmarksFlying = this.bookmarks.isFlying();
              preparedBookmarks = true;

              const hideObjects: THREE.Object3D[] = [
                this.guides.root,
                this.gridHelper,
                this.mirrorGroup,
                this.overlaysRoot,
                ...this.canvases.getOverlayObjects(),
                ...this.lights.getOverlayObjects(),
              ];
              prevVisibilities = hideObjects.map((obj) => ({ obj, visible: obj.visible }));
              for (const obj of hideObjects) {
                obj.visible = false;
              }

              if (opts.mode === 'animation') {
                animExportStep = 0;
                this.timeline.pause();
                this.timeline.setCurrentFrame(animExportFrames[0] ?? 0);
                animWithCamera = Boolean(opts.includeCameraMotion && savedBookmarks.length >= 2);
                if (animWithCamera) {
                  const targetTotalMs = Math.max(
                    100,
                    Math.round((animExportFrames.length / animExportFps) * 1000),
                  );
                  let rawTotalMs = 0;
                  for (let i = 1; i < savedBookmarks.length; i++) {
                    rawTotalMs += Math.max(1, savedBookmarks[i].transitionMs || 1200);
                  }
                  const scale = rawTotalMs > 0 ? targetTotalMs / rawTotalMs : 1;
                  const scaledBookmarks = savedBookmarks.map((bm, idx) =>
                    idx === 0
                      ? { ...bm }
                      : {
                          ...bm,
                          transitionMs: Math.max(
                            1,
                            Math.round(Math.max(1, bm.transitionMs || 1200) * scale),
                          ),
                        },
                  );
                  this.bookmarks.hydrate(scaledBookmarks);
                  this.bookmarks.setSpeed(1);
                  this.cameraRig.setState(scaledBookmarks[0].camera);
                  this.bookmarks.play(
                    scaledBookmarks[0].camera,
                    this.stage.getEnvironment(),
                    scaledBookmarks[0].hingeAngles ?? prevHinges,
                  );
                }
              }

              // Suppress Context Fade and Onion Skinning across all exported video frames.
              this.syncArtworkRenderStates(true);
              if (opts.mode === 'animation') {
                this.syncGroupModifiers(false, 0, true);
              }

              if (opts.mode === 'timelapse') {
                savedItemVisibilities = [];
                timelapseEntries = [];
                for (const id of this.strokes.keys()) {
                  const mesh = this.strokeMeshes.get(id);
                  if (!mesh) continue;
                  savedItemVisibilities.push({ mesh, visible: mesh.visible });
                  const outlineMesh = this.outlineMeshes?.get(id);
                  if (outlineMesh) {
                    savedItemVisibilities.push({ mesh: outlineMesh, visible: outlineMesh.visible });
                  }
                  if (mesh.visible) {
                    const visibleOutline =
                      outlineMesh && outlineMesh.visible ? outlineMesh : undefined;
                    timelapseEntries.push({ mesh, outlineMesh: visibleOutline });
                    mesh.visible = false;
                    if (visibleOutline) {
                      visibleOutline.visible = false;
                    }
                  } else if (outlineMesh && outlineMesh.visible) {
                    outlineMesh.visible = false;
                  }
                }
                for (const id of this.fills.keys()) {
                  const mesh = this.fillMeshes.get(id);
                  if (!mesh) continue;
                  savedItemVisibilities.push({ mesh, visible: mesh.visible });
                  if (mesh.visible) {
                    timelapseEntries.push({ mesh });
                    mesh.visible = false;
                  }
                }
              }

              if (opts.mode === 'sequence' && savedBookmarks.length >= 2) {
                let exportBookmarks = savedBookmarks;
                let exportSpeed: PlaybackSpeed = savedSpeed;
                if (
                  opts.durationSec !== undefined &&
                  Number.isFinite(opts.durationSec) &&
                  opts.durationSec > 0
                ) {
                  const targetTotalMs = Math.max(100, opts.durationSec * 1000);
                  let rawTotalMs = 0;
                  for (let i = 1; i < savedBookmarks.length; i++) {
                    rawTotalMs += Math.max(1, savedBookmarks[i].transitionMs || 1200);
                  }
                  const scale = rawTotalMs > 0 ? targetTotalMs / rawTotalMs : 1;
                  exportBookmarks = savedBookmarks.map((bm, idx) =>
                    idx === 0
                      ? { ...bm }
                      : {
                          ...bm,
                          transitionMs: Math.max(
                            1,
                            Math.round(Math.max(1, bm.transitionMs || 1200) * scale),
                          ),
                        },
                  );
                  exportSpeed = 1;
                }
                this.bookmarks.hydrate(exportBookmarks);
                this.bookmarks.setSpeed(exportSpeed);
                this.bookmarks.play(
                  exportBookmarks[0].camera,
                  this.stage.getEnvironment(),
                  exportBookmarks[0].hingeAngles ?? prevHinges,
                );
              }

              restoreStateReturned = true;
              return runRestore;
            } catch (error) {
              runRestore();
              throw error;
            }
          },
          stepFrame: (mode, dtSec, progress) => {
            if (!prevCamera) return false;
            if (mode === 'animation') {
              const targetFrameIdx =
                animExportFrames[Math.min(animExportStep, animExportFrames.length - 1)] ?? 0;
              const frameTimeSec = animExportStep / animExportFps;
              this.materialFactory?.updateTime?.(frameTimeSec);
              this.timeline.setCurrentFrame(targetFrameIdx);
              if (animWithCamera && animExportStep > 0) {
                const camFrame = this.bookmarks.tick(1 / animExportFps);
                if (camFrame) {
                  this.cameraRig.setState(camFrame.camera);
                  if (camFrame.transientEnv !== null) {
                    this.hadTransientBookmarkEnv = true;
                    this.applyEnvironmentToScene(camFrame.transientEnv, true);
                  } else if (this.hadTransientBookmarkEnv) {
                    this.hadTransientBookmarkEnv = false;
                    this.applyEnvironmentToScene(null, true);
                  }
                  if (camFrame.transientHingeAngles !== null) {
                    this.hadTransientBookmarkHinges = true;
                    this.canvases.applyTransientHingeAngles(camFrame.transientHingeAngles);
                  } else if (this.hadTransientBookmarkHinges) {
                    this.hadTransientBookmarkHinges = false;
                    this.canvases.applyTransientHingeAngles(null);
                  }
                }
              }
              this.syncArtworkRenderStates(true);
              this.syncGroupModifiers(false, frameTimeSec, true);
              const hasMore = animExportStep < animExportFrames.length - 1;
              animExportStep += 1;
              return hasMore;
            }
            videoShaderElapsedSec += Math.max(0, dtSec);
            this.materialFactory?.updateTime?.(videoShaderElapsedSec);
            if (mode === 'turntable') {
              this.cameraRig.setState({
                ...prevCamera,
                target: cloneVec3(prevCamera.target),
                azimuth: prevCamera.azimuth + progress * Math.PI * 2,
              });
              return progress < 1;
            }

            if (mode === 'timelapse') {
              const total = timelapseEntries.length;
              const revealCount =
                progress >= 1 ? total : Math.min(total, Math.round(progress * total));
              for (let i = 0; i < total; i++) {
                const show = i < revealCount;
                const entry = timelapseEntries[i];
                entry.mesh.visible = show;
                if (entry.outlineMesh) {
                  entry.outlineMesh.visible = show;
                }
              }
              this.cameraRig.setState({
                ...prevCamera,
                target: cloneVec3(prevCamera.target),
                azimuth: prevCamera.azimuth + progress * (Math.PI * 0.25),
              });
              return progress < 1;
            }

            const frame = this.bookmarks.tick(dtSec);
            if (!frame) return false;
            this.cameraRig.setState(frame.camera);
            if (frame.transientEnv !== null) {
              this.hadTransientBookmarkEnv = true;
              this.applyEnvironmentToScene(frame.transientEnv, true);
            } else if (this.hadTransientBookmarkEnv) {
              this.hadTransientBookmarkEnv = false;
              this.applyEnvironmentToScene(null, true);
            }
            if (frame.transientHingeAngles !== null) {
              this.hadTransientBookmarkHinges = true;
              this.canvases.applyTransientHingeAngles(frame.transientHingeAngles);
            } else if (this.hadTransientBookmarkHinges) {
              this.hadTransientBookmarkHinges = false;
              this.canvases.applyTransientHingeAngles(null);
            }
            return this.bookmarks.isFlying();
          },
          renderFrame: () => {
            this.postProcessing.render(this.scene, this.cameraRig.camera);
          },
        },
        { ...effectiveOpts, audioStream },
      );
    };

    let recordingPromise: Promise<Blob>;
    try {
      recordingPromise = startRecordingWithOptionalAudio();
    } catch (error) {
      this.videoRecordingActive = false;
      return Promise.reject(error);
    }

    return recordingPromise.finally(() => {
      if (!restoreStateReturned) {
        this.videoRecordingActive = false;
      }
    });
  }

  exportOBJPackage(fileBaseName?: string): ObjExportPackage {
    this.syncArtworkRenderStates(true);
    this.rebuildStudioMeshes();
    try {
      const groupsWithEffectiveVisibility = this.stage.getGroups().map((group) => ({
        ...group,
        visible: this.stage.isGroupVisible(group.id),
      }));
      return exportSceneToOBJPackage(
        Array.from(this.strokes.values()),
        groupsWithEffectiveVisibility,
        (id) => this.strokeMeshes.get(id),
        Array.from(this.fills.values()),
        (id) => this.fillMeshes.get(id),
        fileBaseName ?? this.projectName,
        this.collectExportableStudioMeshes(),
        this.buildExportUnitComment(),
      );
    } finally {
      this.syncArtworkRenderStates(false);
    }
  }

  exportOBJ(): string {
    return this.exportOBJPackage().obj;
  }

  async exportGLB(): Promise<ArrayBuffer> {
    this.syncArtworkRenderStates(true);
    this.rebuildStudioMeshes();
    try {
      const groupsWithEffectiveVisibility = this.stage.getGroups().map((group) => ({
        ...group,
        visible: this.stage.isGroupVisible(group.id),
      }));
      return await exportSceneToGLB(
        Array.from(this.strokes.values()),
        groupsWithEffectiveVisibility,
        (id) => this.strokeMeshes.get(id),
        Array.from(this.fills.values()),
        (id) => this.fillMeshes.get(id),
        this.collectExportableStudioMeshes(),
      );
    } finally {
      this.syncArtworkRenderStates(false);
    }
  }

  exportProjectToSvg(options?: {
    width?: number;
    height?: number;
    transparentBackground?: boolean;
  }): { fileName: string; svgText: string } {
    const width = Math.max(1, Math.round(options?.width ?? 1920));
    const height = Math.max(1, Math.round(options?.height ?? 1080));
    const transparentBackground = options?.transparentBackground ?? false;

    this.syncArtworkRenderStates(true);
    try {
      const camera = this.cameraRig.camera;
      camera.updateMatrixWorld(true);

      const groupsWithEffectiveVisibility = this.stage.getGroups().map((group) => ({
        ...group,
        visible: this.stage.isGroupVisible(group.id),
      }));

      const exportStrokes: StrokeData[] = [];
      for (const stroke of this.strokes.values()) {
        const mesh = this.strokeMeshes.get(stroke.id);
        if (mesh && !mesh.visible) continue;
        if (stroke.canvasId) {
          const canvasGroup = this.canvases.getCanvasGroup(stroke.canvasId);
          if (canvasGroup) {
            canvasGroup.updateMatrixWorld(true);
            const tmp = new THREE.Vector3();
            exportStrokes.push({
              ...stroke,
              points: stroke.points.map((pt) => {
                tmp
                  .set(pt.position[0], pt.position[1], pt.position[2])
                  .applyMatrix4(canvasGroup.matrixWorld);
                return { ...pt, position: [tmp.x, tmp.y, tmp.z] as Vec3 };
              }),
            });
            continue;
          }
        }
        exportStrokes.push(stroke);
      }

      const exportFills: FillPolygonData[] = [];
      for (const fill of this.fills.values()) {
        const mesh = this.fillMeshes.get(fill.id);
        if (mesh && !mesh.visible) continue;
        if (fill.canvasId) {
          const canvasGroup = this.canvases.getCanvasGroup(fill.canvasId);
          if (canvasGroup) {
            canvasGroup.updateMatrixWorld(true);
            const origin = new THREE.Vector3(...fill.planeOrigin).applyMatrix4(
              canvasGroup.matrixWorld,
            );
            const normal = new THREE.Vector3(...fill.planeNormal)
              .transformDirection(canvasGroup.matrixWorld)
              .normalize();
            const tangent = new THREE.Vector3(...fill.planeTangent)
              .transformDirection(canvasGroup.matrixWorld)
              .normalize();
            exportFills.push({
              ...fill,
              planeOrigin: [origin.x, origin.y, origin.z],
              planeNormal: [normal.x, normal.y, normal.z],
              planeTangent: [tangent.x, tangent.y, tangent.z],
            });
            continue;
          }
        }
        exportFills.push(fill);
      }

      const isPerspective = camera instanceof THREE.PerspectiveCamera;
      const isOrtho = camera instanceof THREE.OrthographicCamera;
      const tanHalfFov = isPerspective ? Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5) : 0;
      const orthoSpan = isOrtho
        ? Math.abs((camera.top - camera.bottom) / Math.max(1e-4, camera.zoom))
        : 0;

      const worldPt = new THREE.Vector3();
      const projected = new THREE.Vector3();

      const svgText = exportSceneToSvg({
        width,
        height,
        backgroundColor: this.stage.getEnvironment().backgroundColor,
        transparentBackground,
        groups: groupsWithEffectiveVisibility,
        strokes: exportStrokes,
        fills: exportFills,
        projectPoint: (p: Vec3) => {
          worldPt.set(p[0], p[1], p[2]);
          projected.copy(worldPt).project(camera);
          const x = (projected.x * 0.5 + 0.5) * width;
          const y = (-projected.y * 0.5 + 0.5) * height;
          const visible = projected.z >= -1 && projected.z <= 1;

          let scale = 120;
          if (isPerspective && tanHalfFov > 1e-6) {
            const dist = Math.max(0.1, camera.position.distanceTo(worldPt));
            scale = height / (2 * dist * tanHalfFov);
          } else if (isOrtho && orthoSpan > 1e-6) {
            scale = height / orthoSpan;
          }

          return {
            x,
            y,
            visible,
            scale: clamp(scale, 1, 2000),
          };
        },
      });

      const slug = toArtworkFileSlug(this.projectName);
      return {
        fileName: `${slug}.svg`,
        svgText,
      };
    } finally {
      this.syncArtworkRenderStates(false);
    }
  }

  async exportProjectToOra(options?: {
    width?: number;
    height?: number;
  }): Promise<{ fileName: string; bytes: Uint8Array; layerCount: number }> {
    const requestedWidth =
      options?.width !== undefined && Number.isFinite(options.width) && options.width > 0
        ? Math.round(options.width)
        : undefined;
    const requestedHeight =
      options?.height !== undefined && Number.isFinite(options.height) && options.height > 0
        ? Math.round(options.height)
        : undefined;

    const rendererSize = new THREE.Vector2();
    this.renderer.getSize(rendererSize);
    const captureScale: 1 | 2 | 4 =
      requestedWidth !== undefined && rendererSize.x > 0 && requestedWidth > rendererSize.x
        ? 2
        : 1;

    const baseHideObjects: THREE.Object3D[] = [
      this.guides.root,
      this.gridHelper,
      this.mirrorGroup,
      this.overlaysRoot,
      ...this.studioRoot.children.filter((c) => Boolean(c.userData?.guratNonExportGuide)),
      ...this.canvases.getOverlayObjects(),
      ...this.lights.getOverlayObjects(),
    ];

    this.syncArtworkRenderStates(true);
    try {
      const mergedDataUrl = exportCanvasToImage(this.renderer, this.scene, this.cameraRig.camera, {
        format: 'png',
        scale: captureScale,
        transparentBackground: false,
        maxWidth: requestedWidth,
        postProcess: this.postProcessing,
        hideObjects: baseHideObjects,
      });

      const decodedMerged = decodePngDataUrlToBytes(mergedDataUrl);
      const mergedDims = decodedMerged ? readPngDimensions(decodedMerged) : null;
      const docWidth =
        mergedDims?.width ?? requestedWidth ?? Math.max(1, Math.round(rendererSize.x || 1920));
      const docHeight =
        mergedDims?.height ?? requestedHeight ?? Math.max(1, Math.round(rendererSize.y || 1080));
      const mergedPngBytes =
        decodedMerged ??
        encodeRgbaToPngBytes(docWidth, docHeight, new Uint8Array(docWidth * docHeight * 4));

      const visibleGroups = this.stage
        .getGroups()
        .filter((group) => this.stage.isGroupVisible(group.id));

      const savedVisibility = new Map<THREE.Object3D, boolean>();
      for (const mesh of this.strokeMeshes.values()) {
        savedVisibility.set(mesh, mesh.visible);
      }
      for (const outline of this.outlineMeshes.values()) {
        savedVisibility.set(outline, outline.visible);
      }
      for (const mesh of this.fillMeshes.values()) {
        savedVisibility.set(mesh, mesh.visible);
      }
      for (const child of this.studioRoot.children) {
        if (!child.userData?.guratNonExportGuide) {
          savedVisibility.set(child, child.visible);
        }
      }

      const oraLayers: OraExportLayer[] = [];
      const layerHideObjects = [...baseHideObjects, this.shadowPlane];

      try {
        for (const group of visibleGroups) {
          let groupHasArtwork = false;
          for (const [id, mesh] of this.strokeMeshes) {
            const stroke = this.strokes.get(id);
            const belongs = Boolean(stroke && stroke.groupId === group.id);
            const wasVisible = savedVisibility.get(mesh) ?? false;
            const nextVisible = belongs && wasVisible;
            mesh.visible = nextVisible;
            if (nextVisible) groupHasArtwork = true;
            const outline = this.outlineMeshes.get(id);
            if (outline) {
              const outlineWasVisible = savedVisibility.get(outline) ?? false;
              outline.visible = belongs && outlineWasVisible;
            }
          }
          for (const [id, mesh] of this.fillMeshes) {
            const fill = this.fills.get(id);
            const belongs = Boolean(fill && fill.groupId === group.id);
            const wasVisible = savedVisibility.get(mesh) ?? false;
            const nextVisible = belongs && wasVisible;
            mesh.visible = nextVisible;
            if (nextVisible) groupHasArtwork = true;
          }
          for (const child of this.studioRoot.children) {
            if (child.userData?.guratNonExportGuide) continue;
            child.visible = false;
          }

          if (!groupHasArtwork) continue;

          const layerDataUrl = exportCanvasToImage(
            this.renderer,
            this.scene,
            this.cameraRig.camera,
            {
              format: 'png',
              scale: captureScale,
              transparentBackground: true,
              maxWidth: requestedWidth,
              postProcess: this.postProcessing,
              hideObjects: layerHideObjects,
            },
          );
          const layerPngBytes = decodePngDataUrlToBytes(layerDataUrl);
          if (layerPngBytes) {
            oraLayers.push({
              name: group.name,
              pngBytes: layerPngBytes,
              opacity: group.opacity,
              visible: true,
              blendMode: 'normal',
            });
          }
        }
      } finally {
        for (const [obj, wasVisible] of savedVisibility) {
          obj.visible = wasVisible;
        }
      }

      if (oraLayers.length === 0) {
        oraLayers.push({
          name: 'Merged Sketch',
          pngBytes: mergedPngBytes,
          opacity: 1,
          visible: true,
          blendMode: 'normal',
        });
      }

      const bytes = exportOpenRasterOra({
        width: docWidth,
        height: docHeight,
        layers: oraLayers,
        mergedPngBytes,
      });
      const slug = toArtworkFileSlug(this.projectName);
      return {
        fileName: `${slug}.ora`,
        bytes,
        layerCount: oraLayers.length,
      };
    } finally {
      this.syncArtworkRenderStates(false);
    }
  }

  captureThumbnail(): string | null {
    return this.captureThumbnailWithWidth(THUMBNAIL_MAX_WIDTH);
  }

  setComicDocument(book: NonNullable<GuratProject['comic']>): void {
    if (this.guardViewerMode()) return;
    this.comic = book;
    this.events.emit('mutated', undefined);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabStudioOp', {
        kind: 'comic:page',
        targetId: 'comic:book',
        payload: book,
      });
    }
  }

  serializeProject(): GuratProject {
    return this.getExportableProject();
  }

  getExportableProject(opts?: { stripLockedBrushes?: boolean }): GuratProject {
    const stageData = this.stage.serialize();
    const guideData = this.guides.serialize();
    const canvasData = this.canvases.serialize();
    const stripLocked = opts?.stripLockedBrushes === true;

    const customBrushes: CustomBrushDefinition[] = [];
    const seenBrushIds = new Set<string>();
    for (const stroke of this.strokes.values()) {
      const id = stroke.brushId;
      if (seenBrushIds.has(id) || brushRegistry.hasBuiltIn(id)) continue;
      seenBrushIds.add(id);
      const resolved = brushRegistry.getBrush(id);
      if (resolved.id !== id || brushRegistry.hasBuiltIn(resolved.id)) continue;
      if (stripLocked && resolved.lockedSource === true) continue;
      customBrushes.push({ ...resolved, isBuiltIn: false });
    }
    for (const brush of brushRegistry.getProjectBrushes()) {
      if (!brush.id || seenBrushIds.has(brush.id) || brushRegistry.hasBuiltIn(brush.id)) continue;
      seenBrushIds.add(brush.id);
      if (stripLocked && brush.lockedSource === true) continue;
      customBrushes.push({ ...brush, isBuiltIn: false });
    }

    const project: GuratProject = {
      schemaVersion: this.comic ? 5 : 3,
      ...(this.comic && {comic:this.comic}),
      app: 'gurat',
      id: this.projectId,
      name: this.projectName,
      updatedAt: Date.now(),
      activeGroupId: stageData.activeGroupId,
      activeGuideId: guideData.activeGuideId,
      activeCanvasId: canvasData.activeCanvasId,
      defaultPlaneMode: guideData.defaultPlaneMode,
      guideLock: guideData.guideLock,
      isolateGuide: guideData.isolate,
      camera: this.cameraRig.getState(),
      environment: stageData.environment,
      mirror: this.tools.getMirror(),
      ...(typeof this.tools.getRadialSymmetry === 'function'
        ? { radialSymmetry: this.tools.getRadialSymmetry() }
        : {}),
      ...(this.timeline ? { animation: this.timeline.serialize() } : {}),
      groups: stageData.groups,
      guides: guideData.guides,
      canvases: canvasData.canvases,
      fills: Array.from(this.fills.values(), cloneFill),
      bookmarks: this.bookmarks.serialize(),
      lights: this.lights ? this.lights.serialize() : [],
      strokes: Array.from(this.strokes.values(), cloneStroke),
    };
    if (customBrushes.length > 0) {
      project.customBrushes = customBrushes;
    }
    if (Array.isArray(this.referenceSwatches) && this.referenceSwatches.length > 0) {
      project.referenceSwatches = this.referenceSwatches.map((s) => ({ ...s }));
    }
    if (this.measurementConfig?.calibrated) {
      project.measurement = {
        ...this.measurementConfig,
        referenceOrigin: cloneVec3(this.measurementConfig.referenceOrigin),
      };
    }
    if (Array.isArray(this.dimensionAnnotations) && this.dimensionAnnotations.length > 0) {
      project.annotations = this.dimensionAnnotations.map((a) => ({
        ...a,
        points: a.points.map(cloneVec3),
        labelOffset: cloneVec3(a.labelOffset),
      }));
    }
    if (
      this.drawingGuideConfig &&
      (this.drawingGuideConfig.gridVisible || this.drawingGuideConfig.assistedDrawing)
    ) {
      project.drawingGuides = {
        ...this.drawingGuideConfig,
        vanishingPoints: this.drawingGuideConfig.vanishingPoints.map(
          ([x, y]) => [x, y] as [number, number],
        ),
      };
    }
    if (Array.isArray(this.stencilInstances) && this.stencilInstances.length > 0) {
      project.stencils = this.stencilInstances.map((s) => ({ ...s, position: cloneVec3(s.position) }));
    }
    if (Array.isArray(this.extrudedVolumes) && this.extrudedVolumes.length > 0) {
      project.volumes = this.extrudedVolumes.map((v) => ({
        ...v,
        planeOrigin: cloneVec3(v.planeOrigin),
        planeNormal: cloneVec3(v.planeNormal),
        planeTangent: cloneVec3(v.planeTangent),
        contour: v.contour.map(([u, w]) => [u, w] as [number, number]),
        openings: v.openings.map((o) => ({ ...o })),
        material: { ...v.material },
      }));
    }
    if (Array.isArray(this.assetInstances) && this.assetInstances.length > 0) {
      project.assetDefinitions = (this.assetDefinitions ?? []).map((d) => ({ ...d }));
      project.assetInstances = this.assetInstances.map((i) => ({
        ...i,
        position: cloneVec3(i.position),
        rotation: cloneVec3(i.rotation),
        scale: cloneVec3(i.scale),
      }));
    }
    if (Array.isArray(this.storyboardShots) && this.storyboardShots.length > 0) {
      project.storyboardShots = this.storyboardShots.map((s) => ({ ...s }));
    }
    if (Array.isArray(this.audioMarkers) && this.audioMarkers.length > 0) {
      project.audioMarkers = this.audioMarkers.map((m) => ({ ...m }));
    }
    return project;
  }

  replaceProjectStatePreservingHistory(
    project: GuratProject,
    opts?: { silent?: boolean },
  ): void {
    if (this.disposed) return;
    const silent = opts?.silent === true;
    const preservedViewerMode = Boolean(this.readOnlyViewerMode);
    const shouldSyncCollab = !silent && !this.isApplyingRemoteOp && !this.isHydratingProject;
    const prevStrokes = shouldSyncCollab ? new Map(this.strokes) : null;
    const prevFills = shouldSyncCollab ? new Map(this.fills) : null;
    try {
      this.hydrateProjectInternal(project, true);
    } finally {
      this.readOnlyViewerMode = preservedViewerMode;
    }
    if (silent) return;
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    if (shouldSyncCollab && prevStrokes && prevFills) {
      this.emitCollabScenePatch();
      for (const id of prevStrokes.keys()) {
        if (!this.strokes.has(id)) {
          this.events.emit('collabStrokeDelete', id);
        }
      }
      for (const [id, stroke] of this.strokes) {
        const prev = prevStrokes.get(id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(stroke)) {
          this.events.emit('collabStrokeUpsert', cloneStroke(stroke));
        }
      }
      for (const id of prevFills.keys()) {
        if (!this.fills.has(id)) {
          this.events.emit('collabFillDelete', id);
        }
      }
      for (const [id, fill] of this.fills) {
        const prev = prevFills.get(id);
        if (!prev || JSON.stringify(prev) !== JSON.stringify(fill)) {
          this.events.emit('collabFillUpsert', cloneFill(fill));
        }
      }
    }
  }

  commitCompositeSnapshot(
    label: string,
    before: GuratProject,
    after: GuratProject,
  ): boolean {
    if (this.disposed || this.readOnlyViewerMode) return false;
    const cloneSnap = (proj: GuratProject): GuratProject =>
      typeof structuredClone === 'function'
        ? structuredClone(proj)
        : (JSON.parse(JSON.stringify(proj)) as GuratProject);
    const beforeSnapshot = cloneSnap(before);
    const afterSnapshot = cloneSnap(after);
    try {
      this.replaceProjectStatePreservingHistory(afterSnapshot);
    } catch {
      try {
        this.replaceProjectStatePreservingHistory(beforeSnapshot);
      } catch {
        // Leave history untouched if rollback also fails.
      }
      return false;
    }
    this.history.pushExecuted({
      label,
      execute: () => {
        this.replaceProjectStatePreservingHistory(cloneSnap(afterSnapshot));
      },
      undo: () => {
        this.replaceProjectStatePreservingHistory(cloneSnap(beforeSnapshot));
      },
    });
    this.emitSnapshot();
    return true;
  }

  hydrateProject(project: GuratProject): void {
    this.hydrateProjectInternal(project, false);
  }

  private hydrateProjectInternal(project: GuratProject, preserveHistory: boolean): void {
    this.isHydratingProject = true;
    try {
      this.audio?.stopPlayback();
      this.performRecordingGroupId = null;
      this.performBeforeAnim = null;
      this.performLivePose = null;
      this.performRecordedFrames = 0;
      this.cancelActiveJoystickTransform();
      this.cancelTransientDrawings();
      this.suppressActiveDrawUntilEnd = false;
      this.finalizeLiquifySession(false);
      if (this.liquifyCursorMesh) {
        this.liquifyCursorMesh.visible = false;
      }
      this.tools.commitEraseSession();
      this.isDrawingGuide = false;
      this.editingCurveStrokeId = null;
      this.clearCurveHandlesOverlay();
      this.curveDragState = null;
      this.pendingModifierSnapshots?.clear();
      this.selectedGuideId = null;
      this.selectedCanvasId = null;
      this.activeFillTexture = null;
      this.activeEditFillId = null;
      this.referenceSwatches = (project.referenceSwatches ?? []).map((s) => ({ ...s }));
      this.swatchIdSeq = this.referenceSwatches.length + 1;
      this.traceModeState = null;
      this.maskPaintLayerKey = null;
      this.lastTransformRecord = null;
      this.lastCommittedStrokeId = null;
      this.depthAnchor = createDefaultDepthAnchorState();
      this.updateDepthAnchorRingOverlay();
      this.clearHoverSnap();
      this.input?.setTraceViewLock?.(false);
      this.measurementConfig = project.measurement
        ? { ...project.measurement, referenceOrigin: cloneVec3(project.measurement.referenceOrigin) }
        : createDefaultMeasurementConfig();
      this.canvasMeasure?.reset();
      this.canvasMeasure?.setMeasurement(this.measurementConfig);
      this.volumePushPull?.cancel();
      this.assetPlacement?.cancel();
      this.dimensionAnnotations = (project.annotations ?? []).map((a) => ({
        ...a,
        points: a.points.map(cloneVec3),
        labelOffset: cloneVec3(a.labelOffset),
      }));
      this.drawingGuideConfig = project.drawingGuides
        ? {
            ...project.drawingGuides,
            vanishingPoints: project.drawingGuides.vanishingPoints.map(
              ([x, y]) => [x, y] as [number, number],
            ),
          }
        : createDefaultDrawingGuideConfig();
      this.stencilInstances = (project.stencils ?? []).map((s) => ({
        ...s,
        position: cloneVec3(s.position),
      }));
      this.extrudedVolumes = (project.volumes ?? []).map((v) => ({
        ...v,
        planeOrigin: cloneVec3(v.planeOrigin),
        planeNormal: cloneVec3(v.planeNormal),
        planeTangent: cloneVec3(v.planeTangent),
        contour: v.contour.map(([u, w]) => [u, w] as [number, number]),
        openings: v.openings.map((o) => ({ ...o })),
        material: { ...v.material },
      }));
      this.assetDefinitions =
        project.assetDefinitions && project.assetDefinitions.length > 0
          ? project.assetDefinitions.map((d) => ({ ...d }))
          : [...STARTER_ASSET_DEFINITIONS];
      this.assetInstances = (project.assetInstances ?? []).map((i) => ({
        ...i,
        position: cloneVec3(i.position),
        rotation: cloneVec3(i.rotation),
        scale: cloneVec3(i.scale),
      }));
      this.storyboardShots = (project.storyboardShots ?? []).map((s) => ({ ...s }));
      this.audioMarkers = (project.audioMarkers ?? []).map((m) => ({ ...m }));
      this.rebuildStudioMeshes();
      this.clearSelectedLight();
      if (!preserveHistory) {
        this.tools.clearClipboard();
      }
      this.tools.clearSelection();
      if (!preserveHistory) {
        this.history.clear();
      }

      for (const id of Array.from(this.strokeMeshes.keys())) {
        this.removeStrokeInternal(id);
      }
      this.strokes.clear();
      if (this.outlineMeshes) {
        for (const id of Array.from(this.outlineMeshes.keys())) {
          this.removeOutlineMesh(id);
        }
      }
      this.boiledStrokeTicks?.clear();
      this.boilClockSec = 0;
      for (const id of Array.from(this.fillMeshes.keys())) {
        this.removeFillInternal(id);
      }
      this.fills.clear();

      brushRegistry.setProjectBrushes(project.customBrushes ?? []);

      this.projectId = project.id;
      this.planeLayers?.clearSource();
      this.pixelBrush?.clearSource();
      this.comic = project.comic;
      this.projectName = project.name;
      this.timeline?.hydrate(project.animation);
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
      this.canvases.hydrate({
        canvases: project.canvases ?? [],
        activeCanvasId: project.activeCanvasId ?? null,
      });
      if (this.canvases.getActiveCanvasId() !== null) {
        this.guides.setActiveGuide(null);
      }
      this.lights?.hydrate(project.lights ?? []);
      this.lights?.setSelectedLightId(null);
      this.bookmarks.hydrate(project.bookmarks ?? []);
      this.hadTransientBookmarkEnv = false;
      this.hadTransientBookmarkHinges = false;
      this.canvases.applyTransientHingeAngles(null);
      if (this.cameraRig.hasPlaneFocus) {
        this.cameraRig.exitPlaneFocus();
        this.transformControls.camera = this.cameraRig.camera;
      }
      this.cameraRig.setState(project.camera);
      this.emitCameraChangeIfNeeded();
      this.tools.setMirror(project.mirror);
      this.tools.setRadialSymmetry(project.radialSymmetry ?? createDefaultRadialSymmetry());

      for (const stroke of project.strokes) {
        this.addStrokeInternal(cloneStroke(stroke));
      }
      for (const fill of project.fills ?? []) {
        this.addFillInternal(cloneFill(fill));
      }

      this.syncStrokeVisibility();
      this.syncGroupModifiers(true);
      this.applyEnvironmentToScene();
      this.applyMirrorVisual();
      this.applyRadialSymmetryVisual();
      this.updateAxisPlaneOverlay();
      this.updateSelectionOverlay();
      if (!preserveHistory) {
        this.emitSnapshot();
      }
    } finally {
      this.isHydratingProject = false;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audio?.dispose();

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', this.onWindowBlur);
    }
    this.renderer.domElement.removeEventListener('pointercancel', this.onCanvasPointerCancel);
    if (this.onLiquifyPointerMove) {
      this.renderer.domElement.removeEventListener('pointermove', this.onLiquifyPointerMove);
    }
    if (this.onLiquifyPointerLeave) {
      this.renderer.domElement.removeEventListener('pointerleave', this.onLiquifyPointerLeave);
    }
    if (this.onOverlayPointerMove) {
      this.renderer.domElement.removeEventListener('pointermove', this.onOverlayPointerMove);
    }
    this.canvasMeasure?.dispose();
    this.volumePushPull?.dispose();
    this.assetPlacement?.dispose();
    if (this.remoteLiveStrokeMeshes) {
      for (const peerId of Array.from(this.remoteLiveStrokeMeshes.keys())) {
        this.removeRemoteLiveStrokeMesh(peerId);
      }
      this.remoteLiveStrokeMeshes.clear();
    }
    this.collabPresence?.dispose();
    if (this.overlaysRoot) {
      if (this.canvasMeasure?.root) this.overlaysRoot.remove(this.canvasMeasure.root);
      if (this.volumePushPull?.root) this.overlaysRoot.remove(this.volumePushPull.root);
      if (this.assetPlacement?.root) this.overlaysRoot.remove(this.assetPlacement.root);
      if (this.collabPresence?.root) this.overlaysRoot.remove(this.collabPresence.root);
    }
    this.finalizeLiquifySession(false);
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.visible = false;
    }
    this.cancelActiveGizmoDrag();
    this.transformControls.removeEventListener('dragging-changed', this.onGizmoDraggingChanged);
    this.transformControls.removeEventListener('objectChange', this.onGizmoObjectChange);
    this.transformControls.detach();
    this.transformControls.dispose();
    this.overlaysRoot.remove(this.transformControlsHelper, this.gizmoProxy);

    this.input.detach();

    for (const mesh of this.strokeMeshes.values()) {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
    }
    this.strokeMeshes.clear();
    this.strokes.clear();

    if (this.outlineMeshes) {
      for (const id of Array.from(this.outlineMeshes.keys())) {
        this.removeOutlineMesh(id);
      }
      this.outlineMeshes.clear();
    }
    this.boiledStrokeTicks?.clear();

    if (this.fillMeshes) {
      for (const mesh of this.fillMeshes.values()) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
      }
      this.fillMeshes.clear();
    }
    this.fills?.clear();

    this.primaryPreviewBuffer.dispose();
    this.mirrorPreviewBuffer.dispose();
    if (this.radialPreviewBuffers) {
      for (const buf of this.radialPreviewBuffers) {
        buf.dispose();
      }
      this.radialPreviewBuffers.length = 0;
    }
    if (this.radialPreviewMeshes) {
      for (const mesh of this.radialPreviewMeshes) {
        this.overlaysRoot?.remove(mesh);
      }
      this.radialPreviewMeshes.length = 0;
    }
    if (this.radialPreviewMat) {
      this.materialFactory.releaseMaterial(this.radialPreviewMat);
    }
    this.clearRadialOverlayGeometry();
    this.snapIndicatorGeo?.dispose();
    this.snapIndicatorMat?.dispose();
    this.depthAnchorRingGeo?.dispose();
    this.depthAnchorRingMat?.dispose();
    this.clearCurveHandlesOverlay();
    this.curveHandleGeo?.dispose();
    this.tangentLines?.geometry.dispose();
    this.tangentLines?.material.dispose();
    this.curveHandleMat?.dispose();
    this.curveHandleActiveMat?.dispose();
    this.curveDragState = null;
    this.pendingModifierSnapshots?.clear();
    this.fillPreviewGeo?.dispose();
    this.fillPreviewGeo = null;
    if (this.fillPreviewMat) {
      this.materialFactory.releaseMaterial(this.fillPreviewMat);
      this.fillPreviewMat = null;
    }
    this.fillCloseLineGeo?.dispose();
    this.fillCloseLineMat?.dispose();
    this.guidePreviewGeo.dispose();
    this.guidePreviewMat.dispose();

    this.selectionBoxGeo.dispose();
    this.selectionEdgesGeo.dispose();
    this.selectionEdgesMat.dispose();
    this.selectionTintMat.dispose();
    this.liquifyCursorGeo?.dispose();
    this.liquifyCursorMat?.dispose();
    if (this.activeAxisPlaneGrid) {
      this.activeAxisPlaneGrid.geometry.dispose();
      const axisMats = Array.isArray(this.activeAxisPlaneGrid.material)
        ? this.activeAxisPlaneGrid.material
        : [this.activeAxisPlaneGrid.material];
      for (const mat of axisMats) {
        mat.dispose();
      }
    }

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

    this.planeLayers?.dispose();
    this.canvases?.dispose();
    this.guides.dispose();
    this.lights?.dispose();
    this.postProcessing?.dispose();
    this.materialFactory.dispose();
    this.textureFactory.dispose();
    this.events.clear();

    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }

  configurePixels(tool: PixelTool, options: { source?: boolean; selected?: boolean; volume?: boolean; plane?: boolean } = {}): void {
    if (this.studio.active !== 'pixel' || this.guardViewerMode()) return;
    this.pixelTool = tool;
    this.pickingPixelSource = options.source ?? false;
    this.pixelSelectedOnly = options.selected ?? this.pixelSelectedOnly;
    this.pixelVolume = options.volume ?? this.pixelVolume;
    this.pixelPlane = options.plane ?? this.pixelPlane;
    this.setTool('retouch');
  }

  private paintPixels(sample: DrawPointerSample): void {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const pressure = sample.pointerType === 'pen' ? sample.pressure : 1;
    if (this.pixelPlane) {
      const hit = this.canvases.raycastActiveCanvas(ray);
      if (!hit || hit.clamped) return this.planeLayers.breakLine();
      const canvas = this.canvases.getCanvas(hit.canvasId);
      const layer = canvas?.layers.find(l => l.id === hit.layerId);
      if (!canvas || !layer) return;
      const u = .5 + hit.localPos[0] / canvas.width;
      const v = .5 + hit.localPos[1] / canvas.height;
      if (u < 0 || v < 0 || u > 1 || v > 1) return this.planeLayers.breakLine();
      if (this.pickingPixelSource) {
        const source = this.planeLayers.sample(this.canvases, canvas, layer, u, v);
        if (!source?.alpha) return;
        this.pixelBrush.pickPlane(source);
        this.pickingPixelSource = false;
        this.emitSnapshot();
        return;
      }
      this.planeLayers.dab(this.canvases, canvas, layer, u, v, Math.max(.025, this.brushSize * 2),
        this.pixelTool, this.brushOpacity * pressure, this.pixelBrush.planeSource(), this.pixelBrush.sourceMean());
      return;
    }
    const visible = [...this.strokeMeshes.values()].filter(mesh =>
      mesh.visible && !this.strokes.get(mesh.userData.strokeId)?.isMaskStroke);
    _raycaster.ray.copy(ray);
    const hit = _raycaster.intersectObjects(visible, false)[0];
    if (!hit || !(hit.object instanceof THREE.Mesh)) return;
    const mesh = hit.object;
    const stroke = this.strokes.get(mesh.userData.strokeId);
    if (!stroke || stroke.isMaskStroke) return;
    if (this.pickingPixelSource) {
      this.planeLayers.clearSource();
      this.pixelBrush.source(mesh, hit);
      this.pickingPixelSource = false;
      this.emitSnapshot();
      return;
    }
    const selected = this.pixelSelectedOnly ? new Set(this.tools.getSelection()) : null;
    const targets = this.accessibleStrokeMeshes().filter(target => {
      const id = target.userData.strokeId;
      return (!selected || selected.has(id)) && !this.strokes.get(id)?.isMaskStroke;
    });
    const radius = Math.max(.025, this.brushSize * (this.pixelVolume ? 4 : 2));
    this.pixelBrush.dabScene(hit, this.cameraRig.camera, visible, targets, radius,
      this.brushOpacity * pressure, this.pixelVolume, target => !!this.strokes.get(target.userData.strokeId)?.alphaLocked);
  }

  private finishPixels(): void {
    if (!this.paintingPixels) return;
    this.paintingPixels = false;
    if (this.pixelPlane) {
      const command = this.planeLayers.finish(this.canvases, !this.guardViewerMode());
      if (command) {
        this.history.pushExecuted(command);
        this.emitSnapshot();
        this.events.emit('mutated', undefined);
      }
      return;
    }
    const command = this.pixelBrush.end();
    if (!command) return;
    const edits = command.meshes.flatMap(mesh => {
      const id = mesh.userData.strokeId as string;
      const stroke = this.strokes.get(id);
      if (!stroke || this.strokeMeshes.get(id) !== mesh) return [];
      const before = stroke.pixelPaint;
      const after = this.pixelBrush.record(mesh);
      stroke.pixelPaint = after;
      if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
        this.events.emit('collabStrokeUpsert', cloneStroke(stroke));
      }
      return [{ id, before, after }];
    });
    if (!edits.length) return;
    const apply = (side: 'before' | 'after') => {
      for (const edit of edits) {
        const stroke = this.strokes.get(edit.id);
        if (stroke) this.replaceStrokeInternal({...stroke, pixelPaint: edit[side]});
      }
    };
    this.history.pushExecuted({ label: command.label, execute: () => apply('after'), undo: () => apply('before') });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private handleDrawStart(sample: DrawPointerSample): void {
    if (this.disposed) return;
    this.suppressActiveDrawUntilEnd = false;
    if (this.guardViewerMode()) {
      this.suppressActiveDrawUntilEnd = true;
      return;
    }
    this.interruptBookmarksPlayback();

    if (this.assetPlacement?.getState().active) {
      const pt = this.projectScreenToPlacementPoint(sample.clientX, sample.clientY);
      if (pt) {
        this.assetPlacement.updatePosition(pt);
      }
      this.confirmAssetPlacement();
      this.suppressActiveDrawUntilEnd = true;
      return;
    }

    if (this.canvasMeasure && this.canvasMeasure.getState().mode !== 'none') {
      const pt = this.projectScreenToPlacementPoint(sample.clientX, sample.clientY);
      if (pt) {
        this.canvasMeasure.pickPoint(pt);
        this.emitSnapshot();
      }
      this.suppressActiveDrawUntilEnd = true;
      return;
    }

    if (this.volumePushPull?.getState().active) {
      this.volumePushPull.beginDrag(sample.clientY);
      return;
    }

    if (this.depthAnchor?.pickingDepth) {
      const snapCfg = this.smartSnap ?? createDefaultSmartSnapConfig();
      const activeCanvasId = this.canvases.getActiveCanvasId();
      const pickRadius = Math.max(
        getSnapRadiusPxForPointer(snapCfg, sample.pointerType),
        sample.pointerType === 'touch' ? 36 : 26,
      );
      const snapMatch = this.resolveScreenSpaceSnap(
        sample.clientX,
        sample.clientY,
        sample.pointerType,
        activeCanvasId,
        null,
        { forceSearchAll: true, radiusOverridePx: pickRadius, isDrawing: false },
      );
      let pickedPoint: Vec3 | null = snapMatch ? snapMatch.worldPos : null;
      let pickedLabel = snapMatch
        ? snapMatch.kind === 'endpoint'
          ? 'Endpoint Depth'
          : 'Stroke Depth'
        : 'Surface Depth';

      if (!pickedPoint) {
        const ray = this.sampleToRay(sample.clientX, sample.clientY);
        const strokeHit = this.pickAccessibleStrokeMesh(ray);
        const fillHit = this.pickAccessibleFillMesh(ray);
        if (strokeHit && (!fillHit || strokeHit.distance <= fillHit.distance)) {
          pickedPoint = [strokeHit.point.x, strokeHit.point.y, strokeHit.point.z];
          pickedLabel = 'Stroke Depth';
        } else if (fillHit) {
          pickedPoint = [fillHit.point.x, fillHit.point.y, fillHit.point.z];
          pickedLabel = 'Surface Depth';
        }
      }

      if (pickedPoint) {
        this.lockDepthToPoint(pickedPoint, pickedLabel);
        this.emitToast(`Depth locked (${pickedLabel})`);
      } else {
        this.emitToast('No stroke found here. Tap closer to a line or press Esc.');
      }
      this.clearHoverSnap();
      this.suppressActiveDrawUntilEnd = true;
      return;
    }

    this.studioSample = sample;
    this.events.emit('strokeStart', undefined);

    if (this.isDrawingGuide) {
      this.beginGuideDraw(sample);
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.beginStrokeDraw(sample);
    } else if (tool === 'retouch') {
      if (!this.pickingPixelSource) {
        this.pixelBrush.begin(this.pixelTool, this.material.color);
        this.paintingPixels = true;
      }
      this.paintPixels(sample);
    } else if (tool === 'pen') {
      this.beginPenNode(sample);
    } else if (tool === 'shape') {
      this.beginShapeDraw(sample);
    } else if (tool === 'fill') {
      this.beginFillDraw(sample);
    } else if (tool === 'erase' || tool === 'vacuum') {
      this.tools.beginEraseSession();
      this.applyEraseOrVacuum(sample, tool);
    } else if (tool === 'liquify') {
      this.beginLiquifyDraw(sample);
    } else if (tool === 'eyedropper') {
      this.pickColorAt(sample.clientX, sample.clientY);
    } else if (tool === 'select') {
      this.beginSelectDrag(sample);
    }
  }

  private handleDrawMove(sample: DrawPointerSample): void {
    if (this.disposed) return;
    if (this.suppressActiveDrawUntilEnd) return;
    if (this.studioSample) this.studioSample = sample;

    if (this.assetPlacement?.getState().active) {
      const pt = this.projectScreenToPlacementPoint(sample.clientX, sample.clientY);
      if (pt) {
        this.assetPlacement.updatePosition(pt);
      }
      return;
    }

    if (this.canvasMeasure && this.canvasMeasure.getState().mode !== 'none') {
      const pt = this.projectScreenToPlacementPoint(sample.clientX, sample.clientY);
      this.canvasMeasure.setHoverPoint(pt);
      this.emitSnapshot();
      return;
    }

    if (this.volumePushPull?.getState().active) {
      const camDist = this.cameraRig.getState().distance;
      this.volumePushPull.updateDrag(sample.clientY, camDist);
      this.emitSnapshot();
      return;
    }

    if (this.isDrawingGuide) {
      this.moveGuideDraw(sample);
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.moveStrokeDraw(sample);
    } else if (tool === 'retouch' && this.paintingPixels) {
      this.paintPixels(sample);
    } else if (tool === 'pen') {
      this.dragPenNode(sample);
    } else if (tool === 'shape') {
      this.moveShapeDraw(sample);
    } else if (tool === 'fill') {
      this.moveFillDraw(sample);
    } else if (tool === 'erase' || tool === 'vacuum') {
      this.applyEraseOrVacuum(sample, tool);
    } else if (tool === 'liquify') {
      this.moveLiquifyDraw(sample);
    } else if (tool === 'select') {
      this.moveSelectDrag(sample);
    }
  }

  private handleDrawEnd(sample: DrawPointerSample): void {
    this.studioSample = null;
    if (this.disposed) return;
    if (this.suppressActiveDrawUntilEnd) {
      this.suppressActiveDrawUntilEnd = false;
      return;
    }

    if (this.assetPlacement?.getState().active) {
      return;
    }

    if (this.canvasMeasure && this.canvasMeasure.getState().mode !== 'none') {
      return;
    }

    if (this.volumePushPull?.getState().active) {
      this.volumePushPull.endDrag();
      this.emitSnapshot();
      return;
    }

    if (this.isDrawingGuide) {
      this.endGuideDraw();
      return;
    }

    const tool = this.tools.getTool();
    if (tool === 'draw') {
      this.endStrokeDraw(sample);
    } else if (tool === 'retouch') {
      this.finishPixels();
    } else if (tool === 'pen') {
      this.penDragStart = null;
    } else if (tool === 'shape') {
      this.endShapeDraw(sample);
    } else if (tool === 'fill') {
      this.endFillDraw();
    } else if (tool === 'erase' || tool === 'vacuum') {
      if (this.tools.commitEraseSession()) {
        this.emitSnapshot();
      }
    } else if (tool === 'liquify') {
      const committed = this.finalizeLiquifySession(true);
      if (committed) {
        this.updateSelectionOverlay();
        this.emitSnapshot();
        this.events.emit('mutated', undefined);
      }
    } else if (tool === 'select') {
      this.endSelectDrag(sample);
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
      const prevCanvasId = this.canvases.getActiveCanvasId();
      const created = this.guides.createExtrudedGuide(curve, viewDir);
      const after = this.guides.serialize();
      this.canvases.setActiveCanvas(null);
      this.selectedCanvasId = null;
      this.clearSelectedLight();
      this.selectedGuideId = created.id;
      this.tools.clearSelection();

      this.history.pushExecuted({
        label: 'Draw 3D Guide',
        execute: () => {
          this.canvases.setActiveCanvas(null);
          this.selectedCanvasId = null;
          this.clearSelectedLight();
          this.restoreGuideSnapshot(after);
          this.selectedGuideId = created.id;
          this.syncArtworkRenderStates(false);
          this.updateSelectionOverlay();
        },
        undo: () => {
          this.restoreGuideSnapshot(before);
          if (this.selectedGuideId === created.id) {
            this.selectedGuideId = null;
          }
          this.canvases.setActiveCanvas(prevCanvasId);
          this.syncArtworkRenderStates(false);
          this.updateSelectionOverlay();
        },
      });
      this.isDrawingGuide = false;
      this.syncArtworkRenderStates(false);
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.emitCollabScenePatch();
      this.events.emit('mutated', undefined);
    }
  }

  private beginPenNode(sample: DrawPointerSample): void {
    this.penDragStart = null;
    if (!this.penDraft) {
      this.beginStrokeDraw(sample);
      if (!this.activeStroke) return;
      this.penDraft = new PenDraft();
      this.penDraft.append(this.activeStroke.points[0]);
    } else {
      if (!this.penTargetEditable()) return;
      const hit = this.projectActiveStrokeScreenPoint(sample.clientX, sample.clientY);
      if (!hit) return;
      const adaptive = this.computeAdaptiveSample(sample, null);
      this.penDraft.append({ ...hit, pressure: adaptive.pressure, tilt: adaptive.tilt, t: 0 });
    }
    this.penDragStart = sample;
    this.previewPenPath();
  }

  private penTargetEditable(): boolean {
    const stroke = this.activeStroke;
    if (!stroke) return false;
    const editable = this.canvases.evaluateEffectiveRenderState({
      groupId: stroke.groupId,
      canvasId: stroke.canvasId ?? null,
      canvasLayerId: stroke.canvasLayerId ?? null,
      stage: this.stage,
      contextFadeEnabled: false,
    }).editable;
    if (!editable || !this.stage.isGroupEditable(stroke.groupId) ||
        (stroke.canvasId ?? null) !== this.canvases.getActiveCanvasId()) {
      this.emitToast('Return to the original unlocked drawing surface to continue.');
      return false;
    }
    return true;
  }

  private dragPenNode(sample: DrawPointerSample): void {
    const start = this.penDragStart;
    if (!this.penDraft || !start || Math.hypot(sample.clientX - start.clientX, sample.clientY - start.clientY) < 3) return;
    const hit = this.projectActiveStrokeScreenPoint(sample.clientX, sample.clientY);
    if (!hit) return;
    this.penDraft.drag(hit.position);
    this.previewPenPath(false);
  }

  private previewPenPath(notify = true): void {
    const draft = this.penDraft;
    const stroke = this.activeStroke;
    if (!draft || !stroke || !draft.lastPosition) return;
    if (!stroke.canvasId) this.activeStrokePlaneAnchor = new THREE.Vector3(...draft.lastPosition);
    try {
      stroke.points = draft.finish(false) ?? [stroke.points[0]];
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this.emitToast('Path too detailed. Undo the last node.');
      return;
    }
    this.updatePreviewStroke(stroke);
    const group = stroke.canvasId ? this.canvases.getCanvasGroup(stroke.canvasId) : null;
    group?.updateWorldMatrix(true, false);
    this.showVectorControls(draft.anchors, group?.matrixWorld ?? null);
    if (notify) this.emitSnapshot();
  }

  finishPenPath(closed = false): void {
    if (!this.penDraft || !this.activeStroke || this.guardViewerMode() || !this.penTargetEditable()) return;
    try {
      const points = this.penDraft.finish(closed);
      if (!points) return;
      this.activeStroke.points = points;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      this.emitToast('Path too detailed. Undo the last node.');
      return;
    }
    this.penDraft = null;
    this.penDragStart = null;
    this.clearCurveHandlesOverlay();
    this.endStrokeDraw();
  }

  cancelPenPath(): void {
    if (!this.penDraft) return;
    this.cancelTransientDrawings();
    this.emitSnapshot();
  }

  private beginStrokeDraw(sample: DrawPointerSample): void {
    const activeGroupId = this.stage.getActiveGroupId();
    const activeCanvasId = this.canvases.getActiveCanvasId();
    this.stabilizer.reset();
    this.lastSmoothedPressure = 0.75;
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const ray = this.sampleToRay(filtered.x, filtered.y);
    const rect = this.renderer?.domElement?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    this.activeStrokeStartScreen = {
      x: filtered.x - rect.left,
      y: filtered.y - rect.top,
    };
    this.activeStrokePointerType = sample.pointerType;
    this.pendingEndSnap = null;

    if (activeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit) return;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: activeGroupId,
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) return;

      this.prevDrawSample = sample;
      this.activeStrokeStartedOnGuideId = null;
      this.activeStrokeCanvasId = canvasHit.canvasId;

      const strokeId = this.allocateStrokeId('stroke');
      const adaptive = this.computeAdaptiveSample(sample, null);
      const screenSnap = this.resolveScreenSpaceSnap(
        filtered.x,
        filtered.y,
        sample.pointerType,
        canvasHit.canvasId,
        null,
        { isDrawing: true },
      );
      const startPos =
        screenSnap?.localPos ??
        this.resolveEndpointSnap(canvasHit.localPos, canvasHit.canvasId, null) ??
        canvasHit.localPos;
      const canvasAnim = this.timeline.getConfig();
      const targetCanvas = this.canvases.getCanvas(canvasHit.canvasId);
      const targetLayer = targetCanvas?.layers.find((l) => l.id === canvasHit.layerId);
      const paintingMask =
        this.maskPaintLayerKey === `${canvasHit.canvasId}:${canvasHit.layerId}`;
      const isAlphaLockedStroke = !paintingMask && Boolean(targetLayer?.alphaLock);
      this.activeStroke = {
        id: strokeId,
        groupId: activeGroupId,
        guideId: null,
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        ...(canvasAnim.enabled ? { frameIndex: canvasAnim.currentFrame } : {}),
        ...(paintingMask ? { isMaskStroke: true } : {}),
        ...(isAlphaLockedStroke ? { alphaLocked: true } : {}),
        brushId: this.brushId,
        dimensionMode: this.brushDimensionMode,
        size: this.brushSize,
        material: { ...this.material, opacity: this.brushOpacity },
        points: [
          {
            position: cloneVec3(startPos),
            normal: [0, 0, 1],
            pressure: adaptive.pressure,
            tilt: adaptive.tilt,
            t: 0,
          },
        ],
      };
      this.updatePreviewStroke(this.activeStroke);
      if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
        this.events.emit('collabLiveStroke', cloneStroke(this.activeStroke));
        this.emitCollabCursorMove(canvasHit.worldPos);
      }
      return;
    }

    if (!this.stage.isGroupEditable(activeGroupId)) return;

    // Evaluate screen-space 3D magnet snap BEFORE projecting onto the drawing plane,
    // so snapping works reliably from any camera angle or zoom level and anchors stroke depth.
    const guideLockActive =
      this.guides.isGuideLockEnabled() && this.guides.getActiveGuideId() !== null;
    const screenSnap = guideLockActive
      ? null
      : this.resolveScreenSpaceSnap(
          filtered.x,
          filtered.y,
          sample.pointerType,
          null,
          null,
          { isDrawing: true },
        );

    const planeAnchor = this.resolveDrawingAnchor(
      ray,
      screenSnap && this.smartSnap?.autoAnchorDepth ? screenSnap.worldPos : null,
    );
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      planeAnchor,
      false,
      null,
    );
    if (!hit) return;

    this.prevDrawSample = sample;
    this.activeStrokeStartedOnGuideId = hit.guideId;
    this.activeStrokeCanvasId = null;
    this.activeStrokePlaneAnchor = planeAnchor;

    const strokeId = this.allocateStrokeId('stroke');
    const adaptive = this.computeAdaptiveSample(sample, null);
    const startPos =
      (screenSnap && hit.guideId === null ? screenSnap.worldPos : null) ??
      this.resolveEndpointSnap(hit.position, null, null) ??
      hit.position;

    // Ensure the active stroke plane stays strictly anchored at the snapped 3D start depth.
    if (screenSnap && hit.guideId === null && this.smartSnap?.autoAnchorDepth) {
      this.activeStrokePlaneAnchor = new THREE.Vector3(
        startPos[0],
        startPos[1],
        startPos[2],
      );
    }

    const worldAnim = this.timeline.getConfig();
    this.activeStroke = {
      id: strokeId,
      groupId: activeGroupId,
      guideId: hit.guideId,
      ...(worldAnim.enabled ? { frameIndex: worldAnim.currentFrame } : {}),
      brushId: this.brushId,
      dimensionMode: this.brushDimensionMode,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points: [
        {
          position: cloneVec3(startPos),
          normal: cloneVec3(hit.normal),
          pressure: adaptive.pressure,
          tilt: adaptive.tilt,
          t: 0,
        },
      ],
    };

    this.updatePreviewStroke(this.activeStroke);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', cloneStroke(this.activeStroke));
      this.emitCollabCursorMove(startPos);
    }
  }

  private projectActiveStrokeScreenPoint(
    clientX: number,
    clientY: number,
    options?: { allowEndpointSnap?: boolean; pointerType?: SnapPointerKind },
  ): { position: Vec3; normal: Vec3 } | null {
    if (!this.activeStroke) return null;
    const allowSnap = options?.allowEndpointSnap ?? true;
    const pointerType = options?.pointerType ?? this.activeStrokePointerType ?? 'mouse';
    const ray = this.sampleToRay(clientX, clientY);
    if (this.activeStrokeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit || canvasHit.canvasId !== this.activeStrokeCanvasId) return null;
      let nextPos = canvasHit.localPos;
      if (allowSnap) {
        const snap = this.resolveScreenSpaceSnap(
          clientX,
          clientY,
          pointerType,
          this.activeStrokeCanvasId,
          this.activeStroke.id,
          { isDrawing: true },
        );
        nextPos =
          snap?.localPos ??
          this.resolveEndpointSnap(
            canvasHit.localPos,
            this.activeStrokeCanvasId,
            this.activeStroke.id,
          ) ??
          canvasHit.localPos;
      }
      if (this.drawingGuideConfig?.assistedDrawing && this.activeStroke.points.length > 0) {
        const startPt = this.activeStroke.points[0].position;
        const [ax, ay] = applyDrawingAssist2D(
          [startPt[0], startPt[1]],
          [nextPos[0], nextPos[1]],
          this.drawingGuideConfig,
        );
        nextPos = [ax, ay, nextPos[2]];
      }
      return { position: nextPos, normal: [0, 0, 1] };
    }
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.activeStrokePlaneAnchor ?? this.cameraRig.getTarget(),
      true,
      this.activeStrokeStartedOnGuideId,
    );
    if (!hit) return null;
    let nextPos = hit.position;
    if (allowSnap) {
      const snap =
        this.activeStrokeStartedOnGuideId !== null
          ? null
          : this.resolveScreenSpaceSnap(
              clientX,
              clientY,
              pointerType,
              null,
              this.activeStroke.id,
              { isDrawing: true },
            );
      nextPos =
        snap?.worldPos ??
        this.resolveEndpointSnap(hit.position, null, this.activeStroke.id) ??
        hit.position;
    }
    if (this.drawingGuideConfig?.assistedDrawing && this.activeStroke.points.length > 0) {
      const startPt = this.activeStroke.points[0].position;
      const [ax, az] = applyDrawingAssist2D(
        [startPt[0], startPt[2]],
        [nextPos[0], nextPos[2]],
        this.drawingGuideConfig,
      );
      nextPos = [ax, nextPos[1], az];
    }
    return { position: nextPos, normal: hit.normal };
  }

  private moveStrokeDraw(sample: DrawPointerSample): void {
    if (!this.activeStroke) return;
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    // Mid-stroke points project smoothly along the anchored 3D plane without re-gluing to nearby lines;
    // instead, live end-snap previews target joints and smoothly welds on lift (endStrokeDraw).
    const projected = this.projectActiveStrokeScreenPoint(filtered.x, filtered.y, {
      allowEndpointSnap: false,
      pointerType: sample.pointerType,
    });
    if (!projected) return;

    if (
      this.smartSnap?.enabled &&
      this.smartSnap.autoConnectEnd &&
      this.activeStrokeStartedOnGuideId === null
    ) {
      const radiusPx = getSnapRadiusPxForPointer(this.smartSnap, sample.pointerType);
      const rect = this.renderer.domElement.getBoundingClientRect();
      const sx = filtered.x - rect.left;
      const sy = filtered.y - rect.top;
      const startScreen = this.activeStrokeStartScreen;
      const travelPx = startScreen ? Math.hypot(sx - startScreen.x, sy - startScreen.y) : Infinity;
      if (travelPx >= radiusPx * 1.45) {
        this.pendingEndSnap = this.resolveScreenSpaceSnap(
          filtered.x,
          filtered.y,
          sample.pointerType,
          this.activeStrokeCanvasId,
          this.activeStroke.id,
          {
            isDrawing: true,
            ignoreNearScreenPoint: startScreen
              ? { x: startScreen.x, y: startScreen.y, minDistancePx: radiusPx * 1.1 }
              : null,
          },
        );
      } else {
        this.pendingEndSnap = null;
        this.clearHoverSnap();
      }
    }

    const pts = this.activeStroke.points;
    const last = pts[pts.length - 1];
    const minSpacing = Math.max(0.004, this.brushSize * 0.15);
    const dist = Math.hypot(
      projected.position[0] - last.position[0],
      projected.position[1] - last.position[1],
      projected.position[2] - last.position[2],
    );
    if (dist < minSpacing) return;

    const adaptive = this.computeAdaptiveSample(sample, this.prevDrawSample);
    this.prevDrawSample = sample;
    pts.push({
      position: cloneVec3(projected.position),
      normal: cloneVec3(projected.normal),
      pressure: adaptive.pressure,
      tilt: adaptive.tilt,
      t: 1,
    });
    recomputeArcLengthT(pts);
    this.updatePreviewStroke(this.activeStroke);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', cloneStroke(this.activeStroke));
      let cursorWorldPos: Vec3 = projected.position;
      if (this.activeStrokeCanvasId !== null) {
        const group = this.canvases.getCanvasGroup(this.activeStrokeCanvasId);
        if (group) {
          group.updateMatrixWorld(true);
          const tmp = new THREE.Vector3(
            projected.position[0],
            projected.position[1],
            projected.position[2],
          ).applyMatrix4(group.matrixWorld);
          cursorWorldPos = [tmp.x, tmp.y, tmp.z];
        }
      }
      this.emitCollabCursorMove(cursorWorldPos);
    }
  }

  private endStrokeDraw(sample?: DrawPointerSample): void {
    const stroke = this.activeStroke;
    const activeCanvasId = this.activeStrokeCanvasId;
    const startedOnGuideId = this.activeStrokeStartedOnGuideId;
    const startScreen = this.activeStrokeStartScreen;
    const pointerType = sample?.pointerType ?? this.activeStrokePointerType ?? 'mouse';
    let endSnap = this.pendingEndSnap;

    if (stroke && sample && stroke.points.length > 0) {
      const tailPoints = this.stabilizer.flushToEndpoint(sample.clientX, sample.clientY, 5);
      if (tailPoints.length > 0) {
        const pts = stroke.points;
        const startPressure = pts[pts.length - 1].pressure;
        const adaptiveEnd = this.computeAdaptiveSample(sample, this.prevDrawSample);
        const endPressure = adaptiveEnd.pressure;
        const tilt = adaptiveEnd.tilt;
        const minSpacing = Math.max(0.004, this.brushSize * 0.12);
        for (let i = 0; i < tailPoints.length; i++) {
          const isFinal = i === tailPoints.length - 1;
          const projected = this.projectActiveStrokeScreenPoint(
            tailPoints[i].x,
            tailPoints[i].y,
            { allowEndpointSnap: false, pointerType },
          );
          if (!projected) continue;
          const last = pts[pts.length - 1];
          const dist = Math.hypot(
            projected.position[0] - last.position[0],
            projected.position[1] - last.position[1],
            projected.position[2] - last.position[2],
          );
          if (dist < (isFinal ? 1e-4 : minSpacing)) continue;
          const frac = (i + 1) / tailPoints.length;
          pts.push({
            position: cloneVec3(projected.position),
            normal: cloneVec3(projected.normal),
            pressure: startPressure + (endPressure - startPressure) * frac,
            tilt: [tilt[0], tilt[1]],
            t: 1,
          });
        }
      }

      // Smoothly connect the ending tip onto a nearby 3D stroke/endpoint when finishing.
      if (
        this.smartSnap?.enabled &&
        this.smartSnap.autoConnectEnd &&
        startedOnGuideId === null &&
        stroke.points.length >= 2
      ) {
        const radiusPx = getSnapRadiusPxForPointer(this.smartSnap, pointerType);
        const rect = this.renderer.domElement.getBoundingClientRect();
        const sx = sample.clientX - rect.left;
        const sy = sample.clientY - rect.top;
        const travelPx = startScreen ? Math.hypot(sx - startScreen.x, sy - startScreen.y) : Infinity;
        if (travelPx >= radiusPx * 1.2) {
          endSnap =
            this.resolveScreenSpaceSnap(
              sample.clientX,
              sample.clientY,
              pointerType,
              activeCanvasId,
              stroke.id,
              {
                isDrawing: true,
                ignoreNearScreenPoint: startScreen
                  ? { x: startScreen.x, y: startScreen.y, minDistancePx: radiusPx * 1.05 }
                  : null,
              },
            ) ?? endSnap;
          if (endSnap) {
            const targetPos = activeCanvasId !== null ? endSnap.localPos : endSnap.worldPos;
            applySmoothEndSnapTransition(stroke.points, targetPos, 6);
          }
        }
      }
    }

    this.activeStroke = null;
    this.activeStrokeStartedOnGuideId = null;
    this.activeStrokeCanvasId = null;
    this.activeStrokePlaneAnchor = null;
    this.activeStrokeStartScreen = null;
    this.pendingEndSnap = null;
    this.prevDrawSample = null;
    this.lastSmoothedPressure = 0.75;
    this.hideStrokePreviews();

    if (stroke && !this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', null);
      this.emitCollabCursorMove();
    }

    if (!stroke || stroke.points.length === 0) return;
    if (this.studio?.active === 'vector' && this.tools.getTool() === 'draw' &&
        stroke.points.length > 1 && stroke.points.length <= 4096) {
      recomputeArcLengthT(stroke.points);
      const path = pencilPath(stroke.points, Math.max(0.001, stroke.size * 0.08));
      try {
        stroke.points = samplePath(path);
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        this.emitToast('Curve too detailed. Saved the original stroke.');
      }
    }
    recomputeArcLengthT(stroke.points);
    this.lastCommittedStrokeId = stroke.id;
    this.tools.commitDrawnStroke(stroke);
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private beginShapeDraw(sample: DrawPointerSample): void {
    const activeGroupId = this.stage.getActiveGroupId();
    const activeCanvasId = this.canvases.getActiveCanvasId();
    const ray = this.sampleToRay(sample.clientX, sample.clientY);

    if (activeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit) return;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: activeGroupId,
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) return;
      this.shapeCanvasId = canvasHit.canvasId;
      this.shapeCanvasLayerId = canvasHit.layerId;
      const shapeScreenSnap = this.resolveScreenSpaceSnap(
        sample.clientX,
        sample.clientY,
        sample.pointerType,
        canvasHit.canvasId,
        null,
        { isDrawing: true },
      );
      const snappedStart =
        shapeScreenSnap?.localPos ??
        this.resolveEndpointSnap(canvasHit.localPos, canvasHit.canvasId, null) ??
        canvasHit.localPos;
      const localGuideHit: GuideHit = {
        position: cloneVec3(snappedStart),
        normal: [0, 0, 1],
        guideId: null,
        clamped: canvasHit.clamped,
      };
      this.shapeStartHit = localGuideHit;
      this.shapeCurrentHit = localGuideHit;
      this.updateShapePreview();
      return;
    }

    if (!this.stage.isGroupEditable(activeGroupId)) return;
    const guideLockActive =
      this.guides.isGuideLockEnabled() && this.guides.getActiveGuideId() !== null;
    const shapeScreenSnap = guideLockActive
      ? null
      : this.resolveScreenSpaceSnap(
          sample.clientX,
          sample.clientY,
          sample.pointerType,
          null,
          null,
          { isDrawing: true },
        );
    const shapeAnchor = this.resolveDrawingAnchor(
      ray,
      shapeScreenSnap && this.smartSnap?.autoAnchorDepth ? shapeScreenSnap.worldPos : null,
    );
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      shapeAnchor,
      false,
      null,
    );
    if (!hit) return;
    const snappedWorldStart =
      (shapeScreenSnap && hit.guideId === null ? shapeScreenSnap.worldPos : null) ??
      this.resolveEndpointSnap(hit.position, null, null) ??
      hit.position;
    const startHit: GuideHit = {
      ...hit,
      position: cloneVec3(snappedWorldStart),
    };
    this.shapeCanvasId = null;
    this.shapeCanvasLayerId = null;
    this.shapePlaneAnchor =
      shapeScreenSnap && hit.guideId === null && this.smartSnap?.autoAnchorDepth
        ? new THREE.Vector3(snappedWorldStart[0], snappedWorldStart[1], snappedWorldStart[2])
        : shapeAnchor;
    this.shapeStartHit = startHit;
    this.shapeCurrentHit = startHit;
    this.updateShapePreview();
  }

  private moveShapeDraw(sample: DrawPointerSample): void {
    if (!this.shapeStartHit) return;
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    if (this.shapeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit || canvasHit.canvasId !== this.shapeCanvasId) return;
      const shapeSnap = this.resolveScreenSpaceSnap(
        sample.clientX,
        sample.clientY,
        sample.pointerType,
        this.shapeCanvasId,
        null,
        { isDrawing: true },
      );
      const snappedLocal =
        shapeSnap?.localPos ??
        this.resolveEndpointSnap(canvasHit.localPos, this.shapeCanvasId, null) ??
        canvasHit.localPos;
      this.shapeCurrentHit = {
        position: cloneVec3(snappedLocal),
        normal: [0, 0, 1],
        guideId: null,
        clamped: canvasHit.clamped,
      };
      this.updateShapePreview();
      return;
    }
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.shapePlaneAnchor ?? this.cameraRig.getTarget(),
      true,
      this.shapeStartHit.guideId,
    );
    if (!hit) return;
    const shapeSnap =
      this.shapeStartHit.guideId !== null
        ? null
        : this.resolveScreenSpaceSnap(
            sample.clientX,
            sample.clientY,
            sample.pointerType,
            null,
            null,
            { isDrawing: true },
          );
    const snappedWorld =
      shapeSnap?.worldPos ??
      this.resolveEndpointSnap(hit.position, null, null) ??
      hit.position;
    this.shapeCurrentHit = {
      ...hit,
      position: cloneVec3(snappedWorld),
    };
    this.updateShapePreview();
  }

  private endShapeDraw(sample: DrawPointerSample): void {
    const start = this.shapeStartHit;
    const end = this.shapeCurrentHit;
    const canvasId = this.shapeCanvasId;
    const canvasLayerId = this.shapeCanvasLayerId;
    this.shapeStartHit = null;
    this.shapeCurrentHit = null;
    this.shapeCanvasId = null;
    this.shapeCanvasLayerId = null;
    this.shapePlaneAnchor = null;
    this.hideStrokePreviews();
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', null);
    }

    if (!start || !end) return;
    const points = this.buildShapePoints(start, end);
    if (points.length < 2) return;

    const shapeTilt = this.computeAdaptiveSample(sample, null).tilt;
    const shapeAnim = this.timeline.getConfig();
    const stroke: StrokeData = {
      id: this.allocateStrokeId('stroke'),
      groupId: this.stage.getActiveGroupId(),
      guideId: start.guideId,
      ...(canvasId !== null ? { canvasId, canvasLayerId } : {}),
      ...(shapeAnim.enabled ? { frameIndex: shapeAnim.currentFrame } : {}),
      brushId: this.brushId,
      dimensionMode: this.brushDimensionMode,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points: points.map((pt) => ({
        ...pt,
        tilt: [shapeTilt[0], shapeTilt[1]],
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
      ...(this.shapeCanvasId !== null
        ? { canvasId: this.shapeCanvasId, canvasLayerId: this.shapeCanvasLayerId }
        : {}),
      brushId: this.brushId,
      dimensionMode: this.brushDimensionMode,
      size: this.brushSize,
      material: { ...this.material, opacity: this.brushOpacity },
      points,
    };
    this.updatePreviewStroke(previewStroke);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', cloneStroke(previewStroke));
    }
  }

  fillRegionAtClientPoint(clientX: number, clientY: number): boolean {
    if (this.disposed) return false;
    if (this.guardViewerMode()) return false;
    const ray = this.sampleToRay(clientX, clientY);
    return this.performBucketFill(ray);
  }

  private beginFillDraw(sample: DrawPointerSample): void {
    const activeGroupId = this.stage.getActiveGroupId();
    const activeCanvasId = this.canvases.getActiveCanvasId();
    this.stabilizer.reset();
    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const ray = this.sampleToRay(filtered.x, filtered.y);

    this.fillStartClient = [sample.clientX, sample.clientY];
    this.fillIsDragging = false;
    this.fillStartRay = ray.clone();
    this.fillStartSurface = null;
    this.fillWorldPoints = [];
    this.hideFillPreview();

    if (activeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit) return;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: activeGroupId,
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) return;
      this.fillStartSurface = {
        kind: 'canvas',
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        guideId: null,
        origin: [0, 0, 0],
        normal: [0, 0, 1],
        tangent: [1, 0, 0],
      };
      this.fillWorldPoints = [cloneVec3(canvasHit.worldPos)];
      return;
    }

    if (!this.stage.isGroupEditable(activeGroupId)) return;
    const fillAnchor = this.resolveDrawingAnchor(ray);
    const hit = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      fillAnchor,
      false,
      null,
    );
    if (!hit) return;
    // Tangent plane at starting pointer-down hit handles both planar & non-planar 3D Guides.
    const basis = computePlaneBasis(hit.normal);
    this.fillStartSurface = {
      kind: 'world',
      canvasId: null,
      canvasLayerId: null,
      guideId: hit.guideId,
      origin: cloneVec3(hit.position),
      normal: [basis.normal.x, basis.normal.y, basis.normal.z],
      tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
    };
    this.fillWorldPoints = [cloneVec3(hit.position)];
  }

  private moveFillDraw(sample: DrawPointerSample): void {
    const surface = this.fillStartSurface;
    if (!surface || this.fillWorldPoints.length === 0) return;

    if (!this.fillIsDragging && this.fillStartClient) {
      const dragPx = Math.hypot(
        sample.clientX - this.fillStartClient[0],
        sample.clientY - this.fillStartClient[1],
      );
      if (dragPx < 6) return;
      this.fillIsDragging = true;
    }

    const filtered = this.stabilizer.filter2D(sample.clientX, sample.clientY, sample.timestamp);
    const ray = this.sampleToRay(filtered.x, filtered.y);

    let worldPt: Vec3 | null = null;
    if (surface.kind === 'canvas') {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (canvasHit && canvasHit.canvasId === surface.canvasId) {
        worldPt = canvasHit.worldPos;
      }
    } else {
      _fillNormal.set(surface.normal[0], surface.normal[1], surface.normal[2]);
      _fillAnchor.set(surface.origin[0], surface.origin[1], surface.origin[2]);
      _fillPlane.setFromNormalAndCoplanarPoint(_fillNormal, _fillAnchor);
      if (ray.intersectPlane(_fillPlane, _fillHit)) {
        worldPt = [_fillHit.x, _fillHit.y, _fillHit.z];
      }
    }
    if (!worldPt) return;

    const last = this.fillWorldPoints[this.fillWorldPoints.length - 1];
    const minDist = Math.max(0.01, this.brushSize * 0.2);
    if (
      Math.hypot(worldPt[0] - last[0], worldPt[1] - last[1], worldPt[2] - last[2]) < minDist
    ) {
      return;
    }
    if (this.fillWorldPoints.length < MAX_GUIDE_PREVIEW_POINTS) {
      this.fillWorldPoints.push(worldPt);
      this.updateFillPreview();
    }
  }

  private endFillDraw(): void {
    const surface = this.fillStartSurface;
    const worldPts = this.fillWorldPoints;
    const wasDragging = this.fillIsDragging;
    const startRay = this.fillStartRay;
    this.fillStartSurface = null;
    this.fillWorldPoints = [];
    this.fillStartClient = null;
    this.fillIsDragging = false;
    this.fillStartRay = null;
    this.hideFillPreview();

    // Single click (or tap) runs true 3D paint-bucket region fill on enclosed strokes.
    if (!wasDragging) {
      if (startRay) {
        this.performBucketFill(startRay);
      }
      return;
    }

    if (!surface || worldPts.length < 3) {
      this.emitToast('Drag a larger loop to draw a fill, or click inside a closed outline.');
      return;
    }

    const fillAnim = this.timeline.getConfig();
    if (surface.kind === 'canvas' && surface.canvasId && surface.canvasLayerId) {
      const localPts: Vec3[] = [];
      for (const wp of worldPts) {
        const local = this.canvases.worldToCanvasLocal(surface.canvasId, wp);
        if (local) localPts.push([local[0], local[1], 0]);
      }
      const projected = projectWorldPointsToPlane2D(
        localPts,
        [0, 0, 0],
        [0, 0, 1],
        [1, 0, 0],
      );
      if (projected.contour.length < 3) return;

      const fill: FillPolygonData = {
        id: this.allocateFillId('fill'),
        groupId: this.stage.getActiveGroupId(),
        guideId: null,
        canvasId: surface.canvasId,
        canvasLayerId: surface.canvasLayerId,
        ...(fillAnim.enabled ? { frameIndex: fillAnim.currentFrame } : {}),
        planeOrigin: [0, 0, 0],
        planeNormal: [0, 0, 1],
        planeTangent: [1, 0, 0],
        contour: projected.contour,
        material: { ...this.material, opacity: this.brushOpacity },
        ...(this.activeFillTexture ? { texture: cloneFillTexture(this.activeFillTexture) } : {}),
      };
      this.tools.commitFillPolygon(fill);
      this.activeEditFillId = fill.id;
    } else {
      const projected = projectWorldPointsToPlane2D(
        worldPts,
        surface.origin,
        surface.normal,
        surface.tangent,
      );
      if (projected.contour.length < 3) return;

      const fill: FillPolygonData = {
        id: this.allocateFillId('fill'),
        groupId: this.stage.getActiveGroupId(),
        guideId: surface.guideId,
        canvasId: null,
        canvasLayerId: null,
        ...(fillAnim.enabled ? { frameIndex: fillAnim.currentFrame } : {}),
        planeOrigin: projected.origin,
        planeNormal: projected.normal,
        planeTangent: projected.tangent,
        contour: projected.contour,
        material: { ...this.material, opacity: this.brushOpacity },
        ...(this.activeFillTexture ? { texture: cloneFillTexture(this.activeFillTexture) } : {}),
      };
      this.tools.commitFillPolygon(fill);
      this.activeEditFillId = fill.id;
    }

    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private recolorExistingFill(fillId: string): boolean {
    const existing = this.fills.get(fillId);
    if (!existing) return false;

    if (this.activeFillTexture) {
      const nextTex = cloneFillTexture(this.activeFillTexture);
      const before = cloneFill(existing);
      const after: FillPolygonData = {
        ...cloneFill(existing),
        material: { ...this.material, opacity: this.brushOpacity },
        texture: nextTex,
      };
      this.history.execute({
        label: 'Apply Fill Texture',
        execute: () => {
          this.replaceFillInternal(after);
          this.activeEditFillId = after.id;
        },
        undo: () => {
          this.replaceFillInternal(before);
          this.activeEditFillId = before.id;
        },
      });
      this.emitToast(
        nextTex.name ? `Applied texture "${nextTex.name}"` : 'Applied texture to region',
      );
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
      return true;
    }

    const nextMaterial = { ...this.material, opacity: this.brushOpacity };
    if (
      !existing.texture &&
      existing.material.color === nextMaterial.color &&
      existing.material.mode === nextMaterial.mode &&
      Math.abs(existing.material.opacity - nextMaterial.opacity) < 1e-4 &&
      existing.material.pattern === nextMaterial.pattern &&
      Math.abs(existing.material.patternIntensity - nextMaterial.patternIntensity) < 1e-4 &&
      Math.abs(existing.material.patternScale - nextMaterial.patternScale) < 1e-4
    ) {
      this.activeEditFillId = existing.id;
      this.emitSnapshot();
      this.emitToast('Region already uses the selected color');
      return true;
    }
    const before = cloneFill(existing);
    const after: FillPolygonData = {
      ...cloneFill(existing),
      material: nextMaterial,
    };
    delete after.texture;
    this.history.execute({
      label: 'Recolor Fill',
      execute: () => {
        this.replaceFillInternal(after);
        this.activeEditFillId = after.id;
      },
      undo: () => {
        this.replaceFillInternal(before);
        this.activeEditFillId = before.id;
      },
    });
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  private collectVisibleStrokesForBucketFill(canvasId: string | null): StrokeData[] {
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const result: StrokeData[] = [];
    for (const stroke of this.strokes.values()) {
      if ((stroke.canvasId ?? null) !== canvasId) continue;
      if (stroke.points.length < 2) continue;
      const frameVis = evaluateFrameVisibility(stroke.frameIndex, animConfig, false);
      // Never use onion-skin ghost strokes as fill boundaries.
      if (!frameVis.visible || frameVis.onionTint !== null) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId ?? null,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.visible) continue;
      if (
        canvasId === null &&
        this.guides.isIsolateEnabled() &&
        this.guides.getActiveGuideId() !== null &&
        !this.guides.isStrokeAccessibleUnderIsolation(stroke)
      ) {
        continue;
      }
      result.push(stroke);
    }
    return result;
  }

  private emitFillFailureFeedback(
    reason: RegionFillFailureReason | 'guide-miss',
    hasStrokes: boolean,
  ): void {
    if (reason === 'guide-miss') {
      this.emitToast('Guide Lock is on: click inside a closed outline on the active guide.');
      return;
    }
    if (!hasStrokes || reason === 'no-strokes') {
      this.emitToast('Draw a closed outline first, or drag with Fill to draw a filled area.');
      return;
    }
    if (reason === 'open-region') {
      this.emitToast('Area is not closed. Close the outline gap to fill, or drag to draw a fill.');
      return;
    }
    if (reason === 'outside-closed') {
      this.emitToast('Click inside a closed outline to fill, or drag to draw a fill.');
      return;
    }
    this.emitToast('No flat closed region found here. Align strokes on a plane or guide, or drag to fill.');
  }

  private performBucketFill(ray: THREE.Ray): boolean {
    const activeGroupId = this.stage.getActiveGroupId();
    const activeCanvasId = this.canvases.getActiveCanvasId();
    const fillAnim = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();

    // 1. Active 2.5D Canvas mode
    if (activeCanvasId !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (!canvasHit) {
        this.emitToast('Click inside the active canvas to fill.');
        return false;
      }
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: activeGroupId,
        canvasId: canvasHit.canvasId,
        canvasLayerId: canvasHit.layerId,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) {
        this.emitToast('Active layer or group is locked or hidden.');
        return false;
      }

      const canvasStrokes = this.collectVisibleStrokesForBucketFill(canvasHit.canvasId);
      const polylines = projectStrokesToPlanar2D(
        canvasStrokes,
        [0, 0, 0],
        [0, 0, 1],
        [1, 0, 0],
        0.5,
        true,
      );
      const solved = solvePlanarRegionFill(
        polylines,
        [canvasHit.localPos[0], canvasHit.localPos[1]],
        { allowBoundaryProbe: true },
      );

      if (solved.ok) {
        for (const existing of this.fills.values()) {
          if (existing.canvasId !== canvasHit.canvasId) continue;
          if (!evaluateFrameVisibility(existing.frameIndex, fillAnim, false).editable) continue;
          if (
            isEquivalentFillRegion(
              existing,
              [0, 0, 0],
              [0, 0, 1],
              [1, 0, 0],
              solved.contour,
              solved.holes.length,
              solved.area,
              solved.centroid,
            )
          ) {
            return this.recolorExistingFill(existing.id);
          }
        }

        const fill: FillPolygonData = {
          id: this.allocateFillId('fill'),
          groupId: activeGroupId,
          guideId: null,
          canvasId: canvasHit.canvasId,
          canvasLayerId: canvasHit.layerId,
          ...(fillAnim.enabled ? { frameIndex: fillAnim.currentFrame } : {}),
          planeOrigin: [0, 0, 0],
          planeNormal: [0, 0, 1],
          planeTangent: [1, 0, 0],
          contour: solved.contour,
          ...(solved.holes.length > 0 ? { holes: solved.holes } : {}),
          material: { ...this.material, opacity: this.brushOpacity },
          ...(this.activeFillTexture ? { texture: cloneFillTexture(this.activeFillTexture) } : {}),
        };
        this.tools.commitFillPolygon(fill);
        this.activeEditFillId = fill.id;
        this.emitSnapshot();
        this.events.emit('mutated', undefined);
        return true;
      }

      const fillHit = this.pickAccessibleFillMesh(ray);
      if (fillHit) {
        const hitFillId = fillHit.object.userData.fillId as string | undefined;
        if (hitFillId) return this.recolorExistingFill(hitFillId);
      }
      this.emitFillFailureFeedback(solved.reason, canvasStrokes.length > 0);
      return false;
    }

    // 2. 3D World mode
    if (!this.stage.isGroupEditable(activeGroupId)) {
      this.emitToast('Active group is locked or hidden.');
      return false;
    }

    const worldStrokes = this.collectVisibleStrokesForBucketFill(null);
    let avgStrokeWidth = this.brushSize;
    if (worldStrokes.length > 0) {
      let sum = 0;
      for (const s of worldStrokes) sum += s.size;
      avgStrokeWidth = sum / worldStrokes.length;
    }
    const planeTol = clamp(Math.max(0.06, avgStrokeWidth * 2.5), 0.06, 0.16);

    const candidates: Array<CandidateFillPlane & { allowBoundaryProbe: boolean }> = [];

    // Candidate A: Direct stroke hit (e.g. clicking directly on a Circle outline)
    const directStrokeHit = this.pickAccessibleStrokeMesh(ray);
    if (directStrokeHit) {
      const hitStrokeId = directStrokeHit.object.userData.strokeId as string | undefined;
      const hitStroke = hitStrokeId ? this.strokes.get(hitStrokeId) : undefined;
      if (hitStroke && (hitStroke.canvasId ?? null) === null) {
        const fitted = fitPlaneFromStroke(hitStroke);
        if (fitted) {
          candidates.push({
            origin: fitted.origin,
            normal: fitted.normal,
            tangent: fitted.tangent,
            guideId: hitStroke.guideId,
            source: 'stroke-hit',
            priority: 0,
            allowBoundaryProbe: true,
          });
        }
      }
    }

    // Candidate B: Active 3D Guide surface hit (e.g. Cube guide face, Plane, Reference Image)
    const activeGuideId = this.guides.getActiveGuideId();
    const guideLockActive = this.guides.isGuideLockEnabled() && activeGuideId !== null;
    const anchor = this.resolveDrawingAnchor(ray);
    const guideHit = this.guides.raycastSurface(ray, this.cameraRig.camera, anchor, false, null);

    if (guideHit && guideHit.guideId !== null) {
      const basis = computePlaneBasis(guideHit.normal);
      candidates.push({
        origin: cloneVec3(guideHit.position),
        normal: [basis.normal.x, basis.normal.y, basis.normal.z],
        tangent: [basis.tangent.x, basis.tangent.y, basis.tangent.z],
        guideId: guideHit.guideId,
        source: 'guide',
        priority: 0,
        allowBoundaryProbe: true,
      });
    } else if (guideLockActive && !directStrokeHit) {
      this.emitFillFailureFeedback('guide-miss', worldStrokes.length > 0);
      return false;
    }

    // Candidate C: Coplanar planes fitted from visible 3D strokes (works with NO active guide!)
    if (!guideLockActive || candidates.length === 0) {
      const strokePlanes = extractCandidatePlanesFromStrokes(worldStrokes);
      for (const sp of strokePlanes) {
        candidates.push({
          ...sp,
          allowBoundaryProbe: directStrokeHit !== null,
        });
      }
    }

    // Evaluate all candidate planes and pick the closest valid enclosed region to the camera
    let bestSolution: {
      distance: number;
      priority: number;
      area: number;
      plane: CandidateFillPlane;
      contour: Array<[number, number]>;
      holes: Array<Array<[number, number]>>;
      centroid: [number, number];
    } | null = null;
    let bestFailure: RegionFillFailureReason = worldStrokes.length === 0 ? 'no-strokes' : 'non-planar';
    let sawOpenRegion = false;
    let sawOutsideClosed = false;

    for (const cand of candidates) {
      _fillNormal.set(cand.normal[0], cand.normal[1], cand.normal[2]);
      const denom = ray.direction.dot(_fillNormal);
      if (Math.abs(denom) < 0.06) continue;

      _fillAnchor.set(cand.origin[0], cand.origin[1], cand.origin[2]);
      _fillPlane.setFromNormalAndCoplanarPoint(_fillNormal, _fillAnchor);
      if (!ray.intersectPlane(_fillPlane, _fillHit)) continue;

      const dist = _fillHit.distanceTo(ray.origin);
      const forwardDot =
        (_fillHit.x - ray.origin.x) * ray.direction.x +
        (_fillHit.y - ray.origin.y) * ray.direction.y +
        (_fillHit.z - ray.origin.z) * ray.direction.z;
      if (forwardDot <= 0.01 || !Number.isFinite(dist)) continue;

      // Orient plane normal toward the camera so front lighting & normals face the viewer cleanly
      const orientedNormal: Vec3 =
        denom > 0
          ? [-cand.normal[0], -cand.normal[1], -cand.normal[2]]
          : [cand.normal[0], cand.normal[1], cand.normal[2]];
      const basis = computePlaneBasis(orientedNormal, cand.tangent);
      const basisNormal: Vec3 = [basis.normal.x, basis.normal.y, basis.normal.z];
      const basisTangent: Vec3 = [basis.tangent.x, basis.tangent.y, basis.tangent.z];

      const polylines = projectStrokesToPlanar2D(
        worldStrokes,
        cand.origin,
        basisNormal,
        basisTangent,
        planeTol,
      );
      if (polylines.length === 0) continue;

      const dx = _fillHit.x - cand.origin[0];
      const dy = _fillHit.y - cand.origin[1];
      const dz = _fillHit.z - cand.origin[2];
      const clickU = dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z;
      const clickV = dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z;

      const solved = solvePlanarRegionFill(polylines, [clickU, clickV], {
        allowBoundaryProbe: cand.allowBoundaryProbe,
      });

      if (solved.ok) {
        const isBetter =
          !bestSolution ||
          dist < bestSolution.distance - 0.05 ||
          (Math.abs(dist - bestSolution.distance) <= 0.05 &&
            (cand.priority < bestSolution.priority ||
              (cand.priority === bestSolution.priority && solved.area < bestSolution.area)));

        if (isBetter) {
          bestSolution = {
            distance: dist,
            priority: cand.priority,
            area: solved.area,
            plane: {
              ...cand,
              normal: basisNormal,
              tangent: basisTangent,
            },
            contour: solved.contour,
            holes: solved.holes,
            centroid: solved.centroid,
          };
        }
      } else {
        if (solved.reason === 'open-region') sawOpenRegion = true;
        else if (solved.reason === 'outside-closed') sawOutsideClosed = true;
      }
    }

    if (bestSolution) {
      // Recolor existing equivalent fill instead of stacking duplicate z-fighting fills
      for (const existing of this.fills.values()) {
        if (existing.canvasId !== null) continue;
        if (!evaluateFrameVisibility(existing.frameIndex, fillAnim, false).editable) continue;
        const eff = this.canvases.evaluateEffectiveRenderState({
          groupId: existing.groupId,
          canvasId: null,
          canvasLayerId: null,
          stage: this.stage,
          contextFadeEnabled: false,
        });
        if (!eff.editable) continue;
        if (
          isEquivalentFillRegion(
            existing,
            bestSolution.plane.origin,
            bestSolution.plane.normal,
            bestSolution.plane.tangent,
            bestSolution.contour,
            bestSolution.holes.length,
            bestSolution.area,
            bestSolution.centroid,
          )
        ) {
          return this.recolorExistingFill(existing.id);
        }
      }

      const fill: FillPolygonData = {
        id: this.allocateFillId('fill'),
        groupId: activeGroupId,
        guideId: bestSolution.plane.guideId,
        canvasId: null,
        canvasLayerId: null,
        ...(fillAnim.enabled ? { frameIndex: fillAnim.currentFrame } : {}),
        planeOrigin: cloneVec3(bestSolution.plane.origin),
        planeNormal: cloneVec3(bestSolution.plane.normal),
        planeTangent: cloneVec3(bestSolution.plane.tangent),
        contour: bestSolution.contour,
        ...(bestSolution.holes.length > 0 ? { holes: bestSolution.holes } : {}),
        material: { ...this.material, opacity: this.brushOpacity },
        ...(this.activeFillTexture ? { texture: cloneFillTexture(this.activeFillTexture) } : {}),
      };
      this.tools.commitFillPolygon(fill);
      this.activeEditFillId = fill.id;
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
      return true;
    }

    // Fallback: recolor an existing fill if clicked directly
    const directFillHit = this.pickAccessibleFillMesh(ray);
    if (directFillHit) {
      const hitFillId = directFillHit.object.userData.fillId as string | undefined;
      if (hitFillId) return this.recolorExistingFill(hitFillId);
    }

    if (sawOpenRegion) bestFailure = 'open-region';
    else if (sawOutsideClosed) bestFailure = 'outside-closed';
    this.emitFillFailureFeedback(bestFailure, worldStrokes.length > 0);
    return false;
  }

  private updateFillPreview(): void {
    const surface = this.fillStartSurface;
    const pts = this.fillWorldPoints;
    if (!surface || pts.length < 2) {
      this.hideFillPreview();
      return;
    }

    // Build dashed closing line from latest point back to start point.
    const first = pts[0];
    const last = pts[pts.length - 1];
    this.fillCloseLineGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [last[0], last[1], last[2], first[0], first[1], first[2]],
        3,
      ),
    );
    this.fillCloseLine.computeLineDistances();
    this.fillCloseLine.visible = true;

    if (pts.length < 3) {
      this.fillPreviewMesh.visible = false;
      return;
    }

    let worldOrigin: Vec3 = surface.origin;
    let worldNormal: Vec3 = surface.normal;
    let worldTangent: Vec3 = surface.tangent;
    if (surface.kind === 'canvas' && surface.canvasId) {
      const group = this.canvases.getCanvasGroup(surface.canvasId);
      if (group) {
        group.updateMatrixWorld(true);
        const o = new THREE.Vector3(0, 0, 0).applyMatrix4(group.matrixWorld);
        const t = new THREE.Vector3(1, 0, 0).transformDirection(group.matrixWorld).normalize();
        const n = new THREE.Vector3(0, 0, 1).transformDirection(group.matrixWorld).normalize();
        worldOrigin = [o.x, o.y, o.z];
        worldNormal = [n.x, n.y, n.z];
        worldTangent = [t.x, t.y, t.z];
      }
    }

    const projected = projectWorldPointsToPlane2D(pts, worldOrigin, worldNormal, worldTangent);
    if (projected.contour.length < 3) {
      this.fillPreviewMesh.visible = false;
      return;
    }

    const previewFill: FillPolygonData = {
      id: '__preview-fill__',
      groupId: this.stage.getActiveGroupId(),
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: projected.origin,
      planeNormal: projected.normal,
      planeTangent: projected.tangent,
      contour: projected.contour,
      material: { ...this.material, opacity: Math.max(0.25, this.brushOpacity * 0.55) },
    };

    const nextGeo = buildFillGeometry(previewFill);
    this.fillPreviewGeo?.dispose();
    this.fillPreviewGeo = nextGeo;
    this.fillPreviewMesh.geometry = nextGeo;
    if (this.fillPreviewMat) {
      if (this.fillPreviewMat.userData.guratMode !== previewFill.material.mode) {
        const nextMat = this.materialFactory.createFillMaterial(previewFill.material);
        this.materialFactory.releaseMaterial(this.fillPreviewMat);
        this.fillPreviewMat = nextMat;
        this.fillPreviewMesh.material = nextMat;
      } else {
        this.materialFactory.updateMaterial(this.fillPreviewMat, previewFill.material);
      }
    }
    this.fillPreviewMesh.visible = true;
  }

  private hideFillPreview(): void {
    this.fillPreviewMesh.visible = false;
    this.fillCloseLine.visible = false;
  }

  private applyEraseOrVacuum(sample: DrawPointerSample, tool: 'erase' | 'vacuum'): void {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const strokeHit = this.pickAccessibleStrokeMesh(ray);

    if (tool === 'vacuum') {
      const fillHitDist = this.getClosestAccessibleFillDistance(ray);
      const useFillVacuum =
        fillHitDist !== null && (!strokeHit || fillHitDist < strokeHit.distance);
      if (useFillVacuum) {
        if (this.tools.applyVacuumFillsAtRay(ray)) {
          this.updateSelectionOverlay();
          this.emitSnapshot();
          this.events.emit('mutated', undefined);
        }
        return;
      }
    }

    const resolved = this.resolveEraseHit(sample, strokeHit);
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

  private getClosestAccessibleFillDistance(ray: THREE.Ray): number | null {
    let best: number | null = null;
    for (const fill of this.fills.values()) {
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: fill.groupId,
        canvasId: fill.canvasId,
        canvasLayerId: fill.canvasLayerId,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (this.guides.isIsolateEnabled() && this.guides.getActiveGuideId() !== null) {
        if (fill.guideId !== this.guides.getActiveGuideId()) continue;
      }
      const group = fill.canvasId ? this.canvases.getCanvasGroup(fill.canvasId) : undefined;
      if (group) group.updateMatrixWorld(true);
      const hit = raycastFillPolygon(ray, fill, group?.matrixWorld);
      if (hit && (best === null || hit.distance < best)) {
        best = hit.distance;
      }
    }
    return best;
  }

  private resolveEraseHit(
    sample: DrawPointerSample,
    prefetchedStrokeHit?: THREE.Intersection<THREE.Object3D> | null,
  ): { worldPt: Vec3; hitStroke: StrokeData | null } | null {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);
    const strokeHit =
      prefetchedStrokeHit !== undefined ? prefetchedStrokeHit : this.pickAccessibleStrokeMesh(ray);
    if (strokeHit) {
      const hitId = strokeHit.object.userData.strokeId as string | undefined;
      const hitStroke = hitId ? this.strokes.get(hitId) ?? null : null;
      return {
        worldPt: [strokeHit.point.x, strokeHit.point.y, strokeHit.point.z],
        hitStroke,
      };
    }

    if (this.canvases.getActiveCanvasId() !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (canvasHit) {
        return { worldPt: canvasHit.worldPos, hitStroke: null };
      }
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

  private toCanvasLocalPoint(clientX: number, clientY: number): [number, number] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    return [clientX - rect.left, clientY - rect.top];
  }

  private beginSelectDrag(sample: DrawPointerSample): void {
    if (this.editingCurveStrokeId != null && !this.isStrokeCurveEditable(this.editingCurveStrokeId)) {
      this.editingCurveStrokeId = null;
      this.curveDragState = null;
      this.clearCurveHandlesOverlay();
    }
    if (
      this.editingCurveStrokeId != null &&
      this.isStrokeCurveEditable(this.editingCurveStrokeId) &&
      this.curveHandleMeshes?.length > 0
    ) {
      const ray = this.sampleToRay(sample.clientX, sample.clientY);
      _raycaster.ray.copy(ray);
      const handleHits = _raycaster.intersectObjects(this.curveHandleMeshes, false);
      if (handleHits.length > 0) {
        const hitMesh = handleHits[0].object as THREE.Mesh;
        const stroke = this.strokes.get(this.editingCurveStrokeId);
        const handleMeshIndex = this.curveHandleMeshes.indexOf(hitMesh);
        const handleIndex =
          typeof hitMesh.userData.pointIndex === 'number'
            ? hitMesh.userData.pointIndex
            : (this.curveHandleIndices[handleMeshIndex] ?? 0);
        if (stroke && handleMeshIndex >= 0) {
          let canvasInvMatrix: THREE.Matrix4 | null = null;
          if (stroke.canvasId) {
            const grp = this.canvases.getCanvasGroup(stroke.canvasId);
            if (grp) {
              grp.updateMatrixWorld(true);
              if (Math.abs(grp.matrixWorld.determinant()) > 1e-12) {
                canvasInvMatrix = grp.matrixWorld.clone().invert();
              }
            }
          }
          const startWorld = hitMesh.getWorldPosition(new THREE.Vector3());
          this.cameraRig.camera.getWorldDirection(_camDir).normalize();
          this.curveDragState = {
            strokeId: stroke.id,
            handleIndex,
            handleMeshIndex,
            control: hitMesh.userData.control,
            beforeStroke: cloneStroke(stroke),
            startWorld,
            planeNormal: _camDir.clone().negate(),
            canvasInvMatrix,
          };
          hitMesh.material = this.curveHandleActiveMat;
          return;
        }
      }
    }
    this.selectDragStartSample = sample;
    this.selectDragMoved = false;
    this.selectDragPoints = [this.toCanvasLocalPoint(sample.clientX, sample.clientY)];
  }

  private moveSelectDrag(sample: DrawPointerSample): void {
    if (this.curveDragState != null) {
      const drag = this.curveDragState;
      const ray = this.sampleToRay(sample.clientX, sample.clientY);
      _plane.setFromNormalAndCoplanarPoint(drag.planeNormal, drag.startWorld);
      if (!ray.intersectPlane(_plane, _planeHit)) return;
      const wx = _planeHit.x - drag.startWorld.x;
      const wy = _planeHit.y - drag.startWorld.y;
      const wz = _planeHit.z - drag.startWorld.z;
      let localDelta: Vec3 = [wx, wy, wz];
      let preserveZ = false;
      if (drag.canvasInvMatrix) {
        const e = drag.canvasInvMatrix.elements;
        localDelta = [
          e[0] * wx + e[4] * wy + e[8] * wz,
          e[1] * wx + e[5] * wy + e[9] * wz,
          0,
        ];
        preserveZ = true;
      }
      const nextStroke = cloneStroke(drag.beforeStroke);
      const path = recoverPath(drag.beforeStroke.points);
      const node = path?.nodes[drag.handleIndex];
      if (path && node) {
        const property = drag.control ?? 'position';
        node[property] = new THREE.Vector3(...node[property]).add(new THREE.Vector3(...localDelta)).toArray();
        try {
          nextStroke.points = samplePath(path);
        } catch (error) {
          if (error instanceof RangeError) return;
          throw error;
        }
      } else {
        nextStroke.points = deformStrokeAroundHandle(
          drag.beforeStroke.points, drag.handleIndex, localDelta, 0.35, preserveZ,
        );
      }
      this.replaceStrokeInternal(nextStroke);
      this.updateCurveHandlesOverlay(true);
      this.updateSelectionOverlay();
      return;
    }

    const start = this.selectDragStartSample;
    if (!start || this.selectDragPoints.length === 0) return;

    const pt = this.toCanvasLocalPoint(sample.clientX, sample.clientY);
    const origin = this.selectDragPoints[0];
    if (!this.selectDragMoved) {
      if (Math.hypot(pt[0] - origin[0], pt[1] - origin[1]) < 5) {
        return;
      }
      this.selectDragMoved = true;
    }

    if (this.selectDragMode === 'box') {
      this.selectDragPoints = [origin, pt];
    } else {
      const last = this.selectDragPoints[this.selectDragPoints.length - 1];
      if (
        Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 4 &&
        this.selectDragPoints.length < 512
      ) {
        this.selectDragPoints.push(pt);
      }
    }

    this.events.emit('selectionMarquee', {
      mode: this.selectDragMode,
      points: this.selectDragPoints.slice(),
    });
  }

  private endSelectDrag(sample: DrawPointerSample): void {
    if (this.curveDragState != null) {
      const drag = this.curveDragState;
      this.curveDragState = null;
      this.vectorNodeIndex = drag.handleIndex;
      const activeMesh = this.curveHandleMeshes[drag.handleMeshIndex];
      if (activeMesh) {
        activeMesh.material = this.curveHandleMat;
      }
      const currentStroke = this.strokes.get(drag.strokeId);
      const changed =
        currentStroke !== undefined &&
        this.tools.replaceStrokeWithHistory(drag.beforeStroke, currentStroke, 'Edit Curve Handle');
      this.updateCurveHandlesOverlay();
      this.updateSelectionOverlay();
      if (!changed) this.emitSnapshot();
      if (changed) {
        this.emitSnapshot();
        this.events.emit('mutated', undefined);
      }
      return;
    }

    const start = this.selectDragStartSample;
    const moved = this.selectDragMoved;
    const points = this.selectDragPoints.slice();
    const mode = this.selectDragMode;

    this.selectDragStartSample = null;
    this.selectDragMoved = false;
    this.selectDragPoints = [];
    this.events.emit('selectionMarquee', null);

    if (!start) return;
    if (!moved) {
      this.handleSelectAt(sample);
      return;
    }

    // Ensure box mode captures exact release coordinate
    const finalPt = this.toCanvasLocalPoint(sample.clientX, sample.clientY);
    if (mode === 'box' && points.length >= 1) {
      points[1] = finalPt;
    } else if (mode === 'lasso' && points.length >= 2) {
      const last = points[points.length - 1];
      if (Math.hypot(finalPt[0] - last[0], finalPt[1] - last[1]) >= 2) {
        points.push(finalPt);
      }
    }

    this.selectStrokesAndFillsInMarquee(mode, points, Boolean(sample.shiftKey || start.shiftKey));
  }

  private cancelSelectDrag(): void {
    if (this.curveDragState != null) {
      const drag = this.curveDragState;
      this.curveDragState = null;
      if (this.strokes.has(drag.strokeId)) {
        this.replaceStrokeInternal(drag.beforeStroke);
      }
      const activeMesh = this.curveHandleMeshes[drag.handleMeshIndex];
      if (activeMesh) {
        activeMesh.material = this.curveHandleMat;
      }
      this.updateCurveHandlesOverlay();
    }
    const wasActive = this.selectDragStartSample !== null || this.selectDragMoved;
    this.selectDragStartSample = null;
    this.selectDragMoved = false;
    this.selectDragPoints = [];
    if (wasActive) {
      this.events.emit('selectionMarquee', null);
    }
  }

  private selectStrokesAndFillsInMarquee(
    mode: SelectMarqueeMode,
    marqueePoints: ReadonlyArray<[number, number]>,
    additive: boolean,
  ): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const width = rect.width > 0 ? rect.width : this.renderer.domElement.clientWidth || 1;
    const height = rect.height > 0 ? rect.height : this.renderer.domElement.clientHeight || 1;
    const camera = this.cameraRig.camera;
    camera.updateMatrixWorld();

    const matchedStrokeIds: string[] = [];
    const matchedFillIds: string[] = [];

    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    for (const [id, mesh] of this.strokeMeshes) {
      if (!mesh.visible) continue;
      const stroke = this.strokes.get(id);
      if (!stroke || stroke.points.length === 0) continue;
      if (!evaluateFrameVisibility(stroke.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId ?? null,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) continue;

      let canvasMatrix: THREE.Matrix4 | null = null;
      if (stroke.canvasId) {
        const group = this.canvases.getCanvasGroup(stroke.canvasId);
        if (group) {
          group.updateWorldMatrix(true, false);
          canvasMatrix = group.matrixWorld;
        }
      }

      const worldPts = stroke.points.map((pt) => {
        const v = new THREE.Vector3(pt.position[0], pt.position[1], pt.position[2]);
        if (canvasMatrix) v.applyMatrix4(canvasMatrix);
        return v;
      });

      if (isWorldPolylineInMarquee(worldPts, mode, marqueePoints, camera, width, height, false)) {
        matchedStrokeIds.push(id);
      }
    }

    for (const [id, mesh] of this.fillMeshes) {
      if (!mesh.visible) continue;
      const fill = this.fills.get(id);
      if (!fill || fill.contour.length < 3) continue;
      if (!evaluateFrameVisibility(fill.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: fill.groupId,
        canvasId: fill.canvasId ?? null,
        canvasLayerId: fill.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;

      let canvasMatrix: THREE.Matrix4 | null = null;
      if (fill.canvasId) {
        const group = this.canvases.getCanvasGroup(fill.canvasId);
        if (group) {
          group.updateWorldMatrix(true, false);
          canvasMatrix = group.matrixWorld;
        }
      }

      const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
      const worldPts = fill.contour.map(([u, v]) => {
        const pt = new THREE.Vector3(
          fill.planeOrigin[0] + basis.tangent.x * u + basis.bitangent.x * v,
          fill.planeOrigin[1] + basis.tangent.y * u + basis.bitangent.y * v,
          fill.planeOrigin[2] + basis.tangent.z * u + basis.bitangent.z * v,
        );
        if (canvasMatrix) pt.applyMatrix4(canvasMatrix);
        return pt;
      });

      if (isWorldPolylineInMarquee(worldPts, mode, marqueePoints, camera, width, height, true)) {
        matchedFillIds.push(id);
      }
    }

    const nextStrokeIds = additive
      ? Array.from(new Set([...this.tools.getSelection(), ...matchedStrokeIds]))
      : matchedStrokeIds;
    const nextFillIds = additive
      ? Array.from(new Set([...this.tools.getSelectedFillIds(), ...matchedFillIds]))
      : matchedFillIds;

    if (!additive || matchedStrokeIds.length > 0 || matchedFillIds.length > 0) {
      this.selectedGuideId = null;
      this.selectedCanvasId = null;
      this.clearSelectedLight();
    }

    this.tools.setSelection(nextStrokeIds);
    this.tools.setSelectedFills(nextFillIds);
    this.updateSelectionOverlay();
    this.emitSnapshot();

    const totalMatched = matchedStrokeIds.length + matchedFillIds.length;
    if (totalMatched > 0) {
      if (matchedFillIds.length === 0) {
        this.emitToast(
          `${matchedStrokeIds.length} ${matchedStrokeIds.length === 1 ? 'stroke' : 'strokes'} selected`,
        );
      } else if (matchedStrokeIds.length === 0) {
        this.emitToast(
          `${matchedFillIds.length} ${matchedFillIds.length === 1 ? 'fill' : 'fills'} selected`,
        );
      } else {
        this.emitToast(`${totalMatched} items selected`);
      }
    }
  }

  private handleSelectAt(sample: DrawPointerSample): void {
    const ray = this.sampleToRay(sample.clientX, sample.clientY);

    // Viewport selection priority: strokes -> fills (respecting holes!) -> light markers -> canvas frame/body -> 3D guides.
    const strokeHit = this.pickAccessibleStrokeMesh(ray);
    if (strokeHit) {
      const hitId = strokeHit.object.userData.strokeId as string | undefined;
      if (hitId) {
        this.selectedGuideId = null;
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        if (sample.shiftKey) {
          const current = this.tools.getSelection();
          if (current.includes(hitId)) {
            this.tools.setSelection(current.filter((id) => id !== hitId));
          } else {
            this.tools.selectStrokesInList([hitId], true);
          }
        } else {
          this.tools.setSelection([hitId]);
          this.tools.setSelectedFills([]);
        }
        this.updateSelectionOverlay();
        this.emitSnapshot();
        return;
      }
    }

    const hitFillDist = this.getClosestAccessibleFillDistance(ray);
    if (hitFillDist !== null) {
      const hitFillId = this.tools.selectFillAtRay(ray, sample.shiftKey);
      if (hitFillId !== null) {
        this.selectedGuideId = null;
        this.selectedCanvasId = null;
        this.clearSelectedLight();
        this.updateSelectionOverlay();
        this.emitSnapshot();
        return;
      }
    }

    const hitLightId = this.lights.pickLightAtRay(ray);
    if (hitLightId !== null) {
      this.selectLight(hitLightId);
      return;
    }

    const hitCanvasId = this.canvases.pickCanvasAtRay(ray, (canvasId, localPoint2D) => {
      const canvas = this.canvases.getCanvas(canvasId);
      if (!canvas?.isPortalFrame) return true;
      for (const fill of this.fills.values()) {
        if (fill.canvasId !== canvasId || !fill.holes || fill.holes.length === 0) continue;
        const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
        const dx = localPoint2D[0] - fill.planeOrigin[0];
        const dy = localPoint2D[1] - fill.planeOrigin[1];
        const dz = -fill.planeOrigin[2];
        const u = dx * basis.tangent.x + dy * basis.tangent.y + dz * basis.tangent.z;
        const v = dx * basis.bitangent.x + dy * basis.bitangent.y + dz * basis.bitangent.z;
        if (
          isPointInFillPolygon([u, v], fill.contour) &&
          !isPointInFillPolygon([u, v], fill.contour, fill.holes)
        ) {
          return false;
        }
      }
      return true;
    });
    if (hitCanvasId !== null) {
      this.selectCanvasForTransform(hitCanvasId);
      return;
    }

    const hitGuideId = this.guides.pickGuideAtRay(ray);
    if (hitGuideId !== null) {
      this.tools.clearSelection();
      this.selectedCanvasId = null;
      this.clearSelectedLight();
      this.canvases.setActiveCanvas(null);
      this.selectedGuideId = hitGuideId;
      this.guides.setActiveGuide(hitGuideId);
      this.syncArtworkRenderStates(false);
      this.updateSelectionOverlay();
      this.emitSnapshot();
      return;
    }

    if (!sample.shiftKey) {
      this.selectedGuideId = null;
      this.selectedCanvasId = null;
      this.clearSelectedLight();
      this.tools.clearSelection();
      this.updateSelectionOverlay();
      this.emitSnapshot();
    }
  }

  private accessibleStrokeMeshes(): THREE.Mesh[] {
    const targets: THREE.Mesh[] = [];
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    for (const [id, mesh] of this.strokeMeshes) {
      if (!mesh.visible) continue;
      const stroke = this.strokes.get(id);
      if (!stroke) continue;
      if (!evaluateFrameVisibility(stroke.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId ?? null,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) continue;
      targets.push(mesh);
    }
    return targets;
  }

  private pickAccessibleStrokeMesh(ray: THREE.Ray): THREE.Intersection<THREE.Object3D> | null {
    const targets = this.accessibleStrokeMeshes();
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

  private computeAdaptiveSample(
    sample: DrawPointerSample,
    prev: DrawPointerSample | null,
  ): { pressure: number; tilt: [number, number] } {
    const settings = this.adaptiveInputSettings ?? createDefaultAdaptiveInputSettings();
    const prevSmoothed =
      typeof this.lastSmoothedPressure === 'number' && Number.isFinite(this.lastSmoothedPressure)
        ? this.lastSmoothedPressure
        : 0.75;
    const result = evaluateAdaptivePressure({
      sample,
      prevSample: prev,
      prevSmoothedPressure: prevSmoothed,
      pressureEnabled: this.pressureEnabled,
      settings,
    });
    this.lastSmoothedPressure = result.pressure;
    return result;
  }

  private updatePreviewStroke(stroke: StrokeData): void {
    const preset = getBrushPreset(stroke.brushId);
    let previewStroke = stroke;
    if (stroke.canvasId) {
      const group = this.canvases.getCanvasGroup(stroke.canvasId);
      if (group) {
        group.updateMatrixWorld(true);
        const worldStroke = cloneStroke(stroke);
        worldStroke.canvasId = null;
        worldStroke.canvasLayerId = null;
        const normalMat = new THREE.Matrix3().getNormalMatrix(group.matrixWorld);
        const tmp = new THREE.Vector3();
        for (const pt of worldStroke.points) {
          tmp.set(pt.position[0], pt.position[1], pt.position[2]).applyMatrix4(group.matrixWorld);
          pt.position = [tmp.x, tmp.y, tmp.z];
          tmp.set(pt.normal[0], pt.normal[1], pt.normal[2]).applyMatrix3(normalMat).normalize();
          pt.normal = [tmp.x, tmp.y, tmp.z];
        }
        previewStroke = worldStroke;
      }
    }

    const previewHasPointColor = hasBrushColorDynamics(previewStroke.material, preset);
    this.primaryPreviewMat = this.syncMaterialInstance(
      this.primaryPreviewMat,
      previewStroke.material,
      preset.grainTextureId,
      preset.customTipDataUrl,
      previewHasPointColor,
      preset.shaderFx,
      preset.shaderSpeed,
    );
    this.primaryPreviewMesh.material = this.primaryPreviewMat;
    this.primaryPreviewBuffer.update(previewStroke, preset);
    this.primaryPreviewMesh.visible = true;

    const mirror = this.tools.getMirror();
    if (mirror.enabled) {
      const mirrored = createMirroredStroke(previewStroke, mirror, '__preview-mirror__');
      this.mirrorPreviewMat = this.syncMaterialInstance(
        this.mirrorPreviewMat,
        mirrored.material,
        preset.grainTextureId,
        preset.customTipDataUrl,
        hasBrushColorDynamics(mirrored.material, preset),
        preset.shaderFx,
        preset.shaderSpeed,
      );
      this.mirrorPreviewMesh.material = this.mirrorPreviewMat;
      this.mirrorPreviewBuffer.update(mirrored, preset);
      this.mirrorPreviewMesh.visible = true;
    } else {
      this.mirrorPreviewMesh.visible = false;
      this.mirrorPreviewBuffer.reset();
    }

    const radial = this.tools.getRadialSymmetry();
    if (radial.enabled && radial.count >= 3 && !stroke.canvasId) {
      const copies = createRadialSymmetryStrokes(previewStroke, radial);
      this.radialPreviewMat = this.syncMaterialInstance(
        this.radialPreviewMat,
        previewStroke.material,
        preset.grainTextureId,
        preset.customTipDataUrl,
        previewHasPointColor,
        preset.shaderFx,
        preset.shaderSpeed,
      );
      this.ensureRadialPreviewPool(copies.length);
      for (let i = 0; i < this.radialPreviewMeshes.length; i++) {
        if (i < copies.length) {
          this.radialPreviewMeshes[i].material = this.radialPreviewMat;
          this.radialPreviewBuffers[i].update(copies[i], preset);
          this.radialPreviewMeshes[i].visible = true;
        } else {
          this.radialPreviewMeshes[i].visible = false;
          this.radialPreviewBuffers[i].reset();
        }
      }
    } else {
      for (let i = 0; i < this.radialPreviewMeshes.length; i++) {
        this.radialPreviewMeshes[i].visible = false;
        this.radialPreviewBuffers[i].reset();
      }
    }
  }

  private hideStrokePreviews(): void {
    this.primaryPreviewMesh.visible = false;
    this.primaryPreviewBuffer.reset();
    this.mirrorPreviewMesh.visible = false;
    this.mirrorPreviewBuffer.reset();
    if (this.radialPreviewMeshes) {
      for (let i = 0; i < this.radialPreviewMeshes.length; i++) {
        this.radialPreviewMeshes[i].visible = false;
        this.radialPreviewBuffers[i].reset();
      }
    }
    if (this.snapIndicatorMesh) {
      this.snapIndicatorMesh.visible = false;
    }
    this.emitSnapPreviewIfChanged(null);
  }

  private emitSnapPreviewIfChanged(preview: SnapHoverPreview | null): void {
    const key = preview
      ? `${preview.kind}:${preview.strokeId}:${Math.round(preview.screenX)}:${Math.round(preview.screenY)}:${preview.pointerType}:${preview.isDrawing ? 1 : 0}`
      : '';
    if (key === this.lastSnapPreviewKey) return;
    this.lastSnapPreviewKey = key;
    this.events.emit('snapPreview', preview);
  }

  private collectAccessibleSnapStrokes(activeCanvasId: string | null): ScreenSpaceSnapStroke[] {
    const result: ScreenSpaceSnapStroke[] = [];
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const matrixCache = new Map<string, THREE.Matrix4 | null>();

    for (const stroke of this.strokes.values()) {
      if (stroke.points.length === 0) continue;
      if (activeCanvasId !== null && stroke.canvasId !== activeCanvasId) continue;
      const mesh = this.strokeMeshes.get(stroke.id);
      if (!mesh || !mesh.visible) continue;
      if (!evaluateFrameVisibility(stroke.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId ?? null,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) continue;

      let canvasMatrixWorld: THREE.Matrix4 | null = null;
      if (stroke.canvasId) {
        if (matrixCache.has(stroke.canvasId)) {
          canvasMatrixWorld = matrixCache.get(stroke.canvasId) ?? null;
        } else {
          const group = this.canvases.getCanvasGroup(stroke.canvasId);
          if (group) {
            group.updateMatrixWorld(true);
            canvasMatrixWorld = group.matrixWorld;
          }
          matrixCache.set(stroke.canvasId, canvasMatrixWorld);
        }
      }

      result.push({
        id: stroke.id,
        points: stroke.points,
        canvasMatrixWorld,
        sameActiveCanvas: activeCanvasId !== null && stroke.canvasId === activeCanvasId,
      });
    }
    return result;
  }

  private resolveScreenSpaceSnap(
    clientX: number,
    clientY: number,
    pointerType: SnapPointerKind,
    activeCanvasId: string | null,
    excludeStrokeId: string | null,
    options?: {
      forceSearchAll?: boolean;
      radiusOverridePx?: number;
      ignoreNearScreenPoint?: { x: number; y: number; minDistancePx: number } | null;
      isDrawing?: boolean;
    },
  ): ScreenSpaceSnapMatch | null {
    const forceSearchAll = options?.forceSearchAll ?? false;
    const snapCfg = this.smartSnap;
    if (!snapCfg || (!forceSearchAll && !snapCfg.enabled)) {
      return null;
    }
    const domEl = this.renderer?.domElement;
    if (!domEl || typeof domEl.getBoundingClientRect !== 'function') {
      return null;
    }
    const rect = domEl.getBoundingClientRect();
    const viewportWidth = rect.width > 0 ? rect.width : this.container?.clientWidth || 1280;
    const viewportHeight = rect.height > 0 ? rect.height : this.container?.clientHeight || 720;
    const pointerX = clientX - rect.left;
    const pointerY = clientY - rect.top;

    let activeCanvasInvMatrix: THREE.Matrix4 | null = null;
    if (activeCanvasId !== null) {
      const group = this.canvases.getCanvasGroup(activeCanvasId);
      if (group) {
        group.updateMatrixWorld(true);
        if (Math.abs(group.matrixWorld.determinant()) > 1e-12) {
          activeCanvasInvMatrix = new THREE.Matrix4().copy(group.matrixWorld).invert();
        }
      }
    }

    const strokes = this.collectAccessibleSnapStrokes(activeCanvasId);
    const match = findScreenSpaceStrokeSnap({
      pointerX,
      pointerY,
      viewportWidth,
      viewportHeight,
      camera: this.cameraRig.camera,
      pointerType,
      config: this.smartSnap,
      strokes,
      activeCanvasInvMatrix,
      excludeStrokeId,
      radiusOverridePx: options?.radiusOverridePx,
      forceSearchAll,
      ignoreNearScreenPoint: options?.ignoreNearScreenPoint ?? null,
    });

    if (match) {
      this.positionZoomInvariantSnapRing(match.worldPos, match.kind);
      this.emitSnapPreviewIfChanged({
        screenX: match.screenX,
        screenY: match.screenY,
        worldPos: cloneVec3(match.worldPos),
        localPos: cloneVec3(match.localPos),
        distancePx: match.distancePx,
        kind: match.kind,
        strokeId: match.strokeId,
        pointerType,
        isDrawing: Boolean(options?.isDrawing),
      });
      return match;
    }

    if (this.snapIndicatorMesh) {
      this.snapIndicatorMesh.visible = false;
    }
    this.emitSnapPreviewIfChanged(null);
    return null;
  }

  private positionZoomInvariantSnapRing(worldPos: Vec3, kind: 'endpoint' | 'on-stroke'): void {
    if (!this.snapIndicatorMesh || !this.snapIndicatorMat) return;
    this.snapIndicatorMesh.position.set(worldPos[0], worldPos[1], worldPos[2]);
    this.snapIndicatorMesh.quaternion.copy(this.cameraRig.camera.quaternion);
    const dist = this.cameraRig.camera.position.distanceTo(this.snapIndicatorMesh.position);
    const scale = Math.max(0.25, Math.min(8, dist * 0.14));
    this.snapIndicatorMesh.scale.setScalar(scale);
    this.snapIndicatorMat.color.setHex(kind === 'endpoint' ? 0x10b981 : 0x2563eb);
    this.snapIndicatorMesh.visible = true;
  }

  private updateDepthAnchorRingOverlay(): void {
    if (!this.depthAnchorRingMesh) return;
    const locked =
      this.depthAnchor?.mode === 'locked' && this.depthAnchor.lockedPoint !== null;
    const activeCanvas = this.canvases.getActiveCanvasId() !== null;
    const show = locked && !activeCanvas;
    this.depthAnchorRingMesh.visible = show;
    if (!show || !this.depthAnchor.lockedPoint) return;

    const [x, y, z] = this.depthAnchor.lockedPoint;
    this.depthAnchorRingMesh.position.set(x, y, z);
    this.depthAnchorRingMesh.quaternion.copy(this.cameraRig.camera.quaternion);
    const dist = this.cameraRig.camera.position.distanceTo(this.depthAnchorRingMesh.position);
    const scale = Math.max(0.25, Math.min(10, dist * 0.13));
    this.depthAnchorRingMesh.scale.setScalar(scale);
  }

  private resolvePreferredStrokeDepthPoint(): { point: Vec3; label: string } | null {
    const selected = this.tools.getSelection();
    if (selected.length > 0) {
      const s = this.strokes.get(selected[selected.length - 1]);
      if (s) {
        const group = s.canvasId ? this.canvases.getCanvasGroup(s.canvasId) : null;
        group?.updateMatrixWorld(true);
        const pt = computeStrokeAnchorWorldPoint(s, group?.matrixWorld ?? null);
        if (pt) return { point: pt, label: 'Selected Stroke' };
      }
    }

    if (this.lastCommittedStrokeId) {
      const last = this.strokes.get(this.lastCommittedStrokeId);
      if (last) {
        const group = last.canvasId ? this.canvases.getCanvasGroup(last.canvasId) : null;
        group?.updateMatrixWorld(true);
        const pt = computeStrokeAnchorWorldPoint(last, group?.matrixWorld ?? null);
        if (pt) return { point: pt, label: 'Last Stroke' };
      }
    }

    // Fallback to the most recently added visible stroke in the scene
    let fallbackStroke: StrokeData | null = null;
    for (const s of this.strokes.values()) {
      const mesh = this.strokeMeshes.get(s.id);
      if (mesh && mesh.visible && s.points.length > 0) {
        fallbackStroke = s;
      }
    }
    if (fallbackStroke) {
      const group = fallbackStroke.canvasId
        ? this.canvases.getCanvasGroup(fallbackStroke.canvasId)
        : null;
      group?.updateMatrixWorld(true);
      const pt = computeStrokeAnchorWorldPoint(fallbackStroke, group?.matrixWorld ?? null);
      if (pt) return { point: pt, label: 'Latest Stroke' };
    }
    return null;
  }

  private ensureRadialPreviewPool(count: number): void {
    while (this.radialPreviewMeshes.length < count) {
      const buffer = new DynamicStrokeBuffer();
      const mesh = new THREE.Mesh(buffer.geometry, this.radialPreviewMat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.radialPreviewBuffers.push(buffer);
      this.radialPreviewMeshes.push(mesh);
      this.overlaysRoot.add(mesh);
    }
  }

  private resolveEndpointSnap(
    pos: Vec3,
    canvasId: string | null,
    excludeStrokeId: string | null,
  ): Vec3 | null {
    if (!this.snapToEndpoint) {
      if (this.snapIndicatorMesh) this.snapIndicatorMesh.visible = false;
      return null;
    }

    const threshold = Math.max(0.18, this.brushSize * 2.5);
    let bestDistSq = threshold * threshold;
    let bestPos: Vec3 | null = null;
    let bestWorldPos: Vec3 | null = null;
    const tmpWorld = new THREE.Vector3();

    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const activeCanvasGroup = canvasId ? this.canvases.getCanvasGroup(canvasId) : undefined;
    if (activeCanvasGroup) activeCanvasGroup.updateMatrixWorld(true);

    for (const stroke of this.strokes.values()) {
      if (stroke.id === excludeStrokeId || stroke.points.length === 0) continue;
      if (canvasId !== null && stroke.canvasId !== canvasId) continue;
      const mesh = this.strokeMeshes.get(stroke.id);
      if (!mesh || !mesh.visible) continue;
      if (!evaluateFrameVisibility(stroke.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: stroke.groupId,
        canvasId: stroke.canvasId ?? null,
        canvasLayerId: stroke.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) continue;

      const candidateCanvasGroup =
        canvasId === null && stroke.canvasId
          ? this.canvases.getCanvasGroup(stroke.canvasId)
          : undefined;
      if (candidateCanvasGroup) candidateCanvasGroup.updateMatrixWorld(true);

      const endpoints: Vec3[] =
        stroke.points.length === 1
          ? [stroke.points[0].position]
          : [stroke.points[0].position, stroke.points[stroke.points.length - 1].position];

      for (const ep of endpoints) {
        let comparePos: Vec3 = ep;
        let worldPos: Vec3 = ep;
        if (candidateCanvasGroup) {
          tmpWorld.set(ep[0], ep[1], ep[2]).applyMatrix4(candidateCanvasGroup.matrixWorld);
          comparePos = [tmpWorld.x, tmpWorld.y, tmpWorld.z];
          worldPos = comparePos;
        } else if (activeCanvasGroup) {
          tmpWorld.set(ep[0], ep[1], ep[2]).applyMatrix4(activeCanvasGroup.matrixWorld);
          worldPos = [tmpWorld.x, tmpWorld.y, tmpWorld.z];
        }

        const dx = comparePos[0] - pos[0];
        const dy = comparePos[1] - pos[1];
        const dz = comparePos[2] - pos[2];
        const dSq = dx * dx + dy * dy + dz * dz;
        if (dSq <= bestDistSq) {
          bestDistSq = dSq;
          bestPos = comparePos;
          bestWorldPos = worldPos;
        }
      }
    }

    if (bestPos && bestWorldPos) {
      this.snapIndicatorMesh.position.set(bestWorldPos[0], bestWorldPos[1], bestWorldPos[2]);
      this.snapIndicatorMesh.quaternion.copy(this.cameraRig.camera.quaternion);
      this.snapIndicatorMesh.visible = true;
      return cloneVec3(bestPos);
    }

    this.snapIndicatorMesh.visible = false;
    return null;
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

      if (this.selectedLightId != null && this.lights) {
        const light = this.lights.getLight(this.selectedLightId);
        this.gizmoDragCanvasStart = null;
        this.gizmoDragGuideStart = null;
        this.gizmoDragLightStart = light
          ? {
              id: light.id,
              beforePos: cloneVec3(light.position),
              ...(light.target ? { beforeTarget: cloneVec3(light.target) } : {}),
            }
          : null;
      } else if (this.selectedCanvasId != null && this.canvases) {
        const canvas = this.canvases.getCanvas(this.selectedCanvasId);
        this.gizmoDragLightStart = null;
        this.gizmoDragGuideStart = null;
        this.gizmoDragCanvasStart = canvas
          ? {
              id: canvas.id,
              before: {
                position: cloneVec3(canvas.position),
                rotation: cloneVec3(canvas.rotation),
                scale: cloneVec3(canvas.scale),
              },
            }
          : null;
      } else if (this.selectedGuideId !== null) {
        const guide = this.guides.getGuide(this.selectedGuideId);
        this.gizmoDragLightStart = null;
        this.gizmoDragCanvasStart = null;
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
        this.gizmoDragLightStart = null;
        this.gizmoDragCanvasStart = null;
        this.gizmoDragGuideStart = null;
        this.tools.beginTransformSession();
      }
      return;
    }

    if (!this.gizmoDragging) return;
    this.gizmoDragging = false;
    this.input.setExternalDragActive(false);

    if (this.gizmoDragLightStart) {
      const { id, beforePos, beforeTarget } = this.gizmoDragLightStart;
      this.gizmoDragLightStart = null;
      this.commitLightTransformSession(id, beforePos, beforeTarget);
    } else if (this.gizmoDragCanvasStart) {
      const { id, before } = this.gizmoDragCanvasStart;
      this.gizmoDragCanvasStart = null;
      this.commitCanvasTransformSession(id, before);
    } else if (this.gizmoDragGuideStart) {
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

    if (this.gizmoDragLightStart) {
      const { id, beforePos, beforeTarget } = this.gizmoDragLightStart;
      if (this.transformMode === 'move') {
        const nextPos: Vec3 = [
          beforePos[0] + delta[0],
          beforePos[1] + delta[1],
          beforePos[2] + delta[2],
        ];
        const nextTarget: Vec3 | undefined = beforeTarget
          ? [
              beforeTarget[0] + delta[0],
              beforeTarget[1] + delta[1],
              beforeTarget[2] + delta[2],
            ]
          : undefined;
        this.lights.transformLight(id, nextPos, nextTarget);
      } else if (this.transformMode === 'rotate' && deltaQuat && beforeTarget) {
        const aim = new THREE.Vector3(
          beforeTarget[0] - beforePos[0],
          beforeTarget[1] - beforePos[1],
          beforeTarget[2] - beforePos[2],
        ).applyQuaternion(deltaQuat);
        this.lights.transformLight(id, beforePos, [
          beforePos[0] + aim.x,
          beforePos[1] + aim.y,
          beforePos[2] + aim.z,
        ]);
      }
      this.updateSelectionOverlay();
      return;
    }

    if (this.gizmoDragCanvasStart) {
      const { id, before } = this.gizmoDragCanvasStart;
      if (this.transformMode === 'move') {
        this.canvases.transformCanvas(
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
        this.canvases.transformCanvas(
          id,
          before.position,
          [_euler.x, _euler.y, _euler.z],
          before.scale,
        );
      } else {
        this.canvases.transformCanvas(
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

  private commitCanvasTransformSession(
    id: string,
    before: ActiveTransformTargetSession['before'],
  ): boolean {
    const current = this.canvases.getCanvas(id);
    if (!current) return false;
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
        label: `Transform Canvas (${this.transformMode})`,
        execute: () => {
          this.canvases.transformCanvas(id, after.position, after.rotation, after.scale);
          this.updateSelectionOverlay();
        },
        undo: () => {
          this.canvases.transformCanvas(id, before.position, before.rotation, before.scale);
          this.updateSelectionOverlay();
        },
      });
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
    return changed;
  }

  private commitGuideTransformSession(
    id: string,
    before: ActiveTransformTargetSession['before'],
  ): boolean {
    const current = this.guides.getGuide(id);
    if (!current) return false;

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
      this.updateSelectionOverlay();
      this.emitSnapshot();
      this.events.emit('mutated', undefined);
    }
    return changed;
  }

  private handleWindowBlur(): void {
    if (this.disposed) return;
    this.cancelSelectDrag();
    this.finalizeLiquifySession(false);
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.visible = false;
    }
    if (this.cancelActiveGizmoDrag()) {
      this.updateSelectionOverlay();
    }
  }

  private handleCanvasPointerCancel(): void {
    if (this.disposed) return;
    if (this.suppressActiveDrawUntilEnd) {
      this.suppressActiveDrawUntilEnd = false;
      return;
    }
    this.cancelSelectDrag();
    this.finalizeLiquifySession(false);
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.visible = false;
    }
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

    if (this.gizmoDragLightStart) {
      const { id, beforePos, beforeTarget } = this.gizmoDragLightStart;
      this.gizmoDragLightStart = null;
      if (this.lights?.getLight(id)) {
        this.lights.transformLight(id, beforePos, beforeTarget);
      }
    } else if (this.gizmoDragCanvasStart) {
      const { id, before } = this.gizmoDragCanvasStart;
      this.gizmoDragCanvasStart = null;
      if (this.canvases.getCanvas(id)) {
        this.canvases.transformCanvas(id, before.position, before.rotation, before.scale);
      }
    } else if (this.gizmoDragGuideStart) {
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
    if (this.activeLightTransform) {
      const { id, beforePos, beforeTarget } = this.activeLightTransform;
      this.activeLightTransform = null;
      if (this.lights?.getLight(id)) {
        this.lights.transformLight(id, beforePos, beforeTarget);
      }
    }
    if (this.activeCanvasTransform) {
      const { id, before } = this.activeCanvasTransform;
      this.activeCanvasTransform = null;
      if (this.canvases.getCanvas(id)) {
        this.canvases.transformCanvas(id, before.position, before.rotation, before.scale);
      }
    }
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

  private resolveDrawingAnchor(
    ray: THREE.Ray,
    startSnapWorldPos?: Vec3 | null,
  ): THREE.Vector3 {
    const fallback = this.cameraRig.getTarget();
    if (this.guides.getActiveGuideId() !== null) {
      return fallback;
    }

    // Priority 1: When Smart 3D Snap locked onto a stroke/endpoint, anchor the plane to that exact 3D point.
    if (startSnapWorldPos && this.smartSnap?.autoAnchorDepth) {
      return new THREE.Vector3(
        startSnapWorldPos[0],
        startSnapWorldPos[1],
        startSnapWorldPos[2],
      );
    }

    // Priority 2: Explicit Depth Lock keeps View / XY / YZ anchored at the locked 3D coordinate across any orbit/zoom.
    if (this.depthAnchor?.mode === 'locked' && this.depthAnchor.lockedPoint) {
      return new THREE.Vector3(
        this.depthAnchor.lockedPoint[0],
        this.depthAnchor.lockedPoint[1],
        this.depthAnchor.lockedPoint[2],
      );
    }

    if (
      this.guides.getDefaultPlaneMode() !== 'view' ||
      this.depthAnchor?.mode === 'view'
    ) {
      return fallback;
    }
    // In Auto 3D View mode, starting a stroke/fill directly on an existing 3D stroke or fill
    // anchors the camera-facing plane at that exact 3D depth so users can build across X/Y/Z seamlessly.
    const strokeHit = this.pickAccessibleStrokeMesh(ray);
    const fillHit = this.pickAccessibleFillMesh(ray);
    if (strokeHit && fillHit) {
      return (strokeHit.distance <= fillHit.distance ? strokeHit.point : fillHit.point).clone();
    }
    if (strokeHit) return strokeHit.point.clone();
    if (fillHit) return fillHit.point.clone();
    return fallback;
  }

  private updateAxisPlaneOverlay(): void {
    if (!this.activeAxisPlaneGrid) return;
    const mode = this.guides.getDefaultPlaneMode();
    const show =
      this.guides.getActiveGuideId() === null &&
      this.canvases.getActiveCanvasId() === null &&
      (mode === 'xy' || mode === 'yz');
    this.activeAxisPlaneGrid.visible = show;
    if (!show) return;

    if (this.depthAnchor?.mode === 'locked' && this.depthAnchor.lockedPoint) {
      this.activeAxisPlaneGrid.position.set(
        this.depthAnchor.lockedPoint[0],
        this.depthAnchor.lockedPoint[1],
        this.depthAnchor.lockedPoint[2],
      );
    } else {
      const target = this.cameraRig.getTarget();
      this.activeAxisPlaneGrid.position.copy(target);
    }
    if (mode === 'xy') {
      this.activeAxisPlaneGrid.rotation.set(Math.PI / 2, 0, 0);
    } else {
      this.activeAxisPlaneGrid.rotation.set(0, 0, Math.PI / 2);
    }
  }

  private cancelTransientDrawings(): void {
    if (this.paintingPixels) {
      this.planeLayers.finish(this.canvases, false);
      this.pixelBrush.end()?.undo();
      this.paintingPixels = false;
    }
    if (this.penDraft) this.clearCurveHandlesOverlay();
    this.penDraft = null;
    this.penDragStart = null;
    this.studioSample = null;
    const hadActiveStroke = this.activeStroke !== null;
    this.cancelSelectDrag();
    this.activeStroke = null;
    this.activeStrokeStartedOnGuideId = null;
    this.activeStrokeCanvasId = null;
    this.activeStrokePlaneAnchor = null;
    this.prevDrawSample = null;
    this.shapeStartHit = null;
    this.shapeCurrentHit = null;
    this.shapeCanvasId = null;
    this.shapeCanvasLayerId = null;
    this.shapePlaneAnchor = null;
    this.fillStartSurface = null;
    this.fillWorldPoints = [];
    this.fillStartClient = null;
    this.fillIsDragging = false;
    this.fillStartRay = null;
    this.activeGuideCurve = [];
    this.guidePreviewLine.visible = false;
    this.guidePreviewGeo.setDrawRange(0, 0);
    this.hideStrokePreviews();
    this.hideFillPreview();
    if (hadActiveStroke && !this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabLiveStroke', null);
      this.emitCollabCursorMove();
    }
  }

  private addStrokeInternal(stroke: StrokeData): void {
    this.removeStrokeInternal(stroke.id, false);
    const cloned = cloneStroke(stroke);
    this.strokes.set(cloned.id, cloned);

    const preset = getBrushPreset(cloned.brushId);
    const geometry = buildStrokeGeometry(cloned, preset);
    const material = this.materialFactory.createMaterial(
      cloned.material,
      preset.grainTextureId,
      preset.customTipDataUrl,
      true,
      Boolean(geometry.userData.guratHasPointColor),
      preset.shaderFx,
      preset.shaderSpeed,
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = cloned.id;
    mesh.userData.strokeId = cloned.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const canvasGroup = cloned.canvasId ? this.canvases.getCanvasGroup(cloned.canvasId) : undefined;
    if (canvasGroup && cloned.canvasId) {
      mesh.position.z = this.canvases.getLayerZOffset(
        cloned.canvasId,
        cloned.canvasLayerId ?? '',
        false,
      );
      canvasGroup.add(mesh);
    } else {
      mesh.position.z = 0;
      this.strokesRoot.add(mesh);
    }

    this.strokeMeshes.set(cloned.id, mesh);
    if (cloned.pixelPaint) this.pixelBrush.restore(mesh, cloned.pixelPaint);
    this.applyRenderStateToMesh(
      mesh,
      cloned.groupId,
      cloned.canvasId ?? null,
      cloned.canvasLayerId ?? null,
      cloned.material.opacity,
      false,
      cloned.frameIndex,
      {
        isMaskStroke: cloned.isMaskStroke,
        alphaLocked: cloned.alphaLocked,
        isFill: false,
      },
    );
    this.syncModifiersForStroke(cloned.id, false);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabStrokeUpsert', cloneStroke(cloned));
    }
  }

  private removeStrokeInternal(id: string, emitCollab = true): void {
    const hadStroke = this.strokes.has(id);
    this.strokes.delete(id);
    this.boiledStrokeTicks?.delete(id);
    this.removeOutlineMesh(id);
    const mesh = this.strokeMeshes.get(id);
    if (mesh) {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) this.materialFactory.releaseMaterial(m);
      } else {
        this.materialFactory.releaseMaterial(mat);
      }
      this.strokeMeshes.delete(id);
    }
    if (emitCollab && hadStroke && !this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabStrokeDelete', id);
    }
  }

  private replaceStrokeInternal(stroke: StrokeData): void {
    const existingMesh = this.strokeMeshes.get(stroke.id);
    if (!existingMesh) {
      this.addStrokeInternal(stroke);
      return;
    }

    const cloned = cloneStroke(stroke);
    this.strokes.set(cloned.id, cloned);
    this.boiledStrokeTicks?.delete(cloned.id);

    const preset = getBrushPreset(cloned.brushId);
    const nextGeo = buildStrokeGeometry(cloned, preset);
    existingMesh.geometry.dispose();
    existingMesh.geometry = nextGeo;
    existingMesh.renderOrder = -1;

    const currentMat = existingMesh.material as THREE.Material;
    existingMesh.material = this.syncMaterialInstance(
      currentMat,
      cloned.material,
      preset.grainTextureId,
      preset.customTipDataUrl,
      Boolean(nextGeo.userData.guratHasPointColor),
      preset.shaderFx,
      preset.shaderSpeed,
    );

    this.pixelBrush?.restore(existingMesh, cloned.pixelPaint);
    const targetParent =
      (cloned.canvasId ? this.canvases.getCanvasGroup(cloned.canvasId) : undefined) ??
      this.strokesRoot;
    if (existingMesh.parent !== targetParent) {
      existingMesh.parent?.remove(existingMesh);
      targetParent.add(existingMesh);
    }
    existingMesh.position.z =
      cloned.canvasId && targetParent !== this.strokesRoot
        ? this.canvases.getLayerZOffset(cloned.canvasId, cloned.canvasLayerId ?? '', false)
        : 0;
    this.applyRenderStateToMesh(
      existingMesh,
      cloned.groupId,
      cloned.canvasId ?? null,
      cloned.canvasLayerId ?? null,
      cloned.material.opacity,
      false,
      cloned.frameIndex,
      {
        isMaskStroke: cloned.isMaskStroke,
        alphaLocked: cloned.alphaLocked,
        isFill: false,
      },
    );
    this.syncModifiersForStroke(cloned.id, true);
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabStrokeUpsert', cloneStroke(cloned));
    }
  }

  private addFillInternal(fill: FillPolygonData): void {
    this.removeFillInternal(fill.id, false);
    const cloned = cloneFill(fill);
    this.fills.set(cloned.id, cloned);

    const geometry = buildFillGeometry(cloned);
    const material = this.materialFactory.createFillMaterial(
      cloned.material,
      cloned.texture?.imageDataUrl,
      cloned.texture ? cloned.texture.fit !== 'stretch' : true,
    );
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = cloned.id;
    mesh.userData.fillId = cloned.id;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.renderOrder = -1;

    const canvasGroup = cloned.canvasId ? this.canvases.getCanvasGroup(cloned.canvasId) : undefined;
    if (canvasGroup && cloned.canvasId) {
      mesh.position.z = this.canvases.getLayerZOffset(
        cloned.canvasId,
        cloned.canvasLayerId ?? '',
        true,
      );
      canvasGroup.add(mesh);
    } else {
      mesh.position.z = 0;
      this.fillsRoot.add(mesh);
    }

    this.fillMeshes.set(cloned.id, mesh);
    this.applyRenderStateToMesh(
      mesh,
      cloned.groupId,
      cloned.canvasId,
      cloned.canvasLayerId,
      cloned.material.opacity,
      false,
      cloned.frameIndex,
      { isFill: true },
    );
    this.syncCoplanarFillLayering();
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabFillUpsert', cloneFill(cloned));
    }
  }

  private removeFillInternal(id: string, emitCollab = true): void {
    const hadFill = this.fills.has(id);
    this.fills.delete(id);
    const mesh = this.fillMeshes.get(id);
    if (mesh) {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) this.materialFactory.releaseMaterial(m);
      } else {
        this.materialFactory.releaseMaterial(mat);
      }
      this.fillMeshes.delete(id);
      this.syncCoplanarFillLayering();
    }
    if (emitCollab && hadFill && !this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabFillDelete', id);
    }
  }

  private replaceFillInternal(fill: FillPolygonData): void {
    const existingMesh = this.fillMeshes.get(fill.id);
    if (!existingMesh) {
      this.addFillInternal(fill);
      return;
    }

    const cloned = cloneFill(fill);
    this.fills.set(cloned.id, cloned);

    const nextGeo = buildFillGeometry(cloned);
    existingMesh.geometry.dispose();
    existingMesh.geometry = nextGeo;
    existingMesh.renderOrder = -1;

    const currentMat = existingMesh.material as THREE.Material;
    const nextTexUrl = cloned.texture?.imageDataUrl;
    const nextTexRepeat = cloned.texture ? cloned.texture.fit !== 'stretch' : undefined;
    if (
      currentMat.userData.guratMode !== cloned.material.mode ||
      currentMat.userData.guratFillTextureUrl !== nextTexUrl ||
      currentMat.userData.guratFillTextureRepeat !== nextTexRepeat
    ) {
      const nextMat = this.materialFactory.createFillMaterial(
        cloned.material,
        nextTexUrl,
        nextTexRepeat ?? true,
      );
      this.materialFactory.releaseMaterial(currentMat);
      existingMesh.material = nextMat;
    } else {
      const effectiveMatConfig = nextTexUrl
        ? { ...cloned.material, color: '#ffffff' }
        : cloned.material;
      this.materialFactory.updateMaterial(currentMat, effectiveMatConfig);
    }

    const targetParent =
      (cloned.canvasId ? this.canvases.getCanvasGroup(cloned.canvasId) : undefined) ??
      this.fillsRoot;
    if (existingMesh.parent !== targetParent) {
      existingMesh.parent?.remove(existingMesh);
      targetParent.add(existingMesh);
    }
    existingMesh.position.z =
      cloned.canvasId && targetParent !== this.fillsRoot
        ? this.canvases.getLayerZOffset(cloned.canvasId, cloned.canvasLayerId ?? '', true)
        : 0;
    this.applyRenderStateToMesh(
      existingMesh,
      cloned.groupId,
      cloned.canvasId,
      cloned.canvasLayerId,
      cloned.material.opacity,
      false,
      cloned.frameIndex,
      { isFill: true },
    );
    this.syncCoplanarFillLayering();
    if (!this.isApplyingRemoteOp && !this.isHydratingProject) {
      this.events.emit('collabFillUpsert', cloneFill(cloned));
    }
  }

  private syncCoplanarFillLayering(): void {
    if (!this.fills || !this.fillMeshes || this.fills.size === 0) return;
    const groupOrder = new Map<string, number>();
    if (this.stage && typeof this.stage.getGroups === 'function') {
      const groups = this.stage.getGroups();
      for (let i = 0; i < groups.length; i++) {
        groupOrder.set(groups[i].id, i);
      }
    }
    const placements = computeCoplanarFillLayerMap(this.fills.values(), groupOrder);
    for (const [id, placement] of placements) {
      const mesh = this.fillMeshes.get(id);
      if (!mesh) continue;
      mesh.position.set(
        placement.normalOffset[0],
        placement.normalOffset[1],
        placement.normalOffset[2],
      );
      mesh.renderOrder = placement.renderOrder;
      const mat = mesh.material;
      if (!Array.isArray(mat) && mat) {
        mat.polygonOffset = true;
        mat.polygonOffsetFactor = placement.polygonOffsetFactor;
        mat.polygonOffsetUnits = placement.polygonOffsetUnits;
      }
    }
  }

  private reparentAllCanvasArtwork(): void {
    for (const [id, mesh] of this.strokeMeshes) {
      const stroke = this.strokes.get(id);
      if (!stroke) continue;
      const targetParent =
        (stroke.canvasId ? this.canvases.getCanvasGroup(stroke.canvasId) : undefined) ??
        this.strokesRoot;
      if (mesh.parent !== targetParent) {
        mesh.parent?.remove(mesh);
        targetParent.add(mesh);
      }
      const outlineMesh = this.outlineMeshes?.get(id);
      if (outlineMesh && outlineMesh.parent !== targetParent) {
        outlineMesh.parent?.remove(outlineMesh);
        targetParent.add(outlineMesh);
      }
    }
    for (const [id, mesh] of this.fillMeshes) {
      const fill = this.fills.get(id);
      if (!fill) continue;
      const targetParent =
        (fill.canvasId ? this.canvases.getCanvasGroup(fill.canvasId) : undefined) ??
        this.fillsRoot;
      if (mesh.parent !== targetParent) {
        mesh.parent?.remove(mesh);
        targetParent.add(mesh);
      }
    }
  }

  private applyRenderStateToMesh(
    mesh: THREE.Mesh,
    groupId: string,
    canvasId: string | null,
    canvasLayerId: string | null,
    baseOpacity: number,
    forExport: boolean,
    frameIndex?: number,
    strokeFlags?: { isMaskStroke?: boolean; alphaLocked?: boolean; isFill?: boolean },
  ): void {
    const state = this.canvases.evaluateEffectiveRenderState({
      groupId,
      canvasId,
      canvasLayerId,
      stage: this.stage,
      contextFadeEnabled: this.stage.getEnvironment().contextFadeEnabled,
      forExport,
    });
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const frameVis = evaluateFrameVisibility(frameIndex, animConfig, forExport);
    const trackPose = evaluateMotionTrackAtFrame(
      animConfig.tracks?.[groupId],
      animConfig.currentFrame,
    );

    const comp =
      canvasId && canvasLayerId && typeof this.canvases.resolveLayerCompositing === 'function'
        ? this.canvases.resolveLayerCompositing(canvasId, canvasLayerId)
        : null;

    const isMaskStroke = Boolean(strokeFlags?.isMaskStroke);
    const isAlphaLockedStroke = Boolean(strokeFlags?.alphaLocked);
    const isFill = Boolean(strokeFlags?.isFill);

    // Mask strokes only activate stencil masking when layer.maskEnabled is ON!
    const maskVisible = isMaskStroke ? Boolean(comp?.maskEnabled) : true;
    mesh.visible = state.visible && frameVis.visible && trackPose.visible && maskVisible;

    let layerCompositing: LayerCompositingModifiers | undefined;
    if (comp) {
      const baseOrder = 10 + comp.layerIndex * 10;
      if (isMaskStroke) {
        mesh.renderOrder = baseOrder;
        layerCompositing = {
          blendMode: 'normal',
          stencilRole: 'write-mask',
          stencilRef: 0x80,
        };
      } else if (isAlphaLockedStroke && comp.writesBaseStencilRef !== null) {
        mesh.renderOrder = baseOrder + 5;
        layerCompositing = {
          blendMode: comp.blendMode,
          stencilRole: 'clip-to-base',
          stencilRef: comp.writesBaseStencilRef,
        };
      } else if (comp.clipToBelow && comp.clipTargetStencilRef !== null) {
        mesh.renderOrder = baseOrder + (isFill ? 2 : 3);
        layerCompositing = {
          blendMode: comp.blendMode,
          stencilRole: 'clip-to-base',
          stencilRef: comp.clipTargetStencilRef,
        };
      } else if (comp.maskEnabled) {
        mesh.renderOrder = baseOrder + (isFill ? 2 : 3);
        layerCompositing = {
          blendMode: comp.blendMode,
          stencilRole: 'test-unmasked',
          stencilRef: 0x80,
        };
      } else if (comp.writesBaseStencilRef !== null) {
        mesh.renderOrder = baseOrder + (isFill ? 2 : 3);
        layerCompositing = {
          blendMode: comp.blendMode,
          stencilRole: 'write-base',
          stencilRef: comp.writesBaseStencilRef,
        };
      } else {
        mesh.renderOrder = baseOrder + (isFill ? 2 : 3);
        layerCompositing = {
          blendMode: comp.blendMode,
          stencilRole: 'none',
          stencilRef: 1,
        };
      }
    }

    const isOnion = frameVis.onionTint !== null;
    const effectiveOpacityMul = state.opacityMultiplier * frameVis.opacityMul * trackPose.opacity;
    const effectiveRefTinted = isOnion || state.refTinted;
    const tintColorOverride = isOnion ? frameVis.onionTint : null;
    const tintMixOverride = isOnion ? 0.65 : undefined;
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) {
        this.materialFactory.applyRenderModifiers(
          m,
          baseOpacity,
          effectiveOpacityMul,
          effectiveRefTinted,
          tintColorOverride,
          tintMixOverride,
          layerCompositing,
        );
      }
    } else {
      this.materialFactory.applyRenderModifiers(
        mat,
        baseOpacity,
        effectiveOpacityMul,
        effectiveRefTinted,
        tintColorOverride,
        tintMixOverride,
        layerCompositing,
      );
    }
  }

  private removeOutlineMesh(id: string): void {
    const existing = this.outlineMeshes?.get(id);
    if (!existing) return;
    existing.parent?.remove(existing);
    existing.geometry.dispose();
    if (Array.isArray(existing.material)) {
      for (const m of existing.material) m.dispose();
    } else {
      existing.material.dispose();
    }
    this.outlineMeshes.delete(id);
  }

  private syncModifiersForStroke(
    id: string,
    forceOutlineRebuild: boolean,
    timeSec?: number,
    forExport = false,
  ): void {
    const stroke = this.strokes.get(id);
    const mesh = this.strokeMeshes.get(id);
    if (!stroke || !mesh) {
      this.removeOutlineMesh(id);
      this.boiledStrokeTicks?.delete(id);
      return;
    }

    const group = this.stage.getGroup(stroke.groupId);
    const mod = group?.modifiers;
    const activeTime = timeSec ?? this.boilClockSec ?? 0;
    const boilActive = Boolean(mesh.visible && mod?.boilEnabled && mod.boilAmplitude > 0);
    let currentBoilTick = -1;
    let boiledPoints: StrokePoint[] | null = null;

    if (boilActive && mod && this.boiledStrokeTicks) {
      currentBoilTick = Math.floor(activeTime * mod.boilSpeed);
      if (this.boiledStrokeTicks.get(id) !== currentBoilTick) {
        boiledPoints = applyLineBoilToStrokePoints(
          stroke.points,
          stroke.id,
          activeTime,
          mod.boilAmplitude,
          mod.boilSpeed,
          Boolean(stroke.canvasId),
        );
        const preset = getBrushPreset(stroke.brushId);
        const nextGeo = buildStrokeGeometry({ ...stroke, points: boiledPoints }, preset);
        mesh.geometry.dispose();
        mesh.geometry = nextGeo;
        this.boiledStrokeTicks.set(id, currentBoilTick);
        forceOutlineRebuild = true;
      }
    } else if (this.boiledStrokeTicks?.has(id)) {
      const preset = getBrushPreset(stroke.brushId);
      const cleanGeo = buildStrokeGeometry(stroke, preset);
      mesh.geometry.dispose();
      mesh.geometry = cleanGeo;
      this.boiledStrokeTicks.delete(id);
      forceOutlineRebuild = true;
    }

    const indexCount = mesh.geometry.index
      ? mesh.geometry.index.count
      : (mesh.geometry.attributes.position?.count ?? 0);
    const buildOnCount =
      mod?.buildOnEnabled === true
        ? computeBuildOnDrawCount(indexCount, mod.buildOnProgress)
        : Infinity;
    mesh.geometry.setDrawRange(0, buildOnCount);

    if (!this.outlineMeshes) {
      return;
    }

    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const frameVis = evaluateFrameVisibility(stroke.frameIndex, animConfig, forExport);
    if (mod?.outlineEnabled) {
      let outlineMesh = this.outlineMeshes.get(id);
      if (!mesh.visible) {
        if (outlineMesh) {
          outlineMesh.visible = false;
        }
        return;
      }
      const needsGeoRebuild =
        forceOutlineRebuild ||
        !outlineMesh ||
        outlineMesh.userData.guratOutlineWidth !== mod.outlineWidth ||
        outlineMesh.userData.guratBoilTick !== currentBoilTick;

      if (needsGeoRebuild) {
        const preset = getBrushPreset(stroke.brushId);
        const outlinePoints =
          boilActive && mod
            ? (boiledPoints ??
              applyLineBoilToStrokePoints(
                stroke.points,
                stroke.id,
                activeTime,
                mod.boilAmplitude,
                mod.boilSpeed,
                Boolean(stroke.canvasId),
              ))
            : stroke.points;
        const sourceStroke = {
          ...stroke,
          size: stroke.size * mod.outlineWidth,
          points: outlinePoints,
        };
        const outlineGeo = buildStrokeGeometry(sourceStroke, preset);
        const isInvertedHull =
          preset.builder === 'tube' || preset.builder === 'volumetric-cluster';

        if (!outlineMesh) {
          const outlineMat = new THREE.MeshBasicMaterial({
            color: mod.outlineColor,
            side: isInvertedHull ? THREE.BackSide : THREE.DoubleSide,
            toneMapped: false,
            polygonOffset: !isInvertedHull,
            polygonOffsetFactor: 2,
            polygonOffsetUnits: 2,
          });
          outlineMesh = new THREE.Mesh(outlineGeo, outlineMat);
          outlineMesh.name = `${stroke.id}-outline`;
          outlineMesh.castShadow = false;
          outlineMesh.receiveShadow = false;
          this.outlineMeshes.set(id, outlineMesh);
        } else {
          outlineMesh.geometry.dispose();
          outlineMesh.geometry = outlineGeo;
          const outlineMat = outlineMesh.material as THREE.MeshBasicMaterial;
          outlineMat.color.set(mod.outlineColor);
          outlineMat.side = isInvertedHull ? THREE.BackSide : THREE.DoubleSide;
          outlineMat.polygonOffset = !isInvertedHull;
          outlineMat.needsUpdate = true;
        }
        outlineMesh.userData.guratOutlineWidth = mod.outlineWidth;
        outlineMesh.userData.guratBoilTick = currentBoilTick;
      } else if (outlineMesh) {
        const outlineMat = outlineMesh.material as THREE.MeshBasicMaterial;
        outlineMat.color.set(mod.outlineColor);
      }

      if (outlineMesh) {
        const targetParent = mesh.parent ?? this.strokesRoot;
        if (outlineMesh.parent !== targetParent) {
          outlineMesh.parent?.remove(outlineMesh);
          targetParent.add(outlineMesh);
        }
        outlineMesh.position.z = stroke.canvasId ? mesh.position.z - 0.0005 : 0;
        outlineMesh.renderOrder = mesh.renderOrder - 1;
        outlineMesh.visible = mesh.visible && frameVis.onionTint === null;
        const outlineIndexCount = outlineMesh.geometry.index
          ? outlineMesh.geometry.index.count
          : (outlineMesh.geometry.attributes.position?.count ?? 0);
        const outlineDrawCount =
          mod.buildOnEnabled === true
            ? computeBuildOnDrawCount(outlineIndexCount, mod.buildOnProgress)
            : Infinity;
        outlineMesh.geometry.setDrawRange(0, outlineDrawCount);
      }
    } else {
      this.removeOutlineMesh(id);
    }
  }

  private syncGroupModifiers(
    forceOutlineRebuild = false,
    timeSec?: number,
    forExport = false,
  ): void {
    for (const id of this.strokeMeshes.keys()) {
      this.syncModifiersForStroke(id, forceOutlineRebuild, timeSec, forExport);
    }
    if (this.outlineMeshes) {
      for (const id of Array.from(this.outlineMeshes.keys())) {
        if (!this.strokeMeshes.has(id)) {
          this.removeOutlineMesh(id);
        }
      }
    }
  }

  private updateLineBoil(dtSec: number): void {
    const groups = this.stage.getGroups();
    let hasActiveBoil = false;
    for (const group of groups) {
      if (
        this.stage.isGroupVisible(group.id) &&
        group.modifiers?.boilEnabled &&
        group.modifiers.boilAmplitude > 0
      ) {
        hasActiveBoil = true;
        break;
      }
    }
    if (!hasActiveBoil) {
      if (this.boiledStrokeTicks && this.boiledStrokeTicks.size > 0) {
        this.syncGroupModifiers(false);
      }
      return;
    }
    this.boilClockSec += dtSec;
    this.syncGroupModifiers(false, this.boilClockSec);
  }

  private computeMotionGroupCentroids(
    animConfig: AnimationConfig,
  ): Map<string, THREE.Vector3> {
    const centroids = new Map<string, THREE.Vector3>();
    if (!animConfig.tracks) return centroids;

    const boxes = new Map<string, THREE.Box3>();
    for (const [groupId, track] of Object.entries(animConfig.tracks)) {
      const pose = evaluateMotionTrackAtFrame(track, animConfig.currentFrame);
      if (pose.hasMotion) {
        boxes.set(groupId, new THREE.Box3());
      }
    }
    if (boxes.size === 0) return centroids;

    const pt = new THREE.Vector3();
    for (const stroke of this.strokes.values()) {
      const box = boxes.get(stroke.groupId);
      if (!box) continue;
      for (const p of stroke.points) {
        box.expandByPoint(pt.set(p.position[0], p.position[1], p.position[2]));
      }
    }
    for (const fill of this.fills.values()) {
      const box = boxes.get(fill.groupId);
      if (!box) continue;
      box.expandByPoint(pt.set(fill.planeOrigin[0], fill.planeOrigin[1], fill.planeOrigin[2]));
    }

    for (const [groupId, box] of boxes) {
      if (!box.isEmpty()) {
        centroids.set(groupId, box.getCenter(new THREE.Vector3()));
      } else {
        centroids.set(groupId, new THREE.Vector3(0, 0, 0));
      }
    }
    return centroids;
  }

  private applyMotionTransformToMesh(
    mesh: THREE.Object3D,
    pose: EvaluatedMotionPose,
    centroid: THREE.Vector3 | undefined,
    baseZOffset: number,
  ): void {
    if (!pose.hasMotion) {
      mesh.position.set(0, 0, baseZOffset);
      mesh.rotation.set(0, 0, 0);
      mesh.scale.set(1, 1, 1);
      return;
    }
    const cx = centroid?.x ?? 0;
    const cy = centroid?.y ?? 0;
    const cz = centroid?.z ?? 0;
    const sx = pose.scale[0];
    const sy = pose.scale[1];
    const sz = pose.scale[2];

    const euler = new THREE.Euler(pose.rotation[0], pose.rotation[1], pose.rotation[2], 'XYZ');
    const rotatedScaledCenter = new THREE.Vector3(cx * sx, cy * sy, cz * sz).applyEuler(euler);

    mesh.rotation.copy(euler);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(
      cx + pose.position[0] - rotatedScaledCenter.x,
      cy + pose.position[1] - rotatedScaledCenter.y,
      cz + pose.position[2] - rotatedScaledCenter.z + baseZOffset,
    );
  }

  private syncArtworkRenderStates(forExport = false): void {
    this.planeLayers?.sync(this.canvases);
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    const motionCentroids = this.computeMotionGroupCentroids(animConfig);
    for (const [id, mesh] of this.strokeMeshes) {
      const stroke = this.strokes.get(id);
      if (!stroke) {
        mesh.visible = false;
        const outline = this.outlineMeshes?.get(id);
        if (outline) outline.visible = false;
        continue;
      }
      const baseZ =
        stroke.canvasId && this.canvases.getCanvasGroup(stroke.canvasId)
          ? this.canvases.getLayerZOffset(stroke.canvasId, stroke.canvasLayerId ?? '', false)
          : 0;
      const trackPose = evaluateMotionTrackAtFrame(
        animConfig.tracks?.[stroke.groupId],
        animConfig.currentFrame,
      );
      this.applyMotionTransformToMesh(
        mesh,
        trackPose,
        motionCentroids.get(stroke.groupId),
        baseZ,
      );
      this.applyRenderStateToMesh(
        mesh,
        stroke.groupId,
        stroke.canvasId ?? null,
        stroke.canvasLayerId ?? null,
        stroke.material.opacity,
        forExport,
        stroke.frameIndex,
        {
          isMaskStroke: stroke.isMaskStroke,
          alphaLocked: stroke.alphaLocked,
          isFill: false,
        },
      );
      const outline = this.outlineMeshes?.get(id);
      if (outline) {
        const frameVis = evaluateFrameVisibility(stroke.frameIndex, animConfig, forExport);
        this.applyMotionTransformToMesh(
          outline,
          trackPose,
          motionCentroids.get(stroke.groupId),
          stroke.canvasId ? baseZ - 0.0005 : 0,
        );
        outline.visible = mesh.visible && frameVis.onionTint === null;
      }
    }
    for (const [id, mesh] of this.fillMeshes) {
      const fill = this.fills.get(id);
      if (!fill) {
        mesh.visible = false;
        continue;
      }
      const baseZ =
        fill.canvasId && this.canvases.getCanvasGroup(fill.canvasId)
          ? this.canvases.getLayerZOffset(fill.canvasId, fill.canvasLayerId ?? '', true)
          : 0;
      const trackPose = evaluateMotionTrackAtFrame(
        animConfig.tracks?.[fill.groupId],
        animConfig.currentFrame,
      );
      this.applyMotionTransformToMesh(
        mesh,
        trackPose,
        motionCentroids.get(fill.groupId),
        baseZ,
      );
      this.applyRenderStateToMesh(
        mesh,
        fill.groupId,
        fill.canvasId,
        fill.canvasLayerId,
        fill.material.opacity,
        forExport,
        fill.frameIndex,
        { isFill: true },
      );
    }
  }

  private syncMaterialInstance(
    current: THREE.Material,
    config: StrokeMaterialConfig,
    grainId: GrainTextureId,
    customTipDataUrl?: string,
    hasPointColor?: boolean,
    shaderFx?: BrushPreset['shaderFx'],
    shaderSpeed?: number,
  ): THREE.Material {
    const normalizedCustomTip =
      customTipDataUrl && isValidCustomTipDataUrl(customTipDataUrl)
        ? customTipDataUrl
        : undefined;
    if (
      current.userData.guratMode !== config.mode ||
      current.userData.guratGrainId !== grainId ||
      current.userData.guratCustomTipDataUrl !== normalizedCustomTip
    ) {
      const next = this.materialFactory.createMaterial(
        config,
        grainId,
        normalizedCustomTip,
        true,
        hasPointColor,
        shaderFx,
        shaderSpeed,
      );
      this.materialFactory.releaseMaterial(current);
      return next;
    }
    this.materialFactory.updateMaterial(
      current,
      config,
      hasPointColor,
      shaderFx ?? 'none',
      shaderSpeed ?? 1.0,
    );
    return current;
  }

  private hasAnimatedShaderStrokes(): boolean {
    const activePreset = getBrushPreset(this.brushId);
    if (activePreset.shaderFx && activePreset.shaderFx !== 'none') {
      return true;
    }
    if (!this.strokes) return false;
    for (const stroke of this.strokes.values()) {
      const preset = getBrushPreset(stroke.brushId);
      if (!preset.shaderFx || preset.shaderFx === 'none') continue;
      const mesh = this.strokeMeshes?.get(stroke.id);
      if (!mesh || mesh.visible) {
        return true;
      }
    }
    return false;
  }

  private syncStrokeVisibility(): void {
    this.syncArtworkRenderStates(false);
    this.syncGroupModifiers(false);
    this.syncCoplanarFillLayering();
  }

  private applyEnvironmentToScene(
    transientOverride?: Partial<EnvironmentConfig> | null,
    forExport = false,
  ): void {
    const baseEnv = this.stage.getEnvironment();
    const env = transientOverride ? { ...baseEnv, ...transientOverride } : baseEnv;
    const bgColor = new THREE.Color(env.backgroundColor);
    this.scene.background = bgColor;

    this.gridHelper.visible = env.showGrid;
    const gridMats = Array.isArray(this.gridHelper.material)
      ? this.gridHelper.material
      : [this.gridHelper.material];
    for (const mat of gridMats) {
      mat.opacity = env.gridOpacity;
    }

    if (env.sunMode === 'moon') {
      this.keyLight.color.set('#b8d0ff');
      this.keyLight.intensity = 0.65;
      this.hemiLight.color.set('#1c2541');
      this.hemiLight.groundColor.set('#0f172a');
      this.hemiLight.intensity = 0.65;
      this.fillLight.color.set('#64748b');
      this.fillLight.intensity = 0.25;
      this.rimLight.color.set('#93c5fd');
      this.rimLight.intensity = 0.45;
    } else {
      this.keyLight.color.set('#fff9f0');
      this.keyLight.intensity = 1.15;
      this.hemiLight.color.set('#ffffff');
      this.hemiLight.groundColor.set('#d8dee9');
      this.hemiLight.intensity = 0.9;
      this.fillLight.color.set('#dbeafe');
      this.fillLight.intensity = 0.45;
      this.rimLight.color.set('#fef3c7');
      this.rimLight.intensity = 0.35;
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

    const luma = 0.2126 * bgColor.r + 0.7152 * bgColor.g + 0.0722 * bgColor.b;
    if (luma > 0.5) {
      this.shadowPlaneMat.color.set('#475569');
      this.shadowPlaneMat.opacity = 0.16;
    } else {
      this.shadowPlaneMat.color.set('#050814');
      this.shadowPlaneMat.opacity = 0.42;
    }

    this.materialFactory.setToonEnabled(env.toonShading);
    this.postProcessing.setConfig({
      bloomEnabled: env.bloomEnabled,
      bloomStrength: env.bloomStrength,
      paperGrainEnabled: env.paperGrainEnabled,
      paperGrainIntensity: env.paperGrainIntensity,
      surfaceTexture: env.surfaceTexture ?? 'smooth',
      dofEnabled: env.dofEnabled,
      dofFocus: env.dofFocus,
      dofAperture: env.dofAperture,
      pixelateEnabled: env.pixelateEnabled,
      pixelateSize: env.pixelateSize,
    });
    this.syncArtworkRenderStates(forExport);
  }

  private applyMirrorVisual(): void {
    const mirror = this.tools.getMirror();
    this.mirrorGroup.visible = mirror.enabled;
    this.mirrorGroup.position.set(mirror.position[0], mirror.position[1], mirror.position[2]);
    buildAxisNormalQuat(mirror.axis, _baseQuat);
    _euler.set(mirror.rotation[0], mirror.rotation[1], mirror.rotation[2], 'XYZ');
    _eulerQuat.setFromEuler(_euler);
    this.mirrorGroup.quaternion.copy(_eulerQuat).multiply(_baseQuat);
    const axisHex =
      mirror.axis === 'y' ? 0x10b981 : mirror.axis === 'z' ? 0xf59e0b : 0x3b82f6;
    this.mirrorFillMat.color.setHex(axisHex);
    this.mirrorBorderMat.color.setHex(axisHex);
  }

  private clearRadialOverlayGeometry(): void {
    if (!this.radialOverlayGroup) return;
    while (this.radialOverlayGroup.children.length > 0) {
      const child = this.radialOverlayGroup.children[0];
      this.radialOverlayGroup.remove(child);
      if (child instanceof THREE.Line || child instanceof THREE.LineSegments || child instanceof THREE.LineLoop) {
        child.geometry.dispose();
        const mat = child.material;
        if (Array.isArray(mat)) {
          for (const m of mat) m.dispose();
        } else {
          mat.dispose();
        }
      }
    }
  }

  private applyRadialSymmetryVisual(): void {
    if (!this.radialOverlayGroup) return;
    this.clearRadialOverlayGeometry();
    const radial = this.tools.getRadialSymmetry();
    if (!radial.enabled || radial.count < 3) {
      this.radialOverlayGroup.visible = false;
      return;
    }

    const radius = 1.6;
    const segments = 64;
    const count = clampRadialCount(radial.count);
    const axis = radial.axis;
    const [ox, oy, oz] = radial.origin;

    const ringPts: THREE.Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const c = Math.cos(a) * radius;
      const s = Math.sin(a) * radius;
      if (axis === 'x') ringPts.push(new THREE.Vector3(0, c, s));
      else if (axis === 'z') ringPts.push(new THREE.Vector3(c, s, 0));
      else ringPts.push(new THREE.Vector3(c, 0, s));
    }

    const lineMat = new THREE.LineBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
    this.radialOverlayGroup.add(new THREE.LineLoop(ringGeo, lineMat));

    const spokePts: THREE.Vector3[] = [];
    for (let k = 0; k < count; k++) {
      const a = (2 * Math.PI * k) / count;
      const c = Math.cos(a) * radius;
      const s = Math.sin(a) * radius;
      spokePts.push(new THREE.Vector3(0, 0, 0));
      if (axis === 'x') spokePts.push(new THREE.Vector3(0, c, s));
      else if (axis === 'z') spokePts.push(new THREE.Vector3(c, s, 0));
      else spokePts.push(new THREE.Vector3(c, 0, s));
    }
    const axisExtent = 2.0;
    if (axis === 'x') {
      spokePts.push(new THREE.Vector3(-axisExtent, 0, 0), new THREE.Vector3(axisExtent, 0, 0));
    } else if (axis === 'z') {
      spokePts.push(new THREE.Vector3(0, 0, -axisExtent), new THREE.Vector3(0, 0, axisExtent));
    } else {
      spokePts.push(new THREE.Vector3(0, -axisExtent, 0), new THREE.Vector3(0, axisExtent, 0));
    }
    const spokeGeo = new THREE.BufferGeometry().setFromPoints(spokePts);
    this.radialOverlayGroup.add(new THREE.LineSegments(spokeGeo, lineMat.clone()));

    this.radialOverlayGroup.position.set(ox, oy, oz);
    this.radialOverlayGroup.visible = true;
  }

  private clearCurveHandlesOverlay(): void {
    if (!this.curveHandlesGroup) return;
    while (this.curveHandlesGroup.children.length > 0) {
      this.curveHandlesGroup.remove(this.curveHandlesGroup.children[0]);
    }
    this.curveHandleMeshes.length = 0;
    this.curveHandleIndices = [];
    this.curveHandlesGroup.visible = false;
  }

  private isStrokeCurveEditable(strokeId: string): boolean {
    const stroke = this.strokes.get(strokeId);
    if (!stroke || stroke.points.length === 0) return false;
    const mesh = this.strokeMeshes.get(strokeId);
    if (!mesh || !mesh.visible) return false;
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    if (!evaluateFrameVisibility(stroke.frameIndex, animConfig, false).editable) return false;
    const eff = this.canvases.evaluateEffectiveRenderState({
      groupId: stroke.groupId,
      canvasId: stroke.canvasId ?? null,
      canvasLayerId: stroke.canvasLayerId ?? null,
      stage: this.stage,
      contextFadeEnabled: false,
    });
    if (!eff.editable) return false;
    if (!this.guides.isStrokeAccessibleUnderIsolation(stroke)) return false;
    return true;
  }

  private showVectorControls(nodes: readonly VectorNode[], matrix: THREE.Matrix4 | null): void {
    this.clearCurveHandlesOverlay();
    const lines: THREE.Vector3[] = [];
    const scale = THREE.MathUtils.clamp(90 / this.cameraRig.getPixelsPerWorldUnit(), 0.1, 8);
    const addHandle = (position: THREE.Vector3, index: number, control?: 'incoming' | 'outgoing') => {
      const mesh = new THREE.Mesh(this.curveHandleGeo, control ? this.curveHandleActiveMat : this.curveHandleMat);
      mesh.scale.setScalar(scale * (control ? 0.78 : 1));
      mesh.position.copy(position);
      mesh.userData = { pointIndex: index, control };
      mesh.renderOrder = 24;
      this.curveHandlesGroup.add(mesh);
      this.curveHandleMeshes.push(mesh);
    };
    for (const [index, node] of nodes.entries()) {
      const center = new THREE.Vector3(...node.position);
      if (matrix) center.applyMatrix4(matrix);
      addHandle(center, index);
      for (const control of ['incoming', 'outgoing'] as const) {
        const offset = new THREE.Vector3(...node[control]);
        if (offset.lengthSq() < 1e-10) continue;
        const endpoint = offset.add(new THREE.Vector3(...node.position));
        if (matrix) endpoint.applyMatrix4(matrix);
        lines.push(center, endpoint);
        addHandle(endpoint, index, control);
      }
    }
    if (lines.length) {
      this.tangentLines.geometry.dispose();
      this.tangentLines.geometry = new THREE.BufferGeometry().setFromPoints(lines);
      this.tangentLines.renderOrder = 23;
      this.curveHandlesGroup.add(this.tangentLines);
    }
    this.curveHandlesGroup.visible = true;
  }

  private updateCurveHandlesOverlay(preserveIndices = false): void {
    if (!this.curveHandlesGroup) return;
    if (this.penDraft) return;
    if (!this.editingCurveStrokeId) {
      this.clearCurveHandlesOverlay();
      return;
    }
    if (!this.isStrokeCurveEditable(this.editingCurveStrokeId)) {
      this.editingCurveStrokeId = null;
      this.curveDragState = null;
      this.clearCurveHandlesOverlay();
      return;
    }
    const stroke = this.strokes.get(this.editingCurveStrokeId);
    if (!stroke || stroke.points.length === 0) {
      this.editingCurveStrokeId = null;
      this.clearCurveHandlesOverlay();
      return;
    }

    let canvasMatrix: THREE.Matrix4 | null = null;
    if (stroke.canvasId) {
      const grp = this.canvases.getCanvasGroup(stroke.canvasId);
      if (grp) {
        grp.updateMatrixWorld(true);
        canvasMatrix = grp.matrixWorld;
      }
    }

    const vector = recoverPath(stroke.points);
    if (vector) {
      this.showVectorControls(vector.nodes, canvasMatrix);
      return;
    }
    const tmp = new THREE.Vector3();
    if (preserveIndices && this.curveHandleIndices.length === this.curveHandleMeshes.length) {
      for (let i = 0; i < this.curveHandleMeshes.length; i++) {
        const idx = this.curveHandleIndices[i];
        const pt = stroke.points[idx];
        if (!pt) continue;
        tmp.set(pt.position[0], pt.position[1], pt.position[2]);
        if (canvasMatrix) tmp.applyMatrix4(canvasMatrix);
        this.curveHandleMeshes[i].position.copy(tmp);
      }
      this.curveHandlesGroup.visible = true;
      return;
    }

    const handles = sampleCurveControlHandles(stroke.points, 9);
    this.clearCurveHandlesOverlay();
    for (let i = 0; i < handles.length; i++) {
      const h = handles[i];
      const mesh = new THREE.Mesh(this.curveHandleGeo, this.curveHandleMat);
      tmp.set(h.position[0], h.position[1], h.position[2]);
      if (canvasMatrix) tmp.applyMatrix4(canvasMatrix);
      mesh.position.copy(tmp);
      mesh.userData.pointIndex = h.pointIndex;
      mesh.renderOrder = 24;
      this.curveHandlesGroup.add(mesh);
      this.curveHandleMeshes.push(mesh);
      this.curveHandleIndices.push(h.pointIndex);
    }
    this.curveHandlesGroup.visible = handles.length > 0;
  }

  private updateSelectionOverlay(): void {
    _box.makeEmpty();
    let hasBounds = false;

    if (this.selectedLightId != null && this.lights) {
      const light = this.lights.getLight(this.selectedLightId);
      if (light && light.visible) {
        const [lx, ly, lz] = light.position;
        _box.min.set(lx - LIGHT_PICK_BOX_HALF, ly - LIGHT_PICK_BOX_HALF, lz - LIGHT_PICK_BOX_HALF);
        _box.max.set(lx + LIGHT_PICK_BOX_HALF, ly + LIGHT_PICK_BOX_HALF, lz + LIGHT_PICK_BOX_HALF);
        hasBounds = true;
      }
    } else if (this.selectedCanvasId != null && this.canvases) {
      const canvasGroup = this.canvases.getCanvasGroup(this.selectedCanvasId);
      if (canvasGroup && canvasGroup.visible) {
        canvasGroup.updateMatrixWorld(true);
        _itemBox.setFromObject(canvasGroup);
        if (!_itemBox.isEmpty()) {
          _box.union(_itemBox);
          hasBounds = true;
        }
      }
    } else if (this.selectedGuideId !== null) {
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
      if (this.fillMeshes && typeof this.tools.getSelectedFillIds === 'function') {
        for (const id of this.tools.getSelectedFillIds()) {
          const mesh = this.fillMeshes.get(id);
          if (!mesh || !mesh.visible) continue;
          mesh.updateMatrixWorld(true);
          _itemBox.setFromObject(mesh);
          if (!_itemBox.isEmpty()) {
            _box.union(_itemBox);
            hasBounds = true;
          }
        }
      }
    }

    if (this.editingCurveStrokeId != null) {
      const sel = this.tools.getSelection();
      if (
        this.tools.getTool() !== 'select' ||
        sel.length !== 1 ||
        sel[0] !== this.editingCurveStrokeId ||
        !this.isStrokeCurveEditable(this.editingCurveStrokeId)
      ) {
        this.editingCurveStrokeId = null;
        this.curveDragState = null;
        this.clearCurveHandlesOverlay();
      } else {
        this.updateCurveHandlesOverlay(this.curveDragState != null);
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
    if (this.selectedLightId !== null && !this.lights?.getLight(this.selectedLightId)) {
      this.selectedLightId = null;
      this.lights?.setSelectedLightId(null);
    }
    if (this.selectedCanvasId !== null && !this.canvases.getCanvas(this.selectedCanvasId)) {
      this.selectedCanvasId = null;
    }
    if (this.selectedGuideId !== null && !this.guides.getGuide(this.selectedGuideId)) {
      this.selectedGuideId = null;
    }
    const current = this.tools.getSelection();
    const valid = current.filter((id) => this.strokes.has(id));
    if (valid.length !== current.length) {
      this.tools.setSelection(valid);
    }
    const currentFills = this.tools.getSelectedFillIds();
    const validFills = currentFills.filter((id) => this.fills.has(id));
    if (validFills.length !== currentFills.length) {
      this.tools.setSelectedFills(validFills);
    }
  }

  private restoreCanvasSnapshot(snapshot: ReturnType<CanvasPlaneManager['serialize']>): void {
    this.canvases.hydrate(snapshot);
    // Active Drawing Surface Rule: restoring an active Canvas Plane deactivates any active 3D Guide.
    if (this.canvases.getActiveCanvasId() !== null) {
      this.guides.setActiveGuide(null);
      this.selectedGuideId = null;
    }
    this.reparentAllCanvasArtwork();
  }

  private recordCanvasCommand(
    label: string,
    before: ReturnType<CanvasPlaneManager['serialize']>,
    after: ReturnType<CanvasPlaneManager['serialize']>,
  ): void {
    this.history.pushExecuted({
      label,
      execute: () => {
        this.restoreCanvasSnapshot(after);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
        this.emitCollabScenePatch();
      },
      undo: () => {
        this.restoreCanvasSnapshot(before);
        this.syncArtworkRenderStates(false);
        this.updateSelectionOverlay();
        this.emitCollabScenePatch();
      },
    });
    this.syncArtworkRenderStates(false);
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.emitCollabScenePatch();
    this.events.emit('mutated', undefined);
  }

  private captureThumbnailWithWidth(maxWidth: number): string | null {
    if (this.disposed) return null;
    try {
      return this.exportImage({
        format: 'jpeg',
        scale: 1,
        transparentBackground: false,
        maxWidth,
      });
    } catch {
      return null;
    }
  }

  private interruptBookmarksPlayback(): void {
    if (!this.bookmarks.isFlying()) return;
    this.bookmarks.interrupt();
    this.emitSnapshot();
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
    this.emitCollabScenePatch();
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
        this.emitCollabScenePatch();
      },
      undo: () => {
        this.stage.hydrate(before);
        this.syncStrokeVisibility();
        this.updateSelectionOverlay();
        this.emitCollabScenePatch();
      },
    });
    this.emitSnapshot();
    this.emitCollabScenePatch();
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

  private allocateFillId(prefix: string): string {
    let candidate = `${prefix}-${this.fillIdSeq++}`;
    while (this.fills.has(candidate)) {
      candidate = `${prefix}-${this.fillIdSeq++}`;
    }
    return candidate;
  }

  private emitToast(message: string): void {
    this.events.emit('toast', { message });
  }

  private clearSelectedLight(): void {
    if (this.selectedLightId !== null) {
      this.selectedLightId = null;
      this.lights?.setSelectedLightId(null);
    }
  }

  private getStrokeWorldPositions(stroke: StrokeData): Vec3[] {
    if (stroke.canvasId) {
      const group = this.canvases.getCanvasGroup(stroke.canvasId);
      if (group) {
        group.updateMatrixWorld(true);
        const tmp = new THREE.Vector3();
        return stroke.points.map((pt) => {
          tmp.set(pt.position[0], pt.position[1], pt.position[2]).applyMatrix4(group.matrixWorld);
          return [tmp.x, tmp.y, tmp.z] as Vec3;
        });
      }
    }
    return stroke.points.map((pt) => cloneVec3(pt.position));
  }

  private commitLightTransformSession(
    id: string,
    beforePos: Vec3,
    beforeTarget?: Vec3,
  ): boolean {
    const current = this.lights.getLight(id);
    if (!current) return false;
    const afterPos = cloneVec3(current.position);
    const afterTarget = current.target ? cloneVec3(current.target) : undefined;
    const posChanged = !vec3Close(beforePos, afterPos);
    const targetChanged =
      beforeTarget !== undefined && afterTarget !== undefined
        ? !vec3Close(beforeTarget, afterTarget)
        : beforeTarget !== afterTarget;
    if (!posChanged && !targetChanged) return false;

    this.history.pushExecuted({
      label: `Transform Light (${this.transformMode})`,
      execute: () => {
        this.lights.transformLight(id, afterPos, afterTarget);
        this.updateSelectionOverlay();
      },
      undo: () => {
        this.lights.transformLight(id, beforePos, beforeTarget);
        this.updateSelectionOverlay();
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
    return true;
  }

  private captureSelectionSnapshot(): SelectionSnapshot {
    return {
      lightId: this.selectedLightId,
      canvasId: this.selectedCanvasId,
      guideId: this.selectedGuideId,
      strokeIds: this.tools.getSelection(),
      fillIds: this.tools.getSelectedFillIds(),
    };
  }

  private applySelectionSnapshot(sel: SelectionSnapshot): void {
    const validLight = sel.lightId ? (this.lights.getLight(sel.lightId) ?? null) : null;
    const validLightId = validLight ? validLight.id : null;
    this.selectedLightId = validLightId;
    this.lights.setSelectedLightId(validLightId);
    if (validLight !== null) {
      this.selectedCanvasId = null;
      this.selectedGuideId = null;
      this.tools.clearSelection();
      this.normalizeTransformModeForLight(validLight.kind);
    } else {
      const validCanvasId =
        sel.canvasId && this.canvases.getCanvas(sel.canvasId) ? sel.canvasId : null;
      const validGuideId =
        !validCanvasId && sel.guideId && this.guides.getGuide(sel.guideId)
          ? sel.guideId
          : null;
      this.selectedCanvasId = validCanvasId;
      this.selectedGuideId = validGuideId;
      if (validCanvasId !== null || validGuideId !== null) {
        this.tools.clearSelection();
      } else {
        this.tools.setSelection(sel.strokeIds);
        this.tools.setSelectedFills(sel.fillIds);
      }
    }
    this.updateSelectionOverlay();
  }

  private recordLightCommand(
    label: string,
    before: SceneLightData[],
    after: SceneLightData[],
    prevSelection: SelectionSnapshot,
    nextSelection: SelectionSnapshot,
  ): void {
    const prevCopy: SelectionSnapshot = {
      ...prevSelection,
      strokeIds: [...prevSelection.strokeIds],
      fillIds: [...prevSelection.fillIds],
    };
    const nextCopy: SelectionSnapshot = {
      ...nextSelection,
      strokeIds: [...nextSelection.strokeIds],
      fillIds: [...nextSelection.fillIds],
    };
    this.history.pushExecuted({
      label,
      execute: () => {
        this.lights.hydrate(after);
        this.applySelectionSnapshot(nextCopy);
      },
      undo: () => {
        this.lights.hydrate(before);
        this.applySelectionSnapshot(prevCopy);
      },
    });
    this.updateSelectionOverlay();
    this.emitSnapshot();
    this.events.emit('mutated', undefined);
  }

  private pickAccessibleFillMesh(ray: THREE.Ray): THREE.Intersection<THREE.Object3D> | null {
    const targets: THREE.Mesh[] = [];
    const animConfig = this.timeline ? this.timeline.getConfig() : createDefaultAnimationConfig();
    for (const [id, mesh] of this.fillMeshes) {
      if (!mesh.visible) continue;
      const fill = this.fills.get(id);
      if (!fill) continue;
      if (!evaluateFrameVisibility(fill.frameIndex, animConfig, false).editable) continue;
      const eff = this.canvases.evaluateEffectiveRenderState({
        groupId: fill.groupId,
        canvasId: fill.canvasId ?? null,
        canvasLayerId: fill.canvasLayerId ?? null,
        stage: this.stage,
        contextFadeEnabled: false,
      });
      if (!eff.editable) continue;
      if (this.guides.isIsolateEnabled() && this.guides.getActiveGuideId() !== null) {
        if (fill.guideId !== this.guides.getActiveGuideId()) continue;
      }
      mesh.updateWorldMatrix(true, false);
      targets.push(mesh);
    }
    if (targets.length === 0) return null;

    _raycaster.ray.copy(ray);
    const hits = _raycaster.intersectObjects(targets, false);
    return hits.length > 0 ? hits[0] : null;
  }

  private resolveLiquifyCursorPoint(clientX: number, clientY: number, useLockedPlane: boolean): Vec3 | null {
    const ray = this.sampleToRay(clientX, clientY);
    if (useLockedPlane) {
      _plane.setFromNormalAndCoplanarPoint(this.liquifyPlaneNormal, this.liquifyPlaneAnchor);
      if (!ray.intersectPlane(_plane, _planeHit)) {
        return null;
      }
      return [_planeHit.x, _planeHit.y, _planeHit.z];
    }

    const strokeHit = this.pickAccessibleStrokeMesh(ray);
    const fillHit = this.pickAccessibleFillMesh(ray);
    if (strokeHit || fillHit) {
      const closest =
        strokeHit && fillHit
          ? fillHit.distance < strokeHit.distance
            ? fillHit
            : strokeHit
          : strokeHit ?? fillHit!;
      return [closest.point.x, closest.point.y, closest.point.z];
    }

    if (this.canvases.getActiveCanvasId() !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (canvasHit) {
        return canvasHit.worldPos;
      }
    }

    const fallback = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      false,
      null,
    );
    return fallback ? fallback.position : null;
  }

  private projectScreenToPlacementPoint(clientX: number, clientY: number): Vec3 | null {
    const ray = this.sampleToRay(clientX, clientY);
    if (this.canvases.getActiveCanvasId() !== null) {
      const canvasHit = this.canvases.raycastActiveCanvas(ray);
      if (canvasHit) {
        return canvasHit.worldPos;
      }
    }
    _plane.set(_yAxis, 0);
    if (
      ray.intersectPlane(_plane, _planeHit) &&
      Number.isFinite(_planeHit.x) &&
      Number.isFinite(_planeHit.y) &&
      Number.isFinite(_planeHit.z)
    ) {
      return [_planeHit.x, _planeHit.y, _planeHit.z];
    }
    const fallback = this.guides.raycastSurface(
      ray,
      this.cameraRig.camera,
      this.cameraRig.getTarget(),
      false,
      null,
    );
    return fallback ? fallback.position : null;
  }

  private handleOverlayPointerMove(event: PointerEvent): void {
    if (this.disposed) return;
    if (this.assetPlacement?.getState().active) {
      const pt = this.projectScreenToPlacementPoint(event.clientX, event.clientY);
      if (pt) {
        this.assetPlacement.updatePosition(pt);
        this.emitCollabCursorMove(pt);
      }
      return;
    }
    const measureState = this.canvasMeasure?.getState();
    if (measureState && measureState.mode !== 'none') {
      const pt = this.projectScreenToPlacementPoint(event.clientX, event.clientY);
      this.canvasMeasure.setHoverPoint(pt);
      if (pt) {
        this.emitCollabCursorMove(pt);
      }
      if (measureState.points.length > 0) {
        this.emitSnapshot();
      }
      return;
    }
    if (this.activeStroke === null) {
      const pt = this.projectScreenToPlacementPoint(event.clientX, event.clientY);
      if (pt) {
        this.emitCollabCursorMove(pt);
      }
      // Live hover magnetic snap preview for mouse & stylus hover before pressing down.
      const pType: SnapPointerKind =
        event.pointerType === 'pen'
          ? 'pen'
          : event.pointerType === 'touch'
            ? 'touch'
            : 'mouse';
      if (pType !== 'touch' && event.buttons === 0) {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - this.lastHoverSnapTimeMs >= 16) {
          this.lastHoverSnapTimeMs = now;
          this.queryHoverSnap(event.clientX, event.clientY, pType);
        }
      }
    }
  }

  private handleLiquifyPointerMove(event: PointerEvent): void {
    if (
      this.disposed ||
      this.liquifyActive ||
      this.isDrawingGuide ||
      this.tools.getTool() !== 'liquify' ||
      !this.liquifyCursorMesh
    ) {
      return;
    }
    const point = this.resolveLiquifyCursorPoint(event.clientX, event.clientY, false);
    if (!point) {
      this.liquifyCursorMesh.visible = false;
      return;
    }
    this.liquifyCursorMesh.position.set(point[0], point[1], point[2]);
    this.liquifyCursorMesh.scale.setScalar(this.liquifyRadius);
    this.liquifyCursorMesh.visible = true;
  }

  private handleLiquifyPointerLeave(): void {
    if (!this.liquifyActive && this.liquifyCursorMesh) {
      this.liquifyCursorMesh.visible = false;
    }
    if (this.activeStroke === null) {
      this.clearHoverSnap();
    }
  }

  private beginLiquifyDraw(sample: DrawPointerSample): void {
    const hitPos = this.resolveLiquifyCursorPoint(sample.clientX, sample.clientY, false);
    if (!hitPos) return;
    this.cameraRig.camera.getWorldDirection(_camDir).normalize();
    this.liquifyPlaneAnchor.set(hitPos[0], hitPos[1], hitPos[2]);
    this.liquifyPlaneNormal.copy(_camDir).negate();
    this.liquifyLastPoint = cloneVec3(hitPos);
    this.liquifyActive = true;
    this.tools.beginLiquifySession();
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.position.set(hitPos[0], hitPos[1], hitPos[2]);
      this.liquifyCursorMesh.scale.setScalar(this.liquifyRadius);
      this.liquifyCursorMesh.visible = true;
    }
  }

  private moveLiquifyDraw(sample: DrawPointerSample): void {
    if (!this.liquifyActive || !this.liquifyLastPoint) return;
    const curr = this.resolveLiquifyCursorPoint(sample.clientX, sample.clientY, true);
    if (!curr) return;
    const delta: Vec3 = [
      curr[0] - this.liquifyLastPoint[0],
      curr[1] - this.liquifyLastPoint[1],
      curr[2] - this.liquifyLastPoint[2],
    ];
    this.liquifyLastPoint = cloneVec3(curr);
    if (this.liquifyCursorMesh) {
      this.liquifyCursorMesh.position.set(curr[0], curr[1], curr[2]);
      this.liquifyCursorMesh.scale.setScalar(this.liquifyRadius);
      this.liquifyCursorMesh.visible = true;
    }
    this.tools.applyLiquifyStep({
      mode: this.liquifyMode,
      center: curr,
      delta,
      radius: this.liquifyRadius,
      strength: this.liquifyStrength,
      invertPinch: sample.shiftKey,
    });
  }

  private finalizeLiquifySession(commit: boolean): boolean {
    if (!this.liquifyActive) return false;
    this.liquifyActive = false;
    this.liquifyLastPoint = null;
    if (commit) {
      return this.tools.commitLiquifySession();
    }
    this.tools.cancelLiquifySession();
    return false;
  }

  private emitSnapshot(): void {
    this.events.emit('snapshot', this.getSnapshot());
  }

  private emitCameraChangeIfNeeded(): void {
    if (!this.cameraRig || typeof this.cameraRig.getOrientationQuaternion !== 'function') {
      return;
    }
    const q = this.cameraRig.getOrientationQuaternion();
    const prev = this.lastEmittedCamQuat;
    if (
      Array.isArray(prev) &&
      Number.isFinite(prev[0]) &&
      Math.abs(q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3]) > 1 - 1e-6
    ) {
      return;
    }
    this.lastEmittedCamQuat = q;
    this.events.emit('cameraChange', q);
    if (!this.isFollowingRemoteCamera && !this.isHydratingProject && !this.isApplyingRemoteOp) {
      this.emitCollabCursorMove();
    }
  }

  private handleResize(width: number, height: number): void {
    if (this.disposed || width <= 0 || height <= 0) return;
    this.cameraRig.resize(width, height);
    this.renderer.setSize(width, height, false);
    this.postProcessing.resize(width, height, this.renderer.getPixelRatio());
  }

  setPanelPreviewIdle(idle: boolean): void {
    if (this.disposed) return;
    if (idle && this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    } else if (!idle && this.rafId === null) {
      this.startLoop();
    }
  }

  private startLoop(): void {
    this.lastFrameTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (nowMs: number): void => {
      if (this.disposed) return;
      const dtSec = Math.max(0, (nowMs - this.lastFrameTimeMs) / 1000);
      this.lastFrameTimeMs = nowMs;

      if (!this.videoRecordingActive) {
        const wasFlying = this.bookmarks.isFlying();
        const frame = this.bookmarks.tick(dtSec);
        if (frame) {
          this.cameraRig.setState(frame.camera);
          if (frame.transientEnv !== null) {
            this.hadTransientBookmarkEnv = true;
            this.applyEnvironmentToScene(frame.transientEnv);
          } else if (this.hadTransientBookmarkEnv) {
            this.hadTransientBookmarkEnv = false;
            this.applyEnvironmentToScene(null);
          }
          if (frame.transientHingeAngles !== null) {
            this.hadTransientBookmarkHinges = true;
            this.canvases.applyTransientHingeAngles(frame.transientHingeAngles);
          } else if (this.hadTransientBookmarkHinges) {
            this.hadTransientBookmarkHinges = false;
            this.canvases.applyTransientHingeAngles(null);
          }
          if (wasFlying && !this.bookmarks.isFlying()) {
            this.emitSnapshot();
          }
        } else {
          this.cameraRig.update(dtSec);
        }

        this.emitCameraChangeIfNeeded();
        if (this.timeline.isPlaying()) {
          const animCfg = this.timeline.getConfig();
          const populated = collectMotionActiveFrames(
            animCfg,
            computePopulatedFrames(
              this.strokes.values(),
              this.fills.values(),
              animCfg.frameCount,
            ),
          );
          if (this.timeline.tick(dtSec, populated)) {
            if (this.performRecordingGroupId && this.performLivePose) {
              this.setGroupMotionKeyframe(
                this.performRecordingGroupId,
                this.timeline.getConfig().currentFrame,
                {
                  position: [...this.performLivePose.position] as Vec3,
                  rotation: [...this.performLivePose.rotation] as Vec3,
                  scale: [...this.performLivePose.scale] as Vec3,
                  opacity: this.performLivePose.opacity,
                  easing: 'linear',
                },
                { recordHistory: false },
              );
              this.performRecordedFrames += 1;
            }
            if (!this.timeline.isPlaying()) {
              this.audio?.stopPlayback();
            }
            this.syncArtworkRenderStates(false);
            this.syncGroupModifiers(false);
            this.emitSnapshot();
          }
        }
        this.updateLineBoil(dtSec);
        if (this.hasAnimatedShaderStrokes()) {
          this.shaderClockSec = (this.shaderClockSec ?? 0) + dtSec;
          this.materialFactory?.updateTime?.(this.shaderClockSec);
        }
        this.updateAxisPlaneOverlay();
        this.updateDepthAnchorRingOverlay();
        if (this.collabPresence) {
          const peerCount = this.collabPresence.getRenderedPeerCount();
          if (peerCount > 0) {
            const width = Math.max(
              1,
              this.renderer.domElement.clientWidth || this.container.clientWidth || 1280,
            );
            const height = Math.max(
              1,
              this.renderer.domElement.clientHeight || this.container.clientHeight || 720,
            );
            const badges = this.collabPresence.update(
              dtSec,
              this.cameraRig.camera,
              width,
              height,
            );
            const sig = badges
              .map(
                (b) =>
                  `${b.peerId}:${b.displayName}:${b.color}:${b.role}:${Math.round(b.x * 2)}:${Math.round(b.y * 2)}:${b.visible ? 1 : 0}:${b.isDrawing ? 1 : 0}`,
              )
              .join('|');
            if (sig !== this.lastCollabBadgeSignature) {
              this.lastCollabBadgeSignature = sig;
              this.hadCollabBadges = true;
              this.events.emit('collabBadges', badges);
            }
          } else if (this.hadCollabBadges) {
            this.hadCollabBadges = false;
            this.lastCollabBadgeSignature = '';
            this.events.emit('collabBadges', []);
          }
        }
        this.postProcessing.render(this.scene, this.cameraRig.camera);
      }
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
