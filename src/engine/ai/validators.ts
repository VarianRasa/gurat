import {
  BRUSH_CATEGORIES,
  BRUSH_GEOMETRY_KINDS,
  BRUSH_PACK_IDS,
  BRUSH_SHADER_FX_IDS,
  GRAIN_TEXTURE_IDS,
  type Vec3,
} from '../core/types';
import { GURAT_AI_TOOL_NAMES, type GuratAiToolName, type ToolErrorCode } from './types';

export const AI_LIMITS = {
  MAX_STROKES_PER_CALL: 50,
  MAX_POINTS_PER_STROKE: 512,
  MAX_BATCH_STEPS: 20,
  MAX_OBJECT_IDS: 25,
  MAX_SHAPES_PER_CALL: 50,
  MAX_FILLS_PER_CALL: 50,
  MAX_VECTOR_PATHS_PER_CALL: 50,
  MAX_PIXEL_DABS_PER_CALL: 256,
  MAX_COORD_ABS: 10000,
} as const;

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errorCode: ToolErrorCode; error: string };

const TOOL_NAME_SET = new Set<string>(GURAT_AI_TOOL_NAMES);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

const PIXEL_TOOL_SET = new Set([
  'smudge',
  'blur',
  'healing',
  'clone',
  'mixer',
  'eraser',
  'dodge',
  'burn',
  'sharpen',
  'sponge',
  'replace',
]);
const SHAPE_KIND_SET = new Set([
  'line',
  'rectangle',
  'circle',
  'ellipse',
  'arc',
  'polygon',
  'star',
  'helix',
  'spiral',
]);
const MATERIAL_MODE_SET = new Set(['shaded', 'shadeless', 'glow', 'cutout', 'glass']);
const BRUSH_CATEGORY_SET = new Set<string>(BRUSH_CATEGORIES);
const BRUSH_BUILDER_SET = new Set<string>(BRUSH_GEOMETRY_KINDS);
const BRUSH_PACK_SET = new Set<string>(BRUSH_PACK_IDS);
const BRUSH_FX_SET = new Set<string>(BRUSH_SHADER_FX_IDS);
const GRAIN_TEXTURE_SET = new Set<string>(GRAIN_TEXTURE_IDS);
const EXPORT_FORMAT_SET = new Set(['png', 'jpeg', 'webp', 'svg', 'obj', 'glb', 'ora', 'gurat']);
const CAMERA_PRESET_SET = new Set(['front', 'back', 'left', 'right', 'top', 'bottom', 'iso', 'fit']);
const PRIMITIVE_KIND_SET = new Set(['plane', 'sphere', 'cylinder', 'cube', 'cone', 'torus']);
const STUDIO_SET = new Set(['draw', 'vector', 'pixel', 'comic']);

function fail(error: string, errorCode: ToolErrorCode = 'INVALID_ARGS'): ValidationResult<never> {
  return { ok: false, errorCode, error };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_COLOR_RE.test(value);
}

export function isFiniteVec3(value: unknown): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    typeof value[2] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1]) &&
    Number.isFinite(value[2])
  );
}

function isFiniteVec2(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  );
}

function isBoundedVec3(value: unknown): value is Vec3 {
  return (
    isFiniteVec3(value) &&
    Math.abs(value[0]) <= AI_LIMITS.MAX_COORD_ABS &&
    Math.abs(value[1]) <= AI_LIMITS.MAX_COORD_ABS &&
    Math.abs(value[2]) <= AI_LIMITS.MAX_COORD_ABS
  );
}

function hasNonFiniteNumber(value: unknown, depth = 0): string | null {
  if (depth > 16) return 'Object nesting exceeds maximum depth';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : 'Non-finite numeric value (NaN or Infinity) is not allowed';
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = hasNonFiniteNumber(value[i], depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const err = hasNonFiniteNumber(value[key], depth + 1);
      if (err) return err;
    }
  }
  return null;
}

