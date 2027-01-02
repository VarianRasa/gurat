import {
  bytesToBase64Url,
  nowSec,
  sha256Bytes,
  sha256Hex,
  timingSafeEqualStrings,
} from './security.ts';
import type { D1Database, PagesEnv } from './types.ts';

export const MCP_SCOPES = ['studio:read', 'studio:write', 'projects:write'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const ACCESS_TOKEN_TTL_SEC = 3600; // 1 hour
export const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 3600; // 30 days
export const AUTH_CODE_TTL_SEC = 300; // 5 minutes
export const MAX_API_KEYS_PER_USER = 25;

export interface McpPrincipal {
  userId: string;
  username: string;
  displayName: string;
  scopes: McpScope[];
  authKind: 'oauth' | 'api_key';
  clientId?: string;
  clientName?: string;
  keyId?: string;
}

export interface McpOAuthClientRow {
  id: string;
  client_name: string;
  redirect_uris_json: string;
  grant_types_json: string;
  token_endpoint_auth_method: string;
  client_uri: string | null;
  created_at: number;
  updated_at: number;
}

const MCP_SCOPE_SET = new Set<string>(MCP_SCOPES);
const PKCE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
const PKCE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;
const CUSTOM_SCHEME_RE = /^([a-z][a-z0-9+.-]{1,31}):\/\//i;
const FORBIDDEN_REDIRECT_SCHEMES = new Set([
  'javascript',
  'data',
  'vbscript',
  'file',
  'blob',
]);

export function parseAndValidateScopes(raw: string | string[] | undefined): McpScope[] | null {
  if (raw === undefined) {
    return [...MCP_SCOPES];
  }

  let tokens: string[];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return [...MCP_SCOPES];
    }
    tokens = trimmed.split(/\s+/);
  } else if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return null;
    }
    tokens = [];
    for (const item of raw) {
      if (typeof item !== 'string') return null;
      const trimmed = item.trim();
      if (!trimmed) return null;
      tokens.push(trimmed);
    }
  } else {
    return null;
  }

  const seen = new Set<McpScope>();
  for (const token of tokens) {
    if (!MCP_SCOPE_SET.has(token)) {
      return null;
    }
    seen.add(token as McpScope);
  }
  return seen.size > 0 ? MCP_SCOPES.filter((scope) => seen.has(scope)) : null;
}

export function isValidOAuthRedirectUri(raw: string): boolean {
  if (typeof raw !== 'string') return false;
  if (raw.length === 0 || raw.length > 2048) return false;
  if (/[\x00-\x20\x7f#]/.test(raw)) return false;

  const schemeMatch = CUSTOM_SCHEME_RE.exec(raw);
  if (!schemeMatch) return false;
  const scheme = schemeMatch[1].toLowerCase();
  if (FORBIDDEN_REDIRECT_SCHEMES.has(scheme)) return false;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }

  const parsedScheme = parsed.protocol.replace(/:$/, '').toLowerCase();
  if (FORBIDDEN_REDIRECT_SCHEMES.has(parsedScheme)) return false;
  if (parsed.username || parsed.password || parsed.hash) return false;

  if (parsedScheme === 'https') {
    return parsed.hostname.length > 0;
  }

  if (parsedScheme === 'http') {
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  }

  return true;
}

export function isValidClientUri(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || /[\x00-\x20\x7f]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === 'https:') return parsed.toString();
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isValidPkceChallenge(challenge: string): boolean {
  return typeof challenge === 'string' && PKCE_CHALLENGE_RE.test(challenge);
}

export async function verifyPkceS256(verifier: string, challenge: string): Promise<boolean> {
  if (typeof verifier !== 'string' || typeof challenge !== 'string') return false;
  if (!PKCE_VERIFIER_RE.test(verifier) || !PKCE_CHALLENGE_RE.test(challenge)) return false;
  const computed = bytesToBase64Url(await sha256Bytes(verifier));
  return timingSafeEqualStrings(computed, challenge);
}

export function parseStoredScopes(scopesJson: string): McpScope[] {
  try {
    const parsed: unknown = JSON.parse(scopesJson);
    if (!Array.isArray(parsed)) return [];
    const out: McpScope[] = [];
    for (const item of parsed) {
      if (typeof item === 'string' && MCP_SCOPE_SET.has(item)) {
        out.push(item as McpScope);
      }
    }
    return MCP_SCOPES.filter((scope) => out.includes(scope));
  } catch {
    return [];
  }
}

export function parseRedirectUris(redirectUrisJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(redirectUrisJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u): u is string => typeof u === 'string');
  } catch {
    return [];
  }
}

