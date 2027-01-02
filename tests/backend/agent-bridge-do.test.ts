// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_BRIDGE_TOKEN_TTL_SEC,
  signAgentBridgeToken,
  signBridgeRequestHeaders,
  verifyAgentBridgeToken,
} from '../../functions/api/_lib/mcpBridge.ts';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  PagesEnv,
} from '../../functions/api/_lib/types.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import { onRequestPost as bridgeTokenPost } from '../../functions/api/mcp/bridge-token.ts';
import { onRequestGet as mcpStatusGet } from '../../functions/api/mcp/status.ts';
import {
  McpBridgeClient,
  type BridgeWebSocketLike,
} from '../../src/services/mcpBridgeClient.ts';
import type { GuratCommandExecutor, ToolCallResult } from '../../src/engine/ai/types.ts';
import workerDefault, {
  GuratAgentBridge,
  getAgentBridgeSecret,
  type CollabWorkerEnv,
  type DurableObjectStateLike,
  type HibernationWebSocket,
  type SqlStorageCursorLike,
  type SqlStorageLike,
} from '../../workers/collab/src/index.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
  MockD1Database,
} from './_helpers/mockEnv.ts';

const TEST_BRIDGE_SECRET = 'gurat-test-bridge-hmac-secret-32b!';

class NoopDoSqlStorage implements SqlStorageLike {
  exec<T = Record<string, unknown>>(): SqlStorageCursorLike<T> {
    return { toArray: () => [] };
  }
}

class MockHibernationSocket implements HibernationWebSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  closed = false;
  closeCode: number | undefined;
  closeReason: string | undefined;
  private attachment: unknown = null;

  send(message: string | ArrayBuffer | ArrayBufferView): void {
    if (this.closed) {
      throw new Error('Cannot send on closed socket');
    }
    const text =
      typeof message === 'string'
        ? message
        : new TextDecoder().decode(
            message instanceof ArrayBuffer ? new Uint8Array(message) : message,
          );
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }

  close(code?: number, reason?: string): void {
    this.closed = true;
    this.closeCode = code;
    this.closeReason = reason;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

class MockDurableObjectState implements DurableObjectStateLike {
  readonly sql = new NoopDoSqlStorage();
  readonly storage = { sql: this.sql };
  readonly sockets: MockHibernationSocket[] = [];

  acceptWebSocket(ws: HibernationWebSocket): void {
    this.sockets.push(ws as MockHibernationSocket);
  }

  getWebSockets(): HibernationWebSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}

class FakeBrowserWebSocket implements BridgeWebSocketLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  readonly sent: Array<Record<string, unknown>> = [];
  closed = false;
  closeCode: number | undefined;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(code?: number): void {
    this.closed = true;
    this.closeCode = code;
    this.readyState = 3;
    this.onclose?.({ code: code ?? 1000, reason: '' } as CloseEvent);
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }

  triggerMessage(payload: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }
}

/**
 * Wraps MockD1Database to simulate either missing MCP tables or active OAuth/key counts.
 */
class McpStatusMockD1 implements D1Database {
  constructor(
    private readonly base: MockD1Database,
    private readonly options: {
      tablesExist: boolean;
      activeGrantCount?: number;
      activeKeyCount?: number;
    },
  ) {}

  prepare(query: string): D1PreparedStatement {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (
      !normalized.includes('mcp_oauth_tokens') &&
      !normalized.includes('mcp_api_keys')
    ) {
      return this.base.prepare(query);
    }

    const opts = this.options;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        if (!opts.tablesExist) {
          throw new Error('no such table: mcp_oauth_tokens');
        }
        void values;
        const cnt = normalized.includes('mcp_oauth_tokens')
          ? (opts.activeGrantCount ?? 0)
          : (opts.activeKeyCount ?? 0);
        const row = { cnt } as unknown as T;
        if (column !== undefined) {
          return ((row as Record<string, unknown>)[column] ?? null) as T | null;
        }
        return row;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        if (!opts.tablesExist) {
          throw new Error('no such table: mcp_oauth_tokens');
        }
        const cnt = normalized.includes('mcp_oauth_tokens')
          ? (opts.activeGrantCount ?? 0)
          : (opts.activeKeyCount ?? 0);
        return {
          results: [{ cnt } as unknown as T],
          success: true,
          meta: { changes: 0 },
        };
      },
      async run(): Promise<D1Result> {
        return { results: [], success: true, meta: { changes: 0 } };
      },
    });
    return makeStatement([]);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const stmt of statements) {
      out.push((await stmt.all<T>()) as D1Result<T>);
    }
    return out;
  }
}

const originalWebSocketPair = (globalThis as Record<string, unknown>).WebSocketPair;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (originalWebSocketPair === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocketPair;
  } else {
    (globalThis as Record<string, unknown>).WebSocketPair = originalWebSocketPair;
  }
});

