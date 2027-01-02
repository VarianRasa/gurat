import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProject } from '../../../src/engine/core/types';
import { createHeadlessExecutor } from '../../../src/engine/ai/HeadlessProjectExecutor';
import type { GuratAiToolName, GuratCommandExecutor, ToolCallResult } from '../../../src/engine/ai/types';
import { EN_MESSAGES } from '../../../src/i18n/en';
import { ID_MESSAGES } from '../../../src/i18n/id';
import { SUPPORTED_LOCALES, translate } from '../../../src/i18n';
import {
  OPENROUTER_AUTH_URL,
  OPENROUTER_KEYS_EXCHANGE_URL,
  clearStoredOpenRouterKey,
  completeOpenRouterPkceCallback,
  readStoredOpenRouterKey,
  saveStoredOpenRouterKey,
  startOpenRouterPkceLogin,
} from '../../../src/services/openRouterOAuth';
import {
  OFFLINE_ART_RECIPES,
  runOfflineArtRecipe,
} from '../../../src/services/offlineArtHelper';
import {
  MAX_AI_LOOP_STEPS,
  clearByokApiKey,
  detectOllamaModels,
  readByokApiKey,
  readByokConfig,
  runGuratAiTurn,
  saveByokApiKey,
  saveByokConfig,
  testByokConnection,
  type AiProviderAdapter,
  type AiProviderStepRequest,
  type AiProviderStepResponse,
} from '../../../src/services/guratAi';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

const FORBIDDEN_BUZZWORD_PATTERNS: RegExp[] = [
  /\bai[\s-]*powered\b/i,
  /\brevolutionary\b/i,
  /\bnext[\s-]*generation\b/i,
  /\bseamless\b/i,
  /\bcutting[\s-]*edge\b/i,
  /\bintelligent\b/i,
  /\bultimate\b/i,
  /\bpowerful\b/i,
  /\beffortless\b/i,
];

const FAKE_UPSELL_PATTERNS: RegExp[] = [
  /\bupgrade to pro\b/i,
  /\bpro plan\b/i,
  /\bsubscribe\b/i,
  /\bpaid tier\b/i,
];

async function sha256Base64Url(input: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input),
  );
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

describe('Gurat i18n foundation', () => {
  it('en.ts and id.ts have 100% identical keys, zero em dashes, zero buzzwords, and zero fake upsell copy', () => {
    const enKeys = Object.keys(EN_MESSAGES).sort();
    const idKeys = Object.keys(ID_MESSAGES).sort();

    expect(enKeys.length).toBeGreaterThan(50);
    expect(idKeys).toEqual(enKeys);
    expect(SUPPORTED_LOCALES.map((l) => l.id)).toEqual(['en', 'id']);

    for (const key of enKeys) {
      const enVal = EN_MESSAGES[key as keyof typeof EN_MESSAGES];
      const idVal = ID_MESSAGES[key as keyof typeof ID_MESSAGES];
      expect(enVal.trim().length, `empty en value for ${key}`).toBeGreaterThan(0);
      expect(idVal.trim().length, `empty id value for ${key}`).toBeGreaterThan(0);
      expect(enVal, `em dash in en:${key}`).not.toContain('—');
      expect(idVal, `em dash in id:${key}`).not.toContain('—');

      for (const re of FORBIDDEN_BUZZWORD_PATTERNS) {
        expect(enVal, `buzzword ${re} in en:${key}`).not.toMatch(re);
        expect(idVal, `buzzword ${re} in id:${key}`).not.toMatch(re);
      }
      for (const re of FAKE_UPSELL_PATTERNS) {
        expect(enVal, `fake upsell ${re} in en:${key}`).not.toMatch(re);
        expect(idVal, `fake upsell ${re} in id:${key}`).not.toMatch(re);
      }
    }

    expect(
      translate('en', 'ai.quota.remaining', { remaining: 7, limit: 10 }),
    ).toContain('7');
    expect(
      translate('id', 'ai.quota.remaining', { remaining: 7, limit: 10 }),
    ).toContain('10');
  });
});

