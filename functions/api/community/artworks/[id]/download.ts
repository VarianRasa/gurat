import { getSessionUser, hasActiveCreatorEntitlement } from '../../../_lib/auth.ts';
import {
  errorResponse,
  getParamString,
  sanitizeFilenameSegment,
} from '../../../_lib/security.ts';
import type { AccessLevel, PagesContext } from '../../../_lib/types.ts';

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB || !env.ASSETS_BUCKET) {
    return errorResponse('Community storage is not configured.', 503);
  }
  const id = getParamString(params.id);
  const row = await env.DB.prepare(
    `SELECT id, author_id, title, access_level, project_r2_key
     FROM community_artworks WHERE id = ?`,
  )
    .bind(id)
    .first<{
      id: string;
      author_id: string;
      title: string;
      access_level: AccessLevel;
      project_r2_key: string;
    }>();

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

  const object = await env.ASSETS_BUCKET.get(row.project_r2_key);
  if (!object) return errorResponse('Artwork file missing.', 404);

  await env.DB.prepare(
    `UPDATE community_artworks SET downloads_count = downloads_count + 1 WHERE id = ?`,
  )
    .bind(row.id)
    .run();

  const text = await object.text();
  const filename = `${sanitizeFilenameSegment(row.title, 'artwork')}.gurat`;
  return new Response(text, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': row.access_level === 'free' ? 'public, max-age=300' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
