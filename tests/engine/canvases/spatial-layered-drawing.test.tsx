// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as THREE from 'three';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { BookmarkSequencer } from '../../../src/engine/camera/BookmarkSequencer';
import {
  createDefaultMaterial,
  createDefaultProject,
  type StrokeData,
} from '../../../src/engine/core/types';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { createDefaultEngineSnapshot, type GuratEngine } from '../../../src/engine/core/GuratEngine';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';
import { CanvasesRail } from '../../../src/ui/components/CanvasesRail';

afterEach(() => {
  cleanup();
  useGuratStore.setState({
    engine: null,
    snapshot: createDefaultEngineSnapshot(),
    canvasesRailOpen: false,
    layersCanvasId: null,
    openPopover: 'none',
  });
});

function makeCameraAt(pos: [number, number, number], target: [number, number, number]): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(45, 16 / 9, 0.1, 100);
  cam.position.set(...pos);
  cam.lookAt(...target);
  cam.updateMatrixWorld(true);
  return cam;
}

describe('Spatial Layered Architectural Drawing (Foreground / Midground / Background + Parallax + Bookmarks + Reload)', () => {
  it('creates 3 depth planes, draws architectural strokes at distinct depths, shifts plane depth along normal, exhibits true camera parallax, transitions bookmarks, and persists across reload', () => {
    const camFront = makeCameraAt([0, 0, 10], [0, 0, 0]);
    const target = new THREE.Vector3(0, 0, 0);
    const mgr = new CanvasPlaneManager();

    // 1. Create Background (-2.0), Midground (0.0), Foreground (+2.0) planes
    const bg = mgr.createViewAlignedCanvas(camFront, new THREE.Vector3(0, 0, -2), 'Background');
    const mid = mgr.createViewAlignedCanvas(camFront, target, 'Midground');
    const fg = mgr.createViewAlignedCanvas(camFront, new THREE.Vector3(0, 0, 2), 'Foreground');

    expect(mgr.getCanvasDepthAlongNormal(bg.id)).toBeCloseTo(-2, 3);
    expect(mgr.getCanvasDepthAlongNormal(mid.id)).toBeCloseTo(0, 3);
    expect(mgr.getCanvasDepthAlongNormal(fg.id)).toBeCloseTo(2, 3);

    // 2. Raycast & draw synthetic architectural pillars on each plane
    const rayCenter = new THREE.Ray(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, -1));
    mgr.setActiveCanvas(bg.id);
    const hitBg = mgr.raycastActiveCanvas(rayCenter)!;
    mgr.setActiveCanvas(mid.id);
    const hitMid = mgr.raycastActiveCanvas(rayCenter)!;
    mgr.setActiveCanvas(fg.id);
    const hitFg = mgr.raycastActiveCanvas(rayCenter)!;

    expect(hitBg.worldPos[2]).toBeCloseTo(-2, 3);
    expect(hitMid.worldPos[2]).toBeCloseTo(0, 3);
    expect(hitFg.worldPos[2]).toBeCloseTo(2, 3);

    // 3. Verify true parallax shift when orbiting camera to oblique angle
    const camOblique = makeCameraAt([6, 1.5, 8], [0, 0, 0]);
    const projScreenX = (world: [number, number, number], cam: THREE.PerspectiveCamera) => {
      const v = new THREE.Vector3(...world).project(cam);
      return v.x;
    };
    // From front camera, all three overlap at screen X = 0
    expect(projScreenX(hitBg.worldPos, camFront)).toBeCloseTo(0, 4);
    expect(projScreenX(hitMid.worldPos, camFront)).toBeCloseTo(0, 4);
    expect(projScreenX(hitFg.worldPos, camFront)).toBeCloseTo(0, 4);
    // From oblique camera, foreground shifts significantly differently from background (true 3D parallax!)
    const xBg = projScreenX(hitBg.worldPos, camOblique);
    const xMid = projScreenX(hitMid.worldPos, camOblique);
    const xFg = projScreenX(hitFg.worldPos, camOblique);
    expect(Math.abs(xFg - xBg)).toBeGreaterThan(0.25);
    expect((xFg - xMid) * (xMid - xBg)).toBeGreaterThan(0);

    // 4. Shift Foreground depth closer (+1.0) along its facing normal
    expect(mgr.shiftCanvasDepth(fg.id, 1.0)).toBe(true);
    expect(mgr.getCanvasDepthAlongNormal(fg.id)).toBeCloseTo(3.0, 3);
    const worldAfterShift = mgr.canvasLocalToWorld(fg.id, hitFg.localPos)!;
    expect(worldAfterShift[2]).toBeCloseTo(3.0, 3);

    // 5. Save two camera bookmarks and verify smooth transition interpolation
    const seq = new BookmarkSequencer();
    const baseEnv = createDefaultProject('env-tmp', 'tmp').environment;
    const bm1 = seq.addBookmark({
      name: 'Front Arch View',
      camera: { target: [0, 0, 0], azimuth: 0, polar: Math.PI / 2, distance: 10, fov: 45 },
      thumbnailDataUrl: null,
      transitionMs: 1200,
    });
    const bm2 = seq.addBookmark({
      name: 'Oblique Parallax View',
      camera: { target: [0, 0, 0], azimuth: 0.65, polar: 1.35, distance: 11, fov: 45 },
      thumbnailDataUrl: null,
      transitionMs: 1200,
    });
    expect(bm1.id).toBeTruthy();
    seq.flyToBookmark(
      bm2.id,
      { target: [0, 0, 0], azimuth: 0, polar: Math.PI / 2, distance: 10, fov: 45 },
      baseEnv,
    );
    const midTick = seq.tick(0.6); // halfway through 1.2s transition
    expect(midTick).not.toBeNull();
    expect(midTick!.camera.azimuth).toBeGreaterThan(0.15);
    expect(midTick!.camera.azimuth).toBeLessThan(0.55);

    // 6. Save & Reload (.gurat round-trip) preserving 3 depth planes, strokes, and bookmarks -> then edit after reload
    const proj = createDefaultProject('spatial-arch', 'Spatial Arch');
    const serializedCanvases = mgr.serialize();
    proj.canvases = serializedCanvases.canvases;
    proj.activeCanvasId = serializedCanvases.activeCanvasId;
    proj.bookmarks = seq.serialize();
    const fgStroke: StrokeData = {
      id: 'stroke-fg',
      groupId: proj.activeGroupId,
      guideId: null,
      canvasId: fg.id,
      canvasLayerId: fg.activeLayerId,
      brushId: 'technical-pen',
      size: 0.03,
      material: createDefaultMaterial(),
      points: [
        { position: [-1, -1, 0], normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: 0 },
        { position: [-1, 1, 0], normal: [0, 0, 1], pressure: 0.8, tilt: [0, 0], t: 1 },
      ],
    };
    proj.strokes = [fgStroke];

    const rawJson = serializeGuratProject(proj);
    const reloaded = deserializeGuratProject(rawJson);
    expect(reloaded.ok).toBe(true);
    if (!reloaded.ok) return;

    const mgrReloaded = new CanvasPlaneManager();
    mgrReloaded.hydrate({
      canvases: reloaded.project.canvases,
      activeCanvasId: reloaded.project.activeCanvasId,
    });
    expect(mgrReloaded.getCanvases()).toHaveLength(3);
    expect(reloaded.project.bookmarks).toHaveLength(2);
    expect(reloaded.project.strokes[0].canvasId).toBe(fg.id);

    // Edit depth AFTER reload
    expect(mgrReloaded.shiftCanvasDepth(fg.id, -0.5)).toBe(true);
    expect(mgrReloaded.getCanvasDepthAlongNormal(fg.id)).toBeCloseTo(2.5, 3);

    mgr.dispose();
    mgrReloaded.dispose();
  });

  it('exposes 3-Depth Stack, Free 3D exit, Plane Depth Closer/Farther, and Move Selected Here in CanvasesRail UI', () => {
    const createDepthStack = vi.fn();
    const shiftCanvasDepth = vi.fn();
    const moveSelectedStrokesToActiveCanvas = vi.fn();
    const setActiveCanvas = vi.fn();

    const snap = {
      ...createDefaultEngineSnapshot(),
      activeCanvasId: 'canvas-1',
      selectedStrokeIds: ['stroke-1'],
      canvases: [
        {
          id: 'canvas-1',
          name: 'Midground',
          visible: true,
          locked: false,
          position: [0, 0, 1.2] as [number, number, number],
          rotation: [0, 0, 0] as [number, number, number],
          scale: [1, 1, 1] as [number, number, number],
          width: 4,
          height: 3,
          clipToBounds: false,
          layers: [
            {
              id: 'layer-1',
              name: 'Layer 1',
              visible: true,
              locked: false,
              opacity: 1,
              isReference: false,
            },
          ],
          activeLayerId: 'layer-1',
        },
      ],
    };

    const engine = {
      getSnapshot: () => snap,
      events: { on: () => () => {} },
      createDepthStack,
      shiftCanvasDepth,
      moveSelectedStrokesToActiveCanvas,
      setActiveCanvas,
      createCanvasPlane: vi.fn(),
      createPortalFrame: vi.fn(),
    } as unknown as GuratEngine;

    const detach = useGuratStore.getState().attachEngine(engine);
    act(() => {
      useGuratStore.setState({ canvasesRailOpen: true, layersCanvasId: 'canvas-1' });
    });

    render(<CanvasesRail />);

    // Depth badge & Plane Depth readout
    expect(screen.getByLabelText('Canvas plane depth').textContent).toContain('+1.20');

    // Farther (-) / Closer (+) depth shift
    fireEvent.click(screen.getByRole('button', { name: 'Push canvas farther' }));
    expect(shiftCanvasDepth).toHaveBeenCalledWith('canvas-1', -0.6);
    fireEvent.click(screen.getByRole('button', { name: 'Pull canvas closer' }));
    expect(shiftCanvasDepth).toHaveBeenCalledWith('canvas-1', 0.6);

    // Move selected strokes to this canvas
    fireEvent.click(screen.getByRole('button', { name: 'Move selected strokes to this canvas' }));
    expect(moveSelectedStrokesToActiveCanvas).toHaveBeenCalledTimes(1);

    // Open New Canvas menu and trigger 3-Depth Stack
    fireEvent.click(screen.getByRole('button', { name: 'New canvas' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '3-Depth Stack' }));
    expect(createDepthStack).toHaveBeenCalledTimes(1);

    // Exit back to Free 3D
    fireEvent.click(screen.getByRole('button', { name: 'Return to Free 3D' }));
    expect(setActiveCanvas).toHaveBeenCalledWith(null);

    detach();
  });
});
