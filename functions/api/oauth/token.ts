import {
  ACCESS_TOKEN_TTL_SEC,
  OAUTH_CORS_HEADERS,
  parseAndValidateScopes,
  parseStoredScopes,
  readFormOrJsonBody,
  REFRESH_TOKEN_TTL_SEC,
  verifyPkceS256,
} from '../_lib/mcpAuth.ts';
import {
  checkRateLimit,
  generateOpaqueToken,
  generateUuid,
  getClientIpHash,
  jsonResponse,
  nowSec,
  sha256Hex,
  timingSafeEqualStrings,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

function tokenError(error: string, description: string, status = 400): Response {
  return jsonResponse(
    { error, error_description: description },
    status,
    {
      ...OAUTH_CORS_HEADERS,
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    },
  );
}

async function issueTokenPair(
  db: NonNullable<PagesContext['env']['DB']>,
  params: {
    familyId: string;
    clientId: string;
    userId: string;
    scopes: string[];
    resource: string | null;
    current: number;
  },
): Promise<{ accessToken: string; refreshToken: string }> {
  const accessToken = `grt_oat_${generateOpaqueToken(32)}`;
  const refreshToken = `grt_ort_${generateOpaqueToken(32)}`;
  const [accessHash, refreshHash] = await Promise.all([
    sha256Hex(accessToken),
    sha256Hex(refreshToken),
  ]);
  const scopesJson = JSON.stringify(params.scopes);

  await db.batch([
    db
      .prepare(
        `INSERT INTO mcp_oauth_tokens (
           token_hash, token_type, family_id, client_id, user_id,
           scopes_json, resource, expires_at, revoked_at, rotated_at, last_used_at, created_at
         ) VALUES (?, 'access', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      )
      .bind(
        accessHash,
        params.familyId,
        params.clientId,
        params.userId,
        scopesJson,
        params.resource,
        params.current + ACCESS_TOKEN_TTL_SEC,
        params.current,
      ),
    db
      .prepare(
        `INSERT INTO mcp_oauth_tokens (
           token_hash, token_type, family_id, client_id, user_id,
           scopes_json, resource, expires_at, revoked_at, rotated_at, last_used_at, created_at
         ) VALUES (?, 'refresh', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      )
      .bind(
        refreshHash,
        params.familyId,
        params.clientId,
        params.userId,
        scopesJson,
        params.resource,
        params.current + REFRESH_TOKEN_TTL_SEC,
        params.current,
      ),
  ]);

  return { accessToken, refreshToken };
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return tokenError('server_error', 'Backend database is not configured.', 503);
  }

  const ipHash = await getClientIpHash(request);
  const limit = await checkRateLimit(env.DB, `oauth_token:${ipHash}`, 120, 60);
  if (!limit.allowed) {
    return jsonResponse(
      { error: 'temporarily_unavailable', error_description: 'Too many token requests.' },
      429,
      {
        ...OAUTH_CORS_HEADERS,
        'Cache-Control': 'no-store',
        'Retry-After': String(limit.retryAfterSec),
      },
    );
  }

  const body = await readFormOrJsonBody(request);
  if (!body) {
    return tokenError('invalid_request', 'Invalid token request payload.');
  }

  const grantType = body.grant_type ?? '';
  const current = nowSec();

  if (grantType === 'authorization_code') {
    const code = body.code ?? '';
    const clientId = body.client_id ?? '';
    const redirectUri = body.redirect_uri ?? '';
    const codeVerifier = body.code_verifier ?? '';

    if (!code || !clientId || !redirectUri || !codeVerifier) {
      return tokenError(
        'invalid_request',
        'code, client_id, redirect_uri, and code_verifier are required.',
      );
    }

    const codeHash = await sha256Hex(code);
    const codeRow = await env.DB.prepare(
      `SELECT code_hash, client_id, user_id, redirect_uri, scopes_json,
              code_challenge, code_challenge_method, resource, expires_at, used_at, created_at
       FROM mcp_oauth_codes
       WHERE code_hash = ?`,
    )
      .bind(codeHash)
      .first<{
        code_hash: string;
        client_id: string;
        user_id: string;
        redirect_uri: string;
        scopes_json: string;
        code_challenge: string;
        code_challenge_method: string;
        resource: string | null;
        expires_at: number;
        used_at: number | null;
      }>();

    if (!codeRow) {
      return tokenError('invalid_grant', 'Authorization code is invalid.');
    }
    if (codeRow.used_at !== null) {
      return tokenError('invalid_grant', 'Authorization code has already been used.');
    }
    if (codeRow.expires_at <= current) {
      return tokenError('invalid_grant', 'Authorization code has expired.');
    }
    if (!timingSafeEqualStrings(codeRow.client_id, clientId)) {
      return tokenError('invalid_grant', 'client_id does not match authorization code.');
    }
    if (!timingSafeEqualStrings(codeRow.redirect_uri, redirectUri)) {
      return tokenError('invalid_grant', 'redirect_uri does not match authorization code.');
    }
    if (codeRow.code_challenge_method !== 'S256') {
      return tokenError('invalid_grant', 'Unsupported PKCE challenge method.');
    }

    const pkceOk = await verifyPkceS256(codeVerifier, codeRow.code_challenge);
    if (!pkceOk) {
      return tokenError('invalid_grant', 'PKCE code_verifier verification failed.');
    }

    const scopes = parseStoredScopes(codeRow.scopes_json);
    if (scopes.length === 0) {
      return tokenError('invalid_grant', 'Authorization code has no valid scopes.');
    }

    // Consume authorization code atomically so concurrent or replayed exchanges fail.
    const consumed = await env.DB.prepare(
      `UPDATE mcp_oauth_codes
       SET used_at = ?
       WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?`,
    )
      .bind(current, codeHash, current)
      .run();

    if ((consumed.meta.changes ?? 0) !== 1) {
      return tokenError('invalid_grant', 'Authorization code is no longer valid.');
    }

    const familyId = generateUuid();
    const { accessToken, refreshToken } = await issueTokenPair(env.DB, {
      familyId,
      clientId: codeRow.client_id,
      userId: codeRow.user_id,
      scopes,
      resource: codeRow.resource,
      current,
    });

    return jsonResponse(
      {
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: refreshToken,
        scope: scopes.join(' '),
      },
      200,
      {
        ...OAUTH_CORS_HEADERS,
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    );
  }

  if (grantType === 'refresh_token') {
    const refreshToken = body.refresh_token ?? '';
    const clientId = body.client_id ?? '';

    if (!refreshToken) {
      return tokenError('invalid_request', 'refresh_token is required.');
    }

    const refreshHash = await sha256Hex(refreshToken);
    const tokenRow = await env.DB.prepare(
      `SELECT token_hash, token_type, family_id, client_id, user_id,
              scopes_json, resource, expires_at, revoked_at, rotated_at
       FROM mcp_oauth_tokens
       WHERE token_hash = ? AND token_type = 'refresh'`,
    )
      .bind(refreshHash)
      .first<{
        token_hash: string;
        family_id: string;
        client_id: string;
        user_id: string;
        scopes_json: string;
        resource: string | null;
        expires_at: number;
        revoked_at: number | null;
        rotated_at: number | null;
      }>();

    if (!tokenRow) {
      return tokenError('invalid_grant', 'Refresh token is invalid.');
    }

    if (clientId && !timingSafeEqualStrings(tokenRow.client_id, clientId)) {
      return tokenError('invalid_grant', 'client_id does not match refresh token.');
    }

    // Reuse detection: presenting a previously rotated or revoked refresh token revokes its entire family.
    if (tokenRow.revoked_at !== null || tokenRow.rotated_at !== null) {
      await env.DB.prepare(
        `UPDATE mcp_oauth_tokens
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE family_id = ?`,
      )
        .bind(current, tokenRow.family_id)
        .run();
      return tokenError(
        'invalid_grant',
        'Refresh token reuse detected. Token family has been revoked.',
      );
    }

    if (tokenRow.expires_at <= current) {
      return tokenError('invalid_grant', 'Refresh token has expired.');
    }

    const grantedScopes = parseStoredScopes(tokenRow.scopes_json);
    if (grantedScopes.length === 0) {
      return tokenError('invalid_grant', 'Refresh token has no valid scopes.');
    }

    let nextScopes = grantedScopes;
    if (body.scope !== undefined && body.scope.trim().length > 0) {
      const requested = parseAndValidateScopes(body.scope);
      if (!requested || requested.some((s) => !grantedScopes.includes(s))) {
        return tokenError('invalid_scope', 'Requested scope exceeds granted scopes.');
      }
      nextScopes = requested;
    }

    // Atomically mark the old refresh token rotated before issuing its replacement.
    const rotated = await env.DB.prepare(
      `UPDATE mcp_oauth_tokens
       SET revoked_at = ?, rotated_at = ?
       WHERE token_hash = ? AND token_type = 'refresh' AND revoked_at IS NULL`,
    )
      .bind(current, current, refreshHash)
      .run();

    if ((rotated.meta.changes ?? 0) !== 1) {
      await env.DB.prepare(
        `UPDATE mcp_oauth_tokens
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE family_id = ?`,
      )
        .bind(current, tokenRow.family_id)
        .run();
      return tokenError('invalid_grant', 'Refresh token rotation conflict. Token family revoked.');
    }

    const pair = await issueTokenPair(env.DB, {
      familyId: tokenRow.family_id,
      clientId: tokenRow.client_id,
      userId: tokenRow.user_id,
      scopes: nextScopes,
      resource: tokenRow.resource,
      current,
    });

    return jsonResponse(
      {
        access_token: pair.accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL_SEC,
        refresh_token: pair.refreshToken,
        scope: nextScopes.join(' '),
      },
      200,
      {
        ...OAUTH_CORS_HEADERS,
        'Cache-Control': 'no-store',
        Pragma: 'no-cache',
      },
    );
  }

  return tokenError(
    'unsupported_grant_type',
    'Only authorization_code and refresh_token grant types are supported.',
  );
}
