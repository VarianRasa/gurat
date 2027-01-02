import { BRUSH_PACKS, BRUSH_PRESETS } from '../brushes/BrushPresets';
import {
  createDefaultAnimationConfig,
  createDefaultMaterial,
  createDefaultRadialSymmetry,
  type AnimationConfig,
  type AnimationFps,
  type AssetDefinitionData,
  type AssetInstanceData,
  type CameraBookmark,
  type CameraProjection,
  type CameraState,
  type CanvasLayerData,
  type CanvasPlaneData,
  type CustomBrushDefinition,
  type DimensionAnnotationData,
  type DrawingGuideConfig,
  type ExtrudedVolumeData,
  type FillPolygonData,
  type GroupData,
  type GroupModifiers,
  type GuideData,
  type GuratProject,
  type MaterialMode,
  type MotionEasing,
  type MotionKeyframe,
  type PatternType,
  type SceneLightData,
  type StencilInstanceData,
  type StoryboardShotData,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../core/types';
import type { ComicDocument, ComicPanel, Decoration } from '../comic/ComicDocument';
import { paintDabsOnPlaneRecord, type HeadlessPixelDab } from '../pixel/PlanePaintRecord';
import type { PixelTool } from '../pixel/PixelTools';
import {
  buildStrokePointsWithTaper,
  generateShapePolyline,
  project2DToPlane,
  sampleSmoothPolyline,
  type ShapeSpec,
} from './geometryHelpers';
import {
  buildExtrudedShape3D,
  buildHouse3D,
  buildMountainRange3D,
  buildTree3D,
  type AddHouseArgs,
  type AddMountainRangeArgs,
  type AddTreeArgs,
  type ExtrudeShapeArgs,
} from './procedural3d';
import {
  EMPTY_PANEL_IMAGE_DATA_URL,
  MAX_HEADLESS_SERIALIZED_BYTES,
  cloneProjectData,
  createHeadlessProjectFromTemplate,
  serializeHeadlessProject,
} from './projectValidation';
import { GURAT_DRAWING_HANDBOOK } from './toolCatalog';
import {
  type GuratAiToolName,
  type GuratCommandExecutor,
  type ToolCallResult,
  type ToolDiffSummary,
  type ToolErrorCode,
  type ToolExecutionMode,
} from './types';
import { AI_LIMITS, isUnsafeObjectKey, validateToolArgs } from './validators';

export interface HeadlessProjectSummary {
  id: string;
  name: string;
  updatedAt?: number;
}

export interface HeadlessProjectCallbacks {
  listProjects?: () => Promise<HeadlessProjectSummary[]>;
  createProject?: (name: string, templateId?: string) => Promise<GuratProject>;
  openProject?: (projectId: string) => Promise<GuratProject | null>;
  saveProject?: (project: GuratProject) => Promise<{ ok: boolean; error?: string }>;
  renameProject?: (projectId: string, name: string) => Promise<{ ok: boolean; error?: string }>;
}

export interface HeadlessExecOptions {
  mode?: ToolExecutionMode;
  projectCallbacks?: HeadlessProjectCallbacks;
  previousProject?: GuratProject;
}

export interface HeadlessExecResult {
  project: GuratProject;
  result: ToolCallResult;
  changed: boolean;
}

interface ExecutorToolState {
  studio: 'draw' | 'vector' | 'pixel' | 'comic';
  brushId: string;
  dimensionMode: '2d' | '3d';
  size: number;
  color: string;
  opacity: number;
  materialMode: MaterialMode;
  pattern: PatternType;
  projection: CameraProjection;
}

const DEFAULT_TOOL_STATE: ExecutorToolState = {
  studio: 'draw',
  brushId: 'technical-pen',
  dimensionMode: '3d',
  size: 0.04,
  color: '#1e293b',
  opacity: 1,
  materialMode: 'shaded',
  pattern: 'none',
  projection: 'perspective',
};

const STARTER_ASSET_DEFS: readonly AssetDefinitionData[] = Object.freeze([
  {
    id: 'asset-cafe-chair',
    name: 'Cafe Chair (45 x 45 x 82 cm)',
    category: 'furniture',
    widthMeters: 0.45,
    depthMeters: 0.45,
    heightMeters: 0.82,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 72,
    primitiveRecipe: 'chair',
    color: '#9a6b43',
  },
  {
    id: 'asset-cafe-table',
    name: 'Cafe Table (80 x 80 x 75 cm)',
    category: 'furniture',
    widthMeters: 0.8,
    depthMeters: 0.8,
    heightMeters: 0.75,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 60,
    primitiveRecipe: 'table',
    color: '#b58454',
  },
  {
    id: 'asset-pendant-lamp',
    name: 'Pendant Lamp (35 x 35 x 45 cm)',
    category: 'lighting',
    widthMeters: 0.35,
    depthMeters: 0.35,
    heightMeters: 0.45,
    sourceAttribution: 'Gurat Original Parametric Lighting',
    license: 'CC0 / Built-in',
    triangleCount: 48,
    primitiveRecipe: 'lamp',
    color: '#f59e0b',
  },
  {
    id: 'asset-potted-plant',
    name: 'Potted Plant (50 x 50 x 120 cm)',
    category: 'vegetation',
    widthMeters: 0.5,
    depthMeters: 0.5,
    heightMeters: 1.2,
    sourceAttribution: 'Gurat Original Parametric Vegetation',
    license: 'CC0 / Built-in',
    triangleCount: 64,
    primitiveRecipe: 'plant',
    color: '#2e7d32',
  },
  {
    id: 'asset-double-bed',
    name: 'Double Bed (180 x 200 x 55 cm)',
    category: 'furniture',
    widthMeters: 1.8,
    depthMeters: 2.0,
    heightMeters: 0.55,
    sourceAttribution: 'Gurat Original Parametric Furniture',
    license: 'CC0 / Built-in',
    triangleCount: 36,
    primitiveRecipe: 'bed',
    color: '#cbd5e1',
  },
]);

const GROUP_COLOR_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
  '#84cc16',
];

const DEFAULT_UNDO_HISTORY_LIMIT = 50;
const MAX_EXPANDED_STROKES = 500;
const MAX_EXPANDED_POINTS = 50_000;
const MAX_ANIMATION_FRAME_COUNT = 240;
const COMIC_ITEM_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

let idCounter = 0;

function makeId(prefix: string): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}-${rand}`;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function addVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function scaleVec3(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

function dotVec3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function crossVec3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function normalizeVec3(v: Vec3, fallback: Vec3 = [0, 0, 1]): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-8) return [fallback[0], fallback[1], fallback[2]];
  return [v[0] / len, v[1] / len, v[2] / len];
}

function applyEulerXYZ(v: Vec3, euler: Vec3): Vec3 {
  const [rx, ry, rz] = euler;
  const cz = Math.cos(rz);
  const sz = Math.sin(rz);
  const x1 = v[0] * cz - v[1] * sz;
  const y1 = v[0] * sz + v[1] * cz;
  const z1 = v[2];

  const cy = Math.cos(ry);
  const sy = Math.sin(ry);
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;

  const cx = Math.cos(rx);
  const sx = Math.sin(rx);
  return [x2, y2 * cx - z2 * sx, y2 * sx + z2 * cx];
}

function rotateAroundAxis(v: Vec3, axis: Vec3, angleRad: number): Vec3 {
  const k = normalizeVec3(axis, [0, 1, 0]);
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  const kCrossV = crossVec3(k, v);
  const kDotV = dotVec3(k, v);
  return [
    v[0] * c + kCrossV[0] * s + k[0] * kDotV * (1 - c),
    v[1] * c + kCrossV[1] * s + k[1] * kDotV * (1 - c),
    v[2] * c + kCrossV[2] * s + k[2] * kDotV * (1 - c),
  ];
}

function buildPlaneBasis(normal?: Vec3, tangent?: Vec3): { u: Vec3; v: Vec3; n: Vec3 } {
  const n = normalizeVec3(normal ?? [0, 0, 1], [0, 0, 1]);
  const seed: Vec3 = tangent ?? (Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
  const proj = subVec3(seed, scaleVec3(n, dotVec3(seed, n)));
  const u = normalizeVec3(
    tangent !== undefined ? proj : crossVec3(seed, n),
    Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0],
  );
  const v = normalizeVec3(crossVec3(n, u), [0, 1, 0]);
  return { u, v, n };
}

function hexToLinearRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return [toLinear(r), toLinear(g), toLinear(b)];
}

function defaultGroupModifiers(): GroupModifiers {
  return {
    boilEnabled: false,
    boilAmplitude: 0.025,
    boilSpeed: 10,
    buildOnEnabled: false,
    buildOnProgress: 1,
    outlineEnabled: false,
    outlineWidth: 1.32,
    outlineColor: '#14161a',
  };
}

function ensureOk(
  tool: GuratAiToolName,
  mode: ToolExecutionMode,
  summary: string,
  data?: Record<string, unknown>,
  diff?: ToolDiffSummary,
): ToolCallResult {
  return {
    ok: true,
    tool,
    executionMode: mode,
    summary,
    ...(data ? { data } : {}),
    ...(diff ? { diff } : {}),
  };
}

function ensureFail(
  tool: GuratAiToolName,
  mode: ToolExecutionMode,
  errorCode: ToolErrorCode,
  error: string,
): ToolCallResult {
  return {
    ok: false,
    tool,
    executionMode: mode,
    summary: error,
    errorCode,
    error,
  };
}

function computeSceneBoundingBox(project: GuratProject): { min: Vec3; max: Vec3 } | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;

  const include = (p: Vec3) => {
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) return;
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[2] < minZ) minZ = p[2];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
    if (p[2] > maxZ) maxZ = p[2];
  };

  for (const stroke of project.strokes) {
    for (const pt of stroke.points) include(pt.position);
  }
  for (const fill of project.fills) {
    const { u, v } = buildPlaneBasis(fill.planeNormal, fill.planeTangent);
    for (const [pu, pv] of fill.contour) {
      include(addVec3(addVec3(fill.planeOrigin, scaleVec3(u, pu)), scaleVec3(v, pv)));
    }
  }
  for (const guide of project.guides) {
    const sx = Math.abs(guide.scale?.[0] ?? 1) * 0.5;
    const sy = Math.abs(guide.scale?.[1] ?? 1) * 0.5;
    const sz = Math.abs(guide.scale?.[2] ?? 1) * 0.5;
    include([guide.position[0] - sx, guide.position[1] - sy, guide.position[2] - sz]);
    include([guide.position[0] + sx, guide.position[1] + sy, guide.position[2] + sz]);
  }
  for (const vol of project.volumes ?? []) {
    const { u, v, n } = buildPlaneBasis(vol.planeNormal, vol.planeTangent);
    for (const [pu, pv] of vol.contour) {
      const base = addVec3(addVec3(vol.planeOrigin, scaleVec3(u, pu)), scaleVec3(v, pv));
      include(base);
      include(addVec3(base, scaleVec3(n, vol.heightMeters)));
    }
  }
  for (const inst of project.assetInstances ?? []) {
    const sx = Math.abs(inst.scale?.[0] ?? 1) * 0.5;
    const sy = Math.abs(inst.scale?.[1] ?? 1);
    const sz = Math.abs(inst.scale?.[2] ?? 1) * 0.5;
    include([inst.position[0] - sx, inst.position[1], inst.position[2] - sz]);
    include([inst.position[0] + sx, inst.position[1] + sy, inst.position[2] + sz]);
  }
  for (const canvas of project.canvases ?? []) {
    const hw = Math.abs((canvas.width ?? 2) * (canvas.scale?.[0] ?? 1)) * 0.5;
    const hh = Math.abs((canvas.height ?? 2) * (canvas.scale?.[1] ?? 1)) * 0.5;
    const rot: Vec3 = canvas.rotation ?? [0, 0, 0];
    const pos: Vec3 = canvas.position ?? [0, 0, 0];
    for (const [lx, ly] of [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ] as Array<[number, number]>) {
      include(addVec3(pos, applyEulerXYZ([lx, ly, 0], rot)));
    }
  }

  if (!Number.isFinite(minX)) return null;
  return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
}

function applyCameraViewAngles(cam: CameraState, view: string): void {
  switch (view) {
    case 'front':
      cam.azimuth = 0;
      cam.polar = Math.PI / 2;
      break;
    case 'back':
      cam.azimuth = Math.PI;
      cam.polar = Math.PI / 2;
      break;
    case 'left':
      cam.azimuth = -Math.PI / 2;
      cam.polar = Math.PI / 2;
      break;
    case 'right':
      cam.azimuth = Math.PI / 2;
      cam.polar = Math.PI / 2;
      break;
    case 'top':
      cam.azimuth = 0;
      cam.polar = 0.08;
      break;
    case 'bottom':
      cam.azimuth = 0;
      cam.polar = Math.PI - 0.08;
      break;
    case 'hero':
      cam.azimuth = Math.PI * 0.22;
      cam.polar = Math.PI * 0.36;
      break;
    case 'iso':
      cam.azimuth = Math.PI / 4;
      cam.polar = Math.atan(Math.sqrt(2));
      break;
    case 'keep':
    default:
      break;
  }
}

function fitCameraToSceneBounds(
  project: GuratProject,
  cam: CameraState,
  padding = 1.35,
): { framed: boolean; bounds: { min: Vec3; max: Vec3 } | null } {
  const box = computeSceneBoundingBox(project);
  if (!box) return { framed: false, bounds: null };
  cam.target = [
    (box.min[0] + box.max[0]) * 0.5,
    (box.min[1] + box.max[1]) * 0.5,
    (box.min[2] + box.max[2]) * 0.5,
  ];
  const dx = box.max[0] - box.min[0];
  const dy = box.max[1] - box.min[1];
  const dz = box.max[2] - box.min[2];
  const radius = Math.max(0.6, Math.hypot(dx, dy, dz) * 0.5);
  const fovRad = (clamp(cam.fov || 37.85, 15, 90) * Math.PI) / 180;
  const safePad = clamp(padding, 1.05, 3.0);
  cam.distance = Math.max(2.0, (radius / Math.sin(fovRad * 0.5)) * safePad);
  return { framed: true, bounds: box };
}

function mirrorStroke(stroke: StrokeData, project: GuratProject): StrokeData {
  const axisVec: Vec3 =
    project.mirror.axis === 'y'
      ? [0, 1, 0]
      : project.mirror.axis === 'z'
        ? [0, 0, 1]
        : [1, 0, 0];
  const planeNormal = normalizeVec3(applyEulerXYZ(axisVec, project.mirror.rotation), axisVec);
  const origin = project.mirror.position;

  const reflectPoint = (p: Vec3): Vec3 => {
    const rel = subVec3(p, origin);
    const d = dotVec3(rel, planeNormal);
    return subVec3(p, scaleVec3(planeNormal, 2 * d));
  };
  const reflectNormal = (n: Vec3): Vec3 => {
    const d = dotVec3(n, planeNormal);
    return normalizeVec3(subVec3(n, scaleVec3(planeNormal, 2 * d)), n);
  };

  return {
    ...stroke,
    id: makeId('stroke'),
    material: { ...stroke.material },
    points: stroke.points.map((pt) => ({
      ...pt,
      position: reflectPoint(pt.position),
      normal: reflectNormal(pt.normal),
      tilt: [pt.tilt[0], pt.tilt[1]],
    })),
  };
}

function radialCopies(stroke: StrokeData, project: GuratProject): StrokeData[] {
  const radial = project.radialSymmetry;
  if (!radial || !radial.enabled || radial.count < 2) return [];
  const axisVec: Vec3 =
    radial.axis === 'x' ? [1, 0, 0] : radial.axis === 'z' ? [0, 0, 1] : [0, 1, 0];
  const copies: StrokeData[] = [];
  for (let k = 1; k < radial.count; k++) {
    const angle = (k * Math.PI * 2) / radial.count;
    copies.push({
      ...stroke,
      id: makeId('stroke'),
      material: { ...stroke.material },
      points: stroke.points.map((pt) => ({
        ...pt,
        position: addVec3(rotateAroundAxis(subVec3(pt.position, radial.origin), axisVec, angle), radial.origin),
        normal: normalizeVec3(rotateAroundAxis(pt.normal, axisVec, angle), pt.normal),
        tilt: [pt.tilt[0], pt.tilt[1]],
      })),
    });
  }
  return copies;
}

function sampleCubicBezier(p0: Vec3, c1: Vec3, c2: Vec3, p3: Vec3, t: number): Vec3 {
  const u = 1 - t;
  const u2 = u * u;
  const u3 = u2 * u;
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    u3 * p0[0] + 3 * u2 * t * c1[0] + 3 * u * t2 * c2[0] + t3 * p3[0],
    u3 * p0[1] + 3 * u2 * t * c1[1] + 3 * u * t2 * c2[1] + t3 * p3[1],
    u3 * p0[2] + 3 * u2 * t * c1[2] + 3 * u * t2 * c2[2] + t3 * p3[2],
  ];
}

function makeDefaultComic(): ComicDocument {
  return {
    pages: [{ chapter: 1, items: [] }],
    width: 148,
    height: 210,
    dpi: 300,
    margin: 10,
    bleed: 3,
    rtl: true,
  };
}

function resolveComicPageIndex(comic: ComicDocument, pageId?: string): number {
  if (!pageId) return 0;
  const m = /^page-(\d+)$/i.exec(pageId.trim());
  if (m) {
    const idx = Number(m[1]) - 1;
    if (idx >= 0 && idx < comic.pages.length) return idx;
  }
  const numeric = Number(pageId);
  if (Number.isInteger(numeric) && numeric >= 0 && numeric < comic.pages.length) {
    return numeric;
  }
  return -1;
}

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function renderHeadlessSvg(
  project: GuratProject,
  width: number,
  height: number,
  projection: CameraProjection,
  transparent: boolean,
): string {
  const cam = project.camera;
  const target = cam.target;
  const sinP = Math.sin(cam.polar);
  const camPos: Vec3 = [
    target[0] + cam.distance * sinP * Math.sin(cam.azimuth),
    target[1] + cam.distance * Math.cos(cam.polar),
    target[2] + cam.distance * sinP * Math.cos(cam.azimuth),
  ];
  const forward = normalizeVec3(subVec3(target, camPos), [0, 0, -1]);
  const worldUp: Vec3 = Math.abs(forward[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0];
  const right = normalizeVec3(crossVec3(forward, worldUp), [1, 0, 0]);
  const up = normalizeVec3(crossVec3(right, forward), [0, 1, 0]);
  const fovRad = (cam.fov * Math.PI) / 180;
  const focal = (height * 0.5) / Math.max(0.05, Math.tan(fovRad * 0.5));
  const orthoScale = height / Math.max(0.2, 2 * cam.distance * Math.tan(fovRad * 0.5));

  const projectPoint = (p: Vec3): { x: number; y: number; depth: number } | null => {
    const rel = subVec3(p, camPos);
    const z = dotVec3(rel, forward);
    const rx = dotVec3(rel, right);
    const ry = dotVec3(rel, up);
    if (projection === 'orthographic') {
      return { x: width * 0.5 + rx * orthoScale, y: height * 0.5 - ry * orthoScale, depth: z };
    }
    if (z <= 0.05) return null;
    return {
      x: width * 0.5 + (rx / z) * focal,
      y: height * 0.5 - (ry / z) * focal,
      depth: z,
    };
  };

  const hiddenGroups = new Set(project.groups.filter((g) => !g.visible).map((g) => g.id));
  const drawables: Array<{ depth: number; markup: string }> = [];

  for (const fill of project.fills) {
    if (hiddenGroups.has(fill.groupId)) continue;
    const { u, v } = buildPlaneBasis(fill.planeNormal, fill.planeTangent);
    const toWorld = ([pu, pv]: [number, number]): Vec3 =>
      addVec3(addVec3(fill.planeOrigin, scaleVec3(u, pu)), scaleVec3(v, pv));
    const rings = [fill.contour, ...(fill.holes ?? [])];
    const parts: string[] = [];
    let depthSum = 0;
    let depthCount = 0;
    for (const ring of rings) {
      const cmds: string[] = [];
      for (let i = 0; i < ring.length; i++) {
        const proj = projectPoint(toWorld(ring[i]));
        if (!proj) continue;
        depthSum += proj.depth;
        depthCount++;
        cmds.push(`${cmds.length === 0 ? 'M' : 'L'}${proj.x.toFixed(1)} ${proj.y.toFixed(1)}`);
      }
      if (cmds.length >= 3) parts.push(`${cmds.join(' ')} Z`);
    }
    if (parts.length > 0 && depthCount > 0) {
      drawables.push({
        depth: depthSum / depthCount,
        markup: `<path d="${parts.join(' ')}" fill="${xmlEscape(fill.material.color)}" fill-opacity="${fill.material.opacity.toFixed(3)}" fill-rule="evenodd" stroke="none"/>`,
      });
    }
  }

  for (const stroke of project.strokes) {
    if (hiddenGroups.has(stroke.groupId) || stroke.points.length === 0) continue;
    const projected: Array<{ x: number; y: number; depth: number }> = [];
    for (const pt of stroke.points) {
      const p = projectPoint(pt.position);
      if (p) projected.push(p);
    }
    if (projected.length === 0) continue;
    const avgDepth = projected.reduce((acc, p) => acc + p.depth, 0) / projected.length;
    const sw = Math.max(
      1,
      projection === 'orthographic'
        ? stroke.size * orthoScale
        : (stroke.size / Math.max(0.2, avgDepth)) * focal,
    );
    const ptsAttr = projected.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const markup =
      projected.length === 1
        ? `<circle cx="${projected[0].x.toFixed(1)}" cy="${projected[0].y.toFixed(1)}" r="${(sw * 0.5).toFixed(2)}" fill="${xmlEscape(stroke.material.color)}" fill-opacity="${stroke.material.opacity.toFixed(3)}"/>`
        : `<polyline points="${ptsAttr}" fill="none" stroke="${xmlEscape(stroke.material.color)}" stroke-opacity="${stroke.material.opacity.toFixed(3)}" stroke-width="${sw.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    drawables.push({ depth: avgDepth, markup });
  }

  drawables.sort((a, b) => b.depth - a.depth);
  const bg = transparent
    ? ''
    : `<rect width="${width}" height="${height}" fill="${xmlEscape(project.environment.backgroundColor)}"/>`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    bg,
    ...drawables.map((d) => d.markup),
    '</svg>',
  ]
    .filter(Boolean)
    .join('\n');
}

