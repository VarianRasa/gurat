import {
  BRUSH_CATEGORIES,
  GRAIN_TEXTURE_IDS,
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  SAFE_CUSTOM_TIP_DATA_URL,
  type BrushCategory,
  type BrushGeometryKind,
  type CustomBrushDefinition,
  type GrainTextureId,
  type MaterialMode,
  type TubeProfile,
} from '../engine/core/types';

export interface GuratBrushFile {
  schemaVersion: 1;
  app: 'gurat-brush';
  brush: CustomBrushDefinition;
}

export type ParseCustomBrushResult =
  | { ok: true; brush: CustomBrushDefinition }
  | { ok: false; error: string };

const VALID_CATEGORIES: ReadonlySet<string> = new Set<string>(BRUSH_CATEGORIES);
const VALID_GRAINS: ReadonlySet<string> = new Set<string>(GRAIN_TEXTURE_IDS);
const VALID_BUILDERS: ReadonlySet<string> = new Set<BrushGeometryKind>([
  'ribbon',
  'tube',
  'textured-ribbon',
  'scatter',
]);
const VALID_MATERIAL_MODES: ReadonlySet<string> = new Set<MaterialMode>([
  'shaded',
  'shadeless',
  'glow',
  'cutout',
]);
const VALID_TUBE_PROFILES: ReadonlySet<string> = new Set<TubeProfile>([
  'round',
  'oval',
  'square-bevel',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(n: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function round4(n: number): number {
  const r = Math.round(n * 1e4) / 1e4;
  return r === 0 ? 0 : r;
}

function sanitizeText(raw: string, maxLen: number): string {
  return raw.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
}

export function isValidCustomTipDataUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_CUSTOM_TIP_DATA_URL_LENGTH &&
    SAFE_CUSTOM_TIP_DATA_URL.test(value)
  );
}

export function parseCustomBrushDefinition(raw: unknown): ParseCustomBrushResult {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Brush definition must be a JSON object.' };
  }

  if (typeof raw.id !== 'string') {
    return { ok: false, error: 'Brush is missing a valid "id".' };
  }
  const id = sanitizeText(raw.id, 80);
  if (id.length === 0) {
    return { ok: false, error: 'Brush "id" cannot be empty.' };
  }

  if (typeof raw.name !== 'string') {
    return { ok: false, error: `Brush "${id}" is missing a valid "name".` };
  }
  const name = sanitizeText(raw.name, 80);
  if (name.length === 0) {
    return { ok: false, error: `Brush "${id}" "name" cannot be empty.` };
  }

  const rawCategory = raw.category === 'graphic' ? 'pattern' : raw.category;
  if (typeof rawCategory !== 'string' || !VALID_CATEGORIES.has(rawCategory)) {
    return {
      ok: false,
      error: `Brush "${id}" has unsupported category "${String(raw.category)}".`,
    };
  }
  const category = rawCategory as BrushCategory;

  if (typeof raw.builder !== 'string' || !VALID_BUILDERS.has(raw.builder)) {
    return {
      ok: false,
      error: `Brush "${id}" has unsupported builder "${String(raw.builder)}".`,
    };
  }
  const builder = raw.builder as BrushGeometryKind;

  if (typeof raw.grainTextureId !== 'string' || !VALID_GRAINS.has(raw.grainTextureId)) {
    return {
      ok: false,
      error: `Brush "${id}" has unsupported grainTextureId "${String(raw.grainTextureId)}".`,
    };
  }
  const grainTextureId = raw.grainTextureId as GrainTextureId;

  if (
    typeof raw.defaultMaterialMode !== 'string' ||
    !VALID_MATERIAL_MODES.has(raw.defaultMaterialMode)
  ) {
    return {
      ok: false,
      error: `Brush "${id}" has unsupported defaultMaterialMode "${String(raw.defaultMaterialMode)}".`,
    };
  }
  const defaultMaterialMode = raw.defaultMaterialMode as MaterialMode;

  if (raw.tubeProfile !== undefined) {
    if (typeof raw.tubeProfile !== 'string' || !VALID_TUBE_PROFILES.has(raw.tubeProfile)) {
      return {
        ok: false,
        error: `Brush "${id}" has unsupported tubeProfile "${String(raw.tubeProfile)}".`,
      };
    }
  }

  let customTipDataUrl: string | undefined;
  if (raw.customTipDataUrl !== undefined && raw.customTipDataUrl !== null && raw.customTipDataUrl !== '') {
    if (!isValidCustomTipDataUrl(raw.customTipDataUrl)) {
      return {
        ok: false,
        error: `Brush "${id}" has invalid "customTipDataUrl": expected base64 PNG or WebP data URL under ${MAX_CUSTOM_TIP_DATA_URL_LENGTH} chars.`,
      };
    }
    customTipDataUrl = raw.customTipDataUrl;
  }

  const defaultSize = round4(clamp(isFiniteNumber(raw.defaultSize) ? raw.defaultSize : 0.06, 0.005, 1, 0.06));
  const defaultOpacity = round4(clamp(isFiniteNumber(raw.defaultOpacity) ? raw.defaultOpacity : 1, 0.01, 1, 1));
  const taperStart = round4(clamp(isFiniteNumber(raw.taperStart) ? raw.taperStart : 0.08, 0, 0.5, 0.08));
  const taperEnd = round4(clamp(isFiniteNumber(raw.taperEnd) ? raw.taperEnd : 0.12, 0, 0.5, 0.12));

  const brush: CustomBrushDefinition = {
    id,
    name,
    category,
    builder,
    grainTextureId,
    defaultMaterialMode,
    defaultSize,
    defaultOpacity,
    taperStart,
    taperEnd,
    isBuiltIn: false,
  };

  if (isFiniteNumber(raw.nibAngle)) {
    brush.nibAngle = round4(clamp(raw.nibAngle, -Math.PI, Math.PI, 0));
  }
  if (typeof raw.tubeProfile === 'string') {
    brush.tubeProfile = raw.tubeProfile as TubeProfile;
  }
  if (isFiniteNumber(raw.tubeSides)) {
    brush.tubeSides = Math.round(clamp(raw.tubeSides, 4, 16, 10));
  }
  if (isFiniteNumber(raw.pressureSizeInfluence)) {
    brush.pressureSizeInfluence = round4(clamp(raw.pressureSizeInfluence, 0, 1, 0.65));
  }
  if (isFiniteNumber(raw.pressureOpacityInfluence)) {
    brush.pressureOpacityInfluence = round4(clamp(raw.pressureOpacityInfluence, 0, 1, 0));
  }
  if (isFiniteNumber(raw.spacing)) {
    brush.spacing = round4(clamp(raw.spacing, 0.1, 4, 0.75));
  }
  if (isFiniteNumber(raw.jitterScale)) {
    brush.jitterScale = round4(clamp(raw.jitterScale, 0, 2, 0.25));
  }
  if (isFiniteNumber(raw.jitterRotation)) {
    brush.jitterRotation = round4(clamp(raw.jitterRotation, 0, Math.PI, 0));
  }
  if (isFiniteNumber(raw.jitterOffset)) {
    brush.jitterOffset = round4(clamp(raw.jitterOffset, 0, 3, 0));
  }
  if (typeof raw.authorName === 'string') {
    const authorName = sanitizeText(raw.authorName, 80);
    if (authorName.length > 0) brush.authorName = authorName;
  }
  if (typeof raw.description === 'string') {
    const description = sanitizeText(raw.description, 280);
    if (description.length > 0) brush.description = description;
  }
  if (customTipDataUrl !== undefined) {
    brush.customTipDataUrl = customTipDataUrl;
  }
  if (typeof raw.lockedSource === 'boolean') {
    brush.lockedSource = raw.lockedSource;
  }
  if (isFiniteNumber(raw.createdAt) && raw.createdAt >= 0) {
    brush.createdAt = Math.round(raw.createdAt);
  }

  return { ok: true, brush };
}

