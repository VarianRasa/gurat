import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  createDefaultMaterial,
  createDefaultSmartSnapConfig,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../../../src/engine/core/types';
import {
  applySmoothEndSnapTransition,
  computeStrokeAnchorWorldPoint,
  findScreenSpaceStrokeSnap,
  getSnapRadiusPxForPointer,
  sanitizeSmartSnapConfig,
  type ScreenSpaceSnapStroke,
} from '../../../src/engine/tools/StrokeSnapEngine';

function projectPointToViewport(
  point: Vec3,
  camera: THREE.Camera,
  width: number,
  height: number,
): [number, number] {
  camera.updateMatrixWorld();
  const v = new THREE.Vector3(point[0], point[1], point[2]).project(camera);
  return [(v.x * 0.5 + 0.5) * width, (-v.y * 0.5 + 0.5) * height];
}

function makePoint(pos: Vec3): StrokePoint {
  return {
    position: [...pos] as Vec3,
    normal: [0, 0, 1],
    pressure: 0.7,
    tilt: [0, 0],
    t: 0,
  };
}

describe('StrokeSnapEngine (Smart 3D Snap & Depth Lock)', () => {
  const viewportWidth = 1280;
  const viewportHeight = 720;

  it('snaps accurately across rotated and zoomed perspective angles even far from camera target', () => {
    const camera = new THREE.PerspectiveCamera(45, viewportWidth / viewportHeight, 0.1, 100);
    // Orbited & zoomed camera looking at origin, while the target stroke sits far forward at z = 2.4
    camera.position.set(4.5, 2.8, 6.2);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const targetEnd: Vec3 = [1.2, 0.6, 2.4];
    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'stroke-far-from-origin',
        points: [{ position: [-0.8, 0.6, 2.4] }, { position: targetEnd }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];

    const [sx, sy] = projectPointToViewport(targetEnd, camera, viewportWidth, viewportHeight);
    const config = { ...createDefaultSmartSnapConfig(), snapToEndpoints: true };

    // Offset by 6px on screen (mouse radius 14px)
    const match = findScreenSpaceStrokeSnap({
      pointerX: sx + 6,
      pointerY: sy - 4,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'mouse',
      config,
      strokes,
    });

    expect(match).not.toBeNull();
    expect(match?.kind).toBe('endpoint');
    expect(match?.strokeId).toBe('stroke-far-from-origin');
    expect(match?.worldPos[0]).toBeCloseTo(targetEnd[0], 4);
    expect(match?.worldPos[1]).toBeCloseTo(targetEnd[1], 4);
    expect(match?.worldPos[2]).toBeCloseTo(targetEnd[2], 4);
  });

  it('uses perspective-correct interpolation along steeply foreshortened 3D lines', () => {
    const camera = new THREE.PerspectiveCamera(50, viewportWidth / viewportHeight, 0.1, 100);
    camera.position.set(0, 0, 6);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Line plunging deep in Z from near camera (z = 4) to far away (z = -4)
    const pA: Vec3 = [-1.0, 0.0, 4.0];
    const pB: Vec3 = [2.5, 0.0, -4.0];
    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'foreshortened',
        points: [{ position: pA }, { position: pB }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];

    const [ax, ay] = projectPointToViewport(pA, camera, viewportWidth, viewportHeight);
    const [bx, by] = projectPointToViewport(pB, camera, viewportWidth, viewportHeight);
    // Query exact midpoint in 2D screen space
    const midSx = (ax + bx) * 0.5;
    const midSy = (ay + by) * 0.5;

    const match = findScreenSpaceStrokeSnap({
      pointerX: midSx,
      pointerY: midSy,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'pen',
      config: createDefaultSmartSnapConfig(),
      strokes,
    });

    expect(match).not.toBeNull();
    expect(match?.kind).toBe('on-stroke');

    // Re-project the snapped 3D point back to screen: it MUST match the queried screen pixel
    const [reSx, reSy] = projectPointToViewport(
      match!.worldPos,
      camera,
      viewportWidth,
      viewportHeight,
    );
    expect(Math.hypot(reSx - midSx, reSy - midSy)).toBeLessThan(0.5);
  });

  it('uses wider adaptive magnet radius for touch than stylus and mouse', () => {
    const camera = new THREE.PerspectiveCamera(45, viewportWidth / viewportHeight, 0.1, 100);
    camera.position.set(0, 0, 8);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const p: Vec3 = [0, 0, 1];
    const [sx, sy] = projectPointToViewport(p, camera, viewportWidth, viewportHeight);
    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'single-line',
        points: [{ position: [-1, 0, 1] }, { position: p }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];
    const config = createDefaultSmartSnapConfig(); // mouse: 14, stylus: 16, touch: 26

    // 22px away: Touch should catch it, Stylus & Mouse should NOT
    const touchMatch = findScreenSpaceStrokeSnap({
      pointerX: sx + 22,
      pointerY: sy,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'touch',
      config,
      strokes,
    });
    const stylusMatch = findScreenSpaceStrokeSnap({
      pointerX: sx + 22,
      pointerY: sy,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'pen',
      config,
      strokes,
    });
    const mouseMatch = findScreenSpaceStrokeSnap({
      pointerX: sx + 22,
      pointerY: sy,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'mouse',
      config,
      strokes,
    });

    expect(touchMatch).not.toBeNull();
    expect(stylusMatch).toBeNull();
    expect(mouseMatch).toBeNull();
    expect(getSnapRadiusPxForPointer(config, 'touch')).toBeGreaterThan(
      getSnapRadiusPxForPointer(config, 'pen'),
    );
  });

  it('prefers front-most 3D stroke when two strokes overlap on screen', () => {
    const camera = new THREE.PerspectiveCamera(45, viewportWidth / viewportHeight, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'back-stroke',
        points: [{ position: [-2, 0, -3] }, { position: [2, 0, -3] }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
      {
        id: 'front-stroke',
        points: [{ position: [0, -2, 2.5] }, { position: [0, 2, 2.5] }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];

    const [cx, cy] = projectPointToViewport([0, 0, 0], camera, viewportWidth, viewportHeight);
    const match = findScreenSpaceStrokeSnap({
      pointerX: cx,
      pointerY: cy,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'mouse',
      config: createDefaultSmartSnapConfig(),
      strokes,
    });

    expect(match).not.toBeNull();
    expect(match?.strokeId).toBe('front-stroke');
    expect(match?.worldPos[2]).toBeCloseTo(2.5, 3);
  });

  it('prioritizes open endpoints over nearby mid-segments when snapToEndpoints is enabled', () => {
    const camera = new THREE.PerspectiveCamera(45, viewportWidth / viewportHeight, 0.1, 100);
    camera.position.set(0, 0, 8);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'line-a',
        points: [{ position: [-2, 0, 0] }, { position: [0, 0, 0] }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];

    const [ex, ey] = projectPointToViewport([0, 0, 0], camera, viewportWidth, viewportHeight);
    const config = { ...createDefaultSmartSnapConfig(), snapToEndpoints: true };

    // 7px to the left sits directly ON the segment, while 7px away from endpoint [0,0,0]
    const match = findScreenSpaceStrokeSnap({
      pointerX: ex - 7,
      pointerY: ey + 1,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'mouse',
      config,
      strokes,
    });

    expect(match).not.toBeNull();
    expect(match?.kind).toBe('endpoint');
    expect(match?.worldPos[0]).toBeCloseTo(0, 4);
  });

  it('respects ignoreNearScreenPoint so newly started strokes do not self-glue to origin', () => {
    const camera = new THREE.PerspectiveCamera(45, viewportWidth / viewportHeight, 0.1, 100);
    camera.position.set(0, 0, 8);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const strokes: ScreenSpaceSnapStroke[] = [
      {
        id: 'anchor-line',
        points: [{ position: [-2, 0, 0] }, { position: [0, 0, 0] }],
        canvasMatrixWorld: null,
        sameActiveCanvas: false,
      },
    ];

    const [ex, ey] = projectPointToViewport([0, 0, 0], camera, viewportWidth, viewportHeight);
    const match = findScreenSpaceStrokeSnap({
      pointerX: ex + 2,
      pointerY: ey,
      viewportWidth,
      viewportHeight,
      camera,
      pointerType: 'mouse',
      config: createDefaultSmartSnapConfig(),
      strokes,
      ignoreNearScreenPoint: { x: ex, y: ey, minDistancePx: 20 },
    });

    expect(match).toBeNull();
  });

  it('smoothly blends stroke tail onto target 3D point without moving index 0', () => {
    const pts: StrokePoint[] = [
      makePoint([0, 0, 0]),
      makePoint([0.25, 0, 0]),
      makePoint([0.5, 0, 0]),
      makePoint([0.75, 0, 0]),
      makePoint([1.0, 0, 0]),
    ];

    const changed = applySmoothEndSnapTransition(pts, [1.05, 0.1, 0.6], 4);
    expect(changed).toBe(true);
    // Start point preserved untouched
    expect(pts[0].position).toEqual([0, 0, 0]);
    // Final point lands exactly on target
    expect(pts[4].position).toEqual([1.05, 0.1, 0.6]);
    // Intermediate points progress monotonically in Z
    expect(pts[1].position[2]).toBeGreaterThan(0);
    expect(pts[2].position[2]).toBeGreaterThan(pts[1].position[2]);
    expect(pts[3].position[2]).toBeGreaterThan(pts[2].position[2]);
    expect(pts[4].position[2]).toBeGreaterThan(pts[3].position[2]);
  });

  it('computes stroke anchor world point and sanitizes smart snap bounds', () => {
    const stroke: StrokeData = {
      id: 's1',
      groupId: 'g1',
      guideId: null,
      brushId: 'pencil',
      size: 0.04,
      material: createDefaultMaterial(),
      points: [makePoint([0, 0, 0]), makePoint([2, 4, 6]), makePoint([4, 8, 12])],
    };

    const anchor = computeStrokeAnchorWorldPoint(stroke);
    expect(anchor).toEqual([2, 4, 6]);

    const mat = new THREE.Matrix4().makeTranslation(10, 0, -5);
    const transformed = computeStrokeAnchorWorldPoint(stroke, mat);
    expect(transformed).toEqual([12, 4, 1]);

    const sanitized = sanitizeSmartSnapConfig(
      { mouseRadiusPx: 999, touchRadiusPx: 2, stylusRadiusPx: 22 },
      createDefaultSmartSnapConfig(),
    );
    expect(sanitized.mouseRadiusPx).toBe(40);
    expect(sanitized.touchRadiusPx).toBe(10);
    expect(sanitized.stylusRadiusPx).toBe(22);
  });
});