function getStrokeCentroid(stroke: StrokeData): Vec3 {
  if (stroke.points.length === 0) return [0, 0, 0];
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const p of stroke.points) {
    sx += p.position[0];
    sy += p.position[1];
    sz += p.position[2];
  }
  const inv = 1 / stroke.points.length;
  return [sx * inv, sy * inv, sz * inv];
}

function transformStrokeInPlace(
  stroke: StrokeData,
  args: Record<string, unknown>,
): void {
  const translate = args.translate as Vec3 | undefined;
  const rotate = args.rotate as Vec3 | undefined;
  const scale = args.scale as Vec3 | undefined;
  if (translate || rotate || scale) {
    const center = getStrokeCentroid(stroke);
    stroke.points = stroke.points.map((pt) => {
      let pos: Vec3 = [pt.position[0], pt.position[1], pt.position[2]];
      let norm: Vec3 = [pt.normal[0], pt.normal[1], pt.normal[2]];
      if (scale) {
        const rel = subVec3(pos, center);
        pos = addVec3(center, [rel[0] * scale[0], rel[1] * scale[1], rel[2] * scale[2]]);
      }
      if (rotate) {
        const rel = subVec3(pos, center);
        pos = addVec3(center, applyEulerXYZ(rel, rotate));
        norm = normalizeVec3(applyEulerXYZ(norm, rotate), norm);
      }
      if (translate) {
        pos = addVec3(pos, translate);
      }
      return { ...pt, position: pos, normal: norm };
    });
  }
  if (typeof args.color === 'string') stroke.material.color = args.color;
  if (typeof args.opacity === 'number') stroke.material.opacity = args.opacity;
  if (typeof args.mode === 'string') stroke.material.mode = args.mode as MaterialMode;
  if (typeof args.brushId === 'string') stroke.brushId = args.brushId;
  if (typeof args.size === 'number') stroke.size = args.size;
  if (typeof args.groupId === 'string') stroke.groupId = args.groupId;
  if (typeof args.canvasId === 'string') stroke.canvasId = args.canvasId;
  if (typeof args.frameIndex === 'number') stroke.frameIndex = args.frameIndex;
}

function findObjectById(project: GuratProject, id: string, includePoints: boolean): Record<string, unknown> | null {
  const stroke = project.strokes.find((s) => s.id === id);
  if (stroke) {
    return {
      kind: 'stroke',
      id: stroke.id,
      groupId: stroke.groupId,
      canvasId: stroke.canvasId ?? null,
      canvasLayerId: stroke.canvasLayerId ?? null,
      frameIndex: stroke.frameIndex,
      brushId: stroke.brushId,
      dimensionMode: stroke.dimensionMode,
      size: stroke.size,
      material: stroke.material,
      pointCount: stroke.points.length,
      ...(includePoints ? { points: stroke.points } : {}),
    };
  }
  const fill = project.fills.find((f) => f.id === id);
  if (fill) return { kind: 'fill', ...fill };
  const guide = project.guides.find((g) => g.id === id);
  if (guide) return { kind: 'guide', ...guide };
  const canvas = project.canvases.find((c) => c.id === id);
  if (canvas) {
    return {
      kind: 'canvas',
      ...canvas,
      layers: canvas.layers.map((l) => ({
        ...l,
        hasPlanePaint: Boolean(l.planePaint && l.planePaint.tiles.length > 0),
      })),
    };
  }
  const volume = project.volumes?.find((v) => v.id === id);
  if (volume) return { kind: 'volume', ...volume };
  const asset = project.assetInstances?.find((a) => a.id === id);
  if (asset) return { kind: 'assetInstance', ...asset };
  const light = project.lights.find((l) => l.id === id);
  if (light) return { objectKind: 'light', ...light };
  return null;
}

function checkSerializedSize(project: GuratProject): { ok: true } | { ok: false; error: string } {
  const serialized = serializeHeadlessProject(project);
  if (!serialized.ok) return { ok: false, error: serialized.error };
  return { ok: true };
}

