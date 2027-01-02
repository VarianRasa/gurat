import {
  isValidClientUri,
  isValidOAuthRedirectUri,
  MCP_SCOPES,
  OAUTH_CORS_HEADERS,
} from '../_lib/mcpAuth.ts';
import {
  checkRateLimit,
  generateOpaqueToken,
  getClientIpHash,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

const ALLOWED_GRANT_TYPES = new Set(['authorization_code', 'refresh_token']);
const MAX_REDIRECT_URIS = 10;

function oauthRegisterError(error: string, description: string, status = 400): Response {
  return jsonResponse(
    { error, error_description: description },
    status,
    { ...OAUTH_CORS_HEADERS, 'Cache-Control': 'no-store' },
  );
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return oauthRegisterError('server_error', 'Backend database is not configured.', 503);
  }

  const ipHash = await getClientIpHash(request);
  const limit = await checkRateLimit(env.DB, `oauth_register:${ipHash}`, 20, 3600);
  if (!limit.allowed) {
    return jsonResponse(
      { error: 'temporarily_unavailable', error_description: 'Too many registration requests.' },
      429,
      {
        ...OAUTH_CORS_HEADERS,
        'Cache-Control': 'no-store',
        'Retry-After': String(limit.retryAfterSec),
      },
    );
  }

  const body = await readJsonBody<{
    client_name?: unknown;
    redirect_uris?: unknown;
    grant_types?: unknown;
    token_endpoint_auth_method?: unknown;
    client_uri?: unknown;
  }>(request);
  if (!body) {
    return oauthRegisterError('invalid_client_metadata', 'Invalid JSON registration payload.');
  }

  if (
    !Array.isArray(body.redirect_uris) ||
    body.redirect_uris.length === 0 ||
    body.redirect_uris.length > MAX_REDIRECT_URIS
  ) {
    return oauthRegisterError(
      'invalid_redirect_uri',
      `redirect_uris must be a non-empty array of up to ${MAX_REDIRECT_URIS} URIs.`,
    );
  }

  const redirectUris: string[] = [];
  for (const rawUri of body.redirect_uris) {
    if (typeof rawUri !== 'string' || !isValidOAuthRedirectUri(rawUri)) {
      return oauthRegisterError(
        'invalid_redirect_uri',
        'All redirect_uris must use loopback http://, https://, or a safe custom URI scheme.',
      );
    }
    if (!redirectUris.includes(rawUri)) {
      redirectUris.push(rawUri);
    }
  }

  let grantTypes: string[] = ['authorization_code', 'refresh_token'];
  if (body.grant_types !== undefined) {
    if (!Array.isArray(body.grant_types) || body.grant_types.length === 0) {
      return oauthRegisterError('invalid_client_metadata', 'grant_types must be a non-empty array.');
    }
    const nextGrants: string[] = [];
    for (const gt of body.grant_types) {
      if (typeof gt !== 'string' || !ALLOWED_GRANT_TYPES.has(gt)) {
        return oauthRegisterError(
          'invalid_client_metadata',
          'Only authorization_code and refresh_token grant types are supported.',
        );
      }
      if (!nextGrants.includes(gt)) nextGrants.push(gt);
    }
    if (!nextGrants.includes('authorization_code')) {
      return oauthRegisterError(
        'invalid_client_metadata',
        'authorization_code must be included in grant_types.',
      );
    }
    grantTypes = nextGrants;
  }

  if (
    body.token_endpoint_auth_method !== undefined &&
    body.token_endpoint_auth_method !== 'none'
  ) {
    return oauthRegisterError(
      'invalid_client_metadata',
      'Only public PKCE clients (token_endpoint_auth_method="none") are supported.',
    );
  }

  const clientName = sanitizeText(body.client_name, 100) || 'MCP Client';
  const clientUri = body.client_uri !== undefined ? isValidClientUri(body.client_uri) : null;
  const clientId = `grt_cli_${generateOpaqueToken(18)}`;
  const createdAt = nowSec();

  await env.DB.prepare(
    `INSERT INTO mcp_oauth_clients (
       id, client_name, redirect_uris_json, grant_types_json,
       token_endpoint_auth_method, client_uri, created_at, updated_at
     ) VALUES (?, ?, ?, ?, 'none', ?, ?, ?)`,
  )
    .bind(
      clientId,
      clientName,
      JSON.stringify(redirectUris),
      JSON.stringify(grantTypes),
      clientUri,
      createdAt,
      createdAt,
    )
    .run();

  return jsonResponse(
    {
      client_id: clientId,
      client_id_issued_at: createdAt,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: grantTypes,
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      ...(clientUri ? { client_uri: clientUri } : {}),
      scope: MCP_SCOPES.join(' '),
    },
    201,
    { ...OAUTH_CORS_HEADERS, 'Cache-Control': 'no-store' },
  );
}