describe('OpenRouter OAuth PKCE & key storage hygiene', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it('generates a valid S256 PKCE verifier/challenge and exchanges code via fetch', async () => {
    const callbackUrl = 'https://gurat.art/?openrouter_callback=1';
    const { authUrl, verifier } = await startOpenRouterPkceLogin(callbackUrl);

    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(window.sessionStorage.getItem('gurat-openrouter-pkce-v1')).toBe(verifier);

    const parsed = new URL(authUrl);
    expect(parsed.origin + parsed.pathname).toBe(OPENROUTER_AUTH_URL);
    expect(parsed.searchParams.get('callback_url')).toBe(callbackUrl);
    expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
    const expectedChallenge = await sha256Base64Url(verifier);
    expect(parsed.searchParams.get('code_challenge')).toBe(expectedChallenge);

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ key: 'sk-or-v1-test-key-123' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await completeOpenRouterPkceCallback('auth-code-xyz', fetchMock);
    expect(result.apiKey).toBe('sk-or-v1-test-key-123');
    expect(window.sessionStorage.getItem('gurat-openrouter-pkce-v1')).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      OPENROUTER_KEYS_EXCHANGE_URL,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          code: 'auth-code-xyz',
          code_verifier: verifier,
          code_challenge_method: 'S256',
        }),
      }),
    );
  });

  it('keeps OpenRouter and BYOK keys in sessionStorage unless rememberLocally is true', () => {
    saveStoredOpenRouterKey('sk-or-session', false);
    expect(readStoredOpenRouterKey()).toBe('sk-or-session');
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.getItem('gurat-openrouter-key-v1')).toBe('sk-or-session');

    saveStoredOpenRouterKey('sk-or-remembered', true);
    expect(window.localStorage.getItem('gurat-openrouter-key-v1')).toBe('sk-or-remembered');
    saveStoredOpenRouterKey('sk-or-session-again', false);
    expect(window.localStorage.getItem('gurat-openrouter-key-v1')).toBeNull();
    clearStoredOpenRouterKey();
    expect(readStoredOpenRouterKey()).toBeNull();

    saveByokApiKey('sk-byok-secret', false);
    expect(readByokApiKey()).toBe('sk-byok-secret');
    expect(window.localStorage.length).toBe(0);

    saveByokConfig({
      vendor: 'openai',
      model: 'gpt-4o-mini',
      rememberKeyLocally: false,
    });
    expect(readByokConfig().vendor).toBe('openai');
    expect(window.localStorage.getItem('gurat-ai-byok-key-v1')).toBeNull();

    saveByokApiKey('sk-byok-persisted', true);
    expect(window.localStorage.getItem('gurat-ai-byok-key-v1')).toBe('sk-byok-persisted');
    saveByokApiKey('sk-byok-ephemeral', false);
    expect(window.localStorage.getItem('gurat-ai-byok-key-v1')).toBeNull();
    clearByokApiKey();
    expect(readByokApiKey()).toBeNull();
  });
});

