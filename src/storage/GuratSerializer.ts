import {
  createDefaultMaterial,
  createDefaultProject,
  type AnimationConfig,
  type CameraBookmark,
  type CameraState,
  type CanvasLayerData,
  type CanvasPlaneData,
  type CustomBrushDefinition,
  type DefaultPlaneMode,
  type EnvironmentConfig,
  type FillPolygonData,
  type FillTextureConfig,
  type GroupData,
  type GroupModifiers,
  type GuideData,
  type GuideType,
  type GuratProject,
  type HingeConfig,
  type MaterialMode,
  type MirrorPlaneConfig,
  type PatternType,
  type PrimitiveKind,
  type RadialSymmetryConfig,
  type ReferenceSwatchItem,
  type SceneLightData,
  type StrokeData,
  type StrokeMaterialConfig,
  type StrokePoint,
  type SunMode,
  type SurfaceTextureId,
  type Vec3,
} from '../engine/core/types';
import { normalizeAnimationConfig } from '../engine/animation/TimelineManager';
import {
  isValidSurfaceTextureId,
  normalizeGroupModifiers,
} from '../engine/stage/StageManager';
import {
  parseCustomBrushDefinition,
  sanitizeCustomBrushForStorage,
} from './BrushSerializer';

export type DeserializeResult =
  | { ok: true; project: GuratProject }
  | { ok: false; error: string };

const DEFAULT_BRUSH_ID = 'technical-pen';
const DEFAULT_STROKE_SIZE = 0.032;
const DEFAULT_BOOKMARK_TRANSITION_MS = 1200;
const LEGACY_V1_FOV = 45;

const VALID_MATERIAL_MODES: ReadonlySet<string> = new Set<MaterialMode>([
  'shaded',
  'shadeless',
  'glow',
  'cutout',
  'glass',
]);

const VALID_PATTERNS: ReadonlySet<string> = new Set<PatternType>([
  'none',
  'dot',
  'line',
  'cross',
  'terrazzo',
  'stippled',
]);

const VALID_GUIDE_TYPES: ReadonlySet<string> = new Set<GuideType>([
  'extruded',
  'primitive',
  'loft',
  'bent',
  'imported-mesh',
  'reference-image',
]);

const VALID_PRIMITIVE_KINDS: ReadonlySet<string> = new Set<PrimitiveKind>([
  'plane',
  'sphere',
  'cylinder',
  'cube',
  'cone',
  'torus',
]);

const VALID_MIRROR_AXES: ReadonlySet<string> = new Set(['x', 'y', 'z']);
const VALID_PLANE_MODES: ReadonlySet<string> = new Set<DefaultPlaneMode>([
  'ground',
  'view',
  'xy',
  'yz',
]);
const VALID_SUN_MODES: ReadonlySet<string> = new Set<SunMode>(['sun', 'moon']);
const VALID_LIGHT_KINDS: ReadonlySet<string> = new Set<SceneLightData['kind']>(['point', 'spot']);
const VALID_BEND_AXES: ReadonlySet<string> = new Set(['x', 'y']);
const SAFE_REFERENCE_IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp);base64,/i;

function clampRange(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function roundPixelateSize(n: number, fallback = 4): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(2, Math.min(16, Math.round(n)));
}

function round4(n: number, fallback = 0): number {
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

function roundPositive4(n: number, fallback: number): number {
  if (!Number.isFinite(n) || n <= 0) return fallback;
  const rounded = round4(n, fallback);
  return rounded > 0 ? rounded : fallback;
}

function roundNonNegative4(n: number, fallback: number): number {
  if (!Number.isFinite(n) || n < 0) return fallback;
  return round4(n, fallback);
}

function clamp01(n: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(1, n));
}

function roundOpacity4(n: number, fallback = 1): number {
  return round4(clamp01(n, fallback), fallback);
}

function roundVec2(v: [number, number], fallback: [number, number] = [0, 0]): [number, number] {
  return [round4(v[0], fallback[0]), round4(v[1], fallback[1])];
}

function roundVec3(v: Vec3, fallback: Vec3 = [0, 0, 0]): Vec3 {
  return [round4(v[0], fallback[0]), round4(v[1], fallback[1]), round4(v[2], fallback[2])];
}

function roundCamera(camera: CameraState, defaults: CameraState): CameraState {
  return {
    target: roundVec3(camera.target, defaults.target),
    azimuth: round4(camera.azimuth, defaults.azimuth),
    polar: round4(camera.polar, defaults.polar),
    distance: roundPositive4(camera.distance, defaults.distance),
    fov: roundPositive4(camera.fov, defaults.fov),
  };
}

function roundHinge(h: HingeConfig): HingeConfig {
  return {
    enabled: Boolean(h.enabled),
    pivot: roundVec3(h.pivot, [0, 0, 0]),
    axis: roundVec3(h.axis, [1, 0, 0]),
    angle: round4(h.angle, 0),
  };
}

function roundCanvasLayer(l: CanvasLayerData): CanvasLayerData {
  return {
    id: l.id,
    name: l.name,
    visible: Boolean(l.visible),
    locked: Boolean(l.locked),
    opacity: roundOpacity4(l.opacity, 1),
    isReference: Boolean(l.isReference),
  };
}

function roundCanvasPlane(c: CanvasPlaneData): CanvasPlaneData {
  const out: CanvasPlaneData = {
    id: c.id,
    name: c.name,
    visible: Boolean(c.visible),
    locked: Boolean(c.locked),
    position: roundVec3(c.position, [0, 0, 0]),
    rotation: roundVec3(c.rotation, [0, 0, 0]),
    scale: roundVec3(c.scale, [1, 1, 1]),
    width: roundPositive4(c.width, 4),
    height: roundPositive4(c.height, 4),
    clipToBounds: Boolean(c.clipToBounds),
    layers: c.layers.map(roundCanvasLayer),
    activeLayerId: c.activeLayerId,
  };
  if (c.isPortalFrame !== undefined) {
    out.isPortalFrame = Boolean(c.isPortalFrame);
  }
  if (c.hinge !== undefined) {
    out.hinge = roundHinge(c.hinge);
  }
  return out;
}

function roundFillTexture(tex: FillTextureConfig): FillTextureConfig | undefined {
  if (!SAFE_REFERENCE_IMAGE_DATA_URL.test(tex.imageDataUrl)) return undefined;
  return {
    imageDataUrl: tex.imageDataUrl,
    ...(typeof tex.name === 'string' && tex.name.trim().length > 0
      ? { name: tex.name.trim().slice(0, 80) }
      : {}),
    fit: tex.fit === 'stretch' ? 'stretch' : 'tile',
    scale: round4(clampRange(tex.scale, 0.1, 10, 1), 1),
    rotation: round4(tex.rotation, 0),
    offset: [
      round4(clampRange(tex.offset[0], -10, 10, 0), 0),
      round4(clampRange(tex.offset[1], -10, 10, 0), 0),
    ],
  };
}

function roundFillPolygon(f: FillPolygonData): FillPolygonData {
  const out: FillPolygonData = {
    id: f.id,
    groupId: f.groupId,
    guideId: f.guideId,
    canvasId: f.canvasId,
    canvasLayerId: f.canvasLayerId,
    planeOrigin: roundVec3(f.planeOrigin, [0, 0, 0]),
    planeNormal: roundVec3(f.planeNormal, [0, 0, 1]),
    planeTangent: roundVec3(f.planeTangent, [1, 0, 0]),
    contour: f.contour.map((pt) => roundVec2(pt, [0, 0])),
    material: roundMaterial(f.material),
  };
  if (typeof f.frameIndex === 'number' && Number.isInteger(f.frameIndex) && f.frameIndex >= 0) {
    out.frameIndex = f.frameIndex;
  }
  if (f.holes !== undefined) {
    out.holes = f.holes.map((ring) => ring.map((pt) => roundVec2(pt, [0, 0])));
  }
  if (f.texture !== undefined) {
    const cleanTex = roundFillTexture(f.texture);
    if (cleanTex) {
      out.texture = cleanTex;
    }
  }
  return out;
}

