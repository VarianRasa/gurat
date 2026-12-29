import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { createDefaultEngineSnapshot } from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type GroupData,
  type StrokeData,
  type Vec3,
} from '../../../src/engine/core/types';
import { exportCanvasToImage, exportSceneToGLB } from '../../../src/engine/export/SceneExporter';
import {
  buildFillGeometry,
  createPortalFrameArtwork,
} from '../../../src/engine/fills/FillGeometryBuilder';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import type { PostProcessingPipeline } from '../../../src/engine/rendering/PostProcessingPipeline';
import { StageManager } from '../../../src/engine/stage/StageManager';
import {
  ToolController,
  type ToolControllerHost,
} from '../../../src/engine/tools/ToolController';

function makeFill(
  id: string,
  overrides?: Partial<FillPolygonData>,
): FillPolygonData {
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    canvasId: overrides?.canvasId ?? null,
    canvasLayerId: overrides?.canvasLayerId ?? null,
    planeOrigin: overrides?.planeOrigin ? [...overrides.planeOrigin] : [0, 0, 0],
    planeNormal: overrides?.planeNormal ? [...overrides.planeNormal] : [0, 0, 1],
    planeTangent: overrides?.planeTangent ? [...overrides.planeTangent] : [1, 0, 0],
    contour: overrides?.contour
      ? overrides.contour.map(([u, v]) => [u, v] as [number, number])
      : [
          [1, -1],
          [3, -1],
          [3, 1],
          [1, 1],
        ],
    ...(overrides?.holes
      ? { holes: overrides.holes.map((h) => h.map(([u, v]) => [u, v] as [number, number])) }
      : {}),
    material: overrides?.material
      ? { ...overrides.material }
      : { ...createDefaultMaterial(), color: '#ffffff', mode: 'shadeless' },
  };
}

function makeStroke(
  id: string,
  xs: number[],
  overrides?: Partial<Omit<StrokeData, 'id' | 'points'>> & { y?: number; z?: number },
): StrokeData {
  const y = overrides?.y ?? 0;
  const z = overrides?.z ?? 0;
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    ...(overrides?.canvasId !== undefined ? { canvasId: overrides.canvasId } : {}),
    ...(overrides?.canvasLayerId !== undefined ? { canvasLayerId: overrides.canvasLayerId } : {}),
    brushId: overrides?.brushId ?? 'technical-pen',
    size: overrides?.size ?? 0.1,
    material: overrides?.material ? { ...overrides.material } : createDefaultMaterial(),
    points: xs.map((x, idx) => ({
      position: [x, y, z] as Vec3,
      normal: [0, 0, 1] as Vec3,
      pressure: 0.8,
      tilt: [0, 0] as [number, number],
      t: xs.length <= 1 ? 0 : idx / (xs.length - 1),
    })),
  };
}

function createPhase2Harness() {
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const canvases = new CanvasPlaneManager();
  const strokes = new Map<string, StrokeData>();
  const fills = new Map<string, FillPolygonData>();

  const host: ToolControllerHost = {
    history,
    stage,
    guides,
    canvases,
    getStrokes: () => strokes,
    addStroke: (stroke) => {
      strokes.set(stroke.id, stroke);
    },
    removeStroke: (id) => {
      strokes.delete(id);
    },
    replaceStroke: (stroke) => {
      strokes.set(stroke.id, stroke);
    },
    getFills: () => fills,
    addFill: (fill) => {
      fills.set(fill.id, fill);
    },
    removeFill: (id) => {
      fills.delete(id);
    },
    replaceFill: (fill) => {
      fills.set(fill.id, fill);
    },
  };

  const controller = new ToolController(host);
  return { history, stage, guides, canvases, strokes, fills, controller };
}

function parseGlbJsonChunk(glb: ArrayBuffer): Record<string, unknown> {
  const view = new DataView(glb);
  expect(view.getUint32(0, true)).toBe(0x46546c67);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(glb.byteLength);
  const jsonChunkLength = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a);
  const jsonBytes = new Uint8Array(glb, 20, jsonChunkLength);
  return JSON.parse(new TextDecoder().decode(jsonBytes)) as Record<string, unknown>;
}