function applySingleTool(
  project: GuratProject,
  tool: GuratAiToolName,
  args: Record<string, unknown>,
  mode: ToolExecutionMode,
  toolState: ExecutorToolState,
): { result: ToolCallResult; changed: boolean } {
  switch (tool) {
    case 'get_gurat_capabilities': {
      const includePacks = args.includeBrushPacks !== false;
      return {
        changed: false,
        result: ensureOk(tool, mode, 'Returned Gurat capabilities and drawing handbook.', {
          mode,
          coordinates: 'right-handed Y-up (+Y up, +X right, +Z toward front camera)',
          studios: ['draw', 'vector', 'pixel', 'comic'],
          limits: { ...AI_LIMITS, MAX_HEADLESS_SERIALIZED_BYTES },
          handbook: GURAT_DRAWING_HANDBOOK,
          builtInBrushCount: BRUSH_PRESETS.length,
          customBrushCount: project.customBrushes?.length ?? 0,
          headlessExports: ['gurat', 'svg'],
          liveOnlyOperations: [
            'capture_viewport',
            'export_artwork(png|jpeg|webp|obj|glb|ora)',
            'manage_3d_guides(loft|revolve)',
            'manage_comic(render_panel)',
          ],
          ...(includePacks
            ? {
                brushPacks: BRUSH_PACKS.map((p) => ({
                  id: p.id,
                  name: p.name,
                  category: p.category,
                })),
              }
            : {}),
        }),
      };
    }

    case 'inspect_scene': {
      const section = (args.section as string | undefined) ?? 'overview';
      const offset = (args.offset as number | undefined) ?? 0;
      const limit = (args.limit as number | undefined) ?? 25;
      const counts = {
        strokes: project.strokes.length,
        fills: project.fills.length,
        groups: project.groups.length,
        canvases: project.canvases.length,
        guides: project.guides.length,
        volumes: project.volumes?.length ?? 0,
        assetInstances: project.assetInstances?.length ?? 0,
        lights: project.lights.length,
        bookmarks: project.bookmarks.length,
        customBrushes: project.customBrushes?.length ?? 0,
        storyboardShots: project.storyboardShots?.length ?? 0,
        audioMarkers: project.audioMarkers?.length ?? 0,
        comicPages: project.comic?.pages.length ?? 0,
      };
      const baseData: Record<string, unknown> = {
        id: project.id,
        name: project.name,
        schemaVersion: project.schemaVersion,
        activeStudio: toolState.studio,
        activeBrushId: toolState.brushId,
        activeGroupId: project.activeGroupId,
        activeCanvasId: project.activeCanvasId,
        activeGuideId: project.activeGuideId,
        defaultPlaneMode: project.defaultPlaneMode,
        guideLock: project.guideLock,
        isolateGuide: project.isolateGuide,
        camera: project.camera,
        projection: toolState.projection,
        mirror: project.mirror,
        radialSymmetry: project.radialSymmetry ?? null,
        environment: project.environment,
        counts,
        boundingBox: computeSceneBoundingBox(project),
      };

      const paginate = <T>(items: T[]) => ({
        section,
        offset,
        limit,
        total: items.length,
        hasMore: offset + limit < items.length,
        items: items.slice(offset, offset + limit),
      });

      switch (section) {
        case 'overview':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Scene "${project.name}": ${counts.strokes} stroke(s), ${counts.fills} fill(s), ${counts.canvases} canvas(es).`, baseData),
          };
        case 'strokes':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed strokes (${offset}..${offset + limit} of ${project.strokes.length}).`, {
              ...paginate(
                project.strokes.map((s) => ({
                  id: s.id,
                  groupId: s.groupId,
                  canvasId: s.canvasId ?? null,
                  brushId: s.brushId,
                  color: s.material.color,
                  size: s.size,
                  pointCount: s.points.length,
                })),
              ),
            }),
          };
        case 'fills':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed fills (${project.fills.length} total).`, paginate(project.fills)),
          };
        case 'groups':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed groups (${project.groups.length} total).`, paginate(project.groups)),
          };
        case 'canvases':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed canvases (${project.canvases.length} total).`, paginate(
              project.canvases.map((c) => ({
                ...c,
                layers: c.layers.map((l) => ({
                  id: l.id,
                  name: l.name,
                  visible: l.visible,
                  locked: l.locked,
                  opacity: l.opacity,
                  blendMode: l.blendMode ?? 'normal',
                  paintedTileCount: l.planePaint?.tiles.length ?? 0,
                })),
              })),
            )),
          };
        case 'guides':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed guides (${project.guides.length} total).`, paginate(project.guides)),
          };
        case 'volumes':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed volumes (${counts.volumes} total).`, paginate(project.volumes ?? [])),
          };
        case 'assets':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed asset instances (${counts.assetInstances} total).`, paginate(project.assetInstances ?? [])),
          };
        case 'lights':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed lights (${counts.lights} total).`, paginate(project.lights)),
          };
        case 'bookmarks':
          return {
            changed: false,
            result: ensureOk(tool, mode, `Listed bookmarks (${counts.bookmarks} total).`, paginate(project.bookmarks)),
          };
        case 'animation':
          return {
            changed: false,
            result: ensureOk(tool, mode, 'Returned animation timeline summary.', {
              animation: project.animation ?? createDefaultAnimationConfig(),
              storyboardShots: project.storyboardShots ?? [],
              audioMarkers: project.audioMarkers ?? [],
            }),
          };
        case 'comic':
          return {
            changed: false,
            result: ensureOk(tool, mode, 'Returned comic summary.', {
              comic: project.comic
                ? {
                    width: project.comic.width,
                    height: project.comic.height,
                    dpi: project.comic.dpi,
                    rtl: project.comic.rtl,
                    pages: project.comic.pages.map((p, i) => ({
                      pageId: `page-${i + 1}`,
                      chapter: p.chapter,
                      itemCount: p.items.length,
                      items: p.items.map((it) => ({ id: it.id, kind: it.kind, x: it.x, y: it.y, width: it.width, height: it.height })),
                    })),
                  }
                : null,
            }),
          };
        default:
          return {
            changed: false,
            result: ensureOk(tool, mode, `Scene "${project.name}" overview.`, baseData),
          };
      }
    }

    case 'capture_viewport':
      return {
        changed: false,
        result: ensureFail(
          tool,
          mode,
          'REQUIRES_LIVE_BROWSER',
          'capture_viewport requires a live browser WebGL viewport.',
        ),
      };

    case 'list_brushes': {
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
      const category = args.category as string | undefined;
      const packId = args.packId as string | undefined;
      const builder = args.builder as string | undefined;
      const shaderFx = args.shaderFx as string | undefined;
      const limit = (args.limit as number | undefined) ?? 50;

      const allBrushes = [...(project.customBrushes ?? []), ...BRUSH_PRESETS];
      const filtered = allBrushes.filter((b) => {
        if (category && b.category !== category) return false;
        if (packId && b.packId !== packId) return false;
        if (builder && b.builder !== builder) return false;
        if (shaderFx && (b.shaderFx ?? 'none') !== shaderFx) return false;
        if (query) {
          const hay = `${b.id} ${b.name} ${b.category} ${b.packId ?? ''} ${b.tags?.join(' ') ?? ''}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });
      const brushes = filtered.slice(0, limit).map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        packId: b.packId ?? null,
        builder: b.builder,
        grainTextureId: b.grainTextureId,
        defaultMaterialMode: b.defaultMaterialMode,
        defaultSize: b.defaultSize,
        defaultOpacity: b.defaultOpacity,
        shaderFx: b.shaderFx ?? 'none',
        isBuiltIn: b.isBuiltIn ?? false,
      }));
      return {
        changed: false,
        result: ensureOk(tool, mode, `Found ${filtered.length} matching brush(es); returning ${brushes.length}.`, {
          total: filtered.length,
          brushes,
        }),
      };
    }

    case 'get_object_details': {
      const ids = args.ids as string[];
      const includePoints = Boolean(args.includePoints);
      const objects: Record<string, unknown>[] = [];
      const missingIds: string[] = [];
      for (const id of ids) {
        const found = findObjectById(project, id, includePoints);
        if (found) objects.push(found);
        else missingIds.push(id);
      }
      return {
        changed: false,
        result: ensureOk(tool, mode, `Retrieved ${objects.length} object(s); ${missingIds.length} missing.`, {
          objects,
          missingIds,
        }),
      };
    }

    case 'configure_tool': {
      let projectMutated = false;
      if (typeof args.studio === 'string') toolState.studio = args.studio as ExecutorToolState['studio'];
      if (typeof args.brushId === 'string') toolState.brushId = args.brushId;
      if (typeof args.dimensionMode === 'string') {
        toolState.dimensionMode = args.dimensionMode as '2d' | '3d';
      }
      if (typeof args.size === 'number') toolState.size = args.size;
      if (typeof args.color === 'string') toolState.color = args.color;
      if (typeof args.opacity === 'number') toolState.opacity = args.opacity;
      if (typeof args.materialMode === 'string') toolState.materialMode = args.materialMode as MaterialMode;
      if (typeof args.pattern === 'string') toolState.pattern = args.pattern as PatternType;
      if (typeof args.defaultPlaneMode === 'string') {
        project.defaultPlaneMode = args.defaultPlaneMode as GuratProject['defaultPlaneMode'];
        projectMutated = true;
      }
      if (args.mirror && typeof args.mirror === 'object') {
        const m = args.mirror as Partial<GuratProject['mirror']>;
        project.mirror = {
          enabled: typeof m.enabled === 'boolean' ? m.enabled : project.mirror.enabled,
          axis: m.axis ?? project.mirror.axis,
          position: m.position ? [...m.position] : [...project.mirror.position],
          rotation: m.rotation ? [...m.rotation] : [...project.mirror.rotation],
        };
        projectMutated = true;
      }
      if (args.radialSymmetry && typeof args.radialSymmetry === 'object') {
        const r = args.radialSymmetry as Partial<NonNullable<GuratProject['radialSymmetry']>>;
        const current = project.radialSymmetry ?? createDefaultRadialSymmetry();
        project.radialSymmetry = {
          enabled: typeof r.enabled === 'boolean' ? r.enabled : current.enabled,
          axis: r.axis ?? current.axis,
          count: typeof r.count === 'number' ? Math.round(clamp(r.count, 3, 16)) : current.count,
          origin: r.origin ? [...r.origin] : [...current.origin],
        };
        projectMutated = true;
      }
      if (projectMutated) project.updatedAt = Date.now();
      return {
        changed: projectMutated,
        result: ensureOk(tool, mode, 'Updated active tool configuration.', {
          toolState: { ...toolState },
          defaultPlaneMode: project.defaultPlaneMode,
          mirror: project.mirror,
          radialSymmetry: project.radialSymmetry ?? null,
        }),
      };
    }

    case 'draw_strokes': {
      const specs = args.strokes as Record<string, unknown>[];
      const defaultGroupId =
        typeof args.groupId === 'string' ? args.groupId : project.activeGroupId;
      const explicitDefaultCanvasId =
        typeof args.canvasId === 'string' ? args.canvasId : null;
      const defaultCanvasLayerId =
        typeof args.canvasLayerId === 'string' ? args.canvasLayerId : null;
      const defaultFrameIndex =
        typeof args.frameIndex === 'number' ? args.frameIndex : undefined;
      const applyMirror = Boolean(args.applyMirror && project.mirror.enabled);
      const applyRadial = Boolean(args.applyRadial && project.radialSymmetry?.enabled);
      const symFactor =
        (applyMirror ? 2 : 1) * (applyRadial ? Math.max(1, project.radialSymmetry?.count ?? 1) : 1);

      const estimatedStrokes = specs.length * symFactor;
      let estimatedPointsPerCopy = 0;
      for (const spec of specs) {
        const rawLen = Array.isArray(spec.points2d)
          ? spec.points2d.length
          : (spec.points as Vec3[]).length;
        const closed = Boolean(spec.closed);
        if (spec.smooth) {
          const steps = Math.max(1, Math.min(32, Math.floor((spec.samplesPerSegment as number | undefined) ?? 4)));
          estimatedPointsPerCopy += rawLen === 2 ? steps + 1 : (closed ? rawLen : rawLen - 1) * steps + 1;
        } else {
          estimatedPointsPerCopy += rawLen + (closed ? 1 : 0);
        }
      }
      if (
        estimatedStrokes > MAX_EXPANDED_STROKES ||
        estimatedPointsPerCopy * symFactor > MAX_EXPANDED_POINTS
      ) {
        return {
          changed: false,
          result: ensureFail(
            tool,
            mode,
            'PAYLOAD_TOO_LARGE',
            `Expanded draw_strokes batch (${estimatedStrokes} strokes, ~${estimatedPointsPerCopy * symFactor} points) exceeds budget (${MAX_EXPANDED_STROKES} strokes, ${MAX_EXPANDED_POINTS} points).`,
          ),
        };
      }

      const created: StrokeData[] = [];
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        const explicitCanvasId =
          typeof spec.canvasId === 'string' ? spec.canvasId : explicitDefaultCanvasId;
        const is2d = Array.isArray(spec.points2d);
        const targetCanvasId = is2d
          ? (explicitCanvasId ?? project.activeCanvasId)
          : explicitCanvasId;
        let positions: Vec3[];
        let defaultNormal: Vec3 = (spec.normal as Vec3 | undefined) ?? [0, 0, 1];
        let dimensionMode: '2d' | '3d' =
          (spec.dimensionMode as '2d' | '3d' | undefined) ?? toolState.dimensionMode;

        if (is2d) {
          const canvas = project.canvases.find((c) => c.id === targetCanvasId);
          if (!canvas) {
            return {
              changed: false,
              result: ensureFail(
                tool,
                mode,
                'NOT_FOUND',
                `Stroke ${i}: target canvas "${String(targetCanvasId)}" was not found.`,
              ),
            };
          }
          const pts2d = spec.points2d as Array<[number, number]>;
          positions = [];
          for (const [u, v] of pts2d) {
            const proj = project2DToPlane(u, v, canvas);
            positions.push(proj.position);
            defaultNormal = proj.normal;
          }
          dimensionMode = (spec.dimensionMode as '2d' | '3d' | undefined) ?? '2d';
        } else {
          positions = (spec.points as Vec3[]).map((p) => [p[0], p[1], p[2]]);
        }

        const closed = Boolean(spec.closed);
        if (spec.smooth) {
          const samplesPerSeg = (spec.samplesPerSegment as number | undefined) ?? 4;
          positions = sampleSmoothPolyline(positions, samplesPerSeg, closed);
        } else if (closed && positions.length >= 2) {
          const first = positions[0];
          const last = positions[positions.length - 1];
          if (Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]) > 1e-5) {
            positions.push([first[0], first[1], first[2]]);
          }
        }

        const strokePoints = buildStrokePointsWithTaper(positions, {
          normal: defaultNormal,
          basePressure: (spec.basePressure as number | undefined) ?? 0.85,
          taperStart: (spec.taperStart as number | undefined) ?? 0.12,
          taperEnd: (spec.taperEnd as number | undefined) ?? 0.12,
        });

        const canvasObj = targetCanvasId
          ? project.canvases.find((c) => c.id === targetCanvasId)
          : undefined;
        const resolvedLayerId =
          typeof spec.canvasLayerId === 'string'
            ? spec.canvasLayerId
            : defaultCanvasLayerId ?? canvasObj?.activeLayerId ?? null;
        const resolvedFrame =
          typeof spec.frameIndex === 'number' ? spec.frameIndex : defaultFrameIndex;

        const baseStroke: StrokeData = {
          id: makeId('stroke'),
          groupId: typeof spec.groupId === 'string' ? spec.groupId : defaultGroupId,
          guideId: project.activeGuideId,
          ...(targetCanvasId ? { canvasId: targetCanvasId } : {}),
          ...(resolvedLayerId ? { canvasLayerId: resolvedLayerId } : {}),
          ...(resolvedFrame !== undefined ? { frameIndex: resolvedFrame } : {}),
          brushId: typeof spec.brushId === 'string' ? spec.brushId : toolState.brushId,
          dimensionMode,
          size: typeof spec.size === 'number' ? spec.size : toolState.size,
          material: {
            ...createDefaultMaterial(),
            color: typeof spec.color === 'string' ? spec.color : toolState.color,
            opacity: typeof spec.opacity === 'number' ? spec.opacity : toolState.opacity,
            mode: (spec.mode as MaterialMode | undefined) ?? toolState.materialMode,
            pattern: (spec.pattern as PatternType | undefined) ?? toolState.pattern,
            ...(typeof spec.gradientEndColor === 'string'
              ? { gradientEndColor: spec.gradientEndColor }
              : {}),
          },
          points: strokePoints,
        };

        const batch: StrokeData[] = [baseStroke];
        if (applyMirror) {
          batch.push(mirrorStroke(baseStroke, project));
        }
        if (applyRadial) {
          const snapshot = [...batch];
          for (const st of snapshot) {
            batch.push(...radialCopies(st, project));
          }
        }
        created.push(...batch);
      }

      project.strokes.push(...created);
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Created ${created.length} stroke(s).`,
          { count: created.length },
          { createdIds: created.map((s) => s.id) },
        ),
      };
    }

    case 'draw_shapes': {
      const shapes = args.shapes as Record<string, unknown>[];
      const groupId = typeof args.groupId === 'string' ? args.groupId : project.activeGroupId;
      const canvasId = typeof args.canvasId === 'string' ? args.canvasId : null;
      const canvasLayerId = typeof args.canvasLayerId === 'string' ? args.canvasLayerId : null;
      const createdIds: string[] = [];

      for (const spec of shapes) {
        const kind = spec.kind as ShapeSpec['kind'];
        const shapeSpec: ShapeSpec = {
          kind,
          center: spec.center as Vec3 | undefined,
          start: spec.start as Vec3 | undefined,
          end: spec.end as Vec3 | undefined,
          normal: spec.normal as Vec3 | undefined,
          tangent: spec.tangent as Vec3 | undefined,
          width: spec.width as number | undefined,
          height: spec.height as number | undefined,
          radius: spec.radius as number | undefined,
          radiusX: spec.radiusX as number | undefined,
          radiusY: spec.radiusY as number | undefined,
          innerRadius: spec.innerRadius as number | undefined,
          sides: spec.sides as number | undefined,
          segments: spec.segments as number | undefined,
          startAngle: spec.startAngle as number | undefined,
          endAngle: spec.endAngle as number | undefined,
          turns: spec.turns as number | undefined,
          pitch: spec.pitch as number | undefined,
        };
        const polyline = generateShapePolyline(shapeSpec);
        const shouldStroke = spec.createStroke !== false;
        const shouldFill = Boolean(spec.createFill);
        const matMode = (spec.mode as MaterialMode | undefined) ?? toolState.materialMode;
        const opacity = typeof spec.opacity === 'number' ? spec.opacity : toolState.opacity;

        if (shouldStroke && polyline.length >= 2) {
          const stroke: StrokeData = {
            id: makeId('stroke'),
            groupId,
            guideId: project.activeGuideId,
            ...(canvasId ? { canvasId } : {}),
            ...(canvasLayerId ? { canvasLayerId } : {}),
            brushId: typeof spec.brushId === 'string' ? spec.brushId : toolState.brushId,
            dimensionMode: toolState.dimensionMode,
            size: typeof spec.size === 'number' ? spec.size : toolState.size,
            material: {
              ...createDefaultMaterial(),
              color: typeof spec.color === 'string' ? spec.color : toolState.color,
              opacity,
              mode: matMode,
              pattern: toolState.pattern,
            },
            points: buildStrokePointsWithTaper(polyline, {
              normal: shapeSpec.normal ?? [0, 0, 1],
              basePressure: 0.9,
              taperStart: 0,
              taperEnd: 0,
            }),
          };
          project.strokes.push(stroke);
          createdIds.push(stroke.id);
        }

        if (shouldFill && polyline.length >= 3) {
          const origin: Vec3 = shapeSpec.center ?? [0, 0, 0];
          const { u, v, n } = buildPlaneBasis(shapeSpec.normal, shapeSpec.tangent);
          const contour: Array<[number, number]> = polyline.map((p) => {
            const rel = subVec3(p, origin);
            return [dotVec3(rel, u), dotVec3(rel, v)];
          });
          if (contour.length >= 4) {
            const first = contour[0];
            const last = contour[contour.length - 1];
            if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-5) {
              contour.pop();
            }
          }
          if (contour.length >= 3) {
            const fill: FillPolygonData = {
              id: makeId('fill'),
              groupId,
              guideId: project.activeGuideId,
              canvasId,
              canvasLayerId,
              planeOrigin: [...origin],
              planeNormal: [...n],
              planeTangent: [...u],
              contour,
              material: {
                ...createDefaultMaterial(),
                color:
                  typeof spec.fillColor === 'string'
                    ? spec.fillColor
                    : typeof spec.color === 'string'
                      ? spec.color
                      : toolState.color,
                opacity,
                mode: matMode,
              },
            };
            project.fills.push(fill);
            createdIds.push(fill.id);
          }
        }
      }

      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Created ${createdIds.length} shape object(s).`,
          { count: createdIds.length },
          { createdIds },
        ),
      };
    }

    case 'extrude_shape':
    case 'add_house':
    case 'add_mountain_range':
    case 'add_tree': {
      const groupId = typeof args.groupId === 'string' ? args.groupId : project.activeGroupId;
      const procCtx = {
        groupId,
        brushId: toolState.brushId,
        opacity: toolState.opacity,
        makeId,
      };
      const built =
        tool === 'extrude_shape'
          ? buildExtrudedShape3D(args as unknown as ExtrudeShapeArgs, procCtx)
          : tool === 'add_house'
            ? buildHouse3D(args as unknown as AddHouseArgs, procCtx)
            : tool === 'add_mountain_range'
              ? buildMountainRange3D(args as unknown as AddMountainRangeArgs, procCtx)
              : buildTree3D(args as unknown as AddTreeArgs, procCtx);

      for (const fill of built.fills) project.fills.push(fill);
      for (const stroke of built.strokes) project.strokes.push(stroke);
      project.updatedAt = Date.now();
      return {
        changed: built.createdIds.length > 0,
        result: ensureOk(
          tool,
          mode,
          built.summary,
          {
            fillCount: built.fills.length,
            strokeCount: built.strokes.length,
            totalObjects: built.createdIds.length,
          },
          { createdIds: built.createdIds },
        ),
      };
    }

    case 'draw_vector_paths': {
      const paths = args.paths as Record<string, unknown>[];
      const groupId = typeof args.groupId === 'string' ? args.groupId : project.activeGroupId;
      const canvasId = typeof args.canvasId === 'string' ? args.canvasId : null;
      const canvasLayerId = typeof args.canvasLayerId === 'string' ? args.canvasLayerId : null;
      const createdIds: string[] = [];

      for (const path of paths) {
        const anchors = path.anchors as Array<{
          position: Vec3;
          handleIn?: Vec3;
          handleOut?: Vec3;
        }>;
        const closed = Boolean(path.closed);
        const samplesPerSeg = (path.samplesPerSegment as number | undefined) ?? 8;
        const segCount = closed ? anchors.length : anchors.length - 1;
        const points: StrokePoint[] = [];

        const anchorIds = anchors.map(() => makeId('va'));
        for (let i = 0; i < segCount; i++) {
          const a = anchors[i];
          const b = anchors[(i + 1) % anchors.length];
          const c1 = a.handleOut ?? a.position;
          const c2 = b.handleIn ?? b.position;
          const segTs: number[] = [0, 0.25, 0.75];
          for (let s = 1; s < samplesPerSeg; s++) {
            const candidate = s / samplesPerSeg;
            if (!segTs.some((existing) => Math.abs(existing - candidate) < 1e-6)) {
              segTs.push(candidate);
            }
          }
          segTs.sort((x, y) => x - y);
          for (const t of segTs) {
            const pos = sampleCubicBezier(a.position, c1, c2, b.position, t);
            const pt: StrokePoint = {
              ...(t === 0 ? { vectorAnchor: anchorIds[i] } : {}),
              ...(Math.abs(t - 0.25) < 1e-9 ? { vectorQuarter: 1 as const } : {}),
              ...(Math.abs(t - 0.75) < 1e-9 ? { vectorQuarter: 3 as const } : {}),
              position: pos,
              normal: [0, 0, 1],
              pressure: 1,
              tilt: [0, 0],
              t: 0,
            };
            points.push(pt);
          }
        }
        const finalAnchor = closed ? anchors[0] : anchors[anchors.length - 1];
        const finalId = closed ? anchorIds[0] : anchorIds[anchorIds.length - 1];
        points.push({
          vectorAnchor: finalId,
          position: [...finalAnchor.position],
          normal: [0, 0, 1],
          pressure: 1,
          tilt: [0, 0],
          t: 1,
        });
        for (let i = 0; i < points.length; i++) {
          points[i].t = points.length > 1 ? i / (points.length - 1) : 0;
        }

        const stroke: StrokeData = {
          id: makeId('vec'),
          groupId,
          guideId: project.activeGuideId,
          ...(canvasId ? { canvasId } : {}),
          ...(canvasLayerId ? { canvasLayerId } : {}),
          brushId: typeof path.brushId === 'string' ? path.brushId : 'monoline-ink',
          dimensionMode: toolState.dimensionMode,
          size: typeof path.size === 'number' ? path.size : toolState.size,
          material: {
            ...createDefaultMaterial(),
            color: typeof path.color === 'string' ? path.color : toolState.color,
            opacity: typeof path.opacity === 'number' ? path.opacity : toolState.opacity,
            mode: (path.mode as MaterialMode | undefined) ?? toolState.materialMode,
          },
          points,
        };
        project.strokes.push(stroke);
        createdIds.push(stroke.id);
      }

      project.schemaVersion = 5;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Created ${createdIds.length} vector path(s).`,
          { count: createdIds.length },
          { createdIds },
        ),
      };
    }

    case 'create_fill_regions': {
      const specs = args.fills as Record<string, unknown>[];
      const defaultGroupId =
        typeof args.groupId === 'string' ? args.groupId : project.activeGroupId;
      const defaultCanvasId = typeof args.canvasId === 'string' ? args.canvasId : null;
      const defaultLayerId = typeof args.canvasLayerId === 'string' ? args.canvasLayerId : null;
      const createdIds: string[] = [];

      for (const spec of specs) {
        const fill: FillPolygonData = {
          id: makeId('fill'),
          groupId: typeof spec.groupId === 'string' ? spec.groupId : defaultGroupId,
          guideId: project.activeGuideId,
          canvasId: typeof spec.canvasId === 'string' ? spec.canvasId : defaultCanvasId,
          canvasLayerId:
            typeof spec.canvasLayerId === 'string' ? spec.canvasLayerId : defaultLayerId,
          ...(typeof spec.frameIndex === 'number' ? { frameIndex: spec.frameIndex } : {}),
          planeOrigin: (spec.planeOrigin as Vec3 | undefined)
            ? [...(spec.planeOrigin as Vec3)]
            : [0, 0, 0],
          planeNormal: normalizeVec3((spec.planeNormal as Vec3 | undefined) ?? [0, 0, 1]),
          planeTangent: normalizeVec3((spec.planeTangent as Vec3 | undefined) ?? [1, 0, 0], [1, 0, 0]),
          contour: (spec.contour as Array<[number, number]>).map((p) => [p[0], p[1]]),
          ...(Array.isArray(spec.holes)
            ? {
                holes: (spec.holes as Array<Array<[number, number]>>).map((ring) =>
                  ring.map((p) => [p[0], p[1]] as [number, number]),
                ),
              }
            : {}),
          material: {
            ...createDefaultMaterial(),
            color: typeof spec.color === 'string' ? spec.color : toolState.color,
            opacity: typeof spec.opacity === 'number' ? spec.opacity : toolState.opacity,
            mode: (spec.mode as MaterialMode | undefined) ?? toolState.materialMode,
            pattern: (spec.pattern as PatternType | undefined) ?? toolState.pattern,
          },
        };
        project.fills.push(fill);
        createdIds.push(fill.id);
      }

      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Created ${createdIds.length} fill region(s).`,
          { count: createdIds.length },
          { createdIds },
        ),
      };
    }

    case 'paint_pixel_layer': {
      const canvasId = args.canvasId as string;
      const canvas = project.canvases.find((c) => c.id === canvasId);
      if (!canvas) {
        return {
          changed: false,
          result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${canvasId}" not found.`),
        };
      }
      const targetLayerId =
        typeof args.layerId === 'string' ? args.layerId : canvas.activeLayerId;
      const layer = canvas.layers.find((l) => l.id === targetLayerId);
      if (!layer) {
        return {
          changed: false,
          result: ensureFail(
            tool,
            mode,
            'NOT_FOUND',
            `Layer "${targetLayerId}" not found on canvas "${canvasId}".`,
          ),
        };
      }

      const rawDabs = args.dabs as Record<string, unknown>[];
      const headlessDabs: HeadlessPixelDab[] = rawDabs.map((d) => {
        const dabTool = (d.tool as PixelTool | undefined) ?? 'replace';
        const color = typeof d.color === 'string' ? hexToLinearRgb(d.color) : undefined;
        const alpha =
          typeof d.alpha === 'number'
            ? d.alpha
            : color !== undefined
              ? 1
              : undefined;
        return {
          tool: dabTool,
          u: d.u as number,
          v: d.v as number,
          rx: d.rx as number,
          ry: (d.ry as number | undefined) ?? (d.rx as number),
          strength: (d.strength as number | undefined) ?? 1,
          alphaLocked: Boolean(d.alphaLocked ?? layer.alphaLock),
          ...(color !== undefined && alpha !== undefined
            ? { source: { color, alpha } }
            : {}),
        };
      });

      const nextPaint = paintDabsOnPlaneRecord(layer.planePaint, headlessDabs);
      layer.planePaint = nextPaint;
      project.schemaVersion = 5;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Applied ${headlessDabs.length} pixel dab(s) to layer "${layer.name}".`,
          { canvasId: canvas.id, layerId: layer.id, tileCount: nextPaint.tiles.length },
          { updatedIds: [layer.id] },
        ),
      };
    }

    case 'create_custom_brush': {
      const name = (args.name as string).trim().slice(0, 80);
      const id =
        typeof args.id === 'string' && args.id.trim().length > 0
          ? args.id.trim().slice(0, 80)
          : makeId('brush');
      const brush: CustomBrushDefinition = {
        id,
        name,
        category: args.category as CustomBrushDefinition['category'],
        builder: args.builder as CustomBrushDefinition['builder'],
        grainTextureId: (args.grainTextureId as CustomBrushDefinition['grainTextureId']) ?? 'solid',
        defaultMaterialMode: (args.defaultMaterialMode as MaterialMode | undefined) ?? 'shaded',
        defaultSize: clamp((args.defaultSize as number | undefined) ?? 0.06, 0.005, 1),
        defaultOpacity: clamp((args.defaultOpacity as number | undefined) ?? 1, 0.01, 1),
        taperStart: clamp((args.taperStart as number | undefined) ?? 0.08, 0, 0.5),
        taperEnd: clamp((args.taperEnd as number | undefined) ?? 0.12, 0, 0.5),
        ...(args.shaderFx ? { shaderFx: args.shaderFx as CustomBrushDefinition['shaderFx'] } : {}),
        ...(typeof args.shaderSpeed === 'number'
          ? { shaderSpeed: clamp(args.shaderSpeed, 0.2, 4.0) }
          : {}),
        ...(typeof args.gradientEndColor === 'string'
          ? { gradientEndColor: args.gradientEndColor.toLowerCase() }
          : {}),
        ...(args.packId ? { packId: args.packId as CustomBrushDefinition['packId'] } : {}),
        ...(typeof args.description === 'string'
          ? { description: args.description.slice(0, 280) }
          : {}),
        isBuiltIn: false,
        createdAt: Date.now(),
      };
      const existing = project.customBrushes ?? [];
      const idx = existing.findIndex((b) => b.id === id);
      if (idx >= 0) existing[idx] = brush;
      else existing.push(brush);
      project.customBrushes = existing;
      toolState.brushId = id;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Registered custom brush "${brush.name}" (${id}).`,
          { brush },
          idx >= 0 ? { updatedIds: [id] } : { createdIds: [id] },
        ),
      };
    }

    case 'manage_canvases_and_layers': {
      const action = args.action as string;
      switch (action) {
        case 'create_canvas': {
          const canvasId =
            typeof args.canvasId === 'string' && args.canvasId.trim().length > 0
              ? args.canvasId.trim()
              : makeId('canvas');
          const layerId =
            typeof args.layerId === 'string' && args.layerId.trim().length > 0
              ? args.layerId.trim()
              : `${canvasId}-layer-1`;
          const hingeArg = args.hinge as Partial<NonNullable<CanvasPlaneData['hinge']>> | undefined;
          const canvas: CanvasPlaneData = {
            id: canvasId,
            name: typeof args.name === 'string' ? args.name : `Canvas ${project.canvases.length + 1}`,
            visible: typeof args.visible === 'boolean' ? args.visible : true,
            locked: typeof args.locked === 'boolean' ? args.locked : false,
            position: args.position ? [...(args.position as Vec3)] : [0, 0, 0],
            rotation: args.rotation ? [...(args.rotation as Vec3)] : [0, 0, 0],
            scale: args.scale ? [...(args.scale as Vec3)] : [1, 1, 1],
            width: typeof args.width === 'number' ? args.width : 4,
            height: typeof args.height === 'number' ? args.height : 4,
            clipToBounds: Boolean(args.clipToBounds),
            ...(hingeArg
              ? {
                  hinge: {
                    enabled: Boolean(hingeArg.enabled),
                    pivot: hingeArg.pivot ? [...hingeArg.pivot] : [0, 0, 0],
                    axis: hingeArg.axis ? [...hingeArg.axis] : [0, 1, 0],
                    angle: hingeArg.angle ?? 0,
                  },
                }
              : {}),
            layers: [
              {
                id: layerId,
                name: 'Layer 1',
                visible: true,
                locked: false,
                opacity: 1,
                isReference: false,
              },
            ],
            activeLayerId: layerId,
          };
          project.canvases.push(canvas);
          project.activeCanvasId = canvasId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Created canvas "${canvas.name}".`, { canvas }, { createdIds: [canvasId] }),
          };
        }
        case 'update_canvas': {
          const canvas = project.canvases.find((c) => c.id === args.canvasId);
          if (!canvas) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${String(args.canvasId)}" not found.`),
            };
          }
          if (typeof args.name === 'string') canvas.name = args.name;
          if (args.position) canvas.position = [...(args.position as Vec3)];
          if (args.rotation) canvas.rotation = [...(args.rotation as Vec3)];
          if (args.scale) canvas.scale = [...(args.scale as Vec3)];
          if (typeof args.width === 'number') canvas.width = args.width;
          if (typeof args.height === 'number') canvas.height = args.height;
          if (typeof args.visible === 'boolean') canvas.visible = args.visible;
          if (typeof args.locked === 'boolean') canvas.locked = args.locked;
          if (typeof args.clipToBounds === 'boolean') canvas.clipToBounds = args.clipToBounds;
          if (args.hinge && typeof args.hinge === 'object') {
            const h = args.hinge as Partial<NonNullable<CanvasPlaneData['hinge']>>;
            canvas.hinge = {
              enabled: typeof h.enabled === 'boolean' ? h.enabled : (canvas.hinge?.enabled ?? false),
              pivot: h.pivot ? [...h.pivot] : (canvas.hinge?.pivot ?? [0, 0, 0]),
              axis: h.axis ? [...h.axis] : (canvas.hinge?.axis ?? [0, 1, 0]),
              angle: typeof h.angle === 'number' ? h.angle : (canvas.hinge?.angle ?? 0),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated canvas "${canvas.name}".`, { canvasId: canvas.id }, { updatedIds: [canvas.id] }),
          };
        }
        case 'delete_canvas': {
          const idx = project.canvases.findIndex((c) => c.id === args.canvasId);
          if (idx < 0) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${String(args.canvasId)}" not found.`),
            };
          }
          const [removed] = project.canvases.splice(idx, 1);
          if (project.activeCanvasId === removed.id) {
            project.activeCanvasId = project.canvases[0]?.id ?? null;
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted canvas "${removed.name}".`, undefined, { deletedIds: [removed.id] }),
          };
        }
        case 'set_active_canvas': {
          const targetId = typeof args.canvasId === 'string' ? args.canvasId : null;
          if (targetId && !project.canvases.some((c) => c.id === targetId)) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${targetId}" not found.`),
            };
          }
          project.activeCanvasId = targetId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Set active canvas to ${targetId ?? 'none'}.`, { activeCanvasId: targetId }),
          };
        }
        case 'add_layer': {
          const canvas = project.canvases.find((c) => c.id === args.canvasId);
          if (!canvas) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${String(args.canvasId)}" not found.`),
            };
          }
          const layerId =
            typeof args.layerId === 'string' && args.layerId.trim().length > 0
              ? args.layerId.trim()
              : makeId('layer');
          const layer: CanvasLayerData = {
            id: layerId,
            name: typeof args.name === 'string' ? args.name : `Layer ${canvas.layers.length + 1}`,
            visible: typeof args.visible === 'boolean' ? args.visible : true,
            locked: typeof args.locked === 'boolean' ? args.locked : false,
            opacity: typeof args.opacity === 'number' ? args.opacity : 1,
            isReference: false,
            ...(args.blendMode ? { blendMode: args.blendMode as CanvasLayerData['blendMode'] } : {}),
            ...(typeof args.groupId === 'string' ? { groupId: args.groupId } : {}),
          };
          canvas.layers.push(layer);
          canvas.activeLayerId = layerId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Added layer "${layer.name}".`, { canvasId: canvas.id, layerId }, { createdIds: [layerId] }),
          };
        }
        case 'update_layer': {
          const canvas = project.canvases.find((c) => c.id === args.canvasId);
          const layer = canvas?.layers.find((l) => l.id === args.layerId);
          if (!canvas || !layer) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Layer "${String(args.layerId)}" not found.`),
            };
          }
          if (typeof args.name === 'string') layer.name = args.name;
          if (typeof args.visible === 'boolean') layer.visible = args.visible;
          if (typeof args.locked === 'boolean') layer.locked = args.locked;
          if (typeof args.opacity === 'number') layer.opacity = args.opacity;
          if (args.blendMode) layer.blendMode = args.blendMode as CanvasLayerData['blendMode'];
          if (typeof args.groupId === 'string') layer.groupId = args.groupId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated layer "${layer.name}".`, { layerId: layer.id }, { updatedIds: [layer.id] }),
          };
        }
        case 'delete_layer': {
          const canvas = project.canvases.find((c) => c.id === args.canvasId);
          if (!canvas) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Canvas "${String(args.canvasId)}" not found.`),
            };
          }
          const idx = canvas.layers.findIndex((l) => l.id === args.layerId);
          if (idx < 0) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Layer "${String(args.layerId)}" not found.`),
            };
          }
          const [removed] = canvas.layers.splice(idx, 1);
          if (canvas.activeLayerId === removed.id) {
            canvas.activeLayerId = canvas.layers[0]?.id ?? '';
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted layer "${removed.name}".`, undefined, { deletedIds: [removed.id] }),
          };
        }
        case 'create_group': {
          const groupId =
            typeof args.groupId === 'string' && args.groupId.trim().length > 0
              ? args.groupId.trim()
              : makeId('group');
          const group: GroupData = {
            id: groupId,
            name: typeof args.name === 'string' ? args.name : `Group ${project.groups.length + 1}`,
            color:
              typeof args.color === 'string'
                ? args.color
                : GROUP_COLOR_PALETTE[project.groups.length % GROUP_COLOR_PALETTE.length],
            visible: typeof args.visible === 'boolean' ? args.visible : true,
            locked: typeof args.locked === 'boolean' ? args.locked : false,
            parentId: typeof args.parentId === 'string' ? args.parentId : null,
            opacity: typeof args.opacity === 'number' ? args.opacity : 1,
            isReference: false,
          };
          project.groups.push(group);
          project.activeGroupId = groupId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Created group "${group.name}".`, { group }, { createdIds: [groupId] }),
          };
        }
        case 'update_group': {
          const group = project.groups.find((g) => g.id === args.groupId);
          if (!group) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Group "${String(args.groupId)}" not found.`),
            };
          }
          if (typeof args.name === 'string') group.name = args.name;
          if (typeof args.color === 'string') group.color = args.color;
          if (typeof args.visible === 'boolean') group.visible = args.visible;
          if (typeof args.locked === 'boolean') group.locked = args.locked;
          if (typeof args.opacity === 'number') group.opacity = args.opacity;
          if (typeof args.parentId === 'string') group.parentId = args.parentId;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated group "${group.name}".`, { groupId: group.id }, { updatedIds: [group.id] }),
          };
        }
        case 'delete_group': {
          const idx = project.groups.findIndex((g) => g.id === args.groupId);
          if (idx < 0) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Group "${String(args.groupId)}" not found.`),
            };
          }
          const [removed] = project.groups.splice(idx, 1);
          if (project.activeGroupId === removed.id) {
            project.activeGroupId = project.groups[0]?.id ?? '';
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted group "${removed.name}".`, undefined, { deletedIds: [removed.id] }),
          };
        }
        default:
          return {
            changed: false,
            result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
          };
      }
    }

    case 'manage_3d_guides': {
      const action = args.action as string;
      if (action === 'loft' || action === 'revolve') {
        return {
          changed: false,
          result: ensureFail(
            tool,
            mode,
            'REQUIRES_LIVE_BROWSER',
            `Guide ${action} solver requires a live browser session.`,
          ),
        };
      }
      if (action === 'add_primitive') {
        const guideId =
          typeof args.guideId === 'string' && args.guideId.trim().length > 0
            ? args.guideId.trim()
            : makeId('guide');
        const primitiveKind = (args.primitiveKind as GuideData['primitiveKind']) ?? 'sphere';
        const guide: GuideData = {
          id: guideId,
          name: typeof args.name === 'string' ? args.name : `${primitiveKind} Guide`,
          type: 'primitive',
          primitiveKind,
          visible: typeof args.visible === 'boolean' ? args.visible : true,
          position: args.position ? [...(args.position as Vec3)] : [0, 0, 0],
          rotation: args.rotation ? [...(args.rotation as Vec3)] : [0, 0, 0],
          scale: args.scale ? [...(args.scale as Vec3)] : [1, 1, 1],
        };
        project.guides.push(guide);
        project.activeGuideId = guideId;
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Added primitive guide "${guide.name}".`, { guide }, { createdIds: [guideId] }),
        };
      }
      if (action === 'set_lock') {
        project.guideLock = Boolean(args.enabled);
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Set guideLock to ${project.guideLock}.`, { guideLock: project.guideLock }),
        };
      }
      if (action === 'set_isolate') {
        project.isolateGuide = Boolean(args.enabled);
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Set isolateGuide to ${project.isolateGuide}.`, { isolateGuide: project.isolateGuide }),
        };
      }
      const guide = project.guides.find((g) => g.id === args.guideId);
      if (!guide) {
        return {
          changed: false,
          result: ensureFail(tool, mode, 'NOT_FOUND', `Guide "${String(args.guideId)}" not found.`),
        };
      }
      if (action === 'delete') {
        project.guides = project.guides.filter((g) => g.id !== guide.id);
        if (project.activeGuideId === guide.id) project.activeGuideId = null;
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Deleted guide "${guide.name}".`, undefined, { deletedIds: [guide.id] }),
        };
      }
      if (action === 'update') {
        if (typeof args.name === 'string') guide.name = args.name;
        if (args.primitiveKind) guide.primitiveKind = args.primitiveKind as GuideData['primitiveKind'];
        if (args.position) guide.position = [...(args.position as Vec3)];
        if (args.rotation) guide.rotation = [...(args.rotation as Vec3)];
        if (args.scale) guide.scale = [...(args.scale as Vec3)];
        if (typeof args.visible === 'boolean') guide.visible = args.visible;
      } else if (action === 'bend') {
        guide.bendAngle = clamp((args.bendAngle as number | undefined) ?? 0, -Math.PI, Math.PI);
        guide.bendAxis = (args.bendAxis as 'x' | 'y' | undefined) ?? 'x';
      }
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(tool, mode, `Updated guide "${guide.name}".`, { guideId: guide.id }, { updatedIds: [guide.id] }),
      };
    }

    case 'manage_volumes_and_assets': {
      const action = args.action as string;
      switch (action) {
        case 'create_volume': {
          if (!Array.isArray(args.contour) || args.contour.length < 3) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'INVALID_ARGS', 'create_volume requires contour with at least 3 points.'),
            };
          }
          const volId = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('vol');
          const volume: ExtrudedVolumeData = {
            id: volId,
            name: typeof args.name === 'string' ? args.name : 'Extruded Volume',
            groupId: typeof args.groupId === 'string' ? args.groupId : project.activeGroupId,
            planeOrigin: args.planeOrigin ? [...(args.planeOrigin as Vec3)] : [0, 0, 0],
            planeNormal: normalizeVec3((args.planeNormal as Vec3 | undefined) ?? [0, 1, 0], [0, 1, 0]),
            planeTangent: normalizeVec3((args.planeTangent as Vec3 | undefined) ?? [1, 0, 0], [1, 0, 0]),
            contour: (args.contour as Array<[number, number]>).map((p) => [p[0], p[1]]),
            heightMeters: (args.heightMeters as number | undefined) ?? 3,
            wallThicknessMeters: (args.wallThicknessMeters as number | undefined) ?? 0.15,
            offsetDirection: 'inward',
            openings: [],
            material: {
              ...createDefaultMaterial(),
              color: typeof args.color === 'string' ? args.color : '#cbd5e1',
            },
          };
          project.volumes = [...(project.volumes ?? []), volume];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Created extruded volume "${volume.name}".`, { volumeId: volId }, { createdIds: [volId] }),
          };
        }
        case 'update_volume': {
          const vol = project.volumes?.find((v) => v.id === args.id);
          if (!vol) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Volume "${String(args.id)}" not found.`),
            };
          }
          if (typeof args.name === 'string') vol.name = args.name;
          if (typeof args.heightMeters === 'number') vol.heightMeters = args.heightMeters;
          if (typeof args.wallThicknessMeters === 'number') vol.wallThicknessMeters = args.wallThicknessMeters;
          if (typeof args.color === 'string') vol.material.color = args.color;
          if (Array.isArray(args.contour)) {
            vol.contour = (args.contour as Array<[number, number]>).map((p) => [p[0], p[1]]);
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated volume "${vol.name}".`, { volumeId: vol.id }, { updatedIds: [vol.id] }),
          };
        }
        case 'delete_volume': {
          const before = project.volumes?.length ?? 0;
          project.volumes = (project.volumes ?? []).filter((v) => v.id !== args.id);
          if (project.volumes.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Volume "${String(args.id)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted volume "${String(args.id)}".`, undefined, { deletedIds: [String(args.id)] }),
          };
        }
        case 'place_asset': {
          const defId = args.definitionId as string | undefined;
          const allDefs = [...(project.assetDefinitions ?? []), ...STARTER_ASSET_DEFS];
          const def = allDefs.find((d) => d.id === defId);
          if (!def) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Asset definition "${String(defId)}" not found.`),
            };
          }
          const instId = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('asset');
          const instance: AssetInstanceData = {
            id: instId,
            definitionId: def.id,
            name: typeof args.name === 'string' ? args.name : def.name,
            groupId: typeof args.groupId === 'string' ? args.groupId : project.activeGroupId,
            position: args.position ? [...(args.position as Vec3)] : [0, 0, 0],
            rotation: args.rotation ? [...(args.rotation as Vec3)] : [0, 0, 0],
            scale: args.scale ? [...(args.scale as Vec3)] : [1, 1, 1],
            visible: typeof args.visible === 'boolean' ? args.visible : true,
          };
          if (!(project.assetDefinitions ?? []).some((d) => d.id === def.id)) {
            project.assetDefinitions = [...(project.assetDefinitions ?? []), { ...def }];
          }
          project.assetInstances = [...(project.assetInstances ?? []), instance];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Placed asset "${instance.name}".`, { instanceId: instId }, { createdIds: [instId] }),
          };
        }
        case 'update_asset': {
          const inst = project.assetInstances?.find((a) => a.id === args.id);
          if (!inst) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Asset instance "${String(args.id)}" not found.`),
            };
          }
          if (typeof args.name === 'string') inst.name = args.name;
          if (args.position) inst.position = [...(args.position as Vec3)];
          if (args.rotation) inst.rotation = [...(args.rotation as Vec3)];
          if (args.scale) inst.scale = [...(args.scale as Vec3)];
          if (typeof args.visible === 'boolean') inst.visible = args.visible;
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated asset "${inst.name}".`, { instanceId: inst.id }, { updatedIds: [inst.id] }),
          };
        }
        case 'delete_asset': {
          const before = project.assetInstances?.length ?? 0;
          project.assetInstances = (project.assetInstances ?? []).filter((a) => a.id !== args.id);
          if (project.assetInstances.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Asset instance "${String(args.id)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted asset instance "${String(args.id)}".`, undefined, { deletedIds: [String(args.id)] }),
          };
        }
        default:
          return {
            changed: false,
            result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
          };
      }
    }

    case 'manage_measurements_and_guides_2d': {
      const action = args.action as string;
      switch (action) {
        case 'calibrate': {
          project.measurement = {
            calibrated: true,
            metersPerWorldUnit:
              typeof args.metersPerWorldUnit === 'number'
                ? args.metersPerWorldUnit
                : (project.measurement?.metersPerWorldUnit ?? 1),
            displayUnit:
              (args.displayUnit as 'mm' | 'cm' | 'm' | undefined) ??
              project.measurement?.displayUnit ??
              'm',
            referenceOrigin: args.position
              ? [...(args.position as Vec3)]
              : (project.measurement?.referenceOrigin ?? [0, 0, 0]),
          };
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, 'Updated scene measurement calibration.', { measurement: project.measurement }),
          };
        }
        case 'add_annotation': {
          if (!Array.isArray(args.points) || args.points.length < 2) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'INVALID_ARGS', 'add_annotation requires at least 2 points.'),
            };
          }
          const annId = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('ann');
          const annotation: DimensionAnnotationData = {
            id: annId,
            kind: (args.kind as DimensionAnnotationData['kind']) ?? 'linear',
            points: (args.points as Vec3[]).map((p) => [...p]),
            canvasId: project.activeCanvasId,
            groupId: project.activeGroupId,
            labelOffset: [0, 0.25, 0],
            ...(typeof args.customLabel === 'string' ? { customLabel: args.customLabel.slice(0, 80) } : {}),
          };
          project.annotations = [...(project.annotations ?? []), annotation];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Added ${annotation.kind} dimension annotation.`, { annotationId: annId }, { createdIds: [annId] }),
          };
        }
        case 'delete_annotation': {
          const before = project.annotations?.length ?? 0;
          project.annotations = (project.annotations ?? []).filter((a) => a.id !== args.id);
          if (project.annotations.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Annotation "${String(args.id)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted annotation "${String(args.id)}".`, undefined, { deletedIds: [String(args.id)] }),
          };
        }
        case 'set_drawing_guides': {
          const current: DrawingGuideConfig = project.drawingGuides ?? {
            gridVisible: false,
            assistedDrawing: false,
            gridMode: 'cartesian',
            gridSpacing: 1,
            gridRotationDeg: 0,
            gridColor: '#64748b',
            gridThickness: 1,
            horizonY: 0,
            vanishingPoints: [],
          };
          project.drawingGuides = {
            ...current,
            ...(typeof args.gridVisible === 'boolean' ? { gridVisible: args.gridVisible } : {}),
            ...(typeof args.assistedDrawing === 'boolean' ? { assistedDrawing: args.assistedDrawing } : {}),
            ...(args.gridMode ? { gridMode: args.gridMode as DrawingGuideConfig['gridMode'] } : {}),
            ...(typeof args.gridSpacing === 'number' ? { gridSpacing: args.gridSpacing } : {}),
            ...(typeof args.gridColor === 'string' ? { gridColor: args.gridColor } : {}),
          };
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, 'Updated 2D/perspective drawing guides.', { drawingGuides: project.drawingGuides }),
          };
        }
        case 'add_stencil': {
          const stId = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('stencil');
          const stencil: StencilInstanceData = {
            id: stId,
            stencilId: typeof args.stencilId === 'string' ? args.stencilId : 'stencil-generic',
            name: typeof args.name === 'string' ? args.name : 'Stencil',
            position: args.position ? [...(args.position as Vec3)] : [0, 0, 0],
            rotation: typeof args.rotation === 'number' ? args.rotation : 0,
            scale: typeof args.scale === 'number' ? args.scale : 1,
            flipX: false,
            widthMeters: 1,
            heightMeters: 1,
            canvasId: project.activeCanvasId,
            groupId: project.activeGroupId,
          };
          project.stencils = [...(project.stencils ?? []), stencil];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Added stencil "${stencil.name}".`, { stencilId: stId }, { createdIds: [stId] }),
          };
        }
        default:
          return {
            changed: false,
            result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
          };
      }
    }

    case 'transform_objects': {
      const ids = args.ids as string[];
      const shouldDelete = Boolean(args.delete);
      const shouldDuplicate = Boolean(args.duplicate);
      const updatedIds: string[] = [];
      const createdIds: string[] = [];
      const deletedIds: string[] = [];

      for (const id of ids) {
        const sIdx = project.strokes.findIndex((s) => s.id === id);
        if (sIdx >= 0) {
          if (shouldDelete) {
            project.strokes.splice(sIdx, 1);
            deletedIds.push(id);
          } else if (shouldDuplicate) {
            const copy = cloneValue(project.strokes[sIdx]);
            copy.id = makeId('stroke');
            transformStrokeInPlace(copy, args);
            project.strokes.push(copy);
            createdIds.push(copy.id);
          } else {
            transformStrokeInPlace(project.strokes[sIdx], args);
            updatedIds.push(id);
          }
          continue;
        }

        const fIdx = project.fills.findIndex((f) => f.id === id);
        if (fIdx >= 0) {
          if (shouldDelete) {
            project.fills.splice(fIdx, 1);
            deletedIds.push(id);
          } else {
            const target = shouldDuplicate
              ? { ...cloneValue(project.fills[fIdx]), id: makeId('fill') }
              : project.fills[fIdx];
            if (args.translate) target.planeOrigin = addVec3(target.planeOrigin, args.translate as Vec3);
            if (args.rotate) {
              target.planeNormal = normalizeVec3(applyEulerXYZ(target.planeNormal, args.rotate as Vec3), target.planeNormal);
              target.planeTangent = normalizeVec3(applyEulerXYZ(target.planeTangent, args.rotate as Vec3), target.planeTangent);
            }
            if (args.scale) {
              const sc = args.scale as Vec3;
              target.contour = target.contour.map(([u, v]) => [u * sc[0], v * sc[1]]);
            }
            if (typeof args.color === 'string') target.material.color = args.color;
            if (typeof args.opacity === 'number') target.material.opacity = args.opacity;
            if (typeof args.mode === 'string') target.material.mode = args.mode as MaterialMode;
            if (typeof args.groupId === 'string') target.groupId = args.groupId;
            if (typeof args.canvasId === 'string') target.canvasId = args.canvasId;
            if (typeof args.frameIndex === 'number') target.frameIndex = args.frameIndex;
            if (shouldDuplicate) {
              project.fills.push(target);
              createdIds.push(target.id);
            } else {
              updatedIds.push(id);
            }
          }
          continue;
        }

        const gIdx = project.guides.findIndex((g) => g.id === id);
        if (gIdx >= 0) {
          if (shouldDelete) {
            project.guides.splice(gIdx, 1);
            deletedIds.push(id);
          } else {
            const g = shouldDuplicate
              ? { ...cloneValue(project.guides[gIdx]), id: makeId('guide') }
              : project.guides[gIdx];
            if (args.translate) g.position = addVec3(g.position, args.translate as Vec3);
            if (args.rotate) g.rotation = addVec3(g.rotation, args.rotate as Vec3);
            if (args.scale) {
              const sc = args.scale as Vec3;
              g.scale = [g.scale[0] * sc[0], g.scale[1] * sc[1], g.scale[2] * sc[2]];
            }
            if (shouldDuplicate) {
              project.guides.push(g);
              createdIds.push(g.id);
            } else {
              updatedIds.push(id);
            }
          }
          continue;
        }

        const cIdx = project.canvases.findIndex((c) => c.id === id);
        if (cIdx >= 0) {
          if (shouldDelete) {
            project.canvases.splice(cIdx, 1);
            deletedIds.push(id);
          } else {
            const c = project.canvases[cIdx];
            if (args.translate) c.position = addVec3(c.position, args.translate as Vec3);
            if (args.rotate) c.rotation = addVec3(c.rotation, args.rotate as Vec3);
            if (args.scale) {
              const sc = args.scale as Vec3;
              c.scale = [c.scale[0] * sc[0], c.scale[1] * sc[1], c.scale[2] * sc[2]];
            }
            updatedIds.push(id);
          }
          continue;
        }

        const vIdx = project.volumes?.findIndex((v) => v.id === id) ?? -1;
        if (vIdx >= 0 && project.volumes) {
          if (shouldDelete) {
            project.volumes.splice(vIdx, 1);
            deletedIds.push(id);
          } else {
            const v = project.volumes[vIdx];
            if (args.translate) v.planeOrigin = addVec3(v.planeOrigin, args.translate as Vec3);
            if (typeof args.color === 'string') v.material.color = args.color;
            if (typeof args.groupId === 'string') v.groupId = args.groupId;
            updatedIds.push(id);
          }
        }
      }

      if (createdIds.length === 0 && updatedIds.length === 0 && deletedIds.length === 0) {
        return {
          changed: false,
          result: ensureFail(tool, mode, 'NOT_FOUND', 'No matching objects found for the provided IDs.'),
        };
      }
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          `Transformed objects (created ${createdIds.length}, updated ${updatedIds.length}, deleted ${deletedIds.length}).`,
          undefined,
          { createdIds, updatedIds, deletedIds },
        ),
      };
    }

    case 'apply_group_modifiers': {
      const group = project.groups.find((g) => g.id === args.groupId);
      if (!group) {
        return {
          changed: false,
          result: ensureFail(tool, mode, 'NOT_FOUND', `Group "${String(args.groupId)}" not found.`),
        };
      }
      if (typeof args.visible === 'boolean') group.visible = args.visible;
      if (typeof args.locked === 'boolean') group.locked = args.locked;
      if (typeof args.opacity === 'number') group.opacity = clamp(args.opacity, 0, 1);
      if (typeof args.parentId === 'string') group.parentId = args.parentId;
      const mods: GroupModifiers = { ...(group.modifiers ?? defaultGroupModifiers()) };
      if (typeof args.boilEnabled === 'boolean') mods.boilEnabled = args.boilEnabled;
      if (typeof args.boilAmplitude === 'number') mods.boilAmplitude = clamp(args.boilAmplitude, 0, 0.15);
      if (typeof args.boilSpeed === 'number') mods.boilSpeed = clamp(args.boilSpeed, 4, 24);
      if (typeof args.buildOnEnabled === 'boolean') mods.buildOnEnabled = args.buildOnEnabled;
      if (typeof args.buildOnProgress === 'number') mods.buildOnProgress = clamp(args.buildOnProgress, 0, 1);
      if (typeof args.outlineEnabled === 'boolean') mods.outlineEnabled = args.outlineEnabled;
      if (typeof args.outlineWidth === 'number') mods.outlineWidth = clamp(args.outlineWidth, 1.05, 2.0);
      if (typeof args.outlineColor === 'string') mods.outlineColor = args.outlineColor.toLowerCase();
      group.modifiers = mods;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(tool, mode, `Applied modifiers to group "${group.name}".`, { modifiers: mods }, { updatedIds: [group.id] }),
      };
    }

    case 'set_camera': {
      const cam: CameraState = {
        ...project.camera,
        target: [...project.camera.target],
      };
      if (typeof args.fov === 'number') cam.fov = args.fov;
      if (typeof args.preset === 'string') {
        if (args.preset === 'fit') {
          fitCameraToSceneBounds(project, cam, 1.3);
        } else {
          applyCameraViewAngles(cam, args.preset);
          if (args.target === undefined && args.distance === undefined) {
            fitCameraToSceneBounds(project, cam, 1.35);
          }
        }
      }
      if (args.target) cam.target = [...(args.target as Vec3)];
      if (typeof args.azimuth === 'number') cam.azimuth = args.azimuth;
      if (typeof args.polar === 'number') cam.polar = args.polar;
      if (typeof args.distance === 'number') cam.distance = args.distance;
      if (args.projection === 'perspective' || args.projection === 'orthographic') {
        toolState.projection = args.projection;
      }
      project.camera = cam;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(tool, mode, 'Updated camera state.', { camera: cam, projection: toolState.projection }),
      };
    }

    case 'fit_camera': {
      const cam: CameraState = {
        ...project.camera,
        target: [...project.camera.target],
      };
      if (typeof args.fov === 'number') cam.fov = args.fov;
      const view = typeof args.view === 'string' ? args.view : 'iso';
      applyCameraViewAngles(cam, view);
      const padding = typeof args.padding === 'number' ? args.padding : 1.35;
      const fit = fitCameraToSceneBounds(project, cam, padding);
      if (args.projection === 'perspective' || args.projection === 'orthographic') {
        toolState.projection = args.projection;
      }
      project.camera = cam;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(
          tool,
          mode,
          fit.framed
            ? `Framed full 3D scene (${view}, distance ${cam.distance.toFixed(1)}u).`
            : `Updated camera view (${view}); scene is empty.`,
          {
            camera: cam,
            projection: toolState.projection,
            framed: fit.framed,
            ...(fit.bounds ? { bounds: fit.bounds } : {}),
          },
        ),
      };
    }

    case 'manage_bookmarks': {
      const action = args.action as string;
      switch (action) {
        case 'create': {
          const id =
            typeof args.bookmarkId === 'string' && args.bookmarkId.trim().length > 0
              ? args.bookmarkId.trim()
              : makeId('bm');
          const bm: CameraBookmark = {
            id,
            name: typeof args.name === 'string' ? args.name : `Shot ${project.bookmarks.length + 1}`,
            camera: { ...project.camera, target: [...project.camera.target] },
            thumbnailDataUrl: null,
            transitionMs: typeof args.transitionMs === 'number' ? args.transitionMs : 1200,
          };
          project.bookmarks.push(bm);
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Created bookmark "${bm.name}".`, { bookmark: bm }, { createdIds: [id] }),
          };
        }
        case 'update': {
          const bm = project.bookmarks.find((b) => b.id === args.bookmarkId);
          if (!bm) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Bookmark "${String(args.bookmarkId)}" not found.`),
            };
          }
          if (typeof args.name === 'string') bm.name = args.name;
          if (typeof args.transitionMs === 'number') bm.transitionMs = args.transitionMs;
          bm.camera = { ...project.camera, target: [...project.camera.target] };
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated bookmark "${bm.name}".`, { bookmarkId: bm.id }, { updatedIds: [bm.id] }),
          };
        }
        case 'goto': {
          const bm = project.bookmarks.find((b) => b.id === args.bookmarkId);
          if (!bm) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Bookmark "${String(args.bookmarkId)}" not found.`),
            };
          }
          project.camera = { ...bm.camera, target: [...bm.camera.target] };
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Moved camera to bookmark "${bm.name}".`, { camera: project.camera }),
          };
        }
        case 'delete': {
          const before = project.bookmarks.length;
          project.bookmarks = project.bookmarks.filter((b) => b.id !== args.bookmarkId);
          if (project.bookmarks.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Bookmark "${String(args.bookmarkId)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted bookmark "${String(args.bookmarkId)}".`, undefined, { deletedIds: [String(args.bookmarkId)] }),
          };
        }
        default:
          return {
            changed: false,
            result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
          };
      }
    }

    case 'set_environment_and_lights': {
      const env = project.environment;
      if (typeof args.presetId === 'string') env.presetId = args.presetId;
      if (typeof args.backgroundColor === 'string') env.backgroundColor = args.backgroundColor;
      if (typeof args.showGrid === 'boolean') env.showGrid = args.showGrid;
      if (typeof args.gridOpacity === 'number') env.gridOpacity = args.gridOpacity;
      if (typeof args.lightAzimuth === 'number') env.lightAzimuth = args.lightAzimuth;
      if (typeof args.lightElevation === 'number') env.lightElevation = args.lightElevation;
      if (typeof args.shadowsEnabled === 'boolean') env.shadowsEnabled = args.shadowsEnabled;
      if (args.sunMode === 'sun' || args.sunMode === 'moon') env.sunMode = args.sunMode;
      if (typeof args.toonShading === 'boolean') env.toonShading = args.toonShading;
      if (typeof args.bloomEnabled === 'boolean') env.bloomEnabled = args.bloomEnabled;
      if (typeof args.bloomStrength === 'number') env.bloomStrength = args.bloomStrength;
      if (typeof args.paperGrainEnabled === 'boolean') env.paperGrainEnabled = args.paperGrainEnabled;
      if (typeof args.paperGrainIntensity === 'number') env.paperGrainIntensity = args.paperGrainIntensity;
      if (typeof args.surfaceTexture === 'string') {
        env.surfaceTexture = args.surfaceTexture as GuratProject['environment']['surfaceTexture'];
      }
      if (typeof args.dofEnabled === 'boolean') env.dofEnabled = args.dofEnabled;
      if (typeof args.pixelateEnabled === 'boolean') env.pixelateEnabled = args.pixelateEnabled;
      if (typeof args.pixelateSize === 'number') {
        env.pixelateSize = Math.round(clamp(args.pixelateSize, 2, 16));
      }

      const diff: ToolDiffSummary = {};
      if (args.lightAction === 'add') {
        const lightId =
          typeof args.lightId === 'string' && args.lightId.trim().length > 0
            ? args.lightId.trim()
            : makeId('light');
        const light: SceneLightData = {
          id: lightId,
          name: typeof args.lightName === 'string' ? args.lightName : `Light ${project.lights.length + 1}`,
          kind: (args.lightKind as 'point' | 'spot' | undefined) ?? 'point',
          visible: typeof args.lightVisible === 'boolean' ? args.lightVisible : true,
          position: args.lightPosition ? [...(args.lightPosition as Vec3)] : [0, 3, 2],
          ...(args.lightTarget ? { target: [...(args.lightTarget as Vec3)] } : {}),
          color: typeof args.lightColor === 'string' ? args.lightColor : '#ffffff',
          intensity: typeof args.lightIntensity === 'number' ? args.lightIntensity : 2,
          distance: typeof args.lightDistance === 'number' ? args.lightDistance : 12,
          castGroundPool: true,
        };
        project.lights.push(light);
        diff.createdIds = [lightId];
      } else if (args.lightAction === 'update') {
        const light = project.lights.find((l) => l.id === args.lightId);
        if (!light) {
          return {
            changed: false,
            result: ensureFail(tool, mode, 'NOT_FOUND', `Light "${String(args.lightId)}" not found.`),
          };
        }
        if (typeof args.lightName === 'string') light.name = args.lightName;
        if (args.lightKind === 'point' || args.lightKind === 'spot') light.kind = args.lightKind;
        if (args.lightPosition) light.position = [...(args.lightPosition as Vec3)];
        if (args.lightTarget) light.target = [...(args.lightTarget as Vec3)];
        if (typeof args.lightColor === 'string') light.color = args.lightColor;
        if (typeof args.lightIntensity === 'number') light.intensity = args.lightIntensity;
        if (typeof args.lightDistance === 'number') light.distance = args.lightDistance;
        if (typeof args.lightVisible === 'boolean') light.visible = args.lightVisible;
        diff.updatedIds = [light.id];
      } else if (args.lightAction === 'delete') {
        const before = project.lights.length;
        project.lights = project.lights.filter((l) => l.id !== args.lightId);
        if (project.lights.length === before) {
          return {
            changed: false,
            result: ensureFail(tool, mode, 'NOT_FOUND', `Light "${String(args.lightId)}" not found.`),
          };
        }
        diff.deletedIds = [String(args.lightId)];
      }

      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(tool, mode, 'Updated environment and lighting.', { environment: env, lightCount: project.lights.length }, diff),
      };
    }

    case 'manage_animation': {
      const anim: AnimationConfig = project.animation ?? createDefaultAnimationConfig();
      if (args.keyframeAction !== undefined) {
        const rawGroup = typeof args.groupId === 'string' ? args.groupId.trim() : '';
        const hasGroup = rawGroup.length > 0;
        const hasFrame = typeof args.keyframeFrame === 'number' && Number.isFinite(args.keyframeFrame);
        if (!hasGroup || !hasFrame) {
          return {
            changed: false,
            result: ensureFail(
              tool,
              mode,
              'INVALID_ARGS',
              `keyframeAction "${String(args.keyframeAction)}" requires non-empty groupId and keyframeFrame.`,
            ),
          };
        }
        if (
          isUnsafeObjectKey(rawGroup) ||
          Object.prototype.hasOwnProperty.call(Object.prototype, rawGroup)
        ) {
          return {
            changed: false,
            result: ensureFail(
              tool,
              mode,
              'INVALID_ARGS',
              `groupId "${rawGroup}" is not allowed.`,
            ),
          };
        }
      }
      if (typeof args.enabled === 'boolean') anim.enabled = args.enabled;
      if (typeof args.fps === 'number') anim.fps = args.fps as AnimationFps;
      if (typeof args.frameCount === 'number') {
        anim.frameCount = Math.round(clamp(args.frameCount, 1, MAX_ANIMATION_FRAME_COUNT));
      } else {
        anim.frameCount = Math.round(clamp(anim.frameCount, 1, MAX_ANIMATION_FRAME_COUNT));
      }
      const maxFrame = Math.max(0, anim.frameCount - 1);
      if (typeof args.currentFrame === 'number') {
        anim.currentFrame = Math.round(clamp(args.currentFrame, 0, maxFrame));
      } else {
        anim.currentFrame = Math.round(clamp(anim.currentFrame, 0, maxFrame));
      }
      if (typeof args.loop === 'boolean') anim.loop = args.loop;
      if (typeof args.onionSkinEnabled === 'boolean') anim.onionSkinEnabled = args.onionSkinEnabled;
      if (typeof args.onionSkinOpacity === 'number') anim.onionSkinOpacity = clamp(args.onionSkinOpacity, 0, 1);

      if (args.keyframeAction && typeof args.groupId === 'string' && typeof args.keyframeFrame === 'number') {
        const groupId = args.groupId.trim();
        const kfFrame = Math.round(clamp(args.keyframeFrame, 0, maxFrame));
        const tracks = { ...(anim.tracks ?? {}) };
        const existing = Object.prototype.hasOwnProperty.call(tracks, groupId)
          ? tracks[groupId]
          : {
              groupId,
              enabled: true,
              keyframes: [],
            };
        if (args.keyframeAction === 'upsert') {
          const rawPos = args.position as Vec3 | undefined;
          const rawRot = args.rotation as Vec3 | undefined;
          const rawScale = args.scale as Vec3 | undefined;
          const kf: MotionKeyframe = {
            frame: kfFrame,
            position: rawPos
              ? [clamp(rawPos[0], -500, 500), clamp(rawPos[1], -500, 500), clamp(rawPos[2], -500, 500)]
              : [0, 0, 0],
            rotation: rawRot
              ? [
                  clamp(rawRot[0], -Math.PI * 8, Math.PI * 8),
                  clamp(rawRot[1], -Math.PI * 8, Math.PI * 8),
                  clamp(rawRot[2], -Math.PI * 8, Math.PI * 8),
                ]
              : [0, 0, 0],
            scale: rawScale
              ? [clamp(rawScale[0], 0.05, 20), clamp(rawScale[1], 0.05, 20), clamp(rawScale[2], 0.05, 20)]
              : [1, 1, 1],
            opacity: typeof args.opacity === 'number' ? clamp(args.opacity, 0, 1) : 1,
            easing: (args.easing as MotionEasing | undefined) ?? 'linear',
          };
          const others = existing.keyframes.filter((k) => k.frame !== kf.frame);
          existing.keyframes = [...others, kf].sort((a, b) => a.frame - b.frame);
          tracks[groupId] = existing;
        } else if (args.keyframeAction === 'delete') {
          existing.keyframes = existing.keyframes.filter((k) => k.frame !== kfFrame);
          tracks[groupId] = existing;
        }
        anim.tracks = tracks;
      }

      project.animation = anim;
      project.updatedAt = Date.now();
      return {
        changed: true,
        result: ensureOk(tool, mode, 'Updated animation timeline.', { animation: anim }),
      };
    }

    case 'manage_storyboard_and_audio': {
      const action = args.action as string;
      switch (action) {
        case 'add_shot': {
          const id = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('shot');
          const shot: StoryboardShotData = {
            id,
            name: typeof args.name === 'string' ? args.name : `Shot ${(project.storyboardShots?.length ?? 0) + 1}`,
            bookmarkId: typeof args.bookmarkId === 'string' ? args.bookmarkId : null,
            startFrame: (args.startFrame as number | undefined) ?? 0,
            endFrame: (args.endFrame as number | undefined) ?? 12,
            transition: (args.transition as 'cut' | 'camera-move' | undefined) ?? 'cut',
            ...(typeof args.notes === 'string' ? { notes: args.notes.slice(0, 500) } : {}),
          };
          project.storyboardShots = [...(project.storyboardShots ?? []), shot];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Added storyboard shot "${shot.name}".`, { shot }, { createdIds: [id] }),
          };
        }
        case 'update_shot': {
          const shot = project.storyboardShots?.find((s) => s.id === args.id);
          if (!shot) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Shot "${String(args.id)}" not found.`),
            };
          }
          if (typeof args.name === 'string') shot.name = args.name;
          if (typeof args.bookmarkId === 'string') shot.bookmarkId = args.bookmarkId;
          if (typeof args.startFrame === 'number') shot.startFrame = args.startFrame;
          if (typeof args.endFrame === 'number') shot.endFrame = args.endFrame;
          if (args.transition === 'cut' || args.transition === 'camera-move') shot.transition = args.transition;
          if (typeof args.notes === 'string') shot.notes = args.notes.slice(0, 500);
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Updated storyboard shot "${shot.name}".`, { shotId: shot.id }, { updatedIds: [shot.id] }),
          };
        }
        case 'delete_shot': {
          const before = project.storyboardShots?.length ?? 0;
          project.storyboardShots = (project.storyboardShots ?? []).filter((s) => s.id !== args.id);
          if (project.storyboardShots.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Shot "${String(args.id)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted storyboard shot "${String(args.id)}".`, undefined, { deletedIds: [String(args.id)] }),
          };
        }
        case 'add_marker': {
          const id = typeof args.id === 'string' && args.id.trim().length > 0 ? args.id.trim() : makeId('marker');
          const marker = {
            id,
            frame: (args.frame as number | undefined) ?? 0,
            label: typeof args.label === 'string' ? args.label : 'Marker',
            ...(typeof args.color === 'string' ? { color: args.color } : {}),
          };
          project.audioMarkers = [...(project.audioMarkers ?? []), marker];
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Added audio marker "${marker.label}".`, { marker }, { createdIds: [id] }),
          };
        }
        case 'delete_marker': {
          const before = project.audioMarkers?.length ?? 0;
          project.audioMarkers = (project.audioMarkers ?? []).filter((m) => m.id !== args.id);
          if (project.audioMarkers.length === before) {
            return {
              changed: false,
              result: ensureFail(tool, mode, 'NOT_FOUND', `Marker "${String(args.id)}" not found.`),
            };
          }
          project.updatedAt = Date.now();
          return {
            changed: true,
            result: ensureOk(tool, mode, `Deleted audio marker "${String(args.id)}".`, undefined, { deletedIds: [String(args.id)] }),
          };
        }
        default:
          return {
            changed: false,
            result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
          };
      }
    }

    case 'manage_comic': {
      const action = args.action as string;
      if (action === 'render_panel') {
        return {
          changed: false,
          result: ensureFail(
            tool,
            mode,
            'REQUIRES_LIVE_BROWSER',
            'Rendering comic panel bitmaps requires a live browser session.',
          ),
        };
      }
      if (action === 'init') {
        project.comic = project.comic ?? makeDefaultComic();
        project.schemaVersion = 5;
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, 'Initialized comic book.', { pageCount: project.comic.pages.length }),
        };
      }
      const comic = project.comic ?? makeDefaultComic();
      project.comic = comic;
      project.schemaVersion = 5;

      if (action === 'add_page') {
        comic.pages.push({ chapter: 1, items: [] });
        const pageId = `page-${comic.pages.length}`;
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Added comic page ${pageId}.`, { pageId, pageCount: comic.pages.length }, { createdIds: [pageId] }),
        };
      }

      const pageIdx = resolveComicPageIndex(comic, args.pageId as string | undefined);
      if (pageIdx < 0) {
        return {
          changed: false,
          result: ensureFail(tool, mode, 'NOT_FOUND', `Comic page "${String(args.pageId)}" not found.`),
        };
      }
      const page = comic.pages[pageIdx];
      const rect = (args.rect as [number, number, number, number] | undefined) ?? [0.08, 0.08, 0.84, 0.4];
      const x = Math.max(0, rect[0] * comic.width);
      const y = Math.max(0, rect[1] * comic.height);
      const w = Math.max(4, rect[2] * comic.width);
      const h = Math.max(4, rect[3] * comic.height);

      if (action === 'add_panel') {
        let panelId: string;
        if (args.panelId !== undefined) {
          if (typeof args.panelId !== 'string' || !COMIC_ITEM_ID_RE.test(args.panelId)) {
            return {
              changed: false,
              result: ensureFail(
                tool,
                mode,
                'INVALID_ARGS',
                'panelId must match /^[a-zA-Z0-9_-]{1,128}$/.',
              ),
            };
          }
          if (comic.pages.some((p) => p.items.some((it) => it.id === args.panelId))) {
            return {
              changed: false,
              result: ensureFail(
                tool,
                mode,
                'INVALID_ARGS',
                `panelId "${args.panelId}" is already used in this comic book.`,
              ),
            };
          }
          panelId = args.panelId;
        } else {
          panelId = makeId('panel');
        }
        const bm = args.bookmarkId ? project.bookmarks.find((b) => b.id === args.bookmarkId) : undefined;
        const cam = bm?.camera ?? project.camera;
        const panel: ComicPanel = {
          id: panelId,
          kind: 'Panel',
          frame: (args.frameIndex as number | undefined) ?? (project.animation?.currentFrame ?? 0),
          projection: toolState.projection,
          camera: { ...cam, target: [...cam.target] },
          image: EMPTY_PANEL_IMAGE_DATA_URL,
          missing: false,
          frozen: false,
          x,
          y,
          width: w,
          height: h,
          polygon: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
        };
        page.items.push(panel);
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Added comic panel "${panelId}".`, { panelId, pageId: `page-${pageIdx + 1}` }, { createdIds: [panelId] }),
        };
      }

      if (action === 'update_panel') {
        const panel = page.items.find((it) => it.kind === 'Panel' && it.id === args.panelId) as ComicPanel | undefined;
        if (!panel) {
          return {
            changed: false,
            result: ensureFail(tool, mode, 'NOT_FOUND', `Comic panel "${String(args.panelId)}" not found.`),
          };
        }
        if (args.rect) {
          panel.x = x;
          panel.y = y;
          panel.width = w;
          panel.height = h;
        }
        if (typeof args.frameIndex === 'number') panel.frame = args.frameIndex;
        if (args.bookmarkId) {
          const bm = project.bookmarks.find((b) => b.id === args.bookmarkId);
          if (bm) panel.camera = { ...bm.camera, target: [...bm.camera.target] };
        }
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Updated comic panel "${panel.id}".`, { panelId: panel.id }, { updatedIds: [panel.id] }),
        };
      }

      if (action === 'add_decoration') {
        const kindMap: Record<string, Decoration['kind']> = {
          text: 'Text',
          balloon: 'Balloon',
          sfx: 'SFX',
          tone: 'Tone',
          speedlines: 'Speed lines',
        };
        const decoKind = kindMap[String(args.decorationKind ?? 'balloon')] ?? 'Balloon';
        const decoId = makeId('deco');
        const deco: Decoration = {
          id: decoId,
          kind: decoKind,
          x,
          y,
          width: w,
          height: h,
          text: typeof args.text === 'string' ? args.text : '',
          vertical: false,
          size: 12,
        };
        page.items.push(deco);
        project.updatedAt = Date.now();
        return {
          changed: true,
          result: ensureOk(tool, mode, `Added comic ${decoKind} decoration.`, { decorationId: decoId }, { createdIds: [decoId] }),
        };
      }

      return {
        changed: false,
        result: ensureFail(tool, mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
      };
    }

    case 'export_artwork': {
      const format = args.format as string;
      if (format === 'gurat') {
        const serialized = serializeHeadlessProject(project);
        if (!serialized.ok) {
          return {
            changed: false,
            result: ensureFail(tool, mode, 'PROJECT_TOO_LARGE_FOR_HEADLESS', serialized.error),
          };
        }
        return {
          changed: false,
          result: ensureOk(tool, mode, `Exported .gurat JSON (${serialized.byteLength} bytes).`, {
            format: 'gurat',
            mimeType: 'application/json',
            byteLength: serialized.byteLength,
            content: serialized.json,
          }),
        };
      }
      if (format === 'svg') {
        const width = (args.width as number | undefined) ?? 1024;
        const height = (args.height as number | undefined) ?? 768;
        const svg = renderHeadlessSvg(project, width, height, toolState.projection, Boolean(args.transparent));
        return {
          changed: false,
          result: ensureOk(tool, mode, `Exported SVG (${width}x${height}).`, {
            format: 'svg',
            mimeType: 'image/svg+xml',
            width,
            height,
            content: svg,
          }),
        };
      }
      return {
        changed: false,
        result: ensureFail(
          tool,
          mode,
          'REQUIRES_LIVE_BROWSER',
          `Export format "${format}" requires a live browser WebGL renderer.`,
        ),
      };
    }

    default:
      return {
        changed: false,
        result: ensureFail(tool, mode, 'EXECUTION_FAILED', `Unhandled tool "${tool}".`),
      };
  }
}