function roundGroupModifiers(modifiers: GroupModifiers): GroupModifiers {
  const normalized = normalizeGroupModifiers(modifiers);
  return {
    boilEnabled: normalized.boilEnabled,
    boilAmplitude: round4(normalized.boilAmplitude, 0.025),
    boilSpeed: round4(normalized.boilSpeed, 10),
    buildOnEnabled: normalized.buildOnEnabled,
    buildOnProgress: roundOpacity4(normalized.buildOnProgress, 1),
    outlineEnabled: normalized.outlineEnabled,
    outlineWidth: round4(normalized.outlineWidth, 1.32),
    outlineColor: normalized.outlineColor,
  };
}

function roundAnimationConfig(config: AnimationConfig): AnimationConfig {
  const normalized = normalizeAnimationConfig(config);
  const out: AnimationConfig = {
    enabled: normalized.enabled,
    frameCount: normalized.frameCount,
    fps: normalized.fps,
    currentFrame: normalized.currentFrame,
    loop: normalized.loop,
    onionSkinEnabled: normalized.onionSkinEnabled,
    onionSkinBefore: normalized.onionSkinBefore,
    onionSkinAfter: normalized.onionSkinAfter,
    onionSkinOpacity: round4(normalized.onionSkinOpacity, 0.25),
  };
  if (normalized.frameHolds) {
    out.frameHolds = { ...normalized.frameHolds };
  }
  if (normalized.playbackStart !== undefined) {
    out.playbackStart = normalized.playbackStart;
  }
  if (normalized.playbackEnd !== undefined) {
    out.playbackEnd = normalized.playbackEnd;
  }
  if (normalized.tracks) {
    out.tracks = normalized.tracks;
  }
  if (normalized.audioTracks && normalized.audioTracks.length > 0) {
    out.audioTracks = normalized.audioTracks;
  }
  return out;
}

function roundEnvironmentOverride(
  override: NonNullable<CameraBookmark['environmentOverride']>,
): NonNullable<CameraBookmark['environmentOverride']> {
  const out: NonNullable<CameraBookmark['environmentOverride']> = {};
  if (override.backgroundColor !== undefined) {
    out.backgroundColor = override.backgroundColor;
  }
  if (override.lightAzimuth !== undefined && Number.isFinite(override.lightAzimuth)) {
    out.lightAzimuth = round4(override.lightAzimuth, 0);
  }
  if (override.lightElevation !== undefined && Number.isFinite(override.lightElevation)) {
    out.lightElevation = round4(override.lightElevation, 0);
  }
  if (override.sunMode !== undefined && VALID_SUN_MODES.has(override.sunMode)) {
    out.sunMode = override.sunMode;
  }
  if (override.toonShading !== undefined) {
    out.toonShading = Boolean(override.toonShading);
  }
  if (override.bloomEnabled !== undefined) {
    out.bloomEnabled = Boolean(override.bloomEnabled);
  }
  return out;
}

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function roundHingeAngles(angles: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(angles)) {
    if (UNSAFE_OBJECT_KEYS.has(key)) continue;
    if (Number.isFinite(value)) {
      out[key] = round4(value, 0);
    }
  }
  return out;
}

function roundBookmark(b: CameraBookmark, defaultCamera: CameraState): CameraBookmark {
  const out: CameraBookmark = {
    id: b.id,
    name: b.name,
    camera: roundCamera(b.camera, defaultCamera),
    thumbnailDataUrl: b.thumbnailDataUrl,
    transitionMs:
      Number.isFinite(b.transitionMs) && b.transitionMs >= 0
        ? Math.round(b.transitionMs)
        : DEFAULT_BOOKMARK_TRANSITION_MS,
  };
  if (b.environmentOverride !== undefined) {
    out.environmentOverride = roundEnvironmentOverride(b.environmentOverride);
  }
  if (b.hingeAngles !== undefined) {
    out.hingeAngles = roundHingeAngles(b.hingeAngles);
  }
  return out;
}

function roundLight(l: SceneLightData): SceneLightData {
  const out: SceneLightData = {
    id: l.id,
    name: l.name,
    kind: l.kind,
    visible: Boolean(l.visible),
    position: roundVec3(l.position, [0, 0, 0]),
    color: l.color,
    intensity: roundNonNegative4(l.intensity, 1),
    distance: roundNonNegative4(l.distance, 0),
    castGroundPool: Boolean(l.castGroundPool),
  };
  if (l.target !== undefined) {
    out.target = roundVec3(l.target, [0, 0, 0]);
  }
  return out;
}

const GRADIENT_HEX_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function roundMaterial(mat: StrokeMaterialConfig): StrokeMaterialConfig {
  const defaults = createDefaultMaterial();
  const out: StrokeMaterialConfig = {
    color: mat.color,
    opacity: round4(mat.opacity, defaults.opacity),
    mode: mat.mode,
    pattern: mat.pattern,
    patternIntensity: round4(mat.patternIntensity, defaults.patternIntensity),
    patternAngle: round4(mat.patternAngle, defaults.patternAngle),
    patternContrast: round4(mat.patternContrast, defaults.patternContrast),
    patternScale: roundPositive4(mat.patternScale, defaults.patternScale),
  };
  if (typeof mat.gradientEndColor === 'string' && GRADIENT_HEX_RE.test(mat.gradientEndColor.trim())) {
    out.gradientEndColor = mat.gradientEndColor.trim().toLowerCase();
  }
  return out;
}

function roundStrokePoint(p: StrokePoint): StrokePoint {
  return {
    position: roundVec3(p.position, [0, 0, 0]),
    normal: roundVec3(p.normal, [0, 1, 0]),
    pressure: round4(p.pressure, 1),
    tilt: [round4(p.tilt[0], 0), round4(p.tilt[1], 0)],
    t: round4(p.t, 0),
  };
}

