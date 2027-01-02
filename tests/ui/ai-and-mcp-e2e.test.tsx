import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { verifyBridgeDispatchSignature } from '../../workers/collab/src/index.ts';
import { onRequestPost as registerUserPost } from '../../functions/api/auth/register.ts';
import { onRequestPost as mcpBridgeTokenPost } from '../../functions/api/mcp/bridge-token.ts';
import { onRequestPost as mcpPost } from '../../functions/api/mcp/index.ts';
import {
  onRequestGet as mcpKeysGet,
  onRequestPost as mcpKeysPost,
} from '../../functions/api/mcp/keys.ts';
import { onRequestDelete as mcpKeyDelete } from '../../functions/api/mcp/keys/[id].ts';
import { onRequestGet as mcpStatusGet } from '../../functions/api/mcp/status.ts';
import {
  onRequestGet as oauthAuthorizeGet,
  onRequestPost as oauthAuthorizePost,
} from '../../functions/api/oauth/authorize.ts';
import { onRequestGet as oauthGrantsGet } from '../../functions/api/oauth/grants.ts';
import { onRequestPost as oauthRegisterPost } from '../../functions/api/oauth/register.ts';
import { onRequestPost as oauthTokenPost } from '../../functions/api/oauth/token.ts';
import {
  BRIDGE_SIGNATURE_HEADER,
  BRIDGE_TIMESTAMP_HEADER,
} from '../../functions/api/_lib/mcpBridge.ts';
import {
  bytesToBase64Url,
  generateOpaqueToken,
  sha256Bytes,
} from '../../functions/api/_lib/security.ts';
import { LiveEngineExecutor } from '../../src/engine/ai/LiveEngineExecutor.ts';
import { GURAT_AI_TOOLS } from '../../src/engine/ai/toolCatalog.ts';
import { TimelineManager } from '../../src/engine/animation/TimelineManager.ts';
import { brushRegistry } from '../../src/engine/brushes/BrushRegistry.ts';
import { BookmarkSequencer } from '../../src/engine/camera/BookmarkSequencer.ts';
import { CanvasPlaneManager } from '../../src/engine/canvases/CanvasPlaneManager.ts';
import { CameraRig } from '../../src/engine/core/CameraRig.ts';
import { CommandHistory } from '../../src/engine/core/CommandHistory.ts';
import { EventBus } from '../../src/engine/core/EventBus.ts';
import {
  GuratEngine,
  createDefaultEngineSnapshot,
  type GuratEngineEvents,
} from '../../src/engine/core/GuratEngine.ts';
import { StudioController } from '../../src/engine/core/StudioController.ts';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type StrokeData,
} from '../../src/engine/core/types.ts';
import { GuideManager } from '../../src/engine/guides/GuideManager.ts';
import { LightManager } from '../../src/engine/rendering/LightManager.ts';
import { StageManager } from '../../src/engine/stage/StageManager.ts';
import { ToolController } from '../../src/engine/tools/ToolController.ts';
import {
  McpBridgeClient,
  type BridgeWebSocketLike,
} from '../../src/services/mcpBridgeClient.ts';
import { AiStudioDrawer } from '../../src/ui/components/AiStudioDrawer.tsx';
import { OAuthConsentView } from '../../src/ui/components/OAuthConsentView.tsx';
import { SettingsModal } from '../../src/ui/components/SettingsModal.tsx';
import { useGuratStore } from '../../src/ui/store/useGuratStore.ts';
import {
  createTestEnv,
  extractCookiePair,
  makeJsonRequest,
} from '../backend/_helpers/mockEnv.ts';

const SITE_ORIGIN = 'https://gurat.pages.dev';
const COLLAB_WORKER_URL = 'https://gurat-collab.example.workers.dev';
const BRIDGE_SECRET = 'test-e2e-bridge-secret-32-bytes!';