describe('Offline Art Helper', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('executes every offline recipe via run_studio_batch with zero network calls', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(OFFLINE_ART_RECIPES.map((r) => r.id)).toEqual([
      'isometric-room-3d',
      'layered-2d-poster',
      'warm-studio-lighting',
      'sculpt-mascot-stage',
    ]);

    for (const recipe of OFFLINE_ART_RECIPES) {
      const exec = createHeadlessExecutor(createDefaultProject(`${recipe.id} test`));
      const res = await runOfflineArtRecipe(exec, recipe.id);
      expect(res.ok, `recipe ${recipe.id} failed: ${res.error ?? res.summary}`).toBe(true);
      expect(res.tool).toBe('run_studio_batch');

      const project = exec.getProject();
      const totalElements =
        project.strokes.length +
        project.fills.length +
        project.canvases.length +
        project.lights.length +
        project.guides.length +
        (project.assetInstances?.length ?? 0);
      expect(totalElements, `recipe ${recipe.id} produced nothing`).toBeGreaterThan(0);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('generates unique IDs when the same offline recipe is run twice on one executor', async () => {
    for (const recipe of OFFLINE_ART_RECIPES) {
      const exec = createHeadlessExecutor(createDefaultProject(`${recipe.id} repeat`));
      const first = await runOfflineArtRecipe(exec, recipe.id);
      const second = await runOfflineArtRecipe(exec, recipe.id);
      expect(first.ok, `first run of ${recipe.id} failed`).toBe(true);
      expect(second.ok, `second run of ${recipe.id} failed`).toBe(true);

      const project = exec.getProject();
      const assertUnique = (label: string, ids: string[]) => {
        expect(new Set(ids).size, `duplicate ${label} IDs in ${recipe.id}`).toBe(ids.length);
      };

      assertUnique('group', project.groups.map((g) => g.id));
      assertUnique('canvas', project.canvases.map((c) => c.id));
      assertUnique(
        'layer',
        project.canvases.flatMap((c) => c.layers.map((l) => l.id)),
      );
      assertUnique('guide', project.guides.map((g) => g.id));
      assertUnique('light', project.lights.map((l) => l.id));
      assertUnique(
        'assetInstance',
        (project.assetInstances ?? []).map((a) => a.id),
      );
    }
  });
});

describe('runGuratAiTurn agentic loop & provider behavior', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs multi-step tool loop, feeds results back to adapter, and tracks undoableMutations', async () => {
    const exec = createHeadlessExecutor(createDefaultProject('Loop Test'));
    const seenRequests: AiProviderStepRequest[] = [];
    let callIdx = 0;

    const adapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: false,
      async chatStep(req): Promise<AiProviderStepResponse> {
        seenRequests.push({ ...req, messages: [...req.messages] });
        callIdx++;
        if (callIdx === 1) {
          return {
            ok: true,
            text: 'Drawing a line.',
            toolCalls: [
              {
                id: 'call-draw-1',
                name: 'draw_strokes',
                arguments: {
                  strokes: [
                    {
                      points: [
                        [0, 0, 0],
                        [1, 1, 0],
                      ],
                      color: '#2255aa',
                      size: 0.05,
                    },
                  ],
                },
              },
            ],
          };
        }
        return {
          ok: true,
          text: 'Done drawing the blue diagonal stroke.',
          toolCalls: [],
        };
      },
    };

    const deltas: string[] = [];
    const started: string[] = [];
    const completed: string[] = [];

    const result = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter,
      userMessage: 'Draw a blue diagonal stroke',
      locale: 'en',
      executor: exec,
      onTextDelta: (d) => deltas.push(d),
      onStepStart: (s) => started.push(s.tool),
      onStepComplete: (s) => completed.push(`${s.tool}:${s.ok}`),
    });

    expect(result.ok).toBe(true);
    expect(result.undoableMutations).toBe(1);
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].tool).toBe('draw_strokes');
    expect(result.steps[0].ok).toBe(true);
    expect(result.text).toContain('Done drawing the blue diagonal stroke.');
    expect(deltas.join('')).toContain('Done drawing the blue diagonal stroke.');
    expect(started).toEqual(['draw_strokes']);
    expect(completed).toEqual(['draw_strokes:true']);
    expect(exec.getProject().strokes).toHaveLength(1);
    expect(seenRequests).toHaveLength(2);
    expect(seenRequests[1].messages.some((m) => m.role === 'tool' && m.name === 'draw_strokes')).toBe(true);
  });

  it('enforces the MAX_AI_LOOP_STEPS (10) cap', async () => {
    expect(MAX_AI_LOOP_STEPS).toBe(10);
    const exec = createHeadlessExecutor(createDefaultProject('Cap Test'));
    let calls = 0;

    const adapter: AiProviderAdapter = {
      id: 'byok',
      billingMode: 'byok',
      supportsVision: false,
      async chatStep() {
        calls++;
        return {
          ok: true,
          text: '',
          toolCalls: [{ id: `c-${calls}`, name: 'inspect_scene', arguments: { section: 'overview' } }],
        };
      },
    };

    const result = await runGuratAiTurn({
      providerId: 'byok',
      adapter,
      userMessage: 'Keep inspecting forever',
      locale: 'en',
      executor: exec,
    });

    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('MAX_STEPS_EXCEEDED');
    expect(calls).toBe(10);
    expect(result.steps).toHaveLength(10);
  });

  it('honors AbortSignal mid-loop between tool calls', async () => {
    const controller = new AbortController();
    const executedTools: string[] = [];

    const mockExec: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        executedTools.push(tool);
        if (tool === 'draw_strokes') {
          controller.abort();
        }
        return { ok: true, tool, summary: `${tool} ok` };
      },
    };

    const adapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: false,
      async chatStep() {
        return {
          ok: true,
          text: '',
          toolCalls: [
            { id: 'c1', name: 'draw_strokes', arguments: { strokes: [] } },
            { id: 'c2', name: 'set_camera', arguments: { preset: 'front' } },
          ],
        };
      },
    };

    const result = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter,
      userMessage: 'Draw then move camera',
      locale: 'en',
      executor: mockExec,
      signal: controller.signal,
    });

    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('ABORTED');
    expect(executedTools).toContain('draw_strokes');
    expect(executedTools).not.toContain('set_camera');
  });

  it('attaches capture_viewport image only when includeViewportImage is true and provider supports vision', async () => {
    const capturedCalls: string[] = [];
    const mockExec: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        capturedCalls.push(tool);
        if (tool === 'capture_viewport') {
          return {
            ok: true,
            tool,
            summary: 'captured',
            images: [{ mimeType: 'image/png', base64: 'ZmFrZS1wbmc=', width: 512, height: 384 }],
          };
        }
        return { ok: true, tool, summary: 'overview', data: { counts: { strokes: 0 } } };
      },
    };

    const visionRequests: AiProviderStepRequest[] = [];
    const visionAdapter: AiProviderAdapter = {
      id: 'byok',
      billingMode: 'byok',
      supportsVision: true,
      async chatStep(req) {
        visionRequests.push(req);
        return { ok: true, text: 'Looks good.', toolCalls: [] };
      },
    };

    await runGuratAiTurn({
      providerId: 'byok',
      adapter: visionAdapter,
      userMessage: 'Check my drawing',
      locale: 'en',
      executor: mockExec,
      includeViewportImage: true,
    });

    expect(capturedCalls).toContain('capture_viewport');
    const userMsgWithImg = visionRequests[0].messages.find((m) => m.role === 'user');
    expect(userMsgWithImg?.images?.[0]?.base64).toBe('ZmFrZS1wbmc=');

    capturedCalls.length = 0;
    const textOnlyRequests: AiProviderStepRequest[] = [];
    const textOnlyAdapter: AiProviderAdapter = {
      id: 'local-ollama',
      billingMode: 'byok',
      supportsVision: false,
      async chatStep(req) {
        textOnlyRequests.push(req);
        return { ok: true, text: 'Checked metadata.', toolCalls: [] };
      },
    };

    await runGuratAiTurn({
      providerId: 'local-ollama',
      adapter: textOnlyAdapter,
      userMessage: 'Check my drawing',
      locale: 'en',
      executor: mockExec,
      includeViewportImage: true,
    });

    expect(capturedCalls).not.toContain('capture_viewport');
    const userMsgNoImg = textOnlyRequests[0].messages.find((m) => m.role === 'user');
    expect(userMsgNoImg?.images).toBeUndefined();
  });

  it('streams SSE from /api/ai/chat without sending BYOK keys and surfaces FREE_QUOTA_EXCEEDED', async () => {
    saveByokApiKey('sk-must-never-leak-to-free-endpoint', false);
    const exec = createHeadlessExecutor(createDefaultProject('Free SSE'));

    const sseBody = [
      'data: {"type":"text","delta":"Hello "}',
      'data: {"type":"text","delta":"artist."}',
      'data: {"type":"done","model":"@cf/meta/llama-3.3-70b-instruct-fp8-fast"}',
      '',
    ].join('\n\n');

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(sseBody, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      }),
    );

    const deltas: string[] = [];
    const okRes = await runGuratAiTurn({
      providerId: 'gurat-free',
      userMessage: 'Say hi',
      locale: 'en',
      executor: exec,
      fetchImpl: fetchMock,
      onTextDelta: (d) => deltas.push(d),
    });

    expect(okRes.ok).toBe(true);
    expect(okRes.text).toBe('Hello artist.');
    expect(deltas).toEqual(['Hello ', 'artist.']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/ai/chat');
    expect(String(init?.body ?? '')).not.toContain('sk-must-never-leak-to-free-endpoint');
    expect(JSON.stringify(init?.headers ?? {})).not.toContain('sk-must-never-leak-to-free-endpoint');

    const quotaFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: 'Daily limit reached.',
          code: 'FREE_QUOTA_EXCEEDED',
          resetAt: '2027-01-03T00:00:00.000Z',
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const quotaRes = await runGuratAiTurn({
      providerId: 'gurat-free',
      userMessage: 'Say hi again',
      locale: 'en',
      executor: exec,
      fetchImpl: quotaFetch,
    });

    expect(quotaRes.ok).toBe(false);
    expect(quotaRes.errorCode).toBe('FREE_QUOTA_EXCEEDED');
    expect(quotaRes.resetAt).toBe('2027-01-03T00:00:00.000Z');
  });

  it('detects Ollama models and returns corsHint on network/CORS errors', async () => {
    const okFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ models: [{ name: 'llama3.2:latest' }, { name: 'qwen2.5:7b' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const detected = await detectOllamaModels('http://localhost:11434/', okFetch);
    expect(detected).toEqual({ ok: true, models: ['llama3.2:latest', 'qwen2.5:7b'] });

    const corsFetch = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failed = await detectOllamaModels('http://localhost:11434', corsFetch);
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.corsHint).toBe(true);
    }
  });

  it('routes Anthropic BYOK tests through /api/ai/proxy and redacts API keys on error', async () => {
    const secret = 'sk-ant-secret-key-999';
    const proxyFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify({ error: `Invalid key ${secret}` }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const res = await testByokConnection(
      { vendor: 'anthropic', model: 'claude-3-5-sonnet-latest', rememberKeyLocally: false },
      secret,
      proxyFetch,
    );

    expect(res.ok).toBe(false);
    expect(res.error).not.toContain(secret);
    expect(proxyFetch).toHaveBeenCalledWith(
      '/api/ai/proxy',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('keeps parallel tool messages contiguous and flushes deferred tool images afterward', async () => {
    const mockExec: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        if (tool === 'capture_viewport') {
          return {
            ok: true,
            tool,
            summary: 'captured',
            images: [{ mimeType: 'image/png', base64: 'cGFyYWxsZWwtaW1n', width: 256, height: 256 }],
          };
        }
        return { ok: true, tool, summary: `${tool} ok` };
      },
    };

    const requestBodies: Array<{ messages: Array<Record<string, unknown>> }> = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as {
        messages: Array<Record<string, unknown>>;
      };
      requestBodies.push(parsed);
      if (requestBodies.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '',
                  tool_calls: [
                    { id: 'tc-1', type: 'function', function: { name: 'capture_viewport', arguments: '{}' } },
                    { id: 'tc-2', type: 'function', function: { name: 'draw_strokes', arguments: '{"strokes":[]}' } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const result = await runGuratAiTurn({
      providerId: 'byok',
      byokConfig: {
        vendor: 'openai',
        model: 'gpt-4o-mini',
        rememberKeyLocally: false,
        supportsVision: true,
      },
      byokApiKey: 'sk-test-parallel',
      userMessage: 'Capture and draw',
      locale: 'en',
      executor: mockExec,
      fetchImpl: fetchMock,
    });

    expect(result.ok).toBe(true);
    expect(requestBodies).toHaveLength(2);
    const tailRoles = requestBodies[1].messages.slice(-4).map((m) => m.role);
    expect(tailRoles).toEqual(['assistant', 'tool', 'tool', 'user']);
    const deferredUser = requestBodies[1].messages[requestBodies[1].messages.length - 1];
    expect(Array.isArray(deferredUser.content)).toBe(true);
    expect(JSON.stringify(deferredUser.content)).toContain('cGFyYWxsZWwtaW1n');
  });

  it('infers vision support for openrouter-oauth instead of hardcoding true', async () => {
    const calledTools: string[] = [];
    const mockExec: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        calledTools.push(tool);
        if (tool === 'capture_viewport') {
          return {
            ok: true,
            tool,
            summary: 'captured',
            images: [{ mimeType: 'image/png', base64: 'c2hvdWxkLW5vdC1zZW5k' }],
          };
        }
        return { ok: true, tool, summary: 'overview', data: { counts: { strokes: 0 } } };
      },
    };

    const requestBodies: Array<string> = [];
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      requestBodies.push(String(init?.body ?? ''));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Text only reply.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const textOnlyRes = await runGuratAiTurn({
      providerId: 'openrouter-oauth',
      openRouterApiKey: 'sk-or-test-key',
      openRouterModel: 'meta-llama/llama-3.3-70b-instruct',
      userMessage: 'Review scene',
      locale: 'en',
      executor: mockExec,
      includeViewportImage: true,
      fetchImpl: fetchMock,
    });

    expect(textOnlyRes.ok).toBe(true);
    expect(calledTools).not.toContain('capture_viewport');
    expect(requestBodies[0]).not.toContain('image_url');
    expect(requestBodies[0]).not.toContain('c2hvdWxkLW5vdC1zZW5k');
  });

  it('tracks undoableMutations accurately via undoStepsPushed and fallback exclusions, and strips trailing /v1 for local Ollama URLs', async () => {
    const execConfigureOnly: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        return { ok: true, tool, summary: `${tool} ok` };
      },
    };
    let step = 0;
    const cfgAdapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: false,
      async chatStep() {
        step++;
        if (step === 1) {
          return {
            ok: true,
            text: '',
            toolCalls: [
              { id: 'c1', name: 'configure_tool', arguments: { color: '#ff0000' } },
              { id: 'c2', name: 'undo_redo', arguments: { direction: 'undo' } },
            ],
          };
        }
        return { ok: true, text: 'Configured.', toolCalls: [] };
      },
    };
    const cfgTurn = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter: cfgAdapter,
      userMessage: 'Switch color to red',
      locale: 'en',
      executor: execConfigureOnly,
    });
    expect(cfgTurn.ok).toBe(true);
    expect(cfgTurn.undoableMutations).toBe(0);

    const execExplicitCounts: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName): Promise<ToolCallResult> {
        if (tool === 'draw_strokes') {
          return { ok: true, tool, summary: 'drew stroke', undoStepsPushed: 1 };
        }
        return { ok: true, tool, summary: 'other', undoStepsPushed: 0 };
      },
    };
    step = 0;
    const twoStepAdapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: false,
      async chatStep() {
        step++;
        if (step === 1) {
          return {
            ok: true,
            text: '',
            toolCalls: [
              { id: 'd1', name: 'draw_strokes', arguments: { strokes: [] } },
              { id: 'd2', name: 'draw_strokes', arguments: { strokes: [] } },
              { id: 'd3', name: 'undo_redo', arguments: { direction: 'undo' } },
            ],
          };
        }
        return { ok: true, text: 'Drew two strokes.', toolCalls: [] };
      },
    };
    const twoStepTurn = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter: twoStepAdapter,
      userMessage: 'Draw two separate strokes',
      locale: 'en',
      executor: execExplicitCounts,
    });
    expect(twoStepTurn.ok).toBe(true);
    expect(twoStepTurn.undoableMutations).toBe(2);

    const ollamaUrls: string[] = [];
    const ollamaFetch = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      ollamaUrls.push(String(url));
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Local ok.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    const ollamaRes = await runGuratAiTurn({
      providerId: 'local-ollama',
      ollamaConfig: {
        baseUrl: 'http://localhost:1234/v1/',
        model: 'qwen2.5:7b',
      },
      userMessage: 'Hi local',
      locale: 'en',
      executor: execConfigureOnly,
      fetchImpl: ollamaFetch,
    });
    expect(ollamaRes.ok).toBe(true);
    expect(ollamaUrls).toEqual(['http://localhost:1234/v1/chat/completions']);
  });
});

