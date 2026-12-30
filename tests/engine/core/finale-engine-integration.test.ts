import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TimelineManager } from '../../../src/engine/animation/TimelineManager';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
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
  type SceneLightData,
  type StrokeData,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { LightManager } from '../../../src/engine/rendering/LightManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { ToolController } from '../../../src/engine/tools/ToolController';

function makeStroke(id: string, xOffset = 0, zOffset = 0): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId: 'technical-pen',
    size: 0.04,
    material: createDefaultMaterial(),
    points: [
      { position: [xOffset, 0, zOffset], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
      { position: [xOffset + 0.5, 0.5, zOffset], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0.5 },
      { position: [xOffset + 1, 0, zOffset], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 1 },
    ],
  };
}

function createRealHarness() {
  const domElement = document.createElement('canvas');
  const events = new EventBus<GuratEngineEvents>();
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const canvases = new CanvasPlaneManager();
  const lights = new LightManager();
  const bookmarks = new BookmarkSequencer();
  const strokes = new Map<string, StrokeData>();
  const fills = new Map<string, FillPolygonData>();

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

  const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
  camera.position.set(5, 3, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  let cameraState = {
    target: [0, 0, 0] as [number, number, number],
    azimuth: Math.PI / 4,
    polar: Math.PI / 3,
    distance: 10,
    fov: 37.8493,
  };

  const cameraRig = {
    camera,
    getTarget: () => new THREE.Vector3(...cameraState.target),
    getState: () => ({
      ...cameraState,
      target: [...cameraState.target] as [number, number, number],
    }),
    setState: (next: typeof cameraState) => {
      cameraState = {
        ...next,
        target: [...next.target] as [number, number, number],
      };
    },
    getFocalLengthMm: () => 35,
    update: vi.fn(),
  };

  const postProcessing = {
    setConfig: vi.fn(),
    resize: vi.fn(),
    render: vi.fn(),
    dispose: vi.fn(),
  };

  const keyLight = new THREE.DirectionalLight();
  const hemiLight = new THREE.HemisphereLight();
  const fillLight = new THREE.DirectionalLight();
  const rimLight = new THREE.DirectionalLight();
  const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial());
  const gridHelper = new THREE.GridHelper(10, 10);
  const mirrorGroup = new THREE.Group();
  const overlaysRoot = new THREE.Group();
  const liquifyCursorGeo = new THREE.SphereGeometry(1, 12, 8);
  const liquifyCursorMat = new THREE.MeshBasicMaterial({ wireframe: true });
  const liquifyCursorMesh = new THREE.Mesh(liquifyCursorGeo, liquifyCursorMat);
  liquifyCursorMesh.visible = false;
  overlaysRoot.add(liquifyCursorMesh);

  const transformControls = {
    enabled: false,
    dragging: false,
    object: undefined as THREE.Object3D | undefined,
    setMode: vi.fn(),
    reset: vi.fn(),
    pointerUp: vi.fn(),
    detach: vi.fn(),
    attach: vi.fn(),
    removeEventListener: vi.fn(),
    dispose: vi.fn(),
  };

  const raw = Object.create(GuratEngine.prototype) as Record<string, unknown>;
  Object.assign(raw, {
    disposed: false,
    events,
    container: document.createElement('div'),
    scene: new THREE.Scene(),
    renderer: {
      domElement,
      shadowMap: { enabled: true },
      dispose: vi.fn(),
      getSize: (t: THREE.Vector2) => t.set(640, 360),
      setSize: vi.fn(),
      getPixelRatio: () => 1,
      setPixelRatio: vi.fn(),
      getClearColor: (t: THREE.Color) => t.set(0xffffff),
      getClearAlpha: () => 1,
      setClearColor: vi.fn(),
      render: vi.fn(),
    },
    cameraRig,
    postProcessing,
    bookmarks,
    history,
    stage,
    guides,
    canvases,
    lights,
    tools,
    stabilizer: { getLevel: () => 0.25 },
    materialFactory: { setToonEnabled: vi.fn(), dispose: vi.fn() },
    textureFactory: { dispose: vi.fn() },
    input: {
      getNavigationMode: () => 'mouse',
      isTouchOrbitMode: () => false,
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
    strokeMeshes: new Map(),
    fillsRoot: new THREE.Group(),
    fills,
    fillMeshes: new Map(),
    overlaysRoot,
    primaryPreviewBuffer: { dispose: vi.fn(), reset: vi.fn() },
    mirrorPreviewBuffer: { dispose: vi.fn(), reset: vi.fn() },
    primaryPreviewMesh: new THREE.Mesh(),
    mirrorPreviewMesh: new THREE.Mesh(),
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
    liquifyCursorMesh,
    liquifyCursorGeo,
    liquifyCursorMat,
    gizmoProxy: new THREE.Object3D(),
    transformControls,
    transformControlsHelper: new THREE.Object3D(),
    onGizmoDraggingChanged: vi.fn(),
    onGizmoObjectChange: vi.fn(),
    onWindowBlur: vi.fn(),
    onCanvasPointerCancel: vi.fn(),
    onLiquifyPointerMove: vi.fn(),
    onLiquifyPointerLeave: vi.fn(),
    projectId: 'proj-finale',
    projectName: 'Finale Test',
    brushId: 'technical-pen',
    brushSize: 0.04,
    brushOpacity: 1,
    pressureEnabled: true,
    material: createDefaultMaterial(),
    isDrawingGuide: false,
    selectedGuideId: null,
    selectedCanvasId: null,
    selectedLightId: null,
    liquifyMode: 'push',
    liquifyRadius: 0.75,
    liquifyStrength: 0.55,
    liquifyActive: false,
    liquifyLastPoint: null,
    liquifyPlaneAnchor: new THREE.Vector3(),
    liquifyPlaneNormal: new THREE.Vector3(0, 0, 1),
    hadTransientBookmarkEnv: false,
    hadTransientBookmarkHinges: false,
    videoRecordingActive: false,
    transformMode: 'move',
    showGizmo: false,
    stylusDetected: false,
    strokeIdSeq: 1,
    fillIdSeq: 1,
    joystickActive: false,
    joystickMoveAccum: [0, 0, 0],
    joystickRotateAccum: [0, 0, 0],
    joystickScaleAccum: 1,
    activeGuideTransform: null,
    activeCanvasTransform: null,
    activeLightTransform: null,
    gizmoDragging: false,
    gizmoDragStartPos: new THREE.Vector3(),
    gizmoDragStartQuat: new THREE.Quaternion(),
    gizmoDragStartScale: new THREE.Vector3(1, 1, 1),
    gizmoDragGuideStart: null,
    gizmoDragCanvasStart: null,
    gizmoDragLightStart: null,
    resizeObserver: null,
    rafId: null,
    captureThumbnailWithWidth: vi.fn(() => 'data:image/jpeg;base64,thumb'),
  });

  return {
    engine: raw as unknown as GuratEngine,
    raw,
    events,
    history,
    stage,
    guides,
    canvases,
    lights,
    bookmarks,
    tools,
    strokes,
    fills,
    camera,
    cameraRig,
    postProcessing,
    overlaysRoot,
    liquifyCursorMesh,
    gridHelper,
    mirrorGroup,
  };
}

describe('GuratEngine Finale Wave 2B + Phase 3 integration', () => {
  it('includes all Wave 2B + Phase 3 fields in createDefaultEngineSnapshot()', () => {
    const snap = createDefaultEngineSnapshot();
    expect(snap.lights).toEqual([]);
    expect(snap.selectedLightId).toBeNull();
    expect(snap.liquifyMode).toBe('push');
    expect(snap.liquifyRadius).toBeCloseTo(0.75, 4);
    expect(snap.liquifyStrength).toBeCloseTo(0.55, 4);
    expect(snap.environment.dofEnabled).toBe(false);
    expect(snap.environment.pixelateEnabled).toBe(false);
  });

  it('exposes all Wave 2B + Phase 3 facade methods on GuratEngine.prototype', () => {
    const proto = GuratEngine.prototype as unknown as Record<string, unknown>;
    const requiredMethods = [
      'createLoftFromSelectedStrokes',
      'setGuideLoftTension',
      'bendGuide',
      'revolveSelectedStroke',
      'importReferenceImage',
      'importReferenceModel',
      'setReferenceGuideOpacity',
      'setLiquifyMode',
      'setLiquifyRadius',
      'setLiquifyStrength',
      'addSceneLight',
      'updateSceneLight',
      'deleteSceneLight',
      'selectLight',
      'setCanvasHingePreset',
      'setCanvasHingeAngle',
      'flipSelected',
      'recordVideo',
    ];
    for (const name of requiredMethods) {
      expect(typeof proto[name], `missing method ${name}`).toBe('function');
    }
  });

  it('persists and hydrates SceneLightData via LightManager and cleans up on dispose()', () => {
    const h = createRealHarness();
    const added = h.engine.addSceneLight('spot');
    expect(added.kind).toBe('spot');
    expect(h.engine.getSnapshot().lights).toHaveLength(1);
    expect(h.engine.getSnapshot().selectedLightId).toBe(added.id);

    const serialized = h.engine.serializeProject();
    expect(serialized.lights).toHaveLength(1);
    expect(serialized.lights[0].id).toBe(added.id);

    // Undo/redo addSceneLight
    h.engine.undo();
    expect(h.lights.getLights()).toHaveLength(0);
    h.engine.redo();
    expect(h.lights.getLights()).toHaveLength(1);

    // Update & delete with undo/redo
    h.engine.updateSceneLight(added.id, { intensity: 7, color: '#ff8800' });
    expect(h.lights.getLight(added.id)?.intensity).toBe(7);
    h.engine.undo();
    expect(h.lights.getLight(added.id)?.intensity).toBe(added.intensity);

    // Hydrate clears selectedLightId and restores lights from payload
    const nextProject = createDefaultProject('hydrated');
    const spot: SceneLightData = {
      id: 'light-42',
      name: 'Hero Spot',
      kind: 'spot',
      visible: true,
      position: [1, 4, 2],
      target: [0, 0, 0],
      color: '#ffd27d',
      intensity: 5,
      distance: 12,
      castGroundPool: true,
    };
    nextProject.lights = [spot];
    h.engine.hydrateProject(nextProject);
    expect(h.engine.getSnapshot().selectedLightId).toBeNull();
    expect(h.engine.getSnapshot().lights).toEqual([spot]);

    h.engine.selectLight('light-42');
    expect(h.engine.getSnapshot().selectedLightId).toBe('light-42');
    h.engine.deleteSceneLight('light-42');
    expect(h.engine.getSnapshot().lights).toHaveLength(0);
    expect(h.engine.getSnapshot().selectedLightId).toBeNull();
    h.engine.undo();
    expect(h.engine.getSnapshot().lights).toHaveLength(1);

    const lightDisposeSpy = vi.spyOn(h.lights, 'dispose');
    const geoDisposeSpy = vi.spyOn(h.raw.liquifyCursorGeo as THREE.BufferGeometry, 'dispose');
    const matDisposeSpy = vi.spyOn(h.raw.liquifyCursorMat as THREE.Material, 'dispose');
    h.engine.dispose();
    expect(lightDisposeSpy).toHaveBeenCalledTimes(1);
    expect(geoDisposeSpy).toHaveBeenCalledTimes(1);
    expect(matDisposeSpy).toHaveBeenCalledTimes(1);
  });

  it('passes camera.matrixWorld right/up vectors to flipSelected and emits toast events', () => {
    const h = createRealHarness();
    const toasts: string[] = [];
    h.events.on('toast', ({ message }) => toasts.push(message));

    const s1 = makeStroke('stroke-1', 0, 0);
    const s2 = makeStroke('stroke-2', 0, 1);
    h.strokes.set(s1.id, s1);
    h.strokes.set(s2.id, s2);
    h.tools.setSelection([s1.id, s2.id]);

    const flipSpy = vi.spyOn(h.tools, 'flipSelected');
    h.engine.flipSelected('x');
    const expectedRight = new THREE.Vector3()
      .setFromMatrixColumn(h.camera.matrixWorld, 0)
      .normalize();
    const expectedUp = new THREE.Vector3()
      .setFromMatrixColumn(h.camera.matrixWorld, 1)
      .normalize();

    expect(flipSpy).toHaveBeenCalledTimes(1);
    const [axis, rightVec, upVec] = flipSpy.mock.calls[0];
    expect(axis).toBe('x');
    expect(rightVec?.[0]).toBeCloseTo(expectedRight.x, 5);
    expect(rightVec?.[1]).toBeCloseTo(expectedRight.y, 5);
    expect(rightVec?.[2]).toBeCloseTo(expectedRight.z, 5);
    expect(upVec?.[0]).toBeCloseTo(expectedUp.x, 5);
    expect(upVec?.[1]).toBeCloseTo(expectedUp.y, 5);
    expect(upVec?.[2]).toBeCloseTo(expectedUp.z, 5);

    h.engine.copySelected();
    h.engine.duplicateSelected();
    h.engine.pasteClipboard();

    expect(toasts.length).toBeGreaterThanOrEqual(4);
    expect(toasts.some((m) => m.includes('copied'))).toBe(true);
    expect(toasts.some((m) => m.includes('duplicated'))).toBe(true);
    expect(toasts.some((m) => m.includes('pasted'))).toBe(true);
  });

  it('creates undoable loft, bend, and revolve guides and enforces Active Drawing Surface rule', () => {
    const h = createRealHarness();
    const toasts: string[] = [];
    h.events.on('toast', ({ message }) => toasts.push(message));

    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));
    expect(h.canvases.getActiveCanvasId()).toBe(canvas.id);

    const s1 = makeStroke('s-1', 0, 0);
    const s2 = makeStroke('s-2', 0, 1.5);
    h.strokes.set(s1.id, s1);
    h.strokes.set(s2.id, s2);
    h.tools.setSelection([s1.id, s2.id]);

    expect(h.engine.createLoftFromSelectedStrokes(0.6)).toBe(true);
    expect(h.canvases.getActiveCanvasId()).toBeNull();
    const loftGuide = h.guides.getGuides().find((g) => g.type === 'loft');
    expect(loftGuide).toBeDefined();
    expect(toasts).toContain('Loft guide created');

    h.engine.setGuideLoftTension(loftGuide!.id, 0.9);
    expect(h.guides.getGuide(loftGuide!.id)?.loftTension).toBeCloseTo(0.9, 4);
    h.engine.undo();
    expect(h.guides.getGuide(loftGuide!.id)?.loftTension).toBeCloseTo(0.6, 4);
    h.engine.undo();
    expect(h.guides.getGuides()).toHaveLength(0);
    expect(h.canvases.getActiveCanvasId()).toBe(canvas.id);

    // Revolve 1 selected stroke
    h.tools.setSelection([s1.id]);
    expect(h.engine.revolveSelectedStroke(24)).toBe(true);
    expect(h.guides.getGuides()).toHaveLength(1);
    expect(h.canvases.getActiveCanvasId()).toBeNull();
    expect(toasts).toContain('Revolve guide created');

    // Bend primitive plane guide
    h.engine.addPrimitiveGuide('plane');
    const planeGuide = h.guides.getGuides().find((g) => g.type === 'primitive');
    expect(planeGuide).toBeDefined();
    h.engine.bendGuide(planeGuide!.id, Math.PI / 4, 'y');
    expect(h.guides.getGuide(planeGuide!.id)?.type).toBe('bent');
    expect(h.guides.getGuide(planeGuide!.id)?.bendAngle).toBeCloseTo(Math.PI / 4, 4);
    h.engine.undo();
    expect(h.guides.getGuide(planeGuide!.id)?.type).toBe('primitive');
  });

  it('clamps liquify settings, scales brush cursor, and hides cursor / finalizes session on tool switch', () => {
    const h = createRealHarness();
    h.engine.setTool('liquify');
    h.engine.setLiquifyMode('comb');
    h.engine.setLiquifyRadius(99);
    h.engine.setLiquifyStrength(0.001);

    const snap = h.engine.getSnapshot();
    expect(snap.liquifyMode).toBe('comb');
    expect(snap.liquifyRadius).toBe(3.0);
    expect(snap.liquifyStrength).toBe(0.05);
    expect(h.liquifyCursorMesh.scale.x).toBe(3.0);

    // Simulate active drag session then switch tool
    h.liquifyCursorMesh.visible = true;
    h.raw.liquifyActive = true;
    h.tools.beginLiquifySession();
    const commitSpy = vi.spyOn(h.tools, 'commitLiquifySession');

    h.engine.setTool('draw');
    expect(commitSpy).toHaveBeenCalledTimes(1);
    expect(h.raw.liquifyActive).toBe(false);
    expect(h.liquifyCursorMesh.visible).toBe(false);
  });

  it('wires hinged canvas presets/angles with undo and bookmark hinge snapshot forwarding', () => {
    const h = createRealHarness();
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));

    h.engine.setCanvasHingePreset(canvas.id, 'left');
    expect(h.canvases.getCanvas(canvas.id)?.hinge?.enabled).toBe(true);

    h.engine.setCanvasHingeAngle(canvas.id, Math.PI / 3);
    expect(h.canvases.getCanvas(canvas.id)?.hinge?.angle).toBeCloseTo(Math.PI / 3, 4);

    h.engine.captureBookmark('Open Door', true);
    const bm = h.bookmarks.getBookmarks()[0];
    expect(bm.hingeAngles?.[canvas.id]).toBeCloseTo(Math.PI / 3, 4);

    h.engine.undo();
    expect(h.canvases.getCanvas(canvas.id)?.hinge?.angle).toBeCloseTo(0, 4);

    const flySpy = vi.spyOn(h.bookmarks, 'flyToBookmark');
    h.engine.flyToBookmark(bm.id);
    expect(flySpy).toHaveBeenCalledWith(
      bm.id,
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ [canvas.id]: 0 }),
    );
  });

  it('forwards Airbreath DoF and Pixelation settings to PostProcessingPipeline', () => {
    const h = createRealHarness();
    h.engine.updateEnvironment({
      dofEnabled: true,
      dofFocus: 8.5,
      dofAperture: 0.012,
      pixelateEnabled: true,
      pixelateSize: 6,
    });
    expect(h.postProcessing.setConfig).toHaveBeenCalledWith(
      expect.objectContaining({
        dofEnabled: true,
        dofFocus: 8.5,
        dofAperture: 0.012,
        pixelateEnabled: true,
        pixelateSize: 6,
      }),
    );
  });

  it('drives turntable recordVideo, hides light/overlay objects, suppresses Context Fade, and restores state', async () => {
    const h = createRealHarness();
    const light = h.engine.addSceneLight('point');
    const lightOverlays = h.lights.getOverlayObjects();
    expect(lightOverlays.length).toBeGreaterThan(0);

    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['abc'], { type: 'video/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    const syncSpy = vi.spyOn(h.raw as { syncArtworkRenderStates: (v: boolean) => void }, 'syncArtworkRenderStates');
    let sawHiddenLightOverlay = false;
    h.postProcessing.render.mockImplementation(() => {
      if (lightOverlays.every((o) => !o.visible) && !h.overlaysRoot.visible) {
        sawHiddenLightOverlay = true;
      }
    });

    const initialAzimuth = h.cameraRig.getState().azimuth;
    try {
      const blob = await h.engine.recordVideo({ mode: 'turntable', fps: 10, durationSec: 0.2 });
      expect(blob.size).toBeGreaterThan(0);
      expect(sawHiddenLightOverlay).toBe(true);
      expect(syncSpy).toHaveBeenCalledWith(true);
      expect(lightOverlays.every((o) => o.visible)).toBe(true);
      expect(h.overlaysRoot.visible).toBe(true);
      expect(h.cameraRig.getState().azimuth).toBeCloseTo(initialAzimuth, 5);
      expect(h.raw.videoRecordingActive).toBe(false);
      expect(h.lights.getLight(light.id)).toBeDefined();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('drives sequence recordVideo with transient lighting and hinge angles while keeping Context Fade suppressed', async () => {
    const h = createRealHarness();
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));
    h.engine.setCanvasHingePreset(canvas.id, 'left');
    h.engine.setCanvasHingeAngle(canvas.id, 0);
    h.engine.captureBookmark('Closed', true);

    h.cameraRig.setState({
      target: [0, 0, 0],
      azimuth: 1.2,
      polar: Math.PI / 3,
      distance: 9,
      fov: 37.8493,
    });
    h.engine.setCanvasHingeAngle(canvas.id, Math.PI / 2);
    h.engine.updateEnvironment({ backgroundColor: '#111827' });
    h.engine.captureBookmark('Open', true);
    h.bookmarks.updateBookmark(h.bookmarks.getBookmarks()[1].id, { transitionMs: 120 });

    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['seq'], { type: 'video/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    const syncSpy = vi.spyOn(
      h.raw as { syncArtworkRenderStates: (v: boolean) => void },
      'syncArtworkRenderStates',
    );
    const hingeSpy = vi.spyOn(h.canvases, 'applyTransientHingeAngles');
    const savedAzimuth = h.cameraRig.getState().azimuth;

    try {
      const blob = await h.engine.recordVideo({ mode: 'sequence', fps: 20, durationSec: 0.3 });
      expect(blob.size).toBeGreaterThan(0);
      expect(hingeSpy).toHaveBeenCalled();
      expect(syncSpy).toHaveBeenCalledWith(true);
      // Camera and overlays restored cleanly in finally.
      expect(h.cameraRig.getState().azimuth).toBeCloseTo(savedAzimuth, 5);
      expect(h.overlaysRoot.visible).toBe(true);
      expect(h.raw.videoRecordingActive).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('cancels active liquify session and hides cursor on pointercancel and blur', () => {
    const h = createRealHarness();
    const s = makeStroke('liq-1', 0, 0);
    h.strokes.set(s.id, s);
    h.engine.setTool('liquify');

    const cancelSpy = vi.spyOn(h.tools, 'cancelLiquifySession');
    h.raw.liquifyActive = true;
    h.raw.liquifyLastPoint = [0, 0, 0];
    h.liquifyCursorMesh.visible = true;
    h.tools.beginLiquifySession();

    (h.raw.handleCanvasPointerCancel as () => void).call(h.engine);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(h.raw.liquifyActive).toBe(false);
    expect(h.liquifyCursorMesh.visible).toBe(false);

    h.raw.liquifyActive = true;
    h.raw.liquifyLastPoint = [0, 0, 0];
    h.liquifyCursorMesh.visible = true;
    h.tools.beginLiquifySession();

    (h.raw.handleWindowBlur as () => void).call(h.engine);
    expect(cancelSpy).toHaveBeenCalledTimes(2);
    expect(h.raw.liquifyActive).toBe(false);
    expect(h.liquifyCursorMesh.visible).toBe(false);
  });

  it('moves selected light via joystick transform with undo/redo', () => {
    const h = createRealHarness();
    const light = h.engine.addSceneLight('point');
    const beforePos = [...light.position] as [number, number, number];

    h.engine.beginJoystickTransform();
    h.engine.applyJoystickTransform(1.5, 0, 0);
    h.engine.endJoystickTransform();

    const afterPos = h.lights.getLight(light.id)!.position;
    expect(
      Math.hypot(
        afterPos[0] - beforePos[0],
        afterPos[1] - beforePos[1],
        afterPos[2] - beforePos[2],
      ),
    ).toBeCloseTo(1.5, 4);

    h.engine.undo();
    const undonePos = h.lights.getLight(light.id)!.position;
    expect(undonePos[0]).toBeCloseTo(beforePos[0], 4);
    expect(undonePos[1]).toBeCloseTo(beforePos[1], 4);
    expect(undonePos[2]).toBeCloseTo(beforePos[2], 4);

    h.engine.redo();
    const redonePos = h.lights.getLight(light.id)!.position;
    expect(redonePos[0]).toBeCloseTo(afterPos[0], 4);
  });

  it('guards concurrent recordVideo calls and restores state if prepareRecording throws', async () => {
    const h = createRealHarness();
    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    let activeRecorder: { finish: () => void } | null = null;
    class DeferredMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor() {
        activeRecorder = {
          finish: () => {
            this.state = 'inactive';
            this.ondataavailable?.({ data: new Blob(['ok'], { type: 'video/webm' }) });
            this.onstop?.();
          },
        };
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', DeferredMediaRecorder);

    try {
      const firstPromise = h.engine.recordVideo({ mode: 'turntable', fps: 10, durationSec: 0.2 });
      expect(h.raw.videoRecordingActive).toBe(true);
      await expect(
        h.engine.recordVideo({ mode: 'turntable', fps: 10, durationSec: 0.2 }),
      ).rejects.toThrow(/already in progress/i);
      expect(h.raw.videoRecordingActive).toBe(true);
      expect(h.overlaysRoot.visible).toBe(false);

      activeRecorder!.finish();
      const blob = await firstPromise;
      expect(blob.size).toBeGreaterThan(0);
      expect(h.raw.videoRecordingActive).toBe(false);
      expect(h.overlaysRoot.visible).toBe(true);

      // Early rejection before prepareRecording must also reset videoRecordingActive.
      await expect(
        h.engine.recordVideo({ mode: 'sequence', fps: 10, durationSec: 0.2 }),
      ).rejects.toThrow(/at least 2/i);
      expect(h.raw.videoRecordingActive).toBe(false);

      // Error thrown inside prepareRecording before returning restoreState must restore overlays and flag.
      const syncSpy = vi
        .spyOn(h.raw as { syncArtworkRenderStates: (v: boolean) => void }, 'syncArtworkRenderStates')
        .mockImplementationOnce(() => {
          throw new Error('prepare boom');
        });
      await expect(
        h.engine.recordVideo({ mode: 'turntable', fps: 10, durationSec: 0.2 }),
      ).rejects.toThrow('prepare boom');
      expect(syncSpy).toHaveBeenCalledWith(true);
      expect(h.overlaysRoot.visible).toBe(true);
      expect(h.raw.videoRecordingActive).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('exits recordVideo restore callback safely when engine is disposed mid-recording', async () => {
    const h = createRealHarness();
    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    let activeRecorder: { finish: () => void } | null = null;
    class DeferredMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor() {
        activeRecorder = {
          finish: () => {
            this.state = 'inactive';
            this.ondataavailable?.({ data: new Blob(['done'], { type: 'video/webm' }) });
            this.onstop?.();
          },
        };
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', DeferredMediaRecorder);

    const applyHingesSpy = vi.spyOn(h.canvases, 'applyTransientHingeAngles');
    const syncSpy = vi.spyOn(
      h.raw as { syncArtworkRenderStates: (v: boolean) => void },
      'syncArtworkRenderStates',
    );
    const overlaySpy = vi.spyOn(
      h.raw as { updateSelectionOverlay: () => void },
      'updateSelectionOverlay',
    );
    const setCameraSpy = vi.spyOn(h.cameraRig, 'setState');

    try {
      const promise = h.engine.recordVideo({ mode: 'turntable', fps: 10, durationSec: 0.2 });
      expect(h.raw.videoRecordingActive).toBe(true);

      h.engine.dispose();
      applyHingesSpy.mockClear();
      syncSpy.mockClear();
      overlaySpy.mockClear();
      setCameraSpy.mockClear();
      h.postProcessing.render.mockClear();

      activeRecorder!.finish();
      const blob = await promise;
      expect(blob.size).toBeGreaterThan(0);
      expect(h.raw.videoRecordingActive).toBe(false);
      expect(setCameraSpy).not.toHaveBeenCalled();
      expect(applyHingesSpy).not.toHaveBeenCalled();
      expect(syncSpy).not.toHaveBeenCalled();
      expect(overlaySpy).not.toHaveBeenCalled();
      expect(h.postProcessing.render).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('maintains mutually exclusive selection across addSceneLight and updateSceneLight undo/redo', () => {
    const h = createRealHarness();
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));
    h.raw.selectedCanvasId = canvas.id;
    h.raw.selectedGuideId = null;
    h.tools.clearSelection();

    const added = h.engine.addSceneLight('point');
    expect(h.raw.selectedLightId).toBe(added.id);
    expect(h.raw.selectedCanvasId).toBeNull();
    expect(h.raw.selectedGuideId).toBeNull();
    expect(h.tools.getSelection()).toEqual([]);
    expect(h.tools.getSelectedFillIds()).toEqual([]);

    h.engine.undo();
    expect(h.raw.selectedLightId).toBeNull();
    expect(h.raw.selectedCanvasId).toBe(canvas.id);

    h.engine.redo();
    expect(h.raw.selectedLightId).toBe(added.id);
    expect(h.raw.selectedCanvasId).toBeNull();

    // Test stroke + fill selection restoration on addSceneLight undo/redo
    h.engine.selectLight(null);
    h.raw.selectedCanvasId = null;
    const stroke = makeStroke('sel-s1', 0, 0);
    const fill: FillPolygonData = {
      id: 'sel-f1',
      groupId: 'group-1',
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, 0],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      material: createDefaultMaterial(),
    };
    h.strokes.set(stroke.id, stroke);
    h.fills.set(fill.id, fill);
    h.tools.setSelection([stroke.id]);
    h.tools.setSelectedFills([fill.id]);

    const spot = h.engine.addSceneLight('spot');
    expect(h.raw.selectedLightId).toBe(spot.id);
    expect(h.tools.getSelection()).toEqual([]);
    expect(h.tools.getSelectedFillIds()).toEqual([]);

    h.engine.undo();
    expect(h.raw.selectedLightId).toBeNull();
    expect(h.tools.getSelection()).toEqual([stroke.id]);
    expect(h.tools.getSelectedFillIds()).toEqual([fill.id]);

    h.engine.redo();
    expect(h.raw.selectedLightId).toBe(spot.id);
    expect(h.tools.getSelection()).toEqual([]);
    expect(h.tools.getSelectedFillIds()).toEqual([]);

    // updateSceneLight undo/redo must clear any stray non-light selection when a light is selected.
    h.engine.updateSceneLight(spot.id, { intensity: 9 });
    h.raw.selectedCanvasId = canvas.id;
    h.raw.selectedGuideId = 'stray-guide';
    h.tools.setSelection([stroke.id]);

    h.engine.undo();
    expect(h.raw.selectedLightId).toBe(spot.id);
    expect(h.raw.selectedCanvasId).toBeNull();
    expect(h.raw.selectedGuideId).toBeNull();
    expect(h.tools.getSelection()).toEqual([]);
    expect(h.tools.getSelectedFillIds()).toEqual([]);
  });

  it('interrupts bookmark playback and clears transient hinges on manual hinge edits and empty bookmark update', () => {
    const h = createRealHarness();
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));

    const interruptSpy = vi.spyOn(h.bookmarks, 'interrupt');
    const clearTransientSpy = vi.spyOn(h.bookmarks, 'clearTransientHingeAngles');
    const applyTransientSpy = vi.spyOn(h.canvases, 'applyTransientHingeAngles');

    h.raw.hadTransientBookmarkHinges = true;
    h.engine.setCanvasHingePreset(canvas.id, 'left');
    expect(interruptSpy).toHaveBeenCalledTimes(1);
    expect(clearTransientSpy).toHaveBeenCalledTimes(1);
    expect(applyTransientSpy).toHaveBeenCalledWith(null);
    expect(h.raw.hadTransientBookmarkHinges).toBe(false);

    interruptSpy.mockClear();
    clearTransientSpy.mockClear();
    applyTransientSpy.mockClear();

    h.raw.hadTransientBookmarkHinges = true;
    h.engine.setCanvasHingeAngle(canvas.id, Math.PI / 4);
    expect(interruptSpy).toHaveBeenCalledTimes(1);
    expect(clearTransientSpy).toHaveBeenCalledTimes(1);
    expect(applyTransientSpy).toHaveBeenCalledWith(null);
    expect(h.raw.hadTransientBookmarkHinges).toBe(false);

    // updateBookmarkToCurrentView clears stale hingeAngles when no hinged canvases remain.
    h.engine.captureBookmark('Hinged', false);
    const bm = h.bookmarks.getBookmarks()[0];
    expect(bm.hingeAngles?.[canvas.id]).toBeCloseTo(Math.PI / 4, 4);

    h.canvases.deleteCanvas(canvas.id);
    h.engine.updateBookmarkToCurrentView(bm.id);
    expect(h.bookmarks.getBookmark(bm.id)?.hingeAngles).toBeUndefined();
  });

  it('raycasts floating world-space fill polygon meshes in resolveLiquifyCursorPoint and picks closest hit', () => {
    const h = createRealHarness();
    h.camera.position.set(0, 0, 5);
    h.camera.lookAt(0, 0, 0);
    h.camera.updateMatrixWorld(true);

    const canvasEl = (h.raw.renderer as { domElement: HTMLCanvasElement }).domElement;
    canvasEl.getBoundingClientRect = () =>
      ({
        left: 0,
        top: 0,
        width: 640,
        height: 360,
        right: 640,
        bottom: 360,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;

    const fill: FillPolygonData = {
      id: 'fill-float',
      groupId: 'group-1',
      guideId: null,
      canvasId: null,
      canvasLayerId: null,
      planeOrigin: [0, 0, 2],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      material: createDefaultMaterial(),
    };
    const fillGeo = new THREE.PlaneGeometry(2, 2);
    const fillMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.position.set(0, 0, 2);
    (h.raw.fillsRoot as THREE.Group).add(fillMesh);
    h.fills.set(fill.id, fill);
    (h.raw.fillMeshes as Map<string, THREE.Mesh>).set(fill.id, fillMesh);

    const resolveCursor = h.raw.resolveLiquifyCursorPoint as (
      x: number,
      y: number,
      useLocked: boolean,
    ) => [number, number, number] | null;

    const fillOnlyHit = resolveCursor.call(h.engine, 320, 180, false);
    expect(fillOnlyHit).not.toBeNull();
    expect(fillOnlyHit![2]).toBeCloseTo(2, 3);

    // Add a stroke closer than the fill (z = 3) -> stroke wins.
    const stroke = makeStroke('liq-stroke', 0, 3);
    const strokeGeo = new THREE.PlaneGeometry(2, 2);
    const strokeMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const strokeMesh = new THREE.Mesh(strokeGeo, strokeMat);
    strokeMesh.position.set(0, 0, 3);
    strokeMesh.updateMatrixWorld(true);
    (h.raw.strokesRoot as THREE.Group).add(strokeMesh);
    h.strokes.set(stroke.id, stroke);
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(stroke.id, strokeMesh);

    const closerStrokeHit = resolveCursor.call(h.engine, 320, 180, false);
    expect(closerStrokeHit).not.toBeNull();
    expect(closerStrokeHit![2]).toBeCloseTo(3, 3);

    // Move stroke behind the fill (z = 1) -> fill wins.
    strokeMesh.position.set(0, 0, 1);
    strokeMesh.updateMatrixWorld(true);
    const closerFillHit = resolveCursor.call(h.engine, 320, 180, false);
    expect(closerFillHit).not.toBeNull();
    expect(closerFillHit![2]).toBeCloseTo(2, 3);
  });

  it('auto-switches stale rotate/scale transformMode when selecting or adding lights', () => {
    const h = createRealHarness();
    const point = h.lights.createLight('point', [0, 2, 0]);
    const spot = h.lights.createLight('spot', [2, 3, 0]);
    const setModeSpy = (h.raw.transformControls as { setMode: ReturnType<typeof vi.fn> }).setMode;

    // Point light forces rotate -> move
    h.engine.setTransformMode('rotate');
    setModeSpy.mockClear();
    h.engine.selectLight(point.id);
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    // Point light forces scale -> move
    h.engine.selectLight(null);
    h.engine.setTransformMode('scale');
    setModeSpy.mockClear();
    h.engine.selectLight(point.id);
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    // Spot light allows rotate, forces scale -> move
    h.engine.selectLight(null);
    h.engine.setTransformMode('rotate');
    setModeSpy.mockClear();
    h.engine.selectLight(spot.id);
    expect(h.engine.getSnapshot().transformMode).toBe('rotate');

    h.engine.selectLight(null);
    h.engine.setTransformMode('scale');
    setModeSpy.mockClear();
    h.engine.selectLight(spot.id);
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    // Adding a point light while in scale mode also resets to move
    h.engine.selectLight(null);
    h.engine.setTransformMode('scale');
    setModeSpy.mockClear();
    h.engine.addSceneLight('point');
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');
  });

  it('nudgeSelectedAxis moves, rotates, and scales strictly along world axes with single atomic undo', () => {
    const h = createRealHarness();
    // Angled camera so camera basis differs from world X/Y/Z
    h.camera.position.set(5, 3, 5);
    h.camera.lookAt(0, 0, 0);
    h.camera.updateMatrixWorld(true);

    // 1. Stroke move along world X, Y, Z + atomic undo
    const stroke = makeStroke('nudge-s1', 0, 0);
    h.strokes.set(stroke.id, stroke);
    h.tools.setSelection([stroke.id]);
    h.engine.setTransformMode('move');

    const startX = stroke.points[0].position[0];
    const startY = stroke.points[0].position[1];
    const startZ = stroke.points[0].position[2];

    expect(h.engine.nudgeSelectedAxis('x', 1)).toBe(true);
    const afterX = h.strokes.get(stroke.id)!.points[0].position;
    expect(afterX[0]).toBeCloseTo(startX + 0.2, 5);
    expect(afterX[1]).toBeCloseTo(startY, 5);
    expect(afterX[2]).toBeCloseTo(startZ, 5);

    expect(h.engine.nudgeSelectedAxis('y', 1)).toBe(true);
    const afterY = h.strokes.get(stroke.id)!.points[0].position;
    expect(afterY[0]).toBeCloseTo(startX + 0.2, 5);
    expect(afterY[1]).toBeCloseTo(startY + 0.2, 5);
    expect(afterY[2]).toBeCloseTo(startZ, 5);

    expect(h.engine.nudgeSelectedAxis('z', -1)).toBe(true);
    const afterZ = h.strokes.get(stroke.id)!.points[0].position;
    expect(afterZ[0]).toBeCloseTo(startX + 0.2, 5);
    expect(afterZ[1]).toBeCloseTo(startY + 0.2, 5);
    expect(afterZ[2]).toBeCloseTo(startZ - 0.2, 5);

    h.engine.undo();
    const afterUndoZ = h.strokes.get(stroke.id)!.points[0].position;
    expect(afterUndoZ[0]).toBeCloseTo(startX + 0.2, 5);
    expect(afterUndoZ[1]).toBeCloseTo(startY + 0.2, 5);
    expect(afterUndoZ[2]).toBeCloseTo(startZ, 5);

    // 2. Canvas world-axis rotation uses quaternion pre-multiplication (not naive Euler add)
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));
    h.canvases.transformCanvas(canvas.id, [0, 0, 0], [0, Math.PI / 2, 0], [1, 1, 1]);
    h.engine.selectCanvasForTransform(canvas.id);
    h.engine.setTransformMode('rotate');

    const beforeQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(0, Math.PI / 2, 0, 'XYZ'),
    );
    const stepQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0),
      Math.PI / 12,
    );
    const expectedQuat = stepQuat.clone().multiply(beforeQuat);

    expect(h.engine.nudgeSelectedAxis('x', 1)).toBe(true);
    const rotated = h.canvases.getCanvas(canvas.id)!.rotation;
    const actualQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rotated[0], rotated[1], rotated[2], 'XYZ'),
    );
    expect(Math.abs(actualQuat.dot(expectedQuat))).toBeCloseTo(1, 5);

    // 3. Uniform scale step
    h.engine.setTransformMode('scale');
    expect(h.engine.nudgeSelectedAxis('x', 1)).toBe(true);
    expect(h.canvases.getCanvas(canvas.id)!.scale[0]).toBeCloseTo(1.1, 5);
    expect(h.canvases.getCanvas(canvas.id)!.scale[1]).toBeCloseTo(1.1, 5);
    expect(h.canvases.getCanvas(canvas.id)!.scale[2]).toBeCloseTo(1.1, 5);

    expect(h.engine.nudgeSelectedAxis('x', -1)).toBe(true);
    expect(h.canvases.getCanvas(canvas.id)!.scale[0]).toBeCloseTo(1, 5);

    // 4. Point light world-axis move + blocks rotate/scale
    const point = h.lights.createLight('point', [1, 2, 3]);
    h.engine.selectLight(point.id);
    expect(h.engine.nudgeSelectedAxis('z', 1)).toBe(true);
    expect(h.lights.getLight(point.id)!.position).toEqual([1, 2, 3.2]);
    h.raw.transformMode = 'rotate';
    expect(h.engine.nudgeSelectedAxis('x', 1)).toBe(false);
    h.raw.transformMode = 'scale';
    expect(h.engine.nudgeSelectedAxis('x', 1)).toBe(false);
  });

  it('normalizes light transformMode on undo/redo, kind change, and setTransformMode', () => {
    const h = createRealHarness();
    const setModeSpy = (h.raw.transformControls as { setMode: ReturnType<typeof vi.fn> }).setMode;

    // 1. Undoing delete of a point light while in rotate/scale normalizes mode back to move.
    const point = h.engine.addSceneLight('point');
    expect(point).not.toBeNull();
    h.engine.deleteSceneLight(point!.id);
    expect(h.engine.getSnapshot().selectedLightId).toBeNull();

    h.engine.setTransformMode('scale');
    setModeSpy.mockClear();
    h.engine.undo();
    expect(h.engine.getSnapshot().selectedLightId).toBe(point!.id);
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    h.engine.deleteSceneLight(point!.id);
    h.engine.setTransformMode('rotate');
    setModeSpy.mockClear();
    h.engine.undo();
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    // 2. Direct setTransformMode guards unsupported modes for point & spot lights.
    setModeSpy.mockClear();
    h.engine.setTransformMode('rotate');
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    setModeSpy.mockClear();
    h.engine.setTransformMode('scale');
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    const spot = h.engine.addSceneLight('spot');
    expect(spot).not.toBeNull();
    h.engine.setTransformMode('rotate');
    expect(h.engine.getSnapshot().transformMode).toBe('rotate');

    setModeSpy.mockClear();
    h.engine.setTransformMode('scale');
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');

    // 3. Updating a selected spot light's kind to point while in rotate normalizes to move.
    h.engine.setTransformMode('rotate');
    setModeSpy.mockClear();
    h.engine.updateSceneLight(spot!.id, { kind: 'point' });
    expect(h.engine.getSnapshot().transformMode).toBe('move');
    expect(setModeSpy).toHaveBeenCalledWith('translate');
  });

  it('resets transient bookmark env/hinges on sequence recordVideo restore and aligns captured hingeAngles', async () => {
    const h = createRealHarness();
    const canvas = h.canvases.createViewAlignedCanvas(h.camera, new THREE.Vector3(0, 0, 0));
    h.engine.setCanvasHingePreset(canvas.id, 'left');
    h.engine.setCanvasHingeAngle(canvas.id, 0);
    h.engine.updateEnvironment({ backgroundColor: '#ffffff' });
    h.engine.captureBookmark('Closed', true);

    h.engine.setCanvasHingeAngle(canvas.id, Math.PI / 2);
    h.engine.updateEnvironment({ backgroundColor: '#111827' });
    h.engine.captureBookmark('Open', true);

    const [closedBm, openBm] = h.bookmarks.getBookmarks();
    h.bookmarks.updateBookmark(closedBm.id, { transitionMs: 100 });
    h.bookmarks.updateBookmark(openBm.id, { transitionMs: 100 });

    // Fly partially toward Closed so transient hinge angle differs from persisted Open (PI/2).
    h.engine.flyToBookmark(closedBm.id);
    const frame = h.bookmarks.tick(0.05);
    expect(frame?.transientHingeAngles?.[canvas.id]).toBeDefined();
    expect(frame!.transientHingeAngles![canvas.id]).toBeLessThan(Math.PI / 2);
    h.raw.hadTransientBookmarkEnv = true;
    h.raw.hadTransientBookmarkHinges = true;

    const expectedTransientAngle = h.bookmarks.getTransientHingeAngles()![canvas.id];
    h.engine.captureBookmark('Mid Shot', false);
    const midShot = h.bookmarks.getBookmarks()[2];
    expect(midShot.hingeAngles?.[canvas.id]).toBeCloseTo(expectedTransientAngle, 5);

    h.engine.updateBookmarkToCurrentView(midShot.id);
    expect(h.bookmarks.getBookmark(midShot.id)?.hingeAngles?.[canvas.id]).toBeCloseTo(
      expectedTransientAngle,
      5,
    );

    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['seq'], { type: 'video/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
    const hingeSpy = vi.spyOn(h.canvases, 'applyTransientHingeAngles');

    try {
      const blob = await h.engine.recordVideo({ mode: 'sequence', fps: 20, durationSec: 0.2 });
      expect(blob.size).toBeGreaterThan(0);
      expect(h.raw.hadTransientBookmarkEnv).toBe(false);
      expect(h.raw.hadTransientBookmarkHinges).toBe(false);
      expect(h.bookmarks.getTransientEnvironment()).toBeNull();
      expect(h.bookmarks.getTransientHingeAngles()).toBeNull();
      expect(hingeSpy).toHaveBeenLastCalledWith(null);
      expect(`#${((h.raw.scene as THREE.Scene).background as THREE.Color).getHexString()}`).toBe(
        '#111827',
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Pro Studio Trilogy review regressions', () => {
  function attachCurveAndTimelineState(h: ReturnType<typeof createRealHarness>) {
    const timeline = new TimelineManager();
    const outlineMeshes = new Map<string, THREE.Mesh>();
    const boiledStrokeTicks = new Map<string, number>();
    const curveHandlesGroup = new THREE.Group();
    const curveHandleMeshes: THREE.Mesh[] = [];
    const curveHandleGeo = new THREE.SphereGeometry(0.04, 8, 6);
    const curveHandleMat = new THREE.MeshBasicMaterial();
    const curveHandleActiveMat = new THREE.MeshBasicMaterial();
    Object.assign(h.raw, {
      timeline,
      outlineMeshes,
      boiledStrokeTicks,
      boilClockSec: 0,
      curveHandlesGroup,
      curveHandleMeshes,
      curveHandleIndices: [] as number[],
      curveHandleGeo,
      curveHandleMat,
      curveHandleActiveMat,
      editingCurveStrokeId: null,
      curveDragState: null,
      snapToEndpoint: true,
      snapIndicatorMesh: new THREE.Mesh(new THREE.SphereGeometry(0.03), new THREE.MeshBasicMaterial()),
      pendingModifierSnapshots: new Map(),
      materialFactory: {
        setToonEnabled: vi.fn(),
        applyRenderModifiers: vi.fn(),
        dispose: vi.fn(),
      },
      sampleToRay: () => new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1)),
      toCanvasLocalPoint: (x: number, y: number) => [x, y] as [number, number],
    });
    return { timeline, outlineMeshes, curveHandlesGroup, curveHandleMeshes };
  }

  it('clears and blocks Curve Edit handles on non-current frames, locked groups, and hidden groups', () => {
    const h = createRealHarness();
    const { timeline, curveHandlesGroup } = attachCurveAndTimelineState(h);
    timeline.setConfig({ enabled: true, frameCount: 6, currentFrame: 1, onionSkinEnabled: true });

    const s1 = makeStroke('s-f1');
    s1.frameIndex = 1;
    h.strokes.set(s1.id, s1);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.visible = true;
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(s1.id, mesh);
    (h.raw.strokesRoot as THREE.Group).add(mesh);

    h.tools.setTool('select');
    h.tools.setSelection([s1.id]);
    h.engine.setCurveEditMode(true);
    expect(h.raw.editingCurveStrokeId).toBe(s1.id);
    expect(curveHandlesGroup.visible).toBe(true);

    // Switching to adjacent frame (onion-skin ghost) clears handles cleanly
    h.engine.setCurrentFrame(2);
    expect(h.raw.editingCurveStrokeId).toBeNull();
    expect(curveHandlesGroup.visible).toBe(false);

    // Cannot re-enter curve edit on an onion-skinned stroke
    h.engine.setCurveEditMode(true);
    expect(h.raw.editingCurveStrokeId).toBeNull();

    // Return to frame 1, re-enable curve edit, then lock group
    h.engine.setCurrentFrame(1);
    h.engine.setCurveEditMode(true);
    expect(h.raw.editingCurveStrokeId).toBe(s1.id);

    h.engine.setGroupLocked('group-1', true);
    expect(h.raw.editingCurveStrokeId).toBeNull();
    expect(curveHandlesGroup.visible).toBe(false);
    h.engine.setCurveEditMode(true);
    expect(h.raw.editingCurveStrokeId).toBeNull();

    // Unlock, re-enable curve edit, then hide group
    h.engine.setGroupLocked('group-1', false);
    h.engine.setCurveEditMode(true);
    expect(h.raw.editingCurveStrokeId).toBe(s1.id);

    h.engine.setGroupVisibility('group-1', false);
    expect(h.raw.editingCurveStrokeId).toBeNull();
    expect(curveHandlesGroup.visible).toBe(false);

    // Guard beginSelectDrag if editingCurveStrokeId somehow becomes stale
    h.engine.setGroupVisibility('group-1', true);
    h.engine.setCurveEditMode(true);
    h.stage.setGroupLocked('group-1', true);
    (h.raw as unknown as { beginSelectDrag: (s: unknown) => void }).beginSelectDrag({
      clientX: 100,
      clientY: 100,
      pressure: 1,
      tilt: [0, 0],
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons: 1,
      shiftKey: false,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
      timeStamp: 1,
    });
    expect(h.raw.curveDragState).toBeNull();
    expect(h.raw.editingCurveStrokeId).toBeNull();
  });

  it('hides, reveals in lockstep, and restores companion outlineMeshes during timelapse WebM export', async () => {
    const h = createRealHarness();
    const { outlineMeshes } = attachCurveAndTimelineState(h);

    const s1 = makeStroke('s-1', 0);
    const s2 = makeStroke('s-2', 2);
    h.strokes.set(s1.id, s1);
    h.strokes.set(s2.id, s2);

    const mesh1 = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const mesh2 = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const out1 = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    const out2 = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh1.visible = true;
    mesh2.visible = true;
    out1.visible = true;
    out2.visible = true;
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(s1.id, mesh1);
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(s2.id, mesh2);
    outlineMeshes.set(s1.id, out1);
    outlineMeshes.set(s2.id, out2);

    const prevCanvas = h.raw.renderer as { domElement: HTMLCanvasElement };
    const fakeStream = { getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream;
    (prevCanvas.domElement as unknown as { captureStream: () => MediaStream }).captureStream =
      vi.fn(() => fakeStream);

    const snapshots: Array<{ m1: boolean; o1: boolean; m2: boolean; o2: boolean }> = [];
    (h.raw.postProcessing as { render: ReturnType<typeof vi.fn> }).render.mockImplementation(() => {
      snapshots.push({
        m1: mesh1.visible,
        o1: out1.visible,
        m2: mesh2.visible,
        o2: out2.visible,
      });
    });

    class FakeMediaRecorder {
      static isTypeSupported = () => true;
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'video/webm';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onerror: ((e: Event) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['tl'], { type: 'video/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    try {
      await h.engine.recordVideo({ mode: 'timelapse', fps: 10, durationSec: 0.2 });
      // Every rendered timelapse frame keeps mesh and outline visibility strictly in lockstep
      expect(snapshots.length).toBeGreaterThanOrEqual(2);
      for (const frame of snapshots) {
        expect(frame.o1).toBe(frame.m1);
        expect(frame.o2).toBe(frame.m2);
      }
      // Initial frame hides strokes & outlines before revealing them
      expect(snapshots[0].m1).toBe(false);
      expect(snapshots[0].o1).toBe(false);
      // Restored cleanly after export finishes
      expect(mesh1.visible).toBe(true);
      expect(out1.visible).toBe(true);
      expect(mesh2.visible).toBe(true);
      expect(out2.visible).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores onion-skinned adjacent-frame strokes during resolveEndpointSnap while snapping to current-frame and static strokes', () => {
    const h = createRealHarness();
    const { timeline } = attachCurveAndTimelineState(h);
    timeline.setConfig({ enabled: true, frameCount: 6, currentFrame: 2, onionSkinEnabled: true });

    const ghost = makeStroke('s-ghost', 0);
    ghost.frameIndex = 1;
    ghost.points = [
      { position: [0.01, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ];
    const ghostMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    ghostMesh.visible = true;
    h.strokes.set(ghost.id, ghost);
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(ghost.id, ghostMesh);

    const resolveSnap = (pos: [number, number, number]) =>
      (
        h.raw as unknown as {
          resolveEndpointSnap: (
            p: [number, number, number],
            canvasId: string | null,
            excludeStrokeId: string | null,
          ) => [number, number, number] | null;
        }
      ).resolveEndpointSnap(pos, null, null);

    // Adjacent-frame onion-skinned stroke is ignored
    expect(resolveSnap([0, 0, 0])).toBeNull();

    // Current-frame stroke IS snapped to
    const current = makeStroke('s-current', 0);
    current.frameIndex = 2;
    current.points = [
      { position: [0.05, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ];
    const currentMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    currentMesh.visible = true;
    h.strokes.set(current.id, current);
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(current.id, currentMesh);
    expect(resolveSnap([0, 0, 0])).toEqual([0.05, 0, 0]);

    // Static stroke (frameIndex undefined) IS snapped to
    const staticStroke = makeStroke('s-static', 0);
    staticStroke.points = [
      { position: [0.02, 0, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0 },
    ];
    const staticMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    staticMesh.visible = true;
    h.strokes.set(staticStroke.id, staticStroke);
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(staticStroke.id, staticMesh);
    expect(resolveSnap([0, 0, 0])).toEqual([0.02, 0, 0]);
  });

  it('coalesces preview setGroupModifiers ticks into a single undo history entry on commit', () => {
    const h = createRealHarness();
    attachCurveAndTimelineState(h);

    expect(h.history.canUndo()).toBe(false);
    expect(h.stage.getGroup('group-1')?.modifiers).toBeUndefined();

    // Live drag preview ticks update stage immediately with zero undo entries
    h.engine.setGroupModifiers('group-1', { boilEnabled: true, boilAmplitude: 0.04 }, { recordHistory: false });
    h.engine.setGroupModifiers('group-1', { boilAmplitude: 0.06 }, { recordHistory: false });
    h.engine.setGroupModifiers('group-1', { boilAmplitude: 0.09 }, { recordHistory: false });
    expect(h.stage.getGroup('group-1')?.modifiers?.boilAmplitude).toBeCloseTo(0.09, 5);
    expect(h.history.canUndo()).toBe(false);

    // Final release commit records ONE undo entry (original undefined -> 0.09)
    h.engine.setGroupModifiers('group-1', { boilAmplitude: 0.09 });
    expect(h.history.canUndo()).toBe(true);

    h.engine.undo();
    expect(h.stage.getGroup('group-1')?.modifiers).toBeUndefined();
    expect(h.history.canUndo()).toBe(false);

    h.engine.redo();
    expect(h.stage.getGroup('group-1')?.modifiers?.boilEnabled).toBe(true);
    expect(h.stage.getGroup('group-1')?.modifiers?.boilAmplitude).toBeCloseTo(0.09, 5);
  });

  it('skips rebuilding outline geometry for hidden strokes in syncModifiersForStroke', () => {
    const h = createRealHarness();
    const { outlineMeshes } = attachCurveAndTimelineState(h);
    h.stage.setGroupModifiers('group-1', { outlineEnabled: true, outlineWidth: 1.4 });

    const s1 = makeStroke('s-hidden');
    h.strokes.set(s1.id, s1);
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
    mesh.visible = false;
    (h.raw.strokeMeshes as Map<string, THREE.Mesh>).set(s1.id, mesh);

    (
      h.raw as unknown as {
        syncModifiersForStroke: (
          id: string,
          forceOutlineRebuild: boolean,
          timeSec?: number,
          forExport?: boolean,
        ) => void;
      }
    ).syncModifiersForStroke(s1.id, true, 0, true);

    expect(outlineMeshes.has(s1.id)).toBe(false);

    // If an outlineMesh already existed while hidden, it stays hidden without rebuilding
    const existingGeo = new THREE.BufferGeometry();
    const existingOutline = new THREE.Mesh(existingGeo, new THREE.MeshBasicMaterial());
    existingOutline.visible = true;
    outlineMeshes.set(s1.id, existingOutline);
    (
      h.raw as unknown as {
        syncModifiersForStroke: (
          id: string,
          forceOutlineRebuild: boolean,
          timeSec?: number,
          forExport?: boolean,
        ) => void;
      }
    ).syncModifiersForStroke(s1.id, true, 0, true);
    expect(existingOutline.visible).toBe(false);
    expect(existingOutline.geometry).toBe(existingGeo);
  });
});