function roundGuide(g: GuideData): GuideData {
  const out: GuideData = {
    id: g.id,
    name: g.name,
    type: g.type,
    visible: g.visible,
    position: roundVec3(g.position, [0, 0, 0]),
    rotation: roundVec3(g.rotation, [0, 0, 0]),
    scale: roundVec3(g.scale, [1, 1, 1]),
  };
  if (g.primitiveKind !== undefined) {
    out.primitiveKind = g.primitiveKind;
  }
  if (g.extrudedCurve !== undefined) {
    out.extrudedCurve = g.extrudedCurve.map((pt) => roundVec3(pt, [0, 0, 0]));
  }
  if (g.extrudedViewDir !== undefined) {
    out.extrudedViewDir = roundVec3(g.extrudedViewDir, [0, 0, -1]);
  }
  if (g.extrudedDepthSpan !== undefined) {
    out.extrudedDepthSpan = roundPositive4(g.extrudedDepthSpan, 4);
  }
  if (g.loftCurves !== undefined) {
    out.loftCurves = g.loftCurves.map((curve) => curve.map((pt) => roundVec3(pt, [0, 0, 0])));
  }
  if (g.loftTension !== undefined) {
    out.loftTension = round4(clamp01(g.loftTension, 0.5), 0.5);
  }
  if (g.bendAngle !== undefined) {
    out.bendAngle = round4(clampRange(g.bendAngle, -Math.PI, Math.PI, 0), 0);
  }
  if (g.bendAxis !== undefined && VALID_BEND_AXES.has(g.bendAxis)) {
    out.bendAxis = g.bendAxis;
  }
  if (g.revolveProfile !== undefined) {
    out.revolveProfile = g.revolveProfile.map((pt) => roundVec3(pt, [0, 0, 0]));
  }
  if (g.revolveSegments !== undefined) {
    out.revolveSegments = Number.isFinite(g.revolveSegments)
      ? Math.max(3, Math.min(128, Math.round(g.revolveSegments)))
      : 32;
  }
  if (g.referenceImageDataUrl !== undefined) {
    out.referenceImageDataUrl = g.referenceImageDataUrl;
  }
  if (g.referenceAspect !== undefined) {
    out.referenceAspect = roundPositive4(g.referenceAspect, 1);
  }
  if (g.referenceOpacity !== undefined) {
    out.referenceOpacity = round4(clampRange(g.referenceOpacity, 0.05, 1, 0.75), 0.75);
  }
  if (g.importedPositions !== undefined) {
    out.importedPositions = g.importedPositions.map((n) => round4(n, 0));
  }
  if (g.importedIndices !== undefined) {
    out.importedIndices = g.importedIndices.map((idx) =>
      Number.isFinite(idx) && idx >= 0 ? Math.trunc(idx) : 0,
    );
  }
  return out;
}

export function serializeGuratProject(project: GuratProject): string {
  const defaults = createDefaultProject(project.id, project.name);
  const compact: GuratProject = {
    schemaVersion: 3,
    app: 'gurat',
    id: project.id,
    name: project.name,
    updatedAt: Number.isFinite(project.updatedAt) ? Math.round(project.updatedAt) : Date.now(),
    activeGroupId: project.activeGroupId,
    activeGuideId: project.activeGuideId,
    activeCanvasId: project.activeCanvasId ?? null,
    defaultPlaneMode: project.defaultPlaneMode,
    guideLock: project.guideLock,
    isolateGuide: project.isolateGuide,
    camera: roundCamera(project.camera, defaults.camera),
    environment: {
      presetId: project.environment.presetId,
      backgroundColor: project.environment.backgroundColor,
      showGrid: project.environment.showGrid,
      gridOpacity: round4(project.environment.gridOpacity, defaults.environment.gridOpacity),
      lightAzimuth: round4(project.environment.lightAzimuth, defaults.environment.lightAzimuth),
      lightElevation: round4(
        project.environment.lightElevation,
        defaults.environment.lightElevation,
      ),
      shadowsEnabled: project.environment.shadowsEnabled,
      sunMode: VALID_SUN_MODES.has(project.environment.sunMode)
        ? project.environment.sunMode
        : defaults.environment.sunMode,
      toonShading: Boolean(project.environment.toonShading),
      bloomEnabled: Boolean(project.environment.bloomEnabled),
      bloomStrength: roundNonNegative4(
        project.environment.bloomStrength,
        defaults.environment.bloomStrength,
      ),
      paperGrainEnabled: Boolean(project.environment.paperGrainEnabled),
      paperGrainIntensity: roundOpacity4(
        project.environment.paperGrainIntensity,
        defaults.environment.paperGrainIntensity,
      ),
      surfaceTexture: isValidSurfaceTextureId(project.environment.surfaceTexture)
        ? project.environment.surfaceTexture
        : project.environment.paperGrainEnabled
          ? 'sketchbook'
          : 'smooth',
      contextFadeEnabled: Boolean(project.environment.contextFadeEnabled),
      dofEnabled: Boolean(project.environment.dofEnabled),
      dofFocus: roundPositive4(project.environment.dofFocus, defaults.environment.dofFocus),
      dofAperture: roundNonNegative4(
        project.environment.dofAperture,
        defaults.environment.dofAperture,
      ),
      pixelateEnabled: Boolean(project.environment.pixelateEnabled),
      pixelateSize: roundPixelateSize(
        project.environment.pixelateSize,
        defaults.environment.pixelateSize,
      ),
    },
    mirror: {
      enabled: project.mirror.enabled,
      axis: project.mirror.axis,
      position: roundVec3(project.mirror.position, defaults.mirror.position),
      rotation: roundVec3(project.mirror.rotation, defaults.mirror.rotation),
    },
    ...(project.radialSymmetry !== undefined
      ? {
          radialSymmetry: {
            enabled: Boolean(project.radialSymmetry.enabled),
            axis: VALID_MIRROR_AXES.has(project.radialSymmetry.axis)
              ? project.radialSymmetry.axis
              : 'y',
            count: Number.isFinite(project.radialSymmetry.count)
              ? Math.max(3, Math.min(16, Math.round(project.radialSymmetry.count)))
              : 6,
            origin: roundVec3(project.radialSymmetry.origin, [0, 0, 0]),
          },
        }
      : {}),
    ...(project.animation !== undefined
      ? { animation: roundAnimationConfig(project.animation) }
      : {}),
    groups: project.groups.map((grp) => {
      const out: GroupData = {
        id: grp.id,
        name: grp.name,
        color: grp.color,
        visible: grp.visible,
        locked: grp.locked,
        parentId: grp.parentId,
        opacity: roundOpacity4(grp.opacity, 1),
        isReference: Boolean(grp.isReference),
      };
      if (grp.modifiers !== undefined) {
        out.modifiers = roundGroupModifiers(grp.modifiers);
      }
      return out;
    }),
    guides: project.guides.map(roundGuide),
    canvases: (project.canvases ?? []).map(roundCanvasPlane),
    fills: (project.fills ?? []).map(roundFillPolygon),
    bookmarks: (project.bookmarks ?? []).map((b) => roundBookmark(b, defaults.camera)),
    lights: (project.lights ?? []).map(roundLight),
    strokes: project.strokes.map((s) => {
      const out: StrokeData = {
        id: s.id,
        groupId: s.groupId,
        guideId: s.guideId,
        brushId: s.brushId,
        ...(s.dimensionMode === '2d' || s.dimensionMode === '3d'
          ? { dimensionMode: s.dimensionMode }
          : {}),
        size: roundPositive4(s.size, DEFAULT_STROKE_SIZE),
        material: roundMaterial(s.material),
        points: s.points.map(roundStrokePoint),
      };
      if (s.canvasId !== undefined) {
        out.canvasId = s.canvasId;
      }
      if (s.canvasLayerId !== undefined) {
        out.canvasLayerId = s.canvasLayerId;
      }
      if (typeof s.frameIndex === 'number' && Number.isInteger(s.frameIndex) && s.frameIndex >= 0) {
        out.frameIndex = s.frameIndex;
      }
      return out;
    }),
  };
  if (Array.isArray(project.customBrushes) && project.customBrushes.length > 0) {
    const sanitizedBrushes: CustomBrushDefinition[] = [];
    for (const brush of project.customBrushes) {
      try {
        sanitizedBrushes.push(sanitizeCustomBrushForStorage(brush));
      } catch {
        // Skip invalid custom brush entries during serialization.
      }
    }
    if (sanitizedBrushes.length > 0) {
      compact.customBrushes = sanitizedBrushes;
    }
  }
  if (Array.isArray(project.referenceSwatches) && project.referenceSwatches.length > 0) {
    const cleanSwatches: ReferenceSwatchItem[] = [];
    for (const sw of project.referenceSwatches) {
      if (
        sw &&
        typeof sw.id === 'string' &&
        sw.id.trim().length > 0 &&
        typeof sw.imageDataUrl === 'string' &&
        SAFE_REFERENCE_IMAGE_DATA_URL.test(sw.imageDataUrl)
      ) {
        cleanSwatches.push({
          id: sw.id.trim().slice(0, 80),
          name:
            typeof sw.name === 'string' && sw.name.trim().length > 0
              ? sw.name.trim().slice(0, 80)
              : 'Reference',
          imageDataUrl: sw.imageDataUrl,
          aspect: roundPositive4(sw.aspect, 1),
          kind: sw.kind === 'texture' ? 'texture' : 'reference',
        });
      }
    }
    if (cleanSwatches.length > 0) {
      compact.referenceSwatches = cleanSwatches;
    }
  }
  return JSON.stringify(compact);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseVec3(value: unknown): Vec3 | null {
  if (!Array.isArray(value) || value.length !== 3) return null;
  const [x, y, z] = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y) || !isFiniteNumber(z)) return null;
  return [x, y, z];
}