function installMockWebSocketPair(): {
  pairs: Array<[MockHibernationSocket, MockHibernationSocket]>;
} {
  const pairs: Array<[MockHibernationSocket, MockHibernationSocket]> = [];
  (globalThis as Record<string, unknown>).WebSocketPair = class {
    0: MockHibernationSocket;
    1: MockHibernationSocket;
    constructor() {
      const client = new MockHibernationSocket();
      const server = new MockHibernationSocket();
      this[0] = client;
      this[1] = server;
      pairs.push([client, server]);
    }
  };
  return { pairs };
}

function makeWorkerEnvWithBridge(): {
  env: CollabWorkerEnv;
  bridges: Map<string, GuratAgentBridge>;
  names: string[];
} {
  const bridges = new Map<string, GuratAgentBridge>();
  const names: string[] = [];
  const env: CollabWorkerEnv = {
    COLLAB_ROOMS: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: async () => new Response('ok') }),
    },
    AGENT_BRIDGES: {
      idFromName: (name: string) => {
        names.push(name);
        return name;
      },
      get: (id: unknown) => {
        const key = String(id);
        let instance = bridges.get(key);
        if (!instance) {
          instance = new GuratAgentBridge(new MockDurableObjectState(), env);
          bridges.set(key, instance);
        }
        return {
          fetch: (req: Request) => instance!.fetch(req),
        };
      },
    },
    COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
  };
  return { env, bridges, names };
}

async function makeSignedDispatchRequest(
  payload: Record<string, unknown>,
  secret = TEST_BRIDGE_SECRET,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<Request> {
  const rawBody = JSON.stringify(payload);
  const sigHeaders = await signBridgeRequestHeaders(rawBody, secret, timestampSec);
  return new Request('https://gurat-collab.example.workers.dev/agent-bridge/dispatch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...sigHeaders,
    },
    body: rawBody,
  });
}

async function registerUser(
  env: PagesEnv,
  email: string,
  username: string,
): Promise<{ cookie: string; userId: string }> {
  const resp = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email,
      username,
      displayName: 'Bridge Tester',
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(resp.status).toBe(201);
  const cookie = extractCookiePair(resp, 'gurat_session');
  const data = (await resp.json()) as { user: { id: string } };
  return { cookie, userId: data.user.id };
}