export function parseGrantTypes(grantTypesJson: string): string[] {
  try {
    const parsed: unknown = JSON.parse(grantTypesJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((g): g is string => typeof g === 'string');
  } catch {
    return [];
  }
}

export async function getOAuthClient(
  db: D1Database,
  clientId: string,
): Promise<McpOAuthClientRow | null> {
  if (!clientId || clientId.length > 128) return null;
  return db
    .prepare(
      `SELECT id, client_name, redirect_uris_json, grant_types_json,
              token_endpoint_auth_method, client_uri, created_at, updated_at
       FROM mcp_oauth_clients
       WHERE id = ?`,
    )
    .bind(clientId)
    .first<McpOAuthClientRow>();
}

export interface ValidatedAuthorizeParams {
  client: McpOAuthClientRow;
  redirectUri: string;
  scopes: McpScope[];
  state: string | null;
  codeChallenge: string;
  codeChallengeMethod: 'S256';
  resource: string | null;
}

export type ValidateAuthorizeResult =
  | { ok: true; value: ValidatedAuthorizeParams }
  | { ok: false; error: 'invalid_request' | 'invalid_client' | 'invalid_scope'; description: string };

export async function validateAuthorizeParams(
  db: D1Database,
  raw: {
    responseType: string;
    clientId: string;
    redirectUri: string;
    scope?: string;
    state?: string;
    codeChallenge: string;
    codeChallengeMethod: string;
    resource?: string;
  },
): Promise<ValidateAuthorizeResult> {
  if (raw.responseType !== 'code') {
    return { ok: false, error: 'invalid_request', description: 'response_type must be "code".' };
  }
  if (!raw.clientId || raw.clientId.length > 128) {
    return { ok: false, error: 'invalid_client', description: 'Valid client_id is required.' };
  }
  if (raw.codeChallengeMethod !== 'S256') {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'code_challenge_method must be "S256".',
    };
  }
  if (!isValidPkceChallenge(raw.codeChallenge)) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'Valid S256 code_challenge is required.',
    };
  }
  if (!isValidOAuthRedirectUri(raw.redirectUri)) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'Invalid or disallowed redirect_uri.',
    };
  }
  const scopes = parseAndValidateScopes(raw.scope);
  if (!scopes) {
    return {
      ok: false,
      error: 'invalid_scope',
      description: `Requested scope is invalid. Supported scopes: ${MCP_SCOPES.join(', ')}.`,
    };
  }

  const state = raw.state !== undefined && raw.state.length > 0 ? raw.state : null;
  if (state !== null && (state.length > 512 || /[\x00-\x1f\x7f]/.test(state))) {
    return { ok: false, error: 'invalid_request', description: 'Invalid state parameter.' };
  }

  const resource = raw.resource !== undefined && raw.resource.length > 0 ? raw.resource : null;
  if (resource !== null && (resource.length > 512 || /[\x00-\x20\x7f]/.test(resource))) {
    return { ok: false, error: 'invalid_request', description: 'Invalid resource parameter.' };
  }

  const client = await getOAuthClient(db, raw.clientId);
  if (!client) {
    return { ok: false, error: 'invalid_client', description: 'Unknown client_id.' };
  }

  const registeredUris = parseRedirectUris(client.redirect_uris_json);
  const exactMatch = registeredUris.some((uri) => timingSafeEqualStrings(uri, raw.redirectUri));
  if (!exactMatch) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'redirect_uri does not match a registered URI for this client.',
    };
  }

  return {
    ok: true,
    value: {
      client,
      redirectUri: raw.redirectUri,
      scopes,
      state,
      codeChallenge: raw.codeChallenge,
      codeChallengeMethod: 'S256',
      resource,
    },
  };
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1];
  if (token.length < 20 || token.length > 512) return null;
  return token;
}

