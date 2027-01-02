import type { Vec3 } from '../core/types';
import {
  MAX_PIXEL_DABS_TOTAL_PIXELS,
  PLANE_PAINT_SIZE,
} from '../pixel/PlanePaintRecord';
import { getToolSpec, type JsonSchemaNode } from './toolCatalog';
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
  MAX_PIXEL_DABS_TOTAL_PIXELS,
  MAX_COORD_ABS: 10000,
} as const;

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errorCode: ToolErrorCode; error: string };

const TOOL_NAME_SET = new Set<string>(GURAT_AI_TOOL_NAMES);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isUnsafeObjectKey(key: string): boolean {
  return UNSAFE_OBJECT_KEYS.has(key);
}

function findUnsafeObjectKey(value: unknown, depth = 0): string | null {
  if (depth > 16) return 'Object nesting exceeds maximum depth';
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const err = findUnsafeObjectKey(value[i], depth + 1);
      if (err) return err;
    }
    return null;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (isUnsafeObjectKey(key)) {
        return `Unsafe object property "${key}" is not allowed`;
      }
      const err = findUnsafeObjectKey(value[key], depth + 1);
      if (err) return err;
    }
  }
  return null;
}

const HEX_COLOR_KEYS = new Set([
  'color',
  'fillColor',
  'gradientEndColor',
  'outlineColor',
  'backgroundColor',
  'gridColor',
  'lightColor',
]);

const VEC3_COORD_KEYS = new Set([
  'center',
  'start',
  'end',
  'normal',
  'tangent',
  'target',
  'position',
  'rotation',
  'scale',
  'translate',
  'rotate',
  'origin',
  'pivot',
  'axis',
  'planeOrigin',
  'planeNormal',
  'planeTangent',
  'handleIn',
  'handleOut',
  'lightPosition',
  'lightTarget',
]);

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

function isBoundedVec3(value: Vec3): boolean {
  return (
    Math.abs(value[0]) <= AI_LIMITS.MAX_COORD_ABS &&
    Math.abs(value[1]) <= AI_LIMITS.MAX_COORD_ABS &&
    Math.abs(value[2]) <= AI_LIMITS.MAX_COORD_ABS
  );
}

function hasNonFiniteNumber(value: unknown, depth = 0): string | null {
  if (depth > 16) return 'Object nesting exceeds maximum depth';
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? null
      : 'Non-finite numeric value (NaN or Infinity) is not allowed';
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

function validateSchemaNode(
  schema: JsonSchemaNode,
  value: unknown,
  path: string,
  keyName?: string,
): string | null {
  if (schema.enum !== undefined) {
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      !schema.enum.includes(value)
    ) {
      return `${path} must be one of: ${schema.enum.join(', ')}`;
    }
  }

  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (keyName !== undefined && HEX_COLOR_KEYS.has(keyName) && !isValidHexColor(value)) {
        return `${path} must be a #RRGGBB hex color`;
      }
      break;
    case 'boolean':
      if (typeof value !== 'boolean') return `${path} must be a boolean`;
      break;
    case 'number':
    case 'integer':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `${path} must be a finite ${schema.type}`;
      }
      if (schema.type === 'integer' && !Number.isInteger(value)) {
        return `${path} must be an integer`;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        return `${path} must be >= ${schema.minimum}`;
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        return `${path} must be <= ${schema.maximum}`;
      }
      break;
    case 'array':
      if (!Array.isArray(value)) return `${path} must be an array`;
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        return `${path} must contain at least ${schema.minItems} item(s)`;
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return `${path} must contain at most ${schema.maxItems} item(s)`;
      }
      if (
        keyName !== undefined &&
        VEC3_COORD_KEYS.has(keyName) &&
        schema.minItems === 3 &&
        schema.maxItems === 3
      ) {
        if (!isFiniteVec3(value) || !isBoundedVec3(value)) {
          return `${path} must be a finite [x, y, z] tuple within +/-${AI_LIMITS.MAX_COORD_ABS}`;
        }
      }
      if (schema.items) {
        for (let i = 0; i < value.length; i++) {
          const itemErr = validateSchemaNode(schema.items, value[i], `${path}[${i}]`);
          if (itemErr) return itemErr;
        }
      }
      break;
    case 'object': {
      if (!isPlainObject(value)) return `${path} must be an object`;
      if (schema.required) {
        for (const reqKey of schema.required) {
          if (
            !Object.prototype.hasOwnProperty.call(value, reqKey) ||
            value[reqKey] === undefined
          ) {
            return `${path}.${reqKey} is required`;
          }
        }
      }
      const props = schema.properties ?? {};
      for (const key of Object.keys(value)) {
        if (isUnsafeObjectKey(key)) {
          return `${path}.${key} is not an allowed property`;
        }
        const propVal = value[key];
        if (propVal === undefined) continue;
        const propSchema = Object.prototype.hasOwnProperty.call(props, key)
          ? props[key]
          : undefined;
        if (propSchema) {
          const propErr = validateSchemaNode(propSchema, propVal, `${path}.${key}`, key);
          if (propErr) return propErr;
        } else if (schema.additionalProperties === false) {
          return `${path}.${key} is not an allowed property`;
        } else if (isPlainObject(schema.additionalProperties)) {
          const extraErr = validateSchemaNode(
            schema.additionalProperties as JsonSchemaNode,
            propVal,
            `${path}.${key}`,
            key,
          );
          if (extraErr) return extraErr;
        }
      }
      break;
    }
    case undefined:
      break;
  }

  return null;
}

