import {
  createDefaultMaterial,
  createDefaultProject,
  type CanvasPlaneData,
  type FillPolygonData,
  type GuratProject,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../core/types';
import { applyGuratMascotArtwork } from '../core/GuratMascotArtwork';
import { validPlanePaint } from '../pixel/PlanePaintRecord';
import type { ComicDocument, Item as ComicItem } from '../comic/ComicDocument';

export const MAX_HEADLESS_SERIALIZED_BYTES = 15 * 1024 * 1024;

/** 1x1 transparent PNG data URL used for unrendered comic panels during serialization. */
export const EMPTY_PANEL_IMAGE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export type HeadlessTemplateId =
  | 'blank-3d'
  | 'sketchbook-studio'
  | 'isometric-room'
  | 'shadow-box-stage'
  | 'cafe-4x6'
  | 'gurat-mascot-3d';

const VALID_DEFAULT_PLANE_MODES = new Set(['ground', 'view', 'xy', 'yz']);
const VALID_SUN_MODES = new Set(['sun', 'moon']);
const VALID_SURFACE_TEXTURES = new Set([
  'smooth',
  'watercolor',
  'sketchbook',
  'canvas-weave',
  'blueprint',
  'dot-grid',
]);
const VALID_MIRROR_AXES = new Set(['x', 'y', 'z']);
const VALID_GUIDE_TYPES = new Set([
  'extruded',
  'primitive',
  'loft',
  'bent',
  'imported-mesh',
  'reference-image',
]);
const VALID_LIGHT_KINDS = new Set(['point', 'spot']);
const VALID_COMIC_DECO_KINDS = new Set(['Balloon', 'Text', 'Image', 'Tone', 'Speed lines', 'SFX']);
const VALID_VARIATION_COLLECTIONS = new Set([
  'groups',
  'strokes',
  'fills',
  'canvases',
  'guides',
  'lights',
]);
const COMIC_ITEM_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/;
const MAX_COMIC_ASSET_LENGTH = 32_000_000;
const MAX_COMIC_TOTAL_ASSET_BYTES = 128_000_000;
const MAX_COMIC_ASSETS = 10_000;
const MAX_COMIC_PAGES = 2_000;
const MAX_COMIC_ITEMS = 30_000;
const MAX_COMIC_COORD = 100_000;

function isValidVec2(value: unknown, maxAbs?: number): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    isFiniteNumber(value[0]) &&
    isFiniteNumber(value[1]) &&
    (maxAbs === undefined || (Math.abs(value[0]) <= maxAbs && Math.abs(value[1]) <= maxAbs))
  );
}

function isValidVec3(value: unknown, maxAbs?: number): value is Vec3 {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    isFiniteNumber(value[0]) &&
    isFiniteNumber(value[1]) &&
    isFiniteNumber(value[2]) &&
    (maxAbs === undefined ||
      (Math.abs(value[0]) <= maxAbs &&
        Math.abs(value[1]) <= maxAbs &&
        Math.abs(value[2]) <= maxAbs))
  );
}

function isValidPaintLayout(value: unknown, count: number): boolean {
  if (!isPlainObject(value)) return false;
  const anchors = value.anchors;
  const rows = value.rows;
  if (
    !Array.isArray(anchors) ||
    anchors.length < 2 ||
    anchors.length > 65_536 ||
    !anchors.every((id) => typeof id === 'string' && id.length <= 128) ||
    !Array.isArray(rows) ||
    rows.length === 0 ||
    rows.length > count
  ) {
    return false;
  }
  let last = -1;
  for (const row of rows) {
    if (
      !Array.isArray(row) ||
      row.length !== 2 ||
      !Number.isSafeInteger(row[0]) ||
      (row[0] as number) <= last ||
      (row[0] as number) >= count ||
      !isFiniteNumber(row[1]) ||
      (row[1] as number) < 0 ||
      (row[1] as number) > anchors.length - 1
    ) {
      return false;
    }
    last = row[0] as number;
  }
  return Array.isArray(rows[0]) && rows[0][0] === 0;
}

function isValidPixelPaintRecord(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const count = value.count;
  const samples = value.samples;
  if (
    !Number.isSafeInteger(count) ||
    (count as number) < 1 ||
    (count as number) > 8_000_000 ||
    !Array.isArray(samples) ||
    samples.length > (count as number)
  ) {
    return false;
  }
  if (value.layout !== undefined && !isValidPaintLayout(value.layout, count as number)) {
    return false;
  }
  let last = -1;
  for (const row of samples) {
    if (
      !Array.isArray(row) ||
      row.length !== 5 ||
      !Number.isSafeInteger(row[0]) ||
      (row[0] as number) <= last ||
      (row[0] as number) >= (count as number) ||
      !row.slice(1).every((v) => isFiniteNumber(v) && (v as number) >= 0 && (v as number) <= 1)
    ) {
      return false;
    }
    last = row[0] as number;
  }
  return true;
}