export function sanitizeCustomBrushForStorage(
  brush: CustomBrushDefinition,
): CustomBrushDefinition {
  const candidate: CustomBrushDefinition = {
    ...brush,
    isBuiltIn: false,
    customTipDataUrl: isValidCustomTipDataUrl(brush.customTipDataUrl)
      ? brush.customTipDataUrl
      : undefined,
  };
  const parsed = parseCustomBrushDefinition(candidate);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  return parsed.brush;
}

export function serializeBrushFile(brush: CustomBrushDefinition): string {
  if (
    brush.customTipDataUrl !== undefined &&
    brush.customTipDataUrl !== '' &&
    !isValidCustomTipDataUrl(brush.customTipDataUrl)
  ) {
    throw new Error(
      `Invalid customTipDataUrl: expected base64 PNG or WebP data URL under ${MAX_CUSTOM_TIP_DATA_URL_LENGTH} chars.`,
    );
  }
  const parsed = parseCustomBrushDefinition(brush);
  if (!parsed.ok) {
    throw new Error(parsed.error);
  }
  const payload: GuratBrushFile = {
    schemaVersion: 1,
    app: 'gurat-brush',
    brush: parsed.brush,
  };
  return JSON.stringify(payload);
}

export function deserializeBrushFile(raw: string): ParseCustomBrushResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return { ok: false, error: 'Brush file is empty.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Syntax error';
    return { ok: false, error: `Invalid or corrupted brush JSON: ${detail}` };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Invalid brush file: root value must be a JSON object.' };
  }
  if (parsed.app !== 'gurat-brush') {
    return { ok: false, error: 'Unrecognized brush format: expected app "gurat-brush".' };
  }
  if (parsed.schemaVersion !== 1) {
    return {
      ok: false,
      error: `Unsupported brush schemaVersion: ${String(parsed.schemaVersion)}. Expected 1.`,
    };
  }

  return parseCustomBrushDefinition(parsed.brush);
}
