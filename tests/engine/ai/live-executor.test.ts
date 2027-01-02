import * as THREE from 'three';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import { brushRegistry } from '../../../src/engine/brushes/BrushRegistry';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import { GuratEngine, type GuratEngineEvents } from '../../../src/engine/core/GuratEngine';
import { StudioController } from '../../../src/engine/core/StudioController';
import {
  createDefaultMaterial,
  createDefaultProject,
  type CameraProjection,
  type CameraState,
  type FillPolygonData,
  type StrokeData,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { LightManager } from '../../../src/engine/rendering/LightManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { ToolController } from '../../../src/engine/tools/ToolController';
import { LiveEngineExecutor } from '../../../src/engine/ai/LiveEngineExecutor';

const TEST_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const TEST_JPEG_DATA_URL =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';

interface LiveEngineHarness {
  engine: GuratEngine;
  history: CommandHistory;
  strokes: Map<string, StrokeData>;
  fills: Map<string, FillPolygonData>;
  stage: StageManager;
  guides: GuideManager;
  canvases: CanvasPlaneManager;
  lights: LightManager;
  cameraRig: CameraRig;
  events: EventBus<GuratEngineEvents>;
  exportImageSpy: ReturnType<typeof vi.spyOn>;
}

function createLiveEngineHarness(): LiveEngineHarness {
  const initialProject = createDefaultProject('proj-live-ai', 'Live AI Test');
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const canvases = new CanvasPlaneManager();
  const lights = new LightManager();
  const bookmarks = new BookmarkSequencer();
  const timeline = new TimelineManager();
  const studio = new StudioController(() => true, (tool) => tools.setTool(tool));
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
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial());
  const scene = new THREE.Scene();
  scene.add(strokesRoot, fillsRoot, studioRoot, overlaysRoot, mirrorGroup, gridHelper, shadowPlane);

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
      const geo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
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
      const geo = new THREE.PlaneGeometry(0.5, 0.5);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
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
    getStrokeWorldPositions: vi.fn((stroke: StrokeData) => stroke.points.map((p) => p.position)),
    restoreGuideSnapshot: vi.fn((snap: ReturnType<GuideManager['serialize']>) => {
      guides.hydrate(snap);
    }),
    collectExportableStudioMeshes: vi.fn(() => []),
    buildExportUnitComment: vi.fn(() => undefined),
    interruptBookmarksPlayback: vi.fn(),
  });

  const exportImageSpy = vi
    .spyOn(engine, 'exportImage')
    .mockImplementation((opts) => (opts.format === 'jpeg' ? TEST_JPEG_DATA_URL : TEST_PNG_DATA_URL));

  return {
    engine,
    history,
    strokes,
    fills,
    stage,
    guides,
    canvases,
    lights,
    cameraRig,
    events,
    exportImageSpy,
  };
}

