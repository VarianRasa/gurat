import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signCollabToken } from '../../../functions/api/_lib/collab';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import { BrushTextureFactory } from '../../../src/engine/brushes/BrushTextureFactory';
import { StrokeMaterialFactory } from '../../../src/engine/brushes/StrokeMaterialFactory';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CollabPresenceOverlay } from '../../../src/engine/collab/CollabPresenceOverlay';
import type {
  CollabCursorPayload,
  CollabPeerPresence,
  CollabScenePatch,
} from '../../../src/engine/collab/CollabProtocol';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import {
  GuratEngine,
  createDefaultEngineSnapshot,
  type GuratEngineEvents,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type StrokeData,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { LightManager } from '../../../src/engine/rendering/LightManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { ToolController } from '../../../src/engine/tools/ToolController';
import { serializeGuratProject } from '../../../src/storage/GuratSerializer';
import {
  GuratCollabRoom,
  type DurableObjectStateLike,
  type HibernationWebSocket,
  type SqlStorageCursorLike,
  type SqlStorageLike,
} from '../../../workers/collab/src/index';

const TEST_SECRET = 'gurat-wave2a-collab-hmac-secret-32b!';

class MinimalSqlStorage implements SqlStorageLike {
  writeCount = 0;

  exec<T = Record<string, unknown>>(query: string): SqlStorageCursorLike<T> {
    const normalized = query.replace(/\s+/g, ' ').trim();
    if (normalized.startsWith('INSERT') || normalized.startsWith('DELETE')) {
      this.writeCount += 1;
    }
    return { toArray: () => [] };
  }
}

class MinimalSocket implements HibernationWebSocket {
  readonly sent: Array<Record<string, unknown>> = [];
  closed = false;
  private attachment: unknown = null;

  send(message: string | ArrayBuffer | ArrayBufferView): void {
    const text =
      typeof message === 'string'
        ? message
        : new TextDecoder().decode(
            message instanceof ArrayBuffer ? new Uint8Array(message) : message,
          );
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }

  close(): void {
    this.closed = true;
  }

  serializeAttachment(value: unknown): void {
    this.attachment = structuredClone(value);
  }

  deserializeAttachment(): unknown {
    return structuredClone(this.attachment);
  }
}

class MinimalDoState implements DurableObjectStateLike {
  readonly sql = new MinimalSqlStorage();
  readonly storage = { sql: this.sql };
  readonly sockets: MinimalSocket[] = [];

  acceptWebSocket(ws: HibernationWebSocket): void {
    this.sockets.push(ws as MinimalSocket);
  }

  getWebSockets(): HibernationWebSocket[] {
    return this.sockets.filter((s) => !s.closed);
  }
}

function makeStroke(id: string, overrides: Partial<StrokeData> = {}): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId: 'technical-pen',
    size: 0.04,
    material: createDefaultMaterial(),
    points: [
      { position: [0, 0.2, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
      { position: [0.5, 0.4, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0.5 },
      { position: [1, 0.2, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 1 },
    ],
    ...overrides,
  };
}

function makeFill(id: string, overrides: Partial<FillPolygonData> = {}): FillPolygonData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    canvasId: null,
    canvasLayerId: null,
    planeOrigin: [0, 0, 0],
    planeNormal: [0, 1, 0],
    planeTangent: [1, 0, 0],
    contour: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    material: { ...createDefaultMaterial(), color: '#2563eb' },
    ...overrides,
  };
}

function createCollabEngineHarness() {
  const domElement = document.createElement('canvas');
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const canvases = new CanvasPlaneManager();
  const lights = new LightManager();
  const bookmarks = new BookmarkSequencer();
  const timeline = new TimelineManager();
  const textureFactory = new BrushTextureFactory(64);
  const materialFactory = new StrokeMaterialFactory(textureFactory);
  const cameraRig = new CameraRig(16 / 9);
  cameraRig.resize(1280, 720);

  const strokes = new Map<string, StrokeData>();
  const strokeMeshes = new Map<string, THREE.Mesh>();
  const fills = new Map<string, FillPolygonData>();
  const fillMeshes = new Map<string, THREE.Mesh>();
  const remoteLiveStrokeMeshes = new Map<string, { mesh: THREE.Mesh; strokeId: string }>();
  const collabPresence = new CollabPresenceOverlay();
  const overlaysRoot = new THREE.Group();
  overlaysRoot.add(collabPresence.root);

  const raw = Object.create(GuratEngine.prototype) as Record<string, unknown>;
  const engine = raw as unknown as GuratEngine;

  const tools = new ToolController({
    history,
    stage,
    guides,
    canvases,
    getStrokes: () => strokes,
    addStroke: (s) => (raw as { addStrokeInternal: (st: StrokeData) => void }).addStrokeInternal(s),
    removeStroke: (id) =>
      (raw as { removeStrokeInternal: (sid: string) => void }).removeStrokeInternal(id),
    replaceStroke: (s) =>
      (raw as { replaceStrokeInternal: (st: StrokeData) => void }).replaceStrokeInternal(s),
    getFills: () => fills,
    addFill: (f) => (raw as { addFillInternal: (fl: FillPolygonData) => void }).addFillInternal(f),
    removeFill: (id) =>
      (raw as { removeFillInternal: (fid: string) => void }).removeFillInternal(id),
    replaceFill: (f) =>
      (raw as { replaceFillInternal: (fl: FillPolygonData) => void }).replaceFillInternal(f),
  });

  const keyLight = new THREE.DirectionalLight();
  const hemiLight = new THREE.HemisphereLight();
  const fillLight = new THREE.DirectionalLight();
  const rimLight = new THREE.DirectionalLight();
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial());
  const gridHelper = new THREE.GridHelper(10, 10);
  const mirrorGroup = new THREE.Group();

  Object.assign(raw, {
    disposed: false,
    events,
    container: document.createElement('div'),
    scene: new THREE.Scene(),
    renderer: {
      domElement,
      shadowMap: { enabled: true },
      dispose: vi.fn(),
      getSize: (t: THREE.Vector2) => t.set(1280, 720),
      setSize: vi.fn(),
      getPixelRatio: () => 1,
      setPixelRatio: vi.fn(),
      getClearColor: (t: THREE.Color) => t.set(0xffffff),
      getClearAlpha: () => 1,
      setClearColor: vi.fn(),
      render: vi.fn(),
    },
    cameraRig,
    postProcessing: {
      setConfig: vi.fn(),
      resize: vi.fn(),
      render: vi.fn(),
      dispose: vi.fn(),
    },
    bookmarks,
    timeline,
    history,
    stage,
    guides,
    canvases,
    lights,
    tools,
    stabilizer: { getLevel: () => 0.25, reset: vi.fn() },
    textureFactory,
    materialFactory,
    input: {
      getNavigationMode: () => 'mouse',
      isTouchOrbitMode: () => false,
      setTraceViewLock: vi.fn(),
      setExternalDragActive: vi.fn(),
      detach: vi.fn(),
    },
    keyLight,
    hemiLight,
    fillLight,
    rimLight,
    shadowPlane,
    shadowPlaneGeo: shadowPlane.geometry,
    shadowPlaneMat: shadowPlane.material,
    gridHelper,
    mirrorGroup,
    mirrorFillGeo: new THREE.PlaneGeometry(),
    mirrorFillMat: new THREE.MeshBasicMaterial(),
    mirrorBorderGeo: new THREE.EdgesGeometry(new THREE.PlaneGeometry()),
    mirrorBorderMat: new THREE.LineBasicMaterial(),
    strokesRoot: new THREE.Group(),
    strokes,
    strokeMeshes,
    outlineMeshes: new Map(),
    boiledStrokeTicks: new Map(),
    boilClockSec: 0,
    fillsRoot: new THREE.Group(),
    fills,
    fillMeshes,
    overlaysRoot,
    collabPresence,
    remoteLiveStrokeMeshes,
    isApplyingRemoteOp: false,
    isHydratingProject: false,
    readOnlyViewerMode: false,
    isFollowingRemoteCamera: false,
    hadCollabBadges: false,
    lastCollabBadgeSignature: '',
    lastCollabCursorPos: [0, 0, 0],
    primaryPreviewBuffer: { dispose: vi.fn(), reset: vi.fn() },
    mirrorPreviewBuffer: { dispose: vi.fn(), reset: vi.fn() },
    primaryPreviewMesh: new THREE.Mesh(),
    mirrorPreviewMesh: new THREE.Mesh(),
    radialOverlayGroup: new THREE.Group(),
    snapIndicatorMesh: new THREE.Mesh(),
    curveHandlesGroup: new THREE.Group(),
    curveHandleMeshes: [],
    curveHandleIndices: [],
    fillPreviewGeo: new THREE.BufferGeometry(),
    fillPreviewMat: null,
    fillPreviewMesh: new THREE.Mesh(),
    fillCloseLineGeo: new THREE.BufferGeometry(),
    fillCloseLineMat: new THREE.LineDashedMaterial(),
    fillCloseLine: new THREE.Line(),
    guidePreviewGeo: new THREE.BufferGeometry(),
    guidePreviewMat: new THREE.LineBasicMaterial(),
    guidePreviewLine: new THREE.Line(),
    selectionOverlay: new THREE.Group(),
    selectionBoxGeo: new THREE.BoxGeometry(),
    selectionEdgesGeo: new THREE.EdgesGeometry(new THREE.BoxGeometry()),
    selectionEdgesMat: new THREE.LineBasicMaterial(),
    selectionTintMat: new THREE.MeshBasicMaterial(),
    selectionBoxLines: new THREE.LineSegments(),
    selectionBoxTint: new THREE.Mesh(),
    liquifyCursorMesh: new THREE.Mesh(),
    activeAxisPlaneGrid: new THREE.GridHelper(4, 4),
    gizmoProxy: new THREE.Object3D(),
    transformControls: {
      camera: cameraRig.camera,
      enabled: false,
      dragging: false,
      object: undefined,
      setMode: vi.fn(),
      reset: vi.fn(),
      pointerUp: vi.fn(),
      detach: vi.fn(),
      attach: vi.fn(),
      removeEventListener: vi.fn(),
      dispose: vi.fn(),
    },
    transformControlsHelper: new THREE.Object3D(),
    studioRoot: new THREE.Group(),
    projectId: 'collab-proj',
    projectName: 'Collab Test',
    brushId: 'technical-pen',
    brushDimensionMode: '3d',
    brushSize: 0.04,
    brushOpacity: 1,
    pressureEnabled: true,
    material: createDefaultMaterial(),
    isDrawingGuide: false,
    selectedGuideId: null,
    selectedCanvasId: null,
    selectedLightId: null,
    activeStroke: null,
    suppressActiveDrawUntilEnd: false,
    lastEmittedCamQuat: [NaN, NaN, NaN, NaN],
    strokeIdSeq: 1,
    fillIdSeq: 1,
    swatchIdSeq: 1,
    referenceSwatches: [],
    dimensionAnnotations: [],
    stencilInstances: [],
    extrudedVolumes: [],
    assetDefinitions: [],
    assetInstances: [],
    storyboardShots: [],
    audioMarkers: [],
    lastTransformRecord: null,
    pendingModifierSnapshots: new Map(),
  });

  return {
    engine,
    raw,
    events,
    history,
    stage,
    canvases,
    guides,
    strokes,
    fills,
    overlaysRoot,
    collabPresence,
    remoteLiveStrokeMeshes,
    cameraRig,
  };
}