describe('Phase 2A ToolController & Fill integration', () => {
  it('ignores FillPolygons during centerline applyEraseAt while applyVacuumFillsAtRay respects Portal Frame cutout holes', () => {
    const { controller, canvases, fills, history } = createPhase2Harness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const portalCanvas = canvases.createPortalFrameCanvas(camera, new THREE.Vector3(0, 0, 0), 0);
    const artwork = createPortalFrameArtwork({
      canvasId: portalCanvas.id,
      layerId: portalCanvas.activeLayerId,
      groupId: 'group-1',
      backgroundColor: '#f5f5f7',
      outerSize: 3.2,
      holeSize: 2.0,
      fillId: 'portal-fill',
      borderStrokeId: 'portal-border',
    });
    fills.set(artwork.fill.id, artwork.fill);

    // Centerline erase right over the matte frame border must ignore fills completely.
    expect(controller.applyEraseAt([1.3, 0, 0], 0.5)).toBe(false);
    expect(fills.has('portal-fill')).toBe(true);

    // Vacuum ray passing straight through the centered cutout hole must miss the Portal Frame fill.
    const holeRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(controller.applyVacuumFillsAtRay(holeRay)).toBe(false);
    expect(fills.has('portal-fill')).toBe(true);

    // Vacuum ray hitting the matte frame border must delete the fill atomically with Undo/Redo.
    const borderRay = new THREE.Ray(new THREE.Vector3(1.3, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(controller.applyVacuumFillsAtRay(borderRay)).toBe(true);
    expect(fills.has('portal-fill')).toBe(false);

    expect(history.undo()).toBe(true);
    expect(fills.has('portal-fill')).toBe(true);
    expect(history.redo()).toBe(true);
    expect(fills.has('portal-fill')).toBe(false);
  });

  it('commits FillPolygons with Live Mirror ON across world MirrorPlaneConfig and reverts atomically on Undo', () => {
    const { controller, fills, history } = createPhase2Harness();
    controller.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });

    const original = makeFill('fill-1', {
      planeOrigin: [2, 0, 0],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [-0.5, 0.5],
      ],
    });
    const committed = controller.commitFillPolygon(original);
    expect(committed).toHaveLength(2);
    expect(fills.size).toBe(2);

    const twin = committed[1];
    expect(twin.id).not.toBe('fill-1');
    expect(twin.canvasId).toBeNull();
    expect(twin.planeOrigin[0]).toBeCloseTo(-2, 4);
    expect(twin.planeOrigin[1]).toBeCloseTo(0, 4);
    expect(twin.planeOrigin[2]).toBeCloseTo(0, 4);

    // Single Undo removes both original and mirrored fills atomically.
    expect(history.undo()).toBe(true);
    expect(fills.size).toBe(0);
    expect(history.redo()).toBe(true);
    expect(fills.size).toBe(2);
  });

  it('keeps coplanar canvas mirror twins on the canvas and detaches non-coplanar twins to world space', () => {
    const { controller, canvases, fills } = createPhase2Harness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Coplanar canvas at z = 0 facing +Z mirrored across x = 0 stays on the canvas.
    const frontCanvas = canvases.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0));
    controller.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    const coplanarFill = makeFill('fill-coplanar', {
      canvasId: frontCanvas.id,
      canvasLayerId: frontCanvas.activeLayerId,
      planeOrigin: [0, 0, -0.0006],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [1, 0],
        [2, 0],
        [1.5, 1],
      ],
    });
    const coplanarResult = controller.commitFillPolygon(coplanarFill);
    expect(coplanarResult).toHaveLength(2);
    expect(coplanarResult[1].canvasId).toBe(frontCanvas.id);
    expect(coplanarResult[1].canvasLayerId).toBe(frontCanvas.activeLayerId);

    // Perpendicular wall canvas at x = 2 facing +X mirrored across x = 0 detaches to world space.
    const wallCanvas = canvases.createPerpendicularCanvas(camera, new THREE.Vector3(2, 0, 0), 'x');
    const wallFill = makeFill('fill-wall', {
      canvasId: wallCanvas.id,
      canvasLayerId: wallCanvas.activeLayerId,
      planeOrigin: [0, 0, -0.0006],
      planeNormal: [0, 0, 1],
      planeTangent: [1, 0, 0],
      contour: [
        [-0.5, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
      ],
    });
    const wallResult = controller.commitFillPolygon(wallFill);
    expect(wallResult).toHaveLength(2);
    expect(wallResult[1].canvasId).toBeNull();
    expect(wallResult[1].canvasLayerId).toBeNull();
    expect(wallResult[1].planeOrigin[0]).toBeCloseTo(-2, 2);
    expect(fills.size).toBe(4);
  });

  it('restyles selected FillPolygon color, material mode, and pattern non-destructively with clean Undo/Redo', () => {
    const { controller, fills, history } = createPhase2Harness();
    const fill = makeFill('fill-restyle', {
      material: { ...createDefaultMaterial(), color: '#ffffff', mode: 'shaded', pattern: 'none' },
    });
    fills.set(fill.id, fill);
    controller.setSelectedFills([fill.id]);
    expect(controller.getSelectedFillIds()).toEqual([fill.id]);

    expect(
      controller.restyleSelected({
        brushId: 'neon-glow',
        size: 0.4,
        materialPatch: {
          color: '#38bdf8',
          mode: 'glow',
          pattern: 'dot',
          patternScale: 2.5,
          opacity: 0.8,
        },
      }),
    ).toBe(true);

    const updated = fills.get(fill.id)!;
    expect(updated.material.color).toBe('#38bdf8');
    expect(updated.material.mode).toBe('glow');
    expect(updated.material.pattern).toBe('dot');
    expect(updated.material.patternScale).toBeCloseTo(2.5);
    expect(updated.material.opacity).toBeCloseTo(0.8);

    expect(history.undo()).toBe(true);
    const reverted = fills.get(fill.id)!;
    expect(reverted.material.color).toBe('#ffffff');
    expect(reverted.material.mode).toBe('shaded');
    expect(reverted.material.pattern).toBe('none');
    expect(reverted.material.opacity).toBe(1);

    expect(history.redo()).toBe(true);
    expect(fills.get(fill.id)!.material.color).toBe('#38bdf8');
  });

  it('selectFillAtRay respects Portal Frame cutout holes and deleteSelected removes selected fills atomically', () => {
    const { controller, fills, history } = createPhase2Harness();
    const portal = createPortalFrameArtwork({
      canvasId: 'c1',
      layerId: 'l1',
      groupId: 'group-1',
      backgroundColor: '#ffffff',
      outerSize: 3.2,
      holeSize: 2.0,
      fillId: 'pf',
      borderStrokeId: 'ps',
    });
    // Place in world space for simple ray check.
    const worldPortal: FillPolygonData = { ...portal.fill, canvasId: null, canvasLayerId: null };
    fills.set(worldPortal.id, worldPortal);

    const holeRay = new THREE.Ray(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(controller.selectFillAtRay(holeRay)).toBeNull();
    expect(controller.getSelectedFillIds()).toEqual([]);

    const matteRay = new THREE.Ray(new THREE.Vector3(-1.3, 0, 5), new THREE.Vector3(0, 0, -1));
    expect(controller.selectFillAtRay(matteRay)).toBe('pf');
    expect(controller.getSelectedFillIds()).toEqual(['pf']);

    expect(controller.deleteSelected()).toBe(true);
    expect(fills.has('pf')).toBe(false);
    expect(controller.getSelectedFillIds()).toEqual([]);

    expect(history.undo()).toBe(true);
    expect(fills.has('pf')).toBe(true);
    expect(controller.getSelectedFillIds()).toEqual(['pf']);
  });

  it('preserves canvasId and canvasLayerId when splitting a canvas-owned stroke with applyEraseAt', () => {
    const { controller, canvases, strokes } = createPhase2Harness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const canvas = canvases.createViewAlignedCanvas(camera, new THREE.Vector3(3, 0, 0));
    const s = makeStroke('cs-1', [-2, -1, 0, 1, 2], {
      canvasId: canvas.id,
      canvasLayerId: canvas.activeLayerId,
    });
    strokes.set(s.id, s);

    // Erase at world [3, 0, 0] which maps to canvas-local [0, 0, 0].
    expect(controller.applyEraseAt([3, 0, 0], 0.5)).toBe(true);
    expect(strokes.size).toBe(2);
    for (const part of strokes.values()) {
      expect(part.canvasId).toBe(canvas.id);
      expect(part.canvasLayerId).toBe(canvas.activeLayerId);
    }
  });
});

