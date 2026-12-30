import { errorResponse, getParamString } from '../../../_lib/security.ts';
import type { PagesContext } from '../../../_lib/types.ts';

export async function onRequestGet({ env, params }: PagesContext): Promise<Response> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Community storage is not configured.', 503);
  }
  const id = getParamString(params.id);
  const row = await env.DB.prepare(
    `SELECT preview_r2_key FROM community_artworks WHERE id = ?`,
  )
    .bind(id)
    .first<{ preview_r2_key: string | null }>();

  if (!row) return errorResponse('Artwork not found.', 404);
  if (!row.preview_r2_key) return errorResponse('Preview unavailable.', 404);

  const object = await env.ASSETS_BUCKET.get(row.preview_r2_key);
  if (!object) return errorResponse('Preview object missing.', 404);

  const bytes = await object.arrayBuffer();
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'image/png',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