function checkNonEmptyStringArray(arr: unknown, path: string): string | null {
  if (!Array.isArray(arr)) return null;
  for (let i = 0; i < arr.length; i++) {
    if (typeof arr[i] !== 'string' || arr[i].trim().length === 0) {
      return `${path}[${i}] must be a non-empty string`;
    }
  }
  return null;
}

function validateDomainRules(
  tool: GuratAiToolName,
  args: Record<string, unknown>,
): ValidationResult<Record<string, unknown>> {
  switch (tool) {
    case 'get_object_details':
    case 'transform_objects': {
      const idErr = checkNonEmptyStringArray(args.ids, 'args.ids');
      if (idErr) return fail(idErr);
      break;
    }
    case 'manage_3d_guides': {
      const idErr = checkNonEmptyStringArray(args.strokeIds, 'args.strokeIds');
      if (idErr) return fail(idErr);
      break;
    }
    case 'create_custom_brush': {
      if (typeof args.name !== 'string' || args.name.trim().length === 0) {
        return fail('args.name must be a non-empty string');
      }
      break;
    }
    case 'apply_group_modifiers': {
      if (typeof args.groupId !== 'string' || args.groupId.trim().length === 0) {
        return fail('args.groupId must be a non-empty string');
      }
      break;
    }
    case 'draw_strokes': {
      const strokes = args.strokes as Record<string, unknown>[];
      const defaultCanvasId =
        typeof args.canvasId === 'string' && args.canvasId.trim().length > 0;
      for (let i = 0; i < strokes.length; i++) {
        const stroke = strokes[i];
        const ctx = `args.strokes[${i}]`;
        const has3d = stroke.points !== undefined;
        const has2d = stroke.points2d !== undefined;
        if (!has3d && !has2d) {
          return fail(`${ctx} must provide points (3D) or points2d (2D plane UV)`);
        }
        if (has3d) {
          const pts = stroke.points as Vec3[];
          for (let p = 0; p < pts.length; p++) {
            if (!isBoundedVec3(pts[p])) {
              return fail(
                `${ctx}.points[${p}] must be a finite [x, y, z] tuple within +/-${AI_LIMITS.MAX_COORD_ABS}`,
              );
            }
          }
        }
        if (has2d) {
          const strokeCanvasId =
            typeof stroke.canvasId === 'string' && stroke.canvasId.trim().length > 0;
          if (!strokeCanvasId && !defaultCanvasId) {
            return fail(`${ctx}.points2d requires canvasId on the stroke or top-level args`);
          }
        }
      }
      break;
    }
    case 'draw_vector_paths': {
      const paths = args.paths as Record<string, unknown>[];
      for (let i = 0; i < paths.length; i++) {
        const anchors = paths[i].anchors as Record<string, unknown>[];
        for (let a = 0; a < anchors.length; a++) {
          const pos = anchors[a].position as Vec3;
          if (!isBoundedVec3(pos)) {
            return fail(
              `args.paths[${i}].anchors[${a}].position must be within +/-${AI_LIMITS.MAX_COORD_ABS}`,
            );
          }
        }
      }
      break;
    }
    case 'manage_measurements_and_guides_2d': {
      if (Array.isArray(args.points)) {
        const pts = args.points as Vec3[];
        for (let p = 0; p < pts.length; p++) {
          if (!isBoundedVec3(pts[p])) {
            return fail(
              `args.points[${p}] must be a finite [x, y, z] tuple within +/-${AI_LIMITS.MAX_COORD_ABS}`,
            );
          }
        }
      }
      break;
    }
    case 'paint_pixel_layer': {
      if (typeof args.canvasId !== 'string' || args.canvasId.trim().length === 0) {
        return fail('args.canvasId must be a non-empty string');
      }
      const dabs = args.dabs as Record<string, unknown>[];
      let totalPixels = 0;
      for (let i = 0; i < dabs.length; i++) {
        const dab = dabs[i];
        const u = dab.u as number;
        const v = dab.v as number;
        const rx = dab.rx as number;
        const ry = (dab.ry as number | undefined) ?? rx;
        const minY = Math.max(0, Math.floor((v - ry) * PLANE_PAINT_SIZE));
        const maxY = Math.min(PLANE_PAINT_SIZE, (v + ry) * PLANE_PAINT_SIZE);
        const minX = Math.max(0, Math.floor((u - rx) * PLANE_PAINT_SIZE));
        const maxX = Math.min(PLANE_PAINT_SIZE, (u + rx) * PLANE_PAINT_SIZE);
        if (minX >= maxX || minY >= maxY) continue;
        const lastX = Math.min(PLANE_PAINT_SIZE - 1, Math.ceil(maxX) - 1);
        const lastY = Math.min(PLANE_PAINT_SIZE - 1, Math.ceil(maxY) - 1);
        totalPixels += (lastX - minX + 1) * (lastY - minY + 1);
        if (totalPixels > MAX_PIXEL_DABS_TOTAL_PIXELS) {
          return fail(
            `Total pixel dab area exceeds budget of ${MAX_PIXEL_DABS_TOTAL_PIXELS} pixels`,
            'PAYLOAD_TOO_LARGE',
          );
        }
      }
      break;
    }
    case 'run_studio_batch': {
      const steps = args.steps as Record<string, unknown>[];
      for (let i = 0; i < steps.length; i++) {
        const stepTool = steps[i].tool as string;
        if (stepTool === 'run_studio_batch') {
          return fail(`args.steps[${i}] cannot nest run_studio_batch`);
        }
        if (!TOOL_NAME_SET.has(stepTool)) {
          return fail(`args.steps[${i}].tool "${stepTool}" is not a known Gurat tool`);
        }
        const inner = validateToolArgs(stepTool as GuratAiToolName, steps[i].args ?? {});
        if (!inner.ok) {
          return fail(`args.steps[${i}] (${stepTool}): ${inner.error}`, inner.errorCode);
        }
        steps[i] = { ...steps[i], args: inner.value };
      }
      break;
    }
    default:
      break;
  }
  return { ok: true, value: args };
}

