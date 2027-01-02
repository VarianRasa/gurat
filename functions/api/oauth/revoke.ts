import { getSessionUser } from '../_lib/auth.ts';
import { OAUTH_CORS_HEADERS, readFormOrJsonBody } from '../_lib/mcpAuth.ts';
import {
  checkRateLimit,
  errorResponse,
  getClientIpHash,
  jsonResponse,
  nowSec,
  sha256Hex,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const body = await readFormOrJsonBody(request);
  if (!body) {
    return errorResponse('Invalid revocation payload.', 400);
  }

  const current = nowSec();
  const rawToken = body.token?.trim() ?? '';

  // RFC 7009 token-based revocation (bearer/client request; does not depend on session cookies)
  if (rawToken.length > 0) {
    const ipHash = await getClientIpHash(request);
    const limit = await checkRateLimit(env.DB, `oauth_revoke:${ipHash}`, 120, 60);
    if (!limit.allowed) {
      return jsonResponse(
        { error: 'temporarily_unavailable', error_description: 'Too many revocation requests.' },
        429,
        {
          ...OAUTH_CORS_HEADERS,
          'Cache-Control': 'no-store',
          'Retry-After': String(limit.retryAfterSec),
        },
      );
    }

    const tokenHash = await sha256Hex(rawToken);
    const row = await env.DB.prepare(
      `SELECT token_hash, family_id, user_id, client_id
       FROM mcp_oauth_tokens
       WHERE token_hash = ?`,
    )
      .bind(tokenHash)
      .first<{ token_hash: string; family_id: string }>();

    if (row) {
      await env.DB.prepare(
        `UPDATE mcp_oauth_tokens
         SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL
         WHERE family_id = ?`,
      )
        .bind(current, row.family_id)
        .run();
    }

    return jsonResponse(
      { ok: true },
      200,
      { ...OAUTH_CORS_HEADERS, 'Cache-Control': 'no-store' },
    );
  }

  // Cookie-authenticated revocation from Settings UI
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const familyId = body.familyId?.trim() ?? '';
  const grantId = body.grantId?.trim() ?? '';
  const clientId = body.clientId?.trim() ?? '';

  if (!familyId && !grantId && !clientId) {
    return errorResponse('Provide token, familyId, grantId, or clientId to revoke.', 400);
  }

  if (familyId) {
    await env.DB.prepare(
      `UPDATE mcp_oauth_tokens
       SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL
       WHERE user_id = ? AND family_id = ?`,
    )
      .bind(current, user.id, familyId)
      .run();
  } else if (clientId) {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE mcp_oauth_tokens
         SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL
         WHERE user_id = ? AND client_id = ?`,
      ).bind(current, user.id, clientId),
      env.DB.prepare(
        `UPDATE mcp_oauth_codes
         SET used_at = COALESCE(used_at, ?)
         WHERE user_id = ? AND client_id = ? AND used_at IS NULL`,
      ).bind(current, user.id, clientId),
    ]);
  } else {
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE mcp_oauth_tokens
         SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL
         WHERE user_id = ? AND (family_id = ? OR client_id = ?)`,
      ).bind(current, user.id, grantId, grantId),
      env.DB.prepare(
        `UPDATE mcp_oauth_codes
         SET used_at = COALESCE(used_at, ?)
         WHERE user_id = ? AND client_id = ? AND used_at IS NULL`,
      ).bind(current, user.id, grantId),
    ]);
  }

  return jsonResponse({ ok: true }, 200, { 'Cache-Control': 'private, no-store' });
}
