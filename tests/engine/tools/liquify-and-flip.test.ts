import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import {
  createDefaultMaterial,
  type FillPolygonData,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../../../src/engine/core/types';
import {
  buildFillGeometry,
  computePlaneBasis,
} from '../../../src/engine/fills/FillGeometryBuilder';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import {
  deformFillContour3D,
  deformStrokePoints3D,
  liquifyFalloff,
} from '../../../src/engine/tools/LiquifyMath';
import {
  ToolController,
  type ToolControllerHost,
} from '../../../src/engine/tools/ToolController';

function makePoint(x: number, y = 0, z = 0, t = 0): StrokePoint {
  return {
    position: [x, y, z],
    normal: [0, 0, 1],
    pressure: 0.8,
    tilt: [0, 0],
    t,
  };
}

function makeStroke(
  id: string,
  positions: Vec3[],
  overrides?: Partial<Omit<StrokeData, 'id' | 'points'>>,
): StrokeData {
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    ...(overrides?.canvasId !== undefined ? { canvasId: overrides.canvasId } : {}),
    ...(overrides?.canvasLayerId !== undefined ? { canvasLayerId: overrides.canvasLayerId } : {}),
    brushId: overrides?.brushId ?? 'technical-pen',
    size: overrides?.size ?? 0.1,
    material: overrides?.material ? { ...overrides.material } : createDefaultMaterial(),
    points: positions.map((pos, idx) =>
      makePoint(
        pos[0],
        pos[1],
        pos[2],
        positions.length <= 1 ? 0 : idx / (positions.length - 1),
      ),
    ),
  };
}

function makeFill(id: string, overrides?: Partial<FillPolygonData>): FillPolygonData {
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
          [0, 0],
          [2, 0],
          [2, 2],
          [0, 2],
        ],
    ...(overrides?.holes
      ? { holes: overrides.holes.map((h) => h.map(([u, v]) => [u, v] as [number, number])) }
      : {}),
    material: overrides?.material
      ? { ...overrides.material }
      : { ...createDefaultMaterial(), color: '#3b82f6', mode: 'shadeless' },
  };
}

function fillRingWorld(fill: FillPolygonData, ring: ReadonlyArray<[number, number]>, matrix?: THREE.Matrix4): Vec3[] {
  const basis = computePlaneBasis(fill.planeNormal, fill.planeTangent);
  const v = new THREE.Vector3();
  return ring.map(([u, w]) => {
    v.set(
      fill.planeOrigin[0] + basis.tangent.x * u + basis.bitangent.x * w,
      fill.planeOrigin[1] + basis.tangent.y * u + basis.bitangent.y * w,
      fill.planeOrigin[2] + basis.tangent.z * u + basis.bitangent.z * w,
    );
    if (matrix) v.applyMatrix4(matrix);
    return [v.x, v.y, v.z] as Vec3;
  });
}

function createHarness() {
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
    addStroke: (s) => {
      strokes.set(s.id, s);
    },
    removeStroke: (id) => {
      strokes.delete(id);
    },
    replaceStroke: (s) => {
      strokes.set(s.id, s);
    },
    getFills: () => fills,
    addFill: (f) => {
      fills.set(f.id, f);
    },
    removeFill: (id) => {
      fills.delete(id);
    },
    replaceFill: (f) => {
      fills.set(f.id, f);
    },
  };

  const controller = new ToolController(host);
  return { history, stage, guides, canvases, strokes, fills, controller };
}

function signedArea2D(ring: ReadonlyArray<[number, number]>): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum * 0.5;
}