function createRealEngineHarness() {
  const initialProject = createDefaultProject('proj-e2e-1', 'E2E Studio Project');
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const canvases = new CanvasPlaneManager();
  const lights = new LightManager();
  const bookmarks = new BookmarkSequencer();
  const timeline = new TimelineManager();
  const studio = new StudioController(
    () => true,
    (tool) => tools.setTool(tool),
  );
  const cameraRig = new CameraRig(16 / 9);
  cameraRig.setState(initialProject.camera);

  const strokes = new Map<string, StrokeData>();
  const strokeMeshes = new Map<string, THREE.Mesh>();
  const fills = new Map<string, FillPolygonData>();
  const fillMeshes = new Map<string, THREE.Mesh>();
  const outlineMeshes = new Map<string, THREE.Mesh>();
  const strokesRoot = new THREE.Group();
  const fillsRoot = new THREE.Group();
  const studioRoot = new THREE.Group();
  const overlaysRoot = new THREE.Group();
  const mirrorGroup = new THREE.Group();
  const gridHelper = new THREE.GridHelper(10, 10);
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.ShadowMaterial(),
  );
  const scene = new THREE.Scene();
  scene.add(
    strokesRoot,
    fillsRoot,
    studioRoot,
    overlaysRoot,
    mirrorGroup,
    gridHelper,
    shadowPlane,
  );

  const tools = new ToolController({
    history,
    stage,
    guides,
    canvases,
    getStrokes: () => strokes,
    addStroke: (s) => strokes.set(s.id, s),
    removeStroke: (id) => strokes.delete(id),
    replaceStroke: (s) => strokes.set(s.id, s),
    getFills: () => fills,
    addFill: (f) => fills.set(f.id, f),
    removeFill: (id) => fills.delete(id),
    replaceFill: (f) => fills.set(f.id, f),
  });

  const renderer = {
    domElement: document.createElement('canvas'),
    getSize: (target: THREE.Vector2) => target.set(1280, 720),
    getPixelRatio: () => 1,
    getClearColor: (target: THREE.Color) => target.set(0xffffff),
    getClearAlpha: () => 1,
    setClearColor: vi.fn(),
    setPixelRatio: vi.fn(),
    setSize: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
  };

  const transformControls = {
    enabled: false,
    dragging: false,
    object: undefined as THREE.Object3D | undefined,
    camera: cameraRig.camera,
    mode: 'translate',
    reset: vi.fn(),
    pointerUp: vi.fn(),
    detach: vi.fn(),
    attach: vi.fn(),
    setMode: vi.fn(),
    removeEventListener: vi.fn(),
    dispose: vi.fn(),
  };

  const engine = Object.create(GuratEngine.prototype) as GuratEngine;
  const raw = engine as unknown as Record<string, unknown>;
  Object.assign(raw, {
    disposed: false,
    isHydratingProject: false,
    isApplyingRemoteOp: false,
    isFollowingRemoteCamera: false,
    readOnlyViewerMode: false,
    projectId: initialProject.id,
    projectName: initialProject.name,
    comic: undefined,
    events,
    history,
    stage,
    guides,
    canvases,
    lights,
    bookmarks,
    timeline,
    studio,
    cameraRig,
    tools,
    scene,
    renderer,
    transformControls,
    strokes,
    strokeMeshes,
    fills,
    fillMeshes,
    outlineMeshes,
    strokesRoot,
    fillsRoot,
    studioRoot,
    overlaysRoot,
    mirrorGroup,
    gridHelper,
    shadowPlane,
    boiledStrokeTicks: new Map<string, number>(),
    boilClockSec: 0,
    brushId: 'technical-pen',
    brushDimensionMode: '3d',
    brushSize: 0.04,
    brushOpacity: 1,
    pressureEnabled: true,
    material: createDefaultMaterial(),
    stabilizer: {
      getLevel: () => 0.25,
      setLevel: vi.fn(),
    },
    input: {
      getNavigationMode: () => 'orbit',
      isTouchOrbitMode: () => false,
      setTraceViewLock: vi.fn(),
      setExternalDragActive: vi.fn(),
      setStylusOnlyDraw: vi.fn(),
      detach: vi.fn(),
    },
    pixelTool: 'brush',
    vectorNodeIndex: -1,
    pickingPixelSource: false,
    pixelSelectedOnly: false,
    pixelVolume: false,
    pixelPlane: true,
    penDraft: null,
    selectedGuideId: null,
    selectedCanvasId: null,
    selectedLightId: null,
    liquifyMode: 'push',
    liquifyRadius: 0.75,
    liquifyStrength: 0.55,
    selectDragMode: 'lasso',
    transformMode: 'move',
    showGizmo: false,
    stylusDetected: false,
    isDrawingGuide: false,
    activeFillTexture: null,
    activeEditFillId: null,
    referenceSwatches: [],
    swatchIdSeq: 1,
    dimensionAnnotations: [],
    stencilInstances: [],
    extrudedVolumes: [],
    assetDefinitions: [],
    assetInstances: [],
    storyboardShots: [],
    audioMarkers: [],
    hadTransientBookmarkEnv: false,
    hadTransientBookmarkHinges: false,
    cancelActiveJoystickTransform: vi.fn(),
    cancelActiveGizmoDrag: vi.fn(),
    cancelTransientDrawings: vi.fn(),
    finalizeLiquifySession: vi.fn(),
    clearCurveHandlesOverlay: vi.fn(),
    updateDepthAnchorRingOverlay: vi.fn(),
    clearHoverSnap: vi.fn(),
    rebuildStudioMeshes: vi.fn(),
    clearSelectedLight: vi.fn(),
    syncStrokeVisibility: vi.fn(),
    syncGroupModifiers: vi.fn(),
    syncArtworkRenderStates: vi.fn(),
    applyEnvironmentToScene: vi.fn(),
    applyMirrorVisual: vi.fn(),
    applyRadialSymmetryVisual: vi.fn(),
    updateAxisPlaneOverlay: vi.fn(),
    updateSelectionOverlay: vi.fn(),
    pruneSelection: vi.fn(),
    emitToast: vi.fn(),
    addStrokeInternal: vi.fn((stroke: StrokeData) => {
      strokes.set(stroke.id, stroke);
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.1, 0.1, 0.1),
        new THREE.MeshBasicMaterial(),
      );
      strokeMeshes.set(stroke.id, mesh);
      strokesRoot.add(mesh);
    }),
    removeStrokeInternal: vi.fn((id: string) => {
      const mesh = strokeMeshes.get(id);
      if (mesh) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        strokeMeshes.delete(id);
      }
      strokes.delete(id);
    }),
    addFillInternal: vi.fn((fill: FillPolygonData) => {
      fills.set(fill.id, fill);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(0.5, 0.5),
        new THREE.MeshBasicMaterial(),
      );
      fillMeshes.set(fill.id, mesh);
      fillsRoot.add(mesh);
    }),
    removeFillInternal: vi.fn((id: string) => {
      const mesh = fillMeshes.get(id);
      if (mesh) {
        mesh.parent?.remove(mesh);
        mesh.geometry.dispose();
        (mesh.material as THREE.Material).dispose();
        fillMeshes.delete(id);
      }
      fills.delete(id);
    }),
    removeOutlineMesh: vi.fn((id: string) => {
      const outline = outlineMeshes.get(id);
      if (outline) {
        outline.parent?.remove(outline);
        outlineMeshes.delete(id);
      }
    }),
    getStrokeWorldPositions: vi.fn((stroke: StrokeData) =>
      stroke.points.map((p) => p.position),
    ),
    restoreGuideSnapshot: vi.fn((snap: ReturnType<GuideManager['serialize']>) => {
      guides.hydrate(snap);
    }),
    collectExportableStudioMeshes: vi.fn(() => []),
    buildExportUnitComment: vi.fn(() => undefined),
    interruptBookmarksPlayback: vi.fn(),
  });

  return { engine, history, stage, canvases, lights, strokes, events };
}

