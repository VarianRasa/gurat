import { hasActiveCreatorEntitlement } from './auth.ts';
import {
  MAX_BRUSH_JSON_BYTES,
  sanitizeText,
  utf8ByteLength,
} from './security.ts';
import {
  toIsoFromUnixSec,
  type AccessLevel,
  type D1Database,
  type PagesEnv,
  type R2Bucket,
} from './types.ts';

export interface ArtworkJoinedRow {
  id: string;
  author_id: string;
  author_username: string;
  author_display_name: string;
  author_avatar_url: string | null;
  title: string;
  description: string;
  tags_json: string;
  access_level: AccessLevel;
  preview_r2_key: string | null;
  thumbnail_r2_key: string;
  project_r2_key: string;
  stroke_count: number;
  downloads_count: number;
  likes_count: number;
  created_at: number;
  updated_at: number;
}

export interface BrushJoinedRow {
  id: string;
  author_id: string;
  author_username: string;
  author_display_name: string;
  author_avatar_url: string | null;
  name: string;
  category: string;
  description: string;
  access_level: AccessLevel;
  preview_r2_key: string | null;
  thumbnail_r2_key: string | null;
  downloads_count: number;
  likes_count: number;
  created_at: number;
  updated_at: number;
}

export const VALID_BRUSH_CATEGORIES = new Set([
  'sketch',
  'ink',
  'paint',
  'marker',
  'sculpt',
  'nature',
  'pattern',
  'custom',
  'graphic',
]);

export const SAFE_CUSTOM_TIP_DATA_URL = /^data:image\/(png|webp);base64,[A-Za-z0-9+/=]+$/i;
export const MAX_CUSTOM_TIP_DATA_URL_LENGTH = 360_000;

export function parseAccessLevel(raw: unknown): AccessLevel | null {
  if (raw === 'free' || raw === 'subscribers') return raw;
  return null;
}

export function sanitizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const tag = sanitizeText(item, 32).toLowerCase().replace(/[^a-z0-9 _-]+/g, '').trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 10) break;
  }
  return out;
}

export function parseTagsJson(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return sanitizeTags(parsed);
  } catch {
    return [];
  }
}