function parseVec2(value: unknown): [number, number] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [x, y] = value;
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return null;
  return [x, y];
}

function hydrateCamera(raw: unknown, defaults: CameraState): CameraState {
  if (!isPlainObject(raw)) return { ...defaults, target: [...defaults.target] };
  return {
    target: parseVec3(raw.target) ?? [...defaults.target],
    azimuth: isFiniteNumber(raw.azimuth) ? raw.azimuth : defaults.azimuth,
    polar: isFiniteNumber(raw.polar) ? raw.polar : defaults.polar,
    distance: isFiniteNumber(raw.distance) && raw.distance > 0 ? raw.distance : defaults.distance,
    fov: isFiniteNumber(raw.fov) && raw.fov > 0 ? raw.fov : defaults.fov,
  };
}

function hydrateEnvironment(raw: unknown, defaults: EnvironmentConfig): EnvironmentConfig {
  if (!isPlainObject(raw)) return { ...defaults };
  const paperGrainEnabled =
    typeof raw.paperGrainEnabled === 'boolean'
      ? raw.paperGrainEnabled
      : defaults.paperGrainEnabled;
  const surfaceTexture: SurfaceTextureId = isValidSurfaceTextureId(raw.surfaceTexture)
    ? raw.surfaceTexture
    : paperGrainEnabled
      ? 'sketchbook'
      : 'smooth';
  return {
    presetId: isNonEmptyString(raw.presetId) ? raw.presetId : defaults.presetId,
    backgroundColor: isNonEmptyString(raw.backgroundColor)
      ? raw.backgroundColor
      : defaults.backgroundColor,
    showGrid: typeof raw.showGrid === 'boolean' ? raw.showGrid : defaults.showGrid,
    gridOpacity: isFiniteNumber(raw.gridOpacity) ? raw.gridOpacity : defaults.gridOpacity,
    lightAzimuth: isFiniteNumber(raw.lightAzimuth) ? raw.lightAzimuth : defaults.lightAzimuth,
    lightElevation: isFiniteNumber(raw.lightElevation)
      ? raw.lightElevation
      : defaults.lightElevation,
    shadowsEnabled:
      typeof raw.shadowsEnabled === 'boolean' ? raw.shadowsEnabled : defaults.shadowsEnabled,
    sunMode:
      typeof raw.sunMode === 'string' && VALID_SUN_MODES.has(raw.sunMode)
        ? (raw.sunMode as SunMode)
        : defaults.sunMode,
    toonShading: typeof raw.toonShading === 'boolean' ? raw.toonShading : defaults.toonShading,
    bloomEnabled: typeof raw.bloomEnabled === 'boolean' ? raw.bloomEnabled : defaults.bloomEnabled,
    bloomStrength:
      isFiniteNumber(raw.bloomStrength) && raw.bloomStrength >= 0
        ? raw.bloomStrength
        : defaults.bloomStrength,
    paperGrainEnabled,
    paperGrainIntensity: isFiniteNumber(raw.paperGrainIntensity)
      ? clamp01(raw.paperGrainIntensity, defaults.paperGrainIntensity)
      : defaults.paperGrainIntensity,
    surfaceTexture,
    contextFadeEnabled:
      typeof raw.contextFadeEnabled === 'boolean'
        ? raw.contextFadeEnabled
        : defaults.contextFadeEnabled,
    dofEnabled: typeof raw.dofEnabled === 'boolean' ? raw.dofEnabled : defaults.dofEnabled,
    dofFocus:
      isFiniteNumber(raw.dofFocus) && raw.dofFocus > 0 ? raw.dofFocus : defaults.dofFocus,
    dofAperture:
      isFiniteNumber(raw.dofAperture) && raw.dofAperture >= 0
        ? raw.dofAperture
        : defaults.dofAperture,
    pixelateEnabled:
      typeof raw.pixelateEnabled === 'boolean'
        ? raw.pixelateEnabled
        : defaults.pixelateEnabled,
    pixelateSize: isFiniteNumber(raw.pixelateSize)
      ? roundPixelateSize(raw.pixelateSize, defaults.pixelateSize)
      : defaults.pixelateSize,
  };
}

function hydrateMirror(raw: unknown, defaults: MirrorPlaneConfig): MirrorPlaneConfig {
  if (!isPlainObject(raw)) {
    return {
      ...defaults,
      position: [...defaults.position],
      rotation: [...defaults.rotation],
    };
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : defaults.enabled,
    axis:
      typeof raw.axis === 'string' && VALID_MIRROR_AXES.has(raw.axis)
        ? (raw.axis as MirrorPlaneConfig['axis'])
        : defaults.axis,
    position: parseVec3(raw.position) ?? [...defaults.position],
    rotation: parseVec3(raw.rotation) ?? [...defaults.rotation],
  };
}

function hydrateRadialSymmetry(raw: unknown): RadialSymmetryConfig | undefined {
  if (!isPlainObject(raw)) return undefined;
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : false,
    axis:
      typeof raw.axis === 'string' && VALID_MIRROR_AXES.has(raw.axis)
        ? (raw.axis as RadialSymmetryConfig['axis'])
        : 'y',
    count: isFiniteNumber(raw.count)
      ? Math.max(3, Math.min(16, Math.round(raw.count)))
      : 6,
    origin: parseVec3(raw.origin) ?? [0, 0, 0],
  };
}

function hydrateMaterial(raw: unknown): StrokeMaterialConfig {
  const defaults = createDefaultMaterial();
  if (!isPlainObject(raw)) return defaults;
  const out: StrokeMaterialConfig = {
    color: isNonEmptyString(raw.color) ? raw.color : defaults.color,
    opacity: isFiniteNumber(raw.opacity) ? raw.opacity : defaults.opacity,
    mode:
      typeof raw.mode === 'string' && VALID_MATERIAL_MODES.has(raw.mode)
        ? (raw.mode as MaterialMode)
        : defaults.mode,
    pattern:
      typeof raw.pattern === 'string' && VALID_PATTERNS.has(raw.pattern)
        ? (raw.pattern as PatternType)
        : defaults.pattern,
    patternIntensity: isFiniteNumber(raw.patternIntensity)
      ? raw.patternIntensity
      : defaults.patternIntensity,
    patternAngle: isFiniteNumber(raw.patternAngle) ? raw.patternAngle : defaults.patternAngle,
    patternContrast: isFiniteNumber(raw.patternContrast)
      ? raw.patternContrast
      : defaults.patternContrast,
    patternScale:
      isFiniteNumber(raw.patternScale) && raw.patternScale > 0
        ? raw.patternScale
        : defaults.patternScale,
  };
  if (typeof raw.gradientEndColor === 'string' && GRADIENT_HEX_RE.test(raw.gradientEndColor.trim())) {
    out.gradientEndColor = raw.gradientEndColor.trim().toLowerCase();
  }
  return out;
}