function checkOptionalColor(obj: Record<string, unknown>, key: string, ctx: string): string | null {
  const val = obj[key];
  if (val !== undefined && !isValidHexColor(val)) {
    return `${ctx}.${key} must be a #RRGGBB hex color`;
  }
  return null;
}

function checkOptionalNumber(
  obj: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  ctx: string,
): string | null {
  const val = obj[key];
  if (val === undefined) return null;
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
    return `${ctx}.${key} must be a finite number in [${min}, ${max}]`;
  }
  return null;
}

function checkOptionalVec3(obj: Record<string, unknown>, key: string, ctx: string): string | null {
  const val = obj[key];
  if (val !== undefined && !isBoundedVec3(val)) {
    return `${ctx}.${key} must be a finite [x, y, z] tuple within +/-${AI_LIMITS.MAX_COORD_ABS}`;
  }
  return null;
}

function checkObjectIdArray(ids: unknown, ctx: string): string | null {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > AI_LIMITS.MAX_OBJECT_IDS) {
    return `${ctx}.ids must be an array of 1 to ${AI_LIMITS.MAX_OBJECT_IDS} string IDs`;
  }
  for (let i = 0; i < ids.length; i++) {
    if (typeof ids[i] !== 'string' || ids[i].trim().length === 0) {
      return `${ctx}.ids[${i}] must be a non-empty string`;
    }
  }
  return null;
}

function validateDrawStrokes(args: Record<string, unknown>): string | null {
  const strokes = args.strokes;
  if (!Array.isArray(strokes) || strokes.length < 1 || strokes.length > AI_LIMITS.MAX_STROKES_PER_CALL) {
    return `strokes must be an array of 1 to ${AI_LIMITS.MAX_STROKES_PER_CALL} items`;
  }
  const defaultCanvasId = typeof args.canvasId === 'string' && args.canvasId.trim().length > 0;
  for (let i = 0; i < strokes.length; i++) {
    const stroke = strokes[i];
    const ctx = `strokes[${i}]`;
    if (!isPlainObject(stroke)) return `${ctx} must be an object`;
    const has3d = stroke.points !== undefined;
    const has2d = stroke.points2d !== undefined;
    if (!has3d && !has2d) {
      return `${ctx} must provide points (3D) or points2d (2D plane UV)`;
    }
    if (has3d) {
      if (
        !Array.isArray(stroke.points) ||
        stroke.points.length < 2 ||
        stroke.points.length > AI_LIMITS.MAX_POINTS_PER_STROKE
      ) {
        return `${ctx}.points must contain 2 to ${AI_LIMITS.MAX_POINTS_PER_STROKE} points`;
      }
      for (let p = 0; p < stroke.points.length; p++) {
        if (!isBoundedVec3(stroke.points[p])) {
          return `${ctx}.points[${p}] must be a finite [x, y, z] tuple`;
        }
      }
    }
    if (has2d) {
      const strokeCanvasId = typeof stroke.canvasId === 'string' && stroke.canvasId.trim().length > 0;
      if (!strokeCanvasId && !defaultCanvasId) {
        return `${ctx}.points2d requires canvasId on the stroke or top-level args`;
      }
      if (
        !Array.isArray(stroke.points2d) ||
        stroke.points2d.length < 2 ||
        stroke.points2d.length > AI_LIMITS.MAX_POINTS_PER_STROKE
      ) {
        return `${ctx}.points2d must contain 2 to ${AI_LIMITS.MAX_POINTS_PER_STROKE} points`;
      }
      for (let p = 0; p < stroke.points2d.length; p++) {
        if (!isFiniteVec2(stroke.points2d[p])) {
          return `${ctx}.points2d[${p}] must be a finite [u, v] tuple`;
        }
      }
    }
    const err =
      checkOptionalColor(stroke, 'color', ctx) ??
      checkOptionalColor(stroke, 'gradientEndColor', ctx) ??
      checkOptionalNumber(stroke, 'size', 0.001, 5, ctx) ??
      checkOptionalNumber(stroke, 'opacity', 0, 1, ctx) ??
      checkOptionalNumber(stroke, 'taperStart', 0, 1, ctx) ??
      checkOptionalNumber(stroke, 'taperEnd', 0, 1, ctx) ??
      checkOptionalNumber(stroke, 'basePressure', 0.05, 1, ctx) ??
      checkOptionalNumber(stroke, 'samplesPerSegment', 1, 16, ctx) ??
      checkOptionalVec3(stroke, 'normal', ctx);
    if (err) return err;
    if (stroke.mode !== undefined && (typeof stroke.mode !== 'string' || !MATERIAL_MODE_SET.has(stroke.mode))) {
      return `${ctx}.mode is invalid`;
    }
    if (isPlainObject(stroke.material)) {
      const matErr =
        checkOptionalColor(stroke.material, 'color', `${ctx}.material`) ??
        checkOptionalColor(stroke.material, 'gradientEndColor', `${ctx}.material`) ??
        checkOptionalNumber(stroke.material, 'opacity', 0, 1, `${ctx}.material`);
      if (matErr) return matErr;
    }
  }
  return null;
}

