import {
  ACCESS_TOKEN_TTL_SEC,
  getOAuthClient,
  OAUTH_CORS_HEADERS,
  parseAndValidateScopes,
  parseGrantTypes,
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

async function revokeTokenFamily(
  db: NonNullable<PagesContext['env']['DB']>,
  familyId: string,
  current: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE mcp_oauth_tokens
       SET revoked_at = COALESCE(revoked_at, ?), rotated_at = NULL
       WHERE family_id = ?`,
    )
    .bind(current, familyId)
    .run();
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
    includeRefreshToken: boolean;
    checkFamilyUnrevoked: boolean;
  },
): Promise<{ ok: true; accessToken: string; refreshToken?: string } | { ok: false }> {
  const accessToken = `grt_oat_${generateOpaqueToken(32)}`;
  const accessHash = await sha256Hex(accessToken);
  const scopesJson = JSON.stringify(params.scopes);

  const buildInsert = (tokenHash: string, tokenType: 'access' | 'refresh', expiresAt: number) => {
    if (params.checkFamilyUnrevoked) {
      return db
        .prepare(
          `INSERT INTO mcp_oauth_tokens (
             token_hash, token_type, family_id, client_id, user_id,
             scopes_json, resource, expires_at, revoked_at, rotated_at, last_used_at, created_at
           )
           SELECT ?, '${tokenType}', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?
           WHERE NOT EXISTS (
             SELECT 1 FROM mcp_oauth_tokens
             WHERE family_id = ? AND revoked_at IS NOT NULL AND rotated_at IS NULL
           )`,
        )
        .bind(
          tokenHash,
          params.familyId,
          params.clientId,
          params.userId,
          scopesJson,
          params.resource,
          expiresAt,
          params.current,
          params.familyId,
        );
    }

    return db
      .prepare(
        `INSERT INTO mcp_oauth_tokens (
           token_hash, token_type, family_id, client_id, user_id,
           scopes_json, resource, expires_at, revoked_at, rotated_at, last_used_at, created_at
         ) VALUES (?, '${tokenType}', ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      )
      .bind(
        tokenHash,
        params.familyId,
        params.clientId,
        params.userId,
        scopesJson,
        params.resource,
        expiresAt,
        params.current,
      );
  };

  const statements = [
    buildInsert(accessHash, 'access', params.current + ACCESS_TOKEN_TTL_SEC),
  ];

  let refreshToken: string | undefined;
  if (params.includeRefreshToken) {
    refreshToken = `grt_ort_${generateOpaqueToken(32)}`;
    const refreshHash = await sha256Hex(refreshToken);
    statements.push(
      buildInsert(refreshHash, 'refresh', params.current + REFRESH_TOKEN_TTL_SEC),
    );
  }

  const results = await db.batch(statements);
  if (params.checkFamilyUnrevoked) {
    const allInserted = results.every((res) => (res.meta.changes ?? 0) === 1);
    if (!allInserted) {
      await revokeTokenFamily(db, params.familyId, params.current);
      return { ok: false };
    }
  }

  return refreshToken !== undefined
    ? { ok: true, accessToken, refreshToken }
    : { ok: true, accessToken };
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

    const client = await getOAuthClient(env.DB, codeRow.client_id);
    if (!client) {
      return tokenError('invalid_client', 'Client is not registered.');
    }
    const clientGrantTypes = parseGrantTypes(client.grant_types_json);
    if (!clientGrantTypes.includes('authorization_code')) {
      return tokenError(
        'unauthorized_client',
        'Client is not authorized for authorization_code grant.',
      );
    }
    const includeRefreshToken = clientGrantTypes.includes('refresh_token');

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
    const pair = await issueTokenPair(env.DB, {
      familyId,
      clientId: codeRow.client_id,
      userId: codeRow.user_id,
      scopes,
      resource: codeRow.resource,
      current,
      includeRefreshToken,
      checkFamilyUnrevoked: false,
    });
    if (!pair.ok) {
      return tokenError('server_error', 'Failed to issue tokens.', 500);
    }

    const responseBody: Record<string, unknown> = {
      access_token: pair.accessToken,
      token_type: 'Bearer',
      expires_in: ACCESS_TOKEN_TTL_SEC,
      scope: scopes.join(' '),
    };
    if (pair.refreshToken !== undefined) {
      responseBody.refresh_token = pair.refreshToken;
    }

    return jsonResponse(responseBody, 200, {
      ...OAUTH_CORS_HEADERS,
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
    });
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

    const client = await getOAuthClient(env.DB, tokenRow.client_id);
    if (!client || !parseGrantTypes(client.grant_types_json).includes('refresh_token')) {
      return tokenError(
        'unauthorized_client',
        'Client is not authorized for refresh_token grant.',
      );
    }

    // Reuse detection: presenting a previously rotated or revoked refresh token revokes its entire family
    // and clears rotated_at so in-flight guarded refresh inserts immediately abort.
    if (tokenRow.revoked_at !== null || tokenRow.rotated_at !== null) {
      await revokeTokenFamily(env.DB, tokenRow.family_id, current);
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
       WHERE token_hash = ? AND token_type = 'refresh'
         AND revoked_at IS NULL AND rotated_at IS NULL AND expires_at > ?`,
    )
      .bind(current, current, refreshHash, current)
      .run();

    if ((rotated.meta.changes ?? 0) !== 1) {
      await revokeTokenFamily(env.DB, tokenRow.family_id, current);
      return tokenError('invalid_grant', 'Refresh token rotation conflict. Token family revoked.');
    }

    const pair = await issueTokenPair(env.DB, {
      familyId: tokenRow.family_id,
      clientId: tokenRow.client_id,
      userId: tokenRow.user_id,
      scopes: nextScopes,
      resource: tokenRow.resource,
      current,
      includeRefreshToken: true,
      checkFamilyUnrevoked: true,
    });

    if (!pair.ok) {
      return tokenError(
        'invalid_grant',
        'Token family was revoked during refresh. Please re-authorize.',
      );
    }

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