function parseGroup(raw: unknown, index: number): GroupData | string {
  if (!isPlainObject(raw)) return `Invalid group entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Group at index ${index} is missing a valid "id".`;
  const group: GroupData = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Group',
    color: isNonEmptyString(raw.color) ? raw.color : '#3b82f6',
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    locked: typeof raw.locked === 'boolean' ? raw.locked : false,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
    opacity: isFiniteNumber(raw.opacity) ? clamp01(raw.opacity, 1) : 1,
    isReference: typeof raw.isReference === 'boolean' ? raw.isReference : false,
  };
  if (raw.modifiers !== undefined) {
    if (!isPlainObject(raw.modifiers)) {
      return `Group "${raw.id}" has invalid "modifiers" object.`;
    }
    group.modifiers = normalizeGroupModifiers(raw.modifiers as Partial<GroupModifiers>);
  }
  return group;
}

function parseHinge(raw: unknown, canvasId: string): HingeConfig | string {
  if (!isPlainObject(raw)) return `Canvas "${canvasId}" has invalid "hinge" object.`;
  const pivot: Vec3 | null = raw.pivot === undefined ? [0, 0, 0] : parseVec3(raw.pivot);
  if (!pivot) return `Canvas "${canvasId}" hinge has invalid "pivot" Vec3.`;
  const axis: Vec3 | null = raw.axis === undefined ? [1, 0, 0] : parseVec3(raw.axis);
  if (!axis) return `Canvas "${canvasId}" hinge has invalid "axis" Vec3.`;
  if (raw.angle !== undefined && !isFiniteNumber(raw.angle)) {
    return `Canvas "${canvasId}" hinge has invalid "angle" number.`;
  }
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : false,
    pivot,
    axis,
    angle: isFiniteNumber(raw.angle) ? raw.angle : 0,
  };
}

function parseCanvasLayer(
  raw: unknown,
  canvasId: string,
  index: number,
): CanvasLayerData | string {
  if (!isPlainObject(raw)) {
    return `Canvas "${canvasId}" has invalid layer entry at index ${index}.`;
  }
  if (!isNonEmptyString(raw.id)) {
    return `Canvas "${canvasId}" layer at index ${index} is missing a valid "id".`;
  }
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Layer',
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    locked: typeof raw.locked === 'boolean' ? raw.locked : false,
    opacity: isFiniteNumber(raw.opacity) ? clamp01(raw.opacity, 1) : 1,
    isReference: typeof raw.isReference === 'boolean' ? raw.isReference : false,
  };
}

function parseCanvas(raw: unknown, index: number): CanvasPlaneData | string {
  if (!isPlainObject(raw)) return `Invalid canvas entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Canvas at index ${index} is missing a valid "id".`;
  if (!Array.isArray(raw.layers)) {
    return `Canvas "${raw.id}" is missing required "layers" array.`;
  }

  const layers: CanvasLayerData[] = [];
  for (let i = 0; i < raw.layers.length; i++) {
    const layer = parseCanvasLayer(raw.layers[i], raw.id, i);
    if (typeof layer === 'string') return layer;
    layers.push(layer);
  }

  const layerIds = new Set(layers.map((l) => l.id));
  const activeLayerId =
    isNonEmptyString(raw.activeLayerId) && (layers.length === 0 || layerIds.has(raw.activeLayerId))
      ? raw.activeLayerId
      : (layers[0]?.id ?? '');

  const canvas: CanvasPlaneData = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Canvas',
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    locked: typeof raw.locked === 'boolean' ? raw.locked : false,
    position: parseVec3(raw.position) ?? [0, 0, 0],
    rotation: parseVec3(raw.rotation) ?? [0, 0, 0],
    scale: parseVec3(raw.scale) ?? [1, 1, 1],
    width: isFiniteNumber(raw.width) && raw.width > 0 ? raw.width : 4,
    height: isFiniteNumber(raw.height) && raw.height > 0 ? raw.height : 4,
    clipToBounds: typeof raw.clipToBounds === 'boolean' ? raw.clipToBounds : false,
    layers,
    activeLayerId,
  };

  if (typeof raw.isPortalFrame === 'boolean') {
    canvas.isPortalFrame = raw.isPortalFrame;
  }
  if (raw.hinge !== undefined) {
    const hinge = parseHinge(raw.hinge, raw.id);
    if (typeof hinge === 'string') return hinge;
    canvas.hinge = hinge;
  }
  return canvas;
}

function parsePoint2List(raw: unknown, label: string): Array<[number, number]> | string {
  if (!Array.isArray(raw)) return `${label} must be an array of [x,y] tuples.`;
  const points: Array<[number, number]> = [];
  for (let i = 0; i < raw.length; i++) {
    const pt = parseVec2(raw[i]);
    if (!pt) return `${label} entry ${i} is missing a valid finite [x,y] tuple.`;
    points.push(pt);
  }
  return points;
}

function parseFill(raw: unknown, index: number, defaultGroupId: string): FillPolygonData | string {
  if (!isPlainObject(raw)) return `Invalid fill entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Fill at index ${index} is missing a valid "id".`;
  const contour = parsePoint2List(raw.contour, `Fill "${raw.id}" contour`);
  if (typeof contour === 'string') return contour;

  const planeOrigin: Vec3 | null =
    raw.planeOrigin === undefined ? [0, 0, 0] : parseVec3(raw.planeOrigin);
  if (!planeOrigin) return `Fill "${raw.id}" has invalid "planeOrigin" Vec3.`;
  const planeNormal: Vec3 | null =
    raw.planeNormal === undefined ? [0, 0, 1] : parseVec3(raw.planeNormal);
  if (!planeNormal) return `Fill "${raw.id}" has invalid "planeNormal" Vec3.`;
  const planeTangent: Vec3 | null =
    raw.planeTangent === undefined ? [1, 0, 0] : parseVec3(raw.planeTangent);
  if (!planeTangent) return `Fill "${raw.id}" has invalid "planeTangent" Vec3.`;

  const fill: FillPolygonData = {
    id: raw.id,
    groupId: isNonEmptyString(raw.groupId) ? raw.groupId : defaultGroupId,
    guideId: typeof raw.guideId === 'string' ? raw.guideId : null,
    canvasId: typeof raw.canvasId === 'string' ? raw.canvasId : null,
    canvasLayerId: typeof raw.canvasLayerId === 'string' ? raw.canvasLayerId : null,
    planeOrigin,
    planeNormal,
    planeTangent,
    contour,
    material: hydrateMaterial(raw.material),
  };

  if (raw.frameIndex !== undefined) {
    if (!isFiniteNumber(raw.frameIndex) || !Number.isInteger(raw.frameIndex) || raw.frameIndex < 0) {
      return `Fill "${raw.id}" has invalid "frameIndex": expected non-negative integer.`;
    }
    fill.frameIndex = raw.frameIndex;
  }

  if (raw.holes !== undefined) {
    if (!Array.isArray(raw.holes)) return `Fill "${raw.id}" field "holes" must be an array.`;
    const holes: Array<Array<[number, number]>> = [];
    for (let i = 0; i < raw.holes.length; i++) {
      const ring = parsePoint2List(raw.holes[i], `Fill "${raw.id}" hole ${i}`);
      if (typeof ring === 'string') return ring;
      holes.push(ring);
    }
    fill.holes = holes;
  }

  if (raw.texture !== undefined && isPlainObject(raw.texture)) {
    const url = raw.texture.imageDataUrl;
    if (typeof url === 'string' && SAFE_REFERENCE_IMAGE_DATA_URL.test(url)) {
      const rawOffset = Array.isArray(raw.texture.offset) ? raw.texture.offset : [0, 0];
      fill.texture = {
        imageDataUrl: url,
        ...(typeof raw.texture.name === 'string' && raw.texture.name.trim().length > 0
          ? { name: raw.texture.name.trim().slice(0, 80) }
          : {}),
        fit: raw.texture.fit === 'stretch' ? 'stretch' : 'tile',
        scale: isFiniteNumber(raw.texture.scale)
          ? clampRange(raw.texture.scale, 0.1, 10, 1)
          : 1,
        rotation: isFiniteNumber(raw.texture.rotation) ? raw.texture.rotation : 0,
        offset: [
          isFiniteNumber(rawOffset[0]) ? clampRange(rawOffset[0], -10, 10, 0) : 0,
          isFiniteNumber(rawOffset[1]) ? clampRange(rawOffset[1], -10, 10, 0) : 0,
        ],
      };
    }
  }

  return fill;
}