describe('LiquifyMath', () => {
  it('computes smooth radial falloff w = (1 - (d/r)^2)^2 and 0 outside radius', () => {
    expect(liquifyFalloff(0, 2)).toBeCloseTo(1, 6);
    expect(liquifyFalloff(1, 2)).toBeCloseTo(0.5625, 6);
    expect(liquifyFalloff(2, 2)).toBe(0);
    expect(liquifyFalloff(3, 2)).toBe(0);
    expect(liquifyFalloff(0.5, 0)).toBe(0);
    expect(liquifyFalloff(0.5, -1)).toBe(0);
  });

  it('deformStrokePoints3D push moves points inside radius smoothly and leaves outside untouched', () => {
    const pts = [
      makePoint(0, 0, 0, 0),
      makePoint(0.5, 0, 0, 0.33),
      makePoint(1.5, 0, 0, 0.66),
      makePoint(2.5, 0, 0, 1),
    ];
    const result = deformStrokePoints3D(pts, {
      mode: 'push',
      center: [0, 0, 0],
      delta: [0, 1, 0],
      radius: 1.0,
      strength: 0.5,
    });

    expect(result.changed).toBe(true);
    // Center point moves full delta * strength = 0.5
    expect(result.points[0].position[1]).toBeCloseTo(0.5, 6);
    // Mid-radius point moves less than center (0.5 * 0.5625 = 0.28125)
    expect(result.points[1].position[1]).toBeCloseTo(0.28125, 6);
    // Points outside radius stay completely untouched
    expect(result.points[2].position).toEqual([1.5, 0, 0]);
    expect(result.points[3].position).toEqual([2.5, 0, 0]);
    // Input array is not mutated
    expect(pts[0].position).toEqual([0, 0, 0]);
  });

  it('deformStrokePoints3D pinch pulls inward and invertPinch expands outward without NaN', () => {
    const pts = [
      makePoint(0, 0, 0, 0),
      makePoint(0.5, 0, 0, 0.5),
      makePoint(-0.5, 0, 0, 1),
    ];

    const pinched = deformStrokePoints3D(pts, {
      mode: 'pinch',
      center: [0, 0, 0],
      delta: [0, 0, 0],
      radius: 1.0,
      strength: 0.8,
      invertPinch: false,
    });
    expect(pinched.changed).toBe(true);
    expect(pinched.points[0].position).toEqual([0, 0, 0]);
    expect(pinched.points[1].position[0]).toBeLessThan(0.5);
    expect(pinched.points[1].position[0]).toBeGreaterThan(0);
    expect(pinched.points[2].position[0]).toBeGreaterThan(-0.5);
    expect(pinched.points[2].position[0]).toBeLessThan(0);

    const expanded = deformStrokePoints3D(pts, {
      mode: 'pinch',
      center: [0, 0, 0],
      delta: [0, 0, 0],
      radius: 1.0,
      strength: 0.8,
      invertPinch: true,
    });
    expect(expanded.changed).toBe(true);
    expect(expanded.points[0].position).toEqual([0, 0, 0]);
    expect(expanded.points[1].position[0]).toBeGreaterThan(0.5);
    expect(expanded.points[2].position[0]).toBeLessThan(-0.5);
    for (const pt of [...pinched.points, ...expanded.points]) {
      expect(pt.position.every(Number.isFinite)).toBe(true);
    }
  });

  it('deformStrokePoints3D comb smooths jagged zigzag points along drag direction', () => {
    const zigzag = [
      makePoint(0.0, 0.0, 0, 0),
      makePoint(0.2, 0.5, 0, 0.2),
      makePoint(0.4, -0.5, 0, 0.4),
      makePoint(0.6, 0.5, 0, 0.6),
      makePoint(0.8, -0.5, 0, 0.8),
      makePoint(1.0, 0.0, 0, 1.0),
    ];

    const originalRoughness = zigzag
      .slice(1, -1)
      .reduce((acc, p) => acc + Math.abs(p.position[1]), 0);

    const result = deformStrokePoints3D(zigzag, {
      mode: 'comb',
      center: [0.5, 0, 0],
      delta: [0.25, 0, 0],
      radius: 1.2,
      strength: 0.9,
    });

    expect(result.changed).toBe(true);
    const nextRoughness = result.points
      .slice(1, -1)
      .reduce((acc, p) => acc + Math.abs(p.position[1]), 0);
    expect(nextRoughness).toBeLessThan(originalRoughness * 0.6);
    // Combed points drift forward along +X drag direction
    expect(result.points[2].position[0]).toBeGreaterThan(zigzag[2].position[0]);
    expect(result.points[3].position[0]).toBeGreaterThan(zigzag[3].position[0]);
    for (const pt of result.points) {
      expect(pt.position.every(Number.isFinite)).toBe(true);
    }
  });

  it('deformFillContour3D pushes contour and hole vertices cleanly without NaN and respects worldMatrix', () => {
    const fill = makeFill('f1', {
      contour: [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ],
      holes: [
        [
          [-0.4, -0.4],
          [-0.4, 0.4],
          [0.4, 0.4],
          [0.4, -0.4],
        ],
      ],
    });

    const pushed = deformFillContour3D(fill, {
      mode: 'push',
      center: [1, 1, 0],
      delta: [0.5, 0.25, 0],
      radius: 0.8,
      strength: 1.0,
    });
    expect(pushed.changed).toBe(true);
    expect(pushed.fill.contour[2][0]).toBeCloseTo(1.5, 6);
    expect(pushed.fill.contour[2][1]).toBeCloseTo(1.25, 6);
    expect(pushed.fill.contour[0]).toEqual([-1, -1]);
    for (const [u, v] of pushed.fill.contour) {
      expect(Number.isFinite(u) && Number.isFinite(v)).toBe(true);
    }

    // Canvas-owned fill with translated + rotated + scaled worldMatrix
    const canvasMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(4, 1, -2),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 2, 0)),
      new THREE.Vector3(2, 2, 2),
    );
    const localHoleCorner = fill.holes![0][2]; // (0.4, 0.4)
    const worldBefore = fillRingWorld(fill, [localHoleCorner], canvasMatrix)[0];
    const pushedCanvas = deformFillContour3D(
      fill,
      {
        mode: 'push',
        center: worldBefore,
        delta: [0, 0.4, 0],
        radius: 0.5,
        strength: 1.0,
      },
      canvasMatrix,
    );
    expect(pushedCanvas.changed).toBe(true);
    const worldAfter = fillRingWorld(pushedCanvas.fill, [pushedCanvas.fill.holes![0][2]], canvasMatrix)[0];
    // World Y moved +0.4 (local Y moved +0.2 due to canvas scale 2)
    expect(worldAfter[1] - worldBefore[1]).toBeCloseTo(0.4, 5);
    expect(pushedCanvas.fill.holes![0][2][1] - localHoleCorner[1]).toBeCloseTo(0.2, 5);
    expect(pushedCanvas.fill.contour[0]).toEqual([-1, -1]);
  });
});