function isValidPanelSource(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  if (value.kind === 'independent') {
    if (typeof value.scene !== 'string' || value.scene.length > 64_000_000) return false;
    try {
      const parsed = JSON.parse(value.scene) as Record<string, unknown>;
      return (
        isPlainObject(parsed) &&
        parsed.app === 'gurat' &&
        parsed.comic === undefined &&
        Array.isArray(parsed.strokes) &&
        Array.isArray(parsed.groups)
      );
    } catch {
      return false;
    }
  }
  if (value.kind !== 'linked' || !isPlainObject(value.variation)) return false;
  const { changes, id, environment } = value.variation;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 128 &&
    isPlainObject(environment) &&
    Array.isArray(changes) &&
    changes.length <= 100_000 &&
    changes.every(
      (c) =>
        isPlainObject(c) &&
        typeof c.collection === 'string' &&
        VALID_VARIATION_COLLECTIONS.has(c.collection) &&
        typeof c.id === 'string' &&
        c.id.length > 0 &&
        (c.action === 'remove' ||
          ((c.action === 'edit' || c.action === 'add') && isPlainObject(c.fields))) &&
        (c.material === undefined || isPlainObject(c.material)) &&
        (c.unset === undefined ||
          (Array.isArray(c.unset) && c.unset.every((k) => typeof k === 'string'))),
    )
  );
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

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function hasUnsafeKey(value: unknown, depth = 0): boolean {
  if (depth > 20) return true;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (hasUnsafeKey(value[i], depth + 1)) return true;
    }
    return false;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (UNSAFE_KEYS.has(key)) return true;
      if (hasUnsafeKey(value[key], depth + 1)) return true;
    }
  }
  return false;
}

function mapComicImages(
  book: ComicDocument,
  convert: (img: string) => string,
): ComicDocument {
  return {
    ...book,
    pages: book.pages.map((page) => ({
      ...page,
      items: page.items.map((item): ComicItem => {
        if (item.kind === 'Panel') {
          return { ...item, image: convert(item.image) };
        }
        if (item.kind === 'Image') {
          return { ...item, text: convert(item.text) };
        }
        return item;
      }),
    })),
  };
}

function packComicForStorage(book: ComicDocument): ComicDocument & { assets: string[] } {
  const ids = new Map<string, number>();
  const packed = mapComicImages(book, (image) => {
    const safeImage = IMAGE_DATA_URL_RE.test(image) ? image : EMPTY_PANEL_IMAGE_DATA_URL;
    if (!ids.has(safeImage)) {
      ids.set(safeImage, ids.size);
    }
    return String(ids.get(safeImage));
  });
  return { ...packed, assets: [...ids.keys()] };
}

