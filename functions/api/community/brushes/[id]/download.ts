import { getSessionUser, hasActiveCreatorEntitlement } from '../../../_lib/auth.ts';
import {
  errorResponse,
  getParamString,
  sanitizeFilenameSegment,
} from '../../../_lib/security.ts';
import type { AccessLevel, PagesContext } from '../../../_lib/types.ts';

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }
  const id = getParamString(params.id);
  const row = await env.DB.prepare(
    `SELECT id, author_id, name, access_level, brush_json
     FROM community_brushes WHERE id = ?`,
  )
    .bind(id)
    .first<{
      id: string;
      author_id: string;
      name: string;
      access_level: AccessLevel;
      brush_json: string;
    }>();

  if (!row) return errorResponse('Brush not found.', 404);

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

  await env.DB.prepare(
    `UPDATE community_brushes SET downloads_count = downloads_count + 1 WHERE id = ?`,
  )
    .bind(row.id)
    .run();

  const filename = `${sanitizeFilenameSegment(row.name, 'brush')}.guratbrush`;
  return new Response(row.brush_json, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': row.access_level === 'free' ? 'public, max-age=300' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