describe('ToolController Liquify & Flip', () => {
  it('commits multiple applyLiquifyStep calls as ONE atomic Undo step and restores on Undo', () => {
    const { controller, strokes, fills, history } = createHarness();
    strokes.set('s1', makeStroke('s1', [[0, 0, 0], [0.5, 0, 0], [2, 0, 0]]));
    fills.set('f1', makeFill('f1', {
      contour: [[0, 0], [1, 0], [1, 1], [0, 1]],
      holes: [[[0.25, 0.25], [0.25, 0.75], [0.75, 0.75], [0.75, 0.25]]],
    }));

    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [0, 0, 0],
      delta: [0, 0.3, 0],
      radius: 1.0,
      strength: 1.0,
    })).toBe(true);
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [0.3, 0.3, 0],
      delta: [0, 0.4, 0],
      radius: 1.0,
      strength: 1.0,
    })).toBe(true);
    expect(controller.commitLiquifySession()).toBe(true);

    const movedStrokeY = strokes.get('s1')!.points[0].position[1];
    const movedFillY = fills.get('f1')!.contour[0][1];
    expect(movedStrokeY).toBeGreaterThan(0.5);
    expect(movedFillY).toBeGreaterThan(0.5);
    expect(history.canUndo()).toBe(true);

    history.undo();
    expect(strokes.get('s1')!.points[0].position).toEqual([0, 0, 0]);
    expect(fills.get('f1')!.contour[0]).toEqual([0, 0]);
    // Only ONE undo entry was pushed for the whole drag
    expect(history.canUndo()).toBe(false);

    history.redo();
    expect(strokes.get('s1')!.points[0].position[1]).toBeCloseTo(movedStrokeY, 6);
    expect(fills.get('f1')!.contour[0][1]).toBeCloseTo(movedFillY, 6);
  });

  it('commits hole-only fill Liquify deformation atomically', () => {
    const { controller, fills, history } = createHarness();
    fills.set('f-hole', makeFill('f-hole', {
      contour: [[-5, -5], [5, -5], [5, 5], [-5, 5]],
      holes: [[[-0.5, -0.5], [-0.5, 0.5], [0.5, 0.5], [0.5, -0.5]]],
    }));

    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [0.5, 0.5, 0],
      delta: [0.2, 0.2, 0],
      radius: 0.5,
      strength: 1.0,
    })).toBe(true);
    expect(controller.commitLiquifySession()).toBe(true);

    expect(fills.get('f-hole')!.holes![0][2][0]).toBeCloseTo(0.7, 6);
    history.undo();
    expect(fills.get('f-hole')!.holes![0][2]).toEqual([0.5, 0.5]);
  });

  it('cancelLiquifySession restores exact pre-drag geometry and pushes no undo command', () => {
    const { controller, strokes, fills, history } = createHarness();
    strokes.set('s1', makeStroke('s1', [[0, 0, 0], [0.5, 0, 0]]));
    fills.set('f1', makeFill('f1', { contour: [[0, 0], [1, 0], [1, 1], [0, 1]] }));

    controller.beginLiquifySession();
    controller.applyLiquifyStep({
      mode: 'push',
      center: [0, 0, 0],
      delta: [0, 0.6, 0],
      radius: 1.0,
      strength: 1.0,
    });
    expect(strokes.get('s1')!.points[0].position[1]).toBeCloseTo(0.6, 6);
    expect(fills.get('f1')!.contour[0][1]).toBeCloseTo(0.6, 6);

    controller.cancelLiquifySession();
    expect(strokes.get('s1')!.points[0].position).toEqual([0, 0, 0]);
    expect(fills.get('f1')!.contour[0]).toEqual([0, 0]);
    expect(history.canUndo()).toBe(false);
  });

  it('cancels active LiquifySession safely on setTool, setSelection, clearSelection, and deleteSelected', () => {
    const { controller, strokes, history } = createHarness();
    strokes.set('s1', makeStroke('s1', [[0, 0, 0], [0.5, 0, 0]]));

    const triggers: Array<() => void> = [
      () => controller.setTool('draw'),
      () => controller.setSelection(['s1']),
      () => controller.clearSelection(),
      () => {
        controller.setSelection(['s1']);
        controller.beginLiquifySession();
        controller.applyLiquifyStep({
          mode: 'push',
          center: [0, 0, 0],
          delta: [0, 0.4, 0],
          radius: 1.0,
          strength: 1.0,
        });
        controller.deleteSelected();
        history.undo();
      },
    ];

    for (let i = 0; i < triggers.length; i++) {
      if (i < 3) {
        controller.beginLiquifySession();
        controller.applyLiquifyStep({
          mode: 'push',
          center: [0, 0, 0],
          delta: [0, 0.4, 0],
          radius: 1.0,
          strength: 1.0,
        });
        expect(strokes.get('s1')!.points[0].position[1]).toBeCloseTo(0.4, 6);
        triggers[i]();
        expect(strokes.get('s1')!.points[0].position).toEqual([0, 0, 0]);
      } else {
        triggers[i]();
        expect(strokes.get('s1')!.points[0].position).toEqual([0, 0, 0]);
      }
    }
  });

  it('mirrors both brush center and exact unnormalized brush delta when Live Mirror is enabled', () => {
    const { controller, strokes } = createHarness();
    strokes.set('right', makeStroke('right', [[2, 0, 0], [2.5, 0, 0]]));
    strokes.set('left', makeStroke('left', [[-2, 0, 0], [-2.5, 0, 0]]));
    controller.setMirror({
      enabled: true,
      axis: 'x',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
    });

    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [2, 0, 0],
      delta: [0.25, 0.1, 0],
      radius: 0.6,
      strength: 1.0,
    })).toBe(true);
    controller.commitLiquifySession();

    // Right point moves +0.25 in X, +0.1 in Y
    expect(strokes.get('right')!.points[0].position[0]).toBeCloseTo(2.25, 6);
    expect(strokes.get('right')!.points[0].position[1]).toBeCloseTo(0.1, 6);
    // Mirrored left point moves -0.25 in X (exact magnitude, NOT -1.0!), +0.1 in Y
    expect(strokes.get('left')!.points[0].position[0]).toBeCloseTo(-2.25, 6);
    expect(strokes.get('left')!.points[0].position[1]).toBeCloseTo(0.1, 6);
  });

  it('respects Group Lock, Guide Isolation, and selection scoping during Liquify', () => {
    const { controller, stage, guides, strokes } = createHarness();
    const lockedGroup = stage.createGroup('Locked');
    stage.setGroupLocked(lockedGroup.id, true);

    guides.hydrate({
      guides: [
        {
          id: 'guide-a',
          name: 'A',
          type: 'primitive',
          primitiveKind: 'sphere',
          visible: true,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
        {
          id: 'guide-b',
          name: 'B',
          type: 'primitive',
          primitiveKind: 'sphere',
          visible: true,
          position: [0, 0, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
        },
      ],
      activeGuideId: 'guide-a',
      defaultPlaneMode: 'ground',
      guideLock: false,
      isolate: true,
    });

    strokes.set('locked', makeStroke('locked', [[0, 0, 0]], { groupId: lockedGroup.id, guideId: 'guide-a' }));
    strokes.set('other-guide', makeStroke('other-guide', [[0, 0, 0]], { groupId: 'group-1', guideId: 'guide-b' }));
    strokes.set('ok-1', makeStroke('ok-1', [[0, 0, 0]], { groupId: 'group-1', guideId: 'guide-a' }));
    strokes.set('ok-2', makeStroke('ok-2', [[0.1, 0, 0]], { groupId: 'group-1', guideId: 'guide-a' }));

    // Empty selection -> deforms all accessible strokes (ok-1 and ok-2), skips locked & other-guide
    controller.beginLiquifySession();
    controller.applyLiquifyStep({
      mode: 'push',
      center: [0, 0, 0],
      delta: [0, 0.3, 0],
      radius: 1.0,
      strength: 1.0,
    });
    controller.commitLiquifySession();

    expect(strokes.get('locked')!.points[0].position).toEqual([0, 0, 0]);
    expect(strokes.get('other-guide')!.points[0].position).toEqual([0, 0, 0]);
    expect(strokes.get('ok-1')!.points[0].position[1]).toBeCloseTo(0.3, 6);
    expect(strokes.get('ok-2')!.points[0].position[1]).toBeGreaterThan(0.2);

    // Non-empty selection -> deforms ONLY selected accessible stroke (ok-1)
    const ok2Before = strokes.get('ok-2')!.points[0].position[1];
    controller.setSelection(['ok-1']);
    controller.beginLiquifySession();
    controller.applyLiquifyStep({
      mode: 'push',
      center: [0, 0.3, 0],
      delta: [0, 0.2, 0],
      radius: 1.0,
      strength: 1.0,
    });
    controller.commitLiquifySession();

    expect(strokes.get('ok-1')!.points[0].position[1]).toBeCloseTo(0.5, 6);
    expect(strokes.get('ok-2')!.points[0].position[1]).toBeCloseTo(ok2Before, 6);
  });

  it('keeps canvas-owned strokes & fills in canvas-local space during Liquify without drift', () => {
    const { controller, canvases, strokes, fills } = createHarness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(10, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    const canvas = canvases.createViewAlignedCanvas(camera, new THREE.Vector3(2, 1, 0), 'Side Canvas');
    canvases.transformCanvas(canvas.id, [2, 1, 0], [0, Math.PI / 2, 0], [2, 2, 2]);
    const layerId = canvas.activeLayerId;

    strokes.set('cs1', makeStroke('cs1', [[0, 0, 0], [0.5, 0, 0]], {
      canvasId: canvas.id,
      canvasLayerId: layerId,
    }));
    fills.set('cf1', makeFill('cf1', {
      canvasId: canvas.id,
      canvasLayerId: layerId,
      contour: [[0, 0], [1, 0], [1, 1], [0, 1]],
    }));

    // Canvas is at world (2, 1, 0) scaled by 2, so local (0,0,0) == world (2,1,0)
    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [2, 1, 0],
      delta: [0, 0.4, 0],
      radius: 0.5,
      strength: 1.0,
    })).toBe(true);
    controller.commitLiquifySession();

    const cs1 = strokes.get('cs1')!;
    const cf1 = fills.get('cf1')!;
    expect(cs1.canvasId).toBe(canvas.id);
    expect(cf1.canvasId).toBe(canvas.id);
    // World +0.4Y / canvas scale 2 = local +0.2Y, local Z remains strictly 0
    expect(cs1.points[0].position[1]).toBeCloseTo(0.2, 5);
    expect(cs1.points[0].position[2]).toBeCloseTo(0, 6);
    expect(cf1.contour[0][1]).toBeCloseTo(0.2, 5);

    // Locked canvas must be skipped by Liquify
    canvases.setCanvasLocked(canvas.id, true);
    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [2, 1.4, 0],
      delta: [0, 0.5, 0],
      radius: 1.0,
      strength: 1.0,
    })).toBe(false);
    expect(controller.commitLiquifySession()).toBe(false);
    expect(strokes.get('cs1')!.points[0].position[1]).toBeCloseTo(0.2, 5);
    expect(fills.get('cf1')!.contour[0][1]).toBeCloseTo(0.2, 5);
  });

  it('flipSelected X and Y mirror selected strokes & fills around centroid, reverse fill winding, and undo atomically', () => {
    const { controller, strokes, fills, history } = createHarness();
    // Asymmetric stroke and fill around centroid
    strokes.set('s1', makeStroke('s1', [[1, 0, 0], [3, 2, 0]]));
    fills.set('f1', makeFill('f1', {
      contour: [
        [1, 0],
        [4, 0],
        [1, 2],
      ],
      holes: [
        [
          [1.4, 0.4],
          [1.4, 0.9],
          [2.1, 0.4],
        ],
      ],
    }));

    expect(controller.flipSelected('x')).toBe(false);

    controller.setSelection(['s1']);
    controller.setSelectedFills(['f1']);

    const strokeBefore = strokes.get('s1')!.points.map((p) => [...p.position] as Vec3);
    const fillBefore = fills.get('f1')!;
    const worldContourBefore = fillRingWorld(fillBefore, fillBefore.contour);
    const worldHoleBefore = fillRingWorld(fillBefore, fillBefore.holes![0]);

    const allBeforeX = [...strokeBefore.map((p) => p[0]), ...worldContourBefore.map((p) => p[0])];
    const cx = allBeforeX.reduce((a, b) => a + b, 0) / allBeforeX.length;

    expect(controller.flipSelected('x')).toBe(true);

    const sAfterX = strokes.get('s1')!;
    const fAfterX = fills.get('f1')!;
    expect(sAfterX.points[0].position[0]).toBeCloseTo(2 * cx - strokeBefore[0][0], 5);
    expect(sAfterX.points[1].position[0]).toBeCloseTo(2 * cx - strokeBefore[1][0], 5);
    expect(sAfterX.points[0].position[1]).toBeCloseTo(strokeBefore[0][1], 5);

    const worldContourAfterX = fillRingWorld(fAfterX, fAfterX.contour);
    const worldHoleAfterX = fillRingWorld(fAfterX, fAfterX.holes![0]);
    // Contour & hole vertex order are reversed so winding stays outward
    expect(worldContourAfterX[0][0]).toBeCloseTo(2 * cx - worldContourBefore[2][0], 5);
    expect(worldContourAfterX[2][0]).toBeCloseTo(2 * cx - worldContourBefore[0][0], 5);
    expect(worldHoleAfterX[0][0]).toBeCloseTo(2 * cx - worldHoleBefore[2][0], 5);
    expect(signedArea2D(fAfterX.contour)).toBeGreaterThan(0);
    expect(signedArea2D(fAfterX.holes![0])).toBeLessThan(0);

    // Built Three.js geometry retains outward +Z normal
    const geom = buildFillGeometry(fAfterX);
    const normAttr = geom.getAttribute('normal');
    expect(normAttr.count).toBeGreaterThan(0);
    expect(normAttr.getZ(0)).toBeCloseTo(1, 5);
    geom.dispose();

    // Flip Y around new centroid
    const strokeBeforeY = sAfterX.points.map((p) => [...p.position] as Vec3);
    const worldContourBeforeY = fillRingWorld(fAfterX, fAfterX.contour);
    const allBeforeY = [...strokeBeforeY.map((p) => p[1]), ...worldContourBeforeY.map((p) => p[1])];
    const cy = allBeforeY.reduce((a, b) => a + b, 0) / allBeforeY.length;

    expect(controller.flipSelected('y')).toBe(true);
    expect(strokes.get('s1')!.points[0].position[1]).toBeCloseTo(2 * cy - strokeBeforeY[0][1], 5);
    expect(strokes.get('s1')!.points[1].position[1]).toBeCloseTo(2 * cy - strokeBeforeY[1][1], 5);

    // Undo Flip Y, then Undo Flip X -> exact restoration
    history.undo();
    expect(strokes.get('s1')!.points[0].position[1]).toBeCloseTo(strokeBeforeY[0][1], 5);
    history.undo();
    expect(strokes.get('s1')!.points[0].position[0]).toBeCloseTo(strokeBefore[0][0], 5);
    expect(fills.get('f1')!.contour).toEqual(fillBefore.contour);
    expect(fills.get('f1')!.holes).toEqual(fillBefore.holes);
  });

  it('flipSelected supports camera-aligned axes and keeps canvas-owned geometry in local space', () => {
    const { controller, canvases, strokes, fills } = createHarness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(10, 0, 0);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Canvas lies in YZ plane at x=3, facing +X
    const canvas = canvases.createViewAlignedCanvas(camera, new THREE.Vector3(3, 0, 0), 'YZ Canvas');
    canvases.transformCanvas(canvas.id, [3, 0, 0], [0, Math.PI / 2, 0], [1, 1, 1]);
    const layerId = canvas.activeLayerId;

    strokes.set('cs', makeStroke('cs', [[-1, 0, 0], [1, 0, 0]], {
      canvasId: canvas.id,
      canvasLayerId: layerId,
    }));
    fills.set('cf', makeFill('cf', {
      canvasId: canvas.id,
      canvasLayerId: layerId,
      contour: [
        [-1, -1],
        [2, -1],
        [-1, 1],
      ],
    }));

    controller.setSelection(['cs']);
    controller.setSelectedFills(['cf']);

    // Camera right along -Z mirrors across canvas local X axis cleanly
    const csBeforeX0 = strokes.get('cs')!.points[0].position[0];
    const csBeforeX1 = strokes.get('cs')!.points[1].position[0];
    expect(controller.flipSelected('x', [0, 0, -1], [0, 1, 0])).toBe(true);
    expect(strokes.get('cs')!.canvasId).toBe(canvas.id);
    expect(fills.get('cf')!.canvasId).toBe(canvas.id);
    expect(strokes.get('cs')!.points[0].position[2]).toBeCloseTo(0, 6);
    expect(strokes.get('cs')!.points[0].position[0]).toBeGreaterThan(csBeforeX0);
    expect(strokes.get('cs')!.points[1].position[0]).toBeLessThan(csBeforeX1);
    expect(signedArea2D(fills.get('cf')!.contour)).toBeGreaterThan(0);
  });

  it('keeps canvas-owned stroke localZ exact during off-plane pinch and uses spherical world radius under non-uniform scale', () => {
    const { controller, canvases, strokes } = createHarness();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    // Non-uniformly scaled canvas: scaleX = 2, scaleY = 0.5, scaleZ = 1
    const canvas = canvases.createViewAlignedCanvas(camera, new THREE.Vector3(0, 0, 0), 'Stretched');
    canvases.transformCanvas(canvas.id, [0, 0, 0], [0, 0, 0], [2, 0.5, 1]);
    const layerId = canvas.activeLayerId;

    // Points sit at local Z = 0.125:
    // - p0: local (0.4, 0, 0.125) -> world (0.8, 0, 0.125)
    // - p1: local (0, 1.6, 0.125) -> world (0, 0.8, 0.125)
    // Both points are EXACTLY world distance 0.8 from (0, 0, 0.125).
    strokes.set('nu', makeStroke('nu', [
      [0.4, 0, 0.125],
      [0, 1.6, 0.125],
    ], {
      canvasId: canvas.id,
      canvasLayerId: layerId,
    }));

    // Off-plane pinch center at world (0, 0, 0.625) -> distance to both points in world is hypot(0.8, 0.5)
    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'pinch',
      center: [0, 0, 0.625],
      delta: [0, 0, 0],
      radius: 1.0,
      strength: 1.0,
    })).toBe(true);
    controller.commitLiquifySession();

    const nu = strokes.get('nu')!;
    // Local Z must remain strictly 0.125 (zero drift!)
    expect(nu.points[0].position[2]).toBeCloseTo(0.125, 9);
    expect(nu.points[1].position[2]).toBeCloseTo(0.125, 9);
    // In world space, both points were equidistant from the pinch center, so both must shrink by the exact same fraction!
    const worldXRatio = (nu.points[0].position[0] * 2) / 0.8;
    const worldYRatio = (nu.points[1].position[1] * 0.5) / 0.8;
    expect(worldXRatio).toBeLessThan(1);
    expect(worldXRatio).toBeCloseTo(worldYRatio, 6);
  });

  it('keeps strokes straddling the YZ mirror plane strictly symmetric when mirrored brushes overlap', () => {
    const { controller, strokes, fills } = createHarness();
    strokes.set('seam', makeStroke('seam', [
      [-0.5, 0, 0],
      [0, 0, 0],
      [0.5, 0, 0],
    ]));
    fills.set('seam-fill', makeFill('seam-fill', {
      contour: [
        [-0.5, -0.5],
        [0, -0.5],
        [0.5, -0.5],
        [0.5, 0.5],
        [0, 0.5],
        [-0.5, 0.5],
      ],
    }));

    controller.setMirror({
      enabled: true,
      axis: 'x',
      position: [0, 0, 0],
      rotation: [0, 0, 0],
    });

    // Primary brush center near x = 0 overlaps the mirror plane heavily
    controller.beginLiquifySession();
    expect(controller.applyLiquifyStep({
      mode: 'push',
      center: [0.2, 0, 0],
      delta: [0.4, 0.2, 0],
      radius: 1.0,
      strength: 1.0,
    })).toBe(true);
    controller.commitLiquifySession();

    const pts = strokes.get('seam')!.points;
    // Center seam vertex stays strictly at x = 0 (equal and opposite X push cancels identically)
    expect(pts[1].position[0]).toBeCloseTo(0, 12);
    expect(pts[1].position[1]).toBeGreaterThan(0);
    // Left and right vertices remain exact mirror images of each other across x = 0
    expect(pts[0].position[0]).toBeCloseTo(-pts[2].position[0], 12);
    expect(pts[0].position[1]).toBeCloseTo(pts[2].position[1], 12);

    const contour = fills.get('seam-fill')!.contour;
    expect(contour[1][0]).toBeCloseTo(0, 12);
    expect(contour[4][0]).toBeCloseTo(0, 12);
    expect(contour[0][0]).toBeCloseTo(-contour[2][0], 12);
    expect(contour[0][1]).toBeCloseTo(contour[2][1], 12);
  });
});