export function parsePagination(url: URL): { limit: number; offset: number } {
  const rawLimit = Number(url.searchParams.get('limit') ?? 24);
  const rawOffset = Number(url.searchParams.get('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(60, Math.floor(rawLimit))) : 24;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.floor(rawOffset)) : 0;
  return { limit, offset };
}

export async function getLikedIdSet(
  db: D1Database,
  userId: string | null,
  targetType: 'artwork' | 'brush',
  targetIds: string[],
): Promise<Set<string>> {
  const set = new Set<string>();
  if (!userId || targetIds.length === 0) return set;
  const placeholders = targetIds.map(() => '?').join(', ');
  const res = await db
    .prepare(
      `SELECT target_id FROM community_likes
       WHERE user_id = ? AND target_type = ? AND target_id IN (${placeholders})`,
    )
    .bind(userId, targetType, ...targetIds)
    .all<{ target_id: string }>();
  for (const row of res.results) {
    set.add(row.target_id);
  }
  return set;
}

export async function getEntitlementMap(
  db: D1Database,
  env: PagesEnv,
  viewerId: string | null,
  authorIds: string[],
): Promise<Map<string, boolean>> {
  const map = new Map<string, boolean>();
  if (!viewerId) return map;
  const unique = Array.from(new Set(authorIds));
  await Promise.all(
    unique.map(async (authorId) => {
      const ok = await hasActiveCreatorEntitlement(db, env, viewerId, authorId);
      map.set(authorId, ok);
    }),
  );
  return map;
}

export function serializeArtwork(
  row: ArtworkJoinedRow,
  isUnlocked: boolean,
  likedByMe: boolean,
) {
  return {
    id: row.id,
    authorId: row.author_id,
    author: {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    },
    title: row.title,
    description: row.description,
    tags: parseTagsJson(row.tags_json),
    accessLevel: row.access_level,
    isUnlocked,
    previewUrl: row.preview_r2_key ? `/api/community/artworks/${row.id}/preview` : null,
    thumbnailUrl: isUnlocked ? `/api/community/artworks/${row.id}/thumbnail` : null,
    downloadUrl: isUnlocked ? `/api/community/artworks/${row.id}/download` : null,
    strokeCount: row.stroke_count,
    downloadsCount: row.downloads_count,
    likesCount: row.likes_count,
    likedByMe,
    createdAt: toIsoFromUnixSec(row.created_at),
    updatedAt: toIsoFromUnixSec(row.updated_at),
  };
}

export function serializeBrush(
  row: BrushJoinedRow,
  isUnlocked: boolean,
  likedByMe: boolean,
) {
  return {
    id: row.id,
    authorId: row.author_id,
    author: {
      id: row.author_id,
      username: row.author_username,
      displayName: row.author_display_name,
      avatarUrl: row.author_avatar_url,
    },
    name: row.name,
    category: row.category,
    description: row.description,
    accessLevel: row.access_level,
    isUnlocked,
    previewUrl: row.preview_r2_key ? `/api/community/brushes/${row.id}/preview` : null,
    downloadUrl: isUnlocked ? `/api/community/brushes/${row.id}/download` : null,
    downloadsCount: row.downloads_count,
    likesCount: row.likes_count,
    likedByMe,
    createdAt: toIsoFromUnixSec(row.created_at),
    updatedAt: toIsoFromUnixSec(row.updated_at),
  };
}

export async function deleteR2KeysSafe(
  bucket: R2Bucket | undefined,
  keys: Array<string | null | undefined>,
): Promise<void> {
  if (!bucket) return;
  const unique = Array.from(new Set(keys.filter((k): k is string => typeof k === 'string' && k.length > 0)));
  for (const key of unique) {
    try {
      await bucket.delete(key);
    } catch {
      // Best-effort cleanup; avoid leaving the request stuck on already-deleted objects.
    }
  }
}

export function validateBrushPayloadJson(
  rawJson: unknown,
): { ok: true; serialized: string } | { ok: false; error: string; status: 400 | 403 } {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Brush JSON payload is required.', status: 400 };
  }
  if (utf8ByteLength(rawJson) > MAX_BRUSH_JSON_BYTES) {
    return { ok: false, error: 'Brush JSON exceeds 512 KB limit.', status: 400 };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Brush payload is not valid JSON.', status: 400 };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'Brush payload must be a JSON object.', status: 400 };
  }
  const obj = parsed as Record<string, unknown>;
  const brushCandidate =
    obj.app === 'gurat-brush' && obj.schemaVersion === 1 && typeof obj.brush === 'object' && obj.brush !== null
      ? (obj.brush as Record<string, unknown>)
      : obj;

  if (typeof brushCandidate.id !== 'string' || brushCandidate.id.trim().length === 0) {
    return { ok: false, error: 'Brush JSON is missing a valid "id".', status: 400 };
  }
  if (typeof brushCandidate.name !== 'string' || brushCandidate.name.trim().length === 0) {
    return { ok: false, error: 'Brush JSON is missing a valid "name".', status: 400 };
  }
  if (typeof brushCandidate.category !== 'string' || !VALID_BRUSH_CATEGORIES.has(brushCandidate.category)) {
    return { ok: false, error: 'Brush JSON has an unsupported category.', status: 400 };
  }
  if (brushCandidate.lockedSource === true) {
    return {
      ok: false,
      error: 'Subscriber-only community brushes cannot be republished.',
      status: 403,
    };
  }
  if (
    brushCandidate.customTipDataUrl !== undefined &&
    brushCandidate.customTipDataUrl !== null &&
    brushCandidate.customTipDataUrl !== ''
  ) {
    if (
      typeof brushCandidate.customTipDataUrl !== 'string' ||
      brushCandidate.customTipDataUrl.length > MAX_CUSTOM_TIP_DATA_URL_LENGTH ||
      !SAFE_CUSTOM_TIP_DATA_URL.test(brushCandidate.customTipDataUrl)
    ) {
      return {
        ok: false,
        error: 'Invalid custom tip image data URL (expected PNG or WebP under 360 KB).',
        status: 400,
      };
    }
  }

  const envelope =
    obj.app === 'gurat-brush' && obj.schemaVersion === 1
      ? obj
      : { schemaVersion: 1, app: 'gurat-brush', brush: brushCandidate };

  const serialized = JSON.stringify(envelope);
  if (utf8ByteLength(serialized) > MAX_BRUSH_JSON_BYTES) {
    return { ok: false, error: 'Brush JSON exceeds 512 KB limit.', status: 400 };
  }
  return { ok: true, serialized };
}

const FORBIDDEN_PRIVATE_PROJECT_KEYS = new Set([
  'privateWorkspace',
  'revisions',
  'materialCards',
  'studioPages',
  'clientNotes',
  'versions',
]);

export function validateProjectPayloadJson(
  rawJson: unknown,
  maxBytes: number,
): { ok: true; serialized: string; strokeCount: number } | { ok: false; error: string } {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, error: 'Project JSON payload is required.' };
  }
  if (utf8ByteLength(rawJson) > maxBytes) {
    return { ok: false, error: 'Artwork project JSON exceeds 10 MB limit.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: 'Artwork project payload is not valid JSON.' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, error: 'Artwork project payload must be a JSON object.' };
  }
  const obj = parsed as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_PRIVATE_PROJECT_KEYS.has(key)) {
      return {
        ok: false,
        error: `Private studio field "${key}" is not allowed in public artwork payloads.`,
      };
    }
  }
  if (
    obj.schemaVersion !== undefined &&
    obj.schemaVersion !== 1 &&
    obj.schemaVersion !== 2 &&
    obj.schemaVersion !== 3 &&
    obj.schemaVersion !== 4
  ) {
    return { ok: false, error: 'Unsupported .gurat schemaVersion.' };
  }
  if (!Array.isArray(obj.strokes) && typeof obj.version !== 'number') {
    return { ok: false, error: 'Invalid .gurat project format.' };
  }
  const strokeCount = Array.isArray(obj.strokes) ? Math.max(0, obj.strokes.length) : 0;
  return { ok: true, serialized: rawJson, strokeCount };
}