async function executeProjectTool(
  project: GuratProject,
  args: Record<string, unknown>,
  mode: ToolExecutionMode,
  callbacks?: HeadlessProjectCallbacks,
): Promise<HeadlessExecResult> {
  const action = args.action as string;
  switch (action) {
    case 'list_cloud': {
      if (!callbacks?.listProjects) {
        return {
          project,
          changed: false,
          result: ensureOk(
            'manage_projects',
            mode,
            'No cloud callback attached; returning active project only.',
            { projects: [{ id: project.id, name: project.name, updatedAt: project.updatedAt }] },
          ),
        };
      }
      const projects = await callbacks.listProjects();
      return {
        project,
        changed: false,
        result: ensureOk('manage_projects', mode, `Listed ${projects.length} cloud project(s).`, { projects }),
      };
    }
    case 'create': {
      const name = typeof args.name === 'string' && args.name.trim().length > 0 ? args.name.trim() : 'Untitled Sketch';
      const templateId = typeof args.templateId === 'string' ? args.templateId : 'blank-3d';
      const next = callbacks?.createProject
        ? await callbacks.createProject(name, templateId)
        : createHeadlessProjectFromTemplate(makeId('proj'), name, templateId);
      return {
        project: next,
        changed: true,
        result: ensureOk('manage_projects', mode, `Created project "${next.name}".`, {
          projectId: next.id,
          name: next.name,
          templateId,
        }),
      };
    }
    case 'open': {
      const projectId = typeof args.projectId === 'string' ? args.projectId : '';
      if (!callbacks?.openProject) {
        return {
          project,
          changed: false,
          result: ensureFail('manage_projects', mode, 'NOT_FOUND', 'No project loader callback is attached.'),
        };
      }
      const loaded = await callbacks.openProject(projectId);
      if (!loaded) {
        return {
          project,
          changed: false,
          result: ensureFail('manage_projects', mode, 'NOT_FOUND', `Project "${projectId}" not found.`),
        };
      }
      return {
        project: loaded,
        changed: true,
        result: ensureOk('manage_projects', mode, `Opened project "${loaded.name}".`, {
          projectId: loaded.id,
          name: loaded.name,
        }),
      };
    }
    case 'save': {
      const sizeCheck = checkSerializedSize(project);
      if (!sizeCheck.ok) {
        return {
          project,
          changed: false,
          result: ensureFail('manage_projects', mode, 'PROJECT_TOO_LARGE_FOR_HEADLESS', sizeCheck.error),
        };
      }
      if (!callbacks?.saveProject) {
        return {
          project,
          changed: false,
          result: ensureOk('manage_projects', mode, 'Validated active project snapshot in memory.', {
            projectId: project.id,
            name: project.name,
          }),
        };
      }
      const saved = await callbacks.saveProject(project);
      if (!saved.ok) {
        return {
          project,
          changed: false,
          result: ensureFail('manage_projects', mode, 'EXECUTION_FAILED', saved.error ?? 'Failed to save project.'),
        };
      }
      return {
        project,
        changed: false,
        result: ensureOk('manage_projects', mode, `Saved project "${project.name}".`, { projectId: project.id }),
      };
    }
    case 'rename': {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) {
        return {
          project,
          changed: false,
          result: ensureFail('manage_projects', mode, 'INVALID_ARGS', 'rename requires a non-empty name.'),
        };
      }
      const targetId = typeof args.projectId === 'string' ? args.projectId : project.id;
      if (callbacks?.renameProject) {
        const renamed = await callbacks.renameProject(targetId, name);
        if (!renamed.ok) {
          return {
            project,
            changed: false,
            result: ensureFail('manage_projects', mode, 'EXECUTION_FAILED', renamed.error ?? 'Failed to rename project.'),
          };
        }
      }
      if (targetId === project.id) {
        const next = cloneProjectData(project);
        next.name = name;
        next.updatedAt = Date.now();
        return {
          project: next,
          changed: true,
          result: ensureOk('manage_projects', mode, `Renamed project to "${name}".`, { projectId: next.id, name }),
        };
      }
      return {
        project,
        changed: false,
        result: ensureOk('manage_projects', mode, `Renamed project "${targetId}" to "${name}".`, { projectId: targetId, name }),
      };
    }
    default:
      return {
        project,
        changed: false,
        result: ensureFail('manage_projects', mode, 'INVALID_ARGS', `Unsupported action "${action}".`),
      };
  }
}

