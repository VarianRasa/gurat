import { getSessionUser } from '../../_lib/auth.ts';
import {
  deleteR2KeysSafe,
  getEntitlementMap,
  getLikedIdSet,
  parseAccessLevel,
  parsePagination,
  sanitizeTags,
  serializeArtwork,
  validateProjectPayloadJson,
  type ArtworkJoinedRow,
} from '../../_lib/community.ts';
import {
  checkRateLimit,
  decodeBase64DataUrlToBytes,
  errorResponse,
  generateUuid,
  jsonResponse,
  MAX_ARTWORK_PROJECT_BYTES,
  MAX_ARTWORKS_PER_USER,
  MAX_IMAGE_BYTES,
  nowSec,
  readJsonBody,
  sanitizeText,
  validateCsrfOrigin,
} from '../../_lib/security.ts';
import type { PagesContext } from '../../_lib/types.ts';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const viewer = await getSessionUser(request, env);
  const url = new URL(request.url);
  const q = sanitizeText(url.searchParams.get('q') ?? '', 100);
  const filter = (url.searchParams.get('filter') ?? 'all').toLowerCase();
  const author = sanitizeText(url.searchParams.get('author') ?? '', 64).toLowerCase();
  const { limit, offset } = parsePagination(url);

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (q) {
    const like = `%${q}%`;
    conditions.push(`(a.title LIKE ? OR a.description LIKE ? OR a.tags_json LIKE ? OR u.username LIKE ?)`);
    bindings.push(like, like, like, like);
  }
  if (filter === 'free') {
    conditions.push(`a.access_level = 'free'`);
  } else if (filter === 'subscribers') {
    conditions.push(`a.access_level = 'subscribers'`);
  } else if (filter === 'following') {
    if (!viewer) {
      return jsonResponse({ artworks: [], limit, offset, hasMore: false });
    }
    conditions.push(
      `EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.creator_id = a.author_id)`,
    );
    bindings.push(viewer.id);
  }
  if (author) {
    conditions.push(`LOWER(u.username) = ?`);
    bindings.push(author);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const res = await env.DB.prepare(
    `SELECT a.id, a.author_id, u.username AS author_username,
            u.display_name AS author_display_name, u.avatar_url AS author_avatar_url,
            a.title, a.description, a.tags_json, a.access_level,
            a.preview_r2_key, a.thumbnail_r2_key, a.project_r2_key,
            a.stroke_count, a.downloads_count, a.likes_count,
            a.created_at, a.updated_at
     FROM community_artworks a
     INNER JOIN users u ON u.id = a.author_id
     ${whereClause}
     ORDER BY a.created_at DESC
     LIMIT ? OFFSET ?`,
  )
    .bind(...bindings, limit + 1, offset)
    .all<ArtworkJoinedRow>();

  const hasMore = res.results.length > limit;
  const rows = hasMore ? res.results.slice(0, limit) : res.results;

  const [entitlements, likedSet] = await Promise.all([
    getEntitlementMap(
      env.DB,
      env,
      viewer?.id ?? null,
      rows.filter((r) => r.access_level === 'subscribers').map((r) => r.author_id),
    ),
    getLikedIdSet(
      env.DB,
      viewer?.id ?? null,
      'artwork',
      rows.map((r) => r.id),
    ),
  ]);

  const artworks = rows.map((row) => {
    const isUnlocked =
      row.access_level === 'free' || (entitlements.get(row.author_id) ?? false);
    return serializeArtwork(row, isUnlocked, likedSet.has(row.id));
  });

  return jsonResponse({ artworks, limit, offset, hasMore });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Community storage is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const limit = await checkRateLimit(env.DB, `publish_artwork:${user.id}`, 10, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many artwork publishes. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM community_artworks WHERE author_id = ?`,
  )
    .bind(user.id)
    .first<{ total: number }>();

  if ((countRow?.total ?? 0) >= MAX_ARTWORKS_PER_USER) {
    return errorResponse(`Artwork limit reached (max ${MAX_ARTWORKS_PER_USER} per creator).`, 403);
  }

  const body = await readJsonBody<{
    title?: unknown;
    description?: unknown;
    tags?: unknown;
    accessLevel?: unknown;
    projectJson?: unknown;
    thumbnailDataUrl?: unknown;
    previewDataUrl?: unknown;
  }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const title = sanitizeText(body.title, 120);
  if (!title) {
    return errorResponse('Title is required.', 400);
  }
  const description = sanitizeText(body.description, 2000);
  const tags = sanitizeTags(body.tags);
  const accessLevel = parseAccessLevel(body.accessLevel ?? 'free');
  if (!accessLevel) {
    return errorResponse('Invalid accessLevel. Expected "free" or "subscribers".', 400);
  }

  const validatedProject = validateProjectPayloadJson(body.projectJson, MAX_ARTWORK_PROJECT_BYTES);
  if (!validatedProject.ok) {
    return errorResponse(validatedProject.error, 400);
  }

  const thumbnail = decodeBase64DataUrlToBytes(body.thumbnailDataUrl, MAX_IMAGE_BYTES);
  if (!thumbnail) {
    return errorResponse('A valid PNG, JPEG, or WebP thumbnail under 2 MB is required.', 400);
  }

  let preview = null as ReturnType<typeof decodeBase64DataUrlToBytes>;
  if (body.previewDataUrl !== undefined && body.previewDataUrl !== null && body.previewDataUrl !== '') {
    preview = decodeBase64DataUrlToBytes(body.previewDataUrl, MAX_IMAGE_BYTES);
    if (!preview) {
      return errorResponse('Invalid teaser preview image (expected PNG, JPEG, or WebP under 2 MB).', 400);
    }
  }

  const id = generateUuid();
  const projectKey = `artworks/${id}/project.gurat`;
  const thumbnailKey = `artworks/${id}/thumbnail.${thumbnail.ext}`;
  // Never expose the full-res thumbnail as a public preview for subscriber-only artworks.
  const previewKey = preview
    ? `artworks/${id}/preview.${preview.ext}`
    : accessLevel === 'free'
      ? thumbnailKey
      : null;

  const uploadedKeys: string[] = [];
  try {
    await env.ASSETS_BUCKET.put(projectKey, validatedProject.serialized, {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    uploadedKeys.push(projectKey);

    await env.ASSETS_BUCKET.put(thumbnailKey, thumbnail.bytes, {
      httpMetadata: { contentType: thumbnail.contentType },
    });
    uploadedKeys.push(thumbnailKey);

    if (preview && previewKey && previewKey !== thumbnailKey) {
      await env.ASSETS_BUCKET.put(previewKey, preview.bytes, {
        httpMetadata: { contentType: preview.contentType },
      });
      uploadedKeys.push(previewKey);
    }

    const current = nowSec();
    await env.DB.prepare(
      `INSERT INTO community_artworks (
        id, author_id, title, description, tags_json, access_level,
        preview_r2_key, thumbnail_r2_key, project_r2_key,
        stroke_count, downloads_count, likes_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
      .bind(
        id,
        user.id,
        title,
        description,
        JSON.stringify(tags),
        accessLevel,
        previewKey,
        thumbnailKey,
        projectKey,
        validatedProject.strokeCount,
        current,
        current,
      )
      .run();

    const joinedRow: ArtworkJoinedRow = {
      id,
      author_id: user.id,
      author_username: user.username,
      author_display_name: user.display_name,
      author_avatar_url: user.avatar_url,
      title,
      description,
      tags_json: JSON.stringify(tags),
      access_level: accessLevel,
      preview_r2_key: previewKey,
      thumbnail_r2_key: thumbnailKey,
      project_r2_key: projectKey,
      stroke_count: validatedProject.strokeCount,
      downloads_count: 0,
      likes_count: 0,
      created_at: current,
      updated_at: current,
    };

    return jsonResponse({ artwork: serializeArtwork(joinedRow, true, false) }, 201);
  } catch (err) {
    await deleteR2KeysSafe(env.ASSETS_BUCKET, uploadedKeys);
    const msg = err instanceof Error ? err.message : 'Failed to publish artwork.';
    return errorResponse(msg, 500);
  }
}
