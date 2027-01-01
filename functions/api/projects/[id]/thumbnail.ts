import { getSessionUser } from '../../_lib/auth.ts';
import { errorResponse } from '../../_lib/security.ts';
import type { PagesContext, UserProjectRow } from '../../_lib/types.ts';

const VALID_PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Cloud project storage is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const raw = Array.isArray(params.id) ? params.id[0] : params.id;
  if (!raw || !VALID_PROJECT_ID_RE.test(raw)) {
    return errorResponse('Invalid project ID.', 400);
  }

  const row = await env.DB.prepare(
    `SELECT thumbnail_r2_key FROM user_projects WHERE user_id = ? AND id = ?`,
  )
    .bind(user.id, raw)
    .first<Pick<UserProjectRow, 'thumbnail_r2_key'>>();

  if (!row || !row.thumbnail_r2_key) {
    return errorResponse('Thumbnail not found.', 404);
  }

  const obj = await env.ASSETS_BUCKET.get(row.thumbnail_r2_key);
  if (!obj) {
    return errorResponse('Thumbnail file not found.', 404);
  }

  const bytes = await obj.arrayBuffer();
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': obj.httpMetadata?.contentType ?? 'image/png',
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
