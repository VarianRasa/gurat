import { getSessionUser } from '../../_lib/auth.ts';
import {
  deleteR2KeysSafe,
  getEntitlementMap,
  getLikedIdSet,
  parseAccessLevel,
  parsePagination,
  serializeBrush,
  VALID_BRUSH_CATEGORIES,
  validateBrushPayloadJson,
  type BrushJoinedRow,
} from '../../_lib/community.ts';
import {
  checkRateLimit,
  decodeBase64DataUrlToBytes,
  errorResponse,
  generateUuid,
  jsonResponse,
  MAX_BRUSHES_PER_USER,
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
  const category = sanitizeText(url.searchParams.get('category') ?? '', 32).toLowerCase();
  const filter = (url.searchParams.get('filter') ?? 'all').toLowerCase();
  const author = sanitizeText(url.searchParams.get('author') ?? '', 64).toLowerCase();
  const { limit, offset } = parsePagination(url);

  const conditions: string[] = [];
  const bindings: unknown[] = [];

  if (q) {
    const like = `%${q}%`;
    conditions.push(`(b.name LIKE ? OR b.description LIKE ? OR u.username LIKE ?)`);
    bindings.push(like, like, like);
  }
  if (category && category !== 'all') {
    conditions.push(`b.category = ?`);
    bindings.push(category);
  }
  if (filter === 'free') {
    conditions.push(`b.access_level = 'free'`);
  } else if (filter === 'subscribers') {
    conditions.push(`b.access_level = 'subscribers'`);
  } else if (filter === 'following') {
    if (!viewer) {
      return jsonResponse({ brushes: [], limit, offset, hasMore: false });
    }
    conditions.push(
      `EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ? AND f.creator_id = b.author_id)`,
    );
    bindings.push(viewer.id);
  }
  if (author) {
    conditions.push(`LOWER(u.username) = ?`);
    bindings.push(author);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  // Never select brush_json in list queries.
  const res = await env.DB.prepare(
    `SELECT b.id, b.author_id, u.username AS author_username,
            u.display_name AS author_display_name, u.avatar_url AS author_avatar_url,
            b.name, b.category, b.description, b.access_level,
            b.preview_r2_key, b.thumbnail_r2_key,
            b.downloads_count, b.likes_count,
            b.created_at, b.updated_at
     FROM community_brushes b
     INNER JOIN users u ON u.id = b.author_id
     ${whereClause}
     ORDER BY b.created_at DESC
     LIMIT ? OFFSET ?`,
  )
    .bind(...bindings, limit + 1, offset)
    .all<BrushJoinedRow>();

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
      'brush',
      rows.map((r) => r.id),
    ),
  ]);

  const brushes = rows.map((row) => {
    const isUnlocked =
      row.access_level === 'free' || (entitlements.get(row.author_id) ?? false);
    return serializeBrush(row, isUnlocked, likedSet.has(row.id));
  });

  return jsonResponse({ brushes, limit, offset, hasMore });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const limit = await checkRateLimit(env.DB, `publish_brush:${user.id}`, 15, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many brush publishes. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM community_brushes WHERE author_id = ?`,
  )
    .bind(user.id)
    .first<{ total: number }>();

  if ((countRow?.total ?? 0) >= MAX_BRUSHES_PER_USER) {
    return errorResponse(`Brush limit reached (max ${MAX_BRUSHES_PER_USER} per creator).`, 403);
  }

  const body = await readJsonBody<{
    name?: unknown;
    category?: unknown;
    description?: unknown;
    accessLevel?: unknown;
    brushJson?: unknown;
    thumbnailDataUrl?: unknown;
    previewDataUrl?: unknown;
  }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const name = sanitizeText(body.name, 80);
  if (!name) return errorResponse('Brush name is required.', 400);

  const rawCategory = typeof body.category === 'string' ? body.category.trim().toLowerCase() : '';
  const category = rawCategory === 'graphic' ? 'pattern' : rawCategory;
  if (!VALID_BRUSH_CATEGORIES.has(category)) {
    return errorResponse('Unsupported brush category.', 400);
  }

  const description = sanitizeText(body.description, 500);
  const accessLevel = parseAccessLevel(body.accessLevel ?? 'free');
  if (!accessLevel) {
    return errorResponse('Invalid accessLevel. Expected "free" or "subscribers".', 400);
  }

  const validatedBrush = validateBrushPayloadJson(body.brushJson);
  if (!validatedBrush.ok) {
    return errorResponse(validatedBrush.error, validatedBrush.status);
  }

  let thumbnail = null as ReturnType<typeof decodeBase64DataUrlToBytes>;
  if (body.thumbnailDataUrl !== undefined && body.thumbnailDataUrl !== null && body.thumbnailDataUrl !== '') {
    thumbnail = decodeBase64DataUrlToBytes(body.thumbnailDataUrl, MAX_IMAGE_BYTES);
    if (!thumbnail) {
      return errorResponse('Invalid thumbnail image (expected PNG, JPEG, or WebP under 2 MB).', 400);
    }
  }

  let preview = null as ReturnType<typeof decodeBase64DataUrlToBytes>;
  if (body.previewDataUrl !== undefined && body.previewDataUrl !== null && body.previewDataUrl !== '') {
    preview = decodeBase64DataUrlToBytes(body.previewDataUrl, MAX_IMAGE_BYTES);
    if (!preview) {
      return errorResponse('Invalid preview image (expected PNG, JPEG, or WebP under 2 MB).', 400);
    }
  }

  if ((thumbnail || preview) && !env.ASSETS_BUCKET) {
    return errorResponse('Object storage is not configured for brush preview images.', 503);
  }

  const id = generateUuid();
  const thumbnailKey = thumbnail ? `brushes/${id}/thumbnail.${thumbnail.ext}` : null;
  // Never expose full-res thumbnail as public preview for subscriber-only brushes.
  const previewKey = preview
    ? `brushes/${id}/preview.${preview.ext}`
    : accessLevel === 'free'
      ? thumbnailKey
      : null;

  const uploadedKeys: string[] = [];
  try {
    if (env.ASSETS_BUCKET) {
      if (thumbnail && thumbnailKey) {
        await env.ASSETS_BUCKET.put(thumbnailKey, thumbnail.bytes, {
          httpMetadata: { contentType: thumbnail.contentType },
        });
        uploadedKeys.push(thumbnailKey);
      }
      if (preview && previewKey && previewKey !== thumbnailKey) {
        await env.ASSETS_BUCKET.put(previewKey, preview.bytes, {
          httpMetadata: { contentType: preview.contentType },
        });
        uploadedKeys.push(previewKey);
      }
    }

    const current = nowSec();
    await env.DB.prepare(
      `INSERT INTO community_brushes (
        id, author_id, name, category, description, access_level,
        preview_r2_key, thumbnail_r2_key, brush_json,
        downloads_count, likes_count, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
      .bind(
        id,
        user.id,
        name,
        category,
        description,
        accessLevel,
        previewKey,
        thumbnailKey,
        validatedBrush.serialized,
        current,
        current,
      )
      .run();

    const joinedRow: BrushJoinedRow = {
      id,
      author_id: user.id,
      author_username: user.username,
      author_display_name: user.display_name,
      author_avatar_url: user.avatar_url,
      name,
      category,
      description,
      access_level: accessLevel,
      preview_r2_key: previewKey,
      thumbnail_r2_key: thumbnailKey,
      downloads_count: 0,
      likes_count: 0,
      created_at: current,
      updated_at: current,
    };

    return jsonResponse({ brush: serializeBrush(joinedRow, true, false) }, 201);
  } catch (err) {
    await deleteR2KeysSafe(env.ASSETS_BUCKET, uploadedKeys);
    const msg = err instanceof Error ? err.message : 'Failed to publish brush.';
    return errorResponse(msg, 500);
  }
}