class LoopbackBridgeWebSocket implements BridgeWebSocketLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  readonly url: string;
  readonly sent: Array<Record<string, unknown>> = [];
  private readonly pendingRpc = new Map<
    string,
    {
      resolve: (msg: Record<string, unknown>) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  constructor(url: string) {
    this.url = url;
    queueMicrotask(() => {
      if (this.readyState === 3) return;
      this.readyState = 1;
      this.onopen?.({} as Event);
    });
  }

  send(data: string): void {
    const parsed = JSON.parse(data) as Record<string, unknown>;
    this.sent.push(parsed);
    if (parsed.type === 'rpc:response' && typeof parsed.requestId === 'string') {
      const pending = this.pendingRpc.get(parsed.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRpc.delete(parsed.requestId);
        pending.resolve(parsed);
      }
    }
  }

  close(code?: number): void {
    this.readyState = 3;
    for (const [requestId, pending] of this.pendingRpc.entries()) {
      clearTimeout(pending.timer);
      this.pendingRpc.delete(requestId);
      pending.reject(new Error(`WebSocket closed before rpc:response ${requestId}`));
    }
    this.onclose?.({ code: code ?? 1000, reason: '' } as CloseEvent);
  }

  dispatchRpc(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const requestId = String(payload.requestId);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRpc.delete(requestId);
        reject(new Error(`Timed out waiting for rpc:response ${requestId}`));
      }, 5000);
      this.pendingRpc.set(requestId, { resolve, reject, timer });
      this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
    });
  }
}

