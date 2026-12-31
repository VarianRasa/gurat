import * as THREE from 'three';
import type { GuideData, GuideType, PrimitiveKind, Vec3 } from '../engine/core/types';
import {
  MAX_REFERENCE_MODEL_TRIANGLES,
  SAFE_REFERENCE_IMAGE_DATA_URL,
} from '../engine/guides/ReferenceLoader';

export const GUIDE_TEMPLATE_SCHEMA_VERSION = 1;
export const GUIDE_TEMPLATE_KIND = 'gurat-guide-template';
export const MAX_GUIDE_TEMPLATE_JSON_BYTES = 18 * 1024 * 1024; // 18 MB safety cap

export interface GuideTemplate {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  guide: Omit<GuideData, 'id'>;
}

export type GuideTemplateParseResult =
  | { ok: true; template: GuideTemplate }
  | { ok: false; error: string };

const VALID_GUIDE_TYPES: ReadonlySet<string> = new Set<GuideType>([
  'extruded',
  'primitive',
  'loft',
  'bent',
  'imported-mesh',
  'reference-image',
]);

const VALID_PRIMITIVES: ReadonlySet<string> = new Set<PrimitiveKind>([
  'plane',
  'sphere',
  'cylinder',
  'cube',
  'cone',
  'torus',
]);

const VALID_BEND_AXES: ReadonlySet<string> = new Set(['x', 'y']);
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function round4(n: number, fallback = 0): number {
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n * 1e4) / 1e4;
  return rounded === 0 ? 0 : rounded;
}

function sanitizeVec3(raw: unknown, fallback: Vec3): Vec3 | null {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const x = Number(raw[0]);
  const y = Number(raw[1]);
  const z = Number(raw[2]);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [round4(x, fallback[0]), round4(y, fallback[1]), round4(z, fallback[2])];
}

function sanitizePointList(raw: unknown, minLen: number, maxLen = 4096): Vec3[] | null {
  if (!Array.isArray(raw) || raw.length < minLen || raw.length > maxLen) return null;
  const out: Vec3[] = [];
  for (const item of raw) {
    const pt = sanitizeVec3(item, [0, 0, 0]);
    if (!pt) return null;
    out.push(pt);
  }
  return out;
}

function hasForbiddenKeys(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  if (Array.isArray(value)) {
    for (const item of value) {
      if (hasForbiddenKeys(item)) return true;
    }
    return false;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) return true;
    if (hasForbiddenKeys((value as Record<string, unknown>)[key])) return true;
  }
  return false;
}

export function createGuideTemplateId(name = 'guide'): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 28);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `gtpl-${slug || 'guide'}-${rand}`;
}

export function createGuideTemplateFromGuide(
  guide: GuideData,
  customName?: string,
): GuideTemplate {
  const now = Date.now();
  const name = (customName ?? guide.name).trim().slice(0, 80) || 'Custom Guide';
  const { id: _ignored, ...rest } = guide;
  const sanitized = sanitizeGuidePayload({ ...rest, name });
  if (!sanitized.ok) {
    throw new Error(sanitized.error);
  }
  return {
    id: createGuideTemplateId(name),
    name,
    createdAt: now,
    updatedAt: now,
    guide: sanitized.guide,
  };
}

