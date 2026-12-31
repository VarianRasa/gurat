import {
  BRUSH_CATEGORIES,
  BRUSH_GEOMETRY_KINDS,
  BRUSH_PACK_IDS,
  BRUSH_SHADER_FX_IDS,
  GRAIN_TEXTURE_IDS,
  HULL_STYLES,
  MAX_CUSTOM_TIP_DATA_URL_LENGTH,
  MOLDING_PROFILES,
  SAFE_CUSTOM_TIP_DATA_URL,
  TUBE_PROFILES,
  type BrushCategory,
  type BrushGeometryKind,
  type BrushPackId,
  type BrushShaderFx,
  type CustomBrushDefinition,
  type GrainTextureId,
  type HullStyle,
  type MaterialMode,
  type MoldingProfile,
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
const VALID_BUILDERS: ReadonlySet<string> = new Set<string>(BRUSH_GEOMETRY_KINDS);
const VALID_MATERIAL_MODES: ReadonlySet<string> = new Set<MaterialMode>([
  'shaded',
  'shadeless',
  'glow',
  'cutout',
  'glass',
]);
const VALID_TUBE_PROFILES: ReadonlySet<string> = new Set<string>(TUBE_PROFILES);
const VALID_HULL_STYLES: ReadonlySet<string> = new Set<string>(HULL_STYLES);
const VALID_MOLDING_PROFILES: ReadonlySet<string> = new Set<string>(MOLDING_PROFILES);
const VALID_SHADER_FX_IDS: ReadonlySet<string> = new Set<string>(BRUSH_SHADER_FX_IDS);
const VALID_PACK_IDS: ReadonlySet<string> = new Set<string>(BRUSH_PACK_IDS);
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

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
  if (raw.hullStyle !== undefined) {
    if (typeof raw.hullStyle !== 'string' || !VALID_HULL_STYLES.has(raw.hullStyle)) {
      return {
        ok: false,
        error: `Brush "${id}" has unsupported hullStyle "${String(raw.hullStyle)}".`,
      };
    }
  }
  if (raw.moldingProfile !== undefined) {
    if (typeof raw.moldingProfile !== 'string' || !VALID_MOLDING_PROFILES.has(raw.moldingProfile)) {
      return {
        ok: false,
        error: `Brush "${id}" has unsupported moldingProfile "${String(raw.moldingProfile)}".`,
      };
    }
  }
  if (raw.shaderFx !== undefined) {
    if (typeof raw.shaderFx !== 'string' || !VALID_SHADER_FX_IDS.has(raw.shaderFx)) {
      return {
        ok: false,
        error: `Brush "${id}" has unsupported shaderFx "${String(raw.shaderFx)}".`,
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
  if (isFiniteNumber(raw.pressureCurve)) {
    brush.pressureCurve = round4(clamp(raw.pressureCurve, 0.35, 2.5, 1));
  }
  if (isFiniteNumber(raw.tiltSizeInfluence)) {
    brush.tiltSizeInfluence = round4(clamp(raw.tiltSizeInfluence, 0, 1, 0));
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
  if (typeof raw.packId === 'string' && VALID_PACK_IDS.has(raw.packId)) {
    brush.packId = raw.packId as BrushPackId;
  }
  if (Array.isArray(raw.tags)) {
    const cleanTags: string[] = [];
    for (const entry of raw.tags) {
      if (typeof entry !== 'string') continue;
      const tag = sanitizeText(entry, 32).toLowerCase();
      if (tag.length > 0 && !cleanTags.includes(tag)) {
        cleanTags.push(tag);
      }
      if (cleanTags.length >= 12) break;
    }
    if (cleanTags.length > 0) {
      brush.tags = cleanTags;
    }
  }
  if (isFiniteNumber(raw.bristleCount)) {
    brush.bristleCount = Math.round(clamp(raw.bristleCount, 2, 12, 5));
  }
  if (isFiniteNumber(raw.bristleSpread)) {
    brush.bristleSpread = round4(clamp(raw.bristleSpread, 0.2, 2.5, 1.2));
  }
  if (isFiniteNumber(raw.bevelDepth)) {
    brush.bevelDepth = round4(clamp(raw.bevelDepth, 0.08, 0.8, 0.32));
  }
  if (isFiniteNumber(raw.chainRepeat)) {
    brush.chainRepeat = round4(clamp(raw.chainRepeat, 0.3, 3.0, 0.9));
  }
  if (isFiniteNumber(raw.clusterPuffs)) {
    brush.clusterPuffs = Math.round(clamp(raw.clusterPuffs, 2, 8, 4));
  }
  if (typeof raw.hullStyle === 'string') {
    brush.hullStyle = raw.hullStyle as HullStyle;
  }
  if (isFiniteNumber(raw.braidStrands)) {
    brush.braidStrands = Math.round(clamp(raw.braidStrands, 2, 4, 3));
  }
  if (isFiniteNumber(raw.braidTwistRate)) {
    brush.braidTwistRate = round4(clamp(raw.braidTwistRate, 0.5, 6.0, 2.2));
  }
  if (isFiniteNumber(raw.webDensity)) {
    brush.webDensity = round4(clamp(raw.webDensity, 0.1, 1.0, 0.55));
  }
  if (isFiniteNumber(raw.webReach)) {
    brush.webReach = round4(clamp(raw.webReach, 0.1, 1.2, 0.65));
  }
  if (typeof raw.moldingProfile === 'string') {
    brush.moldingProfile = raw.moldingProfile as MoldingProfile;
  }
  if (typeof raw.shaderFx === 'string') {
    brush.shaderFx = raw.shaderFx as BrushShaderFx;
  }
  if (isFiniteNumber(raw.shaderSpeed)) {
    brush.shaderSpeed = round4(clamp(raw.shaderSpeed, 0.2, 4.0, 1.0));
  }
  if (isFiniteNumber(raw.hueJitter)) {
    brush.hueJitter = round4(clamp(raw.hueJitter, 0, 0.5, 0));
  }
  if (isFiniteNumber(raw.saturationJitter)) {
    brush.saturationJitter = round4(clamp(raw.saturationJitter, 0, 0.5, 0));
  }
  if (isFiniteNumber(raw.lightnessJitter)) {
    brush.lightnessJitter = round4(clamp(raw.lightnessJitter, 0, 0.4, 0));
  }
  if (typeof raw.gradientEndColor === 'string') {
    const trimmedColor = raw.gradientEndColor.trim();
    if (HEX_COLOR_RE.test(trimmedColor)) {
      brush.gradientEndColor = trimmedColor.toLowerCase();
    }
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