function validateDrawShapes(args: Record<string, unknown>): string | null {
  const shapes = args.shapes;
  if (!Array.isArray(shapes) || shapes.length < 1 || shapes.length > AI_LIMITS.MAX_SHAPES_PER_CALL) {
    return `shapes must be an array of 1 to ${AI_LIMITS.MAX_SHAPES_PER_CALL} items`;
  }
  for (let i = 0; i < shapes.length; i++) {
    const s = shapes[i];
    const ctx = `shapes[${i}]`;
    if (!isPlainObject(s)) return `${ctx} must be an object`;
    if (typeof s.kind !== 'string' || !SHAPE_KIND_SET.has(s.kind)) {
      return `${ctx}.kind must be one of: ${[...SHAPE_KIND_SET].join(', ')}`;
    }
    const err =
      checkOptionalVec3(s, 'center', ctx) ??
      checkOptionalVec3(s, 'start', ctx) ??
      checkOptionalVec3(s, 'end', ctx) ??
      checkOptionalVec3(s, 'normal', ctx) ??
      checkOptionalVec3(s, 'tangent', ctx) ??
      checkOptionalNumber(s, 'width', 0.001, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'height', 0.001, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'radius', 0.001, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'radiusX', 0.001, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'radiusY', 0.001, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'innerRadius', 0, AI_LIMITS.MAX_COORD_ABS, ctx) ??
      checkOptionalNumber(s, 'sides', 3, 64, ctx) ??
      checkOptionalNumber(s, 'segments', 2, AI_LIMITS.MAX_POINTS_PER_STROKE, ctx) ??
      checkOptionalNumber(s, 'turns', 0.1, 32, ctx) ??
      checkOptionalNumber(s, 'size', 0.001, 5, ctx) ??
      checkOptionalNumber(s, 'opacity', 0, 1, ctx) ??
      checkOptionalColor(s, 'color', ctx) ??
      checkOptionalColor(s, 'fillColor', ctx);
    if (err) return err;
  }
  return null;
}

function validateDrawVectorPaths(args: Record<string, unknown>): string | null {
  const paths = args.paths;
  if (!Array.isArray(paths) || paths.length < 1 || paths.length > AI_LIMITS.MAX_VECTOR_PATHS_PER_CALL) {
    return `paths must be an array of 1 to ${AI_LIMITS.MAX_VECTOR_PATHS_PER_CALL} items`;
  }
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const ctx = `paths[${i}]`;
    if (!isPlainObject(p)) return `${ctx} must be an object`;
    if (!Array.isArray(p.anchors) || p.anchors.length < 2 || p.anchors.length > 128) {
      return `${ctx}.anchors must contain 2 to 128 anchor objects`;
    }
    for (let a = 0; a < p.anchors.length; a++) {
      const anchor = p.anchors[a];
      if (!isPlainObject(anchor) || !isBoundedVec3(anchor.position)) {
        return `${ctx}.anchors[${a}].position must be a finite [x, y, z] tuple`;
      }
      const handleErr =
        checkOptionalVec3(anchor, 'handleIn', `${ctx}.anchors[${a}]`) ??
        checkOptionalVec3(anchor, 'handleOut', `${ctx}.anchors[${a}]`);
      if (handleErr) return handleErr;
    }
    const err =
      checkOptionalColor(p, 'color', ctx) ??
      checkOptionalNumber(p, 'size', 0.001, 5, ctx) ??
      checkOptionalNumber(p, 'opacity', 0, 1, ctx);
    if (err) return err;
  }
  return null;
}