function unpackComicFromStorage(raw: unknown): ComicDocument | null {
  if (!isPlainObject(raw)) return null;
  if (!Array.isArray(raw.assets) || raw.assets.length > MAX_COMIC_ASSETS) {
    return null;
  }
  const assets: string[] = [];
  let totalAssetBytes = 0;
  for (const asset of raw.assets) {
    if (
      typeof asset !== 'string' ||
      asset.length > MAX_COMIC_ASSET_LENGTH ||
      !IMAGE_DATA_URL_RE.test(asset)
    ) {
      return null;
    }
    totalAssetBytes += asset.length;
    if (totalAssetBytes > MAX_COMIC_TOTAL_ASSET_BYTES) {
      return null;
    }
    assets.push(asset);
  }

  if (!Array.isArray(raw.pages) || raw.pages.length === 0 || raw.pages.length > MAX_COMIC_PAGES) {
    return null;
  }
  const dims = [raw.width, raw.height, raw.dpi, raw.margin, raw.bleed];
  if (!dims.every((n) => isFiniteNumber(n) && Math.abs(n) <= MAX_COMIC_COORD && n >= 0 && n <= 2000)) {
    return null;
  }
  const width = raw.width as number;
  const height = raw.height as number;
  const dpi = raw.dpi as number;
  const margin = raw.margin as number;
  const bleed = raw.bleed as number;
  if (dpi < 72 || width < 40 || height < 40 || typeof raw.rtl !== 'boolean') {
    return null;
  }
  const rtl = raw.rtl;

  const seenIds = new Set<string>();
  const pages: ComicDocument['pages'] = [];
  for (const rawPage of raw.pages) {
    if (
      !isPlainObject(rawPage) ||
      !Number.isSafeInteger(rawPage.chapter) ||
      (rawPage.chapter as number) <= 0 ||
      !Array.isArray(rawPage.items)
    ) {
      return null;
    }
    const items: ComicItem[] = [];
    for (const rawItem of rawPage.items) {
      if (!isPlainObject(rawItem) || seenIds.size >= MAX_COMIC_ITEMS) return null;
      if (
        typeof rawItem.id !== 'string' ||
        !COMIC_ITEM_ID_RE.test(rawItem.id) ||
        seenIds.has(rawItem.id)
      ) {
        return null;
      }
      seenIds.add(rawItem.id);
      if (
        !isFiniteNumber(rawItem.x) ||
        !isFiniteNumber(rawItem.y) ||
        !isFiniteNumber(rawItem.width) ||
        !isFiniteNumber(rawItem.height) ||
        Math.abs(rawItem.x) > MAX_COMIC_COORD ||
        Math.abs(rawItem.y) > MAX_COMIC_COORD ||
        Math.abs(rawItem.width) > MAX_COMIC_COORD ||
        Math.abs(rawItem.height) > MAX_COMIC_COORD ||
        rawItem.width <= 0 ||
        rawItem.height <= 0
      ) {
        return null;
      }

      if (rawItem.kind === 'Panel') {
        if (rawItem.source !== undefined && !isValidPanelSource(rawItem.source)) {
          return null;
        }
        if (
          typeof rawItem.frozen !== 'boolean' ||
          typeof rawItem.missing !== 'boolean' ||
          !Number.isSafeInteger(rawItem.frame) ||
          (rawItem.frame as number) < 0 ||
          (rawItem.projection !== 'perspective' && rawItem.projection !== 'orthographic')
        ) {
          return null;
        }
        if (
          !Array.isArray(rawItem.polygon) ||
          rawItem.polygon.length < 3 ||
          rawItem.polygon.length > 256 ||
          !rawItem.polygon.every((p) => isValidVec2(p, MAX_COMIC_COORD))
        ) {
          return null;
        }
        if (!isPlainObject(rawItem.camera)) return null;
        const c = rawItem.camera;
        if (
          !isValidVec3(c.target, MAX_COMIC_COORD) ||
          !isFiniteNumber(c.azimuth) ||
          !isFiniteNumber(c.polar) ||
          !isFiniteNumber(c.distance) ||
          !isFiniteNumber(c.fov) ||
          Math.abs(c.azimuth) > MAX_COMIC_COORD ||
          Math.abs(c.polar) > MAX_COMIC_COORD ||
          Math.abs(c.distance) > MAX_COMIC_COORD ||
          Math.abs(c.fov) > MAX_COMIC_COORD ||
          c.distance <= 0 ||
          c.fov <= 0 ||
          c.fov >= 180
        ) {
          return null;
        }
        if (
          typeof rawItem.image !== 'string' ||
          !/^\d{1,6}$/.test(rawItem.image) ||
          Number(rawItem.image) >= assets.length
        ) {
          return null;
        }
        items.push({
          ...(rawItem as unknown as ComicItem),
          kind: 'Panel',
          image: assets[Number(rawItem.image)],
        } as ComicItem);
      } else {
        if (
          typeof rawItem.kind !== 'string' ||
          !VALID_COMIC_DECO_KINDS.has(rawItem.kind) ||
          typeof rawItem.text !== 'string' ||
          rawItem.text.length >= 100_000 ||
          typeof rawItem.vertical !== 'boolean' ||
          !isFiniteNumber(rawItem.size) ||
          Math.abs(rawItem.size) > MAX_COMIC_COORD
        ) {
          return null;
        }
        if (rawItem.kind === 'Image') {
          if (!/^\d{1,6}$/.test(rawItem.text) || Number(rawItem.text) >= assets.length) {
            return null;
          }
          items.push({
            ...(rawItem as unknown as ComicItem),
            kind: 'Image',
            text: assets[Number(rawItem.text)],
          } as ComicItem);
        } else {
          items.push(rawItem as unknown as ComicItem);
        }
      }
    }
    pages.push({ chapter: rawPage.chapter as number, items });
  }

  return { pages, width, height, dpi, margin, bleed, rtl };
}

function hasV5Fields(project: GuratProject): boolean {
  return Boolean(
    project.comic !== undefined ||
      project.canvases?.some((c) => c.layers.some((l) => l.planePaint !== undefined)) ||
      project.strokes.some(
        (s) =>
          s.pixelPaint !== undefined ||
          s.points.some((p) => typeof p.vectorAnchor === 'string' && p.vectorAnchor.length > 0),
      ),
  );
}

function hasV4Fields(project: GuratProject): boolean {
  return Boolean(
    project.measurement !== undefined ||
      (project.annotations && project.annotations.length > 0) ||
      project.drawingGuides !== undefined ||
      (project.stencils && project.stencils.length > 0) ||
      (project.volumes && project.volumes.length > 0) ||
      (project.assetDefinitions && project.assetDefinitions.length > 0) ||
      (project.assetInstances && project.assetInstances.length > 0) ||
      (project.storyboardShots && project.storyboardShots.length > 0) ||
      (project.audioMarkers && project.audioMarkers.length > 0),
  );
}

/** Deep-clones pure JSON-compatible GuratProject data. */
export function cloneProjectData(project: GuratProject): GuratProject {
  if (typeof structuredClone === 'function') {
    return structuredClone(project);
  }
  return JSON.parse(JSON.stringify(project)) as GuratProject;
}

/**
 * Validates and parses a GuratProject JSON string headlessly without pulling runtime dependencies.
 */
