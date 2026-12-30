import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { CameraRig } from '../../../src/engine/core/CameraRig';
import { createDefaultEngineSnapshot } from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type GroupData,
  type StrokeData,
} from '../../../src/engine/core/types';
import { exportCanvasToImage, exportSceneToGLB } from '../../../src/engine/export/SceneExporter';

function makeStroke(
  id: string,
  groupId: string,
  brushId: string,
  mode: StrokeData['material']['mode'] = 'shaded',
): StrokeData {
  return {
    id,
    groupId,
    guideId: null,
    brushId,
    size: 0.08,
    material: {
      ...createDefaultMaterial(),
      color: '#ef4444',
      mode,
    },
    points: [
      { position: [0, 0, 0], normal: [0, 1, 0], pressure: 0.8, tilt: [0, 0], t: 0 },
      { position: [0.5, 0.2, 0], normal: [0, 1, 0], pressure: 1, tilt: [0, 0], t: 0.5 },
      { position: [1, 0, 0.3], normal: [0, 1, 0], pressure: 0.6, tilt: [0, 0], t: 1 },
    ],
  };
}

function parseGlbJsonChunk(glb: ArrayBuffer): Record<string, unknown> {
  const view = new DataView(glb);
  const magic = view.getUint32(0, true);
  expect(magic).toBe(0x46546c67); // 'glTF'
  expect(view.getUint32(4, true)).toBe(2); // glTF 2.0
  expect(view.getUint32(8, true)).toBe(glb.byteLength);

  const jsonChunkLength = view.getUint32(12, true);
  const jsonChunkType = view.getUint32(16, true);
  expect(jsonChunkType).toBe(0x4e4f534a); // 'JSON'

  const jsonBytes = new Uint8Array(glb, 20, jsonChunkLength);
  const text = new TextDecoder().decode(jsonBytes);
  return JSON.parse(text) as Record<string, unknown>;
}

describe('CameraRig', () => {
  it('initializes with default project camera parameters and updates aspect on resize', () => {
    const defaults = createDefaultProject('test-id').camera;
    const rig = new CameraRig(16 / 9);
    const state = rig.getState();

    expect(state.target).toEqual(defaults.target);
    expect(state.azimuth).toBeCloseTo(defaults.azimuth, 5);
    expect(state.polar).toBeCloseTo(defaults.polar, 5);
    expect(state.distance).toBeCloseTo(defaults.distance, 5);
    expect(state.fov).toBeCloseTo(defaults.fov, 5);

    rig.resize(1280, 720);
    expect(rig.perspectiveCamera.aspect).toBeCloseTo(1280 / 720, 5);
  });

  it('clamps polar angle away from poles to prevent gimbal flip', () => {
    const rig = new CameraRig(1);
    rig.orbit(0, 100000);
    const minState = rig.getState();
    expect(minState.polar).toBeGreaterThan(0);
    expect(minState.polar).toBeLessThan(0.1);

    rig.orbit(0, -200000);
    const maxState = rig.getState();
    expect(maxState.polar).toBeLessThan(Math.PI);
    expect(maxState.polar).toBeGreaterThan(Math.PI - 0.1);

    rig.update(0.5);
    expect(Number.isFinite(rig.camera.position.x)).toBe(true);
    expect(Number.isFinite(rig.camera.position.y)).toBe(true);
    expect(Number.isFinite(rig.camera.position.z)).toBe(true);
  });

  it('clamps zoom distance to at least 0.5', () => {
    const rig = new CameraRig(1);
    rig.zoom(-100000);
    expect(rig.getState().distance).toBe(0.5);

    rig.zoom(100000);
    expect(rig.getState().distance).toBeGreaterThan(0.5);
    expect(Number.isFinite(rig.getState().distance)).toBe(true);
  });

  it('offsets orbit target when panning', () => {
    const rig = new CameraRig(1);
    rig.resize(800, 600);
    const before = rig.getTarget();
    rig.pan(120, -45);
    const after = rig.getTarget();
    expect(after.distanceTo(before)).toBeGreaterThan(0.05);
  });

  it('snaps cleanly to top, front, and home view presets', () => {
    const rig = new CameraRig(1);
    rig.pan(80, 40);

    rig.snapToView('top');
    expect(rig.getState().polar).toBeLessThan(0.1);
    expect(rig.camera.position.y).toBeGreaterThan(rig.getTarget().y);

    rig.snapToView('front');
    expect(rig.getState().azimuth).toBeCloseTo(0, 5);
    expect(rig.getState().polar).toBeCloseTo(Math.PI / 2, 5);
    expect(rig.camera.position.z).toBeGreaterThan(rig.getTarget().z);

    rig.snapToView('home');
    const home = rig.getState();
    expect(home.target).toEqual([0, 0, 0]);
    expect(home.azimuth).toBeCloseTo(Math.PI / 4, 5);
    expect(home.polar).toBeCloseTo(Math.PI / 3, 5);
    expect(home.distance).toBeCloseTo(10, 5);
  });

  it('round-trips camera state via getState/setState without aliasing', () => {
    const rig = new CameraRig(1);
    rig.setState({
      target: [1, 2, 3],
      azimuth: 0.75,
      polar: 1.1,
      distance: 14,
      fov: 50,
    });
    const out = rig.getState();
    expect(out).toEqual({
      target: [1, 2, 3],
      azimuth: 0.75,
      polar: 1.1,
      distance: 14,
      fov: 50,
    });
    expect(rig.perspectiveCamera.fov).toBeCloseTo(50, 5);

    out.target[0] = 999;
    expect(rig.getTarget().x).toBe(1);
  });
});

