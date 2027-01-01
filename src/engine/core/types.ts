export type Vec3 = [number, number, number];

export interface StrokePoint {
  vectorAnchor?: string;
  vectorQuarter?: 1 | 3;
  position: Vec3;
  normal: Vec3;
  pressure: number;
  tilt: [number, number];
  t: number;
}

export type MaterialMode = 'shaded' | 'shadeless' | 'glow' | 'cutout' | 'glass';

export type PatternType = 'none' | 'dot' | 'line' | 'cross' | 'terrazzo' | 'stippled';

export const GRAIN_TEXTURE_IDS = [
  'solid',
  'pencil',
  'charcoal',
  'gouache',
  'watercolor',
  'bristle',
  'leaf',
  'spray',
  'dot',
  'pastel',
  'chalk',
  'ink-wash',
  'sponge',
  'hatch',
  'fur',
  'cloud',
  'crosshatch',
  'sumi',
  'oil-bristle',
  'palette-knife',
  'felt-tip',
  'airbrush',
  'conte',
  'crayon',
  'woodcut',
  'halftone',
  'linen',
  'bark',
  'grass',
  'petal',
  'bubble',
  'sparkle',
  'chain',
  'stitch',
  'scale',
  'lace',
  'brick',
  'foam',
  'smoke',
  'glitch',
  'fire-wisps',
  'lightning-arc',
  'plasma-veil',
  'caustics',
  'terrazzo',
  'herringbone',
  'woodgrain',
  'marble-vein',
  'concrete',
  'metal-brush',
  'knitted-wool',
  'denim-weave',
  'carbon-fiber',
  'mosaic-tile',
  'circuit-trace',
  'constellation',
  'snowflake',
  'feather-barb',
  'sumi-dry',
  'mypaint-charcoal',
] as const;

export type GrainTextureId = (typeof GRAIN_TEXTURE_IDS)[number];

export const BRUSH_CATEGORIES = [
  'sketch',
  'ink',
  'paint',
  'marker',
  'sculpt',
  'nature',
  'pattern',
  'custom',
] as const;

export type BrushCategory = (typeof BRUSH_CATEGORIES)[number];

export const BRUSH_PACK_IDS = [
  'pencils-graphite',
  'charcoal-conte',
  'technical-pens',
  'manga-comic',
  'calligraphy-sumi',
  'watercolor-wash',
  'gouache-tempera',
  'oil-impasto',
  'acrylic-knife',
  'markers-highlighters',
  'airbrush-mist',
  'pastels-chalk',
  'clay-sculpt',
  'hatching-etching',
  'botanical-foliage',
  'clouds-weather',
  'hair-fur-feathers',
  'chains-fabrics',
  'neon-scifi-fx',
  'halftone-retro',
  'animated-fire-plasma',
  'animated-electric-comet',
  'animated-water-shimmer',
  'hull-lowpoly-sculpt',
  'braids-ropes-cables',
  'architecture-molding',
  'harmony-web-sketch',
  'mypaint-natural-media',
  'textiles-knits-weaves',
  'stone-wood-materials',
  'scifi-circuit-tech',
  'cosmic-weather-particles',
] as const;

export type BrushPackId = (typeof BRUSH_PACK_IDS)[number];

export interface BrushPackMeta {
  id: BrushPackId;
  name: string;
  category: BrushCategory;
  description: string;
}

export const BRUSH_GEOMETRY_KINDS = [
  'ribbon',
  'tube',
  'textured-ribbon',
  'scatter',
  'multi-bristle',
  'chain-stamp',
  'bevel-ribbon',
  'volumetric-cluster',
  'hull-sculpt',
  'twisted-braid',
  'harmony-web',
  'architectural-extrude',
] as const;

export type BrushGeometryKind = (typeof BRUSH_GEOMETRY_KINDS)[number];

export type BrushDimensionMode = '2d' | '3d';

export const HULL_STYLES = ['faceted', 'diamond', 'smooth', 'ribbon-hull'] as const;

