// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import headersRaw from '../../public/_headers?raw';
import wranglerRaw from '../../wrangler.jsonc?raw';
import {
  getUtcDateKey,
  redactSecret,
  validateSafeAiProxyUrl,
} from '../../functions/api/_lib/aiGuard.ts';
import { onRequestPost as aiChatPost } from '../../functions/api/ai/chat.ts';
import {
  MAX_PROXY_REQUESTS_PER_WINDOW,
  MAX_PROXY_RESPONSE_BYTES,
  onRequestPost as aiProxyPost,
} from '../../functions/api/ai/proxy.ts';
import { onRequestGet as aiStatusGet } from '../../functions/api/ai/status.ts';
import { onRequestPost as registerPost } from '../../functions/api/auth/register.ts';
import type { PagesEnv } from '../../functions/api/_lib/types.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
  MockWorkersAi,
} from './_helpers/mockEnv.ts';

async function registerUser(
  env: PagesEnv,
  username: string,
): Promise<{ id: string; cookie: string }> {
  const resp = await registerPost({
    request: makeJsonRequest('/api/auth/register', 'POST', {
      email: `${username}@example.com`,
      username,
      displayName: `${username} Artist`,
      password: 'strong-password-123',
    }),
    env,
    params: {},
  });
  expect(resp.status).toBe(201);
  const data = (await resp.json()) as { user: { id: string } };
  return { id: data.user.id, cookie: extractCookiePair(resp, 'gurat_session') };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('aiGuard helpers', () => {
  it('computes UTC date key, next midnight resetAt ISO, and positive ttlSec', () => {
    // 2027-01-02T12:30:00Z
    const sampleSec = Math.floor(Date.UTC(2027, 0, 2, 12, 30, 0) / 1000);
    const info = getUtcDateKey(sampleSec);
    expect(info.dateKey).toBe('2027-01-02');
    expect(info.resetAtIso).toBe('2027-01-03T00:00:00.000Z');
    expect(info.ttlSec).toBe(11 * 3600 + 30 * 60);
  });

  it('validates safe AI proxy URLs and rejects SSRF targets', () => {
    const blocked = [
      '',
      'not-a-url',
      'http://openrouter.ai/api/v1/chat/completions',
      'https://127.0.0.1/v1/chat/completions',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/v1/chat/completions',
      'https://localhost/v1/chat/completions',
      'https://foo.internal/v1/chat/completions',
      'https://printer.local/v1/chat/completions',
      'https://device.home.arpa/v1/chat/completions',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://[::1]/v1/chat/completions',
      'https://openrouter.ai:8443/api/v1/chat/completions',
      'https://user:pass@openrouter.ai/api/v1/chat/completions',
      'https://intranet/v1/chat/completions',
    ];
    for (const url of blocked) {
      expect(validateSafeAiProxyUrl(url).ok, `expected blocked: ${url}`).toBe(false);
    }

    const allowed = [
      'https://openrouter.ai/api/v1/chat/completions',
      'https://api.openai.com/v1/chat/completions',
      'https://api.deepseek.com/chat/completions',
      'https://api.groq.com/openai/v1/chat/completions',
    ];
    for (const url of allowed) {
      expect(validateSafeAiProxyUrl(url).ok, `expected allowed: ${url}`).toBe(true);
    }
    expect(validateSafeAiProxyUrl('https://api.openai.com:443/v1/chat/completions').ok).toBe(true);
  });

  it('redacts secrets safely including regex metacharacters', () => {
    const secret = 'sk-proj+abc.123$xyz?secret=1';
    expect(redactSecret(`Upstream failed for key ${secret} (${secret})`, secret)).toBe(
      'Upstream failed for key [REDACTED] ([REDACTED])',
    );
    expect(redactSecret('No secret here', '')).toBe('No secret here');
  });
});

describe('Free Gurat AI Status (/api/ai/status)', () => {
  it('reports guest and authenticated quotas, availability, resetAt, and hides fallback secrets', async () => {
    const { env } = createTestEnv();
    const guestResp = await aiStatusGet({
      request: makeJsonRequest('/api/ai/status', 'GET', undefined, { ip: '203.0.113.10' }),
      env,
      params: {},
    });
    expect(guestResp.status).toBe(200);
    const guestStatus = (await guestResp.json()) as {
      freeTierAvailable: boolean;
      model: string;
      remainingToday: number;
      dailyLimit: number;
      resetAt: string;
      globalRemainingToday: number;
      globalDailyLimit: number;
      fallbackConfigured: boolean;
    };
    expect(guestStatus.freeTierAvailable).toBe(true);
    expect(guestStatus.model).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect((guestStatus as { supportsVision?: boolean }).supportsVision).toBe(true);
    expect(guestStatus.dailyLimit).toBe(10);
    expect(guestStatus.remainingToday).toBe(10);
    expect(guestStatus.globalDailyLimit).toBe(200);
    expect(guestStatus.globalRemainingToday).toBe(200);
    expect(guestStatus.fallbackConfigured).toBe(false);
    expect(Number.isNaN(Date.parse(guestStatus.resetAt))).toBe(false);
    expect(Date.parse(guestStatus.resetAt)).toBeGreaterThan(Date.now());

    const user = await registerUser(env, 'status_artist');
    const userResp = await aiStatusGet({
      request: makeJsonRequest('/api/ai/status', 'GET', undefined, {
        cookie: user.cookie,
        ip: '203.0.113.10',
      }),
      env: {
        ...env,
        GURAT_FREE_AI_FALLBACK_URL: 'https://fallback.example.com/v1/chat/completions',
        GURAT_FREE_AI_FALLBACK_KEY: 'sk-fallback-super-secret-do-not-leak',
        GURAT_FREE_AI_FALLBACK_MODEL: 'fallback-model-1',
      },
      params: {},
    });
    expect(userResp.status).toBe(200);
    const rawUserText = await userResp.text();
    expect(rawUserText).not.toContain('sk-fallback-super-secret');
    expect(rawUserText).not.toContain('fallback.example.com');
    const userStatus = JSON.parse(rawUserText) as typeof guestStatus;
    expect(userStatus.dailyLimit).toBe(30);
    expect(userStatus.remainingToday).toBe(30);
    expect(userStatus.fallbackConfigured).toBe(true);

    const unavailableEnv = createTestEnv({ AI: undefined }).env;
    const unavailResp = await aiStatusGet({
      request: makeJsonRequest('/api/ai/status', 'GET'),
      env: unavailableEnv,
      params: {},
    });
    const unavailJson = (await unavailResp.json()) as { freeTierAvailable: boolean };
    expect(unavailJson.freeTierAvailable).toBe(false);
  });
});

describe('Free Gurat AI Chat (/api/ai/chat)', () => {
  it('rejects CSRF origin mismatch and invalid payloads without consuming quota or calling AI', async () => {
    const ai = new MockWorkersAi();
    const { env } = createTestEnv({ AI: ai });

    const csrfResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Hi' }] },
        { origin: 'https://evil.example.com' },
      ),
      env,
      params: {},
    });
    expect(csrfResp.status).toBe(403);
    expect(ai.calls).toHaveLength(0);

    const badPayload = await aiChatPost({
      request: makeJsonRequest('/api/ai/chat', 'POST', { messages: [] }, { ip: '198.51.100.1' }),
      env,
      params: {},
    });
    expect(badPayload.status).toBe(400);
    expect(ai.calls).toHaveLength(0);

    const statusResp = await aiStatusGet({
      request: makeJsonRequest('/api/ai/status', 'GET', undefined, { ip: '198.51.100.1' }),
      env,
      params: {},
    });
    const statusJson = (await statusResp.json()) as { remainingToday: number };
    expect(statusJson.remainingToday).toBe(10);
  });

  it('calls env.AI.run, normalizes Workers AI and OpenAI tool_calls formats, and decrements quota', async () => {
    const ai = new MockWorkersAi(async (_model, input) => {
      const msgs = input.messages as Array<{ content: string }>;
      if (msgs[0]?.content === 'openai-shape') {
        return {
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Drawing circle.',
                tool_calls: [
                  {
                    id: 'call_openai_1',
                    type: 'function',
                    function: {
                      name: 'draw_shape',
                      arguments: JSON.stringify({ shape: 'circle', radius: 1.5 }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 },
        };
      }
      return {
        response: 'Adding a red stroke.',
        tool_calls: [
          {
            name: 'add_stroke',
            arguments: { color: '#ff0000' },
          },
        ],
      };
    });

    const { env } = createTestEnv({ AI: ai });

    const r1 = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        {
          messages: [{ role: 'user', content: 'Draw a red line' }],
          tools: [{ type: 'function', function: { name: 'add_stroke', parameters: { type: 'object' } } }],
        },
        { ip: '198.51.100.20' },
      ),
      env,
      params: {},
    });
    expect(r1.status).toBe(200);
    const j1 = (await r1.json()) as {
      ok: boolean;
      model: string;
      provider: string;
      text: string;
      toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
      remainingToday: number;
      dailyLimit: number;
      resetAt: string;
    };
    expect(j1.ok).toBe(true);
    expect(j1.provider).toBe('workers-ai');
    expect(j1.model).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(j1.text).toBe('Adding a red stroke.');
    expect(j1.toolCalls).toEqual([
      { id: 'call_1', name: 'add_stroke', arguments: { color: '#ff0000' } },
    ]);
    expect(j1.dailyLimit).toBe(10);
    expect(j1.remainingToday).toBe(9);

    const r2 = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'openai-shape' }] },
        { ip: '198.51.100.20' },
      ),
      env,
      params: {},
    });
    expect(r2.status).toBe(200);
    const j2 = (await r2.json()) as typeof j1 & { usage?: { total_tokens: number } };
    expect(j2.text).toBe('Drawing circle.');
    expect(j2.toolCalls).toEqual([
      { id: 'call_openai_1', name: 'draw_shape', arguments: { shape: 'circle', radius: 1.5 } },
    ]);
    expect(j2.usage?.total_tokens).toBe(30);
    expect(j2.remainingToday).toBe(8);
    expect(ai.calls).toHaveLength(2);
  });

  it('streams SSE events when stream=true or Accept is text/event-stream, including error events', async () => {
    const ai = new MockWorkersAi(async () => ({
      response: 'Hello from stream.',
      tool_calls: [{ name: 'clear_canvas', arguments: {} }],
    }));
    const { env } = createTestEnv({ AI: ai });

    const sseResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Stream please' }], stream: true },
        { ip: '198.51.100.30' },
      ),
      env,
      params: {},
    });
    expect(sseResp.status).toBe(200);
    expect(sseResp.headers.get('Content-Type')).toContain('text/event-stream');
    const body = await sseResp.text();
    const events = body
      .split('\n\n')
      .map((chunk) => chunk.trim())
      .filter((chunk) => chunk.startsWith('data: '))
      .map((chunk) => JSON.parse(chunk.slice(6)) as { type: string; [k: string]: unknown });
    expect(events.map((e) => e.type)).toEqual(['text', 'tool_calls', 'done']);
    expect(events[0].text).toBe('Hello from stream.');
    expect(events[1].toolCalls).toEqual([{ id: 'call_1', name: 'clear_canvas', arguments: {} }]);
    expect(events[2].remainingToday).toBe(9);

    // Accept: text/event-stream + thrown error emits error SSE event
    const failingAi = new MockWorkersAi(async () => {
      throw new Error('Workers AI inference failed');
    });
    const failEnv = createTestEnv({ AI: failingAi }).env;
    const errSseResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Trigger error' }] },
        { ip: '198.51.100.31', headers: { Accept: 'text/event-stream' } },
      ),
      env: failEnv,
      params: {},
    });
    expect(errSseResp.status).toBe(200);
    expect(errSseResp.headers.get('Content-Type')).toContain('text/event-stream');
    const errBody = await errSseResp.text();
    expect(errBody).toContain('"type":"error"');
  });

  it('enforces global daily D1 circuit breaker and spills over to configured fallback URL only when configured', async () => {
    const ai = new MockWorkersAi(async () => ({ response: 'Workers AI reply' }));
    const { env, db } = createTestEnv({
      AI: ai,
      GURAT_FREE_DAILY_GLOBAL_LIMIT: '2',
      GURAT_FREE_USER_DAILY_LIMIT: '10',
      GURAT_FREE_GUEST_DAILY_LIMIT: '10',
    });

    const { dateKey, ttlSec } = getUtcDateKey();
    const now = Math.floor(Date.now() / 1000);
    db.rateLimits.set(`ai_global:${dateKey}`, {
      key: `ai_global:${dateKey}`,
      count: 2,
      window_start: now,
      expires_at: now + ttlSec,
    });

    // Without fallback: HTTP 429 FREE_QUOTA_EXCEEDED scope global, env.AI.run NOT called
    const blockedResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Hello' }] },
        { ip: '198.51.100.50' },
      ),
      env,
      params: {},
    });
    expect(blockedResp.status).toBe(429);
    const blockedJson = (await blockedResp.json()) as {
      code: string;
      scope: string;
      resetAt: string;
      error: string;
    };
    expect(blockedJson.code).toBe('FREE_QUOTA_EXCEEDED');
    expect(blockedJson.scope).toBe('global');
    expect(blockedJson.error).not.toContain('\u2014');
    expect(Number.isNaN(Date.parse(blockedJson.resetAt))).toBe(false);
    expect(ai.calls).toHaveLength(0);

    // With fallback configured: spills over to fallback URL with redirect: 'error', never calls env.AI.run
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://fallback.example.com/v1/chat/completions');
      expect(init?.redirect).toBe('error');
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer sk-fallback-key-999');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Fallback response ok' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const spilloverEnv: PagesEnv = {
      ...env,
      GURAT_FREE_AI_FALLBACK_URL: 'https://fallback.example.com/v1/chat/completions',
      GURAT_FREE_AI_FALLBACK_KEY: 'sk-fallback-key-999',
      GURAT_FREE_AI_FALLBACK_MODEL: 'meta-llama/fallback-70b',
    };
    const spilloverResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Hello via fallback' }] },
        { ip: '198.51.100.51' },
      ),
      env: spilloverEnv,
      params: {},
    });
    expect(spilloverResp.status).toBe(200);
    const spilloverJson = (await spilloverResp.json()) as {
      ok: boolean;
      provider: string;
      model: string;
      text: string;
    };
    expect(spilloverJson.ok).toBe(true);
    expect(spilloverJson.provider).toBe('fallback');
    expect(spilloverJson.model).toBe('meta-llama/fallback-70b');
    expect(spilloverJson.text).toBe('Fallback response ok');
    expect(ai.calls).toHaveLength(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Fallback error MUST redact fallback key
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Bad key sk-fallback-key-999', { status: 401 })),
    );
    const failSpillover = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'Should redact' }] },
        { ip: '198.51.100.52' },
      ),
      env: spilloverEnv,
      params: {},
    });
    expect(failSpillover.status).toBe(502);
    const failText = await failSpillover.text();
    expect(failText).not.toContain('sk-fallback-key-999');
  });

  it('enforces per-guest and per-user daily limits with scope guest/user', async () => {
    const ai = new MockWorkersAi(async () => ({ response: 'ok' }));
    const { env } = createTestEnv({
      AI: ai,
      GURAT_FREE_GUEST_DAILY_LIMIT: '2',
      GURAT_FREE_USER_DAILY_LIMIT: '3',
      GURAT_FREE_AI_FALLBACK_URL: 'https://fallback.example.com/v1/chat/completions',
      GURAT_FREE_AI_FALLBACK_KEY: 'sk-should-not-be-used-for-user-quota',
      GURAT_FREE_AI_FALLBACK_MODEL: 'fallback-model',
    });

    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // Guest makes 2 ok calls, 3rd returns 429 scope 'guest' (no fallback spillover)
    for (let i = 0; i < 2; i++) {
      const resp = await aiChatPost({
        request: makeJsonRequest(
          '/api/ai/chat',
          'POST',
          { messages: [{ role: 'user', content: `g${i}` }] },
          { ip: '198.51.100.70' },
        ),
        env,
        params: {},
      });
      expect(resp.status).toBe(200);
    }
    const guestBlocked = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'g2' }] },
        { ip: '198.51.100.70' },
      ),
      env,
      params: {},
    });
    expect(guestBlocked.status).toBe(429);
    const guestBlockedJson = (await guestBlocked.json()) as { code: string; scope: string };
    expect(guestBlockedJson.code).toBe('FREE_QUOTA_EXCEEDED');
    expect(guestBlockedJson.scope).toBe('guest');
    expect(fetchMock).not.toHaveBeenCalled();

    // Authenticated user gets 3 calls, 4th returns 429 scope 'user'
    const user = await registerUser(env, 'quota_user');
    for (let i = 0; i < 3; i++) {
      const resp = await aiChatPost({
        request: makeJsonRequest(
          '/api/ai/chat',
          'POST',
          { messages: [{ role: 'user', content: `u${i}` }] },
          { cookie: user.cookie, ip: '198.51.100.70' },
        ),
        env,
        params: {},
      });
      expect(resp.status).toBe(200);
    }
    const userBlocked = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: [{ role: 'user', content: 'u3' }] },
        { cookie: user.cookie, ip: '198.51.100.70' },
      ),
      env,
      params: {},
    });
    expect(userBlocked.status).toBe(429);
    const userBlockedJson = (await userBlocked.json()) as { code: string; scope: string };
    expect(userBlockedJson.code).toBe('FREE_QUOTA_EXCEEDED');
    expect(userBlockedJson.scope).toBe('user');
    expect(ai.calls).toHaveLength(5);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('BYOK AI CORS Proxy (/api/ai/proxy)', () => {
  it('enforces CSRF origin and strict SSRF URL rejection', async () => {
    const { env } = createTestEnv();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const csrfResp = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        {
          provider: 'anthropic',
          apiKey: 'sk-ant-test',
          payload: { model: 'claude-3-5-sonnet-latest', messages: [] },
        },
        { origin: 'https://attacker.example.com' },
      ),
      env,
      params: {},
    });
    expect(csrfResp.status).toBe(403);

    const blockedUrls = [
      'http://openrouter.ai/api/v1/chat/completions',
      'https://127.0.0.1/v1/chat/completions',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/v1/chat/completions',
      'https://localhost/v1/chat/completions',
      'https://foo.internal/v1/chat/completions',
      'https://[::1]/v1/chat/completions',
    ];

    for (const targetUrl of blockedUrls) {
      const resp = await aiProxyPost({
        request: makeJsonRequest('/api/ai/proxy', 'POST', {
          provider: 'openai-compatible',
          targetUrl,
          apiKey: 'sk-test-secret-123',
          payload: { model: 'test', messages: [] },
        }),
        env,
        params: {},
      });
      expect(resp.status, `expected 400 for ${targetUrl}`).toBe(400);
    }

    const badKey = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'anthropic',
        apiKey: 'sk-bad\r\nInjected: yes',
        payload: { model: 'claude', messages: [] },
      }),
      env,
      params: {},
    });
    expect(badKey.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('forwards valid Anthropic and OpenAI-compatible payloads with redirect: error and never leaks apiKey', async () => {
    const { env } = createTestEnv();
    const anthropicKey = 'sk-ant-api03-super-secret-xyz';
    const openaiKey = 'sk-openai-super-secret-abc';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(init?.redirect).toBe('error');
      const headers = new Headers(init?.headers);

      if (url === 'https://api.anthropic.com/v1/messages') {
        expect(headers.get('x-api-key')).toBe(anthropicKey);
        expect(headers.get('anthropic-version')).toBe('2023-06-01');
        return new Response(
          JSON.stringify({ id: 'msg_1', content: [{ type: 'text', text: 'Anthropic reply' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://openrouter.ai/api/v1/chat/completions') {
        expect(headers.get('Authorization')).toBe(`Bearer ${openaiKey}`);
        return new Response(
          JSON.stringify({ error: { message: `Invalid API key provided: ${openaiKey}` } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://api.deepseek.com/chat/completions') {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"hi"}}]}\n\n'));
            controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        });
      }

      throw new Error(`Unexpected upstream URL: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    // Anthropic forward (ignores supplied targetUrl)
    const antResp = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'anthropic',
        targetUrl: 'https://127.0.0.1/should-be-ignored',
        apiKey: anthropicKey,
        payload: { model: 'claude-3-5-sonnet-latest', messages: [{ role: 'user', content: 'hi' }] },
      }),
      env,
      params: {},
    });
    expect(antResp.status).toBe(200);
    expect(await antResp.json()).toEqual({
      id: 'msg_1',
      content: [{ type: 'text', text: 'Anthropic reply' }],
    });

    // OpenAI-compatible error MUST preserve 401 status and redact apiKey
    const oaiErr = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'openai-compatible',
        targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: openaiKey,
        payload: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
      }),
      env,
      params: {},
    });
    expect(oaiErr.status).toBe(401);
    const errText = await oaiErr.text();
    expect(errText).not.toContain(openaiKey);
    expect(errText).toContain('[REDACTED]');

    // OpenAI-compatible SSE stream passthrough
    const sseResp = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'openai-compatible',
        targetUrl: 'https://api.deepseek.com/chat/completions',
        apiKey: 'sk-deepseek-stream-key',
        payload: { model: 'deepseek-chat', stream: true, messages: [{ role: 'user', content: 'hi' }] },
      }),
      env,
      params: {},
    });
    expect(sseResp.status).toBe(200);
    expect(sseResp.headers.get('Content-Type')).toContain('text/event-stream');
    expect(await sseResp.text()).toContain('data: [DONE]');

    // Network/redirect error never leaks apiKey
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error(`Redirect rejected with key ${openaiKey}`);
      }),
    );
    const netErr = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'openai-compatible',
        targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: openaiKey,
        payload: { model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] },
      }),
      env,
      params: {},
    });
    expect(netErr.status).toBe(502);
    const netErrText = await netErr.text();
    expect(netErrText).not.toContain(openaiKey);
  });

  it('enforces per-IP rate limiting with 429 and Retry-After while keeping other IPs and DB-less mode working', async () => {
    const { env } = createTestEnv();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    for (let i = 0; i < MAX_PROXY_REQUESTS_PER_WINDOW; i++) {
      const resp = await aiProxyPost({
        request: makeJsonRequest(
          '/api/ai/proxy',
          'POST',
          {
            provider: 'openai-compatible',
            targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
            apiKey: 'sk-rate-test',
            payload: { model: 'gpt-4o-mini', messages: [] },
          },
          { ip: '198.51.100.200' },
        ),
        env,
        params: {},
      });
      expect(resp.status).toBe(200);
    }

    const limitedResp = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        {
          provider: 'openai-compatible',
          targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: 'sk-rate-test',
          payload: { model: 'gpt-4o-mini', messages: [] },
        },
        { ip: '198.51.100.200' },
      ),
      env,
      params: {},
    });
    expect(limitedResp.status).toBe(429);
    const retryAfter = Number(limitedResp.headers.get('Retry-After'));
    expect(Number.isFinite(retryAfter) && retryAfter > 0).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(MAX_PROXY_REQUESTS_PER_WINDOW);

    const otherIpResp = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        {
          provider: 'openai-compatible',
          targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: 'sk-rate-test',
          payload: { model: 'gpt-4o-mini', messages: [] },
        },
        { ip: '198.51.100.201' },
      ),
      env,
      params: {},
    });
    expect(otherIpResp.status).toBe(200);

    const dbLessEnv = createTestEnv({ DB: undefined }).env;
    const dbLessResp = await aiProxyPost({
      request: makeJsonRequest('/api/ai/proxy', 'POST', {
        provider: 'openai-compatible',
        targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: 'sk-rate-test',
        payload: { model: 'gpt-4o-mini', messages: [] },
      }),
      env: dbLessEnv,
      params: {},
    });
    expect(dbLessResp.status).toBe(200);
  });

  it('rejects oversized upstream responses (via Content-Length and streaming body) and cancels the stream', async () => {
    const { env } = createTestEnv();

    // Declared Content-Length > MAX_PROXY_RESPONSE_BYTES
    const cancelSpyHeader = vi.fn();
    const headerStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1024));
      },
      cancel: cancelSpyHeader,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(headerStream, {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'Content-Length': String(MAX_PROXY_RESPONSE_BYTES + 1),
            },
          }),
      ),
    );
    const headerTooBig = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        {
          provider: 'openai-compatible',
          targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: 'sk-size-test',
          payload: { model: 'gpt-4o-mini', messages: [] },
        },
        { ip: '198.51.100.210' },
      ),
      env,
      params: {},
    });
    expect(headerTooBig.status).toBe(502);
    expect(cancelSpyHeader).toHaveBeenCalledTimes(1);

    // Chunked stream with no Content-Length exceeding MAX_PROXY_RESPONSE_BYTES
    const cancelSpyChunk = vi.fn();
    let chunksSent = 0;
    const chunkSize = 1024 * 1024;
    const bigStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          chunksSent += 1;
          controller.enqueue(new Uint8Array(chunkSize));
        },
        cancel: cancelSpyChunk,
      },
      { highWaterMark: 0 },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(bigStream, {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    const chunkTooBig = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        {
          provider: 'openai-compatible',
          targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
          apiKey: 'sk-size-test',
          payload: { model: 'gpt-4o-mini', messages: [] },
        },
        { ip: '198.51.100.211' },
      ),
      env,
      params: {},
    });
    expect(chunkTooBig.status).toBe(502);
    expect(cancelSpyChunk).toHaveBeenCalledTimes(1);
    expect(chunksSent).toBe(5);
  });

  it('rejects oversized request envelopes with 413 before JSON.parse on both /api/ai/chat and /api/ai/proxy', async () => {
    const ai = new MockWorkersAi();
    const { env } = createTestEnv({ AI: ai });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // Invalid JSON with oversized Content-Length MUST return 413 (not 400 from JSON.parse)
    const chatHeaderReq = new Request('https://gurat.pages.dev/api/ai/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
        'Content-Length': String(1536 * 1024 + 1),
      },
      body: 'not-valid-json',
    });
    expect((await aiChatPost({ request: chatHeaderReq, env, params: {} })).status).toBe(413);

    const proxyHeaderReq = new Request('https://gurat.pages.dev/api/ai/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
        'Content-Length': String(1536 * 1024 + 1),
      },
      body: 'not-valid-json',
    });
    expect((await aiProxyPost({ request: proxyHeaderReq, env, params: {} })).status).toBe(413);

    // Actual raw body exceeding limit without Content-Length header
    const chatOversizedBody = JSON.stringify({
      messages: [{ role: 'user', content: 'x'.repeat(1536 * 1024 + 128) }],
    });
    const chatStreamReq = new Request('https://gurat.pages.dev/api/ai/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: chatOversizedBody,
    });
    expect((await aiChatPost({ request: chatStreamReq, env, params: {} })).status).toBe(413);

    // Oversized proxy envelope even when body.payload itself is tiny
    const proxyOversizedEnvelope = JSON.stringify({
      provider: 'openai-compatible',
      targetUrl: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: 'sk-ok',
      payload: { model: 'gpt-4o-mini', messages: [] },
      extraPadding: 'p'.repeat(1536 * 1024 + 128),
    });
    const proxyStreamReq = new Request('https://gurat.pages.dev/api/ai/proxy', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://gurat.pages.dev',
      },
      body: proxyOversizedEnvelope,
    });
    expect((await aiProxyPost({ request: proxyStreamReq, env, params: {} })).status).toBe(413);

    expect(ai.calls).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('CSP headers and wrangler.jsonc configuration', () => {
  it('allows only curated AI vendor hosts and Ollama/LM Studio loopback ports in connect-src without wildcards', () => {
    const cspLine = headersRaw
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith('Content-Security-Policy:'));
    expect(cspLine).toBeTruthy();

    const connectMatch = /connect-src\s+([^;]+)/.exec(cspLine!);
    expect(connectMatch).toBeTruthy();
    const tokens = connectMatch![1].trim().split(/\s+/);

    const requiredHosts = [
      'https://openrouter.ai',
      'https://api.openai.com',
      'https://generativelanguage.googleapis.com',
      'https://api.groq.com',
      'https://api.deepseek.com',
      'https://api.together.xyz',
      'http://localhost:11434',
      'http://127.0.0.1:11434',
      'http://localhost:1234',
      'http://127.0.0.1:1234',
    ];
    for (const host of requiredHosts) {
      expect(tokens, `missing ${host} in connect-src`).toContain(host);
    }

    expect(tokens).not.toContain('https:');
    expect(tokens).not.toContain('http:');
    expect(tokens).not.toContain('*');
    expect(cspLine!).not.toMatch(/(?:^|\s|;)https:(?:\s|;|$)/);
  });

  it('configures Cloudflare Workers AI binding and default free-tier vars in wrangler.jsonc', () => {
    const parsed = JSON.parse(wranglerRaw) as {
      ai?: { binding?: string };
      vars?: Record<string, string>;
    };
    expect(parsed.ai).toEqual({ binding: 'AI' });
    expect(parsed.vars?.GURAT_FREE_AI_MODEL).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(parsed.vars?.GURAT_FREE_DAILY_GLOBAL_LIMIT).toBe('200');
    expect(parsed.vars?.GURAT_FREE_USER_DAILY_LIMIT).toBe('30');
    expect(parsed.vars?.GURAT_FREE_GUEST_DAILY_LIMIT).toBe('10');
    expect(parsed.vars?.MAX_HEADLESS_MCP_PROJECT_BYTES).toBe('4194304');
  });

  it('sanitizes assistant content:null to empty string for Workers AI multi-turn tool calls and handles multimodal parts', async () => {
    const ai = new MockWorkersAi(() => ({ response: 'Room complete.' }));
    const { env } = createTestEnv({ AI: ai });

    const multimodalMessages = [
      { role: 'system', content: 'You are Gurat AI.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Build a room' },
          { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
        ],
      },
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'run_studio_batch', arguments: '{"steps":[]}' },
          },
        ],
      },
      {
        role: 'tool',
        tool_call_id: 'call_1',
        name: 'run_studio_batch',
        content: '{"ok":true}',
      },
    ];

    // Default multimodal model preserves image_url parts and coerces assistant content:null -> ""
    const visionResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: multimodalMessages, stream: false },
        { ip: '198.51.100.77' },
      ),
      env,
      params: {},
    });
    expect(visionResp.status).toBe(200);
    const visionInput = ai.calls[0].input as { messages: Array<{ role: string; content: unknown }> };
    expect(Array.isArray(visionInput.messages[1].content)).toBe(true);
    expect(visionInput.messages[2].content).toBe('');

    // Text-only model override flattens multimodal arrays to plain text string
    const textOnlyResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        { messages: multimodalMessages, stream: false },
        { ip: '198.51.100.78' },
      ),
      env: { ...env, GURAT_FREE_AI_MODEL: '@cf/meta/llama-3.3-70b-instruct-fp8-fast' },
      params: {},
    });
    expect(textOnlyResp.status).toBe(200);
    const textInput = ai.calls[1].input as { messages: Array<{ role: string; content: unknown }> };
    expect(textInput.messages[1].content).toBe('Build a room');
    expect(textInput.messages[2].content).toBe('');
  });

  it('extracts Meta Llama 4 pythonic tool calls emitted in response text when native tool_calls is empty', async () => {
    const llama4Text =
      '[configure_tool(studio="draw"), draw_shapes(shapes=[{\'kind\': \'rectangle\', \'center\': [0, 0, 0], \'normal\': [0, 1, 0], \'width\': 5, \'height\': 5, \'createFill\': True, \'fillColor\': \'#F5DEB3\'}]), manage_3d_guides(action="add", primitiveKind="cube", position=[1, 0.5, 0], scale=[1, 1, 1], visible=True), set_camera(preset="iso")]';
    const ai = new MockWorkersAi(() => ({ response: llama4Text }));
    const { env } = createTestEnv({ AI: ai });

    const resp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        {
          messages: [{ role: 'user', content: 'Build a cozy study room' }],
          tools: [
            { type: 'function', function: { name: 'configure_tool', parameters: { type: 'object' } } },
            { type: 'function', function: { name: 'draw_shapes', parameters: { type: 'object' } } },
            { type: 'function', function: { name: 'manage_3d_guides', parameters: { type: 'object' } } },
            { type: 'function', function: { name: 'set_camera', parameters: { type: 'object' } } },
          ],
          stream: false,
        },
        { ip: '198.51.100.79' },
      ),
      env,
      params: {},
    });

    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      text: string;
      toolCalls: Array<{ name: string; arguments: Record<string, unknown> }>;
    };
    expect(json.text).toBe('');
    expect(json.toolCalls.map((c) => c.name)).toEqual([
      'configure_tool',
      'draw_shapes',
      'manage_3d_guides',
      'set_camera',
    ]);
    expect(json.toolCalls[1].arguments).toMatchObject({
      shapes: [{ kind: 'rectangle', createFill: true, fillColor: '#F5DEB3' }],
    });
    expect(json.toolCalls[2].arguments).toMatchObject({
      action: 'add',
      primitiveKind: 'cube',
      visible: true,
    });
    expect(json.toolCalls[3].arguments).toEqual({ preset: 'iso' });
  });

  it('supports allowlisted Free AI model selection, reasoning_effort, and proxy action=list_models', async () => {
    const ai = new MockWorkersAi(() => ({ response: 'Done.' }));
    const { env } = createTestEnv({ AI: ai });

    // Allowlisted reasoning model works and receives reasoning_effort
    const qwqResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        {
          model: '@cf/qwen/qwq-32b',
          reasoning_effort: 'high',
          messages: [{ role: 'user', content: 'Plan a 3D house' }],
          stream: false,
        },
        { ip: '198.51.100.81' },
      ),
      env,
      params: {},
    });
    expect(qwqResp.status).toBe(200);
    expect(ai.calls[0].model).toBe('@cf/qwen/qwq-32b');
    expect((ai.calls[0].input as { reasoning_effort?: string }).reasoning_effort).toBe('high');

    // Unlisted model falls back strictly to default server model
    const unlistedResp = await aiChatPost({
      request: makeJsonRequest(
        '/api/ai/chat',
        'POST',
        {
          model: '@cf/unapproved/arbitrary-model',
          messages: [{ role: 'user', content: 'Hi' }],
          stream: false,
        },
        { ip: '198.51.100.82' },
      ),
      env,
      params: {},
    });
    expect(unlistedResp.status).toBe(200);
    expect(ai.calls[1].model).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');

    // Proxy list_models calls Anthropic GET /v1/models cleanly
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.anthropic.com/v1/models');
      expect(init?.method).toBe('GET');
      return new Response(JSON.stringify({ data: [{ id: 'claude-sonnet-4-20250514' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const listResp = await aiProxyPost({
      request: makeJsonRequest(
        '/api/ai/proxy',
        'POST',
        { provider: 'anthropic', action: 'list_models', apiKey: 'sk-ant-key' },
        { ip: '198.51.100.83' },
      ),
      env,
      params: {},
    });
    expect(listResp.status).toBe(200);
    expect(((await listResp.json()) as { data: Array<{ id: string }> }).data[0].id).toBe(
      'claude-sonnet-4-20250514',
    );
  });
});
