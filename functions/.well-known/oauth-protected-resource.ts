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
      resource: `${origin}/api/mcp`,
      authorization_servers: [origin],
      scopes_supported: [...MCP_SCOPES],
      bearer_methods_supported: ['header'],
      resource_name: 'Gurat 3D Sketch Studio MCP',
    },
    200,
    {
      ...OAUTH_CORS_HEADERS,
      'Cache-Control': 'public, max-age=300',
    },
  );
}