async function registerUser(
  env: ReturnType<typeof createTestEnv>['env'],
  username: string,
  email: string,
) {
  const res = await registerUserPost({
    request: makeJsonRequest(
      '/api/auth/register',
      'POST',
      {
        username,
        email,
        displayName: 'E2E Artist',
        password: 'super-safe-password-123',
      },
      { ip: '198.51.100.42' },
    ),
    env,
    params: {},
  });
  expect(res.status).toBe(201);
  const body = (await res.json()) as {
    user: {
      id: string;
      username: string;
      displayName: string;
      email: string;
      emailVerified: boolean;
      avatarUrl: string | null;
      bio: string;
      role: 'user';
      createdAt: string;
    };
  };
  return {
    cookie: extractCookiePair(res, 'gurat_session'),
    user: body.user,
  };
}

function buildBackendRequest(
  rawUrl: string,
  init: RequestInit | undefined,
  cookie?: string,
): Request {
  const absoluteUrl = rawUrl.startsWith('http') ? rawUrl : `${SITE_ORIGIN}${rawUrl}`;
  const headers = new Headers(init?.headers);
  if (cookie && !headers.has('Cookie')) {
    headers.set('Cookie', cookie);
  }
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && !headers.has('Origin')) {
    headers.set('Origin', SITE_ORIGIN);
  }
  return new Request(absoluteUrl, {
    ...init,
    method,
    headers,
  });
}

