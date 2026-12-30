import { getSessionUser, hasActiveCreatorEntitlement } from '../../../_lib/auth.ts';
import { errorResponse, getParamString } from '../../../_lib/security.ts';
import type { AccessLevel, PagesContext } from '../../../_lib/types.ts';

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Community storage is not configured.', 503);
  }
  const id = getParamString(params.id);
  const row = await env.DB.prepare(
    `SELECT author_id, access_level, thumbnail_r2_key FROM community_artworks WHERE id = ?`,
  )
    .bind(id)
    .first<{ author_id: string; access_level: AccessLevel; thumbnail_r2_key: string }>();

  if (!row) return errorResponse('Artwork not found.', 404);

  if (row.access_level !== 'free') {
    const viewer = await getSessionUser(request, env);
    const entitled = await hasActiveCreatorEntitlement(
      env.DB,
      env,
      viewer?.id ?? null,
      row.author_id,
    );
    if (!entitled) {
      return errorResponse('Subscription required', 403, { creatorId: row.author_id });
    }
  }

  const object = await env.ASSETS_BUCKET.get(row.thumbnail_r2_key);
  if (!object) return errorResponse('Thumbnail object missing.', 404);

  const bytes = await object.arrayBuffer();
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'image/png',
      'Cache-Control': row.access_level === 'free' ? 'public, max-age=3600' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
