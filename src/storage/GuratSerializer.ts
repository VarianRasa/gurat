import {
  createDefaultMaterial,
  createDefaultProject,
  type CameraState,
  type DefaultPlaneMode,
  type EnvironmentConfig,
  type GroupData,
  type GuideData,
  type GuideType,
  type GuratProject,
  type MaterialMode,
  type MirrorPlaneConfig,
  type PatternType,
  type PrimitiveKind,
  type StrokeData,
  type StrokeMaterialConfig,
  type StrokePoint,
  type Vec3,
} from '../engine/core/types';

export type DeserializeResult =
  | { ok: true; project: GuratProject }
  | { ok: false; error: string };

const DEFAULT_BRUSH_ID = 'technical-pen';
const DEFAULT_STROKE_SIZE = 0.032;

const VALID_MATERIAL_MODES: ReadonlySet<string> = new Set<MaterialMode>([
  'shaded',
  'shadeless',
  'glow',
  'cutout',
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
const VALID_PLANE_MODES: ReadonlySet<string> = new Set<DefaultPlaneMode>(['ground', 'view']);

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

function roundVec3(v: Vec3, fallback: Vec3 = [0, 0, 0]): Vec3 {
  return [round4(v[0], fallback[0]), round4(v[1], fallback[1]), round4(v[2], fallback[2])];
}

function roundMaterial(mat: StrokeMaterialConfig): StrokeMaterialConfig {
  const defaults = createDefaultMaterial();
  return {
    color: mat.color,
    opacity: round4(mat.opacity, defaults.opacity),
    mode: mat.mode,
    pattern: mat.pattern,
    patternIntensity: round4(mat.patternIntensity, defaults.patternIntensity),
    patternAngle: round4(mat.patternAngle, defaults.patternAngle),
    patternContrast: round4(mat.patternContrast, defaults.patternContrast),
    patternScale: roundPositive4(mat.patternScale, defaults.patternScale),
  };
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
  return out;
}

export function serializeGuratProject(project: GuratProject): string {
  const defaults = createDefaultProject(project.id, project.name);
  const compact: GuratProject = {
    schemaVersion: 1,
    app: 'gurat',
    id: project.id,
    name: project.name,
    updatedAt: Number.isFinite(project.updatedAt) ? Math.round(project.updatedAt) : Date.now(),
    activeGroupId: project.activeGroupId,
    activeGuideId: project.activeGuideId,
    defaultPlaneMode: project.defaultPlaneMode,
    guideLock: project.guideLock,
    isolateGuide: project.isolateGuide,
    camera: {
      target: roundVec3(project.camera.target, defaults.camera.target),
      azimuth: round4(project.camera.azimuth, defaults.camera.azimuth),
      polar: round4(project.camera.polar, defaults.camera.polar),
      distance: roundPositive4(project.camera.distance, defaults.camera.distance),
      fov: roundPositive4(project.camera.fov, defaults.camera.fov),
    },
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
    },
    mirror: {
      enabled: project.mirror.enabled,
      axis: project.mirror.axis,
      position: roundVec3(project.mirror.position, defaults.mirror.position),
      rotation: roundVec3(project.mirror.rotation, defaults.mirror.rotation),
    },
    groups: project.groups.map((grp) => ({
      id: grp.id,
      name: grp.name,
      color: grp.color,
      visible: grp.visible,
      locked: grp.locked,
      parentId: grp.parentId,
    })),
    guides: project.guides.map(roundGuide),
    strokes: project.strokes.map((s) => ({
      id: s.id,
      groupId: s.groupId,
      guideId: s.guideId,
      brushId: s.brushId,
      size: roundPositive4(s.size, DEFAULT_STROKE_SIZE),
      material: roundMaterial(s.material),
      points: s.points.map(roundStrokePoint),
    })),
  };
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

function hydrateMaterial(raw: unknown): StrokeMaterialConfig {
  const defaults = createDefaultMaterial();
  if (!isPlainObject(raw)) return defaults;
  return {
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
}

function parseGroup(raw: unknown, index: number): GroupData | string {
  if (!isPlainObject(raw)) return `Invalid group entry at index ${index}.`;
  if (!isNonEmptyString(raw.id)) return `Group at index ${index} is missing a valid "id".`;
  return {
    id: raw.id,
    name: typeof raw.name === 'string' ? raw.name : 'Group',
    color: isNonEmptyString(raw.color) ? raw.color : '#3b82f6',
    visible: typeof raw.visible === 'boolean' ? raw.visible : true,
    locked: typeof raw.locked === 'boolean' ? raw.locked : false,
    parentId: typeof raw.parentId === 'string' ? raw.parentId : null,
  };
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

  return {
    id: raw.id,
    groupId: isNonEmptyString(raw.groupId) ? raw.groupId : defaultGroupId,
    guideId: typeof raw.guideId === 'string' ? raw.guideId : null,
    brushId: isNonEmptyString(raw.brushId) ? raw.brushId : DEFAULT_BRUSH_ID,
    size: isFiniteNumber(raw.size) && raw.size > 0 ? raw.size : DEFAULT_STROKE_SIZE,
    material: hydrateMaterial(raw.material),
    points,
  };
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
  if (parsed.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported schemaVersion: ${String(parsed.schemaVersion)}. Expected 1.`,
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

  const defaults = createDefaultProject(parsed.id);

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

  const strokes: StrokeData[] = [];
  for (let i = 0; i < parsed.strokes.length; i++) {
    const stroke = parseStroke(parsed.strokes[i], i, activeGroupId);
    if (typeof stroke === 'string') return { ok: false, error: stroke };
    strokes.push(stroke);
  }

  const project: GuratProject = {
    schemaVersion: 1,
    app: 'gurat',
    id: parsed.id,
    name:
      typeof parsed.name === 'string' && parsed.name.trim().length > 0
        ? parsed.name
        : defaults.name,
    updatedAt: isFiniteNumber(parsed.updatedAt) ? Math.round(parsed.updatedAt) : defaults.updatedAt,
    activeGroupId,
    activeGuideId,
    defaultPlaneMode:
      typeof parsed.defaultPlaneMode === 'string' && VALID_PLANE_MODES.has(parsed.defaultPlaneMode)
        ? (parsed.defaultPlaneMode as DefaultPlaneMode)
        : defaults.defaultPlaneMode,
    guideLock: typeof parsed.guideLock === 'boolean' ? parsed.guideLock : defaults.guideLock,
    isolateGuide:
      typeof parsed.isolateGuide === 'boolean' ? parsed.isolateGuide : defaults.isolateGuide,
    camera: hydrateCamera(parsed.camera, defaults.camera),
    environment: hydrateEnvironment(parsed.environment, defaults.environment),
    mirror: hydrateMirror(parsed.mirror, defaults.mirror),
    groups,
    guides,
    strokes,
  };

  return { ok: true, project };
}