export function parseHeadlessProjectJson(
  rawJson: string,
): { ok: true; project: GuratProject } | { ok: false; error: string } {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Project JSON is empty.' };
  }
  if (utf8ByteLength(rawJson) > MAX_HEADLESS_SERIALIZED_BYTES) {
    return {
      ok: false,
      error: `Project exceeds maximum headless size of ${MAX_HEADLESS_SERIALIZED_BYTES} bytes.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON: ${err instanceof Error ? err.message : 'syntax error'}`,
    };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, error: 'Project root must be a JSON object.' };
  }
  if (hasUnsafeKey(parsed)) {
    return { ok: false, error: 'Project contains disallowed object key.' };
  }
  if (parsed.app !== 'gurat') {
    return { ok: false, error: 'Unrecognized project format: expected app "gurat".' };
  }
  if (
    parsed.schemaVersion !== 1 &&
    parsed.schemaVersion !== 2 &&
    parsed.schemaVersion !== 3 &&
    parsed.schemaVersion !== 4 &&
    parsed.schemaVersion !== 5
  ) {
    return {
      ok: false,
      error: `Unsupported schemaVersion: ${String(parsed.schemaVersion)}. Expected 1 through 5.`,
    };
  }
  if (!isNonEmptyString(parsed.id)) {
    return { ok: false, error: 'Project is missing required field "id".' };
  }
  if (!Array.isArray(parsed.groups) || !Array.isArray(parsed.guides) || !Array.isArray(parsed.strokes)) {
    return { ok: false, error: 'Project must contain arrays "groups", "guides", and "strokes".' };
  }

  const optionalArrayFields = [
    'canvases',
    'fills',
    'bookmarks',
    'lights',
    'customBrushes',
    'referenceSwatches',
    'annotations',
    'stencils',
    'volumes',
    'assetDefinitions',
    'assetInstances',
    'storyboardShots',
    'audioMarkers',
  ] as const;
  for (const field of optionalArrayFields) {
    if (parsed[field] !== undefined && !Array.isArray(parsed[field])) {
      return { ok: false, error: `Invalid field "${field}": expected an array.` };
    }
  }

  for (let i = 0; i < parsed.groups.length; i++) {
    const g = parsed.groups[i];
    if (!isPlainObject(g) || !isNonEmptyString(g.id)) {
      return { ok: false, error: `Invalid group entry at index ${i}.` };
    }
  }

  for (let i = 0; i < parsed.guides.length; i++) {
    const g = parsed.guides[i];
    if (!isPlainObject(g) || !isNonEmptyString(g.id)) {
      return { ok: false, error: `Invalid guide entry at index ${i}.` };
    }
    if (typeof g.type !== 'string' || !VALID_GUIDE_TYPES.has(g.type)) {
      return { ok: false, error: `Guide "${g.id}" has unsupported type "${String(g.type)}".` };
    }
    if (
      (g.position !== undefined && !isValidVec3(g.position)) ||
      (g.rotation !== undefined && !isValidVec3(g.rotation)) ||
      (g.scale !== undefined && !isValidVec3(g.scale))
    ) {
      return { ok: false, error: `Guide "${g.id}" has invalid transform vector.` };
    }
  }

  for (let i = 0; i < parsed.strokes.length; i++) {
    const s = parsed.strokes[i];
    if (!isPlainObject(s) || !isNonEmptyString(s.id) || !Array.isArray(s.points)) {
      return { ok: false, error: `Invalid stroke entry at index ${i}.` };
    }
    if (s.pixelPaint !== undefined && !isValidPixelPaintRecord(s.pixelPaint)) {
      return { ok: false, error: `Invalid pixelPaint on stroke "${s.id}".` };
    }
    for (let p = 0; p < s.points.length; p++) {
      const pt = s.points[p];
      if (!isPlainObject(pt) || !isValidVec3(pt.position)) {
        return { ok: false, error: `Stroke "${s.id}" point ${p} has invalid position.` };
      }
      if (pt.normal !== undefined && !isValidVec3(pt.normal)) {
        return { ok: false, error: `Stroke "${s.id}" point ${p} has invalid normal.` };
      }
      if (pt.pressure !== undefined && !isFiniteNumber(pt.pressure)) {
        return { ok: false, error: `Stroke "${s.id}" point ${p} has invalid pressure.` };
      }
      if (pt.tilt !== undefined && !isValidVec2(pt.tilt)) {
        return { ok: false, error: `Stroke "${s.id}" point ${p} has invalid tilt.` };
      }
      if (pt.t !== undefined && !isFiniteNumber(pt.t)) {
        return { ok: false, error: `Stroke "${s.id}" point ${p} has invalid t.` };
      }
    }
  }

  const fillsRaw = Array.isArray(parsed.fills) ? parsed.fills : [];
  for (let i = 0; i < fillsRaw.length; i++) {
    const f = fillsRaw[i];
    if (!isPlainObject(f) || !isNonEmptyString(f.id) || !Array.isArray(f.contour)) {
      return { ok: false, error: `Invalid fill entry at index ${i}.` };
    }
    if (!f.contour.every((pt) => isValidVec2(pt))) {
      return { ok: false, error: `Fill "${f.id}" contour must contain finite [x, y] tuples.` };
    }
    if (
      (f.planeOrigin !== undefined && !isValidVec3(f.planeOrigin)) ||
      (f.planeNormal !== undefined && !isValidVec3(f.planeNormal)) ||
      (f.planeTangent !== undefined && !isValidVec3(f.planeTangent))
    ) {
      return { ok: false, error: `Fill "${f.id}" has invalid plane vector.` };
    }
    if (f.holes !== undefined) {
      if (
        !Array.isArray(f.holes) ||
        !f.holes.every((ring) => Array.isArray(ring) && ring.every((pt) => isValidVec2(pt)))
      ) {
        return { ok: false, error: `Fill "${f.id}" has invalid holes.` };
      }
    }
  }

  const lightsRaw = Array.isArray(parsed.lights) ? parsed.lights : [];
  for (let i = 0; i < lightsRaw.length; i++) {
    const l = lightsRaw[i];
    if (!isPlainObject(l) || !isNonEmptyString(l.id)) {
      return { ok: false, error: `Invalid light entry at index ${i}.` };
    }
    if (typeof l.kind !== 'string' || !VALID_LIGHT_KINDS.has(l.kind)) {
      return { ok: false, error: `Light "${l.id}" has unsupported kind "${String(l.kind)}".` };
    }
    if (!isValidVec3(l.position) || (l.target !== undefined && !isValidVec3(l.target))) {
      return { ok: false, error: `Light "${l.id}" has invalid position or target vector.` };
    }
  }

  const bookmarksRaw = Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [];
  for (let i = 0; i < bookmarksRaw.length; i++) {
    const b = bookmarksRaw[i];
    if (!isPlainObject(b) || !isNonEmptyString(b.id) || !isPlainObject(b.camera)) {
      return { ok: false, error: `Invalid bookmark entry at index ${i}.` };
    }
    if (b.camera.target !== undefined && !isValidVec3(b.camera.target)) {
      return { ok: false, error: `Bookmark "${b.id}" has invalid camera target.` };
    }
    if (
      (b.camera.distance !== undefined &&
        (!isFiniteNumber(b.camera.distance) || b.camera.distance <= 0)) ||
      (b.camera.fov !== undefined && (!isFiniteNumber(b.camera.fov) || b.camera.fov <= 0))
    ) {
      return { ok: false, error: `Bookmark "${b.id}" has invalid camera distance or fov.` };
    }
  }

  const defaults = createDefaultProject(
    parsed.id,
    typeof parsed.name === 'string' && parsed.name.trim().length > 0 ? parsed.name : 'Untitled Sketch',
  );

  const canvasesRaw = Array.isArray(parsed.canvases) ? parsed.canvases : [];
  for (let i = 0; i < canvasesRaw.length; i++) {
    const c = canvasesRaw[i];
    if (!isPlainObject(c) || !isNonEmptyString(c.id) || !Array.isArray(c.layers)) {
      return { ok: false, error: `Invalid canvas entry at index ${i}.` };
    }
    for (const l of c.layers) {
      if (!isPlainObject(l) || !isNonEmptyString(l.id)) {
        return { ok: false, error: `Invalid layer entry in canvas "${c.id}".` };
      }
      if (l.planePaint !== undefined && !validPlanePaint(l.planePaint)) {
        return { ok: false, error: `Invalid planePaint on layer "${l.id}".` };
      }
    }
  }

  let comic: ComicDocument | undefined;
  if (parsed.comic !== undefined) {
    const unpacked = unpackComicFromStorage(parsed.comic);
    if (!unpacked) {
      return { ok: false, error: 'Invalid comic data or missing image assets.' };
    }
    comic = unpacked;
  }

  const rawEnv = isPlainObject(parsed.environment) ? parsed.environment : {};
  const rawMirror = isPlainObject(parsed.mirror) ? parsed.mirror : {};
  const rawCam = isPlainObject(parsed.camera) ? parsed.camera : {};
  const rawRadial = isPlainObject(parsed.radialSymmetry) ? parsed.radialSymmetry : undefined;

  const project: GuratProject = {
    ...(parsed as unknown as GuratProject),
    schemaVersion:
      parsed.schemaVersion === 5
        ? 5
        : parsed.schemaVersion === 4
          ? 4
          : 3,
    app: 'gurat',
    id: parsed.id,
    name: defaults.name,
    updatedAt: isFiniteNumber(parsed.updatedAt) ? Math.round(parsed.updatedAt) : defaults.updatedAt,
    activeGroupId: isNonEmptyString(parsed.activeGroupId)
      ? parsed.activeGroupId
      : defaults.activeGroupId,
    activeGuideId: typeof parsed.activeGuideId === 'string' ? parsed.activeGuideId : null,
    activeCanvasId: typeof parsed.activeCanvasId === 'string' ? parsed.activeCanvasId : null,
    defaultPlaneMode:
      typeof parsed.defaultPlaneMode === 'string' && VALID_DEFAULT_PLANE_MODES.has(parsed.defaultPlaneMode)
        ? (parsed.defaultPlaneMode as GuratProject['defaultPlaneMode'])
        : defaults.defaultPlaneMode,
    guideLock: typeof parsed.guideLock === 'boolean' ? parsed.guideLock : false,
    isolateGuide: typeof parsed.isolateGuide === 'boolean' ? parsed.isolateGuide : false,
    camera: {
      target:
        Array.isArray(rawCam.target) && rawCam.target.length === 3 && rawCam.target.every(isFiniteNumber)
          ? (rawCam.target as Vec3)
          : defaults.camera.target,
      azimuth: isFiniteNumber(rawCam.azimuth) ? rawCam.azimuth : defaults.camera.azimuth,
      polar: isFiniteNumber(rawCam.polar) ? rawCam.polar : defaults.camera.polar,
      distance:
        isFiniteNumber(rawCam.distance) && rawCam.distance > 0
          ? rawCam.distance
          : defaults.camera.distance,
      fov: isFiniteNumber(rawCam.fov) && rawCam.fov > 0 ? rawCam.fov : defaults.camera.fov,
    },
    environment: {
      ...defaults.environment,
      ...(rawEnv as Partial<GuratProject['environment']>),
      sunMode:
        typeof rawEnv.sunMode === 'string' && VALID_SUN_MODES.has(rawEnv.sunMode)
          ? (rawEnv.sunMode as GuratProject['environment']['sunMode'])
          : defaults.environment.sunMode,
      surfaceTexture:
        typeof rawEnv.surfaceTexture === 'string' && VALID_SURFACE_TEXTURES.has(rawEnv.surfaceTexture)
          ? (rawEnv.surfaceTexture as GuratProject['environment']['surfaceTexture'])
          : defaults.environment.surfaceTexture,
      pixelateSize: isFiniteNumber(rawEnv.pixelateSize)
        ? Math.round(clamp(rawEnv.pixelateSize, 2, 16))
        : defaults.environment.pixelateSize,
    },
    mirror: {
      enabled: typeof rawMirror.enabled === 'boolean' ? rawMirror.enabled : false,
      axis:
        typeof rawMirror.axis === 'string' && VALID_MIRROR_AXES.has(rawMirror.axis)
          ? (rawMirror.axis as GuratProject['mirror']['axis'])
          : 'x',
      position:
        Array.isArray(rawMirror.position) &&
        rawMirror.position.length === 3 &&
        rawMirror.position.every(isFiniteNumber)
          ? (rawMirror.position as Vec3)
          : [0, 0, 0],
      rotation:
        Array.isArray(rawMirror.rotation) &&
        rawMirror.rotation.length === 3 &&
        rawMirror.rotation.every(isFiniteNumber)
          ? (rawMirror.rotation as Vec3)
          : [0, 0, 0],
    },
    canvases: canvasesRaw as CanvasPlaneData[],
    fills: Array.isArray(parsed.fills) ? (parsed.fills as FillPolygonData[]) : [],
    bookmarks: Array.isArray(parsed.bookmarks) ? (parsed.bookmarks as GuratProject['bookmarks']) : [],
    lights: Array.isArray(parsed.lights) ? (parsed.lights as GuratProject['lights']) : [],
    ...(rawRadial
      ? {
          radialSymmetry: {
            enabled: Boolean(rawRadial.enabled),
            axis:
              typeof rawRadial.axis === 'string' && VALID_MIRROR_AXES.has(rawRadial.axis)
                ? (rawRadial.axis as 'x' | 'y' | 'z')
                : 'y',
            count: isFiniteNumber(rawRadial.count) ? Math.round(clamp(rawRadial.count, 3, 16)) : 6,
            origin:
              Array.isArray(rawRadial.origin) &&
              rawRadial.origin.length === 3 &&
              rawRadial.origin.every(isFiniteNumber)
                ? (rawRadial.origin as Vec3)
                : [0, 0, 0],
          },
        }
      : {}),
    ...(comic ? { comic } : {}),
  };

  if (parsed.comic === undefined) {
    delete project.comic;
  }

  return { ok: true, project };
}

