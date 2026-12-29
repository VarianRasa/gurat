import { describe, expect, it, vi } from 'vitest';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import {
  createDefaultMaterial,
  type MirrorPlaneConfig,
  type StrokeData,
  type StrokePoint,
  type Vec3,
} from '../../../src/engine/core/types';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import {
  doesVacuumHitStroke,
  pointToSegmentDistanceSq,
  splitStrokeByEraser,
} from '../../../src/engine/tools/EraseMath';
import * as MirrorMath from '../../../src/engine/tools/MirrorMath';
import {
  createMirroredStroke,
  getMirrorPlaneBasis,
  reflectNormalAcrossPlane,
  reflectPointAcrossPlane,
} from '../../../src/engine/tools/MirrorMath';
import {
  ToolController,
  type ToolControllerHost,
} from '../../../src/engine/tools/ToolController';

function makeLineStroke(
  id: string,
  xs: number[],
  overrides?: Partial<Omit<StrokeData, 'id' | 'points'>> & { y?: number; z?: number; normal?: Vec3 },
): StrokeData {
  const y = overrides?.y ?? 0;
  const z = overrides?.z ?? 0;
  const normal: Vec3 = overrides?.normal ? [...overrides.normal] : [0, 1, 0];
  const n = xs.length;
  const points: StrokePoint[] = xs.map((x, idx) => ({
    position: [x, y, z],
    normal: [...normal],
    pressure: 0.8,
    tilt: [0, 0],
    t: n <= 1 ? 0 : idx / (n - 1),
  }));
  return {
    id,
    groupId: overrides?.groupId ?? 'group-1',
    guideId: overrides?.guideId ?? null,
    brushId: overrides?.brushId ?? 'technical-pen',
    size: overrides?.size ?? 0.1,
    material: overrides?.material ? { ...overrides.material } : createDefaultMaterial(),
    points,
  };
}

function createHarness() {
  const history = new CommandHistory(100);
  const stage = new StageManager();
  const guides = new GuideManager();
  const strokes = new Map<string, StrokeData>();

  const host: ToolControllerHost = {
    history,
    stage,
    guides,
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
  };

  const controller = new ToolController(host);
  return { history, stage, guides, strokes, host, controller };
}

function expectVec3Close(actual: Vec3, expected: Vec3, eps = 1e-4) {
  expect(actual[0]).toBeCloseTo(expected[0], -Math.log10(eps));
  expect(actual[1]).toBeCloseTo(expected[1], -Math.log10(eps));
  expect(actual[2]).toBeCloseTo(expected[2], -Math.log10(eps));
}

describe('MirrorMath', () => {
  it('computes plane basis for x, y, z axes including rotation', () => {
    const xBasis = getMirrorPlaneBasis({
      enabled: true,
      axis: 'x',
      position: [2, 0, 0],
      rotation: [0, 0, 0],
    });
    expectVec3Close([xBasis.origin.x, xBasis.origin.y, xBasis.origin.z], [2, 0, 0]);
    expectVec3Close([xBasis.normal.x, xBasis.normal.y, xBasis.normal.z], [1, 0, 0]);

    const rotatedBasis = getMirrorPlaneBasis({
      enabled: true,
      axis: 'x',
      position: [0, 0, 0],
      rotation: [0, Math.PI / 2, 0],
    });
    expectVec3Close(
      [rotatedBasis.normal.x, rotatedBasis.normal.y, rotatedBasis.normal.z],
      [0, 0, -1],
    );
  });

  it('reflects positions and normals across YZ (x), XZ (y), and XY (z) planes', () => {
    const yz: MirrorPlaneConfig = { enabled: true, axis: 'x', position: [1, 0, 0], rotation: [0, 0, 0] };
    expectVec3Close(reflectPointAcrossPlane([3, 2, -4], yz), [-1, 2, -4]);
    expectVec3Close(reflectNormalAcrossPlane([1, 0, 0], yz), [-1, 0, 0]);

    const xz: MirrorPlaneConfig = { enabled: true, axis: 'y', position: [0, 2, 0], rotation: [0, 0, 0] };
    expectVec3Close(reflectPointAcrossPlane([3, 5, -4], xz), [3, -1, -4]);
    expectVec3Close(reflectNormalAcrossPlane([0, 1, 0], xz), [0, -1, 0]);

    const xy: MirrorPlaneConfig = { enabled: true, axis: 'z', position: [0, 0, -1], rotation: [0, 0, 0] };
    expectVec3Close(reflectPointAcrossPlane([3, 2, 2], xy), [3, 2, -4]);
    expectVec3Close(reflectNormalAcrossPlane([0, 0, 1], xy), [0, 0, -1]);

    const source = makeLineStroke('orig', [1, 2, 3], { y: 4, z: 5, normal: [0.6, 0.8, 0] });
    const mirrored = createMirroredStroke(source, { enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] }, 'mir-1');
    expect(mirrored.id).toBe('mir-1');
    expectVec3Close(mirrored.points[0].position, [-1, 4, 5]);
    expectVec3Close(mirrored.points[2].position, [-3, 4, 5]);
    expectVec3Close(mirrored.points[0].normal, [-0.6, 0.8, 0]);
    // Must not share mutable references with source.
    mirrored.material.color = '#ff0000';
    mirrored.points[0].position[1] = 99;
    expect(source.material.color).not.toBe('#ff0000');
    expect(source.points[0].position[1]).toBe(4);
  });
});