function parseBookmark(
  raw: unknown,
  index: number,
  defaultCamera: CameraState,
): CameraBookmark | string {
  if (!isPlainObject(raw)) return `Invalid bookmark entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Bookmark at index ${index} is missing a valid "id".`;
  if (!isPlainObject(raw.camera)) {
    return `Bookmark "${raw.id}" is missing required "camera" object.`;
  }
  if (raw.camera.target !== undefined && !parseVec3(raw.camera.target)) {
    return `Bookmark "${raw.id}" camera has invalid "target" Vec3.`;
  }
  if (raw.camera.fov !== undefined && (!isFiniteNumber(raw.camera.fov) || raw.camera.fov <= 0)) {
    return `Bookmark "${raw.id}" camera has invalid "fov".`;
  }
  if (
    raw.camera.distance !== undefined &&
    (!isFiniteNumber(raw.camera.distance) || raw.camera.distance <= 0)
  ) {
    return `Bookmark "${raw.id}" camera has invalid "distance".`;
  }
  if (raw.thumbnailDataUrl !== undefined && raw.thumbnailDataUrl !== null && typeof raw.thumbnailDataUrl !== 'string') {
    return `Bookmark "${raw.id}" has invalid "thumbnailDataUrl".`;
  }

  const thumbnailDataUrl =
    typeof raw.thumbnailDataUrl === 'string' &&
    SAFE_REFERENCE_IMAGE_DATA_URL.test(raw.thumbnailDataUrl)
      ? raw.thumbnailDataUrl
      : null;

  const bookmark: CameraBookmark = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Shot',
    camera: hydrateCamera(raw.camera, defaultCamera),
    thumbnailDataUrl,
    transitionMs:
      isFiniteNumber(raw.transitionMs) && raw.transitionMs >= 0
        ? Math.round(raw.transitionMs)
        : DEFAULT_BOOKMARK_TRANSITION_MS,
  };

  if (raw.environmentOverride !== undefined) {
    if (!isPlainObject(raw.environmentOverride)) {
      return `Bookmark "${raw.id}" has invalid "environmentOverride" object.`;
    }
    const env = raw.environmentOverride;
    const override: NonNullable<CameraBookmark['environmentOverride']> = {};
    if (isNonEmptyString(env.backgroundColor)) override.backgroundColor = env.backgroundColor;
    if (isFiniteNumber(env.lightAzimuth)) override.lightAzimuth = env.lightAzimuth;
    if (isFiniteNumber(env.lightElevation)) override.lightElevation = env.lightElevation;
    if (typeof env.sunMode === 'string' && VALID_SUN_MODES.has(env.sunMode)) {
      override.sunMode = env.sunMode as SunMode;
    }
    if (typeof env.toonShading === 'boolean') override.toonShading = env.toonShading;
    if (typeof env.bloomEnabled === 'boolean') override.bloomEnabled = env.bloomEnabled;
    bookmark.environmentOverride = override;
  }

  if (raw.hingeAngles !== undefined) {
    if (!isPlainObject(raw.hingeAngles)) {
      return `Bookmark "${raw.id}" has invalid "hingeAngles" object.`;
    }
    const angles: Record<string, number> = {};
    for (const [key, value] of Object.entries(raw.hingeAngles)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) {
        return `Bookmark "${raw.id}" hingeAngles contains forbidden key "${key}".`;
      }
      if (!isFiniteNumber(value)) {
        return `Bookmark "${raw.id}" hingeAngles["${key}"] must be a finite number.`;
      }
      angles[key] = value;
    }
    bookmark.hingeAngles = angles;
  }

  return bookmark;
}

function parseLight(raw: unknown, index: number): SceneLightData | string {
  if (!isPlainObject(raw)) return `Invalid light entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Light at index ${index} is missing a valid "id".`;
  if (typeof raw.kind !== 'string' || !VALID_LIGHT_KINDS.has(raw.kind)) {
    return `Light "${raw.id}" has unsupported kind "${String(raw.kind)}".`;
  }
  const position = parseVec3(raw.position);
  if (!position) return `Light "${raw.id}" is missing a valid finite [x,y,z] position.`;
  const light: SceneLightData = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Light',
    kind: raw.kind as SceneLightData['kind'],
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    position,
    color: isNonEmptyString(raw.color) ? raw.color : '#ffffff',
    intensity: isFiniteNumber(raw.intensity) && raw.intensity >= 0 ? raw.intensity : 1,
    distance: isFiniteNumber(raw.distance) && raw.distance >= 0 ? raw.distance : 0,
    castGroundPool: typeof raw.castGroundPool === 'boolean' ? raw.castGroundPool : false,
  };
  if (raw.target !== undefined) {
    const target = parseVec3(raw.target);
    if (!target) return `Light "${raw.id}" has invalid "target" Vec3.`;
    light.target = target;
  }
  return light;
}

