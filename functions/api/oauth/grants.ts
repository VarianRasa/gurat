import { getSessionUser } from '../_lib/auth.ts';
import { MCP_SCOPES, parseStoredScopes, type McpScope } from '../_lib/mcpAuth.ts';
import { errorResponse, jsonResponse, nowSec } from '../_lib/security.ts';
import { toIsoFromUnixSec, type PagesContext } from '../_lib/types.ts';

interface GrantQueryRow {
  client_id: string;
  client_name: string | null;
  scopes_json: string;
  created_at: number;
  last_used_at: number | null;
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const res = await env.DB.prepare(
    `SELECT t.client_id, c.client_name, t.scopes_json, t.created_at, t.last_used_at
     FROM mcp_oauth_tokens t
     LEFT JOIN mcp_oauth_clients c ON c.id = t.client_id
     WHERE t.user_id = ? AND t.revoked_at IS NULL AND t.expires_at > ?
     ORDER BY t.created_at DESC`,
  )
    .bind(user.id, nowSec())
    .all<GrantQueryRow>();

  const grouped = new Map<
    string,
    {
      clientId: string;
      clientName: string;
      scopes: Set<McpScope>;
      createdAt: number;
      lastUsedAt: number | null;
    }
  >();

  for (const row of res.results) {
    const existing = grouped.get(row.client_id);
    const parsedScopes = parseStoredScopes(row.scopes_json);
    if (!existing) {
      grouped.set(row.client_id, {
        clientId: row.client_id,
        clientName: row.client_name ?? row.client_id,
        scopes: new Set<McpScope>(parsedScopes),
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
      });
    } else {
      for (const s of parsedScopes) existing.scopes.add(s);
      if (row.created_at < existing.createdAt) existing.createdAt = row.created_at;
      if (
        row.last_used_at !== null &&
        (existing.lastUsedAt === null || row.last_used_at > existing.lastUsedAt)
      ) {
        existing.lastUsedAt = row.last_used_at;
      }
    }
  }

  const grants = Array.from(grouped.values()).map((entry) => ({
    id: entry.clientId,
    clientId: entry.clientId,
    clientName: entry.clientName,
    scopes: MCP_SCOPES.filter((scope) => entry.scopes.has(scope)),
    createdAt: toIsoFromUnixSec(entry.createdAt),
    lastUsedAt: entry.lastUsedAt !== null ? toIsoFromUnixSec(entry.lastUsedAt) : null,
  }));

  return jsonResponse({ grants }, 200, { 'Cache-Control': 'private, no-store' });
}