describe('Phase 2A SceneExporter & EngineSnapshot', () => {
  it('bakes a visible FillPolygon mesh parented inside a translated CanvasPlane THREE.Group into valid binary GLB', async () => {
    const groups: GroupData[] = [
      {
        id: 'group-vis',
        name: 'Foreground',
        color: '#3b82f6',
        visible: true,
        locked: false,
        parentId: null,
        opacity: 1,
        isReference: false,
      },
    ];
    const fill = makeFill('fill-cloud', {
      groupId: 'group-vis',
      canvasId: 'canvas-1',
      canvasLayerId: 'layer-1',
      contour: [
        [-1, -0.5],
        [1, -0.5],
        [1, 0.5],
        [-1, 0.5],
      ],
    });
    const canvasGroup = new THREE.Group();
    canvasGroup.position.set(4, 2, -3);
    const fillGeo = buildFillGeometry(fill);
    const fillMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    const fillMesh = new THREE.Mesh(fillGeo, fillMat);
    fillMesh.name = fill.id;
    canvasGroup.add(fillMesh);

    try {
      const glb = await exportSceneToGLB(
        [],
        groups,
        () => undefined,
        [fill],
        (id) => (id === fill.id ? fillMesh : undefined),
      );
      expect(glb).toBeInstanceOf(ArrayBuffer);
      const json = parseGlbJsonChunk(glb);
      const nodes = (json.nodes ?? []) as Array<{
        name?: string;
        translation?: number[];
        matrix?: number[];
      }>;
      const exportedFillNode = nodes.find((n) => n.name === 'fill-cloud');
      expect(exportedFillNode).toBeDefined();
      const tx = exportedFillNode?.translation?.[0] ?? exportedFillNode?.matrix?.[12];
      const ty = exportedFillNode?.translation?.[1] ?? exportedFillNode?.matrix?.[13];
      const tz = exportedFillNode?.translation?.[2] ?? exportedFillNode?.matrix?.[14];
      expect(tx).toBeCloseTo(4, 3);
      expect(ty).toBeCloseTo(2, 3);
      expect(tz).toBeCloseTo(-3, 3);
    } finally {
      fillGeo.dispose();
      fillMat.dispose();
    }
  });

  it('routes exportCanvasToImage through PostProcessingPipeline and skips paper grain for transparent PNG', () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f5f5f7');
    const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
    const overlay = new THREE.Group();
    overlay.visible = true;

    const fakeRenderer = {
      domElement: {
        toDataURL: (mime: string) => `data:${mime};base64,ok`,
      },
      getSize: (t: THREE.Vector2) => t.set(640, 360),
      setSize: vi.fn(),
      getPixelRatio: () => 1,
      setPixelRatio: vi.fn(),
      getClearColor: (t: THREE.Color) => t.set(0xffffff),
      getClearAlpha: () => 1,
      setClearColor: vi.fn(),
      render: vi.fn(),
    } as unknown as THREE.WebGLRenderer;

    const postProcess = {
      resize: vi.fn(),
      render: vi.fn(),
    } as unknown as PostProcessingPipeline;

    exportCanvasToImage(fakeRenderer, scene, camera, {
      format: 'png',
      scale: 2,
      transparentBackground: true,
      hideObjects: [overlay],
      postProcess,
    });

    expect(postProcess.resize).toHaveBeenCalledWith(640, 360, 2);
    expect(postProcess.render).toHaveBeenNthCalledWith(1, scene, camera, {
      skipPaperGrain: true,
    });
    expect(postProcess.resize).toHaveBeenLastCalledWith(640, 360, 1);
    expect(postProcess.render).toHaveBeenNthCalledWith(2, scene, camera);
    expect(fakeRenderer.render).not.toHaveBeenCalled();
    expect(overlay.visible).toBe(true);
  });

  it('includes Wave 2A fields in createDefaultEngineSnapshot()', () => {
    const snap = createDefaultEngineSnapshot();
    expect(snap.canvases).toEqual([]);
    expect(snap.activeCanvasId).toBeNull();
    expect(snap.selectedCanvasId).toBeNull();
    expect(snap.selectedFillIds).toEqual([]);
    expect(snap.bookmarks).toEqual([]);
    expect(snap.activeBookmarkIndex).toBe(-1);
    expect(snap.isPlayingBookmarks).toBe(false);
    expect(snap.bookmarkSpeed).toBe(1);
    expect(snap.focalLengthMm).toBeCloseTo(35, 1);
    expect(snap.contextFadeEnabled).toBe(false);
    expect(snap.fillCount).toBe(0);
  });
});
