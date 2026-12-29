import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { EventBus } from '../../../src/engine/core/EventBus';
import { GuratEngine } from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type CameraBookmark,
  type CanvasPlaneData,
  type FillPolygonData,
  type SceneLightData,
  type ToolId,
} from '../../../src/engine/core/types';

describe('Core types & EventBus', () => {
  it('creates a valid default project with schemaVersion 3, 35mm FOV, and v3 defaults', () => {
    const project = createDefaultProject('proj-3', 'Untitled Sketch');
    expect(project.schemaVersion).toBe(3);
    expect(project.app).toBe('gurat');
    expect(project.id).toBe('proj-3');
    expect(project.name).toBe('Untitled Sketch');
    expect(project.camera.fov).toBeCloseTo(37.8493, 4);
    expect(project.groups).toHaveLength(1);
    expect(project.groups[0].parentId).toBeNull();
    expect(project.groups[0].opacity).toBe(1);
    expect(project.groups[0].isReference).toBe(false);
    expect(project.activeGroupId).toBe(project.groups[0].id);
    expect(project.activeGuideId).toBeNull();
    expect(project.activeCanvasId).toBeNull();
    expect(project.guides).toEqual([]);
    expect(project.canvases).toEqual([]);
    expect(project.fills).toEqual([]);
    expect(project.bookmarks).toEqual([]);
    expect(project.lights).toEqual([]);
    expect(project.strokes).toEqual([]);
    expect(project.mirror.enabled).toBe(false);
    expect(project.mirror.axis).toBe('x');
    expect(project.environment.sunMode).toBe('sun');
    expect(project.environment.toonShading).toBe(false);
    expect(project.environment.bloomEnabled).toBe(false);
    expect(project.environment.bloomStrength).toBeCloseTo(0.65, 4);
    expect(project.environment.paperGrainEnabled).toBe(false);
    expect(project.environment.paperGrainIntensity).toBeCloseTo(0.18, 4);
    expect(project.environment.contextFadeEnabled).toBe(false);
    expect(project.environment.dofEnabled).toBe(false);
    expect(project.environment.dofFocus).toBeGreaterThan(0);
    expect(project.environment.dofAperture).toBeGreaterThanOrEqual(0);
    expect(project.environment.pixelateEnabled).toBe(false);
    expect(project.environment.pixelateSize).toBe(4);

    // Ensure Wave 2A/2B type seams compile cleanly
    const tools: ToolId[] = ['draw', 'shape', 'fill', 'erase', 'vacuum', 'select', 'liquify'];
    expect(tools).toContain('fill');
    expect(tools).toContain('liquify');
    const canvasSample: CanvasPlaneData[] = project.canvases;
    const fillSample: FillPolygonData[] = project.fills;
    const bookmarkSample: CameraBookmark[] = project.bookmarks;
    const lightSample: SceneLightData[] = project.lights;
    expect(canvasSample).toEqual([]);
    expect(fillSample).toEqual([]);
    expect(bookmarkSample).toEqual([]);
    expect(lightSample).toEqual([]);
  });

  it('defaults project name when omitted', () => {
    const project = createDefaultProject('proj-2');
    expect(project.name).toBe('Untitled Sketch');
    expect(typeof project.updatedAt).toBe('number');
  });

  it('creates default stroke material matching Feather modes and patterns', () => {
    const mat = createDefaultMaterial();
    expect(mat.mode).toBe('shaded');
    expect(mat.pattern).toBe('none');
    expect(mat.opacity).toBe(1);
  });

  it('delivers and unsubscribes typed events on EventBus', () => {
    const bus = new EventBus<{ changed: { count: number } }>();
    const fn = vi.fn();
    const unsub = bus.on('changed', fn);
    bus.emit('changed', { count: 2 });
    unsub();
    bus.emit('changed', { count: 3 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith({ count: 2 });
  });

  it('supports multiple listeners and clear() on EventBus', () => {
    const bus = new EventBus<{ changed: number; reset: void }>();
    const a = vi.fn();
    const b = vi.fn();
    const c = vi.fn();
    bus.on('changed', a);
    bus.on('changed', b);
    bus.on('reset', c);
    bus.emit('changed', 7);
    expect(a).toHaveBeenCalledWith(7);
    expect(b).toHaveBeenCalledWith(7);

    bus.clear();
    bus.emit('changed', 8);
    bus.emit('reset', undefined);
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(1);
    expect(c).not.toHaveBeenCalled();
  });

  it('ignores stale unsubscribe after clear() so new listeners remain subscribed', () => {
    const bus = new EventBus<{ changed: number }>();
    const fn1 = vi.fn();
    const fn2 = vi.fn();
    const staleUnsub = bus.on('changed', fn1);
    bus.clear();
    bus.on('changed', fn2);
    staleUnsub();
    bus.emit('changed', 42);
    expect(fn1).not.toHaveBeenCalled();
    expect(fn2).toHaveBeenCalledTimes(1);
    expect(fn2).toHaveBeenCalledWith(42);
  });
});

describe('GuratEngine TransformControls lifecycle hardening', () => {
  function createHarness() {
    const domElement = document.createElement('canvas');
    const gizmoProxy = new THREE.Object3D();
    const guideObj = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    const events = new EventBus();
    let externalDragActive = false;

    const transformControls = {
      enabled: true,
      dragging: false,
      object: gizmoProxy as THREE.Object3D | undefined,
      mode: 'translate',
      reset: vi.fn(),
      pointerUp: vi.fn(function (this: { dragging: boolean }) {
        this.dragging = false;
      }),
      detach: vi.fn(function (this: { object: THREE.Object3D | undefined }) {
        this.object = undefined;
      }),
      attach: vi.fn(function (this: { object: THREE.Object3D | undefined }, obj: THREE.Object3D) {
        this.object = obj;
      }),
      setMode: vi.fn(function (this: { mode: string }, mode: string) {
        this.mode = mode;
      }),
      removeEventListener: vi.fn(),
      dispose: vi.fn(),
    };

    const tools = {
      cancelTransformSession: vi.fn(),
      getSelection: vi.fn(() => []),
      setSelection: vi.fn(),
      clearSelection: vi.fn(),
      getTool: vi.fn(() => 'select'),
      getShapeKind: vi.fn(() => 'line'),
      getMirror: vi.fn(() => ({ enabled: false, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] })),
      getClipboardCount: vi.fn(() => 0),
    };

    const raw = Object.create(GuratEngine.prototype) as Record<string, unknown>;
    Object.assign(raw, {
      disposed: false,
      events,
      renderer: {
        domElement,
        dispose: vi.fn(),
      },
      container: document.createElement('div'),
      resizeObserver: null,
      rafId: null,
      transformControls,
      transformControlsHelper: new THREE.Object3D(),
      overlaysRoot: new THREE.Group(),
      gizmoProxy,
      selectionOverlay: new THREE.Group(),
      selectionBoxLines: new THREE.LineSegments(),
      selectionBoxTint: new THREE.Mesh(),
      strokesRoot: new THREE.Group(),
      strokeMeshes: new Map<string, THREE.Mesh>(),
      strokes: new Map(),
      primaryPreviewBuffer: { dispose: vi.fn() },
      mirrorPreviewBuffer: { dispose: vi.fn() },
      guidePreviewGeo: new THREE.BufferGeometry(),
      guidePreviewMat: new THREE.LineBasicMaterial(),
      selectionBoxGeo: new THREE.BoxGeometry(),
      selectionEdgesGeo: new THREE.EdgesGeometry(new THREE.BoxGeometry()),
      selectionEdgesMat: new THREE.LineBasicMaterial(),
      selectionTintMat: new THREE.MeshBasicMaterial(),
      shadowPlaneGeo: new THREE.PlaneGeometry(),
      shadowPlaneMat: new THREE.ShadowMaterial(),
      gridHelper: {
        geometry: new THREE.BufferGeometry(),
        material: new THREE.LineBasicMaterial(),
      },
      mirrorFillGeo: new THREE.PlaneGeometry(),
      mirrorFillMat: new THREE.MeshBasicMaterial(),
      mirrorBorderGeo: new THREE.EdgesGeometry(new THREE.PlaneGeometry()),
      mirrorBorderMat: new THREE.LineBasicMaterial(),
      materialFactory: { dispose: vi.fn() },
      textureFactory: { dispose: vi.fn() },
      input: {
        setExternalDragActive: vi.fn((active: boolean) => {
          externalDragActive = active;
        }),
        detach: vi.fn(),
      },
      tools,
      guides: {
        getGuide: vi.fn((id: string) =>
          id === 'guide-1'
            ? { id: 'guide-1', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true }
            : undefined,
        ),
        getGuideMesh: vi.fn((id: string) => (id === 'guide-1' ? guideObj : undefined)),
        transformGuide: vi.fn(),
        getGuides: vi.fn(() => []),
        getActiveGuideId: vi.fn(() => 'guide-1'),
        getDefaultPlaneMode: vi.fn(() => 'ground'),
        isGuideLockEnabled: vi.fn(() => false),
        isIsolateEnabled: vi.fn(() => false),
        dispose: vi.fn(),
      },
      stage: {
        getGroups: vi.fn(() => []),
        getActiveGroupId: vi.fn(() => 'group-1'),
        getSoloGroupId: vi.fn(() => null),
        getEnvironment: vi.fn(() => createDefaultProject('test').environment),
      },
      history: {
        canUndo: vi.fn(() => false),
        canRedo: vi.fn(() => false),
      },
      stabilizer: { getLevel: vi.fn(() => 0.25) },
      selectedGuideId: 'guide-1',
      transformMode: 'move',
      showGizmo: true,
      joystickActive: false,
      gizmoDragging: false,
      gizmoDragGuideStart: null,
      emitSnapshot: vi.fn(),
    });

    const startDrag = () => {
      raw.gizmoDragging = true;
      transformControls.dragging = true;
      transformControls.enabled = true;
      transformControls.object = gizmoProxy;
      externalDragActive = true;
      raw.gizmoDragGuideStart = {
        id: 'guide-1',
        before: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      };
    };

    return {
      engine: raw as unknown as GuratEngine,
      raw,
      tools,
      domElement,
      transformControls,
      getExternalDragActive: () => externalDragActive,
      startDrag,
    };
  }

  it('cancels active gizmo drag on setShowGizmo(false), setTransformMode(), and empty/hidden updateSelectionOverlay()', () => {
    const h = createHarness();
    const { engine, raw, tools, transformControls } = h;

    // setShowGizmo(false) resets and calls pointerUp(null) before disabling/detaching
    h.startDrag();
    const order: string[] = [];
    transformControls.reset.mockImplementationOnce(() => order.push('reset'));
    transformControls.pointerUp.mockImplementationOnce(() => {
      order.push('pointerUp');
      transformControls.dragging = false;
    });
    transformControls.detach.mockImplementationOnce(() => {
      order.push(`detach:enabled=${transformControls.enabled}`);
      transformControls.object = undefined;
    });

    engine.setShowGizmo(false);
    expect(raw.gizmoDragging).toBe(false);
    expect(h.getExternalDragActive()).toBe(false);
    expect(transformControls.dragging).toBe(false);
    expect(order).toEqual(['reset', 'pointerUp', 'detach:enabled=false']);

    // setTransformMode cancels active gizmo drag cleanly
    raw.showGizmo = true;
    h.startDrag();
    raw.gizmoDragGuideStart = null;
    engine.setTransformMode('rotate');
    expect(raw.gizmoDragging).toBe(false);
    expect(h.getExternalDragActive()).toBe(false);
    expect(transformControls.dragging).toBe(false);
    expect(tools.cancelTransformSession).toHaveBeenCalledTimes(1);

    // updateSelectionOverlay with no bounds cancels drag before disabling/detaching
    raw.selectedGuideId = null;
    h.startDrag();
    (raw.updateSelectionOverlay as () => void).call(engine);
    expect(raw.gizmoDragging).toBe(false);
    expect(h.getExternalDragActive()).toBe(false);
    expect(transformControls.dragging).toBe(false);
    expect(transformControls.enabled).toBe(false);
    expect(transformControls.object).toBeUndefined();
  });

  it('cancels active gizmo drag via blur/pointercancel handlers and cleans up listeners in dispose()', () => {
    const h = createHarness();
    const { engine, raw, domElement, transformControls } = h;
    const onWindowBlur = vi.fn(() => {
      (raw.handleWindowBlur as () => void).call(engine);
    });
    const onCanvasPointerCancel = vi.fn(() => {
      (raw.handleCanvasPointerCancel as () => void).call(engine);
    });
    raw.onWindowBlur = onWindowBlur;
    raw.onCanvasPointerCancel = onCanvasPointerCancel;

    window.addEventListener('blur', onWindowBlur);
    domElement.addEventListener('pointercancel', onCanvasPointerCancel);

    try {
      h.startDrag();
      window.dispatchEvent(new Event('blur'));
      expect(raw.gizmoDragging).toBe(false);
      expect(h.getExternalDragActive()).toBe(false);
      expect(transformControls.dragging).toBe(false);

      h.startDrag();
      domElement.dispatchEvent(new Event('pointercancel'));
      expect(raw.gizmoDragging).toBe(false);
      expect(h.getExternalDragActive()).toBe(false);
      expect(transformControls.dragging).toBe(false);

      // dispose() cancels an active drag before detaching and removes blur/pointercancel listeners
      h.startDrag();
      const removeWinSpy = vi.spyOn(window, 'removeEventListener');
      const removeDomSpy = vi.spyOn(domElement, 'removeEventListener');
      engine.dispose();
      expect(raw.gizmoDragging).toBe(false);
      expect(h.getExternalDragActive()).toBe(false);
      expect(transformControls.dragging).toBe(false);
      expect(removeWinSpy).toHaveBeenCalledWith('blur', onWindowBlur);
      expect(removeDomSpy).toHaveBeenCalledWith('pointercancel', onCanvasPointerCancel);
      expect(transformControls.detach).toHaveBeenCalled();
      expect(transformControls.dispose).toHaveBeenCalled();
      removeWinSpy.mockRestore();
      removeDomSpy.mockRestore();
    } finally {
      window.removeEventListener('blur', onWindowBlur);
      domElement.removeEventListener('pointercancel', onCanvasPointerCancel);
    }
  });
});