describe('EraseMath', () => {
  it('computes point-to-segment squared distance accurately', () => {
    expect(pointToSegmentDistanceSq([5, 3, 0], [0, 0, 0], [10, 0, 0])).toBeCloseTo(9);
    expect(pointToSegmentDistanceSq([-2, 0, 0], [0, 0, 0], [10, 0, 0])).toBeCloseTo(4);
    expect(pointToSegmentDistanceSq([12, 4, 0], [0, 0, 0], [10, 0, 0])).toBeCloseTo(20);
    // Degenerate zero-length segment
    expect(pointToSegmentDistanceSq([3, 4, 0], [0, 0, 0], [0, 0, 0])).toBeCloseTo(25);
  });

  it('splits an 11-point line into 2 valid sub-strokes, renormalizes t, and returns null when untouched (Review Focus #4)', () => {
    const line = makeLineStroke('s1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(splitStrokeByEraser(line, [5, 10, 0], 1.0)).toBeNull();

    const idFactory = vi.fn(() => 's1-b');
    const parts = splitStrokeByEraser(line, [5, 0, 0], 1.2, idFactory);
    expect(parts).not.toBeNull();
    expect(parts!).toHaveLength(2);
    expect(idFactory).toHaveBeenCalledTimes(1);

    const [left, right] = parts!;
    expect(left.points.map((p) => p.position[0])).toEqual([0, 1, 2, 3]);
    expect(right.points.map((p) => p.position[0])).toEqual([7, 8, 9, 10]);
    expect(left.id).not.toBe(right.id);

    // Renormalized t ranges strictly from 0 to 1 on each surviving sub-stroke.
    expect(left.points[0].t).toBeCloseTo(0);
    expect(left.points[1].t).toBeCloseTo(1 / 3);
    expect(left.points[2].t).toBeCloseTo(2 / 3);
    expect(left.points[3].t).toBeCloseTo(1);
    expect(right.points[0].t).toBeCloseTo(0);
    expect(right.points[3].t).toBeCloseTo(1);

    // Detached from source.
    left.material.color = '#00ff00';
    expect(line.material.color).not.toBe('#00ff00');
  });

  it('discards degenerate 1-point endpoint remnants and returns [] when fully erased (Review Focus #4)', () => {
    const line = makeLineStroke('s1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const parts = splitStrokeByEraser(line, [1, 0, 0], 0.2);
    expect(parts).not.toBeNull();
    // Point 0 alone is discarded; only [2..10] remains.
    expect(parts!).toHaveLength(1);
    expect(parts![0].points.map((p) => p.position[0])).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(parts![0].points[0].t).toBeCloseTo(0);
    expect(parts![0].points[parts![0].points.length - 1].t).toBeCloseTo(1);

    // Erasing the middle of a coarse 2-point segment leaves two 1-point remnants -> [].
    const seg = makeLineStroke('seg2', [0, 10]);
    expect(splitStrokeByEraser(seg, [5, 0, 0], 0.5)).toEqual([]);

    // Erasing entire stroke returns [].
    expect(splitStrokeByEraser(makeLineStroke('short', [0, 0.5, 1]), [0.5, 0, 0], 5)).toEqual([]);
  });

  it('detects vacuum hits and misses against stroke centerlines', () => {
    const line = makeLineStroke('v1', [0, 5, 10]);
    expect(doesVacuumHitStroke(line, [2.5, 0.4, 0], 0.5)).toBe(true);
    expect(doesVacuumHitStroke(line, [2.5, 0.6, 0], 0.5)).toBe(false);
    expect(doesVacuumHitStroke(line, [10.3, 0, 0], 0.5)).toBe(true);
    expect(doesVacuumHitStroke(line, [12, 0, 0], 0.5)).toBe(false);
  });
});

describe('DrawShapeMath', () => {
  it('generates line, closed circle (>= 24 points), and ellipse with optional projection', () => {
    const line = generateShapeStrokePoints('line', [0, 0, 0], [4, 0, 0], [0, 1, 0]);
    expect(line.length).toBeGreaterThanOrEqual(2);
    expectVec3Close(line[0].position, [0, 0, 0]);
    expectVec3Close(line[line.length - 1].position, [4, 0, 0]);
    expect(line[0].t).toBeCloseTo(0);
    expect(line[line.length - 1].t).toBeCloseTo(1);

    const circle = generateShapeStrokePoints('circle', [0, 0, 0], [2, 0, 0], [0, 1, 0]);
    expect(circle.length).toBeGreaterThanOrEqual(24);
    expectVec3Close(circle[0].position, circle[circle.length - 1].position);
    // Center is [1,0,0], radius is 1.
    for (const pt of circle) {
      const dist = Math.hypot(pt.position[0] - 1, pt.position[1], pt.position[2]);
      expect(dist).toBeCloseTo(1, 4);
      expectVec3Close(pt.normal, [0, 1, 0]);
    }
    expect(circle[0].t).toBeCloseTo(0);
    expect(circle[circle.length - 1].t).toBeCloseTo(1);

    const ellipse = generateShapeStrokePoints(
      'ellipse',
      [0, 0, 0],
      [4, 0, 2],
      [0, 1, 0],
      (worldPt) => ({ position: [worldPt[0], 1, worldPt[2]], normal: [0, 0, 1] }),
    );
    expect(ellipse.length).toBeGreaterThanOrEqual(24);
    expectVec3Close(ellipse[0].position, ellipse[ellipse.length - 1].position);
    for (const pt of ellipse) {
      expect(pt.position[1]).toBeCloseTo(1, 4);
      expectVec3Close(pt.normal, [0, 0, 1]);
      // Center [2, 1, 1], semi-axes rx=2, rz=1
      const norm = Math.pow((pt.position[0] - 2) / 2, 2) + Math.pow((pt.position[2] - 1) / 1, 2);
      expect(norm).toBeCloseTo(1, 4);
    }
  });
});

describe('ToolController', () => {
  it('couples Live Mirror ON/OFF atomically for draw, erase, vacuum, and transform (Review Focus #4)', () => {
    const { controller, history, strokes } = createHarness();
    controller.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });

    const original = makeLineStroke('left', [-1, -2, -3, -4, -5, -6, -7, -8, -9, -10, -11]);
    const committed = controller.commitDrawnStroke(original);
    expect(committed).toHaveLength(2);
    expect(strokes.size).toBe(2);
    expect(history.getUndoCount()).toBe(1);

    // Mutating caller input must not leak into stored strokes.
    original.points[0].position[0] = -999;
    expect(strokes.get('left')!.points[0].position[0]).toBe(-1);

    // Undo removes both original and mirrored strokes atomically.
    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(0);
    expect(history.redo()).toBe(true);
    expect(strokes.size).toBe(2);

    const mirroredId = committed[1].id;

    // Mirrored Erase splits BOTH sides in a single atomic Undo step.
    expect(controller.applyEraseAt([-6, 0, 0], 1.2)).toBe(true);
    const leftCountAfterErase = Array.from(strokes.values()).filter((s) =>
      s.points.every((p) => p.position[0] < 0),
    ).length;
    const rightCountAfterErase = Array.from(strokes.values()).filter((s) =>
      s.points.every((p) => p.position[0] > 0),
    ).length;
    expect(leftCountAfterErase).toBe(2);
    expect(rightCountAfterErase).toBe(2);

    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(2);
    expect(strokes.has('left')).toBe(true);
    expect(strokes.has(mirroredId)).toBe(true);

    // Mirrored Transform moves matched counterpart symmetrically while mirror is ON.
    controller.setSelection(['left']);
    expect(controller.applyTransformSelected('move', [-2, 1, 0])).toBe(true);
    expectVec3Close(strokes.get('left')!.points[0].position, [-3, 1, 0]);
    expectVec3Close(strokes.get(mirroredId)!.points[0].position, [3, 1, 0]);
    expect(history.undo()).toBe(true);
    expectVec3Close(strokes.get('left')!.points[0].position, [-1, 0, 0]);
    expectVec3Close(strokes.get(mirroredId)!.points[0].position, [1, 0, 0]);

    // Mirrored Vacuum deletes BOTH sides atomically while mirror is ON.
    expect(controller.applyVacuumAt([-6, 0, 0], 0.5)).toBe(true);
    expect(strokes.size).toBe(0);
    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(2);

    // Turn Live Mirror OFF -> every stroke is completely independent!
    controller.setMirror({ enabled: false, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    controller.setSelection(['left']);
    expect(controller.applyTransformSelected('move', [0, 5, 0])).toBe(true);
    expectVec3Close(strokes.get('left')!.points[0].position, [-1, 5, 0]);
    expectVec3Close(strokes.get(mirroredId)!.points[0].position, [1, 0, 0]);

    expect(controller.applyEraseAt([-6, 5, 0], 1.2)).toBe(true);
    expect(strokes.get(mirroredId)!.points).toHaveLength(11);
    expect(history.undo()).toBe(true);

    expect(controller.applyVacuumAt([-6, 5, 0], 0.5)).toBe(true);
    expect(strokes.has('left')).toBe(false);
    expect(strokes.has(mirroredId)).toBe(true);
  });

  it('does not double-mutate a single stroke straddling the mirror plane during erase/vacuum', () => {
    const { controller, strokes } = createHarness();
    controller.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    const bridge = makeLineStroke('bridge', [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5]);
    strokes.set(bridge.id, bridge);

    // Erasing at x=0.5 with r=1.0 hits x=0,1 directly and x=-1,0 via mirror -> single clean split.
    expect(controller.applyEraseAt([0.5, 0, 0], 1.0)).toBe(true);
    const parts = Array.from(strokes.values());
    expect(parts).toHaveLength(2);
    const left = parts.find((s) => s.points[0].position[0] < 0)!;
    const right = parts.find((s) => s.points[0].position[0] > 0)!;
    expect(left.points.map((p) => p.position[0])).toEqual([-5, -4, -3, -2]);
    expect(right.points.map((p) => p.position[0])).toEqual([2, 3, 4, 5]);

    // Straddling stroke moved while mirror ON must not double-apply transform.
    const centered = makeLineStroke('centered', [-2, -1, 0, 1, 2]);
    strokes.set(centered.id, centered);
    controller.setSelection(['centered']);
    expect(controller.applyTransformSelected('move', [1, 2, 0])).toBe(true);
    expectVec3Close(strokes.get('centered')!.points[2].position, [1, 2, 0]);
  });

  it('respects Guide Isolation and Group Lock for Erase, Vacuum, and Select', () => {
    const { controller, stage, guides, strokes } = createHarness();
    const g2 = stage.createGroup('Locked');
    stage.setGroupLocked(g2.id, true);

    const guideA = guides.createPrimitiveGuide('plane', [0, 0, 0], 'Guide A');
    const guideB = guides.createPrimitiveGuide('plane', [0, 10, 0], 'Guide B');
    guides.setActiveGuide(guideA.id);
    guides.setIsolate(true);

    const onA = makeLineStroke('onA', [0, 1, 2, 3, 4], { guideId: guideA.id, groupId: 'group-1' });
    const onB = makeLineStroke('onB', [0, 1, 2, 3, 4], {
      guideId: guideB.id,
      groupId: 'group-1',
      y: 10,
    });
    const locked = makeLineStroke('locked', [0, 1, 2, 3, 4], {
      guideId: guideA.id,
      groupId: g2.id,
    });
    strokes.set(onA.id, onA);
    strokes.set(onB.id, onB);
    strokes.set(locked.id, locked);

    // Select cannot pick non-isolated or locked strokes.
    expect(controller.selectStrokeAtWorldPoint([2, 10, 0], 1)).toBeNull();
    expect(controller.selectStrokeAtWorldPoint([2, 0, 0], 1)).toBe('onA');
    controller.selectStrokesInList(['onA', 'onB', 'locked']);
    expect(controller.getSelection()).toEqual(['onA']);

    // Erase and Vacuum ignore non-isolated and locked strokes.
    expect(controller.applyEraseAt([2, 10, 0], 1)).toBe(false);
    expect(controller.applyVacuumAt([2, 10, 0], 1)).toBe(false);
    expect(strokes.has('onB')).toBe(true);
    expect(strokes.has('locked')).toBe(true);

    // Erase on Guide A edits only `onA`, never `locked`.
    expect(controller.applyEraseAt([2, 0, 0], 0.5)).toBe(true);
    expect(strokes.has('locked')).toBe(true);
    expect(strokes.get('locked')!.points).toHaveLength(5);
  });

  it('supports restyle, clipboard copy/paste/duplicate, selectGroup, moveToGroup, delete, and undo/redo', () => {
    const { controller, stage, history, strokes } = createHarness();
    const g2 = stage.createGroup('Secondary');
    const s1 = makeLineStroke('s1', [0, 1, 2], { groupId: 'group-1' });
    const s2 = makeLineStroke('s2', [0, 1, 2], { groupId: 'group-1', y: 2 });
    const s3 = makeLineStroke('s3', [0, 1, 2], { groupId: g2.id, y: 4 });
    strokes.set(s1.id, s1);
    strokes.set(s2.id, s2);
    strokes.set(s3.id, s3);

    controller.selectGroup('group-1');
    expect(controller.getSelection().sort()).toEqual(['s1', 's2']);

    // Post-draw restyle with undo/redo.
    expect(
      controller.restyleSelected({
        brushId: 'neon-glow',
        size: 0.35,
        materialPatch: { color: '#22d3ee', mode: 'glow', opacity: 0.75 },
      }),
    ).toBe(true);
    expect(strokes.get('s1')!.brushId).toBe('neon-glow');
    expect(strokes.get('s1')!.size).toBeCloseTo(0.35);
    expect(strokes.get('s1')!.material.mode).toBe('glow');
    expect(strokes.get('s1')!.material.color).toBe('#22d3ee');
    expect(strokes.get('s3')!.brushId).toBe('technical-pen');

    expect(history.undo()).toBe(true);
    expect(strokes.get('s1')!.brushId).toBe('technical-pen');
    expect(strokes.get('s1')!.size).toBeCloseTo(0.1);
    expect(history.redo()).toBe(true);
    expect(strokes.get('s1')!.brushId).toBe('neon-glow');

    // Clipboard copy & paste.
    expect(controller.copySelected()).toBe(2);
    const pasted = controller.pasteClipboard([1, 2, 3]);
    expect(pasted).toHaveLength(2);
    expect(strokes.size).toBe(5);
    expectVec3Close(pasted[0].points[0].position, [1, 2, 3]);
    expect(history.undo()).toBe(true);
    expect(strokes.size).toBe(3);

    // Duplicate does not touch clipboard.
    controller.setSelection(['s1']);
    const dupes = controller.duplicateSelected([0.5, 0, 0]);
    expect(dupes).toHaveLength(1);
    expectVec3Close(strokes.get(dupes[0].id)!.points[0].position, [0.5, 0, 0]);
    expect(history.undo()).toBe(true);

    // Move selected to group.
    controller.setSelection(['s1']);
    expect(controller.moveSelectedToGroup(g2.id)).toBe(true);
    expect(strokes.get('s1')!.groupId).toBe(g2.id);
    expect(history.undo()).toBe(true);
    expect(strokes.get('s1')!.groupId).toBe('group-1');

    // Delete selected.
    expect(controller.deleteSelected()).toBe(true);
    expect(strokes.has('s1')).toBe(false);
    expect(controller.getSelection()).toEqual([]);
    expect(history.undo()).toBe(true);
    expect(strokes.has('s1')).toBe(true);
  });

  it('supports preview/commit transform sessions for move, rotate, and scale with clean Undo/Redo', () => {
    const { controller, history, strokes } = createHarness();
    const s = makeLineStroke('t1', [-1, 0, 1], { normal: [0, 1, 0] });
    strokes.set(s.id, s);
    controller.setSelection(['t1']);

    controller.beginTransformSession();
    // Multiple preview updates must apply from session baseline (no cumulative drift).
    controller.previewTransformSelected('scale', [2, 2, 2], [0, 0, 0]);
    controller.previewTransformSelected('scale', [3, 3, 3], [0, 0, 0]);
    expectVec3Close(strokes.get('t1')!.points[0].position, [-3, 0, 0]);
    expectVec3Close(strokes.get('t1')!.points[2].position, [3, 0, 0]);
    expect(controller.commitTransformSession('Scale 3x')).toBe(true);

    expect(history.getUndoCount()).toBe(1);
    expect(history.undo()).toBe(true);
    expectVec3Close(strokes.get('t1')!.points[0].position, [-1, 0, 0]);
    expect(history.redo()).toBe(true);
    expectVec3Close(strokes.get('t1')!.points[2].position, [3, 0, 0]);

    // Rotate 90 degrees around Z axis -> [x, 0, 0] maps to [0, x, 0], normal [0, 1, 0] maps to [-1, 0, 0].
    expect(controller.applyTransformSelected('rotate', [0, 0, Math.PI / 2], [0, 0, 0])).toBe(true);
    expectVec3Close(strokes.get('t1')!.points[2].position, [0, 3, 0]);
    expectVec3Close(strokes.get('t1')!.points[2].normal, [-1, 0, 0]);
    expect(history.undo()).toBe(true);
    expectVec3Close(strokes.get('t1')!.points[2].position, [3, 0, 0]);
    expectVec3Close(strokes.get('t1')!.points[2].normal, [0, 1, 0]);

    // No-op commit returns false and does not pollute undo history.
    const prevUndo = history.getUndoCount();
    controller.beginTransformSession();
    controller.previewTransformSelected('move', [0, 0, 0]);
    expect(controller.commitTransformSession()).toBe(false);
    expect(history.getUndoCount()).toBe(prevUndo);
  });

  it('hoists mirror basis per transform session and cancels/invalidates stale sessions safely', () => {
    const { controller, history, strokes } = createHarness();
    controller.setMirror({ enabled: true, axis: 'x', position: [0, 0, 0], rotation: [0, 0, 0] });
    const left = makeLineStroke('m-left', [-1, -2, -3, -4, -5], { normal: [0, 1, 0] });
    const [, right] = controller.commitDrawnStroke(left);

    const basisSpy = vi.spyOn(MirrorMath, 'getMirrorPlaneBasis');
    try {
      controller.setSelection(['m-left']);
      controller.beginTransformSession();
      const callsAfterBegin = basisSpy.mock.calls.length;

      // Repeated mirrored previews must reuse the hoisted basis (zero extra basis calls).
      controller.previewTransformSelected('move', [-2, 1, 0]);
      controller.previewTransformSelected('move', [-4, 2, 0]);
      expect(basisSpy.mock.calls.length).toBe(callsAfterBegin);
      expectVec3Close(strokes.get('m-left')!.points[0].position, [-5, 2, 0]);
      expectVec3Close(strokes.get(right.id)!.points[0].position, [5, 2, 0]);

      // cancelTransformSession restores both original and mirrored baselines and clears session.
      const undoBeforeCancel = history.getUndoCount();
      controller.cancelTransformSession();
      expectVec3Close(strokes.get('m-left')!.points[0].position, [-1, 0, 0]);
      expectVec3Close(strokes.get(right.id)!.points[0].position, [1, 0, 0]);
      expect(controller.commitTransformSession()).toBe(false);
      expect(history.getUndoCount()).toBe(undoBeforeCancel);
    } finally {
      basisSpy.mockRestore();
    }

    // Skipping externally removed entries during preview/cancel prevents resurrection.
    controller.setSelection(['m-left']);
    controller.beginTransformSession();
    controller.previewTransformSelected('move', [0, 3, 0]);
    strokes.delete(right.id);
    controller.previewTransformSelected('move', [0, 4, 0]);
    expect(strokes.has(right.id)).toBe(false);
    controller.cancelTransformSession();
    expect(strokes.has(right.id)).toBe(false);
    expectVec3Close(strokes.get('m-left')!.points[0].position, [-1, 0, 0]);

    // deleteSelected invalidates active session so subsequent preview cannot resurrect deleted strokes.
    controller.setSelection(['m-left']);
    controller.beginTransformSession();
    controller.previewTransformSelected('move', [0, 2, 0]);
    expect(controller.deleteSelected()).toBe(true);
    expect(strokes.has('m-left')).toBe(false);
    controller.previewTransformSelected('move', [0, 5, 0]);
    expect(strokes.has('m-left')).toBe(false);

    // clearSelection invalidates active session so subsequent preview is a no-op.
    expect(history.undo()).toBe(true);
    expect(strokes.has('m-left')).toBe(true);
    controller.setSelection(['m-left']);
    controller.beginTransformSession();
    controller.clearSelection();
    controller.previewTransformSelected('move', [0, 9, 0]);
    expectVec3Close(strokes.get('m-left')!.points[0].position, [-1, 2, 0]);
  });

  it('tracks clipboard count and clears clipboard cleanly via getClipboardCount/clearClipboard', () => {
    const { controller, strokes } = createHarness();
    const s = makeLineStroke('clip-1', [0, 1, 2]);
    controller.commitDrawnStroke(s);

    expect(controller.getClipboardCount()).toBe(0);
    controller.setSelection(['clip-1']);
    expect(controller.copySelected()).toBe(1);
    expect(controller.getClipboardCount()).toBe(1);

    controller.clearClipboard();
    expect(controller.getClipboardCount()).toBe(0);
    expect(controller.pasteClipboard()).toEqual([]);
    expect(strokes.size).toBe(1);
  });

  it('batches multiple erase and vacuum steps inside beginEraseSession/commitEraseSession into a single Undo command', () => {
    const { controller, history, strokes } = createHarness();
    const s1 = makeLineStroke('s1', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const s2 = makeLineStroke('s2', [0, 1, 2, 3, 4], { y: 2 });
    strokes.set(s1.id, s1);
    strokes.set(s2.id, s2);
    controller.setSelection(['s1', 's2']);

    const undoBefore = history.getUndoCount();
    controller.beginEraseSession();
    // Split s1 into two segments
    expect(controller.applyEraseAt([5, 0, 0], 1.2)).toBe(true);
    expect(strokes.size).toBe(3);
    // Split the left segment of s1 a second time (same root id)
    expect(controller.applyEraseAt([2, 0, 0], 0.5)).toBe(true);
    // Vacuum s2 in the same swipe
    expect(controller.applyVacuumAt([2, 2, 0], 0.5)).toBe(true);
    expect(strokes.has('s2')).toBe(false);
    // No history entry pushed until commit
    expect(history.getUndoCount()).toBe(undoBefore);

    expect(controller.commitEraseSession()).toBe(true);
    expect(history.getUndoCount()).toBe(undoBefore + 1);

    const postSwipeIds = Array.from(strokes.keys()).sort();
    // Single undo restores original untouched s1 and s2 plus selection cleanly
    expect(history.undo()).toBe(true);
    expect(Array.from(strokes.keys()).sort()).toEqual(['s1', 's2']);
    expect(strokes.get('s1')!.points).toHaveLength(11);
    expect(strokes.get('s2')!.points).toHaveLength(5);
    expect(controller.getSelection()).toEqual(['s1', 's2']);

    // Redo reapplies the entire swipe atomically
    expect(history.redo()).toBe(true);
    expect(Array.from(strokes.keys()).sort()).toEqual(postSwipeIds);
    expect(strokes.has('s2')).toBe(false);

    // Empty session commits nothing
    const undoAfter = history.getUndoCount();
    controller.beginEraseSession();
    expect(controller.applyEraseAt([100, 100, 100], 0.5)).toBe(false);
    expect(controller.commitEraseSession()).toBe(false);
    expect(history.getUndoCount()).toBe(undoAfter);
  });

  it('falls back to activeGroupId when duplicating or pasting strokes whose source group is locked or hidden', () => {
    const { controller, stage, strokes } = createHarness();
    const g2 = stage.createGroup('Source');
    const source = makeLineStroke('src-1', [0, 1, 2], { groupId: g2.id });
    strokes.set(source.id, source);
    controller.setSelection(['src-1']);
    expect(controller.copySelected()).toBe(1);

    // Lock source group and switch active group to group-1
    stage.setGroupLocked(g2.id, true);
    stage.setActiveGroup('group-1');
    const pasted = controller.pasteClipboard([1, 0, 0]);
    expect(pasted).toHaveLength(1);
    expect(pasted[0].groupId).toBe('group-1');

    // Also test hidden group fallback
    stage.setGroupLocked(g2.id, false);
    stage.setGroupVisibility(g2.id, false);
    const pastedHidden = controller.pasteClipboard([2, 0, 0]);
    expect(pastedHidden).toHaveLength(1);
    expect(pastedHidden[0].groupId).toBe('group-1');
  });
});
