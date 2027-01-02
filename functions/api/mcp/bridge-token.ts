import { getSessionUser } from '../_lib/auth.ts';
import {
  AGENT_BRIDGE_TOKEN_TTL_SEC,
  getAgentBridgeSecret,
  resolveAgentBridgeWsUrl,
  signAgentBridgeToken,
} from '../_lib/mcpBridge.ts';
import {
  checkRateLimit,
  errorResponse,
  jsonResponse,
  nowSec,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import type { PagesContext } from '../_lib/types.ts';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const csrfErr = validateCsrfOrigin(request, env);
  if (csrfErr) return csrfErr;

  if (!env.DB) {
    return errorResponse('Backend database is not configured.', 503);
  }

  const secret = getAgentBridgeSecret(env);
  if (!secret) {
    return errorResponse('Live bridge service is not configured.', 503);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return errorResponse('Sign in with a Gurat account to connect the live bridge.', 401);
  }

  const limit = await checkRateLimit(env.DB, `mcp_bridge_token:${user.id}`, 60, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many live bridge token requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const current = nowSec();
  const expiresAt = current + AGENT_BRIDGE_TOKEN_TTL_SEC;
  const token = await signAgentBridgeToken(
    {
      userId: user.id,
      purpose: 'agent-bridge',
      iat: current,
      exp: expiresAt,
    },
    secret,
  );
  const wsUrl = resolveAgentBridgeWsUrl(env, request);

  return jsonResponse(
    {
      wsUrl,
      token,
      expiresAt,
    },
    200,
    { 'Cache-Control': 'private, no-store' },
  );
}