export type HullStyle = (typeof HULL_STYLES)[number];

export const MOLDING_PROFILES = [
  'cornice',
  'i-beam',
  'arch',
  'pipe-flange',
  'stair-step',
  'chevron',
] as const;

export type MoldingProfile = (typeof MOLDING_PROFILES)[number];

export const BRUSH_SHADER_FX_IDS = [
  'none',
  'fire',
  'electricity',
  'plasma',
  'comet',
  'rainbow-wave',
  'shimmer',
  'pulse-glow',
  'water-flow',
  'glass-prism',
  'light-rays',
] as const;

export type BrushShaderFx = (typeof BRUSH_SHADER_FX_IDS)[number];

export const TUBE_PROFILES = [
  'round',
  'oval',
  'square-bevel',
  'triangle',
  'star',
  'flat-extrude',
] as const;

export type TubeProfile = (typeof TUBE_PROFILES)[number];

export const SAFE_CUSTOM_TIP_DATA_URL = /^data:image\/(png|webp);base64,[A-Za-z0-9+/=]+$/i;
export const MAX_CUSTOM_TIP_DATA_URL_LENGTH = 360_000;

export interface BrushPreset {
  id: string;
  name: string;
  category: BrushCategory;
  builder: BrushGeometryKind;
  grainTextureId: GrainTextureId;
  defaultMaterialMode: MaterialMode;
  defaultSize: number;
  defaultOpacity: number;
  taperStart: number;
  taperEnd: number;
  nibAngle?: number;
  tubeProfile?: TubeProfile;
  tubeSides?: number;
  pressureSizeInfluence?: number;
  pressureOpacityInfluence?: number;
  /** Gamma exponent for stylus/velocity pressure response in [0.35, 2.5]; < 1 = soft, > 1 = firm. */
  pressureCurve?: number;
  /** Stylus tilt widening influence in [0, 1]; tilts widen stroke radius for pencil/sumi shading. */
  tiltSizeInfluence?: number;
  spacing?: number;
  jitterScale?: number;
  jitterRotation?: number;
  jitterOffset?: number;
  packId?: BrushPackId;
  tags?: readonly string[];
  bristleCount?: number;
  bristleSpread?: number;
  bevelDepth?: number;
  chainRepeat?: number;
  clusterPuffs?: number;
  hullStyle?: HullStyle;
  braidStrands?: number;
  braidTwistRate?: number;
  webDensity?: number;
  webReach?: number;
  moldingProfile?: MoldingProfile;
  shaderFx?: BrushShaderFx;
  shaderSpeed?: number;
  hueJitter?: number;
  saturationJitter?: number;
  lightnessJitter?: number;
  gradientEndColor?: string;
  isBuiltIn?: boolean;
  authorName?: string;
  description?: string;
  customTipDataUrl?: string;
  lockedSource?: boolean;
  createdAt?: number;
}

export interface CustomBrushDefinition extends BrushPreset {
  isBuiltIn?: boolean;
  authorName?: string;
  description?: string;
  customTipDataUrl?: string;
  lockedSource?: boolean;
  createdAt?: number;
}

export interface StrokeMaterialConfig {
  color: string;
  opacity: number;
  mode: MaterialMode;
  pattern: PatternType;
  patternIntensity: number;
  patternAngle: number;
  patternContrast: number;
  patternScale: number;
  gradientEndColor?: string;
}

export type SunMode = 'sun' | 'moon';

export type SurfaceTextureId =
  | 'smooth'
  | 'watercolor'
  | 'sketchbook'
  | 'canvas-weave'
  | 'blueprint'
  | 'dot-grid';

export interface HingeConfig {
  enabled: boolean;
  pivot: Vec3;
  axis: Vec3;
  angle: number;
}

export interface CanvasLayerGroupData {
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  opacity: number;
}

export interface CanvasLayerData {
  planePaint?: import('../pixel/PlanePaint').PlaneRecord;
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  isReference: boolean;
  blendMode?: 'normal' | 'multiply' | 'screen';
  alphaLock?: boolean;
  clipToBelow?: boolean;
  maskEnabled?: boolean;
  groupId?: string | null;
  layerGroupId?: string | null;
  abPairId?: string | null;
  abSlot?: 'A' | 'B' | null;
}

