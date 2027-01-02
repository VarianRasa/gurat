import { getSessionUser } from '../_lib/auth.ts';
import {
  AUTH_CODE_TTL_SEC,
  validateAuthorizeParams,
} from '../_lib/mcpAuth.ts';
import {
  checkRateLimit,
  errorResponse,
  generateOpaqueToken,
  getCanonicalAppOrigin,
  jsonResponse,
  nowSec,
  readJsonBody,
  sha256Hex,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

function buildRedirectWithParams(
  baseUri: string,
  params: Record<string, string | null | undefined>,
): string {
  const url = new URL(baseUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined && value.length > 0) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const reqUrl = new URL(request.url);
  const sp = reqUrl.searchParams;
  const validation = await validateAuthorizeParams(env.DB, {
    responseType: sp.get('response_type') ?? '',
    clientId: sp.get('client_id') ?? '',
    redirectUri: sp.get('redirect_uri') ?? '',
    scope: sp.get('scope') ?? undefined,
    state: sp.get('state') ?? undefined,
    codeChallenge: sp.get('code_challenge') ?? '',
    codeChallengeMethod: sp.get('code_challenge_method') ?? '',
    resource: sp.get('resource') ?? undefined,
  });

  if (!validation.ok) {
    return jsonResponse(
      { error: validation.error, error_description: validation.description },
      400,
      { 'Cache-Control': 'no-store' },
    );
  }

  const { client, redirectUri, scopes, state, codeChallenge, codeChallengeMethod, resource } =
    validation.value;

  const accept = (request.headers.get('Accept') ?? '').toLowerCase();
  const wantsJson = accept.includes('application/json') || sp.get('format') === 'json';
  if (wantsJson) {
    return jsonResponse(
      {
        ok: true,
        client: {
          id: client.id,
          name: client.client_name,
          uri: client.client_uri,
        },
        redirectUri,
        scopes,
        state,
        codeChallengeMethod,
        resource,
      },
      200,
      { 'Cache-Control': 'private, no-store' },
    );
  }

  const origin = getCanonicalAppOrigin(request, env);
  const consentUrl = new URL('/oauth/consent', origin);
  consentUrl.searchParams.set('response_type', 'code');
  consentUrl.searchParams.set('client_id', client.id);
  consentUrl.searchParams.set('redirect_uri', redirectUri);
  consentUrl.searchParams.set('scope', scopes.join(' '));
  consentUrl.searchParams.set('code_challenge', codeChallenge);
  consentUrl.searchParams.set('code_challenge_method', codeChallengeMethod);
  if (state) consentUrl.searchParams.set('state', state);
  if (resource) consentUrl.searchParams.set('resource', resource);

  return new Response(null, {
    status: 302,
    headers: {
      Location: consentUrl.toString(),
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const limit = await checkRateLimit(env.DB, `oauth_authorize:${user.id}`, 60, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many authorization requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{
    decision?: unknown;
    response_type?: unknown;
    client_id?: unknown;
    redirect_uri?: unknown;
    scope?: unknown;
    state?: unknown;
    code_challenge?: unknown;
    code_challenge_method?: unknown;
    resource?: unknown;
  }>(request);

  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  if (body.decision !== 'approve' && body.decision !== 'deny') {
    return errorResponse('decision must be "approve" or "deny".', 400);
  }

  if (body.scope !== undefined && typeof body.scope !== 'string') {
    return jsonResponse(
      { error: 'invalid_scope', error_description: 'scope must be a string.' },
      400,
      { 'Cache-Control': 'no-store' },
    );
  }

  const validation = await validateAuthorizeParams(env.DB, {
    responseType: typeof body.response_type === 'string' ? body.response_type : '',
    clientId: typeof body.client_id === 'string' ? body.client_id : '',
    redirectUri: typeof body.redirect_uri === 'string' ? body.redirect_uri : '',
    scope: body.scope,
    state: typeof body.state === 'string' ? body.state : undefined,
    codeChallenge: typeof body.code_challenge === 'string' ? body.code_challenge : '',
    codeChallengeMethod:
      typeof body.code_challenge_method === 'string' ? body.code_challenge_method : '',
    resource: typeof body.resource === 'string' ? body.resource : undefined,
  });

  if (!validation.ok) {
    return jsonResponse(
      { error: validation.error, error_description: validation.description },
      400,
      { 'Cache-Control': 'no-store' },
    );
  }

  const { client, redirectUri, scopes, state, codeChallenge, codeChallengeMethod, resource } =
    validation.value;

  if (body.decision === 'deny') {
    const redirectUrl = buildRedirectWithParams(redirectUri, {
      error: 'access_denied',
      error_description: 'The user denied the authorization request.',
      state,
    });
    return jsonResponse({ ok: true, redirectUrl }, 200, { 'Cache-Control': 'private, no-store' });
  }

  const code = `grt_code_${generateOpaqueToken(32)}`;
  const codeHash = await sha256Hex(code);
  const current = nowSec();
  const expiresAt = current + AUTH_CODE_TTL_SEC;

  await env.DB.prepare(
    `INSERT INTO mcp_oauth_codes (
       code_hash, client_id, user_id, redirect_uri, scopes_json,
       code_challenge, code_challenge_method, resource, expires_at, used_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
  )
    .bind(
      codeHash,
      client.id,
      user.id,
      redirectUri,
      JSON.stringify(scopes),
      codeChallenge,
      codeChallengeMethod,
      resource,
      expiresAt,
      current,
    )
    .run();

  const redirectUrl = buildRedirectWithParams(redirectUri, {
    code,
    state,
  });

  return jsonResponse({ ok: true, redirectUrl }, 200, { 'Cache-Control': 'private, no-store' });
}
