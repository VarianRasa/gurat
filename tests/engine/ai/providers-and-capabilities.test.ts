import { describe, expect, it, vi } from 'vitest';
import {
  CURATED_FREE_MODELS,
  discoverProviderModels,
  requiresToolApproval,
  resolveProviderCapabilities,
  runGuratAiTurn,
  testByokConnection,
  type AiFileAttachment,
} from '../../../src/services/guratAi';
import type { GuratAiToolName, GuratCommandExecutor } from '../../../src/engine/ai/types';
import { createHeadlessExecutor } from '../../../src/engine/ai/HeadlessProjectExecutor';
import { createHeadlessProjectFromTemplate } from '../../../src/engine/ai/projectValidation';

describe('Dynamic provider capability discovery across ALL providers', () => {
  it('resolves distinct dynamic capabilities for Free Gurat AI, Gemini, OpenAI/Codex, Claude, OpenRouter, Ollama, Custom, and Offline', () => {
    // 1. Free Gurat AI: vision on Llama 4 Scout vs reasoning on QwQ 32B
    const freeVision = resolveProviderCapabilities('gurat-free', {
      selectedFreeModel: '@cf/meta/llama-4-scout-17b-16e-instruct',
    });
    expect(freeVision.supportsModelSwitch).toBe(true);
    expect(freeVision.models.length).toBeGreaterThanOrEqual(CURATED_FREE_MODELS.length);
    expect(freeVision.supportsVision).toBe(true);
    expect(freeVision.supportsReasoning).toBe(false);
    expect(freeVision.supportsPermissionModes).toBe(true);

    const freeReasoning = resolveProviderCapabilities('gurat-free', {
      selectedFreeModel: '@cf/qwen/qwq-32b',
    });
    expect(freeReasoning.supportsVision).toBe(false);
    expect(freeReasoning.supportsReasoning).toBe(true);
    expect(freeReasoning.reasoningLevels).toContain('high');

    // 2. Google Gemini
    const gemini = resolveProviderCapabilities('byok', {
      byokConfig: { vendor: 'gemini', model: 'gemini-2.5-pro', rememberKeyLocally: false },
    });
    expect(gemini.supportsVision).toBe(true);
    expect(gemini.supportsReasoning).toBe(true);
    expect(gemini.supportsDocuments).toBe(true);
    expect(gemini.supportsWebSearch).toBe(true);
    expect(gemini.acceptedFileTypes).toContain('application/pdf');

    // 3. OpenAI / Codex
    const codex = resolveProviderCapabilities('byok', {
      byokConfig: { vendor: 'openai', model: 'codex-mini-latest', rememberKeyLocally: false },
    });
    expect(codex.supportsReasoning).toBe(true);
    expect(codex.supportsTools).toBe(true);
    expect(codex.displayName).toContain('OpenAI');

    // 4. Claude / Claude Code (Anthropic)
    const claude = resolveProviderCapabilities('byok', {
      byokConfig: {
        vendor: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        rememberKeyLocally: false,
      },
    });
    expect(claude.supportsVision).toBe(true);
    expect(claude.supportsReasoning).toBe(true);
    expect(claude.supportsDocuments).toBe(true);

    // 5. OpenRouter PKCE
    const openRouter = resolveProviderCapabilities('openrouter-oauth', {
      openRouterModel: 'deepseek/deepseek-r1',
    });
    expect(openRouter.supportsReasoning).toBe(true);
    expect(openRouter.supportsWebSearch).toBe(true);

    // 6. Local Ollama
    const ollama = resolveProviderCapabilities('local-ollama', {
      ollamaConfig: { baseUrl: 'http://localhost:11434', model: 'deepseek-r1:14b' },
    });
    expect(ollama.supportsReasoning).toBe(true);
    expect(ollama.supportsAttachments).toBe(true);

    // 7. Custom OpenAI-compatible
    const custom = resolveProviderCapabilities('byok', {
      byokConfig: {
        vendor: 'custom',
        baseUrl: 'https://my-llm.example.com/v1',
        model: 'qwen2.5-vl-72b',
        rememberKeyLocally: false,
      },
    });
    expect(custom.supportsVision).toBe(true);
    expect(custom.supportsModelSwitch).toBe(true);

    // 8. Offline Helper
    const offline = resolveProviderCapabilities('offline-helper');
    expect(offline.supportsModelSwitch).toBe(false);
    expect(offline.supportsAttachments).toBe(false);
    expect(offline.supportsPermissionModes).toBe(true);
  });

  it('discovers live models for OpenAI (filtering non-chat), Claude (via proxy list_models), and OpenRouter (with modalities)', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === 'https://api.openai.com/v1/models') {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'gpt-5' },
              { id: 'text-embedding-3-large' },
              { id: 'whisper-1' },
              { id: 'o4-mini' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/proxy') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { action?: string; provider?: string };
        expect(body.action).toBe('list_models');
        expect(body.provider).toBe('anthropic');
        return new Response(
          JSON.stringify({
            data: [{ id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://openrouter.ai/api/v1/models') {
        return new Response(
          JSON.stringify({
            data: [
              {
                id: 'google/gemini-2.5-pro',
                name: 'Gemini 2.5 Pro',
                architecture: { input_modalities: ['text', 'image'] },
                supported_parameters: ['tools', 'reasoning'],
                context_length: 1_000_000,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    const openai = await discoverProviderModels('byok', {
      byokConfig: { vendor: 'openai', model: 'gpt-4o-mini', rememberKeyLocally: false },
      apiKey: 'sk-test',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(openai.ok).toBe(true);
    expect(openai.source).toBe('live');
    expect(openai.models.some((m) => m.id === 'gpt-5')).toBe(true);
    expect(openai.models.some((m) => m.id === 'text-embedding-3-large')).toBe(false);
    expect(openai.models.some((m) => m.id === 'whisper-1')).toBe(false);

    const claude = await discoverProviderModels('byok', {
      byokConfig: { vendor: 'anthropic', model: 'claude-sonnet-4-20250514', rememberKeyLocally: false },
      apiKey: 'sk-ant-test',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(claude.ok).toBe(true);
    expect(claude.source).toBe('live');
    expect(claude.models.some((m) => m.id === 'claude-sonnet-4-20250514')).toBe(true);

    const openRouter = await discoverProviderModels('openrouter-oauth', {
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(openRouter.ok).toBe(true);
    const geminiPro = openRouter.models.find((m) => m.id === 'google/gemini-2.5-pro');
    expect(geminiPro?.supportsVision).toBe(true);
    expect(geminiPro?.supportsReasoning).toBe(true);
    expect(geminiPro?.contextWindow).toBe(1_000_000);
  });

  it('forwards Claude extended thinking, native PDF document attachments, and executes validated 3D tools', async () => {
    const project = createHeadlessProjectFromTemplate('claude-3d-test', 'Claude 3D Test');
    const executor = createHeadlessExecutor(project);
    let capturedProxyBody: Record<string, unknown> | null = null;
    let callNum = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('/api/ai/proxy');
      callNum++;
      if (callNum === 1) {
        capturedProxyBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            content: [
              {
                type: 'tool_use',
                id: 'toolu_1',
                name: 'add_house',
                input: { position: [0, 0, 0], width: 4, depth: 3.2, roofStyle: 'gable' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Built the 3D gable house from your PDF blueprint.' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const pdfAttachment: AiFileAttachment = {
      name: 'blueprint.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 1024,
      kind: 'document',
      base64: 'JVBERi0xLjQK',
    };
    const specAttachment: AiFileAttachment = {
      name: 'dimensions.json',
      mimeType: 'application/json',
      sizeBytes: 64,
      kind: 'text',
      textContent: '{"width":4,"depth":3.2}',
    };

    const res = await runGuratAiTurn({
      providerId: 'byok',
      byokConfig: {
        vendor: 'anthropic',
        model: 'claude-sonnet-4-20250514',
        rememberKeyLocally: false,
      },
      byokApiKey: 'sk-ant-valid-key',
      userMessage: 'Build this house in 3D',
      locale: 'en',
      executor,
      reasoningLevel: 'medium',
      attachments: [pdfAttachment, specAttachment],
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.steps).toHaveLength(1);
    expect(res.steps[0].ok).toBe(true);
    expect(executor.getProject().fills.length).toBeGreaterThan(10);

    const payload = (capturedProxyBody as unknown as { payload: Record<string, unknown> }).payload;
    expect(payload.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
    const firstUser = (payload.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>)[0];
    expect(firstUser.content.some((b) => b.type === 'document')).toBe(true);
    expect(String(firstUser.content[0].text)).toContain('dimensions.json');
  });

  it('enforces Ask, Auto, and Full Access permission modes accurately and classifies provider errors cleanly', async () => {
    expect(requiresToolApproval('inspect_scene', {}, 'ask').required).toBe(false);
    expect(requiresToolApproval('add_house', {}, 'ask').required).toBe(true);
    expect(requiresToolApproval('add_house', {}, 'auto').required).toBe(false);
    expect(requiresToolApproval('transform_objects', { action: 'delete' }, 'auto').required).toBe(true);
    expect(requiresToolApproval('manage_projects', { action: 'create' }, 'auto').required).toBe(true);
    expect(requiresToolApproval('manage_projects', { action: 'create' }, 'full-access').required).toBe(false);

    // Deny in Ask mode returns structured FORBIDDEN tool result to model without running executor
    const executedTools: string[] = [];
    const executor: GuratCommandExecutor = {
      mode: 'live',
      async execute(tool: GuratAiToolName) {
        executedTools.push(tool);
        return { ok: true, tool, executionMode: 'live', summary: 'ok', data: {} };
      },
    };
    let step = 0;
    const turnRes = await runGuratAiTurn({
      providerId: 'byok',
      byokConfig: { vendor: 'gemini', model: 'gemini-2.5-flash', rememberKeyLocally: false },
      byokApiKey: 'AIza-test',
      userMessage: 'Add a house',
      locale: 'en',
      executor,
      permissionMode: 'ask',
      onToolApprovalRequest: async () => false,
      fetchImpl: (async () => {
        step++;
        if (step === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '',
                    tool_calls: [
                      { id: 'c1', type: 'function', function: { name: 'add_house', arguments: '{}' } },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Understood, cancelled.', tool_calls: [] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as unknown as typeof fetch,
    });
    expect(turnRes.ok).toBe(true);
    expect(executedTools).not.toContain('add_house');
    expect(turnRes.steps[0].ok).toBe(false);

    // Invalid API key error classification (HTTP 401)
    const authFail = await runGuratAiTurn({
      providerId: 'byok',
      byokConfig: { vendor: 'openai', model: 'gpt-4o-mini', rememberKeyLocally: false },
      byokApiKey: 'sk-bad-secret-1234',
      userMessage: 'Add a cube',
      locale: 'en',
      executor,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-bad-secret-1234' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch,
    });
    expect(authFail.ok).toBe(false);
    expect(authFail.errorCode).toBe('INVALID_API_KEY');
    expect(authFail.error).not.toContain('sk-bad-secret-1234');

    // Test Connection returns discovered models alongside latencyMs
    const testConn = await testByokConnection(
      { vendor: 'gemini', model: 'gemini-2.5-flash', rememberKeyLocally: false },
      'AIza-good',
      (async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/models')) {
          return new Response(JSON.stringify({ data: [{ id: 'gemini-2.5-pro' }, { id: 'gemini-2.5-flash' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as unknown as typeof fetch,
    );
    expect(testConn.ok).toBe(true);
    expect(testConn.models?.some((m) => m.id === 'gemini-2.5-pro')).toBe(true);
  });
});