const NAMED_HEX_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#ffffff',
  red: '#e53935',
  green: '#43a047',
  blue: '#1e88e5',
  yellow: '#fdd835',
  orange: '#fb8c00',
  purple: '#8e24aa',
  pink: '#ec407a',
  brown: '#8b4513',
  tan: '#d2b48c',
  beige: '#f5deb3',
  cream: '#fffdd0',
  wood: '#964b00',
  gold: '#ffd700',
  silver: '#c0c0c0',
  gray: '#808080',
  grey: '#808080',
  darkgray: '#4a4a4a',
  darkgrey: '#4a4a4a',
  lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3',
  navy: '#1a237e',
  teal: '#00897b',
  cyan: '#00acc1',
};

function coerceHexColor(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  const key = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  if (Object.prototype.hasOwnProperty.call(NAMED_HEX_COLORS, key)) {
    return NAMED_HEX_COLORS[key];
  }
  return value;
}

function coerceFiniteNumber(value: unknown): unknown {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return value;
}

function isVec3Tuple(value: unknown): value is [number, number, number] {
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

function coerceCommonModelToolArgs(
  tool: GuratAiToolName,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (tool === 'configure_tool') {
    const next: Record<string, unknown> = { ...args };
    if (next.size !== undefined) next.size = coerceFiniteNumber(next.size);
    if (next.opacity !== undefined) next.opacity = coerceFiniteNumber(next.opacity);
    if (next.color !== undefined) next.color = coerceHexColor(next.color);
    return next;
  }

  if (tool === 'extrude_shape') {
    const next: Record<string, unknown> = { ...args };
    for (const numKey of ['height', 'width', 'depth', 'radius', 'topScale', 'sides', 'strokeSize', 'rotationY']) {
      if (next[numKey] !== undefined) next[numKey] = coerceFiniteNumber(next[numKey]);
    }
    for (const colKey of ['color', 'sideColor', 'strokeColor']) {
      if (next[colKey] !== undefined) next[colKey] = coerceHexColor(next[colKey]);
    }
    if (next.kind === 'box' || next.kind === 'cube') next.kind = 'rectangle';
    if (next.kind === 'cylinder' || next.kind === 'cone') next.kind = 'circle';
    return next;
  }

  if (tool === 'add_house') {
    const next: Record<string, unknown> = { ...args };
    for (const numKey of ['width', 'depth', 'wallHeight', 'roofHeight', 'rotationY']) {
      if (next[numKey] !== undefined) next[numKey] = coerceFiniteNumber(next[numKey]);
    }
    for (const colKey of ['wallColor', 'roofColor', 'trimColor', 'windowColor', 'doorColor']) {
      if (next[colKey] !== undefined) next[colKey] = coerceHexColor(next[colKey]);
    }
    return next;
  }

  if (tool === 'add_mountain_range') {
    const next: Record<string, unknown> = { ...args };
    for (const numKey of ['width', 'depth', 'maxHeight', 'peakCount', 'snowLine', 'seed']) {
      if (next[numKey] !== undefined) next[numKey] = coerceFiniteNumber(next[numKey]);
    }
    for (const colKey of ['baseColor', 'shadowColor', 'snowColor', 'groundColor']) {
      if (next[colKey] !== undefined) next[colKey] = coerceHexColor(next[colKey]);
    }
    return next;
  }

  if (tool === 'add_tree') {
    const next: Record<string, unknown> = { ...args };
    for (const numKey of ['height', 'radius']) {
      if (next[numKey] !== undefined) next[numKey] = coerceFiniteNumber(next[numKey]);
    }
    for (const colKey of ['trunkColor', 'foliageColor']) {
      if (next[colKey] !== undefined) next[colKey] = coerceHexColor(next[colKey]);
    }
    return next;
  }

  if (tool === 'fit_camera') {
    const next: Record<string, unknown> = { ...args };
    if (next.padding !== undefined) next.padding = coerceFiniteNumber(next.padding);
    if (next.fov !== undefined) next.fov = coerceFiniteNumber(next.fov);
    if (typeof next.view === 'string' && /quarter|3\/4/i.test(next.view)) {
      next.view = 'hero';
    }
    return next;
  }

  if (tool === 'manage_3d_guides') {
    const next: Record<string, unknown> = { ...args };
    if ((next.action === 'add' || next.action === 'create') && typeof next.primitiveKind === 'string') {
      next.action = 'add_primitive';
    } else if (next.action === 'remove') {
      next.action = 'delete';
    }
    if (next.primitiveKind === 'box') {
      next.primitiveKind = 'cube';
    }
    return next;
  }

  if (tool === 'draw_strokes' && Array.isArray(args.strokes)) {
    const expanded: unknown[] = [];
    for (const item of args.strokes) {
      if (!isPlainObject(item)) {
        expanded.push(item);
        continue;
      }
      const nextStroke: Record<string, unknown> = { ...item };
      if (nextStroke.size !== undefined) nextStroke.size = coerceFiniteNumber(nextStroke.size);
      if (nextStroke.opacity !== undefined) nextStroke.opacity = coerceFiniteNumber(nextStroke.opacity);
      if (nextStroke.color !== undefined) nextStroke.color = coerceHexColor(nextStroke.color);
      const pts = nextStroke.points;
      if (
        Array.isArray(pts) &&
        pts.length > 0 &&
        Array.isArray(pts[0]) &&
        pts[0].length > 0 &&
        Array.isArray(pts[0][0])
      ) {
        for (const subPolyline of pts) {
          if (Array.isArray(subPolyline) && subPolyline.length >= 2) {
            expanded.push({ ...nextStroke, points: subPolyline });
          }
        }
      } else {
        expanded.push(nextStroke);
      }
    }
    return { ...args, strokes: expanded };
  }

  if (tool === 'draw_shapes' && Array.isArray(args.shapes)) {
    const nextShapes = args.shapes.map((item) => {
      if (!isPlainObject(item)) return item;
      const shape: Record<string, unknown> = { ...item };
      for (const numKey of ['size', 'width', 'height', 'radius', 'radiusX', 'radiusY', 'sides', 'segments', 'turns']) {
        if (shape[numKey] !== undefined) shape[numKey] = coerceFiniteNumber(shape[numKey]);
      }
      if (shape.color !== undefined) shape.color = coerceHexColor(shape.color);
      if (shape.fillColor !== undefined) shape.fillColor = coerceHexColor(shape.fillColor);
      if (shape.points !== undefined) {
        const pts = shape.points;
        if (shape.kind === 'line' && Array.isArray(pts) && pts.length >= 2 && isVec3Tuple(pts[0]) && isVec3Tuple(pts[pts.length - 1])) {
          if (shape.start === undefined) shape.start = pts[0];
          if (shape.end === undefined) shape.end = pts[pts.length - 1];
          delete shape.points;
        } else if (isVec3Tuple(pts)) {
          if (shape.center === undefined) shape.center = pts;
          delete shape.points;
        } else if (shape.kind === 'polygon' && Array.isArray(pts) && pts.length >= 3 && pts.every(isVec3Tuple)) {
          const vecs = pts as [number, number, number][];
          const cx = vecs.reduce((s, p) => s + p[0], 0) / vecs.length;
          const cy = vecs.reduce((s, p) => s + p[1], 0) / vecs.length;
          const cz = vecs.reduce((s, p) => s + p[2], 0) / vecs.length;
          const avgR =
            vecs.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy, p[2] - cz), 0) / vecs.length;
          const e1: [number, number, number] = [vecs[1][0] - vecs[0][0], vecs[1][1] - vecs[0][1], vecs[1][2] - vecs[0][2]];
          const e2: [number, number, number] = [vecs[2][0] - vecs[0][0], vecs[2][1] - vecs[0][1], vecs[2][2] - vecs[0][2]];
          const nx = e1[1] * e2[2] - e1[2] * e2[1];
          const ny = e1[2] * e2[0] - e1[0] * e2[2];
          const nz = e1[0] * e2[1] - e1[1] * e2[0];
          const nLen = Math.hypot(nx, ny, nz);
          if (shape.center === undefined) shape.center = [cx, cy, cz];
          if (shape.normal === undefined) {
            shape.normal = nLen > 1e-5 ? [nx / nLen, ny / nLen, nz / nLen] : [0, 1, 0];
          }
          if (shape.radius === undefined) shape.radius = Math.max(0.05, avgR);
          if (shape.sides === undefined) shape.sides = Math.min(64, Math.max(3, vecs.length));
          delete shape.points;
        }
      }
      return shape;
    });
    return { ...args, shapes: nextShapes };
  }

  return args;
}

export function validateToolArgs(
  tool: GuratAiToolName,
  raw: unknown,
): ValidationResult<Record<string, unknown>> {
  const spec = getToolSpec(tool);
  if (!spec) {
    return fail(`Unknown tool: ${String(tool)}`);
  }
  const normalized = raw === undefined || raw === null ? {} : raw;
  if (!isPlainObject(normalized)) {
    return fail('Tool arguments must be a JSON object');
  }

  const unsafeKeyErr = findUnsafeObjectKey(normalized);
  if (unsafeKeyErr) {
    return fail(unsafeKeyErr);
  }

  const nonFinite = hasNonFiniteNumber(normalized);
  if (nonFinite) {
    return fail(nonFinite);
  }

  const coerced = coerceCommonModelToolArgs(tool, normalized);

  const schemaErr = validateSchemaNode(spec.parameters, coerced, 'args');
  if (schemaErr) {
    return fail(schemaErr);
  }

  return validateDomainRules(tool, coerced);
}
