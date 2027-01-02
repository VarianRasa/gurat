import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { onRequestGet as protectedResourceGet } from '../../functions/.well-known/oauth-protected-resource.ts';
import { onRequestGet as authServerGet } from '../../functions/.well-known/oauth-authorization-server.ts';
import {
  ACCESS_TOKEN_TTL_SEC,
  AUTH_CODE_TTL_SEC,
  MCP_SCOPES,
  REFRESH_TOKEN_TTL_SEC,
  authenticateMcpBearer,
  hasMcpScope,
  isValidOAuthRedirectUri,
  parseAndValidateScopes,
  verifyPkceS256,
} from '../../functions/api/_lib/mcpAuth.ts';
import {
  bytesToBase64Url,
  generateOpaqueToken,
  nowSec,
  sha256Bytes,
  sha256Hex,
} from '../../functions/api/_lib/security.ts';
import { onRequestPost as registerUserPost } from '../../functions/api/auth/register.ts';
import { onRequestPost as oauthRegisterPost } from '../../functions/api/oauth/register.ts';
import {
  onRequestGet as oauthAuthorizeGet,
  onRequestPost as oauthAuthorizePost,
} from '../../functions/api/oauth/authorize.ts';
import { onRequestPost as oauthTokenPost } from '../../functions/api/oauth/token.ts';
import { onRequestPost as oauthRevokePost } from '../../functions/api/oauth/revoke.ts';
import { onRequestGet as oauthGrantsGet } from '../../functions/api/oauth/grants.ts';
import {
  onRequestGet as mcpKeysGet,
  onRequestPost as mcpKeysPost,
} from '../../functions/api/mcp/keys.ts';
import { onRequestDelete as mcpKeyDelete } from '../../functions/api/mcp/keys/[id].ts';
import { onRequestGet as mcpStatusGet } from '../../functions/api/mcp/status.ts';
import { OAuthConsentView } from '../../src/ui/components/OAuthConsentView.tsx';
import oauthConsentRaw from '../../src/ui/components/OAuthConsentView.tsx?raw';
import { useGuratStore } from '../../src/ui/store/useGuratStore.ts';
import { createTestEnv, extractCookiePair, makeJsonRequest } from './_helpers/mockEnv.ts';

