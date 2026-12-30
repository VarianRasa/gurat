import { getSessionUser } from '../_lib/auth.ts';
import {
  errorResponse,
  jsonResponse,
  nowSec,
  readJsonBody,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;
  if (!env.DB) return errorResponse('Backend database is not configured.', 503);

  const user = await getSessionUser(request, env);
  if (!user) return errorResponse('Authentication required.', 401);

  const body = await readJsonBody<{ targetType?: unknown; targetId?: unknown }>(request);
  if (!body) return errorResponse('Invalid JSON payload.', 400);

  const targetType = body.targetType;
  const targetId = typeof body.targetId === 'string' ? body.targetId.trim() : '';
  if ((targetType !== 'artwork' && targetType !== 'brush') || !targetId) {
    return errorResponse('Valid targetType ("artwork" or "brush") and targetId are required.', 400);
  }

  const table = targetType === 'artwork' ? 'community_artworks' : 'community_brushes';
  const target = await env.DB.prepare(`SELECT id FROM ${table} WHERE id = ?`)
    .bind(targetId)
    .first<{ id: string }>();
  if (!target) {
    return errorResponse(`${targetType === 'artwork' ? 'Artwork' : 'Brush'} not found.`, 404);
  }

  const existing = await env.DB.prepare(
    `SELECT user_id FROM community_likes WHERE user_id = ? AND target_type = ? AND target_id = ?`,
  )
    .bind(user.id, targetType, targetId)
    .first<{ user_id: string }>();

  let liked: boolean;
  if (existing) {
    await env.DB.prepare(
      `DELETE FROM community_likes WHERE user_id = ? AND target_type = ? AND target_id = ?`,
    )
      .bind(user.id, targetType, targetId)
      .run();
    liked = false;
  } else {
    await env.DB.prepare(
      `INSERT INTO community_likes (user_id, target_type, target_id, created_at)
       VALUES (?, ?, ?, ?)`,
    )
      .bind(user.id, targetType, targetId, nowSec())
      .run();
    liked = true;
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM community_likes WHERE target_type = ? AND target_id = ?`,
  )
    .bind(targetType, targetId)
    .first<{ total: number }>();
  const likesCount = countRow?.total ?? 0;

  await env.DB.prepare(`UPDATE ${table} SET likes_count = ? WHERE id = ?`)
    .bind(likesCount, targetId)
    .run();

  return jsonResponse({ liked, likesCount, targetType, targetId });
}