export interface CanvasPlaneData {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  width: number;
  height: number;
  clipToBounds: boolean;
  isPortalFrame?: boolean;
  hinge?: HingeConfig;
  layers: CanvasLayerData[];
  layerGroups?: CanvasLayerGroupData[];
  activeLayerId: string;
}

export type AnimationFps = 6 | 12 | 24;

export type MotionEasing = 'linear' | 'ease-in-out' | 'ease-in' | 'ease-out' | 'step';

export interface MotionKeyframe {
  frame: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  opacity: number;
  easing: MotionEasing;
}

export interface MotionTrackData {
  groupId: string;
  enabled: boolean;
  startFrame?: number;
  endFrame?: number;
  keyframes: MotionKeyframe[];
}

export interface AudioTrackData {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  durationSec: number;
  startFrame: number;
  volume: number;
  muted: boolean;
  waveformPeaks?: number[];
}

export interface AnimationConfig {
  enabled: boolean;
  frameCount: number;
  fps: AnimationFps;
  currentFrame: number;
  loop: boolean;
  onionSkinEnabled: boolean;
  onionSkinBefore: number;
  onionSkinAfter: number;
  onionSkinOpacity: number;
  /** Optional per-frame hold counts (frameIndex -> hold frames in [2..24]; omitted frames default to 1). */
  frameHolds?: Record<number, number>;
  /** Optional 0-based inclusive playback/export start frame. */
  playbackStart?: number;
  /** Optional 0-based inclusive playback/export end frame. */
  playbackEnd?: number;
  /** Optional per-group keyframe & clip timing motion tracks keyed by GroupData.id. */
  tracks?: Record<string, MotionTrackData>;
  /** Optional synchronized audio tracks (MP3/WAV/OGG/M4A data URLs). */
  audioTracks?: AudioTrackData[];
}

export interface GroupModifiers {
  boilEnabled: boolean;
  boilAmplitude: number;
  boilSpeed: number;
  buildOnEnabled: boolean;
  buildOnProgress: number;
  outlineEnabled: boolean;
  outlineWidth: number;
  outlineColor: string;
}

export type FillTextureFit = 'tile' | 'stretch';

export interface FillTextureConfig {
  imageDataUrl: string;
  name?: string;
  fit: FillTextureFit;
  scale: number;
  rotation: number;
  offset: [number, number];
}

export type ReferenceSwatchKind = 'reference' | 'texture';

export interface ReferenceSwatchItem {
  id: string;
  name: string;
  imageDataUrl: string;
  aspect: number;
  kind: ReferenceSwatchKind;
}

export interface FillPolygonData {
  id: string;
  groupId: string;
  guideId: string | null;
  canvasId: string | null;
  canvasLayerId: string | null;
  frameIndex?: number;
  planeOrigin: Vec3;
  planeNormal: Vec3;
  planeTangent: Vec3;
  contour: Array<[number, number]>;
  holes?: Array<Array<[number, number]>>;
  material: StrokeMaterialConfig;
  texture?: FillTextureConfig;
}

export interface StrokeData {
  pixelPaint?: import('../pixel/PixelBrush').PaintRecord;
  id: string;
  groupId: string;
  guideId: string | null;
  canvasId?: string | null;
  canvasLayerId?: string | null;
  frameIndex?: number;
  brushId: string;
  dimensionMode?: BrushDimensionMode;
  size: number;
  material: StrokeMaterialConfig;
  points: StrokePoint[];
  /** R2.1: Stroke drawn onto a layer's non-destructive mask channel. */
  isMaskStroke?: boolean;
  /** R2.1: Stroke drawn while layer Alpha Lock was active (clipped to layer base silhouette). */
  alphaLocked?: boolean;
}

export type GuideType =
  | 'extruded'
  | 'primitive'
  | 'loft'
  | 'bent'
  | 'imported-mesh'
  | 'reference-image';