async function registerAndGetCookie(
  env: ReturnType<typeof createTestEnv>['env'],
  username: string,
  email: string,
): Promise<{ cookie: string; userId: string }> {
  const res = await registerUserPost({
    request: makeJsonRequest(
      '/api/auth/register',
      'POST',
      {
        username,
        email,
        displayName: username.toUpperCase(),
        password: 'super-safe-password-123',
      },
      { ip: '198.51.100.10' },
    ),
    env,
    params: {},
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { user: { id: string } };
  const cookie = extractCookiePair(res, 'gurat_session');
  expect(cookie).toContain('gurat_session=');
  return { cookie, userId: body.user.id };
}

async function makePkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = generateOpaqueToken(48);
  const challenge = bytesToBase64Url(await sha256Bytes(verifier));
  return { verifier, challenge };
}

function makeFormRequest(
  path: string,
  form: Record<string, string>,
  options: { ip?: string; headers?: Record<string, string> } = {},
): Request {
  const url = path.startsWith('http') ? path : `https://gurat.pages.dev${path}`;
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/x-www-form-urlencoded');
  if (options.ip) {
    headers.set('CF-Connecting-IP', options.ip);
  }
  return new Request(url, {
    method: 'POST',
    headers,
    body: new URLSearchParams(form).toString(),
  });
}

describe('Task 8: MCP OAuth 2.1 PKCE server, discovery, Personal API Keys & Consent UI', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
    useGuratStore.setState({
      currentUser: null,
      locale: 'en',
      authModalOpen: false,
      authModalMode: 'login',
    });
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('publishes valid RFC 9728 and RFC 8414 discovery metadata', async () => {
    const { env } = createTestEnv();

    const prRes = await protectedResourceGet({
      request: new Request('https://gurat.pages.dev/.well-known/oauth-protected-resource'),
      env,
      params: {},
    });
    expect(prRes.status).toBe(200);
    const pr = (await prRes.json()) as Record<string, unknown>;
    expect(pr.resource).toBe('https://gurat.pages.dev/api/mcp');
    expect(pr.authorization_servers).toEqual(['https://gurat.pages.dev']);
    expect(pr.scopes_supported).toEqual([...MCP_SCOPES]);
    expect(pr.bearer_methods_supported).toEqual(['header']);

    const asRes = await authServerGet({
      request: new Request('https://gurat.pages.dev/.well-known/oauth-authorization-server'),
      env,
      params: {},
    });
    expect(asRes.status).toBe(200);
    const asMeta = (await asRes.json()) as Record<string, unknown>;
    expect(asMeta.issuer).toBe('https://gurat.pages.dev');
    expect(asMeta.authorization_endpoint).toBe('https://gurat.pages.dev/api/oauth/authorize');
    expect(asMeta.token_endpoint).toBe('https://gurat.pages.dev/api/oauth/token');
    expect(asMeta.registration_endpoint).toBe('https://gurat.pages.dev/api/oauth/register');
    expect(asMeta.revocation_endpoint).toBe('https://gurat.pages.dev/api/oauth/revoke');
    expect(asMeta.code_challenge_methods_supported).toEqual(['S256']);
    expect(asMeta.scopes_supported).toEqual([...MCP_SCOPES]);
    expect(asMeta.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
  });

  it('validates redirect URIs, scopes, and PKCE S256 strictly', async () => {
    expect(isValidOAuthRedirectUri('http://127.0.0.1:4321/cb')).toBe(true);
    expect(isValidOAuthRedirectUri('http://localhost:8080/oauth/callback')).toBe(true);
    expect(isValidOAuthRedirectUri('https://agent.example/cb')).toBe(true);
    expect(isValidOAuthRedirectUri('cursor://anysphere.cursor-retrieval/oauth/callback')).toBe(true);

    expect(isValidOAuthRedirectUri('http://evil.example/cb')).toBe(false);
    expect(isValidOAuthRedirectUri('http://127.0.0.1.evil.example/cb')).toBe(false);
    expect(isValidOAuthRedirectUri('http://evil.example@127.0.0.1/cb')).toBe(false);
    expect(isValidOAuthRedirectUri('https://user:pass@agent.example/cb')).toBe(false);
    expect(isValidOAuthRedirectUri('https://agent.example/cb#frag')).toBe(false);
    expect(isValidOAuthRedirectUri('javascript:alert(1)')).toBe(false);
    expect(isValidOAuthRedirectUri('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isValidOAuthRedirectUri('vbscript:msgbox(1)')).toBe(false);
    expect(isValidOAuthRedirectUri('file:///etc/passwd')).toBe(false);
    expect(isValidOAuthRedirectUri('blob:https://gurat.pages.dev/123')).toBe(false);

    expect(parseAndValidateScopes(undefined)).toEqual([...MCP_SCOPES]);
    expect(parseAndValidateScopes('studio:read projects:write')).toEqual([
      'studio:read',
      'projects:write',
    ]);
    expect(parseAndValidateScopes('studio:read studio:read')).toEqual(['studio:read']);
    expect(parseAndValidateScopes('studio:read admin:root')).toBeNull();
    expect(parseAndValidateScopes([])).toBeNull();

    const { verifier, challenge } = await makePkcePair();
    expect(await verifyPkceS256(verifier, challenge)).toBe(true);
    expect(await verifyPkceS256(`${verifier}x`, challenge)).toBe(false);
    expect(await verifyPkceS256('short', challenge)).toBe(false);

    expect(ACCESS_TOKEN_TTL_SEC).toBe(3600);
    expect(REFRESH_TOKEN_TTL_SEC).toBe(30 * 24 * 3600);
    expect(AUTH_CODE_TTL_SEC).toBe(300);
  });

  it('registers valid dynamic clients and rejects unsafe redirect URIs', async () => {
    const { env } = createTestEnv();

    const okRes = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Claude Code CLI',
          redirect_uris: [
            'http://127.0.0.1:4321/cb',
            'http://localhost:8080/cb',
            'https://agent.example/cb',
            'vscode://gurat.mcp/callback',
          ],
        },
        { ip: '203.0.113.5' },
      ),
      env,
      params: {},
    });
    expect(okRes.status).toBe(201);
    const created = (await okRes.json()) as {
      client_id: string;
      client_name: string;
      redirect_uris: string[];
      token_endpoint_auth_method: string;
    };
    expect(created.client_id).toMatch(/^grt_cli_/);
    expect(created.client_name).toBe('Claude Code CLI');
    expect(created.redirect_uris).toHaveLength(4);
    expect(created.token_endpoint_auth_method).toBe('none');

    for (const badUri of [
      'http://evil.example/cb',
      'javascript:alert(1)',
      'data:text/html,<svg onload=alert(1)>',
    ]) {
      const badRes = await oauthRegisterPost({
        request: makeJsonRequest(
          '/api/oauth/register',
          'POST',
          {
            client_name: 'Bad Client',
            redirect_uris: [badUri],
          },
          { ip: '203.0.113.5' },
        ),
        env,
        params: {},
      });
      expect(badRes.status).toBe(400);
    }

    const badMethod = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Confidential Client',
          redirect_uris: ['https://agent.example/cb'],
          token_endpoint_auth_method: 'client_secret_basic',
        },
        { ip: '203.0.113.5' },
      ),
      env,
      params: {},
    });
    expect(badMethod.status).toBe(400);
  });

  it('completes full OAuth 2.1 PKCE round-trip with hash-only storage and blocks replay/wrong verifier/wrong redirect', async () => {
    const { env, db } = createTestEnv();
    const { cookie, userId } = await registerAndGetCookie(env, 'artist1', 'artist1@example.com');

    // 1. Register client
    const regRes = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Cursor MCP',
          redirect_uris: ['http://127.0.0.1:4321/cb', 'https://agent.example/cb'],
        },
        { ip: '203.0.113.9' },
      ),
      env,
      params: {},
    });
    const client = (await regRes.json()) as { client_id: string };
    const { verifier, challenge } = await makePkcePair();

    // 2. Reject plain PKCE and missing PKCE on GET /api/oauth/authorize
    const plainRes = await oauthAuthorizeGet({
      request: new Request(
        `https://gurat.pages.dev/api/oauth/authorize?response_type=code&client_id=${client.client_id}&redirect_uri=${encodeURIComponent('http://127.0.0.1:4321/cb')}&code_challenge=${challenge}&code_challenge_method=plain`,
      ),
      env,
      params: {},
    });
    expect(plainRes.status).toBe(400);

    // 3. GET /api/oauth/authorize redirects browser to /oauth/consent?...
    const authQuery = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: 'http://127.0.0.1:4321/cb',
      scope: 'studio:read studio:write',
      state: 'xyz-state-123',
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });
    const getAuthRes = await oauthAuthorizeGet({
      request: new Request(`https://gurat.pages.dev/api/oauth/authorize?${authQuery.toString()}`),
      env,
      params: {},
    });
    expect(getAuthRes.status).toBe(302);
    const consentLocation = new URL(getAuthRes.headers.get('Location') ?? '');
    expect(consentLocation.pathname).toBe('/oauth/consent');
    expect(consentLocation.searchParams.get('client_id')).toBe(client.client_id);

    // 4. GET with Accept: application/json returns validated metadata
    const metaRes = await oauthAuthorizeGet({
      request: new Request(`https://gurat.pages.dev/api/oauth/authorize?${authQuery.toString()}`, {
        headers: { Accept: 'application/json' },
      }),
      env,
      params: {},
    });
    expect(metaRes.status).toBe(200);
    const meta = (await metaRes.json()) as {
      ok: boolean;
      client: { id: string; name: string };
      scopes: string[];
    };
    expect(meta.ok).toBe(true);
    expect(meta.client.name).toBe('Cursor MCP');
    expect(meta.scopes).toEqual(['studio:read', 'studio:write']);

    // 5. Reject CSRF cross-origin POST /api/oauth/authorize
    const csrfRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read studio:write',
          state: 'xyz-state-123',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
        { cookie, origin: 'https://evil.example' },
      ),
      env,
      params: {},
    });
    expect(csrfRes.status).toBe(403);

    // 6. Deny path returns error=access_denied
    const denyRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'deny',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read studio:write',
          state: 'xyz-state-123',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(denyRes.status).toBe(200);
    const denyUrl = new URL(((await denyRes.json()) as { redirectUrl: string }).redirectUrl);
    expect(denyUrl.searchParams.get('error')).toBe('access_denied');
    expect(denyUrl.searchParams.get('state')).toBe('xyz-state-123');

    // 7. Approve path issues hashed single-use code
    const approveRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read studio:write',
          state: 'xyz-state-123',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(approveRes.status).toBe(200);
    const approveUrl = new URL(((await approveRes.json()) as { redirectUrl: string }).redirectUrl);
    const authCode = approveUrl.searchParams.get('code') ?? '';
    expect(authCode.length).toBeGreaterThan(20);
    expect(approveUrl.searchParams.get('state')).toBe('xyz-state-123');

    // Ensure plaintext code is NEVER stored in D1
    expect(db.mcpOauthCodes).toHaveLength(1);
    expect(db.mcpOauthCodes[0].code_hash).toBe(await sha256Hex(authCode));
    expect(db.mcpOauthCodes[0].code_hash).not.toBe(authCode);

    // 8. Wrong code_verifier MUST fail with 400 invalid_grant
    const wrongVerifierRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: authCode,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: generateOpaqueToken(48),
      }),
      env,
      params: {},
    });
    expect(wrongVerifierRes.status).toBe(400);
    expect(((await wrongVerifierRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 9. Mismatched redirect_uri MUST fail with 400 invalid_grant
    const wrongRedirectRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: authCode,
        client_id: client.client_id,
        redirect_uri: 'https://agent.example/cb',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    expect(wrongRedirectRes.status).toBe(400);
    expect(((await wrongRedirectRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 10. Valid form-encoded exchange succeeds and stores ONLY hashes in D1
    const tokenRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: authCode,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    expect(tokenRes.status).toBe(200);
    const tokens1 = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
      expires_in: number;
      scope: string;
    };
    expect(tokens1.token_type).toBe('Bearer');
    expect(tokens1.expires_in).toBe(ACCESS_TOKEN_TTL_SEC);
    expect(tokens1.scope).toBe('studio:read studio:write');

    const storedHashes = db.mcpOauthTokens.map((t) => t.token_hash);
    expect(storedHashes).toContain(await sha256Hex(tokens1.access_token));
    expect(storedHashes).toContain(await sha256Hex(tokens1.refresh_token));
    expect(storedHashes).not.toContain(tokens1.access_token);
    expect(storedHashes).not.toContain(tokens1.refresh_token);

    // 11. Replaying used authorization code MUST fail with 400 invalid_grant
    const replayCodeRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: authCode,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    expect(replayCodeRes.status).toBe(400);
    expect(((await replayCodeRes.json()) as { error: string }).error).toBe('invalid_grant');

    // 12. authenticateMcpBearer resolves user + scopes
    const principal = await authenticateMcpBearer(
      new Request('https://gurat.pages.dev/api/mcp', {
        headers: { Authorization: `Bearer ${tokens1.access_token}` },
      }),
      env,
    );
    expect(principal).not.toBeNull();
    expect(principal?.userId).toBe(userId);
    expect(principal?.authKind).toBe('oauth');
    expect(principal?.clientId).toBe(client.client_id);
    expect(principal?.scopes).toEqual(['studio:read', 'studio:write']);
    expect(hasMcpScope(principal!, 'studio:read')).toBe(true);
    expect(hasMcpScope(principal!, 'projects:write')).toBe(false);

    // 13. /api/mcp/status sees active OAuth grant cleanly
    const statusRes = await mcpStatusGet({
      request: makeJsonRequest('/api/mcp/status', 'GET', undefined, { cookie }),
      env,
      params: {},
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      hasActiveMcpCredentials: boolean;
      activeGrantCount: number;
      activeKeyCount: number;
    };
    expect(statusBody.hasActiveMcpCredentials).toBe(true);
    expect(statusBody.activeGrantCount).toBe(1);
    expect(statusBody.activeKeyCount).toBe(0);

    // 14. Refresh token rotation issues new token pair sharing same family_id
    const refreshRes = await oauthTokenPost({
      request: makeJsonRequest('/api/oauth/token', 'POST', {
        grant_type: 'refresh_token',
        refresh_token: tokens1.refresh_token,
        client_id: client.client_id,
      }),
      env,
      params: {},
    });
    expect(refreshRes.status).toBe(200);
    const tokens2 = (await refreshRes.json()) as {
      access_token: string;
      refresh_token: string;
    };
    expect(tokens2.access_token).not.toBe(tokens1.access_token);
    expect(tokens2.refresh_token).not.toBe(tokens1.refresh_token);

    const newPrincipal = await authenticateMcpBearer(
      new Request('https://gurat.pages.dev/api/mcp', {
        headers: { Authorization: `Bearer ${tokens2.access_token}` },
      }),
      env,
    );
    expect(newPrincipal?.userId).toBe(userId);

    // 15. Reusing rotated-out refresh token MUST revoke ENTIRE family_id immediately
    const reuseRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tokens1.refresh_token,
        client_id: client.client_id,
      }),
      env,
      params: {},
    });
    expect(reuseRes.status).toBe(400);
    expect(((await reuseRes.json()) as { error: string }).error).toBe('invalid_grant');

    // Both the newer access token and newer refresh token MUST now be rejected
    const deadAccess = await authenticateMcpBearer(
      new Request('https://gurat.pages.dev/api/mcp', {
        headers: { Authorization: `Bearer ${tokens2.access_token}` },
      }),
      env,
    );
    expect(deadAccess).toBeNull();

    const deadRefreshRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tokens2.refresh_token,
        client_id: client.client_id,
      }),
      env,
      params: {},
    });
    expect(deadRefreshRes.status).toBe(400);
    expect(((await deadRefreshRes.json()) as { error: string }).error).toBe('invalid_grant');
  });

  it('manages Personal API Keys (hash-only) and OAuth grants listing + revocation', async () => {
    const { env, db } = createTestEnv();
    const { cookie, userId } = await registerAndGetCookie(env, 'creator2', 'creator2@example.com');

    // Create Personal API Key
    const csrfBad = await mcpKeysPost({
      request: makeJsonRequest(
        '/api/mcp/keys',
        'POST',
        { name: 'Evil CSRF' },
        { cookie, origin: 'https://evil.example' },
      ),
      env,
      params: {},
    });
    expect(csrfBad.status).toBe(403);

    const createKeyRes = await mcpKeysPost({
      request: makeJsonRequest(
        '/api/mcp/keys',
        'POST',
        { name: 'Work laptop CLI', scopes: ['studio:read', 'projects:write'] },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(createKeyRes.status).toBe(201);
    const createdKey = (await createKeyRes.json()) as {
      key: { id: string; name: string; keyPrefix: string; scopes: string[]; createdAt: string };
      token: string;
    };
    expect(createdKey.token).toMatch(/^grt_pat_/);
    expect(createdKey.key.name).toBe('Work laptop CLI');
    expect(createdKey.key.keyPrefix).not.toBe(createdKey.token);

    // D1 MUST store ONLY SHA-256 hash
    expect(db.mcpApiKeys).toHaveLength(1);
    expect(db.mcpApiKeys[0].key_hash).toBe(await sha256Hex(createdKey.token));
    expect(db.mcpApiKeys[0].key_hash).not.toBe(createdKey.token);

    // List keys NEVER returns plaintext or hash
    const listKeysRes = await mcpKeysGet({
      request: makeJsonRequest('/api/mcp/keys', 'GET', undefined, { cookie }),
      env,
      params: {},
    });
    expect(listKeysRes.status).toBe(200);
    const listedKeysJson = (await listKeysRes.json()) as {
      keys: Array<Record<string, unknown>>;
    };
    expect(listedKeysJson.keys).toHaveLength(1);
    expect(listedKeysJson.keys[0].key_hash).toBeUndefined();
    expect(listedKeysJson.keys[0].token).toBeUndefined();

    // Authenticate with Personal API Key
    const keyPrincipal = await authenticateMcpBearer(
      new Request('https://gurat.pages.dev/api/mcp', {
        headers: { Authorization: `Bearer ${createdKey.token}` },
      }),
      env,
    );
    expect(keyPrincipal?.userId).toBe(userId);
    expect(keyPrincipal?.authKind).toBe('api_key');
    expect(keyPrincipal?.keyId).toBe(createdKey.key.id);
    expect(keyPrincipal?.scopes).toEqual(['studio:read', 'projects:write']);

    // /api/mcp/status reflects active key count
    const statusBeforeDelete = await mcpStatusGet({
      request: makeJsonRequest('/api/mcp/status', 'GET', undefined, { cookie }),
      env,
      params: {},
    });
    const statusJson = (await statusBeforeDelete.json()) as {
      hasActiveMcpCredentials: boolean;
      activeKeyCount: number;
    };
    expect(statusJson.hasActiveMcpCredentials).toBe(true);
    expect(statusJson.activeKeyCount).toBe(1);

    // Cross-user key delete MUST return 404 and leave the key intact
    const otherUser = await registerAndGetCookie(env, 'other3', 'other3@example.com');
    const crossDelete = await mcpKeyDelete({
      request: makeJsonRequest(`/api/mcp/keys/${createdKey.key.id}`, 'DELETE', undefined, {
        cookie: otherUser.cookie,
      }),
      env,
      params: { id: createdKey.key.id },
    });
    expect(crossDelete.status).toBe(404);

    // Delete key revokes immediately
    const deleteRes = await mcpKeyDelete({
      request: makeJsonRequest(`/api/mcp/keys/${createdKey.key.id}`, 'DELETE', undefined, {
        cookie,
      }),
      env,
      params: { id: createdKey.key.id },
    });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true, id: createdKey.key.id });

    const afterRevoke = await authenticateMcpBearer(
      new Request('https://gurat.pages.dev/api/mcp', {
        headers: { Authorization: `Bearer ${createdKey.token}` },
      }),
      env,
    );
    expect(afterRevoke).toBeNull();

    // Register + authorize + exchange to test /api/oauth/grants and /api/oauth/revoke
    const regRes = await oauthRegisterPost({
      request: makeJsonRequest('/api/oauth/register', 'POST', {
        client_name: 'OpenCode Agent',
        redirect_uris: ['http://localhost:9001/callback'],
      }),
      env,
      params: {},
    });
    const client = (await regRes.json()) as { client_id: string };
    const { verifier, challenge } = await makePkcePair();
    const approveRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://localhost:9001/callback',
          scope: 'studio:read',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code = new URL(
      ((await approveRes.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;
    const tokRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code,
        client_id: client.client_id,
        redirect_uri: 'http://localhost:9001/callback',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    const tok = (await tokRes.json()) as { access_token: string };

    // GET /api/oauth/grants returns grant compatible with AiMcpSettingsTab
    const grantsRes = await oauthGrantsGet({
      request: makeJsonRequest('/api/oauth/grants', 'GET', undefined, { cookie }),
      env,
      params: {},
    });
    expect(grantsRes.status).toBe(200);
    const grantsBody = (await grantsRes.json()) as {
      grants: Array<{
        id: string;
        clientId: string;
        clientName: string;
        scopes: string[];
        createdAt: string;
        lastUsedAt: string | null;
      }>;
    };
    expect(grantsBody.grants).toHaveLength(1);
    expect(grantsBody.grants[0].id).toBe(client.client_id);
    expect(grantsBody.grants[0].clientId).toBe(client.client_id);
    expect(grantsBody.grants[0].clientName).toBe('OpenCode Agent');
    expect(grantsBody.grants[0].scopes).toEqual(['studio:read']);

    // Cookie-authed POST /api/oauth/revoke rejects cross-origin CSRF
    const revokeCsrf = await oauthRevokePost({
      request: makeJsonRequest(
        '/api/oauth/revoke',
        'POST',
        { grantId: grantsBody.grants[0].id, clientId: client.client_id },
        { cookie, origin: 'https://evil.example' },
      ),
      env,
      params: {},
    });
    expect(revokeCsrf.status).toBe(403);

    // Cookie-authed POST /api/oauth/revoke succeeds
    const revokeRes = await oauthRevokePost({
      request: makeJsonRequest(
        '/api/oauth/revoke',
        'POST',
        { grantId: grantsBody.grants[0].id, clientId: client.client_id },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(revokeRes.status).toBe(200);
    expect(
      await authenticateMcpBearer(
        new Request('https://gurat.pages.dev/api/mcp', {
          headers: { Authorization: `Bearer ${tok.access_token}` },
        }),
        env,
      ),
    ).toBeNull();

    // RFC 7009 token-based revocation works without session cookie and revokes the whole family
    const { verifier: v2, challenge: c2 } = await makePkcePair();
    const approve2 = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://localhost:9001/callback',
          scope: 'studio:read',
          code_challenge: c2,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code2 = new URL(
      ((await approve2.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;
    const tok2Res = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: code2,
        client_id: client.client_id,
        redirect_uri: 'http://localhost:9001/callback',
        code_verifier: v2,
      }),
      env,
      params: {},
    });
    const tok2 = (await tok2Res.json()) as { access_token: string; refresh_token: string };
    const rfc7009Res = await oauthRevokePost({
      request: makeFormRequest('/api/oauth/revoke', { token: tok2.refresh_token }),
      env,
      params: {},
    });
    expect(rfc7009Res.status).toBe(200);
    expect(
      await authenticateMcpBearer(
        new Request('https://gurat.pages.dev/api/mcp', {
          headers: { Authorization: `Bearer ${tok2.access_token}` },
        }),
        env,
      ),
    ).toBeNull();

    // Verify expired code cannot be exchanged even if unused
    db.mcpOauthCodes.push({
      code_hash: await sha256Hex('grt_code_expired_test_123456'),
      client_id: client.client_id,
      user_id: userId,
      redirect_uri: 'http://localhost:9001/callback',
      scopes_json: JSON.stringify(['studio:read']),
      code_challenge: challenge,
      code_challenge_method: 'S256',
      resource: null,
      expires_at: nowSec() - 10,
      used_at: null,
      created_at: nowSec() - 310,
    });
    const expRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: 'grt_code_expired_test_123456',
        client_id: client.client_id,
        redirect_uri: 'http://localhost:9001/callback',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    expect(expRes.status).toBe(400);
  });

  it('renders OAuthConsentView in EN and ID with GuratLogo, scopes, Allow/Deny, zero em dashes, and zero hardcoded Tailwind colors', async () => {
    expect(oauthConsentRaw).not.toContain('—');
    expect(oauthConsentRaw).not.toMatch(
      /\b(?:bg|text|border)-(?:white|black|slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/,
    );
    expect(oauthConsentRaw).not.toMatch(/\b(?:bg|text)-(?:white|black)\b/);

    const query = new URLSearchParams({
      response_type: 'code',
      client_id: 'grt_cli_demo',
      redirect_uri: 'http://127.0.0.1:4321/cb',
      scope: 'studio:read studio:write projects:write',
      state: 'state-1',
      code_challenge: 'a'.repeat(43),
      code_challenge_method: 'S256',
    });
    window.history.replaceState(null, '', `/oauth/consent?${query.toString()}`);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/oauth/authorize?')) {
        return new Response(
          JSON.stringify({
            ok: true,
            client: { id: 'grt_cli_demo', name: 'Claude Code', uri: null },
            redirectUri: 'http://127.0.0.1:4321/cb',
            scopes: ['studio:read', 'studio:write', 'projects:write'],
            state: 'state-1',
            codeChallengeMethod: 'S256',
            resource: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, redirectUrl: 'http://127.0.0.1:4321/cb?code=abc' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    // Unauthenticated renders sign-in prompt preserving return URL
    const openAuthModal = vi.fn();
    useGuratStore.setState({
      currentUser: null,
      locale: 'en',
      openAuthModal,
    });
    render(createElement(OAuthConsentView));

    await waitFor(() => expect(screen.getByText('Claude Code')).toBeTruthy());
    expect(screen.getByTestId('gurat-brand-logo')).toBeTruthy();
    expect(screen.getByText('Read cloud projects and scene summaries')).toBeTruthy();
    expect(screen.getByText('Send live drawing commands to open Studio tabs')).toBeTruthy();
    expect(screen.getByText('Create and edit projects, strokes, fills, and layers')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to Gurat' }));
    expect(openAuthModal).toHaveBeenCalledWith('login');
    expect(window.sessionStorage.getItem('gurat-oauth-consent-return-v1')).toBe(
      `/oauth/consent?${query.toString()}`,
    );

    // Authenticated renders Approve & Deny buttons in English and Indonesian
    useGuratStore.setState({
      currentUser: {
        id: 'u1',
        username: 'maya',
        displayName: 'Maya',
        avatarUrl: null,
        bio: '',
        role: 'user',
        createdAt: new Date().toISOString(),
        email: 'maya@example.com',
        emailVerified: true,
      },
      locale: 'id',
    });

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Setujui akses' })).toBeTruthy(),
    );
    expect(screen.getByRole('button', { name: 'Tolak' })).toBeTruthy();
    expect(screen.getByText('Membaca proyek cloud dan ringkasan adegan')).toBeTruthy();
    expect(document.body.textContent ?? '').not.toContain('—');

    // Scroll layout guard: avoid clipping inside html/body/#root overflow:hidden
    const mainEl = document.querySelector('main');
    const cardEl = document.querySelector('section');
    expect(mainEl?.className).toContain('h-full');
    expect(mainEl?.className).toContain('overflow-y-auto');
    expect(mainEl?.className).not.toContain('items-center');
    expect(mainEl?.className).not.toContain('min-h-screen');
    expect(cardEl?.className).toContain('my-auto');
    expect(cardEl?.className).toContain('mx-auto');
    expect(cardEl?.className).toContain('shrink-0');
  });

  it('enforces client grant_types_json and rejects refresh scope widening', async () => {
    const { env, db } = createTestEnv();
    const { cookie, userId } = await registerAndGetCookie(env, 'scoped4', 'scoped4@example.com');

    // Register client WITHOUT refresh_token grant
    const regNoRefresh = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Auth Code Only Client',
          redirect_uris: ['http://127.0.0.1:4321/cb'],
          grant_types: ['authorization_code'],
        },
        { ip: '203.0.113.21' },
      ),
      env,
      params: {},
    });
    expect(regNoRefresh.status).toBe(201);
    const noRefreshClient = (await regNoRefresh.json()) as {
      client_id: string;
      grant_types: string[];
    };
    expect(noRefreshClient.grant_types).toEqual(['authorization_code']);

    const { verifier: v1, challenge: c1 } = await makePkcePair();
    const authRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: noRefreshClient.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: c1,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code1 = new URL(
      ((await authRes.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;

    const tokRes1 = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: code1,
        client_id: noRefreshClient.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: v1,
      }),
      env,
      params: {},
    });
    expect(tokRes1.status).toBe(200);
    const tokBody1 = (await tokRes1.json()) as Record<string, unknown>;
    expect(typeof tokBody1.access_token).toBe('string');
    expect('refresh_token' in tokBody1).toBe(false);
    expect(db.mcpOauthTokens.filter((t) => t.client_id === noRefreshClient.client_id)).toHaveLength(1);

    // Even if a refresh token row existed for that client, refresh_token grant MUST return 400 unauthorized_client
    const forgedRefresh = 'grt_ort_' + generateOpaqueToken(32);
    db.mcpOauthTokens.push({
      token_hash: await sha256Hex(forgedRefresh),
      token_type: 'refresh',
      family_id: 'fam-no-refresh',
      client_id: noRefreshClient.client_id,
      user_id: userId,
      scopes_json: JSON.stringify(['studio:read']),
      resource: null,
      expires_at: nowSec() + 3600,
      revoked_at: null,
      rotated_at: null,
      last_used_at: null,
      created_at: nowSec(),
    });
    const deniedRefresh = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: forgedRefresh,
      }),
      env,
      params: {},
    });
    expect(deniedRefresh.status).toBe(400);
    expect(((await deniedRefresh.json()) as { error: string }).error).toBe('unauthorized_client');

    // Client WITH refresh_token allows omitted client_id on refresh but rejects scope widening
    const regWithRefresh = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Refresh Client',
          redirect_uris: ['http://127.0.0.1:4321/cb'],
          grant_types: ['authorization_code', 'refresh_token'],
        },
        { ip: '203.0.113.22' },
      ),
      env,
      params: {},
    });
    const refreshClient = (await regWithRefresh.json()) as { client_id: string };
    const { verifier: v2, challenge: c2 } = await makePkcePair();
    const authRes2 = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: refreshClient.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: c2,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code2 = new URL(
      ((await authRes2.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;
    const tokRes2 = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: code2,
        client_id: refreshClient.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: v2,
      }),
      env,
      params: {},
    });
    const tok2 = (await tokRes2.json()) as { refresh_token: string };

    // Scope widening MUST fail with 400 invalid_scope
    const widenRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tok2.refresh_token,
        scope: 'studio:read projects:write',
      }),
      env,
      params: {},
    });
    expect(widenRes.status).toBe(400);
    expect(((await widenRes.json()) as { error: string }).error).toBe('invalid_scope');

    // Omitted client_id works for authorized refresh_token client
    const okRefresh = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tok2.refresh_token,
      }),
      env,
      params: {},
    });
    expect(okRefresh.status).toBe(200);
  });

  it('prevents replacement tokens from surviving concurrent family revocation or reuse during refresh', async () => {
    const { env, db } = createTestEnv();
    const { cookie } = await registerAndGetCookie(env, 'racer5', 'racer5@example.com');

    const regRes = await oauthRegisterPost({
      request: makeJsonRequest('/api/oauth/register', 'POST', {
        client_name: 'Race Test Client',
        redirect_uris: ['http://127.0.0.1:4321/cb'],
      }),
      env,
      params: {},
    });
    const client = (await regRes.json()) as { client_id: string };
    const { verifier, challenge } = await makePkcePair();
    const approveRes = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code = new URL(
      ((await approveRes.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;
    const tok1Res = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: verifier,
      }),
      env,
      params: {},
    });
    const tok1 = (await tok1Res.json()) as { refresh_token: string };

    // Rotate once cleanly so tok1.refresh_token is rotated (revoked_at != null, rotated_at != null)
    const tok2Res = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tok1.refresh_token,
      }),
      env,
      params: {},
    });
    expect(tok2Res.status).toBe(200);
    const tok2 = (await tok2Res.json()) as { refresh_token: string };
    const familyId = db.mcpOauthTokens[0].family_id;

    // Case A: simulate concurrent replay of tok1.refresh_token right between rotation UPDATE and INSERT batch of tok2
    const originalBatch = db.batch.bind(db);
    let injected = false;
    db.batch = async (stmts) => {
      if (!injected) {
        injected = true;
        // Concurrent reuse of rotated-out tok1 revokes family & clears rotated_at
        const reuseResp = await oauthTokenPost({
          request: makeFormRequest('/api/oauth/token', {
            grant_type: 'refresh_token',
            refresh_token: tok1.refresh_token,
          }),
          env,
          params: {},
        });
        expect(reuseResp.status).toBe(400);
      }
      return originalBatch(stmts);
    };

    const racedRefresh = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tok2.refresh_token,
      }),
      env,
      params: {},
    });
    db.batch = originalBatch;

    expect(racedRefresh.status).toBe(400);
    expect(((await racedRefresh.json()) as { error: string }).error).toBe('invalid_grant');
    expect(
      db.mcpOauthTokens.filter((t) => t.family_id === familyId && t.revoked_at === null),
    ).toHaveLength(0);
    expect(
      db.mcpOauthTokens.every((t) => t.family_id !== familyId || t.rotated_at === null),
    ).toBe(true);

    // Case B: simulate concurrent user Revoke (POST /api/oauth/revoke) between rotation UPDATE and INSERT batch
    const { verifier: vb, challenge: cb } = await makePkcePair();
    const approveB = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: cb,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const codeB = new URL(
      ((await approveB.json()) as { redirectUrl: string }).redirectUrl,
    ).searchParams.get('code')!;
    const tokBRes = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: codeB,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: vb,
      }),
      env,
      params: {},
    });
    const tokB = (await tokBRes.json()) as { refresh_token: string };
    const familyB = db.mcpOauthTokens.find(
      (t) => t.family_id !== familyId,
    )!.family_id;

    let injectedRevoke = false;
    db.batch = async (stmts) => {
      if (!injectedRevoke) {
        injectedRevoke = true;
        const revokeResp = await oauthRevokePost({
          request: makeJsonRequest(
            '/api/oauth/revoke',
            'POST',
            { familyId: familyB },
            { cookie },
          ),
          env,
          params: {},
        });
        expect(revokeResp.status).toBe(200);
      }
      return originalBatch(stmts);
    };

    const racedRevokeRefresh = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: tokB.refresh_token,
      }),
      env,
      params: {},
    });
    db.batch = originalBatch;

    expect(racedRevokeRefresh.status).toBe(400);
    expect(((await racedRevokeRefresh.json()) as { error: string }).error).toBe('invalid_grant');
    expect(
      db.mcpOauthTokens.filter((t) => t.family_id === familyB && t.revoked_at === null),
    ).toHaveLength(0);
    expect(
      db.mcpOauthTokens.every((t) => t.family_id !== familyB || t.rotated_at === null),
    ).toBe(true);
  });

  it('rejects non-string scope values in POST /api/oauth/authorize with 400 invalid_scope', async () => {
    const { env } = createTestEnv();
    const { cookie } = await registerAndGetCookie(env, 'scopetest', 'scopetest@example.com');
    const regRes = await oauthRegisterPost({
      request: makeJsonRequest('/api/oauth/register', 'POST', {
        client_name: 'Scope Test Client',
        redirect_uris: ['http://127.0.0.1:4321/cb'],
      }),
      env,
      params: {},
    });
    const client = (await regRes.json()) as { client_id: string };
    const { challenge } = await makePkcePair();

    for (const badScope of [['studio:read'], 123, null, { read: true }]) {
      const res = await oauthAuthorizePost({
        request: makeJsonRequest(
          '/api/oauth/authorize',
          'POST',
          {
            decision: 'approve',
            response_type: 'code',
            client_id: client.client_id,
            redirect_uri: 'http://127.0.0.1:4321/cb',
            scope: badScope,
            code_challenge: challenge,
            code_challenge_method: 'S256',
          },
          { cookie },
        ),
        env,
        params: {},
      });
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toBe('invalid_scope');
    }
  });

  it('invalidates unexpired unused authorization codes when revoking by clientId or grantId', async () => {
    const { env } = createTestEnv();
    const { cookie } = await registerAndGetCookie(env, 'revokecode', 'revokecode@example.com');
    const regRes = await oauthRegisterPost({
      request: makeJsonRequest('/api/oauth/register', 'POST', {
        client_name: 'Pending Code Client',
        redirect_uris: ['http://127.0.0.1:4321/cb'],
      }),
      env,
      params: {},
    });
    const client = (await regRes.json()) as { client_id: string };

    // Case 1: revoke via clientId
    const pkce1 = await makePkcePair();
    const approve1 = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: pkce1.challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code1 = new URL(((await approve1.json()) as { redirectUrl: string }).redirectUrl).searchParams.get('code')!;

    const rev1 = await oauthRevokePost({
      request: makeJsonRequest(
        '/api/oauth/revoke',
        'POST',
        { clientId: client.client_id },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(rev1.status).toBe(200);

    const exch1 = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: code1,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: pkce1.verifier,
      }),
      env,
      params: {},
    });
    expect(exch1.status).toBe(400);
    expect(((await exch1.json()) as { error: string }).error).toBe('invalid_grant');

    // Case 2: revoke via grantId
    const pkce2 = await makePkcePair();
    const approve2 = await oauthAuthorizePost({
      request: makeJsonRequest(
        '/api/oauth/authorize',
        'POST',
        {
          decision: 'approve',
          response_type: 'code',
          client_id: client.client_id,
          redirect_uri: 'http://127.0.0.1:4321/cb',
          scope: 'studio:read',
          code_challenge: pkce2.challenge,
          code_challenge_method: 'S256',
        },
        { cookie },
      ),
      env,
      params: {},
    });
    const code2 = new URL(((await approve2.json()) as { redirectUrl: string }).redirectUrl).searchParams.get('code')!;

    const rev2 = await oauthRevokePost({
      request: makeJsonRequest(
        '/api/oauth/revoke',
        'POST',
        { grantId: client.client_id },
        { cookie },
      ),
      env,
      params: {},
    });
    expect(rev2.status).toBe(200);

    const exch2 = await oauthTokenPost({
      request: makeFormRequest('/api/oauth/token', {
        grant_type: 'authorization_code',
        code: code2,
        client_id: client.client_id,
        redirect_uri: 'http://127.0.0.1:4321/cb',
        code_verifier: pkce2.verifier,
      }),
      env,
      params: {},
    });
    expect(exch2.status).toBe(400);
    expect(((await exch2.json()) as { error: string }).error).toBe('invalid_grant');
  });
});