function validateCreateFillRegions(args: Record<string, unknown>): string | null {
  const fills = args.fills;
  if (!Array.isArray(fills) || fills.length < 1 || fills.length > AI_LIMITS.MAX_FILLS_PER_CALL) {
    return `fills must be an array of 1 to ${AI_LIMITS.MAX_FILLS_PER_CALL} items`;
  }
  for (let i = 0; i < fills.length; i++) {
    const fill = fills[i];
    const ctx = `fills[${i}]`;
    if (!isPlainObject(fill)) return `${ctx} must be an object`;
    if (!Array.isArray(fill.contour) || fill.contour.length < 3 || fill.contour.length > 256) {
      return `${ctx}.contour must contain 3 to 256 [u, v] vertices`;
    }
    for (let p = 0; p < fill.contour.length; p++) {
      if (!isFiniteVec2(fill.contour[p])) {
        return `${ctx}.contour[${p}] must be a finite [u, v] tuple`;
      }
    }
    if (fill.holes !== undefined) {
      if (!Array.isArray(fill.holes) || fill.holes.length > 16) {
        return `${ctx}.holes must be an array of up to 16 hole contours`;
      }
      for (let h = 0; h < fill.holes.length; h++) {
        const hole = fill.holes[h];
        if (!Array.isArray(hole) || hole.length < 3 || hole.length > 128) {
          return `${ctx}.holes[${h}] must contain 3 to 128 [u, v] vertices`;
        }
        for (let p = 0; p < hole.length; p++) {
          if (!isFiniteVec2(hole[p])) {
            return `${ctx}.holes[${h}][${p}] must be a finite [u, v] tuple`;
          }
        }
      }
    }
    const err =
      checkOptionalVec3(fill, 'planeOrigin', ctx) ??
      checkOptionalVec3(fill, 'planeNormal', ctx) ??
      checkOptionalVec3(fill, 'planeTangent', ctx) ??
      checkOptionalColor(fill, 'color', ctx) ??
      checkOptionalNumber(fill, 'opacity', 0, 1, ctx);
    if (err) return err;
  }
  return null;
}

function validatePaintPixelLayer(args: Record<string, unknown>): string | null {
  if (typeof args.canvasId !== 'string' || args.canvasId.trim().length === 0) {
    return 'canvasId is required';
  }
  const dabs = args.dabs;
  if (!Array.isArray(dabs) || dabs.length < 1 || dabs.length > AI_LIMITS.MAX_PIXEL_DABS_PER_CALL) {
    return `dabs must be an array of 1 to ${AI_LIMITS.MAX_PIXEL_DABS_PER_CALL} items`;
  }
  for (let i = 0; i < dabs.length; i++) {
    const dab = dabs[i];
    const ctx = `dabs[${i}]`;
    if (!isPlainObject(dab)) return `${ctx} must be an object`;
    if (typeof dab.u !== 'number' || dab.u < 0 || dab.u > 1) return `${ctx}.u must be in [0, 1]`;
    if (typeof dab.v !== 'number' || dab.v < 0 || dab.v > 1) return `${ctx}.v must be in [0, 1]`;
    if (typeof dab.rx !== 'number' || dab.rx <= 0 || dab.rx > 1) return `${ctx}.rx must be in (0, 1]`;
    if (dab.tool !== undefined && (typeof dab.tool !== 'string' || !PIXEL_TOOL_SET.has(dab.tool))) {
      return `${ctx}.tool is invalid`;
    }
    const err =
      checkOptionalNumber(dab, 'ry', 0.001, 1, ctx) ??
      checkOptionalNumber(dab, 'strength', 0.01, 1, ctx) ??
      checkOptionalNumber(dab, 'alpha', 0, 1, ctx) ??
      checkOptionalColor(dab, 'color', ctx);
    if (err) return err;
  }
  return null;
}