const originalWebSocketPair = (globalThis as Record<string, unknown>).WebSocketPair;

afterEach(() => {
  if (originalWebSocketPair === undefined) {
    delete (globalThis as Record<string, unknown>).WebSocketPair;
  } else {
    (globalThis as Record<string, unknown>).WebSocketPair = originalWebSocketPair;
  }
});

describe('Wave 2A: GuratCollabRoom nested cursor & CameraState relay', () => {
  it('relays nested { type: "cursor", cursor: { position, color, tool, isDrawing, camera, cameraProjection } } to peers', async () => {
    const pairs: Array<[MinimalSocket, MinimalSocket]> = [];
    (globalThis as Record<string, unknown>).WebSocketPair = class {
      0: MinimalSocket;
      1: MinimalSocket;
      constructor() {
        const c = new MinimalSocket();
        const s = new MinimalSocket();
        this[0] = c;
        this[1] = s;
        pairs.push([c, s]);
      }
    };

    const doState = new MinimalDoState();
    const roomId = 'RoomSync4242';
    const room = new GuratCollabRoom(doState, {
      COLLAB_ROOMS: {
        idFromName: () => roomId,
        get: () => ({ fetch: async () => new Response('ok') }),
      },
      COLLAB_TOKEN_SECRET: TEST_SECRET,
    });

    const now = Math.floor(Date.now() / 1000);
    const hostToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-host',
        userId: 'u-host',
        displayName: 'Host',
        username: 'host',
        color: '#38bdf8',
        role: 'editor',
        isHost: true,
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET,
    );
    const peerToken = await signCollabToken(
      {
        roomId,
        peerId: 'peer-guest',
        userId: null,
        displayName: 'Guest',
        username: null,
        color: '#a855f7',
        role: 'viewer',
        isHost: false,
        iat: now,
        exp: now + 3600,
      },
      TEST_SECRET,
    );

    await room.fetch(
      new Request(`https://collab.local/ws?room=${roomId}&token=${hostToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );
    await room.fetch(
      new Request(`https://collab.local/ws?room=${roomId}&token=${peerToken}`, {
        headers: { Upgrade: 'websocket' },
      }),
    );

    const hostWs = pairs[0][1];
    const guestWs = pairs[1][1];
    hostWs.sent.length = 0;
    guestWs.sent.length = 0;

    const payload: CollabCursorPayload = {
      position: [2.5, 1.2, -0.8],
      color: '#22c55e',
      tool: 'draw',
      isDrawing: true,
      camera: {
        target: [0, 1, 0],
        azimuth: 1.2,
        polar: 0.9,
        distance: 7.4,
        fov: 45,
      },
      cameraProjection: 'perspective',
    };

    await room.webSocketMessage(hostWs, JSON.stringify({ type: 'cursor', cursor: payload }));

    expect(doState.sql.writeCount).toBe(0);
    expect(hostWs.sent).toHaveLength(0);
    expect(guestWs.sent).toEqual([
      {
        type: 'cursor',
        peerId: 'peer-host',
        cursor: payload,
      },
    ]);
  });
});

