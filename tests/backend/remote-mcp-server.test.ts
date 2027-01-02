// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_MCP_REQUEST_BYTES,
  onRequestGet as mcpGet,
  onRequestOptions as mcpOptions,
  onRequestPost as mcpPost,
} from '../../functions/api/mcp/index.ts';
import { MCP_PROTOCOL_VERSION } from '../../functions/api/_lib/mcpProtocol.ts';
import { DEFAULT_MAX_HEADLESS_MCP_PROJECT_BYTES } from '../../functions/api/_lib/mcpCloudRunner.ts';
import type { McpScope } from '../../functions/api/_lib/mcpAuth.ts';
import {
  BRIDGE_SIGNATURE_HEADER,
  BRIDGE_TIMESTAMP_HEADER,
} from '../../functions/api/_lib/mcpBridge.ts';
import {
  generateOpaqueToken,
  nowSec,
  sha256Hex,
  utf8ByteLength,
} from '../../functions/api/_lib/security.ts';
import type {
  D1Database,
  D1PreparedStatement,
  D1Result,
  PagesEnv,
  UserProjectRow,
} from '../../functions/api/_lib/types.ts';
import {
  createHeadlessProjectFromTemplate,
  serializeHeadlessProject,
} from '../../src/engine/ai/projectValidation.ts';
import { GURAT_AI_TOOLS } from '../../src/engine/ai/toolCatalog.ts';
import { createTestEnv, MockD1Database, MockR2Bucket } from './_helpers/mockEnv.ts';

class McpProjectsMockD1 implements D1Database {
  readonly userProjects: UserProjectRow[] = [];

  constructor(readonly base: MockD1Database) {}