function parseGuide(raw: unknown, index: number): GuideData | string {
  if (!isPlainObject(raw)) return `Invalid guide entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Guide at index ${index} is missing a valid "id".`;
  if (typeof raw.type !== 'string' || !VALID_GUIDE_TYPES.has(raw.type)) {
    return `Guide "${raw.id}" has unsupported type "${String(raw.type)}".`;
  }
  const guide: GuideData = {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Guide',
    type: raw.type as GuideType,
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    position: parseVec3(raw.position) ?? [0, 0, 0],
    rotation: parseVec3(raw.rotation) ?? [0, 0, 0],
    scale: parseVec3(raw.scale) ?? [1, 1, 1],
  };
  if (typeof raw.primitiveKind === 'string' && VALID_PRIMITIVE_KINDS.has(raw.primitiveKind)) {
    guide.primitiveKind = raw.primitiveKind as PrimitiveKind;
  }
  if (Array.isArray(raw.extrudedCurve)) {
    const curve: Vec3[] = [];
    let valid = true;
    for (const pt of raw.extrudedCurve) {
      const vec = parseVec3(pt);
      if (!vec) {
        valid = false;
        break;
      }
      curve.push(vec);
    }
    if (valid) guide.extrudedCurve = curve;
  }
  const viewDir = parseVec3(raw.extrudedViewDir);
  if (viewDir) guide.extrudedViewDir = viewDir;
  if (isFiniteNumber(raw.extrudedDepthSpan) && raw.extrudedDepthSpan > 0) {
    guide.extrudedDepthSpan = raw.extrudedDepthSpan;
  }
  if (Array.isArray(raw.loftCurves)) {
    const curves: Vec3[][] = [];
    let valid = true;
    for (const rawCurve of raw.loftCurves) {
      if (!Array.isArray(rawCurve)) {
        valid = false;
        break;
      }
      const curve: Vec3[] = [];
      for (const pt of rawCurve) {
        const vec = parseVec3(pt);
        if (!vec) {
          valid = false;
          break;
        }
        curve.push(vec);
      }
      if (!valid) break;
      curves.push(curve);
    }
    if (valid) guide.loftCurves = curves;
  }
  if (isFiniteNumber(raw.loftTension)) {
    guide.loftTension = clamp01(raw.loftTension, 0.5);
  }
  if (isFiniteNumber(raw.bendAngle)) {
    guide.bendAngle = clampRange(raw.bendAngle, -Math.PI, Math.PI, 0);
  }
  if (typeof raw.bendAxis === 'string' && VALID_BEND_AXES.has(raw.bendAxis)) {
    guide.bendAxis = raw.bendAxis as 'x' | 'y';
  }
  if (Array.isArray(raw.revolveProfile)) {
    const profile: Vec3[] = [];
    let valid = true;
    for (const pt of raw.revolveProfile) {
      const vec = parseVec3(pt);
      if (!vec) {
        valid = false;
        break;
      }
      profile.push(vec);
    }
    if (valid) guide.revolveProfile = profile;
  }
  if (isFiniteNumber(raw.revolveSegments) && raw.revolveSegments >= 3) {
    guide.revolveSegments = Math.min(128, Math.round(raw.revolveSegments));
  }
  if (raw.referenceImageDataUrl !== undefined) {
    if (
      typeof raw.referenceImageDataUrl !== 'string' ||
      !SAFE_REFERENCE_IMAGE_DATA_URL.test(raw.referenceImageDataUrl)
    ) {
      return `Guide "${raw.id}" has invalid "referenceImageDataUrl": expected base64 PNG, JPG, or WebP data URL.`;
    }
    guide.referenceImageDataUrl = raw.referenceImageDataUrl;
  }
  if (isFiniteNumber(raw.referenceAspect) && raw.referenceAspect > 0) {
    guide.referenceAspect = raw.referenceAspect;
  }
  if (isFiniteNumber(raw.referenceOpacity)) {
    guide.referenceOpacity = clampRange(raw.referenceOpacity, 0.05, 1, 0.75);
  }
  if (
    Array.isArray(raw.importedPositions) &&
    raw.importedPositions.length >= 3 &&
    raw.importedPositions.length % 3 === 0 &&
    raw.importedPositions.every(isFiniteNumber)
  ) {
    guide.importedPositions = raw.importedPositions.slice();
  }
  if (
    Array.isArray(raw.importedIndices) &&
    raw.importedIndices.every((idx) => isFiniteNumber(idx) && idx >= 0 && Number.isInteger(idx))
  ) {
    guide.importedIndices = raw.importedIndices.slice();
  }
  return guide;
}

function parseStroke(raw: unknown, index: number, defaultGroupId: string): StrokeData | string {
  if (!isPlainObject(raw)) return `Invalid stroke entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Stroke at index ${index} is missing a valid "id".`;
  if (!Array.isArray(raw.points)) {
    return `Stroke "${raw.id}" is missing required "points" array.`;
  }

  const count = raw.points.length;
  const points: StrokePoint[] = [];
  for (let i = 0; i < count; i++) {
    const pt = raw.points[i];
    if (!isPlainObject(pt)) {
      return `Stroke "${raw.id}" has invalid point at index ${i}.`;
    }
    const position = parseVec3(pt.position);
    if (!position) {
      return `Stroke "${raw.id}" point ${i} is missing a valid finite [x,y,z] position.`;
    }
    points.push({
      position,
      normal: parseVec3(pt.normal) ?? [0, 1, 0],
      pressure: isFiniteNumber(pt.pressure) ? pt.pressure : 1,
      tilt: parseVec2(pt.tilt) ?? [0, 0],
      t: isFiniteNumber(pt.t) ? pt.t : count > 1 ? i / (count - 1) : 0,
    });
  }

  const stroke: StrokeData = {
    id: raw.id,
    groupId: isNonEmptyString(raw.groupId) ? raw.groupId : defaultGroupId,
    guideId: typeof raw.guideId === 'string' ? raw.guideId : null,
    brushId: isNonEmptyString(raw.brushId) ? raw.brushId : DEFAULT_BRUSH_ID,
    ...(raw.dimensionMode === '2d' || raw.dimensionMode === '3d'
      ? { dimensionMode: raw.dimensionMode }
      : {}),
    size: isFiniteNumber(raw.size) && raw.size > 0 ? raw.size : DEFAULT_STROKE_SIZE,
    material: hydrateMaterial(raw.material),
    points,
  };
  if (typeof raw.canvasId === 'string' || raw.canvasId === null) {
    stroke.canvasId = raw.canvasId;
  }
  if (typeof raw.canvasLayerId === 'string' || raw.canvasLayerId === null) {
    stroke.canvasLayerId = raw.canvasLayerId;
  }
  if (raw.frameIndex !== undefined) {
    if (!isFiniteNumber(raw.frameIndex) || !Number.isInteger(raw.frameIndex) || raw.frameIndex < 0) {
      return `Stroke "${raw.id}" has invalid "frameIndex": expected non-negative integer.`;
    }
    stroke.frameIndex = raw.frameIndex;
  }
  return stroke;
}