describe('useGuratStore AI, MCP, and locale persistence', () => {
  afterEach(() => {
    window.localStorage.clear();
    useGuratStore.setState({
      locale: 'en',
      aiDrawerOpen: false,
      settingsTab: 'workspace',
      aiProviderId: 'gurat-free',
      mcpBridgeEnabled: false,
      mcpBridgeStatus: 'disconnected',
      mcpActivityLog: [],
    });
  });

  it('persists locale in gurat-ui-prefs-v1 and updates AI/MCP store state', () => {
    expect(useGuratStore.getState().locale).toBe('en');

    useGuratStore.getState().setLocale('id');
    expect(useGuratStore.getState().locale).toBe('id');
    expect(document.documentElement.lang).toBe('id');
    const stored = JSON.parse(window.localStorage.getItem('gurat-ui-prefs-v1') ?? '{}');
    expect(stored.locale).toBe('id');

    useGuratStore.getState().setTheme('dark');
    const storedAfterTheme = JSON.parse(window.localStorage.getItem('gurat-ui-prefs-v1') ?? '{}');
    expect(storedAfterTheme.locale).toBe('id');

    useGuratStore.getState().toggleAiDrawer();
    expect(useGuratStore.getState().aiDrawerOpen).toBe(true);
    useGuratStore.getState().setAiDrawerOpen(false);
    expect(useGuratStore.getState().aiDrawerOpen).toBe(false);

    useGuratStore.getState().openSettings('ai-mcp');
    expect(useGuratStore.getState().settingsTab).toBe('ai-mcp');

    useGuratStore.getState().setAiProviderId('local-ollama');
    expect(useGuratStore.getState().aiProviderId).toBe('local-ollama');

    useGuratStore.getState().setMcpBridgeEnabled(true);
    useGuratStore.getState().setMcpBridgeStatus('connected');
    useGuratStore.getState().appendMcpActivity({
      tool: 'draw_strokes',
      summary: 'Created 2 strokes',
      ok: true,
    });
    expect(useGuratStore.getState().mcpBridgeEnabled).toBe(true);
    expect(useGuratStore.getState().mcpBridgeStatus).toBe('connected');
    expect(useGuratStore.getState().mcpActivityLog).toHaveLength(1);
    useGuratStore.getState().clearMcpActivity();
    expect(useGuratStore.getState().mcpActivityLog).toHaveLength(0);
  });
});

