import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import aiDrawerRaw from '../../src/ui/components/AiStudioDrawer.tsx?raw';
import aiMcpTabRaw from '../../src/ui/components/AiMcpSettingsTab.tsx?raw';
import appRaw from '../../src/App.tsx?raw';
import { EventBus } from '../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine';
import type { LiveEngineExecutor } from '../../src/engine/ai/LiveEngineExecutor';
import { useGuratStore } from '../../src/ui/store/useGuratStore';
import { TopBar } from '../../src/ui/components/TopBar';
import { SettingsModal } from '../../src/ui/components/SettingsModal';
import { AiStudioDrawer } from '../../src/ui/components/AiStudioDrawer';

function createMockEngine(initial?: Partial<EngineSnapshot>) {
  const events = new EventBus<GuratEngineEvents>();
  let snapshot: EngineSnapshot = {
    ...createDefaultEngineSnapshot(),
    ...initial,
  };

  const emitSnapshot = (patch: Partial<EngineSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    events.emit('snapshot', snapshot);
  };

  const engine = {
    events,
    getSnapshot: () => snapshot,
    setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emitSnapshot({ activeTool })),
    setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => emitSnapshot({ shapeKind })),
    setBrush: vi.fn((brushId: string) => emitSnapshot({ brushId })),
    setBrushSize: vi.fn((brushSize: number) => emitSnapshot({ brushSize })),
    setBrushOpacity: vi.fn((brushOpacity: number) => emitSnapshot({ brushOpacity })),
    setMaterialConfig: vi.fn(),
    setMirror: vi.fn(),
    setNavigationMode: vi.fn(),
    setTouchOrbitMode: vi.fn(),
    setContextFade: vi.fn(),
    updateEnvironment: vi.fn(),
    applyEnvironmentPreset: vi.fn(),
    setAdaptiveInputSettings: vi.fn(),
    undo: vi.fn(() => true),
    redo: vi.fn(() => true),
  } as unknown as GuratEngine;

  return { engine, events, emitSnapshot };
}

function createMockExecutor(
  impl?: (tool: string, args: Record<string, unknown>) => Promise<{
    ok: boolean;
    tool: string;
    executionMode: 'live';
    summary: string;
    data?: Record<string, unknown>;
    errorCode?: string;
    error?: string;
  }>,
) {
  const execute = vi.fn(async (tool: string, args: Record<string, unknown>) => {
    if (impl) return impl(tool, args);
    if (tool === 'inspect_scene') {
      return {
        ok: true,
        tool,
        executionMode: 'live' as const,
        summary: 'Scene overview ready.',
        data: { strokeCount: 0, groups: [] },
      };
    }
    return {
      ok: true,
      tool,
      executionMode: 'live' as const,
      summary: `Executed ${tool}.`,
      data: { ok: true },
    };
  });

  return {
    mode: 'live' as const,
    execute,
  } as unknown as LiveEngineExecutor;
}