describe('exportSceneToGLB', () => {
  it('exports visible group ribbon and tube strokes to valid binary GLB while skipping hidden groups', async () => {
    const groups: GroupData[] = [
      {
        id: 'group-vis',
        name: 'Visible Sketch',
        color: '#3b82f6',
        visible: true,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
      {
        id: 'group-hid',
        name: 'Hidden Layer',
        color: '#ef4444',
        visible: false,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
    ];

    const ribbonStroke = makeStroke('stroke-ribbon', 'group-vis', 'tapered-ink', 'shadeless');
    const tubeStroke = makeStroke('stroke-tube', 'group-vis', '3d-tube', 'shaded');
    const glowStroke = makeStroke('stroke-glow', 'group-vis', 'neon-glow', 'glow');
    const hiddenStroke = makeStroke('stroke-hidden', 'group-hid', 'tapered-ink', 'shaded');
    const strokes = [ribbonStroke, tubeStroke, glowStroke, hiddenStroke];

    const meshes = new Map<string, THREE.Mesh>();
    for (const s of strokes) {
      const geo = buildStrokeGeometry(s);
      const mat = new THREE.MeshStandardMaterial({ color: s.material.color });
      meshes.set(s.id, new THREE.Mesh(geo, mat));
    }

    try {
      const glb = await exportSceneToGLB(strokes, groups, (id) => meshes.get(id));
      expect(glb).toBeInstanceOf(ArrayBuffer);
      expect(glb.byteLength).toBeGreaterThan(20);

      const json = parseGlbJsonChunk(glb);
      const nodes = (json.nodes ?? []) as Array<{ name?: string }>;
      const nodeNames = nodes.map((n) => n.name);

      expect(nodeNames).toContain('Visible Sketch');
      expect(nodeNames).toContain('stroke-ribbon');
      expect(nodeNames).toContain('stroke-tube');
      expect(nodeNames).toContain('stroke-glow');
      expect(nodeNames).not.toContain('Hidden Layer');
      expect(nodeNames).not.toContain('stroke-hidden');
    } finally {
      for (const m of meshes.values()) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    }
  });
});

describe('createDefaultEngineSnapshot', () => {
  it('matches createDefaultProject defaults and returns unaliased copies', () => {
    const project = createDefaultProject('default');
    const snap = createDefaultEngineSnapshot();

    expect(snap.projectName).toBe(project.name);
    expect(snap.activeTool).toBe('draw');
    expect(snap.shapeKind).toBe('line');
    expect(snap.groups).toEqual(project.groups);
    expect(snap.activeGroupId).toBe(project.activeGroupId);
    expect(snap.soloGroupId).toBeNull();
    expect(snap.environment).toEqual(project.environment);
    expect(snap.mirror).toEqual(project.mirror);
    expect(snap.guides).toEqual(project.guides);
    expect(snap.activeGuideId).toBe(project.activeGuideId);
    expect(snap.defaultPlaneMode).toBe(project.defaultPlaneMode);
    expect(snap.guideLock).toBe(project.guideLock);
    expect(snap.isolateGuide).toBe(project.isolateGuide);
    expect(snap.isDrawingGuide).toBe(false);
    expect(snap.selectedStrokeIds).toEqual([]);
    expect(snap.selectedGuideId).toBeNull();
    expect(snap.transformMode).toBe('move');
    expect(snap.showGizmo).toBe(false);
    expect(snap.clipboardCount).toBe(0);
    expect(snap.navigationMode).toBe('mouse');
    expect(snap.touchOrbitMode).toBe(false);
    expect(snap.stylusDetected).toBe(false);
    expect(snap.canUndo).toBe(false);
    expect(snap.canRedo).toBe(false);
    expect(snap.strokeCount).toBe(0);

    snap.groups[0].name = 'Mutated';
    snap.mirror.position[0] = 42;
    const snap2 = createDefaultEngineSnapshot();
    expect(snap2.groups[0].name).toBe(project.groups[0].name);
    expect(snap2.mirror.position[0]).toBe(0);
  });
});

describe('exportCanvasToImage', () => {
  it('hides overlays, applies PNG transparency + scale, and restores renderer/scene state afterward', () => {
    const scene = new THREE.Scene();
    const initialBg = new THREE.Color('#f5f5f7');
    scene.background = initialBg;
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const guideOverlay = new THREE.Group();
    guideOverlay.visible = true;

    let pixelRatio = 1;
    let width = 800;
    let height = 600;
    let clearColor = new THREE.Color('#123456');
    let clearAlpha = 1;
    const calls: string[] = [];
    let observedDuringRender: {
      overlayVisible: boolean;
      background: THREE.Scene['background'];
      pixelRatio: number;
      clearAlpha: number;
    } | null = null;

    const fakeRenderer = {
      domElement: {
        toDataURL: (mime: string) => {
          calls.push(`toDataURL:${mime}`);
          return `data:${mime};base64,fake`;
        },
      },
      getSize: (target: THREE.Vector2) => target.set(width, height),
      setSize: (w: number, h: number) => {
        width = w;
        height = h;
      },
      getPixelRatio: () => pixelRatio,
      setPixelRatio: (r: number) => {
        pixelRatio = r;
      },
      getClearColor: (target: THREE.Color) => target.copy(clearColor),
      getClearAlpha: () => clearAlpha,
      setClearColor: (c: THREE.ColorRepresentation, a?: number) => {
        clearColor = new THREE.Color(c);
        clearAlpha = a ?? 1;
      },
      render: () => {
        calls.push('render');
        if (observedDuringRender === null) {
          observedDuringRender = {
            overlayVisible: guideOverlay.visible,
            background: scene.background,
            pixelRatio,
            clearAlpha,
          };
        }
      },
    } as unknown as THREE.WebGLRenderer;

    const png = exportCanvasToImage(fakeRenderer, scene, camera, {
      format: 'png',
      scale: 2,
      transparentBackground: true,
      hideObjects: [guideOverlay],
    });

    expect(png).toBe('data:image/png;base64,fake');
    expect(observedDuringRender).toEqual({
      overlayVisible: false,
      background: null,
      pixelRatio: 2,
      clearAlpha: 0,
    });
    expect(guideOverlay.visible).toBe(true);
    expect(scene.background).toBe(initialBg);
    expect(pixelRatio).toBe(1);
    expect(clearAlpha).toBe(1);
    expect(clearColor.getHexString()).toBe('123456');
    expect(calls).toEqual(['render', 'toDataURL:image/png', 'render']);

    // JPEG export must retain background even if transparentBackground is requested.
    observedDuringRender = null;
    const jpg = exportCanvasToImage(fakeRenderer, scene, camera, {
      format: 'jpeg',
      scale: 4,
      transparentBackground: true,
      hideObjects: [guideOverlay],
    });
    expect(jpg).toBe('data:image/jpeg;base64,fake');
    expect(observedDuringRender).toEqual({
      overlayVisible: false,
      background: initialBg,
      pixelRatio: 4,
      clearAlpha: 1,
    });
    expect(guideOverlay.visible).toBe(true);
    expect(pixelRatio).toBe(1);
  });

  it('downscales via maxWidth before restoring overlays and skips full-res toDataURL encoding', () => {
    const scene = new THREE.Scene();
    const initialBg = new THREE.Color('#ffffff');
    scene.background = initialBg;
    const camera = new THREE.PerspectiveCamera(45, 4 / 3, 0.1, 100);
    const guideOverlay = new THREE.Group();
    guideOverlay.visible = true;

    const sourceToDataURL = vi.fn(() => 'data:image/jpeg;base64,fullres');
    const sourceCanvas = {
      width: 800,
      height: 600,
      toDataURL: sourceToDataURL,
    };

    const drawEvents: Array<{
      overlayVisible: boolean;
      src: unknown;
      dx: number;
      dy: number;
      dw: number;
      dh: number;
    }> = [];
    const fakeThumbCanvas = {
      width: 0,
      height: 0,
      getContext: (type: string) =>
        type === '2d'
          ? {
              drawImage: (src: unknown, dx: number, dy: number, dw: number, dh: number) => {
                drawEvents.push({
                  overlayVisible: guideOverlay.visible,
                  src,
                  dx,
                  dy,
                  dw,
                  dh,
                });
              },
            }
          : null,
      toDataURL: (mime: string) => `data:${mime};base64,thumb`,
    };

    const prevDocument = globalThis.document;
    const createElementSpy = vi.fn((tag: string) => {
      if (tag === 'canvas') return fakeThumbCanvas;
      throw new Error(`Unexpected tag: ${tag}`);
    });
    if (prevDocument) {
      vi.spyOn(prevDocument, 'createElement').mockImplementation(
        createElementSpy as unknown as typeof document.createElement,
      );
    } else {
      vi.stubGlobal('document', { createElement: createElementSpy });
    }

    let renderCount = 0;
    const fakeRenderer = {
      domElement: sourceCanvas,
      getSize: (target: THREE.Vector2) => target.set(800, 600),
      setSize: () => {},
      getPixelRatio: () => 1,
      setPixelRatio: () => {},
      getClearColor: (target: THREE.Color) => target.set(0xffffff),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      render: () => {
        renderCount++;
      },
    } as unknown as THREE.WebGLRenderer;

    try {
      const thumb = exportCanvasToImage(fakeRenderer, scene, camera, {
        format: 'jpeg',
        scale: 1,
        transparentBackground: false,
        hideObjects: [guideOverlay],
        maxWidth: 320,
      });

      expect(thumb).toBe('data:image/jpeg;base64,thumb');
      expect(sourceToDataURL).not.toHaveBeenCalled();
      expect(fakeThumbCanvas.width).toBe(320);
      expect(fakeThumbCanvas.height).toBe(240);
      expect(drawEvents).toEqual([
        {
          overlayVisible: false,
          src: sourceCanvas,
          dx: 0,
          dy: 0,
          dw: 320,
          dh: 240,
        },
      ]);
      expect(guideOverlay.visible).toBe(true);
      expect(renderCount).toBe(2);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