export function deserializeGuratProject(json: string): DeserializeResult {
  if (typeof json !== 'string' || json.trim().length === 0) {
    return { ok: false, error: 'Project file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Syntax error';
    return { ok: false, error: `Invalid or corrupted JSON: ${detail}` };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Invalid project file: root value must be a JSON object.' };
  }
  if (parsed.app !== 'gurat') {
    return { ok: false, error: 'Unrecognized project format: expected app "gurat".' };
  }
  if (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2 && parsed.schemaVersion !== 3) {
    return {
      ok: false,
      error: `Unsupported schemaVersion: ${String(parsed.schemaVersion)}. Expected 1, 2, or 3.`,
    };
  }
  if (!isNonEmptyString(parsed.id)) {
    return { ok: false, error: 'Missing required field "id".' };
  }
  if (!Array.isArray(parsed.groups)) {
    return { ok: false, error: 'Missing required array "groups".' };
  }
  if (!Array.isArray(parsed.guides)) {
    return { ok: false, error: 'Missing required array "guides".' };
  }
  if (!Array.isArray(parsed.strokes)) {
    return { ok: false, error: 'Missing required array "strokes".' };
  }
  if (parsed.canvases !== undefined && !Array.isArray(parsed.canvases)) {
    return { ok: false, error: 'Invalid field "canvases": expected an array.' };
  }
  if (parsed.fills !== undefined && !Array.isArray(parsed.fills)) {
    return { ok: false, error: 'Invalid field "fills": expected an array.' };
  }
  if (parsed.bookmarks !== undefined && !Array.isArray(parsed.bookmarks)) {
    return { ok: false, error: 'Invalid field "bookmarks": expected an array.' };
  }
  if (parsed.lights !== undefined && !Array.isArray(parsed.lights)) {
    return { ok: false, error: 'Invalid field "lights": expected an array.' };
  }
  if (parsed.customBrushes !== undefined && !Array.isArray(parsed.customBrushes)) {
    return { ok: false, error: 'Invalid field "customBrushes": expected an array.' };
  }
  let animation: AnimationConfig | undefined;
  if (parsed.animation !== undefined) {
    if (!isPlainObject(parsed.animation)) {
      return { ok: false, error: 'Invalid field "animation": expected an object.' };
    }
    const rawHolds = parsed.animation.frameHolds;
    if (rawHolds !== undefined) {
      if (!isPlainObject(rawHolds)) {
        return { ok: false, error: 'Invalid field "animation.frameHolds": expected an object.' };
      }
      for (const key of Object.keys(rawHolds)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          return { ok: false, error: 'Invalid key in "animation.frameHolds".' };
        }
      }
    }
    const rawTracks = parsed.animation.tracks;
    if (rawTracks !== undefined) {
      if (!isPlainObject(rawTracks)) {
        return { ok: false, error: 'Invalid field "animation.tracks": expected an object.' };
      }
      for (const key of Object.keys(rawTracks)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
          return { ok: false, error: 'Invalid key in "animation.tracks".' };
        }
      }
    }
    const rawAudioTracks = parsed.animation.audioTracks;
    if (rawAudioTracks !== undefined && !Array.isArray(rawAudioTracks)) {
      return { ok: false, error: 'Invalid field "animation.audioTracks": expected an array.' };
    }
    animation = normalizeAnimationConfig(parsed.animation as Partial<AnimationConfig>);
  }

  const isV1 = parsed.schemaVersion === 1;
  const defaults = createDefaultProject(parsed.id);
  const cameraDefaults: CameraState = isV1
    ? { ...defaults.camera, target: [...defaults.camera.target], fov: LEGACY_V1_FOV }
    : defaults.camera;

  const groups: GroupData[] = [];
  for (let i = 0; i < parsed.groups.length; i++) {
    const group = parseGroup(parsed.groups[i], i);
    if (typeof group === 'string') return { ok: false, error: group };
    groups.push(group);
  }

  const guides: GuideData[] = [];
  for (let i = 0; i < parsed.guides.length; i++) {
    const guide = parseGuide(parsed.guides[i], i);
    if (typeof guide === 'string') return { ok: false, error: guide };
    guides.push(guide);
  }

  const groupIds = new Set(groups.map((g) => g.id));
  const activeGroupId =
    isNonEmptyString(parsed.activeGroupId) &&
    (groups.length === 0 || groupIds.has(parsed.activeGroupId))
      ? parsed.activeGroupId
      : (groups[0]?.id ?? defaults.activeGroupId);

  const guideIds = new Set(guides.map((g) => g.id));
  const activeGuideId =
    isNonEmptyString(parsed.activeGuideId) && guideIds.has(parsed.activeGuideId)
      ? parsed.activeGuideId
      : null;

  const canvases: CanvasPlaneData[] = [];
  if (Array.isArray(parsed.canvases)) {
    for (let i = 0; i < parsed.canvases.length; i++) {
      const canvas = parseCanvas(parsed.canvases[i], i);
      if (typeof canvas === 'string') return { ok: false, error: canvas };
      canvases.push(canvas);
    }
  }

  const canvasIds = new Set(canvases.map((c) => c.id));
  const activeCanvasId =
    isNonEmptyString(parsed.activeCanvasId) && canvasIds.has(parsed.activeCanvasId)
      ? parsed.activeCanvasId
      : null;

  const fills: FillPolygonData[] = [];
  if (Array.isArray(parsed.fills)) {
    for (let i = 0; i < parsed.fills.length; i++) {
      const fill = parseFill(parsed.fills[i], i, activeGroupId);
      if (typeof fill === 'string') return { ok: false, error: fill };
      fills.push(fill);
    }
  }

  const bookmarks: CameraBookmark[] = [];
  if (Array.isArray(parsed.bookmarks)) {
    for (let i = 0; i < parsed.bookmarks.length; i++) {
      const bookmark = parseBookmark(parsed.bookmarks[i], i, cameraDefaults);
      if (typeof bookmark === 'string') return { ok: false, error: bookmark };
      bookmarks.push(bookmark);
    }
  }

  const lights: SceneLightData[] = [];
  if (Array.isArray(parsed.lights)) {
    for (let i = 0; i < parsed.lights.length; i++) {
      const light = parseLight(parsed.lights[i], i);
      if (typeof light === 'string') return { ok: false, error: light };
      lights.push(light);
    }
  }

  const strokes: StrokeData[] = [];
  for (let i = 0; i < parsed.strokes.length; i++) {
    const stroke = parseStroke(parsed.strokes[i], i, activeGroupId);
    if (typeof stroke === 'string') return { ok: false, error: stroke };
    strokes.push(stroke);
  }

  const customBrushes: CustomBrushDefinition[] = [];
  if (Array.isArray(parsed.customBrushes)) {
    for (let i = 0; i < parsed.customBrushes.length; i++) {
      const brushRes = parseCustomBrushDefinition(parsed.customBrushes[i]);
      if (!brushRes.ok) {
        return { ok: false, error: `Custom brush at index ${i}: ${brushRes.error}` };
      }
      customBrushes.push(brushRes.brush);
    }
  }

  const referenceSwatches: ReferenceSwatchItem[] = [];
  if (Array.isArray(parsed.referenceSwatches)) {
    for (const rawSw of parsed.referenceSwatches) {
      if (!isPlainObject(rawSw)) continue;
      if (
        typeof rawSw.id === 'string' &&
        rawSw.id.trim().length > 0 &&
        typeof rawSw.imageDataUrl === 'string' &&
        SAFE_REFERENCE_IMAGE_DATA_URL.test(rawSw.imageDataUrl)
      ) {
        referenceSwatches.push({
          id: rawSw.id.trim().slice(0, 80),
          name:
            typeof rawSw.name === 'string' && rawSw.name.trim().length > 0
              ? rawSw.name.trim().slice(0, 80)
              : 'Reference',
          imageDataUrl: rawSw.imageDataUrl,
          aspect: isFiniteNumber(rawSw.aspect) && rawSw.aspect > 0 ? rawSw.aspect : 1,
          kind: rawSw.kind === 'texture' ? 'texture' : 'reference',
        });
      }
    }
  }

  const radialSymmetry =
    parsed.radialSymmetry !== undefined
      ? hydrateRadialSymmetry(parsed.radialSymmetry)
      : undefined;

  const project: GuratProject = {
    schemaVersion: 3,
    app: 'gurat',
    id: parsed.id,
    name:
      typeof parsed.name === 'string' && parsed.name.trim().length > 0
        ? parsed.name
        : defaults.name,
    updatedAt: isFiniteNumber(parsed.updatedAt) ? Math.round(parsed.updatedAt) : defaults.updatedAt,
    activeGroupId,
    activeGuideId,
    activeCanvasId,
    defaultPlaneMode:
      typeof parsed.defaultPlaneMode === 'string' && VALID_PLANE_MODES.has(parsed.defaultPlaneMode)
        ? (parsed.defaultPlaneMode as DefaultPlaneMode)
        : defaults.defaultPlaneMode,
    guideLock: typeof parsed.guideLock === 'boolean' ? parsed.guideLock : defaults.guideLock,
    isolateGuide:
      typeof parsed.isolateGuide === 'boolean' ? parsed.isolateGuide : defaults.isolateGuide,
    camera: hydrateCamera(parsed.camera, cameraDefaults),
    environment: hydrateEnvironment(parsed.environment, defaults.environment),
    mirror: hydrateMirror(parsed.mirror, defaults.mirror),
    ...(radialSymmetry ? { radialSymmetry } : {}),
    ...(animation !== undefined ? { animation } : {}),
    ...(referenceSwatches.length > 0 ? { referenceSwatches } : {}),
    groups,
    guides,
    canvases,
    fills,
    bookmarks,
    lights,
    strokes,
  };
  if (customBrushes.length > 0) {
    project.customBrushes = customBrushes;
  }

  return { ok: true, project };
}