  prepare(query: string): D1PreparedStatement {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (!normalized.includes('user_projects')) {
      return this.base.prepare(query);
    }

    const self = this;
    const makeStatement = (values: unknown[]): D1PreparedStatement => ({
      bind(...nextValues: unknown[]): D1PreparedStatement {
        return makeStatement(nextValues);
      },
      async first<T = Record<string, unknown>>(column?: string): Promise<T | null> {
        const res = await self.execProjectsSql<T>(normalized, values);
        const row = res.results[0] ?? null;
        if (row === null) return null;
        if (column !== undefined) {
          return ((row as Record<string, unknown>)[column] ?? null) as T | null;
        }
        return row;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        return self.execProjectsSql<T>(normalized, values);
      },
      async run(): Promise<D1Result> {
        return self.execProjectsSql(normalized, values);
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

  private async execProjectsSql<T = Record<string, unknown>>(
    sql: string,
    args: unknown[],
  ): Promise<D1Result<T>> {
    if (sql.startsWith('SELECT COUNT(*) AS total FROM user_projects WHERE user_id = ?')) {
      const [userId] = args as [string];
      const total = this.userProjects.filter((p) => p.user_id === userId).length;
      return { results: [{ total } as unknown as T], success: true, meta: { changes: 0 } };
    }

    if (sql.includes('FROM user_projects WHERE user_id = ? AND id = ?')) {
      const [userId, id] = args as [string, string];
      const found = this.userProjects.find((p) => p.user_id === userId && p.id === id);
      return {
        results: found ? [{ ...found } as unknown as T] : [],
        success: true,
        meta: { changes: 0 },
      };
    }

    if (sql.includes('FROM user_projects WHERE user_id = ? ORDER BY')) {
      const [userId] = args as [string];
      const rows = this.userProjects
        .filter((p) => p.user_id === userId)
        .sort((a, b) => b.client_updated_at - a.client_updated_at || b.updated_at - a.updated_at)
        .map((r) => ({ ...r }) as unknown as T);
      return { results: rows, success: true, meta: { changes: 0 } };
    }

    if (sql.startsWith('INSERT INTO user_projects')) {
      const [
        id,
        user_id,
        name,
        schema_version,
        stroke_count,
        byte_size,
        project_r2_key,
        thumbnail_r2_key,
        client_updated_at,
        created_at,
        updated_at,
      ] = args as [
        string,
        string,
        string,
        number,
        number,
        number,
        string,
        string | null,
        number,
        number,
        number,
      ];
      const existing = this.userProjects.find((p) => p.user_id === user_id && p.id === id);
      if (existing) {
        existing.name = name;
        existing.schema_version = schema_version;
        existing.stroke_count = stroke_count;
        existing.byte_size = byte_size;
        existing.project_r2_key = project_r2_key;
        existing.thumbnail_r2_key = thumbnail_r2_key;
        existing.client_updated_at = client_updated_at;
        existing.updated_at = updated_at;
      } else {
        this.userProjects.push({
          id,
          user_id,
          name,
          schema_version,
          stroke_count,
          byte_size,
          project_r2_key,
          thumbnail_r2_key,
          client_updated_at,
          created_at,
          updated_at,
        });
      }
      return { results: [], success: true, meta: { changes: 1 } };
    }

    throw new Error(`Unhandled user_projects SQL in test mock: ${sql}`);
  }
}

interface SetupResult {
  env: PagesEnv;
  db: McpProjectsMockD1;
  baseDb: MockD1Database;
  bucket: MockR2Bucket;
  userId: string;
}

function setupMcpEnv(overrides: Partial<PagesEnv> = {}): SetupResult {
  const { env: baseEnv, db: baseDb, bucket } = createTestEnv({
    COLLAB_WORKER_URL: 'https://gurat-collab.example.workers.dev',
    MCP_BRIDGE_SECRET: 'test-mcp-bridge-secret-32-bytes!',
    ...overrides,
  });
  const db = new McpProjectsMockD1(baseDb);
  const env: PagesEnv = { ...baseEnv, DB: db };
  const userId = 'user-mcp-1';
  const now = nowSec();
  baseDb.users.push({
    id: userId,
    username: 'artist',
    display_name: 'Gurat Artist',
    email: 'artist@gurat.test',
    email_verified: 1,
    password_hash: null,
    password_salt: null,
    avatar_url: null,
    bio: '',
    role: 'user',
    created_at: now,
    updated_at: now,
  });
  return { env, db, baseDb, bucket, userId };
}

async function issueApiKey(
  baseDb: MockD1Database,
  userId: string,
  scopes: McpScope[],
): Promise<string> {
  const raw = `grt_pat_${generateOpaqueToken(24)}`;
  const keyHash = await sha256Hex(raw);
  baseDb.mcpApiKeys.push({
    id: `key-${Math.random().toString(36).slice(2, 10)}`,
    user_id: userId,
    name: 'Test Key',
    key_hash: keyHash,
    key_prefix: raw.slice(0, 14),
    scopes_json: JSON.stringify(scopes),
    created_at: nowSec(),
    last_used_at: null,
    revoked_at: null,
  });
  return raw;
}

async function seedCloudProject(
  setup: SetupResult,
  opts: {
    id?: string;
    name?: string;
    r2Key?: string;
    overrideByteSize?: number;
    r2Payload?: string;
    updatedAtMs?: number;
  } = {},
): Promise<UserProjectRow> {
  const id = opts.id ?? 'proj-cloud-1';
  const name = opts.name ?? 'Cloud Sketch';
  const project = createHeadlessProjectFromTemplate(id, name, 'blank-3d');
  const serialized = serializeHeadlessProject(project);
  if (!serialized.ok) throw new Error(serialized.error);
  const r2Key = opts.r2Key ?? `users/${setup.userId}/projects/${id}/project.gurat`;
  const payload = opts.r2Payload ?? serialized.json;
  await setup.bucket.put(r2Key, payload, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
  });
  const now = nowSec();
  const row: UserProjectRow = {
    id,
    user_id: setup.userId,
    name,
    schema_version: project.schemaVersion,
    stroke_count: project.strokes.length,
    byte_size: opts.overrideByteSize ?? utf8ByteLength(payload),
    project_r2_key: r2Key,
    thumbnail_r2_key: null,
    client_updated_at: opts.updatedAtMs ?? Date.now(),
    created_at: now,
    updated_at: now,
  };
  setup.db.userProjects.push(row);
  return row;
}

function makeRpcRequest(
  payload: unknown,
  token?: string,
  options: { url?: string; headers?: Record<string, string> } = {},
): Request {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  headers.set('Accept', 'application/json, text/event-stream');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return new Request(options.url ?? 'https://gurat.pages.dev/api/mcp', {
    method: 'POST',
    headers,
    body: typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

async function rpcCall(
  env: PagesEnv,
  token: string,
  method: string,
  params?: Record<string, unknown>,
  id: number | string = 1,
): Promise<{ status: number; headers: Headers; body: Record<string, unknown> }> {
  const res = await mcpPost({
    request: makeRpcRequest({ jsonrpc: '2.0', id, method, params }, token),
    env,
    params: {},
  });
  const body = (await res.json()) as Record<string, unknown>;
  return { status: res.status, headers: res.headers, body };
}

function mockBridgeFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  });
}

describe('Task 9: Remote Cloud MCP Server (/api/mcp) with Live-to-Cloud Routing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns 401 with RFC 9728 WWW-Authenticate header on missing, invalid, or expired Bearer tokens', async () => {
    const setup = setupMcpEnv();
    const expiredToken = generateOpaqueToken(32);
    setup.baseDb.mcpOauthTokens.push({
      token_hash: await sha256Hex(expiredToken),
      token_type: 'access',
      family_id: 'fam-1',
      client_id: 'client-1',
      user_id: setup.userId,
      scopes_json: JSON.stringify(['studio:read', 'studio:write', 'projects:write']),
      resource: 'https://gurat.pages.dev/api/mcp',
      expires_at: nowSec() - 10,
      revoked_at: null,
      rotated_at: null,
      last_used_at: null,
      created_at: nowSec() - 3700,
    });

    const expectedHeader =
      'Bearer resource_metadata="https://gurat.pages.dev/.well-known/oauth-protected-resource"';

    for (const token of [undefined, 'grt_pat_invalid_token_1234567890', expiredToken]) {
      const postRes = await mcpPost({
        request: makeRpcRequest({ jsonrpc: '2.0', id: 1, method: 'ping' }, token),
        env: setup.env,
        params: {},
      });
      expect(postRes.status).toBe(401);
      expect(postRes.headers.get('WWW-Authenticate')).toBe(expectedHeader);

      const getHeaders = new Headers();
      if (token) getHeaders.set('Authorization', `Bearer ${token}`);
      const getRes = await mcpGet({
        request: new Request('https://gurat.pages.dev/api/mcp', {
          method: 'GET',
          headers: getHeaders,
        }),
        env: setup.env,
        params: {},
      });
      expect(getRes.status).toBe(401);
      expect(getRes.headers.get('WWW-Authenticate')).toBe(expectedHeader);
    }

    const optRes = await mcpOptions();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Expose-Headers')).toContain('WWW-Authenticate');
  });

  it('serves GET metadata and handles initialize, notifications/initialized, ping, tools/list, resources, and prompts', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, [
      'studio:read',
      'studio:write',
      'projects:write',
    ]);
    await seedCloudProject(setup, { id: 'proj-res-1', name: 'Resource Demo' });

    mockBridgeFetch(() => new Response(JSON.stringify({ connected: false }), { status: 200 }));

    // GET /api/mcp with JSON Accept returns metadata
    const getInfoRes = await mcpGet({
      request: new Request('https://gurat.pages.dev/api/mcp', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      }),
      env: setup.env,
      params: {},
    });
    expect(getInfoRes.status).toBe(200);
    const info = (await getInfoRes.json()) as Record<string, unknown>;
    expect(info.protocolVersion).toBe(MCP_PROTOCOL_VERSION);

    // GET /api/mcp requesting SSE returns 405 without keeping a free-tier stream open
    const getSseRes = await mcpGet({
      request: new Request('https://gurat.pages.dev/api/mcp', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      }),
      env: setup.env,
      params: {},
    });
    expect(getSseRes.status).toBe(405);