export async function authenticateMcpBearer(
  request: Request,
  env: PagesEnv,
): Promise<McpPrincipal | null> {
  if (!env.DB) return null;
  const token = extractBearerToken(request);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const current = nowSec();

  if (token.startsWith('grt_pat_')) {
    const keyRow = await env.DB.prepare(
      `SELECT k.id, k.user_id, k.scopes_json, u.username, u.display_name
       FROM mcp_api_keys k
       INNER JOIN users u ON u.id = k.user_id
       WHERE k.key_hash = ? AND k.revoked_at IS NULL`,
    )
      .bind(tokenHash)
      .first<{
        id: string;
        user_id: string;
        scopes_json: string;
        username: string;
        display_name: string;
      }>();

    if (!keyRow) return null;
    const scopes = parseStoredScopes(keyRow.scopes_json);
    if (scopes.length === 0) return null;

    await env.DB.prepare(`UPDATE mcp_api_keys SET last_used_at = ? WHERE id = ?`)
      .bind(current, keyRow.id)
      .run()
      .catch(() => {});

    return {
      userId: keyRow.user_id,
      username: keyRow.username,
      displayName: keyRow.display_name,
      scopes,
      authKind: 'api_key',
      keyId: keyRow.id,
    };
  }

  const tokenRow = await env.DB.prepare(
    `SELECT t.token_hash, t.token_type, t.family_id, t.client_id, t.user_id,
            t.scopes_json, t.resource, t.expires_at, t.revoked_at, t.rotated_at,
            u.username, u.display_name, c.client_name
     FROM mcp_oauth_tokens t
     INNER JOIN users u ON u.id = t.user_id
     LEFT JOIN mcp_oauth_clients c ON c.id = t.client_id
     WHERE t.token_hash = ? AND t.token_type = 'access'
       AND t.revoked_at IS NULL AND t.expires_at > ?`,
  )
    .bind(tokenHash, current)
    .first<{
      token_hash: string;
      client_id: string;
      user_id: string;
      scopes_json: string;
      username: string;
      display_name: string;
      client_name: string | null;
    }>();

  if (!tokenRow) return null;
  const scopes = parseStoredScopes(tokenRow.scopes_json);
  if (scopes.length === 0) return null;

  await env.DB.prepare(`UPDATE mcp_oauth_tokens SET last_used_at = ? WHERE token_hash = ?`)
    .bind(current, tokenRow.token_hash)
    .run()
    .catch(() => {});

  return {
    userId: tokenRow.user_id,
    username: tokenRow.username,
    displayName: tokenRow.display_name,
    scopes,
    authKind: 'oauth',
    clientId: tokenRow.client_id,
    clientName: tokenRow.client_name ?? tokenRow.client_id,
  };
}

export function hasMcpScope(principal: McpPrincipal, required: McpScope): boolean {
  return principal.scopes.includes(required);
}

export async function readFormOrJsonBody(request: Request): Promise<Record<string, string> | null> {
  const contentType = (request.headers.get('Content-Type') ?? '').toLowerCase();
  try {
    if (contentType.includes('application/x-www-form-urlencoded')) {
      const text = await request.text();
      const params = new URLSearchParams(text);
      const out: Record<string, string> = {};
      for (const [k, v] of params.entries()) {
        out[k] = v;
      }
      return out;
    }

    const parsed: unknown = await request.json();
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') {
        out[k] = v;
      } else if (typeof v === 'number' || typeof v === 'boolean') {
        out[k] = String(v);
      }
    }
    return out;
  } catch {
    return null;
  }
}

export const OAUTH_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept',
};