describe('LiveEngineExecutor', () => {
  beforeEach(() => {
    brushRegistry.clearProjectBrushes();
  });

  it('commits run_studio_batch as exactly 1 Undo step and cleanly reverts/restores all native objects', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);
    const scenePatchSpy = vi.fn();
    const mutatedSpy = vi.fn();
    h.events.on('collabScenePatch', scenePatchSpy);
    h.events.on('mutated', mutatedSpy);

    const beforeUndoCount = h.history.getUndoCount();
    const res = await executor.execute('run_studio_batch', {
      label: 'AI Sketch Scene',
      steps: [
        {
          tool: 'manage_canvases_and_layers',
          args: {
            action: 'create_canvas',
            canvasId: 'canvas-main',
            name: 'Main Plane',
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
                  [1, 1, 0],
                  [2, 0, 0],
                ],
                color: '#ff3366',
                size: 0.08,
              },
            ],
          },
        },
        {
          tool: 'create_fill_regions',
          args: {
            fills: [
              {
                contour: [
                  [0, 0],
                  [1, 0],
                  [1, 1],
                  [0, 1],
                ],
                color: '#38bdf8',
                opacity: 0.8,
              },
            ],
          },
        },
        {
          tool: 'set_environment_and_lights',
          args: {
            backgroundColor: '#112233',
            toonShading: true,
            lightAction: 'add',
            lightId: 'lamp-key',
            lightKind: 'point',
            lightPosition: [2, 3, 2],
            lightColor: '#fff5d6',
            lightIntensity: 2.5,
          },
        },
      ],
    });

    expect(res.ok).toBe(true);
    expect(res.executionMode).toBe('live');
    expect(h.canvases.getCanvases()).toHaveLength(1);
    expect(h.canvases.getCanvases()[0].id).toBe('canvas-main');
    expect(h.strokes.size).toBe(1);
    expect(h.fills.size).toBe(1);
    expect(h.lights.getLights()).toHaveLength(1);
    expect(h.stage.getEnvironment().backgroundColor).toBe('#112233');
    expect(h.stage.getEnvironment().toonShading).toBe(true);
    expect(h.history.getUndoCount()).toBe(beforeUndoCount + 1);
    expect(scenePatchSpy).toHaveBeenCalled();
    expect(mutatedSpy).toHaveBeenCalled();

    h.engine.undo();
    expect(h.canvases.getCanvases()).toHaveLength(0);
    expect(h.strokes.size).toBe(0);
    expect(h.fills.size).toBe(0);
    expect(h.lights.getLights()).toHaveLength(0);
    expect(h.stage.getEnvironment().toonShading).toBe(false);
    expect(h.history.getUndoCount()).toBe(beforeUndoCount);

    h.engine.redo();
    expect(h.canvases.getCanvases()).toHaveLength(1);
    expect(h.strokes.size).toBe(1);
    expect(h.fills.size).toBe(1);
    expect(h.lights.getLights()).toHaveLength(1);
    expect(h.stage.getEnvironment().backgroundColor).toBe('#112233');
    expect(h.history.getUndoCount()).toBe(beforeUndoCount + 1);
  });

  it('captures viewport with cameraOverride clamped to <= 1024 and restores camera even when exportImage throws', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);
    const originalCamera: CameraState = {
      target: [1, 2, 3],
      azimuth: 0.75,
      polar: 1.1,
      distance: 12,
      fov: 42,
    };
    const originalProjection: CameraProjection = 'orthographic';
    h.cameraRig.setState(originalCamera);
    h.cameraRig.setProjection(originalProjection);

    const direct = h.engine.captureViewportForAi({
      maxWidth: 2048,
      format: 'png',
      cameraOverride: { azimuth: 2.0, distance: 6 },
      projectionOverride: 'perspective',
    });
    expect(direct.mimeType).toBe('image/png');
    expect(direct.dataUrl).toBe(TEST_PNG_DATA_URL);
    expect(h.exportImageSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxWidth: 1024, format: 'png' }),
    );
    expect(h.cameraRig.getState().azimuth).toBeCloseTo(originalCamera.azimuth, 5);
    expect(h.cameraRig.getState().distance).toBeCloseTo(originalCamera.distance, 5);
    expect(h.cameraRig.getState().target).toEqual(originalCamera.target);
    expect(h.cameraRig.getProjection()).toBe(originalProjection);

    const captured = await executor.execute('capture_viewport', {
      maxWidth: 640,
      mimeType: 'image/png',
      cameraOverride: { target: [0, 0, 0], azimuth: 0, polar: 1.2, distance: 8 },
    });
    expect(captured.ok).toBe(true);
    expect(captured.images).toHaveLength(1);
    expect(captured.images![0].mimeType).toBe('image/png');
    expect(captured.images![0].base64.length).toBeGreaterThan(10);
    expect(h.cameraRig.getState().azimuth).toBeCloseTo(originalCamera.azimuth, 5);
    expect(h.cameraRig.getProjection()).toBe(originalProjection);

    h.exportImageSpy.mockImplementationOnce(() => {
      expect(h.cameraRig.getState().azimuth).toBeCloseTo(1.9, 5);
      expect(h.cameraRig.getProjection()).toBe('perspective');
      throw new Error('WebGL context lost');
    });
    const failed = await executor.execute('capture_viewport', {
      maxWidth: 512,
      cameraOverride: { azimuth: 1.9, distance: 5 },
    });
    expect(failed.ok).toBe(false);
    expect(h.cameraRig.getState().azimuth).toBeCloseTo(originalCamera.azimuth, 5);
    expect(h.cameraRig.getState().distance).toBeCloseTo(originalCamera.distance, 5);
    expect(h.cameraRig.getProjection()).toBe(originalProjection);
  });

  it('blocks mutating tools with READ_ONLY_VIEWER while read-only tools still succeed', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);
    h.engine.setReadOnlyViewerMode(true);
    expect(h.engine.isReadOnlyViewerMode()).toBe(true);

    const blockedCalls: Array<[Parameters<LiveEngineExecutor['execute']>[0], unknown]> = [
      ['draw_strokes', { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] }],
      ['transform_objects', { ids: ['s-1'], translate: [1, 0, 0] }],
      ['undo_redo', { direction: 'undo', steps: 1 }],
      [
        'run_studio_batch',
        { steps: [{ tool: 'draw_strokes', args: { strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }] } }] },
      ],
    ];
    for (const [tool, args] of blockedCalls) {
      const res = await executor.execute(tool, args);
      expect(res.ok, tool).toBe(false);
      expect(res.errorCode, tool).toBe('READ_ONLY_VIEWER');
    }
    expect(h.strokes.size).toBe(0);
    expect(h.history.getUndoCount()).toBe(0);

    const directBlocked = h.engine.commitCompositeSnapshot(
      'blocked',
      h.engine.serializeProject(),
      h.engine.serializeProject(),
    );
    expect(directBlocked).toBe(false);
    expect(h.history.getUndoCount()).toBe(0);

    expect((await executor.execute('inspect_scene', {})).ok).toBe(true);
    expect((await executor.execute('list_brushes', { limit: 5 })).ok).toBe(true);
    expect((await executor.execute('capture_viewport', { maxWidth: 512 })).ok).toBe(true);
  });

  it('atomically rolls back run_studio_batch when step 2 fails validation', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const res = await executor.execute('run_studio_batch', {
      label: 'Bad Batch',
      steps: [
        {
          tool: 'manage_canvases_and_layers',
          args: { action: 'create_canvas', canvasId: 'should-not-exist', name: 'Ghost' },
        },
        {
          tool: 'draw_strokes',
          args: { strokes: [{ points: [[0, 0, 0]] }] },
        },
      ],
    });

    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('INVALID_ARGS');
    expect(h.canvases.getCanvases()).toHaveLength(0);
    expect(h.strokes.size).toBe(0);
    expect(h.history.getUndoCount()).toBe(0);
  });

  it('exports live artwork in png, svg, obj, glb, ora, and gurat formats', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    await executor.execute('draw_strokes', {
      strokes: [{ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], color: '#224488', size: 0.05 }],
    });

    const png = await executor.execute('export_artwork', { format: 'png', width: 800 });
    expect(png.ok).toBe(true);
    expect(png.data?.format).toBe('png');
    expect(png.images?.[0].mimeType).toBe('image/png');

    const svg = await executor.execute('export_artwork', { format: 'svg', width: 640, height: 480 });
    expect(svg.ok).toBe(true);
    expect(svg.data?.format).toBe('svg');
    expect(String(svg.data?.content)).toContain('<svg');

    const obj = await executor.execute('export_artwork', { format: 'obj' });
    expect(obj.ok).toBe(true);
    expect(obj.data?.format).toBe('obj');
    expect(typeof obj.data?.content).toBe('string');

    const glb = await executor.execute('export_artwork', { format: 'glb' });
    expect(glb.ok).toBe(true);
    expect(glb.data?.format).toBe('glb');
    expect(typeof glb.data?.base64).toBe('string');
    expect(Number(glb.data?.byteLength)).toBeGreaterThan(0);

    const ora = await executor.execute('export_artwork', { format: 'ora', width: 640, height: 480 });
    expect(ora.ok).toBe(true);
    expect(ora.data?.format).toBe('ora');
    expect(typeof ora.data?.base64).toBe('string');
    expect(Number(ora.data?.byteLength)).toBeGreaterThan(0);

    const gurat = await executor.execute('export_artwork', { format: 'gurat' });
    expect(gurat.ok).toBe(true);
    expect(gurat.data?.format).toBe('gurat');
    expect(String(gurat.data?.content)).toContain('"app":"gurat"');
  });

  it('updates live GuratEngine snapshot via configure_tool', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const res = await executor.execute('configure_tool', {
      studio: 'vector',
      brushId: 'technical-pen',
      color: '#ff6600',
      mirror: { enabled: true, axis: 'z' },
    });

    expect(res.ok).toBe(true);
    const snap = h.engine.getSnapshot();
    expect(snap.activeStudio).toBe('vector');
    expect(snap.brushId).toBe('technical-pen');
    expect(snap.material.color).toBe('#ff6600');
    expect(snap.mirror.enabled).toBe(true);
    expect(snap.mirror.axis).toBe('z');
  });

  it('executes native loft/revolve/bend guides and lists project custom brushes', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const strokeRes = await executor.execute('draw_strokes', {
      strokes: [
        { points: [[0, 0, 0], [0.5, 1, 0], [1, 0, 0]] },
        { points: [[0, 0, 1], [0.5, 1.2, 1], [1, 0, 1]] },
      ],
    });
    expect(strokeRes.ok).toBe(true);
    const strokeIds = strokeRes.diff?.createdIds ?? [];
    expect(strokeIds).toHaveLength(2);

    const loftRes = await executor.execute('manage_3d_guides', {
      action: 'loft',
      strokeIds,
    });
    expect(loftRes.ok).toBe(true);
    expect(h.guides.getGuides().some((g) => g.type === 'loft')).toBe(true);

    const brushRes = await executor.execute('create_custom_brush', {
      id: 'ai-neon-rib',
      name: 'AI Neon Ribbon',
      category: 'ink',
      builder: 'tube',
    });
    expect(brushRes.ok).toBe(true);

    const listRes = await executor.execute('list_brushes', { query: 'neon ribbon' });
    expect(listRes.ok).toBe(true);
    const brushes = listRes.data?.brushes as Array<{ id: string }>;
    expect(brushes.some((b) => b.id === 'ai-neon-rib')).toBe(true);

    const bendTarget = h.guides.getGuides().find((g) => g.type === 'loft')!;
    const bendRes = await executor.execute('manage_3d_guides', {
      action: 'bend',
      guideId: bendTarget.id,
      bendAngle: Math.PI / 6,
      bendAxis: 'x',
    });
    expect(bendRes.ok).toBe(true);

    const revolveRes = await executor.execute('manage_3d_guides', {
      action: 'revolve',
      strokeIds: [strokeIds[0]],
    });
    expect(revolveRes.ok).toBe(true);
    expect(h.guides.getGuides().some((g) => g.name.toLowerCase().includes('revolve'))).toBe(true);
  });

  it('commits mixed run_studio_batch with draw_strokes + loft as 1 Undo step and rolls back cleanly', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const bad = await executor.execute('run_studio_batch', {
      label: 'Mixed Bad',
      steps: [
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              { points: [[0, 0, 0], [1, 0.5, 0]] },
              { points: [[0, 0, 1], [1, 0.5, 1]] },
            ],
          },
        },
        {
          tool: 'manage_3d_guides',
          args: { action: 'revolve', strokeIds: ['missing-stroke'] },
        },
      ],
    });
    expect(bad.ok).toBe(false);
    expect(h.strokes.size).toBe(0);
    expect(h.history.getUndoCount()).toBe(0);

    const seed = await executor.execute('draw_strokes', {
      strokes: [
        { points: [[0, 0, 0], [0.5, 1, 0], [1, 0, 0]] },
        { points: [[0, 0, 1], [0.5, 1.2, 1], [1, 0, 1]] },
      ],
    });
    const seedIds = seed.diff?.createdIds ?? [];
    const undoBefore = h.history.getUndoCount();

    const good = await executor.execute('run_studio_batch', {
      label: 'Mixed Good',
      steps: [
        {
          tool: 'draw_strokes',
          args: { strokes: [{ points: [[2, 0, 0], [3, 0, 0]] }] },
        },
        {
          tool: 'manage_3d_guides',
          args: { action: 'loft', strokeIds: seedIds },
        },
      ],
    });
    expect(good.ok).toBe(true);
    expect(h.strokes.size).toBe(3);
    expect(h.guides.getGuides().some((g) => g.type === 'loft')).toBe(true);
    expect(h.history.getUndoCount()).toBe(undoBefore + 1);

    h.engine.undo();
    expect(h.strokes.size).toBe(2);
    expect(h.guides.getGuides()).toHaveLength(0);
  });

  it('renders comic panels live via renderPanel, supports jpeg/webp export, and runs undo_redo', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    expect((await executor.execute('manage_comic', { action: 'init' })).ok).toBe(true);
    const addedPanel = await executor.execute('manage_comic', {
      action: 'add_panel',
      pageId: 'page-1',
      panelId: 'panel-hero',
      frameIndex: 0,
    });
    expect(addedPanel.ok).toBe(true);

    const rendered = await executor.execute('manage_comic', {
      action: 'render_panel',
      pageId: 'page-1',
      panelId: 'panel-hero',
    });
    expect(rendered.ok).toBe(true);
    const proj = h.engine.serializeProject();
    const heroPanel = proj.comic?.pages[0].items.find((it) => it.id === 'panel-hero');
    expect(heroPanel?.kind === 'Panel' && heroPanel.image).toBe(TEST_PNG_DATA_URL);

    const jpeg = await executor.execute('export_artwork', { format: 'jpeg', width: 512 });
    expect(jpeg.ok).toBe(true);
    expect(jpeg.images?.[0].mimeType).toBe('image/jpeg');

    const webp = await executor.execute('export_artwork', { format: 'webp', width: 512 });
    expect(webp.ok).toBe(true);
    expect(webp.images?.[0].mimeType).toMatch(/^image\/(webp|png)$/);

    const undoRes = await executor.execute('undo_redo', { direction: 'undo', steps: 1 });
    expect(undoRes.ok).toBe(true);
    const redoRes = await executor.execute('undo_redo', { direction: 'redo', steps: 1 });
    expect(redoRes.ok).toBe(true);
  });

  it('preserves unused project customBrushes across subsequent composite mutations and undo/redo', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const created = await executor.execute('create_custom_brush', {
      id: 'ai-unused-ribbon',
      name: 'Unused Ribbon',
      category: 'ink',
      builder: 'tube',
    });
    expect(created.ok).toBe(true);

    const fillRes = await executor.execute('create_fill_regions', {
      fills: [
        {
          contour: [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
          ],
          color: '#10b981',
        },
      ],
    });
    expect(fillRes.ok).toBe(true);

    const drawRes = await executor.execute('draw_strokes', {
      strokes: [
        {
          points: [
            [0, 0, 0],
            [1, 0, 0],
          ],
        },
      ],
    });
    expect(drawRes.ok).toBe(true);

    const listAfter = await executor.execute('list_brushes', { query: 'unused ribbon' });
    expect(listAfter.ok).toBe(true);
    const brushesAfter = listAfter.data?.brushes as Array<{ id: string }>;
    expect(brushesAfter.some((b) => b.id === 'ai-unused-ribbon')).toBe(true);
    expect(
      h.engine.serializeProject().customBrushes?.some((b) => b.id === 'ai-unused-ribbon'),
    ).toBe(true);

    // Undo draw_strokes: unused brush still exists.
    h.engine.undo();
    expect(brushRegistry.getProjectBrushes().some((b) => b.id === 'ai-unused-ribbon')).toBe(true);

    // Undo create_fill_regions: unused brush still exists.
    h.engine.undo();
    expect(brushRegistry.getProjectBrushes().some((b) => b.id === 'ai-unused-ribbon')).toBe(true);

    // Undo create_custom_brush: unused brush is removed.
    h.engine.undo();
    expect(brushRegistry.getProjectBrushes().some((b) => b.id === 'ai-unused-ribbon')).toBe(false);

    // Redo create_custom_brush: unused brush is restored.
    h.engine.redo();
    expect(brushRegistry.getProjectBrushes().some((b) => b.id === 'ai-unused-ribbon')).toBe(true);
  });

  it('suppresses uncommitted events on mixed render_panel batch rollback and emits once against before on success', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    expect((await executor.execute('manage_comic', { action: 'init' })).ok).toBe(true);
    expect(
      (
        await executor.execute('manage_comic', {
          action: 'add_panel',
          pageId: 'page-1',
          panelId: 'panel-1',
          frameIndex: 0,
        })
      ).ok,
    ).toBe(true);

    const mutatedSpy = vi.fn();
    const scenePatchSpy = vi.fn();
    const strokeUpsertSpy = vi.fn();
    const strokeDeleteSpy = vi.fn();
    h.events.on('mutated', mutatedSpy);
    h.events.on('collabScenePatch', scenePatchSpy);
    h.events.on('collabStrokeUpsert', strokeUpsertSpy);
    h.events.on('collabStrokeDelete', strokeDeleteSpy);

    const undoBeforeRollback = h.history.getUndoCount();
    const rolledBack = await executor.execute('run_studio_batch', {
      label: 'Mixed Render Rollback',
      steps: [
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [1, 1, 0],
                ],
                color: '#ef4444',
              },
            ],
          },
        },
        {
          tool: 'manage_comic',
          args: {
            action: 'render_panel',
            pageId: 'page-1',
            panelId: 'panel-1',
          },
        },
        {
          tool: 'manage_3d_guides',
          args: {
            action: 'revolve',
            strokeIds: ['missing-stroke'],
          },
        },
      ],
    });
    expect(rolledBack.ok).toBe(false);
    expect(h.strokes.size).toBe(0);
    expect(h.history.getUndoCount()).toBe(undoBeforeRollback);
    expect(mutatedSpy).not.toHaveBeenCalled();
    expect(scenePatchSpy).not.toHaveBeenCalled();
    expect(strokeUpsertSpy).not.toHaveBeenCalled();
    expect(strokeDeleteSpy).not.toHaveBeenCalled();

    const succeeded = await executor.execute('run_studio_batch', {
      label: 'Mixed Render Success',
      steps: [
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [1, 1, 0],
                ],
                color: '#22c55e',
              },
            ],
          },
        },
        {
          tool: 'manage_comic',
          args: {
            action: 'render_panel',
            pageId: 'page-1',
            panelId: 'panel-1',
          },
        },
      ],
    });
    expect(succeeded.ok).toBe(true);
    expect(h.strokes.size).toBe(1);
    expect(h.history.getUndoCount()).toBe(undoBeforeRollback + 1);
    expect(mutatedSpy).toHaveBeenCalledTimes(1);
    expect(scenePatchSpy).toHaveBeenCalledTimes(1);
    expect(strokeUpsertSpy).toHaveBeenCalledTimes(1);
    expect(strokeDeleteSpy).not.toHaveBeenCalled();
  });

  it('merges live tool defaults across partial configure_tool steps in pure-headless run_studio_batch', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const cfg = await executor.execute('configure_tool', { color: '#ff0000' });
    expect(cfg.ok).toBe(true);

    const batch = await executor.execute('run_studio_batch', {
      label: 'Partial Configure Batch',
      steps: [
        {
          tool: 'configure_tool',
          args: { size: 0.2 },
        },
        {
          tool: 'draw_strokes',
          args: {
            strokes: [
              {
                points: [
                  [0, 0, 0],
                  [1, 0, 0],
                ],
              },
            ],
          },
        },
      ],
    });
    expect(batch.ok).toBe(true);
    expect(h.strokes.size).toBe(1);
    const createdStroke = Array.from(h.strokes.values())[0];
    expect(createdStroke.material.color).toBe('#ff0000');
    expect(createdStroke.size).toBeCloseTo(0.2, 5);
  });

  it('reports exact undoStepsPushed for configure_tool, mutating calls, batch, and undo_redo', async () => {
    const h = createLiveEngineHarness();
    const executor = new LiveEngineExecutor(h.engine);

    const cfg = await executor.execute('configure_tool', { color: '#00aa55' });
    expect(cfg.ok).toBe(true);
    expect(cfg.undoStepsPushed).toBe(0);

    const draw1 = await executor.execute('draw_strokes', {
      strokes: [{ points: [[0, 0, 0], [1, 0, 0]] }],
    });
    expect(draw1.ok).toBe(true);
    expect(draw1.undoStepsPushed).toBe(1);

    const batch = await executor.execute('run_studio_batch', {
      label: 'Two strokes batch',
      steps: [
        { tool: 'draw_strokes', args: { strokes: [{ points: [[0, 1, 0], [1, 1, 0]] }] } },
        { tool: 'draw_strokes', args: { strokes: [{ points: [[0, 2, 0], [1, 2, 0]] }] } },
      ],
    });
    expect(batch.ok).toBe(true);
    expect(batch.undoStepsPushed).toBe(1);

    const undoRes = await executor.execute('undo_redo', { direction: 'undo', steps: 1 });
    expect(undoRes.ok).toBe(true);
    expect(undoRes.undoStepsPushed).toBe(0);

    const redoRes = await executor.execute('undo_redo', { direction: 'redo', steps: 1 });
    expect(redoRes.ok).toBe(true);
    expect(redoRes.undoStepsPushed).toBe(0);

    const pushCountBeforeClear = h.history.getPushCount();
    h.history.clear();
    expect(h.history.getPushCount()).toBe(pushCountBeforeClear);
  });
});