export type PrimitiveKind = 'plane' | 'sphere' | 'cylinder' | 'cube' | 'cone' | 'torus';

export interface GuideData {
  id: string;
  name: string;
  type: GuideType;
  visible: boolean;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  primitiveKind?: PrimitiveKind;
  extrudedCurve?: Vec3[];
  extrudedViewDir?: Vec3;
  extrudedDepthSpan?: number;
  loftCurves?: Vec3[][];
  loftTension?: number;
  bendAngle?: number;
  bendAxis?: 'x' | 'y';
  revolveProfile?: Vec3[];
  revolveSegments?: number;
  referenceImageDataUrl?: string;
  referenceAspect?: number;
  referenceOpacity?: number;
  importedPositions?: number[];
  importedIndices?: number[];
}

export interface GroupData {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  locked: boolean;
  parentId: string | null;
  opacity: number;
  isReference: boolean;
  modifiers?: GroupModifiers;
}

export interface EnvironmentConfig {
  presetId: string;
  backgroundColor: string;
  showGrid: boolean;
  gridOpacity: number;
  lightAzimuth: number;
  lightElevation: number;
  shadowsEnabled: boolean;
  sunMode: SunMode;
  toonShading: boolean;
  bloomEnabled: boolean;
  bloomStrength: number;
  paperGrainEnabled: boolean;
  paperGrainIntensity: number;
  surfaceTexture?: SurfaceTextureId;
  contextFadeEnabled: boolean;
  dofEnabled: boolean;
  dofFocus: number;
  dofAperture: number;
  pixelateEnabled: boolean;
  pixelateSize: number;
}

export interface CameraBookmark {
  id: string;
  name: string;
  camera: CameraState;
  thumbnailDataUrl: string | null;
  transitionMs: number;
  environmentOverride?: Partial<
    Pick<
      EnvironmentConfig,
      | 'backgroundColor'
      | 'lightAzimuth'
      | 'lightElevation'
      | 'sunMode'
      | 'toonShading'
      | 'bloomEnabled'
    >
  >;
  hingeAngles?: Record<string, number>;
  projection?: CameraProjection;
  visibleGroupIds?: string[];
  lightingPreset?: 'line' | 'day' | 'night' | 'custom';
}

export type MeasurementUnit = 'mm' | 'cm' | 'm';

export interface MeasurementConfig {
  calibrated: boolean;
  metersPerWorldUnit: number;
  displayUnit: MeasurementUnit;
  referenceOrigin: Vec3;
  secondCheckErrorPct?: number;
}

export interface DimensionAnnotationData {
  id: string;
  kind: 'linear' | 'chain' | 'area';
  points: Vec3[];
  canvasId: string | null;
  groupId: string;
  labelOffset: Vec3;
  customLabel?: string;
  showTotal?: boolean;
  fillId?: string;
  stale?: boolean;
}

export type DrawingGuideGridMode =
  | 'cartesian'
  | 'isometric'
  | 'perspective-1pt'
  | 'perspective-2pt'
  | 'perspective-3pt';

export interface DrawingGuideConfig {
  gridVisible: boolean;
  assistedDrawing: boolean;
  gridMode: DrawingGuideGridMode;
  gridSpacing: number;
  gridRotationDeg: number;
  gridColor: string;
  gridThickness: number;
  horizonY: number;
  vanishingPoints: Array<[number, number]>;
}

export interface StencilInstanceData {
  id: string;
  stencilId: string;
  name: string;
  position: Vec3;
  rotation: number;
  scale: number;
  flipX: boolean;
  widthMeters: number;
  heightMeters: number;
  canvasId: string | null;
  groupId: string;
}

export interface ExtrudedVolumeOpening {
  id: string;
  faceIndex: number;
  offsetAlongFace: number;
  sillHeightMeters: number;
  widthMeters: number;
  heightMeters: number;
}

