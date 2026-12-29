export type Vec3 = [number, number, number];

export interface StrokePoint {
  position: Vec3;
  normal: Vec3;
  pressure: number;
  tilt: [number, number];
  t: number;
}

export type MaterialMode = 'shaded' | 'shadeless' | 'glow' | 'cutout';

export type PatternType = 'none' | 'dot' | 'line' | 'cross' | 'terrazzo' | 'stippled';

export type GrainTextureId =
  | 'solid'
  | 'pencil'
  | 'charcoal'
  | 'gouache'
  | 'watercolor'
  | 'bristle'
  | 'leaf'
  | 'spray'
  | 'dot';

export interface StrokeMaterialConfig {
  color: string;
  opacity: number;
  mode: MaterialMode;
  pattern: PatternType;
  patternIntensity: number;
  patternAngle: number;
  patternContrast: number;
  patternScale: number;
}

export interface StrokeData {
  id: string;
  groupId: string;
  guideId: string | null;
  brushId: string;
  size: number;
  material: StrokeMaterialConfig;
  points: StrokePoint[];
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
}

export interface GroupData {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  locked: boolean;
  parentId: string | null;
}

export interface EnvironmentConfig {
  presetId: string;
  backgroundColor: string;
  showGrid: boolean;
  gridOpacity: number;
  lightAzimuth: number;
  lightElevation: number;
  shadowsEnabled: boolean;
}

export interface MirrorPlaneConfig {
  enabled: boolean;
  axis: 'x' | 'y' | 'z';
  position: Vec3;
  rotation: Vec3;
}

export interface CameraState {
  target: Vec3;
  azimuth: number;
  polar: number;
  distance: number;
  fov: number;
}

export type ToolId = 'draw' | 'shape' | 'erase' | 'vacuum' | 'select';

export type ShapeKind = 'line' | 'circle' | 'ellipse';

export type NavigationMode = 'mouse' | 'trackpad';

export type ThemeMode = 'light' | 'dark';

export type DefaultPlaneMode = 'ground' | 'view';

export interface GuratProject {
  schemaVersion: 1;
  app: 'gurat';
  id: string;
  name: string;
  updatedAt: number;
  activeGroupId: string;
  activeGuideId: string | null;
  defaultPlaneMode: DefaultPlaneMode;
  guideLock: boolean;
  isolateGuide: boolean;
  camera: CameraState;
  environment: EnvironmentConfig;
  mirror: MirrorPlaneConfig;
  groups: GroupData[];
  guides: GuideData[];
  strokes: StrokeData[];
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
    schemaVersion: 1,
    app: 'gurat',
    id,
    name,
    updatedAt: Date.now(),
    activeGroupId: defaultGroupId,
    activeGuideId: null,
    defaultPlaneMode: 'ground',
    guideLock: false,
    isolateGuide: false,
    camera: {
      target: [0, 0, 0],
      azimuth: Math.PI / 4,
      polar: Math.PI / 3,
      distance: 10,
      fov: 45,
    },
    environment: {
      presetId: 'paper-white',
      backgroundColor: '#f5f5f7',
      showGrid: true,
      gridOpacity: 0.35,
      lightAzimuth: Math.PI / 4,
      lightElevation: Math.PI / 3,
      shadowsEnabled: true,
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
      },
    ],
    guides: [],
    strokes: [],
  };
}