describe('Task 6: Gurat AI Studio Drawer, TopBar Entry & AI/MCP Settings Tab', () => {
  let detach: (() => void) | null = null;
  const originalFetch = globalThis.fetch;
  const writeTextMock = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    writeTextMock.mockReset();
    writeTextMock.mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    useGuratStore.setState({
      engine: null,
      snapshot: createDefaultEngineSnapshot(),
      openPopover: 'none',
      stageOpen: false,
      settingsOpen: false,
      settingsTab: 'workspace',
      theme: 'light',
      handedness: 'right',
      locale: 'en',
      aiDrawerOpen: false,
      aiRunning: false,
      aiProviderId: 'gurat-free',
      mcpBridgeEnabled: false,
      mcpBridgeStatus: 'disconnected',
      mcpActivityLog: [],
      currentUser: null,
      toastMessage: null,
    });
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.handedness = 'right';
    document.documentElement.lang = 'en';
  });

  afterEach(() => {
    detach?.();
    detach = null;
    globalThis.fetch = originalFetch;
    cleanup();
  });

  it('TopBar Gurat AI button toggles AiStudioDrawer, mirrors in Left-Handed mode, and Escape closes drawer', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    const executor = createMockExecutor();

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          freeTierAvailable: true,
          model: 'workers-ai',
          remainingToday: 12,
          dailyLimit: 20,
          resetAt: '2027-01-03T00:00:00.000Z',
          globalRemainingToday: 500,
          globalDailyLimit: 1000,
          fallbackConfigured: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    act(() => {
      useGuratStore.getState().setHandedness('left');
    });

    function Wrapper() {
      const open = useGuratStore((s) => s.aiDrawerOpen);
      return (
        <>
          <TopBar onOpenGallery={vi.fn()} onOpenExport={vi.fn()} onQuickSave={vi.fn()} />
          {open ? <AiStudioDrawer executor={executor} /> : null}
        </>
      );
    }

    render(<Wrapper />);

    const aiBtn = screen.getByRole('button', { name: /gurat ai/i });
    expect(aiBtn.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('ai-bridge-status-dot')).toBeNull();

    fireEvent.click(aiBtn);
    expect(useGuratStore.getState().aiDrawerOpen).toBe(true);
    expect(aiBtn.getAttribute('aria-pressed')).toBe('true');

    const drawer = screen.getByRole('complementary', { name: /gurat assistant/i });
    expect(drawer.className).toContain('sm:left-4');

    act(() => {
      useGuratStore.getState().setMcpBridgeStatus('connected');
    });
    expect(screen.getByTestId('ai-bridge-status-dot')).toBeTruthy();

    act(() => {
      useGuratStore.getState().setMcpBridgeStatus('disconnected');
      useGuratStore.getState().setAiRunning(true);
    });
    expect(screen.getByTestId('ai-bridge-status-dot')).toBeTruthy();

    act(() => {
      useGuratStore.getState().setAiRunning(false);
    });
    expect(screen.queryByTestId('ai-bridge-status-dot')).toBeNull();

    // Prevented Escape (simulating a higher modal in App.tsx) keeps AiStudioDrawer open
    const blockedEscape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    blockedEscape.preventDefault();
    window.dispatchEvent(blockedEscape);
    expect(useGuratStore.getState().aiDrawerOpen).toBe(true);

    // Un-prevented Escape closes standalone AiStudioDrawer
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().aiDrawerOpen).toBe(false);
  });

  it('AiStudioDrawer renders 3 starter prompts in empty state, runs streaming turn with Stop, shows trace + Undo AI Step, handles FREE_QUOTA_EXCEEDED switch, and runs offline recipes', async () => {
    const { engine, emitSnapshot } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    const executor = createMockExecutor();

    let abortSignalSeen: AbortSignal | undefined;
    let callCount = 0;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'llama-3.1',
            remainingToday: 5,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 100,
            globalDailyLimit: 500,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === '/api/ai/chat') {
        callCount++;
        if (callCount === 1) {
          abortSignalSeen = init?.signal ?? undefined;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'));
            });
          });
        }
        if (callCount === 2) {
          return new Response(
            JSON.stringify({
              text: 'Drew a guide stroke.',
              toolCalls: [
                {
                  id: 'tc-1',
                  name: 'draw_strokes',
                  arguments: {
                    strokes: [
                      {
                        points: [
                          [0, 0, 0],
                          [1, 1, 0],
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (callCount === 3) {
          return new Response(
            JSON.stringify({ text: 'Done adding strokes.', toolCalls: [] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            code: 'FREE_QUOTA_EXCEEDED',
            error: 'Daily free limit reached.',
            resetAt: '2027-01-03T00:00:00.000Z',
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    render(<AiStudioDrawer executor={executor} />);

    // Empty state has 3 starter prompts
    expect(screen.getByRole('button', { name: /isometric room/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /layered 2d poster/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /warm studio lighting/i })).toBeTruthy();

    // Streaming / Stop state
    const input = screen.getByLabelText(/describe what to draw|prompt/i);
    fireEvent.change(input, { target: { value: 'Sketch a cube' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    const stopBtn = await screen.findByRole('button', { name: /^stop$/i });
    expect(useGuratStore.getState().aiRunning).toBe(true);
    fireEvent.click(stopBtn);
    await waitFor(() => {
      expect(abortSignalSeen?.aborted).toBe(true);
    });
    await waitFor(() => {
      expect(useGuratStore.getState().aiRunning).toBe(false);
    });

    // Completed turn with tool trace and Undo AI Step (disabled when !canUndo, enabled when canUndo)
    fireEvent.change(input, { target: { value: 'Add one stroke' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/done adding strokes/i)).toBeTruthy();
    });
    expect(screen.getByText('draw_strokes', { selector: 'code' })).toBeTruthy();
    const undoBtn = screen.getByRole('button', { name: /undo last ai turn/i }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);
    fireEvent.click(undoBtn);
    expect(engine.undo).not.toHaveBeenCalled();

    act(() => {
      emitSnapshot({ canUndo: true });
    });
    expect(undoBtn.disabled).toBe(false);
    fireEvent.click(undoBtn);
    expect(engine.undo).toHaveBeenCalledTimes(1);

    // After undo, the message is marked undone and cannot be double-undone
    const undoneBtn = screen.getByRole('button', { name: /^undone$/i }) as HTMLButtonElement;
    expect(undoneBtn.disabled).toBe(true);
    fireEvent.click(undoneBtn);
    expect(engine.undo).toHaveBeenCalledTimes(1);

    // FREE_QUOTA_EXCEEDED shows 1-click provider switch
    fireEvent.change(input, { target: { value: 'One more' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    await waitFor(() => {
      expect(screen.getByText(/daily free limit reached/i)).toBeTruthy();
    });
    fireEvent.click(screen.getByRole('button', { name: /offline helper/i }));
    expect(useGuratStore.getState().aiProviderId).toBe('offline-helper');

    // Offline helper executes recipe with zero fetch call
    const fetchCallsBeforeOffline = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /isometric room 3d/i }));
    await waitFor(() => {
      expect(executor.execute).toHaveBeenCalledWith(
        'run_studio_batch',
        expect.objectContaining({ label: expect.stringContaining('Isometric Room 3D') }),
      );
    });
    expect((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls.length).toBe(
      fetchCallsBeforeOffline,
    );
  });

  it('SettingsModal switches UI language live and AI & MCP tab handles snippets, BYOK test, Ollama detect, API keys, and OAuth grants', async () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);

    const apiKeys: Array<{
      id: string;
      name: string;
      keyPrefix: string;
      createdAt: string;
      lastUsedAt: string | null;
    }> = [
      {
        id: 'key-1',
        name: 'Studio CLI',
        keyPrefix: 'grt_pat_abcd',
        createdAt: '2027-01-01T00:00:00.000Z',
        lastUsedAt: null,
      },
    ];

    const grants: Array<{
      id: string;
      clientId: string;
      clientName: string;
      scopes: string[];
      createdAt: string;
    }> = [
      {
        id: 'grant-1',
        clientId: 'claude-desktop',
        clientName: 'Claude Desktop',
        scopes: ['studio:read', 'studio:write'],
        createdAt: '2027-01-01T10:00:00.000Z',
      },
    ];

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'workers-ai',
            remainingToday: 19,
            dailyLimit: 20,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 400,
            globalDailyLimit: 500,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'https://api.openai.com/v1/chat/completions') {
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === 'http://localhost:11434/api/tags') {
        return new Response(
          JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b' }, { name: 'llava:7b' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === '/api/mcp/keys' && method === 'GET') {
        return new Response(JSON.stringify({ keys: apiKeys }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === '/api/mcp/keys' && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { name?: string };
        const created = {
          id: 'key-2',
          name: body.name ?? 'New Key',
          keyPrefix: 'grt_pat_9999',
          createdAt: '2027-01-02T12:00:00.000Z',
          lastUsedAt: null,
        };
        apiKeys.push(created);
        return new Response(
          JSON.stringify({
            key: created,
            token: 'grt_pat_9999_secret_once',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url === '/api/mcp/keys/key-2' && method === 'DELETE') {
        const idx = apiKeys.findIndex((k) => k.id === 'key-2');
        if (idx >= 0) apiKeys.splice(idx, 1);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      if (url === '/api/oauth/grants' && method === 'GET') {
        return new Response(JSON.stringify({ grants }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === '/api/oauth/revoke' && method === 'POST') {
        grants.splice(0, grants.length);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }

      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({
        settingsOpen: true,
        settingsTab: 'workspace',
        currentUser: {
          id: 'user-1',
          username: 'artist',
          displayName: 'Artist',
          email: 'artist@example.com',
          emailVerified: true,
          avatarUrl: null,
          bio: '',
          role: 'user',
          createdAt: '2027-01-01T00:00:00.000Z',
        },
      });
    });

    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    // Workspace language switcher EN <-> ID updates labels live
    const langSelect = screen.getByLabelText(/interface language/i);
    fireEvent.change(langSelect, { target: { value: 'id' } });
    expect(useGuratStore.getState().locale).toBe('id');
    expect(document.documentElement.lang).toBe('id');
    expect(screen.getByLabelText(/bahasa antarmuka/i)).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/bahasa antarmuka/i), { target: { value: 'en' } });
    expect(useGuratStore.getState().locale).toBe('en');

    // Open AI & MCP tab
    fireEvent.click(screen.getByRole('tab', { name: /ai & mcp/i }));

    // Remote MCP URL shown
    const expectedUrl = `${window.location.origin}/api/mcp`;
    await waitFor(() => {
      expect(screen.getByDisplayValue(expectedUrl)).toBeTruthy();
    });

    // All 7 agent tabs exist and Copy works
    const agentNames = [
      'Claude Code',
      'Codex',
      'Antigravity',
      'OpenCode',
      'Droid CLI',
      'Repo CLI',
      'Other (JSON/TOML)',
    ];
    for (const name of agentNames) {
      const tab = screen.getByRole('tab', { name });
      fireEvent.click(tab);
      fireEvent.click(screen.getByRole('button', { name: /copy snippet/i }));
    }
    expect(writeTextMock).toHaveBeenCalledTimes(7);

    // BYOK test connection
    fireEvent.change(screen.getByLabelText(/^api key$/i), { target: { value: 'sk-test-12345' } });
    fireEvent.click(screen.getByRole('button', { name: /test connection/i }));
    await waitFor(() => {
      expect(screen.getByText(/connection succeeded/i)).toBeTruthy();
    });

    // Ollama detect models
    fireEvent.click(screen.getByRole('button', { name: /detect models/i }));
    await waitFor(() => {
      expect(screen.getByText(/found 2 model/i)).toBeTruthy();
    });

    // Personal API Keys create & revoke
    await waitFor(() => {
      expect(screen.getByText('Studio CLI')).toBeTruthy();
    });
    fireEvent.change(screen.getByLabelText(/key name/i), { target: { value: 'Laptop Agent' } });
    fireEvent.click(screen.getByRole('button', { name: /create key/i }));
    await waitFor(() => {
      expect(screen.getByText('grt_pat_9999_secret_once')).toBeTruthy();
    });
    const laptopRow = screen.getByText('Laptop Agent').closest('li');
    expect(laptopRow).toBeTruthy();
    fireEvent.click(laptopRow!.querySelector('button')!);
    await waitFor(() => {
      expect(screen.queryByText('Laptop Agent')).toBeNull();
    });

    // OAuth Grants revoke
    await waitFor(() => {
      expect(screen.getByText('Claude Desktop')).toBeTruthy();
    });
    const grantRow = screen.getByText('Claude Desktop').closest('li');
    expect(grantRow).toBeTruthy();
    fireEvent.click(grantRow!.querySelector('button')!);
    await waitFor(() => {
      expect(screen.queryByText('Claude Desktop')).toBeNull();
    });
  });

  it('passes static Antislop hygiene gates, touch targets, Repo CLI URL, Escape precedence, and liveProjectActions safety contracts', () => {
    const forbiddenColorRe = /\b(?:slate|emerald|amber|blue|red)-\d{2,3}\b|\bdark:/;
    const forbiddenIconRe = /\b(?:Sparkles|Bot|Wand2?|Cpu|Brain|Zap|Star)\b/;
    const forbiddenCopyRe = /npx\s+gurat-mcp|\bpro plan\b|\bupgrade to pro\b|\bsubscribe now\b/i;

    for (const [name, src] of [
      ['AiStudioDrawer.tsx', aiDrawerRaw],
      ['AiMcpSettingsTab.tsx', aiMcpTabRaw],
    ] as const) {
      expect(src.includes('\u2014'), `${name} must not contain em dashes`).toBe(false);
      expect(forbiddenColorRe.test(src), `${name} must not hardcode Tailwind palette colors`).toBe(
        false,
      );
      expect(forbiddenIconRe.test(src), `${name} must not use forbidden AI icons`).toBe(false);
      expect(forbiddenCopyRe.test(src), `${name} must not contain npx gurat-mcp or fake Pro copy`).toBe(
        false,
      );
    }

    // Repo CLI uses real repository URL instead of placeholder
    expect(aiMcpTabRaw).toContain('https://github.com/VarianRasa/gurat.git');
    expect(aiMcpTabRaw).not.toContain('your-org/gurat');

    // Drag handle is native button (no div role="button")
    expect(aiDrawerRaw).not.toContain('role="button"');

    // App.tsx Escape precedence handles local modals before aiDrawerOpen and passes suppressEscape
    expect(appRaw.indexOf('if (galleryOpen)')).toBeLessThan(appRaw.indexOf('if (aiDrawerOpen)'));
    expect(appRaw).toContain('e.stopPropagation();');
    expect(appRaw.replace(/\s+/g, ' ')).toContain(
      'suppressEscape={ comicOpen || exportOpen || galleryOpen || pendingExternalImport !== null }',
    );
    expect(appRaw).toContain("throw new Error('Failed to save current project before switching.');");
    expect(appRaw).toContain('return await handleRenameProject(projectId, name);');
    expect(appRaw).toContain('Promise<{ ok: boolean; error?: string }>');
    expect(aiDrawerRaw).toContain(
      "if (e.key !== 'Escape' || suppressEscape || e.defaultPrevented || e.isComposing) return;",
    );
  });

  it('respects suppressEscape prop for real un-prevented Escape keydown events', () => {
    const { engine } = createMockEngine();
    detach = useGuratStore.getState().attachEngine(engine);
    const executor = createMockExecutor();

    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          freeTierAvailable: true,
          model: 'workers-ai',
          remainingToday: 10,
          dailyLimit: 20,
          resetAt: '2027-01-03T00:00:00.000Z',
          globalRemainingToday: 100,
          globalDailyLimit: 200,
          fallbackConfigured: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    const { rerender } = render(<AiStudioDrawer executor={executor} suppressEscape={true} />);

    // Un-prevented Escape does NOT close drawer while suppressEscape is true
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().aiDrawerOpen).toBe(true);

    // Un-prevented Escape DOES close drawer once suppressEscape is false
    rerender(<AiStudioDrawer executor={executor} suppressEscape={false} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useGuratStore.getState().aiDrawerOpen).toBe(false);
  });

  it('enforces 44px mobile touch targets on quota refresh, Live Bridge switch, and Workspace language select, and gates Undo to latest mutating turn', async () => {
    const { engine, emitSnapshot } = createMockEngine({ canUndo: true });
    detach = useGuratStore.getState().attachEngine(engine);

    const executor = createMockExecutor();
    let step = 0;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'workers-ai',
            remainingToday: 5,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 50,
            globalDailyLimit: 100,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        step++;
        if (step % 2 === 1) {
          return new Response(
            JSON.stringify({
              text: `Mutate ${step}`,
              toolCalls: [
                {
                  id: `tc-${step}`,
                  name: 'draw_strokes',
                  arguments: { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ text: `Finished turn ${step}`, toolCalls: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({
        aiDrawerOpen: true,
        aiProviderId: 'gurat-free',
        settingsOpen: true,
        settingsTab: 'workspace',
      });
    });

    render(
      <>
        <AiStudioDrawer executor={executor} />
        <SettingsModal onCreateFromTemplate={vi.fn()} />
      </>,
    );

    // 44px mobile touch targets
    const refreshBtn = screen.getByRole('button', { name: /refresh quota/i });
    expect(refreshBtn.className).toContain('min-h-11');
    expect(refreshBtn.className).toContain('min-w-11');

    const langSelect = screen.getByLabelText(/interface language/i);
    expect(langSelect.className).toContain('min-h-11');

    fireEvent.click(screen.getByRole('tab', { name: /ai & mcp/i }));
    const bridgeSwitch = screen.getByRole('switch', { name: /enable live tab bridge/i });
    expect(bridgeSwitch.className).toContain('min-h-11');

    // Drag handle is native <button>
    const dragHandle = screen.getByRole('button', { name: /move assistant drawer/i });
    expect(dragHandle.tagName).toBe('BUTTON');

    // Only the latest mutating AI turn displays the Undo button
    const promptInput = screen.getByLabelText(/prompt/i);
    fireEvent.change(promptInput, { target: { value: 'First edit' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/finished turn 2/i)).toBeTruthy();
    });
    expect(screen.getAllByRole('button', { name: /undo last ai turn/i })).toHaveLength(1);

    fireEvent.change(promptInput, { target: { value: 'Second edit' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/finished turn 4/i)).toBeTruthy();
    });
    expect(screen.getAllByRole('button', { name: /undo last ai turn/i })).toHaveLength(1);

    // Clicking Undo marks turn 2 undone and prevents double-undo (and turn 1 stays hidden)
    act(() => {
      emitSnapshot({ canUndo: true });
    });
    const latestUndo = screen.getByRole('button', { name: /undo last ai turn/i }) as HTMLButtonElement;
    fireEvent.click(latestUndo);
    expect(engine.undo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /undo last ai turn/i })).toBeNull();
    const undoneBtn = screen.getByRole('button', { name: /^undone$/i }) as HTMLButtonElement;
    expect(undoneBtn.disabled).toBe(true);
    fireEvent.click(undoneBtn);
    expect(engine.undo).toHaveBeenCalledTimes(1);
  });

  it('hides Undo for configure_tool-only turns and calls engine.undo twice for a 2-step mutating turn', async () => {
    const { engine } = createMockEngine({ canUndo: true });
    detach = useGuratStore.getState().attachEngine(engine);

    const executor = createMockExecutor(async (tool) => ({
      ok: true,
      tool,
      executionMode: 'live',
      summary: `${tool} ok`,
      ...(tool === 'draw_strokes' ? { undoStepsPushed: 1 } : { undoStepsPushed: 0 }),
    }));

    let callIdx = 0;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'workers-ai',
            remainingToday: 9,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 90,
            globalDailyLimit: 100,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        callIdx++;
        if (callIdx === 1) {
          return new Response(
            JSON.stringify({
              text: '',
              toolCalls: [
                { id: 'cfg-1', name: 'configure_tool', arguments: { color: '#ff0000' } },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (callIdx === 2) {
          return new Response(
            JSON.stringify({ text: 'Color updated.', toolCalls: [] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (callIdx === 3) {
          return new Response(
            JSON.stringify({
              text: '',
              toolCalls: [
                { id: 'st-1', name: 'draw_strokes', arguments: { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] } },
                { id: 'st-2', name: 'draw_strokes', arguments: { strokes: [{ points: [[0, 1, 0], [1, 1, 0]] }] } },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ text: 'Drew two strokes.', toolCalls: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    render(<AiStudioDrawer executor={executor} />);

    // (a) configure_tool-only turn must NOT show or trigger Undo
    const input = screen.getByLabelText(/prompt/i);
    fireEvent.change(input, { target: { value: 'Change brush to red' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/color updated\./i)).toBeTruthy();
    });
    expect(screen.queryByRole('button', { name: /undo last ai turn/i })).toBeNull();
    expect(engine.undo).not.toHaveBeenCalled();

    // (b) 2-step mutating turn calls engine.undo() twice on 1 click
    fireEvent.change(input, { target: { value: 'Draw two separate lines' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/drew two strokes\./i)).toBeTruthy();
    });
    const undoBtn = screen.getByRole('button', { name: /undo last ai turn/i });
    fireEvent.click(undoBtn);
    expect(engine.undo).toHaveBeenCalledTimes(2);
  });

  it('uploads a reference image in AiStudioDrawer, previews it, rejects unsupported types, and sends it to /api/ai/chat', async () => {
    const { engine } = createMockEngine({ canUndo: true });
    detach = useGuratStore.getState().attachEngine(engine);

    const executor = createMockExecutor();
    let capturedChatPayload: Record<string, unknown> | null = null;
    let chatTurn = 0;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: '@cf/meta/llama-4-scout-17b-16e-instruct',
            supportsVision: true,
            remainingToday: 10,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 200,
            globalDailyLimit: 200,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        chatTurn++;
        if (chatTurn === 1) {
          capturedChatPayload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              text: '',
              toolCalls: [{ id: 'tc-ref-1', name: 'add_house', arguments: { roofStyle: 'gable' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ text: 'Built 3D house matching your reference.', toolCalls: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    render(<AiStudioDrawer executor={executor} />);

    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    // Reject invalid file type
    const badFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toMatch(/unsupported file type/i);
    });

    // Attach valid PNG reference image
    const validFile = new File([new Uint8Array([137, 80, 78, 71])], 'cabin-ref.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [validFile] } });

    await waitFor(() => {
      expect(screen.getByAltText(/reference image preview: cabin-ref\.png/i)).toBeTruthy();
    });

    // Send without typing prompt (uses default reference prompt)
    const sendBtn = screen.getByRole('button', { name: /^send$/i });
    expect((sendBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(sendBtn);

    await waitFor(() => {
      expect(screen.getByText(/built 3d house matching your reference\./i)).toBeTruthy();
    });

    expect(capturedChatPayload).toBeTruthy();
    const sentMessages = (
      capturedChatPayload as unknown as { messages: Array<{ role: string; content: unknown }> }
    ).messages;
    const userMsg = sentMessages.find((m) => m.role === 'user');
    expect(Array.isArray(userMsg?.content)).toBe(true);
    const parts = userMsg?.content as Array<{ type: string; image_url?: { url: string } }>;
    expect(parts.some((p) => p.type === 'image_url' && p.image_url?.url.startsWith('data:image/'))).toBe(
      true,
    );
  });

  it('adapts dynamic capability controls per model (Thinking on QwQ 32B) and enforces Ask-first Approve/Deny tool confirmation', async () => {
    const { engine } = createMockEngine({ canUndo: true });
    detach = useGuratStore.getState().attachEngine(engine);
    const executor = createMockExecutor();
    let chatCall = 0;

    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: '@cf/meta/llama-4-scout-17b-16e-instruct',
            supportsVision: true,
            remainingToday: 10,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 200,
            globalDailyLimit: 200,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        chatCall++;
        if (chatCall === 1) {
          return new Response(
            JSON.stringify({
              text: '',
              toolCalls: [{ id: 'tc-ask-1', name: 'add_house', arguments: { roofStyle: 'gable' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ text: 'Built the approved 3D house.', toolCalls: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    render(<AiStudioDrawer executor={executor} />);

    // Default Llama 4 Scout supports vision, does NOT show Thinking level dropdown
    const modelSelect = screen.getByLabelText(/^model$/i) as HTMLSelectElement;
    expect(modelSelect.value).toBe('@cf/meta/llama-4-scout-17b-16e-instruct');
    expect(screen.queryByLabelText(/^thinking$/i)).toBeNull();

    // Switch Free AI model to QwQ 32B (Reasoning) -> Thinking dropdown appears dynamically!
    fireEvent.change(modelSelect, { target: { value: '@cf/qwen/qwq-32b' } });
    const thinkingSelect = await screen.findByLabelText(/^thinking$/i) as HTMLSelectElement;
    expect(thinkingSelect).toBeTruthy();
    fireEvent.change(thinkingSelect, { target: { value: 'high' } });
    expect(thinkingSelect.value).toBe('high');

    // Switch permission mode to Ask first -> triggers Approve/Deny card before executing add_house
    const permissionSelect = screen.getByLabelText(/^access$/i) as HTMLSelectElement;
    fireEvent.change(permissionSelect, { target: { value: 'ask' } });

    const input = screen.getByLabelText(/prompt/i);
    fireEvent.change(input, { target: { value: 'Build a house' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));

    const approveBtn = await screen.findByRole('button', { name: /^approve$/i });
    expect(screen.getByRole('button', { name: /^deny$/i })).toBeTruthy();
    expect(executor.execute).not.toHaveBeenCalledWith('add_house', expect.anything());

    fireEvent.click(approveBtn);

    await waitFor(() => {
      expect(screen.getByText(/built the approved 3d house\./i)).toBeTruthy();
    });
    expect(executor.execute).toHaveBeenCalledWith('add_house', expect.objectContaining({ roofStyle: 'gable' }));
  });

  it('persists AI chat history sessions, lists them, starts a new chat, reopens a previous session, and continues the conversation with prior context', async () => {
    const { engine } = createMockEngine({ canUndo: true });
    detach = useGuratStore.getState().attachEngine(engine);
    const executor = createMockExecutor();
    const sentHistories: Array<Array<{ role: string; content: unknown }>> = [];
    let callNum = 0;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: '@cf/meta/llama-4-scout-17b-16e-instruct',
            supportsVision: true,
            remainingToday: 10,
            dailyLimit: 10,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 200,
            globalDailyLimit: 200,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        callNum++;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role: string; content: unknown }>;
        };
        sentHistories.push(body.messages ?? []);
        // Odd calls execute a tool, even calls return final text
        if (callNum % 2 === 1) {
          return new Response(
            JSON.stringify({
              text: '',
              toolCalls: [{ id: `tc-hist-${callNum}`, name: 'add_tree', arguments: { style: 'pine' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({ text: `Reply #${callNum / 2} completed.`, toolCalls: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    const { unmount } = render(<AiStudioDrawer executor={executor} />);

    // Session 1: send prompt
    const input = screen.getByLabelText(/prompt/i);
    fireEvent.change(input, { target: { value: 'Build a pine forest cabin' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/reply #1 completed\./i)).toBeTruthy();
    });

    // Start a New Chat -> Session 1 stays saved in history
    fireEvent.click(screen.getByRole('button', { name: /new chat/i }));
    expect(screen.queryByText(/reply #1 completed\./i)).toBeNull();

    // Session 2: send a different prompt
    const input2 = screen.getByLabelText(/prompt/i);
    fireEvent.change(input2, { target: { value: 'Design a cozy isometric studio' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/reply #2 completed\./i)).toBeTruthy();
    });

    // Unmount and remount drawer (simulating close/reopen or page reload) -> active session restored
    unmount();
    render(<AiStudioDrawer executor={executor} />);
    expect(screen.getByText(/design a cozy isometric studio/i)).toBeTruthy();
    expect(screen.getByText(/reply #2 completed\./i)).toBeTruthy();

    // Open Chat History list -> both sessions appear
    fireEvent.click(screen.getByRole('button', { name: /^chat history$/i }));
    expect(screen.getByText(/chat history \(2\)/i)).toBeTruthy();
    expect(screen.getByText(/build a pine forest cabin/i)).toBeTruthy();
    expect(screen.getByText(/design a cozy isometric studio/i)).toBeTruthy();

    // Reopen Session 1 ("Build a pine forest cabin")
    fireEvent.click(screen.getByRole('button', { name: /^build a pine forest cabin/i }));
    expect(screen.getByText(/reply #1 completed\./i)).toBeTruthy();
    expect(screen.queryByText(/reply #2 completed\./i)).toBeNull();

    // Continue conversation in reopened Session 1 -> previous messages sent as history context!
    const input3 = screen.getByLabelText(/prompt/i);
    fireEvent.change(input3, { target: { value: 'Now add snow on the roof' } });
    fireEvent.click(screen.getByRole('button', { name: /^send$/i }));
    await waitFor(() => {
      expect(screen.getByText(/reply #3 completed\./i)).toBeTruthy();
    });

    const continuedRequestMessages = sentHistories[4] ?? [];
    const serializedContext = JSON.stringify(continuedRequestMessages);
    expect(serializedContext).toContain('Build a pine forest cabin');
    expect(serializedContext).toContain('Reply #1 completed.');
    expect(serializedContext).toContain('Now add snow on the roof');

    // Delete Session 2 from history list -> only 1 session remains
    fireEvent.click(screen.getByRole('button', { name: /^chat history$/i }));
    fireEvent.click(
      screen.getByRole('button', { name: /delete session "design a cozy isometric studio"/i }),
    );
    expect(screen.getByText(/chat history \(1\)/i)).toBeTruthy();
    expect(screen.queryByText(/design a cozy isometric studio/i)).toBeNull();
  });
});