function sanitizeGuidePayload(
  raw: unknown,
): { ok: true; guide: Omit<GuideData, 'id'> } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'Guide template payload must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type : '';
  if (!VALID_GUIDE_TYPES.has(type)) {
    return { ok: false, error: `Unsupported guide type "${String(obj.type)}".` };
  }

  const name =
    typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 80)
      : 'Imported Guide';
  const visible = typeof obj.visible === 'boolean' ? obj.visible : true;
  const position = sanitizeVec3(obj.position, [0, 0, 0]) ?? [0, 0, 0];
  const rotation = sanitizeVec3(obj.rotation, [0, 0, 0]) ?? [0, 0, 0];
  const rawScale = sanitizeVec3(obj.scale, [1, 1, 1]) ?? [1, 1, 1];
  const scale: Vec3 = [
    Math.abs(rawScale[0]) < 1e-4 ? 1 : rawScale[0],
    Math.abs(rawScale[1]) < 1e-4 ? 1 : rawScale[1],
    Math.abs(rawScale[2]) < 1e-4 ? 1 : rawScale[2],
  ];

  const out: Omit<GuideData, 'id'> = {
    name,
    type: type as GuideType,
    visible,
    position,
    rotation,
    scale,
  };

  if (type === 'primitive') {
    const kind = typeof obj.primitiveKind === 'string' ? obj.primitiveKind : '';
    if (!VALID_PRIMITIVES.has(kind)) {
      return { ok: false, error: `Invalid primitive guide kind "${String(obj.primitiveKind)}".` };
    }
    out.primitiveKind = kind as PrimitiveKind;
    return { ok: true, guide: out };
  }

  if (type === 'extruded') {
    const curve = sanitizePointList(obj.extrudedCurve, 2);
    if (!curve) {
      return { ok: false, error: 'Extruded guide template is missing a valid curve.' };
    }
    out.extrudedCurve = curve;
    out.extrudedViewDir = sanitizeVec3(obj.extrudedViewDir, [0, 0, 1]) ?? [0, 0, 1];
    const span = Number(obj.extrudedDepthSpan);
    out.extrudedDepthSpan = Number.isFinite(span) && span > 0 ? round4(span, 6) : 6;
    return { ok: true, guide: out };
  }

  if (type === 'loft') {
    if (Array.isArray(obj.revolveProfile)) {
      const profile = sanitizePointList(obj.revolveProfile, 2);
      if (!profile) {
        return { ok: false, error: 'Revolve guide template has an invalid profile curve.' };
      }
      out.revolveProfile = profile;
      const seg = Number(obj.revolveSegments);
      out.revolveSegments = Number.isFinite(seg) ? Math.max(3, Math.min(128, Math.round(seg))) : 32;
      return { ok: true, guide: out };
    }
    if (Array.isArray(obj.loftCurves) && obj.loftCurves.length >= 2 && obj.loftCurves.length <= 64) {
      const curves: Vec3[][] = [];
      for (const c of obj.loftCurves) {
        const pts = sanitizePointList(c, 2);
        if (!pts) {
          return { ok: false, error: 'Loft guide template contains an invalid curve.' };
        }
        curves.push(pts);
      }
      out.loftCurves = curves;
      const tension = Number(obj.loftTension);
      out.loftTension = Number.isFinite(tension)
        ? round4(Math.max(0, Math.min(1, tension)), 0.5)
        : 0.5;
      return { ok: true, guide: out };
    }
    return { ok: false, error: 'Loft/Revolve guide template is missing valid curves.' };
  }

  if (type === 'bent') {
    const angle = Number(obj.bendAngle);
    out.bendAngle = Number.isFinite(angle)
      ? round4(Math.max(-Math.PI, Math.min(Math.PI, angle)), 0)
      : 0;
    out.bendAxis =
      typeof obj.bendAxis === 'string' && VALID_BEND_AXES.has(obj.bendAxis)
        ? (obj.bendAxis as 'x' | 'y')
        : 'x';
    if (Array.isArray(obj.extrudedCurve)) {
      const curve = sanitizePointList(obj.extrudedCurve, 2);
      if (!curve) {
        return { ok: false, error: 'Bent extruded guide template has an invalid base curve.' };
      }
      out.extrudedCurve = curve;
      out.extrudedViewDir = sanitizeVec3(obj.extrudedViewDir, [0, 0, 1]) ?? [0, 0, 1];
      const span = Number(obj.extrudedDepthSpan);
      out.extrudedDepthSpan = Number.isFinite(span) && span > 0 ? round4(span, 6) : 6;
    } else if (typeof obj.primitiveKind === 'string' && VALID_PRIMITIVES.has(obj.primitiveKind)) {
      out.primitiveKind = obj.primitiveKind as PrimitiveKind;
    } else {
      out.primitiveKind = 'plane';
    }
    return { ok: true, guide: out };
  }

  if (type === 'imported-mesh') {
    if (!Array.isArray(obj.importedPositions) || obj.importedPositions.length < 9) {
      return { ok: false, error: 'Imported mesh guide template has no vertex positions.' };
    }
    if (obj.importedPositions.length % 3 !== 0) {
      return { ok: false, error: 'Imported mesh guide vertex buffer is misaligned.' };
    }
    const vertCount = obj.importedPositions.length / 3;
    if (vertCount > MAX_REFERENCE_MODEL_TRIANGLES * 3) {
      return { ok: false, error: 'Imported mesh guide exceeds maximum vertex budget.' };
    }
    const positions = new Array<number>(obj.importedPositions.length);
    for (let i = 0; i < obj.importedPositions.length; i++) {
      const n = Number(obj.importedPositions[i]);
      if (!Number.isFinite(n)) {
        return { ok: false, error: 'Imported mesh guide contains non-finite coordinates.' };
      }
      positions[i] = round4(n, 0);
    }
    out.importedPositions = positions;

    if (obj.importedIndices !== undefined) {
      if (
        !Array.isArray(obj.importedIndices) ||
        obj.importedIndices.length < 3 ||
        obj.importedIndices.length % 3 !== 0
      ) {
        return { ok: false, error: 'Imported mesh guide has invalid triangle indices.' };
      }
      if (obj.importedIndices.length / 3 > MAX_REFERENCE_MODEL_TRIANGLES) {
        return { ok: false, error: 'Imported mesh guide exceeds maximum triangle limit.' };
      }
      const indices = new Array<number>(obj.importedIndices.length);
      for (let i = 0; i < obj.importedIndices.length; i++) {
        const idx = Number(obj.importedIndices[i]);
        if (!Number.isInteger(idx) || idx < 0 || idx >= vertCount) {
          return { ok: false, error: 'Imported mesh guide contains an out-of-range vertex index.' };
        }
        indices[i] = idx;
      }
      out.importedIndices = indices;
    } else if (vertCount % 3 !== 0) {
      return { ok: false, error: 'Unindexed mesh guide vertex count must be a multiple of 3.' };
    }
    return { ok: true, guide: out };
  }

  // reference-image
  const dataUrl = typeof obj.referenceImageDataUrl === 'string' ? obj.referenceImageDataUrl : '';
  if (!SAFE_REFERENCE_IMAGE_DATA_URL.test(dataUrl)) {
    return { ok: false, error: 'Reference image guide template has an unsupported image data URL.' };
  }
  out.referenceImageDataUrl = dataUrl;
  const aspect = Number(obj.referenceAspect);
  out.referenceAspect = Number.isFinite(aspect) && aspect > 0 ? round4(aspect, 1) : 1;
  const opacity = Number(obj.referenceOpacity);
  out.referenceOpacity = Number.isFinite(opacity)
    ? round4(Math.max(0.05, Math.min(1, opacity)), 0.75)
    : 0.75;
  return { ok: true, guide: out };
}

