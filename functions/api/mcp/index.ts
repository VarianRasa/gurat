import { authenticateMcpBearer } from '../_lib/mcpAuth.ts';
import {
  MCP_PROTOCOL_VERSION,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  handleMcpJsonRpc,
} from '../_lib/mcpProtocol.ts';
import { getCanonicalAppOrigin } from '../_lib/security.ts';
import type { PagesContext, PagesEnv } from '../_lib/types.ts';

const MCP_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version',
};

function mcpJsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
      ...MCP_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function unauthorizedMcpResponse(request: Request, env: PagesEnv): Response {
  const origin = getCanonicalAppOrigin(request, env);
  const resourceMetadata = `${origin}/.well-known/oauth-protected-resource`;
  return mcpJsonResponse(
    {
      error: 'unauthorized',
      error_description: 'Valid Bearer access token or Personal API Key is required.',
    },
    401,
    {
      'WWW-Authenticate': `Bearer resource_metadata="${resourceMetadata}"`,
    },
  );
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: MCP_CORS_HEADERS });
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const principal = await authenticateMcpBearer(request, env);
  if (!principal) {
    return unauthorizedMcpResponse(request, env);
  }

  // Stateless Cloudflare Pages Free deployment does not hold open idle SSE streams.
  const accept = (request.headers.get('Accept') ?? '').toLowerCase();
  if (accept.includes('text/event-stream')) {
    return new Response(null, {
      status: 405,
      headers: {
        Allow: 'POST, OPTIONS',
        'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
        ...MCP_CORS_HEADERS,
      },
    });
  }

  return mcpJsonResponse({
    name: MCP_SERVER_NAME,
    version: MCP_SERVER_VERSION,
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: 'streamable-http',
    authKind: principal.authKind,
    scopes: principal.scopes,
  });
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const principal = await authenticateMcpBearer(request, env);
  if (!principal) {
    return unauthorizedMcpResponse(request, env);
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return mcpJsonResponse(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: request body must be valid JSON.' },
      },
      400,
    );
  }

  const response = await handleMcpJsonRpc(payload, { request, env, principal });
  if (response === null) {
    return new Response(null, {
      status: 202,
      headers: {
        'Cache-Control': 'no-store',
        'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
        ...MCP_CORS_HEADERS,
      },
    });
  }

  return mcpJsonResponse(response, 200);
}