export interface ExtrudedVolumeData {
  id: string;
  name: string;
  groupId: string;
  planeOrigin: Vec3;
  planeNormal: Vec3;
  planeTangent: Vec3;
  contour: Array<[number, number]>;
  heightMeters: number;
  wallThicknessMeters: number;
  offsetDirection: 'inward' | 'outward';
  openings: ExtrudedVolumeOpening[];
  material: StrokeMaterialConfig;
}

export type AssetCategory = 'furniture' | 'lighting' | 'vegetation' | 'imported';

export interface AssetDefinitionData {
  id: string;
  name: string;
  category: AssetCategory;
  widthMeters: number;
  depthMeters: number;
  heightMeters: number;
  sourceAttribution: string;
  license: string;
  triangleCount: number;
  primitiveRecipe?: 'chair' | 'table' | 'lamp' | 'plant' | 'bed' | 'sofa';
  positions?: number[];
  indices?: number[];
  color?: string;
}

export interface AssetInstanceData {
  id: string;
  definitionId: string;
  name: string;
  groupId: string;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  visible: boolean;
}

export interface StoryboardShotData {
  id: string;
  name: string;
  bookmarkId: string | null;
  startFrame: number;
  endFrame: number;
  transition: 'cut' | 'camera-move';
  notes?: string;
  thumbnailDataUrl?: string | null;
}

export interface AudioMarkerData {
  id: string;
  frame: number;
  label: string;
  color?: string;
}

export interface SceneLightData {
  id: string;
  name: string;
  kind: 'point' | 'spot';
  visible: boolean;
  position: Vec3;
  target?: Vec3;
  color: string;
  intensity: number;
  distance: number;
  castGroundPool: boolean;
}

export interface MirrorPlaneConfig {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  position: Vec3;
  rotation: Vec3;
}

export interface RadialSymmetryConfig {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  count: number;
  origin: Vec3;
}

export type CameraProjection = 'perspective' | 'orthographic';

export function createDefaultRadialSymmetry(): RadialSymmetryConfig {
  return {
    enabled: false,
    axis: 'y',
    count: 6,
    origin: [0, 0, 0],
  };
}

export interface CameraState {
  target: Vec3;
  azimuth: number;
  polar: number;
  distance: number;
  fov: number;
}

export type ToolId =
  | 'retouch'
  | 'pen'
  | 'draw'
  | 'shape'
  | 'fill'
  | 'erase'
  | 'vacuum'
  | 'select'
  | 'liquify'
  | 'eyedropper';

export type ShapeKind = 'line' | 'rectangle' | 'circle' | 'ellipse';

export type NavigationMode = 'mouse' | 'trackpad';

export type ThemeMode = 'light' | 'dark';

export type DefaultPlaneMode = 'ground' | 'view' | 'xy' | 'yz';

export type DepthAnchorMode = 'auto' | 'locked' | 'view';

export type StrokeSnapKind = 'endpoint' | 'on-stroke';

export interface SmartSnapConfig {
  enabled: boolean;
  snapToEndpoints: boolean;
  snapToStrokes: boolean;
  autoAnchorDepth: boolean;
  autoConnectEnd: boolean;
  mouseRadiusPx: number;
  stylusRadiusPx: number;
  touchRadiusPx: number;
}

export interface DepthAnchorState {
  mode: DepthAnchorMode;
  lockedPoint: Vec3 | null;
  sourceLabel: string | null;
  pickingDepth: boolean;
}

export interface SnapHoverPreview {
  screenX: number;
  screenY: number;
  worldPos: Vec3;
  localPos: Vec3;
  distancePx: number;
  kind: StrokeSnapKind;
  strokeId: string;
  pointerType: 'mouse' | 'pen' | 'touch';
  isDrawing: boolean;
}

export function createDefaultSmartSnapConfig(): SmartSnapConfig {
  return {
    enabled: true,
    snapToEndpoints: false,
    snapToStrokes: true,
    autoAnchorDepth: true,
    autoConnectEnd: true,
    mouseRadiusPx: 14,
    stylusRadiusPx: 16,
    touchRadiusPx: 26,
  };
}