function safeApplySingleTool(
  project: GuratProject,
  tool: GuratAiToolName,
  args: Record<string, unknown>,
  mode: ToolExecutionMode,
  toolState: ExecutorToolState,
): { changed: boolean; result: ToolCallResult } {
  try {
    return applySingleTool(project, tool, args, mode, toolState);
  } catch (err) {
    return {
      changed: false,
      result: ensureFail(
        tool,
        mode,
        'EXECUTION_FAILED',
        err instanceof Error ? err.message : 'Headless tool execution failed.',
      ),
    };
  }
}

function executeWithState(
  project: GuratProject,
  tool: GuratAiToolName,
  rawArgs: unknown,
  opts: HeadlessExecOptions,
  toolState: ExecutorToolState,
): Promise<HeadlessExecResult> {
  const mode: ToolExecutionMode = opts.mode ?? 'cloud';
  const validation = validateToolArgs(tool, rawArgs);
  if (!validation.ok) {
    return Promise.resolve({
      project,
      changed: false,
      result: ensureFail(tool, mode, validation.errorCode, validation.error),
    });
  }
  const args = validation.value;

  if (tool === 'manage_projects') {
    return executeProjectTool(project, args, mode, opts.projectCallbacks);
  }

  if (tool === 'undo_redo') {
    const direction = args.direction as 'undo' | 'redo';
    if (direction === 'undo' && opts.previousProject) {
      return Promise.resolve({
        project: cloneProjectData(opts.previousProject),
        changed: true,
        result: ensureOk(tool, mode, 'Restored previous project snapshot.', { direction, steps: 1 }),
      });
    }
    return Promise.resolve({
      project,
      changed: false,
      result: ensureFail(tool, mode, 'NOT_FOUND', `No headless ${direction} snapshot is available.`),
    });
  }

  if (tool === 'run_studio_batch') {
    const steps = args.steps as Array<{ tool: GuratAiToolName; args?: unknown }>;
    const draft = cloneProjectData(project);
    const draftToolState: ExecutorToolState = { ...toolState };
    const createdIds: string[] = [];
    const updatedIds: string[] = [];
    const deletedIds: string[] = [];
    let anyChanged = false;
    const stepSummaries: string[] = [];

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (step.tool === 'manage_projects' || step.tool === 'undo_redo') {
        return Promise.resolve({
          project,
          changed: false,
          result: ensureFail(
            tool,
            mode,
            'INVALID_ARGS',
            `Batch step ${i} (${step.tool}) is not allowed inside run_studio_batch.`,
          ),
        });
      }
      const stepCheck = validateToolArgs(step.tool, step.args ?? {});
      if (!stepCheck.ok) {
        return Promise.resolve({
          project,
          changed: false,
          result: ensureFail(tool, mode, stepCheck.errorCode, `Batch rolled back at step ${i} (${step.tool}): ${stepCheck.error}`),
        });
      }
      const stepOut = safeApplySingleTool(draft, step.tool, stepCheck.value, mode, draftToolState);
      if (!stepOut.result.ok) {
        return Promise.resolve({
          project,
          changed: false,
          result: ensureFail(
            tool,
            mode,
            stepOut.result.errorCode ?? 'EXECUTION_FAILED',
            `Batch rolled back at step ${i} (${step.tool}): ${stepOut.result.error ?? stepOut.result.summary}`,
          ),
        });
      }
      if (stepOut.changed) anyChanged = true;
      stepSummaries.push(stepOut.result.summary);
      if (stepOut.result.diff?.createdIds) createdIds.push(...stepOut.result.diff.createdIds);
      if (stepOut.result.diff?.updatedIds) updatedIds.push(...stepOut.result.diff.updatedIds);
      if (stepOut.result.diff?.deletedIds) deletedIds.push(...stepOut.result.diff.deletedIds);
    }

    if (anyChanged) {
      const sizeCheck = checkSerializedSize(draft);
      if (!sizeCheck.ok) {
        return Promise.resolve({
          project,
          changed: false,
          result: ensureFail(tool, mode, 'PROJECT_TOO_LARGE_FOR_HEADLESS', sizeCheck.error),
        });
      }
    }

    Object.assign(toolState, draftToolState);
    const label = typeof args.label === 'string' && args.label.trim().length > 0 ? args.label.trim() : 'Batch';
    return Promise.resolve({
      project: anyChanged ? draft : project,
      changed: anyChanged,
      result: ensureOk(
        tool,
        mode,
        `${label}: executed ${steps.length} step(s).`,
        { stepCount: steps.length, stepSummaries },
        { createdIds, updatedIds, deletedIds },
      ),
    });
  }

  const draft = cloneProjectData(project);
  const draftToolState: ExecutorToolState = { ...toolState };
  const outcome = safeApplySingleTool(draft, tool, args, mode, draftToolState);
  if (!outcome.result.ok) {
    return Promise.resolve({
      project,
      changed: false,
      result: outcome.result,
    });
  }
  if (outcome.changed) {
    const sizeCheck = checkSerializedSize(draft);
    if (!sizeCheck.ok) {
      return Promise.resolve({
        project,
        changed: false,
        result: ensureFail(tool, mode, 'PROJECT_TOO_LARGE_FOR_HEADLESS', sizeCheck.error),
      });
    }
  }
  Object.assign(toolState, draftToolState);
  return Promise.resolve({
    project: outcome.changed ? draft : project,
    changed: outcome.changed,
    result: outcome.result,
  });
}

