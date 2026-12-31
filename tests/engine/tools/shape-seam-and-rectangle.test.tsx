import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  BRUSH_PRESETS,
  getBrushPreset,
} from '../../../src/engine/brushes/BrushPresets';
import {
  computeParallelTransportFrames,
  isClosedStrokeLoop,
  resampleStrokePoints,
} from '../../../src/engine/brushes/ParallelTransport';
import { buildStrokeGeometry } from '../../../src/engine/brushes/StrokeGeometryBuilder';
import { CommandHistory } from '../../../src/engine/core/CommandHistory';
import { EventBus } from '../../../src/engine/core/EventBus';
import {
  createDefaultEngineSnapshot,
  type EngineSnapshot,
  type GuratEngine,
  type GuratEngineEvents,
} from '../../../src/engine/core/GuratEngine';
import {
  createDefaultMaterial,
  createDefaultProject,
  type FillPolygonData,
  type StrokeData,
  type Vec3,
} from '../../../src/engine/core/types';
import { projectStrokesToPlanar2D, solvePlanarRegionFill } from '../../../src/engine/fills/RegionFillSolver';
import { CanvasPlaneManager } from '../../../src/engine/canvases/CanvasPlaneManager';
import { GuideManager } from '../../../src/engine/guides/GuideManager';
import { StageManager } from '../../../src/engine/stage/StageManager';
import { generateShapeStrokePoints } from '../../../src/engine/tools/DrawShapeMath';
import { ToolController } from '../../../src/engine/tools/ToolController';
import {
  deserializeGuratProject,
  serializeGuratProject,
} from '../../../src/storage/GuratSerializer';
import { TopBar } from '../../../src/ui/components/TopBar';
import { useGuratStore } from '../../../src/ui/store/useGuratStore';

function assertOutwardWinding(geometry: THREE.BufferGeometry, label: string): void {
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const index = geometry.getIndex()!;
  expect(pos.count).toBeGreaterThan(0);
  expect(index.count).toBeGreaterThanOrEqual(3);

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const faceN = new THREE.Vector3();
  const avgN = new THREE.Vector3();
  const nA = new THREE.Vector3();
  const nB = new THREE.Vector3();
  const nC = new THREE.Vector3();

  let aligned = 0;
  const triCount = index.count / 3;
  for (let t = 0; t < triCount; t++) {
    const i0 = index.getX(t * 3);
    const i1 = index.getX(t * 3 + 1);
    const i2 = index.getX(t * 3 + 2);
    a.fromBufferAttribute(pos, i0);
    b.fromBufferAttribute(pos, i1);
    c.fromBufferAttribute(pos, i2);
    e1.subVectors(b, a);
    e2.subVectors(c, a);
    faceN.crossVectors(e1, e2);
    if (faceN.lengthSq() < 1e-12) {
      aligned++;
      continue;
    }
    faceN.normalize();
    nA.fromBufferAttribute(norm, i0);
    nB.fromBufferAttribute(norm, i1);
    nC.fromBufferAttribute(norm, i2);
    avgN.addVectors(nA, nB).add(nC).normalize();
    if (faceN.dot(avgN) > 0.4) {
      aligned++;
    }
  }
  expect(aligned, `outward winding ${aligned}/${triCount} for ${label}`).toBe(triCount);
}

function makeShapeStroke(
  id: string,
  kind: 'line' | 'rectangle' | 'circle' | 'ellipse',
  brushId: string,
  size: number,
  start: Vec3 = [-1, -1, 0],
  end: Vec3 = [1, 1, 0],
  normal: Vec3 = [0, 0, 1],
): StrokeData {
  return {
    id,
    groupId: 'group-1',
    guideId: null,
    brushId,
    size,
    material: createDefaultMaterial(),
    points: generateShapeStrokePoints(kind, start, end, normal),
  };
}