export function serializeGuideTemplate(template: GuideTemplate): string {
  const sanitized = sanitizeGuidePayload(template.guide);
  if (!sanitized.ok) {
    throw new Error(sanitized.error);
  }
  const payload = {
    app: 'gurat',
    kind: GUIDE_TEMPLATE_KIND,
    schemaVersion: GUIDE_TEMPLATE_SCHEMA_VERSION,
    id: template.id,
    name: template.name.trim().slice(0, 80) || sanitized.guide.name,
    createdAt: Number.isFinite(template.createdAt) ? Math.round(template.createdAt) : Date.now(),
    updatedAt: Number.isFinite(template.updatedAt) ? Math.round(template.updatedAt) : Date.now(),
    guide: sanitized.guide,
  };
  return JSON.stringify(payload, null, 2);
}

export function deserializeGuideTemplate(input: string | unknown): GuideTemplateParseResult {
  let raw: unknown;
  if (typeof input === 'string') {
    if (input.trim().length === 0) {
      return { ok: false, error: 'Guide template file is empty.' };
    }
    if (input.length > MAX_GUIDE_TEMPLATE_JSON_BYTES) {
      return { ok: false, error: 'Guide template file exceeds maximum allowed size (18 MB).' };
    }
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: 'Guide template file is not valid JSON.' };
    }
  } else {
    raw = input;
  }

  if (hasForbiddenKeys(raw)) {
    return { ok: false, error: 'Guide template contains unsafe object keys.' };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, error: 'Guide template root must be a JSON object.' };
  }

  const record = raw as Record<string, unknown>;
  // Accept both wrapped .guratguide envelopes and stored IndexedDB records.
  if (record.kind !== undefined && record.kind !== GUIDE_TEMPLATE_KIND) {
    return { ok: false, error: `Unexpected guide template kind "${String(record.kind)}".` };
  }
  if (record.schemaVersion !== undefined && record.schemaVersion !== GUIDE_TEMPLATE_SCHEMA_VERSION) {
    return {
      ok: false,
      error: `Unsupported guide template schema version "${String(record.schemaVersion)}".`,
    };
  }

  const guideResult = sanitizeGuidePayload(record.guide);
  if (!guideResult.ok) {
    return guideResult;
  }

  const name =
    typeof record.name === 'string' && record.name.trim().length > 0
      ? record.name.trim().slice(0, 80)
      : guideResult.guide.name;
  const id =
    typeof record.id === 'string' && record.id.trim().length > 0
      ? record.id.trim().slice(0, 96)
      : createGuideTemplateId(name);
  const now = Date.now();
  const createdAt =
    typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
      ? Math.round(record.createdAt)
      : now;
  const updatedAt =
    typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt)
      ? Math.round(record.updatedAt)
      : createdAt;

  return {
    ok: true,
    template: {
      id,
      name,
      createdAt,
      updatedAt,
      guide: {
        ...guideResult.guide,
        name,
      },
    },
  };
}