    // initialize
    const init = await rpcCall(setup.env, token, 'initialize', {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'vitest', version: '1.0.0' },
    });
    expect(init.status).toBe(200);
    expect(init.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    const initResult = init.body.result as Record<string, unknown>;
    expect(initResult.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect((initResult.capabilities as Record<string, unknown>).tools).toBeDefined();
    expect((initResult.capabilities as Record<string, unknown>).resources).toBeDefined();
    expect((initResult.capabilities as Record<string, unknown>).prompts).toBeDefined();

    // notifications/initialized -> 202 Accepted
    const notifRes = await mcpPost({
      request: makeRpcRequest({ jsonrpc: '2.0', method: 'notifications/initialized' }, token),
      env: setup.env,
      params: {},
    });
    expect(notifRes.status).toBe(202);

    // ping
    const ping = await rpcCall(setup.env, token, 'ping', undefined, 'ping-1');
    expect(ping.status).toBe(200);
    expect(ping.body.id).toBe('ping-1');
    expect(ping.body.result).toEqual({});

    // tools/list returns all 33 Gurat tools
    const toolsList = await rpcCall(setup.env, token, 'tools/list');
    const tools = (toolsList.body.result as { tools: Array<{ name: string; inputSchema: unknown }> }).tools;
    expect(tools).toHaveLength(GURAT_AI_TOOLS.length);
    expect(tools).toHaveLength(33);
    expect(tools.some((t) => t.name === 'draw_strokes')).toBe(true);
    expect(tools.some((t) => t.name === 'capture_viewport')).toBe(true);

    // resources/list + resources/read for all 4 URIs
    const resList = await rpcCall(setup.env, token, 'resources/list');
    const resources = (resList.body.result as { resources: Array<{ uri: string }> }).resources;
    const uris = resources.map((r) => r.uri);
    expect(uris).toEqual([
      'gurat://scene/current',
      'gurat://brushes/catalog',
      'gurat://projects/list',
      'gurat://guides/3d-drawing-handbook',
    ]);

    for (const uri of uris) {
      const readRes = await rpcCall(setup.env, token, 'resources/read', { uri });
      expect(readRes.status).toBe(200);
      expect(readRes.body.error).toBeUndefined();
      const contents = (
        readRes.body.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }
      ).contents;
      expect(contents).toHaveLength(1);
      expect(contents[0].uri).toBe(uri);
      expect(contents[0].text.length).toBeGreaterThan(10);
      expect(contents[0].text).not.toContain('\u2014');
    }

    const sceneRead = await rpcCall(setup.env, token, 'resources/read', {
      uri: 'gurat://scene/current',
    });
    const sceneText = (sceneRead.body.result as { contents: Array<{ text: string }> }).contents[0].text;
    expect(JSON.parse(sceneText).data.name).toBe('Resource Demo');

    const projListRead = await rpcCall(setup.env, token, 'resources/read', {
      uri: 'gurat://projects/list',
    });
    const projText = (projListRead.body.result as { contents: Array<{ text: string }> }).contents[0].text;
    expect(JSON.parse(projText).projects).toHaveLength(1);

    // prompts/list + prompts/get for all 4 prompts
    const promptsList = await rpcCall(setup.env, token, 'prompts/list');
    const prompts = (
      promptsList.body.result as { prompts: Array<{ name: string; description: string }> }
    ).prompts;
    expect(prompts.map((p) => p.name)).toEqual([
      'sketch-3d-scene',
      'illustrate-2d-layer',
      'create-comic-page',
      'light-and-stage',
    ]);

    const promptArgs: Record<string, Record<string, string>> = {
      'sketch-3d-scene': { subject: 'a wooden bridge', style: 'ink' },
      'illustrate-2d-layer': { subject: 'botanical fern', canvasName: 'Backdrop' },
      'create-comic-page': { storyBeat: 'a hero opens a glowing door', panelCount: '4' },
      'light-and-stage': { mood: 'moonlit', postFx: 'bloom' },
    };

    for (const p of prompts) {
      expect(p.description).not.toContain('\u2014');
      const got = await rpcCall(setup.env, token, 'prompts/get', {
        name: p.name,
        arguments: promptArgs[p.name],
      });
      expect(got.status).toBe(200);
      const result = got.body.result as {
        description: string;
        messages: Array<{ role: string; content: { type: string; text: string } }>;
      };
      expect(result.description).not.toContain('\u2014');
      expect(result.messages[0].role).toBe('user');
      expect(result.messages[0].content.type).toBe('text');
      expect(result.messages[0].content.text).not.toContain('\u2014');
    }

    // Error envelopes
    const malformed = await mcpPost({
      request: makeRpcRequest('{not-json', token),
      env: setup.env,
      params: {},
    });
    expect(malformed.status).toBe(400);
    expect(((await malformed.json()) as { error: { code: number } }).error.code).toBe(-32700);

    const unknownMethod = await rpcCall(setup.env, token, 'does/not/exist');
    expect((unknownMethod.body.error as { code: number }).code).toBe(-32601);

    const unknownTool = await rpcCall(setup.env, token, 'tools/call', { name: 'nope_tool' });
    expect((unknownTool.body.error as { code: number }).code).toBe(-32602);

    const unknownResource = await rpcCall(setup.env, token, 'resources/read', {
      uri: 'gurat://missing',
    });
    expect((unknownResource.body.error as { code: number }).code).toBe(-32002);

    const unknownPrompt = await rpcCall(setup.env, token, 'prompts/get', { name: 'missing-prompt' });
    expect((unknownPrompt.body.error as { code: number }).code).toBe(-32602);
  });

  it('routes tools to live bridge with executionMode "live", emits MCP image blocks, and handles LIVE_TAB_DISCONNECTED without touching cloud', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, [
      'studio:read',
      'studio:write',
      'projects:write',
    ]);
    await seedCloudProject(setup, { id: 'proj-live-1', name: 'Live Tab Project' });
    const getSpy = vi.spyOn(setup.bucket, 'get');
    const putSpy = vi.spyOn(setup.bucket, 'put');

    let lastBridgeBody: Record<string, unknown> | null = null;
    const fetchSpy = mockBridgeFetch(async (url, init) => {
      expect(url).toBe('https://gurat-collab.example.workers.dev/agent-bridge/dispatch');
      const headers = new Headers(init?.headers);
      expect(headers.get(BRIDGE_TIMESTAMP_HEADER)).toBeTruthy();
      expect(headers.get(BRIDGE_SIGNATURE_HEADER)).toMatch(/^[0-9a-f]{64}$/);
      lastBridgeBody = JSON.parse(String(init?.body)) as Record<string, unknown>;

      if (lastBridgeBody.tool === 'draw_strokes') {
        return new Response(
          JSON.stringify({
            connected: true,
            ok: true,
            tabId: 'tab-1',
            projectId: 'proj-live-1',
            result: {
              ok: true,
              tool: 'draw_strokes',
              summary: 'Drew 1 stroke live.',
              diff: { createdIds: ['stroke-live-1'] },
            },
          }),
          { status: 200 },
        );
      }

      if (lastBridgeBody.tool === 'capture_viewport') {
        return new Response(
          JSON.stringify({
            connected: true,
            ok: true,
            tabId: 'tab-1',
            projectId: 'proj-live-1',
            result: {
              ok: true,
              tool: 'capture_viewport',
              summary: 'Captured 512x384 viewport.',
              data: { width: 512, height: 384 },
            },
            images: [{ mimeType: 'image/png', base64: 'iVBORw0KGgo=', width: 512, height: 384 }],
          }),
          { status: 200 },
        );
      }

      return new Response(
        JSON.stringify({
          connected: true,
          ok: false,
          errorCode: 'LIVE_TAB_DISCONNECTED',
          error: 'Live tab disconnected before finishing command.',
        }),
        { status: 200 },
      );
    });

    // Live draw_strokes
    const drawRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'draw_strokes',
      arguments: {
        strokes: [{ points: [[0, 0, 0], [1, 1, 0]], color: '#ff0000' }],
      },
    });
    const drawPayload = drawRes.body.result as {
      isError?: boolean;
      content: Array<{ type: string; text?: string }>;
      structuredContent: Record<string, unknown>;
    };
    expect(drawPayload.isError).toBe(false);
    expect(drawPayload.structuredContent.executionMode).toBe('live');
    expect(JSON.parse(drawPayload.content[0].text!).executionMode).toBe('live');
    expect(getSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    // Live capture_viewport returns MCP image content block
    const capRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'capture_viewport',
      arguments: { maxWidth: 512, mimeType: 'image/png' },
    });
    const capPayload = capRes.body.result as {
      isError?: boolean;
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>;
      structuredContent: Record<string, unknown>;
    };
    expect(capPayload.isError).toBe(false);
    expect(capPayload.structuredContent.executionMode).toBe('live');
    expect(capPayload.content).toHaveLength(2);
    expect(capPayload.content[0].type).toBe('text');
    expect(capPayload.content[0].text).not.toContain('iVBORw0KGgo=');
    expect(capPayload.content[1]).toEqual({
      type: 'image',
      mimeType: 'image/png',
      data: 'iVBORw0KGgo=',
    });

    // LIVE_TAB_DISCONNECTED does NOT fall back to cloud or mutate R2
    const discRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'draw_shapes',
      arguments: { shapes: [{ kind: 'circle', radius: 1 }] },
    });
    const discPayload = discRes.body.result as {
      isError?: boolean;
      structuredContent: Record<string, unknown>;
    };
    expect(discPayload.isError).toBe(true);
    expect(discPayload.structuredContent.executionMode).toBe('live');
    expect(discPayload.structuredContent.errorCode).toBe('LIVE_TAB_DISCONNECTED');
    expect(getSpy).not.toHaveBeenCalled();
    expect(putSpy).not.toHaveBeenCalled();

    // manage_projects(list_cloud) bypasses live bridge completely
    fetchSpy.mockClear();
    const listRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'manage_projects',
      arguments: { action: 'list_cloud' },
    });
    const listPayload = listRes.body.result as {
      isError?: boolean;
      structuredContent: { executionMode: string; data: { projects: Array<{ id: string }> } };
    };
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(listPayload.isError).toBe(false);
    expect(listPayload.structuredContent.executionMode).toBe('cloud');
    expect(listPayload.structuredContent.data.projects[0].id).toBe('proj-live-1');

    // Explicit target: 'cloud' bypasses live bridge
    const cloudOnlyRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'inspect_scene',
      arguments: { target: 'cloud' },
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    const cloudOnlyPayload = cloudOnlyRes.body.result as {
      structuredContent: { executionMode: string; ok: boolean };
    };
    expect(cloudOnlyPayload.structuredContent.ok).toBe(true);
    expect(cloudOnlyPayload.structuredContent.executionMode).toBe('cloud');
  });

  it('falls back to D1+R2 Cloud Projects when live bridge returns connected: false, and auto-creates a project on first draw', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, [
      'studio:read',
      'studio:write',
      'projects:write',
    ]);
    mockBridgeFetch(() => new Response(JSON.stringify({ connected: false }), { status: 200 }));

    // First draw with zero cloud projects auto-creates one in D1+R2
    const autoDraw = await rpcCall(setup.env, token, 'tools/call', {
      name: 'draw_strokes',
      arguments: {
        strokes: [{ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], color: '#2563eb' }],
      },
    });
    const autoPayload = autoDraw.body.result as {
      isError?: boolean;
      structuredContent: { ok: boolean; executionMode: string; diff?: { createdIds?: string[] } };
    };
    expect(autoPayload.isError).toBe(false);
    expect(autoPayload.structuredContent.ok).toBe(true);
    expect(autoPayload.structuredContent.executionMode).toBe('cloud');
    expect(autoPayload.structuredContent.diff?.createdIds).toHaveLength(1);

    expect(setup.db.userProjects).toHaveLength(1);
    const createdRow = setup.db.userProjects[0];
    expect(createdRow.stroke_count).toBe(1);
    expect(createdRow.byte_size).toBeGreaterThan(0);
    expect(createdRow.project_r2_key).toBe(
      `users/${setup.userId}/projects/${createdRow.id}/project.gurat`,
    );

    const storedObj = await setup.bucket.get(createdRow.project_r2_key);
    expect(storedObj).not.toBeNull();
    const parsedStored = JSON.parse(await storedObj!.text()) as { strokes: unknown[] };
    expect(parsedStored.strokes).toHaveLength(1);

    // Second draw appends to the existing cloud project and updates D1 stroke_count/byte_size
    const prevByteSize = createdRow.byte_size;
    const secondDraw = await rpcCall(setup.env, token, 'tools/call', {
      name: 'draw_strokes',
      arguments: {
        strokes: [{ points: [[0, 1, 0], [2, 2, 0]], color: '#10b981' }],
      },
    });
    const secondPayload = secondDraw.body.result as {
      isError?: boolean;
      structuredContent: { executionMode: string };
    };
    expect(secondPayload.isError).toBe(false);
    expect(secondPayload.structuredContent.executionMode).toBe('cloud');
    expect(setup.db.userProjects).toHaveLength(1);
    expect(setup.db.userProjects[0].stroke_count).toBe(2);
    expect(setup.db.userProjects[0].byte_size).toBeGreaterThan(prevByteSize);

    // capture_viewport in cloud mode returns REQUIRES_LIVE_BROWSER cleanly
    const capCloud = await rpcCall(setup.env, token, 'tools/call', {
      name: 'capture_viewport',
      arguments: {},
    });
    const capCloudPayload = capCloud.body.result as {
      isError?: boolean;
      structuredContent: { executionMode: string; errorCode: string };
    };
    expect(capCloudPayload.isError).toBe(true);
    expect(capCloudPayload.structuredContent.executionMode).toBe('cloud');
    expect(capCloudPayload.structuredContent.errorCode).toBe('REQUIRES_LIVE_BROWSER');

    // manage_projects create/rename/open flow against cloud D1+R2
    const createRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'manage_projects',
      arguments: { action: 'create', name: 'Studio Room', templateId: 'isometric-room' },
    });
    const createPayload = createRes.body.result as {
      structuredContent: { ok: boolean; executionMode: string; data: { projectId: string } };
    };
    expect(createPayload.structuredContent.ok).toBe(true);
    expect(createPayload.structuredContent.executionMode).toBe('cloud');
    const newProjectId = createPayload.structuredContent.data.projectId;
    expect(setup.db.userProjects).toHaveLength(2);

    const renameRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'manage_projects',
      arguments: { action: 'rename', projectId: newProjectId, name: 'Studio Room v2' },
    });
    expect(
      (renameRes.body.result as { structuredContent: { ok: boolean } }).structuredContent.ok,
    ).toBe(true);
    expect(setup.db.userProjects.find((p) => p.id === newProjectId)?.name).toBe('Studio Room v2');
  });

  it('enforces MAX_HEADLESS_MCP_PROJECT_BYTES before calling ASSETS_BUCKET.get()', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, [
      'studio:read',
      'studio:write',
      'projects:write',
    ]);
    await seedCloudProject(setup, {
      id: 'proj-huge',
      name: 'Massive Scene',
      overrideByteSize: DEFAULT_MAX_HEADLESS_MCP_PROJECT_BYTES + 1,
    });
    mockBridgeFetch(() => new Response(JSON.stringify({ connected: false }), { status: 200 }));
    const getSpy = vi.spyOn(setup.bucket, 'get');

    const drawRes = await rpcCall(setup.env, token, 'tools/call', {
      name: 'draw_strokes',
      arguments: { strokes: [{ points: [[0, 0, 0], [1, 1, 0]] }] },
    });
    const payload = drawRes.body.result as {
      isError?: boolean;
      structuredContent: { executionMode: string; errorCode: string; error: string };
    };
    expect(payload.isError).toBe(true);
    expect(payload.structuredContent.executionMode).toBe('cloud');
    expect(payload.structuredContent.errorCode).toBe('PROJECT_TOO_LARGE_FOR_HEADLESS');
    expect(payload.structuredContent.error.toLowerCase()).toContain('browser tab');
    expect(getSpy).not.toHaveBeenCalled();

    // Resource gurat://scene/current also respects the guard without reading R2
    const sceneRes = await rpcCall(setup.env, token, 'resources/read', {
      uri: 'gurat://scene/current',
    });
    expect(sceneRes.body.error).toBeDefined();
    expect((sceneRes.body.error as { message: string }).message).toContain(
      'PROJECT_TOO_LARGE_FOR_HEADLESS',
    );
    expect(getSpy).not.toHaveBeenCalled();

    // Custom env.MAX_HEADLESS_MCP_PROJECT_BYTES override
    const smallLimitSetup = setupMcpEnv({ MAX_HEADLESS_MCP_PROJECT_BYTES: '100' });
    const smallToken = await issueApiKey(smallLimitSetup.baseDb, smallLimitSetup.userId, [
      'studio:read',
      'studio:write',
    ]);
    await seedCloudProject(smallLimitSetup, { id: 'proj-over-100', name: 'Over 100B' });
    const smallGetSpy = vi.spyOn(smallLimitSetup.bucket, 'get');

    const smallRes = await rpcCall(smallLimitSetup.env, smallToken, 'tools/call', {
      name: 'inspect_scene',
      arguments: {},
    });
    expect(
      (smallRes.body.result as { structuredContent: { errorCode: string } }).structuredContent
        .errorCode,
    ).toBe('PROJECT_TOO_LARGE_FOR_HEADLESS');
    expect(smallGetSpy).not.toHaveBeenCalled();
  });

  it('enforces studio:read, studio:write, projects:write scopes including run_studio_batch highest-scope checks', async () => {
    const setup = setupMcpEnv();
    await seedCloudProject(setup, { id: 'proj-scope', name: 'Scoped Project' });
    mockBridgeFetch(() => new Response(JSON.stringify({ connected: false }), { status: 200 }));

    const readOnlyToken = await issueApiKey(setup.baseDb, setup.userId, ['studio:read']);
    const studioWriteToken = await issueApiKey(setup.baseDb, setup.userId, ['studio:write']);
    const projectsWriteToken = await issueApiKey(setup.baseDb, setup.userId, ['projects:write']);

    // studio:read succeeds on read tools and list_cloud
    for (const [name, args] of [
      ['get_gurat_capabilities', {}],
      ['inspect_scene', {}],
      ['list_brushes', { limit: 5 }],
      ['manage_projects', { action: 'list_cloud' }],
    ] as const) {
      const okRes = await rpcCall(setup.env, readOnlyToken, 'tools/call', { name, arguments: args });
      expect((okRes.body.result as { isError?: boolean }).isError).toBe(false);
    }

    // studio:read denied on draw_strokes, manage_projects(create), export_artwork, and batch with draw_strokes
    for (const [name, args] of [
      ['draw_strokes', { strokes: [{ points: [[0, 0, 0], [1, 1, 0]] }] }],
      ['export_artwork', { format: 'svg' }],
      ['manage_projects', { action: 'create', name: 'Should Fail' }],
      ['manage_projects', { action: 'save' }],
      ['manage_projects', { action: 'rename', name: 'Nope' }],
      ['manage_projects', { action: 'open', projectId: 'proj-scope' }],
      [
        'run_studio_batch',
        {
          label: 'Mixed',
          steps: [
            { tool: 'inspect_scene', args: {} },
            { tool: 'draw_strokes', args: { strokes: [{ points: [[0, 0, 0], [1, 1, 0]] }] } },
          ],
        },
      ],
    ] as const) {
      const denied = await rpcCall(setup.env, readOnlyToken, 'tools/call', { name, arguments: args });
      const payload = denied.body.result as {
        isError?: boolean;
        structuredContent: { errorCode: string };
      };
      expect(payload.isError).toBe(true);
      expect(payload.structuredContent.errorCode).toBe('FORBIDDEN');
    }

    // studio:write allows draw_strokes and inspect_scene, denies manage_projects(create) and batch with manage_projects(create)
    const writeDraw = await rpcCall(setup.env, studioWriteToken, 'tools/call', {
      name: 'draw_strokes',
      arguments: { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] },
    });
    expect((writeDraw.body.result as { isError?: boolean }).isError).toBe(false);

    const writeProj = await rpcCall(setup.env, studioWriteToken, 'tools/call', {
      name: 'manage_projects',
      arguments: { action: 'create', name: 'Nope' },
    });
    expect(
      (writeProj.body.result as { structuredContent: { errorCode: string } }).structuredContent
        .errorCode,
    ).toBe('FORBIDDEN');

    const writeBatchProj = await rpcCall(setup.env, studioWriteToken, 'tools/call', {
      name: 'run_studio_batch',
      arguments: {
        steps: [{ tool: 'manage_projects', args: { action: 'create', name: 'Nope' } }],
      },
    });
    expect(
      (writeBatchProj.body.result as { structuredContent: { errorCode: string } }).structuredContent
        .errorCode,
    ).toBe('FORBIDDEN');

    // projects:write allows inspect_scene and manage_projects(create), denies draw_strokes
    const projRead = await rpcCall(setup.env, projectsWriteToken, 'tools/call', {
      name: 'inspect_scene',
      arguments: {},
    });
    expect((projRead.body.result as { isError?: boolean }).isError).toBe(false);

    const projCreate = await rpcCall(setup.env, projectsWriteToken, 'tools/call', {
      name: 'manage_projects',
      arguments: { action: 'create', name: 'Allowed Project' },
    });
    expect((projCreate.body.result as { isError?: boolean }).isError).toBe(false);

    const projDraw = await rpcCall(setup.env, projectsWriteToken, 'tools/call', {
      name: 'draw_strokes',
      arguments: { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] },
    });
    expect(
      (projDraw.body.result as { structuredContent: { errorCode: string } }).structuredContent
        .errorCode,
    ).toBe('FORBIDDEN');
  });

  it('rejects oversized Content-Length and oversized raw request streams with HTTP 413 and MCP/CORS headers before parsing', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, ['studio:read']);

    // Oversized declared Content-Length fails fast without parsing
    const declaredStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":1,"method":"ping"}'));
        controller.close();
      },
    });
    const declaredReq = new Request('https://gurat.pages.dev/api/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Content-Length': String(MAX_MCP_REQUEST_BYTES + 1),
      },
      body: declaredStream,
      duplex: 'half',
    } as RequestInit);

    const declaredRes = await mcpPost({ request: declaredReq, env: setup.env, params: {} });
    expect(declaredRes.status).toBe(413);
    expect(declaredRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    expect(declaredRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const declaredBody = (await declaredRes.json()) as {
      jsonrpc: string;
      id: unknown;
      error: { code: number; message: string };
    };
    expect(declaredBody.jsonrpc).toBe('2.0');
    expect(declaredBody.id).toBeNull();
    expect(declaredBody.error.code).toBe(-32600);

    // Oversized raw stream with no Content-Length header is aborted mid-stream
    const chunk = new Uint8Array(256 * 1024);
    chunk.fill(0x20);
    let emitted = 0;
    const rawStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (emitted < MAX_MCP_REQUEST_BYTES + chunk.byteLength) {
          emitted += chunk.byteLength;
          controller.enqueue(chunk);
        } else {
          controller.close();
        }
      },
    });
    const rawReq = new Request('https://gurat.pages.dev/api/mcp', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: rawStream,
      duplex: 'half',
    } as RequestInit);

    const rawRes = await mcpPost({ request: rawReq, env: setup.env, params: {} });
    expect(rawRes.status).toBe(413);
    expect(rawRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    expect(rawRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const rawBody = (await rawRes.json()) as {
      jsonrpc: string;
      id: unknown;
      error: { code: number; message: string };
    };
    expect(rawBody.jsonrpc).toBe('2.0');
    expect(rawBody.id).toBeNull();
    expect(rawBody.error.code).toBe(-32600);
  });

  it('catches unexpected D1/R2 exceptions with sanitized JSON-RPC -32603 envelopes and preserves partial batch responses', async () => {
    const setup = setupMcpEnv();
    const token = await issueApiKey(setup.baseDb, setup.userId, [
      'studio:read',
      'studio:write',
      'projects:write',
    ]);
    await seedCloudProject(setup, { id: 'proj-err-1', name: 'Error Demo' });
    mockBridgeFetch(() => new Response(JSON.stringify({ connected: false }), { status: 200 }));

    // Throwing R2 get returns sanitized -32603 without leaking raw error string
    const secretErr = 'INTERNAL_R2_CREDENTIAL_TRACE_XYZ';
    vi.spyOn(setup.bucket, 'get').mockRejectedValueOnce(new Error(secretErr));

    const r2FailRes = await rpcCall(
      setup.env,
      token,
      'tools/call',
      { name: 'inspect_scene', arguments: { target: 'cloud' } },
      'err-r2',
    );
    expect(r2FailRes.status).toBe(200);
    expect(r2FailRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    expect(r2FailRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const r2FailText = JSON.stringify(r2FailRes.body);
    expect(r2FailText).not.toContain(secretErr);
    expect(r2FailRes.body).toEqual({
      jsonrpc: '2.0',
      id: 'err-r2',
      error: { code: -32603, message: 'Internal server error.' },
    });

    // Partial batch survives when one D1-backed item throws
    const dbSecretErr = 'D1_SQLITE_DISK_IO_SECRET_123';
    const origPrepare = setup.db.prepare.bind(setup.db);
    vi.spyOn(setup.db, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('FROM user_projects')) {
        throw new Error(dbSecretErr);
      }
      return origPrepare(sql);
    });

    const batchRes = await mcpPost({
      request: makeRpcRequest(
        [
          { jsonrpc: '2.0', id: 1, method: 'ping' },
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'manage_projects', arguments: { action: 'list_cloud' } },
          },
        ],
        token,
      ),
      env: setup.env,
      params: {},
    });
    expect(batchRes.status).toBe(200);
    expect(batchRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    expect(batchRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const batchText = await batchRes.text();
    expect(batchText).not.toContain(dbSecretErr);
    expect(JSON.parse(batchText)).toEqual([
      { jsonrpc: '2.0', id: 1, result: {} },
      {
        jsonrpc: '2.0',
        id: 2,
        error: { code: -32603, message: 'Internal server error.' },
      },
    ]);

    // Top-level auth DB exception returns HTTP 500 JSON-RPC -32603 with MCP + CORS headers
    const authSecretErr = 'AUTH_D1_PANIC_SECRET_999';
    vi.spyOn(setup.baseDb, 'prepare').mockImplementation(() => {
      throw new Error(authSecretErr);
    });
    const topLevelRes = await mcpPost({
      request: makeRpcRequest({ jsonrpc: '2.0', id: 9, method: 'ping' }, token),
      env: setup.env,
      params: {},
    });
    expect(topLevelRes.status).toBe(500);
    expect(topLevelRes.headers.get('Mcp-Protocol-Version')).toBe(MCP_PROTOCOL_VERSION);
    expect(topLevelRes.headers.get('Access-Control-Allow-Origin')).toBe('*');
    const topLevelText = await topLevelRes.text();
    expect(topLevelText).not.toContain(authSecretErr);
    expect(JSON.parse(topLevelText)).toEqual({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32603, message: 'Internal server error.' },
    });
  });
});