/**
 * Pure headless executor that validates and applies any of the 28 Gurat AI tools against a GuratProject.
 */
export async function executeHeadlessTool(
  project: GuratProject,
  tool: GuratAiToolName,
  rawArgs: unknown,
  opts: HeadlessExecOptions = {},
): Promise<HeadlessExecResult> {
  return executeWithState(project, tool, rawArgs, opts, { ...DEFAULT_TOOL_STATE });
}

/**
 * Stateful headless executor wrapper supporting persistent tool configuration and multi-step undo/redo.
 */
export function createHeadlessExecutor(
  initial: GuratProject,
  opts: HeadlessExecOptions = {},
): GuratCommandExecutor & { getProject(): GuratProject; setProject(next: GuratProject): void } {
  const mode: ToolExecutionMode = opts.mode ?? 'cloud';
  let current = cloneProjectData(initial);
  const toolState: ExecutorToolState = { ...DEFAULT_TOOL_STATE };
  const undoStack: GuratProject[] = [];
  const redoStack: GuratProject[] = [];

  return {
    mode,
    getProject(): GuratProject {
      return current;
    },
    setProject(next: GuratProject): void {
      current = cloneProjectData(next);
      undoStack.length = 0;
      redoStack.length = 0;
    },
    async execute(tool: GuratAiToolName, rawArgs: unknown): Promise<ToolCallResult> {
      if (tool === 'undo_redo') {
        const validation = validateToolArgs(tool, rawArgs);
        if (!validation.ok) {
          return ensureFail(tool, mode, validation.errorCode, validation.error);
        }
        const direction = validation.value.direction as 'undo' | 'redo';
        const steps = (validation.value.steps as number | undefined) ?? 1;
        let moved = 0;
        for (let i = 0; i < steps; i++) {
          if (direction === 'undo') {
            const prev = undoStack.pop();
            if (!prev) break;
            redoStack.push(cloneProjectData(current));
            current = prev;
            moved++;
          } else {
            const next = redoStack.pop();
            if (!next) break;
            undoStack.push(cloneProjectData(current));
            current = next;
            moved++;
          }
        }
        if (moved === 0) {
          return ensureFail(tool, mode, 'NOT_FOUND', `Nothing to ${direction}.`);
        }
        return ensureOk(tool, mode, `Performed ${direction} for ${moved} step(s).`, { direction, steps: moved });
      }

      const prevSnapshot = cloneProjectData(current);
      const out = await executeWithState(current, tool, rawArgs, opts, toolState);
      if (out.result.ok && out.changed) {
        undoStack.push(prevSnapshot);
        if (undoStack.length > DEFAULT_UNDO_HISTORY_LIMIT) {
          undoStack.shift();
        }
        redoStack.length = 0;
        current = out.project;
      }
      return out.result;
    },
  };
}