/**
 * Serializes a GuratProject headlessly into canonical Gurat v3/v4/v5 JSON compatible with GuratSerializer.
 */
export function serializeHeadlessProject(
  project: GuratProject,
): { ok: true; json: string; byteLength: number } | { ok: false; error: string } {
  const schemaVersion: 3 | 4 | 5 = hasV5Fields(project)
    ? 5
    : hasV4Fields(project)
      ? 4
      : 3;

  const normalized: GuratProject = {
    ...project,
    app: 'gurat',
    schemaVersion,
    updatedAt: isFiniteNumber(project.updatedAt) ? Math.round(project.updatedAt) : Date.now(),
    canvases: project.canvases ?? [],
    fills: project.fills ?? [],
    bookmarks: project.bookmarks ?? [],
    lights: project.lights ?? [],
    environment: {
      ...project.environment,
      pixelateSize: Math.round(clamp(project.environment.pixelateSize, 2, 16)),
      bloomStrength: Math.max(0, project.environment.bloomStrength),
      paperGrainIntensity: clamp(project.environment.paperGrainIntensity, 0, 1),
    },
    ...(project.radialSymmetry
      ? {
          radialSymmetry: {
            ...project.radialSymmetry,
            count: Math.round(clamp(project.radialSymmetry.count, 3, 16)),
          },
        }
      : {}),
  };

  const payload: Record<string, unknown> = { ...normalized };
  if (project.comic) {
    payload.comic = packComicForStorage(project.comic);
  } else {
    delete payload.comic;
  }

  let json: string;
  try {
    json = JSON.stringify(payload);
  } catch (err) {
    return {
      ok: false,
      error: `Failed to serialize project: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }

  const byteLength = utf8ByteLength(json);
  if (byteLength > MAX_HEADLESS_SERIALIZED_BYTES) {
    return {
      ok: false,
      error: `Serialized project is ${byteLength} bytes, exceeding headless limit of ${MAX_HEADLESS_SERIALIZED_BYTES} bytes.`,
    };
  }

  return { ok: true, json, byteLength };
}

function makeWallCanvas(opts: {
  id: string;
  name: string;
  position: Vec3;
  rotation: Vec3;
  width: number;
  height: number;
  isPortalFrame?: boolean;
}): CanvasPlaneData {
  const layerId = `${opts.id}-layer-1`;
  const canvas: CanvasPlaneData = {
    id: opts.id,
    name: opts.name,
    visible: true,
    locked: false,
    position: opts.position,
    rotation: opts.rotation,
    scale: [1, 1, 1],
    width: opts.width,
    height: opts.height,
    clipToBounds: false,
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
  if (opts.isPortalFrame) {
    canvas.isPortalFrame = true;
  }
  return canvas;
}

function buildPortalFrameArtwork(opts: {
  canvasId: string;
  layerId: string;
  groupId: string;
  backgroundColor: string;
  borderColor: string;
  outerSize: number;
  holeSize: number;
  fillId: string;
  borderStrokeId: string;
}): { fill: FillPolygonData; borderStroke: StrokeData } {
  const outerHalf = opts.outerSize * 0.5;
  const holeHalf = opts.holeSize * 0.5;

  const fill: FillPolygonData = {
    id: opts.fillId,
    groupId: opts.groupId,
    guideId: null,
    canvasId: opts.canvasId,
    canvasLayerId: opts.layerId,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 0, 1],
    planeTangent: [1, 0, 0],
    contour: [
      [-outerHalf, -outerHalf],
      [outerHalf, -outerHalf],
      [outerHalf, outerHalf],
      [-outerHalf, outerHalf],
    ],
    holes: [
      [
        [-holeHalf, -holeHalf],
        [-holeHalf, holeHalf],
        [holeHalf, holeHalf],
        [holeHalf, -holeHalf],
      ],
    ],
    material: {
      ...createDefaultMaterial(),
      color: opts.backgroundColor,
      opacity: 1,
      mode: 'shadeless',
    },
  };

  const corners: ReadonlyArray<[number, number]> = [
    [-holeHalf, -holeHalf],
    [holeHalf, -holeHalf],
    [holeHalf, holeHalf],
    [-holeHalf, holeHalf],
  ];
  const segmentsPerEdge = 5;
  const totalSegments = corners.length * segmentsPerEdge;
  const points: StrokePoint[] = [];

  for (let edgeIdx = 0; edgeIdx < corners.length; edgeIdx++) {
    const start = corners[edgeIdx];
    const end = corners[(edgeIdx + 1) % corners.length];
    const ex = end[0] - start[0];
    const ey = end[1] - start[1];
    const edgeLen = Math.hypot(ex, ey) || 1;
    const outX = ey / edgeLen;
    const outY = -ex / edgeLen;

    for (let seg = 0; seg < segmentsPerEdge; seg++) {
      const f = seg / segmentsPerEdge;
      const globalIdx = edgeIdx * segmentsPerEdge + seg;
      const wobble =
        Math.sin(f * Math.PI) * Math.sin(globalIdx * 1.7 + edgeIdx * 0.9) * 0.006;
      points.push({
        position: [start[0] + ex * f + outX * wobble, start[1] + ey * f + outY * wobble, 0],
        normal: [0, 0, 1],
        pressure: 0.88 + 0.1 * Math.abs(Math.sin(globalIdx * 0.85)),
        tilt: [0, 0],
        t: globalIdx / totalSegments,
      });
    }
  }
  points.push({
    position: [corners[0][0], corners[0][1], 0],
    normal: [0, 0, 1],
    pressure: points[0].pressure,
    tilt: [0, 0],
    t: 1,
  });

  const borderStroke: StrokeData = {
    id: opts.borderStrokeId,
    groupId: opts.groupId,
    guideId: null,
    canvasId: opts.canvasId,
    canvasLayerId: opts.layerId,
    brushId: 'technical-pen',
    size: 0.032,
    material: {
      ...createDefaultMaterial(),
      color: opts.borderColor,
      opacity: 1,
      mode: 'shadeless',
    },
    points,
  };

  return { fill, borderStroke };
}

/**
 * Pure zero-WebGL template creator supporting all 6 Gurat starter templates.
 */
export function createHeadlessProjectFromTemplate(
  id: string,
  name: string,
  templateId?: string,
): GuratProject {
  const project = createDefaultProject(id, name);

  switch (templateId) {
    case 'sketchbook-studio':
      project.defaultPlaneMode = 'view';
      project.environment = {
        ...project.environment,
        presetId: 'warm-sketch',
        backgroundColor: '#f4efe6',
        gridOpacity: 0.32,
        lightAzimuth: Math.PI / 5,
        lightElevation: (Math.PI * 5) / 14,
        surfaceTexture: 'sketchbook',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.24,
      };
      return project;

    case 'isometric-room':
      project.defaultPlaneMode = 'view';
      project.activeCanvasId = null;
      project.environment = {
        ...project.environment,
        presetId: 'soft-mist',
        backgroundColor: '#e8edf2',
        gridOpacity: 0.3,
        lightAzimuth: Math.PI / 3,
        lightElevation: Math.PI / 3,
        surfaceTexture: 'dot-grid',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.22,
      };
      project.camera = {
        target: [0, 1.5, 0],
        azimuth: Math.PI / 4,
        polar: Math.PI / 3,
        distance: 11,
        fov: project.camera.fov,
      };
      project.canvases = [
        makeWallCanvas({
          id: 'canvas-1',
          name: 'Back Wall',
          position: [0, 2, -2.5],
          rotation: [0, 0, 0],
          width: 5,
          height: 4,
        }),
        makeWallCanvas({
          id: 'canvas-2',
          name: 'Left Wall',
          position: [-2.5, 2, 0],
          rotation: [0, Math.PI / 2, 0],
          width: 5,
          height: 4,
        }),
      ];
      return project;

    case 'shadow-box-stage': {
      project.defaultPlaneMode = 'view';
      project.activeCanvasId = null;
      project.environment = {
        ...project.environment,
        presetId: 'dark-slate',
        backgroundColor: '#1e2430',
        gridOpacity: 0.28,
        surfaceTexture: 'watercolor',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.18,
        bloomEnabled: true,
        bloomStrength: 0.65,
      };
      project.camera = {
        target: [0, 1.6, 0],
        azimuth: 0.24,
        polar: 1.42,
        distance: 8.5,
        fov: project.camera.fov,
      };

      const portal = makeWallCanvas({
        id: 'canvas-1',
        name: 'Portal Frame',
        position: [0, 1.6, 1.2],
        rotation: [0, 0, 0],
        width: 3.2,
        height: 3.2,
        isPortalFrame: true,
      });
      const backdrop = makeWallCanvas({
        id: 'canvas-2',
        name: 'Backdrop',
        position: [0, 1.6, -1.5],
        rotation: [0, 0, 0],
        width: 4,
        height: 3.2,
      });
      const artwork = buildPortalFrameArtwork({
        canvasId: portal.id,
        layerId: portal.activeLayerId,
        groupId: project.activeGroupId,
        backgroundColor: '#1e2430',
        borderColor: '#64748b',
        outerSize: 3.2,
        holeSize: 2.0,
        fillId: 'fill-portal-1',
        borderStrokeId: 'stroke-portal-1',
      });

      project.canvases = [portal, backdrop];
      project.fills = [artwork.fill];
      project.strokes = [artwork.borderStroke];
      project.lights = [
        {
          id: 'light-1',
          name: 'Warm Stage Light',
          kind: 'point',
          visible: true,
          position: [0, 2.8, 0.2],
          color: '#ffd28a',
          intensity: 3.2,
          distance: 10,
          castGroundPool: true,
        },
      ];
      return project;
    }

    case 'cafe-4x6': {
      project.defaultPlaneMode = 'ground';
      project.environment = {
        ...project.environment,
        presetId: 'paper-white',
        backgroundColor: '#f8fafc',
        surfaceTexture: 'blueprint',
        paperGrainEnabled: true,
        paperGrainIntensity: 0.12,
      };
      project.measurement = {
        calibrated: true,
        metersPerWorldUnit: 0.5,
        displayUnit: 'm',
        referenceOrigin: [0, 0, 0],
      };
      const floorPlan = makeWallCanvas({
        id: 'canvas-floor-4x6',
        name: 'Denah 4x6 m',
        position: [0, 0, 0],
        rotation: [-Math.PI / 2, 0, 0],
        width: 8,
        height: 12,
      });
      project.canvases = [floorPlan];
      project.activeCanvasId = floorPlan.id;
      project.camera = {
        target: [0, 0, 0],
        azimuth: 0,
        polar: 0.08,
        distance: 15,
        fov: project.camera.fov,
      };
      return project;
    }

    case 'gurat-mascot-3d':
      return applyGuratMascotArtwork(project);

    case 'blank-3d':
    default:
      return project;
  }
}
