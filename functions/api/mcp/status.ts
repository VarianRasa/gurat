import { getSessionUser } from '../_lib/auth.ts';
import { fetchLiveBridgeStatus } from '../_lib/mcpBridge.ts';
import { errorResponse, jsonResponse, nowSec } from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

async function readActiveGrantCount(env: PagesContext['env'], userId: string): Promise<number> {
  if (!env.DB) return 0;
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(DISTINCT client_id) AS cnt
       FROM mcp_oauth_tokens
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`,
    )
      .bind(userId, nowSec())
      .first<{ cnt: number }>();
    return typeof row?.cnt === 'number' && Number.isFinite(row.cnt) ? row.cnt : 0;
  } catch {
    // Gracefully return 0 when migration 0005_ai_mcp_oauth.sql has not been applied yet.
    return 0;
  }
}

async function readActiveKeyCount(env: PagesContext['env'], userId: string): Promise<number> {
  if (!env.DB) return 0;
  try {
    const row = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt
       FROM mcp_api_keys
       WHERE user_id = ? AND revoked_at IS NULL`,
    )
      .bind(userId)
      .first<{ cnt: number }>();
    return typeof row?.cnt === 'number' && Number.isFinite(row.cnt) ? row.cnt : 0;
  } catch {
    // Gracefully return 0 when migration 0005_ai_mcp_oauth.sql has not been applied yet.
    return 0;
  }
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Authentication required.', 401);
  }

  const [activeGrantCount, activeKeyCount] = await Promise.all([
    readActiveGrantCount(env, user.id),
    readActiveKeyCount(env, user.id),
  ]);
  const hasActiveMcpCredentials = activeGrantCount > 0 || activeKeyCount > 0;

  // Avoid waking a Durable Object for ordinary users with no active MCP credentials.
  const url = new URL(request.url);
  const checkLive = hasActiveMcpCredentials || url.searchParams.get('checkLive') === '1';
  const liveStatus = checkLive
    ? await fetchLiveBridgeStatus(env, request, user.id)
    : { liveConnected: false, connectedTabs: [] };

  return jsonResponse(
    {
      hasActiveMcpCredentials,
      activeGrantCount,
      activeKeyCount,
      liveConnected: liveStatus.liveConnected,
      connectedTabs: liveStatus.connectedTabs,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