export function createDefaultDepthAnchorState(): DepthAnchorState {
  return {
    mode: 'auto',
    lockedPoint: null,
    sourceLabel: null,
    pickingDepth: false,
  };
}

export interface GuratProject {
  schemaVersion: 1 | 2 | 3 | 4 | 5;
  comic?: import('../comic/ComicDocument').ComicDocument;
  app: 'gurat';
  id: string;
  name: string;
  updatedAt: number;
  activeGroupId: string;
  activeGuideId: string | null;
  activeCanvasId: string | null;
  defaultPlaneMode: DefaultPlaneMode;
  guideLock: boolean;
  isolateGuide: boolean;
  camera: CameraState;
  environment: EnvironmentConfig;
  mirror: MirrorPlaneConfig;
  radialSymmetry?: RadialSymmetryConfig;
  animation?: AnimationConfig;
  groups: GroupData[];
  guides: GuideData[];
  canvases: CanvasPlaneData[];
  fills: FillPolygonData[];
  bookmarks: CameraBookmark[];
  lights: SceneLightData[];
  strokes: StrokeData[];
  customBrushes?: CustomBrushDefinition[];
  referenceSwatches?: ReferenceSwatchItem[];
  measurement?: MeasurementConfig;
  annotations?: DimensionAnnotationData[];
  drawingGuides?: DrawingGuideConfig;
  stencils?: StencilInstanceData[];
  volumes?: ExtrudedVolumeData[];
  assetDefinitions?: AssetDefinitionData[];
  assetInstances?: AssetInstanceData[];
  storyboardShots?: StoryboardShotData[];
  audioMarkers?: AudioMarkerData[];
}

export function createDefaultAnimationConfig(): AnimationConfig {
  return {
    enabled: false,
    frameCount: 24,
    fps: 12,
    currentFrame: 0,
    loop: true,
    onionSkinEnabled: true,
    onionSkinBefore: 1,
    onionSkinAfter: 1,
    onionSkinOpacity: 0.25,
  };
}

export function createDefaultMaterial(): StrokeMaterialConfig {
  return {
    color: '#1e293b',
    opacity: 1,
    mode: 'shaded',
    pattern: 'none',
    patternIntensity: 0.6,
    patternAngle: 0,
    patternContrast: 0.5,
    patternScale: 1,
  };
}

export function createDefaultProject(id: string, name = 'Untitled Sketch'): GuratProject {
  const defaultGroupId = 'group-1';
  return {
    schemaVersion: 3,
    app: 'gurat',
    id,
    name,
    updatedAt: Date.now(),
    activeGroupId: defaultGroupId,
    activeGuideId: null,
    activeCanvasId: null,
    defaultPlaneMode: 'view',
    guideLock: false,
    isolateGuide: false,
    camera: {
      target: [0, 0, 0],
      azimuth: Math.PI / 4,
      polar: Math.PI / 3,
      distance: 10,
      fov: 37.8493,
    },
    environment: {
      presetId: 'paper-white',
      backgroundColor: '#f5f5f7',
      showGrid: true,
      gridOpacity: 0.35,
      lightAzimuth: Math.PI / 4,
      lightElevation: Math.PI / 3,
      shadowsEnabled: true,
      sunMode: 'sun',
      toonShading: false,
      bloomEnabled: false,
      bloomStrength: 0.65,
      paperGrainEnabled: false,
      paperGrainIntensity: 0.18,
      surfaceTexture: 'smooth',
      contextFadeEnabled: false,
      dofEnabled: false,
      dofFocus: 10,
      dofAperture: 0.002,
      pixelateEnabled: false,
      pixelateSize: 4,
    },
    mirror: {
      enabled: false,
      axis: 'x',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
    },
    groups: [
      {
        id: defaultGroupId,
        name: 'Group 1',
        color: '#3b82f6',
        visible: true,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
    ],
    guides: [],
    canvases: [],
    fills: [],
    bookmarks: [],
    lights: [],
    strokes: [],
  };
}