export function looksLikeGuideTemplateText(text: string): boolean {
  if (typeof text !== 'string' || !text.includes(GUIDE_TEMPLATE_KIND)) return false;
  return text.trim().startsWith('{');
}

export function getGuideTemplateBadge(guide: Pick<GuideData, 'type' | 'primitiveKind' | 'revolveProfile'>): string {
  switch (guide.type) {
    case 'primitive':
      return guide.primitiveKind
        ? guide.primitiveKind[0].toUpperCase() + guide.primitiveKind.slice(1)
        : 'Primitive';
    case 'extruded':
      return 'Extruded';
    case 'loft':
      return guide.revolveProfile ? 'Revolve' : 'Loft';
    case 'bent':
      return 'Bent';
    case 'imported-mesh':
      return '3D Mesh';
    case 'reference-image':
      return 'Image';
  }
}

/**
 * Exports any single 3D Guide BufferGeometry (optionally baked with worldMatrix)
 * into a clean Wavefront OBJ string for Blender/Maya/3D interop.
 */
export function exportGuideGeometryToObj(
  name: string,
  geometry: THREE.BufferGeometry,
  worldMatrix?: THREE.Matrix4,
): string {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr || posAttr.count < 3) {
    throw new Error('Guide has no valid mesh geometry to export.');
  }

  const safeObjName =
    name
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'GuratGuide';

  const lines: string[] = [
    '# Exported from Gurat 3D Guide',
    `o ${safeObjName}`,
  ];

  const v = new THREE.Vector3();
  const flipWinding = Boolean(worldMatrix && worldMatrix.determinant() < 0);
  for (let i = 0; i < posAttr.count; i++) {
    v.set(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    if (worldMatrix) {
      v.applyMatrix4(worldMatrix);
    }
    lines.push(
      `v ${round4(v.x, 0)} ${round4(v.y, 0)} ${round4(v.z, 0)}`,
    );
  }

  const indexAttr = geometry.getIndex();
  if (indexAttr && indexAttr.count >= 3) {
    const triCount = Math.floor(indexAttr.count / 3);
    for (let t = 0; t < triCount; t++) {
      const a = indexAttr.getX(t * 3) + 1;
      const b = indexAttr.getX(t * 3 + 1) + 1;
      const c = indexAttr.getX(t * 3 + 2) + 1;
      lines.push(flipWinding ? `f ${a} ${c} ${b}` : `f ${a} ${b} ${c}`);
    }
  } else {
    const triCount = Math.floor(posAttr.count / 3);
    for (let t = 0; t < triCount; t++) {
      const a = t * 3 + 1;
      const b = t * 3 + 2;
      const c = t * 3 + 3;
      lines.push(flipWinding ? `f ${a} ${c} ${b}` : `f ${a} ${b} ${c}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function sanitizeDownloadStem(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || 'gurat-guide';
}

function triggerTextDownload(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.click();
  } finally {
    a.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore teardown errors
      }
    }, 1000);
  }
}

export function downloadGuideTemplateFile(template: GuideTemplate): string {
  const fileName = `${sanitizeDownloadStem(template.name)}.guratguide`;
  const json = serializeGuideTemplate(template);
  triggerTextDownload(json, fileName, 'application/json');
  return fileName;
}

export function downloadGuideObjFile(name: string, objText: string): string {
  const fileName = `${sanitizeDownloadStem(name)}.obj`;
  triggerTextDownload(objText, fileName, 'text/plain;charset=utf-8');
  return fileName;
}