function validateRunStudioBatch(args: Record<string, unknown>): string | null {
  const steps = args.steps;
  if (!Array.isArray(steps) || steps.length < 1 || steps.length > AI_LIMITS.MAX_BATCH_STEPS) {
    return `steps must be an array of 1 to ${AI_LIMITS.MAX_BATCH_STEPS} tool calls`;
  }
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!isPlainObject(step) || typeof step.tool !== 'string') {
      return `steps[${i}] must be an object with a string tool name`;
    }
    if (step.tool === 'run_studio_batch') {
      return `steps[${i}] cannot nest run_studio_batch`;
    }
    if (!TOOL_NAME_SET.has(step.tool)) {
      return `steps[${i}].tool "${step.tool}" is not a known Gurat tool`;
    }
    const inner = validateToolArgs(step.tool as GuratAiToolName, step.args ?? {});
    if (!inner.ok) {
      return `steps[${i}] (${step.tool}): ${inner.error}`;
    }
  }
  return null;
}

export function validateToolArgs(
  tool: GuratAiToolName,
  raw: unknown,
): ValidationResult<Record<string, unknown>> {
  if (!TOOL_NAME_SET.has(tool)) {
    return fail(`Unknown tool: ${String(tool)}`);
  }
  if (raw === undefined || raw === null) {
    raw = {};
  }
  if (!isPlainObject(raw)) {
    return fail('Tool arguments must be a JSON object');
  }

  const nonFinite = hasNonFiniteNumber(raw);
  if (nonFinite) {
    return fail(nonFinite);
  }

  let err: string | null = null;
  switch (tool) {
    case 'get_gurat_capabilities':
    case 'inspect_scene':
      err =
        checkOptionalNumber(raw, 'offset', 0, 100000, 'args') ??
        checkOptionalNumber(raw, 'limit', 1, 100, 'args');
      break;
    case 'capture_viewport':
      err = checkOptionalNumber(raw, 'maxWidth', 128, 1024, 'args');
      if (!err && isPlainObject(raw.cameraOverride)) {
        err =
          checkOptionalVec3(raw.cameraOverride, 'target', 'cameraOverride') ??
          checkOptionalNumber(raw.cameraOverride, 'distance', 0.1, 500, 'cameraOverride') ??
          checkOptionalNumber(raw.cameraOverride, 'fov', 5, 120, 'cameraOverride');
      }
      break;
    case 'list_brushes':
      if (raw.category !== undefined && (typeof raw.category !== 'string' || !BRUSH_CATEGORY_SET.has(raw.category))) {
        err = 'category is invalid';
      } else if (raw.packId !== undefined && (typeof raw.packId !== 'string' || !BRUSH_PACK_SET.has(raw.packId))) {
        err = 'packId is invalid';
      } else if (raw.builder !== undefined && (typeof raw.builder !== 'string' || !BRUSH_BUILDER_SET.has(raw.builder))) {
        err = 'builder is invalid';
      } else if (raw.shaderFx !== undefined && (typeof raw.shaderFx !== 'string' || !BRUSH_FX_SET.has(raw.shaderFx))) {
        err = 'shaderFx is invalid';
      } else {
        err = checkOptionalNumber(raw, 'limit', 1, 100, 'args');
      }
      break;
    case 'get_object_details':
      err = checkObjectIdArray(raw.ids, 'args');
      break;
    case 'configure_tool':
      if (raw.studio !== undefined && (typeof raw.studio !== 'string' || !STUDIO_SET.has(raw.studio))) {
        err = 'studio must be one of: draw, vector, pixel, comic';
      } else {
        err =
          checkOptionalColor(raw, 'color', 'args') ??
          checkOptionalNumber(raw, 'size', 0.001, 5, 'args') ??
          checkOptionalNumber(raw, 'opacity', 0, 1, 'args');
      }
      break;
    case 'draw_strokes':
      err = validateDrawStrokes(raw);
      break;
    case 'draw_shapes':
      err = validateDrawShapes(raw);
      break;
    case 'draw_vector_paths':
      err = validateDrawVectorPaths(raw);
      break;
    case 'create_fill_regions':
      err = validateCreateFillRegions(raw);
      break;
    case 'paint_pixel_layer':
      err = validatePaintPixelLayer(raw);
      break;
    case 'create_custom_brush':
      if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
        err = 'name is required';
      } else if (typeof raw.category !== 'string' || !BRUSH_CATEGORY_SET.has(raw.category)) {
        err = 'category is invalid';
      } else if (typeof raw.builder !== 'string' || !BRUSH_BUILDER_SET.has(raw.builder)) {
        err = 'builder is invalid';
      } else if (
        raw.grainTextureId !== undefined &&
        (typeof raw.grainTextureId !== 'string' || !GRAIN_TEXTURE_SET.has(raw.grainTextureId))
      ) {
        err = 'grainTextureId is invalid';
      } else if (
        raw.shaderFx !== undefined &&
        (typeof raw.shaderFx !== 'string' || !BRUSH_FX_SET.has(raw.shaderFx))
      ) {
        err = 'shaderFx is invalid';
      } else {
        err =
          checkOptionalNumber(raw, 'defaultSize', 0.001, 5, 'args') ??
          checkOptionalNumber(raw, 'defaultOpacity', 0.01, 1, 'args') ??
          checkOptionalNumber(raw, 'taperStart', 0, 1, 'args') ??
          checkOptionalNumber(raw, 'taperEnd', 0, 1, 'args') ??
          checkOptionalColor(raw, 'gradientEndColor', 'args');
      }
      break;
    case 'manage_canvases_and_layers':
      if (typeof raw.action !== 'string') {
        err = 'action is required';
      } else {
        err =
          checkOptionalVec3(raw, 'position', 'args') ??
          checkOptionalVec3(raw, 'rotation', 'args') ??
          checkOptionalVec3(raw, 'scale', 'args') ??
          checkOptionalNumber(raw, 'width', 0.1, 1000, 'args') ??
          checkOptionalNumber(raw, 'height', 0.1, 1000, 'args') ??
          checkOptionalNumber(raw, 'opacity', 0, 1, 'args') ??
          checkOptionalColor(raw, 'color', 'args');
      }
      break;
    case 'manage_3d_guides':
      if (typeof raw.action !== 'string') {
        err = 'action is required';
      } else if (
        raw.primitiveKind !== undefined &&
        (typeof raw.primitiveKind !== 'string' || !PRIMITIVE_KIND_SET.has(raw.primitiveKind))
      ) {
        err = 'primitiveKind is invalid';
      } else {
        err =
          checkOptionalVec3(raw, 'position', 'args') ??
          checkOptionalVec3(raw, 'rotation', 'args') ??
          checkOptionalVec3(raw, 'scale', 'args');
      }
      break;
    case 'manage_volumes_and_assets':
      if (typeof raw.action !== 'string') {
        err = 'action is required';
      } else {
        err =
          checkOptionalVec3(raw, 'planeOrigin', 'args') ??
          checkOptionalVec3(raw, 'planeNormal', 'args') ??
          checkOptionalVec3(raw, 'planeTangent', 'args') ??
          checkOptionalVec3(raw, 'position', 'args') ??
          checkOptionalVec3(raw, 'rotation', 'args') ??
          checkOptionalVec3(raw, 'scale', 'args') ??
          checkOptionalColor(raw, 'color', 'args');
      }
      break;
    case 'manage_measurements_and_guides_2d':
      if (typeof raw.action !== 'string') {
        err = 'action is required';
      } else {
        err =
          checkOptionalColor(raw, 'gridColor', 'args') ??
          checkOptionalVec3(raw, 'position', 'args');
      }
      break;
    case 'transform_objects':
      err =
        checkObjectIdArray(raw.ids, 'args') ??
        checkOptionalVec3(raw, 'translate', 'args') ??
        checkOptionalVec3(raw, 'rotate', 'args') ??
        checkOptionalVec3(raw, 'scale', 'args') ??
        checkOptionalColor(raw, 'color', 'args') ??
        checkOptionalNumber(raw, 'size', 0.001, 5, 'args') ??
        checkOptionalNumber(raw, 'opacity', 0, 1, 'args');
      break;
    case 'apply_group_modifiers':
      if (typeof raw.groupId !== 'string' || raw.groupId.trim().length === 0) {
        err = 'groupId is required';
      } else {
        err =
          checkOptionalNumber(raw, 'opacity', 0, 1, 'args') ??
          checkOptionalColor(raw, 'outlineColor', 'args');
      }
      break;
    case 'undo_redo':
      if (raw.direction !== 'undo' && raw.direction !== 'redo') {
        err = 'direction must be "undo" or "redo"';
      } else {
        err = checkOptionalNumber(raw, 'steps', 1, 20, 'args');
      }
      break;
    case 'set_camera':
      if (raw.preset !== undefined && (typeof raw.preset !== 'string' || !CAMERA_PRESET_SET.has(raw.preset))) {
        err = 'preset is invalid';
      } else {
        err =
          checkOptionalVec3(raw, 'target', 'args') ??
          checkOptionalNumber(raw, 'distance', 0.2, 500, 'args') ??
          checkOptionalNumber(raw, 'fov', 5, 120, 'args');
      }
      break;
    case 'manage_bookmarks':
      if (typeof raw.action !== 'string') err = 'action is required';
      break;
    case 'set_environment_and_lights':
      err =
        checkOptionalColor(raw, 'backgroundColor', 'args') ??
        checkOptionalColor(raw, 'lightColor', 'args') ??
        checkOptionalVec3(raw, 'lightPosition', 'args') ??
        checkOptionalVec3(raw, 'lightTarget', 'args') ??
        checkOptionalNumber(raw, 'gridOpacity', 0, 1, 'args') ??
        checkOptionalNumber(raw, 'lightIntensity', 0, 50, 'args');
      break;
    case 'manage_animation':
      err =
        checkOptionalVec3(raw, 'position', 'args') ??
        checkOptionalVec3(raw, 'rotation', 'args') ??
        checkOptionalVec3(raw, 'scale', 'args') ??
        checkOptionalNumber(raw, 'opacity', 0, 1, 'args');
      break;
    case 'manage_storyboard_and_audio':
      if (typeof raw.action !== 'string') err = 'action is required';
      else err = checkOptionalColor(raw, 'color', 'args');
      break;
    case 'manage_comic':
      if (typeof raw.action !== 'string') err = 'action is required';
      break;
    case 'manage_projects':
      if (typeof raw.action !== 'string') err = 'action is required';
      break;
    case 'export_artwork':
      if (typeof raw.format !== 'string' || !EXPORT_FORMAT_SET.has(raw.format)) {
        err = `format must be one of: ${[...EXPORT_FORMAT_SET].join(', ')}`;
      } else {
        err =
          checkOptionalNumber(raw, 'width', 64, 4096, 'args') ??
          checkOptionalNumber(raw, 'height', 64, 4096, 'args') ??
          checkOptionalNumber(raw, 'quality', 0.1, 1, 'args');
      }
      break;
    case 'run_studio_batch':
      err = validateRunStudioBatch(raw);
      break;
  }

  if (err) {
    return fail(err);
  }
  return { ok: true, value: raw };
}
