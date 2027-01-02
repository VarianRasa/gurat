import { MCP_SCOPES, OAUTH_CORS_HEADERS } from '../api/_lib/mcpAuth.ts';
import { getCanonicalAppOrigin, jsonResponse } from '../api/_lib/security.ts';
import type { PagesContext } from '../api/_lib/types.ts';

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: OAUTH_CORS_HEADERS });
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const origin = getCanonicalAppOrigin(request, env);
  return jsonResponse(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/api/oauth/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      revocation_endpoint: `${origin}/api/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      scopes_supported: [...MCP_SCOPES],
      service_documentation: origin,
    },
    200,
    {
      ...OAUTH_CORS_HEADERS,
      'Cache-Control': 'public, max-age=300',
    },
  );
}