describe('Closed shape seamless closure (Circle, Ellipse, Rectangle)', () => {
  it('eliminates the right-side junction gap/pinch on Circle & Ellipse for Technical Pen (3.2) and Fine Liner (2.0)', () => {
    const cases: Array<{ kind: 'circle' | 'ellipse'; brushId: string; size: number }> = [
      { kind: 'circle', brushId: 'technical-pen', size: 0.032 },
      { kind: 'ellipse', brushId: 'technical-pen', size: 0.032 },
      { kind: 'circle', brushId: 'fine-liner', size: 0.02 },
      { kind: 'ellipse', brushId: 'fine-liner', size: 0.02 },
    ];

    for (const c of cases) {
      const preset = getBrushPreset(c.brushId);
      const stroke = makeShapeStroke(`seam-${c.kind}-${c.brushId}`, c.kind, c.brushId, c.size, [-1.2, -0.7, 0], [1.2, 0.7, 0]);
      expect(isClosedStrokeLoop(stroke.points)).toBe(true);

      const resampled = resampleStrokePoints(stroke.points, 4);
      expect(isClosedStrokeLoop(resampled)).toBe(true);

      const frames = computeParallelTransportFrames(
        resampled,
        c.size,
        preset.taperStart,
        preset.taperEnd,
        preset.pressureSizeInfluence ?? 0.65,
      );
      const first = frames[0];
      const mid = frames[Math.floor(frames.length / 2)];
      const last = frames[frames.length - 1];

      // No taper pinch at theta = 0 (right-side junction)
      expect(first.radius).toBeCloseTo(mid.radius, 5);
      expect(last.radius).toBeCloseTo(mid.radius, 5);
      expect(first.radius).toBeCloseTo(c.size, 5);

      // Periodic tangent & Bishop frame match identically at seam
      expect(first.position.distanceTo(last.position)).toBeLessThan(1e-6);
      expect(first.tangent.dot(last.tangent)).toBeGreaterThan(0.9999);
      expect(first.normal.dot(last.normal)).toBeGreaterThan(0.9999);
      expect(first.binormal.dot(last.binormal)).toBeGreaterThan(0.9999);

      // Build actual 3D Tube geometry and inspect vertices at ring 0 vs closing ring
      const geom = buildStrokeGeometry(stroke, preset);
      assertOutwardWinding(geom, `${c.kind}-${c.brushId}`);

      const sides = Math.max(4, Math.round(preset.tubeSides ?? 10));
      const ringStride = sides + 1;
      const pos = geom.getAttribute('position');
      const norm = geom.getAttribute('normal');

      // Exact ring count confirms ZERO internal hemisphere end-cap vertices at the seam
      expect(pos.count).toBe(frames.length * ringStride);

      const lastRingOffset = (frames.length - 1) * ringStride;
      for (let s = 0; s <= sides; s++) {
        const p0 = new THREE.Vector3().fromBufferAttribute(pos, s);
        const p1 = new THREE.Vector3().fromBufferAttribute(pos, lastRingOffset + s);
        const n0 = new THREE.Vector3().fromBufferAttribute(norm, s);
        const n1 = new THREE.Vector3().fromBufferAttribute(norm, lastRingOffset + s);

        // Zero positional gap and zero normal crease at right-side seam
        expect(p0.distanceTo(p1)).toBeLessThan(1e-5);
        expect(n0.dot(n1)).toBeGreaterThan(0.9999);
        // Full tube radius preserved at right-side seam (no pinch)
        expect(p0.distanceTo(first.position)).toBeCloseTo(c.size, 4);
      }
      geom.dispose();
    }
  });

  it('keeps rounded end caps on open Line strokes while sealing closed shapes across all continuous builders', () => {
    const openLine = makeShapeStroke('open-line', 'line', 'technical-pen', 0.032, [-1, 0, 0], [1, 0, 0]);
    expect(isClosedStrokeLoop(openLine.points)).toBe(false);
    const techPreset = getBrushPreset('technical-pen');
    const lineResampled = resampleStrokePoints(openLine.points, 4);
    const lineGeom = buildStrokeGeometry(openLine, techPreset);
    const sides = Math.max(4, Math.round(techPreset.tubeSides ?? 10));
    // Open line MUST retain start and end hemisphere dome caps
    expect(lineGeom.getAttribute('position').count).toBeGreaterThan(lineResampled.length * (sides + 1));
    assertOutwardWinding(lineGeom, 'open-line');
    lineGeom.dispose();

    // Representative presets covering ribbon, textured-ribbon, tube, bevel-ribbon, hull-sculpt, architectural-extrude, twisted-braid
    const buildersToTest = [
      'ribbon',
      'textured-ribbon',
      'tube',
      'bevel-ribbon',
      'hull-sculpt',
      'architectural-extrude',
      'twisted-braid',
    ] as const;

    for (const builder of buildersToTest) {
      const preset = BRUSH_PRESETS.find((p) => p.builder === builder);
      expect(preset, `preset for builder ${builder}`).toBeDefined();
      for (const kind of ['circle', 'ellipse', 'rectangle'] as const) {
        const stroke = makeShapeStroke(
          `closed-${builder}-${kind}`,
          kind,
          preset!.id,
          preset!.defaultSize,
          [-1, -0.8, 0],
          [1, 0.8, 0],
        );
        const geom = buildStrokeGeometry(stroke, preset);
        assertOutwardWinding(geom, `${builder}-${kind}`);
        geom.dispose();
      }
    }
  });

  it('closes parallel-transport holonomy twist cleanly on non-planar 3D closed loops', () => {
    // Circle projected onto a sphere surface (non-zero Gaussian curvature -> holonomy twist)
    const sphereRadius = 2.0;
    const pts = generateShapeStrokePoints(
      'circle',
      [-0.7, -0.7, 2],
      [0.7, 0.7, 2],
      [0, 0, 1],
      (worldPt) => {
        const v = new THREE.Vector3(worldPt[0], worldPt[1], worldPt[2]).normalize();
        return {
          position: [v.x * sphereRadius, v.y * sphereRadius, v.z * sphereRadius],
          normal: [v.x, v.y, v.z],
        };
      },
    );
    const resampled = resampleStrokePoints(pts, 4);
    const frames = computeParallelTransportFrames(resampled, 0.032, 0.05, 0.05, 0.2);
    expect(frames[0].position.distanceTo(frames[frames.length - 1].position)).toBeLessThan(1e-6);
    expect(frames[0].tangent.dot(frames[frames.length - 1].tangent)).toBeGreaterThan(0.9999);
    expect(frames[0].normal.dot(frames[frames.length - 1].normal)).toBeGreaterThan(0.9999);
  });
});