describe('anti-hallucination enforcement and model arg coercion', () => {
  it('retries when an action prompt returns plain text without tool calls and executes the tool on retry', async () => {
    let callCount = 0;
    const adapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: true,
      async chatStep(req) {
        callCount++;
        if (callCount === 1) {
          req.onTextDelta?.('I have built a cozy room.');
          return { ok: true, text: 'I have built a cozy room.', toolCalls: [] };
        }
        if (callCount === 2) {
          return {
            ok: true,
            text: '',
            toolCalls: [
              {
                id: 'call_fix_1',
                name: 'draw_shapes',
                arguments: {
                  shapes: [
                    {
                      kind: 'rectangle',
                      points: [0, 0, 0],
                      normal: [0, 1, 0],
                      width: 4,
                      height: 4,
                      createFill: true,
                      fillColor: '#F5DEB3',
                    },
                  ],
                },
              },
            ],
          };
        }
        return { ok: true, text: 'Built the room floor.', toolCalls: [] };
      },
    };

    const executed: Array<{ tool: string; args: unknown }> = [];
    const executor: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool, args) {
        executed.push({ tool, args });
        if (tool === 'inspect_scene') {
          return { ok: true, tool, summary: 'ok', data: { strokeCount: 0 } };
        }
        return { ok: true, tool, summary: 'Created 2 shape object(s).', undoStepsPushed: 1 };
      },
    };

    const streamed: string[] = [];
    const res = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter,
      enforceToolCallForEdits: true,
      userMessage: 'Build a cozy isometric study room',
      locale: 'en',
      executor,
      onTextDelta: (d) => streamed.push(d),
    });

    expect(res.ok).toBe(true);
    expect(callCount).toBe(3);
    expect(res.steps).toHaveLength(1);
    expect(res.undoableMutations).toBe(1);
    expect(streamed.join('')).toBe('Built the room floor.');
    expect(streamed.join('')).not.toContain('I have built a cozy room.');
    expect(executed.some((e) => e.tool === 'draw_shapes')).toBe(true);
  });

  it('returns NO_TOOL_CALL_EXECUTED instead of silently claiming success when model refuses tools', async () => {
    const adapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: true,
      async chatStep() {
        return { ok: true, text: 'Done! I drew everything.', toolCalls: [] };
      },
    };
    const executor: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool) {
        return { ok: true, tool, summary: 'ok', data: {} };
      },
    };
    const res = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter,
      enforceToolCallForEdits: true,
      userMessage: 'Draw a red cube on the floor',
      locale: 'en',
      executor,
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('NO_TOOL_CALL_EXECUTED');
    expect(res.undoableMutations).toBe(0);
  });

  it('forwards uploaded referenceImages to vision adapters, includes 3D few-shot prompt, and auto-fits camera when omitted', async () => {
    let seenSystemPrompt = '';
    let seenImages: unknown[] = [];
    let stepNum = 0;

    const adapter: AiProviderAdapter = {
      id: 'gurat-free',
      billingMode: 'free',
      supportsVision: true,
      async chatStep(req) {
        stepNum++;
        if (stepNum === 1) {
          seenSystemPrompt = req.messages.find((m) => m.role === 'system')?.content ?? '';
          const userMsg = req.messages.find((m) => m.role === 'user');
          seenImages = userMsg?.images ?? [];
          return {
            ok: true,
            text: '',
            toolCalls: [
              {
                id: 'call_house_1',
                name: 'add_house',
                arguments: { position: [0, 0, 0], roofStyle: 'gable' },
              },
            ],
          };
        }
        return { ok: true, text: 'Built the 3D house from your reference.', toolCalls: [] };
      },
    };

    const frameSceneSilently = vi.fn(async () => {});
    const executor: GuratCommandExecutor & { frameSceneSilently: typeof frameSceneSilently } = {
      mode: 'live',
      frameSceneSilently,
      async execute(tool) {
        if (tool === 'inspect_scene') return { ok: true, tool, summary: 'ok', data: {} };
        return { ok: true, tool, summary: 'Built 3D gable house.', undoStepsPushed: 1 };
      },
    };

    const res = await runGuratAiTurn({
      providerId: 'gurat-free',
      adapter,
      userMessage: 'Build this house in 3D',
      locale: 'en',
      executor,
      autoFitCamera: true,
      referenceImages: [{ mimeType: 'image/jpeg', base64: 'cmVmLWltYWdl', width: 512, height: 384 }],
    });

    expect(res.ok).toBe(true);
    expect(seenSystemPrompt).toContain('Few-Shot 3D Examples');
    expect(seenSystemPrompt).toContain('add_mountain_range');
    expect(seenSystemPrompt).toContain('fit_camera');
    expect(seenSystemPrompt).toContain('attached a reference image');
    expect(seenImages).toHaveLength(1);
    expect(seenImages[0]).toMatchObject({ mimeType: 'image/jpeg', base64: 'cmVmLWltYWdl' });
    expect(frameSceneSilently).toHaveBeenCalledTimes(1);
    expect(frameSceneSilently).toHaveBeenCalledWith('hero', 1.35);
  });
});
