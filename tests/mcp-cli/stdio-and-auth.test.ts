// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createConnection, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearCredentials,
  generatePkcePair,
  getCredentialsPath,
  loadCredentials,
  normalizeOrigin,
  runOAuthLoopbackLogin,
  saveCredentials,
  type StoredCredentials,
} from '../../packages/gurat-mcp/src/auth.ts';
import { GuratRemoteMcpClient } from '../../packages/gurat-mcp/src/remoteClient.ts';
import { createStdioMcpServer } from '../../packages/gurat-mcp/src/stdioBridge.ts';
import { parseHeadlessProjectJson } from '../../src/engine/ai/projectValidation.ts';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('gurat-mcp credentials store', () => {
  it('round-trips saveCredentials, loadCredentials, and clearCredentials in GURAT_MCP_CONFIG_DIR', async () => {
    const configDir = await makeTempDir('gurat-mcp-creds-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    const credsPath = getCredentialsPath(env);
    expect(credsPath).toBe(join(configDir, 'credentials.json'));

    expect(await loadCredentials(undefined, env)).toBeNull();

    const sample: StoredCredentials = {
      origin: 'https://gurat.pages.dev/',
      authKind: 'oauth',
      accessToken: 'grt_oat_initial',
      refreshToken: 'grt_ort_initial',
      expiresAt: 1_900_000_000,
      clientId: 'grt_cli_123',
      scopes: ['studio:read', 'studio:write', 'projects:write'],
      savedAt: 1_899_999_000,
    };

    const savedPath = await saveCredentials(sample, env);
    expect(savedPath).toBe(credsPath);

    if (process.platform !== 'win32') {
      const fileStat = await stat(savedPath);
      expect(fileStat.mode & 0o777).toBe(0o600);
    }

    const loaded = await loadCredentials('https://gurat.pages.dev', env);
    expect(loaded).not.toBeNull();
    expect(loaded?.origin).toBe('https://gurat.pages.dev');
    expect(loaded?.accessToken).toBe('grt_oat_initial');
    expect(loaded?.refreshToken).toBe('grt_ort_initial');
    expect(loaded?.clientId).toBe('grt_cli_123');
    expect(loaded?.scopes).toEqual(['studio:read', 'studio:write', 'projects:write']);

    // Different origin should return null.
    expect(await loadCredentials('https://other.example', env)).toBeNull();

    await clearCredentials(env);
    expect(await loadCredentials(undefined, env)).toBeNull();
    // Clearing again when absent should be a safe no-op.
    await expect(clearCredentials(env)).resolves.toBeUndefined();
  });

  it('rejects non-loopback http:// origins while allowing loopback http:// and remote https://', () => {
    expect(normalizeOrigin('http://127.0.0.1:8788')).toBe('http://127.0.0.1:8788');
    expect(normalizeOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    expect(normalizeOrigin('http://[::1]:8788')).toBe('http://[::1]:8788');
    expect(normalizeOrigin('https://gurat.pages.dev')).toBe('https://gurat.pages.dev');
    expect(() => normalizeOrigin('http://gurat.pages.dev')).toThrow(/https:\/\//i);
    expect(() => normalizeOrigin('http://example.com:8080')).toThrow(/https:\/\//i);
  });
});

describe('GuratRemoteMcpClient', () => {
  it('sends Bearer token to /api/mcp and refreshes rotated OAuth tokens once on HTTP 401', async () => {
    const configDir = await makeTempDir('gurat-mcp-remote-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    const initialCreds: StoredCredentials = {
      origin: 'https://gurat.pages.dev',
      authKind: 'oauth',
      accessToken: 'grt_oat_expired',
      refreshToken: 'grt_ort_old',
      clientId: 'grt_cli_abc',
      scopes: ['studio:read', 'studio:write'],
      savedAt: 1_800_000_000,
    };
    await saveCredentials(initialCreds, env);

    const calls: Array<{ url: string; auth: string | null; body: string }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, auth: headers.get('Authorization'), body });

      if (url === 'https://gurat.pages.dev/api/mcp') {
        if (headers.get('Authorization') === 'Bearer grt_oat_expired') {
          return new Response(JSON.stringify({ error: 'unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        expect(headers.get('Authorization')).toBe('Bearer grt_oat_fresh');
        const rpcReq = JSON.parse(body) as { id: number; method: string };
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: rpcReq.id,
            result: { tools: [{ name: 'inspect_scene' }] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://gurat.pages.dev/api/oauth/token') {
        const params = new URLSearchParams(body);
        expect(params.get('grant_type')).toBe('refresh_token');
        expect(params.get('refresh_token')).toBe('grt_ort_old');
        expect(params.get('client_id')).toBe('grt_cli_abc');
        return new Response(
          JSON.stringify({
            access_token: 'grt_oat_fresh',
            refresh_token: 'grt_ort_rotated',
            expires_in: 3600,
            scope: 'studio:read studio:write',
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Not found', { status: 404 });
    });

    const client = new GuratRemoteMcpClient({
      origin: 'https://gurat.pages.dev',
      credentials: initialCreds,
      fetchImpl: fetchMock as unknown as typeof fetch,
      env,
    });

    const [res1, res2] = await Promise.all([
      client.rpc('tools/list', {}, 1),
      client.rpc('tools/list', {}, 2),
    ]);

    expect(res1.result).toEqual({ tools: [{ name: 'inspect_scene' }] });
    expect(res2.result).toEqual({ tools: [{ name: 'inspect_scene' }] });

    const refreshCalls = calls.filter((c) => c.url.endsWith('/api/oauth/token'));
    expect(refreshCalls).toHaveLength(1);

    const persisted = await loadCredentials('https://gurat.pages.dev', env);
    expect(persisted?.accessToken).toBe('grt_oat_fresh');
    expect(persisted?.refreshToken).toBe('grt_ort_rotated');

    // Subsequent call uses refreshed token directly without hitting /api/oauth/token again.
    await client.rpc('tools/list', {}, 3);
    expect(calls.filter((c) => c.url.endsWith('/api/oauth/token'))).toHaveLength(1);
  });

  it('surfaces a clear re-login error when refresh fails on HTTP 401', async () => {
    const configDir = await makeTempDir('gurat-mcp-fail-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/mcp')) {
        return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 });
      }
      return new Response(
        JSON.stringify({ error: 'invalid_grant', error_description: 'Refresh token revoked.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new GuratRemoteMcpClient({
      origin: 'https://gurat.pages.dev',
      credentials: {
        origin: 'https://gurat.pages.dev',
        authKind: 'oauth',
        accessToken: 'grt_oat_dead',
        refreshToken: 'grt_ort_dead',
        clientId: 'grt_cli_dead',
        savedAt: 1_800_000_000,
      },
      fetchImpl: fetchMock as unknown as typeof fetch,
      env,
    });

    await expect(client.rpc('ping', {}, 1)).rejects.toThrow(/login/i);
  });
});

describe('runOAuthLoopbackLogin', () => {
  it('registers client, verifies loopback state, exchanges PKCE S256 code, and saves credentials', async () => {
    const configDir = await makeTempDir('gurat-mcp-oauth-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };

    const pkce = generatePkcePair();
    expect(pkce.verifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.challenge).toBe(
      createHash('sha256').update(pkce.verifier, 'ascii').digest('base64url'),
    );

    let registeredRedirectUri = '';
    let capturedChallenge = '';
    let capturedState = '';
    let badStateStatus = 0;
    let goodStateStatus = 0;
    let tokenRequestCount = 0;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === 'string' ? init.body : '';

      if (url === 'https://gurat.pages.dev/api/oauth/register') {
        const payload = JSON.parse(body) as { redirect_uris: string[]; token_endpoint_auth_method: string };
        expect(payload.token_endpoint_auth_method).toBe('none');
        expect(payload.redirect_uris).toHaveLength(1);
        expect(payload.redirect_uris[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
        registeredRedirectUri = payload.redirect_uris[0];
        return new Response(
          JSON.stringify({
            client_id: 'grt_cli_loopback',
            redirect_uris: payload.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://gurat.pages.dev/api/oauth/token') {
        tokenRequestCount += 1;
        const params = new URLSearchParams(body);
        expect(params.get('grant_type')).toBe('authorization_code');
        expect(params.get('client_id')).toBe('grt_cli_loopback');
        expect(params.get('redirect_uri')).toBe(registeredRedirectUri);
        expect(params.get('code')).toBe('auth_code_xyz');
        const verifier = params.get('code_verifier') ?? '';
        const computedChallenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
        expect(computedChallenge).toBe(capturedChallenge);

        return new Response(
          JSON.stringify({
            access_token: 'grt_oat_login_ok',
            refresh_token: 'grt_ort_login_ok',
            expires_in: 3600,
            scope: 'studio:read studio:write projects:write',
            token_type: 'Bearer',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('Unexpected URL: ' + url, { status: 404 });
    });

    const creds = await runOAuthLoopbackLogin('https://gurat.pages.dev', {
      env,
      fetchImpl: fetchMock as unknown as typeof fetch,
      timeoutMs: 5000,
      openBrowser: async (authUrl) => {
        const parsed = new URL(authUrl);
        expect(parsed.origin).toBe('https://gurat.pages.dev');
        expect(parsed.pathname).toBe('/api/oauth/authorize');
        expect(parsed.searchParams.get('response_type')).toBe('code');
        expect(parsed.searchParams.get('client_id')).toBe('grt_cli_loopback');
        expect(parsed.searchParams.get('redirect_uri')).toBe(registeredRedirectUri);
        expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');

        capturedChallenge = parsed.searchParams.get('code_challenge') ?? '';
        capturedState = parsed.searchParams.get('state') ?? '';
        expect(capturedChallenge.length).toBeGreaterThan(20);
        expect(capturedState.length).toBeGreaterThan(10);

        // Wrong state must be rejected with HTTP 400 and must NOT trigger token exchange.
        const badUrl = new URL(registeredRedirectUri);
        badUrl.searchParams.set('code', 'evil_code');
        badUrl.searchParams.set('state', 'wrong_state_value');
        const badRes = await fetch(badUrl.toString());
        badStateStatus = badRes.status;

        // Valid state completes the loopback callback.
        const goodUrl = new URL(registeredRedirectUri);
        goodUrl.searchParams.set('code', 'auth_code_xyz');
        goodUrl.searchParams.set('state', capturedState);
        const goodRes = await fetch(goodUrl.toString());
        goodStateStatus = goodRes.status;
      },
    });

    expect(badStateStatus).toBe(400);
    expect(goodStateStatus).toBe(200);
    expect(tokenRequestCount).toBe(1);
    expect(creds.accessToken).toBe('grt_oat_login_ok');
    expect(creds.refreshToken).toBe('grt_ort_login_ok');
    expect(creds.clientId).toBe('grt_cli_loopback');

    const stored = await loadCredentials('https://gurat.pages.dev', env);
    expect(stored?.accessToken).toBe('grt_oat_login_ok');
    expect(stored?.refreshToken).toBe('grt_ort_login_ok');
  });

  it('rejects cleanly without unhandled rejection when callback returns access_denied before openBrowser finishes', async () => {
    const configDir = await makeTempDir('gurat-mcp-denied-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    let tokenCalled = false;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/oauth/register')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris: string[] };
        return new Response(
          JSON.stringify({
            client_id: 'grt_cli_denied',
            redirect_uris: payload.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      tokenCalled = true;
      return new Response('Unexpected token exchange', { status: 500 });
    });

    await expect(
      runOAuthLoopbackLogin('https://gurat.pages.dev', {
        env,
        fetchImpl: fetchMock as unknown as typeof fetch,
        timeoutMs: 5000,
        openBrowser: async (authUrl) => {
          const parsed = new URL(authUrl);
          const deniedUrl = new URL(parsed.searchParams.get('redirect_uri') ?? '');
          deniedUrl.searchParams.set('error', 'access_denied');
          deniedUrl.searchParams.set('state', parsed.searchParams.get('state') ?? '');
          const res = await fetch(deniedUrl.toString());
          expect(res.status).toBe(400);
          // Stay pending briefly after rejectLogin has already fired.
          await new Promise<void>((resolve) => setTimeout(resolve, 40));
        },
      }),
    ).rejects.toThrow(/access_denied/i);

    expect(tokenCalled).toBe(false);
    expect(await loadCredentials('https://gurat.pages.dev', env)).toBeNull();
  });

  it('marks login settled when openBrowser throws so no credentials are saved', async () => {
    const configDir = await makeTempDir('gurat-mcp-open-throw-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    let tokenCalled = false;
    let capturedRedirectUri = '';
    let capturedState = '';

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/oauth/register')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris: string[] };
        capturedRedirectUri = payload.redirect_uris[0];
        return new Response(
          JSON.stringify({
            client_id: 'grt_cli_throw',
            redirect_uris: payload.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      tokenCalled = true;
      return new Response(
        JSON.stringify({ access_token: 'should_not_save', token_type: 'Bearer' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    await expect(
      runOAuthLoopbackLogin('https://gurat.pages.dev', {
        env,
        fetchImpl: fetchMock as unknown as typeof fetch,
        timeoutMs: 5000,
        openBrowser: async (authUrl) => {
          const parsed = new URL(authUrl);
          capturedState = parsed.searchParams.get('state') ?? '';
          throw new Error('browser failed to launch');
        },
      }),
    ).rejects.toThrow('browser failed to launch');

    // A racing/late callback after shutdown must not hit the token endpoint.
    const lateUrl = new URL(capturedRedirectUri);
    lateUrl.searchParams.set('code', 'late_code');
    lateUrl.searchParams.set('state', capturedState);
    await expect(fetch(lateUrl.toString())).rejects.toThrow();

    expect(tokenCalled).toBe(false);
    expect(await loadCredentials('https://gurat.pages.dev', env)).toBeNull();
  });

  it('destroys idle TCP preconnect sockets on shutdown so login resolves promptly', async () => {
    const configDir = await makeTempDir('gurat-mcp-idle-sock-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    const sockets: Socket[] = [];
    let idleSocketClosed = false;

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/oauth/register')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris: string[] };
        return new Response(
          JSON.stringify({
            client_id: 'grt_cli_idle',
            redirect_uris: payload.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          access_token: 'grt_oat_idle_ok',
          refresh_token: 'grt_ort_idle_ok',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const creds = await runOAuthLoopbackLogin('https://gurat.pages.dev', {
        env,
        fetchImpl: fetchMock as unknown as typeof fetch,
        timeoutMs: 3000,
        openBrowser: async (authUrl) => {
          const parsed = new URL(authUrl);
          const callbackUrl = new URL(parsed.searchParams.get('redirect_uri') ?? '');
          const port = Number(callbackUrl.port);

          // Open a raw TCP connection that sends zero HTTP bytes (simulates browser preconnect).
          const idleSocket = createConnection(port, '127.0.0.1');
          sockets.push(idleSocket);
          idleSocket.on('close', () => {
            idleSocketClosed = true;
          });
          await new Promise<void>((resolve, reject) => {
            idleSocket.on('connect', () => resolve());
            idleSocket.on('error', (err: Error) => reject(err));
          });

          callbackUrl.searchParams.set('code', 'idle_ok_code');
          callbackUrl.searchParams.set('state', parsed.searchParams.get('state') ?? '');
          const res = await fetch(callbackUrl.toString());
          expect(res.status).toBe(200);
        },
      });

      expect(creds.accessToken).toBe('grt_oat_idle_ok');
      // Wait a tick for the socket close event to fire.
      if (!idleSocketClosed) {
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
      }
      expect(idleSocketClosed).toBe(true);
    } finally {
      for (const socket of sockets) {
        socket.destroy();
      }
    }
  });

  it('resolves promptly with saved credentials even if callback socket drops while token exchange is in-flight', async () => {
    const configDir = await makeTempDir('gurat-mcp-drop-sock-');
    const env = { GURAT_MCP_CONFIG_DIR: configDir };
    const sockets: Socket[] = [];
    let clientClosedBeforeTokenResponse = false;
    let notifyTokenStarted: (() => void) | null = null;
    const tokenStarted = new Promise<void>((resolve) => {
      notifyTokenStarted = resolve;
    });

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/api/oauth/register')) {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { redirect_uris: string[] };
        return new Response(
          JSON.stringify({
            client_id: 'grt_cli_drop',
            redirect_uris: payload.redirect_uris,
            grant_types: ['authorization_code', 'refresh_token'],
            token_endpoint_auth_method: 'none',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }
      notifyTokenStarted?.();
      // Give the client socket time to reset before sending the response.
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      return new Response(
        JSON.stringify({
          access_token: 'grt_oat_dropped_ok',
          refresh_token: 'grt_ort_dropped_ok',
          expires_in: 3600,
          token_type: 'Bearer',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    try {
      const creds = await runOAuthLoopbackLogin('https://gurat.pages.dev', {
        env,
        fetchImpl: fetchMock as unknown as typeof fetch,
        timeoutMs: 3000,
        openBrowser: async (authUrl) => {
          const parsed = new URL(authUrl);
          const callbackUrl = new URL(parsed.searchParams.get('redirect_uri') ?? '');
          const port = Number(callbackUrl.port);
          const state = parsed.searchParams.get('state') ?? '';

          const sock = createConnection(port, '127.0.0.1');
          sockets.push(sock);
          await new Promise<void>((resolve, reject) => {
            sock.on('connect', () => resolve());
            sock.on('error', (err: Error) => reject(err));
          });
          sock.write(
            `GET /callback?code=dropped_code&state=${encodeURIComponent(state)} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`,
          );
          await tokenStarted;
          sock.destroy();
          clientClosedBeforeTokenResponse = true;
        },
      });

      expect(clientClosedBeforeTokenResponse).toBe(true);
      expect(creds.accessToken).toBe('grt_oat_dropped_ok');
      const stored = await loadCredentials('https://gurat.pages.dev', env);
      expect(stored?.accessToken).toBe('grt_oat_dropped_ok');
      expect(stored?.refreshToken).toBe('grt_ort_dropped_ok');
    } finally {
      for (const socket of sockets) {
        socket.destroy();
      }
    }
  });
});

describe('createStdioMcpServer', () => {
  it('relays initialize, tools/list, and tools/call over PassThrough streams in remote mode', async () => {
    const seenMethods: string[] = [];
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const req = JSON.parse(String(init?.body ?? '{}')) as {
        id?: number;
        method: string;
        params?: Record<string, unknown>;
      };
      seenMethods.push(req.method);

      if (req.method.startsWith('notifications/')) {
        return new Response(null, { status: 202 });
      }
      if (req.method === 'initialize') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: req.id,
            result: {
              protocolVersion: '2025-03-26',
              serverInfo: { name: 'gurat', version: '1.0.0' },
              capabilities: { tools: { listChanged: false } },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (req.method === 'tools/list') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: req.id,
            result: { tools: [{ name: 'inspect_scene' }, { name: 'draw_strokes' }] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (req.method === 'tools/call') {
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: req.id,
            result: {
              content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: req.params?.name }) }],
              structuredContent: { ok: true, tool: req.params?.name },
              isError: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: req.id ?? null, error: { code: -32601, message: 'Method not found' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new GuratRemoteMcpClient({
      origin: 'https://gurat.pages.dev',
      apiKey: 'grt_pat_test_key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    stdout.on('data', (chunk: string | Uint8Array) => {
      outText += chunk.toString();
    });

    const server = createStdioMcpServer({ client, stdin, stdout, stderr });
    const done = server.start();

    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) + '\n');
    stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'inspect_scene', arguments: {} },
      }) + '\n',
    );
    stdin.end();

    await done;

    const lines = outText.trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(3);
    const parsed = lines.map((line) => JSON.parse(line) as { id: number; result?: Record<string, unknown> });
    expect(parsed[0].id).toBe(1);
    expect((parsed[0].result?.serverInfo as { name?: string })?.name).toBe('gurat');
    expect(parsed[1].id).toBe(2);
    expect(parsed[1].result?.tools).toHaveLength(2);
    expect(parsed[2].id).toBe(3);
    expect((parsed[2].result?.structuredContent as { tool?: string })?.tool).toBe('inspect_scene');
    expect(seenMethods).toEqual(['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  });

  it('mutates and inspects a local .gurat JSON file offline via HeadlessProjectExecutor with zero network calls', async () => {
    const dir = await makeTempDir('gurat-mcp-local-');
    const localFilePath = join(dir, 'sketch.gurat');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      throw new Error('Unexpected network call in local-file mode');
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    stdout.on('data', (chunk: string | Uint8Array) => {
      outText += chunk.toString();
    });

    const server = createStdioMcpServer({ localFilePath, stdin, stdout, stderr });
    const done = server.start();

    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
    stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'draw_strokes',
          arguments: {
            strokes: [
              {
                brushId: 'technical-pen',
                color: '#1e293b',
                size: 0.05,
                points: [
                  [0, 0, 0],
                  [0.5, 0.5, 0],
                  [1, 0, 0],
                ],
              },
            ],
          },
        },
      }) + '\n',
    );
    stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: {
          name: 'inspect_scene',
          arguments: {},
        },
      }) + '\n',
    );
    stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'resources/read',
        params: { uri: 'gurat://scene/current' },
      }) + '\n',
    );
    stdin.write('{not valid json\n');
    stdin.end();

    await done;

    expect(fetchSpy).not.toHaveBeenCalled();

    const lines = outText.trim().split('\n').filter(Boolean);
    expect(lines).toHaveLength(5);

    const initResp = JSON.parse(lines[0]) as { id: number; result?: { protocolVersion?: string } };
    expect(initResp.id).toBe(1);
    expect(initResp.result?.protocolVersion).toBe('2025-03-26');

    const drawResp = JSON.parse(lines[1]) as {
      id: number;
      result?: { isError: boolean; structuredContent: { ok: boolean; executionMode: string } };
    };
    expect(drawResp.id).toBe(2);
    expect(drawResp.result?.isError).toBe(false);
    expect(drawResp.result?.structuredContent.ok).toBe(true);
    expect(drawResp.result?.structuredContent.executionMode).toBe('local-file');

    const inspectResp = JSON.parse(lines[2]) as {
      id: number;
      result?: { isError: boolean; structuredContent: { data?: { counts?: { strokes?: number } } } };
    };
    expect(inspectResp.id).toBe(3);
    expect(inspectResp.result?.isError).toBe(false);
    expect(inspectResp.result?.structuredContent.data?.counts?.strokes).toBe(1);

    const resResp = JSON.parse(lines[3]) as {
      id: number;
      result?: { contents?: Array<{ uri: string; text: string }> };
    };
    expect(resResp.id).toBe(4);
    expect(resResp.result?.contents?.[0]?.uri).toBe('gurat://scene/current');
    expect(resResp.result?.contents?.[0]?.text).toContain('"strokes":1');

    const parseErrResp = JSON.parse(lines[4]) as { id: null; error?: { code: number } };
    expect(parseErrResp.id).toBeNull();
    expect(parseErrResp.error?.code).toBe(-32700);

    // Verify file persisted cleanly to disk as valid Gurat project JSON.
    const savedRaw = await readFile(localFilePath, 'utf8');
    const parsedProject = parseHeadlessProjectJson(savedRaw);
    expect(parsedProject.ok).toBe(true);
    if (parsedProject.ok) {
      expect(parsedProject.project.strokes).toHaveLength(1);
    }
  });
});