describe('Draw Shape > Rectangle integration', () => {
  afterEach(() => {
    cleanup();
  });

  it('generates crisp straight-edged closed Rectangles on arbitrary 3D planes & guides and works with Fill', () => {
    // Front face of a Cube guide at z = +1.0
    const rectPoints = generateShapeStrokePoints(
      'rectangle',
      [-0.8, -0.6, 1],
      [0.8, 0.6, 1],
      [0, 0, 1],
      (worldPt) => ({ position: [worldPt[0], worldPt[1], 1.0], normal: [0, 0, 1] }),
    );
    expect(isClosedStrokeLoop(rectPoints)).toBe(true);
    expect(rectPoints[0].t).toBeCloseTo(0);
    expect(rectPoints[rectPoints.length - 1].t).toBeCloseTo(1);

    // Resampling preserves exact straight edges (all points stay strictly on the rectangle boundary)
    const resampled = resampleStrokePoints(rectPoints, 4);
    for (const pt of resampled) {
      expect(pt.position[2]).toBeCloseTo(1.0, 5);
      const onVerticalEdge =
        Math.abs(Math.abs(pt.position[0]) - 0.8) < 1e-5 && Math.abs(pt.position[1]) <= 0.6 + 1e-5;
      const onHorizontalEdge =
        Math.abs(Math.abs(pt.position[1]) - 0.6) < 1e-5 && Math.abs(pt.position[0]) <= 0.8 + 1e-5;
      expect(onVerticalEdge || onHorizontalEdge).toBe(true);
    }

    // Outer Rectangle wall (1.6 x 1.2 = 1.92) + nested Rectangle window (0.5 x 0.4 = 0.20)
    const wallStroke: StrokeData = {
      id: 'rect-wall',
      groupId: 'group-1',
      guideId: 'cube-1',
      brushId: 'technical-pen',
      size: 0.032,
      material: createDefaultMaterial(),
      points: rectPoints,
    };
    const windowStroke: StrokeData = {
      id: 'rect-window',
      groupId: 'group-1',
      guideId: 'cube-1',
      brushId: 'fine-liner',
      size: 0.02,
      material: createDefaultMaterial(),
      points: generateShapeStrokePoints('rectangle', [0.0, 0.0, 1], [0.5, 0.4, 1], [0, 0, 1]),
    };

    const planar = projectStrokesToPlanar2D([wallStroke, windowStroke], [0, 0, 1], [0, 0, 1], [1, 0, 0], 0.08);
    const wallFill = solvePlanarRegionFill(planar, [-0.5, 0.0]);
    expect(wallFill.ok).toBe(true);
    if (wallFill.ok) {
      expect(wallFill.area).toBeCloseTo(1.92, 2);
      expect(wallFill.holes).toHaveLength(1);
    }

    const windowFill = solvePlanarRegionFill(planar, [0.25, 0.2]);
    expect(windowFill.ok).toBe(true);
    if (windowFill.ok) {
      expect(windowFill.area).toBeCloseTo(0.2, 2);
      expect(windowFill.holes).toHaveLength(0);
    }
  });

  it('supports ToolController undo/redo, selection transform, eraser, and .gurat serialize/reopen round-trip', () => {
    const history = new CommandHistory();
    const stage = new StageManager();
    const canvases = new CanvasPlaneManager();
    const guides = new GuideManager();
    const strokes = new Map<string, StrokeData>();
    const fills = new Map<string, FillPolygonData>();

    const tools = new ToolController({
      history,
      stage,
      canvases,
      guides,
      getStrokes: () => strokes,
      addStroke: (s) => strokes.set(s.id, s),
      removeStroke: (id) => strokes.delete(id),
      replaceStroke: (s) => strokes.set(s.id, s),
      getFills: () => fills,
      addFill: (f) => fills.set(f.id, f),
      removeFill: (id) => fills.delete(id),
      replaceFill: (f) => fills.set(f.id, f),
    });

    tools.setShapeKind('rectangle');
    expect(tools.getShapeKind()).toBe('rectangle');

    const rect = makeShapeStroke('rect-1', 'rectangle', 'technical-pen', 0.032, [0, 0, 0], [2, 1, 0]);
    tools.commitDrawnStroke(rect);
    expect(strokes.size).toBe(1);

    // Selection + Move & Rotate transform (joystick path)
    tools.setSelection(['rect-1']);
    expect(tools.applyTransformSelected('move', [1.5, 0, 0])).toBe(true);
    expect(strokes.get('rect-1')!.points[0].position[0]).toBeCloseTo(1.5, 4);

    // Undo move -> back to 0; Redo move -> back to 1.5
    history.undo();
    expect(strokes.get('rect-1')!.points[0].position[0]).toBeCloseTo(0, 4);
    history.redo();
    expect(strokes.get('rect-1')!.points[0].position[0]).toBeCloseTo(1.5, 4);

    // Rotate transform via joystick path + undo
    expect(tools.applyTransformSelected('rotate', [0, 0, Math.PI / 4])).toBe(true);
    expect(history.undo()).toBe(true);
    expect(strokes.get('rect-1')!.points[0].position[0]).toBeCloseTo(1.5, 4);

    // Serialize & reopen round-trip preserves closure & zero-seam tube geometry
    const baseProject = createDefaultProject('proj-rect', 'Rect Test');
    const json = serializeGuratProject({
      ...baseProject,
      activeGroupId: stage.getActiveGroupId(),
      groups: stage.getGroups(),
      strokes: Array.from(strokes.values()),
    });
    const reopened = deserializeGuratProject(json);
    expect(reopened.ok).toBe(true);
    if (reopened.ok) {
      expect(reopened.project.strokes).toHaveLength(1);
      expect(isClosedStrokeLoop(reopened.project.strokes[0].points)).toBe(true);
      const reopenedGeom = buildStrokeGeometry(reopened.project.strokes[0]);
      assertOutwardWinding(reopenedGeom, 'reopened-rectangle');
      reopenedGeom.dispose();
    }

    // Group hide/show & lock prevents editing while locked and restores when unlocked
    const activeGroupId = stage.getActiveGroupId();
    stage.setGroupVisibility(activeGroupId, false);
    expect(stage.isGroupVisible(activeGroupId)).toBe(false);
    stage.setGroupVisibility(activeGroupId, true);
    expect(stage.isGroupVisible(activeGroupId)).toBe(true);
    stage.setGroupLocked(activeGroupId, true);
    expect(stage.isGroupEditable(activeGroupId)).toBe(false);
    stage.setGroupLocked(activeGroupId, false);
    expect(stage.isGroupEditable(activeGroupId)).toBe(true);

    // Eraser splits/erases rectangle edge and Undo restores exact original closed stroke
    const beforeEraseCount = strokes.get('rect-1')!.points.length;
    tools.beginEraseSession();
    expect(tools.applyEraseAt([2.5, 0, 0], 0.4)).toBe(true);
    expect(tools.commitEraseSession('Erase rectangle')).toBe(true);
    const afterEraseCount = strokes.get('rect-1')?.points.length ?? 0;
    expect(afterEraseCount).toBeLessThan(beforeEraseCount);
    history.undo();
    expect(strokes.has('rect-1')).toBe(true);
    expect(strokes.get('rect-1')!.points.length).toBe(beforeEraseCount);
    expect(isClosedStrokeLoop(strokes.get('rect-1')!.points)).toBe(true);
  });

  it('exposes Line, Rectangle, Circle, and Ellipse in TopBar Draw Shape menu', () => {
    const events = new EventBus<GuratEngineEvents>();
    let snapshot: EngineSnapshot = createDefaultEngineSnapshot();
    const emit = (patch: Partial<EngineSnapshot>) => {
      snapshot = { ...snapshot, ...patch };
      events.emit('snapshot', snapshot);
    };
    const mockEngine = {
      events,
      getSnapshot: () => snapshot,
      setTool: vi.fn((activeTool: EngineSnapshot['activeTool']) => emit({ activeTool })),
      setShapeKind: vi.fn((shapeKind: EngineSnapshot['shapeKind']) => emit({ shapeKind })),
    } as unknown as GuratEngine;

    const detach = useGuratStore.getState().attachEngine(mockEngine);
    try {
      render(
        <TopBar
          onOpenGallery={() => {}}
          onOpenExport={() => {}}
          onQuickSave={() => {}}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Shape' }));
      expect(screen.getByRole('menuitem', { name: 'Line' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Rectangle' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Circle' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Ellipse' })).toBeTruthy();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Rectangle' }));
      expect(mockEngine.setShapeKind).toHaveBeenCalledWith('rectangle');
      expect(mockEngine.setTool).toHaveBeenCalledWith('shape');
    } finally {
      detach();
    }
  });
});