describe('Wave 2A: GuratEngine Real-Time Collab Hooks', () => {
  it('defaults readOnlyViewerMode to false in createDefaultEngineSnapshot', () => {
    const snap = createDefaultEngineSnapshot();
    expect(snap.readOnlyViewerMode).toBe(false);
  });

  it('applies remote strokes, fills, live previews, and scene patches without echoing or polluting local canUndo', () => {
    const h = createCollabEngineHarness();

    const emittedUpserts: StrokeData[] = [];
    const emittedDeletes: string[] = [];
    const emittedFillUpserts: FillPolygonData[] = [];
    const emittedFillDeletes: string[] = [];
    const emittedScenePatches: CollabScenePatch[] = [];

    h.events.on('collabStrokeUpsert', (s) => emittedUpserts.push(s));
    h.events.on('collabStrokeDelete', (id) => emittedDeletes.push(id));
    h.events.on('collabFillUpsert', (f) => emittedFillUpserts.push(f));
    h.events.on('collabFillDelete', (id) => emittedFillDeletes.push(id));
    h.events.on('collabScenePatch', (p) => emittedScenePatches.push(p));

    // Remote live preview creates mesh in overlaysRoot
    const liveStroke = makeStroke('remote-stroke-1');
    h.engine.applyRemoteLiveStroke('peer-2', liveStroke);
    expect(h.remoteLiveStrokeMeshes.has('peer-2')).toBe(true);
    expect(h.overlaysRoot.children.some((c) => c.name === 'collab-live-peer-2')).toBe(true);

    // Committing remote stroke clears matching live preview and does NOT echo or add to local history
    h.engine.applyRemoteStrokeUpsert(liveStroke);
    expect(h.remoteLiveStrokeMeshes.has('peer-2')).toBe(false);
    expect(h.strokes.has('remote-stroke-1')).toBe(true);
    expect(h.engine.getSnapshot().canUndo).toBe(false);
    expect(emittedUpserts).toHaveLength(0);

    // Updating existing remote stroke works without echoing
    const updatedStroke = makeStroke('remote-stroke-1', { size: 0.12 });
    h.engine.applyRemoteStrokeUpsert(updatedStroke);
    expect(h.strokes.get('remote-stroke-1')?.size).toBe(0.12);
    expect(h.engine.getSnapshot().canUndo).toBe(false);
    expect(emittedUpserts).toHaveLength(0);

    // Deleting remote stroke does NOT echo or pollute history
    h.engine.applyRemoteStrokeDelete('remote-stroke-1');
    expect(h.strokes.has('remote-stroke-1')).toBe(false);
    expect(emittedDeletes).toHaveLength(0);
    expect(h.engine.getSnapshot().canUndo).toBe(false);

    // Remote fill upsert + delete
    const fill = makeFill('remote-fill-1');
    h.engine.applyRemoteFillUpsert(fill);
    expect(h.fills.has('remote-fill-1')).toBe(true);
    expect(emittedFillUpserts).toHaveLength(0);
    expect(h.engine.getSnapshot().canUndo).toBe(false);

    h.engine.applyRemoteFillDelete('remote-fill-1');
    expect(h.fills.has('remote-fill-1')).toBe(false);
    expect(emittedFillDeletes).toHaveLength(0);

    // Remote scene patch updates environment & groups without echoing or polluting history
    h.engine.applyRemoteScenePatch({
      environment: {
        ...h.stage.getEnvironment(),
        backgroundColor: '#0f172a',
      },
    });
    expect(h.stage.getEnvironment().backgroundColor).toBe('#0f172a');
    expect(emittedScenePatches).toHaveLength(0);
    expect(h.engine.getSnapshot().canUndo).toBe(false);

    // Removing a peer via setCollabPeers cleans up their dangling live stroke mesh
    h.engine.applyRemoteLiveStroke('peer-3', makeStroke('live-3'));
    expect(h.remoteLiveStrokeMeshes.has('peer-3')).toBe(true);
    const remainingPeers: CollabPeerPresence[] = [
      {
        peerId: 'peer-other',
        userId: 'u-other',
        displayName: 'Other',
        username: 'other',
        color: '#f97316',
        role: 'editor',
        isHost: false,
        cursor: {
          position: [1, 2, 3],
          color: '#f97316',
          tool: 'draw',
          isDrawing: false,
        },
        lastSeenAt: Date.now(),
      },
    ];
    h.engine.setCollabPeers(remainingPeers);
    expect(h.remoteLiveStrokeMeshes.has('peer-3')).toBe(false);
    expect(h.collabPresence.getRenderedPeerCount()).toBe(1);
  });

  it('enforces readOnlyViewerMode on drawing/fill/undo/redo/delete while allowing camera navigation and Follow Camera', () => {
    const h = createCollabEngineHarness();

    const toasts: string[] = [];
    const manualMoves: number[] = [];
    h.events.on('toast', (t) => toasts.push(t.message));
    h.events.on('localCameraManualMove', () => manualMoves.push(1));

    // Seed one local stroke so undo/delete would normally mutate
    const localStroke = makeStroke('local-s1');
    h.raw.tools &&
      (h.raw.tools as ToolController).commitDrawnStroke(localStroke);
    expect(h.strokes.has('local-s1')).toBe(true);
    expect(h.engine.getSnapshot().canUndo).toBe(true);

    // Enable read-only viewer mode
    h.engine.setReadOnlyViewerMode(true);
    expect(h.engine.getSnapshot().readOnlyViewerMode).toBe(true);

    // Blocked mutations emit exact viewer toast and do NOT mutate state
    (
      h.raw as {
        handleDrawStart: (sample: {
          clientX: number;
          clientY: number;
          pressure: number;
          tiltX: number;
          tiltY: number;
          pointerType: 'mouse';
          timestamp: number;
          shiftKey: boolean;
        }) => void;
      }
    ).handleDrawStart({
      clientX: 300,
      clientY: 200,
      pressure: 0.8,
      tiltX: 0,
      tiltY: 0,
      pointerType: 'mouse',
      timestamp: 100,
      shiftKey: false,
    });
    expect(h.engine.fillRegionAtClientPoint(300, 200)).toBe(false);
    h.engine.undo();
    h.engine.redo();
    h.engine.deleteSelected();

    expect(h.strokes.has('local-s1')).toBe(true);
    expect(toasts.length).toBeGreaterThanOrEqual(4);
    expect(
      toasts.every((msg) => msg === 'Viewer mode: sign in with a Gurat account to draw.'),
    ).toBe(true);

    // Follow Camera works in viewer mode and does NOT emit localCameraManualMove
    h.engine.followRemoteCamera(
      {
        target: [1, 2, 3],
        azimuth: 0.5,
        polar: 1.1,
        distance: 12,
        fov: 50,
      },
      'orthographic',
    );
    expect(h.cameraRig.getProjection()).toBe('orthographic');
    expect(h.cameraRig.getState().target).toEqual([1, 2, 3]);
    expect(manualMoves).toHaveLength(0);

    // Manual camera orbit still works in viewer mode and DOES emit localCameraManualMove
    h.engine.orbitCamera(12, 6);
    expect(manualMoves).toHaveLength(1);
  });

  it('hydrates via applyRemoteSnapshotJson without broadcasting strokes and preserves readOnlyViewerMode', () => {
    const h = createCollabEngineHarness();

    const emittedUpserts: StrokeData[] = [];
    const emittedFills: FillPolygonData[] = [];
    const emittedPatches: CollabScenePatch[] = [];
    h.events.on('collabStrokeUpsert', (s) => emittedUpserts.push(s));
    h.events.on('collabFillUpsert', (f) => emittedFills.push(f));
    h.events.on('collabScenePatch', (p) => emittedPatches.push(p));

    h.engine.setReadOnlyViewerMode(true);

    const project = createDefaultProject('remote-room-proj', 'Shared Jam');
    project.strokes.push(makeStroke('snap-s1'), makeStroke('snap-s2'));
    project.fills.push(makeFill('snap-f1'));
    const snapshotJson = serializeGuratProject(project);

    expect(h.engine.applyRemoteSnapshotJson('not-valid-json{')).toBe(false);
    expect(h.engine.applyRemoteSnapshotJson(snapshotJson)).toBe(true);

    expect(h.strokes.size).toBe(2);
    expect(h.fills.size).toBe(1);
    expect(h.engine.getSnapshot().readOnlyViewerMode).toBe(true);
    expect(h.engine.getSnapshot().canUndo).toBe(false);
    expect(emittedUpserts).toHaveLength(0);
    expect(emittedFills).toHaveLength(0);
    expect(emittedPatches).toHaveLength(0);
  });

  it('emits outgoing granular collab events on local mutations and mounts canvas live strokes onto canvas container', () => {
    const h = createCollabEngineHarness();

    const emittedStrokeUpserts: StrokeData[] = [];
    const emittedStrokeDeletes: string[] = [];
    const emittedFillUpserts: FillPolygonData[] = [];
    const emittedScenePatches: CollabScenePatch[] = [];

    h.events.on('collabStrokeUpsert', (s) => emittedStrokeUpserts.push(s));
    h.events.on('collabStrokeDelete', (id) => emittedStrokeDeletes.push(id));
    h.events.on('collabFillUpsert', (f) => emittedFillUpserts.push(f));
    h.events.on('collabScenePatch', (p) => emittedScenePatches.push(p));

    // Local stroke draw + undo emits upsert then delete (without spurious initial delete)
    (h.raw.tools as ToolController).commitDrawnStroke(makeStroke('local-emit-1'));
    expect(emittedStrokeUpserts.map((s) => s.id)).toEqual(['local-emit-1']);
    expect(emittedStrokeDeletes).toEqual([]);

    h.engine.undo();
    expect(emittedStrokeDeletes).toEqual(['local-emit-1']);

    // Local group & environment mutations emit collabScenePatch
    h.engine.createGroup('Collab Layer', '#22c55e');
    h.engine.updateEnvironment({ backgroundColor: '#1e293b' });
    expect(emittedScenePatches.length).toBeGreaterThanOrEqual(2);
    expect(emittedScenePatches[emittedScenePatches.length - 1].environment?.backgroundColor).toBe(
      '#1e293b',
    );

    // Local fill add emits collabFillUpsert
    (h.raw as { addFillInternal: (f: FillPolygonData) => void }).addFillInternal(
      makeFill('local-fill-emit-1'),
    );
    expect(emittedFillUpserts.map((f) => f.id)).toEqual(['local-fill-emit-1']);

    // Remote live stroke targeting a canvas plane attaches to that canvas group
    const canvas = h.canvases.createViewAlignedCanvas(
      h.cameraRig.camera,
      new THREE.Vector3(0, 0, 0),
      'Collab Plane',
    );
    const canvasGroup = h.canvases.getCanvasGroup(canvas.id)!;
    h.engine.applyRemoteLiveStroke(
      'peer-canvas',
      makeStroke('canvas-live-1', {
        canvasId: canvas.id,
        canvasLayerId: canvas.activeLayerId,
      }),
    );
    expect(canvasGroup.children.some((c) => c.name === 'collab-live-peer-canvas')).toBe(true);
    h.engine.applyRemoteLiveStroke('peer-canvas', null);
    expect(canvasGroup.children.some((c) => c.name === 'collab-live-peer-canvas')).toBe(false);
  });
});
