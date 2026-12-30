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

  const body = await readJsonBody<{ creatorId?: unknown }>(request);
  if (!body || typeof body.creatorId !== 'string' || !body.creatorId.trim()) {
    return errorResponse('Valid creatorId is required.', 400);
  }
  const creatorId = body.creatorId.trim();
  if (creatorId === user.id) {
    return errorResponse('You cannot follow yourself.', 400);
  }

  const creator = await env.DB.prepare(`SELECT id FROM users WHERE id = ?`)
    .bind(creatorId)
    .first<{ id: string }>();
  if (!creator) return errorResponse('Creator not found.', 404);

  const existing = await env.DB.prepare(
    `SELECT follower_id FROM follows WHERE follower_id = ? AND creator_id = ?`,
  )
    .bind(user.id, creatorId)
    .first<{ follower_id: string }>();

  let following: boolean;
  if (existing) {
    await env.DB.prepare(`DELETE FROM follows WHERE follower_id = ? AND creator_id = ?`)
      .bind(user.id, creatorId)
      .run();
    following = false;
  } else {
    await env.DB.prepare(
      `INSERT INTO follows (follower_id, creator_id, created_at) VALUES (?, ?, ?)`,
    )
      .bind(user.id, creatorId, nowSec())
      .run();
    following = true;
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM follows WHERE creator_id = ?`,
  )
    .bind(creatorId)
    .first<{ total: number }>();

  return jsonResponse({
    following,
    followersCount: countRow?.total ?? 0,
    creatorId,
  });
}