describe('GuratAgentBridge Durable Object', () => {
  it('connects a tab with valid HMAC WS token, forwards rpc:request, and resolves with PNG images payload', async () => {
    const { pairs } = installMockWebSocketPair();
    const { env, bridges, names } = makeWorkerEnvWithBridge();
    const now = Math.floor(Date.now() / 1000);
    const token = await signAgentBridgeToken(
      {
        userId: 'user-alice',
        purpose: 'agent-bridge',
        iat: now,
        exp: now + AGENT_BRIDGE_TOKEN_TTL_SEC,
      },
      TEST_BRIDGE_SECRET,
    );

    const wsResp = await workerDefault.fetch(
      new Request(
        `https://gurat-collab.example.workers.dev/agent-bridge/ws?token=${encodeURIComponent(token)}`,
        { headers: { Upgrade: 'websocket' } },
      ),
      env,
    );
    expect(wsResp.status).toBe(101);
    expect(names).toContain('user:user-alice');

    const bridge = bridges.get('user:user-alice')!;
    const tabSocket = pairs[0][1];
    expect(tabSocket.sent[0]).toMatchObject({ type: 'bridge:welcome', userId: 'user-alice' });

    await bridge.webSocketMessage(
      tabSocket,
      JSON.stringify({
        type: 'bridge:register',
        tabId: 'tab-1',
        projectId: 'proj-a',
        projectName: 'Dragon Bust',
        activeStudio: 'draw',
        focusedAt: 1000,
      }),
    );

    const dispatchPromise = workerDefault.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-alice',
        tool: 'capture_viewport',
        args: { mimeType: 'image/png', maxWidth: 512 },
        callerName: 'Claude Code',
      }),
      env,
    );

    await vi.waitFor(() => {
      expect(tabSocket.sent.some((m) => m.type === 'rpc:request')).toBe(true);
    });
    const rpcMsg = tabSocket.sent.find((m) => m.type === 'rpc:request');
    expect(rpcMsg).toBeDefined();
    expect(rpcMsg).toMatchObject({
      type: 'rpc:request',
      tool: 'capture_viewport',
      args: { mimeType: 'image/png', maxWidth: 512 },
      callerName: 'Claude Code',
    });

    await bridge.webSocketMessage(
      tabSocket,
      JSON.stringify({
        type: 'rpc:response',
        requestId: rpcMsg!.requestId,
        ok: true,
        result: { ok: true, tool: 'capture_viewport', executionMode: 'live', summary: 'Captured PNG' },
        images: [{ mimeType: 'image/png', base64: 'iVBORw0KGgo=', width: 512, height: 288 }],
      }),
    );

    const dispatchResp = await dispatchPromise;
    expect(dispatchResp.status).toBe(200);
    const body = (await dispatchResp.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      connected: true,
      ok: true,
      tabId: 'tab-1',
      projectId: 'proj-a',
      images: [{ mimeType: 'image/png', base64: 'iVBORw0KGgo=', width: 512, height: 288 }],
    });
  });

  it('routes multi-tab requests by highest focusedAt or matching targetProjectId, returning connected:false on miss', async () => {
    const { pairs } = installMockWebSocketPair();
    const state = new MockDurableObjectState();
    const bridge = new GuratAgentBridge(state, {
      COLLAB_ROOMS: {
        idFromName: (n: string) => n,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
    });
    const now = Math.floor(Date.now() / 1000);
    const token = await signAgentBridgeToken(
      { userId: 'user-multi', purpose: 'agent-bridge', iat: now, exp: now + 900 },
      TEST_BRIDGE_SECRET,
    );

    await bridge.fetch(
      new Request(`https://gurat-collab.example.workers.dev/agent-bridge/ws?token=${token}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    await bridge.fetch(
      new Request(`https://gurat-collab.example.workers.dev/agent-bridge/ws?token=${token}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );

    const tab1 = pairs[0][1];
    const tab2 = pairs[1][1];

    await bridge.webSocketMessage(
      tab1,
      JSON.stringify({
        type: 'bridge:register',
        tabId: 'tab-1',
        projectId: 'proj-1',
        projectName: 'Scene One',
        activeStudio: 'draw',
        focusedAt: 100,
      }),
    );
    await bridge.webSocketMessage(
      tab2,
      JSON.stringify({
        type: 'bridge:register',
        tabId: 'tab-2',
        projectId: 'proj-2',
        projectName: 'Scene Two',
        activeStudio: 'vector',
        focusedAt: 250,
      }),
    );

    // 1. Without targetProjectId -> routes to tab-2 (highest focusedAt)
    const p1 = bridge.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-multi',
        tool: 'inspect_scene',
        args: {},
      }),
    );
    await vi.waitFor(() => {
      expect(tab2.sent.some((m) => m.type === 'rpc:request')).toBe(true);
    });
    const req1 = tab2.sent.find((m) => m.type === 'rpc:request');
    expect(req1).toBeDefined();
    expect(tab1.sent.some((m) => m.type === 'rpc:request')).toBe(false);
    await bridge.webSocketMessage(
      tab2,
      JSON.stringify({
        type: 'rpc:response',
        requestId: req1!.requestId,
        ok: true,
        result: { tab: 'tab-2' },
      }),
    );
    expect(await (await p1).json()).toMatchObject({ connected: true, ok: true, tabId: 'tab-2' });

    // 2. With targetProjectId matching tab-1 -> routes to tab-1
    const p2 = bridge.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-multi',
        tool: 'inspect_scene',
        args: {},
        targetProjectId: 'proj-1',
      }),
    );
    await vi.waitFor(() => {
      expect(tab1.sent.some((m) => m.type === 'rpc:request')).toBe(true);
    });
    const req2 = tab1.sent.find((m) => m.type === 'rpc:request');
    expect(req2).toBeDefined();
    await bridge.webSocketMessage(
      tab1,
      JSON.stringify({
        type: 'rpc:response',
        requestId: req2!.requestId,
        ok: true,
        result: { tab: 'tab-1' },
      }),
    );
    expect(await (await p2).json()).toMatchObject({ connected: true, ok: true, tabId: 'tab-1' });

    // 3. With unmatched targetProjectId -> { connected: false }
    const missResp = await bridge.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-multi',
        tool: 'inspect_scene',
        args: {},
        targetProjectId: 'proj-missing',
      }),
    );
    expect(missResp.status).toBe(200);
    expect(await missResp.json()).toEqual({ connected: false });
  });

  it('immediately resolves pending RPC with LIVE_TAB_DISCONNECTED when tab socket closes mid-RPC', async () => {
    const { pairs } = installMockWebSocketPair();
    const state = new MockDurableObjectState();
    const bridge = new GuratAgentBridge(state, {
      COLLAB_ROOMS: {
        idFromName: (n: string) => n,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
    });
    const now = Math.floor(Date.now() / 1000);
    const token = await signAgentBridgeToken(
      { userId: 'user-drop', purpose: 'agent-bridge', iat: now, exp: now + 900 },
      TEST_BRIDGE_SECRET,
    );

    await bridge.fetch(
      new Request(`https://gurat-collab.example.workers.dev/agent-bridge/ws?token=${token}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    const tabSocket = pairs[0][1];
    await bridge.webSocketMessage(
      tabSocket,
      JSON.stringify({
        type: 'bridge:register',
        tabId: 'tab-drop',
        projectId: 'proj-drop',
        projectName: 'Drop Test',
        activeStudio: 'draw',
        focusedAt: 500,
      }),
    );

    const startedAt = Date.now();
    const dispatchPromise = bridge.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-drop',
        tool: 'draw_strokes',
        args: { strokes: [] },
        timeoutMs: 25_000,
      }),
    );

    await vi.waitFor(() => {
      expect(tabSocket.sent.some((m) => m.type === 'rpc:request')).toBe(true);
    });

    // Simulate sudden socket close mid-RPC.
    tabSocket.close(1006, 'Connection dropped');
    await bridge.webSocketClose(tabSocket);

    const resp = await dispatchPromise;
    const elapsedMs = Date.now() - startedAt;
    expect(elapsedMs).toBeLessThan(2000);
    expect(resp.status).toBe(200);
    expect(await resp.json()).toMatchObject({
      connected: true,
      ok: false,
      errorCode: 'LIVE_TAB_DISCONNECTED',
    });
  });

  it('rejects missing, invalid, wrong-secret, or expired HMAC signatures on dispatch and status with 401', async () => {
    const { env } = makeWorkerEnvWithBridge();
    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Missing headers
    const missingResp = await workerDefault.fetch(
      new Request('https://gurat-collab.example.workers.dev/agent-bridge/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: 'u1', tool: 'inspect_scene', args: {} }),
      }),
      env,
    );
    expect(missingResp.status).toBe(401);

    // 2. Wrong secret
    const wrongSecretResp = await workerDefault.fetch(
      await makeSignedDispatchRequest(
        { userId: 'u1', tool: 'inspect_scene', args: {} },
        'wrong-secret-value-at-least-16b!!',
        nowSec,
      ),
      env,
    );
    expect(wrongSecretResp.status).toBe(401);

    // 3. Expired timestamp (> 60s skew)
    const expiredResp = await workerDefault.fetch(
      await makeSignedDispatchRequest(
        { userId: 'u1', tool: 'inspect_scene', args: {} },
        TEST_BRIDGE_SECRET,
        nowSec - 120,
      ),
      env,
    );
    expect(expiredResp.status).toBe(401);

    // 4. Status endpoint missing HMAC
    const statusMissing = await workerDefault.fetch(
      new Request('https://gurat-collab.example.workers.dev/agent-bridge/status?userId=u1'),
      env,
    );
    expect(statusMissing.status).toBe(401);

    // 5. Status endpoint valid HMAC bound to path + query
    const statusHeaders = await signBridgeRequestHeaders(
      '/agent-bridge/status?userId=u1',
      TEST_BRIDGE_SECRET,
      nowSec,
    );
    const statusOk = await workerDefault.fetch(
      new Request('https://gurat-collab.example.workers.dev/agent-bridge/status?userId=u1', {
        method: 'GET',
        headers: statusHeaders,
      }),
      env,
    );
    expect(statusOk.status).toBe(200);
    expect(await statusOk.json()).toEqual({ liveConnected: false, connectedTabs: [] });

    // 6. Status HMAC signed for user-a MUST be rejected when replayed for user-b (Worker + DO)
    const userAHeaders = await signBridgeRequestHeaders(
      '/agent-bridge/status?userId=user-a',
      TEST_BRIDGE_SECRET,
      nowSec,
    );
    const replayWorker = await workerDefault.fetch(
      new Request('https://gurat-collab.example.workers.dev/agent-bridge/status?userId=user-b', {
        method: 'GET',
        headers: userAHeaders,
      }),
      env,
    );
    expect(replayWorker.status).toBe(401);

    const directBridge = new GuratAgentBridge(new MockDurableObjectState(), env);
    const replayDo = await directBridge.fetch(
      new Request('https://gurat-collab.example.workers.dev/agent-bridge/status?userId=user-b', {
        method: 'GET',
        headers: userAHeaders,
      }),
    );
    expect(replayDo.status).toBe(401);

    // 7. getAgentBridgeSecret falls back to COLLAB_TOKEN_SECRET when MCP_BRIDGE_SECRET is < 16 chars
    expect(
      getAgentBridgeSecret({
        COLLAB_ROOMS: env.COLLAB_ROOMS,
        MCP_BRIDGE_SECRET: 'too-short',
        COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
      }),
    ).toBe(TEST_BRIDGE_SECRET);
    expect(
      getAgentBridgeSecret({
        COLLAB_ROOMS: env.COLLAB_ROOMS,
        MCP_BRIDGE_SECRET: 'valid-dedicated-secret-16+',
        COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
      }),
    ).toBe('valid-dedicated-secret-16+');
  });
});

describe('Pages MCP Bridge Endpoints (/api/mcp/bridge-token & /api/mcp/status)', () => {
  it('enforces auth and CSRF on POST /api/mcp/bridge-token and returns 15-min signed WS token', async () => {
    const { env: baseEnv, db: baseDb } = createTestEnv({
      COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
      COLLAB_WORKER_URL: 'https://gurat-collab.example.workers.dev',
    });
    const env: PagesEnv = {
      ...baseEnv,
      DB: new McpStatusMockD1(baseDb, { tablesExist: false }),
    };

    // Unauthenticated rejected with 401
    const unauthResp = await bridgeTokenPost({
      request: makeJsonRequest('/api/mcp/bridge-token', 'POST', {}),
      env,
      params: {},
    });
    expect(unauthResp.status).toBe(401);

    const user = await registerUser(env, 'bridge@example.com', 'bridge_user');

    // Cross-origin CSRF rejected with 403
    const csrfResp = await bridgeTokenPost({
      request: new Request('https://gurat.pages.dev/api/mcp/bridge-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: user.cookie,
          Origin: 'https://evil.example',
        },
        body: '{}',
      }),
      env,
      params: {},
    });
    expect(csrfResp.status).toBe(403);

    // Valid authenticated same-origin request succeeds
    const nowBefore = Math.floor(Date.now() / 1000);
    const okResp = await bridgeTokenPost({
      request: makeJsonRequest('/api/mcp/bridge-token', 'POST', {}, { cookie: user.cookie }),
      env,
      params: {},
    });
    expect(okResp.status).toBe(200);
    const data = (await okResp.json()) as {
      wsUrl: string;
      token: string;
      expiresAt: number;
    };
    expect(data.wsUrl).toBe('wss://gurat-collab.example.workers.dev/agent-bridge/ws');
    expect(data.expiresAt).toBeGreaterThanOrEqual(nowBefore + AGENT_BRIDGE_TOKEN_TTL_SEC);
    expect(data.expiresAt).toBeLessThanOrEqual(nowBefore + AGENT_BRIDGE_TOKEN_TTL_SEC + 5);

    const verified = await verifyAgentBridgeToken(data.token, TEST_BRIDGE_SECRET);
    expect(verified).toMatchObject({
      userId: user.userId,
      purpose: 'agent-bridge',
    });
  });

  it('returns 0 counts gracefully when MCP tables are missing and skips waking DO without credentials', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);

    const { env: baseEnv, db: baseDb } = createTestEnv({
      COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
      COLLAB_WORKER_URL: 'https://gurat-collab.example.workers.dev',
    });
    const env: PagesEnv = {
      ...baseEnv,
      DB: new McpStatusMockD1(baseDb, { tablesExist: false }),
    };

    const guestResp = await mcpStatusGet({
      request: makeJsonRequest('/api/mcp/status', 'GET'),
      env,
      params: {},
    });
    expect(guestResp.status).toBe(401);

    const user = await registerUser(env, 'status@example.com', 'status_user');
    const resp = await mcpStatusGet({
      request: makeJsonRequest('/api/mcp/status', 'GET', undefined, { cookie: user.cookie }),
      env,
      params: {},
    });
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({
      hasActiveMcpCredentials: false,
      activeGrantCount: 0,
      activeKeyCount: 0,
      liveConnected: false,
      connectedTabs: [],
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // With active credentials -> queries live bridge status using signed HMAC headers
    const envWithCreds: PagesEnv = {
      ...baseEnv,
      DB: new McpStatusMockD1(baseDb, {
        tablesExist: true,
        activeGrantCount: 1,
        activeKeyCount: 2,
      }),
    };
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          liveConnected: true,
          connectedTabs: [
            {
              tabId: 't-1',
              userId: user.userId,
              projectId: 'p-1',
              projectName: 'Studio',
              activeStudio: 'draw',
              focusedAt: 123,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const activeResp = await mcpStatusGet({
      request: makeJsonRequest('/api/mcp/status', 'GET', undefined, { cookie: user.cookie }),
      env: envWithCreds,
      params: {},
    });
    expect(activeResp.status).toBe(200);
    expect(await activeResp.json()).toMatchObject({
      hasActiveMcpCredentials: true,
      activeGrantCount: 1,
      activeKeyCount: 2,
      liveConnected: true,
      connectedTabs: [expect.objectContaining({ tabId: 't-1' })],
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [statusReqUrl, statusReqInit] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    const parsedStatusUrl = new URL(statusReqUrl);
    expect(parsedStatusUrl.pathname).toBe('/agent-bridge/status');
    expect(parsedStatusUrl.searchParams.get('userId')).toBe(user.userId);
    const reqHeaders = new Headers(statusReqInit.headers);
    const ts = Number(reqHeaders.get('X-Gurat-Bridge-Timestamp'));
    const expectedStatusHeaders = await signBridgeRequestHeaders(
      `${parsedStatusUrl.pathname}${parsedStatusUrl.search}`,
      TEST_BRIDGE_SECRET,
      ts,
    );
    expect(reqHeaders.get('X-Gurat-Bridge-Signature')).toBe(
      expectedStatusHeaders['X-Gurat-Bridge-Signature'],
    );
  });
});

describe('Lazy McpBridgeClient', () => {
  it('does not open WebSocket when credentials are absent and manual toggle is off; connects once enabled and runs RPC', async () => {
    const sockets: FakeBrowserWebSocket[] = [];
    const fetchCalls: string[] = [];
    const activities: Array<{ tool: string; ok: boolean; callerName?: string }> = [];
    const statuses: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchCalls.push(url);
      if (url.endsWith('/api/mcp/status')) {
        return new Response(
          JSON.stringify({
            hasActiveMcpCredentials: false,
            activeGrantCount: 0,
            activeKeyCount: 0,
            liveConnected: false,
            connectedTabs: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/mcp/bridge-token')) {
        return new Response(
          JSON.stringify({
            wsUrl: 'wss://gurat-collab.example.workers.dev/agent-bridge/ws',
            token: 'signed.token',
            expiresAt: Math.floor(Date.now() / 1000) + 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const executor: GuratCommandExecutor = {
      mode: 'live',
      execute: vi.fn(async (tool): Promise<ToolCallResult> => ({
        ok: true,
        tool,
        executionMode: 'live',
        summary: 'Captured viewport PNG',
        images: [{ mimeType: 'image/png', base64: 'AAA=' }],
      })),
    };

    const client = new McpBridgeClient({
      getExecutor: () => executor,
      getTabContext: () => ({
        projectId: 'proj-live',
        projectName: 'Live Scene',
        activeStudio: 'draw',
      }),
      fetchImpl: mockFetch as unknown as typeof fetch,
      webSocketFactory: (url: string) => {
        const ws = new FakeBrowserWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      onStatusChange: (s) => statuses.push(s),
      onActivity: (ev) => activities.push({ tool: ev.tool, ok: ev.ok, callerName: ev.callerName }),
    });

    // Ordinary logged-in user without MCP credentials and manual toggle OFF -> zero WebSockets, zero bridge-token calls
    const didConnect1 = await client.syncLazyConnection({
      loggedIn: true,
      manualEnabled: false,
    });
    expect(didConnect1).toBe(false);
    expect(sockets).toHaveLength(0);
    expect(fetchCalls).toEqual(['/api/mcp/status']);

    // Manual toggle ON -> fetches bridge-token and connects WebSocket
    const didConnect2 = await client.syncLazyConnection({
      loggedIn: true,
      manualEnabled: true,
      status: {
        hasActiveMcpCredentials: false,
        activeGrantCount: 0,
        activeKeyCount: 0,
        liveConnected: false,
        connectedTabs: [],
      },
    });
    expect(didConnect2).toBe(true);
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain('wss://gurat-collab.example.workers.dev/agent-bridge/ws?token=signed.token');

    sockets[0].triggerOpen();
    expect(client.isConnected()).toBe(true);
    expect(sockets[0].sent[0]).toMatchObject({
      type: 'bridge:register',
      projectId: 'proj-live',
      projectName: 'Live Scene',
      activeStudio: 'draw',
    });

    // Incoming RPC request executes via executor and replies with rpc:response including images
    sockets[0].triggerMessage({
      type: 'rpc:request',
      requestId: 'req-42',
      tool: 'capture_viewport',
      args: { maxWidth: 640 },
      callerName: 'Claude Code',
    });
    await vi.waitFor(() => {
      expect(sockets[0].sent.some((m) => m.type === 'rpc:response')).toBe(true);
    });
    expect(executor.execute).toHaveBeenCalledWith('capture_viewport', { maxWidth: 640 });
    const rpcResp = sockets[0].sent.find((m) => m.type === 'rpc:response') as Record<string, unknown>;
    expect(rpcResp).toMatchObject({
      type: 'rpc:response',
      requestId: 'req-42',
      ok: true,
      images: [{ mimeType: 'image/png', base64: 'AAA=' }],
    });
    expect(rpcResp.result).toBeDefined();
    expect('images' in (rpcResp.result as Record<string, unknown>)).toBe(false);
    expect(activities).toEqual([
      { tool: 'capture_viewport', ok: true, callerName: 'Claude Code' },
    ]);

    // Update tab context sends bridge:update
    client.updateTabContext({ projectId: 'proj-2', projectName: 'Second', activeStudio: 'vector' }, true);
    expect(sockets[0].sent[sockets[0].sent.length - 1]).toMatchObject({
      type: 'bridge:update',
      projectId: 'proj-2',
      projectName: 'Second',
      activeStudio: 'vector',
    });

    // Disconnecting when manual toggle turns off closes WebSocket cleanly
    await client.syncLazyConnection({
      loggedIn: true,
      manualEnabled: false,
      status: {
        hasActiveMcpCredentials: false,
        activeGrantCount: 0,
        activeKeyCount: 0,
        liveConnected: false,
        connectedTabs: [],
      },
    });
    expect(client.isConnected()).toBe(false);
    expect(sockets[0].closed).toBe(true);
    expect(statuses[statuses.length - 1]).toBe('disconnected');
  });

  it('disconnects immediately on switchUser and rejects oversized RPC payloads without hanging', async () => {
    const sockets: FakeBrowserWebSocket[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.endsWith('/api/mcp/bridge-token')) {
        return new Response(
          JSON.stringify({
            wsUrl: 'wss://gurat-collab.example.workers.dev/agent-bridge/ws',
            token: `tok-${sockets.length + 1}`,
            expiresAt: Math.floor(Date.now() / 1000) + 900,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const hugeBase64 = 'A'.repeat(8 * 1024 * 1024);
    const executor: GuratCommandExecutor = {
      mode: 'live',
      execute: vi.fn(async (tool): Promise<ToolCallResult> => ({
        ok: true,
        tool,
        executionMode: 'live',
        summary: 'Huge screenshot',
        images: [{ mimeType: 'image/png', base64: hugeBase64 }],
      })),
    };

    const client = new McpBridgeClient({
      getExecutor: () => executor,
      getTabContext: () => ({
        projectId: 'proj-a',
        projectName: 'Scene A',
        activeStudio: 'draw',
      }),
      fetchImpl: mockFetch as unknown as typeof fetch,
      webSocketFactory: (url: string) => {
        const ws = new FakeBrowserWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    // User A connects
    client.switchUser('user-a');
    await client.connect();
    sockets[0].triggerOpen();
    expect(client.isConnected()).toBe(true);

    // Oversized rpc:response sends compact PAYLOAD_TOO_LARGE immediately
    sockets[0].triggerMessage({
      type: 'rpc:request',
      requestId: 'req-huge',
      tool: 'capture_viewport',
      args: {},
    });
    await vi.waitFor(() => {
      expect(sockets[0].sent.some((m) => m.type === 'rpc:response')).toBe(true);
    });
    expect(sockets[0].sent.find((m) => m.type === 'rpc:response')).toMatchObject({
      type: 'rpc:response',
      requestId: 'req-huge',
      ok: false,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });

    // Direct switchUser('user-b') immediately disconnects User A socket
    client.switchUser('user-b');
    expect(sockets[0].closed).toBe(true);
    expect(client.isConnected()).toBe(false);
    expect(client.getStatus()).toBe('disconnected');

    // DO defense-in-depth: raw > 8 MiB rpc:response settles pending dispatch with PAYLOAD_TOO_LARGE
    const { pairs } = installMockWebSocketPair();
    const state = new MockDurableObjectState();
    const bridge = new GuratAgentBridge(state, {
      COLLAB_ROOMS: {
        idFromName: (n: string) => n,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_BRIDGE_SECRET,
    });
    const now = Math.floor(Date.now() / 1000);
    const token = await signAgentBridgeToken(
      { userId: 'user-big', purpose: 'agent-bridge', iat: now, exp: now + 900 },
      TEST_BRIDGE_SECRET,
    );
    await bridge.fetch(
      new Request(`https://gurat-collab.example.workers.dev/agent-bridge/ws?token=${token}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    const serverSocket = pairs[0][1];
    await bridge.webSocketMessage(
      serverSocket,
      JSON.stringify({
        type: 'bridge:register',
        tabId: 'tab-big',
        projectId: 'proj-big',
        projectName: 'Big',
        activeStudio: 'draw',
        focusedAt: 1000,
      }),
    );

    const dispatchPromise = bridge.fetch(
      await makeSignedDispatchRequest({
        userId: 'user-big',
        tool: 'capture_viewport',
        args: {},
        timeoutMs: 25_000,
      }),
    );
    await vi.waitFor(() => {
      expect(serverSocket.sent.some((m) => m.type === 'rpc:request')).toBe(true);
    });
    const rpcReq = serverSocket.sent.find((m) => m.type === 'rpc:request')!;
    const oversizedMsg = `{"type":"rpc:response","requestId":"${String(rpcReq.requestId)}","ok":true,"pad":"${'B'.repeat(8 * 1024 * 1024 + 100)}"}`;
    const startMs = Date.now();
    await bridge.webSocketMessage(serverSocket, oversizedMsg);
    const dispatchResp = await dispatchPromise;
    expect(Date.now() - startMs).toBeLessThan(2000);
    expect(await dispatchResp.json()).toMatchObject({
      connected: true,
      ok: false,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('keeps active socket open during token refresh until replacement opens and survives transient refresh failures', async () => {
    vi.useFakeTimers();
    const baseNow = 1_700_000_000_000;
    const sockets: FakeBrowserWebSocket[] = [];
    const statuses: string[] = [];
    let tokenCall = 0;
    let shouldThrowSocket = false;

    const mockFetch = vi.fn(async () => {
      tokenCall += 1;
      if (tokenCall === 2) {
        return new Response('temporary outage', { status: 503 });
      }
      return new Response(
        JSON.stringify({
          wsUrl: 'wss://gurat-collab.example.workers.dev/agent-bridge/ws',
          token: `tok-${tokenCall}`,
          expiresAt: Math.floor(baseNow / 1000) + 10,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const client = new McpBridgeClient({
      getExecutor: () => null,
      getTabContext: () => ({
        projectId: 'proj-refresh',
        projectName: 'Refresh Test',
        activeStudio: 'draw',
      }),
      fetchImpl: mockFetch as unknown as typeof fetch,
      webSocketFactory: (url: string) => {
        if (shouldThrowSocket) {
          throw new Error('Socket creation failed');
        }
        const ws = new FakeBrowserWebSocket(url);
        sockets.push(ws);
        return ws;
      },
      onStatusChange: (s) => statuses.push(s),
      tokenRefreshLeadMs: 5_000,
      refreshRetryDelayMs: 1_000,
      now: () => baseNow,
    });

    // Initial connect
    await client.connect();
    expect(sockets).toHaveLength(1);
    sockets[0].triggerOpen();
    expect(client.getStatus()).toBe('connected');

    // 1. Trigger token refresh -> tokenCall=2 fails with 503 -> active socket stays open and connected!
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tokenCall).toBe(2);
    expect(sockets[0].closed).toBe(false);
    expect(client.getStatus()).toBe('connected');
    expect(statuses).not.toContain('error');

    // 2. Retry fires after refreshRetryDelayMs -> webSocketFactory throws -> active socket STILL open and connected!
    shouldThrowSocket = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tokenCall).toBe(3);
    expect(sockets[0].closed).toBe(false);
    expect(client.getStatus()).toBe('connected');

    // 3. Next retry opens replacement socket -> old socket stays OPEN until replacement fires onopen!
    shouldThrowSocket = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tokenCall).toBe(4);
    expect(sockets).toHaveLength(2);
    expect(sockets[0].closed).toBe(false);
    expect(sockets[1].url).toContain('token=tok-4');

    // Replacement opens -> registers replacement tab, THEN closes previous socket
    sockets[1].triggerOpen();
    expect(sockets[1].sent[0]).toMatchObject({ type: 'bridge:register', projectId: 'proj-refresh' });
    expect(sockets[0].closed).toBe(true);
    expect(client.isConnected()).toBe(true);
    expect(client.getStatus()).toBe('connected');

    // Closing the PROMOTED replacement socket must trigger active close handling and schedule reconnect!
    sockets[1].close(1006);
    expect(client.isConnected()).toBe(false);
    expect(client.getStatus()).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(tokenCall).toBe(5);
    expect(sockets).toHaveLength(3);
    expect(sockets[2].url).toContain('token=tok-5');

    client.disconnect();
  });

  it('discards stale in-flight token fetch across direct switchUser and opens only the new user token', async () => {
    const sockets: FakeBrowserWebSocket[] = [];
    const resolvers: Array<(resp: Response) => void> = [];
    const mockFetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const client = new McpBridgeClient({
      getExecutor: () => null,
      getTabContext: () => ({
        projectId: 'proj-switch',
        projectName: 'Switch Race',
        activeStudio: 'draw',
      }),
      fetchImpl: mockFetch as unknown as typeof fetch,
      webSocketFactory: (url: string) => {
        const ws = new FakeBrowserWebSocket(url);
        sockets.push(ws);
        return ws;
      },
    });

    // User A begins connect() with pending fetchBridgeToken()
    client.switchUser('user-a');
    const pA = client.connect();
    expect(resolvers).toHaveLength(1);

    // Direct switch to User B + connect() while User A token fetch is still in flight
    client.switchUser('user-b');
    const pB = client.connect();
    expect(resolvers).toHaveLength(2);

    // User A's token resolves FIRST -> MUST be discarded!
    resolvers[0](
      new Response(
        JSON.stringify({
          wsUrl: 'wss://gurat-collab.example.workers.dev/agent-bridge/ws',
          token: 'token-a',
          expiresAt: Math.floor(Date.now() / 1000) + 900,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await pA;
    expect(sockets).toHaveLength(0);

    // User B's token resolves -> ONLY token-b opens a WebSocket!
    resolvers[1](
      new Response(
        JSON.stringify({
          wsUrl: 'wss://gurat-collab.example.workers.dev/agent-bridge/ws',
          token: 'token-b',
          expiresAt: Math.floor(Date.now() / 1000) + 900,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    await pB;
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toContain('token=token-b');
    expect(sockets[0].url).not.toContain('token-a');

    client.disconnect();
  });
});
