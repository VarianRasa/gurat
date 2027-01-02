import { getSessionUser } from '../../_lib/auth.ts';
import {
  errorResponse,
  getParamString,
  jsonResponse,
  nowSec,
  validateCsrfOrigin,
} from '../../_lib/security.ts';
import type { PagesContext } from '../../_lib/types.ts';

export async function onRequestDelete({
  request,
  env,
  params,
}: PagesContext<{ id: string }>): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const id = getParamString(params.id).trim();
  if (!id) {
    return errorResponse('API key ID is required.', 400);
  }

  const updated = await env.DB.prepare(
    `UPDATE mcp_api_keys
     SET revoked_at = ?
     WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
  )
    .bind(nowSec(), id, user.id)
    .run();

  if ((updated.meta.changes ?? 0) === 0) {
    return errorResponse('API key not found.', 404);
  }

  return jsonResponse({ ok: true, id }, 200, { 'Cache-Control': 'private, no-store' });
}