describe('Task 12: End-to-End AI Studio, Live Bridge RPC, OAuth Consent & Remote MCP Integration', () => {
  let detach: (() => void) | null = null;
  let bridgeClient: McpBridgeClient | null = null;
  let unsubBridgeStore: (() => void) | null = null;
  const originalFetch = globalThis.fetch;
  const originalLocation = window.location;

  beforeEach(() => {
    brushRegistry.clearProjectBrushes();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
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
      authModalOpen: false,
      authModalMode: 'login',
    });
    document.documentElement.dataset.theme = 'light';
    document.documentElement.dataset.handedness = 'right';
    document.documentElement.lang = 'en';
  });

  afterEach(() => {
    unsubBridgeStore?.();
    unsubBridgeStore = null;
    bridgeClient?.disconnect();
    bridgeClient = null;
    detach?.();
    detach = null;
    globalThis.fetch = originalFetch;
    if (window.location !== originalLocation) {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
    cleanup();
    vi.restoreAllMocks();
  });

  it('Flow 1: runs a full in-app AI Studio batch on real GuratEngine via LiveEngineExecutor and reverts cleanly in 1 Undo click', async () => {
    const h = createRealEngineHarness();
    const initialBg = h.engine.serializeProject().environment.backgroundColor;
    const executor = new LiveEngineExecutor(h.engine);
    detach = useGuratStore.getState().attachEngine(h.engine);

    let chatCallCount = 0;
    let sawBatchToolResultOk = false;

    globalThis.fetch = vi.fn(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'workers-ai',
            remainingToday: 18,
            dailyLimit: 20,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 450,
            globalDailyLimit: 500,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/ai/chat') {
        chatCallCount += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          messages?: Array<{ role?: string; content?: string }>;
        };
        if (chatCallCount === 1) {
          return new Response(
            JSON.stringify({
              text: 'Applying your studio layout in one batch.',
              toolCalls: [
                {
                  id: 'tc-batch-1',
                  name: 'run_studio_batch',
                  arguments: {
                    label: 'AI E2E Studio Scene',
                    steps: [
                      {
                        tool: 'manage_canvases_and_layers',
                        args: {
                          action: 'create_canvas',
                          canvasId: 'e2e-canvas',
                          name: 'Hero Backdrop',
                          width: 4,
                          height: 3,
                        },
                      },
                      {
                        tool: 'draw_strokes',
                        args: {
                          strokes: [
                            {
                              points: [
                                [0, 0, 0],
                                [1.2, 0.8, 0],
                                [2.2, 0.1, 0],
                              ],
                              color: '#e11d48',
                              size: 0.06,
                            },
                            {
                              points: [
                                [-1, 0, 0.5],
                                [0, 1.5, 0.5],
                              ],
                              color: '#2563eb',
                              size: 0.05,
                            },
                          ],
                        },
                      },
                      {
                        tool: 'set_environment_and_lights',
                        args: {
                          backgroundColor: '#1a2433',
                          toonShading: true,
                          lightAction: 'add',
                          lightId: 'e2e-key-light',
                          lightKind: 'point',
                          lightPosition: [2, 3, 2],
                          lightColor: '#fff1d0',
                          lightIntensity: 2.2,
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        const toolMsg = body.messages?.find((m) => m.role === 'tool');
        if (toolMsg?.content) {
          const parsedToolResult = JSON.parse(toolMsg.content) as { ok?: boolean };
          sawBatchToolResultOk = parsedToolResult.ok === true;
        }
        return new Response(
          JSON.stringify({
            text: 'Created Hero Backdrop canvas, 2 strokes, and key lighting.',
            toolCalls: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ aiDrawerOpen: true, aiProviderId: 'gurat-free' });
    });

    render(<AiStudioDrawer executor={executor} />);

    fireEvent.click(screen.getByRole('button', { name: /isometric room/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/created hero backdrop canvas, 2 strokes, and key lighting\./i),
      ).toBeTruthy();
    });

    expect(chatCallCount).toBe(2);
    expect(sawBatchToolResultOk).toBe(true);
    expect(screen.getByText('run_studio_batch', { selector: 'code' })).toBeTruthy();

    const afterBatch = h.engine.serializeProject();
    expect(afterBatch.canvases).toHaveLength(1);
    expect(afterBatch.canvases[0].id).toBe('e2e-canvas');
    expect(afterBatch.canvases[0].name).toBe('Hero Backdrop');
    expect(afterBatch.strokes).toHaveLength(2);
    expect(afterBatch.lights).toHaveLength(1);
    expect(afterBatch.lights[0].id).toBe('e2e-key-light');
    expect(afterBatch.environment.backgroundColor).toBe('#1a2433');
    expect(afterBatch.environment.toonShading).toBe(true);
    expect(h.history.getUndoCount()).toBe(1);
    expect(useGuratStore.getState().snapshot.canUndo).toBe(true);

    const undoBtn = screen.getByRole('button', {
      name: /undo last ai turn/i,
    }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    fireEvent.click(undoBtn);

    const afterUndo = h.engine.serializeProject();
    expect(afterUndo.canvases).toHaveLength(0);
    expect(afterUndo.strokes).toHaveLength(0);
    expect(afterUndo.lights).toHaveLength(0);
    expect(afterUndo.environment.backgroundColor).toBe(initialBg);
    expect(afterUndo.environment.toonShading).toBe(false);
    expect(h.history.getUndoCount()).toBe(0);
    expect(useGuratStore.getState().snapshot.canUndo).toBe(false);
    expect((screen.getByRole('button', { name: /^undone$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('Flow 2: manages 7 agent snippets, creates a real PAT, executes live RPC through McpBridgeClient + GuratEngine, logs activity, and revokes to 401', async () => {
    const { env } = createTestEnv({
      COLLAB_WORKER_URL,
      MCP_BRIDGE_SECRET: BRIDGE_SECRET,
    });
    const { cookie, user } = await registerUser(env, 'mcp_e2e', 'mcp-e2e@example.com');

    const h = createRealEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);
    detach = useGuratStore.getState().attachEngine(h.engine);

    const sockets: LoopbackBridgeWebSocket[] = [];
    let rpcSeq = 0;
    const dispatchedRequests: Array<Record<string, unknown>> = [];

    const dispatchFetch: typeof fetch = async (input, init) => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;

      if (rawUrl === `${COLLAB_WORKER_URL}/agent-bridge/dispatch`) {
        const headers = new Headers(init?.headers);
        const rawBody = String(init?.body ?? '{}');
        expect(headers.get(BRIDGE_TIMESTAMP_HEADER)).toBeTruthy();
        expect(headers.get(BRIDGE_SIGNATURE_HEADER)).toMatch(/^[0-9a-f]{64}$/);
        const verified = await verifyBridgeDispatchSignature(
          new Request(rawUrl, { method: 'POST', headers, body: rawBody }),
          rawBody,
          BRIDGE_SECRET,
        );
        expect(verified).toBe(true);
        const currentSocket = sockets[sockets.length - 1] ?? null;
        if (!currentSocket || currentSocket.readyState !== 1) {
          return new Response(JSON.stringify({ connected: false }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        const body = JSON.parse(rawBody) as Record<string, unknown>;
        dispatchedRequests.push(body);
        const requestId = `e2e-rpc-${++rpcSeq}`;
        const rpcResponse = await currentSocket.dispatchRpc({
          type: 'rpc:request',
          requestId,
          tool: body.tool,
          args: body.args,
          callerName: body.callerName ?? 'E2E MCP Agent',
        });
        return new Response(
          JSON.stringify({
            connected: true,
            tabId: bridgeClient!.getTabId(),
            projectId: h.engine.getSnapshot().projectId,
            ok: rpcResponse.ok,
            result: rpcResponse.result,
            ...(rpcResponse.images ? { images: rpcResponse.images } : {}),
            ...(rpcResponse.errorCode ? { errorCode: rpcResponse.errorCode } : {}),
            ...(rpcResponse.error ? { error: rpcResponse.error } : {}),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const parsed = rawUrl.startsWith('http')
        ? new URL(rawUrl)
        : new URL(rawUrl, SITE_ORIGIN);
      const path = parsed.pathname;

      if (path === '/api/ai/status') {
        return new Response(
          JSON.stringify({
            freeTierAvailable: true,
            model: 'workers-ai',
            remainingToday: 15,
            dailyLimit: 20,
            resetAt: '2027-01-03T00:00:00.000Z',
            globalRemainingToday: 400,
            globalDailyLimit: 500,
            fallbackConfigured: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const method = (init?.method ?? 'GET').toUpperCase();
      if (path === '/api/mcp/keys' && method === 'GET') {
        return mcpKeysGet({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      if (path === '/api/mcp/keys' && method === 'POST') {
        return mcpKeysPost({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      if (path.startsWith('/api/mcp/keys/') && method === 'DELETE') {
        const keyId = decodeURIComponent(path.slice('/api/mcp/keys/'.length));
        return mcpKeyDelete({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: { id: keyId },
        });
      }
      if (path === '/api/oauth/grants' && method === 'GET') {
        return oauthGrantsGet({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      if (path === '/api/mcp/status' && method === 'GET') {
        return mcpStatusGet({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      if (path === '/api/mcp/bridge-token' && method === 'POST') {
        return mcpBridgeTokenPost({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }

      return new Response('{}', { status: 404 });
    };

    globalThis.fetch = vi.fn(dispatchFetch);

    bridgeClient = new McpBridgeClient({
      getExecutor: () => executor,
      getTabContext: () => ({
        projectId: h.engine.getSnapshot().projectId,
        projectName: h.engine.getSnapshot().projectName,
        activeStudio: 'draw',
      }),
      onStatusChange: (status) => {
        useGuratStore.getState().setMcpBridgeStatus(status);
      },
      onActivity: (event) => {
        useGuratStore.getState().appendMcpActivity({
          tool: event.tool,
          summary: event.summary,
          ok: event.ok,
          durationMs: event.durationMs,
        });
      },
      fetchImpl: dispatchFetch,
      webSocketFactory: (wsUrl) => {
        const ws = new LoopbackBridgeWebSocket(wsUrl);
        sockets.push(ws);
        return ws;
      },
    });

    unsubBridgeStore = useGuratStore.subscribe((state, prev) => {
      if (state.mcpBridgeEnabled !== prev.mcpBridgeEnabled) {
        if (state.mcpBridgeEnabled) {
          void bridgeClient?.connect();
        } else {
          bridgeClient?.disconnect();
        }
      }
    });

    act(() => {
      useGuratStore.setState({
        settingsOpen: true,
        settingsTab: 'ai-mcp',
        currentUser: user,
      });
    });

    render(<SettingsModal onCreateFromTemplate={vi.fn()} />);

    // Verify all 7 agent tabs and aligned Task 11 CLI snippets
    const agentChecks: ReadonlyArray<{
      label: string;
      includes: readonly string[];
      excludes?: readonly string[];
    }> = [
      { label: 'Claude Code', includes: ['claude mcp add', '/api/mcp'] },
      { label: 'Codex', includes: ['[mcp_servers.gurat]', '/api/mcp'] },
      { label: 'Antigravity', includes: ['"serverUrl"', '/api/mcp'] },
      { label: 'OpenCode', includes: ['"type": "remote"', '/api/mcp'] },
      { label: 'Droid CLI', includes: ['"type": "http"', '/api/mcp'] },
      {
        label: 'Repo CLI',
        includes: ['npm install', 'npm run mcp:install -- --url'],
        excludes: ['npm --prefix packages/gurat-mcp', 'GURAT_MCP_URL='],
      },
      {
        label: 'Other (JSON/TOML)',
        includes: ['npm run mcp:build', 'packages/gurat-mcp/dist/cli.mjs', '"serve"'],
        excludes: ['dist/index.js'],
      },
    ];
    for (const check of agentChecks) {
      fireEvent.click(screen.getByRole('tab', { name: check.label }));
      const panel = screen.getByRole('tabpanel', { name: check.label });
      for (const expectedText of check.includes) {
        expect(panel.textContent).toContain(expectedText);
      }
      for (const forbiddenText of check.excludes ?? []) {
        expect(panel.textContent).not.toContain(forbiddenText);
      }
    }

    // Enable Live Bridge through UI switch
    fireEvent.click(screen.getByRole('switch', { name: /enable live tab bridge/i }));
    await waitFor(() => {
      expect(useGuratStore.getState().mcpBridgeStatus).toBe('connected');
    });
    expect(sockets[sockets.length - 1]?.sent[0]?.type).toBe('bridge:register');

    // Create Personal API Key through real POST /api/mcp/keys handler
    fireEvent.change(screen.getByLabelText(/key name/i), {
      target: { value: 'E2E Bridge Agent' },
    });
    fireEvent.click(screen.getByRole('button', { name: /create key/i }));

    const keyNode = await screen.findByText(/^grt_pat_[A-Za-z0-9_-]{20,}$/);
    const plaintextKey = keyNode.textContent?.trim() ?? '';
    expect(plaintextKey).toMatch(/^grt_pat_[A-Za-z0-9_-]{20,}$/);

    // Call real POST /api/mcp authenticated with that real grt_pat_ key
    const rpcRes = await mcpPost({
      request: new Request(`${SITE_ORIGIN}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${plaintextKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'e2e-draw-1',
          method: 'tools/call',
          params: {
            name: 'draw_strokes',
            arguments: {
              strokes: [
                {
                  points: [
                    [0, 0, 0],
                    [1, 1, 0],
                    [2, 0.5, 0],
                  ],
                  color: '#0f766e',
                  size: 0.07,
                },
              ],
            },
          },
        }),
      }),
      env,
      params: {},
    });
    expect(rpcRes.status).toBe(200);
    const rpcJson = (await rpcRes.json()) as {
      result: {
        isError: boolean;
        structuredContent: { ok: boolean; executionMode: string };
      };
    };
    expect(rpcJson.result.isError).toBe(false);
    expect(rpcJson.result.structuredContent.ok).toBe(true);
    expect(rpcJson.result.structuredContent.executionMode).toBe('live');
    expect(dispatchedRequests).toHaveLength(1);
    expect(dispatchedRequests[0].userId).toBe(user.id);
    expect(dispatchedRequests[0].tool).toBe('draw_strokes');

    // Confirm real GuratEngine mutated and mcpActivityLog recorded the action
    expect(h.engine.serializeProject().strokes).toHaveLength(1);
    expect(useGuratStore.getState().mcpActivityLog).toHaveLength(1);
    expect(useGuratStore.getState().mcpActivityLog[0].tool).toBe('draw_strokes');
    expect(useGuratStore.getState().mcpActivityLog[0].ok).toBe(true);
    await waitFor(() => {
      expect(screen.getByText('draw_strokes', { selector: 'code' })).toBeTruthy();
    });

    // Revoke the key through real DELETE /api/mcp/keys/:id
    const keyRow = screen.getByText('E2E Bridge Agent').closest('li');
    expect(keyRow).toBeTruthy();
    fireEvent.click(within(keyRow!).getByRole('button', { name: /revoke/i }));
    await waitFor(() => {
      expect(screen.queryByText('E2E Bridge Agent')).toBeNull();
    });

    // Verify revoked key immediately returns HTTP 401 with RFC 9728 WWW-Authenticate header
    const revokedRes = await mcpPost({
      request: new Request(`${SITE_ORIGIN}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${plaintextKey}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'e2e-revoked', method: 'ping' }),
      }),
      env,
      params: {},
    });
    expect(revokedRes.status).toBe(401);
    expect(revokedRes.headers.get('WWW-Authenticate')).toBe(
      `Bearer resource_metadata="${SITE_ORIGIN}/.well-known/oauth-protected-resource"`,
    );
  });

  it('Flow 3: runs DCR -> OAuthConsentView (EN & ID) -> authorize -> PKCE token exchange -> /api/mcp tools/list (all 28 tools)', async () => {
    const { env } = createTestEnv();
    const { cookie, user } = await registerUser(env, 'oauth_e2e', 'oauth-e2e@example.com');

    // 1. Dynamic client registration
    const redirectUri = 'http://127.0.0.1:4321/callback';
    const regRes = await oauthRegisterPost({
      request: makeJsonRequest(
        '/api/oauth/register',
        'POST',
        {
          client_name: 'Antigravity E2E',
          redirect_uris: [redirectUri],
        },
        { ip: '203.0.113.77' },
      ),
      env,
      params: {},
    });
    expect(regRes.status).toBe(201);
    const client = (await regRes.json()) as { client_id: string };

    // 2. PKCE S256 verifier + challenge
    const verifier = generateOpaqueToken(48);
    const challenge = bytesToBase64Url(await sha256Bytes(verifier));
    const state = 'e2e-oauth-state-99';

    const query = new URLSearchParams({
      response_type: 'code',
      client_id: client.client_id,
      redirect_uri: redirectUri,
      scope: 'studio:read studio:write projects:write',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    });

    window.history.replaceState(null, '', `/oauth/consent?${query.toString()}`);

    const assignMock = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        origin: originalLocation.origin,
        pathname: '/oauth/consent',
        search: `?${query.toString()}`,
        href: `${originalLocation.origin}/oauth/consent?${query.toString()}`,
        assign: assignMock,
      },
    });

    globalThis.fetch = vi.fn(async (input, init) => {
      const rawUrl =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      const parsed = rawUrl.startsWith('http')
        ? new URL(rawUrl)
        : new URL(rawUrl, SITE_ORIGIN);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (parsed.pathname === '/api/oauth/authorize' && method === 'GET') {
        return oauthAuthorizeGet({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      if (parsed.pathname === '/api/oauth/authorize' && method === 'POST') {
        return oauthAuthorizePost({
          request: buildBackendRequest(rawUrl, init, cookie),
          env,
          params: {},
        });
      }
      return new Response('{}', { status: 404 });
    });

    act(() => {
      useGuratStore.setState({ currentUser: user, locale: 'en' });
    });

    render(<OAuthConsentView />);

    // Verify English labels
    await waitFor(() => expect(screen.getByText('Antigravity E2E')).toBeTruthy());
    expect(screen.getByRole('heading', { name: 'Authorize MCP Client' })).toBeTruthy();
    expect(screen.getByText('Read cloud projects and scene summaries')).toBeTruthy();
    expect(
      screen.getByText('Send live drawing commands to open Studio tabs'),
    ).toBeTruthy();
    expect(
      screen.getByText('Create and edit projects, strokes, fills, and layers'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Approve access' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeTruthy();
    expect(document.body.textContent ?? '').not.toContain('\u2014');

    // Switch to Indonesian and verify Indonesian labels
    act(() => {
      useGuratStore.getState().setLocale('id');
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Otorisasi Klien MCP' })).toBeTruthy();
    });
    expect(screen.getByText('Membaca proyek cloud dan ringkasan adegan')).toBeTruthy();
    expect(
      screen.getByText('Mengirim perintah gambar langsung ke tab Studio yang terbuka'),
    ).toBeTruthy();
    expect(
      screen.getByText('Membuat dan mengedit proyek, goresan, isian, dan lapisan'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tolak' })).toBeTruthy();
    const approveBtn = screen.getByRole('button', { name: 'Setujui akses' });
    expect(document.body.textContent ?? '').not.toContain('\u2014');

    // Approve -> capture redirect URL with code + state
    fireEvent.click(approveBtn);
    await waitFor(() => {
      expect(assignMock).toHaveBeenCalledTimes(1);
    });

    const redirectUrl = new URL(String(assignMock.mock.calls[0][0]));
    expect(`${redirectUrl.origin}${redirectUrl.pathname}`).toBe(redirectUri);
    expect(redirectUrl.searchParams.get('state')).toBe(state);
    const authCode = redirectUrl.searchParams.get('code') ?? '';
    expect(authCode.length).toBeGreaterThan(20);

    // Exchange authorization code + PKCE verifier at real POST /api/oauth/token
    const tokenRes = await oauthTokenPost({
      request: new Request(`${SITE_ORIGIN}/api/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: authCode,
          client_id: client.client_id,
          redirect_uri: redirectUri,
          code_verifier: verifier,
        }).toString(),
      }),
      env,
      params: {},
    });
    expect(tokenRes.status).toBe(200);
    const tokenBody = (await tokenRes.json()) as {
      access_token: string;
      token_type: string;
      scope: string;
    };
    expect(tokenBody.token_type).toBe('Bearer');
    expect(tokenBody.scope).toBe('studio:read studio:write projects:write');

    // Call real POST /api/mcp tools/list with issued OAuth access_token
    const toolsRes = await mcpPost({
      request: new Request(`${SITE_ORIGIN}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${tokenBody.access_token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'e2e-tools-list',
          method: 'tools/list',
        }),
      }),
      env,
      params: {},
    });
    expect(toolsRes.status).toBe(200);
    const toolsBody = (await toolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(toolsBody.result.tools).toHaveLength(28);
    expect(toolsBody.result.tools).toHaveLength(GURAT_AI_TOOLS.length);
    const toolNames = new Set(toolsBody.result.tools.map((t) => t.name));
    for (const expectedTool of GURAT_AI_TOOLS) {
      expect(toolNames.has(expectedTool.name)).toBe(true);
    }
  });
});
