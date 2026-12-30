import { getSessionUser, hasActiveCreatorEntitlement } from '../../../_lib/auth.ts';
import {
  deleteR2KeysSafe,
  getLikedIdSet,
  parseAccessLevel,
  serializeArtwork,
  type ArtworkJoinedRow,
} from '../../../_lib/community.ts';
import {
  decodeBase64DataUrlToBytes,
  errorResponse,
  getParamString,
  jsonResponse,
  MAX_IMAGE_BYTES,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
} from '../../../_lib/security.ts';
import type { PagesContext } from '../../../_lib/types.ts';

async function loadArtwork(db: NonNullable<PagesContext['env']['DB']>, id: string) {
  return db
    .prepare(
      `SELECT a.id, a.author_id, u.username AS author_username,
              u.display_name AS author_display_name, u.avatar_url AS author_avatar_url,
              a.title, a.description, a.tags_json, a.access_level,
              a.preview_r2_key, a.thumbnail_r2_key, a.project_r2_key,
              a.stroke_count, a.downloads_count, a.likes_count,
              a.created_at, a.updated_at
       FROM community_artworks a
       INNER JOIN users u ON u.id = a.author_id
       WHERE a.id = ?`,
    )
    .bind(id)
    .first<ArtworkJoinedRow>();
}

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);
  const id = getParamString(params.id);
  const row = await loadArtwork(env.DB, id);
  if (!row) return errorResponse('Artwork not found.', 404);

  const viewer = await getSessionUser(request, env);
  const isUnlocked =
    row.access_level === 'free' ||
    (await hasActiveCreatorEntitlement(env.DB, env, viewer?.id ?? null, row.author_id));
  const likedSet = await getLikedIdSet(env.DB, viewer?.id ?? null, 'artwork', [row.id]);

  return jsonResponse({ artwork: serializeArtwork(row, isUnlocked, likedSet.has(row.id)) });
}

export async function onRequestPatch({ request, env, params }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const id = getParamString(params.id);
  const row = await loadArtwork(env.DB, id);
  if (!row) return errorResponse('Artwork not found.', 404);
  if (row.author_id !== user.id && user.role !== 'admin') {
    return errorResponse('Forbidden.', 403);
  }

  const body = await readJsonBody<{
    title?: unknown;
    description?: unknown;
    accessLevel?: unknown;
    previewDataUrl?: unknown;
  }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const title = body.title !== undefined ? sanitizeText(body.title, 120) : row.title;
  if (!title) return errorResponse('Title cannot be empty.', 400);
  const description =
    body.description !== undefined ? sanitizeText(body.description, 2000) : row.description;
  const accessLevel =
    body.accessLevel !== undefined ? parseAccessLevel(body.accessLevel) : row.access_level;
  if (!accessLevel) {
    return errorResponse('Invalid accessLevel. Expected "free" or "subscribers".', 400);
  }

  let newPreview = null as ReturnType<typeof decodeBase64DataUrlToBytes>;
  if (body.previewDataUrl !== undefined && body.previewDataUrl !== null && body.previewDataUrl !== '') {
    newPreview = decodeBase64DataUrlToBytes(body.previewDataUrl, MAX_IMAGE_BYTES);
    if (!newPreview) {
      return errorResponse('Invalid teaser preview image (expected PNG, JPEG, or WebP under 2 MB).', 400);
    }
    if (!env.ASSETS_BUCKET) {
      return errorResponse('Object storage is not configured for artwork preview images.', 503);
    }
  }

  const transitioningToSubscribers =
    row.access_level === 'free' && accessLevel === 'subscribers';
  let nextPreviewKey = row.preview_r2_key;
  const keysToDelete: Array<string | null | undefined> = [];

  if (newPreview && env.ASSETS_BUCKET) {
    nextPreviewKey = `artworks/${id}/preview.${newPreview.ext}`;
    await env.ASSETS_BUCKET.put(nextPreviewKey, newPreview.bytes, {
      httpMetadata: { contentType: newPreview.contentType },
    });
    if (
      row.preview_r2_key &&
      row.preview_r2_key !== row.thumbnail_r2_key &&
      row.preview_r2_key !== nextPreviewKey
    ) {
      keysToDelete.push(row.preview_r2_key);
    }
  } else if (transitioningToSubscribers) {
    // Always clear any prior public preview when switching free -> subscribers without a new blurred teaser.
    if (row.preview_r2_key && row.preview_r2_key !== row.thumbnail_r2_key) {
      keysToDelete.push(row.preview_r2_key);
    }
    nextPreviewKey = null;
  } else if (accessLevel === 'subscribers' && row.preview_r2_key === row.thumbnail_r2_key) {
    nextPreviewKey = null;
  } else if (accessLevel === 'free' && !row.preview_r2_key) {
    nextPreviewKey = row.thumbnail_r2_key;
  }

  const current = nowSec();
  await env.DB.prepare(
    `UPDATE community_artworks
     SET title = ?, description = ?, access_level = ?, preview_r2_key = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(title, description, accessLevel, nextPreviewKey, current, id)
    .run();

  if (keysToDelete.length > 0) {
    await deleteR2KeysSafe(env.ASSETS_BUCKET, keysToDelete);
  }

  const updated: ArtworkJoinedRow = {
    ...row,
    title,
    description,
    access_level: accessLevel,
    preview_r2_key: nextPreviewKey,
    updated_at: current,
  };
  return jsonResponse({ artwork: serializeArtwork(updated, true, false) });
}

export async function onRequestDelete({ request, env, params }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const id = getParamString(params.id);
  const row = await env.DB.prepare(
    `SELECT id, author_id, project_r2_key, thumbnail_r2_key, preview_r2_key
     FROM community_artworks WHERE id = ?`,
  )
    .bind(id)
    .first<{
      id: string;
      author_id: string;
      project_r2_key: string;
      thumbnail_r2_key: string;
      preview_r2_key: string | null;
    }>();

  if (!row) return errorResponse('Artwork not found.', 404);
  if (row.author_id !== user.id && user.role !== 'admin') {
    return errorResponse('Forbidden.', 403);
  }

  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM community_likes WHERE target_type = 'artwork' AND target_id = ?`,
    ).bind(id),
    env.DB.prepare(`DELETE FROM community_artworks WHERE id = ?`).bind(id),
  ]);

  await deleteR2KeysSafe(env.ASSETS_BUCKET, [
    row.project_r2_key,
    row.thumbnail_r2_key,
    row.preview_r2_key,
  ]);

  return jsonResponse({ ok: true, id });
}
