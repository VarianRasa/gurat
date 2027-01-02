import { getSessionUser } from '../_lib/auth.ts';
import {
  MAX_API_KEYS_PER_USER,
  parseAndValidateScopes,
  parseStoredScopes,
} from '../_lib/mcpAuth.ts';
import {
  checkRateLimit,
  errorResponse,
  generateOpaqueToken,
  generateUuid,
  jsonResponse,
  nowSec,
  readJsonBody,
  sanitizeText,
  sha256Hex,
  validateCsrfOrigin,
} from '../_lib/security.ts';
import { toIsoFromUnixSec, type PagesContext } from '../_lib/types.ts';

interface ApiKeyListRow {
  id: string;
  name: string;
  key_prefix: string;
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
    `SELECT id, name, key_prefix, scopes_json, created_at, last_used_at
     FROM mcp_api_keys
     WHERE user_id = ? AND revoked_at IS NULL
     ORDER BY created_at DESC`,
  )
    .bind(user.id)
    .all<ApiKeyListRow>();

  const keys = res.results.map((row) => ({
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes: parseStoredScopes(row.scopes_json),
    createdAt: toIsoFromUnixSec(row.created_at),
    lastUsedAt: row.last_used_at !== null ? toIsoFromUnixSec(row.last_used_at) : null,
  }));

  return jsonResponse({ keys }, 200, { 'Cache-Control': 'private, no-store' });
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

  const limit = await checkRateLimit(env.DB, `mcp_keys_create:${user.id}`, 20, 3600);
  if (!limit.allowed) {
    return errorResponse(
      'Too many API key requests. Please try again later.',
      429,
      undefined,
      { 'Retry-After': String(limit.retryAfterSec) },
    );
  }

  const body = await readJsonBody<{ name?: unknown; scopes?: unknown }>(request);
  if (!body) {
    return errorResponse('Invalid JSON payload.', 400);
  }

  const name = sanitizeText(body.name, 80);
  if (name.length === 0) {
    return errorResponse('Key name is required.', 400);
  }

  const scopes =
    body.scopes === undefined
      ? parseAndValidateScopes(undefined)
      : typeof body.scopes === 'string' || Array.isArray(body.scopes)
        ? parseAndValidateScopes(body.scopes as string | string[])
        : null;
  if (!scopes) {
    return errorResponse('Invalid scopes requested.', 400);
  }

  const countRow = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt
     FROM mcp_api_keys
     WHERE user_id = ? AND revoked_at IS NULL`,
  )
    .bind(user.id)
    .first<{ cnt: number }>();

  if ((countRow?.cnt ?? 0) >= MAX_API_KEYS_PER_USER) {
    return errorResponse(
      `Maximum of ${MAX_API_KEYS_PER_USER} active API keys reached. Revoke an unused key first.`,
      409,
    );
  }

  const id = generateUuid();
  const token = `grt_pat_${generateOpaqueToken(32)}`;
  const keyHash = await sha256Hex(token);
  const keyPrefix = token.slice(0, 14);
  const createdAt = nowSec();

  await env.DB.prepare(
    `INSERT INTO mcp_api_keys (
       id, user_id, name, key_hash, key_prefix, scopes_json, created_at, last_used_at, revoked_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
  )
    .bind(id, user.id, name, keyHash, keyPrefix, JSON.stringify(scopes), createdAt)
    .run();

  return jsonResponse(
    {
      key: {
        id,
        name,
        keyPrefix,
        scopes,
        createdAt: toIsoFromUnixSec(createdAt),
        lastUsedAt: null,
      },
      token,
    },
    201,
    { 'Cache-Control': 'private, no-store' },
  );
}
